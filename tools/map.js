// The big map: opens from the touchpad or M, sticks move and turn it, jumps only to cleared rooms and never during a fight.
//   node tools/map.js
const { chromium } = require('playwright');
const SHOTS = require('path').join(__dirname, '../shots/'); require('fs').mkdirSync(SHOTS, { recursive: true });
(async () => {
  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 960, height: 640 }, deviceScaleFactor: 2 }), bad = [];
  p.on('pageerror', e => bad.push(e.message)); await p.goto('file://' + require('path').join(__dirname, '../index.html')); await p.waitForTimeout(700);
  const out = await p.evaluate(() => {
    window.requestAnimationFrame = () => 0; const d = G._dbg, S = d.S, P = d.players, fails = [], ok = (n, c, x) => { if (!c) fails.push(x === undefined ? n : n + ' ' + JSON.stringify(x)); };
    let held = [], ax = [0, 0, 0, 0]; const pad = k => ({ connected: true, index: k, id: 'DualSense', axes: k ? [0, 0, 0, 0] : ax, buttons: Array.from({ length: 18 }, (_, j) => ({ pressed: !k && held.includes(j), value: !k && held.includes(j) ? 1 : 0 })) }); navigator.getGamepads = () => [pad(0), pad(1)];
    const tick = (n = 1) => { for (let i = 0; i < n; i++) d.step(1 / 60); }, tap = j => { held = [j]; tick(); held = []; tick(); };
    S.introT = 0; S.coop = true; d.newRun(); tick(5);
    const rooms = [...G.run.map.rooms.values()], start = G.room; for (const r of rooms) if (r !== start) { r.seen = true; if (r.type !== 'boss' && r.type !== 'combat') r.seen = true; }
    const near = rooms.filter(r => r !== start && r.type !== 'boss').slice(0, 4); for (const r of near) { d.enterRoom(r, null); r.cleared = r.doorsOpen = true; d.enemies.length = 0; } d.enterRoom(start, null);
    start.cleared = start.doorsOpen = true; d.enemies.length = 0;
    tap(17); ok('touchpad opens it', S.screen === 'map'); const time = G.run.time; tick(30); ok('the game waits', G.run.time === time); d.render();
    const x0 = S.map.view.x, y0 = S.map.view.y; ax = [1, 0, 0, 0]; tick(12); ok('left stick moves', Math.hypot(S.map.view.x - x0, S.map.view.y - y0) > 0.1); ax = [0, 0, 1, 0]; const yaw = S.map.view.yaw; tick(20); ok('right stick turns', Math.abs(S.map.view.yaw - yaw) > 0.2); ax = [0, 0, 0, 0]; tick(20);
    tap(17); ok('touchpad closes it', S.screen === 'play');
    const go = r => { tap(17); S.map.sel = { gx: r.gx, gy: r.gy }; S.map.view.x = r.gx; S.map.view.y = r.gy; tick(20); d.render(); tap(0); tick(60); };
    go(near[0]); ok('jumps to a cleared room', G.room === near[0] && S.screen === 'play'); ok('both players came', P.every(q => q.x > 40 && q.x < G.room.w - 40 && q.y > 40 && q.y < G.room.h - 40) && Math.hypot(P[0].x - P[1].x, P[0].y - P[1].y) < 160);
    const un = rooms.find(r => !r.cleared); go(un); ok('not to an uncleared room', G.room === near[0] && S.screen === 'map'); tap(17);
    G.room.doorsOpen = false; go(near[1]); ok('not during a fight', G.room === near[0] && S.screen === 'map'); tap(1); ok('Circle closes it', S.screen === 'play'); G.room.doorsOpen = true;
    P[1].downed = true; tap(17); S.map.sel = { gx: start.gx, gy: start.gy }; S.map.view.x = start.gx; S.map.view.y = start.gy; tick(5); tap(0); ok('not while a partner is down', S.screen === 'map'); tap(17); P[1].downed = false;
    d.pressed.KeyM = true; tick(); ok('M opens it', S.screen === 'map'); S.map.view.yaw = 0.6; S.map.view.x = near[0].gx; tick(20); d.render(); return { fails, errs: [...d.errs].slice(0, 4) };
  });
  await p.screenshot({ path: SHOTS + 'map.png' }); console.log(JSON.stringify(out)); await b.close(); process.exit(out.fails.length || out.errs.length || bad.length ? (console.log(bad), 1) : 0);
})();
