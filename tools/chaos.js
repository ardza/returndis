// Messy players on fast forward: seeded, repeatable random input that tries to break the game.
// usage: node tools/chaos.js <seconds of play> <seed> <co-op 0|1>      the same three numbers give the same run
//   CHAOS_GAME=<path to another index.html>   test a copy (useful while src/ is being edited)
//   CHAOS_SHOTS=<folder>                      save a picture at every problem
//   CHAOS_VERBOSE=1                           print every scripted action
// It plays through real browser events (keys, mouse, fake gamepads, focus, resize) and the game's own frame function. A quiet
// helper keeps it moving: it weakens monsters and heals now and then. Exit code 1 = problems found.
const path = require('path'), fs = require('fs'), { chromium } = require('playwright');
const SECS = +(process.argv[2] || 120), SEED = (+(process.argv[3] || 1)) >>> 0, COOP = process.argv[4] === '1';
const GAME = path.resolve(process.env.CHAOS_GAME || path.join(__dirname, '../index.html')), SHOTS = process.env.CHAOS_SHOTS;

// ---------------------------------------------------------------- runs in the page before the game loads
function before([seed, saveKind, desktop]) {
  const rng = a => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const C = window.CHAOS = { now: 1000, raf: null, timers: [], id: 1, pads: [null, null, null, null], canvases: [], made: 0, writes: { n: 0, max: 0 }, realNow: performance.now.bind(performance), rng };
  Math.random = rng(seed * 7 + 1);
  performance.now = () => C.now; Date.now = () => 1.8e12 + C.now;
  window.requestAnimationFrame = f => { C.raf = f; return 1; }; window.cancelAnimationFrame = () => { C.raf = null; };
  window.setTimeout = (f, ms, ...a) => { C.timers.push({ id: ++C.id, at: C.now + (+ms || 0), f, a }); return C.id; };
  window.setInterval = (f, ms) => { C.timers.push({ id: ++C.id, at: C.now + Math.max(4, +ms || 0), f, a: [], every: Math.max(4, +ms || 0) }); return C.id; };
  window.clearTimeout = window.clearInterval = id => { C.timers = C.timers.filter(t => t.id !== id); };
  Object.defineProperty(navigator, 'getGamepads', { value: () => C.pads.slice() });
  for (const [k, get] of [['currentTime', () => C.now / 1000], ['state', () => 'running']]) try { Object.defineProperty(BaseAudioContext.prototype, k, { get, configurable: true }); } catch (e) {}      // the music's clock too, or runs would differ
  const mk = document.createElement.bind(document);
  document.createElement = (n, o) => { const e = mk(n, o); if (String(n).toLowerCase() === 'canvas') { C.made++; C.canvases.push(new WeakRef(e)); } return e; };
  const files = {}, set0 = Storage.prototype.setItem;
  const gameOf = k => { const m = /^loopborn\.(?:save|run|slot\.)(\d?)/.exec(k); return m ? +m[1] || 1 : 0; };
  const wrote = (k, v) => { const D = window.G && G._dbg, n = gameOf(k); if (D && D.file && n && n !== D.file) C.wrongGame = `${k} was written while game ${D.file} is open\n${new Error().stack}`; C.writes.n++; if (String(v).length > C.writes.max) { C.writes.max = String(v).length; C.writes.key = k; } };
  Storage.prototype.setItem = function (k, v) { wrote(k, v); if (C.diskFull) throw new DOMException('full', 'QuotaExceededError'); return set0.call(this, k, v); };
  if (desktop) window.loopbornDesktop = { version: '0', quit: () => { C.quit = (C.quit || 0) + 1; }, toggleFullscreen: () => {}, load: k => k in files ? files[k] : null, remove: k => delete files[k], save: (k, v) => { wrote(k, v); if (C.diskFull) return false; files[k] = v; return true; } };
  const put = (k, v) => { v = typeof v === 'string' ? v : JSON.stringify(v); if (desktop) files[k] = v; else set0.call(localStorage, k, v); };
  if (saveKind === 1) {          // a veteran: every character open, rich, deep
    const own = {}; for (let i = 0; i < 19; i++) own['character:' + i] = 1;
    const guns = {}; for (const g of ['carbine', 'scatter', 'needle', 'lobber', 'rail', 'pulsar', 'lumen', 'hailstorm', 'longbow', 'stormcoil', 'gutvine']) guns[g] = 400;
    const done = {}; for (const k of ['self_test', 'scrap_value', 'cutting_edge', 'bullet_barber', 'big_game', 'not_a_scratch', 'hard_to_hit', 'speed_cleaning', 'weed_killer', 'handle_with_care', 'up_and_over', 'in_the_zone', 'perfect_vent', 'red_line', 'window_shopping', 'favourite_toy', 'top_shelf', 'here_we_go_again', 'cartographer', 'message_received', 'works_on_my_machine', 'unstable_build', 'first_purchase', 'nest_egg']) done[k] = 1;
    put('loopborn.save.v1', { vestige: 4000, up: { arms: 1, kit: 1, cell: 1, hp: 5 }, loops: 40, bestFloor: 3, wins: 2, kills: 5000, deaths: 30, prof: guns, players: 2, p2: { vestige: 3000, up: { kit: 1 }, prof: guns }, looks: [{ head: 17, body: 9, color: 3 }, { head: 18, body: 18, color: 2 }], story: {}, feats: { v: 1, n: { kills: 5000 }, sets: {}, by: {}, done, own } });
  } else if (saveKind === 2) { C.brokenSaves = true;      // the game may report that it could not load these; it may not break   // a save that has been through the wars
    const BAD = {                // every key of every game can be hurt: cut off, the wrong kind of thing, or readable but with parts missing or wrong
      files: ['{"last":2', '[]', 'null', '{"last":9,"opts":7}', '{"last":"2","opts":{"light":5,"shake":"x"}}', '{"last":3,"opts":null}'],
      save: ['{"vestige": 12, "up"', '[]', 'null', '7', '{"looks":[{"head":99,"body":0,"color":2},{"head":1,"body":1,"color":2}],"players":2,"story":null,"feats":[],"prof":{"carbine":60},"wins":1,"loops":3}', '{"up":null,"prof":null,"story":7,"p2":5,"opts":3,"wins":"2","loops":2}', '{"loops":5,"p2":{"up":null,"prof":null},"feats":{"v":1,"n":null,"done":4,"own":[]},"banked":3}'],
      run: ['{"v":1}', '{"v":1,"rooms":[],"players":[],"run":{}}', 'x', '{"v":1,"rooms":[{}],"players":[{"id":0}],"run":{"floor":0},"at":[4,4]}', '', '{"v":1,"rooms":[{"gx":4,"gy":4}],"players":[{"id":0,"weapon":{"id":"gone","traits":["gone"]}}],"run":{"floor":1,"loop":3,"rooms":2},"at":[4,4],"when":5}', '{"v":1,"rooms":[{"gx":4,"gy":4,"doors":{},"obstacles":[],"items":[],"w":1600,"h":1100}],"players":[{"id":0}],"run":{"floor":7},"at":[4,4]}'],
    };
    const r = rng(seed * 13 + 3), some = (k, list, p) => { if (r() < p) put(k, list[Math.floor(r() * list.length)]); };
    some('loopborn.files.v1', BAD.files, 0.6);      // without it, the game moves saves over from the time before there were three games
    for (const n of [1, 2, 3]) { const m = n > 1 ? n : ''; some(`loopborn.save${m}.v1`, BAD.save, 0.8); some(`loopborn.save${m}.v1.bak`, BAD.save, 0.4); some(`loopborn.run${m}.v1`, BAD.run, 0.6); some('loopborn.slot.' + n, BAD.run, 0.6); }
  }
}

// ---------------------------------------------------------------- runs in the page once the game is up
function setup([seed, coop, verbose]) {
  const C = window.CHAOS, R = C.rng(seed * 31 + 5), D = G._dbg, S = D.S, DIR = { n: [0, -1], s: [0, 1], e: [1, 0], w: [-1, 0] };
  const chance = p => R() < p, ri = (a, b) => a + Math.floor(R() * (b - a + 1)), of = a => a[Math.floor(R() * a.length)];
  Object.assign(C, { wild: [1, 0.35, 1, 0.12][seed >> 1 & 3], t: 0, steps: 0, log: [], problems: [], seen: {}, held: {}, script: [], mood: null, moodT: 0, frames: { step: [], draw: [] }, stuck: {}, samples: [], hold: {}, top: {}, scrT: 0, done: { rooms: 0, loops: 0, deaths: 0, wins: 0, actions: {}, screens: {} } });
  const note = s => { C.log.push(C.t.toFixed(2) + ' ' + s); if (C.log.length > 60) C.log.shift(); if (verbose) console.log('CHAOS ' + C.t.toFixed(2) + ' ' + s); };
  const state = () => { const r = D.run, m = D.room; return { screen: S.screen, sel: S.menuSel, floor: r && r.floor, loop: r && r.loop, depth: r && r.depth, room: m && `${m.type} ${m.name || ''} ${m.w}x${m.h} cleared=${m.cleared} open=${m.doorsOpen} wave=${m.waveIdx}/${m.waves && m.waves.length}`, enemies: G.enemies.length + ' ' + [...new Set(G.enemies.map(e => e.type))].join(','), ebul: G.ebul.length, pbul: G.pbul.length,
    players: D.players.map(p => ({ x: +(+p.x).toFixed(1), y: +(+p.y).toFixed(1), hp: +(+p.hp).toFixed(1), max: p.maxHp, down: p.downed, gun: p.weapon.id + '/' + p.weapon.alt, mods: p.relics.join(), glitched: p.grafts.join(), faults: p.faults.map(f => f.id).join(), vault: !!p.vault })), pads: C.pads.map(p => p ? 'P' : '-').join(''), win: innerWidth + 'x' + innerHeight }; };
  const bad = (kind, msg) => { if (C.seen[kind]) { C.seen[kind]++; return; } C.seen[kind] = 1; C.problems.push({ kind, msg: String(msg).slice(0, 900), t: +C.t.toFixed(2), last: C.log.slice(-14), state: state() }); };
  addEventListener('error', e => bad('page error: ' + e.message, e.error && e.error.stack || e.message));
  addEventListener('unhandledrejection', e => bad('promise: ' + (e.reason && e.reason.message), e.reason && e.reason.stack));

  // ---- devices
  const kd = (code, rep) => { dispatchEvent(new KeyboardEvent('keydown', { code, key: code, repeat: !!rep, bubbles: true, cancelable: true })); C.held[code] = 1; };
  const ku = code => { dispatchEvent(new KeyboardEvent('keyup', { code, key: code, bubbles: true })); delete C.held[code]; };
  const tap = code => { kd(code); ku(code); };
  const cv = document.getElementById('game');
  const me = (type, vx, vy, button = 0) => { const b = cv.getBoundingClientRect(); if (type !== 'mouseup' && !(b.width > 0 && b.height > 0)) return; (type === 'mouseup' ? window : cv).dispatchEvent(new MouseEvent(type, { clientX: b.left + vx / 960 * b.width, clientY: b.top + vy / 640 * b.height, button, bubbles: true, cancelable: true })); };
  const mkPad = i => ({ index: i, connected: true, mapping: 'standard', id: chance(0.5) ? 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e)' : 'DualSense Wireless Controller (Vendor: 054c)', axes: chance(0.05) ? [0, 0] : [0, 0, 0, 0], buttons: Array.from({ length: chance(0.05) ? 10 : 18 }, () => ({ pressed: false, value: 0, touched: false })) });
  const btn = (P, i, on) => { if (P && P.buttons[i]) { P.buttons[i].pressed = !!on; P.buttons[i].value = on ? 1 : 0; } };
  const live = () => C.pads.filter(p => p && p.connected);
  const resize = (w, h, r) => { for (const [k, v] of [['innerWidth', w], ['innerHeight', h], ['devicePixelRatio', r]]) Object.defineProperty(window, k, { value: v, configurable: true, writable: true }); dispatchEvent(new Event('resize')); note(`resize ${w}x${h} @${r}`); };
  const releaseAll = () => { for (const k of Object.keys(C.held)) ku(k); for (const b of [0, 1, 2]) me('mouseup', 0, 0, b); C.fireDn = false; for (const P of C.pads) if (P) { P.axes.fill(0); P.buttons.forEach((_, i) => btn(P, i, 0)); } };

  // ---- where the bot wants to go
  const bfs = () => {
    const run = D.run, rm = D.room, q = [[rm, null]], seen = new Set([rm]); let boss = null, open = null;
    while (q.length) { const [r, f] = q.shift(); if (!r.visited) { if (r.type !== 'boss') open = open || f; else boss = boss || f; continue; } for (const k in DIR) if (r.doors && r.doors[k]) { const n = run.map.rooms.get((r.gx + DIR[k][0]) + ',' + (r.gy + DIR[k][1])); if (n && !seen.has(n)) { seen.add(n); q.push([n, f || k]); } } }
    if (open || boss) return open || boss;
    // everything seen: walk toward the boss room, or anywhere
    return of(Object.keys(DIR).filter(k => rm.doors && rm.doors[k])) || null;
  };
  const goal = p => {
    const rm = D.room, mate = D.players.find(q => q !== p && q.downed); if (mate && !p.downed) return [mate.x, mate.y, 'mate'];
    if (!rm.cleared) { const e = G.nearestEnemy(p.x, p.y); if (!e) return null; const a = Math.atan2(p.y - e.y, p.x - e.x) + 0.5; return [e.x + Math.cos(a) * 170, e.y + Math.sin(a) * 170, 'foe']; }
    const it = rm.items.find(x => !x.gone && !(x.by && x.by.includes(p.id)) && (C.tries.get(x) || 0) < 200 && (C.tries.get(rm) || 0) < 500); if (it) return [it.x, it.y + 4, 'item', it];
    if (rm.portal) return [rm.portal.x, rm.portal.y, 'portal'];
    if (C.dirRoom !== rm || !C.dir) { C.dir = bfs(); C.dirRoom = rm; } const k = C.dir; if (!k) return null;
    const cx = rm.w / 2, cy = rm.h / 2, off = k === 'n' || k === 's' ? Math.abs(p.x - cx) > 30 : Math.abs(p.y - cy) > 30;
    if (off) return [k === 'e' ? rm.w - 75 : k === 'w' ? 75 : cx, k === 's' ? rm.h - 75 : k === 'n' ? 75 : cy, 'line'];
    return [k === 'e' ? rm.w + 30 : k === 'w' ? -30 : cx, k === 's' ? rm.h + 30 : k === 'n' ? -30 : cy, 'door'];
  };
  C.tries = new WeakMap(); C.was = {}; C.gotOut = '';

  // ---- moods: how the "person" behaves for the next second or few
  const KEYS = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'ShiftLeft', 'ShiftRight', 'KeyE', 'KeyF', 'KeyQ', 'KeyV', 'KeyK', 'KeyL', 'Slash', 'Period', 'Comma', 'Enter', 'NumpadEnter', 'Numpad0', 'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit7', 'Digit8', 'Digit9', 'Digit0', 'Tab', 'KeyZ', 'KeyM', 'KeyP', 'Escape', 'ControlLeft', 'KeyB', 'KeyY'];
  const MOODS = { play: 10 / C.wild, mash: 2, holdall: 1.2, idle: 0.3, greedy: 2.5, jitter: 1 };
  const weigh = (T, w) => { let s = 0; for (const k in T) s += w(T[k]); let x = R() * s; for (const k in T) if ((x -= w(T[k])) <= 0) return k; };
  const pickMood = () => { C.mood = weigh(MOODS, v => v); C.moodT = 0.5 + R() * 4; releaseAll(); note('mood ' + C.mood); };
  const drive = (p, mx, my, o) => {                     // puts one player's wishes on whichever device they hold right now
    const n = D.players.length, L = live(), i = p.id, padOf = n === 1 ? L[0] : L.length >= 2 ? L[i] : L.length === 1 && i === 1 ? L[0] : null, kbm = i === 0;
    if (padOf && (!kbm || C.likePad)) {
      padOf.axes[0] = mx; padOf.axes[1] = my; if (padOf.axes.length > 2) { padOf.axes[2] = o.stick != null ? Math.cos(o.stick) : 0; padOf.axes[3] = o.stick != null ? Math.sin(o.stick) : 0; }
      btn(padOf, 7, o.fire); btn(padOf, 5, o.alt); btn(padOf, 0, o.dash); btn(padOf, 2, o.use); btn(padOf, 3, o.gadget); for (let b = 12; b < 16; b++) btn(padOf, b, 0); if (o.slot) btn(padOf, 12 + ri(0, 3), 1); return;
    }
    const M = kbm ? ['KeyW', 'KeyS', 'KeyA', 'KeyD'] : ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'], w = [my < -0.35, my > 0.35, mx < -0.35, mx > 0.35];
    M.forEach((k, j) => { if (w[j] && !C.held[k]) kd(k); else if (!w[j] && C.held[k]) ku(k); });
    if (kbm) { if (!!o.fire !== !!C.fireDn) { C.fireDn = !!o.fire; me(o.fire ? 'mousedown' : 'mouseup', D.mouse.x, D.mouse.y); } if (o.aim) me('mousemove', o.aim[0] - G.cam.x, o.aim[1] - G.cam.y); }
    const T = kbm ? { alt: 'KeyE', dash: 'Space', use: 'KeyF', melee: 'KeyV', gadget: 'KeyQ', slot: 'Digit' + ri(1, 4) } : { alt: 'Comma', dash: 'Period', use: 'Enter', melee: 'KeyK', gadget: 'KeyL', slot: 'Digit' + of([7, 8, 9, 0]) };
    if (!kbm) { if (o.fire && !C.held.Slash) kd('Slash'); else if (!o.fire && C.held.Slash) ku('Slash'); }
    for (const k of ['alt', 'use']) if (o[k] && !C.held[T[k]]) kd(T[k]); else if (!o[k] && C.held[T[k]]) ku(T[k]);
    for (const k of ['dash', 'melee', 'gadget', 'slot']) if (o[k]) tap(T[k]);
  };
  const human = p => {
    const g = goal(p), st = C.stuck[p.id] = C.stuck[p.id] || { x: p.x, y: p.y, t: 0, slide: 0, side: 1 }; let mx = 0, my = 0;
    if (g) { const d = Math.hypot(g[0] - p.x, g[1] - p.y); if (d > 6) { mx = (g[0] - p.x) / d; my = (g[1] - p.y) / d; } if (g[2] === 'item' && d < 40) for (const k of [g[3], D.room]) C.tries.set(k, (C.tries.get(k) || 0) + 1); }
    if (Math.hypot(p.x - st.x, p.y - st.y) > 26) { st.x = p.x; st.y = p.y; st.t = 0; } else st.t += 1 / 60;
    if (st.t > 0.5 && g && g[2] !== 'item' && st.slide <= 0) { st.slide = 0.4 + R() * 0.9; st.side = chance(0.5) ? 1 : -1; } if (st.slide > 0) { st.slide -= 1 / 60; [mx, my] = [-my * st.side + mx * 0.2, mx * st.side + my * 0.2]; }
    const e = G.nearestEnemy(p.x, p.y), near = g && Math.hypot(g[0] - p.x, g[1] - p.y) < 45;
    drive(p, mx, my, { fire: !!e && chance(0.97), alt: !!e && chance(0.3), dash: chance(e ? 0.02 : 0.012) || st.t > 0.4 && chance(0.05), use: g && g[2] === 'mate' ? near : g && g[2] === 'item' && near && C.steps % 12 < 6, melee: !!e && chance(0.03), gadget: !!e && chance(0.004), slot: chance(0.004), aim: chance(0.05) ? [p.x + ri(-200, 200), p.y + ri(-200, 200)] : null, stick: e && chance(0.5) ? Math.atan2(e.y - p.y, e.x - p.x) : null });
  };
  const mash = heavy => {
    for (let i = 0, n = heavy ? 4 : ri(1, 3); i < n; i++) { const k = of(KEYS), esc = k === 'Escape' || k === 'KeyP'; if (esc && !chance(0.12)) continue; if (C.held[k] && chance(0.6)) ku(k); else { kd(k); if (esc || chance(0.4)) ku(k); note('key ' + k); } }
    if (chance(0.25)) me(of(['mousedown', 'mouseup', 'mousemove', 'mousemove']), R() * 960, R() * 640, ri(0, 2));
    for (const P of live()) { if (chance(0.3)) { const b = ri(0, 16); if (!(b === 9 || b === 8) || chance(0.15)) { btn(P, b, chance(0.5)); note('pad' + P.index + ' b' + b); } } if (chance(0.1)) for (let a = 0; a < P.axes.length; a++) P.axes[a] = R() * 2 - 1; }
  };

  // ---- scripts: small deliberate sequences, one entry per frame. A step may return false to be asked again next frame.
  const push = (...f) => C.script.push(...f), wait = n => { for (let i = 0; i < n; i++) push(() => {}); };
  const choose = (id, n) => {
    push(() => {
      const it = S.menu && S.menu.items; if (!it || !it.length) return false;
      const i = it.findIndex(x => x.id === id && (n == null || x.n === n)); if (i < 0) { note('no menu item ' + id + ' on ' + S.screen); return; }
      if (S.menuSel !== i) { tap(S.menuSel < i ? 'ArrowDown' : 'ArrowUp'); return false; }
      note('choose ' + id + (n ? ' ' + n : '')); const r = it[i].rect;
      if (r && chance(0.3)) { const x = r.x + r.w / 2, y = r.y + r.h / 2; me('mousemove', x, y); me('mousedown', x, y); me('mouseup', x, y); } else tap('Enter');
    }); wait(2);
  };
  const toPause = () => { push(() => { if (S.screen === 'map') tap('Escape'); }); push(() => { if (S.screen !== 'play') return; note('pause'); const P = live()[0]; if (P && chance(0.4)) { btn(P, 9, 1); C.script.splice(1, 0, () => btn(P, 9, 0)); } else tap('Escape'); }); wait(2); };
  const toTitle = () => { if (inRun() || S.screen === 'map') { toPause(); choose('savequit'); } wait(1); push(() => { if (S.screen === 'terminal') tap('Escape'); }); wait(2); };
  const inRun = () => ['play', 'pause', 'map'].includes(S.screen);
  const escIf = scr => push(() => { if (S.screen === scr) tap('Escape'); });
  const ACT = {
    pauseResume: [4, () => { toPause(); wait(ri(0, 20)); choose('resume'); }],
    save: [4, () => { if (!inRun()) return; toPause(); choose('save'); if (chance(0.3)) choose('save'); if (chance(0.8)) choose('resume'); }],
    quitAndContinue: [2, () => { if (!inRun()) return; toPause(); choose('savequit'); wait(ri(0, 8)); if (chance(0.3)) choose('players'); choose(chance(0.7) ? 'continue' : 'begin'); }],
    quitAndLoad: [2.5, () => { if (inRun() || S.screen === 'map') { toPause(); choose('savequit'); } choose('load'); }],
    otherGame: [2, () => { toTitle(); choose('go'); choose('file', ri(1, 3)); wait(ri(0, 6)); push(() => { if (S.screen === 'scene') tap('Escape'); }); wait(2); choose(of(['continue', 'begin', 'load'])); }],
    deleteGame: [0.5, () => { const n = ri(1, 3); toTitle(); choose('go'); choose('fileDel'); choose('file', n); if (chance(0.7)) choose('file', n); if (chance(0.7)) choose('file', ri(1, 3)); }],
    abandon: [0.7, () => { if (!inRun()) return; toPause(); choose('abandon'); }],
    locker: [3, () => { if (S.screen === 'play') toPause(); choose('locker'); for (let i = ri(1, 14); i--;) push(() => { if (S.screen === 'locker') tap(of(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowRight', 'KeyQ', 'KeyE', 'Enter'])); }); escIf('locker'); wait(1); if (chance(0.8)) escIf('pause'); }],
    options: [2, () => { if (S.screen === 'play') toPause(); choose('options'); for (let i = ri(1, 16); i--;) push(() => { if (S.screen === 'options') tap(of(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter'])); }); escIf('options'); wait(1); escIf('pause'); }],
    plug: [3, () => { const i = ri(0, 3); if (C.pads[i] && chance(0.7)) { if (chance(0.5)) C.pads[i].connected = false; C.pads[i] = null; note('unplug ' + i); dispatchEvent(new Event('gamepaddisconnected')); } else { C.pads[i] = mkPad(i); note('plug ' + i); C.likePad = chance(0.7); dispatchEvent(new Event('gamepadconnected')); } }],
    swapPads: [1, () => { C.pads.reverse(); C.pads.forEach((p, i) => { if (p) p.index = i; }); note('pads swapped'); }],
    resize: [2, () => { const [w, h] = of([[1280, 720], [1920, 1080], [3440, 1440], [1024, 768], [320, 240], [200, 1200], [2400, 120], [1, 1], [0, 0], [960, 640], [641, 479], [90, 90]]); resize(w, h, of([1, 1, 1.25, 1.5, 2, 3])); C.sizeT = C.t; }],
    blur: [1.5, () => { note('focus lost'); dispatchEvent(new Event('blur')); C.fireDn = false; wait(ri(0, 40)); push(() => dispatchEvent(new Event('focus'))); }],
    hidden: [1, () => { note('tab hidden'); const h = v => { Object.defineProperty(document, 'hidden', { value: v, configurable: true }); Object.defineProperty(document, 'visibilityState', { value: v ? 'hidden' : 'visible', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }; h(true); push(() => { C.now += 1000 * ri(1, 4000); h(false); note('tab back'); }); }],
    lag: [2, () => { C.lagT = 0.5 + R() * 4; C.lag = of([0.033, 0.12, 0.7, 'mix', 'mix', 0.002, 0]); note('frame times ' + C.lag); }],
    hurt: [1.2, () => { if (S.screen !== 'play') return; const p = of(D.players); p.inv = 0; const n = chance(0.4) ? 9999 : 40; note('hit of ' + n + ' on P' + (p.id + 1)); G.hurtPlayer(p, n); }],
    gift: [2, () => {
      if (S.screen !== 'play') return; const p = of(D.players), rm = D.room, kind = of(['weapon', 'weapon', 'consumable', 'consumable', 'relic', 'graft', 'recon', 'heal']); const it = { kind, x: p.x + ri(-20, 20), y: p.y + ri(-20, 20), malign: chance(0.3), resolved: true };
      if (kind === 'weapon') { const id = of(Object.keys(G.WEAPONS)); it.wpn = { id, grade: ri(1, 4), alt: of(Object.keys(G.ALTS)), traits: Object.keys(G.TRAITS).filter(t => { const w = G.TRAITS[t].weapons; return (!w || w.includes(id)) && chance(0.3); }).slice(0, 4) }; }
      else if (kind === 'consumable') it.id = of(Object.keys(G.CONSUMABLES)); else if (kind === 'relic') it.id = of(Object.keys(G.RELICS)); else if (kind === 'graft') it.id = of(Object.keys(G.GRAFTS));
      rm.items.push(it); p.echoes += 80; note('gift ' + kind + ' ' + (it.id || it.wpn && it.wpn.id || '')); for (let i = ri(2, 24); i--;) push(() => { tap('KeyF'); tap('Enter'); for (const P of live()) btn(P, 2, C.steps % 2); });
    }],
    disk: [0.4, () => { C.diskFull = true; note('disk full'); C.diskT = 3; }],
    unload: [0.5, () => { note('window closing event'); dispatchEvent(new Event('beforeunload')); }],
    summon: [0.8, () => { if (S.screen === 'play' && D.room.type === 'combat' && !D.room.cleared && G.enemies.length < 14) { note('extra monsters'); for (let i = 0; i < 6; i++) { const s = G.findSpawn(200); G.spawnEnemy(of(Object.keys(G.ENEMIES)), s.x, s.y, { elite: chance(0.4) }); } } }],
    boss: [0.5, () => { if (S.screen !== 'play' || !settle()) return; const b = [...D.run.map.rooms.values()].find(r => r.type === 'boss'); if (b && b !== D.room) { note('jump to boss'); D.enterRoom(b, { n: 's', s: 'n', e: 'w', w: 'e' }[Object.keys(b.doors).find(k => b.doors[k])]); } }],
    deeper: [0.6, () => { if (S.screen === 'play' && settle()) { const f = ri(0, 2); note('jump to floor ' + (f + 1)); D.startFloor(f); } }],
    menuMash: [1, () => { if (S.screen === 'play') toPause(); for (let i = ri(5, 40); i--;) push(() => { const k = of(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', 'Enter', 'Escape', 'KeyQ', 'KeyF']); note('menu ' + S.screen + ' ' + k); tap(k); if (chance(0.2)) { const x = R() * 960, y = R() * 640; me('mousemove', x, y); me('mousedown', x, y); me('mouseup', x, y); } }); }],
  };
  // the big map: open it, push it around, jump to a cleared room (or try one that is not allowed), and do something rude while the jump is on its way
  const settle = () => { for (const p of D.players) { p.x = G.W / 2; p.y = G.H / 2; } for (let i = 0; i < 45 && S.screen === 'play'; i++) D.step(1 / 60); return S.screen === 'play'; };      // let a door fade finish before a helper moves everybody: no player could do that
  ACT.map = [9, () => {
    if (S.screen !== 'play') return;
    if (chance(0.85) && (D.room.type !== 'boss' || D.room.cleared)) { for (const r of D.run.map.rooms.values()) if (r !== D.room && r.type !== 'boss' && chance(0.7)) r.visited = r.seen = r.cleared = true; if (!D.room.cleared && D.room.waves) { D.room.waveIdx = D.room.waves.length - 1; D.enemies.length = 0; } wait(4); note('helper: quiet floor'); }
    push(() => { if (S.screen === 'play') openIt(); }); }];
  const openIt = () => { const P = live()[0]; if (P && P.buttons.length > 17 && chance(0.5)) { btn(P, 17, 1); push(() => btn(P, 17, 0)); } else tap('KeyM');
    wait(1); for (let i = ri(0, 25); i--;) push(() => { if (S.screen !== 'map') return; const k = of(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE']); if (chance(0.5)) kd(k); else ku(k); if (P) { P.axes[0] = R() * 2 - 1; P.axes[1] = R() * 2 - 1; if (P.axes.length > 3) P.axes[2] = R() * 2 - 1; } if (chance(0.1)) { const x = R() * 960, y = R() * 640; me('mousemove', x, y); me('mousedown', x, y); me('mouseup', x, y); } });
    push(() => { releaseAll(); if (S.screen !== 'map' || !D.run) return; const rs = [...D.run.map.rooms.values()].filter(r => r !== D.room && (r.cleared && r.visited || chance(0.1))); if (rs.length) { const r = of(rs); S.map.sel = S.map.to = { gx: r.gx, gy: r.gy }; C.jump = { r, left: JSON.stringify(D.room.items.filter(i => !i.gone).map(i => i.kind + i.id)), from: D.room }; note('map: jump to ' + r.type + ' ' + r.name); } tap('Enter'); });
    push(() => { const j = C.jump; C.jump = null; if (S.screen !== 'play' || !j) return; C.done.jumps = (C.done.jumps || 0) + 1; if (j.left !== JSON.stringify(j.from.items.filter(i => !i.gone).map(i => i.kind + i.id))) bad('items lost by a jump', j.left); if (chance(0.5)) act(of(['pauseResume', 'quitAndContinue', 'save', 'quitAndLoad', 'locker', 'otherGame', 'plug', 'blur', 'hurt', 'map'])); });
    wait(2); push(() => { if (S.screen === 'map') tap(of(['KeyM', 'Escape'])); }); };
  ACT.bossMove = [3, () => { if (S.screen !== 'play' || !settle()) return; D.startFloor(ri(0, 2)); note('straight to a boss, floor ' + (D.run.floor + 1)); const b = [...D.run.map.rooms.values()].find(r => r.type === 'boss'); D.enterRoom(b, { n: 's', s: 'n', e: 'w', w: 'e' }[Object.keys(b.doors).find(k => b.doors[k])]); const e = G.enemies[0]; if (e) e.hp = e.maxHp * of([0.9, 0.6, 0.3]); }];
  const act = name => { C.done.actions[name] = (C.done.actions[name] || 0) + 1; ACT[name][1](); };
  Object.assign(C, { note, bad, state, act, ACT, choose, push, wait, tap, kd, ku, me, btn, mkPad, resize, releaseAll, toPause });

  // ---- checks
  const SKIP = ['def', 'owner', 'tgt', 'near', 'p', 'target', 'from', 'host', 'mate'];
  const finite = (o, what, depth = 0) => { for (const k in o) { const v = o[k]; if (typeof v === 'number') { if (!isFinite(v)) bad(`${what}.${k} is ${v}`, what + '.' + k); } else if (depth < 1 && v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Element) && !SKIP.includes(k)) finite(v, what + '.' + k, depth + 1); } };
  const inRect = (x, y, r, m) => x > r.x + m && x < r.x + r.w - m && y > r.y + m && y < r.y + r.h - m;
  const hold = (key, on, sec, msg, dt) => { const h = C.hold; if (!on) { h[key] = 0; return; } h[key] = (h[key] || 0) + dt; if (h[key] > sec) { bad(key, typeof msg === 'function' ? msg() : msg || ''); h[key] = -1e9; } };
  const check = dt => {
    for (const e of D.errs) if (!(C.brokenSaves && /resumeRun/.test(e)) && !/save failed|QuotaExceeded/.test(e)) bad('error: ' + e.split('\n')[0], e);
    if (C.prevScreen !== S.screen) { if (S.screen === 'dead') C.done.deaths++; if (S.screen === 'win') C.done.wins++; C.prevScreen = S.screen; C.done.screens[S.screen] = (C.done.screens[S.screen] || 0) + 1; C.scrT = 0; } C.scrT += dt;
    if (C.wrongGame) { bad('one game writes into another', C.wrongGame); C.wrongGame = null; }
    if (S.screen === 'saves' && D.fileInfo) C.empty = [1, 2, 3].filter(n => n !== D.file && !D.fileInfo(n));
    if (D.file !== C.lastFile) {        // a game nobody has played yet must start with nothing
      const f = G.save.feats || {}, has = [G.save.vestige, G.save.wins, ...Object.values(G.save.up || {}), ...Object.values(G.save.prof || {}), ...Object.keys(f.own || {}), ...Object.keys(f.done || {})].filter(Boolean);
      if (C.lastFile && (C.empty || []).includes(D.file) && has.length) bad('a new game starts with things from another', 'game ' + D.file + ': ' + has.slice(0, 9)); C.lastFile = D.file; C.done.games = (C.done.games || 0) + 1;
    }
    finite(G.cam, 'cam'); finite(D.mouse, 'mouse');
    const inPlay = S.screen === 'play';
    hold('SOFT-LOCK: cannot leave screen ' + S.screen, !inPlay && !['title', 'terminal'].includes(S.screen) && C.scrT > 90, 1, 'over 90 s on it', dt);
    const run = D.run, rm = D.room; if (rm && !(rm.pickups && rm.obstacles)) return bad('a half-loaded room is left behind', JSON.stringify(rm).slice(0, 300)); if (!run || !rm) return;
    if (run !== C.lastRun) { C.lastRun = run; C.done.loops++; } if (rm !== C.lastRoom) { C.lastRoom = rm; C.done.rooms++; C.dir = null; }
    for (const p of D.players) {
      const who = 'P' + (p.id + 1); finite(p, who); if (p.w) finite(p.w, 'gun');
      if (p.stats) for (const k in p.stats) if (p.stats[k] < 0) bad('negative stat ' + k, k + '=' + p.stats[k]);
      if (!inPlay) continue;
      const mem = C.was[p.id], walled = (p.x < 20 || p.x > G.W - 20) && Math.abs(p.y - G.H / 2) > 60 || (p.y < 20 || p.y > G.H - 20) && Math.abs(p.x - G.W / 2) > 60;      // remember how a player got into a wall
      if (walled && mem && !mem.walled) C.gotOut = `${who} went from ${mem.at} (moving ${mem.v}, dash ${mem.dash}, vault ${mem.vault}, down ${mem.down}) to ${p.x.toFixed(0)},${p.y.toFixed(0)} in one step of ${dt.toFixed(3)}s; partner ${D.players.filter(q => q !== p).map(q => `${q.x.toFixed(0)},${q.y.toFixed(0)} down ${q.downed}`)}; view ${G.cam.x.toFixed(0)},${G.cam.y.toFixed(0)}`;
      C.was[p.id] = { walled, at: p.x.toFixed(0) + ',' + p.y.toFixed(0), v: p.vx.toFixed(0) + ',' + p.vy.toFixed(0), dash: p.dashT.toFixed(2), vault: !!p.vault, down: p.downed };
      hold('player outside the room ' + who, p.x < -30 || p.y < -30 || p.x > G.W + 30 || p.y > G.H + 30, 0.4, () => `${p.x | 0},${p.y | 0} room ${G.W}x${G.H}. ${C.gotOut}`, dt);
      hold('player inside the outer wall, not in a doorway ' + who, (p.x < 40 || p.x > G.W - 40) && Math.abs(p.y - G.H / 2) > 60 || (p.y < 40 || p.y > G.H - 40) && Math.abs(p.x - G.W / 2) > 60, 0.7, () => `${p.x | 0},${p.y | 0} room ${G.W}x${G.H}. ${C.gotOut}`, dt);
      hold('player inside a block ' + who, !p.vault && rm.obstacles.some(o => inRect(p.x, p.y, o, 1)), 0.7, () => `${p.x | 0},${p.y | 0} downed=${p.downed}`, dt);
      hold('alive with no health ' + who, p.hp <= 0 && !p.downed, 0.3, '', dt);
      if (p.hp > p.maxHp + 0.5) bad('more health than the maximum', p.hp + '/' + p.maxHp);
      if (p.trail.length > 200) bad('dash trail grows', p.trail.length);
      if (p.gadgets.length !== 4) bad('gadget slots', JSON.stringify(p.gadgets)); if (p.heat > 1.01) bad('heat over 1', p.heat);
      hold('overheat never ends ' + who, !!p.oh && !p.downed, 6, () => JSON.stringify(p.oh), dt); hold('vault never ends ' + who, !!p.vault && !p.downed, 2, () => JSON.stringify(p.vault), dt);
    }
    if (inPlay && D.players.length > 1 && D.players[0].color === D.players[1].color) bad('both players have the same color', D.players[0].color);
    if (D.players.length !== (run.coop ? 2 : 1)) bad('player count does not match the loop', D.players.length);
    for (const e of G.enemies) { finite(e, 'enemy ' + e.type); if (inPlay && (e.x < 0 || e.y < 0 || e.x > G.W || e.y > G.H)) bad('enemy outside: ' + e.type, `${e.x},${e.y}`); if (e.hp > e.maxHp * 1.01) bad('enemy health above max: ' + e.type, e.hp + '/' + e.maxHp); }
    for (const b of G.ebul) finite(b, 'enemy bullet', 1); for (const b of G.pbul) finite(b, 'player bullet', 1); for (const k of rm.pickups) finite(k, 'pickup');
    for (const [k, n, max] of [['enemies', G.enemies.length, 40], ['enemy bullets', G.ebul.length, 1501], ['player bullets', G.pbul.length, 900], ['pickups', rm.pickups.length, 400], ['effects', G.fx.length, 300], ['items in the room', rm.items.filter(i => !i.gone).length, 40], ['items kept, used up ones too', rm.items.length, 200], ['page timers', C.timers.length, 60], ['page elements', document.getElementsByTagName('*').length, 60]]) { C.top[k] = Math.max(C.top[k] || 0, n); if (n > max) bad('too many ' + k, n); }
    if (!inPlay) return;
    hold('SOFT-LOCK: nothing left to fight, doors closed', !rm.cleared && !G.enemies.length, 5, '', dt);
    hold('SOFT-LOCK: everybody down, nothing happens', D.players.every(p => p.downed), 3, '', dt);
    hold('cleared room with closed doors', rm.cleared && !rm.doorsOpen, 1, '', dt);
    hold('SOFT-LOCK: standing in a doorway and nothing happens', rm.doorsOpen && D.players.some(p => !p.downed && (p.x < 0 || p.y < 0 || p.x > G.W || p.y > G.H)), 2.5, () => JSON.stringify({ doors: rm.doors, at: [rm.gx, rm.gy] }), dt);
    if (run.map.rooms.get(rm.gx + ',' + rm.gy) !== rm) bad("the current room is not on this floor's map", `${rm.gx},${rm.gy} ${rm.type}`);
    hold('monsters that will not appear', G.enemies.length > 0 && G.enemies.every(e => e.spawnT > 0), 8, () => JSON.stringify(G.enemies.map(e => [e.type, e.spawnT])), dt);
  };
  const helper = () => {                                 // keeps things moving when the bot is too clumsy to
    if (S.screen !== 'play') return; const rm = D.room; if (!rm || !rm.doors) return;
    if (C.steps % 25 === 0 && G.enemies.length) { const e = of(G.enemies); if (!(e.spawnT > 0)) G.damageEnemy(e, e.isBoss ? e.maxHp * 0.012 : 14 * D.run.diff.hp, of(D.players)); }
    if (C.steps % 30 === 0) for (const p of D.players) if (!p.downed && p.hp < p.maxHp * 0.3 && chance(0.5)) G.heal(p, 40);
    if (rm !== C.hr) { C.hr = rm; C.hrT = 0; } C.hrT += 1 / 60; if (C.hrT < 60) return; C.hrT = 0;
    if (!rm.cleared) { note('helper clears the room'); for (const e of [...G.enemies]) { e.invuln = false; e.spawnT = 0; G.damageEnemy(e, 1e9, D.players[0]); } }
    else if (rm.portal) { note('helper uses the portal'); for (const p of D.players) { p.x = rm.portal.x; p.y = rm.portal.y; } }
    else { const k = bfs(), n = k && D.run.map.rooms.get((rm.gx + DIR[k][0]) + ',' + (rm.gy + DIR[k][1])); note('helper opens the way ' + k); if (n) D.enterRoom(n, k); }
  };
  const timed = (kind, f) => { const a = C.realNow(); f(); const ms = C.realNow() - a, L = C.frames[kind]; if (L.length < 8 || ms > L[L.length - 1].ms) { L.push({ ms: Math.round(ms), t: +C.t.toFixed(1), at: S.screen + (D.room ? '/' + D.room.type + '/e' + G.enemies.length + '/b' + G.ebul.length : ''), win: innerWidth + 'x' + innerHeight + '@' + devicePixelRatio }); L.sort((x, y) => y.ms - x.ms); L.length = Math.min(L.length, 8); } C[kind + 'Sum'] = (C[kind + 'Sum'] || 0) + ms; C[kind + 'N'] = (C[kind + 'N'] || 0) + 1; };

  C.tick = () => {
    C.steps++;
    if (C.script.length) { const f = C.script[0], r = f(); if (!(r === false && (f.n = (f.n || 0) + 1) < 90)) C.script.splice(C.script.indexOf(f), 1); }
    else if (chance(S.screen === 'play' ? 0.006 * C.wild : 0.03)) act(weigh(ACT, a => a[0]));
    else if (S.screen === 'play') {
      if ((C.moodT -= 1 / 60) <= 0) pickMood();
      if (C.mood === 'play' || C.mood === 'greedy') for (const p of D.players) human(p);
      else if (C.mood === 'mash') mash();
      else if (C.mood === 'holdall') { if (chance(0.2)) for (const k of KEYS) if (k !== 'Escape' && k !== 'KeyP') kd(k, C.held[k]); for (const P of live()) P.buttons.forEach((_, i) => { if (i < 8 || i > 9) btn(P, i, 1); }); mash(true); }
      else if (C.mood === 'jitter') for (const p of D.players) drive(p, chance(0.5) ? 1 : -1, chance(0.5) ? 1 : -1, { fire: chance(0.5), dash: chance(0.3), use: chance(0.5), melee: chance(0.3), alt: chance(0.5), slot: chance(0.1), aim: [R() * G.W, R() * G.H] });
      if (C.mood === 'greedy' && chance(0.2)) { tap('KeyF'); tap('Enter'); }
      const big = G.enemies.find(e => e.isBoss && !e.dead), move = big && big.cur && big.cur.label;      // in the middle of a boss's special move
      if (['bell', 'replay', 'burrow', 'strikes'].includes(move) && chance(0.03)) { C.done.moves = C.done.moves || {}; C.done.moves[move] = (C.done.moves[move] || 0) + 1; note('in the middle of ' + move); act(of(['pauseResume', 'quitAndContinue', 'save', 'quitAndLoad', 'locker', 'map', 'plug', 'hurt', 'gift', 'otherGame', 'summon'])); }
      const p = D.players[0], rm = D.room;               // the worst moments: in a doorway, mid-vault, just hurt, on the portal
      if (p && (p.x < 6 || p.y < 6 || p.x > G.W - 6 || p.y > G.H - 6 || p.vault || p.hurtT > 0.8 || rm.portal && rm.portal.t > 1 && Math.hypot(p.x - rm.portal.x, p.y - rm.portal.y) < 40) && chance(0.05 * C.wild)) act(of(['pauseResume', 'quitAndContinue', 'save', 'quitAndLoad', 'menuMash', 'locker', 'otherGame']));
    } else {
      if (S.screen === 'bench' && S.bench && C.scrT > 1 && C.steps % 6 === 0) {        // couch play: sit down, wander to Ready, press it (while the random keys below keep interfering)
        for (const P of live()) for (let i = 0; i < 16; i++) btn(P, i, 0);
        if (C.steps % 12 === 0) for (const dev of [...live().map(P => P.index), 'kbm', 'kb2']) {
          const y = S.bench.bays.find(x => x.dev === dev), full = S.bench.bays.every(x => x.dev != null && !x.lost); if (y ? y.ready : full) continue;
          const ok = !y || y.sel === y.items.length - 1, P = live().find(q => q.index === dev);
          if (P) btn(P, ok ? 0 : 13, 1); else if (dev === 'kbm') tap(ok ? 'Space' : 'KeyS'); else if (!y) tap('KeyL'); else tap(ok ? 'Enter' : 'ArrowDown');
        }
      }
      if (C.scrT > 0.6 && chance(S.screen === 'bench' ? 0.01 : 0.12)) { const g = { title: 'go', terminal: chance(0.6) ? 'begin' : 'continue', pause: 'resume' }[S.screen]; if (g && chance(0.5)) choose(g); else { const k = of(['Enter', 'Enter', 'Escape', 'ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'KeyF', 'Space', 'KeyQ']); note('menu ' + S.screen + ' ' + k); tap(k); } }
      if (C.scrT > 25 && C.steps % 30 === 0) { const k = C.steps % 60 ? 'Escape' : 'Enter'; note('way out ' + S.screen + ' ' + k); tap(k); }
    }
    helper();
    let dt = 1 / 60; if (C.lagT > 0) { C.lagT -= 1 / 60; dt = C.lag === 'mix' ? of([0.001, 0.004, 0.016, 0.05, 0.2, 1.5]) : C.lag; } else if (chance(0.002)) dt = -0.004;
    if (C.diskT > 0 && (C.diskT -= 1 / 60) <= 0) { C.diskFull = false; note('disk fine again'); }
    if (C.sizeT != null && C.t - C.sizeT > 1.5) { C.sizeT = null; resize(960, 640, 1); }
    C.now += dt * 1000; C.t += dt > 0 && dt < 0.033 ? Math.max(dt, 0.002) : 1 / 60;
    for (const t of C.timers.slice()) if (t.at <= C.now) { if (t.every) t.at = C.now + t.every; else C.timers = C.timers.filter(x => x !== t); try { t.f(...t.a); } catch (e) { bad('timer error: ' + e.message, e.stack); } }
    // mostly bare steps; a full drawn frame now and then, and always when the screen just changed
    const drawIt = C.steps % 45 === 0 || S.screen !== C.drawnAs || C.sizeT != null && C.steps % 20 === 0;
    if (drawIt) { C.drawnAs = S.screen; const f = C.raf; C.raf = null; timed('draw', () => { try { f(C.now); } catch (e) { bad('frame error: ' + e.message, e.stack); } }); if (!C.raf) { bad('the game loop stopped', 'no new frame was asked for'); C.raf = f; } }
    else timed('step', () => { try { D.step(Math.min(0.033, dt)); } catch (e) { D.errs.add(String(e.stack)); bad('step error: ' + e.message, e.stack); } });
    check(Math.max(0, Math.min(0.033, dt)));
  };
  C.sample = () => { if (window.gc) gc(); let n = 0, px = 0; C.canvases = C.canvases.filter(w => { const c = w.deref(); if (!c) return false; n++; px += c.width * c.height; return true; }); C.samples.push({ t: Math.round(C.t), canvases: n, made: C.made, MB: Math.round(px * 4 / 1e6), heap: Math.round((performance.memory || {}).usedJSHeapSize / 1e5) / 10, save: C.writes.max, key: C.writes.key }); };
  S.coop = coop; G.save.players = coop ? 2 : 1;
  if (chance(0.5)) C.pads[0] = mkPad(0); if (chance(0.4)) C.pads[1] = mkPad(1); C.likePad = chance(0.5);
}

if (require.main !== module) module.exports = { before, setup };
else (async () => {
  const b = await chromium.launch({ args: ['--js-flags=--expose-gc', '--enable-precise-memory-info'] });
  const p = await b.newPage({ viewport: { width: 960, height: 640 } }); const outside = new Set(); let dead = false;
  p.on('console', m => { const s = m.text(); if (s.startsWith('CHAOS')) console.log(s); else if (m.type() === 'error' && !/ERR_|fonts\.google/.test(s)) outside.add(s.slice(0, 500)); });
  p.on('pageerror', e => outside.add('PAGEERR ' + e.stack)); p.on('crash', () => { dead = true; });
  const saveKind = SEED % 3, desktop = SEED % 2 === 1;
  await p.addInitScript(before, [SEED, saveKind, desktop]); await p.goto('file://' + GAME, { waitUntil: 'load' });
  await p.evaluate(setup, [SEED, COOP, !!process.env.CHAOS_VERBOSE]);
  const t0 = Date.now(); let shown = 0, st = { t: 0 }, nextSample = 0, found = 0;
  const show = async () => {
    const L = await p.evaluate(n => CHAOS.problems.slice(n), shown); shown += L.length;
    for (const q of L) {
      found++; console.log(`\nPROBLEM ${q.kind}\n  seed ${SEED} coop ${COOP ? 1 : 0} at ${q.t}s\n  ${q.msg.replace(/\n/g, '\n  ')}\n  last: ${q.last.join(' | ')}\n  state: ${JSON.stringify(q.state)}`);
      if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await p.evaluate(() => { try { G._dbg.render(); } catch (e) {} }); await p.screenshot({ path: path.join(SHOTS, `s${SEED}c${COOP ? 1 : 0}-${found}.png`) }).catch(() => {}); }
    }
  };
  const orHang = (job, ms) => { let k; return Promise.race([job, new Promise((_, no) => { k = setTimeout(() => no(new Error('the game hangs: nothing for ' + ms / 1000 + ' s')), ms); })]).finally(() => clearTimeout(k)); };
  try {
    do {
      st = await orHang(p.evaluate(end => { const C = CHAOS, a = C.realNow(); while (C.t < end && C.realNow() - a < 1500) C.tick(); return { t: C.t }; }, SECS), 40000);
      await show(); if (st.t >= nextSample) { nextSample = st.t + Math.max(30, SECS / 8); await p.evaluate(() => CHAOS.sample()); }
    } while (st.t < SECS && !dead);
    await p.evaluate(() => CHAOS.sample());
  } catch (e) { console.log('PROBLEM ' + (dead ? 'the page crashed' : e.message), 'seed', SEED, 'coop', COOP ? 1 : 0, 'after', st.t); await b.close().catch(() => {}); process.exit(1); }
  if (!shown) for (const s of outside) if (/PAGEERR/.test(s) || saveKind !== 2 && !/save failed|QuotaExceeded/.test(s)) { found++; console.log('CONSOLE', s); }
  const r = await p.evaluate(() => { const C = CHAOS; return { seen: C.seen, done: C.done, top: C.top, samples: C.samples, stepMs: +(C.stepSum / C.stepN).toFixed(2), drawMs: +(C.drawSum / C.drawN).toFixed(1), slowStep: C.frames.step.slice(0, 3), slowDraw: C.frames.draw.slice(0, 3) }; });
  console.log(`\nseed ${SEED} coop ${COOP ? 1 : 0}: ${found ? found + ' PROBLEMS' : 'ok'} in ${Math.round(st.t)}s of play (${Math.round((Date.now() - t0) / 1000)}s real), save kind ${saveKind}${desktop ? ', desktop storage' : ''}`);
  console.log(JSON.stringify(r)); await b.close(); process.exit(found ? 1 : 0);
})();
