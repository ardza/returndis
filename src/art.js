// NUTS & BOLTZ — art.js
// Procedural Canvas 2D art: cached room renders (floor, walls, doors, room motifs, block contact shadows),
// 3/4-view blocks, door barriers, the animated exo-suit hero, dash trails, pickups, pedestals,
// the exit rift and the aim cursor. Registers G.art (see src/CONTRACT.md). No images.
(() => {
  'use strict';
  const G = window.G;
  const TAU = Math.PI * 2;

  // ------------------------------------------------------------------
  // Seeded PRNG, maths and colour helpers
  // ------------------------------------------------------------------
  function mulberry32(a) {
    return function () {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const smooth = (k) => k * k * (3 - 2 * k);
  function angDiff(a, b) {
    return ((((b - a + Math.PI) % TAU) + TAU) % TAU) - Math.PI;
  }
  function approach(v, target, rate, dt) {
    return v + (target - v) * (1 - Math.exp(-rate * dt));
  }

  const rgbCache = {};
  function rgb(hex) {
    let c = rgbCache[hex];
    if (c) return c;
    let h = String(hex || '#000').replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    const n = parseInt(h.slice(0, 6), 16) || 0;
    c = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    rgbCache[hex] = c;
    return c;
  }
  function ha(hex, a) {
    const c = rgb(hex);
    return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + clamp(+a || 0, 0, 1).toFixed(3) + ')';
  }
  function mix(a, b, k, al) {
    const A = rgb(a), B = rgb(b);
    return (
      'rgba(' +
      Math.round(A[0] + (B[0] - A[0]) * k) + ',' +
      Math.round(A[1] + (B[1] - A[1]) * k) + ',' +
      Math.round(A[2] + (B[2] - A[2]) * k) + ',' +
      (al == null ? 1 : al) + ')'
    );
  }
  // Hex output blend (so the result can be fed back into ha/mix).
  function mixHex(a, b, k) {
    const A = rgb(a), B = rgb(b);
    const h = (v) => ('0' + Math.round(v).toString(16)).slice(-2);
    return '#' + h(A[0] + (B[0] - A[0]) * k) + h(A[1] + (B[1] - A[1]) * k) + h(A[2] + (B[2] - A[2]) * k);
  }
  function shade(hex, k, al) {
    return k >= 0 ? mix(hex, '#ffffff', k, al) : mix(hex, '#000000', -k, al);
  }

  // Additive glow sprite from core (one drawImage). Caller sets composite mode.
  function glowAt(ctx, col, x, y, r, alpha) {
    if (!G.glow || r <= 0 || alpha <= 0) return;
    const R = Math.max(2, Math.round(r / 2) * 2);
    const spr = G.glow(col, R);
    const s = 3 * r;
    const ga = ctx.globalAlpha;
    ctx.globalAlpha = ga * clamp(alpha, 0, 1);
    ctx.drawImage(spr, x - s, y - s, 2 * s, 2 * s);
    ctx.globalAlpha = ga;
  }

  // Soft radial blob (cached renders only).
  function softBlob(ctx, x, y, r, col, a, sx, sy) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(sx || 1, sy || 1);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
    g.addColorStop(0, ha(col, a));
    g.addColorStop(0.55, ha(col, a * 0.55));
    g.addColorStop(1, ha(col, 0));
    ctx.fillStyle = g;
    ctx.fillRect(-r, -r, 2 * r, 2 * r);
    ctx.restore();
  }

  function rrect(ctx, x, y, w, h, r) {
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }
  function poly(ctx, n, r, rot, x, y) {
    x = x || 0;
    y = y || 0;
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const a = rot + (i * TAU) / n;
      if (i) ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
      else ctx.moveTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
    }
    ctx.closePath();
  }
  function blobPath(ctx, x, y, r, R, n, jit, sx, sy) {
    n = n || 10;
    sx = sx || 1;
    sy = sy || 1;
    const pts = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU;
      const rr = r * (1 - jit + R() * jit * 2);
      pts.push([x + Math.cos(a) * rr * sx, y + Math.sin(a) * rr * sy]);
    }
    ctx.beginPath();
    const l = pts[n - 1];
    ctx.moveTo((l[0] + pts[0][0]) / 2, (l[1] + pts[0][1]) / 2);
    for (let i = 0; i < n; i++) {
      const p = pts[i], q = pts[(i + 1) % n];
      ctx.quadraticCurveTo(p[0], p[1], (p[0] + q[0]) / 2, (p[1] + q[1]) / 2);
    }
    ctx.closePath();
  }
  function sparkle(ctx, x, y, s, col, a) {
    ctx.strokeStyle = ha(col, a);
    ctx.lineWidth = Math.max(0.6, s * 0.28);
    ctx.beginPath();
    ctx.moveTo(x - s, y);
    ctx.lineTo(x + s, y);
    ctx.moveTo(x, y - s);
    ctx.lineTo(x, y + s);
    ctx.stroke();
  }

  // Local frame for a wall side: u runs along the wall (centred), v across it.
  // v = -T/2 is the outer room edge, v = +T/2 the inner (floor-facing) edge.
  function sideFrame(ctx, side, w, h, T) {
    const hT = T / 2;
    if (side === 'n') ctx.translate(w / 2, hT);
    else if (side === 's') {
      ctx.translate(w / 2, h - hT);
      ctx.rotate(Math.PI);
    } else if (side === 'e') {
      ctx.translate(w - hT, h / 2);
      ctx.rotate(Math.PI / 2);
    } else {
      ctx.translate(hT, h / 2);
      ctx.rotate(-Math.PI / 2);
    }
  }
  const SIDES = ['n', 's', 'e', 'w'];

  // Carved glyph from a seeded set of strokes in an s×s box centred at x,y.
  function glyphPath(ctx, x, y, s, R) {
    const g = s / 2;
    ctx.beginPath();
    const n = 2 + ((R() * 3) | 0);
    for (let i = 0; i < n; i++) {
      const k = (R() * 7) | 0;
      if (k === 0) {
        ctx.moveTo(x, y - g);
        ctx.lineTo(x, y + g);
      } else if (k === 1) {
        const yy = y + (R() - 0.5) * s;
        ctx.moveTo(x - g, yy);
        ctx.lineTo(x + g, yy);
      } else if (k === 2) {
        ctx.moveTo(x + g * 0.55, y);
        ctx.arc(x, y, g * 0.55, 0, TAU);
      } else if (k === 3) {
        const a = R() * TAU;
        ctx.moveTo(x + Math.cos(a) * g, y + Math.sin(a) * g);
        ctx.arc(x, y, g, a, a + Math.PI);
      } else if (k === 4) {
        ctx.moveTo(x - g, y + g);
        ctx.lineTo(x, y - g * 0.3);
        ctx.lineTo(x + g, y + g);
      } else if (k === 5) {
        ctx.moveTo(x - g, y - g);
        ctx.lineTo(x + g, y + g);
      } else {
        const yy = y + (R() - 0.5) * g;
        ctx.moveTo(x + 1.6, yy);
        ctx.arc(x, yy, 1.6, 0, TAU);
      }
    }
  }
  function carvedGlyph(ctx, x, y, s, R, col, a) {
    const seed = (R() * 1e9) | 0;
    ctx.lineCap = 'round';
    ctx.lineWidth = Math.max(1.2, s * 0.13);
    ctx.strokeStyle = 'rgba(0,0,0,0.45)';
    glyphPath(ctx, x, y, s, mulberry32(seed));
    ctx.stroke();
    ctx.lineWidth = Math.max(0.7, s * 0.06);
    ctx.strokeStyle = ha(col, a);
    glyphPath(ctx, x + 0.8, y + 0.8, s, mulberry32(seed));
    ctx.stroke();
  }

  const DEFAULT_THEME = { bg: '#0a1712', tile: '#0e2019', wall: '#16362a', edge: '#3fe39a', accent: '#4dffa6', deco: '#1d4a35' };
  function themeIdx(ti, th) {
    if (ti == null) {
      const nm = String((th && th.name) || '');
      ti = /glass/i.test(nm) ? 1 : /undertow/i.test(nm) ? 2 : 0;
    }
    return clamp(ti | 0, 0, 2);
  }

  // ------------------------------------------------------------------
  // Room render (cached by core into a w×h canvas)
  // ------------------------------------------------------------------
  function makeState(ctx, o) {
    const th = o.theme || DEFAULT_THEME;
    const ti = themeIdx(o.themeIndex, th);
    const w = o.w || G.W || 960, h = o.h || G.H || 640;
    const T = G.T || 40, D = G.DOOR || 112;
    const R = mulberry32(((o.seed | 0) * 2654435761) ^ (ti * 977 + 13));
    const S = {
      ctx, th, ti, w, h, T, D, R,
      rr: (a, b) => a + R() * (b - a),
      doors: o.doors || {},
      obstacles: o.obstacles || [],
      type: o.type || 'combat',
      cx: w / 2,
      cy: h / 2,
      area: Math.max(1, (w - 2 * T) * (h - 2 * T)),
    };
    S.pt = (margin, avoidR) => {
      margin = margin || 0;
      for (let i = 0; i < 20; i++) {
        const x = S.rr(T + margin, w - T - margin), y = S.rr(T + margin, h - T - margin);
        if (avoidR && Math.hypot(x - S.cx, y - S.cy) < avoidR) continue;
        return [x, y];
      }
      return [S.rr(T + margin, w - T - margin), S.rr(T + margin, h - T - margin)];
    };
    S.motifR = S.type === 'combat' ? 0 : S.type === 'boss' ? Math.min(w, h) * 0.42 : 170;
    return S;
  }

  function renderRoom(ctx, opts) {
    const S = makeState(ctx, opts || {});
    ctx.save();
    ctx.fillStyle = S.th.bg;
    ctx.fillRect(0, 0, S.w, S.h);
    FLOOR[S.ti](S);
    SETPIECE[S.ti](S);
    DECO[S.ti](S);
    motif(S);
    occlusion(S);
    for (const ob of S.obstacles) blockBase(S, ob);
    walls(S);
    doors(S);
    ctx.restore();
  }

  // ---------------- Verdant Wreck (0) ----------------
  function floorVerdant(S) {
    const { ctx, th, w, h, T, R } = S;
    const P = 80;
    for (let y = T - P; y < h; y += P) {
      for (let x = T - P; x < w; x += P) {
        const v = R();
        const k = (R() - 0.5) * 0.5;
        ctx.fillStyle = k > 0 ? mix(th.tile, th.deco, k * 0.45) : mix(th.tile, th.bg, -k * 1.2);
        ctx.fillRect(x + 1.5, y + 1.5, P - 3, P - 3);
        if (v < 0.07) {
          ctx.fillStyle = 'rgba(0,0,0,0.45)';
          ctx.fillRect(x + 6, y + 6, P - 12, P - 12);
          ctx.strokeStyle = ha(th.deco, 0.5);
          ctx.lineWidth = 2;
          for (let i = 0; i < 3; i++) {
            const sx = x + 10 + R() * (P - 20);
            ctx.beginPath();
            ctx.moveTo(sx, y + 6);
            ctx.bezierCurveTo(sx + S.rr(-20, 20), y + 30, sx + S.rr(-20, 20), y + 50, x + 10 + R() * (P - 20), y + P - 6);
            ctx.stroke();
          }
        } else if (v < 0.2) {
          ctx.fillStyle = ha(th.bg, 0.75);
          for (let i = 0; i < 5; i++) ctx.fillRect(x + 14, y + 16 + i * 10, P - 28, 4);
          ctx.fillStyle = ha(th.deco, 0.25);
          for (let i = 0; i < 5; i++) ctx.fillRect(x + 14, y + 20 + i * 10, P - 28, 1);
        } else if (v < 0.35) {
          ctx.fillStyle = ha(th.bg, 0.8);
          if (R() < 0.5) ctx.fillRect(x + P / 2 - 1, y + 1.5, 2, P - 3);
          else ctx.fillRect(x + 1.5, y + P / 2 - 1, P - 3, 2);
        } else if (v < 0.42) {
          ctx.strokeStyle = ha(th.bg, 0.8);
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.arc(x + P / 2, y + P / 2, 20, 0, TAU);
          ctx.stroke();
          ctx.strokeStyle = ha(th.deco, 0.3);
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(x + P / 2, y + P / 2, 16, 0, TAU);
          ctx.stroke();
        }
        ctx.fillStyle = ha(th.deco, 0.4);
        ctx.fillRect(x + 1.5, y + 1.5, P - 3, 1);
        ctx.fillRect(x + 1.5, y + 1.5, 1, P - 3);
        ctx.fillStyle = 'rgba(0,0,0,0.3)';
        ctx.fillRect(x + 1.5, y + P - 2.5, P - 3, 1);
        ctx.fillRect(x + P - 2.5, y + 1.5, 1, P - 3);
        ctx.fillStyle = ha(th.deco, 0.75);
        ctx.fillRect(x + 5, y + 5, 2, 2);
        ctx.fillRect(x + P - 7, y + 5, 2, 2);
        ctx.fillRect(x + 5, y + P - 7, 2, 2);
        ctx.fillRect(x + P - 7, y + P - 7, 2, 2);
      }
    }
  }

  function root(S, x, y, ang, len, wid, depth) {
    const { ctx, R } = S;
    const pts = [[x, y]];
    let a = ang, cx = x, cy = y;
    const seg = 12;
    const n = Math.max(2, (len / seg) | 0);
    for (let i = 0; i < n; i++) {
      a += (R() - 0.5) * 0.7;
      cx += Math.cos(a) * seg;
      cy += Math.sin(a) * seg;
      pts.push([cx, cy]);
    }
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const body = mix(S.th.deco, S.th.tile, 0.25);
    const hi = ha(S.th.accent, 0.07);
    for (let pass = 0; pass < 3; pass++) {
      const o = pass === 2 ? -0.7 : 0;
      for (let i = 0; i < pts.length - 1; i++) {
        const k = 1 - i / (pts.length - 1);
        const lw = Math.max(0.8, wid * (0.25 + 0.75 * k));
        ctx.beginPath();
        ctx.moveTo(pts[i][0] + o, pts[i][1] + o);
        ctx.lineTo(pts[i + 1][0] + o, pts[i + 1][1] + o);
        if (pass === 0) {
          ctx.strokeStyle = 'rgba(2,10,6,0.55)';
          ctx.lineWidth = lw + 2.5;
        } else if (pass === 1) {
          ctx.strokeStyle = body;
          ctx.lineWidth = lw;
        } else {
          ctx.strokeStyle = hi;
          ctx.lineWidth = Math.max(0.6, lw * 0.3);
        }
        ctx.stroke();
      }
    }
    if (depth > 0) {
      const nb = 1 + ((R() * 2) | 0);
      for (let b = 0; b < nb; b++) {
        const p = pts[1 + ((R() * (pts.length - 2)) | 0)];
        root(S, p[0], p[1], ang + (R() < 0.5 ? -1 : 1) * S.rr(0.5, 1.2), len * S.rr(0.3, 0.55), wid * 0.55, depth - 1);
      }
    }
  }

  function mossPatch(S, x, y, r) {
    const { ctx, th, R } = S;
    const n = 5 + ((R() * 8) | 0);
    for (let i = 0; i < n; i++) softBlob(ctx, x + S.rr(-r, r), y + S.rr(-r, r) * 0.7, S.rr(r * 0.35, r * 0.8), th.deco, S.rr(0.22, 0.38));
    const lt = mix(th.deco, th.accent, 0.15, 0.4);
    for (let i = 0; i < n * 7; i++) {
      const a = R() * TAU, d = Math.sqrt(R()) * r;
      ctx.fillStyle = R() < 0.5 ? lt : 'rgba(0,0,0,0.22)';
      ctx.fillRect(x + Math.cos(a) * d, y + Math.sin(a) * d * 0.7, 1.5, 1.5);
    }
  }

  function fungi(S, x, y) {
    const { ctx, th, R } = S;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    softBlob(ctx, x, y, 22, th.accent, 0.05);
    ctx.restore();
    const n = 3 + ((R() * 5) | 0);
    for (let i = 0; i < n; i++) {
      const fx = x + S.rr(-12, 12), fy = y + S.rr(-9, 9), r = S.rr(1.6, 4.4);
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.beginPath();
      ctx.arc(fx + 1, fy + 1.5, r, 0, TAU);
      ctx.fill();
      ctx.fillStyle = mix(th.deco, th.bg, 0.2);
      ctx.beginPath();
      ctx.arc(fx, fy, r, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = ha(th.accent, 0.35);
      ctx.lineWidth = 0.8;
      ctx.stroke();
      ctx.fillStyle = ha(th.accent, 0.55);
      ctx.beginPath();
      ctx.arc(fx - r * 0.25, fy - r * 0.25, Math.max(0.6, r * 0.28), 0, TAU);
      ctx.fill();
    }
  }

  // Set piece: the ribcage of a wrecked hull lying in the floor.
  function wreckRibs(S, x, y, ang, len) {
    const { ctx, th } = S;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(ang);
    const n = Math.max(3, (len / 46) | 0);
    const span = S.rr(70, 110);
    const sd = (S.R() * 1e6) | 0;
    const drawRibs = (dx, dy, col, lw) => {
      ctx.strokeStyle = col;
      ctx.lineWidth = lw;
      ctx.lineCap = 'round';
      const r1 = mulberry32(sd);
      for (let i = 0; i < n; i++) {
        const u = -len / 2 + (i + 0.5) * (len / n);
        const top = span * (0.55 + r1() * 0.45), bot = span * (0.55 + r1() * 0.45);
        ctx.beginPath();
        ctx.moveTo(u + dx, -top + dy);
        ctx.quadraticCurveTo(u + span * 0.35 + dx, dy, u + dx, bot + dy);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.moveTo(-len / 2 + dx, dy);
      ctx.lineTo(len / 2 + dx, dy);
      ctx.stroke();
    };
    drawRibs(4, 7, 'rgba(0,0,0,0.35)', 11);
    drawRibs(0, 0, mix(th.wall, th.tile, 0.45), 8);
    drawRibs(-1, -1.5, ha(th.edge, 0.06), 1.5);
    ctx.fillStyle = ha(th.deco, 0.6);
    for (let i = 0; i < n; i++) ctx.fillRect(-len / 2 + (i + 0.5) * (len / n) - 2, -2, 4, 4);
    ctx.restore();
    for (let i = 0; i < 3; i++) {
      const d = S.rr(-len / 2, len / 2);
      mossPatch(S, x + Math.cos(ang) * d, y + Math.sin(ang) * d, S.rr(18, 34));
    }
    root(S, x + Math.cos(ang) * len * 0.5, y + Math.sin(ang) * len * 0.5, ang + S.rr(-0.6, 0.6), S.rr(90, 160), 6, 2);
  }

  function hullDebris(S, x, y) {
    const { ctx, th, R } = S;
    const pw = S.rr(60, 120), ph = S.rr(30, 60);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(R() * TAU);
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.fillRect(-pw / 2 + 4, -ph / 2 + 6, pw, ph);
    ctx.fillStyle = mix(th.tile, th.wall, 0.4);
    ctx.fillRect(-pw / 2, -ph / 2, pw, ph);
    ctx.fillStyle = ha(th.edge, 0.05);
    ctx.fillRect(-pw / 2, -ph / 2, pw, 1.2);
    ctx.fillStyle = ha(th.bg, 0.7);
    for (let u = -pw / 2 + 20; u < pw / 2; u += 20) ctx.fillRect(u, -ph / 2, 1.5, ph);
    ctx.fillStyle = ha(th.deco, 0.7);
    for (let u = -pw / 2 + 6; u < pw / 2; u += 20) {
      ctx.fillRect(u, -ph / 2 + 4, 2, 2);
      ctx.fillRect(u, ph / 2 - 6, 2, 2);
    }
    ctx.restore();
    mossPatch(S, x + S.rr(-20, 20), y + S.rr(-10, 10), S.rr(14, 24));
  }

  function setVerdant(S) {
    const n = Math.max(1, Math.round(S.area / 420000));
    for (let i = 0; i < n; i++) {
      const p = S.pt(140, S.motifR + 60);
      wreckRibs(S, p[0], p[1], S.R() * TAU, S.rr(180, 300));
    }
    for (let i = 0, m = Math.round(S.area / 260000) + 1; i < m; i++) {
      const p = S.pt(80, S.motifR);
      hullDebris(S, p[0], p[1]);
    }
  }

  function decoVerdant(S) {
    const { ctx, th, w, h, T, R, area } = S;
    for (let i = 0, n = Math.round(area / 30000); i < n; i++) {
      const p = S.pt(20);
      mossPatch(S, p[0], p[1], S.rr(16, 40));
    }
    for (let i = 0, n = Math.round(area / 70000) + 2; i < n; i++) {
      const side = SIDES[(R() * 4) | 0];
      let x, y, a;
      if (side === 'n') { x = S.rr(T, w - T); y = T; a = Math.PI / 2; }
      else if (side === 's') { x = S.rr(T, w - T); y = h - T; a = -Math.PI / 2; }
      else if (side === 'w') { x = T; y = S.rr(T, h - T); a = 0; }
      else { x = w - T; y = S.rr(T, h - T); a = Math.PI; }
      root(S, x, y, a + S.rr(-0.5, 0.5), S.rr(60, 200), S.rr(4, 8), 2);
    }
    for (let i = 0, n = Math.round(area / 180000); i < n; i++) {
      const p = S.pt(40);
      root(S, p[0], p[1], R() * TAU, S.rr(50, 120), S.rr(3, 5), 1);
    }
    for (let i = 0, n = Math.round(area / 45000) + 2; i < n; i++) {
      const p = S.pt(20);
      fungi(S, p[0], p[1]);
    }
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0, n = Math.round(area / 3500); i < n; i++) {
      const p = S.pt(0);
      ctx.fillStyle = ha(th.accent, S.rr(0.08, 0.28));
      const s = S.rr(0.8, 1.8);
      ctx.fillRect(p[0], p[1], s, s);
    }
    ctx.restore();
  }

  // ---------------- Glass Expanse (1) ----------------
  function floorGlass(S) {
    const { ctx, th, w, h, R } = S;
    const C = 64;
    const cols = Math.ceil(w / C) + 2, rows = Math.ceil(h / C) + 2;
    const pts = [];
    for (let j = 0; j <= rows; j++) {
      const row = [];
      for (let i = 0; i <= cols; i++) {
        const edge = i === 0 || j === 0 || i === cols || j === rows;
        row.push([(i - 1) * C + (edge ? 0 : S.rr(-18, 18)), (j - 1) * C + (edge ? 0 : S.rr(-18, 18))]);
      }
      pts.push(row);
    }
    const seam = ha(th.bg, 0.95), lit = ha(th.accent, 0.06);
    const plate = (ps) => {
      const k = R();
      ctx.beginPath();
      ctx.moveTo(ps[0][0], ps[0][1]);
      for (let i = 1; i < ps.length; i++) ctx.lineTo(ps[i][0], ps[i][1]);
      ctx.closePath();
      ctx.fillStyle = k < 0.5 ? mix(th.tile, th.bg, k * 0.9) : mix(th.tile, th.deco, (k - 0.5) * 0.35);
      ctx.fill();
      if (k > 0.78) {
        const g = ctx.createLinearGradient(ps[0][0], ps[0][1], ps[2][0], ps[2][1]);
        g.addColorStop(0, ha(th.accent, 0.05));
        g.addColorStop(0.5, ha(th.accent, 0));
        ctx.fillStyle = g;
        ctx.fill();
      }
      ctx.strokeStyle = seam;
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.strokeStyle = lit;
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(ps[ps.length - 1][0] + 1.2, ps[ps.length - 1][1]);
      ctx.lineTo(ps[0][0] + 1.2, ps[0][1] + 1.2);
      ctx.lineTo(ps[1][0], ps[1][1] + 1.2);
      ctx.stroke();
    };
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const a = pts[j][i], b = pts[j][i + 1], c = pts[j + 1][i + 1], d = pts[j + 1][i];
        if (R() < 0.35) {
          plate([a, b, c]);
          plate([a, c, d]);
        } else plate([a, b, c, d]);
      }
    }
  }

  function crack(S, x, y, len, a, depth) {
    const { ctx, R } = S;
    let cx = x, cy = y;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    const n = 3 + ((R() * 4) | 0);
    for (let i = 0; i < n; i++) {
      a += (R() - 0.5) * 1.1;
      cx += Math.cos(a) * (len / n);
      cy += Math.sin(a) * (len / n);
      ctx.lineTo(cx, cy);
    }
    ctx.stroke();
    if (depth > 0 && R() < 0.7) crack(S, cx, cy, len * 0.5, a + (R() - 0.5) * 2, depth - 1);
  }

  function sandDrift(S, x, y, r, a) {
    const { ctx, th } = S;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(a);
    softBlob(ctx, 0, 0, r, th.deco, S.rr(0.3, 0.45), 1, S.rr(0.35, 0.6));
    ctx.strokeStyle = ha('#d9a560', 0.05);
    ctx.lineWidth = 1;
    for (let k = -3; k <= 3; k++) {
      ctx.beginPath();
      const yy = k * r * 0.07;
      const L = r * (0.8 - Math.abs(k) * 0.1);
      for (let u = -L; u <= L; u += 6) {
        const vv = yy + Math.sin(u * 0.08 + k) * 2;
        if (u === -L) ctx.moveTo(u, vv);
        else ctx.lineTo(u, vv);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  // Set piece: big crescent dune.
  function dune(S, x, y, L, a) {
    const { ctx, th } = S;
    const H = L * S.rr(0.25, 0.4);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(a);
    ctx.beginPath();
    ctx.moveTo(-L, 0);
    ctx.quadraticCurveTo(0, -H * 1.6, L, 0);
    ctx.quadraticCurveTo(0, -H * 1.1, -L, 0);
    ctx.closePath();
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-L, 0);
    ctx.quadraticCurveTo(0, -H * 1.6, L, 0);
    ctx.quadraticCurveTo(0, H * 0.9, -L, 0);
    ctx.closePath();
    const g = ctx.createLinearGradient(0, -H * 0.8, 0, H * 0.5);
    g.addColorStop(0, ha(th.deco, 0.55));
    g.addColorStop(1, ha(th.deco, 0));
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = ha('#e0aa62', 0.05);
    ctx.lineWidth = 1;
    for (let k = 1; k <= 6; k++) {
      const f = k / 7;
      ctx.beginPath();
      ctx.moveTo(-L * (1 - f * 0.4), H * f * 0.25);
      ctx.quadraticCurveTo(0, -H * (1.4 - f * 1.1), L * (1 - f * 0.4), H * f * 0.25);
      ctx.stroke();
    }
    ctx.strokeStyle = ha(th.accent, 0.1);
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(-L * 0.9, -H * 0.1);
    ctx.quadraticCurveTo(0, -H * 1.55, L * 0.9, -H * 0.1);
    ctx.stroke();
    ctx.restore();
  }

  function fallenPillar(S, x, y, L, a) {
    const { ctx, th } = S;
    const r = S.rr(14, 22);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(a);
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.fillRect(-L / 2 + 3, -r + 6, L, r * 2);
    const g = ctx.createLinearGradient(0, -r, 0, r);
    g.addColorStop(0, mix(th.wall, th.tile, 0.35));
    g.addColorStop(0.45, mix(th.wall, th.tile, 0.55));
    g.addColorStop(1, mix(th.tile, th.bg, 0.3));
    ctx.fillStyle = g;
    ctx.fillRect(-L / 2, -r, L, r * 2);
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    const drum = S.rr(36, 54);
    for (let u = -L / 2 + drum; u < L / 2; u += drum) ctx.fillRect(u, -r, 2, r * 2);
    ctx.strokeStyle = 'rgba(0,0,0,0.18)';
    ctx.lineWidth = 1;
    for (let k = -2; k <= 2; k++) {
      ctx.beginPath();
      ctx.moveTo(-L / 2, k * r * 0.36);
      ctx.lineTo(L / 2, k * r * 0.36);
      ctx.stroke();
    }
    ctx.fillStyle = ha(th.accent, 0.06);
    ctx.fillRect(-L / 2, -r, L, 1.2);
    ctx.restore();
    sandDrift(S, x + Math.cos(a) * L * 0.25, y + Math.sin(a) * L * 0.25, L * 0.45, a + 0.3);
  }

  function pillarStub(S, x, y) {
    const { ctx, th, R } = S;
    const r = S.rr(14, 26);
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.beginPath();
    ctx.arc(x + 2, y + 3, r + 2, 0, TAU);
    ctx.fill();
    ctx.fillStyle = mix(th.tile, th.wall, 0.45);
    poly(ctx, 12, r, R(), x, y);
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.35)';
    ctx.lineWidth = 1.5;
    poly(ctx, 12, r * 0.72, 0, x, y);
    ctx.stroke();
    ctx.strokeStyle = ha(th.accent, 0.07);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(x, y, r, Math.PI * 1.05, Math.PI * 1.75);
    ctx.stroke();
    ctx.strokeStyle = ha('#ffe0a0', 0.07);
    crack(S, x, y, r, R() * TAU, 1);
    softBlob(ctx, x + S.rr(-r, r) * 0.6, y + r * 0.4, r * 1.3, th.deco, 0.45, 1.3, 0.6);
  }

  function glassPool(S, x, y, r) {
    const { ctx, th, R } = S;
    blobPath(ctx, x, y, r, R, 9, 0.3, 1, S.rr(0.5, 0.8));
    const g = ctx.createLinearGradient(x - r, y - r, x + r, y + r);
    g.addColorStop(0, ha(th.accent, 0.07));
    g.addColorStop(0.5, ha(th.bg, 0.35));
    g.addColorStop(1, ha(th.accent, 0.03));
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = ha(th.accent, 0.09);
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.strokeStyle = ha('#fff3d6', 0.06);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x - r * 0.5, y - r * 0.15);
    ctx.lineTo(x - r * 0.1, y - r * 0.35);
    ctx.stroke();
  }

  function setGlass(S) {
    const n = Math.max(1, Math.round(S.area / 450000));
    for (let i = 0; i < n; i++) {
      const p = S.pt(160, S.motifR + 60);
      dune(S, p[0], p[1], S.rr(140, 230), S.rr(-0.5, 0.5) + (S.R() < 0.5 ? 0 : Math.PI));
    }
    for (let i = 0, m = Math.round(S.area / 500000) + 1; i < m; i++) {
      const p = S.pt(120, S.motifR + 40);
      fallenPillar(S, p[0], p[1], S.rr(140, 220), S.R() * TAU);
    }
    for (let i = 0, m = Math.round(S.area / 350000) + 1; i < m; i++) {
      const p = S.pt(80, S.motifR);
      glassPool(S, p[0], p[1], S.rr(40, 80));
    }
  }

  function decoGlass(S) {
    const { ctx, th, w, h, T, R, area } = S;
    ctx.strokeStyle = ha('#ffe0a0', 0.08);
    ctx.lineWidth = 0.8;
    for (let i = 0, n = Math.round(area / 9000); i < n; i++) {
      const p = S.pt(0);
      crack(S, p[0], p[1], S.rr(14, 46), R() * TAU, 2);
    }
    for (let i = 0, n = Math.round(area / 40000); i < n; i++) {
      const p = S.pt(20);
      sandDrift(S, p[0], p[1], S.rr(40, 110), S.rr(-0.4, 0.4));
    }
    for (let x = T; x < w - T; x += S.rr(40, 90)) {
      softBlob(ctx, x, T + 4, S.rr(30, 60), th.deco, 0.4, 1.4, 0.45);
      softBlob(ctx, x, h - T - 4, S.rr(30, 60), th.deco, 0.4, 1.4, 0.45);
    }
    for (let y = T; y < h - T; y += S.rr(40, 90)) {
      softBlob(ctx, T + 4, y, S.rr(30, 60), th.deco, 0.4, 0.45, 1.4);
      softBlob(ctx, w - T - 4, y, S.rr(30, 60), th.deco, 0.4, 0.45, 1.4);
    }
    for (let i = 0, n = Math.round(area / 220000) + 1; i < n; i++) {
      const p = S.pt(60, S.motifR);
      pillarStub(S, p[0], p[1]);
    }
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0, n = Math.round(area / 9000); i < n; i++) {
      const p = S.pt(0);
      const big = R() < 0.15;
      sparkle(ctx, p[0], p[1], big ? S.rr(2.5, 4) : S.rr(1, 2), th.accent, big ? 0.35 : 0.22);
      if (big) softBlob(ctx, p[0], p[1], 10, th.accent, 0.05);
    }
    ctx.restore();
  }

  // ---------------- Undertow (2) ----------------
  function floorUndertow(S) {
    const { ctx, th, w, h, T, R } = S;
    let y = T - 50;
    while (y < h) {
      const rh = S.rr(38, 54);
      let x = T - S.rr(0, 80);
      while (x < w) {
        const fw = S.rr(48, 110);
        const k = R();
        rrect(ctx, x + 1.5, y + 1.5, fw - 3, rh - 3, 5);
        ctx.fillStyle = k < 0.45 ? mix(th.tile, th.bg, k * 0.8) : mix(th.tile, th.deco, (k - 0.45) * 0.32);
        ctx.fill();
        if (k > 0.82) {
          const g = ctx.createLinearGradient(x, y, x + fw, y + rh);
          g.addColorStop(0, ha('#cdbaff', 0.05));
          g.addColorStop(0.6, ha('#cdbaff', 0));
          ctx.fillStyle = g;
          ctx.fill();
        }
        ctx.fillStyle = ha(th.accent, 0.05);
        ctx.fillRect(x + 4, y + 2, fw - 8, 1);
        ctx.fillStyle = 'rgba(0,0,0,0.3)';
        ctx.fillRect(x + 4, y + rh - 3, fw - 8, 1.2);
        if (R() < 0.1) carvedGlyph(ctx, x + fw / 2, y + rh / 2, S.rr(12, 18), R, th.edge, 0.08);
        if (R() < 0.3) {
          ctx.fillStyle = 'rgba(0,0,0,0.25)';
          for (let i = 0; i < 4; i++) {
            ctx.beginPath();
            ctx.arc(x + S.rr(6, fw - 6), y + S.rr(6, rh - 6), S.rr(0.8, 2), 0, TAU);
            ctx.fill();
          }
        }
        x += fw;
      }
      y += rh;
    }
  }

  function coral(S, x, y, a, len, wid, depth, alpha) {
    const { ctx, th } = S;
    const ex = x + Math.cos(a) * len, ey = y + Math.sin(a) * len;
    ctx.strokeStyle = mix(th.deco, th.accent, 0.18, alpha || 0.55);
    ctx.lineWidth = wid;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + Math.cos(a + 0.4) * len * 0.5, y + Math.sin(a + 0.4) * len * 0.5, ex, ey);
    ctx.stroke();
    if (depth > 0) {
      coral(S, ex, ey, a - S.rr(0.3, 0.7), len * 0.72, wid * 0.7, depth - 1, alpha);
      coral(S, ex, ey, a + S.rr(0.3, 0.7), len * 0.72, wid * 0.7, depth - 1, alpha);
    } else {
      ctx.fillStyle = ha(th.accent, (alpha || 0.55) * 0.6);
      ctx.beginPath();
      ctx.arc(ex, ey, 1.4, 0, TAU);
      ctx.fill();
    }
  }
  function coralClump(S, x, y) {
    const { ctx, R } = S;
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.beginPath();
    ctx.ellipse(x + 2, y + 3, 12, 8, 0, 0, TAU);
    ctx.fill();
    const n = 2 + ((R() * 3) | 0);
    for (let i = 0; i < n; i++) coral(S, x, y, R() * TAU, S.rr(7, 13), S.rr(2, 3.2), 2);
  }
  function anemone(S, x, y) {
    const { ctx, th, R } = S;
    const r = S.rr(4, 8);
    ctx.strokeStyle = mix(th.deco, th.accent, 0.3, 0.45);
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * TAU + R() * 0.2;
      ctx.moveTo(x + Math.cos(a) * r * 0.5, y + Math.sin(a) * r * 0.5);
      ctx.lineTo(x + Math.cos(a) * r * 1.4, y + Math.sin(a) * r * 1.4);
    }
    ctx.stroke();
    ctx.fillStyle = mix(th.deco, th.bg, 0.2);
    ctx.beginPath();
    ctx.arc(x, y, r * 0.55, 0, TAU);
    ctx.fill();
    ctx.fillStyle = ha(th.accent, 0.35);
    ctx.beginPath();
    ctx.arc(x, y, r * 0.22, 0, TAU);
    ctx.fill();
  }

  // Set piece: big carved glyph circle.
  function glyphCircle(S, x, y, r) {
    S.ctx.save();
    S.ctx.translate(x, y);
    S.ctx.scale(1, 0.82);
    S.ctx.translate(-x, -y);
    glyphCircleFlat(S, x, y, r);
    S.ctx.restore();
  }
  function glyphCircleFlat(S, x, y, r) {
    const { ctx, th, R } = S;
    const groove = (rad, lw) => {
      ctx.strokeStyle = 'rgba(0,0,0,0.4)';
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.arc(x, y, rad, 0, TAU);
      ctx.stroke();
      ctx.strokeStyle = ha(th.edge, 0.07);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(x + 0.8, y + 1.2, rad + lw / 2, 0.2, Math.PI - 0.2);
      ctx.stroke();
    };
    softBlob(ctx, x, y, r * 1.1, th.bg, 0.35);
    groove(r, 4);
    groove(r * 0.74, 3);
    groove(r * 0.22, 3);
    const n = Math.max(8, Math.round(r / 11));
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU;
      carvedGlyph(ctx, x + Math.cos(a) * r * 0.87, y + Math.sin(a) * r * 0.87, Math.min(16, r * 0.14), R, th.edge, 0.1);
    }
    ctx.strokeStyle = 'rgba(0,0,0,0.3)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU + 0.3;
      ctx.moveTo(x + Math.cos(a) * r * 0.25, y + Math.sin(a) * r * 0.25);
      ctx.lineTo(x + Math.cos(a) * r * 0.7, y + Math.sin(a) * r * 0.7);
    }
    ctx.stroke();
    carvedGlyph(ctx, x, y, r * 0.24, R, th.edge, 0.12);
    for (let i = 0; i < 3; i++) {
      const a = R() * TAU;
      coralClump(S, x + Math.cos(a) * r, y + Math.sin(a) * r);
    }
  }

  function setUndertow(S) {
    const n = Math.max(1, Math.round(S.area / 420000));
    for (let i = 0; i < n; i++) {
      const p = S.pt(150, S.motifR + 80);
      glyphCircle(S, p[0], p[1], S.rr(80, 130));
    }
  }

  function decoUndertow(S) {
    const { ctx, th, R, area } = S;
    for (let i = 0, n = Math.round(area / 60000) + 1; i < n; i++) {
      const p = S.pt(40);
      const r = S.rr(16, 46);
      blobPath(ctx, p[0], p[1], r, R, 10, 0.3, 1, S.rr(0.45, 0.8));
      ctx.fillStyle = 'rgba(0,0,0,0.32)';
      ctx.fill();
      ctx.strokeStyle = ha(th.accent, 0.08);
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.strokeStyle = ha('#ffffff', 0.05);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(p[0] - r * 0.4, p[1] - r * 0.1);
      ctx.lineTo(p[0] + r * 0.1, p[1] - r * 0.22);
      ctx.stroke();
    }
    for (let i = 0, n = Math.round(area / 50000) + 2; i < n; i++) {
      const p = S.pt(20);
      if (R() < 0.6) coralClump(S, p[0], p[1]);
      else anemone(S, p[0], p[1]);
    }
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let c = 0, nc = Math.round(area / 90000) + 2; c < nc; c++) {
      const p = S.pt(0);
      const cr = S.rr(60, 140);
      softBlob(ctx, p[0], p[1], cr, th.accent, 0.035);
      const m = 10 + ((R() * 14) | 0);
      for (let i = 0; i < m; i++) {
        const a = R() * TAU, d = Math.sqrt(R()) * cr;
        blobPath(ctx, p[0] + Math.cos(a) * d, p[1] + Math.sin(a) * d * 0.8, S.rr(8, 20), R, 7, 0.35);
        ctx.strokeStyle = ha(th.accent, 0.03 + 0.04 * (1 - d / cr));
        ctx.lineWidth = S.rr(0.8, 1.8);
        ctx.stroke();
      }
    }
    for (let i = 0, n = Math.round(area / 12000); i < n; i++) {
      const p = S.pt(0);
      const r = S.rr(1, 3.5);
      ctx.strokeStyle = ha('#d8ccff', 0.12);
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.arc(p[0], p[1], r, 0, TAU);
      ctx.stroke();
      ctx.fillStyle = ha('#ffffff', 0.12);
      ctx.fillRect(p[0] - r * 0.5, p[1] - r * 0.5, 1, 1);
    }
    ctx.restore();
  }

  const FLOOR = [floorVerdant, floorGlass, floorUndertow];
  const SETPIECE = [setVerdant, setGlass, setUndertow];
  const DECO = [decoVerdant, decoGlass, decoUndertow];

  // ---------------- Room-type floor motifs ----------------
  function motif(S) {
    const { ctx, th, cx, cy, R, w, h } = S;
    ctx.save();
    // slight 3/4 foreshortening
    ctx.translate(cx, cy);
    ctx.scale(1, 0.82);
    ctx.translate(-cx, -cy);
    switch (S.type) {
      case 'start': {
        const g = ctx.createRadialGradient(cx, cy, 10, cx, cy, 150);
        g.addColorStop(0, 'rgba(0,0,0,0.6)');
        g.addColorStop(0.5, 'rgba(0,0,0,0.35)');
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(cx, cy, 150, 0, TAU);
        ctx.fill();
        ctx.lineCap = 'round';
        for (let i = 0; i < 48; i++) {
          const a = R() * TAU, r0 = S.rr(30, 50), r1 = S.rr(80, 170);
          ctx.strokeStyle = 'rgba(0,0,0,' + S.rr(0.15, 0.35).toFixed(2) + ')';
          ctx.lineWidth = S.rr(1.5, 5);
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
          ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
          ctx.stroke();
        }
        ctx.strokeStyle = ha(th.edge, 0.12);
        ctx.lineWidth = 1.5;
        ctx.setLineDash([10, 6]);
        ctx.beginPath();
        ctx.arc(cx, cy, 52, 0, TAU);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.strokeStyle = 'rgba(0,0,0,0.5)';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(cx, cy, 30, 0, TAU);
        ctx.stroke();
        for (let i = 0; i < 3; i++) {
          const a = (i / 3) * TAU - Math.PI / 2;
          ctx.save();
          ctx.translate(cx + Math.cos(a) * 70, cy + Math.sin(a) * 70);
          ctx.rotate(a);
          ctx.fillStyle = 'rgba(0,0,0,0.55)';
          ctx.fillRect(-10, -6, 20, 12);
          ctx.fillStyle = ha('#ff9a4a', 0.16);
          ctx.fillRect(-9, -1, 18, 2);
          ctx.restore();
        }
        ctx.globalCompositeOperation = 'lighter';
        for (let i = 0; i < 26; i++) {
          const a = R() * TAU, d = S.rr(20, 110);
          ctx.fillStyle = ha('#ffb36b', S.rr(0.1, 0.3));
          ctx.fillRect(cx + Math.cos(a) * d, cy + Math.sin(a) * d, 1.5, 1.5);
        }
        softBlob(ctx, cx, cy, 40, '#ff8a3d', 0.04);
        break;
      }
      case 'treasure': {
        const gold = '#ffd27a';
        ctx.fillStyle = 'rgba(0,0,0,0.35)';
        poly(ctx, 8, 98, Math.PI / 8, cx + 3, cy + 6);
        ctx.fill();
        ctx.fillStyle = mix(th.wall, th.tile, 0.5);
        poly(ctx, 8, 96, Math.PI / 8, cx, cy);
        ctx.fill();
        ctx.strokeStyle = ha(gold, 0.16);
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.fillStyle = mix(th.tile, th.bg, 0.2);
        poly(ctx, 8, 76, Math.PI / 8, cx, cy);
        ctx.fill();
        ctx.strokeStyle = ha(gold, 0.1);
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = ha(gold, 0.22);
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * TAU + Math.PI / 8;
          ctx.fillRect(cx + Math.cos(a) * 86 - 2, cy + Math.sin(a) * 86 - 2, 4, 4);
        }
        ctx.globalCompositeOperation = 'lighter';
        softBlob(ctx, cx, cy, 90, gold, 0.035);
        break;
      }
      case 'shop': {
        const c = th.accent;
        ctx.strokeStyle = ha(c, 0.13);
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(cx, cy, 84, 0, TAU);
        ctx.stroke();
        ctx.lineWidth = 1;
        ctx.strokeStyle = ha(c, 0.09);
        ctx.beginPath();
        ctx.arc(cx, cy, 72, 0, TAU);
        ctx.stroke();
        ctx.beginPath();
        for (let i = 0; i < 36; i++) {
          const a = (i / 36) * TAU;
          ctx.moveTo(cx + Math.cos(a) * 72, cy + Math.sin(a) * 72);
          ctx.lineTo(cx + Math.cos(a) * (i % 3 ? 76 : 80), cy + Math.sin(a) * (i % 3 ? 76 : 80));
        }
        ctx.stroke();
        ctx.strokeStyle = ha(c, 0.11);
        ctx.lineWidth = 1.2;
        poly(ctx, 3, 66, -Math.PI / 2, cx, cy);
        ctx.stroke();
        poly(ctx, 3, 66, Math.PI / 2, cx, cy);
        ctx.stroke();
        poly(ctx, 6, 30, 0, cx, cy);
        ctx.stroke();
        ctx.fillStyle = ha(c, 0.18);
        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * TAU - Math.PI / 2;
          ctx.beginPath();
          ctx.arc(cx + Math.cos(a) * 66, cy + Math.sin(a) * 66, 3, 0, TAU);
          ctx.fill();
        }
        ctx.globalCompositeOperation = 'lighter';
        softBlob(ctx, cx, cy, 60, c, 0.03);
        break;
      }
      case 'graft': {
        const vc = '#9a4dff';
        const vein = (x, y, a, len, wd, d) => {
          let px = x, py = y;
          const pts = [[px, py]];
          for (let i = 0; i < 8; i++) {
            a += (R() - 0.5) * 0.7;
            px += (Math.cos(a) * len) / 8;
            py += (Math.sin(a) * len) / 8;
            pts.push([px, py]);
          }
          ctx.lineCap = 'round';
          for (let pass = 0; pass < 2; pass++) {
            ctx.beginPath();
            ctx.moveTo(pts[0][0], pts[0][1]);
            for (const q of pts) ctx.lineTo(q[0], q[1]);
            ctx.strokeStyle = pass ? ha(vc, 0.2) : 'rgba(0,0,0,0.4)';
            ctx.lineWidth = pass ? wd : wd + 2.5;
            ctx.stroke();
          }
          if (R() < 0.6) {
            ctx.fillStyle = ha('#c07cff', 0.2);
            ctx.beginPath();
            ctx.arc(px, py, wd * 0.9 + 1, 0, TAU);
            ctx.fill();
          }
          if (d > 0) {
            const q = pts[3 + ((R() * 4) | 0)];
            vein(q[0], q[1], a + S.rr(-1, 1), len * 0.55, wd * 0.6, d - 1);
            vein(q[0], q[1], a + S.rr(-1, 1), len * 0.45, wd * 0.6, d - 1);
          }
        };
        for (let i = 0; i < 11; i++) vein(cx, cy, (i / 11) * TAU + R() * 0.3, S.rr(80, 140), 4, 2);
        ctx.fillStyle = 'rgba(10,0,20,0.55)';
        blobPath(ctx, cx, cy, 26, R, 9, 0.2);
        ctx.fill();
        ctx.strokeStyle = ha(vc, 0.25);
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.globalCompositeOperation = 'lighter';
        softBlob(ctx, cx, cy, 70, vc, 0.05);
        break;
      }
      case 'malign': {
        const red = '#ff2a5a', vio = '#a62bff';
        const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, 140);
        g.addColorStop(0, 'rgba(30,0,16,0.55)');
        g.addColorStop(1, 'rgba(30,0,16,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(cx, cy, 140, 0, TAU);
        ctx.fill();
        const cracks = [];
        const jag = (x, y, a, len, d) => {
          const pts = [[x, y]];
          for (let i = 0; i < 7; i++) {
            a += (R() - 0.5) * 1.2;
            x += (Math.cos(a) * len) / 7;
            y += (Math.sin(a) * len) / 7;
            pts.push([x, y]);
          }
          cracks.push(pts);
          if (d > 0) jag(pts[3][0], pts[3][1], a + S.rr(-1.2, 1.2), len * 0.5, d - 1);
        };
        for (let i = 0; i < 9; i++) jag(cx, cy, (i / 9) * TAU + R() * 0.4, S.rr(90, 170), 1);
        const strokeAll = (col, lw) => {
          ctx.strokeStyle = col;
          ctx.lineWidth = lw;
          for (const pts of cracks) {
            ctx.beginPath();
            ctx.moveTo(pts[0][0], pts[0][1]);
            for (const q of pts) ctx.lineTo(q[0], q[1]);
            ctx.stroke();
          }
        };
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.globalCompositeOperation = 'lighter';
        strokeAll(ha(vio, 0.07), 8);
        strokeAll(ha(red, 0.2), 2);
        ctx.globalCompositeOperation = 'source-over';
        strokeAll('rgba(0,0,0,0.6)', 0.8);
        ctx.globalCompositeOperation = 'lighter';
        softBlob(ctx, cx, cy, 50, red, 0.06);
        break;
      }
      case 'boss': {
        const c = th.edge;
        const Rr = Math.min(w, h) * 0.36;
        const ring = (rad, lw, a) => {
          ctx.strokeStyle = 'rgba(0,0,0,0.45)';
          ctx.lineWidth = lw + 3;
          ctx.beginPath();
          ctx.arc(cx, cy, rad, 0, TAU);
          ctx.stroke();
          ctx.strokeStyle = ha(c, a);
          ctx.lineWidth = lw;
          ctx.beginPath();
          ctx.arc(cx, cy, rad, 0, TAU);
          ctx.stroke();
        };
        ring(Rr, 2.4, 0.2);
        ring(Rr * 0.9, 1, 0.12);
        ring(Rr * 0.34, 1.5, 0.14);
        ctx.strokeStyle = ha(c, 0.09);
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let i = 0; i < 72; i++) {
          const a = (i / 72) * TAU;
          const r2 = i % 6 ? Rr * 0.94 : Rr * 0.86;
          ctx.moveTo(cx + Math.cos(a) * Rr * 0.98, cy + Math.sin(a) * Rr * 0.98);
          ctx.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2);
        }
        ctx.stroke();
        for (let i = 0; i < 4; i++) {
          const a = (i / 4) * TAU;
          ctx.save();
          ctx.translate(cx + Math.cos(a) * Rr, cy + Math.sin(a) * Rr);
          ctx.rotate(a + Math.PI / 4);
          ctx.fillStyle = mix(th.wall, th.tile, 0.3);
          ctx.fillRect(-9, -9, 18, 18);
          ctx.strokeStyle = ha(c, 0.25);
          ctx.lineWidth = 1.2;
          ctx.strokeRect(-9, -9, 18, 18);
          ctx.fillStyle = ha(c, 0.35);
          ctx.fillRect(-2, -2, 4, 4);
          ctx.restore();
        }
        for (let i = 0; i < 8; i++) {
          const a = R() * TAU, d = S.rr(Rr * 0.3, Rr * 0.85);
          softBlob(ctx, cx + Math.cos(a) * d, cy + Math.sin(a) * d, S.rr(20, 40), '#000000', 0.35);
        }
        ctx.globalCompositeOperation = 'lighter';
        softBlob(ctx, cx, cy, Rr * 0.4, c, 0.025);
        break;
      }
      default:
        break;
    }
    ctx.restore();
  }

  // Darken toward the walls, plus a faint neon spill from the wall edge.
  function occlusion(S) {
    const { ctx, th, w, h, T } = S;
    const D = 90;
    const strip = (x0, y0, x1, y1, rx, ry, rw, rh) => {
      const g = ctx.createLinearGradient(x0, y0, x1, y1);
      g.addColorStop(0, 'rgba(0,0,0,0.5)');
      g.addColorStop(0.35, 'rgba(0,0,0,0.18)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(rx, ry, rw, rh);
    };
    strip(0, T, 0, T + D, 0, T, w, D);
    strip(0, h - T, 0, h - T - D, 0, h - T - D, w, D);
    strip(T, 0, T + D, 0, T, 0, D, h);
    strip(w - T, 0, w - T - D, 0, w - T - D, 0, D, h);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const spill = (x0, y0, x1, y1, rx, ry, rw, rh) => {
      const g = ctx.createLinearGradient(x0, y0, x1, y1);
      g.addColorStop(0, ha(th.edge, 0.07));
      g.addColorStop(1, ha(th.edge, 0));
      ctx.fillStyle = g;
      ctx.fillRect(rx, ry, rw, rh);
    };
    spill(0, T, 0, T + 22, T, T, w - 2 * T, 22);
    spill(0, h - T, 0, h - T - 22, T, h - T - 22, w - 2 * T, 22);
    spill(T, 0, T + 22, 0, T, T, 22, h - 2 * T);
    spill(w - T, 0, w - T - 22, 0, w - T - 22, T, 22, h - 2 * T);
    ctx.restore();
  }

  // Floor contact shadow + base debris under each block (blocks themselves are drawn by drawBlock).
  function blockBase(S, o) {
    const { ctx, th, ti } = S;
    const lvl = clamp((o.level | 0) || 1, 1, 3);
    const x = o.x, y = o.y, w = o.w, h = o.h;
    ctx.save();
    // long soft cast shadow to the south-east, grows with height
    ctx.shadowColor = 'rgba(0,0,0,0.8)';
    ctx.shadowBlur = 10 + lvl * 6;
    ctx.shadowOffsetX = 4 + lvl * 4;
    ctx.shadowOffsetY = 3 + lvl * 3;
    ctx.fillStyle = 'rgba(0,0,0,0.85)';
    ctx.fillRect(x, y, w, h);
    ctx.restore();
    // tight contact line at the front foot
    const g = ctx.createLinearGradient(0, y + h, 0, y + h + 10);
    g.addColorStop(0, 'rgba(0,0,0,0.6)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - 4, y + h, w + 8, 10);
    const R = mulberry32((o.seed | 0) * 31 + 7);
    const rr = (a, b) => a + R() * (b - a);
    if (ti === 0) {
      for (let i = 0; i < 3; i++) softBlob(ctx, x + rr(0, w), y + h + rr(-2, 8), rr(10, 22), th.deco, 0.6, 1.4, 0.6);
    } else if (ti === 1) {
      softBlob(ctx, x + w / 2, y + h + 4, Math.max(w, 40) * 0.62, th.deco, 0.65, 1, 0.28);
      softBlob(ctx, x + rr(0, w), y + h + 2, rr(14, 26), th.deco, 0.55, 1.5, 0.5);
    } else {
      ctx.fillStyle = 'rgba(0,0,0,0.3)';
      blobPath(ctx, x + rr(w * 0.2, w * 0.8), y + h + 8, rr(14, 26), R, 8, 0.3, 1.4, 0.4);
      ctx.fill();
      ctx.strokeStyle = ha(th.accent, 0.08);
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }

  // ---------------- Walls ----------------
  function walls(S) {
    const { ctx, th, w, h, T, D, R, ti } = S;
    const hT = T / 2;
    for (const side of SIDES) {
      const L = side === 'n' || side === 's' ? w : h;
      const door = !!S.doors[side];
      const inGap = (u, pad) => door && Math.abs(u) < D / 2 + (pad || 0);
      ctx.save();
      sideFrame(ctx, side, w, h, T);
      const g = ctx.createLinearGradient(0, -hT, 0, hT);
      g.addColorStop(0, shade(th.wall, -0.6));
      g.addColorStop(0.55, th.wall);
      g.addColorStop(1, shade(th.wall, 0.06));
      ctx.fillStyle = g;
      ctx.fillRect(-L / 2, -hT, L, T);
      let u = -L / 2 + T;
      while (u < L / 2 - T) {
        const len = Math.min(S.rr(70, 140), L / 2 - T - u);
        if (len > 16 && !(door && u < D / 2 + 14 && u + len > -D / 2 - 14)) {
          rrect(ctx, u + 3, -hT + 5, len - 6, T - 16, 2);
          ctx.fillStyle = shade(th.wall, S.rr(-0.12, 0.05));
          ctx.fill();
          ctx.strokeStyle = 'rgba(0,0,0,0.35)';
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.fillStyle = ha(th.edge, 0.08);
          ctx.fillRect(u + 5, -hT + 5.5, len - 10, 1);
          ctx.fillStyle = shade(th.wall, 0.25);
          ctx.fillRect(u + 6, hT - 16, 2, 2);
          ctx.fillRect(u + len - 8, hT - 16, 2, 2);
          const gk = R();
          if (gk < 0.25 && len > 50) {
            ctx.fillStyle = 'rgba(0,0,0,0.4)';
            for (let i = 0; i < 4; i++) ctx.fillRect(u + 12 + i * 6, -hT + 10, 3, 9);
          } else if (gk < 0.4 && len > 40) {
            ctx.fillStyle = ha(th.edge, 0.35);
            ctx.fillRect(u + len / 2 - 6, -hT + 12, 12, 2);
          }
        }
        if (!inGap(u, 14)) {
          ctx.fillStyle = 'rgba(0,0,0,0.55)';
          ctx.fillRect(u - 1, -hT, 2, T - 8);
          ctx.fillStyle = ha(th.edge, 0.06);
          ctx.fillRect(u + 1, -hT, 1, T - 8);
        }
        u += len;
      }
      // inner bevel lip
      ctx.fillStyle = mix(th.wall, th.edge, 0.2);
      ctx.fillRect(-L / 2, hT - 8, L, 8);
      ctx.fillStyle = 'rgba(0,0,0,0.4)';
      ctx.fillRect(-L / 2, hT - 9, L, 1.2);
      ctx.fillStyle = ha('#ffffff', 0.08);
      ctx.fillRect(-L / 2, hT - 7.5, L, 1);
      if (ti === 0) wallVines(S, L, inGap);
      else if (ti === 1) wallCrystals(S, L, inGap);
      else wallBarnacles(S, L, inGap);
      ctx.restore();
    }
    // corner caps
    for (const [x, y] of [[0, 0], [w - T, 0], [0, h - T], [w - T, h - T]]) {
      ctx.fillStyle = shade(th.wall, -0.35);
      ctx.fillRect(x, y, T, T);
      ctx.fillStyle = shade(th.wall, 0.04);
      ctx.fillRect(x + 6, y + 6, T - 12, T - 12);
      ctx.strokeStyle = 'rgba(0,0,0,0.5)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + 6, y + 6);
      ctx.moveTo(x + T, y);
      ctx.lineTo(x + T - 6, y + 6);
      ctx.moveTo(x, y + T);
      ctx.lineTo(x + 6, y + T - 6);
      ctx.moveTo(x + T, y + T);
      ctx.lineTo(x + T - 6, y + T - 6);
      ctx.stroke();
      ctx.strokeStyle = ha(th.edge, 0.2);
      ctx.strokeRect(x + 6.5, y + 6.5, T - 13, T - 13);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      softBlob(ctx, x + T / 2, y + T / 2, 12, th.edge, 0.25);
      ctx.restore();
      ctx.fillStyle = mix(th.edge, '#ffffff', 0.4);
      ctx.fillRect(x + T / 2 - 1.5, y + T / 2 - 1.5, 3, 3);
    }
    northFace(S);
    // glowing inner edge line (skips door gaps)
    ctx.save();
    for (let pass = 0; pass < 2; pass++) {
      ctx.shadowColor = th.edge;
      ctx.shadowBlur = pass ? 0 : 12;
      ctx.strokeStyle = pass ? ha('#ffffff', 0.45) : th.edge;
      ctx.lineWidth = pass ? 0.8 : 2.2;
      ctx.beginPath();
      for (const side of SIDES) {
        const L = side === 'n' || side === 's' ? w : h;
        ctx.save();
        sideFrame(ctx, side, w, h, T);
        const v = hT - 0.5;
        if (S.doors[side]) {
          ctx.moveTo(-L / 2 + T, v);
          ctx.lineTo(-D / 2 - 12, v);
          ctx.moveTo(D / 2 + 12, v);
          ctx.lineTo(L / 2 - T, v);
        } else {
          ctx.moveTo(-L / 2 + T, v);
          ctx.lineTo(L / 2 - T, v);
        }
        ctx.restore();
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  // 3/4 view: the inner north wall shows a front face (y 10..T) below its top cap.
  function northFace(S) {
    const { ctx, th, w, T, D, R, ti } = S;
    const top = 10, fh = T - top;
    const gx0 = w / 2 - D / 2, gx1 = w / 2 + D / 2;
    ctx.save();
    ctx.beginPath();
    if (S.doors.n) {
      ctx.rect(0, top, gx0, fh);
      ctx.rect(gx1, top, w - gx1, fh);
    } else ctx.rect(0, top, w, fh);
    ctx.clip();
    const g = ctx.createLinearGradient(0, top, 0, T);
    g.addColorStop(0, mix(th.wall, th.edge, 0.1));
    g.addColorStop(0.5, th.wall);
    g.addColorStop(1, shade(th.wall, -0.5));
    ctx.fillStyle = g;
    ctx.fillRect(0, top, w, fh);
    // pilasters + panels
    const pil = [];
    for (let x = S.rr(20, 60); x < w - 10; x += S.rr(96, 150)) pil.push(x);
    for (let i = 0; i < pil.length; i++) {
      const x0 = pil[i] + 14, x1 = i + 1 < pil.length ? pil[i + 1] : w;
      if (x1 - x0 > 12) {
        rrect(ctx, x0 + 3, top + 5, x1 - x0 - 6, fh - 13, 2);
        ctx.fillStyle = shade(th.wall, S.rr(-0.2, -0.05));
        ctx.fill();
        ctx.strokeStyle = 'rgba(0,0,0,0.4)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = ha(th.edge, 0.1);
        ctx.fillRect(x0 + 5, top + 5.5, x1 - x0 - 10, 1);
      }
    }
    for (const x of pil) {
      const pg = ctx.createLinearGradient(x, 0, x + 14, 0);
      pg.addColorStop(0, shade(th.wall, 0.16));
      pg.addColorStop(0.5, shade(th.wall, 0.02));
      pg.addColorStop(1, shade(th.wall, -0.35));
      ctx.fillStyle = pg;
      ctx.fillRect(x, top, 14, fh);
      ctx.fillStyle = 'rgba(0,0,0,0.5)';
      ctx.fillRect(x + 13, top, 1.5, fh);
    }
    // theme dressing
    if (ti === 0) {
      for (let i = 0, n = Math.round(w / 70); i < n; i++) {
        const x = S.rr(0, w), len = S.rr(10, fh + 6), sw = S.rr(-8, 8);
        ctx.lineCap = 'round';
        ctx.strokeStyle = 'rgba(2,10,6,0.75)';
        ctx.lineWidth = 3.4;
        ctx.beginPath();
        ctx.moveTo(x, top - 1);
        ctx.quadraticCurveTo(x + sw, top + len * 0.5, x + sw * 0.5, top + len);
        ctx.stroke();
        ctx.strokeStyle = mix(th.deco, th.accent, 0.16);
        ctx.lineWidth = 1.7;
        ctx.stroke();
        ctx.fillStyle = mix(th.deco, th.accent, 0.3, 0.9);
        for (let k = 1; k <= 3; k++) {
          const f = k / 4;
          ctx.beginPath();
          ctx.ellipse(x + sw * f * 0.8 + (k % 2 ? 2.6 : -2.6), top + len * f, 2.8, 1.3, k % 2 ? 0.6 : -0.6, 0, TAU);
          ctx.fill();
        }
        if (R() < 0.25) {
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          softBlob(ctx, x + sw * 0.5, top + len, 8, th.accent, 0.3);
          ctx.restore();
        }
      }
      for (let x = 0; x < w; x += S.rr(20, 50)) softBlob(ctx, x, top + 1, S.rr(8, 16), th.deco, 0.8, 1.8, 0.5);
    } else if (ti === 1) {
      ctx.fillStyle = ha(th.accent, 0.05);
      for (let k = 0; k < 3; k++) ctx.fillRect(0, top + 6 + k * 8, w, 2);
      for (let i = 0, n = Math.round(w / 90); i < n; i++) {
        const x = S.rr(10, w - 10);
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        softBlob(ctx, x, T - 6, 16, th.accent, 0.14);
        ctx.restore();
        for (let k = 0, m = 3 + ((R() * 3) | 0); k < m; k++) {
          const bx = x + S.rr(-7, 7), ht = S.rr(8, 22), wd = S.rr(2, 4), lean = S.rr(-5, 5);
          ctx.beginPath();
          ctx.moveTo(bx - wd, T);
          ctx.lineTo(bx + lean, T - ht);
          ctx.lineTo(bx + wd, T);
          ctx.closePath();
          const cg = ctx.createLinearGradient(bx - wd, 0, bx + wd, 0);
          cg.addColorStop(0, ha(th.accent, 0.55));
          cg.addColorStop(0.5, ha('#fff4d8', 0.6));
          cg.addColorStop(1, ha(th.wall, 0.8));
          ctx.fillStyle = cg;
          ctx.fill();
          ctx.strokeStyle = 'rgba(30,18,4,0.7)';
          ctx.lineWidth = 0.7;
          ctx.stroke();
        }
      }
      for (let x = 0; x < w; x += S.rr(30, 60)) softBlob(ctx, x, T, S.rr(10, 20), th.deco, 0.8, 1.8, 0.5);
    } else {
      // stone courses
      for (let row = 0; row < 2; row++) {
        let x = row ? -14 : 0;
        const y0 = top + 3 + row * 12;
        while (x < w) {
          const bw = S.rr(22, 40);
          ctx.fillStyle = 'rgba(0,0,0,0.3)';
          ctx.fillRect(x, y0 + 11, bw, 1);
          ctx.fillRect(x + bw - 1, y0, 1, 12);
          ctx.fillStyle = ha(th.edge, 0.06);
          ctx.fillRect(x + 1, y0 + 0.5, bw - 2, 1);
          x += bw;
        }
      }
      for (let i = 0, n = Math.round(w / 14); i < n; i++) {
        ctx.fillStyle = ha(th.accent, S.rr(0.03, 0.08));
        ctx.fillRect(S.rr(0, w), top, S.rr(1, 2), S.rr(6, fh));
      }
      for (let i = 0, n = Math.round(w / 60); i < n; i++) {
        const x0 = S.rr(0, w), y0 = S.rr(top + 6, T - 4);
        for (let k = 0; k < 5; k++) {
          const bx = x0 + S.rr(-8, 8), by = y0 + S.rr(-4, 4), r = S.rr(1.5, 3.5);
          ctx.fillStyle = mix(th.wall, th.deco, 0.7);
          ctx.beginPath();
          ctx.arc(bx, by, r, 0, TAU);
          ctx.fill();
          ctx.strokeStyle = ha(th.edge, 0.25);
          ctx.lineWidth = 0.6;
          ctx.stroke();
          ctx.fillStyle = 'rgba(0,0,0,0.6)';
          ctx.beginPath();
          ctx.arc(bx, by, r * 0.4, 0, TAU);
          ctx.fill();
        }
      }
      for (let x = 60; x < w - 40; x += S.rr(110, 180)) carvedGlyph(ctx, x, top + 14, 12, R, th.edge, 0.3);
    }
    // wall sconces on alternate pilasters
    for (let i = 0; i < pil.length; i += 2) {
      const lx = pil[i] + 7, ly = top + 9;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      softBlob(ctx, lx, ly + 4, 22, th.edge, 0.22);
      ctx.restore();
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillRect(lx - 3.5, ly - 2, 7, 6);
      ctx.fillStyle = mix(th.edge, '#ffffff', 0.45);
      ctx.fillRect(lx - 2, ly - 0.5, 4, 3);
    }
    // cap edge highlight + shadow under the cap, kick plate at the base
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fillRect(0, top + 1, w, 2.5);
    ctx.fillStyle = ha('#ffffff', 0.2);
    ctx.fillRect(0, top, w, 1);
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fillRect(0, T - 5, w, 5);
    ctx.restore();
  }

  function wallVines(S, L, inGap) {
    const { ctx, th, T, R } = S;
    const hT = T / 2;
    const n = Math.round(L / 80);
    for (let i = 0; i < n; i++) {
      const u0 = S.rr(-L / 2 + T, L / 2 - T);
      if (inGap(u0, 30)) continue;
      const drop = S.rr(4, 34);
      const sway = S.rr(-24, 24);
      const ex = u0 + sway, ey = hT + drop;
      const c1x = u0 + sway * 0.2, c1y = -hT + 14, c2x = u0 + sway, c2y = hT - 6;
      ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(2,10,6,0.7)';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(u0, -hT);
      ctx.bezierCurveTo(c1x, c1y, c2x, c2y, ex, ey);
      ctx.stroke();
      ctx.strokeStyle = mix(th.deco, th.accent, 0.12);
      ctx.lineWidth = 2;
      ctx.stroke();
      for (let k = 0; k < 6; k++) {
        const f = (k + 0.5) / 6, m = 1 - f;
        const bx = m * m * m * u0 + 3 * m * m * f * c1x + 3 * m * f * f * c2x + f * f * f * ex;
        const by = m * m * m * -hT + 3 * m * m * f * c1y + 3 * m * f * f * c2y + f * f * f * ey;
        const sd = k % 2 ? 1 : -1;
        ctx.save();
        ctx.translate(bx, by);
        ctx.rotate(sd * 0.9 + Math.PI / 2 + (R() - 0.5) * 0.5);
        ctx.fillStyle = mix(th.deco, th.accent, S.rr(0.1, 0.3), 0.85);
        ctx.beginPath();
        ctx.ellipse(4, 0, 4.5, 2, 0, 0, TAU);
        ctx.fill();
        ctx.restore();
      }
      if (R() < 0.4) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        softBlob(ctx, ex, ey, 10, th.accent, 0.25);
        ctx.restore();
        ctx.fillStyle = mix(th.accent, '#ffffff', 0.3);
        ctx.beginPath();
        ctx.arc(ex, ey, 1.8, 0, TAU);
        ctx.fill();
      }
    }
    for (let i = 0, m = Math.round(L / 50); i < m; i++) {
      const u = S.rr(-L / 2 + T, L / 2 - T);
      if (inGap(u, 14)) continue;
      softBlob(ctx, u, hT - 3, S.rr(10, 22), th.deco, 0.65, 1.6, 0.55);
    }
  }

  function wallCrystals(S, L, inGap) {
    const { ctx, th, T, R } = S;
    const hT = T / 2;
    const n = Math.round(L / 110);
    for (let i = 0; i < n; i++) {
      const u0 = S.rr(-L / 2 + T + 10, L / 2 - T - 10);
      if (inGap(u0, 30)) continue;
      const v0 = S.rr(-hT + 6, hT - 6);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      softBlob(ctx, u0, v0, 20, th.accent, 0.1);
      ctx.restore();
      const m = 3 + ((R() * 4) | 0);
      for (let k = 0; k < m; k++) {
        const a = Math.PI / 2 + S.rr(-1.1, 1.1);
        const len = S.rr(8, 22), wd = S.rr(2.5, 5);
        const tx = u0 + Math.cos(a) * len, ty = Math.min(hT + 6, v0 + Math.sin(a) * len);
        const nx = -Math.sin(a) * wd, ny = Math.cos(a) * wd;
        ctx.beginPath();
        ctx.moveTo(u0 + nx, v0 + ny);
        ctx.lineTo(tx, ty);
        ctx.lineTo(u0 - nx, v0 - ny);
        ctx.closePath();
        const g = ctx.createLinearGradient(u0, v0, tx, ty);
        g.addColorStop(0, ha(th.accent, 0.15));
        g.addColorStop(1, ha(th.accent, 0.6));
        ctx.fillStyle = g;
        ctx.fill();
        ctx.strokeStyle = ha('#fff1c8', 0.45);
        ctx.lineWidth = 0.7;
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(u0, v0);
        ctx.lineTo(tx, ty);
        ctx.strokeStyle = ha('#ffffff', 0.25);
        ctx.stroke();
      }
    }
    for (let i = 0, m = Math.round(L / 60); i < m; i++) {
      const u = S.rr(-L / 2 + T, L / 2 - T);
      if (inGap(u, 10)) continue;
      softBlob(ctx, u, hT - 2, S.rr(12, 24), th.deco, 0.7, 1.7, 0.5);
    }
  }

  function wallBarnacles(S, L, inGap) {
    const { ctx, th, T, R } = S;
    const hT = T / 2;
    for (let i = 0, n = Math.round(L / 18); i < n; i++) {
      const u = S.rr(-L / 2 + T, L / 2 - T);
      if (inGap(u, 14)) continue;
      ctx.fillStyle = ha(th.accent, S.rr(0.03, 0.07));
      ctx.fillRect(u, -hT, S.rr(1, 2.2), S.rr(10, T - 6));
    }
    for (let u = -L / 2 + T + 30; u < L / 2 - T - 20; u += S.rr(50, 80)) {
      if (inGap(u, 20)) continue;
      carvedGlyph(ctx, u, -4, 12, R, th.edge, 0.22);
    }
    for (let i = 0, n = Math.round(L / 70); i < n; i++) {
      const u0 = S.rr(-L / 2 + T, L / 2 - T);
      if (inGap(u0, 24)) continue;
      const v0 = S.rr(-hT + 6, hT - 4);
      const m = 3 + ((R() * 6) | 0);
      for (let k = 0; k < m; k++) {
        const bx = u0 + S.rr(-10, 10), by = Math.min(hT + 2, v0 + S.rr(-6, 6)), r = S.rr(1.8, 4.5);
        ctx.fillStyle = 'rgba(0,0,0,0.4)';
        ctx.beginPath();
        ctx.arc(bx + 0.8, by + 1.2, r, 0, TAU);
        ctx.fill();
        ctx.fillStyle = mix(th.wall, th.deco, 0.6);
        ctx.beginPath();
        ctx.arc(bx, by, r, 0, TAU);
        ctx.fill();
        ctx.strokeStyle = ha(th.edge, 0.3);
        ctx.lineWidth = 0.7;
        ctx.stroke();
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        ctx.beginPath();
        ctx.arc(bx, by, r * 0.38, 0, TAU);
        ctx.fill();
      }
    }
    for (let i = 0, n = Math.round(L / 140); i < n; i++) {
      const u = S.rr(-L / 2 + T, L / 2 - T);
      if (inGap(u, 20)) continue;
      coral(S, u, hT - 2, Math.PI / 2 + S.rr(-0.6, 0.6), S.rr(6, 10), 2.2, 2);
    }
  }

  // ---------------- Doors ----------------
  function doors(S) {
    const { ctx, th, w, h, T, D } = S;
    const hT = T / 2;
    for (const side of SIDES) {
      if (!S.doors[side]) continue;
      ctx.save();
      sideFrame(ctx, side, w, h, T);
      const g = ctx.createLinearGradient(0, -hT, 0, hT);
      g.addColorStop(0, '#000000');
      g.addColorStop(0.6, shade(th.bg, -0.5));
      g.addColorStop(1, th.bg);
      ctx.fillStyle = g;
      ctx.fillRect(-D / 2, -hT, D, T);
      ctx.strokeStyle = ha(th.edge, 0.12);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      for (let k = 0; k < 3; k++) {
        const v = hT - 8 - k * 10;
        ctx.moveTo(-14, v + 5);
        ctx.lineTo(0, v - 2);
        ctx.lineTo(14, v + 5);
      }
      ctx.stroke();
      ctx.fillStyle = ha(th.edge, 0.08);
      ctx.fillRect(-D / 2 + 6, -hT, 1, T);
      ctx.fillRect(D / 2 - 7, -hT, 1, T);
      ctx.setLineDash([6, 5]);
      ctx.strokeStyle = ha(th.edge, 0.25);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(-D / 2, hT - 0.5);
      ctx.lineTo(D / 2, hT - 0.5);
      ctx.stroke();
      ctx.setLineDash([]);
      for (const s of [-1, 1]) {
        const px = s > 0 ? D / 2 : -D / 2 - 12;
        ctx.fillStyle = 'rgba(0,0,0,0.5)';
        ctx.fillRect(px + 2, -hT, 12, T + 10);
        const pg = ctx.createLinearGradient(px, 0, px + 12, 0);
        pg.addColorStop(0, shade(th.wall, 0.12));
        pg.addColorStop(1, shade(th.wall, -0.2));
        ctx.fillStyle = pg;
        rrect(ctx, px, -hT, 12, T + 7, 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(0,0,0,0.6)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = ha(th.edge, 0.15);
        ctx.fillRect(px + 2, -hT + 4, 8, 1);
        ctx.fillRect(px + 2, -hT + 12, 8, 1);
        ctx.save();
        ctx.shadowColor = th.edge;
        ctx.shadowBlur = 12;
        ctx.fillStyle = th.edge;
        ctx.fillRect(s > 0 ? px : px + 10, -hT + 3, 2, T + 1);
        ctx.restore();
        ctx.fillStyle = ha('#ffffff', 0.7);
        ctx.fillRect(s > 0 ? px + 0.5 : px + 10.5, -hT + 5, 1, T - 3);
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        softBlob(ctx, px + 6, hT + 3, 22, th.edge, 0.22);
        ctx.restore();
        ctx.fillStyle = mix(th.edge, '#ffffff', 0.5);
        ctx.fillRect(px + 4, hT + 1, 4, 3);
      }
      ctx.restore();
    }
  }

  // ------------------------------------------------------------------
  // Blocks (3/4 view, cached by core). Footprint x,y,w,h; top face lifted by H = 22·level.
  // ------------------------------------------------------------------
  const UNIT = 22;
  function drawBlock(ctx, o, theme, themeIndex) {
    const th = theme || DEFAULT_THEME;
    const ti = themeIdx(themeIndex, th);
    const lvl = clamp((o.level | 0) || 1, 1, 3);
    const H = UNIT * lvl;
    const x = o.x, y = o.y, w = o.w, h = o.h;
    const R = mulberry32(((o.seed | 0) * 7919) ^ (ti * 131 + lvl * 17 + 7));
    const B = { ctx, th, ti, R, rr: (a, b) => a + R() * (b - a), lvl, x, y, w, h, H, ty: y - H, fy: y + h - H };
    const low = lvl === 1;
    ctx.save();
    // ---- front (south) face ----
    blockFront(B);
    // ---- top face ----
    ctx.save();
    rrect(ctx, x, B.ty, w, h, 3);
    ctx.clip();
    if (low) blockTopLow(B);
    else blockTopTall(B);
    ctx.restore();
    // silhouette outline
    ctx.strokeStyle = 'rgba(0,0,0,0.7)';
    ctx.lineWidth = 1;
    rrect(ctx, x + 0.5, B.ty + 0.5, w - 1, h + H - 1, 3);
    ctx.stroke();
    // rim: low cover gets a lit front grip edge, tall blocks a dim rim
    if (low) {
      ctx.strokeStyle = ha(th.edge, 0.5);
      ctx.lineWidth = 1.1;
      rrect(ctx, x + 1, B.ty + 1, w - 2, h - 2, 3);
      ctx.stroke();
      ctx.save();
      ctx.shadowColor = th.edge;
      ctx.shadowBlur = 9;
      ctx.fillStyle = th.edge;
      ctx.fillRect(x + 2, B.fy - 2.2, w - 4, 2.2);
      ctx.restore();
      ctx.fillStyle = ha('#ffffff', 0.75);
      ctx.fillRect(x + 3, B.fy - 1.8, w - 6, 0.9);
    } else {
      ctx.strokeStyle = ha(th.edge, 0.5);
      ctx.lineWidth = 1.2;
      rrect(ctx, x + 1, B.ty + 1, w - 2, h - 2, 3);
      ctx.stroke();
      ctx.fillStyle = ha(th.edge, 0.35);
      ctx.fillRect(x + 2, B.fy - 0.5, w - 4, 1);
    }
    // clutter that rises above the top face
    if (!low) blockClutter(B);
    ctx.restore();
  }

  function blockFront(B) {
    const { ctx, th, ti, x, w, fy, H, lvl, R } = B;
    const low = lvl === 1;
    const g = ctx.createLinearGradient(0, fy, 0, fy + H);
    if (low) {
      g.addColorStop(0, mix(th.wall, th.edge, 0.08));
      g.addColorStop(1, shade(th.wall, -0.45));
    } else {
      g.addColorStop(0, shade(th.wall, -0.2));
      g.addColorStop(1, shade(th.wall, -0.65));
    }
    ctx.fillStyle = g;
    rrect(ctx, x, fy - 3, w, H + 3, 3);
    ctx.fill();
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, fy, w, H);
    ctx.clip();
    for (let i = 0; i < lvl; i++) {
      const by = fy + i * UNIT;
      // per-layer tint
      ctx.fillStyle = i % 2 ? 'rgba(0,0,0,0.12)' : 'rgba(255,255,255,0.02)';
      ctx.fillRect(x, by, w, UNIT);
      if (ti === 0) {
        // hull plating: panel seams, vents, rivets
        ctx.fillStyle = 'rgba(0,0,0,0.4)';
        for (let u = x + 26 + ((R() * 14) | 0); u < x + w - 6; u += 26 + ((R() * 18) | 0)) ctx.fillRect(u, by, 1.5, UNIT);
        ctx.fillStyle = shade(th.wall, 0.25);
        for (let u = x + 5; u < x + w - 4; u += 13) ctx.fillRect(u, by + 3, 1.5, 1.5);
        if (w > 44 && R() < 0.7) {
          const vx = x + B.rr(8, w - 30);
          ctx.fillStyle = 'rgba(0,0,0,0.5)';
          for (let k = 0; k < 3; k++) ctx.fillRect(vx, by + 8 + k * 4, 20, 2);
        }
        if (low) {
          // painted warning chevrons on the barricade face
          ctx.fillStyle = ha(th.edge, 0.18);
          for (let u = x + 8; u < x + w - 12; u += 14) {
            ctx.beginPath();
            ctx.moveTo(u, by + 6);
            ctx.lineTo(u + 5, by + 11);
            ctx.lineTo(u, by + 16);
            ctx.lineTo(u + 3, by + 16);
            ctx.lineTo(u + 8, by + 11);
            ctx.lineTo(u + 3, by + 6);
            ctx.closePath();
            ctx.fill();
          }
        }
      } else if (ti === 1) {
        // glass strata: vertical translucent streaks
        for (let u = x + 2; u < x + w - 2; u += B.rr(4, 10)) {
          ctx.fillStyle = ha(R() < 0.5 ? th.accent : '#000000', B.rr(0.04, low ? 0.14 : 0.1));
          ctx.fillRect(u, by, B.rr(1, 3), UNIT);
        }
        ctx.strokeStyle = ha('#ffe7b0', 0.15);
        ctx.lineWidth = 0.7;
        ctx.beginPath();
        const cxp = x + B.rr(6, w - 6);
        ctx.moveTo(cxp, by + 2);
        ctx.lineTo(cxp + B.rr(-6, 6), by + UNIT * 0.5);
        ctx.lineTo(cxp + B.rr(-6, 6), by + UNIT - 2);
        ctx.stroke();
        if (low) {
          const sg = ctx.createLinearGradient(x, 0, x + w, 0);
          sg.addColorStop(0, ha(th.accent, 0));
          sg.addColorStop(0.3, ha(th.accent, 0.12));
          sg.addColorStop(0.45, ha(th.accent, 0));
          ctx.fillStyle = sg;
          ctx.fillRect(x, by, w, UNIT);
        }
      } else {
        // stone courses: staggered bricks
        let u = x - (i % 2 ? 12 : 0);
        while (u < x + w) {
          const bw = B.rr(18, 34);
          ctx.fillStyle = shade(th.wall, B.rr(-0.15, 0.06));
          ctx.fillRect(u + 1, by + 1.5, bw - 2, UNIT - 3);
          ctx.fillStyle = ha(th.edge, 0.07);
          ctx.fillRect(u + 1, by + 1.5, bw - 2, 1);
          u += bw;
        }
        for (let k = 0; k < 3; k++) {
          ctx.fillStyle = ha(th.accent, B.rr(0.04, 0.08));
          ctx.fillRect(x + B.rr(2, w - 2), by, 1.2, B.rr(6, UNIT));
        }
      }
      // ledge between stacked units
      if (i > 0) {
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        ctx.fillRect(x, by, w, 2.5);
        ctx.fillStyle = ha(th.edge, 0.18);
        ctx.fillRect(x, by - 1, w, 1);
      }
    }
    // side shading: lit west edge, dark east edge
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.fillRect(x, fy, 2, H);
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fillRect(x + w - 3, fy, 3, H);
    // foot AO
    const ag = ctx.createLinearGradient(0, fy + H - 6, 0, fy + H);
    ag.addColorStop(0, 'rgba(0,0,0,0)');
    ag.addColorStop(1, 'rgba(0,0,0,0.55)');
    ctx.fillStyle = ag;
    ctx.fillRect(x, fy + H - 6, w, 6);
    ctx.restore();
    // verdant: vines hanging down the face
    if (ti === 0) {
      const nv = Math.max(1, Math.round(w / (low ? 50 : 30)));
      for (let i = 0; i < nv; i++) {
        if (R() < 0.35) continue;
        const vx = x + B.rr(5, w - 5), len = B.rr(H * 0.35, H * (low ? 0.6 : 0.95));
        const sw = B.rr(-5, 5);
        ctx.lineCap = 'round';
        ctx.strokeStyle = 'rgba(2,10,6,0.75)';
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        ctx.moveTo(vx, fy - 1);
        ctx.quadraticCurveTo(vx + sw, fy + len * 0.5, vx + sw * 0.4, fy + len);
        ctx.stroke();
        ctx.strokeStyle = mix(th.deco, th.accent, 0.22);
        ctx.lineWidth = 1.6;
        ctx.stroke();
        ctx.fillStyle = mix(th.deco, th.accent, 0.35, 0.9);
        for (let k = 1; k <= 3; k++) {
          const f = k / 4;
          ctx.beginPath();
          ctx.ellipse(vx + sw * f + (k % 2 ? 2.5 : -2.5), fy + len * f, 2.6, 1.3, k % 2 ? 0.5 : -0.5, 0, TAU);
          ctx.fill();
        }
      }
    } else if (ti === 2 && !low) {
      // barnacles on the tall face
      for (let i = 0; i < 4 + lvl * 2; i++) {
        const bx = x + B.rr(4, w - 4), by = fy + B.rr(4, H - 4), r = B.rr(1.5, 3.4);
        ctx.fillStyle = mix(th.wall, th.deco, 0.7);
        ctx.beginPath();
        ctx.arc(bx, by, r, 0, TAU);
        ctx.fill();
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        ctx.beginPath();
        ctx.arc(bx, by, r * 0.4, 0, TAU);
        ctx.fill();
      }
    }
  }

  // Low cover top (vaultable): a barricade / broken hull plate / low glass ledge with a worn, lit top edge.
  function blockTopLow(B) {
    const { ctx, th, ti, x, w, h, ty, R } = B;
    const g = ctx.createLinearGradient(x, ty, x, ty + h);
    g.addColorStop(0, mix(th.wall, th.edge, 0.08));
    g.addColorStop(1, mix(th.wall, th.edge, 0.2));
    ctx.fillStyle = g;
    ctx.fillRect(x, ty, w, h);
    if (ti === 0) {
      // broken hull plate: seams, rivets, scuffs and a hazard band along the back
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      for (let u = x + B.rr(18, 30); u < x + w - 8; u += B.rr(22, 34)) ctx.fillRect(u, ty, 1.4, h);
      ctx.fillStyle = shade(th.wall, 0.35);
      for (let u = x + 5; u < x + w - 4; u += 12) ctx.fillRect(u, ty + h - 6, 1.5, 1.5);
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, ty + 2, w, Math.min(5, h * 0.25));
      ctx.clip();
      ctx.fillStyle = ha(th.edge, 0.45);
      for (let u = x - 10; u < x + w + 10; u += 9) {
        ctx.beginPath();
        ctx.moveTo(u, ty + 8);
        ctx.lineTo(u + 4, ty + 8);
        ctx.lineTo(u + 9, ty);
        ctx.lineTo(u + 5, ty);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
      // jagged broken corner
      ctx.fillStyle = shade(th.wall, -0.5);
      const bx = R() < 0.5 ? x : x + w;
      const sd = bx === x ? 1 : -1;
      ctx.beginPath();
      ctx.moveTo(bx, ty);
      ctx.lineTo(bx + sd * B.rr(6, 12), ty);
      ctx.lineTo(bx + sd * B.rr(2, 6), ty + h * 0.4);
      ctx.lineTo(bx + sd * B.rr(4, 9), ty + h * 0.7);
      ctx.lineTo(bx, ty + h);
      ctx.closePath();
      ctx.fill();
    } else if (ti === 1) {
      // low glass ledge: translucent amber with facets and a sheen band
      const sg = ctx.createLinearGradient(x, ty, x + w, ty + h);
      sg.addColorStop(0, ha('#fff3d0', 0));
      sg.addColorStop(0.3, ha('#fff3d0', 0.14));
      sg.addColorStop(0.38, ha('#fff3d0', 0));
      sg.addColorStop(0.6, ha('#fff3d0', 0.06));
      sg.addColorStop(0.64, ha('#fff3d0', 0));
      ctx.fillStyle = sg;
      ctx.fillRect(x, ty, w, h);
      ctx.strokeStyle = ha('#ffe7b0', 0.2);
      ctx.lineWidth = 0.8;
      const S = { ctx, R };
      for (let i = 0, n = 1 + Math.round(w / 40); i < n; i++) crack(S, x + B.rr(0, w), ty + B.rr(0, h), B.rr(8, 20), R() * TAU, 1);
    } else {
      // worn stone parapet: smooth patch where hands land, chipped ends
      const sg = ctx.createRadialGradient(x + w / 2, ty + h * 0.6, 2, x + w / 2, ty + h * 0.6, Math.max(w, h) * 0.5);
      sg.addColorStop(0, ha('#efe6ff', 0.1));
      sg.addColorStop(1, ha('#efe6ff', 0));
      ctx.fillStyle = sg;
      ctx.fillRect(x, ty, w, h);
      ctx.fillStyle = 'rgba(0,0,0,0.3)';
      for (let i = 0, n = Math.round((w * h) / 220); i < n; i++) {
        const px = R() < 0.5 ? x + B.rr(0, w * 0.25) : x + B.rr(w * 0.75, w);
        ctx.beginPath();
        ctx.arc(px, ty + B.rr(0, h), B.rr(0.6, 1.6), 0, TAU);
        ctx.fill();
      }
      ctx.strokeStyle = 'rgba(0,0,0,0.3)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let u = x + B.rr(20, 34); u < x + w - 10; u += B.rr(24, 40)) {
        ctx.moveTo(u, ty);
        ctx.lineTo(u + B.rr(-2, 2), ty + h);
      }
      ctx.stroke();
    }
    // worn grip edge along the front (the vault cue)
    ctx.fillStyle = ha('#ffffff', 0.1);
    ctx.fillRect(x + 3, ty + h - 6, w - 6, 3);
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.fillRect(x, ty, w, 1.5);
  }

  // Tall block top: dark, rough, occupied.
  function blockTopTall(B) {
    const { ctx, th, ti, x, w, h, ty, R, lvl } = B;
    const g = ctx.createLinearGradient(x, ty, x, ty + h);
    g.addColorStop(0, shade(th.wall, -0.12));
    g.addColorStop(1, shade(th.wall, -0.35));
    ctx.fillStyle = g;
    ctx.fillRect(x, ty, w, h);
    // grime / roughness
    for (let i = 0, n = Math.round((w * h) / 60); i < n; i++) {
      ctx.fillStyle = R() < 0.6 ? 'rgba(0,0,0,0.3)' : ha(th.deco, 0.5);
      ctx.fillRect(x + B.rr(0, w), ty + B.rr(0, h), B.rr(1, 2.5), B.rr(1, 2.5));
    }
    softBlob(ctx, x + w / 2, ty + h / 2, Math.max(w, h) * 0.6, '#000000', 0.25);
    if (ti === 0) {
      for (let i = 0, n = Math.max(2, Math.round((w * h) / 1400)); i < n; i++) {
        softBlob(ctx, x + B.rr(0, w), ty + B.rr(0, h), B.rr(8, 18), th.deco, 0.85);
      }
      // roots sprawling across
      const S = { ctx, th, R, rr: B.rr };
      for (let i = 0, n = 1 + Math.round(w / 60); i < n; i++) {
        root(S, x + B.rr(0, w), ty + B.rr(0, h), R() * TAU, B.rr(20, Math.max(30, w * 0.6)), B.rr(2.5, 4.5), 1);
      }
    } else if (ti === 1) {
      // fractured, sand-dusted top
      ctx.strokeStyle = ha('#ffe7b0', 0.16);
      ctx.lineWidth = 0.8;
      const S = { ctx, R };
      for (let i = 0, n = 2 + Math.round((w * h) / 1500); i < n; i++) crack(S, x + B.rr(0, w), ty + B.rr(0, h), B.rr(10, 26), R() * TAU, 1);
      for (let i = 0; i < 2; i++) softBlob(ctx, x + B.rr(0, w), ty + B.rr(0, h), B.rr(10, 22), th.deco, 0.7, 1.4, 0.7);
    } else {
      // pitted stone with a deep carved groove
      ctx.strokeStyle = 'rgba(0,0,0,0.5)';
      ctx.lineWidth = 2;
      rrect(ctx, x + 5, ty + 5, w - 10, h - 10, 3);
      ctx.stroke();
      for (let i = 0, n = Math.round((w * h) / 200); i < n; i++) {
        ctx.fillStyle = 'rgba(0,0,0,0.35)';
        ctx.beginPath();
        ctx.arc(x + B.rr(0, w), ty + B.rr(0, h), B.rr(0.6, 1.8), 0, TAU);
        ctx.fill();
      }
    }
    // stacked-height cue: inset ring per extra level
    ctx.strokeStyle = 'rgba(0,0,0,0.35)';
    ctx.lineWidth = 1;
    for (let k = 1; k < lvl; k++) {
      const ins = 3 + k * 3;
      if (w - 2 * ins < 8 || h - 2 * ins < 8) break;
      ctx.strokeRect(x + ins + 0.5, ty + ins + 0.5, w - 2 * ins - 1, h - 2 * ins - 1);
    }
  }

  // Clutter on tall blocks that may rise up to 12 px above the top face.
  function blockClutter(B) {
    const { ctx, th, ti, x, w, h, ty, R } = B;
    if (ti === 0) {
      // spiky fronds and glowing fungi
      const n = Math.max(2, Math.round(w / 22));
      for (let i = 0; i < n; i++) {
        const fx = x + B.rr(5, w - 5), fy = ty + B.rr(4, h - 3);
        ctx.strokeStyle = mix(th.deco, th.accent, 0.3);
        ctx.lineWidth = 1.4;
        ctx.lineCap = 'round';
        ctx.beginPath();
        for (let k = 0; k < 5; k++) {
          const a = -Math.PI / 2 + (k - 2) * 0.38 + B.rr(-0.1, 0.1);
          const l = B.rr(5, 11);
          ctx.moveTo(fx, fy);
          ctx.lineTo(fx + Math.cos(a) * l, fy + Math.sin(a) * l);
        }
        ctx.stroke();
      }
      for (let i = 0; i < 2; i++) {
        const fx = x + B.rr(6, w - 6), fy = ty + B.rr(6, h - 4);
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        softBlob(ctx, fx, fy, 10, th.accent, 0.35);
        ctx.restore();
        ctx.fillStyle = mix(th.accent, '#ffffff', 0.3);
        ctx.beginPath();
        ctx.arc(fx, fy, 1.8, 0, TAU);
        ctx.fill();
      }
    } else if (ti === 1) {
      // glass spikes jutting upward
      const n = Math.max(2, Math.round(w / 16));
      for (let i = 0; i < n; i++) {
        const bx = x + B.rr(5, w - 5), by = ty + B.rr(h * 0.3, h - 3);
        const ht = B.rr(8, Math.min(22, by - (ty - 12))), wd = B.rr(2.5, 4.5), lean = B.rr(-3, 3);
        ctx.fillStyle = 'rgba(0,0,0,0.35)';
        ctx.beginPath();
        ctx.ellipse(bx + 1, by + 1, wd + 1, 1.6, 0, 0, TAU);
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(bx - wd, by);
        ctx.lineTo(bx + lean, by - ht);
        ctx.lineTo(bx + wd, by);
        ctx.closePath();
        const g = ctx.createLinearGradient(bx - wd, 0, bx + wd, 0);
        g.addColorStop(0, ha(th.accent, 0.75));
        g.addColorStop(0.5, ha('#fff6dc', 0.85));
        g.addColorStop(1, ha(th.wall, 0.9));
        ctx.fillStyle = g;
        ctx.fill();
        ctx.strokeStyle = ha('#2a1a06', 0.8);
        ctx.lineWidth = 0.8;
        ctx.stroke();
      }
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      sparkle(ctx, x + B.rr(6, w - 6), ty + B.rr(0, 4), 3.5, '#ffffff', 0.8);
      ctx.restore();
    } else {
      // coral and anemones on top
      const S = { ctx, th, R, rr: B.rr };
      const n = Math.max(1, Math.round(w / 30));
      for (let i = 0; i < n; i++) {
        const cx = x + B.rr(8, w - 8), cy = ty + B.rr(h * 0.35, h - 4);
        ctx.fillStyle = 'rgba(0,0,0,0.35)';
        ctx.beginPath();
        ctx.ellipse(cx + 1, cy + 1, 6, 2.5, 0, 0, TAU);
        ctx.fill();
        for (let k = 0; k < 3; k++) coral(S, cx, cy, -Math.PI / 2 + B.rr(-0.8, 0.8), B.rr(4, 7), 2.4, 2, 0.95);
      }
      if (w > 30) anemone(S, x + B.rr(6, w - 6), ty + B.rr(4, h - 4));
    }
  }

  // ------------------------------------------------------------------
  // Door barrier (per frame)
  // ------------------------------------------------------------------
  function drawDoorBarrier(ctx, side, t, color, w, h) {
    w = w || G.W || 960;
    h = h || G.H || 640;
    color = color || '#ff4f7b';
    t = t || 0;
    const D = G.DOOR || 112, T = G.T || 40;
    const hu = D / 2, hv = T / 2;
    let fl = 0.82 + 0.18 * Math.sin(t * 31) * Math.sin(t * 7.3);
    if (Math.sin(t * 3.1) + Math.sin(t * 5.7 + 1) > 1.8) fl *= 0.55;
    ctx.save();
    sideFrame(ctx, side, w, h, T);
    ctx.globalCompositeOperation = 'lighter';
    const g = ctx.createLinearGradient(0, -hv, 0, hv);
    g.addColorStop(0, ha(color, 0.04));
    g.addColorStop(0.75, ha(color, 0.2 * fl));
    g.addColorStop(1, ha(color, 0.38 * fl));
    ctx.fillStyle = g;
    ctx.fillRect(-hu, -hv, D, T);
    ctx.lineWidth = 1.2;
    for (let i = 0; i < 6; i++) {
      const f = (i / 6 + t * 0.55) % 1;
      const v = hv - f * T;
      ctx.strokeStyle = ha(color, (1 - f) * 0.55 * fl);
      ctx.beginPath();
      ctx.moveTo(-hu, v);
      ctx.lineTo(hu, v);
      ctx.stroke();
    }
    ctx.strokeStyle = ha(color, 0.45 * fl);
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    const off = (t * 46) % 16;
    for (let u = -hu - 16 + off; u < hu; u += 16) {
      const a = Math.max(-hu, u), b = Math.min(hu, u + 8);
      if (b <= a) continue;
      ctx.moveTo(a, hv - 6);
      ctx.lineTo(b, hv - 11);
    }
    ctx.stroke();
    ctx.strokeStyle = ha('#ffffff', 0.45 * fl);
    ctx.lineWidth = 1;
    ctx.beginPath();
    const seed = Math.floor(t * 14);
    for (let k = 0; k <= 14; k++) {
      const u = -hu + (k / 14) * D;
      const n = Math.sin(seed * 12.9898 + k * 78.233) * 43758.5453;
      const v = hv - 18 + (n - Math.floor(n) - 0.5) * 10;
      if (k) ctx.lineTo(u, v);
      else ctx.moveTo(u, v);
    }
    ctx.stroke();
    ctx.save();
    ctx.shadowColor = color;
    ctx.shadowBlur = 14;
    ctx.fillStyle = ha(color, 0.95 * fl);
    ctx.fillRect(-hu, hv - 3, D, 2.5);
    ctx.restore();
    ctx.fillStyle = ha('#ffffff', 0.7 * fl);
    ctx.fillRect(-hu, hv - 2.4, D, 1);
    for (const s of [-1, 1]) {
      ctx.fillStyle = ha('#ffffff', 0.9);
      ctx.fillRect(s * hu - (s > 0 ? 3 : 0), -hv + 4, 3, T - 6);
      glowAt(ctx, color, s * hu, hv - 2, 6, 0.7 * fl);
    }
    ctx.restore();
  }

  // ------------------------------------------------------------------
  // Player: articulated exo-suit with continuous animation
  // ------------------------------------------------------------------
  const SUIT = { body: '#c9d3e6', dark: '#121826', mid: '#7f8ba6', pad: '#e8eef8', pack: '#4f5b78', gun: '#262d40', boot: '#3a4460' };
  const DOWN = { body: '#6b707c', dark: '#16181e', mid: '#4d525d', pad: '#80858f', pack: '#3c4049', gun: '#2a2d33', boot: '#33363d' };
  const SC = 1.2; // model scale
  const MELEE_CD = 0.65, MELEE_SWING = 0.18, MELEE_REACH = 74, MELEE_ARC = 1.25;
  const ANIM = new WeakMap();

  function palMix(k) {
    if (k <= 0.01) return SUIT;
    if (k >= 0.99) return DOWN;
    const o = {};
    for (const key in SUIT) o[key] = mixHex(SUIT[key], DOWN[key], k);
    return o;
  }

  function animState(p, t) {
    const aim = p.aim || 0;
    let s = ANIM.get(p);
    if (!s) {
      s = {
        t, x: p.x, y: p.y, phase: 0, spd: 0, legAng: aim, torso: aim, dashK: 0, dashAng: aim,
        downK: p.downed ? 1 : 0, airK: 0, airT: 0, swingDir: 1, lastMelee: p.meleeCd || 0, scarf: null, dt: 0,
      };
      ANIM.set(p, s);
    }
    let dt = t - s.t;
    if (!(dt > 0)) dt = 0;
    if (dt > 0.05) dt = 0.05;
    s.t = t;
    s.dt = dt;
    const dx = p.x - s.x, dy = p.y - s.y;
    const dist = Math.hypot(dx, dy);
    if (dist > 120) {
      // teleport: snap springs
      s.scarf = null;
      s.torso = aim;
      s.spd = 0;
      s.legAng = aim;
    } else if (dt > 0) {
      s.spd = approach(s.spd, Math.min(dist / dt, 420), 14, dt);
      if (dist > 0.02) {
        const ma = Math.atan2(dy, dx);
        // backpedal: legs face the aim side and stride in reverse
        const la = Math.abs(angDiff(aim, ma)) > Math.PI / 2 + 0.25 ? ma + Math.PI : ma;
        s.legAng += angDiff(s.legAng, la) * (1 - Math.exp(-16 * dt));
        s.phase += dist / 8.5;
      } else {
        s.legAng += angDiff(s.legAng, aim) * (1 - Math.exp(-3 * dt) * (s.spd < 20 ? 1 : 0));
      }
      s.torso += angDiff(s.torso, aim) * (1 - Math.exp(-22 * dt));
      const dashing = (p.dashT || 0) > 0;
      s.dashK = approach(s.dashK, dashing ? 1 : 0, dashing ? 45 : 9, dt);
      if (dashing) {
        const ddx = p.dashDx || p.vx || Math.cos(aim), ddy = p.dashDy || p.vy || Math.sin(aim);
        s.dashAng = Math.atan2(ddy, ddx);
      }
      s.downK = approach(s.downK, p.downed ? 1 : 0, p.downed ? 4.5 : 7, dt);
      s.airK = approach(s.airK, p.airborne ? 1 : 0, 16, dt);
      s.airT = p.airborne ? s.airT + dt : 0;
    }
    // keep the torso honest: never more than 0.28 rad off the real aim
    const td = angDiff(aim, s.torso);
    if (Math.abs(td) > 0.28) s.torso = aim + Math.sign(td) * 0.28;
    // new melee swing -> alternate direction
    const mc = p.meleeCd || 0;
    if (mc > s.lastMelee + 0.2) s.swingDir = -s.swingDir;
    s.lastMelee = mc;
    s.x = p.x;
    s.y = p.y;
    return s;
  }

  // Trailing scarf: spring chain in world space, drawn relative to the player.
  function updateScarf(s, ax, ay, back, dt, lift, slack) {
    const N = 6, L = 3.4;
    if (!s.scarf) {
      s.scarf = [];
      for (let i = 0; i < N; i++) s.scarf.push({ x: ax + Math.cos(back) * L * i, y: ay + Math.sin(back) * L * i, vx: 0, vy: 0 });
    }
    const sc = s.scarf;
    sc[0].x = ax;
    sc[0].y = ay;
    if (dt <= 0) return sc;
    const bx = Math.cos(back), by = Math.sin(back) + 0.35 * (1 - slack) - lift * 0.9;
    const bl = Math.hypot(bx, by) || 1;
    const K = 220 * (1 - slack * 0.8), Dmp = 9;
    for (let i = 1; i < N; i++) {
      const q = sc[i], pr = sc[i - 1];
      const rx = pr.x + (bx / bl) * L, ry = pr.y + (by / bl) * L;
      q.vx += (rx - q.x) * K * dt;
      q.vy += (ry - q.y) * K * dt + slack * 60 * dt;
      const d = Math.exp(-Dmp * dt);
      q.vx *= d;
      q.vy *= d;
      q.x += q.vx * dt;
      q.y += q.vy * dt;
      const ex = q.x - pr.x, ey = q.y - pr.y, el = Math.hypot(ex, ey) || 1;
      q.x = pr.x + (ex / el) * L;
      q.y = pr.y + (ey / el) * L;
    }
    return sc;
  }

  function limb(ctx, x0, y0, x1, y1, w, P) {
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.strokeStyle = P.dark;
    ctx.lineWidth = w + 1.8;
    ctx.stroke();
    ctx.strokeStyle = P.body;
    ctx.lineWidth = w;
    ctx.stroke();
  }

  function drawPlayer(ctx, p, t) {
    t = t || 0;
    const s = animState(p, t);
    const dt = s.dt;
    const col = p.color || '#7ff7ff';
    const aim = p.aim || 0;
    const dk = smooth(clamp(s.downK, 0, 1));
    const P = palMix(dk);
    const runK = clamp(s.spd / 170, 0, 1) * (1 - dk);
    const idleK = 1 - runK;
    const air = clamp(s.airK, 0, 1) * (1 - dk);
    const vz = p.vz || 0;
    const tuck = p.airborne ? air * (1 - clamp(Math.abs(vz) / 300, 0, 1)) : 0;
    const dash = clamp(s.dashK, 0, 1) * (1 - dk);
    const hurt = clamp((p.hurtT || 0) * 5, 0, 1) * (1 - dk);
    const blinkOff = !p.downed && (p.inv || 0) > 0 && Math.floor(t * 18) % 2 === 0;
    const breathe = Math.sin(t * 2.3 + (p.id || 0)) * idleK * (1 - dk);
    const sf = p.sinceFire;
    const rec = sf != null && sf >= 0 && sf < 0.35 && !p.downed ? 3.4 * Math.exp(-sf * 15) * Math.cos(sf * 26) : 0;

    // melee swing
    const mc = p.meleeCd || 0;
    const mprog = mc > 0 ? (MELEE_CD - mc) / MELEE_SWING : -1;
    const mOn = !p.downed && mprog >= 0 && mprog < 1.6;
    const mk = mOn ? clamp(mprog, 0, 1) : 0;
    const mEase = 1 - Math.pow(1 - mk, 3);
    const dir = s.swingDir;
    const bladeA = aim + dir * (-MELEE_ARC + 2 * MELEE_ARC * mEase);
    const mBlend = mOn ? (mprog < 1 ? Math.min(1, mprog * 6 + 0.4) : clamp(1 - (mprog - 1) / 0.6, 0, 1)) : 0;

    // jump squash & stretch (screen space, y = up axis in 3/4 view)
    let stretch = 0;
    if (p.airborne) {
      const crouch = s.airT < 0.07 ? Math.sin((s.airT / 0.07) * Math.PI) : 0;
      stretch = (vz > 0 ? clamp(vz / 300, 0, 1) * 0.9 : clamp(-vz / 450, 0, 1) * 0.45) * air - crouch * 0.9;
    }
    const lt = p.landT || 0;
    const land = lt > 0 && !p.airborne ? Math.pow(Math.sin(Math.PI * clamp(1 - lt / 0.15, 0, 1)), 0.7) : 0;
    const sqx = 1 - 0.09 * stretch + 0.18 * land;
    const sqy = 1 + 0.15 * stretch - 0.16 * land;

    // angles
    const twist = mBlend * dir * (-0.45 + 0.9 * mEase);
    const sway = Math.sin(s.phase) * 0.07 * runK;
    const torsoA = s.torso + twist + sway + dk * 1.35 + Math.sin(t * 47) * 0.1 * hurt;
    const legA = s.legAng + dk * 1.2;
    const gunA = aim + dk * 2.3;
    const headA = aim + dk * 0.9 - Math.sin(t * 40) * 0.12 * hurt;

    ctx.save();
    ctx.translate(p.x, p.y);

    // ambient glow
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    glowAt(ctx, p.downed ? '#7a7f88' : col, 0, 0, 8, p.downed ? 0.12 : 0.22 + dash * 0.3);
    ctx.restore();

    // revive ring when downed
    if (dk > 0.02) {
      ctx.save();
      ctx.strokeStyle = ha(col, (0.45 + 0.25 * Math.sin(t * 4)) * dk);
      ctx.lineWidth = 1.5;
      ctx.setLineDash([5, 5]);
      ctx.lineDashOffset = -t * 12;
      ctx.beginPath();
      ctx.arc(0, 0, 24, 0, TAU);
      ctx.stroke();
      ctx.restore();
    }

    // dash speed streaks
    if (dash > 0.05) {
      const va = s.dashAng;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = ha(col, 0.55 * dash);
      ctx.lineWidth = 1.3;
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (let k = -1; k <= 1; k++) {
        const ox = -Math.sin(va) * k * 7, oy = Math.cos(va) * k * 7;
        const l0 = 12, l1 = 30 - Math.abs(k) * 8;
        ctx.moveTo(ox - Math.cos(va) * l0, oy - Math.sin(va) * l0);
        ctx.lineTo(ox - Math.cos(va) * l1, oy - Math.sin(va) * l1);
      }
      ctx.stroke();
      ctx.restore();
    }

    // scarf (world-space spring, drawn under the body)
    const back = torsoA + Math.PI;
    const ax = Math.cos(back) * 4.2 * SC, ay = Math.sin(back) * 4.2 * SC - 1;
    const sc = updateScarf(s, p.x + ax, p.y + ay, back, dt, air, dk);
    ctx.save();
    if (blinkOff) ctx.globalAlpha = 0.3;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < sc.length - 1; i++) {
        const wd = 3.6 - i * 0.45;
        ctx.beginPath();
        ctx.moveTo(sc[i].x - p.x, sc[i].y - p.y);
        ctx.lineTo(sc[i + 1].x - p.x, sc[i + 1].y - p.y);
        ctx.strokeStyle = pass ? mix(col, P.dark, 0.25 + dk * 0.5) : P.dark;
        ctx.lineWidth = pass ? wd : wd + 1.8;
        ctx.stroke();
      }
    }
    ctx.restore();

    // ---- body transform stack ----
    ctx.save();
    if (blinkOff) ctx.globalAlpha = 0.3;
    // flinch and dash lean
    ctx.translate(-Math.cos(aim) * 2.2 * hurt + Math.cos(s.dashAng) * 3 * dash, -Math.sin(aim) * 2.2 * hurt + Math.sin(s.dashAng) * 3 * dash);
    // landing squash / jump stretch around the feet
    ctx.translate(0, 5);
    ctx.scale(sqx, sqy);
    ctx.translate(0, -5);
    // dash stretch along the dash direction
    if (dash > 0.01) {
      ctx.rotate(s.dashAng);
      ctx.scale(1 + 0.28 * dash, 1 - 0.15 * dash);
      ctx.rotate(-s.dashAng);
    }
    const ms = SC * (1 + 0.08 * tuck) * (1 - 0.06 * dk);
    ctx.scale(ms, ms);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    // legs (face the movement direction)
    ctx.save();
    ctx.rotate(legA);
    if (dk > 0) ctx.scale(1, 1 - 0.1 * dk);
    const strideAmp = 6.5 * runK * (1 - tuck) * (1 - dash * 0.6);
    for (const sd of [-1, 1]) {
      const ph = s.phase + (sd > 0 ? Math.PI : 0);
      const idleOff = sd > 0 ? 2.2 : -1.2;
      const fx = Math.sin(ph) * strideAmp + idleOff * idleK * (1 - tuck) - tuck * 1.2 - dash * 2.5;
      const lift = Math.max(0, Math.cos(ph)) * runK * (1 - tuck);
      const fy = sd * (4.3 - tuck * 1.6 + dk * 2.2);
      limb(ctx, -0.5, sd * 3.1, fx, fy, 3.2, P);
      ctx.save();
      ctx.translate(fx + 1.1, fy);
      const bsz = 1 + 0.16 * lift + 0.1 * tuck;
      ctx.scale(bsz, bsz);
      ctx.beginPath();
      ctx.ellipse(0, 0, 3.4, 2.5, 0, 0, TAU);
      ctx.fillStyle = P.boot;
      ctx.fill();
      ctx.strokeStyle = P.dark;
      ctx.lineWidth = 1.1;
      ctx.stroke();
      ctx.fillStyle = P.mid;
      ctx.fillRect(1, -1.2, 1.6, 2.4);
      ctx.restore();
    }
    ctx.restore();

    // torso frame
    const br = 1 + breathe * 0.035;
    ctx.save();
    ctx.rotate(torsoA);
    ctx.translate(-rec * 0.3, 0);
    // backpack + thrusters
    rrect(ctx, -11.5, -5.6, 7, 11.2, 2.4);
    ctx.fillStyle = P.pack;
    ctx.fill();
    ctx.strokeStyle = P.dark;
    ctx.lineWidth = 1.3;
    ctx.stroke();
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fillRect(-9.5, -1, 3.5, 2);
    ctx.fillStyle = dk > 0.5 ? P.mid : col;
    ctx.fillRect(-11.6, -4.2, 1.6, 2.6);
    ctx.fillRect(-11.6, 1.6, 1.6, 2.6);
    // torso
    ctx.beginPath();
    ctx.ellipse(-0.6, 0, 6.2 * br, 8 * br, 0, 0, TAU);
    const tg = ctx.createLinearGradient(-6, 0, 6, 0);
    tg.addColorStop(0, P.mid);
    tg.addColorStop(1, P.body);
    ctx.fillStyle = tg;
    ctx.fill();
    ctx.strokeStyle = P.dark;
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.strokeStyle = dk > 0.5 ? P.mid : col;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.arc(-0.6, 0, 4.6 * br, -1.05, 1.05);
    ctx.stroke();
    ctx.restore();

    // shoulders (torso frame) and hands (aim frame) in body space
    const cT = Math.cos(torsoA), sT = Math.sin(torsoA);
    const toT = (u, v) => [u * cT - v * sT - rec * 0.3 * cT, u * sT + v * cT - rec * 0.3 * sT];
    const cG = Math.cos(gunA), sG = Math.sin(gunA);
    const gOff = dk * 7;
    const toG = (u, v) => [(u - rec + gOff) * cG - v * sG, (u - rec + gOff) * sG + v * cG];
    const shR = toT(-0.4, 7.4 * br + air * 0.8);
    const shL = toT(-0.4, -7.4 * br - air * 0.8);
    const handR = toG(7.2, 4.3);
    let handL = toG(12.6, 3.2 - air * 1.2);
    if (mBlend > 0) {
      const ca = Math.cos(bladeA), sa = Math.sin(bladeA);
      const bh = [ca * 10.5, sa * 10.5];
      handL = [handL[0] + (bh[0] - handL[0]) * mBlend, handL[1] + (bh[1] - handL[1]) * mBlend];
    }
    if (dk > 0) {
      const rest = toT(3, -9);
      handL = [handL[0] + (rest[0] - handL[0]) * dk, handL[1] + (rest[1] - handL[1]) * dk];
    }
    limb(ctx, shL[0], shL[1], handL[0], handL[1], 2.7, P);
    limb(ctx, shR[0], shR[1], handR[0], handR[1], 2.7, P);

    // rifle (aim frame — muzzle always honest)
    ctx.save();
    ctx.rotate(gunA);
    ctx.translate(-rec + gOff, 0);
    rrect(ctx, 2.4, 2, 16, 4.6, 1.2);
    ctx.fillStyle = P.gun;
    ctx.fill();
    ctx.strokeStyle = P.dark;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = P.mid;
    ctx.fillRect(18, 3.1, 4, 2.4);
    ctx.fillRect(9, 6.4, 3, 2);
    ctx.fillStyle = dk > 0.5 ? P.mid : col;
    ctx.fillRect(5.5, 2.9, 9.5, 1.3);
    ctx.fillRect(21.2, 3.4, 1.6, 1.8);
    ctx.restore();

    // hands
    ctx.fillStyle = P.pad;
    ctx.strokeStyle = P.dark;
    ctx.lineWidth = 0.9;
    for (const hp of [handR, handL]) {
      ctx.beginPath();
      ctx.arc(hp[0], hp[1], 1.9, 0, TAU);
      ctx.fill();
      ctx.stroke();
    }

    // shoulder pads
    for (const [sp, sd] of [[shR, 1], [shL, -1]]) {
      ctx.save();
      ctx.translate(sp[0], sp[1]);
      ctx.rotate(torsoA + sd * 0.22);
      const pz = 1 + air * 0.12;
      ctx.scale(pz, pz);
      ctx.beginPath();
      ctx.ellipse(0, 0, 4.6, 3.5, 0, 0, TAU);
      ctx.fillStyle = P.pad;
      ctx.fill();
      ctx.strokeStyle = P.dark;
      ctx.lineWidth = 1.3;
      ctx.stroke();
      ctx.strokeStyle = dk > 0.5 ? P.mid : col;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.ellipse(0, 0, 2.5, 1.6, 0, 0, TAU);
      ctx.stroke();
      ctx.restore();
    }

    // helmet (faces the aim)
    ctx.save();
    ctx.rotate(headA);
    ctx.translate(0.6 - rec * 0.15 + breathe * 0.25, 0);
    ctx.beginPath();
    ctx.arc(0, 0, 5.8, 0, TAU);
    const hg = ctx.createRadialGradient(-1.6, -2, 0.5, 0, 0, 6.4);
    hg.addColorStop(0, '#ffffff');
    hg.addColorStop(0.5, P.pad);
    hg.addColorStop(1, P.mid);
    ctx.fillStyle = hg;
    ctx.fill();
    ctx.strokeStyle = P.dark;
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(0,0,0,0.22)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(-4.6, 0);
    ctx.lineTo(0.5, 0);
    ctx.stroke();
    // antenna
    ctx.strokeStyle = P.dark;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(-3, -3.8);
    ctx.lineTo(-7.2 - air, -6.4 - air * 1.5);
    ctx.stroke();
    ctx.fillStyle = dk > 0.5 ? P.mid : col;
    ctx.beginPath();
    ctx.arc(-7.2 - air, -6.4 - air * 1.5, 1.1, 0, TAU);
    ctx.fill();
    // visor
    ctx.beginPath();
    ctx.ellipse(2.8, 0, 2.6, 4.3, 0, -Math.PI / 2, Math.PI / 2);
    ctx.ellipse(2.1, 0, 1.1, 4.3, 0, Math.PI / 2, -Math.PI / 2, true);
    ctx.closePath();
    ctx.fillStyle = dk > 0.5 ? mix(col, '#20262c', 0.75) : col;
    ctx.fill();
    ctx.strokeStyle = P.dark;
    ctx.lineWidth = 0.9;
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,' + (0.85 * (1 - dk)).toFixed(2) + ')';
    ctx.fillRect(3.6, -2.6, 1, 1.8);
    ctx.restore();

    ctx.restore(); // body transform stack

    // additive accents: visor glow, thrusters, muzzle flash, hurt flash
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    if (!blinkOff && dk < 0.6) {
      glowAt(ctx, col, Math.cos(headA) * 4 * SC, Math.sin(headA) * 4 * SC, 3, 0.5 * (1 - dk));
    }
    if (air > 0.05 && vz > -50) {
      const bx = Math.cos(torsoA + Math.PI) * 12 * SC, by = Math.sin(torsoA + Math.PI) * 12 * SC;
      glowAt(ctx, col, bx, by, 5, 0.6 * air * (0.8 + 0.2 * Math.sin(t * 60)));
    }
    if (sf != null && sf >= 0 && sf < 0.05 && !p.downed) {
      const mx = Math.cos(aim) * 24 * SC + Math.cos(aim + Math.PI / 2) * 4.3 * SC;
      const my = Math.sin(aim) * 24 * SC + Math.sin(aim + Math.PI / 2) * 4.3 * SC;
      const fk = 1 - sf / 0.05;
      glowAt(ctx, col, mx, my, 5, 0.9 * fk);
      ctx.fillStyle = ha('#ffffff', fk);
      ctx.save();
      ctx.translate(mx, my);
      ctx.rotate(aim);
      ctx.beginPath();
      ctx.moveTo(7 * fk + 2, 0);
      ctx.lineTo(0, 2);
      ctx.lineTo(-1.5, 0);
      ctx.lineTo(0, -2);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    if (hurt > 0) glowAt(ctx, '#ff3d6e', 0, 0, 9, 0.7 * hurt);
    ctx.restore();

    // energy blade swing
    if (mOn && mBlend > 0.01) {
      const a0 = aim - dir * MELEE_ARC;
      const fade = mprog <= 1 ? 1 : clamp(1 - (mprog - 1) / 0.6, 0, 1);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const from = dir > 0 ? a0 : bladeA, to = dir > 0 ? bladeA : a0;
      if (Math.abs(to - from) > 0.01) {
        let fill;
        if (ctx.createConicGradient) {
          const span = (to - from) / TAU;
          fill = ctx.createConicGradient(from, 0, 0);
          if (dir > 0) {
            fill.addColorStop(0, ha(col, 0));
            fill.addColorStop(span, ha(col, 0.42 * fade));
          } else {
            fill.addColorStop(0, ha(col, 0.42 * fade));
            fill.addColorStop(span, ha(col, 0));
          }
          fill.addColorStop(Math.min(1, span + 0.001), ha(col, 0));
          fill.addColorStop(1, ha(col, 0));
        } else fill = ha(col, 0.25 * fade);
        ctx.fillStyle = fill;
        ctx.beginPath();
        ctx.arc(0, 0, MELEE_REACH, from, to);
        ctx.arc(0, 0, 18, to, from, true);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = ha('#ffffff', 0.35 * fade);
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(0, 0, MELEE_REACH - 1.5, from, to);
        ctx.stroke();
      }
      if (mprog <= 1.05) {
        const ca = Math.cos(bladeA), sa = Math.sin(bladeA);
        ctx.shadowColor = col;
        ctx.shadowBlur = 12;
        ctx.strokeStyle = ha(col, 0.95);
        ctx.lineWidth = 3.4;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(ca * 14, sa * 14);
        ctx.lineTo(ca * MELEE_REACH, sa * MELEE_REACH);
        ctx.stroke();
        ctx.shadowBlur = 0;
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }
      ctx.restore();
    }

    // shield bubble
    if ((p.shield || 0) > 0) {
      const sp = shieldSprite(col);
      ctx.save();
      ctx.rotate(t * 0.6);
      ctx.globalAlpha = 0.75 + 0.25 * Math.sin(t * 5);
      ctx.drawImage(sp.c, -sp.half, -sp.half, sp.half * 2, sp.half * 2);
      ctx.restore();
    }

    // hitbox dot: exact centre, never animated
    ctx.beginPath();
    ctx.arc(0, 0, 2, 0, TAU);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.85)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    if (p.label) {
      ctx.font = 'bold 10px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(0,0,0,0.8)';
      ctx.strokeText(p.label, 0, -26);
      ctx.fillStyle = p.downed ? '#c0c4cc' : col;
      ctx.fillText(p.label, 0, -26);
    }
    ctx.restore();
  }

  const shieldCache = {};
  function shieldSprite(col) {
    if (shieldCache[col]) return shieldCache[col];
    const R = 23, M = 3, K = 3, size = (R + M) * 2 * K;
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const x = c.getContext('2d');
    x.scale(K, K);
    x.translate(R + M, R + M);
    const g = x.createRadialGradient(0, 0, R * 0.4, 0, 0, R);
    g.addColorStop(0, ha(col, 0));
    g.addColorStop(0.8, ha(col, 0.08));
    g.addColorStop(1, ha(col, 0.22));
    x.fillStyle = g;
    x.beginPath();
    x.arc(0, 0, R, 0, TAU);
    x.fill();
    x.save();
    x.clip();
    x.strokeStyle = ha(col, 0.32);
    x.lineWidth = 0.6;
    const hs = 4.4, hw = hs * Math.sqrt(3);
    x.beginPath();
    for (let row = -7; row <= 7; row++) {
      for (let q = -7; q <= 7; q++) {
        const cx = q * hw + (row & 1 ? hw / 2 : 0), cy = row * hs * 1.5;
        if (Math.hypot(cx, cy) > R + hs) continue;
        for (let i = 0; i < 6; i++) {
          const a = Math.PI / 6 + (i * TAU) / 6;
          if (i) x.lineTo(cx + Math.cos(a) * hs, cy + Math.sin(a) * hs);
          else x.moveTo(cx + Math.cos(a) * hs, cy + Math.sin(a) * hs);
        }
        x.closePath();
      }
    }
    x.stroke();
    x.restore();
    x.strokeStyle = ha(col, 0.75);
    x.lineWidth = 1.1;
    x.beginPath();
    x.arc(0, 0, R - 0.6, 0, TAU);
    x.stroke();
    x.strokeStyle = ha('#ffffff', 0.5);
    x.lineWidth = 1;
    x.beginPath();
    x.arc(0, 0, R - 2.5, Math.PI * 1.1, Math.PI * 1.45);
    x.stroke();
    shieldCache[col] = { c, half: R + M };
    return shieldCache[col];
  }

  // Dash afterimages.
  function silhouette(ctx) {
    ctx.beginPath();
    ctx.ellipse(-0.6, 0, 6.4, 8.2, 0, 0, TAU);
    ctx.moveTo(6.4, 0);
    ctx.arc(0.6, 0, 5.8, 0, TAU);
    ctx.moveTo(4, -7.4);
    ctx.ellipse(-0.4, -7.4, 4.6, 3.5, 0, 0, TAU);
    ctx.moveTo(4, 7.4);
    ctx.ellipse(-0.4, 7.4, 4.6, 3.5, 0, 0, TAU);
    ctx.rect(2.4, 2, 19.6, 4.6);
    ctx.rect(-11.5, -5.6, 7, 11.2);
  }
  function drawTrail(ctx, trail, color) {
    if (!trail || !trail.length) return;
    color = color || '#7ff7ff';
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const q of trail) {
      const l = clamp(q.life == null ? 1 : q.life, 0, 1);
      if (l <= 0) continue;
      ctx.save();
      ctx.translate(q.x, q.y);
      ctx.rotate(q.a || 0);
      const k = SC * (0.8 + 0.2 * l);
      ctx.scale(k, k);
      silhouette(ctx);
      ctx.fillStyle = ha(color, 0.3 * l);
      ctx.fill();
      ctx.strokeStyle = ha(color, 0.5 * l);
      ctx.lineWidth = 0.9;
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  }

  // ------------------------------------------------------------------
  // Pickups
  // ------------------------------------------------------------------
  function healCell(ctx, hw, hh) {
    rrect(ctx, -hw, -hh, hw * 2, hh * 2, hh);
    const g = ctx.createLinearGradient(0, -hh, 0, hh);
    g.addColorStop(0, '#ff9ab0');
    g.addColorStop(0.5, '#ff3d6e');
    g.addColorStop(1, '#a8143e');
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = '#3a0716';
    ctx.lineWidth = 1.1;
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.3)';
    ctx.fillRect(-hw + hh * 0.6, -hh + 1.2, hw * 2 - hh * 1.2, hh * 0.35);
    const c = hh * 0.75;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(-c * 0.32, -c, c * 0.64, c * 2);
    ctx.fillRect(-c, -c * 0.32, c * 2, c * 0.64);
  }

  function drawPickup(ctx, k, x, y, t) {
    t = t || 0;
    const ph = x * 0.071 + y * 0.053;
    const bob = Math.sin(t * 4 + ph) * 1.5;
    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    ctx.translate(x, y);
    if (k === 'echo') {
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.beginPath();
      ctx.ellipse(0, 4.5, 3.5, 1.5, 0, 0, TAU);
      ctx.fill();
      ctx.globalCompositeOperation = 'lighter';
      glowAt(ctx, '#7ff7ff', 0, bob, 3.5, 0.55 + 0.2 * Math.sin(t * 6 + ph));
      ctx.globalCompositeOperation = 'source-over';
      ctx.translate(0, bob);
      ctx.rotate(t * 2.2 + ph);
      ctx.beginPath();
      ctx.moveTo(0, -5.5);
      ctx.lineTo(2.6, -0.5);
      ctx.lineTo(0, 5);
      ctx.lineTo(-2.6, 0.5);
      ctx.closePath();
      ctx.fillStyle = '#c8fbff';
      ctx.fill();
      ctx.strokeStyle = '#2fb8e0';
      ctx.lineWidth = 0.9;
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(0, -5.5);
      ctx.lineTo(2.6, -0.5);
      ctx.lineTo(0, 0);
      ctx.closePath();
      ctx.fill();
    } else if (k === 'vestige') {
      ctx.fillStyle = 'rgba(0,0,0,0.4)';
      ctx.beginPath();
      ctx.ellipse(0, 10, 6, 2.2, 0, 0, TAU);
      ctx.fill();
      ctx.globalCompositeOperation = 'lighter';
      glowAt(ctx, '#a46bff', 0, bob, 6, 0.6);
      glowAt(ctx, '#ffd24a', 0, bob - 2, 3.5, 0.5 + 0.3 * Math.sin(t * 5 + ph));
      const sa = t * 3 + ph;
      sparkle(ctx, Math.cos(sa) * 9, bob + Math.sin(sa) * 4 - 2, 2.2 + Math.sin(t * 7) * 0.8, '#fff3c4', 0.85);
      ctx.globalCompositeOperation = 'source-over';
      ctx.translate(0, bob);
      ctx.scale(0.72 + 0.28 * Math.abs(Math.cos(t * 1.8 + ph)), 1);
      ctx.beginPath();
      ctx.moveTo(0, -8.5);
      ctx.lineTo(4.5, -4);
      ctx.lineTo(4.5, 4);
      ctx.lineTo(0, 8.5);
      ctx.lineTo(-4.5, 4);
      ctx.lineTo(-4.5, -4);
      ctx.closePath();
      const g = ctx.createLinearGradient(-4.5, -8, 4.5, 8);
      g.addColorStop(0, '#fff0a8');
      g.addColorStop(0.45, '#ffc43a');
      g.addColorStop(0.55, '#b27bff');
      g.addColorStop(1, '#5a24c8');
      ctx.fillStyle = g;
      ctx.fill();
      ctx.strokeStyle = '#2a1050';
      ctx.lineWidth = 1.1;
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.65)';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(0, -8.5);
      ctx.lineTo(0, 8.5);
      ctx.moveTo(-4.5, -4);
      ctx.lineTo(0, -1.5);
      ctx.lineTo(4.5, -4);
      ctx.stroke();
    } else {
      const pul = 1 + 0.06 * Math.sin(t * 6 + ph);
      ctx.fillStyle = 'rgba(0,0,0,0.4)';
      ctx.beginPath();
      ctx.ellipse(0, 7, 7, 2.2, 0, 0, TAU);
      ctx.fill();
      ctx.globalCompositeOperation = 'lighter';
      glowAt(ctx, '#ff4f7b', 0, bob, 5.5, 0.5 + 0.2 * Math.sin(t * 6 + ph));
      ctx.globalCompositeOperation = 'source-over';
      ctx.translate(0, bob);
      ctx.rotate(Math.sin(t * 1.5 + ph) * 0.15);
      ctx.scale(pul, pul);
      healCell(ctx, 7.5, 4.8);
    }
    ctx.restore();
  }

  // ------------------------------------------------------------------
  // Pedestals
  // ------------------------------------------------------------------
  function iconRelic(ctx, t) {
    for (let i = 0; i < 4; i++) {
      ctx.save();
      ctx.rotate((i * TAU) / 4 + Math.PI / 4);
      ctx.beginPath();
      ctx.moveTo(-2, -7);
      ctx.lineTo(0, -11.5);
      ctx.lineTo(2, -7);
      ctx.closePath();
      ctx.fillStyle = '#ffcf4a';
      ctx.fill();
      ctx.strokeStyle = '#4a2c04';
      ctx.lineWidth = 0.9;
      ctx.stroke();
      ctx.restore();
    }
    poly(ctx, 8, 8.5, Math.PI / 8);
    const g = ctx.createLinearGradient(-8, -8, 8, 8);
    g.addColorStop(0, '#fff4b0');
    g.addColorStop(0.5, '#ffc532');
    g.addColorStop(1, '#a8650a');
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = '#4a2c04';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    poly(ctx, 8, 5.8, Math.PI / 8);
    ctx.strokeStyle = 'rgba(90,50,4,0.7)';
    ctx.lineWidth = 0.8;
    ctx.stroke();
    poly(ctx, 4, 3.8, t * 0.8);
    ctx.fillStyle = '#ff7a3d';
    ctx.fill();
    ctx.strokeStyle = '#fff0c0';
    ctx.lineWidth = 0.8;
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(-1.6, -1.6, 1.4, 1.4);
  }

  function iconGraft(ctx, t) {
    ctx.lineCap = 'round';
    for (let i = 0; i < 4; i++) {
      const bx = -3.6 + i * 2.4;
      const sw = Math.sin(t * 3 + i * 1.3) * 3;
      ctx.strokeStyle = '#3a0f66';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(bx, 5);
      ctx.bezierCurveTo(bx + sw, 9, bx - sw, 12, bx + sw * 0.6 + (i - 1.5) * 2, 15);
      ctx.stroke();
      ctx.strokeStyle = '#b05cff';
      ctx.lineWidth = 1.3;
      ctx.stroke();
    }
    const pul = 1 + 0.05 * Math.sin(t * 4);
    ctx.save();
    ctx.scale(pul, pul);
    ctx.beginPath();
    ctx.moveTo(0, -10);
    ctx.bezierCurveTo(7.5, -8, 8, 4, 0, 7);
    ctx.bezierCurveTo(-8, 4, -7.5, -8, 0, -10);
    const g = ctx.createRadialGradient(-2, -4, 1, 0, -1, 10);
    g.addColorStop(0, '#f0c8ff');
    g.addColorStop(0.5, '#a24cf0');
    g.addColorStop(1, '#4a147e');
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = '#22073e';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(40,6,70,0.6)';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(-3, -6);
    ctx.quadraticCurveTo(-5, 0, -2, 5);
    ctx.moveTo(3, -6);
    ctx.quadraticCurveTo(5, 0, 2, 5);
    ctx.stroke();
    ctx.fillStyle = '#ffe2ff';
    ctx.beginPath();
    ctx.ellipse(0, -1.5, 1, 3.6 * (0.6 + 0.4 * Math.abs(Math.sin(t * 2))), 0, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  function iconWeapon(ctx) {
    ctx.save();
    ctx.translate(-1, 0);
    ctx.beginPath();
    ctx.moveTo(-11, -4);
    ctx.lineTo(6, -4);
    ctx.lineTo(8, -2.5);
    ctx.lineTo(13, -2.5);
    ctx.lineTo(13, 0.5);
    ctx.lineTo(6, 0.5);
    ctx.lineTo(4, 2);
    ctx.lineTo(-3, 2);
    ctx.lineTo(-4.5, 8);
    ctx.lineTo(-8.5, 8);
    ctx.lineTo(-7, 2);
    ctx.lineTo(-11, 2);
    ctx.closePath();
    const g = ctx.createLinearGradient(0, -4, 0, 8);
    g.addColorStop(0, '#e4feff');
    g.addColorStop(0.5, '#5ef2ff');
    g.addColorStop(1, '#1b8aa8');
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = '#06303c';
    ctx.lineWidth = 1.2;
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.fillStyle = '#06303c';
    ctx.fillRect(-6, -2.6, 9, 2.6);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(-5.2, -1.9, 7.4, 1.2);
    ctx.fillStyle = '#06303c';
    ctx.fillRect(-2, -6.5, 5, 2.5);
    ctx.restore();
  }

  function iconVial(ctx, t) {
    ctx.beginPath();
    ctx.moveTo(-2.4, -8);
    ctx.lineTo(2.4, -8);
    ctx.lineTo(2.4, -4);
    ctx.quadraticCurveTo(7, -2, 7, 3);
    ctx.quadraticCurveTo(7, 9, 0, 9);
    ctx.quadraticCurveTo(-7, 9, -7, 3);
    ctx.quadraticCurveTo(-7, -2, -2.4, -4);
    ctx.closePath();
    ctx.fillStyle = 'rgba(200,255,215,0.18)';
    ctx.fill();
    ctx.save();
    ctx.clip();
    const lv = 0.5 + Math.sin(t * 3) * 0.6;
    ctx.beginPath();
    ctx.moveTo(-8, lv);
    for (let u = -8; u <= 8; u += 2) ctx.lineTo(u, lv + Math.sin(u * 0.8 + t * 5) * 0.8);
    ctx.lineTo(8, 10);
    ctx.lineTo(-8, 10);
    ctx.closePath();
    const g = ctx.createLinearGradient(0, lv, 0, 9);
    g.addColorStop(0, '#b8ffc4');
    g.addColorStop(0.3, '#6dff8a');
    g.addColorStop(1, '#1f9a46');
    ctx.fillStyle = g;
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.8)';
    for (let i = 0; i < 3; i++) {
      const by = 8 - ((t * 6 + i * 2.6) % 7);
      ctx.beginPath();
      ctx.arc(-3 + i * 3, by, 0.8, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
    ctx.beginPath();
    ctx.moveTo(-2.4, -8);
    ctx.lineTo(2.4, -8);
    ctx.lineTo(2.4, -4);
    ctx.quadraticCurveTo(7, -2, 7, 3);
    ctx.quadraticCurveTo(7, 9, 0, 9);
    ctx.quadraticCurveTo(-7, 9, -7, 3);
    ctx.quadraticCurveTo(-7, -2, -2.4, -4);
    ctx.closePath();
    ctx.strokeStyle = '#0c3a1c';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(235,255,240,0.7)';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(-5, 1);
    ctx.quadraticCurveTo(-5, -1.5, -2.5, -2.6);
    ctx.stroke();
    ctx.fillStyle = '#8a6a3a';
    ctx.fillRect(-3, -11, 6, 3.4);
    ctx.strokeStyle = '#2a1a08';
    ctx.lineWidth = 1;
    ctx.strokeRect(-3, -11, 6, 3.4);
  }

  function iconHeal(ctx, t) {
    ctx.rotate(Math.PI / 2 + Math.sin(t * 1.5) * 0.1);
    healCell(ctx, 10, 6.4);
  }

  // Recon: a "second-wind spindle" — a light core held in a spinning gimbal with two vanes.
  function iconRecon(ctx, t) {
    const ry = 3.6 * Math.abs(Math.cos(t * 2.2)) + 1.2;
    ctx.strokeStyle = '#b8862a';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(0, 0, 11, ry, 0, Math.PI, TAU);
    ctx.stroke();
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(s * 3, -3);
      ctx.quadraticCurveTo(s * 10, -8, s * 9.5, -1);
      ctx.quadraticCurveTo(s * 7, 1, s * 3, 1);
      ctx.closePath();
      ctx.fillStyle = '#fff3cf';
      ctx.fill();
      ctx.strokeStyle = '#6a4a10';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(0, -11);
    ctx.lineTo(3.4, -1);
    ctx.lineTo(0, 10);
    ctx.lineTo(-3.4, -1);
    ctx.closePath();
    const g = ctx.createLinearGradient(-3, 0, 3, 0);
    g.addColorStop(0, '#ffd27a');
    g.addColorStop(0.5, '#ffffff');
    g.addColorStop(1, '#ffc24a');
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = '#5a3c08';
    ctx.lineWidth = 1.1;
    ctx.stroke();
    ctx.strokeStyle = '#ffe08a';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(0, 0, 11, ry, 0, 0, Math.PI);
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(0, -1, 1.5 + 0.5 * Math.sin(t * 6), 0, TAU);
    ctx.fill();
  }

  const KIND = {
    relic: { col: '#ffd24a', draw: iconRelic },
    graft: { col: '#c77dff', draw: iconGraft },
    weapon: { col: '#5ef2ff', draw: iconWeapon },
    consumable: { col: '#6dff8a', draw: iconVial },
    heal: { col: '#ff4f7b', draw: iconHeal },
    recon: { col: '#ffe9a8', draw: iconRecon },
  };

  // Story log: a small data recorder lying on the floor, projecting an ice-blue hologram.
  function drawLog(ctx, item, t, near) {
    const x = item.x, y = item.y, ice = '#9fe8ff';
    const pulse = 0.75 + 0.25 * Math.sin(t * 3 + x * 0.02);
    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    ctx.beginPath();
    ctx.ellipse(x + 1.5, y + 4, 15, 5, 0, 0, TAU);
    ctx.fill();
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    glowAt(ctx, ice, x, y - 2, near ? 9 : 6, (near ? 0.55 : 0.35) * pulse);
    // projection cone
    const cg = ctx.createLinearGradient(0, y - 4, 0, y - 30);
    cg.addColorStop(0, ha(ice, 0.28 * pulse));
    cg.addColorStop(1, ha(ice, 0));
    ctx.fillStyle = cg;
    ctx.beginPath();
    ctx.moveTo(x - 2, y - 4);
    ctx.lineTo(x - 11, y - 30);
    ctx.lineTo(x + 11, y - 30);
    ctx.lineTo(x + 2, y - 4);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    // recorder body (3/4: top face + front face)
    rrect(ctx, x - 11, y - 3, 22, 7, 2);
    ctx.fillStyle = '#1a2433';
    ctx.fill();
    ctx.strokeStyle = '#05080d';
    ctx.lineWidth = 1;
    ctx.stroke();
    rrect(ctx, x - 11, y - 8, 22, 7, 2);
    const tg = ctx.createLinearGradient(0, y - 8, 0, y - 1);
    tg.addColorStop(0, '#5a6c82');
    tg.addColorStop(1, '#2c3a4c');
    ctx.fillStyle = tg;
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fillRect(x - 8, y - 6.5, 9, 3.5);
    ctx.fillStyle = ha(ice, 0.9 * pulse);
    ctx.fillRect(x - 7.5, y - 6, 8 * (0.3 + 0.7 * ((t * 0.4) % 1)), 2.5);
    ctx.fillStyle = Math.sin(t * 6) > 0 ? '#ffffff' : ha(ice, 0.6);
    ctx.fillRect(x + 4, y - 6, 2.5, 2.5);
    ctx.fillStyle = ha(ice, 0.5);
    ctx.fillRect(x - 9, y + 0.5, 18, 1);
    // hologram: a rotating ring with scrolling waveform bars
    const hy = y - 22 + Math.sin(t * 2) * 1.5;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = ha(ice, 0.7 * pulse);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.ellipse(x, hy, 9, 3.2, 0, 0, TAU);
    ctx.stroke();
    ctx.fillStyle = ha(ice, 0.75 * pulse);
    for (let i = 0; i < 7; i++) {
      const bh = 1.5 + Math.abs(Math.sin(t * 5 + i * 1.3)) * 5;
      ctx.fillRect(x - 6.5 + i * 2, hy - bh, 1.2, bh);
    }
    ctx.fillStyle = ha('#ffffff', 0.4 * pulse);
    for (let i = 0; i < 3; i++) {
      const f = (t * 0.8 + i / 3) % 1;
      ctx.fillRect(x - 10 + f * 20, y - 4 - f * 24, 1.2, 1.2);
    }
    ctx.restore();
    if (near) {
      ctx.strokeStyle = ha(ice, 0.85);
      ctx.lineWidth = 1.4;
      ctx.setLineDash([5, 4]);
      ctx.lineDashOffset = -t * 18;
      ctx.beginPath();
      ctx.ellipse(x, y + 1, 22 + Math.sin(t * 5), 8, 0, 0, TAU);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();
  }

  function drawPedestal(ctx, item, t, near) {
    t = t || 0;
    if (item.kind === 'log') return drawLog(ctx, item, t, near);
    const K = KIND[item.kind] || KIND.relic;
    const gun = item.kind === 'weapon' && item.gun && G.WEAPONS && G.WEAPONS[item.gun];
    const col = (gun && gun.color) || K.col;       // a gun lights its stand in its own colour
    const x = item.x, y = item.y;
    const mal = !!item.malign;
    const red = '#ff2f6d', vio = '#9a2bff';
    const rim = mal ? red : col;
    const bob = Math.sin(t * 2.2 + x * 0.01) * 2.5;
    const topY = y - 12; // top face of the column (3/4 view)
    const iy = y - 34 + bob;
    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    if (mal) {
      const g = ctx.createRadialGradient(x, y + 2, 4, x, y + 2, 44);
      g.addColorStop(0, 'rgba(40,0,24,0.7)');
      g.addColorStop(1, 'rgba(40,0,24,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(x, y + 2, 44, 36, 0, 0, TAU);
      ctx.fill();
    }
    // ground shadow + base flange
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.beginPath();
    ctx.ellipse(x + 3, y + 4, 21, 7, 0, 0, TAU);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(x, y + 1, 17, 6, 0, 0, TAU);
    ctx.fillStyle = '#121620';
    ctx.fill();
    ctx.strokeStyle = ha(rim, 0.35);
    ctx.lineWidth = 1;
    ctx.stroke();
    // column body
    const fg = ctx.createLinearGradient(x - 12, 0, x + 12, 0);
    fg.addColorStop(0, '#3a4258');
    fg.addColorStop(0.35, '#262c3c');
    fg.addColorStop(1, '#0d1018');
    ctx.fillStyle = fg;
    ctx.beginPath();
    ctx.moveTo(x - 12, topY);
    ctx.lineTo(x - 12, y - 1);
    ctx.ellipse(x, y - 1, 12, 4.5, 0, Math.PI, 0, true);
    ctx.lineTo(x + 12, topY);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#05070c';
    ctx.lineWidth = 1;
    ctx.stroke();
    // kind-coloured light band and grooves
    ctx.strokeStyle = ha(rim, near ? 0.95 : 0.6);
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.ellipse(x, y - 5, 12, 4.5, 0, 0.15, Math.PI - 0.15);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(0,0,0,0.45)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x - 5, topY + 4);
    ctx.lineTo(x - 5, y + 2);
    ctx.moveTo(x + 4, topY + 4);
    ctx.lineTo(x + 4, y + 2);
    ctx.stroke();
    // top face
    ctx.beginPath();
    ctx.ellipse(x, topY, 12, 4.5, 0, 0, TAU);
    const tg = ctx.createLinearGradient(0, topY - 4, 0, topY + 4);
    tg.addColorStop(0, '#4a5470');
    tg.addColorStop(1, '#232a3a');
    ctx.fillStyle = tg;
    ctx.fill();
    ctx.strokeStyle = ha(rim, near ? 1 : 0.75);
    ctx.lineWidth = 1.3;
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(x, topY, 6.5, 2.4, 0, 0, TAU);
    ctx.fillStyle = ha(rim, 0.5);
    ctx.fill();

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const bg = ctx.createLinearGradient(0, topY, 0, topY - 40);
    bg.addColorStop(0, ha(rim, near ? 0.32 : 0.2));
    bg.addColorStop(1, ha(rim, 0));
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.moveTo(x - 6.5, topY);
    ctx.lineTo(x - 12, topY - 40);
    ctx.lineTo(x + 12, topY - 40);
    ctx.lineTo(x + 6.5, topY);
    ctx.closePath();
    ctx.fill();
    if (mal) glowAt(ctx, red, x, iy, 9, 0.35 + 0.15 * Math.sin(t * 7) + (Math.sin(t * 23) > 0.85 ? 0.2 : 0));
    glowAt(ctx, col, x, iy, near ? 8 : 6, near ? 0.7 : 0.42);
    ctx.restore();

    if (near) {
      ctx.save();
      ctx.strokeStyle = ha(rim, 0.85);
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 4]);
      ctx.lineDashOffset = -t * 20;
      ctx.beginPath();
      ctx.ellipse(x, y + 2, 28 + Math.sin(t * 5), 10, 0, 0, TAU);
      ctx.stroke();
      ctx.restore();
    }

    if (mal) {
      for (let i = 0; i < 9; i++) {
        const f = (t * 0.35 + i / 9) % 1;
        const mx = x + Math.sin(i * 2.3 + t * 1.3) * (8 + i * 1.7);
        const my = y - f * 62;
        const a = Math.sin(f * Math.PI);
        ctx.fillStyle = 'rgba(20,0,16,' + (0.85 * a).toFixed(2) + ')';
        ctx.beginPath();
        ctx.arc(mx, my, 1.8 + (i % 3) * 0.6, 0, TAU);
        ctx.fill();
        ctx.strokeStyle = ha(i % 2 ? red : vio, 0.7 * a);
        ctx.lineWidth = 0.8;
        ctx.stroke();
      }
    }

    // floating icon (tiny shadow on the column top tracks the bob)
    ctx.fillStyle = 'rgba(0,0,0,' + (0.3 - bob * 0.03).toFixed(2) + ')';
    ctx.beginPath();
    ctx.ellipse(x, topY, 5, 1.8, 0, 0, TAU);
    ctx.fill();
    ctx.save();
    ctx.translate(x, iy);
    if (near) ctx.scale(1.12, 1.12);
    ctx.save();
    ctx.shadowColor = rim;
    ctx.shadowBlur = near ? 12 : 7;
    let shown = false;
    if (gun && G.art.drawGun) try { G.art.drawGun(ctx, item.gun, 0, 0, 1.5, -0.12, t); shown = true; } catch (e) { shown = false; }
    if (!shown) K.draw(ctx, t, col);
    ctx.restore();
    if (mal) {
      ctx.strokeStyle = ha(red, 0.9);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(-6, -7);
      ctx.lineTo(-1, -2);
      ctx.lineTo(-3, 2);
      ctx.lineTo(3, 7);
      ctx.moveTo(-1, -2);
      ctx.lineTo(5, -4);
      ctx.stroke();
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = ha(vio, 0.18 + 0.1 * Math.sin(t * 9));
      ctx.beginPath();
      ctx.arc(0, 0, 12, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
    ctx.restore();
  }

  // ------------------------------------------------------------------
  // Exit rift
  // ------------------------------------------------------------------
  function drawPortal(ctx, x, y, t, color) {
    t = t || 0;
    color = color || '#b48cff';
    const R = 40;
    ctx.save();
    ctx.translate(x, y);
    ctx.globalCompositeOperation = 'lighter';
    glowAt(ctx, color, 0, 0, 16, 0.55);
    ctx.globalCompositeOperation = 'source-over';
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, R);
    g.addColorStop(0, 'rgba(2,0,8,1)');
    g.addColorStop(0.6, 'rgba(8,2,20,0.95)');
    g.addColorStop(0.85, ha(color, 0.35));
    g.addColorStop(1, ha(color, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, R, 0, TAU);
    ctx.fill();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    for (let i = 0; i < 6; i++) {
      const base = t * 1.8 + (i * TAU) / 6;
      ctx.beginPath();
      for (let k = 0; k <= 14; k++) {
        const f = k / 14;
        const r = 5 + f * (R - 6);
        const a = base + (1 - f) * 2.6;
        if (k) ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
        else ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      ctx.strokeStyle = ha(color, 0.55);
      ctx.lineWidth = 2.6;
      ctx.stroke();
      ctx.strokeStyle = ha('#ffffff', 0.35);
      ctx.lineWidth = 0.9;
      ctx.stroke();
    }
    for (let i = 0; i < 16; i++) {
      const f = (t * 0.55 + i * 0.0625) % 1;
      const r = (R + 10) * (1 - f);
      const a = i * 2.39 + f * 3.4 + t * 0.5;
      ctx.fillStyle = ha(i % 3 ? color : '#ffffff', 0.9 * f);
      ctx.fillRect(Math.cos(a) * r - 1, Math.sin(a) * r - 1, 2, 2);
    }
    ctx.save();
    ctx.shadowColor = color;
    ctx.shadowBlur = 14;
    ctx.strokeStyle = ha(color, 0.9);
    ctx.lineWidth = 2;
    ctx.setLineDash([22, 7, 6, 7]);
    ctx.lineDashOffset = t * 30;
    ctx.beginPath();
    ctx.arc(0, 0, R - 2, 0, TAU);
    ctx.stroke();
    ctx.restore();
    ctx.strokeStyle = ha(color, 0.4);
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 9]);
    ctx.lineDashOffset = -t * 18;
    ctx.beginPath();
    ctx.arc(0, 0, R + 5 + Math.sin(t * 3) * 1.5, 0, TAU);
    ctx.stroke();
    ctx.setLineDash([]);
    glowAt(ctx, '#ffffff', 0, 0, 2.5, 0.9);
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(0, 0, 1.6 + Math.sin(t * 8) * 0.4, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  // ------------------------------------------------------------------
  // Cursor
  // ------------------------------------------------------------------
  function drawCursor(ctx, x, y, color) {
    color = color || '#7ff7ff';
    ctx.save();
    ctx.translate(x, y);
    ctx.lineCap = 'round';
    const path = () => {
      ctx.beginPath();
      for (let i = 0; i < 4; i++) {
        const a = (i * TAU) / 4 + Math.PI / 4;
        ctx.moveTo(Math.cos(a - 0.5) * 8, Math.sin(a - 0.5) * 8);
        ctx.arc(0, 0, 8, a - 0.5, a + 0.5);
      }
      for (let i = 0; i < 4; i++) {
        const a = (i * TAU) / 4;
        ctx.moveTo(Math.cos(a) * 5, Math.sin(a) * 5);
        ctx.lineTo(Math.cos(a) * 12, Math.sin(a) * 12);
      }
    };
    path();
    ctx.strokeStyle = 'rgba(0,0,0,0.7)';
    ctx.lineWidth = 3.6;
    ctx.stroke();
    path();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(0, 0, 1.4, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  G.art = {
    renderRoom,
    drawBlock,
    drawDoorBarrier,
    drawPlayer,
    drawTrail,
    drawPickup,
    drawPedestal,
    drawPortal,
    drawCursor,
  };
})();
