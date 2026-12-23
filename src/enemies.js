// NUTS & BOLTZ — enemies.js
// Regular enemy types, per-floor spawn pools and the three floor bosses.
// Registers into G.ENEMIES, G.POOLS and G.BOSSES (see src/CONTRACT.md).
//
// Art: creatures are drawn in the game's 3/4 view as light 3D skeletons
// (joints in x, y, z; projected with sx = x, sy = y * 0.6 - z; parts depth
// sorted) with shaded, outlined forms lit from the upper left. Animation state
// lives in `e.an` and is advanced in update(); draw() only reads it.
// e.x, e.y is always the ground collision centre; bullets spawn there.
(() => {
  'use strict';
  const G = window.G;
  G.ENEMIES = G.ENEMIES || {};
  G.POOLS = G.POOLS || [];
  G.BOSSES = G.BOSSES || [];

  const TAU = Math.PI * 2;
  const MAX_BULLETS = 350; // soft cap: patterns skip volleys past this
  const FIRE_RANGE = 620; // regular enemies hold fire beyond this distance

  // Bullet / glow palette: warm, pink, magenta, gold, so it never reads as player fire (cyan/mint).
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
  const lerp = (a, b, k) => a + (b - a) * k;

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
  // Regular enemies only shoot when their target is roughly on screen.
  function inRange(e) {
    return distTo(e, G.target(e)) < FIRE_RANGE;
  }
  function livePlayers() {
    const all = G.players || [];
    const up = all.filter((p) => !p.downed);
    return up.length ? up : all;
  }
  function playersCenter() {
    const ps = livePlayers();
    let x = 0, y = 0;
    for (const p of ps) { x += p.x; y += p.y; }
    const n = ps.length || 1;
    return { x: x / n, y: y / n };
  }
  function nearestPlayerDist(x, y) {
    let d = Infinity;
    for (const p of G.players || []) d = Math.min(d, Math.hypot(p.x - x, p.y - y));
    return d;
  }
  // The visible screen rectangle in room coordinates (falls back to the players' centre).
  function view() {
    const cam = G.cam, VW = G.VW || 960, VH = G.VH || 640;
    if (cam && isFinite(cam.x) && isFinite(cam.y)) return { x0: cam.x, y0: cam.y, x1: cam.x + VW, y1: cam.y + VH };
    const c = playersCenter();
    return { x0: c.x - VW / 2, y0: c.y - VH / 2, x1: c.x + VW / 2, y1: c.y + VH / 2 };
  }
  function onView(x, y, m) {
    const v = view();
    return x > v.x0 + m && x < v.x1 - m && y > v.y0 + m && y < v.y1 - m;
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
  // Random free point inside a box around (cx, cy), preferably away from players.
  function pointNear(cx, cy, rx, ry, margin, minPlayerDist) {
    minPlayerDist = minPlayerDist || 0;
    let best = null, bestD = -1;
    for (let i = 0; i < 14; i++) {
      const p = inside(cx + rnd(-rx, rx), cy + rnd(-ry, ry), margin);
      if (G.inObstacle(p.x, p.y, margin)) continue;
      const d = nearestPlayerDist(p.x, p.y);
      if (d >= minPlayerDist) return p;
      if (d > bestD) { bestD = d; best = p; }
    }
    return best || inside(cx, cy, margin);
  }

  // ------------------------------------------------------------------
  // Movement helpers (all work through e.vx/e.vy; core integrates)
  // ------------------------------------------------------------------
  // Roam between points near the target; close in quickly when far away.
  function wander(e, dt, speed, minPlayerDist) {
    const t = G.target(e);
    e.wt = (e.wt || 0) - dt;
    if (distTo(e, t) > 560) {
      G.steer(e, t.x, t.y, speed * 1.8 + 40, dt);
      e.wx = null;
      return;
    }
    if (e.wx == null || e.wt <= 0 || e.hitWall || Math.hypot(e.wx - e.x, e.wy - e.y) < 16) {
      const p = pointNear(t.x, t.y, 380, 260, e.r + 20, minPlayerDist);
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
    G.steer(e, p.x, p.y, d > 600 ? speed * 1.8 + 30 : speed, dt);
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
  // Animation rig
  // ------------------------------------------------------------------
  // an.face  smoothed body heading       an.look  smoothed eye direction
  // an.mv    smoothed travel direction    an.spd   smoothed ground speed (px/s)
  // an.gait  stride phase (distance / stride, so feet match ground speed)
  // an.ant   anticipation 0..1 (eased toward an.antT, set by the AI before attacks)
  // an.aux   second eased channel per creature (crouch, tuck, coil...)
  // an.rec   recoil spring (kick() sets it; damped oscillation back to 0)
  // an.sq    stretch from speed
  // an.ch[]  spring-lagged 3D chains (tails, tendrils, vines, roots) in world coords
  function A(e) {
    if (!e.an) {
      const f = e.face || 0;
      e.an = {
        face: f, look: f, mv: f, spd: 0, gait: 0, sq: 0, ant: 0, antT: 0, aux: 0, auxT: 0,
        rec: 0, rv: 0, px: e.x, py: e.y, t: (e.seed || 0) * 1.7, ch: [],
      };
    }
    return e.an;
  }
  function animate(e, dt, o) {
    const an = A(e);
    an.t += dt;
    const dx = e.x - an.px;
    const dy = e.y - an.py;
    an.px = e.x;
    an.py = e.y;
    let d = Math.hypot(dx, dy);
    if (d > 80) d = 0; // teleport: don't count as movement
    const sp = dt > 0 ? d / dt : 0;
    an.spd += (sp - an.spd) * Math.min(1, dt * 8);
    if (d > 0.05) an.mv = lerpAng(an.mv, Math.atan2(dy, dx), Math.min(1, dt * 10));
    an.gait += d / (o.stride || 30);
    const ft = o.face != null ? o.face : aimAt(e);
    an.face = lerpAng(an.face, ft, Math.min(1, dt * (o.turn || 6)));
    an.look = lerpAng(an.look, aimAt(e), Math.min(1, dt * 12));
    an.ant += (an.antT - an.ant) * Math.min(1, dt * (o.antRate || 9));
    an.aux += (an.auxT - an.aux) * Math.min(1, dt * (o.auxRate || 9));
    // semi-implicit damped spring for recoil (slight overshoot = jiggle)
    an.rv += (-220 * an.rec - 15 * an.rv) * dt;
    an.rec += an.rv * dt;
    const st = clamp(an.spd / (o.sref || 500), 0, 0.3);
    an.sq += (st - an.sq) * Math.min(1, dt * 10);
  }
  function kick(e, k) {
    const an = A(e);
    if (k > an.rec) {
      an.rec = k;
      an.rv = 0;
    }
  }
  // Local body space (a = forward, b = right, z = up) -> world point (absolute x, y; z height).
  function wpt(e, a, b, z) {
    const f = e.an.face, c = Math.cos(f), s = Math.sin(f);
    return { x: e.x + a * c - b * s, y: e.y + a * s + b * c, z };
  }
  // Follow-the-leader 3D chain with springy relaxation toward a rest direction.
  // o: { n, seg (x e.r), stiff, wig (yaw), wigP (pitch), freq, curl (yaw/seg), curlP (pitch/seg), floor }
  function chain(e, i, o, ax, ay, az, yaw, pitch, dt, ph, wigMul) {
    const an = A(e);
    const seg = o.seg * e.r;
    const floor = o.floor == null ? 1 : o.floor;
    let c = an.ch[i];
    if (!c || c.length !== o.n + 1) {
      c = an.ch[i] = [];
      for (let k = 0; k <= o.n; k++) {
        c.push({
          x: ax + Math.cos(yaw) * Math.cos(pitch) * seg * k,
          y: ay + Math.sin(yaw) * Math.cos(pitch) * seg * k,
          z: Math.max(floor, az + Math.sin(pitch) * seg * k),
        });
      }
    }
    c[0].x = ax;
    c[0].y = ay;
    c[0].z = az;
    const kk = Math.min(1, o.stiff * dt);
    const wm = wigMul == null ? 1 : wigMul;
    const fr = o.freq || 3;
    for (let k = 1; k <= o.n; k++) {
      const q = c[k - 1], p = c[k];
      const yw = yaw + (o.curl || 0) * k + (o.wig || 0) * wm * Math.sin(an.t * fr - k * 0.7 + (ph || 0));
      const pt = pitch + (o.curlP || 0) * k + (o.wigP || 0) * wm * Math.sin(an.t * fr * 0.8 - k * 0.6 + (ph || 0) + 1.3);
      const cp = Math.cos(pt);
      p.x += (q.x + Math.cos(yw) * cp * seg - p.x) * kk;
      p.y += (q.y + Math.sin(yw) * cp * seg - p.y) * kk;
      p.z += (q.z + Math.sin(pt) * seg - p.z) * kk;
      const dx = p.x - q.x, dy = p.y - q.y, dz = p.z - q.z;
      const d = Math.hypot(dx, dy, dz) || 1;
      p.x = q.x + (dx / d) * seg;
      p.y = q.y + (dy / d) * seg;
      p.z = Math.max(floor, q.z + (dz / d) * seg);
    }
    return c;
  }
  function blink(e) {
    const ph = (A(e).t + (e.seed || 0) * 0.73) % 4.3;
    return ph < 0.16 ? Math.abs(ph / 0.08 - 1) : 1;
  }
  // Two-bone IK with the knee bending upward, in the vertical plane hip -> foot.
  function ik(h, f, l1, l2) {
    const hx = f.x - h.x, hy = f.y - h.y, hz = f.z - h.z;
    const dh = Math.hypot(hx, hy) || 1e-3;
    const d = Math.min(Math.hypot(dh, hz), (l1 + l2) * 0.999);
    const a = Math.atan2(hz, dh) + Math.acos(clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1));
    const ca = Math.cos(a) * l1;
    return { x: h.x + (hx / dh) * ca, y: h.y + (hy / dh) * ca, z: h.z + Math.sin(a) * l1 };
  }
  function taper(n, w0, w1) {
    const out = [];
    for (let i = 0; i < n; i++) out.push(w0 + ((w1 - w0) * i) / Math.max(1, n - 1));
    return out;
  }

  // ------------------------------------------------------------------
  // 3/4-view renderer
  // Parts are queued (ellipsoids, tubes, shaded polygons, eyes, custom),
  // depth-sorted by y + 0.6 z, then painted back to front.
  // ------------------------------------------------------------------
  const VY = 0.6;
  const LIGHT = (() => { const x = -0.45, y = -0.5, z = 0.74, l = Math.hypot(x, y, z); return [x / l, y / l, z / l]; })();
  let FL = 0; // hit-flash amount for the creature being drawn (0..1)

  function rgbOf(hex) {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function mixA(a, b, t) {
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  }
  const rgbS = (c) => `rgb(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])})`;

  // Material: base colour plus derived light, shadow, outline and 6 shade levels.
  const MAT = {};
  function mat(hex) {
    let m = MAT[hex];
    if (m) return m;
    const c = rgbOf(hex), W = [255, 244, 236], K = [8, 5, 14];
    const lite = mixA(c, W, 0.38), dark = mixA(K, c, 0.42), line = mixA(K, c, 0.16);
    m = MAT[hex] = { base: hex, lite: rgbS(lite), dark: rgbS(dark), line: rgbS(line), flash: rgbS(mixA(c, W, 0.75)), lv: [], spr: null };
    for (let i = 0; i < 6; i++) m.lv.push(rgbS(mixA(dark, mixA(c, W, 0.18), i / 5)));
    return m;
  }
  // Shaded ball sprite (outlined), stretched into ellipsoids at draw time.
  function ballSprite(m) {
    if (m.spr) return m.spr;
    const cv = document.createElement('canvas');
    cv.width = cv.height = 64;
    const g = cv.getContext('2d');
    const grd = g.createRadialGradient(32, 31, 0, 32, 32, 30);
    grd.addColorStop(0, m.lite);
    grd.addColorStop(0.5, m.base);
    grd.addColorStop(0.92, m.dark);
    grd.addColorStop(1, m.dark);
    g.fillStyle = grd;
    g.beginPath();
    g.arc(32, 32, 30, 0, TAU);
    g.fill();
    g.strokeStyle = m.line;
    g.lineWidth = 3;
    g.stroke();
    return (m.spr = cv);
  }
  let WHITE = null, SPEC = null;
  function fxSprites() {
    if (WHITE) return;
    WHITE = document.createElement('canvas');
    WHITE.width = WHITE.height = 64;
    let g = WHITE.getContext('2d');
    g.fillStyle = '#fff';
    g.beginPath();
    g.arc(32, 32, 31, 0, TAU);
    g.fill();
    SPEC = document.createElement('canvas');
    SPEC.width = SPEC.height = 32;
    g = SPEC.getContext('2d');
    const grd = g.createRadialGradient(16, 16, 0, 16, 16, 16);
    grd.addColorStop(0, 'rgba(255,255,255,0.75)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 32, 32);
  }
  // Soft additive halo (no white core), cached per colour.
  const HALO = new Map();
  function halo(ctx, col, x, y, R, alpha) {
    let c = HALO.get(col);
    if (!c) {
      c = document.createElement('canvas');
      c.width = c.height = 64;
      const g = c.getContext('2d');
      const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      grd.addColorStop(0, G.hexA(col, 0.32));
      grd.addColorStop(0.4, G.hexA(col, 0.14));
      grd.addColorStop(1, G.hexA(col, 0));
      g.fillStyle = grd;
      g.fillRect(0, 0, 64, 64);
      HALO.set(col, c);
    }
    const gco = ctx.globalCompositeOperation, ga = ctx.globalAlpha;
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = ga * clamp(alpha == null ? 1 : alpha, 0, 1);
    ctx.drawImage(c, x - R, y - R, 2 * R, 2 * R);
    ctx.globalCompositeOperation = gco;
    ctx.globalAlpha = ga;
  }

  // --- draw queue ---
  const Q = [];
  let RE = null, RC = 1, RS = 0;
  function rig(ctx, e, face) {
    RE = e;
    RC = Math.cos(face);
    RS = Math.sin(face);
    Q.length = 0;
    FL = clamp((e.flash || 0) / 0.07, 0, 1);
    fxSprites();
  }
  // Local (forward, right, up) -> offset from the creature's ground centre.
  function L(a, b, z) {
    return { x: a * RC - b * RS, y: a * RS + b * RC, z };
  }
  // World chain point -> offset.
  function off(p) {
    return { x: p.x - RE.x, y: p.y - RE.y, z: p.z };
  }
  const SX = (p) => RE.x + p.x;
  const SY = (p) => RE.y + p.y * VY - p.z;
  const DEP = (p) => p.y + 0.6 * p.z;
  function add3(p, v, k) {
    return { x: p.x + v.x * k, y: p.y + v.y * k, z: p.z + v.z * k };
  }

  // Ellipsoid with semi-axes a (along yaw/pitch), b (sideways), c (up).
  // o.glow: colour for an emissive part; o.bias: depth bias.
  function ell(p, a, b, c, yaw, pitch, m, o) {
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch || 0), sp = Math.sin(pitch || 0);
    const u0 = a * cp * cy, u1 = a * cp * sy * VY - a * sp;
    const v0 = -b * sy, v1 = b * cy * VY;
    const w0 = -c * sp * cy, w1 = -c * sp * sy * VY - c * cp;
    const sxx = u0 * u0 + v0 * v0 + w0 * w0;
    const syy = u1 * u1 + v1 * v1 + w1 * w1;
    const sxy = u0 * u1 + v0 * v1 + w0 * w1;
    const tr = (sxx + syy) / 2, df = Math.sqrt(((sxx - syy) / 2) ** 2 + sxy * sxy);
    Q.push({
      k: 0, d: DEP(p) + ((o && o.bias) || 0), x: SX(p), y: SY(p),
      rx: Math.sqrt(tr + df), ry: Math.sqrt(Math.max(tr - df, 0.25)), rot: 0.5 * Math.atan2(2 * sxy, sxx - syy),
      m, glow: o && o.glow,
    });
  }
  // Round tube through 3D offsets with per-point diameters.
  function tube(pts, ws, m, bias) {
    const sp = [];
    let d = 0;
    for (const p of pts) {
      sp.push(SX(p), SY(p));
      d += DEP(p);
    }
    Q.push({ k: 1, d: d / pts.length + (bias || 0), pts: sp, ws, m });
  }
  // Flat shaded polygon (petals, wings, jaws). Shade comes from its normal vs. the light.
  function poly(pts, m, bias, lw) {
    const a = pts[0], b = pts[(pts.length / 3) | 0], c = pts[((pts.length * 2) / 3) | 0];
    const ux = b.x - a.x, uy = b.y - a.y, uz = b.z - a.z, vx = c.x - a.x, vy = c.y - a.y, vz = c.z - a.z;
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const nl = Math.hypot(nx, ny, nz) || 1;
    nx /= nl; ny /= nl; nz /= nl;
    if (ny + 0.6 * nz < 0) { nx = -nx; ny = -ny; nz = -nz; } // the face we see
    const lit = clamp(0.25 + 0.75 * (nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2]), 0, 1);
    const sp = [];
    let d = 0;
    for (const p of pts) {
      sp.push(SX(p), SY(p));
      d += DEP(p);
    }
    Q.push({ k: 2, d: d / pts.length + (bias || 0), pts: sp, fill: m.lv[Math.round(lit * 5)], m, lw: lw == null ? 1.8 : lw });
  }
  // Eye on a surface with outward normal n (offset vector); hidden when facing away.
  function eye(p, r, n, col, open) {
    const vis = n.y + 0.6 * n.z;
    if (vis < -0.15) return;
    Q.push({ k: 3, d: DEP(p) + r * 2, x: SX(p), y: SY(p), r, col, open: open == null ? 1 : open, fs: clamp(0.45 + vis, 0.45, 1) });
  }
  function custom(d, fn) {
    Q.push({ k: 4, d, fn });
  }

  function paint(ctx) {
    Q.sort((a, b) => a.d - b.d);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const ga = ctx.globalAlpha;
    const lk = RE.an ? RE.an.look : 0;
    for (const it of Q) {
      if (it.k === 0) {
        if (it.glow) halo(ctx, it.glow, it.x, it.y, Math.max(it.rx, it.ry) * 3.2, 0.9);
        ctx.save();
        ctx.translate(it.x, it.y);
        ctx.rotate(it.rot);
        ctx.drawImage(ballSprite(it.m), -it.rx, -it.ry, 2 * it.rx, 2 * it.ry);
        if (FL > 0) {
          ctx.globalAlpha = ga * 0.5 * FL;
          ctx.drawImage(WHITE, -it.rx, -it.ry, 2 * it.rx, 2 * it.ry);
        }
        ctx.restore();
        // specular highlight stays upper-left whatever the part's rotation
        const c = Math.cos(it.rot), s = Math.sin(it.rot);
        const ex = Math.sqrt(it.rx * it.rx * c * c + it.ry * it.ry * s * s);
        const ey = Math.sqrt(it.rx * it.rx * s * s + it.ry * it.ry * c * c);
        const hr = Math.min(ex, ey) * 0.55;
        ctx.globalAlpha = ga * (it.glow ? 0.8 : 0.45);
        ctx.drawImage(SPEC, it.x - ex * 0.36 - hr, it.y - ey * 0.42 - hr, 2 * hr, 2 * hr);
        ctx.globalAlpha = ga;
      } else if (it.k === 1) {
        const P = it.pts, ws = it.ws, n = P.length / 2, m = it.m;
        const seg = (style, wk, add, ox, oy) => {
          ctx.strokeStyle = style;
          for (let i = 0; i < n - 1; i++) {
            const w = (ws[i] + ws[i + 1]) / 2;
            ctx.lineWidth = w * wk + add;
            ctx.beginPath();
            ctx.moveTo(P[i * 2] + ox * w, P[i * 2 + 1] + oy * w);
            ctx.lineTo(P[i * 2 + 2] + ox * w, P[i * 2 + 3] + oy * w);
            ctx.stroke();
          }
        };
        seg(m.line, 1, 3, 0, 0);
        seg(m.base, 1, 0, 0, 0);
        seg(m.dark, 0.36, 0, 0.16, 0.2);
        seg(m.lite, 0.26, 0, -0.16, -0.2);
        if (FL > 0) {
          ctx.globalAlpha = ga * 0.5 * FL;
          seg('#fff', 1, 0, 0, 0);
          ctx.globalAlpha = ga;
        }
      } else if (it.k === 2) {
        const P = it.pts;
        ctx.beginPath();
        ctx.moveTo(P[0], P[1]);
        for (let i = 2; i < P.length; i += 2) ctx.lineTo(P[i], P[i + 1]);
        ctx.closePath();
        ctx.fillStyle = it.fill;
        ctx.fill();
        if (FL > 0) {
          ctx.globalAlpha = ga * 0.5 * FL;
          ctx.fillStyle = '#fff';
          ctx.fill();
          ctx.globalAlpha = ga;
        }
        if (it.lw) {
          ctx.strokeStyle = it.m.line;
          ctx.lineWidth = it.lw;
          ctx.stroke();
        }
      } else if (it.k === 3) {
        const r = it.r, op = it.open;
        halo(ctx, it.col, it.x, it.y, r * 4, 0.55);
        ctx.beginPath();
        ctx.ellipse(it.x, it.y, r * it.fs, r * op, 0, 0, TAU);
        ctx.fillStyle = mat(it.col).flash;
        ctx.fill();
        ctx.strokeStyle = '#120812';
        ctx.lineWidth = 1.2;
        ctx.stroke();
        if (op > 0.25) {
          const px = it.x + Math.cos(lk) * r * 0.4 * it.fs, py = it.y + Math.sin(lk) * r * 0.25 * op;
          ctx.beginPath();
          ctx.ellipse(px, py, r * 0.45 * it.fs, r * 0.55 * op, 0, 0, TAU);
          ctx.fillStyle = '#16050f';
          ctx.fill();
          ctx.beginPath();
          ctx.arc(px - r * 0.16, py - r * 0.2, Math.max(0.8, r * 0.16), 0, TAU);
          ctx.fillStyle = '#fff';
          ctx.fill();
        }
      } else {
        it.fn(ctx);
      }
    }
    Q.length = 0;
  }
  // Soft ground shadow at the collision centre (shrinks with height).
  function shadow(ctx, e, R, lift) {
    const k = clamp(1 - (lift || 0) / 160, 0.5, 1);
    ctx.fillStyle = `rgba(0,0,0,${(0.34 * k).toFixed(3)})`;
    ctx.beginPath();
    ctx.ellipse(e.x, e.y + 2, R * k, R * 0.5 * k, 0, 0, TAU);
    ctx.fill();
    ctx.fillStyle = `rgba(0,0,0,${(0.22 * k).toFixed(3)})`;
    ctx.beginPath();
    ctx.ellipse(e.x, e.y + 2, R * 0.6 * k, R * 0.3 * k, 0, 0, TAU);
    ctx.fill();
  }
  // Dash warning lane on the ground. A faint full-length outline appears at once;
  // a brighter fill then grows from the creature to the landing point as the
  // wind-up runs (k = progress 0..1), so the player can read when it will go.
  function drawLane(ctx, x1, y1, x2, y2, k, col, w, t) {
    const dx = x2 - x1, dy = y2 - y1, d = Math.hypot(dx, dy) || 1;
    const ux = dx / d, uy = dy / d, nx = -uy, ny = ux;
    const pulse = 0.75 + 0.25 * Math.sin(t * 18);
    const w0 = w * 0.5, w1 = 1.5 + w * 0.12;
    const wedge = (f) => {
      const wf = lerp(w0, w1, f);
      ctx.beginPath();
      ctx.moveTo(x1 + nx * w0, y1 + ny * w0);
      ctx.lineTo(x1 + dx * f + nx * wf, y1 + dy * f + ny * wf);
      ctx.lineTo(x1 + dx * f - nx * wf, y1 + dy * f - ny * wf);
      ctx.lineTo(x1 - nx * w0, y1 - ny * w0);
      ctx.closePath();
    };
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    // faint outline of the whole lane
    wedge(1);
    ctx.fillStyle = G.hexA(col, 0.05);
    ctx.fill();
    ctx.strokeStyle = G.hexA(col, 0.22);
    ctx.lineWidth = 1;
    ctx.stroke();
    // fill grows toward the target
    const f = clamp(k, 0, 1);
    if (f > 0.01) {
      wedge(f);
      ctx.fillStyle = G.hexA(col, (0.12 + 0.2 * f) * pulse);
      ctx.fill();
      const hx = x1 + dx * f, hy = y1 + dy * f, hw = lerp(w0, w1, f) + 2;
      ctx.strokeStyle = G.hexA(col, 0.55 + 0.4 * f);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(hx + nx * hw, hy + ny * hw);
      ctx.lineTo(hx - nx * hw, hy - ny * hw);
      ctx.stroke();
    }
    // centre line and chevrons running along it
    ctx.strokeStyle = G.hexA(col, (0.25 + 0.4 * f) * pulse);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.lineWidth = 1.6;
    for (let i = 0; i < 4; i++) {
      const q = (t * 1.6 + i / 4) % 1;
      const px = x1 + dx * q, py = y1 + dy * q;
      const s2 = lerp(w0, w1, q) * 0.8 + 2;
      ctx.strokeStyle = G.hexA(col, (q < f ? 0.5 : 0.15) * (1 - q * 0.5));
      ctx.beginPath();
      ctx.moveTo(px - ux * s2 * 0.6 + nx * s2, py - uy * s2 * 0.6 + ny * s2);
      ctx.lineTo(px, py);
      ctx.lineTo(px - ux * s2 * 0.6 - nx * s2, py - uy * s2 * 0.6 - ny * s2);
      ctx.stroke();
    }
    // landing mark tightens as the wind-up completes
    const R = 4 + w * 0.35 * (1.8 - f);
    ctx.strokeStyle = G.hexA(col, 0.3 + 0.6 * f);
    ctx.lineWidth = 1.5 + f;
    ctx.beginPath();
    ctx.ellipse(x2, y2, R, R * 0.6, 0, 0, TAU);
    ctx.stroke();
    ctx.restore();
  }
  // Ground charge ring: shrinks onto the creature as an attack charges (k 0..1).
  function chargeRing(ctx, e, R, k, col, t) {
    if (k <= 0.02) return;
    const rr = R * (2.1 - 1.1 * k);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = G.hexA(col, 0.15 + 0.55 * k);
    ctx.lineWidth = 1.5 + 2 * k;
    ctx.setLineDash([6, 5]);
    ctx.lineDashOffset = -t * 40;
    ctx.beginPath();
    ctx.ellipse(e.x, e.y + 2, rr, rr * 0.6, 0, 0, TAU);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = G.hexA(col, 0.1 * k);
    ctx.beginPath();
    ctx.ellipse(e.x, e.y + 2, R * 0.9, R * 0.54, 0, 0, TAU);
    ctx.fill();
    ctx.restore();
  }
  // Wind-up tremble: small fast jitter (px) that grows with k.
  function tremble(e, k, amp) {
    const t = A(e).t;
    return { x: Math.sin(t * 71) * k * amp, y: Math.cos(t * 59) * k * amp * 0.6 };
  }
  // Short bright flare (k 0..1), e.g. the instant before a dash.
  function flare(ctx, x, y, R, k, col) {
    if (k <= 0) return;
    halo(ctx, col, x, y, R * (1 + k), k);
    halo(ctx, '#fff1b8', x, y, R * 0.6 * (1 + k), k * 0.8);
  }

  // Leaf-shaped 3D polygon from base point along direction d (unit offset vector),
  // widening along s (unit side vector), with a cup lift along n.
  function leaf(base, d, s, n, len, w, cup) {
    const P = (t, k) => ({
      x: base.x + d.x * len * t + s.x * w * k + n.x * cup * Math.sin(t * Math.PI),
      y: base.y + d.y * len * t + s.y * w * k + n.y * cup * Math.sin(t * Math.PI),
      z: base.z + d.z * len * t + s.z * w * k + n.z * cup * Math.sin(t * Math.PI),
    });
    return [P(0, -0.35), P(0.35, -0.9), P(0.7, -0.75), P(1, 0), P(0.7, 0.75), P(0.35, 0.9), P(0, 0.35)];
  }

  // ==================================================================
  // FLOOR 1 — THE VERDANT WRECK  (3/4-view creatures; floor index 0)
  // ==================================================================

  // --- Sporeling: hovering frilled spore-pod. Strafes at mid range; frills open, then an aimed 3-way fan. ---
  const SPORE_TEN = { n: 5, seg: 0.38, stiff: 6, wig: 0.35, wigP: 0.15, freq: 4, floor: 2 };
  const SPORE_M = { body: '#a8466a', frill: '#d2638a', ten: '#7c3a63' };
  G.ENEMIES.sporeling = {
    name: 'Sporeling', hp: 30, r: 12, speed: 75, color: C.pink, bc: C.pink, echo: 2,
    init(e) {
      e.cd = rnd(0.9, 1.8);
      e.sd = e.seed % 2 < 1 ? 1 : -1;
      A(e);
    },
    update(e, dt, rate) {
      const an = A(e);
      keepRange(e, dt, 210, 75, 70 * e.sd);
      if (e.hitWall) e.sd = -e.sd;
      e.cd -= dt;
      an.antT = inRange(e) ? clamp(1 - e.cd / 0.6, 0, 1) : 0;
      if (e.cd <= 0) {
        if (!inRange(e)) e.cd = 0.4;
        else {
          e.cd = rnd(1.7, 2.1) / rate;
          const n = e.elite ? 5 : 3;
          if (room(n)) G.fan(e.x, e.y, aimAt(e), n, 0.22, 170, 7, C.pink);
          kick(e, 1);
        }
      }
      animate(e, dt, { turn: 6, stride: e.r * 1.4 });
      const z = G.ENEMIES.sporeling.hover(e);
      for (let i = 0; i < 3; i++) {
        const p = wpt(e, -0.2 * e.r, (i - 1) * 0.35 * e.r, z - 0.55 * e.r);
        chain(e, i, SPORE_TEN, p.x, p.y, p.z, an.face + Math.PI + (i - 1) * 0.35, -1.0, dt, i * 1.3);
      }
    },
    hover(e) {
      const an = A(e);
      return e.r * (1.6 + 0.55 * an.ant) + Math.sin(an.t * 2.4) * e.r * 0.18 * (1 - an.ant) + an.rec * e.r * 0.25;
    },
    draw(ctx, e) {
      const an = A(e), r = e.r, z = G.ENEMIES.sporeling.hover(e);
      const MB = mat(SPORE_M.body), MF = mat(SPORE_M.frill), MT = mat(SPORE_M.ten), MG = mat(C.pink);
      shadow(ctx, e, r * 0.95, z);
      chargeRing(ctx, e, r * 1.2, an.ant, C.pink, an.t);
      const jt = tremble(e, an.ant, 1.2);
      ctx.save();
      ctx.translate(jt.x, jt.y);
      rig(ctx, e, an.face);
      // body (stretches with speed, puffs up in the wind-up, jiggles on recoil)
      const puff = 1 + 0.18 * an.ant;
      ell(L(0, 0, z), r * 0.82 * (1 + an.sq * 0.5 - an.rec * 0.08) * puff, r * 0.78 * puff, r * 0.74 * (1 + an.rec * 0.12) * puff, an.face, 0, MB);
      // speckles
      for (let k = 0; k < 3; k++) ell(L(-0.35 * r, (k - 1) * 0.35 * r, z + 0.55 * r), r * 0.11, r * 0.11, r * 0.06, an.face, 0, MF, { bias: 1 });
      // frill petals: fold up around the body at rest, flare open to fire, snap shut on the shot
      const open = clamp(0.15 + 0.85 * an.ant - an.rec * 0.6, -0.2, 1.1);
      const up = L(0, 0, 1);
      for (let k = 0; k < 4; k++) {
        const a = Math.PI / 4 + (k * Math.PI) / 2 + Math.sin(an.t * 3 + k) * 0.08;
        const tilt = lerp(1.15, 0.12, open);
        const d = L(Math.cos(a) * Math.cos(tilt), Math.sin(a) * Math.cos(tilt), Math.sin(tilt));
        const s = L(-Math.sin(a), Math.cos(a), 0);
        const base = L(Math.cos(a) * r * 0.55, Math.sin(a) * r * 0.55, z + r * 0.1);
        poly(leaf(base, d, s, up, r * (0.7 + 0.7 * open), r * (0.3 + 0.12 * open), r * 0.08), an.ant > 0.5 ? MG : MF);
      }
      // tendrils
      for (let i = 0; i < 3; i++) {
        const c = an.ch[i];
        if (c) tube(c.map(off), taper(c.length, r * 0.26, r * 0.06), MT);
      }
      // spore vent on top glows before firing
      if (an.ant > 0.05) ell(L(0.2 * r, 0, z + 0.7 * r), r * 0.14 * (1 + 2 * an.ant), r * 0.14 * (1 + 2 * an.ant), r * 0.1 * (1 + an.ant), an.face, 0, mat(C.gold), { glow: C.gold, bias: 2 });
      // big single eye (wide open while charging)
      eye(L(0.72 * r * puff, 0, z + 0.12 * r), r * (0.28 + 0.08 * an.ant), L(1, 0, 0.2), C.pink, an.ant > 0.2 ? 1 : blink(e));
      paint(ctx);
      ctx.restore();
      e.artH = z + r;
    },
  };

  // --- Thornspire: bulb on four root legs; thorn arms whirl up and spray a spiral. ---
  const SPIRE_ARM = { n: 5, seg: 0.3, stiff: 9, wig: 0.08, freq: 4, curl: 0, curlP: -0.1, floor: 4 };
  const SPIRE_M = { bark: '#7a4c2e', root: '#5c4a2c', thorn: '#d9824a', knob: '#a8693e' };
  G.ENEMIES.thornspire = {
    name: 'Thornspire', hp: 46, r: 15, speed: 25, color: C.orange, bc: C.orange, echo: 3,
    init(e) {
      e.cd = rnd(0.9, 1.9);
      e.state = 'idle';
      e.spin = (e.seed % 2 < 1 ? 1 : -1) * 2.3;
      e.a = 0;
      e.fire = 0;
      e.rot = Math.random() * TAU;
      A(e);
    },
    update(e, dt, rate) {
      const an = A(e);
      wander(e, dt, 25);
      e.rot += dt * (e.state === 'burst' ? e.spin * 1.3 : 0.5 * Math.sign(e.spin));
      if (e.state === 'idle') {
        e.cd -= dt;
        an.antT = inRange(e) ? clamp(1 - e.cd / 0.8, 0, 1) : 0;
        an.auxT = 0;
        if (e.cd <= 0) {
          if (!inRange(e)) e.cd = 0.4;
          else {
            e.state = 'burst';
            e.bt = 1.6;
            e.fire = 0;
            e.a = aimAt(e);
          }
        }
      } else {
        an.antT = 1;
        an.auxT = 1;
        e.a += e.spin * dt;
        e.fire -= dt;
        const arms = e.elite ? 3 : 2;
        while (e.fire <= 0) {
          e.fire += 0.12 / rate;
          if (!room(arms)) continue;
          for (let k = 0; k < arms; k++) G.eShot(e.x, e.y, e.a + (k * TAU) / arms, 140, 6, C.orange);
          kick(e, 0.18);
        }
        e.bt -= dt;
        if (e.bt <= 0) {
          e.state = 'idle';
          e.cd = 2.2 / rate;
        }
      }
      animate(e, dt, { turn: 2, stride: e.r * 1.1, antRate: 7, auxRate: 6 });
      // Wind-up: the arms straighten and lift high into a wide crown above the bulb
      // (visible from any side). Burst: they swing down level and whirl.
      const up = an.ant * (1 - an.aux), lvl = an.aux;
      SPIRE_ARM.curl = -(0.42 * (1 - an.ant) + 0.12 * lvl) * Math.sign(e.spin);
      SPIRE_ARM.curlP = lerp(-0.1, -0.04, up);
      SPIRE_ARM.seg = 0.27 + 0.13 * an.ant;
      SPIRE_ARM.stiff = 9 + 6 * up;
      const top = e.r * (2.0 + 0.25 * up);
      const pitch = lerp(lerp(1.0, 1.05, up), 0.15, lvl);
      for (let k = 0; k < 3; k++) {
        const a = e.rot + (k * TAU) / 3;
        chain(e, k, SPIRE_ARM, e.x + Math.cos(a) * e.r * 0.28, e.y + Math.sin(a) * e.r * 0.28, top, a, pitch, dt, k * 2, 1 - 0.8 * up);
      }
    },
    draw(ctx, e) {
      const an = A(e), r = e.r;
      const MB = mat(SPIRE_M.bark), MR = mat(SPIRE_M.root), MT = mat(SPIRE_M.thorn), MK = mat(SPIRE_M.knob), MG = mat(C.gold), MO = mat(C.orange);
      const w = an.ant * (1 - an.aux); // wind-up only
      shadow(ctx, e, r * 1.3, 0);
      chargeRing(ctx, e, r * 1.5, w, C.orange, an.t);
      const jt = tremble(e, w, 1.6);
      ctx.save();
      ctx.translate(jt.x, jt.y);
      if (an.ant > 0.05) halo(ctx, C.orange, e.x, e.y - r * 1.1, r * (1.6 + 1.4 * an.ant), 0.5 * an.ant);
      rig(ctx, e, an.face);
      const swell = 1 + 0.16 * w + 0.06 * an.aux - an.rec * 0.05;
      // root legs with a slow creeping gait
      const md = an.mv - an.face, mv = clamp(an.spd / 30, 0, 1);
      for (let k = 0; k < 4; k++) {
        const ha = Math.PI / 4 + (k * Math.PI) / 2;
        const ph = an.gait * TAU + (k % 2) * Math.PI;
        const st = Math.sin(ph) * r * 0.3 * mv;
        const hip = L(Math.cos(ha) * r * 0.42, Math.sin(ha) * r * 0.42, r * 0.6);
        const foot = L(Math.cos(ha) * r * 1.4 + Math.cos(md) * st, Math.sin(ha) * r * 1.4 + Math.sin(md) * st, Math.max(0, Math.cos(ph)) * r * 0.3 * mv);
        tube([hip, ik(hip, foot, r * 0.7, r * 0.75), foot], [r * 0.32, r * 0.24, r * 0.14], MR);
      }
      // bulb + bark knobs
      ell(L(0, 0, r * 1.05), r * 0.8 * swell, r * 0.8 * swell, r * 0.92 * swell, an.face, 0, MB);
      // knobs light up from inside as it charges
      const hot = an.ant > 0.35;
      for (let k = 0; k < 7; k++) {
        const a = (k * TAU) / 7 + 0.3;
        ell(L(Math.cos(a) * r * 0.74 * swell, Math.sin(a) * r * 0.74 * swell, r * (k % 2 ? 0.75 : 1.25)), r * 0.15, r * 0.15, r * 0.15, an.face, 0, hot ? MG : MK, hot ? { glow: C.orange } : undefined);
      }
      // neck
      ell(L(0, 0, r * 1.9), r * 0.36, r * 0.36, r * 0.3, an.face, 0, MB);
      // whirling thorn arms
      for (let k = 0; k < 3; k++) {
        const c = an.ch[k];
        if (!c) continue;
        const pts = c.map(off);
        tube(pts, taper(pts.length, r * 0.3, r * 0.08), MT);
        for (const i of [2, 4]) {
          const p = pts[i], q = pts[i - 1];
          const dx = p.x - q.x, dy = p.y - q.y, dl = Math.hypot(dx, dy) || 1;
          const sx = (-dy / dl) * Math.sign(e.spin), sy = (dx / dl) * Math.sign(e.spin);
          poly([
            { x: p.x - (dx / dl) * r * 0.12, y: p.y - (dy / dl) * r * 0.12, z: p.z },
            { x: p.x + sx * r * 0.32, y: p.y + sy * r * 0.32, z: p.z + r * 0.08 },
            { x: p.x + (dx / dl) * r * 0.12, y: p.y + (dy / dl) * r * 0.12, z: p.z },
          ], MT, 1, 1.2);
        }
        // light runs up the arm from base to tip, then the tip swells
        const lit = an.ant * (pts.length + 1);
        for (let i = 1; i < pts.length - 1; i++) {
          if (i < lit) ell(pts[i], r * 0.1, r * 0.1, r * 0.1, 0, 0, MG, { glow: i + 1 >= lit ? C.orange : null, bias: 2 });
        }
        const ts = r * (0.14 + 0.34 * clamp(an.ant * 1.4 - 0.4, 0, 1));
        ell(pts[pts.length - 1], ts, ts, ts, 0, 0, an.ant > 0.3 ? MG : MO, { glow: an.ant > 0.3 ? C.orange : null, bias: 3 });
      }
      // eye cluster on the bulb front
      const op = blink(e);
      for (const [b, z] of [[-0.32, 1.2], [0, 1.0], [0.32, 1.2]]) {
        eye(L(r * 0.74 * swell, b * r, z * r), r * (0.13 + 0.05 * w), L(1, b, 0.2), C.orange, op);
      }
      paint(ctx);
      ctx.restore();
      e.artH = r * (2.6 + 1.2 * w);
    },
  };

  // --- Bloomer: floating bell creature. Swells, then pops a radial ring and jets upward. ---
  const BLOOM_TEN = { n: 6, seg: 0.34, stiff: 5, wig: 0.3, wigP: 0.12, freq: 3.5, floor: 2 };
  const BLOOM_M = { bell: '#c99a3e', lobe: '#e0b456', ten: '#b8703a' };
  G.ENEMIES.bloomer = {
    name: 'Bloomer', hp: 40, r: 14, speed: 45, color: C.gold, bc: C.gold, echo: 3,
    init(e) {
      e.cd = rnd(1.2, 2.2);
      e.off = Math.random() * TAU;
      e.charge = 0;
      A(e);
    },
    update(e, dt, rate) {
      const an = A(e);
      e.cd -= dt;
      e.charge = clamp(1 - e.cd / 0.45, 0, 1);
      if (e.charge > 0) brake(e, dt, 8);
      else wander(e, dt, 45);
      an.antT = inRange(e) ? clamp(1 - e.cd / 0.65, 0, 1) : 0;
      if (e.cd <= 0) {
        if (!inRange(e)) e.cd = 0.5;
        else {
          e.cd = 2.6 / rate;
          const n = e.elite ? 14 : 10;
          if (room(n * 2)) {
            G.ring(e.x, e.y, n, e.off, 120, 8, C.gold);
            if (e.elite) G.ring(e.x, e.y, n, e.off + Math.PI / n, 85, 7, C.orange);
          }
          e.off += Math.PI / n; // alternate so consecutive rings interleave
          G.particles(e.x, e.y, 8, C.gold, 140, 0.35, 2);
          kick(e, 1.2);
        }
      }
      animate(e, dt, { face: an.mv, turn: 2.5, stride: e.r * 2 });
      const z = G.ENEMIES.bloomer.hover(e), R = G.ENEMIES.bloomer.bell(e);
      const n = e.elite ? 8 : 6;
      for (let i = 0; i < n; i++) {
        const a = (i * TAU) / n + 0.3;
        const p = wpt(e, Math.cos(a) * R * 0.62, Math.sin(a) * R * 0.62, z - R * 0.2);
        chain(e, i, BLOOM_TEN, p.x, p.y, p.z, an.face + a, -1.3 + an.rec * 0.5 + an.ant * 0.95, dt, i * 1.1, 1 + an.rec - 0.6 * an.ant);
      }
    },
    hover(e) {
      const an = A(e);
      return e.r * 2.2 + Math.sin(an.t * 1.6) * e.r * 0.22 + an.rec * e.r * 0.35;
    },
    bell(e) {
      const an = A(e);
      return e.r * (0.95 + 0.06 * Math.sin(an.t * 4) * (1 - an.ant) + 0.42 * an.ant - 0.3 * an.rec);
    },
    draw(ctx, e) {
      const an = A(e), r = e.r, z = G.ENEMIES.bloomer.hover(e), R = G.ENEMIES.bloomer.bell(e);
      const MB = mat(BLOOM_M.bell), ML = mat(BLOOM_M.lobe), MT = mat(BLOOM_M.ten), MG = mat(C.gold);
      shadow(ctx, e, R * 0.95, z);
      chargeRing(ctx, e, r * 1.4, an.ant, C.gold, an.t);
      const jt = tremble(e, an.ant, 1.4);
      ctx.save();
      ctx.translate(jt.x, jt.y);
      if (an.ant > 0.05) halo(ctx, C.gold, e.x, e.y - z, R * (1.8 + an.ant), 0.5 * an.ant);
      rig(ctx, e, an.face);
      for (const c of an.ch) if (c) tube(c.map(off), taper(c.length, r * 0.2, r * 0.05), MT);
      // dome bell with a scalloped skirt of lobes
      ell(L(0, 0, z), R, R, R * 0.66, an.face, 0, MB);
      for (let i = 0; i < 10; i++) {
        const a = (i * TAU) / 10 + an.t * 0.15;
        ell(L(Math.cos(a) * R * 0.95, Math.sin(a) * R * 0.95, z - R * 0.12), R * 0.22, R * 0.22, R * 0.17, an.face, 0, an.ant > 0.55 ? MG : ML, an.ant > 0.55 ? { glow: C.gold } : undefined);
      }
      // glowing organs on top swell with the charge
      for (let i = 0; i < 4; i++) {
        const a = (i * TAU) / 4 - an.t * 0.5;
        const s = R * (0.13 + 0.12 * an.ant);
        ell(L(Math.cos(a) * R * 0.34, Math.sin(a) * R * 0.34, z + R * 0.5), s, s, s * 0.8, an.face, 0, MG, { glow: an.ant > 0.2 ? C.gold : null, bias: 2 });
      }
      eye(L(R * 0.86, 0, z + R * 0.05), r * 0.17, L(1, 0, 0.3), C.gold, an.ant > 0.2 ? 1 : blink(e));
      paint(ctx);
      ctx.restore();
      e.artH = z + R * 0.8;
    },
  };

  // --- Lunger: six-legged stalker with a scorpion tail. Crouches, dashes, snaps a ring burst. ---
  const LUNG_TAIL = { n: 6, seg: 0.34, stiff: 8, wig: 0.22, freq: 6, curlP: 0.3, floor: 4 };
  const LUNG_M = { shell: '#7a2d72', plate: '#a9449b', leg: '#5a2456', jaw: '#e0a24a' };
  G.ENEMIES.lunger = {
    name: 'Lunger', hp: 38, r: 13, speed: 60, color: C.magenta, bc: C.magenta, echo: 3,
    init(e) {
      e.state = 'stalk';
      e.st = rnd(1.1, 2.0);
      e.sd = e.seed % 2 < 1 ? 1 : -1;
      e.face = 0;
      A(e);
    },
    update(e, dt, rate) {
      const an = A(e);
      an.antT = e.state === 'wind' ? 1 : 0;
      an.auxT = e.state === 'dash' ? 1 : 0;
      if (e.state === 'stalk') {
        keepRange(e, dt, 170, 60, 40 * e.sd);
        if (e.hitWall) e.sd = -e.sd;
        e.face = an.face;
        e.st -= dt;
        if (e.st <= 0) {
          if (!inRange(e)) e.st = 0.4;
          else startWind(e, 0.75 / Math.min(rate, 1.3), 160, 340, 90);
        }
      } else if (e.state === 'wind') {
        brake(e, dt, 10);
        e.st -= dt;
        if (e.st <= 0) e.state = 'dash';
      } else if (e.state === 'dash') {
        if (dashStep(e, dt, 520, 0.7)) {
          const n = e.elite ? 12 : 8;
          if (room(n)) G.ring(e.x, e.y, n, Math.random() * TAU, 150, 7, C.magenta);
          G.particles(e.x, e.y, 10, C.magenta, 180, 0.4, 2);
          kick(e, 1);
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
      const locked = e.state === 'wind' || e.state === 'dash';
      animate(e, dt, { face: locked ? e.face : undefined, turn: locked ? 14 : 5, stride: e.r * 1.6, sref: 520 });
      const bz = G.ENEMIES.lunger.bodyZ(e);
      // wind-up: the tail swings up and arches forward over the head
      LUNG_TAIL.curlP = 0.3 - 0.16 * an.ant;
      LUNG_TAIL.seg = 0.34 + 0.08 * an.ant;
      LUNG_TAIL.stiff = 8 + 6 * an.ant;
      const rb = G.ENEMIES.lunger.rear(e);
      const p = wpt(e, -1.0 * e.r + rb, 0, bz + 0.15 * e.r);
      chain(e, 0, LUNG_TAIL, p.x, p.y, p.z, an.face + Math.PI, 0.25 + an.ant * 1.0, dt, an.gait * 2, (0.5 + clamp(an.spd / 80, 0, 1)) * (1 - 0.7 * an.ant));
    },
    bodyZ(e) {
      const an = A(e);
      return e.r * (0.8 - 0.42 * an.ant + 0.1 * an.aux + 0.04 * Math.sin(an.gait * TAU * 2));
    },
    // body pulled back over its hind legs during the wind-up (local forward offset)
    rear(e) {
      return -0.38 * e.r * A(e).ant;
    },
    draw(ctx, e) {
      const an = A(e), r = e.r, bz = G.ENEMIES.lunger.bodyZ(e);
      const MS = mat(LUNG_M.shell), MP = mat(LUNG_M.plate), ML = mat(LUNG_M.leg), MJ = mat(LUNG_M.jaw);
      const wk = e.state === 'wind' ? clamp(1 - e.st / e.wind, 0, 1) : 0;
      if (e.state === 'wind') drawLane(ctx, e.x, e.y, e.tx, e.ty, wk, C.magenta, r * 2, an.t);
      shadow(ctx, e, r * 1.35, 0);
      const crouch = an.ant, tuck = an.aux;
      // rear back and tremble like a loaded spring
      const rb = G.ENEMIES.lunger.rear(e), jt = tremble(e, crouch, 1.3);
      const fc = Math.cos(an.face), fs = Math.sin(an.face);
      const RB = { x: e.x + fc * rb + jt.x, y: e.y + fs * rb + jt.y, an, flash: e.flash, seed: e.seed };
      if (crouch > 0.1) halo(ctx, C.magenta, RB.x, RB.y - r * 1.2, r * (1.5 + 1.5 * crouch), 0.45 * crouch);
      rig(ctx, RB, an.face);
      // six legs, tripod gait; crouch spreads them, dashing tucks them back
      const md = an.mv - an.face, mv = clamp(an.spd / 60, 0, 1) * (1 - tuck);
      const LEGS = [[0.32, 0.95, 0], [-0.05, 0.2, 1], [-0.42, -0.65, 0]];
      for (const s of [-1, 1]) {
        for (const [hx, fx0, ph0] of LEGS) {
          const ph = an.gait * TAU + (ph0 ^ (s > 0 ? 1 : 0)) * Math.PI;
          const st = Math.sin(ph) * r * 0.34 * mv;
          const spread = 1 + 0.2 * crouch;
          let fx = fx0 * r * spread + Math.cos(md) * st, fy = s * r * 1.1 * spread + Math.sin(md) * st;
          fx = lerp(fx, hx * r - r * 0.6, tuck * 0.7) - rb * 0.8;
          fy = lerp(fy, s * r * 0.6, tuck * 0.7);
          const hip = L(hx * r, s * r * 0.3, bz);
          const foot = L(fx, fy, Math.max(0, Math.cos(ph)) * r * 0.32 * mv + tuck * r * 0.3);
          tube([hip, ik(hip, foot, r * 0.62, r * 0.72), foot], [r * 0.2, r * 0.16, r * 0.08], ML);
        }
      }
      const stretch = 1 + an.sq * 0.8;
      // abdomen, thorax, head
      ell(L(-0.62 * r * stretch, 0, bz + 0.1 * r), r * 0.55, r * 0.44, r * 0.38, an.face, -0.12, MS);
      ell(L(0, 0, bz), r * 0.5 * stretch, r * 0.4, r * 0.34, an.face, 0, MS);
      // dorsal plates
      const plateHot = crouch > 0.3, MPG = mat(C.magenta);
      for (let k = 0; k < 3; k++) ell(L(-r * (0.85 - k * 0.32) * stretch, 0, bz + r * (0.42 - k * 0.04)), r * 0.2, r * 0.3, r * 0.08, an.face, 0, plateHot ? MPG : MP, plateHot ? { bias: 1, glow: C.magenta } : { bias: 1 });
      // head lifts up in the wind-up (rearing)
      const hz = bz + 0.12 * r + crouch * 0.32 * r;
      ell(L(0.62 * r * stretch, 0, hz), r * 0.38, r * 0.33, r * 0.3, an.face, 0.1 + crouch * 0.35, MS);
      // mandibles: gape wide in the wind-up, snap shut on stop
      const open = clamp(0.15 + 1.25 * crouch - 0.9 * Math.max(0, an.rec), -0.1, 1.4);
      for (const s of [-1, 1]) {
        const a0 = s * (0.15 + 0.55 * open);
        const base = L(0.9 * r * stretch, s * 0.14 * r, hz - 0.08 * r);
        const d = L(Math.cos(a0), Math.sin(a0), 0), sd = L(-Math.sin(a0) * s, Math.cos(a0) * s, 0);
        const ml = 1 + 0.35 * crouch;
        poly([
          base,
          add3(add3(base, d, r * 0.3 * ml), sd, r * 0.12),
          add3(add3(base, d, r * 0.62 * ml), sd, -r * 0.08),
          add3(add3(base, d, r * 0.32 * ml), sd, -r * 0.06),
        ], MJ, 1, 1.4);
      }
      const ob = crouch > 0.2 ? 1 : blink(e);
      for (const s of [-1, 1]) eye(L(0.86 * r * stretch, s * 0.17 * r, hz + 0.18 * r), r * (0.1 + 0.05 * crouch), L(0.8, s * 0.5, 0.4), C.magenta, ob);
      // scorpion tail with a glowing stinger
      const c = an.ch[0];
      if (c) {
        const pts = c.map(off);
        tube(pts, taper(pts.length, r * 0.34, r * 0.12), MS);
        const sg = r * (0.17 + 0.2 * crouch);
        ell(pts[pts.length - 1], sg, sg, sg * 1.15, 0, 0, crouch > 0.2 ? mat(C.pale) : mat(C.magenta), { glow: an.ant > 0.2 ? C.magenta : null, bias: 2 });
      }
      paint(ctx);
      // bright flash in the last instant before it goes
      if (e.state === 'wind' && e.st < 0.12) flare(ctx, RB.x, RB.y - bz, r * 1.4, 1 - e.st / 0.12, C.magenta);
      e.artH = r * (2.4 + 0.8 * crouch);
    },
  };

  // ==================================================================
  // FLOOR 2 — THE GLASS EXPANSE  (3/4-view creatures; floor index 1)
  // Rafi's mirror field, left running under the stars: bronze, sandstone,
  // amber glass. Bullets stay warm (ember / rose / hot pink / amber).
  // ==================================================================

  // Shaded flat pane from a base point: d = length direction, s = width direction (unit offsets).
  function pane(base, d, s, len, w, taperK) {
    const tk = taperK == null ? 0.5 : taperK;
    return [
      add3(base, s, -w * tk),
      add3(add3(base, d, len * 0.85), s, -w),
      add3(base, d, len),
      add3(add3(base, d, len * 0.85), s, w),
      add3(base, s, w * tk),
    ];
  }
  const lin = (a, b, ka, kb) => ({ x: a.x * ka + b.x * kb, y: a.y * ka + b.y * kb, z: a.z * ka + b.z * kb });
  // Four-point twinkle (mirror glint), additive.
  function glint(g, x, y, R, a, col) {
    if (a <= 0.02) return;
    g.save();
    g.globalCompositeOperation = 'lighter';
    g.strokeStyle = G.hexA(col || '#fff1b8', a);
    g.lineWidth = 1.4;
    g.beginPath();
    g.moveTo(x - R, y); g.lineTo(x + R, y);
    g.moveTo(x, y - R * 0.8); g.lineTo(x, y + R * 0.8);
    g.stroke();
    g.restore();
    halo(g, col || '#ffd24a', x, y, R * 1.2, a * 0.8);
  }

  // --- Prism Sentinel: one of Rafi's mirror posts on three heavy legs. A faceted mirror
  // dish with a lens eye. Stream wind-up: braces low and dips the dish at you, the lens
  // brightens. Orb wind-up: two side mirrors unfold wide and the dish tilts up to lob. ---
  const PRISM_M = { stone: '#6b5638', bronze: '#a87a3e', leg: '#5e4a30', mirror: '#ead6a4', foot: '#3e3122' };
  function prismThink(e, dt, rate) {
    keepRange(e, dt, 260, 30, 0);
    e.face = lerpAng(e.face, aimAt(e), Math.min(1, dt * 1.8));
    if (e.state === 'rest') {
      e.cd -= dt;
      if (e.cd > 0) return;
      if (!inRange(e)) { e.cd = 0.4; return; }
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
        kick(e, 1.3);
      }
    } else {
      e.st -= dt;
      e.fire -= dt;
      while (e.fire <= 0) {
        e.fire += 0.1 / rate;
        const a = e.face + Math.sin((e.t || 0) * 7) * 0.12;
        if (!room(3)) continue;
        G.eShot(e.x, e.y, a, 220, 6, C.rose);
        if (e.elite) {
          G.eShot(e.x, e.y, a + 0.2, 220, 6, C.rose);
          G.eShot(e.x, e.y, a - 0.2, 220, 6, C.rose);
        }
      }
      if (e.st <= 0) {
        e.state = 'rest';
        e.cd = 1.6 / rate;
        e.mode = 1;
        kick(e, 0.6);
      }
    }
  }
  G.ENEMIES.prism = {
    name: 'Prism Sentinel', hp: 110, r: 19, speed: 30, color: C.ember, bc: C.rose, echo: 6,
    init(e) {
      e.cd = rnd(1.0, 2.0);
      e.mode = Math.random() < 0.5 ? 0 : 1;
      e.state = 'rest';
      e.face = 0;
      e.fire = 0;
      A(e);
    },
    update(e, dt, rate) {
      const an = A(e);
      prismThink(e, dt, rate);
      if (e.state === 'rest') {
        an.antT = inRange(e) ? clamp(1 - e.cd / 0.6, 0, 1) : 0;
        an.auxT = 0;
      } else {
        an.antT = 1;
        an.auxT = 1;
      }
      animate(e, dt, { face: e.face, turn: 20, stride: e.r * 1.3, antRate: 8 });
    },
    draw(ctx, e) {
      const an = A(e), r = e.r;
      const MS = mat(PRISM_M.stone), MB = mat(PRISM_M.bronze), ML = mat(PRISM_M.leg), MM = mat(PRISM_M.mirror), MF = mat(PRISM_M.foot);
      const orb = e.state === 'rest' && e.mode === 1;
      const w = an.ant * (1 - an.aux);
      const wing = orb ? w : 0;
      const brace = Math.max(an.aux, orb ? 0 : w);
      const col = orb ? C.ember : C.rose;
      shadow(ctx, e, r * 1.45, 0);
      chargeRing(ctx, e, r * 1.5, w, col, an.t);
      const jt = tremble(e, w * 0.8 + an.aux * 0.5, 1.2);
      ctx.save();
      ctx.translate(jt.x, jt.y);
      rig(ctx, e, an.face);
      const bz = r * (0.95 - 0.28 * brace);
      // three heavy legs, one step at a time; they splay wide to brace
      const md = an.mv - an.face, mv = clamp(an.spd / 25, 0, 1);
      for (let k = 0; k < 3; k++) {
        const ha = Math.PI + (k * TAU) / 3;
        const ph = an.gait * TAU + (k * TAU) / 3;
        const lift = Math.max(0, Math.sin(ph)) * r * 0.35 * mv;
        const st = Math.cos(ph) * r * 0.25 * mv;
        const spread = 1.35 + 0.3 * brace;
        const hip = L(Math.cos(ha) * r * 0.55, Math.sin(ha) * r * 0.55, bz);
        const foot = L(Math.cos(ha) * r * spread + Math.cos(md) * st, Math.sin(ha) * r * spread + Math.sin(md) * st, lift);
        tube([hip, ik(hip, foot, r * 0.72, r * 0.8), foot], [r * 0.34, r * 0.27, r * 0.2], ML);
        ell(add3(foot, L(0, 0, 1), r * 0.05), r * 0.28, r * 0.24, r * 0.1, an.face + ha, 0, MF);
      }
      // sandstone drum with a bronze band and glass crust
      ell(L(0, 0, bz), r * 0.9, r * 0.9, r * 0.52, an.face, 0, MS);
      for (let i = 0; i < 8; i++) {
        const a = (i * TAU) / 8 + 0.2;
        ell(L(Math.cos(a) * r * 0.86, Math.sin(a) * r * 0.86, bz - r * 0.05), r * 0.1, r * 0.1, r * 0.1, an.face, 0, MB);
      }
      for (const [a, h] of [[2.3, 0.5], [3.6, 0.38], [4.4, 0.45]]) {
        const p = L(Math.cos(a) * r * 0.5, Math.sin(a) * r * 0.5, bz + r * 0.35);
        poly([add3(p, L(Math.cos(a + 1.6), Math.sin(a + 1.6), 0), r * 0.12), L(Math.cos(a) * r * 0.62, Math.sin(a) * r * 0.62, bz + r * (0.35 + h)), add3(p, L(Math.cos(a - 1.6), Math.sin(a - 1.6), 0), r * 0.12)], MM, 1, 1.2);
      }
      // neck
      const N0 = L(0, 0, bz + r * 0.3), N1 = L(r * 0.05, 0, bz + r * 0.95);
      tube([N0, N1], [r * 0.44, r * 0.34], MB);
      // dish: dips toward you to stream, tilts up to lob
      const pitch = -0.08 - 0.32 * brace + 0.45 * wing - an.rec * 0.35;
      const H = L(r * 0.12, 0, bz + r * 1.6);
      const n = L(Math.cos(pitch), 0, Math.sin(pitch)), u = L(0, 1, 0), v = L(-Math.sin(pitch), 0, Math.cos(pitch));
      const R = r * 0.8;
      for (const s of [-1, 1]) tube([N1, add3(N1, u, s * R * 0.75), add3(H, u, s * R * 1.02)], [r * 0.18, r * 0.16, r * 0.14], MB);
      ell(add3(H, n, -r * 0.17), r * 0.2, R * 1.04, R * 1.04, an.face, pitch, MB);
      ell(add3(add3(H, n, -r * 0.3), v, R * 1.02), r * 0.12, r * 0.12, r * 0.2, an.face, pitch, MB);
      // side mirrors: folded flat behind the dish, swing out wide for the orb volley
      const fold = lerp(1.5, 0.08, wing);
      for (const s of [-1, 1]) {
        const hinge = add3(add3(H, u, s * R * 1.02), n, -r * 0.06);
        const d = lin(u, n, s * Math.cos(fold), -Math.sin(fold));
        poly([add3(hinge, v, -R * 0.55), add3(add3(hinge, d, R * 1.05), v, -R * 0.4), add3(add3(hinge, d, R * 1.2), v, R * 0.15), add3(add3(hinge, d, R * 0.9), v, R * 0.6), add3(hinge, v, R * 0.55)], MM, 0.5, 1.6);
      }
      // faceted mirror face + lens eye, when the dish faces the camera
      const vis = n.y + 0.6 * n.z;
      const charge = clamp(w + an.aux * 0.6, 0, 1);
      if (vis > -0.05) {
        const C0 = add3(H, n, r * 0.03), pts = [];
        for (let i = 0; i < 6; i++) {
          const a = (i * TAU) / 6 + Math.PI / 6;
          const p = add3(add3(C0, u, Math.cos(a) * R * 0.95), v, Math.sin(a) * R * 0.95);
          pts.push(SX(p), SY(p));
        }
        const cx = SX(C0), cy = SY(C0), t = an.t, lit = 0.35 + 0.65 * clamp(vis, 0, 1);
        custom(DEP(C0) + r * 0.3, (g) => {
          for (let i = 0; i < 6; i++) {
            const j = (i + 1) % 6;
            const sh = 0.5 + 0.5 * Math.sin(t * 0.8 + i * 1.7);
            g.beginPath();
            g.moveTo(cx, cy);
            g.lineTo(pts[i * 2], pts[i * 2 + 1]);
            g.lineTo(pts[j * 2], pts[j * 2 + 1]);
            g.closePath();
            g.fillStyle = `rgba(${Math.round(40 + 160 * sh * lit)},${Math.round(34 + 120 * sh * lit)},${Math.round(70 + 60 * sh * lit)},1)`;
            g.fill();
          }
          g.strokeStyle = 'rgba(255,236,190,0.55)';
          g.lineWidth = 1;
          g.beginPath();
          for (let i = 0; i < 6; i++) { g.moveTo(cx, cy); g.lineTo(pts[i * 2], pts[i * 2 + 1]); }
          g.stroke();
          g.strokeStyle = '#2a1d10';
          g.lineWidth = 2.2;
          g.beginPath();
          g.moveTo(pts[0], pts[1]);
          for (let i = 1; i < 6; i++) g.lineTo(pts[i * 2], pts[i * 2 + 1]);
          g.closePath();
          g.stroke();
          glint(g, pts[6], pts[7], 5, 0.6 * (0.5 + 0.5 * Math.sin(t * 2.3)));
        });
        const lens = add3(H, n, r * 0.1);
        if (charge > 0.05) ell(lens, r * 0.24 * (1 + charge), r * 0.24 * (1 + charge), r * 0.24 * (1 + charge), an.face, pitch, mat(orb ? C.ember : C.rose), { glow: col, bias: r * 0.3 });
        eye(add3(lens, n, r * 0.05), r * (0.2 + 0.08 * charge), n, col, charge > 0.2 ? 1 : blink(e));
      }
      paint(ctx);
      ctx.restore();
      e.artH = r * 2.9;
    },
  };

  // --- Shardcaster: a loose amber pane that hovers like a kite, with two scissor blades.
  // It shatters to blink, reassembles near you, and opens its blades wide before each
  // pincer volley; they snap shut on the throw. ---
  const SHARD_TAIL = { n: 4, seg: 0.38, stiff: 7, wig: 0.35, wigP: 0.2, freq: 3, floor: 3 };
  const SHARD_M = { frame: '#a8763a', glass: '#f0c27e', blade: '#e2ad62', core: '#e0457e' };
  function shardThink(e, dt, rate) {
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
        const t = G.target(e);
        const p = pointNear(t.x, t.y, 360, 240, e.r + 20, 220);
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
        if (inRange(e)) shardCast(e, 1);
        kick(e, 1.2);
        e.state = 'cast';
        e.st = 0.45;
      }
    } else {
      brake(e, dt, 6);
      e.st -= dt;
      if (e.st <= 0) {
        if (inRange(e)) shardCast(e, 2);
        kick(e, 1.2);
        e.state = 'idle';
        e.cd = rnd(2.4, 3.0) / rate;
      }
    }
  }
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
      A(e);
    },
    update(e, dt, rate) {
      const an = A(e);
      shardThink(e, dt, rate);
      an.antT = e.state === 'in' ? 1 : e.state === 'cast' ? clamp(1 - e.st / 0.4, 0, 1) : 0;
      animate(e, dt, { turn: 9, stride: e.r * 2, antRate: 10 });
      // bank into sideways motion
      const side = (e.vx * -Math.sin(an.face) + e.vy * Math.cos(an.face)) / 60;
      an.bank = lerp(an.bank || 0, clamp(side, -0.6, 0.6), Math.min(1, dt * 6));
      const z = G.ENEMIES.shardcaster.hover(e);
      const p = wpt(e, -0.1 * e.r, 0, z - e.r * 1.0);
      chain(e, 0, SHARD_TAIL, p.x, p.y, p.z, an.face + Math.PI, -1.2, dt, 0);
    },
    hover(e) {
      const an = A(e);
      return e.r * 2.0 + Math.sin(an.t * 3.1) * e.r * 0.2 + an.ant * e.r * 0.3;
    },
    draw(ctx, e) {
      const an = A(e), r = e.r, z = G.ENEMIES.shardcaster.hover(e);
      const MFr = mat(SHARD_M.frame), MG = mat(SHARD_M.glass), MBl = mat(SHARD_M.blade), MC = mat(SHARD_M.core);
      const al = e.alpha == null ? 1 : e.alpha;
      const boom = e.state === 'out' || e.state === 'in' ? 1 - al : 0;
      const ga = ctx.globalAlpha;
      ctx.globalAlpha = ga * clamp(0.25 + al, 0, 1);
      shadow(ctx, e, r * 0.9, z);
      chargeRing(ctx, e, r * 1.3, an.ant, C.hot, an.t);
      rig(ctx, e, an.face);
      const bk = an.bank || 0;
      const n = L(1, 0, 0), u = L(0, Math.cos(bk), Math.sin(bk)), v = L(0, -Math.sin(bk), Math.cos(bk));
      const C0 = L(0, 0, z);
      const P = (a, b) => add3(add3(C0, u, a * r), v, b * r);
      const T = P(0, 1.7), Rt = P(0.95, 0.1), B = P(0, -1.2), Lt = P(-0.95, 0.1), O = P(0, 0.15);
      // the pane: four shards that fly apart to blink and fly back together
      const tri = [[O, T, Rt], [O, Rt, B], [O, B, Lt], [O, Lt, T]];
      tri.forEach((q, i) => {
        if (boom > 0.01) {
          const cx = (q[0].x + q[1].x + q[2].x) / 3, cy = (q[0].y + q[1].y + q[2].y) / 3, cz = (q[0].z + q[1].z + q[2].z) / 3;
          const dx = cx - C0.x, dy = cy - C0.y, dz = cz - C0.z, dl = Math.hypot(dx, dy, dz) || 1;
          const k = boom * r * 2.2, sp = boom * (i % 2 ? 2 : -2);
          q = q.map((p) => {
            const px = p.x - cx, py = p.y - cy;
            return { x: cx + px * Math.cos(sp) - py * Math.sin(sp) + (dx / dl) * k, y: cy + px * Math.sin(sp) + py * Math.cos(sp) + (dy / dl) * k, z: p.z + (dz / dl) * k + boom * r * 0.6 };
          });
        }
        poly(q, MG, 0, 1.3);
      });
      if (boom < 0.05) tube([T, Rt, B, Lt, T], [r * 0.14, r * 0.14, r * 0.14, r * 0.14, r * 0.14], MFr, 1);
      // glowing heart, swells while charging
      const cs = r * (0.24 + 0.16 * an.ant);
      ell(add3(O, n, r * 0.02), cs, cs, cs * 1.15, an.face, 0, MC, { glow: C.hot, bias: 2 });
      if (boom < 0.5) eye(add3(O, n, cs * 0.9), r * (0.15 + 0.05 * an.ant), n, C.hot, an.ant > 0.2 ? 1 : blink(e));
      // scissor blades hinged under the pane: spread wide to charge, snap shut to throw
      const open = clamp(0.12 + 0.95 * an.ant - 1.1 * Math.max(0, an.rec), -0.05, 1.1);
      if (boom < 0.6) {
        const pv = add3(B, n, r * 0.25);
        for (const s of [-1, 1]) {
          const d = lin(lin(n, u, Math.cos(open), s * Math.sin(open)), v, 1, 0.35);
          const sd = lin(lin(u, n, s * Math.cos(open), -s * Math.sin(open)), v, 0.6, 0.8);
          poly([pv, add3(add3(pv, d, r * 0.95), sd, r * 0.34), add3(pv, d, r * 2.0), add3(add3(pv, d, r * 1.0), sd, -r * 0.1)], MBl, 1, 1.6);
        }
        ell(pv, r * 0.13, r * 0.13, r * 0.13, an.face, 0, MFr, { bias: 2 });
      }
      // trailing glass splinters
      const c = an.ch[0];
      if (c && boom < 0.3) {
        for (let i = 1; i < c.length; i++) {
          const p = off(c[i]), s2 = r * (0.3 - i * 0.05), a = an.t * 2 + i;
          poly([add3(p, L(0, 0, 1), s2), add3(p, L(Math.cos(a), Math.sin(a), 0), s2 * 0.55), add3(p, L(0, 0, 1), -s2), add3(p, L(Math.cos(a), Math.sin(a), 0), -s2 * 0.55)], MG, 0, 1);
        }
      }
      // sheen sliding across the glass
      if (boom < 0.05) {
        const k = (an.t * 0.35) % 1.6 - 0.3;
        const a1 = add3(P(-0.95, 0.1), v, r * 1.4 * k), b1 = add3(P(0, -1.2), v, r * 1.4 * k);
        const x1 = SX(a1), y1 = SY(a1), x2 = SX(b1), y2 = SY(b1);
        custom(DEP(C0) + r, (g) => {
          g.save();
          g.globalCompositeOperation = 'lighter';
          g.strokeStyle = 'rgba(255,240,200,0.35)';
          g.lineWidth = 2;
          g.beginPath();
          g.moveTo(x1, y1);
          g.lineTo(x2, y2);
          g.stroke();
          g.restore();
        });
      }
      paint(ctx);
      ctx.globalAlpha = ga;
      e.artH = z + r * 1.8;
    },
  };

  // --- Cinderwisp: a cinder moth, a charcoal body with ember seams and flame wings.
  // Skittish and jittery. Before each mine it claps its wings straight up and curls a
  // swelling, glowing abdomen under itself, then flicks the mine out. ---
  const CINDER_TAIL = { n: 5, seg: 0.3, stiff: 5, wig: 0.45, wigP: 0.25, freq: 7, floor: 2 };
  const CINDER_M = { body: '#5a3a2e', wing: '#d8572c', inner: '#ffb03a', seam: '#ff8a3d' };
  function cinderThink(e, dt, rate) {
    wander(e, dt, 115, 170);
    if (e.drop > 0) e.drop -= dt;
    e.cd -= dt;
    if (e.cd <= 0) {
      if (!inRange(e)) { e.cd = 0.4; return; }
      e.cd = 1.35 / rate;
      const n = e.elite ? 8 : 6;
      if (room(n + 1)) {
        G.ring(e.x, e.y, n, Math.random() * TAU, 130, 7, C.ember, { delay: 1.4, life: 4 });
        e.mines++;
        if (e.mines % 3 === 0) G.eShot(e.x, e.y, aimAt(e), 200, 7, C.amber);
      }
      e.drop = 0.3;
      kick(e, 1.1);
    }
  }
  G.ENEMIES.cinderwisp = {
    name: 'Cinderwisp', hp: 36, r: 11, speed: 115, color: C.ember, bc: C.ember, echo: 3,
    init(e) {
      e.cd = rnd(0.9, 1.6);
      e.mines = 0;
      e.drop = 0;
      A(e);
    },
    update(e, dt, rate) {
      const an = A(e);
      cinderThink(e, dt, rate);
      an.antT = inRange(e) ? clamp(1 - e.cd / 0.45, 0, 1) : 0;
      animate(e, dt, { face: an.mv, turn: 9, stride: e.r * 2, antRate: 12, sref: 300 });
      const z = G.ENEMIES.cinderwisp.hover(e);
      const p = wpt(e, -0.95 * e.r, 0, z - e.r * (0.2 + 0.3 * an.ant));
      chain(e, 0, CINDER_TAIL, p.x, p.y, p.z, an.face + Math.PI, 0.2, dt, 0, 1.4);
    },
    hover(e) {
      const an = A(e);
      return e.r * (1.8 + 0.3 * an.ant) + Math.sin(an.t * 9) * e.r * 0.14 + Math.sin(an.t * 23) * e.r * 0.05 + an.rec * e.r * 0.4;
    },
    // drawn 1.35x its hitbox, with a bright rim, so the moth is easy to spot
    draw(ctx, e) {
      grown(ctx, e, 1.35, () => G.ENEMIES.cinderwisp.drawBody(ctx, e));
      e.artH = (e.artH || 0) * 1.35;
    },
    drawBody(ctx, e) {
      const an = A(e), r = e.r, z = G.ENEMIES.cinderwisp.hover(e);
      const MB = mat(CINDER_M.body), MW = mat(CINDER_M.wing), MI = mat(CINDER_M.inner), MS = mat(CINDER_M.seam), MA = mat(C.amber);
      const hot = clamp(an.ant + (e.drop > 0 ? e.drop / 0.3 : 0), 0, 1);
      shadow(ctx, e, r * 0.9, z);
      chargeRing(ctx, e, r * 1.2, an.ant, C.amber, an.t);
      halo(ctx, C.ember, e.x, e.y - z, r * (2.6 + 1.5 * hot), 0.5 + 0.35 * hot);
      const jt = tremble(e, an.ant, 1.5);
      ctx.save();
      ctx.translate(jt.x, jt.y);
      rig(ctx, e, an.face);
      // body: head, thorax, abdomen (curls under and swells to lay)
      ell(L(r * 0.55, 0, z + r * 0.08), r * 0.3, r * 0.28, r * 0.27, an.face, 0, MB);
      ell(L(r * 0.1, 0, z), r * 0.42, r * 0.36, r * 0.34, an.face, 0, MB);
      const ab = 1 + 0.4 * an.ant;
      const ap = L(-r * (0.55 - 0.15 * an.ant), 0, z - r * (0.1 + 0.4 * an.ant));
      ell(ap, r * 0.55 * ab, r * 0.36 * ab, r * 0.34 * ab, an.face, -0.3 - 0.7 * an.ant, hot > 0.4 ? MA : MB, hot > 0.4 ? { glow: C.ember } : undefined);
      for (let k = 0; k < 3; k++) {
        const a = -r * (0.35 + 0.22 * k) * (1 - 0.2 * an.ant);
        ell(L(a, 0, z - r * (0.05 + 0.13 * k) * (1 + an.ant * 1.6) + r * 0.16), r * 0.08, r * 0.3 * ab, r * 0.06, an.face, -0.4, MS, hot > 0.1 ? { glow: C.ember, bias: 1 } : { bias: 1 });
      }
      // flame wings: fast flutter at rest, clapped straight up while charging
      const flap = Math.sin(an.t * 26) * 0.65 + 0.25;
      const wa = lerp(flap, 1.45, an.ant) - an.rec * 0.9;
      for (const s of [-1, 1]) {
        for (const [hx, len, wd, lag, back] of [[0.18, 1.9, 0.68, 0, -0.25], [-0.15, 1.35, 0.55, 0.25, -0.7]]) {
          const a = wa - lag * Math.cos(an.t * 26) * (1 - an.ant);
          const base = L(r * hx, s * r * 0.28, z + r * 0.18);
          const d = L(back, s * Math.cos(a), Math.sin(a));
          const dl = Math.hypot(d.x, d.y, d.z);
          const dn = { x: d.x / dl, y: d.y / dl, z: d.z / dl };
          const sd = L(1, 0, 0);
          poly(leaf(base, dn, sd, L(0, 0, 1), r * len, r * wd, r * 0.06), MW, 0, 1.4);
          poly(leaf(add3(base, dn, r * len * 0.3), dn, sd, L(0, 0, 1), r * len * 0.45, r * wd * 0.45, r * 0.04), MI, 1, 0);
        }
      }
      // antennae twitch
      const tw = Math.sin(an.t * 17) * 0.15;
      for (const s of [-1, 1]) {
        const h = L(r * 0.7, s * r * 0.1, z + r * 0.25);
        tube([h, L(r * 1.0, s * r * (0.25 + tw), z + r * 0.55), L(r * 1.25, s * r * (0.5 + tw), z + r * (0.6 + an.ant * 0.3))], [r * 0.08, r * 0.06, r * 0.05], MB, 1);
      }
      for (const s of [-1, 1]) eye(L(r * 0.78, s * r * 0.14, z + r * 0.15), r * 0.1, L(0.8, s * 0.6, 0.2), C.amber, 1);
      // ember tail
      const c = an.ch[0];
      if (c) {
        for (let i = 1; i < c.length; i++) {
          const s2 = r * (0.22 - i * 0.035) * (1 + 0.2 * Math.sin(an.t * 30 + i));
          ell(off(c[i]), s2, s2, s2, 0, 0, i < 3 ? MA : MS, i < 3 ? { glow: C.ember } : undefined);
        }
      }
      paint(ctx);
      ctx.restore();
      e.artH = z + r * 1.2;
    },
  };

  // ==================================================================
  // FLOOR 3 — THE UNDERTOW  (3/4-view creatures; floor index 2)
  // Drowned ruins at the bottom of the shaft: old time pooled like water.
  // Inky blues, bruised violets, tarnished brass, bone. Bullets stay warm.
  // ==================================================================

  // Oriented box from shaded polygons; only the faces turned to the camera are queued.
  // c: centre offset; ax/ay/az: unit axes (offsets); hx/hy/hz: half sizes. Returns face centres.
  function box(c, ax, ay, az, hx, hy, hz, m, bias, lw) {
    const F = [[ax, hx, ay, hy, az, hz], [ay, hy, ax, hx, az, hz], [az, hz, ax, hx, ay, hy]];
    for (const [n, hn, u, hu, v, hv] of F) {
      for (const s of [-1, 1]) {
        const nx = n.x * s, ny = n.y * s, nz = n.z * s;
        if (ny + 0.6 * nz <= 0.01) continue;
        const fc = { x: c.x + nx * hn, y: c.y + ny * hn, z: c.z + nz * hn };
        poly([lin(lin(fc, u, 1, hu), v, 1, hv), lin(lin(fc, u, 1, -hu), v, 1, hv), lin(lin(fc, u, 1, -hu), v, 1, -hv), lin(lin(fc, u, 1, hu), v, 1, -hv)], m, bias || 0, lw);
      }
    }
  }
  // Project a circle in the plane (u, v) around p into a flat screen-point list.
  function ring2(p, u, v, R, n, rot) {
    const out = [];
    for (let i = 0; i < n; i++) {
      const a = (rot || 0) + (i * TAU) / n;
      const q = lin(lin(p, u, 1, Math.cos(a) * R), v, 1, Math.sin(a) * R);
      out.push(SX(q), SY(q));
    }
    return out;
  }
  function pathPts(g, P, close) {
    g.beginPath();
    g.moveTo(P[0], P[1]);
    for (let i = 2; i < P.length; i += 2) g.lineTo(P[i], P[i + 1]);
    if (close) g.closePath();
  }

  // --- Lurewisp: a drowned anglerfish that hangs in the dark. The lure on its stalk
  // swells and draws back before it throws homing orbs; its jaw gapes before the fan. ---
  const LURE_STALK = { n: 5, seg: 0.32, stiff: 5, wig: 0.15, wigP: 0.1, freq: 2, curlP: -0.38, floor: 4 };
  const LURE_TAIL = { n: 4, seg: 0.34, stiff: 6, wig: 0.5, freq: 4, floor: 4 };
  const LURE_M = { body: '#4a3a6e', belly: '#8a74a8', fin: '#6d4f8e', jaw: '#3a2c58', tooth: '#ebe0cc', stalk: '#5a4680' };
  function lureThink(e, dt, rate) {
    keepRange(e, dt, 290, 55, 60 * e.sd);
    if (e.hitWall) e.sd = -e.sd;
    e.face = lerpAng(e.face, aimAt(e), Math.min(1, dt * 4));
    e.cd -= dt;
    if (e.cd <= 0) {
      if (!inRange(e)) e.cd = 0.4;
      else {
        e.cd = 2.8 / rate;
        e.cd2 = 1.1 / rate;
        const n = e.elite ? 3 : 2;
        const a = aimAt(e);
        const spread = n === 2 ? 1.1 : 1.0;
        if (room(n)) {
          for (let i = 0; i < n; i++) {
            G.eShot(e.x, e.y, a + (i - (n - 1) / 2) * spread, 120, 10, C.orchid, { home: 2.2, homeT: 1.4, life: 6, dmg: 14 });
          }
        }
        kick(e, 1.2);
      }
    }
    if (e.cd2 > 0) {
      e.cd2 -= dt;
      if (e.cd2 <= 0) {
        if (room(3)) G.fan(e.x, e.y, aimAt(e), 3, 0.2, 180, 6, C.gold);
        kick(e, 0.7);
      }
    }
  }
  G.ENEMIES.lurewisp = {
    name: 'Lurewisp', hp: 60, r: 13, speed: 55, color: C.orchid, bc: C.orchid, echo: 4,
    init(e) {
      e.cd = rnd(1.2, 2.2);
      e.cd2 = -1;
      e.sd = e.seed % 2 < 1 ? 1 : -1;
      e.face = 0;
      A(e);
    },
    update(e, dt, rate) {
      const an = A(e);
      lureThink(e, dt, rate);
      an.antT = inRange(e) ? clamp(1 - e.cd / 0.7, 0, 1) : 0;
      an.auxT = e.cd2 > 0 ? clamp(1 - e.cd2 / 0.45, 0, 1) : 0;
      animate(e, dt, { face: e.face, turn: 10, stride: e.r * 2, antRate: 8, auxRate: 12 });
      const z = G.ENEMIES.lurewisp.hover(e);
      const r = e.r;
      const pitch = 1.15 + 0.75 * an.ant - 1.1 * Math.max(0, an.rec);
      const s0 = wpt(e, 0.15 * r, 0, z + 0.62 * r);
      chain(e, 0, LURE_STALK, s0.x, s0.y, s0.z, an.face, pitch, dt, 0, 1 - an.ant);
      const t0 = wpt(e, -0.8 * r, 0, z);
      chain(e, 1, LURE_TAIL, t0.x, t0.y, t0.z, an.face + Math.PI, 0.1, dt, 1, 1 + clamp(an.spd / 60, 0, 1));
    },
    hover(e) {
      const an = A(e);
      return e.r * 1.9 + Math.sin(an.t * 1.7) * e.r * 0.2 + an.ant * e.r * 0.25;
    },
    draw(ctx, e) {
      const an = A(e), r = e.r, z = G.ENEMIES.lurewisp.hover(e);
      const MB = mat(LURE_M.body), MBe = mat(LURE_M.belly), MF = mat(LURE_M.fin), MJ = mat(LURE_M.jaw), MT = mat(LURE_M.tooth), MS = mat(LURE_M.stalk);
      shadow(ctx, e, r * 0.95, z);
      chargeRing(ctx, e, r * 1.3, Math.max(an.ant, an.aux), an.aux > an.ant ? C.gold : C.orchid, an.t);
      const jt = tremble(e, Math.max(an.ant, an.aux) * 0.8, 1.2);
      ctx.save();
      ctx.translate(jt.x, jt.y);
      rig(ctx, e, an.face);
      const bp = 0.25 * an.ant - 0.15 * an.aux; // rears up for the orbs, dips for the fan
      // body: big round head, pale belly
      ell(L(0, 0, z), r * 0.85, r * 0.72, r * 0.7, an.face, bp, MB);
      ell(L(0.1 * r, 0, z - r * 0.32), r * 0.6, r * 0.5, r * 0.32, an.face, bp, MBe, { bias: -1 });
      // jaw: underslung, gapes wide before the fan
      const open = clamp(0.15 + 0.95 * an.aux + 0.3 * an.ant - 0.6 * Math.max(0, an.rec), 0, 1.1);
      const jp = bp - 0.1 - open * 0.7;
      const J0 = L(0.25 * r, 0, z - 0.25 * r);
      const jf = L(Math.cos(jp), 0, Math.sin(jp));
      if (open > 0.2) ell(L(0.55 * r, 0, z - 0.12 * r), r * 0.32, r * 0.42, r * 0.22 * open, an.face, bp, mat('#1a0f24'), { bias: 1 });
      ell(add3(J0, jf, r * 0.45), r * 0.5, r * 0.55, r * 0.18, an.face, jp, MJ, { bias: 0.5 });
      // teeth on lip and jaw
      for (let k = 0; k < 5; k++) {
        const b = (k - 2) * 0.22 * r;
        const up = L(0.78 * r, b, z - 0.08 * r);
        poly([add3(up, L(0, 1, 0), -r * 0.06), add3(up, L(0, 1, 0), r * 0.06), add3(up, L(0.2, 0, -1), r * 0.22)], MT, 3, 0.8);
        const lo = add3(add3(J0, jf, r * 0.82), L(0, 1, 0), b * 0.9);
        poly([add3(lo, L(0, 1, 0), -r * 0.05), add3(lo, L(0, 1, 0), r * 0.05), add3(lo, L(0, 0, 1), r * 0.18 * (0.4 + open))], MT, 3, 0.8);
      }
      // pectoral fins row slowly
      for (const s of [-1, 1]) {
        const a = 0.3 + Math.sin(an.t * 3 + (s > 0 ? 0 : 1)) * 0.35;
        poly(leaf(L(-0.1 * r, s * 0.62 * r, z - 0.1 * r), L(-0.55, s * Math.cos(a) * 0.8, Math.sin(a) * 0.5), L(1, 0, 0), L(0, 0, 1), r * 0.8, r * 0.32, r * 0.05), MF, 0, 1.2);
      }
      // dorsal spines
      for (let k = 0; k < 3; k++) {
        const p = L(-(0.2 + 0.22 * k) * r, 0, z + (0.62 - 0.1 * k) * r);
        poly([p, add3(p, L(-0.6, 0, 1), r * (0.35 - 0.06 * k)), add3(p, L(-1, 0, 0), r * 0.2)], MF, 0, 1.1);
      }
      // tail with a fan fin
      const tc = an.ch[1];
      if (tc) {
        const pts = tc.map(off);
        tube(pts, taper(pts.length, r * 0.42, r * 0.12), MB);
        const p = pts[pts.length - 1], q = pts[pts.length - 2];
        const dx = p.x - q.x, dy = p.y - q.y, dl = Math.hypot(dx, dy) || 1;
        poly([p, { x: p.x + (dx / dl) * r * 0.6 - (dy / dl) * r * 0.1, y: p.y + (dy / dl) * r * 0.6 + (dx / dl) * r * 0.1, z: p.z + r * 0.45 }, { x: p.x + (dx / dl) * r * 0.35, y: p.y + (dy / dl) * r * 0.35, z: p.z }, { x: p.x + (dx / dl) * r * 0.6 + (dy / dl) * r * 0.1, y: p.y + (dy / dl) * r * 0.6 - (dx / dl) * r * 0.1, z: p.z - r * 0.45 }], MF, 0, 1.2);
      }
      // the lure: stalk + bulb; swells and brightens to throw
      const sc = an.ch[0];
      if (sc) {
        const pts = sc.map(off);
        tube(pts, taper(pts.length, r * 0.13, r * 0.06), MS);
        const bs = r * (0.2 + 0.28 * an.ant);
        ell(pts[pts.length - 1], bs, bs, bs * 1.1, 0, 0, an.ant > 0.4 ? mat(C.pale) : mat(C.orchid), { glow: C.orchid, bias: 3 });
      }
      // small milky eyes high on the head
      for (const s of [-1, 1]) eye(L(0.5 * r, s * 0.42 * r, z + 0.32 * r), r * 0.11, L(0.6, s * 0.75, 0.4), '#e6d6ff', blink(e));
      paint(ctx);
      ctx.restore();
      e.artH = z + r * 1.5;
    },
  };

  // --- Gyre: a knot of old time. A drowned ammonite shell hanging between two tarnished
  // rings that turn opposite ways. To charge, the rings swell and stand up like a
  // gyroscope, their lanterns light and its tentacles flare; while firing they spin hard. ---
  const GYRE_TEN = { n: 4, seg: 0.32, stiff: 6, wig: 0.35, wigP: 0.2, freq: 3, curlP: -0.15, floor: 3 };
  const GYRE_M = { shell: '#b39a7e', band: '#6d5578', ring: '#a98448', ten: '#6a4f7a', lamp: '#ffb03a' };
  function gyreThink(e, dt, rate) {
    wander(e, dt, 20);
    e.rot += dt * (e.on ? 2.4 : 0.6);
    if (!e.on) {
      e.cd -= dt;
      if (e.cd <= 0) {
        if (!inRange(e)) { e.cd = 0.4; return; }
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
      kick(e, 0.8);
    }
  }
  G.ENEMIES.gyre = {
    name: 'Gyre', hp: 85, r: 17, speed: 20, color: C.amber, bc: C.amber, echo: 5,
    init(e) {
      e.cd = rnd(0.9, 1.8);
      e.on = false;
      e.a = Math.random() * TAU;
      e.fire = 0;
      e.rot = 0;
      A(e);
    },
    update(e, dt, rate) {
      const an = A(e);
      gyreThink(e, dt, rate);
      an.antT = e.on ? 1 : inRange(e) ? clamp(1 - e.cd / 0.7, 0, 1) : 0;
      an.auxT = e.on ? 1 : 0;
      animate(e, dt, { turn: 2, stride: e.r * 2, antRate: 7, auxRate: 6 });
      an.spin = (an.spin || 0) + dt * (0.6 + 1.2 * an.ant + 2.6 * an.aux);
      const z = G.ENEMIES.gyre.hover(e), r = e.r;
      for (let i = 0; i < 4; i++) {
        const a = ((i - 1.5) / 1.5) * 0.9;
        const p = wpt(e, r * 0.75, Math.sin(a) * r * 0.35, z - r * 0.15 + Math.cos(a) * r * 0.05 - r * 0.2);
        chain(e, i, GYRE_TEN, p.x, p.y, p.z, an.face + a * 0.6, -0.9 + 0.8 * an.ant, dt, i, 1 + an.aux);
      }
    },
    hover(e) {
      const an = A(e);
      return e.r * 2.0 + Math.sin(an.t * 1.3) * e.r * 0.15;
    },
    draw(ctx, e) {
      const an = A(e), r = e.r, z = G.ENEMIES.gyre.hover(e);
      const MS = mat(GYRE_M.shell), MBd = mat(GYRE_M.band), MR = mat(GYRE_M.ring), MT = mat(GYRE_M.ten), ML = mat(GYRE_M.lamp);
      shadow(ctx, e, r * 1.1, z);
      chargeRing(ctx, e, r * 1.6, an.ant * (1 - an.aux), C.amber, an.t);
      if (an.ant > 0.05) halo(ctx, C.amber, e.x, e.y - z, r * (1.8 + an.ant), 0.35 * an.ant);
      const jt = tremble(e, an.ant * (1 - an.aux) * 0.7, 1.2);
      ctx.save();
      ctx.translate(jt.x, jt.y);
      rig(ctx, e, an.face);
      // ammonite shell: chambers on a shrinking spiral in the forward/up plane
      const S = L(-0.1 * r, 0, z + 0.15 * r);
      for (let i = 0; i < 8; i++) {
        const th = -0.35 + i * 0.75;
        const R = r * 0.62 * Math.pow(0.84, i);
        const s = r * 0.5 * Math.pow(0.83, i);
        const p = lin(S, L(Math.cos(th), 0, Math.sin(th)), 1, R);
        ell(p, s, s * 0.85, s, an.face, th + Math.PI / 2, i % 2 ? MBd : MS, { bias: -i * 0.1 });
      }
      // aperture rim, eye, tentacles
      ell(L(0.55 * r, 0, z - 0.05 * r), r * 0.18, r * 0.45, r * 0.42, an.face, 0, MBd, { bias: 1 });
      for (const c of an.ch) if (c) tube(c.map(off), taper(c.length, r * 0.16, r * 0.05), MT);
      eye(L(0.72 * r, 0, z + 0.05 * r), r * (0.15 + 0.04 * an.ant), L(1, 0, 0.2), C.amber, an.ant > 0.2 ? 1 : blink(e));
      // two counter-rotating rings; they swell and stand upright to charge
      const RR = r * (1.25 + 0.3 * an.ant);
      for (const s of [-1, 1]) {
        const tilt = s * lerp(0.5, 1.05, an.ant);
        const yaw = s * an.spin * 0.35;
        const e1 = L(Math.cos(yaw), Math.sin(yaw) * Math.cos(tilt), Math.sin(yaw) * Math.sin(tilt));
        const e2 = L(-Math.sin(yaw), Math.cos(yaw) * Math.cos(tilt), Math.cos(yaw) * Math.sin(tilt));
        const P = [];
        for (let j = 0; j <= 12; j++) {
          const a = (j * TAU) / 12;
          P.push(lin(lin(S, e1, 1, Math.cos(a) * RR), e2, 1, Math.sin(a) * RR));
        }
        const RW = [r * 0.13, r * 0.13, r * 0.13, r * 0.13, r * 0.13];
        for (let q = 0; q < 3; q++) tube(P.slice(q * 4, q * 4 + 5), RW, MR);
        // lanterns riding the ring
        for (let k = 0; k < 3; k++) {
          const a = s * an.spin * 1.6 + (k * TAU) / 3;
          const p = lin(lin(S, e1, 1, Math.cos(a) * RR), e2, 1, Math.sin(a) * RR);
          const ls = r * (0.13 + 0.07 * an.ant);
          ell(p, ls, ls, ls * 1.2, 0, 0, an.ant > 0.3 ? mat(C.pale) : ML, { glow: an.ant > 0.3 ? (s > 0 ? C.amber : C.pink) : null, bias: 1 });
        }
      }
      paint(ctx);
      ctx.restore();
      e.artH = z + r * 1.4;
    },
  };

  // --- Riptide: the black water that can't wait. A manta of ink skimming low with a whip
  // tail. Wind-up: rears its front up and holds its wings high, back-spots and eyes
  // light, then flashes and goes. It dashes with wings swept back, three times, then
  // sags to the floor panting. ---
  const RIP_TAIL = { n: 6, seg: 0.38, stiff: 6, wig: 0.35, freq: 5, floor: 3 };
  const RIP_M = { body: '#454f8a', belly: '#7a60a0', fin: '#5a5296', spot: '#ff3d6e', barb: '#e8dcf0' };
  function ripThink(e, dt, rate) {
    if (e.state === 'stalk') {
      keepRange(e, dt, 200, 70, 50 * e.sd);
      if (e.hitWall) e.sd = -e.sd;
      e.face = lerpAng(e.face, aimAt(e), Math.min(1, dt * 5));
      e.st -= dt;
      if (e.st <= 0) {
        if (!inRange(e)) e.st = 0.4;
        else {
          e.k = 0;
          startWind(e, 0.55, 140, 300, 60);
        }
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
        kick(e, 1);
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
  }
  G.ENEMIES.riptide = {
    name: 'Riptide', hp: 70, r: 14, speed: 70, color: C.red, bc: C.red, echo: 5,
    init(e) {
      e.state = 'stalk';
      e.st = rnd(1.0, 1.8);
      e.k = 0;
      e.sd = e.seed % 2 < 1 ? 1 : -1;
      e.face = 0;
      A(e);
    },
    update(e, dt, rate) {
      const an = A(e);
      ripThink(e, dt, rate);
      an.antT = e.state === 'wind' ? 1 : 0;
      an.auxT = e.state === 'dash' ? 1 : 0;
      an.tired = lerp(an.tired || 0, e.state === 'recover' ? 1 : 0, Math.min(1, dt * 5));
      animate(e, dt, { face: e.face, turn: e.state === 'stalk' ? 8 : 20, stride: e.r * 2.5, antRate: 14, auxRate: 14, sref: 600 });
      const z = G.ENEMIES.riptide.hover(e);
      const p = wpt(e, -0.8 * e.r, 0, z);
      chain(e, 0, RIP_TAIL, p.x, p.y, p.z, an.face + Math.PI, 0.1 + 0.3 * an.ant, dt, 0, 1 + an.aux);
    },
    hover(e) {
      const an = A(e), tr = an.tired || 0;
      return e.r * (0.8 + 0.45 * an.ant - 0.5 * tr) + Math.sin(an.t * 2.2) * e.r * 0.12 * (1 - tr);
    },
    // drawn 1.35x its hitbox, with a pale rim glow, so the dark manta stands out from the floor
    draw(ctx, e) {
      const an = A(e);
      const wk = e.state === 'wind' ? clamp(1 - e.st / e.wind, 0, 1) : 0;
      if (e.state === 'wind') drawLane(ctx, e.x, e.y, e.tx, e.ty, wk, C.red, e.r * 2, an.t);
      grown(ctx, e, 1.35, () => G.ENEMIES.riptide.drawBody(ctx, e));
      e.artH = (e.artH || 0) * 1.35;
    },
    drawBody(ctx, e) {
      const an = A(e), r = e.r, z = G.ENEMIES.riptide.hover(e), tr = an.tired || 0;
      const MB = mat(RIP_M.body), MBe = mat(RIP_M.belly), MF = mat(RIP_M.fin), MSp = mat(RIP_M.spot), MBb = mat(RIP_M.barb);
      shadow(ctx, e, r * 1.4, z);
      halo(ctx, '#c8b8ff', e.x, e.y - z, r * 2.5, 0.5 + 0.3 * an.ant);
      const jt = tremble(e, an.ant, 1.3);
      ctx.save();
      ctx.translate(jt.x, jt.y);
      rig(ctx, e, an.face);
      const pit = 0.4 * an.ant - 0.12 * an.aux;
      const zf = (a) => z + Math.sin(pit) * a; // front rises when rearing
      // body
      ell(L(0, 0, z), r * 0.9, r * 0.46, r * 0.26, an.face, pit, MB);
      ell(L(0.05 * r, 0, z - r * 0.12), r * 0.7, r * 0.36, r * 0.12, an.face, pit, MBe, { bias: -1 });
      // wings: flap at rest, held high to wind up, swept back to dash, slumped when tired
      const fr = 5 - 2.5 * tr;
      const amp = (1 - an.ant) * (1 - an.aux * 0.7) * (1 - tr * 0.5);
      const hold = an.ant * r * 0.9 - tr * z * 0.9;
      const sweep = an.aux * r * 0.9, span = 1 - 0.3 * an.aux;
      for (const s of [-1, 1]) {
        const f1 = Math.sin(an.t * fr) * r * 0.3 * amp + hold * 0.6;
        const f2 = Math.sin(an.t * fr - 0.9) * r * 0.75 * amp + hold;
        const F = L(0.5 * r, s * 0.3 * r, zf(0.5 * r));
        const MFw = L((0.4 - 0.4 * an.aux) * r, s * 1.0 * r * span, zf(0.4 * r) + f1);
        const M = L(-0.15 * r - sweep * 0.5, s * 1.15 * r * span, zf(-0.15 * r) + f1);
        const T = L(-0.45 * r - sweep, s * 1.95 * r * span, Math.max(1, zf(-0.45 * r) + f2));
        const Bk = L(-0.6 * r, s * 0.25 * r, zf(-0.6 * r));
        poly([F, MFw, M, Bk], MF, 0, 1.4);
        poly([MFw, T, M], MF, 0.2, 1.4);
      }
      // cephalic horns curl in to dash
      for (const s of [-1, 1]) {
        const b0 = L(0.8 * r, s * 0.22 * r, zf(0.8 * r));
        const cu = 0.15 + 0.3 * an.aux;
        poly([b0, L(1.25 * r, s * (0.3 - cu * 0.3) * r, zf(1.2 * r) - r * 0.08), L(1.15 * r, s * (0.15 - cu * 0.2) * r, zf(1.1 * r) - r * 0.2), L(0.85 * r, s * 0.12 * r, zf(0.85 * r) - r * 0.1)], MF, 1, 1.2);
      }
      // glowing spots along the back light up in the wind-up
      for (let k = 0; k < 4; k++) {
        const s = r * (0.09 + 0.05 * an.ant);
        ell(L((0.35 - k * 0.25) * r, (k % 2 ? 0.12 : -0.12) * r, zf((0.35 - k * 0.25) * r) + r * 0.22), s, s, s * 0.6, an.face, 0, MSp, { glow: an.ant > 0.3 || an.aux > 0.3 ? C.red : null, bias: 1 });
      }
      for (const s of [-1, 1]) eye(L(0.62 * r, s * 0.28 * r, zf(0.62 * r) + r * 0.16), r * (0.1 + 0.04 * an.ant), L(0.6, s * 0.7, 0.5), C.red, an.ant > 0.2 ? 1 : 1 - 0.6 * tr);
      // whip tail with a barb
      const c = an.ch[0];
      if (c) {
        const pts = c.map(off);
        tube(pts, taper(pts.length, r * 0.2, r * 0.05), MB);
        const p = pts[pts.length - 1], q = pts[pts.length - 2];
        const dx = p.x - q.x, dy = p.y - q.y, dl = Math.hypot(dx, dy) || 1;
        poly([{ x: p.x + (dx / dl) * r * 0.4, y: p.y + (dy / dl) * r * 0.4, z: p.z }, { x: p.x - (dy / dl) * r * 0.18, y: p.y + (dx / dl) * r * 0.18, z: p.z + r * 0.08 }, { x: p.x, y: p.y, z: p.z }, { x: p.x + (dy / dl) * r * 0.18, y: p.y - (dx / dl) * r * 0.18, z: p.z + r * 0.08 }], MBb, 1, 1.2);
      }
      paint(ctx);
      ctx.restore();
      if (e.state === 'wind' && e.st < 0.1) flare(ctx, e.x, e.y - z, r * 1.3, 1 - e.st / 0.1, C.red);
      // tired: bubbles of breath
      if (tr > 0.3) {
        const k = (an.t * 1.5) % 1;
        ctx.save();
        ctx.globalAlpha *= tr * (1 - k);
        ctx.strokeStyle = '#e6d8f0';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(e.x + Math.cos(an.face) * r, e.y - z - r * 0.4 - k * r * 1.2, 2 + k * 3, 0, TAU);
        ctx.stroke();
        ctx.restore();
      }
      e.artH = z + r * (0.6 + 0.9 * an.ant);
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

  const INTRO = 2.2; // entrance length (s); cut short as soon as someone hits the boss
  function bossInit(b) {
    // Core gives co-op bosses 1.5x health; two players deal about twice the damage, so top it up
    // to keep a co-op fight as long, and each player as busy, as a solo one (tools/boss-fight.js).
    if (G.run && G.run.coop) { b.hp *= 1.3; b.maxHp = b.hp; }
    b.intro = INTRO;
    b.trans = 0;
    b.dying = 0;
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
    A(b);
  }

  // Pick a drift anchor near the players (so the boss stays on screen),
  // preferably above them, never on top of them.
  function pickAnchor(b) {
    const c = playersCenter();
    const m = b.r + 24;
    let best = null, bestD = -1;
    for (let i = 0; i < 16; i++) {
      const p = inside(c.x + rnd(-380, 380), c.y + (i < 10 ? rnd(-260, -40) : rnd(-260, 260)), m);
      if (G.inObstacle(p.x, p.y, b.r)) continue;
      const d = nearestPlayerDist(p.x, p.y);
      if (d > 230) {
        best = p;
        break;
      }
      if (d > bestD) {
        bestD = d;
        best = p;
      }
    }
    best = best || inside(c.x, c.y - 240, m);
    b.mx = best.x;
    b.my = best.y;
    b.mt = rnd(2.4, 4);
  }
  function drift(b, dt, speed) {
    b.mt -= dt;
    const c = playersCenter();
    if (b.mx == null || b.mt <= 0 || Math.hypot(b.mx - b.x, b.my - b.y) < 20 || nearestPlayerDist(b.mx, b.my) < 160 ||
        Math.abs(b.mx - c.x) > 420 || Math.abs(b.my - c.y) > 300) {
      pickAnchor(b);
    }
    const far = Math.hypot(b.mx - b.x, b.my - b.y) > 300;
    G.steer(b, b.mx, b.my, far ? speed * 2.2 : speed, dt, 2.5);
    // Never just wander into someone: only the telegraphed charges are meant to touch players.
    for (const p of livePlayers()) {
      const dx = b.x - p.x, dy = b.y - p.y, d = Math.hypot(dx, dy) || 1, keep = b.r + (p.r || 14) + 90;
      if (d < keep) {
        const push = (1 - d / keep) * speed * 3;
        b.vx += (dx / d) * push * dt * 8;
        b.vy += (dy / d) * push * dt * 8;
        const toward = (b.vx * -dx + b.vy * -dy) / d;
        if (toward > 0) { b.vx += (dx / d) * toward; b.vy += (dy / d) * toward; }
        if (Math.hypot(b.mx - p.x, b.my - p.y) < keep + 60 || ((b.mx - b.x) * -dx + (b.my - b.y) * -dy) > 0) pickAnchor(b);
      }
    }
  }

  function endAttack(b, pause) {
    b.cur = null;
    b.as = null;
    b.pause = pause;
    b.lock = false;
    b.moveMul = 1;
    b.tele = null;
    b.dashAng = null;
    A(b).auxT = 0;
  }

  // Phase change: bullets clear, the boss can't be hurt for a moment while it visibly
  // changes, then lets out one slow ring (shown dimmed first) and starts its new rhythm.
  const TRANS = 1.7;
  function phaseShift(b, cfg) {
    endAttack(b, 0);
    b.ai = 0;
    b.trans = TRANS;
    b.invuln = true;
    b.vx = b.vy = 0;
    const col = cfg.phaseCol[b.phase];
    if (G.clearBullets) G.clearBullets(b.x, b.y, Infinity);
    G.shake(8);
    G.sfx('phase');
    G.text(b.x, b.y - (b.artH || b.r) - 20, cfg.phaseText[b.phase], col);
    G.particles(b.x, b.y, 40, col, 300, 0.9, 4);
    b.phaseFx = 1.2;
    b.phaseAge = 0;
  }
  function transStep(b, dt, cfg) {
    b.trans -= dt;
    brake(b, dt, 6);
    if (b.trans > 0) return;
    b.trans = 0;
    b.invuln = false;
    const col = cfg.phaseCol[b.phase], n = 20, n0 = G.ebul.length;
    G.ring(b.x, b.y, n, Math.random() * TAU, 125, 8, col, { delay: 0.35 });
    tagShots(n0, `P${b.phase + 1} phase burst`, cfg.shotMul);
    G.shake(12);
    G.particles(b.x, b.y, 50, col, 360, 0.9, 4);
    b.phaseFx = 1.2;
    b.pause = 1.1;
    kick(b, 1.4);
  }
  // Death: the boss stops at 5% health, can't be hurt, and plays its own fall
  // (cfg.dieT seconds) before core's kill and rewards.
  function startDying(b, cfg) {
    endAttack(b, 0);
    b.dying = b.dieDur = cfg.dieT || 2.6;
    b.invuln = true;
    b.vx = b.vy = 0;
    if (G.clearBullets) G.clearBullets(b.x, b.y, Infinity);
    for (const e of G.enemies || []) if (e !== b && !e.dead && !e.isBoss) { e.dead = true; G.particles(e.x, e.y, 14, e.color, 200, 0.5, 3); }
    G.shake(10);
    G.sfx('phase');
    kick(b, 1.6);
  }
  function dyingStep(b, dt, cfg) {
    const an = A(b);
    b.dying -= dt;
    brake(b, dt, 8);
    an.antT = 0;
    an.auxT = 0;
    for (const p of livePlayers()) p.inv = Math.max(p.inv || 0, 0.1);
    b.dieFx = (b.dieFx || 0) - dt;
    if (b.dieFx <= 0) {
      b.dieFx = 0.22;
      const h = (b.artH || b.r * 3) * Math.random();
      G.particles(b.x + rnd(-1, 1) * b.r, b.y - h * 0.6, 14, pick(cfg.phaseCol), 260, 0.6, 3);
      G.shake(3);
    }
    animate(b, dt, { turn: 1, stride: b.r * 1.5 });
    if (cfg.anim) cfg.anim(b, dt);
    if (b.dying <= 0) {
      b.invuln = false;
      b.dying = 0.0001; // stays "dying" for draw until core removes it
      G.damageEnemy(b, b.hp + 1e6, null);
    }
  }

  // Tag bullets fired since index n0 with the attack that fired them (read by tools/boss-fight.js).
  // Boss shots also hit harder than normal monsters' (cfg.shotMul).
  function tagShots(n0, src, mul) {
    const E = G.ebul;
    for (let i = n0; i < E.length; i++) {
      const u = E[i];
      if (!u || u.src) continue;
      u.src = src;
      if (mul && u.dmg) u.dmg *= mul;
    }
  }

  function bossUpdate(b, dt, rate, cfg) {
    rate = rate || diffRate();
    const an = A(b);
    b.rot += dt;
    b.phaseAge = (b.phaseAge == null ? 1 : b.phaseAge) + dt * 0.6;
    if (b.dying > 0) return dyingStep(b, dt, cfg);
    if (b.hp <= b.maxHp * 0.05) return startDying(b, cfg);
    if (b.intro > 0) {
      // entrance: no attacks; shooting it cuts the show short
      if (b.intro === INTRO && cfg.enter) cfg.enter(b);
      b.intro -= dt;
      if (b.hp < b.maxHp - 0.5 && b.intro > 0.3) b.intro = 0.3;
      if (b.intro <= 0) b.pause = 0.8;
      brake(b, dt, 6);
      an.antT = clamp((0.75 - b.intro / INTRO) * 4, 0, 1);
      animate(b, dt, { turn: 3, stride: b.r * 1.5, antRate: 6 });
      if (cfg.anim) cfg.anim(b, dt);
      return;
    }
    if (b.trans > 0) {
      an.antT = 1;
      animate(b, dt, { turn: 3, stride: b.r * 1.5, antRate: 6 });
      if (cfg.anim) cfg.anim(b, dt);
      return transStep(b, dt, cfg);
    }
    if (b.phaseFx > 0) b.phaseFx -= dt;
    if (b.summonFx > 0) b.summonFx -= dt;
    // position history for afterimages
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
    if (!b.lock) drift(b, dt, cfg.speed * b.moveMul);
    // anticipation ramps up in the last half-second of each pause
    an.antT = b.cur ? 0.55 : clamp(1 - b.pause / 0.55, 0, 1);
    animate(b, dt, { face: cfg.face ? cfg.face(b) : undefined, turn: 3, stride: b.r * 1.5, sref: 700, antRate: 6, auxRate: 7 });
    if (cfg.anim) cfg.anim(b, dt);
    if (b.pause > 0) {
      b.pause -= dt;
      return;
    }
    if (!b.cur) {
      const list = cfg.phases[b.phase];
      b.cur = list[b.ai % list.length];
      b.lastAtk = `P${b.phase + 1}.${(b.ai % list.length) + 1} ${b.cur.label || '?'}`;
      b.ai++;
      b.as = { t: 0 };
      kick(b, 0.9);
    }
    b.as.t += dt;
    const n0 = G.ebul.length;
    const fin = b.cur(b, dt, b.as, rate);
    tagShots(n0, b.lastAtk, cfg.shotMul);
    if (fin) endAttack(b, cfg.pause / Math.sqrt(rate));
  }

  // Entrance progress 0..1 (1 = done) and death progress 0..1 (0 = alive).
  const introK = (b) => (b.intro > 0 ? clamp(1 - b.intro / INTRO, 0, 1) : 1);
  const dieK = (b) => (b.dying > 0 ? clamp(1 - b.dying / (b.dieDur || 2.6), 0, 1) : 0);
  const easeBack = (k) => { const c = 1.9; return 1 + (c + 1) * Math.pow(k - 1, 3) + c * Math.pow(k - 1, 2); };

  // ---------------- attack factories ----------------

  // Rotating multi-arm spiral. Options: arms, iv, spin, speed, r, col, dur,
  // dir (1/-1, random if omitted), flip (reverse halfway), acc, counter (+mirror arms), col2, move.
  const spiral = (o) => Object.assign(spiralF(o), { label: 'spiral' });
  function spiralF(o) {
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
  const fans = (o) => Object.assign(fansF(o), { label: 'fans' });
  function fansF(o) {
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
        kick(b, 0.35);
        s.k++;
      }
      return s.k >= o.count && s.f <= 0;
    };
  }

  // "Flower" rings: alternate bullets get different speeds, offset rotates per volley.
  // Options: count, n, gap, speeds [a, b], r, cols [a, b], spin.
  const flower = (o) => Object.assign(flowerF(o), { label: 'flower' });
  function flowerF(o) {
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
        kick(b, 0.5);
        s.off += o.spin;
        s.k++;
      }
      return s.k >= o.count && s.f <= 0;
    };
  }

  // Curving lattice: two identical rings with opposite angular velocity weave apart.
  // Options: count, n, gap, speed, av, r, cols [a, b], life.
  const lattice = (o) => Object.assign(latticeF(o), { label: 'lattice' });
  function latticeF(o) {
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
        kick(b, 0.4);
        s.off += Math.PI / o.n;
        s.k++;
      }
      return s.k >= o.count && s.f <= 0;
    };
  }

  // Bullet walls sweeping in toward the players from one side, each with a gap that
  // drifts a little between walls so it is always reachable. Walls spawn ~520 px
  // (horizontal) / ~360 px (vertical) from the players, span the visible area, and
  // wait 0.5 s (dimmed) before moving, as a telegraph.
  // Options: count, gap, speed, r, col, spacing, gapW, sides.
  const wall = (o) => Object.assign(wallF(o), { label: 'wall' });
  function wallF(o) {
    return (b, dt, s, rate) => {
      const T = G.T, m = o.r + 4;
      if (s.k == null) {
        s.k = 0;
        s.f = 0.05;
        // The wall starts just inside the visible screen edge (never off-screen), on a side
        // that leaves the players room to read it.
        const v = view();
        const ps = livePlayers();
        const minP = (sd) => Math.min(...ps.map((q) => (sd === 'top' ? q.y - v.y0 : sd === 'bottom' ? v.y1 - q.y : sd === 'left' ? q.x - v.x0 : v.x1 - q.x)));
        const good = o.sides.filter((sd) => minP(sd) > 200);
        s.side = pick(good.length ? good : o.sides.slice().sort((a2, b2) => minP(b2) - minP(a2)).slice(0, 1));
        s.horiz = s.side === 'top' || s.side === 'bottom';
        if (s.horiz) {
          s.lo = Math.max(T + m, v.x0 + 16);
          s.hi = Math.min(G.W - T - m, v.x1 - 16);
          s.fixed = clamp(s.side === 'top' ? v.y0 + 26 : v.y1 - 26, T + m, G.H - T - m);
          s.ang = s.side === 'top' ? Math.PI / 2 : -Math.PI / 2;
          s.travel = s.side === 'top' ? G.H - T - s.fixed : s.fixed - T;
        } else {
          s.lo = Math.max(T + m, v.y0 + 16);
          s.hi = Math.min(G.H - T - m, v.y1 - 16);
          s.fixed = clamp(s.side === 'left' ? v.x0 + 26 : v.x1 - 26, T + m, G.W - T - m);
          s.ang = s.side === 'left' ? 0 : Math.PI;
          s.travel = s.side === 'left' ? G.W - T - s.fixed : s.fixed - T;
        }
        s.travel = Math.min(s.travel, 1200);
        s.g = s.hi - s.lo > o.gapW * 3 ? rnd(s.lo + o.gapW, s.hi - o.gapW) : (s.lo + s.hi) / 2;
      }
      s.f -= dt;
      if (s.f <= 0 && s.k < o.count) {
        s.f += o.gap / rate;
        if (s.k > 0) {
          // drift the gap by 60-170 px, bouncing off the ends
          let g = s.g + (Math.random() < 0.5 ? -1 : 1) * rnd(60, 170);
          if (g < s.lo + o.gapW || g > s.hi - o.gapW) g = s.g - (g - s.g);
          s.g = clamp(g, Math.min(s.lo + o.gapW, s.hi), Math.max(s.hi - o.gapW, s.lo));
        }
        const opts = { delay: s.k === 0 ? 0.85 : 0.6, life: s.travel / o.speed + 0.8 };
        const n = Math.ceil((s.hi - s.lo) / o.spacing) + 1;
        if (room(n)) {
          for (let v = s.lo; v <= s.hi; v += o.spacing) {
            if (Math.abs(v - s.g) < o.gapW / 2) continue;
            const x = s.horiz ? v : s.fixed;
            const y = s.horiz ? s.fixed : v;
            if (nearestPlayerDist(x, y) < 60) continue; // never spawn on top of a player
            G.eShot(x, y, s.ang, o.speed, o.r, o.col, opts);
          }
        }
        kick(b, 0.4);
        s.k++;
      }
      return s.k >= o.count && s.f <= 0;
    };
  }

  // Telegraphed dash past a player; ring burst (and optional fan / delayed "echo"
  // ring) on stop. Options: count, wind, speed, rest, ring {n, speed, r, col},
  // fan {n, step, speed, r, col}, echo (delay s), echoCol.
  function bossWind(b, s, o) {
    const p = pick(livePlayers());
    const a = Math.atan2(p.y - b.y, p.x - b.x);
    const len = clamp(Math.hypot(p.x - b.x, p.y - b.y) + 140, 220, 760);
    let t = inside(b.x + Math.cos(a) * len, b.y + Math.sin(a) * len, b.r + 6);
    if (Math.hypot(t.x - b.x, t.y - b.y) < 90) t = inside(2 * p.x - b.x, 2 * p.y - b.y, b.r + 6); // cornered: cross over
    const dx = t.x - b.x, dy = t.y - b.y, d = Math.hypot(dx, dy) || 1;
    s.tx = t.x;
    s.ty = t.y;
    s.dx = dx / d;
    s.dy = dy / d;
    s.ph = 'wind';
    s.pt = 0;
    s.wind = s.k === 0 ? o.wind : o.wind * 0.75;
    b.dashAng = Math.atan2(dy, dx);
    b.tele = { x: t.x, y: t.y, k: 0, col: o.ring.col, w: b.r * 2 };
  }
  const dash = (o) => Object.assign(dashF(o), { label: 'dash' });
  function dashF(o) {
    return (b, dt, s, rate) => {
      b.lock = true;
      const an = A(b);
      if (s.ph == null) {
        s.k = 0;
        bossWind(b, s, o);
      }
      s.pt += dt;
      if (s.ph === 'wind') {
        an.auxT = 1; // coil
        brake(b, dt, 8);
        b.tele.k = Math.min(1, s.pt / s.wind);
        if (s.pt >= s.wind) {
          s.ph = 'go';
          s.pt = 0;
        }
      } else if (s.ph === 'go') {
        an.auxT = 0;
        b.vx = s.dx * o.speed;
        b.vy = s.dy * o.speed;
        const ahead = (s.tx - b.x) * s.dx + (s.ty - b.y) * s.dy;
        if (ahead <= o.speed * dt || (b.hitWall && s.pt > 0.05) || s.pt > 1.6) {
          b.vx = 0;
          b.vy = 0;
          b.tele = null;
          const R = o.ring;
          const off0 = Math.random() * TAU;
          if (room(R.n * 2 + 8)) {
            // a short beat (bullets shown dimmed) so a ring never lands on someone the instant it stops
            const dl = 0.22;
            G.ring(b.x, b.y, R.n, off0, R.speed, R.r, R.col, { delay: dl });
            if (o.echo) G.ring(b.x, b.y, R.n, off0 + Math.PI / R.n, R.speed * 0.8, R.r, o.echoCol || R.col, { delay: dl + o.echo });
            if (o.fan) G.fan(b.x, b.y, aimAt(b), o.fan.n, o.fan.step, o.fan.speed, o.fan.r, o.fan.col, { delay: dl });
          }
          G.shake(6);
          G.particles(b.x, b.y, 24, R.col, 260, 0.5, 3);
          kick(b, 1.2);
          s.ph = 'rest';
          s.pt = 0;
          s.k++;
        }
      } else {
        brake(b, dt, 10);
        if (s.pt >= (o.rest || 0.35)) {
          if (s.k >= o.count) {
            b.dashAng = null;
            return true;
          }
          bossWind(b, s, o);
        }
      }
      return false;
    };
  }

  // Slow homing orbs launched sideways so they arc in. Options: count, n, gap, speed, r, col,
  // home, homeT, spread, dmg.
  const homing = (o) => Object.assign(homingF(o), { label: 'homing' });
  function homingF(o) {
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
              home: o.home || 1.8, homeT: o.homeT || 1.6, life: 7, dmg: o.dmg || 16,
            });
          }
        }
        kick(b, 0.5);
        s.k++;
      }
      return s.k >= o.count && s.f <= 0;
    };
  }

  // Limited summons (cap on extra enemies alive). Falls back to a flower ring at the cap.
  // Options: types, n, cap, col.
  const summon = (o) => Object.assign(summonF(o), { label: 'summon' });
  function summonF(o) {
    return (b, dt, s, rate) => {
      if (!s.done) {
        s.done = true;
        const extra = (G.enemies || []).filter((e) => !e.isBoss && !e.dead).length;
        const k = Math.min(o.n, (o.cap || 4) - extra);
        if (k > 0) {
          for (let i = 0; i < k; i++) {
            const p = pointNear(b.x, b.y, 260, 200, 30, 170);
            G.spawnEnemy(o.types[i % o.types.length], p.x, p.y, { elite: false });
          }
          b.summonFx = 1;
          G.particles(b.x, b.y, 30, o.col, 240, 0.7, 3);
          if (room(16)) G.ring(b.x, b.y, 16, Math.random() * TAU, 100, 8, o.col);
        } else if (room(48)) {
          const off0 = Math.random() * TAU;
          G.ring(b.x, b.y, 24, off0, 170, 8, o.col);
          G.ring(b.x, b.y, 24, off0 + Math.PI / 24, 115, 8, o.col);
        }
        kick(b, 1);
      }
      return s.t >= 1.0;
    };
  }

  // "Time mines": a ring of delayed bullets placed around each player that, once released,
  // converges inward. A run of `gapN` bullets is left out as an exit.
  // Options: count, gap, n, rad, speed, r, col, delay, gapN.
  const mines = (o) => Object.assign(minesF(o), { label: 'mines' });
  function minesF(o) {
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
            if (nearestPlayerDist(x, y) < o.rad * 0.6 || !onView(x, y, 10)) continue;
            G.eShot(x, y, a + Math.PI, o.speed, o.r, o.col, { delay: o.delay, life: (o.rad * 2) / o.speed + 0.4 });
          }
        }
        kick(b, 0.6);
        s.k++;
      }
      return s.k >= o.count && s.f <= 0;
    };
  }

  // Run several attacks at once; done when all are done.
  function par(...fns) {
    return Object.assign(parRun(fns), { label: fns.map((f) => f.label).join('+') });
  }
  function parRun(fns) {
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

  // Squash the boss vertically about its ground point (entrance rise, death sink) and fade it.
  function bodyXf(ctx, b, g, alpha) {
    ctx.translate(b.x, b.y);
    ctx.scale(1 + 0.25 * (1 - g), Math.max(0.02, g));
    ctx.translate(-b.x, -b.y);
    ctx.globalAlpha *= clamp(alpha, 0, 1);
  }
  // Ground marks spreading round a boss in its later phases (k 0..1 grows them in).
  // kind: 'thorn' (roots with thorns), 'crack' (glowing glass cracks), 'tally' (a ring of tally marks).
  function arena(ctx, b, kind, k, col, t) {
    if (k <= 0.01) return;
    const r = b.r, R = r * (1.4 + 1.6 * k);
    ctx.save();
    ctx.lineCap = 'round';
    if (kind === 'thorn') {
      ctx.strokeStyle = 'rgba(40,24,18,0.75)';
      for (let i = 0; i < 9; i++) {
        const a = (i * TAU) / 9 + 0.3;
        const wob = Math.sin(t * 0.8 + i) * 0.06;
        ctx.lineWidth = 6;
        ctx.beginPath();
        ctx.moveTo(b.x + Math.cos(a) * r * 0.6, b.y + Math.sin(a) * r * 0.36);
        const ex = b.x + Math.cos(a + 0.25 + wob) * R, ey = b.y + Math.sin(a + 0.25 + wob) * R * 0.6;
        ctx.quadraticCurveTo(b.x + Math.cos(a - 0.1) * R * 0.6, b.y + Math.sin(a - 0.1) * R * 0.36, ex, ey);
        ctx.stroke();
        ctx.lineWidth = 2;
        ctx.strokeStyle = G.hexA(col, 0.5);
        ctx.beginPath();
        for (let j = 1; j < 4; j++) {
          const f = j / 4, x = lerp(b.x + Math.cos(a) * r * 0.6, ex, f), y = lerp(b.y + Math.sin(a) * r * 0.36, ey, f);
          ctx.moveTo(x, y);
          ctx.lineTo(x + Math.cos(a + 1.6) * 7, y + Math.sin(a + 1.6) * 4 - 6);
        }
        ctx.stroke();
        ctx.strokeStyle = 'rgba(40,24,18,0.75)';
      }
    } else if (kind === 'crack') {
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 11; i++) {
        const a = (i * TAU) / 11 + 0.2;
        const pulse = 0.35 + 0.25 * Math.sin(t * 3 + i * 1.7);
        ctx.strokeStyle = G.hexA(col, pulse);
        ctx.lineWidth = 2;
        ctx.beginPath();
        let x = b.x + Math.cos(a) * r * 0.7, y = b.y + Math.sin(a) * r * 0.42;
        ctx.moveTo(x, y);
        for (let j = 1; j <= 4; j++) {
          const aa = a + (j % 2 ? 0.18 : -0.14);
          const rr = r * 0.7 + (R - r * 0.7) * (j / 4);
          x = b.x + Math.cos(aa) * rr;
          y = b.y + Math.sin(aa) * rr * 0.6;
          ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
    } else {
      ctx.globalCompositeOperation = 'lighter';
      const n = 28, rot = t * (b.phase >= 2 ? -0.6 : 0.15);
      for (let i = 0; i < n; i++) {
        const a = rot + (i * TAU) / n;
        const x = b.x + Math.cos(a) * R, y = b.y + Math.sin(a) * R * 0.6;
        ctx.strokeStyle = G.hexA(col, 0.35 + 0.2 * Math.sin(t * 2 + i));
        ctx.lineWidth = 2;
        ctx.beginPath();
        if (i % 5 === 4) { ctx.moveTo(x - 9, y + 4); ctx.lineTo(x + 9, y - 4); }
        else { ctx.moveTo(x, y - 6); ctx.lineTo(x, y + 6); }
        ctx.stroke();
      }
      ctx.strokeStyle = G.hexA(col, 0.18);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.ellipse(b.x, b.y, R * 1.1, R * 0.66, 0, 0, TAU);
      ctx.stroke();
    }
    ctx.restore();
  }
  // Draw a small creature bigger than its hitbox (art only) so it reads at game size.
  function grown(ctx, e, k, fn) {
    ctx.save();
    ctx.translate(e.x, e.y);
    ctx.scale(k, k);
    ctx.translate(-e.x, -e.y);
    fn();
    ctx.restore();
  }
  // Shared boss draw bits.
  function drawBossTele(ctx, b) {
    if (b.tele) drawLane(ctx, b.x, b.y, b.tele.x, b.tele.y, b.tele.k, b.tele.col, b.tele.w, A(b).t);
  }
  // Expanding ground ring on phase change.
  function drawPhaseFx(ctx, b, col) {
    if (!(b.phaseFx > 0)) return;
    const k = 1 - b.phaseFx / 1.2;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = G.hexA(col, clamp(1 - k, 0, 1));
    ctx.lineWidth = 5 * (1 - k) + 1;
    ctx.beginPath();
    ctx.ellipse(b.x, b.y, b.r * (1 + k * 4), b.r * (1 + k * 4) * 0.6, 0, 0, TAU);
    ctx.stroke();
    ctx.restore();
  }
  function drawSummonFx(ctx, b, col) {
    if (!(b.summonFx > 0)) return;
    ctx.save();
    ctx.globalAlpha = b.summonFx;
    ctx.strokeStyle = col;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(b.x, b.y, b.r * (2.6 - b.summonFx), b.r * (2.6 - b.summonFx) * 0.6, 0, 0, TAU);
    ctx.stroke();
    ctx.restore();
  }

  // ==================================================================
  // BOSS 0 — THE THORNMOTHER (floor 0)
  // A towering carnivorous bloom on a living trunk: writhing roots, thorned
  // whip-vines, and a crown of petals around a toothed maw ringed with eyes.
  // The bloom turns to face its prey, opens before each attack and flinches
  // shut on the release.
  // ==================================================================
  const THORN_ROOT = { n: 6, seg: 0.3, stiff: 3, wig: 0.18, freq: 1.4, curlP: 0.02, floor: 3 };
  const THORN_VINE = { n: 8, seg: 0.3, stiff: 2.6, wig: 0.25, wigP: 0.2, freq: 1.5, curlP: -0.16, floor: 6 };
  const THORN_COL = [
    { trunk: '#3f5e3a', root: '#4a5233', vine: '#3c7a4c', petal: '#c4467c', inner: '#e0739c', disc: '#5a1e3e', calyx: '#2f6a46', glow: C.magenta, eye: C.gold },
    { trunk: '#4e4430', root: '#5a4128', vine: '#6b5a2a', petal: '#d0582e', inner: '#ee8a4a', disc: '#5c1d1d', calyx: '#5a4a24', glow: C.red, eye: C.gold },
  ];
  const THORN = {
    thresholds: [0.5],
    speed: 70,
    pause: 0.7,
    phaseCol: [C.pink, C.ember],
    phaseCol2: [C.gold, C.gold],
    phaseText: ['', 'THE ROOTS AWAKEN'],
    shotMul: 1.4,
    dieT: 2.6,
    // entrance: soil bursts as she grows up out of the floor
    enter(b) {
      G.particles(b.x, b.y, 40, '#7a5a34', 260, 0.8, 4);
      G.particles(b.x, b.y, 20, C.pink, 200, 0.7, 3);
      G.shake(10);
    },
    // Trunk lean (local forward offset) toward the prey in anticipation.
    lean(b) {
      const an = A(b);
      return b.r * (0.12 * Math.sin(an.t * 0.9) + 0.35 * an.ant - 0.2 * an.rec + 0.3 * an.aux);
    },
    anim(b, dt) {
      const an = b.an, r = b.r;
      // roots drag along the ground behind it
      for (let k = 0; k < 6; k++) {
        const a = (k * TAU) / 6 + 0.4;
        const p = wpt(b, Math.cos(a) * r * 0.45, Math.sin(a) * r * 0.45, r * 0.25);
        chain(b, k, THORN_ROOT, p.x, p.y, p.z, an.face + a, -0.35, dt, k * 1.7);
      }
      // whip-vines rising from the trunk
      const ln = THORN.lean(b);
      for (let k = 0; k < 4; k++) {
        const a = (k * TAU) / 4 + Math.PI / 4 + 0.25 * Math.sin(an.t * 0.7 + k);
        const p = wpt(b, ln * 0.55 + Math.cos(a) * r * 0.3, Math.sin(a) * r * 0.3, r * 1.45);
        chain(b, 6 + k, THORN_VINE, p.x, p.y, p.z, an.face + a, 0.85 + 0.25 * an.ant - 1.6 * dieK(b), dt, k * 1.3, (1 + b.phase * 0.6) * (1 - dieK(b)));
      }
    },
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
    name: 'THE THORNMOTHER', title: 'Root of the Verdant Wreck', hp: 4200, r: 44,
    color: C.magenta, bc: C.pink,
    init(b) { bossInit(b); },
    update(b, dt, rate) { bossUpdate(b, dt, rate, THORN); },
    draw(ctx, b) {
      const an = A(b), r = b.r, ph = Math.min(b.phase || 0, 1), P = THORN_COL[ph];
      const MT = mat(P.trunk), MR = mat(P.root), MV = mat(P.vine), MP = mat(P.petal), MI = mat(P.inner), MD = mat(P.disc), MC = mat(P.calyx);
      const ik0 = introK(b), dk = dieK(b);
      // entrance: bursts up out of the soil; death: wilts forward and sinks back into it
      const g = easeBack(clamp(ik0 * 1.15, 0, 1)) * (1 - 0.85 * clamp((dk - 0.4) / 0.6, 0, 1));
      drawBossTele(ctx, b);
      if (ph >= 1) arena(ctx, b, 'thorn', clamp(b.phaseAge || 1, 0, 1) * (1 - dk), P.glow, an.t);
      shadow(ctx, b, r * 1.7 * Math.min(1, 0.3 + g), 0);
      ctx.save();
      bodyXf(ctx, b, g, 1 - clamp((dk - 0.8) / 0.2, 0, 1));
      halo(ctx, P.glow, b.x, b.y - r * 2.6, r * 2.6, (0.35 + 0.35 * an.ant) * (1 - dk));
      rig(ctx, b, an.face);
      const ln = THORN.lean(b) + dk * r * 1.3;
      // roots
      for (let k = 0; k < 6; k++) {
        const c = an.ch[k];
        if (c) tube(c.map(off), taper(c.length, r * 0.3, r * 0.07), MR);
      }
      // trunk: a swaying segmented stalk
      const sw = Math.sin(an.t * 1.1) * r * 0.08;
      const TR = [L(0, 0, r * 0.15), L(ln * 0.15, sw * 0.3, r * 0.8), L(ln * 0.45, sw * 0.7, r * 1.45), L(ln * 0.8, sw, r * 2.05)];
      tube(TR, [r * 0.72, r * 0.6, r * 0.5, r * 0.42], MT);
      // bark knots
      for (const [a, z] of [[0.8, 0.6], [2.6, 1.0], [4.4, 0.75], [1.7, 1.5]]) {
        ell(L(Math.cos(a) * r * 0.3 + ln * z * 0.2, Math.sin(a) * r * 0.3, r * z), r * 0.1, r * 0.1, r * 0.1, an.face, 0, MR);
      }
      // two broad leaves drooping from the trunk
      for (const s of [-1, 1]) {
        const base = L(ln * 0.3, s * r * 0.22, r * 1.1);
        const d = L(0.2, s * 0.85, -0.35 + 0.1 * Math.sin(an.t * 1.3 + s));
        const sd = L(1, 0, 0.1);
        poly(leaf(base, d, sd, L(0, 0, 1), r * 1.05, r * 0.32, r * 0.12), MV);
      }
      // thorned whip-vines with glowing seed pods
      for (let k = 0; k < 4; k++) {
        const c = an.ch[6 + k];
        if (!c) continue;
        const pts = c.map(off);
        tube(pts, taper(pts.length, r * 0.2, r * 0.06), MV);
        for (let i = 2; i < pts.length - 1; i += 2) {
          const p = pts[i], q = pts[i - 1];
          const dx = p.x - q.x, dy = p.y - q.y, dl = Math.hypot(dx, dy) || 1, sd = i % 4 ? 1 : -1;
          poly([
            { x: p.x, y: p.y, z: p.z + r * 0.06 },
            { x: p.x + (-dy / dl) * sd * r * 0.22, y: p.y + (dx / dl) * sd * r * 0.22, z: p.z + r * 0.12 },
            { x: p.x + (dx / dl) * r * 0.1, y: p.y + (dy / dl) * r * 0.1, z: p.z },
          ], MI, 0.5, 1.1);
        }
        const tip = pts[pts.length - 1];
        ell(tip, r * 0.13, r * 0.13, r * 0.15, 0, 0, MP, { glow: an.ant > 0.4 ? P.glow : null, bias: 1 });
      }
      // ---- the bloom ----
      const tilt = 0.55 + 0.15 * an.ant - 1.0 * dk;
      const ct = Math.cos(tilt), st = Math.sin(tilt);
      const n = L(ct, 0, st); // facing normal (toward the prey, tipped up)
      const u = L(0, 1, 0); // bloom-plane right
      const v = L(-st, 0, ct); // bloom-plane up
      const Cn = L(ln + r * 0.1, sw, r * 2.45);
      const open = clamp(0.3 + 0.7 * an.ant - 0.4 * an.rec - 1.4 * dk, -0.45, 1.15);
      const spin = b.rot * 0.1;
      // calyx (back of the bloom)
      ell(add3(Cn, n, -r * 0.22), r * 0.3, r * 0.58, r * 0.58, an.face, tilt, MC);
      // outer petals: fold forward when closed, spread when open
      const petal = (th, len, w, m, bias) => {
        const dirP = { x: Math.cos(th) * u.x + Math.sin(th) * v.x, y: Math.cos(th) * u.y + Math.sin(th) * v.y, z: Math.cos(th) * u.z + Math.sin(th) * v.z };
        const sideP = { x: -Math.sin(th) * u.x + Math.cos(th) * v.x, y: -Math.sin(th) * u.y + Math.cos(th) * v.y, z: -Math.sin(th) * u.z + Math.cos(th) * v.z };
        const fold = lerp(1.05, -0.2, open);
        const d = { x: dirP.x * Math.cos(fold) + n.x * Math.sin(fold), y: dirP.y * Math.cos(fold) + n.y * Math.sin(fold), z: dirP.z * Math.cos(fold) + n.z * Math.sin(fold) };
        const base = add3(Cn, dirP, r * 0.36);
        poly(leaf(base, d, sideP, n, len, w, r * 0.1), m, bias);
      };
      for (let k = 0; k < 8; k++) petal(spin + (k * TAU) / 8 + 0.05 * Math.sin(an.t * 1.4 + k), r * (0.85 + 0.3 * open), r * 0.38, MP, 0);
      for (let k = 0; k < 8; k++) petal(spin + ((k + 0.5) * TAU) / 8, r * (0.5 + 0.2 * open), r * 0.24, MI, r * 0.1);
      // disc
      ell(add3(Cn, n, r * 0.05), r * 0.12, r * 0.55, r * 0.55, an.face, tilt, MD, { bias: r * 0.2 });
      // maw + eyes, only when the bloom faces the camera
      const vis = n.y + 0.6 * n.z;
      if (vis > -0.1) {
        const mc = add3(Cn, n, r * 0.12);
        const mr = r * clamp(0.2 + 0.12 * an.ant - 0.08 * an.rec, 0.1, 0.34);
        const ring = [], teeth = [];
        for (let i = 0; i < 16; i++) {
          const a = (i * TAU) / 16;
          const p = { x: mc.x + (Math.cos(a) * u.x + Math.sin(a) * v.x) * mr, y: mc.y + (Math.cos(a) * u.y + Math.sin(a) * v.y) * mr, z: mc.z + (Math.cos(a) * u.z + Math.sin(a) * v.z) * mr };
          ring.push(SX(p), SY(p));
          if (i % 2 === 0) {
            const q = { x: mc.x + (Math.cos(a + 0.2) * u.x + Math.sin(a + 0.2) * v.x) * mr * 0.45, y: mc.y + (Math.cos(a + 0.2) * u.y + Math.sin(a + 0.2) * v.y) * mr * 0.45, z: mc.z + (Math.cos(a + 0.2) * u.z + Math.sin(a + 0.2) * v.z) * mr * 0.45 };
            teeth.push(SX(p), SY(p), SX(q), SY(q));
          }
        }
        const mx = SX(mc), my = SY(mc), glowCol = P.glow, MDd = MD, inner = mat(P.inner);
        custom(DEP(mc) + r * 0.4, (g) => {
          halo(g, glowCol, mx, my, mr * 2.4, 0.5 + 0.5 * an.ant);
          g.beginPath();
          g.moveTo(ring[0], ring[1]);
          for (let i = 2; i < ring.length; i += 2) g.lineTo(ring[i], ring[i + 1]);
          g.closePath();
          g.fillStyle = '#12030a';
          g.fill();
          g.strokeStyle = MDd.line;
          g.lineWidth = 2.5;
          g.stroke();
          // teeth: triangles from the rim toward the throat
          g.fillStyle = inner.flash;
          g.beginPath();
          for (let i = 0; i < teeth.length; i += 4) {
            const j = (i + 4) % teeth.length;
            g.moveTo(teeth[i], teeth[i + 1]);
            g.lineTo(teeth[i + 2], teeth[i + 3]);
            g.lineTo(teeth[j], teeth[j + 1]);
          }
          g.fill();
          halo(g, glowCol, mx, my, mr * 1.1, 0.9);
        });
        const ob = blink(b);
        for (let k = 0; k < 6; k++) {
          const a = (k * TAU) / 6 + 0.26;
          const p = add3(add3(add3(Cn, n, r * 0.12), u, Math.cos(a) * r * 0.4), v, Math.sin(a) * r * 0.4);
          eye(p, r * 0.07, n, P.eye, (k % 2 ? ob : 1) * (1 - 0.35 * an.ant) * (1 - dk));
        }
      }
      paint(ctx);
      ctx.restore();
      drawSummonFx(ctx, b, P.glow);
      drawPhaseFx(ctx, b, P.glow);
      b.artH = r * 3.6 * Math.max(0.2, g);
    },
  };

  // ==================================================================
  // BOSS 1 — GLASS LEVIATHAN (floor 2)
  // Rafi's mirror field, grown into a serpent: an obsidian-glass body that
  // slithers in coils over the sand, rearing up like a cobra with a hood of
  // nine mirror panes. Before an attack it rears higher, flares the hood and
  // opens its jaws; before a dash it coils low with the hood flattened back.
  // Phase 2 (THE GLASS SHATTERS): panes break away and orbit it, ember light
  // shows through the cracks.
  // ==================================================================
  const LEVI_BODY = { n: 11, seg: 0.42, stiff: 3.2, wig: 0.3, freq: 1.4, curl: 0.22, floor: 12 };
  const LEVI_COL = [
    { body: '#3e3656', belly: '#8d7aa6', pane: '#ecd7a2', mirror: '#6a5f96', horn: '#f2d9a8', jaw: '#2a2238', glow: C.magenta, eye: C.rose, throat: C.magenta },
    { body: '#3a2228', belly: '#9a6250', pane: '#f0a868', mirror: '#7a3a3a', horn: '#f6c48a', jaw: '#24141a', glow: C.ember, eye: C.pale, throat: C.ember },
  ];
  const LEVI = {
    thresholds: [0.5],
    speed: 80,
    pause: 0.65,
    phaseCol: [C.magenta, C.ember],
    phaseCol2: [C.violet, C.violet],
    phaseText: ['', 'THE GLASS SHATTERS'],
    shotMul: 1.5,
    dieT: 2.6,
    enter(b) {
      G.particles(b.x, b.y, 50, '#e8c080', 320, 0.9, 4);
      G.particles(b.x, b.y, 16, C.magenta, 240, 0.7, 3);
      G.shake(12);
    },
    face(b) {
      return b.dashAng != null ? b.dashAng : undefined;
    },
    anim(b, dt) {
      const an = b.an, r = b.r;
      const p = wpt(b, -0.5 * r, 0, r * 0.4);
      chain(b, 0, LEVI_BODY, p.x, p.y, p.z, an.face + Math.PI * 0.45, -0.2, dt, 0, 0.6 + clamp(an.spd / 160, 0, 1.2));
    },
    // Neck/head pose in local space.
    pose(b) {
      const an = A(b), r = b.r, coil = an.aux;
      const sw = Math.sin(an.t * 1.2) * r * 0.14;
      const rear = 1 - 0.5 * coil;
      const dk = dieK(b);
      const hz = (r * (2.75 * rear + 0.12 * Math.sin(an.t * 1.5)) + an.ant * r * 0.45 - an.rec * r * 0.25) * (1 - 0.72 * dk);
      const hx = r * (0.2 + 0.25 * an.ant - 0.55 * coil + 0.9 * dk);
      return { sw, hz, hx, coil };
    },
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
  G.BOSSES[1] = {
    name: 'GLASS LEVIATHAN', title: 'Tyrant of the Glass Expanse', hp: 5600, r: 46,
    color: C.glass, bc: C.magenta,
    init(b) { bossInit(b); },
    update(b, dt, rate) { bossUpdate(b, dt, rate, LEVI); },
    draw(ctx, b) {
      const an = A(b), r = b.r, ph = Math.min(b.phase || 0, 1), P = LEVI_COL[ph];
      const MBd = mat(P.body), MBe = mat(P.belly), MP = mat(P.pane), MH = mat(P.horn), MJ = mat(P.jaw), MT = mat(P.throat), MM = mat(P.mirror);
      const { sw, hz, hx, coil } = LEVI.pose(b);
      const w = b.cur ? 0 : an.ant; // pre-attack wind-up
      const ik0 = introK(b), dk = dieK(b);
      // entrance: bursts up out of the sand; death: hood shatters, it slumps and sinks
      const g = easeBack(clamp(ik0 * 1.1, 0, 1)) * (1 - 0.8 * clamp((dk - 0.5) / 0.5, 0, 1));
      drawBossTele(ctx, b);
      if (ph >= 1) arena(ctx, b, 'crack', clamp(b.phaseAge || 1, 0, 1), P.glow, an.t);
      shadow(ctx, b, r * 1.9 * Math.min(1, 0.3 + g), 0);
      chargeRing(ctx, b, r * 1.6, Math.max(w, coil), P.glow, an.t);
      const jt = tremble(b, Math.max(w * 0.6, coil, dk * 0.8), 2);
      ctx.save();
      ctx.translate(jt.x, jt.y);
      bodyXf(ctx, b, g, 1 - clamp((dk - 0.8) / 0.2, 0, 1));
      rig(ctx, b, an.face);
      // coils on the ground, each segment carrying a standing glass fin
      const c = an.ch[0];
      if (c) {
        const pts = c.map(off);
        tube(pts, taper(pts.length, r * 0.66, r * 0.12), MBd);
        for (let i = 1; i < pts.length; i++) {
          const p = pts[i], q = pts[i - 1], k = 1 - i / pts.length;
          if (ph === 1 && i % 3 === 1) continue;
          const top = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, z: (p.z + q.z) / 2 + r * 0.3 * k + r * 0.1 };
          poly([{ x: q.x, y: q.y, z: q.z + r * 0.2 * k }, { x: top.x + (q.x - p.x) * 0.3, y: top.y + (q.y - p.y) * 0.3, z: top.z + r * 0.42 * k }, { x: p.x, y: p.y, z: p.z + r * 0.2 * k }], MP, 2, 1.4);
        }
      }
      // neck rising from the coils, with pale belly plates
      const B0 = L(-0.5 * r, 0, r * 0.45), B1 = L(-0.35 * r, sw * 0.4, hz * 0.42), B2 = L(hx * 0.45 - 0.15 * r, sw * 0.8, hz * 0.76), B3 = L(hx, sw, hz);
      tube([B0, B1, B2, B3], [r * 0.7, r * 0.62, r * 0.52, r * 0.44], MBd);
      for (let i = 1; i < 6; i++) {
        const k = i / 6;
        const a = k < 0.5 ? lin(B1, B2, 1 - k * 2, k * 2) : lin(B2, B3, 2 - k * 2, k * 2 - 1);
        ell(add3(a, L(1, 0, 0), r * 0.22), r * 0.12, r * 0.3, r * 0.14, an.face, 0.8, MBe, { bias: 1 });
      }
      // head + jaws
      const hp = -0.35 + 0.3 * w - 0.25 * coil;
      const fw = L(Math.cos(hp), 0, Math.sin(hp));
      const Hc = add3(B3, fw, r * 0.32);
      const open = clamp(0.08 + 0.85 * w + 0.4 * (b.cur ? an.ant : 0) - 0.6 * an.rec, 0, 1);
      ell(Hc, r * 0.62, r * 0.42, r * 0.3, an.face, hp, MBd);
      const jp = hp - 0.15 - open * 0.75;
      const Jc = add3(add3(B3, L(Math.cos(jp), 0, Math.sin(jp)), r * 0.3), L(0, 0, 1), -r * 0.16);
      if (open > 0.15) ell(add3(Hc, L(0, 0, 1), -r * 0.18), r * 0.4, r * 0.28, r * 0.14, an.face, hp - open * 0.4, MT, { glow: P.throat, bias: -2 });
      ell(Jc, r * 0.52, r * 0.34, r * 0.16, an.face, jp, MJ);
      // swept-back glass horns
      for (const s of [-1, 1]) {
        const base = add3(Hc, L(-0.1, s * 0.45, 0.6), r * 0.4);
        poly([add3(base, L(1, 0, 0), r * 0.16), add3(base, L(-1.1, s * 0.5, 0.7), r * 0.7), add3(base, L(-1, 0, 0), r * 0.1), add3(base, L(0, 0, -1), r * 0.12)], MH, 2, 1.6);
      }
      for (const s of [-1, 1]) eye(add3(Hc, L(0.32, s * 0.62, 0.32), r * 0.6), r * (0.1 + 0.03 * w), L(0.55, s * 0.8, 0.4), P.eye, w > 0.2 ? 1 : blink(b));
      // the hood: nine mirror panes behind the head; flares wide to attack, folds back to dash
      const Hd = lin(B2, B3, 0.45, 0.55);
      const hn = L(1, 0, 0.15), hu = L(0, 1, 0), hv = L(0, 0, 1);
      const hOpen = clamp(0.3 + 0.75 * an.ant - 0.6 * coil + 0.3 * (ph === 1 ? 1 : 0), 0, 1.1);
      const fold = lerp(1.25, 0.02, hOpen);
      const tips = [];
      for (let k = 0; k < 9; k++) {
        const th = ((k - 4) / 4) * 1.4;
        const dir = lin(hv, hu, Math.cos(th), Math.sin(th));
        const sd = lin(hu, hv, Math.cos(th), -Math.sin(th));
        const d = lin(dir, hn, Math.cos(fold), -Math.sin(fold));
        const len = r * (1.15 + 0.4 * hOpen) * (1 - 0.2 * Math.abs(th)) * (1 + 0.04 * Math.sin(an.t * 2 + k));
        const base = add3(add3(Hd, dir, r * (0.25 + 2.6 * dk)), hn, -r * 0.12);
        if (dk > 0) base.z = Math.max(4, base.z - dk * dk * r * 3.2);
        if (ph === 1 && (k === 1 || k === 5 || k === 7)) {
          // a broken stub where a pane was
          poly(pane(base, d, sd, len * 0.35, r * 0.16, 0.6), MP, -r * 0.1, 1.4);
          continue;
        }
        poly(pane(base, d, sd, len, r * 0.2, 0.6), MP, -r * 0.1, 1.6);
        poly(pane(add3(add3(base, d, len * 0.12), hn, r * 0.02), d, sd, len * 0.72, r * 0.12, 0.6), MM, -r * 0.1 + 0.5, 0);
        tips.push(add3(base, d, len * 0.92));
      }
      // phase 2: broken panes orbit the head
      if (ph === 1) {
        for (let k = 0; k < 6; k++) {
          const a = an.t * 0.9 + (k * TAU) / 6;
          const p = add3(Hd, L(Math.cos(a), Math.sin(a), 0), r * 1.35);
          p.z += Math.sin(a * 2 + k) * r * 0.35;
          const d = L(Math.cos(a * 3), Math.sin(a * 3), 0.6);
          const dl = Math.hypot(d.x, d.y, d.z);
          poly(pane(p, { x: d.x / dl, y: d.y / dl, z: d.z / dl }, L(0, 0, 1), r * 0.5, r * 0.14, 0.5), MP, 0, 1.2);
        }
      }
      // mirror glints along the hood
      const tw = tips.map((p) => [SX(p), SY(p)]), tt = an.t;
      custom(DEP(B3) + r * 2, (g) => {
        tw.forEach(([x, y], k) => {
          const s = Math.sin(tt * 1.7 + k * 1.9);
          if (s > 0.6) glint(g, x, y, 7, (s - 0.6) * 2.2);
        });
      });
      paint(ctx);
      ctx.restore();
      halo(ctx, P.glow, b.x, b.y - hz, r * (1.2 + 1.4 * open), 0.25 + 0.4 * open);
      if (dk > 0) for (let k = 0; k < 4; k++) halo(ctx, C.ember, b.x + Math.cos(k * 1.9) * r * 0.8, b.y - r * (0.4 + k * 0.35), r * (0.6 + dk), dk * (0.5 + 0.5 * Math.sin(an.t * 20 + k)));
      drawSummonFx(ctx, b, P.glow);
      drawPhaseFx(ctx, b, P.glow);
      b.artH = (hz + r * 0.9) * Math.max(0.3, g);
    },
  };

  // ==================================================================
  // BOSS 2 — THE RECURRENT (floor 3)
  // Really Tally, the kind old Loop Terminal, ten thousand years on: a hunched
  // brass cabinet that tore itself off its bolts, cables trailing, a clock face
  // stopped at 6:12, tally marks scratched down its side. Its two long arms cup
  // one small warm light in front of it: Monday, still held shut.
  // Wind-up: the key in its back spins, it straightens, and the arms lift wide
  // (the light hangs alone). Phase 2: the dial glass cracks. Phase 3: the hands
  // run backwards and the light it holds burns bright.
  // ==================================================================
  const TALLY_CABLE = { n: 5, seg: 0.34, stiff: 3, wig: 0.15, freq: 1.2, floor: 3 };
  const TALLY_COL = [
    { brass: '#8c6c3e', panel: '#6a5844', patina: '#5e7a5e', dark: '#3a2e26', dial: '#e6dac0', cable: '#2e2a34', glow: C.magenta, held: C.gold },
    { brass: '#93703a', panel: '#6e5640', patina: '#6a7a52', dark: '#3c2e22', dial: '#e8d6b0', cable: '#30282a', glow: C.gold, held: C.gold },
    { brass: '#a48450', panel: '#7a6450', patina: '#7a8460', dark: '#44362a', dial: '#f2e6cc', cable: '#3a3034', glow: C.pale, held: C.pale },
  ];
  const RECUR = {
    thresholds: [0.66, 0.33],
    speed: 75,
    pause: 0.6,
    phaseCol: [C.magenta, C.gold, C.pale],
    phaseCol2: [C.orange, C.pink, C.orange],
    phaseText: ['', 'THE LOOP TIGHTENS', 'IT WAS ALWAYS HERE'],
    shotMul: 1.4,
    dieT: 3.2,
    enter(b) {
      G.particles(b.x, b.y, 30, '#8c6c3e', 220, 0.8, 3);
      G.shake(6);
    },
    face(b) {
      return b.dashAng != null ? b.dashAng : undefined;
    },
    anim(b, dt) {
      const an = b.an, r = b.r;
      const z0 = RECUR.lift(b);
      for (let k = 0; k < 4; k++) {
        const a = (k * TAU) / 4 + 0.6;
        const p = wpt(b, Math.cos(a) * r * 0.45, Math.sin(a) * r * 0.45, z0 - r * 0.2);
        chain(b, k, TALLY_CABLE, p.x, p.y, p.z, an.face + Math.PI + (k - 1.5) * 0.5, -1.0, dt, k * 1.3);
      }
      an.key = (an.key || 0) + dt * (0.5 + 9 * (b.cur ? 0.3 : an.ant) + 2 * an.aux + 7 * (1 - introK(b))) * (1 - dieK(b));
    },
    lift(b) {
      const an = A(b);
      // entrance: lifts off the floor; death: settles back down onto it
      return b.r * (0.55 + 0.1 * Math.sin(an.t * 1.1) + 0.15 * an.ant) * clamp(introK(b) * 1.4 - 0.2, 0.05, 1) * (1 - 0.9 * dieK(b));
    },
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
  G.BOSSES[2] = {
    name: 'THE RECURRENT', title: 'That Which Was Always Here', hp: 7800, r: 48,
    color: C.violet, bc: C.magenta,
    init(b) { bossInit(b); },
    update(b, dt, rate) { bossUpdate(b, dt, rate, RECUR); },
    draw(ctx, b) {
      const an = A(b), r = b.r, ph = Math.min(b.phase || 0, 2), P = TALLY_COL[ph];
      const MBr = mat(P.brass), MPn = mat(P.panel), MPt = mat(P.patina), MDk = mat(P.dark), MCb = mat(P.cable), MDl = mat(P.dial);
      const w = b.cur ? 0 : an.ant, coil = an.aux, act = b.cur ? an.ant : 0;
      const z0 = RECUR.lift(b);
      const ik0 = introK(b), dk = dieK(b);
      // entrance: slumped and dark, its lamp flickers on and it straightens up
      const wake = clamp(ik0 * 1.6 - 0.25, 0, 1), lampOn = ik0 < 1 ? (ik0 > 0.25 ? (Math.sin(ik0 * 60) > -0.2 || ik0 > 0.6 ? 1 : 0.15) : 0.1) : 1;
      drawBossTele(ctx, b);
      if (ph >= 1) arena(ctx, b, 'tally', clamp(b.phaseAge || 1, 0, 1), P.glow, an.t);
      shadow(ctx, b, r * 1.5, z0 * 0.4);
      chargeRing(ctx, b, r * 1.5, Math.max(w, coil), P.glow, an.t);
      const jt = tremble(b, Math.max(w, coil) * 0.8, 1.6);
      ctx.save();
      ctx.translate(jt.x, jt.y);
      rig(ctx, b, an.face);
      // severed cables dragging on the floor
      for (let k = 0; k < 4; k++) {
        const c = an.ch[k];
        if (!c) continue;
        const pts = c.map(off);
        tube(pts, taper(pts.length, r * 0.13, r * 0.08), MCb);
        ell(pts[pts.length - 1], r * 0.1, r * 0.1, r * 0.08, 0, 0, MBr, { bias: 1 });
      }
      // pedestal, still wearing its torn bolt plate
      ell(L(0, 0, z0), r * 0.62, r * 0.62, r * 0.28, an.face, 0, MDk);
      for (let k = 0; k < 5; k++) {
        const a = (k * TAU) / 5 + 0.4;
        ell(L(Math.cos(a) * r * 0.55, Math.sin(a) * r * 0.55, z0 - r * 0.12), r * 0.07, r * 0.07, r * 0.12, an.face, 0, MBr);
      }
      // cabinet: hunched forward, straightens to attack, leans in to dash
      const h = 0.24 - 0.2 * w + 0.15 * coil - 0.08 * an.rec + 0.45 * (1 - wake) + 0.35 * dk;
      const ax = L(Math.cos(h), 0, -Math.sin(h)), ay = L(0, 1, 0), az = L(Math.sin(h), 0, Math.cos(h));
      const hx = r * 0.5, hy = r * 0.78, hz = r * 0.98;
      const Cb = lin(L(0, 0, z0 + r * 0.25), az, 1, hz);
      box(Cb, ax, ay, az, hx, hy, hz, MPn, 0, 2);
      // brass corner posts and a patina skirt
      for (const sx of [-1, 1]) {
        for (const sy of [-1, 1]) {
          const base = lin(lin(Cb, ax, 1, sx * hx), ay, 1, sy * hy);
          tube([lin(base, az, 1, -hz), lin(base, az, 1, hz)], [r * 0.13, r * 0.13], MBr, 1);
        }
      }
      box(lin(Cb, az, 1, -hz * 0.82), ax, ay, az, hx * 1.06, hy * 1.04, hz * 0.18, MPt, 0.5, 1.5);
      // roof cap, status lamp and a little bell
      const top = lin(Cb, az, 1, hz);
      ell(lin(top, az, 1, r * 0.08), r * 0.58, r * 0.85, r * 0.26, an.face, h, MBr);
      const lampC = lin(top, az, 1, r * 0.38);
      const lampS = r * (0.14 + 0.08 * w + 0.05 * Math.sin(an.t * 3));
      const lit = lampOn * (1 - dk);
      ell(lampC, lampS, lampS, lampS * 1.1, 0, 0, lit > 0.5 ? mat(P.glow) : MDk, lit > 0.5 ? { glow: P.glow, bias: 1 } : { bias: 1 });
      // barnacles
      for (const [a, b2, c2] of [[0.9, -0.7, -0.6], [0.9, 0.55, -0.75], [0.6, 0.8, -0.3], [-0.2, -0.85, -0.65], [0.95, 0.2, -0.8]]) {
        ell(lin(lin(lin(Cb, ax, 1, a * hx), ay, 1, b2 * hy), az, 1, c2 * hz), r * 0.08, r * 0.08, r * 0.07, an.face, 0, MDl, { bias: 2 });
      }
      // wind-up key in its back: turns slowly, spins hard before an attack
      const kc = lin(lin(Cb, ax, 1, -hx - r * 0.1), az, 1, r * 0.25);
      const kk = an.key || 0;
      tube([lin(Cb, ax, 1, -hx), lin(kc, ax, 1, -r * 0.2)], [r * 0.1, r * 0.1], MBr);
      for (const s of [-1, 1]) {
        const d = lin(ay, az, Math.cos(kk) * s, Math.sin(kk) * s);
        ell(lin(lin(kc, ax, 1, -r * 0.28), d, 1, r * 0.22), r * 0.05, r * 0.2, r * 0.14, an.face, 0, MBr, { bias: 1 });
      }
      // side faces: a turning gear and ten thousand years of tally marks
      for (const s of [-1, 1]) {
        const n = L(0, s, 0);
        if (n.y + 0.6 * n.z <= 0.01) continue;
        const fc = lin(Cb, ay, 1, s * (hy + 1));
        const gc = lin(lin(fc, az, 1, hz * 0.4), ax, 1, -hx * 0.2);
        const spin = b.rot * (0.6 + 2 * an.ant) * s * (ph === 2 ? -2 : 1);
        const gear = [];
        for (let i = 0; i < 24; i++) {
          const a = spin + (i * TAU) / 24, R = r * (i % 2 ? 0.3 : 0.37);
          const q = lin(lin(gc, ax, 1, Math.cos(a) * R), az, 1, Math.sin(a) * R);
          gear.push(SX(q), SY(q));
        }
        const hub = ring2(gc, ax, az, r * 0.1, 10);
        const marks = [];
        for (let i = 0; i < 18; i++) {
          const g5 = (i / 5) | 0, j = i % 5;
          const x0 = -hx * 0.8 + (i - g5) * hx * 0.09 + g5 * hx * 0.15;
          const p0 = lin(lin(fc, ax, 1, x0), az, 1, -hz * 0.15), p1 = lin(lin(fc, ax, 1, x0), az, 1, -hz * 0.5);
          if (j === 4) {
            const a0 = lin(lin(fc, ax, 1, x0 - hx * 0.4), az, 1, -hz * 0.2), a1 = lin(lin(fc, ax, 1, x0 + hx * 0.05), az, 1, -hz * 0.45);
            marks.push(SX(a0), SY(a0), SX(a1), SY(a1));
          } else marks.push(SX(p0), SY(p0), SX(p1), SY(p1));
        }
        const brass = MBr;
        custom(DEP(fc) + 2, (g) => {
          pathPts(g, gear, true);
          g.fillStyle = brass.lv[3];
          g.fill();
          g.strokeStyle = brass.line;
          g.lineWidth = 1.5;
          g.stroke();
          pathPts(g, hub, true);
          g.fillStyle = brass.dark;
          g.fill();
          g.strokeStyle = 'rgba(240,228,200,0.55)';
          g.lineWidth = 1.3;
          g.beginPath();
          for (let i = 0; i < marks.length; i += 4) { g.moveTo(marks[i], marks[i + 1]); g.lineTo(marks[i + 2], marks[i + 3]); }
          g.stroke();
        });
      }
      // clock face, stopped at 6:12; the minute hand strains forward and slips back
      const vis = ax.y + 0.6 * ax.z;
      const D = lin(lin(Cb, ax, 1, hx + 1), az, 1, hz * 0.22);
      const DR = r * 0.56;
      if (vis > -0.05) {
        const rim = ring2(D, ay, az, DR * 1.1, 28), face = ring2(D, ay, az, DR, 28);
        const ticks = [];
        for (let i = 0; i < 12; i++) {
          const a = (i * TAU) / 12;
          const p0 = lin(lin(D, ay, 1, Math.sin(a) * DR * 0.78), az, 1, Math.cos(a) * DR * 0.78);
          const p1 = lin(lin(D, ay, 1, Math.sin(a) * DR * 0.92), az, 1, Math.cos(a) * DR * 0.92);
          ticks.push(SX(p0), SY(p0), SX(p1), SY(p1));
        }
        const t = an.t;
        const slip = (t * 0.8) % 1;
        const strain = (slip < 0.85 ? (slip / 0.85) * 0.06 : 0.06 * (1 - (slip - 0.85) / 0.15)) * (1 - dk);
        const back = ph === 2 && dk === 0 ? -t * 2.2 : 0;
        const hands = [
          [((6 + 12 / 60) / 12) * TAU + back * 0.083, DR * 0.5, 3.2],
          [(12 / 60) * TAU + strain + back, DR * 0.78, 2.2],
          [((Math.floor(t * 2) % 2) / 60) * TAU + back * 6, DR * 0.85, 1],
        ].map(([a, len, lw]) => {
          const p = lin(lin(D, ay, 1, Math.sin(a) * len), az, 1, Math.cos(a) * len);
          return [SX(p), SY(p), lw];
        });
        const cx = SX(D), cy = SY(D), cracked = ph >= 1, dialM = MDl, brass = MBr;
        const cr = [[0.1, 0.9, -0.6], [0.3, -0.9, 0.2], [-0.2, 0.1, 0.95]].map(([a, bb, c3]) => {
          const p0 = lin(lin(D, ay, 1, a * DR * 0.2), az, 1, c3 * DR * 0.1);
          const p1 = lin(lin(D, ay, 1, bb * DR * 0.95), az, 1, c3 * DR * 0.9);
          return [SX(p0), SY(p0), SX(p1), SY(p1)];
        });
        custom(DEP(D) + r * 0.6, (g) => {
          pathPts(g, rim, true);
          g.fillStyle = brass.lv[4];
          g.fill();
          g.strokeStyle = brass.line;
          g.lineWidth = 2;
          g.stroke();
          pathPts(g, face, true);
          g.fillStyle = dialM.lite;
          g.fill();
          g.strokeStyle = 'rgba(60,40,24,0.6)';
          g.lineWidth = 1.2;
          g.stroke();
          g.strokeStyle = '#3a2a1c';
          g.lineWidth = 1.6;
          g.beginPath();
          for (let i = 0; i < ticks.length; i += 4) { g.moveTo(ticks[i], ticks[i + 1]); g.lineTo(ticks[i + 2], ticks[i + 3]); }
          g.stroke();
          for (const [x, y, lw] of hands) {
            g.strokeStyle = lw < 1.5 ? '#b0283e' : '#241810';
            g.lineWidth = lw;
            g.beginPath();
            g.moveTo(cx, cy);
            g.lineTo(x, y);
            g.stroke();
          }
          if (cracked) {
            g.strokeStyle = 'rgba(255,255,255,0.7)';
            g.lineWidth = 1;
            g.beginPath();
            for (const [x0, y0, x1, y1] of cr) { g.moveTo(x0, y0); g.lineTo((x0 + x1) / 2 + 3, (y0 + y1) / 2 - 2); g.lineTo(x1, y1); }
            g.stroke();
          }
        });
        // the eye at the hub of the hands
        eye(lin(D, ax, 1, r * 0.04), r * (0.1 + 0.04 * w), ax, P.glow, (w > 0.2 ? 1 : blink(b) * (ph === 2 ? 0.8 : 0.6)) * (1 - dk) * lampOn);
      }
      // long arms: cupping the held light at rest, lifting wide to wind up
      const hold = clamp(1 - w * 1.2 - act * 0.6 - coil, 0, 1) * (1 - dk);
      const sad = 0.06 * Math.sin(an.t * 0.9);
      for (const s of [-1, 1]) {
        const sh = lin(lin(Cb, ay, 1, s * (hy + r * 0.12)), az, 1, hz * 0.45);
        const rest = L(r * 0.95, s * r * 0.3, z0 + r * (0.85 + sad));
        const up = L(r * 0.3, s * r * 1.7, z0 + r * 2.9);
        const mid = L(r * 1.0, s * r * 1.35, z0 + r * 1.7);
        const tuck = L(r * 1.15, s * r * 0.7, z0 + r * 0.5);
        let hand = lin(rest, up, 1 - w, w);
        hand = lin(hand, mid, 1 - act, act);
        hand = lin(hand, tuck, 1 - coil, coil);
        // dying: the arms lower and open, letting go
        if (dk > 0) hand = lin(hand, L(r * 1.0, s * r * 1.2, r * 0.25), 1 - dk, dk);
        const elbow = ik(sh, hand, r * 1.05, r * 1.05);
        // outward elbow
        const el = lin(elbow, ay, 1, s * r * 0.35);
        tube([sh, el, hand], [r * 0.22, r * 0.18, r * 0.14], MBr);
        ell(sh, r * 0.2, r * 0.2, r * 0.2, an.face, 0, MPt);
        ell(el, r * 0.14, r * 0.14, r * 0.14, an.face, 0, MPt);
        // two-fingered grip: closed round the light, open wide to attack
        const open = clamp(0.2 + 0.9 * (1 - hold) - 0.4 * an.rec, 0, 1);
        const fd = L(0.9, -s * 0.2, -0.1);
        for (const f of [-1, 1]) {
          const fa = f * (0.25 + 0.6 * open);
          const d = lin(fd, L(0, 0, 1), Math.cos(fa), Math.sin(fa));
          const k1 = add3(hand, d, r * 0.3);
          tube([hand, k1, add3(k1, lin(fd, L(0, 0, 1), 1, -f * 0.6 * (1 - open)), r * 0.22)], [r * 0.1, r * 0.08, r * 0.05], MBr, 1);
        }
      }
      // the held light (Monday): cupped close at rest, hangs alone when the hands let go
      // the held light: when Tally falls it lets go, and the light rises free
      const HL = L(r * (1.15 + 0.1 * w), 0, z0 + r * (0.95 + 0.3 * w + sad + 3.2 * dk * dk));
      const hs = r * (0.17 + 0.05 * Math.sin(an.t * 2.4) + 0.1 * ph + 0.06 * w + 0.35 * dk);
      ell(HL, hs, hs, hs, 0, 0, mat(C.pale), { glow: P.held, bias: 4 });
      // later phases: plates of tally marks drift round it
      const np = ph === 0 ? 0 : 2 + ph * 2;
      const plates = [];
      for (let k = 0; k < np; k++) {
        const a = b.rot * (0.5 + 0.15 * ph) + (k * TAU) / np;
        const p = L(Math.cos(a - an.face) * r * 1.95, Math.sin(a - an.face) * r * 1.95, z0 + r * (1.3 + 0.4 * Math.sin(a * 2)));
        const tng = L(-Math.sin(a - an.face), Math.cos(a - an.face), 0);
        poly([lin(lin(p, tng, 1, -r * 0.22), L(0, 0, 1), 1, -r * 0.13), lin(lin(p, tng, 1, r * 0.22), L(0, 0, 1), 1, -r * 0.13), lin(lin(p, tng, 1, r * 0.22), L(0, 0, 1), 1, r * 0.13), lin(lin(p, tng, 1, -r * 0.22), L(0, 0, 1), 1, r * 0.13)], MBr, 0, 1.3);
        plates.push([SX(p), SY(p), DEP(p)]);
      }
      for (const [x, y, d] of plates) {
        custom(d + 1, (g) => {
          g.strokeStyle = 'rgba(255,240,210,0.8)';
          g.lineWidth = 1;
          g.beginPath();
          for (let i = 0; i < 4; i++) { g.moveTo(x - 6 + i * 3, y - 4); g.lineTo(x - 6 + i * 3, y + 4); }
          g.moveTo(x - 8, y + 3); g.lineTo(x + 5, y - 3);
          g.stroke();
        });
      }
      paint(ctx);
      ctx.restore();
      if (ph === 2) halo(ctx, P.held, b.x, b.y - z0 - r * 1.2, r * 2.4, 0.3);
      if (dk > 0) halo(ctx, C.pale, b.x + Math.cos(an.face) * r * 1.15, b.y + Math.sin(an.face) * r * 0.7 - z0 - r * (0.95 + 3.2 * dk * dk), r * (1 + 3 * dk), 0.4 + 0.6 * dk);
      drawSummonFx(ctx, b, P.glow);
      drawPhaseFx(ctx, b, P.glow);
      b.artH = z0 + r * (2.5 + 0.9 * w);
    },
  };
})();
