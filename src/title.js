// NUTS & BOLTZ — the home screen picture: a close shot of one brother in the dark, a forge fire moving in the glass of his visor.
//
// The still parts (src/title-art.js, made with trailer/title_shot.py) are one camera with one layer per light: fire from the left (A), fire from the
// front (B), a faint cold edge (R) and the eyes (E). `map` says, for every point of the curved glass, which point of the fire he would see there,
// so the fire is worked out live and bends over the visor like a real reflection. How hard the fire burns on each side also lights the metal.
// G.titleScene.draw(ctx, { x, w, h, t, dt, still, two }) returns false until the picture is ready: the caller then shows a plain dark screen.
(() => {
  'use strict';
  const G = window.G, art = G.titleArt; if (!art) return;
  const TAU = Math.PI * 2, clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v), smooth = (a, b, v) => { v = clamp((v - a) / (b - a)); return v * v * (3 - 2 * v); };
  const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
  const P = {}; let ready = 0, failed = false; const NEED = ['A', 'B', 'R', 'E', 'mask'];
  for (const k of NEED) { const im = new Image(); im.onload = () => { const c = canvas(im.naturalWidth, im.naturalHeight); c.getContext('2d').drawImage(im, 0, 0); P[k] = c; ready++; }; im.onerror = () => { failed = true; }; im.src = art[k]; }

  // ---- smooth noise that repeats, looked up from a small table
  const N = 128, NO = new Float32Array(N * N);
  { let s = 7; const r = () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; for (let i = 0; i < N * N; i++) NO[i] = r(); }
  const noise = (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y); let fx = x - xi, fy = y - yi; fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
    const a = xi & 127, b = (xi + 1) & 127, c = (yi & 127) << 7, d = ((yi + 1) & 127) << 7;
    const p = NO[c + a], q = NO[d + a]; return p + (NO[c + b] - p) * fx + (q + (NO[d + b] - q) * fx - p - (NO[c + b] - p) * fx) * fy;
  };

  // ---- the fire, seen in the glass
  const M = art.map, BW = M.w, BH = M.h, U = new Float32Array(BW * BH), V = new Float32Array(BW * BH);
  { const bin = atob(M.d), n = BW * BH; for (let i = 0; i < n * 2; i++) { let v = bin.charCodeAt(i * 2) | (bin.charCodeAt(i * 2 + 1) << 8); if (v > 32767) v -= 65536; (i < n ? U : V)[i % n] = v / 4096; } }
  const buf = canvas(BW, BH), bg = buf.getContext('2d'), img = bg.createImageData(BW, BH), px = img.data; for (let i = 3; i < px.length; i += 4) px[i] = 255;
  // tongues of flame along the hearth: where, how wide, how tall, how fast
  const TONGUES = [[-3.5, 0.50, 0.55, 1.05], [-2.75, 0.55, 0.95, 0.9], [-1.95, 0.60, 1.30, 0.96], [-1.15, 0.62, 1.62, 1.0], [-0.40, 0.56, 1.36, 0.88], [0.35, 0.54, 1.05, 1.08], [1.10, 0.50, 0.74, 0.95], [1.80, 0.44, 0.46, 1.1]];
  const FLOOR = -0.80; let heatL = 0.8, heatR = 0.6;
  const SW = 480, SH = 240, SU0 = -4, SU = 6.4, SV0 = -1.05, SV = 3.2, shade = new Float32Array(SW * SH), lit = new Float32Array(SW * SH), sc = canvas(SW, SH), sg = sc.getContext('2d', { willReadFrequently: true }); let mate = 0, shadeT = 9, any = false;
  // Couch play: his brother walks in and stops with his back to the fire. A plain dark figure, posed from joints (in body heights, feet at 0).
  function figure(g, x, y, H, t, go, side) {
    const w = go * 11.5, mix = (a, b) => a + (b - a) * side, P2 = (a, b, c, d) => [mix(a, c), mix(b, d)];
    const br = Math.sin(t * 1.5) * 0.004, sway = Math.sin(t * 0.55) * 0.006, bob = side * Math.abs(Math.cos(w)) * 0.018;
    const leg = (sg2, hx, kx, fx) => { const a = Math.sin(w) * sg2 * 0.36, lift = Math.max(0, Math.cos(w) * sg2) * 0.10, sx = Math.sin(a) * 0.5, sy = lift; const kn = [sx * 0.5 + 0.045 + lift * 0.5, 0.265 + lift * 0.55]; return [P2(hx + sway, 0.50, 0, 0.50 + bob), P2(kx + sway * 0.5, 0.265, kn[0], kn[1]), P2(fx, 0.035, sx, 0.035 + sy)]; };
    const arm = (sg2, sx, ex, ey, hx, hy) => { const a = -Math.sin(w) * sg2 * 0.42; return [P2(sx + sway, 0.79 + br, 0.0, 0.79 + bob), P2(ex + sway, ey + br, Math.sin(a) * 0.17, 0.62 + bob), P2(hx + sway, hy, Math.sin(a) * 0.20 + 0.09, 0.47 + bob)]; };
    const S = ([a, b]) => [x + a * H, y - b * H];
    const limb = (p, q, r1, r2) => { const [ax, ay] = S(p), [bx, by] = S(q), d = Math.hypot(bx - ax, by - ay) || 1, nx = -(by - ay) / d, ny = (bx - ax) / d, a = r1 * 1.26 * H, b = r2 * 1.26 * H; g.beginPath(); g.moveTo(ax + nx * a, ay + ny * a); g.lineTo(bx + nx * b, by + ny * b); g.lineTo(bx - nx * b, by - ny * b); g.lineTo(ax - nx * a, ay - ny * a); g.closePath(); g.fill(); g.beginPath(); g.arc(ax, ay, a, 0, TAU); g.arc(bx, by, b, 0, TAU); g.fill(); };
    const L = leg(1, -0.052, -0.088, -0.112), R = leg(-1, 0.052, 0.078, 0.098), A1 = arm(-1, -0.128, -0.198, 0.635, -0.150, 0.505), A2 = arm(1, 0.128, 0.182, 0.62, 0.196, 0.455);
    for (const q of [L, R]) { limb(q[0], q[1], 0.046, 0.031); limb(q[1], q[2], 0.036, 0.024); const f = q[2], o = q === L ? -1 : 1; limb([f[0], f[1] - 0.012], [f[0] + mix(o * 0.030, 0.062), f[1] - 0.020], 0.024, 0.016); }
    limb(A1[0], A1[1], 0.036, 0.026); limb(A1[1], A1[2], 0.029, 0.022);
    limb(A2[0], A2[1], 0.036, 0.030); limb(A2[1], A2[2], 0.040, 0.046); limb(A2[2], [A2[2][0] + mix(0.010, 0.05), A2[2][1] - mix(0.13, 0.10)], 0.043, 0.036);      // the gun arm: heavier, and longer
    const top = 0.80 + mix(br, bob), hw = mix(0.138, 0.088), ww = mix(0.076, 0.062), hx = mix(sway, 0.012), low = mix(0.50, 0.50 + bob); g.beginPath(); for (const [i, p] of [[-hw, top + 0.030], [hw, top + 0.030], [hw * 1.05, top - 0.07], [ww, 0.60], [ww * 1.25, low - 0.02], [-ww * 1.25, low - 0.02], [-ww, 0.60], [-hw * 1.05, top - 0.07]].entries()) g[i ? 'lineTo' : 'moveTo'](...S([p[0] + hx, p[1]])); g.closePath(); g.fill();
    for (const o of [-1, 1]) limb([hx + o * mix(0.128, 0.018), top + 0.004], [hx + o * mix(0.150, 0.02), top - 0.045], 0.044, 0.030);
    limb([hx, top], [hx, top + 0.06], 0.026, 0.026);
    const cy = top + 0.140, look = mix(Math.sin(t * 0.37) > 0.55 ? 0.010 : 0, 0.022), hr = 0.074; limb([hx + look, cy + 0.050], [hx + look, cy - 0.022], hr * 0.96, hr * 0.80);
    for (const o of [-1, 1]) limb([hx + look * 0.5 + o * mix(0.082, 0.004), cy + 0.012], [hx + look * 0.5 + o * mix(0.082, 0.004), cy - 0.016], 0.018, 0.018);
    limb([hx + look * 0.5 + mix(0.084, -0.02), cy + 0.02], [hx + look * 0.5 + mix(0.092, -0.035), cy + 0.140], 0.007, 0.005);
    if (side < 0.6) { g.fillStyle = '#f00'; const bl = (t % 5.3) < 0.14 ? 0.15 : 1; for (const o of [-1, 1]) { const [ex, ey] = S([hx + look * 1.6 + o * 0.030, cy - 0.004]); g.beginPath(); g.ellipse(ex, ey, 0.017 * H, 0.0105 * H * bl, o * 0.12, 0, TAU); g.fill(); } g.fillStyle = '#000'; }
  }
  function shapes(t) {
    any = mate > 0.01; if (!any) return; const k = SW / SU, e = 1 - (1 - mate) * (1 - mate) * (0.4 + 0.6 * (1 - mate)); sg.clearRect(0, 0, SW, SH); sg.fillStyle = '#000';
    figure(sg, (-2.75 + 2.25 * e - SU0) * k, SH - (FLOOR - 0.10 - SV0) / SV * SH, 1.13 * k, t, e, 1 - smooth(0.80, 1, mate));
    const d = sg.getImageData(0, 0, SW, SH).data; for (let i = 0; i < SW * SH; i++) { shade[i] = d[i * 4 + 3] / 255; lit[i] = d[i * 4] / 255 * shade[i]; }
  }
  const at = (a, u, v) => { const x = (u - SU0) / SU * SW - 0.5, y = SH - (v - SV0) / SV * SH - 0.5; if (x < 0 || y < 0 || x >= SW - 1 || y >= SH - 1) return 0; const p = x | 0, b = y | 0, fx = x - p, fy = y - b, i = b * SW + p; return (a[i] * (1 - fx) + a[i + 1] * fx) * (1 - fy) + (a[i + SW] * (1 - fx) + a[i + SW + 1] * fx) * fy; };
  // near the rim the glass squeezes the whole room into a few points: let that melt away instead of sparkling
  const CLEAR = new Float32Array(BW * BH); for (let i = 0; i < BW * BH; i++) { const x = i % BW, a = x ? i - 1 : i, b = x < BW - 1 ? i + 1 : i, c = i >= BW ? i - BW : i, d = i < BW * (BH - 1) ? i + BW : i, g = Math.hypot(U[b] - U[a], V[b] - V[a]) + 0.5 * Math.hypot(U[d] - U[c], V[d] - V[c]); CLEAR[i] = smooth(0.62, 0.10, g * BW / 224); }
  const ramp = (a, b, v) => { v = v <= a ? 0 : v >= b ? 1 : (v - a) / (b - a); return v * v * (3 - 2 * v); };
  function burn(t) {
    let sl = 0, sr = 0, nl = 1, nr = 1;
    const T = TONGUES.map((q, i) => { const g = 0.82 + 0.36 * noise(t * 0.55 * q[3] + i * 17.3, i * 3.1); return { x: q[0] + (noise(t * 0.4, i * 7.7) - 0.5) * 0.16, w: q[1], h: q[2] * g, s: q[3], k: i * 11.7 }; });
    for (let i = 0, j = 0; i < BW * BH; i++, j += 4) {
      const u = U[i], v = V[i]; if (u > 7) { px[j] = px[j + 1] = px[j + 2] = 0; continue; }
      const y = v - FLOOR; let c = 0;
      if (y > -0.05 && y < 2.4) {
        // the whole fire leans and curls: bend the space it lives in, more the higher it goes
        const bend = (noise(u * 1.3 + 40, y * 1.7 - t * 1.25) - 0.5) * 0.62 * smooth(0, 1.1, y), fine = noise(u * 5.2 + bend * 3, y * 3.4 - t * 3.1), mid = noise(u * 2.5 + 9, y * 1.9 - t * 2.0);
        for (const q of T) {
          const d = Math.abs(u + bend - q.x) / q.w; if (d > 1.7) continue;
          const yy = y / q.h, edge = 1 - yy * (0.72 + 0.62 * (1 - mid)) - d * d * (0.62 + yy * 1.9) - (1 - fine) * (0.14 + 0.62 * yy);
          if (edge > 0) c += edge * (1.05 + 0.75 * edge) * (0.80 + 0.45 * fine);
        }
        c *= smooth(-0.05, 0.05, y) * (0.30 + 0.70 * smooth(-0.05, 0.22 + 0.45 * smooth(0.2, 1.2, u), y)); if (u > 0.2) c *= 1 - smooth(0.2, 1.1, u) * (1 - smooth(-0.05, 0.40, y));
      }
      const ember = y < 0.16 && y > -0.30 && u > -4.4 && u < 2.5 ? smooth(1, 0, Math.abs(y + 0.06) / 0.24) * smooth(-4.4, -3.4, u) * smooth(2.5, 1.7, u) * (0.12 + 0.75 * noise(u * 7, y * 12) * (0.6 + 0.5 * noise(u * 3 + 50, t * 0.7))) : 0;
      const glow = Math.exp(-((u + 0.8) * (u + 0.8)) * 0.16 - (y - 0.6) * (y - 0.6) * 0.40) * 0.20;                                     // warm smoke behind it
      if (c > 0.05) { const q = Math.min(c, 1.4); if (u < -0.8) { sl += q; nl++; } else { sr += q; nr++; } }
      const k = (any ? 1 - 0.97 * at(shade, u, v) : 1) * CLEAR[i], e = Math.max(0, ember) * k, el = any ? at(lit, u, v) : 0;
      const lx = (u + 0.9) / 0.95, ly = (v - 2.35) / 0.17, L = Math.exp(-lx * lx * lx * lx - ly * ly) * 0.75 + Math.exp(-lx * lx * 0.6 - ly * ly * 0.06) * 0.07;            // a lamp far above
      px[j] = Math.min(255, 255 * ((ramp(-0.02, 0.98, c) + glow) * k + e * 0.95 + L + el * 0.55)); px[j + 1] = Math.min(255, 255 * ((ramp(0.14, 2.25, c) * 0.90 + glow * 0.36) * k + e * 0.24 + L * 0.74 + el * 0.9)); px[j + 2] = Math.min(255, 255 * ((ramp(1.0, 2.6, c) * 0.70 + glow * 0.12) * k + e * 0.04 + L * 0.42 + el));
    }
    bg.putImageData(img, 0, 0);
    return [sl / (BW * BH) * 9, sr / (BW * BH) * 9];
  }
  // where a point of the fire shows up in the glass (for sparks): a coarse table made once from the map
  const GX = 96, GY = 64, INV = new Int32Array(GX * GY).fill(-1);
  for (let i = 0; i < BW * BH; i++) { const a = Math.floor((U[i] + 3) / 5 * GX), b = Math.floor((V[i] + 1) / 3 * GY); if (a >= 0 && a < GX && b >= 0 && b < GY) INV[b * GX + a] = i; }
  const glass = canvas(art.box[2], art.box[3]), gg = glass.getContext('2d');
  const sparks = [], embers = []; let spawn = 0, clk = 0, blinkAt = 3.6, seeded = false;

  function drawGlass(dt) {
    const w = glass.width, h = glass.height; gg.globalCompositeOperation = 'source-over'; gg.globalAlpha = 1; gg.imageSmoothingEnabled = true; gg.imageSmoothingQuality = 'high'; gg.clearRect(0, 0, w, h); gg.drawImage(buf, 0, 0, w, h);
    spawn -= dt; if (spawn <= 0 && dt > 0) { spawn = 0.10 + Math.random() * 0.4; sparks.push({ u: -2.6 + Math.random() * 3.4, v: FLOOR + 0.35 + Math.random() * 0.5, vx: (Math.random() - 0.5) * 0.35, vy: 0.55 + Math.random() * 0.8, t: 0, l: 0.9 + Math.random() * 1.2, s: Math.random() * 9 }); }
    gg.globalCompositeOperation = 'lighter'; gg.lineCap = 'round';
    for (let i = sparks.length; i--;) {
      const s = sparks[i]; s.t += dt; if (s.t > s.l) { sparks.splice(i, 1); continue; } s.u += (s.vx + Math.sin(s.t * 5 + s.s) * 0.35) * dt; s.v += s.vy * dt;
      const a = Math.floor((s.u + 3) / 5 * GX), b = Math.floor((s.v + 1) / 3 * GY), k = a >= 0 && a < GX && b >= 0 && b < GY ? INV[b * GX + a] : -1; if (k < 0) continue;
      const x = (k % BW + 0.5) / BW * w, y = (Math.floor(k / BW) + 0.5) / BH * h; if (s.x == null) { s.x = x; s.y = y; } const m = 1 - Math.exp(-dt * 14), ox = s.x, oy = s.y; s.x += (x - s.x) * m; s.y += (y - s.y) * m;
      const f = 1 - s.t / s.l; gg.strokeStyle = `rgba(255,${150 + 80 * f | 0},${70 * f | 0},${0.9 * f})`; gg.lineWidth = 1.8; if (Math.hypot(s.x - ox, s.y - oy) > 10) continue; gg.beginPath(); gg.moveTo(ox, oy); gg.lineTo(s.x + 0.01, s.y - 0.8); gg.stroke();
    }
    gg.globalCompositeOperation = 'destination-in'; gg.drawImage(P.mask, 0, 0, w, h);
  }

  const dot = canvas(64, 64); { const g = dot.getContext('2d'), r = g.createRadialGradient(32, 32, 0, 32, 32, 32); r.addColorStop(0, 'rgba(255,214,150,1)'); r.addColorStop(0.16, 'rgba(255,150,60,.75)'); r.addColorStop(0.45, 'rgba(255,90,20,.16)'); r.addColorStop(1, 'rgba(255,60,0,0)'); g.fillStyle = r; g.fillRect(0, 0, 64, 64); }
  const blob = canvas(64, 64); { const g = blob.getContext('2d'), r = g.createRadialGradient(32, 32, 0, 32, 32, 32); r.addColorStop(0, 'rgba(255,130,50,.5)'); r.addColorStop(0.7, 'rgba(255,110,36,.42)'); r.addColorStop(0.9, 'rgba(255,90,24,.10)'); r.addColorStop(1, 'rgba(255,80,0,0)'); g.fillStyle = r; g.fillRect(0, 0, 64, 64); }
  const haze = canvas(96, 96); { const g = haze.getContext('2d'), r = g.createRadialGradient(48, 48, 0, 48, 48, 48); r.addColorStop(0, 'rgba(255,104,28,.34)'); r.addColorStop(0.5, 'rgba(190,62,14,.10)'); r.addColorStop(1, 'rgba(120,30,0,0)'); g.fillStyle = r; g.fillRect(0, 0, 96, 96); }
  function air(ctx, x, w, h, dt) {           // embers that drift past the lens: a few sharp ones, a few big soft ones close by
    if (!seeded) { seeded = true; for (let i = 0; i < 16; i++) embers.push({ x: Math.random(), y: Math.random(), z: i < 4 ? 1 : 0.15 + Math.random() * 0.4, s: Math.random() * 99, v: 0.5 + Math.random() }); }
    for (const e of embers) {
      e.y -= dt * (0.018 + 0.030 * e.v) * (0.6 + e.z); e.x += dt * (0.008 + 0.012 * Math.sin(clk * 0.35 + e.s)); if (e.y < -0.06) { e.y = 1.06; e.x = Math.random(); } if (e.x > 1.05) e.x = -0.05;
      const life = smooth(1.05, 0.75, e.y) * smooth(0, 0.35, e.y), fl = 0.65 + 0.35 * Math.sin(clk * (2 + e.v) + e.s), r = e.z === 1 ? 15 + e.v * 8 : 3 + e.z * 6, a = (e.z === 1 ? 0.10 : 0.55) * life * fl; if (a < 0.01) continue;
      ctx.globalAlpha = a; ctx.drawImage(e.z === 1 ? blob : dot, x + e.x * w - r, e.y * h - r, r * 2, r * 2);
    }
  }

  const halo = canvas(64, 64); { const g = halo.getContext('2d'), r = g.createRadialGradient(32, 32, 0, 32, 32, 32); r.addColorStop(0, 'rgba(90,170,255,1)'); r.addColorStop(1, 'rgba(40,90,255,0)'); g.fillStyle = r; g.fillRect(0, 0, 64, 64); }
  const EY = art.eyes;                                                       // the two eyes in the picture: middle and half size
  function draw(ctx, o) {
    const { x, w, h } = o;
    if (failed || ready < NEED.length) return false;
    const dt = o.still ? 0 : clamp(o.dt || 0, 0, 0.1); clk += dt; const t = clk + 20;
    const was = mate; mate = clamp(mate + (o.two ? dt / 2.6 : -dt / 1.4)); if (o.still) mate = o.two ? 1 : 0; shadeT += dt; if (shadeT > (mate > 0 && mate < 1 ? 0.03 : 0.09) || was !== mate && o.still) { shadeT = 0; shapes(t); }
    const [l, r] = burn(t), ease = o.still ? 1 : 1 - Math.exp(-dt * 9); heatL += (l - heatL) * ease; heatR += (r - heatR) * ease;
    drawGlass(dt);
    // the camera barely breathes
    const z = 1.035 + 0.008 * Math.sin(clk * 0.21), H = h * z, W = H * art.w / art.h, dx = Math.sin(clk * 0.13) * 4, dy = Math.sin(clk * 0.31) * 2.2, X = x + w - W + Math.max(6 + dx, 1) + Math.max(0, 1138 - w) * 0.55, Y = (h - H) / 2 + dy, k = H / art.h, LX = X + art.lx * k, LW = W - art.lx * k;
    const a = clamp(0.62 + heatL * 0.42, 0.5, 1), b = clamp(0.30 + heatR * 0.46, 0.25, 1);
    ctx.save(); ctx.beginPath(); ctx.rect(x, 0, w, h); ctx.clip(); ctx.imageSmoothingQuality = k * (o.dpr || 1) < 0.6 ? 'medium' : 'low'; ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.9; ctx.drawImage(P.R, LX, Y, LW, H); ctx.globalAlpha = a; ctx.drawImage(P.A, LX, Y, LW, H); ctx.globalAlpha = b; ctx.drawImage(P.B, LX, Y, LW, H);
    ctx.globalAlpha = 0.95; ctx.drawImage(glass, X + art.box[0] * k, Y + art.box[1] * k, art.box[2] * k, art.box[3] * k);
    // eyes: steady, with a slow blink now and then
    if (clk > blinkAt + 0.26) blinkAt = clk + 4 + Math.random() * 6; const q = clk > blinkAt && !o.still ? Math.abs((clk - blinkAt) / 0.13 - 1) : 1, open = 0.06 + 0.94 * smooth(0, 1, q);
    ctx.globalAlpha = 0.60 + 0.04 * Math.sin(clk * 1.7);
    for (const e of EY) { const [cx, cy, rx, ry] = e; ctx.drawImage(P.E, cx - rx - art.eb[0], cy - ry - art.eb[1], rx * 2, ry * 2, X + (cx - rx) * k, Y + (cy - ry * open) * k, rx * 2 * k, ry * 2 * open * k); }
    ctx.globalAlpha = 0.10 * open; for (const e of EY) { const R = e[2] * 3.4 * k; ctx.drawImage(halo, X + e[0] * k - R, Y + e[1] * k - R, R * 2, R * 2); }
    // firelight in the smoke, low on the left
    { const R = h * 1.05; ctx.globalAlpha = clamp(0.45 + heatL * 0.45); ctx.drawImage(haze, 0, 0, 96, 60, x + w * 0.16 - R, h * 1.12 - R, R * 2, R * 1.25); }
    air(ctx, x, w, h, dt);
    ctx.restore(); return true;
  }
  G.titleScene = { draw, get ready() { return ready >= NEED.length; } };
})();
