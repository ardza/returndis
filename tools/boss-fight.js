// How hard are the bosses? Bots fight a floor's boss with real health and NO healing, carrying the gun and Mods a player
// would usually have by then (2 Mods + 3 per floor passed; a found gun from floor 2 on, half the time on floor 1).
// The Cold Shift (place 3) comes third in a loop, so its fights get the gear of the third floor.
// LEVEL=gentle|normal|hard in front picks the difficulty (Normal without it).
// usage: node tools/boss-fight.js <place 0|1|2|3> <skill: ok|weak> <seconds of real time, default 45> <coop 0|1>
// "ok" steps out of bullets, avoids dash lanes and dashes when cornered; "weak" reacts about 3x slower and never dashes;
// "new" is a first-timer: slow like "weak", looks only a third of a second ahead and misses about a third of the bullets.
// Prints: win rate, fight length, health lost per person, hits per minute, and which boss attacks did the damage.
// The game's own boss code tags each bullet with the attack that fired it (b.src, e.g. "P2.3 dash").
const { chromium } = require('playwright');
const [floor, skill, secs, coop, level] = [+(process.argv[2] || 0), process.argv[3] || 'ok', +(process.argv[4] || 45), process.argv[5] === '1', process.env.LEVEL || ''];
(async () => {
  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 960, height: 640 } });
  p.on('pageerror', (e) => console.log('PAGEERR', e.message));
  await p.goto('file://' + require('path').join(__dirname, '../index.html'), { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(400);
  await p.evaluate(() => { window.requestAnimationFrame = () => 0; });
  const all = [], t0 = Date.now();
  while (Date.now() - t0 < secs * 1000) all.push(await p.evaluate(({ floor, skill, coop, level }) => {
    const d = G._dbg, dt = 1 / 60;
    d.S.screen = 'play'; d.S.coop = coop; if (level) d.setLevel(level); d.newRun(); if (floor) d.startFloor(floor);
    const fp = floor === 3 ? 2 : floor; // how many floors a player has passed on the way here
    for (const q of d.players) {
      const ids = Object.keys(G.RELICS).sort(() => Math.random() - 0.5);
      for (const id of ids.slice(0, 2 + fp * 3)) { q.relics.push(id); G.recalc(q); try { G.RELICS[id].gain && G.RELICS[id].gain(q); } catch {} }
      if (floor || Math.random() < 0.5) { const g = Object.keys(G.WEAPONS).filter((k) => k !== 'bow' && k !== 'longbow'); q.weapon.id = g[Math.random() * g.length | 0]; q.weapon.grade = 1 + fp; }
      G.recalc(q); q.shield = 0; q.hp = q.maxHp;
    }
    const rm = [...d.run.map.rooms.values()].find((r) => r.type === 'boss');
    d.enterRoom(rm, 's');
    d.players.forEach((q, i) => { q.x = rm.w / 2 + (i ? 50 : d.players.length > 1 ? -50 : 0); q.y = rm.h * 0.68; });
    // who hurt whom: core's hurtPlayer clears bullets within 46 px of the player right after a hit
    const cause = {}, origClear = G.clearBullets;
    let hitNow = null, snap = [];
    G.clearBullets = (x, y, rad) => {
      if (rad === 46 && hitNow) {
        // core moves bullets out of G.ebul while it checks hits, so look in the list from before this frame
        let best = null, bd = 60;
        for (const u of snap) { const D = Math.hypot(u.x - x, u.y - y); if (D < bd) { bd = D; best = u; } }
        if (best) hitNow.src = best.src || 'monster shots';
        else {
          let ne = null, nd = 1e9;
          for (const e of G.enemies) if (!e.dead) { const D = Math.hypot(e.x - x, e.y - y) - e.r; if (D < nd) { nd = D; ne = e; } }
          hitNow.src = !ne ? 'other' : ne.isBoss ? `body (${ne.cur ? ne.lastAtk : 'between attacks'})` : 'minion body';
        }
      }
      return origClear(x, y, rad);
    };
    const react = skill === 'ok' ? 8 : skill === 'new' ? 20 : 24, ahead = skill === 'new' ? 0.34 : 0.6, miss = skill === 'new' ? 0.35 : 0;
    const KP = [['KeyW', 'KeyS', 'KeyA', 'KeyD', 'ShiftLeft'], ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Period']];
    const lost = d.players.map(() => 0), hits = d.players.map(() => 0), cool = d.players.map(() => false);
    const phB = []; let t = 0, boss = null, maxB = 0, sumB = 0, win = false, introT = 0;
    const W = rm.w, H = rm.h;
    for (; t < 60 * 300; t++) {
      if (d.S.screen === 'log') { d.pressed.Enter = true; d.step(dt); continue; }
      if (d.S.screen !== 'play') break;
      boss = G.enemies.find((e) => e.isBoss) || boss;
      if (d.run.bossDown) { win = true; break; }
      if (d.players.every((q) => q.downed || q.hp <= 0)) break;
      if (boss && boss.spawnT <= 0 && boss.intro > 0) introT += dt;
      d.room.pickups = (d.room.pickups || []).filter((pk) => pk.k !== 'heal');
      d.players.forEach((q, i) => {
        q.stats.healMul = 0;
        const K = KP[i];
        if (q.heat > 0.88 || q.overheat) cool[i] = true;
        if (q.heat < 0.3) cool[i] = false;
        if (i) d.keys.Slash = !cool[i]; else d.mouse.down = !cool[i];
        if (i) d.keys.Comma = t % 90 < 5; else d.keys.KeyE = t % 90 < 5;
        if ((t + i * 4) % react) return;
        let best = 1e9, go = [0, 0];
        const seen = miss ? G.ebul.filter(() => Math.random() >= miss) : G.ebul;
        const tele = boss && boss.tele;
        for (let k = 0; k < 9; k++) {
          const a = (k / 8) * Math.PI * 2, mx = k === 8 ? 0 : Math.round(Math.cos(a)), my = k === 8 ? 0 : Math.round(Math.sin(a)), m = Math.hypot(mx, my) || 1;
          let c = 0;
          for (let s = 0.08; s < ahead; s += 0.08) {
            const x = q.x + (mx / m) * 260 * s, y = q.y + (my / m) * 260 * s;
            if (x < 60 || y < 60 || x > W - 60 || y > H - 60) c += 6;
            for (const w of d.room.walls || []) if (x > w.x - 12 && x < w.x + w.w + 12 && y > w.y - 12 && y < w.y + w.h + 12) c += 3;
            for (const u of seen) {
              const mv = u.delay > s ? 0 : s - (u.delay || 0);
              const D = Math.hypot(u.x + Math.cos(u.a) * u.s * mv - x, u.y + Math.sin(u.a) * u.s * mv - y);
              if (D < u.r + 26) c += (u.r + 26 - D) / (5 + s * 12);
            }
            for (const e of G.enemies) if (!e.dead) { const D = Math.hypot(e.x - x, e.y - y), R = e.r + 110; if (D < R) c += (R - D) / 50; }
            // stay out of what the boss shows on the floor (whip arcs, beam paths, marked spots, closing rings)
            if (boss && G.bossDanger) c += G.bossDanger(boss, x, y) * 2.5;
            if (tele) {   // stay off a boss dash lane
              const ax = boss.x, ay = boss.y, bx = tele.x - ax, by = tele.y - ay, L2 = bx * bx + by * by || 1;
              const k2 = Math.max(0, Math.min(1, ((x - ax) * bx + (y - ay) * by) / L2));
              const D = Math.hypot(ax + bx * k2 - x, ay + by * k2 - y);
              if (D < boss.r + 30) c += (boss.r + 30 - D) / 8;
            }
          }
          const e = boss && !boss.dead ? boss : G.nearestEnemy(q.x, q.y);
          if (e) c += Math.abs(Math.hypot(e.x - q.x - mx * 80, e.y - q.y - my * 80) - 300) / 260;
          c += Math.random() * 0.3;
          if (c < best) { best = c; go = [mx, my]; }
        }
        d.keys[K[0]] = go[1] < 0; d.keys[K[1]] = go[1] > 0; d.keys[K[2]] = go[0] < 0; d.keys[K[3]] = go[0] > 0;
        if (skill === 'ok' && best > 6) d.pressed[K[4]] = true;
      });
      const h = d.players.map((q) => q.hp);
      hitNow = {};
      snap = G.ebul.slice();
      d.step(dt);
      d.players.forEach((q, i) => {
        const L = h[i] - q.hp;
        if (L > 0.5) { lost[i] += L; hits[i]++; const k = hitNow.src || 'other'; cause[k] = (cause[k] || 0) + L; }
      });
      hitNow = null;
      maxB = Math.max(maxB, G.ebul.length); sumB += G.ebul.length;
      // (lines that are re-made every frame, such as beams and clock hands, are not counted as shots)
      if (boss) { const ph = boss.phase || 0, nb = G.ebul.reduce((n, u) => n + (u.kin ? 0 : 1), 0); phB[ph] = phB[ph] || [0, 0, 0]; phB[ph][0] += nb; phB[ph][1]++;
        if (nb > phB[ph][2]) { phB[ph][2] = nb; const h = {}; for (const u of G.ebul) if (!u.kin) h[u.src || 'monsters'] = (h[u.src || 'monsters'] || 0) + 1; phB[ph][3] = Object.entries(h).sort((x, y) => y[1] - x[1]).slice(0, 3).map(([k, v]) => `${k} ${v}`).join(' + '); } }
    }
    G.clearBullets = origClear;
    d.mouse.down = false; for (const k in d.keys) d.keys[k] = false;
    const per = d.players.length;
    return { win, sec: t / 60, intro: introT, lost: lost.reduce((a, c) => a + c, 0) / per, hits: hits.reduce((a, c) => a + c, 0) / per, left: boss ? Math.max(0, boss.hp / boss.maxHp) : 1, maxB, avgB: sumB / Math.max(1, t), cause, errs: d.errs.size, phB, down: d.players.filter((q) => q.downed || q.hp <= 0).length };
  }, { floor, skill, coop, level }));
  const med = (a) => { const s = a.slice().sort((x, y) => x - y); return s.length ? s[s.length >> 1] : NaN; };
  const W = all.filter((r) => r.win), Lo = all.filter((r) => !r.win), cause = {};
  for (const r of all) for (const k in r.cause) cause[k] = (cause[k] || 0) + r.cause[k];
  const tot = Object.values(cause).reduce((a, c) => a + c, 0) || 1;
  const name = ['THORNMOTHER', 'GLASS LEVIATHAN', 'RECURRENT', 'FOREMAN'][floor];
  console.log(`boss ${floor + 1} ${name}, ${skill}${coop ? ' co-op' : ' solo'}: ${all.length} fights, won ${W.length} (${Math.round((W.length / all.length) * 100)}%)` +
    `, win length ${Math.round(med(W.map((r) => r.sec)))} s, loss at ${Math.round(med(Lo.map((r) => r.sec)))} s with boss at ${Math.round(med(Lo.map((r) => r.left)) * 100)}% hp` +
    `, health lost per person ${Math.round(med(all.map((r) => r.lost)))}, hits/min ${(med(all.map((r) => r.hits / r.sec * 60))).toFixed(1)}` +
    `, bullets avg ${Math.round(med(all.map((r) => r.avgB)))} max ${Math.max(...all.map((r) => r.maxB))}, errors ${Math.max(...all.map((r) => r.errs))}`);
  const P = [];
  for (const r of all) (r.phB || []).forEach((v, i) => { if (!v) return; P[i] = P[i] || [0, 0, 0]; P[i][0] += v[0]; P[i][1] += v[1]; if (v[2] > P[i][2]) { P[i][2] = v[2]; P[i][3] = v[3]; } });
  console.log('   shots on screen by phase (sweeping lines not counted): ' + P.map((v, i) => v ? `P${i + 1} avg ${Math.round(v[0] / v[1])} max ${v[2]} (${v[3]})` : '').filter(Boolean).join(', '));
  console.log('   damage share: ' + Object.entries(cause).sort((a, c) => c[1] - a[1]).map(([k, v]) => `${k} ${Math.round((v / tot) * 100)}%`).join(', '));
  await b.close();
})();
