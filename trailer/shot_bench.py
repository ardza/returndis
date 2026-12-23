"""Shot: the opening. One bolt on a scarred workbench under a single warm lamp, and Mom's old hand coming for it out of the dark.

  python shot_bench.py <outdir> <width> <samples> <first> <last> [step]

Scale: robot units again (U metres each) so the hand builder can be shared. The camera looks along +Y across the bench.
"""
import sys, os, math, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy
import numpy as np
from mathutils import Vector, Matrix, Euler
from robots import *
from look import *

FPS, LEN = 24, 168
ease = lambda k: (lambda q: q * q * (3 - 2 * q))(min(max(k, 0), 1))
RUST = lin('#6a3c20')
AIM = Vector((1.15, 0.9, 1.62))


def old_metal(name, col, rust=0.5, rough=0.34, polish=0.6, bump=0.5):
    """Bare metal handled for decades: rust in the hollows, bright where it has been touched."""
    m, n, out = material(name); at, (scr, mid, fine), big = worn(n); wear = n('ShaderNodeAttribute', {'attribute_name': 'wear'}).outputs['Fac']
    r = n.mul(n.ramp(n.add(n.mul(mid, 0.6), n.add(n.mul(big, 0.4), n.mul(fine, 0.25))), 0.74 - 0.3 * rust, 0.86 - 0.3 * rust), n.ramp(wear, 0.2, 0.7, 1.0, 1 - polish)); c = n.mix(n.ramp(mid, 0.3, 0.7), col, tuple(v * 0.45 for v in col[:3]) + (1,)); c = n.mix(n.mul(wear, polish), c, (0.62, 0.55, 0.45, 1)); c = n.mix(r, c, n.mix(fine, RUST, (0.10, 0.035, 0.015, 1)))
    b = n('ShaderNodeBump', Strength=bump, Distance=0.0007, Height=n.add(n.mul(scr, -0.8), n.add(n.mul(fine, 0.5), n.mul(r, n.mul(fine, 0.6))))).outputs[0]
    n.put(out, 'Surface', n('ShaderNodeBsdfPrincipled', Base_Color=c, Metallic=n.math('SUBTRACT', 1.0, n.mul(r, 0.85)), Roughness=n.add(n.add(rough - 0.05, n.mul(mid, 0.12)), n.mul(r, 0.4)), Normal=b).outputs[0]); return m


def bench():
    """The bench top as real displaced geometry near the lens: planks, grain, knife cuts, dents and old oil."""
    m, n, out = material('wood'); uv = n('ShaderNodeUVMap').outputs[0]; fib, crack, cut = split(n, img(n, 'wood', uv).outputs[0]); oil, dent, fine = split(n, img(n, 'wood2', uv).outputs[0]); gap = n('ShaderNodeAttribute', {'attribute_name': 'wear'}).outputs['Fac']
    c = n.mix(fib, (0.030, 0.012, 0.005, 1), (0.27, 0.130, 0.056, 1)); c = n.mix(n.mul(fine, 0.35), c, (0.35, 0.21, 0.11, 1)); c = n.mix(n.mul(oil, 0.80), c, (0.014, 0.008, 0.005, 1)); c = n.mix(n.math('MAXIMUM', crack, n.mul(cut, 0.85)), c, (0.010, 0.005, 0.003, 1)); c = n.mix(gap, c, (0.004, 0.003, 0.002, 1))
    h = n.add(n.add(n.mul(fib, 0.55), n.mul(fine, 0.25)), n.math('MULTIPLY', n.math('MAXIMUM', crack, n.math('MAXIMUM', n.mul(cut, 0.8), n.mul(dent, 0.9))), -1.6)); b = n('ShaderNodeBump', Strength=1.0, Distance=0.0010, Height=h).outputs[0]
    n.put(out, 'Surface', n('ShaderNodeBsdfPrincipled', Base_Color=c, Roughness=n.add(n.math('MULTIPLY_ADD', oil, -0.26, 0.56), n.mul(fib, -0.10)), Normal=b, Specular_IOR_Level=0.55).outputs[0])
    xs = np.linspace(-26, 26, 420); ys = np.concatenate([np.linspace(-9, 9, 560), np.linspace(9.05, 40, 200)]); X, Y = np.meshgrid(xs, ys); PL = 6.4; off = 2.6; k = ((Y + off) / PL) % 1; dg = np.minimum(k, 1 - k) * PL; i = np.floor((Y + off) / PL); r = np.random.default_rng(6)
    lift = r.uniform(-0.05, 0.05, 40)[(i + 5).astype(int)]; tilt = r.uniform(-0.012, 0.012, 40)[(i + 5).astype(int)]; Z = lift + tilt * (k - 0.5) * PL - 0.30 * np.exp(-(dg / 0.09) ** 2) - 0.05 * np.exp(-dg / 0.25)
    V = np.stack([X, Y, Z], -1).reshape(-1, 3); nx, ny = len(xs), len(ys); a = np.arange(ny - 1)[:, None] * nx + np.arange(nx - 1)[None]; F = np.stack([a, a + 1, a + nx + 1, a + nx], -1).reshape(-1, 4); sh = r.uniform(0, 1, 40)[(i + 5).astype(int)].reshape(-1); uvv = np.stack([V[:, 0] / 30 + sh, V[:, 1] / 30 + sh * 0.37], 1)
    fi = (F.reshape(-1)); ob = new_obj('bench', V, F, None, [m], wear=np.exp(-(dg / 0.10) ** 2).reshape(-1), uv=uvv[fi]); ob.scale = (U, U, U); return ob


def make_bolt(S, parent, r=0.40, L=2.1):
    """A real hex bolt: chamfered head, washer face, a true helical thread, worn bright on the edges."""
    n = 192; V, F, W = [], [], []; th = np.arange(n) / n * TAU
    hexr = lambda a, R: R / np.cos((a % (TAU / 6)) - TAU / 12); R = r * 1.62; hh = r * 1.25
    prof = [(None, 0.0), (0.0, 0.0), (0.03, 0.0), (0.10, 0.02), (0.5, 0), (0.90, 0.02), (0.97, 0.0), (1.0, 0.0)]; rows = []
    circ = R * 1.0                                               # the chamfer: the hexagon cut by a cone
    def row(z, rad): rows.append((z, rad))
    for z, lim in ((0.0, R * 0.05), (0.0, R * 0.5), (0.0, R * 0.90), (0.012, R * 0.955), (0.05, R * 1.02), (0.10, R * 1.09), (0.16, R * 1.2), (0.5 * hh, R * 1.3), (hh - 0.10, R * 1.2), (hh - 0.05, R * 1.07), (hh - 0.012, R * 0.97), (hh, R * 0.93), (hh, R * 0.90), (hh + 0.05, R * 0.89), (hh + 0.055, R * 0.86), (hh + 0.06, r * 1.0)): row(z, np.minimum(hexr(th, R), lim))
    p, N = 0.155, int(L / 0.155) * 16; z0 = hh + 0.35
    for i in range(N + 1):
        z = z0 + i / 16 * p; f = ((z / p) - th / TAU) % 1; prof_ = np.clip(np.abs(f - 0.5) * 2 * 1.25 - 0.12, 0, 1); fade = min(1, i / 16) * min(1, (N - i) / 12 + 0.25); tip = 0.10 * max(0, 1 - (N - i) / 14); row(z, r * (1 - 0.18 * prof_ * fade) - tip)
    zend = z0 + N / 16 * p; row(zend + 0.015, np.full(n, r * 0.80)); row(zend + 0.02, np.full(n, r * 0.74)); row(zend + 0.02, np.full(n, r * 0.4)); row(zend + 0.02, np.full(n, 0.01))
    for z, rad in rows: V.extend(np.stack([np.cos(th) * rad, np.sin(th) * rad, np.full(n, z)], 1)); W.extend(np.clip((rad / rad.max() - 0.955) / 0.045, 0, 1) if rad.max() - rad.min() > 0.01 else np.full(n, 0.4))
    m = len(rows); a = np.arange(m - 1)[:, None] * n + np.arange(n)[None]; b = np.arange(m - 1)[:, None] * n + (np.arange(n)[None] + 1) % n; F = np.stack([a, b, b + n, a + n], -1).reshape(-1, 4)[:, ::-1]; uv = np.stack([np.where((F % n == 0) & ((F % n).max(1, keepdims=True) == n - 1), n, F % n) / n * TAU * R, np.array([q[0] for q in rows])[F // n]], -1).reshape(-1, 2) * 1.6
    ob = new_obj('bolt', np.array(V), F, None, [S], parent, wear=np.array(W), uv=uv); ob.data.set_sharp_from_angle(angle=math.radians(38)); return ob


def old_hand(S):
    """Mom's hand: the family design, but heavier, older, mended: extra screws, a brass thumb joint, a braided cable, a soldered patch."""
    root = bpy.data.objects.new('momhand', None); bpy.context.scene.collection.objects.link(root); root.rotation_mode = 'QUATERNION'; h = build_hand('mom', 1, S, root, SHELL)
    fl = film_loft('mom_fore', simple([[-9, 1.75, 1.75], [-6.5, 1.9, 1.85], [-3.0, 1.55, 1.5], [-1.4, 1.2, 1.2]], SHELL2), S, root, nu=128, cuts_v=[(-2.6, -4, 4), (-5.6, -4, 4)], cuts_u=[(0.7, -5.6, -2.6), (-0.7, -5.6, -2.6)])
    film_loft('mom_cuff', simple([[-1.95, 1.42, 1.42], [-1.7, 1.55, 1.55], [-1.35, 1.55, 1.55], [-1.1, 1.38, 1.38]], GOLD), S, root, nu=128, end_lip=0.06)
    for k in range(3): film_loft(f'mom_ring{k}', simple([[-1.0 + 0.3 * k, 0.95, 1.0], [-0.88 + 0.3 * k, 1.04, 1.1], [-0.76 + 0.3 * k, 0.95, 1.0]], FRAME), S, root, nu=64, end_lip=0.04)
    for a in (-2.0, -0.7, 0.7, 2.0): bolt(f'mom_cb{a}', (-1.52, math.sin(a) * 1.55, math.cos(a) * 1.55), (0, math.sin(a), math.cos(a)), 0.16, S, root)
    for x, y in ((0.75, 0.55), (0.75, -0.55), (2.2, 0.85), (2.2, -0.85)): bolt(f'mom_pb{x}{y}', (x, y, 0.86 if x < 1 else 0.84), (0, 0, 1), 0.14, S, root)
    for k, (y, x) in enumerate(((1.12, 3.0), (0.38, 3.2), (-0.36, 3.1), (-1.06, 2.85))): tube(f'mom_ten{k}', [(-1.1, y * 0.6, 0.9), (0.6, y * 0.85, 1.05), (1.9, y * 0.95, 0.98), (x - 0.1, y, 0.44)], 0.075, S[METAL if k % 2 else GOLD], root)
    return root, h


def build(W, spp):
    s = reset(W, round(W / 2.39 / 2) * 2, spp, noise=0.01, clamp=6); s.render.film_transparent = False; bg = s.world.node_tree.nodes.get('Background') or s.world.node_tree.nodes[0]
    if bg.type == 'BACKGROUND': bg.inputs[0].default_value = (0.25, 0.4, 0.6, 1); bg.inputs[1].default_value = 0.004
    seam = plain('seam', (0.006, 0.005, 0.004, 1), 0.8); steel = old_metal('steel', (0.36, 0.34, 0.31, 1), 0.35, 0.30); shell = old_metal('shell', (0.23, 0.20, 0.165, 1), 0.55, 0.36, 0.8); dark = old_metal('dark', (0.13, 0.12, 0.11, 1), 0.45, 0.40); brass = old_metal('brass', (0.62, 0.38, 0.13, 1), 0.15, 0.30, 0.5); bm = old_metal('boltsteel', (0.50, 0.47, 0.42, 1), 0.34, 0.24, 0.9, 0.16)
    S = Slots([shell, dark, dark, steel, dark, seam, seam, shell, seam, brass, seam]); S.strap = seam
    bench(); br = bpy.data.objects.new('boltroot', None); s.collection.objects.link(br); br.scale = (U, U, U); make_bolt(bm, br); br.rotation_mode = 'XYZ'; br.rotation_euler = (math.pi / 2 - 0.12, math.radians(30), 0.62); br.location = (Vector((-0.95, 0.35, 0.60)) * U)
    root, h = old_hand(S); root.scale = (U * 1.12,) * 3
    r = np.random.default_rng(9)                                  # swarf, washers and a nut around it, and tools lost in the blur behind
    V, F = [], []
    for _ in range(170):
        x, y = r.normal(0, 5), r.uniform(-3, 9); a = r.uniform(0, TAU); q = r.uniform(0.5, 3); R = r.uniform(0.025, 0.075); k = len(V); K = 14
        for i in range(K): t = i / (K - 1) * q * 2.2; V += [(x + math.cos(a + t) * R + t * 0.03, y + math.sin(a + t) * R, 0.02 + 0.02 * i / K), (x + math.cos(a + t) * R * 1.05 + t * 0.03, y + math.sin(a + t) * R * 1.05, 0.045 + 0.03 * i / K)]
        F += [(k + 2 * i, k + 2 * i + 1, k + 2 * i + 3, k + 2 * i + 2) for i in range(K - 1)]
    new_obj('swarf', np.array(V) * U, F, None, [plain('swarf', (0.55, 0.50, 0.44, 1), 0.25, 1.0)])
    def lathe(nm, rings, mat, loc, rot=(0, 0, 0), sq=2): o = film_loft(nm, simple(rings, 0, 'z', sq), [mat] * 11, None, grooves=False, nu=96); o.scale = (U, U, U); o.location = Vector(loc) * U; o.rotation_euler = rot; return o
    for i, (x, y, rr) in enumerate(((3.6, 2.6, 0.62), (4.5, 3.6, 0.42), (-4.6, 4.2, 0.55))):      # washers
        bpy.ops.mesh.primitive_torus_add(major_radius=rr * U, minor_radius=rr * 0.30 * U, major_segments=64, minor_segments=12, location=(x * U, y * U, 0.10 * U)); o = bpy.context.object; o.scale = (1, 1, 0.32); o.data.materials.append(steel if i else brass); [setattr(p, 'use_smooth', True) for p in o.data.polygons]
    lathe('tin', [[0, 2.3, 2.3], [0.2, 2.4, 2.4], [4.8, 2.4, 2.4], [5.0, 2.3, 2.3]], old_metal('tin', (0.30, 0.10, 0.05, 1), 0.5), (-9.5, 15, 0)); lathe('jar', [[0, 1.6, 1.6], [3.4, 1.6, 1.6], [4.0, 1.1, 1.1], [4.6, 1.1, 1.1]], brass, (10.5, 19, 0)); lathe('grip', [[0, 0.7, 0.7], [1, 0.85, 0.85], [4, 0.8, 0.8], [4.6, 0.5, 0.5]], old_metal('red', (0.42, 0.05, 0.02, 1), 0.3, 0.4), (6.0, 9.0, 0.85), (math.pi / 2, 0, 1.2)); lathe('blade', [[0, 0.22, 0.22], [7, 0.2, 0.2]], steel, (2.0, 10.6, 0.85), (math.pi / 2, 0, 1.2))
    for i in range(9): lathe(f'bk{i}', [[0, 0.5, 0.5], [0.7, 0.5, 0.5]], steel if i % 3 else brass, (r.uniform(-12, 12), r.uniform(12, 30), r.uniform(0, 7)))
    key = area('lamp', (Vector((-6.0, 7.5, 10.5)) * U), (Vector((0.3, 1.0, 0.4)) * U), 0.06, 1.8, (1.0, 0.60, 0.27)); key.data.spread = math.radians(75)
    rim = area('rim', (Vector((12, 12, 7.5)) * U), (Vector((2, 1.5, 1.6)) * U), 0.16, 1.7, (0.40, 0.62, 1.0)); fill = area('fill', (Vector((-5, -14, 9)) * U), (Vector((1, 0, 1)) * U), 0.30, 0.30, (1.0, 0.75, 0.5))
    cam = camera(s, Vector((-0.6, -16.5, 4.6)) * U, AIM * U, 62, 4.5); return s, root, h, br, cam


def hand_at(f):
    """The reach: slow, a little stiff, with a small tremble, stopping just short of the bolt."""
    t = f / FPS; k = ease(t / 5.2); tr = 0.025 * math.sin(t * 23) * (1 - k * 0.6) + 0.02 * math.sin(t * 31 + 1); tip = Vector((0.85, 1.25, 1.35)).lerp(Vector((0.30, 0.75, 0.86)), k) if False else Vector((3.2, 4.2, 2.9)).lerp(Vector((-0.10, 0.62, 1.42)), k); return tip + Vector((tr, 0, tr * 0.6)), k


def pose(root, h, f):
    tip, k = hand_at(f); d = Vector((-0.90, -0.26, -0.27)).normalized(); m = frame_from(d, Vector((-0.45, 0.15, 0.88)), Vector((0, 0, 0))); root.rotation_quaternion = m.to_quaternion()
    pose_hand(h, [0.26 - 0.04 * k, 0.33, 0.44, 0.55], 0.32 - 0.06 * k, 0.07); root.location = Vector((0, 0, 0)); bpy.context.view_layer.update(); e = h['fingers'][0][2].matrix_world @ Vector((0.8, 0, 0)); root.location = tip * U - e


def main():
    out, W, spp, a, b = sys.argv[1], *map(int, sys.argv[2:6]); st = int(sys.argv[6]) if len(sys.argv) > 6 else 1; os.makedirs(out, exist_ok=True); s, root, h, br, cam = build(W, spp); p0 = cam.location.copy()
    for f in range(a, b + 1, st):
        t0 = time.time(); pose(root, h, f); s.cycles.seed = f; k = f / LEN; cam.location = p0 + Vector((-0.5 * k, 1.3 * ease(k), -0.35 * k)) * U; aim(cam, AIM * U); cam.data.dof.focus_distance = (Vector((-0.2, 0.2, 0.9)) * U - cam.location).length; np.savez(f'{out}/{f:04d}.npz', k=k)
        exr(s, f'{out}/{f:04d}.exr'); bpy.ops.render.render(write_still=True); print('frame %d  %.1f s' % (f, time.time() - t0), flush=True)


if __name__ == '__main__': main()
