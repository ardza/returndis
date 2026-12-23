// NUTS & BOLTZ — dynamic lighting and screen atmosphere.
//   G.light.draw(ctx, v)  room coordinates, after the scene and before bullets / particles / text
//   G.light.post(ctx, v)  screen coordinates, after the world and before the HUD
//   G.light.quality       0 off, 1 low, 2 high (what is used right now)
//   G.light.auto          true: quality may step down on a slow computer and climb back; false: hands off
//   G.light.software      true when the browser draws without a graphics card, null until known
//
// Everything soft is accumulated in quarter-resolution buffers. The finished light map M goes over the
// scene in ONE overlay pass, which behaves like exposure: 0.5 changes nothing, lower values dim dark
// pixels but mostly leave bright ones alone (so neon edges, bodies and cover stay readable in the dark),
// and higher values lift the floor texture to at most twice its brightness, so nothing can white out.
(() => {
'use strict';
const G = window.G = window.G || {};
const VW0 = 960, VH = 640, TAU = Math.PI * 2;
const Q = 4, PAD = 20;                        // light buffer scale and world-px margin (covers camera shake)
const SM = 16;                                // extra margin of the slow layer, in buffer px
const CELL = 22;                              // world px per cell of the bullet light grid
const BH = (VH + PAD * 2) / Q + 1, SH = Math.ceil(BH) + SM * 2, GY = Math.ceil((VH + PAD * 2) / CELL) + 4;
let VW, BW, SW, GX, acc;                      // everything that follows the width of the screen (G.VW); set by size()
size(VW0);
const LEVEL = 22;                             // drawn height of one block level (matches core)

// ---------------------------------------------------------------- theme moods
// amb: colour and brightness of unlit floor (1 = as painted). shade: colour of ambient shadow.
// gain: how far full light climbs above ambient. sun: direction of the soft baked shadow blocks cast.
const MOODS = [
  { amb: [0.68, 0.78, 0.73], gain: 0.92, shade: '#020c0a', sun: [0.5, 0.85], pat: 'dapple', patC: '#7dffc0', patA: 0.30, patS: 620, drift: [7, 4],
    fog: '#3f8f78', fogA: 0.17, fog2: '#9fd66b', ray: '#8dffc4', rayA: 0.055,
    lights: [['#8bff5a', 150], ['#3dffc0', 170], ['#c8ff6a', 120], ['#ff9a4a', 130]], mote: ['#c6ffb0', '#8dffd2'], moteV: [5, -13] },
  { amb: [0.70, 0.64, 0.67], gain: 0.88, shade: '#0a0410', sun: [0.95, 0.55], pat: 'caustic', patC: '#ffb45a', patA: 0.20, patS: 760, drift: [5, 9],
    fog: '#b8763c', fogA: 0.14, fog2: '#d07a8a', ray: '#ffd08a', rayA: 0.05,
    lights: [['#ffb64a', 170], ['#ff7ab0', 120], ['#6ad8ff', 130], ['#ffd98a', 150]], mote: ['#ffe2ac', '#ffc9d6'], moteV: [-20, 7] },
  { amb: [0.60, 0.65, 0.78], gain: 0.92, shade: '#02021a', sun: [-0.35, 0.85], pat: 'caustic', patC: '#6fb4ff', patA: 0.42, patS: 440, drift: [11, 8],
    fog: '#4650b4', fogA: 0.18, fog2: '#2f9fb0', ray: '#8fb8ff', rayA: 0.07,
    lights: [['#7a6bff', 170], ['#3fd8ff', 150], ['#d06bff', 140], ['#5affd8', 120]], mote: ['#bcd4ff', '#a8fff0'], moteV: [3, -18] },
  // The Cold Shift: no sun and nothing growing, only cold white work lamps on the walls, a dull grey haze and
  // a few flecks of snow in the air. The floor stays dark so pale bullets and muzzle flashes read on it.
  { amb: [0.66, 0.69, 0.71], gain: 0.95, shade: '#04070a', sun: [0.12, 0.9], pat: 'dapple', patC: '#dfe9ee', patA: 0, patS: 600, drift: [2, 3],
    fog: '#6e7c82', fogA: 0.11, fog2: '#8f9da3', ray: '#dfe9f0', rayA: 0.035,
    lights: [['#eef5fa', 200], ['#e2edf3', 180], ['#f4f8fb', 190]], mote: ['#d8e0e4', '#b8c3c8'], moteV: [4, 14], lamps: true },
];
const ITEM_C = { relic: '#ffd36b', graft: '#8dff7a', weapon: '#8fe8ff', consumable: '#9fffb0', heal: '#ff6f91', recon: '#c9a6ff' };
const PICK_C = { heal: '#ff4f7b', vestige: '#dcaaff', echo: '#9ff4ff' };

// ---------------------------------------------------------------- utils
// The screen is 640 high and 960 to 1138 wide, and can change while the game runs.
function size(w) { VW = w; BW = Math.ceil((w + PAD * 2) / Q) + 1; SW = BW + SM * 2; GX = Math.ceil((w + PAD * 2) / CELL) + 4; acc = new Float32Array(GX * GY * 4); }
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
// The masks take some tens of ms together, so they are made one piece at a time while the title screen is up;
// whatever is still missing when the first room is drawn is made on the spot.
let R = null;
// Follows the screen width. The same canvases are resized, never replaced, so dragging the window about leaks nothing.
// The edge masks are drawn in proportion to the screen and are simply stretched, so they are never made again.
function fit() {
  const w = clamp(Math.round(num(G.VW, VW0)), 320, 2560); if (w === VW) return;
  const cells = GX; size(w); forget(700); if (!R) return;          // (a resize is a hitch, not a slow computer)
  for (const [b, n] of [[R.L, BW], [R.M, BW], [R.A, BW], [R.B, BW], [R.S, SW], [R.N, SW], [R.F, Math.ceil(SW / 2)]]) b.c.width = n;
  if (cells !== GX) { R.grid.c.width = GX; R.gridData = R.grid.g.createImageData(GX, GY); }
  R.U.f = 0; R.view = null; slow.key = null;
}
const STEPS = [
  () => {
    const mk = (w, h) => { const c = canvas(w, h), g = c.getContext('2d'); return { c, g }; };
    R = { L: mk(BW, BH), M: mk(BW, BH), U: mk(BW * 2, BH * 2), A: mk(BW, BH), B: mk(BW, BH), S: mk(SW, SH), N: mk(SW, SH), F: mk(SW / 2, SH / 2), grid: mk(GX, GY), room: mk(560, 340), soft: mk(560, 340), tints: new Map() };
    R.gridData = R.grid.g.createImageData(GX, GY);
    // round falloff
    R.dot = maskCanvas(64, 64, (x, y) => { const d = Math.hypot(x - 31.5, y - 31.5) / 31.5; return d >= 1 ? 0 : Math.pow(1 - d * d, 2.1) * (0.72 + 0.28 * (1 - d)); });
    // flat-topped falloff used to hold the light neutral over a body
    R.body = maskCanvas(48, 48, (x, y) => 1 - smooth(0.5, 1, Math.hypot(x - 23.5, y - 23.5) / 23.5));
  },
  // torch cone, apex at (0, 64) pointing +x
  () => { R.cone = maskCanvas(128, 128, (x, y) => {
    const dy = y - 63.5, d = Math.hypot(x, dy) / 127, a = Math.abs(Math.atan2(dy, x + 1.5));
    return d >= 1 ? 0 : (0.75 * smooth(0.45, 0.16, a) + 0.25 * smooth(0.2, 0, a)) * Math.pow(1 - d, 0.9) * smooth(0, 0.1, d);
  }); },
  () => { R.noise = noiseTile(128); },
  () => { R.pats = { dapple: dappleTile() }; },
  () => { R.pats.caustic = causticTile(128); },
  // screen-edge falloffs: corner darkening and the low-health pulse
  () => { R.vig = vigMask(251, 171, 0.72, 1.25); },
  () => { R.edge = vigMask(240, 160, 0.74, 1.12); },
  () => { rayMask(); for (const m of MOODS) { tint(R.noise, 'n', m.fog); tint(R.noise, 'n', m.fog2); tint(R.vig, 'v', m.shade); tint(R.ray, 'r', m.ray); } tint(R.edge, 'e', '#ff1f45'); },
  () => { API.software = noCard(); },
];
let stepped = 0;
function init() { while (stepped < STEPS.length) STEPS[stepped++](); }
function warm() { if (stepped >= STEPS.length) return; try { STEPS[stepped++](); } catch (e) {} setTimeout(warm, 60); }
setTimeout(warm, 400);
// Is the browser drawing on the processor? Then the final stretch uses plain pixel copies, which cost less than half.
function noCard() {
  try {
    const g = canvas(1, 1).getContext('webgl', { failIfMajorPerformanceCaveat: true }); if (!g) return true;
    const e = g.getExtension('WEBGL_debug_renderer_info'), n = String(g.getParameter(e ? e.UNMASKED_RENDERER_WEBGL : g.RENDERER)), l = g.getExtension('WEBGL_lose_context'); if (l) l.loseContext();
    return /swiftshader|llvmpipe|softpipe|software|basic render/i.test(n);
  } catch (e) { return false; }
}
function vigMask(W, H, p, q) { return maskCanvas(W, H, (x, y) => { const u = Math.abs((x + 0.5) / W * 2 - 1), w = Math.abs((y + 0.5) / H * 2 - 1); return smooth(p, q, Math.cbrt(u * u * u + w * w * w)); }); }
let noiseA = null;                              // the noise values, kept so nothing has to be read back from a canvas
function noiseTile(n) {                        // tileable fractal noise as alpha
  const r = rng(77), oct = [4, 8, 16, 32].map(s => { const g = []; for (let i = 0; i < s * s; i++) g.push(r()); return [s, g]; });
  const at = (s, g, x, y) => { const X = x / n * s, Y = y / n * s, i = X | 0, j = Y | 0, fx = smooth(0, 1, X - i), fy = smooth(0, 1, Y - j), v = (a, b) => g[(b % s) * s + a % s];
    return (v(i, j) * (1 - fx) + v(i + 1, j) * fx) * (1 - fy) + (v(i, j + 1) * (1 - fx) + v(i + 1, j + 1) * fx) * fy; };
  noiseA = new Float32Array(n * n);
  return maskCanvas(n, n, (x, y) => { let s = 0, w = 0.5; for (const [k, g] of oct) { s += at(k, g, x, y) * w; w *= 0.5; } return noiseA[y * n + x] = smooth(0.28, 0.72, s); });
}
const lerp = (a, b, t) => a + (b - a) * t;
function causticTile(n) {                      // tileable web of bright refraction lines
  const r = rng(9), pts = []; for (let i = 0; i < 15; i++) pts.push([r() * n, r() * n]);
  const wrap = d => { d = Math.abs(d) % n; return d > n / 2 ? n - d : d; };
  return maskCanvas(n, n, (x, y) => {
    const X = x + 5 * Math.sin(y / n * TAU * 2) + 3 * Math.sin(x / n * TAU * 3 + 1), Y = y + 5 * Math.sin(x / n * TAU * 2 + 2) + 3 * Math.cos(y / n * TAU * 3);
    let a = 1e9, b = 1e9; for (const p of pts) { const d = Math.hypot(wrap(X - p[0]), wrap(Y - p[1])); if (d < a) { b = a; a = d; } else if (d < b) b = d; }
    const e = b - a; return 0.1 + 0.62 * Math.exp(-e * 0.22) + 0.28 * Math.exp(-e * 0.9);
  });
}
function dappleTile() {                        // canopy light: blotches with soft gaps
  const n = R.noise.width; return maskCanvas(n, n, (x, y) => lerp(0.08, 1, smooth(0.35, 0.8, noiseA[y * n + x])));
}
function tint(mask, name, color) {             // colourised copy of a mask, cached per colour
  const key = name + color; let c = R.tints.get(key); if (c) return c;
  if (R.tints.size > 160) R.tints.clear();
  c = canvas(mask.width, mask.height); const g = c.getContext('2d');
  g.drawImage(mask, 0, 0); g.globalCompositeOperation = 'source-in'; g.fillStyle = '#fff'; g.fillStyle = color; g.fillRect(0, 0, c.width, c.height);
  R.tints.set(key, c); return c;
}
const dot = color => tint(R.dot, 'd', color || '#ffffff');
const pats = new Map();                        // CanvasPattern per image: one fill covers any area without seams
function tile(g, img, size, ox, oy, w, h) {    // cover w x h with a repeating image, size in buffer px
  let p = pats.get(img); if (!p) { if (pats.size > 30) pats.clear(); pats.set(img, p = g.createPattern(img, 'repeat')); }
  const k = size / img.width; ox = mod(ox, size); oy = mod(oy, size);
  g.save(); g.setTransform(k, 0, 0, k, -ox, -oy); g.fillStyle = p; g.fillRect(ox / k, oy / k, w / k, h / k); g.restore();
}

// ---------------------------------------------------------------- baked room ambience
// Quarter-res map of the whole room holding ambient shade and sun, drawn over the flat ambient; rebuilt when the room changes.
// Each yield ends one frame's share, so walking into a room never costs one long frame (the screen is still fading in).
let baked = null, props = [], baking = null;
function* bake(room, ti, mood) {
  const w = num(room.w, VW0), h = num(room.h, VH), obs = arr(room.obstacles), W = Math.ceil(w / Q), H = Math.ceil(h / Q);
  const { c, g } = R.room, s = R.soft, r = rng((num(room.seed, 1) | 0) + 31);
  if (c.width < W || c.height < H) { c.width = Math.max(c.width, W); c.height = Math.max(c.height, H); }     // kept between rooms, only ever grows
  if (s.c.width < W || s.c.height < H) { s.c.width = Math.max(s.c.width, W); s.c.height = Math.max(s.c.height, H); }
  const me = baked = { room, ti, n: obs.length, w, h, W, H, ready: false };
  g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; g.clearRect(0, 0, c.width, c.height); g.fillStyle = mood.shade;
  props = [];
  g.setTransform(1 / Q, 0, 0, 1 / Q, 0, 0);
  for (let i = 0; i < 5; i++) {                // broad uneven light so large floors are not flat
    const R0 = 260 + r() * 260, x = r() * w, y = r() * h; g.globalAlpha = 0.2; g.drawImage(tint(R.dot, 'd', mood.shade), x - R0, y - R0, R0 * 2, R0 * 2);
  }
  yield;
  // soft layer: wall falloff, contact shade and sun shadows of blocks, drawn tiny and scaled up
  const sw = Math.ceil(W / 2.5), sh = Math.ceil(H / 2.5), sg = s.g; sg.setTransform(1, 0, 0, 1, 0, 0); sg.globalAlpha = 1; sg.clearRect(0, 0, s.c.width, s.c.height);
  sg.save(); sg.scale(sw / w, sh / h); sg.fillStyle = mood.shade;
  sg.globalAlpha = 0.4; sg.fillRect(0, 0, w, 26); sg.fillRect(0, h - 26, w, 26); sg.fillRect(0, 26, 26, h - 52); sg.fillRect(w - 26, 26, 26, h - 52);
  sg.globalAlpha = 0.25; sg.fillRect(40, 40, w - 80, 22); sg.fillRect(40, 62, 14, h - 102); sg.fillRect(w - 54, 62, 14, h - 102);
  for (const o of obs) {
    const lv = clamp(num(o.level, 2), 1, 3), dx = mood.sun[0] * LEVEL * lv * 1.1, dy = mood.sun[1] * LEVEL * lv * 1.1;
    sg.globalAlpha = 0.36; sg.beginPath(); hull(sg, o, o.x + o.w / 2 - dx * 1e3, o.y + o.h / 2 - dy * 1e3, Math.hypot(dx, dy)); sg.fill();
    sg.globalAlpha = 0.3; sg.fillRect(o.x - 9, o.y - 9, o.w + 18, o.h + 20);
  }
  sg.restore(); g.globalAlpha = 1; g.imageSmoothingEnabled = true; g.drawImage(s.c, 0, 0, sw, sh, 0, 0, w, h);
  yield;
  if (ti === 1) {                              // sun patches on the floor
    sg.globalAlpha = 1; sg.clearRect(0, 0, s.c.width, s.c.height); sg.save(); sg.scale(1 / Q, 1 / Q); shafts(sg, w, h, r); sg.restore();
    g.globalAlpha = 0.4; g.drawImage(s.c, 0, 0, W, H, 0, 0, w, h); yield;
  }
  // blocks always sit a little brighter than the floor so cover reads instantly, low ones most of all
  g.fillStyle = '#ffffff';
  for (const o of obs) {
    const lv = clamp(num(o.level, 2), 1, 3), T = LEVEL * lv; g.clearRect(o.x, o.y - T, o.w, o.h + T);
    g.globalAlpha = (lv === 1 ? 0.14 : 0.07) * (mood.lamps ? 0.6 : 1); g.fillRect(o.x, o.y - T, o.w, o.h); g.globalAlpha = lv === 1 ? 0.06 : 0.02; g.fillRect(o.x, o.y + o.h - T, o.w, T);
  }
  // seeded ambient lights live on the walls and at the feet of blocks, never in open floor
  props = [];
  if (mood.lamps) { lampProps(room, mood, r); me.ready = true; return; }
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
  me.ready = true;
}
// Work lamps: placed where art.js hangs them (so a fixture and its light always agree), each throwing a cone into the room.
function lampProps(room, mood, r) {
  let list = null;
  try { list = G.art && G.art.coldLamps ? G.art.coldLamps(room) : null; } catch (e) { list = null; }
  if (!Array.isArray(list) || !list.length) {                   // art.js missing: lamps on the side walls, halfway along
    const w = num(room.w, VW0), h = num(room.h, VH); list = [{ x: 32, y: h * (0.3 + r() * 0.4), a: 0 }, { x: w - 32, y: h * (0.3 + r() * 0.4), a: Math.PI }];
  }
  for (let i = 0; i < list.length && i < 12; i++) {
    const l = list[i]; if (!l || l.swing || !isFinite(l.x) || !isFinite(l.y)) continue;
    const [col, rad] = mood.lights[i % mood.lights.length], a = num(l.a, 0), c = Math.cos(a), s = Math.sin(a), bits = [];
    for (let k = -1; k <= 1; k++) bits.push([c * 15 - s * k * 5, s * 15 + c * k * 5, 1.6, r() * TAU]);
    props.push({ x: l.x, y: l.y, c: l.faulty ? '#ffd8a8' : col, r: rad * (0.9 + r() * 0.25), ph: r() * TAU, bits, faulty: !!l.faulty, a });
  }
}
function shafts(g, w, h, r) {                  // sun through broken panes: slanted patches split by mullions
  const n = 3 + Math.floor(r() * 2);
  for (let i = 0; i < n; i++) {
    const x = w * (i + 0.25 + r() * 0.5) / n - 60, y = h * (0.08 + r() * 0.5), pw = 34 + r() * 26, len = 190 + r() * 170, panes = 2 + Math.floor(r() * 2), sl = len * 0.55;
    for (let k = 0; k < panes; k++) {
      const px = x + k * (pw + 11), gr = g.createLinearGradient(0, y, 0, y + len), col = r() < 0.2 ? '255,170,190' : '255,196,96';
      gr.addColorStop(0, `rgba(${col},0)`); gr.addColorStop(0.18, `rgba(${col},0.9)`); gr.addColorStop(0.65, `rgba(${col},0.6)`); gr.addColorStop(1, `rgba(${col},0)`);
      g.fillStyle = gr;
      for (const [grow, al] of [[5, 0.25], [2, 0.35], [-1, 0.6]]) { g.globalAlpha = al; g.beginPath(); g.moveTo(px - grow, y); g.lineTo(px + pw + grow, y); g.lineTo(px + pw + sl + grow, y + len); g.lineTo(px + sl - grow, y + len); g.fill(); }
    }
  }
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
function inBeam(o, x, y, aim) {
  const cx = o.x + o.w / 2 - x, cy = o.y + o.h / 2 - y, d = Math.hypot(cx, cy) || 1, half = Math.asin(Math.min(1, Math.hypot(o.w, o.h) / 2 / d));
  let a = Math.atan2(cy, cx) - aim; a = Math.abs(a - Math.round(a / TAU) * TAU); return a < 0.47 + half;
}
// Light a player throws, with blocks and enemies carved out of it. Result is added to L.
function playerLight(p, v, view, q, t) {
  const A = R.A.g, B = R.B.g, L = R.L.g, x = p.x, y = p.y - num(p.z, 0) * 0.5, aim = num(p.aim, 0), col = p.color || '#7ff7ff';
  const ly = y - 22;                            // the lamp sits at chest height; shadows still start from the feet
  const dim = p.downed ? 0.45 + 0.2 * Math.sin(t * 5) : 1, reach = 480;
  A.globalCompositeOperation = 'source-over'; A.setTransform(1, 0, 0, 1, 0, 0); A.clearRect(0, 0, BW, BH);
  A.setTransform(1 / Q, 0, 0, 1 / Q, -view.x / Q, -view.y / Q); A.globalCompositeOperation = 'screen';   // screen: overlaps saturate softly and keep their hue
  A.globalAlpha = 0.72 * dim; A.drawImage(dot(mixWhite(col, 0.16)), x - 235, ly - 235, 470, 470);
  if (!p.downed) {
    A.save(); A.translate(x, ly); A.rotate(aim); A.globalAlpha = 1;
    A.drawImage(tint(R.cone, 'c', mixWhite(col, 0.2)), 2, -reach / 2, reach, reach); A.restore();
    const s = num(p.sinceFire, 9);
    if (s < 0.06) { const m = 1 - s / 0.06, r = 120 + 50 * m; A.globalAlpha = 0.3 + 0.35 * m; A.drawImage(dot(mixWhite(gunColor(p), 0.1)), x + Math.cos(aim) * 28 - r, y - 10 + Math.sin(aim) * 28 - r, r * 2, r * 2); }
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
    // skip blocks that neither the round lamp nor the torch beam can reach
    // (one that is itself off screen can only throw its shadow further off screen)
    if (o.x > view.x + view.w || o.x + o.w < view.x || o.y - LEVEL * num(o.level, 2) > view.y + view.h || o.y + o.h < view.y) continue;
    if (d > 0 && d < reach && (d < 225 || (!p.downed && inBeam(o, x, y, aim)))) list.push([d, o]);
  }
  list.sort((a, b) => b[0] - a[0]);
  const ax = view.x, ay = view.y;
  for (const [d, o] of list) {
    const lv = clamp(num(o.level, 2), 1, 3), T = LEVEL * lv, low = lv === 1, len = low ? 34 + Math.min(40, d * 0.14) : 560;
    B.globalCompositeOperation = 'destination-out'; B.globalAlpha = low ? (q > 1 ? 0.45 : 0.65) : (q > 1 ? 0.62 : 0.85);
    if (q > 1) {                                // two offset copies make a soft penumbra
      const ca = Math.atan2(o.y + o.h / 2 - y, o.x + o.w / 2 - x), jx = -Math.sin(ca) * 6, jy = Math.cos(ca) * 6;
      B.beginPath(); hull(B, o, x + jx, y + jy, len); B.fill(); B.beginPath(); hull(B, o, x - jx, y - jy, len); B.fill();
    } else { B.beginPath(); hull(B, o, x, y, len); B.fill(); }
    // the block itself catches the light: top always, front face only when lit from below
    const sx = (o.x - ax) / Q, sw = o.w / Q, sy = (o.y - T - ay) / Q, topH = o.h / Q, face = T / Q;
    if (sx + sw < 0 || sy + topH + face < 0 || sx > BW || sy > BH) continue;
    B.globalAlpha = 1; B.fillRect(o.x, o.y - T, o.w, o.h + T); B.globalCompositeOperation = 'lighter';
    const cut = (y0, h0, a) => {               // same pixels of the unshadowed light, cropped to the buffer
      const l = Math.max(0, sx), r = Math.min(BW, sx + sw), u = Math.max(0, y0), b = Math.min(BH, y0 + h0); if (r - l < 0.1 || b - u < 0.1) return;
      B.globalAlpha = a; B.drawImage(R.A.c, l, u, r - l, b - u, ax + l * Q, ay + u * Q, (r - l) * Q, (b - u) * Q);
    };
    cut(sy, topH, low ? 0.95 : 0.6); cut(sy + topH, face, y > o.y + o.h - 6 ? 1 : 0.22);
  }
  B.globalAlpha = 1;
  L.save(); L.setTransform(1, 0, 0, 1, 0, 0); L.globalAlpha = 1; L.drawImage(R.B.c, 0, 0); L.restore();
}

// ---------------------------------------------------------------- bullets as lights
// Every bullet is splatted with a smooth 3x3 kernel into a tiny colour grid that is stretched over the
// light map. Cost barely depends on the count, nothing is dropped, and lights never pop between cells.
const rgbs = new Map(), wx = [0, 0, 0], wy = [0, 0, 0];
function rgbOf(c) {
  let p = rgbs.get(c); if (p) return p;
  p = hex3(c); if (!p) { const g = R.soft.g; g.fillStyle = '#ffffff'; g.fillStyle = c || '#ffffff'; const f = String(g.fillStyle), m = f.match(/[\d.]+/g); p = hex3(f) || (m && m.length > 2 ? [+m[0], +m[1], +m[2]] : [255, 255, 255]); }
  if (rgbs.size > 300) rgbs.clear(); rgbs.set(c, p); return p;
}
function splat(list, view, gain, size) {
  for (let i = 0; i < list.length; i++) {
    const b = list[i]; if (!b) continue; const X = (b.x - view.x) / CELL + 1.5, Y = (b.y - view.y) / CELL + 1.5, i0 = Math.floor(X), j0 = Math.floor(Y);
    if (!(i0 > 0 && j0 > 0 && i0 < GX - 1 && j0 < GY - 1)) continue;
    const u = X - i0 - 0.5, w = Y - j0 - 0.5, c = rgbOf(b.c || b.color), a = gain * (0.55 + num(b.r || b.size, size) / size * 0.45) * (b.delay > 0 ? 0.5 : 1);
    wx[0] = 0.5 * (0.5 - u) * (0.5 - u); wx[1] = 0.75 - u * u; wx[2] = 0.5 * (0.5 + u) * (0.5 + u);
    wy[0] = 0.5 * (0.5 - w) * (0.5 - w); wy[1] = 0.75 - w * w; wy[2] = 0.5 * (0.5 + w) * (0.5 + w);
    for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) { const k = ((j0 + y - 1) * GX + i0 + x - 1) * 4, m = a * wx[x] * wy[y]; acc[k] += c[0] * m; acc[k + 1] += c[1] * m; acc[k + 2] += c[2] * m; acc[k + 3] += m; }
  }
}
function bulletLights(L, eb, pb, view) {
  if (!eb.length && !pb.length) return;
  acc.fill(0); splat(eb, view, 0.95, 6); splat(pb, view, 0.75, 3);
  const d = R.gridData.data;
  for (let k = 0; k < acc.length; k += 4) { const m = acc[k + 3]; if (m < 0.004) { d[k + 3] = 0; continue; } d[k] = acc[k] / m; d[k + 1] = acc[k + 1] / m; d[k + 2] = acc[k + 2] / m; d[k + 3] = 215 * (1 - Math.exp(-m)); }
  R.grid.g.putImageData(R.gridData, 0, 0); L.globalAlpha = 1; L.drawImage(R.grid.c, view.x - CELL, view.y - CELL, GX * CELL, GY * CELL);
}

// ---------------------------------------------------------------- slow layer
// (returns true when it did the work this frame)
// Ambient, baked shade, drifting pattern, haze, beams and the room's own lights all move by a fraction of a
// pixel per frame, so they are rendered a few times a second into a larger room-anchored buffer and reused.
const slow = { x: 0, y: 0, t: -9, key: null, age: 0 };
function slowLayer(view, mood, ti, t, q) {
  const inside = view.x >= slow.x && view.y >= slow.y && view.x + view.w <= slow.x + SW * Q && view.y + view.h <= slow.y + SH * Q;
  if (inside && slow.key === baked && slow.q === q && Math.abs(t - slow.t) < 1 && slow.age < (q > 1 ? 5 : 11)) return false;
  slow.x = view.x - SM * Q; slow.y = view.y - SM * Q; slow.key = baked; slow.q = q; slow.t = t; slow.age = 0;
  const g = R.S.g, F = R.F.g, fw = R.F.c.width, fh = R.F.c.height, ox = slow.x / Q, oy = slow.y / Q;
  g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
  g.fillStyle = `rgb(${mood.amb.map(a => Math.round(a * 127.5)).join()})`; g.fillRect(0, 0, SW, SH); g.drawImage(R.room.c, -ox, -oy);
  F.globalCompositeOperation = 'copy'; F.globalAlpha = mood.fogA;
  tile(F, tint(R.noise, 'n', mood.fog), 350 / Q, (ox + t * 9 / Q) / 2, (oy + (t * 4 + Math.sin(t * 0.3) * 12) / Q) / 2, fw, fh);
  if (q > 1) { F.globalCompositeOperation = 'source-over'; F.globalAlpha = mood.fogA * 0.4; tile(F, tint(R.noise, 'n', mood.fog2), 525 / Q, (ox - t * 14 / Q) / 2 + 30, (oy + t * 5 / Q) / 2 + 12, fw, fh); }
  g.globalCompositeOperation = 'lighter'; g.globalAlpha = 0.6; g.drawImage(R.F.c, 0, 0, fw * 2, fh * 2);
  if (q > 1 && mood.patA > 0) {                 // canopy dapple, glass refraction or underwater caustics
    const N = R.N.g, S = mood.patS / Q, img = R.pats[mood.pat], dx = mood.drift[0] * t / Q, dy = mood.drift[1] * t / Q;
    N.globalAlpha = 1; N.globalCompositeOperation = 'copy'; tile(N, img, S, ox + dx, oy + dy, SW, SH);
    N.globalCompositeOperation = 'destination-in'; tile(N, img, S * 0.83, ox - dy + 31, oy + dx * 0.8 + 17, SW, SH);
    N.globalCompositeOperation = 'source-in'; N.fillStyle = mood.patC; N.fillRect(0, 0, SW, SH);
    g.globalAlpha = mood.patA * mood.gain; g.drawImage(R.N.c, 0, 0);
  }
  if (q > 1) rays(g, mood, ti, t, ox, oy);
  g.setTransform(1 / Q, 0, 0, 1 / Q, -ox, -oy);
  for (const s of props) {
    const r = s.r * (1 + 0.05 * Math.sin(t * 1.3 + s.ph)), reach = s.a == null ? r : r * 2.2;
    if (s.x + reach > slow.x && s.x - reach < slow.x + SW * Q && s.y + reach > slow.y && s.y - reach < slow.y + SH * Q) {
      const k = propLevel(s, t) * mood.gain;
      if (s.a != null) {                        // a work lamp: a small hot spot at the fixture and a long cone onto the floor
        g.globalAlpha = k * 0.4; g.drawImage(dot(s.c), s.x - r * 0.45, s.y - r * 0.45, r * 0.9, r * 0.9);
        g.save(); g.translate(s.x, s.y); g.rotate(s.a); g.globalAlpha = k * 0.55; g.drawImage(tint(R.cone, 'c', s.c), -r * 0.15, -r * 0.85, r * 2.1, r * 1.7); g.restore();
      } else { g.globalAlpha = k * 0.62; g.drawImage(dot(s.c), s.x - r, s.y - r, r * 2, r * 2); }
    }
  }
  return true;
}

// ---------------------------------------------------------------- draw
function buildMap(view, v, room, ti, mood, accent, t, q) {
  const vis = (x, y, r) => x + r > view.x && x - r < view.x + view.w && y + r > view.y && y - r < view.y + view.h;
  const L = R.L.g, M = R.M.g;

  L.setTransform(1, 0, 0, 1, 0, 0); L.globalAlpha = 1; L.globalCompositeOperation = 'source-over'; L.clearRect(0, 0, BW, BH);
  L.setTransform(1 / Q, 0, 0, 1 / Q, -view.x / Q, -view.y / Q); L.globalCompositeOperation = 'screen';
  const glow = (c, x, y, r, a) => { if (a > 0.01 && vis(x, y, r)) { L.globalAlpha = Math.min(1, a); L.drawImage(dot(c), x - r, y - r, r * 2, r * 2); } };

  // --- the room
  const doors = room.doors || {}, rw = num(room.w, VW0), rh = num(room.h, VH), open = !!room.doorsOpen;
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

  // the Cold Shift's swinging lamp: its light pool sways with it
  if (MOODS[ti].lamps && G.art && G.art.swingLamp) {
    let l = null; try { l = G.art.swingLamp(); } catch (e) { l = null; }
    if (l && l.seed === (num(room.seed, 0) | 0) && isFinite(l.x) && isFinite(l.y)) {
      const s = Math.sin(num(l.a, 0)); glow('#eef5fa', l.x, l.y + 6, 55, 0.6); glow('#e6eff4', l.x + s * 140, l.y + 110, 150, 0.55);
    }
  }

  // --- the fight
  for (const p of arr(v.players)) if (p) playerLight(p, v, view, q, t);
  bulletLights(L, arr(v.ebul), arr(v.pbul), view);
  for (const e of arr(v.enemies)) {
    if (!e || e.dead) continue; const r = num(e.r, 12), c = e.color || (e.def && e.def.color) || '#ff4f7b';
    const born = e.spawnT > 0 ? clamp(1 - e.spawnT / (e.isBoss ? 1.8 : 0.9), 0.1, 1) : 1;
    if (e.isBoss) { glow(c, e.x, e.y, r * 8.5 + 10 * Math.sin(t * 2.4), 0.8 * born); }
    else { glow(c, e.x, e.y, (48 + r * 4.4) * (e.elite ? 1.25 : 1), 0.62 * born); }
  }
  let ns = 0; for (const s of arr(v.shocks)) {
    if (!s || ++ns > 14) break; const k = 1 - clamp(num(s.t, 0) / (num(s.dur, 0.25) || 0.25), 0, 1), r = clamp(num(s.max, 60) * 2.4, 60, 420);
    glow(mixWhite(s.c || '#ffd9a0', 0.25), s.x, s.y, r, 0.85 * k * Math.sqrt(k));
  }

  // --- slow layer, darker corners (here rather than in post, so lights cut through), then every light on top
  M.globalCompositeOperation = 'source-over'; M.globalAlpha = 1;
  if (slow.key) M.drawImage(R.S.c, (slow.x - view.x) / Q, (slow.y - view.y) / Q);
  else { M.fillStyle = `rgb(${mood.amb.map(a => Math.round(a * 127.5)).join()})`; M.fillRect(0, 0, BW, BH); }      // first frames of a room, still behind the fade
  M.globalAlpha = 0.5; M.drawImage(tint(R.vig, 'v', mood.shade), 0, 0, BW, BH);
  M.globalCompositeOperation = 'lighter'; M.globalAlpha = mood.gain; M.drawImage(R.L.c, 0, 0);
  M.setTransform(1 / Q, 0, 0, 1 / Q, -view.x / Q, -view.y / Q); M.fillStyle = '#8a7056';
  // Floor hazards that are warning or striking keep their warm warning colour even in a dark corner.
  M.globalCompositeOperation = 'lighten'; M.globalAlpha = 1;
  for (const h of arr(room.hazards)) {
    if (!h || !h.s || h.s === 'rest' || room.cleared) continue; const r = clamp(num(h.r, 70), 40, 280) * 1.25;
    if (h.cols) { const w = h.cols * num(h.size, 80), z = h.rows * num(h.size, 80); M.fillRect(h.x - w / 2, h.y - z / 2, w, z); }
    else if (h.x2) M.fillRect(Math.min(h.x, h.x2), h.y - 16, Math.abs(h.x2 - h.x), 32);
    else if (vis(h.x, h.y, r)) M.drawImage(tint(R.body, 'b', '#8a7056'), h.x - r, h.y - r, r * 2, r * 2);
  }
  // Bodies keep the colours they were painted with: the map returns to neutral on top of them, and only ever
  // brighter while a monster winds up (its own glow is kept), so the warning stands out wherever it happens.
  M.globalCompositeOperation = 'source-over';
  const calm = tint(R.body, 'b', '#848484'), hot = tint(R.body, 'b', '#a4a4a4');
  for (const h of arr(room.hazards)) if (h && h.type === 'bell' && vis(h.x, h.y, 50)) { M.globalAlpha = 0.9; M.drawImage(calm, h.x - 34, h.y - 52, 68, 78); }
  for (const e of arr(v.enemies)) if (e && !e.dead && !(e.spawnT > 0)) {
    const r = num(e.r, 12), up = clamp(num(e.artH, r), r, r * 4), ant = clamp(num(e.an && e.an.ant, 0), 0, 1), x = e.x, y = e.y + r * 0.5 - (up + r * 0.5) / 2, w = r * 1.7 + 6, h = Math.max(w, up * 0.75 + r * 0.6);
    if (!vis(x, y, Math.max(w, h))) continue; M.globalAlpha = 0.85 * (1 - 0.8 * ant); M.drawImage(calm, x - w, y - h, w * 2, h * 2);
    if (ant > 0.05) { M.globalCompositeOperation = 'lighten'; M.globalAlpha = ant; M.drawImage(hot, x - w * 1.15, y - h * 1.15, w * 2.3, h * 2.3); M.globalCompositeOperation = 'source-over'; }
  }
  for (const p of arr(v.players)) if (p && vis(p.x, p.y, 60)) { M.globalAlpha = 0.95; M.drawImage(calm, p.x - 25, p.y - num(p.z, 0) - 54, 50, 86); }
  M.setTransform(1, 0, 0, 1, 0, 0);
}
// Smoothly enlarge the finished map once, so the full-screen draw can be a plain pixel copy. On a processor a
// filtered full-screen stretch costs more than twice as much; finer steps are used when the canvas is large.
function enlarge(K) {
  const f = API.software !== false && K > 1.3 && API.quality > 1 ? 3 : 2, U = R.U;
  if (U.f !== f) { U.f = f; U.c.width = Math.ceil(BW * f); U.c.height = Math.ceil(BH * f); }
  U.g.globalCompositeOperation = 'copy'; U.g.drawImage(R.M.c, 0, 0, U.c.width, U.c.height);
}
function drawLight(ctx, v) {
  const q = API.quality | 0; if (q <= 0 || !v || !v.room) return;
  fit(); if (stepped < STEPS.length) init();
  const room = v.room, ti = mod(num(v.themeIndex, 0) | 0, MOODS.length), mood = MOODS[ti], cam = v.cam || { x: 0, y: 0 }, t = num(v.t, 0);
  const theme = v.theme || {}, accent = theme.accent || '#8ff', px = num(cam.x, 0), py = num(cam.y, 0);
  let K = 1; try { const m = ctx.getTransform(); K = Math.hypot(m.a, m.b) || 1; } catch (e) {}
  // One piece of the background work per frame: a share of a new room, or the slow layer, or neither.
  let busy = false;
  if (!baked || baked.room !== room || baked.ti !== ti || baked.n !== arr(room.obstacles).length || baked.w !== num(room.w, VW0)) {
    const same = baked && baked.room === room; baking = bake(room, ti, mood); R.view = null; slow.key = null;
    if (same) { while (!baking.next().done); baking = null; }          // blocks changed in plain sight: no fade to hide behind, so all at once
  }
  if (baking) { busy = true; if (baking.next().done) baking = null; }
  // The light map is rebuilt every other frame and re-placed in room space in between; it is rebuilt at once
  // if the camera has outrun its margin, the room changed, or time was paused or skipped.
  const old = R.view, far = old && (Math.abs(px - old.cx) > 9 || Math.abs(py - old.cy) > 9 || Math.abs(t - old.t) > 0.1), due = !old || far || old.key !== baked || old.q !== q || ++old.age > (q > 1 ? 1 : 2);
  // snapped to its own grid, so edges do not crawl while the camera scrolls
  const nv = { x: Math.floor((px - PAD) / Q) * Q, y: Math.floor((py - PAD) / Q) * Q, w: BW * Q, h: BH * Q, cx: px, cy: py, t, q, key: baked, age: 0 };
  slow.age++;
  if (!busy && !due) busy = slowLayer(nv, mood, ti, t, q);
  if (due) {
    // it has to be redone now if the camera left it or the look changed; otherwise it waits for a free frame
    if (!busy && !(slow.key === baked && slow.q === q && nv.x >= slow.x && nv.y >= slow.y && nv.x + nv.w <= slow.x + SW * Q && nv.y + nv.h <= slow.y + SH * Q)) slowLayer(nv, mood, ti, t, q);
    R.view = null; buildMap(nv, v, room, ti, mood, accent, t, q); enlarge(K); R.view = nv;
  }
  const view = R.view, U = R.U, vis = (x, y, r) => x + r > view.x && x - r < view.x + view.w && y + r > view.y && y - r < view.y + view.h;
  ctx.globalAlpha = 1; ctx.shadowBlur = 0; ctx.globalCompositeOperation = 'overlay'; ctx.imageSmoothingEnabled = API.software === false && K > 1.3;
  ctx.drawImage(U.c, view.x, view.y, view.w, view.h);
  ctx.imageSmoothingEnabled = true;
  ctx.globalCompositeOperation = 'lighter';
  rims(ctx, v, view); flares(ctx, v, vis, accent, t, q);
  for (const s of props) {                      // the little growths / shards the ambient lights come from
    if (!vis(s.x, s.y, 40)) continue; const k = propLevel(s, t), d = dot(s.c), w = dot('#ffffff');
    for (const [bx, by, r, ph] of s.bits) { const a = k * (0.65 + 0.35 * Math.sin(t * 1.7 + ph)), x = s.x + bx, y = s.y + by; ctx.globalAlpha = a * 0.8; ctx.drawImage(d, x - r * 3, y - r * 3, r * 6, r * 6); ctx.globalAlpha = a * 0.7; ctx.drawImage(w, x - r, y - r, r * 2, r * 2); }
  }
}
function propLevel(s, t) {
  if (s.faulty) { const f = Math.sin(t * 2.1 + s.ph) + Math.sin(t * 5.3 + s.ph * 2); return f > 1.55 ? 0.35 : 0.95; }   // a dying ship lamp
  return 0.8 + 0.2 * Math.sin(t * 0.9 + s.ph);
}
// A little real glow where something bursts: explosions, muzzle flashes, the portal. The map can only lift what is
// painted, and floors are dark. Drawn under all bullets, kept faint, and fainter still when many go off together.
function flares(ctx, v, vis, accent, t, q) {
  const put = (c, x, y, r, a) => { if (vis(x, y, r)) { ctx.globalAlpha = a; ctx.drawImage(dot(c), x - r, y - r, r * 2, r * 2); } };
  const sh = arr(v.shocks), n = Math.min(sh.length, q > 1 ? 6 : 3), share = 1 / (1 + n * 0.3);
  for (let i = sh.length - n; i < sh.length; i++) { const s = sh[i]; if (!s) continue; const k = 1 - clamp(num(s.t, 0) / (num(s.dur, 0.25) || 0.25), 0, 1); put(s.c || '#ffd9a0', s.x, s.y, clamp(num(s.max, 60) * 1.15, 30, 200), 0.5 * k * share); }
  for (const p of arr(v.players)) { const m = p && !p.downed ? 1 - num(p.sinceFire, 9) / 0.07 : 0; if (m > 0) put(gunColor(p), p.x + Math.cos(p.aim) * 28, p.y - 10 + Math.sin(p.aim) * 28, 44, 0.24 * m); }
  if (v.room.portal) put(accent, v.room.portal.x, v.room.portal.y, 120, 0.2 + 0.04 * Math.sin(t * 2.2));
}
function gunColor(p) { const g = G.WEAPONS && p.weapon && G.WEAPONS[p.weapon.id]; return (g && g.color) || p.bulletColor || p.color || '#8fffe0'; }
// Thin highlight on block edges that face a player's lamp.
function rims(ctx, v, view) {
  if (API.quality < 2) return;
  for (const p of arr(v.players)) {
    if (!p || p.downed) continue; ctx.fillStyle = mixWhite(p.color || '#7ff7ff', 0.35);
    for (const o of arr(v.room.obstacles)) {
      const nx = clamp(p.x, o.x, o.x + o.w), ny = clamp(p.y, o.y, o.y + o.h), dx = nx - p.x, dy = ny - p.y, d = Math.hypot(dx, dy); if (d > 280 || d <= 0) continue;
      const ang = Math.atan2(dy, dx) - num(p.aim, 0), face = Math.max(0, Math.cos(ang)), k = (1 - d / 280) * (0.3 + 0.7 * face * face * face); if (k < 0.04) continue;
      const T = LEVEL * clamp(num(o.level, 2), 1, 3), x0 = o.x + 1, x1 = o.x + o.w - 1, yt = o.y - T + 1, yb = o.y + o.h - T;
      if (x1 < view.x || x0 > view.x + view.w || yb < view.y || yt > view.y + view.h) continue; ctx.globalAlpha = 0.6 * k;
      if (p.y > o.y + o.h) ctx.fillRect(x0, yb - 0.75, x1 - x0, 1.5); else if (p.y < o.y) ctx.fillRect(x0, yt - 0.75, x1 - x0, 1.5);
      if (p.x < o.x) ctx.fillRect(x0 - 0.75, yt, 1.5, yb - yt); else if (p.x > o.x + o.w) ctx.fillRect(x1 - 0.75, yt, 1.5, yb - yt);
    }
  }
}

// ---------------------------------------------------------------- post
const motes = [];                               // 38 of them on a 960 screen, more on a wider one, so the air is equally full
{ const r = rng(4242); for (let i = 0; i < 100; i++) motes.push({ x: r() * 2000, y: r() * 2000, d: r(), ph: r() * TAU, s: r(), big: i < 8 }); }
function drawPost(ctx, v) {
  if (!v) return; const q = API.quality | 0; fit(); if (stepped < STEPS.length) init();
  const ti = mod(num(v.themeIndex, 0) | 0, MOODS.length), mood = MOODS[ti], cam = v.cam || { x: 0, y: 0 }, t = num(v.t, 0), cxm = num(cam.x, 0), cym = num(cam.y, 0);
  let hurt = 0; for (const p of arr(v.players)) if (p && !p.downed && p.hp > 0 && p.maxHp > 0) hurt = Math.max(hurt, 1 - p.hp / p.maxHp / 0.3);
  if (q <= 0 && hurt <= 0) return;
  ctx.shadowBlur = 0; ctx.globalCompositeOperation = 'source-over';
  if (hurt > 0) { ctx.imageSmoothingEnabled = false; ctx.globalAlpha = (0.42 + 0.16 * Math.sin(t * 5.2)) * (0.55 + 0.45 * clamp(hurt, 0, 1)); ctx.drawImage(tint(R.edge, 'e', '#ff1f45'), 0, 0, VW, VH); }
  ctx.imageSmoothingEnabled = true; if (q > 0) { let K = 1; try { const m = ctx.getTransform(); K = Math.hypot(m.a, m.b) || 1; } catch (e) {} particles(ctx, mood, ti, t, cxm, cym, q, K); }
}
function rays(g, mood, ti, t, ox, oy) {         // broad slanted beams, fixed to the room and slowly breathing
  const img = tint(rayMask(), 'r', mood.ray), step = 86; g.save(); g.globalCompositeOperation = 'lighter';
  for (let i = Math.floor((ox - 130) / step); i * step < ox + SW; i++) {
    const a = 0.5 + 0.5 * Math.sin(t * (0.23 + mod(i, 4) * 0.07) + i * 2.4), w = 34 + mod(i * 7, 27);
    g.setTransform(1, 0, ti === 2 ? 0.16 * Math.sin(t * 0.3 + i) + 0.2 : 0.42, 1, i * step + mod(i * 37, 50) - ox, 4 - oy); g.globalAlpha = mood.rayA * (0.4 + a); g.drawImage(img, 0, 0, w, 150 + 40 * mod(i, 2));
  }
  g.restore();
}
function rayMask() { return R.ray || (R.ray = maskCanvas(32, 64, (x, y) => Math.pow(Math.sin((x + 0.5) / 32 * Math.PI), 1.5) * Math.pow(1 - y / 64, 1.2) * smooth(0, 0.06, y / 64 + 0.02))); }
const bokeh = [];                               // the big soft specks, drawn once at screen size so they are plain copies too
function speck(i, r, c, K) {
  const n = Math.max(2, Math.round(r * 2 * K)); let b = bokeh[i]; if (b && b.n === n && b.col === c) return b;
  b = b || { c: canvas(n, n) }; b.n = n; b.col = c; b.c.width = b.c.height = n; b.c.getContext('2d').drawImage(dot(c), 0, 0, n, n); return bokeh[i] = b;
}
function particles(ctx, mood, ti, t, camx, camy, q, K) {
  const n = Math.min(motes.length, Math.round((mood.lamps ? 30 : 38) * VW / VW0)), W = VW + 120, H = VH + 120; ctx.globalCompositeOperation = 'lighter';
  for (let i = q > 1 ? 0 : 20; i < n; i++) {
    const m = motes[i], par = 1.08 + m.d * (m.big ? 0.75 : 0.3), sp = 0.6 + m.s;
    const x = mod(m.x + mood.moteV[0] * sp * t + Math.sin(t * 0.7 + m.ph) * 14 - camx * par, W) - 60, y = mod(m.y + mood.moteV[1] * sp * t + Math.cos(t * 0.5 + m.ph) * 9 - camy * par, H) - 60;
    const c = mood.mote[i & 1], tw = 0.5 + 0.5 * Math.sin(t * (ti === 1 ? 3.2 : 1.3) * (0.6 + m.s) + m.ph);
    if (m.big) { const r = 16 + m.s * 26; ctx.globalAlpha = 0.05 + 0.045 * tw; const b = speck(i, r, c, K); ctx.imageSmoothingEnabled = false; ctx.drawImage(b.c, Math.round((x - r) * K) / K, Math.round((y - r) * K) / K, b.n / K, b.n / K); ctx.imageSmoothingEnabled = true; continue; }
    const r = 1.6 + m.s * 1.7; ctx.globalAlpha = 0.14 + 0.36 * tw;       // dim and tiny: never mistaken for a bullet
    if (ti === 1) ctx.drawImage(dot(c), x - r * 2.6, y - r * 0.8, r * 5.2, r * 1.6); else ctx.drawImage(dot(c), x - r * 1.5, y - r * 1.5, r * 3, r * 3);
  }
}

// ---------------------------------------------------------------- public API and auto quality
const now = () => performance.now();
let cost = 0, warned = false;
// Automatic quality. Canvas work is often finished after our own timers stop, so what counts is how fast frames really
// arrive, judged in half-second windows. Four slow windows (about 2 s) step down. A single slow window means nothing,
// (three when it is very slow), long gaps (loading, another tab) are thrown away, and each new room gets a moment to settle.
// Going back up is only tried after a long smooth stretch and only when a room changes, behind the fade. If high is
// too slow again the next try takes four times as long, and after the second failure it stays low for good.
const WIN = 500, SLOW = 21, FAST = 18.2;        // ms: window length, frame time that counts as slow (below 48 a second), and as smooth
const A = { last: 0, big: 0, sum: 0, n: 0, slow: 0, calm: 0, rest: 1500, room: null, set: 2, wait: 20000, fails: 0, upAt: -1e9, newRoom: false };
function forget(rest) { A.sum = A.n = 0; A.rest = Math.max(A.rest, rest); }
function autoQuality(room) {
  const t = now(), gap = t - A.last; A.last = t;
  if (API.quality !== A.set || !API.auto) {     // Options changed it: start over from the player's choice and touch nothing
    A.set = API.quality; A.slow = A.calm = A.fails = 0; A.wait = 20000; A.upAt = -1e9; forget(1000); if (!API.auto || API.quality < 1) return;
  }
  if (room !== A.room) { A.room = room; A.newRoom = true; forget(700); }
  A.big = gap > 250 && gap < 2000 ? A.big + 1 : 0;                       // one long gap is a hitch, a string of them is a very slow computer
  if (gap > 250 && A.big < 4 || typeof document !== 'undefined' && document.hidden) { forget(500); return; }
  if (A.rest > 0) { A.rest -= gap; A.sum = A.n = 0; }
  else {
    A.sum += gap; A.n++;
    if (A.sum >= WIN) {
      const ms = A.sum / A.n; A.sum = A.n = 0; API.frameMs = ms;
      if (ms > SLOW) { A.slow += ms > 100 ? 2 : ms > 33 ? 1.4 : 1; A.calm = 0; } else { A.slow = Math.max(0, A.slow - 2); A.calm = ms < FAST ? A.calm + WIN : 0; }
    }
  }
  if (API.quality > 1 && A.slow >= 4) {
    if (t - A.upAt < 60000) { A.fails++; A.wait *= 4; }
    API.quality = A.set = 1; A.slow = A.calm = 0; forget(500);
  } else if (API.quality === 1 && A.newRoom && A.calm >= A.wait && A.fails < 2) { API.quality = A.set = 2; A.upAt = t; A.slow = A.calm = 0; }
  A.newRoom = false;
}
// The only save/restore on the game's context, so a failure in here can never leak state into the HUD.
function guard(fn, ctx, v) {
  const a = now(); let depth = false;
  try { ctx.save(); depth = true; fn(ctx, v); } catch (err) { if (!warned) { warned = true; console.warn('light:', err && err.message); } }
  if (depth) ctx.restore();
  return now() - a;
}
const API = G.light = {
  quality: 2, auto: true, software: null,
  ms: 0, frameMs: 0,                           // smoothed cost of draw + post on the main thread, and the last measured frame time
  draw(ctx, v) { if (ctx) cost = guard(drawLight, ctx, v); },
  post(ctx, v) {
    if (!ctx) return; cost += guard(drawPost, ctx, v); API.ms += (cost - API.ms) * 0.08; cost = 0;
    autoQuality(v && v.room);
  },
};
})();
