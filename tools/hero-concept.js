const L = require('./lib.js'); const fs = require('fs');
(async () => { const { b, p } = await L.open(2400, 2260);
  const img = 'data:image/png;base64,' + fs.readFileSync('ingame.png').toString('base64');
  await p.evaluate(async (src) => {
    const W = 2400, H = 2260, g = c.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#1b2333'); g.addColorStop(1, '#10141f'); c.fillStyle = g; c.fillRect(0, 0, W, H);
    const txt = (s, x, y, sz, col = '#dfe9f5', al = 'left', w = 700) => { c.font = `${w} ${sz}px "Segoe UI", "DejaVu Sans", sans-serif`; c.textAlign = al; c.fillStyle = col; c.fillText(s, x, y); };
    const panel = (x, y, w, h) => { c.fillStyle = 'rgba(255,255,255,0.035)'; c.fillRect(x, y, w, h); c.strokeStyle = 'rgba(127,247,255,0.16)'; c.lineWidth = 2; c.strokeRect(x, y, w, h); };
    txt('LOOPBORN', 60, 82, 54); txt('Playable robots, first look (drawn live by the game)', 400, 80, 28, '#8fa3bf', 'left', 400);
    // heroes
    panel(50, 120, 1130, 860); txt('PLAYER 1', 90, 172, 26, '#7ff7ff'); txt('PLAYER 2', 650, 172, 26, '#9dff7a');
    fig(mk({ aim: 0.62 }), 320, 775, 14, 70); fig(mk({ id: 1, aim: 1.05, look: P2 }), 850, 785, 12.4, 88);
    // in game
    const im = new Image(); im.src = src; await im.decode(); panel(1210, 120, 1140, 860); c.drawImage(im, 700, 470, 1140 * .86, 760 * .86, 1210, 220, 1140, 760); txt('IN A REAL ROOM', 1250, 184, 26, '#8fa3bf');
    // run
    panel(50, 1010, 2300, 380); txt('RUN CYCLE', 90, 1058, 24, '#8fa3bf');
    for (let i = 0; i < 8; i++) { const cyc = 98 / 270 * 60; fig(mk({ vx: 270, aim: -0.12, look: i % 2 && 0 ? P2 : {} }), 215 + i * 284, 1285, 6, Math.round(66 + i * cyc / 8)); }
    // looks
    panel(50, 1420, 2300, 440); window.lab = () => txt('MIX AND MATCH: HEAD · CHASSIS · BACK · BLADE · PAINT · LIGHTS', 90, 1470, 24, '#8fa3bf');
    [['Courier', { helmet: 3, suit: 3, pack: 2, suitColor: 5, accent: 7 }], ['Drifter', { helmet: 5, suit: 4, pack: 2, suitColor: 7, accent: 4 }], ['Seer', { helmet: 4, suit: 1, pack: 3, suitColor: 7, accent: 3, blade: 2 }], ['Duelist', { helmet: 1, suit: 2, pack: 0, suitColor: 1, accent: 6, blade: 1 }], ['Tinker', { helmet: 2, suit: 0, pack: 4, suitColor: 4, accent: 5 }], ['Sprinter', { helmet: 0, suit: 1, pack: 1, suitColor: 2, accent: 1 }]]
      .forEach(([n, look], i) => { fig(mk({ aim: [0.7, 1.2, 1.9, 2.4, 0.9, 0.35][i], look }), 240 + i * 384, 1728, 6.2, 80); txt(n, 240 + i * 384, 1842, 24, G.art.LOOKS.accent[look.accent].hex, 'center'); });
    txt('MIX AND', 74, 1470, 22, '#8fa3bf'); txt('MATCH', 74, 1498, 22, '#8fa3bf');
    // heads
    panel(50, 1890, 2300, 330); txt('HEADS', 90, 1938, 24, '#8fa3bf');
    G.art.LOOKS.helmet.forEach((n, i) => { const x = 240 + i * 384; c.save(); c.beginPath(); c.rect(x - 190, 1895, 380, 265); c.clip(); fig(mk({ aim: i % 2 ? 1.9 : 1.15, look: { helmet: i, pack: 2 } }), x, 2352, 9.8, 60); c.restore(); txt(n, x, 2200, 24, '#dfe9f5', 'center'); });
  }, img);
  await p.screenshot({ path: 'concept.png' }); await b.close(); })();
