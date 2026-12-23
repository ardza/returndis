// NUTS & BOLTZ — level design: room layouts, floor hazards and echo caches.
// Core calls G.rooms.pick(room, floor, rng) once per room when a floor is generated, and
// G.rooms.hazards[type].init/update/draw for the hazards a layout returns.
//
// Layouts are written around the room centre: (0, 0) is the middle, ±X / ±Y the inner wall faces.
// `d` says which doors exist, so a layout can fill the wall space a missing door leaves free.
// Rules the layouts keep: neighbours touch or stand at least 60 px apart, gaps running east–west
// leave 56 px of floor visible above a tall block, and nothing stands within 170 px of a door.
(() => {
'use strict';
const G = window.G;
const T = 40, BH = 22, TAU = Math.PI * 2;
const DOOR_CLEAR = 170, HAZ_CLEAR = 180;

// ---------------------------------------------------------------- builder
function builder(W, H, d, rng) {
  const cx = W / 2, cy = H / 2, ob = [], caches = [], spots = [], fixed = [];
  const b = {
    X: cx - T, Y: cy - T, d, ob, caches, spots, fixed,
    rnd: (a, z) => a + rng() * (z - a), ri: (a, z) => Math.floor(a + rng() * (z - a + 1)),
    ch: p => rng() < p, of: a => a[Math.floor(rng() * a.length)],
    // rectangle from corner to corner
    r(x0, y0, x1, y1, level, kind) {
      const x = Math.round(cx + Math.min(x0, x1)), y = Math.round(cy + Math.min(y0, y1));
      ob.push({ x, y, w: Math.round(cx + Math.max(x0, x1)) - x, h: Math.round(cy + Math.max(y0, y1)) - y, level, kind });
    },
    // centred rectangle, and its mirrored sets
    c(x, y, w, h, level, kind) { b.r(x - w / 2, y - h / 2, x + w / 2, y + h / 2, level, kind); },
    mx(x, y, w, h, level, kind) { b.c(x, y, w, h, level, kind); b.c(-x, y, w, h, level, kind); },
    my(x, y, w, h, level, kind) { b.c(x, y, w, h, level, kind); b.c(x, -y, w, h, level, kind); },
    turn(x, y, w, h, level, kind) { b.c(x, y, w, h, level, kind); b.c(-x, -y, w, h, level, kind); },
    q(x, y, w, h, level, kind) { b.mx(x, y, w, h, level, kind); b.mx(x, -y, w, h, level, kind); },
    // mass w × h set into a corner of the room (sx, sy = ±1), `ix`/`iy` in from the walls
    corner(sx, sy, w, h, level, kind, ix = 0, iy = 0) { b.r(sx * (b.X - ix), sy * (b.Y - iy), sx * (b.X - ix - w), sy * (b.Y - iy - h), level, kind); },
    corners(w, h, level, kind, ix, iy) { for (const sx of [-1, 1]) for (const sy of [-1, 1]) b.corner(sx, sy, w, h, level, kind, ix, iy); },
    // walls made of [share, level] pieces; level 0 is a gap
    runX(x0, x1, y, th, parts, kind) { const s = parts.reduce((a, p) => a + p[0], 0); let x = x0; for (const [n, l] of parts) { const e = x + (x1 - x0) * n / s; if (l) b.r(x, y - th / 2, e, y + th / 2, l, kind); x = e; } },
    runY(x, y0, y1, th, parts, kind) { const s = parts.reduce((a, p) => a + p[0], 0); let y = y0; for (const [n, l] of parts) { const e = y + (y1 - y0) * n / s; if (l) b.r(x - th / 2, y, x + th / 2, e, l, kind); y = e; } },
    // diagonal chain of touching blocks
    stair(x, y, w, h, dx, dy, levels, kind) { levels.forEach((l, i) => { if (l) b.c(x + dx * i, y + dy * i, w, h, l, kind); }); },
    cache(x, y, p = 0.7) { if (rng() < p) caches.push({ x: cx + x, y: cy + y, n: 3 + Math.floor(rng() * 4) }); },
    spot(x, y) { spots.push({ x: cx + x, y: cy + y }); },          // good places for a hazard
    // machinery that belongs to the layout: a conveyor from corner to corner that runs towards (dx, dy), and a stamping press
    belt(x0, y0, x1, y1, dx, dy) { fixed.push({ type: 'belt', x: cx + (x0 + x1) / 2, y: cy + (y0 + y1) / 2, w: Math.abs(x1 - x0), h: Math.abs(y1 - y0), dx, dy, seed: rng() }); },
    press(x, y, beat, size = 130) { fixed.push({ type: 'press', x: cx + x, y: cy + y, cols: 1, rows: 1, size, beat, seed: rng() }); },
  };
  return b;
}

// Room outline: stepped corners and bulges where a door is missing, wherever the layout left space,
// so rooms are rarely plain rectangles.
function shell(b, type, kind) {
  const { X, Y, d, ob, caches } = b, W2 = X + T, H2 = Y + T, need = type === 'combat' ? 128 : 112;
  const fits = (x0, y0, x1, y1) => {
    const l = Math.min(x0, x1) + W2, r = Math.max(x0, x1) + W2, t = Math.min(y0, y1) + H2, z = Math.max(y0, y1) + H2, far = (x, y) => Math.hypot(Math.max(l - x, 0, x - r), Math.max(t - y, 0, y - z));
    for (const [k, x, y] of [['n', 0, -Y], ['s', 0, Y], ['w', -X, 0], ['e', X, 0]]) if (d[k] && far(x + W2, y + H2) < DOOR_CLEAR + 6) return false;
    if (caches.some(c => far(c.x, c.y) < 44)) return false;
    if (b.fixed.some(f => { const w = (f.w || f.size) / 2, h = (f.h || f.size) / 2; return Math.hypot(Math.max(f.x - w - r, 0, l - f.x - w), Math.max(f.y - h - z, 0, t - f.y - h)) < 72; })) return false;
    if (type === 'boss' && far(W2, H2) < 300 || type !== 'boss' && type !== 'combat' && r > W2 - 334 && l < W2 + 334 && z > H2 - 134 && t < H2 + 94) return false;
    return ob.every(o => Math.hypot(Math.max(o.x - r, 0, l - o.x - o.w), Math.max(o.y - z, 0, t - o.y - o.h)) >= need);
  };
  if (type === 'combat') for (const diag of [1, -1]) {
    const opts = b.of([[[380, 150, 170, 130], [240, 110, 110, 100], [150, 90, 0, 0]], [[170, 240, 0, 0], [280, 90, 130, 90], [120, 120, 0, 0]], [[300, 200, 0, 0], [200, 90, 90, 80]]]), hi = b.of([2, 3, 3]);
    for (const s of [1, -1]) for (const [w, h, w2, h2] of opts) {
      const sx = s, sy = s * diag; if (!fits(sx * X, sy * Y, sx * (X - w), sy * (Y - h)) || w2 && !fits(sx * X, sy * Y, sx * (X - w2), sy * (Y - h - h2))) continue;
      b.corner(sx, sy, w, h, hi, kind); if (w2) b.corner(sx, sy, w2, h2, hi - 1, kind, 0, h); break;
    }
  }
  const L = b.of([2, 3]);
  for (const [k, hor, s] of [['n', 1, -1], ['s', 1, 1], ['w', 0, -1], ['e', 0, 1]]) {
    if (d[k]) continue;
    for (const [len, dep] of type === 'combat' ? [[360, 130], [280, 90], [180, 70]] : [[300, 76], [220, 64]]) {
      const l = hor ? len / 2 : len * 0.38, A0 = hor ? [-l, s * Y, l, s * (Y - dep)] : [s * X, -l, s * (X - dep), l];
      if (fits(...A0)) { b.r(...A0, L, kind); break; }
    }
  }
}

const COMBAT = [[], [], [], []], SPECIAL = [{}, {}, {}, {}];
const combat = (f, name, sizes, build) => COMBAT[f].push({ name, sizes, build });
const special = (f, type, name, build, sizes = [[1160, 760]]) => { SPECIAL[f][type] = { name, sizes, build }; };

// ================================================================ FLOOR 0 — THE VERDANT WRECK
combat(0, 'Broken Spine', [[2000, 1040], [1840, 1000]], b => {
  // The keel hall: hull ribs reach in from both walls, vertebrae lie along the middle.
  const { X, Y, d } = b, s = (2 * X - 220) / 8;
  for (const [side, sy] of [['n', -1], ['s', 1]]) for (let k = -4; k <= 4; k++) {
    if (k === 0 && d[side]) continue;
    const x = k * s, cut = b.of([0, 0, 0, 1, 1, 2]);
    b.r(x - 22, sy * Y, x + 22, sy * (Y - 110), 3, 'rib');
    if (cut < 2) b.r(x - 22, sy * (Y - 110), x + 22, sy * (Y - 188), 2, 'rib');
    if (cut < 1) b.r(x - 22, sy * (Y - 188), x + 22, sy * (Y - 254), 1, 'rib');
  }
  const gone = b.ri(0, 5);
  [-2.5, -1.5, -0.5, 0.5, 1.5, 2.5].forEach((k, i) => { if (i !== gone) b.c(k * s, 0, i % 2 ? 92 : 76, 48, 1, 'bone'); });
  for (const k of [-3.5, 3.5]) { b.cache(k * s, -Y + 60); b.cache(-k * s, Y - 50, 0.4); }
  b.spot(1.5 * s, -140); b.spot(-1.5 * s, 140); b.spot(-3 * s, 0); b.spot(3 * s, 0);
});
combat(0, 'Cargo Breach', [[1680, 1040], [1760, 1100]], b => {
  // Container rows in the hold. The outer rows have slid; some boxes are split into two heights.
  const { X } = b, pitch = 262, slide = [b.ri(-60, 60), 0, b.ri(-60, 60)];
  const lost = [b.ri(0, 4), 2, b.ri(0, 4)];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 5; c++) {
    if (c === lost[r]) continue;
    const x = (c - 2) * pitch + slide[r], y = (r - 1) * 226, k = b.ri(0, 5);
    if (k < 2) b.c(x, y, 152, 78, k ? 2 : 3, 'crate');
    else if (k === 2) { b.r(x - 76, y - 39, x, y + 39, 2, 'crate'); b.r(x, y - 39, x + 76, y + 39, 1, 'crate'); }
    else if (k === 3) { b.r(x - 76, y - 39, x, y + 39, 1, 'crate'); b.r(x, y - 39, x + 76, y + 39, 3, 'crate'); }
    else if (k === 4) b.c(x, y, 152, 60, 1, 'crate');
    else b.c(x, y, 84, 78, 1, 'crate');
  }
  for (const t of [-1, 1]) { const x = b.of([-1, 1]) * 340; b.r(x - 76, t * b.Y, x + 76, t * (b.Y - 84), 3, 'crate'); b.r(x + 76, t * b.Y, x + 150, t * (b.Y - 84), b.ri(1, 2), 'crate'); }
  b.cache(-X + 60, -b.Y + 60); b.cache(X - 60, b.Y - 50); b.cache(0, 0, 0.5);
  b.spot(0, 0); b.spot(-pitch / 2, 113); b.spot(pitch / 2, -113); b.spot(1.5 * pitch, 113);
});
combat(0, 'Twin Bulkheads', [[1920, 1200], [2000, 1240]], b => {
  // Three long lanes. Collapsed plates in the bulkheads are shortcuts for anyone who vaults.
  const { X, d } = b, y = 206, th = 44;
  const P = [[0.17, 3], [0.085, 0], [0.12, 2], [0.08, 1], [0.13, 3], [0.095, 0], [0.10, 3], [0.09, 1], [0.13, 2]];
  b.runX(-X, X, -y, th, P, 'hull'); b.runX(X, -X, y, th, P, 'hull');
  const lane = (b.Y + y + th / 2) / 2;
  for (const s of [-1, 1]) {
    b.c(s * X * 0.62, s * lane, 96, 52, b.ri(1, 2), 'crate'); b.c(-s * X * 0.34, s * lane, 60, 60, 2, 'crate');
    b.c(s * X * 0.33, s * 30, 130, 44, 1, 'machine');
    if (!d[s < 0 ? 'n' : 's']) b.c(0, s * (b.Y - 45), 220, 90, 3, 'hull');
    b.cache(-s * (X - 60), s * (b.Y - 60)); b.spot(s * X * 0.12, s * lane); b.spot(-s * X * 0.6, 0);
  }
});
combat(0, 'Root Cradle', [[1600, 1280], [1760, 1280]], b => {
  // Four roots climb out of the walls and wind towards a swollen heart, like a slow whirl.
  const { X, Y } = b, lv = [3, 3, 2, 2, 1, 1];
  for (const s of [-1, 1]) {
    b.stair(s * (X - 55), s * (Y - 205), 110, 52, -s * 84, -s * 52, lv, 'root');
    b.stair(s * (X - 230), -s * (Y - 55), 52, 110, -s * 52, s * 84, lv, 'root');
    b.cache(s * (X - 70), s * (Y - 70)); b.cache(s * (X - 120), -s * (Y - 80), 0.5);
    b.spot(s * 170, s * 160); b.spot(s * 200, -s * 60);
  }
  b.c(0, 0, 120, 96, 3, 'pod'); b.mx(90, 0, 60, 60, 1, 'root');
  if (!b.d.n) b.c(-60, -Y + 50, 190, 100, 2, 'root');
  if (!b.d.s) b.c(60, Y - 50, 190, 100, 2, 'root');
});
combat(0, 'Reactor Well', [[1600, 1120], [1520, 1040]], b => {
  // One loop around a dead reactor; the corners are bevelled by pipework.
  const { X, Y } = b, v = b.ch(0.5);
  b.c(0, 0, 280, 220, 3, 'machine'); b.mx(178, 0, 76, 130, 2, 'machine');
  b.corners(270, 120, 3, 'hull'); b.corners(120, 110, 2, 'hull', 0, 120);
  b.q(v ? 400 : 340, v ? 190 : 230, 96, 48, 1, 'machine');
  if (!b.d.n) b.c(0, -Y + 40, 260, 80, 2, 'hull'); if (!b.d.s) b.c(0, Y - 40, 260, 80, 2, 'hull');
  if (!b.d.w) b.c(-X + 35, 0, 70, 180, 2, 'hull'); if (!b.d.e) b.c(X - 35, 0, 70, 180, 2, 'hull');
  b.cache(X - 170, -Y + 165); b.cache(-X + 170, Y - 165); b.cache(0, b.d.n ? 165 : -165, 0.5);
  b.spot(0, 200); b.spot(0, -200); b.spot(420, 0); b.spot(-420, 0);
});
combat(0, 'Split Hull', [[2000, 1040], [1920, 1100]], b => {
  // The ship tore in half: two hull masses leave a Z-shaped room with debris along the tear.
  const { X, Y, d } = b;
  for (const s of [-1, 1]) {
    const far = d[s < 0 ? 'n' : 's'] ? 200 : 40, bot = Y - 190;
    b.r(s * X, s * Y, s * 480, s * (Y - bot), 3, 'hull');
    b.r(s * 480, s * Y, s * far, s * (Y - bot + 90), 2, 'hull');
    b.c(s * 140, -s * 20, 130, 46, 1, 'hull'); b.c(s * 330, s * 60, 60, 60, 2, 'hull');
    b.c(-s * 420, s * (Y - 190), 56, 150, 2, 'rib'); b.c(-s * 650, s * (Y - 190), 56, 150, 1, 'rib');
    b.cache(-s * (X - 70), s * (Y - 60)); b.spot(-s * 535, s * (Y - 190)); b.spot(-s * 250, s * 150); b.spot(s * 560, 0);
  }
});
combat(0, 'Engine Crypt', [[1600, 1200], [1680, 1240]], b => {
  // A cross of four halls between engine blocks, with a ring of pistons where they meet.
  const { X, Y } = b, big = b.ri(0, 1);
  [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([sx, sy], i) => {
    if (i % 2 === big) { b.corner(sx, sy, 400, 290, 3, 'machine'); return; }
    // a hollow block: walk in from the hall, or vault the low plate
    b.corner(sx, sy, 90, 320, 3, 'machine'); b.corner(sx, sy, 90, 320, 2, 'machine', 300, 0);
    b.corner(sx, sy, 210, 60, 3, 'machine', 90, 0);
    b.corner(sx, sy, 100, 44, 1, 'machine', 90, 276);
    b.cache(sx * (X - 195), sy * (Y - 170), 1);
  });
  b.q(170, 130, 66, 66, 3, 'machine'); b.c(0, 0, 130, 56, 1, 'machine');
  if (!b.d.n) b.c(0, -Y + 50, 170, 100, 2, 'machine'); if (!b.d.s) b.c(0, Y - 50, 170, 100, 2, 'machine');
  b.spot(330, 0); b.spot(-330, 0); b.spot(0, 240); b.spot(0, -240);
});
combat(0, 'Overgrown Atrium', [[1920, 1200], [2100, 1300]], b => {
  // Wide open. A great trunk in a broken ring of planters, and four outlying trees.
  const { X, Y } = b, miss = b.ri(0, 7);
  b.c(0, 0, 100, 100, 3, 'root'); b.c(80, 20, 60, 44, 1, 'root'); b.c(-80, -14, 60, 44, 1, 'root');
  for (let i = 0; i < 8; i++) {
    if (i === miss) continue; const a = (i + 0.5) * TAU / 8, side = Math.abs(Math.cos(a)) > 0.7;
    b.c(Math.cos(a) * 370, Math.sin(a) * 270, side ? 46 : 140, side ? 120 : 46, 1, 'planter');
  }
  for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const x = sx * X * 0.7, y = sy * Y * 0.58, t = sx * sy;
    b.c(x, y, 80, 80, 3, 'root'); b.c(x - t * 75, y + 10, 70, 44, 1, 'root');
    b.cache(sx * X * 0.7, sy * (Y * 0.58 + 90), 0.45);
  }
  b.spot(200, 0); b.spot(-200, 0); b.spot(520, 0); b.spot(-520, 0); b.spot(0, 400); b.spot(0, -400);
});
combat(0, 'Crew Quarters', [[1680, 1080], [1760, 1120]], b => {
  // A central hall with two cabins on each side. Low partitions make quick ways through.
  const { X, Y } = b, x = 290;
  for (const s of [-1, 1]) {
    b.r(s * x - 22, -Y, s * x + 22, -Y + 200, 3, 'hull'); b.r(s * x - 22, Y, s * x + 22, Y - 200, 3, 'hull');
    b.c(s * x, 0, 44, 170, b.ch(0.5) ? 1 : 2, 'hull');
    for (const t of [-1, 1]) {
      b.r(s * (x + 22), t * (Y - 200), s * (X - 270), t * (Y - 156), 2, 'hull');
      b.r(s * (X - 270), t * (Y - 200), s * (X - 180), t * (Y - 156), 1, 'hull');
      b.r(s * X, t * Y, s * (X - 130), t * (Y - 56), 1, 'bunk');
      b.cache(s * (x + 80), t * (Y - 80), 0.5);
    }
    b.c(s * (x + 250), 0, 70, 70, 2, 'machine');
  }
  const t = b.ch(0.5) ? 1 : -1; b.c(-70, -t * 170, 110, 46, 1, 'crate'); b.c(70, t * 170, 110, 46, 1, 'crate');
  b.spot(0, 0); b.spot(420, 200); b.spot(-420, -200);
});

special(0, 'start', 'Crash Cradle', b => {
  b.corners(150, 80, 3, 'hull'); b.corners(70, 70, 2, 'hull', 0, 80);
  for (const s of [-1, 1]) { b.r(s * 230, -b.Y, s * 274, -b.Y + 110, 2, 'rib'); b.r(s * 230, b.Y, s * 274, b.Y - 110, 1, 'rib'); }
});
special(0, 'treasure', 'Sealed Locker', b => {
  for (const s of [-1, 1]) { b.r(s * 190, -b.Y, s * 234, -b.Y + 136, 3, 'hull'); b.r(s * 234, -b.Y + 96, s * 384, -b.Y + 136, 2, 'hull'); b.r(s * 384, -b.Y + 96, s * 450, -b.Y + 136, 1, 'hull'); b.c(s * 330, b.Y - 110, 120, 54, 1, 'crate'); }
  b.cache(-290, -b.Y + 40, 1); b.cache(290, -b.Y + 40, 1);
});
special(0, 'graft', 'Weeping Garden', b => {
  for (const s of [-1, 1]) { b.stair(s * (b.X - 55), s * 194, 110, 40, -s * 84, s * 40, [3, 2], 'root'); b.c(s * 220, s * 234, 80, 44, 1, 'root'); b.stair(-s * 416, s * 285, 44, 110, s * 44, -s * 84, [3, 2], 'root'); }
});
special(0, 'shop', "Quartermaster's Hatch", b => {
  for (const s of [-1, 1]) { b.corner(-1, s, 120, 90, 3, 'crate'); b.corner(1, s, 120, 90, 2, 'crate'); }
  b.q(270, 225, 110, 46, 1, 'crate');
});
special(0, 'malign', 'Infected Bay', b => {
  b.corners(120, 170, 3, 'pod', 0, 0); b.q(305, 250, 60, 60, 1, 'pod'); b.q(186, 210, 52, 52, 2, 'pod');
});
special(0, 'boss', 'Heart of the Thorn', b => {
  b.corners(230, 100, 3, 'root'); b.corners(110, 120, 2, 'root', 0, 100);
  b.mx(400, 60, 60, 120, 1, 'root'); b.mx(250, 300, 150, 46, 1, 'root');
}, [[1440, 960]]);

// ================================================================ FLOOR 1 — THE GLASS EXPANSE
combat(1, 'Long Dunes', [[2100, 1240], [1920, 1200]], b => {
  // Low ridges in staggered rows: everything can be vaulted, almost nothing hides you for long.
  const { X } = b, step = 470;
  for (let r = -2; r <= 2; r++) {
    const off = (r & 1 ? step / 2 : 0) + b.ri(-30, 30);
    for (let k = -2; k <= 2; k++) {
      const x = k * step + off, w = b.ri(9, 11) * 20;
      if (Math.abs(x) + w / 2 > X - (r === 0 ? 190 : 90)) continue;
      if (Math.abs(r) === 2 && b.d[r < 0 ? 'n' : 's'] && Math.abs(x) - w / 2 < 120) continue;
      if (r === 0 && k === 0) { b.c(x, 0, 60, 60, 3, 'glass'); b.c(x - 80, 0, 100, 48, 1, 'dune'); b.c(x + 80, 0, 100, 48, 1, 'dune'); continue; }
      const y = r * 192, m = b.ri(0, 5);
      if (m === 0) { b.r(x - w / 2, y - 24, x - 45, y + 24, 1, 'dune'); b.r(x + 45, y - 24, x + w / 2, y + 24, 1, 'dune'); }
      else if (m < 3) { const s = m === 1 ? 1 : -1; b.r(x - s * w / 2, y - 24, x + s * (w / 2 - 44), y + 24, 1, 'dune'); b.r(x + s * (w / 2 - 44), y - 24, x + s * w / 2, y + 24, b.ri(2, 3), 'glass'); }
      else b.c(x, y, w, 48, 1, 'dune');
    }
  }
  b.cache(X - 60, -b.Y + 60); b.cache(-X + 60, b.Y - 60); b.cache(0, 96, 0.5);
  b.spot(235, 96); b.spot(-235, -96); b.spot(470, -96); b.spot(-470, 96);
});
combat(1, 'Field of Stems', [[1760, 1200], [1920, 1240]], b => {
  // A forest of glass stems, flattened outwards around a crater.
  const { X, Y, d } = b, far = (x, y, k, dx, dy) => !d[k] || Math.hypot(x - dx, y - dy) > 215;
  for (let r = -3; r <= 3; r++) for (let k = -5; k <= 5; k++) {
    const x = (k + (r & 1 ? 0.5 : 0)) * 200, y = r * 156, e = Math.hypot(x / 300, y / 230);
    if (Math.abs(x) > X - 100 || Math.abs(y) > Y - 80 || e < 1) continue;
    if (!far(x, y, 'n', 0, -Y) || !far(x, y, 's', 0, Y) || !far(x, y, 'w', -X, 0) || !far(x, y, 'e', X, 0)) continue;
    if (e < 1.75) { if (b.ch(0.72)) b.c(x, y, Math.abs(x) > 60 ? 116 : 60, 46, 1, 'pillar'); }
    else if (b.ch(0.82)) b.c(x, y, 50, 50, e > 2.6 ? 3 : 2, 'pillar');
  }
  b.c(0, 0, 70, 60, 2, 'glass');
  b.cache(-X + 55, -Y + 55); b.cache(X - 55, Y - 55); b.cache(0, 75, 0.6);
  b.spot(150, 0); b.spot(-150, 0); b.spot(0, 130);
});
combat(1, 'Fallen Colonnade', [[2000, 1040], [2100, 1100]], b => {
  // A processional avenue. Where a column fell, its drums lie across the way as low cover.
  const { X, Y, d } = b, s = 192, felled = [b.ri(-3, -2), b.ri(-1, 1), b.ri(2, 3)];
  for (let k = -4; k <= 4; k++) {
    const f = felled.indexOf(k), up = f % 2 === 0;
    for (const t of [-1, 1]) {
      const fall = f >= 0 && (t < 0) === up;
      b.c(k * s, t * 196, 58, 58, fall ? 1 : k % 2 ? 3 : 2, 'pillar');
      if (fall) b.r(k * s - 24, t * 167, k * s + 24, t * 30, 1, 'pillar');
    }
  }
  for (const [side, t] of [['n', -1], ['s', 1]]) {
    for (const x of [-1, 1]) { b.r(x * 230, t * Y, x * 470, t * (Y - 70), 3, 'slab'); b.r(x * 470, t * Y, x * 610, t * (Y - 70), 1, 'slab'); b.cache(x * (X - 60), t * (Y - 50), 0.45); }
    if (!d[side]) b.r(-230, t * Y, 230, t * (Y - 70), 2, 'slab');
  }
  b.spot(0, 0); b.spot(-3 * s, 0); b.spot(3 * s, 0); b.spot(1.5 * s, 60);
});
combat(1, 'Mirror Court', [[1440, 1040], [1520, 1080]], b => {
  // A walled court inside the room: fight within it, or circle it and shoot through the gaps.
  const { X, Y, d } = b, l = b.of([2, 3]);
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
    b.r(sx * 380, sy * 250, sx * 150, sy * 206, l, 'glass'); b.r(sx * 380, sy * 206, sx * 336, sy * 90, 5 - l, 'glass');
    b.corner(sx, sy, 130, 100, 3, 'slab');
  }
  b.c(0, 0, 150, 44, 2, 'glass'); b.mx(200, 0, 56, 56, 1, 'slab');
  if (!d.n) b.c(0, -228, 160, 44, 1, 'slab'); if (!d.s) b.c(0, 228, 160, 44, 1, 'slab');
  b.cache(-290, -165); b.cache(290, 165); b.cache(X - 60, -Y + 160, 0.4);
  b.spot(0, 115); b.spot(0, -115); b.spot(X - 150, 0); b.spot(-X + 150, 0);
});
combat(1, 'Shatterline', [[1920, 1200], [2000, 1240]], b => {
  // A fault runs corner to corner. Its fallen slabs are the quick ways over.
  const { X, Y } = b, n = 8, lost = b.ri(3, 4), lv = b.of([[3, 1, 3, 2, 1, 3, 1, 3], [3, 2, 1, 3, 3, 1, 2, 3]]);
  for (let i = 0; i < n; i++) { const k = i / (n - 1) * 2 - 1; if (i !== lost) b.c(k * X * 0.78, -k * Y * 0.68, 150, 56, lv[i], 'glass'); }
  for (const s of [-1, 1]) {
    b.c(s * X * 0.24, s * Y * 0.44, 110, 48, 1, 'glass'); b.c(s * X * 0.56, s * Y * 0.2, 48, 110, 1, 'glass');
    b.corner(s, s, 360, 120, 3, 'rock'); b.corner(s, s, 200, 90, 2, 'rock', 0, 120);
    b.cache(s * (X - 60), -s * (Y - 50)); b.spot(s * X * 0.4, s * Y * 0.36); b.spot(-s * X * 0.16, -s * Y * 0.5);
  }
});
combat(1, 'Sundial', [[1600, 1280], [1680, 1280]], b => {
  // Twelve hour stones around a gnomon; one stands taller, and the shadow points to it.
  const { X, Y, d } = b, hour = b.of([1, 2, 4, 5, 7, 8, 10, 11]);
  b.c(0, 0, 62, 200, 3, 'glass'); b.mx(66, 60, 70, 80, 1, 'slab');
  for (let i = 0; i < 12; i++) {
    const a = i * TAU / 12, x = Math.cos(a) * 520, y = Math.sin(a) * 385, card = i % 3 === 0;
    if (card && d['eswn'[i / 3]]) continue;
    if (i === hour) { b.c(x, y, 80, 80, 3, 'glass'); continue; }
    b.c(x, y, card ? 80 : 66, card ? 80 : 50, card ? 3 : i % 2 ? 2 : 1, 'slab');
  }
  const a = hour * TAU / 12; b.c(Math.cos(a) * 312, Math.sin(a) * 231, 56, 44, 1, 'glass');
  b.corners(170, 90, 3, 'slab'); b.corners(80, 80, 2, 'slab', 0, 90);
  b.cache(X - 130, Y - 130, 0.6); b.cache(-X + 130, -Y + 130, 0.6); b.cache(0, -140, 0.6);
  b.spot(300, 0); b.spot(-300, 0); b.spot(0, 250); b.spot(0, -250);
});
combat(1, 'The Quarry', [[1760, 1200], [1840, 1240]], b => {
  // An L-shaped pit under a terraced face, with cut blocks still waiting in rows.
  const { X, Y, d } = b, e = d.n ? 180 : -80;
  b.r(-X, -Y, -e - 110, -190, 3, 'rock'); b.r(-e - 110, -Y, -e, -290, 2, 'rock');
  b.r(-X + 190, -190, -e - 170, -100, 1, 'rock');
  for (let r = 0; r < 2; r++) for (let c = 0; c < 3; c++) if (!(r === 1 && c === 0 && b.ch(0.5))) b.c(200 + c * 185, 130 + r * 176, 104, 62, (r + c) % 3 === 2 ? 2 : 1, 'slab');
  b.c(20, -20, 66, 66, 3, 'rock'); b.c(-250, 90, 120, 50, 1, 'slab'); b.c(-420, 290, 60, 60, 2, 'slab');
  b.r(X, -Y, X - 220, -Y + 90, 2, 'rock'); b.c(330, -210, 60, 130, 1, 'slab'); b.corner(-1, 1, 190, 90, 2, 'rock');
  b.cache(X - 60, -Y + 145); b.cache(X - 55, Y - 55); b.cache(-X + 50, Y - 140, 0.5);
  b.spot(292, 218); b.spot(-240, 230); b.spot(150, -200);
});
combat(1, 'Glasshouse', [[1680, 1100], [1760, 1120]], b => {
  // Long glazed aisles running north to south; panes have fallen out at different places.
  const { X, Y } = b, A = [[0.2, 3], [0.15, 0], [0.14, 1], [0.17, 2], [0.15, 0], [0.19, 3]], B = [[0.1, 2], [0.18, 0], [0.17, 3], [0.15, 1], [0.2, 0], [0.2, 2]];
  for (const s of [-1, 1]) {
    b.runY(s * 235, -s * Y, s * Y, 40, A, 'glass'); b.runY(s * 520, s * Y, -s * Y, 40, B, 'glass');
    b.c(s * 378, s * 190, 76, 96, 1, 'planter'); b.c(s * 378, -s * 150, 76, 96, 1, 'planter');
    b.c(s * 60, s * 150, 150, 46, 1, 'planter');
    b.cache(s * (X - 60), s * (Y - 50)); b.cache(s * 378, -s * (Y - 50), 0.5);
    b.spot(s * 378, 20); b.spot(-s * 80, s * 60); b.spot(s * (X - 130), -s * 230);
  }
});
combat(1, 'Buried Temple', [[1920, 1200], [2000, 1240]], b => {
  // A T-shaped shrine: two sunken wings of rock, a narrow nave, and a pillared hall.
  const { X, Y, d } = b;
  for (const s of [-1, 1]) {
    b.r(s * X, -Y, s * 480, -Y + 330, 3, 'rock'); b.r(s * 480, -Y, s * 220, -Y + 230, 2, 'rock');
    b.c(s * 330, 60, 64, 64, 3, 'pillar'); b.c(s * 330, 300, 64, 64, 2, 'pillar'); b.c(s * 600, 180, 64, 64, b.ch(0.5) ? 3 : 1, 'pillar');
    b.r(s * 45, 130, s * 130, 200, 1, 'slab');
    b.r(s * X, Y, s * (X - 200), Y - 80, 2, 'rock');
    b.cache(s * 400, -Y + 280, 0.7); b.spot(s * 465, 180); b.spot(s * 180, 20);
  }
  b.r(-45, 120, 45, 210, 3, 'slab');
  if (!d.n) { b.c(0, -Y + 45, 200, 90, 3, 'slab'); b.cache(0, -Y + 130, 1); }
  b.spot(0, -100);
});

combat(1, 'Dish Field', [[1840, 1200], [1760, 1160]], b => {
  // Two old listening dishes lie on their backs: a mast in the middle, a low rim that anyone can hop.
  const { X, Y, d } = b, u = b.of([-1, 1]);
  for (const s of [-1, 1]) {
    const x = s * 455, y = s * u * 175, tall = b.ri(0, 3);
    b.c(x, y, 56, 56, 2, 'glass');
    [[0, -136, 130, 40], [0, 136, 130, 40], [-155, 0, 44, 96], [155, 0, 44, 96]].forEach(([i, j, w, h], k) => b.c(x + i, y + j, w, h, k === tall ? 2 : 1, 'mirror'));
    b.c(s * 455, -s * u * 250, 150, 48, 1, 'dune'); b.c(s * 700, -s * u * 330, 60, 60, 3, 'glass');
    b.cache(x + 75, y - 75, 0.6); b.spot(s * 200, -s * u * 250); b.spot(s * 455, -s * u * 90);
  }
  b.c(-45, 0, 90, 50, 1, 'dune'); b.c(45, 0, 90, 50, b.ri(1, 2), 'dune');
  b.my(0, 180, 60, 60, 3, 'glass');
  if (!d.n) b.c(0, -Y + 45, 260, 90, 2, 'rock'); if (!d.s) b.c(0, Y - 45, 260, 90, 2, 'rock');
  b.cache(-X + 60, u * (Y - 60), 0.6); b.spot(-200, 0); b.spot(200, 0);
});

special(1, 'start', 'Glass Landing', b => {
  b.corners(90, 56, 2, 'glass'); b.q(220, 235, 56, 56, 3, 'glass'); b.q(355, 205, 90, 44, 1, 'dune');
});
special(1, 'treasure', 'Buried Reliquary', b => {
  for (const s of [-1, 1]) { b.r(s * b.X, -b.Y, s * 230, -b.Y + 70, 3, 'rock'); b.r(s * b.X, -b.Y + 70, s * 440, -b.Y + 150, 2, 'rock'); b.c(s * 250, 200, 60, 60, 2, 'pillar'); b.c(s * 385, 200, 60, 60, 2, 'pillar'); b.r(s * b.X, 340, s * 420, 300, 1, 'slab'); }
  b.cache(-470, 260, 1); b.cache(470, 260, 1);
});
special(1, 'graft', 'Amber Hollow', b => {
  for (const s of [-1, 1]) { b.stair(s * 225, -s * 200, 100, 44, s * 78, -s * 44, [2, 1], 'glass'); b.corner(s, -s, 100, 90, 3, 'glass'); b.c(s * 300, s * 220, 180, 48, 1, 'dune'); b.corner(s, s, 70, 120, 2, 'glass'); }
});
special(1, 'shop', 'Caravan Shade', b => {
  b.q(250, 185, 50, 50, 2, 'pillar'); b.q(430, 185, 50, 50, 2, 'pillar'); b.mx(340, -b.Y + 30, 170, 60, 3, 'slab'); b.mx(340, 185, 130, 46, 1, 'crate');
});
special(1, 'malign', 'Black Lens', b => {
  for (const s of [-1, 1]) for (const t of [-1, 1]) { b.r(s * 220, t * 200, s * 360, t * 248, 2, 'glass'); b.r(s * 360, t * 150, s * 408, t * 248, 3, 'glass'); }
});
special(1, 'boss', "Leviathan's Basin", b => {
  for (const s of [-1, 1]) for (const t of [-1, 1]) { b.r(s * 480, t * 280, s * 526, t * 150, 3, 'glass'); b.r(s * 480, t * 150, s * 526, t * 76, 1, 'glass'); }
  b.mx(250, 318, 150, 46, 1, 'dune'); b.mx(330, -b.Y + 25, 150, 50, 2, 'glass');
}, [[1440, 960]]);

// ================================================================ FLOOR 2 — THE UNDERTOW
combat(2, 'Four Basins', [[1920, 1200], [2000, 1240]], b => {
  // Two causeways cross. Broken parapets line them, and a drowned tower stands in every basin.
  const { X, Y } = b, gap = b.ri(0, 3);
  let i = 0;
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
    b.r(sx * 185, sy * 160, sx * 330, sy * 204, 1, 'parapet'); if (i !== gap) b.r(sx * 410, sy * 160, sx * 590, sy * 204, 1, 'parapet');
    b.r(sx * 185, sy * 204, sx * 229, sy * 330, i === gap ? 2 : 1, 'parapet');
    const x = sx * X * 0.7, y = sy * (Y - 190);
    b.c(x, y, 110, 110, 3, 'tower'); b.c(x - sx * 170, y + sy * 10, 54, 54, 2, 'pillar');
    b.cache(sx * (X - 60), sy * (Y - 55), 0.5); i++;
    b.spot(sx * 420, sy * 300);
  }
  b.c(0, 0, 90, 60, 1, 'ruin'); b.spot(150, 0); b.spot(-150, 0);
});
combat(2, 'Hollow Ring', [[1600, 1280], [1680, 1280]], b => {
  // A round chamber within the chamber, broken open on four sides.
  const { X, Y, d } = b, lv = b.of([[3, 2, 3, 3], [2, 3, 3, 2], [3, 3, 2, 3]]);
  let i = 0;
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
    const L = i++ % 2 ? lv : lv.slice().reverse();
    b.r(sx * 160, sy * 350, sx * 280, sy * 300, L[0], 'ruin'); b.r(sx * 250, sy * 300, sx * 360, sy * 250, L[1], 'ruin');
    b.r(sx * 330, sy * 250, sx * 440, sy * 200, L[2], 'ruin'); b.r(sx * 400, sy * 200, sx * 450, sy * 110, L[3], 'ruin');
    b.corner(sx, sy, 150, 120, 3, 'ruin'); b.r(sx * 60, sy * 95, sx * 150, sy * 55, 1, 'parapet');
  }
  if (!d.n) b.c(0, -325, 180, 50, 1, 'ruin'); if (!d.s) b.c(0, 325, 180, 50, 1, 'ruin');
  if (!d.w) b.c(-X + 40, 0, 80, 190, 2, 'ruin'); if (!d.e) b.c(X - 40, 0, 80, 190, 2, 'ruin');
  b.cache(0, 0, 1); b.cache(300, -205, 0.5); b.cache(-X + 60, Y - 170, 0.5);
  b.spot(0, 0); b.spot(0, 190); b.spot(240, 0); b.spot(-240, 0); b.spot(550, 0); b.spot(-550, 0);
});
combat(2, 'Drowned Cloister', [[1760, 1200], [1840, 1240]], b => {
  // A sunken garden inside a covered walk; buttresses along the walls make shallow bays.
  const { X, Y, d } = b;
  for (const [side, t] of [['n', -1], ['s', 1]]) for (const k of [-3, -2, -1, 0, 1, 2, 3]) {
    if (!k && d[side]) continue;
    b.r(k * 205 - 24, t * Y, k * 205 + 24, t * (Y - 100), k % 2 ? 3 : 2, 'ruin');
  }
  for (const [side, t] of [['w', -1], ['e', 1]]) if (!d[side]) b.r(t * X, -26, t * (X - 110), 26, 2, 'ruin');
  const open = b.ri(0, 1);
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
    b.c(sx * 350, sy * 210, 60, 60, 3, 'pillar');
    b.r(sx * 320, sy * 188, sx * (open ? 70 : 170), sy * 232, 1, 'parapet'); b.r(sx * 328, sy * 180, sx * 372, sy * (open ? 110 : 50), 1, 'parapet');
  }
  b.c(0, 0, 110, 90, 2, 'ruin'); b.mx(83, 0, 56, 50, 1, 'ruin');
  b.cache(512, -Y + 45, 0.6); b.cache(-512, Y - 45, 0.6); b.cache(-230, 120, 0.6);
  b.spot(220, 0); b.spot(-220, 0); b.spot(550, 0); b.spot(-550, 0);
});
combat(2, 'Sluice Locks', [[2160, 1040], [2040, 1040]], b => {
  // Three basins in a row behind two thick gates. The openings do not line up; the weirs are low.
  const { X, Y } = b, A = [[0.2, 3], [0.17, 0], [0.13, 2], [0.13, 1], [0.13, 3], [0.24, 0.0], [0.1, 3]];
  for (const s of [-1, 1]) {
    b.runY(s * 330, s * -Y, s * Y, 72, A, 'ruin');
    b.c(s * 560, s * 250, 170, 58, 1, 'ruin'); b.c(s * 620, -s * 200, 66, 66, 3, 'pillar'); b.c(s * 480, -s * 60, 60, 60, 2, 'pillar');
    b.r(s * X, -s * Y, s * (X - 160), -s * (Y - 90), 2, 'ruin');
    b.c(s * 130, s * 180, 140, 52, 1, 'parapet');
    b.cache(s * 420, s * (Y - 45)); b.cache(s * (X - 50), s * (Y - 50), 0.5);
    b.spot(s * 760, s * 60); b.spot(s * 520, s * 100);
  }
  b.c(0, 0, 100, 84, 3, 'tower'); b.spot(170, -80); b.spot(-170, 80);
});
combat(2, 'Sunken Forum', [[1920, 1280], [2000, 1280]], b => {
  // Tiers of low benches face an old stage, with an aisle down the middle.
  const { X, Y, d } = b;
  for (let j = 0; j < 3; j++) {
    const y = 90 + j * 128, w = 170 + j * 85, x = 350 + j * 140;
    for (const s of [-1, 1]) { b.r(s * 65, y, s * (65 + w), y + 44, 1, 'bench'); if (!(j === 1 && b.ch(0.5))) b.r(s * x, -100, s * (x + 44), 10 + j * 70, 1, 'bench'); }
  }
  for (const s of [-1, 1]) { b.r(s * 200, -Y, s * 440, -Y + 110, 3, 'ruin'); b.r(s * 440, -Y, s * 560, -Y + 60, 2, 'ruin'); b.c(s * 760, -290, 64, 64, 3, 'pillar'); b.c(s * 640, 330, 64, 64, 2, 'pillar'); b.cache(s * (X - 60), s * (Y - 60), 0.6); }
  if (!d.n) b.r(-200, -Y, 200, -Y + 60, 3, 'ruin');
  b.c(0, -170, 170, 60, 2, 'ruin'); b.cache(0, -90, 0.5);
  b.spot(0, 0); b.spot(200, -100); b.spot(-200, -100); b.spot(-470, 330);
});
combat(2, 'Twin Cisterns', [[2000, 1200], [1920, 1200]], b => {
  // Two square cisterns, each broken open on one side and cracked low on the other, turn the room into a figure of eight.
  const { X, Y, d } = b, f = b.ch(0.5) ? 1 : -1;
  for (const s of [-1, 1]) {
    const cx = s * 440, o = s * f;             // o: side that is broken open
    b.r(cx - 180, -170, cx + 180, -100, 3, 'ruin'); b.r(cx - 180, 100, cx + 180, 170, 3, 'ruin');
    b.r(cx - o * 180, -100, cx - o * 110, 0, s < 0 ? 1 : 2, 'ruin'); b.r(cx - o * 180, 0, cx - o * 110, 100, s < 0 ? 2 : 1, 'ruin'); b.r(cx + o * 130, -s * 100, cx + o * 180, -s * 30, 1, 'ruin');
    b.cache(cx - o * 60, s * 60, 1);
    b.c(s * 200, -s * (Y - 180), 130, 48, 1, 'parapet');
    b.corner(s, 1, 200, 80, 2, 'ruin'); b.corner(s, -1, 80, 200, 3, 'ruin'); b.c(s * (X - 320), s * (Y - 170), 60, 60, 2, 'pillar');
    b.spot(cx, s * 320); b.spot(cx + o * 60, 0);
  }
  b.my(0, 85, 56, 90, 1, 'parapet'); b.c(0, 0, 80, 80, 2, 'pillar');
  if (!d.n) b.c(0, -Y + 40, 180, 80, 3, 'ruin'); if (!d.s) b.c(0, Y - 40, 180, 80, 3, 'ruin');
});
combat(2, 'The Narrows', [[1760, 1040], [1840, 1080]], b => {
  // Piers reach in from opposite walls. Weave between them, or vault their broken ends.
  const { X, Y, d } = b, f = b.ch(0.5) ? 1 : -1;
  [[-580, -1], [-320, 1], [320, -1], [580, 1]].forEach(([x, t]) => {
    t *= f; const len = Y + 70;
    b.r(x - 32, t * Y, x + 32, t * (Y - len * 0.5), 3, 'ruin'); b.r(x - 32, t * (Y - len * 0.5), x + 32, t * (Y - len * 0.78), 2, 'ruin');
    b.r(x - 32, t * (Y - len * 0.78), x + 32, t * (Y - len), 1, 'ruin');
    b.c(x, -t * (Y - 150), 90, 48, 1, 'parapet'); b.cache(x + 130, t * (Y - 50), 0.45);
  });
  if (!d.n) { b.r(-32, -Y, 32, -Y + 190, 3, 'ruin'); b.r(-32, -Y + 190, 32, -Y + 260, 1, 'ruin'); } else b.c(0, -90, 160, 50, 1, 'parapet');
  if (!d.s) b.r(-32, Y, 32, Y - 190, 2, 'ruin'); else b.c(0, 100, 64, 64, 2, 'pillar');
  b.spot(450, 0); b.spot(-450, 0); b.spot(160, 0); b.spot(-160, 0);
});
combat(2, 'Bell Court', [[1440, 960], [1520, 1040]], b => {
  // A small open court between four bell towers.
  const { X, Y, d } = b;
  b.q(310, 185, 112, 112, 3, 'tower'); b.mx(440, 0, 48, 120, 1, 'parapet'); b.corners(110, 70, 2, 'ruin');
  b.c(-60, 0, 90, 50, 1, 'ruin'); b.c(110, b.of([-60, 60]), 50, 50, 1, 'ruin');
  if (!d.n) b.c(0, -Y + 35, 280, 70, 2, 'ruin'); if (!d.s) b.c(0, Y - 35, 280, 70, 2, 'ruin');
  b.cache(X - 60, -Y + 125); b.cache(-X + 60, Y - 125);
  b.spot(0, 0); b.spot(0, 170); b.spot(0, -170);
});
combat(2, 'Flooded Archive', [[1760, 1200], [1880, 1240]], b => {
  // Shelf rows with narrow aisles. Toppled shelves are low; the reading floor in the middle is open.
  const { X, Y, d } = b, side = { '-1': 'n', 1: 's' };
  for (let r = -1; r <= 1; r++) {
    let last = -9;
    for (let k = 0; k < 8; k++) {
      const x = (k - 3.5) * 184, mid = Math.abs(x) < 300;
      if (r === 0 && mid || r && Math.abs(x) < 100 && d[side[r]]) continue;
      const m = b.ri(0, 9);
      if (m === 0 && last !== k - 1) { last = k; continue; }
      if (m < 3 && last !== k - 1 && r) { last = k; b.c(x, r * 312, 150, 46, 1, 'shelf'); continue; }
      b.c(x, r * 312, 48, 178, r ? 3 : 2, 'shelf');
    }
  }
  b.c(0, 0, 190, 60, 1, 'bench'); b.mx(230, 0, 60, 60, 2, 'pillar');
  b.cache(-X + 60, -Y + 60); b.cache(X - 60, Y - 60); b.cache(0, 80, 0.4);
  b.spot(0, 156); b.spot(0, -156); b.spot(372, 156); b.spot(-372, -156);
});
combat(2, 'Spiral Shrine', [[1760, 1280], [1840, 1280]], b => {
  // A square spiral. On foot you follow it round; vaulting cuts straight to the heart.
  const { X, Y } = b, k = 'ruin';
  b.r(-460, -330, 120, -286, 3, k); b.r(120, -330, 240, -286, 1, k); b.r(240, -330, 460, -286, 3, k);
  b.r(416, -286, 460, -60, 2, k); b.r(416, -60, 460, 60, 1, k); b.r(416, 60, 460, 330, 3, k);
  b.r(-60, 286, 416, 330, 2, k); b.r(-170, 286, -60, 330, 1, k); b.r(-280, 286, -170, 330, 3, k);
  b.r(-280, 150, -236, 286, 3, k); b.r(-280, 30, -236, 150, 1, k); b.r(-280, -110, -236, 30, 3, k);
  b.r(-236, -110, 80, -66, 2, k); b.r(80, -110, 190, -66, 3, k);
  b.c(90, 115, 96, 76, 3, 'tower'); b.cache(-170, 220, 1); b.cache(340, 215, 0.8);
  for (const s of [-1, 1]) { b.c(s * (X - 130), s * 260, 64, 64, 3, 'pillar'); b.c(s * (X - 130), -s * 260, 64, 64, 1, 'pillar'); b.corner(s, 1, 120, 90, 2, 'ruin'); b.corner(s, -1, 120, 90, 2, 'ruin'); }
  b.c(-440, 130, 60, 130, 1, 'parapet'); b.c(-440, -100, 60, 60, 2, 'pillar');
  b.spot(300, -190); b.spot(-60, 120); b.spot(260, 60); b.spot(-600, 0);
});

combat(2, 'Broken Causeway', [[1920, 1200], [2000, 1240]], b => {
  // Two raised roads cross the hall side by side. Every other slab has sunk low enough to hop.
  const { X, Y } = b, u = b.of([-1, 1]), gap = b.ri(3, 5);
  for (const s of [-1, 1]) {
    const L = [3, 1, 2, 1, 1, 2, 1, 3]; L[s < 0 ? gap : 7 - gap] = 0;
    b.stair(-420, u * -140 + s * 165, 120, 52, 120, u * 40, L, 'ruin');
    b.c(s * (X - 210), -s * u * 330, 64, 64, 3, 'pillar'); b.c(s * (X - 400), -s * u * 410, 64, 64, 1, 'pillar');
    b.cache(s * (X - 60), -s * u * (Y - 60)); b.spot(s * 260, s * u * 88); b.spot(-s * 560, 0); b.spot(s * 250, -s * u * 330);
  }
  b.cache(0, 0, 0.5); b.spot(0, 0);
});
combat(2, 'Tide Clock', [[1840, 1280], [1920, 1280]], b => {
  // A drowned clock face: twelve hour stones, two sunken hands, stopped at a different time each visit.
  const a0 = b.ri(0, 1);
  for (let i = 0; i < 12; i++) { const a = i * TAU / 12; b.c(Math.cos(a) * 560, Math.sin(a) * 396, 66, 62, i % 3 === 0 ? 3 : (i + a0) % 2 ? 1 : 2, 'pillar'); }
  const v = b.of([-1, 1]), h = b.of([-1, 1]);
  b.c(0, 0, 80, 80, 3, 'tower'); b.r(h * 40, -24, h * 190, 24, 1, 'parapet'); b.r(h * 190, -24, h * 310, 24, 1, 'parapet'); b.r(-24, v * 40, 24, v * 190, 1, 'parapet');
  b.cache(-h * 150, -v * 130); b.cache(h * 150, v * 130, 0.6); b.cache(-b.X + 60, -v * (b.Y - 60), 0.6);
  b.spot(h * 260, v * 180); b.spot(-h * 260, -v * 180); b.spot(-h * 280, v * 150); b.spot(h * 260, -v * 190);
});

special(2, 'start', 'Tidal Threshold', b => {
  for (const s of [-1, 1]) { for (const x of [225, 330, 435]) b.r(s * x - 22, -b.Y, s * x + 22, -b.Y + 60 + (435 - x) * 0.25, x < 300 ? 3 : 2, 'ruin'); b.r(s * 210, 200, s * 380, 244, 1, 'parapet'); b.corner(s, 1, 80, 110, 3, 'ruin'); }
});
special(2, 'treasure', 'Drowned Vault', b => {
  for (const s of [-1, 1]) { b.corner(s, -1, 110, 160, 3, 'ruin'); b.r(s * (b.X - 110), -b.Y + 100, s * (b.X - 170), -b.Y + 160, 1, 'parapet'); b.r(s * (b.X - 170), -b.Y + 160, s * (b.X - 220), -b.Y + 64, 2, 'ruin'); b.cache(s * (b.X - 142), -b.Y + 46, 1); b.c(s * 225, 220, 56, 56, 3, 'pillar'); b.c(s * 370, 220, 110, 44, 1, 'parapet'); }
});
special(2, 'graft', 'Brine Nursery', b => {
  for (const s of [-1, 1]) { b.c(s * 320, -225, 150, 60, 2, 'ruin'); b.c(s * 320, 225, 60, 60, 1, 'ruin'); b.c(s * 200, 225, 50, 50, 2, 'pillar'); b.corner(s, 1, 100, 100, 3, 'ruin'); }
});
special(2, 'shop', "Ferryman's Rest", b => {
  b.mx(330, -b.Y + 40, 230, 80, 3, 'ruin'); b.mx(250, 215, 130, 46, 1, 'bench'); b.mx(430, 215, 60, 60, 2, 'pillar');
});
special(2, 'malign', 'Salt Altar', b => {
  for (const s of [-1, 1]) for (const t of [-1, 1]) { b.c(s * 220, t * 215, 54, 54, 3, 'pillar'); b.c(s * 340, t * 195, 54, 54, 2, 'pillar'); b.corner(s, t, 90, 130, t < 0 ? 3 : 2, 'ruin'); }
});
special(2, 'boss', 'The Still Point', b => {
  for (const s of [-1, 1]) for (const t of [-1, 1]) { b.c(s * 480, t * 140, 54, 110, s * t < 0 ? 3 : 1, 'ruin'); b.c(s * 250, t * 300, 130, 48, s * t < 0 ? 1 : 2, 'ruin'); b.corner(s, t, 120, 80, 3, 'ruin'); }
}, [[1440, 960]]);

// ================================================================ PLACE 3 — THE COLD SHIFT
// A frozen repair hall that nobody switched off: conveyor belts, press rows, loading bays, parts racks.
combat(3, 'Assembly Line', [[2000, 1040], [2080, 1080]], b => {
  // Three belts run the length of the hall, with work stations between them.
  const { X, Y } = b, f = b.of([-1, 1]), gone = b.ri(0, 5);
  for (const s of [-1, 1]) {
    b.belt(-X + 150, s * 193, X - 150, s * 277, s * f, 0);
    for (const e of [-1, 1]) { b.r(e * X, s * 193, e * (X - 150), s * 277, e === s * f ? 3 : 2, 'machine'); b.r(e * 340, s * Y, e * 500, s * (Y - 70), 3, 'machine'); b.r(e * 500, s * Y, e * 580, s * (Y - 70), 1, 'crate'); }
    [-2.5, -1.5, -0.5, 0.5, 1.5, 2.5].forEach((k, i) => { if (i === (s < 0 ? gone : 5 - gone)) return; b.c(k * 262, s * 118, 128, 50, (i + (s > 0)) % 2 ? 1 : 2, 'machine'); });
    b.cache(s * (X - 60), s * (Y - 60)); b.press(s * 400, s * 235, s < 0 ? 0 : 0.5, 120);
  }
  b.belt(-X + 185, -38, X - 185, 38, -f, 0); b.cache(0, b.d.n ? 420 : -420, 0.5);
});
combat(3, 'Press Row', [[1920, 1080], [1840, 1080]], b => {
  // Six presses stamp one after the other down the middle. Walk with the beat, or stay behind the machines.
  const { X, Y } = b, f = b.of([-1, 1]), P = [[0.2, 3], [0.11, 0], [0.13, 1], [0.12, 0], [0.13, 2], [0.11, 0], [0.2, 3]];
  [-525, -315, -105, 105, 315, 525].forEach((x, i) => b.press(x, 0, (f > 0 ? i : 5 - i) / 6));
  for (const s of [-1, 1]) {
    b.runX(-s * 640, s * 640, s * 176, 56, P, 'machine');
    for (const e of [-1, 1]) { b.belt(e * 190, s * 300, e * (X - 170), s * 376, e * s * f, 0); b.r(e * X, s * 300, e * (X - 170), s * 376, 2, 'machine'); }
    b.cache(s * (X - 60), -s * (Y - 50)); b.cache(-s * 420, s * (Y - 50), 0.5);
  }
});
combat(3, 'Loading Bays', [[2000, 1200], [1920, 1200]], b => {
  // Six bays along one wall still unload into the hall. The crates they bring have piled up in the middle.
  const { X, Y } = b, f = b.of([-1, 1]);
  for (const s of [-1, 1]) {
    for (const [k, l] of [[230, 3], [470, 2], [710, 3]]) b.r(s * (k - 22), -Y, s * (k + 22), -Y + (l > 2 ? 170 : 130), l, 'machine');
    for (const k of [350, 590]) b.belt(s * k - 42, -Y, s * k + 42, -Y + 250, 0, 1);
    for (const [x, y] of [[250, -130], [520, -110], [390, 60], [650, 90]]) { const m = b.ri(0, 4); if (m < 4) { b.c(s * x, y, m > 1 ? 120 : 70, 62, m === 1 ? 1 : b.ri(1, 2), 'crate'); if (m === 3) b.c(s * (x - 95), y, 70, 62, 1, 'crate'); } }
    b.belt(s * 200, 290, s * (X - 190), 370, s * f, 0); b.r(s * X, 290, s * (X - 190), 370, f > 0 ? 3 : 2, 'machine');
    b.cache(s * (X - 100), -Y + 60); b.cache(s * 480, Y - 55, 0.5); b.spot(s * 130, 180); b.spot(s * 780, -150);
  }
  b.c(0, -30, 90, 62, 2, 'crate');
});
combat(3, 'Parts Warehouse', [[1760, 1200], [1880, 1240]], b => {
  // Long racks in four rows, some tipped over and low. One belt still carries orders down the middle aisle.
  const { X, Y } = b;
  for (const s of [-1, 1]) for (const [y, A] of [[172, [[80, 330], [420, 690]]], [338, [[190, 420], [510, 760]]]]) for (const [i, e] of [[0, -1], [1, 1]]) {
    const low = b.ri(0, 2);
    A.forEach(([x0, x1], j) => {
      const u = b.ri(0, 5), m = x0 + (x1 - x0) * b.of([0.4, 0.6]), y0 = s * (y - 24), y1 = s * (y + 24);
      if (j === low && u < 4) b.r(e * x0, y0, e * x1, y1, 1, 'shelf'); else if (u < 3) { b.r(e * x0, y0, e * m, y1, 3, 'shelf'); b.r(e * m, y0, e * x1, y1, 1, 'shelf'); } else b.r(e * x0, y0, e * x1, y1, 3, 'shelf');
    });
    if (y < 200) b.cache(e * (X - 70), s * (Y - 60), 0.5);
  }
  b.belt(-X + 190, -40, X - 190, 40, b.of([-1, 1]), 0); b.cache(0, 0, 0); b.spot(0, 255); b.spot(0, -255); b.spot(465, 255); b.spot(-465, -255);
});
combat(3, 'The Long Haul', [[2160, 1040], [2080, 1080]], b => {
  // One belt runs out along one wall, round the end and all the way back.
  const { X, Y } = b, f = b.of([-1, 1]), R = X - 240, w = 80, y = 282;
  b.belt(-R, -y, R - w, -y + w, f, 0); b.belt(R - w, -y, R, y - w, 0, f); b.belt(-R, y - w, R, y, -f, 0);
  if (f < 0) { b.fixed.length = 0; b.belt(-R, -y, R, -y + w, -1, 0); b.belt(R - w, -y + w, R, y, 0, -1); b.belt(-R, y - w, R - w, y, 1, 0); }
  for (const s of [-1, 1]) { b.r(-X, s * y, -R, s * (y - w), s === f ? 2 : 3, 'machine'); b.r(X, s * Y, X - 150, s * (Y - 90), 2, 'machine'); b.c(-s * 430, s * (Y - 35), 180, 70, 3, 'machine'); b.c(s * 330, -s * 40, 60, 110, 1, 'crate'); b.c(s * 520, s * 60, 110, 60, 2, 'crate'); b.cache(-X + 60, s * (Y - 60)); b.cache(s * 250, -s * (Y - 50), 0.5); }
  b.c(0, 0, 220, 110, 3, 'machine'); b.mx(145, 0, 70, 70, 1, 'machine'); b.spot(-600, 0); b.spot(0, 130); b.spot(0, -130);
});
combat(3, 'Turntable', [[1600, 1280], [1680, 1280]], b => {
  // A belt that goes nowhere: round and round one big machine. Stand on it and it carries you about.
  const { X, Y, d } = b, f = b.of([-1, 1]), a = 350, h = 262, w = 84;
  if (f > 0) { b.belt(-a, -h, a - w, -h + w, 1, 0); b.belt(a - w, -h, a, h - w, 0, 1); b.belt(-a + w, h - w, a, h, -1, 0); b.belt(-a, -h + w, -a + w, h, 0, -1); }
  else { b.belt(-a + w, -h, a, -h + w, -1, 0); b.belt(-a, -h, -a + w, h - w, 0, 1); b.belt(-a, h - w, a - w, h, 1, 0); b.belt(a - w, -h + w, a, h, 0, -1); }
  b.c(0, 0, 230, 130, 3, 'machine'); b.mx(145, 0, 60, 80, 1, 'machine');
  for (const s of [-1, 1]) { b.corner(s, s, 210, 100, 3, 'machine'); b.corner(s, s, 90, 90, 2, 'machine', 0, 100); b.corner(s, -s, 110, 170, 2, 'machine'); b.c(s * 500, s * 250, 60, 130, 1, 'crate'); b.c(-s * 300, s * 390, 130, 52, b.ri(1, 2), 'crate'); b.cache(s * (X - 170), -s * (Y - 60)); b.spot(s * 570, 0); }
  b.cache(0, 110, 0.5); if (!d.n) b.c(0, -Y + 40, 260, 80, 2, 'machine'); if (!d.s) b.c(0, Y - 40, 260, 80, 2, 'machine');
});
combat(3, 'Wash Tunnels', [[1840, 1200], [1920, 1240]], b => {
  // Four drive-through tunnels. The belts pull you in one side and out of the other.
  const { X, Y } = b, f = b.of([-1, 1]), y = 292;
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
    const g = b.of([0.35, 0.5, 0.65]), x0 = 200, x1 = 660, m = x0 + (x1 - x0) * g;
    b.belt(sx * 150, sy * (y - 40), sx * (x1 + 60), sy * (y + 40), sx * sy * f, 0);
    b.r(sx * x0, sy * (y + 112), sx * x1, sy * (y + 156), 3, 'machine');
    b.r(sx * x0, sy * (y - 112), sx * (m - 55), sy * (y - 156), 3, 'machine'); b.r(sx * (m - 55), sy * (y - 112), sx * (m + 55), sy * (y - 156), 1, 'machine'); b.r(sx * (m + 55), sy * (y - 112), sx * x1, sy * (y - 156), 2, 'machine');
    b.cache(sx * (X - 60), sy * (Y - 55), 0.5);
  }
  b.c(0, 0, 100, 70, 2, 'crate'); b.mx(330, 0, 150, 48, 1, 'crate'); b.spot(170, 0); b.spot(-170, 0); b.spot(520, 0); b.spot(-520, 0);
});
combat(3, 'Boiler Floor', [[1760, 1160], [1680, 1120]], b => {
  // Three cold boilers joined by low pipes, and a lift belt on either side.
  const { X, Y, d } = b, u = b.of([-1, 1]), f = b.of([-1, 1]);
  for (const s of [-1, 1]) {
    const y = s * u * 120; b.c(s * 310, y, 190, 150, 3, 'machine'); b.r(s * 215, y - 22, s * 80, y + 22, 1, 'machine'); b.r(s * 288, y + s * u * 75, s * 332, y + s * u * 230, 1, 'machine');
    b.belt(s * 500, -260, s * 580, 260, 0, s * f); b.corner(s, 1, 130, 90, 2, 'machine'); b.corner(s, -1, 130, 90, 3, 'machine');
    b.c(-s * 330, y, 110, 54, 1, 'crate'); b.cache(s * (X - 60), Y - 160); b.spot(-s * 170, s * u * 200); b.spot(s * 170, -s * u * 230);
  }
  b.c(0, 0, 160, 240, 3, 'machine'); b.cache(0, d.n ? 230 : -230, 0.6);
});
combat(3, 'Reject Pile', [[1920, 1240], [2000, 1240]], b => {
  // Whatever fails the test is tipped out here. Two belts keep adding to the heaps.
  const { X, Y } = b, heap = (x, y, l) => {
    const e = b.of([-1, 1]); b.c(x, y, 104, 84, l, 'machine'); b.c(x + e * 87, y + b.of([-14, 14]), 70, 56, 1, 'crate'); if (b.ch(0.7)) b.c(x - e * 82, y - 8, 60, 60, b.ri(1, 2), 'crate'); if (b.ch(0.6)) b.c(x + b.of([-15, 15]), y + 77, 60, 70, 1, 'crate');
  };
  heap(0, 0, 2);
  for (const s of [-1, 1]) {
    heap(s * 420, s * 270, 3); heap(s * 420, -s * 190, 2); b.c(s * 690, -s * 60, 60, 60, 1, 'crate'); b.c(-s * 170, s * 330, 110, 50, 1, 'crate');
    b.belt(s * X, s * 235, s * 580, s * 315, -s, 0); b.corner(s, -s, 210, 100, 3, 'machine'); b.corner(s, -s, 90, 90, 2, 'machine', 0, 100);
    b.cache(s * (X - 60), s * (Y - 60)); b.cache(-s * 230, -s * (Y - 60), 0.5); b.spot(s * 210, s * 150); b.spot(-s * 690, s * 250);
  }
});
combat(3, 'Roof Fall', [[2000, 1200], [1920, 1200]], b => {
  // The big girder came down across the hall. Two of its joints broke low enough to hop, one is gone.
  const { X, Y } = b, u = b.of([-1, 1]), L = [3, 1, 2, 3, 1, 2, 3, 1, 3], g = b.of([2, 3, 5, 6]), f = b.of([-1, 1]); L[g] = 0;
  b.stair(-440, u * -176, 110, 56, 110, u * 44, L, 'machine');
  for (const s of [-1, 1]) {
    b.belt(s * 220, -s * u * 260, s * (X - 160), -s * u * 340, f * s, 0); b.r(s * X, -s * u * 260, s * (X - 160), -s * u * 340, f > 0 ? 3 : 2, 'machine');
    b.c(-s * 560, -s * u * 330, 150, 80, 2, 'machine'); b.c(-s * 660, s * u * 150, 60, 60, 1, 'crate'); b.c(s * 330, s * u * 380, 130, 60, b.ri(1, 2), 'crate'); b.c(s * 420, -s * u * 90, 110, 54, 1, 'crate');
    b.cache(s * (X - 60), s * u * (Y - 60)); b.spot(s * 200, -s * u * 110); b.spot(-s * 600, 0); b.spot(s * 620, s * u * 330);
  }
});

special(3, 'start', 'Clocking In', b => {
  for (const s of [-1, 1]) { b.r(s * 240, -b.Y, s * 400, -b.Y + 66, 3, 'machine'); b.r(s * 400, -b.Y, s * 470, -b.Y + 66, 2, 'machine'); b.c(s * 310, 218, 150, 46, 1, 'crate'); b.corner(s, 1, 90, 100, 2, 'machine'); }
});
special(3, 'treasure', 'Spare Parts Cage', b => {
  for (const s of [-1, 1]) { b.corner(s, -1, 100, 150, 3, 'machine'); b.r(s * (b.X - 100), -b.Y + 106, s * (b.X - 250), -b.Y + 150, 1, 'shelf'); b.cache(s * (b.X - 170), -b.Y + 44, 1); b.c(s * 330, 226, 210, 48, 2, 'shelf'); }
});
special(3, 'graft', 'Tuning Bench', b => {
  for (const s of [-1, 1]) { b.corner(s, -1, 100, 90, 3, 'machine'); b.c(s * 300, -222, 120, 50, 1, 'machine'); b.c(s * 250, 228, 70, 60, 2, 'machine'); b.c(s * 330, 228, 90, 60, 1, 'machine'); b.corner(s, 1, 70, 130, 2, 'machine'); }
});
special(3, 'shop', 'Canteen Hatch', b => {
  b.mx(290, -b.Y + 38, 180, 76, 3, 'machine'); b.mx(290, 206, 150, 46, 1, 'crate'); b.corners(80, 80, 2, 'crate', 0, 0);
});
special(3, 'malign', 'Quarantine Rack', b => {
  for (const s of [-1, 1]) for (const t of [-1, 1]) { b.r(s * 210, t * 186, s * 330, t * 234, t < 0 ? 3 : 2, 'shelf'); b.r(s * 330, t * 186, s * 400, t * 234, 1, 'shelf'); }
});
special(3, 'boss', 'The Shop Floor', b => {
  b.corners(170, 84, 3, 'machine'); b.q(470, 170, 64, 64, 3, 'machine'); b.q(265, 326, 130, 46, 1, 'crate');
}, [[1440, 960]]);

// ================================================================ hazards: placement
const doorsOf = (W, H, d) => [d.n && [W / 2, T], d.s && [W / 2, H - T], d.w && [T, H / 2], d.e && [W - T, H / 2]].filter(Boolean);
const HAZARD_POOL = [['sporepod', 'conduit'], ['prism', 'glassplate'], ['maelstrom', 'bell'], ['belt', 'press']];
function placeHazards(type, r, spots, rng) {
  const { w: W, h: H, obstacles: ob } = r, doors = doorsOf(W, H, r.doors), out = [];
  const doorDist = (x, y) => Math.min(9999, ...doors.map(([a, z]) => Math.hypot(a - x, z - y)));
  const clear = (x, y, pad) => x > T + pad && x < W - T - pad && y > T + pad && y < H - T - pad &&
    !ob.some(o => Math.hypot(Math.max(o.x - x, 0, x - o.x - o.w), Math.max(o.y - y, 0, y - o.y - o.h)) < pad);
  // share of the disc around a point that is not behind a wall or block
  const open = (x, y, m) => { let s = 0; for (let i = 0; i < 16; i++) s += ray(x, y, i * TAU / 16, m, W, H, ob); return s / 16 / m; };
  const inside = (p, r2) => p.x > T + r2 && p.x < W - T - r2 && p.y > T + r2 && p.y < H - T - r2;
  const tries = spots.slice(); for (let i = tries.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [tries[i], tries[j]] = [tries[j], tries[i]]; }
  for (let i = 0; i < 160; i++) tries.push({ x: Math.round(T + 60 + rng() * (W - 2 * T - 120)), y: Math.round(T + 60 + rng() * (H - 2 * T - 120)) });
  const put = (max, apart, ok) => { for (const p of tries) { if (out.length >= max) break; if (out.some(h => Math.hypot(h.x - p.x, h.y - p.y) < apart)) continue; const h = ok(p); if (h) out.push(Object.assign({ type, x: p.x, y: p.y, seed: rng() }, h)); } };
  const big = W * H > 1.9e6 ? 1 : 0;
  if (type === 'sporepod') put(5 + big * 2, 230, p => clear(p.x, p.y, 40) && inside(p, 90) && doorDist(p.x, p.y) > HAZ_CLEAR + 96 && { r: 96 });
  if (type === 'maelstrom') put(2 + big, 420, p => clear(p.x, p.y, 72) && inside(p, 150) && doorDist(p.x, p.y) > HAZ_CLEAR + 170 && { r: 170 });
  if (type === 'bell') put(2, 420, p => { const m = Math.min(270, doorDist(p.x, p.y) - HAZ_CLEAR); return clear(p.x, p.y, 48) && m >= 180 && open(p.x, p.y, m) > 0.62 && { r: Math.floor(m) }; });
  if (type === 'prism') put(1 + big, 620, p => { const m = Math.min(430, doorDist(p.x, p.y) - HAZ_CLEAR); return clear(p.x, p.y, 58) && m >= 230 && open(p.x, p.y, m) > 0.62 && { r: Math.floor(m) }; });
  if (type === 'glassplate') put(2, 460, p => {
    const S = 80;
    for (const [c, n] of [[4, 3], [3, 3], [5, 2], [2, 4], [3, 2]]) {
      const x = p.x - c * S / 2, y = p.y - n * S / 2, w = c * S, h = n * S;
      if (x < T + 8 || y < T + 8 || x + w > W - T - 8 || y + h > H - T - 8) continue;
      if (ob.some(o => o.x < x + w + 8 && o.x + o.w > x - 8 && o.y - (o.level - 1) * BH < y + h + 8 && o.y + o.h > y - 8)) continue;
      if (doors.some(([a, z]) => Math.hypot(Math.max(x - a, 0, a - x - w), Math.max(y - z, 0, z - y - h)) < HAZ_CLEAR)) continue;
      return { cols: c, rows: n, size: S };
    }
    return null;
  });
  if (type === 'press' || type === 'belt') {
    // machinery stands square on the floor: clear of blocks (and of the raised picture of a tall one below it), doors and other machinery
    const fit = (x, y, w, h) => x > T + 8 && y > T + 8 && x + w < W - T - 8 && y + h < H - T - 8 && !ob.some(o => o.x < x + w + 8 && o.x + o.w > x - 8 && o.y - o.level * BH < y + h + 8 && o.y + o.h > y - 8) &&
      !doors.some(([a, z]) => Math.hypot(Math.max(x - a, 0, a - x - w), Math.max(y - z, 0, z - y - h)) < HAZ_CLEAR + 4) && !r.hazards.some(f => { const fw = f.w || f.size, fh = f.h || f.size; return f.x - fw / 2 < x + w + 30 && f.x + fw / 2 > x - 30 && f.y - fh / 2 < y + h + 30 && f.y + fh / 2 > y - 30; });
    if (type === 'press') { put(3 + big, 250, p => fit(p.x - 65, p.y - 65, 130, 130) && { cols: 1, rows: 1, size: 130 }); out.forEach((h, i) => { h.beat = i / out.length; }); }
    else put(2, 300, p => { for (const [w, h] of [[420, 80], [300, 80], [80, 300]]) if (fit(p.x - w / 2, p.y - h / 2, w, h)) { const s = rng() < 0.5 ? 1 : -1; return { w, h, dx: w > h ? s : 0, dy: w > h ? 0 : s }; } return null; });
  }
  if (type === 'conduit') {
    // strung across openings between two blocks that face each other
    const L = [];
    for (const a of ob) for (const c of ob) {
      const gap = c.x - a.x - a.w, y0 = Math.max(a.y, c.y), y1 = Math.min(a.y + a.h, c.y + c.h);
      if (gap < 90 || gap > 280 || y1 - y0 < 30) continue;
      const y = Math.round(y0 + (y1 - y0) * (0.35 + rng() * 0.3)), x = a.x + a.w, x2 = c.x;
      if (ob.some(o => o !== a && o !== c && o.x < x2 && o.x + o.w > x && o.y - (o.level - 1) * BH < y + 16 && o.y + o.h > y - 16)) continue;
      if (doors.some(([dx, dy]) => Math.hypot(Math.max(x - dx, 0, dx - x2), dy - y) < HAZ_CLEAR + 14)) continue;
      L.push({ type, x, y, x2, y2: y, seed: rng() });
    }
    while (L.length && out.length < 4) { const h = L.splice(Math.floor(rng() * L.length), 1)[0]; if (!out.some(o => Math.hypot(o.x - h.x, o.y - h.y) < 230)) out.push(h); }
  }
  return out;
}

// Machinery drawn into a layout. A belt that would run too close to a door is cut short on that side.
function machinery(fixed, r) {
  const doors = doorsOf(r.w, r.h, r.doors), out = [], far = (f, a, z) => Math.hypot(Math.max(Math.abs(f.x - a) - (f.w || f.size) / 2, 0), Math.max(Math.abs(f.y - z) - (f.h || f.size) / 2, 0));
  for (const f of fixed) {
    if (f.type === 'belt') for (const [a, z] of doors) for (let i = 0; i < 80 && far(f, a, z) < HAZ_CLEAR + 2; i++) { const k = f.w > f.h; if (k) { f.w -= 10; f.x += f.x > a ? 5 : -5; } else { f.h -= 10; f.y += f.y > z ? 5 : -5; } if (Math.max(f.w, f.h) < 150) break; }
    if (f.type === 'belt' && Math.max(f.w, f.h) < 150 || doors.some(([a, z]) => far(f, a, z) < HAZ_CLEAR)) continue;
    out.push(f);
  }
  return out;
}

// ================================================================ pick
const decks = new WeakMap();   // one shuffled deck per floor (per rng), so layouts do not repeat until all are used
function nextLayout(floor, room, rng) {
  let deck = decks.get(rng); if (!deck || deck.floor !== floor) decks.set(rng, deck = { floor, cards: [] });
  if (!deck.cards.length) { deck.cards = COMBAT[floor].slice(); for (let i = deck.cards.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [deck.cards[i], deck.cards[j]] = [deck.cards[j], deck.cards[i]]; } }
  // the rooms next to the start stay compact
  let i = (room.dist || 0) <= 1 ? deck.cards.findIndex(c => c.sizes[0][0] * c.sizes[0][1] <= 2.06e6) : 0;
  return deck.cards.splice(Math.max(0, i), 1)[0];
}
// A low box promises a way across. One that no dash could ever cross (tall blocks or a wall on every far side) is
// raised to solid cover, so the picture never lies.
function honest(ob, W, H) {
  const inOb = (x, y, q) => x < T + q || y < T + q || x > W - T - q || y > H - T - q || ob.some(o => x > o.x - q && x < o.x + o.w + q && y > o.y - q && y < o.y + o.h + q);
  for (const o of ob) {
    if (o.level !== 1) continue;
    const can = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => {
      const n = dx ? o.h : o.w, t = (dx ? o.w : o.h) + 22; if (t > 256) return false;
      for (let k = 10; k <= n - 10; k += 10) {
        const x = dx ? (dx > 0 ? o.x - 13 : o.x + o.w + 13) : o.x + k, y = dy ? (dy > 0 ? o.y - 13 : o.y + o.h + 13) : o.y + k;
        if (!inOb(x, y, 10) && !inOb(x + dx * (t + 5), y + dy * (t + 5), 10)) return true;
      }
      return false;
    });
    if (!can) o.level = 2;
  }
}
function make(L, room, floor, rng, opts = {}) {
  const [w, h] = opts.size || L.sizes[Math.floor(rng() * L.sizes.length)], D = room.doors || {};
  const fx = opts.fx != null ? opts.fx : rng() < 0.5, fy = opts.fy != null ? opts.fy : rng() < 0.5;
  // the layout is built unmirrored, so it must see the doors the other way round
  const d = { n: !!(fy ? D.s : D.n), s: !!(fy ? D.n : D.s), w: !!(fx ? D.e : D.w), e: !!(fx ? D.w : D.e) };
  const b = builder(w, h, d, rng); L.build(b); shell(b, room.type, ['hull', 'rock', 'ruin', 'machine'][floor]);
  const px = p => { if (fx) p.x = w - p.x; if (fy) p.y = h - p.y; p.x = Math.round(p.x); p.y = Math.round(p.y); return p; };
  for (const o of b.ob) { if (fx) o.x = w - o.x - o.w; if (fy) o.y = h - o.y - o.h; o.seed = Math.floor(rng() * 1e9); }
  if (room.type === 'combat') honest(b.ob, w, h);
  const r = { name: L.name, w, h, obstacles: b.ob, hazards: [], caches: b.caches.map(px), doors: D };
  for (const f of b.fixed) { px(f); if (f.type === 'belt') { if (fx) f.dx = -f.dx; if (fy) f.dy = -f.dy; f.dx += 0; f.dy += 0; } }
  if (room.type === 'combat' && floor === 3) {
    // the machines never stop: belts belong to the rooms here, and presses join in about half of them
    r.hazards = machinery(b.fixed, r); const want = opts.hazard || (rng() < 0.5 ? 'press' : null);
    if (want && !r.hazards.some(h => h.type === want)) r.hazards.push(...placeHazards(want, r, b.spots.map(px), rng));
  } else if (room.type === 'combat') {
    const roll = rng(), type = opts.hazard || HAZARD_POOL[floor][rng() < 0.5 ? 0 : 1], early = floor === 0 && (room.dist || 0) <= 1;
    if (opts.hazard || !early && roll < 0.38) {
      const spots = b.spots.map(px); r.hazards = placeHazards(type, r, spots, rng);
      if (r.hazards.length < (type === 'conduit' ? 2 : 1) && !opts.hazard) r.hazards = placeHazards(HAZARD_POOL[floor].find(t => t !== type), r, spots, rng);
    }
  }
  dressRoom(r, room, floor, rng, opts.moment);
  delete r.doors; return r;
}
function pick(room, floor, rng) {
  floor = Math.max(0, Math.min(COMBAT.length - 1, floor | 0));
  const fight = room.type === 'combat', L = fight ? nextLayout(floor, room, rng) : SPECIAL[floor][room.type] || SPECIAL[floor].start;
  // boss rooms and the special rooms are composed for one way up
  if (!fight) return make(L, room, floor, rng, { fy: false });
  // each moment comes once a floor: about every other fight room has one, dead ends always do while there are any left
  const deck = decks.get(rng), left = deck.moments = deck.moments || MOMENTS.slice().sort(() => rng() - 0.5), end = Object.values(room.doors || {}).filter(Boolean).length === 1;
  const kind = left.length && !(floor === 0 && (room.dist || 0) <= 1 && left[0] === 'safe') && (end || rng() < 0.5) ? left[0] : null, r = make(L, room, floor, rng, { moment: kind }), c = r.hazards[r.hazards.length - 1];
  if (c.m) left.shift(); else if (kind) left.push(left.shift());         // no room for it here: another one gets its turn next
  return r;
}

// ================================================================ finding the way
// Monsters steer in a straight line. When a block is in the way that leaves them pushing into a corner for ever, out of
// reach, and the room never ends. G.rooms.way(e, x, y) says where to walk instead of (x, y), or null when nothing is in
// the way. It follows a map of walking distances to the player, on a 20 px grid, redrawn a few times a second.
const CELL = 20, BODY = 15, floors = new WeakMap(), fields = new WeakMap(), routes = new WeakMap();
function floorOf(room) {                      // which cells a body can stand on; blocks never move, so once per room
  let f = floors.get(room); if (f && f.n === room.obstacles.length) return f;
  const W = Math.ceil(room.w / CELL), H = Math.ceil(room.h / CELL), g = new Uint8Array(W * H), q = CELL / 2;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const X = x * CELL + q, Y = y * CELL + q; if (X < T + BODY || Y < T + BODY || X > room.w - T - BODY || Y > room.h - T - BODY) g[y * W + x] = 1; }
  for (const o of room.obstacles) for (let y = Math.max(0, Math.floor((o.y - BODY) / CELL)); y < H && y * CELL <= o.y + o.h + BODY; y++) for (let x = Math.max(0, Math.floor((o.x - BODY) / CELL)); x < W && x * CELL <= o.x + o.w + BODY; x++) if (boxDist(x * CELL + q, y * CELL + q, o) < BODY) g[y * W + x] = 1;
  floors.set(room, f = { W, H, g, n: room.obstacles.length }); return f;
}
function cellNear(f, x, y, ok) {              // the closest cell that will do, for bodies pressed against a wall
  const cx = Math.floor(x / CELL), cy = Math.floor(y / CELL); let best = -1, bd = 1e9;
  for (let r = 0; r < 4 && best < 0; r++) for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) { const X = cx + i, Y = cy + j; if (Math.max(Math.abs(i), Math.abs(j)) !== r || X < 0 || Y < 0 || X >= f.W || Y >= f.H || !ok(Y * f.W + X)) continue; const d = Math.hypot(X * CELL + 10 - x, Y * CELL + 10 - y); if (d < bd) { bd = d; best = Y * f.W + X; } }
  return best;
}
function fieldTo(room, p) {                   // walking distance to this player from everywhere
  const f = floorOf(room), now = G.run ? G.run.time : 0, home = cellNear(f, p.x, p.y, c => !f.g[c]); let m = fields.get(p);
  if (m && m.f === f && (m.home === home || now - m.at < 0.25) && now >= m.at) return m;
  if (!m || m.f !== f) fields.set(p, m = { f, d: new Int32Array(f.W * f.H), q: new Int32Array(f.W * f.H) }); m.at = now; m.home = home; m.d.fill(-1); if (home < 0) return m;
  const { W, g } = f, { d, q } = m; let a = 0, z = 0; q[z++] = home; d[home] = 0;
  while (a < z) { const c = q[a++], n = d[c] + 1; for (const k of [c - 1, c + 1, c - W, c + W]) if (d[k] < 0 && !g[k]) { d[k] = n; q[z++] = k; } }        // the outer cells are all wall, so k stays inside
  return m;
}
function walkable(room, x0, y0, x1, y1, r) {   // a body of radius r goes straight from here to there
  const dx = x1 - x0, dy = y1 - y0;
  for (const o of room.obstacles) { let t0 = 0, t1 = 1; for (const [p, d, lo, hi] of [[x0, dx, o.x - r, o.x + o.w + r], [y0, dy, o.y - r, o.y + o.h + r]]) { if (Math.abs(d) < 1e-6) { if (p <= lo || p >= hi) { t0 = 2; break; } continue; } const u = (lo - p) / d, v = (hi - p) / d; t0 = Math.max(t0, Math.min(u, v)); t1 = Math.min(t1, Math.max(u, v)); } if (t0 < t1 && t1 > 0) return false; }
  return true;
}
function way(e, x, y) {
  const room = G.room; if (!room || !room.obstacles || !room.obstacles.length || e.isBoss) return null;
  let w = routes.get(e); const now = G.run ? G.run.time : 0;
  if (w && w.room === room && now >= w.at && now - w.at < 0.15 && (!w.to || Math.hypot(w.to.x - e.x, w.to.y - e.y) > 12)) return w.to;
  if (!w) routes.set(e, w = {}); w.at = now; w.room = room; w.to = null;
  const p = G.target(e), r = Math.min(e.r, BODY) - 2; if (walkable(room, e.x, e.y, p.x, p.y, Math.hypot(p.x - e.x, p.y - e.y) < 200 ? 3 : r)) return w.to = now < (w.go || 0) && now >= w.go - 1.2 ? { x: p.x, y: p.y } : null;       // it can already get at you; just round a corner it comes on for a moment, or it would dither there
  const m = fieldTo(room, p), f = m.f, d = m.d; let c = cellNear(f, e.x, e.y, k => d[k] >= 0 && walkable(room, e.x, e.y, (k % f.W) * CELL + 10, Math.floor(k / f.W) * CELL + 10, 4)); if (c < 0) return null; w.go = now + 1.2;
  const at = k => ({ x: (k % f.W) * CELL + 10, y: Math.floor(k / f.W) * CELL + 10 }); let to = at(c);
  for (let i = 0; i < 16 && d[c] > 0; i++) {   // follow the map downhill, as far as it can walk in one straight line
    let n = c; for (const k of [c - 1, c + 1, c - f.W, c + f.W, c - f.W - 1, c - f.W + 1, c + f.W - 1, c + f.W + 1]) if (d[k] >= 0 && d[k] < d[n]) n = k;
    if (n === c) break; let q = at(n);
    if (!walkable(room, e.x, e.y, q.x, q.y, r)) { if (i) break; for (const k of [c - 1, c + 1, c - f.W, c + f.W]) if (d[k] >= 0 && d[k] < d[c]) q = at(k); return w.to = q; }      // round a corner: one square step at a time
    c = n; to = q;
  }
  return w.to = to;
}

// ================================================================ hazards: behaviour
// Every hazard runs rest → warn (≥ 0.8 s, warm outline of exactly the area that will hurt) → live.
const tough = () => { const f = G.run ? G.run.floor : 0; return G.tier ? G.tier(f) : f; };       // how hard this place is; its number says nothing about that
const HOT = '#ff8a3d', HOT2 = '#ffd9a0', RED = '#ff4a4a';
const diff = () => (G.run && G.run.diff) || { dmg: 1, hp: 1 };
const safeNow = p => p.downed || p.dashT > 0 || p.vault;
function strike(h, test, pd, ed) {
  for (const p of G.players) if (!safeNow(p) && test(p.x, p.y, p.r * 0.5)) G.hurtPlayer(p, pd * diff().dmg);
  for (const e of G.enemies.slice()) { if (e.dead || e.spawnT > 0 || h.hit.has(e) || !test(e.x, e.y, e.r * 0.6)) continue; h.hit.add(e); G.damageEnemy(e, ed * diff().hp, null); }
}
// sound and shake only when somebody is near enough to care
const heard = h => G.players.some(p => Math.hypot(p.x - h.x, p.y - h.y) < 620);
function thump(h, name, arg) { if (heard(h)) G.sfx(name, arg); }
function quake(h, n) { if (heard(h)) G.shake(n); }
function go(h, s) { h.s = s; h.t = 0; if (s === 'live') h.hit = new Set(); thump(h, 'hz_' + h.type + (s === 'live' ? '' : '_' + s)); }   // hz_bell_warn, hz_bell, hz_maelstrom_pull ...
function begin(h, rest) { h.s = 'rest'; h.t = 0; h.rest = rest; h.hit = new Set(); }
// how far a ray gets before a block or wall stops it
function ray(x, y, a, max, W = G.W, H = G.H, blocks = (G.room && G.room.obstacles) || []) {
  const dx = Math.cos(a), dy = Math.sin(a); let best = max;
  if (Math.abs(dx) > 1e-6) best = Math.min(best, ((dx > 0 ? W - T : T) - x) / dx);
  if (Math.abs(dy) > 1e-6) best = Math.min(best, ((dy > 0 ? H - T : T) - y) / dy);
  for (const o of blocks) {
    let t0 = 0, t1 = best;
    for (const [c, d, lo, hi] of [[x, dx, o.x, o.x + o.w], [y, dy, o.y, o.y + o.h]]) {
      if (Math.abs(d) < 1e-6) { if (c < lo || c > hi) t1 = -1; continue; }
      const p = (lo - c) / d, q = (hi - c) / d; t0 = Math.max(t0, Math.min(p, q)); t1 = Math.min(t1, Math.max(p, q));
    }
    if (t0 < t1 && t0 < best) best = t0;
  }
  return best;
}
const sees = (h, x, y) => { const D = Math.hypot(x - h.x, y - h.y); return D < 4 || ray(h.x, h.y, Math.atan2(y - h.y, x - h.x), D) >= D - 12; };
const phase = h => (G.room && G.room.cleared) || !h.s ? 'off' : h.s;
const A = (c, a) => G.hexA(c, Math.max(0, Math.min(1, a)));
function glow(ctx, x, y, r, c, a) { const g = ctx.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, A(c, a)); g.addColorStop(1, A(c, 0)); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill(); }
function circle(ctx, x, y, r) { ctx.beginPath(); ctx.arc(x, y, Math.max(0, r), 0, TAU); }
// shared danger outline: fills up as the strike gets closer
function warnDisc(ctx, x, y, r, k, t) {
  ctx.fillStyle = A(HOT, 0.07 + 0.08 * k); circle(ctx, x, y, r); ctx.fill();
  ctx.fillStyle = A(HOT, 0.16); circle(ctx, x, y, r * k); ctx.fill();
  ctx.strokeStyle = A(k > 0.75 ? HOT2 : HOT, 0.65 + 0.3 * Math.sin(t * (10 + 20 * k))); ctx.lineWidth = 2.5; circle(ctx, x, y, r); ctx.stroke();
}
const HZ = {};

// Spore pod: sleeps until something living comes near, then swells and bursts.
HZ.sporepod = {
  name: 'Spore Pod', WARN: 1.1,
  init(h) { h.r = h.r || 96; begin(h, 1.2); },
  update(h, dt) {
    if (!h.s) this.init(h); h.t += dt;
    if (h.s === 'rest') {
      if (h.t < h.rest) return;
      const near = o => Math.hypot(o.x - h.x, o.y - h.y) < h.r * 0.8;
      if (G.players.some(p => !p.downed && near(p)) || G.enemies.some(e => !e.dead && !(e.spawnT > 0) && !e.isBoss && near(e))) go(h, 'warn');
    } else if (h.s === 'warn') {
      if (h.t >= this.WARN) { go(h, 'live'); quake(h, 4); G.particles(h.x, h.y, 26, '#ffc86b', 320, 0.7, 4); }
    } else {
      strike(h, (x, y, r) => Math.hypot(x - h.x, y - h.y) < h.r + r && sees(h, x, y), 15, 30);
      if (h.t >= 0.18) begin(h, 5);
    }
  },
  draw(ctx, h, t) {
    const s = phase(h), k = s === 'warn' ? h.t / this.WARN : 0, sd = (h.seed || 0) * 10;
    if (s === 'warn') warnDisc(ctx, h.x, h.y, h.r, k, t);
    if (s === 'live') { glow(ctx, h.x, h.y, h.r * 1.15, HOT2, 0.8); }
    const grow = s === 'rest' ? Math.min(1, h.t / h.rest) : s === 'live' ? 0.25 : 1;
    const R = (15 + Math.sin(t * 2 + sd) * 1.2) * (0.35 + 0.65 * grow) * (1 + k * 0.75 + (k > 0.6 ? Math.sin(t * 40) * 0.06 : 0));
    ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.beginPath(); ctx.ellipse(h.x, h.y + R * 0.7, R * 1.5, R * 0.7, 0, 0, TAU); ctx.fill();
    ctx.strokeStyle = '#1f6b47'; ctx.lineWidth = 4; ctx.lineCap = 'round';
    for (let i = 0; i < 6; i++) { const a = sd + i * TAU / 6; ctx.beginPath(); ctx.moveTo(h.x, h.y + 5); ctx.quadraticCurveTo(h.x + Math.cos(a) * 20, h.y + 5 + Math.sin(a) * 12, h.x + Math.cos(a + 0.35) * 31, h.y + 6 + Math.sin(a + 0.35) * 20); ctx.stroke(); }
    const g = ctx.createRadialGradient(h.x - R * 0.3, h.y - R * 0.7, 1, h.x, h.y - R * 0.3, R * 1.25);
    g.addColorStop(0, k > 0 ? '#fff2cf' : '#d8ffb0'); g.addColorStop(0.45, k > 0 ? HOT : '#5fbf62'); g.addColorStop(1, k > 0 ? '#8a2f14' : '#123d2a');
    ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(h.x, h.y - R * 0.3, R, R * 1.12, 0, 0, TAU); ctx.fill();
    ctx.strokeStyle = A(k > 0 ? HOT2 : '#b8ffa0', 0.7); ctx.lineWidth = 1.4;
    for (const o of [-0.5, 0, 0.5]) { ctx.beginPath(); ctx.ellipse(h.x + o * R * 0.5, h.y - R * 0.3, R * (0.3 + Math.abs(o) * 0.5), R * 1.05, 0, o < 0 ? Math.PI / 2 : -Math.PI / 2, o < 0 ? Math.PI * 1.5 : Math.PI / 2); ctx.stroke(); }
  },
};

// Severed conduit: a live arc jumps across an opening between two hull blocks.
HZ.conduit = {
  name: 'Severed Conduit', WARN: 1.0, LIVE: 1.1,
  init(h) { begin(h, 1.5 + (h.seed || 0) * 2); },
  update(h, dt) {
    if (!h.s) this.init(h); h.t += dt;
    if (h.s === 'rest') { if (h.t >= h.rest) go(h, 'warn'); }
    else if (h.s === 'warn') { if (h.t >= this.WARN) { go(h, 'live'); } }
    else {
      strike(h, (x, y, r) => { const u = Math.max(h.x, Math.min(h.x2, x)); return Math.hypot(x - u, y - h.y) < 9 + r; }, 13, 26);
      if (h.t >= this.LIVE) begin(h, 2.6);
    }
  },
  draw(ctx, h, t) {
    const s = phase(h), k = s === 'warn' ? h.t / this.WARN : 0, y = h.y;
    for (const [x, m] of [[h.x, 1], [h.x2, -1]]) {
      ctx.fillStyle = '#0b1a15'; ctx.fillRect(x + (m < 0 ? -13 : 0), y - 10, 13, 20); ctx.fillStyle = '#2c6a52'; ctx.fillRect(x + (m < 0 ? -13 : 0), y - 10, 13, 5);
      glow(ctx, x + m * 13, y, 8 + k * 12, s === 'off' ? '#2c6a52' : HOT, s === 'live' ? 1 : 0.35 + k * 0.6); ctx.fillStyle = s === 'off' ? '#2c6a52' : HOT2; circle(ctx, x + m * 13, y, 3.5); ctx.fill();
    }
    const a = h.x + 13, z = h.x2 - 13;
    if (s === 'off') return;
    if (s === 'rest') { ctx.strokeStyle = A(HOT, 0.16); ctx.lineWidth = 1.5; ctx.setLineDash([3, 10]); ctx.beginPath(); ctx.moveTo(a, y); ctx.lineTo(z, y); ctx.stroke(); ctx.setLineDash([]); return; }
    const bolt = (amp, w, c) => { ctx.strokeStyle = c; ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(a, y); const n = Math.max(4, Math.round((z - a) / 18)); for (let i = 1; i < n; i++) ctx.lineTo(a + (z - a) * i / n, y + (Math.random() - 0.5) * amp); ctx.lineTo(z, y); ctx.stroke(); };
    ctx.lineJoin = 'round';
    if (s === 'warn') {
      ctx.fillStyle = A(HOT, 0.08 + 0.12 * k); ctx.fillRect(a, y - 12, z - a, 24);
      ctx.strokeStyle = A(HOT, 0.5 + 0.4 * Math.sin(t * (10 + 20 * k))); ctx.lineWidth = 2; ctx.strokeRect(a, y - 12, z - a, 24);
      const m = (z - a) / 2 * k; ctx.strokeStyle = HOT2; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.moveTo(a, y); ctx.lineTo(a + m, y); ctx.moveTo(z, y); ctx.lineTo(z - m, y); ctx.stroke();
    } else { ctx.globalCompositeOperation = 'lighter'; ctx.fillStyle = A(HOT, 0.25); ctx.fillRect(a, y - 14, z - a, 28); bolt(22, 9, A(HOT, 0.45)); bolt(16, 3.5, HOT2); bolt(10, 1.5, '#ffffff'); }
  },
};

// Prism: a floor lens that sweeps a beam through a marked wedge. Blocks stop the beam.
HZ.prism = {
  name: 'Burning Prism', WARN: 1.1, LIVE: 3.0, SWEEP: 1.8, RIM: 24,   // the beam starts at the rim: on the lens itself you stand under it, never spun by it; the tip moves at 258 px/s: slower than a run
  init(h) { h.r = h.r || 400; h.a = (h.seed || 0) * TAU; h.dir = (h.seed || 0) * 7 % 1 < 0.5 ? 1 : -1; begin(h, 1.6); this.wedge(h); },
  wedge(h) { h.w = []; for (let i = 0; i <= 36; i++) h.w.push(ray(h.x, h.y, h.a + h.dir * this.SWEEP * i / 36, h.r)); },
  ang(h) { return h.a + (h.s === 'live' ? h.dir * this.SWEEP * Math.min(1, h.t / this.LIVE) : 0); },
  update(h, dt) {
    if (!h.s) this.init(h); h.t += dt;
    if (h.s === 'rest') { if (h.t >= h.rest) { this.wedge(h); go(h, 'warn'); } }
    else if (h.s === 'warn') { if (h.t >= this.WARN) { go(h, 'live'); } }
    else {
      const a = this.ang(h), L = ray(h.x, h.y, a, h.r), c = Math.cos(a), s = Math.sin(a);
      strike(h, (x, y, r) => { const u = (x - h.x) * c + (y - h.y) * s, v = Math.abs((y - h.y) * c - (x - h.x) * s); return u > this.RIM && u < L + r && v < 8 + r; }, 14, 34);
      if (h.t >= this.LIVE) { h.a += h.dir * this.SWEEP + h.dir * 0.5; begin(h, 2.4); }
    }
  },
  draw(ctx, h, t) {
    const s = phase(h), k = s === 'warn' ? h.t / this.WARN : 0;
    if ((s === 'warn' || s === 'live') && h.w) {
      ctx.fillStyle = A(HOT, s === 'warn' ? 0.05 + 0.08 * k : 0.09); ctx.strokeStyle = A(HOT, 0.35); ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(h.x, h.y); h.w.forEach((L, i) => { const a = h.a + h.dir * this.SWEEP * i / 36; ctx.lineTo(h.x + Math.cos(a) * L, h.y + Math.sin(a) * L); }); ctx.closePath(); ctx.fill(); ctx.stroke();
      // chevrons show which way it will turn
      ctx.strokeStyle = A(HOT2, 0.55); ctx.lineWidth = 2.5; ctx.lineCap = 'round';
      for (let i = 0; i < 4; i++) { const a = h.a + h.dir * this.SWEEP * ((i + 0.5 + (t * 0.7) % 1) / 5), q = 74, e = 0.1 * h.dir; ctx.beginPath(); ctx.moveTo(h.x + Math.cos(a - e) * (q - 9), h.y + Math.sin(a - e) * (q - 9)); ctx.lineTo(h.x + Math.cos(a) * q, h.y + Math.sin(a) * q); ctx.lineTo(h.x + Math.cos(a - e) * (q + 9), h.y + Math.sin(a - e) * (q + 9)); ctx.stroke(); }
      const a = this.ang(h), L = ray(h.x, h.y, a, h.r), ex = h.x + Math.cos(a) * L, ey = h.y + Math.sin(a) * L;
      const line = (w, c) => { ctx.strokeStyle = c; ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(h.x + Math.cos(a) * this.RIM, h.y + Math.sin(a) * this.RIM); ctx.lineTo(ex, ey); ctx.stroke(); };
      ctx.globalCompositeOperation = 'lighter';
      if (s === 'warn') line(1.5 + k * 1.5, A(HOT2, 0.4 + 0.5 * k)); else { line(30, A(HOT, 0.2)); line(15, A(HOT, 0.6)); line(6, '#fff6df'); glow(ctx, ex, ey, 34, HOT2, 0.8); }
      ctx.globalCompositeOperation = 'source-over';
    }
    // the lens
    const on = s === 'warn' || s === 'live', spin = s === 'off' ? 0 : t * (on ? 1.6 : 0.4);
    ctx.fillStyle = 'rgba(0,0,0,0.4)'; circle(ctx, h.x, h.y + 3, 23); ctx.fill();
    ctx.strokeStyle = '#6b4a1c'; ctx.lineWidth = 5; circle(ctx, h.x, h.y, 21); ctx.stroke(); ctx.strokeStyle = A(on ? HOT2 : '#ffbf4d', 0.8); ctx.lineWidth = 1.5; circle(ctx, h.x, h.y, 21); ctx.stroke();
    for (let i = 0; i < 3; i++) { const a = spin + i * TAU / 3, c = a + TAU / 3; ctx.fillStyle = [A('#fff0c8', on ? 0.95 : 0.55), A('#ffc35a', on ? 0.9 : 0.45), A('#b86a20', 0.8)][i]; ctx.beginPath(); ctx.moveTo(h.x, h.y - 5); ctx.lineTo(h.x + Math.cos(a) * 15, h.y + Math.sin(a) * 15); ctx.lineTo(h.x + Math.cos(c) * 15, h.y + Math.sin(c) * 15); ctx.closePath(); ctx.fill(); }
    if (on) glow(ctx, h.x, h.y, 34 + k * 14, HOT, 0.6);
  },
};

// Glass plates: groups of floor plates crack, then burst upwards in shards.
const PLATES = [(c, r) => (c + r) % 2 === 0, (c, r) => (c + r) % 2 === 1, (c, r, C) => c < C / 2, (c, r, C) => c >= C / 2, (c, r, C, R) => r === 0 || r === R - 1, (c, r, C, R) => r > 0 && r < R - 1 || R < 3 && r === 0];
HZ.glassplate = {
  name: 'Brittle Floor', WARN: 1.2, LIVE: 0.4,
  init(h) { h.size = h.size || 80; h.cols = h.cols || 3; h.rows = h.rows || 3; h.n = Math.floor((h.seed || 0) * 6); begin(h, 1.4 + (h.seed || 0)); },
  hot(h, c, r) { return PLATES[h.n % 6](c, r, h.cols, h.rows); },
  update(h, dt) {
    if (!h.s) this.init(h); h.t += dt; const S = h.size, x0 = h.x - h.cols * S / 2, y0 = h.y - h.rows * S / 2;
    if (h.s === 'rest') { if (h.t >= h.rest) go(h, 'warn'); }
    else if (h.s === 'warn') { if (h.t >= this.WARN) { go(h, 'live'); quake(h, 3); for (let c = 0; c < h.cols; c++) for (let r = 0; r < h.rows; r++) if (this.hot(h, c, r)) G.particles(x0 + (c + 0.5) * S, y0 + (r + 0.5) * S, 7, HOT2, 200, 0.45, 3); } }
    else {
      strike(h, (x, y) => { const c = Math.floor((x - x0) / S), r = Math.floor((y - y0) / S); return c >= 0 && r >= 0 && c < h.cols && r < h.rows && this.hot(h, c, r); }, 14, 30);
      if (h.t >= this.LIVE) { h.n++; begin(h, 1.3); }
    }
  },
  draw(ctx, h, t) {
    const s = phase(h), S = h.size || 80, C = h.cols, R = h.rows, x0 = h.x - C * S / 2, y0 = h.y - R * S / 2, k = s === 'warn' ? h.t / this.WARN : 0;
    for (let c = 0; c < C; c++) for (let r = 0; r < R; r++) {
      const x = x0 + c * S + 3, y = y0 + r * S + 3, w = S - 6, hot = (s === 'warn' || s === 'live') && this.hot(h, c, r), sd = ((h.seed || 0) * 97 + c * 13.7 + r * 7.3) % 1;
      ctx.fillStyle = '#120c06'; ctx.fillRect(x, y + 3, w, w); ctx.fillStyle = hot ? '#4a2612' : (c + r) % 2 ? '#3b2a14' : '#352612'; ctx.fillRect(x, y, w, w - 2);
      ctx.fillStyle = 'rgba(255,220,150,0.09)'; ctx.beginPath(); ctx.moveTo(x, y + w * 0.7); ctx.lineTo(x + w * 0.7, y); ctx.lineTo(x + w * 0.9, y); ctx.lineTo(x, y + w * 0.9); ctx.fill();
      ctx.strokeStyle = A('#ffbf4d', 0.3); ctx.lineWidth = 1; ctx.strokeRect(x + 0.5, y + 0.5, w - 1, w - 3);
      if (!hot) continue;
      if (s === 'warn') {
        const f = 0.65 + 0.35 * Math.sin(t * (10 + 20 * k)); ctx.fillStyle = A(HOT, 0.1 + 0.28 * k); ctx.fillRect(x, y, w, w - 2);
        ctx.strokeStyle = A(HOT, f); ctx.lineWidth = 2.5; ctx.strokeRect(x + 1.5, y + 1.5, w - 3, w - 5);
        ctx.strokeStyle = A(HOT2, 0.4 + 0.6 * k); ctx.lineWidth = 1.5; const mx = x + w * (0.35 + sd * 0.3), my = y + w * (0.65 - sd * 0.3);
        for (let i = 0; i < 6; i++) { const a = sd * 6 + i * TAU / 6, q = w * 0.46 * Math.min(1, k * 1.4); ctx.beginPath(); ctx.moveTo(mx, my); ctx.lineTo(mx + Math.cos(a) * q * 0.5, my + Math.sin(a + 0.3) * q * 0.5); ctx.lineTo(Math.max(x, Math.min(x + w, mx + Math.cos(a) * q)), Math.max(y, Math.min(y + w - 2, my + Math.sin(a) * q))); ctx.stroke(); }
      } else {
        const u = h.t / this.LIVE, up = Math.sin(Math.min(1, u * 1.3) * Math.PI) * 40; ctx.fillStyle = A(HOT, 0.55 * (1 - u * 0.6)); ctx.fillRect(x, y, w, w - 2);
        for (let i = 0; i < 6; i++) { const px = x + 10 + (i % 3) * (w - 20) / 2, py = y + w * (i < 3 ? 0.45 : 0.9), z = up * (0.6 + ((sd * 10 + i * 0.37) % 1) * 0.6); ctx.fillStyle = i % 2 ? '#fff2d0' : HOT2; ctx.beginPath(); ctx.moveTo(px - 8, py); ctx.lineTo(px + (i % 2 ? 4 : -3), py - z - 5); ctx.lineTo(px + 8, py); ctx.fill(); }
      }
    }
  },
};

// Maelstrom: drags everything towards its eye, then the eye snaps shut.
HZ.maelstrom = {
  name: 'Maelstrom', WARN: 1.0, PULL: 2.2, EYE: 64,
  init(h) { h.r = h.r || 170; begin(h, 1.5 + (h.seed || 0) * 2.5); },
  update(h, dt) {
    if (!h.s) this.init(h); h.t += dt;
    if (h.s === 'rest') { if (h.t >= h.rest) go(h, 'warn'); }
    else if (h.s === 'warn') { if (h.t >= this.WARN) go(h, 'pull'); }
    else if (h.s === 'pull') {
      const drag = (o, f) => {
        const dx = h.x - o.x, dy = h.y - o.y, D = Math.hypot(dx, dy); if (D > h.r || D < 6) return;
        const v = f * Math.min(1, (h.r - D) / 50 + 0.35) * dt, nx = o.x + (dx * 0.85 - dy * 0.5) / D * v, ny = o.y + (dy * 0.85 + dx * 0.5) / D * v;
        if (!G.inObstacle(nx, ny, o.r)) { o.x = nx; o.y = ny; }
      };
      for (const p of G.players) if (!safeNow(p)) drag(p, 125);
      for (const e of G.enemies) if (!e.dead && !(e.spawnT > 0) && !e.isBoss) drag(e, 115);
      if (h.t >= this.PULL) { go(h, 'live'); quake(h, 5); G.particles(h.x, h.y, 30, '#ffd0a0', 300, 0.6, 3); }
    } else {
      strike(h, (x, y, r) => Math.hypot(x - h.x, y - h.y) < this.EYE + r, 17, 42);
      if (h.t >= 0.25) begin(h, 3.4);
    }
  },
  draw(ctx, h, t) {
    const s = phase(h), on = s === 'warn' ? h.t / this.WARN : s === 'pull' || s === 'live' ? 1 : 0, k = s === 'pull' ? h.t / this.PULL : 0;
    const g = ctx.createRadialGradient(h.x, h.y, 4, h.x, h.y, h.r); g.addColorStop(0, A('#05030f', 0.75)); g.addColorStop(0.35, A('#2a1f66', 0.35 + on * 0.3)); g.addColorStop(1, A('#2a1f66', 0)); ctx.fillStyle = g; circle(ctx, h.x, h.y, h.r); ctx.fill();
    ctx.save(); ctx.translate(h.x, h.y); h.spin = (h.spin || 0) + (s === 'off' ? 0 : 0.006 + on * 0.03 + k * 0.03); ctx.rotate(h.spin); ctx.lineCap = 'round';
    for (let i = 0; i < 5; i++) { ctx.strokeStyle = A(i % 2 ? '#8f7bff' : '#c9bcff', (0.13 + on * 0.4)); ctx.lineWidth = 1.5 + on * 2; ctx.beginPath(); for (let u = 0; u <= 14; u++) { const q = u / 14, R = 14 + (h.r * (0.55 + on * 0.4) - 14) * q, a = i * TAU / 5 - q * 2.6; ctx.lineTo(Math.cos(a) * R, Math.sin(a) * R); } ctx.stroke(); }
    ctx.restore();
    if (on && s !== 'live') { ctx.setLineDash([10, 9]); ctx.lineDashOffset = t * 40; ctx.strokeStyle = A(HOT, 0.3 + 0.3 * on); ctx.lineWidth = 2; circle(ctx, h.x, h.y, h.r); ctx.stroke(); ctx.setLineDash([]); }
    if (s === 'warn') warnDisc(ctx, h.x, h.y, this.EYE, 0, t); if (s === 'pull') warnDisc(ctx, h.x, h.y, this.EYE, k, t);
    if (s === 'live') { glow(ctx, h.x, h.y, this.EYE * 1.5, HOT2, 1); ctx.strokeStyle = '#fff'; ctx.lineWidth = 5; circle(ctx, h.x, h.y, this.EYE * (1 - h.t * 2)); ctx.stroke(); }
  },
};

// Drowned bell: tolls a widening ring. Dash through it, outrun it, or stand behind a block.
HZ.bell = {
  name: 'Drowned Bell', WARN: 1.1, SPEED: 205, R0: 26,
  init(h) { h.r = h.r || 250; h.rays = []; for (let i = 0; i < 96; i++) h.rays.push(ray(h.x, h.y, (i + 0.5) * TAU / 96, h.r)); begin(h, 1.8 + (h.seed || 0) * 2); },
  reach(h, x, y) { const a = Math.atan2(y - h.y, x - h.x); return h.rays[Math.floor(((a % TAU + TAU) % TAU) / TAU * 96) % 96]; },
  update(h, dt) {
    if (!h.s) this.init(h); h.t += dt;
    if (h.s === 'rest') { if (h.t >= h.rest) go(h, 'warn'); }
    else if (h.s === 'warn') { if (h.t >= this.WARN) { go(h, 'live'); quake(h, 2); } }
    else {
      const R = this.R0 + h.t * this.SPEED;
      strike(h, (x, y, r) => { const D = Math.hypot(x - h.x, y - h.y); return Math.abs(D - R) < 7 + r && D < this.reach(h, x, y) + 4; }, 14, 30);
      if (R >= h.r) begin(h, 3);
    }
  },
  draw(ctx, h, t) {
    const s = phase(h), k = s === 'warn' ? h.t / this.WARN : 0;
    if ((s === 'warn' || s === 'live') && h.rays) {
      ctx.beginPath(); h.rays.forEach((L, i) => ctx.lineTo(h.x + Math.cos((i + 0.5) * TAU / 96) * L, h.y + Math.sin((i + 0.5) * TAU / 96) * L)); ctx.closePath();
      ctx.fillStyle = A(HOT, 0.04 + 0.05 * k); ctx.fill(); ctx.setLineDash([8, 10]); ctx.strokeStyle = A(HOT, s === 'warn' ? 0.35 + 0.4 * k : 0.35); ctx.lineWidth = 2; ctx.stroke(); ctx.setLineDash([]);
    }
    if (s === 'live') {
      const R = this.R0 + h.t * this.SPEED, seg = TAU / 96; ctx.globalCompositeOperation = 'lighter';
      for (const [w, c] of [[20, A(HOT, 0.28)], [9, A(HOT, 0.85)], [3.5, '#fff3dc']]) { ctx.strokeStyle = c; ctx.lineWidth = w; ctx.beginPath(); let pen = false; for (let i = 0; i < 96; i++) { if (h.rays[i] < R) { pen = false; continue; } if (!pen) ctx.moveTo(h.x + Math.cos(i * seg) * R, h.y + Math.sin(i * seg) * R); ctx.arc(h.x, h.y, R, i * seg, (i + 1) * seg + 0.004); pen = true; } ctx.stroke(); }
      ctx.globalCompositeOperation = 'source-over';
    }
    const sw = s === 'warn' ? Math.sin(t * 26) * 2.5 * k : 0, x = h.x + sw, y = h.y;
    ctx.fillStyle = 'rgba(0,0,0,0.4)'; ctx.beginPath(); ctx.ellipse(h.x, y + 9, 27, 12, 0, 0, TAU); ctx.fill();
    ctx.strokeStyle = A(s === 'off' ? '#4a3f80' : '#8f7bff', 0.5); ctx.lineWidth = 1.5; for (let i = 0; i < 2; i++) { const q = s === 'off' ? i * 0.5 : (t * 0.35 + i * 0.5) % 1; ctx.globalAlpha = 1 - q; ctx.beginPath(); ctx.ellipse(h.x, y + 9, 24 + q * 22, 11 + q * 10, 0, 0, TAU); ctx.stroke(); } ctx.globalAlpha = 1;
    const g = ctx.createLinearGradient(x - 20, 0, x + 20, 0); g.addColorStop(0, '#2b2158'); g.addColorStop(0.35, k > 0 ? HOT2 : '#a592ee'); g.addColorStop(1, k > 0 ? '#8a3a24' : '#33276b');
    ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(x - 21, y + 8); ctx.quadraticCurveTo(x - 13, y, x - 12, y - 14); ctx.quadraticCurveTo(x, y - 34, x + 12, y - 14); ctx.quadraticCurveTo(x + 13, y, x + 21, y + 8); ctx.quadraticCurveTo(x, y + 17, x - 21, y + 8); ctx.fill();
    ctx.strokeStyle = A(k > 0 ? HOT : '#c9bcff', 0.8); ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x - 17, y + 2); ctx.quadraticCurveTo(x, y + 10, x + 17, y + 2); ctx.stroke();
    if (k > 0) glow(ctx, h.x, h.y, 44, HOT, 0.45 * k);
  },
};

// Conveyor belt: carries whoever stands on it, robots, monsters and loose loot alike, never the ones in the air. It does no
// damage and stops when the fight is won. You can always walk against it, and so can a slow monster: it is carried less.
HZ.belt = {
  name: 'Conveyor', V: 70,
  init(h) { h.on = 1; h.off = h.off || 0; h.v = h.v || 0; },
  update(h, dt) {
    const L = h.x - h.w / 2, R = h.x + h.w / 2, U = h.y - h.h / 2, D = h.y + h.h / 2;
    const carry = (o, r, v) => { if (o.x <= L || o.x >= R || o.y <= U || o.y >= D) return; const x = o.x + h.dx * v * dt, y = o.y + h.dy * v * dt; if (!G.inObstacle(x, y, r)) { o.x = x; o.y = y; } };
    for (const p of G.players) if (!p.vault && !(p.dashT > 0)) carry(p, p.r || 10, this.V);
    for (const e of G.enemies) if (!e.dead && !(e.spawnT > 0) && !e.isBoss) carry(e, e.r, Math.min(this.V, (e.def && e.def.speed || e.speed || 60) * 0.7));
    for (const k of (G.room && G.room.pickups) || []) carry(k, 8, this.V);
  },
  draw(ctx, h, t) {
    // picks up speed and runs down by itself, so it never stops dead
    const dt = Math.max(0, Math.min(0.05, t - (h.at || 0))); h.at = t; const want = G.room && G.room.cleared ? 0 : this.V; h.v = (h.v || 0) + Math.max(-90 * dt, Math.min(140 * dt, want - (h.v || 0))); h.off = ((h.off || 0) + h.v * dt) % 312;
    const c = G.cam; if (c && (h.x + h.w / 2 < c.x - 10 || h.x - h.w / 2 > c.x + (G.VW || 960) + 10 || h.y + h.h / 2 < c.y - 10 || h.y - h.h / 2 > c.y + 660)) return;
    // drawn as if it ran to the right, then turned
    const hor = h.w > h.h, len = hor ? h.w : h.h, w = hor ? h.h : h.w, a = len / 2, b = w / 2; ctx.translate(h.x, h.y); if (hor) { if (h.dx < 0) ctx.scale(-1, 1); } else { ctx.rotate(Math.PI / 2); if (h.dy < 0) ctx.scale(-1, 1); }
    ctx.fillStyle = 'rgba(0,0,0,0.34)'; ctx.fillRect(-a - 3, -b - 3, len + 6, w + 8);
    ctx.fillStyle = '#1d2123'; ctx.fillRect(-a, -b, len, w); ctx.fillStyle = '#262b2d'; ctx.fillRect(-a, -b + 12, len, w - 24);
    // slats
    ctx.beginPath(); for (let x = -a + h.off % 26; x < a; x += 26) { ctx.moveTo(x, -b + 7); ctx.lineTo(x, b - 7); } ctx.strokeStyle = '#0f1213'; ctx.lineWidth = 3; ctx.stroke(); ctx.save(); ctx.translate(1.8, 0); ctx.strokeStyle = 'rgba(205,216,218,0.13)'; ctx.lineWidth = 1; ctx.stroke(); ctx.restore();
    // worn arrows riding along, so the way it runs is clear at a glance
    ctx.strokeStyle = 'rgba(222,214,192,0.42)'; ctx.lineWidth = 6; ctx.lineCap = 'butt'; ctx.lineJoin = 'miter'; const q = Math.min(17, w * 0.22);
    ctx.beginPath(); for (let x = -a - 104 + h.off % 104; x < a; x += 104) if (x - q > -a + 8 && x < a - 14) { ctx.moveTo(x - q, -q); ctx.lineTo(x, 0); ctx.lineTo(x - q, q); } ctx.stroke();
    // rails with bolts and a scuffed lip, a roller at each end
    for (const s of [-1, 1]) { const y = s * (b - 3.5); ctx.fillStyle = '#4c5558'; ctx.fillRect(-a, y - 3.5, len, 7); ctx.fillStyle = 'rgba(214,224,226,0.34)'; ctx.fillRect(-a, y - 3.5, len, 1.4); ctx.fillStyle = '#7a4a30'; for (let x = -a + 30 + (h.seed || 0) * 60; x < a - 20; x += 173) ctx.fillRect(x, y - 1.6, 22, 3.6); ctx.fillStyle = '#23292b'; for (let x = -a + 14; x < a; x += 58) ctx.fillRect(x, y - 1.2, 2.6, 2.6); }
    for (const s of [-1, 1]) { ctx.fillStyle = '#60696c'; ctx.fillRect(s * a - 5, -b + 5, 10, w - 10); ctx.fillStyle = '#8d979a'; ctx.fillRect(s * a - 2.5, -b + 5, 2.5, w - 10); ctx.fillStyle = '#23292b'; ctx.fillRect(s * a - 5, -b + 5, 10, 2); ctx.fillRect(s * a - 5, b - 7, 10, 2); }
  },
};

// Stamping press: slams its marked square on a steady beat, whoever stands in it. A row of them takes turns (`beat`).
HZ.press = {
  name: 'Stamping Press', WARN: 1.0, LIVE: 0.12, BEAT: 3.4,
  init(h) { h.size = h.size || 130; h.cols = h.rows = 1; h.up = 0; begin(h, 1.3 + (h.beat != null ? h.beat : h.seed || 0) * this.BEAT); },
  update(h, dt) {
    if (!h.s) this.init(h); h.t += dt;
    // what is left over of a step counts for the next phase, so presses never drift out of time with one another
    const next = (s, late) => { if (s === 'rest') begin(h, this.BEAT - this.WARN - this.LIVE); else go(h, s); h.t = late; };
    if (h.s === 'rest') { if (h.t >= h.rest) next('warn', h.t - h.rest); }
    else if (h.s === 'warn') { if (h.t >= this.WARN) { next('live', h.t - this.WARN); h.up = 1; quake(h, 1.5); const q = h.size / 2; for (const s of [-1, 1]) G.particles(h.x + s * q, h.y + q * 0.6, 5, '#c9d0d1', 110, 0.4, 3); } }
    if (h.s === 'live') {
      const q = h.size / 2; strike(h, (x, y) => Math.abs(x - h.x) < q && Math.abs(y - h.y) < q, 17, 44);
      if (h.t >= this.LIVE) next('rest', h.t - this.LIVE);
    }
  },
  draw(ctx, h, t) {
    const S = h.size, q = S / 2, s = phase(h), k = s === 'warn' ? h.t / this.WARN : 0; if (!inView(h.x, h.y, 110)) return;
    stamp(ctx, sprite('pressbed' + S, S + 24, S + 24, q + 12, q + 12, g => {
      g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(-q - 5, -q - 4, S + 10, S + 11); g.fillStyle = lin(g, 0, -q, 0, q, '#454d50', '#363d40'); g.fillRect(-q, -q, S, S);
      // worn stripes round the edge, a scuffed anvil in the middle
      g.save(); g.beginPath(); g.rect(-q, -q, S, S); g.rect(-q + 13, -q + 13, S - 26, S - 26); g.clip('evenodd'); g.fillStyle = '#191c1d'; g.fillRect(-q, -q, S, S); g.strokeStyle = '#b8ab84'; g.lineWidth = 9; g.beginPath(); for (let i = -S; i < S * 2; i += 26) { g.moveTo(-q + i, -q - 4); g.lineTo(-q + i - S - 8, q + 4); } g.globalAlpha = 0.62; g.stroke(); g.restore();
      let n = 9 + S; const R = () => (n = n * 16807 % 2147483647) / 2147483647; g.fillStyle = 'rgba(28,32,34,0.75)'; for (let i = 0; i < 26; i++) { const e = i % 4, u = (R() - 0.5) * S, v = q - R() * 12; g.fillRect(e < 2 ? u : e === 2 ? v : -v - 3, e < 2 ? (e ? v - 3 : -v) : u, 2 + R() * 7, 2 + R() * 4); }
      g.fillStyle = '#2a3032'; g.fillRect(-q + 13, -q + 13, S - 26, S - 26); g.fillStyle = lin(g, 0, -q, 0, q, '#4a5356', '#3a4245'); g.fillRect(-q + 17, -q + 17, S - 34, S - 34);
      g.strokeStyle = 'rgba(210,220,222,0.16)'; g.lineWidth = 1.2; for (let i = 0; i < 9; i++) { const x = (R() - 0.5) * (S - 60), y = (R() - 0.5) * (S - 60); g.beginPath(); g.moveTo(x, y); g.lineTo(x + 10 + R() * 14, y + (R() - 0.5) * 8); g.stroke(); }
      for (const a of [-1, 1]) for (const b of [-1, 1]) { g.fillStyle = '#7b8689'; g.beginPath(); for (let i = 0; i < 6; i++) { const w = i * TAU / 6; g.lineTo(a * (q - 26) + Math.cos(w) * 4.4, b * (q - 26) + Math.sin(w) * 4.4); } g.fill(); g.strokeStyle = '#1b2022'; g.lineWidth = 1; g.stroke(); }
    }), h.x, h.y);
    if (s === 'warn') {
      ctx.fillStyle = `rgba(0,0,0,${(0.12 + 0.3 * k).toFixed(3)})`; ctx.fillRect(h.x - q * k, h.y - q * k, S * k, S * k);      // its shadow comes down
      ctx.fillStyle = A(HOT, 0.09 + 0.16 * k); ctx.fillRect(h.x - q, h.y - q, S, S); ctx.strokeStyle = A(k > 0.75 ? HOT2 : HOT, 0.7 + 0.3 * Math.sin(t * (10 + 20 * k))); ctx.lineWidth = 3; ctx.strokeRect(h.x - q, h.y - q, S, S);
    }
  },
  // the head itself, over everything: drops in the last moment of the warning, then rises out of sight
  top(ctx, h) {
    const s = phase(h), S = h.size, q = S / 2; let z = -1, a = 1;
    if (s === 'warn' && h.t > this.WARN - 0.13) { const u = (this.WARN - h.t) / 0.13; z = 150 * u; a = 1 - 0.8 * u; } else if (s === 'live') z = 0; else if (s === 'rest' && h.up && h.t < 0.45) { const u = h.t / 0.45; z = 150 * u * u; a = 1 - u; }
    if (z < 0 || !inView(h.x, h.y, 160)) return; ctx.save(); ctx.globalAlpha = a; ctx.translate(h.x, h.y - z);
    ctx.fillStyle = lin(ctx, 0, -q - 170, 0, -20, 'rgba(70,79,82,0)', '#565f62'); ctx.fillRect(-15, -q - 170, 30, q + 145); ctx.fillStyle = 'rgba(220,230,232,0.22)'; ctx.fillRect(-10, -q - 90, 4, q + 66);
    stamp(ctx, sprite('presshead' + S, S + 12, S + 48, q + 6, q + 42, g => {
      const H = 34; poly(g, [[-q, q - H], [q, q - H], [q, q], [-q, q]], lin(g, 0, q - H, 0, q, '#4a5255', '#262c2e'), INK, 2); poly(g, [[-q, -q - H + 30], [q, -q - H + 30], [q, q - H], [-q, q - H]], lin(g, 0, -q - 4, 0, q - H, '#7b8588', '#5c6669'), INK, 2);
      g.fillStyle = '#7a4a30'; g.fillRect(-q + 3, q - 9, S - 6, 6); g.fillStyle = '#c9d0d1'; g.fillRect(-q + 2, q - H, S - 4, 1.6); oval(g, 0, 0 - 18, 27, 20, '#3a4245', INK, 2); oval(g, 0, -21, 21, 15, '#697376', '#2a3032', 1.4);
      for (const a of [-1, 1]) for (const b of [-1, 1]) oval(g, a * (q - 14), b * (q - 26) - 18, 4.4, 3.6, '#aab3b5', INK, 1.2);
    }), 0, 0);
    ctx.restore();
  },
};

// ================================================================ breakables and small moments: placement
// Both live in one extra entry at the end of room.hazards, { type: 'props', x, y, list, m }, so core saves, updates and
// draws them like any hazard. `list` is plain data: { k: kind, x, y, r, n: hits left, v: variant, e: echoes, h: 1 = heal, b: 1 = broken }.
const PROPS = {
  crate: { r: 15, n: 2, echo: 0.3, heal: 0.02 }, pod: { r: 13, n: 1, echo: 0.2, heal: 0.015 }, crystal: { r: 14, n: 2, echo: 0.35, heal: 0 },
  jar: { r: 11, n: 1, echo: 0.2, heal: 0.02 }, urn: { r: 12, n: 1, echo: 0.25, heal: 0.02 }, bin: { r: 13, n: 1, echo: 0.3, heal: 0.02 }, spool: { r: 14, n: 2, echo: 0.3, heal: 0.01 }, can: { r: 12, n: 1, echo: 0, heal: 0 },
};
const PROP_POOL = [['crate', 'crate', 'pod'], ['crystal', 'crystal', 'jar'], ['urn', 'urn', 'crate'], ['bin', 'spool', 'crate']];
const FUSE = 1, CAN_R = 105;
const boxDist = (x, y, o) => Math.hypot(Math.max(o.x - x, 0, x - o.x - o.w), Math.max(o.y - y, 0, y - o.y - o.h));
// Free floor for something round that players must still get past: never plugs a lane, never hides behind a tall block.
function roomy(r, x, y, q, doorGap) {
  const { w: W, h: H, obstacles: ob } = r;
  if (x < T + q + 3 || x > W - T - q - 3 || y < T + q + 22 || y > H - T - q - 3 || Math.hypot(x - W / 2, y - H / 2) < 90) return false;
  if (doorsOf(W, H, r.doors).some(([a, z]) => Math.hypot(a - x, z - y) < doorGap)) return false;
  const by = [], far = q + 100;
  for (const o of ob) {
    if (o.x - x > far || x - o.x - o.w > far || o.y - y > far || y - o.y - o.h > far) continue; by.push(o);
    if (boxDist(x, y, o) < q + 3) return false;
    if (x > o.x - q && x < o.x + o.w + q && (y > o.y ? y - o.y - o.h < 32 : o.y - o.level * BH < y + 8)) return false;
  }
  if (r.caches.some(c => Math.hypot(c.x - x, c.y - y) < q + 34)) return false;
  for (const h of r.hazards) {
    if (h.type === 'belt' ? Math.abs(x - h.x) < h.w / 2 + q + 12 && Math.abs(y - h.y) < h.h / 2 + q + 12 : h.cols ? Math.abs(x - h.x) < h.cols * h.size / 2 + q + 10 && Math.abs(y - h.y) < h.rows * h.size / 2 + q + 10 : h.x2 ? x > h.x - 30 && x < h.x2 + 30 && Math.abs(y - h.y) < 60 : Math.hypot(h.x - x, h.y - y) < 76) return false;
  }
  // look around: blocked directions must form one side only, and leave most of the circle open
  let turns = 0, open = 0, was = null, first = null;
  for (let i = 0; i < 16; i++) {
    const a = i * TAU / 16, X = x + Math.cos(a) * (q + 46), Y = y + Math.sin(a) * (q + 46), f = X > T && X < W - T && Y > T && Y < H - T && !by.some(o => X > o.x && X < o.x + o.w && Y > o.y && Y < o.y + o.h);
    if (f) open++; if (was === null) first = f; else if (was !== f) turns++; was = f;
  }
  if (was !== first) turns++;
  return turns <= 2 && open >= 6;
}
function dressRoom(r, room, floor, rng, kind) {
  const list = [], { w: W, h: H, obstacles: ob } = r, rnd = (a, z) => a + rng() * (z - a), ok = (x, y, q, gap) => !list.some(p => Math.hypot(p.x - x, p.y - y) < p.r + q + 1) && roomy(r, x, y, q, gap);
  const add = (k, x, y) => { const d = PROPS[k], e = rng() < d.echo ? 1 + Math.floor(rng() * 3) : 0; list.push({ k, x: Math.round(x), y: Math.round(y), r: d.r, n: d.n, v: Math.floor(rng() * 3), e, h: !e && rng() < d.heal ? 1 : 0 }); };
  const c = { type: 'props', x: 0, y: 0, floor, list };
  for (let i = 0; i < 80 && !c.x; i++) { const x = Math.round(rnd(T + 60, W - T - 60)), y = Math.round(rnd(T + 60, H - T - 60)); if (!ob.some(o => boxDist(x, y, o) < 44)) { c.x = x; c.y = y; } }
  if (room.type === 'combat') {
    c.m = kind && moment(kind, r, floor, rng) || undefined;
    if (c.m && c.m.r) list.push({ x: c.m.x, y: c.m.y, r: c.m.r + 34 });        // elbow room, taken out again below
    // small groups tucked against blocks and walls, as if somebody had stacked them there
    const pool = PROP_POOL[floor]; let groups = 0;
    for (let i = 0; i < 90 && groups < 5; i++) {
      const o = rng() < 0.75 && ob.length ? ob[Math.floor(rng() * ob.length)] : { x: T, y: T, w: 0, h: 0, wall: 1 }, k = pool[Math.floor(rng() * 3)], q = PROPS[k].r, side = Math.floor(rng() * 4); let x, y, dx = 0, dy = 0;
      if (o.wall) { x = side < 2 ? rnd(T + 60, W - T - 60) : side === 2 ? T + q + 5 : W - T - q - 5; y = side === 0 ? T + q + 26 : side === 1 ? H - T - q - 5 : rnd(T + 60, H - T - 60); if (side < 2) dx = 1; else dy = 1; }
      else if (side < 2) { x = side ? o.x + o.w + q + 5 : o.x - q - 5; y = rnd(o.y + 8, o.y + o.h - 6); dy = 1; }
      else { x = rnd(o.x + q, o.x + o.w - q); y = side === 2 ? o.y + o.h + 33 : o.y - o.level * BH - 14; dx = 1; }
      if (!ok(x, y, q, DOOR_CLEAR)) continue;
      groups++; add(k, x, y); const s = rng() < 0.5 ? 1 : -1, more = 1 + Math.floor(rng() * 3);
      for (let j = 1; j <= more; j++) { const k2 = rng() < 0.7 ? k : pool[Math.floor(rng() * 3)], q2 = PROPS[k2].r, g = (q + 15) * j + rnd(0, 5), X = x + dx * s * g + dy * rnd(-3, 3), Y = y + dy * s * g + dx * rnd(-3, 3); if (ok(X, Y, q2, DOOR_CLEAR)) add(k2, X, Y); }
    }
    // fuel cans stand on their own out in the open, where the fight is
    for (let i = 0, n = 0, max = 1 + Math.floor(rng() * 3); i < 60 && n < max; i++) { const x = rnd(T + 90, W - T - 90), y = rnd(T + 90, H - T - 90); if (ok(x, y, 12, 260) && !list.some(p => p.k === 'can' && Math.hypot(p.x - x, p.y - y) < 260)) { add('can', x, y); n++; } }
    c.list = list.filter(p => p.k);
  }
  r.hazards.push(c);
}
// ---------------------------------------------------------------- moments, one per room at most
//   run     After the fight a post offers a vault run: hop every marked low box before the bell rings.
//   safe    A shy safe that watches the fight and opens only if nobody gets hit.
//   kettle  The ship's tea kettle, stuck. Three good whacks wake it, and it helps for two fights.
const MOMENTS = ['run', 'safe', 'kettle'];
const lampTime = (x, y, lamps) => {            // a brisk but not perfect route: always to the nearest box left
  const left = lamps.slice(); let t = 2.6;
  while (left.length) { let j = 0, bd = Infinity; left.forEach((l, i) => { const d = Math.hypot(l.x + l.w / 2 - x, l.y + l.h / 2 - y); if (d < bd) { bd = d; j = i; } }); const l = left.splice(j, 1)[0]; t += bd / 190 + 0.55; x = l.x + l.w / 2; y = l.y + l.h / 2; }
  return Math.round(t * 2) / 2;
};
function moment(kind, r, floor, rng) {
  const { w: W, h: H, obstacles: ob } = r, near = (q, a, z) => { for (let i = 0; i < 160; i++) { const g = rng() * TAU, d = a + rng() * (z - a), x = Math.round(W / 2 + Math.cos(g) * d), y = Math.round(H / 2 + Math.sin(g) * d * 0.7); if (roomy(r, x, y, q, 210)) return { x, y }; } return null; };
  if (kind === 'kettle') { const p = near(15, 120, 520); return p && { k: kind, ...p, r: 15, n: 3 }; }
  if (kind === 'safe') { const p = near(21, 110, 420); return p && { k: kind, ...p, r: 21, n: 0 }; }
  const p = near(14, 100, 420); if (!p) return null;
  const free = (x, y) => x > T + 12 && x < W - T - 12 && y > T + 12 && y < H - T - 12 && !ob.some(o => boxDist(x, y, o) < 11);
  const can = ob.filter(o => o.level === 1 && o.w >= 40 && o.h >= 34 && Math.hypot(o.x + o.w / 2 - p.x, o.y + o.h / 2 - p.y) < 760 && (
    o.h < 200 && free(o.x + o.w / 2, o.y - 16) && free(o.x + o.w / 2, o.y + o.h + 16) || o.w < 200 && free(o.x - 16, o.y + o.h / 2) && free(o.x + o.w + 16, o.y + o.h / 2)));
  const lamps = []; for (let i = can.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [can[i], can[j]] = [can[j], can[i]]; }
  for (const o of can) if (lamps.length < 5 && !lamps.some(l => Math.hypot(l.x + l.w / 2 - o.x - o.w / 2, l.y + l.h / 2 - o.y - o.h / 2) < 170)) lamps.push({ x: o.x, y: o.y, w: o.w, h: o.h });
  return lamps.length >= 3 ? { k: kind, ...p, r: 14, n: 0, lamps, par: lampTime(p.x, p.y, lamps) } : null;
}

// ================================================================ breakables and small moments: play
// Plays on run time, so it also works in cleared rooms, where core draws hazards but no longer updates them.
let cur = null, clock = 0, bits = [], puffs = [], tmp = new WeakMap(), swung = new WeakMap(), seenBy = new WeakMap(), run1 = null;
const spare = q => { let t = tmp.get(q); if (!t) tmp.set(q, t = { hit: 0, beam: 0 }); return t; };
const rand = (a, z) => a + Math.random() * (z - a);
const alive = e => !e.dead && !(e.spawnT > 0);
const carrier = room => { const l = room && room.hazards || [], c = l[l.length - 1]; return c && c.type === 'props' ? c : null; };
const give = (x, y, k, n) => { for (let i = 0; i < n; i++) { const a = rand(0, TAU), s = rand(60, 190); G.room.pickups.push({ k, x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, v: 1 }); } };
const segNear = (x, y, x0, y0, x1, y1) => { const dx = x1 - x0, dy = y1 - y0, L = dx * dx + dy * dy, u = L ? Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / L)) : 0; return Math.hypot(x - x0 - dx * u, y - y0 - dy * u); };

function pump() {
  const room = G.room, run = G.run; if (!room || !run) return;
  if (cur !== room) enter(room);
  const dt = Math.min(0.05, run.time - clock); clock = run.time; if (!(dt > 0)) return;
  apart(dt); const c = carrier(room); if (c) stepProps(c, dt, room, run);
}
// Monsters on the same path would end up inside one another: walking ones ease apart, never into a block.
function apart(dt) {
  const L = G.enemies.filter(e => alive(e) && !e.isBoss), ease = (e, x, y) => { if (e.state !== 'wind' && e.state !== 'dash' && !G.inObstacle(e.x + x, e.y + y, e.r)) { e.x += x; e.y += y; } };
  for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) {
    const a = L[i], b = L[j], w = (a.r + b.r) * 0.85; let x = b.x - a.x, y = b.y - a.y, D = Math.hypot(x, y); if (D >= w) continue;
    if (D < 0.5) { x = Math.cos(i + j * 2.4); y = Math.sin(i + j * 2.4); D = 1; }
    const k = Math.min(w - D, 90 * dt) / 2 / D; ease(a, -x * k, -y * k); ease(b, x * k, y * k);
  }
}
function enter(room) {
  cur = room; clock = G.run ? G.run.time : 0; bits = []; puffs = []; run1 = null;
  const k = G.run && G.run.kettle; if (k) { const p = G.players[0]; k.x = p ? p.x : 0; k.y = p ? p.y : 0; k.cd = 1; k.fought = room.cleared ? 0 : 1; }
  // explosions from guns, gadgets and mods reach breakables too
  if (G.explode && !G.explode.props) { const f = G.explode; G.explode = function (x, y, rad, dmg, p, color) { const out = f.apply(this, arguments); blast(x, y, rad); return out; }; G.explode.props = true; }
}
function overlay() { if (G.fx && !G.fx.some(f => f.props)) G.fx.push({ t: 0, dur: Infinity, props: true, draw: drawTop }); }
function blast(x, y, rad) { const c = carrier(G.room); if (c) for (const q of c.list) if (!q.b && Math.hypot(q.x - x, q.y - y) < rad + q.r) { if (q.k === 'can') light(q, 0.8); else smash(q, Math.atan2(q.y - y, q.x - x), 220); } }

const BITS = {
  crate: [['#8a6a45', '#5d4329', 'plank'], ['#a07c50', '#5d4329', 'plank'], ['#79838f', '#39424e', 'corner']], crate2: [['#4f7f80', '#264647', 'plank'], ['#659695', '#264647', 'plank'], ['#d9c9a8', '#8f7f60', 'shell']],
  pod: [['#7fae5a', '#33552f', 'petal'], ['#a8cc6e', '#46683a', 'petal'], ['#ffd987', '#a8742c', 'seed']], crystal: [['#ffd98a', '#a4602a', 'shard'], ['#fff1c4', '#c98a3c', 'shard'], ['#e79a5b', '#7a3f24', 'shard']],
  jar: [['#d7f0ea', '#6fa39f', 'shard'], ['#ffd257', '#c07a1c', 'seed'], ['#9b7448', '#573b22', 'corner']], urn: [['#c07a55', '#6e3d2b', 'sherd'], ['#d99a70', '#6e3d2b', 'sherd'], ['#3f8f92', '#1d4b50', 'sherd']],
  bin: [['#8d989b', '#3c4548', 'corner'], ['#b0673f', '#54301d', 'corner'], ['#e6ecec', '#9aa6a8', 'seed']], spool: [['#a58b69', '#4e3d2b', 'plank'], ['#8a7050', '#4e3d2b', 'plank'], ['#3a4245', '#1a1e20', 'corner']],
  can: [['#d9472b', '#6b1a12', 'sherd'], ['#f2b632', '#7a4e0c', 'plank'], ['#59606b', '#24282f', 'corner']], tin: [['#c9d2da', '#5b6570', 'corner']],
};
function scatter(x, y, kind, n, dir, push) {
  const set = BITS[kind];
  for (let i = 0; i < n && bits.length < 160; i++) { const [c, d, s] = set[i % set.length], a = push ? dir + rand(-1, 1) : rand(0, TAU), v = push ? rand(0.25, 1) * push : rand(40, 170); bits.push({ x: x + rand(-6, 6), y: y + rand(-5, 5), z: rand(6, 22), vx: Math.cos(a) * v, vy: Math.sin(a) * v * 0.8, vz: rand(90, 230), a: rand(0, TAU), va: rand(-14, 14), c, d, s, k: rand(0.7, 1.25), t: 0 }); }
}
function smash(q, dir, push) {
  if (q.b) return; q.b = 1; q.n = 0; delete q.f;
  scatter(q.x, q.y, q.k === 'crate' && G.run.floor === 2 ? 'crate2' : q.k, 11, dir, push || 0); G.particles(q.x, q.y - 8, 8, BITS[q.k][1][0], 150, 0.35, 3);
  thump(q, 'breakable');
  if (q.e) give(q.x, q.y, 'echo', q.e); if (q.h) give(q.x, q.y, 'heal', 1);
}
function light(q, fuse) { if (q.b || q.f) return; q.f = fuse; q.ft = fuse; thump(q, 'overheat'); G.particles(q.x, q.y - 24, 8, HOT2, 130, 0.3, 2); }
function boom(q) {
  q.b = 1; delete q.f; scatter(q.x, q.y, 'can', 12, 0, 0); G.particles(q.x, q.y - 8, 24, HOT, 340, 0.55, 4); G.particles(q.x, q.y - 8, 12, '#5b6570', 120, 0.9, 5);
  G.explode(q.x, q.y, CAN_R, 60 * diff().hp, null, HOT);
  for (const p of G.players) if (!safeNow(p) && Math.hypot(p.x - q.x, p.y - q.y) < CAN_R && sees(q, p.x, p.y)) G.hurtPlayer(p, 14 * diff().dmg);
}
function knock(q, dir, n) {                                              // shots and beams
  const t = spare(q); t.hit = 1; t.dir = dir;
  if (q.k === 'can') return light(q, FUSE);
  q.n -= n; if (q.n <= 0) smash(q, dir, 190); else { thump(q, 'hit'); G.particles(q.x, q.y - 10, 3, BITS[q.k][0][0], 120, 0.25, 2); }
}
// anything solid and round: walking players and monsters slide around it
function shoulder(o, x, y, q) { const dx = o.x - x, dy = o.y - y, D = Math.hypot(dx, dy) || 1, m = q + o.r * 0.8 - D; if (m > 0) { const nx = o.x + dx / D * m, ny = o.y + dy / D * m; if (!G.inObstacle(nx, ny, Math.min(o.r, 12) - 1)) { o.x = nx; o.y = ny; } } return m > 0; }
// who swung since the last frame? core restarts meleeCd on every swing
function swings() { const out = []; for (const p of G.players) { const was = swung.get(p) || 0, now = p.meleeCd || 0; swung.set(p, now); if (now > was + 0.12) out.push(p); } return out; }
const inSwing = (p, x, y, r) => { const D = Math.hypot(x - p.x, y - p.y); if (D < 26 + r) return true; const a = Math.atan2(y - p.y, x - p.x) - p.aim; return D < 74 + r && Math.abs(Math.atan2(Math.sin(a), Math.cos(a))) < 1.25; };

function stepProps(c, dt, room, run) {
  overlay();
  const sw = swings(), shots = G.pbul || [], m = c.m;
  for (const q of c.list) {
    if (q.b) continue; const t = spare(q); t.hit = Math.max(0, t.hit - dt * 5); t.beam -= dt;
    if (q.f !== undefined) {
      q.f -= dt; if (Math.random() < dt * 30) G.particles(q.x, q.y - 26, 1, HOT2, 70, 0.3, 2);
      if (q.f <= 0) { boom(q); continue; }
    }
    if (q.vx || q.vy) { const nx = q.x + q.vx * dt, ny = q.y + q.vy * dt; if (G.inObstacle(nx, q.y, q.r)) q.vx *= -0.5; else q.x = nx; if (G.inObstacle(q.x, ny, q.r)) q.vy *= -0.5; else q.y = ny; const s = Math.exp(-2.6 * dt); q.vx *= s; q.vy *= s; if (Math.hypot(q.vx, q.vy) < 12) q.vx = q.vy = 0; }
    // a swing breaks it; a fuel can is batted away with its fuse lit
    for (const p of sw) if (inSwing(p, q.x, q.y, q.r)) { if (q.k === 'can') { light(q, FUSE); q.vx = Math.cos(p.aim) * 620; q.vy = Math.sin(p.aim) * 620; t.hit = 1; thump(q, 'hit'); } else smash(q, p.aim, 260); }
    if (q.b) continue;
    for (const b of shots) {
      if (!(b.life > 0) || !(b.dmg > 0)) continue;
      if (segNear(q.x, q.y - 3, b.x, b.y, b.x - b.vx * dt, b.y - b.vy * dt) > q.r + (b.size || 3)) continue;
      let s = seenBy.get(b); if (!s) seenBy.set(b, s = new Set()); if (s.has(q)) continue; s.add(q);
      if (b.explode || !(b.pierce > 0)) b.life = 0;
      knock(q, Math.atan2(b.vy, b.vx), 1); if (q.b) break;
    }
    if (q.b) continue;
    for (const p of G.players) {
      if (p.downed) continue; const w = p.wst;
      if (w && w.firing && w.beams && t.beam <= 0) for (const bm of w.beams) for (let i = 1; i < (bm.pts || []).length && t.beam <= 0; i++) if (segNear(q.x, q.y - 3, bm.pts[i - 1].x, bm.pts[i - 1].y, bm.pts[i].x, bm.pts[i].y) < q.r + 3) { t.beam = 0.16; knock(q, Math.atan2(bm.pts[i].y - bm.pts[i - 1].y, bm.pts[i].x - bm.pts[i - 1].x), 1); }
      if (q.b) break;
      const D = Math.hypot(p.x - q.x, p.y - q.y);
      if ((p.dashT > 0 || p.vault) && D < p.r + q.r + 5) { const a = Math.atan2(p.vy || q.y - p.y, p.vx || q.x - p.x); if (q.k !== 'can') { smash(q, a, 240); break; } if (!q.f) { light(q, FUSE); q.vx = Math.cos(a) * 260; q.vy = Math.sin(a) * 260; } }
      else if (!p.vault && !(p.dashT > 0) && D < p.r + q.r) shoulder(p, q.x, q.y, q.r);
    }
    if (q.b) continue;
    let lean = 0;                             // a crate must never hold a monster back for good: after a moment it shoves through
    for (const e of G.enemies) if (alive(e) && !e.isBoss && Math.abs(e.x - q.x) < e.r + q.r && Math.hypot(e.x - q.x, e.y - q.y) < e.r * 0.8 + q.r) { const v = Math.hypot(e.vx || 0, e.vy || 0); if (v > 380 && q.k !== 'can') { smash(q, Math.atan2(e.vy, e.vx), 200); break; } if (v > 12) lean = 1; if ((t.lean || 0) < 0.8) shoulder(e, q.x, q.y, q.r); else if (q.k !== 'can') { smash(q, Math.atan2(e.vy, e.vx), 90); break; } }
    t.lean = lean ? (t.lean || 0) + dt : Math.max(0, (t.lean || 0) - dt);
  }
  for (let i = bits.length - 1; i >= 0; i--) { const b = bits[i]; b.t += dt; if (b.t > 5) { bits.splice(i, 1); continue; } if (b.z > 0 || b.vz > 0) { b.vz -= 620 * dt; b.z += b.vz * dt; b.x += b.vx * dt; b.y += b.vy * dt; b.a += b.va * dt; if (b.z <= 0) { b.z = 0; if (b.vz < -90) { b.vz *= -0.35; b.vx *= 0.5; b.vy *= 0.5; b.va *= 0.5; } else b.vz = 0; } if (b.x < T + 4 || b.x > G.W - T - 4) b.vx *= -0.4; } }
  if (m && !m.gone) { if (m.r) { for (const p of G.players) if (!p.vault && !p.downed) shoulder(p, m.x, m.y, m.r); for (const e of G.enemies) if (alive(e) && !e.isBoss) shoulder(e, m.x, m.y, m.r); } PLAY[m.k](m, dt, sw, room, run); }
  if (run.kettle) flyKettle(run.kettle, dt, room, run);
}
const shout = (x, y, s, c) => G.text(x, y, s, c || '#ffe2a8');
function prize(m, room, echoes, line) {
  give(m.x, m.y - 4, 'echo', echoes); give(m.x, m.y, 'heal', 1); room.pickups.push({ k: 'vestige', x: m.x, y: m.y, vx: rand(-60, 60), vy: 90, v: 2 });
  G.toast(line); thump(m, 'clear'); G.particles(m.x, m.y - 16, 26, '#ffd36b', 260, 0.7, 3);
}
const PLAY = {
  // ---- the vault run
  run(m, dt, sw, room, run) {
    if (!room.cleared || m.done) return;
    const near = G.players.find(p => !p.downed && Math.hypot(p.x - m.x, p.y - m.y) < m.r + p.r + 6);
    if (!run1) { m.wait = Math.max(0, (m.wait || 0) - dt); if (near && m.wait <= 0) { run1 = { t: m.par + (m.tries || 0), max: m.par + (m.tries || 0), on: new Set(), tick: 9 }; thump(m, 'flow_up'); G.toast('HOP EVERY LIT BOX'); } return; }
    run1.t -= dt;
    m.lamps.forEach((l, i) => {
      if (run1.on.has(i)) return;
      for (const p of G.players) if (p.vault && p.x > l.x - 6 && p.x < l.x + l.w + 6 && p.y > l.y - 6 && p.y < l.y + l.h + 6) { run1.on.add(i); thump(p, 'flow_up', run1.on.size); G.particles(l.x + l.w / 2, l.y + l.h / 2 - 34, 14, '#ffd36b', 190, 0.5, 3); shout(l.x + l.w / 2, l.y - 34, run1.on.size + ' of ' + m.lamps.length); break; }
    });
    const s = Math.ceil(run1.t); if (s <= 3 && s < run1.tick && s > 0) { run1.tick = s; thump(G.players[0], 'menu_move'); }
    if (run1.on.size === m.lamps.length) { m.done = 1; run1 = null; prize(m, room, 12 + tough() * 4, 'VAULT RUN DONE'); }
    else if (run1.t <= 0) { run1 = null; m.tries = Math.min(4, (m.tries || 0) + 1); m.wait = 1.5; thump(G.players[0], 'deny'); G.toast('DING. TOO SLOW. ONE MORE SECOND NEXT TIME'); }
  },
  // ---- the shy safe
  safe(m, dt, sw, room, run) {
    m.a = (m.a || 0) + dt; for (const p of sw) if (inSwing(p, m.x, m.y, m.r)) { spare(m).hit = 1; thump(m, 'hit'); if (!m.open) shout(m.x, m.y - 50, m.shut ? 'NO.' : 'NOT LIKE THAT'); }
    const t = spare(m); t.hit = Math.max(0, t.hit - dt * 4);
    if (m.open || m.shut) return;
    if (room.hurt && !room.cleared) { m.shut = 1; m.a = 0; thump(m, 'door'); shout(m.x, m.y - 50, 'I SAW THAT'); }
    else if (room.cleared) { m.open = 1; m.a = 0; prize(m, room, 14 + tough() * 4, 'NOT A SCRATCH. THE SAFE OPENS'); }
  },
  // ---- the stuck kettle
  kettle(m, dt, sw, room, run) {
    const t = spare(m); t.hit = Math.max(0, t.hit - dt * 3);
    for (const p of sw) if (inSwing(p, m.x, m.y, m.r)) {
      m.n--; t.hit = 1; t.dir = p.aim; thump(m, 'kill'); quake(m, 3); scatter(m.x, m.y, 'tin', 2, p.aim, 150); G.particles(m.x, m.y - 14, 8, '#e8f4f6', 140, 0.5, 4);
      shout(m.x, m.y - 40, ['', 'ONE MORE', 'BLUB'][m.n] || 'TWEEEEET');
      if (m.n <= 0) { m.gone = 1; run.kettle = { x: m.x, y: m.y, left: 2, cd: 1.2, t: 0, fought: room.cleared ? 0 : 1 }; thump(m, 'revive'); G.toast('THE KETTLE IS UP. IT HELPS FOR 2 FIGHTS'); }
      break;
    }
  },
};
// The kettle hovers behind whoever is nearest and spits steam at monsters. It belongs to both players.
function flyKettle(k, dt, room, run) {
  k.t = (k.t || 0) + dt; const up = G.players.filter(p => !p.downed), p = up[0] || G.players[0]; if (!p) return;
  if (k.left <= 0) { k.y -= (60 + k.t * 160) * dt; k.x += 40 * dt; if (k.t > 2.4) delete run.kettle; return; }
  if (!room.cleared) k.fought = 1; else if (k.fought) { k.fought = 0; k.left--; if (k.left <= 0) { k.t = 0; shout(k.x, k.y - 60, 'OUT OF WATER. BYE'); thump(k, 'heal'); return; } }
  const mx = up.length > 1 ? (up[0].x + up[1].x) / 2 : p.x, my = up.length > 1 ? (up[0].y + up[1].y) / 2 : p.y, gx = mx + Math.cos(k.t * 0.8) * 70, gy = my - 58 + Math.sin(k.t * 0.8) * 14, f = 1 - Math.exp(-4 * dt);
  k.x += (gx - k.x) * f; k.y += (gy - k.y) * f; k.kick = Math.max(0, (k.kick || 0) - dt * 5);
  if ((k.cd -= dt) <= 0) {
    k.cd = 0.15; const e = room.cleared ? null : G.nearestEnemy(k.x, k.y, 380);
    if (e && ray(k.x, k.y, Math.atan2(e.y - k.y, e.x - k.x), 400) > Math.hypot(e.x - k.x, e.y - k.y) - e.r) { k.cd = 0.6; k.kick = 1; k.face = e.x < k.x ? -1 : 1; puffs.push({ x: k.x, y: k.y, e, t: 0 }); thump(k, 'shoot_lobber'); }
  }
  for (let i = puffs.length - 1; i >= 0; i--) {
    const s = puffs[i], e = s.e; s.t += dt; if (e.dead || s.t > 1.2) { puffs.splice(i, 1); continue; }
    const dx = e.x - s.x, dy = e.y - s.y, D = Math.hypot(dx, dy) || 1, v = 520 * dt; if (D < e.r + v) { G.damageEnemy(e, 14 * diff().hp, null); G.particles(e.x, e.y - 10, 6, '#e8f4f6', 110, 0.4, 4); puffs.splice(i, 1); } else { s.x += dx / D * v; s.y += dy / D * v; }
  }
}

// ================================================================ breakables and small moments: drawings
// Each kind is painted once, at three times its size, the first time it comes into view.
const baked = new Map(), INK = '#0d1119';
function sprite(key, w, h, ox, oy, paint) {
  let s = baked.get(key); if (s) return s;
  const c = document.createElement('canvas'); c.width = w * 3; c.height = h * 3; const g = c.getContext('2d'); g.scale(3, 3); g.translate(ox, oy); g.lineJoin = g.lineCap = 'round'; paint(g);
  baked.set(key, s = { c, w, h, ox, oy }); return s;
}
const stamp = (ctx, s, x, y) => ctx.drawImage(s.c, x - s.ox, y - s.oy, s.w, s.h);
const poly = (g, pts, fill, line, lw = 1.3) => { g.beginPath(); pts.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y)); g.closePath(); if (fill) { g.fillStyle = fill; g.fill(); } if (line) { g.strokeStyle = line; g.lineWidth = lw; g.stroke(); } };
const lin = (g, x0, y0, x1, y1, ...stops) => { const l = g.createLinearGradient(x0, y0, x1, y1); stops.forEach((c, i) => l.addColorStop(i / (stops.length - 1), c)); return l; };
const oval = (g, x, y, a, b, fill, line, lw = 1.3) => { g.beginPath(); g.ellipse(x, y, a, b, 0, 0, TAU); if (fill) { g.fillStyle = fill; g.fill(); } if (line) { g.strokeStyle = line; g.lineWidth = lw; g.stroke(); } };
const stroke = (g, c, lw, ...pts) => { g.strokeStyle = c; g.lineWidth = lw; g.beginPath(); pts.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y)); g.stroke(); };
const shade = (g, a, b, y = 3) => { const s = g.createRadialGradient(0, 0, 1, 0, 0, 1); s.addColorStop(0, 'rgba(0,0,0,0.62)'); s.addColorStop(0.6, 'rgba(0,0,0,0.4)'); s.addColorStop(1, 'rgba(0,0,0,0)'); g.save(); g.translate(3, y); g.scale(a * 1.35, b * 1.5); g.fillStyle = s; g.beginPath(); g.arc(0, 0, 1, 0, TAU); g.fill(); g.restore(); };
// snow lying along the top of something flat
const drift = (g, x0, x1, y, d) => { const w = x1 - x0; g.beginPath(); g.moveTo(x0, y + d - 1); g.lineTo(x0 + 1, y); g.quadraticCurveTo(x0 + w * 0.3, y - 4, x0 + w * 0.62, y - 1); g.quadraticCurveTo(x0 + w * 0.8, y + 1, x0 + w * 0.74, y + d * 0.55); g.quadraticCurveTo(x0 + w * 0.5, y + d * 0.5, x0 + w * 0.42, y + d + 1.5); g.quadraticCurveTo(x0 + w * 0.2, y + d - 1.5, x0, y + d - 1); g.fillStyle = '#dde5e5'; g.fill(); stroke(g, '#f8fbfb', 1.1, [x0 + 2, y + 0.4], [x0 + w * 0.5, y - 0.8]); };
const ART = {
  // strapped cargo box; on the drowned floor it is sea-green and wears shells
  crate(g, v, sea, snow) {
    const w = [15, 14, 16][v], top = -[24, 21, 26][v], d = 11, wood = sea ? ['#6fa09c', '#4c7b7c', '#2c5255'] : ['#b48a58', '#8d6a43', '#5c4229'], dark = sea ? '#1c3a3e' : '#3d2b1a';
    shade(g, 17, 9); poly(g, [[-w, top + d], [w, top + d], [w, 6], [-w, 6]], lin(g, 0, top + d, 0, 6, wood[1], wood[2]), INK, 2);
    poly(g, [[-w + 1, top], [w - 1, top], [w, top + d], [-w, top + d]], lin(g, -w, top, w, top + d, wood[0], wood[1]), INK, 2);
    for (const x of [-w / 3, w / 3]) { stroke(g, dark, 1.1, [x, top + 1], [x, top + d]); stroke(g, dark, 1.1, [x, top + d], [x, 6]); }
    stroke(g, 'rgba(255,240,210,0.4)', 1, [-w + 1.5, top + d + 1], [w - 1.5, top + d + 1]);
    const st = sea ? ['#c8b98f', '#7d704f'] : ['#8d97a3', '#4a535f'];
    for (const s of [-1, 1]) { poly(g, [[s * w, top + d], [s * (w - 6), top + d], [s * w, top + d + 7]], st[0], INK, 1); poly(g, [[s * w, 6], [s * (w - 6), 6], [s * w, -1]], st[1], INK, 1); poly(g, [[s * (w - 1), top], [s * (w - 7), top], [s * (w - 0.6), top + 6]], st[0], INK, 1); }
    if (v === 0) { g.strokeStyle = sea ? '#d8ecd9' : '#ffcf6b'; g.lineWidth = 1.7; g.beginPath(); for (let i = 0; i <= 6; i++) { const a = i * TAU / 6; g.lineTo(Math.cos(a) * 4.6, -3.5 + Math.sin(a) * 4.6); } g.stroke(); oval(g, 0, -3.5, 1.4, 1.4, g.strokeStyle); }
    if (v === 1) { stroke(g, st[0], 3, [-w, -3], [w, -3]); stroke(g, st[1], 1, [-w, -1.4], [w, -1.4]); }
    if (v === 2) { stroke(g, dark, 1.6, [-w / 3 + 1, -11], [w / 3 - 1, 4]); stroke(g, dark, 1.6, [w / 3 - 1, -11], [-w / 3 + 1, 4]); }
    if (sea) for (const [x, y, r] of [[-w + 3, 2, 3], [-w + 7, 4, 2.2], [w - 5, top + 5, 2.8], [w - 1, top + 9, 2]]) { oval(g, x, y, r, r * 0.9, '#e2d6b8', '#6b5f45', 0.9); oval(g, x, y - 0.3, r * 0.4, r * 0.35, '#4b4334'); }
    else if (snow) drift(g, -w + 1, w - 1, top + 1, d);
    else if (v) { g.strokeStyle = '#4f8a4c'; g.lineWidth = 1.8; g.beginPath(); g.moveTo(w, 5); g.bezierCurveTo(w - 4, -4, w - 9, 0, w - 9, top + 12); g.stroke(); for (const [x, y] of [[w - 4, -1], [w - 8, -5], [w - 9, top + 13]]) oval(g, x, y, 2.6, 1.6, '#7dbb62', '#2c5230', 0.8); }
  },
  // root pod: a ribbed bulb held in curled leaves, lit from the inside
  pod(g, v) {
    shade(g, 15, 8); const r = 11 + v * 0.7;
    for (const [a, l] of [[-2.7, 15], [-0.45, 15], [2.75, 14], [0.4, 14]]) { g.strokeStyle = '#2f5a35'; g.lineWidth = 3.6; g.beginPath(); g.moveTo(0, 3); g.quadraticCurveTo(Math.cos(a) * 9, 6, Math.cos(a) * l, 3 + Math.sin(a) * 5); g.stroke(); }
    const b = g.createRadialGradient(-4, -16, 1, 0, -9, r * 1.35); b.addColorStop(0, '#e6f6a8'); b.addColorStop(0.35, '#9ccb63'); b.addColorStop(0.8, '#4d8a4a'); b.addColorStop(1, '#234a31');
    g.beginPath(); g.moveTo(0, -27 - v); g.bezierCurveTo(r * 0.9, -24, r * 1.35, -4, 0, 5); g.bezierCurveTo(-r * 1.35, -4, -r * 0.9, -24, 0, -27 - v); g.fillStyle = b; g.fill(); g.strokeStyle = INK; g.lineWidth = 1.8; g.stroke();
    g.strokeStyle = 'rgba(25,64,38,0.8)'; g.lineWidth = 1.1; for (const k of [-0.62, 0.62]) { g.beginPath(); g.moveTo(0, -25); g.quadraticCurveTo(r * k * 1.7, -10, 0, 4); g.stroke(); }
    g.fillStyle = '#ffe08a'; g.beginPath(); g.moveTo(0, -22); g.quadraticCurveTo(3.4, -10, 0, 0); g.quadraticCurveTo(-3.4, -10, 0, -22); g.fill();
    for (const s of [-1, 1]) { g.beginPath(); g.moveTo(s * 2, 5); g.quadraticCurveTo(s * 15, 3, s * 13, -11); g.quadraticCurveTo(s * 7, -4, s * 2, 5); g.fillStyle = s < 0 ? '#69a657' : '#3f7a45'; g.fill(); g.strokeStyle = INK; g.lineWidth = 1.2; g.stroke(); }
    stroke(g, '#c8a15c', 2, [0, -27 - v], [2, -31 - v]);
  },
  // sun-glass clump: faceted prisms on a bit of rock
  crystal(g, v) {
    shade(g, 16, 8); poly(g, [[-14, 3], [-10, -3], [9, -4], [14, 2], [8, 7], [-8, 7]], '#7b5a49', INK, 1.6);
    const P = [[-7, 0, 5, 17, -0.42], [8, 1, 5, 15, 0.45], [1, -1, 7, 27, v ? 0.08 : -0.08], [-3, 4, 4.4, 14, -0.16], [6, 5, 3.6, 10, 0.24]];
    for (const [x, y, w, h, a] of P) {
      g.save(); g.translate(x, y); g.rotate(a); poly(g, [[-w / 2, 0], [-w / 2, -h * 0.7], [-w * 0.05, -h], [w / 2, -h * 0.66], [w / 2, 0]], null, INK, 2.2);
      poly(g, [[-w / 2, 0], [-w / 2, -h * 0.7], [-w * 0.05, -h], [0.2, 0]], lin(g, 0, -h, 0, 0, '#fff6d6', '#ffcf7c', '#d98945')); poly(g, [[0.2, 0], [-w * 0.05, -h], [w / 2, -h * 0.66], [w / 2, 0]], lin(g, 0, -h, 0, 0, '#ffd998', '#d0823f', '#8b4a2b'));
      stroke(g, 'rgba(255,255,255,0.9)', 0.9, [-w / 2 + 0.9, -h * 0.66], [-w / 2 + 0.9, -h * 0.2]); g.restore();
    }
  },
  // a jar of bottled daylight
  jar(g, v) {
    shade(g, 12, 7); const w = 9 + v * 0.6;
    g.beginPath(); g.moveTo(-5, -20); g.bezierCurveTo(-w - 2, -17, -w - 1, 5, -6, 6); g.lineTo(6, 6); g.bezierCurveTo(w + 1, 5, w + 2, -17, 5, -20); g.closePath(); g.fillStyle = 'rgba(150,196,190,0.55)'; g.fill();
    g.save(); g.clip(); g.fillStyle = lin(g, 0, -12, 0, 6, '#ffe89a', '#ffb52e', '#d9771c'); g.fillRect(-14, -11, 28, 18); oval(g, 0, -11, w, 2.3, '#fff4c0'); for (const [x, y, r] of [[-3, -4, 1.4], [3, 0, 1], [2, -7, 0.9]]) oval(g, x, y, r, r, '#fff8dc'); g.restore();
    g.strokeStyle = INK; g.lineWidth = 1.7; g.stroke(); stroke(g, 'rgba(255,255,255,0.85)', 1.6, [-w + 2.4, -13], [-w + 2.2, -2]);
    poly(g, [[-5, -20], [-5.6, -25], [5.6, -25], [5, -20]], '#a77a4b', INK, 1.4); oval(g, 0, -25, 5.6, 2, '#c99a65', INK, 1.2); stroke(g, '#7c5733', 1.2, [-5, -21.5], [5, -21.5]);
  },
  // clay urn with a painted wave
  urn(g, v) {
    shade(g, 13, 7.5); const w = 11 + v * 0.6, c = [['#e0a478', '#b86f4a', '#6f3d2c'], ['#cdb08c', '#94765a', '#584234'], ['#d98f70', '#a45743', '#5c2c28']][v];
    for (const s of [-1, 1]) { g.strokeStyle = INK; g.lineWidth = 4; g.beginPath(); g.moveTo(s * 5, -23); g.quadraticCurveTo(s * 14, -24, s * (w - 1), -13); g.stroke(); g.strokeStyle = c[1]; g.lineWidth = 2; g.stroke(); }
    g.beginPath(); g.moveTo(-4, -22); g.bezierCurveTo(-w - 4, -17, -w, 2, -5, 7); g.lineTo(5, 7); g.bezierCurveTo(w, 2, w + 4, -17, 4, -22); g.closePath(); g.fillStyle = lin(g, -w, 0, w, 0, c[0], c[1], c[2]); g.fill();
    g.save(); g.clip(); g.strokeStyle = '#3a9298'; g.lineWidth = 2.4; g.beginPath(); for (let x = -14; x <= 14; x++) g.lineTo(x, -9 + Math.sin(x * 0.95) * 2.2); g.stroke(); g.strokeStyle = 'rgba(40,20,16,0.55)'; g.lineWidth = 1; for (const y of [-14, -4]) { g.beginPath(); g.ellipse(0, y, 15, 2.4, 0, 0, Math.PI); g.stroke(); } g.restore();
    g.strokeStyle = INK; g.lineWidth = 1.7; g.stroke(); oval(g, 0, -23, 6, 2.6, c[1], INK, 1.5); oval(g, 0, -23, 3.8, 1.4, '#1c1214'); stroke(g, 'rgba(255,235,210,0.55)', 1.5, [-w + 2.5, -13], [-w + 3.5, -4]);
    if (v === 1) for (const [x, y] of [[6, 4], [8, 1], [3, 5]]) oval(g, x, y, 2.4, 1.7, '#5e9b72', '#234a3a', 0.7);
  },
  // dented tub of rejected parts under a cap of snow
  bin(g, v) {
    shade(g, 14, 8); const w = 12 + v * 0.7, c = [['#8b979a', '#667174', '#3c4447'], ['#a9694a', '#7f4c33', '#4a2c1f'], ['#7c8889', '#59645f', '#343b38']][v];
    poly(g, [[-w, -18], [w, -18], [w - 2.5, 6], [-w + 2.5, 6]], lin(g, -w, 0, w, 0, c[0], c[1], c[2]), INK, 2); for (const y of [-12, -3]) { stroke(g, 'rgba(0,0,0,0.35)', 1.6, [-w + 1.5, y], [w - 1.5, y]); stroke(g, 'rgba(255,255,255,0.2)', 0.9, [-w + 1.5, y + 1.5], [w - 1.5, y + 1.5]); }
    oval(g, 0, -18, w, 5, c[1], INK, 1.8); oval(g, 0, -18, w - 2.5, 3.4, '#15191a');
    // half a cog and a bent bracket stick out of the scrap
    g.save(); g.beginPath(); g.rect(-20, -40, 40, 23.5); g.clip(); g.beginPath(); for (let i = 0; i < 32; i++) { const a = i * TAU / 32 + 0.1, r = i % 4 < 2 ? 9.4 : 6.8; g.lineTo(-3 + Math.cos(a) * r, -18 + Math.sin(a) * r); } g.closePath(); g.fillStyle = v === 1 ? '#7f8b8e' : '#9b5b3b'; g.fill(); g.strokeStyle = INK; g.lineWidth = 1.7; g.stroke(); oval(g, -3, -18.5, 2.8, 2.8, '#15191a'); g.restore();
    poly(g, [[4, -17], [4.5, -25], [10.5, -24], [10, -21], [7.4, -21.4], [7, -16.5]], '#8f9b9e', INK, 1.4);
    g.beginPath(); g.moveTo(-w + 1.5, -18); g.quadraticCurveTo(-w * 0.6, -14, 0, -13.8); g.quadraticCurveTo(w * 0.5, -13.8, w - 3, -15.6); g.lineTo(w - 4, -11.5); g.quadraticCurveTo(w * 0.3, -9.5, 0, -11.2); g.quadraticCurveTo(-w * 0.5, -8.6, -w + 2, -13); g.closePath(); g.fillStyle = '#dde5e5'; g.fill();
    if (v !== 1) poly(g, [[w - 6, -6], [w - 2.6, -7], [w - 3.6, 2], [w - 6.5, 3]], '#8a5236');
  },
  // cable reel lying on its side, half unwound
  spool(g, v) {
    shade(g, 16, 8); const w = 14; oval(g, 0, 1, w, 6, '#6b543a', INK, 2); poly(g, [[-9, -14], [9, -14], [9, 0], [-9, 0]], lin(g, -9, 0, 9, 0, '#5a6467', '#3b4346', '#22282a'), INK, 1.6);
    for (let y = -11; y < 1; y += 2.6) { g.strokeStyle = 'rgba(10,12,13,0.7)'; g.lineWidth = 1; g.beginPath(); g.ellipse(0, y, 9, 2.4, 0, 0, Math.PI); g.stroke(); }
    g.beginPath(); g.ellipse(0, -16, w, 6.4, 0, 0, TAU); g.moveTo(w, -16); g.lineTo(w, -13); g.ellipse(0, -13, w, 6.4, 0, 0, Math.PI); g.lineTo(-w, -16); g.fillStyle = '#7a6143'; g.fill(); g.strokeStyle = INK; g.lineWidth = 1.8; g.stroke(); oval(g, 0, -16, w, 6.4, lin(g, -w, -20, w, -12, '#bca27c', '#8c7251'), INK, 1.8);
    for (const x of [-6, 0, 6]) stroke(g, 'rgba(60,42,24,0.6)', 1, [x, -21.4 + Math.abs(x) * 0.12], [x, -10.8 - Math.abs(x) * 0.12]); oval(g, 0, -16, 3.2, 1.7, '#16191a', '#4d3b28', 1);
    if (v) { g.beginPath(); g.moveTo(-w + 1, -17); g.quadraticCurveTo(-8, -23.5, 1, -21.6); g.quadraticCurveTo(-1, -17, -7, -15.6); g.quadraticCurveTo(-11, -14.6, -w + 1, -17); g.fillStyle = '#dfe6e6'; g.fill(); }
    if (v < 2) { g.strokeStyle = INK; g.lineWidth = 3.6; g.beginPath(); g.moveTo(8, -3); g.bezierCurveTo(18, -3, 11, 7, 20, 5); g.stroke(); g.strokeStyle = '#5a6467'; g.lineWidth = 1.8; g.stroke(); }
  },
  // fuel can: the one round red thing on every floor, with a yellow flame on it
  can(g) {
    shade(g, 14, 8); const w = 10.5;
    g.beginPath(); g.moveTo(-w, -19); g.lineTo(-w, 3); g.ellipse(0, 3, w, 4.4, 0, Math.PI, 0, true); g.lineTo(w, -19); g.closePath(); g.fillStyle = lin(g, -w, 0, w, 0, '#ff8a5e', '#e8482a', '#c43320', '#7a1b13'); g.fill(); g.strokeStyle = INK; g.lineWidth = 2; g.stroke();
    g.save(); g.clip(); for (const y of [-15.5, 0.5]) { g.strokeStyle = '#3a1010'; g.lineWidth = 3.4; g.beginPath(); g.ellipse(0, y, w + 1, 4.4, 0, 0, Math.PI); g.stroke(); g.strokeStyle = '#ffc24a'; g.lineWidth = 1.8; g.stroke(); } g.restore();
    g.fillStyle = '#ffd34d'; g.strokeStyle = '#4c1009'; g.lineWidth = 1; g.beginPath(); g.moveTo(0.5, -13); g.bezierCurveTo(6, -8, 5.5, -1, 0, 0.4); g.bezierCurveTo(-6, -1, -4.5, -6, -2.4, -8); g.bezierCurveTo(-1.5, -6.5, -0.5, -8, 0.5, -13); g.fill(); g.stroke();
    oval(g, 0, -19, w, 4.4, lin(g, -w, 0, w, 0, '#ffae86', '#d84a2e', '#a02a1b'), INK, 1.8); oval(g, 0, -19, w - 3, 2.7, '#8d2318', '#5a130d', 1); poly(g, [[-3, -20], [-3, -26], [3, -26], [3, -20]], '#59606b', INK, 1.4); oval(g, 0, -26, 3, 1.3, '#a9b2bd', INK, 1);
  },
};
const propSprite = (q, floor) => { const sea = q.k === 'crate' && floor === 2, snow = q.k === 'crate' && floor === 3, v = q.v % 3; return sprite(q.k + v + (sea ? 's' : snow ? 'n' : ''), 56, 60, 28, 44, g => ART[q.k](g, v, sea, snow)); };
const litter = (kind, v) => sprite('litter' + kind + v, 60, 40, 30, 20, g => { let s = 7 + v * 31; const R = () => (s = s * 16807 % 2147483647) / 2147483647; oval(g, 0, 2, 17, 8, 'rgba(0,0,0,0.22)'); if (kind === 'can') { const k = g.createRadialGradient(0, 0, 2, 0, 0, 20); k.addColorStop(0, 'rgba(10,6,4,0.75)'); k.addColorStop(1, 'rgba(10,6,4,0)'); g.fillStyle = k; g.beginPath(); g.ellipse(0, 1, 27, 18, 0, 0, TAU); g.fill(); } for (let i = 0; i < 9; i++) { const [c, d, b] = BITS[kind][i % 3]; g.save(); g.translate((R() - 0.5) * 36, (R() - 0.5) * 16 + 2); g.rotate(R() * TAU); g.scale(0.9, 0.7); bitShape(g, b, c, d); g.restore(); } });
function bitShape(g, s, c, d) {
  if (s === 'plank') poly(g, [[-6, -1.8], [5, -2.2], [7, 0.5], [4, 2], [-6, 1.6]], c, d, 1); else if (s === 'corner') poly(g, [[-4, -4], [4, -4], [4, -1.4], [-1.4, -1.4], [-1.4, 4], [-4, 4]], c, d, 1);
  else if (s === 'shard') poly(g, [[-2, -6], [2.4, -2], [1, 5], [-2.4, 2]], c, d, 0.9); else if (s === 'seed') oval(g, 0, 0, 3, 2, c, d, 0.9); else if (s === 'shell') oval(g, 0, 0, 2.6, 2.3, c, d, 0.9);
  else if (s === 'petal') { g.beginPath(); g.moveTo(-7, 0); g.quadraticCurveTo(0, -6, 7, 0); g.quadraticCurveTo(0, 3, -7, 0); g.fillStyle = c; g.fill(); g.strokeStyle = d; g.lineWidth = 1; g.stroke(); }
  else poly(g, [[-5, -3], [2, -5], [6, 0], [1, 4], [-4, 3]], c, d, 1);
}
const inView = (x, y, m = 70) => { const c = G.cam; return !c || x > c.x - m && x < c.x + (G.VW || 960) + m && y > c.y - m && y < c.y + 640 + m; };

HZ.props = {
  name: 'Loose things', init() { pump(); }, update() { pump(); },
  draw(ctx, h, t) {
    pump(); const m = h.m;
    for (const q of h.list) {
      if (!inView(q.x, q.y)) continue;
      if (q.b) { stamp(ctx, litter(q.k === 'crate' && h.floor === 2 ? 'crate2' : q.k, q.v % 3), q.x, q.y); continue; }
      const T0 = spare(q), sx = T0.hit > 0 ? Math.sin(T0.hit * 22) * 3 * T0.hit : 0; let sq = T0.hit * 0.08;
      if (q.k === 'can') {
        const k = q.f !== undefined ? 1 - q.f / q.ft : 0;
        if (k) { warnDisc(ctx, q.x, q.y, CAN_R, k, t); sq = Math.sin(t * (20 + 40 * k)) * 0.07 * k - 0.1 * k; } else { ctx.strokeStyle = A(HOT, 0.32 + 0.14 * Math.sin(t * 3 + q.x)); ctx.lineWidth = 2; ctx.setLineDash([7, 6]); ctx.lineDashOffset = -t * 8; ctx.beginPath(); ctx.ellipse(q.x, q.y + 3, 21, 13, 0, 0, TAU); ctx.stroke(); ctx.setLineDash([]); }
      }
      ctx.save(); ctx.translate(q.x + sx, q.y); ctx.scale(1 + sq, 1 - sq); stamp(ctx, propSprite(q, h.floor), 0, 0);
      if (q.n < PROPS[q.k].n) { ctx.strokeStyle = 'rgba(12,10,14,0.9)'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(-7, -17); ctx.lineTo(-2, -11); ctx.lineTo(-5, -6); ctx.lineTo(1, -1); ctx.moveTo(-2, -11); ctx.lineTo(5, -13); ctx.stroke(); }
      ctx.restore();
    }
    for (const b of bits) { if (!inView(b.x, b.y)) continue; const a = Math.min(1, (5 - b.t) / 1.2); if (b.z > 1) { ctx.fillStyle = 'rgba(0,0,0,0.3)'; ctx.beginPath(); ctx.ellipse(b.x, b.y + 2, 4 * b.k, 2 * b.k, 0, 0, TAU); ctx.fill(); } ctx.save(); ctx.globalAlpha = a; ctx.translate(b.x, b.y - b.z); ctx.rotate(b.a); ctx.scale(b.k, b.k * 0.85); bitShape(ctx, b.s, b.c, b.d); ctx.restore(); }
    if (m && !m.gone && inView(m.x, m.y, 120)) FACE[m.k](ctx, m, t);
  },
};
const FACE = {
  // a brass stopwatch on a short post
  run(ctx, m, t) {
    const on = G.room.cleared && !m.done, busy = !!run1;
    if (on && !busy) { ctx.strokeStyle = A('#ffd36b', 0.4 + 0.25 * Math.sin(t * 4)); ctx.lineWidth = 2.5; ctx.beginPath(); ctx.ellipse(m.x, m.y + 2, 26 + Math.sin(t * 4) * 2, 16, 0, 0, TAU); ctx.stroke(); }
    stamp(ctx, sprite('post', 60, 76, 30, 62, g => {
      shade(g, 14, 8); poly(g, [[-11, 6], [-8, -2], [8, -2], [11, 6]], '#5a6470', INK, 1.8); poly(g, [[-3, -2], [-3, -24], [3, -24], [3, -2]], lin(g, -3, 0, 3, 0, '#b9c3cd', '#5b6570'), INK, 1.6);
      poly(g, [[-3.5, -52], [3.5, -52], [3.5, -58], [-3.5, -58]], '#c98f35', INK, 1.4); oval(g, 0, -36, 17, 17, lin(g, -15, -50, 15, -22, '#ffe0a0', '#d79a3c', '#7b4e1b'), INK, 2); oval(g, 0, -36, 12.6, 12.6, '#f4ead2', '#6b4418', 1.4);
      for (let i = 0; i < 12; i++) { const a = i * TAU / 12, r = i % 3 ? 10.6 : 9.2; stroke(g, '#4a3a28', i % 3 ? 0.9 : 1.6, [Math.cos(a) * r, -36 + Math.sin(a) * r], [Math.cos(a) * 11.8, -36 + Math.sin(a) * 11.8]); }
    }), m.x, m.y);
    const k = busy ? Math.max(0, run1.t / run1.max) : m.done ? 0 : 1, a = -Math.PI / 2 + (busy ? (1 - k) * TAU : on ? Math.sin(t * 2) * 0.25 : 0);
    if (busy) { ctx.fillStyle = A(k < 0.3 ? '#e8482a' : '#59a86a', 0.55); ctx.beginPath(); ctx.moveTo(m.x, m.y - 36); ctx.arc(m.x, m.y - 36, 11.5, a, -Math.PI / 2 + TAU); ctx.fill(); }
    ctx.strokeStyle = '#c43320'; ctx.lineWidth = 2; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(m.x, m.y - 36); ctx.lineTo(m.x + Math.cos(a) * 9.5, m.y - 36 + Math.sin(a) * 9.5); ctx.stroke();
  },
  // a squat safe with one shy eye
  safe(ctx, m, t) {
    const T0 = spare(m), k = Math.min(1, (m.a || 0) * 3), wob = T0.hit > 0 ? Math.sin(T0.hit * 26) * 3 * T0.hit : 0, x = m.x + wob, y = m.y;
    stamp(ctx, sprite('safe', 72, 72, 36, 54, g => {
      shade(g, 23, 12, 5); for (const s of [-1, 1]) poly(g, [[s * 17, 6], [s * 10, 6], [s * 11, 11], [s * 16, 11]], '#343c47', INK, 1.5);
      poly(g, [[-21, -24], [21, -24], [21, 7], [-21, 7]], lin(g, 0, -24, 0, 7, '#5f7f8e', '#35505f'), INK, 2.4); poly(g, [[-19, -38], [19, -38], [21, -24], [-21, -24]], lin(g, 0, -38, 0, -24, '#a3c1c9', '#6f909d'), INK, 2.4);
      for (const [a, b] of [[-17, -20], [17, -20], [-17, 3], [17, 3]]) oval(g, a, b, 2, 2, '#c9d8dc', '#1f2f38', 0.9); stroke(g, 'rgba(255,255,255,0.45)', 1.2, [-20, -22.6], [20, -22.6]);
      poly(g, [[-8, -31], [8, -31], [6.5, -34.5], [-6.5, -34.5]], '#24323b', INK, 1); oval(g, 0, -9, 12.5, 12.5, '#22313b', INK, 2);
    }), x, y);
    if (m.open) {                                                        // the door hangs open on the left, gold light inside
      oval(ctx, x, y - 9, 11, 11, '#4a3210'); const g = ctx.createRadialGradient(x, y - 9, 1, x, y - 9, 11); g.addColorStop(0, '#ffe9a6'); g.addColorStop(1, 'rgba(216,140,40,0.35)'); ctx.fillStyle = g; circle(ctx, x, y - 9, 11); ctx.fill();
      const w = 12.5 * (1 - 0.72 * k); oval(ctx, x - 12 - 11 * k, y - 9, Math.max(3, w), 12.5, '#7797a3', INK, 2); oval(ctx, x - 12 - 11 * k, y - 9, Math.max(1.5, w * 0.6), 8, '#a9c4cc', '#2a3d47', 1.2); return;
    }
    const p = G.target({ x, y }), a = Math.atan2(p.y - y, p.x - x), shut = m.shut ? k : 0, blink = !m.shut && Math.sin(t * 0.9 + m.x) > 0.985 ? 1 : 0, lid = Math.max(shut, blink, G.room.cleared ? 0 : 0.12);
    oval(ctx, x, y - 9, 10, 10, m.shut ? '#5d6a70' : '#eafcf0'); if (lid < 0.95) { oval(ctx, x + Math.cos(a) * 3.6, y - 9 + Math.sin(a) * 3, 5.4, 5.4, '#37b27c', '#12402f', 1); oval(ctx, x + Math.cos(a) * 4.6, y - 9 + Math.sin(a) * 3.8, 2.4, 2.4, '#071812'); oval(ctx, x + Math.cos(a) * 3.6 - 2, y - 11.4 + Math.sin(a) * 3, 1.3, 1.3, '#ffffff'); }
    ctx.save(); circle(ctx, x, y - 9, 10.4); ctx.clip(); ctx.fillStyle = '#7797a3'; ctx.fillRect(x - 11, y - 20, 22, 11.5 * lid); ctx.fillRect(x - 11, y + 2 - 11.5 * lid, 22, 11.5 * lid); if (lid > 0.9) stroke(ctx, INK, 1.8, [x - 9, y - 9], [x, y - 7], [x + 9, y - 9]); ctx.restore();
    oval(ctx, x, y - 9, 10.4, 10.4, null, '#0d1119', 1.6);
  },
  kettle(ctx, m, t) {
    const T0 = spare(m), w = T0.hit > 0 ? Math.sin(T0.hit * 24) * 0.25 * T0.hit : 0;
    if (Math.sin(t * 1.4 + m.x) > 0.93) G.particles(m.x + 15, m.y - 18, 1, '#cfdde0', 26, 0.6, 3);
    ctx.save(); ctx.translate(m.x, m.y); ctx.rotate(-0.3 + w); drawKettle(ctx, t, { off: 1, dents: 3 - m.n }); ctx.restore();
  },
};
// the ship's tea kettle, feet at (0, 0): round belly, spout, two lamp eyes, a rotor on the lid
function drawKettle(ctx, t, o) {
  if (o.off) stamp(ctx, sprite('kshade', 60, 30, 30, 15, g => shade(g, 17, 8)), 0, 1);
  stamp(ctx, sprite('kettle', 72, 64, 36, 52, g => {
    g.strokeStyle = INK; g.lineWidth = 6.4; g.beginPath(); g.moveTo(-10, -10); g.quadraticCurveTo(-25, -14, -21, -26); g.stroke(); g.strokeStyle = '#6d4a30'; g.lineWidth = 3.8; g.stroke();
    poly(g, [[9, -6], [24, -21], [28, -18], [13, 1]], lin(g, 10, -20, 24, 0, '#f2c98f', '#a8652f'), INK, 1.8);
    g.beginPath(); g.moveTo(-9, -26); g.bezierCurveTo(-21, -20, -19, 2, -11, 4); g.lineTo(11, 4); g.bezierCurveTo(19, 2, 21, -20, 9, -26); g.closePath(); const b = g.createRadialGradient(-6, -19, 2, 0, -10, 22); b.addColorStop(0, '#ffe3b5'); b.addColorStop(0.4, '#e09a55'); b.addColorStop(0.85, '#a35a2c'); b.addColorStop(1, '#5f3219'); g.fillStyle = b; g.fill(); g.strokeStyle = INK; g.lineWidth = 2; g.stroke();
    g.strokeStyle = 'rgba(80,36,14,0.7)'; g.lineWidth = 1.2; g.beginPath(); g.ellipse(0, 0, 15, 3, 0, 0, Math.PI); g.stroke(); oval(g, 0, -26, 10, 3.4, '#c98244', INK, 1.6); poly(g, [[-2, -28], [-2, -34], [2, -34], [2, -28]], '#8b97a3', INK, 1.3); poly(g, [[-13, -17], [12, -17], [13, -8], [-14, -8]], '#2a1c18', INK, 1.2);
  }), 0, 0);
  for (const x of [-6, 5]) { if (o.off) stroke(ctx, '#8b6a55', 1.6, [x - 2.4, -12.5], [x + 2.4, -12.5]); else { oval(ctx, x + (o.look || 0), -12.5, 2.9, 3.2 * (Math.sin(t * 1.3) > 0.98 ? 0.15 : 1), '#ffe07a'); } }
  for (let i = 0; i < (o.dents || 0); i++) oval(ctx, -9 + i * 9, -3 - i * 2, 3, 2, 'rgba(60,25,8,0.45)');
  const r = o.off ? 1 : Math.cos(t * 34); ctx.lineCap = 'round'; ctx.strokeStyle = INK; ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(-19 * r, -35); ctx.lineTo(19 * r, -35); ctx.stroke(); ctx.strokeStyle = '#c3ccd5'; ctx.lineWidth = 2.6; ctx.stroke();
  if (!o.off) oval(ctx, 0, -35, 20, 4.4, 'rgba(210,226,235,0.16)', 'rgba(210,226,235,0.35)', 0.8); oval(ctx, 0, -35, 2.4, 2, '#e8edf2', INK, 1);
}
// a small steel plate with two bolts, for the few words a moment needs
function plate(ctx, x, y, a, b) {
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = '700 15px Rajdhani, system-ui, sans-serif'; const wa = ctx.measureText(a).width; ctx.font = '600 13px Rajdhani, system-ui, sans-serif'; const w = Math.max(wa, ctx.measureText(b).width) / 2 + 20, h = 21;
  if (G.cam) { x = Math.max(G.cam.x + w + 8, Math.min(G.cam.x + 952 - w, x)); y = Math.max(G.cam.y + h + 8, y); }
  poly(ctx, [[x - w + 5, y - h], [x + w - 5, y - h], [x + w, y - h + 5], [x + w, y + h - 5], [x + w - 5, y + h], [x - w + 5, y + h], [x - w, y + h - 5], [x - w, y - h + 5]], lin(ctx, 0, y - h, 0, y + h, 'rgba(66,74,84,0.95)', 'rgba(36,42,50,0.95)'), '#0d1119', 2); stroke(ctx, 'rgba(255,255,255,0.22)', 1, [x - w + 6, y - h + 2], [x + w - 6, y - h + 2]);
  for (const s of [-1, 1]) { oval(ctx, x + s * (w - 8), y, 3, 3, '#aab4be', '#20262d', 1); stroke(ctx, '#3b434c', 1, [x + s * (w - 8) - 1.8, y - 1], [x + s * (w - 8) + 1.8, y + 1]); }
  ctx.fillStyle = '#ffd98c'; ctx.font = '700 15px Rajdhani, system-ui, sans-serif'; ctx.fillText(a, x, y - 8); ctx.fillStyle = '#e4e9ee'; ctx.font = '600 13px Rajdhani, system-ui, sans-serif'; ctx.fillText(b, x, y + 9);
}
// Above blocks and light: can glow, lamps on boxes, the kettle in flight, signs.
function drawTop(ctx) {
  const room = G.room, run = G.run, c = carrier(room); if (!c || !run) return; const t = run.time, m = c.m, by = (q, d) => G.players.some(p => !p.downed && Math.hypot(p.x - q.x, p.y - q.y) < d);
  for (const h of room.hazards) if (h.type === 'press') HZ.press.top(ctx, h);
  ctx.globalCompositeOperation = 'lighter'; const sp = sprite('canglow', 80, 80, 40, 40, g => glow(g, 0, 0, 40, '#ff7a35', 0.75));
  for (const q of c.list) if (q.k === 'can' && !q.b && inView(q.x, q.y)) { ctx.globalAlpha = q.f !== undefined ? 0.75 + 0.25 * Math.sin(t * 40) : 0.42 + 0.14 * Math.sin(t * 3 + q.x); stamp(ctx, sp, q.x, q.y - 12); if (q.f !== undefined) { ctx.globalAlpha = 1; const a = t * 30; for (let i = 0; i < 5; i++) stroke(ctx, i % 2 ? '#fff3c4' : HOT2, 1.6, [q.x, q.y - 27], [q.x + Math.cos(a + i * 1.26) * rand(5, 11), q.y - 27 + Math.sin(a + i * 1.26) * rand(5, 11)]); } }
  ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  if (m && m.k === 'run' && room.cleared && !m.done) {
    if (run1) {
      const k = Math.max(0, run1.t / run1.max), col = k < 0.3 ? '#ff6a4a' : '#ffd36b';
      m.lamps.forEach((l, i) => {
        const x = l.x + l.w / 2, y = l.y + l.h / 2 - 22, on = run1.on.has(i);
        if (!inView(x, y, -34)) { if (!on && G.cam) { const px = Math.max(G.cam.x + 34, Math.min(G.cam.x + 926, x)), py = Math.max(G.cam.y + 128, Math.min(G.cam.y + 560, y)), a = Math.atan2(y - py, x - px); ctx.save(); ctx.translate(px, py); ctx.rotate(a); poly(ctx, [[15, 0], [-7, -10], [-2, 0], [-7, 10]], col, INK, 2.5); ctx.restore(); } return; }
        ctx.strokeStyle = A(on ? '#7be08e' : col, on ? 0.5 : 0.75 + 0.25 * Math.sin(t * 7)); ctx.lineWidth = 3; ctx.strokeRect(l.x + 2, l.y - 20, l.w - 4, l.h - 4);
        const bob = on ? 0 : Math.sin(t * 5 + i) * 2.5; glow(ctx, x, y - 16 + bob, 34, on ? '#7be08e' : col, 0.5); poly(ctx, [[x - 3, y], [x + 3, y], [x + 2, y - 8], [x - 2, y - 8]], '#59636f', INK, 1.4); circle(ctx, x, y - 17 + bob * 0.3, 9); ctx.fillStyle = on ? '#4bb866' : '#fff2c0'; ctx.fill(); ctx.strokeStyle = INK; ctx.lineWidth = 2; ctx.stroke();
        if (on) stroke(ctx, '#f2fff4', 2.6, [x - 4, y - 17], [x - 1, y - 13.5], [x + 5, y - 21]); else { ctx.strokeStyle = col; ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(x, y - 17 + bob * 0.3, 14, -Math.PI / 2, -Math.PI / 2 + TAU * k); ctx.stroke(); }
      });
      for (const p of G.players) if (!p.downed) { ctx.font = '700 20px Rajdhani, system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.lineWidth = 4; ctx.strokeStyle = INK; ctx.strokeText(run1.t.toFixed(1), p.x, p.y - 78); ctx.fillStyle = col; ctx.fillText(run1.t.toFixed(1), p.x, p.y - 78); }
    } else if (by(m, 190)) plate(ctx, m.x, m.y - 88, 'VAULT RUN', 'Touch the watch, then hop every lit box');
  }
  if (m && m.k === 'safe' && !m.open && !m.shut && (by(m, 170) || run.time - (room.t0 || 0) < 4)) plate(ctx, m.x, m.y - 66, 'SHY SAFE', 'Opens if nobody gets hit');
  if (m && m.k === 'kettle' && !m.gone && by(m, 170)) plate(ctx, m.x, m.y - 70, "THE SHIP'S KETTLE", 'Stuck. Give it ' + ['', 'one more whack', 'two more whacks', 'three good whacks'][m.n] + ' (melee)');
  const k = run.kettle; if (!k) return;
  for (const s of puffs) { glow(ctx, s.x, s.y - 14, 13, '#e8f6fa', 0.85); circle(ctx, s.x, s.y - 14, 4.5); ctx.fillStyle = '#ffffff'; ctx.fill(); }
  oval(ctx, k.x, k.y + 4, 11, 5, 'rgba(0,0,0,0.3)'); ctx.save(); ctx.translate(k.x, k.y - 26 + Math.sin(t * 3) * 3); ctx.rotate(Math.sin(t * 2.1) * 0.07 - (k.kick || 0) * 0.3 * (k.face || 1)); ctx.scale((k.face || 1) * 0.86, 0.86); drawKettle(ctx, t, { look: 1 }); ctx.restore();
}

// Clear floor for something as big as a chest, away from doors, blocks, hazards and breakables; null when the room has none.
function clearSpot(r, q = 34) {
  const R = Object.assign({}, r, { caches: r.caches || [], hazards: (r.hazards || []).filter(h => h.type !== 'props') }), P = (r.hazards || []).filter(h => h.type === 'props').flatMap(h => [...(h.list || []), ...(h.m && h.m.x != null ? [{ x: h.m.x, y: h.m.y, r: 60 }] : [])]);
  for (let i = 0; i < 160; i++) { const x = T + 60 + Math.random() * (r.w - 2 * T - 120), y = T + 80 + Math.random() * (r.h - 2 * T - 140); if (roomy(R, x, y, q, 230) && !P.some(p => Math.hypot(p.x - x, p.y - y) < (p.r || 14) + q + 14)) return { x: Math.round(x), y: Math.round(y) }; }
  return null;
}
G.rooms = { places: 4, clearSpot, pick, hazards: HZ, layouts: COMBAT, special: SPECIAL, make, hazardPool: HAZARD_POOL, breakables: PROPS, moments: MOMENTS, update: pump, way };
})();
