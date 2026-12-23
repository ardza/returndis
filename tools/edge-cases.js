// Things that once broke the game: walls on slow frames, door fades, dying while a room clears, damaged saves, colours after a co-op load.
//   node tools/edge-cases.js
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 960, height: 640 } }), bad = [];
  p.on('pageerror', e => bad.push(e.message)); await p.goto('file://' + require('path').join(__dirname, '../index.html')); await p.waitForTimeout(700);
  const out = await p.evaluate(async () => {
    window.requestAnimationFrame = () => 0; const d = G._dbg, S = d.S, P = d.players, fails = [], ok = (n, c, x) => { if (!c) fails.push(x === undefined ? n : n + ' ' + JSON.stringify(x)); }, wait = () => new Promise(r => setTimeout(r, 20));
    S.introT = 0; const press = id => { S.menu = null; d.step(1 / 60); const i = S.menu.items.findIndex(x => x.id === id); if (i < 0) { fails.push('no entry ' + id); return; } S.menuSel = S.menu.sel = i; d.pressed.Enter = true; d.step(1 / 60); };
    // 1. every corner between a block and the outer wall, at 30 frames a second
    S.coop = false; d.newRun(); let out = 0, tries = 0, doors = 0;
    for (const r of [...G.run.map.rooms.values()]) {
      d.enterRoom(r, null); const q = P[0], T = 40;
      for (let k = 0; k < 60; k++) { const o = r.obstacles[k % Math.max(1, r.obstacles.length)] || { x: 200, y: 200, w: 50, h: 50 }, a = Math.random() * 6.283; q.vault = null; q.x = [o.x - q.r, o.x + o.w + q.r, o.x + o.w / 2][k % 3]; q.y = Math.random() < 0.5 ? T + q.r + Math.random() * 40 : r.h - T - q.r - Math.random() * 40;
        d.collidePlayer(q); for (let j = 0; j < 8; j++) { q.x += Math.cos(a) * 26; q.y += Math.sin(a) * 26; d.collidePlayer(q); tries++; const dw = Math.min(Math.abs(q.x - r.w / 2), Math.abs(q.y - r.h / 2)); if ((q.x < T || q.y < T || q.x > r.w - T || q.y > r.h - T) && dw > 80) out++; } }
      if (r.doorsOpen) for (const [n, dx, dy] of [['n', 0, -1], ['s', 0, 1], ['w', -1, 0], ['e', 1, 0]]) if (r.doors[n]) { q.x = r.w / 2 + dx * (r.w / 2 - 60); q.y = r.h / 2 + dy * (r.h / 2 - 60); for (let j = 0; j < 12; j++) { q.x += dx * 5; q.y += dy * 5; d.collidePlayer(q); } const through = dx < 0 ? q.x < 40 : dx > 0 ? q.x > r.w - 40 : dy < 0 ? q.y < 40 : q.y > r.h - 40; if (through) doors++; else fails.push('door closed ' + n); }
    }
    ok('nobody outside', out === 0, { out, tries }); ok('doors tried', doors > 0);
    // 2. a door fade does not reach into the next loop
    d.newRun(); const r0 = G.room, n = Object.keys(r0.doors).find(k => r0.doors[k]); r0.doorsOpen = true; P[0].x = n === 'w' ? 6 : n === 'e' ? r0.w - 6 : r0.w / 2; P[0].y = n === 'n' ? 6 : n === 's' ? r0.h - 6 : r0.h / 2; d.step(1 / 60);
    d.newRun(); const at = G.room; for (let i = 0; i < 60; i++) d.step(1 / 60); ok('fade stays in its loop', G.room === at && [...G.run.map.rooms.values()].includes(G.room));
    // 3. dying in the moment a room clears
    d.newRun(); d.clearRoom(false); d.die(); await wait(); ok('no dead loop saved', !d.peekRun());
    // 4. colours after loading a co-op loop
    S.coop = true; d.save.looks[0].color = 0; d.save.looks[1].color = 1; d.newRun(); d.saveRun(); S.coop = false; d.save.looks[0].color = 1; d.toTerminal(); ok('co-op loop loads', d.resumeRun()); ok('two colours', P.length === 2 && P[0].color !== P[1].color, P.map(q => q.color));
    // 5. a loop that cannot be loaded does not block the next one
    d.saveRun(); const key = Object.keys(localStorage).find(k => { try { const v = JSON.parse(localStorage[k]); return v && v.rooms; } catch (e) { return false; } }), v = JSON.parse(localStorage[key]); v.rooms = v.rooms.map(q => ({ gx: q.gx, gy: q.gy })); localStorage[key] = JSON.stringify(v);
    ok('refused', !d.resumeRun()); d.errs.clear ? d.errs.clear() : 0; d.newRun(); ok('next loop starts', !!G.room && S.screen === 'play');
    // 6. nonsense in a readable save
    d.fillSave({ up: null, prof: null, banked: 5, loops: 'x', vestige: null, p2: { up: 3, prof: null, vestige: 'a' }, story: null }); d.toTerminal(); d.step(1 / 60); d.newRun(); d.die(); ok('repaired', d.save.loops === 1 && d.save.vestige >= 0 && typeof d.save.p2.up === 'object');
    // 7. used items leave the room
    d.newRun(); for (let i = 0; i < 30; i++) G.room.items.push({ kind: 'heal', x: 9, y: 9, gone: true }); d.step(1 / 60); ok('used items leave', !G.room.items.some(i => i.gone));
    return { fails, tries, doors, errs: [...d.errs].slice(0, 4) };
  });
  console.log(JSON.stringify(out)); await b.close(); process.exit(out.fails.length || out.errs.length || bad.length ? (console.log(bad), 1) : 0);
})();
