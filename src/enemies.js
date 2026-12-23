// LOOPBORN — enemies.js
// Regular enemy types, per-floor spawn pools and the three floor bosses.
// Registers into G.ENEMIES, G.POOLS and G.BOSSES (see src/CONTRACT.md).
(() => {
  'use strict';
  const G = window.G;
  G.ENEMIES = G.ENEMIES || {};
  G.POOLS = G.POOLS || [];
  G.BOSSES = G.BOSSES || [];

  const TAU = Math.PI * 2;
  const MAX_BULLETS = 350; // soft cap: patterns skip volleys past this

  // Enemy palette: warm / pink / magenta / gold so it never reads as player fire (cyan/mint).
  const C = {
    pink: '#ff5c8a',
    orange: '#ff8a3d',
    gold: '#ffd24a',
    magenta: '#ff4fd8',
    red: '#ff3d6e',
    ember: '#ff6a3d',
    rose: '#ff7ab8',
    violet: '#c77dff',
    amber: '#ffb03a',
    hot: '#ff4fa0',
    orchid: '#ff5ad1',
    pale: '#fff1b8',
    white: '#ffffff',
    leaf: '#4dffa6',
    glass: '#ffc35a',
  };

  // ------------------------------------------------------------------
  // Small helpers
  // ------------------------------------------------------------------
  const rnd = (a, b) => a + Math.random() * (b - a);
  const pick = (arr) => arr[(Math.random() * arr.length) | 0];
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  function aimAt(e, t) {
    t = t || G.target(e);
    return Math.atan2(t.y - e.y, t.x - e.x);
  }
  function distTo(e, t) {
    return Math.hypot(t.x - e.x, t.y - e.y);
  }
  // True if there is room for n more enemy bullets.
  function room(n) {
    return !G.ebul || G.ebul.length + n <= MAX_BULLETS;
  }
  function livePlayers() {
    const all = G.players || [];
    const up = all.filter((p) => !p.downed);
    return up.length ? up : all;
  }
  function nearestPlayerDist(x, y) {
    let d = Infinity;
    for (const p of G.players || []) d = Math.min(d, Math.hypot(p.x - x, p.y - y));
    return d;
  }
  // Shortest-path angle interpolation.
  function lerpAng(a, b, k) {
    const d = ((((b - a + Math.PI) % TAU) + TAU) % TAU) - Math.PI;
    return a + d * k;
  }
  // Clamp a point to the play interior with a margin.
  function inside(x, y, m) {
    return {
      x: clamp(x, G.T + m, G.W - G.T - m),
      y: clamp(y, G.T + m, G.H - G.T - m),
    };
  }
  // Random free interior point, optionally away from players.
  function randPoint(margin, minPlayerDist) {
    minPlayerDist = minPlayerDist || 0;
    for (let i = 0; i < 14; i++) {
      const x = rnd(G.T + margin, G.W - G.T - margin);
      const y = rnd(G.T + margin, G.H - G.T - margin);
      if (G.inObstacle(x, y, margin)) continue;
      if (minPlayerDist && i < 10 && nearestPlayerDist(x, y) < minPlayerDist) continue;
      return { x, y };
    }
    return { x: G.W / 2, y: G.H / 2 };
  }

  // ------------------------------------------------------------------
  // Movement helpers (all work through e.vx/e.vy; core integrates)
  // ------------------------------------------------------------------
  function wander(e, dt, speed, minPlayerDist) {
    e.wt = (e.wt || 0) - dt;
    if (e.wx == null || e.wt <= 0 || e.hitWall || Math.hypot(e.wx - e.x, e.wy - e.y) < 16) {
      const p = randPoint(e.r + 20, minPlayerDist);
      e.wx = p.x;
      e.wy = p.y;
      e.wt = rnd(1.5, 3.5);
    }
    G.steer(e, e.wx, e.wy, speed, dt);
  }
  // Hold a preferred distance from the target, sliding sideways by `strafe` px.
  function keepRange(e, dt, want, speed, strafe) {
    const t = G.target(e);
    let dx = e.x - t.x;
    let dy = e.y - t.y;
    const d = Math.hypot(dx, dy) || 1;
    dx /= d;
    dy /= d;
    const s = strafe || 0;
    const p = inside(t.x + dx * want - dy * s, t.y + dy * want + dx * s, e.r + 6);
    G.steer(e, p.x, p.y, speed, dt);
  }
  function brake(e, dt, k) {
    const f = Math.exp(-(k || 6) * dt);
    e.vx *= f;
    e.vy *= f;
  }

  // Charger helpers shared by Lunger and Riptide.
  function startWind(e, wind, minLen, maxLen, over) {
    const t = G.target(e);
    const a = aimAt(e, t);
    const len = clamp(distTo(e, t) + over, minLen, maxLen);
    const p = inside(e.x + Math.cos(a) * len, e.y + Math.sin(a) * len, e.r + 4);
    const dx = p.x - e.x;
    const dy = p.y - e.y;
    const d = Math.hypot(dx, dy) || 1;
    e.tx = p.x;
    e.ty = p.y;
    e.dx = dx / d;
    e.dy = dy / d;
    e.face = Math.atan2(dy, dx);
    e.state = 'wind';
    e.st = wind;
    e.wind = wind;
  }
  // Moves along the dash; returns true on the frame it stops.
  function dashStep(e, dt, speed, maxT) {
    e.dt2 = (e.dt2 || 0) + dt;
    e.vx = e.dx * speed;
    e.vy = e.dy * speed;
    const ahead = (e.tx - e.x) * e.dx + (e.ty - e.y) * e.dy;
    if (ahead <= speed * dt || (e.hitWall && e.dt2 > 0.05) || e.dt2 > maxT) {
      e.vx = 0;
      e.vy = 0;
      e.dt2 = 0;
      return true;
    }
    return false;
  }

  // ------------------------------------------------------------------
  // Drawing helpers
  // ------------------------------------------------------------------
  // Additive glow sprite. Radius bucketed so the core sprite cache stays small.
  function glow(ctx, col, x, y, r, scale, alpha) {
    const R = Math.max(4, Math.round(r / 4) * 4);
    const spr = G.glow(col, R);
    const s = 3 * R * (scale || 1) * (r / R);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = alpha == null ? 1 : alpha;
    ctx.drawImage(spr, x - s, y - s, 2 * s, 2 * s);
    ctx.restore();
  }
  function polyPath(ctx, n, r, rot) {
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const a = rot + (i * TAU) / n;
      if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
      else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    ctx.closePath();
  }
  function starPath(ctx, n, ro, ri, rot) {
    ctx.beginPath();
    for (let i = 0; i < n * 2; i++) {
      const a = rot + (i * Math.PI) / n;
      const rr = i % 2 ? ri : ro;
      if (i === 0) ctx.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
      else ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
    }
    ctx.closePath();
  }
  function circlePath(ctx, x, y, r) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
  }
  // Neon fill + stroke of the current path. Solid white when flashing.
  function neon(ctx, flash, col, fillA, lw) {
    lw = lw || 2.5;
    if (flash) {
      ctx.fillStyle = C.white;
      ctx.fill();
      ctx.strokeStyle = C.white;
      ctx.lineWidth = lw;
      ctx.stroke();
      return;
    }
    ctx.fillStyle = G.hexA(col, fillA == null ? 0.22 : fillA);
    ctx.fill();
    ctx.strokeStyle = col;
    ctx.lineWidth = lw;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.lineWidth = lw * 0.4;
    ctx.stroke();
  }
  // Dash telegraph: dashed line that thickens as k goes 0 -> 1, plus a landing ring.
  function drawTele(ctx, x1, y1, x2, y2, k, col, w, t) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const a = (0.25 + 0.6 * k) * (0.8 + 0.2 * Math.sin(t * 30));
    ctx.strokeStyle = G.hexA(col, clamp(a, 0, 1));
    ctx.lineWidth = w * (0.2 + 0.8 * k);
    ctx.lineCap = 'round';
    ctx.setLineDash([14, 10]);
    ctx.lineDashOffset = -k * 90;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineWidth = 2;
    ctx.strokeStyle = G.hexA(col, clamp(a + 0.2, 0, 1));
    circlePath(ctx, x2, y2, w * 0.5 + (1 - k) * w);
    ctx.stroke();
    ctx.restore();
  }

  // ==================================================================
  // REGULAR ENEMIES
  // ==================================================================

  // --- Sporeling (floor 0/1): strafes at mid range, aimed 3-way fan. ---
  G.ENEMIES.sporeling = {
    name: 'Sporeling', hp: 30, r: 12, speed: 75, color: C.pink, bc: C.pink, echo: 2,
    init(e) {
      e.cd = rnd(0.9, 1.8);
      e.sd = e.seed % 2 < 1 ? 1 : -1;
      e.face = 0;
      e.pulse = 0;
    },
    update(e, dt, rate) {
      keepRange(e, dt, 210, 75, 70 * e.sd);
      if (e.hitWall) e.sd = -e.sd;
      e.face = lerpAng(e.face, aimAt(e), Math.min(1, dt * 6));
      if (e.pulse > 0) e.pulse -= dt;
      e.cd -= dt;
      if (e.cd <= 0) {
        e.cd = rnd(1.7, 2.1) / rate;
        const n = e.elite ? 5 : 3;
        if (room(n)) G.fan(e.x, e.y, aimAt(e), n, 0.22, 170, 7, C.pink);
        e.pulse = 0.25;
      }
    },
    draw(ctx, e) {
      const r = e.r, t = e.t || 0, f = e.flash > 0;
      glow(ctx, C.pink, e.x, e.y, r, 1 + Math.max(0, e.pulse || 0) * 2);
      ctx.save();
      ctx.translate(e.x, e.y);
      ctx.save();
      ctx.rotate(t * 1.6);
      for (let i = 0; i < 4; i++) {
        ctx.rotate(TAU / 4);
        ctx.beginPath();
        ctx.ellipse(r * 0.62, 0, r * 0.55, r * 0.3, 0, 0, TAU);
        neon(ctx, f, C.pink, 0.25, 2);
      }
      ctx.restore();
      circlePath(ctx, 0, 0, r * (0.36 + 0.05 * Math.sin(t * 6)));
      neon(ctx, f, C.gold, 0.6, 2);
      ctx.restore();
    },
  };

  // --- Thornspire (floor 0): slow turret, bursts of a rotating 2-arm spiral. ---
  G.ENEMIES.thornspire = {
    name: 'Thornspire', hp: 46, r: 15, speed: 25, color: C.orange, bc: C.orange, echo: 3,
    init(e) {
      e.cd = rnd(0.9, 1.9);
      e.state = 'idle';
      e.spin = (e.seed % 2 < 1 ? 1 : -1) * 2.3;
      e.a = 0;
      e.fire = 0;
      e.rot = Math.random() * TAU;
    },
    update(e, dt, rate) {
      wander(e, dt, 25);
      e.rot += dt * (e.state === 'burst' ? e.spin * 1.3 : 0.5 * Math.sign(e.spin));
      if (e.state === 'idle') {
        e.cd -= dt;
        if (e.cd <= 0) {
          e.state = 'burst';
          e.bt = 1.6;
          e.fire = 0;
          e.a = aimAt(e);
        }
      } else {
        e.a += e.spin * dt;
        e.fire -= dt;
        const arms = e.elite ? 3 : 2;
        while (e.fire <= 0) {
          e.fire += 0.12 / rate;
          if (!room(arms)) continue;
          for (let k = 0; k < arms; k++) G.eShot(e.x, e.y, e.a + (k * TAU) / arms, 140, 6, C.orange);
        }
        e.bt -= dt;
        if (e.bt <= 0) {
          e.state = 'idle';
          e.cd = 2.2 / rate;
        }
      }
    },
    draw(ctx, e) {
      const r = e.r, f = e.flash > 0, hot = e.state === 'burst';
      glow(ctx, C.orange, e.x, e.y, r, hot ? 1.5 : 1, hot ? 1 : 0.75);
      ctx.save();
      ctx.translate(e.x, e.y);
      starPath(ctx, 4, r * 1.35, r * 0.55, e.rot);
      neon(ctx, f, C.orange, 0.18, 2);
      polyPath(ctx, 4, r * 0.8, -e.rot * 0.5 + Math.PI / 4);
      neon(ctx, f, C.orange, 0.3, 2.5);
      circlePath(ctx, 0, 0, r * 0.25);
      neon(ctx, f, C.gold, hot ? 0.9 : 0.4, 2);
      ctx.restore();
    },
  };

  // --- Bloomer (floor 0/1): wanders, swells, then pops a radial ring. ---
  G.ENEMIES.bloomer = {
    name: 'Bloomer', hp: 40, r: 14, speed: 45, color: C.gold, bc: C.gold, echo: 3,
    init(e) {
      e.cd = rnd(1.2, 2.2);
      e.off = Math.random() * TAU;
      e.charge = 0;
    },
    update(e, dt, rate) {
      e.cd -= dt;
      e.charge = clamp(1 - e.cd / 0.45, 0, 1);
      if (e.charge > 0) brake(e, dt, 8);
      else wander(e, dt, 45);
      if (e.cd <= 0) {
        e.cd = 2.6 / rate;
        const n = e.elite ? 14 : 10;
        if (room(n * 2)) {
          G.ring(e.x, e.y, n, e.off, 120, 8, C.gold);
          if (e.elite) G.ring(e.x, e.y, n, e.off + Math.PI / n, 85, 7, C.orange);
        }
        e.off += Math.PI / n; // alternate so consecutive rings interleave
        G.particles(e.x, e.y, 8, C.gold, 140, 0.35, 2);
      }
    },
    draw(ctx, e) {
      const r = e.r, t = e.t || 0, f = e.flash > 0, k = e.charge || 0;
      glow(ctx, C.gold, e.x, e.y, r, 1 + k * 0.8);
      ctx.save();
      ctx.translate(e.x, e.y);
      circlePath(ctx, 0, 0, r * (0.9 + k * 0.12));
      neon(ctx, f, C.gold, 0.12, 2.5);
      // orbiting seed dots
      for (let i = 0; i < 5; i++) {
        const a = t * 1.8 + (i * TAU) / 5;
        circlePath(ctx, Math.cos(a) * r * 1.3, Math.sin(a) * r * 1.3, r * 0.18);
        neon(ctx, f, C.orange, 0.7, 1.5);
      }
      circlePath(ctx, 0, 0, r * (0.35 + 0.25 * k));
      neon(ctx, f, C.gold, 0.5 + 0.4 * k, 2);
      ctx.restore();
    },
  };

  // --- Lunger (floor 0/1): stalks, telegraphs a dash, ring burst on stop. ---
  G.ENEMIES.lunger = {
    name: 'Lunger', hp: 38, r: 13, speed: 60, color: C.magenta, bc: C.magenta, echo: 3,
    init(e) {
      e.state = 'stalk';
      e.st = rnd(1.1, 2.0);
      e.sd = e.seed % 2 < 1 ? 1 : -1;
      e.face = 0;
    },
    update(e, dt, rate) {
      if (e.state === 'stalk') {
        keepRange(e, dt, 170, 60, 40 * e.sd);
        if (e.hitWall) e.sd = -e.sd;
        e.face = lerpAng(e.face, aimAt(e), Math.min(1, dt * 5));
        e.st -= dt;
        if (e.st <= 0) startWind(e, 0.65 / Math.min(rate, 1.3), 160, 340, 90);
      } else if (e.state === 'wind') {
        brake(e, dt, 10);
        e.st -= dt;
        if (e.st <= 0) e.state = 'dash';
      } else if (e.state === 'dash') {
        if (dashStep(e, dt, 520, 0.7)) {
          const n = e.elite ? 12 : 8;
          if (room(n)) G.ring(e.x, e.y, n, Math.random() * TAU, 150, 7, C.magenta);
          G.particles(e.x, e.y, 10, C.magenta, 180, 0.4, 2);
          e.state = 'recover';
          e.st = 0.6;
        }
      } else {
        brake(e, dt, 8);
        e.st -= dt;
        if (e.st <= 0) {
          e.state = 'stalk';
          e.st = rnd(1.4, 2.2) / rate;
        }
      }
    },
    draw(ctx, e) {
      const r = e.r, t = e.t || 0, f = e.flash > 0;
      if (e.state === 'wind') {
        drawTele(ctx, e.x, e.y, e.tx, e.ty, 1 - e.st / e.wind, C.magenta, r * 1.6, t);
      }
      const hot = e.state === 'wind' || e.state === 'dash';
      glow(ctx, C.magenta, e.x, e.y, r, hot ? 1.5 : 1);
      ctx.save();
      ctx.translate(e.x, e.y);
      ctx.rotate(e.face || 0);
      ctx.beginPath();
      ctx.moveTo(r * 1.45, 0);
      ctx.lineTo(-r * 0.8, r * 0.9);
      ctx.lineTo(-r * 0.3, 0);
      ctx.lineTo(-r * 0.8, -r * 0.9);
      ctx.closePath();
      const flick = e.state === 'wind' && Math.sin(t * 40) > 0;
      neon(ctx, f || flick, C.magenta, hot ? 0.45 : 0.22, 2.5);
      circlePath(ctx, r * 0.25, 0, r * 0.2);
      neon(ctx, f, C.gold, 0.8, 1.5);
      ctx.restore();
    },
  };

  // --- Prism Sentinel (floor 1/2): heavy; sweeping aimed stream, then big slow orbs. ---
  G.ENEMIES.prism = {
    name: 'Prism Sentinel', hp: 110, r: 19, speed: 30, color: C.ember, bc: C.rose, echo: 6,
    init(e) {
      e.cd = rnd(1.0, 2.0);
      e.mode = Math.random() < 0.5 ? 0 : 1;
      e.state = 'rest';
      e.face = 0;
      e.fire = 0;
    },
    update(e, dt, rate) {
      keepRange(e, dt, 260, 30, 0);
      // Slow turning: circling the sentinel outpaces its stream.
      e.face = lerpAng(e.face, aimAt(e), Math.min(1, dt * 1.8));
      if (e.state === 'rest') {
        e.cd -= dt;
        if (e.cd > 0) return;
        if (e.mode === 0) {
          e.state = 'stream';
          e.st = 1.4;
          e.fire = 0;
        } else {
          const n = e.elite ? 5 : 3;
          if (room(n)) G.fan(e.x, e.y, aimAt(e), n, 0.45, 95, 14, C.ember, { dmg: 18, acc: 18 });
          G.particles(e.x, e.y, 10, C.ember, 160, 0.4, 3);
          e.cd = 1.8 / rate;
          e.mode = 0;
        }
      } else {
        e.st -= dt;
        e.fire -= dt;
        while (e.fire <= 0) {
          e.fire += 0.1 / rate;
          const a = e.face + Math.sin((e.t || 0) * 7) * 0.12;
          const ox = e.x + Math.cos(a) * e.r;
          const oy = e.y + Math.sin(a) * e.r;
          if (!room(3)) continue;
          G.eShot(ox, oy, a, 220, 6, C.rose);
          if (e.elite) {
            G.eShot(ox, oy, a + 0.2, 220, 6, C.rose);
            G.eShot(ox, oy, a - 0.2, 220, 6, C.rose);
          }
        }
        if (e.st <= 0) {
          e.state = 'rest';
          e.cd = 1.6 / rate;
          e.mode = 1;
        }
      }
    },
    draw(ctx, e) {
      const r = e.r, t = e.t || 0, f = e.flash > 0;
      glow(ctx, C.ember, e.x, e.y, r, e.state === 'stream' ? 1.35 : 1);
      ctx.save();
      ctx.translate(e.x, e.y);
      polyPath(ctx, 6, r, Math.PI / 6);
      neon(ctx, f, C.ember, 0.2, 3);
      // vertex nodes
      for (let i = 0; i < 6; i++) {
        const a = Math.PI / 6 + (i * TAU) / 6;
        circlePath(ctx, Math.cos(a) * r, Math.sin(a) * r, 2.5);
        neon(ctx, f, C.gold, 0.9, 1);
      }
      polyPath(ctx, 3, r * 0.62, t * 1.2);
      neon(ctx, f, C.rose, 0.25, 2);
      // eye that tracks the stream direction
      const fa = e.face || 0;
      circlePath(ctx, Math.cos(fa) * r * 0.3, Math.sin(fa) * r * 0.3, r * 0.22);
      neon(ctx, f, C.pale, 0.9, 1.5);
      ctx.restore();
    },
  };

  // --- Shardcaster (floor 1/2): blinks to a new spot, casts two curving pincer fans. ---
  function shardCast(e, k) {
    const a = aimAt(e);
    const n = e.elite ? 6 : 4;
    const sp = 0.62 * (k === 2 ? 1.2 : 1);
    if (!room(n * 2)) return;
    G.fan(e.x, e.y, a - sp, n, 0.14, 150, 7, C.hot, { av: 0.75, life: 3.2 });
    G.fan(e.x, e.y, a + sp, n, 0.14, 150, 7, C.hot, { av: -0.75, life: 3.2 });
  }
  G.ENEMIES.shardcaster = {
    name: 'Shardcaster', hp: 52, r: 13, speed: 50, color: C.hot, bc: C.hot, echo: 4,
    init(e) {
      e.state = 'idle';
      e.cd = rnd(1.0, 2.0);
      e.alpha = 1;
      e.rot = 0;
      e.sd = e.seed % 2 < 1 ? 1 : -1;
    },
    update(e, dt, rate) {
      e.rot += dt * 2;
      if (e.state === 'idle') {
        keepRange(e, dt, 280, 50, 50 * e.sd);
        if (e.hitWall) e.sd = -e.sd;
        e.cd -= dt;
        if (e.cd <= 0) {
          e.state = 'out';
          e.st = 0.35;
        }
      } else if (e.state === 'out') {
        brake(e, dt, 14);
        e.st -= dt;
        e.alpha = clamp(e.st / 0.35, 0, 1);
        if (e.st <= 0) {
          G.particles(e.x, e.y, 10, C.hot, 160, 0.35, 2);
          const p = G.findSpawn(220);
          e.x = p.x;
          e.y = p.y;
          e.vx = 0;
          e.vy = 0;
          e.state = 'in';
          e.st = 0.45;
          G.particles(e.x, e.y, 10, C.hot, 160, 0.35, 2);
        }
      } else if (e.state === 'in') {
        brake(e, dt, 14);
        e.st -= dt;
        e.alpha = clamp(1 - e.st / 0.45, 0, 1);
        if (e.st <= 0) {
          e.alpha = 1;
          shardCast(e, 1);
          e.state = 'cast';
          e.st = 0.45;
        }
      } else {
        brake(e, dt, 6);
        e.st -= dt;
        if (e.st <= 0) {
          shardCast(e, 2);
          e.state = 'idle';
          e.cd = rnd(2.4, 3.0) / rate;
        }
      }
    },
    draw(ctx, e) {
      const r = e.r, f = e.flash > 0, al = Math.max(0.12, e.alpha == null ? 1 : e.alpha);
      glow(ctx, C.hot, e.x, e.y, r, 1, al);
      ctx.save();
      ctx.globalAlpha = al;
      ctx.translate(e.x, e.y);
      starPath(ctx, 4, r * 1.45, r * 0.42, e.rot * 0.6);
      neon(ctx, f, C.hot, 0.25, 2.5);
      polyPath(ctx, 4, r * 0.5, -e.rot * 1.4);
      neon(ctx, f, C.pale, 0.4, 1.5);
      for (let i = 0; i < 3; i++) {
        const a = e.rot * 1.7 + (i * TAU) / 3;
        ctx.save();
        ctx.translate(Math.cos(a) * r * 1.6, Math.sin(a) * r * 1.6);
        polyPath(ctx, 4, r * 0.22, a);
        neon(ctx, f, C.hot, 0.6, 1.2);
        ctx.restore();
      }
      ctx.restore();
    },
  };

  // --- Cinderwisp (floor 1/2): fast skittish mine layer; mines are delayed rings. ---
  G.ENEMIES.cinderwisp = {
    name: 'Cinderwisp', hp: 36, r: 11, speed: 115, color: C.ember, bc: C.ember, echo: 3,
    init(e) {
      e.cd = rnd(0.9, 1.6);
      e.mines = 0;
      e.drop = 0;
    },
    update(e, dt, rate) {
      wander(e, dt, 115, 170);
      if (e.drop > 0) e.drop -= dt;
      e.cd -= dt;
      if (e.cd <= 0) {
        e.cd = 1.35 / rate;
        const n = e.elite ? 8 : 6;
        if (room(n + 1)) {
          // Bullets sit dimmed as a cluster (the mine) then burst outward.
          G.ring(e.x, e.y, n, Math.random() * TAU, 130, 7, C.ember, { delay: 1.4, life: 4 });
          e.mines++;
          if (e.mines % 3 === 0) G.eShot(e.x, e.y, aimAt(e), 200, 7, C.amber);
        }
        e.drop = 0.3;
      }
    },
    draw(ctx, e) {
      const r = e.r, t = e.t || 0, f = e.flash > 0;
      const back = Math.atan2(-(e.vy || 0), -(e.vx || 0));
      // ember trail behind the direction of travel
      glow(ctx, C.ember, e.x + Math.cos(back) * r, e.y + Math.sin(back) * r, r, 0.8, 0.6);
      glow(ctx, C.amber, e.x, e.y, r, 1 + (e.drop > 0 ? 0.6 : 0));
      ctx.save();
      ctx.translate(e.x, e.y);
      polyPath(ctx, 3, r * 1.15, t * 4);
      neon(ctx, f, C.ember, 0.3, 2.5);
      circlePath(ctx, 0, 0, r * 0.4);
      neon(ctx, f, C.amber, 0.8, 1.5);
      for (let i = 0; i < 3; i++) {
        const a = -t * 3 + (i * TAU) / 3;
        circlePath(ctx, Math.cos(a) * r * 1.5, Math.sin(a) * r * 1.5, 2.2);
        neon(ctx, f, C.amber, 0.9, 1);
      }
      ctx.restore();
    },
  };

  // --- Lurewisp (floor 2): keeps away, launches slow homing orbs, then a quick fan. ---
  G.ENEMIES.lurewisp = {
    name: 'Lurewisp', hp: 60, r: 13, speed: 55, color: C.orchid, bc: C.orchid, echo: 4,
    init(e) {
      e.cd = rnd(1.2, 2.2);
      e.cd2 = -1;
      e.sd = e.seed % 2 < 1 ? 1 : -1;
      e.face = 0;
      e.charge = 0;
    },
    update(e, dt, rate) {
      keepRange(e, dt, 290, 55, 60 * e.sd);
      if (e.hitWall) e.sd = -e.sd;
      e.face = lerpAng(e.face, aimAt(e), Math.min(1, dt * 4));
      e.cd -= dt;
      e.charge = clamp(1 - e.cd / 0.5, 0, 1);
      if (e.cd <= 0) {
        e.cd = 2.8 / rate;
        e.cd2 = 1.1 / rate;
        const n = e.elite ? 3 : 2;
        const a = aimAt(e);
        const spread = n === 2 ? 1.1 : 1.0;
        if (room(n)) {
          for (let i = 0; i < n; i++) {
            const ang = a + (i - (n - 1) / 2) * spread;
            G.eShot(e.x, e.y, ang, 120, 10, C.orchid, { home: 2.2, homeT: 1.4, life: 6, dmg: 14 });
          }
        }
      }
      if (e.cd2 > 0) {
        e.cd2 -= dt;
        if (e.cd2 <= 0 && room(3)) G.fan(e.x, e.y, aimAt(e), 3, 0.2, 180, 6, C.gold);
      }
    },
    draw(ctx, e) {
      const r = e.r, t = e.t || 0, f = e.flash > 0, k = e.charge || 0;
      glow(ctx, C.orchid, e.x, e.y, r, 1 + k * 0.6);
      ctx.save();
      ctx.translate(e.x, e.y);
      ctx.rotate(e.face || 0);
      // trailing tendrils
      ctx.strokeStyle = f ? C.white : G.hexA(C.orchid, 0.75);
      ctx.lineWidth = 2;
      for (let i = -1; i <= 1; i++) {
        ctx.beginPath();
        ctx.moveTo(-r * 0.7, i * r * 0.35);
        for (let j = 1; j <= 4; j++) {
          ctx.lineTo(-r * (0.7 + j * 0.35), i * r * 0.35 + Math.sin(t * 6 + j + i * 2) * r * 0.25);
        }
        ctx.stroke();
      }
      // almond eye body
      ctx.beginPath();
      ctx.moveTo(-r, 0);
      ctx.quadraticCurveTo(0, -r * 1.2, r, 0);
      ctx.quadraticCurveTo(0, r * 1.2, -r, 0);
      ctx.closePath();
      neon(ctx, f, C.orchid, 0.22, 2.5);
      circlePath(ctx, r * 0.15, 0, r * (0.3 + 0.12 * k));
      neon(ctx, f, C.gold, 0.85, 1.5);
      ctx.restore();
    },
  };

  // --- Gyre (floor 2): counter-rotating twin spirals in on/off cycles. ---
  G.ENEMIES.gyre = {
    name: 'Gyre', hp: 85, r: 17, speed: 20, color: C.amber, bc: C.amber, echo: 5,
    init(e) {
      e.cd = rnd(0.9, 1.8);
      e.on = false;
      e.a = Math.random() * TAU;
      e.fire = 0;
      e.rot = 0;
    },
    update(e, dt, rate) {
      wander(e, dt, 20);
      e.rot += dt * (e.on ? 2.4 : 0.6);
      if (!e.on) {
        e.cd -= dt;
        if (e.cd <= 0) {
          e.on = true;
          e.st = 2.0;
          e.fire = 0;
        }
        return;
      }
      e.a += 1.9 * dt;
      e.fire -= dt;
      const arms = e.elite ? 3 : 2;
      while (e.fire <= 0) {
        e.fire += 0.16 / rate;
        if (!room(arms * 2)) continue;
        for (let k = 0; k < arms; k++) {
          G.eShot(e.x, e.y, e.a + (k * TAU) / arms, 130, 6, C.amber);
          G.eShot(e.x, e.y, -e.a + (k * TAU) / arms + Math.PI / arms, 130, 6, C.pink);
        }
      }
      e.st -= dt;
      if (e.st <= 0) {
        e.on = false;
        e.cd = 1.8 / rate;
      }
    },
    draw(ctx, e) {
      const r = e.r, f = e.flash > 0;
      glow(ctx, C.amber, e.x, e.y, r, e.on ? 1.4 : 1);
      ctx.save();
      ctx.translate(e.x, e.y);
      circlePath(ctx, 0, 0, r * 1.05);
      neon(ctx, f, C.amber, 0.08, 1.5);
      polyPath(ctx, 3, r * 0.95, e.rot);
      neon(ctx, f, C.amber, 0.18, 2.5);
      polyPath(ctx, 3, r * 0.95, -e.rot + Math.PI);
      neon(ctx, f, C.pink, 0.18, 2.5);
      polyPath(ctx, 6, r * 0.3, e.rot * 0.5);
      neon(ctx, f, C.pale, e.on ? 0.9 : 0.5, 1.5);
      ctx.restore();
    },
  };

  // --- Riptide (floor 2): chains three short telegraphed dashes, fan after each, ring at end. ---
  G.ENEMIES.riptide = {
    name: 'Riptide', hp: 70, r: 14, speed: 70, color: C.red, bc: C.red, echo: 5,
    init(e) {
      e.state = 'stalk';
      e.st = rnd(1.0, 1.8);
      e.k = 0;
      e.sd = e.seed % 2 < 1 ? 1 : -1;
      e.face = 0;
    },
    update(e, dt, rate) {
      if (e.state === 'stalk') {
        keepRange(e, dt, 200, 70, 50 * e.sd);
        if (e.hitWall) e.sd = -e.sd;
        e.face = lerpAng(e.face, aimAt(e), Math.min(1, dt * 5));
        e.st -= dt;
        if (e.st <= 0) {
          e.k = 0;
          startWind(e, 0.55, 140, 300, 60);
        }
      } else if (e.state === 'wind') {
        brake(e, dt, 10);
        e.st -= dt;
        if (e.st <= 0) e.state = 'dash';
      } else if (e.state === 'dash') {
        if (dashStep(e, dt, 600, 0.5)) {
          e.k++;
          const n = e.elite ? 7 : 5;
          if (room(n)) G.fan(e.x, e.y, aimAt(e), n, 0.2, 180, 7, C.red);
          G.particles(e.x, e.y, 8, C.red, 160, 0.35, 2);
          if (e.k >= 3) {
            const m = e.elite ? 18 : 14;
            if (room(m)) G.ring(e.x, e.y, m, Math.random() * TAU, 140, 7, C.rose);
            e.state = 'recover';
            e.st = 0.9;
          } else {
            startWind(e, 0.32, 140, 300, 60);
          }
        }
      } else {
        brake(e, dt, 8);
        e.st -= dt;
        if (e.st <= 0) {
          e.state = 'stalk';
          e.st = rnd(1.6, 2.4) / rate;
        }
      }
    },
    draw(ctx, e) {
      const r = e.r, t = e.t || 0, f = e.flash > 0;
      if (e.state === 'wind') drawTele(ctx, e.x, e.y, e.tx, e.ty, 1 - e.st / e.wind, C.red, r * 1.5, t);
      const hot = e.state === 'wind' || e.state === 'dash';
      glow(ctx, C.red, e.x, e.y, r, hot ? 1.5 : 1);
      ctx.save();
      ctx.translate(e.x, e.y);
      ctx.rotate(e.face || 0);
      // double chevron with fins
      for (let i = 0; i < 2; i++) {
        const o = -i * r * 0.7;
        ctx.beginPath();
        ctx.moveTo(o + r * 1.3, 0);
        ctx.lineTo(o - r * 0.4, r * 0.95);
        ctx.lineTo(o - r * 0.05, 0);
        ctx.lineTo(o - r * 0.4, -r * 0.95);
        ctx.closePath();
        neon(ctx, f || (e.state === 'wind' && Math.sin(t * 40) > 0), i ? C.rose : C.red, 0.3, 2.2);
      }
      circlePath(ctx, r * 0.35, 0, r * 0.18);
      neon(ctx, f, C.pale, 0.9, 1.2);
      ctx.restore();
    },
  };

  // ------------------------------------------------------------------
  // Spawn pools: [[type, weight], ...] per floor
  // ------------------------------------------------------------------
  G.POOLS[0] = [['sporeling', 4], ['thornspire', 3], ['bloomer', 3], ['lunger', 3]];
  G.POOLS[1] = [['shardcaster', 3], ['cinderwisp', 3], ['prism', 2], ['lunger', 2], ['bloomer', 1], ['sporeling', 1]];
  G.POOLS[2] = [['lurewisp', 3], ['gyre', 3], ['riptide', 3], ['shardcaster', 2], ['prism', 2], ['cinderwisp', 1]];

  // ==================================================================
  // BOSS FRAMEWORK
  // Each attack is a function (b, dt, s, rate) -> done. `s` is a fresh
  // state object per attack run; s.t is its elapsed time.
  // ==================================================================
  function diffRate() {
    return (G.run && G.run.diff && G.run.diff.rate) || 1;
  }

  function bossInit(b) {
    b.phase = 0;
    b.ai = 0;
    b.cur = null;
    b.as = null;
    b.pause = 1.4;
    b.moveMul = 1;
    b.lock = false;
    b.tele = null;
    b.rot = 0;
    b.trail = [];
    b.trailT = 0;
    b.phaseFx = 0;
    b.summonFx = 0;
    b.mx = null;
    b.mt = 0;
    b.face = Math.PI / 2;
  }

  // Pick a drift anchor in the upper/central area, away from players.
  function pickAnchor(b) {
    let best = null;
    let bestD = -1;
    for (let i = 0; i < 12; i++) {
      const x = G.W * rnd(0.22, 0.78);
      const y = G.H * rnd(0.2, 0.5);
      if (G.inObstacle(x, y, b.r)) continue;
      const d = nearestPlayerDist(x, y);
      if (d > 220) {
        best = { x, y };
        break;
      }
      if (d > bestD) {
        bestD = d;
        best = { x, y };
      }
    }
    best = best || { x: G.W / 2, y: G.H * 0.33 };
    b.mx = best.x;
    b.my = best.y;
    b.mt = rnd(2.4, 4);
  }
  function drift(b, dt, speed) {
    b.mt -= dt;
    if (b.mx == null || b.mt <= 0 || Math.hypot(b.mx - b.x, b.my - b.y) < 20 || nearestPlayerDist(b.mx, b.my) < 150) {
      pickAnchor(b);
    }
    G.steer(b, b.mx, b.my, speed, dt, 2.5);
  }

  function endAttack(b, pause) {
    b.cur = null;
    b.as = null;
    b.pause = pause;
    b.lock = false;
    b.moveMul = 1;
    b.tele = null;
  }

  function phaseShift(b, cfg) {
    endAttack(b, 1.3);
    b.ai = 0;
    const col = cfg.phaseCol[b.phase];
    if (G.clearBullets) G.clearBullets(b.x, b.y, Infinity);
    G.ring(b.x, b.y, 32, 0, 170, 8, col);
    G.ring(b.x, b.y, 32, Math.PI / 32, 115, 8, cfg.phaseCol2[b.phase]);
    G.shake(12);
    G.sfx('phase');
    G.text(b.x, b.y - b.r - 28, cfg.phaseText[b.phase], col);
    G.particles(b.x, b.y, 50, col, 360, 0.9, 4);
    b.phaseFx = 1.2;
  }

  function bossUpdate(b, dt, rate, cfg) {
    rate = rate || diffRate();
    b.rot += dt;
    if (b.phaseFx > 0) b.phaseFx -= dt;
    if (b.summonFx > 0) b.summonFx -= dt;
    // position history for trails / afterimages
    b.trailT += dt;
    if (b.trailT >= 0.03) {
      b.trailT = 0;
      b.trail.push({ x: b.x, y: b.y });
      if (b.trail.length > 60) b.trail.shift();
    }
    // phases by HP fraction (never go back)
    const frac = b.hp / b.maxHp;
    let ph = 0;
    for (const th of cfg.thresholds) if (frac <= th) ph++;
    if (ph > b.phase) {
      b.phase = ph;
      phaseShift(b, cfg);
    }
    b.face = lerpAng(b.face, aimAt(b), Math.min(1, dt * 3));
    if (!b.lock) drift(b, dt, cfg.speed * b.moveMul);
    if (b.pause > 0) {
      b.pause -= dt;
      return;
    }
    if (!b.cur) {
      const list = cfg.phases[b.phase];
      b.cur = list[b.ai % list.length];
      b.ai++;
      b.as = { t: 0 };
    }
    b.as.t += dt;
    if (b.cur(b, dt, b.as, rate)) endAttack(b, cfg.pause / Math.sqrt(rate));
  }

  // ---------------- attack factories ----------------

  // Rotating multi-arm spiral. Options: arms, iv, spin, speed, r, col, dur,
  // dir (1/-1, random if omitted), flip (reverse halfway), acc, counter (+mirror arms), col2, move.
  function spiral(o) {
    return (b, dt, s, rate) => {
      if (!s.init) {
        s.init = true;
        s.a = Math.random() * TAU;
        s.d = o.dir || (Math.random() < 0.5 ? 1 : -1);
        s.f = 0;
        b.moveMul = o.move == null ? 0.3 : o.move;
      }
      const d = o.flip && s.t > o.dur / 2 ? -s.d : s.d;
      s.a += o.spin * d * dt;
      s.f -= dt;
      const per = o.arms * (o.counter ? 2 : 1);
      const opts = o.acc ? { acc: o.acc } : undefined;
      while (s.f <= 0) {
        s.f += o.iv / rate;
        if (!room(per)) continue;
        for (let k = 0; k < o.arms; k++) {
          G.eShot(b.x, b.y, s.a + (k * TAU) / o.arms, o.speed, o.r, o.col, opts);
          if (o.counter) {
            G.eShot(b.x, b.y, -s.a + (k * TAU) / o.arms + Math.PI / o.arms, o.speed2 || o.speed, o.r, o.col2 || o.col, opts);
          }
        }
      }
      return s.t >= o.dur;
    };
  }

  // Volleys of aimed fans, alternating between players in co-op.
  // Options: count, n, step, speed, r, col, gap, alt (speed mult on odd volleys), echo (delay of a
  // half-step-offset repeat fan), col2, opts.
  function fans(o) {
    return (b, dt, s, rate) => {
      if (s.k == null) {
        s.k = 0;
        s.f = 0.15;
      }
      s.f -= dt;
      if (s.f <= 0 && s.k < o.count) {
        s.f += o.gap / rate;
        const ps = livePlayers();
        const p = ps[s.k % ps.length];
        const a = Math.atan2(p.y - b.y, p.x - b.x);
        const sp = o.speed * (o.alt && s.k % 2 ? o.alt : 1);
        if (room(o.n * 2 + 1)) {
          G.fan(b.x, b.y, a, o.n, o.step, sp, o.r, o.col, o.opts);
          if (o.echo) {
            G.fan(b.x, b.y, a + o.step / 2, o.n + 1, o.step, sp, o.r, o.col2 || o.col, Object.assign({}, o.opts, { delay: o.echo }));
          }
        }
        s.k++;
      }
      return s.k >= o.count && s.f <= 0;
    };
  }

  // "Flower" rings: alternate bullets get different speeds, offset rotates per volley.
  // Options: count, n, gap, speeds [a, b], r, cols [a, b], spin.
  function flower(o) {
    return (b, dt, s, rate) => {
      if (s.k == null) {
        s.k = 0;
        s.f = 0.1;
        s.off = Math.random() * TAU;
      }
      s.f -= dt;
      if (s.f <= 0 && s.k < o.count) {
        s.f += o.gap / rate;
        if (room(o.n)) {
          for (let i = 0; i < o.n; i++) {
            const odd = i % 2;
            G.eShot(b.x, b.y, s.off + (i * TAU) / o.n, o.speeds[odd], o.r, o.cols[odd]);
          }
        }
        s.off += o.spin;
        s.k++;
      }
      return s.k >= o.count && s.f <= 0;
    };
  }

  // Curving lattice: two identical rings with opposite angular velocity weave apart.
  // Options: count, n, gap, speed, av, r, cols [a, b], life.
  function lattice(o) {
    return (b, dt, s, rate) => {
      if (s.k == null) {
        s.k = 0;
        s.f = 0.1;
        s.off = Math.random() * TAU;
      }
      s.f -= dt;
      if (s.f <= 0 && s.k < o.count) {
        s.f += o.gap / rate;
        if (room(o.n * 2)) {
          const life = o.life || 4.5;
          G.ring(b.x, b.y, o.n, s.off, o.speed, o.r, o.cols[0], { av: o.av, life });
          G.ring(b.x, b.y, o.n, s.off, o.speed, o.r, o.cols[1], { av: -o.av, life });
        }
        s.off += Math.PI / o.n;
        s.k++;
      }
      return s.k >= o.count && s.f <= 0;
    };
  }

  // Bullet walls sweeping in from one edge, each with a gap that drifts a little
  // between walls so it is always reachable. Bullets spawn just inside the wall and
  // wait 0.5s (dimmed) before moving, as a telegraph.
  // Options: count, gap, speed, r, col, spacing, gapW, sides.
  function wall(o) {
    return (b, dt, s, rate) => {
      const T = G.T, W = G.W, H = G.H;
      const m = o.r + 4;
      if (s.k == null) {
        s.k = 0;
        s.f = 0.05;
        s.side = pick(o.sides);
        const horiz = s.side === 'top' || s.side === 'bottom';
        s.span = horiz ? W : H;
        s.g = rnd(T + o.gapW, s.span - T - o.gapW);
      }
      s.f -= dt;
      if (s.f <= 0 && s.k < o.count) {
        s.f += o.gap / rate;
        const horiz = s.side === 'top' || s.side === 'bottom';
        if (s.k > 0) {
          // drift the gap by 60-170px, bouncing off the ends
          let g = s.g + (Math.random() < 0.5 ? -1 : 1) * rnd(60, 170);
          if (g < T + o.gapW || g > s.span - T - o.gapW) g = s.g - (g - s.g);
          s.g = clamp(g, T + o.gapW, s.span - T - o.gapW);
        }
        const life = (horiz ? H : W) / o.speed + 0.8;
        const opts = { delay: 0.5, life };
        let ang, fixed;
        if (s.side === 'top') { ang = Math.PI / 2; fixed = T + m; }
        else if (s.side === 'bottom') { ang = -Math.PI / 2; fixed = H - T - m; }
        else if (s.side === 'left') { ang = 0; fixed = T + m; }
        else { ang = Math.PI; fixed = W - T - m; }
        const n = Math.ceil(s.span / o.spacing);
        if (room(n)) {
          for (let v = T + m; v <= s.span - T - m; v += o.spacing) {
            if (Math.abs(v - s.g) < o.gapW / 2) continue;
            const x = horiz ? v : fixed;
            const y = horiz ? fixed : v;
            if (nearestPlayerDist(x, y) < 34) continue; // never spawn on top of a player
            G.eShot(x, y, ang, o.speed, o.r, o.col, opts);
          }
        }
        s.k++;
      }
      return s.k >= o.count && s.f <= 0;
    };
  }

  // Telegraphed dash across the room past a player; ring burst (and optional fan /
  // delayed "echo" ring) on stop. Options: count, wind, speed, rest, ring {n, speed, r, col},
  // fan {n, step, speed, r, col}, echo (delay s).
  function bossWind(b, s, o) {
    const p = pick(livePlayers());
    const a = Math.atan2(p.y - b.y, p.x - b.x);
    const len = clamp(Math.hypot(p.x - b.x, p.y - b.y) + 140, 220, 900);
    let t = inside(b.x + Math.cos(a) * len, b.y + Math.sin(a) * len, b.r + 6);
    if (Math.hypot(t.x - b.x, t.y - b.y) < 90) t = inside(G.W - b.x, G.H - b.y, b.r + 6); // cornered: cross the room
    const dx = t.x - b.x, dy = t.y - b.y, d = Math.hypot(dx, dy) || 1;
    s.tx = t.x;
    s.ty = t.y;
    s.dx = dx / d;
    s.dy = dy / d;
    s.ph = 'wind';
    s.pt = 0;
    s.wind = s.k === 0 ? o.wind : o.wind * 0.75;
    b.tele = { x: t.x, y: t.y, k: 0, col: o.ring.col, w: b.r * 1.4 };
  }
  function dash(o) {
    return (b, dt, s, rate) => {
      b.lock = true;
      if (s.ph == null) {
        s.k = 0;
        bossWind(b, s, o);
      }
      s.pt += dt;
      if (s.ph === 'wind') {
        brake(b, dt, 8);
        b.tele.k = Math.min(1, s.pt / s.wind);
        if (s.pt >= s.wind) {
          s.ph = 'go';
          s.pt = 0;
        }
      } else if (s.ph === 'go') {
        b.vx = s.dx * o.speed;
        b.vy = s.dy * o.speed;
        const ahead = (s.tx - b.x) * s.dx + (s.ty - b.y) * s.dy;
        if (ahead <= o.speed * dt || (b.hitWall && s.pt > 0.05) || s.pt > 1.6) {
          b.vx = 0;
          b.vy = 0;
          b.tele = null;
          const R = o.ring;
          const off = Math.random() * TAU;
          if (room(R.n * 2 + 8)) {
            G.ring(b.x, b.y, R.n, off, R.speed, R.r, R.col);
            if (o.echo) G.ring(b.x, b.y, R.n, off + Math.PI / R.n, R.speed * 0.8, R.r, o.echoCol || R.col, { delay: o.echo });
            if (o.fan) G.fan(b.x, b.y, aimAt(b), o.fan.n, o.fan.step, o.fan.speed, o.fan.r, o.fan.col);
          }
          G.shake(6);
          G.particles(b.x, b.y, 24, R.col, 260, 0.5, 3);
          s.ph = 'rest';
          s.pt = 0;
          s.k++;
        }
      } else {
        brake(b, dt, 10);
        if (s.pt >= (o.rest || 0.35)) {
          if (s.k >= o.count) return true;
          bossWind(b, s, o);
        }
      }
      return false;
    };
  }

  // Slow homing orbs launched sideways so they arc in. Options: count, n, gap, speed, r, col,
  // home, homeT, spread, dmg.
  function homing(o) {
    return (b, dt, s, rate) => {
      if (s.k == null) {
        s.k = 0;
        s.f = 0.1;
      }
      s.f -= dt;
      if (s.f <= 0 && s.k < o.count) {
        s.f += o.gap / rate;
        const ps = livePlayers();
        const p = ps[s.k % ps.length];
        const a = Math.atan2(p.y - b.y, p.x - b.x);
        if (room(o.n)) {
          for (let i = 0; i < o.n; i++) {
            const ang = a + (i - (o.n - 1) / 2) * (o.spread || 0.9);
            G.eShot(b.x, b.y, ang, o.speed, o.r, o.col, {
              home: o.home || 1.8, homeT: o.homeT || 1.6, life: 6, dmg: o.dmg || 16,
            });
          }
        }
        s.k++;
      }
      return s.k >= o.count && s.f <= 0;
    };
  }

  // Limited summons (cap on extra enemies alive). Falls back to a flower ring at the cap.
  // Options: types, n, cap, col.
  function summon(o) {
    return (b, dt, s, rate) => {
      if (!s.done) {
        s.done = true;
        const extra = (G.enemies || []).filter((e) => !e.isBoss && !e.dead).length;
        const k = Math.min(o.n, (o.cap || 4) - extra);
        if (k > 0) {
          for (let i = 0; i < k; i++) {
            const p = G.findSpawn(180);
            G.spawnEnemy(o.types[i % o.types.length], p.x, p.y, { elite: false });
          }
          b.summonFx = 1;
          G.particles(b.x, b.y, 30, o.col, 240, 0.7, 3);
          if (room(16)) G.ring(b.x, b.y, 16, Math.random() * TAU, 100, 8, o.col);
        } else if (room(48)) {
          const off = Math.random() * TAU;
          G.ring(b.x, b.y, 24, off, 170, 8, o.col);
          G.ring(b.x, b.y, 24, off + Math.PI / 24, 115, 8, o.col);
        }
      }
      return s.t >= 1.0;
    };
  }

  // "Time mines": a ring of delayed bullets placed around each player that, once released,
  // converges inward. A run of `gapN` bullets is left out as an exit.
  // Options: count, gap, n, rad, speed, r, col, delay, gapN.
  function mines(o) {
    return (b, dt, s, rate) => {
      if (s.k == null) {
        s.k = 0;
        s.f = 0.1;
      }
      s.f -= dt;
      if (s.f <= 0 && s.k < o.count) {
        s.f += o.gap / rate;
        for (const p of livePlayers()) {
          if (!room(o.n)) break;
          const base = Math.random() * TAU;
          for (let i = o.gapN; i < o.n; i++) {
            const a = base + (i * TAU) / o.n;
            const x = p.x + Math.cos(a) * o.rad;
            const y = p.y + Math.sin(a) * o.rad;
            if (x < G.T + o.r || x > G.W - G.T - o.r || y < G.T + o.r || y > G.H - G.T - o.r) continue;
            G.eShot(x, y, a + Math.PI, o.speed, o.r, o.col, { delay: o.delay, life: (o.rad * 2) / o.speed + 0.4 });
          }
        }
        s.k++;
      }
      return s.k >= o.count && s.f <= 0;
    };
  }

  // Run several attacks at once; done when all are done.
  function par(...fns) {
    return (b, dt, s, rate) => {
      if (!s.subs) s.subs = fns.map(() => ({ t: 0, fin: false }));
      let all = true;
      fns.forEach((fn, i) => {
        const ss = s.subs[i];
        if (ss.fin) return;
        ss.t += dt;
        if (fn(b, dt, ss, rate)) ss.fin = true;
        else all = false;
      });
      return all;
    };
  }

  // Shared boss draw bits.
  function drawBossTele(ctx, b) {
    if (b.tele) drawTele(ctx, b.x, b.y, b.tele.x, b.tele.y, b.tele.k, b.tele.col, b.tele.w, b.rot || 0);
  }
  function drawPhaseFx(ctx, b, col) {
    if (!(b.phaseFx > 0)) return;
    const k = 1 - b.phaseFx / 1.2;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = G.hexA(col, clamp(1 - k, 0, 1));
    ctx.lineWidth = 6 * (1 - k) + 1;
    circlePath(ctx, b.x, b.y, b.r * (1 + k * 4));
    ctx.stroke();
    ctx.restore();
  }

  // ==================================================================
  // BOSS 0 — THE THORNMOTHER (floor 0)
  // ==================================================================
  const THORN = {
    thresholds: [0.5],
    speed: 70,
    pause: 0.7,
    phaseCol: [C.pink, C.ember],
    phaseCol2: [C.gold, C.gold],
    phaseText: ['', 'THE ROOTS AWAKEN'],
    phases: [
      [
        spiral({ arms: 3, iv: 0.11, spin: 1.5, speed: 150, r: 7, col: C.pink, dur: 3.0 }),
        fans({ count: 4, n: 7, step: 0.17, speed: 190, r: 8, col: C.orange, gap: 0.5 }),
        flower({ count: 3, n: 20, gap: 0.8, speeds: [115, 175], r: 8, cols: [C.gold, C.pink], spin: 0.16 }),
        dash({ count: 1, wind: 0.85, speed: 560, ring: { n: 18, speed: 140, r: 7, col: C.magenta } }),
      ],
      [
        spiral({ arms: 2, iv: 0.1, spin: 1.7, speed: 150, r: 7, col: C.pink, col2: C.gold, counter: true, dur: 3.4 }),
        wall({ count: 3, gap: 1.1, speed: 140, r: 9, col: C.orange, spacing: 30, gapW: 130, sides: ['top', 'left', 'right'] }),
        dash({
          count: 2, wind: 0.7, speed: 620,
          ring: { n: 22, speed: 150, r: 7, col: C.magenta },
          fan: { n: 5, step: 0.22, speed: 200, r: 7, col: C.orange },
        }),
        summon({ types: ['sporeling', 'sporeling'], n: 2, cap: 4, col: C.pink }),
        flower({ count: 4, n: 24, gap: 0.65, speeds: [110, 180], r: 8, cols: [C.gold, C.pink], spin: 0.13 }),
      ],
    ],
  };

  G.BOSSES[0] = {
    name: 'THE THORNMOTHER', title: 'Root of the Verdant Wreck', hp: 1500, r: 44,
    color: C.magenta, bc: C.pink,
    init(b) { bossInit(b); },
    update(b, dt, rate) { bossUpdate(b, dt, rate, THORN); },
    draw(ctx, b) {
      const r = b.r, t = b.rot || 0, f = b.flash > 0, ph = b.phase || 0;
      const thorn = ph ? C.ember : C.leaf;
      const core = ph ? C.red : C.magenta;
      const petal = ph ? C.orange : C.pink;
      drawBossTele(ctx, b);
      glow(ctx, core, b.x, b.y, r, 1.3 + 0.15 * Math.sin(t * 3));
      ctx.save();
      ctx.translate(b.x, b.y);
      // swaying root tendrils
      ctx.strokeStyle = f ? C.white : G.hexA(thorn, 0.7);
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      for (let i = 0; i < 7; i++) {
        const base = (i * TAU) / 7 + t * 0.15;
        ctx.beginPath();
        ctx.moveTo(Math.cos(base) * r * 0.9, Math.sin(base) * r * 0.9);
        for (let j = 1; j <= 6; j++) {
          const rr = r * (0.9 + j * 0.17);
          const a = base + Math.sin(t * 2 + i + j * 0.8) * 0.16;
          ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
        }
        ctx.stroke();
      }
      // thorn crown
      starPath(ctx, 12, r * 1.3, r * 0.92, t * 0.35);
      neon(ctx, f, thorn, 0.12, 3);
      // petals (counter-rotating)
      ctx.save();
      ctx.rotate(-t * 0.6);
      for (let i = 0; i < 6; i++) {
        ctx.rotate(TAU / 6);
        ctx.beginPath();
        ctx.ellipse(r * 0.5, 0, r * 0.48, r * 0.22, 0, 0, TAU);
        neon(ctx, f, petal, 0.3, 2);
      }
      ctx.restore();
      // pulsing core + pupil that watches the target
      circlePath(ctx, 0, 0, r * (0.36 + 0.05 * Math.sin(t * 5)));
      neon(ctx, f, core, 0.75, 2.5);
      const fa = b.face || 0;
      circlePath(ctx, Math.cos(fa) * r * 0.13, Math.sin(fa) * r * 0.13, r * 0.13);
      neon(ctx, f, C.pale, 0.95, 1.5);
      ctx.restore();
      // orbiting seed pods
      const pods = ph ? 8 : 5;
      for (let i = 0; i < pods; i++) {
        const a = t * 0.9 + (i * TAU) / pods;
        const x = b.x + Math.cos(a) * r * 1.7;
        const y = b.y + Math.sin(a) * r * 1.7;
        glow(ctx, petal, x, y, 6, 1, 0.8);
        ctx.save();
        ctx.translate(x, y);
        polyPath(ctx, 5, 6, -a * 2);
        neon(ctx, f, petal, 0.5, 1.5);
        ctx.restore();
      }
      if (b.summonFx > 0) {
        ctx.save();
        ctx.globalAlpha = b.summonFx;
        ctx.strokeStyle = thorn;
        ctx.lineWidth = 2;
        circlePath(ctx, b.x, b.y, r * (2.4 - b.summonFx));
        ctx.stroke();
        ctx.restore();
      }
      drawPhaseFx(ctx, b, core);
    },
  };

  // ==================================================================
  // BOSS 1 — GLASS LEVIATHAN (floor 1)
  // ==================================================================
  const LEVI = {
    thresholds: [0.5],
    speed: 80,
    pause: 0.65,
    phaseCol: [C.magenta, C.ember],
    phaseCol2: [C.violet, C.violet],
    phaseText: ['', 'THE GLASS SHATTERS'],
    phases: [
      [
        fans({ count: 5, n: 9, step: 0.14, speed: 200, r: 7, col: C.magenta, gap: 0.42, alt: 0.65 }),
        lattice({ count: 4, n: 16, gap: 0.6, speed: 140, av: 0.35, r: 8, cols: [C.violet, C.rose] }),
        dash({ count: 2, wind: 0.65, speed: 680, ring: { n: 20, speed: 150, r: 7, col: C.ember } }),
        spiral({ arms: 4, iv: 0.1, spin: 1.2, speed: 110, acc: 40, r: 7, col: C.rose, dur: 3.2 }),
      ],
      [
        wall({ count: 4, gap: 0.95, speed: 150, r: 9, col: C.magenta, spacing: 30, gapW: 125, sides: ['top', 'left', 'right', 'bottom'] }),
        dash({
          count: 3, wind: 0.55, speed: 720,
          ring: { n: 24, speed: 150, r: 7, col: C.ember },
          fan: { n: 5, step: 0.2, speed: 210, r: 7, col: C.violet },
        }),
        spiral({ arms: 5, iv: 0.12, spin: 1.4, flip: true, speed: 140, r: 7, col: C.rose, dur: 3.6 }),
        par(
          lattice({ count: 3, n: 14, gap: 0.75, speed: 130, av: 0.35, r: 8, cols: [C.violet, C.magenta] }),
          homing({ count: 2, n: 2, gap: 1.1, speed: 110, r: 11, col: C.ember, home: 1.8, homeT: 1.5, spread: 1.2 })
        ),
        summon({ types: ['shardcaster', 'prism'], n: 2, cap: 4, col: C.magenta }),
      ],
    ],
  };

  // Facet shape of the head (pointing +x).
  function leviHead(ctx, r) {
    ctx.beginPath();
    ctx.moveTo(r * 1.4, 0);
    ctx.lineTo(r * 0.5, -r * 0.8);
    ctx.lineTo(-r * 0.7, -r * 0.72);
    ctx.lineTo(-r * 1.0, 0);
    ctx.lineTo(-r * 0.7, r * 0.72);
    ctx.lineTo(r * 0.5, r * 0.8);
    ctx.closePath();
  }
  const LEVI_PTS = [[1.4, 0], [0.5, -0.8], [-0.7, -0.72], [-1.0, 0], [-0.7, 0.72], [0.5, 0.8]];

  G.BOSSES[1] = {
    name: 'GLASS LEVIATHAN', title: 'Tyrant of the Glass Expanse', hp: 2200, r: 46,
    color: C.glass, bc: C.magenta,
    init(b) { bossInit(b); },
    update(b, dt, rate) { bossUpdate(b, dt, rate, LEVI); },
    draw(ctx, b) {
      const r = b.r, t = b.rot || 0, f = b.flash > 0, ph = b.phase || 0;
      const shell = ph ? C.ember : C.glass;
      const inner = ph ? C.pale : C.magenta;
      drawBossTele(ctx, b);
      // trailing glass segments along the recent path
      const tr = b.trail || [];
      let px = b.x, py = b.y;
      for (let i = 1; i <= 7; i++) {
        const idx = tr.length - 1 - i * 6;
        if (idx < 0) break;
        const p = tr[idx];
        const sr = r * (0.55 - i * 0.05);
        ctx.save();
        ctx.strokeStyle = f ? C.white : G.hexA(shell, 0.45);
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(p.x, p.y);
        ctx.stroke();
        ctx.restore();
        glow(ctx, inner, p.x, p.y, sr, 0.9, 0.5);
        ctx.save();
        ctx.translate(p.x, p.y);
        polyPath(ctx, 6, sr, t * (i % 2 ? 1 : -1) + i);
        neon(ctx, f, shell, 0.15, 2);
        ctx.restore();
        px = p.x;
        py = p.y;
      }
      // head
      glow(ctx, inner, b.x, b.y, r, 1.25 + 0.12 * Math.sin(t * 4));
      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.rotate(b.face || 0);
      leviHead(ctx, r);
      neon(ctx, f, shell, 0.16, 3.5);
      // glass facets
      ctx.strokeStyle = f ? C.white : G.hexA(shell, 0.35);
      ctx.lineWidth = 1.5;
      for (const [vx, vy] of LEVI_PTS) {
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(vx * r, vy * r);
        ctx.stroke();
      }
      // fractures once shattered
      if (ph) {
        ctx.strokeStyle = f ? C.white : G.hexA(C.pale, 0.8);
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(r * 0.9, -r * 0.2);
        ctx.lineTo(r * 0.4, r * 0.1);
        ctx.lineTo(r * 0.1, -r * 0.35);
        ctx.lineTo(-r * 0.5, -r * 0.1);
        ctx.moveTo(-r * 0.2, r * 0.6);
        ctx.lineTo(-r * 0.1, r * 0.2);
        ctx.lineTo(-r * 0.6, r * 0.3);
        ctx.stroke();
      }
      // rotating inner prism
      polyPath(ctx, 3, r * 0.5, t * 1.6);
      neon(ctx, f, inner, 0.35, 2.5);
      circlePath(ctx, 0, 0, r * (0.18 + 0.04 * Math.sin(t * 7)));
      neon(ctx, f, C.pale, 0.95, 1.5);
      // eyes
      for (const s of [-1, 1]) {
        circlePath(ctx, r * 0.75, s * r * 0.32, r * 0.09);
        neon(ctx, f, C.magenta, 0.95, 1.2);
      }
      ctx.restore();
      // orbiting shards
      const n = ph ? 5 : 3;
      for (let i = 0; i < n; i++) {
        const a = -t * 1.2 + (i * TAU) / n;
        const x = b.x + Math.cos(a) * r * 1.75;
        const y = b.y + Math.sin(a) * r * 1.75;
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(a);
        ctx.beginPath();
        ctx.moveTo(10, 0);
        ctx.lineTo(0, 5);
        ctx.lineTo(-10, 0);
        ctx.lineTo(0, -5);
        ctx.closePath();
        neon(ctx, f, shell, 0.5, 1.5);
        ctx.restore();
      }
      drawPhaseFx(ctx, b, inner);
    },
  };

  // ==================================================================
  // BOSS 2 — THE RECURRENT (floor 2)
  // ==================================================================
  const RECUR = {
    thresholds: [0.66, 0.33],
    speed: 75,
    pause: 0.6,
    phaseCol: [C.magenta, C.gold, C.pale],
    phaseCol2: [C.orange, C.pink, C.orange],
    phaseText: ['', 'THE LOOP TIGHTENS', 'IT WAS ALWAYS HERE'],
    phases: [
      [
        spiral({ arms: 3, iv: 0.12, spin: 1.3, speed: 140, r: 7, col: C.magenta, col2: C.gold, counter: true, dur: 3.4 }),
        flower({ count: 4, n: 22, gap: 0.6, speeds: [110, 170], r: 8, cols: [C.pink, C.gold], spin: 0.14 }),
        homing({ count: 2, n: 3, gap: 1.0, speed: 115, r: 12, col: C.magenta, home: 1.8, homeT: 1.6 }),
        fans({ count: 3, n: 7, step: 0.18, speed: 190, r: 8, col: C.orange, col2: C.gold, gap: 0.6, echo: 0.7 }),
      ],
      [
        lattice({ count: 5, n: 16, gap: 0.55, speed: 140, av: 0.38, r: 8, cols: [C.magenta, C.gold] }),
        wall({ count: 4, gap: 0.9, speed: 155, r: 9, col: C.orange, spacing: 30, gapW: 120, sides: ['left', 'right', 'top'] }),
        dash({
          count: 2, wind: 0.6, speed: 700, echo: 0.6, echoCol: C.gold,
          ring: { n: 24, speed: 150, r: 7, col: C.pink },
        }),
        summon({ types: ['lurewisp', 'gyre'], n: 2, cap: 4, col: C.magenta }),
        spiral({ arms: 6, iv: 0.14, spin: 1.0, speed: 130, r: 7, col: C.gold, flip: true, dur: 3.5 }),
      ],
      [
        par(
          spiral({ arms: 4, iv: 0.12, spin: 1.5, speed: 140, r: 7, col: C.pale, dir: 1, dur: 3.6 }),
          spiral({ arms: 3, iv: 0.22, spin: 0.8, speed: 95, r: 10, col: C.magenta, dir: -1, dur: 3.6 })
        ),
        mines({ count: 3, gap: 1.1, n: 12, rad: 150, speed: 130, r: 8, col: C.gold, delay: 1.0, gapN: 3 }),
        par(
          homing({ count: 2, n: 2, gap: 1.2, speed: 110, r: 12, col: C.magenta, home: 1.8, homeT: 1.5, spread: 1.3 }),
          flower({ count: 3, n: 20, gap: 0.8, speeds: [105, 165], r: 8, cols: [C.orange, C.pale], spin: 0.15 })
        ),
        dash({
          count: 3, wind: 0.5, speed: 760, echo: 0.55, echoCol: C.pale,
          ring: { n: 22, speed: 155, r: 7, col: C.pink },
        }),
        wall({ count: 5, gap: 0.8, speed: 160, r: 9, col: C.orange, spacing: 30, gapW: 115, sides: ['top', 'left', 'right', 'bottom'] }),
      ],
    ],
  };

  const RECUR_COLS = [
    [C.violet, C.magenta],
    [C.magenta, C.gold],
    [C.gold, C.pale],
  ];

  G.BOSSES[2] = {
    name: 'THE RECURRENT', title: 'That Which Was Always Here', hp: 3000, r: 48,
    color: C.violet, bc: C.magenta,
    init(b) { bossInit(b); },
    update(b, dt, rate) { bossUpdate(b, dt, rate, RECUR); },
    draw(ctx, b) {
      const r = b.r, t = b.rot || 0, f = b.flash > 0, ph = b.phase || 0;
      const [c1, c2] = RECUR_COLS[Math.min(ph, 2)];
      drawBossTele(ctx, b);
      // afterimages from where it has been
      const tr = b.trail || [];
      for (let i = 1; i <= 3; i++) {
        const idx = tr.length - 1 - i * 10;
        if (idx < 0) break;
        const p = tr[idx];
        ctx.save();
        ctx.globalAlpha = 0.28 - i * 0.07;
        ctx.translate(p.x, p.y);
        polyPath(ctx, 12, r * 1.1, t * 0.3 - i * 0.2);
        ctx.strokeStyle = c1;
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.restore();
      }
      glow(ctx, c2, b.x, b.y, r, 1.3 + 0.18 * Math.sin(t * 2.5));
      ctx.save();
      ctx.translate(b.x, b.y);
      // outer dial with tick marks
      polyPath(ctx, 12, r * 1.1, t * 0.3);
      neon(ctx, f, c1, 0.1, 3);
      ctx.strokeStyle = f ? C.white : G.hexA(c1, 0.8);
      ctx.lineWidth = 2;
      for (let i = 0; i < 12; i++) {
        const a = t * 0.3 + (i * TAU) / 12;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * r * 1.1, Math.sin(a) * r * 1.1);
        ctx.lineTo(Math.cos(a) * r * (i % 3 ? 1.22 : 1.35), Math.sin(a) * r * (i % 3 ? 1.22 : 1.35));
        ctx.stroke();
      }
      // middle star, counter-rotating
      starPath(ctx, 7, r * 0.85, r * 0.5, -t * 0.5);
      neon(ctx, f, c2, 0.16, 2.5);
      // inner triangle, fast
      polyPath(ctx, 3, r * 0.45, t * 1.2);
      neon(ctx, f, c1, 0.25, 2);
      // clock hands
      ctx.strokeStyle = f ? C.white : C.pale;
      ctx.lineCap = 'round';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(t * 2) * r * 0.9, Math.sin(t * 2) * r * 0.9);
      ctx.stroke();
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(t * 0.25 - 1) * r * 0.6, Math.sin(t * 0.25 - 1) * r * 0.6);
      ctx.stroke();
      // core
      circlePath(ctx, 0, 0, r * (0.17 + 0.05 * Math.sin(t * 6)));
      neon(ctx, f, C.pale, 0.95, 2);
      ctx.restore();
      // orbiting satellites (more each phase)
      const n = 3 + ph * 2;
      for (let i = 0; i < n; i++) {
        const a = t * (0.7 + ph * 0.2) + (i * TAU) / n;
        const x = b.x + Math.cos(a) * r * 1.75;
        const y = b.y + Math.sin(a) * r * 1.75;
        glow(ctx, c2, x, y, 7, 1, 0.7);
        circlePath(ctx, x, y, 7);
        neon(ctx, f, c2, 0.15, 2);
        circlePath(ctx, x + Math.cos(-a * 3) * 4, y + Math.sin(-a * 3) * 4, 2);
        neon(ctx, f, C.pale, 1, 1);
      }
      if (b.summonFx > 0) {
        ctx.save();
        ctx.globalAlpha = b.summonFx;
        ctx.strokeStyle = c2;
        ctx.lineWidth = 2;
        circlePath(ctx, b.x, b.y, r * (2.4 - b.summonFx));
        ctx.stroke();
        ctx.restore();
      }
      drawPhaseFx(ctx, b, c2);
    },
  };
})();
