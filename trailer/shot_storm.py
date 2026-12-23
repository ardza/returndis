"""The storm shots: the match cut on the bolt, the walk with the tower going up behind them, and the last charge.

  python shot_storm.py opening <tier> <width> <samples> <fps> [film frames]          2_match and 3a_walk, one take
  python shot_storm.py 6_charge <tier> <width> <samples> <fps> [t0 t1] [force]

Same stage, sky and grade as the animator's shots (act.py, fx.py).
"""
from shot_battle import *
import robots

CAM = -PI / 2                                                             # facing the camera
STEPS = 1.2                                                               # two steps in 1.2 s, both brothers in step; a foot lands at 10.6, 11.2, ... with the sound


def frame_on(S, eye, p, u, v, lens):
    """Aim so that world point p lands at picture position u, v (0..1 from the upper left)."""
    eye, p = V(eye), V(p); d = p - eye; f = d.normalized(); asp = S.s.render.resolution_x / S.s.render.resolution_y
    for _ in range(4): r = f.cross(V((0, 0, 1))).normalized(); up = r.cross(f); k = d.dot(f) * 36 / lens; f = (d - r * (u - 0.5) * k - up * (0.5 - v) * k / asp).normalized()
    return eye + f * d.length


def storm_sky(p, sun, t):
    """The storm front painted for the first still (textures.py), wrapped around the horizon: teal overhead, burning where the sun breaks through."""
    import fx, cv2; I = fx.cache('front', lambda: cv2.GaussianBlur((cv2.imread(os.environ['TRAILER_TEX'] + '/sky.png', -1)[..., ::-1].astype(np.float32) / 65535) ** 2, (0, 0), 1.2)); H, W = I.shape[:2]
    d = p.dir / np.linalg.norm(p.dir, axis=-1, keepdims=True); az = np.arctan2(d[..., 0], d[..., 1]) - math.atan2(sun[0], sun[1]); u = 0.5 + az / math.radians(100) + t * 0.002; u = 1 - np.abs((u % 2) - 1); el = np.maximum(d[..., 2] / np.maximum(np.hypot(d[..., 0], d[..., 1]), 1e-3), 0); v = np.clip((el / math.tan(math.radians(50)) + 0.2), 0, 0.98)
    c = cv2.remap(I, (u * (W - 1)).astype(np.float32), ((1 - v) * (H - 1)).astype(np.float32), cv2.INTER_LINEAR).max(-1); c = np.clip(c * 2.2, 0, 3) ** 1.45; r = np.hypot(az * 0.62, (el - 0.055) * 1.5); near = np.exp(-(r / 0.30) ** 1.3); hz = np.exp(-el / 0.10) * np.exp(-np.abs(az) / 1.1); w = np.clip(near + 0.55 * hz, 0, 1)[..., None]
    tone = np.array([0.24, 0.62, 0.76], np.float32) * (1 - w) + np.array([3.3, 0.98, 0.17], np.float32) * w; s = c[..., None] * tone * 1.15 + np.array([0.9, 0.26, 0.045], np.float32) * (0.42 * near + 0.16 * hz)[..., None] + np.array([0.006, 0.014, 0.018], np.float32)
    q = np.hypot(az, (el - 0.075)); s = s + np.array([7.0, 3.6, 1.2], np.float32) * (fx.sm((0.026 - q) / 0.006) + 0.10 * np.exp(-q / 0.05))[..., None]; a = p.a[..., None]; p.rgb = p.rgb * a + s * (1 - a)


def cam_matrix(eye, tgt): return np.array(Matrix.Translation(V(eye)) @ (V(tgt) - V(eye)).to_track_quat('-Z', 'Y').to_matrix().to_4x4())

def motion(p, A, B, lens, n=22):
    """Motion blur from the camera's own move: every pixel is smeared along the way its point travels while the shutter is open (cameras A to B).
    What lies behind never picks up color from what stands in front, so the brothers keep one clean edge; the steps are shuffled per pixel, so nothing shows double."""
    import cv2; z0 = np.minimum(np.where(p.zf > 9e4, 3000, p.zf), 3000).astype(np.float32); X = p.o + p.dir * z0[..., None]; k = lens / 36 * p.W
    def uv(M): I = np.linalg.inv(M); q = X @ I[:3, :3].T + I[:3, 3]; w = np.maximum(-q[..., 2], 1.0); return q[..., 0] / w * k + p.W / 2, p.H / 2 - q[..., 1] / w * k
    (ax, ay), (bx, by) = uv(A), uv(B); m = p.W / 12; vx, vy = [np.clip(q, -m, m).astype(np.float32) for q in (bx - ax, by - ay)]; c = np.minimum(p.rgb, 12).astype(np.float32); near = cv2.erode(z0, np.ones((3, 3), np.uint8)); jit = np.random.default_rng(5).random(z0.shape).astype(np.float32) / n; tot = c * 0.05; W = np.full(z0.shape, 0.05, np.float32)
    for i in range(n): s = jit + (i / n - 0.5); x, y = p.px + vx * s, p.py + vy * s; w = (cv2.remap(near, x, y, cv2.INTER_NEAREST, borderMode=cv2.BORDER_REPLICATE) > z0 * 0.72).astype(np.float32); tot += cv2.remap(c, x, y, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE) * w[..., None]; W += w
    p.rgb = tot / W[..., None]; return p


class Storm(Field):
    SUN = (0.10, 1.0, 0.07); WIND = (3.4, 2.2, 0.5); GROUND = {'flat': 46.0}; RUB = {'keep': lambda x, y: abs(x) < 30 and -190 < y < 60}
    TOWER = (172, 430)
    def extra(self):
        T = [0]; bpy.app.handlers.render_pre.append(lambda *_: T.__setitem__(0, time.time())); bpy.app.handlers.render_post.append(lambda *_: print('   pure render %.1f s' % (time.time() - T[0]), flush=True))
        self.S.s.render.film_transparent = True; R = self.real; ruins(R, [(-210, 460, 70, 120), (-120, 520, 46, 84), (340, 500, 60, 96), (420, 470, 70, 130), (20, 620, 60, 60)]); x, y = self.TOWER; self.tower = ruins(R, [(0, 0, 58, 205)], seed=9); self.tower.rotation_mode = 'QUATERNION'; self.tower.location = (x, y, 0)
    def light(self, c, t, key=1.0):
        """Burning rim from both sides behind, one cool key from the front left, a little sky fill. It travels with them."""
        S = self.S; c = V(c); S.area('rimL', c + V((-85, 90, 62)), c + V((0, 0, 22)), 20, 420, (1.0, 0.40, 0.11)); S.area('rimR', c + V((80, 95, 50)), c + V((0, 0, 22)), 20, 520, (1.0, 0.42, 0.13)); S.area('key', c + V((-75, -62, 58)), c + V((0, 0, 24)), 16, 120 * key, (0.62, 0.88, 1.0)); S.area('fill', c + V((70, -90, 60)), c + V((0, 0, 20)), 70, 62, (0.42, 0.78, 0.92))
    def fire(self, t, t0, p, power=1.0):
        """The light of an explosion, on everything."""
        u = t - t0; k = 0 if u < 0 else min(1, u * 30) * (math.exp(-u * 2.2) + 0.25 * math.exp(-u * 0.7)) * (0.96 + 0.04 * math.sin(t * 31)); self.S.area('boom', p, (0, 0, 20), 50, 1 + 3200 * k * power, (1.0, 0.46, 0.14))
    def air(self, p, t):
        if p.a.min() > 0.9: p.a = np.where(p.z > 3e4, 0.0, 1.0).astype(np.float32); p.zf = np.where(p.a > 0.5, p.z, 1e5)
        import cv2; soft = cv2.GaussianBlur(cv2.medianBlur(p.a.astype(np.float32), 5), (0, 0), p.W / 1000); busy = np.clip(cv2.GaussianBlur(np.abs(p.a - soft), (0, 0), p.W / 360) * 9 - 0.25, 0, 1); a2 = p.a * (1 - busy) + soft * busy; col = p.rgb / np.maximum(p.a, 0.05)[..., None]; col = np.stack([cv2.medianBlur(col[..., i].astype(np.float32), 5) for i in range(3)], -1); p.rgb = p.rgb * (1 - busy[..., None]) + col * (a2 * busy)[..., None]; p.a = a2; p.zf = cv2.medianBlur(np.minimum(p.zf, 1e5).astype(np.float32), 5)     # blurred edges are speckled at few samples: smooth only those
        storm_sky(p, self.SUN, t); p.haze((0.030, 0.062, 0.075), 0.0013, self.SUN, (0.42, 0.13, 0.03), floor=0.25, top=50, near=80); self.smoke(p, t); p.shaft(self.pt(), 0.10)
    def behind(self, p, at, paint):
        """Paints something that stands at the point `at`. Where the picture is out of focus, whatever is in front hides it with an edge as soft as its own."""
        import cv2; w = getattr(p, 'soft', None)
        if w is None or w.max() < 0.05: return paint()
        z = float(p.proj(at)[2]); see = (p.zf > z).astype(np.float32); who = cv2.GaussianBlur(cv2.dilate((p.zf < 200).astype(np.float32), np.ones((3, 3), np.uint8)), (0, 0), 0.8); see = (see * (1 - w) + cv2.GaussianBlur(np.where(p.zf < 200, 1, see), (0, 0), 7 * p.W / 1080) * w) * (1 - who); old, zf = p.rgb.copy(), p.zf; p.zf = np.where(w > 0.02, 1e5, zf); paint(); p.zf = zf; p.rgb = old + (p.rgb - old) * see[..., None]
    def boom(self, p, *a, glare=True, **k):
        """One flash per blast: the fireballs that follow the first one roll without a glare of their own."""
        g = p.glare; p.glare = g if glare else (lambda *q: None); p.boom(*a, **k); p.glare = g
    def smoke(self, p, t):
        for at, h, w, n, heat in (((-150, 380, 0), 300, 28, 3, 0.6), ((210, 460, 0), 260, 24, 8, 0.4)): self.behind(p, at, lambda: p.column(at, t, h, w, n, heat=heat))


class Opening(Storm):
    """Shots 2_match and 3a_walk are one take: the bolt fills the lens, the camera falls back, the brothers set off, the tower goes up behind them. One simulation, one camera move, no join."""
    BOOM = 10.6; JOIN = 202
    def build(self): super().build(); self.t0, self.t1 = SHOTS['2_match']['in'], SHOTS['3a_walk']['out']
    def step(self, t):
        """Walking time: it stands still in mid-stride with both feet down, then picks up between 7.5 and 9.0 until it runs with the film again (a foot lands at 10.6)."""
        a, b = 7.5, 9.0; return t if t >= b else b - (b - a) / 2 + (0 if t <= a else (lambda k: (b - a) * (k ** 3 - k ** 4 / 2))((t - a) / (b - a)))
    def cam(self, t):
        c = V((0, 30 - 26 * (self.step(t) - 8.4), 0)); k = (t - 8.4) / 5; an = -0.50 + 0.72 * k; r = 134 - 33 * sm(max(k, 0) * 0.9); q = clamp((t - 6.2) / 3.2); q = q ** 3 * (10 - 15 * q + 6 * q * q)
        wide = c + V((math.sin(an) * r, -math.cos(an) * r, 5.5 + 3 * k)); far = c + V((0.5, 0, 25.2 + 5.6 * k + 1.6 * seg(t, 11.2, 13.0))); p, _ = socket_world(self.d); near = p + V((-23, -40, 0.5)); lens = 60 - 20 * q; tight = frame_on(self.S, near, p, 0.20, 0.76, 60); kick = math.exp(-max(0, t - self.BOOM) * 3.2) * (t > self.BOOM)
        return near.lerp(wide, q) + self.hand(t, 0.4 + 0.6 * q + 9 * kick), tight.lerp(far, q) + self.hand(t + 5, 0.3 + 0.5 * q + 5 * kick), lens, 2.4 + 0.6 * q, (p + V((2, -2, 0))).lerp(c + V((0, -5, 28)), q), c, q
    def pose(self, t):
        d, e, S = self.d, self.e, self.S; w = self.step(t) - 8.4; y0 = 30; live = 1 - seg(t, 7.4, 8.4); br = 0.014 * math.sin(t * 2.2) * live; gl = seg(t, 11.9, 12.4) + 0.95 * (1 - seg(t, 7.2, 7.9))
        a = gait(d, w, (-9.8, y0), CAM, 26.0, STEPS, 1 / 6, look=(0.05, 0.10, 0), arm=0.38, elbow=0.36, lean=0.11 - 0.05 * live); a['chest'] = (a['chest'][0], a['chest'][1] + br, a['chest'][2]); d.set(body(d, **a))
        a = gait(e, w, (9.8, y0 - 1.5), CAM, 26.0, STEPS, 4 / 6, arm=0.48, elbow=0.5, lean=0.15 - 0.08 * live, look=(-0.05 - 0.55 * gl, 0.10, -0.06 * max(gl, 0))); a['chest'] = (a['chest'][0], a['chest'][1] - br, a['chest'][2]); e.set(body(e, **a))
        for a, bs in ((d, (7.05, 9.5, 12.7)), (e, (7.6, 9.1, 11.95))): a.eye(1.0, 1 - 0.92 * math.exp(-(min(abs(t - b) for b in bs) / 0.05) ** 2)); a.grip('L', 0.6); a.grip('R', 0.65)
        eye, tg, lens, fs, fo, c, q = self.cam(t); S.view(eye, tg, lens, fstop=fs, focus=fo)
        x, y = self.TOWER; k = max(0, t - self.BOOM - 0.25); self.tower.rotation_quaternion = Euler((0.03 * k * k, -0.075 * k * k, 0)).to_quaternion(); self.tower.location = (x, y, -7.0 * k * k); self.tower_gone(t > self.BOOM + 1.35)
        self.light(c, t, 0.6 + 0.4 * q); self.fire(t, self.BOOM, c + V((70, 160, 80)))
    def tower_gone(self, gone):
        """Once the fire hides the tower it has fallen: otherwise its edges shine through the thinning smoke."""
        for o in [self.tower, *self.tower.children_recursive]: o.hide_render = gone
    def paint(self, p, t):
        x, y = self.TOWER; u = t - self.BOOM; self.air(p, t)
        if u >= 0: self.boom(p, u * 0.85, (x, y - 8, 40), 125, 5, 70, 4.2); self.boom(p, (u - 0.22) * 0.85, (x - 12, y - 14, 105), 95, 6, 50, 4.0, glare=False); self.boom(p, (u - 0.5) * 0.85, (x + 24, y - 20, 10), 120, 7, 50, 4.4, glare=False); p.burst(u, (x, y - 30, 70), 130, 210, 3, w=0.9, life=2.2, g=90, k=1.2)
        c = 30 - 26 * (self.step(t) - 8.4); p.embers(t, (-70, 70, c - 100, c + 90), 110, 60, wind=(22, -8, 6)); p.rain(t, 0.8); p.flare(self.pt(), 0.8); return p.finish(exp=1.10, bloom=0.11, con=1.06, f=round(t * 24), flash=0.42 * math.exp(-u * 6.5) if u >= 0 else 0)


def opening(tier, W, spp, fps, only=None):
    """All frames that are not there yet, or the ones asked for."""
    s = Opening('2_match', True, W, spp); f0, f1 = round(6.0 * FPS), round(13.4 * FPS)
    for f in only or range(f0, f1, round(24 / fps)): d = f'{OUT}/shots/{tier}/' + ('2_match' if f < Opening.JOIN else '3a_walk'); os.makedirs(d, exist_ok=True); (only or not os.path.exists(f'{d}/{f:05d}.jpg')) and s.frame(f / FPS, f'{d}/{f:05d}.jpg')


def blend(A, B, k):
    """Between two whole poses, bone by bone."""
    if k <= 0: return A
    if k >= 1: return B
    out = {}
    for b in A: (p, q, _), (r, s, _) = A[b].decompose(), B[b].decompose(); out[b] = Matrix.LocRotScale(p.lerp(r, k), q.slerp(s, k), None)
    return out


class Charge(Storm):
    GO, RUN = 35.05, 34.80                                            # the cut falls in the middle of their turn into the run
    def dist(self, t): g = max(0, t - self.RUN); return 105 * (g - (1 - math.exp(-g * 5)) / 5)
    def cam(self, t):
        """A fast sweep on the sunset side while they stand back to back, then a hard cut to right behind them."""
        g = t - self.GO
        if g < 0: q = clamp((t - 32.6) / (self.GO - 32.6)); an = lerp(-0.92, 0.50, 0.25 * q + 0.75 * sm(q)); R = 138 - 14 * sm(q * 1.3); return V((math.sin(an) * R, -math.cos(an) * R, 5.5 + 2 * q)) + self.hand(t), V((0, 0, 24.6 + 1.5 * seg(t, 33.35, 34.1))) + self.hand(t + 3, 0.7)      # tilts up a touch: air above Duelist's ears
        c = V((0, self.dist(t), 0)); return c + V((0, -118 + 8 * g, 8 - 2 * g)) + self.hand(t, 3), c + V((0, 30, 27.5 + 1.5 * g)) + self.hand(t + 3, 1.4)
    def extra(self):
        super().extra(); self.tower.hide_render = True; self.bl = robots.sword(self.e.b['handR']); self.bl.rotation_quaternion = Euler((0, 0.2, 0)).to_quaternion() @ Euler((PI / 2, 0, 0)).to_quaternion(); self.bl.location = (2.4, 0, -0.6)
    def pose(self, t):
        d, e, S = self.d, self.e, self.S; up = seg(t, 32.62, 33.25); spring = up + 0.10 * hit(t, 33.2, 6, 14); tn = seg(t, 33.35, 33.85); go = t - self.GO; br = 0.02 * math.sin(t * 5)
        run = seg(t, self.RUN, self.RUN + 0.5); dist = self.dist(t); A = {}
        if run < 1:
            # hand in hand, one pull, and around until they stand back to back
            fd, fe = -(PI - 0.62) * tn, PI + (PI - 0.62) * tn; hx = 9.0 - 0.6 * tn; hd = V((-hx, 0, 20.4 + 0.8 * up)); he = V((hx + 9 * (1 - up), 0, 7.5 + 13.5 * min(spring, 1.05))); m = V((0.5 + 2.5 * (1 - up), -1.5, 14 + 12 * up)); low = 1 - up
            fw = lambda h, f, w, s: V((h.x, h.y, 0)) + eul(f) @ V((w, s, 0)); lift = 2.6 * math.sin(math.pi * tn)
            df = {'L': (*fw(hd, fd, 3.2, 3.2).xy, 3 + lift, fd + 0.2, 0), 'R': (*fw(hd, fd, -3.2 - 2 * low, -3.2).xy, 3, fd - 0.35, 0)}; ef = {'L': (*fw(V((hx, 0, 0)), fe, 2.8, 3.4).xy, 3, fe + 0.3, 0), 'R': (*fw(V((hx, 0, 0)), fe, -2.6, -3.4).xy, 3 + lift, fe - 0.3, 0)}
            g = lambda s, x, y, z, h, f: (h + eul(f) @ V((x, y, z)), eul(f) @ V((0.55, 0.0, 0.83)), eul(f) @ V((0, 1 if s == 'R' else -1, 0)))
            wr = lambda sg: (m + V((sg * 1.6, 0, -0.6)), V((-sg, 0, 0.35 * -sg)), V((0, sg, 0))); rd = {'L': g('L', 9.5, 4.5, 6.5, hd, fd), 'R': g('R', 8.5, -4.5, 5.0, hd, fd)}; re_ = {'L': g('L', 9.0, 5.0, 7.5, he, fe), 'R': (he + eul(fe) @ V((8.5, -5.5, 4.5)), eul(fe) @ V((0.02, 0.0, 1.0)), eul(fe) @ V((0, -1, 0)))}
            mix = lambda A, B, k: tuple(V(a).lerp(V(b), k) for a, b in zip(A, B)); k = seg(t, 33.35, 33.9)
            A[d] = (body(d, hd, fd, (0.0, 0.10 - 0.20 * math.sin(math.pi * up), 0), (0, 0.08 + br + 0.25 * low, 0), (0, 0.05 + 0.2 * low, 0), feet=df, hands={'R': mix(wr(-1), rd['R'], k), **({'L': rd['L']} if k > 0.02 else {})}, arms={'L': (0.35, 0.35, 1.1)}))
            A[e] = (body(e, he, fe, (0, -0.55 * low + 0.10, 0), (0, 0.08 - br - 0.15 * low, 0), (0, 0.05 - 0.1 * low, 0), feet=ef, hands={'R': mix(wr(1), re_['R'], k), **({'L': re_['L']} if k > 0.02 else {})}, arms={'L': (-0.3 * low + 0.3, 0.5, 0.8)}))
            for a in A: A[a] = {b: Matrix.Translation((0, dist * 0.6, 0)) @ m for b, m in A[a].items()}
        if run > 0:
            G = lambda a, x, ph, cy: gait(a, dist / 105, (x, 0), PI / 2, 105, cy, ph, 0.3, 7, 20.3, 1.1, 0.42, 0.95, 1.35, 0.2, chest_pitch=0.10); B = {d: body(d, **G(d, -8.5, 0.1, 0.56)), e: body(e, **G(e, 8.5, 0.55, 0.52))}; A = {a: blend(A[a], B[a], run) for a in A} if A else B
        d.set(A[d]); e.set(A[e]); self.light((0, dist, 0), t, 1.1 - 0.2 * run)
        d.eye(1.1); e.eye(1.1); d.grip('L', 0.9 if up == 1 else 0.6, 0.7); d.grip('R', 0.9, 0.7); e.grip('L', 0.85, 0.7); e.grip('R', 0.95, 0.8)
        for o in self.bl.children: o.hide_render = t < 33.66
        eye, tg = self.cam(t); S.view(eye, tg, 40, fstop=3.5, focus=V((0, dist, 24)))
        b = next(((q0, p0) for q0, p0 in ((35.5, (90, 260, 90)), (34.45, (120, 60, 90)), (33.6, (-120, 160, 90))) if t >= q0), None); self.fire(t, b[0] if b else 99, b[1] if b else (0, 200, 90), 0.8 if go < 0 else 0.3)
    def paint(self, p, t):
        self.air(p, t); p.column((120, -420, 0), t, 300, 28, 5, heat=0.5); p.column((-420, -40, 0), t, 300, 28, 6, heat=0.5); p.column((430, 60, 0), t, 280, 28, 7, heat=0.4)
        for q0, at, sz, sd in ((33.6, (-230, 330, 5), 85, 15), (34.45, (300, 120, 5), 95, 16), (34.0, (-120, -360, 5), 90, 18), (35.5, (150, 380, 5), 100, 17), (35.75, (-140, 420, 5), 110, 19)):
            if t >= q0: self.boom(p, (t - q0) * 0.9, at, sz, sd, 46, 3.2, glare=q0 not in (34.0, 35.75)); p.burst(t - q0, (at[0], at[1], 25), 60, 150, sd, w=0.6, life=1.4)
        s = max(t - 1 / 96, self.GO) if t >= self.GO else t - 1 / 96; motion(p, cam_matrix(*self.cam(s)), cam_matrix(*self.cam(min(t + 1 / 96, self.GO - 1e-4) if t < self.GO else t + 1 / 96)), 40)
        y = self.dist(t); p.embers(t, (-80, 80, y - 90, y + 140), 110, 60, wind=(22, 0, 7)); p.rain(t, 0.75); p.flare(self.pt(), 0.8 - 0.45 * seg(t, 34.8, 35.3)); k = 0.95 * (1 - seg(t, 32.58, 32.58 + 7 / 24)) ** 2.2; p.rgb = p.rgb * (1 - k) + np.array([0.72, 0.88, 1.0], np.float32) * 2.6 * k; return p.finish(exp=1.10 - 0.25 * seg(t, 34.8, 35.3) + 1.5 * seg(t, 35.7, 36.4), bloom=0.12, con=1.06, f=round(t * 24), flash=0.55 * seg(t, 35.8, 36.4))


if __name__ == '__main__':
    if sys.argv[1] == 'opening': opening(sys.argv[2], int(sys.argv[3]), int(sys.argv[4]), float(sys.argv[5]), [int(x) for x in sys.argv[6:]] or None)
    else: main({'6_charge': Charge})
