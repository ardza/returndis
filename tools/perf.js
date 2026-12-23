const { chromium } = require('playwright');
(async () => { const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 960, height: 640 } });
 await p.goto('file://' + require('path').join(__dirname, '../index.html'), { waitUntil: 'load' }); await p.waitForTimeout(400);
 console.log(await p.evaluate(() => { window.requestAnimationFrame = () => 0; const d = G._dbg, out = {}, c = document.querySelector('canvas').getContext('2d'); const flush = () => c.getImageData(0, 0, 1, 1);
  d.newRun(); const r = [...d.run.map.rooms.values()].filter(r => r.type === 'combat')[1]; d.enterRoom(r, 's'); for (let i = 0; i < 200; i++) d.step(1 / 60); for (let i = 0; i < 40; i++) d.render(); flush();
  const run = () => { let best = 1e9; for (let k = 0; k < 5; k++) { const t = performance.now(); for (let i = 0; i < 12; i++) d.render(); flush(); best = Math.min(best, (performance.now() - t) / 12); } return +best.toFixed(2); };
  out.all = run(); const off = (o, k) => { const s = o[k]; o[k] = () => {}; const v = run(); o[k] = s; return +(out.all - v).toFixed(2); };
  for (const [n, o, ks] of [['light', G.light, ['draw', 'post']], ['ui', G.ui, ['hud', 'cursor']], ['art', G.art, ['drawPlayer', 'drawPickup', 'drawDoorBarrier']]]) for (const k of ks) if (o && o[k]) out[n + '.' + k] = off(o, k);
  const m = d.enemies.map(e => e.def); const ds = m.map(x => x.draw); m.forEach(x => x.draw = () => {}); out.enemies = +(out.all - run()).toFixed(2); m.forEach((x, i) => x.draw = ds[i]); out.n = [d.enemies.length, G.ebul.length]; out.quality = G.light && G.light.quality; return JSON.stringify(out); })); await b.close(); })();
