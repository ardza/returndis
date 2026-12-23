// Cost of G.light.draw + G.light.post with 10 enemies and 300 bullets, in ms: [draw, post, total] per quality.
// Every frame is flushed with a readback, so deferred canvas work is counted. Run: node tools/light-bench.js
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
(async () => { const { b, p } = await boot({ dpr: 1 });
 for (const K of [1, 2]) for (const f of [0, 1, 2]) { await scene(p, f, 'combat', f === 1);
  console.log('scale', K, 'floor', f, await p.evaluate(K => { const d = G._dbg, run = d.run, pl = d.players, room = d.room;
    const c = document.createElement('canvas'); c.width = 960 * K; c.height = 640 * K; const ctx = c.getContext('2d'); ctx.scale(K, K);
    while (G.enemies.length < 10) G.spawnEnemy(G.enemies[0] ? G.enemies[0].type || 'drifter' : 'drifter', pl[0].x + Math.random() * 600 - 300, pl[0].y + Math.random() * 400 - 200, {}); G.enemies.forEach(e => e.spawnT = 0);
    const cols = ['#ff4f7b', '#ffd34d', '#ff5de0', '#ff8a4d']; const eb = [], pb = []; for (let i = 0; i < 260; i++) eb.push({ x: d.cam.x + Math.random() * 960, y: d.cam.y + Math.random() * 640, r: 6, c: cols[i & 3], t: 1 }); for (let i = 0; i < 40; i++) pb.push({ x: d.cam.x + Math.random() * 960, y: d.cam.y + Math.random() * 640, size: 3, color: '#8fffe0' });
    pl[0].sinceFire = 0.02;
    const v = { cam: d.cam, room, theme: run.theme, themeIndex: run.floor, players: pl, enemies: G.enemies, ebul: eb, pbul: pb, shocks: [{ x: pl[0].x + 100, y: pl[0].y, max: 90, t: .05, dur: .25, c: '#ffa' }], t: 3, dt: 1 / 60 };
    const run1 = (fn, n = 120) => { ctx.getImageData(0, 0, 1, 1); const t0 = performance.now(); for (let i = 0; i < n; i++) { v.t += 1 / 60; ctx.fillStyle = '#123'; ctx.fillRect(0, 0, 960, 640); fn(); ctx.getImageData(0, 0, 1, 1); } return (performance.now() - t0) / n; };
    const D = () => { ctx.save(); ctx.translate(-d.cam.x, -d.cam.y); G.light.draw(ctx, v); ctx.restore(); }, P = () => G.light.post(ctx, v), out = {};
    for (const q of [2, 1]) { G.light.quality = q; run1(() => { D(); P(); }, 20); const base = run1(() => { }), dd = run1(D) - base, pp = run1(P) - base; out['q' + q] = [dd, pp, dd + pp].map(x => +x.toFixed(2)); let r = 0; G.light.ms = 0; run1(() => { D(); P(); }, 60); }
    G.light.quality = 2; return JSON.stringify(out); }, K)); }
 console.log(await p.evaluate(() => { const c = document.createElement('canvas').getContext('webgl'); const e = c && c.getExtension('WEBGL_debug_renderer_info'); return c ? c.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'no gl'; }));
 await b.close(); })();
