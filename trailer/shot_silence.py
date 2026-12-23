"""Shots 5a, 5b, 5c and 7: the rain, the bolt, the eyes. And much later, the arm.

  python shot_silence.py <id|all> <tier> <width> <samples> <fps> [t0 t1] [force] [stand]

Duelist lies along x with his head to the right of the frame; Drifter kneels behind him, facing us, his bolt shoulder on the left.
"""
from act import *

PI = math.pi; F = -PI / 2


def lying(e, t, head=0.0, roll=0.10):
    """On his back, one knee fallen outward, one hand open toward us."""
    turn = Matrix.Rotation(-PI / 2, 4, 'Y') @ Matrix.Rotation(0.62, 4, 'Z') @ Matrix.Rotation(0.10 + head, 4, 'Y'); lie = Matrix.Rotation(-PI / 2, 4, 'Y') @ Matrix.Rotation(roll, 4, 'Z')
    return body(e, (-7, 0, 4.3), PI, lie, (0, 0.05, 0), turn, feet={'L': (-25.6, -3.6, 3.0, PI + 0.25, -1.25), 'R': (-22.0, 8.5, 2.9, PI - 0.6, -0.9)}, hands={'L': (V((-3.5, -15.0, 1.9)), V((-0.45, -0.85, 0.06)), V((0, 0.05, 1)), (0.2, 0, -0.4)), 'R': (V((-6, 13.5, 2.0)), V((-0.6, 0.7, 0)), V((0, 0, -1)), (0.2, 0, -0.4))}, kpole=((0.6, 0.55, 0.2), (0.9, -0.3, 0.2)))


class Silence(Shot):
    SUN = (0.55, 1.0, 0.10); CLOTH = ('d', 'e'); WIND = (0.5, 0.6, 0)
    def build(self):
        S, R = self.S, self.real; self.d = self.actor('drifter'); self.e = self.actor('duelist', hole=True); ground(R, flat=46, size=240, seed=5); rubble(R, 130, (-170, 170, 26, 260), lambda x, y: abs(x) < 24 and y < 44, 11, (1, 8)); rubble(R, 26, (-60, 60, -34, -8), lambda x, y: abs(x - 6) < 24, 13, (0.6, 2.4)); ruins(R, [(-170, 420, 70, 150), (150, 520, 80, 120), (300, 460, 60, 170), (-330, 560, 80, 90)])
        self.m = machine('dead', R, crouch=1.0, arms=(0.1, 0.9)); self.m.location = (-62, 78, -6); self.m.rotation_quaternion = Euler((0.5, 0.9, 0.7)).to_quaternion(); self.m.data.materials[2] = self.m.data.materials[1]
        S.skylight(self.SUN, glow=(0.55, 0.30, 0.16), high=(0.050, 0.095, 0.115), mid=(0.10, 0.11, 0.115), k=1.15, spot=1.0); S.area('key', (-46, -30, 58), (0, 6, 14), 40, 26, (0.50, 0.72, 0.86), glossy=self.id != '5c_eyes'); S.area('rim', (60, 78, 34), (2, 8, 18), 18, 60, (1.0, 0.55, 0.28))
    # --- the acting. Every number here is a decision about how long somebody can bear it.
    sim = False
    def act(self, t):                                      # the cloth is simulated with the arm hanging, so the poncho lies still while his hand crosses in front of it
        self.sim = True; self.pose(t); self.sim = False
    def pose(self, t):
        d, e = self.d, self.e; breath = math.sin(t * 1.9) * 0.012; wake = seg(t, 32.0, 32.1)
        e.set(lying(e, t, -0.10 * seg(t, 32.12, 32.5))); hole, hn = socket_world(e)
        fl = 0.55 * (31.40 <= t < 31.46) + 0.9 * (31.50 <= t < 31.62) + 0.25 * (31.62 <= t < 31.70); e.eye(1.0 * wake + 0.9 * math.exp(-((t - 32.06) / 0.07) ** 2), 0.55 + 0.45 * seg(t, 32.05, 32.35), None, 1.0 * wake + fl) if t > 31 else e.eye(0.0, 0.62)
        e.lights(seg(t, 32.0, 32.5)); drop = keys(t, (22.9, 0.0), (23.5, 0.14), (24.15, 1.0)); sink = seg(t, 24.2, 25.1); thud = hit(t, 24.15, 7, 20)
        reach = seg(t, 24.45, 25.1)                            # his left hand goes to his brother's chest and finds the hole
        lookS = seg(t, 25.72, 26.08) - seg(t, 27.18, 27.6)     # the pause ends: he looks at his own shoulder
        cross = seg(t, 25.86, 26.2)                          # then the hand goes there
        carry = seg(t, 27.18, 27.68); inn = 0.5 * seg(t, 27.7, 28.05) + 0.5 * seg(t, 28.3, 28.6); taps = sum(math.exp(-((t - c) / 0.05) ** 2) for c in (28.8, 29.3)); done = seg(t, 29.45, 30.2)
        up = seg(t, 32.10, 32.42); shock = seg(t, 32.12, 32.3)
        hip = V((-3.5, 21.5, 0)) + V((0, -1.0 * sink, 22.0 - 9.0 * drop - 1.6 * sink + 0.25 * thud)); ft = lambda sd: (hip.x + sd * -3.4, lerp(22.5, 30.5, drop), 3.0 - 0.4 * drop, F - sd * 0.1, 1.25 * drop)
        bow = 0.20 + 0.16 * sink + 0.05 * done; hl = 0.50 + 0.10 * sink; hy = 0.42                                 # head: down, toward his brother's face
        look = (hy * (1 - lookS) - 1.02 * lookS, hl * (1 - lookS) + 0.50 * lookS - 0.05 * taps + 0.16 * done - 0.42 * up, -0.05 - 0.10 * lookS + 0.10 * done * (1 - up))
        L = d; kw = dict(feet={'L': ft(1), 'R': ft(-1)}, kpole=((1, 0.12, -0.55 - 0.6 * drop), (1, -0.12, -0.55 - 0.6 * drop))); lean = (0, bow * 0.55, 0); turn_ = 0.12 * seg(t, 25.72, 26.12) * (1 - 0.75 * seg(t, 27.25, 27.8)); chest = (0.05 + turn_ - 0.12 * cross * (1 - carry), bow * 0.75 + breath + 0.02 * thud - 0.08 * up, 0.03 * lookS); aR = (0.30 + 0.35 * sink, 0.16, 0.55)
        d.grip('R', 0.45); d.grip('L', lerp(lerp(0.30, 0.46, cross), 0.30, done), lerp(0.2, 0.55, cross)); base = body(d, hip, F, lean, chest, look, arms={'R': aR, 'L': (0.4, 0.14, 0.8)}, **kw); d.set(base); sp, sn = socket_world(d); pn = pinch(d, 'L')
        # the bolt: two turns out of him, over, one turn into his brother
        out = seg(t, 26.2, 26.58) * 0.5 + seg(t, 26.8, 27.18) * 0.5; tw = seg(t, 26.2, 26.58) + seg(t, 26.8, 27.18); a = sp + sn * (2.6 * out); mid = V((-7.5, 1.5, 24.5)); q = hole + hn * (2.6 * (1 - inn)); k = carry; bp = a * (1 - k) ** 2 + mid * 2 * k * (1 - k) + q * k * k if k < 1 else q; bn = sn.lerp(hn, k).normalized(); turn = 0
        if t < 26.2: d.move_bolt(d.socket)
        else: d.move_bolt(d.root, bp, bn, -tw * 1.5 + inn * 3.0)
        # his left hand: where it is, and which way the fingers run
        rest = V((2.0, 11.5, 11.0)); chestp = hole + V((-0.6, 1.0, 1.0)); p0 = V((hip.x + 9, hip.y - 7, hip.z + 1)).lerp(chestp, reach); lift = V((0, 0, 1)) * (1.0 * taps if False else 0)
        dirs = V((-0.25, -0.70, -0.68)); toS = V((-0.92, 0.10, 0.10)); palmH = V((0.0, 0.62, -0.78)); palmS = V((0.0, 0.75, -0.5)); wr = 0.7 * (tw - seg(t, 26.6, 26.78) - seg(t, 27.2, 27.5))
        head = 0.75; tapo = hn * (1.9 * (1 - taps) * seg(t, 28.62, 28.72) * (1 - done)); tgt = p0 if t < 25.86 else p0.lerp(sp + sn * head, cross) if t < 26.2 else bp + bn * head + tapo
        tgt = tgt + (V((0, 0, 3.0)) * math.sin(PI * cross) if t < 26.2 else V((0, 0, 0))); tgt = tgt.lerp(hole + V((-0.4, 0.9, 1.3)), done) ; m = cross * (1 - carry); dr = dirs.lerp(toS, m).normalized(); pl = palmH.lerp(palmS, m).normalized(); R_ = Matrix.Rotation(wr * 0.7 * 1 + 0.8 * (seg(t, 27.7, 28.05) - seg(t, 28.08, 28.28) + seg(t, 28.3, 28.6) - seg(t, 28.62, 28.75)), 3, bn if t > 26.2 else V((0, 0, 1))); dr = R_ @ dr; pl = R_ @ pl
        z = -pl; mt = frame(dr, z, V((0, 0, 0))); wrist = tgt - mt.to_3x3() @ (V((3.3, 0, -0.5)) if t < 25.86 else V((3.3, 0, -0.5)).lerp(pn, cross)); d.set(body(d, hip, F, lean, chest, look, hands={'L': (wrist, dr, z, (-0.1, 0.75, -0.75))}, arms={'R': aR}, **kw))
        if self.sim and t > 25.0: d.set(body(d, hip, F, lean, chest, look, arms={'R': aR, 'L': (0.55, 0.12, 1.0)}, **kw))
        blink = 1 - 0.9 * math.exp(-((t - 25.35) / 0.06) ** 2); d.eye(0.85 + 0.55 * shock, (0.62 - 0.10 * sink - 0.16 * done * (1 - up) + 0.5 * up) * blink); [e.grip(s, 0.28 + 0.25 * seg(t, 32.2, 32.5) * (s == 'L')) for s in 'LR']; d.cloth(t, (0.12, 0.05, 0)); e.cloth(t, (0.05, -0.02, 0))
        S = self.S; hh = self.hand(t, 0.45); self.hole = hole
        if self.id == '5a_silence': k = (t - 22.4) / 3.2; S.view(V((29 - 6 * k, -58 + 9 * sm(k), 7.0 + 1.0 * k)) + hh, V((1.5, 6, 18.5 - 1.5 * k + 6.5 * (1 - seg(t, 22.95, 24.1)))), 34, 0, 2.4 if self.real else 0, V((7, 0, 7)).lerp(V((0, 14, 18)), seg(t, 23.4, 24.2)))
        elif self.id == '5b_bolt': k = (t - 25.6) / 4.4; f = V((-4, 12, 27)).lerp(hole, seg(t, 27.2, 27.7)); S.view(V((-6.0 + 8.5 * sm(k), -52 - 3 * seg(t, 27.0, 28.0) + 1.5 * k, 18.5)) + hh, V((-0.7 + 2.7 * sm(k), 8, 20.8 - 3.0 * seg(t, 27.15, 27.9))), 36 - 3.5 * seg(t, 27.0, 28.0), 0, 2.2 if self.real else 0, f)
        else: k = (t - 29.333) / 3.267; S.view(V((17.6 - 1.0 * k, -27 + 2.5 * k, 13.0)) + hh * 0.7, V((8.4, 1.0, 7.8)), 38, 0.02, 2.0 if self.real else 0, V((12.5, -2.5, 6.5)))
        if self.id == '5c_eyes': S.area('ear', (38, -30, 20), (22, 1, 6), 12, 5, (0.60, 0.78, 1.0), glossy=False, spread=math.radians(60)); S.area('bolt', hole + V((4, -13, 6.5)), hole + V((-0.8, 0, 1.4)), 2, 1.3, (1.0, 0.80, 0.55), spread=math.radians(22))
        else: S.area('bolt', V((-31, -12, 27)).lerp(V((-20, -30, 26)), seg(t, 27.18, 27.7)), (sp + sn * 1.8 + V((-0.8, 0, 0))).lerp(hole, seg(t, 27.18, 27.7)), 3, 0.9 - 0.78 * seg(t, 27.05, 27.2) + 2.3 * seg(t, 27.6, 27.95), (1.0, 0.80, 0.55), spread=math.radians(16))
        S.point('eye2', (13, -9, 9), 0.10 * wake, (0.6, 0.75, 1.0), 1)
    def paint(self, p, t):
        p.sky(self.SUN, glow=(0.42, 0.24, 0.14), mid=(0.12, 0.12, 0.12), high=(0.030, 0.060, 0.075), low=(0.09, 0.12, 0.13), k=1.0, cloud=1.2, t=t, disc=0.0); p.haze((0.085, 0.115, 0.125), 0.0042, self.SUN, (0.30, 0.16, 0.08), floor=0.4, top=50, near=34)
        p.column((-120, 300, 0), t, 260, 26, 3, lit=(0.4, 0.25, 0.15)); p.column((150, 340, 0), t, 260, 26, 9, lit=(0.5, 0.3, 0.16)); p.mist(t, (-120, 120, 40, 170), 22, 22, (0.060, 0.080, 0.088), 0.16, 10, lit=(0.4, 0.24, 0.14), drift=(2.5, 0))
        for i, (x, y, h) in enumerate(((-48, 70, 1.1), (52, 96, 1.0)) if self.id != '5c_eyes' else ()): p.column((x, y, 1), t * 5 + i, 24, 4, i * 9 + 1, 10, heat=h, op=0.8)
        p.rain(t, 1.0, 1100, near=20); p.splashes(t, (-34, 38, -24, 26), 110, 1.3)
        for c in (28.8, 29.3): p.burst(t - c, self.hole + V((0, 0, 1)), 14, 22, int(c * 10), (0.8, 0.9, 1.0), 0.05, 0.25, (0, 0, 0.8), 130, 0.018, True, 0.7)       # the taps shake the rain off
        p.burst(t - 24.15, (-3, 14, 0.3), 60, 40, 77, (0.35, 0.42, 0.46), 0.10, 0.4, (0, 0, 1.0), 130, 0.02, True, 0.6); fl = clamp(0.8 - (t - 22.4) / 0.14)
        X = 1.75 if self.id == '5c_eyes' else 1.30
        if t > 32.36: k = 0.90 * clamp((t - 32.36) / (781 / 24 - 32.36)) ** 1.7; p.glare(self.e.last['head'] @ V((4.8, 0.6, 5.0)), 3 + 14 * k, 2.5 * k, (0.72, 0.88, 1.0)); p.rgb = p.rgb * (1 - k) + np.array([0.72, 0.88, 1.0], np.float32) * 2.6 * (1.10 / X) * k      # his eyes fill the lens; 6_charge opens out of the same light
        return p.finish(exp=X, bloom=0.08, thr=1.0, tint=((0.88, 1.02, 1.08), (1.04, 1.0, 0.94)), sat=0.86, vig=0.48, flash=fl, f=round(t * 24))


class Arm(Shot):
    SUN = (-0.45, 1.0, 0.20); CLOTH = ('d', 'e'); WIND = (1.6, 1.0, 0.2)
    def build(self):
        S, R = self.S, self.real; self.d = self.actor('drifter'); self.e = self.actor('duelist'); self.d.show_bolt(False); self.e.open_chest(True)
        if R:
            import robots; self.eb = robots.mom_bolt('ebolt', self.d.x.S, parent=self.e.socket)
        else: self.e.show_bolt(True)
        rim = LK.metal('rim7', (0.45, 0.46, 0.48, 1), 0.3) if R else plain('rim7', (0.6, 0.6, 0.6, 1), 0.4); loft('emptyrim', [(-0.4, 1.45, 1.45), (0.30, 1.40, 1.40), (0.30, 0.98, 0.98), (-0.3, 0.95, 0.95)], rim, self.d.socket, 20, cap=False); loft('emptyhole', [(0.05, 0.97, 0.97), (0.10, 0.97, 0.97)], plain('hole7', (0.001, 0.001, 0.001, 1), 1.0), self.d.socket, 20)      # where Mom's bolt used to be
        ground(R, flat=46, size=240, seed=9); rubble(R, 150, (-170, 170, 14, 230), lambda x, y: abs(x) < 24 and y < 26, 21, (1, 9)); ruins(R, [(-190, 440, 70, 140), (170, 520, 80, 120), (320, 460, 60, 170)])
        a = machine('deadA', R, crouch=1.0, arms=(0.1, 0.9)); a.location = (30, 30, -9); a.rotation_quaternion = Euler((0.4, 1.0, -0.6)).to_quaternion(); b = machine('deadB', R, crouch=0.6, arms=(1.0, -0.2)); b.location = (-36, 38, -10); b.rotation_quaternion = Euler((-0.3, -0.9, 0.9)).to_quaternion()
        for m in (a, b): m.data.materials[2] = m.data.materials[1]
        S.skylight(self.SUN, glow=(1.0, 0.62, 0.32), high=(0.11, 0.17, 0.22), mid=(0.34, 0.24, 0.17), k=1.2, spot=2.0); S.sun(-V(self.SUN), 4.6, (1.0, 0.72, 0.45), 2.0); S.area('key', (40, -70, 60), (0, 0, 24), 50, 42, (0.75, 0.85, 1.0), glossy=False); S.area('floor', (-34, -60, 34), (-9, -22, 3), 12, 20, (1.0, 0.86, 0.70), spread=math.radians(40)); S.area('chestbolt', (6, -30, 24), (8.6, -3, 31.5), 2, 0.55, (1.0, 0.85, 0.62), spread=math.radians(10)); S.area('socket', (-36, -34, 38), (-17.5, -0.5, 33), 3, 3.5, (1.0, 0.86, 0.66), spread=math.radians(18)); self.arm0 = None
    def act(self, t): self.pose(t, True)
    def pose(self, t, sim=False):
        d, e = self.d, self.e; br = math.sin((t - 38.8) * 1.7) * 0.014; creak = hit(t, 40.6, 5, 16); sag = 0.35 * seg(t, 40.58, 40.7); jerk = hit(t, 41.2, 8, 18); cat = seg(t, 42.55, 42.8); shr = seg(t, 42.60, 42.80)      # what can you do
        d.arm_off(None); d.set(body(d, (-10, 0, 22.0), F, (0.10, -0.02 + 0.03 * shr, 0.02 * jerk), (0.05, -0.12 - br + 0.05 * shr, 0.03 * jerk + 0.012 * creak - 0.07 * shr), (0.42 - 0.55 * shr, -0.12 + 0.42 * shr, 0.02 * creak + 0.14 * shr), feet={'L': (-5.6, -0.5, 3, F + 0.30, 0), 'R': (-14.8, 1.5, 3, F - 0.40, 0)}, hands={'R': (V((-17.4, -2.6, 25.6)), V((0.90, -0.30, -0.25)), V((-0.2, 0.3, 0.9)), (-0.35, -1.0, -0.1)), 'L': (V((-2.8, -2.2, 25.2)).lerp(V((-2.6, -9.0, 29.5)), shr), V((-0.90, -0.30, -0.25)).lerp(V((0.25, -0.92, 0.10)), shr), V((0.2, 0.3, 0.9)).lerp(V((0.2, -0.1, -0.97)), shr), (-0.35, 1.0, -0.1))}))
        look = keys(t, (41.70, (0.36, -0.10, 0.0)), (41.95, (-0.62, 0.62, -0.05)), (42.42, (-0.62, 0.62, -0.05)), (42.62, (-0.98, -0.02, 0.10))); ch = 0.10 - 0.22 * seg(t, 41.72, 42.0)
        e.set(body(e, (9.5, 0, 21.9), F, (-0.04, -0.02, 0), (ch, -0.10 + br + 0.06 * seg(t, 41.75, 42.0) - 0.06 * cat, 0), look, feet={'L': (14.4, 1.5, 3, F + 0.42, 0), 'R': (5.2, -0.5, 3, F - 0.25, 0)}, hands={'L': (V((17.0, -2.4, 25.4)), V((-0.90, -0.30, -0.25)), V((0.2, 0.3, 0.9)), (-0.35, 1.0, -0.1))}, arms={'R': (0.06, 0.12, 0.3)}))
        d.eye(1.0, 0.72 + 0.10 * abs(creak) - 0.30 * seg(t, 42.5, 42.7)); e.eye(1.0, 0.75 + 0.30 * seg(t, 41.7, 41.85) - 0.25 * seg(t, 42.7, 42.95)); [a.grip(s, 0.92) for a in (d, e) for s in 'LR']; e.grip('R', 0.45); d.grip('L', 0.92 - 0.75 * shr)
        M0 = d.last['capR'].copy(); u = t - 41.2; g = 262.0; h0 = 30.6
        if t >= 40.6 and not sim:
            if u < 0: M = Matrix.Translation(V((-0.10, 0, -1.0)) * sag) @ M0 @ Matrix.Rotation(0.05 * creak + 0.10 * sag, 4, 'X')
            else:                                             # falls, clanks, one small bounce, rocks, lies there
                tl = math.sqrt(2 * (h0 - 4.4) / g); v2 = 34.0; t2 = 2 * v2 / g
                z = h0 - 0.5 * g * u * u if u < tl else 4.4 + v2 * (u - tl) - 0.5 * g * (u - tl) ** 2 if u < tl + t2 else 3.7; k = clamp(u / (tl + t2)); x = -17.0 + 8.0 * k; y = -1.0 - 18.5 * k; r = 1.25 * clamp(u / tl) + 0.32 * clamp((u - tl) / t2); rock = 0.10 * hit(u, tl + t2, 9, 26); q = Euler((0.15 * k, 0, 0.35 * k)).to_matrix().to_4x4() @ Matrix.Rotation(-r - rock, 4, V((0.35, 1, 0)).normalized()); M = Matrix.Translation((x, y, z)) @ q @ M0.to_quaternion().to_matrix().to_4x4()
            d.arm_off(M)
        d.cloth(t, (0.45, 0.25, 0.05)); e.cloth(t, (0.6, 0.35, 0.1)); k = seg(t, 39.0, 40.6); w = seg(t, 41.22, 41.80); eye = V((-1.5, -116, 11)).lerp(V((-5, -74, 25)), k).lerp(V((-3.5, -56, 5)), w); w2 = seg(t, 42.25, 42.80); eye = eye.lerp(V((-3.0, -52, 13)), w2); aim = V((-2, 0, 21)).lerp(V((-4.5, 0, 32.5)), k).lerp(V((-3.0 + 1.0 * w2, 0, 18.5 + 14.3 * w2)), w); self.S.view(eye + self.hand(t, 0.8) + V((0, 0, 0.5 * hit(t, 41.65, 9, 30))), aim, lerp(33, 16.7 + 9.3 * w2, w), 0, lerp(2.6, 5.6, w) if self.real else 0, (-6, -1, 30) if w < 0.5 else (-6, -6, 20))
    def paint(self, p, t):
        p.sky(self.SUN, glow=(1.0, 0.62, 0.32), mid=(0.42, 0.30, 0.22), high=(0.10, 0.17, 0.23), low=(0.30, 0.27, 0.25), k=1.15, cloud=0.7, t=t); p.haze((0.20, 0.19, 0.18), 0.0040, self.SUN, (0.75, 0.42, 0.20), floor=0.3, top=45, near=50); p.column((-150, 330, 0), t, 280, 28, 3, lit=(1.0, 0.65, 0.4), smoke=(0.05, 0.05, 0.052)); p.column((130, 380, 0), t, 300, 28, 9, lit=(1.0, 0.65, 0.4), smoke=(0.05, 0.05, 0.052))
        p.mist(t, (-150, 150, 30, 200), 26, 26, (0.12, 0.115, 0.11), 0.20, 9, lit=(1.0, 0.6, 0.35), drift=(5, 0)); p.shaft(self.S.eyept + V(self.SUN).normalized() * 3000, 0.55); tl = 41.2 + math.sqrt(2 * 26.2 / 262)
        p.burst(t - 41.2, (-17.3, -1.5, 33), 26, 30, 3, k=0.8, w=0.08, life=0.5); p.burst(t - tl, (-12, -13, 0.5), 60, 34, 4, (0.10, 0.08, 0.065), 0.25, 0.5, (0, 0, 0.7), 130, 0.02, False); p.embers(t, (-60, 60, -30, 90), 50, 50, wind=(8, 6, 4), col=(2.4, 1.2, 0.5)); p.flare(self.S.eyept + V(self.SUN).normalized() * 3000, 0.9)
        return p.finish(exp=1.0, bloom=0.10, vig=0.35, f=round(t * 24), fade=float(clamp((t - 38.76) / 0.44) ** 2.2))


if __name__ == '__main__': main({'5a_silence': Silence, '5b_bolt': Silence, '5c_eyes': Silence, '7_arm': Arm})
