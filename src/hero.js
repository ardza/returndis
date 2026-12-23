// NUTS & BOLTZ — the playable robots: a small real-time 3D rig drawn with Canvas 2D.
//
// Every body part is a low-poly convex solid ("loft"). A skeleton is posed in world space (x right, y down the
// floor, z up), limbs are solved with two-bone IK, everything is projected with  sx = x, sy = y * KY - z,
// sorted by depth and drawn cel-shaded with one light. Nothing here ever writes to the player object.
//
// Sections: maths · customization · palettes · mesh builders · renderer · parts (heads, chassis, guns, blades) ·
//           poses · springs (scarf, cable, cloth) · public API.
(() => {
  'use strict';
  const G = window.G;
  G.art = G.art || {};
  const TAU = Math.PI * 2, PI = Math.PI;
  const KY_GAME = 0.6, KY_MENU = 0.3; let KY = KY_GAME;          // floor foreshortening. Menus (p.stand) look at the robot from chest height instead of from above
  const GROUND = 11;       // the soles stand this far below p.y
  const { sin, cos, abs, min, max, hypot, atan2, sqrt, exp, floor, sign } = Math;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const lerp = (a, b, k) => a + (b - a) * k;
  const smooth = (k) => { k = clamp(k, 0, 1); return k * k * (3 - 2 * k); };
  const wrap = (d) => { d = d % TAU; return d > PI ? d - TAU : d < -PI ? d + TAU : d; };
  const num = (v, d = 0) => (typeof v === 'number' && isFinite(v) ? v : d);
  const damp = (rate, dt) => 1 - exp(-rate * dt);
  const worldYaw = (a) => atan2(sin(a) / KY, cos(a));   // screen angle -> floor angle (so guns project exactly on p.aim)

  // ================================================================ customization
  // A player picks a head, a body and one main colour. Head i and body i belong to character i, but any mix works.
  // Order is stable (saves and achievements refer to positions): append new ones at the end only.
  const ACCENT = '#7ff7ff';                              // eyes, cores and trim: the same signature glow on every robot
  const C = (id, name, tag, color, head, body) => ({ id, name, tag, color, head, body });
  const CAST = [
    C('courier', 'Courier', 'Never lost a parcel. Lost some roads.', 0, 'Courier Cap', 'Satchel Rig'),
    C('duelist', 'Duelist', 'Bows first. Swings second.', 1, 'Lynx Ears', 'Fencing Plate'),
    C('tinker', 'Tinker', 'Fixes it by taking it apart.', 2, 'Monocle', 'Battery Frame'),
    C('sprinter', 'Sprinter', 'Already there. What kept you?', 3, 'Scout Shell', 'Filament Frame'),
    C('drifter', 'Drifter', 'Follows the wind, blames the wind.', 2, 'Nomad Hood', 'Poncho'),
    C('seer', 'Seer', 'Saw this coming. Came anyway.', 5, 'Halo', 'Glider Frame'),
    C('scout', 'Scout', 'First one in, every single time.', 4, 'Pennant', 'Scarf Runner'),
    C('lynx', 'Lynx', 'Hears a pin drop two floors down.', 1, 'Tufted Ears', 'Cable Runner'),
    C('mirage', 'Mirage', 'Shows you the face you expect.', 4, 'Mirrorface', 'Ribbon Silhouette'),
    C('patch', 'Patch', 'Ninety percent spare parts.', 0, 'Junkbox', 'Patchwork'),
    C('vesper', 'Vesper', 'Arrives late. Leaves first.', 5, 'Wide Brim', 'Longcoat'),
    C('keeper', 'Keeper', 'Leaves a light on for everyone.', 3, 'Lantern', 'Keeper Robe'),
    C('herald', 'Herald', 'Announces every entrance.', 1, 'Tall Crest', 'Parade Cape'),
    C('thicket', 'Thicket', 'Stood still once. Things grew.', 2, 'Antlers', 'Wrapped Limbs'),
    C('echo', 'Echo', 'Heard you before you spoke.', 4, 'Dish', 'Twin Cable Harness'),
    C('spotter', 'Spotter', 'Has already counted the bullets.', 0, 'Twin Lens', 'Padded Vest'),
    C('drip', 'Drip', 'Does its best thinking underwater.', 1, 'Fishbowl', 'Diving Shell'),
    C('tassel', 'Tassel', 'Calm hands, very quick feet.', 3, 'Topknot', 'Sash and Wraps'),
    C('steelboy', 'Stoker', 'Built it himself. Still no pockets.', 3, 'Steel Mask', 'Jet Armor'),
  ];
  const CHARACTERS = CAST.map(({ id, name, tag, color }) => ({ id, name, tag, color }));
  // hex = main paint, ui = bright version for outlines, panels and name tags
  const paint = (name, hex, ui) => ({ name, hex, ui });
  const LOOKS = {
    head: CAST.map((c) => ({ name: c.head })), body: CAST.map((c) => ({ name: c.body })),
    color: [
      paint('Marigold', '#dba122', '#ffd43d'), paint('Cobalt', '#2374dc', '#45a4ff'), paint('Fern', '#3c9548', '#5fe06a'),
      paint('Crimson', '#c2313a', '#ff5555'), paint('Porcelain', '#d0d7de', '#ffffff'), paint('Violet', '#8440b8', '#c67fff'),
    ],
    black: paint('Black', '#30343d', '#cfdbea'),                 // Stoker's alone: color number 6, never in the list above
  };
  // What each body is built from: chassis, back module, blade.
  const BODIES = [[3, 2, 0], [2, 10, 1], [0, 4, 3], [1, 1, 0], [4, 2, 0], [1, 3, 2], [0, 0, 0], [5, 1, 0], [6, 5, 5], [7, 6, 3], [8, 2, 4], [9, 4, 0], [10, 7, 1], [11, 2, 4], [12, 8, 5], [13, 2, 2], [14, 1, 0], [15, 5, 5], [16, 9, 6]];

  // ================================================================ palettes
  // Materials, each with 6 tones from dark to light.
  const SHELL = 0, SHELL2 = 1, FRAME = 2, METAL = 3, GUN = 4, GLOW = 5, FACE = 6, CLOTH = 7, GLASS = 8, GOLD = 9, NMAT = 10, TONES = 6;
  const rgb = (h) => { const n = parseInt(h.slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; };
  const css = (c) => `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})`;
  const mix = (a, b, k) => [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)];
  const COLD = [16, 20, 46], WARM = [255, 252, 240], WHITE = [255, 255, 255], INK = '#06080f';
  // cel ramp: shadows drift to deep blue, highlights to warm white
  const shades = (c) => [mix(c, COLD, 0.72), mix(c, COLD, 0.52), mix(c, COLD, 0.34), mix(c, COLD, 0.16), c, mix(c, WARM, 0.24)];
  const palCache = new Map();
  // polished metal: deeper base, hard dark-to-bright steps, highlights stay saturated instead of going pastel
  const polish = (c, sat, dim, ramp) => { const g = (c[0] + c[1] + c[2]) / 3, b = c.map((v) => clamp((v + (v - g) * sat) * dim, 0, 255)), hi = b.map((v) => min(255, v * 1.22 + 10)); return [...ramp.map((k) => mix(b, COLD, k)), b, hi]; };
  function palette(suitHex, accHex, mode, shiny) {       // mode 0 normal, 1 flash, 2 powered down
    const key = suitHex + accHex + mode + (shiny ? 's' : ''); let P = palCache.get(key); if (P) return P;
    const s = rgb(suitHex), a = rgb(ACCENT), u = rgb(accHex), dead = mode === 2, glow = dead ? mix(a, [40, 48, 66], 0.72) : a, mats = [];
    mats[SHELL] = shades(s);
    mats[SHELL2] = shades(mix(s, [30, 34, 60], 0.52));
    mats[FRAME] = shades([58, 67, 92]);
    mats[METAL] = shades([146, 160, 186]);
    mats[GUN] = shades([84, 95, 120]);
    mats[GLOW] = [0, 1, 2, 3, 4, 5].map((i) => mix(mix(glow, COLD, 0.1), WHITE, dead ? 0 : i * 0.13));
    mats[FACE] = [[8, 11, 24], [10, 14, 30], [13, 18, 36], [18, 25, 46], [28, 38, 62], [52, 66, 96]];
    mats[CLOTH] = shades(mix(s, [240, 236, 226], 0.55));
    mats[GLASS] = [[14, 30, 48], [20, 42, 62], [28, 58, 82], [38, 76, 102], [58, 104, 130], [128, 184, 204]];
    mats[GOLD] = shades(suitHex === LOOKS.color[0].hex ? [150, 88, 30] : [240, 190, 72]);
    if (shiny) { const R1 = [0.8, 0.62, 0.42, 0.2]; mats[SHELL] = polish(s, 0.3, 0.86, R1); mats[SHELL2] = polish(mix(s, [20, 16, 34], 0.5), 0.2, 0.9, R1); if (suitHex !== LOOKS.color[0].hex) mats[GOLD] = polish([236, 170, 46], 0, 1, [0.62, 0.44, 0.26, 0.1]); }      // Stoker's trim: one gold for every colour, but deep bronze-gold on Marigold
    if (suitHex === LOOKS.black.hex) { mats[SHELL2] = polish([26, 28, 35], 0, 0.95, [0.8, 0.62, 0.42, 0.2]); mats[GOLD] = polish([150, 160, 178], 0, 1, [0.66, 0.48, 0.3, 0.12]); }      // black armor, gunmetal faceplate
    P = { c: [], mode, shiny, acc: accHex, dead, glow: css(glow), hot: css(mix(glow, WHITE, dead ? 0 : 0.6)), soft: `rgba(${a[0]},${a[1]},${a[2]},0.3)`, rim: `rgba(${u[0]},${u[1]},${u[2]},${dead ? 0.3 : 0.85})` };
    for (let m = 0; m < NMAT; m++) for (let t = 0; t < TONES; t++) P.c.push(css(mode === 1 ? mix(mats[m][t], WHITE, 0.62) : dead ? mix(mats[m][t], COLD, 0.25) : mats[m][t]));
    if (palCache.size > 120) palCache.clear();
    palCache.set(key, P); return P;
  }
  const LX = -0.5, LY = 0.36, LZ = 0.787;                // light: upper left, towards the viewer
  const toneOf = (d) => { const t = floor((d + 0.42) * 4.4); return t < 0 ? 0 : t > 5 ? 5 : t; };

  // ================================================================ meshes
  // Convex solid from verts + faces. Edges are kept so the silhouette loop can be walked directly.
  function mesh(verts, faces, mats) {
    const n = verts.length, V = new Float64Array(n * 3); let cx = 0, cy = 0, cz = 0;
    verts.forEach((v, i) => { V[i * 3] = v[0]; V[i * 3 + 1] = v[1]; V[i * 3 + 2] = v[2]; cx += v[0] / n; cy += v[1] / n; cz += v[2] / n; });
    const F = [], N = [], M = [];
    faces.forEach((f, k) => {
      let nx = 0, ny = 0, nz = 0, mx = 0, my = 0, mz = 0;                          // Newell normal
      for (let i = 0; i < f.length; i++) { const a = verts[f[i]], b = verts[f[(i + 1) % f.length]]; nx += (a[1] - b[1]) * (a[2] + b[2]); ny += (a[2] - b[2]) * (a[0] + b[0]); nz += (a[0] - b[0]) * (a[1] + b[1]); mx += a[0]; my += a[1]; mz += a[2]; }
      const l = hypot(nx, ny, nz); if (l < 1e-7) return;
      nx /= l; ny /= l; nz /= l;
      if (nx * (mx / f.length - cx) + ny * (my / f.length - cy) + nz * (mz / f.length - cz) < 0) { f = f.slice().reverse(); nx = -nx; ny = -ny; nz = -nz; }
      F.push(f); N.push(nx, ny, nz); M.push(mats[k]);
    });
    const E = [], seen = new Map();
    F.forEach((f, k) => { for (let i = 0; i < f.length; i++) { const a = f[i], b = f[(i + 1) % f.length], q = seen.get(b * 4096 + a); if (q !== undefined) E.push(b, a, q, k); else seen.set(a * 4096 + b, k); } });
    const H = []; for (let k = 0; k < E.length; k += 4) { const a = E[k + 2] * 3, b = E[k + 3] * 3; if (N[a] * N[b] + N[a + 1] * N[b + 1] + N[a + 2] * N[b + 2] < 0.8) H.push(E[k], E[k + 1], E[k + 2], E[k + 3]); }      // hard creases, for polished highlights
    return { n, V, F, N: Float64Array.from(N), M, E, H, c: [cx, cy, cz] };
  }
  // Rings along an axis. ring = [along, front/back radius, side radius, front offset, side offset].
  // ax 'z': along = up, front = +x.   ax 'x': along = +x, front = +z.   mat(ringIndex, angle; 0 = front, + = right side)
  function loft(ax, n, rings, mat, o = {}) {
    const verts = [], faces = [], mats = [], e = 2 / (o.sq || 2), ph = o.ph === undefined ? PI / n : o.ph, mf = typeof mat === 'function' ? mat : () => mat;
    for (const [a, rf, rs, of = 0, os = 0] of rings) for (let i = 0; i < n; i++) {
      const t = ph + i / n * TAU, c = cos(t), s = sin(t), f = of + rf * sign(c) * Math.pow(abs(c), e), d = os + rs * sign(s) * Math.pow(abs(s), e);
      verts.push(ax === 'z' ? [f, d, a] : [a, d, f]);
    }
    const R = rings.length;
    for (let r = 0; r < R - 1; r++) for (let i = 0; i < n; i++) { const j = (i + 1) % n, t = wrap(ph + (i + 0.5) / n * TAU); faces.push([r * n + i, r * n + j, (r + 1) * n + j, (r + 1) * n + i]); mats.push(mf(r, t)); }
    faces.push([...Array(n).keys()]); mats.push(mf(-1, 0));
    faces.push([...Array(n).keys()].map((i) => (R - 1) * n + i)); mats.push(mf(R, 0));
    return mesh(verts, faces, mats);
  }
  const ball = (r, mat, n = 8) => loft('z', n, [[-r * 0.92, r * 0.4, r * 0.4], [-r * 0.45, r * 0.9, r * 0.9], [r * 0.3, r * 0.96, r * 0.96], [r * 0.85, r * 0.5, r * 0.5]], mat);
  // Hexahedron with a tapered top: centre, half sizes, top scale/shift.
  function box(cx, cy, cz, hx, hy, hz, mat, tx = 1, ty = 1, sx = 0, sy = 0) {
    const v = []; for (const z of [-1, 1]) for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { const k = z > 0; v.push([cx + x * hx * (k ? tx : 1) + (k ? sx : 0), cy + y * hy * (k ? ty : 1) + (k ? sy : 0), cz + z * hz]); }
    return mesh(v, [[0, 1, 2, 3], [4, 5, 6, 7], [0, 3, 7, 4], [1, 2, 6, 5], [0, 1, 5, 4], [3, 2, 6, 7]], Array(6).fill(mat));
  }
  // The same rings along any direction (dishes, rods, horns). Rings are round: [along, radius].
  function turned(o, d, rings, mat, n = 8) {
    const l = hypot(d[0], d[1], d[2]), X = [d[0] / l, d[1] / l, d[2] / l], h = abs(X[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1], y = [h[1] * X[2] - h[2] * X[1], h[2] * X[0] - h[0] * X[2], h[0] * X[1] - h[1] * X[0]], k = hypot(y[0], y[1], y[2]), Y = [y[0] / k, y[1] / k, y[2] / k], Z = [X[1] * Y[2] - X[2] * Y[1], X[2] * Y[0] - X[0] * Y[2], X[0] * Y[1] - X[1] * Y[0]];
    const m = loft('x', n, rings.map(([a, q]) => [a, q, q]), mat), V = []; for (let i = 0; i < m.n; i++) { const a = m.V[i * 3], b = m.V[i * 3 + 1], c = m.V[i * 3 + 2]; V.push([o[0] + X[0] * a + Y[0] * b + Z[0] * c, o[1] + X[1] * a + Y[1] * b + Z[1] * c, o[2] + X[2] * a + Y[2] * b + Z[2] * c]); }
    return mesh(V, m.F, m.M);
  }
  const rod = (a, b, r0, r1, mat, n = 6) => { const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]; return turned(a, d, [[0, r0], [hypot(d[0], d[1], d[2]), r1]], mat, n); };
  // Thin plate from a flat outline of 3D points, given thickness along `t`.
  function plate(pts, t, mat, edge = mat) {
    const n = pts.length, v = [...pts.map((p) => [p[0] - t[0], p[1] - t[1], p[2] - t[2]]), ...pts.map((p) => [p[0] + t[0], p[1] + t[1], p[2] + t[2]])];
    const f = [[...Array(n).keys()], [...Array(n).keys()].map((i) => i + n)], m = [mat, mat];
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; f.push([i, j, j + n, i + n]); m.push(edge); }
    return mesh(v, f, m);
  }

  // ================================================================ renderer
  // Frame: rotation m (row-major, columns = local axes) + origin o.
  const frames = Array.from({ length: 80 }, () => ({ m: new Float64Array(9), o: [0, 0, 0] })); let nf = 0;
  const frame = () => frames[nf++ % 80];
  function setBasis(f, X, Y, Z, o) { const m = f.m; m[0] = X[0]; m[3] = X[1]; m[6] = X[2]; m[1] = Y[0]; m[4] = Y[1]; m[7] = Y[2]; m[2] = Z[0]; m[5] = Z[1]; m[8] = Z[2]; f.o[0] = o[0]; f.o[1] = o[1]; f.o[2] = o[2]; return f; }
  function rodr(v, ux, uy, c, s) { const d = (ux * v[0] + uy * v[1]) * (1 - c); return [v[0] * c + uy * v[2] * s + ux * d, v[1] * c - ux * v[2] * s + uy * d, v[2] * c + (ux * v[1] - uy * v[0]) * s]; }
  // yaw about z, then tilt z towards the floor direction (tx, ty) by its length
  function bodyFrame(yaw, tx, ty, o) {
    const c = cos(yaw), s = sin(yaw), a = hypot(tx, ty); let X = [c, s, 0], Y = [-s, c, 0], Z = [0, 0, 1];
    if (a > 1e-4) { const ux = -ty / a, uy = tx / a, ca = cos(a), sa = sin(a); X = rodr(X, ux, uy, ca, sa); Y = rodr(Y, ux, uy, ca, sa); Z = rodr(Z, ux, uy, ca, sa); }
    return setBasis(frame(), X, Y, Z, o);
  }
  const at = (f, x, y, z) => { const m = f.m, o = f.o; return [o[0] + m[0] * x + m[1] * y + m[2] * z, o[1] + m[3] * x + m[4] * y + m[5] * z, o[2] + m[6] * x + m[7] * y + m[8] * z]; };
  const dirOf = (f, x, y, z) => { const m = f.m; return [m[0] * x + m[1] * y + m[2] * z, m[3] * x + m[4] * y + m[5] * z, m[6] * x + m[7] * y + m[8] * z]; };
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = (v) => { const l = hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
  const mixV = (a, b, k) => [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)];
  // limb frame: local x runs A -> B, local z leans towards `front`
  function limbFrame(A, B, front) { const X = norm(sub(B, A)); let Y = cross(front, X); if (hypot(Y[0], Y[1], Y[2]) < 1e-4) Y = [0, 1, 0]; Y = norm(Y); return setBasis(frame(), X, Y, cross(X, Y), A); }

  // One draw list per figure.
  const SX = new Float32Array(6000), SY = new Float32Array(6000), LP = new Uint16Array(6000), NEXT = new Int16Array(512), KEY = new Int16Array(4000);
  const items = []; let ni = 0; const order = [];
  const push = () => (items[ni] || (items[ni] = {}), items[ni++]);
  function put(me, f, bias = 0, gp = null) {               // gp: a gun's own colours instead of the robot's
    const it = push(); it.me = me; it.f = f; it.fn = null; it.bias = bias; it.gp = gp; it.halo = null;
  }
  const putAll = (list, f, bias = 0) => { for (const q of list) if (q.b === undefined) put(q, f, bias); else put(q.m, f, bias + q.b); };
  function putFn(fn, d) { const it = push(); it.me = null; it.fn = fn; it.d = d; it.halo = null; }
  const depth = (q) => q[1] + KY * q[2];

  const CUT = 65535, ENDS = [], CNT = new Int16Array(NMAT * TONES), HL = new Uint16Array(512);
  const loop = (c, it) => { let first = true; for (let k = it.l0; k < it.l1; k++) { const v = LP[k]; if (v === CUT) { c.closePath(); first = true; } else if (first) { c.moveTo(SX[v], SY[v]); first = false; } else c.lineTo(SX[v], SY[v]); } if (!first) c.closePath(); };
  // Parts that lie completely inside a bigger part add nothing to the figure's outline: skip them there.
  function buried() {
    for (let i = 0; i < ni; i++) {
      const it = items[i]; if (it.fn) continue; let a = 1e9, b = -1e9, c = 1e9, d = -1e9, one = true, ar = 0; it.in = false;
      for (let k = it.l0; k < it.l1; k++) { const v = LP[k]; if (v === CUT) { one = false; continue; } const x = SX[v], y = SY[v]; if (x < a) a = x; if (x > b) b = x; if (y < c) c = y; if (y > d) d = y; }
      it.x0 = a; it.x1 = b; it.y0 = c; it.y1 = d; it.one = one && it.l1 - it.l0 > 2;
      if (it.one) { let p = LP[it.l1 - 1]; for (let k = it.l0; k < it.l1; k++) { const v = LP[k]; ar += SX[p] * SY[v] - SX[v] * SY[p]; p = v; } } it.ar = ar;
    }
    for (let i = 0; i < ni; i++) {
      const s = items[i]; if (s.fn) continue;
      next: for (let j = 0; j < ni; j++) {
        const o = items[j]; if (o === s || o.fn || !o.one || o.in || o.x0 > s.x0 || o.x1 < s.x1 || o.y0 > s.y0 || o.y1 < s.y1 || abs(o.ar) <= abs(s.ar)) continue;
        const sg = o.ar > 0 ? 1 : -1;
        for (let k = s.l0; k < s.l1; k++) { const v = LP[k]; if (v === CUT) continue; const x = SX[v], y = SY[v]; let p = LP[o.l1 - 1]; for (let q = o.l0; q < o.l1; q++) { const w = LP[q]; if (((SX[w] - SX[p]) * (y - SY[p]) - (SY[w] - SY[p]) * (x - SX[p])) * sg < 0) continue next; p = w; } }
        s.in = true; break;
      }
    }
  }
  // The whole-figure outline is a fill of every part grown by the line width: the same picture as thick strokes for much less work.
  const QX = new Float64Array(64), QY = new Float64Array(64), RX = new Float64Array(6000), RY = new Float64Array(6000), RU = new Float64Array(6000), RV = new Float64Array(6000), RE = []; let nr = 0;
  const areaOf = (k0, k1) => { let ar = 0; for (let k = k0, p = LP[k1 - 1]; k < k1; k++) { const v = LP[k]; ar += SX[p] * SY[v] - SX[v] * SY[p]; p = v; } return ar; };
  function grow(it, tol) {                                 // the biggest loop is the outside; loops running the other way are holes and shrink
    let a = it.l0, top = 0; for (let k = it.l0; k <= it.l1; k++) if (k === it.l1 || LP[k] === CUT) { const ar = k > a ? areaOf(a, k) : 0; if (abs(ar) > abs(top)) top = ar; a = k + 1; }
    a = it.l0; for (let k = it.l0; k <= it.l1; k++) if (k === it.l1 || LP[k] === CUT) { growLoop(a, k, tol, top < 0); a = k + 1; }
  }
  const CLOTHS = []; let nc = 0;                           // cloth panels, four points each
  function growCloth(ox, oy, tol, nv, nl) {
    for (let i = 0; i < nc && nr < 5600; i++) { for (let j = 0; j < 4; j++) { const q = CLOTHS[i][j]; SX[nv + j] = ox + q[0]; SY[nv + j] = oy + q[1] * KY - q[2]; LP[nl + j] = nv + j; } growLoop(nl, nl + 4, tol, areaOf(nl, nl + 4) < 0); }
  }
  function growLoop(k0, k1, tol, flip) {                   // corner points with their outward directions, shared by both line widths
    let n = 0; for (let i = 0; i < k1 - k0 && n < 64; i++) { const v = LP[flip ? k1 - 1 - i : k0 + i], x = SX[v], y = SY[v]; if (!n || abs(x - QX[n - 1]) + abs(y - QY[n - 1]) > tol) { QX[n] = x; QY[n++] = y; } }
    while (n > 2 && abs(QX[0] - QX[n - 1]) + abs(QY[0] - QY[n - 1]) <= tol) n--;
    if (n < 3) return; const sg = 1; let ex = QX[0] - QX[n - 1], ey = QY[0] - QY[n - 1], l = sqrt(ex * ex + ey * ey) || 1, ax = ey / l * sg, ay = -ex / l * sg;
    for (let i = 0; i < n; i++) {
      const x = QX[i], y = QY[i], j = i + 1 === n ? 0 : i + 1; ex = QX[j] - x; ey = QY[j] - y; l = sqrt(ex * ex + ey * ey) || 1; const bx = ey / l * sg, by = -ex / l * sg, d = ax * bx + ay * by;
      let mx = ax + bx, my = ay + by, q = sqrt(mx * mx + my * my); if (q < 0.05) { mx = by; my = -bx; q = 1; }
      if ((ax * by - ay * bx) * sg < -0.02) { add(x, y, ax, ay); add(x, y, 0, 0); add(x, y, bx, by); }                // dent: keep both sides whole
      else if (d > 0.55) { const e = 1 / (1 + d); add(x, y, (ax + bx) * e, (ay + by) * e); }
      else { mx /= q; my /= q; add(x, y, ax, ay); if (d < 0) unit(x, y, ax + mx, ay + my); add(x, y, mx, my); if (d < 0) unit(x, y, bx + mx, by + my); add(x, y, bx, by); }      // sharp corner: round it off
      ax = bx; ay = by;
    }
    RE.push(nr);
  }
  const add = (x, y, u, v) => { RX[nr] = x; RY[nr] = y; RU[nr] = u; RV[nr++] = v; };
  const unit = (x, y, u, v) => { const l = sqrt(u * u + v * v) || 1; add(x, y, u / l, v / l); };
  let lineK = 1, standing = false;
  function fillGrown(ctx, w) { ctx.beginPath(); let k = 0; for (const e of RE) { ctx.moveTo(RX[k] + RU[k] * w, RY[k] + RV[k] * w); for (k++; k < e; k++) ctx.lineTo(RX[k] + RU[k] * w, RY[k] + RV[k] * w); ctx.closePath(); } ctx.fill(); }
  function flush(ctx, ox, oy, pal, ghost) {
    let nv = 0, nl = 0, nk = 0;
    for (let i = 0; i < ni; i++) {
      const it = items[i]; if (it.fn) continue;
      const me = it.me, m = it.f.m, o = it.f.o, V = me.V, N = me.N, F = me.F, E = me.E;
      it.v0 = nv; it.k0 = nk; it.l0 = nl; const mc = me.c;
      it.d = o[1] + m[3] * mc[0] + m[4] * mc[1] + m[5] * mc[2] + KY * (o[2] + m[6] * mc[0] + m[7] * mc[1] + m[8] * mc[2]) + it.bias;
      const x0 = ox + o[0], y0 = oy + o[1] * KY - o[2];
      const a0 = m[0], a1 = m[1], a2 = m[2], b0 = m[3] * KY - m[6], b1 = m[4] * KY - m[7], b2 = m[5] * KY - m[8];
      for (let k = 0; k < me.n; k++) { const x = V[k * 3], y = V[k * 3 + 1], z = V[k * 3 + 2]; SX[nv] = x0 + a0 * x + a1 * y + a2 * z; SY[nv++] = y0 + b0 * x + b1 * y + b2 * z; }
      // visibility n·(0, 1, KY) and light n·L, both taken back into local space
      const vx = m[3] + KY * m[6], vy = m[4] + KY * m[7], vz = m[5] + KY * m[8];
      const lx = LX * m[0] + LY * m[3] + LZ * m[6], ly = LX * m[1] + LY * m[4] + LZ * m[7], lz = LX * m[2] + LY * m[5] + LZ * m[8];
      for (let k = 0; k < F.length; k++) { const x = N[k * 3], y = N[k * 3 + 1], z = N[k * 3 + 2]; KEY[nk++] = x * vx + y * vy + z * vz > 1e-4 ? me.M[k] * TONES + toneOf(x * lx + y * ly + z * lz) : -1; }
      let cnt = 0; ENDS.length = 0;                       // silhouette = edges between a visible and a hidden face
      for (let k = 0; k < me.n; k++) NEXT[k] = -1;
      for (let k = 0; k < E.length; k += 4) { const p = KEY[it.k0 + E[k + 2]] >= 0, q = KEY[it.k0 + E[k + 3]] >= 0; if (p !== q) { const u = p ? E[k] : E[k + 1], w = p ? E[k + 1] : E[k]; if (NEXT[u] < 0) { NEXT[u] = w; ENDS.push(u); cnt++; } } }
      for (let i = 0; i < ENDS.length && cnt > 0; i++) {   // slightly bent plates can have more than one loop
        let k = ENDS[i]; if (NEXT[k] < 0) continue; if (nl > it.l0) LP[nl++] = CUT;
        while (k >= 0 && NEXT[k] >= 0) { LP[nl++] = it.v0 + k; const w = NEXT[k]; NEXT[k] = -1; k = w; cnt--; }
      }
      it.l1 = nl;
    }
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    // whole-figure outline: a thin accent rim, then ink
    const zoom = ctx.getTransform().a, big = standing ? 0.5 : zoom > 4 ? 0.55 : 1;       // finer lines when enlarged (locker preview)
    buried(); nr = 0; RE.length = 0; const tol = 0.45 / max(1, zoom); for (let i = 0; i < ni; i++) if (!items[i].fn && !items[i].in && nr < 5600) grow(items[i], tol); growCloth(ox, oy, tol, nv, nl);
    lineK = big; for (const [w, col] of [[(standing ? 1.45 : 1.7) * big, pal.rim], [1.1 * big, INK]]) { ctx.fillStyle = col; fillGrown(ctx, w); }
    if (ghost) { ghost.path = new Path2D(); for (let i = 0; i < ni; i++) if (!items[i].fn) loop(ghost.path, items[i]); }
    for (let i = 0; i < ni; i++) if (items[i].halo) { let d = 1e9; for (let j = items[i].halo[0]; j < items[i].halo[1]; j++) d = min(d, items[j].d); items[i].d = d - 0.01; }
    order.length = 0; for (let i = 0; i < ni; i++) order.push(items[i]); order.sort((a, b) => a.d - b.d);
    for (const it of order) {
      if (it.fn) { it.fn(ctx, ox, oy, pal); continue; }
      const me = it.me, F = me.F, k0 = it.k0, C = it.gp || pal.c;
      ctx.beginPath(); loop(ctx, it); ctx.strokeStyle = INK; ctx.lineWidth = standing ? 0.62 : 0.8; ctx.stroke();
      let gleam = 0; if (pal.shiny && !it.gp && !pal.dead && zoom > 0.9) for (let k = 0, E = me.H; k < E.length; k += 4) {      // bright line where two visible plates meet on the lit side
        const p = KEY[k0 + E[k + 2]], q = KEY[k0 + E[k + 3]]; if (p < 0 || q < 0 || p === q) continue; const mt = p / TONES | 0; if (mt !== SHELL && mt !== GOLD || max(p, q) % TONES < 5 || abs(p - q) < 1) continue; HL[gleam++] = it.v0 + E[k]; HL[gleam++] = it.v0 + E[k + 1];
      }
      let best = -1, n = 0; for (let a = 0; a < F.length; a++) { const key = KEY[k0 + a]; if (key >= 0) { const m = ++CNT[key]; if (m > n) { n = m; best = key; } } }
      if (best < 0) continue; for (let a = 0; a < F.length; a++) if (KEY[k0 + a] >= 0) CNT[KEY[k0 + a]] = 0;
      ctx.fillStyle = C[best]; ctx.fill();             // base coat in the commonest tone: hides hairline seams and saves drawing those faces
      for (let a = 0; a < F.length; a++) {
        const key = KEY[k0 + a]; if (key < 0 || key === best) continue;
        ctx.fillStyle = C[key]; ctx.beginPath();
        for (let b = a; b < F.length; b++) if (KEY[k0 + b] === key) { const f = F[b]; ctx.moveTo(SX[it.v0 + f[0]], SY[it.v0 + f[0]]); for (let j = 1; j < f.length; j++) ctx.lineTo(SX[it.v0 + f[j]], SY[it.v0 + f[j]]); ctx.closePath(); KEY[k0 + b] = -1; }
        ctx.fill();
      }
      if (gleam) { ctx.beginPath(); for (let k = 0; k < gleam; k += 2) { ctx.moveTo(SX[HL[k]], SY[HL[k]]); ctx.lineTo(SX[HL[k + 1]], SY[HL[k + 1]]); } ctx.strokeStyle = 'rgba(255,244,226,0.75)'; ctx.lineWidth = 0.3; ctx.stroke(); }
    }
  }

  // ================================================================ parts
  const front = (a, w) => abs(a) < w;
  // ---- heads. origin at the neck, x forward. `eyes` describes the face display: patches on an ellipse
  // (front radius, side radius, centre z, half height, eye angle, eye half width, slant, style)
  const discs = (y, z, r, m = METAL, g = GLOW) => [1, -1].flatMap((s) => [{ m: loft('z', 10, [[z - r, r * 0.6, 0.8, -0.6, s * y], [z - r * 0.5, r, 0.9, -0.6, s * y], [z + r * 0.5, r, 0.9, -0.6, s * y], [z + r, r * 0.6, 0.8, -0.6, s * y]], m), b: 0.3 }, { m: box(-0.6, s * (y + 0.9), z, 0.8, 0.25, 0.8, g), b: 0.7 }]);
  const FACEBAND = (lo, hi, w) => (r, a) => (r >= lo && r < hi && front(a, w) ? FACE : SHELL);
  // The angular gold faceplate: rows from chin to brow = [height, half width, front x, x at the edge]. visor(u, z) is a point on it (u -1..1).
  const VROWS = [[0.35, 1.35, 4.35, 3.9], [1.5, 1.95, 4.95, 4.15], [2.45, 2.2, 5.05, 4.2], [3.15, 3.15, 5, 3.55], [4.7, 3.4, 4.85, 3.4], [5.6, 3.55, 5.1, 3.4], [6.85, 3.2, 3.8, 2.5]], VCOL = [-1, -0.72, -0.3, 0, 0.3, 0.72, 1];
  const visorAt = (r, u, dip) => { const w = u * u, e = w * w; return [r[2] - (r[2] - r[3]) * (0.25 * w + 0.75 * e), u * r[1], r[0] - (dip ? 0.85 * (1 - min(1, abs(u) / 0.72)) : 0) + (dip ? 0.25 : 0)]; };
  const visor = (y, z) => { let i = 0; while (i < VROWS.length - 2 && z > VROWS[i + 1][0]) i++; const A = VROWS[i], B = VROWS[i + 1], k = clamp((z - A[0]) / (B[0] - A[0]), 0, 1), r = [z, lerp(A[1], B[1], k), lerp(A[2], B[2], k), lerp(A[3], B[3], k)], q = visorAt(r, clamp(y / r[1], -1, 1), false); q[0] += 0.06; return q; };
  function visorMesh() {
    const n = VCOL.length, m = VROWS.length, V = [], F = [], M = [], rim = []; VROWS.forEach((r, i) => VCOL.forEach((u) => V.push(visorAt(r, u, i === m - 1))));
    for (let i = 0; i < m - 1; i++) for (let j = 0; j < n - 1; j++) { F.push([i * n + j, i * n + j + 1, (i + 1) * n + j + 1, (i + 1) * n + j]); M.push(GOLD); }
    for (let j = 0; j < n; j++) rim.push(j); for (let i = 1; i < m; i++) rim.push(i * n + n - 1); for (let j = n - 2; j >= 0; j--) rim.push((m - 1) * n + j); for (let i = m - 2; i > 0; i--) rim.push(i * n);
    const base = V.length; for (const k of rim) V.push([V[k][0] - 0.9, V[k][1] * 0.96, V[k][2]]); rim.forEach((k, i) => { const j = (i + 1) % rim.length; F.push([k, rim[j], base + j, base + i]); M.push(GOLD); }); F.push(rim.map((_, i) => base + i)); M.push(GOLD);
    return mesh(V, F, M);
  }
  const HEADS = [
    // Scout: smooth egg, wide glossy face, small ear discs with a nub antenna
    () => ({ eyes: { rf: 5.05, rs: 4.75, z: 4.5, h: 1.5, a: 0.44, w: 0.2, slant: 0, of: 0.15 }, parts: [
      loft('z', 16, [[0, 2.6, 2.5], [0.9, 3.9, 3.6, 0.1], [2.2, 4.8, 4.4, 0.15], [4.6, 5.1, 4.8, 0.1], [6.7, 4.9, 4.7, 0], [8.3, 4, 3.9, -0.2], [9.5, 2.2, 2.2, -0.4]], FACEBAND(1, 4, 1.05)),
      ...discs(4.7, 4.8, 1.6), { m: box(-1, 5, 8, 0.35, 0.35, 2.4, METAL, 0.7, 0.7, -0.8), b: 0.2 }, { m: box(-1.9, 5, 10.7, 0.6, 0.6, 0.6, GLOW), b: 0.3 }] }),
    // Lynx: squared jaw with a chin guard, two short mechanical ears. Same eyes as his brother Courier
    () => ({ eyes: { rf: 5.05, rs: 4.75, z: 4.2, h: 1.05, a: 0.46, w: 0.28, slant: 0.1, of: 0.25 }, parts: [
      loft('z', 16, [[0, 2.9, 2.8, 0.5], [0.9, 4.4, 4, 0.5], [2.5, 5, 4.6, 0.3], [5.5, 5.1, 4.8, 0.1], [6.9, 4.8, 4.6, -0.1], [8.2, 3.8, 3.8, -0.4], [9, 2.4, 2.5, -0.6]], (r, a) => (r === 1 && front(a, 0.8) ? SHELL2 : r === 2 && front(a, 1.15) ? FACE : SHELL), { sq: 2.4 }),
      { m: plate([[4.9, -3.1, 5.9], [5.7, 0, 6.2], [4.9, 3.1, 5.9], [3.7, 3.3, 7.4], [4.2, 0, 7.9], [3.7, -3.3, 7.4]], [0.35, 0, 0.2], SHELL2), b: 1.4 },
      ...[1, -1].flatMap((s) => [{ m: turned([-0.8, s * 4.2, 4.4], [0, s, 0], [[0, 1.7], [0.7, 1.6]], METAL, 8), b: 0.3 }, { m: plate([[0.9, s * 4.5, 6.4], [-2.4, s * 4.7, 6.2], [-3.4, s * 5.1, 9.6], [-1.5, s * 5, 10.4]], [0.1, 0.5, 0.05], SHELL, SHELL2), b: 0.5 }, { m: plate([[-0.2, s * 5.1, 7], [-1.7, s * 5.2, 6.9], [-2.1, s * 5.5, 9.1]], [0, 0.25, 0], GLOW), b: 0.9 }])] }),
    // Monocle: round-backed head built around one big lens
    () => ({ eyes: { mono: true, x: 5.5, z: 4.7, r: 2.1 }, parts: [
      loft('z', 14, [[0, 2.6, 2.6], [1.2, 4, 4.1, -0.1], [3.4, 4.6, 4.8, -0.2], [6.2, 4.6, 4.8, -0.3], [8.4, 3.6, 3.8, -0.5], [9.4, 2, 2.2, -0.7]], (r) => (r === 0 ? SHELL2 : SHELL)),
      { m: loft('x', 14, [[3.4, 3.7, 3.7, 4.7], [4.9, 3.5, 3.5, 4.7], [5.3, 3, 3, 4.7]], (r) => (r < 1 ? SHELL2 : r === 1 ? METAL : FACE)), b: 1.4 },
      { m: plate([[1, 0, 8.6], [-1.5, 0, 11.6], [-6, 0, 11], [-4.6, 0, 6.6]], [0, 0.55, 0], SHELL2, GLOW), b: 0.6 }] }),
    // Courier Cap: brimmed cap over a wide single-bar smile of light
    () => ({ eyes: { rf: 4.75, rs: 4.45, z: 3.5, h: 1.05, a: 0.46, w: 0.3, slant: -0.15, of: 0.1 }, parts: [
      loft('z', 14, [[0, 2.5, 2.4], [0.9, 3.8, 3.5, 0.1], [2, 4.7, 4.4, 0.1], [5.6, 4.8, 4.6, 0], [6.4, 4.6, 4.5, 0]], FACEBAND(1, 3, 1.2)),
      { m: loft('z', 14, [[6.1, 5.1, 4.9, -0.1], [7.5, 5.2, 5, -0.2], [9.3, 4.4, 4.3, -0.5], [10.3, 2.6, 2.6, -0.8]], (r) => (r === 0 ? GLOW : CLOTH)), b: 0.8 },
      { m: plate([[3.2, -3.9, 7], [6.5, -2.7, 7], [7.3, 0, 7], [6.5, 2.7, 7], [3.2, 3.9, 7]], [0, 0, 0.35], CLOTH, CLOTH), b: 2 }, ...discs(4.6, 3.8, 1.2)] }),
    // Halo: small teardrop head with a ring of light floating behind it
    () => ({ halo: true, eyes: { rf: 4.6, rs: 4.2, z: 4.4, h: 1.7, a: 0.4, w: 0.13, slant: 0, of: 0.1 }, parts: [
      loft('z', 16, [[0, 2, 1.9], [1, 3.4, 3.1, 0.1], [2.6, 4.4, 4, 0.1], [4.8, 4.6, 4.3, 0], [7, 4.1, 3.9, -0.2], [9, 2.9, 2.8, -0.7], [10.8, 1.1, 1.1, -1.6]], FACEBAND(1, 4, 1))] }),
    // Nomad Hood: cloth cowl pulled over the face display
    () => ({ eyes: { rf: 5, rs: 4.2, z: 4.1, h: 1.05, a: 0.4, w: 0.2, slant: 0.35, of: 0.6 }, parts: [
      loft('z', 14, [[0.4, 2.8, 2.6, 0.4], [1.4, 4.2, 3.6, 0.5], [4.2, 5, 4.2, 0.5], [7, 4.4, 4, 0.2]], (r, a) => (front(a, 1.3) ? FACE : SHELL)),
      { m: loft('z', 14, [[-1.4, 4.6, 5.8, -1.2], [1.2, 4.6, 5.5, -1.3], [5, 4.9, 5.4, -1.2], [8.4, 4.7, 4.5, -0.9], [10.6, 3, 2.7, -2], [11.8, 0.9, 0.8, -4]], CLOTH), b: -1.7 },
      { m: plate([[4, -3.4, 6.9], [5.2, 0, 7.7], [4, 3.4, 6.9], [2.6, 3.4, 8.6], [2.6, 0, 9.8], [2.6, -3.4, 8.6]], [0.4, 0, 0.3], CLOTH), b: 1.6 }] }),
    // Pennant: flat-topped scout helm with a tall mast and flag
    () => ({ eyes: { rf: 5.25, rs: 4.95, z: 4.5, h: 0.85, slit: 0.95, of: 0.1 }, parts: [
      loft('z', 14, [[0, 2.7, 2.6], [1, 4.2, 4, 0.1], [2.6, 5.1, 4.8, 0.1], [6.2, 5.3, 5, 0], [7.4, 5, 4.8, 0], [8.6, 3.8, 3.6, -0.2]], (q, a) => (q === 2 && front(a, 1.2) ? FACE : q === 3 ? SHELL2 : SHELL)),
      { m: rod([-1.6, 5, 3.4], [-2.6, 5.4, 19], 0.6, 0.4, METAL), b: 0.4 }, { m: plate([[-2.3, 5.3, 18.6], [-2, 5.3, 12.8], [-6, 5.3, 14.2], [-11, 5.3, 15.4]], [0, 0.3, 0], SHELL, GLOW), b: 0.3 }, ...discs(4.9, 4.2, 1.3)] }),
    // Tufted Ears: broad round face, short wide ears set low
    () => ({ eyes: { rf: 5.1, rs: 5.5, z: 4, h: 1.5, a: 0.5, w: 0.24, slant: 0.25, of: 0.1 }, parts: [
      loft('z', 16, [[0, 2.6, 2.8], [0.9, 4, 4.4, 0.1], [2.4, 5, 5.6, 0.1], [5.4, 5, 5.5, 0], [7.4, 4.2, 4.6, -0.2], [8.8, 2.4, 2.8, -0.4]], FACEBAND(1, 3, 1.05)),
      ...[1, -1].flatMap((q) => [{ m: plate([[1.4, q * 1.8, 7.4], [-0.6, q * 6, 5], [-1.8, q * 8.2, 12.6]], [0.9, 0, 0.1], SHELL, SHELL2), b: 0.6 }, { m: plate([[1.7, q * 3.3, 7.7], [0.6, q * 5.6, 6.6], [-0.6, q * 7.2, 10.8]], [0.5, 0, 0], GLOW), b: 1.5 }])] }),
    // Mirrorface: long swept-back cranium behind a smooth mirror of a face
    () => ({ eyes: { flat: 5.6, a: 1.65, w: 0.6, z: 5, h: 1.7, slant: 0, tilt: 0 }, parts: [
      loft('x', 16, [[-11, 0.5, 0.5, 10], [-8, 1.9, 1.7, 9], [-4, 3.7, 3.4, 7], [0, 4.9, 4.3, 5.4], [2.8, 4.7, 4.2, 5]], (q) => (q === 0 ? GLOW : q === 1 ? SHELL2 : SHELL)),
      { m: loft('x', 16, [[2.6, 4.5, 4, 5], [4.4, 3.7, 3.3, 4.95], [5.4, 2, 1.8, 4.9]], FACE), b: 1.2 }] }),
    // Junkbox: an old monitor, mismatched eyes, bent aerial
    () => ({ eyes: { flat: 5.7, a: 2.1, w: 1.15, z: 4.9, h: 1.3, slant: 0, tilt: 0, sc: [1.25, 0.6] }, parts: [
      loft('z', 8, [[0, 3.6, 4.4], [0.6, 4.8, 5.8], [9, 4.8, 5.8], [9.7, 4, 5]], (q, a) => (abs(a) > 2.4 ? SHELL2 : SHELL), { sq: 9, ph: PI / 8 }),
      { m: box(4.7, 0, 4.9, 0.8, 4.7, 3.1, FACE), b: 1.6 }, { m: box(4.6, 0, 8.6, 0.9, 5.2, 0.6, METAL), b: 1.6 }, { m: box(-0.6, -6.2, 4.6, 1.8, 0.7, 1.8, METAL), b: 0.4 },
      { m: rod([-1, 3.4, 9.4], [-1.8, 4.6, 14], 0.45, 0.4, METAL), b: 0.4 }, { m: rod([-1.8, 4.6, 14], [-4.4, 7.6, 15.4], 0.4, 0.35, METAL), b: 0.4 }, { m: box(-4.6, 7.8, 15.6, 0.8, 0.8, 0.8, GLOW), b: 0.6 }] }),
    // Wide Brim: blade-cut hat over a single slit of light
    () => ({ eyes: { rf: 4.4, rs: 4, z: 3.3, h: 0.75, slit: 0.8, of: 0.2 }, parts: [
      loft('z', 12, [[0, 2.2, 2], [1, 3.6, 3.2, 0.2], [2.2, 4.3, 3.9, 0.2], [4.6, 4.3, 4, 0], [6.6, 4.1, 3.8, 0]], (q, a) => (q > 0 && front(a, 1.2) ? FACE : SHELL2)),
      { m: plate([[7, -1.6, 7.2], [7, 1.6, 7.2], [2.4, 8.4, 6.6], [-3, 8.6, 6.4], [-9.6, 2.2, 6.2], [-9.6, -2.2, 6.2], [-3, -8.6, 6.4], [2.4, -8.4, 6.6]], [0, 0, 0.4], SHELL, SHELL2), b: 1.4 },
      { m: loft('z', 12, [[7, 4.5, 4.2, -0.6], [8, 4.4, 4.1, -0.6], [11.4, 3.4, 2.8, -0.9], [12, 2.6, 1.9, -1]], (q) => (q === 0 ? GLOW : SHELL)), b: 2.6 }] }),
    // Lantern: a caged light under a little roof
    () => ({ eyes: { rf: 4.3, rs: 4.3, z: 4.8, h: 1.5, a: 0.42, w: 0.2, slant: 0, of: 0 }, parts: [
      { m: loft('z', 12, [[-0.2, 3.4, 3.4], [0.6, 5, 5], [1.8, 5, 5]], SHELL), b: -0.4 }, loft('z', 12, [[1.8, 4.1, 4.1], [2.6, 4.2, 4.2], [7, 4.2, 4.2], [7.8, 4.1, 4.1]], (q) => (q === 1 ? FACE : GLOW)),
      ...[0.95, 2.2, -0.95, -2.2].map((q) => ({ m: rod([cos(q) * 4.7, sin(q) * 4.7, 1.6], [cos(q) * 4.7, sin(q) * 4.7, 8], 0.5, 0.5, METAL), b: cos(q) > 0 ? 0.9 : 0.4 })),
      { m: loft('z', 12, [[7.6, 7, 7], [8.4, 6.8, 6.8], [11.4, 2.6, 2.6], [12.2, 1.2, 1.2], [13.6, 1, 1]], (q) => (q === 0 ? SHELL2 : SHELL)), b: 1.2 }, { m: ball(1, GLOW, 6), b: -99 }] }),
    // Tall Crest: a fan of plates from brow to nape
    () => ({ eyes: { rf: 5.3, rs: 4.6, z: 4.4, h: 0.95, a: 0.5, w: 0.34, slant: 0.4, of: 0.2 }, parts: [
      loft('z', 14, [[0, 2.4, 2.2, 0.4], [1, 4, 3.3, 0.5], [2.8, 5.1, 4.4, 0.3], [5.4, 5.2, 4.7, 0.1], [7.6, 4.4, 4.1, -0.2], [9, 2.6, 2.6, -0.4]], (q, a) => (q > 0 && q < 3 && front(a, 1) ? FACE : q === 1 ? SHELL2 : SHELL)),
      { m: plate([[4, 0, 7.6], [5, 0, 13.4], [1.4, 0, 17], [-4, 0, 17.6], [-8.6, 0, 14.4], [-9.4, 0, 8.6], [-6.4, 0, 3.4], [-3, 0, 6]], [0, 0.75, 0], SHELL, GLOW), b: 1 }, { m: plate([[3.4, 0, 8.4], [1, 0, 12.2], [-4, 0, 12.6], [-6.4, 0, 8.4], [-3, 0, 7]], [0, 1.05, 0], SHELL2), b: 1.2 }] }),
    // Antlers: slim head, two branching aerials
    () => ({ eyes: { rf: 5, rs: 4.1, z: 4.2, h: 1.3, a: 0.46, w: 0.17, slant: -0.3, of: 0.4 }, parts: [
      loft('z', 14, [[0, 2, 1.7, 0.9], [1, 3.8, 2.6, 0.9], [2.8, 4.9, 3.7, 0.4], [5.6, 4.7, 4.1, 0], [7.6, 3.8, 3.5, -0.3], [8.9, 2.2, 2.2, -0.6]], FACEBAND(1, 3, 0.95)),
      ...[1, -1].flatMap((q) => [[[-0.6, 2.6, 7.4], [-1.6, 5.4, 12.4], 0.75, 0.6], [[-1.6, 5.4, 12.4], [-3.4, 5.6, 18.4], 0.6, 0.3], [[-1.6, 5.4, 12.4], [0.6, 9.4, 15], 0.55, 0.3], [[-2.6, 5.5, 15.6], [-5.8, 8.4, 17.6], 0.45, 0.25]].map(([a, b, c, d], i) => ({ m: rod([a[0], q * a[1], a[2]], [b[0], q * b[1], b[2]], c, d, i ? SHELL : SHELL2), b: 0.5 })).concat([{ m: box(-3.4, q * 5.6, 18.6, 0.6, 0.6, 0.6, GLOW), b: 0.7 }, { m: box(0.6, q * 9.4, 15.2, 0.6, 0.6, 0.6, GLOW), b: 0.7 }]))] }),
    // Dish: big listening dish riding on one side
    () => ({ eyes: { rf: 4.9, rs: 4.6, z: 4, h: 1.2, a: 0.42, w: 0.26, slant: 0.1, of: 0.1 }, parts: [
      loft('z', 14, [[0, 2.5, 2.4], [1, 4, 3.8, 0.1], [2.6, 4.9, 4.6, 0.1], [5.4, 4.8, 4.6, 0], [7.2, 3.8, 3.7, -0.1], [8.2, 2.4, 2.4, -0.2]], FACEBAND(1, 3, 1.05)),
      { m: rod([-1.4, 2.4, 6.6], [-3.2, 4, 13.4], 0.9, 0.7, METAL), b: 0.3 }, { m: turned([-3.4, 4.1, 14], [0.62, 0.34, 0.75], [[-0.6, 1.3], [0.8, 4], [2.1, 5.8], [2.7, 5.8]], (q) => (q === 2 ? GLOW : q === 3 ? SHELL2 : SHELL), 14), b: 0.8 }, { m: rod([-1.6, 5.1, 16], [1, 6.6, 19], 0.4, 0.4, METAL), b: 2.6 }, { m: box(1.2, 6.7, 19.1, 0.8, 0.8, 0.8, GLOW), b: 3 }, ...discs(4.6, 4, 1.2).slice(2)] }),
    // Twin Lens: flat wide head behind two long scopes
    () => ({ eyes: { flat: 9.4, a: 2.9, w: 1.7, z: 4.9, h: 1.7, slant: 0, pow: 1 }, parts: [
      loft('z', 12, [[0, 2.6, 3], [0.9, 3.8, 5], [2.4, 4.2, 6], [6.8, 4.2, 6], [8.4, 3.2, 4.8]], (q) => (q === 1 ? SHELL2 : SHELL), { sq: 3.4 }),
      ...[1, -1].flatMap((q) => [{ m: loft('x', 12, [[2.6, 2.5, 2.5, 4.9, q * 2.9], [6, 2.4, 2.4, 4.9, q * 2.9], [6.6, 2.9, 2.9, 4.9, q * 2.9], [9.2, 2.8, 2.8, 4.9, q * 2.9]], (i) => (i === 0 ? METAL : i === 3 ? FACE : SHELL2)), b: 1.6 }]), { m: box(0, 0, 9, 2.6, 0.9, 1, SHELL2, 0.7, 0.7), b: 0.8 }] }),
    // Fishbowl: a glass globe with the lights on inside
    () => ({ eyes: { rf: 6.3, rs: 6.3, z: 5.7, h: 1.25, a: 0.32, w: 0.13, slant: 0, of: 0 }, parts: [
      { m: loft('z', 14, [[-0.9, 4.2, 4.4], [-0.2, 5.4, 5.6], [1, 5.4, 5.6], [1.6, 4.6, 4.8]], (q) => (q === 1 ? SHELL : METAL)), b: -0.8 },
      { m: loft('z', 16, [[0.8, 4.2, 4.2], [2.4, 5.8, 5.8], [4.6, 6.6, 6.6], [7.4, 6.5, 6.5], [9.8, 5.2, 5.2], [11.4, 3.2, 3.2], [12.1, 1.2, 1.2]], (q, a) => (abs(a) > 2.2 ? SHELL : GLASS)), b: 0.6 }, { m: loft('z', 8, [[11.6, 1.9, 1.9], [13, 1.7, 1.7], [13.4, 1, 1]], METAL), b: 1.4 }] }),
    // Topknot: smooth head, headband and a pinned bun
    () => ({ eyes: { rf: 4.9, rs: 4.5, z: 3.8, h: 0.6, a: 0.46, w: 0.3, slant: -0.1, of: 0.15 }, parts: [
      loft('z', 16, [[0, 2.4, 2.2, 0.1], [1, 3.9, 3.5, 0.2], [2.4, 4.7, 4.3, 0.2], [5, 4.9, 4.5, 0], [6.4, 4.7, 4.4, -0.1], [8.2, 3.5, 3.3, -0.4], [9.2, 1.8, 1.8, -0.6]], (q, a) => (q === 3 ? CLOTH : q > 0 && q < 3 && front(a, 1) ? FACE : SHELL)),
      { m: loft('z', 8, [[8.6, 1.3, 1.3, -1.4], [9.8, 1.4, 1.4, -1.6]], GLOW), b: 0.6 }, { m: loft('z', 10, [[9.6, 1.6, 1.6, -1.8], [11, 2.9, 2.9, -2], [13, 2.8, 2.8, -2.2], [14.4, 1.4, 1.4, -2.3]], SHELL2), b: 0.8 }, { m: rod([-2.1, -6.4, 13.6], [-2.1, 6.4, 10.4], 0.45, 0.45, METAL), b: 0.9 }, { m: box(-2.1, -6.6, 13.7, 0.7, 0.7, 0.7, GLOW), b: 1.2 },
      ...[1, -1].map((q) => ({ m: plate([[-4.4, q * 0.4, 6.2], [-4.4, q * 1.2, 5], [-9.6, q * 3.4, 0.4], [-10.4, q * 2, 2.4]], [0.1, 0.3, 0.1], CLOTH), b: 0.2 }))] }),
    // Steel Mask: close red helmet around a flat, angular gold faceplate: squared brow that dips in the middle, stepped cheeks, narrow jaw
    () => ({ eyes: { plate: visor }, parts: [
      loft('z', 18, [[0, 2.5, 2.4, 0.2], [0.7, 3.5, 3, 0.3], [2, 4.2, 3.7, 0.15], [3.6, 4.6, 4.2, 0], [5.4, 4.7, 4.4, -0.05], [6.8, 4.35, 4.15, -0.15], [7.8, 3.3, 3.25, -0.3], [8.3, 1.9, 1.9, -0.4]], (q, a) => (abs(a) > 2.6 && q < 3 ? SHELL2 : SHELL), { sq: 2.25 }),
      { m: visorMesh(), b: 1.4 }, ...[1, -1].map((s) => ({ m: turned([-0.7, s * 3.9, 4.3], [0, s, 0], [[0, 1.75], [0.5, 1.7], [0.65, 1.25]], (q) => (q === 0 ? SHELL2 : SHELL), 12), b: 0.4 }))] }),
  ];

  // ---- limbs. x runs down the bone, z = front/outside. Slim shells over a dark frame, ball joints between.
  const L1 = 10, L2 = 10, A1 = 8.2, A2 = 8;             // thigh, shin, upper arm, forearm
  const FOOT = (sole = FRAME) => loft('x', 8, [[-2.4, 1.1, 1.2, -1.5], [-1, 1.8, 1.6, -0.9], [1.4, 1.4, 1.8, -1.4], [4, 0.9, 1.9, -2], [5.7, 0.45, 1.2, -2.5]], (r, a) => (abs(a) > 2.4 ? sole : SHELL), { sq: 2.8 });
  const HAND = () => loft('x', 6, [[-0.7, 1.1, 1.1], [1, 1.5, 1.4], [2.6, 1, 1]], FRAME);
  const THIGH = (r = 1, m = SHELL) => [loft('x', 8, [[0, 1.2, 1.2], [L1, 1.1, 1.1]], FRAME), { m: loft('x', 10, [[1, 1.7 * r, 1.6 * r], [2.4, 2.45 * r, 2.2 * r, 0.2], [5.4, 2.25 * r, 2 * r, 0.25], [8.4, 1.5 * r, 1.4 * r, 0.2]], (q, a) => (abs(a) > 2.2 ? SHELL2 : m)), b: 0.2 }];
  const SHIN = (r = 1, band = false) => [loft('x', 8, [[0, 1, 1], [L2, 0.95, 0.95]], FRAME), { m: loft('x', 10, [[1, 1.5 * r, 1.4 * r, 0.1], [3, 2.2 * r, 1.9 * r, -0.4], [5, 1.95 * r, 1.7 * r, -0.2], [5.8, 1.85 * r, 1.6 * r, -0.1], [8.8, 1.3 * r, 1.25 * r, 0.1]], (q, a) => (q === 2 && band ? GLOW : abs(a) > 2.2 ? SHELL2 : SHELL)), b: 0.2 }];
  const UPPER = (m = SHELL2) => [loft('x', 8, [[0, 0.95, 0.95], [A1, 0.9, 0.9]], FRAME), { m: loft('x', 8, [[1.6, 1.3, 1.25], [3, 1.7, 1.6], [6.4, 1.3, 1.25]], m), b: 0.2 }];
  const FORE = (r = 1, band = true) => [loft('x', 8, [[0, 0.9, 0.9], [A2, 0.9, 0.9]], FRAME), { m: loft('x', 10, [[0.9, 1.3 * r, 1.2 * r], [2.4, 2 * r, 1.8 * r], [5, 1.75 * r, 1.6 * r], [5.8, 1.7 * r, 1.55 * r], [7.4, 1.3 * r, 1.25 * r]], (q) => (q === 2 && band ? GLOW : SHELL)), b: 0.2 }];
  const CAP = (r, m = SHELL, e = SHELL2) => loft('z', 10, [[-r * 0.6, r * 0.95, r * 0.8], [-r * 0.2, r * 1.02, r * 0.86], [r * 0.45, r * 0.8, r * 0.66], [r * 0.8, r * 0.35, r * 0.3]], (q) => (q === 0 ? e : m));

  // ---- chassis. chest frame: origin at the waist, x forward
  const SHY = 5.9, SHZ = 9.1;
  const WAIST = (m = METAL) => [0, 1, 2].map((i) => ({ m: loft('z', 10, [[-0.6 + i * 1.35, 1.9 + i * 0.1, 2.3 + i * 0.15], [0.1 + i * 1.35, 2.25 + i * 0.12, 2.8 + i * 0.2], [0.65 + i * 1.35, 1.9 + i * 0.1, 2.3 + i * 0.15]], i === 1 ? m : FRAME), b: -0.2 + i * 0.05 }));
  const CORE = (x, z, r = 1.5) => [{ m: loft('x', 10, [[x - 0.9, r + 0.55, r + 0.55, z], [x, r + 0.4, r + 0.4, z]], FRAME), b: 1.6 }, { m: loft('x', 10, [[x - 0.3, r, r, z], [x + 0.35, r * 0.7, r * 0.7, z]], GLOW), b: 2.2 }];
  const FRAMEROD = (len, q) => loft('x', 8, [[0, q, q], [len, q * 0.95, q * 0.95]], FRAME);
  const WRAPS = (len, r0, r1, m, alt = CLOTH) => [FRAMEROD(len, 1), ...[0, 1, 2, 3].map((i) => { const x = 1 + i * (len - 2) / 4, w = (len - 2) / 4, q = lerp(r0, r1, i / 3); return { m: loft('x', 8, [[x, q * 0.82, q * 0.78], [x + w * 0.5, q * 1.06, q], [x + w * 0.98, q * 0.8, q * 0.76]], i % 2 ? alt : m), b: 0.2 + i * 0.01 }; })];
  const PUFF = (z, rf, rs) => loft('z', 12, [[z, rf * 0.82, rs * 0.84], [z + 1.1, rf, rs], [z + 2.4, rf, rs], [z + 3.2, rf * 0.82, rs * 0.84]], (q, a) => (front(a, 0.3) ? SHELL2 : SHELL), { sq: 2.4 });
  const SHOULDERPLATE = () => loft('z', 8, [[-2, 2.9, 2.2], [0.4, 3.3, 2.9], [1.8, 2.8, 2.7], [2.2, 1.6, 1.6]], (q) => (q === 0 ? SHELL2 : SHELL), { sq: 3 });
  const EPAULETTE = () => loft('z', 12, [[-2.4, 3.5, 2.9], [-0.4, 3.3, 2.8], [0.8, 3.4, 2.9], [1.8, 2.4, 2], [2.2, 1.4, 1.2]], (q, a) => (q === 0 ? (floor((a + PI) * 1.9) % 2 ? CLOTH : SHELL2) : q === 1 ? GLOW : SHELL));
  const LEAFCAP = () => loft('z', 6, [[-3.4, 1.4, 0.8], [-1.2, 3, 2.2], [0.8, 2.7, 2], [3, 0.6, 0.5]], (q) => (q === 1 ? SHELL2 : SHELL));
  const HIPS = (m = SHELL) => loft('z', 12, [[-3, 1.6, 1.5], [-1.4, 2.5, 3], [0.4, 2.8, 3.8], [1.4, 2.3, 3.1]], (r, a) => (r > 0 && r < 3 ? m : FRAME), { sq: 2.3 });
  const CHEST = (mat, k = 1) => loft('z', 14, [[2.9, 2.1, 2.7], [4.4, 3.1 * k, 3.9, 0.2], [7.2, 3.8 * k, 5, 0.25], [9.4, 3.4 * k, 4.9, 0], [10.8, 2.2, 3.1, -0.2]], mat, { sq: 2.25 });
  // The two brothers, Courier and Duelist, come out of the same mould: squared shoulders, straight waist, and mother Tally's stamp.
  const BROHIPS = (m = SHELL) => loft('z', 12, [[-3, 1.7, 1.8], [-1.4, 2.5, 3], [0.4, 2.8, 3.4], [1.4, 2.6, 3.3]], (r) => (r > 0 && r < 3 ? m : FRAME), { sq: 2.5 });
  const BROWAIST = () => [0, 1, 2].map((i) => ({ m: loft('z', 10, [[-0.6 + i * 1.35, 2.2, 2.9 + i * 0.15], [0.1 + i * 1.35, 2.5, 3.3 + i * 0.2], [0.65 + i * 1.35, 2.2, 2.9 + i * 0.15]], i === 1 ? METAL : FRAME, { sq: 2.4 }), b: -0.2 + i * 0.05 }));
  const BROCHEST = (mat) => loft('z', 14, [[2.8, 2.4, 3.3], [4.3, 3.3, 4.6, 0.2], [7.2, 3.9, 5.6, 0.25], [9.6, 3.5, 5.5, 0], [10.9, 2.2, 3.4, -0.2]], mat, { sq: 2.5 });
  const BROCAP = (m = SHELL, e = SHELL2) => loft('z', 10, [[-2, 2.6, 2.2], [-1, 2.95, 2.5], [1, 2.75, 2.35], [2, 1.6, 1.4]], (q) => (q === 0 ? e : m), { sq: 2.8 });
  const STAMP = [3.75, 2.75, 8.35];
  const SUITS = [
    // Runner: clean teardrop shell, single core
    () => ({ pelvis: [HIPS()], chest: [...WAIST(), CHEST((r, a) => (abs(a) > 2.3 ? SHELL2 : SHELL)), ...CORE(4, 7)], cap: [CAP(2.5), CAP(2.5)], thigh: THIGH(), shin: SHIN(1, true), upper: UPPER(), fore: FORE() }),
    // Filament: shell cut away, light running through the frame
    () => ({ pelvis: [HIPS(SHELL2), { m: loft('z', 10, [[-0.6, 2.9, 3.7], [0.1, 2.95, 3.9]], GLOW), b: 0.4 }], chest: [...WAIST(GLOW), loft('z', 14, [[2.9, 2.1, 2.9], [4.6, 2.9, 4, 0.1], [5.3, 3.1, 4.3, 0.1], [7.3, 3.4, 4.6, 0.1], [8, 3.4, 4.7], [9.8, 2.9, 4.4, -0.1], [10.8, 1.9, 2.8, -0.2]], (r, a) => (r === 1 || r === 3 ? GLOW : r > 3 ? SHELL : FRAME), { sq: 2.2 })],
      cap: [ball(2.25, GLOW), ball(2.25, GLOW)], thigh: [loft('x', 8, [[0, 1.2, 1.2], [L1, 1.1, 1.1]], GLOW), { m: loft('x', 8, [[1.2, 1.6, 1.6], [2, 2, 1.9], [4, 1.9, 1.8]], SHELL), b: 0.2 }, { m: loft('x', 8, [[5.2, 1.8, 1.7], [8.4, 1.4, 1.3]], SHELL2), b: 0.2 }], shin: [loft('x', 8, [[0, 1, 1], [L2, 0.95, 0.95]], GLOW), { m: loft('x', 8, [[1, 1.5, 1.4], [2.6, 1.9, 1.7, -0.3], [4.4, 1.7, 1.6, -0.2]], SHELL), b: 0.2 }, { m: loft('x', 8, [[5.6, 1.6, 1.5], [8.8, 1.2, 1.2]], SHELL2), b: 0.2 }],
      upper: [loft('x', 8, [[0, 0.95, 0.95], [A1, 0.9, 0.9]], GLOW), { m: loft('x', 8, [[2.4, 1.5, 1.4], [6, 1.3, 1.25]], SHELL2), b: 0.2 }], fore: FORE() }),
    // Fencer: high collar, buttoned plastron, one big guard shoulder and guard glove
    () => ({ stamp: STAMP, pelvis: [BROHIPS(SHELL2), { m: loft('z', 12, [[0.2, 2.95, 3.6], [1.4, 2.85, 3.5]], METAL, { sq: 2.4 }), b: 0.4 }, { m: box(2.9, 0, 0.8, 0.4, 0.9, 0.7, GLOW), b: 1.2 }], chest: [...BROWAIST(), BROCHEST((r, a) => (a < -0.35 && a > -2.3 ? SHELL2 : SHELL)), { m: loft('x', 8, [[3.6, 1.25, 1.25, 6.2], [4.4, 1.05, 1.05, 6.2]], FRAME), b: 1.6 }, { m: loft('x', 8, [[4, 0.95, 0.95, 6.2], [4.6, 0.7, 0.7, 6.2]], GLOW), b: 2.2 },
      { m: loft('z', 12, [[9.9, 3, 3.9, -0.2], [12.4, 3.4, 4.3, -0.7]], (r, a) => (r > 0 ? FRAME : SHELL), { sq: 2.4 }), b: -1.4 }], cap: [loft('z', 10, [[-3.4, 3, 2.4], [-2.7, 3.4, 2.8], [0.6, 3.2, 2.7], [2.2, 1.8, 1.6]], (r) => (r === 0 ? GLOW : SHELL), { sq: 3 }), BROCAP(SHELL)], thigh: THIGH(), shin: SHIN(), upper: UPPER(), fore: FORE(1.1), foreR: FORE() }),
    // Satchel: messenger strap, pouch and a cloth wrap
    () => ({ stamp: STAMP, pelvis: [BROHIPS(), { m: loft('z', 10, [[-0.9, 2.9, 3.6], [0.5, 2.95, 3.7]], CLOTH, { sq: 2.4 }), b: 0.4 }, { m: box(-0.8, 5, -1.9, 2.3, 1.2, 2, SHELL2, 0.9, 0.9), b: 0.9 }, { m: box(-0.8, 5.4, -0.4, 2.5, 1.2, 0.7, CLOTH), b: 1.3 }], chest: [...BROWAIST(), BROCHEST((r, a) => (abs(a) > 2.3 ? SHELL2 : SHELL)),
      { m: plate([[3, 4.6, 3.6], [4.4, 1.6, 5], [4.1, -2.4, 9.6], [2.4, -3.6, 11], [2.2, -2.2, 11.4], [4.3, -0.4, 9.4], [4.6, 3, 5.4]], [0.35, 0, 0], CLOTH), b: 1.8 }, { m: loft('x', 8, [[3.4, 0.9, 0.9, 5.4, -1.8], [4.3, 0.7, 0.7, 5.4, -1.8]], GLOW), b: 2 }], cap: [BROCAP(CLOTH), BROCAP()], thigh: THIGH(), shin: SHIN(), upper: UPPER(), fore: FORE() }),
    // Poncho: short cloth drape over the shoulders, simulated panels
    () => ({ drape: { on: 'chest', a0: 0, a1: TAU, n: 14, k: 1, b: 3.4, mat: SHELL, lining: SHELL2, rows: [[3.2, 5.4, 10.2, 0], [6.2, 9.4, (c, s, i) => lerp(0, 2.8, abs(s)) - (c < 0 ? 2.4 : 0) + (i % 2 ? 0.7 : -0.7), 0.6]] }, pelvis: [HIPS(), { m: box(2.9, 0, 0, 0.5, 1.1, 0.8, GLOW), b: 1 }], chest: [...WAIST(), CHEST(SHELL2), { m: loft('z', 12, [[9.4, 3.9, 5.2, -0.1], [11, 3.2, 3.9, -0.1], [12.6, 3.3, 3.6, -0.3]], SHELL), b: 1.8 }], cap: [ball(1.8, FRAME), ball(1.8, FRAME)], thigh: THIGH(1, SHELL2), shin: SHIN(1, true), upper: UPPER(), fore: FORE() }),
    // Cable Runner: two-tone socks and gloves, knee guards
    () => ({ pelvis: [HIPS(SHELL2), ...[1, -1].map((q) => ({ m: box(-0.2, q * 3.7, -1, 1.8, 0.7, 1.9, SHELL, 1, 1.1, 0, -q * 0.2), b: 0.5 }))], chest: [...WAIST(), CHEST((q, a) => (abs(a) > 1.5 ? SHELL2 : SHELL)), ...CORE(4, 7, 1.1), ...[1, -1].map((q) => ({ m: box(3.2, q * 2.9, 9.2, 0.9, 1.1, 0.4, GLOW), b: 1.6 }))], cap: [CAP(2.4), CAP(2.4)],
      thigh: THIGH(), shin: [...SHIN(1.08).map((q) => q), { m: box(0.6, 0, 1.9, 1.7, 1.5, 0.7, SHELL2, 0.6, 0.7), b: 0.9 }], upper: UPPER(SHELL), fore: [FRAMEROD(A2, 0.9), { m: loft('x', 10, [[0.9, 1.3, 1.2], [2.6, 2.1, 1.9], [6.6, 1.8, 1.7], [7.4, 1.4, 1.3]], SHELL2), b: 0.2 }] }),
    // Ribbon Silhouette: hourglass shell, petal hips, bell cuffs
    () => ({ pelvis: [loft('z', 12, [[-3, 1.5, 1.4], [-1.4, 2.4, 2.8], [0.4, 2.3, 2.9], [1.4, 1.7, 2.1]], SHELL2), ...[0.6, -0.6, 1.9, -1.9, 3.1].map((q) => { const c = cos(q), d = sin(q), p = (r, w, z) => [c * r - d * w, d * r + c * w, z]; return { m: plate([p(2.2, -1.2, 1), p(2.2, 1.2, 1), p(5, 2, -3.4), p(6, 0, -6.6), p(5, -2, -3.4)], [c * 0.3, d * 0.3, 0.1], SHELL, SHELL2), b: 0.9 }; })],
      chest: [loft('z', 12, [[-0.8, 1.6, 2], [1.4, 1.5, 1.8], [3.6, 1.9, 2.4]], SHELL2), CHEST((q) => (q === 3 ? SHELL2 : SHELL), 0.86), { m: loft('x', 8, [[3, 0.6, 0.6, 6], [3.9, 0.5, 0.5, 6]], GLOW), b: 2 }, { m: loft('z', 10, [[9.8, 2.3, 2.9, -0.1], [11.6, 1.7, 1.8, 0]], GLOW), b: 0.6 }], cap: [ball(1.9, SHELL), ball(1.9, SHELL)],
      thigh: THIGH(0.84), shin: [FRAMEROD(L2, 0.9), { m: loft('x', 10, [[1, 1.1, 1.1], [4, 1.5, 1.4], [8, 2.7, 2.5], [9.4, 2.9, 2.7]], (q) => (q === 2 ? SHELL2 : SHELL)), b: 0.2 }], upper: UPPER(SHELL), fore: [FRAMEROD(A2, 0.8), { m: loft('x', 10, [[0.8, 1, 1], [4, 1.4, 1.4], [7.2, 3, 2.8]], (q) => (q === 2 ? GLOW : SHELL)), b: 0.2 }] }),
    // Patchwork: nothing matches, everything works
    () => ({ pelvis: [HIPS(FRAME), { m: box(2.4, 0, -1.4, 0.7, 2, 2.2, SHELL, 1, 1.2), b: 0.7 }, { m: loft('z', 10, [[0, 3, 3.9], [1.2, 3, 3.9]], CLOTH), b: 0.4 }, { m: box(-0.4, 4.6, -1.2, 1.7, 1, 1.6, METAL), b: 0.8 }],
      chest: [...WAIST(FRAME), CHEST((q, a) => (a > 0.3 ? (q === 2 ? SHELL2 : SHELL) : a < -1.6 ? METAL : q === 1 ? CLOTH : SHELL), 1.12), { m: plate([[4.6, 0.6, 5], [4.8, 3, 5.6], [4.2, 3.4, 8.6], [4.4, 0.8, 8.2]], [0.35, 0, 0], METAL), b: 2 }, ...CORE(4.4, 6.6, 1).map((q) => ({ m: q.m, b: q.b + 0.6 }))],
      cap: [loft('z', 10, [[-3.6, 3.9, 3.1], [-2.6, 4.2, 3.3], [1.2, 3.9, 3.1], [3, 1.8, 1.4]], (q) => (q === 0 ? SHELL2 : METAL), { sq: 2.8 }), ball(1.9, CLOTH)], thigh: THIGH(1.05), thighR: THIGH(0.95, METAL), shin: SHIN(1.12), shinR: [FRAMEROD(L2, 1), ...[1.4, 3.4, 5.4, 7.4].map((x, i) => ({ m: loft('x', 8, [[x, 1.5, 1.4], [x + 0.9, 1.9, 1.8], [x + 1.8, 1.4, 1.3]], i % 2 ? SHELL : CLOTH), b: 0.2 }))],
      upper: UPPER(METAL), upperR: UPPER(SHELL), fore: [FRAMEROD(A2, 0.9), { m: loft('x', 8, [[0.8, 1.6, 1.5], [2, 2.6, 2.4], [6.4, 2.6, 2.4], [7.6, 1.8, 1.7]], (q) => (q === 0 ? GLOW : SHELL), { sq: 3 }), b: 0.2 }], foreR: FORE(0.95) }),
    // Longcoat: sharp shoulders, high collar, coat to the calves
    () => ({ drape: { on: 'pel', a0: 0.42, a1: TAU - 0.42, n: 12, k: 1, mat: SHELL, lining: CLOTH, rows: [[3.2, 4.1, 1.4, 0], [4.6, 5.4, -6.5, 0], [6.4, 7.2, -14.6, -0.6]] }, pelvis: [HIPS(FRAME), { m: loft('z', 12, [[0.6, 3.2, 4.1], [1.9, 3, 3.9]], SHELL2), b: 0.9 }, { m: box(3.2, 0, 1.2, 0.5, 1, 0.8, GLOW), b: 1.8 }],
      chest: [loft('z', 12, [[-0.4, 2.7, 3.6], [1.6, 2.6, 3.4], [4, 3.1, 4.2]], (q, a) => (front(a, 0.5) ? FRAME : SHELL)), CHEST((q, a) => (front(a, 0.42) ? FRAME : SHELL), 1.05), ...[1, -1].map((q) => ({ m: plate([[4.1, q * 0.4, 3.6], [4.5, q * 1.6, 4.4], [4.3, q * 3.8, 9.4], [2.6, q * 2.6, 11.2]], [0.35, 0, 0.1], CLOTH), b: 1.8 })), { m: loft('z', 12, [[9.8, 2.8, 3.6, -0.6], [14, 3.8, 4.6, -1.8]], (q, a) => (q > 0 ? FRAME : SHELL)), b: -1.6 }],
      cap: [SHOULDERPLATE(), SHOULDERPLATE()], thigh: THIGH(0.92, SHELL2), shin: SHIN(1.05).map((q, i) => (i ? { m: loft('x', 10, [[0.6, 2, 1.9], [2.4, 2.5, 2.2], [8.8, 1.5, 1.4]], (j) => (j === 0 ? METAL : SHELL2)), b: 0.2 } : q)), upper: UPPER(SHELL), fore: [FRAMEROD(A2, 0.9), { m: loft('x', 10, [[0.6, 1.5, 1.4], [4.4, 1.9, 1.8], [4.8, 2.6, 2.4], [7, 2.8, 2.6]], (q) => (q >= 2 ? CLOTH : SHELL)), b: 0.2 }] }),
    // Keeper Robe: floor-length robe, wide sleeves, rope sash
    () => ({ drape: { on: 'pel', a0: 0.16, a1: TAU - 0.16, n: 14, k: 0.75, mat: SHELL, lining: SHELL2, rows: [[2.9, 3.6, 1.4, 0], [4.2, 4.9, -7.5, 0], [5.6, 6.2, -17.6, 0]] }, pelvis: [HIPS(SHELL2), { m: loft('z', 12, [[0.4, 3.1, 3.9], [2.2, 2.9, 3.7]], CLOTH), b: 0.9 }, { m: plate([[3.1, 1, 1], [3.2, 2.2, 0.8], [4.4, 2.4, -7], [4.3, 1.2, -7.4]], [0.25, 0, 0], CLOTH, GLOW), b: 2.6 }],
      chest: [loft('z', 12, [[0, 2.7, 3.5], [3.8, 3, 4]], SHELL), CHEST(SHELL, 1.02), ...[1, -1].map((q) => ({ m: plate([[3.8, -q * 1, 3.4], [4.2, q * 0.4, 3.8], [3.9, q * 3.2, 10], [2.8, q * 1.8, 11.4]], [0.3, 0, 0], CLOTH), b: 1.6 + q * 0.1 })), { m: loft('z', 12, [[9.4, 3.3, 4.8, -0.2], [11.6, 2.8, 3.2, -0.2]], SHELL2), b: 0.7 }], cap: [CAP(2.6, SHELL, SHELL), CAP(2.6, SHELL, SHELL)],
      thigh: THIGH(0.9, SHELL2), shin: SHIN(0.95), upper: [FRAMEROD(A1, 0.95), { m: loft('x', 10, [[0.6, 1.8, 1.7], [7.4, 2.1, 2]], SHELL), b: 0.2 }], fore: [FRAMEROD(A2, 0.9), { m: loft('x', 10, [[-0.4, 1.9, 1.8], [4, 2.6, 2.3, -0.3], [6.6, 3.9, 3, -0.9]], (q) => (q === 2 ? SHELL2 : SHELL)), b: 0.2 }] }),
    // Parade Cape: buttoned tunic, fringed shoulders, tall boots
    () => ({ pelvis: [HIPS(SHELL2), { m: loft('z', 12, [[-0.4, 3, 4], [0.9, 3, 4]], CLOTH), b: 0.5 }, { m: box(3.1, 0, 0.2, 0.4, 0.9, 0.9, GLOW), b: 1.5 }], chest: [...WAIST(), CHEST((q, a) => (front(a, 0.55) ? CLOTH : SHELL), 1.04), ...[4.8, 6.6, 8.4].flatMap((z) => [1, -1].map((q) => ({ m: box(3.9, q * 1.5, z, 0.5, 0.45, 0.45, GLOW), b: 2 }))), { m: loft('z', 12, [[10, 2.6, 3.1, -0.1], [12.4, 2.4, 2.6, 0]], CLOTH), b: 0.6 }],
      cap: [EPAULETTE(), EPAULETTE()], thigh: THIGH(0.96, CLOTH), shin: [FRAMEROD(L2, 1), { m: loft('x', 10, [[-0.4, 2.7, 2.5, 0.2], [1.4, 2.5, 2.3], [4.6, 2.2, 1.9, -0.2], [8.8, 1.5, 1.4]], (q) => (q === 0 ? GLOW : SHELL)), b: 0.2 }], upper: UPPER(SHELL), fore: [FRAMEROD(A2, 0.9), { m: loft('x', 10, [[0.6, 1.3, 1.2], [3.6, 1.7, 1.6], [4, 2.4, 2.2], [6.8, 2.2, 2]], (q) => (q >= 2 ? CLOTH : SHELL)), b: 0.2 }] }),
    // Wrapped Limbs: cloth bindings and leaf plates
    () => ({ pelvis: [HIPS(SHELL2), ...[0, 1.3, -1.3, 2.5, -2.5].map((q, i) => { const c = cos(q), d = sin(q), p = (e, w, z) => [c * e - d * w, d * e + c * w, z]; return { m: plate([p(3, -1.5, 0.8), p(3, 1.5, 0.8), p(4.6, 1.7, -4), p(4.8, 0, -6.4 - (i % 2) * 1.6), p(4.6, -1.7, -4)], [c * 0.25, d * 0.25, 0], i % 2 ? SHELL : CLOTH), b: 0.9 }; })],
      chest: [...WAIST(CLOTH), CHEST((q, a) => (q % 2 ? SHELL : SHELL2)), ...[1, -1].flatMap((q) => [{ m: plate([[3.6, q * 0.4, 6], [3.8, q * 3.4, 8], [2, q * 4.6, 11.4], [3.4, q * 1.4, 9.6]], [0.4, 0, 0.1], SHELL), b: 1.7 }]), ...CORE(3.9, 5.2, 0.8)],
      cap: [LEAFCAP(), LEAFCAP()], thigh: WRAPS(L1, 2.3, 1.5, SHELL2), shin: WRAPS(L2, 2, 1.35, SHELL), upper: WRAPS(A1, 1.6, 1.3, SHELL2), fore: WRAPS(A2, 1.9, 1.4, SHELL) }),
    // Twin Cable Harness: crossed straps, chest box, thigh pouch
    () => ({ pelvis: [HIPS(), { m: loft('z', 10, [[-0.8, 3, 3.9], [0.4, 3, 4]], SHELL2), b: 0.4 }], chest: [...WAIST(), CHEST((q, a) => (abs(a) > 2.3 ? SHELL2 : SHELL)), ...[1, -1].map((q) => ({ m: plate([[3.2, q * 3.6, 3.8], [3.9, q * 2.2, 3.8], [4, -q * 2.8, 9.8], [2.8, -q * 3.8, 10]], [0.3, 0, 0], SHELL2), b: 1.6 })), { m: box(4.2, 0, 6.7, 1, 1.9, 1.6, METAL, 0.85, 0.85), b: 2.4 }, { m: box(5.2, 0, 6.7, 0.25, 1.2, 0.8, GLOW), b: 3 }],
      cap: [CAP(2.5, SHELL2, SHELL), CAP(2.5, SHELL2, SHELL)], thigh: [...THIGH(), { m: loft('x', 10, [[3.4, 2.7, 2.5, 0.2], [4.6, 2.7, 2.5, 0.2]], SHELL2), b: 0.4 }], thighR: [...THIGH(), { m: box(4.4, 2.6, 0.2, 2, 0.8, 1.5, SHELL2), b: 0.7 }], shin: SHIN(), upper: UPPER(SHELL), fore: FORE(1.1) }),
    // Padded Vest: stacked quilted rings, slim dark limbs, big gloves
    () => ({ pelvis: [HIPS(SHELL2), { m: box(-0.4, -4.4, -1.4, 1.6, 1, 1.9, METAL), b: 0.8 }], chest: [PUFF(0, 3.4, 4.4), PUFF(3, 4.2, 5.4), PUFF(6, 4.6, 5.9), { m: PUFF(8.8, 4, 5), b: 0.2 }, { m: loft('z', 12, [[11, 3, 3.6], [13, 3.4, 4, -0.3]], SHELL2), b: -0.4 }, ...[2, 5, 8].map((z) => ({ m: box(4.6, 0, z, 0.5, 0.5, 0.8, GLOW), b: 1.8 }))],
      cap: [loft('z', 10, [[-2.8, 2.9, 2.5], [-1, 3.6, 3], [1.4, 3.2, 2.7], [2.6, 1.6, 1.4]], SHELL), loft('z', 10, [[-2.8, 2.9, 2.5], [-1, 3.6, 3], [1.4, 3.2, 2.7], [2.6, 1.6, 1.4]], SHELL)], thigh: THIGH(0.95, SHELL2), shin: SHIN(1.05, true), upper: UPPER(), fore: [FRAMEROD(A2, 0.9), { m: loft('x', 10, [[2, 1.4, 1.3], [3.4, 2.4, 2.2], [6.6, 2.5, 2.3], [7.8, 1.8, 1.7]], (q) => (q === 0 ? GLOW : CLOTH)), b: 0.2 }] }),
    // Diving Shell: round barrel body, ring collar, bellows joints
    () => ({ pelvis: [loft('z', 12, [[-3, 1.8, 1.8], [-1.4, 3, 3.6], [0.6, 3.4, 4.2], [1.4, 3, 3.8]], SHELL2)], chest: [loft('z', 14, [[-0.4, 2.8, 3.6], [1.6, 4.2, 5.2], [5, 5, 6.1], [8.2, 4.5, 5.6], [10.6, 2.8, 3.6]], (q, a) => (q === 1 && abs(a) > 0.7 ? SHELL2 : SHELL)), { m: loft('x', 12, [[4, 2.6, 2.6, 5], [5.2, 2.4, 2.4, 5]], METAL), b: 1.8 }, { m: loft('x', 12, [[5, 1.8, 1.8, 5], [5.7, 1.2, 1.2, 5]], GLOW), b: 2.6 }, { m: loft('z', 14, [[10, 4.2, 4.6], [11.6, 4.2, 4.6]], METAL), b: 0.6 }],
      cap: [loft('z', 10, [[-2.4, 2.8, 2.4], [-1.4, 3.1, 2.6], [1, 2.8, 2.4], [2.2, 1.6, 1.4]], (q) => (q === 0 ? METAL : SHELL)), loft('z', 10, [[-2.4, 2.8, 2.4], [-1.4, 3.1, 2.6], [1, 2.8, 2.4], [2.2, 1.6, 1.4]], (q) => (q === 0 ? METAL : SHELL))], thigh: WRAPS(L1, 2.5, 2.1, SHELL2, SHELL2), shin: [FRAMEROD(L2, 1.1), { m: loft('x', 10, [[1, 1.8, 1.7], [4, 2.2, 2], [7, 2.8, 2.6], [9, 2.7, 2.5]], (q) => (q === 0 ? SHELL2 : SHELL)), b: 0.2 }], upper: WRAPS(A1, 1.9, 1.7, SHELL2, SHELL2), fore: [FRAMEROD(A2, 0.9), { m: loft('x', 10, [[0.8, 1.7, 1.6], [3, 2.1, 2], [6, 2.4, 2.2], [7, 2.6, 2.4], [7.8, 2.2, 2]], (q) => (q === 2 ? METAL : SHELL)), b: 0.2 }] }),
    // Sash and Wraps: crossed jacket, wide sash, flared trousers
    () => ({ pelvis: [HIPS(SHELL2), { m: loft('z', 12, [[-0.8, 3.1, 4], [1.6, 2.9, 3.8]], CLOTH), b: 0.6 }, ...[0.6, 2].map((y, i) => ({ m: plate([[3, -y, 0.4], [3, -y - 1.3, 0.2], [4.4, -y - 2.2 - i, -7.4 + i * 1.6], [4.4, -y - 0.6 - i, -8 + i * 1.6]], [0.25, 0, 0], CLOTH, SHELL2), b: 1.8 }))],
      chest: [loft('z', 12, [[0, 2.5, 3.3], [3.8, 2.8, 3.7]], SHELL), CHEST(SHELL), { m: plate([[3.6, 2.6, 2.4], [4.1, 0.8, 3.2], [3.9, -3, 9.8], [2.8, -1.4, 11.2]], [0.3, 0, 0], CLOTH), b: 1.6 }, { m: plate([[3.8, 0.2, 6.6], [4, 1.4, 7.2], [3.6, 3.2, 10], [2.6, 1.4, 11.2]], [0.3, 0, 0], CLOTH), b: 1.5 }], cap: [CAP(2.6, SHELL, SHELL2), CAP(2.6, SHELL, SHELL2)],
      thigh: [FRAMEROD(L1, 1.2), { m: loft('x', 10, [[0.4, 2.1, 1.9], [4, 2.7, 2.5], [9.8, 2.8, 2.7]], SHELL), b: 0.2 }], shin: [FRAMEROD(L2, 0.9), { m: loft('x', 10, [[-0.6, 2.7, 2.6], [3.4, 3.2, 3, -0.2], [6, 3.5, 3.2, -0.3]], (q) => (q === 2 ? SHELL2 : SHELL)), b: 0.3 }, ...[6.4, 7.8].map((x) => ({ m: loft('x', 8, [[x, 1.3, 1.2], [x + 0.7, 1.5, 1.4], [x + 1.3, 1.3, 1.2]], CLOTH), b: 0.1 }))], upper: [FRAMEROD(A1, 0.95), { m: loft('x', 10, [[0.8, 1.7, 1.6], [6.6, 2.3, 2.1]], SHELL), b: 0.2 }], fore: WRAPS(A2, 1.7, 1.4, CLOTH, FRAME) }),
    // Jet Armor: polished plates, broad chest over a narrow dark waist, round reactor, gold upper arms and thighs, flared gauntlets and boots
    () => ({ fly: true, shiny: true, reactor: [4.9, 0, 7.3], pelvis: [loft('z', 12, [[-3, 1.6, 1.5], [-1.4, 2.4, 2.9], [0.5, 2.5, 3.4], [1.3, 2, 2.6]], (r) => (r > 0 && r < 3 ? SHELL : FRAME), { sq: 2.3 }), ...[1, -1].map((q) => ({ m: plate([[1.6, q * 3.1, 0.8], [-1.8, q * 3.2, 0.8], [-1.4, q * 3.9, -2.6], [1, q * 3.9, -2.9]], [0, 0.3, 0], SHELL, GOLD), b: 0.7 }))],
      chest: [...[0, 1, 2].map((i) => ({ m: loft('z', 12, [[-0.7 + i * 1.4, 1.9 + i * 0.16, 2.3 + i * 0.3], [0.5 + i * 1.4, 2.1 + i * 0.16, 2.6 + i * 0.3], [0.8 + i * 1.4, 1.8, 2.2 + i * 0.2]], (q, a) => (q !== 0 ? FRAME : front(a, 0.75) ? GUN : front(a, 1.75) ? GOLD : SHELL2)), b: -0.2 + i * 0.05 })),
        loft('z', 14, [[2.8, 2, 2.6], [4.4, 3, 4], [7, 3.9, 5.5, 0.2], [9.3, 3.5, 5.4, 0], [10.9, 2.2, 3.2, -0.2]], (q, a) => (abs(a) > 2.5 || front(a, 0.42) ? SHELL2 : SHELL), { sq: 2.35 }),
        ...[1, -1].map((q) => ({ m: plate([[3.5, q * 0.5, 10.3], [4.25, q * 0.5, 9.7], [4.4, q * 2.5, 8.1], [4.2, q * 2.6, 6], [3, q * 4.6, 5.8], [2.8, q * 5.3, 8.4], [2.8, q * 3.6, 10.3]], [0.35, 0, 0.1], SHELL), b: 1.3 })),
        { m: loft('x', 16, [[3.4, 2.45, 2.45, 7.3], [4.5, 2.2, 2.2, 7.3]], GUN), b: 2.2 }, { m: loft('x', 16, [[4.1, 1.95, 1.95, 7.3], [4.75, 1.8, 1.8, 7.3]], GLOW), b: 2.6 }],
      cap: [0, 1].map(() => loft('z', 12, [[-3.2, 2.5, 2.1], [-2.5, 3, 2.55], [-1.3, 3.15, 2.75], [-0.9, 2.85, 2.5], [0.9, 2.55, 2.25], [2.1, 1.2, 1]], (q) => (q === 0 || q === 2 ? SHELL2 : SHELL))),
      thigh: [FRAMEROD(L1, 1.2), { m: loft('x', 10, [[0.8, 1.9, 1.8], [2.6, 2.5, 2.25, 0.2], [6, 2.2, 2, 0.2], [8.4, 1.55, 1.45, 0.2]], (q, a) => (abs(a) > 2.3 ? SHELL2 : GOLD)), b: 0.2 }],
      shin: [{ m: FRAMEROD(L2, 1), b: -1 }, { m: loft('x', 10, [[0.6, 1.5, 1.4], [1, 1.75, 1.65], [3.2, 2.6, 2.3, -0.35], [6, 1.9, 1.75, -0.1]], (q, a) => (q === 0 ? GOLD : abs(a) > 2.3 ? SHELL2 : SHELL)), b: 0.4 }, { m: loft('x', 10, [[5.7, 1.8, 1.7], [6.2, 2.1, 2], [9, 2.45, 2.35], [9.4, 1.9, 1.8]], (q) => (q === 0 ? GOLD : q === 2 ? GLOW : SHELL)), b: 1.2 }, { m: box(0.1, 0, 1.7, 1.9, 1.45, 0.75, SHELL, 0.6, 0.65), b: 1.4 }],
      upper: UPPER(GOLD), fore: [FRAMEROD(A2, 0.9), { m: loft('x', 10, [[0.3, 1.3, 1.25], [0.8, 1.6, 1.5], [3, 1.85, 1.75], [6.6, 2.55, 2.4], [7.7, 2.35, 2.2]], (q) => (q === 0 ? GOLD : q === 3 ? SHELL2 : SHELL)), b: 0.2 }],
      hand: [loft('x', 6, [[-0.7, 1.2, 1.2], [0.6, 1.6, 1.55], [2, 1.5, 1.4], [3, 1, 0.9]], SHELL), { m: turned([1.1, 0, 1], [0, 0, 1], [[0, 1.15], [0.55, 0.95]], GLOW, 10), b: 0.7 }], foot: FOOT(GLOW) }),
  ];
  const NECK = loft('z', 8, [[9.8, 1.4, 1.4, -0.1], [13.6, 1.3, 1.3, 0]], FRAME), JOINT = ball(1.75, METAL), JOINT2 = ball(1.45, METAL), HIPJ = ball(1.8, FRAME);

  const bar = (x0, x1, r, m, z = 0, y = 0, n = 8) => loft('x', n, [[x0, r, r, z, y], [x1, r, r, z, y]], m);
  // ---- arm guns. Each one replaces the right forearm: origin at the elbow, x along the barrel. A socket ring in the robot's own colour holds it on.
  // Every gun has its own fixed colours (never the robot's paint): body, grip / dark parts, metal, trim, glow. The glow is also the colour of its shots.
  const gB = 0, gK = 1, gM = 2, gT = 3, gL = 4, gO = 5;   // gO = dark bores and unlit lamps
  const GUNPAINT = {
    carbine: ['#5b6880', '#272d3d', '#a9b6cc', '#149c8a', '#4dffd2'], breacher: ['#ff7a1a', '#6e4024', '#33343f', '#ffb45c', '#ff9a2e'], torrent: ['#2358e0', '#17224f', '#ccd8ec', '#6d7ea6', '#3d9bff'],
    longbow: ['#3d3d50', '#22222f', '#e62a98', '#ff8fd0', '#ff5fd0'], twinfang: ['#35b133', '#134a26', '#f0f4d2', '#a6e24a', '#8dff3d'], stormcoil: ['#6230b8', '#2c1a58', '#e08142', '#a35528', '#a86bff'],
    pulsar: ['#fccf1c', '#20202b', '#6a6f84', '#ffe98a', '#ffe23d'], hailstorm: ['#d92a22', '#3a1a20', '#e2ac46', '#9a6726', '#ff4a38'], lumen: ['#eef1f7', '#4a5068', '#e6b448', '#ffd15c', '#ffffff'],
    riveter: ['#a4552c', '#43302a', '#8d8a86', '#ece2cc', '#ffc9a3'], haulline: ['#3a3b42', '#1f2026', '#a3a7ab', '#d2a02e', '#d9b24a'], coldsnap: ['#b9d9cc', '#3f5b60', '#93a9ab', '#86b3a6', '#d6fff2'],
  };
  const gunPals = {};
  function gunPal(id, mode) {                              // mode as in palette(): 0 normal, 1 flash, 2 powered down
    const key = id + mode; if (gunPals[key]) return gunPals[key]; const g = GUNPAINT[id], c = [], dead = mode === 2, gl = rgb(g[4]), glow = dead ? mix(gl, [40, 48, 66], 0.72) : gl;
    for (let m = 0; m < 6; m++) { const r = m === gL ? [0, 1, 2, 3, 4, 5].map((i) => mix(mix(glow, COLD, 0.1), WHITE, dead ? 0 : i * 0.075)) : m === gO ? shades(mix([14, 14, 24], gl, 0.14)) : shades(rgb(g[m])); for (const q of r) c.push(css(mode === 1 ? mix(q, WHITE, 0.62) : dead ? mix(q, COLD, 0.25) : q)); }
    return (gunPals[key] = { c, rgb: glow.map(floor).join(), hot: css(mix(glow, WHITE, dead ? 0 : 0.65)) });
  }
  const T3 = (x, y, z, hx, hy, hz, m, b = 0.2, tx = 0.9, ty = 0.9, sx = 0) => ({ m: box(x, y, z, hx, hy, hz, m, tx, ty, sx), b });
  const X3 = (rings, m, b = 0.1, n = 8, z = 0.6) => ({ m: loft('x', n, rings.map(([x, r, o = 0]) => [x, r, r, z + o]), m), b });
  const CANT = 0.55, canted = (x, r) => [x, r * sin(CANT), r * cos(CANT)];      // bow limbs and lance prongs lean, so both show from every side
  // `muz` = barrel tip, `bore` = width of the opening, `kick` = recoil, `out` = how far the elbow stands out while firing, `brace` = where the free hand
  // steadies it, move(A) = the parts that move this frame: A.put(part, frame), A.sub(x, y, z, roll), A.hinge(x, y, z, pitch), A.bone(from, to), A.fn(draw, at)
  const C3 = (rings, m, b = 0.1, n = 10) => X3(rings, m, b, n, 0);
  const GUNS = {
    // the clean one: a smooth blaster forearm with a teal sleeve and a wide round mouth
    carbine: () => ({ muz: 15.6, bore: 5.4, kick: 0.8, parts: [C3([[1.2, 2.5], [2.8, 3.05], [7.6, 2.8], [8.8, 2.3]], (r, a) => (abs(a) > 2.2 ? gK : gB), 0), C3([[7.8, 2.7], [8.6, 3.15], [11.8, 2.95], [12.6, 2.5]], gT, 0.2), C3([[12.2, 2.4], [13.4, 3.5], [15.4, 3.6]], (r) => (r === 2 ? gL : gK), 0.3), C3([[15.2, 2.7], [15.7, 2.6]], gO, 0.6),
      T3(5, 0, 2.9, 2.5, 0.8, 0.55, gL, 0.6), T3(3.4, 0, -2.9, 1.9, 1, 0.7, gT, -0.2)] }),
    // short, wide and chunky: a flared bell wider than the robot's chest, and a wooden pump that racks after every shot
    breacher: () => { const pump = X3([[3.4, 1.9], [4.2, 2.6], [5.4, 2.4], [6.6, 2.6], [7.8, 2.4], [8.6, 1.9]], gK, 0.7, 8, -2.7); return { muz: 14.2, bore: 9, kick: 1.4, out: 0.6, brace: [5.6, 0, -4.2], follow: (g) => -2.4 * g.pump, parts: [C3([[1.2, 2.8], [2.6, 3.7], [6.8, 3.8], [7.4, 3.3], [9.6, 3.4]], (r) => (r === 4 ? gM : gB), 0), C3([[9.2, 3.5], [12.6, 5.7], [13.8, 5.8]], (r) => (r === 1 ? gM : r === 2 ? gL : gB), 0.2, 12), C3([[13.7, 4.7], [14.2, 4.6]], gO, 0.6, 12), C3([[3.2, 3.95], [4, 3.95]], gM, 0.2), T3(5.9, 0, 3.8, 1.7, 1, 0.6, gL, 0.6)],
      move: (A) => A.put(pump, A.sub(-2.4 * A.g.pump, 0, 0, 0)) }; },
    // both forearms are snakes (`pair`): the lower jaw drops open for every shot
    twinfang: () => { const jaw = { m: loft('x', 8, [[-0.4, 0.9, 1.6, -0.1], [2.4, 1.1, 2.3, -0.3], [5.4, 0.8, 1.8, -0.1], [6.8, 0.5, 0.9, 0.1]], gT), b: 0.2 }, maw = X3([[-0.6, 0.9], [2, 1.6], [4.4, 0.8]], gL, 0.1, 6, 0.1); return { pair: true, muz: 15, bore: 4, kick: 0.6, out: 1.4, parts: [C3([[1.2, 2.2], [3, 2.55], [7.2, 2]], (r, a) => (abs(a) > 2.2 ? gT : gB), 0), { m: loft('x', 10, [[6, 1.7, 1.9, 0.7], [8.6, 2.1, 3.1, 1], [11.6, 1.9, 2.8, 0.9], [14.4, 1.2, 1.7, 0.5], [15.4, 0.6, 0.9, 0.2]], gB), b: 0.6 },
      ...[1, -1].flatMap((q) => [{ m: rod([13.2, q * 1.3, 0.2], [13.8, q * 1.3, -2.9], 0.6, 0.12, gM, 5), b: 0.9 }, T3(9.8, q * 2.6, 2.1, 1.1, 0.6, 0.6, gL, 0.9)]), T3(4.4, 0, 2.5, 2.2, 0.6, 0.5, gL, 0.5)],
      move: (A) => { const o = A.g.jaw[A.left], f = A.hinge(7.6, 0, -0.9, -0.12 - o * 0.85); A.put(jaw, f); A.put(maw, A.sub(8.6, 0, 0, 0)); } }; },
    // five open barrels spin round the forearm behind a face plate shaped like a big nut; the ammo drum hangs at the elbow
    torrent: () => { const barrel = { m: loft('x', 6, [[4.4, 1.05, 1.05, 2.3], [17.4, 1, 1, 2.3]], (r) => (r === 2 ? gO : gM)), b: 0.1 }, nut = X3([[14.2, 3.5], [14.7, 3.9], [16, 3.9], [16.5, 3.5]], gB, 1.2, 6, 0); return { muz: 17.4, bore: 6, kick: 0.4, out: 1.6, brace: [6.4, 0, -4.2], parts: [C3([[1.2, 2.8], [2.4, 3.5], [5, 3.5], [5.8, 2.9]], gB, 0), C3([[3.2, 3.65], [4, 3.65]], gL, 0.3), C3([[9.6, 3.5], [10.8, 3.5]], gB, 1.6),
      { m: turned([4.2, -2.4, -3.6], [0, 1, 0], [[0, 3.3], [4.8, 3.3]], (r) => (r === 0 ? gK : gB), 12), b: -0.3 }, ...[1, -1].map((q) => ({ m: turned([4.2, q * 2.3, -3.6], [0, q, 0], [[0, 1.6], [0.6, 1.3]], gL, 8), b: 0.4 })), T3(3.7, 0, 3.7, 1.7, 0.8, 0.5, gT, 0.5)],
      move: (A) => { for (let i = 0; i < 5; i++) A.put(barrel, A.sub(0, 0, 0, A.g.ang + i * TAU / 5)); A.put(nut, A.sub(0, 0, 0, A.g.ang)); } }; },
    // the bow is folded along the forearm and springs open to fire; the arrow lies along the arm and the free hand draws it back
    longbow: () => { const inner = X3([[-0.6, 1.75], [7.9, 1.25]], gM, 0.5, 6, 0), outer = X3([[-0.3, 1.35], [7.2, 0.5]], (r) => (r === 2 ? gL : gT), 0.4, 6, 0), H = 9.4, bend = (g) => { const u = g.up, d = g.draw, a = lerp(2.86, 1.33 + d * 0.3, u), b = lerp(0.12, 2.3 + d * 0.4, u), m = [H + 7.7 * cos(a), 1.6 + 7.7 * sin(a)]; return [m, [m[0] + 7 * cos(b), m[1] + 7 * sin(b)]]; }, nock = (g) => bend(g)[1][0] - 7.4 * max(0, g.draw); return { muz: 15.4, bore: 3, kick: 0.6, out: 2.6, brace: [0, 0, 3.6], follow: nock, parts: [C3([[1.2, 2.3], [2.8, 2.75], [8.2, 2.1]], (r, a) => (abs(a) > 2.2 ? gK : gB), 0), C3([[7.8, 2.6], [11, 2.5]], gK, 0.4), C3([[10.8, 1.7], [14.8, 1.9], [15.4, 1.6]], gB, 0.1), T3(7.6, 0, 2.9, 5.6, 0.55, 0.4, gL, 0.5)],
      move: (A) => { const g = A.g, [m, e] = bend(g), tips = []; for (const q of [1, -1]) { const h = canted(H, q * 1.6), a = canted(m[0], q * m[1]), b = canted(e[0], q * e[1]); A.put(inner, A.bone(h, a)); A.put(outer, A.bone(a, b)); tips.push(b); } const k = clamp(g.up * 2 - 1, 0, 1), d = max(0, g.draw), n = [nock(g), 0, 3.6];
        if (k > 0.03) A.fn((c, P, pl) => { c.globalAlpha = k; c.beginPath(); P(tips[0], 0); P(n, 1); P(tips[1], 1); c.strokeStyle = INK; c.lineWidth = 1.5; c.stroke(); c.strokeStyle = pl.hot; c.lineWidth = 0.7; c.stroke(); if (d > 0.04) { c.beginPath(); P(n, 0); P([17 + d, 0, 3.6], 1); c.strokeStyle = `rgba(${pl.rgb},0.65)`; c.lineWidth = 1.6 + 2.8 * d; c.stroke(); c.strokeStyle = pl.hot; c.lineWidth = 0.8 + d; c.stroke(); } c.globalAlpha = 1; }, [8, 0, 3.6], 1.8); } }; },
    // three copper rings round the arm and a forked copper tip; small arcs jump across it
    stormcoil: () => { const arm = X3([[0, 0.95], [3.4, 0.85]], gM, 0.2, 6, 0), tine = X3([[-0.2, 0.85], [3.6, 0.3]], gM, 0.2, 6, 0); return { muz: 18, bore: 5, kick: 0.6, parts: [C3([[1.2, 2.5], [2.6, 3.3], [4.6, 3.3], [5.4, 2.4]], gB, 0), C3([[5, 1.5], [13.8, 1.4]], gK, 0), T3(3.6, 0, 3.4, 1.5, 0.7, 0.5, gM, 0.5),
      ...[[6.2, 4], [9, 3.7], [11.8, 3.3]].map(([x, r]) => C3([[x, r * 0.86], [x + 0.2, r], [x + 1.6, r], [x + 1.8, r * 0.86]], (q) => (q === 1 ? gL : gM), 0.2))],
      move: (A) => { for (const q of [1, -1]) { const m = canted(14.8, q * 3.4); A.put(arm, A.bone(canted(13, q * 0.7), m)); A.put(tine, A.bone(m, canted(18.2, q * 1.8))); }
        const k = max(A.g.fire, 0.35 * (sin(A.t * 9) > 0.55 ? 1 : 0)); if (k > 0.05) A.fn((c, P, g) => { c.beginPath(); for (let i = 0; i <= 5; i++) { const u = i / 5 * 2 - 1; P(canted(17 + (i % 5 ? sin(floor(A.t * 30) * 2.7 + i * 2.1) * 1.4 : 0), u * 2.2), i); } c.globalAlpha = k; c.strokeStyle = `rgba(${g.rgb},0.7)`; c.lineWidth = 2.4; c.stroke(); c.strokeStyle = '#ffffff'; c.lineWidth = 0.8; c.stroke(); c.globalAlpha = 1; }, [17, 0, 0], 1.4); } }; },
    // yellow with black bands, and three round lamps along the top that light one by one with the burst
    pulsar: () => { const lens = (m) => C3([[-1.5, 0.95], [-0.9, 1.5], [0.9, 1.5], [1.5, 0.95]], m, 0.7, 8), on = lens(gL), off = lens(gO); return { muz: 17.6, bore: 4.2, kick: 0.8, brace: [8.4, 0, -2.8], parts: [C3([[1.2, 2.5], [2.6, 3], [12.6, 2.7], [13.4, 2.2]], gB, 0), ...[5.1, 8.6].map((x) => C3([[x, 3.05], [x + 1, 3.05]], gK, 0.1)), C3([[13, 2.4], [14, 3], [17.4, 2.9]], (r) => (r === 2 ? gB : gK), 0.2), C3([[17.2, 2.1], [17.7, 2]], gO, 0.6)],
      move: (A) => { for (let i = 0; i < 3; i++) A.put(A.g.lamps >> i & 1 ? on : off, A.sub(3.6 + i * 3.5, 0, 3.1, 0)); } }; },
    // a big brass drum round the wrist: six fluted chambers that click round with every shell
    hailstorm: () => { const core = C3([[4.4, 3.4], [4.8, 4.1], [9.4, 4.1], [9.8, 3.4]], gT, 0.3, 12), cell = X3([[4.1, 1.7, 3.6], [4.6, 2.1, 3.6], [9.5, 2.1, 3.6], [10, 1.7, 3.6]], (r) => (r === 4 || r === -1 ? gL : gM), 0.35, 8, 0); return { muz: 16, bore: 5, kick: 1.2, out: 1.4, brace: [12, 0, -2.6], parts: [C3([[1.2, 2.7], [2.4, 3.6], [4.2, 3.6]], gB, 0), C3([[9.6, 2.9], [13.4, 2.6]], gB, 0.1), C3([[13, 2.9], [13.6, 3.5], [15.8, 3.5]], (r) => (r === 0 ? gL : gM), 0.2), C3([[15.6, 2.6], [16, 2.5]], gO, 0.6), T3(3.2, 0, 4.1, 1.4, 1, 0.8, gB, 0.5)],
      move: (A) => { A.put(core, A.sub(0, 0, 0, A.g.ang)); for (let i = 0; i < 6; i++) A.put(cell, A.sub(0, 0, 0, A.g.ang + PI / 6 + i * PI / 3)); } }; },
    // no hand at all: two broad white and gold prongs round a floating crystal, which spread and light up while the beam is on
    lumen: () => { const base = X3([[-0.6, 1.4], [6.6, 1.9]], gB, 0.3, 6, 0), blade = X3([[-0.3, 1.9], [5.6, 1.3]], gB, 0.3, 6, 0), tip = X3([[-0.2, 1.4], [3.6, 0.2]], gM, 0.35, 6, 0), gem = X3([[-3.2, 0.3], [0, 2.5], [3.6, 0.2]], gT, 0.9, 6, 0); return { muz: 20.5, bore: 5, kick: 0.25, brace: [5, 0, -2.6], parts: [C3([[1.2, 2.5], [3, 3.1], [6, 2.9], [7, 2]], gB, 0), C3([[3.2, 3.35], [4.5, 3.25]], gM, 0.3), C3([[6.4, 2.6], [7.4, 2.2]], gM, 0.3)],
      move: (A) => { const o = A.g.open; for (const q of [1, -1]) { const m = canted(11.4, q * (5.3 + o)), e = canted(17.2, q * (4 + o * 1.4)); A.put(base, A.bone(canted(6, q * 2.2), m)); A.put(blade, A.bone(m, e)); A.put(tip, A.bone(e, canted(20.4, q * (2.2 + o * 1.6)))); } A.put(gem, A.sub(12.6 + sin(A.t * 2.4) * 0.4, 0, 0, A.t * (1.2 + o * 9)));
        A.fn((c, P, g, S) => { const q = S([12.6, 0, 0]), r = 5.5 + o * 4, h = c.createRadialGradient(q[0], q[1], 0.5, q[0], q[1], r); h.addColorStop(0, `rgba(255,240,190,${0.35 + 0.55 * o})`); h.addColorStop(0.4, 'rgba(255,214,110,0.35)'); h.addColorStop(1, 'rgba(255,214,110,0)'); c.fillStyle = h; c.beginPath(); c.arc(q[0], q[1], r, 0, TAU); c.fill(); }, [12.6, 0, 0], 1.2);
        if (o > 0.03) A.fn((c, P, g) => { c.beginPath(); P([14, 0, 0], 0); P([21, 0, 0], 1); c.globalAlpha = o; c.strokeStyle = 'rgba(255,240,190,0.45)'; c.lineWidth = 3 + o * 2; c.stroke(); c.strokeStyle = '#ffffff'; c.lineWidth = 1 + o; c.stroke(); c.globalAlpha = 1; }, [16, 0, 0], 0); } }; },
    // a pneumatic hammer: a square block of a head that slams forward, and an upright piston with a bone white cap that jumps at every shot
    riveter: () => { const cap = { m: turned([0, 0, 0], [0, 0, 1], [[0, 2.9], [0.5, 3.7], [1.9, 3.7], [2.6, 2.7]], gT, 10), b: 1.5 }, rodP = { m: turned([0, 0, 0], [0, 0, 1], [[0, 1.5], [1, 1.5]], gM, 8), b: 1 };
      const head = [T3(11.6, 0, 0, 1.9, 4.5, 4.2, gB, 0.5, 1, 0.9), T3(14, 0, 0, 0.8, 3.7, 3.4, gM, 0.7, 0.94, 0.9), C3([[14.4, 1.9], [15, 1.8]], gO, 1, 8)], peg = [C3([[13, 1], [15.8, 1]], gL, 1.2, 8), C3([[15.6, 1.7], [16.6, 1.5]], gL, 1.4, 8)];
      return { muz: 15.2, bore: 4.4, kick: 1.1, out: 1.2, brace: [7, 0, -3.4], parts: [T3(4.6, 0, -0.2, 3.8, 3.4, 3.1, gB, 0.1, 0.92, 0.86), C3([[7.6, 2.5], [12, 2.5]], gK, 0.1, 8), T3(4.6, 0, -3.5, 2.6, 1.6, 0.7, gK, -0.1),
        { m: turned([4.6, 0, 2.2], [0, 0, 1], [[0, 3.5], [1, 3.5], [1.4, 2.9], [4.6, 2.9], [5, 3.3], [5.9, 3.3]], (r) => (r === 0 || r === 4 ? gK : r === 2 ? gB : gM), 10), b: 0.7 }, ...[1, -1].map((q) => ({ m: rod([2.4, q * 3.1, 1.6], [8.6, q * 2.9, 1.2], 0.75, 0.75, gM), b: 0.4 }))],
      move: (A) => { const g = A.g, u = g.hit, j = u < 0.045 ? smooth(u / 0.045) : u < 0.17 ? 1 - ((u - 0.045) / 0.125) ** 2 : u < 0.27 ? 0.14 * sin((u - 0.17) / 0.1 * PI) : 0, s = u < 0.03 ? smooth(u / 0.03) : 1 - smooth((u - 0.03) / 0.13), h = A.sub(-0.8 + s * 2.4, 0, 0, 0);
        const f = A.gf, z = 8.7 + g.lift * 2 + j * 4; A.put(rodP, setBasis(frame(), dirOf(f, 1, 0, 0), dirOf(f, 0, 1, 0), dirOf(f, 0, 0, z - 7.9), at(f, 4.6, 0, 8))); A.put(cap, A.sub(4.6, 0, z, 0)); for (const q of head) A.put(q, h); if (s < 0.2) for (const q of peg) A.put(q, A.sub(-1.6, 0, 0, 0)); } }; },
    // a winch: a big cable drum across the forearm with a crank that turns with it, a short boom, and the loaded hook hanging from its wheel until it is thrown
    haulline: () => { const flange = [1, -1].map((q) => ({ m: turned([0, q * 2.7, 0], [0, q, 0], [[0, 5.6], [1, 5.6], [1.3, 5]], (r) => (r === 0 ? gT : gB), 12), b: 0.3 })), spokes = [1, -1].flatMap((q) => [0, 1, 2].map((i) => ({ m: rod([cos(i * PI / 3) * 4.7, q * 4.05, sin(i * PI / 3) * 4.7], [-cos(i * PI / 3) * 4.7, q * 4.05, -sin(i * PI / 3) * 4.7], 0.55, 0.55, gT, 4), b: 0.9 }))), hub = [1, -1].map((q) => ({ m: turned([0, q * 3.8, 0], [0, q, 0], [[0, 1.7], [1.1, 1.4]], gM, 6), b: 1.2 }));
      const coil = { m: turned([0, -2.8, 0], [0, 1, 0], [[0, 3.9], [1, 4.5], [1.9, 3.9], [2.8, 4.5], [3.7, 3.9], [4.6, 4.5], [5.6, 3.9]], gT, 10), b: 0 }, crank = [{ m: rod([0, 5, 0], [3.9, 5.2, 0], 0.8, 0.7, gM), b: 1.4 }, { m: turned([3.9, 5, 0], [0, 1, 0], [[0, 0.9], [2.4, 0.9]], gK, 8), b: 1.6 }];
      const wheel = { m: turned([0, -0.8, 0], [0, 1, 0], [[0, 2.1], [0.8, 1.5], [1.6, 2.1]], gM, 10), b: 0.8 }, cheek = [1, -1].map((q) => ({ m: plate([[-3.4, q * 1.4, -1.2], [-3.4, q * 1.4, 1.4], [0.6, q * 1.4, 1.8], [2, q * 1.4, 0], [0.6, q * 1.4, -1.6]], [0, 0.4, 0], gT, gB), b: 1 }));
      const hook = [{ m: turned([0, 0, -1.8], [0, 0, -1], [[0, 0.9], [0.5, 2.2], [2.6, 2.4], [3.1, 1.3]], (r) => (r === 1 ? gT : gK), 8), b: 1.5 }, ...[[[0, -4.6], [0, -7], 0.95, 1], [[0, -6.8], [0.9, -9.3], 1, 1.1], [[0.7, -9.1], [3.4, -10.2], 1.1, 1.1], [[3.2, -10.2], [5.6, -8.9], 1.1, 0.9], [[5.5, -9.2], [6.2, -6.2], 0.95, 0.25]].map(([a, b, r, q]) => ({ m: rod([a[0], 0, a[1]], [b[0], 0, b[1]], r, q, gM), b: 1.6 }))];
      return { muz: 15.5, bore: 3.6, kick: 0.2, out: 2.4, holds: true, brace: [9.4, 0, -2.4], parts: [T3(4.8, 0, -2.6, 4.2, 2.3, 1.5, gB, 0, 0.9, 1), X3([[1.2, 2.6], [3, 2.7]], gK, 0, 8, 0), T3(10.4, 0, -0.4, 3.4, 1.5, 1.2, gK, 0.1, 1, 0.8)],
      move: (A) => { const g = A.g, d = A.hinge(6, 0, 1.6, -g.ang), M = [15.5, 0, 0], tp = at(A.gf, 15.5, 0, 0), T = [tp[0] + g.wx, tp[1] + g.wy];
        A.put(coil, d); for (const q of flange) A.put(q, d); const n = dirOf(A.gf, 0, 1, 0), v = n[1] + KY * n[2]; [1, -1].forEach((q, i) => { if (!root.a && v * q < -0.02) return; for (let j = 0; j < 3; j++) A.put(spokes[i * 3 + j], d); A.put(hub[i], d); }); for (const q of crank) A.put(q, d);      // the far side is hidden behind its disc
        const c = cos(g.turn), s = sin(g.turn), h = setBasis(frame(), dirOf(A.gf, c, s, 0), dirOf(A.gf, -s, c, 0), dirOf(A.gf, 0, 0, 1), tp); A.put(wheel, h); for (const q of cheek) A.put(q, h);
        A.fn((x, P) => { x.beginPath(); P([7, 0, 5.8], 0); P([M[0] - 0.4, 0, 2], 1); x.strokeStyle = INK; x.lineWidth = 1.9; x.stroke(); x.strokeStyle = '#d9b24a'; x.lineWidth = 1; x.stroke(); }, [11, 0, 3], 0.6);
        // the hook lags behind the boom like a real weight, and lies over on the floor when the arm hangs low
        let b = g.bob; if (!b || hypot(T[0] - b[0], T[1] - b[1]) > 60) b = g.bob = [T[0], T[1], 0, 0]; for (let i = 0, n = Math.ceil(g.dt / 0.0085), e = g.dt / (n || 1); i < n; i++) for (let j = 0; j < 2; j++) { b[j + 2] += ((T[j] - b[j]) * 85 - b[j + 2] * 5.5) * e; b[j] += b[j + 2] * e; }
        if (g.reach > 1) return; let lx = (b[0] - T[0]) * 0.035, ly = (b[1] - T[1]) * 0.035; const l = hypot(lx, ly), k = l > 0.01 ? 0.6 * (1 - exp(-l / 0.6)) / l : 0, a = atan2(A.gf.m[3], A.gf.m[0]), low = root.a || g.pic ? 0 : Math.acos(clamp((tp[2] - 0.5) / 11, 0.1, 1)), w = bodyFrame(a + 0.5 * cos(a), -lx * k - cos(a) * low, -ly * k - sin(a) * low, tp); for (const q of hook) A.put(q, w); } }; },
    // a fat coolant bottle with a wide flat nozzle: the lips part and two side wings swing out while it blows, and the longer it blows the longer the ice on it
    coldsnap: () => { const lip = [1, -1].map((q) => ({ m: loft('x', 4, [[0, 0.8, 2.2, q * 0.7], [6.2, 0.8, 5.4, q * 0.7], [7.2, 0.6, 5.6, q * 0.7]], (r) => (r === 0 ? gB : gL), { ph: PI / 4, sq: 5 }), b: 0.4 })), wing = [1, -1].map((q) => ({ m: plate([[0, -q * 0.6, 0], [0, q * 1.3, 0], [6, q * 3, 0], [8.2, q * 2.2, 0], [7.4, -q * 0.4, 0]], [0, 0, 1.5], gT, gB), b: 0.2 }));
      const ice = [-4.2, -2.7, 3.7].map((y, i) => [y, { m: rod([0, 0, 0.3], [0, 0, -[4, 2.3, 3][i]], 0.95, 0.12, gL, 5), b: 0.7 }]), throat = T3(13.8, 0, 0, 3, 2.8, 0.9, gO, 0.1, 1, 1);
      return { muz: 18.8, bore: 9, kick: 0.15, out: 1.6, holds: true, brace: [9.6, 0, -2.6], parts: [C3([[0.4, 3], [1, 4.5], [1.8, 4.9], [5, 4.9], [8.4, 4.9], [9.8, 4], [10.8, 2.4]], (r, a) => ([[1, 0.7], [2, 0.2], [2, 1.2], [3, -0.6], [4, 0.6], [4, -1.4], [5, 0.2]].some(([i, b]) => i === r && abs(a - b) < 0.3) ? gL : gB), 0, 12), C3([[2.4, 5.2], [3.5, 5.2]], gK, 0.3, 12), C3([[10.2, 2.2], [12.8, 2]], gK, 0.2, 8), C3([[10.8, 2.8], [11.8, 2.8]], gM, 0.3, 8),
        { m: rod([7, 0, 4.4], [7, 0, 6.8], 0.8, 0.8, gM), b: 0.6 }, { m: turned([7, 0, 6.6], [0, 0, 1], [[0, 2], [1, 2]], gK, 6), b: 0.9 }, throat],
      move: (A) => { const g = A.g, o = g.open; [1, -1].forEach((q, i) => { A.put(lip[i], A.hinge(11.6, 0, 0, q * o * 0.17)); const a = q * (0.14 + o * 0.36), c = cos(a), s = sin(a); A.put(wing[i], setBasis(frame(), dirOf(A.gf, c, s, 0), dirOf(A.gf, -s, c, 0), dirOf(A.gf, 0, 0, 1), at(A.gf, 11.2, q * 1.5, 0))); });
        for (const [y, q] of ice) { const k = 0.6 + 0.75 * g.frost, f = A.gf; A.put(q, setBasis(frame(), dirOf(f, 1, 0, 0), dirOf(f, 0, 1, 0), dirOf(f, 0, 0, k), at(f, 17.2, y * (1 + o * 0.1), -1 - o * 1.1))); } } }; },
  };
  const gunId = (id) => (typeof id === 'string' && Object.prototype.hasOwnProperty.call(GUNS, id) ? id : 'carbine');
  function gunDef(id) { let d = cache['g' + id]; if (!d) { d = cache['g' + id] = GUNS[id](); for (const q of d.parts) if (q.at) { const V = q.m.V; for (let i = 0; i < V.length; i++) V[i] += q.at[i % 3]; for (let i = 0; i < 3; i++) q.m.c[i] += q.at[i]; } } return d; }
  // What the moving parts are doing. Only reads the player; missing fields mean an idle gun.
  const newGun = (id) => ({ id, sf: 9, shots: 0, spin: 0, ang: 0, pump: 0, draw: 0, drawV: 0, fire: 0, open: 0, cd: 0, cd0: 0, lamps: 1, up: 1, jaw: [0, 0], hit: 9, lift: 0, frost: 0, bob: null, dt: 0, wx: 0, wy: 0, turn: 0, reach: 0 });
  function gunMotion(g, p, dt, t) {
    const w = p.wst || {}, sf = num(p.sinceFire, 9), cd = num(p.fireCd), live = !p.downed; if (sf < g.sf) { g.shots++; g.jaw[w.side ? 1 : 0] = 1; } g.sf = sf; for (let i = 0; i < 2; i++) g.jaw[i] *= exp(-dt * 11);
    const firing = live && sf < 0.2; g.fire += ((firing ? 1 : 0) - g.fire) * damp(firing ? 40 : 9, dt);
    if (g.id === 'torrent') { g.spin += ((firing ? 0.45 + 0.55 * num(w.spin, 0.5) : 0) - g.spin) * damp(firing ? 7 : 1.8, dt); g.ang = (g.ang + g.spin * 24 * dt) % TAU; }
    else if (g.id === 'hailstorm') g.ang += (g.shots * PI / 3 - g.ang) * damp(17, dt);
    else if (g.id === 'breacher') g.pump = live && sf < 0.5 ? smooth((sf - 0.1) / 0.1) * (1 - smooth((sf - 0.26) / 0.13)) : 0;
    else if (g.id === 'longbow') { const want = live ? clamp(num(w.charge), 0, 1) : 0, n = Math.ceil(dt / 0.0085); for (let i = 0; i < n; i++) { const h = dt / n; g.drawV += ((want - g.draw) * 1500 - g.drawV * 26) * h; g.draw = clamp(g.draw + g.drawV * h, -0.35, 1.15); } }
    else if (g.id === 'pulsar') { if (cd > g.cd + 0.02) g.cd0 = cd; g.cd = cd; const u = g.cd0 - cd; g.lamps = live ? (cd > 0 && u < 0.32 ? (u < 0.055 ? 1 : u < 0.11 ? 3 : 7) : 1 << floor(t * 2.6) % 3) : 0; }
    else if (g.id === 'riveter') {                         // kick = time of the last shot, load = rivets waiting: they hold the piston up until they go off
      const k = w.kick; g.hit += dt; if (typeof k === 'number' ? k !== g.cd0 && k > 0 && sf < 0.3 : g.shots !== g.cd) g.hit = 0; g.cd0 = k; g.cd = g.shots;
      const want = live ? 1 - exp(-max(0, num(w.load)) / 5) : 0; g.lift += (want - g.lift) * damp(want < g.lift ? 26 : 12, dt);
    } else if (g.id === 'haulline') { g.dt = dt; g.wx = num(p.x); g.wy = num(p.y) / KY; g.ang = num(w.turn, g.ang) % TAU; g.reach = live ? max(0, num(w.reach)) : 0; const k = live && g.reach > 1 ? clamp(num(w.swing), -0.9, 0.9) * 0.6 : 0; g.turn += (k - g.turn) * damp(16, dt); }
    else if (g.id === 'coldsnap') { const k = live ? clamp(num(w.blow, w.on || sf < 0.12 ? 1 : 0), 0, 1) : 0; g.open += (k - g.open) * damp(14, dt); g.frost += (k - g.frost) * damp(k > g.frost ? 1.1 : 0.35, dt); }
    else if (g.id === 'lumen') g.open += ((live && sf < 0.1 ? 0.45 + 0.55 * num(w.ramp, 0.6) : 0) - g.open) * damp(12, dt);
  }
  const A_ = { put: (q, f) => put(q.m, f, A_.bias + (q.b || 0), A_.pal.c), g: null, gf: null, t: 0, pal: null, bias: 0.4,
    sub: (x, y, z, r) => { const f = A_.gf, c = cos(r), s = sin(r), Y = dirOf(f, 0, c, s), Z = dirOf(f, 0, -s, c); return setBasis(frame(), dirOf(f, 1, 0, 0), Y, Z, at(f, x, y, z)); },
    bone: (a, b) => limbFrame(at(A_.gf, a[0], a[1], a[2]), at(A_.gf, b[0], b[1], b[2]), dirOf(A_.gf, 1, 0, 0.2)),
    hinge: (x, y, z, r) => { const f = A_.gf, c = cos(r), s = sin(r); return setBasis(frame(), dirOf(f, c, 0, s), dirOf(f, 0, 1, 0), dirOf(f, -s, 0, c), at(f, x, y, z)); },      // swings up and down
    fn: (draw, q, b) => { const f = A_.gf, pal = A_.pal; putFn((ctx, ox, oy) => draw(ctx, (v, go) => { const w = at(f, v[0], v[1], v[2]); ctx[go ? 'lineTo' : 'moveTo'](ox + w[0], oy + w[1] * KY - w[2]); }, pal, (v) => { const w = at(f, v[0], v[1], v[2]); return [ox + w[0], oy + w[1] * KY - w[2]]; }), depth(at(f, q[0], q[1], q[2])) + b); } };
  // The chunky ring the arm gun plugs into, with hex bolts round it.
  const SOCKET = loft('x', 12, [[-3, 2.2], [-2.2, 3.5], [0.7, 3.8], [1.5, 3.8], [2.1, 3.2]].map(([x, r]) => [x, r, r]), (q) => (q === 2 ? METAL : q === 1 ? SHELL : SHELL2)), BOLTS = [0, 1, 2, 3].map((i) => { const a = PI / 4 + i * PI / 2, c = cos(a), d = sin(a); return { n: [c, d], m: rod([-0.7, c * 3.1, d * 3.1], [-0.7, c * 4.7, d * 4.7], 1.15, 1, METAL, 6), g: rod([-0.7, c * 3.1, d * 3.1], [-0.7, c * 4.7, d * 4.7], 1.15, 1, GOLD, 6) }; });
  function putSocket(f, gold, gp) { put(SOCKET, f, 0.9, gp); for (const q of BOLTS) { const n = dirOf(f, 0, q.n[0], q.n[1]); if (root.a || n[1] + KY * n[2] > 0.05) put(gold ? q.g : q.m, f, 1.3, gp); } }
  // Adds one gun to the draw list, with a dark edge right behind it so it never melts into a robot of the same colour.
  function putGun(def, gf, pal, g, t, left) {
    const i0 = ni; A_.left = left ? 0 : 1; A_.gf = gf; A_.pal = pal; A_.g = g; A_.t = t; for (const q of def.parts) put(q.m, gf, 0.4 + (q.b || 0), pal.c); if (def.move) def.move(A_); const i1 = ni, h = push(); h.me = null; h.d = 0; h.halo = [i0, i1];
    h.fn = (ctx) => { nr = 0; RE.length = 0; for (let i = i0; i < i1; i++) if (!items[i].fn && !items[i].in) grow(items[i], 0.45); ctx.fillStyle = INK; fillGrown(ctx, 1.15 * lineK); };
  }
  // ---- hinged back plates that fold open on a dash: [hinge, tip when folded, tip when open, outward normal], plus the mesh (x = hinge to tip)
  const FLAPS = {
    3: () => [1, -1].flatMap((s) => [{ h: [-3.8, s * 1.5, 7.4], a: [-6.2, s * 5.6, -3.9], b: [-5.6, s * 8.6, 3.4], n: [s * 0.67, 0.74, 0], bias: 0.2, m: plate([[0, -2, 0], [0, 2, 0], [8.8, 2, 0], [8.6, -2.2, 0]], [0, 0, 0.35], SHELL, GLOW) },
      { h: [-3.8, s * 1.4, 6], a: [-3, s * 2.6, -4], b: [-4.6, s * 7.4, -4.2], n: [s * 0.67, 0.74, 0], bias: 0, m: plate([[0, -1.2, 0], [0, 1.2, 0], [6.6, 1.1, 0], [7.4, -1.4, 0]], [0, 0, 0.3], SHELL2, GLOW) }]),
    9: () => [1, -1].flatMap((s) => [{ h: [-3.9, s * 2.2, 9.6], a: [-1.4, s * 1.4, -5], b: [-4.4, s * 4.4, 3.6], n: [-1, 0, 0.2], bias: 0.7, m: plate([[0, -1.5, 0], [0, 1.5, 0], [5, 1, 0], [5.8, -0.4, 0], [4.6, -1.4, 0]], [0, 0, 0.4], SHELL, SHELL2) },
      { h: [-3.9, s * 2.4, 6.8], a: [-1.4, s * 1.6, -5], b: [-4.6, s * 4.6, -2], n: [-1, 0, 0.2], bias: 0.5, m: plate([[0, -1.2, 0], [0, 1.2, 0], [4, 0.8, 0], [4.8, -0.4, 0], [3.8, -1.2, 0]], [0, 0, 0.4], GOLD, GOLD) }]),
  };
  // ---- blade hilts (worn on the hip when idle)
  const HILTS = [
    () => [loft('x', 8, [[-2.4, 0.8, 0.8], [2.2, 0.8, 0.8], [2.8, 1.4, 1.4], [3.6, 1.2, 1.2]], (r) => (r === 2 ? GLOW : METAL))],
    () => [loft('x', 8, [[-2.6, 0.7, 0.7], [2.6, 0.8, 0.8]], METAL), { m: plate([[2.4, -2.2, 0], [4, -2.9, 0], [3.4, 0, 0], [4, 2.9, 0], [2.4, 2.2, 0]], [0, 0, 0.5], GLOW, METAL), b: 0.2 }],
    () => [1, -1].map((s) => loft('x', 6, [[-2, 0.6, 0.6, 0, s], [2.4, 0.6, 0.6, 0, s], [3.2, 0.9, 0.9, 0, s]], (r) => (r === 1 ? GLOW : METAL))),
    () => [loft('x', 6, [[-3, 0.9, 0.9], [2.4, 1, 1]], GUN), { m: box(3.4, 0, 0, 1.1, 2.4, 0.9, METAL), b: 0.2 }, { m: box(4.6, 0, 0, 0.5, 1.7, 0.5, GLOW), b: 0.3 }],
  ];
  // ---- back modules (rigid bits; scarf and cable are simulated below), in the chest frame
  const PACKS = [
    () => [{ m: loft('z', 12, [[9.9, 3, 3.6, -0.1], [11, 3.7, 4.1, 0], [12.6, 3.3, 3.6, -0.1]], CLOTH), b: 1.9 }],
    () => [{ m: box(-3.6, 0, 7, 0.9, 1.9, 2, SHELL2, 0.8, 0.8), b: 0.6 }, { m: box(-4.5, 0, 7, 0.3, 0.8, 0.9, GLOW), b: 0.9 }],
    () => [],
    () => [{ m: box(-3.7, 0, 7.4, 0.9, 2.3, 1.7, SHELL2, 0.8, 0.8), b: 0.6 }, ],
    () => [...[1, -1].map((s) => ({ m: loft('z', 10, [[2.6, 1, 1, -4.6, s * 1.9], [3.4, 1.7, 1.7, -4.6, s * 1.9], [6.4, 1.7, 1.7, -4.6, s * 1.9], [7.2, 1.7, 1.7, -4.6, s * 1.9], [9.8, 1.7, 1.7, -4.6, s * 1.9], [10.6, 0.9, 0.9, -4.6, s * 1.9]], (r) => (r === 2 ? GLOW : SHELL2)), b: 0.3 })), { m: box(-3.6, 0, 6.6, 0.8, 2.8, 0.8, METAL), b: 0.2 }],
  ];
  PACKS.push(
    () => [{ m: loft('z', 8, [[9.4, 1.6, 2.2, -2.6], [10.6, 1.4, 1.9, -2.4]], GLOW), b: 0.6 }],
    () => [{ m: turned([-5.2, -6, 3.4], [0, 1, 0], [[0, 1.6], [0.6, 2.3], [3, 2.3], [3.6, 2.45], [4.4, 2.45], [5, 2.3], [7, 2.3], [7.6, 2.45], [8.4, 2.45], [9, 2.3], [11.4, 2.3], [12, 1.6]], (q) => (q === 3 || q === 7 ? SHELL2 : CLOTH), 10), b: 0.4 }, { m: box(-3.8, 0, 8, 1, 2.8, 2.2, SHELL2, 0.85, 0.85), b: 0.4 }, { m: rod([-4.8, 2, 3], [-5.6, 3.4, 14.6], 0.45, 0.4, METAL), b: 0.3 }],
    () => [{ m: loft('x', 10, [[2.4, 1.3, 1.3, 9.8, -3.2], [3.6, 1, 1, 9.8, -3.2]], GLOW), b: 2.6 }],
    () => [{ m: box(-3.5, 0, 7.4, 0.8, 3, 1.4, SHELL2, 0.85, 0.85), b: 0.5 }, ...[1, -1].map((q) => ({ m: turned([-3.6, q * 2, 7.4], [-1, q * 0.3, 0.2], [[0, 1.4], [1.4, 1.2]], GLOW), b: 0.8 }))],
    () => [{ m: box(-3.7, 0, 6.8, 0.7, 2.6, 2.4, SHELL2, 0.8, 0.85), b: 0.5 }, ...[1, -1].map((q) => ({ m: turned([-3.8, q * 1.5, 4.6], [-0.35, 0, -1], [[0, 1.1], [1.6, 1.3], [2, 1]], (e) => (e === 2 ? GLOW : SHELL2), 8), b: 0.6 }))]);
  PACKS.push(() => [{ m: box(-3.7, 0, 7.6, 0.8, 2.4, 1.9, SHELL2, 0.85, 0.85), b: 0.5 }, { m: turned([-5, 4.6, 12.6], [0, -8.2, -13], [[0, 1.05], [2.2, 1.05], [2.8, 0.85], [14.4, 0.6]], (q) => (q === 0 ? GLOW : q === 1 ? METAL : SHELL), 6), b: 0.9 }]);    // Duelist's scabbard, slung across the back
  const CAPE = { on: 'chest', a0: -3.7, a1: -0.75, n: 8, k: 1, b: 2.6, mat: CLOTH, lining: SHELL2, rows: [[3.2, 5.6, 10.6, 0], [5, 8.2, 3, -0.4], [7, 9, -7, -1]] };
  HILTS.push(() => [loft('x', 8, [[-2.8, 0.8, 0.8], [2.4, 0.9, 0.9], [3.4, 1.8, 0.7]], (q) => (q === 1 ? GLOW : GUN))], () => [loft('x', 6, [[-3.4, 0.55, 0.55], [3, 0.6, 0.6], [3.4, 1.5, 1.5], [3.9, 1.4, 1.4]], (q) => (q === 2 ? GLOW : METAL))], () => []);
  const cache = {}; const part = (kind, list, i) => { const k = kind + i; return cache[k] || (cache[k] = (list[i] || list[0])()); };
  const footM = FOOT(), handM = HAND();

  // ================================================================ pose vector
  // positions are relative to the ground point under the player; tilts are floor-direction vectors in radians
  let I = 0;
  const X_ = I++, Y_ = I++, Z_ = I++, PYAW = I++, PTX = I++, PTY = I++, CYAW = I++, CTX = I++, CTY = I++, HYAW = I++, HTX = I++, HTY = I++;
  const LF = I; I += 5; const RF = I; I += 5;            // foot: x y z pitch yaw
  const LH = I; I += 4; const RH = I; I += 4;            // hand: x y z grip (1 = on the gun)
  const GX = I++, GY = I++, GZ = I++, GYAW = I++, GPIT = I++, KNEE = I++, NP = I;
  const base = new Float64Array(NP);

  const newFoot = () => ({ x: 0, y: 0, yaw: 0, s: 1, fx: 0, fy: 0, fyaw: 0, z: 0 });
  const newState = (p, t) => ({ t, x: num(p.x), y: num(p.y), phase: 0, mv: 0, sx: 0, sy: 0, back: false, pyaw: null, breathe: (num(p.id) * 1.7) % TAU,
    feet: [newFoot(), newFoot()], init: false, eye: 1, blinkT: 1.5 + num(p.id) * 0.9, dash: 0, down: 0, sp: new Float64Array(NS), sv: new Float64Array(NS), heat: 0, calm: 0, up: 0, tips: [null, null], dashA: 9, brake: 0, swing: null, fin: 0, finV: 0, jet: 0, soles: [null, null], palm: null, swx: 0, swy: 0, sw2x: 0, sw2y: 0, legs: [], svx: 0, svy: 0 });

  // Servo springs: position + speed pairs, slightly underdamped so parts overshoot a touch and settle.
  let J = 0; const S_PYAW = J++, S_CYAW = J++, S_HYAW = J++, S_LX = J++, S_LY = J++, S_HX = J++, S_HY = J++, S_Z = J++, S_JZ = J++, S_JY = J++, S_JX = J++, S_JT = J++, NS = J;
  function spring(st, i, want, k, c, dt) {
    const q = st.sp, v = st.sv, n = Math.ceil(dt / 0.0085); for (let j = 0; j < n; j++) { const h = dt / n; v[i] += ((want - q[i]) * k - v[i] * c) * h; q[i] += v[i] * h; } return q[i];
  }
  const turnTo = (st, i, want, k, c, dt) => spring(st, i, st.sp[i] + wrap(want - st.sp[i]), k, c, dt);

  // Foot path over one gait cycle. Returns [offset along travel, height, pitch] for stride length S.
  function gait(ph, duty, S, run) {
    ph -= floor(ph);
    if (ph < duty) { const u = ph / duty; return [S * (0.5 - u), 0, u > 0.62 ? (u - 0.62) * 1.5 * run : u < 0.15 ? -(0.15 - u) * 2 * run : 0]; }
    const u = (ph - duty) / (1 - duty), u2 = u * u, u3 = u2 * u, m = -S * 0.62;       // hermite back to the front
    const x = (2 * u3 - 3 * u2 + 1) * (-S / 2) + (u3 - 2 * u2 + u) * m + (-2 * u3 + 3 * u2) * (S / 2) + (u3 - u2) * m;
    const lift = sin(PI * Math.pow(u, 0.72));
    return [x, lift * lerp(2.5, 9, run), ((u < 0.5 ? sin(u * TAU) * 0.95 : -sin((u - 0.5) * TAU) * 0.35) + 0.57 * max(0, 1 - u * 5)) * run];
  }

  function basePose(P, p, st, dt, yA) {
    const vx = num(p.vx), vy = num(p.vy) / KY, busy = p.vault || p.dashT > 0;
    const k = damp(14, dt); st.sx = lerp(st.sx, clamp(vx, -420, 420), k); st.sy = lerp(st.sy, clamp(vy, -700, 700), k);
    const scr = hypot(vx, vy * KY), moving = scr > 26 && !p.downed;
    st.mv = lerp(st.mv, moving ? 1 : 0, damp(moving ? 16 : 13, dt)); if (st.mv < 0.004) st.mv = 0;
    if (scr > 5) st.move = atan2(vy, vx); else if (st.move === undefined) st.move = yA;
    // hips follow the travel direction, up to a twist limit; past ~100 degrees the legs run backwards instead
    const rel = wrap(st.move - yA); if (st.back ? abs(rel) < 1.6 : abs(rel) > 1.95) st.back = !st.back;
    const twist = clamp(st.back ? wrap(rel + PI) : rel, -0.95, 0.95), wantP = yA + lerp(0.3, twist, st.mv);
    // the gun arm comes up to fire and sinks again a little later; the chest turns the gun shoulder forward with it
    const gid = gunId(p.weapon && p.weapon.id), def = gunDef(gid), wst = p.wst || {}, sf = num(p.sinceFire, 9), draw = gid === 'longbow' && num(wst.charge) > 0, armed = !p.noGun, wantU = armed && !p.downed && (sf < 0.9 || draw || (def.holds && wst.on)) ? 1 : 0;
    st.up += (wantU - st.up) * damp(wantU ? 42 : 7, dt); const U = armed ? st.up : 0, cy0 = lerp(armed ? 0.2 : 0.1, def.pair ? 0 : (def.brace ? -0.08 : -0.3) - 1.3 * max(0, -cos(yA)) * max(0, -sin(yA)) * smooth((-cos(yA) - 0.48) / 0.2), U);
    if (st.pyaw === null) { st.sp[S_PYAW] = wantP; st.sp[S_CYAW] = yA + cy0; st.sp[S_HYAW] = yA + 0.04; }
    st.pyaw = turnTo(st, S_PYAW, wantP, 330, 24, dt); st.cyaw = turnTo(st, S_CYAW, yA + cy0 + twist * 0.12 * st.mv, 780, 36, dt); st.hyaw = turnTo(st, S_HYAW, yA + 0.04, 1000, 40, dt);

    const F0 = cos(yA), F1 = sin(yA), R0 = -F1, R1 = F0, br = sin(st.breathe), r1 = min(1, scr / 270);
    st.breathe += dt * 2.1;
    // gait: cycle length in screen px, shorter when running up/down the screen because of foreshortening
    const md = scr > 1 ? abs(vy * KY) / scr : 0, proj = lerp(1, KY, md * md);
    const cyc = lerp(98, 80, md) * lerp(0.5, 1, r1) * (st.back ? 0.86 : 1), S = min(27, lerp(0.55, 0.29, r1) * cyc / proj), duty = clamp(S * proj / cyc, 0.12, 0.6);
    const dist = hypot(num(p.x) - st.x, num(p.y) - st.y); if (!busy && dist < 60) st.phase = (st.phase + dist / cyc) % 1;
    const M0 = cos(st.move), M1 = sin(st.move), ps = sin(st.pyaw), pc = cos(st.pyaw), w = lerp(2.9, 1.9, r1);
    if (p.stand) { st.still = abs(wrap(yA - num(st.lastA))) < 0.002 ? num(st.still) + dt : 0; st.lastA = yA; }
    const far = !p.stand ? 3.2 : st.still > 0.25 ? 0.9 : 2.6, offYaw = !p.stand ? 0.55 : st.still > 0.25 ? 0.14 : 0.42;      // on a menu stand the feet end up exactly in the pose
    for (let i = 0; i < 2; i++) {
      const o = i ? RF : LF, f = st.feet[i], sd = i ? 1 : -1, [gx, gz, gp] = gait(st.phase + (i ? 0 : 0.5), duty, S, r1);
      const rx = -ps * sd * w + M0 * gx, ry = pc * sd * w + M1 * gx, ryaw = st.pyaw + sd * 0.06;
      // standing feet stay planted and take little steps when they end up too far from the stance
      f.x -= num(p.x) - st.x; f.y -= (num(p.y) - st.y) / KY;
      const ff = p.stand ? (i ? 1.9 : -0.9) : i ? -3.2 : 3, fs = sd * (p.stand ? (i ? 5.3 : 4.3) : 3.7);
      const tx = F0 * ff + R0 * fs, ty = F1 * ff + R1 * fs, tyaw = yA + (p.stand ? (i ? 0.5 : -0.22) : i ? 0.7 : 0);
      if (!st.init || busy) { f.x = tx; f.y = ty; f.yaw = tyaw; f.s = 1; f.z = 0; }
      else if (st.mv > 0.55) { f.x = rx; f.y = ry; f.yaw = ryaw; f.s = 1; f.z = gz; }
      else {
        if (f.s >= 1 && st.feet[1 - i].s >= (p.stand ? 0.9 : 0.75) && (hypot(tx - f.x, ty - f.y) > far || abs(wrap(tyaw - f.yaw)) > offYaw)) { f.s = 0; f.d = !p.stand ? 0.17 : lerp(0.36, 0.2, smooth((abs(wrap(tyaw - f.yaw)) - 0.5) / 0.9)); f.fx = f.x; f.fy = f.y; f.fyaw = f.yaw; }
        if (f.s < 1) { f.s = min(1, f.s + dt / (f.d || 0.17)); const e = smooth(f.s); f.x = lerp(f.fx, tx, e); f.y = lerp(f.fy, ty, e); f.yaw = f.fyaw + wrap(tyaw - f.fyaw) * e; f.z = p.stand ? sin(PI * f.s) ** 2 * 1.7 : sin(PI * f.s) * 2.6; } else f.z *= exp(-dt * 20);
      }
      P[o] = lerp(f.x, rx, st.mv); P[o + 1] = lerp(f.y, ry, st.mv); P[o + 2] = lerp(f.z, gz, st.mv); P[o + 3] = gp * st.mv * (st.back ? -0.55 : 1); P[o + 4] = f.yaw + wrap(ryaw - f.yaw) * st.mv;
    }
    st.init = true;
    const bob = -cos(2 * TAU * (st.phase - duty / 2)), sway = sin(TAU * (st.phase - duty / 2 + 0.25)), mv = st.mv;
    // lean into travel, plus a kick from acceleration
    const nl = 1 / 270, ax = clamp((vx - st.sx) * nl, -0.6, 0.6), ay = clamp((vy - st.sy) * nl, -0.6, 0.6), lean = st.back ? 0.08 : 0.3;
    const wx = clamp(st.sx * nl, -1.1, 1.1) * lean + ax * 0.34, wy = clamp(st.sy * nl * KY, -1.1, 1.1) * lean * 1.2 + ay * 0.24;
    const lx = clamp(spring(st, S_LX, wx, 210, 15, dt), -0.8, 0.8), ly = clamp(spring(st, S_LY, wy, 210, 15, dt), -0.8, 0.8);          // chest swings past upright on a stop, then settles
    const hx = clamp(spring(st, S_HX, lx, 300, 17, dt), -0.8, 0.8), hy = clamp(spring(st, S_HY, ly, 300, 17, dt), -0.8, 0.8);           // the head follows a beat later
    const dip = spring(st, S_Z, -min(1, hypot(ax, ay)) * 2.6, 260, 17, dt);
    P[X_] = -R0 * br * 0.12 + M0 * mv * 0.6 - sway * ps * 0.6 * mv; P[Y_] = -R1 * br * 0.12 + M1 * mv * 0.6 + sway * pc * 0.6 * mv;
    P[Z_] = lerp(22.6 + br * 0.16, 21.4 + bob * 1.4 * r1, mv) + min(0.2, dip);
    P[PYAW] = st.pyaw + sin(TAU * st.phase) * 0.18 * mv; P[PTX] = lx * 0.6; P[PTY] = ly * 0.6;
    P[CYAW] = st.cyaw - sin(TAU * st.phase) * 0.14 * mv; P[CTX] = lx + F0 * (0.06 + br * 0.012); P[CTY] = ly + F1 * (0.06 + br * 0.012);
    P[HYAW] = st.hyaw; P[HTX] = lx * 0.3 + (hx - lx) * 1.1 + F0 * 0.02; P[HTY] = ly * 0.3 + (hy - ly) * 1.1 + F1 * 0.02;
    // free hands: hang at the side, pump while running. The gun arm swings less and a beat later: it is heavy.
    const C0 = cos(st.cyaw), C1 = sin(st.cyaw), bx = P[X_] + lx * 9, by = P[Y_] + ly * 9, run = mv * r1;
    for (let i = 0; i < 2; i++) { const o = i ? RH : LH, sd = i ? 1 : -1, sw = -sd * cos(TAU * st.phase) * (st.back ? -0.7 : 1) * run, f = lerp(2.4, 4 + sw * 8, run), q = lerp(8.4, 7.2, run) * sd; P[o] = bx + C0 * f - C1 * q; P[o + 1] = by + C1 * f + C0 * q; P[o + 2] = lerp(18.6 + br * 0.3, 22.5 + sw * 2.6 + bob * 0.6, run) + min(0.2, dip); P[o + 3] = 1; }
    // GX..GZ: which way the gun arm's elbow points from the shoulder. Raised, the barrel lies exactly along the aim; recoil runs through the whole arm.
    const g = st.gun, pu = g ? g.cd0 - g.cd : 0, ks = gid === 'pulsar' ? (pu > 0 ? (pu < 0.11 ? pu % 0.055 : pu - 0.11) : 9) : draw ? 9 : sf, kick = armed && ks < 0.4 ? exp(-ks * 15) * num(def.kick, 1) : 0, sw = cos(TAU * (st.phase - 0.07)) * (st.back ? -0.6 : 1) * run;
    const lo = smooth((-F0 - 0.48) / 0.2);                  // aiming up the screen the elbow stands out to the side, up-left it reaches forward: so the body never hides the whole gun
    const ef = lerp(0.6 - sw * 2.6, 1.6 - kick * 5 + 9 * max(0, -F0) * max(0, -F1) * lo, U), es = lerp(1.9, num(def.out, 2.4) + 5 * max(0, -F1) * (1 - 0.8 * lo), U); P[GX] = F0 * ef + R0 * es; P[GY] = F1 * ef + R1 * es; P[GZ] = -7.7; if (def.pair) { const l2 = smooth((F0 - 0.48) / 0.2), lf = 1.6 - kick * 5 + 9 * max(0, F0) * max(0, -F1) * l2, ls = num(def.out, 2.4) + 5 * max(0, -F1) * (1 - 0.8 * l2); st.mir = [F0 * lf - R0 * ls, F1 * lf - R1 * ls, -7.7]; }
    P[GYAW] = yA + (1 - U) * (0.12 + clamp(wrap(st.cyaw - yA - cy0), -0.7, 0.7)); P[GPIT] = lerp(lerp(-1.02 + br * 0.02, -0.6 - sw * 0.24 + bob * 0.05, run), kick * 0.13, U);
    P[CTX] -= F0 * kick * 0.12; P[CTY] -= F1 * kick * 0.12; P[HTX] -= F0 * kick * 0.05; P[HTY] -= F1 * kick * 0.05; P[CYAW] += kick * 0.16; P[KNEE] = 0.16;
  }

  // ---- p.stand: the pose for menu screens. Weight on the left leg, right foot a little ahead and turned out, chest up, chin level, the gun arm carried.
  // Nothing here repeats on a beat: breath, weight and glances run on their own clocks with random waits, every move starts and ends at rest.
  const ease5 = (u) => u * u * u * (u * (u * 6 - 15) + 10), between = (a, b) => a + Math.random() * (b - a);
  const glide = (o, dt) => { o.u = min(1, o.u + dt / o.d); return lerp(o.a, o.b, ease5(o.u)); };
  const move = (o, to, d) => { o.a = lerp(o.a, o.b, ease5(o.u)); o.b = to; o.u = 0; o.d = d; };
  function standPose(P, p, st, dt, yA) {
    const s = st.stood || (st.stood = { b: Math.random() * TAU, w: { a: 1, b: 1, u: 1, d: 1 }, wt: between(4, 8), l: { a: 0, b: 0, u: 1, d: 1 }, lt: between(3.5, 9), t: Math.random() * 90 });
    s.t += dt; s.b += dt * (1.45 + 0.12 * sin(s.t * 0.23)); s.wt -= dt; s.lt -= dt;
    if (s.wt < 0) { move(s.w, abs(s.w.b - 1) < 0.2 ? between(0.05, 0.4) : between(0.85, 1.15), between(1.2, 1.7)); s.wt = between(5, 9); }
    if (s.lt < 0) { const away = abs(s.l.b) > 0.1; move(s.l, away ? 0 : (Math.random() < 0.5 ? -1 : 1) * between(0.3, 0.55), away ? between(0.7, 1) : between(0.55, 0.85)); s.lt = away ? between(6, 13) : between(1.6, 3); }
    const W = glide(s.w, dt), look = glide(s.l, dt), br = sin(s.b), slow = sin(s.t * 0.37) * 0.6 + sin(s.t * 0.59 + 2) * 0.4;
    const n = clamp(num(p.nod), 0, 1), nod = n > 0 && n < 1 ? smooth(n / 0.16) * -0.05 * (1 - smooth((n - 0.16) / 0.14)) + 0.3 * smooth((n - 0.14) / 0.24) * (1 - smooth((n - 0.46) / 0.5)) : 0;
    const F0 = cos(yA), F1 = sin(yA), R0 = -F1, R1 = F0, k = P, id = gunId(p.weapon && p.weapon.id), pair = !p.noGun && gunDef(id).pair;
    k[X_] = -R0 * 1.9 * W - F0 * 0.2; k[Y_] = -R1 * 1.9 * W - F1 * 0.2; k[Z_] = 22.9 + 0.12 * W + br * 0.05;
    k[PYAW] = st.pyaw - 0.3 + 0.12; k[PTX] = R0 * 0.14 * W; k[PTY] = R1 * 0.14 * W;                  // the free hip drops, the shoulders tip the other way
    k[CYAW] = st.cyaw - (p.noGun ? 0.1 : 0.2) - 0.08 + slow * 0.015 + look * 0.1; k[CTX] = -F0 * (0.075 + br * 0.012) - R0 * 0.075 * W + F0 * nod * 0.14; k[CTY] = -F1 * (0.075 + br * 0.012) - R1 * 0.075 * W + F1 * nod * 0.14;
    const eye = wrap(PI / 2 - yA), to = clamp(eye, -0.55, 0.55) * (1 - smooth((abs(eye) - 1.3) / 0.9));                                 // eyes to the viewer while that is a comfortable turn
    k[HYAW] = st.hyaw - 0.04 + to + look - slow * 0.02; k[HTX] = F0 * (0.035 + nod) - k[CTX] * 0.35 + R0 * 0.02 * W; k[HTY] = F1 * (0.035 + nod) - k[CTY] * 0.35 + R1 * 0.02 * W;
    // the gun arm: elbow out and back, forearm carried across the front, muzzle down and away. The other hand hangs as a loose fist.
    const sh = k[CYAW], C0 = cos(sh), C1 = sin(sh), arm = STANDARM;
    k[GX] = C0 * arm.f - C1 * arm.s; k[GY] = C1 * arm.f + C0 * arm.s; k[GZ] = -7.2; k[GYAW] = sh + arm.yaw + slow * 0.02; k[GPIT] = arm.pit + br * 0.012 + W * 0.015;
    const hx = k[X_] - R0 * 0.4 * W, hy = k[Y_] - R1 * 0.4 * W;
    k[LH] = hx + C0 * 3.4 + C1 * 9.3; k[LH + 1] = hy + C1 * 3.4 - C0 * 9.3; k[LH + 2] = 19.9 + br * 0.14; k[LH + 3] = 1;
    k[RH] = hx + C0 * 2.6 - C1 * 9.3; k[RH + 1] = hy + C1 * 2.6 + C0 * 9.3; k[RH + 2] = 19.2 + br * 0.14; k[RH + 3] = 1;
    k[KNEE] = 0.26;
  }
  const STANDARM = { f: -2.7, s: 4.1, yaw: 0.32, pit: -0.5 };

  // Actions are layered over the locomotion pose; every one eases in and out by its own weight.
  const toward = (P, i, v, w) => { P[i] += (v - P[i]) * w; };
  const turn = (P, i, v, w) => { P[i] += wrap(v - P[i]) * w; };
  function foot(P, o, x, y, z, pitch, yaw, w) { toward(P, o, x, w); toward(P, o + 1, y, w); toward(P, o + 2, z, w); toward(P, o + 3, pitch, w); turn(P, o + 4, yaw, w); }
  function hand(P, o, x, y, z, w) { P[o] = x; P[o + 1] = y; P[o + 2] = z; P[o + 3] = min(P[o + 3], 1 - w); }
  function tilt(P, x, y, w, head = 0.5) { P[PTX] += x * w * 0.5; P[PTY] += y * w * 0.5; P[CTX] += x * w; P[CTY] += y * w; P[HTX] += x * w * head; P[HTY] += y * w * head; }
  // Blade angle around the aim over time: small wind-up, fast strike, a little overshoot, then it drifts back.
  const swingAt = (q) => { const k = clamp((q - 0.025) / 0.125, 0, 1); return -1.15 - 0.4 * smooth(q / 0.03) + 3.02 * (1 - Math.pow(1 - k, 2.2)) * smooth(k * 3) - 0.35 * smooth((q - 0.17) / 0.25); };
  const br0 = (st) => sin(st.breathe) * 0.4;
  const root = { a: 0, x: 1, y: 0, z: 17, dz: 0, tuck: 0 };
  function actions(P, p, st, dt, yA, fly) {
    const F0 = cos(yA), F1 = sin(yA), R0 = -F1, R1 = F0; root.a = 0; root.dz = 0; root.tuck = 0; st.swing = null;
    // dash: coil onto the back foot, stretch into a long low lunge, then plant the front foot and brake
    const dashing = p.dashT > 0; if (dashing && st.dash < 0.3 && st.dashA > 0.1) st.dashA = 0; st.dashA += dt; st.dash += ((dashing ? 1 : 0) - st.dash) * damp(dashing ? 46 : 15, dt);
    if (dashing) st.brake = 1; else { st.brake = max(0, st.brake - dt / 0.3); if (p.vault || p.downed) st.brake = 0; }
    if (dashing) st.dyaw = worldYaw(atan2(num(p.dashDy), num(p.dashDx, 1)));
    { const h = min(dt, 0.033), want = dashing || p.vault ? 1 : 0; st.finV += ((want - st.fin) * 420 - st.finV * 19) * h; st.fin = clamp(st.fin + st.finV * h, -0.2, 1.25); }   // back plates pop open with a little bounce
    st.jet += ((dashing ? 1 : 0) - st.jet) * damp(dashing ? 60 : 16, dt);
    if (st.dash > 0.01 && !p.vault && fly) {               // flying suit: flat out, legs trailing, one palm pushing back
      const w = st.dash, m = st.dyaw || 0, D0 = cos(m), D1 = sin(m), S0 = -D1, S1 = D0, py = yA + clamp(wrap(m - yA), -1.3, 1.3); P[Z_] -= 2 * w; P[X_] -= D0 * 1 * w; P[Y_] -= D1 * 1 * w; turn(P, PYAW, py, w); tilt(P, D0 * 0.85, D1 * 0.85, w, -0.25);
      P[PTX] += D0 * 0.35 * w; P[PTY] += D1 * 0.35 * w; foot(P, LF, -D0 * 21 - S0 * 2.4, -D1 * 21 - S1 * 2.4, 13, 1.5, m, w); foot(P, RF, -D0 * 18.5 + S0 * 2.4, -D1 * 18.5 + S1 * 2.4, 9.5, 1.4, m, w);
      P[GX] += D0 * 5 * w; P[GY] += D1 * 5 * w; P[GPIT] *= 1 - w; hand(P, LH, -D0 * 7 - S0 * 9, -D1 * 7 - S1 * 9, 15, w);
    } else if (st.dash > 0.01 && !p.vault) {
      const w = st.dash, go = smooth((st.dashA - 0.02) / 0.09), m = st.dyaw || 0, D0 = cos(m), D1 = sin(m), rel = wrap(m - yA), py = yA + clamp(rel, -1.3, 1.3), ln = lerp(0.3, 0.72, go); P[Z_] -= lerp(8, 4.4, go) * w; P[X_] += D0 * lerp(-3, 2.5, go) * w; P[Y_] += D1 * lerp(-3, 2.5, go) * w; turn(P, PYAW, py, w); tilt(P, D0 * ln, D1 * ln, w, 0.25);
      foot(P, LF, D0 * lerp(3, 12, go), D1 * lerp(3, 12, go), lerp(1.5, 5.5, go), lerp(0.1, -0.35, go), py, w); foot(P, RF, -D0 * lerp(9, 18, go), -D1 * lerp(9, 18, go), lerp(0.4, 5, go), lerp(0.5, 1.25, go), py, w); P[GX] += D0 * lerp(-4, 3, go) * w; P[GY] += D1 * lerp(-4, 3, go) * w; toward(P, GPIT, lerp(-0.5, -0.05, go), w * (1 - 0.8 * st.up)); hand(P, LH, P[X_] - R0 * 8 - D0 * lerp(-6, 3, go), P[Y_] - R1 * 8 - D1 * lerp(-6, 3, go), lerp(14, 19, go), w);
    }
    if (!dashing && st.brake > 0 && !p.vault) {            // recovery: weight thrown back against the slide, rising as it fades
      const u = 1 - st.brake, w = smooth(u / 0.22) * (1 - smooth((u - 0.4) / 0.6)) * (1 - 0.55 * st.mv), m = st.dyaw || 0, D0 = cos(m), D1 = sin(m), py = yA + clamp(wrap(m - yA), -1.3, 1.3);
      P[Z_] -= 4.2 * w; P[X_] -= D0 * 3 * w; P[Y_] -= D1 * 3 * w; tilt(P, -D0 * 0.34, -D1 * 0.34, w, -0.5);
      if (st.mv < 0.5) { const f = w * (1 - st.mv * 2); foot(P, LF, D0 * 9, D1 * 9, 0, -0.25 * (1 - u), py, f); foot(P, RF, -D0 * 6, -D1 * 6, 0, 0.4, py, f); }
    }
    // vaults over low cover
    const v = p.vault;
    if (v) {
      const k = clamp(num(v.k), 0, 1), w = min(smooth(k / 0.2), 1 - smooth((k - 0.82) / 0.18)), m = worldYaw(atan2(num(v.dy), num(v.dx, 1))), M0 = cos(m), M1 = sin(m), s = num(v.side, 1), S0 = -M1 * s, S1 = M0 * s;
      if (v.style === 'roll') {
        turn(P, PYAW, m, w); turn(P, CYAW, m, w); turn(P, HYAW, m, w); turn(P, GYAW, m, w); toward(P, Z_, 17, w); tilt(P, M0 * 1.05, M1 * 1.05, w, 0.7);
        foot(P, LF, M0 * 7 + M1 * 2.4, M1 * 7 - M0 * 2.4, 9, 0.5, m, w); foot(P, RF, M0 * 7 - M1 * 2.4, M1 * 7 + M0 * 2.4, 9, 0.5, m, w); toward(P, GX, M0 * 5 - M1, w); toward(P, GY, M1 * 5 + M0, w); toward(P, GZ, -6, w); toward(P, GPIT, -1.15, w); hand(P, LH, M0 * 9 + M1 * 4, M1 * 9 - M0 * 4, 14, w);
        root.a = TAU * smooth(k); root.x = M0; root.y = M1; root.z = 17; root.dz = -7 * w; root.tuck = w;
      } else if (v.style === 'hurdle') {
        const a = s > 0 ? RF : LF, b = s > 0 ? LF : RF; turn(P, PYAW, m, w * 0.8); tilt(P, M0 * 0.34, M1 * 0.34, w, 0.2);
        foot(P, a, M0 * 16, M1 * 16, lerp(15, 6, k), -0.35, m, w); foot(P, b, -M0 * 10 - S0 * 5, -M1 * 10 - S1 * 5, lerp(8, 13, k), 1.1, m, w);
        P[GX] += M0 * 2.5 * w; P[GY] += M1 * 2.5 * w; toward(P, GPIT, -0.25, w * (1 - st.up)); hand(P, LH, -M0 * 6 + M1 * 11, -M1 * 6 - M0 * 11, 33, w);
      } else {
        // hip slide: sit on the edge, lean back on one planted hand and swing both straight legs round from the side to the front
        const th = lerp(-0.35, 1.5, smooth((k - 0.05) / 0.62)), dir = (a, r) => [S0 * cos(a) * r + M0 * sin(a) * r, S1 * cos(a) * r + M1 * sin(a) * r], drop = smooth((k - 0.7) / 0.3), A = dir(th, 19), B = dir(th - 0.3, 17), near = -S0 * R0 - S1 * R1 > 0 ? RH : LH;
        root.tuck = 0.55 * w; if (st.vOf !== v) { st.vOf = v; st.vHand = near; }
        toward(P, Z_, lerp(4.6, 8, drop), w); toward(P, X_, 0, w); toward(P, Y_, 0, w); turn(P, PYAW, m + s * lerp(1.25, 0.05, smooth((k - 0.05) / 0.62)), w); P[KNEE] = lerp(P[KNEE], 0.1, w);
        const back = 0.86 - 0.55 * drop; P[CTX] += (-M0 * back - S0 * 0.34) * w; P[CTY] += (-M1 * back - S1 * 0.34) * w; P[HTX] += (M0 * 0.4 + S0 * 0.2) * w; P[HTY] += (M1 * 0.4 + S1 * 0.2) * w; P[PTX] -= M0 * 0.4 * w; P[PTY] -= M1 * 0.4 * w;
        foot(P, LF, A[0], A[1], lerp(5, 1, drop), -0.35, m + s * (PI / 2 - th), w); foot(P, RF, B[0], B[1], lerp(8.5, 2, drop), -0.35, m + s * (PI / 2 - th), w);
        toward(P, GX, F0 * 2 + R0 * 4, w); toward(P, GY, F1 * 2 + R1 * 4, w); toward(P, GZ, -6, w); toward(P, GPIT, 0.05, w); if (st.vHand === RH && !p.noGun) hand(P, LH, S0 * 11 - M0 * 3, S1 * 11 - M1 * 3, 22, w * (1 - drop)); else hand(P, st.vHand, -S0 * 8 - M0 * lerp(4, 11, k), -S1 * 8 - M1 * lerp(4, 11, k), 0.6, w * (1 - drop));
      }
    }
    // flying suit at rest: the free hand drops off the gun and shows its lit palm
    if (fly) { const calm = num(p.sinceFire, 9) > 0.7 && st.mv < 0.2 && !dashing && !v && !p.downed && num(p.meleeCd) <= 0.1 ? 1 : 0; st.calm += (calm - st.calm) * damp(calm ? 7 : 22, dt); if (st.calm > 0.02) { const w = st.calm, k = smooth(w); hand(P, LH, lerp(P[LH], -R0 * 10.5 + F0 * 5, k), lerp(P[LH + 1], -R1 * 10.5 + F1 * 5, k), lerp(P[LH + 2], 18 + br0(st), k), k); } }
    // landing squash
    const ld = clamp(num(p.landT) / 0.15, 0, 1); if (ld > 0) { const q = sin(PI * ld); P[Z_] -= 5.5 * q; P[GPIT] -= 0.3 * q * (1 - st.up); tilt(P, F0 * 0.25, F1 * 0.25, q); }
    // energy blade: cock back, whip across the aim, carry through and settle; hips and chest lead, the arm follows
    const cd = num(p.meleeCd), q = 0.65 - cd;
    if (cd > 0 && q >= 0 && q < 0.52 && !p.downed) {
      const w = smooth(q / 0.045 + 0.25) * (1 - smooth((q - 0.27) / 0.25)), off = swingAt(q), lead = swingAt(q + 0.03), a = worldYaw(num(p.aim) + off), up = 1 - smooth((q - 0.02) / 0.13), hit = sin(PI * clamp((q - 0.03) / 0.2, 0, 1)), r = lerp(10.5, 14.5, hit);
      P[CYAW] += lead * 0.66 * w; P[PYAW] += lead * 0.3 * w; P[HYAW] += lead * 0.12 * w; const step = lerp(-1.5, 4.2, smooth(q / 0.1)) * w; P[X_] += F0 * step; P[Y_] += F1 * step; P[Z_] -= 2.6 * hit * w; tilt(P, F0 * lerp(0.26, -0.12, up) + R0 * lead * 0.1, F1 * lerp(0.26, -0.12, up) + R1 * lead * 0.1, w, 0.2);
      hand(P, LH, F0 * 4 + cos(a) * r, F1 * 4 + sin(a) * r, lerp(21, 31, up) + 2 * smooth((q - 0.2) / 0.1), w); P[GX] += (R0 * 1.5 - F0 * 4) * w; P[GY] += (R1 * 1.5 - F1 * 4) * w; toward(P, GPIT, -0.6, w);
      st.swing = { off, tail: swingAt(q - 0.085), aim: num(p.aim), on: smooth(q / 0.035 + 0.15) * (1 - smooth((q - 0.23) / 0.12)), fade: 1 - smooth((q - 0.12) / 0.11), held: w > 0.4 };
    }
    // hurt flinch
    const hu = clamp((num(p.hurtT) - 0.58) / 0.27, 0, 1); if (hu > 0) { const j = hu * hu; tilt(P, -F0 * 0.42, -F1 * 0.42, j, 0.8); P[Z_] -= 2 * j; }
    // power-down slump: drops to its knees and folds over; plays backwards on revive
    st.down = clamp(st.down + (p.downed ? dt / 0.6 : -dt / 0.5), 0, 1);
    if (st.down > 0) {
      const w = smooth(st.down * 1.5), w2 = smooth(st.down * 1.8 - 0.8); toward(P, X_, 0, w); toward(P, Y_, 0, w); toward(P, Z_, 8.5, w); tilt(P, F0 * 0.6, F1 * 0.6, w2, 0.9);
      foot(P, LF, -F0 * 7 - R0 * 3.4, -F1 * 7 - R1 * 3.4, 0, 1.25, yA, w); foot(P, RF, -F0 * 7 + R0 * 3.4, -F1 * 7 + R1 * 3.4, 0, 1.25, yA, w);
      hand(P, LH, F0 * 5 - R0 * 7.5, F1 * 5 - R1 * 7.5, 1.5, w2); hand(P, RH, F0 * 5 + R0 * 7.5, F1 * 5 + R1 * 7.5, 1.5, w2); toward(P, GX, F0 * 4 + R0 * 3, w); toward(P, GY, F1 * 4 + R1 * 3, w); toward(P, GZ, -5, w); toward(P, GPIT, -0.9, w);
    }
  }
  // Rotate every frame made so far about a horizontal axis (somersault).
  function applyRoot() {
    if (!root.a && !root.dz) return; const c = cos(root.a), s = sin(root.a), ux = -root.y, uy = root.x;
    for (let i = 0; i < nf; i++) {
      const m = frames[i].m, o = frames[i].o; for (let j = 0; j < 3; j++) { const v = rodr([m[j], m[j + 3], m[j + 6]], ux, uy, c, s); m[j] = v[0]; m[j + 3] = v[1]; m[j + 6] = v[2]; }
      const v = rodr([o[0], o[1], o[2] - root.z], ux, uy, c, s); o[0] = v[0]; o[1] = v[1]; o[2] = v[2] + root.z + root.dz;
    }
  }
  // The blade itself: a crescent smear plus a solid edge from the hand to full reach (72 px on screen).
  const BLADES = [{ w: 2.6, r: 72, bend: 0 }, { w: 3.4, r: 70, bend: 9 }, { w: 1.5, r: 74, bend: 0, twin: 0.13 }, { w: 5, r: 70, bend: 0, blunt: true }, { w: 3.2, r: 70, bend: -12 }, { w: 1.4, r: 78, bend: 0 }, { w: 3.6, r: 72, bend: 5 }];
  function putBlade(st, ha, blade, px, py) {
    const w = st.swing, B = BLADES[blade] || BLADES[0], a = w.aim + w.off, k = w.on, behind = sin(a) < -0.15; if (k <= 0.02) return;
    putFn((ctx, ox, oy, pal) => {
      const hx = ox + ha[0], hy = oy + ha[1] * KY - ha[2], span = a - w.aim - w.tail;
      if (span > 0.03 && w.fade > 0.02) {                 // smear: one tapering crescent, fading smoothly towards its tail
        const a0 = a - span, N = 14, X = cos(a) * B.r, Y = sin(a) * B.r, el = hypot(hx - px - X, hy - py - Y) || 1, ex = (hx - px - X) / el, ey = (hy - py - Y) / el;
        // the inner edge is the blade itself carried back along the swing, so the smear always starts exactly on the blade
        const lens = (r, th) => { ctx.beginPath(); ctx.arc(px, py, r, a0, a); for (let i = N; i >= 0; i--) { const u = i / N, l = min(th, el * 0.9) * Math.pow(u, 0.8), k = r / B.r, x = X * k + ex * l, y = Y * k + ey * l, c = cos(span * (u - 1)), d = sin(span * (u - 1)); ctx.lineTo(px + x * c - y * d, py + x * d + y * c); } ctx.closePath(); };
        const paint = (rgbs, m) => { if (!ctx.createConicGradient) { ctx.globalAlpha = m * 0.5; return `rgb(${rgbs})`; } const g = ctx.createConicGradient(a0, px, py), e = min(1, span / TAU); g.addColorStop(0, `rgba(${rgbs},0)`); g.addColorStop(e * 0.5, `rgba(${rgbs},${m * 0.3})`); g.addColorStop(e, `rgba(${rgbs},${m})`); g.addColorStop(min(1, e + 0.2), `rgba(${rgbs},${m})`); g.addColorStop(min(1, e + 0.21), `rgba(${rgbs},0)`); return g; };
        const f = w.fade; ctx.fillStyle = paint('127,247,255', 0.62 * f); lens(B.r + 1, 40 * f + 4); ctx.fill(); ctx.fillStyle = paint('235,255,255', 0.85 * f); lens(B.r, 9 * f + 1); ctx.fill();
      }
      ctx.globalAlpha = 1;
      for (const o of B.twin ? [B.twin, -B.twin] : [0]) {
        const r = lerp(20, B.r, k), tx = px + cos(a + o) * r, ty = py + sin(a + o) * r, d = atan2(ty - hy, tx - hx), nx = -sin(d), ny = cos(d), mx = (hx + tx) / 2 + nx * -B.bend, my = (hy + ty) / 2 + ny * -B.bend;
        const shape = (g) => { ctx.beginPath(); ctx.moveTo(hx + nx * g * 0.7, hy + ny * g * 0.7); ctx.quadraticCurveTo(mx + nx * g * 1.2, my + ny * g * 1.2, tx + (B.blunt ? nx * g : 0), ty + (B.blunt ? ny * g : 0)); if (B.blunt) ctx.lineTo(tx - nx * g * 0.4 - cos(d) * 9, ty - ny * g * 0.4 - sin(d) * 9); ctx.quadraticCurveTo(mx - nx * g, my - ny * g, hx - nx * g * 0.7, hy - ny * g * 0.7); ctx.closePath(); };
        shape(B.w); ctx.strokeStyle = pal.soft; ctx.lineWidth = 5; ctx.stroke(); ctx.fillStyle = pal.glow; ctx.fill(); shape(B.w * 0.45); ctx.fillStyle = '#ffffff'; ctx.fill();
      }
    }, behind ? -60 : 60);
  }

  // Boot, back and palm jets: a soft plume with a white-hot middle, pointing away from the travel direction.
  function putJets(st, chest, t) {
    const k = st.jet, m = st.dyaw || 0, dx = -cos(m), dy = -sin(m), src = [[st.soles[0], 13, 2.6, 0], [st.soles[1], 13, 2.6, 1], [at(chest, -4.6, 1.5, 3), 9, 1.7, 2], [at(chest, -4.6, -1.5, 3), 9, 1.7, 3]]; if (st.palm) src.push([st.palm, 9, 1.8, 4]);
    for (const [q, len, w, i] of src) {
      const f = len * k * (0.86 + 0.14 * sin(t * 71 + i * 2.1)), wd = w * (0.6 + 0.4 * k), ex = dx * f, ey = dy * f * KY + 0.18 * f, l = hypot(ex, ey) || 1, nx = -ey / l, ny = ex / l;
      putFn((ctx, ox, oy, pal) => {
        const x = ox + q[0], y = oy + q[1] * KY - q[2], fl = (g, e) => { ctx.beginPath(); ctx.moveTo(x + nx * g * 0.7, y + ny * g * 0.7); ctx.quadraticCurveTo(x + ex * 0.35 * e + nx * g * 1.5, y + ey * 0.35 * e + ny * g * 1.5, x + ex * e, y + ey * e); ctx.quadraticCurveTo(x + ex * 0.35 * e - nx * g * 1.5, y + ey * 0.35 * e - ny * g * 1.5, x - nx * g * 0.7, y - ny * g * 0.7); ctx.closePath(); ctx.fill(); };
        ctx.fillStyle = pal.soft; fl(wd * 1.7, 1.25); ctx.fillStyle = pal.glow; fl(wd, 1); ctx.fillStyle = '#ffffff'; fl(wd * 0.45, 0.62);
      }, depth(q) - 1);
    }
  }

  // two-bone IK: returns [joint, end, bend direction]
  function ik(A, T, l1, l2, pole) {
    const d = sub(T, A), L = hypot(d[0], d[1], d[2]) || 1e-3, u = [d[0] / L, d[1] / L, d[2] / L], D = clamp(L, abs(l1 - l2) + 0.6, (l1 + l2) * 0.997);
    const a = (l1 * l1 - l2 * l2 + D * D) / (2 * D), h = sqrt(max(0, l1 * l1 - a * a)), k = pole[0] * u[0] + pole[1] * u[1] + pole[2] * u[2];
    const q = norm([pole[0] - u[0] * k, pole[1] - u[1] * k, pole[2] - u[2] * k]);
    return [[A[0] + u[0] * a + q[0] * h, A[1] + u[1] * a + q[1] * h, A[2] + u[2] * a + q[2] * h], [A[0] + u[0] * D, A[1] + u[1] * D, A[2] + u[2] * D], q];
  }

  // The face display: glowing eyes painted onto the curved face. `open` 0..1.4 scales their height.
  function putEyes(head, e, open, squint) {
    const c = at(head, 5, 0, 4), d = depth(c) + 6;
    if (e.plate) {                                          // eye slits, mouth and cheek seams on the angular faceplate
      const f = dirOf(head, 1, 0, 0), l = dirOf(head, 0, 1, 0), sees = (s, k) => f[1] + KY * f[2] + s * k * (l[1] + KY * l[2]) > 0.06; if (!sees(1, 0.9) && !sees(-1, 0.9)) return;
      putFn((ctx, ox, oy, pal) => {
        const P = (y, z) => { const q = at(head, ...e.plate(y, z)); ctx.lineTo(ox + q[0], oy + q[1] * KY - q[2]); }, seam = pal.c[GOLD * TONES];
        for (const s of [1, -1]) if (sees(s, 0.45)) {
          const k = max(0.18, open) * (1 - squint * 0.3), Z = (z, g) => 4.85 + (z - 4.6) * k + g, slit = (g) => { ctx.beginPath(); P(s * (0.72 - g), Z(4.36, -g)); P(s * (0.85 - g), Z(4.72, g)); P(s * 1.9, Z(4.92, g)); P(s * (2.75 + g), Z(5.02, g)); P(s * (2.6 + g), Z(4.5, -g)); P(s * 1.7, Z(4.34, -g)); ctx.closePath(); ctx.fill(); };
          ctx.fillStyle = INK; slit(0.24); ctx.fillStyle = pal.hot; slit(0);
          ctx.strokeStyle = seam; ctx.lineWidth = 0.3; ctx.beginPath(); P(s * 2.35, 4); P(s * 2.05, 2.9); P(s * 1.45, 2.1); P(s * 1.3, 0.9); ctx.stroke();
        }
        if (f[1] > -0.75) { ctx.strokeStyle = INK; ctx.lineWidth = 0.42; ctx.beginPath(); for (const y of [-1.25, -0.5, 0, 0.5, 1.25]) if (sees(sign(y), abs(y) * 0.4)) P(y, 1.75); ctx.stroke(); }
      }, d); return;
    }
    if (e.mono) {
      const n = dirOf(head, 1, 0, 0); if (n[1] + KY * n[2] < 0.05) return;
      putFn((ctx, ox, oy, pal) => {
        const ring = (r, ky, col) => { ctx.fillStyle = col; ctx.beginPath(); for (let i = 0; i < 16; i++) { const a = i / 16 * TAU, q = at(head, e.x, cos(a) * r, e.z + clamp(sin(a) * r, -r * ky, r * ky * (1 - squint * 0.7))); ctx.lineTo(ox + q[0], oy + q[1] * KY - q[2]); } ctx.closePath(); ctx.fill(); };
        ring(e.r * 1.15, max(0.12, open), pal.glow); ring(e.r * 0.6, max(0.1, open), pal.hot);
      }, d); return;
    }
    const m = head.m, vx = m[3] + KY * m[6], vy = m[4] + KY * m[7], seen = atan2(vy * e.rs, vx * e.rf);     // face angle nearest the camera
    if (e.slit) {
      const lo = max(-e.slit, seen - 1.45), hi = min(e.slit, seen + 1.45); if (hi - lo < 0.06) return;
      putFn((ctx, ox, oy, pal) => {
        const h = e.h * max(0.14, open) * (1 - squint * 0.45), trace = (g) => { ctx.beginPath(); for (let i = 0; i < 20; i++) { const k = i < 10 ? i / 9 : (19 - i) / 9, th = lerp(lo, hi, k), up = i < 10 ? 1 : -1, q = at(head, (e.of || 0) + cos(th) * (e.rf + 0.06), sin(th) * (e.rs + 0.06), e.z + up * (h * (0.55 + 0.45 * abs(th) / e.slit) + g)); ctx.lineTo(ox + q[0], oy + q[1] * KY - q[2]); } ctx.closePath(); };
        ctx.fillStyle = pal.soft; trace(0.45); ctx.fill(); ctx.fillStyle = pal.hot; trace(0); ctx.fill();
      }, d); return;
    }
    for (const s of [1, -1]) {
      const n = e.flat ? dirOf(head, 1, 0, 0) : dirOf(head, cos(e.a) / e.rf, s * sin(e.a) / e.rs, 0); if (n[1] + KY * n[2] < 0.008) continue;
      putFn((ctx, ox, oy, pal) => {
        const z = e.sc ? e.sc[s > 0 ? 0 : 1] : 1, h = e.h * z * max(0.12, open), pw = e.pow || 0.6, ew = e.w * z;
        const trace = (gw, gh) => { ctx.beginPath(); for (let i = 0; i < 12; i++) { const a = i / 12 * TAU, cu = cos(a), sv = sin(a), u = sign(cu) * Math.pow(abs(cu), pw), v = sign(sv) * Math.pow(abs(sv), pw);
          const zz = e.z + v * (h + gh) + u * e.slant * 1.1 - (v > 0 ? squint * h * (0.9 - u * 0.9) : 0), th = e.flat ? 0 : clamp(s * (e.a + u * (ew + gw)), seen - 1.5, seen + 1.5);
          const q = e.flat ? at(head, e.flat, s * (e.a + u * (ew + gw * 4)), zz) : at(head, (e.of || 0) + cos(th) * (e.rf + 0.05), sin(th) * (e.rs + 0.05), zz); ctx.lineTo(ox + q[0], oy + q[1] * KY - q[2]); } ctx.closePath(); };
        ctx.fillStyle = pal.soft; trace(0.09, 0.5); ctx.fill(); ctx.fillStyle = pal.hot; trace(0, 0); ctx.fill();
      }, d);
    }
  }

  // ================================================================ springs
  // Chains live in absolute world space so they lag, whip and settle on their own.
  const OLD = new Float64Array(64);
  function chain(st, key, n, seg, anchor, rest, px, py, pz, dt, t, o) {
    const wx = px + anchor[0], wy = py / KY + anchor[1], wz = pz + anchor[2]; let c = st[key];
    if (!c || c.n !== n || hypot(c.q[0] - wx, c.q[1] - wy) > 150) { c = st[key] = { n, q: new Float64Array(n * 3), v: new Float64Array(n * 3) }; for (let i = 0; i < n; i++) { c.q[i * 3] = wx + rest[0] * seg * i; c.q[i * 3 + 1] = wy + rest[1] * seg * i; c.q[i * 3 + 2] = max(1, wz + rest[2] * seg * i); } }
    const q = c.q, v = c.v, steps = dt > 0 ? max(1, Math.ceil(dt / 0.009)) : 0, h = steps ? dt / steps : 0;
    for (let s = 0; s < steps; s++) {
      const x0 = q[0], y0 = q[1], z0 = q[2], f = (s + 1) / steps; q[0] = lerp(x0, wx, f); q[1] = lerp(y0, wy, f); q[2] = lerp(z0, wz, f);
      const dr = exp(-o.drag * h);
      for (let j = 3; j < n * 3; j++) OLD[j] = q[j];
      for (let i = 1; i < n; i++) {                         // integrate: push away from the back, gravity, flutter
        const j = i * 3, ph = t * o.freq - i * 0.8 + o.ph, k = i / n, w = sin(ph) * o.wind * k;
        v[j] = (v[j] + (rest[0] * o.push + w * rest[1]) * h) * dr; v[j + 1] = (v[j + 1] + (rest[1] * o.push - w * rest[0]) * h) * dr; v[j + 2] = (v[j + 2] + (-o.g + cos(ph * 1.3) * o.wind * 0.5 * k) * h) * dr;
        q[j] += v[j] * h; q[j + 1] += v[j + 1] * h; q[j + 2] += v[j + 2] * h;
        const cx = q[j] - px, cy = q[j + 1] - py / KY, r = hypot(cx, cy); if (i > 1 && r < 5 && r > 0.01 && q[j + 2] - pz < 34) { q[j] += cx / r * (5 - r) * 0.4; q[j + 1] += cy / r * (5 - r) * 0.4; }
      }
      for (let it = 0; it < 5; it++) for (let j = 3; j < n * 3; j += 3) {      // keep the links at length
        const dx = q[j] - q[j - 3], dy = q[j + 1] - q[j - 2], dz = q[j + 2] - q[j - 1], l = hypot(dx, dy, dz) || 1, e = (l - seg) / l, a = j === 3 ? 1 : 0.5, b = 1 - a;
        q[j] -= dx * e * a; q[j + 1] -= dy * e * a; q[j + 2] -= dz * e * a; q[j - 3] += dx * e * b; q[j - 2] += dy * e * b; q[j - 1] += dz * e * b;
        if (q[j + 2] < 0.8) q[j + 2] = 0.8;
      }
      for (let j = 3; j < n * 3; j++) v[j] = (q[j] - OLD[j]) / h;
    }
    const out = []; for (let i = 0; i < n; i++) out.push([q[i * 3] - px, q[i * 3 + 1] - py / KY, q[i * 3 + 2] - pz]); return out;
  }
  // Ribbon with constant screen width, two-tone, striped near the tip.
  function putRibbon(pts, w0, w1, d) {
    putFn((ctx, ox, oy, pal) => {
      const n = pts.length, a = [], b = [], m = [];
      for (let i = 0; i < n; i++) { const p = pts[max(0, i - 1)], q = pts[min(n - 1, i + 1)], dx = q[0] - p[0], dy = (q[1] - p[1]) * KY - (q[2] - p[2]), l = hypot(dx, dy) || 1, w = lerp(w0, w1, i / (n - 1)) * (i === n - 1 ? 0.9 : 1), x = ox + pts[i][0], y = oy + pts[i][1] * KY - pts[i][2]; a.push([x - dy / l * w, y + dx / l * w]); b.push([x + dy / l * w, y - dx / l * w]); m.push([x, y]); }
      const path = (A, B, i0 = 0, i1 = n - 1) => { ctx.beginPath(); ctx.moveTo(A[i0][0], A[i0][1]); for (let i = i0 + 1; i <= i1; i++) ctx.lineTo(A[i][0], A[i][1]); for (let i = i1; i >= i0; i--) ctx.lineTo(B[i][0], B[i][1]); ctx.closePath(); };
      path(a, b); ctx.strokeStyle = INK; ctx.lineWidth = 2; ctx.stroke(); ctx.fillStyle = pal.c[CLOTH * TONES + 4]; ctx.fill();
      path(a, m); ctx.fillStyle = pal.c[CLOTH * TONES + 2]; ctx.fill();
      path(a, b, n - 2, n - 1); ctx.fillStyle = pal.hot; ctx.fill();
    }, d);
  }
  function putCable(pts, d) {
    putFn((ctx, ox, oy, pal) => {
      const X = pts.map((q) => ox + q[0]), Y = pts.map((q) => oy + q[1] * KY - q[2]), n = pts.length;
      const line = () => { ctx.beginPath(); ctx.moveTo(X[0], Y[0]); for (let i = 1; i < n - 1; i++) ctx.quadraticCurveTo(X[i], Y[i], (X[i] + X[i + 1]) / 2, (Y[i] + Y[i + 1]) / 2); ctx.lineTo(X[n - 1], Y[n - 1]); };
      line(); ctx.strokeStyle = INK; ctx.lineWidth = 4; ctx.stroke(); ctx.strokeStyle = pal.c[FRAME * TONES + 3]; ctx.lineWidth = 2.3; ctx.stroke();
      ctx.strokeStyle = pal.glow; ctx.lineWidth = 2.3; ctx.setLineDash([1.1, 4.6]); ctx.lineCap = 'butt'; ctx.stroke(); ctx.setLineDash([]); ctx.lineCap = 'round';
      const a = atan2(Y[n - 1] - Y[n - 2], X[n - 1] - X[n - 2]), c = cos(a), s = sin(a), x = X[n - 1], y = Y[n - 1], P = (u, v) => ctx.lineTo(x + c * u - s * v, y + s * u + c * v);
      ctx.beginPath(); P(-1, -1.7); P(3, -2); P(7, 0); P(3, 2); P(-1, 1.7); ctx.closePath(); ctx.strokeStyle = INK; ctx.lineWidth = 2; ctx.stroke(); ctx.fillStyle = pal.c[SHELL * TONES + 4]; ctx.fill();
      ctx.beginPath(); P(2, -1); P(5.4, 0); P(2, 1); ctx.closePath(); ctx.fillStyle = pal.hot; ctx.fill();
    }, d);
  }
  // Hanging cloth (coats, robes, capes): columns of panels around a frame. Lower rows swing further and later,
  // and are pushed out by the legs. rows = [front radius, side radius, height or fn(cos, sin, column), front offset].
  function putDrape(st, fr, D, t) {
    const N = D.n, R = D.rows.length, P = [], full = D.a1 - D.a0 > TAU - 0.01, cols = full ? N : N + 1, sp = min(2, hypot(st.swx, st.swy) * 0.3), bias = D.b || 1.6;
    for (let r = 0; r < R; r++) {
      const [rf, rs, z, of] = D.rows[r], k = D.k * r / (R - 1), row = [], sx = lerp(st.swx, st.sw2x, k * 0.6) * k, sy = lerp(st.swy, st.sw2y, k * 0.6) * k, lift = min(5, hypot(sx, sy) * 0.4);
      for (let i = 0; i < cols; i++) {
        const a = D.a0 + (D.a1 - D.a0) * (full ? i + 0.5 : i) / N, c = cos(a), s = sin(a), z0 = typeof z === 'function' ? z(c, s, i) : z, top = D.rows[0][2], cu = root.tuck * k * 1.5, len = (z0 - top) * (1 - root.tuck * k * 0.3),
          q = at(fr, (c * rf + of) * (1 - root.tuck * k * 0.35) - len * sin(cu), s * rs * (1 - root.tuck * k * 0.25), top + len * cos(cu));    // in a roll the hem curls in around the legs
        if (r) {
          const fl = standing ? (sin(t * 0.9 + i * 1.7 - r) + sin(t * 0.53 + i * 0.8)) * 0.1 * k : sin(t * 5 + i * 1.7 - r) * 0.35 * k * (1 + sp); q[0] += sx + c * fl; q[1] += sy + s * fl; q[2] += lift;
          if (D.on === 'pel') {
            const dx = q[0] - fr.o[0], dy = q[1] - fr.o[1], l = hypot(dx, dy) || 1, ux = dx / l, uy = dy / l; let out = l;
      for (const g of st.legs) { if (abs(g[2] - q[2]) > 6) continue; const gx = g[0] - fr.o[0], gy = g[1] - fr.o[1], d = gx * ux + gy * uy; if (d + 2 > out && abs(gx * uy - gy * ux) < 4) out = d + 2; }
            if (q[2] < 0.6) { out += min(2.4, 0.6 - q[2]); q[2] = 0.6; }
            const by = (out - l) * (1 - smooth(clamp(root.tuck * 2.5, 0, 1))); q[0] += ux * by; q[1] += uy * by;    // no push while tucked: 'outward' means nothing upside down
          }
        }
        row.push(q);
      }
      P.push(row);
    }
    for (let r = 0; r < R - 1; r++) for (let i = 0; i < N; i++) {
      const j = (i + 1) % cols, A = P[r][i], B = P[r][j], C2 = P[r + 1][j], E = P[r + 1][i], n = norm(cross(sub(E, A), sub(B, A))), vis = n[1] + KY * n[2] > 0, f = vis ? 1 : -1;
      const tone = clamp(toneOf(f * (n[0] * LX + n[1] * LY + n[2] * LZ)) - (vis ? 0 : 1), 0, 5), key = (vis ? D.mat : D.lining) * TONES + tone, last = r === R - 2; CLOTHS[nc++] = [A, B, C2, E]; const e0 = !full && i === 0, e1 = !full && i === N - 1;
      putFn((ctx, ox, oy, pal) => {
        const Q = (q) => ctx.lineTo(ox + q[0], oy + q[1] * KY - q[2]);
        ctx.beginPath(); if (last) { Q(E); Q(C2); } if (e0) { ctx.moveTo(ox + A[0], oy + A[1] * KY - A[2]); Q(E); } if (e1) { ctx.moveTo(ox + B[0], oy + B[1] * KY - B[2]); Q(C2); }
        if (last || e0 || e1) { ctx.lineCap = standing ? 'butt' : 'round'; ctx.strokeStyle = INK; ctx.lineWidth = 1.3; ctx.stroke(); ctx.lineCap = 'round'; }       // round ends would show as hooks on the next panel when enlarged
        ctx.beginPath(); Q(A); Q(B); Q(C2); Q(E); ctx.closePath(); ctx.fillStyle = ctx.strokeStyle = pal.c[key]; ctx.fill(); ctx.lineWidth = 0.4; ctx.stroke();
        if (last && vis) { ctx.beginPath(); Q(mixV(A, E, 0.86)); Q(mixV(B, C2, 0.86)); ctx.strokeStyle = pal.glow; ctx.lineWidth = 0.9; ctx.stroke(); }
      }, depth(mixV(A, C2, 0.5)) + (vis ? bias : -bias));
    }
  }

  // Build every part of the figure from the pose vector.
  const REACH = (A1 + A2) * 0.99;
  // Where the support hand holds on: the usual spot, or as far along the gun as the arm can reach.
  function support(gf, q, x, sh) {
    const d = sub(at(gf, 0, q[1], q[2]), sh), X = dirOf(gf, 1, 0, 0), b = d[0] * X[0] + d[1] * X[1] + d[2] * X[2], e = b * b - (d[0] * d[0] + d[1] * d[1] + d[2] * d[2] - REACH * REACH);
    return at(gf, e > 0 ? max(min(x, 1.5), min(x, sqrt(e) - b)) : min(x, max(1.5, -b)), q[1], q[2]);
  }
  // turns direction `a` towards `b` by at most `m` radians
  function slew(a, b, m) {
    if (!a) return b; const c = clamp(a[0] * b[0] + a[1] * b[1] + a[2] * b[2], -1, 1), g = Math.acos(c); if (g <= m) return b;
    let n = [b[0] - a[0] * c, b[1] - a[1] * c, b[2] - a[2] * c]; if (hypot(n[0], n[1], n[2]) < 0.02) n = [-a[1], a[0], 0.01]; n = norm(n); const x = cos(m), y = sin(m); return norm([a[0] * x + n[0] * y, a[1] * x + n[1] * y, a[2] * x + n[2] * y]);
  }
  // lifts direction `d` from height `z` just enough that a barrel of length `l` stays off the floor
  function floorAim(d, z, l, chest) {
    const lo = -clamp((z - 3.4) / l, 0, 1); if (root.a || d[2] >= lo) return d; const f = dirOf(chest, 1, 0, 0), x = d[0] + f[0] * 0.25, y = d[1] + f[1] * 0.25, h = hypot(x, y) || 1, k = Math.sqrt(1 - lo * lo) / h; return [x * k, y * k, lo];
  }
  function build(P, st, L, p, dt, t, mode) {
    nf = 0; ni = 0; nc = 0;
    const suit = part('s', SUITS, L.suit), hd = part('h', HEADS, L.helmet), px = num(p.x), py = num(p.y), pz = num(p.z);
    const pel = bodyFrame(P[PYAW], P[PTX], P[PTY], [P[X_], P[Y_], P[Z_]]);
    const chest = bodyFrame(P[CYAW], P[CTX], P[CTY], at(pel, 0, 0, 1.6));
    const head = bodyFrame(P[HYAW], P[HTX] + P[CTX] * 0.35, P[HTY] + P[CTY] * 0.35, at(chest, 0.1, 0, 12.3));
    if (!hd.top) { let z = 11; for (const q of hd.parts) { const V = (q.m || q).V; for (let i = 2; i < V.length; i += 3) z = max(z, V[i]); } hd.top = 32 + z; } st.top = hd.top;      // name tag clears tall heads
    putAll(suit.pelvis, pel); putAll(suit.chest, chest, 0.4); put(NECK, chest, 0); putAll(hd.parts, head, 1);
    // loose parts (packs, shoulder caps) trail a little behind the chest: up and down, around, and in lean
    const jz = clamp(spring(st, S_JZ, P[Z_], 620, 20, dt) - P[Z_], -1.6, 1.6) * 0.6, jy = clamp(-spring(st, S_JY, clamp(st.sv[S_CYAW] * 0.03, -0.35, 0.35), 700, 26, dt), -0.4, 0.4), jx = spring(st, S_JX, clamp(st.sv[S_LX] * 0.05, -0.2, 0.2), 500, 22, dt), jt = spring(st, S_JT, clamp(st.sv[S_LY] * 0.05, -0.2, 0.2), 500, 22, dt);
    const loose = bodyFrame(P[CYAW] + jy, P[CTX] - jx, P[CTY] - jt, at(chest, 0, 0, jz));
    // legs
    st.legs.length = 0;
    for (let i = 0; i < 2; i++) {
      const o = i ? RF : LF, sd = i ? 1 : -1, hip = at(pel, 0, sd * 2.5, -1), ank = [P[o], P[o + 1], P[o + 2] + 3 + abs(sin(P[o + 3])) * 1.6];
      const [kn, an, q] = ik(hip, ank, L1, L2, dirOf(pel, 1, sd * P[KNEE], 0.25));
      put(HIPJ, setBasis(frame(), dirOf(pel, 1, 0, 0), dirOf(pel, 0, 1, 0), dirOf(pel, 0, 0, 1), hip), 0.1);
      st.legs.push(kn, an); putAll(i && suit.thighR || suit.thigh, limbFrame(hip, kn, q), 0); const sf = limbFrame(kn, an, q); putAll(i && suit.shinR || suit.shin, sf, 0.1);
      put(JOINT, setBasis(frame(), dirOf(sf, 1, 0, 0), dirOf(sf, 0, 1, 0), dirOf(sf, 0, 0, 1), kn), 0.7);
      const ff = frame(), cy = cos(P[o + 4]), sy = sin(P[o + 4]), cp = cos(P[o + 3]), sp = sin(P[o + 3]);
      setBasis(ff, [cy * cp, sy * cp, -sp], [-sy, cy, 0], [cy * sp, sy * sp, cp], an); st.soles[i] = at(ff, -0.6, 0, -2.4); put(suit.foot || footM, ff, 0.3);
    }
    // gun and arms
    const armed = !p.noGun, gun = gunDef(L.gun), gp = gunPal(L.gun, mode); if (!st.gun || st.gun.id !== L.gun) st.gun = newGun(L.gun); const g = st.gun; gunMotion(g, p, dt, t); g.up = st.up; st.heat += ((p.oh && !p.downed ? 1 : 0) - st.heat) * damp(9, dt); st.tips[0] = st.tips[1] = null;
    // an arm gun at elbow `el`, pointing along (yaw, pitch); lowered barrels never dig into the floor
    const barrel = (el, yaw, pit, left) => {
      if (!root.a) pit = max(pit, -Math.asin(clamp((el[2] - 3.4) / gun.muz, 0, 1))); const cp = cos(pit), sp = sin(pit), f = setBasis(frame(), [cos(yaw) * cp, sin(yaw) * cp, sp], [-sin(yaw), cos(yaw), 0], [-cos(yaw) * sp, -sin(yaw) * sp, cp], el);
      putGun(gun, f, gp, g, t, left); putSocket(f, !!suit.fly); st.tips[left ? 0 : 1] = f;
      if (st.heat > 0.02) { const h = st.heat * (0.85 + 0.15 * sin(t * 23)); putFn((ctx, ox, oy) => { const a = at(f, gun.muz * 0.62, 0, 0), b = at(f, gun.muz, 0, 0); for (const [w, col] of [[8, 'rgba(255,90,30,0.3)'], [3.4, 'rgba(255,150,60,0.8)']]) { ctx.strokeStyle = col; ctx.globalAlpha = h; ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(ox + a[0], oy + a[1] * KY - a[2]); ctx.lineTo(ox + b[0], oy + b[1] * KY - b[2]); ctx.stroke(); } ctx.globalAlpha = 1; }, depth(at(f, gun.muz, 0, 0)) + 3); }
      return f;
    };
    const ev = norm([P[GX], P[GY], P[GZ]]); let gf = null;
    for (let i = 1; i >= 0; i--) {                        // gun arm first, so the other hand knows where to brace it
      const o = i ? RH : LH, sd = i ? 1 : -1, sh = at(chest, 0, sd * SHY, SHZ), out = dirOf(chest, 0, sd, 0.4); let el, ha, gunArm = armed && (i === 1 || gun.pair);
      if (gunArm && i) { el = [sh[0] + ev[0] * A1, sh[1] + ev[1] * A1, sh[2] + ev[2] * A1]; gf = barrel(el, P[GYAW], P[GPIT], false); }
      else {
        let tgt = [P[o], P[o + 1], P[o + 2]]; if (gf && gun.brace && !gunArm) { const k = st.up * P[o + 3], B = gun.brace; if (k > 0.01) tgt = mixV(tgt, support(gf, B, B[0] + (gun.follow ? gun.follow(g) : 0), sh), k); }
        [el, ha] = ik(sh, tgt, A1, A2, dirOf(chest, -0.35, sd * 0.7, -0.75));
        if (gunArm) {                                      // Twin Vipers: the left forearm is a gun too. It follows the hand's pose and lines up with the aim to fire
          const k = st.up * P[o + 3], mir = norm(st.mir), d = floorAim(norm(sub(ha, el)), el[2], gun.muz, chest), n = st.vn = slew(st.vn, norm(mixV(norm(sub(el, sh)), mir, k)), 20 * dt + k * 9), dl = st.vd = slew(st.vd, d, 20 * dt), q = norm(mixV(dl, [cos(P[GYAW]) * cos(P[GPIT]), sin(P[GYAW]) * cos(P[GPIT]), sin(P[GPIT])], k));
          el = [sh[0] + n[0] * A1, sh[1] + n[1] * A1, sh[2] + n[2] * A1]; const f = barrel(el, atan2(q[1], q[0]), Math.asin(clamp(q[2], -1, 1)), true); ha = at(f, gun.muz * 0.72, 0, 0);
        }
      }
      if (!i) { st.hand = ha; st.palm = P[o + 3] < 0.6 && !gunArm ? ha : null; }
      putAll(i && suit.upperR || suit.upper, limbFrame(sh, el, out), 0);
      if (!gunArm) {
        const ff = limbFrame(el, ha, out); putAll(i && suit.foreR || suit.fore, ff, 0.4);
        const same = (q) => setBasis(frame(), dirOf(ff, 1, 0, 0), dirOf(ff, 0, 1, 0), dirOf(ff, 0, 0, 1), q); put(JOINT2, same(el), 0.4); if (suit.hand) putAll(suit.hand, same(ha), 0.9); else put(handM, same(ha), 0.9);
      }
      // shoulder: ball joint with a small shell cap that follows the arm halfway
      const up = norm(sub(sh, mixV(at(chest, 0, 0, 7), el, 0.4))), fx = dirOf(chest, 1, 0, 0), Yp = norm(cross(up, fx));
      put(suit.cap[i], setBasis(frame(), cross(Yp, up), Yp, up, at(loose, 0, sd * (SHY + 0.2), SHZ + 0.2)), 1);
    }
    if (st.swing && st.swing.held) {                      // hilt in the fist, pointing along the blade
      const a = st.swing.aim + st.swing.off, r = BLADES[L.blade].r, ha = st.hand, dx = cos(a) * r - ha[0], dy = sin(a) * r - GROUND - (ha[1] * KY - ha[2]);
      putAll(part('b', HILTS, L.blade), limbFrame(ha, [ha[0] + dx, ha[1] + dy / KY, ha[2]], [0, 0, 1]), 1.2);
    } else putAll(part('b', HILTS, L.blade), setBasis(frame(), dirOf(pel, -0.5, 0, -0.86), dirOf(pel, 0, 1, 0), dirOf(pel, 0.86, 0, -0.5), at(pel, -1.4, -4.3, -1)), 0.6);
    applyRoot();
    if (st.swing) putBlade(st, st.hand, L.blade, px, py);
    if (suit.stamp) {                                       // maker's mark: a half circle over three short lines
      const n = dirOf(chest, 0.92, 0.38, 0.1); if (n[1] + KY * n[2] > 0.12) {
        const o = at(chest, ...suit.stamp), u = dirOf(chest, -0.38, 0.92, 0), w = dirOf(chest, -0.1, 0, 0.99);
        putFn((ctx, ox, oy, pal) => { const T = (a, b, f) => ctx[f](ox + o[0] + u[0] * a + w[0] * b, oy + (o[1] + u[1] * a + w[1] * b) * KY - (o[2] + u[2] * a + w[2] * b)); ctx.beginPath(); for (let i = 0; i <= 6; i++) { const a = i / 6 * PI; T(cos(a) * 1.05, 0.15 + sin(a) * 1.05, i ? 'lineTo' : 'moveTo'); } for (const x of [-0.75, 0, 0.75]) { T(x, -0.35, 'moveTo'); T(x, -1.25, 'lineTo'); } ctx.strokeStyle = pal.hot; ctx.lineWidth = 0.42; ctx.stroke(); }, depth(o) + 2.4);
      }
    }
    if (suit.reactor) { const c = at(chest, ...suit.reactor), f = dirOf(chest, 1, 0, 0), v = f[1] + KY * f[2]; if (v > 0.1) putFn((ctx, ox, oy, pal) => { const x = ox + c[0], y = oy + c[1] * KY - c[2]; const g = ctx.createRadialGradient(x, y, 1, x, y, 6); g.addColorStop(0, 'rgba(150,240,255,0.55)'); g.addColorStop(0.45, 'rgba(127,230,255,0.28)'); g.addColorStop(1, 'rgba(127,230,255,0)'); ctx.globalAlpha = pal.dead ? 0 : min(1, v * 1.6); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, 6, 0, TAU); ctx.fill(); ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.ellipse(x, y, 1.05 * max(0.35, abs(f[1]) * 1.0), 1.05, 0, 0, TAU); ctx.fill(); ctx.globalAlpha = 1; }, depth(c) + 3.4); }
    // face
    putEyes(head, hd.eyes, st.open, st.squint);
    if (hd.halo) {
      const N = 22, bb = at(head, -2.6, 0, 6.4), pts = []; for (let i = 0; i <= N; i++) { const a = i / N * TAU; pts.push(at(head, -2.9 + sin(a) * -1.6, cos(a) * 7.4, 6.4 + sin(a) * 7.4)); }
      putFn((ctx, ox, oy, pal) => { ctx.beginPath(); for (const q of pts) ctx.lineTo(ox + q[0], oy + q[1] * KY - q[2]); ctx.strokeStyle = INK; ctx.lineWidth = 2.8; ctx.stroke(); ctx.strokeStyle = pal.glow; ctx.lineWidth = 1.5; ctx.stroke(); }, depth(bb) + (dirOf(head, 1, 0, 0)[1] > 0 ? -4 : 4));
    }
    // back modules and cloth
    putAll(part('p', PACKS, L.pack), loose, 0.4);
    if (FLAPS[L.pack]) for (const q of part('f', FLAPS, L.pack)) { const k = st.fin, h = at(loose, q.h[0], q.h[1], q.h[2]), d = mixV(q.a, q.b, k); put(q.m, limbFrame(h, at(loose, q.h[0] + d[0], q.h[1] + d[1], q.h[2] + d[2]), dirOf(loose, q.n[0], q.n[1], q.n[2])), q.bias); }
    if (suit.fly && st.jet > 0.03) putJets(st, chest, t);
    const cape = L.pack === 7 ? CAPE : null;
    if (suit.drape || cape) {                              // cloth swing: damped spring driven by velocity, second stage lags
      const h = min(dt, 0.033); st.svx += ((-st.sx * 0.016 - st.swx) * 130 - st.svx * 13) * h; st.svy += ((-st.sy * 0.012 - st.swy) * 130 - st.svy * 13) * h; st.swx += st.svx * h; st.swy += st.svy * h;
      st.sw2x += (st.swx * 1.7 - st.sw2x) * damp(9, dt); st.sw2y += (st.swy * 1.7 - st.sw2y) * damp(9, dt);
      if (suit.drape) putDrape(st, suit.drape.on === 'pel' ? pel : chest, suit.drape, t); if (cape) putDrape(st, chest, cape, t);
    }
    const bk = dirOf(chest, -1, 0, 0), bn = norm([bk[0], bk[1], -0.55]);
    if (L.pack === 0) {
      for (const s of [1, -1]) { const a = at(chest, -3.2, s * 1.3, 11), r = norm([bn[0] - bk[1] * s * 0.25, bn[1] + bk[0] * s * 0.25, bn[2]]), pts = chain(st, 'sc' + s, s > 0 ? 8 : 6, 3.3, a, r, px, py, pz, dt, t, { drag: 4.2, push: 330, g: 300, wind: 260, freq: 6.5, ph: s }); putRibbon(pts, 1.5, 2.1, depth(mixV(pts[0], pts[3], 0.5)) + s * 0.1); }
    } else if (L.pack === 1) {
      const pts = chain(st, 'cb', 9, 3.5, at(chest, -4.4, 0, 6.6), norm([bk[0], bk[1], 0.1]), px, py, pz, dt, t, { drag: 3.4, push: 420, g: 230, wind: 260, freq: 3.2, ph: 0 }); putCable(pts, depth(mixV(pts[0], pts[4], 0.6)));
    } else if (L.pack === 5) {
      for (const s of [1, -1]) { const pts = chain(st, 'rb' + s, 10, 3.4, at(chest, -3.4, s * 1.4, 10), norm([bn[0] - bk[1] * s * 0.35, bn[1] + bk[0] * s * 0.35, bn[2]]), px, py, pz, dt, t, { drag: 5, push: 360, g: 250, wind: 330, freq: 5, ph: s * 1.3 }); putRibbon(pts, 0.8, 1.25, depth(mixV(pts[0], pts[4], 0.5)) + s * 0.1); }
    } else if (L.pack === 8) {
      for (const s of [1, -1]) { const pts = chain(st, 'tc' + s, 7, 3.4, at(chest, -4.6, s * 2.3, 7.7), norm([bk[0] - bk[1] * s * 0.7, bk[1] + bk[0] * s * 0.7, 0.35]), px, py, pz, dt, t, { drag: 3.6, push: 520, g: 170, wind: 260, freq: 3, ph: s * 1.5 }); putCable(pts, depth(mixV(pts[0], pts[3], 0.6)) + s * 0.1); }
    }
  }

  // ================================================================ public API
  const states = new WeakMap(), ghosts = new WeakMap();
  const HEAD_OF = [3, 1, 2, 0, 5, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18];  // character -> entry in HEADS
  // Bad or missing indexes fall back to 0; a look with nothing chosen yet becomes a whole starter character.
  function resolve(p) {
    const k = p.look || {}, none = k.head === undefined && k.body === undefined && k.color === undefined, d = none && p.id === 1 ? 1 : 0;
    const idx = (v, n, f) => (typeof v === 'number' && v >= 0 && v < n ? floor(v) : f), body = BODIES[idx(k.body, CAST.length, d)];
    return { helmet: HEAD_OF[idx(k.head, CAST.length, d)], suit: body[0], pack: body[1], blade: body[2], color: k.color === LOOKS.color.length ? LOOKS.black : LOOKS.color[idx(k.color, LOOKS.color.length, d)], gun: gunId(p.weapon && p.weapon.id) };
  }

  function drawPlayer(ctx, p, t) {
    if (!p.stand) return drawFigure(ctx, p, t);
    KY = KY_MENU; standing = true; try { drawFigure(ctx, p, t); } finally { KY = KY_GAME; standing = false; }
  }
  function drawFigure(ctx, p, t) {
    t = num(t); const px = num(p.x), py = num(p.y);
    let st = states.get(p); if (!st) states.set(p, st = newState(p, t));
    const dt = clamp(t - st.t, 0, 0.05); st.t = t;
    if (hypot(px - st.x, py - st.y) > 120) { st.x = px; st.y = py; st.init = false; }
    const L = resolve(p), acc = L.color.ui;
    const pal = palette(L.color.hex, acc, p.downed ? (st.down < 0.5 && floor(t * 22) % 2 ? 0 : 2) : st.down > 0 && floor(t * 26) % 3 === 0 ? 2 : num(p.hurtT) > 0.77 || (num(p.hurtT) > 0 && floor(num(p.hurtT) * 11) % 2) ? 1 : 0, !!part('s', SUITS, L.suit).shiny), yA = p.stand ? num(p.aim) : worldYaw(num(p.aim));
    // face: blink now and then, narrow while shooting, widen when hurt, go dim when down
    st.blinkT -= dt; if (st.blinkT < -0.16) st.blinkT = 1.6 + ((t * 7.3) % 1) * 3.2;
    const shooting = num(p.sinceFire, 9) < 0.45, want = p.downed ? 0.1 : num(p.hurtT) > 0.3 ? 1.4 : 1, bl = st.blinkT < 0 ? abs(st.blinkT + 0.08) / 0.08 : 1;
    st.eye += (want - st.eye) * damp(18, dt); st.squint = lerp(num(st.squint), shooting && !p.downed ? 0.62 : 0, damp(14, dt)); st.open = st.eye * clamp(bl, 0, 1);
    basePose(base, p, st, dt, yA);
    actions(base, p, st, dt, yA, part('s', SUITS, L.suit).fly);
    if (p.stand) standPose(base, p, st, dt, yA);
    st.x = px; st.y = py;
    build(base, st, L, p, dt, t, pal.mode);
    ctx.save();
    const tr = p.dashT > 0 && p.trail && p.trail.length ? p.trail[p.trail.length - 1] : null; let gh = null; if (tr) ghosts.set(tr, gh = {});
    flush(ctx, px, py + GROUND, pal, gh);
    if (num(p.hurtT) > 0.5) {                               // sparks
      ctx.strokeStyle = pal.hot; ctx.lineWidth = 1.1; ctx.beginPath(); const u = (0.85 - p.hurtT) / 0.35; for (let i = 0; i < 6; i++) { const a = i * 2.4 + num(p.id), r = 7 + u * 17; ctx.moveTo(px + cos(a) * r, py - 13 + sin(a) * r + u * u * 9); ctx.lineTo(px + cos(a) * (r + 5 * (1 - u)), py - 13 + sin(a) * (r + 5 * (1 - u)) + u * u * 9); } ctx.stroke();
    }
    if (st.heat > 0.02) {                                   // overheated: the barrel glows and steam blasts out of both shoulders (barrel glow: see build)
      const h = st.heat;
      ctx.fillStyle = '#e8f2fb'; for (let i = 0; i < 8; i++) { const u = (t * 1.9 + i * 0.125) % 1, sd = i % 2 ? 1 : -1, e = 1 - (1 - u) * (1 - u); ctx.globalAlpha = 0.5 * h * (1 - u) * min(1, u * 6); ctx.beginPath(); ctx.arc(px + sd * (6 + e * 10) + sin(t * 3 + i) * 1.5 * u, py - 19 - u * u * 17, 1.2 + e * 3.6, 0, TAU); ctx.fill(); }
      ctx.globalAlpha = 1;
    }
    if (num(p.shield) > 0) {
      const g = ctx.createRadialGradient(px - 7, py - 20, 6, px, py - 11, 30); g.addColorStop(0, 'rgba(190,240,255,0.02)'); g.addColorStop(0.75, 'rgba(150,225,255,0.09)'); g.addColorStop(1, 'rgba(159,232,255,0.34)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(px, py - 11, 27, 30, 0, 0, TAU); ctx.fill(); ctx.strokeStyle = 'rgba(190,242,255,0.8)'; ctx.lineWidth = 1.2; ctx.stroke(); ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.lineWidth = 1.8; ctx.beginPath(); ctx.ellipse(px, py - 11, 22, 25, 0, -2.6, -1.9); ctx.stroke();
    }
    if (p.weapon && !p.noGun && !p.stand) { ctx.fillStyle = INK; ctx.beginPath(); ctx.arc(px, py, 2.7, 0, TAU); ctx.fill(); ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(px, py, 1.6, 0, TAU); ctx.fill(); }
    if (p.label) { ctx.font = '700 11px Rajdhani, system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(6,8,15,0.85)'; ctx.strokeText(p.label, px, py - st.top); ctx.fillStyle = acc; ctx.fillText(p.label, px, py - st.top); }
    ctx.restore();
  }

  // Dash afterimages: the real silhouette of each dash frame, kept per trail entry by drawPlayer.
  function drawTrail(ctx, trail, color) {
    if (!trail || !trail.length) return;
    ctx.save(); ctx.fillStyle = color || '#7ff7ff';
    for (let i = 0; i < trail.length; i += 2) { const g = ghosts.get(trail[i]); if (!g || !g.path) continue; ctx.globalAlpha = clamp(num(trail[i].life), 0, 1) * 0.3; ctx.fill(g.path); }
    ctx.restore();
  }
  // One gun on its own, side on, for the floor and the HUD. (x, y) is its middle; scale 1 = the size in a robot's hands. Pointing left it flips
  // instead of hanging upside down. Drawn once per size and kept; guns with running lights keep a few frames.
  const gunPics = new Map(), PHASES = { pulsar: 3, stormcoil: 6, lumen: 8 }, GW = 42, GH = 36;
  function gunPic(id, res, ph) {
    const key = id + res + '/' + ph; let q = gunPics.get(key); if (q) return q;
    q = document.createElement('canvas'); q.width = GW * res; q.height = GH * res; const c = q.getContext('2d'); if (!c) return null; c.scale(res, res);
    nf = 0; ni = 0; nc = 0; const def = gunDef(id), pal = gunPal(id, 0), g = newGun(id), f = (x, z) => setBasis(frame(), [0.985, 0.17, 0], [-0.146, 0.845, 0.514], [0, -0.514, 0.857], [x, 0, z]), cold = id === 'coldsnap';
    g.pic = true; if (cold) g.open = g.frost = 0.7; if (id === 'pulsar') g.lamps = 1 << ph; const mid = (def.muz - 3) / 2, tm = id === 'stormcoil' ? (ph + 0.5) * 0.698 / 6 : id === 'lumen' ? ph / 8 * 2.618 : 0, ring = palette('#a7adb8', ACCENT, 0).c, one = (x, z, left, b) => { const n = ni, F = cold ? setBasis(frame(), [0.985, 0.17, 0], [-0.08, 0.46, -0.884], [-0.15, 0.871, 0.467], [x, 0, z]) : f(x, z); putGun(def, F, pal, g, tm, left); putSocket(F, false, ring); for (let i = n; i < ni; i++) if (items[i].bias !== undefined) items[i].bias += b; };
    root.a = 0; if (def.pair) { one(-mid + 1, 5, true, 0); one(-mid - 1, -5, false, 20); } else one(-mid, 0, false, 0);
    flush(c, GW / 2, GH / 2, { c: pal.c, rim: `rgba(${pal.rgb},0.55)`, shiny: false }); ni = 0;
    if (gunPics.size > 90) gunPics.clear(); gunPics.set(key, q); return q;
  }
  function drawGun(ctx, id, x, y, scale = 1, angle = 0, t = 0) {
    id = gunId(id); scale = num(scale, 1); angle = num(angle); if (!(scale > 0)) return; const m = ctx.getTransform(), want = scale * hypot(m.a, m.b), res = want <= 1.6 ? 2 : want <= 3.2 ? 4 : 8, n = PHASES[id] || 1;
    const pic = gunPic(id, res, n > 1 ? floor(abs(num(t)) * (id === 'pulsar' ? 2.6 : id === 'lumen' ? 3 : 8.6)) % n : 0); if (!pic) return;
    ctx.save(); ctx.translate(num(x), num(y)); ctx.rotate(angle); ctx.scale(scale, cos(angle) < -0.001 ? -scale : scale); ctx.drawImage(pic, -GW / 2, -GH / 2, GW, GH); ctx.restore();
  }
  // Where the barrel really was in the last drawn frame (world position, height included): { x, y }, or null. `left`: the other viper.
  G.art.gunTip = (p, left) => { const st = states.get(p), f = st && st.tips[left ? 0 : 1]; if (!f) return null; const q = at(f, gunDef(st.gun.id).muz, 0, 0); return { x: st.x + q[0], y: st.y + GROUND + q[1] * KY - q[2] }; };
  // Barrel tips for whoever draws the shots, in game pixels at scale 1, averaged over all aim directions: `fwd` along p.aim and `side` to its right (core lifts shots 10 px),
  // `w` = width of the opening, `len` = visible length from the socket ring to the tip. Twin Vipers: the left snake is at -side. The exact spot is G.art.gunTip(p).
  G.art.GUN_MUZZLE = {}; for (const [id, fwd, side] of [['carbine', 16, 7], ['breacher', 13.5, 6.5], ['torrent', 16, 7], ['longbow', 14.5, 7.5], ['twinfang', 14, 7], ['stormcoil', 17.5, 7.5], ['pulsar', 16.5, 7.5], ['hailstorm', 15, 7], ['lumen', 18.5, 7.5], ['riveter', 14.5, 7], ['haulline', 15, 7.5], ['coldsnap', 17.5, 7]]) { const d = gunDef(id); G.art.GUN_MUZZLE[id] = { fwd, side, w: d.bore, len: d.muz + 3 }; }
  // The same, exact for one aim direction: muzzleAt(id, aim, left) = { fwd, side }. The camera looks down at a slant, so the tip moves as the robot turns. Measured every 22.5 degrees as pairs of fwd, side.
  const TIPS = { carbine: '20 0 13 1 8 3 6 6 7 8 10 9 14 10 18 10 20 9 23 9 15 13 15 13 18 11 21 8 23 5 23 2', breacher: '17 -1 11 0 7 2 5 4 6 6 8 8 12 8 16 8 17 8 21 9 13 12 13 12 16 11 18 8 20 4 20 1', torrent: '20 0 14 1 9 3 7 5 8 7 10 9 14 9 19 9 20 9 24 10 15 13 16 13 18 11 21 8 23 5 23 2', longbow: '18 0 11 1 7 4 5 6 6 8 9 10 13 10 17 10 18 10 22 10 13 13 15 13 17 11 20 8 22 5 22 2', twinfang: '17 0 11 1 7 3 5 5 6 7 8 9 12 9 16 9 17 9 18 11 13 13 14 13 16 11 19 8 21 5 21 2', stormcoil: '22 0 15 1 10 3 8 6 9 8 11 9 16 10 20 10 22 9 25 9 16 13 17 13 19 11 22 8 24 5 25 2', pulsar: '20 0 14 1 8 3 7 6 7 8 10 10 15 10 19 10 20 10 24 10 15 13 16 13 18 11 21 8 23 5 24 2', hailstorm: '19 0 13 1 8 3 6 5 7 7 9 9 13 9 17 9 19 9 23 9 14 13 15 13 17 11 20 8 22 5 22 2', lumen: '23 0 16 1 10 3 8 6 9 8 12 10 17 10 22 10 23 10 26 10 17 13 18 13 20 11 23 8 25 5 26 2', riveter: '18 0 12 1 7 3 6 5 6 7 9 8 13 9 17 9 18 9 22 9 13 12 14 13 17 11 19 8 21 5 21 2', haulline: '18 0 12 1 7 3 5 6 6 8 9 10 13 10 17 10 18 10 22 10 14 13 15 13 17 11 20 8 22 5 22 2', coldsnap: '22 0 15 1 10 3 8 5 8 7 11 9 15 9 20 9 22 9 25 10 16 13 16 13 19 11 22 8 24 5 24 2' };
  for (const k in TIPS) TIPS[k] = TIPS[k].split(' ').map(Number);
  G.art.muzzleAt = (id, aim, left) => { const T = TIPS[gunId(id)], a = left ? PI - num(aim) : num(aim), u = ((a / TAU * 16) % 16 + 16) % 16, i = floor(u) % 16, j = (i + 1) % 16, k = u - floor(u); return { fwd: lerp(T[i * 2], T[j * 2], k), side: lerp(T[i * 2 + 1], T[j * 2 + 1], k) * (left ? -1 : 1) }; };
  G.art.drawGun = drawGun; G.art.GUN_GLOW = Object.fromEntries(Object.entries(GUNPAINT).map(([k, v]) => [k, v[4]]));
  G.art.LOOKS = LOOKS; G.art.CHARACTERS = CHARACTERS; G.art.ACCENT = ACCENT; G.art.drawPlayer = drawPlayer; G.art.drawTrail = drawTrail;
})();
