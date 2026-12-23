// Renders src/hero.js outside the game so the robots can be judged at a large size.
//   NODE_PATH=$(npm root -g) node tools/hero-preview.js [turn|looks|sheet|all] [output folder]
// turn = 8 facings, looks = every head, chassis and back module, sheet = 8 frames of each action.
const path = require('path'), fs = require('fs'), { chromium } = require('playwright');
const OUT = path.join(path.resolve(process.argv[3] || path.join(require('os').tmpdir(), 'hero-preview')), '/');
fs.mkdirSync(OUT, { recursive: true });
// opens a bare page with hero.js and helper `fig(ctx, player, X, Y, scale, frames, mutate)` that simulates then paints only the last frame
const open = async (w, h, dpr = 1) => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  p.on('pageerror', e => console.log('PAGEERR', e.stack)); p.on('console', m => { if (m.type() !== 'debug') console.log(m.type(), m.text()); });
  await p.setContent(`<body style="margin:0;background:#1a202c"><canvas id=c width=${w} height=${h}></canvas><script>window.G={}</script></body>`);
  await p.addScriptTag({ path: path.join(__dirname, '../src/hero.js') });
  await p.evaluate(() => {
    window.c = document.getElementById('c').getContext('2d'); const nul = document.createElement('canvas').getContext('2d'); nul.canvas.width = nul.canvas.height = 4;
    window.mk = (o = {}) => { const look = o.look || {}; return Object.assign({ id: 0, x: 0, y: 0, vx: 0, vy: 0, aim: 0, sinceFire: 9, meleeCd: 0, dashT: 0, hurtT: 0, shield: 0, z: 0, landT: 0, trail: [], look, color: G.art.LOOKS.accent[look.accent || 0].hex }, o); };
    window.P2 = { suitColor: 3, accent: 1, helmet: 1, pack: 1 };
    window.fig = (q, X, Y, S, n, mut) => {
      for (let k = 0; k <= n; k++) { q.x += q.vx / 60; q.y += q.vy / 60; if (mut) mut(q, k / 60, k); if (k < n) G.art.drawPlayer(nul, q, k / 60); }
      c.save(); c.translate(X, Y); c.scale(S, S); c.translate(-q.x, -q.y - (q.z || 0)); G.art.drawTrail(c, q.trail, q.color); c.fillStyle = 'rgba(0,0,0,.35)'; c.beginPath(); c.ellipse(q.x, q.y + 10 + (q.z || 0) - (q.z > 12 ? 22 : 0), 13, 6.5, 0, 0, 7); c.fill(); G.art.drawPlayer(c, q, n / 60 + 1 / 60); c.restore();
    };
  });
  return { b, p };
};
async function turn() { const { b, p } = await open(1280, 800);
  await p.evaluate(() => { for (let r = 0; r < 2; r++) for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4, q = mk({ aim: a, look: r ? P2 : {} }); if (r) { q.vx = Math.cos(a) * 270; q.vy = Math.sin(a) * 270; } fig(q, 80 + i * 160, 250 + r * 380, 5.5, 60 + (r ? i * 3 : 0)); } });
  await p.screenshot({ path: OUT + 'turn.png' }); await b.close(); }
async function looks() { const { b, p } = await open(1200, 1000);
  await p.evaluate(() => {
    c.fillStyle = '#9fb0c8'; c.font = '600 15px sans-serif'; c.textAlign = 'center'; let y = 0;
    for (const k of ['helmet', 'suit', 'pack']) { G.art.LOOKS[k].forEach((n, i) => { for (const back of [0, 1]) { const q = mk({ aim: back ? -2.2 : 0.95, look: Object.assign({ suitColor: 0, accent: 0, pack: 2 }, { [k]: i }) }); fig(q, 60 + i * 200 + back * 85, y + 180, 4, 50); } c.fillText(n, 100 + i * 200, y + 250); }); y += 260; }
    for (let i = 0; i < 6; i++) { const q = mk({ aim: 0.2 + i * 0.5, vx: 270, look: P2 }); if (i > 2) { q.vx = 0; q.vy = i == 4 ? -270 : 270; } fig(q, 100 + i * 190, y + 170, 4, 50 + i * 3); }
  });
  await p.screenshot({ path: OUT + 'looks.png' }); await b.close(); }
async function sheet() { const { b, p } = await open(2000, 2150);
  await p.evaluate(() => {
    const rows = {
      strafe: (q, k, i) => { q.vx = 0; q.vy = 270; q.aim = 0; }, back: (q) => { q.vx = -250; q.aim = 0; },
      shoot: (q, t, k, i) => { q.aim = 0.3; q.sinceFire = (t * 7 % 1) / 7; },
      melee: (q, t, k, n, i) => { q.aim = 0.35; q.meleeCd = 0.65 - (0.012 + i * 0.05) + (n - k) / 60; if (q.meleeCd > 0.65) q.meleeCd = 0; },
      dash: (q, t, k, n, i) => { const u = i / 60 * 2 - (n - k) / 60; q.dashDx = 1; q.dashDy = 0; q.aim = 0.2; q.dashT = u > 0 && u <= 0.18 ? 0.18 - u + 0.001 : 0; q.vx = q.dashT > 0 ? 860 : 0; if (q.dashT > 0) q.trail.push({ x: q.x, y: q.y, a: 0, life: 1 }); q.trail.forEach(e => e.life -= 4 / 60); },
      downed: (q, t, k, n, i) => { q.aim = 0.8; q.downed = k > n - i * 6; if (q.downed && k < n - i * 6 + 14) q.hurtT = 0.85 - (k - n + i * 6) / 60; }, hurt: (q, t, k, n, i) => { q.aim = 0.5; q.hurtT = i ? 0.86 - i * 0.05 + (n - k) / 60 : 0; if (q.hurtT > 0.85) q.hurtT = 0; q.shield = i > 5 ? 1 : 0; },
    };
    for (const style of ['roll', 'hurdle', 'slide']) rows[style] = (q, t, k, n, i) => { const K = i / 7 - (n - k) / 60 / 0.42; q.aim = 0.2; q.vx = 200; q.vault = K >= 0 && K < 1 ? { k: K, dx: 1, dy: 0, style, side: 1 } : null; if (K < 0) q.vx = 0; const a = Math.sin(Math.PI * Math.max(0, K)); q.z = q.vault ? (style === 'hurdle' ? a * 46 : Math.min(1, a * 1.7) * (style === 'roll' ? 28 : 23)) : 0; };
    Object.entries(rows).forEach(([name, f], r) => { const y = 150 + r * 212; c.fillStyle = '#9fb0c8'; c.font = '600 20px sans-serif'; c.fillText(name, 10, y - 90);
      for (let i = 0; i < 8; i++) { const n = 60 + (r < 2 ? i * 3 : 0), q = mk({ look: r % 2 ? P2 : {} }); const X = 150 + i * 240;
        if (name === 'roll' || name === 'hurdle' || name === 'slide') { c.fillStyle = '#2c5a50'; c.fillRect(X - 50, y - 66, 100, 80); c.fillStyle = '#17302b'; c.fillRect(X - 50, y + 14, 100, 88 - 20); }
        const S = 4, dp = G.art.drawPlayer; fig(q, X, y + 0, S, n, (q, t, k) => f(q, t, k, n, i)); } });
  });
  await p.screenshot({ path: OUT + 'sheet.png' }); await b.close(); }
(async () => {
  const all = { turn, looks, sheet }, which = process.argv[2] || 'all';
  for (const k of which === 'all' ? Object.keys(all) : [which]) { await all[k](); console.log(OUT + k + '.png'); }
})();
