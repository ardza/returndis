// Renders src/hero.js outside the game so the robots can be judged at a large size.
//   NODE_PATH=$(npm root -g) node tools/hero-preview.js [turn|cast|animation|all] [output folder]
// turn = 8 facings, cast = all characters, front, back and running, animation = strips of frames of every action.
const path = require('path'), fs = require('fs'), { chromium } = require('playwright');
const OUT = path.join(path.resolve(process.argv[3] || path.join(require('os').tmpdir(), 'hero-preview')), '/');
fs.mkdirSync(OUT, { recursive: true });
// opens a bare page with hero.js and helper `fig(ctx, player, X, Y, scale, frames, mutate)` that simulates then paints only the last frame
const open = async (w, h, dpr = 1) => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: dpr });
  p.on('pageerror', e => console.log('PAGEERR', e.stack)); p.on('console', m => { if (m.type() !== 'debug') console.log(m.type(), m.text()); });
  await p.setContent(`<body style="margin:0;background:#1a202c"><canvas id=c width=${w * dpr} height=${h * dpr} style="width:${w}px"></canvas><script>window.G={}</script></body>`);
  await p.addScriptTag({ path: path.join(__dirname, '../src/hero.js') });
  await p.evaluate(() => {
    window.c = document.getElementById('c').getContext('2d'); c.scale(devicePixelRatio, devicePixelRatio); const nul = document.createElement('canvas').getContext('2d'); nul.canvas.width = nul.canvas.height = 4;
    window.mk = (o = {}) => { const look = o.look || {}; return Object.assign({ id: 0, x: 0, y: 0, vx: 0, vy: 0, aim: 0, sinceFire: 9, meleeCd: 0, dashT: 0, hurtT: 0, shield: 0, z: 0, landT: 0, trail: [], look, color: G.art.LOOKS.color[look.color || 0].ui }, o); };
    window.P2 = { head: 1, body: 1, color: 1 };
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
async function cast() { const { b, p } = await open(2000, 1980);
  await p.evaluate(() => { const A = G.art; A.CHARACTERS.forEach((ch, i) => { const x = 60 + i % 6 * 330, y = 330 + Math.floor(i / 6) * 480, look = { head: i, body: i, color: ch.color };
    fig(mk({ aim: 0.95, look }), x + 20, y, 5.2, 60); fig(mk({ aim: -2.3, look }), x + 130, y, 5.2, 60); fig(mk({ aim: 0.1, vx: 270, look }), x + 70, y + 125, 3.2, 74); c.fillStyle = '#cfe'; c.font = '20px sans-serif'; c.fillText(i + ' ' + ch.name, x + 130, y + 145); }); });
  await p.screenshot({ path: OUT + 'cast.png' }); await b.close(); }
// One strip per action: [title, note, character, ms between frames, height, floor line, setup(q, u) with u = seconds since the action starts]
async function animation() {
  const { b, p } = await open(1900, 10, 2), H = await p.evaluate(() => {
    const vault = (style, dx = 1, dy = 0, side = 1) => (q, u) => { const D = 0.42, K = u / D; q.vault = null; q.z = 0; q.landT = 0; q.vx = 270 * dx; q.vy = 270 * dy; if (K >= 0 && K < 1) { q.vault = q.vv || (q.vv = { dx, dy, style, side }); q.vault.k = K; const a = Math.sin(Math.PI * K); q.z = style === 'hurdle' ? a * 46 : Math.min(1, a * 1.7) * (style === 'roll' ? 28 : 23); } if (K >= 1) { q.landT = Math.max(0, 0.15 - (u - D)); q.vx *= 0.4; q.vy *= 0.4; } };
    const dash = (dx, dy) => (q, u) => { q.dashDx = dx; q.dashDy = dy; q.dashT = u > 0 && u <= 0.18 ? 0.181 - u : 0; q.vx = q.dashT ? 860 * dx : 0; q.vy = q.dashT ? 860 * dy : 0; };
    const melee = (q, u) => { q.meleeCd = u >= 0 && u < 0.65 ? 0.65 - u : 0; };
    const S = [
      ['RUN', 'one full step cycle', 0, 33, 150, 108, (q) => { q.vx = 270; }, 0.2], ['STOP', 'leans past upright, then settles', 1, 40, 150, 108, (q, u) => { q.vx = u < 0 ? 270 : 270 * Math.max(0, 1 - u / 0.1); }, 0.2], ['TURN', 'head first, then chest, hips and feet', 3, 33, 150, 108, (q, u) => { q.aim = u > 0 ? 2.5 : 0.3; }, 0.3],
      ['DASH', 'coil, stretch, brake, stand up', 0, 33, 150, 108, dash(1, 0), 0.2], ['DASH: SEER', 'back fins fold open', 5, 33, 150, 108, dash(-0.88, 0.47), 2], ['DASH: STEEL BOY', 'flies flat on his jets', 18, 33, 150, 108, dash(1, 0), 0.15],
      ['MELEE', 'cock back, strike, follow through', 1, 22, 224, 124, melee, 0.3], ['MELEE: TINKER', 'heavy blade, swinging up the screen', 2, 22, 224, 176, melee, -1.6],
      ['VAULT: SLIDE', 'on one hip, legs swing round', 0, 47, 176, 128, vault('slide'), 0.25], ['VAULT: SLIDE', 'down the screen', 1, 47, 176, 110, vault('slide', 0, 1), 0.4], ['VAULT: ROLL', 'coat tucks in', 10, 47, 190, 134, vault('roll'), 0.25], ['VAULT: HURDLE', 'one leg leads, cape lifts', 12, 47, 244, 194, vault('hurdle'), 0.25],
      ['HURT, THEN DOWN', 'flinch, power cut, slump', 11, 90, 164, 108, (q, u) => { q.downed = u > 0.3; q.hurtT = u > 0 ? Math.max(0, 0.85 - u) : 0; }, 0.8], ['REVIVED', 'reboot flicker, back on his feet', 0, 60, 164, 108, (q, u) => { q.downed = u < 0; }, 0.8], ['OVERHEAT', 'hot barrel and steam, seen all round', 6, 60, 150, 108, (q, u, i) => { q.oh = true; q.aim = 0.3 + i * 0.63; }, 0.3],
    ];
    const N = 11, X0 = 232, DX = 150, SC = 2; let y = 64; const H = y + S.reduce((a, r) => a + r[4] + 8, 0) + 12, cv = c.canvas; cv.height = H * devicePixelRatio; c.scale(devicePixelRatio, devicePixelRatio);
    const g = c.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#1b2333'); g.addColorStop(1, '#10141f'); c.fillStyle = g; c.fillRect(0, 0, 1900, H);
    const txt = (s, x, y, z, col, w = 700) => { c.font = `${w} ${z}px "DejaVu Sans", sans-serif`; c.fillStyle = col; c.fillText(s, x, y); };
    txt('ANIMATION STRIPS', 20, 42, 28, '#e6eef8'); txt('drawn by the game code at twice game size (melee at about game size); read left to right, time is under each frame', 350, 41, 16, '#9fb0c8', 400);
    for (const [name, note, ch, ms, h, base, f, aim] of S) {
      c.fillStyle = 'rgba(255,255,255,0.04)'; c.fillRect(12, y, 1876, h); txt(name, 24, y + 28, 15, '#7ff7ff'); const wd = note.split(' '); let line = '', ly = y + 50; c.font = '400 13px "DejaVu Sans", sans-serif'; for (const w of [...wd, null]) { if (w === null || c.measureText(line + w).width > 180) { txt(line, 24, ly, 13, '#9fb0c8', 400); ly += 18; line = ''; } if (w !== null) line += w + ' '; } txt(G.art.CHARACTERS[ch].name, 24, y + h - 14, 13, '#6f80a0', 400);
      for (let i = 0; i < N; i++) {
        const X = X0 + 75 + i * DX, n = 60 + (name === 'RUN' ? i * 2 : 0), off = name === 'RUN' ? 0 : (i - 1) * ms / 1000, q = mk({ aim, look: { head: ch, body: ch, color: G.art.CHARACTERS[ch].color } }), melee = name.startsWith('MELEE');
        c.save(); c.beginPath(); c.rect(X - (melee ? 74 : 75), y, melee ? 148 : 150, h); c.clip();
        if (name.startsWith('VAULT')) { c.fillStyle = '#24483f'; c.fillRect(X - 60, y + base - 34, 120, 26); c.fillStyle = '#17302b'; c.fillRect(X - 60, y + base - 8, 120, h - base + 2); }
        fig(q, X - (melee ? 26 * Math.cos(aim) : 0), y + base, melee ? 0.92 : SC, n, (q, t, k) => f(q, name === 'RUN' ? 1 : off + 0.0001 - (n - k) / 60, i)); c.restore();
        txt(name === 'RUN' ? i * 33 + ' ms' : off < 0 ? 'before' : Math.round(off * 1000) + ' ms', X - 70, y + h - 6, 10, '#5d6d8c', 400);
      }
      y += h + 8;
    }
    return H;
  });
  await p.setViewportSize({ width: 1900, height: Math.ceil(H) }); await p.screenshot({ path: OUT + 'animation.png' }); await b.close(); }
(async () => {
  const all = { turn, cast, animation }, which = process.argv[2] || 'all';
  for (const k of which === 'all' ? Object.keys(all) : [which]) { await all[k](); console.log(OUT + k + '.png'); }
})();
