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
  const cx = W / 2, cy = H / 2, ob = [], caches = [], spots = [];
  const b = {
    X: cx - T, Y: cy - T, d, ob, caches, spots,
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

const COMBAT = [[], [], []], SPECIAL = [{}, {}, {}];
const combat = (f, name, sizes, build) => COMBAT[f].push({ name, sizes, build });
const special = (f, type, name, build, sizes = [[1120, 760]]) => { SPECIAL[f][type] = { name, sizes, build }; };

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
  for (const s of [-1, 1]) { b.stair(s * 465, s * 194, 110, 40, -s * 84, s * 40, [3, 2], 'root'); b.c(s * 220, s * 234, 80, 44, 1, 'root'); b.stair(-s * 416, s * 285, 44, 110, s * 44, -s * 84, [3, 2], 'root'); }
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
      const x = k * step + off, w = b.ri(12, 15) * 20;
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

special(1, 'start', 'Glass Landing', b => {
  b.corners(90, 56, 2, 'glass'); b.q(220, 235, 56, 56, 3, 'glass'); b.q(355, 205, 90, 44, 1, 'dune');
});
special(1, 'treasure', 'Buried Reliquary', b => {
  for (const s of [-1, 1]) { b.r(s * 520, -b.Y, s * 230, -b.Y + 70, 3, 'rock'); b.r(s * 520, -b.Y + 70, s * 440, -b.Y + 150, 2, 'rock'); b.c(s * 250, 200, 60, 60, 2, 'pillar'); b.c(s * 385, 200, 60, 60, 2, 'pillar'); b.r(s * 520, 340, s * 420, 300, 1, 'slab'); }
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
  // Two square cisterns, each broken open on one side, turn the room into a figure of eight.
  const { X, Y, d } = b, f = b.ch(0.5) ? 1 : -1;
  for (const s of [-1, 1]) {
    const cx = s * 440, o = s * f;             // o: side that is broken open
    b.r(cx - 180, -170, cx + 180, -100, 3, 'ruin'); b.r(cx - 180, 100, cx + 180, 170, 3, 'ruin');
    b.r(cx - o * 180, -100, cx - o * 110, 100, 2, 'ruin'); b.r(cx + o * 130, -s * 100, cx + o * 180, -s * 30, 1, 'ruin');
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

special(2, 'start', 'Tidal Threshold', b => {
  for (const s of [-1, 1]) { for (const x of [225, 330, 435]) b.r(s * x - 22, -b.Y, s * x + 22, -b.Y + 60 + (435 - x) * 0.25, x < 300 ? 3 : 2, 'ruin'); b.r(s * 210, 200, s * 380, 244, 1, 'parapet'); b.corner(s, 1, 80, 110, 3, 'ruin'); }
});
special(2, 'treasure', 'Drowned Vault', b => {
  for (const s of [-1, 1]) { b.corner(s, -1, 110, 160, 3, 'ruin'); b.r(s * 410, -b.Y + 100, s * 350, -b.Y + 160, 1, 'parapet'); b.r(s * 350, -b.Y + 160, s * 300, -b.Y + 64, 2, 'ruin'); b.cache(s * 378, -b.Y + 46, 1); b.c(s * 225, 220, 56, 56, 3, 'pillar'); b.c(s * 370, 220, 110, 44, 1, 'parapet'); }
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

// ================================================================ hazards: placement
const doorsOf = (W, H, d) => [d.n && [W / 2, T], d.s && [W / 2, H - T], d.w && [T, H / 2], d.e && [W - T, H / 2]].filter(Boolean);
const HAZARD_POOL = [['sporepod', 'conduit'], ['prism', 'glassplate'], ['maelstrom', 'bell']];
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

// ================================================================ pick
const decks = new WeakMap();   // one shuffled deck per floor (per rng), so layouts do not repeat until all are used
function nextLayout(floor, room, rng) {
  let deck = decks.get(rng); if (!deck || deck.floor !== floor) decks.set(rng, deck = { floor, cards: [] });
  if (!deck.cards.length) { deck.cards = COMBAT[floor].slice(); for (let i = deck.cards.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [deck.cards[i], deck.cards[j]] = [deck.cards[j], deck.cards[i]]; } }
  // the rooms next to the start stay compact
  let i = (room.dist || 0) <= 1 ? deck.cards.findIndex(c => c.sizes[0][0] * c.sizes[0][1] <= 2.06e6) : 0;
  return deck.cards.splice(Math.max(0, i), 1)[0];
}
function make(L, room, floor, rng, opts = {}) {
  const [w, h] = opts.size || L.sizes[Math.floor(rng() * L.sizes.length)], D = room.doors || {};
  const fx = opts.fx != null ? opts.fx : rng() < 0.5, fy = opts.fy != null ? opts.fy : rng() < 0.5;
  // the layout is built unmirrored, so it must see the doors the other way round
  const d = { n: !!(fy ? D.s : D.n), s: !!(fy ? D.n : D.s), w: !!(fx ? D.e : D.w), e: !!(fx ? D.w : D.e) };
  const b = builder(w, h, d, rng); L.build(b); shell(b, room.type, ['hull', 'rock', 'ruin'][floor]);
  const px = p => { if (fx) p.x = w - p.x; if (fy) p.y = h - p.y; p.x = Math.round(p.x); p.y = Math.round(p.y); return p; };
  for (const o of b.ob) { if (fx) o.x = w - o.x - o.w; if (fy) o.y = h - o.y - o.h; o.seed = Math.floor(rng() * 1e9); }
  const r = { name: L.name, w, h, obstacles: b.ob, hazards: [], caches: b.caches.map(px), doors: D };
  if (room.type === 'combat') {
    const roll = rng(), type = opts.hazard || HAZARD_POOL[floor][rng() < 0.5 ? 0 : 1], early = floor === 0 && (room.dist || 0) <= 1;
    if (opts.hazard || !early && roll < 0.38) {
      const spots = b.spots.map(px); r.hazards = placeHazards(type, r, spots, rng);
      if (r.hazards.length < (type === 'conduit' ? 2 : 1) && !opts.hazard) r.hazards = placeHazards(HAZARD_POOL[floor].find(t => t !== type), r, spots, rng);
    }
  }
  delete r.doors; return r;
}
function pick(room, floor, rng) {
  floor = Math.max(0, Math.min(2, floor | 0));
  const L = room.type === 'combat' ? nextLayout(floor, room, rng) : SPECIAL[floor][room.type] || SPECIAL[floor].start;
  // boss rooms and the special rooms are composed for one way up
  return make(L, room, floor, rng, room.type === 'combat' ? {} : { fy: false });
}

// ================================================================ hazards: behaviour
// Every hazard runs rest → warn (≥ 0.8 s, warm outline of exactly the area that will hurt) → live.
const HOT = '#ff8a3d', HOT2 = '#ffd9a0', RED = '#ff4a4a';
const diff = () => (G.run && G.run.diff) || { dmg: 1, hp: 1 };
const safeNow = p => p.downed || p.dashT > 0 || p.vault;
function strike(h, test, pd, ed) {
  for (const p of G.players) if (!safeNow(p) && test(p.x, p.y, p.r * 0.5)) G.hurtPlayer(p, pd * diff().dmg);
  for (const e of G.enemies.slice()) { if (e.dead || e.spawnT > 0 || h.hit.has(e) || !test(e.x, e.y, e.r * 0.6)) continue; h.hit.add(e); G.damageEnemy(e, ed * diff().hp, null); }
}
// sound and shake only when somebody is near enough to care
function thump(h, name, shake) { if (!G.players.some(p => Math.hypot(p.x - h.x, p.y - h.y) < 620)) return; G.sfx(name); if (shake) G.shake(shake); }
function go(h, s) { h.s = s; h.t = 0; if (s === 'live') h.hit = new Set(); }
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
      if (h.t >= this.WARN) { go(h, 'live'); thump(h, 'explode', 4); G.particles(h.x, h.y, 26, '#ffc86b', 320, 0.7, 4); }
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
    else if (h.s === 'warn') { if (h.t >= this.WARN) { go(h, 'live'); thump(h, 'shoot_rail', 0); } }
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
  name: 'Burning Prism', WARN: 1.1, LIVE: 3.0, SWEEP: 1.8,   // the tip moves at 258 px/s: slower than a run
  init(h) { h.r = h.r || 400; h.a = (h.seed || 0) * TAU; h.dir = (h.seed || 0) * 7 % 1 < 0.5 ? 1 : -1; begin(h, 1.6); this.wedge(h); },
  wedge(h) { h.w = []; for (let i = 0; i <= 36; i++) h.w.push(ray(h.x, h.y, h.a + h.dir * this.SWEEP * i / 36, h.r)); },
  ang(h) { return h.a + (h.s === 'live' ? h.dir * this.SWEEP * Math.min(1, h.t / this.LIVE) : 0); },
  update(h, dt) {
    if (!h.s) this.init(h); h.t += dt;
    if (h.s === 'rest') { if (h.t >= h.rest) { this.wedge(h); go(h, 'warn'); } }
    else if (h.s === 'warn') { if (h.t >= this.WARN) { go(h, 'live'); thump(h, 'shoot_rail', 0); } }
    else {
      const a = this.ang(h), L = ray(h.x, h.y, a, h.r), c = Math.cos(a), s = Math.sin(a);
      strike(h, (x, y, r) => { const u = (x - h.x) * c + (y - h.y) * s, v = Math.abs((y - h.y) * c - (x - h.x) * s); return u > 6 && u < L + r && v < 8 + r; }, 14, 34);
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
      const line = (w, c) => { ctx.strokeStyle = c; ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(h.x, h.y); ctx.lineTo(ex, ey); ctx.stroke(); };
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
    else if (h.s === 'warn') { if (h.t >= this.WARN) { go(h, 'live'); thump(h, 'explode', 3); for (let c = 0; c < h.cols; c++) for (let r = 0; r < h.rows; r++) if (this.hot(h, c, r)) G.particles(x0 + (c + 0.5) * S, y0 + (r + 0.5) * S, 7, HOT2, 200, 0.45, 3); } }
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
      if (h.t >= this.PULL) { go(h, 'live'); thump(h, 'explode', 5); G.particles(h.x, h.y, 30, '#ffd0a0', 300, 0.6, 3); }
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
    else if (h.s === 'warn') { if (h.t >= this.WARN) { go(h, 'live'); thump(h, 'phase', 2); } }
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

G.rooms = { pick, hazards: HZ, layouts: COMBAT, special: SPECIAL, make, hazardPool: HAZARD_POOL };
})();
