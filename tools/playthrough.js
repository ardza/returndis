// Automated full-loop playthrough at high speed. usage: node tools/playthrough.js <coop 0|1> <runs> <seconds per run, default 50> <escapes so far, default 0; 1 or more opens the Cold Shift>
const { chromium } = require('playwright');
const coop = process.argv[2] === '1', runs = +(process.argv[3] || 2), limit = +(process.argv[4] || 50) * 1000, wins = +(process.argv[5] || 0);
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 960, height: 640 } });
  p.on('console', m => { if (m.type() === 'error') console.log('ERR', m.text().slice(0, 600)); }); p.on('pageerror', e => console.log('PAGEERR', e.stack));
  await p.goto('file://' + require('path').join(__dirname, '../index.html'), { waitUntil: 'domcontentloaded' }); await p.waitForTimeout(500);
  await p.evaluate(() => { window.requestAnimationFrame = () => 0; });
  for (let r = 0; r < runs; r++) {
    await p.evaluate(([coop, wins]) => { const d = G._dbg; d.S.coop = coop; G.save.wins = wins; d.newRun(); window.B = { t: 0, plan: null, rooms: 0, maxB: 0, maxE: 0, bad: 0, ms: 0, n: 0, log: [] }; }, [coop, wins]);
    const t0 = Date.now(); let st;
    while (Date.now() - t0 < limit) {
      st = await p.evaluate(() => {
        const d = G._dbg, B = window.B, D = { n: [0, -1], s: [0, 1], e: [1, 0], w: [-1, 0] };
        if (d.S.screen === 'log') { d.pressed.Enter = true; d.step(1 / 60); for (let k = 0; k < 40 && d.S.screen === 'log'; k++) { d.pressed.Enter = true; d.step(1 / 60); } B.logs = (B.logs || 0) + 1; }
        for (let i = 0; i < 240 && d.S.screen === 'play'; i++) {
          const run = d.run, rm = d.room; B.t++;
          for (const q of d.players) { if (q.hp < q.maxHp * .5 && !q.downed) q.hp = q.maxHp; if (B.t % 900 === 0) { q.inv = 0; G.hurtPlayer(q, 5); } }
          const e = G.nearestEnemy(d.players[0].x, d.players[0].y);
          for (const k of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyE']) d.keys[k] = false;
          d.mouse.down = false;
          if (e) { d.mouse.x = e.x - d.cam.x; d.mouse.y = e.y - d.cam.y; d.mouse.down = true; d.mouse.moved = true; d.keys.KeyE = true;
            if (B.t % 47 === 0) d.pressed.ShiftLeft = true; for (const q of d.players) if (q.vault && q.vault.t < 0.02) { B.v = B.v || {}; B.v[q.vault.style] = (B.v[q.vault.style] || 0) + 1; } if (B.t % 61 === 0) d.pressed.KeyV = true; if (B.t % 300 === 0) d.pressed.KeyQ = true;
            const a = B.t / 40; d.keys[Math.cos(a) > 0 ? 'KeyD' : 'KeyA'] = true; d.keys[Math.sin(a) > 0 ? 'KeyS' : 'KeyW'] = true;
            if (B.t % 10 === 0) G.damageEnemy(e, 25 * run.diff.hp, d.players[B.t % d.players.length]);
          } else if (rm.cleared) {
            const it = (rm.tries = (rm.tries || 0) + 1) < 60 && rm.items.find(x => !x.gone && !(x.botted > 2));
            if (it && rm.w) { it.botted = (it.botted || 0) + 1; const q = d.players[Math.random() * d.players.length | 0]; if (!q.downed) { q.x = it.x; q.y = it.y; q.echoes += 60; d.pressed.KeyF = true; if (q.id === 1) d.pressed.Enter = true; } }
            else if (rm.portal) { if (rm.portal.t > 1.1) { d.players[0].x = rm.portal.x; d.players[0].y = rm.portal.y; } }
            else if (B.t % 30 === 0) { // BFS to nearest unvisited, boss last
              const K = (x, y) => run.map.rooms.get(x + ',' + y); const q = [[rm, null]], seen = new Set([rm]); let go = null, boss = null;
              while (q.length) { const [r, f] = q.shift(); if (!r.visited) { if (r.type !== 'boss') { go = f; break; } boss = boss || f; continue; }
                for (const k in D) if (r.doors[k]) { const n = K(r.gx + D[k][0], r.gy + D[k][1]); if (n && !seen.has(n)) { seen.add(n); q.push([n, f || k]); } } }
              const k = go || boss; if (k) { for (const q0 of d.players) { q0.x = k === 'e' ? rm.w - 2 : k === 'w' ? 2 : rm.w / 2; q0.y = k === 's' ? rm.h - 2 : k === 'n' ? 2 : rm.h / 2; } }
            }
          }
          d.step(1 / 60); if (i % 90 === 0) { const t = performance.now(); d.render(); B.ms += performance.now() - t; B.n++; }
          B.maxB = Math.max(B.maxB, G.ebul.length); B.maxE = Math.max(B.maxE, G.enemies.length);
          for (const q of d.players) if (!isFinite(q.x) || !isFinite(q.hp) || !isFinite(q.stats.dmg) || (rm === d.room && (q.x < -20 || q.x > G.W + 20 || q.y < -20 || q.y > G.H + 20))) { if (!B.bad++) B.log.push('bad player ' + JSON.stringify([q.x, q.y, q.hp, G.W, G.H])); }
        }
        return { screen: d.S.screen, floor: d.run.floor, rooms: d.run.rooms, kills: d.run.kills, simSec: Math.round(d.run.time), logs: B.logs, maxB: B.maxB, vaults: B.v, maxE: B.maxE, bad: B.bad, log: B.log, dbg: { near: d.players.map(q=>[Math.round(q.x),Math.round(q.y),q.downed,q.hp|0,q.near&&q.near.kind]), items: d.room.items.map(i=>[i.kind,!!i.gone,i.botted,i.price]), cleared: d.room.cleared, open: d.room.doorsOpen, doors: d.room.doors, unv: [...d.run.map.rooms.values()].filter(r=>!r.visited).map(r=>r.type), trans: d.S.screen, wh:[d.room.w,d.room.h] }, drawMs: +(B.ms / B.n).toFixed(2), type: d.room.type, left: G.enemies.length, relics: d.players.map(q => q.relics.length), errs: d.errs.size };
      });
      if (st.screen !== 'play' && st.screen !== 'log') break;
    }
    console.log(`coop=${coop} run ${r}`, JSON.stringify(st));
  }
  await b.close();
})();
