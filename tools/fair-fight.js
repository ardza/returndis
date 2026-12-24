// How hard are the fights really? A player with NO healing and NO extra damage fights normal rooms, with a random gun and the Mods a player
// would usually have by that floor (3 per floor passed). Add "bare" for the starter gun and nothing else.
// The Cold Shift (place 3) comes third in a loop, so its rooms get the gear of the third floor.
// LEVEL=gentle|normal|hard in front picks the difficulty (Normal without it).
// usage: node tools/fair-fight.js <place 0|1|2|3> <skill: ok|weak> <seconds, default 40> <coop 0|1> [bare]
// "ok" steps out of the way of bullets and dashes; "weak" reacts slowly and never dashes. Prints health lost per room (100 = one full life).
const { chromium } = require('playwright');
const [floor, skill, secs, coop, bare, level] = [+(process.argv[2] || 0), process.argv[3] || 'ok', +(process.argv[4] || 40), process.argv[5] === '1', process.argv[6] === 'bare', process.env.LEVEL || ''];
(async () => {
  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 960, height: 640 } }); p.on('pageerror', e => console.log('PAGEERR', e.message));
  await p.goto('file://' + require('path').join(__dirname, '../index.html'), { waitUntil: 'domcontentloaded' }); await p.waitForTimeout(400);
  await p.evaluate(() => { window.requestAnimationFrame = () => 0; });
  const all = [], t0 = Date.now();
  while (Date.now() - t0 < secs * 1000) all.push(await p.evaluate(({ floor, skill, coop, bare, level }) => {
    const d = G._dbg, dt = 1 / 60;
    if (!window._tagged) { window._tagged = 1; window._per = {};   // tag each enemy shot with the kind of monster that fired it
      for (const [k, def] of Object.entries(G.ENEMIES)) if (def.update) { const f = def.update; def.update = function (e, ...a) { const n0 = G.ebul.length, r = f.call(this, e, ...a); for (let i = n0; i < G.ebul.length; i++) if (G.ebul[i] && !G.ebul[i].who) G.ebul[i].who = k; return r; }; } }
    d.S.screen = 'play'; d.S.coop = coop; if (level) d.setLevel(level); d.newRun(); if (floor) d.startFloor(floor);
    const fp = floor === 3 ? 2 : floor;
    if (!bare) for (const q of d.players) { const ids = Object.keys(G.RELICS).sort(() => Math.random() - 0.5); for (const id of ids.slice(0, fp * 3)) { q.relics.push(id); G.recalc(q); try { G.RELICS[id].gain && G.RELICS[id].gain(q); } catch {} }
      if (floor) { const g = Object.keys(G.WEAPONS).filter(k => k !== 'longbow'); q.weapon.id = g[Math.random() * g.length | 0]; q.weapon.grade = 1 + fp; } G.recalc(q); q.shield = 0; }
    const rooms = [...d.run.map.rooms.values()].filter(r => r.type === 'combat'), rm = rooms[Math.random() * rooms.length | 0]; const won = Math.random() * rooms.length | 0; rooms.filter(r => r !== rm).slice(0, won).forEach(r => { r.cleared = true; });   /* somewhere along the floor: monsters get tougher as you clear it */ d.enterRoom(rm, 's');
    const types = [...new Set(rm.waves.flat())], n = rm.waves.flat().length, react = skill === 'ok' ? 9 : 24, KP = [['KeyW', 'KeyS', 'KeyA', 'KeyD', 'ShiftLeft'], ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Period']];
    const by = {}, lost = d.players.map(() => 0), cool = d.players.map(() => false), hits = d.players.map(() => 0); let t = 0, peak = 0, peakBy = {};
    for (; t < 60 * 120 && !rm.cleared; t++) {
      if (d.S.screen === 'log') { d.pressed.Enter = true; d.step(dt); continue; } if (d.S.screen !== 'play') break;
      d.players.forEach((q, i) => { q.maxHp = 1e5; q.hp = 1e5; });
      d.players.forEach((q, i) => {
        const K = KP[i]; if (q.heat > 0.88 || q.overheat) cool[i] = true; if (q.heat < 0.3) cool[i] = false;
        if (i) d.keys.Slash = !cool[i]; else d.mouse.down = !cool[i]; if (i) d.keys.Comma = t % 90 < 5; else d.keys.KeyE = t % 90 < 5;
        if ((t + i * 4) % react) return;
        let best = 1e9, go = [0, 0], here = 0;
        for (let k = 0; k < 9; k++) { const a = k / 8 * Math.PI * 2, mx = k === 8 ? 0 : Math.round(Math.cos(a)), my = k === 8 ? 0 : Math.round(Math.sin(a)), m = Math.hypot(mx, my) || 1; let c = 0;
          for (let s = 0.08; s < 0.6; s += 0.08) { const x = q.x + mx / m * 270 * s, y = q.y + my / m * 270 * s;
            if (x < 50 || y < 60 || x > rm.w - 50 || y > rm.h - 50) c += 6; for (const w of rm.walls || []) if (x > w.x - 12 && x < w.x + w.w + 12 && y > w.y - 12 && y < w.y + w.h + 12) c += 3;
            for (const u of G.ebul) { const D = Math.hypot(u.x + u.vx * s - x, u.y + u.vy * s - y); if (D < 34) c += (34 - D) / (6 + s * 12); }
            for (const e of G.enemies) if (!e.dead) { const D = Math.hypot(e.x - x, e.y - y); if (D < 150) c += (150 - D) / 60; } }
          const e = G.nearestEnemy(q.x, q.y); if (e) c += Math.abs(Math.hypot(e.x - q.x - mx * 80, e.y - q.y - my * 80) - 300) / 260; c += Math.random() * 0.3;
          if (k === 8) here = c; if (c < best) { best = c; go = [mx, my]; } }
        d.keys[K[0]] = go[1] < 0; d.keys[K[1]] = go[1] > 0; d.keys[K[2]] = go[0] < 0; d.keys[K[3]] = go[0] > 0;
        if (skill === 'ok' && best > 7) d.pressed[K[4]] = true;
      });
      const h = d.players.map(q => q.hp); d.step(dt);
      { const c = G.cam || d.cam, VW = G.VW || 960, VH = G.VH || 640; let nv = 0;   /* enemy shots in view (sweeping lines not counted) */
        const w = {}; for (const u of G.ebul) if (!u.kin && u.x > c.x && u.x < c.x + VW && u.y > c.y && u.y < c.y + VH) { nv++; w[u.who || '?'] = (w[u.who || '?'] || 0) + 1; }
        if (nv > peak) { peak = nv; peakBy = w; }
        const P = window._per; for (const e of G.enemies) if (!e.dead && !e.isBoss) (P[e.type] ||= [0, 0])[1]++; for (const k in w) (P[k] ||= [0, 0])[0] += w[k]; }
      d.players.forEach((q, i) => { const L = h[i] - q.hp; if (L > 0.5 && L < 1000) {   /* a bigger drop is the game trimming the test's giant health bar, not a hit */ lost[i] += L; hits[i]++; } });
    }
    d.mouse.down = false; for (const k in d.keys) d.keys[k] = false;
    return { ok: !!rm.cleared, sec: t / 60, lost: Math.max(...lost), hits: Math.max(...hits), n, types, errs: d.errs.size, peak, peakBy, per: window._per };
  }, { floor, skill, coop, bare, level }));
  const s = f => all.map(f).sort((x, y) => x - y), q = (a, k) => Math.round(a[Math.min(a.length - 1, a.length * k | 0)]), done = all.filter(r => r.ok), L = done.map(r => r.lost).sort((x, y) => x - y), T = done.map(r => r.sec).sort((x, y) => x - y), by = {};
  for (const r of done) for (const k of r.types) (by[k] ||= []).push(r.lost);
  console.log(`floor ${floor + 1} ${skill}${coop ? ' co-op' : ''}: ${all.length} rooms, cleared ${all.filter(r => r.ok).length} (the rest: the bot got stuck), health lost typical ${q(L, .5)} average ${Math.round(L.reduce((a, c) => a + c, 0) / L.length)} bad ${q(L, .9)}, would die ${Math.round(done.filter(r => r.lost >= 100).length / done.length * 100)}%, seconds typical ${q(T, .5)} bad ${q(T, .9)}, monsters ${q(s(r => r.n), .5)}, errors ${Math.max(...all.map(r => r.errs))}`);
  const P = s(r => r.peak);
  console.log(`   enemy shots in view, peak per room: typical ${q(P, .5)} bad ${q(P, .9)} worst ${P[P.length - 1]}, rooms over 90: ${Math.round(P.filter(v => v > 90).length / P.length * 100)}%`);
  const pb = {}; for (const r of all) for (const k in r.peakBy) pb[k] = (pb[k] || 0) + r.peakBy[k];
  console.log('   share of the peaks by monster: ' + Object.entries(pb).sort((a, b) => b[1] - a[1]).map(([k, v]) => k + ' ' + Math.round(v / all.reduce((a, r) => a + r.peak, 0) * 100) + '%').join(', '));
  const per = all[all.length - 1].per; console.log('   shots in view per living monster: ' + Object.entries(per).filter(([, v]) => v[1]).sort((a, b) => b[1][0] / b[1][1] - a[1][0] / a[1][1]).map(([k, v]) => k + ' ' + (v[0] / v[1]).toFixed(1)).join(', '));
  console.log('   average lost in rooms with: ' + Object.entries(by).map(([k, v]) => k + ' ' + Math.round(v.reduce((a, c) => a + c) / v.length) + ' (' + v.length + ')').join(', '));
  await b.close();
})();
