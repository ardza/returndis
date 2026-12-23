"""Grey stand-ins for the shots somebody else renders for real (2, 3a, 6), so the film can always be watched whole.

  python shot_rough.py <id|all> animatic <width> <samples> <fps> [t0 t1] [force]
"""
from shot_battle import *


class Match(Field):
    SUN = (0.10, 1.0, 0.07)
    def extra(self): ruins(self.real, [(120, 420, 60, 210), (-200, 460, 70, 130), (300, 520, 60, 120)])
    def pose(self, t):
        d, e = self.d, self.e; br = math.sin(t * 2) * 0.012; d.set(body(d, (-10, 0, 22.1), F_, (0, 0.03, 0), (0, br, 0), (0.05, 0.05, 0), feet={'L': (-6, 0, 3, F_ + 0.2, 0), 'R': (-14.5, 1, 3, F_ - 0.3, 0)})); e.set(body(e, (9, 3, 21.9), F_, (0, 0.03, 0), (0, 0.04 - br, 0), (-0.05, 0.05, 0), feet={'L': (13.5, 4, 3, F_ + 0.3, 0), 'R': (5, 3, 3, F_ - 0.2, 0)})); d.eye(1); e.eye(1); d.cloth(t, (0.8, 0.3, 0.1)); e.cloth(t, (0.95, 0.4, 0.1)); p, n = socket_world(d); k = sm((t - 6.5) / 1.8); self.S.view((p + V((-5.5, -11, 1.5))).lerp(V((-4, -92, 9)), k) + self.hand(t), (p + V((3, 0, 1))).lerp(V((0, 0, 26)), k), 40 - 8 * k)
    def paint(self, p, t): self.base(p, t); p.column((-120, 330, 0), t, 260, 26, 3, heat=0.7); p.shaft(self.pt(), 0.5); p.embers(t, (-60, 60, -50, 90), 70, 60, wind=(20, 4, 4)); p.rain(t, 0.9); p.flare(self.pt(), 1.0); return p.finish(exp=1.15, bloom=0.12, f=round(t * 24))


class Walk(Match):
    def pose(self, t):
        d, e = self.d, self.e; u = t - 8.4; d.set(body(d, **gait(d, u, (-9.5, 20), F_, 27, 1.25, look=(0.05, 0.04, 0)))); e.set(body(e, **gait(e, u, (9.5, 18), F_, 27, 1.18, 0.45, arm=0.5, look=(-0.05, 0.03, 0)))); d.eye(1); e.eye(1); d.cloth(t, (0.7, 0.5, 0.1)); e.cloth(t, (0.8, 0.6, 0.1)); a = -0.55 + 0.75 * u / 5; c = V((0, 18 - 27 * u, 0)); self.S.view(c + V((math.sin(a) * 86, -math.cos(a) * 86, 7 + 2 * math.sin(u))) + self.hand(t, 1 + 9 * math.exp(-max(0, t - 10.7) * 3) * (t > 10.7)), c + V((0, 0, 25)), 30)
    def paint(self, p, t): self.base(p, t); p.column((-120, 330, 0), t, 260, 26, 3, heat=0.7); p.shaft(self.pt(), 0.45); p.boom((t - 10.6) * 0.8, (120, 400, 60), 150, 5, 70, 4.0); p.boom((t - 11.0) * 0.8, (110, 400, 20), 120, 6, 50, 4.0); p.embers(t, (-70, 70, -160, 60), 100, 60, wind=(20, -10, 4)); p.rain(t, 0.9); p.flare(self.pt(), 0.9); return p.finish(exp=1.15, bloom=0.12, f=round(t * 24), flash=0.3 * math.exp(-(t - 10.6) * 9) if t >= 10.6 else 0)


class Charge(Match):
    def pose(self, t):
        d, e = self.d, self.e; u = t - 32.6; up = seg(t, 32.7, 33.4); go = max(0, t - 35.2)
        if go == 0:
            d.set(body(d, (-5.5 * up - 4 * (1 - up), 0, 21), PI + 0.35 * up - (1 - up) * PI, (0, 0.06, 0), (0, 0.05, 0), (0.2, 0, 0), arms={'L': (0.4, 0.3, 1.2), 'R': (0.4, 0.3, 1.2)})); e.set(body(e, (6 + 6 * (1 - up), 0, 9 + 12 * up), 0.3 * up + PI * (1 - up), (0, -1.1 * (1 - up) + 0.06, 0), (0, 0.05, 0), (0.1, 0, 0), arms={'L': (0.5, 0.3, 1.1), 'R': (0.5, 0.3, 1.1)})); a = u * 2.5; self.S.view(V((math.sin(a) * 84, -math.cos(a) * 84, 9)) + self.hand(t), V((0, 0, 25)), 28)
        else: d.set(body(d, **gait(d, go, (-8, 6), PI / 2, 110, 0.56, 0.1, 0.3, 7, 20.3, 1.1, 0.42, 0.95, 1.35, 0.2, chest_pitch=0.08))); e.set(body(e, **gait(e, go, (8, 6), PI / 2, 114, 0.52, 0.5, 0.3, 7, 20.3, 1.1, 0.5, 0.95, 1.35, 0.2, chest_pitch=0.08))); self.S.view(V((0, -40 + 40 * go, 7)) + shake(t, 0.6, 13), V((0, 100 + 100 * go, 24)), 26)
        d.eye(1.2); e.eye(1.2); d.cloth(t, (0, -0.9, 0.1)); e.cloth(t, (0, -0.9, 0.1))
    def paint(self, p, t): self.base(p, t); p.shaft(self.pt(), 0.6); p.boom(t - 34.0, (-120, 260, 10), 90, 15); p.boom(t - 35.4, (90, 260, 10), 90, 16); p.embers(t, (-70, 70, -60, 160), 100, 60); p.rain(t, 0.8); p.flare(self.pt(), 1.0); return p.finish(exp=1.15 + 1.6 * seg(t, 35.4, 36.4), bloom=0.13, f=round(t * 24), flash=0.5 * seg(t, 35.9, 36.4))


F_ = -PI / 2
if __name__ == '__main__': main({'2_match': Match, '3a_walk': Walk, '6_charge': Charge})
