"""Shared stage for the animator's shots: actors, posing by hands and feet, sets, fire and smoke, rendering, film finish.

World space is robot units (a robot is about 36 high), x to the right of the stage as the camera sees it, y away from us, z up.
Everything hangs under one stage empty scaled by U, so Brother.root stays at the origin and bones are posed in world units.
Every shot is a function of time only: shot(t) places everything, so any frame can be rendered alone and in any order.
"""
import sys, os, math, json, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy
import numpy as np
from mathutils import Matrix, Vector, Euler

OUT = os.environ.get('TRAILER_OUT', '/tmp/claude-0/s/732749002963/scratchpad/trailer'); os.environ.setdefault('TRAILER_TEX', OUT + '/tex')
import look as LK
from look import lin, material, plain, glow
U = 0.0375; TAU = math.pi * 2; V = Vector
PLAN = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'timeline.json'))); SHOTS = {s['id']: s for s in PLAN['shots']}; FPS = PLAN['fps']


# ------------------------------------------------------------------ timing curves
def clamp(k, a=0.0, b=1.0): return min(max(k, a), b)
def sm(k): k = clamp(k); return k * k * (3 - 2 * k)
def seg(t, a, b): return sm((t - a) / (b - a))
def lerp(a, b, k): return a + (b - a) * k
def keys(t, *ks):
    """ks: (time, value) pairs; eased between them. Values can be numbers, tuples or Vectors."""
    if t <= ks[0][0]: return ks[0][1]
    for (a, p), (b, q) in zip(ks, ks[1:]):
        if t <= b:
            k = sm((t - a) / max(b - a, 1e-6)); return tuple(lerp(x, y, k) for x, y in zip(p, q)) if isinstance(p, (tuple, list)) else p + (q - p) * k
    return ks[-1][1]
def hit(t, t0, d=9.0, w=38.0): return 0.0 if t < t0 else math.exp(-d * (t - t0)) * math.sin(w * (t - t0) + 1e-9)     # a small ring after a knock
def shake(t, amp, sp=9.0, seed=0.0): return V([amp * (math.sin(t * sp * a + seed + p) + 0.5 * math.sin(t * sp * a * 2.3 + p * 3)) for a, p in ((1.0, 0.3), (1.27, 2.1), (0.83, 4.4))])


# ------------------------------------------------------------------ mesh
def mesh(name, verts, faces, mat, parent=None, mats=None, smooth=False, bevel=0.0):
    me = bpy.data.meshes.new(name); me.from_pydata([tuple(v) for v in verts], [], [tuple(f) for f in faces]); me.update()
    for m in (mat if isinstance(mat, (list, tuple)) else [mat]): me.materials.append(m)
    if mats is not None: me.polygons.foreach_set('material_index', np.asarray(mats, np.int32))
    if smooth: me.polygons.foreach_set('use_smooth', np.ones(len(me.polygons), bool))
    o = bpy.data.objects.new(name, me); bpy.context.scene.collection.objects.link(o); o.parent = parent; o.rotation_mode = 'QUATERNION'
    if bevel: m = o.modifiers.new('b', 'BEVEL'); m.width = bevel; m.segments = 2; m.limit_method = 'ANGLE'; m.angle_limit = math.radians(22); m.harden_normals = False
    return o

def empty(name, parent=None): o = bpy.data.objects.new(name, None); bpy.context.scene.collection.objects.link(o); o.parent = parent; o.rotation_mode = 'QUATERNION'; return o

def loft(name, rings, mat, parent=None, n=10, ax='z', cap=True, smooth=False, bevel=0.0, turn=0.0):
    """rings: (along, radius a, radius b)."""
    P, F = [], []
    for z, a, b in rings:
        for i in range(n):
            t = (i + 0.5) / n * TAU + turn; p = (math.cos(t) * a, math.sin(t) * b, z); P.append(p if ax == 'z' else (p[2], p[1], -p[0]))
    for r in range(len(rings) - 1):
        for i in range(n): j = (i + 1) % n; F.append((r * n + i, r * n + j, r * n + n + j, r * n + n + i))
    if cap: F += [tuple(range(n))[::-1], tuple(range((len(rings) - 1) * n, len(rings) * n))]
    return mesh(name, P, F, mat, parent, smooth=smooth, bevel=bevel)

def box(name, c, s, mat, parent=None, bevel=0.0, rot=None):
    P = [(x * s[0] / 2, y * s[1] / 2, z * s[2] / 2) for z in (-1, 1) for x, y in ((-1, -1), (1, -1), (1, 1), (-1, 1))]; F = [(3, 2, 1, 0), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
    o = mesh(name, P, F, mat, parent, bevel=bevel); o.location = c
    if rot: o.rotation_quaternion = Euler(rot).to_quaternion()
    return o

def move(o, m):
    l, r, _ = m.decompose(); o.location = l; o.rotation_quaternion = r

def frame(X, Zhint, o):
    X = X.normalized(); Y = Zhint.cross(X); Y = Y.normalized() if Y.length > 1e-5 else V((0, 1, 0)); Z = X.cross(Y)
    return Matrix(((X.x, Y.x, Z.x, o.x), (X.y, Y.y, Z.y, o.y), (X.z, Y.z, Z.z, o.z), (0, 0, 0, 1)))

def eul(yaw=0, pitch=0, roll=0): return Matrix.Rotation(yaw, 4, 'Z') @ Matrix.Rotation(pitch, 4, 'Y') @ Matrix.Rotation(roll, 4, 'X')

def ik(A, T, l1, l2, pole):
    d = T - A; L = max(d.length, 1e-3); u = d / L; D = min(max(L, abs(l1 - l2) + 0.6), (l1 + l2) * 0.998); a = (l1 * l1 - l2 * l2 + D * D) / (2 * D); h = math.sqrt(max(0, l1 * l1 - a * a)); q = pole - u * pole.dot(u)
    q = q.normalized() if q.length > 1e-4 else V((0, 0, 1)); return A + u * a + q * h, A + u * D, q


# ------------------------------------------------------------------ actors
BONES = ['pelvis', 'chest', 'head', 'capL', 'capR'] + [b + s for b in ('thigh', 'shin', 'foot', 'upper', 'fore', 'hand') for s in 'LR']

def hexbolt(name, mat, parent, r=1.05, h=1.0, shaft=2.4):
    o = empty(name, parent); loft(name + '_h', [(-0.15, r * 1.12, r * 1.12), (0.0, r * 1.12, r * 1.12), (0.02, r, r), (h * 0.85, r, r), (h, r * 0.82, r * 0.82)], mat, o, 6, bevel=0.06)
    n = 9; rings = []
    for i in range(n): z = -0.15 - shaft + i * shaft / n; rings += [(z, r * 0.42, r * 0.42), (z + shaft / n * 0.5, r * 0.54, r * 0.54)]
    loft(name + '_s', rings, mat, o, 12); mk = mat
    return o


class Flat:
    """The game's own flat plates (brothers.json) with crisp worn edges: the same bones and calls as robots.Brother."""
    A1, A2, L1, L2 = 8.2, 8.0, 10.0, 10.0
    def __init__(self, who, small=False, hole=False, wet=1.0, grey=False, eyecol=None, light=5.0):
        scale = 0.52 if small else 1.0; self.small = small; self.who, self.k = who, scale; d = json.load(open(f'{OUT}/game/brothers.json'))[who]; self.root = empty(who); self.root.scale = (scale * U,) * 3; self.b = {n: empty(f'{who}_{n}', self.root) for n in BONES}
        c = lin(d['color'], 0.9); dk = tuple(v * 0.38 for v in c[:3]) + (1,); ac = lin(d['accent'], 0.85); st = (0.20, 0.215, 0.24, 1); f = plain
        if grey: G = [f('g', (0.42, 0.42, 0.44, 1) if who == 'duelist' else (0.62, 0.62, 0.62, 1), 0.7)] * 10; self.cloth_m = f('gc', (0.8, 0.8, 0.8, 1), 0.8); self.trim_m = f('gt', (0.95, 0.95, 0.95, 1), 0.8); G[6] = f('gf', (0.03, 0.03, 0.03, 1), 0.3)
        else:
            p = lambda n, col, me, ro: LK.paint(f'{who}_{n}', col, metallic=me, rough=ro, wet=wet, grime=0.6, chips=0.8, coat=0.8); m = lambda n, col, ro: LK.metal(f'{who}_{n}', col, ro, wet)
            self.cloth_m = p('cloth', lin('#63d8b0', 0.62) if who == 'drifter' else lin('#b4c4ec', 0.6), 0.1, 0.5); self.trim_m = glow(f'{who}_trim', ac, 1.6 if who == 'drifter' else 1.2)
            G = [p('shell', c, 0.35, 0.36), p('shell2', dk, 0.45, 0.4), m('frame', st, 0.4), m('steel', (0.42, 0.45, 0.5, 1), 0.3), m('gun', st, 0.35), glow(f'{who}_glow', ac, 2.2), f(f'{who}_face', (0.006, 0.008, 0.016, 1), 0.12, 0.0, 1.0), self.cloth_m, f(f'{who}_glass', (0.02, 0.05, 0.07, 1), 0.05), m('gold', (0.8, 0.5, 0.15, 1), 0.25)]
        self.mats = G; put = lambda n, bone, ps: [mesh(f'{who}_{n}{i}', [(v[0], -v[1], v[2]) for v in q['v']], [tuple(x)[::-1] for x in q['f']], G, self.b[bone], [min(x, 9) for x in q['mats']], bevel=0.09 if not grey else 0) for i, q in enumerate(ps)]
        for n, ps in d['bones'].items():
            if n in self.b: put(n, n, ps)
            elif n == 'pack': put(n, 'chest', ps)
            elif n[:-1] in ('hip', 'knee', 'elbow'): put(n, {'hip': 'thigh', 'knee': 'shin', 'elbow': 'fore'}[n[:-1]] + n[-1], ps)
        self.hands(G); self.face(d['eyes'], d['bones']['head'][0]['v'], eyecol or ac, grey)
        self.hole = {}; self.bolt = None; B = plain('hole', (0.004, 0.004, 0.005, 1), 0.9); self.brass = LK.paint(f'{who}_brass', (0.72, 0.42, 0.10, 1), 1.0, 0.24, 0.3, (1.0, 0.75, 0.35, 1), 0.35, 0.8, 0.3) if not grey else plain('brass', (0.9, 0.5, 0.05, 1), 0.4)
        self.socket = empty(f'{who}_socket', self.b['capR' if who == 'drifter' else 'chest'])
        if who == 'drifter': self.socket.location = (1.0, -0.85, 1.05); d_ = V((0.62, -0.48, 0.62))
        else: self.socket.location = (4.05, 0, 6.4); d_ = V((1, 0, 0))
        self.socket.rotation_quaternion = d_.to_track_quat('Z', 'Y'); loft(f'{who}_ring', [(-0.5, 1.35, 1.35), (0.18, 1.35, 1.35), (0.18, 0.72, 0.72), (-0.9, 0.7, 0.7)], G[3], self.socket, 16, cap=False); loft(f'{who}_hole', [(-0.6, 0.75, 0.75), (-0.3, 0.75, 0.75)], B, self.socket, 16)
        self.core = [c for c in self.b['chest'].children if c.name.startswith(('duelist_chest4', 'duelist_chest5'))]
        self.bolt = hexbolt(f'{who}_bolt', self.brass, self.socket); self.show_bolt(who == 'drifter')
        self.open_chest(hole); self.has_cloth = not small
        if small: h = self.b['head']; h.scale = (1.18,) * 3
        else: (self.poncho if who == 'drifter' else self.scarf)()

    def at(self, x, y, z=0): self.root.location = V((x, y, z)) * U
    def show_bolt(self, on):
        for o in self.bolt.children: o.hide_render = not on

    def open_chest(self, on=True):
        for o in self.core: o.hide_render = on

    def move_bolt(self, parent, location=(0, 0, 0), normal=(0, 0, 1), turn=0.0):
        b = self.bolt; b.parent = parent; b.location = location; b.rotation_quaternion = V(normal).to_track_quat('Z', 'Y') @ Matrix.Rotation(turn, 3, 'Z').to_quaternion()

    def hands(self, G):
        """Real fingers instead of the game's mitten: a palm block and four fingers and a thumb of three plates each."""
        self.fing = {}
        for s, sd in (('L', 1), ('R', -1)):
            h = self.b['hand' + s]
            for c in list(h.children): c.hide_render = True
            box('palm', (1.1, 0, 0), (2.5, 2.5, 1.1), G[2], h, 0.16); box('cuff', (-0.35, 0, 0), (0.7, 2.0, 1.3), G[3], h, 0.12); ch = []
            for k in range(4):
                p, at, c = h, (2.3, (1.5 - k) * 0.64, 0), []
                for j, l in enumerate((1.25, 1.0, 0.8)): b = empty('f', p); b.location = at; w = 0.54 - 0.05 * j; box('fp', (l / 2, 0, 0), (l * 0.94, w, w * 1.1), G[2] if j != 1 else G[3], b, 0.08); c.append(b); p, at = b, (l, 0, 0)
                ch.append(c)
            p, at, c = h, (0.7, sd * -1.35 * (-1 if s == 'L' else -1), -0.2), []
            for j, l in enumerate((1.2, 1.0)): b = empty('t', p); b.location = (0.7, 1.3 * sd, -0.25) if j == 0 else (1.2, 0, 0); box('tp', (l / 2, 0, 0), (l * 0.94, 0.6, 0.62), G[2], b, 0.08); c.append(b); p = b
            self.fing[s] = (ch, c, sd)
            self.grip(s, 0.3)

    def grip(self, s, curl, thumb=0.35, index=None):
        """0 flat, 1 fist. The palm faces -z of the hand bone; fingers curl that way."""
        ch, th, sd = self.fing[s]
        for k, c in enumerate(ch):
            q = index if (k == 0 and index is not None) else curl
            for j, b in enumerate(c): b.rotation_quaternion = Euler((0, q * (1.2, 1.5, 1.0)[j], (1.5 - k) * 0.05 if j == 0 else 0)).to_quaternion()
        th[0].rotation_quaternion = Euler((0, 0.3 + 0.7 * thumb, sd * (0.85 - 0.75 * thumb))).to_quaternion(); th[1].rotation_quaternion = Euler((0, 0.3 * thumb, -sd * 0.6 * thumb)).to_quaternion()

    def face(self, e, skull, col, grey):
        m, n, out = material(f'{self.who}_eye'); em = n('ShaderNodeEmission', Color=tuple(v * 0.75 + 0.25 for v in col[:3]) + (1,), Strength=4.0); n.put(out, 'Surface', em.outputs[0]); self.em = em.inputs['Strength']; self.emcol = em.inputs['Color']; self.eyes = []
        from mathutils.bvhtree import BVHTree
        import json as _j; d = _j.load(open(f'{OUT}/game/brothers.json'))[self.who]['bones']['head'][0]; T = BVHTree.FromPolygons([(v[0], -v[1], v[2]) for v in d['v']], [tuple(f) for f in d['f']])
        for s in (1, -1):
            c = s * e['a']; P, F, N, R = [], [], 20, 5
            for r in range(R + 1):
                for i in range(N):
                    a = i / N * TAU; q = r / R; uu = q * np.sign(math.cos(a)) * abs(math.cos(a)) ** 0.7; vv = q * np.sign(math.sin(a)) * abs(math.sin(a)) ** 0.7; t = c + s * uu * e['w']; z = e['z'] + vv * e['h'] + uu * e['slant']
                    d_ = V((math.cos(t), math.sin(t), 0)); h = T.ray_cast(d_ * 12 + V((0, 0, z)), -d_); p = (h[0] if h[0] else d_ * 5 + V((0, 0, z))) + d_ * 0.10; P.append((p.x, p.y, p.z - e['z']))
            for r in range(R):
                for i in range(N): F.append((r * N + i, r * N + (i + 1) % N, r * N + N + (i + 1) % N, r * N + N + i))
            o = mesh(f'{self.who}_eye{s}', P, F, m if len(self.eyes) == 0 else m.copy(), self.b['head']); o.location = (0, 0, e['z']); self.eyes.append(o)
        self.ems = [next(x for x in o.data.materials[0].node_tree.nodes if x.type == 'EMISSION').inputs['Strength'] for o in self.eyes]

    def eye(self, power, openL=1.0, openR=None, other=None):
        """power 0 dark .. 1 normal; open: how far the lids are open. other: a separate power for the second eye."""
        self.ems[0].default_value = 4.0 * power + 0.015; self.ems[1].default_value = 4.0 * (power if other is None else other) + 0.015
        for o, k in zip(self.eyes, (openL, openL if openR is None else openR)): o.scale = (1, 1, max(k, 0.06))

    # ---- cloth: rebuilt every frame from the bones
    def poncho(self):
        N, R = 12, 7; F = [(r * N + i, r * N + (i + 1) % N, (r + 1) * N + (i + 1) % N, (r + 1) * N + i) for r in range(R - 1) for i in range(N)]
        self.cl = mesh('poncho', [(0, 0, 0)] * N * R, F, [self.cloth_m, self.trim_m], self.root, [1 if f // N == R - 3 else 0 for f in range(len(F))]); m = self.cl.modifiers.new('s', 'SOLIDIFY'); m.thickness = 0.22
        self.cN, self.cR = N, R
    def scarf(self):
        n = 26; F = [(2 * i, 2 * i + 1, 2 * i + 3, 2 * i + 2) for i in range(n - 1)]; self.cl = [mesh(f'scarf{k}', [(0, 0, 0)] * n * 2, F, [self.cloth_m, self.trim_m], self.root, [1 if f > n - 6 else 0 for f in range(n - 1)]) for k in range(2)]; self.cN = n
        for c in self.cl: m = c.modifiers.new('s', 'SOLIDIFY'); m.thickness = 0.25
    def cloth(self, t, wind=(0, 0, 0), ground=0.4, lift=0.0):
        """wind: world vector, about 1 long for a stiff breeze."""
        if self.small: return
        w = V(wind) ; ch = self.last['chest']
        if self.who == 'drifter':
            N, R = self.cN, self.cR; P = []; up = ch.to_3x3() @ V((0, 0, 1)); wl = ch.to_3x3().inverted() @ w; bones = [self.last['cap' + s] for s in 'LR']
            for r in range(R):
                q = r / (R - 1)
                for i in range(N):
                    a = (i + 0.5) / N * TAU; ca, sa = math.cos(a), math.sin(a); side = abs(sa) ** 3; e = 3.9 + 2.9 * q ** 0.75; eb = 4.2 + 3.0 * q ** 0.8; z = 12.3 - 8.8 * q + (1.1 if i % 2 else 0) * (q > 0.95) + side * 3.6 * q ** 0.6
                    p = V((ca * e, sa * eb, z)); flap = q ** 1.5 * (0.35 * math.sin(t * 6.0 + a * 2 - q * 2.5) + 0.25 * math.sin(t * 9.7 + a * 3)) * (0.4 + w.length); d = max(0, ca * wl.x + sa * wl.y + 0.35 * w.length)
                    p += V((wl.x, wl.y, 0.45 * w.length)) * (q ** 1.4 * 4.2 * d) + V((ca, sa, 0.3)) * flap * 1.2; P.append(ch @ p)
            for v, p in zip(self.cl.data.vertices, P): v.co = (p.x, p.y, max(p.z, ground))
            self.cl.data.update(); return
        for k, c in enumerate(self.cl):
            p = ch @ V((-3.6, 1.6 - 2.4 * k, 11.2)); back = ch.to_3x3() @ V((-1, 0.10 - 0.3 * k, 0)); d = (back * 0.55 + w * 1.1 + V((0, 0, -0.75 + lift))).normalized(); L = (1.05, 0.72)[k]; P = []
            for i in range(self.cN):
                q = i / (self.cN - 1); wob = (0.10 + 0.5 * w.length) * q ** 0.8; dd = (d + V((0, 0, -0.16 * (1 - min(w.length, 1)))) * q + V((0.25, 0.5, 0.75)) * wob * math.sin(t * 7.5 - q * 9 + k * 1.7) + V((0.6, 0.5, 0)) * wob * 0.5 * math.sin(t * 5.1 - q * 6 + k)).normalized()
                sd = dd.cross(V((0, 0, 1))); sd = sd.normalized() if sd.length > 1e-3 else V((1, 0, 0)); sd = (sd * 0.55 + V((0, 0, 0.85)) * min(1, 0.25 + w.length)).normalized(); wd = 1.25 + 0.35 * q; P += [p + sd * wd, p - sd * wd]; p = p + dd * L
                if p.z < ground + 0.3: p.z = ground + 0.3; d = V((d.x, d.y, max(d.z, 0))).normalized() if V((d.x, d.y, 0)).length > 0.05 else V((-1, 0, 0))
            for v, q_ in zip(c.data.vertices, P): v.co = (q_.x, q_.y, max(q_.z, ground))
            c.data.update()

    def lights(self, k): pass
    _arm = None
    def set(self, B):
        self.last = B = dict(B)
        if self._arm is not None: B.update({n: self._arm[0] @ m for n, m in self._arm[1].items()})
        for n, m in B.items(): move(self.b[n], m)
    def arm_off(self, M=None):
        if M is None: self._arm = None; return
        if self._arm is None: i = self.last['capR'].inverted(); self._arm = [M, {n: i @ self.last[n] for n in ('capR', 'upperR', 'foreR', 'handR')}]
        self._arm[0] = M; self.set(self.last)
    def tips(self, s): ch, th, sd = self.fing[s]; return ch[0][2], th[1], 0.8, 1.0


class Film:
    """The finished brother from robots.py behind the same calls as Flat."""
    def __init__(self, who, small=False, hole=False, **kw):
        import robots; self.R = robots; self.x = robots.Brother(who, small=small, hole=hole, **kw); self.who = who; self.k = 0.52 if small else 1.0
        self.A1, self.A2, self.L1, self.L2 = robots.A1, robots.A2, robots.L1, robots.L2; self.b, self.root, self.socket, self.bolt = self.x.b, self.x.root, self.x.socket, self.x.bolt
    def set(self, B): self.last = B; self.x.set(B)
    def at(self, x, y, z=0): self.root.location = V((x, y, z)) * U
    def grip(self, s, curl, thumb=0.35, index=None): self.R.pose_hand(self.x.hand[s], [curl if index is None else index, curl, curl, curl], thumb)
    def eye(self, power, openL=1.0, openR=None, other=None): self.x.eye(openL, power, 0); self.x.eye(openL if openR is None else openR, power if other is None else other, 1)
    def show_bolt(self, on): self.x.show_bolt(on)
    def move_bolt(self, *a, **k): self.x.move_bolt(*a, **k)
    def open_chest(self, on=True): self.x.open_chest(on)
    def cloth(self, *a, **k): pass
    def lights(self, k):
        """Every lamp on his body except the eyes: 1 alive, 0 dead."""
        if not hasattr(self, '_lt'):
            self._lt = []
            for m in {self.x.mark, self.x.S[5]}:
                for n in m.node_tree.nodes:
                    s = n.inputs.get('Strength') if n.type == 'EMISSION' else n.inputs.get('Emission Strength') if n.type == 'BSDF_PRINCIPLED' else None
                    if s is None: continue
                    if s.is_linked: s = next((i for i in s.links[0].from_node.inputs if not i.is_linked and i.enabled), None)
                    if s is not None: self._lt.append((s, s.default_value))
        for s, v in self._lt: s.default_value = v * k + 0.002
    def arm_off(self, M=None): self.x.arm_off(M)
    def tips(self, s): h = self.x.hand[s]; return h['fingers'][0][2], h['thumb'][1], 0.8, 1.0


def body(act, hip, face=0.0, lean=(0, 0, 0), chest=(0, 0, 0), look=(0, 0, 0), feet=None, hands=None, arms=None, knees=(0.12, -0.12), headup=0.0, kpole=None):
    """Every bone from a few choices. Units: the actor's own (divide world by act.k for a child).
    hip: world position of the pelvis. face: yaw of the body (0 = +x). lean/chest/look: (yaw, pitch nose-down, roll left-side-up), chest on top of lean, look relative to the facing (steady in the world).
    feet: {'L': (x, y, z, yaw, pitch)} ankle in world. hands: {'L': (pos, dir, palmup)} wrist target in the world; arms: {'L': (swing, out, elbow)} for free arms."""
    R = lambda q: q if isinstance(q, Matrix) else eul(*q)
    B = {}; F = eul(face); pel = Matrix.Translation(V(hip)) @ F @ R(lean); B['pelvis'] = pel; ch = pel @ Matrix.Translation(V((0, 0, 1.6))) @ R(chest); B['chest'] = ch; c3 = ch.to_3x3(); p3 = pel.to_3x3()
    B['head'] = Matrix.Translation(ch @ V((0.1, 0, 12.7 + headup))) @ F @ R(look)
    for i, (s, sd) in enumerate((('L', 1), ('R', -1))):
        hp = pel @ V((0, sd * 2.5, -1)); f = (feet or {}).get(s) or (*(pel @ V((0, sd * 2.4, 0))).xy, 3.0, face + sd * 0.12, 0.0); ank = V(f[:3]); kd = F.to_3x3() @ V((1, knees[i] * 1.0, 0.25)); kd = F.to_3x3() @ V(kpole[i]) if kpole else kd * 0.6 + V((math.cos(f[3]), math.sin(f[3]), 0.15)) * 0.4
        kn, an, q = ik(hp, ank, act.L1, act.L2, kd); B['thigh' + s] = frame(kn - hp, q, hp); B['shin' + s] = frame(an - kn, q, kn); B['foot' + s] = Matrix.Translation(an) @ eul(f[3], f[4])
        sh = ch @ V((0, sd * 6.0, 9.15)); hd = (hands or {}).get(s)
        if hd:
            pos, dr, pal = hd[:3]; pole = c3 @ V(hd[3] if len(hd) > 3 else (-0.45, sd * 0.75, -0.7)); eb, ha, q = ik(sh, V(pos), act.A1, act.A2, pole); ud, fd = eb - sh, ha - eb; B['upper' + s] = frame(ud, -q, sh); B['fore' + s] = frame(fd, -q, eb); B['hand' + s] = frame(V(dr), V(pal), ha)
        else:
            a, ab, el = (arms or {}).get(s) or (0.05, 0.2, 0.4); ud = c3 @ V((math.sin(a) * math.cos(ab), sd * math.sin(ab), -math.cos(a) * math.cos(ab))); eb = sh + ud * act.A1; fd = (c3 @ V((math.sin(a + el), sd * (math.sin(ab) - 0.16), -math.cos(a + el)))).normalized(); ha = eb + fd * act.A2
            o_ = c3 @ V((0.12, sd, 0.12)); B['upper' + s] = frame(ud, o_, sh); B['fore' + s] = frame(fd, o_, eb); B['hand' + s] = frame(fd + c3 @ V((0.10, 0, 0)), o_ + c3 @ V((0.25, 0, 0)), ha)
        up = (sh - ((ch @ V((0, 0, 7))) * 0.62 + (sh + ud.normalized() * act.A1) * 0.38)).normalized(); fx = c3 @ V((1, 0, 0)); Y = up.cross(fx).normalized(); X = Y.cross(up); o = ch @ V((0, sd * 6.1, 9.3)); B['cap' + s] = Matrix(((X.x, Y.x, up.x, o.x), (X.y, Y.y, up.y, o.y), (X.z, Y.z, up.z, o.z), (0, 0, 0, 1)))
    return B


def pinch(act, s):
    """The point between thumb and index finger in the hand bone's own space, for the grip set now."""
    bpy.context.view_layer.update(); a, b, la, lb = act.tips(s); i = act.b['hand' + s].matrix_world.inverted(); return i @ ((a.matrix_world @ V((la, 0, 0)) + b.matrix_world @ V((lb, 0, 0))) / 2)

def socket_world(act, out=0.0):
    """Where his bolt sits, in world units, and the way it points, from the pose set last."""
    m = act.last['capR' if act.who == 'drifter' else 'chest'] @ Matrix.LocRotScale(act.socket.location, act.socket.rotation_quaternion, None); n = m.to_3x3() @ V((0, 0, 1)); return act.root.location / U + (m.translation + n * out) * act.k, n


def gait(act, t, start, heading, speed, cyc, phase=0.0, duty=0.6, lift=2.2, hipz=21.4, bob=0.55, lean=0.10, arm=0.45, elbow=0.45, twist=0.13, look=(0, 0, 0), chest_pitch=0.05, width=1.9, out=0.2):
    """A walk (duty > 0.5) or a run (duty < 0.5) with feet that stay planted in the world. start: position at t = 0."""
    d = V((math.cos(heading), math.sin(heading), 0)); lt = V((-d.y, d.x, 0)); pos = V((start[0], start[1], 0)) + d * speed * t; c = t / cyc + phase; stride = speed * cyc; feet = {}; arms = {}; run = duty < 0.5
    for s, sd, off in (('L', 1, 0.0), ('R', -1, 0.5)):
        q = c + off; n = math.floor(q); ph = q - n; plant = lambda k: stride * ((k - off + duty / 2 - phase))            # where step k stands, along the path (body over the foot mid-stance)
        if ph < duty: x = plant(n); z = 0; pit = -0.35 * (1 - sm(ph / 0.1)) * (not run) + 0.75 * sm((ph - duty * 0.55) / (duty * 0.45)) ** 1.5
        else:
            k = (ph - duty) / (1 - duty); x = lerp(plant(n), plant(n + 1), sm(k) * 0.75 + k * 0.25); z = lift * math.sin(math.pi * k) ** 1.2; pit = lerp(0.75, -0.35 * (not run), sm(k * 1.3)) + (0.9 if run else 0.25) * math.sin(math.pi * clamp(k * 1.25)) ** 2
        up = 3.0 + max(0, math.sin(pit)) * 3.4 + max(0, -math.sin(pit)) * 2.0; p = V((start[0], start[1], 0)) + d * (x + 1.0 * max(0, math.sin(pit))) + lt * sd * width; feet[s] = (p.x, p.y, up + z, heading + sd * 0.07, pit)
        w = (q - duty * 0.5) * TAU; sw = -math.cos(w) * arm; arms[s] = (sw + (0.12 if run else 0.03), out, elbow + (0.35 if run else 0.2) * max(0, sw / max(arm, 0.01)))
    w = c * TAU; z = hipz + (bob * math.cos(2 * w - TAU * duty * (1.0 if not run else 1.0)) * (1 if not run else -1)); yaw = twist * math.cos(w - math.pi * duty); sway = 0.8 * math.cos(w - math.pi * duty) * (0 if run else 1)
    # facing is along the heading, hips turn with the forward leg and the chest against them
    return dict(hip=pos + lt * sway + V((0, 0, z)), face=heading, lean=(-yaw, lean * 0.5, 0.05 * math.sin(w)), chest=(yaw * 2.2, lean * 0.5 + chest_pitch, -0.08 * math.sin(w)), look=look, feet=feet, arms=arms)


# ------------------------------------------------------------------ stage
def cycles_fast(s):
    c = s.cycles; c.max_bounces = 2; c.diffuse_bounces = 1; c.glossy_bounces = 2; c.transparent_max_bounces = 8; c.volume_bounces = 0
    for k, v in (('denoising_prefilter', 'NONE'), ('denoising_quality', 'FAST')):
        try: setattr(c, k, v)
        except Exception: pass

class Stage:
    def __init__(self, W=960, spp=16, threads=4, H=None):
        self.s = s = LK.reset(W, H or round(W / 2.39 / 2) * 2, spp, threads, FPS, 0.03, 5.0); s.render.film_transparent = True; self.root = empty('stage'); self.root.scale = (U, U, U); self.W = W
        cycles_fast(s)
        self.camd = bpy.data.cameras.new('cam'); self.cam = bpy.data.objects.new('cam', self.camd); s.collection.objects.link(self.cam); s.camera = self.cam; self.camd.sensor_width = 36; self.camd.clip_end = 4000; self.lights = {}
    def view(self, loc, target, lens=35, roll=0.0, fstop=0, focus=None):
        l, g = V(loc) * U, V(target) * U; self.cam.location = l; self.cam.rotation_mode = 'QUATERNION'; self.cam.rotation_quaternion = (g - l).to_track_quat('-Z', 'Y') @ Euler((0, 0, roll)).to_quaternion(); self.camd.lens = lens; self.eyept = V(loc)
        d = self.camd.dof; d.use_dof = bool(fstop)
        if fstop: d.aperture_fstop = fstop; d.focus_distance = max(0.02, ((V(focus) * U if focus is not None else g) - l).length)
    def world(self, col, k): b = self.s.world.node_tree.nodes.get('Background') or self.s.world.node_tree.nodes.new('ShaderNodeBackground'); b.inputs[0].default_value = (*col[:3], 1); b.inputs[1].default_value = k
    def area(self, name, loc, target, size, power, col, glossy=True, spread=None):
        o = self.lights.get(name)
        if not o: o = self.lights[name] = LK.area(name, V(loc) * U, V(target) * U, size * U, power, col, glossy=glossy)
        o.location = V(loc) * U; LK.aim(o, V(target) * U); o.data.energy = power; o.data.color = col[:3]
        if spread: o.data.spread = spread
        return o
    def point(self, name, loc, power, col, r=1.0):
        o = self.lights.get(name)
        if not o: l = bpy.data.lights.new(name, 'POINT'); o = self.lights[name] = bpy.data.objects.new(name, l); self.s.collection.objects.link(o); o.visible_camera = False
        o.location = V(loc) * U; o.data.energy = power; o.data.color = col[:3]; o.data.shadow_soft_size = r * U; return o
    def sun(self, direction, power, col, angle=2.0):
        o = self.lights.get('sun')
        if not o: l = bpy.data.lights.new('sun', 'SUN'); o = self.lights['sun'] = bpy.data.objects.new('sun', l); self.s.collection.objects.link(o)
        o.rotation_mode = 'QUATERNION'; o.rotation_quaternion = V(direction).to_track_quat('-Z', 'Y'); o.data.energy = power; o.data.color = col[:3]; o.data.angle = math.radians(angle); return o
    def project(self, p):
        """World units to picture 0..1 (x right, y down) and depth in units."""
        q = self.cam.matrix_world.inverted() @ (V(p) * U); z = max(-q.z, 1e-4); k = self.camd.lens / 36; asp = self.s.render.resolution_x / self.s.render.resolution_y; return q.x / z * k + 0.5, 0.5 - q.y / z * k * asp, -q.z / U
    def shoot(self, path):
        """One render at a time on this machine: the lock is held only while Cycles works, so everybody alternates frame by frame. Do not wrap this in an outer flock."""
        import fcntl
        LK.exr(self.s, path); hold = float(os.environ.get('LOCK_HOLD', 0))          # LOCK_HOLD: seconds to keep the lock for a run of tiny frames
        if getattr(self, 'lk', None) is None: self.lk = open(OUT + '/render.lock', 'a'); fcntl.flock(self.lk, fcntl.LOCK_EX); self.lt = time.time()
        q = time.time()
        try: bpy.ops.render.render(write_still=True); self.pure = time.time() - q
        finally:
            if time.time() - self.lt >= hold: self.free()
    lk = None
    def free(self):
        if self.lk: self.lk.close(); self.lk = None; time.sleep(0.02)

    def matrix(self): return Matrix.Translation(self.cam.location / U) @ self.cam.rotation_quaternion.to_matrix().to_4x4()
    def skylight(self, sun=(0, 1, 0.12), glow=(1.0, 0.36, 0.08), high=(0.030, 0.085, 0.105), mid=(0.30, 0.13, 0.08), k=1.0, spot=3.0):
        """The same colors as fx.Pic.sky, as light and in reflections."""
        t = self.s.world.node_tree; t.nodes.clear(); n = LK.N(t); d = n('ShaderNodeTexCoord').outputs['Generated']; s = V(sun).normalized(); c = n('ShaderNodeVectorMath', {'operation': 'DOT_PRODUCT'}, i0=d, i1=tuple(s)).outputs['Value']; z = n('ShaderNodeSeparateXYZ', i0=d).outputs[2]
        near = n.math('MAXIMUM', c, 0.0); g1 = n.mul(n.math('POWER', near, 24.0), spot); band = n.math('EXPONENT', n.mul(n.math('MAXIMUM', z, 0.0), -5.0)); g2 = n.mul(n.mul(n.math('POWER', near, 5.0), band), 0.55)
        a = n('ShaderNodeBackground', Color=(*high[:3], 1), Strength=k); b = n('ShaderNodeBackground', Color=(*glow[:3], 1), Strength=n.mul(n.add(g1, g2), k)); m = n('ShaderNodeBackground', Color=(*mid[:3], 1), Strength=n.mul(band, 0.5 * k)); q = n('ShaderNodeAddShader', i0=a.outputs[0], i1=b.outputs[0]); q = n('ShaderNodeAddShader', i0=q.outputs[0], i1=m.outputs[0]); n('ShaderNodeOutputWorld', Surface=q.outputs[0])


# ------------------------------------------------------------------ the battlefield, shared by the outdoor shots
BOXF = ((3, 2, 1, 0), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)); BOXV = np.array([(a, b, d) for d in (-1, 1) for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1))], float)
def stage(): return bpy.data.objects['stage']

def noise2(x, y, seed=0):
    from scipy.ndimage import map_coordinates
    import fx; N = fx.cache(('n2', seed), lambda: fx.fbm(256, 1.6, 900 + seed, 2)); return map_coordinates(N, [(np.asarray(y) % 256), (np.asarray(x) % 256)], order=1, mode='grid-wrap')

def grid_mesh(name, P, n, mat, smooth=True):
    a = np.arange(n - 1)[:, None] * n + np.arange(n - 1)[None]; F = np.stack([a, a + 1, a + n + 1, a + n], -1).reshape(-1, 4); me = bpy.data.meshes.new(name); me.vertices.add(len(P)); me.vertices.foreach_set('co', P.ravel()); me.loops.add(len(F) * 4); me.loops.foreach_set('vertex_index', F.ravel().astype(np.int32)); me.polygons.add(len(F)); me.polygons.foreach_set('loop_start', np.arange(0, len(F) * 4, 4, dtype=np.int32)); me.update(calc_edges=True)
    if smooth: me.polygons.foreach_set('use_smooth', np.ones(len(F), bool))
    me.materials.append(mat); o = bpy.data.objects.new(name, me); bpy.context.scene.collection.objects.link(o); o.parent = stage(); return o

def ground(real, size=260, step=2.2, centre=(0, 0), flat=22.0, far=3000, seed=0, rough=1.0):
    """Churned mud with standing water: flat where they stand, lumpy around. The water is its own mirror plane just under the high ground."""
    mud = plain('mud', (0.16, 0.16, 0.16, 1), 0.7); wat = plain('water', (0.010, 0.012, 0.014, 1), 0.05) if real else plain('water', (0.10, 0.11, 0.12, 1), 0.3)
    if real:
        m, n, out = material('mud2'); p = n('ShaderNodeTexCoord').outputs['Object']; a = n.noise(p, 0.10, 3); b = n.noise(p, 0.9, 5, 0.7); c = n.mix(a, (0.016, 0.014, 0.013, 1), (0.062, 0.046, 0.036, 1)); bu = n('ShaderNodeBump', Strength=1.0, Distance=0.07, Height=b).outputs[0]
        n.put(out, 'Surface', n('ShaderNodeBsdfPrincipled', Base_Color=c, Roughness=n.ramp(n.add(n.mul(a, 0.6), n.mul(b, 0.4)), 0.40, 0.58, 0.12, 0.62), Normal=bu).outputs[0]); mud = m
    g = np.arange(-size, size + step, step); X, Y = np.meshgrid(g, g); r = np.hypot(X, Y); f = np.clip((r - flat) / 40, 0, 1); H = noise2(X * 0.45 + 30, Y * 0.45, seed) * 0.55 * rough + np.clip(noise2(X * 0.16, Y * 0.16 + 9, seed + 1), -1, 3) * 1.6 * f * rough - 0.12
    grid_mesh('mud', np.stack([X + centre[0], Y + centre[1], np.minimum(H, 7)], -1).reshape(-1, 3), len(g), mud); mesh('water', [(-far, -far, 0), (far, -far, 0), (far, far, 0), (-far, far, 0)], [(0, 1, 2, 3)], wat, stage()); return mud

def rubble(real, n=90, area=(-160, 160, -40, 260), keep=lambda x, y: abs(x) < 26 and -90 < y < 40, seed=1, size=(1.0, 7.0)):
    """Slabs, girders, plates and bent rebar lying about."""
    r = np.random.default_rng(seed); P, F, mt = [], [], []; M = [plain('rub', (0.24, 0.24, 0.24, 1), 0.8)] * 2
    if real:
        M = []
        for nm, c0, c1, me in (('rub1', (0.020, 0.020, 0.021, 1), (0.10, 0.095, 0.088, 1), 0.0), ('rub2', (0.028, 0.026, 0.026, 1), (0.16, 0.060, 0.026, 1), 0.7)):
            m, n_, out = material(nm); p = n_('ShaderNodeTexCoord').outputs['Object']; a = n_.noise(p, 0.45, 5, 0.65); n_.put(out, 'Surface', n_('ShaderNodeBsdfPrincipled', Base_Color=n_.mix(n_.ramp(a, 0.35, 0.7), c0, c1), Metallic=me, Roughness=n_.ramp(a, 0.3, 0.7, 0.18, 0.7), Normal=n_('ShaderNodeBump', Strength=0.8, Distance=0.02, Height=a).outputs[0]).outputs[0]); M.append(m)
    for i in range(n):
        x, y = r.uniform(area[0], area[1]), r.uniform(area[2], area[3])
        if keep(x, y): continue
        k = r.uniform(0, 1) ** 2 * (size[1] - size[0]) + size[0]; s = np.array([k * r.uniform(0.5, 1.5), k * r.uniform(0.4, 1.2), k * r.uniform(0.15, 0.6)] if i % 4 else [k * 5, k * 0.35, k * 0.35]); R = np.array(Euler((r.normal(0, 0.25), r.normal(0, 0.3) - (0.5 if i % 4 == 0 else 0), r.uniform(0, TAU))).to_matrix()); q = BOXV * s / 2 * r.uniform(0.75, 1.0, (8, 3)) @ R.T; q[:, 2] -= q[:, 2].min() * 0.55; b0 = len(P); P += [tuple(v) for v in q + (x, y, 0)]; F += [tuple(b0 + j for j in f) for f in BOXF]; mt += [i % 2] * 6
        if i % 5 == 0:                                    # rebar growing out of it
            for _ in range(3): a = V((x + r.normal(0, k * 0.3), y + r.normal(0, k * 0.3), 0)); d = V((r.normal(0, 0.5), r.normal(0, 0.5), 1)); e = a + d * k * r.uniform(0.6, 1.4); _beam(P, F, mt, a, e, 0.13, 0.13, 1, 5); _beam(P, F, mt, e, e + V((d.x + r.normal(0, 0.8), d.y + r.normal(0, 0.8), 0.1)) * k * 0.5, 0.13, 0.12, 1, 5)
    return mesh('rubble', P, F, M, stage(), mt, bevel=0.10 if real else 0)

def ruins(real, spots, seed=2):
    """Broken towers and frames for the skyline: (x, y, width, height)."""
    r = np.random.default_rng(seed); m = plain('ruin', (0.03, 0.03, 0.034, 1), 0.8) if real else plain('ruin', (0.3, 0.3, 0.32, 1), 0.9); P, F = [], []
    def bx(c, s, tilt=0.0): b0 = len(P); R = np.array(Euler((0, tilt, 0)).to_matrix()); P.extend(tuple(v) for v in np.array(c) + BOXV * s / 2 @ R.T); F.extend(tuple(b0 + j for j in f) for f in BOXF)
    for x, y, w, h in spots:
        t = r.normal(0, 0.05); nf = max(2, int(h / 16))
        for i in range(nf):
            k = 1 - 0.55 * (i / nf) ** 3
            for sx in (-1, 1): bx((x + sx * w * 0.45 * k + t * i * 16, y, i * 16 + 8), np.array([w * 0.09, w * 0.3, 16.5]), t + r.normal(0, 0.02))
            if r.uniform() < 0.85: bx((x + t * i * 16, y, i * 16 + 15), np.array([w * k, w * 0.35, 2.2]), t + r.normal(0, 0.03))
            if r.uniform() < 0.5: bx((x + r.uniform(-0.25, 0.25) * w, y + 1, i * 16 + 8), np.array([w * 0.4, w * 0.2, 15]), t)
        for _ in range(4): bx((x + r.uniform(-0.5, 0.5) * w, y, h + r.uniform(-6, 8)), np.array([0.9, 0.9, r.uniform(10, 26)]), r.normal(0, 0.35))
    return mesh('ruins', P, F, m, stage())


# ------------------------------------------------------------------ the enemy
def _beam(P, F, mt, a, b, wa, wb, m=0, n=5, flat=1.0):
    a, b = V(a), V(b); d = (b - a).normalized(); s = d.cross(V((0, 0, 1))); s = s.normalized() if s.length > 0.05 else V((1, 0, 0)); u = s.cross(d); b0 = len(P)
    for c, w in ((a, wa), (b, wb)): P.extend(tuple(c + s * math.cos(i / n * TAU) * w * flat + u * math.sin(i / n * TAU) * w) for i in range(n))
    F.extend((b0 + i, b0 + (i + 1) % n, b0 + n + (i + 1) % n, b0 + n + i) for i in range(n)); F.extend([tuple(b0 + i for i in range(n))[::-1], tuple(b0 + n + i for i in range(n))]); mt.extend([m] * (n + 2))

def machine_mesh(ph=0.0, arms=(0.0, 0.0), crouch=0.0, part='all'):
    """A hunched war machine: a wedge of a body on bird legs, two long blade arms, a low narrow head with two red eyes. Looks along -y, about 50 high."""
    P, F, mt = [], [], []; B = lambda *a, **k: _beam(P, F, mt, *a, **k); hz = 23 - crouch * 8
    if part in ('all', 'low'):
        for s, o in ((-1, 0.0), (1, 0.5)):
            q = (ph + o) * TAU; fy, fz = -9 * math.cos(q), max(0, 5 * math.sin(q)); h = (s * 4.5, 1, hz); k = (s * 6.5, -6 + fy * 0.4, hz * 0.62 + fz * 0.6); an = (s * 6.0, 7 + fy * 0.8, hz * 0.30 + fz); f = (s * 6.0, 1 + fy, 1.0 + fz); B(h, k, 2.6, 1.9); B(k, an, 1.8, 1.1); B(an, f, 1.2, 0.9); B((f[0], f[1] + 1, f[2]), (f[0], f[1] - 6, 0.6 + fz), 1.9, 0.7); B((s * 3, 1, hz), (s * 7.6, 1, hz), 2.4, 2.0, 1); B((s * 5.6, 3, hz - 1), (s * 6.4, 5 + fy * 0.6, hz * 0.4 + fz), 0.5, 0.4, 3)
        B((0, 2, hz - 2.5), (0, 1, hz + 5), 4.0, 5.2, 1, 6)
    if part in ('all', 'up'):
        B((0, 1, hz + 4), (0, -4, hz + 13), 5.0, 10.0, 0, 6, flat=1.15); B((0, -4, hz + 13), (0, -6, hz + 20), 10.0, 5.5, 0, 6, flat=1.2); B((0, 4, hz + 9), (0, 7, hz + 19), 3.5, 2.2, 1, 6); B((-3, 6, hz + 16), (-4, 10, hz + 29), 0.8, 0.5, 1); B((3, 6, hz + 16), (4.4, 10, hz + 25), 0.8, 0.5, 1)
        for s in (-1, 1): B((s * 5, 3, hz + 7), (s * 9, -2, hz + 16), 0.6, 0.6, 3); B((s * 2, -8, hz + 9), (s * 6, -9, hz + 15), 0.45, 0.45, 1)
        B((0, -7, hz + 15.5), (0, -17, hz + 13.5), 3.6, 2.2, 1, 6, flat=1.25)
        for s, a in ((-1, arms[0]), (1, arms[1])):
            B((s * 2.4 - 0.9, -16.4, hz + 14.6), (s * 2.4 + 0.9, -16.4, hz + 14.6), 0.75, 0.75, 2, 6)
            sh = V((s * 11.5, -3, hz + 15)); el = sh + V((s * 6 * math.cos(a * 0.8), -4 - 5 * abs(a), -8 + 15 * a)); tip = el + V((-s * 2, -11 - 6 * a, -10 + 24 * a)).normalized() * 11; B((s * 7, -3, hz + 15.5), sh, 3.0, 3.8, 1); B(sh, el, 2.6, 1.7); B(el, tip, 2.2, 1.6, 1); e = tip + (tip - el).normalized() * 15 + V((0, 0, 3)); B(tip, e, 1.7, 0.15, 3, 4, flat=0.35)
    return P, F, mt

def machine(name, real, parent=None, **kw):
    P, F, mt = machine_mesh(**kw); M = [bpy.data.materials.get(n) for n in ('mk0', 'mk1', 'mkeye', 'mk3')]
    if M[0] is None: M = [LK.metal('mk0', (0.10, 0.105, 0.12, 1), 0.42), plain('mk1', (0.030, 0.028, 0.030, 1), 0.45, 0.8), glow('mkeye', (1.0, 0.03, 0.01, 1), 14.0), LK.metal('mk3', (0.35, 0.36, 0.38, 1), 0.25)] if real else [plain('mk0', (0.10, 0.10, 0.11, 1), 0.6), plain('mk1', (0.07, 0.07, 0.07, 1), 0.6), glow('mkeye', (1.0, 0.03, 0.01, 1), 6.0), plain('mk3', (0.4, 0.4, 0.4, 1), 0.4)]
    return mesh(name, P, F, M, parent or stage(), mt, bevel=0.12 if real else 0.0)

def copy(o, loc, yaw=0.0, s=1.0): c = bpy.data.objects.new(o.name + 'c', o.data); bpy.context.scene.collection.objects.link(c); c.parent = o.parent; c.rotation_mode = 'QUATERNION'; c.location = loc; c.rotation_quaternion = Euler((0, 0, yaw)).to_quaternion(); c.scale = (s, s, s); return c


# ------------------------------------------------------------------ a shot, and the runner every shot file shares
class Shot:
    """build(): make the set and the actors once. pose(t): place everything for film time t. paint(pic, t): fx, returns the finished picture."""
    WIND = (0, 1.5, 0); CLOTH = ()
    def __init__(self, id, real, W, spp, threads=4):
        self.id, self.real = id, real; self.t0, self.t1 = SHOTS[id]['in'], SHOTS[id]['out']; self.S = Stage(W, spp, threads); self.build()
        if real: self.dress()
    def actor(self, who, **kw): return Film(who, **kw) if self.real else Flat(who, grey=True, **{k: v for k, v in kw.items() if k in ('small', 'hole')})
    def dress(self):
        if not self.CLOTH: return
        from cloth import dress
        for a in [getattr(self, n) for n in self.CLOTH]:
            w = self.WIND; a.sheets = dress(a.x, round(self.t0 * FPS), round(self.t1 * FPS), lambda f: self.act(f / FPS), wind=(lambda f: w(f / FPS)) if callable(w) else w)
    def act(self, t): self.pose(t)
    FILL = None                                       # a soft light beside the camera: (power, size, color)
    def fill(self):
        if self.FILL: m = self.S.matrix(); e = m.translation; self.S.area('front', e + V((-30, -14, 42)), e + m.to_3x3() @ V((0, 0, -60)), self.FILL[1], self.FILL[0], self.FILL[2], glossy=False)
    def paint(self, p, t): return p.finish()
    def hand(self, t, k=1.0): return shake(t, 0.22 * k, 2.1, 3.0) + shake(t, 0.05 * k, 9.0, 1.0)          # an operator's shoulder, not a tripod
    def frame(self, t, out):
        import fx, cv2; q = time.time(); f = round(t * FPS); self.S.s.frame_set(f); self.S.s.cycles.seed = f; self.pose(t); self.fill(); tmp = out + f'.{os.getpid()}.exr'; self.S.shoot(tmp); m = time.time(); p = fx.Pic(tmp, (self.S.matrix(), self.S.camd.lens)); D = self.S.camd.dof; p = p.calm(self.S.camd.lens / 1000 / D.aperture_fstop / U, D.focus_distance / U) if D.use_dof else p; im = self.paint(p, t); cv2.imwrite(out, im[..., ::-1], [cv2.IMWRITE_JPEG_QUALITY, 95]); os.remove(tmp); print(f'>> {self.id} t={t:.2f} pure {self.S.pure:.1f} render {m - q:.1f} paint {time.time() - m:.1f}', flush=True)

def main(table):
    """python shot_x.py <id|all> <tier> <width> <samples> <fps> [t0 t1] [force] [stand]     tiers are folders: animatic, real, story"""
    a = sys.argv; ids = list(table) if a[1] == 'all' else a[1].split(','); tier, W, spp, fps = a[2], int(a[3]), int(a[4]), float(a[5]); force = 'force' in a; real = 'stand' not in a and tier not in ('animatic', 'story'); nums = [float(x) for x in a[6:] if x.replace('.', '').isdigit()]
    for id in ids:
        s = SHOTS[id]; d = f'{OUT}/shots/{tier}/{id}'; os.makedirs(d, exist_ok=True); st = FPS / fps; f0, f1 = round(s['in'] * FPS), round(s['out'] * FPS); todo = [round(f0 + i * st) for i in range(math.ceil((f1 - f0) / st))]
        if 'at' in a: todo = sorted({round(x * FPS) for x in nums if s['in'] <= x < s['out']})
        elif len(nums) == 1: todo = [round(nums[0] * FPS)]
        elif nums: todo = [f for f in todo if nums[0] <= f / FPS < nums[1]]
        todo = [f for f in todo if (force or not os.path.exists(f'{d}/{f:05d}.jpg')) and f0 <= f < f1]
        if not todo: continue
        sh = table[id](id, real, W, spp)
        for f in todo: sh.frame(f / FPS, f'{d}/{f:05d}.jpg')
        sh.S.free()
