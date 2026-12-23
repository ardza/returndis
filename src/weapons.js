// NUTS & BOLTZ — weapons. Fills G.WEAPONS (mutated in place: core holds the reference).
//
// Every gun is a sidegrade: roughly 85–125 single-target DPS at Mk I.
// Firing stats `w` = { rate, dmg, speed, spread, count, size, life, pierce, explode, heat, home, bounce }
// are rebuilt by core from the def (dmg scaled by grade) and then mutated by traits. Guns may also read
// extra trait-only fields on `w` (spinUp, chargeMul, splitNock, fanEvery, chains, chainKeep, burst,
// beatBonus, shells, rampMul, prism, kb, load, stack, reel, frz, crack) — all optional, all default to "off".
//
// Non-obvious field meanings:
//   stormcoil.speed = arc range (px);  lumen.speed = beam length (px), lumen.dmg = DPS, lumen.rate = ticks/s,
//   lumen.size = beam width, lumen.heat = heat per second;  longbow.dmg = full-charge damage,
//   longbow.rate = draws per second (scales charge time);  pulsar.rate = bursts per second.
//   riveter.dmg = one rivet going off (it hits for 45% going in);  haulline.speed = cable reach, haulline.rate = swings per second;
//   coldsnap.dmg = DPS, coldsnap.speed = breath range, coldsnap.spread = half the cone's angle, coldsnap.heat = heat per second.
//   Cold Snap also owns G.enemyDt(e, dt), which core uses for a monster's own time (slowed, frozen).
//
// Also exposes G.wfx = { ray, clearLine, alongPath, zap, col } for items.js alt-fires.
// Each gun has its own colour and shot shape (LOOK below); see 'shot looks'.
(() => {
  'use strict';
  const G = window.G;
  const TAU = Math.PI * 2;
  const rand = (a, b) => a + Math.random() * (b - a);
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const sfx = (n, a) => { if (G.sfx) G.sfx(n, a); };   // a = the player (or { p, ... }): P2 sits a little lower and to one side
  const now = () => (G.S ? G.S.t : performance.now() / 1000);
  const angDiff = (a, b) => { let d = (b - a) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; };
  const st = (p) => p.wst || (p.wst = {});

  // ---------------------------------------------------------------- shared helpers
  // Barrel tip. Never past a wall or box the player is pressed against: stops at the last clear point.
  const muzzle = (p, fwd = 16, side = 0) => {
    const tx = p.x + Math.cos(p.aim) * fwd - Math.sin(p.aim) * side, ty = p.y + Math.sin(p.aim) * fwd + Math.cos(p.aim) * side;
    if (!G.inObstacle) return { x: tx, y: ty };
    const n = Math.ceil(Math.hypot(tx - p.x, ty - p.y) / 4);
    let x = p.x, y = p.y;
    for (let i = 1; i <= n; i++) { const nx = p.x + (tx - p.x) * i / n, ny = p.y + (ty - p.y) * i / n; if (G.inObstacle(nx, ny, 0)) break; x = nx; y = ny; }
    return { x, y };
  };
  // Barrel of each gun in game pixels: fwd = tip distance ahead of the robot, side = sideways offset, w = opening width,
  // len = visible gun length. hero.js may export G.art.GUN_MUZZLE; this table is the fallback. Shots are drawn to fit it.
  const MUZ_FB = {
    carbine: { fwd: 16, side: 0, w: 8, len: 26 }, breacher: { fwd: 18, side: 0, w: 13, len: 22 }, torrent: { fwd: 24, side: 0, w: 8, len: 30 },
    longbow: { fwd: 18, side: 0, w: 9, len: 26 }, twinfang: { fwd: 16, side: 5, w: 7, len: 22 }, stormcoil: { fwd: 18, side: 0, w: 8, len: 26 },
    pulsar: { fwd: 25, side: 0, w: 8, len: 32 }, hailstorm: { fwd: 18, side: 0, w: 9, len: 24 }, lumen: { fwd: 26, side: 0, w: 8, len: 32 },
    riveter: { fwd: 17, side: 0, w: 10, len: 22 }, haulline: { fwd: 18, side: 0, w: 9, len: 24 }, coldsnap: { fwd: 20, side: 0, w: 14, len: 24 },
  };
  const fin = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);
  function gm(id) {
    const f = MUZ_FB[id] || MUZ_FB.carbine, a = G.art && G.art.GUN_MUZZLE && G.art.GUN_MUZZLE[id];
    if (!a) return f;
    return { fwd: fin(a.fwd, f.fwd), side: fin(a.side, f.side), w: Math.max(2, fin(a.w, f.w)), len: Math.max(8, fin(a.len, f.len)) };
  }
  // Tip of this gun's barrel (sd flips the side offset, for the second pistol), wall-safe like muzzle().
  // The tip from hero.js's muzzleAt(id, aim, left) when it is there (exact for the aim), else the table. Both are on the ground plane;
  // the drawn tip is HAND px higher, the lift core gives a new shot, so flashes and glows are drawn at up(m).
  const gunMuzzle = (p, id, sd = 1, extraFwd = 0, extraSide = 0) => {
    let t = null;
    if (G.art && G.art.muzzleAt) { try { t = G.art.muzzleAt(id, p.aim, sd < 0); } catch (e) { t = null; } }
    if (!t || !isFinite(t.fwd) || !isFinite(t.side)) { const M = gm(id); t = { fwd: M.fwd, side: M.side * sd }; }
    return muzzle(p, t.fwd + extraFwd, t.side + extraSide);
  };
  const HAND = 10, up = (m) => ({ x: m.x, y: m.y - HAND });
  // Scale a look's drawing about (x, y).
  const fit = (ctx, x, y, k) => { ctx.translate(x, y); ctx.scale(k, k); ctx.translate(-x, -y); };
  const flash = (m, c, n = 3) => G.particles(m.x, m.y - HAND, n, c, 80, 0.06, 3);   // short, crisp, at the drawn tip
  // Pulse Carbine muzzle: a short four-point star (teal with a white heart), slightly rotated each shot.
  function muzzleStar(m0, a, c, M) {
    const r0 = a + rand(-0.3, 0.3), m = { x: m0.x + Math.cos(a) * 1, y: m0.y + Math.sin(a) * 1 - HAND };   // at the barrel (shots start lifted 10 px)
    G.fx.push({ t: 0, dur: 0.045, draw(ctx, k) {
      ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = 1 - k; ctx.lineCap = 'round';
      const R = M.len * 0.25 * (1 - 0.3 * k), wd = Math.max(1.6, M.w * 0.4);              // longest ray about a third of the gun
      for (let i = 0; i < 4; i++) {
        const q = r0 + i * Math.PI / 2, L = i === 0 ? R * 1.5 : R * 0.6;
        seg(ctx, m.x, m.y, m.x + Math.cos(q) * L, m.y + Math.sin(q) * L, wd, G.hexA(c, 0.85));
        seg(ctx, m.x, m.y, m.x + Math.cos(q) * L * 0.6, m.y + Math.sin(q) * L * 0.6, wd * 0.4, '#ffffff');
      }
    } });
  }
  // Pulse Carbine impact: a burst of short rays that flies out and fades.
  function impactFx(x, y, c) {
    const r0 = Math.random() * TAU;
    G.fx.push({ t: 0, dur: 0.12, draw(ctx, k) {
      ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = 1 - k; ctx.lineCap = 'round';
      for (let i = 0; i < 4; i++) {
        const q = r0 + i * TAU / 4, a = 2 + 7 * k, b2 = 5 + 9 * k;
        seg(ctx, x + Math.cos(q) * a, y + Math.sin(q) * a, x + Math.cos(q) * b2, y + Math.sin(q) * b2, 1.8, c);
      }
    } });
    G.particles(x, y, 2, '#2a2622', 110, 0.25, 2);
  }
  // Expanding shockwave ring.
  function ringFx(x, y, c, R, dur) {
    G.fx.push({ t: 0, dur, draw(ctx, k) {
      ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = 1 - k;
      ctx.strokeStyle = c; ctx.lineWidth = 2.5 * (1 - k) + 1; ctx.beginPath(); ctx.arc(x, y, 6 + R * k, 0, TAU); ctx.stroke();
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 0.8; ctx.beginPath(); ctx.arc(x, y, 4 + R * 0.85 * k, 0, TAU); ctx.stroke();
    } });
  }
  // Arc Longbow impact on a full draw: rays, and on a perfect release a ring and many more.
  function boltHitFx(x, y, c, perfect) {
    const n = perfect ? 10 : 6, R = perfect ? 24 : 14, r0 = Math.random() * TAU;
    G.fx.push({ t: 0, dur: perfect ? 0.2 : 0.14, draw(ctx, k) {
      ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = 1 - k; ctx.lineCap = 'round';
      for (let i = 0; i < n; i++) { const q = r0 + i * TAU / n, a = 5 + R * 0.5 * k, b2 = 10 + R * k; seg(ctx, x + Math.cos(q) * a, y + Math.sin(q) * a, x + Math.cos(q) * b2, y + Math.sin(q) * b2, perfect ? 3 : 2.2, i % 2 ? '#ffffff' : c); }
    } });
    if (perfect) { ringFx(x, y, c, 16, 0.2); G.shake(3); }
    G.particles(x, y, perfect ? 5 : 3, c, 200, 0.18, 2); G.particles(x, y, 2, '#2a2622', 120, 0.3, 2);
  }
  // Twin Vipers bite: two fangs snap in, venom drops splash.
  function biteFx(x, y, c, a) {
    const ux = Math.cos(a), uy = Math.sin(a), nx = -uy, ny = ux;
    G.fx.push({ t: 0, dur: 0.12, draw(ctx, k) {
      ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = 1 - k; ctx.lineCap = 'round';
      for (const sd of [1, -1]) {
        const bx = x + nx * 5 * sd, by = y + ny * 5 * sd, L = 10 * (1 - 0.4 * k);
        seg(ctx, bx - ux * L, by - uy * L, bx + ux * 2 - nx * 2 * sd, by + uy * 2 - ny * 2 * sd, 3, c);
        seg(ctx, bx - ux * L * 0.5, by - uy * L * 0.5, bx + ux * 2 - nx * 2 * sd, by + uy * 2 - ny * 2 * sd, 1.3, '#ffffff');
      }
    } });
    G.particles(x, y, 3, c, 140, 0.22, 2);
  }
  // Hail Revolver blast: glowing nut fragments fly out and tumble.
  function nutBits(x, y, c) {
    const bits = []; for (let i = 0; i < 7; i++) { const a = Math.random() * TAU, v = 140 + Math.random() * 160; bits.push([Math.cos(a) * v, Math.sin(a) * v, Math.random() * TAU]); }
    G.fx.push({ t: 0, dur: 0.4, draw(ctx, k) {
      const tt = 0.4 * k * (1 - 0.4 * k); ctx.globalAlpha = 1 - k * k;
      for (const [vx, vy, r] of bits) {
        const px = x + vx * tt, py = y + vy * tt, q = r + k * 12;
        ctx.save(); ctx.translate(px, py); ctx.rotate(q);
        ctx.fillStyle = k < 0.5 ? '#ffd2a0' : c; ctx.fillRect(-3.5, -2.5, 7, 5);
        ctx.fillStyle = '#3b4048'; ctx.fillRect(-2, -1.2, 4, 2.4);
        ctx.restore();
      }
    } });
  }
  // Breacher's muzzle blast: a brief cone of the gun colour.
  function blastFx(m, a, spread, c) {
    G.fx.push({ t: 0, dur: 0.08, draw(ctx, k) {
      ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = 0.5 * (1 - k); ctx.fillStyle = c;
      ctx.beginPath(); ctx.moveTo(m.x, m.y); ctx.arc(m.x, m.y, 36 + 22 * k, a - spread * 0.55, a + spread * 0.55); ctx.closePath(); ctx.fill();
    } });
  }
  const shotOpts = (p, w, extra) => Object.assign({
    size: w.size, life: w.life, pierce: (w.pierce || 0) + (p.stats.pierce || 0),
    explode: w.explode || 0, home: w.home || 0, bounce: w.bounce || 0,
  }, extra);
  // ---------------------------------------------------------------- shot looks
  // Every gun has its own colour AND its own shot shape, so guns read apart even without colour.
  // The gun colour is kept at all times. Overclock / full Flow / crits show as a hotter white core,
  // a longer trail and (overclock) a small crackle — never as a colour swap.
  // Player shots are drawn as lines and angular shapes, never round glow balls: round glowing balls
  // mean enemy bullets (core draws those on top).
  const heatLv = (p) => (p.overclockT > 0 ? 2 : p.flow >= 5 ? 1 : 0);
  const col = (p, c) => c || p.bulletColor;                               // gun colour (kept for G.wfx users)
  const tints = new Map();
  function tint(hex, k) {                                                   // mix toward white, cached
    const key = hex + k; let v = tints.get(key); if (v) return v;
    const n = parseInt(hex.slice(1, 7), 16), m = (x) => Math.round(x + (255 - x) * k);
    v = `rgb(${m(n >> 16 & 255)},${m(n >> 8 & 255)},${m(n & 255)})`; tints.set(key, v); return v;
  }
  const lift = (b) => (b.item ? 0 : 10 * Math.max(0, 1 - b.t / 0.3));     // leaves the gun at hand height
  const gcol = (b) => b.gc || b.color;
  const hotOf = (b) => Math.max(b.hl || 0, b.crit ? 1 : 0);
  const coreOf = (b) => (hotOf(b) ? '#ffffff' : tint(gcol(b), 0.45));
  function dirOf(b) {
    const sp = Math.hypot(b.vx, b.vy);
    if (sp > 1) { b._ux = b.vx / sp; b._uy = b.vy / sp; }
    return [b._ux === undefined ? 1 : b._ux, b._uy || 0, sp];
  }
  function seg(ctx, x1, y1, x2, y2, w, c) { ctx.strokeStyle = c; ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); }
  // A rivet: tip at (x, y) pointing along (ux, uy); `show` 0..1 is how much of the shank is out (stuck ones are half in).
  function rivetShape(ctx, x, y, ux, uy, c, hot, show) {
    const M = gm('riveter'), L = Math.max(7, M.w * 0.95) * show, th = Math.max(3, M.w * 0.42), hw = th * 1.05, nx = -uy, ny = ux;
    const hx = x - ux * L, hy = y - uy * L;
    seg(ctx, x, y, hx, hy, th + 1.6, '#2a1710');                            // dark edge
    seg(ctx, x, y, hx, hy, th, c);                                          // shank
    seg(ctx, x - ux * 0.6, y - uy * 0.6, hx, hy, th * 0.35, hot ? '#ffffff' : tint(c, 0.5));
    ctx.fillStyle = '#2a1710'; ctx.beginPath();                             // flat head, a little wider than the shank
    ctx.moveTo(hx + nx * (hw + 0.8), hy + ny * (hw + 0.8)); ctx.lineTo(hx - nx * (hw + 0.8), hy - ny * (hw + 0.8));
    ctx.lineTo(hx - nx * (hw + 0.8) - ux * 3.4, hy - ny * (hw + 0.8) - uy * 3.4); ctx.lineTo(hx + nx * (hw + 0.8) - ux * 3.4, hy + ny * (hw + 0.8) - uy * 3.4); ctx.fill();
    ctx.fillStyle = '#ece2cc'; ctx.beginPath();                             // bone-white cap
    ctx.moveTo(hx + nx * hw, hy + ny * hw); ctx.lineTo(hx - nx * hw, hy - ny * hw);
    ctx.lineTo(hx - nx * hw - ux * 2.4, hy - ny * hw - uy * 2.4); ctx.lineTo(hx + nx * hw - ux * 2.4, hy + ny * hw - uy * 2.4); ctx.fill();
  }
  function crackle(ctx, x, y, c, t) {                                       // overclock sparks, drawn not spawned
    ctx.fillStyle = c;
    for (let i = 0; i < 3; i++) { const a = t * 41 + i * 2.1, r = 4 + (t * 97 + i * 13) % 6; ctx.fillRect(x + Math.cos(a) * r - 1, y + Math.sin(a) * r - 1, 2, 2); }
  }
  const LOOK = {
    // Pulse Carbine: a heavy teal bolt: tapered glowing trail, dark crisp edge, solid body, hot core, bright tip.
    bolt(ctx, b) {
      const [ux, uy] = dirOf(b), c = gcol(b), h = hotOf(b), x = b.x, y = b.y - lift(b), nx = -uy, ny = ux;
      const M = gm('carbine'), L = Math.max(10, M.len * 0.62) * (1 + 0.2 * h), w = Math.max(3, M.w * 0.75), T = M.len * (0.6 + 0.2 * h);
      // thin faint trail tapering to nothing
      for (const [k, a] of [[0.9, 0.14], [0.45, 0.32]]) {
        const hw = w * 0.5 * k, tx = x - ux * (L + T), ty = y - uy * (L + T);
        ctx.fillStyle = G.hexA(c, a); ctx.beginPath();
        ctx.moveTo(x + nx * hw, y + ny * hw); ctx.lineTo(tx, ty); ctx.lineTo(x - nx * hw, y - ny * hw); ctx.closePath(); ctx.fill();
      }
      ctx.globalCompositeOperation = 'source-over';
      ctx.lineCap = 'round';
      seg(ctx, x, y, x - ux * L, y - uy * L, w + 1.6, '#05362c');           // crisp dark edge
      seg(ctx, x, y, x - ux * L, y - uy * L, w, c);                          // solid teal body
      seg(ctx, x - ux * 1.5, y - uy * 1.5, x - ux * L * 0.78, y - uy * L * 0.78, w * 0.45, h ? '#ffffff' : tint(c, 0.7));   // hot core
      ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(x, y, w * 0.32, 0, TAU); ctx.fill();   // white-hot tip
      if (b.hl === 2) crackle(ctx, x - ux * L, y - uy * L, c, b.t);
    },
    // Breacher: chunky angular slug with a short smear; smear shrinks as the pellet slows.
    slug(ctx, b) {
      const [ux, uy, sp] = dirOf(b), c = gcol(b), h = hotOf(b), x = b.x, y = b.y - lift(b), nx = -uy, ny = ux, s = b.size * 1.25;
      const tl = Math.min(16, sp * 0.018) * (1 + 0.4 * h);
      ctx.lineCap = 'butt';
      seg(ctx, x - ux * 3, y - uy * 3, x - ux * (3 + tl), y - uy * (3 + tl), s * 1.6, G.hexA(c, 0.22));
      ctx.globalCompositeOperation = 'source-over';    // solid body: true gun colour, not washed out by the floor
      ctx.fillStyle = c; ctx.beginPath();                                   // blunt five-sided slug
      ctx.moveTo(x + ux * s * 1.3, y + uy * s * 1.3);
      ctx.lineTo(x + ux * s * 0.2 + nx * s * 0.8, y + uy * s * 0.2 + ny * s * 0.8);
      ctx.lineTo(x - ux * s * 1.2 + nx * s * 0.7, y - uy * s * 1.2 + ny * s * 0.7);
      ctx.lineTo(x - ux * s * 1.2 - nx * s * 0.7, y - uy * s * 1.2 - ny * s * 0.7);
      ctx.lineTo(x + ux * s * 0.2 - nx * s * 0.8, y + uy * s * 0.2 - ny * s * 0.8);
      ctx.closePath(); ctx.fill();
      seg(ctx, x + ux * s * 0.6, y + uy * s * 0.6, x - ux * s * 0.6, y - uy * s * 0.6, s * 0.5, coreOf(b));
      if (b.hl === 2) crackle(ctx, x, y, c, b.t);
    },
    // Torrent: long hair-thin needle.
    needle(ctx, b) {
      const [ux, uy] = dirOf(b), c = gcol(b), h = hotOf(b), x = b.x, y = b.y - lift(b), L = Math.min(24, gm('torrent').len * 0.78) * (1 + 0.25 * h);
      ctx.lineCap = 'butt';
      seg(ctx, x, y, x - ux * L, y - uy * L, 3.4, G.hexA(c, 0.3));
      ctx.globalCompositeOperation = 'source-over';    // solid body: true gun colour, not washed out by the floor
      seg(ctx, x, y, x - ux * L * 0.85, y - uy * L * 0.85, 1.7, c);
      seg(ctx, x, y, x - ux * 8, y - uy * 8, 0.8, coreOf(b));
      if (b.hl === 2) crackle(ctx, x - ux * L, y - uy * L, c, b.t);
    },
    // Arc Longbow: heavy energy bolt (see arrowLook). Small and dim for a quick release, full size on a full draw.
    arrow(ctx, b) { arrowLook(ctx, b); },
    // Twin Vipers: a small energy snake that slithers toward the target (the two pistols wave in opposite phase).
    viper(ctx, b) {
      const [ux, uy, sp] = dirOf(b), c = gcol(b), h = hotOf(b), x = b.x, y = b.y - lift(b), nx = -uy, ny = ux;
      const M = gm('twinfang'), k0 = Math.max(0.3, M.w * 0.95 / 15.8);                     // head (with edge) about as wide as the barrel
      fit(ctx, x, y, k0);
      const L = Math.min(Math.max(12, M.len / k0 - 14), b.t * (sp || 1000) / k0 + 6), ph = b.t * 34 + (b.side < 0 ? Math.PI : 0), N = 7, pts = [];
      for (let i = 0; i <= N; i++) {                                         // body: a sine wave travelling down it
        const d = 3 + L * i / N, amp = 6 * Math.min(1, Math.max(0, d - 4) / 14), o = amp * Math.sin(ph - d * 0.19);
        pts.push(x - ux * d + nx * o, y - uy * d + ny * o);
      }
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      const body = (from, to, wid, cc) => { ctx.strokeStyle = cc; ctx.lineWidth = wid; ctx.beginPath(); ctx.moveTo(pts[from * 2], pts[from * 2 + 1]); for (let i = from + 1; i <= to; i++) ctx.lineTo(pts[i * 2], pts[i * 2 + 1]); ctx.stroke(); };
      body(0, N, 9, G.hexA(c, 0.16 + 0.1 * h));                            // venom glow
      ctx.globalCompositeOperation = 'source-over';
      const parts = [[0, 3, 6.6], [2, 5, 4.6], [4, N, 2.6]];                 // tapers in three steps
      for (const [a, z, wd] of parts) body(a, z, wd + 2.2, '#1f5a0a');       // dark edge
      for (const [a, z, wd] of parts) body(a, z, wd, c);
      body(0, 3, 1.5, h ? '#ffffff' : tint(c, 0.6));                         // bright spine
      // head: a rounded spade, wider than the neck, white-hot snout, flicking tongue, two bright eyes
      const at = (f, o) => [x + ux * f + nx * o, y + uy * f + ny * o];
      if (Math.sin(b.t * 50) > -0.2) { const q = at(13, 0), l = at(17, 2.4), r = at(17, -2.4); ctx.lineCap = 'round';
        seg(ctx, x + ux * 8, y + uy * 8, q[0], q[1], 1.4, '#ff4d7a'); seg(ctx, q[0], q[1], l[0], l[1], 1.2, '#ff4d7a'); seg(ctx, q[0], q[1], r[0], r[1], 1.2, '#ff4d7a'); }
      const spade = (g) => {
        const F = at(9 + g, 0), A1 = at(7 + g, 6 + g), W1 = at(0, 6.5 + g), N1 = at(-6 - g, 2.8 + g), A2 = at(7 + g, -6 - g), W2 = at(0, -6.5 - g), N2 = at(-6 - g, -2.8 - g);
        ctx.beginPath(); ctx.moveTo(F[0], F[1]); ctx.quadraticCurveTo(A1[0], A1[1], W1[0], W1[1]); ctx.lineTo(N1[0], N1[1]); ctx.lineTo(N2[0], N2[1]); ctx.lineTo(W2[0], W2[1]); ctx.quadraticCurveTo(A2[0], A2[1], F[0], F[1]); ctx.closePath(); ctx.fill();
      };
      ctx.fillStyle = '#1f5a0a'; spade(1.4); ctx.fillStyle = c; spade(0);
      const s1 = at(8.4, 0), s2 = at(4, 2.4), s3 = at(4, -2.4);
      ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.moveTo(s1[0], s1[1]); ctx.lineTo(s2[0], s2[1]); ctx.lineTo(s3[0], s3[1]); ctx.closePath(); ctx.fill();
      for (const sd of [1, -1]) {                                            // two bright eyes on dark sockets
        const ex = x + ux * 0.5 + nx * 3.8 * sd, ey = y + uy * 0.5 + ny * 3.8 * sd;
        ctx.fillStyle = '#123a05'; ctx.fillRect(ex - 2, ey - 2, 4, 4); ctx.fillStyle = '#fffbd0'; ctx.fillRect(ex - 1.2, ey - 1.2, 2.4, 2.4);
      }
      if (b.hl === 2) crackle(ctx, pts[8], pts[9], c, b.t);
    },
    // Pulsar: a spinning four-pointed throwing star with a comet tail; the three of a burst grow 1, 2, 3.
    star(ctx, b) {
      const [ux, uy] = dirOf(b), c = gcol(b), h = hotOf(b), x = b.x, y = b.y - lift(b), nx = -uy, ny = ux;
      const R = Math.max(3, gm('pulsar').w * 0.5 - 0.6) * (1 + 0.1 * (b.rk || 0)) * (b.beat ? 1.17 : 1), T = R * (2.4 + 0.6 * h);
      for (const [k, a] of [[1.3, 0.14], [0.7, 0.34]]) {                     // tapered comet tail
        ctx.fillStyle = G.hexA(c, a); ctx.beginPath();
        ctx.moveTo(x + nx * R * k, y + ny * R * k); ctx.lineTo(x - ux * T, y - uy * T); ctx.lineTo(x - nx * R * k, y - ny * R * k); ctx.closePath(); ctx.fill();
      }
      ctx.globalCompositeOperation = 'source-over';
      const sp = b.t * 14 + (b.rk || 0), star = (r, inner) => {
        ctx.beginPath();
        for (let i = 0; i < 8; i++) { const q = sp + i * Math.PI / 4, rr = i % 2 ? r * inner : r; ctx[i ? 'lineTo' : 'moveTo'](x + Math.cos(q) * rr, y + Math.sin(q) * rr); }
        ctx.closePath(); ctx.fill();
      };
      ctx.fillStyle = '#4a3000'; star(R + 1.2, 0.46);                         // dark edge
      ctx.fillStyle = c; star(R, 0.42);
      ctx.fillStyle = b.beat || h ? '#ffffff' : tint(c, 0.7); star(R * 0.45, 0.5);   // white-hot center
      ctx.fillStyle = '#5a3c00'; ctx.beginPath(); ctx.arc(x, y, R * 0.13, 0, TAU); ctx.fill();
      if (b.hl === 2) crackle(ctx, x, y, c, b.t);
    },
    // Hail Revolver: a red-hot hex nut that tumbles and hops; heats from red to white just before it blows.
    nut(ctx, b) {
      const c = gcol(b), M = gm('hailstorm'), R = Math.max(3, M.w * 0.5 - 1.2), z = nutHop(b) * M.w / 15, x = b.x, y = b.y - lift(b), gy = y;
      const heat = clamp(1 - (b.life - 0.05) / 0.3, 0, 1), blink = heat > 0.6 && Math.floor(b.life * 30) % 2 === 0;
      const edgeC = heat > 0 ? mix(c, '#fff4e0', heat) : c;
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.beginPath(); ctx.ellipse(x, gy + 3, R * 0.9, R * 0.4, 0, 0, TAU); ctx.fill();   // shadow
      const cy = gy - z, a0 = b.spin || 0, hex = (r) => { ctx.beginPath(); for (let i = 0; i < 6; i++) { const q = a0 + i * Math.PI / 3; ctx[i ? 'lineTo' : 'moveTo'](x + Math.cos(q) * r, cy + Math.sin(q) * r); } ctx.closePath(); };
      ctx.globalCompositeOperation = 'source-over';
      hex(R + 1.3); ctx.fillStyle = '#1a0c0a'; ctx.fill();                   // hard dark outline
      hex(R + 0.5); ctx.fillStyle = edgeC; ctx.fill();                       // red-hot rim
      hex(R - 1.3); ctx.fillStyle = blink ? '#ffd9c8' : '#4a515c'; ctx.fill();     // steel face
      ctx.fillStyle = 'rgba(255,255,255,0.18)'; ctx.beginPath();            // a lit facet so it reads as metal
      for (let i = 0; i < 3; i++) { const q = a0 + i * Math.PI / 3; ctx[i ? 'lineTo' : 'moveTo'](x + Math.cos(q) * (R - 1.3), cy + Math.sin(q) * (R - 1.3)); }
      ctx.lineTo(x, cy); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#ffe6c0';                                             // hot corners
      for (let i = 0; i < 6; i++) { const q = a0 + i * Math.PI / 3; ctx.fillRect(x + Math.cos(q) * (R + 0.3) - 0.9, cy + Math.sin(q) * (R + 0.3) - 0.9, 1.8, 1.8); }
      ctx.fillStyle = '#0c0d10'; ctx.beginPath(); ctx.arc(x, cy, R * 0.4, 0, TAU); ctx.fill();   // the hole
      ctx.strokeStyle = G.hexA(edgeC, 0.9); ctx.lineWidth = 0.9; ctx.stroke();
      if (b.hl === 2) crackle(ctx, x, cy, c, b.t);
    },
    // Rivet Driver: a short thick peg with a flat head, point first. A short dull trail, no glow.
    rivet(ctx, b) {
      const [ux, uy] = dirOf(b), x = b.x, y = b.y - lift(b);
      ctx.globalCompositeOperation = 'source-over'; ctx.lineCap = 'butt';
      seg(ctx, x - ux * 6, y - uy * 6, x - ux * 20, y - uy * 20, 1.4, G.hexA(gcol(b), 0.22));
      rivetShape(ctx, x, y, ux, uy, gcol(b), hotOf(b), 1);
    },
    // Stormcoil miss: a short jagged spark.
    spark(ctx, b) {
      const [ux, uy] = dirOf(b), c = gcol(b), x = b.x, y = b.y - lift(b), nx = -uy, ny = ux, j = Math.sin(b.t * 90) * 4;
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      for (const [w, cc] of [[3.4, G.hexA(c, 0.35)], [1.6, c]]) {
        if (w < 3) ctx.globalCompositeOperation = 'source-over';
        ctx.strokeStyle = cc; ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(x, y);
        ctx.lineTo(x - ux * 6 + nx * j, y - uy * 6 + ny * j); ctx.lineTo(x - ux * 12 - nx * j, y - uy * 12 - ny * j); ctx.lineTo(x - ux * 18, y - uy * 18); ctx.stroke();
      }
    },
  };
  // Arc Longbow bolt: faceted head with a white-hot edge, swept fins, thick crackling shaft, wide tapered trail.
  function arrowLook(ctx, b) {
    const [ux, uy, sp] = dirOf(b), c = gcol(b), h = hotOf(b), x = b.x, y = b.y - lift(b), nx = -uy, ny = ux;
    const M = gm('longbow'), ch = b.ch === undefined ? (b.full ? 1 : 0.6) : b.ch, hot = h >= 2;
    const s = Math.min(Math.max(M.w, 3) * 2.2 / 17.6, M.len * 0.7 / 38) * (0.65 + 0.35 * ch) * (hot ? 1.08 : 1);   // bolt under 0.7 of the bow, head a slim 6 px or so
    const go = b.nock ? 0 : Math.min(1, b.t * (sp || 1500) / 90);           // trail grows in as it leaves the bow
    const at = (f, o) => [x + ux * f + nx * o, y + uy * f + ny * o];
    const tri = (A, B, C, fill) => { ctx.fillStyle = fill; ctx.beginPath(); ctx.moveTo(A[0], A[1]); ctx.lineTo(B[0], B[1]); ctx.lineTo(C[0], C[1]); ctx.closePath(); ctx.fill(); };
    ctx.globalCompositeOperation = 'lighter';
    if (go > 0) {                                                            // narrow trail fading to a point
      const T = M.len * go * (0.5 + 0.5 * ch), back = 14 * s;
      for (const [k, a] of [[1.6, 0.1 + 0.06 * ch], [0.8, 0.26 + 0.14 * ch]]) tri(at(-back, 2.2 * s * k), at(-back, -2.2 * s * k), at(-back - T, 0), G.hexA(c, a));
    }
    if (ch < 0.5 && !b.nock) ctx.globalAlpha = 0.75 + 0.5 * ch;              // a quick release is dimmer
    ctx.globalCompositeOperation = 'source-over';
    const edge = '#4c0a3c', bright = hot ? '#ffffff' : tint(c, 0.75), dark = '#c2329c';
    for (const sd of [1, -1]) {                            // swept energy fins
      tri(at(-7 * s, 0), at(-18 * s, 0), at(-23 * s, 10 * s * sd), edge);
      tri(at(-8.5 * s, 0), at(-16.5 * s, 0), at(-21 * s, 8 * s * sd), sd > 0 ? c : dark);
    }
    ctx.lineCap = 'butt';                                                    // short thick shaft
    seg(ctx, x - ux * 2 * s, y - uy * 2 * s, x - ux * 18 * s, y - uy * 18 * s, 6.4 * s, edge);
    seg(ctx, x - ux * 2 * s, y - uy * 2 * s, x - ux * 17 * s, y - uy * 17 * s, 4.4 * s, c);
    seg(ctx, x - ux * 3 * s, y - uy * 3 * s, x - ux * 14 * s, y - uy * 14 * s, 1.6 * s, bright);
    const tip = at(15 * s, 0), l = at(-1 * s, 8 * s), r = at(-1 * s, -8 * s), k = at(-5 * s, 0);
    const g = 1.8;                                                           // dark rim behind the head
    tri([tip[0] + ux * g, tip[1] + uy * g], [l[0] + nx * g - ux * g, l[1] + ny * g - uy * g], [r[0] - nx * g - ux * g, r[1] - ny * g - uy * g], edge);
    tri(tip, l, k, c); tri(tip, r, k, dark);                                 // two facets
    ctx.strokeStyle = bright; ctx.lineWidth = (hot ? 2.2 : 1.4) * s; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.beginPath(); ctx.moveTo(l[0], l[1]); ctx.lineTo(tip[0], tip[1]); ctx.lineTo(r[0], r[1]); ctx.stroke();   // white-hot edge
    ctx.globalCompositeOperation = 'lighter';                                // small arcs crackle round the shaft
    const arcs = 1 + (ch > 0.6 ? 1 : 0) + (hot ? 1 : 0);
    ctx.strokeStyle = G.hexA(hot ? '#ffffff' : tint(c, 0.6), 0.85); ctx.lineWidth = 0.8; ctx.beginPath();
    for (let i = 0; i < arcs; i++) {
      const f0 = -3 * s - Math.random() * 11 * s, sd = Math.random() < 0.5 ? 1 : -1, A = at(f0, sd * 2 * s), B = at(f0 - 3 * s, sd * (4 + Math.random() * 2.5) * s), C = at(f0 - 6 * s, sd * 2.5 * s);
      ctx.moveTo(A[0], A[1]); ctx.lineTo(B[0], B[1]); ctx.lineTo(C[0], C[1]);
    }
    ctx.stroke(); ctx.globalAlpha = 1;
  }
  // Hail Revolver nut: small hops (height in px) that shrink as it slows.
  function nutHop(b) { const P = 0.24, k = (b.t % P) / P; return 9 * Math.max(0.25, 1 - b.t * 0.9) * 4 * k * (1 - k); }
  const mixC = {};
  function mix(a, b2, k) {
    k = Math.round(k * 8) / 8; const key = a + b2 + k; if (mixC[key]) return mixC[key];
    const p = (h, i) => parseInt(h.slice(1 + i * 2, 3 + i * 2), 16);
    return (mixC[key] = '#' + [0, 1, 2].map(i => Math.round(p(a, i) + (p(b2, i) - p(a, i)) * k).toString(16).padStart(2, '0')).join(''));
  }
  // Make a player shot in a gun's look. Adds hit sparks in the gun colour; emits fire hooks if asked.
  const LOOK_GUN = { rivet: 'riveter', bolt: 'carbine', slug: 'breacher', needle: 'torrent', arrow: 'longbow', viper: 'twinfang', spark: 'stormcoil', star: 'pulsar', nut: 'hailstorm' };
  function mk(p, x, y, a, sp, dmg, o, look, c, emit) {
    const prev = o.onHit;
    o.color = c; o.draw = LOOK[look];
    const gid = LOOK_GUN[look];
    o.onHit = (b, e) => { G.particles(b.x, b.y, 2, gcol(b), 130, 0.14, 2); G.particles(b.x, b.y, 1, '#2a2622', 90, 0.3, 2); if (prev) prev(b, e); };
    const b = G.pShot(p, x, y, a, sp, dmg, o);
    if (!b) return b;
    b.gc = c; b.hl = heatLv(p); b.gid = gid;
    if (emit && G.emit) G.emit(p, 'fire', b);
    return b;
  }

  // March a ray through the room; reflects off walls/obstacles `bounces` times. Returns points.
  function ray(x, y, a, len, bounces = 0) {
    const pts = [{ x, y }], step = 8;
    let dx = Math.cos(a), dy = Math.sin(a), left = len;
    while (left > 0) {
      const nx = x + dx * step, ny = y + dy * step;
      if (G.inObstacle(nx, ny, 0)) {
        if (bounces-- <= 0) break;
        const bx = G.inObstacle(nx, y, 0), by = G.inObstacle(x, ny, 0);
        if (bx || !by) dx = -dx;
        if (by || !bx) dy = -dy;
        pts.push({ x, y });
        continue;
      }
      x = nx; y = ny; left -= step;
    }
    pts.push({ x, y });
    return pts;
  }
  function clearLine(x1, y1, x2, y2) {
    const d = Math.hypot(x2 - x1, y2 - y1), n = Math.ceil(d / 12);
    for (let i = 1; i < n; i++) if (G.inObstacle(x1 + (x2 - x1) * i / n, y1 + (y2 - y1) * i / n, 0)) return false;
    return true;
  }
  // Enemies touching a polyline (within `width` + radius), sorted by distance along it.
  function alongPath(pts, width) {
    const out = [];
    for (const e of G.enemies) {
      if (e.dead || e.spawnT > 0) continue;
      let acc = 0, best = Infinity, bestAt = 0;
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i], sx = b.x - a.x, sy = b.y - a.y, L2 = sx * sx + sy * sy || 1;
        const t = clamp(((e.x - a.x) * sx + (e.y - a.y) * sy) / L2, 0, 1);
        const d = Math.hypot(e.x - (a.x + sx * t), e.y - (a.y + sy * t));
        if (d < best) { best = d; bestAt = acc + Math.sqrt(L2) * t; }
        acc += Math.sqrt(L2);
      }
      if (best < width + e.r) out.push({ e, at: bestAt });
    }
    return out.sort((a, b) => a.at - b.at);
  }
  // Jagged lightning flash between two points. o.branches adds short forks; o.core sets the core colour.
  function jag(x1, y1, x2, y2, amp) {
    const n = Math.max(3, Math.round(Math.hypot(x2 - x1, y2 - y1) / 22)), pts = [];
    const nx = -(y2 - y1), ny = x2 - x1, nl = Math.hypot(nx, ny) || 1;
    for (let i = 0; i <= n; i++) {
      const t = i / n, j = i === 0 || i === n ? 0 : rand(-amp, amp);
      pts.push({ x: x1 + (x2 - x1) * t + nx / nl * j, y: y1 + (y2 - y1) * t + ny / nl * j });
    }
    return pts;
  }
  function zap(x1, y1, x2, y2, c = '#9fd8ff', wid = 2.5, dur = 0.14, o = {}) {
    const pts = jag(x1, y1, x2, y2, 11), forks = [], base = Math.atan2(y2 - y1, x2 - x1);
    for (let k = 0; k < (o.branches || 0) && pts.length > 2; k++) {
      const q = pts[1 + Math.floor(Math.random() * (pts.length - 2))], a = base + (Math.random() < 0.5 ? -1 : 1) * rand(0.5, 1.1), L = rand(18, 40);
      forks.push(jag(q.x, q.y, q.x + Math.cos(a) * L, q.y + Math.sin(a) * L, 6));
    }
    const core = o.core || '#ffffff';
    G.fx.push({ t: 0, dur, draw(ctx, k) {
      ctx.globalCompositeOperation = 'lighter'; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      ctx.globalAlpha = 1 - k * k;                                          // holds bright, then snaps off
      const line = (ps, lw, cc) => { ctx.strokeStyle = cc; ctx.lineWidth = lw; ctx.beginPath(); ps.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y))); ctx.stroke(); };
      for (const f of forks) { line(f, wid * 1.6, G.hexA(c, 0.3)); line(f, wid * 0.7, c); }
      line(pts, wid * 3, G.hexA(c, 0.28));
      ctx.globalCompositeOperation = 'source-over'; line(pts, wid, c); line(pts, wid * 0.4, core);
    } });
  }
  G.wfx = { ray, clearLine, alongPath, zap, col };

  const W = G.WEAPONS;
  for (const k of Object.keys(W)) delete W[k];

  // ================================================================ 1. Pulse Carbine (starter)
  // Plain, dependable auto-fire. Uses core's default firing path.
  W.carbine = {
    name: 'Pulse Carbine', desc: 'Steady auto-fire. Never lets you down.',
    rate: 9, dmg: 11, speed: 940, spread: 0.05, count: 1, size: 3, life: 1.1, heat: 0.055,
    color: '#4dffd2', sfx: 'gun_carbine',
    fire(p, w, dmg) {                                                       // same pattern as core's default shot
      const n = Math.max(1, w.count + p.stats.proj), total = n > 1 ? Math.max(w.spread, 0.09 * (n - 1)) : 0;
      const m = gunMuzzle(p, 'carbine'), c = this.color, out = [];
      for (let i = 0; i < n; i++) {
        const a = p.aim + (n > 1 ? -total / 2 + total * i / (n - 1) : 0) + rand(-1, 1) * (n > 1 ? w.spread * 0.12 : w.spread / 2);
        out.push(mk(p, m.x, m.y, a, w.speed * rand(0.93, 1.05), dmg, shotOpts(p, w, { onHit: (b) => impactFx(b.x, b.y, c) }), 'bolt', c));
      }
      muzzleStar(m, p.aim, c, gm('carbine')); flash(m, c, 2);
      G.particles(p.x - Math.sin(p.aim) * 6, p.y + Math.cos(p.aim) * 6, 1, '#d8fff4', 110, 0.3, 2);   // ejected casing spark
      G.shake(w.dmg * n > 45 ? 2 : 0.5);                                   // very light kick: it fires fast
      return out;
    },
  };

  // ================================================================ 2. Breacher (pump shotgun)
  // Heavy pellet cone with a pump rhythm; the muzzle blast swats bullets right in front of you.
  W.breacher = {
    name: 'Breacher', desc: 'Pump shotgun. Point-blank blast swats bullets.',
    rate: 1.35, dmg: 11, speed: 900, spread: 0.36, count: 9, size: 3.2, life: 0.5, heat: 0.16,
    color: '#ff9a2e', sfx: 'gun_breacher',
    fire(p, w, dmg) {
      const n = Math.max(1, w.count + p.stats.proj * 2), c = this.color, m = gunMuzzle(p, 'breacher'), out = [];
      for (let i = 0; i < n; i++) {
        const a = p.aim + (i / (n - 1 || 1) - 0.5) * w.spread + rand(-0.04, 0.04);
        out.push(mk(p, m.x, m.y, a, w.speed * rand(0.75, 1.1), dmg, shotOpts(p, w, {
          tick: (b, dt) => { const k = 1 - 2.4 * dt; b.vx *= k; b.vy *= k; },    // pellets lose speed fast
          onHit: (b, e) => {
            if (e.isBoss) return;
            const kb = w.kb || 90, sp = Math.hypot(b.vx, b.vy) || 1;
            e.vx += b.vx / sp * kb; e.vy += b.vy / sp * kb;
          },
        }), 'slug', c));
      }
      const blast = gunMuzzle(p, 'breacher', 1, 26);
      G.clearBullets(blast.x, blast.y, 34);
      flash(m, c, 4); G.shake(3); blastFx(up(m), p.aim, w.spread, c);
      p.vx -= Math.cos(p.aim) * 60; p.vy -= Math.sin(p.aim) * 60;         // recoil
      G.after(0.3, () => { sfx('gun_breacher_pump', p); G.particles(p.x, p.y, 2, c, 120, 0.5, 2.5); }); // pump + shell
      return out;
    },
  };

  // ================================================================ 3. Torrent (spin-up minigun)
  W.torrent = {
    name: 'Sprocket', desc: 'Spins up the longer you hold. Shreds at full tilt.',
    rate: 14, dmg: 6.5, speed: 1000, spread: 0.07, count: 1, size: 2.4, life: 0.8, heat: 0.017,
    color: '#3d9bff', sfx: 'gun_torrent',
    rateMul(p) {
      const s = st(p), t = now();
      if (s.lastShot === undefined || t - s.lastShot > 0.3) s.spin = 0;      // let go: spin dies
      s.lastShot = t;
      s.spin = Math.min(1, (s.spin || 0) + 0.06 * ((p.w && p.w.spinUp) || 1));
      return 0.4 + 1.1 * s.spin;                                           // 5.6/s -> 21/s
    },
    fire(p, w, dmg) {
      const s = st(p), n = Math.max(1, w.count + p.stats.proj), c = this.color, out = [];
      s.barrel = ((s.barrel || 0) + 1) % 3;
      const m = gunMuzzle(p, 'torrent', 1, 0, (s.barrel - 1) * 3);
      for (let i = 0; i < n; i++) {
        const a = p.aim + (i - (n - 1) / 2) * 0.07 + rand(-1, 1) * w.spread * (0.5 + 0.5 * (s.spin || 0));
        out.push(mk(p, m.x, m.y, a, w.speed * rand(0.95, 1.05), dmg, shotOpts(p, w, {}), 'needle', c));
      }
      flash(m, c, 1);
      return out;
    },
    drawHeld(ctx, p) {
      const s = st(p); if (!(s.spin > 0.05) || now() - (s.lastShot || 0) > 0.3) return;
      const M = gm('torrent'), m = gunMuzzle(p, 'torrent'), r = M.w * (0.15 + 0.25 * s.spin), spr = G.glow(this.color, r); m.y -= HAND;
      ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = 0.35 + 0.5 * s.spin;
      ctx.drawImage(spr, m.x - 3 * r, m.y - 3 * r, 6 * r, 6 * r);
    },
  };

  // ================================================================ 4. Arc Longbow (charge, hold)
  // Hold to draw, release to loose. Full draw pierces; releasing right as it peaks is a "perfect" shot.
  W.longbow = {
    name: 'Arc Longbow', desc: 'You aim this one. Hold to draw, let go at the peak.',
    rate: 1.15, dmg: 100, speed: 1500, spread: 0, count: 1, size: 4, life: 0.9, heat: 0.14, pierce: 1,
    color: '#ff5fd0', sfx: 'gun_longbow',
    hold(p, w, dmg, dt, held) {
      const s = st(p);
      if (p.dashT > 0) return;                                            // dashing pauses the draw
      const drawT = 0.75 * (this.rate / w.rate) / (p.stats.fire * (w.chargeMul || 1));
      if (held && p.fireCd <= 0) {
        const was = s.charge || 0;
        s.charge = Math.min(1, was + dt / drawT);
        sfx('gun_longbow_draw', { p, charge: s.charge });                   // creak and rising tension while held
        if (s.charge >= 1 && was < 1) { s.peakT = now(); sfx('gun_longbow_ready', p); G.particles(p.x, p.y, 8, '#ffffff', 120, 0.25, 2); }
        return;
      }
      if (held || !(s.charge > 0)) return;
      const c = s.charge; s.charge = 0;
      if (c < 0.2) return;                                                 // too light a tap: no shot
      const full = c >= 1, perfect = full && now() - (s.peakT || 0) < 0.28;
      const k = (0.25 + 0.75 * Math.pow(c, 1.5)) * (perfect ? 1.2 : 1);
      const n = Math.max(1, w.count + p.stats.proj), m = gunMuzzle(p, 'longbow'), clr = this.color;
      const o = () => shotOpts(p, w, { size: w.size * (full ? 1.4 : 1), pierce: (w.pierce || 0) + p.stats.pierce + (full ? 2 : 0) });
      const dress = (b) => {
        if (!b) return b;
        b.full = full; b.ch = c; if (perfect) b.hl = 2;
        if (full) { const prev = b.onHit; b.onHit = (bb, e) => { boltHitFx(bb.x, bb.y, clr, perfect); if (prev) prev(bb, e); }; }
        return b;
      };
      const fan = (w.splitNock && full) ? [-0.12, 0.12] : [];
      for (let i = 0; i < n; i++) dress(mk(p, m.x, m.y, p.aim + (i - (n - 1) / 2) * 0.08, w.speed * (0.6 + 0.4 * c), dmg * k, o(), 'arrow', clr, true));
      for (const da of fan) dress(mk(p, m.x, m.y, p.aim + da, w.speed * 0.9, dmg * k * 0.5, Object.assign(o(), { size: w.size }), 'arrow', clr, true));
      G.addHeat(p, w.heat * (0.4 + 0.6 * c));
      p.fireCd = 0.25; p.sinceFire = 0;
      flash(m, clr, full ? 4 : 2); if (perfect) { flash(m, '#ffffff', 3); ringFx(m.x, m.y - HAND, clr, 6, 0.2); } G.shake(full ? 4 : 1); sfx(perfect ? 'gun_longbow_perfect' : 'gun_longbow', { p, charge: c });
      if (perfect) G.text(p.x, p.y - 26, 'PERFECT', '#ffffff');
    },
    drawHeld(ctx, p) {
      const s = st(p), c = s.charge || 0; if (c <= 0 || p.oh) return;
      const full = c >= 1, peak = full && now() - (s.peakT || 0) < 0.28;
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = peak ? '#ffffff' : G.hexA(this.color, 0.85); ctx.lineWidth = peak ? 3.5 : 2.5;
      ctx.beginPath(); ctx.arc(p.x, p.y, 22, p.aim - Math.PI * c, p.aim + Math.PI * c); ctx.stroke();
      // aim line tightens as the draw fills
      const m = up(gunMuzzle(p, 'longbow', 1, 2)), L = 90 + 160 * c;
      ctx.strokeStyle = G.hexA(this.color, 0.15 + 0.35 * c); ctx.lineWidth = 1 + c * 1.5; ctx.setLineDash([6, 8]);
      ctx.beginPath(); ctx.moveTo(m.x, m.y); ctx.lineTo(m.x + Math.cos(p.aim) * L, m.y + Math.sin(p.aim) * L); ctx.stroke();
      if (full) { const r = gm('longbow').w * (peak ? 0.6 : 0.45), spr = G.glow(peak ? '#ffffff' : this.color, r); ctx.drawImage(spr, m.x - 3 * r, m.y - 3 * r, 6 * r, 6 * r); }
      ctx.setLineDash([]);
      // the nocked bolt on the bow, pulled back as the draw fills and charging up
      const ca = Math.cos(p.aim), sa = Math.sin(p.aim), back = 7 * c;
      const nb = { x: m.x + ca * (12 - back), y: m.y + sa * (12 - back), vx: ca, vy: sa, t: 1, item: true, nock: true, gid: 'longbow', gc: this.color, ch: 0.2 + 0.8 * c, hl: peak ? 2 : full ? 1 : 0 };
      ctx.save(); arrowLook(ctx, nb); ctx.restore();
    },
  };

  // ================================================================ 5. Twin Vipers (alternating pistols)
  W.twinfang = {
    name: 'Twin Vipers', desc: 'Two pistols, left-right-left. Shots cross on target.',
    rate: 10, dmg: 11, speed: 1050, spread: 0.035, count: 1, size: 2.8, life: 1, heat: 0.045,
    color: '#8dff3d', sfx: 'gun_twinfang',
    fire(p, w, dmg) {
      const s = st(p); s.side = s.side ? 0 : 1; s.n = (s.n || 0) + 1;
      const m = gunMuzzle(p, 'twinfang', s.side ? 1 : -1), c = this.color;
      const fang = (b, hot) => { if (b) { b.side = s.side ? -1 : 1; if (hot) b.hl = Math.max(b.hl, 1); } return b; };
      // converge on a point ahead, so the two streams cross where you aim
      const tx = p.x + Math.cos(p.aim) * 280, ty = p.y + Math.sin(p.aim) * 280;
      const base = Math.atan2(ty - m.y, tx - m.x);
      const n = Math.max(1, w.count + p.stats.proj), out = [];
      const bite = () => ({ onHit: (b) => biteFx(b.x, b.y, c, Math.atan2(b.vy, b.vx)) });
      for (let i = 0; i < n; i++) out.push(fang(mk(p, m.x, m.y, base + (i - (n - 1) / 2) * 0.08 + rand(-1, 1) * w.spread, w.speed, dmg, shotOpts(p, w, bite()), 'viper', c)));
      if (w.fanEvery && s.n % w.fanEvery === 0) {                          // Fanned Hammer trait
        for (let i = -2; i <= 2; i++) if (i) out.push(fang(mk(p, m.x, m.y, p.aim + i * 0.12, w.speed, dmg * 0.8, shotOpts(p, w, bite()), 'viper', c), true));
      }
      flash(m, c, 2);
      return out;
    },
  };

  // ================================================================ 6. Stormcoil (chain lightning)
  // Auto-targets the nearest foe in a forward cone and arcs onward. No foe in cone: a short spark.
  W.stormcoil = {
    name: 'Stormcoil', desc: 'Arcs to the foe you face, then jumps onward.',
    rate: 6, dmg: 17, speed: 400, spread: 0.5, count: 1, size: 3, life: 0.2, heat: 0.07,
    color: '#a86bff', sfx: 'gun_stormcoil',
    fire(p, w, dmg) {
      const m = gunMuzzle(p, 'stormcoil'), c = this.color, range = w.speed, hl = heatLv(p);
      const zo = { branches: 2 + hl, core: hl ? '#ffffff' : tint(c, 0.3) }, zw = 3.2 + 0.6 * hl;
      const cone = w.spread + (w.home ? 0.25 : 0);
      const n = Math.max(1, w.count + p.stats.proj);
      const pick = [];
      const cands = G.enemies.filter((e) => !e.dead && !(e.spawnT > 0))
        .map((e) => ({ e, d: Math.hypot(e.x - p.x, e.y - p.y) - e.r }))
        .filter((o) => o.d < range && Math.abs(angDiff(p.aim, Math.atan2(o.e.y - p.y, o.e.x - p.x))) < cone && clearLine(m.x, m.y, o.e.x, o.e.y))
        .sort((a, b) => a.d - b.d);
      for (const o of cands) { if (pick.length >= n) break; pick.push(o.e); }
      const spare = pick.length ? n - pick.length : 0;                     // unused forks hit the main target
      if (!pick.length) {                                                  // fizzle spark
        const b = mk(p, m.x, m.y, p.aim + rand(-0.15, 0.15), 1100, dmg * 0.6, shotOpts(p, w, { life: range / 1100 * 0.6 }), 'spark', c);
        zap(m.x, m.y - HAND, m.x + Math.cos(p.aim) * 60, m.y + Math.sin(p.aim) * 60, c, 1.5, 0.08, { branches: 1, core: zo.core });
        return [b];
      }
      const jumps = 2 + (w.chains || 0) + (w.bounce || 0), keep = w.chainKeep || 0.7;
      for (const first of pick) {
        const vb = { dmg, x: first.x, y: first.y, vx: 0, vy: 0, size: 3, color: c, owner: p };
        if (G.emit) G.emit(p, 'fire', vb);                                 // crits etc. apply to the arc
        zap(m.x, m.y - HAND, first.x, first.y, c, zw, 0.14, zo);
        G.damageEnemy(first, vb.dmg, p);
        if (w.explode) G.explode(first.x, first.y, w.explode * 0.6, vb.dmg * 0.5, p, c);
        let from = first, d = vb.dmg; const hit = new Set([first]);
        for (let j = 0; j < jumps; j++) {
          d *= keep;
          let nx = null, nd = 200;
          for (const e of G.enemies) {
            if (e.dead || hit.has(e) || e.spawnT > 0) continue;
            const dd = Math.hypot(e.x - from.x, e.y - from.y);
            if (dd < nd && clearLine(from.x, from.y, e.x, e.y)) { nd = dd; nx = e; }
          }
          if (!nx) break;
          zap(from.x, from.y, nx.x, nx.y, c, zw * 0.72, 0.14, { branches: 1, core: zo.core });
          G.damageEnemy(nx, d, p); hit.add(nx); from = nx;
        }
        G.particles(first.x, first.y, 4, c, 160, 0.2, 2);
      }
      for (let i = 0; i < spare; i++) { zap(m.x, m.y - HAND, pick[0].x, pick[0].y, c, 1.6, 0.14, zo); G.damageEnemy(pick[0], dmg * 0.6, p); }
      flash(m, c, 3);
      return [];
    },
    drawHeld(ctx, p, t) {
      if (p.sinceFire > 0.4) return;
      const m = up(gunMuzzle(p, 'stormcoil')), r = 2.4 + Math.sin(t * 40) * 0.5, spr = G.glow(this.color, r);
      ctx.globalCompositeOperation = 'lighter'; ctx.drawImage(spr, m.x - 3 * r, m.y - 3 * r, 6 * r, 6 * r);
    },
  };

  // ================================================================ 7. Pulsar (burst rifle, rhythm)
  // Holding fires bursts on cadence. Pressing again right as it's ready lands "on the beat":
  // each consecutive beat adds +10% damage (max +30%). A slightly early press is buffered.
  W.pulsar = {
    name: 'Pulsar', desc: 'Three-round bursts. Tap on the beat for bonus damage.',
    rate: 2.2, dmg: 14, speed: 1150, spread: 0.025, count: 1, size: 3, life: 1, heat: 0.09,
    color: '#ffe23d', sfx: 'gun_pulsar',
    hold(p, w, dmg, dt, held) {
      const s = st(p);
      const press = held && !s.prev; s.prev = held;
      if (p.dashT > 0) return;
      const ready = p.fireCd <= 0;
      if (ready) s.readyAge = (s.readyAge || 0) + dt;
      if (press && !ready && p.fireCd < 0.1) s.bufferT = now();            // early tap buffered
      const buffered = s.bufferT !== undefined && now() - s.bufferT < 0.2;
      if (!ready || !(held || buffered)) return;
      const onBeat = buffered || (press && s.readyAge <= 0.16 + (w.beatBonus ? 0.08 : 0));
      s.beat = onBeat ? Math.min(3, (s.beat || 0) + 1) : 0;
      s.bufferT = undefined; s.readyAge = 0;
      const bonus = 1 + s.beat * (w.beatBonus ? 0.13 : 0.1);
      p.fireCd = 1 / ((w.rate) * p.stats.fire);
      const rounds = Math.max(1, (w.burst || 3) + (w.count - 1) + p.stats.proj);
      const c = this.color;
      for (let i = 0; i < rounds; i++) {
        const rk = Math.min(2, i);
        G.after(i * 0.055, () => {
          if (p.downed) return;
          const m = gunMuzzle(p, 'pulsar');
          const b = mk(p, m.x, m.y, p.aim + rand(-1, 1) * w.spread, w.speed, dmg * bonus, shotOpts(p, w, {}), 'star', c, false);
          if (b) b.rk = rk;
          if (b && onBeat) { b.beat = true; b.hl = Math.max(b.hl, 1); ringFx(m.x, m.y, '#ffd23a', 18, 0.12); }
          if (b && G.emit) G.emit(p, 'fire', b);
          flash(m, onBeat ? '#ffffff' : c, 2); sfx(onBeat ? 'gun_pulsar_beat' : 'gun_pulsar', { p, i });
        });
      }
      G.addHeat(p, w.heat);
      if (onBeat && s.beat >= 2) G.text(p.x, p.y - 26, 'BEAT x' + s.beat, '#fff3a0');
    },
    drawHeld(ctx, p) {
      const s = st(p);
      ctx.globalCompositeOperation = 'lighter';
      // ready pulse: a ring snaps in when the next burst is available
      if (p.fireCd <= 0 && (s.readyAge || 0) < 0.25) {
        const k = (s.readyAge || 0) / 0.25;
        ctx.strokeStyle = G.hexA(this.color, 0.8 * (1 - k)); ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.arc(p.x, p.y, 26 - 8 * k, 0, TAU); ctx.stroke();
      }
      for (let i = 0; i < (s.beat || 0); i++) {                            // beat streak pips
        const a = p.aim + Math.PI + (i - 1) * 0.35;
        const spr = G.glow(this.color, 3); ctx.drawImage(spr, p.x + Math.cos(a) * 20 - 9, p.y + Math.sin(a) * 20 - 9, 18, 18);
      }
    },
  };

  // ================================================================ 8. Hail Revolver (bouncing grenades)
  // Six-shell cylinder of bouncing grenades; short reload after the last shell (auto-refills if idle).
  W.hailstorm = {
    name: 'Hail Revolver', desc: 'Six bouncing grenade shells, then a quick reload.',
    rate: 3.4, dmg: 38, speed: 560, spread: 0.05, count: 1, size: 5, life: 0.85, heat: 0.08, explode: 62,
    color: '#ff4a38', sfx: 'gun_hailstorm',
    fire(p, w, dmg) {
      const s = st(p), max = w.shells || 6, t = now();
      if (s.shells === undefined || t - (s.last || 0) > 1.4) s.shells = max;  // idle: cylinder refills
      s.last = t; s.shells--;
      const m = gunMuzzle(p, 'hailstorm'), c = this.color, n = Math.max(1, w.count + p.stats.proj), out = [];
      for (let i = 0; i < n; i++) {
        out.push(mk(p, m.x, m.y, p.aim + (i - (n - 1) / 2) * 0.14 + rand(-1, 1) * w.spread, w.speed * rand(0.92, 1.05), dmg, shotOpts(p, w, {
          bounce: (w.bounce || 0) + 2, explode: w.explode || 62,
          tick: (b, dt) => {
            const k = 1 - 1.5 * dt; b.vx *= k; b.vy *= k; b.spin = (b.spin || 0) + dt * 14;
            const hop = Math.floor(b.t / 0.24), wall = b._vx !== undefined && (b._vx * b.vx < 0 || b._vy * b.vy < 0);
            if (wall || (b._hop !== undefined && hop !== b._hop)) { G.particles(b.x, b.y, wall ? 5 : 3, '#ffb36b', 140, 0.2, 2); sfx('gun_hailstorm_bounce', p); }   // sparks and a dull thud on every bounce
            b._hop = hop; b._vx = b.vx; b._vy = b.vy;
          },
          onEnd: (b) => nutBits(b.x, b.y, c),
        }), 'nut', c));
      }
      flash(m, c, 3); G.shake(2);
      if (s.shells <= 0) {                                                 // reload
        s.shells = max; p.fireCd = 0.85 / p.stats.fire; s.reloadT = t;
        G.after(0.4, () => sfx('gun_hailstorm_reload', p));
        G.text(p.x, p.y - 26, 'RELOAD', '#ffb36b');
      }
      return out;
    },
    drawHeld(ctx, p) {
      const s = st(p), max = (p.w && p.w.shells) || 6;
      const left = s.shells === undefined || now() - (s.last || 0) > 1.4 ? max : s.shells;
      const reloading = now() - (s.reloadT || -9) < 0.85;
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < max; i++) {                                      // cylinder pips behind the player
        const a = p.aim + Math.PI + (i - (max - 1) / 2) * 0.26;
        const on = reloading ? i < Math.floor((now() - s.reloadT) / 0.85 * max) : i < left;
        ctx.fillStyle = on ? this.color : G.hexA(this.color, 0.18);
        ctx.beginPath(); ctx.arc(p.x + Math.cos(a) * 24, p.y + Math.sin(a) * 24, 2.2, 0, TAU); ctx.fill();
      }
    },
  };

  // ================================================================ 9. Lumen Lance (ramping beam, hold)
  W.lumen = {
    name: 'Lumen Lance', desc: 'Continuous beam that burns hotter as you hold.',
    rate: 10, dmg: 86, speed: 560, spread: 0, count: 1, size: 6, life: 1, heat: 0.34, pierce: 0,
    color: '#ffffff', sfx: 'gun_lumen',
    hold(p, w, dmg, dt, held) {
      const s = st(p);
      s.firing = held && p.dashT <= 0;
      if (!s.firing) { s.ramp = Math.max(0, (s.ramp || 0) - dt * 2); s.beams = null; return; }
      s.ramp = Math.min(1, (s.ramp || 0) + dt * (w.rampMul || 1) / 1.8);
      G.addHeat(p, w.heat * dt);
      // aim assist from Seeker-type traits
      let aim = p.aim;
      if (w.home) {
        const e = G.nearestEnemy(p.x, p.y, w.speed);
        if (e) { const d = angDiff(aim, Math.atan2(e.y - p.y, e.x - p.x)); if (Math.abs(d) < 0.35) aim += d * 0.6; }
      }
      // extra projectiles thicken the main beam (+25% each); Prism adds two side beams
      const extra = w.prism ? 2 : 0, thick = 1 + 0.25 * Math.max(0, (w.count - 1) + p.stats.proj);
      const m = gunMuzzle(p, 'lumen'), beams = [{ a: aim, k: thick }];
      for (let i = 1; i <= extra; i++) beams.push({ a: aim + (i % 2 ? 1 : -1) * 0.14 * Math.ceil(i / 2), k: 0.5 });
      const maxHits = 1 + (w.pierce || 0) + p.stats.pierce;
      for (const bm of beams) {
        bm.pts = ray(m.x, m.y, bm.a, w.speed, w.bounce || 0);
        bm.hits = alongPath(bm.pts, w.size).slice(0, maxHits);
        bm.cut = bm.hits.length >= maxHits ? bm.hits[bm.hits.length - 1].at : null;   // stops at what it can't pierce
      }
      s.beams = beams;
      // damage ticks
      const tickIv = 1 / (w.rate * p.stats.fire);
      s.acc = (s.acc || 0) + dt;
      let guard = 0;
      while (s.acc >= tickIv && guard++ < 4) {
        s.acc -= tickIv;
        const mult = 0.55 + 0.75 * s.ramp;
        const vb = { dmg: dmg * mult / this.rate, x: m.x, y: m.y, vx: Math.cos(aim), vy: Math.sin(aim), size: w.size, color: this.color, owner: p };
        if (G.emit) G.emit(p, 'fire', vb);
        for (const bm of beams) for (const h of bm.hits) {
          G.damageEnemy(h.e, vb.dmg * bm.k, p); G.particles(h.e.x, h.e.y, 1, this.color, 140, 0.2, 2);
        }
        s.ticks = (s.ticks || 0) + 1;
      }
      sfx('gun_lumen', { p, ramp: s.ramp });                                // one sustained voice, kept alive while the beam is on
    },
    // Thick white beam with ripples running down it; ramp thickens it, Flow/overclock heat the edges.
    drawHeld(ctx, p, t) {
      const s = st(p); if (!s.firing || !s.beams || p.oh) return;
      const r = s.ramp || 0, c = this.color, h = heatLv(p);
      ctx.globalCompositeOperation = 'lighter'; ctx.lineCap = 'butt'; ctx.lineJoin = 'round';
      ctx.translate(0, -HAND);                                               // drawn at hand height, leaving the drawn tip
      const line = (pts, lw, cc) => { ctx.strokeStyle = cc; ctx.lineWidth = lw; ctx.beginPath(); pts.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y))); ctx.stroke(); };
      for (const bm of s.beams) {
        const pts = cutPath(bm.pts, bm.cut);
        const wid = gm('lumen').w * (0.5 + 0.32 * r) * Math.min(1.6, bm.k);   // body (1.25 wid) about the prong gap at full burn
        line(pts, wid * 1.8, G.hexA('#bcd4ff', 0.12 + 0.12 * r + 0.08 * h));
        line(pts, wid * 1.25, G.hexA(c, 0.55 + 0.25 * r));
        line(pts, wid * 0.45, '#ffffff');
        // ripples: thin bright bands sliding outward along the beam
        let acc = 0; const gap = 26, off = (t * (380 + 260 * r)) % gap;
        ctx.strokeStyle = G.hexA(c, 0.75); ctx.lineWidth = 2; ctx.beginPath();
        for (let i = 1; i < pts.length; i++) {
          const q0 = pts[i - 1], q1 = pts[i], L = Math.hypot(q1.x - q0.x, q1.y - q0.y) || 1, ux = (q1.x - q0.x) / L, uy = (q1.y - q0.y) / L;
          for (let d = (gap - (acc - off) % gap) % gap; d < L; d += gap) {
            const x = q0.x + ux * d, y = q0.y + uy * d, hw = wid * (0.62 + 0.15 * Math.sin((acc + d) * 0.3 - t * 20));
            ctx.moveTo(x - uy * hw, y + ux * hw); ctx.lineTo(x + uy * hw, y - ux * hw);
          }
          acc += L;
        }
        ctx.stroke();
        const end = pts[pts.length - 1];
        ctx.fillStyle = '#ffffff';                                           // angular impact star, not a ball
        for (let k = 0; k < 4; k++) { const a = t * 9 + k * Math.PI / 2, L = 7 + 6 * r; seg(ctx, end.x, end.y, end.x + Math.cos(a) * L, end.y + Math.sin(a) * L, 1.6, G.hexA(c, 0.8)); }
        if (h === 2) crackle(ctx, end.x, end.y, '#ffffff', t);
      }
      const m = gunMuzzle(p, 'lumen'), mr = 2 + 1.2 * r, spr = G.glow('#dfe8ff', mr);
      ctx.drawImage(spr, m.x - 3 * mr, m.y - 3 * mr, 6 * mr, 6 * mr);
    },
  };
  // ================================================================ Cold Shift guns (they turn up from the Cold Shift on: `from: 3`)
  // Shared by the three: the play clock (stops in menus and pauses), and what counts as a monster out of reach right now.
  const rt = () => (G.run && isFinite(G.run.time) ? G.run.time : now());
  const away = (e) => !e || e.dead || e.spawnT > 0 || e.invuln || e.under || e.hz > 0.05 || (e.r0 > 0 && e.r < e.r0 * 0.5);   // burrowed, up in the air, spawning, shielded
  const tough = (e) => !!(e.isBoss || e.elite || (e.def && e.def.hp >= 150));
  const live = (p) => !!p && (G.players || []).includes(p);
  // A tiny driver that runs once a frame (after the monsters) while some gun still has loose ends in the world.
  // It re-arms itself through G.after(0); a room change clears core's timers, and a new generation replaces an old one.
  const WORK = [];
  let drvGen = 0, drvBeat = -1;
  function drive() {
    const T = rt(); if (drvBeat >= 0 && T >= drvBeat && T - drvBeat < 0.05) return;
    const gen = ++drvGen; drvBeat = T;
    const tick = () => {
      if (gen !== drvGen) return;
      drvBeat = rt(); let more = false;
      for (const f of WORK) { try { if (f()) more = true; } catch (err) { console.error(err); } }
      if (more) G.after(0, tick); else drvBeat = -1;
    };
    G.after(0, tick);
  }

  // A gun whose hold stopped being called (overheat, down) shows as idle to the arm model.
  WORK.push(() => {
    let more = false;
    for (const p of G.players || []) {
      const s = p.wst, id = p.weapon && p.weapon.id; if (!s || (id !== 'haulline' && id !== 'coldsnap')) continue;
      if (rt() - (s.lt || -9) < 0.1) { if (s.on || s.reach > 0 || s.blow > 0) more = true; continue; }
      s.on = false; s.reach = 0; s.swing = 0; s.blow = 0;
    }
    return more;
  });

  // ================================================================ 10. Rivet Driver
  // Hold: rivets go in and wait (in monsters and in walls). Let go: they all go off, in the order they went in;
  // each further rivet in the same monster goes off harder. Full and still holding: the oldest goes off by itself.
  const RIV = []; let rivRoom = null;
  const RIV_MAX = 10, POP_GAP = 0.045, IMPACT = 0.45;
  const mine = (p) => { let n = 0; for (const r of RIV) if (r.p === p) n++; return n; };
  function rivWork() {
    if (rivRoom !== G.room) { RIV.length = 0; rivRoom = G.room; return false; }
    for (let i = RIV.length - 1; i >= 0; i--) {                        // a rivet in a monster that died, dug in or left falls out
      const r = RIV[i];
      if (r.e && away(r.e)) { if (!r.e.dead && !r.e.under) G.particles(r.e.x + r.ox, r.e.y + r.oy, 1, '#8d8a86', 60, 0.3, 2); RIV.splice(i, 1); }
      else if (!live(r.p)) RIV.splice(i, 1);
    }
    const T = rt();
    for (const p of G.players || []) {
      if (!mine(p)) continue;
      const s = p.wst || {};
      if (p.weapon.id !== 'riveter' || p.downed || p.oh || !(T - (s.rvT || 0) < 0.12)) release(p);   // swapped, downed, overheated or no longer holding
      else s.load = mine(p);
    }
    return RIV.length > 0;
  }
  WORK.push(rivWork);
  function release(p) {
    const list = [];
    for (let i = 0; i < RIV.length;) { if (RIV[i].p === p) list.push(RIV.splice(i, 1)[0]); else i++; }
    if (p.wst) p.wst.load = 0;
    list.forEach((r, i) => (i ? G.after(POP_GAP * i, () => popRivet(r, i)) : popRivet(r, 0)));
  }
  // One rivet goes off. A finished list: nothing a pop sets off can add rivets or start another round.
  function popRivet(r, i, base) {
    const p = live(r.p) ? r.p : null, k = base ? 1 : Math.min(3, 1 + r.stk * (r.j - 1));
    let x = r.x, y = r.y;
    if (r.e) {
      const e = r.e; if (away(e)) return;
      x = e.x + r.ox; y = e.y + r.oy;
      G.damageEnemy(e, r.d * k, p);
    } else {
      const R = 40;                                                     // a wall rivet: a short burst against the wall
      for (const e of (G.enemies || []).slice()) if (!away(e) && Math.hypot(e.x - x, e.y - y) < R + e.r) G.damageEnemy(e, r.d * 1.6, p);
    }
    sfx('gun_riveter_pop', { p: r.p, i });
    popFx(x, y, r.a, r.e ? k : 1.6);
  }
  function popFx(x, y, a, k) {
    const ux = Math.cos(a), uy = Math.sin(a), hy = y - 6;
    G.particles(x, hy, 2 + Math.min(2, k | 0), '#ffc9a3', 150, 0.16, 2);
    G.fx.push({ t: 0, dur: 0.12, draw(ctx, q) {                         // the cap flies back out, a short dull flash at the hole
      ctx.globalAlpha = 1 - q; ctx.lineCap = 'butt';
      const d = 4 + 14 * q;
      seg(ctx, x - ux * d, hy - uy * d, x - ux * (d + 3), hy - uy * (d + 3), 3.2, '#ece2cc');
      ctx.globalCompositeOperation = 'lighter';
      const R = (3 + 2.2 * Math.min(3, k)) * (0.6 + 0.6 * q);
      ctx.strokeStyle = G.hexA('#ffc9a3', 0.5); ctx.lineWidth = 1.4; ctx.beginPath();
      for (let j = 0; j < 4; j++) { const b = a + Math.PI + (j - 1.5) * 0.7; ctx.moveTo(x + Math.cos(b) * R * 0.4, hy + Math.sin(b) * R * 0.4); ctx.lineTo(x + Math.cos(b) * R, hy + Math.sin(b) * R); }
      ctx.stroke();
    } });
  }
  G.wfx.cold = { rivets: (p) => (p ? mine(p) : RIV.length) };                // for the test tools
  W.riveter = {
    name: 'Rivet Driver', desc: 'Hold to drive rivets in. Let go and they all go off.',
    rate: 6, dmg: 7.2, speed: 980, spread: 0.04, count: 1, size: 3.5, life: 0.55, heat: 0.05, pierce: 0,
    color: '#ffc9a3', sfx: 'gun_riveter', from: 3,
    hold(p, w, dmg, dt, held) {
      const s = st(p); s.rvT = rt(); s.load = mine(p);
      if (!held) {
        if (p.dashT > 0 || p.vault) return;                              // a dash or a vault keeps them waiting
        if (s.load) release(p);
        return;
      }
      drive();
      if (p.fireCd > 0) return;
      const max = Math.max(1, Math.round(w.load || RIV_MAX));
      p.fireCd = 1 / (w.rate * p.stats.fire); p.sinceFire = 0;
      const n = Math.max(1, w.count + p.stats.proj), m = gunMuzzle(p, 'riveter'), c = this.color, stk = w.stack || 0.2;
      for (let i = 0; i < n; i++) {
        while (mine(p) >= max) { const k = RIV.findIndex((r) => r.p === p); if (k < 0) break; popRivet(RIV.splice(k, 1)[0], 0, true); }   // full: the oldest goes off
        const a = p.aim + (n > 1 ? (i - (n - 1) / 2) * 0.1 : 0) + rand(-1, 1) * w.spread / 2, imp = dmg * IMPACT;
        const o = shotOpts(p, w, {
          onHit: (b, e) => {
            b.stuck = true; if (away(e) || !live(p)) return;
            let j = 1; for (const r of RIV) if (r.e === e && r.p === p) j++;
            const d = Math.hypot(b.x - e.x, b.y - e.y) || 1, R = Math.min(d, e.r * 0.8);
            if (mine(p) >= max) { const k = RIV.findIndex((r) => r.p === p); if (k >= 0) popRivet(RIV.splice(k, 1)[0], 0, true); }
            RIV.push({ p, e, ox: (b.x - e.x) / d * R, oy: (b.y - e.y) / d * R, a: Math.atan2(b.vy, b.vx), d: b.rv * (b.dmg / imp || 1), j, stk });
            drive();
          },
          onEnd: (b) => {                                                // into a wall: it stays there and waits too
            if (b.stuck || !(b.life > 0.01) || !live(p)) return;
            const ux = Math.cos(b._a), uy = Math.sin(b._a); let x = b.x, y = b.y;
            for (let k = 0; k < 6 && G.inObstacle(x, y, 0); k++) { x -= ux * 4; y -= uy * 4; }
            if (G.inObstacle(x, y, 0)) return;
            if (mine(p) >= max) { const k = RIV.findIndex((r) => r.p === p); if (k >= 0) popRivet(RIV.splice(k, 1)[0], 0, true); }
            RIV.push({ p, e: null, x, y, a: b._a, d: b.rv, j: 1, stk });
            drive();
          },
        });
        const b = mk(p, m.x, m.y, a, w.speed * rand(0.97, 1.03), imp, o, 'rivet', c, true);
        if (b) { b.rv = dmg; b._a = a; }
      }
      G.addHeat(p, w.heat);
      s.kick = now(); s.load = mine(p);
      flash(m, '#ece2cc', 1); G.shake(0.6);
      sfx('gun_riveter', { p, load: s.load / max });
    },
    // The rivets this player has waiting: caps sticking out of monsters and walls.
    drawHeld(ctx, p) {
      if (!RIV.length) return;
      for (const r of RIV) {
        if (r.p !== p) continue;
        const ux = Math.cos(r.a), uy = Math.sin(r.a);
        let x = r.x, y = r.y - 2;
        if (r.e) { if (away(r.e)) continue; x = r.e.x + r.ox; y = r.e.y + r.oy - 6; }
        rivetShape(ctx, x + ux * 2, y + uy * 2, ux, uy, '#ffc9a3', 0, 0.55);
      }
    },
  };

  // ================================================================ 11. Haul Line
  // Hold: a loaded hook on a cable swings in front, left to right and back, hitting everything it passes once a swing
  // and knocking it about. The longer you hold, the wider, longer and slower the swings. Short reach is the price.
  const HOOK_R = 13;
  function reachTo(x, y, a, len) {                                     // how far the cable gets before a block
    const dx = Math.cos(a), dy = Math.sin(a);
    for (let d = 8; d <= len; d += 8) if (G.inObstacle(x + dx * d, y + dy * d, 0)) return Math.max(0, d - 8);
    return len;
  }
  function shove(e, dx, dy, dist) {                                    // in short steps, never into a block
    const n = Math.max(1, Math.ceil(dist / 5));
    for (let i = 0; i < n; i++) {
      const x = e.x + dx * dist / n, y = e.y + dy * dist / n;
      if (G.inObstacle(x, y, e.r) || x < e.r + 4 || y < e.r + 4 || x > G.W - e.r - 4 || y > G.H - e.r - 4) break;
      e.x = x; e.y = y;
    }
  }
  W.haulline = {
    name: 'Haul Line', desc: 'Hold to swing a heavy hook on a cable. It swings wider the longer you hold.',
    rate: 2, dmg: 42, speed: 165, spread: 0, count: 1, size: HOOK_R, life: 1, heat: 0.3, pierce: 0,
    color: '#d9b24a', sfx: 'gun_haulline', from: 3,
    hold(p, w, dmg, dt, held) {
      const s = st(p), T = rt();
      if (!(T - (s.lt || -9) < 0.15)) { s.grow = 0; s.ph = 0; s.reach = 0; s.swing = 0; s.on = false; s.turn = s.turn || 0; s.hit = s.hit || new Set(); s.ha = null; }   // a fresh start (or after an overheat, or down)
      s.lt = T;
      const r0 = s.reach || 0, sw0 = s.swing || 0;
      if (!held) {
        s.on = false; s.off = true; s.grow = Math.max(0, (s.grow || 0) - dt * 3); s.ha = null;
        s.reach = Math.max(0, r0 - dt * 700); s.swing = sw0 * Math.exp(-dt * 10);
        s.turn -= (r0 - s.reach) / 6;                                      // the drum winds the cable back in
        return;
      }
      G.addHeat(p, w.heat * dt); drive();
      const g = s.grow = Math.min(1, (s.grow || 0) + dt / 1.3);
      const sweepT = (0.72 + 0.28 * g) / (w.rate * p.stats.fire), A = 0.5 + 0.7 * g + 0.08 * Math.max(0, w.count - 1 + p.stats.proj);
      const ph0 = s.ph || 0; s.ph = ph0 + dt / sweepT;
      s.swing = -A * Math.cos(Math.PI * s.ph);
      const m = gunMuzzle(p, 'haulline'), a1 = p.aim + s.swing, want = w.speed * (0.6 + 0.4 * g);
      s.reach = Math.min(reachTo(m.x, m.y, a1, want), r0 + dt * 650);
      s.on = true; const wasOff = s.off; s.off = false;
      s.turn += (s.reach - r0) / 6 + Math.abs(s.swing - sw0) * 0.9;
      // A new swing: who it hits starts over. Letting go and holding again only starts one once a swing's time has passed,
      // so tapping is never faster than holding.
      if (Math.floor(s.ph) !== Math.floor(ph0) || !s.vb || (wasOff && T - (s.sw0 || -9) >= sweepT)) {
        s.hit.clear(); s.sw0 = T;
        s.vb = { dmg: dmg * (0.7 + 0.3 * g), x: m.x, y: m.y, vx: Math.cos(a1), vy: Math.sin(a1), size: HOOK_R, color: this.color, owner: p };
        if (G.emit) G.emit(p, 'fire', s.vb);
        sfx('gun_haulline', { p, dur: sweepT });
      }
      const a0 = s.ha == null ? a1 : s.ha; s.ha = a1;
      const span = angDiff(a0, a1), R = s.reach, dir = span >= 0 ? 1 : -1;
      if (R < 20) return;
      for (const e of (G.enemies || []).slice()) {
        if (away(e) || s.hit.has(e)) continue;
        const dx = e.x - m.x, dy = e.y - m.y, d = Math.hypot(dx, dy);
        if (d > R + HOOK_R + e.r || d < R * 0.35 - e.r) continue;
        const t = angDiff(a0, Math.atan2(dy, dx)), tol = (HOOK_R + e.r) / Math.max(d, 1);
        if (!(span >= 0 ? t >= -tol && t <= span + tol : t <= tol && t >= span - tol)) continue;
        if (!clearLine(m.x, m.y, e.x, e.y)) continue;
        s.hit.add(e);
        G.damageEnemy(e, s.vb.dmg, p);
        const hx = m.x + Math.cos(a1) * Math.min(R, d), hy = m.y + Math.sin(a1) * Math.min(R, d);
        G.particles(hx, hy - HAND, 3, '#d9b24a', 150, 0.18, 2); G.particles(hx, hy - HAND, 1, '#2a2622', 90, 0.3, 2);
        sfx('gun_haulline_hit', p); G.shake(e.isBoss ? 1 : 1.6);
        if (e.dead || e.isBoss) continue;
        const kb = (tough(e) ? 10 : 26) * (w.kb || 1);
        if (w.reel) {                                                    // Reel In: drags it towards you, never onto you
          const q = Math.hypot(m.x - e.x, m.y - e.y) || 1, room = q - Math.max((p.r || 10) + e.r + 14, R * 0.75);   // stops where the hook still reaches
          if (room > 0) shove(e, (m.x - e.x) / q, (m.y - e.y) / q, Math.min(room, kb * 1.2));
        } else {                                                         // along the swing, and never past the end of the cable
          let nx = e.x - Math.sin(a1) * dir * kb, ny = e.y + Math.cos(a1) * dir * kb;
          const q = Math.hypot(nx - m.x, ny - m.y), lim = Math.max(d, R);
          if (q > lim) { nx = m.x + (nx - m.x) * lim / q; ny = m.y + (ny - m.y) * lim / q; }
          const L = Math.hypot(nx - e.x, ny - e.y); if (L > 0.5) shove(e, (nx - e.x) / L, (ny - e.y) / L, L);
        }
      }
    },
    // Cable from the drum to the hook, sagging behind the swing; the hook is solid steel. A faint smear shows the swing.
    drawHeld(ctx, p) {
      const s = st(p); if (p.oh || !(s.reach > 1) || !(rt() - (s.lt || -9) < 0.15)) return;
      const m = up(gunMuzzle(p, 'haulline')), a = p.aim + (s.swing || 0), R = s.reach, ux = Math.cos(a), uy = Math.sin(a);
      const hx = m.x + ux * R, hy = m.y + uy * R, v = s.on ? Math.sin(Math.PI * (s.ph || 0)) : 0;   // swing speed, signed
      if (s.on && R > 30 && Math.abs(v) > 0.3) {                          // smear: the last stretch of the hook's path
        const back = -Math.sign(v) * 0.55 * Math.abs(v), n = 7;
        ctx.globalCompositeOperation = 'lighter'; ctx.fillStyle = G.hexA('#d9b24a', 0.24);
        ctx.beginPath(); ctx.moveTo(m.x + ux * (R + 15), m.y + uy * (R + 15));
        for (let i = 1; i <= n; i++) { const q = a + back * i / n, d = R + 15 - 9 * i / n; ctx.lineTo(m.x + Math.cos(q) * d, m.y + Math.sin(q) * d); }
        for (let i = n; i >= 0; i--) { const q = a + back * i / n, d = R - 9 + 15 * i / n; ctx.lineTo(m.x + Math.cos(q) * d, m.y + Math.sin(q) * d); }
        ctx.closePath(); ctx.fill();
        ctx.globalCompositeOperation = 'source-over';
      }
      const sag = Math.min(9, R * 0.06) * v, cx = m.x + ux * R * 0.5 + uy * sag, cy = m.y + uy * R * 0.5 - ux * sag;
      ctx.lineCap = 'round';
      ctx.strokeStyle = '#1b1712'; ctx.lineWidth = 3.4; ctx.beginPath(); ctx.moveTo(m.x, m.y); ctx.quadraticCurveTo(cx, cy, hx, hy); ctx.stroke();
      ctx.strokeStyle = '#d9b24a'; ctx.lineWidth = 1.7; ctx.stroke();
      // the hook: an eye, a straight shank, and the curve with its point turned back
      // the load: a short steel weight on the cable, then the shank and the curve
      const nx = -uy, ny = ux, sd = v >= 0 ? 1 : -1, H = 1.7, ex = hx + ux * 2, ey = hy + uy * 2, tx = hx + ux * 14 * H, ty = hy + uy * 14 * H;
      const cX = tx + nx * 4.6 * H * sd, cY = ty + ny * 4.6 * H * sd, a0 = Math.atan2(ty - cY, tx - cX);
      seg(ctx, hx - ux * 6, hy - uy * 6, hx + ux * 5, hy + uy * 5, 12, '#121416');
      seg(ctx, hx - ux * 5, hy - uy * 5, hx + ux * 4, hy + uy * 4, 9.4, '#5d6366');
      seg(ctx, hx - ux * 3 + nx * 1.6, hy - uy * 3 + ny * 1.6, hx + ux * 3 + nx * 1.6, hy + uy * 3 + ny * 1.6, 1.4, '#d2a02e');   // a worn yellow stripe
      const path = () => { ctx.beginPath(); ctx.moveTo(ex, ey); ctx.lineTo(tx, ty); ctx.arc(cX, cY, 4.6 * H, a0, a0 + Math.PI * 1.15 * sd, sd < 0); };
      path(); ctx.strokeStyle = '#121416'; ctx.lineWidth = 6.2; ctx.stroke();
      path(); ctx.strokeStyle = '#8e979b'; ctx.lineWidth = 3.8; ctx.stroke();
      ctx.strokeStyle = '#d6dcdd'; ctx.lineWidth = 1.1; ctx.beginPath(); ctx.moveTo(ex + nx * 0.9, ey + ny * 0.9); ctx.lineTo(tx + nx * 0.9, ty + ny * 0.9); ctx.stroke();
    },
  };

  // ================================================================ 12. Cold Snap
  // Hold: a short wide cone of freezing breath. Monsters frost over and slow, then freeze solid for a moment; the next hard hit
  // cracks them for extra damage. Bosses and tough ones only slow a little and go brittle, never stop. After a thaw a monster
  // can't freeze again for a while, so nobody holds a room still. core.js calls G.enemyDt for every monster's own time.
  const HARD = 16, FREEZE = 0.85, THAW = 0.4, NUMB = 1.6, BRITTLE = 1.4;
  function thaw(e, c) {
    c.frz = 0; c.thaw = THAW; c.numb = NUMB + THAW; c.f = Math.min(c.f, 0.5);
    if (e.state === 'wind') {                                           // frozen mid wind-up: the whole warning plays again, and core sounds it again
      if (isFinite(e.st) && e.wind > 0) e.st = Math.max(e.st, e.wind);
      e._wuS = false;
    }
  }
  function crack(e, c, drop) {
    c.q = false;
    if (e.dead || e.ice !== c || !(c.frz > 0 || c.brit > 0)) return;
    const p = live(c.by) ? c.by : null, bonus = Math.min(c.cb * 4, c.cb + 0.5 * drop) * c.crk;
    if (c.frz > 0) thaw(e, c);
    if (c.brit > 0) { c.brit = 0; c.numb = NUMB; }
    shardFx(e.x, e.y - 4, e.r, 7, 0.26);
    G.particles(e.x, e.y - 4, 4, '#d6fff2', 160, 0.35, 2);
    sfx('gun_coldsnap_crack', { p });
    G.damageEnemy(e, bonus, p);
  }
  G.enemyDt = (e, dt) => {
    const c = e.ice; if (!c) return dt;
    const drop = c.hp - e.hp - c.own; c.hp = e.hp; c.own = 0;
    if ((c.frz > 0 || c.brit > 0) && drop >= HARD && !c.q) { c.q = true; G.after(0, () => crack(e, c, drop)); }
    if (c.frz > 0) { c.frz -= dt; if (c.frz <= 0 || away(e)) thaw(e, c); }
    if (c.brit > 0) { c.brit -= dt; if (c.brit <= 0) { c.brit = 0; c.numb = NUMB; c.f = Math.min(c.f, 0.6); } }
    if (c.blowT > 0) c.blowT -= dt; else if (!(c.frz > 0)) c.f = Math.max(0, c.f - dt * 0.6);
    if (c.numb > 0) c.numb -= dt;
    if (c.thaw > 0) c.thaw -= dt;
    if (!(c.f > 0) && !(c.frz > 0) && !(c.brit > 0) && !(c.numb > 0) && !(c.thaw > 0) && !c.q) { e.ice = null; return dt; }
    if (away(e)) return dt;
    let k = 1 - 0.4 * c.f;
    if (c.frz > 0) k = 0.03;
    else if (c.thaw > 0) k = Math.min(k, 0.03 + 0.97 * (1 - c.thaw / THAW));
    else if (c.numb > 0) k = Math.max(k, 0.7);
    if (e.isBoss) k = Math.max(k, 0.8); else if (tough(e)) k = Math.max(k, 0.7);
    return clamp(k, 0.03, 1) * dt;
  };
  function chill(e, p, w, amt, dps) {
    let c = e.ice;
    if (!c) { c = e.ice = { f: 0, frz: 0, numb: 0, thaw: 0, brit: 0, blowT: 0, hp: e.hp, own: 0, by: p, cb: 0, crk: 1, q: false }; frostFx(e); }
    c.by = p; c.blowT = 0.2; c.cb = dps * 0.3; c.crk = w.crack || 1;
    const tg = tough(e);
    c.f = Math.min(c.numb > 0 ? 0.85 : 1, c.f + amt * (tg ? 0.5 : 1));
    if (c.f >= 1 && !(c.frz > 0) && !(c.brit > 0) && !(c.numb > 0) && !(c.thaw > 0)) {
      if (tg) c.brit = BRITTLE;
      else { c.frz = FREEZE * (w.frz || 1); e.vx *= 0.2; e.vy *= 0.2; }
      shardFx(e.x, e.y - 4, e.r, 5, 0.18);
      sfx('gun_coldsnap_freeze', { p });
    }
  }
  // Angular shards flying out of a monster (freeze, crack). A handful of short lines, no glow.
  function shardFx(x, y, r, n, dur) {
    const a0 = Math.random() * TAU;
    G.fx.push({ t: 0, dur, draw(ctx, k) {
      ctx.globalAlpha = 1 - k; ctx.lineCap = 'butt'; ctx.strokeStyle = '#d6fff2'; ctx.lineWidth = 1.6; ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const a = a0 + i * TAU / n + (i % 2) * 0.3, d = r * (0.8 + 0.9 * k) + i % 3 * 2, L = 3 + (i % 3) * 1.5;
        ctx.moveTo(x + Math.cos(a) * d, y + Math.sin(a) * d); ctx.lineTo(x + Math.cos(a) * (d + L), y + Math.sin(a) * (d + L));
      }
      ctx.stroke();
    } });
  }
  // Frost on one monster, drawn over it while it lasts: rime ticks on the rim while slowed, a clear faceted shell while
  // frozen (thin enough to see a wind-up through), a ring of shards on a brittle tough one. Ends itself when the frost is gone.
  function frostFx(e) {
    const sd = (e.seed || 1) * 7.3;
    G.fx.push({ t: 0, dur: 1e6, draw(ctx) {
      const c = e.ice; if (!c || e.dead) { this.t = this.dur; return; }
      if (away(e)) return;
      const x = e.x, y = e.y - (e.isBoss ? 0 : 4), R = e.r * 1.12;
      ctx.lineCap = 'butt';
      const shell = c.frz > 0 ? 1 : c.thaw > 0 ? c.thaw / THAW : 0;
      if (shell > 0) {
        ctx.beginPath();
        for (let i = 0; i < 7; i++) { const a = sd + i * TAU / 7, q = R * (1.04 + 0.16 * Math.sin(sd * 3 + i * 2.3)); ctx[i ? 'lineTo' : 'moveTo'](x + Math.cos(a) * q, y + Math.sin(a) * q); }
        ctx.closePath();
        ctx.globalAlpha = shell; ctx.fillStyle = 'rgba(200,246,236,0.34)'; ctx.fill();
        ctx.strokeStyle = 'rgba(232,255,249,0.95)'; ctx.lineWidth = 2; ctx.stroke();
        ctx.strokeStyle = 'rgba(255,255,255,0.6)'; ctx.lineWidth = 1.2; ctx.beginPath();   // two inner facets and a lit edge
        const v = (i, s = 1) => { const a = sd + i * TAU / 7; return [x + Math.cos(a) * R * s, y + Math.sin(a) * R * s]; };
        ctx.moveTo(...v(0, 0.95)); ctx.lineTo(...v(3, 0.3)); ctx.lineTo(...v(5, 0.95)); ctx.moveTo(...v(3, 0.3)); ctx.lineTo(...v(2, 0.95));
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
      const n = shell > 0 ? 0 : c.brit > 0 ? 8 : Math.ceil(c.f * 6);
      if (n > 0) {
        ctx.strokeStyle = c.brit > 0 ? 'rgba(226,255,247,0.95)' : 'rgba(214,255,242,0.8)'; ctx.lineWidth = c.brit > 0 ? 2.4 : 1.9; ctx.beginPath();
        for (let i = 0; i < n; i++) { const a = sd + i * TAU / n, L = 3 + (i % 2) * 2; ctx.moveTo(x + Math.cos(a) * R, y + Math.sin(a) * R); ctx.lineTo(x + Math.cos(a + 0.25) * (R + L), y + Math.sin(a + 0.25) * (R + L)); }
        ctx.stroke();
      }
    } });
  }
  const FLAKES = 44;
  W.coldsnap = {
    name: 'Cold Snap', desc: 'Short, wide freezing breath. Frozen monsters crack under the next hard hit.',
    rate: 10, dmg: 88, speed: 135, spread: 0.5, count: 1, size: 0, life: 1, heat: 0.3, pierce: 0,
    color: '#d6fff2', sfx: 'gun_coldsnap', from: 3,
    hold(p, w, dmg, dt, held) {
      const s = st(p), T = rt();
      if (!(T - (s.lt || -9) < 0.15)) { s.blow = 0; s.on = false; s.acc = 0; s.fa = 0; s.fl = s.fl || []; }
      s.lt = T;
      s.on = !!held;
      s.blow = held ? Math.min(1, (s.blow || 0) + dt * 9) : Math.max(0, (s.blow || 0) - dt * 6);
      const m = gunMuzzle(p, 'coldsnap'), range = w.speed, half = w.spread + 0.08 * Math.max(0, w.count - 1 + p.stats.proj);
      for (const f of s.fl) if (f.l > 0) {                                // the breath: a small pool of flakes, reused
        f.l -= dt; f.x += f.vx * dt; f.y += f.vy * dt; f.r += f.w * dt; f.vx *= 1 - dt * 2.2; f.vy *= 1 - dt * 2.2;
        if (G.inObstacle(f.x, f.y, 0)) f.l = 0;
      }
      if (!held) return;
      G.addHeat(p, w.heat * dt); drive();
      sfx('gun_coldsnap', { p });
      s.fa = (s.fa || 0) + dt * 105 * s.blow;
      while (s.fa >= 1) {
        s.fa -= 1;
        let f = s.fl.find((q) => !(q.l > 0)); if (!f) { if (s.fl.length >= FLAKES) break; f = {}; s.fl.push(f); }
        const a = p.aim + rand(-half, half) * 0.9, sp = range * rand(2.3, 3.4);
        f.x = m.x + Math.cos(a) * 4; f.y = m.y + Math.sin(a) * 4; f.vx = Math.cos(a) * sp; f.vy = Math.sin(a) * sp;
        f.L = f.l = rand(0.24, 0.34); f.r = rand(0, TAU); f.w = rand(-9, 9); f.s = rand(2.8, 6.2);
      }
      const tickIv = 1 / (w.rate * p.stats.fire);
      s.acc = (s.acc || 0) + dt; let guard = 0;
      while (s.acc >= tickIv && guard++ < 4) {
        s.acc -= tickIv;
        const vb = { dmg: dmg / this.rate * (0.4 + 0.6 * s.blow), x: m.x, y: m.y, vx: Math.cos(p.aim), vy: Math.sin(p.aim), size: range, color: this.color, owner: p };
        if (G.emit) G.emit(p, 'fire', vb);
        for (const e of (G.enemies || []).slice()) {
          if (away(e)) continue;
          const dx = e.x - m.x, dy = e.y - m.y, d = Math.hypot(dx, dy);
          if (d - e.r > range) continue;
          if (Math.abs(angDiff(p.aim, Math.atan2(dy, dx))) > half + Math.atan2(e.r, Math.max(d, 1))) continue;
          if (d > e.r && !clearLine(m.x, m.y, e.x, e.y)) continue;
          G.damageEnemy(e, vb.dmg, p);
          if (e.dead) continue;
          if (e.ice) e.ice.own += vb.dmg;
          chill(e, p, w, 0.125 * (0.4 + 0.6 * s.blow), dmg);
        }
      }
    },
    // Blades of cold air with a ragged front, thickest at the nozzle, and angular ice flying in them. Never round, never fog.
    drawHeld(ctx, p, t) {
      const s = st(p); if (p.oh || !s.fl || !(rt() - (s.lt || -9) < 0.15)) return;
      const w = p.w || this, m = up(gunMuzzle(p, 'coldsnap')), b = s.blow || 0;
      if (b > 0.05) {
        const range = (w.speed || this.speed) * (0.35 + 0.65 * b), half = (w.spread || this.spread) * 0.95, N = 7;
        const g = ctx.createRadialGradient(m.x, m.y, 2, m.x, m.y, range);
        g.addColorStop(0, 'rgba(226,255,247,0.62)'); g.addColorStop(0.4, 'rgba(196,244,232,0.3)'); g.addColorStop(1, 'rgba(180,236,226,0.03)');
        ctx.fillStyle = g;
        for (let i = 0; i < N; i++) {                                      // each blade breathes on its own beat, so the front never stands still
          const a = p.aim + (i / (N - 1) - 0.5) * 2 * half * 0.86, wd = half / N * (1.5 + 0.35 * Math.sin(t * 13 + i * 2.4)), R = range * (0.82 + 0.18 * Math.sin(t * 17 + i * 1.9));
          ctx.beginPath(); ctx.moveTo(m.x, m.y); ctx.lineTo(m.x + Math.cos(a - wd) * R * 0.8, m.y + Math.sin(a - wd) * R * 0.8);
          ctx.lineTo(m.x + Math.cos(a) * R, m.y + Math.sin(a) * R); ctx.lineTo(m.x + Math.cos(a + wd) * R * 0.8, m.y + Math.sin(a + wd) * R * 0.8); ctx.closePath(); ctx.fill();
        }
      }
      ctx.lineCap = 'butt';
      for (const f of s.fl) {
        if (!(f.l > 0)) continue;
        const k = f.l / f.L, x = f.x, y = f.y - HAND, ca = Math.cos(f.r), sa = Math.sin(f.r), L = f.s * (0.95 + 0.4 * (1 - k)), W2 = f.s * 0.5;
        ctx.globalAlpha = Math.min(1, k * 2.2);
        seg(ctx, x, y, x - f.vx * 0.045, y - f.vy * 0.045, f.s * 0.3, 'rgba(214,255,242,0.4)');       // the streak behind it
        ctx.fillStyle = f.s > 4.6 ? '#ffffff' : '#d6fff2';
        ctx.beginPath(); ctx.moveTo(x + ca * L, y + sa * L); ctx.lineTo(x - sa * W2, y + ca * W2); ctx.lineTo(x - ca * L * 0.7, y - sa * L * 0.7); ctx.lineTo(x + sa * W2, y - ca * W2); ctx.closePath(); ctx.fill();
      }
      ctx.globalAlpha = 1;
    },
  };
  // Shorten a polyline to `len` along its length (null = full).
  function cutPath(pts, len) {
    if (len == null) return pts;
    const out = [pts[0]]; let acc = 0;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i], L = Math.hypot(b.x - a.x, b.y - a.y);
      if (acc + L >= len) { const k = (len - acc) / (L || 1); out.push({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k }); return out; }
      out.push(b); acc += L;
    }
    return out;
  }
})();
