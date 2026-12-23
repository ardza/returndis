"""Shot: the two brothers walk out of the storm, shoulder to shoulder.

  python shot_still.py <outdir> <width> <samples> <first> <last> [step]

Writes one multilayer EXR (picture + depth) and one .npz (camera, rain hits) per frame; comp.py finishes them.
World: the camera looks along +Y, the brothers walk towards -Y. 24 frames a second.
"""
import sys, os, json, math, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy
import numpy as np
from mathutils import Vector, Matrix
from robots import *
from look import *
from cloth import dress

FPS, LEN = 24, 156
SPEED = 2 * STEP * U / CYCLE                      # how fast they really walk, so the feet stay planted
FLASH = [(104, 1.0), (105, 0.55), (106, 0.15), (107, 0.8), (108, 1.0), (109, 0.7), (110, 0.45), (111, 0.3), (112, 0.2), (113, 0.13), (114, 0.08), (115, 0.04)]
ease = lambda k: (lambda q: q * q * (3 - 2 * q))(min(max(k, 0), 1))


def flash(f): return dict(FLASH).get(int(round(f)), 0.0)


def wob(t, a, s): return a * (math.sin(t * 1.7 + s) * 0.5 + math.sin(t * 2.9 + s * 2.3) * 0.3 + math.sin(t * 5.3 + s * 4.1) * 0.12)


def cam_at(f):
    """A heavy camera on a low dolly: it backs away slower than they walk, so they grow until they fill the frame."""
    t = f / FPS; k = f / LEN; y = -5.10 - 0.71 * t - 0.015 * t * t + wob(t, 0.010, 1); x = 0.42 - 0.50 * ease(k) + wob(t, 0.010, 2); z = 0.30 + 0.38 * ease(k * 1.05) + wob(t, 0.007, 3)
    front = -SPEED * t; tgt = Vector((0.03 + wob(t, 0.012, 5), front, 0.84 + 0.42 * ease(k * 1.05) + wob(t, 0.010, 4))); return Vector((x, y, z)), tgt


def act(br, f):
    """The acting. ONE keeps his eyes on the storm; TWO checks on his brother, then faces it too."""
    t = f / FPS; a, b = br
    glance = ease((t - 2.1) / 0.55) * (1 - ease((t - 3.9) / 0.6)); back = ease((t - 3.2) / 0.5) * (1 - ease((t - 4.3) / 0.6)); fl = ease((t - 4.33) / 0.10) * (1 - ease((t - 4.7) / 0.9))
    a.set(walk(t, 0.02, lean=0.17, look=(-0.06 + 0.20 * back, 0.13 - 0.04 * back + 0.05 * fl), roll_head=0.05 * back - 0.03, elbow=0.42, arm=1.15))
    b.set(walk(t + 0.035, 0.41, lean=0.24, look=(0.07 - 0.62 * glance, 0.19 - 0.08 * glance + 0.05 * fl), roll_head=0.05 - 0.10 * glance, elbow=0.62, arm=0.95, stoop=0.5))
    for q, x, dy in ((a, -0.40, 0.0), (b, 0.40, 0.10)): q.root.location = (x, -SPEED * t + dy, 0); q.root.rotation_euler = (0, 0, -math.pi / 2 + (0.03 if x < 0 else -0.03))
    for q, tt in ((a, (1.55, 5.6)), (b, (2.05, 4.0))):                       # blinks on the head turns
        d = min(abs(t - x) for x in tt); op = min(1, 0.06 + (max(d - 0.03, 0) / 0.075) ** 1.5); op *= 1 - 0.22 * fl
        q.eye(op, 1.0)
    for h in a.hand.values(): pose_hand(h, [0.52, 0.56, 0.6, 0.64], 0.5)
    for h in b.hand.values(): pose_hand(h, [0.7, 0.76, 0.8, 0.84], 0.75)


def ground():
    m, n, out = material('ground'); pos = n('ShaderNodeNewGeometry').outputs['Position']; g = split(n, img(n, 'ground', n.scale(pos, (1 / 7, 1 / 7, 1))).outputs[0]); g2 = split(n, img(n, 'ground', n.scale(pos, (1 / 1.7, 1 / 1.7, 1), (0.3, 0.1, 0))).outputs[0])
    hgt = n.add(n.mul(g[0], 0.75), n.mul(g2[1], 0.25)); wet = n.ramp(hgt, 0.545, 0.485); rough = n.math('MULTIPLY_ADD', n.math('SUBTRACT', 1.0, wet), 0.34, 0.03)
    col = n.mix(wet, n.mix(g2[0], (0.014, 0.012, 0.011, 1), (0.050, 0.042, 0.036, 1)), (0.006, 0.006, 0.007, 1))
    dry = n('ShaderNodeBump', Strength=1.0, Distance=0.16, Height=n.mul(n.add(n.math('MAXIMUM', hgt, 0.515), n.mul(n.math('MAXIMUM', n.math('SUBTRACT', 1.0, wet), 0.0), n.add(n.mul(g2[2], 0.10), n.mul(g[1], 0.16)))), 1.0)).outputs[0]
    rp = n('ShaderNodeTexImage', {'image': bpy.data.images.new('ripples', 1024, 1024, float_buffer=True, is_data=True)}, Vector=n.scale(pos, (1 / 2.6, 1 / 2.6, 1))).outputs[0]
    b = n('ShaderNodeBump', Strength=0.55, Distance=0.02, Height=rp, Normal=dry).outputs[0]
    n.put(out, 'Surface', n('ShaderNodeBsdfPrincipled', Base_Color=col, Roughness=rough, Normal=b, Specular_IOR_Level=0.7).outputs[0])
    bpy.ops.mesh.primitive_plane_add(size=600); bpy.context.object.data.materials.append(m)
    # gravel, screws and scraps, so the ground has a scale
    r = np.random.default_rng(17); bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=1); ic = bpy.context.object; bv = np.array([v.co for v in ic.data.vertices]); bf = np.array([list(p.vertices) for p in ic.data.polygons]); bpy.data.objects.remove(ic); K = 5200
    sz = 0.006 + 0.045 * r.random(K) ** 5; x = r.normal(0, 2.4, K); y = r.uniform(-13, 7, K); foot = np.abs(x) < 0.75; sz[foot] = np.minimum(sz[foot], 0.014); jit = r.uniform(0.7, 1.25, (K, len(bv), 1)); V = bv[None] * jit * sz[:, None, None] * np.array([1.3, 1, 0.62]); V[..., 0] += x[:, None]; V[..., 1] += y[:, None]; V[..., 2] += sz[:, None] * 0.3
    new_obj('gravel', V.reshape(-1, 3), (bf[None] + np.arange(K)[:, None, None] * len(bv)).reshape(-1, 3), None, [plain('gravel', (0.030, 0.027, 0.025, 1), 0.25, 0.0, 0.6)], smooth=True)


RIP = None
def ripples(f, n=1024, count=230, size=2.6):
    """Rings from raindrops on the puddles: every ring is born at a random moment and spreads."""
    global RIP
    if RIP is None: r = np.random.default_rng(8); RIP = r.random((count * 24, 3))
    h = np.zeros((n, n), np.float32); life = 13
    for i in range(len(RIP)):
        born = i / (count / 5); age = (f + 40) - born
        if not 0 <= age < life: continue
        R = (0.012 + 0.0125 * age) / size * n; x, y = RIP[i, 0] * n, RIP[i, 1] * n; q = int(R + 9); yy, xx = np.mgrid[-q:q + 1, -q:q + 1]; d = np.hypot(xx, yy) - R; w = np.exp(-(d / 3.6) ** 2) * np.cos(d * 0.75) * (1 - age / life) ** 1.3
        iy, ix = (int(y) + np.arange(-q, q + 1)) % n, (int(x) + np.arange(-q, q + 1)) % n; h[np.ix_(iy, ix)] += w
    px = np.ones((n, n, 4), np.float32); px[..., :3] = (0.5 + 0.35 * h)[..., None]; im = bpy.data.images['ripples']; im.pixels.foreach_set(px.ravel()); im.update()


def tint(n, c, uv):
    """Sunset under the storm: orange low down around the sun, teal above."""
    x = n('ShaderNodeSeparateXYZ', i0=uv); k = n.mul(n.ramp(x.outputs[1], 0.48, 0.16), n.ramp(n.math('ABSOLUTE', n.math('SUBTRACT', x.outputs[0], 0.5)), 0.42, 0.02, 0.35, 1.0)); return n('ShaderNodeVectorMath', {'operation': 'MULTIPLY'}, i0=c, i1=n.mix(k, (0.22, 0.56, 0.70, 1), (3.6, 0.92, 0.14, 1))).outputs[0]


def sky():
    m, n, out = material('sky'); uv = n('ShaderNodeUVMap').outputs[0]; sq = lambda c: n('ShaderNodeVectorMath', {'operation': 'MULTIPLY'}, i0=c, i1=c).outputs[0]
    fl = n('ShaderNodeValue'); fl.name = 'flash'; c = n.mix(fl.outputs[0], sq(img(n, 'sky', uv).outputs[0]), sq(img(n, 'sky_flash', uv).outputs[0])); c = n('ShaderNodeGamma', Color=c, Gamma=1.5).outputs[0]; n.put(out, 'Surface', n('ShaderNodeEmission', Color=tint(n, c, uv), Strength=n.math('MULTIPLY_ADD', fl.outputs[0], 1.2, 0.92)).outputs[0])
    d = 200; w = 2 * d * math.tan(math.radians(50)); h = w / 2; z = -0.2 * h; V = [(-w / 2, d, z), (w / 2, d, z), (w / 2, d, z + h), (-w / 2, d, z + h)]
    o = new_obj('sky', V, [(0, 1, 2, 3)], None, [m], uv=[(0, 0), (1, 0), (1, 1), (0, 1)]); o.visible_diffuse = False; o.visible_shadow = False; o.visible_camera = False; return m      # seen only in reflections; comp.py paints it behind the alpha


def wreckage():
    """Silhouettes behind them: leaning line poles with slack wires, broken hull ribs, the drowned town's clock tower."""
    r = np.random.default_rng(3); dark = plain('dark', (0.020, 0.021, 0.024, 1), 0.45); V, F = [], []
    def beam(a, b, w0, w1=None, n=8):
        a, b = Vector(a), Vector(b); q = (b - a).to_track_quat('Z', 'Y'); k = len(V); w1 = w1 or w0
        for p, w in ((a, w0), (b, w1)): V.extend([tuple(p + q @ Vector((math.cos(i / n * TAU) * w, math.sin(i / n * TAU) * w, 0))) for i in range(n)])
        F.extend([(k + i, k + (i + 1) % n, k + n + (i + 1) % n, k + n + i) for i in range(n)]); F.append(tuple(k + n + i for i in range(n)))
    def block(c, s, rot=0.0, tilt=0.0):
        M = Matrix.Translation(c) @ Matrix.Rotation(rot, 4, 'Z') @ Matrix.Rotation(tilt, 4, 'Y'); k = len(V); V.extend([tuple(M @ Vector((x * s[0], y * s[1], z * s[2]))) for z in (0, 1) for x, y in ((-.5, -.5), (.5, -.5), (.5, .5), (-.5, .5))]); F.extend([tuple(k + q for q in f) for f in ((4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7))])
    for side in (-1, 1):
        prev = None
        for i in range(7):
            y = 6 + i * 9.5; x = side * (4.2 + i * 0.55) + r.normal(0, 0.25); lean = Vector((r.normal(0.03 * side, 0.09), r.normal(0, 0.05), 1)).normalized(); H = r.uniform(5.4, 6.4) if not (side > 0 and i == 1) else 2.9
            top = Vector((x, y, 0)) + lean * H; beam((x, y, -0.2), top, 0.12, 0.085); ends = []
            if H > 4:
                for dz in (0.35, 0.95):
                    c = top - lean * dz; tl = r.normal(0, 0.09); a, b = c + Vector((-0.95, 0, -tl)), c + Vector((0.95, 0, tl)); beam(a, b, 0.05, n=4); ends += [a, b]
                    for e in (a, b): beam(e, e + Vector((0, 0, 0.16)), 0.035, n=6)
            if prev and ends:
                for a, b in zip(prev, ends):
                    if r.random() < 0.2: continue
                    p0 = a
                    for q in range(1, 9): k = q / 8; p = a.lerp(b, k) - Vector((0, 0, 1.0 * 4 * k * (1 - k))); beam(p0, p, 0.012, n=3); p0 = p
            prev = ends or None
    cx, cy = 21, 62                                                       # clock tower, leaning
    M = lambda x, z: (cx + x + z * 0.06, cy, z); block((cx, cy, -1), (5.2, 5.2, 17.5), 0.35, 0.06); block((cx + 1.02, cy, 16.2), (6.2, 6.2, 0.8), 0.35, 0.06); block((cx + 1.05, cy, 17), (4.6, 4.6, 3.6), 0.35, 0.06); beam((cx + 1.25, cy, 20.4), (cx + 1.6, cy, 26), 3.2, 0.05, 4)
    for x, w, h, y in ((-34, 13, 7, 84), (-23, 9, 10, 96), (-47, 14, 6, 90), (11, 8, 7, 90), (33, 12, 8.5, 88), (47, 15, 6, 94), (-12, 9, 5, 108), (3, 10, 4.4, 112)):     # broken town: walls eaten away column by column
        n = int(w / 0.8); q = np.cumsum(r.normal(0, 0.55, n)); q = q - q.max(); step = (r.random(n) < 0.25).astype(float) * r.uniform(1, 3, n)
        for i in range(n): hh = max(0.8, h + q[i] - step[i]); block((x + (i - n / 2) * 0.8, y + r.normal(0, 0.3), -0.5), (0.82, 4, hh), 0, 0); r.random() < 0.3 and beam((x + (i - n / 2) * 0.8, y - 2, hh - 1), (x + (i - n / 2) * 0.8 + r.normal(0, 0.3), y - 2, hh + r.uniform(0.2, 1.4)), 0.05, n=4)
    for i in range(6):                                                    # ribs of something that fell out of the sky
        y = 26 + i * 2.6; s = 1 - abs(i - 2.2) * 0.13; p0 = None
        for q in range(9):
            a = 0.15 + q / 8 * (1.75 if i != 3 else 1.1); p = Vector((-13.5 + math.cos(a) * 4.6 * s - 2, y, math.sin(a) * 6.8 * s - 0.4)); p0 and beam(p0, p, 0.22 - 0.014 * q, 0.22 - 0.014 * (q + 1), 6); p0 = p
    for _ in range(90): x = r.uniform(-16, 16); y = r.uniform(-9, 40); s = r.uniform(0.05, 0.28) * (1 if abs(x) > 1.6 else 0.25); abs(x) > 1.2 and block((x, y, -s * 0.3), (s * 1.6, s, s * 0.9), r.uniform(0, 3), r.normal(0, 0.3))
    for i in range(12): a = i / 12 * TAU; block((cx - 1.2 + math.sin(a) * 1.18, cy - 3.36, 14.1 + math.cos(a) * 1.18 - 0.09), (0.09, 0.05, 0.18))
    for a, l in ((0.9, 0.75), (-0.35, 1.1)): beam((cx - 1.2, cy - 3.4, 14.1), (cx - 1.2 + math.sin(a) * l, cy - 3.4, 14.1 + math.cos(a) * l), 0.07, 0.03, 4)
    new_obj('wreck', V, F, None, [dark], smooth=False)
    bpy.ops.mesh.primitive_circle_add(vertices=48, radius=1.45, fill_type='NGON', location=(cx - 1.2, cy - 3.3, 14.1), rotation=(math.pi / 2, 0.06, 0)); bpy.context.object.data.materials.append(glow('clock', (1.0, 0.72, 0.38, 1), 1.1))


def lights():
    L = {}
    L['back'] = area('back', (-0.4, 7.5, 3.4), (0, 0, 1.1), 2.0, 2300, (1.0, 0.36, 0.08), 1.6)                  # the sun breaking under the storm
    L['rimL'] = area('rimL', (-4.2, 3.0, 2.6), (0, 0, 1.2), 0.6, 380, (1.0, 0.38, 0.10), 3.0); L['rimR'] = area('rimR', (4.0, 2.4, 2.2), (0, 0, 1.2), 0.6, 380, (1.0, 0.40, 0.12), 3.0)
    L['key'] = area('key', (-3.6, -2.1, 2.1), (0.1, 0, 1.2), 0.9, 210, (0.60, 0.88, 1.0)); L['soft'] = area('soft', (2.6, -4.2, 3.4), (0, 0, 1.0), 3.0, 26, (0.36, 0.80, 0.95))
    L['flash'] = area('flash', (5.5, 9.0, 7.0), (0, 0, 1.0), 2.0, 0.0, (0.80, 0.88, 1.0)); return L


def build(W, spp, f0, f1):
    s = reset(W, round(W / 2.39 / 2) * 2, spp); s.frame_start, s.frame_end = 0, LEN; bg = s.world.node_tree.nodes.get('Background') or s.world.node_tree.nodes[0]
    if bg.type == 'BACKGROUND': bg.inputs[0].default_value = (0.35, 0.5, 0.7, 1); bg.inputs[1].default_value = 0.018
    br = [Brother(w, light=2.2) for w in ('drifter', 'duelist')]
    ground(); sm_ = sky(); wreckage(); L = lights(); cam = camera(s, (0, -6, 0.4), (0, 0, 1), 38, 2.0)
    base = {k: (o.location.copy(), o.rotation_quaternion.copy(), o.data.energy) for k, o in L.items()}
    for f in range(-1, LEN + 2):
        act(br, f); [b.key(f) for b in br]
        p, t = cam_at(f); cam.location = p; aim(cam, t); cam.data.dof.focus_distance = max(0.5, (Vector((0, t.y - 0.16, 1.2)) - p).length); cam.keyframe_insert('location', frame=f); cam.keyframe_insert('rotation_quaternion', frame=f); cam.data.dof.keyframe_insert('focus_distance', frame=f)
        for k, o in L.items(): o.location = base[k][0] + Vector((0, -SPEED * f / FPS, 0)); o.keyframe_insert('location', frame=f)
    for q in br: dress(q, f0 - 1, f1 + 1, lambda f: act(br, f), wind=(6.5, 2.4, 1.0), gust=0.6)      # a hard wind from behind the camera's left shoulder
    return s, br, cam, L, sm_


def hits(s, br, f, n_body=420, n_ground=420):
    """Where rain lands this frame: straight down (with the wind) onto the brothers and the ground around them."""
    r = np.random.default_rng(1000 + f); dg = bpy.context.evaluated_depsgraph_get(); wind = Vector((0.24, -0.10, -1)).normalized(); c = br[0].root.location; out = []
    def cast(x, y): o = Vector((x, y, 1.0)) - wind * 1.6; ok, p, nm, *_ = s.ray_cast(dg, o, wind); return (ok, p, nm)
    for _ in range(n_body):
        ok, p, nm = cast(r.uniform(-0.85, 0.85), c.y + r.uniform(-0.45, 0.6))
        if ok and p.z > 0.25: out.append((*p, *nm, 1))
    for _ in range(n_ground): out.append((r.uniform(-3.2, 3.2), c.y + r.uniform(-3.2, 5.0), 0.0, 0, 0, 1, 0))
    return np.array(out, np.float32)


def main():
    out, W, spp, a, b = sys.argv[1], *map(int, sys.argv[2:6]); step = int(sys.argv[6]) if len(sys.argv) > 6 else 1; os.makedirs(out, exist_ok=True)
    t0 = time.time(); s, br, cam, L, skym = build(W, spp, a, b); s.render.use_motion_blur = True; s.render.motion_blur_shutter = 0.5; print('built in %.1f s' % (time.time() - t0), flush=True)
    for f in range(a, b + 1, step):
        t0 = time.time(); fl = flash(f); s.frame_set(f); s.cycles.seed = f; L['flash'].data.energy = 9000 * fl; skym.node_tree.nodes['flash'].outputs[0].default_value = fl; ripples(f)
        M = np.array(cam.matrix_world); np.savez(f'{out}/{f:04d}.npz', cam=M, lens=cam.data.lens, focus=cam.data.dof.focus_distance, flash=fl, hits=hits(s, br, f), front=br[0].root.location.y)
        exr(s, f'{out}/{f:04d}.exr'); bpy.ops.render.render(write_still=True); print('frame %d  %.1f s' % (f, time.time() - t0), flush=True)


if __name__ == '__main__': main()
