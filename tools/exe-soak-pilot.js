// Autopilot for the long .exe test (tools/exe-soak.js puts this into the game page over the DevTools protocol).
// It plays in real time with the game's own frame loop, through two simulated controllers (a DualSense and an Xbox pad),
// the way a person would: menus with the D-pad and Cross, moving with the left stick, R2 to fire, R1/L2 alt-fire, Cross dash,
// Square to pick things up, revive and melee, Triangle and the D-pad for gadgets.
// A quiet helper keeps it moving, so 20 minutes cover all three floors and their bosses: it weakens monsters a little every
// second, heals now and then (unless the driver wants deaths), and skips ahead to the boss when a floor takes too long.
// Everything it does is counted, so the report can say how much was "real" play.
// It also measures every frame (requestAnimationFrame intervals) and keeps the game's own error list.
// Never throws into the game: every step is wrapped.
(() => {
  'use strict';
  if (window.AP) return;
  const now = () => performance.now();
  const AP = window.AP = {
    v: 1, id: Math.random().toString(36).slice(2, 8), fresh: true, started: now(), mode: { coop: false, mortal: false, floorBudget: 200, want: null, file: 1, run: false },   // waits until the driver says how to play
    pads: [null, null], frames: null, events: [], stalls: [], errs: [], seenErrs: new Set(),
    stats: { rooms: 0, floors: {}, bosses: 0, bossKills: 0, deaths: 0, wins: 0, loops: 0, items: 0, revives: 0, screens: {},
      help: { weaken: 0, heal: 0, bossJump: 0, unstick: 0, clearFight: 0, portal: 0, screenRescue: 0 } },
  };
  const ev = (s) => { AP.events.push([Math.round((now() - AP.started) / 1000), s]); if (AP.events.length > 400) AP.events.splice(0, 100); };
  AP.ev = ev;

  // ---------------------------------------------------------------- controllers
  const mkPad = (i) => ({
    index: i, connected: true, mapping: 'standard', timestamp: 0,
    id: i === 0 ? 'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)' : 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)',
    axes: [0, 0, 0, 0], buttons: Array.from({ length: 18 }, () => ({ pressed: false, value: 0, touched: false })),
  });
  try {
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [AP.pads[0], AP.pads[1], null, null] });
  } catch (e) { ev('could not fake the controllers: ' + e.message); }
  const setPads = (n) => {
    for (let i = 0; i < 2; i++) {
      if (i < n && !AP.pads[i]) { AP.pads[i] = mkPad(i); ev('controller ' + (i + 1) + ' plugged in'); try { dispatchEvent(new Event('gamepadconnected')); } catch (e) {} }
      if (i >= n && AP.pads[i]) { AP.pads[i] = null; ev('controller ' + (i + 1) + ' unplugged'); try { dispatchEvent(new Event('gamepaddisconnected')); } catch (e) {} }
    }
  };
  const btn = (P, i, on) => { if (P && P.buttons[i]) { P.buttons[i].pressed = !!on; P.buttons[i].value = on ? 1 : 0; P.buttons[i].touched = !!on; } };
  const clearPad = (P) => { if (!P) return; P.axes.fill(0); for (let i = 0; i < P.buttons.length; i++) btn(P, i, 0); };
  // a press the game sees as exactly one edge: down for 2 frames, then up, then a short rest
  const pulses = [];
  const pulse = (padIdx, b) => { if (!pulses.some((q) => q.pad === padIdx)) pulses.push({ pad: padIdx, b, f: 0 }); };
  const runPulses = () => {
    for (let i = pulses.length - 1; i >= 0; i--) {
      const q = pulses[i], P = AP.pads[q.pad]; q.f++;
      if (q.f <= 2) btn(P, q.b, 1);
      if (q.f > 9) pulses.splice(i, 1);
    }
  };
  const busy = (padIdx) => pulses.some((q) => q.pad === padIdx);

  // ---------------------------------------------------------------- frame times
  const BUCKETS = [17, 25, 34, 50, 100, 250, 1000, Infinity];
  AP.resetFrames = () => { AP.frames = { n: 0, sum: 0, max: 0, hist: BUCKETS.map(() => 0), from: now() }; };
  AP.resetFrames();
  let last = 0;
  const recordFrame = (t) => {
    if (!last) { last = t; return; }
    const d = t - last; last = t;
    if (AP.mode.noFrames) return;            // the driver is minimising or resizing the window on purpose
    const F = AP.frames; F.n++; F.sum += d; if (d > F.max) F.max = d;
    F.hist[BUCKETS.findIndex((b) => d <= b)]++;
    if (d > 250 && AP.stalls.length < 80) {
      const D = window.G && G._dbg, S = D && D.S;
      AP.stalls.push({ at: Math.round((now() - AP.started) / 1000), ms: Math.round(d), screen: S && S.screen, room: D && D.room ? D.room.type + ' ' + (D.room.name || '') : '', enemies: window.G && G.enemies ? G.enemies.length : 0, bullets: window.G && G.ebul ? G.ebul.length : 0 });
    }
  };

  // ---------------------------------------------------------------- helpers into the game
  const DIR = { n: [0, -1], s: [0, 1], e: [1, 0], w: [-1, 0] };
  const OPP = { n: 's', s: 'n', e: 'w', w: 'e' };
  const R = Math.random;
  let roomT = 0, floorT = 0, screenT = 0, lastScreen = '', lastRoom = null, lastRun = null, lastFloorKey = '', menuCool = 0, helpT = 0;
  const tries = new WeakMap();
  const stuck = {};
  const items = () => { const D = G._dbg; return (D.S.menu && D.S.menu.items) || (D.buildMenu && D.buildMenu().items) || []; };
  // move the menu cursor with the D-pad to an item, then press Cross
  const choose = (id, n) => {
    const D = G._dbg, S = D.S, it = items(); if (!it.length || busy(0) || menuCool > 0) return false;
    const i = it.findIndex((x) => x.id === id && (n == null || x.n === n)); if (i < 0) return false;
    if (S.menuSel !== i) pulse(0, S.menuSel < i ? 13 : 12); else { pulse(0, 0); ev('menu ' + S.screen + ': ' + id + (n ? ' ' + n : '')); }
    menuCool = 0.12; return true;
  };
  const bfs = () => {
    const D = G._dbg, run = D.run, rm = D.room, q = [[rm, null]], seen = new Set([rm]); let boss = null, open = null;
    while (q.length) {
      const [r, f] = q.shift();
      if (!r.visited) { if (r.type !== 'boss') open = open || f; else boss = boss || f; continue; }
      for (const k in DIR) if (r.doors && r.doors[k]) { const nb = run.map.rooms.get((r.gx + DIR[k][0]) + ',' + (r.gy + DIR[k][1])); if (nb && !seen.has(nb)) { seen.add(nb); q.push([nb, f || k]); } }
    }
    if (open || boss) return (AP.mode.floorBudget && floorT > AP.mode.floorBudget && boss) ? boss : open || boss;
    const ks = Object.keys(DIR).filter((k) => rm.doors && rm.doors[k]); return ks[Math.floor(R() * ks.length)] || null;
  };
  let dir = null, dirRoom = null;
  const goal = (p) => {
    const D = G._dbg, rm = D.room, mate = D.players.find((q) => q !== p && q.downed);
    if (mate && !p.downed) return [mate.x, mate.y, 'mate'];
    if (!rm.cleared) { const e = G.nearestEnemy(p.x, p.y); if (!e) return null; const a = Math.atan2(p.y - e.y, p.x - e.x) + 0.6; return [e.x + Math.cos(a) * 190, e.y + Math.sin(a) * 190, 'foe']; }
    const it = rm.items && rm.items.find((x) => !x.gone && !(x.by && x.by.includes(p.id)) && (tries.get(x) || 0) < 150);
    if (it && roomT < 25) return [it.x, it.y + 4, 'item', it];
    if (rm.portal) return [rm.portal.x, rm.portal.y, 'portal'];
    if (dirRoom !== rm || !dir) { dir = bfs(); dirRoom = rm; }
    const k = dir; if (!k) return null;
    const cx = rm.w / 2, cy = rm.h / 2, off = k === 'n' || k === 's' ? Math.abs(p.x - cx) > 30 : Math.abs(p.y - cy) > 30;
    if (off) return [k === 'e' ? rm.w - 80 : k === 'w' ? 80 : cx, k === 's' ? rm.h - 80 : k === 'n' ? 80 : cy, 'line'];
    return [k === 'e' ? rm.w + 40 : k === 'w' ? -40 : cx, k === 's' ? rm.h + 40 : k === 'n' ? -40 : cy, 'door'];
  };
  const play = (p, dt) => {
    const D = G._dbg, P = AP.pads[D.players.length === 1 ? 0 : p.id]; if (!P) return;
    const g = goal(p), st = stuck[p.id] = stuck[p.id] || { x: p.x, y: p.y, t: 0, slide: 0, side: 1 };
    let mx = 0, my = 0;
    if (g) { const d = Math.hypot(g[0] - p.x, g[1] - p.y); if (d > 8) { mx = (g[0] - p.x) / d; my = (g[1] - p.y) / d; } if (g[2] === 'item' && d < 40) tries.set(g[3], (tries.get(g[3]) || 0) + 1); }
    if (Math.hypot(p.x - st.x, p.y - st.y) > 26) { st.x = p.x; st.y = p.y; st.t = 0; } else st.t += dt;
    if (st.t > 0.6 && g && g[2] !== 'item' && st.slide <= 0) { st.slide = 0.4 + R() * 0.9; st.side = R() < 0.5 ? 1 : -1; }
    if (st.slide > 0) { st.slide -= dt; [mx, my] = [-my * st.side + mx * 0.2, mx * st.side + my * 0.2]; }
    const e = G.nearestEnemy(p.x, p.y), near = g && Math.hypot(g[0] - p.x, g[1] - p.y) < 45, f = AP.frame;
    P.axes[0] = mx; P.axes[1] = my;
    if (e && R() < 0.3) { const a = Math.atan2(e.y - p.y, e.x - p.x); P.axes[2] = Math.cos(a); P.axes[3] = Math.sin(a); }
    if (e) btn(P, 7, 1);                                           // R2: fire (aim is automatic while firing)
    if (e && f % 140 < 20) btn(P, f % 280 < 140 ? 5 : 6, 1);      // R1 / L2: alt-fire now and then
    if (st.t > 0.5 && R() < 0.06 || e && R() < 0.01) pulse(P.index, 0);   // Cross: dash / vault
    if (g && (g[2] === 'mate' && near)) btn(P, 2, 1);              // Square held: revive
    else if (g && g[2] === 'item' && near && f % 14 === 0) { pulse(P.index, 2); AP.stats.items++; }   // Square: pick up
    else if (e && Math.hypot(e.x - p.x, e.y - p.y) < 70 && R() < 0.05) pulse(P.index, 2);           // Square: melee
    if (e && R() < 0.003) pulse(P.index, 3);                       // Triangle: first gadget
    if (e && R() < 0.002) pulse(P.index, 12 + Math.floor(R() * 4)); // D-pad: a gadget slot
  };

  // ---------------------------------------------------------------- the quiet helper
  const help = (dt) => {
    const D = G._dbg, rm = D.room, H = AP.stats.help; helpT += dt;
    if (helpT >= 1) {
      helpT = 0;
      for (const e of G.enemies) {
        if (e.dead || e.spawnT > 0 || !(e.hp > 0)) continue;
        const frac = e.isBoss ? 0.012 : 0.06; G.damageEnemy(e, Math.max(1, e.maxHp * frac), D.players[0]); H.weaken++;
      }
      if (!AP.mode.mortal) for (const p of D.players) if (!p.downed && p.hp < p.maxHp * 0.35) { p.hp = Math.round(p.maxHp * 0.7); H.heal++; }
    }
    // a floor that takes too long: go to its boss (only from a quiet room, as a player using the map could)
    const boss = [...D.run.map.rooms.values()].find((r) => r.type === 'boss');
    if (AP.mode.floorBudget && floorT > AP.mode.floorBudget && rm.cleared && rm.type !== 'boss' && boss && !boss.cleared && roomT > 2) {
      const k = Object.keys(boss.doors || {}).find((q) => boss.doors[q]);
      ev('helper: floor ' + (D.run.floor + 1) + ' took ' + Math.round(floorT) + ' s, going to its boss'); H.bossJump++;
      for (const p of D.players) { p.x = rm.w / 2; p.y = rm.h / 2; }
      D.enterRoom(boss, k ? OPP[k] : 's'); roomT = 0; return;
    }
    if (!rm.cleared && roomT > (rm.type === 'boss' ? 240 : 120)) { ev('helper: fight in ' + rm.type + ' lasted ' + Math.round(roomT) + ' s, ending it'); H.clearFight++; for (const e of G.enemies) if (!e.dead) G.damageEnemy(e, e.hp + 1, D.players[0]); roomT = rm.type === 'boss' ? 200 : 90; }
    if (rm.cleared && roomT > 50) {
      const g = goal(D.players[0]);
      if (g && g[2] !== 'item') { ev('helper: stuck for ' + Math.round(roomT) + ' s in a cleared ' + rm.type + ' room, moving to ' + g[2]); H.unstick++; for (const p of D.players) { p.x = Math.max(20, Math.min(rm.w - 20, g[0])); p.y = Math.max(20, Math.min(rm.h - 20, g[1])); } if (g[2] === 'portal') H.portal++; roomT = 35; }
      else roomT = 35;
    }
  };

  // ---------------------------------------------------------------- one frame
  const tick = (dt) => {
    const D = G._dbg, S = D.S, M = AP.mode;
    for (const e of D.errs) if (!AP.seenErrs.has(e)) { AP.seenErrs.add(e); AP.errs.push({ at: Math.round((now() - AP.started) / 1000), e: String(e).slice(0, 1500) }); }
    if (!M.run) { AP.pads.forEach(clearPad); runPulses(); return; }
    menuCool -= dt;
    if (S.screen !== lastScreen) { AP.stats.screens[S.screen] = (AP.stats.screens[S.screen] || 0) + 1; if (S.screen === 'dead') AP.stats.deaths++; if (S.screen === 'win') AP.stats.wins++; ev('screen ' + lastScreen + ' -> ' + S.screen); lastScreen = S.screen; screenT = 0; } else screenT += dt;
    if (D.run && D.run !== lastRun) { lastRun = D.run; AP.stats.loops++; floorT = 0; ev('loop ' + D.run.loop + (D.run.coop ? ' (couch play)' : ' (solo)')); }
    if (D.room && D.room !== lastRoom) { lastRoom = D.room; roomT = 0; AP.stats.rooms++; if (D.room.type === 'boss') { AP.stats.bosses++; ev('boss room, floor ' + (D.run.floor + 1)); } }
    if (D.run) { const fk = D.run.loop + ':' + D.run.floor; if (fk !== lastFloorKey) { lastFloorKey = fk; floorT = 0; AP.stats.floors[D.run.floor + 1] = (AP.stats.floors[D.run.floor + 1] || 0) + 1; ev('floor ' + (D.run.floor + 1)); } }
    // controllers: one for solo, two for couch play; only changed in the menus, as a person would
    const want = M.coop ? 2 : 1;
    if (['title', 'terminal', 'saves', 'bench'].includes(S.screen)) setPads(want); else if (!AP.pads[0]) setPads(1);
    AP.pads.forEach((P) => { clearPad(P); if (P) P.timestamp = now(); });
    if (S.screen === 'play') {
      roomT += dt; floorT += dt;
      if (D.room && D.room.type === 'boss' && D.room.cleared && !D.room._apKilled) { D.room._apKilled = 1; AP.stats.bossKills++; ev('boss beaten, floor ' + (D.run.floor + 1)); }
      if (M.want === 'quit') { pulse(0, 9); }                      // Options: pause, then "Quit to menu"
      else { for (const p of D.players) if (!p.downed) play(p, dt); help(dt); }
    } else if (S.screen === 'pause') {
      if (M.want === 'quit') choose('savequit'); else choose('resume');
    } else if ((S.screen === 'title' || S.screen === 'terminal') && M.want === 'quit') {
      M.want = null; M.run = false; ev('back in the menu; waiting for the driver');
    } else if (S.screen === 'title') {
      if (!!S.coop !== !!M.coop) choose('players'); else choose('go');
    } else if (S.screen === 'saves') {
      choose('file', M.file || 1);
    } else if (S.screen === 'terminal') {
      const it = items();
      if (!!S.coop !== !!M.coop) choose('players');
      else if (M.want === 'continue' && it.some((x) => x.id === 'continue')) { if (choose('continue')) M.want = 'continued'; }
      else choose('begin');
    } else if (S.screen === 'dead' || S.screen === 'win') {
      if (S.t > 2) pulse(0, 0);
    } else if (S.screen === 'bench') {                               // couch play: both step up, now and then change something, then Ready
      const B = S.bench; if (!busy(0) && !busy(1) && menuCool <= 0 && B) { menuCool = 0.25; for (const k of [0, 1]) if (AP.pads[k]) { const b = B.bays.find((x) => x.dev === AP.pads[k].index); if (!b) pulse(k, 0); else if (!b.ready) pulse(k, b.sel === b.items.length - 1 ? 0 : R() < 0.3 && b.sel < 4 ? 15 : 13); } }
    } else if (S.screen === 'options') choose('optBack');
    else if (S.screen === 'locker') choose('lockBack');
    else if (S.screen === 'map') pulse(0, 1);
    else if (screenT > 1.5) pulse(0, 0);                          // scene, log, codex, achievements: Cross
    // a screen nobody gets out of is a finding; then the helper gets the game going again
    if (S.screen !== 'play' && screenT > 45) {
      ev('STUCK on ' + S.screen + ' for 45 s; helper goes to the terminal'); AP.stats.help.screenRescue++;
      AP.stuckScreens = (AP.stuckScreens || []).concat([S.screen]); screenT = 0;
      try { if (S.screen === 'pause') S.screen = 'play'; else D.toTerminal(); } catch (e) { ev('rescue failed: ' + e.message); }
    }
    runPulses();
  };

  AP.status = () => {
    const D = window.G && G._dbg; if (!D) return { ready: false };
    const S = D.S, F = AP.frames, r = D.run, rm = D.room;
    return {
      ready: true, fresh: !!AP.fresh, t: Math.round((now() - AP.started) / 1000), raw: AP.frame || 0, st: +(+S.t || 0).toFixed(2), screen: S.screen, coop: !!S.coop, file: D.file,
      loop: r && r.loop, floor: r ? r.floor + 1 : null, room: rm ? rm.type + ' ' + (rm.name || '') : null, roomKey: rm ? rm.gx + ',' + rm.gy : null, cleared: rm ? !!rm.cleared : null,
      enemies: G.enemies ? G.enemies.filter((e) => !e.dead).length : 0, boss: G.enemies ? G.enemies.some((e) => e.isBoss && !e.dead) : false,
      players: D.players.map((p) => ({ hp: Math.round(p.hp), max: p.maxHp, down: !!p.downed, gun: p.weapon && p.weapon.id })),
      save: G.save ? { loops: G.save.loops, kills: G.save.kills, deaths: G.save.deaths, wins: G.save.wins } : null,
      frames: { n: F.n, avg: F.n ? +(F.sum / F.n).toFixed(1) : 0, max: Math.round(F.max), hist: F.hist }, stats: AP.stats, errs: AP.errs.length,
      win: innerWidth + 'x' + innerHeight, light: G.light && G.light.level, mode: AP.mode,
    };
  };

  const loop = (t) => {
    requestAnimationFrame(loop);
    recordFrame(t);
    AP.frame = (AP.frame || 0) + 1;
    const dt = Math.min(0.1, Math.max(0, (t - (AP.lastT || t)) / 1000)); AP.lastT = t;
    if (!window.G || !G._dbg || !G._dbg.S) return;
    try { tick(dt); } catch (e) { if ((AP.pilotErrs = (AP.pilotErrs || 0) + 1) < 20) ev('pilot error: ' + (e && e.stack || e)); }
  };
  requestAnimationFrame(loop);
})();
