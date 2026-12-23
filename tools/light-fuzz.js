// Feeds G.light malformed views at every quality and prints any warning it logs. Run: node tools/light-fuzz.js
const { chromium } = require('playwright'); const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..') + path.sep;
const boot = async (opt = {}) => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: opt.w || 960, height: opt.h || 640 }, deviceScaleFactor: opt.dpr || 1 });
  p.on('console', m => { if (['error', 'warning'].includes(m.type()) && !/ERR_|404/.test(m.text())) console.log(m.type(), m.text().slice(0, 300)); }); p.on('pageerror', e => console.log('PAGEERR', String(e), e.stack));
  await p.route('**/*', r => {
    const u = new URL(r.request().url()); if (u.host !== 'game.test') return r.abort();
    const f = root + (u.pathname === '/' ? 'index.html' : u.pathname.slice(1)); if (!fs.existsSync(f)) return r.fulfill({ status: 404, body: '' });
    const s = fs.readFileSync(f, 'utf8');
    r.fulfill({ body: s, contentType: f.endsWith('.js') ? 'text/javascript' : 'text/html' });
  });
  await p.goto('http://game.test/', { waitUntil: 'domcontentloaded' }); await p.waitForTimeout(500);
  return { b, p };
};
// freeze the loop, build a deterministic fight by stepping, return
const scene = (p, f, type, coop, secs = 3.2) => p.evaluate(([f, type, coop, secs]) => {
  const d = G._dbg; window.requestAnimationFrame = () => 0; G.light.auto = false; d.S.coop = coop; d.newRun(); if (f) d.startFloor(f);
  const rs = [...d.run.map.rooms.values()].filter(r => r.type === type), r = rs.sort((a, b) => b.obstacles.length - a.obstacles.length)[0]; if (!r) return 'none';
  d.enterRoom(r, 's'); d.players.forEach((q, i) => { q.x = G.W / 2 + i * 90 - 150; q.y = G.H / 2 + 60; q.maxHp = 100; });
  G.players.forEach(q => q.oh = null); d.mouse.x = 640; d.mouse.y = 200; d.mouse.down = true;
  for (let i = 0; i < secs * 60; i++) { d.players.forEach(q => { q.hp = 1e4; q.downed = false; }); d.step(1 / 60); if (i % 4 == 0) d.render(); }
  d.players.forEach(q => { q.hp = 78; q.hurtT = 0; }); d.S.screen = 'play';
  return JSON.stringify({ w: G.W, h: G.H, ob: r.obstacles.length, e: G.enemies.length, eb: G.ebul.length, pb: d.pbul.length });
}, [f, type, coop, secs]);
(async () => { const { b, p } = await boot({ dpr: 1 }); await scene(p, 0, 'combat', true, 1);
 console.log(await p.evaluate(() => { const c = document.createElement('canvas').getContext('2d'); const warns = []; const w = console.warn; console.warn = (...a) => warns.push(a.join(' '));
  for (const v of [undefined, null, {}, { room: {} }, { room: { obstacles: [{}] , w: 1000, h: 800 }, players: [{}, null], enemies: [{}, null], ebul: [null, {}], pbul: [{}], shocks: [{}, null], cam: null }, { room: { w: 1, h: 1, doors: { n: 1 }, doorsOpen: true, portal: {}, items: [{}], pickups: [{}] }, themeIndex: 9, players: [{ x: 1, y: 1, hp: 1, maxHp: 100, sinceFire: 0 }], ebul: [{ x: 5, y: 5, c: 'hsl(20 90% 50%)', r: 4 }] }])
   for (const q of [0, 1, 2]) { G.light.quality = q; G.light.draw(c, v); G.light.post(c, v); }
  console.warn = w; G.light.quality = 2; const pl = G.players[0]; pl.hp = 15; G._dbg.clearRoom && G._dbg.clearRoom(); pl.x = G.W / 2 - 60; pl.y = 300; pl.aim = -1; for (let i = 0; i < 40; i++) G._dbg.step(1 / 60); G._dbg.render(); return JSON.stringify({ warns, errs: [...G._dbg.errs].filter(e => /light/.test(e)) }); }));
 await b.close(); })();
