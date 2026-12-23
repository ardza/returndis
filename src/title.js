// NUTS & BOLTZ — the home screen picture: after the battle. One brother's head lies torn off in the sand of some planet, his sword stands behind it
// with a strip of his scarf still on it, and a dead war machine smokes on the horizon.
//
// The still parts (src/title-art.js, made with trailer/title_shot.py) come from one camera: dusk light (A) and low sun (B) for the ground, the head
// and the sword, plus one layer for each light that still has power (two eyes, the strip in his ear) and one for the sparks at the torn neck (P).
// What moves is worked out here: the camera slides a little (near things move more than far ones), wind drives sand, smoke and the cloth,
// the power fails and comes back. With couch play on, the other brother stands on the rise behind.
// G.titleScene.draw(ctx, { x, w, h, t, dt, still, two }) returns false until the picture is ready: the caller then shows a plain dark screen.
(() => {
  'use strict';
  const G = window.G, art = G.titleArt; if (!art || !art.head) return;
  const TAU = Math.PI * 2, clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v), smooth = (a, b, v) => { v = clamp((v - a) / (b - a)); return v * v * (3 - 2 * v); };
  const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };

  // ---- load the parts
  const P = {}; let left = 0, failed = false, built = false;
  const load = (k, src) => { left++; const im = new Image(); im.onload = () => { P[k] = im; left--; }; im.onerror = () => { failed = true; }; im.src = src; };
  load('A', art.A); load('B', art.B); load('P', art.P.d); load('mate', art.mate.d); load('cloth', art.cloth.d); art.lights.forEach((l, i) => load('L' + i, l.d));
  for (const n of ['head', 'sword']) { load(n + 'M', art[n].d); load(n + 'A', art[n].A); load(n + 'B', art[n].B); }
  function build() {                                    // decoded once into canvases, so no frame has to wait for a picture
    built = true; const flat = (im) => { const c = canvas(im.naturalWidth, im.naturalHeight); c.getContext('2d').drawImage(im, 0, 0); return c; };
    for (const n of ['head', 'sword']) for (const l of 'AB') { const c = flat(P[n + l]), g = c.getContext('2d'); g.globalCompositeOperation = 'destination-in'; g.drawImage(P[n + 'M'], 0, 0); P[n + l] = c; }
    for (const k of ['A', 'B', 'P', 'mate', 'cloth', ...art.lights.map((l, i) => 'L' + i)]) P[k] = flat(P[k]);
    for (const i of [1, 2]) { const g = P['L' + i].getContext('2d'); g.globalCompositeOperation = 'multiply'; g.fillStyle = '#86beff'; g.fillRect(0, 0, 9999, 9999); g.globalCompositeOperation = 'lighter'; g.globalAlpha = 0.45; g.drawImage(P['L' + i], 0, 0); g.globalAlpha = 1; }   // a cold blue, brighter in the core
    for (const i of [1, 2]) { const c = canvas(P['L' + i].width, P['L' + i].height), g = c.getContext('2d'); g.drawImage(P['L' + i], 0, 0); g.globalCompositeOperation = 'multiply'; g.fillStyle = '#ff5a3c'; g.fillRect(0, 0, c.width, c.height); P['G' + i] = c; }   // the red that comes loose when an eye tears
  }

  // ---- smooth noise that repeats
  const N = 64, NO = new Float32Array(N * N); { let s = 7; for (let i = 0; i < N * N; i++) { s = (s * 16807) % 2147483647; NO[i] = s / 2147483647; } }
  const noise = (x, y, wx = N) => {
    const xi = Math.floor(x), yi = Math.floor(y); let fx = x - xi, fy = y - yi; fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
    const a = ((xi % wx) + wx) % wx, b = (a + 1) % wx, c = (yi & 63) * N, d = ((yi + 1) & 63) * N, p = NO[c + a], q = NO[d + a]; return p + (NO[c + b] - p) * fx + (q + (NO[d + b] - q) * fx - p - (NO[c + b] - p) * fx) * fy;
  };

  // ---- sand on the wind: long soft streaks that repeat sideways, made once
  const SW = 512, SH = 96;
  function streaks(seed, fine = 1) {
    const c = canvas(SW, SH), g = c.getContext('2d'), im = g.createImageData(SW, SH), d = im.data;
    for (let y = 0, i = 0; y < SH; y++) for (let x = 0; x < SW; x++, i += 4) {
      const v = y / SH, wob = (noise(x / 64, seed + 5, 8) - 0.5) * 9, a = noise(x / 64, (y + wob) / (7 / fine) + seed, 8), b = noise(x / 32, (y + wob) / (3.2 / fine) + seed * 3, 16), e = noise(x / 128, seed * 7 + y / 40, 4);
      const k = smooth(0.52, 1.0, a * 0.55 + b * 0.35 + e * 0.35) * smooth(0, 0.35, v) * smooth(1, 0.65, v); d[i] = 255; d[i + 1] = 186; d[i + 2] = 124; d[i + 3] = 255 * k;
    }
    g.putImageData(im, 0, 0); return c;
  }
  const ST = [streaks(1), streaks(23), streaks(9, 0.22), streaks(41, 0.3)];                 // the last two are softer: far away it is only haze
  function sheet(ctx, i, x, w, y, h, len, shift, a) {   // one low sheet of blowing sand across the whole picture
    if (a < 0.004) return; ctx.globalAlpha = a; let q = -(((-shift % len) + len) % len); for (let X = x + q; X < x + w; X += len) ctx.drawImage(ST[i], X, y, len + 0.5, h);
  }

  // ---- smoke: a few soft, uneven puffs, each one a slow life from the wreck upward
  const puffs = [0, 1, 2].map((s) => { const c = canvas(96, 96), g = c.getContext('2d'), im = g.createImageData(96, 96), d = im.data; for (let y = 0, i = 0; y < 96; y++) for (let x = 0; x < 96; x++, i += 4) { const r = Math.hypot(x - 47.5, y - 47.5) / 47.5, n = noise(x / 24 + s * 9, y / 24 + s * 5) * 0.75 + noise(x / 12 + s * 3, y / 12 + 20) * 0.25; d[i] = 34; d[i + 1] = 24; d[i + 2] = 25; d[i + 3] = 255 * smooth(1, 0.0, r + (0.5 - n) * 0.8) * smooth(1, 0.8, r); } g.putImageData(im, 0, 0); return c; });
  const soft = (r, g, b) => { const c = canvas(64, 64), k = c.getContext('2d'), q = k.createRadialGradient(32, 32, 0, 32, 32, 32); q.addColorStop(0, `rgba(${r},${g},${b},1)`); q.addColorStop(0.35, `rgba(${r},${g},${b},.38)`); q.addColorStop(1, `rgba(${r},${g},${b},0)`); k.fillStyle = q; k.fillRect(0, 0, 64, 64); return c; };
  const ember = soft(255, 120, 40), blue = soft(110, 170, 255), dust = soft(214, 142, 88);
  const FIRES = [{ x: 0.505, y: 0.300, n: 15, r: 0.030, up: 0.36, go: 0.20, s: 0.030, a: 0.34 }, { x: 0.585, y: 0.315, n: 9, r: 0.018, up: 0.24, go: 0.15, s: 0.037, a: 0.24 }];
  function smoke(ctx, W, H, gust) {
    for (const [j, f] of FIRES.entries()) {
      const fl = 0.55 + 0.45 * noise(clk * 3.1, 3 + j) * (0.7 + 0.6 * noise(clk * 9, 9 + j)); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = 0.42 * fl; const R = f.r * H * 2.6; ctx.drawImage(ember, f.x * W - R, f.y * H - R * 0.55, R * 2, R * 1.1); ctx.globalCompositeOperation = 'source-over';
      for (let i = 0; i < f.n; i++) {
        const q = clk * f.s + i / f.n, l = q % 1, id = Math.floor(q) * 13 + i * 7, e = 1 - Math.pow(1 - l, 1.5), r = (f.r + 0.085 * l) * H * (0.85 + 0.4 * ((id * 0.618) % 1));
        const x = f.x * W + (f.go * l * l + (0.5 - noise(l * 3 + id, 4)) * 0.035 * l) * W + drift * l * 0.02 * W, y = (f.y - f.up * e) * H; ctx.globalAlpha = f.a * smooth(0, 0.10, l) * smooth(1, 0.35, l);
        ctx.save(); ctx.translate(x, y); ctx.rotate(id + l * 1.3); ctx.drawImage(puffs[id % 3], -r, -r, r * 2, r * 2); ctx.restore();
      }
    }
  }

  // ---- state
  let clk = 0, drift = 0, wind = 0.4, roll = 0, flap = 0, mate = 0, sparkAt = 2.2, burst = 0, flash = 0, hop = 0, seeded = false;
  const grains = [], sparks = [], HZ = 0.262, FOOT = 0.80;             // the horizon, and where the head touches the ground (parts of the picture's height)
  const newGrain = (g, W, first) => { g.k = Math.random(); g.near = g.i < 5; g.x = first ? Math.random() * 1.2 - 0.1 : -0.08 - Math.random() * 0.25; g.y = g.near ? 0.35 + Math.random() * 0.6 : 0.42 + Math.pow(Math.random(), 0.7) * 0.55; g.v = g.near ? 0.9 + g.k * 0.5 : 0.22 + (g.y - HZ) * 0.75 + g.k * 0.12; g.s = Math.random() * 99; return g; };
  // sand that the wind lifts off the top of the helmet
  const lift = [[0.545, 0.555], [0.575, 0.445], [0.625, 0.365], [0.680, 0.325], [0.740, 0.330]], plume = [];

  // ---- he is running out of life: the eyes hold, then stutter and tear, sink to a thin line and go dark. After a while a spark at the neck jolts them on again.
  const life = { v: 0.7, open: 1, tear: 0, weak: 0.7, cut: [], next: 0 };
  const HOLD = 0, FAIL = 1, SINK = 2, DARK = 3, WAKE = 4; let mode = HOLD, left2 = 5;
  function dying(dt) {                                  // returns true at the moment the spark has to come
    left2 -= dt; let spark = false; const n = noise(clk * 11, 83), slow = noise(clk * 0.8, 84);
    if (left2 <= 0) { mode = (mode + 1) % 5; left2 = [4 + Math.random() * 4, 2.6 + Math.random() * 1.4, 0.9, 1.3 + Math.random() * 1.1, 0.9][mode]; if (mode === WAKE) spark = true; if (mode === HOLD) life.weak = 0.35 + Math.random() * 0.5; }
    let v, open = 1, tear = 0;
    if (mode === HOLD) { v = 0.60 + 0.16 * slow; tear = noise(clk * 0.9, 90) > 0.70 ? 0.35 : 0; if (tear && n > 0.6) v *= 0.55; }
    else if (mode === FAIL) { const q = 1 - left2 / 4; tear = 0.45 + 0.55 * q; v = (n > 0.30 + 0.28 * q ? 0.85 - 0.35 * q : 0.10) * (0.8 + 0.3 * slow); open = n > 0.62 ? 0.55 : 1; }
    else if (mode === SINK) { const q = clamp(1 - left2 / 0.9); v = 0.75 * (1 - q * q) + (q > 0.55 && q < 0.75 ? 0.25 : 0); open = Math.max(0.05, 1 - q * 1.35); tear = 0.25 * (1 - q); }
    else if (mode === DARK) { v = 0; open = 0.05; }
    else { const q = 1 - left2 / 0.9; v = q < 0.12 ? 1 : q < 0.24 ? 0.05 : q < 0.34 ? 0.8 : q < 0.52 ? 0.12 : 0.65 * q; open = smooth(0.05, 0.6, q) * 0.9 + 0.1; tear = 1 - q; }
    const quick = 1 - Math.exp(-dt * 38); life.v += (v - life.v) * quick; life.open += (open - life.open) * quick; life.tear = tear;
    if ((life.next -= dt) <= 0) { life.next = 0.035 + Math.random() * 0.09; life.cut = []; if (tear > 0 && Math.random() < 0.35 + tear * 0.6) { let c = 0; for (let i = 0; i < 9; i++) { if (Math.random() < 0.45) c = Math.random() < 0.30 + 0.35 * tear ? (Math.random() - 0.5) * (0.35 + 1.1 * tear) : 0; life.cut.push(c); } } }
    return spark;
  }
  function eye(ctx, i, x, y, w, h, v) {                 // one eye, cut into strips that slip sideways when the picture in it breaks up
    const im = P['L' + i], cy = y + h / 2, H = h * life.open, top = cy - H / 2, n = life.cut.length; ctx.globalAlpha = v;
    if (!n) ctx.drawImage(im, x, top, w, H);
    else for (let q = 0; q < n; q++) {
      const s = life.cut[(q + i * 4) % n], sy = im.height * q / n, sh = im.height / n, X = x + s * w * 0.55, Y = top + H * q / n, hh = H / n;
      if (Math.abs(s) > 0.42) { ctx.globalAlpha = v * 0.45; ctx.drawImage(P['G' + i], 0, sy, im.width, sh, X + w * 0.16, Y, w, hh); ctx.globalAlpha = v * 0.75; } else ctx.globalAlpha = v;
      ctx.drawImage(im, 0, sy, im.width, sh, X, Y, w, hh);
    }
    const R = w * 1.1; ctx.globalAlpha = v * 0.17; ctx.drawImage(blue, x + w / 2 - R, cy - R * (0.4 + 0.6 * life.open), R * 2, R * 2 * (0.4 + 0.6 * life.open));
  }

  function draw(ctx, o) {
    const { x, w, h } = o; if (failed || left > 0) return false; if (!built) build();
    const dt = o.still ? 0 : clamp(o.dt || 0, 0, 0.1); clk += dt;
    const was = mate; mate = o.still ? (o.two ? 1 : 0) : clamp(mate + (o.two ? dt / 1.7 : -dt / 1.2)); const stir = mate > 0 && mate < 1 ? Math.sin(mate * Math.PI) : 0;   // he comes and goes inside a gust of sand
    const want = clamp(0.18 + 1.15 * (noise(clk * 0.16, 11) - 0.25) + 0.25 * (noise(clk * 0.7, 31) - 0.5), 0.08, 1) + stir * 0.5; wind += (want - wind) * (1 - Math.exp(-dt * 1.6)); roll += dt * (0.55 + wind); flap = (flap + dt * (0.20 + 0.26 * wind)) % 1; drift = noise(clk * 0.05, 40) * 2 - 1;

    // the camera slides slowly from side to side: the ground leans with it, the head and the sword go along with the spot they stand on
    const z = 1.045 + 0.006 * Math.sin(clk * 0.17), H = h * z, W = H * art.w / art.h, k = H / art.h, X = x + w - W + 12 + Math.max(0, 1138 - w) * 0.62, Y = (h - H) * 0.55, slide = Math.sin(clk * 0.20) * 11, far = -slide * 0.10;
    const lean = slide / (FOOT - HZ) / H, at = (y) => far + slide * (y - HZ) / (FOOT - HZ), sun = 0.90 + 0.16 * (noise(clk * 0.11, 17) - 0.5) - 0.05 * wind;
    ctx.save(); ctx.beginPath(); ctx.rect(x, 0, w, h); ctx.clip(); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'medium';
    // sky and ground meet exactly on a row of screen pixels, so no thin line shows between them
    const hy = Y + HZ * H, m0 = ctx.getTransform ? ctx.getTransform() : null, sy = m0 && m0.d ? m0.d : 1, ty = m0 ? m0.f : 0, seam = (Math.round(hy * sy + ty) - ty) / sy, full = (im) => {
      ctx.save(); ctx.beginPath(); ctx.rect(x, 0, w, seam); ctx.clip(); ctx.drawImage(im, X + far, Y, W, H); ctx.restore();
      ctx.save(); ctx.beginPath(); ctx.rect(x, seam, w, h - seam); ctx.clip(); ctx.transform(1, 0, lean, 1, -lean * seam, 0); ctx.drawImage(im, X + far, Y, W, H); ctx.restore();
    };
    ctx.globalAlpha = 1; full(P.A); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = sun; full(P.B); ctx.globalCompositeOperation = 'source-over';
    ctx.save(); ctx.translate(X + far, Y);
    smoke(ctx, W, H, wind);
    if (mate > 0) { ctx.globalAlpha = smooth(0.40, 0.80, mate); const m = art.mate; ctx.drawImage(P.mate, (m.x + BY) * k, m.y * k, m.w * k, m.h * k); }
    ctx.restore();

    // sand running over the ground, far to near
    const a = 0.14 + 0.66 * wind;
    sheet(ctx, 2, x, w, Y + 0.255 * H, 0.055 * H, W * 0.55, roll * 26, a * 0.45); sheet(ctx, 3, x, w, Y + 0.30 * H, 0.085 * H, W * 0.70, roll * 52, a * 0.50); sheet(ctx, 3, x, w, Y + 0.37 * H, 0.13 * H, W * 0.95, roll * 98, a * 0.46);
    if (stir > 0) { const m = art.mate, cx = X + (m.x + BY + m.w * (0.1 + 0.9 * (o.two ? mate : 1 - mate))) * k, cy = Y + (m.y + m.h * 0.66) * k, q = Math.pow(stir, 0.7); for (let i = 0; i < 9; i++) { const R = (0.13 + 0.07 * ((i * 0.618) % 1)) * H, u = i / 9 * TAU; ctx.globalAlpha = 0.42 * q; ctx.drawImage(dust, cx + Math.cos(u + clk * 0.6) * 0.055 * H - R * 1.35, cy + Math.sin(u * 2.3 + clk * 0.5) * 0.10 * H - R, R * 2.7, R * 2); } }

    // the sword and its cloth, then the head
    const lay = (n, foot) => { const q = art[n], X0 = X + q.x * k + at(foot), Y0 = Y + q.y * k; ctx.globalAlpha = 1; ctx.drawImage(P[n + 'A'], X0, Y0, q.w * k, q.h * k); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = sun; ctx.drawImage(P[n + 'B'], X0, Y0, q.w * k, q.h * k); ctx.globalCompositeOperation = 'source-over'; };
    lay('sword', 0.475);
    { const c = art.cloth, f = flap * c.n, i = Math.floor(f) % c.n, j = (i + 1) % c.n, b = f - Math.floor(f), X0 = X + c.x * k + at(0.475), Y0 = Y + c.y * k, fr = (q, al) => { ctx.globalAlpha = al; ctx.drawImage(P.cloth, q % c.cols * c.w, Math.floor(q / c.cols) * c.h, c.w - 1, c.h - 1, X0, Y0, (c.w - 1) * k * c.k, (c.h - 1) * k * c.k); }; fr(i, 1); fr(j, b); }
    sheet(ctx, 1, x, w, Y + 0.47 * H, 0.17 * H, W * 1.15, roll * 165, a * 0.30);
    lay('head', FOOT);

    // what still has power in him: sparks at the neck, one eye that holds, one that is going, the strip in his ear
    const hx = X + at(FOOT);
    if (dt > 0) {
      if (clk > sparkAt) { burst = 2 + Math.floor(Math.random() * 4); hop = 0; sparkAt = clk + 5 + Math.random() * 6; }
      if (dying(dt)) { burst = 5; hop = 0; sparkAt = clk + 5 + Math.random() * 5; }
      if (burst > 0 && (hop -= dt) <= 0) { burst--; hop = 0.05 + Math.random() * 0.16; flash = 0.55 + Math.random() * 0.45; for (let i = 0; i < 5; i++) { const u = -Math.PI * (0.15 + 0.7 * Math.random()), v = 0.12 + Math.random() * 0.36; sparks.push({ x: SPX, y: SPY, vx: Math.cos(u) * v, vy: Math.sin(u) * v, t: 0, l: 0.25 + Math.random() * 0.5 }); } }
      flash *= Math.exp(-dt * 15);
    }
    ctx.globalCompositeOperation = 'lighter';
    if (flash > 0.02) { ctx.globalAlpha = clamp(flash); const p = art.P; ctx.drawImage(P.P, hx + p.x * k, Y + p.y * k, p.w * k, p.h * k); const R = 0.09 * H; ctx.globalAlpha = clamp(flash * 0.55); ctx.drawImage(blue, hx + SPX * W - R, Y + SPY * H - R, R * 2, R * 2); }
    ctx.lineCap = 'round';
    for (let i = sparks.length; i--;) { const s = sparks[i]; s.t += dt; if (s.t > s.l || s.y > 0.93) { sparks.splice(i, 1); continue; } s.vy += 0.95 * dt; s.x += s.vx * dt * art.h / art.w; s.y += s.vy * dt; const f = 1 - s.t / s.l; ctx.globalAlpha = f; ctx.strokeStyle = f > 0.6 ? '#e6f0ff' : '#ffc27a'; ctx.lineWidth = 0.0019 * H; ctx.beginPath(); ctx.moveTo(hx + s.x * W, Y + s.y * H); ctx.lineTo(hx + (s.x - s.vx * 0.022 * art.h / art.w) * W, Y + (s.y - s.vy * 0.022) * H); ctx.stroke(); }
    {
      const hit = 1 - 0.5 * clamp(flash * 1.4), wob = noise(clk * 1.3, 52);
      const pow = [life.v * (0.18 + 0.45 * wob) * (life.tear > 0.3 && noise(clk * 17, 71) > 0.5 ? 0.15 : 1), life.v * 0.92, life.v * life.weak * (noise(clk * 12, 61) > 0.36 ? 1 : 0.2)];
      art.lights.forEach((l, i) => { const v = clamp(pow[i] * hit); if (v < 0.004) return; if (i) eye(ctx, i, hx + l.x * k, Y + l.y * k, l.w * k, l.h * k, v); else { ctx.globalAlpha = v; ctx.drawImage(P.L0, hx + l.x * k, Y + l.y * k, l.w * k, l.h * k); } });
    }
    ctx.globalCompositeOperation = 'source-over';

    // sand blowing off the helmet, low over the ground in front of it, and past the lens
    if (dt > 0 && plume.length < 70 && Math.random() < dt * 95 * wind * wind) { const i = Math.floor(Math.random() * (lift.length - 1)), u = Math.random(), p = lift[i], q = lift[i + 1]; plume.push({ x: p[0] + (q[0] - p[0]) * u, y: p[1] + (q[1] - p[1]) * u + 0.004, t: 0, l: 0.5 + Math.random() * 0.9, v: 0.10 + Math.random() * 0.12, u: (Math.random() - 0.65) * 0.05 }); }
    ctx.strokeStyle = '#ffd2a0';
    for (let i = plume.length; i--;) { const s = plume[i]; s.t += dt; if (s.t > s.l) { plume.splice(i, 1); continue; } s.x += s.v * (0.5 + wind) * dt; s.y += (s.u + 0.05 * s.t) * dt; const f = s.t / s.l; ctx.globalAlpha = 0.55 * smooth(0, 0.15, f) * (1 - f); ctx.lineWidth = 0.0016 * H; const px = hx + s.x * W, py = Y + s.y * H; ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px - s.v * 0.045 * W, py - s.u * 0.045 * H); ctx.stroke(); }
    sheet(ctx, 0, x, w, Y + 0.66 * H, 0.26 * H, W * 1.5, roll * 300, a * 0.22); sheet(ctx, 1, x, w, Y + 0.80 * H, 0.34 * H, W * 2.0, roll * 470, a * 0.20);
    if (!seeded) { seeded = true; for (let i = 0; i < 64; i++) grains.push(newGrain({ i }, W, true)); }
    for (const g of grains) {
      g.x += g.v * (0.30 + 0.95 * wind) * dt; g.y += Math.sin(clk * 2.3 + g.s) * 0.010 * dt; if (g.x > 1.08) newGrain(g, W, false); const px = X + g.x * W, py = Y + g.y * H; if (px < x - 40 || px > x + w + 40) continue;
      if (g.near) { const R = (0.010 + 0.012 * g.k) * H; ctx.globalAlpha = 0.16 + 0.12 * wind; ctx.drawImage(dust, px - R * 2.4, py - R, R * 4.8, R * 2); continue; }
      ctx.globalAlpha = (0.10 + 0.55 * wind) * (0.35 + 0.65 * g.k); ctx.lineWidth = (0.0009 + 0.0016 * (g.y - HZ) * (0.6 + g.k)) * H; ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px - g.v * (0.3 + wind) * 0.020 * W, py - 0.4); ctx.stroke();
    }
    ctx.restore(); return true;
  }
  const SPX = 0.838, SPY = 0.872, BY = 34;                                            // the broken end of the neck
  G.titleScene = { draw, get ready() { return left <= 0 && !failed; } };
})();
