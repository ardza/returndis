// LOOPBORN — the playable robots: a small real-time 3D rig drawn with Canvas 2D.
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
  const KY = 0.6;          // floor foreshortening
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
    C('sprinter', 'Sprinter', 'Already there. What kept you?', 3, 'Earpiece', 'Filament Frame'),
    C('drifter', 'Drifter', 'Follows the wind, blames the wind.', 11, 'Nomad Hood', 'Poncho'),
    C('seer', 'Seer', 'Saw this coming. Came anyway.', 5, 'Halo', 'Glider Frame'),
    C('scout', 'Scout', 'First one in, every single time.', 6, 'Scout Shell', 'Scarf Runner'),
    C('lynx', 'Lynx', 'Hears a pin drop two floors down.', 7, 'Tufted Ears', 'Cable Runner'),
    C('mirage', 'Mirage', 'Shows you the face you expect.', 13, 'Mirrorface', 'Ribbon Silhouette'),
    C('patch', 'Patch', 'Ninety percent spare parts.', 12, 'Junkbox', 'Patchwork'),
    C('vesper', 'Vesper', 'Arrives late. Leaves first.', 9, 'Wide Brim', 'Longcoat'),
    C('keeper', 'Keeper', 'Leaves a light on for everyone.', 15, 'Lantern', 'Keeper Robe'),
    C('herald', 'Herald', 'Announces every entrance.', 10, 'Tall Crest', 'Parade Cape'),
    C('thicket', 'Thicket', 'Stood still once. Things grew.', 14, 'Antlers', 'Wrapped Limbs'),
    C('echo', 'Echo', 'Heard you before you spoke.', 4, 'Dish', 'Twin Cable Harness'),
    C('spotter', 'Spotter', 'Has already counted the bullets.', 8, 'Twin Lens', 'Padded Vest'),
    C('drip', 'Drip', 'Does its best thinking underwater.', 13, 'Fishbowl', 'Diving Shell'),
    C('tassel', 'Tassel', 'Calm hands, very quick feet.', 6, 'Topknot', 'Sash and Wraps'),
  ];
  const CHARACTERS = CAST.map(({ id, name, tag, color }) => ({ id, name, tag, color }));
  // hex = main paint, ui = bright version for outlines, panels and name tags
  const paint = (name, hex, ui) => ({ name, hex, ui });
  const LOOKS = {
    head: CAST.map((c) => ({ name: c.head })), body: CAST.map((c) => ({ name: c.body })),
    color: [
      paint('Marigold', '#d39a2b', '#ffd24a'), paint('Cobalt', '#3767d6', '#5c8dff'), paint('Moss', '#5c9440', '#86e04e'), paint('Crimson', '#c23a3f', '#ff5a5a'),
      paint('Lagoon', '#17959a', '#22ded0'), paint('Midnight', '#3a4690', '#8f86ff'), paint('Porcelain', '#cfd6dc', '#ffffff'), paint('Graphite', '#5b677b', '#9fabbd'),
      paint('Tangerine', '#d86a2a', '#ff9238'), paint('Plum', '#7f3f9a', '#c96bff'), paint('Rose', '#cf5f8e', '#ff8cc6'), paint('Mint', '#6fc3a1', '#a4ffd9'),
      paint('Copper', '#8f5a3c', '#d08e62'), paint('Sky', '#6fb0dc', '#92d6ff'), paint('Lemon', '#c4c03a', '#f4ff5e'), paint('Sand', '#c2ad84', '#f0dcb4'),
    ],
  };
  // What each body is built from: chassis, back module, blade.
  const BODIES = [[3, 2, 0], [2, 0, 1], [0, 4, 3], [1, 1, 0], [4, 2, 0], [1, 3, 2], [0, 0, 0], [5, 1, 0], [6, 5, 5], [7, 6, 3], [8, 2, 4], [9, 4, 0], [10, 7, 1], [11, 2, 4], [12, 8, 5], [13, 2, 2], [14, 1, 0], [15, 5, 5]];

  // ================================================================ palettes
  // Materials, each with 6 tones from dark to light.
  const SHELL = 0, SHELL2 = 1, FRAME = 2, METAL = 3, GUN = 4, GLOW = 5, FACE = 6, CLOTH = 7, NMAT = 8, TONES = 6;
  const rgb = (h) => { const n = parseInt(h.slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; };
  const css = (c) => `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})`;
  const mix = (a, b, k) => [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)];
  const COLD = [16, 20, 46], WARM = [255, 252, 240], WHITE = [255, 255, 255], INK = '#06080f';
  // cel ramp: shadows drift to deep blue, highlights to warm white
  const shades = (c) => [mix(c, COLD, 0.72), mix(c, COLD, 0.52), mix(c, COLD, 0.34), mix(c, COLD, 0.16), c, mix(c, WARM, 0.24)];
  const palCache = new Map();
  function palette(suitHex, accHex, mode) {              // mode 0 normal, 1 flash, 2 powered down
    const key = suitHex + accHex + mode; let P = palCache.get(key); if (P) return P;
    const s = rgb(suitHex), a = rgb(ACCENT), u = rgb(accHex), dead = mode === 2, glow = dead ? mix(a, [40, 48, 66], 0.72) : a, mats = [];
    mats[SHELL] = shades(s);
    mats[SHELL2] = shades(mix(s, [30, 34, 60], 0.52));
    mats[FRAME] = shades([58, 67, 92]);
    mats[METAL] = shades([146, 160, 186]);
    mats[GUN] = shades([84, 95, 120]);
    mats[GLOW] = [0, 1, 2, 3, 4, 5].map((i) => mix(mix(glow, COLD, 0.1), WHITE, dead ? 0 : i * 0.13));
    mats[FACE] = [[8, 11, 24], [10, 14, 30], [13, 18, 36], [18, 25, 46], [28, 38, 62], [52, 66, 96]];
    mats[CLOTH] = shades(mix(s, [240, 236, 226], 0.55));
    P = { c: [], acc: accHex, dead, glow: css(glow), hot: css(mix(glow, WHITE, dead ? 0 : 0.6)), soft: `rgba(${a[0]},${a[1]},${a[2]},0.3)`, rim: `rgba(${u[0]},${u[1]},${u[2]},${dead ? 0.3 : 0.85})` };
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
    return { n, V, F, N: Float64Array.from(N), M, E, c: [cx, cy, cz] };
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
  // Thin plate from a flat outline of 3D points, given thickness along `t`.
  function plate(pts, t, mat, edge = mat) {
    const n = pts.length, v = [...pts.map((p) => [p[0] - t[0], p[1] - t[1], p[2] - t[2]]), ...pts.map((p) => [p[0] + t[0], p[1] + t[1], p[2] + t[2]])];
    const f = [[...Array(n).keys()], [...Array(n).keys()].map((i) => i + n)], m = [mat, mat];
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; f.push([i, j, j + n, i + n]); m.push(edge); }
    return mesh(v, f, m);
  }

  // ================================================================ renderer
  // Frame: rotation m (row-major, columns = local axes) + origin o.
  const frames = Array.from({ length: 48 }, () => ({ m: new Float64Array(9), o: [0, 0, 0] })); let nf = 0;
  const frame = () => frames[nf++ % 48];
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
  function put(me, f, bias = 0) {
    const it = push(); it.me = me; it.f = f; it.fn = null; it.bias = bias;
  }
  const putAll = (list, f, bias = 0) => { for (const q of list) if (q.b === undefined) put(q, f, bias); else put(q.m, f, bias + q.b); };
  function putFn(fn, d) { const it = push(); it.me = null; it.fn = fn; it.d = d; }
  const depth = (q) => q[1] + KY * q[2];

  const loop = (c, it) => { for (let k = it.l0; k < it.l1; k++) { const v = LP[k]; if (k === it.l0) c.moveTo(SX[v], SY[v]); else c.lineTo(SX[v], SY[v]); } c.closePath(); };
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
      let st = -1, cnt = 0;                               // silhouette = edges between a visible and a hidden face
      for (let k = 0; k < E.length; k += 4) { const p = KEY[it.k0 + E[k + 2]] >= 0, q = KEY[it.k0 + E[k + 3]] >= 0; if (p !== q) { if (p) { NEXT[E[k]] = E[k + 1]; st = E[k]; } else { NEXT[E[k + 1]] = E[k]; st = E[k + 1]; } cnt++; } }
      for (let k = st, g = 0; g < cnt; g++) { LP[nl++] = it.v0 + k; k = NEXT[k]; if (k === st) break; }
      it.l1 = nl;
    }
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    // whole-figure outline: a thin accent rim, then ink
    ctx.beginPath(); for (let i = 0; i < ni; i++) if (!items[i].fn) loop(ctx, items[i]);
    const big = ctx.getTransform().a > 4 ? 0.55 : 1;       // finer lines when enlarged (locker preview)
    ctx.strokeStyle = pal.rim; ctx.lineWidth = 3.4 * big; ctx.stroke(); ctx.strokeStyle = INK; ctx.lineWidth = 2.2 * big; ctx.stroke();
    if (ghost) { ghost.path = new Path2D(); for (let i = 0; i < ni; i++) if (!items[i].fn) loop(ghost.path, items[i]); }
    order.length = 0; for (let i = 0; i < ni; i++) order.push(items[i]); order.sort((a, b) => a.d - b.d);
    for (const it of order) {
      if (it.fn) { it.fn(ctx, ox, oy, pal); continue; }
      const me = it.me, F = me.F, k0 = it.k0; let first = true;
      ctx.beginPath(); loop(ctx, it); ctx.strokeStyle = INK; ctx.lineWidth = 0.8; ctx.stroke();
      for (let a = 0; a < F.length; a++) {
        const key = KEY[k0 + a]; if (key < 0) continue;
        ctx.fillStyle = pal.c[key]; if (first) { ctx.fill(); first = false; }          // base coat hides hairline seams
        ctx.beginPath();
        for (let b = a; b < F.length; b++) if (KEY[k0 + b] === key) { const f = F[b]; ctx.moveTo(SX[it.v0 + f[0]], SY[it.v0 + f[0]]); for (let j = 1; j < f.length; j++) ctx.lineTo(SX[it.v0 + f[j]], SY[it.v0 + f[j]]); ctx.closePath(); KEY[k0 + b] = -1; }
        ctx.fill();
      }
    }
  }

  // ================================================================ parts
  const front = (a, w) => abs(a) < w;
  // ---- heads. origin at the neck, x forward. `eyes` describes the face display: patches on an ellipse
  // (front radius, side radius, centre z, half height, eye angle, eye half width, slant, style)
  const discs = (y, z, r, m = METAL, g = GLOW) => [1, -1].flatMap((s) => [{ m: loft('z', 10, [[z - r, r * 0.6, 0.8, -0.6, s * y], [z - r * 0.5, r, 0.9, -0.6, s * y], [z + r * 0.5, r, 0.9, -0.6, s * y], [z + r, r * 0.6, 0.8, -0.6, s * y]], m), b: 0.3 }, { m: box(-0.6, s * (y + 0.9), z, 0.8, 0.25, 0.8, g), b: 0.7 }]);
  const FACEBAND = (lo, hi, w) => (r, a) => (r >= lo && r < hi && front(a, w) ? FACE : SHELL);
  const HEADS = [
    // Scout: smooth egg, wide glossy face, small ear discs with a nub antenna
    () => ({ eyes: { rf: 5.05, rs: 4.75, z: 4.5, h: 1.5, a: 0.44, w: 0.2, slant: 0, of: 0.15 }, parts: [
      loft('z', 16, [[0, 2.6, 2.5], [0.9, 3.9, 3.6, 0.1], [2.2, 4.8, 4.4, 0.15], [4.6, 5.1, 4.8, 0.1], [6.7, 4.9, 4.7, 0], [8.3, 4, 3.9, -0.2], [9.5, 2.2, 2.2, -0.4]], FACEBAND(1, 4, 1.05)),
      ...discs(4.7, 4.8, 1.6), { m: box(-1, 5, 8, 0.35, 0.35, 2.4, METAL, 0.7, 0.7, -0.8), b: 0.2 }, { m: box(-1.9, 5, 10.7, 0.6, 0.6, 0.6, GLOW), b: 0.3 }] }),
    // Lynx: narrow chin, slanted eyes, two swept ear blades
    () => ({ eyes: { rf: 5.2, rs: 4.6, z: 4.5, h: 1.15, a: 0.46, w: 0.25, slant: 0.6, of: 0.3 }, parts: [
      loft('z', 16, [[0, 2.2, 1.9, 0.7], [1, 3.8, 2.9, 0.7], [2.6, 5, 4.1, 0.4], [4.8, 5.3, 4.7, 0.2], [6.6, 4.9, 4.6, -0.1], [8.1, 3.8, 3.7, -0.5], [9, 2.2, 2.3, -0.9]], FACEBAND(1, 4, 0.98)),
      ...[1, -1].flatMap((s) => [{ m: plate([[1.4, s * 3.6, 6.6], [-3, s * 4.4, 5.6], [-7.6, s * 6, 11.8], [-3, s * 5, 10.2]], [0.15, 0.55, 0.1], SHELL, SHELL2), b: 0.5 }, { m: plate([[-0.6, s * 4.9, 7.6], [-2.4, s * 5.2, 7.2], [-5.8, s * 6.1, 10.7]], [0, 0.3, 0], GLOW), b: 0.9 }])] }),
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
      { m: loft('z', 14, [[-1.4, 4.6, 5.8, -1.2], [1.2, 4.6, 5.5, -1.3], [5, 4.9, 5.4, -1.2], [8.4, 4.7, 4.5, -0.9], [10.6, 3, 2.7, -2], [11.8, 0.9, 0.8, -4]], CLOTH), b: -0.6 },
      { m: plate([[4, -3.4, 6.9], [5.2, 0, 7.7], [4, 3.4, 6.9], [2.6, 3.4, 8.6], [2.6, 0, 9.8], [2.6, -3.4, 8.6]], [0.4, 0, 0.3], CLOTH), b: 1.6 }] }),
  ];

  // ---- limbs. x runs down the bone, z = front/outside. Slim shells over a dark frame, ball joints between.
  const L1 = 10, L2 = 10, A1 = 8.2, A2 = 8;             // thigh, shin, upper arm, forearm
  const FOOT = () => loft('x', 8, [[-2.4, 1.1, 1.2, -1.5], [-1, 1.8, 1.6, -0.9], [1.4, 1.4, 1.8, -1.4], [4, 0.9, 1.9, -2], [5.7, 0.45, 1.2, -2.5]], (r, a) => (abs(a) > 2.4 ? FRAME : SHELL), { sq: 2.8 });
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
  const HIPS = (m = SHELL) => loft('z', 12, [[-3, 1.6, 1.5], [-1.4, 2.5, 3], [0.4, 2.8, 3.8], [1.4, 2.3, 3.1]], (r, a) => (r > 0 && r < 3 ? m : FRAME), { sq: 2.3 });
  const CHEST = (mat, k = 1) => loft('z', 14, [[2.9, 2.1, 2.7], [4.4, 3.1 * k, 3.9, 0.2], [7.2, 3.8 * k, 5, 0.25], [9.4, 3.4 * k, 4.9, 0], [10.8, 2.2, 3.1, -0.2]], mat, { sq: 2.25 });
  const SUITS = [
    // Runner: clean teardrop shell, single core
    () => ({ pelvis: [HIPS()], chest: [...WAIST(), CHEST((r, a) => (abs(a) > 2.3 ? SHELL2 : SHELL)), ...CORE(4, 7)], cap: [CAP(2.5), CAP(2.5)], thigh: THIGH(), shin: SHIN(1, true), upper: UPPER(), fore: FORE() }),
    // Filament: shell cut away, light running through the frame
    () => ({ pelvis: [HIPS(SHELL2), { m: loft('z', 10, [[-0.6, 2.9, 3.7], [0.1, 2.95, 3.9]], GLOW), b: 0.4 }], chest: [...WAIST(GLOW), loft('z', 14, [[2.9, 1.9, 2.4], [4.6, 2.8, 3.6, 0.1], [5.3, 3, 3.9, 0.1], [7.3, 3.4, 4.6, 0.1], [8, 3.4, 4.7], [9.8, 2.9, 4.4, -0.1], [10.8, 1.9, 2.8, -0.2]], (r, a) => (r === 1 || r === 3 ? GLOW : r > 3 ? SHELL : FRAME), { sq: 2.2 })],
      cap: [ball(2, GLOW), ball(2, GLOW)], thigh: [loft('x', 8, [[0, 1.2, 1.2], [L1, 1.1, 1.1]], GLOW), { m: loft('x', 8, [[1.2, 1.6, 1.6], [2, 2, 1.9], [4, 1.9, 1.8]], SHELL), b: 0.2 }, { m: loft('x', 8, [[5.2, 1.8, 1.7], [8.4, 1.4, 1.3]], SHELL2), b: 0.2 }], shin: [loft('x', 8, [[0, 1, 1], [L2, 0.95, 0.95]], GLOW), { m: loft('x', 8, [[1, 1.5, 1.4], [2.6, 1.9, 1.7, -0.3], [4.4, 1.7, 1.6, -0.2]], SHELL), b: 0.2 }, { m: loft('x', 8, [[5.6, 1.6, 1.5], [8.8, 1.2, 1.2]], SHELL2), b: 0.2 }],
      upper: [loft('x', 8, [[0, 0.95, 0.95], [A1, 0.9, 0.9]], GLOW), { m: loft('x', 8, [[2.4, 1.5, 1.4], [6, 1.3, 1.25]], SHELL2), b: 0.2 }], fore: FORE() }),
    // Fencer: high collar, one draped shoulder, split hip skirts
    () => ({ pelvis: [HIPS(SHELL2), ...[1, -1].map((s) => ({ m: plate([[2.2, s * 3.5, 0.6], [-2.2, s * 3.6, 0.6], [-3.4, s * 5.4, -6.6], [0.6, s * 5.2, -5.4]], [0, 0.35, 0], SHELL, GLOW), b: 0.9 }))], chest: [...WAIST(), CHEST((r, a) => (a > 0.1 && a < 2.3 ? SHELL2 : SHELL)), ...CORE(4, 6.4, 1.1),
      { m: loft('z', 12, [[9.8, 3, 3.7, -0.2], [13, 3.8, 4.5, -0.8]], (r, a) => (r > 0 ? FRAME : SHELL)), b: -1.4 }], cap: [loft('z', 10, [[-3.4, 3.3, 2.4], [-2.6, 3.5, 2.6], [0.8, 3, 2.3], [2.4, 1.3, 1]], (r) => (r === 0 ? GLOW : SHELL)), CAP(2.3, SHELL2)], thigh: THIGH(0.95), shin: SHIN(1.05), upper: UPPER(SHELL), fore: FORE(1.05, false) }),
    // Satchel: messenger strap, pouch and a cloth wrap
    () => ({ pelvis: [HIPS(), { m: loft('z', 10, [[-1, 3, 3.9], [0.5, 3.1, 4.1]], CLOTH), b: 0.4 }, { m: box(-0.8, 5, -1.9, 2.3, 1.2, 2, SHELL2, 0.9, 0.9), b: 0.9 }, { m: box(-0.8, 5.4, -0.4, 2.5, 1.2, 0.7, CLOTH), b: 1.3 }], chest: [...WAIST(), CHEST((r, a) => (abs(a) > 2.3 ? SHELL2 : SHELL)),
      { m: plate([[3, 4.6, 3.6], [4.4, 1.6, 5], [4.1, -2.4, 9.6], [2.4, -3.6, 11], [2.2, -2.2, 11.4], [4.3, -0.4, 9.4], [4.6, 3, 5.4]], [0.35, 0, 0], CLOTH), b: 1.8 }, { m: loft('x', 8, [[3.4, 0.9, 0.9, 5.4, -1.8], [4.3, 0.7, 0.7, 5.4, -1.8]], GLOW), b: 2 }], cap: [CAP(2.5, CLOTH, SHELL2), CAP(2.4)], thigh: THIGH(), shin: SHIN(), upper: UPPER(), fore: FORE() }),
    // Poncho: short cloth drape over the shoulders, simulated panels
    () => ({ poncho: true, pelvis: [HIPS(), { m: box(2.9, 0, 0, 0.5, 1.1, 0.8, GLOW), b: 1 }], chest: [...WAIST(), CHEST(SHELL), { m: loft('z', 12, [[9.4, 3.9, 5.2, -0.1], [11, 3.2, 3.9, -0.1], [12.6, 3.3, 3.6, -0.3]], CLOTH), b: 1.8 }], cap: [ball(1.8, FRAME), ball(1.8, FRAME)], thigh: THIGH(), shin: SHIN(1, true), upper: UPPER(), fore: FORE() }),
  ];
  const NECK = loft('z', 8, [[9.8, 1.4, 1.4, -0.1], [13.6, 1.3, 1.3, 0]], FRAME), JOINT = ball(1.75, METAL), JOINT2 = ball(1.45, METAL), HIPJ = ball(1.8, FRAME);

  const bar = (x0, x1, r, m, z = 0, y = 0, n = 8) => loft('x', n, [[x0, r, r, z, y], [x1, r, r, z, y]], m);
  // ---- guns. origin at the grip, x along the barrel. `fore` = support hand, `muz` = muzzle distance
  const GUNS = {
    carbine: () => ({ fore: 6.4, muz: 15, parts: [{ m: box(2.2, 0, 0.6, 4.4, 1.05, 1.4, GUN, 0.95, 0.7), b: 0 }, { m: box(-3.8, 0, 0.2, 2, 0.75, 1.1, SHELL2, 1.1, 0.8), b: -0.1 }, { m: loft('x', 8, [[6, 1.2, 1.2, 0.5], [11.4, 0.95, 0.95, 0.5], [11.8, 1.3, 1.3, 0.5], [14.4, 1.1, 1.1, 0.5]], (r) => (r === 2 ? METAL : GUN)), b: 0.1 },
      { m: box(3.2, 0, 2.2, 3, 0.45, 0.4, GLOW), b: 0.6 }, { m: box(4, 0, -2.1, 1, 0.65, 1.6, METAL, 1, 1, -0.5), b: -0.3 }] }),
  };
  const T3 = (x, y, z, hx, hy, hz, m, b = 0.2) => ({ m: box(x, y, z, hx, hy, hz, m, 0.9, 0.9), b });
  Object.assign(GUNS, {
    breacher: () => ({ fore: 6.6, muz: 14, parts: [T3(1.6, 0, 0.6, 3.8, 1.4, 1.7, GUN, 0), T3(-3.8, 0, -0.2, 2.2, 0.9, 1.3, SHELL2, -0.1), { m: bar(5, 13.6, 1.7, GUN, 0.9), b: 0.1 }, { m: bar(5, 9.4, 1.9, SHELL, -0.6), b: 0.3 }, { m: bar(12.6, 14, 2, GLOW, 0.9), b: 0.3 }] }),
    torrent: () => ({ fore: 5.6, muz: 15, parts: [T3(1, 0, 0.4, 3.6, 1.6, 1.8, GUN, 0), { m: bar(4.4, 14.4, 1.7, METAL, 0.3, 0, 6), b: 0.1 }, { m: bar(7, 7.8, 2.2, GLOW, 0.3), b: 0.3 }, { m: bar(12, 12.8, 2.2, GUN, 0.3), b: 0.3 }, { m: loft('z', 10, [[-4.6, 2, 2, 1.8], [-1.4, 2.2, 2.2, 1.8]], SHELL2), b: -0.2 }] }),
    longbow: () => ({ fore: 5.4, muz: 13, parts: [{ m: bar(-3, 13, 0.9, GUN, 0.4), b: 0 }, { m: bar(6, 12.8, 0.6, GLOW, 1.4), b: 0.4 }, ...[1, -1].map((q) => ({ m: plate([[9, q * 0.6, 0.4], [10.6, q * 0.6, 0.4], [7.6, q * 5, 0.4], [3.2, q * 8.6, 0.4], [6, q * 4.6, 0.4]], [0, 0, 0.6], SHELL, GLOW), b: 0.2 }))] }),
    twinfang: () => ({ fore: 1.6, muz: 9, parts: [1.7, -1.7].flatMap((y) => [T3(2.6, y, 0.8, 4, 0.85, 0.95, GUN, 0), T3(0, y, -1, 0.8, 0.7, 1.5, SHELL2, -0.1), T3(3.4, y, 1.9, 2.4, 0.35, 0.3, GLOW, 0.5)]) }),
    stormcoil: () => ({ fore: 5.8, muz: 14, parts: [T3(1, 0, 0.5, 3.8, 1.3, 1.6, GUN, 0), { m: bar(4.6, 12, 0.8, METAL, 0.6), b: 0 }, ...[5.6, 8, 10.4].map((x) => ({ m: bar(x, x + 1.1, 2, GLOW, 0.6), b: 0.2 })), T3(13.2, 1.1, 0.6, 1.6, 0.35, 0.5, SHELL), T3(13.2, -1.1, 0.6, 1.6, 0.35, 0.5, SHELL)] }),
    pulsar: () => ({ fore: 7, muz: 17, parts: [T3(2.4, 0, 0.6, 5, 0.95, 1.3, SHELL2, 0), T3(-4.4, 0, 0.2, 2, 0.7, 1.2, GUN, -0.1), { m: bar(7, 17, 0.8, METAL, 0.7), b: 0.1 }, ...[1, 4, 7].map((x) => T3(x, 0, 2.3, 0.8, 0.5, 0.6, GLOW, 0.5))] }),
    hailstorm: () => ({ fore: 4.8, muz: 12, parts: [T3(-0.6, 0, 0.4, 2, 1.1, 1.6, GUN, 0), { m: bar(1.2, 5.2, 2.5, SHELL2, 0.6), b: 0.2 }, { m: bar(2.8, 3.6, 2.65, GLOW, 0.6), b: 0.3 }, { m: bar(5.2, 12, 1.5, GUN, 1.2), b: 0.1 }] }),
    lumen: () => ({ fore: 7, muz: 18, parts: [{ m: bar(-4, 8, 1.3, SHELL2, 0.4), b: 0 }, { m: bar(3, 5, 1.6, GLOW, 0.4), b: 0.2 }, T3(12.4, 1.2, 0.5, 5, 0.45, 0.7, SHELL), T3(12.4, -1.2, 0.5, 5, 0.45, 0.7, SHELL), { m: bar(8, 14, 0.6, GLOW, 0.5), b: 0.1 }] }),
  });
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
    () => [{ m: box(-3.7, 0, 7.4, 0.9, 2.3, 1.7, SHELL2, 0.8, 0.8), b: 0.6 }, ...[1, -1].flatMap((s) => [{ m: plate([[-3.6, s * 1.4, 9.4], [-4, s * 1.6, 5.4], [-9.4, s * 6.4, 1.6], [-10.6, s * 8, 5.4]], [0.2, 0.3, 0.1], SHELL, GLOW), b: 0.2 }])],
    () => [...[1, -1].map((s) => ({ m: loft('z', 10, [[2.6, 1, 1, -4.6, s * 1.9], [3.4, 1.7, 1.7, -4.6, s * 1.9], [6.4, 1.7, 1.7, -4.6, s * 1.9], [7.2, 1.7, 1.7, -4.6, s * 1.9], [9.8, 1.7, 1.7, -4.6, s * 1.9], [10.6, 0.9, 0.9, -4.6, s * 1.9]], (r) => (r === 2 ? GLOW : SHELL2)), b: 0.3 })), { m: box(-3.6, 0, 6.6, 0.8, 2.8, 0.8, METAL), b: 0.2 }],
  ];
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
  const newState = (p, t) => ({ t, x: num(p.x), y: num(p.y), phase: 0, mv: 0, sx: 0, sy: 0, back: false, pyaw: null, cyaw: 0, hyaw: 0, breathe: (num(p.id) * 1.7) % TAU,
    feet: [newFoot(), newFoot()], init: false, eye: 1, blinkT: 1.5 + num(p.id) * 0.9, dash: 0, down: 0, swing: null, swx: 0, swy: 0, svx: 0, svy: 0 });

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
    if (st.pyaw === null) { st.pyaw = wantP; st.cyaw = yA + 0.35; st.hyaw = yA; }
    st.pyaw += wrap(wantP - st.pyaw) * damp(15, dt); st.cyaw += wrap(yA + 0.36 + twist * 0.12 * st.mv - st.cyaw) * damp(26, dt); st.hyaw += wrap(yA + 0.04 - st.hyaw) * damp(30, dt);

    const F0 = cos(yA), F1 = sin(yA), R0 = -F1, R1 = F0, br = sin(st.breathe), r1 = min(1, scr / 270);
    st.breathe += dt * 2.1;
    // gait: cycle length in screen px, shorter when running up/down the screen because of foreshortening
    const md = scr > 1 ? abs(vy * KY) / scr : 0, proj = lerp(1, KY, md * md);
    const cyc = lerp(98, 80, md) * lerp(0.5, 1, r1) * (st.back ? 0.86 : 1), S = min(27, lerp(0.55, 0.29, r1) * cyc / proj), duty = clamp(S * proj / cyc, 0.12, 0.6);
    const dist = hypot(num(p.x) - st.x, num(p.y) - st.y); if (!busy && dist < 60) st.phase = (st.phase + dist / cyc) % 1;
    const M0 = cos(st.move), M1 = sin(st.move), ps = sin(st.pyaw), pc = cos(st.pyaw), w = lerp(2.9, 1.9, r1);
    for (let i = 0; i < 2; i++) {
      const o = i ? RF : LF, f = st.feet[i], sd = i ? 1 : -1, [gx, gz, gp] = gait(st.phase + (i ? 0 : 0.5), duty, S, r1);
      const rx = -ps * sd * w + M0 * gx, ry = pc * sd * w + M1 * gx, ryaw = st.pyaw + sd * 0.06;
      // standing feet stay planted and take little steps when they end up too far from the stance
      f.x -= num(p.x) - st.x; f.y -= (num(p.y) - st.y) / KY;
      const tx = F0 * (i ? -3.2 : 3) + R0 * sd * 3.7, ty = F1 * (i ? -3.2 : 3) + R1 * sd * 3.7, tyaw = yA + (i ? 0.7 : 0);
      if (!st.init || busy) { f.x = tx; f.y = ty; f.yaw = tyaw; f.s = 1; f.z = 0; }
      else if (st.mv > 0.55) { f.x = rx; f.y = ry; f.yaw = ryaw; f.s = 1; f.z = gz; }
      else {
        if (f.s >= 1 && st.feet[1 - i].s >= 0.75 && (hypot(tx - f.x, ty - f.y) > 3.2 || abs(wrap(tyaw - f.yaw)) > 0.55)) { f.s = 0; f.fx = f.x; f.fy = f.y; f.fyaw = f.yaw; }
        if (f.s < 1) { f.s = min(1, f.s + dt / 0.17); const e = smooth(f.s); f.x = lerp(f.fx, tx, e); f.y = lerp(f.fy, ty, e); f.yaw = f.fyaw + wrap(tyaw - f.fyaw) * e; f.z = sin(PI * f.s) * 2.6; } else f.z *= exp(-dt * 20);
      }
      P[o] = lerp(f.x, rx, st.mv); P[o + 1] = lerp(f.y, ry, st.mv); P[o + 2] = lerp(f.z, gz, st.mv); P[o + 3] = gp * st.mv * (st.back ? -0.55 : 1); P[o + 4] = f.yaw + wrap(ryaw - f.yaw) * st.mv;
    }
    st.init = true;
    const bob = -cos(2 * TAU * (st.phase - duty / 2)), sway = sin(TAU * (st.phase - duty / 2 + 0.25)), mv = st.mv;
    // lean into travel, plus a kick from acceleration
    const nl = 1 / 270, ax = clamp((vx - st.sx) * nl, -0.6, 0.6), ay = clamp((vy - st.sy) * nl, -0.6, 0.6), lean = st.back ? 0.08 : 0.3;
    const lx = clamp(st.sx * nl, -1.1, 1.1) * lean + ax * 0.3, ly = clamp(st.sy * nl * KY, -1.1, 1.1) * lean * 1.2 + ay * 0.2;
    P[X_] = -R0 * br * 0.12 + M0 * mv * 0.6 - sway * ps * 0.6 * mv; P[Y_] = -R1 * br * 0.12 + M1 * mv * 0.6 + sway * pc * 0.6 * mv;
    P[Z_] = lerp(22.6 + br * 0.16, 21.4 + bob * 1.4 * r1, mv);
    P[PYAW] = st.pyaw + sin(TAU * st.phase) * 0.18 * mv; P[PTX] = lx * 0.6; P[PTY] = ly * 0.6;
    P[CYAW] = st.cyaw - sin(TAU * st.phase) * 0.14 * mv; P[CTX] = lx + F0 * (0.06 + br * 0.012); P[CTY] = ly + F1 * (0.06 + br * 0.012);
    P[HYAW] = st.hyaw; P[HTX] = lx * 0.3 + F0 * 0.02; P[HTY] = ly * 0.3 + F1 * 0.02;
    // gun: exactly along the aim; recoil shoves it back and rocks the shoulders
    const sf = num(p.sinceFire, 9), kick = sf < 0.4 ? exp(-sf * 17) : 0, gfw = 4.8 - kick * 3, gr = 2.1;
    P[GX] = P[X_] * 0.7 + lx * 7 + F0 * gfw + R0 * gr; P[GY] = P[Y_] * 0.7 + ly * 7 + F1 * gfw + R1 * gr; P[GZ] = 22.4 + br * 0.25 + bob * 0.75 * r1 * mv; P[GYAW] = yA; P[GPIT] = kick * 0.05;
    P[CTX] -= F0 * kick * 0.1; P[CTY] -= F1 * kick * 0.1; P[HTX] -= F0 * kick * 0.05; P[HTY] -= F1 * kick * 0.05; P[CYAW] += kick * 0.07;
    P[LH] = P[LH + 1] = P[RH] = P[RH + 1] = 0; P[LH + 2] = P[RH + 2] = 18; P[LH + 3] = P[RH + 3] = 1; P[KNEE] = 0.16;
  }

  // Actions are layered over the locomotion pose; every one eases in and out by its own weight.
  const toward = (P, i, v, w) => { P[i] += (v - P[i]) * w; };
  const turn = (P, i, v, w) => { P[i] += wrap(v - P[i]) * w; };
  function foot(P, o, x, y, z, pitch, yaw, w) { toward(P, o, x, w); toward(P, o + 1, y, w); toward(P, o + 2, z, w); toward(P, o + 3, pitch, w); turn(P, o + 4, yaw, w); }
  function hand(P, o, x, y, z, w) { P[o] = x; P[o + 1] = y; P[o + 2] = z; P[o + 3] = min(P[o + 3], 1 - w); }
  function tilt(P, x, y, w, head = 0.5) { P[PTX] += x * w * 0.5; P[PTY] += y * w * 0.5; P[CTX] += x * w; P[CTY] += y * w; P[HTX] += x * w * head; P[HTY] += y * w * head; }
  const root = { a: 0, x: 1, y: 0, z: 17, dz: 0 };
  function actions(P, p, st, dt, yA) {
    const F0 = cos(yA), F1 = sin(yA), R0 = -F1, R1 = F0; root.a = 0; root.dz = 0; st.swing = null;
    // dash: long low lunge
    const dashing = p.dashT > 0; st.dash += ((dashing ? 1 : 0) - st.dash) * damp(dashing ? 38 : 13, dt);
    if (dashing) st.dyaw = worldYaw(atan2(num(p.dashDy), num(p.dashDx, 1)));
    if (st.dash > 0.01 && !p.vault) {
      const w = st.dash, m = st.dyaw || 0, D0 = cos(m), D1 = sin(m), rel = wrap(m - yA), py = yA + clamp(rel, -1.3, 1.3); P[Z_] -= 4.6 * w; P[X_] += D0 * 2 * w; P[Y_] += D1 * 2 * w; turn(P, PYAW, py, w); tilt(P, D0 * 0.62, D1 * 0.62, w, 0.3);
      foot(P, LF, D0 * 10, D1 * 10, 5, -0.2, py, w); foot(P, RF, -D0 * 15, -D1 * 15, 3.5, 1.1, py, w); P[GX] += D0 * 7 * w; P[GY] += D1 * 7 * w; P[GZ] -= 5.5 * w;
    }
    // vaults over low cover
    const v = p.vault;
    if (v) {
      const k = clamp(num(v.k), 0, 1), w = min(smooth(k / 0.2), 1 - smooth((k - 0.82) / 0.18)), m = worldYaw(atan2(num(v.dy), num(v.dx, 1))), M0 = cos(m), M1 = sin(m), s = num(v.side, 1), S0 = -M1 * s, S1 = M0 * s;
      if (v.style === 'roll') {
        turn(P, PYAW, m, w); turn(P, CYAW, m, w); turn(P, HYAW, m, w); turn(P, GYAW, m, w); toward(P, Z_, 17, w); tilt(P, M0 * 1.05, M1 * 1.05, w, 0.7);
        foot(P, LF, M0 * 7 + M1 * 2.4, M1 * 7 - M0 * 2.4, 9, 0.5, m, w); foot(P, RF, M0 * 7 - M1 * 2.4, M1 * 7 + M0 * 2.4, 9, 0.5, m, w); toward(P, GX, M0 * 9, w); toward(P, GY, M1 * 9, w); toward(P, GZ, 17, w);
        root.a = TAU * smooth(k); root.x = M0; root.y = M1; root.z = 17; root.dz = -7 * w;
      } else if (v.style === 'hurdle') {
        const a = s > 0 ? RF : LF, b = s > 0 ? LF : RF; turn(P, PYAW, m, w * 0.8); tilt(P, M0 * 0.34, M1 * 0.34, w, 0.2);
        foot(P, a, M0 * 16, M1 * 16, lerp(15, 6, k), -0.35, m, w); foot(P, b, -M0 * 10 - S0 * 5, -M1 * 10 - S1 * 5, lerp(8, 13, k), 1.1, m, w);
        P[GX] += M0 * 3 * w; P[GY] += M1 * 3 * w; hand(P, LH, -M0 * 6 + M1 * 11, -M1 * 6 - M0 * 11, 33, w);
      } else {
        const th = lerp(-0.7, 1.15, k), d0 = S0 * cos(th) + M0 * sin(th), d1 = S1 * cos(th) + M1 * sin(th); toward(P, Z_, 12, w); P[X_] -= S0 * 2 * w; P[Y_] -= S1 * 2 * w; turn(P, PYAW, m + s * 0.5, w); tilt(P, -S0 * 0.6 - M0 * 0.1, -S1 * 0.6 - M1 * 0.1, w, -0.4);
        foot(P, LF, d0 * 16, d1 * 16, 7, 0.2, m, w); foot(P, RF, d0 * 14 + M0 * 4, d1 * 14 + M1 * 4, 9, 0.2, m, w);
        toward(P, GX, F0 * 5 - S0 * 5, w); toward(P, GY, F1 * 5 - S1 * 5, w); toward(P, GZ, 18, w); hand(P, s > 0 ? LH : RH, -S0 * 10 + M0 * lerp(6, -7, k), -S1 * 10 + M1 * lerp(6, -7, k), 1, w);
      }
    }
    // landing squash
    const ld = clamp(num(p.landT) / 0.15, 0, 1); if (ld > 0) { const q = sin(PI * ld); P[Z_] -= 5.5 * q; P[GZ] -= 4 * q; tilt(P, F0 * 0.25, F1 * 0.25, q); }
    // energy blade: whip the right hand across the aim, body follows
    const cd = num(p.meleeCd), q = 0.65 - cd;
    if (cd > 0 && q >= 0 && q < 0.44 && !p.downed) {
      const w = smooth(q / 0.03 + 0.4) * (1 - smooth((q - 0.24) / 0.2)), off = lerp(-1.5, 1.25, smooth((q - 0.01) / 0.15)) + 0.2 * smooth((q - 0.15) / 0.1), a = worldYaw(num(p.aim) + off);
      P[CYAW] += off * 0.62 * w; P[PYAW] += off * 0.26 * w; P[X_] += F0 * 3 * w; P[Y_] += F1 * 3 * w; P[Z_] -= 2 * w; tilt(P, F0 * 0.22, F1 * 0.22, w, 0.2);
      hand(P, RH, F0 * 4 + cos(a) * 13, F1 * 4 + sin(a) * 13, 25, w); P[GX] -= (F0 * 3 + R0 * 5) * w; P[GY] -= (F1 * 3 + R1 * 5) * w; P[GPIT] -= 0.55 * w;
      st.swing = { off, aim: num(p.aim), q, on: 1 - smooth((q - 0.2) / 0.12) };
    }
    // hurt flinch
    const hu = clamp((num(p.hurtT) - 0.58) / 0.27, 0, 1); if (hu > 0) { const j = hu * hu; tilt(P, -F0 * 0.42, -F1 * 0.42, j, 0.8); P[Z_] -= 2 * j; }
    // power-down slump: drops to its knees and folds over; plays backwards on revive
    st.down = clamp(st.down + (p.downed ? dt / 0.6 : -dt / 0.5), 0, 1);
    if (st.down > 0) {
      const w = smooth(st.down * 1.5), w2 = smooth(st.down * 1.8 - 0.8); toward(P, X_, 0, w); toward(P, Y_, 0, w); toward(P, Z_, 8.5, w); tilt(P, F0 * 0.6, F1 * 0.6, w2, 0.9);
      foot(P, LF, -F0 * 7 - R0 * 3.4, -F1 * 7 - R1 * 3.4, 0, 1.25, yA, w); foot(P, RF, -F0 * 7 + R0 * 3.4, -F1 * 7 + R1 * 3.4, 0, 1.25, yA, w);
      hand(P, LH, F0 * 5 - R0 * 7.5, F1 * 5 - R1 * 7.5, 1.5, w2); hand(P, RH, F0 * 5 + R0 * 7.5, F1 * 5 + R1 * 7.5, 1.5, w2); toward(P, GX, F0 * 15 - R0 * 6, w); toward(P, GY, F1 * 15 - R1 * 6, w); toward(P, GZ, 2, w);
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
  const BLADES = [{ w: 2.6, r: 72, bend: 0 }, { w: 3.4, r: 70, bend: 9 }, { w: 1.5, r: 74, bend: 0, twin: 0.13 }, { w: 5, r: 70, bend: 0, blunt: true }];
  function putBlade(st, ha, blade, px, py) {
    const w = st.swing, B = BLADES[blade] || BLADES[0], a = w.aim + w.off, k = w.on, behind = sin(a) < -0.15; if (k <= 0.02) return;
    putFn((ctx, ox, oy, pal) => {
      const hx = ox + ha[0], hy = oy + ha[1] * KY - ha[2], span = min(1.5, w.off + 1.5) * (1 - smooth((w.q - 0.13) / 0.12));
      if (span > 0.03) for (let i = 0; i < 6; i++) { const a0 = a - span * (i + 1) / 6, a1 = a - span * i / 6, r = B.r; ctx.globalAlpha = 0.5 * k * (1 - i / 6); ctx.fillStyle = i ? pal.glow : pal.hot; ctx.beginPath(); ctx.arc(px, py, r, a0, a1 + 0.01); ctx.arc(px, py, r - 26 + i * 3, a1 + 0.01, a0, true); ctx.closePath(); ctx.fill(); }
      ctx.globalAlpha = 1;
      for (const o of B.twin ? [B.twin, -B.twin] : [0]) {
        const r = lerp(20, B.r, k), tx = px + cos(a + o) * r, ty = py + sin(a + o) * r, d = atan2(ty - hy, tx - hx), nx = -sin(d), ny = cos(d), mx = (hx + tx) / 2 + nx * -B.bend, my = (hy + ty) / 2 + ny * -B.bend;
        const shape = (g) => { ctx.beginPath(); ctx.moveTo(hx + nx * g * 0.7, hy + ny * g * 0.7); ctx.quadraticCurveTo(mx + nx * g * 1.2, my + ny * g * 1.2, tx + (B.blunt ? nx * g : 0), ty + (B.blunt ? ny * g : 0)); if (B.blunt) ctx.lineTo(tx - nx * g * 0.4 - cos(d) * 9, ty - ny * g * 0.4 - sin(d) * 9); ctx.quadraticCurveTo(mx - nx * g, my - ny * g, hx - nx * g * 0.7, hy - ny * g * 0.7); ctx.closePath(); };
        shape(B.w); ctx.strokeStyle = pal.soft; ctx.lineWidth = 5; ctx.stroke(); ctx.fillStyle = pal.glow; ctx.fill(); shape(B.w * 0.45); ctx.fillStyle = '#ffffff'; ctx.fill();
      }
    }, behind ? -60 : 60);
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
    if (e.mono) {
      const n = dirOf(head, 1, 0, 0); if (n[1] + KY * n[2] < 0.05) return;
      putFn((ctx, ox, oy, pal) => {
        const ring = (r, ky, col) => { ctx.fillStyle = col; ctx.beginPath(); for (let i = 0; i < 16; i++) { const a = i / 16 * TAU, q = at(head, e.x, cos(a) * r, e.z + clamp(sin(a) * r, -r * ky, r * ky * (1 - squint * 0.7))); ctx.lineTo(ox + q[0], oy + q[1] * KY - q[2]); } ctx.closePath(); ctx.fill(); };
        ring(e.r * 1.15, max(0.12, open), pal.glow); ring(e.r * 0.6, max(0.1, open), pal.hot);
      }, d); return;
    }
    for (const s of [1, -1]) {
      const n = dirOf(head, cos(e.a) / e.rf, s * sin(e.a) / e.rs, 0); if (n[1] + KY * n[2] < 0.008) continue;
      putFn((ctx, ox, oy, pal) => {
        const h = e.h * max(0.12, open);
        const trace = (gw, gh) => { ctx.beginPath(); for (let i = 0; i < 12; i++) { const a = i / 12 * TAU, cu = cos(a), sv = sin(a), u = sign(cu) * Math.pow(abs(cu), 0.6), v = sign(sv) * Math.pow(abs(sv), 0.6);
          const th = s * (e.a + u * (e.w + gw)), z = e.z + v * (h + gh) + u * e.slant * 1.1 - (v > 0 ? squint * h * (0.9 - u * 0.9) : 0), q = at(head, (e.of || 0) + cos(th) * (e.rf + 0.05), sin(th) * (e.rs + 0.05), z); ctx.lineTo(ox + q[0], oy + q[1] * KY - q[2]); } ctx.closePath(); };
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
  // Poncho: a ring of cloth panels hanging from the shoulders, swung by a damped spring.
  function putPoncho(st, chest, dt, t) {
    const N = 14, top = [], bot = [], sx = st.swx, sy = st.swy;
    for (let i = 0; i < N; i++) {
      const a = (i + 0.5) / N * TAU, c = cos(a), s = sin(a), side = abs(s), len = lerp(-1.2, 1.6, side) - (c < 0 ? 2.4 : 0) + (i % 2 ? 0.7 : -0.7);
      const q = at(chest, c * 3.2, s * 5.4, 10.2), b = at(chest, c * 6.2 + 0.6, s * 9.4, len + 1.2); top.push(q);
      const fl = sin(t * 5 + i * 1.7) * 0.4 * (1 + min(2, hypot(sx, sy) * 0.3)); b[0] += sx + c * fl; b[1] += sy + s * fl; b[2] += min(5, hypot(sx, sy) * 0.4); bot.push(b);
    }
    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N, A = top[i], B = top[j], C = bot[j], D = bot[i], n = norm(cross(sub(B, A), sub(D, A))), out = -1, nx = n[0] * out, ny = n[1] * out, nz = n[2] * out;
      const vis = ny + KY * nz > 0, tone = vis ? clamp(toneOf(nx * LX + ny * LY + nz * LZ), 1, 5) : 0;
      putFn((ctx, ox, oy, pal) => {
        const P = (q) => ctx.lineTo(ox + q[0], oy + q[1] * KY - q[2]);
        ctx.beginPath(); P(A); P(B); P(C); P(D); ctx.closePath(); if (vis) { ctx.strokeStyle = INK; ctx.lineWidth = 1.6; ctx.beginPath(); P(D); P(C); ctx.stroke(); ctx.beginPath(); P(A); P(B); P(C); P(D); ctx.closePath(); }
        ctx.fillStyle = pal.c[CLOTH * TONES + tone]; ctx.fill(); ctx.strokeStyle = pal.c[CLOTH * TONES + tone]; ctx.lineWidth = 0.4; ctx.stroke();
        if (vis) { const e = (u, v) => mixV(u, v, 0.8); ctx.beginPath(); P(e(A, D)); P(e(B, C)); ctx.strokeStyle = pal.hot; ctx.lineWidth = 0.9; ctx.stroke(); }
      }, depth(mixV(A, C, 0.5)) + (vis ? 3.4 : -4));
    }
  }

  // Build every part of the figure from the pose vector.
  function build(P, st, L, p, dt, t) {
    nf = 0; ni = 0;
    const suit = part('s', SUITS, L.suit), hd = part('h', HEADS, L.helmet), px = num(p.x), py = num(p.y), pz = num(p.z);
    const pel = bodyFrame(P[PYAW], P[PTX], P[PTY], [P[X_], P[Y_], P[Z_]]);
    const chest = bodyFrame(P[CYAW], P[CTX], P[CTY], at(pel, 0, 0, 1.6));
    const head = bodyFrame(P[HYAW], P[HTX] + P[CTX] * 0.35, P[HTY] + P[CTY] * 0.35, at(chest, 0.1, 0, 12.3));
    putAll(suit.pelvis, pel); putAll(suit.chest, chest, 0.4); put(NECK, chest, 0); putAll(hd.parts, head, 1);
    // legs
    for (let i = 0; i < 2; i++) {
      const o = i ? RF : LF, sd = i ? 1 : -1, hip = at(pel, 0, sd * 2.5, -1), ank = [P[o], P[o + 1], P[o + 2] + 3 + abs(sin(P[o + 3])) * 1.6];
      const [kn, an, q] = ik(hip, ank, L1, L2, dirOf(pel, 1, sd * P[KNEE], 0.25));
      put(HIPJ, setBasis(frame(), dirOf(pel, 1, 0, 0), dirOf(pel, 0, 1, 0), dirOf(pel, 0, 0, 1), hip), 0.1);
      putAll(suit.thigh, limbFrame(hip, kn, q), 0); const sf = limbFrame(kn, an, q); putAll(suit.shin, sf, 0.1);
      put(JOINT, setBasis(frame(), dirOf(sf, 1, 0, 0), dirOf(sf, 0, 1, 0), dirOf(sf, 0, 0, 1), kn), 0.7);
      const ff = frame(), cy = cos(P[o + 4]), sy = sin(P[o + 4]), cp = cos(P[o + 3]), sp = sin(P[o + 3]);
      setBasis(ff, [cy * cp, sy * cp, -sp], [-sy, cy, 0], [cy * sp, sy * sp, cp], an); put(footM, ff, 0.3);
    }
    // gun and arms
    const gun = cache['g' + L.gun] || (cache['g' + L.gun] = (GUNS[L.gun] || GUNS.carbine)()), cp = cos(P[GPIT]), sp = sin(P[GPIT]), gy = P[GYAW];
    const gf = setBasis(frame(), [cos(gy) * cp, sin(gy) * cp, sp], [-sin(gy), cos(gy), 0], [-cos(gy) * sp, -sin(gy) * sp, cp], [P[GX], P[GY], P[GZ]]);
    putAll(gun.parts, gf, 0.4);
    for (let i = 0; i < 2; i++) {
      const o = i ? RH : LH, sd = i ? 1 : -1, sh = at(chest, 0, sd * SHY, SHZ), grip = i ? at(gf, 0, 0, -1.4) : at(gf, gun.fore, 0, -1);
      const tgt = mixV([P[o], P[o + 1], P[o + 2]], grip, P[o + 3]), [el, ha] = ik(sh, tgt, A1, A2, dirOf(chest, -0.35, sd * 0.7, -0.75));
      if (i) st.hand = ha;
      const out = dirOf(chest, 0, sd, 0.4); putAll(suit.upper, limbFrame(sh, el, out), 0); const ff = limbFrame(el, ha, out); putAll(suit.fore, ff, 0.4);
      const same = (q) => setBasis(frame(), dirOf(ff, 1, 0, 0), dirOf(ff, 0, 1, 0), dirOf(ff, 0, 0, 1), q); put(JOINT2, same(el), 0.4); put(handM, same(ha), 0.9);
      // shoulder: ball joint with a small shell cap that follows the arm halfway
      const up = norm(sub(sh, mixV(at(chest, 0, 0, 7), el, 0.4))), fx = dirOf(chest, 1, 0, 0), Yp = norm(cross(up, fx));
      put(suit.cap[i], setBasis(frame(), cross(Yp, up), Yp, up, at(chest, 0, sd * (SHY + 0.2), SHZ + 0.2)), 1);
    }
    putAll(part('b', HILTS, L.blade), setBasis(frame(), dirOf(pel, -0.5, 0, -0.86), dirOf(pel, 0, 1, 0), dirOf(pel, 0.86, 0, -0.5), at(pel, -1.4, -4.3, -1)), 0.6);
    applyRoot();
    if (st.swing) putBlade(st, st.hand, L.blade, px, py);
    // face
    putEyes(head, hd.eyes, st.open, st.squint);
    if (hd.halo) {
      const N = 22, bb = at(head, -2.6, 0, 6.4), pts = []; for (let i = 0; i <= N; i++) { const a = i / N * TAU; pts.push(at(head, -2.9 + sin(a) * -1.6, cos(a) * 7.4, 6.4 + sin(a) * 7.4)); }
      putFn((ctx, ox, oy, pal) => { ctx.beginPath(); for (const q of pts) ctx.lineTo(ox + q[0], oy + q[1] * KY - q[2]); ctx.strokeStyle = INK; ctx.lineWidth = 2.8; ctx.stroke(); ctx.strokeStyle = pal.glow; ctx.lineWidth = 1.5; ctx.stroke(); }, depth(bb) + (dirOf(head, 1, 0, 0)[1] > 0 ? -4 : 4));
    }
    // back modules and cloth
    putAll(part('p', PACKS, L.pack), chest, 0.4);
    if (L.suit === 4) {                                    // poncho swing: damped spring driven by velocity
      const s = min(dt, 0.033); st.svx += ((-st.sx * 0.016 - st.swx) * 130 - st.svx * 13) * s; st.svy += ((-st.sy * 0.012 - st.swy) * 130 - st.svy * 13) * s; st.swx += st.svx * s; st.swy += st.svy * s; putPoncho(st, chest, dt, t);
    }
    const bk = dirOf(chest, -1, 0, 0), bn = norm([bk[0], bk[1], -0.55]);
    if (L.pack === 0) {
      for (const s of [1, -1]) { const a = at(chest, -3.2, s * 1.3, 11), r = norm([bn[0] - bk[1] * s * 0.25, bn[1] + bk[0] * s * 0.25, bn[2]]), pts = chain(st, 'sc' + s, s > 0 ? 8 : 6, 3.3, a, r, px, py, pz, dt, t, { drag: 4.2, push: 330, g: 300, wind: 260, freq: 6.5, ph: s }); putRibbon(pts, 1.5, 2.1, depth(mixV(pts[0], pts[3], 0.5)) + s * 0.1); }
    } else if (L.pack === 1) {
      const pts = chain(st, 'cb', 9, 3.5, at(chest, -4.4, 0, 6.6), norm([bk[0], bk[1], 0.1]), px, py, pz, dt, t, { drag: 3.4, push: 420, g: 230, wind: 260, freq: 3.2, ph: 0 }); putCable(pts, depth(mixV(pts[0], pts[4], 0.6)));
    }
  }

  // ================================================================ public API
  const states = new WeakMap(), ghosts = new WeakMap();
  const HEAD_OF = [3, 1, 2, 0, 5, 4, 0, 1, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];      // character -> entry in HEADS
  // Bad or missing indexes fall back to 0; a look with nothing chosen yet becomes a whole starter character.
  function resolve(p) {
    const k = p.look || {}, none = k.head === undefined && k.body === undefined && k.color === undefined, d = none && p.id === 1 ? 1 : 0;
    const idx = (v, n, f) => (typeof v === 'number' && v >= 0 && v < n ? floor(v) : f), body = BODIES[idx(k.body, 18, d)];
    return { helmet: HEAD_OF[idx(k.head, 18, d)], suit: body[0], pack: body[1], blade: body[2], color: LOOKS.color[idx(k.color, 16, d)], gun: (p.weapon && p.weapon.id) || 'carbine' };
  }

  function drawPlayer(ctx, p, t) {
    t = num(t); const px = num(p.x), py = num(p.y);
    let st = states.get(p); if (!st) states.set(p, st = newState(p, t));
    const dt = clamp(t - st.t, 0, 0.05); st.t = t;
    if (hypot(px - st.x, py - st.y) > 120) { st.x = px; st.y = py; st.init = false; }
    const L = resolve(p), acc = L.color.ui;
    const pal = palette(L.color.hex, acc, p.downed ? (st.down < 0.5 && floor(t * 22) % 2 ? 0 : 2) : st.down > 0 && floor(t * 26) % 3 === 0 ? 2 : num(p.hurtT) > 0.77 || (num(p.hurtT) > 0 && floor(num(p.hurtT) * 11) % 2) ? 1 : 0), yA = worldYaw(num(p.aim));
    // face: blink now and then, narrow while shooting, widen when hurt, go dim when down
    st.blinkT -= dt; if (st.blinkT < -0.16) st.blinkT = 1.6 + ((t * 7.3) % 1) * 3.2;
    const shooting = num(p.sinceFire, 9) < 0.45, want = p.downed ? 0.1 : num(p.hurtT) > 0.3 ? 1.4 : 1, bl = st.blinkT < 0 ? abs(st.blinkT + 0.08) / 0.08 : 1;
    st.eye += (want - st.eye) * damp(18, dt); st.squint = lerp(num(st.squint), shooting && !p.downed ? 0.62 : 0, damp(14, dt)); st.open = st.eye * clamp(bl, 0, 1);
    basePose(base, p, st, dt, yA);
    actions(base, p, st, dt, yA);
    st.x = px; st.y = py;
    build(base, st, L, p, dt, t);
    ctx.save();
    const tr = p.dashT > 0 && p.trail && p.trail.length ? p.trail[p.trail.length - 1] : null; let gh = null; if (tr) ghosts.set(tr, gh = {});
    flush(ctx, px, py + GROUND, pal, gh);
    if (num(p.hurtT) > 0.5) {                               // sparks
      ctx.strokeStyle = pal.hot; ctx.lineWidth = 1.1; ctx.beginPath(); const u = (0.85 - p.hurtT) / 0.35; for (let i = 0; i < 6; i++) { const a = i * 2.4 + num(p.id), r = 7 + u * 17; ctx.moveTo(px + cos(a) * r, py - 13 + sin(a) * r + u * u * 9); ctx.lineTo(px + cos(a) * (r + 5 * (1 - u)), py - 13 + sin(a) * (r + 5 * (1 - u)) + u * u * 9); } ctx.stroke();
    }
    if (p.oh && !p.downed) for (let i = 0; i < 4; i++) {      // overheated: vents steam from the shoulders
      const u = (t * 1.7 + i * 0.25) % 1; ctx.globalAlpha = 0.34 * (1 - u); ctx.fillStyle = '#dfeaf5'; ctx.beginPath(); ctx.arc(px + (i % 2 ? 7 : -7) + sin(t * 3 + i) * 2 * u, py - 22 - u * 18, 1.4 + u * 3.4, 0, TAU); ctx.fill(); ctx.globalAlpha = 1;
    }
    if (num(p.shield) > 0) {
      const g = ctx.createRadialGradient(px - 7, py - 20, 6, px, py - 11, 30); g.addColorStop(0, 'rgba(190,240,255,0.02)'); g.addColorStop(0.75, 'rgba(150,225,255,0.09)'); g.addColorStop(1, 'rgba(159,232,255,0.34)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(px, py - 11, 27, 30, 0, 0, TAU); ctx.fill(); ctx.strokeStyle = 'rgba(190,242,255,0.8)'; ctx.lineWidth = 1.2; ctx.stroke(); ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.lineWidth = 1.8; ctx.beginPath(); ctx.ellipse(px, py - 11, 22, 25, 0, -2.6, -1.9); ctx.stroke();
    }
    if (p.weapon) { ctx.fillStyle = INK; ctx.beginPath(); ctx.arc(px, py, 2.7, 0, TAU); ctx.fill(); ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(px, py, 1.6, 0, TAU); ctx.fill(); }
    if (p.label) { ctx.font = '700 11px Rajdhani, system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(6,8,15,0.85)'; ctx.strokeText(p.label, px, py - 43); ctx.fillStyle = acc; ctx.fillText(p.label, px, py - 43); }
    ctx.restore();
  }

  // Dash afterimages: the real silhouette of each dash frame, kept per trail entry by drawPlayer.
  function drawTrail(ctx, trail, color) {
    if (!trail || !trail.length) return;
    ctx.save(); ctx.fillStyle = color || '#7ff7ff';
    for (let i = 0; i < trail.length; i += 2) { const g = ghosts.get(trail[i]); if (!g || !g.path) continue; ctx.globalAlpha = clamp(num(trail[i].life), 0, 1) * 0.3; ctx.fill(g.path); }
    ctx.restore();
  }
  G.art.LOOKS = LOOKS; G.art.CHARACTERS = CHARACTERS; G.art.ACCENT = ACCENT; G.art.drawPlayer = drawPlayer; G.art.drawTrail = drawTrail;
})();
