"""Makes the tileable texture maps (scratches, wear noise, rain beads and runs, wood, clouds) with numpy. No outside files."""
import sys, os
import numpy as np, cv2


def fnoise(n, beta=1.0, seed=0, lo=1, hi=1e9, ax=1.0, ay=1.0):
    """Periodic 1/f^beta noise in 0..1. ax/ay stretch it."""
    r = np.random.default_rng(seed); f = np.fft.rfft2(r.standard_normal((n, n))); ky = np.fft.fftfreq(n)[:, None] * n * ay; kx = np.fft.rfftfreq(n)[None] * n * ax
    k = np.hypot(kx, ky); k[0, 0] = 1; a = k ** -beta * (k >= lo) * (k <= hi); a[0, 0] = 0; x = np.fft.irfft2(f * a, s=(n, n)); x = (x - x.mean()) / x.std(); return np.clip(0.5 + x * 0.18, 0, 1).astype(np.float32)


def tiled_lines(n, count, rng, length, width, amp, angle=None, bend=0.1):
    img = np.zeros((n, n), np.float32)
    for _ in range(count):
        L = rng.uniform(*length); a = rng.uniform(0, 2 * np.pi) if angle is None else rng.normal(*angle); x, y = rng.uniform(0, n, 2); p = []
        for i in range(9): p.append((x, y)); x += np.cos(a) * L / 8; y += np.sin(a) * L / 8; a += rng.normal(0, bend)
        p = np.array(p); v = rng.uniform(*amp); w = int(rng.integers(width[0], width[1] + 1))
        for ox in (-n, 0, n):
            for oy in (-n, 0, n):
                q = p + (ox, oy)
                if q[:, 0].max() < 0 or q[:, 0].min() > n or q[:, 1].max() < 0 or q[:, 1].min() > n: continue
                lay = np.round(q * 8).astype(np.int32); cv2.polylines(img, [lay], False, float(max(v, 0)), w, cv2.LINE_AA, 3)
    return img


def beads(n, count, rng, rad, runs):
    h = np.zeros((n, n), np.float32)
    def bead(x, y, r, sy, amp):
        R = int(r * max(1, sy)) + 2; yy, xx = np.mgrid[-R:R + 1, -R:R + 1]; d = np.hypot(xx + (x % 1), (yy + (y % 1)) / sy) / r; b = np.sqrt(np.clip(1 - d ** 2, 0, 1)) * amp * r
        iy, ix = (int(y) + np.arange(-R, R + 1)) % n, (int(x) + np.arange(-R, R + 1)) % n; h[np.ix_(iy, ix)] = np.maximum(h[np.ix_(iy, ix)], b.astype(np.float32))
    for _ in range(count): r = rad[0] + (rad[1] - rad[0]) * rng.random() ** 3; bead(*rng.uniform(0, n, 2), r, rng.uniform(1, 1.35), rng.uniform(0.6, 1))
    for _ in range(runs):
        x, y = rng.uniform(0, n, 2); L = rng.uniform(0.08, 0.35) * n; r = rng.uniform(rad[1] * 0.5, rad[1] * 0.85); k = 0
        while k < L: bead(x, y + k, r * (0.35 + 0.65 * (k / L) ** 4), 1.2, 0.6); k += 3; x += rng.normal(0, 0.5)
        bead(x, y + L, r * 1.1, 1.5, 1)
    return h


def save(path, *ch):
    a = np.stack([np.clip(c, 0, 1) for c in ch], -1); cv2.imwrite(path, (a[..., ::-1] * 65535).astype(np.uint16))


def main(out):
    os.makedirs(out, exist_ok=True); rng = np.random.default_rng(4); n = 2048
    scr = np.maximum(tiled_lines(n, 520, rng, (30, 420), (1, 1), (0.25, 1), None, 0.05), tiled_lines(n, 60, rng, (60, 700), (1, 2), (0.6, 1), None, 0.04)); scr = cv2.GaussianBlur(scr, (0, 0), 0.7)
    save(f'{out}/wear.png', scr, fnoise(n, 1.35, 1, 2), fnoise(n, 0.7, 2, 12))
    b = beads(n, 5200, rng, (4, 26), 60); save(f'{out}/beads.png', b / 30, b / 30, b / 30)
    save(f'{out}/ground.png', fnoise(n, 1.7, 5, 1), fnoise(n, 1.1, 6, 6), fnoise(n, 0.5, 7, 40))
    # old bench wood, 4096 wide: grain along x, rings, cracks, cuts from years of work, oil
    m = 4096; g = fnoise(m, 1.0, 11, 1, 1e9, 14, 1); g2 = fnoise(m, 0.6, 12, 8, 1e9, 30, 1); warp = fnoise(m, 1.9, 13, 1, 60, 3, 1); yy = np.arange(m)[:, None] / m
    ring = 0.5 + 0.5 * np.sin(2 * np.pi * (yy * 34 + (warp - 0.5) * 16)); fib = np.clip(0.55 * g + 0.25 * g2 + 0.28 * ring, 0, 1)
    cr = tiled_lines(m, 170, rng, (150, 1500), (1, 4), (0.5, 1), (0, 0.012), 0.012); cuts = tiled_lines(m, 260, rng, (40, 900), (1, 3), (0.3, 1), None, 0.03); dents = beads(m, 260, rng, (6, 34), 0) / 34
    oil = np.clip((fnoise(m, 2.0, 15, 1) - 0.52) * 5, 0, 1)
    save(f'{out}/wood.png', fib, np.clip(cr + cuts * 0.0, 0, 1), np.clip(cuts, 0, 1)); save(f'{out}/wood2.png', oil, np.clip(dents, 0, 1), fnoise(m, 0.8, 16, 8))
    storm_sky(out)


def noise3(n, beta, seed, lo=1):
    r = np.random.default_rng(seed); f = np.fft.rfftn(r.standard_normal((n, n, n)).astype(np.float32)); k = [np.fft.fftfreq(n) * n] * 2 + [np.fft.rfftfreq(n) * n]
    q = np.sqrt(k[0][:, None, None] ** 2 + k[1][None, :, None] ** 2 + k[2][None, None, :] ** 2); q[0, 0, 0] = 1; a = q ** -beta * (q >= lo); a[0, 0, 0] = 0
    x = np.fft.irfftn(f * a, s=(n, n, n)); return (x / x.std()).astype(np.float32)


def storm_sky(out, w=2048, h=1024, steps=72):
    """A real cloud deck, ray-marched: a storm ceiling running to the horizon, lit from a break in the far clouds (sky.png)
    and, for the flash, from a lightning channel inside it (sky_flash.png). Horizon at 80% down, 100 degrees wide."""
    from scipy.ndimage import map_coordinates
    n = 128; A, B = noise3(n, 2.1, 31, 1), noise3(n, 1.9, 32, 3)
    look = lambda V, x, y, z, k: map_coordinates(V, [(x * k) % n, (y * k) % n, (z * k) % n], order=1, mode='wrap', prefilter=False)
    y, x = np.mgrid[0:h, 0:w].astype(np.float32); u, v = (x + 0.5) / w, (y + 0.5) / h; f = 0.5 / np.tan(np.radians(50)); X = (u - 0.5); Z = (0.80 - v) * h / w; dl = np.sqrt(X * X + Z * Z + f * f); X, Yd, Z = X / dl, f / dl, Z / dl
    up = Z > 0.004; X, Yd, Z = X[up], Yd[up], Z[up]; z0, z1 = 1.0, 2.6; t0 = z0 / Z; t1 = np.minimum(z1 / Z, t0 + 9.0); dt = (t1 - t0) / steps
    def dens(px, py, pz, fine=True):
        hh = (pz - z0) / (z1 - z0); base = look(A, px, py, pz * 1.3, 11.0) * 0.55 + look(A, px + 31, py + 7, pz, 27.0) * 0.30
        if fine: base = base + look(B, px, py, pz, 60.0) * 0.17
        return np.clip(base + 0.30 - 1.5 * np.abs(hh - 0.35) ** 1.5 + 0.18 * np.sin(px * 0.8 + py * 0.33), 0, 1.6)
    T = np.ones_like(X); C = np.zeros_like(X); C2 = np.zeros_like(X); jit = np.random.default_rng(2).random(X.shape).astype(np.float32); L = (0.05, 0.97, -0.10); bl = (1.75, 5.2, 1.45)
    for i in range(steps):
        t = t0 + (i + jit) * dt; px, py, pz = X * t, Yd * t, Z * t; d = dens(px, py, pz)
        lt = sum(dens(px + L[0] * s, py + L[1] * s, pz + L[2] * s, False) * w_ for s, w_ in ((0.12, 0.18), (0.35, 0.3), (0.8, 0.5)))
        near = np.exp(-np.maximum(9 - py, 0) / 7.5); under = np.exp(-(pz - z0) * 1.5)
        s1 = 0.016 + 0.03 * under + 1.5 * np.exp(-3.4 * lt) * near ** 1.6 * (0.35 + 0.65 * under)
        ex, ey, ez = bl[0] - px, bl[1] - py, bl[2] - pz; r = np.sqrt(ex * ex + ey * ey + ez * ez) + 0.15; m = np.minimum(r, 0.8) / r * 0.5; lb = dens(px + ex * m, py + ey * m, pz + ez * m, False); s2 = 1.9 / (r * r + 0.25) * np.exp(-1.9 * lb * np.minimum(r, 1.2)) + 0.05 / (r + 0.3)
        a = 1 - np.exp(-d * dt * 5.0); C += T * a * s1; C2 += T * a * s2; T *= 1 - a
    full = lambda q, fill: (lambda o: (o.__setitem__(up, q), o)[1])(np.full((h, w), fill, np.float32)); T, C, C2 = full(T, 0.0), full(C, 0.0), full(C2, 0.0)
    el = (0.80 - v) * 1.0; az = u - 0.52; veil = np.exp(-np.clip(el, 0, 1) / 0.075)                       # far rain and haze swallow the horizon
    shaft = cv2.resize(fnoise(1024, 1.3, 25, 2, 1e9, 1, 14), (w, h)); shaft = cv2.warpAffine(shaft, np.float32([[1, 0.35, 0], [0, 1, 0]]), (w, h), borderMode=cv2.BORDER_WRAP)
    glow = 1.5 * np.exp(-(np.hypot(az * 1.0, (el - 0.035) * 1.7) / 0.10) ** 1.5) + 0.62 * np.exp(-(np.hypot(az * 0.8, (el - 0.02) * 2.4) / 0.25) ** 1.4) + 0.10
    behind = glow * 1.1; S = C + T * behind; S = S * (1 - veil) + veil * glow * (0.72 + 1.3 * (shaft - 0.5)) ; S = cv2.GaussianBlur(S, (0, 0), 0.8)
    enc = lambda im: (np.sqrt(np.clip(im / 2.2, 0, 1))[..., ::-1] * 65535).astype(np.uint16)
    c0, c1 = np.array([0.42, 0.66, 0.86]), np.array([0.92, 0.98, 1.0]); q = np.clip(S / 1.2, 0, 1)[..., None]; cv2.imwrite(f'{out}/sky.png', enc(S[..., None] * (c0 + (c1 - c0) * q)))
    rng = np.random.default_rng(12); bolt = np.zeros((h * 2, w * 2), np.float32); bx, by = (0.5 + f * bl[0] / bl[1]) * w * 2, (0.80 - f * 1.15 / bl[1] * w / h) * h * 2
    def branch(px, py, ang, L, th, depth):
        while L > 0 and py < h * 2 * 0.80:
            st = rng.uniform(5, 22); a_ = ang + rng.normal(0, 0.6); q = (px + np.sin(a_) * st, py + np.cos(a_) * st); cv2.line(bolt, (int(px * 8), int(py * 8)), (int(q[0] * 8), int(q[1] * 8)), float(min(1, 0.2 + th / 4)), max(1, int(th)), cv2.LINE_8, 3); px, py = q; L -= st
            if depth < 3 and rng.random() < 0.10: branch(px, py, ang + rng.choice([-1, 1]) * rng.uniform(0.5, 1.1), L * rng.uniform(0.25, 0.55), th * 0.5, depth + 1)
    branch(bx, by, -0.05, h * 2, 6, 0); bolt = cv2.resize(bolt, (w, h), interpolation=cv2.INTER_AREA); g = bolt * 5 + cv2.GaussianBlur(bolt, (0, 0), 4) * 3 + cv2.GaussianBlur(bolt, (0, 0), 28) * 4 + cv2.GaussianBlur(bolt, (0, 0), 90) * 3
    S2 = S * 0.85 + (C2 * 1.1 + T * 0.25) * (1 - veil * 0.7); im = S2[..., None] * np.array([0.60, 0.74, 1.0]) + g[..., None] * np.array([0.84, 0.90, 1.0]); cv2.imwrite(f'{out}/sky_flash.png', enc(im))


if __name__ == '__main__': main(sys.argv[1])
