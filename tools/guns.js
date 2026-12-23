// Gun / alt test harness: deterministic DPS sims + real-time screenshots.
//   node tools/guns.js [dps | traits | shots | alts]   (all together takes about two minutes; the parts can run at the same time)
const { chromium } = require('playwright');
const SHOTS = require('path').join(__dirname, '../shots/'); require('fs').mkdirSync(SHOTS, { recursive: true });
const out = SHOTS;
const only = process.argv[2] || 'all';
(async () => {
  const b = await chromium.launch();
  const page = await b.newPage({ viewport: { width: 1200, height: 800 }, deviceScaleFactor: 1 });
  const errs = [];
  page.on('console', m => { if (m.type() === 'error') { errs.push(m.text()); console.log('ERR', m.text()); } });
  page.on('pageerror', e => { errs.push(e.stack); console.log('PAGEERR', e.stack); });
  await page.goto('file://' + require('path').join(__dirname, '../index.html'), { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1200);
  await page.evaluate(() => {
    const d = G._dbg;
    window.T = {
      setup(id, opts = {}) {
        d.S.coop = false; d.newRun();
        const r = [...d.run.map.rooms.values()].find(r => r.type === 'combat'); d.enterRoom(r, 's');
        const p = d.players[0];
        p.weapon = { id, grade: opts.grade || 1, alt: opts.alt || null, traits: opts.traits || [] }; p.wst = {};
        p.relics = opts.relics || []; p.grafts = opts.grafts || [];
        G.recalc(p); p.heat = 0; p.oh = null; p.hp = 1e4; p.maxHp = 1e4; p.aimSrc = 'pad'; p.flow = 0;
        p.x = G.W / 2 - 200; p.y = G.H / 2;
        if (opts.dummy) {
          d.enemies.length = 0; d.ebul.length = 0;
          d.room.walls = d.room.walls.filter(w => !d.room.obstacles.includes(w)); d.room.obstacles.length = 0; (d.room.hazards || []).length = 0;
          const type = Object.keys(G.ENEMIES)[0];
          const e = G.spawnEnemy(type, p.x + (opts.dist || 260), p.y, { elite: false });
          e.spawnT = 0; e.hp = e.maxHp = 1e7; e.def = Object.assign({}, e.def, { update(e) { e.vx = 0; e.vy = 0; } });
          r.waves = [[]]; r.waveIdx = 0;
          return e;
        }
      },
      aimNearest() { const p = d.players[0]; const e = G.nearestEnemy(p.x, p.y, 3000); if (e) { p.aim = Math.atan2(e.y - p.y, e.x - p.x); p.dev = 'kbm'; d.mouse.x = e.x - d.cam.x; d.mouse.y = e.y - d.cam.y; } },   // the bow is aimed with the mouse
      // pattern(t, p) -> mouse down?
      sim(id, secs, pattern, opts = {}) {
        const e = T.setup(id, Object.assign({ dummy: true }, opts)); const p = d.players[0];
        const dt = 1 / 60; let t = 0; const marks = {}; let ohs = 0, wasOh = false;
        while (t < secs) {
          p.inv = 99; p.hp = 1e4; T.aimNearest();
          d.mouse.down = pattern ? pattern(t, p) : true;
          d.step(dt); t += dt;
          if (p.oh && !wasOh) ohs++; wasOh = !!p.oh;
          for (const m of [1, 3, 10]) if (marks[m] === undefined && t >= m) marks[m] = 1e7 - e.hp;
        }
        d.mouse.down = false;
        return { burst3: Math.round(marks[3] / 3), sus10: Math.round(marks[10] / 10), overheats: ohs };
      },
    };
  });
  const guns = await page.evaluate(() => Object.keys(G.WEAPONS));
  console.log('guns', guns.join(' '));
  console.log('alts', await page.evaluate(() => Object.keys(G.ALTS).join(' ')));
  // ---------------- DPS sims
  if (only === 'all' || only === 'dps') {
    for (const id of guns) {
      const pat = id === 'longbow' ? `(t,p)=>!(p.wst.charge>=1 && (t%10)>0)` : 'null';
      const r = await page.evaluate(([id, pat]) => T.sim(id, 10, eval(pat), { dist: ({ breacher: 130, haulline: 120, coldsnap: 95 })[id] || 260 }), [id, pat]);
      let extra = '';
      if (id === 'pulsar') { // rhythm player: tap exactly when ready
        const r2 = await page.evaluate(() => T.sim('pulsar', 10, (t, p) => { p._tap = (p._tap || 0) + 1; return p.fireCd <= 0.016 ? !(p._was = !p._was) || true : false; }));
        extra = ` | rhythm: ${JSON.stringify(r2)}`;
      }
      if (id === 'longbow') {
        const r3 = await page.evaluate(() => T.sim('longbow', 10, (t, p) => { const c = p.wst.charge || 0; if (p.wst.rel) { p.wst.rel = false; return false; } if (c >= 1) { p.wst.rel = true; return false; } return true; }));
        const r4 = await page.evaluate(() => T.sim('longbow', 10, (t, p) => { const c = p.wst.charge || 0; return !(c >= 0.21); }));
        extra = ` | perfect-release: ${JSON.stringify(r3)} | tap-spam: ${JSON.stringify(r4)}`;
      }
      if (id === 'riveter') {   // let go each time it is full, then hold again
        const r5 = await page.evaluate(() => T.sim('riveter', 10, (t, p) => { if (p._rel) { p._rel = false; return false; } if ((p.wst.load || 0) >= 10) { p._rel = true; return false; } return true; }));
        extra = ` | release-when-full: ${JSON.stringify(r5)}`;
      }
      console.log('DPS', id.padEnd(10), JSON.stringify(r) + extra);
    }
  }
  // ---------------- trait sweep (every applicable trait at once) + relic sweep
  if (only === 'all' || only === 'traits') {
    const res = await page.evaluate((guns) => guns.map(id => {
      const tr = Object.keys(G.TRAITS).filter(t => !G.TRAITS[t].weapons || G.TRAITS[t].weapons.includes(id));
      const r = T.sim(id, 4, id === 'longbow' ? (t => (t % 0.9) < 0.8) : null, { traits: tr, grade: 4, relics: Object.keys(G.RELICS), grafts: Object.keys(G.GRAFTS), dist: ({ breacher: 130, haulline: 120, coldsnap: 95 })[id] || 260 });
      return id + ':' + tr.length + 'traits:' + r.burst3;
    }), guns);
    console.log('TRAITS', res.join('  '));
  }
  // ---------------- screenshots, real time
  if (only === 'all' || only === 'shots') {
    for (const id of guns) {
      await page.evaluate((id) => { T.setup(id); const p = G._dbg.players[0]; window._aimI = setInterval(() => { p.inv = 99; p.hp = 1e4; T.aimNearest(); }, 10); }, id);
      await page.waitForTimeout(2600);
      await page.evaluate((id) => { const p = G._dbg.players[0]; clearInterval(window._aimI); window._aimI = setInterval(() => { p.inv = 99; p.hp = 1e4; T.aimNearest(); if (id === 'longbow') G._dbg.mouse.down = (performance.now() % 1000) < 870; else G._dbg.mouse.down = true; }, 10); }, id);
      await page.waitForTimeout(id === 'longbow' ? 1700 : 1300);
      await page.screenshot({ path: out + `gun_${id}.png` });
      await page.evaluate(() => { clearInterval(window._aimI); G._dbg.mouse.down = false; });
    }
  }
  if (only === 'all' || only === 'alts') {
    const alts = await page.evaluate(() => Object.keys(G.ALTS));
    for (const a of alts) {
      await page.evaluate((a) => { T.setup('carbine', { alt: a }); const p = G._dbg.players[0]; window._aimI = setInterval(() => { p.inv = 99; p.hp = 1e4; T.aimNearest(); }, 10); }, a);
      await page.waitForTimeout(2700);  // let banner fade and enemies spawn
      await page.evaluate(() => { const d = G._dbg, p = d.players[0]; p.altCd = 0; d.keys.KeyE = true; setTimeout(() => { d.keys.KeyE = false; }, 40); });
      const wait = { sunder_beam: 700, hammer_volley: 350, undertow_well: 800, hornet_swarm: 450, bulwark: 900, limpet_charge: 450, shatter_nova: 150, fold_step: 80, tesla_snare: 1200 }[a] || 400;
      await page.waitForTimeout(wait);
      await page.screenshot({ path: out + `alt_${a}.png` });
      await page.waitForTimeout(2600);
      await page.evaluate(() => clearInterval(window._aimI));
    }
  }
  console.log('errors:', errs.length);
  await b.close();
})();
