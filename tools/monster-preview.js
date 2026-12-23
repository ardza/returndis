// Monster preview: loads the real game in headless Chromium, stages creatures and
// bosses through G._dbg / G.spawnEnemy, and renders contact sheets.
//
// Usage (from repo root):
//   node tools/monster-preview.js [outDir] [sheet ...]
// Sheets (default: all):
//   windups   wind-up strip per floor 1 monster: idle + 4 wind-up frames, large and at game size
//   floor1    monsters_floor1.png  Verdant Wreck creatures + THE THORNMOTHER
//   floor2    monsters_floor2.png  Glass Expanse creatures + GLASS LEVIATHAN
//   floor3    monsters_floor3.png  Undertow creatures + THE RECURRENT
//   ingame    ingame_floor{1,2,3}.png live combat screenshots
// ("floor1" is floor index 0 in code; the game UI counts floors from 1.)
// Prints draw timings and any page errors.
// Needs: npm i -D playwright && npx playwright install chromium
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const SHEETS = ['windups', 'floor1', 'floor2', 'floor3', 'ingame'];
const outArg = args.find((a) => !SHEETS.includes(a));
const out = path.resolve(outArg || path.join(root, 'tools', 'preview-out'));
const want = args.filter((a) => SHEETS.includes(a));
const todo = want.length ? want : SHEETS;
fs.mkdirSync(out, { recursive: true });

const FLOORS = {
  floor1: { fi: 0, types: ['sporeling', 'thornspire', 'bloomer', 'lunger'], boss: 0, title: 'The Verdant Wreck' },
  floor2: { fi: 1, types: ['prism', 'shardcaster', 'cinderwisp'], boss: 1, title: 'The Glass Expanse' },
  floor3: { fi: 2, types: ['lurewisp', 'gyre', 'riptide'], boss: 2, title: 'The Undertow' },
};

// ---------------------------------------------------------------- page-side library
function pageLib() {
  const MP = (window.__MP = {});
  const TAU = Math.PI * 2;
  const pl = () => G._dbg.players[0];
  MP.clean = () => { G.enemies.length = 0; G.ebul.length = 0; };
  // Simulate a creature in isolation (no core integration besides velocity).
  MP.step = (e, n, isBoss) => {
    for (let i = 0; i < n; i++) {
      e.t = (e.t || 0) + 1 / 60;
      if (isBoss) e.def.update(e, 1 / 60, 1);
      else e.def.update(e, 1 / 60, 1);
      e.x += e.vx / 60; e.y += e.vy / 60; e.vx *= 0.5; e.vy *= 0.5;
      e.hitWall = false;
      G.ebul.length = 0;
    }
  };
  MP.make = (type, ang, dist) => {
    const e = G.spawnEnemy(type, 800, 600, { elite: false });
    G.enemies.splice(G.enemies.indexOf(e), 1);
    e.spawnT = 0; e.t = 0;
    const p = pl();
    p.x = e.x + Math.cos(ang) * (dist || 200); p.y = e.y + Math.sin(ang) * (dist || 200);
    return e;
  };
  MP.makeBoss = (bi, hpFrac, ang, dist) => {
    const def = G.BOSSES[bi];
    const b = { type: 'boss', def, isBoss: true, x: 800, y: 600, vx: 0, vy: 0, r: def.r, hp: def.hp * hpFrac, maxHp: def.hp, spawnT: 0, flash: 0, t: 0, tm: {}, st: 0, state: '', ang: 0, seed: 1, color: def.color };
    def.init(b);
    const p = pl();
    p.x = b.x + Math.cos(ang) * (dist || 300); p.y = b.y + Math.sin(ang) * (dist || 300);
    return b;
  };
  // Hold a creature in its idle state.
  MP.idle = (e) => {
    e.cd = 99; e.st = 99;
    if (e.state === 'burst') e.state = 'idle';
    if (e.type === 'gyre') e.on = false;
    MP.step(e, 90);
  };
  // Put a creature into its wind-up and run it to progress f (0..1). Returns wind-up length.
  MP.windup = (e, f) => {
    const t = e.type;
    const W = { sporeling: 0.6, thornspire: 0.8, bloomer: 0.65, prism: 0.6, cinderwisp: 0.45, lurewisp: 0.7, gyre: 0.7 }[t];
    if (W) {
      e.cd = W;
      if (t === 'thornspire') e.state = 'idle';
      if (t === 'gyre') e.on = false;
      MP.step(e, Math.max(1, Math.round(W * f * 0.97 * 60)));
      return W;
    }
    if (t === 'lunger' || t === 'riptide') {
      e.state = 'stalk'; e.st = 0.0001;
      MP.step(e, 1);
      MP.step(e, Math.max(0, Math.round(e.wind * f * 0.97 * 60) - 1));
      return e.wind;
    }
    if (t === 'shardcaster') {
      // second cast of the pair: blades reopen during 'cast' and snap on the throw
      e.state = 'cast'; e.st = 0.45; e.alpha = 1;
      MP.step(e, Math.max(1, Math.round(0.45 * f * 0.97 * 60)));
      return 0.45;
    }
    return 0;
  };
  // Draw a creature into a clipped cell, ground point at (gx, gy), scaled by sc.
  MP.cell = (g, e, x, y, w, h, gx, gy, sc) => {
    g.save();
    g.beginPath(); g.rect(x, y, w, h); g.clip();
    g.translate(gx, gy); g.scale(sc, sc); g.translate(-e.x, -e.y);
    e.def.draw(g, e);
    g.restore();
  };
  MP.label = (g, txt, x, y, col, size, weight) => {
    g.font = `${weight || 400} ${size || 13}px system-ui, sans-serif`;
    g.fillStyle = col || '#b9c8c0';
    g.fillText(txt, x, y);
  };
  // Room floor strip from the game's own room renderer.
  MP.floor = (fi, w, h) => {
    const c = document.createElement('canvas');
    const RW = Math.max(1600, w + 400), RH = Math.max(1200, h + 400);
    c.width = RW; c.height = RH;
    const g = c.getContext('2d');
    try {
      G.art.renderRoom(g, { theme: G.THEMES[fi], themeIndex: fi, seed: 12345 + fi, type: 'combat', doors: [], obstacles: [], w: RW, h: RH });
    } catch (err) {
      g.fillStyle = G.THEMES[fi].bg; g.fillRect(0, 0, RW, RH);
    }
    const o = document.createElement('canvas'); o.width = w; o.height = h;
    o.getContext('2d').drawImage(c, (RW - w) / 2, (RH - h) / 2, w, h, 0, 0, w, h);
    return o;
  };
  MP.bg = (g, W, H, fi) => {
    const th = G.THEMES[fi];
    g.fillStyle = th.bg; g.fillRect(0, 0, W, H);
    g.strokeStyle = G.hexA(th.accent, 0.05);
    for (let x = 0; x < W; x += 40) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke(); }
    for (let y = 0; y < H; y += 40) { g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); }
  };
  MP.timing = (types) => {
    const tc = document.createElement('canvas'); tc.width = 960; tc.height = 640; const tg = tc.getContext('2d');
    const es = types.map((t, i) => { const e = MP.make(t, 1.2, 200); e.x = 120 + i * 140; e.y = 320; MP.idle(e); return e; });
    for (const e of es) e.def.draw(tg, e);
    const t0 = performance.now();
    for (let n = 0; n < 40; n++) for (const e of es) { tg.save(); e.def.draw(tg, e); tg.restore(); }
    return (performance.now() - t0) / 40 / es.length;
  };
  MP.timingBoss = (bi) => {
    const tc = document.createElement('canvas'); tc.width = 960; tc.height = 640; const tg = tc.getContext('2d');
    const b = MP.makeBoss(bi, 1, 1.2, 300); b.x = 480; b.y = 420; MP.step(b, 60, true);
    b.def.draw(tg, b);
    const t0 = performance.now();
    for (let n = 0; n < 40; n++) { tg.save(); b.def.draw(tg, b); tg.restore(); }
    return (performance.now() - t0) / 40;
  };
}

// ---------------------------------------------------------------- sheets
function windupSheet(types, fi, title) {
  const MP = window.__MP;
  const W = 1500, rowH = 360, top = 70, H = top + types.length * rowH + 20;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  MP.bg(g, W, H, fi);
  MP.label(g, title, 24, 42, '#eefaf4', 26, 700);
  const FR = [0.25, 0.5, 0.75, 1];
  const cellW = 250, x0 = 230, sc = 2.3;
  const strip = MP.floor(fi, 5 * cellW, 110);
  types.forEach((t, i) => {
    const def = G.ENEMIES[t], y = top + i * rowH;
    MP.label(g, def.name.toUpperCase(), 24, y + 40, def.color, 20, 700);
    MP.label(g, 'idle, then wind-up', 24, y + 62);
    MP.label(g, '(large, 2.3x)', 24, y + 80);
    MP.label(g, 'game size (1x)', 24, y + 300);
    MP.label(g, 'on a room floor', 24, y + 318);
    g.drawImage(strip, x0, y + 245);
    for (let k = 0; k < 5; k++) {
      const ang = 0.9; // target down-right: faces the camera three-quarters
      const mk = () => { const e = MP.make(t, ang, 190); MP.idle(e); if (k > 0) MP.windup(e, FR[k - 1]); return e; };
      const e = mk();
      const tx = e.tx, ty = e.ty;
      // large: shorten dash lanes so they stay inside the cell
      if (tx != null) { e.tx = e.x + (tx - e.x) * 0.34; e.ty = e.y + (ty - e.y) * 0.34; }
      const cx = x0 + k * cellW;
      MP.cell(g, e, cx, y + 4, cellW - 8, 232, cx + cellW / 2 - 20, y + 190, sc);
      MP.label(g, k === 0 ? 'idle' : k === 4 ? 'wind-up 100% (fires)' : `wind-up ${FR[k - 1] * 100}%`, cx + 8, y + 236, '#d8e6df', 13, 600);
      if (tx != null) { e.tx = tx; e.ty = ty; }
      // game size, real lane length, clipped to the strip
      MP.cell(g, e, cx, y + 245, cellW, 110, cx + cellW / 2 - 40, y + 245 + 78, 1);
    }
    g.strokeStyle = 'rgba(255,255,255,0.08)';
    g.strokeRect(x0, y + 245, 5 * cellW, 110);
  });
  return cv.toDataURL('image/png');
}

function floorSheet(cfg) {
  const MP = window.__MP;
  const { types, boss, fi, title } = cfg;
  const S = 2, W = 1500;
  const rowH = 260, top = 80, bossTop = top + types.length * rowH + 10;
  const bossH = 560, H = bossTop + bossH + (boss === 2 ? 40 : 0);
  const cv = document.createElement('canvas'); cv.width = W * S; cv.height = H * S;
  const g = cv.getContext('2d'); g.scale(S, S);
  MP.bg(g, W, H, fi);
  MP.label(g, `NUTS & BOLTZ — ${title}: creatures (3/4 view, 2x)`, 24, 44, '#eefaf4', 26, 700);
  const POSES = [Math.PI / 2, 0, -Math.PI / 2, 0.6];
  types.forEach((t, i) => {
    const def = G.ENEMIES[t], y = top + i * rowH;
    MP.label(g, def.name.toUpperCase(), 24, y + 28, def.color, 20, 700);
    MP.label(g, 'facing you · side · away · attack wind-up', 24, y + 48);
    for (let k = 0; k < 4; k++) {
      const e = MP.make(t, POSES[k], 200);
      MP.idle(e);
      if (k === 3) MP.windup(e, 0.85);
      if (e.tx != null) { e.tx = e.x + (e.tx - e.x) * 0.16; e.ty = e.y + (e.ty - e.y) * 0.16; }
      const cx = 330 + k * 290;
      // fit the tallest pose in the cell
      const dc = document.createElement('canvas').getContext('2d'); e.def.draw(dc, e);
      const sc = Math.min(2.6, (rowH - 125) / ((e.artH || e.r * 2) + e.r * 0.4));
      MP.cell(g, e, cx - 140, y + 56, 280, rowH - 58, cx, y + rowH - 40, sc);
    }
  });
  const bdef = G.BOSSES[boss];
  MP.label(g, `${bdef.name} — ${bdef.title}`, 24, bossTop + 26, bdef.bc, 22, 700);
  const nPh = boss === 2 ? 3 : 2;
  const poses = boss === 2
    ? [[1, Math.PI / 2, 'phase 1 · idle', 0], [1, 0.4, 'phase 1 · attack wind-up', 1], [0.5, Math.PI / 2, 'phase 2 · the loop tightens', 0], [0.2, 0.6, 'phase 3 · it was always here', 1]]
    : [[1, Math.PI / 2, 'phase 1 · idle', 0], [1, 0.3, 'phase 1 · attack wind-up', 1], [0.4, Math.PI / 2, 'phase 2', 0], [0.4, 0.8, 'phase 2 · dash coil', 2]];
  const cw = W / poses.length;
  poses.forEach(([hp, ang, lab, mode], k) => {
    const b = MP.makeBoss(boss, 1, ang, 320);
    MP.step(b, 30, true);
    if (hp < 1) { b.hp = b.maxHp * hp; MP.step(b, 20, true); }
    b.pause = 99; b.cur = null; MP.step(b, 120, true); // settle, idle
    if (mode === 1) { b.pause = 0.6; MP.step(b, 30, true); }
    if (mode === 2) { b.an.auxT = 1; b.tele = null; for (let j = 0; j < 30; j++) { b.an.auxT = 1; MP.step(b, 1, true); b.pause = 99; } }
    b.tele = null;
    const cx = cw * k + cw / 2;
    MP.cell(g, b, cw * k + 4, bossTop + 40, cw - 8, bossH - 70, cx, bossTop + bossH - 70, 1.25);
    MP.label(g, lab, cw * k + 16, bossTop + bossH - 20);
  });
  void nPh;
  return cv.toDataURL('image/png');
}

(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1200, height: 800 }, deviceScaleFactor: 1 });
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.stack || String(e)));
  p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await p.goto('file://' + path.join(root, 'index.html'), { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(1200);
  await p.evaluate(`(${pageLib.toString()})()`);
  await p.evaluate(() => { G._dbg.newRun(); });
  const save = (name, url) => { fs.writeFileSync(path.join(out, name), Buffer.from(url.split(',')[1], 'base64')); console.log('wrote', path.join(out, name)); };
  const fn = (f) => `(${f.toString()})`;
  if (todo.includes('windups')) {
    const url = await p.evaluate(`${fn(windupSheet)}(${JSON.stringify(FLOORS.floor1.types)}, 0, 'NUTS & BOLTZ — wind-ups, The Verdant Wreck')`);
    save('windups.png', url);
  }
  for (const k of ['floor1', 'floor2', 'floor3']) {
    if (!todo.includes(k)) continue;
    const cfg = FLOORS[k];
    const ok = await p.evaluate((c) => c.types.every((t) => G.ENEMIES[t]) && !!G.BOSSES[c.boss], cfg);
    if (!ok) { console.log('skip', k, '(types missing)'); continue; }
    save(`monsters_${k}.png`, await p.evaluate(`${fn(floorSheet)}(${JSON.stringify(cfg)})`));
    const tm = await p.evaluate((c) => ({ e: window.__MP.timing(c.types), b: window.__MP.timingBoss(c.boss) }), cfg);
    console.log(`${k}: draw ms per creature ${tm.e.toFixed(3)}, boss ${tm.b.toFixed(3)}`);
  }
  if (todo.includes('ingame')) {
    for (const k of ['floor1', 'floor2', 'floor3']) {
      const cfg = FLOORS[k];
      await p.evaluate((c) => {
        const d = G._dbg; d.newRun();
        if (c.fi > 0) d.startFloor(c.fi);
        const r = [...d.run.map.rooms.values()].find((r) => r.type === 'combat'); d.enterRoom(r, 's');
        G.enemies.length = 0;
        d.players.forEach((q, i) => { q.x = G.W / 2 + i * 60; q.y = G.H / 2 + 60; q.hp = 1e4; q.maxHp = 100; });
        c.types.forEach((t, i) => { const a = -0.5 - i * 0.9; G.spawnEnemy(t, G.W / 2 + Math.cos(a) * 240, G.H / 2 + 60 + Math.sin(a) * 200, { elite: false }); });
      }, cfg);
      await p.waitForTimeout(4500);
      await p.evaluate(() => G._dbg.players.forEach((q) => { q.hp = 80; }));
      await p.screenshot({ path: path.join(out, `ingame_${k}.png`) });
      console.log('wrote', path.join(out, `ingame_${k}.png`));
    }
  }
  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'no page errors');
  await b.close();
})();
