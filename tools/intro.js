// The studio intro: it plays, ends on the title screen, can be skipped without pressing a menu button, and can never block the game.
//   node tools/intro.js [folder for pictures]
const { chromium } = require('playwright'), path = require('path'), url = 'file://' + path.join(__dirname, '../index.html');
const out = process.argv[2]; if (out) require('fs').mkdirSync(out, { recursive: true });
(async () => {
  const b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] }); const bad = [];
  const open = async (q, o = {}) => { const p = await b.newPage({ viewport: { width: 960, height: 600 }, deviceScaleFactor: 1, userAgent: o.ua, reducedMotion: 'no-preference' });
    p.on('pageerror', e => bad.push(q + ' error: ' + e.message));
    if (o.init) await p.addInitScript(o.init);
    await p.goto(url + q, { waitUntil: 'domcontentloaded' }); return p; };
  const started = p => p.evaluate(() => G._dbg.S.t > 0), screen = p => p.evaluate(() => G._dbg.S.screen), gone = p => p.evaluate(() => !document.querySelector('.ardza-intro'));
  const ok = (c, m) => { if (!c) bad.push(m); };
  const jobs = [
    async () => { const p = await open('?intro&introcapture', {}); await p.waitForFunction(() => window.__ardzaIntro); let t = 0;   // stepped by hand: pictures and the natural end
      for (const at of [0.7, 1.3, 2.2, 3.4, 5.9]) { await p.evaluate(n => { for (let i = 0; i < n; i++) __ardzaIntro.step(1 / 60); }, Math.round((at - t) * 60)); t = at; if (out) await p.screenshot({ path: path.join(out, 'intro_' + at + '.png') }); }
      ok(!await started(p), 'the game started under the intro'); await p.evaluate(() => { for (let i = 0; i < 200 && window.__ardzaIntro && !__ardzaIntro.step(1 / 60); i++); });
      await p.waitForFunction(() => G._dbg.S.t > 0 && !document.querySelector('.ardza-intro'), null, { timeout: 15000 }).catch(() => {}); ok(await started(p) && await gone(p), 'no title after the intro'); if (out) await p.screenshot({ path: path.join(out, 'after.png') }); },
    async () => { const p = await open('?intro', { ua: 'Mozilla/5.0 Electron/45.0', init: () => { const A = window.AudioContext; window.AudioContext = class extends A { constructor(...a) { super(...a); (window.__ctx ||= []).push(this); } }; } });   // real time, with sound
      const t0 = Date.now(); await p.waitForFunction(() => G._dbg.S.t > 0, null, { timeout: 24000 }); console.log('real-time length', ((Date.now() - t0) / 1000).toFixed(1) + ' s');
      console.log('sound', await p.evaluate(() => (window.__ctx || []).map(c => c.state).join()) || 'none'); await p.waitForTimeout(3000); console.log('sound later', await p.evaluate(() => (window.__ctx || []).map(c => c.state).join())); },
    async () => { const p = await open('?intro'); await p.waitForSelector('.ardza-intro'); await p.waitForTimeout(1200); await p.keyboard.down('Enter'); await p.waitForFunction(() => !document.querySelector(".ardza-intro"), null, { timeout: 15000 }).catch(() => {}); await p.keyboard.down('Enter'); await p.waitForTimeout(500);   // skip and keep holding
      ok(await started(p) && await gone(p), 'key did not skip'); ok(await screen(p) === 'title', 'the skipping key also pressed a menu button'); await p.keyboard.up('Enter'); await p.keyboard.press('Enter'); await p.waitForTimeout(300); ok(await screen(p) !== 'title' , 'Enter does nothing after the intro'); },
    async () => { const p = await open('?intro', { init: () => { window.__b = false; navigator.getGamepads = () => [{ index: 0, connected: true, id: 'test', mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: i === 0 && window.__b, value: i === 0 && window.__b ? 1 : 0 })) }]; } });
      await p.waitForSelector('.ardza-intro'); await p.waitForTimeout(1200); await p.evaluate(() => { window.__b = true; }); await p.waitForFunction(() => !document.querySelector(".ardza-intro"), null, { timeout: 15000 }).catch(() => {}); await p.waitForTimeout(500); ok(await started(p) && await gone(p), 'controller did not skip'); ok(await screen(p) === 'title', 'the held controller button also pressed a menu button'); },
    async () => { const p = await open('?intro', { init: () => { HTMLCanvasElement.prototype.getContext = (g => function (...a) { if (this.parentNode && this.parentNode.className === 'ardza-intro') throw new Error('test'); return g.apply(this, a); })(HTMLCanvasElement.prototype.getContext); } });
      await p.waitForTimeout(800); ok(await started(p) && await gone(p), 'a broken intro blocks the game'); },
    async () => { for (const q of ['', '?intro&nointro']) { const p = await open(q); await p.waitForTimeout(500); ok(await started(p) && await gone(p), 'intro not left out for "' + q + '"'); } },
  ];
  await Promise.all(jobs.map(j => j().catch(e => bad.push(String(e.message).split('\n')[0]))));
  console.log(bad.length ? 'PROBLEMS\n' + bad.join('\n') : 'ALL GOOD'); await b.close(); process.exit(bad.length ? 1 : 0);
})();
