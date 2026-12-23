"""Finishing: turns the raw renders into film frames. Rain in depth, splashes, haze, light shafts, bloom, grade, grain.

  python comp.py storm <renderdir> <outdir> <first> <last> [step] [width]
  python comp.py bench <renderdir> <outdir> <first> <last> [step] [width]
"""
import sys, os, math
import numpy as np, cv2, OpenEXR

FPS, STEP_SPEED = 24, 1.17


def load(path):
    ch = {k: v for p in OpenEXR.File(path, separate_channels=True).parts for k, v in p.channels.items()}; g = lambda e: next(np.asarray(v.pixels, np.float32) for k, v in ch.items() if k.endswith(e))
    rgb = np.stack([g('Combined.R'), g('Combined.G'), g('Combined.B')], -1); z = next(np.asarray(v.pixels, np.float32) for k, v in ch.items() if k.endswith(('Depth.Z', 'Depth.V', 'Depth.R'))); return np.nan_to_num(rgb, posinf=50), np.minimum(np.nan_to_num(z, posinf=1e4), 1e4), np.clip(g('Combined.A'), 0, 1)


def fit(im, W, H, i=cv2.INTER_LANCZOS4): return im if im.shape[1] == W else cv2.resize(im, (W, H), interpolation=i)


class Cam:
    def __init__(self, d, W, H): self.M = d['cam'].astype(float); self.I = np.linalg.inv(self.M); self.k = float(d['lens']) / 36 * W; self.W, self.H = W, H; self.o = self.M[:3, 3]
    def __call__(self, p):
        q = p @ self.I[:3, :3].T + self.I[:3, 3]; z = np.maximum(-q[:, 2], 1e-3); return np.stack([q[:, 0] / z * self.k + self.W / 2, self.H / 2 - q[:, 1] / z * self.k], 1), -q[:, 2]
    def world(self, z):
        y, x = np.mgrid[0:self.H, 0:self.W].astype(np.float32); d = np.stack([(x - self.W / 2) / self.k, (self.H / 2 - y) / self.k, -np.ones_like(x)], -1); return (d * z[..., None]) @ self.M[:3, :3].T.astype(np.float32) + self.o.astype(np.float32)


def lines(canvas, a, b, val, w):
    A, B = np.round(a * 16).astype(int), np.round(b * 16).astype(int)
    for p, q, v, t in zip(A.tolist(), B.tolist(), val, w): cv2.line(canvas, p, q, int(v), int(t), cv2.LINE_AA, 4)


def blur(im, s, k=1.0):
    """Wide blurs at reduced size, for speed."""
    f = max(1, int(s / 4)); sm = cv2.resize(im, (im.shape[1] // f, im.shape[0] // f), interpolation=cv2.INTER_AREA) if f > 1 else im; sm = cv2.GaussianBlur(sm, (0, 0), s / f); return cv2.resize(sm, (im.shape[1], im.shape[0]), interpolation=cv2.INTER_LINEAR) * k


RAIN = None
def rain(cam, z, t, glow, W, H):
    """Thousands of falling drops, fixed in the world so the camera really moves through them. Backlit: brightest near the light."""
    global RAIN
    box = np.array([12.0, 17.0, 7.0]); vel = np.array([2.1, -0.9, -8.6])
    if RAIN is None: RAIN = np.random.default_rng(5).random((17000, 3)) * box
    lo = np.array([-6.0, cam.o[1] + 0.35, -0.2]); p = (RAIN + vel * t - lo) % box + lo; q = p + vel / 48; a, da = cam(p); b, db = cam(q); d = (da + db) / 2; ok = (d > 0.45) & (a[:, 0] > -60) & (a[:, 0] < W + 60) & (b[:, 1] > -60) & (a[:, 1] < H + 60) & (p[:, 2] > -0.05); a, b, d = a[ok], b[ok], d[ok]
    m = ((a + b) / 2).astype(int); inside = (m[:, 0] >= 0) & (m[:, 0] < W) & (m[:, 1] >= 0) & (m[:, 1] < H); zz = np.full(len(d), 1e4); zz[inside] = z[m[inside, 1], m[inside, 0]]; g = np.full(len(d), 0.2); g[inside] = glow[m[inside, 1], m[inside, 0]]; vis = zz > d; a, b, d, g = a[vis], b[vis], d[vis], g[vis]
    px = 0.0020 * cam.k / d; val = np.clip(255 * (0.16 + 1.15 * g) * np.minimum(px, 1) * np.exp(-d / 13), 0, 255); out = np.zeros((H, W), np.float32)
    for lo_, hi_, s in ((0.45, 1.1, 9.0), (1.1, 2.1, 3.0), (2.1, 99, 0.45)):
        k = (d >= lo_) & (d < hi_); c = np.zeros((H, W), np.uint8); lines(c, a[k], b[k], val[k], np.maximum(np.round(px[k]), 1)); out += cv2.GaussianBlur(c.astype(np.float32) / 255, (0, 0), s) * (1.0 if s < 1 else 0.45)
    return out


def splashes(cam, z, src, f, front, W, H):
    """Rain bursting on metal and ground: tiny crowns of droplets plus a fine mist that catches the backlight."""
    drops = np.zeros((H, W), np.uint8); mist = np.zeros((H, W), np.float32)
    for k in range(5):
        p = f'{src}/{f - k:04d}.npz'; d = np.load(p if os.path.exists(p) else f'{src}/{f:04d}.npz'); h = d['hits']; r = np.random.default_rng(9000 + f - k); body = h[:, 6] > 0; age = (k + r.random(len(h)) * 0.9) / FPS
        n = np.where(body, 4, 4); idx = np.repeat(np.arange(len(h)), n); P, N, B, A = h[idx, :3], h[idx, 3:6], body[idx], age[idx][:, None]; m = len(idx)
        V = N * r.uniform(0.1, 0.8, (m, 1)) + r.normal(0, 0.38, (m, 3)); V[:, 2] += np.where(B, 0.25, 0.8) * r.random(m); g = np.array([0, 0, -9.8]); mv = np.where(B, -STEP_SPEED, 0)[:, None] * np.array([[0, 1.0, 0]])
        q0 = P + (V + mv) * A + 0.5 * g * A * A; A2 = A + np.where(B, 0.004, 0.008)[:, None]; q1 = P + (V + mv) * A2 + 0.5 * g * A2 * A2; a, da = cam(q0.astype(float)); b, db = cam(q1.astype(float)); ok = (da > 0.5) & (a[:, 0] > 1) & (a[:, 0] < W - 2) & (a[:, 1] > 1) & (a[:, 1] < H - 2) & (q0[:, 2] > 0); a, b, da, B, al = a[ok], b[ok], da[ok], B[ok], A[ok][:, 0]
        ok = z[a[:, 1].astype(int), a[:, 0].astype(int)] > da - 0.05; a, b, da, B, al = a[ok], b[ok], da[ok], B[ok], al[ok]; lines(drops, a, b, np.clip(255 * r.random(len(a)) ** 2 * np.where(B, 1.0, 0.7) * np.exp(-al / 0.045) * np.minimum(1, 4 / da), 0, 255), np.ones(len(a)))
        if k < 3:
            c, dc = cam((h[:, :3] + h[:, 3:6] * 0.02).astype(float)); c = c[body & (dc > 0.5) & (h[:, 2] > 1.05)]; c = c[(c[:, 0] > 0) & (c[:, 0] < W) & (c[:, 1] > 0) & (c[:, 1] < H)].astype(int); np.add.at(mist, (c[:, 1], c[:, 0]), 1.0 / (k + 1))
    s = cam.k / max(1.0, float(np.linalg.norm(cam.o - np.array([0, front, 1])))); mist = blur(mist, 0.022 * s) * (0.022 * s) ** 2 * 2.2 + blur(mist, 0.05 * s) * (0.05 * s) ** 2 * 1.2
    return cv2.GaussianBlur(drops.astype(np.float32) / 255, (0, 0), 0.55), np.clip(mist, 0, 1.2)


EMB = None
def embers(cam, z, t, W, H):
    """Sparks from the fires, carried by the wind past the lens. Sharp ones, and big soft ones close to it."""
    global EMB
    box = np.array([11.0, 13.0, 5.0]); n = 520; r = np.random.default_rng(11)
    if EMB is None: EMB = r.random((n, 3)) * box, r.random(n), r.random(n) * 6.28
    P, s, ph = EMB; lo = np.array([-5.5, cam.o[1] + 0.3, 0.0]); wob = lambda t: np.stack([0.22 * np.sin(t * 2.1 + ph), 0.1 * np.sin(t * 1.7 + ph * 2), 0.18 * np.sin(t * 2.9 + ph * 3)], 1); vel = np.array([1.9, -0.5, 0.55]); p = (P + vel * t - lo) % box + lo + wob(t); q = p + vel / 40 + wob(t + 1 / 40) - wob(t); a, d = cam(p); b, _ = cam(q); sharp, soft = np.zeros((H, W), np.uint8), np.zeros((H, W), np.uint8); k = W / 1920
    for i in range(n):
        u, v = a[i]
        if not (d[i] > 0.35 and 0 <= u < W and 0 <= v < H) or z[int(v), int(u)] < d[i]: continue
        fl = 0.45 + 0.55 * np.sin(t * (9 + 9 * s[i]) + ph[i]) ** 2
        if d[i] < 1.3: cv2.circle(soft, (int(u), int(v)), int((3 + 9 * s[i]) * k / d[i]), int(120 * fl), -1, cv2.LINE_AA)
        else: cv2.line(sharp, (int(u * 16), int(v * 16)), (int(b[i, 0] * 16), int(b[i, 1] * 16)), int(255 * fl * min(1, 5 / d[i])), max(1, int(round(5.5 * k * (0.4 + s[i]) / d[i]))), cv2.LINE_AA, 4)
    return cv2.GaussianBlur(sharp.astype(np.float32) / 255, (0, 0), 0.8 * k), cv2.GaussianBlur(soft.astype(np.float32) / 255, (0, 0), 3 * k)


def flare(sx, sy, x, y, W):
    """An anamorphic lens looking into the sun: one long thin streak, a soft halo, two faint ghosts on the far side."""
    dx, dy = (x - sx) / W, (y - sy) / W; st = np.exp(-(np.abs(dy) / 0.0016) ** 0.9) * np.exp(-np.abs(dx) / 0.30) * 0.75 + np.exp(-(np.abs(dy) / 0.0075)) * np.exp(-np.abs(dx) / 0.11) * 0.35; o = st[..., None] * np.array([1.0, 0.46, 0.16], np.float32) + (0.30 * np.exp(-np.hypot(dx, dy) / 0.055))[..., None] * np.array([1.0, 0.5, 0.2], np.float32)
    cx, cy = W / 2, y.shape[0] / 2
    for k, rr, c in ((-0.55, 0.026, (0.02, 0.055, 0.06)), (-1.15, 0.05, (0.045, 0.02, 0.01))): gx, gy = cx + (sx - cx) * k * 3 , cy + (sy - cy) * k; q = np.hypot((x - gx) / W * 0.75, (y - gy) / W) / rr; o = o + (np.clip((1 - q) * 9, 0, 1) * (0.5 + 0.5 * np.clip(q, 0, 1) ** 3))[..., None] * np.array(c, np.float32)
    return o.astype(np.float32)


CURL = None
def curl(f, W, H):
    """Drifting turbulence, so spray looks torn by wind instead of like a halo."""
    global CURL
    if CURL is None: r = np.random.default_rng(21); k = np.hypot(np.fft.fftfreq(1024)[:, None], np.fft.rfftfreq(1024)[None]) * 1024; k[0, 0] = 1; q = np.fft.irfft2(np.fft.rfft2(r.standard_normal((1024, 1024))) * k ** -1.9 * (k > 4), s=(1024, 1024)); CURL = (q / q.std()).astype(np.float32)
    y, x = np.mgrid[0:H, 0:W].astype(np.float32); s = 1024 / W; a = cv2.remap(CURL, (x * s * 0.9 - f * 7) % 1024, (y * s * 1.4 - f * 5) % 1024, cv2.INTER_LINEAR, borderMode=cv2.BORDER_WRAP); b = cv2.remap(CURL, (x * s * 2.1 - f * 11) % 1024, (y * s * 2.9 + f * 3) % 1024, cv2.INTER_LINEAR, borderMode=cv2.BORDER_WRAP); return np.clip(0.55 + 0.42 * a + 0.22 * b, 0, 1.8)


def shafts(light, cx, cy, n=48, reach=0.55):
    """Light streaming past the figures: a radial blur of the bright sky away from its source."""
    f = 4; sm = cv2.resize(light, (light.shape[1] // f, light.shape[0] // f), interpolation=cv2.INTER_AREA); H, W = sm.shape; out = np.zeros_like(sm); w = 0
    for i in range(n): s = 1 - reach * i / n; M = np.float32([[1 / s, 0, cx / f * (1 - 1 / s)], [0, 1 / s, cy / f * (1 - 1 / s)]]); k = 0.955 ** i; out += cv2.warpAffine(sm, M, (W, H), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE) * k; w += k
    return cv2.resize(cv2.GaussianBlur(out / w, (0, 0), 1.5), (light.shape[1], light.shape[0]), interpolation=cv2.INTER_CUBIC)


def film(x, exposure=1.0, shadow=(0.92, 1.0, 1.10), high=(1.04, 1.0, 0.95), sat=1.05, contrast=1.0):
    """Exposure, a filmic shoulder, then a gentle split tone."""
    x = np.maximum(x * exposure, 0); x = np.clip(x * (2.51 * x + 0.03) / (x * (2.43 * x + 0.59) + 0.14), 0, 1); x = x ** (1 / 2.2); l = x @ np.array([0.25, 0.65, 0.10], np.float32); x = l[..., None] + (x - l[..., None]) * sat
    k = np.clip(l, 0, 1)[..., None]; x = x * (np.array(shadow, np.float32) * (1 - k) + np.array(high, np.float32) * k); return np.clip((x - 0.5) * contrast + 0.5, 0, 1).astype(np.float32)


def lens(im, f, vig=0.42, grain=0.015, ca=0.0009):
    H, W = im.shape[:2]; y, x = np.mgrid[0:H, 0:W].astype(np.float32); r = np.hypot((x - W / 2) / (W / 2), (y - H / 2) / (W / 2)); im = im * (1 - vig * np.clip(r - 0.25, 0, 1) ** 1.6)[..., None]
    for c, s in ((0, 1 + ca), (2, 1 - ca)): im[..., c] = cv2.warpAffine(im[..., c], np.float32([[s, 0, W / 2 * (1 - s)], [0, s, H / 2 * (1 - s)]]), (W, H), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
    g = np.random.default_rng(70 + f); n = g.standard_normal((H, W)).astype(np.float32); n = cv2.GaussianBlur(n, (0, 0), 0.75) * 1.9; c = cv2.GaussianBlur(g.standard_normal((H, W, 3)).astype(np.float32), (0, 0), 0.9) * 0.7; l = im.mean(-1, keepdims=True); return np.clip(im + (n[..., None] + c) * grain * (0.35 + 1.3 * np.sqrt(np.clip(l, 0, 1)) * (1 - 0.65 * l)), 0, 1)


def bloom(im, thr, parts, streak=0.0, tint=(0.75, 0.92, 1.0)):
    l = im.max(-1, keepdims=True); b = np.minimum(im, 6) * np.clip((l - thr) / (l + 1e-4), 0, 1); s = im.shape[1] / 1920; out = sum(blur(b, r * s, k) for r, k in parts)
    if streak: q = cv2.resize(b, (im.shape[1] // 4, im.shape[0] // 4), interpolation=cv2.INTER_AREA); q = cv2.GaussianBlur(q, (0, 0), sigmaX=60 * s, sigmaY=0.6); out = out + cv2.resize(q, (im.shape[1], im.shape[0]), interpolation=cv2.INTER_LINEAR) * streak * np.array(tint, np.float32)
    return out


SKY = None
def sky_plate(cam, fl, W, H):
    """The cloud plates seen through this camera, slightly out of focus."""
    global SKY
    if SKY is None: SKY = [cv2.GaussianBlur((lambda q: (q * q * 2.2) ** 1.5)(cv2.imread(f"{os.environ.get('TRAILER_TEX', '/tmp/trailer_tex')}/{n}.png", -1)[..., ::-1].astype(np.float32) / 65535), (0, 0), 1.6) for n in ('sky', 'sky_flash')]
    h, w = SKY[0].shape[:2]; q = cam.world(np.ones((H, W), np.float32)) - cam.o.astype(np.float32); k = (200 - cam.o[1]) / q[..., 1]; pw = 400 * math.tan(math.radians(50)); u = ((cam.o[0] + q[..., 0] * k) / pw + 0.5 + 0.141) * w; v = (0.8 - (cam.o[2] + q[..., 2] * k) / (pw / 2)) * h
    s = [cv2.remap(p, u.astype(np.float32), v.astype(np.float32), cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE) for p in SKY]; return np.maximum((s[0] * (1 - fl) + s[1] * fl) * (0.92 + 1.2 * fl), 0)


def storm(src, f, W):
    rgb, z, A = load(f'{src}/{f:04d}.exr')
    if CLEAN: rgb, A = settle(src, f, rgb, A)
    return storm_layers(rgb, z, A, src, f, W)


CLEAN, CACHE = False, {}
def settle(src, f, rgb, A):
    """Few samples per frame leave a faint shimmer: follow every point into the neighbouring frames and average where it matches."""
    def get(k):
        if k not in CACHE:
            p = f'{src}/{k:04d}.exr'
            if not os.path.exists(p): return None
            c, _, a = load(p); l = np.clip(c, 0, None) @ np.array([0.3, 0.6, 0.1], np.float32); CACHE[k] = (c, a, (np.clip(l / (l + 0.25), 0, 1) * 255).astype(np.uint8)); [CACHE.pop(q) for q in list(CACHE) if abs(q - k) > 4]
        return CACHE[k]
    dis = cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_MEDIUM); H, W = A.shape; y, x = np.mgrid[0:H, 0:W].astype(np.float32); c0, a0, g0 = get(f); C = np.dstack([c0, a0]); tot = np.ones((H, W, 1), np.float32); acc = C.copy(); gb = cv2.GaussianBlur(g0.astype(np.float32), (0, 0), 1.2)
    for k, w in ((f - 1, 0.9), (f + 1, 0.9), (f - 2, 0.6), (f + 2, 0.6)):
        n = get(k)
        if n is None: continue
        fl = dis.calc(g0, n[2], None); mx, my = x + fl[..., 0], y + fl[..., 1]; q = cv2.remap(np.dstack([n[0], n[1]]), mx, my, cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE); g = cv2.GaussianBlur(cv2.remap(n[2].astype(np.float32), mx, my, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE), (0, 0), 1.2); e = (w * np.exp(-((g - gb) / 7.0) ** 2))[..., None]; acc += q * e; tot += e
    o = np.maximum(acc / tot, 0); return o[..., :3].astype(np.float32), np.clip(o[..., 3], 0, 1).astype(np.float32)


def storm_layers(rgb, z, A, src, f, W):
    z = np.where(A < 0.98, cv2.erode(z, np.ones((3, 3), np.uint8)), z); H = round(W / 2.39 / 2) * 2; rgb, A, z = np.maximum(fit(rgb, W, H), 0), np.clip(fit(A, W, H), 0, 1), fit(z, W, H, cv2.INTER_NEAREST); d = np.load(f'{src}/{f:04d}.npz'); cam = Cam(d, W, H); t = f / FPS; fl = float(d['flash']); y, x = np.mgrid[0:H, 0:W].astype(np.float32)
    sun, _ = cam((cam.o + np.array([-0.073, 1.0, 0.128]) * 190)[None]); sx, sy = sun[0]; r = np.hypot((x - sx), (y - sy) * 1.25) / W; glow = np.exp(-(r / 0.20) ** 1.3).astype(np.float32); cold = np.array([0.22, 0.60, 0.70], np.float32); pale = np.array([1.0, 0.36, 0.085], np.float32)          # teal shadow, burning sun
    # the renderer does not denoise alpha: smooth it, with the colour, in the out-of-focus distance only
    m = cv2.GaussianBlur((z > 8).astype(np.float32), (0, 0), 2.0 * W / 1920); sm = lambda q, s: cv2.GaussianBlur(q, (0, 0), s * W / 1920); A = A * (1 - m) + sm(A, 2.4) * m; rgb = rgb * (1 - m[..., None]) + sm(rgb, 2.0) * m[..., None]
    # the break in the storm behind them: light pushing through the cloud, brightest where the cloud is thin
    bx, by = sx, sy - 0.075 * W; r2 = np.hypot((x - bx) * 0.85, (y - by) * 1.35) / W; brk = (0.85 * np.exp(-(r2 / 0.085) ** 1.5) + 0.42 * np.exp(-(r2 / 0.21) ** 1.4)).astype(np.float32); plate = sky_plate(cam, fl, W, H); lum = plate.max(-1); push = brk * (0.20 + 3.4 * np.clip(sky_plate(cam, 0.0, W, H).max(-1) if fl else lum, 0, 0.6)) * (1 - 0.55 * fl)
    hz = np.clip(1 - (sy + 0.02 * W - y) / (0.20 * W), 0, 1) ** 1.6 * np.exp(-((x - sx) / (0.55 * W)) ** 2); tone = np.array([0.30, 0.76, 0.92], np.float32) * (1 - hz[..., None]) + np.array([2.6, 0.72, 0.13], np.float32) * hz[..., None]      # the cloud deck lit from below at the horizon, teal above
    disc = np.exp(-(np.hypot(x - sx, y - sy) / (0.0155 * W)) ** 6); band = np.exp(-np.abs(y - sy) / (0.012 * W)) * np.exp(-np.abs(x - sx) / (0.20 * W))
    back = plate * tone * (0.50 - 0.10 * fl) + push[..., None] * pale * 0.42 + disc[..., None] * np.array([9.0, 4.4, 1.5], np.float32) + band[..., None] * np.array([1.3, 0.38, 0.07], np.float32); air = (cold * 0.017 + pale * (glow * 0.13 + brk * 0.12)[..., None]) * (1 + 0.5 * fl)
    zz = np.minimum(z, 140); wz = cam.world(zz)[..., 2]; haze = 1 - np.exp(-np.maximum(zz - 3.2, 0) / 50); low = np.exp(-np.maximum(wz, 0) / 0.9) * (1 - np.exp(-np.maximum(zz - 5.5, 0) / 11)) * 0.75; fog = cv2.GaussianBlur((1 - (1 - haze) * (1 - low)).astype(np.float32), (0, 0), 2.6 * W / 1920)
    im = rgb * (1 - fog[..., None]) + air * (fog * A)[..., None] + back * (1 - A)[..., None]; far = 1 - A
    sky = np.minimum(lum * 0.4 + push * 1.3, 2.0) * far; im = im + shafts(sky, bx, by)[..., None] * pale * 0.26
    dr, mist = splashes(cam, z, src, f, float(d['front']), W, H); rn = rain(cam, z, t, np.clip(glow * 1.0 + brk * 0.5 + 0.25 * fl, 0, 1), W, H); wet = (0.35 + 0.9 * np.exp(-(r / 0.33) ** 1.5))[..., None] * (1 + 1.2 * fl)
    body = float(np.linalg.norm(cam.o[:2] - np.array([0, float(d['front'])]))) + 1.2; mist = mist * curl(f, W, H) * (0.22 + 0.78 * cv2.GaussianBlur((z > body).astype(np.float32), (0, 0), 1.2))
    im = im + mist[..., None] * pale * 0.13 * wet + dr[..., None] * pale * 0.42 * wet + rn[..., None] * pale * 0.25 * (1 + fl)
    em, eb = embers(cam, z, t, W, H); im = im + em[..., None] * np.array([2.4, 0.85, 0.18], np.float32) + eb[..., None] * np.array([0.9, 0.26, 0.05], np.float32)
    see = float(np.clip(1 - cv2.GaussianBlur(A, (0, 0), 0.006 * W)[int(np.clip(sy, 0, H - 1)), int(np.clip(sx, 0, W - 1))], 0, 1)); im = im + flare(sx, sy, x, y, W) * see      # the lens flares only while the sun is not hidden
    im = im + bloom(im, 0.9, ((3, 0.08), (12, 0.05), (42, 0.04), (130, 0.045)), 0.03, (1.0, 0.62, 0.3)); return lens(film(im, 1.0, shadow=(0.80, 1.02, 1.14), high=(1.05, 0.985, 0.95), sat=1.0, contrast=1.14), f)


def bench(src, f, W):
    rgb, z, _ = load(f'{src}/{f:04d}.exr'); H = round(W / 2.39 / 2) * 2; rgb = np.maximum(fit(rgb, W, H), 0); y, x = np.mgrid[0:H, 0:W].astype(np.float32); y, x = y / W, x / W
    # the lamp's cone in dusty air, from the top left, and slow motes drifting through it
    lx, ly = 0.13, -0.16; dx, dy = x - lx, y - ly; r = np.hypot(dx, dy); a = np.arctan2(dx, dy); cone = np.exp(-(np.abs(a - 0.62) / 0.42) ** 3) * np.exp(-r / 0.38) * np.clip(1.25 - np.exp(-r / 0.06), 0, 1); warm = np.array([1.0, 0.62, 0.30], np.float32); im = rgb + (cone * 0.085)[..., None] * warm
    g = np.random.default_rng(3); n = 150; P = g.random((n, 2)) * (1.1, 0.5); s = g.uniform(0.5, 1, n); t = f / FPS; m = np.zeros((H, W), np.float32)
    for i in range(n):
        px = (P[i, 0] + 0.010 * t * s[i] + 0.006 * math.sin(t * 0.7 + i)) % 1.1 * W; py = (P[i, 1] - 0.004 * t + 0.004 * math.sin(t * 0.9 + i * 2.1)) % 0.5 * W; q = g.random(); R = (1.1 + 9 * q ** 4) * W / 1920; c = int(R + 3)
        if not (c < px < W - c and c < py < H - c): continue
        iy, ix = int(py), int(px); yy, xx = np.mgrid[-c:c + 1, -c:c + 1]; m[iy - c:iy + c + 1, ix - c:ix + c + 1] += np.clip(R + 0.5 - np.hypot(xx - px + ix, yy - py + iy), 0, 1) * min(1, 2.2 / R ** 1.6) * (0.3 + 0.7 * g.random())
    im = im + (m * np.clip(cone * 1.6, 0, 1))[..., None] * warm * 0.55
    im = im + bloom(im, 0.9, ((3, 0.07), (14, 0.05), (50, 0.05), (150, 0.05)), 0.03, (1.0, 0.8, 0.55)); return lens(film(im, 1.0, shadow=(0.96, 1.0, 1.06), high=(1.03, 1.0, 0.94), sat=1.02, contrast=1.06), f, 0.5)


if __name__ == '__main__':
    cv2.setNumThreads(2); CLEAN = '--clean' in sys.argv; sys.argv = [q for q in sys.argv if q != '--clean']; kind, src, out, a, b = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4]), int(sys.argv[5]); st = int(sys.argv[6]) if len(sys.argv) > 6 else 1; W = int(sys.argv[7]) if len(sys.argv) > 7 else 1920; os.makedirs(out, exist_ok=True)
    for f in range(a, b + 1, st):
        im = (storm if kind == 'storm' else bench)(src, f, W); cv2.imwrite(f'{out}/{f:04d}.png', (im[..., ::-1] * 255 + 0.5).astype(np.uint8)); print('comp', f, flush=True)
