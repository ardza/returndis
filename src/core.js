// NUTS & BOLTZ — core engine: state, map, players, combat, rendering glue.
// Content (enemies, items, audio, art, ui) registers into window.G; see CONTRACT.md.
(() => {
'use strict';
const G = window.G = window.G || {};
// The view is 640 high and as wide as the screen: 960 (3:2) up to 1138 (16:9). Menus keep their 960 layout in the middle and G.VX is the strip on each side of it.
const MW = 960, VWMAX = 1138, VH = 640; let VW = MW;
const T = 40, DOOR = 112, TAU = Math.PI * 2;
const BH = 22;                              // drawn height of one block level
const VAULTS = ['roll', 'hurdle', 'slide'];   // picked at random each time
Object.assign(G, { VW, VX: 0, MW, VWMAX, VH, W: VW, H: VH, T, DOOR, TAU });
G.ENEMIES = G.ENEMIES || {}; G.BOSSES = G.BOSSES || []; G.POOLS = G.POOLS || [];
['RELICS', 'GRAFTS', 'FAULTS', 'CONSUMABLES', 'ALTS', 'TRAITS'].forEach(k => { G[k] = G[k] || {}; });
G.sfx = G.sfx || (() => {}); G.music = G.music || (() => {});
G.musicIntensity = G.musicIntensity || (() => {}); G.audioInit = G.audioInit || (() => {});
const sfx = (n, a) => { try { G.sfx(n, a); } catch (e) { logOnce(e); } };

// ---------------------------------------------------------------- utils
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;
const rand = (a, b) => a + Math.random() * (b - a);
const randi = (a, b) => Math.floor(rand(a, b + 1));
const choice = a => a[Math.floor(Math.random() * a.length)];
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const angTo = (a, b) => Math.atan2(b.y - a.y, b.x - a.x);
const angDiff = (a, b) => { let d = (b - a) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; };
function mulberry32(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function weighted(list, r = Math.random) { let s = 0; for (const [, w] of list) s += w; let x = r() * s; for (const [it, w] of list) { if ((x -= w) <= 0) return it; } return list[list.length - 1][0]; }
const errs = new Set();
function logOnce(err) { const k = String(err && err.stack || err).slice(0, 300); if (!errs.has(k)) { errs.add(k); console.error(err); } }
function safe(fn) { try { return fn(); } catch (err) { logOnce(err); } }
G.hexA = (hex, a) => {
  if (typeof hex !== 'string' || hex[0] !== '#') return hex;
  let h = hex.slice(1); if (h.length === 3) h = h.split('').map(c => c + c).join('');
  const n = parseInt(h.slice(0, 6), 16); return `rgba(${n >> 16 & 255},${n >> 8 & 255},${n & 255},${a})`;
};
const glowCache = new Map();
G.glow = (color, r) => {
  r = Math.max(1, Math.round(r)); const key = color + '|' + r; let c = glowCache.get(key); if (c) return c;
  const s = r * 3, S = 2; c = document.createElement('canvas'); c.width = c.height = s * 2 * S;
  const g = c.getContext('2d'); g.scale(S, S);
  const grd = g.createRadialGradient(s, s, 0, s, s, s);
  grd.addColorStop(0, '#ffffff'); grd.addColorStop(0.17, '#ffffff'); grd.addColorStop(0.27, color);
  grd.addColorStop(0.34, G.hexA(color, 0.85)); grd.addColorStop(0.55, G.hexA(color, 0.22)); grd.addColorStop(1, G.hexA(color, 0));
  g.fillStyle = grd; g.fillRect(0, 0, s * 2, s * 2); glowCache.set(key, c); return c;
};
G.every = (o, key, iv, dt) => { o.tm = o.tm || {}; o.tm[key] = (o.tm[key] || 0) + dt; let n = 0; while (o.tm[key] >= iv) { o.tm[key] -= iv; if (++n > 6) { o.tm[key] = 0; break; } } return n; };
G.steer = (e, tx, ty, speed, dt, accel = 4) => {
  const w = G.rooms && G.rooms.way && safe(() => G.rooms.way(e, tx, ty)); if (w) { tx = w.x; ty = w.y; }      // round the blocks, not into them
  const dx = tx - e.x, dy = ty - e.y, d = Math.hypot(dx, dy) || 1, sp = d < 8 ? 0 : speed;
  const k = Math.min(1, accel * dt); e.vx = lerp(e.vx, dx / d * sp, k); e.vy = lerp(e.vy, dy / d * sp, k);
};

// ---------------------------------------------------------------- save
// Three separate games. Each keeps everything to itself: unlocks, achievements, upgrades, robots, story and its saved loop.
// Deleting one deletes all of that. Only the options (light, shake, sound) belong to the PC. Game 1 uses the oldest key names.
const FILES = [1, 2, 3], META_KEY = 'loopborn.files.v1';
const saveKey = n => n === 1 ? 'loopborn.save.v1' : `loopborn.save${n}.v1`;
const runKey = (n = file) => n === 1 ? 'loopborn.run.v1' : `loopborn.run${n}.v1`;       // automatic copy of the loop, for crashes and quitting
const slotKey = (n = file) => 'loopborn.slot.' + n;                                       // the loop the player saved by hand
// Desktop build saves to files on disk; the browser build uses localStorage.
const DESK = window.loopbornDesktop && window.loopbornDesktop.save ? window.loopbornDesktop : null;
const store = {
  get: k => DESK ? DESK.load(k) : localStorage.getItem(k),
  set: (k, v) => { if (!DESK) localStorage.setItem(k, v); else if (DESK.save(k, v) === false) throw new Error('save failed: ' + k); },
  has: k => { try { return !!store.get(k); } catch (e) { return false; } },
  del: k => { if (DESK) DESK.remove(k); else localStorage.removeItem(k); },
};
function readSave(n) {                                  // falls back to the backup copy if the main one is damaged
  for (const k of [saveKey(n), saveKey(n) + '.bak']) { try { const o = JSON.parse(store.get(k)); if (o && typeof o === 'object') return o; } catch (e) {} }
  return null;
}
const meta = (() => { try { const o = JSON.parse(store.get(META_KEY)); if (o && typeof o === 'object') return o; } catch (e) {} return null; })() || {};
if (!meta.last) {                                       // from the time of one shared progress and three saved loops: each saved loop becomes a game with that progress
  meta.last = 1;
  try { const old = readSave(1); if (old) for (const n of [2, 3]) if (store.has(slotKey(n)) && !store.has(saveKey(n))) store.set(saveKey(n), JSON.stringify(old)); if (old && old.opts) meta.opts = old.opts; } catch (e) {}
}
let file = FILES.includes(meta.last) ? meta.last : 1;
const opts = meta.opts = Object.assign({ light: 'auto', shake: 1, level: 'normal' }, meta.opts);
function writeMeta() { try { meta.last = file; store.set(META_KEY, JSON.stringify(meta)); } catch (e) {} }
const save = G.save = {};                               // always the same object, refilled when another game is chosen
// Each player owns their vestige, upgrades and gun mastery. Player 1's sit on the save itself, player 2's in save.p2.
function fillSave(o) {
  for (const k in save) delete save[k];
  Object.assign(save, { vestige: 0, up: {}, loops: 0, bestFloor: 0, wins: 0, kills: 0, deaths: 0, prof: {}, players: 1, looks: null, story: {} }, o);
  delete save.autoAim; delete save.opts;
  const obj = v => !!v && typeof v === 'object' && !Array.isArray(v);                       // a readable save can still hold nonsense: put the empty value back
  for (const k of ['up', 'prof', 'story', 'banked', 'feats']) if (k in save && !obj(save[k])) { if (k === 'banked' || k === 'feats') delete save[k]; else save[k] = {}; }
  for (const k of ['vestige', 'loops', 'bestFloor', 'wins', 'kills', 'deaths']) if (!Number.isFinite(save[k]) || save[k] < 0) save[k] = 0;
  save.p2 = Object.assign({ vestige: 0, up: {}, prof: {} }, obj(save.p2) ? save.p2 : null);
  for (const k of ['up', 'prof']) if (!obj(save.p2[k])) save.p2[k] = {}; if (!Number.isFinite(save.p2.vestige) || save.p2.vestige < 0) save.p2.vestige = 0;
  if (!Array.isArray(save.looks) || save.looks.length !== 2 || save.looks.some(l => !l || !['head', 'body', 'color'].every(k => Number.isInteger(l[k]) && l[k] >= 0))) save.looks = [{ head: 0, body: 0, color: 0 }, { head: 1, body: 1, color: 1 }];
}
fillSave(readSave(file));
const prof = who => who ? save.p2 : save;
function applyOpts() { const L = G.light, o = opts.light; if (!L) return; L.auto = o === 'auto'; L.quality = o === 'off' ? 0 : o === 'low' ? 1 : 2; }
let saveOk = true;
function writeSave() {
  try { const k = saveKey(file), old = store.get(k); if (old) store.set(k + '.bak', old); save.when = Date.now(); store.set(k, JSON.stringify(save)); saveOk = true; }
  catch (e) { if (saveOk) { saveOk = false; logOnce(e); G.toast && G.toast('Could not save progress'); } }
}
G.writeSave = writeSave;
function story(fn, ...a) { const f = G.story && G.story[fn]; return typeof f === 'function' ? safe(() => f.apply(G.story, a)) : null; }

// ---------------------------------------------------------------- data
const THEMES = G.THEMES = [
  { name: 'The Verdant Wreck', bg: '#0a1712', tile: '#0e2019', wall: '#16362a', edge: '#3fe39a', accent: '#4dffa6', deco: '#1d4a35' },
  { name: 'The Glass Expanse', bg: '#17110a', tile: '#1f170d', wall: '#3e2c14', edge: '#ffbf4d', accent: '#ffc35a', deco: '#4a3517' },
  { name: 'The Undertow', bg: '#0c0a1a', tile: '#120f26', wall: '#271f4d', edge: '#a98bff', accent: '#b48cff', deco: '#2e2560' },
  { name: 'The Cold Shift', bg: '#0d1012', tile: '#14181a', wall: '#333c40', edge: '#cfe4ea', accent: '#e8f3f5', deco: '#3c474b' },
];
// Places and the order they come in. run.floor is the PLACE (an index into THEMES, POOLS, BOSSES ...); its position in the loop is
// run.step, and "floor 3" on screen is step + 1. The Cold Shift (place 3) opens after the first escape and sits before the last floor,
// because the story ends with the last boss. TIER is how tough a place is, on the scale of the first three.
const TIER = [0, 1, 2, 1.5], hasPlace3 = () => !!(G.BOSSES && G.BOSSES[3] && G.rooms && G.rooms.places > 3);
const routeFor = wins => wins > 0 && hasPlace3() ? [0, 1, 3, 2] : [0, 1, 2];
const routeOf = r => Array.isArray(r.route) && r.route.includes(r.floor) ? r.route : [0, 1, 2, 3].slice(0, Math.max(3, r.floor + 1));
const floorNo = r => routeOf(r).indexOf(r.floor) + 1, lastFloor = r => floorNo(r) >= routeOf(r).length;
G.floorNo = () => G.run ? floorNo(G.run) : 1; G.tier = f => TIER[f] || 0;
const WEAPONS = G.WEAPONS = {
  carbine: { name: 'Pulse Carbine', rate: 8, dmg: 11, speed: 920, spread: 0.05, count: 1, size: 3, life: 1.1, heat: 0.06, color: '#8fffe0' },
  scatter: { name: 'Scatter Cannon', rate: 2.2, dmg: 8, speed: 780, spread: 0.5, count: 7, size: 3, life: 0.55, heat: 0.15, color: '#c8ffe8' },
  needle: { name: 'Needle Driver', rate: 15, dmg: 5.5, speed: 1100, spread: 0.1, count: 1, size: 2, life: 0.9, heat: 0.04, color: '#8fe8ff' },
  lobber: { name: 'Arc Lobber', rate: 1.7, dmg: 30, speed: 560, spread: 0.03, count: 1, size: 6, life: 1.2, heat: 0.17, explode: 72, color: '#a0ffcf' },
  rail: { name: 'Hollow Rail', rate: 1.3, dmg: 58, speed: 1700, spread: 0, count: 1, size: 3, life: 0.8, heat: 0.22, pierce: 4, color: '#e8fffa' },
};
const GRADE = ['', 'Mk I', 'Mk II', 'Mk III', 'Mk IV'];
const PROF_STEPS = [8, 25, 55, 100, 160, 240, 340];   // kills with a weapon type to unlock each trait
const FLOW_NAMES = ['', 'I', 'II', 'III', 'IV', 'V'];
const UPGRADES = G.UPGRADES = [
  { id: 'hp', name: 'Reinforced Frame', desc: '+15 health', max: 5, cost: l => 30 + l * 30 },
  { id: 'dmg', name: 'Kinetic Coil', desc: '+6% weapon damage', max: 5, cost: l => 40 + l * 35 },
  { id: 'dash', name: 'Phase Capacitor', desc: '-8% dash cooldown', max: 4, cost: l => 35 + l * 30 },
  { id: 'echo', name: 'Echo Resonance', desc: '+15% echoes gained', max: 4, cost: l => 45 + l * 40 },
  { id: 'alt', name: 'Alt-fire Tuning', desc: '-10% alt-fire cooldown', max: 3, cost: l => 45 + l * 35 },
  { id: 'arms', name: 'Armory Access', desc: 'Begin each loop with a Mk II weapon', max: 1, cost: () => 120 },
  { id: 'kit', name: 'Field Kit', desc: 'Begin each loop with a random Mod', max: 1, cost: () => 180 },
  { id: 'cell', name: 'Med Locker', desc: 'Begin each loop carrying a gadget', max: 1, cost: () => 90 },
];

// ---------------------------------------------------------------- state
const S = G.S = { screen: 'title', t: 0, menuSel: 0, menu: null, coop: save.players === 2 };
let run = null, room = null;
const players = G.players = [];
const enemies = G.enemies = [], ebul = G.ebul = [], pbul = G.pbul = [];
const parts = [], texts = [], shocks = [], banners = [], slashes = [];
let cam = { x: 0, y: 0 }, shakeAmt = 0, fade = 0, fadeDir = 0, fadeCb = null, hitstop = 0, toast = null;
G.cam = cam;

// ---------------------------------------------------------------- canvas
const cv = document.getElementById('game');
const ctx = cv.getContext('2d');
let K = 1, softWas;
function resize() {
  softWas = !!(G.light && G.light.software);
  VW = clamp(Math.round(innerWidth / Math.max(1, innerHeight) * VH / 2) * 2, MW, VWMAX); G.VW = VW; G.VX = (VW - MW) / 2;
  const s = Math.min(innerWidth / VW, innerHeight / VH);
  const dpr = Math.min(window.devicePixelRatio || 1, softWas ? 1 : 2);            // no graphics card: draw fewer pixels
  cv.style.width = Math.floor(VW * s) + 'px'; cv.style.height = Math.floor(VH * s) + 'px';
  cv.width = Math.round(VW * s * dpr); cv.height = Math.round(VH * s * dpr); K = cv.width / VW;
}
addEventListener('resize', resize); resize();

// ---------------------------------------------------------------- input
const keys = {}, pressed = {};
const mouse = { x: VW / 2, y: VH / 2, down: false, right: false, mid: false, clicked: false, rclicked: false, mclicked: false, moved: false };
const PREVENT = new Set(['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Slash', 'Quote', 'Tab']);
addEventListener('keydown', e => { if (!keys[e.code] && !e.repeat) pressed[e.code] = true; keys[e.code] = true; G.audioInit(); if (PREVENT.has(e.code)) e.preventDefault(); });
addEventListener('keyup', e => { keys[e.code] = false; });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; mouse.down = mouse.right = mouse.mid = false; });
function mpos(e) { const r = cv.getBoundingClientRect(); mouse.x = (e.clientX - r.left) / r.width * VW; mouse.y = (e.clientY - r.top) / r.height * VH; }
cv.addEventListener('mousemove', e => { const x = mouse.x, y = mouse.y; mpos(e); mouse.moved = true; mouse.mv = (mouse.mv || 0) + Math.hypot(mouse.x - x, mouse.y - y); });
cv.addEventListener('mousedown', e => { mpos(e); G.audioInit(); if (e.button === 0) { mouse.down = true; mouse.clicked = true; } if (e.button === 2) { mouse.right = true; mouse.rclicked = true; } if (e.button === 1) { mouse.mid = true; mouse.mclicked = true; e.preventDefault(); } });
addEventListener('mouseup', e => { if (e.button === 0) mouse.down = false; if (e.button === 2) mouse.right = false; if (e.button === 1) mouse.mid = false; });
cv.addEventListener('contextmenu', e => e.preventDefault());

let wheel = 0; cv.addEventListener('wheel', e => { wheel += Math.sign(e.deltaY); }, { passive: true });

let pads = [];
const padPrev = {};
let padWas = {};
function readPads() {
  padWas = Object.assign({}, padPrev);
  const list = navigator.getGamepads ? [...navigator.getGamepads()].filter(p => p && p.connected) : [];
  pads = list.map((gp, n) => {
    const cur = gp.buttons.map(b => !!(b && (b.pressed || b.value > 0.45)));
    const prev = padPrev[gp.index] || { b: [], ly: 0, lx: 0 };
    const ax = i => gp.axes[i] || 0;
    const ly = ax(1), lx = ax(0);
    const pad = {
      i: gp.index == null ? n : gp.index, std: gp.mapping === 'standard', xbox: /xbox|xinput|045e/i.test(gp.id || ''), btn: i => !!cur[i], edge: i => cur[i] && !prev.b[i],
      lx, ly, rx: ax(2), ry: ax(3), rt: gp.buttons[7] ? gp.buttons[7].value : 0,
      up: (cur[12] && !prev.b[12]) || (ly < -0.6 && prev.ly >= -0.6), down: (cur[13] && !prev.b[13]) || (ly > 0.6 && prev.ly <= 0.6),
      left: (cur[14] && !prev.b[14]) || (lx < -0.6 && prev.lx >= -0.6), right: (cur[15] && !prev.b[15]) || (lx > 0.6 && prev.lx <= 0.6),
    };
    padPrev[gp.index] = { b: cur, ly, lx };
    if (cur.some(Boolean) || Math.hypot(lx, ly) > 0.5) soloPad = pad.i;
    return pad;
  });
  seatPads();
}
// Who holds which controller. In a couch loop everybody keeps their own: losing one, or plugging in another, never hands a robot to the other player.
// On the bench screen (couch play) both choose theirs with a button press: `seated` is then true until couch play ends. kbWho = the player on mouse and keyboard.
let soloPad = null, seat = [null, null], padGone = [false, false], hadPad = false, seated = false, kbWho = 0;
function seatPads() {
  const ids = pads.map(q => q.i), inLoop = run && !(['title', 'terminal', 'saves'].includes(S.screen) || (S.screen === 'locker' || S.screen === 'bench') && S.lockFrom !== 'pause' || S.screen === 'options' && S.optFrom !== 'pause'), two = inLoop && players.length > 1 || seated && S.coop, playing = run && (S.screen === 'play' || S.screen === 'map');
  let lost = -1;
  if (!two) {
    seated = false; kbWho = 0;
    const by = [...pads].sort((a, b) => b.std - a.std).map(q => q.i);                                              // real controllers before wheels, pedals and the like
    seat = by.length > 1 ? by.slice(0, 2).sort((a, b) => ids.indexOf(a) - ids.indexOf(b)) : [null, by.length ? by[0] : null]; padGone = [false, false];
    if (playing && hadPad && !pads.length && players[0] && players[0].dev === 'pad') lost = 0;
  } else {
    for (const i of [0, 1]) { const g = seat[i] != null && !ids.includes(seat[i]); if (g && !padGone[i]) lost = i; padGone[i] = g; }
    for (const id of ids.filter(q => !seat.includes(q))) {                                                          // a new one goes to whoever lost theirs, then to whoever has none
      const none = i => seat[i] == null, i = padGone[0] ? 0 : padGone[1] ? 1 : none(0) && none(1) ? (ids.length > 1 ? 0 : 1) : none(0) ? 0 : none(1) ? 1 : -1;
      if (i >= 0) { seat[i] = id; padGone[i] = false; if (lost === i) lost = -1; }
    }
  }
  hadPad = pads.length > 0;
  if (lost >= 0 && playing) { if (S.screen === 'map') closeMap(); S.screen = 'pause'; S.menuSel = 0; S.menu = null; G.toast(two ? 'Player ' + (lost + 1) + "'s controller is off" : 'Controller is off'); }
}
G.padCount = () => pads.length;
function devicesFor(i, n) {
  if (n === 1) { const k = pads.findIndex(q => q.i === soloPad); return { kbm: true, pad: k >= 0 ? k : pads.length ? 0 : null }; }
  const k = seat[i] == null ? -1 : pads.findIndex(q => q.i === seat[i]);
  return i === kbWho ? { kbm: true, pad: k >= 0 ? k : null } : k >= 0 ? { pad: k } : { kb2: true };
}
function menuInput() {
  const m = { up: pressed.ArrowUp || pressed.KeyW, down: pressed.ArrowDown || pressed.KeyS, left: pressed.ArrowLeft || pressed.KeyA, right: pressed.ArrowRight || pressed.KeyD,
    ok: pressed.Enter || pressed.Space || pressed.NumpadEnter, back: pressed.Escape, click: mouse.clicked, flip: pressed.KeyQ || pressed.KeyE };
  for (const p of pads) { m.up ||= p.up; m.down ||= p.down; m.left ||= p.left; m.right ||= p.right; m.ok ||= p.edge(0); m.back ||= p.edge(1) || p.edge(9); m.flip ||= p.edge(4) || p.edge(5); }
  return m;
}
// ---- auto-aim: picks the best visible enemy, sticks to it, leads its movement. The player still holds fire.
// Manual override: hold the right stick (or move the mouse) to aim by hand; let go and auto-aim takes over again.
function losClear(x1, y1, x2, y2) {
  const n = Math.ceil(Math.hypot(x2 - x1, y2 - y1) / 12);
  for (let i = 1; i < n; i++) { const x = x1 + (x2 - x1) * i / n, y = y1 + (y2 - y1) * i / n; for (const o of room.obstacles) if (ptInRect(x, y, o, 2)) return false; }
  return true;
}
function pickTarget(p) {
  const range = 820; let best = null, bs = Infinity;
  for (const e of enemies) {
    if (e.dead || e.spawnT > 0) continue;
    const d = Math.max(0, dist(e, p) - e.r); if (d > range) continue;
    let sc = d + (losClear(p.x, p.y, e.x, e.y) ? 0 : 600);          // enemies behind cover only if nothing else is in sight
    if (e === p.tgt) sc -= 90;                                       // no flickering between two close targets
    if (e.x < cam.x - 20 || e.x > cam.x + VW + 20 || e.y < cam.y - 20 || e.y > cam.y + VH + 20) sc += 350;
    sc += Math.abs(angDiff(p.aim, angTo(p, e))) * 45;                  // slightly prefer whoever we already face, so an override carries over
    if (sc < bs) { bs = sc; best = e; }
  }
  return best;
}
// The bow is the one gun you aim yourself: right stick (or mouse) to aim, R2 to draw and loose. It never locks on.
const HAND_AIM = { longbow: 1 };
function autoAim(p, inp, dt) {
  if (inp.hint != null) { p.manT = 0.22; p.manA = inp.hint; p.manPad = true; }
  else if (inp.mouseAim != null) { if (mouse.mv > 5) { p.manT = 0.8; p.manPad = false; } if (p.manT > 0 && !p.manPad) p.manA = inp.mouseAim; }
  p.manual = (p.manT = (p.manT || 0) - dt) > 0;
  const mouseBow = inp.mouseAim != null && p.dev !== 'pad', stick = !mouseBow && p.dev === 'pad';                    // the second keyboard player has nothing to aim with, so there it stays automatic
  if (HAND_AIM[p.weapon.id] && inp.fire && (mouseBow || stick)) p.handT = 0.2;                                         // a moment longer than the button, so the shot itself leaves where it was aimed
  else p.handT = Math.max(0, (p.handT || 0) - dt);
  if (!(p.handT > 0)) p.handSet = false;
  else if (HAND_AIM[p.weapon.id]) {
    if (mouseBow) { p.manA = inp.mouseAim; p.manPad = false; p.handSet = true; } else if (p.manual) p.handSet = true;
    p.manual = true; p.tgt = null; p.tgtT = 0; p.lockT = 0;
    const want = p.handSet ? p.manA : Math.hypot(inp.mx, inp.my) > 0.2 ? Math.atan2(inp.my, inp.mx) : null;            // let go of the stick and the aim stays; never touched it and he aims where he runs
    if (want != null) p.aim += angDiff(p.aim, want) * (1 - Math.exp(-dt * (p.handSet ? 40 : 14)));
    return;
  }
  if (p.manual) { p.tgt = null; p.tgtT = 0; p.aim += angDiff(p.aim, p.manA) * (1 - Math.exp(-dt * 40)); return; }
  // Lock on only while attacking (and a moment after); otherwise the robot faces where it runs. The first shot snaps straight to the target.
  const was = p.lockT > 0, act = inp.fire || inp.firePress || inp.alt || inp.melee; p.lockT = act ? 0.35 : Math.max(0, (p.lockT || 0) - dt);
  if (!(p.lockT > 0)) { p.tgt = null; p.tgtT = 0; if (Math.hypot(inp.mx, inp.my) > 0.2) p.aim += angDiff(p.aim, Math.atan2(inp.my, inp.mx)) * (1 - Math.exp(-dt * 14)); return; }
  if (!was) p.tgtT = 0;
  p.tgtT = (p.tgtT || 0) - dt;
  if (p.tgtT <= 0 || !p.tgt || p.tgt.dead) { p.tgtT = 0.1; p.tgt = pickTarget(p); }
  let want = null; const e = p.tgt;
  if (e && p.tgtT === 0.1) p.tgtClear = losClear(p.x, p.y, e.x, e.y);
  if (e) {
    const sp = (p.w && p.w.speed) || 900, tt = Math.min(0.45, dist(p, e) / Math.max(500, sp));
    want = Math.atan2(e.y + (e.evy || 0) * tt - p.y, e.x + (e.evx || 0) * tt - p.x);
  } else if (Math.hypot(inp.mx, inp.my) > 0.2) want = Math.atan2(inp.my, inp.mx);
  if (want != null) p.aim += angDiff(p.aim, want) * (e && !was ? 1 : 1 - Math.exp(-dt * (e ? 30 : 14)));
}
// Four gadget slots, one gadget each: up, right, down, left on the D-pad (1-4 on the keyboard, 7 8 9 0 for a second player there).
const PAD_SLOT = [12, 15, 13, 14], SLOT_WAY = ['up', 'right', 'down', 'left'];
const gadgetSlotKey = (p, i) => onPad(p) ? 'D-pad ' + SLOT_WAY[i] : devicesFor(p.id, players.length).kb2 ? '7890'[i] : String(i + 1);
const fixGadgets = (g, old) => { const a = [0, 1, 2, 3].map(i => Array.isArray(g) && G.CONSUMABLES[g[i]] ? g[i] : null); if (old && G.CONSUMABLES[old] && !a.some(Boolean)) a[0] = old; return a; };
function useGadget(p, i) {
  const c = G.CONSUMABLES[p.gadgets[i]]; if (!c) return false;
  p.gadgets[i] = null; safe(() => c.use(p)); sfx('gadget', p); G.text(p.x, p.y - 24, c.name, c.color || '#9fffb0'); return true;
}
function readPlayerInput(p) {
  const d = devicesFor(p.id, players.length);
  const inp = { mx: 0, my: 0, fire: false, firePress: false, aimA: null, dash: false, alt: false, melee: false, interact: false, use: false };
  if (d.kbm) {
    inp.mx += (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0); inp.my += (keys.KeyS ? 1 : 0) - (keys.KeyW ? 1 : 0);
    if (players.length === 1) { inp.mx += (keys.ArrowRight ? 1 : 0) - (keys.ArrowLeft ? 1 : 0); inp.my += (keys.ArrowDown ? 1 : 0) - (keys.ArrowUp ? 1 : 0); }
    inp.fire ||= mouse.down; inp.firePress ||= mouse.clicked;
    inp.alt ||= mouse.right || keys.KeyE; inp.dash ||= pressed.Space || pressed.ShiftLeft;
    inp.melee ||= pressed.KeyV || mouse.mclicked; inp.interact ||= pressed.KeyF; inp.hold ||= keys.KeyF; inp.use ||= pressed.KeyQ; for (let i = 0; i < 4; i++) if (pressed['Digit' + (i + 1)]) inp.slot = i;
    inp.mouseAim = Math.atan2(mouse.y + cam.y - p.y, mouse.x + cam.x - p.x);
    if (mouse.moved || mouse.down || Object.keys(pressed).length) p.dev = 'kbm';                                  // which device the hints on screen should name
    if (mouse.moved || p.aimSrc !== 'pad') { inp.aimA = Math.atan2(mouse.y + cam.y - p.y, mouse.x + cam.x - p.x); if (mouse.moved) p.aimSrc = 'mouse'; }
  }
  if (d.kb2) {
    inp.mx += (keys.ArrowRight ? 1 : 0) - (keys.ArrowLeft ? 1 : 0); inp.my += (keys.ArrowDown ? 1 : 0) - (keys.ArrowUp ? 1 : 0);
    inp.fire ||= keys.Slash || keys.Numpad0; inp.firePress ||= pressed.Slash || pressed.Numpad0;
    inp.dash ||= pressed.Period || pressed.ShiftRight; inp.alt ||= keys.Comma; inp.melee ||= pressed.KeyK;
    inp.interact ||= pressed.Enter || pressed.NumpadEnter; inp.hold ||= keys.Enter || keys.NumpadEnter; inp.use ||= pressed.KeyL; [7, 8, 9, 0].forEach((n, i) => { if (pressed['Digit' + n]) inp.slot = i; });
    p.aimSrc = 'auto';
  }
  if (d.pad != null && pads[d.pad]) {
    const P = pads[d.pad];
    if (Math.hypot(P.lx, P.ly) > 0.22) { inp.mx += P.lx; inp.my += P.ly; }
    const rm = Math.hypot(P.rx, P.ry);
    if (rm > 0.3 || P.rt > 0.3 || Math.hypot(P.lx, P.ly) > 0.3 || [0, 1, 2, 3, 4, 5, 6, 7, 12, 13, 14, 15].some(i => P.btn(i))) p.dev = 'pad';
    if (rm > 0.3) { inp.aimA = Math.atan2(P.ry, P.rx); p.aimSrc = 'pad'; }
    const rtDown = P.rt > 0.3 || P.btn(7);
    const twin = false; inp.hint = rm > 0.35 ? Math.atan2(P.ry, P.rx) : null;
    inp.fire ||= rtDown || twin; inp.firePress ||= P.edge(7) || (twin && !p._rsHeld);
    p._rsHeld = rm > 0.75;
    inp.alt ||= P.btn(5) || P.btn(6); inp.dash ||= P.edge(0) || P.edge(1) || P.edge(4);
    if (P.edge(2)) { if (p.near || p.canRev) inp.interact = true; else inp.melee = true; } inp.hold ||= P.btn(2); inp.use ||= P.edge(3); PAD_SLOT.forEach((b, i) => { if (P.edge(b)) inp.slot = i; });     // Square: interact when there is something to use, melee otherwise 
    if (p.aimSrc === 'pad' && rm <= 0.3 && !d.kbm) { const e = G.nearestEnemy(p.x, p.y, 120); if (e) inp.aimA = angTo(p, e); }
  }
  return inp;
}
let held = false;                                  // a hit-stop frame reads no input: whatever was pressed in it waits for the next one
function endFrameInput() { if (held) { held = false; return; } for (const k in pressed) delete pressed[k]; mouse.clicked = mouse.rclicked = mouse.mclicked = false; mouse.moved = false; mouse.mv = (mouse.mv || 0) * 0.6; }

// ---------------------------------------------------------------- geometry
function circRect(c, r) {
  const cx = clamp(c.x, r.x, r.x + r.w), cy = clamp(c.y, r.y, r.y + r.h);
  const dx = c.x - cx, dy = c.y - cy, d2 = dx * dx + dy * dy;
  if (d2 >= c.r * c.r) return false;
  if (d2 === 0) {
    const l = c.x - r.x, rr = r.x + r.w - c.x, t = c.y - r.y, b = r.y + r.h - c.y, m = Math.min(l, rr, t, b);
    if (m === l) c.x = r.x - c.r; else if (m === rr) c.x = r.x + r.w + c.r; else if (m === t) c.y = r.y - c.r; else c.y = r.y + r.h + c.r;
    return true;
  }
  const d = Math.sqrt(d2); c.x = cx + dx / d * c.r; c.y = cy + dy / d * c.r; return true;
}
const ptInRect = (x, y, r, pad = 0) => x > r.x - pad && x < r.x + r.w + pad && y > r.y - pad && y < r.y + r.h + pad;
G.inObstacle = (x, y, r = 0) => {
  if (!room) return false;
  if (x < T + r || x > G.W - T - r || y < T + r || y > G.H - T - r) return true;
  for (const o of room.obstacles) if (ptInRect(x, y, o, r)) return true;
  return false;
};
G.findSpawn = (minD = 240) => {
  let best = null, bestD = -1;
  for (let i = 0; i < 60; i++) {
    const x = rand(T + 50, G.W - T - 50), y = rand(T + 50, G.H - T - 50);
    if (G.inObstacle(x, y, 26)) continue;
    let d = Infinity; for (const p of players) d = Math.min(d, Math.hypot(p.x - x, p.y - y));
    if (d >= minD && d < minD + 520) return { x, y };
    if (d >= minD && d > bestD) { best = { x, y }; bestD = d; }
  }
  return best || { x: G.W / 2, y: G.H / 2 };
};
function freeSpot(x, y, r = 30) {
  if (!G.inObstacle(x, y, r)) return { x, y };
  for (let k = 1; k < 30; k++) for (let i = 0; i < 8; i++) { const a = i * TAU / 8, nx = x + Math.cos(a) * k * 20, ny = y + Math.sin(a) * k * 20; if (!G.inObstacle(nx, ny, r)) return { x: nx, y: ny }; }
  return { x, y };
}

// ---------------------------------------------------------------- effects
G.shake = a => { shakeAmt = Math.max(shakeAmt, a * opts.shake); };
G.particles = (x, y, n, color, speed = 200, life = 0.5, size = 3) => {
  for (let i = 0; i < n && parts.length < 1800; i++) { const a = Math.random() * TAU, s = speed * rand(0.2, 1); parts.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: life * rand(0.6, 1.2), max: life, c: color, s: size * rand(0.6, 1.3) }); }
};
G.text = (x, y, s, c = '#fff') => { texts.push({ x, y, s: String(s), c, life: 1.1 }); };
G.banner = (title, sub = '') => { banners.length = 0; banners.push({ title, sub, t: 0, dur: 2.4 }); };   // newest wins, never two on top of each other
// Timed helpers for alt-fires and weapons; all cancelled when the room changes.
const timers = [], fx = G.fx = [];
G.after = (sec, fn) => { timers.push({ t: 0, dur: sec, done: fn }); };
G.over = (dur, fn, done) => { timers.push({ t: 0, dur, fn, done }); };
G.addHeat = (p, amt) => { addHeat(p, amt); };
G.altHit = false;                              // true while an alt-fire's damage lands (items.js sets it too)
function updTimers(dt) {
  for (const k of timers.splice(0)) {
    k.t += dt; if (k.fn) safe(() => k.fn(dt, Math.min(1, k.t / k.dur)));
    if (k.t < k.dur) timers.push(k); else if (k.done) safe(k.done);
  }
  for (let i = fx.length - 1; i >= 0; i--) { fx[i].t = (fx[i].t || 0) + dt; if (fx[i].t >= fx[i].dur) fx.splice(i, 1); }
}
G.toast = (text) => { toast = { text, t: 2.2 }; };

// ---------------------------------------------------------------- targets
G.target = e => {
  let best = null, bd = Infinity;
  // couch play: every monster has its own player to go for, so nobody is left alone while the partner is chased
  const m = players.length > 1 && e && e.mark != null ? players[e.mark] : null, md = m && !m.downed ? Math.hypot(m.x - e.x, m.y - e.y) : Infinity;
  for (const p of players) { if (p.downed) continue; const d = Math.hypot(p.x - e.x, p.y - e.y); if (d < bd) { bd = d; best = p; } }
  if (md < bd + 320) return m;
  return best || players[0] || { x: G.W / 2, y: G.H / 2 };
};
G.nearestEnemy = (x, y, maxD = Infinity) => {
  let best = null, bd = maxD;
  for (const e of enemies) { if (e.dead || e.spawnT > 0) continue; const d = Math.hypot(e.x - x, e.y - y) - e.r; if (d < bd) { bd = d; best = e; } }
  return best;
};

// ---------------------------------------------------------------- enemy bullets
G.eShot = (x, y, a, s, r, c, o) => {
  if (ebul.length > 1500 || !run) return null;
  o = o || {};
  const bs = run.diff.bspd;                       // never changed by one player's items: bullets are shared in co-op
  const b = { x, y, a, s: s * bs, r, c: c || '#ff4f7b', dmg: (o.dmg || 12) * run.diff.dmg, life: o.life || 7, av: o.av || 0, acc: o.acc || 0, home: o.home || 0, homeT: o.homeT || 0, delay: o.delay || 0, t: 0 };
  ebul.push(b); sfx('eshot'); return b;   // feeds one soft shared bed, never a sound per bullet
};
G.fan = (x, y, a, n, step, s, r, c, o) => { for (let i = 0; i < n; i++) G.eShot(x, y, a + (i - (n - 1) / 2) * step, s, r, c, o); };
G.ring = (x, y, n, off, s, r, c, o) => { for (let i = 0; i < n; i++) G.eShot(x, y, off + i * TAU / n, s, r, c, o); };
G.clearBullets = (x, y, rad) => {
  let n = 0;
  for (let i = ebul.length - 1; i >= 0; i--) {
    const b = ebul[i];
    if (rad === Infinity || Math.hypot(b.x - x, b.y - y) < rad) { if (n < 80) parts.push({ x: b.x, y: b.y, vx: rand(-40, 40), vy: rand(-40, 40), life: 0.35, max: 0.35, c: b.c, s: b.r * 0.6 }); ebul.splice(i, 1); n++; }
  }
  if (ebusy) for (const b of ebusy) if (rad === Infinity || Math.hypot(b.x - x, b.y - y) < rad) b.gone = true;
  return n;
};

// ---------------------------------------------------------------- player bullets & damage
G.pShot = (p, x, y, a, speed, dmg, o = {}) => {
  const b = { x, y, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed, dmg, size: o.size || 3, color: o.color || (p && p.bulletColor) || '#8fffe0',
    life: o.life || 1.2, pierce: o.pierce || 0, explode: o.explode || 0, home: o.home || 0, bounce: o.bounce || 0, owner: p, hit: null, t: 0, item: !!o.item, tick: o.tick, draw: o.draw, onHit: o.onHit, onEnd: o.onEnd };
  pbul.push(b); return b;
};
let hookDepth = 0;
function itemDefs(p, withTraits = true) {
  const out = [];
  for (const id of p.relics) if (G.RELICS[id]) out.push(G.RELICS[id]);
  for (const id of p.grafts) if (G.GRAFTS[id]) out.push(G.GRAFTS[id]);
  for (const f of p.faults) if (G.FAULTS[f.id]) out.push(G.FAULTS[f.id]);
  if (withTraits) for (const id of p.weapon.traits) if (G.TRAITS[id]) out.push(G.TRAITS[id]);
  return out;
}
function emit(p, ev, a, b) {
  if (!p || hookDepth >= 2) return;
  hookDepth++;
  try { for (const d of itemDefs(p)) { const f = d.on && d.on[ev]; if (f) safe(() => f(p, a, b)); } } finally { hookDepth--; }
}
G.emit = emit;
G.damageEnemy = (e, dmg, p) => {
  if (!e || e.dead || e.spawnT > 0) return;
  if (e.isBoss && e.invuln) return;
  e.hp -= dmg; e.flash = 0.07;
  if (p) emit(p, 'hit', e, dmg);
  if (e.hp <= 0 && !e.dead) killEnemy(e, p);
};
G.explode = (x, y, rad, dmg, p, color = '#a0ffcf') => {
  for (const e of enemies) { if (e.dead || e.spawnT > 0) continue; if (Math.hypot(e.x - x, e.y - y) < rad + e.r) G.damageEnemy(e, dmg, p); }
  shocks.push({ x, y, r: rad * 0.3, max: rad, c: color, t: 0, dur: 0.25, clear: false, dmg: 0 });
  G.particles(x, y, 16, color, rad * 3, 0.4, 3); G.shake(3); sfx('explode');
};
G.heal = (p, n) => {
  if (!p || p.downed) return 0;
  const amt = n * (p.stats ? p.stats.healMul : 1); const before = p.hp; p.hp = Math.min(p.maxHp, p.hp + amt);
  if (p.hp - before >= 1) G.text(p.x, p.y - 22, '+' + Math.round(p.hp - before), '#ff8fb0');
  return p.hp - before;
};
// Everyone has their own wallet. p = null pays every player.
G.addEchoes = (p, n) => {
  if (!run) return;
  if (!p) { for (const q of players) G.addEchoes(q, n); return; }
  if (n > 0) { n *= (p.stats ? p.stats.echo : 1) * (p.flow >= 4 ? 1.4 : 1); faultProgress('echoes', n, p); }
  p.echoes = Math.max(0, (p.echoes || 0) + n);
};
G.hurtPlayer = (p, dmg) => hurtPlayer(p, dmg);

// ---------------------------------------------------------------- floors & map
const DIRS = { n: [0, -1], s: [0, 1], e: [1, 0], w: [-1, 0] };
const OPP = { n: 's', s: 'n', e: 'w', w: 'e' };
const key = (x, y) => x + ',' + y;
const SIZES = [[1280, 880], [1440, 960], [1600, 1040], [1920, 1200], [1600, 1280], [2000, 1040]];
G.price = (n, f) => Math.round(n * ([1, 2.4, 5][f] || 1) / 5) * 5;       // echoes come in faster further down, so prices climb with them
function genFloor(f, rng) {
  const N = 9, rooms = new Map();
  const target = 10 + Math.round(TIER[f] * 2) + Math.floor(rng() * 3);
  const mk = (x, y) => { const r = { gx: x, gy: y, type: 'combat', cleared: false, visited: false, seen: false, doors: {}, obstacles: [], pickups: [], items: [], w: 1280, h: 880, seed: Math.floor(rng() * 1e9) }; rooms.set(key(x, y), r); return r; };
  const start = mk(4, 4); start.type = 'start'; start.cleared = true;
  const dl = Object.values(DIRS); let guard = 0;
  while (rooms.size < target && guard++ < 6000) {
    const arr = [...rooms.values()], base = arr[Math.floor(rng() * arr.length)], d = dl[Math.floor(rng() * 4)];
    const nx = base.gx + d[0], ny = base.gy + d[1];
    if (nx < 0 || ny < 0 || nx >= N || ny >= N || rooms.has(key(nx, ny))) continue;
    let nb = 0; for (const e of dl) if (rooms.has(key(nx + e[0], ny + e[1]))) nb++;
    if (nb > 1 && rng() < 0.9) continue;
    mk(nx, ny);
  }
  for (const r of rooms.values()) for (const [k, d] of Object.entries(DIRS)) r.doors[k] = rooms.has(key(r.gx + d[0], r.gy + d[1]));
  // distances from start
  const q = [start]; start.dist = 0; const seen = new Set([start]);
  while (q.length) { const r = q.shift(); for (const [k, d] of Object.entries(DIRS)) { if (!r.doors[k]) continue; const n = rooms.get(key(r.gx + d[0], r.gy + d[1])); if (!seen.has(n)) { seen.add(n); n.dist = r.dist + 1; q.push(n); } } }
  const doorCount = r => Object.values(r.doors).filter(Boolean).length;
  const all = [...rooms.values()].filter(r => r !== start);
  const ends = all.filter(r => doorCount(r) === 1).sort((a, b) => b.dist - a.dist);
  const boss = ends.length ? ends.shift() : all.sort((a, b) => b.dist - a.dist)[0];
  boss.type = 'boss';
  const specials = ['treasure', 'shop', 'graft', 'malign'];
  for (const sp of specials) {
    let r = ends.length ? ends.splice(Math.floor(rng() * ends.length), 1)[0] : null;
    if (!r && (sp === 'treasure' || sp === 'shop')) { const c = all.filter(x => x.type === 'combat' && x.dist >= 1); r = c.length ? c[Math.floor(rng() * c.length)] : null; }
    if (r) r.type = sp;
  }
  for (const r of rooms.values()) {
    const sz = r.type === 'boss' ? [1440, 960] : r.type === 'start' ? [1160, 760] : r.type === 'combat' ? SIZES[Math.floor(rng() * SIZES.length)] : [1160, 760];
    r.w = sz[0]; r.h = sz[1]; r.hazards = [];
    const lay = G.rooms && G.rooms.pick ? safe(() => G.rooms.pick(r, f, rng)) : null;
    if (lay && lay.w >= MW && lay.h >= VH) {
      r.name = lay.name; r.w = Math.round(lay.w); r.h = Math.round(lay.h); r.hazards = lay.hazards || [];
      r.obstacles = (lay.obstacles || []).map((o, i) => Object.assign({ level: 2, seed: (r.seed + i * 7919) >>> 0 }, o));
      for (const c of lay.caches || []) for (let i = 0; i < c.n; i++) r.pickups.push({ k: 'echo', stash: true, x: c.x + Math.cos(i * 2.4) * 12, y: c.y + Math.sin(i * 2.4) * 12, vx: 0, vy: 0, v: 1 });
    } else r.obstacles = layoutObstacles(r, rng);
    if (r.type === 'treasure') r.items.push({ kind: 'chest', holds: 'relic', x: r.w / 2, y: r.h / 2 });
    if (r.type === 'graft') { r.items.push({ kind: 'graft', x: r.w / 2 - 110, y: r.h / 2 }); r.items.push({ kind: 'graft', x: r.w / 2 + 110, y: r.h / 2 }); }
    if (r.type === 'malign') { r.items.push({ kind: 'relic', x: r.w / 2 - 110, y: r.h / 2, malign: true }); r.items.push({ kind: 'weapon', x: r.w / 2 + 110, y: r.h / 2, malign: true }); }
    if (r.type === 'shop') {
      const xs = [-280, -140, 0, 140, 280], cost = n => G.price(n, f);
      r.items.push({ kind: 'relic', x: r.w / 2 + xs[0], y: r.h / 2, price: cost(120) });
      r.items.push({ kind: 'consumable', x: r.w / 2 + xs[1], y: r.h / 2, price: cost(50) });
      r.items.push({ kind: 'heal', x: r.w / 2 + xs[2], y: r.h / 2, price: cost(55) });
      r.items.push({ kind: 'recon', x: r.w / 2 + xs[3], y: r.h / 2, price: cost(220) });
      r.items.push({ kind: 'graft', x: r.w / 2 + xs[4], y: r.h / 2, price: cost(80) });
    }
    if (r.type === 'start' && f === 0) r.items.push({ kind: 'weapon', x: r.w / 2 + 150, y: r.h / 2 - 40, starter: true });
  }
  return { rooms, start, N };
}
function layoutObstacles(r, rng) {
  if (r.type !== 'combat' && r.type !== 'boss') return [];
  const W = r.w, H = r.h, cx = W / 2, cy = H / 2, ob = [];
  const add = (x, y, w, h) => ob.push({ x: x - w / 2, y: y - h / 2, w, h });
  const doors = [[W / 2, 0], [W / 2, H], [0, H / 2], [W, H / 2]];
  const nearDoor = (x, y, d) => doors.some(([dx, dy]) => Math.hypot(x - dx, y - dy) < d);
  if (r.type === 'boss') { [[0.2, 0.25], [0.8, 0.25], [0.2, 0.75], [0.8, 0.75]].forEach(([a, b]) => { add(W * a, H * b, 64, 64); Object.assign(ob[ob.length - 1], { level: a < 0.5 === b < 0.5 ? 1 : 2, seed: ob.length * 977 }); }); return ob; }
  const L = Math.floor(rng() * 6);
  if (L === 0) { for (const [a, b] of [[0.25, 0.28], [0.75, 0.28], [0.25, 0.72], [0.75, 0.72]]) add(W * a, H * b, 70, 70); }
  else if (L === 1) { add(cx, cy, 200, 110); add(W * 0.2, H * 0.5, 50, 160); add(W * 0.8, H * 0.5, 50, 160); }
  else if (L === 2) { add(cx, H * 0.3, W * 0.36, 30); add(cx, H * 0.7, W * 0.36, 30); }
  else if (L === 3) { for (let i = 0; i < 10; i++) { const a = i * TAU / 10 + 0.3; add(cx + Math.cos(a) * W * 0.3, cy + Math.sin(a) * H * 0.3, 44, 44); } }
  else if (L === 4) { add(W * 0.3, H * 0.35, 120, 40); add(W * 0.7, H * 0.65, 120, 40); add(W * 0.3, H * 0.7, 40, 120); add(W * 0.7, H * 0.3, 40, 120); }
  // L === 5: open arena, plus scatter below
  const extra = L === 5 ? 9 : 4 + Math.floor(rng() * 4); let g = 0;
  while (extra > 0 && ob.length < (L === 5 ? 9 : 14) && g++ < 300) {
    const w = 34 + rng() * 60, h = 34 + rng() * 60, x = T + 120 + rng() * (W - 2 * T - 240), y = T + 120 + rng() * (H - 2 * T - 240);
    if (nearDoor(x, y, 230) || Math.hypot(x - cx, y - cy) < 120) continue;
    if (ob.some(o => x + w / 2 + 70 > o.x && x - w / 2 - 70 < o.x + o.w && y + h / 2 + 70 > o.y && y - h / 2 - 70 < o.y + o.h)) continue;
    add(x, y, w, h); if (ob.length >= 14) break;
  }
  const keep = ob.filter(o => !nearDoor(o.x + o.w / 2, o.y + o.h / 2, 200));
  // level 1 = low cover you can vault over; 2-3 = solid wall. Both stop bullets.
  for (const o of keep) {
    o.level = Math.min(o.w, o.h) <= 130 && rng() < 0.6 ? 1 : rng() < 0.7 ? 2 : 3; o.seed = Math.floor(rng() * 1e9);
  }
  return keep;
}
function buildWalls(r) {
  const W = r.w, H = r.h, rs = [], open = r.doorsOpen, h = DOOR / 2;
  const side = (k, full, a, b) => { if (r.doors[k] && open) { rs.push(a, b); } else rs.push(full); };
  side('n', { x: 0, y: 0, w: W, h: T }, { x: 0, y: 0, w: W / 2 - h, h: T }, { x: W / 2 + h, y: 0, w: W / 2 - h, h: T });
  side('s', { x: 0, y: H - T, w: W, h: T }, { x: 0, y: H - T, w: W / 2 - h, h: T }, { x: W / 2 + h, y: H - T, w: W / 2 - h, h: T });
  side('w', { x: 0, y: 0, w: T, h: H }, { x: 0, y: 0, w: T, h: H / 2 - h }, { x: 0, y: H / 2 + h, w: T, h: H / 2 - h });
  side('e', { x: W - T, y: 0, w: T, h: H }, { x: W - T, y: 0, w: T, h: H / 2 - h }, { x: W - T, y: H / 2 + h, w: T, h: H / 2 - h });
  r.walls = rs.concat(r.obstacles); r.low = r.obstacles.filter(o => o.level === 1);
}

// ---------------------------------------------------------------- weapons
function profLevel(id, who) { const k = prof(who).prof[id] || 0; let n = 0; for (const s of PROF_STEPS) if (k >= s) n++; return n; }
function traitList(id) {
  return Object.keys(G.TRAITS).filter(t => { const w = G.TRAITS[t].weapons; return !w || w.includes(id); })
    .sort((a, b) => { const sa = (G.TRAITS[a].weapons ? 0 : 1), sb = (G.TRAITS[b].weapons ? 0 : 1); return sa - sb || (a < b ? -1 : 1); });
}
function unlockedTraits(id, who) { return traitList(id).slice(0, profLevel(id, who)); }
function rollTraits(id, grade, who) {
  const pool = unlockedTraits(id, who), n = Math.min(pool.length, Math.max(0, grade - 1 + (Math.random() < 0.4 ? 1 : 0))), traits = [];
  for (let i = 0; i < n; i++) traits.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
  return traits;
}
// Some guns belong to a place (`from` on the gun): they turn up there and in the places after it in this loop, not before.
function reached(from, floor) { if (!from) return true; const r = (run && run.route) || [], a = r.indexOf(from); return a >= 0 && r.indexOf(floor) >= a; }
function rollWeapon(floor, opts = {}) {
  const ids = openIds('weapon', WEAPONS).filter(i => i !== opts.not && !(opts.avoid || []).includes(i) && reached(WEAPONS[i].from, floor));
  const own = ids.filter(i => WEAPONS[i].from === floor && floor), id = opts.id || (own.length && Math.random() < 0.5 ? choice(own) : choice(ids)) || 'carbine';       // a place that has guns of its own shows them often
  const grade = opts.grade || clamp(1 + Math.round(TIER[floor] || 0) + (Math.random() < 0.35 ? 1 : 0) - (Math.random() < 0.3 ? 1 : 0), 1, 4);
  const alts = openIds('alt', G.ALTS); const alt = alts.length ? choice(alts) : null;
  const traits = rollTraits(id, grade, opts.who);
  return { id, grade, alt, traits };
}
function weaponStats(p) {
  const base = WEAPONS[p.weapon.id];
  const w = { rate: base.rate, dmg: base.dmg * (1 + 0.3 * (p.weapon.grade - 1)), speed: base.speed, spread: base.spread, count: base.count, size: base.size, life: base.life, pierce: base.pierce || 0, explode: base.explode || 0, heat: base.heat, home: 0, bounce: 0 };
  for (const t of p.weapon.traits) { const d = G.TRAITS[t]; if (d && d.apply) safe(() => d.apply(w)); }
  return w;
}
const weaponName = wp => `${WEAPONS[wp.id].name} ${GRADE[wp.grade] || ''}`;

// ---------------------------------------------------------------- players
const PCOLORS = ['#7ff7ff', '#9dff7a'], PBUL = ['#8fffe0', '#d4ff9a'];
// Customization: a head, a body and one main colour (the accent never changes). Head i and body i belong to character i.
const LOOK_ROWS = [['character', 'Character'], ['head', 'Head'], ['body', 'Body'], ['color', 'Color']];
const lookOpts = k => (k === 'character' ? G.art && G.art.CHARACTERS : G.art && G.art.LOOKS && G.art.LOOKS[k]) || [];
const lookLocked = (k, i) => k !== 'color' && locked('character', String(i));
const NBLACK = () => lookOpts('color').length;                                                    // one more colour, only for Stoker
const colorAt = i => i === NBLACK() && i ? G.art.LOOKS.black : lookOpts('color')[i];
const suitOn = i => !!(S.suit && S.suit[i] && suitIndex() >= 0);
const pickedColor = i => suitOn(i) ? S.suit[i].c : save.looks[i].color;                           // null: a suit nobody chose a colour for yet
const colorTaken = (who, i) => S.coop && pickedColor(1 - who) === i;                              // two players never share a colour
const isSteel = i => suitOn(i) || (suitIndex() >= 0 && save.looks[i].head === suitIndex() && save.looks[i].body === suitIndex());
const charOf = L => { const i = L.head; return L.head === L.body && lookOpts('character')[i] ? i : -1; };
function fixLooks(who = 1) {                                                                     // keep saved looks valid: known, unlocked, different colours
  const si = suitIndex();
  for (const L of save.looks) for (const k of ['head', 'body', 'color']) { const n = lookOpts(k).length + (k === 'color' && si >= 0 && L.head === si && L.body === si ? 1 : 0); if (n && (L[k] >= n || lookLocked(k, L[k]))) L[k] = 0; }
  const n = lookOpts('color').length; if (!suitOn(who)) for (let g = 0; g < n && colorTaken(who, save.looks[who].color); g++) save.looks[who].color = (save.looks[who].color + 1) % n;
}
// The secret suit: hold L2 + R2 (or B + Y on the keyboard) while choosing Play, a game, or starting a loop, and that player is Stoker; both can.
// It is never saved with the looks and never listed as locked, so nothing in the menus gives it away. S.suit[i] is null or { c: chosen colour or null }.
// Nobody chose a colour: red, or black while the partner is red. Changing the character, head or body takes the suit off; the colour can be changed freely.
const SUIT = 'steelboy';
const suitIndex = () => lookOpts('character').findIndex(c => c.id === SUIT);
const lookSecret = (k, i) => k !== 'color' && i === suitIndex() && lookLocked(k, i);
const wore = {};                                                                                  // couch play, before anybody has a side: the suit belongs to the controller that asked for it
const wantsSuit = d => d === 'kbm' ? !!(keys.KeyB && keys.KeyY) : pads.some(g => g.i === d && g.btn(6) && g.btn(7));
function checkSuit() {
  const n = S.coop ? 2 : 1; S.suit = S.suit || [null, null]; S.suitBy = S.suitBy || [null, null];
  if (n === 2 && !seated && benchOK() && !(run && ['play', 'pause'].includes(S.screen))) { for (const d of ['kbm', ...pads.map(g => g.i)]) if (wantsSuit(d)) wore[d] = wore[d] || { c: null }; return; }
  for (let i = 0; i < n; i++) { const d = devicesFor(i, n), g = d.pad != null && pads[d.pad], by = g && wantsSuit(g.i) ? g.i : d.kbm && wantsSuit('kbm') ? 'kbm' : null; if (by != null && !S.suit[i]) { S.suit[i] = { c: null }; S.suitBy[i] = by; } }
}
function dropSuit(who) { if (suitOn(who)) S.suit[who] = null; }
function suitColor(i) {
  const o = 1 - i, own = S.suit[i].c, red = lookOpts('character')[suitIndex()].color, other = !S.coop ? null : !suitOn(o) ? save.looks[o].color : S.suit[o].c != null ? S.suit[o].c : i ? suitColor(0) : null;
  if (own != null && (own !== other || (i === 0 && suitOn(o)))) return own;
  return red !== other ? red : NBLACK();
}
const lookOf = i => suitOn(i) ? { head: suitIndex(), body: suitIndex(), color: suitColor(i) } : { ...save.looks[i] };
function applyLook(p) { p.look = lookOf(p.id); const c = colorAt(p.look.color); p.color = c && (c.ui || c.hex) || PCOLORS[p.id]; }
function makePlayer(id) {
  const p = { id, label: 'P' + (id + 1), x: 0, y: 0, r: 10, vx: 0, vy: 0, hp: 100, maxHp: 100, bonusHp: 0, growth: 0, color: PCOLORS[id], bulletColor: PBUL[id],
    weapon: { id: 'carbine', grade: 1, alt: null, traits: [] }, w: null, fireCd: 0, heat: 0, oh: null, overclockT: 0, sinceFire: 9,
    dashCd: 0, dashT: 0, dashDx: 0, dashDy: 0, inv: 0, hurtT: 0, altCd: 0, meleeCd: 0, flow: 0, flowProg: 0,
    relics: [], grafts: [], faults: [], gadgets: [null, null, null, null], aim: 0, aimSrc: 'mouse', trail: [], downed: false, revive: 0,
    shield: 0, tempDmg: null, tempMagnet: null, buffs: {}, z: 0, vault: null, landT: 0, wst: {}, stats: null, near: null, kills: 0, echoes: 0, recon: 0 };
  applyLook(p);
  const alts = openIds('alt', G.ALTS); p.weapon.alt = alts.length ? choice(alts) : null;
  return p;
}
function recalc(p) {
  const u = prof(p.id).up;
  const s = { dmg: 1 + 0.06 * (u.dmg || 0), fire: 1, dashCd: 0.9 * (1 - 0.08 * (u.dash || 0)), maxHp: 100 + 15 * (u.hp || 0), speed: 1, proj: 0, pierce: 0, taken: 1, bspd: 1,
    altCd: 1 - 0.1 * (u.alt || 0), echo: 1 + 0.15 * (u.echo || 0), magnet: 90, healClear: 0, flowGain: 1, flowKeep: 5, heat: 1, healMul: 1, dropHeal: 1 };
  for (const d of itemDefs(p, false)) if (d.apply) safe(() => d.apply(s, p));
  p.stats = s; p.maxHp = Math.max(10, Math.round(s.maxHp + p.bonusHp)); p.hp = Math.min(p.hp, p.maxHp);
  p.w = weaponStats(p);
}
G.recalc = recalc;
function flowDmg(p) { return 1 + (p.flow >= 3 ? 0.15 : 0) + (p.flow >= 5 ? 0.25 : 0); }
function dmgMul(p) { return p.stats.dmg * flowDmg(p) * (p.overclockT > 0 ? 1.3 : 1) * (p.tempDmg && p.tempDmg.t > 0 ? p.tempDmg.mult : 1); }
G.playerDmgMul = dmgMul;

const stuckIn = p => room.walls.some(r => { const dx = p.x - clamp(p.x, r.x, r.x + r.w), dy = p.y - clamp(p.y, r.y, r.y + r.h); return dx * dx + dy * dy < (p.r - 1.5) * (p.r - 1.5); });
function collidePlayer(p) {
  if (p.vault) return;
  for (let k = 0; k < 4; k++) { let hit = false; for (const r of room.walls) if (circRect(p, r)) hit = true; if (!hit) break; }
  // A block that touches the outer wall can push you into it on a slow frame, and the wall would then let you out on the far side. Never outside, except through an open door.
  const W = room.w, H = room.h, h = DOOR / 2 - p.r + 1, open = k => room.doorsOpen && room.doors[k], inX = Math.abs(p.x - W / 2) <= h, inY = Math.abs(p.y - H / 2) <= h, m = T + p.r;
  if (p.x < m && !(inY && open('w'))) p.x = m; else if (p.x > W - m && !(inY && open('e'))) p.x = W - m;
  if (p.y < m && !(inX && open('n'))) p.y = m; else if (p.y > H - m && !(inX && open('s'))) p.y = H - m;
  // Pushed back and forth between a block and the outer wall: stay at the last free spot, or step out if there is none nearby.
  if (!stuckIn(p)) { p.okX = p.x; p.okY = p.y; p.okR = room; return; }
  if (p.okR === room && Math.hypot(p.x - p.okX, p.y - p.okY) < 40) { const x = p.x, y = p.y; p.x = p.okX; p.y = p.okY; if (!stuckIn(p)) return; p.x = x; p.y = y; }
  const f = freeSpot(clamp(p.x, m, W - m), clamp(p.y, m, H - m), p.r + 1); p.x = p.okX = f.x; p.y = p.okY = f.y; p.okR = room;
}
// Vaulting: dashing into low cover carries you across it instead. Finds the crossing, or null.
function findVault(p, dx, dy, reach) {
  const pad = p.r + 1;
  for (const o of room.low) {
    let t0 = -Infinity, t1 = Infinity;
    for (const [c, d, lo, hi] of [[p.x, dx, o.x - pad, o.x + o.w + pad], [p.y, dy, o.y - pad, o.y + o.h + pad]]) {
      if (Math.abs(d) < 1e-4) { if (c < lo || c > hi) { t0 = Infinity; break; } continue; }
      const a = (lo - c) / d, b = (hi - c) / d; t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b));
    }
    if (t0 > t1 || t0 > reach || t1 < 24 || t1 > 260) continue;
    const x1 = p.x + dx * (t1 + 3), y1 = p.y + dy * (t1 + 3);
    if (G.inObstacle(x1, y1, p.r - 1)) continue;         // no room to land
    return { x1, y1, len: t1 };
  }
  return null;
}
function startVault(p, v, dx, dy) {
  p.vault = { t: 0, k: 0, dur: clamp(v.len / 430, 0.3, 0.6), x0: p.x, y0: p.y, x1: v.x1, y1: v.y1, dx, dy, style: choice(VAULTS), side: Math.random() < 0.5 ? -1 : 1 };
  feat('vault', { style: p.vault.style }); p.dashT = 0; p.dashBuf = 0; sfx('vault_' + p.vault.style, p); G.particles(p.x, p.y, 6, '#ffffff', 90, 0.25, 2);
}
function updVault(p, dt) {
  const v = p.vault; v.t += dt; const k = v.k = Math.min(1, v.t / v.dur);
  p.x = lerp(v.x0, v.x1, k); p.y = lerp(v.y0, v.y1, k);
  p.vx = (v.x1 - v.x0) / v.dur; p.vy = (v.y1 - v.y0) / v.dur;
  const arc = Math.sin(Math.PI * k); p.z = v.style === 'hurdle' ? arc * 46 : Math.min(1, arc * 1.7) * (v.style === 'roll' ? BH + 6 : BH + 1);
  if (k >= 1) { p.vault = null; p.z = 0; p.landT = 0.15; p.dashCd = Math.max(p.dashCd, p.stats.dashCd * 0.6); p.vx *= 0.4; p.vy *= 0.4; sfx('land', p); G.particles(p.x, p.y, 5, '#ffffff', 70, 0.2, 2); }
}
function updPlayer(p, dt) {
  const s = p.stats;
  p.hurtT = Math.max(0, p.hurtT - dt); p.inv = Math.max(0, (p.inv || 0) - dt);
  if (p.tempDmg) { p.tempDmg.t -= dt; if (p.tempDmg.t <= 0) p.tempDmg = null; }
  if (p.tempMagnet) { p.tempMagnet.t -= dt; if (p.tempMagnet.t <= 0) p.tempMagnet = null; }
  for (const tr of p.trail) tr.life -= dt * 4;
  while (p.trail.length && p.trail[0].life <= 0) p.trail.shift();
  emit(p, 'tick', dt);
  if (!p.downed && p.hp > 0 && p.hp < p.maxHp * 0.25) sfx('lowhp');   // a soft heartbeat while low; it fades by itself when the calls stop
  if (p.downed) {
    p.vx *= 0.8; p.vy *= 0.8;
    const helper = players.find(q => q !== p && !q.downed && q.holdT > 0 && dist(q, p) < REVIVE_R);
    if (helper) { const r0 = p.revive; p.revive += dt / 1.8; if ((p.revive * 8 | 0) !== (r0 * 8 | 0)) sfx('revive_tick', p.revive); if (Math.random() < 0.3) G.particles(p.x, p.y, 1, helper.color, 80, 0.5, 2); }
    else p.revive = Math.max(0, p.revive - dt * 0.25);
    if (p.revive >= 1) { p.downed = false; p.revive = 0; p.hp = Math.ceil(p.maxHp * 0.4); p.inv = 2; G.banner('P' + (p.id + 1) + ' REVIVED', ''); story('event', 'ally_revived'); feat('revive'); sfx('revive'); G.particles(p.x, p.y, 30, p.color, 260, 0.7, 3); }
    return;
  }
  const inp = readPlayerInput(p);
  let mx = inp.mx, my = inp.my; const ml = Math.hypot(mx, my); if (ml > 1) { mx /= ml; my /= ml; }
  autoAim(p, inp, dt);
  const spd = 270 * s.speed * (p.flow >= 1 ? 1.08 : 1);
  p.dashCd -= dt; p.altCd -= dt; p.fireCd -= dt; p.meleeCd -= dt; p.overclockT -= dt; p.sinceFire += dt;
  // dash
  p.landT = Math.max(0, p.landT - dt);
  p.dashBuf = inp.dash ? 0.13 : (p.dashBuf || 0) - dt; if (p.dashBuf > 0) inp.dash = true;   // early presses still count
  let ddx = mx, ddy = my; if (Math.hypot(ddx, ddy) < 0.1) { ddx = Math.cos(p.aim); ddy = Math.sin(p.aim); }
  const dl = Math.hypot(ddx, ddy); ddx /= dl; ddy /= dl;
  const vt = p.vault ? null : p.dashT > 0 ? findVault(p, p.dashDx, p.dashDy, 14) : inp.dash && p.dashCd <= 0 ? findVault(p, ddx, ddy, 34) : null;   // a vault uses the dash, so hopping over one box again and again is no hiding place
  if (vt) { if (p.dashT > 0) startVault(p, vt, p.dashDx, p.dashDy); else startVault(p, vt, ddx, ddy); }
  else if (inp.dash && p.dashCd <= 0 && p.dashT <= 0 && !p.vault) {
    p.dashDx = ddx; p.dashDy = ddy; p.dashT = 0.18; p.dashBuf = 0; p.dashCd = s.dashCd; sfx('dash', p); emit(p, 'dash');
  }
  if (p.vault) updVault(p, dt);
  else if (p.dashT > 0) {
    p.dashT -= dt; p.vx = p.dashDx * 860; p.vy = p.dashDy * 860; p.trail.push({ x: p.x, y: p.y, a: p.aim, life: 1 });
    if (p.dashT <= 0) { p.vx *= 0.3; p.vy *= 0.3; }
  } else {                                                // quick to start, quicker to stop or reverse, same at any frame rate
    const moving = ml > 0.05, rev = moving && p.vx * mx + p.vy * my < 0, k = 1 - Math.exp(-dt * (rev ? 26 : moving ? 17 : 21));
    p.vx = lerp(p.vx, mx * spd, k); p.vy = lerp(p.vy, my * spd, k);
  }
  if (!p.vault && !(p.landT >= 0.15)) {                    // in short steps, so a slow frame never carries anyone into a block
    const n = Math.max(1, Math.ceil(Math.hypot(p.vx, p.vy) * dt / 8));
    for (let i = 0; i < n; i++) { p.x += p.vx * dt / n; p.y += p.vy * dt / n; collidePlayer(p); }
  } else collidePlayer(p);
  // heat / overheat (press fire inside the window to overclock)
  if (p.oh) {
    p.oh.t += dt; const prog = p.oh.t / p.oh.dur;
    if (inp.firePress && !p.oh.tried) {
      if (prog >= p.oh.a && prog <= p.oh.b) { p.oh = null; p.heat = 0; p.overclockT = 5; p.fireCd = 0; sfx('overclock'); feat('overclock', { player: p.id }); G.text(p.x, p.y - 26, 'OVERCLOCK', '#ffe66b'); G.particles(p.x, p.y, 18, '#ffe66b', 220, 0.4, 2); }
      else { p.oh.tried = true; p.oh.dur += 0.5; sfx('deny'); G.text(p.x, p.y - 26, 'JAMMED', '#ff6a6a'); }
    }
    if (p.oh && p.oh.t >= p.oh.dur) { p.oh = null; p.heat = 0; }
  } else {
    p.heat = Math.max(0, p.heat - dt * (p.sinceFire > 0.35 ? 0.9 : 0.2));
    const def = WEAPONS[p.weapon.id];
    if (def.hold) { const held = !!inp.fire && p.dashT <= 0 && !p.vault; if (held) p.sinceFire = 0; safe(() => def.hold(p, p.w, p.w.dmg * dmgMul(p), dt, held)); }
    else if (inp.fire && p.fireCd <= 0 && p.dashT <= 0 && !p.vault) fireWeapon(p);
  }
  // alt-fire
  if (inp.alt && !p.vault && p.altCd <= 0 && p.weapon.alt && G.ALTS[p.weapon.alt]) {
    const a = G.ALTS[p.weapon.alt]; p.altCd = (a.cd || 8) * s.altCd; sfx('alt'); safe(() => a.fire(p));
  }
  // melee
  if (inp.melee && !p.vault && p.meleeCd <= 0 && p.dashT <= 0) melee(p);
  // consumable
  if (inp.slot != null) useGadget(p, inp.slot); else if (inp.use) useGadget(p, p.gadgets.findIndex(Boolean));      // the D-pad picks one; Triangle uses the first you have, so you can keep moving
  // interaction
  p.near = null; let bd = 50;
  for (const it of room.items) { if (it.gone || claimed(it, p) || it.kind === 'chest' && !room.cleared) continue; const d = Math.hypot(it.x - p.x, it.y - p.y); if (d < bd) { bd = d; p.near = it; } }
  p.holdT = inp.hold ? 0.1 : Math.max(0, (p.holdT || 0) - dt);            // holding interact beside a downed partner revives them
  p.canRev = players.some(q => q !== p && q.downed && dist(q, p) < REVIVE_R); if (p.canRev) p.near = null;     // the partner comes before the loot
  if (inp.interact && p.near) takeItem(p, p.near);
}
function addHeat(p, amt) {
  if (p.oh) return;
  p.heat += amt * p.stats.heat;
  if (p.heat >= 1) { p.heat = 1; const a = rand(0.35, 0.62); p.oh = { t: 0, dur: 1.6, a, b: a + 0.14, tried: false }; sfx('overheat'); }
}
function fireWeapon(p) {
  const w = p.w, s = p.stats, def = WEAPONS[p.weapon.id];
  const rm = def.rateMul ? (safe(() => def.rateMul(p)) || 1) : 1;
  p.fireCd = 1 / (w.rate * s.fire * rm); p.sinceFire = 0;
  if (def.fire) {
    const out = safe(() => def.fire(p, w, w.dmg * dmgMul(p)));
    for (const b of [].concat(out || [])) if (b) emit(p, 'fire', b);
    addHeat(p, w.heat); sfx(def.sfx || 'shoot_carbine', p); return;
  }
  const n = Math.max(1, w.count + s.proj);
  const total = n > 1 ? Math.max(w.spread, 0.09 * (n - 1)) : 0;
  const dmg = w.dmg * dmgMul(p);
  const col = p.overclockT > 0 ? '#ffe66b' : p.flow >= 5 ? '#fff6b0' : p.bulletColor;
  const mx = p.x + Math.cos(p.aim) * 16, my = p.y + Math.sin(p.aim) * 16;
  for (let i = 0; i < n; i++) {
    const a = p.aim + (n > 1 ? -total / 2 + total * i / (n - 1) : 0) + rand(-1, 1) * (n > 1 ? w.spread * 0.12 : w.spread / 2);
    const b = G.pShot(p, mx, my, a, w.speed * rand(0.93, 1.05), dmg, { size: w.size, color: col, life: w.life, pierce: w.pierce + s.pierce, explode: w.explode, home: w.home, bounce: w.bounce });
    emit(p, 'fire', b);
  }
  parts.push({ x: mx, y: my, vx: 0, vy: 0, life: 0.06, max: 0.06, c: col, s: 7 });
  addHeat(p, w.heat); sfx(def.sfx || 'shoot_carbine', p);
  if (w.dmg * n > 45) G.shake(2);
}
function melee(p) {
  p.meleeCd = 0.65; sfx('melee', p);
  const reach = 74, arc = 1.25, dmg = 42 * dmgMul(p);
  if (!p.manual) { const near = G.nearestEnemy(p.x, p.y, 100); if (near) p.aim = angTo(p, near); }
  slashes.push({ x: p.x, y: p.y, a: p.aim, t: 0, c: p.color, p });
  for (const e of enemies) {
    if (e.dead || e.spawnT > 0) continue;
    const d = Math.hypot(e.x - p.x, e.y - p.y);
    if (d < reach + e.r && Math.abs(angDiff(p.aim, angTo(p, e))) < arc) {
      e.byMelee = true; G.damageEnemy(e, dmg, p); e.byMelee = false;
      if (!e.isBoss) { e.vx += Math.cos(p.aim) * 380; e.vy += Math.sin(p.aim) * 380; }
      G.particles(e.x, e.y, 8, '#ffffff', 220, 0.3, 2);
    }
  }
  // melee also shatters bullets in its arc
  const n0 = ebul.length;
  for (let i = ebul.length - 1; i >= 0; i--) {
    const b = ebul[i], d = Math.hypot(b.x - p.x, b.y - p.y);
    if (d < reach + 6 && Math.abs(angDiff(p.aim, Math.atan2(b.y - p.y, b.x - p.x))) < arc) { parts.push({ x: b.x, y: b.y, vx: 0, vy: 0, life: 0.25, max: 0.25, c: b.c, s: b.r }); ebul.splice(i, 1); }
  }
  if (n0 > ebul.length) { feat('bullet_cut', { n: n0 - ebul.length }); sfx('melee_cut', p); }
}
function hurtPlayer(p, dmg) {
  if (!p || p.downed || p.inv > 0 || p.dashT > 0 || p.vault || S.screen !== 'play') return false;
  if (p.shield > 0) { p.shield = 0; p.inv = 0.8; sfx('block'); G.text(p.x, p.y - 22, 'BLOCKED', '#9fe8ff'); G.particles(p.x, p.y, 16, '#9fe8ff', 220, 0.4, 3); return true; }
  room.hurt = true; dmg *= p.stats.taken; p.hp -= dmg; p.inv = 0.85; p.hurtT = 0.85; G.shake(9); hitstop = 0.05; sfx('hurt', p);
  const lost = Math.min(p.flow, p.stats.flowKeep);
  if (p.flow > 0 && lost > 0) { p.flow -= lost; sfx('flow_lost'); }
  p.flowProg = 0;
  G.clearBullets(p.x, p.y, 46);
  emit(p, 'hurt', dmg);
  if (p.hp > 0 && p.hp < p.maxHp * 0.25) story('event', 'low_hp', { p });
  if (p.hp <= 0 && !p.downed) {
    p.hp = 0; p.downed = true; p.revive = 0; sfx('downed');
    G.particles(p.x, p.y, 40, p.color, 300, 0.8, 3);
    emit(p, 'tick', 0);                       // lets revive-once relics react immediately
    if (p.downed) checkWipe(p);
  }
  return true;
}
function checkWipe(p) {
  if (players.some(q => !q.downed)) { G.banner('P' + (p.id + 1) + ' DOWN', 'Stand next to your partner and hold ' + (onPad(players.find(q => !q.downed)) ? (xbox(players.find(q => !q.downed)) ? 'X' : 'Square') : 'the interact key')); story('event', 'ally_down'); return; }
  const back = players.filter(q => q.recon > 0);
  if (back.length) {                                       // whoever owns one gets up; the partner can then be revived
    for (const q of back) { q.recon--; q.downed = false; q.hp = Math.ceil(q.maxHp * 0.6); q.inv = 2.5; }
    G.clearBullets(0, 0, Infinity); G.banner('BACK UP', back.length < players.length ? 'P' + (back[0].id + 1) + ' is rebuilt. Go and get your partner' : 'The machine rebuilds you'); sfx('revive'); G.shake(10); return;
  }
  die();
}

// ---------------------------------------------------------------- flow, faults, items
const REVIVE_R = 60;                                        // how close you must be to revive someone
function gainFlow(p) {
  if (!p) return;
  p.flowProg += (1 / 3) * p.stats.flowGain;
  while (p.flowProg >= 1 && p.flow < 5) { p.flowProg -= 1; p.flow++; feat('flow', { level: p.flow }); sfx('flow_up', p.flow); G.text(p.x, p.y - 30, 'FLOW ' + FLOW_NAMES[p.flow], '#fff3a0'); }
  if (p.flow >= 5) p.flowProg = Math.min(p.flowProg, 1);
}
function faultProgress(type, n, who) {                      // who: the player who did it; none = the whole team did
  for (const p of who ? [who] : players) {
    let changed = false;
    for (const f of p.faults) { const d = G.FAULTS[f.id]; if (!d || !d.clear || d.clear.type !== type) continue; f.prog += n; if (f.prog >= d.clear.n) { f.done = true; changed = true; } }
    if (changed) { for (const f of p.faults) if (f.done) { G.banner('FAULT FIXED', G.FAULTS[f.id].name); sfx('clear'); feat('fault_cleared'); } p.faults = p.faults.filter(f => !f.done); recalc(p); }
  }
}
function addFault(p) {
  const ids = Object.keys(G.FAULTS).filter(id => !p.faults.some(f => f.id === id)); if (!ids.length) return;
  const id = choice(ids); p.faults.push({ id, prog: 0 }); recalc(p);
  G.banner('FAULT', G.FAULTS[id].name + ': ' + (G.FAULTS[id].desc || '')); story('event', 'fault'); feat('fault'); sfx('fault'); G.shake(6);
}
// ---- achievements (feats.js): events in, locked items out
function feat(name, info) { if (G.feats && G.feats.event) safe(() => G.feats.event(name, info || {})); }
const locked = (kind, id) => !!(G.feats && G.feats.locked && safe(() => G.feats.locked(kind, id)));
const openIds = (kind, table) => { const all = Object.keys(table), ok = all.filter(id => !locked(kind, id)); return ok.length ? ok : all; };
// A Mod nobody has been offered yet in this loop. When those run out: one nobody carries, then anything (never the same one twice in a pair).
function drawPool(kind, not = []) {
  const src0 = kind === 'relic' ? G.RELICS : G.GRAFTS, open = openIds(kind, src0).filter(id => !not.includes(id));   // things unlocked mid-run join from the next draw
  run.poolSeen = run.poolSeen || {}; const seen = run.poolSeen[kind] = run.poolSeen[kind] || [];
  const held = players.flatMap(p => kind === 'relic' ? p.relics : p.grafts), fresh = open.filter(id => !seen.includes(id) && !held.includes(id)), idle = open.filter(id => !held.includes(id));
  const pick = choice(fresh.length ? fresh : idle.length ? idle : open) || null;
  if (pick) seen.push(pick); return pick;
}
// Guns, Mods, Glitched Mods and gadgets are single things: whoever takes one has it, there is no second copy. How many lie there differs:
// one, two or three different ones to choose from. Out of a free group everybody may take one; in the shop you buy what you can pay for.
// (Health and rebuilds are the same for everyone, so those stay one item with a share for each player.)
const SINGLE = { weapon: 1, relic: 1, graft: 1, consumable: 1 };
const dice = (...w) => { let r = Math.random(); for (let i = 0; i < w.length; i++) if ((r -= w[i]) < 0) return i + 1; return 1; };
function lootCount(it) {
  if (it.cnt) return it.cnt; const two = players.length > 1;
  if (it.price) return !two ? 1 : it.kind === 'relic' ? dice(0, 0.65, 0.35) : dice(0.45, 0.55);
  if (it.starter || it.boss) return two ? 2 : 1;                        // the first gun and a boss's Mod: one for each
  if (it.chest) return two ? dice(0.25, 0.45, 0.3) : dice(0.6, 0.2, 0.2);
  return it.malign || !two ? 1 : dice(0.35, 0.45, 0.2);
}
function twinSpot(it) {
  for (const [dx, dy] of [[96, 0], [0, 104], [-96, 0], [0, -104], [96, 104], [-96, 104], [96, -104], [-96, -104], [190, 0], [-190, 0], [0, 200]]) {
    const x = it.x + dx, y = it.y + dy; if (!G.inObstacle(x, y, 26) && !room.items.some(o => o !== it && !o.gone && Math.hypot(o.x - x, o.y - y) < 84)) return { x, y };
  }
  return freeSpot(it.x + 96, it.y);
}
function resolveItem(it) {
  if (it.resolved) return; it.resolved = true;
  if (it.kind === 'relic' || it.kind === 'graft') it.id = it.id || drawPool(it.kind, it.not);
  if (it.kind === 'consumable') it.id = it.id || choice(openIds('consumable', G.CONSUMABLES).filter(id => !(it.not || []).includes(id)));
  if (it.kind === 'weapon' && !it.wpn) it.wpn = rollWeapon(run.floor, Object.assign({ avoid: it.not }, it.starter ? { not: 'carbine', grade: 1 } : {}));
  if (it.kind === 'weapon' && it.malign && !it.up) { it.up = 1; it.wpn.grade = Math.min(4, it.wpn.grade + 1); }                     // the risk has to be worth it
  if (it.kind === 'weapon' && players.length > 1 && !it.wpn2) it.wpn2 = Object.assign({}, it.wpn, { traits: rollTraits(it.wpn.id, it.wpn.grade, 1) });
  if (!it.id && (it.kind === 'relic' || it.kind === 'graft' || it.kind === 'consumable')) { it.gone = true; return; }
  if (it.kind === 'chest' || !SINGLE[it.kind] || it.grp) return;
  const grp = it.grp = it.kind + Math.random().toString(36).slice(2, 8), used = [it.wpn ? it.wpn.id : it.id];
  for (let n = lootCount(it); n > 1; n--) {
    const o = Object.assign({ kind: it.kind, grp, not: [...used] }, twinSpot(it)); for (const k of ['starter', 'malign', 'price', 'boss', 'chest']) if (it[k]) o[k] = it[k];
    room.items.push(o); resolveItem(o); const id = o.wpn ? o.wpn.id : o.id; if (o.gone || used.includes(id)) { room.items.splice(room.items.indexOf(o), 1); break; } used.push(id); it.many = o.many = 1;
  }
  if (it.many) for (const o of room.items) if (o.grp === grp) o.many = 1;
}
// Words for the item systems. Changing the theme means changing this table (and the item names in items.js).
const TERMS = G.TERMS = Object.assign({ relic: 'Mod', relics: 'Mods', graft: 'Glitched Mod', grafts: 'Glitched Mods', fault: 'Fault', faults: 'Faults', malign: 'Corrupted', money: 'echoes', meta: 'vestige', shop: 'Mod Shop', post: 'Supply post', heal: 'Integrity Cell', recon: 'Reconstitutor' }, G.TERMS || {});
const freeSlot = p => { const i = p.gadgets.indexOf(null); return i < 0 ? 0 : i; };                                       // all four full: the new one takes the first slot
const gadgetHint = p => { if (!p) return 'One use. You can carry four'; const i = freeSlot(p), old = p.gadgets[i]; return old ? 'All four slots full. Replaces your ' + (G.CONSUMABLES[old] || {}).name : 'One use. Goes on ' + (onPad(p) ? '' : 'key ') + gadgetSlotKey(p, i); };
function itemInfo(it, p) {
  if (it.kind === 'relic') { const d = G.RELICS[it.id] || {}; return { title: d.name || TERMS.relic, lines: [d.desc || ''] }; }
  if (it.kind === 'graft') { const d = G.GRAFTS[it.id] || {}; return { title: (d.name || TERMS.graft) + ' (' + TERMS.graft.toLowerCase() + ')', lines: [/^[+]/.test(d.up || '') ? d.up : '+ ' + (d.up || ''), /^[-−]/.test(d.down || '') ? d.down : '− ' + (d.down || '')] }; }
  if (it.kind === 'consumable') { const d = G.CONSUMABLES[it.id] || {}; return { title: d.name || 'Gadget', lines: [d.desc || '', gadgetHint(p)] }; }
  if (it.kind === 'heal') return { title: TERMS.heal, lines: ['Gives back 40 health'] };
  if (it.kind === 'log') return { title: 'Note', lines: ['Read it'] };
  if (it.kind === 'chest') return { title: 'Tool chest', lines: [] };
  if (it.kind === 'recon') return { title: TERMS.recon, lines: [players.length > 1 ? 'If you both fall, you get rebuilt once' : 'If you fall, you get rebuilt once'] };
  if (it.kind === 'weapon') {
    const who = p ? p.id : 0, wp = wpnFor(it, p), a = G.ALTS[wp.alt];
    const lines = [(WEAPONS[wp.id] || {}).desc || '', (a ? 'Alt: ' + a.name : '') + (wp.traits.length ? '  ·  ' + wp.traits.map(t => (G.TRAITS[t] || {}).name).join(', ') : '')];
    const lv = profLevel(wp.id, who), list = traitList(wp.id);
    if (lv < list.length && lv < PROF_STEPS.length) lines.push(`Next trait in ${PROF_STEPS[lv] - (prof(who).prof[wp.id] || 0)} kills with this gun`);
    return { title: weaponName(wp), lines };
  }
  return { title: '?', lines: [] };
}
// it.by lists the players an item is no longer for.
const claimed = (it, p) => !!(it.by && it.by.includes(p.id));
const wpnFor = (it, p) => p && p.id && it.wpn2 || it.wpn;     // same gun, but with the traits that player has earned
function claim(p, it) {
  if (!SINGLE[it.kind] && players.length > 1) { (it.by = it.by || []).push(p.id); if (players.every(q => claimed(it, q))) it.gone = true; return; }
  it.gone = true; if (it.kind === 'weapon' || it.price || !it.grp) return;                          // guns need no limit: nobody can carry two
  for (const o of room.items) if (o.grp === it.grp && !o.gone) { (o.by = o.by || []).push(p.id); if (players.every(q => claimed(o, q))) { o.gone = true; G.particles(o.x, o.y - 14, 10, '#c9c2b4', 90, 0.4, 2); } }
}
// What you put down can be picked up by either player. The partner's version of a gun keeps its own traits, so passing it to and fro never re-rolls it.
function dropGun(p, it, old) {
  const mate = Object.assign({}, old, { traits: old.mate || (players.length > 1 ? rollTraits(old.id, old.grade, 1 - p.id) : []) }), mine = Object.assign({}, old); delete mate.mate; delete mine.mate;
  claim(p, it); it.gone = true; room.items.push(Object.assign({ kind: 'weapon', x: it.x, y: it.y, resolved: true }, players.length > 1 ? { wpn: p.id ? mate : mine, wpn2: p.id ? mine : mate } : { wpn: mine }));
}
function dropGadget(p, it, id) { claim(p, it); room.items.push({ kind: 'consumable', id, x: it.x, y: it.y, resolved: true }); }
// Chests stand in some rooms. They open once the fight is won, and what comes out lies next to them.
function openChest(p, it) {
  if (!room.cleared) return; it.by = [0, 1]; it.open = 0.01; sfx('chest', p); emit(p, 'chest');
  const r = Math.random(), kind = it.holds || (r < 0.5 ? 'weapon' : r < 0.68 ? 'relic' : r < 0.82 ? 'graft' : 'consumable'), sp = freeSpot(it.x, it.y + 74), mine = run, here = room;
  G.after(0.3, () => { if (run !== mine || room !== here) return; const o = { kind, chest: 1, x: sp.x, y: sp.y }; room.items.push(o); resolveItem(o); G.particles(it.x, it.y - 18, 14, '#ffe2b0', 150, 0.45, 2.5); saveRun(); });
}
function takeItem(p, it) {
  if (it.kind === 'chest') { openChest(p, it); return; }
  if (it.price) { if (p.echoes < it.price) { sfx('deny'); G.toast((players.length > 1 ? 'P' + (p.id + 1) + ': not' : 'Not') + ' enough ' + TERMS.money); return; } p.echoes -= it.price; sfx('buy'); feat('buy', { kind: it.kind, price: it.price }); }
  const info = itemInfo(it, p);
  if (it.kind === 'log') { it.gone = true; story('collect', it.log.id); save.logsFound = (save.logsFound || 0) + 1; feat('log_found', { total: save.logsFound }); logCard = { log: it.log, t: 0 }; S.screen = 'log'; sfx('item'); saveRun(); return; }
  if (it.kind === 'relic') { p.relics.push(it.id); feat('mods', { count: p.relics.length }); recalc(p); const d = G.RELICS[it.id]; if (d && d.gain) safe(() => d.gain(p)); recalc(p); }
  else if (it.kind === 'graft') { p.grafts.push(it.id); story('event', 'graft'); feat('glitched', { count: p.grafts.length }); recalc(p); const d = G.GRAFTS[it.id]; if (d && d.gain) safe(() => d.gain(p)); recalc(p); }
  else if (it.kind === 'consumable') { const i = freeSlot(p), old = p.gadgets[i]; p.gadgets[i] = it.id; if (old) { dropGadget(p, it, old); G.banner(info.title, info.lines[0]); sfx('grab', p); return; } }
  else if (it.kind === 'heal') { G.heal(p, 40); }
  else if (it.kind === 'recon') { p.recon = (p.recon || 0) + 1; }
  else if (it.kind === 'weapon') { const old = p.weapon; p.weapon = JSON.parse(JSON.stringify(wpnFor(it, p))); if (it.wpn2) p.weapon.mate = [...(p.id ? it.wpn : it.wpn2).traits]; feat('weapon', { id: p.weapon.id, grade: p.weapon.grade }); p.wst = {}; dropGun(p, it, old); if (it.malign && Math.random() < 0.6) addFault(p); p.heat = 0; p.oh = null; recalc(p); G.banner(info.title, info.lines[0]); sfx('gun_swap', p); return; }
  if (it.malign && Math.random() < 0.6) addFault(p);
  claim(p, it); G.banner(info.title, info.lines.join('   ')); sfx(it.kind === 'consumable' ? 'grab' : 'item', p);
  G.particles(it.x, it.y, 24, it.kind === 'graft' ? '#c38bff' : '#ffd36b', 220, 0.6, 3);
}

// ---------------------------------------------------------------- enemies
let markN = 0;
G.spawnEnemy = (type, x, y, o = {}) => {
  const def = G.ENEMIES[type]; if (!def) return null;
  const elite = o.elite != null ? o.elite : Math.random() < run.diff.elite;
  const e = { type, def, x, y, vx: 0, vy: 0, r: def.r * (elite ? 1.35 : 1), hp: def.hp * run.diff.hp * (elite ? 2 : 1), elite, spawnT: 0.9, flash: 0, dead: false, hitWall: false,
    t: 0, tm: {}, st: 0, state: '', ang: Math.random() * TAU, seed: Math.random() * 10, mark: run.coop ? markN++ % 2 : null, color: def.color, bc: def.bc };
  e.maxHp = e.hp; safe(() => def.init && def.init(e)); enemies.push(e); return e;
};
function spawnBoss() {
  const def = G.BOSSES[run.floor]; if (!def) { clearRoom(); return; }
  const b = { type: 'boss', def, isBoss: true, x: G.W / 2, y: G.H * 0.33, vx: 0, vy: 0, r: def.r, hp: def.hp * (1 + 0.35 * run.depth) * run.diff.boss, mark: run.coop ? 0 : null, elite: false, spawnT: 1.8, flash: 0, dead: false,
    t: 0, tm: {}, st: 0, state: '', ang: 0, seed: 1, color: def.color, bc: def.bc };
  b.maxHp = b.hp; safe(() => def.init && def.init(b)); enemies.push(b); run.boss = b;
  G.banner(def.name, def.title || ''); sfx('boss'); story('event', 'boss_intro', { floor: run.floor }); G.music('boss'); G.musicIntensity(1);
}
function updEnemy(e, dt) {
  if (e.spawnT > 0) { e.spawnT -= dt; return; }
  if (e.flash > 0) e.flash -= dt;
  let edt = dt; if (G.enemyDt) { const v = safe(() => G.enemyDt(e, dt)); if (v >= 0 && v <= dt) edt = v; }   // weapons.js: the Cold Snap slows and freezes a monster's own time
  e.t += edt;
  // A crowd takes turns: past a handful of monsters each one attacks less often, so more bodies never means a wall of attacks.
  const crowd = enemies.reduce((n, o) => n + (o.dead || o.isBoss || o.spawnT > 0 ? 0 : 1), 0), calm = (players.length > 1 ? 5 : 4) + run.diff.calm;
  const rate = run.diff.rate * (e.elite ? 1.25 : 1) * (!e.isBoss && crowd > calm ? Math.pow(calm / crowd, 0.85) : 1);
  safe(() => e.def.update(e, edt, rate));
  const wu = e.state === 'wind'; if (wu && !e._wuS && !e.isBoss && players.some(p => dist(p, e) < 700)) sfx('windup', e.wind || 0.6); e._wuS = wu;   // a heavy attack winding up
  if (e.dead) return;
  e.hitWall = false;
  const sp = Math.hypot(e.vx, e.vy); if (sp > 1400) { e.vx *= 1400 / sp; e.vy *= 1400 / sp; }
  const ex0 = e.x, ey0 = e.y;
  e.x += e.vx * edt; e.y += e.vy * edt;
  if (!isFinite(e.x) || !isFinite(e.y)) { e.x = G.W / 2; e.y = G.H / 2; e.vx = e.vy = 0; }
  for (const r of room.walls) if (circRect(e, r)) e.hitWall = true;
  const nx = clamp(e.x, T + e.r, G.W - T - e.r), ny = clamp(e.y, T + e.r, G.H - T - e.r);
  if (nx !== e.x || ny !== e.y) { e.hitWall = true; e.x = nx; e.y = ny; }
  if (dt > 0) { const k = Math.min(1, dt * 8); e.evx = lerp(e.evx || 0, clamp((e.x - ex0) / dt, -500, 500), k); e.evy = lerp(e.evy || 0, clamp((e.y - ey0) / dt, -500, 500), k); }  // smoothed real speed, for auto-aim lead
  for (const p of players) if (!p.downed && Math.hypot(p.x - e.x, p.y - e.y) < e.r + p.r * 0.6) hurtPlayer(p, (e.isBoss ? 20 : 14) * run.diff.dmg);
}
function killEnemy(e, p) {
  e.dead = true; run.kills++;
  G.particles(e.x, e.y, e.isBoss ? 120 : 22, e.color, e.isBoss ? 500 : 260, e.isBoss ? 1.4 : 0.6, 3.5);
  G.shake(e.isBoss ? 16 : e.elite ? 5 : 2.5);
  if (!e.isBoss) feat('kill', { enemy: e.type, player: p ? p.id : 0, weapon: p ? p.weapon.id : '', elite: !!e.elite, melee: !!e.byMelee, alt: !!G.altHit });
  if (e.isBoss) { bossDefeated(e); return; }
  sfx(e.elite ? 'elite_kill' : 'kill');
  if (run.kills === 1) story('event', 'first_kill');
  if (p) { p.kills++; const m = prof(p.id).prof; m[p.weapon.id] = (m[p.weapon.id] || 0) + 1; checkTraitUnlock(p.weapon.id, p.id); gainFlow(p); emit(p, 'kill', e); }
  faultProgress('kills', 1, p);
  const n = Math.round((e.def.echo || 2) * (e.elite ? 3 : 1));
  for (let i = 0; i < n; i++) room.pickups.push({ k: 'echo', x: e.x, y: e.y, vx: rand(-160, 160), vy: rand(-160, 160), v: 1 });
  const hc = 0.03 * run.diff.heal;
  if (Math.random() < hc) room.pickups.push({ k: 'heal', x: e.x, y: e.y, vx: rand(-60, 60), vy: rand(-60, 60) });
  if (e.elite && Math.random() < 0.1) { const sp = freeSpot(e.x, e.y), o = { kind: 'weapon', cnt: 1, x: sp.x, y: sp.y }; room.items.push(o); resolveItem(o); sfx('grab'); }        // the tough ones sometimes carry a gun
  if (e.elite && Math.random() < 0.45) room.pickups.push({ k: 'vestige', x: e.x, y: e.y, vx: rand(-80, 80), vy: rand(-80, 80), v: 3 });
  else if (Math.random() < 0.02) room.pickups.push({ k: 'vestige', x: e.x, y: e.y, vx: rand(-80, 80), vy: rand(-80, 80), v: 1 });
}
function checkTraitUnlock(id, who) {
  const k = prof(who).prof[id], i = PROF_STEPS.indexOf(k), list = traitList(id);
  if (i >= 0 && i < list.length) { G.banner((players.length > 1 ? 'P' + (who + 1) + ' ' : '') + 'TRAIT UNLOCKED', WEAPONS[id].name + ': ' + (G.TRAITS[list[i]] || {}).name); sfx('item'); }
}
function bossDefeated(b) {
  for (const e of enemies) if (e !== b && !e.dead) { e.dead = true; G.particles(e.x, e.y, 14, e.color, 200, 0.5, 3); }
  G.clearBullets(0, 0, Infinity); sfx('boss_die'); hitstop = 0.25; run.boss = null; run.bossDown = true; story('event', 'boss_down', { floor: run.floor }); feat('boss_down', { floor: run.floor, noHit: !room.hurt, time: run.time - (room.t0 || 0) });
  for (let i = 0; i < 40; i++) room.pickups.push({ k: 'echo', x: b.x, y: b.y, vx: rand(-300, 300), vy: rand(-300, 300), v: 1 });
  for (let i = 0; i < 5; i++) room.pickups.push({ k: 'vestige', x: b.x, y: b.y, vx: rand(-200, 200), vy: rand(-200, 200), v: 3 });
  room.pickups.push({ k: 'heal', x: b.x, y: b.y, vx: rand(-100, 100), vy: rand(-100, 100) });
  const sp = freeSpot(G.W / 2, G.H / 2 + 120);
  room.items.push({ kind: 'relic', boss: true, x: sp.x - 60, y: sp.y }); room.items.push({ kind: 'heal', x: sp.x + 60, y: sp.y });
  room.items.forEach(resolveItem);
  room.portal = { x: G.W / 2, y: G.H / 2 - 40, t: 0 };
  G.banner('THREAT ERASED', !lastFloor(run) ? 'A rift opens deeper below' : 'The cycle wavers…');
  clearRoom(true); G.music(run.floor);
}
function makeWaves() {
  const f = run.floor, tier = TIER[f], big = room.w * room.h > 1600 * 1040;
  const more = G.LEVELS[levelNo()].more, k = f ? 0 : heat(), waves = [];
  const nW = (Math.random() < 0.35 + 0.15 * tier + (big ? 0.2 : 0) + 0.08 * k * more ? 2 : 1) + (Math.random() < (f ? 0 : 0.07 * (k - 3) * more) ? 1 : 0);
  for (let i = 0; i < nW; i++) {
    const n = Math.min(9, 3 + Math.min(tier, 1) + randi(0, 2) + (big ? 1 : 0) + Math.min(2, run.depth) + (run.coop ? 2 : 0));
    const pool = G.POOLS[f] || G.POOLS[0] || Object.keys(G.ENEMIES).map(k => [k, 1]);
    const list = [], cap = G.WAVE_MAX || {};
    for (let k = 0; k < n; k++) {
      let t = weighted(pool);
      for (let i = 0; i < 10 && cap[t] != null && list.filter(x => x === t).length >= cap[t]; i++) t = weighted(pool);   // some kinds fill the screen alone: at most cap[t] of them per wave
      list.push(t);
    }
    waves.push(list);
  }
  return waves;
}
function spawnWave() { for (const type of room.waves[room.waveIdx] || []) { const s = G.findSpawn(260); G.spawnEnemy(type, s.x, s.y); } }

// ---------------------------------------------------------------- room flow
function enterRoom(r, from) {
  if (room && room !== r) for (const o of room.obstacles || []) o.sprite = null;      // free the last room's block pictures
  room = G.room = r; G.W = r.w; G.H = r.h;
  setDiff(r.type === 'boss');
  r.visited = true; r.seen = true; r.hurt = false; r.t0 = run.time;
  for (const [k, d] of Object.entries(DIRS)) if (r.doors[k]) { const n = run.map.rooms.get(key(r.gx + d[0], r.gy + d[1])); if (n) n.seen = true; }
  enemies.length = 0; ebul.length = 0; pbul.length = 0; shocks.length = 0; parts.length = 0; slashes.length = 0; timers.length = 0; fx.length = 0;
  let px = r.w / 2, py = r.h / 2, ox = 22, oy = 0;
  if (from === 'e') { px = T + 36; ox = 0; oy = 22; } else if (from === 'w') { px = r.w - T - 36; ox = 0; oy = 22; }
  else if (from === 'n') { py = r.h - T - 36; } else if (from === 's') { py = T + 36; }
  players.forEach((p, i) => { const off = players.length > 1 ? (i ? 1 : -1) : 0; p.x = px + ox * off; p.y = py + oy * off; p.vx = p.vy = 0; p.dashT = 0; p.z = p.landT = 0; p.vault = null; p.wst = {}; p.trail.length = 0; });
  if (r.type === 'combat' && !r.cleared && !r.chestTried) { r.chestTried = true; const sp = Math.random() < (players.length > 1 ? 0.34 : 0.24) && G.rooms && G.rooms.clearSpot && safe(() => G.rooms.clearSpot(r)); if (sp) r.items.push({ kind: 'chest', x: sp.x, y: sp.y }); }
  r.items.forEach(resolveItem); r.from = from; run.boss = null;
  for (const h of r.hazards || []) { const d = G.rooms && G.rooms.hazards && G.rooms.hazards[h.type]; if (d && d.init) safe(() => d.init(h)); }
  const hostile = (r.type === 'combat' || r.type === 'boss') && !r.cleared;
  if (!hostile) r.cleared = true;
  r.doorsOpen = !hostile; buildWalls(r); bgCache = null;
  if (!from) { const two = players.length > 1, c = freeSpot(r.w / 2, r.h / 2, two ? 34 : 14); players.forEach((p, i) => { p.x = c.x + (two ? (i ? 22 : -22) : 0); p.y = c.y; }); }      // the middle may be a block
  if (!hostile && !r.logTried && r.type !== 'start') { r.logTried = true; addLog(r, 0.8); }
  if (hostile) {
    sfx('door');
    if (r.type === 'combat') { r.waves = makeWaves(); r.waveIdx = 0; r.waveWait = 0; spawnWave(); G.musicIntensity(1); }
    else spawnBoss();
  } else G.musicIntensity(0);
  snapCamera(); fight = null; saveRun(); if (hostile) fight = { run, room: r, s: runText() }; story('event', 'room', { type: r.type });
}
function addLog(r, chance) {
  if (Math.random() > chance) return; const log = story('nextLog', run.floor);
  if (!log || [...run.map.rooms.values()].some(q => q.items.some(i => i.kind === 'log' && !i.gone && i.log.id === log.id))) return;
  const sp = freeSpot(r.w / 2, r.h / 2 + 130); r.items.push({ kind: 'log', x: sp.x, y: sp.y, log, resolved: true });
}
function clearRoom(isBoss) {
  for (const h of room.hazards || []) { const d = G.rooms && G.rooms.hazards && G.rooms.hazards[h.type]; if (d && d.init) safe(() => d.init(h)); }      // hazards switch off but stay in view
  room.cleared = true; room.doorsOpen = true; buildWalls(room); run.rooms++; run.vestige += 2 + Math.round(TIER[run.floor]);
  feat('room_clear', { type: room.type, noHit: !room.hurt, time: run.time - (room.t0 || 0), floor: run.floor });
  G.musicIntensity(0); sfx('clear');
  for (const b of ebul) parts.push({ x: b.x, y: b.y, vx: 0, vy: -30, life: 0.5, max: 0.5, c: b.c, s: b.r * 0.7 });
  ebul.length = 0;
  for (const p of players) { if (p.stats.healClear) G.heal(p, p.stats.healClear); emit(p, 'roomClear'); }
  faultProgress('rooms', 1);
  writeSave();
  const mine = run; if (!isBoss) setTimeout(() => { if (run === mine && S.screen !== 'dead' && S.screen !== 'win') saveRun(); }, 0); else saveRun();
  if (isBoss) return;
  G.toast('ROOM CLEARED');
  const c = { x: room.w / 2, y: room.h / 2 }; const sp = freeSpot(c.x, c.y);
  const r = Math.random();
  if (r < 0.1) room.items.push({ kind: 'weapon', x: sp.x, y: sp.y });        // chests and the tougher monsters have guns too
  else if (r < 0.25) room.items.push({ kind: 'consumable', x: sp.x, y: sp.y });
  else if (r < 0.3) room.items.push({ kind: 'relic', x: sp.x, y: sp.y, malign: Math.random() < 0.4 });
  else if (r < 0.4) room.items.push({ kind: 'graft', x: sp.x, y: sp.y });
  else if (r < 0.56) {                                                    // supply post: one thing for sale, right here
    const q = Math.random(), f = run.floor;
    room.items.push(q < 0.4 ? { kind: 'heal', x: sp.x, y: sp.y, price: G.price(50, f) } : q < 0.75 ? { kind: 'consumable', x: sp.x, y: sp.y, price: G.price(45, f) } : { kind: 'relic', x: sp.x, y: sp.y, price: G.price(105, f) });
  }
  if (Math.random() < 0.2 * run.diff.heal) room.pickups.push({ k: 'heal', x: sp.x + 40, y: sp.y, vx: 0, vy: 0 });
  if (!room.items.length) addLog(room, 0.3);
  room.items.forEach(resolveItem);
}
function transition(cb) { if (fadeDir) return; fadeDir = 1; fadeCb = cb; }
function updFade(dt) {
  if (fadeDir === 1) { fade += dt * 5; if (fade >= 1) { fade = 1; fadeDir = -1; const cb = fadeCb; fadeCb = null; cb && cb(); } }
  else if (fadeDir === -1) { fade -= dt * 3.5; if (fade <= 0) { fade = 0; fadeDir = 0; } }
}

// ---------------------------------------------------------------- suspend save (quit mid-loop, continue later)
const SKIP = new Set(['sprite', 'fade', 'walls', 'low', 'stats', 'w_', 'wst', 'near', 'trail', 'vault', 'aimPt', 'tgt', 'okR', 'theme', 'boss', 'waves', 'oh', 'botted']);
const strip = (k, v) => SKIP.has(k) || typeof v === 'function' ? undefined : v instanceof Set || v instanceof WeakMap ? undefined : v;
// Every game has two saved loops: the one saved by hand (loading or dying never removes it), and an automatic
// copy written on every room change, only there in case the game or the PC goes down.
// A loaded fight starts over, so a save made in the middle of one is the moment you walked in: nothing earned in it counts twice.
let fight = null;
function runText() {
  const { map, ...rest } = run;
  return JSON.stringify({ v: 1, run: rest, rooms: [...map.rooms.values()], at: [room.gx, room.gy], from: room.from || null, when: Date.now(), players: players.map(({ w, ...p }) => p) }, strip);
}
function saveRun(k = runKey()) {
  if (!run || !room) return false;
  try {
    const mid = fight && fight.run === run && fight.room === room && !room.cleared;
    store.set(k, mid ? JSON.stringify(Object.assign(JSON.parse(fight.s), { when: Date.now() })) : runText()); return true;
  } catch (e) { logOnce(e); return false; }
}
function clearRun() { try { store.del(runKey()); } catch (e) {} }
function peekRun(k = runKey()) { try { const d = JSON.parse(store.get(k)); return d && d.v === 1 && d.rooms && d.players ? d : null; } catch (e) { return null; } }
function resumeRun(k = runKey()) {
  const d = peekRun(k); if (!d) return false;
  try {
    run = G.run = Object.assign(d.run, { boss: null, theme: THEMES[d.run.floor] });
    S.coop = run.coop; checkSuit(); S.suit = run.suit = [0, 1].map(i => S.suit[i] || (run.suit && run.suit[i] ? { c: Number.isInteger(run.suit[i].c) ? run.suit[i].c : null } : null));
    fixLooks(); const rooms = new Map(); for (const r of d.rooms) rooms.set(key(r.gx, r.gy), r);
    run.map = { rooms, start: rooms.get(key(4, 4)), N: 9 };
    players.length = 0;
    for (const q of d.players) { const p = Object.assign(makePlayer(q.id), q); p.gadgets = fixGadgets(q.gadgets, q.consumable); delete p.consumable; applyLook(p); if (!WEAPONS[p.weapon.id]) p.weapon = { id: 'carbine', grade: 1, alt: p.weapon.alt, traits: [] }; p.weapon.traits = p.weapon.traits.filter(t => G.TRAITS[t]); p.echoes = Math.max(0, +q.echoes || 0); players.push(p); recalc(p); p.hp = Math.min(q.hp, p.maxHp); p.dashT = 0; p.inv = 1.5; }
    if (run.recon) { players[0].recon += run.recon; run.recon = 0; }
    S.coop = run.coop; S.screen = 'play'; banners.length = 0; fade = fadeDir = 0; fadeCb = null;
    enterRoom(rooms.get(key(d.at[0], d.at[1])), d.from); G.music(run.floor);
    G.banner('LOOP ' + run.loop, 'Resuming on ' + run.theme.name); return true;
  } catch (e) { logOnce(e); if (k === runKey()) clearRun(); run = G.run = null; room = G.room = null; players.length = 0; S.screen = 'terminal'; G.toast('That saved loop could not be loaded'); return false; }
}

const runLine = d => `Floor ${floorNo(d.run)} · ${d.run.rooms} rooms · ${d.players.length === 2 ? '2 players' : '1 player'}`;
function whenLine(ms) { const m = Math.round((Date.now() - ms) / 60000); return !ms ? '' : m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + ' h ago' : new Date(ms).toLocaleDateString(); }
// ---- choosing, starting and deleting games
function fileInfo(n) {                                  // null: nothing there yet
  const o = n === file ? save : readSave(n), d = peekRun(slotKey(n)) || peekRun(runKey(n));
  if (!d && !(o && o.loops > 0)) return null;
  const q = o || {}, f = q.feats && q.feats.done;
  return { n, loops: q.loops || 0, wins: q.wins || 0, best: q.bestFloor || 0, unlocks: f && typeof f === 'object' ? Object.keys(f).length : 0, when: Math.max(q.when || 0, d ? d.when || 0 : 0), looks: q.looks || null, coop: q.players === 2, run: d ? Object.assign(d.run, { floorNo: floorNo(d.run) }) : null, players: d ? d.players : null };
}
function readFiles() { S.slots = FILES.map(fileInfo); S.confirm = 0; S.menu = null; }
function openFiles() { S.savesFrom = 'title'; S.saveMode = 'files'; readFiles(); S.screen = 'saves'; S.menuSel = file - 1; }
function useFile(n) {
  if (n !== file) {
    writeSave(); const old = { looks: save.looks.map(l => ({ ...l })) }, o = readSave(n);
    file = n; fillSave(o || old);                      // a new game keeps the robots picked on the title screen, as far as it may
    run = G.run = null; S.saved = undefined;
  }
  save.players = S.coop ? 2 : 1; fixLooks(); writeSave(); writeMeta();
}
function deleteFile(n) {
  for (const k of [saveKey(n), saveKey(n) + '.bak', runKey(n), slotKey(n)]) { try { store.del(k); } catch (e) {} }
  if (n === file) { fillSave(null); run = G.run = null; S.saved = undefined; save.players = S.coop ? 2 : 1; }
}
function enterGame() { if (G.story && G.story.intro && safe(() => G.story.intro.needed())) openScene(G.story.intro, toTerminal); else toTerminal(); }
// Permanent currency is paid once per loop, so reloading a save and dying again can't farm it.
function bank(amount) { const b = save.banked = save.banked || {}, k = run.id || run.loop, had = b[k] || 0, add = Math.max(0, amount - had); b[k] = Math.max(had, amount); const ks = Object.keys(b); if (ks.length > 60) delete b[ks[0]]; save.vestige += add; if (run.coop) save.p2.vestige += add; run.vestigeBanked = add; }

// ---------------------------------------------------------------- run lifecycle
function newRun() {
  fade = fadeDir = 0; fadeCb = null;                     // a door you were walking through belongs to the old loop
  save.loops++; fixLooks(); writeSave();
  const coop = S.coop;
  run = G.run = { id: 'r' + Date.now().toString(36), loop: save.loops, seed: (Math.random() * 2 ** 32) >>> 0, floor: 0, route: routeFor(save.wins), depth: save.wins, kills: 0, rooms: 0, time: 0, coop,
    poolSeen: {}, vestige: 0, diff: null, boss: null, cause: '', suit: S.suit = S.suit || [null, null] };
  players.length = 0; players.push(makePlayer(0)); if (coop) players.push(makePlayer(1));
  for (const p of players) {
    recalc(p); p.hp = p.maxHp;
    const up = prof(p.id).up;
    if (up.arms) p.weapon = rollWeapon(0, { grade: 2, who: p.id });
    if (up.kit) { const id = drawPool('relic'); if (id) { p.relics.push(id); recalc(p); safe(() => G.RELICS[id].gain && G.RELICS[id].gain(p)); } }
    if (up.cell) p.gadgets[0] = choice(openIds('consumable', G.CONSUMABLES)) || null;
    recalc(p); p.hp = p.maxHp;
  }
  feat('loop_start'); story('event', 'loop_start', { loop: run.loop, depth: run.depth, coop });
  startFloor(0); S.screen = 'play';
}
// Difficulty, an option on the PC: Gentle is the game as it was before people played it; Normal is tuned to two good players (2026-12-24).
G.LEVELS = {
  gentle: { name: 'Gentle', hp: 1, coop: 1.5, boss: 1.5, dmg: 0, bspd: 0, rate: 0, calm: 0, elite: 0, heal: 1, early: 0, more: 0, lead: 0 },
  normal: { name: 'Normal', hp: 1, coop: 1.7, boss: 1.9, dmg: 0.05, bspd: 0.05, rate: 0.08, calm: 0.5, elite: 0.04, heal: 0.8, early: 1, more: 1, lead: 0.7 },
  hard: { name: 'Hard', hp: 1.15, coop: 1.85, boss: 2.2, dmg: 0.25, bspd: 0.12, rate: 0.2, calm: 1.5, elite: 0.1, heal: 0.5, early: 2, more: 1.6, lead: 1 },
};
const levelNo = () => G.LEVELS[opts.level] ? opts.level : 'normal';
const heat = () => { let n = 0; for (const r of run.map.rooms.values()) if (r.type === 'combat' && r.cleared) n++; return Math.min(n, 8); };      // fights won on this floor
// How tough and how hard-hitting monsters are. Ordinary rooms climb gently per floor; the boss room keeps the steeper numbers the bosses are tuned to.
// The first place starts easy and catches up with the second one room by room (k); couch play starts further up (two), because two players clear it twice as fast.
// The later places were hard enough already: their rooms get less of the difficulty's extra (w).
function setDiff(boss) {
  const f = TIER[run.floor], d = run.depth, L = G.LEVELS[levelNo()], two = run.coop, k = f ? 0 : L.more * heat() / 8, w = f && !boss ? 0.4 : 1, known = !f && L.more && (two || save.bestFloor > 1);      // known: the first boss no longer goes easy on you
  run.diff = {
    hp: (1.3 + (boss ? 0.9 : 0.6) * f + 0.2 * d + 0.45 * k) * L.hp * (two ? 1.5 + (L.coop - 1.5) * w : 1), boss: L.hp * (two ? L.boss + (f ? 0 : L.boss - 1.5) : 1),
    dmg: 1.25 + (boss ? 0.25 : 0.05) * f - (boss && !f && !known ? 0.35 : 0) + 0.1 * d + L.dmg * w, bspd: 1 + 0.06 * f + 0.03 * d + L.bspd * w * (two ? 1.4 : 1) + 0.06 * k,
    rate: 1 + 0.08 * f + 0.05 * d + (boss && !f && !known ? 0 : L.rate * w) * (two ? 1.4 : 1) + 0.18 * k + (known && boss ? 0.1 : 0),
    calm: L.calm * w + (two && !f ? 1.5 * L.more : 0) + 1.5 * k, elite: 0.05 + 0.06 * f + 0.04 * d + L.elite * w + 0.1 * k, heal: f ? 1 - (1 - L.heal) / 2 : L.heal, early: L.early + (two && L.early && !f ? 1 : 0), lead: L.lead,
  };
}
function startFloor(f) {
  run.floor = f; if (!routeOf(run).includes(f) || (f === 3 && !(run.route || []).includes(3))) run.route = [0, 1, 3, 2]; run.bossDown = false; save.bestFloor = Math.max(save.bestFloor, floorNo(run)); writeSave();
  run.map = genFloor(f, mulberry32(run.seed + f * 7919)); run.theme = THEMES[f];
  const d = run.depth; setDiff(false);
  for (const p of players) emit(p, 'floor');
  enterRoom(run.map.start, null);
  G.banner('FLOOR ' + floorNo(run), THEMES[f].name); G.music(f);
  story('event', 'floor', { floor: f }); feat('floor', { floor: f }); const ob = story('objective', { floor: f, bossDown: false, depth: d, loop: run.loop }); if (ob) { toast = { text: ob, t: 6 }; }
}
function die() {
  clearRun(); feat('death', { floor: run.floor }); story('event', 'death', { floor: run.floor, cause: run.cause }); S.screen = 'dead'; S.t = 0;
  S.deathLine = story('deathLine', { floor: run.floor, loop: run.loop, cause: run.cause }) || '';
  bank(Math.floor(run.vestige)); save.deaths++; save.kills += run.kills; writeSave();
  G.clearBullets(0, 0, Infinity); sfx('death'); G.music('menu'); G.musicIntensity(0);
}
function win() {
  clearRun(); feat('win', { depth: run.depth + 1, coop: run.coop, time: run.time }); S.screen = 'win'; S.t = 0;
  if (!(save.banked || {})['w' + run.id]) { (save.banked = save.banked || {})['w' + run.id] = 1; save.wins = Math.max(save.wins, run.depth + 1); } bank(Math.floor(run.vestige) + 40); save.kills += run.kills; writeSave();
  sfx('win'); G.music('menu');
}
G.newRun = newRun;

// ---------------------------------------------------------------- update
function updatePlay(dt) {
  if (room.items.some(it => it.gone)) room.items = room.items.filter(it => !it.gone);
  run.time += dt;
  updFade(dt); if (fadeDir === 1) return;
  if (hitstop > 0) { hitstop -= dt; held = true; Object.assign(padPrev, padWas); return; }
  for (const p of players) updPlayer(p, dt);
  for (const p of players) { if (!p.downed) recalcLight(p); }
  // keep co-op partners on one screen
  if (players.length > 1) leash();
  for (const e of enemies) if (!e.dead) updEnemy(e, dt);
  for (let i = enemies.length - 1; i >= 0; i--) if (enemies[i].dead) enemies.splice(i, 1);
  updEBullets(dt); updPBullets(dt); updShocks(dt); updTimers(dt); updPickups(dt);
  if (!room.cleared || room.type !== 'boss') for (const h of room.hazards || []) { const d = G.rooms && G.rooms.hazards && G.rooms.hazards[h.type]; if (d && d.update && !room.cleared) safe(() => d.update(h, dt, { room, run })); }
  // waves / clear
  if (!room.cleared && room.type === 'combat' && enemies.length <= (room.waveIdx < room.waves.length - 1 ? run.diff.early : 0)) {      // the next wave does not wait for the last straggler
    if (room.waveWait > 0) { room.waveWait -= dt; if (room.waveWait <= 0) spawnWave(); }
    else if (room.waveIdx < room.waves.length - 1) { room.waveIdx++; room.waveWait = 0.8; }
    else clearRoom(false);
  }
  if (room.portal) {
    room.portal.t += dt;
    if (room.portal.t > 1 && players.some(p => !p.downed && Math.hypot(p.x - room.portal.x, p.y - room.portal.y) < 34)) {
      sfx('portal'); transition(() => { if (lastFloor(run)) win(); else startFloor(routeOf(run)[floorNo(run)]); });
    }
  }
  // doors
  if (room.doorsOpen && !fadeDir) {
    for (const p of players) {
      if (p.downed) continue;
      let d = null; if (p.x > G.W - 4) d = 'e'; else if (p.x < 4) d = 'w'; else if (p.y < 4) d = 'n'; else if (p.y > G.H - 4) d = 's';
      if (d && room.doors[d]) { const [dx, dy] = DIRS[d]; const nr = run.map.rooms.get(key(room.gx + dx, room.gy + dy)); if (nr) { transition(() => enterRoom(nr, d)); break; } }
    }
  }
  if (G.feats && G.feats.update) safe(() => G.feats.update(dt)); story('update', dt); if (logCard) { logCard.t += dt; }
  updCamera(dt);
}
let logCard = null;
function recalcLight(p) { /* per-frame derived values */ p.magnet = Math.max(p.stats.magnet + (p.flow >= 2 ? 80 : 0), p.tempMagnet ? p.tempMagnet.px : 0); }
function leash() {
  const pad = 24;
  for (const p of players) { p.x = clamp(p.x, cam.x + pad - 140, cam.x + VW - pad + 140); p.y = clamp(p.y, cam.y + pad - 100, cam.y + VH - pad + 100); }
  const a = players[0], b = players[1], maxX = VW - 80, maxY = VH - 80;
  const dx = b.x - a.x, dy = b.y - a.y;
  if (room.cleared && (Math.abs(dx) > maxX || Math.abs(dy) > maxY)) {
    // Nothing left to fight: whoever is heading out leads, and the other is brought along (never the leader held back).
    const gap = [a, b].map(p => Math.min(p.x, p.y, G.W - p.x, G.H - p.y)), away = p => { const q = p === a ? b : a, d = dist(p, q) || 1; return (p.vx * (p.x - q.x) + p.vy * (p.y - q.y)) / d; };
    const lead = Math.abs(gap[0] - gap[1]) > 60 && Math.min(...gap) < T + 20 ? (gap[0] < gap[1] ? a : b) : away(a) >= away(b) ? a : b, tail = lead === a ? b : a;
    tail.x = clamp(tail.x, lead.x - maxX, lead.x + maxX); tail.y = clamp(tail.y, lead.y - maxY, lead.y + maxY); collidePlayer(tail);
    if (Math.abs(tail.x - lead.x) > maxX + 40 || Math.abs(tail.y - lead.y) > maxY + 40) {      // caught on something: hop to the leader
      const t = freeSpot(clamp(lead.x, T + 40, G.W - T - 40), clamp(lead.y, T + 40, G.H - T - 40), 14);
      G.particles(tail.x, tail.y, 14, tail.color, 200, 0.4, 3); tail.x = t.x; tail.y = t.y; tail.vault = null; tail.z = 0; G.particles(t.x, t.y, 14, tail.color, 200, 0.4, 3);
    }
    return;
  }
  if (Math.abs(dx) > maxX) { const o = (Math.abs(dx) - maxX) / 2 * Math.sign(dx); a.x += o; b.x -= o; }
  if (Math.abs(dy) > maxY) { const o = (Math.abs(dy) - maxY) / 2 * Math.sign(dy); a.y += o; b.y -= o; }
  for (const p of players) collidePlayer(p);
}
const TOPPAD = 128;                                // the view may slide above the top wall, so nobody ends up under the status panels
function camTarget() {
  const live = players.filter(p => !p.downed); const L = live.length ? live : players;
  let x = 0, y = 0; for (const p of L) { x += p.x; y += p.y; } x /= L.length; y /= L.length;
  if (players.length === 1 && players[0].aimSrc === 'mouse') { x += (mouse.x - VW / 2) * 0.18; y += (mouse.y - VH / 2) * 0.18; }
  if (run && run.boss && !run.boss.dead) {           // frame the boss with the players, never losing a player
    const b = run.boss, bx = clamp((b.x - x) * 0.45, -300, 300), by = clamp((b.y - y) * 0.5, -210, 210); x += bx; y += by;
    const xs = L.map(p => p.x), ys = L.map(p => p.y);
    x = clamp(x, Math.max(...xs) - VW / 2 + 90, Math.min(...xs) + VW / 2 - 90); y = clamp(y, Math.max(...ys) - VH / 2 + 80, Math.min(...ys) + VH / 2 - 80);
  }
  return { x: G.W <= VW ? (G.W - VW) / 2 : clamp(x - VW / 2, 0, G.W - VW), y: clamp(y - VH / 2 - 20, -TOPPAD, Math.max(-TOPPAD, G.H - VH + 24)) };
}
function snapCamera() { const t = camTarget(); cam.x = t.x; cam.y = t.y; }
function updCamera(dt) { const t = camTarget(), k = Math.min(1, dt * 7); cam.x = lerp(cam.x, t.x, k); cam.y = lerp(cam.y, t.y, k); }
let ebusy = null;
function updEBullets(dt) {
  // Work from a snapshot: anything a hit triggers (blasts, revives, floor resets) may add or clear bullets meanwhile.
  const list = ebusy = ebul.splice(0);
  for (let i = 0; i < list.length; i++) {
    const b = list[i]; if (b.gone) continue; let alive = true;
    if (b.delay > 0) b.delay -= dt;
    else {
      b.t += dt;
      if (b.av) b.a += b.av * dt;
      if (b.acc) b.s = Math.max(30, b.s + b.acc * dt);
      if (b.home && b.homeT > 0) { b.homeT -= dt; const tg = G.target(b); const d = angDiff(b.a, angTo(b, tg)); b.a += clamp(d, -b.home * dt, b.home * dt); }
      b.x += Math.cos(b.a) * b.s * dt; b.y += Math.sin(b.a) * b.s * dt; b.life -= dt;
      if (b.life <= 0 || b.x < T - b.r || b.x > G.W - T + b.r || b.y < T - b.r || b.y > G.H - T + b.r) alive = false;
      else for (const o of room.obstacles) if (ptInRect(b.x, b.y, o)) { alive = false; if (parts.length < 1500) parts.push({ x: b.x, y: b.y, vx: 0, vy: 0, life: 0.2, max: 0.2, c: b.c, s: b.r * 0.8 }); break; }
    }
    if (alive) for (const p of players) { if (p.downed) continue; const rr = b.r * 0.72 + 4; if ((b.x - p.x) ** 2 + (b.y - p.y) ** 2 < rr * rr) { if (hurtPlayer(p, b.dmg)) { alive = false; break; } } }
    if (alive && !b.gone) ebul.push(b);
  }
  ebusy = null;
}
function bulletDie(b) { if (b.onEnd) safe(() => b.onEnd(b)); if (b.explode) { G.altHit = !!b.alt; G.explode(b.x, b.y, b.explode, b.dmg, b.owner, b.color); G.altHit = false; } else G.particles(b.x, b.y, 3, b.color, 90, 0.18, 2); }
// The gun reaches past a monster that is right on top of you, so a shot's first step also counts the stretch from the robot to the muzzle.
function pointBlank(b, e, rr) {
  const p = b.owner; if (!p || b.item) return false; const dx = b.x - p.x, dy = b.y - p.y, L = dx * dx + dy * dy; if (!L || L > 8100) return false;
  const u = clamp(((e.x - p.x) * dx + (e.y - p.y) * dy) / L, 0, 1); return Math.hypot(p.x + dx * u - e.x, p.y + dy * u - e.y) < rr && losClear(p.x, p.y, e.x, e.y);
}
function updPBullets(dt) {
  const list = pbul.splice(0);
  for (let i = 0; i < list.length; i++) {
    const b = list[i]; let alive = true; b.t += dt;
    if (b.tick) safe(() => b.tick(b, dt));
    if (b.home) { const e = G.nearestEnemy(b.x, b.y, 340); if (e) { const sp = Math.hypot(b.vx, b.vy), a = Math.atan2(b.vy, b.vx), na = a + clamp(angDiff(a, angTo(b, e)), -b.home * dt, b.home * dt); b.vx = Math.cos(na) * sp; b.vy = Math.sin(na) * sp; } }
    const px = b.x, py = b.y; b.x += b.vx * dt; b.y += b.vy * dt; b.life -= dt;
    if (b.life <= 0) { bulletDie(b); alive = false; }
    else {
      let hitWall = false, flipX = false, flipY = false;
      if (b.x < T || b.x > G.W - T) { hitWall = true; flipX = true; }
      if (b.y < T || b.y > G.H - T) { hitWall = true; flipY = true; }
      if (!hitWall) for (const o of room.obstacles) if (ptInRect(b.x, b.y, o)) { hitWall = true; if (px < o.x || px > o.x + o.w) flipX = true; else flipY = true; break; }
      if (hitWall && !(b.t <= dt && enemies.some(e => !e.dead && !(e.spawnT > 0) && pointBlank(b, e, e.r + b.size)))) {   // a monster squeezed between you and a block is hit before the block
        if (b.bounce > 0) { b.bounce--; if (flipX) b.vx = -b.vx; if (flipY) b.vy = -b.vy; b.x = px; b.y = py; }
        else { bulletDie(b); alive = false; }
      }
    }
    if (alive) for (const e of enemies) {
      if (e.dead || e.spawnT > 0) continue;
      if (b.hit && b.hit.has(e)) continue;
      const rr = e.r + b.size; if ((b.x - e.x) ** 2 + (b.y - e.y) ** 2 > rr * rr && !(b.t <= dt && pointBlank(b, e, rr))) continue;
      if (b.explode) { if (b.onHit) safe(() => b.onHit(b, e)); bulletDie(b); alive = false; break; }
      G.altHit = !!b.alt; G.damageEnemy(e, b.dmg, b.owner); G.altHit = false; if (b.onHit) safe(() => b.onHit(b, e));
      G.particles(b.x, b.y, 2, e.color, 120, 0.2, 2); sfx('hit');
      if (b.pierce > 0) { b.pierce--; (b.hit || (b.hit = new Set())).add(e); }
      else { alive = false; break; }
    }
    if (alive) pbul.push(b);
  }
}
function updShocks(dt) {
  for (let i = shocks.length - 1; i >= 0; i--) { const s = shocks[i]; s.t += dt; s.r = lerp(s.r, s.max, Math.min(1, dt * 14)); if (s.t >= s.dur) shocks.splice(i, 1); }
  for (let i = slashes.length - 1; i >= 0; i--) { const s = slashes[i]; s.t += dt; if (s.p) { s.x = s.p.x; s.y = s.p.y; } if (s.t > 0.18) slashes.splice(i, 1); }
}
function updPickups(dt) {
  const pk = room.pickups;
  for (let i = pk.length - 1; i >= 0; i--) {
    const k = pk[i]; k.vx *= 0.9; k.vy *= 0.9;
    let best = null, bd = Infinity;
    for (const p of players) { if (p.downed || claimed(k, p)) continue; const d = Math.hypot(p.x - k.x, p.y - k.y); if (d < bd) { bd = d; best = p; } }
    if (best) {
      const mag = k.k === 'heal' ? 46 : (best.magnet || 90);
      if (bd < mag || room.cleared && k.k !== 'heal' && !k.stash && bd < 2000) { const a = angTo(k, best), sp = (k.k === 'heal' ? 300 : 520) * (room.cleared ? 1.6 : 1); k.vx = lerp(k.vx, Math.cos(a) * sp, 0.25); k.vy = lerp(k.vy, Math.sin(a) * sp, 0.25); }
      if (bd < best.r + 9) { collect(best, k); if (k.k === 'heal') { claim(best, k); if (!k.gone) continue; } pk.splice(i, 1); continue; }
    }
    k.x += k.vx * dt; k.y += k.vy * dt; k.x = clamp(k.x, T + 6, G.W - T - 6); k.y = clamp(k.y, T + 6, G.H - T - 6);
  }
}
function collect(p, k) {
  if (k.k === 'echo') { for (const q of players) if (q === p || !(q.magnet <= 25)) G.addEchoes(q, k.v); sfx('pickup'); }      // it pays both wallets in full, so nobody has to race for it
  else if (k.k === 'vestige') { run.vestige += k.v; sfx('item'); G.text(p.x, p.y - 22, '+' + k.v + ' VESTIGE', '#e8c6ff'); }
  else if (k.k === 'heal') {
    if (p.hp >= p.maxHp - 0.5) { p.growth += 0.34; G.text(p.x, p.y - 22, 'INTEGRITY +', '#ffb3c8'); if (p.growth >= 1) { p.growth -= 1; p.bonusHp += 10; recalc(p); p.hp += 10; G.text(p.x, p.y - 36, '+10 MAX INTEGRITY', '#ff8fb0'); } }
    else G.heal(p, 30);
    sfx('heal');
  }
}

// ---------------------------------------------------------------- menus
// 'Press again to do it' belongs to one menu line: moving off it takes the question back
function stillSure(id, i) { if (S.sure === id && S.menuSel !== i) S.sure = ''; return S.sure === id; }
function lookItems(who) {
  const look = lookOf(who), items = [], black = isSteel(who), partner = S.coop ? lookOf(1 - who).color : -1;
  for (const [k, label] of LOOK_ROWS) {
    let o = lookOpts(k); if (!o.length) continue; if (k === 'color' && black) o = [...o, G.art.LOOKS.black];
    const i = k === 'character' ? charOf(look) : look[k], v = o[i], open = o.filter((_, j) => !lookLocked(k, j)).length;
    items.push({ kind: 'option', id: 'look', key: k, label, value: v ? v.name || v : 'Custom', sub: v && v.tag || '', index: i, count: o.filter((_, j) => !lookSecret(k, j) || suitOn(who)).length, open: open + (suitOn(who) && lookSecret(k, suitIndex()) ? 1 : 0), swatch: v && v.hex || null, swatches: k === 'color' ? o.map(c => c.hex) : null, taken: k === 'color' && colorTaken(who, partner) ? partner : -1, enabled: true });
  }
  return items;
}
function buildMenu() {
  if (S.screen === 'title') {
    const items = [{ label: 'Play', id: 'go', enabled: true }, { label: 'Couch play: ' + (S.coop ? 'on' : 'off'), id: 'players', on: !!S.coop, enabled: true }, { label: 'Robot locker', id: 'locker', enabled: true }, { label: 'Options', id: 'options', enabled: true }];
    if (window.loopbornDesktop && window.loopbornDesktop.quit) items.push({ label: 'Quit game', id: 'quit', enabled: true });
    return { items };
  }
  if (S.screen === 'locker') {
    const items = lookItems(S.lockP || 0);
    items.push({ kind: 'random', id: 'lookRandom', label: 'Randomize', enabled: true }, { kind: 'back', id: 'lockBack', label: 'Done', enabled: true });
    return { items, tabs: S.coop ? S.lockTabs || (S.lockTabs = [{}, {}]) : null };         // L1 / R1 (Q / E) or a click on a tab changes whose robot is on the bench
  }
  if (S.screen === 'terminal') {
    const who = S.coop ? S.upP || 0 : 0, mine = prof(who);
    const items = UPGRADES.map(u => { const l = mine.up[u.id] || 0, maxed = l >= u.max, cost = maxed ? 0 : u.cost(l); return { kind: 'upgrade', id: u.id, label: u.name, sub: u.desc, level: l, max: u.max, cost, enabled: !maxed && mine.vestige >= cost }; });
    if (S.coop) items.unshift({ kind: 'who', id: 'upWho', label: 'Upgrades for P' + (who + 1), enabled: true });
    if (S.saved === undefined) S.saved = peekRun();
    if (S.saved) items.unshift({ kind: 'continue', id: 'continue', label: 'CONTINUE LOOP ' + S.saved.run.loop, sub: `Floor ${floorNo(S.saved.run)} · ${S.saved.players.length === 2 ? '2 players' : '1 player'} · ${S.saved.run.kills} kills`, enabled: true });
    items.push({ kind: 'players', id: 'players', label: S.coop ? '2 PLAYERS' : '1 PLAYER', enabled: true });
    items.push({ kind: 'begin', id: 'begin', sub: S.sure === 'begin' ? 'Press again to start over' : '', label: S.saved && stillSure('begin', items.length) ? `DROP LOOP ${S.saved.run.loop}?` : 'BEGIN LOOP ' + (save.loops + 1), enabled: true });
    items.push({ kind: 'locker', id: 'locker', label: 'Robot locker', enabled: true });
    if (G.feats && G.feats.screen) items.push({ kind: 'feats', id: 'feats', label: 'Achievements', enabled: true });
    items.push({ kind: 'options', id: 'options', label: 'Options', enabled: true });
    items.push({ kind: 'load', id: 'load', label: 'Load game', enabled: store.has(slotKey()) });
    if (G.story && G.story.codex) items.push({ kind: 'codex', id: 'codex', label: 'Archive', enabled: true });
    items.push({ kind: 'back', id: 'back', label: 'Title', enabled: true });
    return { items };
  }
  if (S.screen === 'pause') { const sure = stillSure('abandon', 5); return { items: [{ label: 'Resume', id: 'resume', enabled: true }, { label: 'Save game', id: 'save', enabled: true }, { label: 'Robot locker', id: 'locker', enabled: true }, { label: 'Options', id: 'options', enabled: true }, { label: 'Quit to menu', id: 'savequit', enabled: true }, { label: sure ? 'Sure?' : 'Abandon loop', id: 'abandon', confirm: sure, enabled: true }] }; }
  if (S.screen === 'saves') {
    const any = S.slots.some(Boolean); if (S.confirm && S.menuSel !== S.confirm - 1) S.confirm = 0;
    return { items: [...FILES.map((n, i) => { const d = S.slots[i], sure = S.confirm === n;
      return { kind: 'slot', id: 'file', n, label: sure ? `Delete game ${n} and all its unlocks? Press again` : d ? `Game ${n} · Loop ${Math.max(1, d.loops)}` : `Game ${n} · New game`, sub: d ? `${d.unlocks} achievements · ${whenLine(d.when)}` : '', empty: !d, confirm: sure, enabled: !S.fileDel || !!d }; }),
      { kind: 'delete', id: 'fileDel', label: S.fileDel ? 'Keep them all' : 'Delete a game', enabled: any }, { kind: 'back', id: 'savesBack', label: 'Back', enabled: true }] };
  }
  if (S.screen === 'options') return { items: [...optionRows(), { kind: 'back', id: 'optBack', label: 'Back', enabled: true }] };
  return { items: [] };
}
// ---- options. bar: 0..1 draws a slider; steps change by 10%
const LIGHTS = [['auto', 'Auto'], ['high', 'High'], ['low', 'Low'], ['off', 'Off']], SHAKES = [[1, 'Full'], [0.5, 'Half'], [0, 'Off']];
const isFull = () => !!document.fullscreenElement || (innerHeight >= screen.height - 1 && innerWidth >= screen.width - 1);
function optionRows() {
  const pct = v => Math.round(v * 100) + '%', vol = (key, label, get) => ({ kind: 'setting', id: 'setting', key, label, bar: get, value: get <= 0.001 ? 'Off' : pct(get), enabled: true });
  const pick = (key, label, list, v, sub) => ({ kind: 'setting', id: 'setting', key, label, value: (list.find(x => x[0] === v) || list[0])[1], sub, enabled: true }), rows = [];
  if (G.getVolume) rows.push(vol('volume', 'Master volume', G.isMuted && G.isMuted() ? 0 : G.getVolume()));
  if (G.getMusicVolume) rows.push(vol('music', 'Music', G.getMusicVolume()), vol('sfx', 'Sound effects', G.getSfxVolume()));
  if (G.light) rows.push(pick('light', 'Lighting', LIGHTS, opts.light, 'Lower it if the game runs slowly'));
  rows.push(pick('level', 'Difficulty', Object.entries(G.LEVELS).map(([id, l]) => [id, l.name]), levelNo(), S.optFrom === 'pause' ? 'Counts from the next room' : ''));
  rows.push(pick('shake', 'Screen shake', SHAKES, opts.shake));
  if (window.loopbornDesktop && window.loopbornDesktop.toggleFullscreen || document.fullscreenEnabled) rows.push({ kind: 'setting', id: 'setting', key: 'full', label: 'Fullscreen', value: isFull() ? 'On' : 'Off', enabled: true });
  return rows;
}
function setBar(key, v) {
  v = clamp(Math.round(v * 20) / 20, 0, 1);
  if (key === 'volume') { if (G.isMuted && G.isMuted()) G.toggleMute(); G.setVolume(v); } else if (key === 'music') G.setMusicVolume(v); else if (key === 'sfx') G.setSfxVolume(v);
}
function stepSetting(it, d, press) {
  const cyc = (list, v) => list[(Math.max(0, list.findIndex(x => x[0] === v)) + d + list.length) % list.length][0];
  if (it.bar != null) setBar(it.key, press && it.bar >= 0.999 ? 0 : it.bar + d * 0.1);
  else if (it.key === 'light') { opts.light = cyc(LIGHTS, opts.light); applyOpts(); writeMeta(); }
  else if (it.key === 'level') { opts.level = cyc(Object.keys(G.LEVELS).map(id => [id]), levelNo()); writeMeta(); }
  else if (it.key === 'shake') { opts.shake = cyc(SHAKES, opts.shake); writeMeta(); G.shake(8); }
  else if (it.key === 'full') { if (window.loopbornDesktop && window.loopbornDesktop.toggleFullscreen) window.loopbornDesktop.toggleFullscreen(); else { const q = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen(); if (q && q.catch) q.catch(() => {}); } }
}
const stepItem = (it, d, press) => it.kind === 'setting' ? stepSetting(it, d, press) : stepLook(it, d);
function toTerminal() { S.screen = 'terminal'; S.saved = peekRun(); S.menu = null; const m = buildMenu().items, i = m.findIndex(x => x.id === (S.saved ? 'continue' : 'begin')); S.menuSel = Math.max(0, i); }
const lookColors = () => [0, 1].map(i => { const p = { id: i }; applyLook(p); return p.color; });
function nextLocked(who) {
  const m = who == null ? S : S.bench.bays[who]; let it = who == null ? S.menu && S.menu.items && S.menu.items[S.menuSel] : m.items[m.sel]; if (!it || it.kind !== 'option' || it.key === 'color') it = { key: m.lockKey || 'character' }; m.lockKey = it.key;      // the line stays, so nothing below it jumps
  const o = lookOpts(it.key), j = o.findIndex((_, i) => lookLocked(it.key, i) && !lookSecret(it.key, i)); if (j < 0) return null;
  return { name: o[j].name, hint: (G.feats && G.feats.hint && safe(() => G.feats.hint('character', String(j)))) || '' };
}
function setColor(who, c) { if (suitOn(who)) S.suit[who].c = c; else save.looks[who].color = c; writeSave(); }
function stepLook(it, d, who = S.lockP || 0) {
  const k = it.key, n = lookOpts(k).length + (k === 'color' && isSteel(who) ? 1 : 0), L = save.looks[who], now = lookOf(who); if (!n) return;
  let i = k === 'character' ? charOf(now) : now[k]; if (i < 0) i = d > 0 ? -1 : 0;
  for (let g = 0; g < n; g++) { i = (i + d + n) % n; if (!lookLocked(k, i) && !(k === 'color' && colorTaken(who, i))) break; }
  if (k === 'color') return setColor(who, i);
  dropSuit(who);
  if (k === 'character') { L.head = L.body = i; const c = lookOpts('character')[i].color; if (Number.isInteger(c) && c < lookOpts('color').length) { if (!colorTaken(who, c)) L.color = c; else if (i === suitIndex()) L.color = NBLACK(); } } else L[k] = i;
  fixLooks(who); writeSave();
}
function randomLook(who) { dropSuit(who); for (const k of ['head', 'body', 'color']) { const o = lookOpts(k).map((_, i) => i).filter(i => !lookLocked(k, i) && !(k === 'color' && colorTaken(who, i))); if (o.length) save.looks[who][k] = choice(o); } writeSave(); }
// ---- the bench (couch play): each player steps up with a button on their own controller, and both change their robots at the same time.
// bay = { dev: controller number, 'kbm' (mouse and keyboard), 'kb2' (arrow keys) or null, sel, ready, joinT, readyT, items }. Opened by Play, or as the robot locker.
const benchOK = () => !!(G.ui && G.ui.couch);
function openBench(mode, next) {
  const S0 = S.screen, bay = dev => ({ dev, sel: 0, ready: false, joinT: 0, readyT: 0, lost: false, items: [] }), known = mode === 'locker' && (seated || S0 === 'pause');
  S.suit = S.suit || [null, null]; S.suitBy = S.suitBy || [null, null];
  if (!known) { for (const i of [0, 1]) { if (S.suit[i]) wore[S.suitBy[i] != null ? S.suitBy[i] : 's' + i] = S.suit[i]; S.suit[i] = null; } seated = false; }
  S.bench = { mode, next, go: 0, bays: [0, 1].map(i => { if (!known) return bay(null); const d = devicesFor(i, 2); return Object.assign(bay(d.pad != null && pads[d.pad] ? pads[d.pad].i : d.kbm ? 'kbm' : 'kb2'), { joinT: 9 }); }) };
  S.lockFrom = S0; fixLooks(); S.screen = 'bench'; S.menu = null; benchItems();
}
function benchItems() {
  S.bench.bays.forEach((b, i) => {
    const old = b.items; b.items = [...lookItems(i), { kind: 'random', label: 'Randomize' }, { kind: 'ready', label: S.bench.mode === 'locker' ? 'Done' : 'Ready' }];
    b.items.forEach((it, k) => { const o = old[k]; if (o) for (const q of ['rect', 'rectL', 'rectR', 'swatchRects']) it[q] = o[q]; });
  });
}
function benchDev(dev) {                                                                          // what one player is pressing on their own device; null when a controller is off
  const other = S.bench.bays.some(b => b.dev === (dev === 'kbm' ? 'kb2' : 'kbm')), k = (t, ...c) => c.some(q => t[q]);
  if (dev === 'kbm' || dev === 'kb2') {
    const two = dev === 'kbm' && !other, set = dev === 'kbm' ? [['KeyW'], ['KeyS'], ['KeyA'], ['KeyD'], ['Space'], ['Escape'], ['KeyQ', 'KeyE']] : [[], [], [], [], [], ['Backspace'], ['KeyK']];
    if (two || dev === 'kb2') ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter'].forEach((c, i) => { set[i].push(c); if (i === 4) set[i].push('NumpadEnter'); });
    const e = set.map(c => !!k(pressed, ...c)), h = set.map(c => !!k(keys, ...c)), btn = Array(18).fill(false); btn[0] = h[4]; btn[1] = h[5]; btn[4] = h[6]; btn[12] = h[0]; btn[13] = h[1]; btn[14] = h[2]; btn[15] = h[3];
    return { up: e[0], down: e[1], left: e[2], right: e[3], ok: e[4], back: e[5], swap: e[6], live: { lx: h[3] - h[2], ly: h[1] - h[0], rx: 0, ry: 0, btn, any: h.some(Boolean) }, aim: null };
  }
  const P = pads.find(g => g.i === dev); if (!P) return null;
  const btn = Array.from({ length: 18 }, (_, i) => P.btn(i));
  return { up: P.up, down: P.down, left: P.left, right: P.right, ok: P.edge(0), back: P.edge(1), swap: P.edge(4) || P.edge(5), start: P.edge(9), live: { lx: P.lx, ly: P.ly, rx: P.rx, ry: P.ry, btn, any: btn.some(Boolean) || Math.hypot(P.lx, P.ly) > 0.3 || Math.hypot(P.rx, P.ry) > 0.3 }, aim: Math.hypot(P.rx, P.ry) > 0.35 ? Math.atan2(P.ry, P.rx) : null };
}
function buzz(dev) { if (typeof dev === 'number') safe(() => { const g = [...navigator.getGamepads()].find(q => q && q.index === dev), v = g && g.vibrationActuator, r = v && v.playEffect && v.playEffect('dual-rumble', { duration: 170, strongMagnitude: 0.6, weakMagnitude: 0.4 }); if (r && r.catch) r.catch(() => {}); }); }
function sitDown(i, dev) {
  const b = S.bench.bays[i]; b.dev = dev; b.lost = false; b.ready = false; b.joinT = 0; b.sel = 0;
  if (!S.suit[i]) { S.suit[i] = wore[dev] || wore['s' + i] || (wantsSuit(dev) ? { c: null } : null); delete wore['s' + i]; } S.suitBy[i] = dev; fixLooks(i); sfx('menu_ok'); buzz(dev);
}
function standUp(i) { const b = S.bench.bays[i]; if (S.suit[i]) wore[b.dev] = S.suit[i]; else delete wore[b.dev]; S.suit[i] = null; b.dev = null; b.ready = false; b.joinT = 0; b.lost = false; sfx('menu_move'); }
function closeBench(done) {
  const B = S.bench, d = B.bays.map(b => b.dev), kb = d.includes('kbm');
  if (done || B.mode === 'locker' && d.every(q => q != null)) {
    if (!kb) d.forEach((q, i) => { if (q === 'kb2') d[i] = 'kbm'; });
    seat = d.map(q => typeof q === 'number' ? q : null); kbWho = d[1] === 'kbm' ? 1 : 0; padGone = [false, false]; seated = true;
  }
  S.bench = null; if (B.mode === 'locker') menuAction({ id: 'lockBack' }); else if (done) B.next(); else if (S.lockFrom === 'saves') { S.screen = 'title'; openFiles(); } else if (S.lockFrom === 'terminal') toTerminal(); else { S.screen = 'title'; S.menuSel = 0; S.menu = null; }
}
function updateBench(dt) {
  const B = S.bench; if (!B) { S.screen = 'title'; return; }
  const bays = B.bays, taken = d => bays.some(b => b.dev === d), empty = () => { const i = bays.findIndex(b => b.dev == null); return i >= 0 ? i : bays.findIndex(b => b.lost); }, now = new Set();
  const mx = mouse.x - G.VX, inR = q => q && mx >= q.x && mx <= q.x + q.w && mouse.y >= q.y && mouse.y <= q.y + q.h, join = (dev, i = empty()) => { if (i >= 0 && !taken(dev)) { sitDown(i, dev); now.add(i); } };
  bays.forEach(b => { if (b.dev != null) { b.joinT += dt; b.readyT = b.ready ? b.readyT + dt : 0; } });
  let leave = false;
  for (const P of pads) if (!taken(P.i)) { if ([0, 2, 3, 9].some(e => P.edge(e))) join(P.i); else if (P.edge(1) && bays.every(b => b.dev == null)) leave = true; }
  if (!taken('kbm')) {
    if (pressed.Space || (pressed.Enter || pressed.NumpadEnter) && !taken('kb2')) join('kbm'); else if (mouse.clicked) { const i = bays.findIndex(b => (b.dev == null || b.lost) && inR(b.rect)); if (i >= 0) join('kbm', i); }
    if (pressed.Escape && bays.every(b => b.dev == null)) leave = true;
  } else if (!taken('kb2') && pressed.KeyL) join('kb2');
  if (leave) { sfx('menu_move'); closeBench(false); return; }
  for (const i of [0, 1]) {
    const b = bays[i]; if (b.dev == null || now.has(i)) { b.live = null; continue; }
    const q = benchDev(b.dev); if (!q) { if (!b.lost) { b.lost = true; b.ready = false; sfx('deny'); } b.live = null; b.aim = null; continue; }
    b.lost = false; b.live = q.live; b.aim = q.aim; const it = b.items[b.sel];
    if (B.mode === 'locker' && (q.start || b.ready && (q.back && b.dev === 'kbm' || q.ok))) { closeBench(false); return; }        // in a hurry: nobody has to wait for the other
    if (b.ready) { if (q.back) { b.ready = false; sfx('menu_move'); } continue; }
    const act = (t, d) => { if (t.kind === 'option') { stepLook(t, d, i); sfx('menu_move'); } else if (t.kind === 'random') { randomLook(i); sfx('menu_ok'); } else { b.ready = true; if (B.mode === 'start' && wantsSuit(b.dev) && !S.suit[i]) S.suit[i] = { c: null }; sfx('menu_ok'); buzz(b.dev); } };
    const o = bays[1 - i];
    if (q.swap && !o.ready) {
      const d = b.dev, e = o.dev, [u, v] = [S.suit[i], S.suit[1 - i]], [ju, jv] = [b.joinT, o.joinT]; o.dev = d; b.dev = e; S.suit[1 - i] = u; S.suit[i] = v; S.suitBy = [bays[0].dev, bays[1].dev]; o.sel = b.sel; o.joinT = e == null ? 0 : ju; b.joinT = e == null ? 0 : jv; o.lost = false; fixLooks(); sfx('menu_move'); buzz(d); break;
    }
    if (q.back) { if (B.mode === 'locker' && S.lockFrom === 'pause') { b.sel = b.items.length - 1; act(b.items[b.sel], 1); } else standUp(i); continue; }
    if (q.up || q.down) { b.sel = (b.sel + (q.up ? b.items.length - 1 : 1)) % b.items.length; sfx('menu_move'); }
    else if ((q.left || q.right) && it.kind === 'option') act(it, q.right ? 1 : -1);
    else if (q.ok) act(it, 1);
    if (b.dev === 'kbm' && (mouse.moved || mouse.clicked)) {
      const k = b.items.findIndex(t => inR(t.rect) || inR(t.rectL) || inR(t.rectR) || t.swatchRects && t.swatchRects.some(inR)), t = b.items[k];
      if (t) { b.sel = k; if (mouse.clicked) { const c = t.swatchRects ? t.swatchRects.findIndex(inR) : -1; if (c >= 0) { if (!colorTaken(i, c)) { setColor(i, c); sfx('menu_ok'); } } else act(t, inR(t.rectL) ? -1 : 1); } }
    }
  }
  benchItems();
  B.go = bays.every(b => b.dev != null && b.ready && !b.lost) ? B.go + dt / 0.7 : 0; if (B.go >= 1) closeBench(true);
}
function benchView() {
  const B = S.bench, col = lookColors(), free = pads.find(g => !B.bays.some(b => b.dev === g.i)) || pads[0], kbm = B.bays.some(b => b.dev === 'kbm'), any = pads.length > 0;
  return { mode: B.mode, go: Math.min(1, B.go), kbFree: !kbm || !B.bays.some(b => b.dev === 'kb2'), bays: B.bays.map((b, i) => {
    const P = typeof b.dev === 'number' && pads.find(g => g.i === b.dev), x = P ? P.xbox : !!(free && free.xbox);
    b.joined = b.dev != null; b.xbox = x; b.look = lookOf(i); b.color = col[i]; b.hint = b.joined ? nextLocked(i) : null; b.kind = typeof b.dev === 'number' ? 'pad' : b.dev;
    b.keys = b.dev === 'kbm' ? { ok: 'Space', back: 'Esc', swap: 'Q' } : b.dev === 'kb2' ? { ok: 'Enter', back: 'Backspace', swap: 'K' } : x ? { ok: 'A', back: 'B', swap: 'LB' } : { ok: 'Cross', back: 'Circle', swap: 'L1' };
    b.keys.join = any ? free && free.xbox ? 'A' : 'Cross' : kbm ? 'L' : 'Space'; b.keys.joinKb = kbm ? 'L' : 'Space'; return b;
  }) };
}
const startGame = () => { if (S.coop && benchOK()) openBench('start', enterGame); else enterGame(); };
const withSeats = (two, fn) => { if (two && !seated && benchOK()) { S.coop = true; checkSuit(); openBench('start', fn); } else fn(); };
function openScene(scene, next) { S.screen = 'scene'; S.scene = scene; S.sceneNext = next; safe(() => scene.start && scene.start()); }
function menuAction(it) {
  if (!it) return;
  if (it.enabled === false) { sfx('deny'); return; }
  sfx('menu_ok');
  switch (it.id) {
    case 'go': checkSuit(); S.fileDel = false; openFiles(); if (!S.slots.some(Boolean)) { useFile(file); startGame(); } break;          // the very first time there is nothing to choose
    case 'continue': withSeats(S.saved && S.saved.run.coop, () => { S.saved = undefined; resumeRun(); }); break;
    case 'save': if (saveRun(slotKey())) { writeSave(); G.toast('Game saved'); sfx('item'); } else G.toast('Could not save'); break;
    case 'load': { const d = peekRun(slotKey()); withSeats(d && d.run.coop, () => { S.saved = undefined; if (!resumeRun(slotKey())) toTerminal(); }); break; }
    case 'savesBack': S.screen = S.savesFrom; S.menuSel = 0; S.menu = null; if (S.screen === 'terminal') toTerminal(); break;
    case 'file':
      if (!S.fileDel) { checkSuit(); useFile(it.n); startGame(); break; }
      if (S.confirm !== it.n) { S.confirm = it.n; S.menu = null; break; }
      deleteFile(it.n); readFiles(); S.fileDel = false; G.toast('Game ' + it.n + ' deleted'); break;
    case 'fileDel': S.fileDel = !S.fileDel; S.confirm = 0; S.menu = null; if (S.fileDel) S.menuSel = Math.max(0, S.slots.findIndex(Boolean)); break;
    case 'savequit': saveRun(); writeSave(); G.music('menu'); G.musicIntensity(0); toTerminal(); break;
    case 'locker': if (S.coop && benchOK()) { openBench('locker'); break; } S.lockFrom = S.screen; S.lockP = 0; fixLooks(); S.screen = 'locker'; S.menuSel = 0; S.menu = null; break;
    case 'lookRandom': randomLook(S.lockP || 0); break;
    case 'look': stepLook(it, 1); break;
    case 'lockBack': writeSave(); S.screen = S.lockFrom || 'title'; S.menu = null; if (S.screen === 'terminal') toTerminal();
      if (S.screen === 'pause') for (const p of players) applyLook(p);   // robots can be changed in the middle of a run
      S.menuSel = Math.max(0, buildMenu().items.findIndex(x => x.id === 'locker')); break;
    case 'feats': S.screen = 'feats'; safe(() => G.feats.screen.open()); break;
    case 'codex': S.screen = 'codex'; safe(() => G.story.codex.open()); break;
    case 'quit': writeSave(); window.loopbornDesktop.quit(); break;
    case 'options': S.optFrom = S.screen; S.screen = 'options'; S.menuSel = 0; S.menu = null; break;
    case 'setting': stepSetting(it, 1, true); break;
    case 'optBack': S.screen = S.optFrom || 'title'; S.menu = null; if (S.screen === 'terminal') toTerminal(); S.menuSel = Math.max(0, buildMenu().items.findIndex(x => x.id === 'options')); break;
    case 'upWho': S.upP = S.upP ? 0 : 1; break;
    case 'players': S.coop = !S.coop; save.players = S.coop ? 2 : 1; S.upP = 0; fixLooks(); writeSave(); S.menu = null; S.menuSel = Math.max(0, buildMenu().items.findIndex(x => x.id === 'players')); break;
    case 'begin':
      if (S.saved && S.sure !== 'begin') { S.sure = 'begin'; break; }                       // a loop is waiting under Continue: ask, then pay out what it had earned
      S.sure = ''; if (S.saved) { const now = run; run = S.saved.run; bank(Math.floor(run.vestige) || 0); run = now; }
      withSeats(S.coop, () => { checkSuit(); newRun(); }); break;
    case 'back': S.screen = 'title'; S.menuSel = 0; break;
    case 'resume': S.screen = 'play'; break;
    case 'abandon': if (S.sure !== 'abandon') { S.sure = 'abandon'; break; } S.sure = ''; run.cause = 'Abandoned'; die(); break;
    default: {
      const u = UPGRADES.find(x => x.id === it.id);
      const me = prof(S.coop ? S.upP || 0 : 0);
      if (u) { const l = me.up[u.id] || 0; if (l < u.max && me.vestige >= u.cost(l)) { me.vestige -= u.cost(l); me.up[u.id] = l + 1; writeSave(); sfx('buy'); } else sfx('deny'); }
    }
  }
}
// ---------------------------------------------------------------- the big map
// Touchpad (View on an Xbox pad, M on the keyboard) opens it and the game waits. Left stick moves over the map, right stick turns it.
// From a quiet room you can jump to any cleared room; in co-op both players go together.
const mapButton = () => pressed.KeyM || pads.some(p => p.edge(17) || (p.xbox && p.edge(8)));
const roomAt = q => q ? run.map.rooms.get(key(q.gx, q.gy)) : null;
function openMap() { G.mapSeen = true; S.map = { view: { yaw: S.mapYaw || 0, tilt: S.mapTilt || 1.05, zoom: S.mapZoom || 1, x: room.gx, y: room.gy }, sel: { gx: room.gx, gy: room.gy } }; S.screen = 'map'; wheel = 0; sfx('menu_move'); }
function closeMap() { const v = S.map.view; S.mapYaw = v.yaw; S.mapTilt = v.tilt; S.mapZoom = v.zoom; S.map = null; S.screen = 'play'; }
function mapBlock(r) {                                  // why you can't go there, in a few words; '' when you can
  if (!r || r === room) return 'Pick another room';
  if (!room.cleared || !room.doorsOpen || enemies.some(e => !e.dead)) return 'Not during a fight';
  if (!r.visited || !r.cleared) return 'Only to cleared rooms';
  if (players.some(p => p.downed)) return 'Fix your partner first';
  return fadeDir ? 'Already on the way' : '';
}
function leftIn(r) {
  const it = r.visited ? r.items.filter(i => !i.gone && !i.price && i.kind !== 'log') : [], n = k => it.some(i => i.kind === k);
  return { items: it.filter(i => i.kind === 'relic' || i.kind === 'graft' || i.kind === 'recon').length, gadget: n('consumable'), weapon: n('weapon'), health: n('heal') || (r.visited && (r.pickups || []).some(k => k.k === 'heal')) };
}
function mapView() {
  const r = roomAt(S.map.sel), why = mapBlock(r), pad = players.map(p => onPad(p) ? pads[devicesFor(p.id, players.length).pad] : null).find(Boolean);
  return { minimap: { rooms: [...run.map.rooms.values()].map(q => ({ gx: q.gx, gy: q.gy, type: q.type, visited: q.visited, seen: q.seen, current: q === room, cleared: q.cleared, doors: q.doors, w: q.w, h: q.h, name: q.visited ? q.name : '', note: q.visited && q.items.some(i => i.kind === 'log' && !i.gone), exit: q.type === 'boss' && q.cleared, left: leftIn(q) })) },
    sel: S.map.sel, canTravel: !why, reason: why, floor: floorNo(run), view: S.map.view, players: players.map(p => ({ color: p.color, gx: room.gx, gy: room.gy })),
    keys: pad ? [['L-stick', 'move'], ['R-stick', 'turn'], [pad.xbox ? 'LT / RT' : 'L2 / R2', 'zoom'], [pad.xbox ? 'A' : 'Cross', 'travel'], [pad.xbox ? 'View' : 'Touchpad', 'close']] : [['W A S D', 'move'], ['Q / E', 'turn'], ['Wheel', 'zoom'], ['Enter', 'travel'], ['M', 'close']] };
}
function travel(r) {
  closeMap(); sfx('portal');
  transition(() => { enterRoom(r, null); const c = freeSpot(r.w / 2, r.h / 2); players.forEach((p, i) => { p.x = c.x + (players.length > 1 ? (i ? 22 : -22) : 0); p.y = c.y; collidePlayer(p); }); snapCamera(); });
}
function updateMap(dt) {
  const M = S.map, V = M.view, m = menuInput(), rooms = [...run.map.rooms.values()].filter(q => q.seen || q.visited);
  if (m.back || mapButton()) { closeMap(); sfx('menu_move'); return; }
  let mx = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0), my = (keys.KeyS || keys.ArrowDown ? 1 : 0) - (keys.KeyW || keys.ArrowUp ? 1 : 0), tx = (keys.KeyE ? 1 : 0) - (keys.KeyQ ? 1 : 0), ty = 0, z = -wheel * 0.12; wheel = 0;
  for (const p of pads) {
    if (Math.hypot(p.lx, p.ly) > 0.22) { mx += p.lx; my += p.ly; }
    if (Math.abs(p.rx) > 0.2) tx += p.rx; if (Math.abs(p.ry) > 0.2) ty += p.ry;
    z += ((p.btn(7) ? 1 : 0) - (p.btn(6) ? 1 : 0)) * dt * 1.2;
  }
  const l = Math.hypot(mx, my), e = 1 - Math.exp(-dt * 12); if (l > 1) { mx /= l; my /= l; }
  M.vx = (M.vx || 0) + (mx * 4.2 / V.zoom - (M.vx || 0)) * e; M.vy = (M.vy || 0) + (my * 4.2 / V.zoom - (M.vy || 0)) * e; M.vt = (M.vt || 0) + (clamp(tx, -1, 1) * 2.4 - (M.vt || 0)) * e;      // weight: it eases in and out
  const c = Math.cos(V.yaw), s = Math.sin(V.yaw); V.x += (M.vx * c + M.vy * s) * dt; V.y += (M.vy * c - M.vx * s) * dt;
  if (mouse.down && M.drag && Math.abs(mouse.x - M.drag.x) + Math.abs(mouse.y - M.drag.y) > 0) { M.moved = (M.moved || 0) + Math.abs(mouse.x - M.drag.x); if (M.moved > 6) V.yaw -= (mouse.x - M.drag.x) * 0.008; }
  M.drag = mouse.down ? { x: mouse.x, y: mouse.y } : null; const wasClick = M.wasDown && !mouse.down && !(M.moved > 6); if (!mouse.down) M.moved = 0; M.wasDown = mouse.down;
  V.yaw += M.vt * dt; V.tilt = clamp(V.tilt + ty * dt * 1.1, 0.62, 1.4); V.zoom = clamp(V.zoom + z, 0.6, 2);
  V.x = clamp(V.x, Math.min(...rooms.map(q => q.gx)) - 0.3, Math.max(...rooms.map(q => q.gx)) + 0.3); V.y = clamp(V.y, Math.min(...rooms.map(q => q.gy)) - 0.3, Math.max(...rooms.map(q => q.gy)) + 0.3);
  const old = M.sel, v = mapView(), hit = wasClick && G.ui && G.ui.mapAt ? safe(() => G.ui.mapAt(v, mouse.x, mouse.y)) : null;
  if (hit) { const same = old && old.gx === hit.gx && old.gy === hit.gy; M.sel = hit; M.to = hit; if (same) m.ok = true; }
  if (l > 0.1) M.to = null;
  if (M.to) { V.x += (M.to.gx - V.x) * (1 - Math.exp(-dt * 9)); V.y += (M.to.gy - V.y) * (1 - Math.exp(-dt * 9)); }
  else { const near = G.ui && G.ui.mapPick ? safe(() => G.ui.mapPick(v)) : null; if (near) M.sel = near; if (l < 0.1 && M.sel) { V.x += (M.sel.gx - V.x) * (1 - Math.exp(-dt * 5)); V.y += (M.sel.gy - V.y) * (1 - Math.exp(-dt * 5)); } }
  if (old && M.sel && (old.gx !== M.sel.gx || old.gy !== M.sel.gy)) sfx('menu_move');
  if (m.ok) { const q = roomAt(M.sel), why = mapBlock(q); if (why) sfx('deny'); else travel(q); }
}
// Left and right go to the nearest entry that is drawn on that side.
function beside(items, i, d) {
  const a = items[i] && items[i].rect; if (!a) return -1; let best = -1, bs = 1e9;
  items.forEach((it, j) => {
    const b = it.rect; if (!b || j === i || (d > 0 ? b.x < a.x + a.w - 4 : b.x + b.w > a.x + 4)) return;
    const gap = d > 0 ? b.x - a.x - a.w : a.x - b.x - b.w, s = Math.max(0, gap) + 2 * Math.abs(b.y + b.h / 2 - a.y - a.h / 2); if (s < bs) { bs = s; best = j; }
  });
  return best;
}
function updateMenu() {
  const prevItems = S.menu ? S.menu.items : null;
  S.menu = buildMenu();
  if (prevItems) S.menu.items.forEach((it, i) => { if (prevItems[i] && prevItems[i].rect) { it.rect = prevItems[i].rect; it.rectL = prevItems[i].rectL; it.rectR = prevItems[i].rectR; it.swatchRects = prevItems[i].swatchRects; it.barRect = prevItems[i].barRect; it.tabRects = prevItems[i].tabRects; } });
  const m = menuInput(), items = S.menu.items;
  if (!items.length) return;
  S.menuSel = clamp(S.menuSel, 0, items.length - 1);
  if (m.up) { S.menuSel = (S.menuSel + items.length - 1) % items.length; sfx('menu_move'); }
  if (m.down) { S.menuSel = (S.menuSel + 1) % items.length; sfx('menu_move'); }
  const mx = mouse.x - G.VX, inR = q => q && mx >= q.x && mx <= q.x + q.w && mouse.y >= q.y && mouse.y <= q.y + q.h, hit = it => inR(it.rect);
  if (S.coop && (S.screen === 'locker' || S.screen === 'terminal')) {
    const k = S.screen === 'locker' ? 'lockP' : 'upP', j = m.click && S.menu.tabs ? S.menu.tabs.findIndex(inR) : -1;
    if (m.flip || j >= 0) { S[k] = j >= 0 ? j : S[k] ? 0 : 1; sfx('menu_ok'); S.menu = null; return; }
  }
  const cur = items[S.menuSel]; if (cur && (cur.kind === 'option' || cur.kind === 'setting') && (m.left || m.right)) { stepItem(cur, m.right ? 1 : -1); sfx('menu_move'); }
  else if (cur && cur.kind === 'who' && S.coop && (m.left || m.right)) { S.upP = m.right ? 1 : 0; sfx('menu_move'); return; }
  else if (cur && cur.kind === 'players' && (m.left || m.right)) { menuAction(cur); return; }
  else if (m.left || m.right) { const j = beside(items, S.menuSel, m.right ? 1 : -1); if (j >= 0) { S.menuSel = j; sfx('menu_move'); } }
  const tab = m.click && items.find(i => i.tabRects && i.tabRects.some(inR)); if (tab) { S.upP = tab.tabRects.findIndex(inR); sfx('menu_ok'); return; }
  const bar = m.click && items.find(i => i.bar != null && inR(i.barRect)); if (bar) { setBar(bar.key, (mx - bar.barRect.x) / bar.barRect.w); sfx('menu_ok'); S.menuSel = items.indexOf(bar); return; }
  const strip = m.click && items.find(i => i.swatchRects && i.swatchRects.some(inR));                // a click on a colour picks it, unless the partner wears it
  if (strip) { const j = strip.swatchRects.findIndex(inR), who = S.lockP || 0; if (colorTaken(who, j)) sfx('menu_move'); else { setColor(who, j); sfx('menu_ok'); } S.menuSel = items.indexOf(strip); S.menu = null; return; }
  const arrow = m.click && items.find(i => inR(i.rectL)); if (arrow) { stepItem(arrow, -1); sfx('menu_move'); S.menu.sel = S.menuSel = items.indexOf(arrow); return; }
  if (mouse.moved) items.forEach((it, i) => { if (hit(it)) S.menuSel = i; });
  if (m.click) { const i = items.findIndex(hit); if (i >= 0) { S.menuSel = i; menuAction(items[i]); } }
  else if (m.ok) menuAction(items[S.menuSel]);
  else if (m.back) { if (S.screen === 'pause') S.screen = 'play'; else if (S.screen === 'terminal') { S.screen = 'title'; S.menuSel = 0; S.menu = null; } else if (S.screen === 'locker') menuAction({ id: 'lockBack' }); else if (S.screen === 'saves') menuAction({ id: S.fileDel ? 'fileDel' : 'savesBack' }); else if (S.screen === 'options') menuAction({ id: 'optBack' }); }
  if (S.menu) S.menu.sel = S.menuSel;
}
function update(dt) {
  S.t += dt; S.dt = dt;
  readPads();
  for (let i = banners.length - 1; i >= 0; i--) { banners[i].t += dt; if (banners[i].t > banners[i].dur) banners.splice(i, 1); }
  if (toast) { toast.t -= dt; if (toast.t <= 0) toast = null; }
  for (let i = texts.length - 1; i >= 0; i--) { const t = texts[i]; t.life -= dt; t.y -= 34 * dt; if (t.life <= 0) texts.splice(i, 1); }
  for (let i = parts.length - 1; i >= 0; i--) { const p = parts[i]; p.life -= dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.92; p.vy *= 0.92; if (p.life <= 0) parts.splice(i, 1); }
  shakeAmt = Math.max(0, shakeAmt - dt * 30);
  if (S.screen === 'play') {
    const m = menuInput();
    if (pressed.Escape || pressed.KeyP || pads.some(p => p.edge(9))) { S.screen = 'pause'; S.menuSel = 0; sfx('menu_move'); }
    else if (mapButton() && !fadeDir && G.ui && G.ui.map) openMap();
    else updatePlay(dt);
  } else if (S.screen === 'map') updateMap(dt);
  else if (S.screen === 'dead' || S.screen === 'win') {
    if (G.feats && G.feats.update) safe(() => G.feats.update(dt));
    const m = menuInput();
    if (S.t > 1.2 && (m.ok || m.click)) { sfx('menu_ok'); const end = S.screen === 'win' && story('ending', save.wins); if (end) openScene(end, toTerminal); else toTerminal(); }
  } else if (S.screen === 'log') {
    const m = menuInput(); logCard.t += dt; if (logCard.t > 0.4 && (m.ok || m.back || m.click || pressed.KeyF || pads.some(p => p.edge(2)))) { S.screen = 'play'; logCard = null; }
  } else if (S.screen === 'scene' || S.screen === 'codex' || S.screen === 'feats') {
    const m = menuInput(), c = S.screen === 'codex' ? G.story.codex : S.screen === 'feats' ? G.feats.screen : S.scene;
    safe(() => c.update(dt, { up: m.up, down: m.down, left: m.left, right: m.right, ok: m.ok || (S.screen === 'scene' && m.click), back: m.back, click: m.click, mx: mouse.x - G.VX, my: mouse.y }));
    if (c.done) { if (S.screen !== 'scene') { const was = S.screen; toTerminal(); S.menuSel = Math.max(0, buildMenu().items.findIndex(x => x.id === was)); } else S.sceneNext(); }
  } else if (S.screen === 'bench') updateBench(dt); else updateMenu();
  endFrameInput();
}

// ---------------------------------------------------------------- render
let bgCache = null;
function roomBg() {
  if (bgCache && bgCache.room === room) return bgCache.c;
  const c = document.createElement('canvas'); c.width = room.w; c.height = room.h; const g = c.getContext('2d');
  if (G.art && G.art.renderRoom) safe(() => G.art.renderRoom(g, { theme: run.theme, themeIndex: run.floor, seed: room.seed, type: room.type, doors: room.doors, obstacles: room.obstacles, w: room.w, h: room.h }));
  else fallbackRoom(g);
  bgCache = { room, c }; return c;
}
function fallbackRoom(g) {
  const th = run.theme, W = room.w, H = room.h;
  g.fillStyle = th.bg; g.fillRect(0, 0, W, H);
  g.strokeStyle = th.tile; g.lineWidth = 1; for (let x = 0; x < W; x += 40) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke(); } for (let y = 0; y < H; y += 40) { g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); }
  g.fillStyle = th.wall; g.fillRect(0, 0, W, T); g.fillRect(0, H - T, W, T); g.fillRect(0, 0, T, H); g.fillRect(W - T, 0, T, H);
  g.fillStyle = th.bg; const h = DOOR / 2;
  if (room.doors.n) g.fillRect(W / 2 - h, 0, DOOR, T); if (room.doors.s) g.fillRect(W / 2 - h, H - T, DOOR, T);
  if (room.doors.w) g.fillRect(0, H / 2 - h, T, DOOR); if (room.doors.e) g.fillRect(W - T, H / 2 - h, T, DOOR);
  for (const o of room.obstacles) { g.fillStyle = th.wall; g.fillRect(o.x, o.y, o.w, o.h); g.strokeStyle = th.edge; g.strokeRect(o.x + 0.5, o.y + 0.5, o.w - 1, o.h - 1); }
}
function lightView() { return { cam, room, theme: run.theme, themeIndex: run.floor, players, enemies, ebul, pbul, shocks, t: S.t, dt: S.dt || 0.016 }; }
function drawWorld() {
  const sx = (Math.random() - 0.5) * shakeAmt, sy = (Math.random() - 0.5) * shakeAmt;
  ctx.save(); ctx.translate(-Math.round(cam.x) + sx, -Math.round(cam.y) + sy);
  const bg = roomBg(), o0 = 8;                      // beyond the walls: the wall edge carried on into darkness
  if (cam.y < 6 || cam.y + VH > room.h - 6) {
    ctx.fillStyle = '#04060c'; ctx.fillRect(cam.x - 40, cam.y - 40, VW + 80, VH + 80);
    const kx = bg.width / room.w, ky = bg.height / room.h;
    ctx.drawImage(bg, 0, 0, bg.width, o0 * ky, 0, -TOPPAD - 30, room.w, TOPPAD + 34); ctx.drawImage(bg, 0, bg.height - o0 * ky, bg.width, o0 * ky, 0, room.h - 4, room.w, 70);
    let g = ctx.createLinearGradient(0, -TOPPAD - 10, 0, 6); g.addColorStop(0, 'rgba(4,6,12,0.97)'); g.addColorStop(1, 'rgba(4,6,12,0.45)'); ctx.fillStyle = g; ctx.fillRect(0, -TOPPAD - 40, room.w, TOPPAD + 40);
    g = ctx.createLinearGradient(0, room.h, 0, room.h + 40); g.addColorStop(0, 'rgba(4,6,12,0.4)'); g.addColorStop(1, 'rgba(4,6,12,0.97)'); ctx.fillStyle = g; ctx.fillRect(0, room.h, room.w, 80);
  }
  ctx.drawImage(bg, 0, 0, room.w, room.h);
  for (const h of room.hazards || []) { const d = G.rooms && G.rooms.hazards && G.rooms.hazards[h.type]; if (d && d.draw) { ctx.save(); safe(() => d.draw(ctx, h, S.t)); ctx.restore(); } }
  // locked doors
  if (!room.doorsOpen) for (const k of ['n', 's', 'e', 'w']) if (room.doors[k]) {
    if (G.art && G.art.drawDoorBarrier) safe(() => G.art.drawDoorBarrier(ctx, k, S.t, '#ff3b6b', room.w, room.h));
    else { ctx.fillStyle = `rgba(255,59,107,${0.5 + 0.3 * Math.sin(S.t * 8)})`; const h = DOOR / 2; if (k === 'n') ctx.fillRect(room.w / 2 - h, 8, DOOR, 24); if (k === 's') ctx.fillRect(room.w / 2 - h, room.h - 32, DOOR, 24); if (k === 'w') ctx.fillRect(8, room.h / 2 - h, 24, DOOR); if (k === 'e') ctx.fillRect(room.w - 32, room.h / 2 - h, 24, DOOR); }
  }
  // portal, items, pickups
  if (room.portal) { if (G.art && G.art.drawPortal) safe(() => G.art.drawPortal(ctx, room.portal.x, room.portal.y, S.t, run.theme.accent)); else { ctx.strokeStyle = run.theme.accent; ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(room.portal.x, room.portal.y, 34 + Math.sin(S.t * 4) * 4, 0, TAU); ctx.stroke(); } }
  if (room.type === 'shop' && G.art && G.art.drawVendor) safe(() => G.art.drawVendor(ctx, room.w / 2, room.h / 2 - 95, S.t, players.some(p => Math.hypot(p.x - room.w / 2, p.y - room.h / 2 + 60) < 170)));
  for (const it of room.items) {
    if (it.gone) continue;
    const near = players.some(p => p.near === it);
    if (it.kind === 'chest') {
      if (it.open && it.open < 1) it.open = Math.min(1, it.open + (S.dt || 0.016) / 0.45);
      const v = { x: it.x, y: it.y, open: it.open || 0, locked: !room.cleared, place: run.floor, seed: Math.round(it.x * 7 + it.y), w: 54 };
      if (!(G.art && G.art.drawChest && safe(() => (G.art.drawChest(ctx, v, S.t, near), true)))) { ctx.fillStyle = '#1c1a17'; ctx.fillRect(it.x - 27, it.y - 34, 54, 38); ctx.fillStyle = v.open ? '#0d0c0b' : '#5d6a66'; ctx.fillRect(it.x - 25, it.y - 32, 50, 34); ctx.fillStyle = v.open ? '#5d6a66' : '#8b8f86'; ctx.fillRect(it.x - 25, it.y - 32 - v.open * 12, 50, 9); ctx.fillStyle = v.locked ? '#8a5a20' : '#ffe9c8'; ctx.fillRect(it.x - 3, it.y - 20, 6, 6); }
      continue;
    }
    const view = { kind: it.kind, gun: it.wpn && it.wpn.id, x: it.x, y: it.y, malign: !!it.malign, price: it.price || 0, name: itemInfo(it, players.find(q => q.near === it)).title };
    if (G.art && G.art.drawModPedestal && (it.kind === 'relic' || it.kind === 'graft' || it.kind === 'consumable')) safe(() => G.art.drawModPedestal(ctx, Object.assign(view, { id: it.id }), S.t, near));
    else if (G.art && G.art.drawPedestal) safe(() => G.art.drawPedestal(ctx, view, S.t, near));
    else { ctx.fillStyle = near ? '#fff' : it.kind === 'log' ? '#8fe8ff' : '#ffd36b'; ctx.fillRect(it.x - 10, it.y - 10, 20, 20); }
    if (it.price) { ctx.font = '600 13px Rajdhani, system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.fillStyle = players.some(q => !claimed(it, q) && q.echoes >= it.price) ? '#bff' : '#ff6a8a'; ctx.fillText('◆ ' + it.price, it.x, it.y + 40); }
    if (it.by && it.by.length && players.length > 1) { const q = players.find(q => !claimed(it, q)); if (q) { ctx.font = '700 12px Rajdhani, system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.fillStyle = q.color; ctx.fillText('FOR P' + (q.id + 1), it.x, it.y + (it.price ? 55 : 40)); } }
  }
  for (const k of room.pickups) drawPick(k);
  for (const f of fx) if (f.floor) { ctx.save(); safe(() => f.draw(ctx, clamp(f.t / f.dur, 0, 1))); ctx.restore(); }        // puddles lie under everything
  // blocks, enemies and players, sorted by depth so characters pass behind tall blocks
  const L = [];
  for (const o of room.obstacles) L.push([o.y + o.h, drawBlock, o]);
  for (const e of enemies) L.push([e.isBoss ? e.y + e.r : e.y, drawEnemy, e]);
  for (const p of players) {
    let k = p.y; if (p.vault) for (const o of room.low) if (ptInRect(p.x, p.y, o, 14)) k = Math.max(k, o.y + o.h + 1);
    L.push([k, drawPlayerFull, p]);
  }
  L.sort((m, n) => m[0] - n[0]); for (const [, f, o] of L) f(o);
  if (G.light && G.light.draw) { ctx.save(); safe(() => G.light.draw(ctx, lightView())); ctx.restore(); }
  for (const p of players) if (p.tgt && !p.tgt.dead && !p.downed) {          // who auto-aim is locked on to
    const e = p.tgt, q = e.r + 9 + Math.sin(S.t * 5) * 1.5, L = Math.min(11, q * 0.5); ctx.strokeStyle = G.hexA(p.color, p.tgtClear ? 0.85 : 0.3); ctx.lineWidth = 2; ctx.beginPath();   // dim = cover in the way
    for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { const k = p.id ? 5 : 0, X = e.x + i * (q + k), Y = e.y - (e.artH ? Math.min(40, e.artH * 0.45) : 0) + j * (q + k); ctx.moveTo(X - i * L, Y); ctx.lineTo(X, Y); ctx.lineTo(X, Y - j * L); }
    ctx.stroke();
  }
  // player bullets
  ctx.globalCompositeOperation = 'lighter'; ctx.lineCap = 'round';
  for (const b of pbul) {
    if (b.draw) { ctx.save(); safe(() => b.draw(ctx, b)); ctx.restore(); continue; }
    const sp = Math.hypot(b.vx, b.vy) || 1, len = Math.min(26, 6 + sp * 0.014);
    ctx.strokeStyle = b.color; ctx.lineWidth = b.size * 1.6; ctx.globalAlpha = 0.5;
    const by = b.y - (b.item ? 0 : 10 * Math.max(0, 1 - b.t / 0.3));        // leaves the gun at hand height, then settles to the ground line it really travels
    ctx.beginPath(); ctx.moveTo(b.x, by); ctx.lineTo(b.x - b.vx / sp * len, by - b.vy / sp * len); ctx.stroke();
    ctx.globalAlpha = 1; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = b.size * 0.7;
    ctx.beginPath(); ctx.moveTo(b.x, by); ctx.lineTo(b.x - b.vx / sp * len * 0.6, by - b.vy / sp * len * 0.6); ctx.stroke();
  }
  ctx.globalCompositeOperation = 'source-over';
  for (const p of players) { const d = WEAPONS[p.weapon.id]; if (d.drawHeld && !p.downed) { ctx.save(); safe(() => d.drawHeld(ctx, p, S.t)); ctx.restore(); } }
  for (const f of fx) if (!f.floor) { ctx.save(); safe(() => f.draw(ctx, clamp(f.t / f.dur, 0, 1))); ctx.restore(); }
  // slashes
  if (!(G.art && G.art.LOOKS)) for (const s of slashes) {                   // hero.js draws its own blade sweep
    const k = s.t / 0.18; ctx.save(); ctx.globalAlpha = 1 - k; ctx.strokeStyle = s.c; ctx.lineWidth = 10 * (1 - k) + 2; ctx.shadowColor = s.c; ctx.shadowBlur = 16;
    ctx.beginPath(); ctx.arc(s.x, s.y, 60, s.a - 1.25 + k * 0.4, s.a + 1.25 * (k * 2 - 1)); ctx.stroke(); ctx.restore();
  }
  // enemy bullets on top for readability
  ctx.globalCompositeOperation = 'lighter';
  for (const b of ebul) {
    const r = b.r * (b.t < 0.08 ? 0.6 + b.t * 5 : 1);
    ctx.globalAlpha = b.delay > 0 ? 0.45 + 0.25 * Math.sin(S.t * 20) : 1;
    ctx.drawImage(G.glow(b.c, b.r), b.x - 3 * r, b.y - 3 * r, 6 * r, 6 * r);
  }
  ctx.globalAlpha = 1;
  for (const p of parts) { ctx.globalAlpha = Math.max(0, p.life / p.max); ctx.fillStyle = p.c; ctx.fillRect(p.x - p.s / 2, p.y - p.s / 2, p.s, p.s); }
  ctx.globalAlpha = 1;
  for (const s of shocks) { ctx.strokeStyle = G.hexA(s.c, 1 - s.t / s.dur); ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, TAU); ctx.stroke(); }
  ctx.globalCompositeOperation = 'source-over';
  ctx.font = '700 14px Rajdhani, system-ui, sans-serif'; ctx.textAlign = 'center';
  for (const t of texts) { ctx.globalAlpha = Math.min(1, t.life * 2); ctx.fillStyle = '#000'; ctx.fillText(t.s, t.x + 1, t.y + 1); ctx.fillStyle = t.c; ctx.fillText(t.s, t.x, t.y); }
  ctx.globalAlpha = 1;
  ctx.restore();
}
function drawPick(k) {
  ctx.save(); ctx.globalCompositeOperation = 'lighter'; const y = k.y;
  if (G.art && G.art.drawPickup) safe(() => G.art.drawPickup(ctx, k.k, k.x, y, S.t));
  else ctx.drawImage(G.glow(k.k === 'heal' ? '#ff4f7b' : k.k === 'vestige' ? '#e8c6ff' : '#bffcff', 4), k.x - 12, y - 12, 24, 24);
  ctx.restore();
}
function drawBlock(o) {
  const H = BH * o.level, M = 12;
  if (!o.sprite) {
    const c = o.sprite = document.createElement('canvas'), Q = 2; c.width = Math.ceil((o.w + M * 2) * Q); c.height = Math.ceil((o.h + H + M * 2) * Q);
    const g = c.getContext('2d'); g.scale(Q, Q); g.translate(M - o.x, M + H - o.y);
    if (G.art && G.art.drawBlock) safe(() => G.art.drawBlock(g, o, run.theme, run.floor));
    else {
      const th = run.theme; g.fillStyle = th.bg; g.fillRect(o.x, o.y + o.h - H, o.w, H); g.fillStyle = o.level > 1 ? th.wall : th.deco; g.fillRect(o.x, o.y - H, o.w, o.h);
      g.strokeStyle = th.edge; g.strokeRect(o.x + 0.5, o.y - H + 0.5, o.w - 1, o.h - 1); g.globalAlpha = 0.4; for (let i = 0; i <= o.level; i++) g.strokeRect(o.x + 0.5, o.y + o.h - i * BH, o.w - 1, 0.5);
    }
  }
  // fade a tall block while someone is hidden behind it
  const behind = p => p.x > o.x - 10 && p.x < o.x + o.w + 10 && p.y < o.y + 4 && p.y > o.y - H - 12;
  const hid = o.level > 1 && (players.some(behind) ? 0.35 : enemies.some(e => !e.dead && behind(e)) ? 0.6 : 0);
  o.fade = lerp(o.fade == null ? 1 : o.fade, hid || 1, 0.25); ctx.globalAlpha = o.fade;
  ctx.drawImage(o.sprite, o.x - M, o.y - H - M, o.w + M * 2, o.h + H + M * 2); ctx.globalAlpha = 1;
}
function drawPlayerFull(p) {
  if (G.art && G.art.drawTrail && p.trail.length) { ctx.save(); ctx.translate(0, -p.z); safe(() => G.art.drawTrail(ctx, p.trail, p.color)); ctx.restore(); }
  p.label = players.length > 1 ? 'P' + (p.id + 1) : null;
  const sh = clamp(1 - p.z / 90, 0.4, 1);
  ctx.fillStyle = 'rgba(0,0,0,0.45)'; ctx.beginPath(); ctx.ellipse(p.x, p.y - (p.vault && p.z > 12 ? BH : 0) + 7, 14 * sh, 7 * sh, 0, 0, TAU); ctx.fill();
  ctx.save(); ctx.translate(0, -p.z);
  if (G.art && G.art.drawPlayer) safe(() => G.art.drawPlayer(ctx, p, S.t)); else fallbackPlayer(p);
  if (p.downed) drawRevive(p);
  if (!p.tgt && (p.aimSrc !== 'mouse' || p.manual && p.manPad)) { ctx.strokeStyle = G.hexA(p.color, 0.7); ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(p.x + Math.cos(p.aim) * 70, p.y + Math.sin(p.aim) * 70, 6, 0, TAU); ctx.stroke(); }
  ctx.restore();
}
function drawEnemy(e) {
  if (e.spawnT > 0) {
    const k = 1 - e.spawnT / (e.isBoss ? 1.8 : 0.9);
    ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.strokeStyle = G.hexA(e.color, 0.3 + 0.6 * k); ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(e.x, e.y, e.r * (3 - 2 * k), 0, TAU); ctx.stroke();
    ctx.globalAlpha = k; ctx.drawImage(G.glow(e.color, e.r * 0.5), e.x - e.r * 1.5, e.y - e.r * 1.5, e.r * 3, e.r * 3); ctx.restore();
    return;
  }
  ctx.save(); safe(() => e.def.draw(ctx, e)); ctx.restore();
  if (e.elite) { ctx.save(); ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.lineWidth = 1.5; ctx.setLineDash([5, 5]); ctx.lineDashOffset = -S.t * 20; ctx.beginPath(); ctx.ellipse(e.x, e.y + (e.artH ? 2 : 0), e.r + 8, (e.r + 8) * (e.artH ? 0.6 : 1), 0, 0, TAU); ctx.stroke(); ctx.restore(); }
  if (!e.isBoss && e.hp < e.maxHp) { const w = e.r * 2, by = e.artH ? e.y - e.artH - 8 : e.y - e.r - 12; ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(e.x - w / 2, by, w, 4); ctx.fillStyle = e.elite ? '#fff' : e.color; ctx.fillRect(e.x - w / 2, by, w * Math.max(0, e.hp / e.maxHp), 4); }
}
function fallbackPlayer(p) {
  ctx.save(); ctx.translate(p.x, p.y);
  if (p.hurtT > 0 && Math.floor(S.t * 20) % 2) ctx.globalAlpha = 0.35;
  ctx.shadowColor = p.color; ctx.shadowBlur = 12; ctx.fillStyle = p.downed ? '#556' : '#0b1720'; ctx.strokeStyle = p.color; ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.arc(0, 0, 12, 0, TAU); ctx.fill(); ctx.stroke();
  ctx.rotate(p.aim); ctx.fillStyle = p.color; ctx.fillRect(6, -3, 14, 6); ctx.beginPath(); ctx.arc(3, 0, 6, -1, 1); ctx.fill();
  ctx.shadowBlur = 0; ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(0, 0, 2.5, 0, TAU); ctx.fill(); ctx.restore();
}
const onPad = p => { const d = devicesFor(p.id, players.length); return d.pad != null && (!d.kbm || p.dev === 'pad'); };
const gadgetKey = p => !p ? 'Q or Triangle / Y' : onPad(p) ? (xbox(p) ? 'Y' : 'Triangle') : devicesFor(p.id, players.length).kb2 ? 'L' : 'Q';
G.deviceOf = p => { const d = devicesFor(p.id, players.length); return onPad(p) ? d.pad : d.kb2 ? 'kb2' : 'kbm'; };          // the place of the controller in the list, or which half of the keyboard
const xbox = p => { const i = devicesFor(p.id, players.length).pad; return i != null && !!pads[i] && pads[i].xbox; };
const interactKey = p => onPad(p) ? (xbox(p) ? 'X' : 'Square') : (devicesFor(p.id, players.length).kb2 ? 'Enter' : 'F');
function drawRevive(p) {
  ctx.save(); ctx.strokeStyle = 'rgba(255,255,255,0.25)'; ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(p.x, p.y, 26, 0, TAU); ctx.stroke();
  ctx.strokeStyle = p.color; ctx.beginPath(); ctx.arc(p.x, p.y, 26, -Math.PI / 2, -Math.PI / 2 + TAU * p.revive); ctx.stroke();
  const h = players.find(q => q.canRev && !q.downed);
  if (h) { ctx.font = '700 13px Rajdhani, system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(4,8,14,0.9)'; ctx.fillStyle = '#fff'; const s = 'HOLD ' + interactKey(h).toUpperCase() + ' TO REVIVE'; ctx.strokeText(s, p.x, p.y + 46); ctx.fillText(s, p.x, p.y + 46); }
  ctx.restore();
}
function hudView() {
  const v = {
    players: players.map(p => ({ label: p.label || 'P' + (p.id + 1), color: p.color, hp: p.hp, maxHp: p.maxHp, growth: p.growth, flow: p.flow, flowProg: p.flowProg, mods: [...p.relics.map(id => ({ id, glitched: false })), ...p.grafts.map(id => ({ id, glitched: true }))], echoes: Math.floor(p.echoes), recon: p.recon || 0, downed: p.downed, reviveFrac: p.revive, shield: p.shield || 0,
      weapon: { id: p.weapon.id, color: WEAPONS[p.weapon.id].color, name: WEAPONS[p.weapon.id].name, grade: p.weapon.grade, traits: p.weapon.traits.map(t => (G.TRAITS[t] || {}).name || t) },
      heat: p.heat, overheat: p.oh ? { prog: p.oh.t / p.oh.dur, winA: p.oh.a, winB: p.oh.b } : null, overclockT: Math.max(0, p.overclockT),
      altName: p.weapon.alt && G.ALTS[p.weapon.alt] ? G.ALTS[p.weapon.alt].name : '—', altFrac: p.weapon.alt && G.ALTS[p.weapon.alt] ? clamp(1 - p.altCd / ((G.ALTS[p.weapon.alt].cd || 8) * p.stats.altCd), 0, 1) : 0,
      dashFrac: clamp(1 - p.dashCd / p.stats.dashCd, 0, 1), meleeFrac: clamp(1 - p.meleeCd / 0.65, 0, 1),
      gadgets: p.gadgets.map((id, i) => ({ id, name: id ? (G.CONSUMABLES[id] || {}).name : '', color: id && (G.CONSUMABLES[id] || {}).color || '#9fffb0', key: onPad(p) ? '' : gadgetSlotKey(p, i) })), gadgetKey: gadgetKey(p), reviveKey: players.length > 1 ? interactKey(players[1 - players.indexOf(p)]) : '' })),
    echoes: Math.floor(players[0].echoes), vestige: Math.floor(run.vestige), floorIdx: run.floor, floorName: run.theme.name, loop: run.loop, recon: players[0].recon || 0,
    boss: run.boss && run.boss.spawnT <= 0 ? { name: run.boss.def.name, title: run.boss.def.title || '', frac: Math.max(0, run.boss.hp / run.boss.maxHp), phase: run.boss.phase || 0 } : null,
    faults: [].concat(...players.map(p => p.faults.map(f => { const d = G.FAULTS[f.id] || {}; return { name: d.name, desc: d.desc, prog: Math.floor(f.prog), n: d.clear ? d.clear.n : 1, type: d.clear ? d.clear.type : 'kills' }; }))),
    minimap: { rooms: [...run.map.rooms.values()].map(r => ({ gx: r.gx, gy: r.gy, type: r.type, visited: r.visited, seen: r.seen, current: r === room, cleared: r.cleared, doors: r.doors })) },
    prompt: null, toast: toast && S.screen !== 'pause' ? { text: toast.text, a: Math.min(1, toast.t) } : null, coop: players.length > 1,
  };
  v.prompts = players.filter(q => q.near && !q.downed).map(p => { const it = p.near, info = itemInfo(it, p); return { kind: it.kind, id: it.kind === 'weapon' ? it.wpn.id : it.id || null, title: info.title, hint: it.kind === 'weapon' ? 'for your ' + weaponName(p.weapon) : it.many && !it.price ? players.length > 1 ? 'one each' : 'choose one' : '', verb: it.kind === 'chest' ? 'OPEN' : '', lines: info.lines.filter(Boolean), price: it.price || 0, canAfford: !it.price || p.echoes >= it.price, malign: !!it.malign, who: players.length > 1 ? 'P' + (p.id + 1) : '', color: p.color, key: interactKey(p) }; });
  v.prompt = v.prompts[0] || null;
  return v;
}
function pauseInfo() {
  return { toast: padGone.some(Boolean) && players.length > 1 ? `Player ${padGone[0] ? 1 : 2}'s controller is off` : padGone[1] ? 'Your controller is off' : toast ? toast.text : '', objective: story('objective', { floor: run.floor, bossDown: !!run.bossDown, depth: run.depth, loop: run.loop }) || '', room: room.name || '', players: players.map(p => ({ label: p.label || 'P1', color: p.color,
    relics: p.relics.map(id => ({ id, name: (G.RELICS[id] || {}).name, desc: (G.RELICS[id] || {}).desc })),
    grafts: p.grafts.map(id => ({ id, name: (G.GRAFTS[id] || {}).name, up: (G.GRAFTS[id] || {}).up, down: (G.GRAFTS[id] || {}).down })),
    faults: p.faults.map(f => ({ name: (G.FAULTS[f.id] || {}).name, desc: (G.FAULTS[f.id] || {}).desc })),
    gadgets: p.gadgets.map((id, i) => id && ({ id, name: (G.CONSUMABLES[id] || {}).name, desc: (G.CONSUMABLES[id] || {}).desc, key: onPad(p) ? 'D-pad ' + { up: '↑', right: '→', down: '↓', left: '←' }[SLOT_WAY[i]] : gadgetSlotKey(p, i) })).filter(Boolean),
    weapon: { id: p.weapon.id, color: (WEAPONS[p.weapon.id] || {}).color, name: weaponName(p.weapon), grade: p.weapon.grade, traits: p.weapon.traits.map(t => ({ name: (G.TRAITS[t] || {}).name, desc: (G.TRAITS[t] || {}).desc })), alt: { name: (G.ALTS[p.weapon.alt] || {}).name || '—', desc: (G.ALTS[p.weapon.alt] || {}).desc || '' } } })) };
}
function endInfo() { const pad = pads.length && (!players.length || players.some(onPad)) ? pads[0] : null; return { key: pad ? (pad.xbox ? 'A' : 'Cross') : 'Enter', floor: floorNo(run), rooms: run.rooms, kills: run.kills, time: run.time, echoes: players.map(p => Math.floor(p.echoes)).join(' / '), coop: run.coop, vestigeBanked: run.vestigeBanked || 0, loop: run.loop, cause: run.cause || '', line: S.deathLine || '', depth: S.screen === 'win' ? run.depth : save.wins }; }
function savesScreen(menu, info) {
  ctx.fillStyle = 'rgba(4,8,18,0.86)'; ctx.fillRect(0, 0, MW, VH); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = '#eaffff'; ctx.font = '700 38px Rajdhani, system-ui, sans-serif'; ctx.fillText(info.mode === 'options' ? 'OPTIONS' : 'YOUR GAMES', MW / 2, 92);
  ctx.fillStyle = 'rgba(190,220,235,0.7)'; ctx.font = '500 16px Rajdhani, system-ui, sans-serif'; ctx.fillText(info.mode === 'options' ? '' : 'Each game keeps its own unlocks, achievements, upgrades and robots.', MW / 2, 126);
  menu.items.forEach((it, i) => {
    const w = 520, h = it.kind === 'slot' ? 84 : 48, x = (MW - w) / 2, y = 164 + i * (info.mode === 'options' ? 58 : 98), on = i === S.menuSel; it.rect = { x, y, w, h };
    ctx.globalAlpha = it.enabled ? 1 : 0.4; ctx.fillStyle = on ? 'rgba(60,150,170,0.42)' : 'rgba(16,30,44,0.85)'; ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = it.confirm ? '#ffd36b' : on ? '#7ff7ff' : 'rgba(120,190,210,0.3)'; ctx.lineWidth = on ? 2 : 1; ctx.strokeRect(x, y, w, h);
    ctx.fillStyle = it.confirm ? '#ffd36b' : '#eaffff'; ctx.font = '700 23px Rajdhani, system-ui, sans-serif'; ctx.fillText(it.kind === 'setting' ? it.label + ': ' + it.value : it.label, MW / 2, y + (it.sub ? 31 : h / 2));
    if (it.sub) { ctx.fillStyle = 'rgba(190,220,235,0.8)'; ctx.font = '500 16px Rajdhani, system-ui, sans-serif'; ctx.fillText(it.sub, MW / 2, y + 58); }
    ctx.globalAlpha = 1;
  });
}
function ui(fn, ...a) { if (G.ui && G.ui[fn]) { ctx.save(); safe(() => G.ui[fn](ctx, ...a)); ctx.restore(); return true; } return false; }
// Menus, story scenes and lists think the screen is 960 wide; their backgrounds reach G.VX further on both sides.
function inMenuFrame(f) { ctx.save(); ctx.translate(G.VX, 0); G.VW = MW; try { f(); } finally { G.VW = VW; ctx.restore(); } }
function draw() {
  if (!!(G.light && G.light.software) !== softWas) resize();
  ctx.setTransform(K, 0, 0, K, 0, 0);
  ctx.fillStyle = '#05060a'; ctx.fillRect(0, 0, VW, VH);
  const inGame = run && room && (S.screen === 'play' || S.screen === 'pause' || (S.screen === 'options' && S.optFrom === 'pause') || S.screen === 'log' || S.screen === 'dead' || S.screen === 'win');
  if (inGame) {
    drawWorld();
    if (G.light && G.light.post) { ctx.save(); safe(() => G.light.post(ctx, lightView())); ctx.restore(); }
    ui('hud', hudView(), S.t); if (S.screen === 'play') { ctx.save(); story('draw', ctx, S.t); ctx.restore(); }
    for (const b of banners) { const a = Math.min(1, b.t * 3, (b.dur - b.t) * 2); if (!ui('banner', b.title, b.sub, a)) { ctx.globalAlpha = a; ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.font = '700 34px Rajdhani, system-ui'; ctx.fillText(b.title, VW / 2, 150); ctx.font = '500 16px Rajdhani, system-ui'; ctx.fillText(b.sub, VW / 2, 176); ctx.globalAlpha = 1; } }
    if (fade > 0) { ctx.fillStyle = `rgba(0,0,0,${fade})`; ctx.fillRect(0, 0, VW, VH); }
    if (players.some(p => p.hurtT > 0.6)) { ctx.fillStyle = 'rgba(255,30,60,0.12)'; ctx.fillRect(0, 0, VW, VH); }
  }
  if (S.screen === 'map') ui('map', mapView(), S.t);
  else if (S.screen !== 'play') inMenuFrame(() => {
    if (S.screen === 'title') ui('title', S.t, S.menu || buildMenu());
    else if (S.screen === 'terminal') ui('terminal', S.t, S.menu || buildMenu(), { vestige: prof(S.coop ? S.upP : 0).vestige, vestiges: [save.vestige, save.p2.vestige], who: S.coop ? S.upP || 0 : 0, coop: S.coop, colors: lookColors(), loops: save.loops, bestFloor: save.bestFloor, wins: save.wins, kills: save.kills, playersLabel: S.coop ? '2 PLAYERS' : '1 PLAYER', pads: pads.length, progress: story('progress') });
    else if (S.screen === 'saves') { const m = S.menu || buildMenu(), info = { mode: S.saveMode, inRun: false, slots: S.slots, deleting: !!S.fileDel }; if (!ui('saves', S.t, m, info)) savesScreen(m, info); }
    else if (S.screen === 'locker') ui('locker', S.t, S.menu || buildMenu(), { player: S.lockP || 0, coop: S.coop, looks: [lookOf(0), lookOf(1)], lockedNext: nextLocked(), colors: lookColors(), keys: !pads.length ? ['Q', 'E'] : pads[0].xbox ? ['LB', 'RB'] : ['L1', 'R1'] });
    else if (S.screen === 'bench') { if (S.bench) ui('couch', S.t, benchView()); }
    else if (S.screen === 'options') { const m = S.menu || buildMenu(), info = { inRun: S.optFrom === 'pause' }; if (!ui('options', S.t, m, info)) savesScreen(m, { mode: 'options' }); }
    else if (S.screen === 'log' && logCard) { ctx.save(); safe(() => G.story.logCard(ctx, logCard.log, Math.min(1, logCard.t * 4))); ctx.restore(); }
    else if (S.screen === 'scene' || S.screen === 'codex' || S.screen === 'feats') { ctx.save(); safe(() => (S.screen === 'codex' ? G.story.codex : S.screen === 'feats' ? G.feats.screen : S.scene).draw(ctx, S.t)); ctx.restore(); }
    else if (S.screen === 'pause') ui('pause', S.t, S.menu || buildMenu(), pauseInfo());
    else if (S.screen === 'dead') ui('death', S.t, endInfo());
    else if (S.screen === 'win') ui('win', S.t, endInfo());
  });
  if (G.feats && G.feats.draw && !['feats', 'scene', 'codex', 'map'].includes(S.screen)) { ctx.save(); safe(() => G.feats.draw(ctx, S.t)); ctx.restore(); }
  const showCursor = S.screen !== 'play' || players.some(p => p.aimSrc === 'mouse' && !onPad(p) && devicesFor(p.id, players.length).kbm);
  if (showCursor) { if (!ui('cursor', mouse.x, mouse.y, S.screen === 'play' ? 'aim' : 'menu')) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(mouse.x, mouse.y, 7, 0, TAU); ctx.stroke(); } }
}

// ---------------------------------------------------------------- loop
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.033, (now - last) / 1000); last = now;
  safe(() => update(dt)); safe(draw);
  requestAnimationFrame(frame);
}
G.start = () => {
  if (!Object.keys(G.ALTS).length) G.ALTS.pulse = { name: 'Pulse Wave', desc: 'Clear nearby bullets', cd: 8, fire(p) { G.clearBullets(p.x, p.y, 200); G.explode(p.x, p.y, 160, 40 * p.stats.dmg, p, p.color); } };
  safe(readPads);   // a button still held from skipping the intro is not a new press
  last = performance.now(); safe(applyOpts); G.music('menu'); requestAnimationFrame(frame);
};
// debug/test hooks
// Closing the window keeps progress and the automatic copy of the current loop.
addEventListener('beforeunload', () => { writeSave(); if (run && room && (['play', 'pause', 'log', 'map'].includes(S.screen) || S.screen === 'options' && S.optFrom === 'pause' || (S.screen === 'locker' || S.screen === 'bench') && S.lockFrom === 'pause')) saveRun(); });
G._dbg = { setLevel(id) { opts.level = id; }, lookOf, resolveItem, openFiles, useFile, deleteFile, fileInfo, fillSave, collidePlayer, get file() { return file; }, buildMenu, saveRun, resumeRun, peekRun, save, toTerminal, step(dt) { update(dt); }, render() { draw(); }, errs, win,  get run() { return run; }, get room() { return room; }, S, players, enemies, ebul, pbul, cam, newRun, enterRoom, startFloor, die, clearRoom, spawnBoss, keys, pressed, mouse };
})();
