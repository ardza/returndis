"""Poncho and scarf: heavy wet cloth, solved with position-based dynamics (numba) and played back as an animated mesh.

  dress(brother, f0, f1, act, wind=(x, y, z), gust=0.5)     act(f) poses the brother (and moves his root) for frame f
wind is in metres a second, or a function of the frame. The body is a set of capsules, so the cloth never cuts through it.
Units inside: robot units (1 = U metres).
"""
import math, os, struct, tempfile
import bpy
import numpy as np
from numba import njit
from mathutils import Matrix, Vector
from robots import U, TAU


@njit(fastmath=True)
def solve(x, v, w, pin, E, R, K, T, ca, cb, cr, wind, gust, t, dt, it, g, drag, ph):
    n = len(x); p = x.copy(); f = np.zeros((n, 3)); W = math.sqrt(wind[0] ** 2 + wind[1] ** 2) + 1e-6
    for q in range(len(T)):                                     # wind presses on each triangle by how squarely it meets it
        a, b, c = T[q]; ux = x[b, 0] - x[a, 0]; uy = x[b, 1] - x[a, 1]; uz = x[b, 2] - x[a, 2]; vx = x[c, 0] - x[a, 0]; vy = x[c, 1] - x[a, 1]; vz = x[c, 2] - x[a, 2]; nx = uy * vz - uz * vy; ny = uz * vx - ux * vz; nz = ux * vy - uy * vx; l = math.sqrt(nx * nx + ny * ny + nz * nz) + 1e-9
        cx = x[a, 0]; cy = x[a, 1]; cz = x[a, 2]; s = math.sin(cx * 0.21 + t * 7.1 + ph) * math.sin(cz * 0.27 - t * 5.3) + 0.6 * math.sin(cy * 0.43 - t * 11.0 + cz * 0.31 + ph * 2); k = 1 + gust * s; h = gust * 0.35 * math.sin(cx * 0.33 + cy * 0.29 - t * 9.0 + ph)
        rx = wind[0] * k - wind[1] * h - v[a, 0]; ry = wind[1] * k + wind[0] * h - v[a, 1]; rz = wind[2] * k + W * h * 0.6 - v[a, 2]; d = (rx * nx + ry * ny + rz * nz) / l * drag / 3
        for m in (a, b, c): f[m, 0] += d * nx; f[m, 1] += d * ny; f[m, 2] += d * nz
    for i in range(n):
        if w[i] == 0: x[i] = pin[i]; continue
        for k in range(3): v[i, k] = v[i, k] * (1 - 0.9 * dt) + f[i, k] * dt
        v[i, 2] -= g * dt; x[i] += v[i] * dt
    for _ in range(it):
        for e in range(len(E)):
            a, b = E[e]; dx = x[b, 0] - x[a, 0]; dy = x[b, 1] - x[a, 1]; dz = x[b, 2] - x[a, 2]; l = math.sqrt(dx * dx + dy * dy + dz * dz) + 1e-9; s = w[a] + w[b]
            if s == 0: continue
            k = (l - R[e]) / l * K[e] / s
            x[a, 0] += dx * k * w[a]; x[a, 1] += dy * k * w[a]; x[a, 2] += dz * k * w[a]; x[b, 0] -= dx * k * w[b]; x[b, 1] -= dy * k * w[b]; x[b, 2] -= dz * k * w[b]
        for i in range(n):
            if w[i] == 0: continue
            for c in range(len(ca)):
                a0 = ca[c]; d = cb[c] - a0; q = (x[i, 0] - a0[0]) * d[0] + (x[i, 1] - a0[1]) * d[1] + (x[i, 2] - a0[2]) * d[2]; q = min(max(q / (d[0] ** 2 + d[1] ** 2 + d[2] ** 2 + 1e-9), 0.0), 1.0); r = cr[c, 0] + (cr[c, 1] - cr[c, 0]) * q
                ex = x[i, 0] - a0[0] - d[0] * q; ey = x[i, 1] - a0[1] - d[1] * q; ez = x[i, 2] - a0[2] - d[2] * q; l = math.sqrt(ex * ex + ey * ey + ez * ez) + 1e-9
                if l < r: k = r / l - 1; x[i, 0] += ex * k; x[i, 1] += ey * k; x[i, 2] += ez * k
            if x[i, 2] < 0.3: x[i, 2] = 0.3
    for i in range(n):
        for k in range(3): v[i, k] = (x[i, k] - p[i, k]) / dt


def poncho():
    """The game's poncho as one heavy cloth, cut much wider than the body, with its ragged hem."""
    N, m, nv = 14, 8, 25; nu = N * m; rn = np.random.default_rng(3); jag = rn.normal(0, 0.45, N); X, cu, cv = [], [], []
    def P(p, k): a = (p + 0.5) / N * TAU; c, s = math.cos(a), math.sin(a); L = -0.6 + 2.8 * abs(s) - (2.4 if c < 0 else 0) + (0.55 if p % 2 else -0.55) + jag[p % N]; return np.array([c * 3.2, s * 5.4, 10.2]) * (1 - k) + np.array([c * 6.6 + 0.4, s * 9.4, L]) * k
    for j in range(nv):
        k = j / (nv - 1)
        for i in range(nu): q, r = divmod(i, m); r /= m; p = P(q, k) * (1 - r) + P((q + 1) % N, k) * r; p[2] += 1.1 * math.sin(math.pi * k) * k; X.append(p); cu.append(i / m); cv.append(k)
    X = np.array(X); at = lambda i, j: i % nu + j * nu; E, R, K, F = [], [], [], []
    def link(a, b, k, s=1.0): E.append((a, b)); R.append(np.linalg.norm(X[a] - X[b]) * s); K.append(k)
    for j in range(nv):
        full = 1 + 0.34 * (j / (nv - 1)) ** 0.8                          # cut a little wider than the body, so it hangs in folds
        for i in range(nu):
            link(at(i, j), at(i + 1, j), 0.95, full)
            if j + 1 < nv: link(at(i, j), at(i, j + 1), 1.0); link(at(i, j), at(i + 1, j + 1), 0.35, full); link(at(i + 1, j), at(i, j + 1), 0.35, full)
            if j + 2 < nv: link(at(i, j), at(i, j + 2), 0.12)
            link(at(i, j), at(i + 2, j), 0.10, full)
    hole = np.zeros(len(X), bool)
    for j in range(nv - 1):
        for i in range(nu):
            q = [at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)]; c = X[q].mean(0)
            if min(np.linalg.norm(c - np.array([0, s * 6.1, 9.3])) for s in (1, -1)) < 1.75: hole[q] = True; continue
            F.append(q)
    pin = hole.copy(); pin[:nu] = True
    for i in np.nonzero(hole)[0]: c = np.array([0, math.copysign(6.1, X[i][1]), 9.3]); d = X[i] - c; l = np.linalg.norm(d); X[i] = c + d / l * max(l, 2.05)      # a metal eyelet around each shoulder joint
    return X, F, np.array(E), np.array(R), np.array(K, float), pin, np.array(cu), np.array(cv), [], nu


def scarf(side):
    nu, nv = 7, 48 if side > 0 else 37; X, cu, cv = [], [], []; L = 28.0 if side > 0 else 21.0
    for j in range(nv):
        k = j / (nv - 1); w = 1.7 + 2.0 * min(k * 2.5, 1)
        for i in range(nu): X.append((-3.3 - k * L * 0.75, side * 1.6 + (i / (nu - 1) - 0.5) * 2 * w + side * k * 4, 11.2 - k * L * 0.5 - 0.2 * abs(i - 3))); cu.append(i / (nu - 1)); cv.append(k)
    X = np.array(X); at = lambda i, j: i + j * nu; E, R, K, F = [], [], [], []
    def link(a, b, k): E.append((a, b)); R.append(np.linalg.norm(X[a] - X[b])); K.append(k)
    for j in range(nv):
        for i in range(nu):
            if i + 1 < nu: link(at(i, j), at(i + 1, j), 0.95)
            if i + 2 < nu: link(at(i, j), at(i + 2, j), 0.5)
            if i == 0: link(at(0, j), at(6, j), 0.2)
            if j + 1 < nv:
                link(at(i, j), at(i, j + 1), 1.0)
                if i + 1 < nu: link(at(i, j), at(i + 1, j + 1), 0.4); link(at(i + 1, j), at(i, j + 1), 0.4); F.append([at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)])
            if j + 3 < nv: link(at(i, j), at(i, j + 3), 0.10)
    pin = np.zeros(len(X), bool); pin[:2 * nu] = True; return X, F, np.array(E), np.array(R), np.array(K, float), pin, np.array(cu), np.array(cv), [], nu


def body(bones, drift):
    """Capsules around the body: (bone, a, b, radius a, radius b)."""
    C = [('chest', (0, 1.6, 8.6), (0, -1.6, 8.6), 4.0, 4.0), ('chest', (0.1, 1.2, 5.2), (0.1, -1.2, 5.2), 3.5, 3.5), ('chest', (0, 0, 0), (0, 0, 4), 2.9, 3.1), ('pelvis', (0, 1.3, 0), (0, -1.3, 0), 3.1, 3.1), ('head', (-0.6, 0, 3.4), (-0.6, 0, 6.5), 5.0, 4.6)]
    for s in 'LR': C += [('upper' + s, (0, 0, 0), (8.2, 0, 0), 1.85, 1.75), ('fore' + s, (0, 0, 0), (8, 0, 0), 2.1, 1.8), ('hand' + s, (0, 0, 0), (3.4, 0, 0), 1.5, 1.5), ('thigh' + s, (0, 0, 0), (10, 0, 0), 2.5, 2.0), ('shin' + s, (0, 0, 0), (10, 0, 0), 2.1, 1.6), ('cap' + s, (0, 0, 0), (0, 0, 0.1), *((1.95, 1.95) if drift else (2.9, 2.6)))]
    tr = lambda b, p: bones[b][:3, :3] @ np.array(p, float) + bones[b][:3, 3]; return np.array([tr(c[0], c[1]) for c in C]), np.array([tr(c[0], c[2]) for c in C]), np.array([[c[3], c[4]] for c in C], float) + 0.15


def dress(br, f0, f1, act, wind=(0, 3, 0), gust=0.5, fps=24.0, settle=30, sub=8, it=16):
    """Simulate over f0..f1 (after `settle` frames of warm-up in the first pose and wind) and attach the moving cloth. Returns its objects."""
    if br.small: return []
    pieces = [poncho()] if br.drift else [scarf(1), scarf(-1)]; obs, track = [], []; frames = [f0] * settle + list(range(f0, f1 + 1)); W = lambda f: np.array(wind(f) if callable(wind) else wind, float) / U
    for f in range(f0, f1 + 1): act(f); r = br.root; M = r.rotation_euler.to_matrix().to_4x4(); M.translation = r.location / U; B = {n: np.array(M @ m) for n, m in br.bones.items()}; track.append((B['chest'], *body(B, br.drift)))
    for pi, (X, F, E, R, K, pin, cu, cv, ribs, nu) in enumerate(pieces):
        tri = np.array([t for q in F for t in ((q[0], q[1], q[2]), (q[0], q[2], q[3]))]); area = np.mean([np.linalg.norm(np.cross(X[b] - X[a], X[c] - X[a])) for a, b, c in tri]); w = np.where(pin, 0.0, 1.0); put = lambda C: X @ C[:3, :3].T + C[:3, 3]; x = put(track[0][0]).copy(); v = np.zeros_like(x); out = []; o = np.random.default_rng(1).permutation(len(E)); E, R, K = E[o], R[o], K[o]; prev = track[0]; t = 0.0
        for k, f in enumerate(frames):
            cur = track[max(0, k - settle)]; pa, pb = put(prev[0]), put(cur[0])
            for s in range(sub): q = (s + 1) / sub; L = lambda i: prev[i] + (cur[i] - prev[i]) * q; dt = 1 / fps / sub; t += dt; solve(x, v, w, pa + (pb - pa) * q, E, R, K, tri, L(1), L(2), cur[3], W(f), gust, t, dt, it, 262.0, (0.62 if br.drift else 3.4) / area, pi * 1.7); v *= np.minimum(1, 900 / (np.linalg.norm(v, axis=1) + 1e-9))[:, None]
            prev = cur
            if k >= settle: out.append(x.copy() * U)
        name = f'{br.who}_cloth{pi}'; me = bpy.data.meshes.new(name); me.from_pydata([tuple(q) for q in out[0]], [], F); me.materials.append(br.S.cloth); me.polygons.foreach_set('use_smooth', np.ones(len(me.polygons), bool)); rib = set(ribs)
        for nm, val in (('cu', cu), ('cv', cv)): me.attributes.new(nm, 'FLOAT', 'POINT').data.foreach_set('value', val.astype(np.float32))
        uv = np.stack([cu * (3.0 if br.drift else 4.0), -cv * (11 if br.drift else 28)], 1); li = np.empty(len(me.loops), np.int32); me.loops.foreach_get('vertex_index', li); me.uv_layers.new(name='UVMap').data.foreach_set('uv', uv[li].astype(np.float32).ravel())
        if ribs: me.attributes.new('sharp_edge', 'BOOLEAN', 'EDGE').data.foreach_set('value', np.array([e.vertices[0] % nu in rib and e.vertices[1] % nu == e.vertices[0] % nu for e in me.edges]))
        ob = bpy.data.objects.new(name, me); bpy.context.scene.collection.objects.link(ob)
        if len(out) > 1:
            p = os.path.join(os.environ.get('TRAILER_TMP', tempfile.gettempdir()), f'{name}_{os.getpid()}.mdd'); A = np.array(out, '>f4')
            with open(p, 'wb') as fh: fh.write(struct.pack('>2i', len(out), len(X))); fh.write(np.arange(len(out)).astype('>f4').tobytes()); fh.write(A.tobytes())
            m = ob.modifiers.new('cache', 'MESH_CACHE'); m.cache_format = 'MDD'; m.filepath = p; m.frame_start = f0; m.forward_axis = 'POS_Y'; m.up_axis = 'POS_Z'; m.interpolation = 'LINEAR'
        if not ribs: s = ob.modifiers.new('sub', 'SUBSURF'); s.levels = s.render_levels = 1
        s = ob.modifiers.new('thick', 'SOLIDIFY'); s.thickness = (0.30 if br.drift else 0.2) * U; s.offset = 0; obs.append(ob)
    return obs
