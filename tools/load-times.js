// How long the player waits: start-up to the main menu, starting a game, every room, every floor.
//   node tools/load-times.js [slow-down factor, 1 = this computer]
const { chromium } = require('playwright'), path = require('path');
(async () => { const slow = +process.argv[2] || 1, b = await chromium.launch(), p = await b.newPage({ viewport: { width: 1280, height: 800 } });
  if (slow > 1) await (await p.context().newCDPSession(p)).send('Emulation.setCPUThrottlingRate', { rate: slow });
  const t0 = Date.now(); await p.goto('file://' + path.join(__dirname, '../index.html'), { waitUntil: 'domcontentloaded' }); await p.waitForFunction(() => window.G && G._dbg && G._dbg.S.t > 0); console.log('start to main menu', Date.now() - t0, 'ms');
  console.log(await p.evaluate(() => { window.requestAnimationFrame = () => 0; const d = G._dbg, out = []; const px = () => document.getElementById('game').getContext('2d').getImageData(0, 0, 1, 1);
    const time = f => { const t = performance.now(); f(); d.step(1 / 60); d.render(); px(); return performance.now() - t; };
    d.S.coop = true; G.save.wins = 1; out.push('new game ' + time(() => d.newRun()).toFixed(0) + ' ms');
    for (let fl = 0; fl < G.rooms.places; fl++) { if (fl) out.push('floor ' + (fl + 1) + ' ' + time(() => d.startFloor(fl)).toFixed(0) + ' ms'); const t = [], n = [];
      for (const r of [...d.run.map.rooms.values()]) { t.push(time(() => d.enterRoom(r, 's'))); let m = 0; for (let i = 0; i < 6; i++) m = Math.max(m, time(() => 0)); n.push(m); }
      out.push('floor ' + (fl + 1) + ': ' + t.length + ' rooms, entering one: usually ' + t.slice().sort((a, b) => a - b)[t.length >> 1].toFixed(0) + ' ms, worst ' + Math.max(...t).toFixed(0) + ' ms; slowest frame after ' + Math.max(...n).toFixed(0) + ' ms'); }
    return out.join('\n') + '\nerrors ' + [...d.errs].length; })); await b.close(); })();
