// LOOPBORN — dynamic lighting and screen atmosphere.
//   G.light.draw(ctx, v)  room coordinates, after the scene and before bullets / particles / text
//   G.light.post(ctx, v)  screen coordinates, after the world and before the HUD
//   G.light.quality       0 off, 1 low, 2 high
//
// Everything soft is accumulated in quarter-resolution buffers. The light map is composited with ONE
// hard-light pass: a map value of 0.5 leaves the scene alone, below 0.5 multiplies it darker and above
// 0.5 screens light on top. That gives multiply + bloom for the price of a single full-screen blend.
(() => {
'use strict';
const G = window.G = window.G || {};
const VW = 960, VH = 640, TAU = Math.PI * 2;
const Q = 4, PAD = 20;                        // light buffer scale and world-px margin (covers camera shake)
const BW = (VW + PAD * 2) / Q + 1, BH = (VH + PAD * 2) / Q + 1;
const PW = VW / Q, PH = VH / Q;
const LEVEL = 22;                             // drawn height of one block level (matches core)
const LIGHT_K = 0.4;                          // how far a fully lit pixel climbs above ambient in the map

// ---------------------------------------------------------------- theme moods
// amb: brightness of unlit floor. sun: direction of the soft baked shadow blocks cast.
const MOODS = [
  { amb: [0.50, 0.63, 0.57], shade: '#04120e', sun: [0.5, 0.85], pat: 'dapple', patC: '#7dffc0', patA: 0.30, patS: 620, drift: [7, 4],
    fog: '#3f8f78', fogA: 0.17, fog2: '#9fd66b', ray: '#8dffc4', rayA: 0.055,
    lights: [['#8bff5a', 150], ['#3dffc0', 170], ['#c8ff6a', 120], ['#ff9a4a', 130]], mote: ['#c6ffb0', '#8dffd2'], moteV: [5, -13] },
  { amb: [0.64, 0.54, 0.55], shade: '#120812', sun: [0.95, 0.55], pat: 'caustic', patC: '#ffb45a', patA: 0.20, patS: 760, drift: [5, 9],
    fog: '#b8763c', fogA: 0.14, fog2: '#d07a8a', ray: '#ffd08a', rayA: 0.05,
    lights: [['#ffb64a', 170], ['#ff7ab0', 120], ['#6ad8ff', 130], ['#ffd98a', 150]], mote: ['#ffe2ac', '#ffc9d6'], moteV: [-20, 7] },
  { amb: [0.49, 0.53, 0.76], shade: '#05041a', sun: [-0.35, 0.85], pat: 'caustic', patC: '#6fb4ff', patA: 0.42, patS: 440, drift: [11, 8],
    fog: '#4650b4', fogA: 0.18, fog2: '#2f9fb0', ray: '#8fb8ff', rayA: 0.07,
    lights: [['#7a6bff', 170], ['#3fd8ff', 150], ['#d06bff', 140], ['#5affd8', 120]], mote: ['#bcd4ff', '#a8fff0'], moteV: [3, -18] },
];
const ITEM_C = { relic: '#ffd36b', graft: '#8dff7a', weapon: '#8fe8ff', consumable: '#9fffb0', heal: '#ff6f91', recon: '#c9a6ff' };
const PICK_C = { heal: '#ff4f7b', vestige: '#dcaaff', echo: '#9ff4ff' };

// ---------------------------------------------------------------- utils
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const num = (v, d) => typeof v === 'number' && isFinite(v) ? v : d;
const arr = a => Array.isArray(a) ? a : [];
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const mod = (a, n) => ((a % n) + n) % n;
const rng = s => () => { s |= 0; s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
function canvas(w, h) { const c = document.createElement('canvas'); c.width = Math.max(1, Math.ceil(w)); c.height = Math.max(1, Math.ceil(h)); return c; }
function hex3(c) {
  if (typeof c !== 'string' || c[0] !== '#') return null;
  let h = c.slice(1); if (h.length < 6) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  const n = parseInt(h.slice(0, 6), 16); return isNaN(n) ? null : [n >> 16 & 255, n >> 8 & 255, n & 255];
}
const white = new Map();
function mixWhite(c, k) {                      // tint toward white so lamps read as light, not paint
  const key = c + k; let r = white.get(key); if (r) return r;
  const p = hex3(c); r = p ? `rgb(${p.map(v => Math.round(v + (255 - v) * k)).join()})` : (c || '#fff');
  if (white.size > 100) white.clear(); white.set(key, r); return r;
}
function maskCanvas(w, h, fn) {                // white canvas whose alpha is fn(x, y)
  const c = canvas(w, h), g = c.getContext('2d'), d = g.createImageData(w, h), a = d.data;
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) { a[i] = a[i + 1] = a[i + 2] = 255; a[i + 3] = clamp(fn(x, y), 0, 1) * 255; }
  g.putImageData(d, 0, 0); return c;
}

// ---------------------------------------------------------------- shared buffers and masks (built once)
let R = null;
function init() {
  const mk = (w, h) => { const c = canvas(w, h), g = c.getContext('2d'); return { c, g }; };
  R = { L: mk(BW, BH), M: mk(BW, BH), A: mk(BW, BH), B: mk(BW, BH), P: mk(PW, PH), room: mk(8, 8), soft: mk(8, 8), tints: new Map() };
  // round falloff
  R.dot = maskCanvas(64, 64, (x, y) => { const d = Math.hypot(x - 31.5, y - 31.5) / 31.5; return d >= 1 ? 0 : Math.pow(1 - d * d, 2.1) * (0.72 + 0.28 * (1 - d)); });
  // torch cone, apex at (0, 64) pointing +x
  R.cone = maskCanvas(128, 128, (x, y) => {
    const dy = y - 63.5, d = Math.hypot(x, dy) / 127, a = Math.abs(Math.atan2(dy, x + 1.5));
    return d >= 1 ? 0 : (0.75 * smooth(0.45, 0.16, a) + 0.25 * smooth(0.2, 0, a)) * Math.pow(1 - d, 0.9) * smooth(0, 0.1, d);
  });
  R.noise = noiseTile(128);
  R.pats = { caustic: causticTile(128), dapple: dappleTile(R.noise) };
  // edge vignettes for post
  const vig = (p, q) => maskCanvas(PW, PH, (x, y) => { const u = Math.abs(x / PW * 2 - 1), w = Math.abs(y / PH * 2 - 1); return smooth(p, q, Math.pow(Math.pow(u, 3) + Math.pow(w, 3), 1 / 3)); });
  R.vig = vig(0.72, 1.3); R.edge = vig(0.72, 1.12);
}
function noiseTile(n) {                        // tileable fractal noise as alpha
  const r = rng(77), oct = [4, 8, 16, 32].map(s => { const g = []; for (let i = 0; i < s * s; i++) g.push(r()); return [s, g]; });
  const at = (s, g, x, y) => { const X = x / n * s, Y = y / n * s, i = X | 0, j = Y | 0, fx = smooth(0, 1, X - i), fy = smooth(0, 1, Y - j), v = (a, b) => g[(b % s) * s + a % s];
    return (v(i, j) * (1 - fx) + v(i + 1, j) * fx) * (1 - fy) + (v(i, j + 1) * (1 - fx) + v(i + 1, j + 1) * fx) * fy; };
  return maskCanvas(n, n, (x, y) => { let s = 0, w = 0.5; for (const [k, g] of oct) { s += at(k, g, x, y) * w; w *= 0.5; } return smooth(0.28, 0.72, s); });
}
function gray(n, fn) {
  const c = canvas(n, n), g = c.getContext('2d'), d = g.createImageData(n, n), a = d.data;
  for (let y = 0, i = 0; y < n; y++) for (let x = 0; x < n; x++, i += 4) { a[i] = a[i + 1] = a[i + 2] = clamp(fn(x, y), 0, 1) * 255; a[i + 3] = 255; }
  g.putImageData(d, 0, 0); return c;
}
function causticTile(n) {                      // tileable web of bright refraction lines
  return gray(n, (x, y) => {
    const px = x / n * TAU, py = y / n * TAU; let ix = px, iy = py, c = 1;
    for (let k = 0; k < 4; k++) {
      const t = 3.7 * (1 - 3.5 / (k + 1)), nx = px + Math.cos(t - ix) + Math.sin(t + iy), ny = py + Math.sin(t - iy) + Math.cos(t + ix); ix = nx; iy = ny;
      c += 1 / Math.max(0.01, Math.hypot((px + 7) / (Math.sin(ix + t) / 0.02 || 1e-6) * 0 + Math.sin(ix + t) * 1.6, Math.cos(iy + t) * 1.6)) * 0.55;
    }
    return 0.12 + 0.88 * smooth(2.6, 6.2, c);
  });
}
function dappleTile(noise) {                   // canopy light: blotches with soft gaps
  const n = noise.width, a = noise.getContext('2d').getImageData(0, 0, n, n).data;
  return gray(n, (x, y) => 0.1 + 0.9 * smooth(0.42, 0.78, a[(y * n + x) * 4 + 3] / 255));
}
function tint(mask, name, color) {             // colourised copy of a mask, cached per colour
  const key = name + color; let c = R.tints.get(key); if (c) return c;
  if (R.tints.size > 160) R.tints.clear();
  c = canvas(mask.width, mask.height); const g = c.getContext('2d');
  g.drawImage(mask, 0, 0); g.globalCompositeOperation = 'source-in'; g.fillStyle = '#fff'; g.fillStyle = color; g.fillRect(0, 0, c.width, c.height);
  R.tints.set(key, c); return c;
}
const dot = color => tint(R.dot, 'd', color || '#ffffff');
function tile(g, img, size, ox, oy, w, h) {    // cover w x h with a repeating image, size in buffer px
  for (let y = -mod(oy, size); y < h; y += size) for (let x = -mod(ox, size); x < w; x += size) g.drawImage(img, x, y, size, size);
}

// ---------------------------------------------------------------- baked room ambience
// Quarter-res map of the whole room at half scale (0.5 = neutral), rebuilt when the room changes.
let baked = null, props = [];
function bake(room, ti, mood) {
  const w = num(room.w, VW), h = num(room.h, VH), obs = arr(room.obstacles), W = Math.ceil(w / Q), H = Math.ceil(h / Q);
  const { c, g } = R.room, s = R.soft, r = rng((num(room.seed, 1) | 0) + 31);
  c.width = W; c.height = H;
  const amb = k => `rgb(${mood.amb.map(v => Math.round(clamp(v * k, 0, 1) * 127.5)).join()})`;
  g.fillStyle = amb(1); g.fillRect(0, 0, W, H);
  g.save(); g.scale(1 / Q, 1 / Q);
  // broad uneven light so large floors are not flat
  g.globalAlpha = 0.16; g.fillStyle = mood.shade;
  for (let i = 0; i < 5; i++) { const R0 = 260 + r() * 260, x = r() * w, y = r() * h; g.drawImage(tint(R.dot, 'd', mood.shade), x - R0, y - R0, R0 * 2, R0 * 2); }
  g.globalAlpha = 1;
  if (ti === 1) shafts(g, w, h, r);
  // soft layer: wall falloff, contact shade and sun shadows of blocks, drawn tiny and scaled up
  s.c.width = Math.ceil(W / 2.5); s.c.height = Math.ceil(H / 2.5);
  const sg = s.g; sg.save(); sg.scale(s.c.width / w, s.c.height / h); sg.fillStyle = mood.shade;
  sg.globalAlpha = 0.5; sg.fillRect(0, 0, w, 30); sg.fillRect(0, h - 30, w, 30); sg.fillRect(0, 30, 30, h - 60); sg.fillRect(w - 30, 30, 30, h - 60);
  sg.globalAlpha = 0.28; sg.fillRect(40, 40, w - 80, 22); sg.fillRect(40, 62, 14, h - 102); sg.fillRect(w - 54, 62, 14, h - 102);
  for (const o of obs) {
    const lv = clamp(num(o.level, 2), 1, 3), dx = mood.sun[0] * LEVEL * lv * 1.1, dy = mood.sun[1] * LEVEL * lv * 1.1;
    sg.globalAlpha = 0.42; sg.beginPath(); hull(sg, o, o.x + o.w / 2 - dx * 1e3, o.y + o.h / 2 - dy * 1e3, Math.hypot(dx, dy)); sg.fill();
    sg.globalAlpha = 0.35; sg.fillRect(o.x - 9, o.y - 9, o.w + 18, o.h + 20);
  }
  sg.restore(); g.imageSmoothingEnabled = true; g.drawImage(s.c, 0, 0, w, h);
  // blocks always sit a little brighter than the floor so cover reads instantly
  for (const o of obs) {
    const lv = clamp(num(o.level, 2), 1, 3), T = LEVEL * lv;
    g.fillStyle = amb(lv === 1 ? 1.5 : 1.3); g.fillRect(o.x, o.y - T, o.w, o.h);
    g.fillStyle = amb(lv === 1 ? 1.18 : 0.98); g.fillRect(o.x, o.y + o.h - T, o.w, T);
  }
  g.restore();
  // seeded ambient lights live on the walls and at the feet of blocks, never in open floor
  props = [];
  const n = 5 + Math.floor(r() * 3), used = [];
  for (let i = 0, guard = 0; i < n && guard < 60; guard++) {
    const side = Math.floor(r() * 4), u = 0.08 + r() * 0.84;
    if (Math.abs(u - 0.5) < 0.12) continue;
    const x = side === 0 ? 22 : side === 1 ? w - 22 : u * w, y = side === 2 ? 26 : side === 3 ? h - 20 : u * h;
    if (used.some(q => Math.hypot(q[0] - x, q[1] - y) < 230)) continue;
    used.push([x, y]); const [col, rad] = mood.lights[i % mood.lights.length], bits = [];
    for (let k = 0, m = 4 + Math.floor(r() * 4); k < m; k++) { const a = (r() - 0.5) * 46, b = (r() - 0.5) * 14; bits.push([side < 2 ? b : a, side < 2 ? a : b, 1.6 + r() * 3.2, r() * TAU]); }
    props.push({ x, y, c: col, r: rad * (0.9 + r() * 0.35), ph: r() * TAU, bits, faulty: ti === 0 && col === '#ff9a4a' }); i++;
  }
  baked = { room, ti, n: obs.length, w, h, W, H };
}
function shafts(g, w, h, r) {                  // sun through broken panes: slanted patches split by mullions
  g.globalCompositeOperation = 'lighter'; const n = 3 + Math.floor(r() * 2);
  for (let i = 0; i < n; i++) {
    const x = w * (i + 0.25 + r() * 0.5) / n - 60, y = h * (0.08 + r() * 0.5), pw = 34 + r() * 26, len = 190 + r() * 170, panes = 2 + Math.floor(r() * 2);
    for (let k = 0; k < panes; k++) {
      const px = x + k * (pw + 9), gr = g.createLinearGradient(0, y, 0, y + len); const col = r() < 0.2 ? '110,80,84' : '118,82,34';
      gr.addColorStop(0, `rgba(${col},0)`); gr.addColorStop(0.18, `rgba(${col},0.62)`); gr.addColorStop(0.7, `rgba(${col},0.42)`); gr.addColorStop(1, `rgba(${col},0)`);
      g.fillStyle = gr; const sl = len * 0.55;
      for (const [grow, al] of [[5, 0.35], [2, 0.35], [-1, 0.5]]) { g.globalAlpha = al; g.beginPath(); g.moveTo(px - grow, y); g.lineTo(px + pw + grow, y); g.lineTo(px + pw + sl + grow, y + len); g.lineTo(px + sl - grow, y + len); g.fill(); }
    }
  }
  g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
}

// ---------------------------------------------------------------- shadows
// Adds to the current path the area a footprint hides from a light at (lx, ly), stretched by len.
function hull(g, o, lx, ly, len) {
  const x0 = o.x, y0 = o.y, x1 = o.x + o.w, y1 = o.y + o.h;
  const edge = (ax, ay, bx, by) => {
    const da = Math.hypot(ax - lx, ay - ly) || 1, db = Math.hypot(bx - lx, by - ly) || 1;
    g.moveTo(ax, ay); g.lineTo(bx, by); g.lineTo(bx + (bx - lx) / db * len, by + (by - ly) / db * len); g.lineTo(ax + (ax - lx) / da * len, ay + (ay - ly) / da * len); g.closePath();
  };
  if (ly > y0) edge(x1, y0, x0, y0);           // each edge that faces away from the light throws a quad
  if (lx < x1) edge(x1, y1, x1, y0);
  if (ly < y1) edge(x0, y1, x1, y1);
  if (lx > x0) edge(x0, y0, x0, y1);
}
const JIT2 = [[0, -8], [7, 4], [-7, 4]], JIT1 = [[0, 0]];
// Light a player throws, with blocks and enemies carved out of it. Result is added to L.
function playerLight(p, v, view, q, t) {
  const A = R.A.g, B = R.B.g, L = R.L.g, x = p.x, y = p.y - num(p.z, 0) * 0.5, aim = num(p.aim, 0), col = p.color || '#7ff7ff';
  const dim = p.downed ? 0.45 + 0.2 * Math.sin(t * 5) : 1, reach = 480;
  A.globalCompositeOperation = 'source-over'; A.setTransform(1, 0, 0, 1, 0, 0); A.clearRect(0, 0, BW, BH);
  A.setTransform(1 / Q, 0, 0, 1 / Q, -view.x / Q, -view.y / Q); A.globalCompositeOperation = 'lighter';
  A.globalAlpha = 0.62 * dim; A.drawImage(dot(mixWhite(col, 0.45)), x - 235, y - 235, 470, 470);
  if (!p.downed) {
    A.save(); A.translate(x, y); A.rotate(aim); A.globalAlpha = 0.95;
    A.drawImage(tint(R.cone, 'c', mixWhite(col, 0.4)), 2, -reach / 2, reach, reach); A.restore();
    const s = num(p.sinceFire, 9);
    if (s < 0.06) { const m = 1 - s / 0.06, r = 120 + 50 * m; A.globalAlpha = 0.3 + 0.35 * m; A.drawImage(dot(mixWhite(p.bulletColor || col, 0.3)), x + Math.cos(aim) * 26 - r, y + Math.sin(aim) * 26 - r, r * 2, r * 2); }
  }
  A.globalAlpha = 1;
  B.setTransform(1, 0, 0, 1, 0, 0); B.globalAlpha = 1; B.globalCompositeOperation = 'copy'; B.drawImage(R.A.c, 0, 0);
  B.setTransform(1 / Q, 0, 0, 1 / Q, -view.x / Q, -view.y / Q); B.fillStyle = '#000';
  if (q > 1) {                                  // enemies throw a short soft shadow away from the lamp
    B.globalCompositeOperation = 'destination-out'; B.globalAlpha = 0.5; B.beginPath(); let any = false;
    for (const e of arr(v.enemies)) {
      if (!e || e.dead || e.spawnT > 0) continue; const dx = e.x - x, dy = e.y - y, d = Math.hypot(dx, dy); if (!(d > 24 && d < reach)) continue;
      const ux = dx / d, uy = dy / d, r = num(e.r, 12) * 0.8, l = 40 + r * 3.2, f = 1 + l / d; any = true;
      B.moveTo(e.x - uy * r, e.y + ux * r); B.lineTo(e.x + uy * r, e.y - ux * r); B.lineTo(e.x + uy * r * f + ux * l, e.y - ux * r * f + uy * l); B.lineTo(e.x - uy * r * f + ux * l, e.y + ux * r * f + uy * l); B.closePath();
    }
    if (any) B.fill();
  }
  // blocks from far to near, so a near block shades the ones behind it but not itself
  const list = []; for (const o of arr(v.room.obstacles)) {
    const nx = clamp(x, o.x, o.x + o.w), ny = clamp(y, o.y, o.y + o.h), d = Math.hypot(nx - x, ny - y);
    if (d > 0 && d < reach) list.push([d, o]);
  }
  list.sort((a, b) => b[0] - a[0]);
  const jit = q > 1 ? JIT2 : JIT1, ax = view.x, ay = view.y;
  for (const [d, o] of list) {
    const lv = clamp(num(o.level, 2), 1, 3), T = LEVEL * lv, low = lv === 1, len = low ? 34 + Math.min(40, d * 0.14) : 560;
    B.globalCompositeOperation = 'destination-out'; B.globalAlpha = low ? (q > 1 ? 0.34 : 0.65) : (q > 1 ? 0.52 : 0.85);
    for (const [jx, jy] of jit) { B.beginPath(); hull(B, o, x + jx, y + jy, len); B.fill(); }
    // the block itself catches the light: top always, front face only when lit from below
    const sx = (o.x - ax) / Q, sw = o.w / Q, sy = (o.y - T - ay) / Q, topH = o.h / Q, face = T / Q;
    if (sx + sw < 0 || sy + topH + face < 0 || sx > BW || sy > BH) continue;
    B.globalAlpha = 1; B.fillRect(o.x, o.y - T, o.w, o.h + T); B.globalCompositeOperation = 'lighter';
    B.save(); B.beginPath(); B.rect(o.x, o.y - T, o.w, o.h); B.clip(); B.setTransform(1, 0, 0, 1, 0, 0); B.globalAlpha = low ? 0.95 : 0.6; B.drawImage(R.A.c, 0, 0); B.restore();
    B.save(); B.beginPath(); B.rect(o.x, o.y + o.h - T, o.w, T); B.clip(); B.setTransform(1, 0, 0, 1, 0, 0); B.globalAlpha = y > o.y + o.h - 6 ? 1 : 0.22; B.drawImage(R.A.c, 0, 0); B.restore();
  }
  B.globalAlpha = 1;
  L.save(); L.setTransform(1, 0, 0, 1, 0, 0); L.globalAlpha = 1; L.drawImage(R.B.c, 0, 0); L.restore();
}

// ---------------------------------------------------------------- bullets as lights
const CELL = 40, GX = Math.ceil((VW + PAD * 2) / CELL) + 1, GY = Math.ceil((VH + PAD * 2) / CELL) + 1;
const cn = new Uint16Array(GX * GY), cx = new Float32Array(GX * GY), cy = new Float32Array(GX * GY), cr = new Float32Array(GX * GY), cc = new Array(GX * GY);
function bulletLights(g, list, view, colorOf, rOf, gain, cap) {
  const n = list.length; if (!n) return;
  if (n <= cap) {
    g.globalAlpha = gain;
    for (let i = 0; i < n; i++) { const b = list[i]; if (!b || !(b.x > view.x && b.x < view.x + view.w && b.y > view.y && b.y < view.y + view.h)) continue; const r = rOf(b); g.drawImage(dot(colorOf(b)), b.x - r, b.y - r, r * 2, r * 2); }
    return;
  }
  cn.fill(0); cx.fill(0); cy.fill(0); cr.fill(0);   // crowded: one light per grid cell at the average position
  for (let i = 0; i < n; i++) {
    const b = list[i]; if (!b) continue; const X = (b.x - view.x) / CELL | 0, Y = (b.y - view.y) / CELL | 0;
    if (!(b.x >= view.x && b.y >= view.y && X < GX && Y < GY)) continue;
    const k = Y * GX + X; cn[k]++; cx[k] += b.x; cy[k] += b.y; cr[k] += rOf(b); cc[k] = colorOf(b);
  }
  for (let k = 0; k < cn.length; k++) {
    const m = cn[k]; if (!m) continue; const r = cr[k] / m * (1 + 0.12 * Math.min(4, m - 1));
    g.globalAlpha = Math.min(0.7, gain * (1 + 0.35 * (m - 1))); g.drawImage(dot(cc[k]), cx[k] / m - r, cy[k] / m - r, r * 2, r * 2);
  }
}
const ebC = b => b.c || b.color, ebR = b => 26 + num(b.r, 5) * 4.5, pbC = b => b.color || b.c, pbR = b => 30 + num(b.size, 3) * 5;

// ---------------------------------------------------------------- draw
function drawLight(ctx, v) {
  const q = API.quality | 0; if (q <= 0 || !v || !v.room) return;
  if (!R) init();
  const room = v.room, ti = mod(num(v.themeIndex, 0) | 0, MOODS.length), mood = MOODS[ti], cam = v.cam || { x: 0, y: 0 }, t = num(v.t, 0);
  const theme = v.theme || {}, accent = theme.accent || '#8ff';
  if (!baked || baked.room !== room || baked.ti !== ti || baked.n !== arr(room.obstacles).length || baked.w !== room.w) bake(room, ti, mood);
  // snap the buffer to its own grid in room space, so edges do not crawl while the camera scrolls
  const view = { x: Math.floor((num(cam.x, 0) - PAD) / Q) * Q, y: Math.floor((num(cam.y, 0) - PAD) / Q) * Q, w: BW * Q, h: BH * Q };
  const vis = (x, y, r) => x + r > view.x && x - r < view.x + view.w && y + r > view.y && y - r < view.y + view.h;
  const L = R.L.g, M = R.M.g;

  // --- moving pattern (canopy dapple, glass refraction, underwater caustics)
  L.setTransform(1, 0, 0, 1, 0, 0); L.globalAlpha = 1; L.globalCompositeOperation = 'source-over'; L.fillStyle = '#000'; L.fillRect(0, 0, BW, BH);
  if (q > 1) {
    const g = R.A.g, S = mood.patS / Q, img = R.pats[mood.pat], ox = view.x / Q, oy = view.y / Q, dx = mood.drift[0] * t / Q, dy = mood.drift[1] * t / Q;
    g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; tile(g, img, S, ox + dx, oy + dy, BW, BH);
    g.globalCompositeOperation = 'multiply'; tile(g, img, S * 0.83, ox - dy + 31, oy + dx * 0.8 + 17, BW, BH);
    g.fillStyle = mood.patC; g.fillRect(0, 0, BW, BH);
    L.globalAlpha = mood.patA; L.drawImage(R.A.c, 0, 0);
  }
  L.setTransform(1 / Q, 0, 0, 1 / Q, -view.x / Q, -view.y / Q); L.globalCompositeOperation = 'lighter';
  const glow = (c, x, y, r, a) => { if (a > 0.01 && vis(x, y, r)) { L.globalAlpha = Math.min(1, a); L.drawImage(dot(c), x - r, y - r, r * 2, r * 2); } };

  // --- the room
  for (const s of props) glow(s.c, s.x, s.y, s.r * (1 + 0.05 * Math.sin(t * 1.3 + s.ph)), propLevel(s, t) * 0.62);
  const doors = room.doors || {}, rw = num(room.w, VW), rh = num(room.h, VH), open = !!room.doorsOpen;
  for (const k of 'nsew') {
    if (!doors[k]) continue;
    const x = k === 'w' ? 14 : k === 'e' ? rw - 14 : rw / 2, y = k === 'n' ? 14 : k === 's' ? rh - 14 : rh / 2;
    if (!open) { glow('#ff3b6b', x, y, 110, 0.4 + 0.1 * Math.sin(t * 4)); continue; }
    glow(accent, x, y, 130, 0.6); if (!vis(x, y, 330)) continue;
    L.save(); L.translate(x, y); L.rotate(k === 'w' ? 0 : k === 'n' ? Math.PI / 2 : k === 'e' ? Math.PI : -Math.PI / 2); L.globalAlpha = 0.6; L.drawImage(tint(R.cone, 'c', mixWhite(accent, 0.25)), -50, -190, 330, 380); L.restore();
  }
  if (room.portal) { const p = room.portal; glow(accent, p.x, p.y, 300 + 18 * Math.sin(t * 2.2), 0.85); glow('#ffffff', p.x, p.y, 90, 0.35); }
  for (const it of arr(room.items)) if (it && !it.gone) glow(it.malign ? '#ff2f7e' : ITEM_C[it.kind] || '#ffd36b', it.x, it.y, 125 + 6 * Math.sin(t * 2 + it.x), it.malign ? 0.55 + 0.15 * Math.sin(t * 6) : 0.6);
  let picks = 0; for (const k of arr(room.pickups)) { if (!k || ++picks > 60) break; glow(PICK_C[k.k] || '#9ff4ff', k.x, k.y, k.k === 'heal' ? 70 : 42, k.k === 'heal' ? 0.6 : 0.35); }

  // --- the fight
  for (const p of arr(v.players)) if (p) playerLight(p, v, view, q, t);
  L.globalCompositeOperation = 'lighter';
  const eb = arr(v.ebul), pb = arr(v.pbul), crowd = 1 / (1 + (eb.length + pb.length) / 260);
  bulletLights(L, eb, view, ebC, ebR, 0.2 + 0.3 * crowd, q > 1 ? 90 : 30);
  bulletLights(L, pb, view, pbC, pbR, 0.16 + 0.24 * crowd, q > 1 ? 60 : 24);
  for (const e of arr(v.enemies)) {
    if (!e || e.dead) continue; const r = num(e.r, 12), c = e.color || (e.def && e.def.color) || '#ff4f7b';
    const born = e.spawnT > 0 ? clamp(1 - e.spawnT / (e.isBoss ? 1.8 : 0.9), 0.1, 1) : 1;
    if (e.isBoss) { glow(c, e.x, e.y, r * 8.5 + 10 * Math.sin(t * 2.4), 0.8 * born); glow('#ffffff', e.x, e.y, r * 2.6, 0.35 * born); }
    else { glow(c, e.x, e.y, (48 + r * 4.4) * (e.elite ? 1.25 : 1), 0.62 * born); glow('#ffffff', e.x, e.y, 22 + r * 1.5, 0.3 * born); }
  }
  let ns = 0; for (const s of arr(v.shocks)) {
    if (!s || ++ns > 14) break; const k = 1 - clamp(num(s.t, 0) / (num(s.dur, 0.25) || 0.25), 0, 1), r = clamp(num(s.max, 60) * 2.4, 60, 420);
    glow(mixWhite(s.c || '#ffd9a0', 0.25), s.x, s.y, r, 0.85 * k * Math.sqrt(k));
  }

  // --- ambient + lights into one map
  M.setTransform(1, 0, 0, 1, 0, 0); M.globalAlpha = 1; M.globalCompositeOperation = 'source-over';
  M.fillStyle = `rgb(${mood.amb.map(a => Math.round(a * 52)).join()})`; M.fillRect(0, 0, BW, BH); M.drawImage(R.room.c, -view.x / Q, -view.y / Q);
  // darken the ambient at the screen corners here, not in post, so anything lit there stays bright
  M.globalAlpha = 0.34; M.drawImage(tint(R.vig, 'v', mood.shade), 0, 0, BW, BH);
  M.globalCompositeOperation = 'lighter'; M.globalAlpha = LIGHT_K; M.drawImage(R.L.c, 0, 0);
  ctx.save();
  ctx.globalAlpha = 1; ctx.shadowBlur = 0; ctx.imageSmoothingEnabled = true; ctx.globalCompositeOperation = 'hard-light';
  ctx.drawImage(R.M.c, view.x, view.y, view.w, view.h);
  ctx.globalCompositeOperation = 'lighter';
  rims(ctx, v, view);
  for (const s of props) {                      // the little growths / shards the ambient lights come from
    if (!vis(s.x, s.y, 40)) continue; const k = propLevel(s, t), d = dot(s.c), w = dot('#ffffff');
    for (const [bx, by, r, ph] of s.bits) { const a = k * (0.65 + 0.35 * Math.sin(t * 1.7 + ph)), x = s.x + bx, y = s.y + by; ctx.globalAlpha = a * 0.8; ctx.drawImage(d, x - r * 3, y - r * 3, r * 6, r * 6); ctx.globalAlpha = a * 0.7; ctx.drawImage(w, x - r, y - r, r * 2, r * 2); }
  }
  ctx.restore();
}
function propLevel(s, t) {
  if (s.faulty) { const f = Math.sin(t * 2.1 + s.ph) + Math.sin(t * 5.3 + s.ph * 2); return f > 1.55 ? 0.35 : 0.95; }   // a dying ship lamp
  return 0.8 + 0.2 * Math.sin(t * 0.9 + s.ph);
}
// Thin highlight on block edges that face a player's lamp.
function rims(ctx, v, view) {
  ctx.lineWidth = 1.5; ctx.lineCap = 'butt';
  for (const p of arr(v.players)) {
    if (!p || p.downed) continue; ctx.strokeStyle = mixWhite(p.color || '#7ff7ff', 0.35);
    for (const o of arr(v.room.obstacles)) {
      const nx = clamp(p.x, o.x, o.x + o.w), ny = clamp(p.y, o.y, o.y + o.h), dx = nx - p.x, dy = ny - p.y, d = Math.hypot(dx, dy); if (d > 360 || d <= 0) continue;
      const ang = Math.atan2(dy, dx) - num(p.aim, 0), face = Math.max(0, Math.cos(ang)), k = (1 - d / 360) * (0.3 + 0.7 * face * face * face); if (k < 0.04) continue;
      const T = LEVEL * clamp(num(o.level, 2), 1, 3), x0 = o.x + 1, x1 = o.x + o.w - 1, yt = o.y - T + 1, yb = o.y + o.h - T;
      ctx.globalAlpha = 0.6 * k; ctx.beginPath();
      if (p.y > o.y + o.h) { ctx.moveTo(x0, yb); ctx.lineTo(x1, yb); } else if (p.y < o.y) { ctx.moveTo(x0, yt); ctx.lineTo(x1, yt); }
      if (p.x < o.x) { ctx.moveTo(x0, yt); ctx.lineTo(x0, yb); } else if (p.x > o.x + o.w) { ctx.moveTo(x1, yt); ctx.lineTo(x1, yb); }
      ctx.stroke();
    }
  }
}

// ---------------------------------------------------------------- post
const motes = []; { const r = rng(4242); for (let i = 0; i < 46; i++) motes.push({ x: r() * 2000, y: r() * 2000, d: r(), ph: r() * TAU, s: r(), big: i < 9 }); }
function drawPost(ctx, v) {
  if (!v) return; const q = API.quality | 0; if (!R) init();
  const ti = mod(num(v.themeIndex, 0) | 0, MOODS.length), mood = MOODS[ti], cam = v.cam || { x: 0, y: 0 }, t = num(v.t, 0), cxm = num(cam.x, 0), cym = num(cam.y, 0);
  let hurt = 0; for (const p of arr(v.players)) if (p && !p.downed && p.hp > 0 && p.maxHp > 0) hurt = Math.max(hurt, 1 - p.hp / p.maxHp / 0.3);
  if (q <= 0 && hurt <= 0) return;
  const P = R.P.g; P.setTransform(1, 0, 0, 1, 0, 0); P.globalCompositeOperation = 'source-over'; P.globalAlpha = 1; P.clearRect(0, 0, PW, PH);
  if (q > 0) {
    // fog banks: a low one that moves with the floor and, on high, a nearer one that slides faster
    const S = 700 / Q; P.globalAlpha = mood.fogA;
    tile(P, tint(R.noise, 'n', mood.fog), S, (cxm + t * 9) / Q, (cym + t * 4 + Math.sin(t * 0.3) * 12) / Q, PW, PH);
    if (q > 1) { P.globalAlpha = mood.fogA * 0.4; tile(P, tint(R.noise, 'n', mood.fog2), S * 1.5, (cxm * 1.3 - t * 14) / Q + 60, (cym * 1.3 + t * 5) / Q + 25, PW, PH); rays(P, mood, ti, t, cxm); }
    P.globalAlpha = 0.3; P.drawImage(tint(R.vig, 'v', mood.shade), 0, 0);
  }
  if (hurt > 0) { P.globalAlpha = (0.34 + 0.16 * Math.sin(t * 5.2)) * (0.55 + 0.45 * clamp(hurt, 0, 1)); P.drawImage(tint(R.edge, 'e', '#ff1f45'), 0, 0); }
  ctx.save(); ctx.globalAlpha = 1; ctx.shadowBlur = 0; ctx.globalCompositeOperation = 'source-over'; ctx.imageSmoothingEnabled = true;
  ctx.drawImage(R.P.c, 0, 0, VW, VH);
  if (q > 0) particles(ctx, mood, ti, t, cxm, cym, q);
  ctx.restore();
}
function rays(P, mood, ti, t, camx) {           // slanted light beams hanging in the air
  const img = tint(rayMask(), 'r', mood.ray), n = 4; P.save(); P.globalCompositeOperation = 'lighter';
  for (let i = 0; i < n; i++) {
    const a = 0.5 + 0.5 * Math.sin(t * (0.23 + i * 0.07) + i * 2.4), w = 34 + i * 9, x = mod(i * 83 + 20 - camx * 0.12 + Math.sin(t * 0.17 + i) * 8, PW + 90) - 60;
    P.setTransform(1, 0, ti === 2 ? 0.16 * Math.sin(t * 0.3 + i) + 0.2 : 0.42, 1, x, -6); P.globalAlpha = mood.rayA * (0.4 + a); P.drawImage(img, 0, 0, w, PH * (0.75 + 0.2 * (i % 2)));
  }
  P.restore();
}
function rayMask() { return R.ray || (R.ray = maskCanvas(32, 64, (x, y) => Math.pow(Math.sin((x + 0.5) / 32 * Math.PI), 1.5) * Math.pow(1 - y / 64, 1.2) * smooth(0, 0.06, y / 64 + 0.02))); }
function particles(ctx, mood, ti, t, camx, camy, q) {
  const n = q > 1 ? motes.length : 18, W = VW + 120, H = VH + 120; ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < n; i++) {
    const m = motes[i], par = 1.08 + m.d * (m.big ? 0.75 : 0.3), sp = 0.6 + m.s;
    const x = mod(m.x + mood.moteV[0] * sp * t + Math.sin(t * 0.7 + m.ph) * 14 - camx * par, W) - 60, y = mod(m.y + mood.moteV[1] * sp * t + Math.cos(t * 0.5 + m.ph) * 9 - camy * par, H) - 60;
    const c = mood.mote[i & 1], tw = 0.5 + 0.5 * Math.sin(t * (ti === 1 ? 3.2 : 1.3) * (0.6 + m.s) + m.ph);
    if (m.big) { const r = 16 + m.s * 26; ctx.globalAlpha = 0.05 + 0.045 * tw; ctx.drawImage(dot(c), x - r, y - r, r * 2, r * 2); continue; }
    const r = 1.6 + m.s * 1.7; ctx.globalAlpha = 0.14 + 0.36 * tw;       // dim and tiny: never mistaken for a bullet
    if (ti === 1) ctx.drawImage(dot(c), x - r * 2.6, y - r * 0.8, r * 5.2, r * 1.6); else ctx.drawImage(dot(c), x - r * 1.5, y - r * 1.5, r * 3, r * 3);
  }
}

// ---------------------------------------------------------------- public API and auto quality
const now = () => performance.now();
let cost = 0, slowT = 0, slugT = 0, lastFrame = 0, seenQ = 2, frameMs = 16, warned = false;
function guard(fn, ctx, v) {
  const a = now(); let depth = false;
  try { ctx.save(); depth = true; fn(ctx, v); } catch (err) { if (!warned) { warned = true; console.warn('light:', err && err.message); } }
  if (depth) ctx.restore();
  return now() - a;
}
const API = G.light = {
  quality: 2, auto: true, ms: 0,               // ms: smoothed cost of draw + post on the main thread
  draw(ctx, v) { if (ctx) cost = guard(drawLight, ctx, v); },
  post(ctx, v) {
    if (!ctx) return; cost += guard(drawPost, ctx, v); const t = now(), gap = t - lastFrame; lastFrame = t;
    API.ms += (cost - API.ms) * 0.08; cost = 0;
    if (API.quality !== seenQ) { seenQ = API.quality; slowT = slugT = 0; frameMs = 16; API.ms = 0; }
    if (!API.auto || API.quality < 2 || gap > 250) return;
    // Canvas work is often deferred past our timers, so a sustained low frame rate also counts as slow.
    frameMs += (gap - frameMs) * 0.05;
    slowT = API.ms > 8 ? slowT + gap : 0; slugT = frameMs > 30 ? slugT + gap : 0;
    if (slowT > 2000 || slugT > 4000) { API.quality = seenQ = 1; slowT = slugT = 0; }
  },
};
})();
