// Pictures of the three bosses in the real game at 2x: entrance, wind-up, attack, each phase change and its new look, and death.
// usage: node tools/boss-shots.js [out.png]     (default shots/bosses.png)
// Runs the real game headless with requestAnimationFrame stopped and steps it by hand; the players can't be hurt.
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');
const out = path.resolve(process.argv[2] || path.join(__dirname, '../shots/bosses.png'));
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 960, height: 640 }, deviceScaleFactor: 2 });
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto('file://' + path.join(__dirname, '../index.html'), { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(600);
  const url = await p.evaluate(() => {
    window.requestAnimationFrame = () => 0;
    const d = G._dbg, dt = 1 / 60, cv = document.getElementById('game');
    const CW = 380, CH = 320, K = cv.width / 960;          // crop in view pixels; K = 2 at 2x
    const names = ['THE THORNMOTHER', 'GLASS LEVIATHAN', 'THE RECURRENT'];
    const rows = [];
    for (let f = 0; f < 3; f++) {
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
      const snap = (label) => {
        const e = boss(); if (!e) return;
        // centre the view on the boss for the picture (keeps the HUD corners out of the crop)
        const cx = d.cam.x, cy = d.cam.y;
        d.cam.x = Math.max(0, Math.min(G.W - 960, e.x - 480)); d.cam.y = Math.max(0, Math.min(G.H - 640, e.y - 360));
        d.render();
        const vx = e.x - d.cam.x, vy = e.y - d.cam.y;
        d.cam.x = cx; d.cam.y = cy;
        const sx = Math.max(0, Math.min(960 - CW, vx - CW / 2)), sy = Math.max(0, Math.min(640 - CH, vy - CH * 0.62));
        const c = document.createElement('canvas'); c.width = CW * K; c.height = CH * K;
        c.getContext('2d').drawImage(cv, sx * K, sy * K, CW * K, CH * K, 0, 0, CW * K, CH * K);
        cells.push({ c, label });
      };
      run(3, (e) => e.spawnT <= 0);
      run(1.0);
      snap('entrance');
      run(10, (e) => !e.intro && !e.cur && e.pause > 0 && e.pause < 0.1);
      snap('wind-up');
      run(4, (e) => e.cur && e.as && e.as.t > 0.6);
      snap('attack: ' + (boss().lastAtk || '').replace(/^P\d\.\d /, ''));
      const th = boss().def === G.BOSSES[2] ? [0.66, 0.33] : [0.5];
      th.forEach((t, k) => {
        const e = boss(); e.hp = e.maxHp * t - 1;
        run(0.9);
        snap(`phase ${k + 2}: change`);
        run(12, (e2) => !e2.trans && e2.cur && e2.as && e2.as.t > 0.7);
        snap(`phase ${k + 2}: ` + (boss().lastAtk || '').replace(/^P\d\.\d /, ''));
      });
      boss().hp = boss().maxHp * 0.04;
      run(0.1);
      run(1.3);
      snap('death');
      rows.push({ name: names[f], cells });
    }
    const cols = Math.max(...rows.map((r) => r.cells.length)), W = CW * K, H = CH * K, LH = 44, TH = 60;
    const sh = document.createElement('canvas'); sh.width = cols * W; sh.height = rows.length * (H + LH + TH);
    const g = sh.getContext('2d');
    g.fillStyle = '#14100c'; g.fillRect(0, 0, sh.width, sh.height);
    rows.forEach((r, i) => {
      const y0 = i * (H + LH + TH);
      g.fillStyle = '#f0d8a8'; g.font = 'bold 40px sans-serif'; g.fillText(r.name, 16, y0 + 46);
      r.cells.forEach((c, j) => {
        g.drawImage(c.c, j * W, y0 + TH);
        g.fillStyle = '#e8e0d0'; g.font = '30px sans-serif'; g.fillText(c.label, j * W + 14, y0 + TH + H + 34);
        g.strokeStyle = '#000'; g.lineWidth = 4; g.strokeRect(j * W, y0 + TH, W, H);
      });
    });
    return sh.toDataURL('image/png');
  });
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, Buffer.from(url.split(',')[1], 'base64'));
  console.log('wrote', out);
  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'no page errors');
  await b.close();
})();
