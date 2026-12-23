// Cost of G.light.draw + G.light.post in ms with 10 monsters, 300 bullets and an explosion.
//   node tools/light-bench.js                     this version, at 1x, 1080p and 2x size
//   node tools/light-bench.js old.js [scales]     another copy of light.js against this one, taking turns in the same page
// Every frame is flushed with a readback, so deferred canvas work is counted (software drawing: a graphics card is far faster).
// avg = mean per frame, worst = slowest 5 % of frames, enter = the first 12 frames after walking into a room (slowest one).
const { chromium } = require('playwright'); const fs = require('fs'), path = require('path');
const src = f => fs.readFileSync(f, 'utf8'), here = path.join(__dirname, '../src/light.js'), old = process.argv[2] && process.argv[2] !== '-' ? process.argv[2] : null;
const scales = (process.argv[3] || '1,1.6875,2').split(',').map(Number), floors = (process.argv[4] || '0,1,2').split(',').map(Number);
(async () => {
  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 960, height: 640 } });
  p.on('pageerror', e => console.log('PAGEERR', String(e)));
  await p.goto('file://' + path.join(__dirname, '../index.html'), { waitUntil: 'load' }); await p.waitForTimeout(800);
  await p.evaluate(([a, o]) => {
    window.requestAnimationFrame = () => 0; window.VERS = {}; const keep = G.light, load = s => { G.light = undefined; (0, eval)(s); const l = G.light; l.auto = false; return l; };
    if (o) VERS.old = load(o); VERS.new = load(a); G.light = keep; keep.auto = false;
  }, [src(here), old && src(old)]);
  for (const K of scales) for (const f of floors) {
    const r = await p.evaluate(([K, f]) => {
      const d = G._dbg; d.S.coop = f === 1; d.newRun(); if (f) d.startFloor(f);
      const rooms = [...d.run.map.rooms.values()].filter(r => r.type === 'combat').sort((a, b) => b.obstacles.length - a.obstacles.length), room = rooms[0]; d.enterRoom(room, 's');
      const pl = d.players; pl.forEach((q, i) => { q.x = G.W / 2 + i * 90 - 150; q.y = G.H / 2 + 60; q.aim = -0.6; }); for (let i = 0; i < 90; i++) { pl.forEach(q => { q.hp = 1e4; }); d.step(1 / 60); }
      const c = document.createElement('canvas'); c.width = 960 * K; c.height = 640 * K; const ctx = c.getContext('2d'); ctx.scale(K, K); const flush = () => ctx.getImageData(0, 0, 1, 1);
      let s = 7; const rnd = () => (s = s * 16807 % 2147483647) / 2147483647, cam = { x: d.cam.x, y: d.cam.y };
      const mobs = []; for (let i = 0; i < 10; i++) mobs.push({ x: cam.x + 100 + rnd() * 760, y: cam.y + 100 + rnd() * 440, r: 14, color: ['#ff4f7b', '#ffb03a'][i & 1], spawnT: 0 });
      const cols = ['#ff4f7b', '#ffd34d', '#ff5de0', '#ff8a4d'], eb = [], pb = []; for (let i = 0; i < 260; i++) eb.push({ x: cam.x + rnd() * 960, y: cam.y + rnd() * 640, r: 6, c: cols[i & 3], t: 1 }); for (let i = 0; i < 40; i++) pb.push({ x: cam.x + rnd() * 960, y: cam.y + rnd() * 640, size: 3, color: '#8fffe0' });
      pl[0].sinceFire = 0.02;
      const v = { cam, room, theme: d.run.theme, themeIndex: d.run.floor, players: pl, enemies: mobs, ebul: eb, pbul: pb, shocks: [{ x: pl[0].x + 100, y: pl[0].y, max: 90, t: 0.05, dur: 0.25, c: '#ffa' }], t: 3, dt: 1 / 60 };
      const one = l => { v.t += 1 / 60; cam.x += 2; if (cam.x > d.cam.x + 60) cam.x = d.cam.x; ctx.fillStyle = '#123'; ctx.fillRect(0, 0, 960, 640); flush(); const t0 = performance.now(); if (l) { ctx.save(); ctx.translate(-Math.round(cam.x), -Math.round(cam.y)); l.draw(ctx, v); ctx.restore(); l.post(ctx, v); } flush(); return performance.now() - t0; };
      const out = {}, T = {}; for (const n in VERS) for (const q of [2, 1]) T[n + ' ' + (q > 1 ? 'high' : 'low')] = [];
      for (let k = 0; k < 6; k++) for (const n in VERS) for (const q of [2, 1]) { VERS[n].quality = q; for (let i = 0; i < 6; i++) one(VERS[n]); for (let i = 0; i < 24; i++) T[n + ' ' + (q > 1 ? 'high' : 'low')].push(one(VERS[n])); }
      for (const n in VERS) { VERS[n].quality = 2; let w = []; for (let k = 0; k < 4 && rooms[1]; k++) { v.room = rooms[1 + (k & 1)] || room; let m = 0; for (let i = 0; i < 12; i++) m = Math.max(m, one(VERS[n])); w.push(m); } v.room = room; out[n + ' enter'] = +w.sort((a, b) => a - b)[w.length >> 1].toFixed(1); }
      for (const n in T) { const a = T[n].sort((x, y) => x - y), u = a.slice(0, a.length * 0.9); out[n] = +(u.reduce((x, y) => x + y, 0) / u.length).toFixed(2) + ' (worst ' + a[a.length * 0.95 | 0].toFixed(1) + ')'; }
      return out;
    }, [K, f]);
    console.log('size ' + K + 'x floor ' + (f + 1), JSON.stringify(r).replace(/["{}]/g, '').replace(/,/g, '  '));
  }
  await b.close();
})();
