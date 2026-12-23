// Couch play controllers, blocks and saved fights:
//   everybody keeps their own controller when one drops out or another is plugged in, and the game pauses;
//   nobody is ever held inside a block, also on slow frames; loading never puts anyone in a block;
//   a loop saved in the middle of a fight starts that fight over without paying twice.
//   node tools/pads.js
const { chromium } = require('playwright'), path = require('path'), url = 'file://' + path.join(__dirname, '../index.html');
(async () => {
  const b = await chromium.launch(), errs = [], fails = [];
  const open = async () => { const p = await b.newPage({ viewport: { width: 640, height: 400 } }); p.on('pageerror', e => errs.push(e.message));
    await p.addInitScript(() => { window.PADS = []; window.mk = i => ({ index: i, connected: true, id: 'DualSense', mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 18 }, () => ({ pressed: false, value: 0 })) }); navigator.getGamepads = () => window.PADS; window.requestAnimationFrame = () => 0; });
    await p.goto(url); await p.waitForFunction(() => window.G && G._dbg); return p; };
  const seats = async () => { const p = await open(); fails.push(...await p.evaluate(() => {
    const D = G._dbg, S = D.S, bad = [], two = () => { S.coop = true; D.newRun(); for (let i = 0; i < 90; i++) D.step(1 / 60); S.screen = 'play'; };
    const drives = k => { const was = D.players.map(q => q.x); D.run.story = 0; PADS.forEach(g => g.axes[0] = 0); const g = PADS.find(q => q.index === k); g.axes[0] = 1; for (let i = 0; i < 12; i++) { S.screen = 'play'; D.players.forEach(q => { q.hp = 100; q.downed = false; }); D.step(1 / 60); } g.axes[0] = 0;
      const d = D.players.map((q, i) => Math.abs(q.x - was[i])); for (let i = 0; i < 20; i++) D.step(1 / 60); return d[0] > 12 && d[1] < 12 ? 0 : d[1] > 12 && d[0] < 12 ? 1 : 'both or none ' + d.map(Math.round); };
    const is = (got, want, msg) => { if (got !== want) bad.push(msg + ': ' + got); }, tick = () => { S.screen = 'play'; D.step(1 / 60); };
    PADS = [mk(0), mk(1)]; D.step(1 / 60); two(); is(drives(0), 0, 'two pads, first'); is(drives(1), 1, 'two pads, second');
    PADS = [mk(0)]; tick(); is(S.screen, 'pause', 'losing pad 2 did not pause'); is(drives(0), 0, 'pad 2 lost, first pad');
    PADS = [mk(0), mk(1)]; tick(); is(drives(1), 1, 'pad 2 back'); is(drives(0), 0, 'pad 2 back, first pad');
    PADS = [mk(1)]; tick(); is(S.screen, 'pause', 'losing pad 1 did not pause'); is(drives(1), 1, 'pad 1 lost, second pad');
    PADS = [mk(1), mk(2)]; tick(); is(drives(2), 0, 'a different pad for player 1'); is(drives(1), 1, 'a different pad for player 1, second pad');
    D.toTerminal(); PADS = [mk(0)]; D.step(1 / 60); two(); is(drives(0), 1, 'one pad'); PADS = [mk(0), mk(1)]; tick(); is(drives(0), 1, 'one pad, another plugged in'); is(drives(1), 0, 'the new pad');
    D.toTerminal(); PADS = [mk(0)]; D.step(1 / 60); S.coop = false; D.newRun(); for (let i = 0; i < 90; i++) D.step(1 / 60); S.screen = 'play'; PADS[0].axes[0] = 1; for (let i = 0; i < 5; i++) D.step(1 / 60); PADS = []; tick(); is(S.screen, 'pause', 'alone: losing the pad did not pause');
    return bad; })); await p.close(); };
  const walls = async (coop, fps, seed) => { const p = await open(); const r = await p.evaluate(([coop, fps, seed]) => {
    const D = G._dbg, S = D.S; let a = seed; const rnd = () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t ^= t + Math.imul(t ^ t >>> 7, 61 | t); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
    PADS = [mk(0), mk(1)]; D.step(1 / 60); S.coop = coop; D.newRun(); let held = 0, longest = 0, frames = 0, run = [0, 0]; const t0 = performance.now(), dt = 1 / fps;
    for (let f = 0; performance.now() - t0 < 14000; f++) {
      if (f % 12 === 0) { S.screen = 'play'; const fl = f / 12 % 3; D.startFloor(fl); }
      const rooms = [...D.run.map.rooms.values()].filter(q => q.type === 'combat'); const r0 = rooms[Math.floor(rnd() * rooms.length)]; r0.cleared = true; D.enterRoom(r0, null); for (let i = 0; i < 60; i++) D.step(1 / 60);
      for (let i = 0; i < 20 * fps; i++) { S.screen = 'play'; PADS.forEach(g => { if (rnd() < 0.06) { const t = rnd() * 6.283; g.axes[0] = Math.cos(t); g.axes[1] = Math.sin(t); } const q = rnd() < 0.15; g.buttons[0] = { pressed: q, value: +q }; });
        const was = D.room; D.step(dt); if (D.room !== was) break; frames++;
        D.players.forEach((q, k) => { q.hp = q.maxHp; q.downed = false; const inB = !q.vault && !(q.landT > 0) && G.inObstacle(q.x, q.y, 0) && q.x > 40 && q.y > 40 && q.x < G.W - 40 && q.y < G.H - 40; if (inB) { held++; run[k]++; longest = Math.max(longest, run[k]); } else run[k] = 0; }); } }
    return { coop, fps, min: +(frames * dt / 60).toFixed(1), held, longest }; }, [coop, fps, seed]); console.log('walls', JSON.stringify(r)); if (r.longest > 2) fails.push('held in a block for ' + r.longest + ' frames at ' + fps + ' fps'); await p.close(); };
  const saves = async () => { const p = await open(); const r = await p.evaluate(() => {
    const D = G._dbg, S = D.S, bad = []; let loads = 0, inside = 0; S.coop = true; D.newRun();
    for (let f = 0; f < 3; f++) for (let n = 0; n < 5; n++) { D.startFloor(f); for (const q of [...D.run.map.rooms.values()]) { if (q.type === 'boss') continue; q.cleared = true; D.enterRoom(q, null); D.saveRun(); if (!D.resumeRun()) { bad.push('did not load'); continue; } loads++; if (D.players.some(o => G.inObstacle(o.x, o.y, 9))) inside++; } }
    if (inside) bad.push(inside + ' of ' + loads + ' loads began inside a block');
    D.startFloor(0); const c = [...D.run.map.rooms.values()].find(q => q.type === 'combat'); D.enterRoom(c, 'n'); const e0 = D.players[0].echoes; let e = [];
    for (let i = 0; i < 4; i++) { S.screen = 'play'; D.players.forEach(q => { q.echoes += 15; }); D.run.kills += 3; D.saveRun(); D.resumeRun(); e.push(D.players[0].echoes - e0); }
    if (e.some(Boolean)) bad.push('a fight paid again after loading: ' + e); return { loads, inside, bad }; }); console.log('saves', JSON.stringify(r)); fails.push(...r.bad); await p.close(); };
  await Promise.all([seats(), walls(false, 30, 5), walls(true, 30, 9), saves()]);
  console.log(JSON.stringify({ fails, errs: [...new Set(errs)] })); await b.close(); process.exit(fails.length || errs.length ? 1 : 0);
})();
