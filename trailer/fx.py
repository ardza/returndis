"""The cheap half of the animator's shots, painted onto the 3D picture with its depth: sky, haze, fire, smoke, sparks, mud, rain, flares, grade.

Positions are world units as in act.py. Colors are linear light. Everything is a function of time, so frames can be made in any order.
"""
import math
import numpy as np, cv2, OpenEXR

U = 0.0375; TAU = math.pi * 2
def sm(k): k = np.clip(k, 0, 1); return k * k * (3 - 2 * k)

def fbm(n, beta, seed, lo=1):
    r = np.random.default_rng(seed); f = np.fft.rfft2(r.standard_normal((n, n))); k = np.hypot(np.fft.fftfreq(n)[:, None] * n, np.fft.rfftfreq(n)[None] * n); k[0, 0] = 1; a = k ** -beta * (k >= lo); a[0, 0] = 0; x = np.fft.irfft2(f * a, s=(n, n)); return ((x - x.mean()) / x.std()).astype(np.float32)

_C = {}
def cache(key, make):
    if key not in _C: _C[key] = make()
    return _C[key]

def load(path):
    ch = {k: v for p in OpenEXR.File(path, separate_channels=True).parts for k, v in p.channels.items()}; g = lambda *e: next(np.asarray(v.pixels, np.float32) for k, v in ch.items() if k.endswith(e))
    rgb = np.stack([g('Combined.R'), g('Combined.G'), g('Combined.B')], -1); return np.nan_to_num(rgb, posinf=50), np.minimum(np.nan_to_num(g('Depth.Z', 'Depth.V', 'Depth.R'), posinf=1e4), 1e4) / U, np.clip(g('Combined.A'), 0, 1)

def puffs():
    """Twelve billows: coverage, light from the upper left, light from the right, and inner heat."""
    n = 192; y, x = np.mgrid[-1:1:n * 1j, -1:1:n * 1j].astype(np.float32); r = np.hypot(x, y); out = []
    for s in range(12):
        a, b = fbm(n, 2.1, 100 + s, 2) * 0.17, fbm(n, 1.75, 200 + s, 5) * 0.085; h = 1 - (r / 0.78) ** 2 + a * 2.2 + b * 2.2; al = sm(h * 0.95) * np.clip((1 - r) * 5, 0, 1); z = np.sqrt(np.clip(h, 0.0, 2)) + 0.6 * a + 0.5 * b; z = cv2.GaussianBlur(z, (0, 0), 5.0)
        gx, gy = np.gradient(z, axis=1) * n / 3.2, np.gradient(z, axis=0) * n / 3.2; l = 1 / np.sqrt(gx * gx + gy * gy + 1); f = lambda d: np.clip((-gx * d[0] - gy * d[1] + d[2]) * l / np.linalg.norm(d), 0, 1); out.append(np.stack([al, f((-0.3, -0.9, 0.35)), f((0.9, -0.1, 0.3)), np.clip(0.55 + a * 1.6 + b * 2.4, 0, 1.4)], -1).astype(np.float32))
    return out

def fire(T):
    """Heat 0..1.5 to light."""
    T = np.clip(T, 0, 1.6)[..., None]; return np.concatenate([5.2 * T ** 1.6, 1.75 * T ** 2.7, 0.42 * T ** 4.6], -1)


class Pic:
    def __init__(self, path_or_arrays, view, seed=0):
        """view: matrix (camera to world, units), lens, W, H."""
        self.rgb, self.z, self.a = load(path_or_arrays) if isinstance(path_or_arrays, str) else path_or_arrays; self.H, self.W = self.z.shape; self.M = np.array(view[0], float); self.I = np.linalg.inv(self.M); self.k = view[1] / 36 * self.W; self.o = self.M[:3, 3]; self.seed = seed; y, x = np.mgrid[0:self.H, 0:self.W].astype(np.float32); self.px, self.py = x, y
        d = np.stack([(x - self.W / 2) / self.k, (self.H / 2 - y) / self.k, -np.ones_like(x)], -1); self.dir = d @ self.M[:3, :3].T.astype(np.float32); self.z = np.where((self.a > 0.02) & (self.z > 9e4), cv2.erode(self.z.astype(np.float32), np.ones((3, 3), np.uint8)), self.z)          # edges that the depth pass missed
        self.zf = np.where(self.a > 0.5, self.z, 1e5)
    def calm(self, aperture, focus):
        """Blurred things have one random depth per pixel along their edges, which turns haze into speckle: smooth the depth there, never in what is sharp."""
        z = np.log(np.clip(self.z, 1, 1e5)).astype(np.float32); m = z[::2, ::2].copy()
        for _ in range(6): m = cv2.medianBlur(m, 5)
        m = cv2.resize(m, (self.W, self.H), interpolation=cv2.INTER_LINEAR)
        c = aperture * self.k * np.abs(1 / np.exp(np.minimum(m, 8.5)) - 1 / focus); w = cv2.GaussianBlur(sm((np.minimum(c, 40) - 2.5) / 3).astype(np.float32), (0, 0), 1.5); w = w * (1 - cv2.dilate((np.abs(z - np.log(focus)) < 0.12).astype(np.float32), np.ones((5, 5), np.uint8))); a = self.a.astype(np.float32); self.a = a * (1 - w) + cv2.GaussianBlur(cv2.medianBlur(a, 5), (0, 0), 1.2) * w; self.z = np.exp(z * (1 - w) + m * w); self.soft = w; self.zf = np.where(self.a > 0.5, self.z, 1e5)
        e = (cv2.GaussianBlur(cv2.dilate(((self.a > 0.02) & (self.a < 0.98)).astype(np.float32), np.ones((7, 7), np.uint8)), (0, 0), 1.5) * w)[..., None]; c = np.stack([cv2.medianBlur(cv2.medianBlur(q, 5), 5) for q in np.moveaxis(np.minimum(self.rgb, 6).astype(np.float32), -1, 0)], -1); self.rgb = self.rgb * (1 - e) + cv2.GaussianBlur(c, (0, 0), 1.3) * e; return self          # the color of blurred edges is speckled too
    def proj(self, p):
        q = np.asarray(p, float) @ self.I[:3, :3].T + self.I[:3, 3]; z = -q[..., 2]; zz = np.maximum(z, 1e-3); return q[..., 0] / zz * self.k + self.W / 2, self.H / 2 - q[..., 1] / zz * self.k, z

    # ---- behind everything
    def sky(self, sun=(0, 1, 0.06), glow=(1.0, 0.36, 0.08), mid=(0.50, 0.16, 0.07), high=(0.030, 0.085, 0.105), k=1.0, cloud=1.0, t=0.0, disc=1.0, low=None):
        """A painted sunset: burning at the horizon under the sun, teal overhead, clouds lit from below."""
        d = self.dir / np.linalg.norm(self.dir, axis=-1, keepdims=True); s = np.array(sun, float); s /= np.linalg.norm(s); c = d @ s.astype(np.float32); el = d[..., 2]; g = np.array(glow, np.float32); m = np.array(mid, np.float32); h = np.array(high, np.float32); lo = np.array(low if low is not None else mid, np.float32)
        near = np.clip(c, 0, 1); band = np.exp(-np.clip(el, 0, 1) / 0.17); base = h * (0.55 + 0.45 * band[..., None]) + (lo * (1 - near[..., None] ** 3) + m * 1.0 * near[..., None] ** 3) * band[..., None] * 0.9 + g * (1.5 * near ** 26 + 0.55 * near ** 7 * band)[..., None]
        N = cache('cl', lambda: fbm(1024, 1.75, 71, 2)); N2 = cache('cl2', lambda: fbm(1024, 1.5, 72, 4)); e = np.maximum(el, 0.0) + 0.09; X, Y = d[..., 0] / e, d[..., 1] / e; look = lambda I, s_, o: cv2.remap(I, ((X * s_ + o) % 1024).astype(np.float32), ((Y * s_ * 1.0 + o * 0.6) % 1024).astype(np.float32), cv2.INTER_LINEAR, borderMode=cv2.BORDER_WRAP)
        q = look(N, 42, 40 + t * 3) * 0.75 + look(N2, 110, 9 + t * 5) * 0.35; dn = sm((q + 0.35 * cloud - 0.15) / 1.5); up = look(N, 42, 40 + t * 3 + 5) * 0.75; edge = np.clip((q - up) * 1.6 + 0.35, 0, 1)
        col = h * 0.55 + g * ((0.20 + 1.6 * edge) * (near ** 9 * 0.95 + 0.10 * band) + 0.35 * near ** 22)[..., None] + m * (0.30 * edge * band)[..., None]; dn = (dn * (1 - np.exp(-np.clip(el, 0, 1) / 0.05)))[..., None] * min(cloud, 1); base = base * (1 - dn) + col * dn
        if disc: base = base + np.array([1.0, 0.62, 0.25], np.float32) * (disc * (5.0 * sm((c - 0.9993) / 0.0004) + 1.2 * np.clip(c, 0, 1) ** 900))[..., None]
        ground = sm(-el / 0.012 + 0.2)[..., None]; base = base * (1 - ground * 0.75); self.rgb = self.rgb * self.a[..., None] + base * k * (1 - self.a[..., None]); return self
    def backdrop(self, col): self.rgb = self.rgb * self.a[..., None] + np.array(col, np.float32) * (1 - self.a[..., None]); return self
    def haze(self, col, dens, sun=None, sunc=(1.0, 0.36, 0.08), floor=0.0, top=60.0, near=0.0):
        """Distance haze, thicker near the ground, glowing toward the sun."""
        zf = np.where(self.a > 0.02, self.z, 1e5); z = np.minimum(zf, 4000); hgt = self.o[2] + self.dir[..., 2] * z * 0.5; f = 1 - np.exp(-np.maximum(z - near, 0) * dens * (floor + (1 - floor) * np.exp(-np.maximum(hgt, 0) / top))); f = np.where(zf > 9e4, 0, f * np.clip(self.a, 0, 1)); w = getattr(self, 'soft', None); f = f if w is None else f * (1 - w) + cv2.GaussianBlur(f.astype(np.float32), (0, 0), 2.5 * self.W / 1080) * w; c = np.array(col, np.float32)[None, None]
        if sun is not None: d = self.dir / np.linalg.norm(self.dir, axis=-1, keepdims=True); s = np.array(sun, np.float32); s /= np.linalg.norm(s); c = c + np.array(sunc, np.float32) * (np.clip(d @ s, 0, 1) ** 8)[..., None]
        self.rgb = self.rgb * (1 - f[..., None]) + c * f[..., None]; return self

    # ---- things in the air
    def puff(self, p, r, heat=0.0, smoke=(0.05, 0.05, 0.055), op=1.0, i=0, rot=0.0, lit=(1.0, 0.5, 0.2), sky=(0.05, 0.12, 0.14), soft=None, near=6.0):
        x, y, z = self.proj(p)
        if z < near * 0.35: return
        R = r / z * self.k
        if x + R < 0 or x - R > self.W or y + R < 0 or y - R > self.H or R < 0.6: return
        op = op * float(sm((z - near * 0.35) / near)); B = cache('pf', puffs)[int(i) % 12]; n = B.shape[0]; x0, x1, y0, y1 = max(0, int(x - R)), min(self.W, int(x + R) + 2), max(0, int(y - R)), min(self.H, int(y + R) + 2)
        if x1 <= x0 or y1 <= y0: return
        sc = n / 2 / R; c, s = math.cos(rot) * sc, math.sin(rot) * sc; M = np.float32([[c, s, n / 2 + (x0 - x) * c + (y0 - y) * s], [-s, c, n / 2 - (x0 - x) * s + (y0 - y) * c]]); src = B
        if sc > 2: q = 1 / (sc / 1.5); src = cache(('mip', i % 12, round(q, 1)), lambda: cv2.resize(B, None, fx=round(q, 1) or 0.05, fy=round(q, 1) or 0.05, interpolation=cv2.INTER_AREA)); M = M * (src.shape[0] / n)
        w = cv2.warpAffine(src, M, (x1 - x0, y1 - y0), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP); a = w[..., 0] * op * np.clip((self.zf[y0:y1, x0:x1] - z + (soft or r) * 0.5) / (soft or r), 0, 1); col = np.array(smoke, np.float32) * (np.array(sky, np.float32) / 0.10 * w[..., 1:2] + np.array(lit, np.float32) * 2.0 * w[..., 2:3] + 0.25)
        if heat > 0: col = col + fire(heat * (0.30 + w[..., 3]) * (0.55 + 0.45 * w[..., 1]))
        d = self.rgb[y0:y1, x0:x1]; d += (col - d) * a[..., None]
    def boom(self, t, at, size=60.0, seed=0, n=46, dur=3.0, up=1.0, lit=(1.0, 0.5, 0.2), smoke=(0.035, 0.033, 0.035), push=(0, 0, 0)):
        """One explosion at time t after it goes off: a white core, rolling fire, then black smoke climbing."""
        if t < 0 or t > dur * 2.2: return
        r = np.random.default_rng(seed); q = []; k = t / dur
        for i in range(n):
            d = r.normal(0, 1, 3); d /= np.linalg.norm(d); d[2] = abs(d[2]) * 1.15 - 0.10; v = r.uniform(0.35, 1.0); e = 1 - math.exp(-t * (4.2 if i % 3 else 6.0)); p = np.array(at, float) + d * size * v * (0.12 + 0.88 * e) + np.array([0, 0, up * size * (0.16 * t + 0.10 * t * t)]) + np.array(push) * t; rad = size * r.uniform(0.26, 0.46) * (0.35 + 0.65 * e + 0.16 * t); h = 1.45 * math.exp(-t * r.uniform(1.3, 2.7) * 1.7 / dur ** 0.7) - 0.12 * v; q.append((self.proj(p)[2], p, rad, h, i, r.uniform(0, TAU) + r.uniform(-0.5, 0.5) * t))
        for z, p, rad, h, i, ro in sorted(q, key=lambda a: -a[0]): self.puff(p, rad, max(h, 0), smoke, min(1, t * 30 + 0.3) * float(sm((dur * 2.2 - t) / dur)), i + seed, ro, lit)
        self.glare(at + np.array([0, 0, size * 0.25]), size * 2.6 * math.exp(-t * 5), 1.6 * math.exp(-t * 7)) if t < 0.6 else None
    def column(self, at, t, h=160.0, w=16.0, seed=0, n=26, heat=0.0, lean=(0.35, 0), smoke=(0.03, 0.032, 0.036), op=0.85, lit=(1.0, 0.45, 0.16)):
        r = np.random.default_rng(seed); L = []
        for i in range(n):
            k = ((i + r.uniform(0, 0.6)) / n + t * 0.035) % 1; p = np.array(at, float) + np.array([lean[0] * h * k ** 1.4 + r.normal(0, w * 0.35), lean[1] * h * k + r.normal(0, w * 0.35), h * k]); L.append((k, p, w * (0.8 + 2.3 * k) * r.uniform(0.85, 1.2), i))
        for k, p, rad, i in L[::-1]: self.puff(p, rad, heat * max(0, 1 - k * 5), smoke, op * min(1, k * 14 + 0.25) * float(sm((1 - k) * 3)), i + seed, i * 1.7 + t * 0.15, lit)
    def mist(self, t, area, n=30, r=18.0, col=(0.05, 0.07, 0.08), op=0.18, z=6.0, seed=5, drift=(4, 0), lit=(1.0, 0.45, 0.16)):
        """area: x0, x1, y0, y1."""
        g = np.random.default_rng(seed); L = []
        for i in range(n): x = area[0] + (g.uniform() * (area[1] - area[0]) + drift[0] * t) % (area[1] - area[0]); L.append((g.uniform(area[2], area[3]) + drift[1] * t, x, g.uniform(0.3, 1) * z, g.uniform(0.6, 1.4) * r, i))
        for y, x, zz, rr, i in sorted(L, reverse=True): self.puff((x, y, zz), rr, 0, col, op, i + seed, i * 2.1 + t * 0.05, lit, soft=rr * 1.2)
    def glare(self, p, r, k, col=(1.0, 0.55, 0.22)):
        x, y, z = self.proj(p)
        if z < 1 or r <= 0: return
        d2 = ((self.px - x) ** 2 + (self.py - y) ** 2) / max((r / z * self.k) ** 2, 1); k = k * cv2.GaussianBlur(np.where(self.zf > z - 2, 1.0, 0.45).astype(np.float32), (0, 0), self.W * 0.025); self.rgb += (k * np.exp(-d2 * 1.6) + k * 0.25 / (1 + d2 * 3) ** 2)[..., None] * np.array(col, np.float32)
    def lines(self, A, B, col, w, k, add=True, minw=1.0, cap=99):
        """Streaks from A to B (n x 3 each) hidden behind the 3D picture where they should be; k: brightness per line; w: width in units."""
        xa, ya, za = self.proj(A); xb, yb, zb = self.proj(B); lay = np.zeros((self.H, self.W), np.float32); zm = np.minimum(za, zb); ok = zm > 1.5
        for i in np.nonzero(ok)[0]:
            if max(xa[i], xb[i]) < -40 or min(xa[i], xb[i]) > self.W + 40 or max(ya[i], yb[i]) < -40 or min(ya[i], yb[i]) > self.H + 40: continue
            mx, my = int(np.clip((xa[i] + xb[i]) / 2, 0, self.W - 1)), int(np.clip((ya[i] + yb[i]) / 2, 0, self.H - 1))
            if self.zf[my, mx] < (za[i] + zb[i]) / 2 - 1: continue
            t = (w[i] if np.ndim(w) else w) / zm[i] * self.k; b = (k[i] if np.ndim(k) else k) * min(1, t / minw); q = lambda v: int(np.clip(v, -3000, 5000) * 16); cv2.line(lay, (q(xa[i]), q(ya[i])), (q(xb[i]), q(yb[i])), float(b), max(1, int(round(min(t, cap)))), cv2.LINE_AA, 4)
        c = np.array(col, np.float32)
        if add: self.rgb += lay[..., None] * c
        else: a = np.clip(lay, 0, 1)[..., None]; self.rgb = self.rgb * (1 - a) + c * a
    def burst(self, t, at, n=80, v=90.0, seed=0, col=(5.0, 2.0, 0.5), w=0.16, life=0.7, dirn=(0, 0, 0.4), g=130.0, sp=0.022, add=True, k=1.0, drag=1.5):
        """Sparks (or mud with add=False) thrown from a point, seen as short streaks."""
        if t < 0 or t > life * 1.6: return
        r = np.random.default_rng(abs(int(seed))); d = r.normal(0, 1, (n, 3)); d /= np.linalg.norm(d, axis=1, keepdims=True); d = d + np.array(dirn); vv = d * (v * r.uniform(0.2, 1, n) ** 1.3)[:, None]; L = life * r.uniform(0.35, 1.5, n); at = np.array(at, float)
        P = lambda s: at + vv * ((1 - np.exp(-drag * s)) / drag) + np.array([0, 0, -0.5 * g * s * s]); a, b = P(t), P(max(t - sp, 0)); a[:, 2] = np.maximum(a[:, 2], 0.1); b[:, 2] = np.maximum(b[:, 2], 0.1); f = np.clip(1 - t / L, 0, 1); self.lines(a, b, col, w * r.uniform(0.5, 1.6, n), k * (f if add else (f > 0).astype(float)), add)
    def embers(self, t, area, n=70, h=60.0, seed=3, col=(4.0, 1.4, 0.3), w=0.14, wind=(10, 0, 6)):
        r = np.random.default_rng(seed); p = np.stack([r.uniform(area[0], area[1], n), r.uniform(area[2], area[3], n), r.uniform(0, h, n)], 1); s = r.uniform(0.6, 1.5, (n, 1)); ph = r.uniform(0, 9, (n, 1))
        def P(t): q = p + np.array(wind) * s * t + np.concatenate([np.sin(t * 2 + ph) * 2, np.cos(t * 1.7 + ph) * 2, np.sin(t * 2.3 + ph)], 1); q[:, 0] = area[0] + (q[:, 0] - area[0]) % (area[1] - area[0]); q[:, 2] %= h; return q
        a, b = P(t), P(t - 0.03); b = np.where(np.linalg.norm(a - b, axis=1, keepdims=True) > 8, a, b); self.lines(a, b, col, w, 0.4 + 0.6 * np.sin(t * 9 + ph[:, 0]) ** 2)
    def rain(self, t, k=1.0, n=900, speed=330.0, near=16.0, far=230.0, col=(0.55, 0.72, 0.80), slant=(-0.16, 0.05), slow=1.0, seed=8, w=0.045):
        """Rain through a box in front of the camera, at real depth."""
        r = np.random.default_rng(seed); u = r.uniform(size=(n, 3)); z = near + (far - near) * u[:, 1] ** 1.6; H = 110.0; X = (u[:, 0] - 0.5) * (z * self.W / self.k * 1.15 + 20); fw = -self.M[:3, 2]; rt = self.M[:3, 0]; v = np.array([slant[0], slant[1], -1.0]) * speed * slow; base = self.o + fw * z[:, None] + rt * X[:, None]; dz = (u[:, 2] * H - speed * slow * t * (0.85 + 0.3 * u[:, 0])) % H - H / 2 
        P = base + np.array([0, 0, 1]) * dz[:, None] - np.array([slant[0], slant[1], 0]) * dz[:, None]; vis = P[:, 2] > 0; L = max(0.012, 0.022 * slow); self.lines(P[vis], (P - v * L)[vis], col, w, k * 0.34 * (0.35 + 0.65 * u[vis, 0]) * np.exp(-z[vis] / 150) * np.clip(z[vis] / 45, 0.25, 1), cap=1.6 * self.W / 960)
    def splashes(self, t, area, n=60, k=1.0, col=(0.5, 0.62, 0.68), seed=4, slow=1.0):
        for i in range(n):
            r = np.random.default_rng(seed + i); per = r.uniform(0.35, 0.8); q = t * slow / per + r.uniform(); c = math.floor(q); a = (q - c) * per / slow * slow; g = np.random.default_rng(seed + i * 977 + c * 13)
            if a < 0.13: self.burst(a, (g.uniform(area[0], area[1]), g.uniform(area[2], area[3]), 0.1), 7, 26, i + c, col, 0.05, 0.16, (0, 0, 1.0), 130, 0.018, True, 0.35 * k)

    # ---- lens and print
    def flare(self, p, k=1.0, col=(1.0, 0.50, 0.18), streak=1.0, ghosts=1.0, r=None):
        """A bright source on the lens: hidden when something stands in front of it."""
        x, y, z = self.proj(p)
        if z < 1 or not (-0.3 * self.W < x < 1.3 * self.W and -0.5 * self.H < y < 1.5 * self.H): return
        R = r or max(3, self.W // 160); xi, yi = int(np.clip(x, 0, self.W - 1)), int(np.clip(y, 0, self.H - 1)); s = self.zf[max(0, yi - R):yi + R + 1, max(0, xi - R):xi + R + 1]; vis = float((s > z - 3).mean()) if 0 <= x < self.W and 0 <= y < self.H else 0.5; k = k * vis
        if k < 0.01: return
        c = np.array(col, np.float32); X, Y = (self.px - x) / self.W, (self.py - y) / self.W; d = np.hypot(X, Y); an = np.arctan2(Y, X); L = 0.9 * np.exp(-d / 0.035) + 0.22 * np.exp(-d / 0.16) * (1 + 0.35 * np.sin(an * 9 + 1) * np.sin(an * 5 + 2)); self.rgb += (L * k)[..., None] * c
        self.rgb += (k * streak * 0.55 * np.exp(-np.abs(Y) / 0.0035) * np.exp(-np.abs(X) / 0.30))[..., None] * np.array([0.45, 0.72, 1.0], np.float32)
        for q, rad, g, cc in ((-0.45, 0.030, 0.05, (0.5, 0.9, 0.7)), (-0.8, 0.055, 0.035, (1.0, 0.5, 0.25)), (-1.25, 0.10, 0.025, (0.3, 0.7, 1.0)), (0.5, 0.018, 0.06, (1.0, 0.7, 0.3))):
            gx, gy = self.W / 2 + (x - self.W / 2) * q, self.H / 2 + (y - self.H / 2) * q; dd = np.hypot(self.px - gx, self.py - gy) / self.W; self.rgb += (k * ghosts * g * sm((rad - dd) / (rad * 0.15)) * (0.4 + 0.6 * (dd / rad) ** 2))[..., None] * np.array(cc, np.float32)
    def blur_radial(self, amt, cx=0.5, cy=0.5, n=8):
        if amt <= 0: return self
        acc = np.zeros_like(self.rgb)
        for i in range(n): s = 1 + amt * i / n; M = np.float32([[s, 0, self.W * cx * (1 - s)], [0, s, self.H * cy * (1 - s)]]); acc += cv2.warpAffine(self.rgb, M, (self.W, self.H), borderMode=cv2.BORDER_REPLICATE)
        self.rgb = acc / n; return self
    def shaft(self, p, k, col=(1.0, 0.45, 0.15), n=40):
        """Light shafts: bright sky smeared away from the sun, cut by whoever stands in front."""
        x, y, z = self.proj(p)
        if z < 0: return self
        s = 4; m = np.where(self.zf > 600, np.clip(self.rgb.max(-1), 0, 2.0), 0).astype(np.float32); m = cv2.resize(m, (self.W // s, self.H // s), interpolation=cv2.INTER_AREA); acc = np.zeros_like(m); cx, cy = x / s, y / s
        for i in range(n): f = 1 / (1 - 0.72 * i / n); acc += cv2.warpAffine(m, np.float32([[1 / f, 0, cx * (1 - 1 / f)], [0, 1 / f, cy * (1 - 1 / f)]]), (m.shape[1], m.shape[0]), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP) * (1 - i / n) if False else cv2.warpAffine(m, np.float32([[f, 0, cx * (1 - f)], [0, f, cy * (1 - f)]]), (m.shape[1], m.shape[0])) * (1 - i / n)
        self.rgb += cv2.resize(cv2.GaussianBlur(acc / n, (0, 0), 1.5), (self.W, self.H))[..., None] * np.array(col, np.float32) * k; return self
    def passing(self, q, col=(0.016, 0.012, 0.010), soft=0.30):
        """Something big and dark goes past, much too close to be sharp, from right to left. q: 0 not there yet, 1 it fills the frame, 2 gone."""
        if q <= 0 or q >= 2: return
        u = self.px / self.W + 0.22 * (self.py / self.H - 0.5) + 0.05 * np.sin(self.py / self.H * 7 + 1); lo, hi = 1.45 - 1.95 * min(q, 1), 1.45 - 1.95 * max(q - 1, 0) if q > 1 else 9.0
        m = sm(np.clip((u - lo) / soft + 0.5, 0, 1)) * (1 - sm(np.clip((u - hi) / soft + 0.5, 0, 1))); rim = (m * (1 - m) * 4) ** 1.5 * (0.35 + 0.65 * np.clip(self.py / self.H, 0, 1)); self.rgb = self.rgb * (1 - m[..., None]) + m[..., None] * np.array(col, np.float32) + rim[..., None] * np.array([1.1, 0.34, 0.07], np.float32)          # fire light along its edges

    def finish(self, exp=1.0, bloom=0.10, thr=0.9, tint=((0.90, 1.02, 1.08), (1.08, 1.0, 0.88)), sat=1.05, con=1.0, grain=0.018, vig=0.35, fade=1.0, flash=0.0, f=0, ca=0.0012, lift=0.0):
        """Bloom, vignette, a filmic curve, teal shadows and warm lights, a touch of lens color, grain."""
        c = np.maximum(self.rgb, 0) * exp; b = np.maximum(c - thr, 0); b = np.minimum(b, 12); W, H = self.W, self.H; s = cv2.resize(b, (W // 4, H // 4), interpolation=cv2.INTER_AREA); g = sum(cv2.GaussianBlur(s, (0, 0), W / 960 * q) * w for q, w in ((2.0, 0.45), (7, 0.3), (24, 0.25))); c = c + cv2.resize(g, (W, H), interpolation=cv2.INTER_LINEAR) * bloom * 8
        r = np.hypot((self.px / W - 0.5) * 1.0, (self.py / H - 0.5) * 0.62); c *= (1 - vig * sm((r - 0.22) / 0.40))[..., None]; c = c * fade
        x = c * 0.72; x = np.clip(x * (2.51 * x + 0.03) / (x * (2.43 * x + 0.59) + 0.14), 0, 1); y = x @ np.array([0.2126, 0.7152, 0.0722], np.float32); T = sm(y * 1.6)[..., None]; x = x * (np.array(tint[0], np.float32) * (1 - T) + np.array(tint[1], np.float32) * T); x = y[..., None] + (x - y[..., None]) * sat; x = np.clip(x + lift * np.array([0.5, 0.9, 1.0], np.float32) * (1 - y[..., None]) ** 4, 0, 1) ** (1 / 2.2); x = np.clip(0.5 + (x - 0.5) * con, 0, 1)
        if ca:
            for ch, q in ((0, 1 + ca), (2, 1 - ca)): x[..., ch] = cv2.warpAffine(x[..., ch], np.float32([[q, 0, W / 2 * (1 - q)], [0, q, H / 2 * (1 - q)]]), (W, H), borderMode=cv2.BORDER_REPLICATE)
        if flash: x = x + (1 - x) * min(flash, 1)
        n = np.random.default_rng(f).standard_normal((H, W, 1)).astype(np.float32); n = cv2.GaussianBlur(n, (0, 0), 0.7)[..., None]; x = x + n * grain * (0.35 + 1.3 * (1 - np.abs(2 * y[..., None] - 0.8))) * min(1, fade + 0.3); return (np.clip(x, 0, 1) * 255 + 0.5).astype(np.uint8)
