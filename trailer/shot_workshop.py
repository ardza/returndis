"""Shots 1a and 1b: Mom's workshop. Black, a lamp, two old metal hands, one brass bolt, two small robots.

  python shot_workshop.py <1a_hands|1b_taps|all> <tier> <width> <samples> <fps> [t0 t1] [force] [stand]
"""
from act import *

def sm_(k): return k * k * (3 - 2 * k)
LAMP = (1.0, 0.56, 0.24)


class MomHand:
    """Mom's right (side 1) or left hand. at(point, d, palm): the pinch point of thumb and finger on that point, fingers along d."""
    def __init__(self, real, side, k=1.0):
        self.side, self.real = side, real
        if real:
            import shot_bench as SB, robots as R; self.R = R; self.root, self.h = SB.old_hand(mom_slots(SB))
        else:
            f = object.__new__(Flat); f.who = 'mom'; self.root = empty('momhand'); f.b = {'handL': empty('hl', self.root), 'handR': empty('hr', self.root)}; g = plain('momgrey', (0.75, 0.62, 0.5, 1), 0.6); f.hands([g] * 10); self.f = f; self.s = 'R' if side == 1 else 'L'
            for c in f.b['handL' if side == 1 else 'handR'].children_recursive: c.hide_render = True
            loft('arm', [(-0.4, 1.1, 1.1), (-2.5, 1.5, 1.5), (-9, 1.9, 1.9), (-14, 1.6, 1.6)], g, f.b['hand' + self.s], 10, 'z').rotation_quaternion = Euler((0, math.pi / 2, 0)).to_quaternion()
        self.sc = V((k, k * (side if real else 1), k)); self.root.scale = self.sc * U; self.root.rotation_mode = 'QUATERNION'; self.k = k
    def curl(self, c, thumb, index=None):
        if self.real: self.R.pose_hand(self.h, [c if index is None else index, c, c + 0.06, c + 0.1], thumb, 0.06)
        else: self.f.grip(self.s, c, thumb, index)
    def gap(self):
        bpy.context.view_layer.update(); a, b = (self.h['fingers'][0][2], self.h['thumb'][1]) if self.real else (self.f.fing[self.s][0][0][2], self.f.fing[self.s][1][1]); return ((a.matrix_world @ V((0.8, 0, 0))) - (b.matrix_world @ V((1.0, 0, 0)))).length / U
    def close(self, w):
        """Finger and thumb settings that hold something w wide."""
        best = (9e9, 0.4, 0.4)
        for i in range(12):
            for j in range(9): c, th = 0.15 + i * 0.06, j * 0.16; self.curl(c, th, c); best = min(best, (abs(self.gap() - w), c, th))
        print('grip', self.side, best, flush=True); return best[1:]
    def tip(self, both=True):
        bpy.context.view_layer.update(); a, b = (self.h['fingers'][0][2], self.h['thumb'][1]) if self.real else (self.f.fing[self.s][0][0][2], self.f.fing[self.s][1][1]); i = self.root.matrix_world.inverted(); p = a.matrix_world @ V((0.8, 0, 0)); return i @ ((p + b.matrix_world @ V((1.0, 0, 0))) / 2 if both else p)
    def at(self, point, d, palm, both=True):
        m = frame(V(d), V(palm) * -1, V((0, 0, 0))); self.root.rotation_quaternion = m.to_quaternion(); self.root.location = (V(point) - m.to_3x3() @ (self.tip(both) * self.sc)) * U


def mom_slots(SB):
    """Metal that has been handled for decades."""
    if 'momS' not in _M:
        sm_ = LK.plain('seam_m', (0.006, 0.005, 0.004, 1), 0.8); st = SB.old_metal('steel', (0.36, 0.34, 0.31, 1), 0.35, 0.30); sh = SB.old_metal('shell', (0.23, 0.20, 0.165, 1), 0.55, 0.36, 0.8); dk = SB.old_metal('dark', (0.13, 0.12, 0.11, 1), 0.45, 0.40); S = LK.Slots([sh, dk, dk, st, dk, sm_, sm_, sh, sm_, st, sm_]); S.strap = sm_; _M['momS'] = S
    return _M['momS']
_M = {}


class Workshop(Shot):
    def build(self):
        S, R = self.S, self.real; _M.clear(); st = stage(); self.d = self.actor('drifter', small=True); self.e = self.actor('duelist', small=True); self.d.at(0, 0); self.e.at(12.5, 2.5)
        wood = plain('wood', (0.45, 0.42, 0.38, 1), 0.7); wall = plain('wall', (0.2, 0.2, 0.2, 1), 0.9); tin = plain('tin', (0.35, 0.35, 0.36, 1), 0.5)
        if R:
            m, n, out = material('benchwood'); p = n('ShaderNodeTexCoord').outputs['Object']; g = n.noise(n.scale(p, (0.05, 1.1, 1)), 1.6, 6, 0.65); st_ = n.noise(p, 0.16, 4); c = n.mix(g, (0.028, 0.012, 0.005, 1), (0.23, 0.115, 0.05, 1)); c = n.mix(n.ramp(st_, 0.52, 0.66), c, (0.012, 0.007, 0.005, 1)); n.put(out, 'Surface', n('ShaderNodeBsdfPrincipled', Base_Color=c, Roughness=n.ramp(st_, 0.5, 0.65, 0.55, 0.25), Normal=n('ShaderNodeBump', Strength=0.9, Distance=0.02, Height=g).outputs[0]).outputs[0]); wood = m
            wall = plain('wall', (0.030, 0.022, 0.018, 1), 0.85); tin = LK.metal('tin', (0.30, 0.26, 0.22, 1), 0.35, 0.0, 0.9)
        for i in range(8): box('plank', (0, -14 + i * 7.1, -1), (150, 6.9, 2), wood, st, bevel=0.15)
        box('wall', (0, 62, 30), (260, 2, 120), wall, st); r = np.random.default_rng(3)
        for z in (12, 27, 42): box('shelf', (0, 55, z), (170, 9, 1.4), wood, st)
        for i in range(70):                               # jars, tins, springs and spare parts out of focus on the shelves
            z = (12.7, 27.7, 42.7)[i % 3]; x = r.uniform(-75, 75); h = r.uniform(2.5, 9); w = r.uniform(1.2, 3.4); loft('jar', [(0, w, w), (h * 0.8, w, w), (h * 0.85, w * 0.7, w * 0.7), (h, w * 0.7, w * 0.7)], tin if i % 3 else wood, st, 12).location = (x, r.uniform(52, 57), z)
        for x, y, h, w in ((-26, 20, 9, 3.2), (-21, 26, 6, 2.2), (30, 22, 11, 3.6), (36, 15, 5, 2.6), (24, 30, 8, 2)): loft('pot', [(0, w, w), (h, w, w), (h + 0.3, w * 0.85, w * 0.85)], tin, st, 16, bevel=0.1).location = (x, y, 0)
        for i in range(46): a = r.uniform(0, TAU); q = r.uniform(0.35, 0.9); o = loft('nut', [(0, q, q), (q * 0.9, q, q)], tin, st, 6, bevel=0.06); o.location = (r.normal(4, 14), r.uniform(-12, 14), 0); o.rotation_quaternion = Euler((0, 0, a)).to_quaternion()
        for i in range(5): o = box('tool', (r.uniform(-30, 34), r.uniform(4, 16), 0.5), (r.uniform(9, 15), 0.8, 0.8), tin, st, 0.15); o.rotation_quaternion = Euler((0, 0, r.uniform(0, 3))).to_quaternion()
        self.a = MomHand(R, -1, 1.0); self.c = MomHand(R, 1, 1.0); S.world((0.10, 0.20, 0.28), 0.10); self.g = self.a.close(1.25)
    def pose(self, t):
        S = self.S; b = 0.10 * math.sin(t * 1.4); wake = seg(t, 5.15, 5.45); wk2 = seg(t, 5.22, 5.55); up = keys(t, (5.2, 0.0), (5.7, 1.0)); tap = max(math.exp(-((t - 4.0) / 0.055) ** 2), math.exp(-((t - 4.5) / 0.055) ** 2)); jolt = hit(t, 4.0, 14, 45) + hit(t, 4.5, 14, 45)
        d, e = self.d, self.e; f = -math.pi / 2; one = self.id == '1a_hands'
        d.set(body(d, (0, 0, 22.2), f, (0, 0.03, 0.015 * jolt), (0, 0.10 - 0.08 * up, 0.03 * jolt), (0.0 + 0.10 * up, 0.42 - 0.40 * up + 0.02 * jolt, -0.05), arms={'L': (0.05, 0.12, 0.2), 'R': (0.04, 0.10, 0.18)})); d.eye(wake * (1 + 0.8 * math.exp(-((t - 5.42) / 0.09) ** 2)), 0.3 + 0.7 * seg(t, 5.2, 5.5))
        k2 = seg(t, 5.45, 5.8); e.set(body(e, (0, 0, 22.2), f, (0, 0.03, 0), (0, 0.08 - 0.08 * k2, 0), (-0.50 * k2, 0.38 - 0.32 * k2, 0.10 * k2), arms={'L': (0.05, 0.14, 0.2), 'R': (0.0, 0.12, 0.2)})); e.eye(wk2 * (1 + 0.8 * math.exp(-((t - 5.5) / 0.09) ** 2)), 0.3 + 0.7 * seg(t, 5.25, 5.55))
        for q in (d, e): [q.grip(s, 0.25) for s in 'LR']
        # the bolt goes in: three turns, each with a fresh grip; it sinks as it turns
        tw = seg(t, 0.55, 1.25) + seg(t, 1.6, 2.2) + seg(t, 2.5, 3.05); deep = 1 - tw / 3; d.move_bolt(d.socket, (0, 0, 1.5 * deep), (0, 0, 1), -tw * 1.35)
        p, n = socket_world(d, 1.5 * deep + 0.55); th = lambda a, b0: 0
        grip = 1 - sum(math.exp(-((t - c) / 0.11) ** 2) for c in (1.42, 2.35)); wrist = (seg(t, 0.55, 1.25) - seg(t, 1.27, 1.55) + seg(t, 1.6, 2.2) - seg(t, 2.22, 2.46) + seg(t, 2.5, 3.05)) * 0.95 - 0.5; tr = V((math.sin(t * 23), math.sin(t * 19 + 1), math.sin(t * 29 + 2))) * 0.03
        base = V((0.84, 0.10, -0.52)); q = Matrix.Rotation(-wrist, 3, n)
        if t < SHOTS['1a_hands']['out']: self.a.curl(self.g[0] - 0.10 * (1 - grip), self.g[1] - 0.12 * (1 - grip), self.g[0] - 0.07 * (1 - grip)); self.a.at(p + tr + n * 0.5 * (1 - grip), q @ base, q @ V((-0.35, 0.55, -0.75)))
        else:
            away = seg(t, 4.72, 5.25); off = n * (2.4 * (1 - tap) + 0.45) + V((-9, 3, 9)) * away; self.a.curl(0.62, 0.55, 0.16); self.a.at(p + tr + off, V((0.70, 0.28, -0.66)), V((-0.45, 0.45, -0.75)), False)
        s = V((0, 0, 0)) + d.root.location / U + (d.last['capL'].translation + V((0.6, 1.4, 1.2))) * d.k; aw = seg(t, 4.75, 5.3); self.c.curl(0.42, 0.35); self.c.at(s + tr * 0.6 + V((4, 10, 14)) * aw, V((-0.62, -0.62, -0.42)), V((0.2, 0.25, -0.9)), False)
        on = (0.16 if t < 0.35 else 0.75 if t < 0.44 else 0.35 if t < 0.52 else 1.0) * (1 + 0.03 * math.sin(t * 31)); L = V((-17 + 0.8 * math.sin(t * 1.1), -27, 37))
        S.area('lamp', L, (2, 0, 14), 5, 13.0 * on, LAMP, spread=math.radians(110)); q_ = p + V((-9, -17, 7)); S.area('bolt', q_, p, 3.5, 1.15 * on, (1.0, 0.70, 0.40), spread=math.radians(50)); S.area('rim', (26, 34, 34), (5, 0, 18), 10, 5.0 * (0.25 + 0.75 * on), (0.30, 0.62, 0.95)); S.area('fill', (12, -46, 20), (4, 0, 16), 24, 1.3 * (0.3 + 0.7 * on), (0.9, 0.55, 0.35)); S.area('back', (0, 40, 52), (0, 56, 22), 24, 26 * on, LAMP)
        # the light the eyes throw on the bench when they wake
        S.point('eyel', (1, -7, 17), 0.05 * wake, (0.4, 1.0, 0.8), 1); self.focus = p
        if one: k = seg(t, 0.2, 3.6); S.view(p + V((-3.4 + 1.6 * k, -13.2 + 2.6 * k, 2.8 - 0.6 * k)) + self.hand(t, 0.35), p + V((0.7, 0, 0.25)) + self.hand(t + 9, 0.25), 46, 0.02, 1.6 if self.real else 0, p)
        else: k = sm((t - 3.4) / 2.6); f_ = keys(t, (5.05, V(p)), (5.5, V((-0.4, -3, 20.5)))); S.view(V((-10.5, -19.5, 17.6)).lerp(V((-9.0, -17.0, 18.2)), k) + self.hand(t, 0.4), V((2.4, 0.5, 19.2)).lerp(V((2.2, 0.5, 19.7)), k) + self.hand(t + 9, 0.25), 38, 0, 2.0 if self.real else 0, f_)
    def paint(self, p, t):
        r = np.random.default_rng(5); on = 0.16 if t < 0.35 else 0.75 if t < 0.44 else 0.35 if t < 0.52 else 1.0
        q = np.stack([r.uniform(-22, 26, 90), r.uniform(-14, 30, 90), r.uniform(2, 38, 90)], 1); ph = r.uniform(0, 9, 90); a = q + np.stack([np.sin(t * 0.4 + ph) * 1.5, np.cos(t * 0.3 + ph) * 1.5, np.sin(t * 0.5 + ph * 2) - t * 0.15], 1); p.lines(a, a + 0.05, (1.0, 0.62, 0.32), 0.018, 0.5 * on * (0.4 + 0.6 * np.sin(ph * 3) ** 2))      # dust in the lamp light
        for x, z, R, c in ((-44, 39, 2.6, (1.0, 0.50, 0.18)), (31, 48, 2.2, (1.0, 0.5, 0.18)), (52, 22, 1.8, (0.20, 0.55, 0.70)), (-20, 20, 1.7, (0.20, 0.5, 0.62)), (12, 35, 2.4, (1.0, 0.5, 0.18)), (-66, 24, 2.8, (1.0, 0.45, 0.15)), (-31, 30, 1.5, (1.0, 0.6, 0.3))):      # lamps across the room, soft discs as a lens draws them
            X, Y, Z = p.proj((x, 50, z)); q_ = np.hypot(p.px - X, p.py - Y) / max(R / Z * p.k, 1); p.rgb += (sm_(1.0 - np.clip((q_ - 0.80) / 0.35, 0, 1)) * (0.75 + 0.25 * np.clip(q_, 0, 1) ** 4) * (p.zf > Z - 6) * 0.42 * (0.3 + 0.7 * on))[..., None] * np.array(c, np.float32)
        p.haze((0.050, 0.028, 0.014), 0.007 * on, floor=1.0)
        return p.finish(exp=1.28, bloom=0.10, thr=0.8, tint=((0.92, 1.0, 1.10), (1.08, 1.0, 0.86)), vig=0.55, fade=float(sm((t + 0.03) / 0.22)), f=round(t * 24))


if __name__ == '__main__': main({'1a_hands': Workshop, '1b_taps': Workshop})
