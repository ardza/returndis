// Is it too easy to just hold fire and mash dash? Bots that never look at a bullet play rooms and bosses with NO healing, with the gun and Mods
// a player would usually have by then. usage: node tools/roll-spam.js <place 0-3> <spam|walk|hop|dodge> <rooms|boss> [seconds, default 45]
// spam: holds R2, circles the nearest monster and dashes every time the dash is ready. walk: the same without dashing.
// hop: jumps back and forth over the nearest low box, on and on.
// dodge: the same player, but it steps out of the way and dashes only when something is about to hit.
const { chromium } = require('playwright');
const [floor, skill, what, secs] = [+(process.argv[2] || 0), process.argv[3] || 'spam', process.argv[4] || 'rooms', +(process.argv[5] || 45)];
(async () => {
  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 960, height: 640 } }); p.on('pageerror', e => console.log('PAGEERR', e.message));
  await p.goto('file://' + require('path').join(__dirname, '../index.html'), { waitUntil: 'domcontentloaded' }); await p.waitForTimeout(400);
  await p.evaluate(() => { window.requestAnimationFrame = () => 0; });
  const all = [], t0 = Date.now();
  while (Date.now() - t0 < secs * 1000) all.push(await p.evaluate(({ floor, skill, what }) => {
    const d = G._dbg, dt = 1 / 60, boss = what === 'boss'; d.S.screen = 'play'; d.S.coop = false; d.newRun(); if (floor) d.startFloor(floor);
    const q = d.players[0], tier = G.tier ? G.tier(floor) : floor, ids = Object.keys(G.RELICS).sort(() => Math.random() - 0.5);
    for (const id of ids.slice(0, Math.round(tier * 3) + (boss ? 2 : 0))) { q.relics.push(id); G.recalc(q); try { G.RELICS[id].gain && G.RELICS[id].gain(q); } catch {} }
    if (floor) { const g = Object.keys(G.WEAPONS).filter(k => k !== 'longbow'); q.weapon.id = g[Math.random() * g.length | 0]; q.weapon.grade = 1 + Math.round(tier); } G.recalc(q); q.shield = 0;
    const rs = [...d.run.map.rooms.values()].filter(r => r.type === (boss ? 'boss' : 'combat')), rm = rs[Math.random() * rs.length | 0]; d.enterRoom(rm, 's');
    if (boss) { q.x = rm.w / 2; q.y = rm.h * 0.68; }
    q.maxHp = 1e5; q.hp = 1e5; let t = 0, lost = 0, hits = 0, dashes = 0, air = 0, side = 1, turn = 0, through = 0, was = 0; const seen = new WeakSet();
    for (; t < 60 * (boss ? 300 : 150); t++) {
      if (d.S.screen === 'log') { d.pressed.Enter = true; d.step(dt); continue; } if (d.S.screen !== 'play') break;
      if (boss ? d.run.bossDown : rm.cleared) break;
      q.maxHp = 1e5; q.hp = 1e5; q.stats.healMul = 0; d.mouse.down = true;
      if (t % 6 === 0) {
        if (--turn < 0) { turn = 8 + Math.random() * 18; side = Math.random() < 0.5 ? -1 : 1; }
        const e = G.nearestEnemy(q.x, q.y); let ax = rm.w / 2 - q.x, ay = rm.h / 2 - q.y;
        if (e) { const D = Math.hypot(e.x - q.x, e.y - q.y) || 1, ux = (e.x - q.x) / D, uy = (e.y - q.y) / D, k = (D - 260) / 140; ax = -uy * side + ux * k; ay = ux * side + uy * k; }
        const base = Math.atan2(ay, ax); let best = 1e9, go = [0, 0];
        for (let k = 0; k < 9; k++) { const a = k / 8 * Math.PI * 2, mx = k === 8 ? 0 : Math.round(Math.cos(a)), my = k === 8 ? 0 : Math.round(Math.sin(a)), m = Math.hypot(mx, my) || 1;
          let c = k === 8 ? 1.5 : 1 - Math.cos(a - base);
          for (let s = 0.08; s < 0.6; s += 0.08) { const x = q.x + mx / m * 270 * s, y = q.y + my / m * 270 * s;
            if (x < 50 || y < 60 || x > rm.w - 50 || y > rm.h - 50) c += 3; for (const w of rm.walls || []) if (x > w.x - 12 && x < w.x + w.w + 12 && y > w.y - 12 && y < w.y + w.h + 12) c += 1;
            if (skill === 'dodge') { for (const u of G.ebul) { const D = Math.hypot(u.x + u.vx * s - x, u.y + u.vy * s - y); if (D < 34) c += (34 - D) / (6 + s * 12); } for (const z of G.enemies) if (!z.dead) { const D = Math.hypot(z.x - x, z.y - y); if (D < 130) c += (130 - D) / 60; } } }
          if (c < best) { best = c; go = [mx, my]; } }
        d.keys.KeyW = go[1] < 0; d.keys.KeyS = go[1] > 0; d.keys.KeyA = go[0] < 0; d.keys.KeyD = go[0] > 0; if (skill === 'dodge' && best > 7) d.pressed.ShiftLeft = true;
      }
      if (skill === 'hop' && !q.vault) {                        // to the middle of the near long side of a low box, then over it
        let o = null, bd = 1e9; for (const v of d.room.low || []) { const D = Math.hypot(v.x + v.w / 2 - q.x, v.y + v.h / 2 - q.y); if (D < bd) { bd = D; o = v; } }
        if (o) { const tall = o.h > o.w, cx = o.x + o.w / 2, cy = o.y + o.h / 2, off = tall ? q.y - cy : q.x - cx, gap = tall ? Math.abs(q.x - cx) - o.w / 2 : Math.abs(q.y - cy) - o.h / 2, over = Math.abs(off) < 14 && gap < 40;
          const gx = tall ? cx - q.x : over ? 0 : -off, gy = tall ? (over ? 0 : -off) : cy - q.y; for (const [k, v] of [['KeyW', gy < -6], ['KeyS', gy > 6], ['KeyA', gx < -6], ['KeyD', gx > 6]]) d.keys[k] = v; if (over) d.pressed.ShiftLeft = true; }
      }
      if (skill === 'spam') d.pressed.ShiftLeft = true;
      const h = q.hp; d.step(dt); if (q.vault || q.dashT > 0 || q.inv > 0) air++; if (q.dashT > 0 && !was) dashes++; was = q.dashT > 0;
      if (q.dashT > 0) for (const u of G.ebul) if (!seen.has(u) && Math.hypot(u.x - q.x, u.y - q.y) < 14) { seen.add(u); through++; }
      const L = h - q.hp; if (L > 0.5 && L < 1000) { lost += L; hits++; }
    }
    d.mouse.down = false; for (const k in d.keys) d.keys[k] = false;
    return { ok: boss ? !!d.run.bossDown : !!rm.cleared, sec: t / 60, lost, hits, dashes, air: air / t, through, errs: d.errs.size };
  }, { floor, skill, what }));
  const done = all.filter(r => r.ok), q = (f, k) => { const a = done.map(f).sort((x, y) => x - y); return Math.round(a[Math.min(a.length - 1, a.length * k | 0)] || 0); }, av = f => (done.reduce((a, r) => a + f(r), 0) / (done.length || 1)).toFixed(1);
  console.log(`place ${floor} ${what} ${skill}: ${all.length} played, ${done.length} finished; health lost typical ${q(r => r.lost, .5)} bad ${q(r => r.lost, .9)}; under one life ${Math.round(done.filter(r => r.lost < 100).length / (done.length || 1) * 100)}%; seconds ${q(r => r.sec, .5)}; dashes ${av(r => r.dashes)}, shots passed through while dashing ${av(r => r.through)}, hits ${av(r => r.hits)}; safe ${Math.round(av(r => r.air * 100))}% of the time; errors ${Math.max(...all.map(r => r.errs))}`);
  await b.close();
})();
