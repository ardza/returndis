const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 960, height: 640 } });
  p.on('pageerror', e => console.log('PAGEERR', e.stack)); p.on('console', m => m.type() === 'error' && !/ERR_FILE/.test(m.text()) && console.log('ERR', m.text()));
  await p.goto('file://' + require('path').join(__dirname, '../index.html'), { waitUntil: 'domcontentloaded' }); await p.waitForTimeout(300);
  console.log(JSON.stringify(await p.evaluate(() => {
    window.requestAnimationFrame = () => 0; const d = G._dbg, res = { styles: {}, tried: 0, vaulted: 0, stuckInBox: 0, tallCrossed: 0, bulletsStoppedByLow: 0, bulletsThroughLow: 0, zLeft: 0 };
    d.S.coop = false;
    for (let n = 0; n < 12; n++) { d.newRun(); d.startFloor(n % 3);
      for (const r of d.run.map.rooms.values()) { if (r.type !== 'combat') continue; d.enterRoom(r, 'e'); G.enemies.length = 0; r.waves = [[]]; r.waveIdx = 0; const q = d.players[0];
        for (const o of r.obstacles) for (const [dx, dy, k] of [[1, 0, 'KeyD'], [-1, 0, 'KeyA'], [0, 1, 'KeyS'], [0, -1, 'KeyW']]) {
          q.vault = null; q.z = 0; q.dashT = 0; q.dashCd = 0; q.x = o.x + o.w / 2 - dx * (o.w / 2 + 14); q.y = o.y + o.h / 2 - dy * (o.h / 2 + 14); q.vx = q.vy = 0; if (G.inObstacle(q.x, q.y, 10)) continue;
          for (const c of ['KeyW', 'KeyA', 'KeyS', 'KeyD']) d.keys[c] = c === k; d.pressed.Space = true; let v = false;
          for (let i = 0; i < 50; i++) { G.enemies.length = 0; G.ebul.length = 0; d.step(1 / 60); if (q.vault) { v = true; if (i === 0) res.styles[q.vault.style] = (res.styles[q.vault.style] || 0) + 1; } if (!v && i > 12 || v && !q.vault) break; }
          const crossed = dx ? (q.x - o.x - o.w / 2) * dx > 0 : (q.y - o.y - o.h / 2) * dy > 0;
          if (o.level === 1) { res.tried++; if (v && crossed) res.vaulted++; } else if (crossed) res.tallCrossed++;
          if (!q.vault && G.inObstacle(q.x, q.y, 6)) res.stuckInBox++; if (!q.vault && q.z) res.zLeft++;
          if (dx === 1 && o.level === 1) { d.keys.KeyD = false; q.vault = null; q.x = q.y = 60; const e = G.eShot(o.x - 20, o.y + o.h / 2, 0, 200, 6, '#ff4f7b'); for (let i = 0; i < 90 && G.ebul.includes(e); i++) d.step(1 / 60); (e.x < o.x + o.w ? res.bulletsStoppedByLow++ : res.bulletsThroughLow++); }
        } } }
    return res; })));
  await b.close();
})();
