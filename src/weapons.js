// NUTS & BOLTZ — weapons. Fills G.WEAPONS (mutated in place: core holds the reference).
//
// Every gun is a sidegrade: roughly 85–125 single-target DPS at Mk I.
// Firing stats `w` = { rate, dmg, speed, spread, count, size, life, pierce, explode, heat, home, bounce }
// are rebuilt by core from the def (dmg scaled by grade) and then mutated by traits. Guns may also read
// extra trait-only fields on `w` (spinUp, chargeMul, splitNock, fanEvery, chains, chainKeep, burst,
// beatBonus, shells, rampMul, prism, kb) — all optional, all default to "off".
//
// Non-obvious field meanings:
//   stormcoil.speed = arc range (px);  lumen.speed = beam length (px), lumen.dmg = DPS, lumen.rate = ticks/s,
//   lumen.size = beam width, lumen.heat = heat per second;  longbow.dmg = full-charge damage,
//   longbow.rate = draws per second (scales charge time);  pulsar.rate = bursts per second.
//
// Also exposes G.wfx = { ray, clearLine, alongPath, zap, col } for items.js alt-fires.
// Each gun has its own colour and shot shape (LOOK below); see 'shot looks'.
(() => {
  'use strict';
  const G = window.G;
  const TAU = Math.PI * 2;
  const rand = (a, b) => a + Math.random() * (b - a);
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const sfx = (n) => { if (G.sfx) G.sfx(n); };
  const now = () => (G.S ? G.S.t : performance.now() / 1000);
  const angDiff = (a, b) => { let d = (b - a) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; };
  const st = (p) => p.wst || (p.wst = {});

  // ---------------------------------------------------------------- shared helpers
  const muzzle = (p, fwd = 16, side = 0) => ({
    x: p.x + Math.cos(p.aim) * fwd - Math.sin(p.aim) * side,
    y: p.y + Math.sin(p.aim) * fwd + Math.cos(p.aim) * side,
  });
  const flash = (m, c, n = 3) => G.particles(m.x, m.y, n, c, 90, 0.07, 5);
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
  function crackle(ctx, x, y, c, t) {                                       // overclock sparks, drawn not spawned
    ctx.fillStyle = c;
    for (let i = 0; i < 3; i++) { const a = t * 41 + i * 2.1, r = 4 + (t * 97 + i * 13) % 6; ctx.fillRect(x + Math.cos(a) * r - 1, y + Math.sin(a) * r - 1, 2, 2); }
  }
  const LOOK = {
    // Pulse Carbine: short squared-off bolt.
    bolt(ctx, b) {
      const [ux, uy] = dirOf(b), c = gcol(b), h = hotOf(b), x = b.x, y = b.y - lift(b), L = 16 * (1 + 0.45 * h), w = b.size;
      ctx.lineCap = 'butt';
      seg(ctx, x, y, x - ux * L * 1.7, y - uy * L * 1.7, w * 2.4, G.hexA(c, 0.25));
      ctx.globalCompositeOperation = 'source-over';    // solid body: true gun colour, not washed out by the floor
      seg(ctx, x, y, x - ux * L, y - uy * L, w * 1.3, c);
      seg(ctx, x - ux * 2, y - uy * 2, x - ux * L * 0.6, y - uy * L * 0.6, w * 0.5, coreOf(b));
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
      const [ux, uy] = dirOf(b), c = gcol(b), h = hotOf(b), x = b.x, y = b.y - lift(b), L = 24 * (1 + 0.4 * h);
      ctx.lineCap = 'butt';
      seg(ctx, x, y, x - ux * L, y - uy * L, 3.4, G.hexA(c, 0.3));
      ctx.globalCompositeOperation = 'source-over';    // solid body: true gun colour, not washed out by the floor
      seg(ctx, x, y, x - ux * L * 0.85, y - uy * L * 0.85, 1.7, c);
      seg(ctx, x, y, x - ux * 8, y - uy * 8, 0.8, coreOf(b));
      if (b.hl === 2) crackle(ctx, x - ux * L, y - uy * L, c, b.t);
    },
    // Arc Longbow: a real arrow (head, shaft, fletching) with a long fading trail.
    arrow(ctx, b) {
      const [ux, uy] = dirOf(b), c = gcol(b), h = hotOf(b), x = b.x, y = b.y - lift(b), nx = -uy, ny = ux;
      const L = b.full ? 30 : 22, T = L * (1.6 + 0.8 * h), s = b.full ? 1.25 : 1;
      ctx.lineCap = 'round';
      seg(ctx, x - ux * L, y - uy * L, x - ux * (L + T), y - uy * (L + T), 3, G.hexA(c, 0.12));
      seg(ctx, x - ux * L, y - uy * L, x - ux * (L + T * 0.5), y - uy * (L + T * 0.5), 2.2, G.hexA(c, 0.3));
      ctx.globalCompositeOperation = 'source-over';    // solid body: true gun colour, not washed out by the floor
      seg(ctx, x, y, x - ux * L, y - uy * L, 2.4 * s, c);                  // shaft
      seg(ctx, x, y, x - ux * L * 0.7, y - uy * L * 0.7, 0.9 * s, coreOf(b));
      ctx.fillStyle = c; ctx.beginPath();                                   // head
      ctx.moveTo(x + ux * 7 * s, y + uy * 7 * s);
      ctx.lineTo(x - ux * 2 + nx * 4.5 * s, y - uy * 2 + ny * 4.5 * s);
      ctx.lineTo(x - ux * 2 - nx * 4.5 * s, y - uy * 2 - ny * 4.5 * s);
      ctx.closePath(); ctx.fill();
      const fx = x - ux * L, fy = y - uy * L;                               // fletching
      ctx.lineCap = 'butt';
      for (const sd of [1, -1]) seg(ctx, fx + ux * 6, fy + uy * 6, fx - ux * 1 + nx * 5 * sd * s, fy - uy * 1 + ny * 5 * sd * s, 1.8, c);
      if (b.hl === 2) crackle(ctx, x, y, '#ffffff', b.t);
    },
    // Twin Vipers: curved fang, bowed toward the pistol it came from.
    fang(ctx, b) {
      const [ux, uy] = dirOf(b), c = gcol(b), h = hotOf(b), x = b.x, y = b.y - lift(b), sd = b.side || 1;
      const nx = -uy * sd, ny = ux * sd, L = 19 * (1 + 0.3 * h), mx = x - ux * L * 0.5, my = y - uy * L * 0.5, tx = x - ux * L, ty = y - uy * L;
      seg(ctx, tx, ty, tx - ux * L, ty - uy * L, 2.4, G.hexA(c, 0.22 + 0.15 * h));
      ctx.globalCompositeOperation = 'source-over';    // solid body: true gun colour, not washed out by the floor
      ctx.fillStyle = c; ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(mx + nx * 11, my + ny * 11, tx, ty);
      ctx.quadraticCurveTo(mx + nx * 3, my + ny * 3, x, y);
      ctx.fill();
      ctx.strokeStyle = coreOf(b); ctx.lineWidth = 0.9; ctx.beginPath();
      ctx.moveTo(x, y); ctx.quadraticCurveTo(mx + nx * 8.5, my + ny * 8.5, tx, ty); ctx.stroke();
      if (b.hl === 2) crackle(ctx, mx, my, c, b.t);
    },
    // Pulsar: a travelling pulse — three nested arcs ")))" with a thin tail.
    pulse(ctx, b) {
      const [ux, uy] = dirOf(b), c = gcol(b), h = hotOf(b), x = b.x, y = b.y - lift(b), a = Math.atan2(uy, ux);
      const n = 3 + (b.beat ? 1 : 0);
      ctx.lineCap = 'round';
      seg(ctx, x - ux * 6, y - uy * 6, x - ux * (22 + 10 * h), y - uy * (22 + 10 * h), 1.4, G.hexA(c, 0.4));
      ctx.globalCompositeOperation = 'source-over';    // solid body: true gun colour, not washed out by the floor
      for (let k = n - 1; k >= 0; k--) {
        const cx = x - ux * (7 + k * 5), cy = y - uy * (7 + k * 5);
        ctx.strokeStyle = k === 0 ? c : G.hexA(c, 0.75 - k * 0.18); ctx.lineWidth = k === 0 ? 2.6 : 1.8;
        ctx.beginPath(); ctx.arc(cx, cy, 7, a - 0.85, a + 0.85); ctx.stroke();
      }
      ctx.strokeStyle = coreOf(b); ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(x - ux * 7, y - uy * 7, 7, a - 0.5, a + 0.5); ctx.stroke();
      if (b.hl === 2) crackle(ctx, x, y, c, b.t);
    },
    // Hail Revolver: tumbling capsule shell with a lit fuse; the band flashes just before it blows.
    shell(ctx, b) {
      const c = gcol(b), x = b.x, y = b.y - lift(b), s = b.size / 5, blink = b.life < 0.25 && Math.floor(b.life * 30) % 2 === 0;
      const [ux, uy, sp] = dirOf(b);
      ctx.lineCap = 'round';
      seg(ctx, x, y, x - ux * sp * 0.03, y - uy * sp * 0.03, 3 * s, G.hexA(c, 0.18 + 0.12 * hotOf(b)));
      ctx.translate(x, y); ctx.rotate(b.spin || 0);
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = blink ? c : '#2b0c08'; ctx.strokeStyle = c; ctx.lineWidth = 1.8;
      ctx.beginPath(); ctx.moveTo(-6 * s, -3.2 * s); ctx.lineTo(4 * s, -3.2 * s); ctx.arc(4 * s, 0, 3.2 * s, -Math.PI / 2, Math.PI / 2);
      ctx.lineTo(-6 * s, 3.2 * s); ctx.closePath(); ctx.fill(); ctx.stroke();
      seg(ctx, -1 * s, -3 * s, -1 * s, 3 * s, 1.6, blink ? '#ffffff' : coreOf(b));   // band
      seg(ctx, -6 * s, 0, -9.5 * s, 0, 1.2, '#ffcf8a');                             // fuse
      const f = 1 + 0.6 * Math.sin(b.t * 60);
      ctx.fillStyle = '#ffffff'; ctx.fillRect(-10.5 * s - f, -f, 2 * f, 2 * f);     // fuse spark
      if (b.hl === 2) crackle(ctx, 0, 0, c, b.t);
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
  // Make a player shot in a gun's look. Adds hit sparks in the gun colour; emits fire hooks if asked.
  function mk(p, x, y, a, sp, dmg, o, look, c, emit) {
    const prev = o.onHit;
    o.color = c; o.draw = LOOK[look];
    o.onHit = (b, e) => { G.particles(b.x, b.y, 3, gcol(b), 150, 0.18, 2.2); if (prev) prev(b, e); };
    const b = G.pShot(p, x, y, a, sp, dmg, o);
    if (!b) return b;
    b.gc = c; b.hl = heatLv(p);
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
    color: '#4dffd2', sfx: 'shoot_carbine',
    fire(p, w, dmg) {                                                       // same pattern as core's default shot
      const n = Math.max(1, w.count + p.stats.proj), total = n > 1 ? Math.max(w.spread, 0.09 * (n - 1)) : 0;
      const m = muzzle(p, 16), c = this.color, out = [];
      for (let i = 0; i < n; i++) {
        const a = p.aim + (n > 1 ? -total / 2 + total * i / (n - 1) : 0) + rand(-1, 1) * (n > 1 ? w.spread * 0.12 : w.spread / 2);
        out.push(mk(p, m.x, m.y, a, w.speed * rand(0.93, 1.05), dmg, shotOpts(p, w, {}), 'bolt', c));
      }
      flash(m, c, 2);
      if (w.dmg * n > 45) G.shake(2);
      return out;
    },
  };

  // ================================================================ 2. Breacher (pump shotgun)
  // Heavy pellet cone with a pump rhythm; the muzzle blast swats bullets right in front of you.
  W.breacher = {
    name: 'Breacher', desc: 'Pump shotgun. Point-blank blast swats bullets.',
    rate: 1.35, dmg: 10, speed: 900, spread: 0.36, count: 9, size: 3.2, life: 0.5, heat: 0.16,
    color: '#ff9a2e', sfx: 'shoot_scatter',
    fire(p, w, dmg) {
      const n = Math.max(1, w.count + p.stats.proj * 2), c = this.color, m = muzzle(p, 18), out = [];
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
      const blast = muzzle(p, 44);
      G.clearBullets(blast.x, blast.y, 34);
      flash(m, c, 8); G.shake(3); blastFx(m, p.aim, w.spread, c);
      p.vx -= Math.cos(p.aim) * 60; p.vy -= Math.sin(p.aim) * 60;         // recoil
      G.after(0.3, () => { sfx('dash2'); G.particles(p.x, p.y, 2, c, 120, 0.5, 2.5); }); // pump + shell
      return out;
    },
  };

  // ================================================================ 3. Torrent (spin-up minigun)
  W.torrent = {
    name: 'Torrent', desc: 'Spins up the longer you hold. Shreds at full tilt.',
    rate: 14, dmg: 6.5, speed: 1000, spread: 0.07, count: 1, size: 2.4, life: 0.8, heat: 0.017,
    color: '#3d9bff', sfx: 'shoot_needle',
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
      const m = muzzle(p, 18, (s.barrel - 1) * 3);
      for (let i = 0; i < n; i++) {
        const a = p.aim + (i - (n - 1) / 2) * 0.07 + rand(-1, 1) * w.spread * (0.5 + 0.5 * (s.spin || 0));
        out.push(mk(p, m.x, m.y, a, w.speed * rand(0.95, 1.05), dmg, shotOpts(p, w, {}), 'needle', c));
      }
      flash(m, c, 1);
      return out;
    },
    drawHeld(ctx, p) {
      const s = st(p); if (!(s.spin > 0.05) || now() - (s.lastShot || 0) > 0.3) return;
      const m = muzzle(p, 18), r = 5 + 7 * s.spin, spr = G.glow(this.color, r);
      ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = 0.35 + 0.5 * s.spin;
      ctx.drawImage(spr, m.x - 3 * r, m.y - 3 * r, 6 * r, 6 * r);
    },
  };

  // ================================================================ 4. Arc Longbow (charge, hold)
  // Hold to draw, release to loose. Full draw pierces; releasing right as it peaks is a "perfect" shot.
  W.longbow = {
    name: 'Arc Longbow', desc: 'Hold to draw, release to loose. Time the peak.',
    rate: 1.15, dmg: 100, speed: 1500, spread: 0, count: 1, size: 4, life: 0.9, heat: 0.14, pierce: 1,
    color: '#ff5fd0', sfx: 'shoot_rail',
    hold(p, w, dmg, dt, held) {
      const s = st(p);
      if (p.dashT > 0) return;                                            // dashing pauses the draw
      const drawT = 0.75 * (this.rate / w.rate) / (p.stats.fire * (w.chargeMul || 1));
      if (held && p.fireCd <= 0) {
        const was = s.charge || 0;
        s.charge = Math.min(1, was + dt / drawT);
        if (s.charge >= 1 && was < 1) { s.peakT = now(); sfx('flow_up'); G.particles(p.x, p.y, 8, '#ffffff', 120, 0.25, 2); }
        return;
      }
      if (held || !(s.charge > 0)) return;
      const c = s.charge; s.charge = 0;
      if (c < 0.2) return;                                                 // too light a tap: no shot
      const full = c >= 1, perfect = full && now() - (s.peakT || 0) < 0.28;
      const k = (0.25 + 0.75 * Math.pow(c, 1.5)) * (perfect ? 1.2 : 1);
      const n = Math.max(1, w.count + p.stats.proj), m = muzzle(p, 18), clr = this.color;
      const o = () => shotOpts(p, w, { size: w.size * (full ? 1.4 : 1), pierce: (w.pierce || 0) + p.stats.pierce + (full ? 2 : 0) });
      const dress = (b) => { if (b) { b.full = full; if (perfect) b.hl = 2; } return b; };
      const fan = (w.splitNock && full) ? [-0.12, 0.12] : [];
      for (let i = 0; i < n; i++) dress(mk(p, m.x, m.y, p.aim + (i - (n - 1) / 2) * 0.08, w.speed * (0.6 + 0.4 * c), dmg * k, o(), 'arrow', clr, true));
      for (const da of fan) dress(mk(p, m.x, m.y, p.aim + da, w.speed * 0.9, dmg * k * 0.5, Object.assign(o(), { size: w.size }), 'arrow', clr, true));
      G.addHeat(p, w.heat * (0.4 + 0.6 * c));
      p.fireCd = 0.25; p.sinceFire = 0;
      flash(m, clr, full ? 10 : 4); if (perfect) flash(m, '#ffffff', 6); G.shake(full ? 4 : 1); sfx('shoot_rail');
      if (perfect) G.text(p.x, p.y - 26, 'PERFECT', '#ffffff');
    },
    drawHeld(ctx, p) {
      const s = st(p), c = s.charge || 0; if (c <= 0 || p.oh) return;
      const full = c >= 1, peak = full && now() - (s.peakT || 0) < 0.28;
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = peak ? '#ffffff' : G.hexA(this.color, 0.85); ctx.lineWidth = peak ? 3.5 : 2.5;
      ctx.beginPath(); ctx.arc(p.x, p.y, 22, p.aim - Math.PI * c, p.aim + Math.PI * c); ctx.stroke();
      // aim line tightens as the draw fills
      const m = muzzle(p, 20), L = 90 + 160 * c;
      ctx.strokeStyle = G.hexA(this.color, 0.15 + 0.35 * c); ctx.lineWidth = 1 + c * 1.5; ctx.setLineDash([6, 8]);
      ctx.beginPath(); ctx.moveTo(m.x, m.y); ctx.lineTo(m.x + Math.cos(p.aim) * L, m.y + Math.sin(p.aim) * L); ctx.stroke();
      if (full) { const r = peak ? 9 : 6, spr = G.glow(peak ? '#ffffff' : this.color, r); ctx.drawImage(spr, m.x - 3 * r, m.y - 3 * r, 6 * r, 6 * r); }
    },
  };

  // ================================================================ 5. Twin Vipers (alternating pistols)
  W.twinfang = {
    name: 'Twin Vipers', desc: 'Two pistols, left-right-left. Shots cross on target.',
    rate: 10, dmg: 11, speed: 1050, spread: 0.035, count: 1, size: 2.8, life: 1, heat: 0.045,
    color: '#8dff3d', sfx: 'shoot_carbine',
    fire(p, w, dmg) {
      const s = st(p); s.side = s.side ? 0 : 1; s.n = (s.n || 0) + 1;
      const side = s.side ? 9 : -9, m = muzzle(p, 16, side), c = this.color;
      const fang = (b, hot) => { if (b) { b.side = s.side ? -1 : 1; if (hot) b.hl = Math.max(b.hl, 1); } return b; };
      // converge on a point ahead, so the two streams cross where you aim
      const tx = p.x + Math.cos(p.aim) * 280, ty = p.y + Math.sin(p.aim) * 280;
      const base = Math.atan2(ty - m.y, tx - m.x);
      const n = Math.max(1, w.count + p.stats.proj), out = [];
      for (let i = 0; i < n; i++) out.push(fang(mk(p, m.x, m.y, base + (i - (n - 1) / 2) * 0.08 + rand(-1, 1) * w.spread, w.speed, dmg, shotOpts(p, w, {}), 'fang', c)));
      if (w.fanEvery && s.n % w.fanEvery === 0) {                          // Fanned Hammer trait
        for (let i = -2; i <= 2; i++) if (i) out.push(fang(mk(p, m.x, m.y, p.aim + i * 0.12, w.speed, dmg * 0.8, shotOpts(p, w, {}), 'fang', c), true));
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
    color: '#a86bff', sfx: 'shoot_needle',
    fire(p, w, dmg) {
      const m = muzzle(p, 16), c = this.color, range = w.speed, hl = heatLv(p);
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
        zap(m.x, m.y, m.x + Math.cos(p.aim) * 60, m.y + Math.sin(p.aim) * 60, c, 1.5, 0.08, { branches: 1, core: zo.core });
        return [b];
      }
      const jumps = 2 + (w.chains || 0) + (w.bounce || 0), keep = w.chainKeep || 0.7;
      for (const first of pick) {
        const vb = { dmg, x: first.x, y: first.y, vx: 0, vy: 0, size: 3, color: c, owner: p };
        if (G.emit) G.emit(p, 'fire', vb);                                 // crits etc. apply to the arc
        zap(m.x, m.y, first.x, first.y, c, zw, 0.14, zo);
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
      for (let i = 0; i < spare; i++) { zap(m.x, m.y, pick[0].x, pick[0].y, c, 1.6, 0.14, zo); G.damageEnemy(pick[0], dmg * 0.6, p); }
      flash(m, c, 3);
      return [];
    },
    drawHeld(ctx, p, t) {
      if (p.sinceFire > 0.4) return;
      const m = muzzle(p, 16), r = 5 + Math.sin(t * 40) * 1.5, spr = G.glow(this.color, r);
      ctx.globalCompositeOperation = 'lighter'; ctx.drawImage(spr, m.x - 3 * r, m.y - 3 * r, 6 * r, 6 * r);
    },
  };

  // ================================================================ 7. Pulsar (burst rifle, rhythm)
  // Holding fires bursts on cadence. Pressing again right as it's ready lands "on the beat":
  // each consecutive beat adds +10% damage (max +30%). A slightly early press is buffered.
  W.pulsar = {
    name: 'Pulsar', desc: 'Three-round bursts. Tap on the beat for bonus damage.',
    rate: 2.2, dmg: 14, speed: 1150, spread: 0.025, count: 1, size: 3, life: 1, heat: 0.09,
    color: '#ffe23d', sfx: 'shoot_carbine',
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
        G.after(i * 0.055, () => {
          if (p.downed) return;
          const m = muzzle(p, 18);
          const b = mk(p, m.x, m.y, p.aim + rand(-1, 1) * w.spread, w.speed, dmg * bonus, shotOpts(p, w, {}), 'pulse', c, false);
          if (b && onBeat) { b.beat = true; b.hl = Math.max(b.hl, 1); }
          if (b && G.emit) G.emit(p, 'fire', b);
          flash(m, onBeat ? '#ffffff' : c, 2); sfx('shoot_carbine');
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
    rate: 3.4, dmg: 42, speed: 560, spread: 0.05, count: 1, size: 5, life: 0.85, heat: 0.08, explode: 62,
    color: '#ff4a38', sfx: 'shoot_lobber',
    fire(p, w, dmg) {
      const s = st(p), max = w.shells || 6, t = now();
      if (s.shells === undefined || t - (s.last || 0) > 1.4) s.shells = max;  // idle: cylinder refills
      s.last = t; s.shells--;
      const m = muzzle(p, 18), c = this.color, n = Math.max(1, w.count + p.stats.proj), out = [];
      for (let i = 0; i < n; i++) {
        out.push(mk(p, m.x, m.y, p.aim + (i - (n - 1) / 2) * 0.14 + rand(-1, 1) * w.spread, w.speed * rand(0.92, 1.05), dmg, shotOpts(p, w, {
          bounce: (w.bounce || 0) + 2, explode: w.explode || 62,
          tick: (b, dt) => { const k = 1 - 1.5 * dt; b.vx *= k; b.vy *= k; b.spin = (b.spin || 0) + dt * 18; },
        }), 'shell', c));
      }
      flash(m, c, 5); G.shake(2);
      if (s.shells <= 0) {                                                 // reload
        s.shells = max; p.fireCd = 0.85 / p.stats.fire; s.reloadT = t;
        G.after(0.4, () => sfx('dash2'));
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
    color: '#ffffff', sfx: 'shoot_needle',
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
      const m = muzzle(p, 16), beams = [{ a: aim, k: thick }];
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
        if (s.ticks % 3 === 0) sfx('shoot_needle');
      }
    },
    // Thick white beam with ripples running down it; ramp thickens it, Flow/overclock heat the edges.
    drawHeld(ctx, p, t) {
      const s = st(p); if (!s.firing || !s.beams || p.oh) return;
      const r = s.ramp || 0, c = this.color, h = heatLv(p);
      ctx.globalCompositeOperation = 'lighter'; ctx.lineCap = 'butt'; ctx.lineJoin = 'round';
      const line = (pts, lw, cc) => { ctx.strokeStyle = cc; ctx.lineWidth = lw; ctx.beginPath(); pts.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y))); ctx.stroke(); };
      for (const bm of s.beams) {
        const pts = cutPath(bm.pts, bm.cut);
        const wid = ((p.w && p.w.size) || 6) * (0.75 + 0.6 * r) * Math.min(1.6, bm.k);
        line(pts, wid * 2.6, G.hexA('#bcd4ff', 0.12 + 0.12 * r + 0.08 * h));
        line(pts, wid * 1.25, G.hexA(c, 0.55 + 0.25 * r));
        line(pts, wid * 0.45, '#ffffff');
        // ripples: thin bright bands sliding outward along the beam
        let acc = 0; const gap = 26, off = (t * (380 + 260 * r)) % gap;
        ctx.strokeStyle = G.hexA(c, 0.75); ctx.lineWidth = 2; ctx.beginPath();
        for (let i = 1; i < pts.length; i++) {
          const q0 = pts[i - 1], q1 = pts[i], L = Math.hypot(q1.x - q0.x, q1.y - q0.y) || 1, ux = (q1.x - q0.x) / L, uy = (q1.y - q0.y) / L;
          for (let d = (gap - (acc - off) % gap) % gap; d < L; d += gap) {
            const x = q0.x + ux * d, y = q0.y + uy * d, hw = wid * (1.05 + 0.25 * Math.sin((acc + d) * 0.3 - t * 20));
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
      const m = muzzle(p, 16), mr = 4 + 3 * r, spr = G.glow('#dfe8ff', mr);
      ctx.drawImage(spr, m.x - 3 * mr, m.y - 3 * mr, 6 * mr, 6 * mr);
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
