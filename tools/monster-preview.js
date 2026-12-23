// Monster preview: loads the real game, stages creatures, renders a 2x contact sheet
// (each creature large, named, several facings/poses) plus one in-game screenshot.
// Usage (from repo root): node tools/monster-preview.js [outDir]
// Needs: npm i -D playwright && npx playwright install chromium
const path = require('path');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '..');
const out = path.resolve(process.argv[2] || path.join(root, 'tools', 'preview-out'));
require('fs').mkdirSync(out, { recursive: true });
const TYPES = ['sporeling', 'thornspire', 'bloomer', 'lunger'];
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1200, height: 800 }, deviceScaleFactor: 2 });
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.stack || String(e)));
  p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await p.goto('file://' + path.join(root, 'index.html'), { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(1200);
  // in-game shot: floor 0 combat room with one of each creature near the player
  await p.evaluate((types) => {
    const d = G._dbg; d.newRun();
    const r = [...d.run.map.rooms.values()].find((r) => r.type === 'combat'); d.enterRoom(r, 's');
    G.enemies.length = 0;
    d.players.forEach((q, i) => { q.x = G.W / 2 + i * 60; q.y = G.H / 2 + 60; q.hp = 1e4; q.maxHp = 100; });
    types.forEach((t, i) => { const a = -0.5 - i * 0.7; const e = G.spawnEnemy(t, G.W / 2 + Math.cos(a) * 230, G.H / 2 + 60 + Math.sin(a) * 200, { elite: false }); });
  }, TYPES);
  await p.waitForTimeout(3500);
  await p.evaluate(() => G._dbg.players.forEach((q) => { q.hp = 80; }));
  await p.screenshot({ path: path.join(out, 'ingame_floor0.png') });
  // contact sheet
  const data = await p.evaluate(async (types) => {
    const W = 1500, H = 1420, S = 2;
    const cv = document.createElement('canvas'); cv.width = W * S; cv.height = H * S;
    const g = cv.getContext('2d'); g.scale(S, S);
    g.fillStyle = '#0a1712'; g.fillRect(0, 0, W, H);
    g.strokeStyle = 'rgba(77,255,166,0.05)';
    for (let x = 0; x < W; x += 40) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke(); }
    for (let y = 0; y < H; y += 40) { g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); }
    g.fillStyle = '#e8fff4'; g.font = '700 26px system-ui'; g.fillText('LOOPBORN — The Verdant Wreck: creatures (3/4 view, 2x)', 24, 40);
    const pl = G._dbg.players[0];
    const step = (e, n) => { for (let i = 0; i < n; i++) { e.t += 1 / 60; e.def.update(e, 1 / 60, 1); e.x += e.vx / 60; e.y += e.vy / 60; e.vx *= 0.5; e.vy *= 0.5; G.ebul.length = 0; } };
    // stage each creature: rows of 4 poses (facing S, E, N + anticipation)
    const cell = 170, sc = 2.2, cx0 = 330, rowY = (i) => 150 + i * 205;
    types.forEach((t, i) => {
      const def = G.ENEMIES[t];
      g.fillStyle = def.color; g.font = '700 20px system-ui'; g.fillText(def.name.toUpperCase(), 24, rowY(i) - 40);
      g.fillStyle = '#9fb8ad'; g.font = '13px system-ui'; g.fillText('facing you · side · away · attack wind-up', 24, rowY(i) - 20);
      for (let k = 0; k < 4; k++) {
        const e = G.spawnEnemy(t, 600, 500, { elite: false }); G.enemies.splice(G.enemies.indexOf(e), 1);
        e.spawnT = 0; e.t = 0;
        const a = [Math.PI / 2, 0, -Math.PI / 2, 0.6][k];
        pl.x = e.x + Math.cos(a) * 200; pl.y = e.y + Math.sin(a) * 200;
        step(e, 90);
        if (k === 3) { // force anticipation
          const an = e.an; e.cd = 0.05; e.st = 99; if (t === 'lunger') { e.state = 'wind'; e.tx = e.x + 140; e.ty = e.y + 90; e.wind = 0.65; e.st = 0.2; }
          if (t === 'thornspire') { e.state = 'burst'; e.bt = 99; }
          for (let j = 0; j < 20; j++) { an.antT = 1; if (t === 'lunger') e.state = 'wind', e.st = 0.2; step(e, 1); }
          an.ant = 1;
        }
        const ox = cx0 + k * 300, oy = rowY(i) + 60;
        g.save(); g.translate(ox, oy); g.scale(sc, sc); g.translate(-e.x, -e.y);
        e.def.draw(g, e); g.restore();
      }
    });
    // Boss: two phases
    const bdef = G.BOSSES[0];
    g.fillStyle = bdef.bc; g.font = '700 22px system-ui'; g.fillText(bdef.name + ' — ' + bdef.title, 24, 1000);
    for (let k = 0; k < 3; k++) {
      const bb = { type: 'boss', def: bdef, isBoss: true, x: 600, y: 600, vx: 0, vy: 0, r: bdef.r, hp: 1500, maxHp: 1500, spawnT: 0, flash: 0, t: 0, tm: {}, st: 0, state: '', ang: 0, seed: 1 };
      bdef.init(bb);
      const a = [Math.PI / 2, 0.3, Math.PI / 2][k];
      pl.x = bb.x + Math.cos(a) * 300; pl.y = bb.y + Math.sin(a) * 300;
      if (k === 2) bb.hp = 600;
      for (let j = 0; j < 150; j++) { bb.t += 1 / 60; bdef.update(bb, 1 / 60, 1); bb.x += bb.vx / 60; bb.y += bb.vy / 60; bb.vx *= 0.3; bb.vy *= 0.3; G.ebul.length = 0; }
      if (k === 1) { bb.an.antT = 1; bb.an.ant = 1; }
      const ox = 260 + k * 470, oy = 1340;
      g.save(); g.translate(ox, oy); g.scale(1.25, 1.25); g.translate(-bb.x, -bb.y); bdef.draw(g, bb); g.restore();
      g.fillStyle = '#9fb8ad'; g.font = '13px system-ui'; g.fillText(['phase 1 · facing you', 'phase 1 · bloom open (attack)', 'phase 2 · roots awaken'][k], ox - 90, 1405);
    }
    // timing
    const tc = document.createElement('canvas'); tc.width = 960; tc.height = 640; const tg = tc.getContext('2d');
    for (const e of G.enemies) { tg.save(); e.def.draw(tg, e); tg.restore(); } // warm sprite caches
    const t0 = performance.now();
    for (let n = 0; n < 50; n++) for (const e of G.enemies) { tg.save(); e.def.draw(tg, e); tg.restore(); }
    const ms = (performance.now() - t0) / 50;
    return { url: cv.toDataURL('image/png'), ms, n: G.enemies.length };
  }, TYPES);
  require('fs').writeFileSync(path.join(out, 'monsters_concept.png'), Buffer.from(data.url.split(',')[1], 'base64'));
  console.log('draw ms for', data.n, 'live enemies:', data.ms.toFixed(2));
  // boss in game
  await p.evaluate(() => { const d = G._dbg; const r = [...d.run.map.rooms.values()].find((r) => r.type === 'boss'); d.enterRoom(r, 's'); d.players.forEach((q) => { q.x = G.W / 2 - 60; q.y = G.H * 0.62; q.hp = 1e4; }); });
  await p.waitForTimeout(6000);
  await p.screenshot({ path: path.join(out, 'ingame_boss0.png') });
  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'no page errors');
  await b.close();
})();
