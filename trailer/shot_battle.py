"""Shots 3b, 4a, 4b, 4c: the horizon of red eyes, the charge, the hits, and Duelist jumping in front of the blast.

  python shot_battle.py <id|all> <tier> <width> <samples> <fps> [t0 t1] [force] [stand]
"""
from act import *
from act import _beam

ORANGE = (1.0, 0.42, 0.12); TEAL = (0.10, 0.30, 0.36); SMOKE = (0.030, 0.032, 0.036); PI = math.pi


class Field(Shot):
    """The set all four share. sun: where the light comes from."""
    FILL = (46, 55, (0.55, 0.78, 0.95)); SUN = (0.25, 1.0, 0.10); CLOTH = ('d', 'e'); GROUND = {}; RUB = {}
    def build(self):
        S, R = self.S, self.real; self.d = self.actor('drifter'); self.e = self.actor('duelist'); ground(R, **self.GROUND); rubble(R, **self.RUB); s = V(self.SUN).normalized()
        S.skylight(self.SUN, k=1.0, spot=2.5); S.sun(-s if s.z > 0.1 else V((-s.x, -s.y, -0.16)), 4.2, (1.0, 0.50, 0.20), 3.0); self.extra()
    def extra(self): pass
    def base(self, p, t, k=1.0, cloud=1.0, dens=0.0016, col=(0.045, 0.085, 0.100)):
        from shot_storm import storm_sky
        storm_sky(p, self.SUN, t); p.haze(col, dens, self.SUN, (0.55, 0.19, 0.05), floor=0.25, top=50, near=70); return p
    def pt(self, dist=3000): return self.S.eyept + V(self.SUN).normalized() * dist


def blade(real, parent):
    """Duelist's sword: a wide, flat slab of scratched steel with a ground edge and a dull guard. One thin pale blue line along the back, nothing more."""
    if real and 'NIGHT' in os.environ:                       # the rebuilt sword; the evening cut keeps the old one, so no shot changes swords halfway
        import robots; return robots.sword(parent)
    o = empty('blade', parent); st = LK.metal('bladesteel', (0.46, 0.48, 0.52, 1), 0.30, 1.0, 0.5) if real else plain('bladesteel', (0.6, 0.6, 0.62, 1), 0.4); dk = LK.metal('bladeguard', (0.16, 0.16, 0.17, 1), 0.45) if real else plain('bladeguard', (0.25, 0.25, 0.26, 1), 0.5)
    P, F = [], []                                         # across the width: back edge, flat, bevel, cutting edge; slightly tapered, the tip cut on a slant
    for z, w, sl in ((2.4, 1.9, 0), (3.0, 2.15, 0), (14, 2.0, 0), (24, 1.8, 0), (30, 1.45, 3.2)): P += [(-w, 0.28, z), (w * 0.35, 0.28, z + sl * 0.3), (w, 0.0, z - sl), (w * 0.35, -0.28, z + sl * 0.3), (-w, -0.28, z)]
    for r in range(4): F += [(r * 5 + i, r * 5 + (i + 1) % 5, r * 5 + 5 + (i + 1) % 5, r * 5 + 5 + i) for i in range(5)]
    F += [(4, 3, 2, 1, 0), (20, 21, 22, 23, 24)]; mesh('bl', P, F, st, o, bevel=0.03); box('line', (-1.93, 0, 13.5), (0.16, 0.24, 19), glow('bladeline', lin('#b4ccff'), 2.0), o); box('guard', (0, 0, 2.0), (6.2, 1.3, 0.9), dk, o, 0.2); loft('grip', [(-5, 0.55, 0.6), (1.6, 0.5, 0.55)], plain('gripw', (0.05, 0.045, 0.04, 1), 0.8), o, 8); loft('pommel', [(-6, 0.7, 0.7), (-5, 0.8, 0.8)], dk, o, 6, bevel=0.1); return o


class Horizon(Field):
    """Over their shoulders. The sun is behind the camera and burns on their backs; ahead it is dark, and then it looks back."""
    FILL = None; SUN = (-0.75, -1.0, 0.13); WIND = (1.2, 2.6, 0.2); GROUND = dict(centre=(0, 60)); RUB = dict(n=120, area=(-150, 150, 10, 260), keep=lambda x, y: abs(x) < 30 and y < 45)
    def extra(self):
        r = np.random.default_rng(4); base = [machine(f'm{i}', self.real, ph=i * 0.23, arms=(0.3 * i - 0.4, 0.2 - 0.2 * i), crouch=0.2 * (i % 2)) for i in range(4)]
        for b in base: b.data.materials[2] = b.data.materials[1]; b.hide_render = True
        self.m = []
        for i in range(64 if self.real else 40): x, y = r.uniform(-1, 1), r.uniform(0, 1) ** 0.8; y = 170 + 330 * y; c = copy(base[i % 4], (x * y * 0.62, y, 0), r.normal(0, 0.15), r.uniform(0.9, 1.2)); c.hide_render = False; self.m.append(c)
        P = []; self.far = r2 = np.random.default_rng(9)
        for c in self.m: a, s = c.rotation_quaternion.to_euler().z, c.scale.x; f = c.location; hz = 23 + 14.6; [P.append((f.x + s * (q * math.cos(a) + 17.6 * math.sin(a)), f.y + s * (q * math.sin(a) - 17.6 * math.cos(a)), hz * s)) for q in (-2.4, 2.4)]
        for i in range(420): y = 420 + 1500 * r2.uniform() ** 1.3; x = r2.uniform(-0.66, 0.66) * y; z = 38 * r2.uniform(0.9, 1.2); P += [(x - 2.4, y, z), (x + 2.4, y, z)]
        self.eyes = np.array(P); n = len(P) // 2; ce = np.abs(self.eyes[::2, 0] / self.eyes[::2, 1]) / 0.62; self.on = 13.95 + 1.15 * ce ** 1.3 + r2.normal(0, 0.10, n) + np.where(r2.uniform(size=n) < 0.15, 0.25, 0); self.on[np.argmin(np.abs(self.eyes[:128:2, 0]) + 0.2 * np.abs(self.eyes[:128:2, 1] - 220))] = 13.72
        self.S.sun(V((0.6, 1.0, -0.35)), 2.0, (0.55, 0.76, 1.0), 6.0); self.S.area('rim', (80, 34, 40), (0, 0, 32), 22, 90, (1.0, 0.50, 0.20))      # the storm light of 3a on their backs, the low sun from the right
        ruins(self.real, [(-190, 480, 60, 120), (-90, 640, 50, 170), (150, 560, 70, 105), (290, 620, 60, 160), (40, 900, 80, 150)])
    def pose(self, t):
        f = PI / 2; b = seg(t, 14.55, 14.80) * (1 - 0.65 * seg(t, 14.88, 15.35)); k = hit(t, 14.80, 7, 22); br = math.sin(t * 2.2) * 0.012; c = seg(t, 15.06, 15.32); g = clamp((t - 15.28) / 0.32) ** 1.7; dn = -2.6 * c + 1.6 * g; swing = lambda a, b: tuple(lerp(x, y, max(0.5 * c, g)) for x, y in zip(a, b))      # they crouch and push off; the first step lands in the next shot
        self.d.set(body(self.d, (9.2 + 0.7 * k + 0.35 * b, 11 * g, 22.0 + dn), f, (0.05, 0.05 + 0.22 * c, 0), (-0.05 + 0.2 * g, 0.04 + br + 0.24 * c, 0.04 * k - 0.02), (0.05 + 0.55 * seg(t, 14.95, 15.3), -0.03 + 0.05 * k, 0.05 * k), feet={'L': (6.0, 1.5 + 19 * g, 3 + 6.5 * math.sin(PI * 0.75 * g), f + 0.1, 0.5 * math.sin(PI * g)), 'R': (13.0, -1.5, 3 + 2.4 * g, f - 0.25, 0.85 * g)}, arms={'L': swing((0.05, 0.16, 0.30), (-0.75, 0.2, 0.9)), 'R': swing((0.02, 0.24, 0.35), (0.75, 0.2, 1.3))}))
        self.e.set(body(self.e, (-8.4 + 2.6 * b, 12 * g, 21.8 + dn), f, (-0.04, 0.05 + 0.24 * c, 0.10 * b), (0.02 - 0.10 * b - 0.2 * g, 0.05 - br + 0.26 * c, 0.13 * b), (-0.04 - 0.42 * seg(t, 14.62, 14.9), 0.02, 0.13 * b), feet={'L': (-12.4, -1.2, 3 + 2.4 * g, f + 0.3, 0.85 * g), 'R': (-5.2, 2.2 + 19 * g, 3 + 6.5 * math.sin(PI * 0.75 * g), f, 0.5 * math.sin(PI * g))}, arms={'L': swing((0.0, 0.26, 0.4), (0.8, 0.2, 1.3)), 'R': swing((0.10 - 0.1 * b, 0.10, 0.25), (-0.75, 0.2, 0.9))}))
        for q in (self.d, self.e): q.eye(1); [q.grip(s, 0.35 + 0.5 * seg(t, 14.9, 15.4)) for s in 'LR']
        self.d.cloth(t, (0.2, 0.55, 0.05)); self.e.cloth(t, (0.35, 0.8, 0.1)); k = (t - 13.4) / 2.2; w = (1 - clamp((t - 13.4) / 1.25)) ** 2; an = -0.78 * w + 0.05 - 0.09 * k; r = 62 - 6 * sm(k); self.S.view(V((math.sin(an) * r, -math.cos(an) * r, 31 + 3.5 * k)) + self.hand(t, 1.2), V((0, 0, 38.5)).lerp(V((-0.5, 60, 40.5)), 1 - w) + self.hand(t + 7, 0.6), 36, 0, 2.8 if self.real else 0, V((0, 0, 32)).lerp(V((0, 40, 30)), 1 - w))
    def paint(self, p, t):
        from shot_storm import storm_sky
        storm_sky(p, (0.85, 0.42, 0.07), t); p.haze((0.052, 0.085, 0.098), 0.0036, (0.85, 0.42, 0.07), (0.50, 0.18, 0.05), floor=0.3, top=40, near=60)
        for i, (x, y) in enumerate(((-150, 520), (90, 600), (230, 480), (-300, 700))): p.column((x, y, 0), t, 330, 30, i * 5, lit=(0.5, 0.24, 0.12), op=0.7, smoke=(0.022, 0.026, 0.030))
        p.mist(t, (-260, 260, 150, 460), 34, 34, (0.045, 0.070, 0.080), 0.22, 14, lit=(0.6, 0.3, 0.15)); f = self.on; g = np.clip((t - f) / 0.10, 0, 1) * (1 + 1.4 * np.exp(-np.clip(t - f, 0, 9) / 0.09)) * (t > f); x, y, z = p.proj(self.eyes); k = np.repeat(g, 2) * np.clip(420 / z, 0.16, 1.6) ** 0.8; ok = (k > 0.01) & (x > 2) & (x < p.W - 3) & (y > 2) & (y < p.H - 3); xi, yi = x.astype(int), y.astype(int); lay = np.zeros((p.H, p.W), np.float32)
        for i in np.nonzero(ok)[0]:
            if p.zf[yi[i], xi[i]] > z[i] - 25: cv2_dot(lay, x[i], y[i], max(0.55, 0.62 / z[i] * p.k), k[i])
        import cv2; s = p.W / 960; p.rgb += lay[..., None] * np.array([7.0, 0.55, 0.22], np.float32) + (cv2.GaussianBlur(lay, (0, 0), 3.2 * s) * 7 + cv2.GaussianBlur(lay, (0, 0), 14 * s) * 14)[..., None] * np.array([1.0, 0.06, 0.02], np.float32)
        p.embers(t, (-60, 60, -30, 120), 60, 70, wind=(9, 12, 5)); p.rain(t, 0.7); return p.finish(exp=1.15, bloom=0.11, con=1.06, f=round(t * 24))


def cv2_dot(lay, x, y, r, k):
    R = int(r * 3) + 2; x0, y0 = int(x), int(y); X = np.arange(max(0, x0 - R), min(lay.shape[1], x0 + R + 1)); Y = np.arange(max(0, y0 - R), min(lay.shape[0], y0 + R + 1)); lay[Y[0]:Y[-1] + 1, X[0]:X[-1] + 1] += k * np.exp(-((X[None] - x) ** 2 + (Y[:, None] - y) ** 2) / (r * r))


class Run(Field):
    """Ankle height, going backwards in front of them, and they are faster than the camera."""
    SUN = (0.12, 1.0, 0.09); WIND = (0, 4.0, 0.3); GROUND = dict(centre=(0, 0), flat=46, size=300); RUB = dict(n=110, area=(-170, 170, -200, 240), keep=lambda x, y: abs(x) < 34)
    H = -PI / 2 + 0.10
    def extra(self): ruins(self.real, [(-170, 420, 60, 150), (120, 520, 70, 200), (260, 420, 60, 110), (-330, 560, 80, 190)]); self.r = [machine(f'r{i}', self.real, ph=i * 0.3, arms=(0.6, -0.2 + 0.3 * i)) for i in range(3)]
    def g(self, who, t):
        u = t - 15.6; a = who == 'd'; return gait(self.d if a else self.e, u, (-15, 88) if a else (10, 74), self.H, 118, 0.56 if a else 0.52, 0.10 if a else 0.52, 0.30, 7.0, 20.3, 1.1, 0.42 if a else 0.52, 0.95, 1.35, 0.20, (0, 0.05 if a else 0.12, 0), 0.08, 1.7, 0.30)
    def pose(self, t):
        u = t - 15.6
        for n in 'de': q = getattr(self, n); g = self.g(n, t); up = clamp((t - 16.88) / 0.32) ** 1.6 * 13 * (n == 'e'); g['hip'] = g['hip'] + V((0, 0, up)); g['feet'] = {s: (v[0], v[1], v[2] + up * 0.9, v[3], v[4]) for s, v in g['feet'].items()}; q.set(body(q, **g)); q.eye(1.15, 0.8); [q.grip(s, 0.85) for s in 'LR']
        self.d.cloth(t, (0, 1.0, 0.1)); self.e.cloth(t, (0, 1.1, 0.15))
        for i, m in enumerate(self.r): x, y = ((-55, 200), (30, 240), (75, 190))[i]; m.location = (x, y - 70 * u, 0)
        d = V((math.cos(self.H), math.sin(self.H), 0)); c = V((3, 8, 0)) + d * (94 * u); j = shake(t, 0.55, 13); self.S.view(c + V((-2, -2, 4.6)) + j, c + V((-1, 60, 30 + 4 * u)) + j * 0.5, 21, 0.03 * math.sin(t * 5), 4.0 if self.real else 0, c + V((0, 55, 15)))
    def paint(self, p, t):
        self.base(p, t, dens=0.0022); p.column((-120, 330, 0), t, 260, 26, 3, heat=0.9); p.column((160, 380, 0), t, 300, 30, 8, heat=0.8); p.boom(t - 16.05, (70, 210, 6), 60, 3); p.shaft(self.pt(), 0.5); u = t - 15.6
        for n in 'de':
            a = n == 'd'; st, cyc, ph, spd = ((-15, 88), 0.56, 0.10, 118) if a else ((10, 74), 0.52, 0.52, 118); d = np.array([math.cos(self.H), math.sin(self.H), 0])
            for s, off, sd in (('L', 0, 1), ('R', 0.5, -1)):
                for k in range(-2, 7):
                    for when, v, nn, dr in ((0.0, 46, 46, (0.2, -0.35, 0.8)), (0.24, 60, 40, (0, 0.9, 0.7))):       # the foot lands, then throws mud back
                        tl = (k + when - off - ph) * cyc; q = u - tl
                        if 0 <= q < 0.7: x = spd * cyc * (k - off + 0.15 - ph); at = np.array([st[0], st[1], 0]) + d * x + np.array([-d[1], d[0], 0]) * sd * 1.7; p.burst(q, at, nn, v, k * 7 + int(a) + int(sd), (0.030, 0.024, 0.020), 0.55, 0.6, dr, 150, 0.03, False, 1.0); p.burst(q, at, 16, v * 1.1, k * 5 + 3, (1.5, 0.75, 0.35), 0.10, 0.4, dr, 150, 0.02, True, 0.5)
        p.embers(t, (-90, 90, -170, 160), 120, 60, wind=(5, 60, 6)); p.rain(t, 0.8, slant=(0, 0.5)); p.flare(self.pt(), 0.9); return p.finish(exp=1.15, bloom=0.12, vig=0.4, f=round(t * 24))


class Clash(Field):
    """Four hits: the leap, the fist, the shoulder with the bolt in it, the fire. Time inside each runs slow, then snaps."""
    CUT = (17.2, 18.05, 18.8, 19.4, 20.4); SUN = (0.15, 1.0, 0.12); GROUND = dict(flat=60, size=300); RUB = dict(n=130, area=(-190, 190, -60, 300), keep=lambda x, y: abs(x) < 42 and y < 60)
    def part(self, t): return next(i for i in range(4) if t < self.CUT[i + 1] or i == 3)
    def dress(self):                                      # the cloth is simulated hit by hit
        from cloth import dress
        self.cl = {}
        for i in range(4):
            for n in 'de':
                a = getattr(self, n); f0, f1 = round(self.CUT[i] * FPS), round(self.CUT[i + 1] * FPS) - 1; self.cl[i, n] = dress(a.x, f0, f1, lambda f: self.act(min(max(f / FPS, self.CUT[i] + 1e-4), self.CUT[i + 1] - 1e-4)), wind=(0.5, 2.5, 0.6) if i != 2 else (0.2, 0.7, 0), settle=16 if i != 2 else 44)
                for o in self.cl[i, n]:                   # dress() names its cache file after the robot only: give each hit its own, or the last one wins
                    for m in o.modifiers:
                        if m.type == 'MESH_CACHE': q = m.filepath.replace('.mdd', f'_{i}.mdd'); os.replace(m.filepath, q); m.filepath = q
    def extra(self):
        R = self.real; self.bl = blade(R, self.e.b['handR']); self.bl.rotation_quaternion = Euler((0, 0.2, 0)).to_quaternion() @ Euler((PI / 2, 0, 0)).to_quaternion(); self.bl.location = (2.4, 0, -0.6)
        self.m1 = machine('m1', R, part='low'); self.m1u = machine('m1u', R, part='up', arms=(1.3, 1.1)); self.m2 = machine('m2', R, ph=0.2, arms=(1.2, -0.3)); self.bg = [machine(f'b{i}', R, ph=0.17 * i, arms=(0.4 * i - 0.5, 0.9 - 0.3 * i), crouch=0.1 * i) for i in range(5)]; ruins(R, [(-180, 420, 60, 150), (130, 500, 70, 180), (290, 430, 60, 120)])
        r = np.random.default_rng(6); self.bits = []
        for i in range(12): P, F, mt = [], [], []; [_beam(P, F, mt, V(r.normal(0, 3, 3)), V(r.normal(0, 4, 3)), r.uniform(0.5, 2), r.uniform(0.2, 1.4), 0, 5) for _ in range(3)]; self.bits.append(mesh(f'bit{i}', P, F, [self.m1.data.materials[0]], stage(), bevel=0.08))
    def u(self, t):
        """Slow, then full speed: film time to action time (0..1) for each hit."""
        i = self.part(t); a, b = self.CUT[i], self.CUT[i + 1]; q = (t - a) / (b - a); return i, (0.42 * q / 0.55 if q < 0.55 else 0.42 + 0.58 * ((q - 0.55) / 0.45) ** 0.8) if i in (0, 1) else q
    def pose(self, t):
        S, d, e = self.S, self.d, self.e; i, q = self.u(t); j = shake(t, 0.5, 14); hide = lambda *o: [setattr(x, 'location', (0, -9000, 0)) for x in o]; hide(self.m1, self.m1u, self.m2, *self.bits); d.eye(1.1, 0.75); e.eye(1.1, 0.75); [a.grip(s, 0.95) for a in (d, e) for s in 'LR']
        for k, m in enumerate(self.bg): x, y = ((-62, 95), (48, 120), (-20, 160), (88, 90), (10, 210))[k]; m.location = (x, y - 9 * (t - 17.2), 0)
        if self.real: [setattr(o, 'hide_render', k[0] != i) for k, v in self.cl.items() for o in v]
        if i == 0:                                        # Duelist comes out of the sun and cuts one in half
            hop = V((-26 + 44 * q, 26 - 30 * q, 0)); z = 27 + 34 * q - 46 * q * q; w = seg(q, 0.45, 0.62); f = -0.62; hx = hop + V((0, 0, z)); arm = lerp(2.55, -0.1, w); F3 = eul(f).to_3x3(); sh = hx + V((0, 0, 11)); at = sh + F3 @ V((math.cos(1.57 - arm) * 9 + 4, 0.5, math.sin(arm - 0.9) * 13)); dr = F3 @ V((math.sin(arm) * 0.6 + 0.4, 0, math.cos(arm - 0.6)))
            e.set(body(e, hx, f, (0, 0.10 + 0.45 * w, 0), (0, -0.35 + 0.95 * w, 0), (0, 0.10 + 0.25 * w, 0), feet={'L': (*(hx + F3 @ V((5 + 3 * w, 2.4, -13))), f, 0.5), 'R': (*(hx + F3 @ V((-9 + 5 * w, -2.6, -14 + 1 * w))), f, 1.1)}, hands={'R': (at + F3 @ V((0, -1.2, 0)), dr, F3 @ V((0, 1, 0)), (0, -1, 0)), 'L': (at + F3 @ V((0, 1.2, -1.0)), dr, F3 @ V((0, -1, 0)), (0, 1, 0))}))
            d.set(body(d, (-60, 60, 21), 0)); c = seg(q, 0.56, 0.60) * max(q - 0.58, 0) * 2.4; self.m1.location = (19, -1, 0); self.m1.rotation_quaternion = Euler((0.35 * c, 0, 0.55)).to_quaternion(); self.m1u.location = V((19, -1, 0)) + V((9, -12, 14)) * c + V((0, 0, -30)) * c * c; self.m1u.rotation_quaternion = Euler((0.8 * c, 1.1 * c, 0.55)).to_quaternion()
            S.view(V((8 - 5 * q, -66 + 5 * q, 5)) + j * (0.3 + 1.5 * hit(t, 17.68, 8, 60)), V((-2 + 10 * q, 0, 40 - 8 * q)), 28, -0.06, 2.8 if self.real else 0, hx)
        elif i == 1:                                      # Drifter's fist, from behind the thing it hits
            w = seg(q, 0.30, 0.44); g = max(q - 0.43, 0); hx = V((0, 24 - 16 * seg(q, 0, 0.45), 19.4)); f = -PI / 2; fist = V((-4.5, 12, 24)).lerp(V((-0.5, -13.0, 30)), w)
            d.set(body(d, hx, f, (0.45 - 0.9 * w, 0.30, 0), (0.35 - 0.85 * w, 0.22, 0), (0.05, 0.10, 0), feet={'L': (4, 14 - 8 * seg(q, 0, 0.4), 3, f, 0), 'R': (-4.5, 33 - 6 * w, 4.5, f - 0.3, 0.6)}, hands={'R': (fist, V((0, -1, 0.05)), V((0.3, 0, -1)), (-0.3, -0.9, 0.1)), 'L': (hx + V((9, -6 + 8 * w, 9)), V((-0.3, -0.7, 0.7)), V((-1, 0, 0)))}))
            e.set(body(e, (60, 90, 21), 0)); self.m2.location = V((0, -14, 0)) + V((-3, -92, 26)) * g * 1.5 + V((0, 0, -30)) * g * g; self.m2.rotation_quaternion = Euler((1.1 * g * 1.6 - 0.10 * w, 0.7 * g, PI + 0.3)).to_quaternion()
            for k in range(5): self.bits[k].location = V((0, -14, 30)) + V((((k * 37) % 11 - 5) * 7, -60 - k * 12, 14 - k * 3)) * g * 1.6 if g > 0 else V((0, -9000, 0)); self.bits[k].rotation_quaternion = Euler((g * 9 + k, g * 6, k)).to_quaternion()
            S.view(V((-34 + 6 * q, -58, 10)) + j * (0.4 + 5 * hit(t, 18.42, 7, 70)), V((1, 6, 32)), 32, 0.07, 2.8 if self.real else 0, (0, 4, 30))
        elif i == 2:                                      # close: the bolt in his shoulder takes a hit and holds
            k = hit(t, 18.98, 9, 34); w = seg(t, 18.80, 18.98) ; f = -PI / 2 + 0.55 - 0.35 * seg(t, 19.05, 19.3); d.set(body(d, (0, 0.8 * k, 21), f, (0, 0.15, -0.08 * k), (0.15 - 0.2 * k, 0.18, -0.12 * k), (0.25 - 0.75 * seg(t, 19.06, 19.24), 0.12 + 0.06 * k, -0.06), arms={'L': (0.5, 0.3, 1.2), 'R': (-0.2, 0.35, 0.9)})); e.set(body(e, (60, 90, 21), 0)); p, n = socket_world(d); self.sp = p
            self.bits[0].location = p + V((-22, -9, 13)) * (1 - w) * 1.0 + n * 1.5 + (V((-34, -7, 13)) * max(0, t - 18.98) * 4); self.bits[0].rotation_quaternion = Euler((t * 14, t * 9, 0)).to_quaternion(); S.view(p + V((-9, -30, 0.5)) + j * (0.12 + 0.7 * abs(k)), p + V((4.5, 0, 3.6)), 44, -0.05, 2.0 if self.real else 0, p); S.area('bolt', p + V((-9, -24, 9)), p, 5, 0.75, (1.0, 0.78, 0.5), spread=0.35)          # the bolt must be seen here
        else:                                             # the whole field goes up behind them
            u = (t - 19.4) * 0.42; f = -PI / 2; g = gait(d, u, (-15, 38), f + 0.05, 110, 0.56, 0.2, 0.30, 7, 20.3, 1.1, 0.35, 0.9, 1.3, 0.2, (0, 0, 0), 0.05, 1.7, 0.3); d.set(body(d, **g)); g = gait(e, u, (13, 30), f - 0.06, 110, 0.52, 0.55, 0.30, 7, 20.3, 1.1, 0.42, 0.9, 1.3, 0.2, (-0.3, 0.05, 0), 0.05, 1.7, 0.3); e.set(body(e, **g))
            for k, b in enumerate(self.bits): r = np.random.default_rng(k); a, v = V((r.uniform(-60, 60), 75, r.uniform(15, 45))), V((r.uniform(-45, 45), -230 - 60 * r.uniform(), r.uniform(10, 70))); b.location = a + v * u * 1.2 + V((0, 0, -90)) * u * u; b.rotation_quaternion = Euler((u * r.uniform(5, 14), u * r.uniform(5, 14), k)).to_quaternion(); b.scale = (r.uniform(0.7, 1.8),) * 3
            self.m1u.location = V((34, 60, 26)) + V((-14, -190, 40)) * u - V((0, 0, 90)) * u * u; self.m1u.rotation_quaternion = Euler((u * 7, u * 3, 1)).to_quaternion(); S.view(V((2, -52 - 20 * u, 6)) + j * 1.2, V((0, 10 - 20 * u, 32)), 27, 0.03, 2.8 if self.real else 0, (0, 10, 25))
        if i != 2: S.area('bolt', (0, -9000, 0), (0, -9000, 1), 5, 0, (1, 1, 1), spread=0.5)
        d.cloth(t, (0, 0.9, 0.2)); e.cloth(t, (-0.2, 0.9, 0.2))
        fl = {0: 7 * math.exp(-max(0, t - 17.68) * 9) * (t > 17.68), 1: 7 * math.exp(-max(0, t - 18.42) * 9) * (t > 18.42), 2: 3.5 * math.exp(-max(0, t - 18.98) * 12) * (t > 18.98), 3: 0}[i]; S.point('spark', {0: (16, -8, 34), 1: (0, -8, 32), 2: V(getattr(self, 'sp', (0, 0, 0))) + V((-4, -6, 3)), 3: (0, 0, 0)}[i], fl, (1.0, 0.6, 0.3), 2); fk = 26 * math.exp(-max(0, t - 19.45) * 1.2) * (t > 19.45); S.point('blast', (-10, 110, 55), fk * 5 if i == 3 else 9, (1.0, 0.45, 0.14), 20)
    def paint(self, p, t):
        i, q = self.u(t); self.base(p, t, dens=0.0024); p.column((-140, 330, 0), t, 260, 28, 3, heat=0.9); p.column((170, 360, 0), t, 300, 30, 8, heat=0.8); fl = 0.0
        if i == 0: p.boom(0.25 + (t - 17.2) * 0.8, (-36, 170, 8), 85, 11); p.shaft(self.pt(), 0.5); s = t - 17.68; p.burst(s, (17, -7, 33), 120, 120, 1, w=0.10, k=1.2); p.glare((17, -7, 33), 13, 1.8 * math.exp(-s * 14) if s > 0 else 0, (0.7, 0.85, 1.0)); p.burst(s, (17, -7, 33), 170, 80, 2, (0.02, 0.02, 0.02), 0.17, 0.8, add=False)
        if i == 1: p.boom(0.35 + (t - 18.05), (60, 150, 6), 70, 21); s = t - 18.42; p.shaft(self.pt(), 0.35); p.burst(s, (-0.5, -15, 31), 130, 150, 3, w=0.11, dirn=(0, -0.6, 0.3), k=1.2); p.glare((-0.5, -15, 31), 12, 2.0 * math.exp(-s * 13) if s > 0 else 0); p.burst(s, (0, -16, 28), 170, 115, 4, (0.02, 0.02, 0.02), 0.17, 0.8, (0, -0.8, 0.2), add=False)
        if i == 2: p.boom(t - 18.7, (-50, 130, 8), 80, 31); s = t - 18.98; p.burst(s, self.sp, 120, 55, 5, dirn=(-0.4, 0.0, 0.5), w=0.045, k=1.3); p.glare(self.sp, 4, 2.0 * math.exp(-s * 13) if s > 0 else 0)
        if i == 3: u = (t - 19.4) * 0.42; p.boom(u + 0.03, (-15, 100, 4), 105, 41, 70, 2.2, 0.8); p.boom(u - 0.10, (60, 130, 4), 80, 43, 50, 2.2, 0.8); p.boom(u - 0.05, (-85, 140, 4), 80, 44, 50, 2.2, 0.8); p.burst(u, (-10, 95, 10), 260, 330, 9, w=0.5, life=1.4, k=1.2, sp=0.012); fl = 0.55 * math.exp(-(t - 19.4) * 16)
        p.embers(t, (-70, 70, -50, 130), 130, 65, wind=(10, -14, 8)); p.rain(t, 0.7, slow=0.4 if i in (0, 3) else 1.0); p.flare(self.pt(), 0.8 if i != 3 else 0.2); s = [17.68, 18.42, 18.98, 99][i]; fl += 0.35 * math.exp(-(t - s) * 26) if t >= s else 0; p.blur_radial(0.03 * math.exp(-(t - s) * 9) if t >= s else 0); p.passing(clamp((t - 20.15) / 0.22)); return p.finish(exp=1.1, bloom=0.13, vig=0.4, flash=fl, f=round(t * 24))


class Save(Field):
    """Slow. The shell comes for Drifter, he sees it too late, and a blue shape crosses the frame."""
    SUN = (-0.35, 1.0, 0.12); GROUND = dict(flat=60, size=300); RUB = dict(n=130, area=(-190, 190, -40, 300), keep=lambda x, y: abs(x) < 46 and y < 50); WIND = (-1.0, 1.0, 0.3)
    def extra(self): self.bg = [machine(f'b{i}', self.real, ph=0.2 * i, arms=(0.4 * i - 0.5, 0.9 - 0.3 * i)) for i in range(4)]; ruins(self.real, [(-180, 420, 60, 150), (150, 500, 70, 180), (290, 430, 60, 120)])
    def shell(self, t): return V((130, 175, 62)).lerp(V((13.5, 1, 30)), clamp((t - 20.4) / 1.86) ** 1.35)
    def pose(self, t):
        u = t - 20.4; d, e = self.d, self.e; see = seg(t, 20.85, 21.25); f = -PI / 2 + 0.25; up = seg(t, 21.05, 21.9); b = self.shell(t)
        d.set(body(d, (-9 - 2.5 * up, 6, 20.6), f + 0.5 * see, (0.1, 0.06 - 0.16 * up, 0), (0.15 * see, 0.12 - 0.22 * up, 0), (0.95 * see, 0.12 - 0.20 * see, 0), feet={'L': (-4.5, 5, 3, f + 0.5, 0), 'R': (-14, 11, 3, f - 0.3, 0)}, hands={'L': (V((-1, -3, 17)).lerp(V((-2, -2, 33)), up), V((0.5, 0.2, 0.9)), V((-0.7, -0.3, 0)))}, arms={'R': (-0.15, 0.35 + 0.3 * up, 0.9)})); d.eye(1 + 0.7 * see, 0.75 + 0.35 * see)
        q = seg(t, 20.95, 22.3) * 0.5 + clamp((t - 20.95) / 1.35) * 0.5; hx = V((-46, -20, 13)).lerp(V((5, -1, 24.5)), q) + V((0, 0, 5 * math.sin(PI * q))); fc = 0.25 + 0.15 * q; F = eul(fc).to_3x3(); op = seg(q, 0.35, 0.95)
        e.set(body(e, hx, fc, (0, 0.95 - 0.75 * q, 0), (0, 0.10 - 0.35 * op, 0), (0, -0.55 + 0.35 * q, 0), feet={'L': (*(hx + F @ V((-13 + 8 * op, 3.5, -12 + 1 * op))), fc, 1.2), 'R': (*(hx + F @ V((-17 + 6 * op, -3.0, -7 - 3 * op))), fc, 1.3)}, hands={'L': (hx + F @ V((9 - 2 * op, 9 + 8 * op, 14 + 2 * op)), F @ V((0.5, 0.9, 0.3)), F @ V((1, 0, 0)), (-0.6, 0.3, -0.3)), 'R': (hx + F @ V((10 - 3 * op, -9 - 8 * op, 13 + 2 * op)), F @ V((0.5, -0.9, 0.2)), F @ V((1, 0, 0)), (-0.6, -0.3, -0.3))})); e.eye(1.3); [a.grip(s, g) for a, g in ((d, 0.45), (e, 0.08)) for s in 'LR']
        d.cloth(t, (-0.3 - 0.4 * up, 0.3, 0.1)); e.cloth(t, (-1.0, 0, 0.1))
        for k, m in enumerate(self.bg): x, y = ((-80, 130), (60, 170), (-30, 210), (120, 150))[k]; m.location = (x, y - 3 * u, 0)
        self.S.view(V((-3 + 3 * u, -72 + 3 * u - 12 * q, 9 + u)) + self.hand(t, 1.2), V((0 + 1.0 * u, 0, 30 + 8 * q)), 33, -0.03, 2.4 if self.real else 0, (-8, 3, 30)); self.S.point('shell', b, 1.5 + 30 * clamp((t - 21.2) / 1.0) ** 2, (1.0, 0.5, 0.18), 3)
    def paint(self, p, t):
        self.base(p, t, dens=0.0024); p.column((-150, 330, 0), t * 0.4, 260, 28, 3, heat=0.9); p.boom(0.8 + (t - 20.4) * 0.35, (-60, 190, 6), 75, 13); p.shaft(self.pt(), 0.45); b = self.shell(t); q = clamp((t - 20.4) / 1.78)
        for i in range(26):
            s = t - i * 0.035
            if s > 20.2: c = self.shell(max(s, 20.4)); p.puff(c, 1.2 + i * 0.35, max(0, 1.3 - i * 0.16), SMOKE, 0.55 * (1 - i / 26), i, i * 1.3 + t)
        p.glare(b, 7 + 5 * q, 1.6 + 2.0 * q); p.burst((t * 3) % 0.4, b, 40, 60, int(t * 7), k=0.9); p.embers(t * 0.4, (-70, 70, -50, 130), 130, 65, wind=(10, -14, 8)); p.rain(t, 0.9, slow=0.16); p.flare(self.pt(), 0.7); p.flare(b, 0.5 + 0.9 * q ** 3, streak=1.6); p.passing(1.0 + clamp((t - 20.40) / 0.24))
        return p.finish(exp=1.1, bloom=0.13, vig=0.4, flash=float(sm((t - 22.24) / 0.08)), f=round(t * 24))


if __name__ == '__main__': main({'3b_horizon': Horizon, '4a_run': Run, '4b_clash': Clash, '4c_save': Save})
