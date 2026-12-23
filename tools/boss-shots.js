// Pictures of the bosses in the real game at 2x: entrance, each of its own moves (warning, then the move),
// each phase change, and death.
// usage: node tools/boss-shots.js [out.png] [places, e.g. 3 or 0,1,2,3]     (default shots/bosses.png, every boss)
// Runs the real game headless with requestAnimationFrame stopped and steps it by hand; the players can't be hurt.
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');
const out = path.resolve(process.argv[2] || path.join(__dirname, '../shots/bosses.png'));
const only = process.argv[3] ? process.argv[3].split(',').map(Number) : null;
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 960, height: 640 }, deviceScaleFactor: 2 });
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto('file://' + path.join(__dirname, '../index.html'), { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(600);
  const url = await p.evaluate((only) => {
    window.requestAnimationFrame = () => 0;
    const d = G._dbg, dt = 1 / 60, cv = document.getElementById('game');
    if (G.light) G.light.software = false;            // headless Chromium has no graphics card; draw at 2x anyway
    const CW = 380, CH = 320;                              // close crop in view pixels
    const names = ['THE THORNMOTHER', 'GLASS LEVIATHAN', 'THE RECURRENT', 'THE FOREMAN'];
    const rows = [];
    for (const f of only || [0, 1, 2, 3].filter((i) => G.BOSSES[i])) {
      d.S.screen = 'play'; d.S.coop = false; d.newRun(); if (f) d.startFloor(f);
      const rm = [...d.run.map.rooms.values()].find((r) => r.type === 'boss');
      d.enterRoom(rm, 's');
      const q = d.players[0];
      q.x = rm.w / 2; q.y = rm.h * 0.66;
      const boss = () => G.enemies.find((e) => e.isBoss);
      // the player stays a little below the boss so the camera keeps the boss in view
      const keep = () => { const e = boss(); q.hp = q.maxHp; q.inv = 0.2; q.x = (e ? e.x : rm.w / 2) + Math.sin(d.S.t * 0.7) * 110; q.y = Math.min(rm.h - 80, (e ? e.y : rm.h * 0.4) + 230); };
      const run = (sec, until) => { for (let i = 0; i < sec * 60; i++) { keep(); d.mouse.down = false; d.step(dt); if (until && boss() && until(boss())) return true; } return false; };
      const cells = [];
      // wide: centre on the middle of boss and player and take more of the room (signature moves
      // mark the floor around the players); otherwise a close crop of the boss
      const snap = (label, wide) => {
        const e = boss(); if (!e) return;
        // the box to show: the boss, the player and (wide) everything the boss marks on the floor
        let x0 = Math.min(e.x, q.x) - 90, x1 = Math.max(e.x, q.x) + 90, y0 = Math.min(e.y - 150, q.y - 70), y1 = Math.max(e.y, q.y) + 60;
        const add = (x, y, m) => { x0 = Math.min(x0, x - m); x1 = Math.max(x1, x + m); y0 = Math.min(y0, y - m); y1 = Math.max(y1, y + m); };
        if (wide) for (const g2 of e.sig || []) {
          if (g2.pts) for (const p2 of g2.pts) add(p2[0], p2[1], 30);
          else if (g2.m) for (const m of g2.m) add(m.x, m.y, 30);
          else if (g2.k === 'wedge' || g2.k === 'dial') add(g2.x, g2.y, (g2.r1 || g2.R) + 20);
          else if (g2.k === 'ring' || g2.k === 'circ') add(g2.x, g2.y, g2.R + 30);
          else if (g2.x != null) add(g2.x, g2.y, 60);
        }
        if (!wide) { x0 = e.x - CW / 2; x1 = e.x + CW / 2; y0 = e.y - CH * 0.62; y1 = e.y + CH * 0.38; }
        // grow to the cell's shape (16:11), at least 380 wide, at most the whole screen
        let w = Math.max(x1 - x0, 380), h = Math.max(y1 - y0, w * 11 / 16);
        w = Math.max(w, h * 16 / 11);
        if (w > 960) { w = 960; } if (h > 640) { h = 640; }
        const fx = (x0 + x1) / 2, fy = (y0 + y1) / 2;
        const cx = d.cam.x, cy = d.cam.y;
        d.cam.x = Math.max(0, Math.min(G.W - 960, fx - 480)); d.cam.y = Math.max(0, Math.min(G.H - 640, fy - 320));
        if (G.light) G.light.software = false;
        d.render();
        const K = cv.width / 960;                       // read after drawing: the game may resize its canvas
        const vx = fx - d.cam.x, vy = fy - d.cam.y;
        d.cam.x = cx; d.cam.y = cy;
        const sx = Math.max(0, Math.min(960 - w, vx - w / 2)), sy = Math.max(0, Math.min(640 - h, vy - h / 2));
        const c = document.createElement('canvas'); c.width = Math.round(w * K); c.height = Math.round(h * K);
        c.getContext('2d').drawImage(cv, sx * K, sy * K, w * K, h * K, 0, 0, c.width, c.height);
        cells.push({ c, label });
      };
      // step through the current phase and picture each of the boss's own moves once:
      // its warning (while b.windUp) and then the move itself
      const shared = /fans|homing|summon|\+/;
      const seen = new Set();
      const moves = (maxT) => {
        let stage = null;
        for (let i = 0; i < maxT * 60; i++) {
          keep(); d.mouse.down = false; d.step(dt);
          const e = boss();
          if (!e || !e.cur || e.trans > 0) continue;
          const lab = e.cur.label || '';
          if (shared.test(lab) || seen.has(lab)) continue;
          if (e.windUp && e.as.t > 0.5 && stage !== lab) { snap(lab + ': warning', true); stage = lab; }
          else if (stage === lab && !e.windUp) { run(0.3); snap(lab, true); seen.add(lab); stage = null; }
          else if (lab === 'pods' && e.as.t > 0.7) { snap(lab, true); seen.add(lab); } // pods show no wind-up: the landing marks are the warning
        }
      };
      run(3, (e) => e.spawnT <= 0);
      run(1.0);
      snap('entrance');
      moves(30);
      const th = boss().def === G.BOSSES[2] || boss().def === G.BOSSES[3] ? [0.66, 0.33] : [0.5];
      th.forEach((t, k) => {
        const e = boss(); e.hp = e.maxHp * t - 1;
        run(0.9);
        snap(`phase ${k + 2}: change`);
        moves(40);
      });
      boss().hp = boss().maxHp * 0.04;
      run(0.1);
      run(1.3);
      snap('death');
      rows.push({ name: names[f], cells });
    }
    // each boss gets lines of up to 4 cells; cells are drawn at 2x, scaled to fit a 1280 x 880 slot
    const SW = 1280, SH = 880, LH = 44, TH = 60, PER = 4;
    let lines = 0;
    for (const r of rows) lines += Math.ceil(r.cells.length / PER);
    const sh = document.createElement('canvas'); sh.width = PER * SW; sh.height = lines * (SH + LH) + rows.length * TH;
    const g = sh.getContext('2d');
    g.fillStyle = '#14100c'; g.fillRect(0, 0, sh.width, sh.height);
    let y0 = 0;
    for (const r of rows) {
      g.fillStyle = '#f0d8a8'; g.font = 'bold 40px sans-serif'; g.fillText(r.name, 16, y0 + 46);
      y0 += TH;
      r.cells.forEach((c, j) => {
        const x = (j % PER) * SW, y = y0 + Math.floor(j / PER) * (SH + LH);
        const k = Math.min(SW / c.c.width, SH / c.c.height);
        g.drawImage(c.c, x + (SW - c.c.width * k) / 2, y + (SH - c.c.height * k) / 2, c.c.width * k, c.c.height * k);
        g.fillStyle = '#e8e0d0'; g.font = '30px sans-serif'; g.fillText(c.label, x + 14, y + SH + 34);
        g.strokeStyle = '#000'; g.lineWidth = 4; g.strokeRect(x, y, SW, SH);
      });
      y0 += Math.ceil(r.cells.length / PER) * (SH + LH);
    }
    return sh.toDataURL('image/png');
  }, only);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, Buffer.from(url.split(',')[1], 'base64'));
  console.log('wrote', out);
  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'no page errors');
  await b.close();
})();
