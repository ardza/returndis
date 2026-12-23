"""The two brothers of the trailer, Drifter (ONE) and Duelist (TWO), as film robots. INTERFACE:

  from robots import *;  from cloth import dress
  d = Brother('drifter');  t = Brother('duelist')            # Brother(who, small=False, bolt=None, hole=False, light=5)
      small=True   the little versions from Mom's workshop: about half height, bigger head, no poncho or scarf
      bolt=        Drifter: Mom's brass bolt sits in his RIGHT shoulder (default). Duelist: only with bolt=True
      hole=True    Duelist only: his chest light is torn out, an empty dark socket is left. Also t.open_chest(True / False)
  d.root.location = (x, y, 0); d.root.rotation_euler = (0, 0, a)      # metres; a = 0 looks along +X, -pi/2 looks along -Y
  d.set(walk(t))                       # t in seconds: all bones of a heavy walk. Root must move STEP * 2 / CYCLE * U metres a second
  d.set(pose(at=.., hands=.., ...))    # a standing or kneeling pose, see pose() below: feet and hands go where you say, by IK
  d.set({'head': Matrix})              # or single bones: 4x4 in robot units (1 unit = U metres) in his own space, x forward, y LEFT, z up
      bones: pelvis chest head capL capR, and thigh shin foot upper fore hand + L or R
  d.eye(open=1, bright=1, which=None)  # open 0..1 (lids), bright 0 = dead .. 1 normal .. 2 flare; which=0 or 1 for his left or right eye alone
  pose_hand(d.hand['R'], 0.6, thumb=0.4)                       # 0 flat, 1 fist, or four numbers, index finger first
  d.bolt                               # Empty with the bolt under it (None if he has none). d.move_bolt(parent, location, normal, turn); d.show_bolt(False)
  d.socket                             # Empty where the bolt belongs (his shoulder, or Duelist's chest), +z pointing out of the metal
  mom_bolt(name, d.S)                  # a loose one. Lies along its own +z, head up, about 2.6 units wide
  d.arm_off(M)                         # the whole right arm comes loose and hangs stiff at M (4x4, his own space); None puts it back
  d.swap_forearm('R', [objects])       # battle: hides the right forearm and hand, hangs your gun on that bone (x runs down the arm)
  d.key(f)                             # keyframes everything above at frame f. Call after setting the pose
  dress(d, f0, f1, act, wind=(x, y, z))   # LAST: act(f) must pose d for any frame. Simulates the poncho or scarf over f0..f1 (metres a second)
  hold_point(d, 'R')                   # world matrix between thumb and fingers, for things he holds

The design comes from brothers.json (export_parts.js: the profiles the game itself is built from). The film version is a real machine:
curved layered plates with thickness over dark mechanics, human-sized head and feet, small lens eyes, woven cloth.
"""
import json, math, os
import bpy, bmesh
import numpy as np
from mathutils import Matrix, Vector
from scipy.interpolate import PchipInterpolator

U = 0.0375
TAU = math.pi * 2
SHELL, SHELL2, FRAME, METAL, GUN, GLOW, FACE, CLOTH, GLASS, GOLD = range(10)
SEAM = 10                       # the dark floor of a panel gap
L1, L2, A1, A2 = 10.0, 10.0, 8.2, 8.0     # thigh, shin, upper arm, forearm: the game's own
HEAD_K, FOOT_K, HAND_K = 0.72, 0.86, 0.72      # human proportions; the bones themselves are the game's
BRASS = 9                       # Mom's bolt, and nothing else
GAME = os.environ.get('TRAILER_GAME', '/tmp/claude-0/s/732749002963/scratchpad/trailer/game/brothers.json')


# ------------------------------------------------------------------ mesh helpers
def new_obj(name, verts, faces, mats, slots, parent=None, smooth=True, wear=None, uv=None):
    me = bpy.data.meshes.new(name)
    verts = np.asarray(verts, float)
    if isinstance(faces, np.ndarray):
        nf = len(faces); k = faces.shape[1]
        me.vertices.add(len(verts)); me.vertices.foreach_set('co', verts.ravel())
        me.loops.add(nf * k); me.loops.foreach_set('vertex_index', faces.ravel().astype(np.int32))
        me.polygons.add(nf); me.polygons.foreach_set('loop_start', np.arange(0, nf * k, k, dtype=np.int32))
        me.update(calc_edges=True)
    else:
        me.from_pydata([tuple(v) for v in verts], [], [tuple(f) for f in faces]); me.update()
    for m in slots: me.materials.append(m)
    if mats is not None: me.polygons.foreach_set('material_index', np.asarray(mats, np.int32))
    me.polygons.foreach_set('use_smooth', np.full(len(me.polygons), smooth))
    if wear is not None:
        a = me.attributes.new('wear', 'FLOAT', 'POINT'); a.data.foreach_set('value', np.asarray(wear, np.float32))
    if uv is None:                                   # flat projection along the main axis of each face
        co = np.asarray(verts, float); li = np.empty(len(me.loops), np.int32); me.loops.foreach_get('vertex_index', li); nr = np.empty(len(me.polygons) * 3); me.polygons.foreach_get('normal', nr); lt = np.empty(len(me.polygons), np.int32); me.polygons.foreach_get('loop_total', lt)
        ax = np.repeat(np.abs(nr.reshape(-1, 3)).argmax(1), lt); c = co[li]; uv = np.stack([np.where(ax == 0, c[:, 1], c[:, 0]), np.where(ax == 2, c[:, 1], c[:, 2])], 1)
    if len(uv): me.uv_layers.new(name='UVMap').data.foreach_set('uv', np.asarray(uv, np.float32).ravel())
    ob = bpy.data.objects.new(name, me); bpy.context.scene.collection.objects.link(ob)
    if parent is not None: ob.parent = parent
    return ob


def bevelled(ob, w=0.14, seg=3):
    b = ob.modifiers.new('bevel', 'BEVEL'); b.width = w; b.segments = seg; b.limit_method = 'ANGLE'; b.angle_limit = math.radians(25); b.harden_normals = True
    return ob


GW, GD = 0.14, 0.18             # panel gap: half width and depth


def _refine(base, lines, scale):
    """Add closely spaced samples around every groove line so its rounded lip is really modelled."""
    out = list(base)
    for l in lines:
        for o in (0.0, 0.025, 0.055, 0.09, 0.125, 0.16): out += [l - o * scale, l + o * scale]
    return out


def film_loft(name, src, slots, parent, cuts_v=(), cuts_u=(), dome=(False, False), nu=112, dv=0.22, grooves=True, flip_y=True, holes=(), end_lip=0.22):
    """src: a recorded loft. cuts_v: extra seams [along, a0, a1] ; cuts_u: extra seams [angle, along0, along1]."""
    R = [list(r) + [0] * (5 - len(r)) for r in src['rings']]
    e = 2 / src['sq']
    mats = np.array(src['mats'])                       # bands x 90
    all_glow = bool((mats == GLOW).all())
    if all_glow and src['ax'] == 'x' and len(R) == 2: R.append([R[1][0] + 0.25, R[1][1] * 0.6, R[1][2] * 0.6, R[1][3], R[1][4]]); mats = np.array(list(mats) * 2); dome = (False, True)
    # rounded ends: a small lip that turns inwards, or a dome that closes the shape
    pts = [(r[0], r[1], r[2], r[3], r[4]) for r in R]
    def cap(end, r, sgn, r2=None):
        a, rf, rs, of, os = r; o = []
        if end:                                      # an ellipse that leaves the last-but-one ring upright and passes through the last ring
            a2, f2, s2, o2, p2 = r2; k = min((f2 / rf + s2 / rs) / 2, 0.97); H = (a2 - a) / math.sqrt(1 - k * k) * 1.08
            for t in (0.2, 0.4, 0.6, 0.8, 1.0, 1.2, 1.35, 1.45, 1.53): g = (1 - math.cos(t)) / (1 - k); o.append((a + H * math.sin(t), rf * math.cos(t), rs * math.cos(t), of + (o2 - of) * min(g, 1.6), os + (p2 - os) * min(g, 1.6)))
        else:
            b = min(end_lip, 0.3 * min(rf, rs))
            for t in (0.5, 1.0, 1.57): o.append((a + sgn * b * math.sin(t), rf - b * (1 - math.cos(t)), rs - b * (1 - math.cos(t)), of, os))
            o.append((a + sgn * b * 0.7, rf * 0.55, rs * 0.55, of, os)); o.append((a + sgn * b * 0.7, 0.01, 0.01, of, os))
        return o
    full = pts; i0, i1 = (1 if dome[0] else 0), (len(pts) - 1 if dome[1] else len(pts))
    if i1 <= i0: i0, i1 = 0, len(pts); dome = (False, False)
    pts = full[i0:i1]
    lo = cap(dome[0], pts[0], -1, full[0])[::-1]; hi = cap(dome[1], pts[-1], 1, full[-1])
    allp = np.array(lo + pts + hi, float); n0 = len(lo)
    s = np.concatenate([[0], np.cumsum(np.hypot(np.diff(allp[:, 0]), np.hypot(np.diff(allp[:, 1]), np.diff(allp[:, 2]) * 0.5)) + 1e-4)])
    sp = [PchipInterpolator(s, allp[:, k]) for k in range(5)]
    mono = np.maximum.accumulate(allp[:, 0]) + np.arange(len(s)) * 1e-7
    sr = np.array([s[n0 + i - i0] if i0 <= i < i1 else float(np.interp(full[i][0], mono, s)) for i in range(len(full))])     # the game's rings on this path
    a2s = lambda a: float(np.interp(a, mono[(1 if dome[0] else n0):(len(s) if dome[1] else n0 + len(pts))], s[(1 if dome[0] else n0):(len(s) if dome[1] else n0 + len(pts))]))
    # which seams exist: where the material changes between bands, and between angles
    bands = len(R) - 1; ang = np.arange(90) / 90 * TAU
    vl, ul = [], []
    if grooves:
        for b in range(1, bands):
            diff = mats[b - 1] != mats[b]
            if diff.any(): vl.append((sr[b], diff))
        for b in range(bands):
            for i in np.nonzero(mats[b] != np.roll(mats[b], 1))[0]: ul.append((ang[i], sr[b], sr[b + 1]))
        mid = (ang + TAU / 180)
        w = lambda t: (t + math.pi) % TAU - math.pi
        for a, a0, a1 in cuts_v: vl.append((a2s(a), (w(mid) >= a0) & (w(mid) <= a1)))
        for t, b0, b1 in cuts_u: ul.append((t % TAU, a2s(b0), a2s(b1)))
    vs = np.unique(np.round(_refine(np.concatenate([np.arange(0, s[-1], dv), s]), [l[0] for l in vl], 1.0), 4)); vs = vs[(vs >= 0) & (vs <= s[-1])]
    rad = max(float(np.mean([p[1] + p[2] for p in pts])) / 2, 0.4)
    us = np.array(_refine(np.arange(nu) / nu * TAU, [l[0] for l in ul], 1 / rad)) % TAU
    us = np.unique(np.round(us, 5)); us = us[np.concatenate([[True], np.diff(us) > 1e-4])]
    P = np.stack([f(vs) for f in sp], 1); c, sn = np.cos(us), np.sin(us)
    F = P[:, 3:4] + P[:, 1:2] * np.sign(c) * np.abs(c) ** e
    D = P[:, 4:5] + P[:, 2:3] * np.sign(sn) * np.abs(sn) ** e
    A = np.repeat(P[:, 0:1], len(us), 1)
    X = np.stack([F, D, A], -1) if src['ax'] == 'z' else np.stack([A, D, F], -1)
    nv, nn = len(vs), len(us)
    # normals from the grid, pointing outwards
    du = np.roll(X, -1, 1) - np.roll(X, 1, 1); dvv = np.gradient(X, axis=0); N = np.cross(du, dvv); ln = np.linalg.norm(N, axis=-1, keepdims=True); N = N / np.maximum(ln, 1e-9)
    mid = X.mean(1, keepdims=True); m = nv // 2
    if (N[m] * (X[m] - mid[m])).sum() < 0: N = -N
    # distance to the nearest seam, measured on the surface
    dist = np.full((nv, nn), 9.0)
    seg = np.linalg.norm(np.diff(np.concatenate([X, X[:, :1]], 1), axis=1), axis=-1); S = np.concatenate([np.zeros((nv, 1)), np.cumsum(seg, 1)], 1); per = S[:, -1:]
    for sv, on in vl:
        idx = (us / TAU * 90).astype(int) % 90; near = on[idx]
        dv_ = np.abs(vs - sv)[:, None] * np.ones((1, nn)); dist = np.where(near[None, :], np.minimum(dist, dv_), dist)
    for t, b0, b1 in ul:
        k = int(np.argmin(np.abs(us - t))); d = np.abs(S[:, :-1] - S[:, k:k + 1]); d = np.minimum(d, per - d)
        out = np.maximum(np.maximum(b0 - vs, vs - b1), 0)[:, None]; dist = np.minimum(dist, np.hypot(d, out))
    q = np.clip(dist / GW, 0, 1); depth = GD * (1 - np.sqrt(np.clip(1 - (1 - q) ** 2, 0, 1)))
    X = X - N * depth[..., None]
    wear = np.clip(1 - np.abs(dist - GW * 0.95) / 0.16, 0, 1) * (dist < 8)
    endd = np.minimum(np.abs(vs - s[n0 - 1] if not dome[0] else vs + 9), np.abs(vs - s[n0 + len(pts)] if not dome[1] else vs + 9)); wear = np.maximum(wear, np.clip(1 - endd / 0.2, 0, 1)[:, None])
    # faces and their material
    i = np.arange(nv - 1)[:, None]; j = np.arange(nn)[None, :]; j2 = (j + 1) % nn
    faces = np.stack([i * nn + j, i * nn + j2, (i + 1) * nn + j2, (i + 1) * nn + j], -1).reshape(-1, 4)
    vm = (vs[:-1] + vs[1:]) / 2; um = us + ((np.roll(us, -1) - us) % TAU) / 2
    band = np.clip(np.searchsorted(sr, vm) - 1, 0, bands - 1); M = mats[band][:, (um / TAU * 90).astype(int) % 90].copy()
    dm = (dist[:-1] + dist[1:] + np.roll(dist, -1, 1)[:-1] + np.roll(dist, -1, 1)[1:]) / 4; M[dm < GW * 0.33] = SEAM
    if not dome[0]: M[vm < s[max(n0 - 3, 0)]] = SEAM
    if not dome[1]: M[vm > s[n0 + len(pts) + 1]] = SEAM
    V = X.reshape(-1, 3).copy()
    if flip_y: V[:, 1] *= -1
    # keep outward winding
    f0 = faces[(m * nn)]; nrm = np.cross(V[f0[1]] - V[f0[0]], V[f0[2]] - V[f0[0]]); cen = V[m * nn:(m + 1) * nn].mean(0)
    if nrm @ (V[f0[0]] - cen) < 0: faces = faces[:, ::-1]
    if all_glow: M[:] = GLOW
    # texture coordinates in robot units: around the ring, and along it with gravity pointing down the picture
    ff = faces.reshape(-1); r_, c_ = ff // nn, ff % nn; q = c_.reshape(-1, 4); wrapc = (q.max(1) - q.min(1) > nn / 2)[:, None] & (q == 0)
    uu = np.where(wrapc.reshape(-1), per[r_, 0], S[r_, c_]); uv = np.stack([uu, (vs if src['ax'] == 'z' else -vs)[r_]], 1)
    return new_obj(name, V, faces, M.reshape(-1), slots, parent, wear=wear.reshape(-1), uv=uv)


def turned_src(src):
    """A lathe part along any direction, as a loft plus the matrix that places it."""
    o, d = Vector(src['o']), Vector(src['d']).normalized(); o.y *= -1; d.y *= -1
    X = d; h = Vector((1, 0, 0)) if abs(d.z) > 0.9 else Vector((0, 0, 1)); Y = h.cross(X).normalized(); Z = X.cross(Y)
    m = Matrix(((X.x, Y.x, Z.x, o.x), (X.y, Y.y, Z.y, o.y), (X.z, Y.z, Z.z, o.z), (0, 0, 0, 1)))
    return {'kind': 'loft', 'ax': 'x', 'sq': 2, 'rings': [[a, r, r] for a, r in src['rings']], 'mats': [[q] * 90 for q in src['mats']]}, m


def poly(name, src, slots, parent, w=0.16, sub=0):
    v = np.array(src['v'], float); v[:, 1] *= -1; f = [list(q)[::-1] for q in src['f']]
    ob = new_obj(name, v, f, src['mats'], slots, parent, smooth=True); bevelled(ob, w, 3)
    return ob


def tube(name, pts, r, mat, parent, res=10, n=40):
    cu = bpy.data.curves.new(name, 'CURVE'); cu.dimensions = '3D'; cu.bevel_depth = r; cu.bevel_resolution = 3; cu.use_fill_caps = True
    sp = cu.splines.new('BEZIER'); sp.bezier_points.add(len(pts) - 1)
    for bp, p in zip(sp.bezier_points, pts): bp.co = p; bp.handle_left_type = bp.handle_right_type = 'AUTO'
    cu.resolution_u = res; cu.materials.append(mat)
    ob = bpy.data.objects.new(name, cu); bpy.context.scene.collection.objects.link(ob); ob.parent = parent
    return ob


def simple(rings, mat, ax='x', sq=2): return {'kind': 'loft', 'ax': ax, 'sq': sq, 'rings': rings, 'mats': [[mat] * 90 for _ in rings[1:]]}


def bolt(name, pos, nrm, r, slots, parent, mat=METAL):
    """A small hex-socket bolt head standing on a surface."""
    d = Vector(nrm).normalized(); q = d.to_track_quat('Z', 'Y'); n = 24; V, F, M = [], [], []
    prof = [(1.0, -0.4, 0), (1.0, 0.28, 0), (0.86, 0.42, 0), (0.55, 0.42, 1), (0.5, 0.1, 1), (0.01, 0.1, 1)]
    for rr, z, hx in prof:
        for i in range(n):
            a = i / n * TAU; k = 1 / math.cos((a % (TAU / 6)) - TAU / 12) if hx else 1
            V.append(q @ Vector((math.cos(a) * rr * r * k * (0.9 if hx else 1), math.sin(a) * rr * r * k * (0.9 if hx else 1), z * r)) + Vector(pos))
    for k in range(len(prof) - 1):
        for i in range(n): F.append((k * n + i, k * n + (i + 1) % n, (k + 1) * n + (i + 1) % n, (k + 1) * n + i)); M.append(SEAM if k >= 3 else mat)
    ob = new_obj(name, V, F, M, slots, parent); ob.data.set_sharp_from_angle(angle=math.radians(35)); return ob


rivet = bolt                    # the same thing, for places where `bolt` is an option


def loft_point(src, a, t, lift=0.0):
    """A point (and normal) on a recorded loft: `a` along, `t` angle. Blender-handed."""
    R = np.array([list(r) + [0] * (5 - len(r)) for r in src['rings']], float); e = 2 / src['sq']; f = [PchipInterpolator(R[:, 0], R[:, k]) for k in range(1, 5)]
    def P(a, t): rf, rs, of, os = [float(g(a)) for g in f]; c, s = math.cos(t), math.sin(t); return np.array([of + rf * np.sign(c) * abs(c) ** e, -(os + rs * np.sign(s) * abs(s) ** e), a])
    p = P(a, t); n = np.cross(P(a, t + 0.02) - P(a, t - 0.02), P(a + 0.05, t) - P(a - 0.05, t)); n /= np.linalg.norm(n) + 1e-9
    if n @ (p - np.array([0, 0, a])) < 0: n = -n
    return p + n * lift, n


# ------------------------------------------------------------------ hands
def build_hand(tag, side, slots, parent, shell=SHELL2):
    """A palm and five jointed fingers. side: +1 when the thumb points to +y in the hand frame. Returns finger bones to pose."""
    E = lambda n, p: (lambda o: (bpy.context.scene.collection.objects.link(o), setattr(o, 'parent', p), o)[2])(bpy.data.objects.new(f'{tag}_{n}', None))
    film_loft(f'{tag}_wrist', simple([[-0.8, 0.85, 0.85], [0.5, 0.8, 0.95]], FRAME), slots, parent, nu=40)
    film_loft(f'{tag}_palm', simple([[0.2, 0.6, 1.0], [1.0, 0.72, 1.45], [2.4, 0.66, 1.55], [3.1, 0.52, 1.45]], FRAME, sq=3), slots, parent, nu=64)
    film_loft(f'{tag}_back', simple([[0.35, 0.42, 0.85, 0.42], [1.1, 0.55, 1.3, 0.42], [2.5, 0.46, 1.38, 0.42]], shell, sq=3.2), slots, parent, nu=64, end_lip=0.12)
    bones = []
    spec = [(1.12, 3.0, (1.35, 0.95, 0.8), 0.35), (0.38, 3.2, (1.5, 1.05, 0.85), 0.36), (-0.36, 3.1, (1.4, 1.0, 0.82), 0.35), (-1.06, 2.85, (1.1, 0.8, 0.7), 0.31)]
    for k, (y, x, seg, r) in enumerate(spec):
        p = parent; chain = []; at = (x, y * side, 0.05)
        for j, l in enumerate(seg):
            b = E(f'f{k}{j}', p); b.location = at; b.rotation_mode = 'XYZ'; rr = r * (1 - 0.1 * j)
            film_loft(f'{tag}_j{k}{j}', simple([[-rr * 1.05, rr, rr], [rr * 1.05, rr, rr]], METAL, 'z'), slots, b, nu=28, dv=0.3).rotation_euler = (math.pi / 2, 0, 0)
            for q in (1, -1): bolt(f'{tag}_jb{k}{j}{q}', (0, q * rr * 1.18, 0), (0, q, 0), rr * 0.62, slots, b)
            film_loft(f'{tag}_b{k}{j}', simple([[0.1, rr * 0.62, rr * 0.62], [l, rr * 0.6, rr * 0.6]], FRAME), slots, b, nu=20, dv=0.4)
            film_loft(f'{tag}_s{k}{j}', simple([[rr * 0.75, rr * 0.95, rr * 0.98, 0.04], [l * 0.5, rr * 1.08, rr * 1.1, 0.05], [l - rr * 0.65 if j < 2 else l + 0.05, rr * 0.9, rr * 0.95, 0.02]], shell if j < 2 else FRAME, sq=2.6), slots, b, nu=36, dv=0.2, dome=(False, j == 2), end_lip=0.08)
            chain.append(b); p = b; at = (l, 0, 0)
        bones.append(chain)
    t0 = E('t0', parent); t0.location = (0.95, 1.2 * side, -0.15); t0.rotation_mode = 'XYZ'; chain = []; p = t0
    for j, l in enumerate((1.25, 1.0)):
        b = E(f't{j + 1}', p); b.location = (0, 0, 0) if j == 0 else (1.25, 0, 0); b.rotation_mode = 'XYZ'; rr = 0.42 - 0.05 * j
        film_loft(f'{tag}_tj{j}', simple([[-rr, rr, rr], [rr, rr, rr]], METAL, 'z'), slots, b, nu=28, dv=0.3).rotation_euler = (math.pi / 2, 0, 0)
        for q in (1, -1): bolt(f'{tag}_tb{j}{q}', (0, q * rr * 1.12, 0), (0, q, 0), rr * 0.62, slots, b)
        film_loft(f'{tag}_ts{j}', simple([[rr * 0.7, rr * 0.9, rr], [l * 0.55, rr * 1.05, rr * 1.12], [l - (rr * 0.6 if j == 0 else -0.05), rr * 0.85, rr * 0.92]], shell if j == 0 else FRAME, sq=2.6), slots, b, nu=36, dv=0.2, dome=(False, j == 1), end_lip=0.08)
        chain.append(b); p = b
    return {'fingers': bones, 'thumb0': t0, 'thumb': chain, 'side': side}


def pose_hand(h, curl, thumb=0.35, spread=0.05):
    """curl: one number or four, 0 straight .. 1 fist."""
    cs = [curl] * 4 if isinstance(curl, (int, float)) else curl; s = h['side']
    for k, ch in enumerate(h['fingers']):
        for j, b in enumerate(ch): b.rotation_euler = (0, cs[k] * (1.25, 1.6, 1.1)[j], (1.5 - k) * spread * s if j == 0 else 0)
    h['thumb0'].rotation_euler = (0.9 * s, 0.35 + 0.5 * thumb, (0.75 - 0.45 * thumb) * s)
    for j, b in enumerate(h['thumb']): b.rotation_euler = (0, 0, -(0.2 + 0.75 * thumb) * s * (0.5 if j == 0 else 1))


# ------------------------------------------------------------------ the game's facets, as metal
def facets(name, src, slots, parent, **kw):
    """One part of the game model. Its planes stay flat; only the edges are rounded, and colors are split by a dark groove."""
    bm = bmesh.new(); vs = [bm.verts.new((x, -y, z)) for x, y, z in src['v']]
    for f, m in zip(src['f'], src['mats']):
        try: bm.faces.new([vs[i] for i in reversed(f)]).material_index = m
        except ValueError: pass
    return finish(name, bm, slots, parent, **kw)


def finish(name, bm, slots, parent, groove=0.085, deep=0.13, bevel=0.1, seg=2, angle=9):
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); bm.normal_update()
    mats = sorted({f.material_index for f in bm.faces}); size = min((max(v.co[k] for v in bm.verts) - min(v.co[k] for v in bm.verts)) for k in range(3))
    if len(mats) > 1 and groove:
        push = {v: v.normal.copy() for v in bm.verts if len({f.material_index for f in v.link_faces}) > 1}
        for m in mats:
            r = bmesh.ops.inset_region(bm, faces=[f for f in bm.faces if f.material_index == m], thickness=min(groove, size * 0.07), use_even_offset=True, use_boundary=False)
            for f in r['faces']: f.material_index = SEAM
        for v, n in push.items():
            if v.is_valid: v.co -= n * min(deep, size * 0.1)
        bm.normal_update()
    lay = bm.faces.layers.float.new('wear')
    for lo, hi, w in ((48, 999, 1.0), (angle, 48, 0.0)):        # hard corners lose their paint; the soft edges between planes only catch the light
        es = [e for e in bm.edges if len(e.link_faces) == 2 and lo < math.degrees(e.calc_face_angle(0)) <= hi and not all(f.material_index == SEAM for f in e.link_faces) and not any(f[lay] for f in e.link_faces)]
        if bevel and es:
            for f in bmesh.ops.bevel(bm, geom=es, offset=min(bevel, size * 0.09) * (1 if w else 0.7), offset_type='OFFSET', segments=seg, profile=0.5, affect='EDGES', clamp_overlap=True, material=-1)['faces']: f[lay] = w
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    for m in slots: me.materials.append(m)
    me.polygons.foreach_set('use_smooth', np.ones(len(me.polygons), bool)); project_uv(me)
    ob = bpy.data.objects.new(name, me); bpy.context.scene.collection.objects.link(ob); ob.parent = parent
    w = ob.modifiers.new('wn', 'WEIGHTED_NORMAL'); w.mode = 'FACE_AREA'; w.weight = 100
    return ob


def project_uv(me):
    co = np.empty(len(me.vertices) * 3); me.vertices.foreach_get('co', co); co = co.reshape(-1, 3); li = np.empty(len(me.loops), np.int32); me.loops.foreach_get('vertex_index', li)
    nr = np.empty(len(me.polygons) * 3); me.polygons.foreach_get('normal', nr); lt = np.empty(len(me.polygons), np.int32); me.polygons.foreach_get('loop_total', lt)
    ax = np.repeat(np.abs(nr.reshape(-1, 3)).argmax(1), lt); c = co[li]; uv = np.stack([np.where(ax == 0, c[:, 1], c[:, 0]), np.where(ax == 2, c[:, 1], c[:, 2])], 1); me.uv_layers.new(name='UVMap').data.foreach_set('uv', uv.astype(np.float32).ravel())


def surface(src):
    """The smooth surface through a part's rings: f(along, angle) -> points, Blender-handed, angle 0 in front (or outside), + to his left."""
    R = np.array([list(r) + [0] * (5 - len(r)) for r in src['rings']], float); e = 2 / max(src['sq'], 2.35); f = [PchipInterpolator(R[:, 0], R[:, k], extrapolate=True) for k in range(1, 5)]
    def P(a, t):
        rf, rs, of, os_ = [g(a) for g in f]; c, s = np.cos(t), np.sin(t); F = of + rf * np.sign(c) * np.abs(c) ** e; D = -os_ + rs * np.sign(s) * np.abs(s) ** e; return np.stack([F, D, a], -1) if src['ax'] == 'z' else np.stack([a, D, F], -1)
    return P


def plate(name, src, a, t, mat, S, parent, lift=0.2, thick=0.26, corner=0.16, flare=0.0, bevel=0.085, point=0.0, res=(22, 30)):
    """One curved armor plate floating over a part: a = (from, to) along it, t = (from, to) around it. point pulls the middle of the far edge out into a V."""
    P = surface(src); na, nt = res; p, q = np.meshgrid(np.linspace(-1, 1, na), np.linspace(-1, 1, nt), indexing='ij'); p2 = p * (1 - corner * np.abs(q) ** 7); q2 = q * (1 - corner * np.abs(p) ** 7)
    A = (a[0] + a[1]) / 2 + p2 * (a[1] - a[0]) / 2 + point * (1 - np.abs(q)) * np.clip(p, 0, 1); T = (t[0] + t[1]) / 2 + q2 * (t[1] - t[0]) / 2; h = 0.02; X = P(A, T); N = np.cross(P(A, T + h) - P(A, T - h), P(A + h, T) - P(A - h, T)); N /= np.linalg.norm(N, axis=-1, keepdims=True) + 1e-9
    c = P(A, np.full_like(T, 0.0)) * 0 + (np.stack([A * 0, A * 0, A], -1) if src['ax'] == 'z' else np.stack([A, A * 0, A * 0], -1)); N *= np.where(((X - c) * N).sum(-1, keepdims=True) < 0, -1, 1); X = X + N * (lift + flare * (p + 1) / 2)[..., None]
    i, j = np.meshgrid(np.arange(na - 1), np.arange(nt - 1), indexing='ij'); F = np.stack([i * nt + j, i * nt + j + 1, (i + 1) * nt + j + 1, (i + 1) * nt + j], -1).reshape(-1, 4); k = F[len(F) // 2]; V = X.reshape(-1, 3)
    if np.cross(V[k[1]] - V[k[0]], V[k[2]] - V[k[0]]) @ N.reshape(-1, 3)[k[0]] < 0: F = F[:, ::-1]
    wear = np.clip((np.maximum(np.abs(p), np.abs(q)) - 0.90) / 0.10, 0, 1); ob = new_obj(name, V, F.copy(), np.full(len(F), mat), S, parent, wear=wear.ravel()); m = ob.modifiers.new('t', 'SOLIDIFY'); m.thickness = thick; m.offset = -1; m.use_rim = True; m = ob.modifiers.new('b', 'BEVEL'); m.width = bevel; m.segments = 3; m.limit_method = 'ANGLE'; m.angle_limit = math.radians(50); m.harden_normals = True; return ob


def drum(name, r, w, S, parent, loc=(0, 0, 0)):
    """A bearing across a joint: two dark flanges, a bright race between them, a hub cap and screws on each side."""
    o = film_loft(name, simple([[-w, r * 0.8, r * 0.8], [-w * 0.8, r, r], [-w * 0.42, r, r], [-w * 0.36, r * 0.84, r * 0.84], [w * 0.36, r * 0.84, r * 0.84], [w * 0.42, r, r], [w * 0.8, r, r], [w, r * 0.8, r * 0.8]], FRAME, 'z'), S, parent, nu=56, dv=0.3, grooves=False); o.data.polygons.foreach_set('material_index', np.array([METAL if abs(p.center.z) < w * 0.37 else FRAME for p in o.data.polygons], np.int32)); o.rotation_euler = (math.pi / 2, 0, 0); o.location = loc; x, y, z = loc
    for q in (1, -1):
        bolt(f'{name}h{q}', (x, y + q * (w + 0.05), z), (0, q, 0), r * 0.42, S, parent)
        for i in range(5): a = i / 5 * TAU + 0.3; bolt(f'{name}s{q}{i}', (x + math.cos(a) * r * 0.66, y + q * (w - 0.02), z + math.sin(a) * r * 0.66), (0, q, 0), r * 0.09, S, parent)


def piston(name, a, b, r, S, parent):
    a, b = Vector(a), Vector(b); m = a.lerp(b, 0.55); tube(name + 'c', [a, m], r, S[FRAME], parent, 2); tube(name + 'r', [m, b], r * 0.52, S[METAL], parent, 2); tube(name + 'k', [a.lerp(b, 0.51), m], r * 1.18, S[METAL], parent, 2)


def hood(name, S, parent):
    """Drifter's hood: heavy woven cloth on the game's own outline, open in front, a rolled hem around the opening, soft folds."""
    rings = [(-3.2, 5.6, 6.9, -1.0), (-1.2, 4.7, 5.9, -1.2), (1.4, 4.6, 5.45, -1.3), (5, 4.9, 5.3, -1.2), (8.4, 4.7, 4.5, -0.9), (11.4, 3.2, 2.7, -1.7), (13.6, 1.7, 1.25, -2.3), (15.2, 0.45, 0.35, -3.1)]; Z = [r[0] for r in rings]; f = [PchipInterpolator(Z, [r[k] for r in rings]) for k in (1, 2, 3)]; na, nt = 54, 90
    half = PchipInterpolator([-3.2, -1.0, 0.4, 2.0, 4.5, 7.4, 9.4, 10.6, 11.2, 15.2], [0.0, 0.0, 0.16, 0.62, 0.86, 0.84, 0.66, 0.34, 0.0, 0.0]); front = PchipInterpolator([-3.2, -1.0, 1.5, 4.5, 8, 10.4, 11.8, 15.2], [0.0, 0.2, 0.75, 1.0, 1.15, 0.9, 0.2, 0.0])
    r = np.random.default_rng(4); V, UV = [], []; ph = r.uniform(0, TAU, 8)
    for i in range(na):
        z = -3.2 + 18.4 * i / (na - 1); rf, rs, of = [float(g(z)) for g in f]; w = float(half(z)) * 1.12; fr = float(front(z))
        for j in range(nt):
            q = j / (nt - 1) * 2 - 1; t = math.copysign(w + (math.pi - w) * (1 - abs(q)), q) if True else 0; t = w + (TAU - 2 * w) * (j / (nt - 1)); c, s_ = math.cos(t), math.sin(t); e = 1 + 0.030 * math.sin(3 * t + z * 0.5 + ph[0]) + 0.022 * math.sin(7 * t - z * 0.9 + ph[1]) * (1.2 - z / 14) + 0.016 * math.sin(13 * t + z * 1.7 + ph[2]) + 0.05 * math.exp(-((z + 1.6) / 1.5) ** 2) * math.sin(9 * t + ph[3])
            ow = math.exp(-((min(t, TAU - t) - w) / 0.45) ** 2); x = of + rf * c * e + fr * ow; y = rs * s_ * e; dz = 0.18 * math.sin(4 * t + ph[4]) * math.exp(-((z + 3) / 2) ** 2); V.append((x, y, z + dz)); UV.append((t * 4.6, z))
    F = [[i * nt + j, i * nt + j + 1, (i + 1) * nt + j + 1, (i + 1) * nt + j] for i in range(na - 1) for j in range(nt - 1)] + [[(na - 1) * nt + j for j in range(nt)]]; o = new_obj(name, V, F, None, [S.hood], parent); me = o.data; li = np.empty(len(me.loops), np.int32); me.loops.foreach_get('vertex_index', li); me.uv_layers[0].data.foreach_set('uv', np.array(UV)[li].astype(np.float32).ravel())
    bm = bmesh.new(); bm.from_mesh(me); bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.02); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); bm.to_mesh(me); bm.free(); m = o.modifiers.new('t', 'SOLIDIFY'); m.thickness = 0.34; m.offset = -1
    rim = [V[i * nt] for i in range(na) if float(half(-3.2 + 18.4 * i / (na - 1))) > 0.03]; other = [V[i * nt + nt - 1] for i in range(na) if float(half(-3.2 + 18.4 * i / (na - 1))) > 0.03]; loop = rim[::3] + other[::-1][::3]; tube(name + 'hem', loop + [loop[0]], 0.26, S.hood, parent, 3); return o


def eye_patch(name, e, s, skin, back, mat, parent):
    """The game's own eye outline, laid on the face glass (skin: the profile of the face)."""
    V, F, uu, vv, nr, na = [], [], [], [], 9, 48; at = surface(skin)
    for j in range(nr + 1):
        for i in range(na):
            a = i / na * TAU; q = j / nr * 1.28; cu, sv = math.cos(a), math.sin(a); u = q * math.copysign(abs(cu) ** 0.6, cu); v = q * math.copysign(abs(sv) ** 0.6, sv)          # up to 1.0 the bright shape, beyond it the soft border
            th = s * (e['a'] + u * e['w']); z = e['z'] + v * e['h'] + u * e['slant'] * 1.1; p = at(z, th); V.append((p[0] - back + 0.07 * math.cos(th), p[1] + 0.07 * math.sin(th), z - e['z'])); uu.append(u); vv.append(v)
    for j in range(nr):
        for i in range(na): F.append((j * na + i, j * na + (i + 1) % na, (j + 1) * na + (i + 1) % na, (j + 1) * na + i))
    ob = new_obj(name, V, F, None, [mat], parent); ob.location = (0, 0, e['z'])
    for nm, k in (('eu', uu), ('ev', vv)): at = ob.data.attributes.new(nm, 'FLOAT', 'POINT'); at.data.foreach_set('value', np.array(k, np.float32))
    return ob


def empty(name, parent=None, loc=(0, 0, 0)):
    o = bpy.data.objects.new(name, None); bpy.context.scene.collection.objects.link(o); o.parent = parent; o.location = loc; return o


def mom_bolt(name, S, r=0.98, parent=None):
    """THE bolt: a fat brass hex head with a slot, on a washer, and its thread. The same in every shot; no other part is brass."""
    e = empty(name, parent); e.rotation_mode = 'QUATERNION'
    def ring(bm, rr, z, n=6): return [bm.verts.new((math.cos(i / n * TAU) * rr, math.sin(i / n * TAU) * rr, z)) for i in range(n)]
    def stack(bm, H):
        for a, b in zip(H, H[1:]):
            for i in range(len(a)): bm.faces.new([a[i], a[(i + 1) % len(a)], b[(i + 1) % len(a)], b[i]])
        bm.faces.new(H[0][::-1]); bm.faces.new(H[-1])
    bm = bmesh.new(); stack(bm, [ring(bm, r * 1.3, z, 24) for z in (0.0, 0.16 * r)]); finish(name + 'w', bm, [S[METAL]] * 11, e, bevel=0.05, angle=30)
    bm = bmesh.new(); stack(bm, [ring(bm, q * r, z * r) for q, z in ((1, 0.16), (1, 0.84), (0.86, 0.98))]); finish(name + 'h', bm, [S[BRASS]] * 11, e, bevel=0.06 * r, seg=3)
    bm = bmesh.new(); stack(bm, [ring(bm, (0.5 if k % 2 else 0.42) * r, -2.4 * r + k * 0.12 * r, 20) for k in range(21)]); finish(name + 't', bm, [S[BRASS]] * 11, e, bevel=0)
    new_obj(name + 's', [(x * 0.62 * r, y * 0.085 * r, 0.992 * r) for x, y in ((-1, -1), (1, -1), (1, 1), (-1, 1))], [(0, 1, 2, 3)], None, [S[SEAM]], e); return e


# ------------------------------------------------------------------ one brother
class Brother:
    BONES = ['pelvis', 'chest', 'head', 'capL', 'capR'] + [b + s for b in ('thigh', 'shin', 'foot', 'upper', 'fore', 'hand') for s in 'LR']
    L1, L2, A1, A2 = L1, L2, A1, A2

    def __init__(self, who, small=False, bolt=None, hole=False, light=5.0, wet=1.0):
        import look
        self.who = who; self.d = d = json.load(open(GAME))[who]; P = d['bones']; self.S = S = look.suit_slots(d['color'], d['accent'], wet, light * 0.30); self.drift = drift = who == 'drifter'; self.small = small; self.bones = {}; self._arm = None
        self.root = empty(who); k = U * (0.52 if small else 1); self.root.scale = (k, k, k); self.b = {}; self.parts = {}; self.mark = look.glow(who + 'mark', look.lin(d['accent']), 2.4)
        for n in self.BONES: self.b[n] = o = empty(f'{who}_{n}', self.root); o.rotation_mode = 'QUATERNION'
        B = self.b; L = lambda bone, i: P[bone][i]['loft']; n = who + '_'; G = lambda q, m, k=1.0: {**q, 'sq': max(q['sq'], 2.35), 'rings': [[r[0], r[1] * k, r[2] * k, *r[3:]] for r in q['rings']], 'mats': [[m if v not in (GLOW, FACE) else v for v in b] for b in q['mats']] if m is not None else q['mats']}
        keep = lambda bone, *o: self.parts.setdefault(bone, []).extend(o)
        # legs and arms: a dark inner shell, painted plates floating over it, bearings and pistons between
        for s, sd in (('L', 1), ('R', -1)):
            th, sh, up, fo = (L(b + s, 1) for b in ('thigh', 'shin', 'upper', 'fore'))
            for b, l in (('thigh', L1), ('shin', L2), ('upper', A1), ('fore', A2)): film_loft(f'{n}{b}{s}rod', simple([[0, 0.72, 0.72], [l, 0.66, 0.66]], METAL), S, B[b + s], nu=28, grooves=False)
            film_loft(f'{n}th{s}', G(th, FRAME, 0.88), S, B['thigh' + s], cuts_v=[(3.6, -4, 4), (6.4, -4, 4)], nu=84); plate(f'{n}thp{s}', th, (1.5, 7.9), (-1.32, 1.32), SHELL, S, B['thigh' + s], 0.05, 0.3, point=0.55); plate(f'{n}tho{s}', th, (2.2, 6.4), (sd * 1.62 - 0.32, sd * 1.62 + 0.32), SHELL2, S, B['thigh' + s], 0.0, 0.22); plate(f'{n}thb{s}', th, (2.0, 6.6), (math.pi - 0.95, math.pi + 0.95), SHELL2, S, B['thigh' + s], 0.02, 0.25)
            g = G(sh, FRAME, 0.88); film_loft(f'{n}sh{s}', g, S, B['shin' + s], nu=84); split = drift
            for i, (a0, a1) in enumerate(((1.0, 4.85), (5.95, 9.0)) if split else ((1.0, 6.3), (6.6, 9.0))): plate(f'{n}shp{s}{i}', sh, (a0, a1), (-1.25, 1.25), SHELL, S, B['shin' + s], 0.05 if i else 0.1, 0.3, flare=-0.04, point=0.0 if split else 0.4 * (1 - i))
            plate(f'{n}shc{s}', sh, (2.0, 4.8), (math.pi - 1.0, math.pi + 1.0), SHELL2, S, B['shin' + s], 0.03, 0.25); drum(f'{n}kn{s}', 1.42, 1.35, S, B['shin' + s]); plate(f'{n}knc{s}', simple([[-1.7, 1.55, 1.5, 0.35], [0, 1.85, 1.6, 0.35], [1.4, 1.75, 1.5, 0.3]], SHELL), (-1.35, 1.1), (-0.92, 0.92), SHELL2, S, B['shin' + s], 0.1, 0.28, corner=0.3)
            for q in (1, -1): piston(f'{n}ach{s}{q}', (4.8, 0.72 * q, -1.55), (9.9, 0.62 * q, -0.75), 0.24, S, B['shin' + s]); piston(f'{n}ham{s}{q}', (5.6, 0.85 * q, -1.6), (10.0, 0.95 * q, -1.35), 0.24, S, B['thigh' + s])
            tube(f'{n}lc{s}', [(6.6, 1.2 * sd, -1.2), (9.4, 1.8 * sd, -1.7), (11.6, 1.35 * sd, -1.5)], 0.13, S[SEAM], B['thigh' + s]); drum(f'{n}hp{s}', 1.5, 1.3, S, B['thigh' + s])
            ft = empty(f'{n}ft{s}', B['foot' + s]); ft.scale = (FOOT_K * 1.02, FOOT_K, 1.0); fl = G(L('foot' + s, 0), None); film_loft(f'{n}foot{s}', fl, S, ft, cuts_v=[(1.5, -2.3, 2.3), (3.7, -2.3, 2.3)], nu=96); plate(f'{n}ftp{s}', fl, (-0.6, 1.35), (-1.1, 1.1), SHELL2, S, ft, 0.12, 0.25); drum(f'{n}an{s}', 0.92, 1.0, S, B['foot' + s])
            film_loft(f'{n}up{s}', G(up, FRAME, 0.9), S, B['upper' + s], nu=64); plate(f'{n}upp{s}', up, (1.9, 6.1), (-1.5, 1.5), L('upper' + s, 1)['mats'][0][0], S, B['upper' + s], 0.05, 0.26, point=0.35); piston(f'{n}bic{s}', (3.4, 0.4, -1.25), (8.0, 0.4, -1.0), 0.23, S, B['upper' + s]); tube(f'{n}ac{s}', [(5.2, -0.9, -1.0), (7.9, -1.5, -1.4), (10.0, -1.1, -1.2)], 0.13, S[SEAM], B['upper' + s])
            keep('fore' + s, film_loft(f'{n}fo{s}', G(fo, FRAME, 0.88), S, B['fore' + s], nu=84), plate(f'{n}fop{s}', fo, (0.9, 4.85) if drift else (0.9, 6.2), (-1.35, 1.35), SHELL, S, B['fore' + s], 0.08, 0.28, flare=0.05), plate(f'{n}foq{s}', fo, (5.95, 7.5) if drift else (6.45, 7.5), (-1.9, 1.9), SHELL2 if not drift else SHELL, S, B['fore' + s], 0.05, 0.25), plate(f'{n}foi{s}', fo, (1.6, 4.9), (math.pi - 0.9, math.pi + 0.9), SHELL2, S, B['fore' + s], 0.03, 0.24)); drum(f'{n}el{s}', 1.12, 1.15, S, B['fore' + s])
            for i, y in enumerate((-0.42, 0.0, 0.42)): self._screw(f'{n}fs{s}{i}', P['fore' + s][1], (1.6, y * 2.2, 6), (0, 0, -1), 0.11, S, B['fore' + s])
        self._torso(P, S, B, drift, small, G, L); self._details(S, B, P); head = P['head']; e = {**d['eyes']}; e['w'] *= 0.66; e['h'] *= 0.60; e['slant'] *= 0.8; g = empty(who + '_hg', B['head']); k = 1.0 if small else HEAD_K; g.scale = (k, k, k); self.eye_mats = [look.eye(f'{who}eye{i}', look.lin(d['accent'] if drift else '#7db0ff'), light) for i in (0, 1)]; back = 0; skull = head[0]['loft']
        if drift:
            back = 1.05; f = {**skull, 'rings': [[r[0], r[1], r[2], (r[3] if len(r) > 3 else 0) - back] for r in skull['rings']]}; film_loft(n + 'face', f, S, g, nu=120, dome=(True, True)); hood(n + 'hood', S, g); plate(n + 'brow', f, (5.75, 7.6), (-0.95, 0.95), CLOTH, S, g, 0.28, 0.3, corner=0.12); plate(n + 'chin', f, (0.9, 1.9), (-0.75, 0.75), FRAME, S, g, 0.1, 0.25)
            for q in (1, -1): plate(f'{n}chk{q}', f, (1.7, 5.4), (q * 1.28 - 0.28, q * 1.28 + 0.28), FRAME, S, g, 0.12, 0.25); rivet(f'{n}bb{q}', (4.05, 2.9 * q, 6.6), (0.8, 0.6 * q, 0.1), 0.2, S, g)
        else:
            film_loft(n + 'skull', G(skull, None), S, g, nu=160, dv=0.16, dome=(True, True), cuts_u=[(2.2, 1.2, 6.4), (-2.2, 1.2, 6.4)], cuts_v=[(6.45, 1.0, 4), (6.45, -4, -1.0)]); plate(n + 'brow', skull, (5.2, 7.5), (-1.18, 1.18), SHELL, S, g, 0.22, 0.34, corner=0.2, flare=-0.12); plate(n + 'crown', skull, (6.9, 8.7), (-0.26, 0.26), SHELL2, S, g, 0.36, 0.25); plate(n + 'chin', skull, (0.5, 1.7), (-0.7, 0.7), SHELL2, S, g, 0.14, 0.26)
            for q in (1, -1):
                plate(f'{n}chk{q}', skull, (0.9, 4.9), (q * 1.3 - 0.3, q * 1.3 + 0.3), SHELL, S, g, 0.14, 0.3); drum(f'{n}eh{q}', 1.05, 0.42, S, g, (-0.9, 4.75 * q, 6.7))
                er = empty(f'{n}er{q}', g, (-1.0, 4.4 * q, 6.4)); er.rotation_euler = (0, 0.62, 0); er.scale = (1.25, 1.0, 1.4)         # tall ears, standing up
                for i, k_ in enumerate((1, 2) if q > 0 else (3, 4)): o = facets(f'{n}ear{q}{i}', {**head[k_], 'v': [[x + 1.0, y + 4.4 * q, z - 6.4] for x, y, z in head[k_]['v']]}, S, er, bevel=0.16 if i == 0 else 0.06, seg=3)
        self.eyes = [eye_patch(f'{who}_eye{s}', e, s, skull, back, self.eye_mats[i], g) for i, s in enumerate((1, -1))]; self.hand = {}
        for s in 'LR': h = empty(f'{who}_hs{s}', B['hand' + s]); h.scale = (0.80 if small else HAND_K,) * 3; self.hand[s] = build_hand(f'{who}_h{s}', 1 if s == 'R' else -1, S, h, SHELL2 if drift else SHELL)
        if not small:
            h = empty(who + '_hilt', B['pelvis']); h.matrix_local = Matrix(((-0.5, 0, 0.86, -1.4), (0, 1, 0, 4.3), (-0.86, 0, -0.5, -1), (0, 0, 0, 1))); [facets(f'{who}_hl{i}', p, S, h) for i, p in enumerate(P['hilt'])]
        if drift and not small: self._mark((4.6, 0, 9.4), (0.93, 0, 0.36), 0.74, 1.3)
        else: self._mark((3.72, 1.7, 9.0) if drift else (3.62, 2.35, 8.55), (0.86, 0.47, 0.16), 0.62, 0)
        self.socket = q = empty(who + '_socket', B['capR' if drift else 'chest']); q.rotation_mode = 'QUATERNION'; at, nr = ((1.0, -0.85, 1.05), (0.62, -0.48, 0.62)) if drift else ((4.05, 0, 6.4), (1, 0, 0)); q.location = at; q.rotation_quaternion = Vector(nr).to_track_quat('Z', 'Y'); self.bolt = None
        if drift: new_obj(who + '_bolthole', [(math.cos(i / 20 * TAU) * 0.55, math.sin(i / 20 * TAU) * 0.55, 0.02) for i in range(20)], [tuple(range(20))], None, [S[SEAM]], q)
        if hole: self.open_chest(True)
        if (bolt is None and drift) or bolt: self.bolt = mom_bolt(who + '_mombolt', S, parent=q)

    def open_chest(self, on=True):
        """Duelist's chest light torn out: a dark socket with a bent rim, ready for the bolt."""
        for o in self.core: o.hide_render = on
        if not hasattr(self, 'wound'):
            self.wound = [film_loft(self.who + '_wd', simple([[-0.3, 1.5, 1.5], [0.12, 1.62, 1.62]], SEAM, 'z'), self.S, self.socket, nu=48), film_loft(self.who + '_wr', simple([[-0.2, 1.75, 1.75], [0.1, 1.95, 1.8]], METAL, 'z'), self.S, self.socket, nu=48)]
            for i, a in enumerate((0.4, 1.9, 3.3, 4.4)): self.wound.append(tube(f'{self.who}_ww{i}', [(math.cos(a) * 1.2, math.sin(a) * 1.2, 0), (math.cos(a) * 1.5, math.sin(a) * 1.5, 0.9), (math.cos(a) * 2.2, math.sin(a) * 2.3 - 0.4, 0.5 + 0.2 * i)], 0.09, self.S[METAL if i % 2 else SEAM], self.socket))
        for o in self.wound: o.hide_render = not on

    def move_bolt(self, parent, location=(0, 0, 0), normal=(0, 0, 1), turn=0.0):
        b = self.bolt; b.parent = parent; b.location = location; b.rotation_quaternion = Vector(normal).to_track_quat('Z', 'Y') @ Matrix.Rotation(turn, 3, 'Z').to_quaternion()

    def show_bolt(self, on=True):
        for o in self.bolt.children: o.hide_render = not on

    def swap_forearm(self, side, objects):
        for o in self.parts['fore' + side]: o.hide_render = 'elbow' not in o.name
        for o in self.b['hand' + side].children_recursive: o.hide_render = True
        for o in objects: o.parent = self.b['fore' + side]

    def _torso(self, P, S, B, drift, small, G, L):
        n = self.who + '_'; hips = L('pelvis', 0); film_loft(n + 'hips', G(hips, FRAME, 0.93), S, B['pelvis'], nu=112); b = B['pelvis']; plate(n + 'hf', hips, (-2.2, 1.1), (-0.62, 0.62), SHELL if drift else SHELL2, S, b, 0.05, 0.3, corner=0.25)
        for q in (1, -1): plate(f'{n}hs{q}', hips, (-1.0, 1.2), (q * 1.25 - 0.52, q * 1.25 + 0.52), SHELL2, S, b, 0.08, 0.28); plate(f'{n}hb{q}', hips, (-1.6, 1.2), (q * 2.5 - 0.55, q * 2.5 + 0.55), SHELL2, S, b, 0.05, 0.28)
        drift or [facets(f'{n}sk{i}', {**p, 'mats': [SHELL2 if v == GLOW else v for v in p['mats']]}, S, b, bevel=0.13, seg=3) for i, p in enumerate(P['pelvis'][1:3])]
        c = B['chest']; waist = [[-0.7 + i * 0.32, *(1.75 + 0.022 * i + (0.28 if i % 2 else 0), 2.25 + 0.04 * i + (0.3 if i % 2 else 0))] for i in range(13)]; film_loft(n + 'waist', simple(waist, SEAM, 'z'), S, c, nu=72, grooves=False, dv=0.12)                  # a ribbed rubber boot around the spine
        ch = L('chest', 3); film_loft(n + 'torso', G(ch, FRAME, 0.93), S, c, nu=140, cuts_v=[(5.2, -4, 4), (8.9, -4, 4)]); T = SHELL
        for q in (1, -1):
            plate(f'{n}pec{q}', ch, (6.95, 10.35), (q * 0.74 - 0.60, q * 0.74 + 0.60) if drift else ((0.10, 1.40) if q > 0 else (-1.40, -0.10)), T, S, c, 0.10, 0.36, corner=0.17, flare=-0.05); plate(f'{n}abd{q}', ch, (3.3, 5.0), (q * 0.42 - 0.34, q * 0.42 + 0.34), SHELL2, S, c, 0.04, 0.26); plate(f'{n}rib{q}', ch, (4.0, 6.6), (q * 1.22 - 0.36, q * 1.22 + 0.36), T, S, c, 0.06, 0.28); plate(f'{n}lat{q}', ch, (7.0, 10.0), (q * 1.85 - 0.34, q * 1.85 + 0.34), SHELL2, S, c, 0.05, 0.28); plate(f'{n}bk{q}', ch, (5.0, 10.2), (q * 2.68 - 0.36, q * 2.68 + 0.36), T, S, c, 0.08, 0.3)
            for i in range(4): x = surface(ch)(np.array(4.35 + i * 0.44), np.array(q * 1.22)); o = new_obj(f'{n}vent{q}{i}', *_slot(x + np.array([0.32, 0.34 * q, 0]) * 0.55, np.array([0.55, 0.83 * q, 0.02]), 0.62, 0.10), None, [S[SEAM]], c)
            piston(f'{n}wp{q}', (1.9, 2.1 * q, -0.9), (2.5, 2.35 * q, 3.9), 0.24, S, c); tube(f'{n}wc{q}', [(1.4, 2.6 * q, -0.8), (2.3, 3.2 * q, 1.4), (1.7, 2.9 * q, 3.6)], 0.17, S[SEAM], c); tube(f'{n}wd{q}', [(2.2, 1.0 * q, -0.8), (3.1, 1.15 * q, 1.3), (2.6, 1.0 * q, 3.4)], 0.13, S[METAL], c)
            piston(f'{n}np{q}', (1.1, 1.9 * q, 10.2), (1.0, 1.05 * q, 13.3), 0.22, S, c); tube(f'{n}nc{q}', [(-1.2, 2.2 * q, 10.3), (-2.0, 1.8 * q, 11.9), (-1.0, 0.9 * q, 13.6)], 0.17, S[SEAM], c); tube(f'{n}nd{q}', [(0.4, 2.4 * q, 10.2), (0.5, 2.1 * q, 11.8), (0.2, 1.2 * q, 13.4)], 0.12, S[METAL], c)
        film_loft(n + 'neck', simple([[9.8 + i * 0.3, *(1.0 + (0.14 if i % 2 else 0),) * 2] for i in range(14)], FRAME, 'z'), S, c, nu=48, grooves=False, dv=0.12); self.core = []
        if not drift:
            plate(n + 'stern', ch, (3.3, 5.0), (-0.09, 0.09), METAL, S, c, 0.02, 0.2); col = L('chest', 6); film_loft(n + 'collar', G({**col, 'rings': [[9.9, 2.7, 3.5, -0.3], [11.4, 3.0, 3.8, -0.6], [12.6, 3.2, 3.9, -1.0]], 'mats': [col['mats'][0]] * 2}, SHELL2), S, c, nu=112)
            r = [[3.1, 1.75, 1.75, 6.4], [4.15, 1.68, 1.68, 6.4]]; film_loft(n + 'corer', {'kind': 'loft', 'ax': 'x', 'sq': 2, 'rings': r, 'mats': [[FRAME] * 90]}, S, c, nu=72)
            o = bolt(n + 'core', (4.12, 0, 6.4), (1, 0, 0), 0.95, S, c); self.core = [o]                      # a dull steel hex hub, no light in his chest
            for i in range(6): a = i / 6 * TAU; bolt(f'{n}cr{i}', (4.2, math.sin(a) * 1.42, 6.4 + math.cos(a) * 1.42), (1, 0, 0), 0.13, S, c)
        if not small: self._wrap(n, S, c, drift)
        # shoulders
        for s, sd in (('L', 1), ('R', -1)):
            cap, q = L('cap' + s, 0), B['cap' + s]
            if drift:
                film_loft(f'{n}cp{s}', simple([[-1.5, 0.9, 0.9], [-0.9, 1.6, 1.6], [0.2, 1.85, 1.85], [1.1, 1.45, 1.45], [1.62, 0.7, 0.7]], FRAME, 'z', 2), S, q, nu=80, dome=(False, True), cuts_v=[(-0.35, -4, 4)]); film_loft(f'{n}cr{s}', simple([[-0.55, 1.95, 1.95], [-0.15, 1.98, 1.98]], METAL, 'z'), S, q, nu=80)
            else:
                big = s == 'L'; film_loft(f'{n}cp{s}', G(cap, FRAME if big else SHELL, 0.97), S, q, nu=112, dome=(False, True), cuts_v=[(-1.3, -4, 4)] if big else []); a = (-0.9, 1.6) if big else (-0.7, 1.35); plate(f'{n}cq{s}', cap, a, (sd * 1.571 - 1.25, sd * 1.571 + 1.25), SHELL, S, q, 0.22, 0.34, corner=0.22); plate(f'{n}cu{s}', cap, (-3.1, -1.1) if big else (-1.45, -0.55), (sd * 1.571 - 1.05, sd * 1.571 + 1.05), SHELL2, S, q, 0.12, 0.28); film_loft(f'{n}cj{s}', simple([[-1.6, 0.9, 0.9], [-0.7, 1.6, 1.6], [0.6, 1.6, 1.6], [1.3, 0.8, 0.8]], METAL, 'z'), S, q, nu=56, grooves=False)
                for t in (-0.75, 0.0, 0.75): p, nr = loft_point(cap, 1.15 if big else 0.8, -sd * 1.571 + t, 0.24); bolt(f'{n}cs{s}{t}', p, nr, 0.17, S, q)

    def _wrap(self, n, S, c, drift):
        """The collar of the poncho, or Duelist's scarf wound around his neck: soft cloth rolls with folds."""
        z0, rf, rs, rolls = (10.0, 3.2, 4.3, 2) if drift else (10.6, 3.35, 3.95, 3); r = np.random.default_rng(6 + drift)
        for k in range(rolls):
            nu, nv = 96, 16; V, UV, F = [], [], []; ph = r.uniform(0, TAU, 6); h = 0.95 if not drift else 1.1
            for i in range(nu):
                t = i / nu * TAU; g = 0.18 * math.sin(3 * t + ph[0]) + 0.10 * math.sin(7 * t + ph[1]); fr = max(math.cos(t), 0) ** 3
                for j in range(nv): a = j / nv * TAU; w = 1 + 0.12 * math.sin(5 * t + 2 * a + ph[2]) + 0.08 * math.sin(11 * t - 3 * a + ph[3]); R = 0.62 * w; V.append(((rf - 0.16 * k + math.cos(a) * R) * math.cos(t) - 0.2 + 0.25 * fr, (rs - 0.2 * k + math.cos(a) * R) * math.sin(t), z0 + k * h * 0.72 + g - 0.75 * fr + math.sin(a) * h * 0.72 * w)); UV.append((t * 5, a * 0.9))
            for i in range(nu):
                for j in range(nv): F.append((i * nv + j, ((i + 1) % nu) * nv + j, ((i + 1) % nu) * nv + (j + 1) % nv, i * nv + (j + 1) % nv))
            new_obj(f'{n}wrap{k}', V, F, None, [S.hood], c)

    def _details(self, S, B, P): pass

    def _screw(self, name, src, o, d, r, S, parent):
        from mathutils.bvhtree import BVHTree
        p, n, *_ = BVHTree.FromPolygons([(x, -y, z) for x, y, z in src['v']], src['f']).ray_cast(Vector(o), Vector(d))
        if p: bolt(name, p, n if n.dot(Vector(d)) < 0 else -n, r, S, parent)

    def _mark(self, at, nrm, k, disc):
        """Mom's mark: a half circle over three short lines."""
        n = Vector(nrm).normalized(); e = empty(self.who + '_markb', self.b['chest']); up = Vector((0, 0, 1)); y = (up - n * up.dot(n)).normalized(); x = y.cross(n); e.matrix_local = Matrix(((x.x, y.x, n.x, at[0]), (x.y, y.y, n.y, at[1]), (x.z, y.z, n.z, at[2]), (0, 0, 0, 1)))
        if disc: film_loft(self.who + '_clasp', simple([[-0.5, disc * 0.9, disc * 0.9], [0.0, disc, disc], [0.22, disc * 0.94, disc * 0.94]], METAL, 'z'), self.S, e, nu=64, end_lip=0.1); film_loft(self.who + '_claspi', simple([[0.0, disc * 0.8, disc * 0.8], [0.26, disc * 0.8, disc * 0.8]], FRAME, 'z'), self.S, e, nu=64, end_lip=0.05)
        z = 0.34 if disc else 0.06; w = 0.15 * k / 0.7; tube(self.who + '_mk', [(math.cos(i / 12 * math.pi) * k, 0.12 * k + math.sin(i / 12 * math.pi) * k, z) for i in range(13)], w, self.mark, e, 4)
        for x in (-0.72, 0, 0.72): tube(f'{self.who}_mk{x}', [(x * k, -0.28 * k, z), (x * k, -1.1 * k, z)], w, self.mark, e, 2)

    # -------------------------------------------------------------- posing
    def set(self, bones):
        if self._arm is not None: bones = {**bones, **{n: self._arm[0] @ m for n, m in self._arm[1].items()}}
        for n, m in bones.items():
            o = self.b[n]; l, r, _ = m.decompose(); o.location = l
            if o.rotation_quaternion.dot(r) < 0: r.negate()
            o.rotation_quaternion = r; self.bones[n] = m

    def arm_off(self, M=None):
        """The right arm as one stiff piece, shoulder at M. The first call remembers how it was bent."""
        if M is None: self._arm = None; return
        if self._arm is None: i = self.bones['capR'].inverted(); self._arm = [M, {n: i @ self.bones[n] for n in ('capR', 'upperR', 'foreR', 'handR')}]
        self._arm[0] = M; self.set({})

    def eye(self, open=1.0, bright=1.0, which=None):
        for i in (0, 1) if which is None else (which,):
            self.eyes[i].scale = (1, 1, max(open, 0.05)); self.eye_mats[i].node_tree.nodes['bright'].outputs[0].default_value = bright

    def eye_power(self, x): self.eye(1.0, x)

    def game_pose(self, view):
        """Stand exactly as the game drew him (the floor point under him is the origin, y away from the viewer)."""
        B = {}
        for n in self.BONES: q = self.d['poses'][view][n]; m, o = q['m'], q['o']; B[n] = Matrix(((m[0], -m[1], m[2], o[0]), (-m[3], m[4], -m[5], -o[1]), (m[6], -m[7], m[8], o[2]), (0, 0, 0, 1)))
        self.set(B); return B

    def key(self, frame):
        for o in self.b.values(): o.keyframe_insert('location', frame=frame); o.keyframe_insert('rotation_quaternion', frame=frame)
        self.root.keyframe_insert('location', frame=frame); self.root.keyframe_insert('rotation_euler', frame=frame)
        for e, m in zip(self.eyes, self.eye_mats): e.keyframe_insert('scale', frame=frame); m.node_tree.nodes['bright'].outputs[0].keyframe_insert('default_value', frame=frame)
        if self.bolt: self.bolt.keyframe_insert('location', frame=frame); self.bolt.keyframe_insert('rotation_quaternion', frame=frame)
        for h in self.hand.values():
            for b in [q for c in h['fingers'] for q in c] + [h['thumb0']] + h['thumb']: b.keyframe_insert('rotation_euler', frame=frame)


def hold_point(br, side='R'):
    bpy.context.view_layer.update(); return br.b['hand' + side].matrix_world @ Matrix.Translation((3.4, 0.5 if side == 'R' else -0.5, 1.4))


def _slot(p, n, w, h):
    """A cooling slot: a flat rounded opening at p facing n."""
    n = np.array(n, float); n /= np.linalg.norm(n); r = np.cross([0, 0, 1.0], n); r /= np.linalg.norm(r); u = np.cross(n, r); V = [np.array(p)]; k = 20
    for i in range(k): c, s = math.cos(i / k * TAU), math.sin(i / k * TAU); V.append(np.array(p) + r * (math.copysign(abs(c) ** 0.35, c) * w) + u * (math.copysign(abs(s) ** 0.35, s) * h))
    return V, [(0, 1 + i, 1 + (i + 1) % k) for i in range(k)]


def sword(parent, name='blade'):
    """Duelist's sword, along +z from the grip, cutting edge toward +x. Slim, single-edged, a gentle sweep: a dark flat with a groove, a polished bevel, and a hair-thin lit line where the two meet. The guard is a heavy hex nut, the pommel a bolt head."""
    import look; o = empty(name, parent); o.rotation_mode = 'QUATERNION'; dark = look.metal(name + 'flat', (0.20, 0.21, 0.235, 1), 0.34, 1.0, 0.55); edge = look.metal(name + 'edge', (0.80, 0.83, 0.88, 1), 0.13, 1.0, 0.10); lit = look.glow(name + 'line', look.lin('#b4ccff'), 3.2); iron = look.metal(name + 'iron', (0.13, 0.13, 0.14, 1), 0.42, 1.0, 0.7); wrap = look.plain(name + 'wrap', (0.028, 0.026, 0.030, 1), 0.75)
    V, F, M = [], [], []; zs = [2.6, 3.4, 4.6] + [4.6 + i * 1.55 for i in range(1, 13)] + [24.4, 25.5, 26.5, 27.4, 28.2, 28.8, 29.2]; k = 14
    for z in zs:
        q = min(max((z - 23.2) / 6.0, 0), 1); a = 1.42 - 0.34 * min(z / 23.2, 1) + 0.10 * math.exp(-((z - 2.6) / 1.4) ** 2); e = a - (1.96 * a) * q ** 1.9; h = 0.27 * (1 - 0.70 * q); c = -0.0030 * (z - 2.6) ** 2; b = -a; w = e - b
        half = [(0.0, 0.62), (0.10, 1.0), (0.28, 1.0), (0.335, 0.62), (0.40, 1.0), (0.585, 0.95), (0.625, 0.90)]                                            # spine, flat, groove, flat, lit line, bevel
        V += [(c + b + w * u, h * t, z) for u, t in half] + [(c + e, 0, z)] + [(c + b + w * u, -h * t, z) for u, t in half[:0:-1]]
    k = 14; mt = [0, 0, 0, 0, 0, 2, 1, 1, 2, 0, 0, 0, 0, 0]; n = len(zs)
    for i in range(n - 1):
        for j in range(k): F.append((i * k + j, i * k + (j + 1) % k, (i + 1) * k + (j + 1) % k, (i + 1) * k + j)); M.append(mt[j] if zs[i] > 3.0 or mt[j] != 2 else 0)
    F += [tuple(range(k))[::-1], tuple((n - 1) * k + j for j in range(k))]; M += [0, 1]; new_obj(name + 'b', V, F, M, [dark, edge, lit], o, smooth=False)
    def turned(nm, prof, m, sides=6, turn=0.0):
        V = [(math.cos(i / sides * TAU + turn) * r * sx, math.sin(i / sides * TAU + turn) * r * sy, z) for z, r, sx, sy in prof for i in range(sides)]; F = [(j * sides + i, j * sides + (i + 1) % sides, (j + 1) * sides + (i + 1) % sides, (j + 1) * sides + i) for j in range(len(prof) - 1) for i in range(sides)] + [tuple(range(sides))[::-1], tuple((len(prof) - 1) * sides + i for i in range(sides))]
        ob = new_obj(name + nm, V, F, None, [m], o, smooth=False); b = ob.modifiers.new('b', 'BEVEL'); b.width = 0.07; b.segments = 2; return ob
    turned('nut', [(1.15, 1.72, 1.12, 0.86), (1.35, 1.95, 1.12, 0.86), (2.35, 1.95, 1.12, 0.86), (2.60, 1.62, 1.12, 0.86)], iron); turned('collar', [(2.5, 1.05, 1.2, 0.62), (3.25, 0.95, 1.2, 0.5)], edge, 12)
    turned('grip', [(z, 0.60 + 0.07 * (i % 2), 1, 0.85) for i, z in enumerate(np.linspace(-4.6, 1.2, 25))], wrap, 14); turned('pommel', [(-5.7, 0.80, 1, 1), (-5.5, 0.95, 1, 1), (-4.8, 0.95, 1, 1), (-4.6, 0.72, 1, 1)], iron); return o


# ------------------------------------------------------------------ skeleton
def frame_from(X, Zhint, o):
    X = X.normalized(); Y = Zhint.cross(X); Y = Y.normalized() if Y.length > 1e-5 else Vector((0, 1, 0)); Z = X.cross(Y)
    return Matrix(((X.x, Y.x, Z.x, o.x), (X.y, Y.y, Z.y, o.y), (X.z, Y.z, Z.z, o.z), (0, 0, 0, 1)))


def ik(A, T, l1, l2, pole):
    d = T - A; L = max(d.length, 1e-3); u = d / L; D = min(max(L, abs(l1 - l2) + 0.6), (l1 + l2) * 0.9985)
    a = (l1 * l1 - l2 * l2 + D * D) / (2 * D); h = math.sqrt(max(0, l1 * l1 - a * a)); q = (pole - u * pole.dot(u)).normalized()
    return A + u * a + q * h, A + u * D, q


def eul(yaw=0, pitch=0, roll=0):
    """yaw about up (left +), pitch about left (nose down +), roll about forward (left side up +)."""
    return (Matrix.Rotation(yaw, 4, 'Z') @ Matrix.Rotation(pitch, 4, 'Y') @ Matrix.Rotation(roll, 4, 'X'))


def sm(k): k = min(max(k, 0), 1); return k * k * (3 - 2 * k)


STEP, CYCLE, DUTY = 16.6, 1.2, 0.61               # one step in robot units, seconds for two steps


def foot_path(ph):
    """Foot relative to the body for a cycle phase (0 = heel strike): x, z and pitch of the ankle, with a real heel-to-toe roll."""
    ph %= 1; x0 = STEP * DUTY - 0.6; H = 3.0; heel, ball = -2.3, 3.2
    if ph < DUTY:
        x = x0 - 2 * STEP * ph; pit = -0.36 * (1 - sm(ph / 0.11)); r = sm((ph - 0.36) / (DUTY - 0.36)); pit += 0.72 * r ** 1.6; lift = 0
    else:
        k = (ph - DUTY) / (1 - DUTY); a, b = x0 - 2 * STEP * DUTY, x0; v = -2 * STEP * (1 - DUTY)
        h00, h10, h01, h11 = 2 * k ** 3 - 3 * k * k + 1, k ** 3 - 2 * k * k + k, -2 * k ** 3 + 3 * k * k, k ** 3 - k * k
        x = h00 * a + h10 * v + h01 * b + h11 * v * 0.7; pit = 0.72 * (1 - sm(k / 0.55)) - 0.36 * sm((k - 0.45) / 0.55); lift = 2.1 * math.sin(math.pi * k) ** 1.3 * (1 - 0.35 * k)
    piv = Vector((ball, 0, -H)) if pit > 0 else Vector((heel, 0, -H)); off = piv - Matrix.Rotation(pit, 3, 'Y') @ piv
    return x + off.x, H + off.z + lift, pit


def walk(t, phase=0.0, lean=0.09, look=(0.0, 0.0), roll_head=0.0, arm=1.0, stoop=0.0, spread=2.5, breathe=0.0, elbow=0.42):
    """All bones of a heavy, unhurried walk at time t. The body moves forward by STEP*2/CYCLE per second (the caller moves the root)."""
    ph = (t / CYCLE + phase) % 1; w = TAU * ph; B = {}; V = Vector
    # weight: lowest just after each heel strike, highest over a straight leg; hips slide over the standing foot
    bob = -0.55 * math.cos(2 * w - 0.75) ; sway = 0.95 * math.sin(w + 0.12); hipyaw = 0.13 * math.cos(w); hiproll = 0.05 * math.sin(w - 0.25)
    z = 22.45 + bob * 0.9 - stoop
    pel = Matrix.Translation(V((0, sway, z))) @ eul(-hipyaw, lean * 0.5, hiproll); B['pelvis'] = pel          # phase 0 = left heel strike
    ch = pel @ Matrix.Translation(V((0, 0, 1.6))) @ eul(hipyaw * 2.3, lean * 0.7 + 0.018 * math.cos(2 * w - 1.6), -hiproll * 1.7 + 0.02 * math.sin(w)); B['chest'] = ch
    c3 = ch.to_3x3(); neck = ch @ V((0.1, 0, 12.3)); inv = eul(look[0], look[1] + 0.02 * math.cos(2 * w - 2.0), roll_head + 0.015 * math.sin(w - 0.6)); B['head'] = Matrix.Translation(neck) @ inv
    for s, sd, off in (('L', 1, 0.0), ('R', -1, 0.5)):
        x, fz, pit = foot_path(ph + off); hip = pel @ V((0, sd * 2.5, -1)); ank = V((x, sd * spread * 0.72, fz)); toe = sd * 0.09
        kn, an, q = ik(hip, ank, L1, L2, pel.to_3x3() @ V((1, sd * 0.1, 0.2))); B['thigh' + s] = frame_from(kn - hip, q, hip); B['shin' + s] = frame_from(an - kn, q, kn)
        B['foot' + s] = Matrix.Translation(an) @ eul(toe, pit)
        # arms swing against the legs, the forearm a beat later
        sw = -math.cos(w + off * TAU) * 0.40 * arm + 0.05; el = elbow + 0.22 * arm * max(0, -math.cos(w + off * TAU - 0.5)) + 0.04 * math.sin(w); ab = 0.20
        sh = ch @ V((0, sd * 5.9, 9.1)); a = sw - lean * 0.6
        # direction of the upper arm in chest space: down, swung about y, pushed out by ab
        ud = c3 @ V((math.sin(a) * math.cos(ab), sd * math.sin(ab), -math.cos(a) * math.cos(ab))); eb = sh + ud * A1
        fd = c3 @ V((math.sin(a + el), sd * (math.sin(ab) - 0.16), -math.cos(a + el))).normalized(); ha = eb + fd * A2
        out = c3 @ V((0.12, sd, 0.12)); B['upper' + s] = frame_from(ud, out, sh); B['fore' + s] = frame_from(fd, out, eb)
        B['hand' + s] = frame_from(fd + c3 @ V((-0.06, 0, -0.05)), out + c3 @ V((0.25, 0, 0)), ha)
        up = (sh - ((ch @ V((0, 0, 7))) * 0.62 + eb * 0.38)).normalized(); fx = c3 @ V((1, 0, 0)); Y = up.cross(fx).normalized(); X = Y.cross(up); o = ch @ V((0, sd * 6.1, 9.3))
        B['cap' + s] = Matrix(((X.x, Y.x, up.x, o.x), (X.y, Y.y, up.y, o.y), (X.z, Y.z, up.z, o.z), (0, 0, 0, 1)))
    return B


def pose(at=(0, 0, 22.2), turn=0.0, lean=0.05, twist=0.0, side=0.0, look=(0, 0), tilt=0.0, feet=((0.8, 3.6, 0, 0.25), (-1.2, -3.6, 0, -0.35)), hands=((2.0, 7.4, 9.5), (2.0, -7.4, 9.5)), palms=(None, None), elbows=(0.0, 0.0)):
    """Any body pose, in robot units in his own space (x forward, y left, z up). Feet and hands are reached with IK.

    at     pelvis centre: 22.2 stands, 13 is a deep crouch; to kneel use at=(0, 0, 11.5) and a back foot like (-9, -3, 0, 0, 1.1)
    turn, lean, side, twist   pelvis yaw, bend forward, bend sideways, chest yaw on top of that
    look   head (yaw, pitch; + is left and down) in his own space, tilt = head roll
    feet   (left, right) as (x, y, height above the floor, yaw[, pitch: heel up +])
    hands  (left, right) wrist targets;  palms: directions the back of each hand faces, or None
    elbows how far each elbow goes out (+)"""
    V = Vector; B = {}; pel = Matrix.Translation(V(at)) @ eul(turn, lean * 0.45, side * 0.5); ch = pel @ Matrix.Translation(V((0, 0, 1.6))) @ eul(twist, lean * 0.7, side * 0.6); B['pelvis'], B['chest'] = pel, ch; c3 = ch.to_3x3(); p3 = pel.to_3x3()
    B['head'] = Matrix.Translation(ch @ V((0.1, 0, 12.3))) @ eul(turn + look[0], look[1], tilt)
    for i, (s, sd) in enumerate((('L', 1), ('R', -1))):
        x, y, h, yaw, *pt = feet[i]; pt = pt[0] if pt else 0.0; piv = V((3.2, 0, -3.0)); off = piv - Matrix.Rotation(pt, 3, 'Y') @ piv if pt > 0 else V((0, 0, 0)); fr = eul(yaw, pt); ank = V((x, y, h + 3.0)) + Matrix.Rotation(yaw, 3, 'Z') @ off
        hip = pel @ V((0, sd * 2.5, -1)); kn, an, q = ik(hip, ank, L1, L2, (p3 @ V((1, sd * 0.2, 0.25))).lerp(fr.to_3x3() @ V((1, sd * 0.1, 0.2)), 0.5)); B['thigh' + s] = frame_from(kn - hip, q, hip); B['shin' + s] = frame_from(an - kn, q, kn); B['foot' + s] = Matrix.Translation(an) @ fr
        sh = ch @ V((0, sd * 5.9, 9.1)); el, ha, _ = ik(sh, V(hands[i]), A1, A2, c3 @ V((-0.45, sd * (0.45 + elbows[i]), -0.75))); out = c3 @ V((0, sd, 0.4)); B['upper' + s] = frame_from(el - sh, out, sh); B['fore' + s] = frame_from(ha - el, out, el)
        B['hand' + s] = frame_from(ha - el, V(palms[i]) if palms[i] else out, ha); up = (sh - ((ch @ V((0, 0, 7))) * 0.6 + el * 0.4)).normalized(); fx = c3 @ V((1, 0, 0)); Y = up.cross(fx).normalized(); X = Y.cross(up); o = ch @ V((0, sd * 6.1, 9.3)); B['cap' + s] = Matrix(((X.x, Y.x, up.x, o.x), (X.y, Y.y, up.y, o.y), (X.z, Y.z, up.z, o.z), (0, 0, 0, 1)))
    return B
