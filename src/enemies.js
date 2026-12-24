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
  // Aim of a shot that flies at `sp`: every other volley goes where the target is running to, so running in one direction is not enough.
  function shootAt(e, sp) {
    const t = G.target(e), D = G.run && G.run.diff, k = D && D.lead || 0;
    e.vol = (e.vol || 0) + 1;
    if (!k || e.vol % 2) return aimAt(e, t);
    const v = Math.hypot(t.vx || 0, t.vy || 0), c = k * Math.min(1, 280 / (v || 1)), s = Math.min(1.1, distTo(e, t) / (sp * (D.bspd || 1)));
    return Math.atan2(t.y + (t.vy || 0) * c * s - e.y, t.x + (t.vx || 0) * c * s - e.x);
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
  }  // Soft limit: while the screen already holds this many enemy shots, a monster that is about to
  // start an attack waits and begins its wind-up again, so a room never turns into a wall of bullets.
  const SOFT_SHOTS = 46;
  let crowdKey = -1, crowdN = 0;
  function crowded() {
    const k = G.run ? G.run.time : -2;
    if (k !== crowdKey) {
      crowdKey = k;
      crowdN = 0;
      const v = view();
      for (const u of G.ebul || []) if (!u.kin && u.x > v.x0 && u.x < v.x1 && u.y > v.y0 && u.y < v.y1) crowdN++;
    }
    return crowdN >= SOFT_SHOTS;
  }
  // A monster's volley also has to fit under a firmer ceiling: past it the volley is left out
  // (a Riptide still dashes, a Gyre's spiral just shows a longer gap). Bosses are not limited by this.
  const MAX_IN_VIEW = 78;
  function roomE(n) {
    if (!room(n)) return false;
    crowded();
    if (crowdN + n > MAX_IN_VIEW) return false;
    crowdN += n;
    return true;
  }
  // Should a monster hold off starting its attack? If so, sets its timer and says yes.
  function notYet(e, key, t) {
    if (!inRange(e) || bossHush(e)) {
      e[key] = t;
      return true;
    }
    if (!e.isBoss && crowded()) {
      e[key] = Math.max(t, 0.9); // long enough that the wind-up starts over in full
      return true;
    }
    return false;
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
  // A block between a slow monster and its target must not be a safe place to stand: after a second behind it, the
  // monster walks round (G.steer finds the way) at a real pace, until it can see its target again.
  function pace(e, dt, speed) {
    const t = G.target(e), blocked = !!(G.rooms && G.rooms.way && G.rooms.way(e, t.x, t.y));
    e.hid = blocked ? Math.min(2, (e.hid || 0) + dt) : Math.max(0, (e.hid || 0) - dt * 2);
    return e.hid > 1 ? Math.max(speed, 80) : speed;
  }
  // Roam between points near the target; close in quickly when far away.
  function wander(e, dt, speed, minPlayerDist) {
    const t = G.target(e);
    e.wt = (e.wt || 0) - dt;
    speed = pace(e, dt, speed);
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
    speed = pace(e, dt, speed);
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
        if (notYet(e, 'cd', 0.4)) {
          // waits
        }
        else {
          e.cd = rnd(1.7, 2.1) / rate;
          const n = e.elite ? 5 : 3;
          if (roomE(n)) G.fan(e.x, e.y, shootAt(e, 170), n, 0.22, 170, 7, C.pink);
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
          if (notYet(e, 'cd', 0.4)) {
            // waits
          }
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
          if (!roomE(arms)) continue;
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
      if (e.cd < 0.66 && !inRange(e)) e.cd = 0.66;   // too far away to bloom: keep coming, and swell up in full once close
      e.charge = clamp(1 - e.cd / 0.45, 0, 1);
      if (e.charge > 0) brake(e, dt, 8);
      else wander(e, dt, 45);
      an.antT = inRange(e) ? clamp(1 - e.cd / 0.65, 0, 1) : 0;
      if (e.cd <= 0) {
        if (notYet(e, 'cd', 0.5)) {
          // waits
        }
        else {
          e.cd = 2.6 / rate;
          const n = e.elite ? 14 : 10;
          if (roomE(n * 2)) {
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
          if (G.rooms && G.rooms.way && G.rooms.way(e, e.x, e.y)) e.st = 0.2; // a wall is in the way: come round it first
        else if (notYet(e, 'st', 0.4)) {
            // waits
          }
          else startWind(e, 0.75 / Math.min(rate, 1.3), 160, 340, 90);
        }
      } else if (e.state === 'wind') {
        brake(e, dt, 10);
        e.st -= dt;
        if (e.st <= 0) e.state = 'dash';
      } else if (e.state === 'dash') {
        if (dashStep(e, dt, 520, 0.7)) {
          const n = e.elite ? 12 : 8;
          if (roomE(n)) G.ring(e.x, e.y, n, Math.random() * TAU, 150, 7, C.magenta);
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
      if (notYet(e, 'cd', 0.4)) return;
      if (e.mode === 0) {
        e.state = 'stream';
        e.st = 1.4;
        e.fire = 0;
      } else {
        const n = e.elite ? 5 : 3;
        if (roomE(n)) G.fan(e.x, e.y, aimAt(e), n, 0.45, 95, 14, C.ember, { dmg: 18, acc: 18 });
        G.particles(e.x, e.y, 10, C.ember, 160, 0.4, 3);
        e.cd = 1.8 / rate;
        e.mode = 0;
        kick(e, 1.3);
      }
    } else {
      e.st -= dt;
      e.fire -= dt;
      while (e.fire <= 0) {
        e.fire += 0.15 / rate;
        const a = e.face + Math.sin((e.t || 0) * 7) * 0.12;
        if (!roomE(3)) continue;
        G.eShot(e.x, e.y, a, 220, 7, C.rose, { dmg: 15 });
        if (e.elite) {
          G.eShot(e.x, e.y, a + 0.2, 220, 7, C.rose, { dmg: 15 });
          G.eShot(e.x, e.y, a - 0.2, 220, 7, C.rose, { dmg: 15 });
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
        if (crowded()) e.cd = 0.6; // waits while the screen is full
        else {
          e.state = 'out';
          e.st = 0.35;
        }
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
    const n = e.elite ? 5 : 3;
    const sp = 0.62 * (k === 2 ? 1.2 : 1);
    if (!roomE(n * 2)) return;
    G.fan(e.x, e.y, a - sp, n, 0.17, 150, 8, C.hot, { av: 0.75, life: 3.2, dmg: 14 });
    G.fan(e.x, e.y, a + sp, n, 0.17, 150, 8, C.hot, { av: -0.75, life: 3.2, dmg: 14 });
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
      if (notYet(e, 'cd', 0.4)) return;
      e.cd = 1.35 / rate;
      const n = e.elite ? 7 : 5;
      if (roomE(n + 1)) {
        G.ring(e.x, e.y, n, Math.random() * TAU, 130, 8, C.ember, { delay: 1.4, life: 4, dmg: 13 });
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
      if (notYet(e, 'cd', 0.4)) {
        // waits
      }
      else {
        e.cd = 2.8 / rate;
        e.cd2 = 1.1 / rate;
        const n = e.elite ? 3 : 2;
        const a = aimAt(e);
        const spread = n === 2 ? 1.1 : 1.0;
        if (roomE(n)) {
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
        if (roomE(3)) G.fan(e.x, e.y, shootAt(e, 180), 3, 0.2, 180, 6, C.gold);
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
  // A boss's minion waits while its boss rings the bell, replays, or pulls scrap in or runs the press line, so those moves stand alone.
  const HUSH = new Set(['bell', 'replay', 'magnet', 'presses']);
  function bossHush(e) {
    if (!e.minion) return false;
    for (const b of G.enemies || []) if (b.isBoss && !b.dead && b.cur && HUSH.has(b.cur.label)) return true;
    return false;
  }
  const GYRE_BEAT = 0.95, GYRE_GAP = 0.55;
  function gyreThink(e, dt, rate) {
    wander(e, dt, 20);
    e.rot += dt * (e.on ? 2.4 : 0.6);
    if (!e.on) {
      e.cd -= dt;
      if (e.cd <= 0) {
        if (notYet(e, 'cd', 0.4)) return;
        e.on = true;
        e.st = GYRE_BEAT * 2 + GYRE_GAP; // two beats with a breath between them
        e.fire = 0;
      }
      return;
    }
    // a thin, slow double spiral (one arm each way) in two clear beats; the gap between them is a way through
    e.a += 2.1 * dt;
    e.st -= dt;
    const inGap = e.st > GYRE_BEAT && e.st < GYRE_BEAT + GYRE_GAP;
    e.fire -= dt;
    const arms = e.elite ? 2 : 1;
    while (e.fire <= 0) {
      e.fire += 0.19 / rate;
      if (inGap || !roomE(arms * 2)) continue;
      for (let k = 0; k < arms; k++) {
        G.eShot(e.x, e.y, e.a + (k * TAU) / arms, 105, 9, C.amber, { dmg: 17 });
        G.eShot(e.x, e.y, -e.a + (k * TAU) / arms + Math.PI / arms, 105, 9, C.pink, { dmg: 17 });
      }
    }
    if (e.st <= 0) {
      e.on = false;
      e.cd = 2.2 / rate;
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
        if (G.rooms && G.rooms.way && G.rooms.way(e, e.x, e.y)) e.st = 0.2; // a wall is in the way: come round it first
        else if (notYet(e, 'st', 0.4)) {
          // waits
        }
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
        const n = e.elite ? 5 : 3;
        if (roomE(n)) G.fan(e.x, e.y, shootAt(e, 195), n, 0.26, 195, 8, C.red, { dmg: 15 });
        G.particles(e.x, e.y, 8, C.red, 160, 0.35, 2);
        kick(e, 1);
        if (e.k >= 3) {
          const m = e.elite ? 14 : 10;
          if (roomE(m)) G.ring(e.x, e.y, m, Math.random() * TAU, 135, 8, C.rose, { dmg: 15 });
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

  // ==================================================================
  // PLACE 3 — THE COLD SHIFT  (3/4-view machines; place index 3)
  // A frozen repair hall where the machines were never told to stop. Broken
  // repair machines that move like animals: bone-white enamel, slate steel,
  // rust and black oil, worn hazard paint. Their shots stay warm.
  // ==================================================================
  const COLD = {
    bone: '#d2ccbd', enamel: '#bdb5a3', slate: '#4e585c', slateD: '#30383b', steel: '#7c878b', rust: '#86492a',
    oil: '#201e1e', paint: '#b8913a', frost: '#e4eef0', cable: '#3a3430', brass: '#9a7a44', lamp: '#e8eef0',
  };
  // A warm glow where a machine runs hot (wind-ups).
  function ventGlow(ctx, x, y, R, k, col) {
    if (k <= 0.02) return;
    halo(ctx, col, x, y, R * (1 + 0.6 * k), 0.35 + 0.55 * k);
  }

  // --- Rivetback: a low beetle of a riveting machine. It roams at mid range; to attack it plants
  // its six legs, flings its wing-plates open over a glowing rivet drum, and stitches a straight
  // seam of hot rivets across the floor (the seam is marked first). The rivets stay in the floor
  // for a moment, so a seam also closes that line for a second. ---
  const RIV_M = { shell: COLD.enamel, plate: COLD.bone, belly: COLD.slateD, leg: COLD.steel, joint: COLD.rust, nozzle: COLD.slate, drum: COLD.brass, paint: COLD.paint };
  function rivetThink(e, dt, rate) {
    if (e.state === 'walk') {
      keepRange(e, dt, 250, 55, 45 * e.sd);
      if (e.hitWall) e.sd = -e.sd;
      e.face = lerpAng(e.face, aimAt(e), Math.min(1, dt * 3));
      e.cd -= dt;
      if (e.cd <= 0 && !notYet(e, 'cd', 0.4)) {
        // plant and aim a seam that runs through the target and on past it (a block stops it)
        const a = aimAt(e);
        e.state = 'wind';
        e.wind = e.st = 0.95 / Math.min(rate, 1.3);
        e.face = a;
        e.sx = e.x;
        e.sy = e.y;
        const n = e.elite ? 2 : 1;
        e.seams = [];
        for (let i = 0; i < n; i++) {
          const sa = a + (n > 1 ? (i - 0.5) * 0.36 : 0);
          e.seams.push({ a: sa, L: Math.max(e.r + 40, rayLen(e.x, e.y, sa, 540, 12)), d: e.r + 6, next: e.r + 20 });
        }
      }
    } else if (e.state === 'wind') {
      brake(e, dt, 12);
      e.st -= dt;
      if (e.st <= 0) {
        e.state = 'stitch';
        kick(e, 0.8);
      }
    } else if (e.state === 'stitch') {
      brake(e, dt, 12);
      let busy = false;
      for (const s of e.seams) {
        if (s.d >= s.L) continue;
        busy = true;
        s.d = Math.min(s.L, s.d + 600 * dt);
        const c = Math.cos(s.a), sn = Math.sin(s.a);
        flash1(e.sx + c * s.d, e.sy + sn * s.d, 11, C.amber, dt); // the stitching head
        while (s.next <= s.d) {
          const x = e.sx + c * s.next, y = e.sy + sn * s.next;
          // the rivets left behind sit in the floor for a moment (never right on top of a robot)
          if (nearestPlayerDist(x, y) > 26 && roomE(1)) {
            const u = G.eShot(x, y, s.a, 0, 8, C.amber, { life: 1.25 + s.next / 1400, dmg: 22 });
            if (u) u.s = 0;
          }
          s.next += 30;
          kick(e, 0.3);
        }
      }
      if (!busy) {
        e.state = 'rest';
        e.st = 0.75;
      }
    } else {
      brake(e, dt, 8);
      e.st -= dt;
      if (e.st <= 0) {
        e.state = 'walk';
        e.cd = rnd(1.9, 2.5) / rate;
      }
    }
  }
  G.ENEMIES.rivetback = {
    name: 'Rivetback', hp: 80, r: 15, speed: 55, color: C.amber, bc: C.amber, echo: 5,
    init(e) {
      e.state = 'walk';
      e.cd = rnd(1.2, 2.2);
      e.sd = e.seed % 2 < 1 ? 1 : -1;
      e.face = 0;
      e.seams = [];
      A(e);
    },
    update(e, dt, rate) {
      const an = A(e);
      rivetThink(e, dt, rate);
      an.antT = e.state === 'wind' ? 1 : 0;
      an.auxT = e.state === 'stitch' ? 1 : 0;
      an.drum = (an.drum || 0) + dt * (0.6 + 9 * an.ant + 14 * an.aux);
      const locked = e.state !== 'walk';
      animate(e, dt, { face: locked ? e.face : undefined, turn: locked ? 12 : 4, stride: e.r * 1.4, antRate: 10, auxRate: 12, sref: 400 });
    },
    bodyZ(e) {
      const an = A(e);
      return e.r * (0.62 - 0.3 * an.ant + 0.03 * Math.sin(an.gait * TAU * 2));
    },
    draw(ctx, e) {
      const an = A(e), r = e.r, bz = G.ENEMIES.rivetback.bodyZ(e);
      if (e.state === 'wind') {
        const k = clamp(1 - e.st / e.wind, 0, 1);
        for (const s of e.seams) drawLane(ctx, e.sx, e.sy, e.sx + Math.cos(s.a) * s.L, e.sy + Math.sin(s.a) * s.L, k, C.amber, 26, an.t);
      }
      grown(ctx, e, 1.25, () => G.ENEMIES.rivetback.drawBody(ctx, e, bz));
      if (e.state === 'wind' && e.st < 0.12) flare(ctx, e.x + Math.cos(an.face) * r * 1.6, e.y + Math.sin(an.face) * r - bz * 1.25, r * 1.1, 1 - e.st / 0.12, C.amber);
      e.artH = r * (1.6 + 1.4 * an.ant) * 1.25;
    },
    drawBody(ctx, e, bz) {
      const an = A(e), r = e.r, pl = an.ant, st = an.aux;
      const MS = mat(RIV_M.shell), MP = mat(RIV_M.plate), MBl = mat(RIV_M.belly), ML = mat(RIV_M.leg), MJ = mat(RIV_M.joint), MN = mat(RIV_M.nozzle), MD = mat(RIV_M.drum), MPt = mat(RIV_M.paint);
      shadow(ctx, e, r * 1.45, 0);
      chargeRing(ctx, e, r * 1.2, pl, C.amber, an.t);
      const jt = tremble(e, pl, 1.1);
      ctx.save();
      ctx.translate(jt.x, jt.y);
      rig(ctx, e, an.face);
      // six legs: a quick insect trot; planted wide and flat for the stitch
      const md = an.mv - an.face, mv = clamp(an.spd / 50, 0, 1) * (1 - pl);
      const LEGS = [[0.45, 0.95, 0], [0.0, 0.1, 1], [-0.45, -0.8, 0]];
      for (const s of [-1, 1]) {
        for (const [hx, fx0, ph0] of LEGS) {
          const ph = an.gait * TAU + (ph0 ^ (s > 0 ? 1 : 0)) * Math.PI;
          const sw = Math.sin(ph) * r * 0.3 * mv;
          const spread = 1 + 0.35 * pl;
          const fx = fx0 * r * spread + Math.cos(md) * sw, fy = s * r * (1.15 + 0.15 * pl) * spread + Math.sin(md) * sw;
          const hip = L(hx * r, s * r * 0.55, bz * 0.9);
          const foot = L(fx, fy, Math.max(0, Math.cos(ph)) * r * 0.3 * mv);
          const knee = ik(hip, foot, r * 0.62, r * 0.7);
          tube([hip, knee, foot], [r * 0.17, r * 0.13, r * 0.07], ML);
          ell(knee, r * 0.11, r * 0.11, r * 0.11, 0, 0, MJ, { bias: 1 });
          if (pl > 0.3) ell(foot, r * 0.09, r * 0.12, r * 0.05, an.face, 0, MJ); // planted feet clamp down
        }
      }
      // belly and the long low shell
      ell(L(0, 0, bz - r * 0.12), r * 1.0, r * 0.66, r * 0.22, an.face, 0, MBl, { bias: -1 });
      ell(L(-0.05 * r, 0, bz), r * 1.05, r * 0.78, r * 0.36, an.face, 0, MS);
      // a band of worn hazard paint across the front edge
      poly([L(0.55 * r, -0.62 * r, bz + r * 0.12), L(0.82 * r, -0.36 * r, bz + r * 0.14), L(0.82 * r, 0.36 * r, bz + r * 0.14), L(0.55 * r, 0.62 * r, bz + r * 0.12), L(0.4 * r, 0.5 * r, bz + r * 0.3), L(0.4 * r, -0.5 * r, bz + r * 0.3)], MPt, 0.5, 1.2);
      // the rivet drum on its back: it spins up and glows as it loads
      const hot = clamp(pl * 1.2 + st, 0, 1);
      const D0 = L(-0.25 * r, 0, bz + r * 0.32);
      ell(D0, r * 0.38, r * 0.46, r * 0.26, an.face, 0, hot > 0.3 ? mat(C.amber) : MD, hot > 0.3 ? { glow: C.amber, bias: 0.5 } : { bias: 0.5 });
      for (let k = 0; k < 6; k++) {
        const a = an.drum + (k * TAU) / 6;
        ell(add3(D0, L(Math.cos(a) * 0.3, Math.sin(a) * 0.36, 0.2), r), r * 0.07, r * 0.07, r * 0.05, 0, 0, hot > 0.3 ? mat(C.pale) : MP, { bias: 1.2 });
      }
      // the wing-plates: shut over the drum, flung up and open to plant
      const open = clamp(pl * 1.15 + st * 0.6, 0, 1);
      for (const s of [-1, 1]) {
        const hinge = L(0.3 * r, s * 0.08 * r, bz + r * 0.36);
        const tail = L(-0.95 * r, s * 0.08 * r, bz + r * 0.3);
        const ou = s * (0.72 + 0.45 * open) * r, oz = r * (0.04 + 0.75 * open);
        const mid = L(-0.25 * r, ou * 1.05, bz + r * 0.34 + oz);
        const tip = L(-0.85 * r, ou * 0.8, bz + r * 0.28 + oz * 0.85);
        poly([hinge, mid, tip, tail], MP, 1.5, 1.5);
        for (let k = 1; k < 4; k++) ell(lin(mid, tip, 1 - k / 4, k / 4), r * 0.05, r * 0.05, r * 0.04, 0, 0, MS, { bias: 2 }); // rivet heads
      }
      // the riveting nozzle at the front: lifts and points down the seam
      const nz = bz + r * (0.1 + 0.18 * pl);
      const N0 = L(0.75 * r, 0, nz), N1 = L((1.25 + 0.2 * pl - 0.25 * an.rec) * r, 0, nz + r * 0.1 * pl);
      tube([N0, N1], [r * 0.3, r * 0.2], MN, 1);
      ell(N1, r * 0.13, r * 0.13, r * 0.13, 0, 0, hot > 0.2 ? mat(C.amber) : MJ, hot > 0.2 ? { glow: C.amber, bias: 2 } : { bias: 2 });
      // two sensor lamps on stalks (no face)
      for (const s of [-1, 1]) {
        const b0 = L(0.62 * r, s * 0.3 * r, bz + r * 0.25), b1 = L((0.95 + 0.1 * pl) * r, s * 0.5 * r, bz + r * (0.55 + 0.3 * pl));
        tube([b0, b1], [r * 0.06, r * 0.04], MN);
        eye(b1, r * (0.09 + 0.03 * pl), L(0.6, s * 0.5, 0.6), pl > 0.2 ? C.amber : COLD.lamp, 1);
      }
      paint(ctx);
      ctx.restore();
      ventGlow(ctx, e.x - Math.cos(an.face) * r * 0.3, e.y - Math.sin(an.face) * r * 0.18 - bz - r * 0.4, r * 0.9, hot, C.amber);
    },
  };

  // --- Stamper: a hopping press, like a heavy steel frog. It travels in hops. To attack it
  // squashes down on its springs (the gauge on its brow climbs), a landing spot is marked, and it
  // leaps there and slams: the spot hurts, then two rings go out one after the other with the
  // same wide gaps. Stand in a gap and both pass; dash blindly through the first and the
  // second is right behind it. While in the air it can't be hit. ---
  const STAMP_M = { head: COLD.slate, face: COLD.oil, body: COLD.enamel, leg: COLD.steel, piston: '#a9b2b4', joint: COLD.rust, paint: COLD.paint, dial: COLD.bone };
  const STAMP_R = 50; // radius of the marked landing spot
  function stampRing(e) {
    const groups = e.elite ? 5 : 4, per = 3, step = 0.19;
    if (!roomE(groups * per)) return;
    for (let g = 0; g < groups; g++) {
      for (let i = 0; i < per; i++) G.eShot(e.x, e.y, e.g0 + (g * TAU) / groups + (i - (per - 1) / 2) * step, 175, 8, C.orange, { dmg: 21 });
    }
  }
  function stampThink(e, dt, rate) {
    if (e.state === 'hop') {
      // hops: in the air for most of each beat, still on the ground between them
      e.hopT = (e.hopT || 0) + dt;
      const P = 0.62, k = (e.hopT % P) / P;
      const air = k < 0.7;
      if (air) {
        keepRange(e, dt, 230, 95, 70 * e.sd);
        if (e.hitWall) e.sd = -e.sd;
      } else brake(e, dt, 14);
      e.hz = air ? Math.sin((k / 0.7) * Math.PI) : 0;
      if (Math.hypot(e.vx, e.vy) > 20) e.face = lerpAng(e.face, Math.atan2(e.vy, e.vx), Math.min(1, dt * 6));
      e.cd -= dt;
      if (e.cd <= 0 && !air && !notYet(e, 'cd', 0.3)) {
        // squash down and pick the spot: where the target stands, never past a long leap
        const t = G.target(e), a = aimAt(e, t), d = Math.min(distTo(e, t), 380);
        let p = inside(e.x + Math.cos(a) * d, e.y + Math.sin(a) * d, STAMP_R * 0.6);
        if (G.inObstacle(p.x, p.y, 20)) p = pointNear(p.x, p.y, 90, 90, 24, 0);
        e.tx = p.x;
        e.ty = p.y;
        e.face = a;
        e.state = 'wind';
        e.wind = e.st = 0.9 / Math.min(rate, 1.3);
        e.hz = 0;
      }
    } else if (e.state === 'wind') {
      brake(e, dt, 14);
      e.st -= dt;
      if (e.st <= 0) {
        e.state = 'air';
        e.st = e.air = 0.6;
        e.ox = e.x;
        e.oy = e.y;
        e.r0 = e.r;
        e.r = 3; // up in the air: out of reach
        kick(e, 1.2);
      }
    } else if (e.state === 'air') {
      e.st -= dt;
      const k = clamp(1 - e.st / e.air, 0, 1);
      // fly the arc (the position is set directly, so a belt underneath can't carry it)
      e.vx = 0;
      e.vy = 0;
      e.x = lerp(e.ox, e.tx, k);
      e.y = lerp(e.oy, e.ty, k);
      e.hz = Math.sin(k * Math.PI) * 1.6;
      if (e.st <= 0) {
        e.x = e.tx;
        e.y = e.ty;
        e.r = e.r0 || 17;
        e.hz = 0;
        // the slam: the marked spot hurts for an instant, then the first ring
        flash1(e.x, e.y, 22, C.orange, 1 / 60);
        for (let i = 0; i < 7; i++) flash1(e.x + Math.cos((i * TAU) / 7) * 30, e.y + Math.sin((i * TAU) / 7) * 30, 18, C.orange, 1 / 60);
        e.g0 = Math.random() * TAU;
        stampRing(e);
        e.ring2 = 0.34;
        G.particles(e.x, e.y, 18, COLD.frost, 200, 0.5, 3);
        G.shake(4);
        kick(e, 1.4);
        e.state = 'rest';
        e.st = 0.95;
      }
    } else {
      brake(e, dt, 10);
      e.hz = 0;
      if (e.ring2 > 0) {
        e.ring2 -= dt;
        if (e.ring2 <= 0) {
          stampRing(e); // the second ring, through the same gaps
          kick(e, 0.9);
        }
      }
      e.st -= dt;
      if (e.st <= 0) {
        e.state = 'hop';
        e.hopT = 0;
        e.cd = rnd(1.7, 2.4) / rate;
      }
    }
  }
  G.ENEMIES.stamper = {
    name: 'Stamper', hp: 95, r: 17, speed: 95, color: C.orange, bc: C.orange, echo: 5,
    init(e) {
      e.state = 'hop';
      e.cd = rnd(1.4, 2.4);
      e.sd = e.seed % 2 < 1 ? 1 : -1;
      e.face = 0;
      e.hz = 0;
      e.hopT = Math.random();
      A(e);
    },
    update(e, dt, rate) {
      const an = A(e);
      stampThink(e, dt, rate);
      an.antT = e.state === 'wind' ? 1 : 0;
      an.auxT = e.state === 'air' ? 1 : 0;
      an.hz = lerp(an.hz || 0, e.hz || 0, Math.min(1, dt * 30));
      an.land = Math.max(0, (an.land || 0) - dt * 4);
      if ((e.hz || 0) < 0.05 && (an.hz0 || 0) > 0.2) an.land = 1; // touched down: the springs give
      an.hz0 = e.hz || 0;
      animate(e, dt, { face: e.face, turn: e.state === 'hop' ? 8 : 14, stride: e.r * 2, antRate: 10, auxRate: 14, sref: 500 });
    },
    lift(e) {
      const an = A(e);
      return (an.hz || 0) * (e.r0 && e.state === 'air' ? e.r0 : e.r) * (e.state === 'air' ? 2.6 : 1.1);
    },
    draw(ctx, e) {
      const an = A(e), r = e.r0 && e.state === 'air' ? e.r0 : e.r;
      if (e.state === 'wind' || e.state === 'air') {
        // the marked landing spot: an outline at once, filling in until it lands
        const k = e.state === 'wind' ? 0.6 * clamp(1 - e.st / e.wind, 0, 1) : 0.6 + 0.4 * clamp(1 - e.st / e.air, 0, 1);
        const pulse = 0.75 + 0.25 * Math.sin(an.t * 18);
        ctx.save();
        ctx.fillStyle = G.hexA(C.orange, (0.08 + 0.22 * k) * pulse);
        ctx.strokeStyle = G.hexA(C.orange, 0.5 + 0.45 * k);
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(e.tx, e.ty, STAMP_R, 0, TAU);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(e.tx, e.ty, STAMP_R * k, 0, TAU);
        ctx.fill();
        ctx.lineWidth = 2.5;
        for (let i = 0; i < 4; i++) {
          // four corner ticks, like a press mark
          const a = (i * TAU) / 4 + Math.PI / 4, R0 = STAMP_R + 6, R1 = STAMP_R + 16;
          ctx.beginPath();
          ctx.moveTo(e.tx + Math.cos(a) * R0, e.ty + Math.sin(a) * R0);
          ctx.lineTo(e.tx + Math.cos(a) * R1, e.ty + Math.sin(a) * R1);
          ctx.stroke();
        }
        ctx.restore();
      }
      const R = { x: e.x, y: e.y, r, an, flash: e.flash, seed: e.seed };
      grown(ctx, e, 1.25, () => G.ENEMIES.stamper.drawBody(ctx, R, e));
      e.artH = (r * (2.2 + 0.4 * an.ant) + G.ENEMIES.stamper.lift(e)) * 1.25;
    },
    drawBody(ctx, R, e) {
      const an = A(e), r = R.r, sq = an.ant, air = an.aux, land = an.land || 0;
      const lift = G.ENEMIES.stamper.lift(e);
      const MH = mat(STAMP_M.head), MF = mat(STAMP_M.face), MB = mat(STAMP_M.body), ML = mat(STAMP_M.leg), MPs = mat(STAMP_M.piston), MJ = mat(STAMP_M.joint), MPt = mat(STAMP_M.paint), MDl = mat(STAMP_M.dial);
      shadow(ctx, R, r * 1.4, lift);
      chargeRing(ctx, R, r * 1.25, sq, C.orange, an.t);
      const jt = tremble(e, sq, 1.4);
      ctx.save();
      ctx.translate(jt.x, jt.y);
      rig(ctx, R, an.face);
      // body height: squashed flat to wind up, the springs give on landing, lifted in a hop
      const bz = r * (0.78 - 0.45 * sq - 0.25 * land) + lift;
      for (const s of [-1, 1]) {
        // two big hind legs folded like a frog's
        // in the air the hind legs kick out long behind it; on the ground they fold, knees high
        const hip = L(-0.5 * r, s * 0.62 * r, bz + r * 0.15);
        const foot = L((-0.2 - 1.1 * air) * r, s * (1.05 + 0.25 * sq - 0.3 * air) * r, Math.max(0, bz - r * (0.95 - 0.5 * air)));
        const knee = ik(hip, foot, r * 0.8, r * 0.8);
        knee.x -= Math.cos(an.face) * r * 0.35 * (1 - air);
        knee.y -= Math.sin(an.face) * r * 0.35 * (1 - air);
        tube([hip, knee, foot], [r * 0.34, r * 0.22, r * 0.12], ML);
        ell(knee, r * 0.15, r * 0.15, r * 0.15, 0, 0, MJ, { bias: 1 });
        ell(foot, r * 0.26, r * 0.16, r * 0.07, an.face, 0, MF);
        // and two short front props
        const fh = L(0.45 * r, s * 0.5 * r, bz + r * 0.05);
        const ff = L((0.75 + 0.35 * air) * r, s * (0.75 + 0.15 * sq) * r, Math.max(0, bz - r * (0.85 - 0.3 * air)));
        tube([fh, ik(fh, ff, r * 0.5, r * 0.55), ff], [r * 0.16, r * 0.12, r * 0.08], ML);
      }
      // the press head underneath: a heavy steel block with a hazard-striped front
      const hz = Math.max(r * 0.18, bz - r * 0.35);
      const ax = L(1, 0, 0), ay = L(0, 1, 0), az = L(0, 0, 1);
      box(L(0, 0, hz), ax, ay, az, r * 0.72, r * 0.72, r * 0.22, MH, 0, 1.6);
      poly([L(0.74 * r, -0.7 * r, hz - r * 0.2), L(0.74 * r, 0.7 * r, hz - r * 0.2), L(0.74 * r, 0.7 * r, hz - r * 0.02), L(0.74 * r, -0.7 * r, hz - r * 0.02)], MPt, 0.8, 1);
      // the housing on top, and its piston column that rises as the springs load
      box(L(-0.05 * r, 0, bz + r * 0.28), ax, ay, az, r * 0.6, r * 0.55, r * 0.3, MB, 0.5, 1.6);
      const ph = r * (0.25 + 0.75 * sq - 0.2 * land);
      const C0 = L(-0.1 * r, 0, bz + r * 0.55), C1 = L(-0.1 * r, 0, bz + r * 0.6 + ph);
      tube([C0, C1], [r * 0.32, r * 0.3], MPs, 0.5);
      ell(C1, r * 0.22, r * 0.22, r * 0.12, 0, 0, sq > 0.3 ? mat(C.orange) : MH, sq > 0.3 ? { glow: C.orange, bias: 1 } : { bias: 1 });
      // a pressure gauge on its brow: the needle climbs into the red as it winds up
      const G0 = L(0.45 * r, 0, bz + r * 0.62);
      ell(G0, r * 0.2, r * 0.26, r * 0.26, an.face, 0.5, MDl, { bias: 1 });
      const gx = SX(G0), gy = SY(G0), ga = -2.4 + 2.6 * clamp(sq * 1.1 + air * 0.5, 0, 1) + Math.sin(an.t * 30) * 0.05 * sq;
      custom(DEP(G0) + r * 2, (g) => {
        g.strokeStyle = G.hexA(C.orange, 0.9);
        g.lineWidth = 2;
        g.beginPath();
        g.arc(gx, gy, r * 0.2, -0.5, 0.2);
        g.stroke();
        g.strokeStyle = '#2a1a14';
        g.lineWidth = 1.6;
        g.beginPath();
        g.moveTo(gx, gy);
        g.lineTo(gx + Math.cos(ga) * r * 0.2, gy + Math.sin(ga) * r * 0.2);
        g.stroke();
      });
      // a work lamp on its front corner (not a face)
      eye(L(0.62 * r, 0.32 * r, bz + r * 0.5), r * (0.1 + 0.04 * sq), L(0.8, 0.3, 0.5), sq > 0.2 ? C.orange : COLD.lamp, 1);
      paint(ctx);
      ctx.restore();
      ventGlow(ctx, R.x, R.y - bz + r * 0.1, r * 1.0, sq, C.orange);
    },
  };

  // --- Spooler: a runaway cable reel that rolls fast in curves, with a balancing boom behind it
  // like a tail. To attack it clamps the loose end of its wire to the floor, rolls a wide half
  // circle round its target paying out wire, then digs in and winds the wire tight (the line is
  // marked): it snaps tight, and the wire breaks into a row of beads that drift apart. ---
  const SPOOL_M = { flange: COLD.bone, drum: COLD.slate, cable: COLD.cable, hub: COLD.rust, boom: COLD.steel, paint: COLD.paint };
  const SPOOL_TAIL = { n: 4, seg: 0.34, stiff: 7, wig: 0.25, wigP: 0.08, freq: 3, curlP: -0.12, floor: 4 };
  // Rolling: the heading turns toward the goal (round blocks) at a limited rate.
  function spoolRoll(e, dt, tx, ty, speed) {
    const w = G.rooms && G.rooms.way && G.rooms.way(e, tx, ty);
    if (w) { tx = w.x; ty = w.y; }
    const want = Math.atan2(ty - e.y, tx - e.x);
    if (e.hd == null) e.hd = want;
    const d = ((((want - e.hd + Math.PI) % TAU) + TAU) % TAU) - Math.PI;
    const turn = clamp(d, -3.2 * dt, 3.2 * dt);
    e.hd += turn;
    e.turn = lerp(e.turn || 0, turn / Math.max(dt, 1e-3), Math.min(1, dt * 6));
    if (e.hitWall) e.hd += Math.PI * 0.6 * (e.sd || 1);
    const sp = speed * clamp(Math.hypot(tx - e.x, ty - e.y) / 60, 0.35, 1);
    const k = Math.min(1, dt * 5);
    e.vx = lerp(e.vx, Math.cos(e.hd) * sp, k);
    e.vy = lerp(e.vy, Math.sin(e.hd) * sp, k);
  }
  function spoolThink(e, dt, rate) {
    const t = G.target(e);
    if (e.state === 'roll') {
      // circle the target at a distance, turning smoothly (it rolls; it can't stop on a coin)
      e.orb = (e.orb || 0) + dt * 0.5 * e.sd;
      const g = inside(t.x + Math.cos(e.orb) * 250, t.y + Math.sin(e.orb) * 210, e.r + 30);
      spoolRoll(e, dt, g.x, g.y, pace(e, dt, 150));
      if (e.hitWall) e.sd = -e.sd;
      e.cd -= dt;
      if (e.cd <= 0 && !notYet(e, 'cd', 0.4)) {
        // clamp the wire end here and roll half way round the target, paying out wire
        e.state = 'lay';
        e.ax = e.x;
        e.ay = e.y;
        e.cx = t.x;
        e.cy = t.y;
        e.a0 = Math.atan2(e.y - t.y, e.x - t.x);
        e.R0 = clamp(distTo(e, t), 150, 300);
        e.dir = Math.random() < 0.5 ? 1 : -1;
        e.u = 0;
        e.st = 3.2;
        kick(e, 0.8);
      }
    } else if (e.state === 'lay') {
      e.st -= dt;
      e.u = Math.min(1, e.u + (240 * dt) / (Math.PI * e.R0));
      const a = e.a0 + e.dir * Math.PI * e.u * 0.92, R = e.R0 * (1 + 0.1 * Math.sin(e.u * Math.PI));
      const p = inside(e.cx + Math.cos(a) * R, e.cy + Math.sin(a) * R, e.r + 8);
      spoolRoll(e, dt, p.x, p.y, 260);
      if ((e.u >= 1 && Math.hypot(p.x - e.x, p.y - e.y) < 30) || e.st <= 0 || (e.hitWall && e.u > 0.3)) {
        // dig in; the wire runs from the clamp to here (a block cuts it short)
        e.state = 'wind';
        e.wind = e.st = 0.85 / Math.min(rate, 1.3);
        e.wa = Math.atan2(e.y - e.ay, e.x - e.ax);
        const full = Math.hypot(e.x - e.ax, e.y - e.ay);
        e.wl = Math.min(full, rayLen(e.ax, e.ay, e.wa, full, 10) + 10);
      }
    } else if (e.state === 'wind') {
      brake(e, dt, 14);
      e.st -= dt;
      if (e.st <= 0) {
        e.state = 'snap';
        e.st = 0.18;
        G.shake(3);
        kick(e, 1.3);
      }
    } else if (e.state === 'snap') {
      brake(e, dt, 14);
      rayShots(e.ax, e.ay, e.wa, 0, e.wl, 16, 7, C.gold, dt); // the taut wire hurts along its length for an instant
      e.st -= dt;
      if (e.st <= 0) {
        // then it breaks into beads that drift apart to both sides
        const n = clamp(Math.round(e.wl / 75), 2, e.elite ? 9 : 7);
        if (roomE(n)) {
          for (let i = 0; i < n; i++) {
            const d = ((i + 0.5) / n) * e.wl, s = i % 2 ? 1 : -1;
            G.eShot(e.ax + Math.cos(e.wa) * d, e.ay + Math.sin(e.wa) * d, e.wa + (s * Math.PI) / 2, e.elite ? 135 : 118, 8, C.gold, { dmg: 21, life: 4 });
          }
        }
        e.state = 'rest';
        e.st = 0.7;
      }
    } else {
      brake(e, dt, 6);
      e.st -= dt;
      if (e.st <= 0) {
        e.state = 'roll';
        e.cd = rnd(1.8, 2.5) / rate;
      }
    }
  }
  G.ENEMIES.spooler = {
    name: 'Spooler', hp: 70, r: 15, speed: 150, color: C.gold, bc: C.gold, echo: 5,
    init(e) {
      e.state = 'roll';
      e.cd = rnd(1.4, 2.4);
      e.sd = e.seed % 2 < 1 ? 1 : -1;
      e.orb = Math.random() * TAU;
      e.face = 0;
      A(e);
    },
    update(e, dt, rate) {
      const an = A(e);
      spoolThink(e, dt, rate);
      an.antT = e.state === 'wind' ? 1 : 0;
      an.auxT = e.state === 'lay' ? 1 : 0;
      const sp = Math.hypot(e.vx, e.vy);
      // the wheel turns with the ground it covers; it winds backwards hard while tightening
      an.roll = (an.roll || 0) + (sp * dt) / (e.r * 1.05) - (e.state === 'wind' ? 14 * dt : 0);
      an.lean = lerp(an.lean || 0, clamp((e.turn || 0) * 0.12, -0.5, 0.5), Math.min(1, dt * 6));
      animate(e, dt, { face: e.hd != null ? e.hd : undefined, turn: 10, stride: e.r * 2, antRate: 10, auxRate: 8, sref: 400 });
      // the balancing boom trails behind like a tail
      const p = wpt(e, -0.7 * e.r, 0, e.r * 1.1);
      chain(e, 0, SPOOL_TAIL, p.x, p.y, p.z, an.face + Math.PI - an.lean * 1.5, 0.35 + 0.5 * an.ant, dt, 0, 0.5 + clamp(sp / 150, 0, 1));
    },
    draw(ctx, e) {
      const an = A(e), r = e.r;
      if (e.state === 'lay' || e.state === 'wind' || e.state === 'snap') {
        // the wire: slack while it is laid out, marked and drawn tight during the wind-up
        const k = e.state === 'wind' ? clamp(1 - e.st / e.wind, 0, 1) : e.state === 'snap' ? 1 : 0;
        const laying = e.state === 'lay';
        const ex = laying ? e.x : e.ax + Math.cos(e.wa) * e.wl, ey = laying ? e.y : e.ay + Math.sin(e.wa) * e.wl;
        ctx.save();
        ctx.lineCap = 'round';
        if (!laying) {
          // exactly where the wire will cut
          const pulse = 0.75 + 0.25 * Math.sin(an.t * 18);
          ctx.strokeStyle = G.hexA(C.gold, (0.1 + 0.18 * k) * pulse);
          ctx.lineWidth = 30;
          ctx.beginPath();
          ctx.moveTo(e.ax, e.ay);
          ctx.lineTo(ex, ey);
          ctx.stroke();
          ctx.setLineDash([14, 10]);
          ctx.lineDashOffset = -an.t * 60;
          ctx.strokeStyle = G.hexA(C.gold, 0.45 + 0.5 * k);
          ctx.lineWidth = 2 + 3 * k;
          ctx.stroke();
          ctx.setLineDash([]);
        }
        // the cable itself, sagging until it is wound tight
        const sag = (1 - k) * Math.min(60, Math.hypot(ex - e.ax, ey - e.ay) * 0.12) + Math.sin(an.t * 40) * 2 * k;
        const zy = laying ? e.y - r * 1.3 : ey;
        ctx.strokeStyle = '#1a1614';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(e.ax, e.ay - 8);
        ctx.quadraticCurveTo((e.ax + ex) / 2, (e.ay + zy) / 2 + sag, ex, zy);
        ctx.stroke();
        ctx.strokeStyle = k > 0.05 ? G.hexA(C.gold, 0.5 + 0.5 * k) : '#7a6a56';
        ctx.lineWidth = 1.6;
        ctx.stroke();
        // the clamp peg in the floor
        ctx.fillStyle = '#1c2224';
        ctx.beginPath();
        ctx.ellipse(e.ax, e.ay, 9, 5, 0, 0, TAU);
        ctx.fill();
        ctx.fillStyle = COLD.paint;
        ctx.fillRect(e.ax - 3, e.ay - 14, 6, 10);
        ctx.strokeStyle = '#141010';
        ctx.lineWidth = 1.2;
        ctx.strokeRect(e.ax - 3, e.ay - 14, 6, 10);
        ctx.restore();
      }
      grown(ctx, e, 1.25, () => G.ENEMIES.spooler.drawBody(ctx, e));
      if (e.state === 'wind' && e.st < 0.12) flare(ctx, e.x, e.y - r * 1.4, r * 1.2, 1 - e.st / 0.12, C.gold);
      e.artH = r * 2.6 * 1.25;
    },
    drawBody(ctx, e) {
      const an = A(e), r = e.r, dig = an.ant;
      const MFl = mat(SPOOL_M.flange), MDr = mat(SPOOL_M.drum), MC = mat(SPOOL_M.cable), MHb = mat(SPOOL_M.hub), MBm = mat(SPOOL_M.boom), MPt = mat(SPOOL_M.paint);
      shadow(ctx, e, r * 1.2, 0);
      chargeRing(ctx, e, r * 1.2, dig, C.gold, an.t);
      const jt = tremble(e, dig, 1.2);
      ctx.save();
      ctx.translate(jt.x, jt.y);
      rig(ctx, e, an.face);
      const W = r * 1.05; // wheel radius
      const pitch = -0.25 * dig; // digs in: rocks back on its heels
      const hub = L(-0.1 * r * dig, an.lean * r * 0.5, W + Math.abs(Math.sin(an.roll * 2)) * r * 0.03);
      // tail boom with a little counterweight
      const c = an.ch[0];
      if (c) {
        const pts = c.map(off);
        tube(pts, taper(pts.length, r * 0.14, r * 0.08), MBm);
        ell(pts[pts.length - 1], r * 0.22, r * 0.22, r * 0.2, 0, 0, MPt, { bias: 1 });
      }
      // two flanges with turning spokes, and the wound drum between them
      for (const s of [-1, 1]) {
        const fc = add3(hub, L(0, 1, 0), s * r * 0.5);
        ell(fc, W, r * 0.1, W, an.face, pitch, MFl, { bias: s * 0.5 });
        const sp = [];
        for (let k = 0; k < 5; k++) {
          const a = an.roll + (k * TAU) / 5;
          const p = add3(fc, L(Math.cos(a), s * 0.12, Math.sin(a)), W * 0.8);
          sp.push([SX(p), SY(p)]);
        }
        const fx = SX(fc), fy = SY(fc);
        custom(DEP(fc) + 0.6 + s * 0.5, (g) => {
          g.strokeStyle = 'rgba(40,34,30,0.75)';
          g.lineWidth = 2;
          g.beginPath();
          for (const [x, y] of sp) { g.moveTo(fx, fy); g.lineTo(x, y); }
          g.stroke();
        });
      }
      ell(hub, W * 0.72, r * 0.42, W * 0.72, an.face, pitch, MC);
      for (let k = 0; k < 3; k++) {
        // wound cable bands, turning with the drum
        const a = an.roll + k * 2.1;
        ell(add3(hub, L(Math.cos(a), 0, Math.sin(a)), W * 0.55), r * 0.14, r * 0.4, r * 0.14, an.face, a, MDr, { bias: 0.3 });
      }
      for (const s of [-1, 1]) ell(add3(hub, L(0, 1, 0), s * r * 0.62), r * 0.22, r * 0.1, r * 0.22, an.face, 0, dig > 0.3 ? mat(C.gold) : MHb, dig > 0.3 ? { glow: C.gold, bias: 1 } : { bias: 1 });
      // the wire guide at the front: a beak-like arm with an eyelet, raised to wind in
      const G0 = add3(hub, L(0.4, 0, 0.6), r * 0.7), G1 = add3(G0, L(0.9, 0, -0.2 + 0.7 * dig), r * 0.75);
      tube([G0, G1], [r * 0.12, r * 0.08], MBm, 1);
      ell(G1, r * 0.1, r * 0.1, r * 0.1, 0, 0, dig > 0.2 ? mat(C.gold) : MHb, dig > 0.2 ? { glow: C.gold, bias: 2 } : { bias: 2 });
      eye(add3(G0, L(0.4, 0, 0.5), r * 0.25), r * (0.08 + 0.03 * dig), L(0.7, 0, 0.6), dig > 0.2 ? C.gold : COLD.lamp, 1);
      paint(ctx);
      ctx.restore();
      if (dig > 0.05) {
        // sparks where it digs in
        const k = (an.t * 9) % 1;
        halo(ctx, C.gold, e.x - Math.cos(an.face) * r * 0.6, e.y - Math.sin(an.face) * r * 0.35, r * (0.5 + 0.5 * k), dig * (1 - k));
      }
    },
  };

  // ------------------------------------------------------------------
  // Spawn pools: [[type, weight], ...] per floor
  // ------------------------------------------------------------------
  // At most this many of a kind in one wave (core's makeWaves reads it): one Gyre already fills a screen.
  G.WAVE_MAX = { gyre: 1, spooler: 2, stamper: 3 };
  G.POOLS[0] = [['sporeling', 4], ['thornspire', 3], ['bloomer', 3], ['lunger', 3]];
  G.POOLS[1] = [['shardcaster', 3], ['cinderwisp', 3], ['prism', 2], ['lunger', 2], ['bloomer', 1], ['sporeling', 1]];
  G.POOLS[2] = [['lurewisp', 3], ['gyre', 3], ['riptide', 3], ['shardcaster', 2], ['prism', 2], ['cinderwisp', 1]];
  // The Cold Shift: its own three machines, with lungers (vermin in the warm vents) and the odd prism sentinel.
  G.POOLS[3] = [['rivetback', 3], ['stamper', 3], ['spooler', 3], ['lunger', 2], ['prism', 2]];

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
    if (b.mark != null) b.mark = 1 - b.mark; // couch play: the next move goes for the other player
    b.cur = null;
    b.as = null;
    b.pause = pause;
    b.lock = false;
    b.moveMul = 1;
    b.tele = null;
    b.dashAng = null;
    b.sig = null;
    b.windUp = false;
    b.rec = null;
    if (b.under) {
      // cut short while burrowed: come back up where it is
      b.under = false;
      b.invuln = false;
    }
    if (b.r0) b.r = b.r0;
    b.sink = 0;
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
    // minions called up in the last phase fade too: each phase starts on a quiet room
    for (const e of G.enemies || []) if (e !== b && !e.dead && !e.isBoss) { e.dead = true; G.particles(e.x, e.y, 14, col, 200, 0.5, 3); }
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
      return; // the new phase's first attack waits for the change to finish
    }
    if (!b.lock) drift(b, dt, cfg.speed * b.moveMul);
    // anticipation ramps up in the last half-second of each pause
    // (signature moves set b.windUp while their warning shows: the boss winds up fully then)
    an.antT = b.cur ? (b.windUp ? 1 : 0.55) : clamp(1 - b.pause / 0.55, 0, 1);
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
      if (cfg.record) {
        b.rec = [];
        b.recX = b.x;
        b.recY = b.y;
      }
      kick(b, 0.9);
    }
    b.as.t += dt;
    b.sig = [];
    b.windUp = false;
    const n0 = G.ebul.length;
    const fin = b.cur(b, dt, b.as, rate);
    if (G.bossSfx) G.bossSfx(b, b.as, fin);   // audio.js plays each move's warning and strike from its state
    tagShots(n0, b.lastAtk, cfg.shotMul);
    if (cfg.record) recordShots(b, n0);
    if (fin) {
      // the replay move fires the last volley again, from where it was fired
      if (cfg.record && b.rec && b.rec.length >= 6 && !/replay/.test(b.cur.label || '')) b.lastRec = { list: b.rec, x: b.recX, y: b.recY };
      b.rec = null;
      // co-op: shorter rests, so each player sees as many attacks as in a solo fight
      endAttack(b, (cfg.pause / Math.sqrt(rate)) * (G.run && G.run.coop ? 0.55 : 1));
    }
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
        s.n = o.count * livePlayers().length; // aimed volleys: the same number at each player in co-op
      }
      s.f -= dt;
      if (s.f <= 0 && s.k < s.n) {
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
      return s.k >= s.n && s.f <= 0;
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
        s.n = o.count * livePlayers().length; // aimed volleys: the same number at each player in co-op
      }
      s.f -= dt;
      if (s.f <= 0 && s.k < s.n) {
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
      return s.k >= s.n && s.f <= 0;
    };
  }

  // Limited summons (cap on extra enemies alive). Falls back to a flower ring at the cap.
  // Options: types, n, cap, col.
  const summon = (o) => Object.assign(summonF(o), { label: 'summon' });
  // Calls up minions: one kind at a time (it alternates between o.types, but tops up the kind already
  // out), at most o.cap alive solo and o.capCoop in co-op. At the cap it just rests.
  function summonF(o) {
    return (b, dt, s, rate) => {
      if (!s.done) {
        s.done = true;
        // never while bell-frozen shots still hang in the air (or a replay is pending on them)
        if (G.ebul.some((u) => u.frz0)) return true;
        const alive = (G.enemies || []).filter((e) => !e.isBoss && !e.dead);
        const cap = G.run && G.run.coop ? o.capCoop || 3 : o.cap || 2;
        const kind = alive.length ? alive[0].type : o.types[(b.sumK = ((b.sumK == null ? -1 : b.sumK) + 1) % o.types.length)];
        const k = Math.min(o.n, (o.per && o.per[kind]) || cap, cap) - alive.length;
        if (k > 0) {
          for (let i = 0; i < k; i++) {
            const p = pointNear(b.x, b.y, 260, 200, 30, 170);
            const m = G.spawnEnemy(kind, p.x, p.y, { elite: false });
            if (m) m.minion = 1; // holds its fire while the boss rings the bell or replays
          }
          b.summonFx = 1;
          G.particles(b.x, b.y, 30, o.col, 240, 0.7, 3);
          if (room(12)) G.ring(b.x, b.y, 12, Math.random() * TAU, 100, 8, o.col);
          kick(b, 1);
        }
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


  // ================= Signature moves: every boss has its own =================
  // Each frame an attack lists what it shows on the floor in b.sig (warnings and live hazards);
  // drawBossTele draws them under the boss, and G.bossDanger lets test bots read them.
  // The hazards themselves are ordinary enemy bullets, so dashing passes through them, co-op
  // rules stay the same, and cover stops beams, whips and hands (rays end at blocks).
  function sig(b, o) {
    (b.sig || (b.sig = [])).push(o);
  }
  const ease = (k) => k * k * (3 - 2 * k);
  // How far a ray gets before a wall or block.
  function rayLen(x, y, a, L, step) {
    const c = Math.cos(a), sn = Math.sin(a);
    let d = 0;
    while (d < L) {
      const nx = x + c * (d + step), ny = y + sn * (d + step);
      if (nx < G.T || ny < G.T || nx > G.W - G.T || ny > G.H - G.T || G.inObstacle(nx, ny, 0)) break;
      d += step;
    }
    return d;
  }
  // A bullet that lives for one frame: sweeping lines are re-made every frame from these.
  function flash1(x, y, r, col, dt) {
    const u = G.eShot(x, y, 0, 0, r, col, { life: Math.max(0.03, dt * 1.6) });
    if (u) {
      u.s = 0;
      u.kin = true;
    }
    return u;
  }
  // A line of one-frame bullets along a ray, from d0 to d1, skipping the stretch [g0, g1].
  function rayShots(x, y, a, d0, d1, step, r, col, dt, g0, g1) {
    const c = Math.cos(a), sn = Math.sin(a);
    for (let d = d0; d <= d1; d += step) {
      if (g0 != null && d > g0 && d < g1) continue;
      flash1(x + c * d, y + sn * d, r, col, dt);
    }
  }
  // A bullet that stays put (moved by hand if at all).
  function still(x, y, r, col, life) {
    const u = G.eShot(x, y, 0, 0, r, col, { life });
    if (u) {
      u.s = 0;
      u.kin = true;
    }
    return u;
  }
  // A ring of n shots with a gap of gapN missing shots centred on angle ga.
  function gapRing(x, y, n, gapN, ga, speed, r, col) {
    const m = n + gapN;
    for (let i = 0; i < n; i++) G.eShot(x, y, ga + Math.PI + ((i - (n - 1) / 2) * TAU) / m, speed, r, col);
  }
  const lock = (b, dt) => {
    b.lock = true;
    brake(b, dt, 8);
  };
  const windOf = (o, rate) => o.wind / Math.min(rate, 1.3);

  // ---- THORNMOTHER: roots and vines ----

  // Vine whip: a vine sweeps an arc (shown on the floor first). Get out of its reach, get
  // behind her or behind a block, or dash through it. n = 2 adds a return stroke.
  // Options: n, reach, sweep, wind, back, dur, step, r, col.
  const whip = (o) => Object.assign(whipF(o), { label: 'whip' });
  function whipF(o) {
    return (b, dt, s, rate) => {
      lock(b, dt);
      const an = A(b);
      if (s.ph == null) {
        s.ph = 'wind';
        s.pt = 0;
        s.k = 0;
        const a = aimAt(b, playersCenter());
        const dir = Math.random() < 0.5 ? 1 : -1;
        s.a0 = a - (dir * o.sweep) / 2;
        s.span = dir * o.sweep;
        s.wind = windOf(o, rate);
      }
      s.pt += dt;
      if (s.ph === 'wind') {
        an.auxT = 1;
        b.windUp = true;
        const p = s.pt / s.wind;
        sig(b, { k: 'wedge', x: b.x, y: b.y, r0: b.r, r1: o.reach, a0: s.a0, span: s.span, p, col: o.col });
        sig(b, { k: 'vine', x: b.x, y: b.y, a: s.a0, len: o.reach * (0.3 + 0.2 * p), col: o.col, ghost: 1 });
        if (s.pt >= s.wind) {
          s.ph = 'go';
          s.pt = 0;
          G.shake(4);
          kick(b, 1.0);
        }
      } else {
        an.auxT = 0;
        const k = clamp(s.pt / (o.dur / Math.sqrt(rate)), 0, 1);
        const a = s.a0 + s.span * ease(k);
        const L = rayLen(b.x, b.y, a, o.reach, 10);
        rayShots(b.x, b.y, a, b.r + 6, L, o.step, o.r, o.col, dt);
        sig(b, { k: 'vine', x: b.x, y: b.y, a, len: L, col: o.col });
        sig(b, { k: 'wedge', x: b.x, y: b.y, r0: b.r, r1: o.reach, a0: a, span: s.span * (1 - ease(k)), p: 1, col: o.col, on: 1 });
        if (k >= 1) {
          s.k++;
          if (s.k >= o.n) return true;
          // the return stroke, after a shorter warning
          s.a0 += s.span;
          s.span = -s.span;
          s.ph = 'wind';
          s.pt = 0;
          s.wind = o.back / Math.min(rate, 1.3);
        }
      }
      return false;
    };
  }

  // Creeping roots: roots crawl out along the floor in fixed lanes (shown first), leaving thorns
  // that close those lanes for a few seconds. The lanes pass beside the players, not at them.
  // Options: n, spread, len, speed, step, life, wind, r, col.
  const roots = (o) => Object.assign(rootsF(o), { label: 'roots' });
  function rootsF(o) {
    return (b, dt, s, rate) => {
      lock(b, dt);
      if (s.ph == null) {
        s.ph = 'wind';
        s.pt = 0;
        s.wind = windOf(o, rate);
        const c = playersCenter(), a = Math.atan2(c.y - b.y, c.x - b.x);
        // with an odd number of lanes, shift them half a step so no lane runs straight at the players
        const off = o.n % 2 ? (o.spread / 2) * (Math.random() < 0.5 ? 1 : -1) : 0;
        s.lanes = [];
        for (let i = 0; i < o.n; i++) {
          const la = a + (i - (o.n - 1) / 2) * o.spread + off;
          s.lanes.push({ a: la, L: rayLen(b.x, b.y, la, o.len, 12), d: b.r, next: b.r + o.step });
        }
      }
      s.pt += dt;
      const pts = (ln, d0) => [[b.x + Math.cos(ln.a) * d0, b.y + Math.sin(ln.a) * d0], [b.x + Math.cos(ln.a) * ln.L, b.y + Math.sin(ln.a) * ln.L]];
      if (s.ph === 'wind') {
        A(b).auxT = 1;
        b.windUp = true;
        for (const ln of s.lanes) sig(b, { k: 'lines', pts: pts(ln, b.r), w: 22, p: s.pt / s.wind, col: o.col, root: 1 });
        if (s.pt >= s.wind) {
          s.ph = 'go';
          s.ox = b.x;
          s.oy = b.y;
          G.shake(5);
          kick(b, 1.1);
        }
        return false;
      }
      A(b).auxT = 0;
      let busy = false;
      for (const ln of s.lanes) {
        if (ln.d >= ln.L) continue;
        busy = true;
        ln.d = Math.min(ln.L, ln.d + o.speed * dt);
        const c = Math.cos(ln.a), sn = Math.sin(ln.a);
        flash1(s.ox + c * ln.d, s.oy + sn * ln.d, o.r + 3, o.col, dt); // the crawling tip
        while (ln.next <= ln.d) {
          const x = s.ox + c * ln.next, y = s.oy + sn * ln.next;
          if (nearestPlayerDist(x, y) > 28) {
            const u = still(x, y, o.r, o.col, o.life + rnd(0, 0.3));
            if (u) u.thorn = 1;
          }
          ln.next += o.step;
        }
        sig(b, { k: 'lines', pts: [[s.ox + c * ln.d, s.oy + sn * ln.d], [s.ox + c * ln.L, s.oy + sn * ln.L]], w: 22, p: 1, col: o.col, root: 1, on: 1 });
      }
      return !busy;
    };
  }

  // Seed pods: lobbed beside the players (the landing spot is marked), they burst into a ring
  // with a gap on landing. Options: n, gap, fly, near [min, max], ring, gapN, speed, r, col, podCol.
  const pods = (o) => Object.assign(podsF(o), { label: 'pods' });
  function podsF(o) {
    return (b, dt, s, rate) => {
      if (s.k == null) {
        s.k = 0;
        s.f = 0.25;
        s.pods = [];
        // in co-op each player gets a few less, so the screen as a whole never fills with rings
        const np = livePlayers().length;
        s.n = np > 1 ? Math.ceil(o.n * 0.6) * np : o.n;
      }
      s.f -= dt;
      if (s.k < s.n && s.f <= 0) {
        s.f += o.gap / rate / Math.sqrt(livePlayers().length);
        const ps = livePlayers(), p = ps[s.k % ps.length];
        let t = null;
        for (let i = 0; i < 12 && !t; i++) {
          const a = Math.random() * TAU, d = rnd(o.near[0], o.near[1]);
          const q = inside(p.x + Math.cos(a) * d, p.y + Math.sin(a) * d, 40);
          if (!G.inObstacle(q.x, q.y, 16) && nearestPlayerDist(q.x, q.y) > o.near[0] * 0.8) t = q;
        }
        if (t) s.pods.push({ x0: b.x, y0: b.y, tx: t.x, ty: t.y, t: 0 });
        kick(b, 0.5);
        s.k++;
      }
      let busy = s.k < s.n;
      for (const pd of s.pods) {
        if (pd.done) continue;
        busy = true;
        pd.t += dt;
        const k = clamp(pd.t / o.fly, 0, 1);
        sig(b, { k: 'circ', x: pd.tx, y: pd.ty, R: 40, p: k, col: o.col });
        sig(b, { k: 'pod', x: lerp(pd.x0, pd.tx, k), y: lerp(pd.y0, pd.ty, k), h: b.r * 2 * (1 - k) + Math.sin(k * Math.PI) * 130, col: o.podCol });
        if (k >= 1) {
          pd.done = true;
          const nr = livePlayers().length > 1 ? o.ring - 2 : o.ring; // co-op: slightly thinner rings
          if (room(nr)) gapRing(pd.tx, pd.ty, nr, o.gapN, Math.random() * TAU, o.speed, o.r, o.col);
          G.particles(pd.tx, pd.ty, 16, o.podCol, 220, 0.5, 3);
          G.shake(3);
        }
      }
      return !busy;
    };
  }

  // Strangling ring (last phase): roots close in around the players in a shrinking ring with one
  // marked gap. Leave through the gap, or dash through the roots. Options: R0, R1, spacing, gw, wind, dur, r, col.
  const strangle = (o) => Object.assign(strangleF(o), { label: 'strangle' });
  function strangleF(o) {
    return (b, dt, s, rate) => {
      lock(b, dt);
      if (s.ph == null) {
        s.ph = 'wind';
        s.pt = 0;
        s.wind = windOf(o, rate);
        const c = playersCenter();
        s.cx = c.x;
        s.cy = c.y;
        // the gap faces away from her, so the way out leads somewhere quiet
        s.ga = Math.atan2(c.y - b.y, c.x - b.x) + rnd(-0.8, 0.8);
      }
      s.pt += dt;
      if (s.ph === 'wind') {
        A(b).auxT = 1;
        b.windUp = true;
        sig(b, { k: 'ring', x: s.cx, y: s.cy, R: o.R0, R1: o.R1, ga: s.ga, gw: o.gw, p: s.pt / s.wind, col: o.col });
        if (s.pt >= s.wind) {
          s.ph = 'go';
          s.pt = 0;
          G.shake(6);
          kick(b, 1.2);
        }
        return false;
      }
      A(b).auxT = 0;
      const k = clamp(s.pt / o.dur, 0, 1), R = lerp(o.R0, o.R1, ease(k));
      // close enough together that nobody slips between two thorns
      const n = Math.ceil(((TAU - o.gw) * R) / o.spacing) + 1;
      for (let i = 0; i < n; i++) {
        const a = s.ga + o.gw / 2 + (i / (n - 1)) * (TAU - o.gw);
        const x = s.cx + Math.cos(a) * R, y = s.cy + Math.sin(a) * R;
        if (x < G.T + 8 || y < G.T + 8 || x > G.W - G.T - 8 || y > G.H - G.T - 8 || G.inObstacle(x, y, 0)) continue;
        flash1(x, y, o.r, o.col, dt);
      }
      sig(b, { k: 'ring', x: s.cx, y: s.cy, R, R1: o.R1, ga: s.ga, gw: o.gw, p: 1, col: o.col, on: 1 });
      return k >= 1;
    };
  }

  // ---- GLASS LEVIATHAN: glass and light ----

  // Mirror beam: glass panes stand up around the room and one bright beam bounces from its mouth
  // between them. The whole path is shown first; step off it or put a block between you and it.
  // Options: mirrors, count, wind, on, step, r, col.
  const beam = (o) => Object.assign(beamF(o), { label: 'beam' });
  function beamF(o) {
    function plan(b, s) {
      const c = playersCenter();
      s.pts = [[b.x, b.y]];
      s.mir = [];
      let px = b.x, py = b.y;
      for (let m = 0; m < o.mirrors; m++) {
        let got = null;
        for (let i = 0; i < 24 && !got; i++) {
          const a = Math.random() * TAU, d = rnd(200, 340);
          const q = inside(c.x + Math.cos(a) * d, c.y + Math.sin(a) * d, 70);
          const L = Math.hypot(q.x - px, q.y - py);
          if (L < 200 || G.inObstacle(q.x, q.y, 24) || nearestPlayerDist(q.x, q.y) < 110) continue;
          if (rayLen(px, py, Math.atan2(q.y - py, q.x - px), L, 12) < L - 14) continue;
          got = q;
        }
        if (!got) break;
        s.pts.push([got.x, got.y]);
        s.mir.push({ x: got.x, y: got.y, a: Math.atan2(got.y - py, got.x - px) });
        px = got.x;
        py = got.y;
      }
      const fa = Math.atan2(c.y - py, c.x - px) + rnd(-0.35, 0.35);
      const L = rayLen(px, py, fa, 1500, 12);
      s.pts.push([px + Math.cos(fa) * L, py + Math.sin(fa) * L]);
      s.ph = 'wind';
      s.pt = 0;
    }
    return (b, dt, s, rate) => {
      lock(b, dt);
      if (s.ph == null) {
        s.k = 0;
        s.wind = windOf(o, rate);
        plan(b, s);
      }
      s.pt += dt;
      for (const m of s.mir) sig(b, { k: 'mirror', x: m.x, y: m.y, a: m.a, p: s.ph === 'wind' ? clamp(s.pt / 0.35, 0, 1) : 1, col: o.col });
      if (s.ph === 'wind') {
        b.windUp = true;
        sig(b, { k: 'lines', pts: s.pts, w: 20, p: s.pt / s.wind, col: o.col });
        if (s.pt >= s.wind) {
          s.ph = 'on';
          s.pt = 0;
          G.shake(5);
          kick(b, 1.2);
        }
        return false;
      }
      for (let i = 1; i < s.pts.length; i++) {
        const [x0, y0] = s.pts[i - 1], [x1, y1] = s.pts[i];
        const a = Math.atan2(y1 - y0, x1 - x0), L = rayLen(x0, y0, a, Math.hypot(x1 - x0, y1 - y0), 10);
        rayShots(x0, y0, a, i === 1 ? b.r : 0, L, o.step, o.r, o.col, dt);
      }
      sig(b, { k: 'lines', pts: s.pts, w: 20, p: 1, col: o.col, on: 1, beam: 1 });
      if (s.pt >= o.on) {
        s.k++;
        if (s.k >= o.count) return true;
        s.wind = (o.wind * 0.8) / Math.min(rate, 1.3);
        plan(b, s);
      }
      return false;
    };
  }

  // Burrow: it sinks into the sand (it can't be hurt down there), a ripple runs under the floor,
  // the spot where it will burst out is marked, and it erupts there with a ring that has a gap.
  // It always comes up well away from the players. Options: dives, sink, travel, warn, ring, gapN, speed, r, col.
  const burrow = (o) => Object.assign(burrowF(o), { label: 'burrow' });
  function burrowF(o) {
    return (b, dt, s, rate) => {
      b.lock = true;
      if (s.ph == null) {
        s.ph = 'sink';
        s.pt = 0;
        s.k = 0;
      }
      s.pt += dt;
      if (s.ph === 'sink') {
        brake(b, dt, 10);
        b.sink = clamp(s.pt / o.sink, 0, 1);
        if (b.sink > 0.5 && !b.under) {
          b.under = true;
          b.invuln = true;
          b.r0 = b.r0 || b.r;
          b.r = 4; // nothing to bump into while it's under the sand
          G.particles(b.x, b.y, 24, '#e8c080', 240, 0.6, 3);
          G.shake(4);
        }
        if (s.pt >= o.sink) {
          const ps = livePlayers(), p = ps[s.k % ps.length], R = b.r0 || 46;
          let t = null;
          for (let i = 0; i < 20 && !t; i++) {
            const a = Math.random() * TAU, d = rnd(180, 240);
            const q = inside(p.x + Math.cos(a) * d, p.y + Math.sin(a) * d, R + 30);
            if (!G.inObstacle(q.x, q.y, R) && nearestPlayerDist(q.x, q.y) > 170) t = q;
          }
          t = t || { x: b.x, y: b.y };
          s.fx = b.x;
          s.fy = b.y;
          s.tx = t.x;
          s.ty = t.y;
          s.ph = 'travel';
          s.pt = 0;
        }
      } else if (s.ph === 'travel' || s.ph === 'warn') {
        b.vx = b.vy = 0;
        if (s.ph === 'travel') {
          const k = ease(clamp(s.pt / o.travel, 0, 1));
          b.x = lerp(s.fx, s.tx, k);
          b.y = lerp(s.fy, s.ty, k);
          if (s.pt >= o.travel) {
            s.ph = 'warn';
            s.pt = 0;
          }
        }
        if (s.ph === 'warn') b.windUp = true;
        sig(b, { k: 'ripple', x: b.x, y: b.y, col: o.col });
        sig(b, { k: 'circ', x: s.tx, y: s.ty, R: (b.r0 || 46) * 1.5, p: s.ph === 'warn' ? s.pt / o.warn : 0, col: o.col });
        if (s.ph === 'warn' && s.pt >= o.warn) {
          b.r = b.r0 || b.r;
          b.under = false;
          b.invuln = false;
          if (room(o.ring)) gapRing(b.x, b.y, o.ring, o.gapN, aimAt(b) + Math.PI + rnd(-1, 1), o.speed, o.r, o.col);
          G.particles(b.x, b.y, 40, '#e8c080', 340, 0.8, 4);
          G.shake(10);
          kick(b, 1.5);
          s.ph = 'rise';
          s.pt = 0;
        }
      } else {
        brake(b, dt, 10);
        b.sink = clamp(1 - s.pt / 0.35, 0, 1);
        if (s.pt >= 0.35) {
          b.sink = 0;
          s.k++;
          if (s.k >= o.dives) return true;
          s.ph = 'sink';
          s.pt = 0;
        }
      }
      return false;
    };
  }

  // Shed skin: glass plates peel off and stand round it, then each one bursts outward in a small
  // fan (they flash first). Keep clear of the plates, or stand between two of them.
  // Options: n, R, peel, hang, frag, fstep, speed, r, col.
  const shed = (o) => Object.assign(shedF(o), { label: 'shed' });
  function shedF(o) {
    return (b, dt, s, rate) => {
      lock(b, dt);
      if (s.ph == null) {
        s.ph = 'peel';
        s.pt = 0;
        const a0 = Math.random() * TAU;
        s.sh = [];
        for (let i = 0; i < o.n; i++) {
          const a = a0 + (i * TAU) / o.n, x = b.x + Math.cos(a) * o.R, y = b.y + Math.sin(a) * o.R;
          if (x < G.T + 20 || y < G.T + 20 || x > G.W - G.T - 20 || y > G.H - G.T - 20 || G.inObstacle(x, y, 10)) continue;
          if (nearestPlayerDist(x, y) < 70) continue;
          s.sh.push({ x, y, a });
        }
      }
      s.pt += dt;
      if (s.ph === 'peel') {
        b.windUp = true;
        const k = clamp(s.pt / o.peel, 0, 1);
        for (const p of s.sh) sig(b, { k: 'shard', x: lerp(b.x, p.x, ease(k)), y: lerp(b.y, p.y, ease(k)), a: p.a, p: k, col: o.col });
        if (k >= 1) {
          for (const p of s.sh) p.u = still(p.x, p.y, 13, o.col, o.hang + 0.3);
          s.ph = 'hang';
          s.pt = 0;
          kick(b, 0.8);
        }
        return false;
      }
      const warn = s.pt > o.hang - 0.5;
      for (const p of s.sh) {
        sig(b, { k: 'shard', x: p.x, y: p.y, a: p.a, p: 1, col: o.col, hot: warn ? 0.5 + 0.5 * Math.sin(s.pt * 30) : 0 });
        if (warn) sig(b, { k: 'lines', pts: [[p.x, p.y], [p.x + Math.cos(p.a) * 160, p.y + Math.sin(p.a) * 160]], w: 40, p: (s.pt - (o.hang - 0.5)) / 0.5, col: o.col });
      }
      if (s.pt >= o.hang) {
        for (const p of s.sh) {
          if (p.u) p.u.life = 0;
          if (room(o.frag)) G.fan(p.x, p.y, p.a, o.frag, o.fstep, o.speed, o.r, o.col);
          G.particles(p.x, p.y, 10, o.col, 200, 0.4, 3);
        }
        G.shake(6);
        return true;
      }
      return false;
    };
  }

  // Refraction (last phase): its light splits into a fan of beams that sweeps across the room.
  // The beams and the sweep are shown first; get behind it, outside the sweep, or behind a block.
  // Options: beams, spread, sweep, reach, wind, dur, step, r, col.
  const refract = (o) => Object.assign(refractF(o), { label: 'refract' });
  function refractF(o) {
    return (b, dt, s, rate) => {
      lock(b, dt);
      if (s.ph == null) {
        s.ph = 'wind';
        s.pt = 0;
        s.wind = windOf(o, rate);
        const a = aimAt(b, playersCenter()), dir = Math.random() < 0.5 ? 1 : -1;
        s.a0 = a - (dir * o.sweep) / 2;
        s.span = dir * o.sweep;
      }
      s.pt += dt;
      const angs = (a) => Array.from({ length: o.beams }, (_, i) => a + (i - (o.beams - 1) / 2) * o.spread);
      if (s.ph === 'wind') {
        b.windUp = true;
        const p = s.pt / s.wind;
        const lo = Math.min(s.a0, s.a0 + s.span) - ((o.beams - 1) / 2) * o.spread;
        sig(b, { k: 'wedge', x: b.x, y: b.y, r0: b.r, r1: o.reach * 0.7, a0: lo, span: Math.abs(s.span) + (o.beams - 1) * o.spread, p: p * 0.6, col: o.col });
        for (const a of angs(s.a0)) {
          const L = rayLen(b.x, b.y, a, o.reach, 12);
          sig(b, { k: 'lines', pts: [[b.x, b.y], [b.x + Math.cos(a) * L, b.y + Math.sin(a) * L]], w: 20, p, col: o.col });
        }
        if (s.pt >= s.wind) {
          s.ph = 'go';
          s.pt = 0;
          G.shake(6);
          kick(b, 1.3);
        }
        return false;
      }
      const k = clamp(s.pt / o.dur, 0, 1), a = s.a0 + s.span * ease(k);
      for (const aa of angs(a)) {
        const L = rayLen(b.x, b.y, aa, o.reach, 10);
        rayShots(b.x, b.y, aa, b.r, L, o.step, o.r, o.col, dt);
        sig(b, { k: 'lines', pts: [[b.x, b.y], [b.x + Math.cos(aa) * L, b.y + Math.sin(aa) * L]], w: 20, p: 1, col: o.col, on: 1, beam: 1 });
        sig(b, { k: 'wedge', x: b.x, y: b.y, r0: b.r, r1: o.reach * 0.7, a0: aa, span: s.span * (1 - ease(k)) * 0.5, p: 1, col: o.col, on: 1 });
      }
      return k >= 1;
    };
  }

  // ---- THE RECURRENT: time ----

  // Clock hands: hands sweep round the room from its body. The dial and hands show first, each hand
  // has a marked gap to slip through, and blocks stop them. Options: hands [{len, w, gap: [a, b]}], wind, dur, step, r, col.
  const hands = (o) => Object.assign(handsF(o), { label: 'hands' });
  function handsF(o) {
    return (b, dt, s, rate) => {
      lock(b, dt);
      if (s.ph == null) {
        s.ph = 'wind';
        s.pt = 0;
        s.wind = windOf(o, rate);
        // they start pointing away from the players, so the first pass comes round late
        const a = aimAt(b, playersCenter()) + Math.PI;
        s.h = o.hands.map((h, i) => ({ len: h.len, w: h.w, g0: h.gap[0] * h.len, g1: h.gap[1] * h.len, a: a + i * 0.9 }));
      }
      s.pt += dt;
      const R = Math.max(...s.h.map((h) => h.len));
      if (s.ph === 'wind') {
        b.windUp = true;
        const p = s.pt / s.wind;
        sig(b, { k: 'dial', x: b.x, y: b.y, R, p, col: o.col });
        for (const h of s.h) {
          // the whole disc each hand will sweep, filling in the way it will turn
          sig(b, { k: 'wedge', x: b.x, y: b.y, r0: b.r, r1: h.len, a0: h.a, span: Math.sign(h.w) * TAU * 0.999, p, col: o.col });
          sig(b, { k: 'hand', x: b.x, y: b.y, a: h.a, len: h.len, g0: h.g0, g1: h.g1, p, col: o.col });
        }
        if (s.pt >= s.wind) {
          s.ph = 'go';
          s.pt = 0;
          kick(b, 1.0);
        }
        return false;
      }
      sig(b, { k: 'dial', x: b.x, y: b.y, R, p: 1, col: o.col, on: 1 });
      for (const h of s.h) {
        h.a += h.w * dt * Math.sqrt(rate);
        const L = rayLen(b.x, b.y, h.a, h.len, 10);
        rayShots(b.x, b.y, h.a, b.r + 6, L, o.step, o.r, o.col, dt, h.g0, h.g1);
        sig(b, { k: 'hand', x: b.x, y: b.y, a: h.a, len: L, g0: h.g0, g1: h.g1, p: 1, col: o.col, on: 1 });
        sig(b, { k: 'wedge', x: b.x, y: b.y, r0: b.r, r1: h.len, a0: h.a, span: Math.sign(h.w) * 0.7, p: 1, col: o.col, on: 1 });
      }
      return s.pt >= o.dur;
    };
  }

  // The bell: it fires a slow volley, then rings a bell that stops every bullet in the air.
  // They hang (walk between them) and, after the bell glows again, all fly on a little faster.
  // Options: wind, fly, hold, mul, ring {n, speed, r, col}, fan {n, step, speed, r, col}.
  const bell = (o) => Object.assign(bellF(o), { label: 'bell' });
  function bellF(o) {
    return (b, dt, s, rate) => {
      lock(b, dt);
      const an = A(b);
      if (s.ph == null) {
        s.ph = 'wind';
        s.pt = 0;
      }
      s.pt += dt;
      if (s.ph === 'wind') {
        an.auxT = 1;
        b.windUp = true;
        sig(b, { k: 'bell', x: b.x, y: b.y, p: s.pt / o.wind, col: o.ring.col });
        if (s.pt >= o.wind) {
          an.auxT = 0;
          const R = o.ring;
          if (room(R.n)) G.ring(b.x, b.y, R.n, Math.random() * TAU, R.speed, R.r, R.col);
          if (o.fan) for (const p of livePlayers()) G.fan(b.x, b.y, aimAt(b, p), o.fan.n, o.fan.step, o.fan.speed, o.fan.r, o.fan.col);
          kick(b, 1.0);
          s.ph = 'fly';
          s.pt = 0;
        }
      } else if (s.ph === 'fly') {
        sig(b, { k: 'bell', x: b.x, y: b.y, p: s.pt / o.fly, col: C.pale, ring: 1 });
        if (s.pt >= o.fly) {
          s.frz = [];
          for (const u of G.ebul) {
            if (u.frz0 || u.kin) continue;
            u.frz0 = { s: u.s, acc: u.acc, home: u.home };
            u.s = 0;
            u.acc = 0;
            u.home = 0;
            u.life += o.hold;
            s.frz.push(u);
          }
          G.shake(7);
          G.sfx('bm_bell_ring');
          kick(b, 1.4);
          s.ph = 'hold';
          s.pt = 0;
        }
      } else {
        const warn = s.pt > o.hold - 0.45;
        sig(b, { k: 'frost', list: s.frz, p: s.pt / o.hold, warn, col: C.pale });
        if (warn) sig(b, { k: 'bell', x: b.x, y: b.y, p: (s.pt - (o.hold - 0.45)) / 0.45, col: C.pale, ring: 1 });
        if (s.pt >= o.hold) {
          for (const u of s.frz) {
            if (!u.frz0) continue;
            u.s = u.frz0.s * o.mul;
            u.acc = u.frz0.acc;
            u.home = u.frz0.home;
            u.frz0 = null;
          }
          G.shake(4);
          return true;
        }
      }
      return false;
    };
  }

  // Replay: its ghost stands where it stood during its last volley, then that volley is fired
  // again from there, exactly as before, in pale light. Options: wind, col.
  const replay = (o) => Object.assign(replayF(o), { label: 'replay' });
  function replayF(o) {
    return (b, dt, s, rate) => {
      lock(b, dt);
      const R = b.lastRec;
      // calm: wait (up to 1.5 s) until the last volley has left the screen before replaying it
      if (o.calm && s.ph == null && (s.wt = (s.wt || 0) + dt) < 1.5 && G.ebul.some((u) => !u.kin && onView(u.x, u.y, 0))) return false;
      if (s.ph == null) {
        s.ph = 'wind';
        s.pt = 0;
        s.i = 0;
        if (!R || !R.list.length) return true; // nothing to replay yet
      }
      s.pt += dt;
      const an = A(b);
      an.key = (an.key || 0) - dt * 14; // the key winds backwards
      if (s.ph === 'wind') {
        b.windUp = true;
        sig(b, { k: 'ghost', x: R.x, y: R.y, r: b.r, p: s.pt / o.wind, col: o.col });
        sig(b, { k: 'circ', x: R.x, y: R.y, R: b.r * 1.6, p: s.pt / o.wind, col: o.col });
        if (s.pt >= o.wind) {
          s.ph = 'go';
          s.pt = 0;
          kick(b, 1.0);
        }
        return false;
      }
      sig(b, { k: 'ghost', x: R.x, y: R.y, r: b.r, p: 1, col: o.col, on: 1 });
      const L = R.list;
      while (s.i < L.length && L[s.i].t <= s.pt) {
        const q = L[s.i++];
        if (nearestPlayerDist(q.x, q.y) < 40 || !room(1)) continue;
        const u = G.eShot(q.x, q.y, q.a, 0, q.r, o.col, { life: q.life, av: q.av, acc: q.acc, home: q.home, homeT: q.homeT });
        if (u) {
          u.s = q.s;
          u.dmg = q.dmg;
          u.src = b.lastAtk;
          u.rp = 1;
        }
      }
      return s.i >= L.length && s.pt > 0.2;
    };
  }
  // Remember the shots of the attack in progress (for replay).
  function recordShots(b, n0) {
    if (!b.rec || b.rec.length > 260) return;
    const E = G.ebul;
    for (let i = n0; i < E.length; i++) {
      const u = E[i];
      if (!u || u.kin || u.rp || u.src !== b.lastAtk) continue;
      b.rec.push({ t: b.as.t, x: u.x, y: u.y, a: u.a, s: u.s, r: u.r, dmg: u.dmg, life: u.life, av: u.av, acc: u.acc, home: u.home, homeT: u.homeT });
    }
  }

  // Twelve strikes (last phase): twelve hour marks light up round the players, then strike one after
  // another, each firing a short burst across the dial. The next marks to strike glow brightest.
  // Options: R, rounds, wind, iv, burst, speed, r, col.
  const strikes = (o) => Object.assign(strikesF(o), { label: 'strikes' });
  function strikesF(o) {
    return (b, dt, s, rate) => {
      lock(b, dt);
      // with clear: first give the last shots a moment to leave the screen (the rest are wiped
      // below), so the strikes stand alone
      if (o.clear && s.ph == null && (s.wt = (s.wt || 0) + dt) < 1.2 && G.ebul.some((u) => !u.kin && onView(u.x, u.y, 0))) return false;
      if (s.ph == null) {
        s.ph = 'wind';
        s.pt = 0;
        s.wind = windOf(o, rate);
        const c = playersCenter();
        s.cx = c.x;
        s.cy = c.y;
        s.m = [];
        for (let k = 0; k < 12; k++) {
          const a = -Math.PI / 2 + (k * TAU) / 12, x = c.x + Math.cos(a) * o.R, y = c.y + Math.sin(a) * o.R;
          s.m.push({ x, y, ok: x > G.T + 20 && y > G.T + 20 && x < G.W - G.T - 20 && y < G.H - G.T - 20 && !G.inObstacle(x, y, 8) });
        }
        s.seq = [];
        for (let r = 0; r < o.rounds; r++) for (let k = 0; k < 12; k++) s.seq.push(r % 2 ? (18 - k) % 12 : k);
        s.i = 0;
        s.f = 0;
        if (o.clear) {
          // time stops: leftover shots and minions are wiped, so the strikes are the only thing on screen
          for (const e of G.enemies || []) if (e !== b && !e.dead && !e.isBoss) { e.dead = true; G.particles(e.x, e.y, 14, o.col, 200, 0.5, 3); }
          if (G.clearBullets) G.clearBullets(b.x, b.y, Infinity);
          G.particles(b.x, b.y, 30, o.col, 320, 0.7, 3);
        }
      }
      s.pt += dt;
      const lit = {};
      for (let j = 0; j < 3; j++) if (s.i + j < s.seq.length) lit[s.seq[s.i + j]] = 1 - j * 0.3;
      sig(b, { k: 'marks', x: s.cx, y: s.cy, m: s.m, lit: s.ph === 'wind' ? {} : lit, p: s.ph === 'wind' ? s.pt / s.wind : 1, col: o.col });
      if (s.ph === 'wind') {
        b.windUp = true;
        if (s.pt >= s.wind) {
          s.ph = 'go';
          s.pt = 0;
        }
        return false;
      }
      for (let j = 0; j < 2 && s.i + j < s.seq.length; j++) {
        const m = s.m[s.seq[s.i + j]];
        if (m.ok) sig(b, { k: 'lines', pts: [[m.x, m.y], [2 * s.cx - m.x, 2 * s.cy - m.y]], w: j ? 16 : 24, p: j ? 0.45 : 1 - s.f / (o.iv / Math.sqrt(rate)), col: o.col });
      }
      s.f -= dt;
      while (s.f <= 0 && s.i < s.seq.length) {
        s.f += o.iv / Math.sqrt(rate);
        const m = s.m[s.seq[s.i++]];
        if (!m.ok || nearestPlayerDist(m.x, m.y) < 50 || !room(o.burst)) continue;
        const a = Math.atan2(s.cy - m.y, s.cx - m.x);
        // each burst dies once it has crossed the dial
        for (let j = 0; j < o.burst; j++) G.eShot(m.x, m.y, a, o.speed - j * 28, o.r, o.col, { life: (2 * o.R) / (o.speed - j * 28) + 0.25 });
        kick(b, 0.3);
      }
      return s.i >= s.seq.length && s.f <= -0.3;
    };
  }

  // ---- reading the warnings (for the test bots) ----
  function segDist(px, py, x0, y0, x1, y1) {
    const dx = x1 - x0, dy = y1 - y0, L2 = dx * dx + dy * dy || 1;
    const t = clamp(((px - x0) * dx + (py - y0) * dy) / L2, 0, 1);
    return Math.hypot(x0 + dx * t - px, y0 + dy * t - py);
  }
  function inWedge(q, x, y) {
    const d = Math.hypot(x - q.x, y - q.y);
    if (d < q.r0 || d > q.r1) return false;
    const sg = q.span < 0 ? -1 : 1;
    const t = ((((Math.atan2(y - q.y, x - q.x) - q.a0) * sg) % TAU) + TAU) % TAU;
    return t <= Math.abs(q.span);
  }
  // How dangerous (0 = safe) the point (x, y) is by the boss's current warnings and hazards.
  G.bossDanger = (b, x, y) => {
    let c = 0;
    for (const q of b.sig || []) {
      if (q.k === 'wedge') {
        if (inWedge(q, x, y)) c += q.faint ? 0.5 : 1;
      } else if (q.k === 'lines') {
        for (let i = 1; i < q.pts.length; i++) if (segDist(x, y, q.pts[i - 1][0], q.pts[i - 1][1], q.pts[i][0], q.pts[i][1]) < q.w + 12) c += 1;
      } else if (q.k === 'square') {
        if (Math.abs(x - q.x) < q.h + 14 && Math.abs(y - q.y) < q.h + 14) c += 1;
      } else if (q.k === 'circ') {
        if (Math.hypot(x - q.x, y - q.y) < q.R + 14) c += 1;
      } else if (q.k === 'ring') {
        const d = Math.hypot(x - q.x, y - q.y);
        const ad = Math.abs(((((Math.atan2(y - q.y, x - q.x) - q.ga + Math.PI) % TAU) + TAU) % TAU) - Math.PI);
        if (d < q.R + 30 && ad > q.gw / 2) c += 1;
      } else if (q.k === 'hand') {
        if (segDist(x, y, q.x, q.y, q.x + Math.cos(q.a) * q.len, q.y + Math.sin(q.a) * q.len) < 30) c += 1;
      }
    }
    return c;
  };

  // ---- drawing the warnings and hazards (under the boss) ----
  function drawSig(ctx, b) {
    const t = A(b).t;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const q of b.sig) {
      const col = q.col || C.pale;
      const p = clamp(q.p == null ? 1 : q.p, 0, 1);
      const pulse = 0.5 + 0.5 * Math.sin(t * 18);
      if (COLD_SIG[q.k]) COLD_SIG[q.k](ctx, q, b, p, t, col);
      else if (q.k === 'wedge') {
        const a1 = q.a0 + q.span, ccw = q.span < 0;
        ctx.beginPath();
        ctx.arc(q.x, q.y, q.r1, q.a0, a1, ccw);
        ctx.arc(q.x, q.y, q.r0, a1, q.a0, !ccw);
        ctx.closePath();
        ctx.fillStyle = G.hexA(col, q.faint ? 0.06 : q.on ? 0.1 : 0.06 + 0.16 * p);
        ctx.fill();
        if (!q.faint) {
          ctx.strokeStyle = G.hexA(col, q.on ? 0.35 : 0.3 + 0.5 * p);
          ctx.lineWidth = q.on ? 2 : 2 + 2 * p;
          ctx.stroke();
          if (!q.on) {
            // the edge of reach fills in as the wind-up runs out
            ctx.strokeStyle = G.hexA(col, 0.85);
            ctx.lineWidth = 4;
            ctx.beginPath();
            ctx.arc(q.x, q.y, q.r1, q.a0, q.a0 + q.span * p, ccw);
            ctx.stroke();
          }
        }
      } else if (q.k === 'lines') {
        ctx.beginPath();
        ctx.moveTo(q.pts[0][0], q.pts[0][1]);
        for (let i = 1; i < q.pts.length; i++) ctx.lineTo(q.pts[i][0], q.pts[i][1]);
        if (q.on && q.beam) {
          ctx.globalCompositeOperation = 'lighter';
          ctx.strokeStyle = G.hexA(col, 0.35);
          ctx.lineWidth = q.w * 1.6;
          ctx.stroke();
          ctx.strokeStyle = G.hexA('#ffffff', 0.85);
          ctx.lineWidth = q.w * 0.35;
          ctx.stroke();
          ctx.globalCompositeOperation = 'source-over';
        } else {
          ctx.strokeStyle = q.root ? 'rgba(46,30,18,0.5)' : G.hexA(col, q.on ? 0.12 : 0.1 + 0.12 * p);
          ctx.lineWidth = q.w * 2;
          ctx.stroke();
          ctx.setLineDash(q.on ? [] : [14, 10]);
          ctx.lineDashOffset = -t * 60;
          ctx.strokeStyle = G.hexA(col, q.on ? 0.4 : 0.35 + 0.55 * p * (0.75 + 0.25 * pulse));
          ctx.lineWidth = 2 + 3 * p;
          ctx.stroke();
          ctx.setLineDash([]);
        }
      } else if (q.k === 'circ') {
        ctx.fillStyle = G.hexA(col, 0.08 + 0.2 * p);
        ctx.strokeStyle = G.hexA(col, 0.45 + 0.5 * p);
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(q.x, q.y, q.R, 0, TAU);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(q.x, q.y, q.R * p, 0, TAU);
        ctx.fill();
      } else if (q.k === 'ring') {
        const a0 = q.ga + q.gw / 2, a1 = q.ga - q.gw / 2 + TAU;
        ctx.strokeStyle = q.on ? 'rgba(46,30,18,0.55)' : G.hexA(col, 0.12 + 0.15 * p);
        ctx.lineWidth = 30;
        ctx.beginPath();
        ctx.arc(q.x, q.y, q.R, a0, a1);
        ctx.stroke();
        ctx.strokeStyle = G.hexA(col, 0.4 + 0.5 * p);
        ctx.lineWidth = 3;
        ctx.stroke();
        if (!q.on) {
          ctx.setLineDash([8, 10]);
          ctx.strokeStyle = G.hexA(col, 0.35);
          ctx.beginPath();
          ctx.arc(q.x, q.y, q.R1, a0, a1);
          ctx.stroke();
          ctx.setLineDash([]);
        }
        // the way out: a bright pale opening with arrows
        ctx.strokeStyle = G.hexA(C.pale, 0.55 + 0.4 * pulse);
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(q.x, q.y, q.R, q.ga - q.gw / 2, q.ga + q.gw / 2);
        ctx.stroke();
        const gx = q.x + Math.cos(q.ga) * q.R, gy = q.y + Math.sin(q.ga) * q.R;
        ctx.beginPath();
        for (const s2 of [-1, 1]) {
          ctx.moveTo(gx - Math.cos(q.ga) * 26 + Math.cos(q.ga + s2 * 2.4) * 12, gy - Math.sin(q.ga) * 26 + Math.sin(q.ga + s2 * 2.4) * 12);
          ctx.lineTo(gx - Math.cos(q.ga) * 26, gy - Math.sin(q.ga) * 26);
        }
        ctx.stroke();
      } else if (q.k === 'vine') {
        // a thorned vine lying along the sweep
        const L = q.len, c = Math.cos(q.a), sn = Math.sin(q.a);
        ctx.globalAlpha = q.ghost ? 0.55 : 1;
        ctx.strokeStyle = '#2c4a22';
        ctx.lineWidth = 13;
        ctx.beginPath();
        ctx.moveTo(q.x + c * b.r * 0.6, q.y + sn * b.r * 0.6);
        const wob = Math.sin(t * 9) * 10;
        ctx.quadraticCurveTo(q.x + c * L * 0.5 - sn * wob, q.y + sn * L * 0.5 + c * wob, q.x + c * L, q.y + sn * L);
        ctx.stroke();
        ctx.strokeStyle = '#5f8a3a';
        ctx.lineWidth = 5;
        ctx.stroke();
        ctx.strokeStyle = '#e8d8b0';
        ctx.lineWidth = 2;
        ctx.beginPath();
        for (let d = b.r + 20; d < L; d += 26) {
          const x = q.x + c * d, y = q.y + sn * d, s2 = (d / 26) % 2 < 1 ? 1 : -1;
          ctx.moveTo(x - sn * 5 * s2, y + c * 5 * s2);
          ctx.lineTo(x - sn * 13 * s2 + c * 5, y + c * 13 * s2 + sn * 5);
        }
        ctx.stroke();
        ctx.globalAlpha = 1;
      } else if (q.k === 'pod') {
        // a seed pod in flight: its shadow on the floor and the pod above it
        ctx.fillStyle = 'rgba(0,0,0,0.3)';
        ctx.beginPath();
        ctx.ellipse(q.x, q.y, 12, 6, 0, 0, TAU);
        ctx.fill();
        const y = q.y - q.h;
        ctx.fillStyle = '#6a4a2a';
        ctx.beginPath();
        ctx.ellipse(q.x, y, 11, 14, Math.sin(t * 8) * 0.4, 0, TAU);
        ctx.fill();
        ctx.fillStyle = G.hexA(q.col, 0.9);
        ctx.beginPath();
        ctx.ellipse(q.x, y + 2, 5, 9, Math.sin(t * 8) * 0.4, 0, TAU);
        ctx.fill();
      } else if (q.k === 'mirror' || q.k === 'shard') {
        // a standing glass pane: a tall quad over its foot, with a glint
        const h = (q.k === 'mirror' ? 64 : 34) * (0.2 + 0.8 * p), w = q.k === 'mirror' ? 22 : 14;
        const nx = -Math.sin(q.a) * w, ny = Math.cos(q.a) * w * 0.5;
        ctx.fillStyle = 'rgba(0,0,0,0.25)';
        ctx.beginPath();
        ctx.ellipse(q.x, q.y, w * 1.1, w * 0.45, 0, 0, TAU);
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(q.x - nx, q.y - ny);
        ctx.lineTo(q.x + nx, q.y + ny);
        ctx.lineTo(q.x + nx * 0.8, q.y + ny - h);
        ctx.lineTo(q.x - nx * 0.8, q.y - ny - h * 0.9);
        ctx.closePath();
        ctx.fillStyle = G.hexA(q.hot ? '#ffffff' : '#d8e8ff', 0.35 + 0.4 * (q.hot || 0));
        ctx.fill();
        ctx.strokeStyle = G.hexA(col, 0.9);
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.strokeStyle = 'rgba(255,255,255,0.8)';
        ctx.beginPath();
        ctx.moveTo(q.x - nx * 0.3, q.y - ny * 0.3 - h * 0.25);
        ctx.lineTo(q.x + nx * 0.1, q.y + ny * 0.1 - h * 0.7);
        ctx.stroke();
      } else if (q.k === 'ripple') {
        // sand heaving over it as it moves underground
        for (let i = 0; i < 3; i++) {
          const k = (t * 1.6 + i / 3) % 1;
          ctx.strokeStyle = `rgba(240,200,130,${0.55 * (1 - k)})`;
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.ellipse(q.x, q.y, 18 + 46 * k, (18 + 46 * k) * 0.55, 0, 0, TAU);
          ctx.stroke();
        }
        ctx.fillStyle = 'rgba(90,60,30,0.45)';
        ctx.beginPath();
        ctx.ellipse(q.x, q.y, 26, 13, 0, 0, TAU);
        ctx.fill();
      } else if (q.k === 'dial') {
        ctx.strokeStyle = G.hexA(col, q.on ? 0.25 : 0.2 + 0.35 * p);
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(q.x, q.y, q.R * (q.on ? 1 : 0.6 + 0.4 * p), 0, TAU);
        ctx.stroke();
        ctx.lineWidth = 4;
        ctx.beginPath();
        for (let k = 0; k < 12; k++) {
          const a = (k * TAU) / 12, R = q.R * (q.on ? 1 : 0.6 + 0.4 * p);
          ctx.moveTo(q.x + Math.cos(a) * R, q.y + Math.sin(a) * R);
          ctx.lineTo(q.x + Math.cos(a) * (R - (k % 3 ? 10 : 22)), q.y + Math.sin(a) * (R - (k % 3 ? 10 : 22)));
        }
        ctx.stroke();
      } else if (q.k === 'hand') {
        const c = Math.cos(q.a), sn = Math.sin(q.a), L = q.len;
        const seg = (d0, d1, wdt, st) => {
          ctx.strokeStyle = st;
          ctx.lineWidth = wdt;
          ctx.beginPath();
          ctx.moveTo(q.x + c * d0, q.y + sn * d0);
          ctx.lineTo(q.x + c * d1, q.y + sn * d1);
          ctx.stroke();
        };
        // a dark edge, then a bright core: readable on the dark blue floor
        const lw = q.on ? 14 : 8 + 6 * p, core = q.on ? '#ffe9a8' : G.hexA(col, 0.5 + 0.5 * p);
        for (const [wd, st] of [[lw + 6, 'rgba(20,10,30,0.55)'], [lw, q.on ? '#c89a4a' : G.hexA(col, 0.35 + 0.4 * p)], [lw * 0.35, core]]) {
          seg(b.r, Math.min(L, q.g0), wd, st);
          if (L > q.g1) seg(q.g1, L, wd, st);
        }
        // the gap is marked with two pale ticks
        ctx.strokeStyle = G.hexA(C.pale, 0.6 + 0.4 * (0.5 + 0.5 * Math.sin(t * 10)));
        ctx.lineWidth = 3;
        ctx.beginPath();
        for (const d of [q.g0, q.g1]) {
          if (d > L) continue;
          ctx.moveTo(q.x + c * d - sn * 14, q.y + sn * d + c * 14);
          ctx.lineTo(q.x + c * d + sn * 14, q.y + sn * d - c * 14);
        }
        ctx.stroke();
      } else if (q.k === 'bell') {
        // rings spreading from the bell (the wind-up and the moment it is about to ring)
        for (let i = 0; i < 3; i++) {
          const k = (p * 2 + i / 3) % 1;
          ctx.strokeStyle = G.hexA(col, (q.ring ? 0.7 : 0.45) * (1 - k) * (0.4 + 0.6 * p));
          ctx.lineWidth = q.ring ? 5 : 3;
          ctx.beginPath();
          ctx.ellipse(q.x, q.y, b.r * (1 + 2.5 * k), b.r * (1 + 2.5 * k) * 0.6, 0, 0, TAU);
          ctx.stroke();
        }
      } else if (q.k === 'frost') {
        // stopped bullets: a pale ring round each, flashing just before they go again
        ctx.strokeStyle = G.hexA(col, q.warn ? 0.5 + 0.5 * pulse : 0.45);
        ctx.lineWidth = 2;
        ctx.beginPath();
        let n = 0;
        for (const u of q.list) {
          if (!u.frz0 || u.life <= 0 || n++ > 220) continue;
          ctx.moveTo(u.x + u.r + 5, u.y);
          ctx.arc(u.x, u.y, u.r + 5, 0, TAU);
        }
        ctx.stroke();
      } else if (q.k === 'ghost') {
        // where it stood last time: a pale outline of its cabinet and a clock running backwards
        ctx.globalAlpha = 0.25 + 0.45 * p;
        ctx.strokeStyle = col;
        ctx.lineWidth = 3;
        ctx.strokeRect(q.x - q.r * 0.7, q.y - q.r * 2.6, q.r * 1.4, q.r * 2.2);
        ctx.beginPath();
        ctx.arc(q.x, q.y - q.r * 1.7, q.r * 0.45, 0, TAU);
        ctx.moveTo(q.x, q.y - q.r * 1.7);
        ctx.lineTo(q.x + Math.cos(-t * 8) * q.r * 0.38, q.y - q.r * 1.7 + Math.sin(-t * 8) * q.r * 0.38);
        ctx.stroke();
        ctx.globalAlpha = 1;
      } else if (q.k === 'marks') {
        // hour marks round the players, drawn as clock ticks (bars pointing at the centre, never
        // round dots that could be mistaken for shots); the next to strike are longer and glow
        q.m.forEach((m, k) => {
          if (!m.ok) return;
          const L = q.lit[k] || 0, a = Math.atan2(q.y - m.y, q.x - m.x), c = Math.cos(a), sn = Math.sin(a);
          const len = (18 + 22 * L) * (0.4 + 0.6 * p), wd = 5 + 4 * L;
          const bar = (w2, st) => {
            ctx.strokeStyle = st;
            ctx.lineWidth = w2;
            ctx.beginPath();
            ctx.moveTo(m.x - c * 6, m.y - sn * 6);
            ctx.lineTo(m.x + c * len, m.y + sn * len);
            ctx.stroke();
          };
          bar(wd + 5, 'rgba(20,10,30,0.6)');
          bar(wd, G.hexA(col, 0.45 + 0.55 * Math.max(p * 0.6, L)));
          if (L) bar(wd * 0.4, '#ffffff');
        });
      }
    }
    ctx.restore();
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
    if (b.sig && b.sig.length) drawSig(ctx, b);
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
    shotMul: 1.25,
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
    // Shared patterns: aimed fans (phase 1) and sprouting minions (phase 2). The rest is hers.
    phases: [
      [
        whip({ n: 1, reach: 380, sweep: 2.3, wind: 0.95, back: 0.55, dur: 0.95, step: 20, r: 9, col: C.orange }),
        roots({ n: 3, spread: 0.42, len: 760, speed: 300, step: 30, life: 2.6, wind: 0.8, r: 9, col: C.gold }),
        fans({ count: 3, n: 6, step: 0.18, speed: 175, r: 8, col: C.orange, gap: 0.6 }),
        pods({ n: 3, gap: 0.45, fly: 0.95, near: [100, 160], ring: 12, gapN: 3, speed: 150, r: 8, col: C.pink, podCol: C.gold }),
      ],
      [
        whip({ n: 2, reach: 400, sweep: 2.4, wind: 0.85, back: 0.6, dur: 0.85, step: 20, r: 9, col: C.orange }),
        strangle({ R0: 340, R1: 120, spacing: 19, gw: 0.6, wind: 1.1, dur: 2.6, r: 9, col: C.ember }),
        roots({ n: 5, spread: 0.36, len: 800, speed: 320, step: 30, life: 2.4, wind: 0.75, r: 9, col: C.gold }),
        summon({ types: ['sporeling'], n: 2, cap: 2, capCoop: 3, col: C.pink }),
        pods({ n: 5, gap: 0.38, fly: 0.9, near: [100, 160], ring: 14, gapN: 3, speed: 155, r: 8, col: C.pink, podCol: C.gold }),
      ],
    ],
  };

  G.BOSSES[0] = {
    name: 'THE THORNMOTHER', title: 'Root of the Verdant Wreck', hp: 3700, r: 44,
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
    // Shared patterns: aimed fans (phase 1) and called-up minions (phase 2). The rest is its own.
    phases: [
      [
        beam({ mirrors: 2, count: 1, wind: 1.1, on: 0.8, step: 18, r: 8, col: C.magenta }),
        fans({ count: 4, n: 7, step: 0.16, speed: 195, r: 7, col: C.magenta, gap: 0.5, alt: 0.65 }),
        burrow({ dives: 1, sink: 0.5, travel: 0.9, warn: 0.75, ring: 22, gapN: 4, speed: 150, r: 8, col: C.ember }),
        shed({ n: 6, R: 130, peel: 0.6, hang: 1.3, frag: 3, fstep: 0.28, speed: 180, r: 7, col: C.violet }),
      ],
      [
        refract({ beams: 3, spread: 0.55, sweep: 1.1, reach: 900, wind: 1.1, dur: 1.8, step: 18, r: 8, col: C.ember }),
        burrow({ dives: 2, sink: 0.45, travel: 0.8, warn: 0.65, ring: 24, gapN: 4, speed: 155, r: 8, col: C.ember }),
        beam({ mirrors: 3, count: 2, wind: 1.0, on: 0.75, step: 18, r: 8, col: C.magenta }),
        summon({ types: ['shardcaster', 'prism'], n: 2, cap: 2, capCoop: 3, col: C.magenta }),
        shed({ n: 8, R: 140, peel: 0.55, hang: 1.1, frag: 4, fstep: 0.24, speed: 185, r: 7, col: C.violet }),
      ],
    ],
  };
  G.BOSSES[1] = {
    name: 'GLASS LEVIATHAN', title: 'Tyrant of the Glass Expanse', hp: 6000, r: 46,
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
      // burrowing: it sinks into the sand and, while under, only its ripple shows
      const sk = b.sink || 0;
      const g = easeBack(clamp(ik0 * 1.1, 0, 1)) * (1 - 0.8 * clamp((dk - 0.5) / 0.5, 0, 1)) * (1 - 0.97 * sk);
      drawBossTele(ctx, b);
      if (b.under) return;
      if (ph >= 1) arena(ctx, b, 'crack', clamp(b.phaseAge || 1, 0, 1), P.glow, an.t);
      shadow(ctx, b, r * 1.9 * Math.min(1, 0.3 + g), 0);
      chargeRing(ctx, b, r * 1.6, Math.max(w, coil), P.glow, an.t);
      const jt = tremble(b, Math.max(w * 0.6, coil, dk * 0.8), 2);
      ctx.save();
      ctx.translate(jt.x, jt.y);
      bodyXf(ctx, b, g, (1 - clamp((dk - 0.8) / 0.2, 0, 1)) * (1 - 0.7 * sk));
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
      halo(ctx, P.glow, b.x, b.y - hz, r * (1.2 + 1.4 * open), (0.25 + 0.4 * open) * (1 - sk));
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
    shotMul: 1.75,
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
    record: true, // remembers each volley for the replay move
    // Shared patterns: homing orbs and called-up minions. The rest is its own.
    phases: [
      [
        hands({ hands: [{ len: 420, w: 1.25, gap: [0.5, 0.68] }], wind: 1.1, dur: 5.2, step: 18, r: 8, col: C.gold }),
        homing({ count: 2, n: 3, gap: 1.0, speed: 115, r: 12, col: C.magenta, home: 1.8, homeT: 1.6 }),
        bell({ wind: 0.6, fly: 0.7, hold: 1.4, mul: 1.15, ring: { n: 26, speed: 120, r: 8, col: C.magenta } }),
        replay({ wind: 0.9, col: C.pale }),
      ],
      [
        hands({ hands: [{ len: 440, w: 1.3, gap: [0.52, 0.68] }, { len: 260, w: -0.8, gap: [0.42, 0.66] }], wind: 1.1, dur: 5.0, step: 18, r: 8, col: C.gold }),
        bell({ wind: 0.55, fly: 0.65, hold: 1.4, mul: 1.2, ring: { n: 28, speed: 125, r: 8, col: C.magenta }, fan: { n: 5, step: 0.2, speed: 170, r: 8, col: C.magenta } }),
        replay({ wind: 0.85, col: C.pale }),
        summon({ types: ['lurewisp', 'gyre'], n: 2, cap: 2, capCoop: 3, per: { gyre: 1 }, col: C.magenta }),
        homing({ count: 2, n: 3, gap: 1.0, speed: 120, r: 12, col: C.magenta, home: 1.8, homeT: 1.6 }),
        replay({ wind: 0.85, col: C.pale }),
      ],
      [
        // the last phase does one thing at a time: no minions or leftovers during the strikes,
        // the replay only once they are done, homing orbs only with the hand, one colour per move
        strikes({ R: 300, rounds: 2, wind: 1.0, iv: 0.14, burst: 3, speed: 290, r: 10, col: C.pale, clear: true }),
        replay({ wind: 0.8, col: C.pale, calm: true }),
        bell({ wind: 0.5, fly: 0.6, hold: 1.3, mul: 1.2, ring: { n: 22, speed: 125, r: 8, col: C.pink } }),
        par(
          hands({ hands: [{ len: 400, w: 1.5, gap: [0.5, 0.68] }], wind: 1.0, dur: 4.4, step: 18, r: 8, col: C.gold }),
          homing({ count: 1, n: 2, gap: 1.4, speed: 110, r: 12, col: C.gold, home: 1.8, homeT: 1.5, spread: 1.3 })
        ),
      ],
    ],
  };
  G.BOSSES[2] = {
    name: 'THE RECURRENT', title: 'That Which Was Always Here', hp: 9200, r: 48,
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

  // ==================================================================
  // BOSS 3 — THE FOREMAN (place 3, the Cold Shift)
  // The hall's old works crane, lowered down from the roof rails on its own
  // cable: tracked chassis, a cab with one cold work lamp, a lattice boom with
  // a wrecking hook, a counterweight with worn hazard stripes. Nobody told him
  // the shift was over, so he keeps everyone working. Wind-up: the boom lifts,
  // the lamp turns warm and the tracks dig in. Phase 2 (OVERTIME): a warning
  // beacon spins on the cab. Phase 3: the cab glass is cracked, sparks fly.
  // ==================================================================

  // Wrecking hook: a heavy ball on the hook swings back and forth like a pendulum along a marked
  // lane through the players. Step out of the lane. Later phases throw a few bolts off each end.
  // Options: passes, half, R, wind, period, fling, col.
  const hookM = (o) => Object.assign(hookF(o), { label: 'hook' });
  function hookF(o) {
    return (b, dt, s, rate) => {
      lock(b, dt);
      if (s.ph == null) {
        s.ph = 'wind';
        s.pt = 0;
        s.k = 0;
        s.wind = windOf(o, rate);
        const c = playersCenter(), a = Math.atan2(c.y - b.y, c.x - b.x) + Math.PI / 2 + rnd(-0.35, 0.35);
        const A0 = inside(c.x - Math.cos(a) * o.half, c.y - Math.sin(a) * o.half, o.R + 10), B0 = inside(c.x + Math.cos(a) * o.half, c.y + Math.sin(a) * o.half, o.R + 10);
        s.ax = A0.x; s.ay = A0.y; s.bx = B0.x; s.by = B0.y;
      }
      s.pt += dt;
      const lane = [[s.ax, s.ay], [s.bx, s.by]];
      if (s.ph === 'wind') {
        b.windUp = true;
        A(b).auxT = 1;
        sig(b, { k: 'lines', pts: lane, w: o.R + 8, p: s.pt / s.wind, col: o.col });
        sig(b, { k: 'hookball', x: s.ax, y: s.ay, R: o.R, col: o.col, ghost: 1 });
        if (s.pt >= s.wind) {
          s.ph = 'go';
          s.pt = 0;
          G.shake(4);
          kick(b, 1.0);
        }
        return false;
      }
      A(b).auxT = 0.6;
      const per = o.period / Math.sqrt(rate), u = s.pt / per;
      if (u >= s.k + 1) {
        // one pass done: the hook stops at the end of the lane
        s.k++;
        const ex = s.k % 2 ? s.bx : s.ax, ey = s.k % 2 ? s.by : s.ay;
        if (o.fling) for (const p of livePlayers()) if (room(o.fling)) G.fan(ex, ey, Math.atan2(p.y - ey, p.x - ex), o.fling, 0.22, 170, 8, o.col);
        G.shake(2);
        if (s.k >= o.passes) return true;
      }
      const f = u - Math.floor(u), e = (1 - Math.cos(Math.PI * f)) / 2, t = Math.floor(u) % 2 ? 1 - e : e;
      const x = lerp(s.ax, s.bx, t), y = lerp(s.ay, s.by, t);
      flash1(x, y, o.R, o.col, dt);
      sig(b, { k: 'lines', pts: lane, w: o.R + 8, p: 1, col: o.col, on: 1 });
      sig(b, { k: 'hookball', x, y, R: o.R, col: o.col });
      return false;
    };
  }

  // Crates: crates are let down onto marked squares close to each player; each lands with a thud
  // (the square hurts for an instant) and bursts four ways. Options: n, gap, fall, half, burst, speed, r, col.
  const crates = (o) => Object.assign(cratesF(o), { label: 'crates' });
  function cratesF(o) {
    return (b, dt, s, rate) => {
      if (s.ph == null) {
        s.ph = 'wind';
        s.wind = o.fall + 0.2; // until the first crate lands
        s.dn = 0; // crates let down so far
        s.i = 0; // crates landed after the first (the sound hook counts these)
        s.f = 0.2;
        s.list = [];
        const np = livePlayers().length;
        s.n = np > 1 ? Math.ceil(o.n * 0.7) * np : o.n;
      }
      A(b).auxT = 0.7;
      s.f -= dt;
      if (s.dn < s.n && s.f <= 0) {
        s.f += o.gap / rate / Math.sqrt(livePlayers().length);
        const ps = livePlayers(), p = ps[s.dn % ps.length];
        let q = null;
        for (let i = 0; i < 12 && !q; i++) {
          const a = Math.random() * TAU, d = rnd(10, 70);
          const c = inside(p.x + Math.cos(a) * d, p.y + Math.sin(a) * d, o.half + 6);
          if (!G.inObstacle(c.x, c.y, o.half * 0.8)) q = c;
        }
        if (q) s.list.push({ x: q.x, y: q.y, t: 0 });
        s.dn++;
        kick(b, 0.4);
      }
      const fall = o.fall / Math.sqrt(rate);
      let busy = s.dn < s.n;
      for (const c of s.list) {
        if (c.done) continue;
        busy = true;
        c.t += dt;
        const k = clamp(c.t / fall, 0, 1);
        b.windUp = b.windUp || s.ph === 'wind';
        sig(b, { k: 'square', x: c.x, y: c.y, h: o.half, p: k, col: o.col });
        sig(b, { k: 'crate', x: c.x, y: c.y, h: o.half * 0.8, z: (1 - k) * (1 - k) * 420, col: o.col });
        if (k >= 1) {
          c.done = true;
          if (s.ph === 'wind') s.ph = 'go';
          else s.i++;
          // the square hurts for an instant (a grid of one-frame shots), then bursts
          for (let gx = -1; gx <= 1; gx++) for (let gy = -1; gy <= 1; gy++) flash1(c.x + gx * o.half * 0.62, c.y + gy * o.half * 0.62, o.half * 0.45, o.col, 1 / 60);
          if (room(o.burst)) for (let j = 0; j < o.burst; j++) G.eShot(c.x, c.y, Math.PI / 4 + (j * TAU) / o.burst, o.speed, o.r, o.col);
          G.particles(c.x, c.y, 16, COLD.frost, 200, 0.5, 3);
          G.shake(3);
        }
      }
      return !busy;
    };
  }

  // Belt: lanes of loose bolts run across the room like conveyors, in groups with gaps.
  // The lanes are marked first. Options: lanes, wind, dur, speed, groupN, spacing, groupGap, r, col,
  // fan (aimed handfuls while the belts run: every, n, step, speed, r, col).
  const belt = (o) => Object.assign(beltF(o), { label: 'belt' });
  function beltF(o) {
    return (b, dt, s, rate) => {
      if (s.ph == null) {
        s.ph = 'wind';
        s.pt = 0;
        s.i = 0;
        s.wind = windOf(o, rate);
        const c = playersCenter(), hor = Math.random() < 0.5, sh = rnd(-40, 40);
        s.lanes = [];
        for (let i = 0; i < o.lanes; i++) {
          const off = (i - (o.lanes - 1) / 2) * 150 + sh, dir = i % 2 ? -1 : 1;
          if (hor) {
            const y = clamp(c.y + off, G.T + 30, G.H - G.T - 30);
            s.lanes.push({ x0: dir > 0 ? G.T + 14 : G.W - G.T - 14, y0: y, a: dir > 0 ? 0 : Math.PI, len: G.W - 2 * G.T - 28, f: 0.1 + i * 0.25, n: 0 });
          } else {
            const x = clamp(c.x + off, G.T + 30, G.W - G.T - 30);
            s.lanes.push({ x0: x, y0: dir > 0 ? G.T + 14 : G.H - G.T - 14, a: dir > 0 ? Math.PI / 2 : -Math.PI / 2, len: G.H - 2 * G.T - 28, f: 0.1 + i * 0.25, n: 0 });
          }
        }
      }
      s.pt += dt;
      const pts = (ln) => [[ln.x0, ln.y0], [ln.x0 + Math.cos(ln.a) * ln.len, ln.y0 + Math.sin(ln.a) * ln.len]];
      if (s.ph === 'wind') {
        b.windUp = true;
        A(b).auxT = 0.8;
        for (const ln of s.lanes) sig(b, { k: 'lines', pts: pts(ln), w: o.r + 10, p: s.pt / s.wind, col: o.col, belt: ln.a });
        if (s.pt >= s.wind) {
          s.ph = 'go';
          s.pt = 0;
          kick(b, 0.9);
        }
        return false;
      }
      A(b).auxT = 0.3;
      if (o.fan && s.pt <= o.dur) {
        // while the belts run he throws a handful of bolts at each player now and then
        s.ff = (s.ff == null ? 0.4 : s.ff) - dt;
        if (s.ff <= 0) {
          s.ff += o.fan.every / rate;
          for (const p of livePlayers()) if (room(o.fan.n)) G.fan(b.x, b.y, Math.atan2(p.y - b.y, p.x - b.x), o.fan.n, o.fan.step, o.fan.speed, o.fan.r, o.fan.col);
          kick(b, 0.4);
        }
      }
      const sp = o.speed;
      for (const ln of s.lanes) {
        sig(b, { k: 'lines', pts: pts(ln), w: o.r + 10, p: 1, col: o.col, on: 1, belt: ln.a });
        if (s.pt > o.dur) continue;
        ln.f -= dt;
        if (ln.f <= 0) {
          ln.n++;
          const endOfGroup = ln.n % o.groupN === 0;
          ln.f += (endOfGroup ? o.groupGap : o.spacing) / sp;
          if (room(1)) G.eShot(ln.x0, ln.y0, ln.a, sp, o.r, o.col, { life: ln.len / sp + 0.3 });
          if (ln.n % o.groupN === 1) s.i++;
        }
      }
      return s.pt > o.dur;
    };
  }

  // Magnet: the magnet on the hook switches on and scrap on a marked ring round him is pulled in
  // towards him, with one wide gap that is the way out. With rings: 2 a second ring follows
  // just behind the first, through the same gap. Options: R, n, gw, wind, speed, r, col, rings.
  const magnet = (o) => Object.assign(magnetF(o), { label: 'magnet' });
  function magnetF(o) {
    return (b, dt, s, rate) => {
      lock(b, dt);
      // first let the shots already in the air clear a little (up to 1.2 s), so the ring stands alone
      if (s.ph == null && (s.wt = (s.wt || 0) + dt) < 1.2 && G.ebul.filter((u) => !u.kin && onView(u.x, u.y, 0)).length > 14) return false;
      if (s.ph == null) {
        s.ph = 'wind';
        s.pt = 0;
        s.wind = windOf(o, rate);
        const c = playersCenter();
        s.ga = Math.atan2(c.y - b.y, c.x - b.x) + rnd(-0.6, 0.6);
        s.cx = b.x;
        s.cy = b.y;
        const rings = o.rings || 1;
        for (let k = 0; k < rings; k++) {
          const R = o.R + k * 70, n = o.n + k * 4;
          for (let i = 0; i < n; i++) {
            const a = s.ga + o.gw / 2 + ((i + 0.5) * (TAU - o.gw)) / n;
            const x = b.x + Math.cos(a) * R, y = b.y + Math.sin(a) * R;
            if (x < G.T + 8 || x > G.W - G.T - 8 || y < G.T + 8 || y > G.H - G.T - 8 || G.inObstacle(x, y, 4) || nearestPlayerDist(x, y) < 50 || !room(1)) continue;
            G.eShot(x, y, a + Math.PI, o.speed, o.r, o.col, { delay: s.wind, life: (R - b.r * 0.8) / (o.speed * ((G.run && G.run.diff && G.run.diff.bspd) || 1)) });
          }
        }
      }
      s.pt += dt;
      if (s.ph === 'wind') {
        b.windUp = true;
        A(b).auxT = 1;
        sig(b, { k: 'ring', x: s.cx, y: s.cy, R: o.R, R1: b.r * 1.3, ga: s.ga, gw: o.gw, p: s.pt / s.wind, col: o.col });
        if (s.pt >= s.wind) {
          s.ph = 'go';
          s.pt = 0;
          G.shake(3);
          kick(b, 1.1);
        }
        return false;
      }
      A(b).auxT = 1;
      sig(b, { k: 'ring', x: s.cx, y: s.cy, R: Math.max(b.r * 1.3, o.R - s.pt * o.speed), R1: b.r * 1.3, ga: s.ga, gw: o.gw, p: 1, col: o.col, on: 1 });
      return s.pt > (o.R + 70 * ((o.rings || 1) - 1)) / o.speed;
    };
  }

  // Press line (last phase): a row of marked squares slams one after another, marching from him
  // towards each player. Each square fills in until its own slam, so the beat can be read; a blind
  // dash along the row lands in the next square. Options: count, step, half, iv, wind, spread, side, speed, r, col.
  const presses = (o) => Object.assign(pressesF(o), { label: 'presses' });
  function pressesF(o) {
    return (b, dt, s, rate) => {
      lock(b, dt);
      if (s.ph == null) {
        s.ph = 'wind';
        s.pt = 0;
        s.i = 0;
        s.wind = windOf(o, rate);
        const iv = o.iv / Math.min(rate, 1.3);
        s.sq = [];
        const ps = livePlayers(), dirs = [];
        if (ps.length > 1) for (const p of ps) dirs.push(Math.atan2(p.y - b.y, p.x - b.x));
        else {
          const a = aimAt(b, ps[0] || playersCenter());
          dirs.push(a);
          if (o.spread) dirs.push(a + o.spread * (Math.random() < 0.5 ? 1 : -1));
        }
        for (const a of dirs) {
          for (let j = 0; j < o.count; j++) {
            const d = b.r + 80 + j * o.step, x = b.x + Math.cos(a) * d, y = b.y + Math.sin(a) * d;
            if (x < G.T + o.half || x > G.W - G.T - o.half || y < G.T + o.half || y > G.H - G.T - o.half) break;
            if (G.inObstacle(x, y, o.half * 0.6)) continue;
            s.sq.push({ x, y, a, j, at: s.wind + j * iv });
          }
        }
        s.end = s.wind + o.count * iv + 0.25;
      }
      s.pt += dt;
      if (s.ph === 'wind') {
        b.windUp = true;
        if (s.pt >= s.wind) {
          s.ph = 'go';
          kick(b, 1.2);
        }
      }
      A(b).auxT = 1;
      for (const q of s.sq) {
        if (q.done) continue;
        sig(b, { k: 'square', x: q.x, y: q.y, h: o.half, p: clamp(s.pt / q.at, 0, 1), col: o.col });
        if (s.pt >= q.at) {
          q.done = true;
          if (q.j > 0 && q.j > (s.lastJ == null ? -1 : s.lastJ)) s.i++;
          s.lastJ = Math.max(s.lastJ == null ? -1 : s.lastJ, q.j);
          for (let gx = -1; gx <= 1; gx++) for (let gy = -1; gy <= 1; gy++) flash1(q.x + gx * o.half * 0.62, q.y + gy * o.half * 0.62, o.half * 0.45, o.col, 1 / 60);
          if (o.side && room(2)) for (const sd of [-1, 1]) G.eShot(q.x, q.y, q.a + (sd * Math.PI) / 2, o.speed, o.r, o.col);
          G.particles(q.x, q.y, 10, COLD.frost, 180, 0.4, 3);
          G.shake(2.5);
        }
      }
      return s.pt >= s.end;
    };
  }

  // The Foreman's own warning shapes, drawn by drawSig: marked squares, falling crates, the hook.
  const COLD_SIG = {
    square(ctx, q, b, p, t, col) {
      const h = q.h, pulse = 0.75 + 0.25 * Math.sin(t * 18);
      ctx.fillStyle = G.hexA(col, (0.06 + 0.22 * p) * pulse);
      ctx.fillRect(q.x - h * p, q.y - h * p, 2 * h * p, 2 * h * p);
      ctx.strokeStyle = G.hexA(col, 0.45 + 0.5 * p);
      ctx.lineWidth = 2 + 2 * p;
      ctx.strokeRect(q.x - h, q.y - h, 2 * h, 2 * h);
      // hazard corners
      ctx.lineWidth = 3;
      ctx.beginPath();
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        ctx.moveTo(q.x + sx * (h + 8), q.y + sy * (h - 6));
        ctx.lineTo(q.x + sx * (h + 8), q.y + sy * (h + 8));
        ctx.lineTo(q.x + sx * (h - 6), q.y + sy * (h + 8));
      }
      ctx.stroke();
    },
    crate(ctx, q) {
      // a crate coming down on its sling: the shadow sharpens as it nears the floor
      const k = clamp(1 - q.z / 420, 0, 1), h = q.h;
      ctx.fillStyle = `rgba(0,0,0,${(0.15 + 0.3 * k).toFixed(3)})`;
      ctx.fillRect(q.x - h * (0.6 + 0.4 * k), q.y - h * (0.35 + 0.25 * k), 2 * h * (0.6 + 0.4 * k), 2 * h * (0.35 + 0.25 * k));
      const y = q.y - q.z - h * 0.6;
      ctx.strokeStyle = 'rgba(30,26,24,0.9)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(q.x - h * 0.7, y - h * 0.6);
      ctx.lineTo(q.x, y - h * 1.6 - 40);
      ctx.lineTo(q.x + h * 0.7, y - h * 0.6);
      ctx.moveTo(q.x, y - h * 1.6 - 40);
      ctx.lineTo(q.x, y - h * 1.6 - 400);
      ctx.stroke();
      ctx.fillStyle = '#6a5236';
      ctx.fillRect(q.x - h, y - h * 0.6, 2 * h, h * 1.2);
      ctx.fillStyle = '#7e6444';
      ctx.fillRect(q.x - h, y - h * 1.0, 2 * h, h * 0.4);
      ctx.strokeStyle = '#2a1e14';
      ctx.lineWidth = 2;
      ctx.strokeRect(q.x - h, y - h * 1.0, 2 * h, h * 1.6);
      ctx.beginPath();
      ctx.moveTo(q.x - h, y - h * 0.6);
      ctx.lineTo(q.x + h, y + h * 0.6);
      ctx.moveTo(q.x + h, y - h * 0.6);
      ctx.lineTo(q.x - h, y + h * 0.6);
      ctx.stroke();
    },
    hookball(ctx, q, b) {
      // the hook's cable from the boom tip, and a heavy ball under the hook
      const T = FORE.tip(b), tx = T.x, ty = b.y + (T.y - b.y) * VY - T.z; // the boom tip, as the body draws it
      const by = q.y - q.R * 0.9;
      ctx.globalAlpha = q.ghost ? 0.55 : 1;
      ctx.strokeStyle = '#1a1614';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(q.x, by - q.R);
      ctx.stroke();
      ctx.strokeStyle = '#7a7470';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.beginPath();
      ctx.ellipse(q.x, q.y + 2, q.R, q.R * 0.5, 0, 0, TAU);
      ctx.fill();
      const g = ctx.createRadialGradient(q.x - q.R * 0.35, by - q.R * 0.35, 1, q.x, by, q.R);
      g.addColorStop(0, '#8a9296');
      g.addColorStop(0.55, '#4a5256');
      g.addColorStop(1, '#1e2224');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(q.x, by, q.R, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = G.hexA(q.col, q.ghost ? 0.5 : 0.9);
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ctx.strokeStyle = '#2a2420';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(q.x, by - q.R - 6, 7, Math.PI * 0.1, Math.PI * 1.1);
      ctx.stroke();
      ctx.globalAlpha = 1;
    },
  };

  const FORE_COL = [
    { cab: '#b0893a', deck: '#4e585c', track: '#24221f', wheel: '#6c7478', boom: '#a8823a', weight: '#3e474a', glass: '#1c2a2e', lamp: COLD.lamp, glow: C.amber },
    { cab: '#b5853a', deck: '#4e585c', track: '#24221f', wheel: '#6c7478', boom: '#a8823a', weight: '#3e474a', glass: '#1c2a2e', lamp: C.amber, glow: C.orange },
    { cab: '#a87a3a', deck: '#485054', track: '#22201d', wheel: '#626a6e', boom: '#9c7836', weight: '#3a4245', glass: '#2a2a26', lamp: C.ember, glow: C.ember },
  ];
  const FORE_HOOK = { n: 5, seg: 0.28, stiff: 5, wig: 0.05, wigP: 0.05, freq: 1.5, curlP: -0.3, floor: 6 };
  const FORE = {
    thresholds: [0.66, 0.33],
    speed: 62,
    pause: 0.45,
    phaseCol: [C.amber, C.orange, C.ember],
    phaseCol2: [C.gold, C.gold, C.gold],
    phaseText: ['', 'OVERTIME', 'NOBODY CLOCKS OUT'],
    shotMul: 2.2,
    dieT: 3.0,
    enter(b) {
      G.particles(b.x, b.y, 30, COLD.frost, 240, 0.9, 3);
      G.shake(6);
    },
    anim(b, dt) {
      const an = b.an;
      // the hook hangs from the boom tip on its cable when it isn't swinging
      const tip = FORE.tip(b);
      chain(b, 0, FORE_HOOK, tip.x, tip.y, tip.z, an.face, -1.45, dt, 0, 0.4 + 0.6 * clamp(an.spd / 60, 0, 1));
      an.trk = (an.trk || 0) + (an.spd * dt) / (b.r * 0.3);
      an.beacon = (an.beacon || 0) + dt * (b.phase >= 1 ? 4 + 2 * b.phase : 0);
      an.puff = (an.puff || 0) + dt * (0.8 + 2 * an.ant);
    },
    SLEW: 0.6,
    // boom elevation and the world point of its tip
    elev(b) {
      const an = A(b), dk = dieK(b);
      return 0.2 + 0.35 * an.ant + 0.06 * Math.sin(an.t * 0.8) - 0.7 * dk * dk;
    },
    tip(b) {
      // the boom is slewed a little to his right of where he faces, so it reads from above
      const r = b.r, e = FORE.elev(b), len = r * 2.7, yo = FORE.SLEW;
      return wpt(b, r * 0.15 + Math.cos(e) * len * Math.cos(yo), Math.cos(e) * len * Math.sin(yo), r * 1.25 + Math.sin(e) * len + FORE.lift(b));
    },
    lift(b) {
      // entrance: lowered from the roof on his cable
      const k = introK(b);
      return (1 - easeBack(clamp(k * 1.05, 0, 1))) * 420;
    },
    phases: [
      [
        hookM({ passes: 2, half: 360, R: 24, wind: 1.0, period: 1.25, fling: 3, col: C.amber }),
        crates({ n: 3, gap: 0.45, fall: 0.95, half: 46, burst: 6, speed: 180, r: 9, col: C.orange }),
        belt({ lanes: 2, wind: 0.95, dur: 3.4, speed: 190, groupN: 4, spacing: 32, groupGap: 150, r: 8, col: C.amber, fan: { every: 1.5, n: 2, step: 0.3, speed: 180, r: 8, col: C.gold } }),
        fans({ count: 4, n: 6, step: 0.18, speed: 185, r: 8, col: C.amber, gap: 0.5 }),
      ],
      [
        hookM({ passes: 3, half: 380, R: 26, wind: 0.95, period: 1.15, fling: 4, col: C.amber }),
        magnet({ R: 420, n: 28, gw: 0.75, wind: 1.0, speed: 190, r: 9, col: C.orange, rings: 2 }),
        belt({ lanes: 3, wind: 0.9, dur: 3.6, speed: 200, groupN: 4, spacing: 32, groupGap: 150, r: 8, col: C.amber, fan: { every: 1.05, n: 5, step: 0.2, speed: 190, r: 8, col: C.gold } }),
        summon({ types: ['stamper'], n: 1, cap: 1, capCoop: 1, col: C.orange }),
        crates({ n: 4, gap: 0.4, fall: 0.9, half: 46, burst: 7, speed: 185, r: 9, col: C.orange }),
      ],
      [
        presses({ count: 7, step: 92, half: 42, iv: 0.22, wind: 0.95, spread: 0.55, side: 1, speed: 165, r: 8, col: C.ember }),
        hookM({ passes: 3, half: 380, R: 26, wind: 0.9, period: 1.1, fling: 4, col: C.amber }),
        magnet({ R: 420, n: 28, gw: 0.72, wind: 0.95, speed: 195, r: 9, col: C.orange, rings: 2 }),
        crates({ n: 4, gap: 0.38, fall: 0.85, half: 46, burst: 8, speed: 190, r: 9, col: C.ember }),
        belt({ lanes: 3, wind: 0.85, dur: 3.4, speed: 205, groupN: 4, spacing: 32, groupGap: 150, r: 8, col: C.amber, fan: { every: 0.95, n: 5, step: 0.2, speed: 200, r: 8, col: C.gold } }),
      ],
    ],
  };
  G.BOSSES[3] = {
    name: 'THE FOREMAN', title: 'Nobody Clocks Out', hp: 8800, r: 52,
    color: C.amber, bc: C.orange,
    init(b) { bossInit(b); },
    update(b, dt, rate) { bossUpdate(b, dt, rate, FORE); },
    draw(ctx, b) {
      const an = A(b), r = b.r, ph = Math.min(b.phase || 0, 2), P = FORE_COL[ph];
      const MCab = mat(P.cab), MDk = mat(P.deck), MTr = mat(P.track), MWh = mat(P.wheel), MBm = mat(P.boom), MWt = mat(P.weight), MGl = mat(P.glass), MPt = mat(COLD.paint), MRs = mat(COLD.rust);
      const w = b.cur ? (b.windUp ? 1 : 0.4) : an.ant, dk = dieK(b), lift = FORE.lift(b);
      drawBossTele(ctx, b);
      shadow(ctx, b, r * 1.7 * (1 - Math.min(0.5, lift / 900)), lift * 0.3);
      chargeRing(ctx, b, r * 1.5, b.windUp ? 1 : an.ant * 0.8, P.glow, an.t);
      const jt = tremble(b, Math.max(w * 0.5, dk * 0.8), 1.6);
      ctx.save();
      ctx.translate(jt.x, jt.y - 0);
      ctx.globalAlpha *= 1 - clamp((dk - 0.85) / 0.15, 0, 1);
      rig(ctx, b, an.face);
      // tracks follow the way he drives; the deck turns to face the players
      const dm = an.mv - an.face;
      const tx = L(Math.cos(dm), Math.sin(dm), 0), ty = L(-Math.sin(dm), Math.cos(dm), 0), up = L(0, 0, 1);
      for (const s of [-1, 1]) {
        const c = add3(L(0, 0, r * 0.32 + lift), ty, s * r * 0.72);
        box(c, tx, ty, up, r * 0.95, r * 0.26, r * 0.3, MTr, 0, 1.6);
        // road wheels on the outer face, turning as he drives
        for (let k = 0; k < 4; k++) {
          const p = add3(add3(c, tx, r * (-0.66 + k * 0.44)), ty, s * r * 0.28);
          ell(p, r * 0.16, r * 0.05, r * 0.16, an.face + dm, 0, MWh, { bias: 1 });
        }
        // tread cleats scroll along the top
        const cl = [];
        for (let k = 0; k < 7; k++) {
          const f = ((k / 7 + an.trk * 0.02) % 1) * 2 - 1;
          const p = add3(add3(c, tx, f * r * 0.9), up, r * 0.3);
          const q0 = add3(p, ty, -r * 0.24), q1 = add3(p, ty, r * 0.24);
          cl.push([SX(q0), SY(q0), SX(q1), SY(q1)]);
        }
        custom(DEP(c) + r * 0.4, (g) => {
          g.strokeStyle = 'rgba(90,96,98,0.8)';
          g.lineWidth = 2;
          g.beginPath();
          for (const [a0, a1, b0, b1] of cl) { g.moveTo(a0, a1); g.lineTo(b0, b1); }
          g.stroke();
        });
      }
      const ax = L(1, 0, 0), ay = L(0, 1, 0);
      // deck, turntable and counterweight with hazard stripes
      box(L(0, 0, r * 0.72 + lift), ax, ay, up, r * 0.78, r * 0.62, r * 0.12, MDk, 0, 1.6);
      ell(L(0, 0, r * 0.86 + lift), r * 0.55, r * 0.55, r * 0.08, an.face, 0, MWt);
      box(L(-0.72 * r, 0, r * 1.12 + lift), ax, ay, up, r * 0.22, r * 0.58, r * 0.28, MWt, 0, 1.6);
      for (let k = -2; k <= 2; k++) {
        const z0 = r * 1.0 + lift, x0 = -0.95 * r;
        poly([L(x0, (k * 0.22 - 0.06) * r, z0), L(x0, (k * 0.22 + 0.06) * r, z0), L(x0, (k * 0.22 + 0.14) * r, z0 + r * 0.24), L(x0, (k * 0.22 + 0.02) * r, z0 + r * 0.24)], MPt, 0.6, 0);
      }
      // the cab, its window and the work lamp
      const cabC = L(-0.05 * r, -0.28 * r, r * 1.25 + lift);
      box(cabC, ax, ay, up, r * 0.42, r * 0.34, r * 0.36, MCab, 0, 1.6);
      const wz = r * 1.32 + lift;
      poly([L(0.43 * r, -0.55 * r, wz - r * 0.12), L(0.43 * r, -0.03 * r, wz - r * 0.12), L(0.43 * r, -0.05 * r, wz + r * 0.2), L(0.43 * r, -0.53 * r, wz + r * 0.2)], MGl, 0.8, 1.2);
      if (ph >= 2) {
        const c0 = L(0.44 * r, -0.3 * r, wz + 0.05 * r), sx0 = SX(c0), sy0 = SY(c0);
        custom(DEP(c0) + 2, (g) => {
          g.strokeStyle = 'rgba(230,236,238,0.7)';
          g.lineWidth = 1;
          g.beginPath();
          for (let k = 0; k < 5; k++) { const a = k * 1.3 + 0.4; g.moveTo(sx0, sy0); g.lineTo(sx0 + Math.cos(a) * r * 0.22, sy0 + Math.sin(a) * r * 0.13); }
          g.stroke();
        });
      }
      const lampP = L(0.46 * r, -0.28 * r, r * 1.66 + lift);
      const lampC = w > 0.5 ? P.glow : P.lamp;
      // a square floodlight in a dark housing, not an eye: a flat lit pane on a bracket
      const lampOn = !(dk > 0.5 && Math.sin(an.t * 30) > 0);
      box(L(0.4 * r, -0.28 * r, r * 1.66 + lift), ax, ay, up, r * 0.07, r * 0.17, r * 0.12, MTr, 0.5, 1.2);
      poly([L(0.48 * r, -0.42 * r, r * 1.56 + lift), L(0.48 * r, -0.14 * r, r * 1.56 + lift), L(0.48 * r, -0.14 * r, r * 1.76 + lift), L(0.48 * r, -0.42 * r, r * 1.76 + lift)], mat(lampOn ? lampC : '#3a3a3a'), 1, 0);
      // exhaust stack, puffing
      const st0 = L(-0.45 * r, 0.42 * r, r * 1.0 + lift), st1 = L(-0.45 * r, 0.42 * r, r * 1.75 + lift);
      tube([st0, st1], [r * 0.14, r * 0.12], MDk, 0.5);
      for (let k = 0; k < 3; k++) {
        const f = (an.puff + k / 3) % 1;
        ell(add3(st1, L(-0.4, 0.2, 1), r * 0.9 * f), r * (0.1 + 0.25 * f), r * (0.1 + 0.25 * f), r * (0.08 + 0.2 * f), 0, 0, mat('#5a6266'), { bias: 3 + k });
      }
      // beacon on the cab roof in the later phases
      if (ph >= 1) {
        const bp = L(-0.15 * r, -0.28 * r, r * 1.66 + lift);
        ell(bp, r * 0.1, r * 0.1, r * 0.12, 0, 0, mat(C.amber), { glow: C.amber, bias: 1 });
      }
      // the lattice boom with its sheave, and the hook hanging from it
            const root = (s) => L(r * 0.15, s * r * 0.2, r * 1.25 + lift);
      const T = FORE.tip(b), To = off(T);
      for (const s of [-1, 1]) tube([root(s), add3(To, L(0, 1, 0), s * r * 0.06)], [r * 0.11, r * 0.08], MBm, 1);
      for (let k = 1; k < 6; k++) {
        const f0 = k / 6, f1 = (k - 0.5) / 6;
        const a0 = lin(root(-1), To, 1 - f0, f0), a1 = lin(root(1), To, 1 - f1, f1);
        tube([a0, a1], [r * 0.04, r * 0.04], MBm, 1.2);
      }
      ell(To, r * 0.14, r * 0.08, r * 0.14, an.face, 0, MRs, { bias: 2 });
      const swinging = b.cur && b.cur.label === 'hook' && b.as && b.as.ph === 'go';
      const c = an.ch[0];
      if (c && !swinging) {
        const pts = c.map(off);
        custom(DEP(To) + 1, (g) => {
          g.strokeStyle = '#1a1614';
          g.lineWidth = 2;
          g.beginPath();
          g.moveTo(SX(pts[0]), SY(pts[0]));
          for (const p of pts) g.lineTo(SX(p), SY(p));
          g.stroke();
        });
        const hk = pts[pts.length - 1];
        const magOn = b.cur && b.cur.label === 'magnet';
        ell(hk, r * (magOn ? 0.32 : 0.16), r * (magOn ? 0.32 : 0.16), r * (magOn ? 0.1 : 0.16), an.face, 0, magOn ? mat(P.glow) : MWh, magOn ? { glow: P.glow, bias: 3 } : { bias: 3 });
      }
      paint(ctx);
      ctx.restore();
      if (w > 0.3) halo(ctx, P.glow, SX(lampP), SY(lampP), r * (0.8 + 0.8 * w), 0.25 + 0.4 * w);
      if (ph >= 1) {
        // the beacon's sweeping light
        const bx = b.x - 0.15 * r * Math.cos(an.face) + 0.28 * r * Math.sin(an.face), byy = b.y - r * 1.66 - lift;
        halo(ctx, C.amber, bx + Math.cos(an.beacon) * r * 0.6, byy + Math.sin(an.beacon) * r * 0.2, r * 0.9, 0.35 + 0.25 * Math.sin(an.beacon * 2));
      }
      if (ph >= 2 && Math.sin(an.t * 7) > 0.85) G.particles(b.x + rnd(-1, 1) * r * 0.6, b.y - r * 0.6 - lift, 2, C.amber, 160, 0.35, 2);
      if (dk > 0) for (let k = 0; k < 3; k++) halo(ctx, C.ember, b.x + Math.cos(k * 2.1) * r * 0.7, b.y - r * (0.5 + k * 0.4), r * (0.5 + dk), dk * (0.5 + 0.5 * Math.sin(an.t * 20 + k)));
      if (lift > 1) {
        // the cable he is lowered on
        ctx.strokeStyle = 'rgba(20,18,16,0.9)';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(b.x, b.y - r * 1.9 - lift);
        ctx.lineTo(b.x, b.y - r * 1.9 - lift - 900);
        ctx.stroke();
      }
      drawSummonFx(ctx, b, P.glow);
      drawPhaseFx(ctx, b, P.glow);
      b.artH = r * 3.2 + lift;
    },
  };
})();
