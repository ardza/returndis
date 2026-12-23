// Does the automatic lighting quality behave? First its rules on a made-up clock (same answer on any computer), then a real
// fight with the browser's own processor slowdown, skipped if this computer is too busy to tell.
//   node tools/light-auto.js [slowdown factor]
const { chromium } = require('playwright'); const path = require('path');
const RATE = +process.argv[2] || 6;
(async () => {
  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 480, height: 320 } }), cdp = await p.context().newCDPSession(p);
  let bad = 0; const check = (n, ok, x = '') => { if (!ok) bad++; console.log((ok ? 'ok   ' : 'FAIL ') + n + (x ? '  ' + x : '')); };
  p.on('pageerror', e => check('no page errors', false, String(e)));
  await p.goto('file://' + path.join(__dirname, '../index.html'), { waitUntil: 'load' }); await p.waitForTimeout(1500);
  const slow = r => cdp.send('Emulation.setCPUThrottlingRate', { rate: r }), q = () => p.evaluate(() => G.light.quality), fr = () => p.evaluate(() => FR);
  // Part 1: the rules on a made-up clock. The answer does not depend on how busy this computer is.
  const res = await p.evaluate(async () => {
    const real = performance.now.bind(performance), rq = window.requestAnimationFrame, c = document.createElement('canvas').getContext('2d'), out = {};
    let clock = real() + 1e5; window.requestAnimationFrame = () => 0; performance.now = () => clock;
    const L = G.light, room = () => ({}); let r = room();
    const run = (s, ms) => { const t0 = clock; while (clock - t0 < s * 1000) { clock += ms; L.post(c, { room: r }); if (L.quality === 1 && run.at === undefined) run.at = clock - t0; } };
    const fresh = () => { L.auto = false; L.quality = 2; run(0.1, 16.7); L.auto = true; r = room(); run(6, 16.7); run.at = undefined; };
    fresh(); run(60, 16.7); out['stays high at 60 a second'] = L.quality === 2;
    fresh(); for (let i = 0; i < 8; i++) { run(0.45, 60); run(1.3, 16.7); } out['ignores half-second hitches'] = L.quality === 2;
    fresh(); for (let i = 0; i < 12; i++) { r = room(); run(0.2, 180); run(0.5, 16.7); } out['ignores hitches at room changes'] = L.quality === 2;
    fresh(); for (let i = 0; i < 5; i++) { clock += 1500; run(1, 16.7); clock += 30000; run(1, 16.7); } out['ignores freezes and alt-tabs'] = L.quality === 2;
    for (const ms of [24, 45, 90, 300]) { fresh(); run(12, ms); out['drops at ' + ms + ' ms a frame, in ' + (run.at / 1000).toFixed(1) + ' s'] = L.quality === 1 && run.at < 3000; }
    fresh(); run(6, 45); let ch = 0, last = L.quality; for (let i = 0; i < 40; i++) { r = room(); run(1, i % 2 ? 16.7 : 30); if (L.quality !== last) { ch++; last = L.quality; } } out['no flicker when speed goes up and down'] = ch === 0;
    fresh(); run(6, 45); run(19, 16.7); r = room(); run(0.1, 16.7); let s = '' + L.quality; run(25, 16.7); s += L.quality; r = room(); run(0.1, 16.7); s += L.quality;    // not before 20 s, and only at a door
    run(6, 45); s += L.quality; run(40, 16.7); r = room(); run(0.1, 16.7); s += L.quality; run(50, 16.7); r = room(); run(0.1, 16.7); s += L.quality;                         // failed once: four times as long
    run(6, 45); run(900, 16.7); r = room(); run(0.1, 16.7); s += L.quality; out['climbs late, only at a door, backs off, then gives up  ' + s] = s === '1121121';
    for (const w of [2, 1, 0]) { L.auto = false; L.quality = w; run(20, 90); out['leaves the player\'s own choice alone, level ' + w] = L.quality === w; }
    performance.now = real; window.requestAnimationFrame = rq; return out;
  });
  for (const k in res) check(k, res[k]);
  // Part 2: the real thing, with the browser's processor slowdown. Only means something if the computer is otherwise free.
  await p.reload(); await p.waitForTimeout(1500);
  await p.evaluate(() => { const d = G._dbg; d.S.coop = false; d.newRun(); d.S.screen = 'play'; G.light.auto = true; G.light.quality = 2; let l = performance.now(); window.FR = 16; const tick = t => { d.players.forEach(x => { x.hp = 1e4; }); FR = FR * 0.97 + (t - l) * 0.03; l = t; requestAnimationFrame(tick); }; requestAnimationFrame(tick); });
  await p.waitForTimeout(5000); const base = await fr();
  if (base > 20) console.log('SKIP  real slowdown test: this computer is too busy (' + base.toFixed(0) + ' ms a frame before any slowdown)');
  else {
    check('real play: high at full speed', await q() === 2, base.toFixed(0) + ' ms a frame'); await slow(RATE); const t0 = Date.now();
    await p.waitForFunction(() => G.light.quality === 1, null, { timeout: 9000 }).catch(() => {}); const took = (Date.now() - t0) / 1000; check('real play: drops when slowed ' + RATE + ' times', await q() === 1 && took < 3.5, took.toFixed(1) + ' s, ' + (await fr()).toFixed(0) + ' ms a frame'); await slow(1);
  }
  await b.close(); console.log(bad ? bad + ' failed' : 'all good'); process.exit(bad ? 1 : 0);
})();
