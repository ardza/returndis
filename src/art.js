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

  // Soft radial blob: one cached gradient sprite per colour, drawn with alpha (cheap).
  const blobCache = new Map();
  function blobSprite(col) {
    let c = blobCache.get(col);
    if (c) return c;
    c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, ha(col, 1));
    gr.addColorStop(0.55, ha(col, 0.55));
    gr.addColorStop(1, ha(col, 0));
    g.fillStyle = gr;
    g.fillRect(0, 0, 64, 64);
    blobCache.set(col, c);
    return c;
  }
  function softBlob(ctx, x, y, r, col, a, sx, sy) {
    if (r <= 0 || a <= 0) return;
    sx = sx || 1;
    sy = sy || 1;
    const ga = ctx.globalAlpha;
    ctx.globalAlpha = ga * clamp(a, 0, 1);
    ctx.drawImage(blobSprite(col), x - r * sx, y - r * sy, 2 * r * sx, 2 * r * sy);
    ctx.globalAlpha = ga;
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
      ti = /glass/i.test(nm) ? 1 : /undertow/i.test(nm) ? 2 : /cold/i.test(nm) ? 3 : 0;
    }
    return clamp(ti | 0, 0, 3);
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
      seed: o.seed | 0,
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

  // ------------------------------------------------------------------
  // Room pictures: drawn in steps, so the rooms next door can be drawn ahead of time in idle
  // moments (only while the current room is calm), and entering them is a single copy.
  // ------------------------------------------------------------------
  function* roomSteps(ctx, S) {
    ctx.save();
    ctx.fillStyle = S.th.bg;
    ctx.fillRect(0, 0, S.w, S.h);
    FLOOR[S.ti](S);
    yield 'floor';
    SETPIECE[S.ti](S);
    landmarks(S);
    yield 'set';
    DECO[S.ti](S);
    yield 'deco';
    motif(S);
    occlusion(S);
    yield 'motif';
    for (const ob of S.obstacles) blockBase(S, ob);
    yield 'bases';
    walls(S);
    yield 'walls';
    doors(S);
    ctx.restore();
    yield 'doors';
  }
  function roomKey(o) {
    const th = o.theme || DEFAULT_THEME, d = o.doors || {}, ob = o.obstacles || [];
    return [themeIdx(o.themeIndex, th), th.bg, th.wall, o.seed | 0, o.w, o.h, o.type, d.n ? 1 : 0, d.s ? 1 : 0, d.e ? 1 : 0, d.w ? 1 : 0, ob.length, ob.length ? ob[0].x + ':' + ob[0].y : ''].join('|');
  }
  const readyRooms = new Map(); // key -> finished canvas
  let readyPx = 0;
  const READY_BUDGET = 1.2e7; // pixels (about 48 MB)
  function keepReady(key, c) {
    readyRooms.set(key, c);
    readyPx += c.width * c.height;
    while (readyPx > READY_BUDGET && readyRooms.size > 1) {
      const k = readyRooms.keys().next().value;
      const old = readyRooms.get(k);
      readyPx -= old.width * old.height;
      readyRooms.delete(k);
    }
  }

  function renderRoom(ctx, opts) {
    opts = opts || {};
    const key = roomKey(opts);
    const ready = readyRooms.get(key);
    const S = makeState(ctx, opts);
    if (ready && !opts._prof) {
      ctx.drawImage(ready, 0, 0);
    } else {
      const prof = opts._prof;
      let t0 = prof ? performance.now() : 0;
      for (const step of roomSteps(ctx, S)) {
        if (!prof) continue;
        ctx.getImageData(0, 0, 1, 1);
        const t1 = performance.now();
        prof[step] = (prof[step] || 0) + t1 - t0;
        t0 = t1;
      }
    }
    if (!opts._prof) {
      try {
        startLife(ctx, S, opts);
      } catch (e) {
        life.ctx = null;
      }
      scheduleWarm();
    }
  }

  // ---- drawing the rooms next door ahead of time ----
  let warmJob = null, warmTimer = 0;
  function neighbours() {
    const run = G.run, room = G.room;
    if (!run || !room || !run.map || !run.map.rooms) return [];
    const out = [];
    const D = { n: [0, -1], s: [0, 1], e: [1, 0], w: [-1, 0] };
    for (const k in D) {
      if (!room.doors || !room.doors[k]) continue;
      const r = run.map.rooms.get(room.gx + D[k][0] + ',' + (room.gy + D[k][1]));
      if (r && r.obstacles && r.w) out.push(r);
    }
    return out;
  }
  function nextWarmJob() {
    const run = G.run;
    for (const r of neighbours()) {
      const opts = { theme: run.theme, themeIndex: run.floor, seed: r.seed, type: r.type, doors: r.doors, obstacles: r.obstacles, w: r.w, h: r.h };
      const th = opts.theme || DEFAULT_THEME, ti = themeIdx(opts.themeIndex, th);
      const missing = r.obstacles.filter((o) => !blockPics.has(blockKey(o, th, ti)));
      const key = roomKey(opts);
      if (readyRooms.has(key) && !missing.length) continue;
      let steps = null, canvas = null;
      if (!readyRooms.has(key)) {
        canvas = document.createElement('canvas');
        canvas.width = r.w;
        canvas.height = r.h;
        steps = roomSteps(canvas.getContext('2d'), makeState(canvas.getContext('2d'), opts));
      }
      return { key, steps, canvas, blocks: missing, th, ti, room: G.room };
    }
    return null;
  }
  function calm() {
    const S = G.S, room = G.room;
    return !!(S && S.screen === 'play' && room && room.doorsOpen);
  }
  function scheduleWarm() {
    if (warmTimer || typeof window === 'undefined') return;
    const go = (deadline) => {
      warmTimer = 0;
      try {
        warmStep(deadline);
      } catch (e) {
        warmJob = null;
      }
    };
    if (window.requestIdleCallback) warmTimer = window.requestIdleCallback(go, { timeout: 300 });
    else warmTimer = setTimeout(() => go({ timeRemaining: () => 8, didTimeout: false }), 120);
  }
  function warmStep(deadline) {
    if (!calm()) {
      // try again later; a fight in progress gets every millisecond
      warmJob = null;
      setTimeout(scheduleWarm, 700);
      return;
    }
    if (warmJob && warmJob.room !== G.room) warmJob = null;
    if (!warmJob) warmJob = nextWarmJob();
    if (!warmJob) return; // all neighbours ready
    const left = () => (deadline && deadline.timeRemaining ? deadline.timeRemaining() : 8);
    // at most one step per idle slot when the slot is short, a few when it is long
    // A slow machine may never be idle: after waiting (didTimeout) take one small step anyway.
    let budget = 3, force = !!(deadline && deadline.didTimeout);
    while (warmJob && budget-- > 0 && (force || left() > 6)) {
      force = false;
      if (warmJob.steps) {
        const r = warmJob.steps.next();
        if (r.done) {
          keepReady(warmJob.key, warmJob.canvas);
          warmJob.steps = null;
        }
      } else if (warmJob.blocks.length) {
        for (let k = 0; k < 4 && warmJob.blocks.length; k++) blockPic(warmJob.blocks.shift(), warmJob.th, warmJob.ti);
      } else warmJob = null;
    }
    scheduleWarm();
  }

  // ------------------------------------------------------------------
  // Background life: drips, ripples, swaying plants, glints and small critters that scatter
  // from the heroes. Drawn straight into the room picture in small patches (each patch is put
  // back before the next frame), so it costs almost nothing and always stays under everything
  // that matters. Kept dim and slow so that it never competes with monsters or bullets.
  // ------------------------------------------------------------------
  const life = { ctx: null, actors: [], seed: 0, w: 0, h: 0, raf: 0, last: 0, t: 0 };
  function freeSpot(S, R, margin, avoid) {
    for (let i = 0; i < 24; i++) {
      const x = S.T + margin + R() * (S.w - 2 * S.T - 2 * margin), y = S.T + margin + 20 + R() * (S.h - 2 * S.T - 2 * margin - 20);
      let ok = true;
      for (const o of S.obstacles) {
        if (x > o.x - avoid && x < o.x + o.w + avoid && y > o.y - avoid - 22 * (o.level || 1) && y < o.y + o.h + avoid) {
          ok = false;
          break;
        }
      }
      if (ok && Math.hypot(x - S.w / 2, y - S.h / 2) < (S.type === 'combat' ? 0 : 150)) ok = false;
      if (ok) return [x, y];
    }
    return null;
  }
  function makeActors(S) {
    const R = mulberry32(((S.seed | 0) ^ 0x5bd1e995) + S.ti * 7);
    const out = [];
    const area = S.area;
    const add = (a) => {
      if (!a) return;
      a.bx = Math.max(0, Math.floor(a.bx));
      a.by = Math.max(0, Math.floor(a.by));
      a.bw = Math.min(S.w - a.bx, Math.ceil(a.bw));
      a.bh = Math.min(S.h - a.by, Math.ceil(a.bh));
      if (a.bw > 2 && a.bh > 2) out.push(a);
    };
    // drips from the north wall face (floors 1 and 3) or glints on the glass (floor 2)
    const nDrip = 2 + ((R() * 2) | 0);
    for (let i = 0; i < nDrip; i++) {
      const x = S.T + 30 + R() * (S.w - 2 * S.T - 60);
      if (S.doors.n && Math.abs(x - S.w / 2) < S.D / 2 + 20) continue;
      if (S.ti !== 1 && S.ti !== 3) add({ k: 'drip', x, y0: 14, y1: S.T + 10 + R() * 14, per: 3 + R() * 4, ph: R() * 6, bx: x - 16, by: 10, bw: 32, bh: S.T + 40 });
    }
    const nGlint = S.ti === 1 ? Math.round(area / 160000) + 3 : Math.round(area / 400000) + 1;
    for (let i = 0; i < nGlint; i++) {
      const p = freeSpot(S, R, 20, 10);
      if (p) add({ k: 'glint', x: p[0], y: p[1], per: 4 + R() * 5, ph: R() * 9, bx: p[0] - 8, by: p[1] - 8, bw: 16, bh: 16 });
    }
    if (S.ti === 3) coldActors(S, R, add);
    // swaying plants: fronds (floor 1), dry grass (floor 2), kelp (floor 3); nothing grows in the cold
    const nPlant = S.ti === 3 ? 0 : Math.round(area / 150000) + 2;
    for (let i = 0; i < nPlant; i++) {
      const p = freeSpot(S, R, 30, 16);
      if (!p) continue;
      const blades = [];
      const n = 3 + ((R() * 4) | 0);
      for (let k = 0; k < n; k++) blades.push({ a: -Math.PI / 2 + (R() - 0.5) * 1.4, l: (S.ti === 2 ? 14 : 9) + R() * (S.ti === 2 ? 14 : 9), ph: R() * 6 });
      add({ k: 'plant', x: p[0], y: p[1], blades, bx: p[0] - 34, by: p[1] - 34, bw: 68, bh: 40 });
    }
    // drifting motes: spores (1), sand wisps (2), bubbles (3)
    const nMote = S.ti === 3 ? 0 : Math.round(area / 300000) + 1;
    for (let i = 0; i < nMote; i++) {
      const p = freeSpot(S, R, 60, 0);
      if (!p) continue;
      add({ k: 'mote', x: p[0], y: p[1], ph: R() * 10, bx: p[0] - 50, by: p[1] - 90, bw: 100, bh: 110, seeds: [R(), R(), R(), R(), R()] });
    }
    // critters that scatter
    const nBug = Math.round(area / 260000) + 2;
    for (let i = 0; i < nBug; i++) {
      const p = freeSpot(S, R, 70, 24);
      if (!p) continue;
      const home = 56;
      add({ k: 'bug', hx: p[0], hy: p[1], x: p[0], y: p[1], a: R() * TAU, v: 0, wait: R() * 2, hide: 0, sz: 0.8 + R() * 0.4, ph: R() * 6, bx: p[0] - home - 10, by: p[1] - home - 10, bw: (home + 10) * 2, bh: (home + 10) * 2, home, R: mulberry32(((S.seed | 0) + i * 977) | 0) });
    }
    return out;
  }
  function startLife(ctx, S, opts) {
    life.ctx = null;
    if (typeof window === 'undefined' || !ctx.canvas) return;
    const actors = makeActors(S);
    for (const a of actors) {
      const c = document.createElement('canvas');
      c.width = a.bw;
      c.height = a.bh;
      c.getContext('2d').drawImage(ctx.canvas, a.bx, a.by, a.bw, a.bh, 0, 0, a.bw, a.bh);
      a.patch = c;
    }
    Object.assign(life, { lamp: null, ctx, actors, seed: opts.seed | 0, w: opts.w, h: opts.h, th: S.th, ti: S.ti, t: 0, last: 0 });
    drawLife(0, 0); // first frame goes into the picture right away (also for still screenshots)
    if (!life.raf && window.requestAnimationFrame) life.raf = window.requestAnimationFrame(lifeTick);
  }
  function lifeTick(now) {
    life.raf = 0;
    const room = G.room;
    if (!life.ctx || !room || (room.seed | 0) !== life.seed || room.w !== life.w || room.h !== life.h) {
      life.ctx = null;
      return;
    }
    life.raf = window.requestAnimationFrame(lifeTick);
    if (G.S && G.S.screen !== 'play') {
      life.last = now;
      return;
    }
    if (now - life.last < 33) return; // about 30 updates a second is plenty
    const dt = life.last ? Math.min(0.1, (now - life.last) / 1000) : 0.033;
    life.last = now;
    life.t += dt;
    try {
      drawLife(life.t, dt);
    } catch (e) {
      life.ctx = null;
    }
  }
  function drawLife(t, dt) {
    const ctx = life.ctx;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    for (const a of life.actors) if (t > 0) ctx.drawImage(a.patch, a.bx, a.by);
    const ps = G.players || [];
    for (const a of life.actors) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(a.bx, a.by, a.bw, a.bh);
      ctx.clip();
      LIFE[a.k](ctx, a, t, dt, ps);
      ctx.restore();
    }
    ctx.restore();
  }
  // The Cold Shift's life: a few slow snowflakes, the swinging work lamp, steam from a pipe now and then.
  function coldActors(S, R, add) {
    const { w, h, T } = S;
    for (let i = 0, n = Math.round(S.area / 450000) + 2; i < n; i++) {
      const bw = 60, bh = Math.min(240, h - 2 * T - 40);
      const x = T + 20 + R() * (w - 2 * T - 40 - bw), y = T + 10 + R() * (h - 2 * T - 20 - bh);
      const flakes = [];
      for (let k = 0; k < 3; k++) flakes.push({ u: 10 + R() * (bw - 20), per: 7 + R() * 5, ph: R() * 12, sw: 3 + R() * 5, len: bh * (0.55 + R() * 0.4) });
      add({ k: 'snow', flakes, bx: x, by: y, bw, bh });
    }
    const lamp = coldLamps(S).find((l) => l.swing);
    if (lamp) add({ k: 'lamp', x: lamp.x, y0: 14, len: T - 2, ph: R() * 6, bx: lamp.x - 44, by: 4, bw: 88, bh: T + 34 });
    // a steam vent on the north wall, away from the door and the lamps
    for (let g = 0; g < 12; g++) {
      const x = T + 60 + R() * (w - 2 * T - 120);
      if (S.doors.n && Math.abs(x - w / 2) < S.D / 2 + 50) continue;
      if (coldLamps(S).some((l) => l.side === 'n' && Math.abs(l.x - x) < 70)) continue;
      add({ k: 'steam', x, y: T - 3, per: 6 + R() * 5, ph: R() * 10, bx: x - 40, by: 0, bw: 80, bh: T + 6 });
      break;
    }
  }
  const LIFE = {
    snow(ctx, a, t) {
      for (const f of a.flakes) {
        const p = ((t + f.ph) % f.per) / f.per;
        const fade = Math.min(1, p * 6, (1 - p) * 8);
        const x = a.bx + f.u + Math.sin(t * 0.9 + f.ph) * f.sw, y = a.by + p * f.len;
        // its shadow waits on the floor where it will land
        ctx.fillStyle = ha('#000000', 0.18 * p * fade);
        ctx.fillRect(a.bx + f.u - 1, a.by + f.len + 6, 2.4, 1.2);
        ctx.fillStyle = ha('#cfd7da', 0.55 * fade);
        ctx.fillRect(x - 0.8, y - 0.8, 1.6, 1.6);
      }
    },
    lamp(ctx, a, t) {
      // hangs from a bracket on the wall face and swings a little, as if something big walked past
      const ang = 0.2 * Math.sin(t * 1.15 + a.ph) + 0.05 * Math.sin(t * 2.7 + a.ph * 2);
      const lx = a.x + Math.sin(ang) * a.len, ly = a.y0 + Math.cos(ang) * a.len;
      life.lamp = { x: lx, y: ly, a: ang, seed: life.seed };
      ctx.fillStyle = '#22272a';
      ctx.fillRect(a.x - 6, a.y0 - 4, 12, 4);
      ctx.strokeStyle = '#121415';
      ctx.lineWidth = 1.4;
      ctx.setLineDash([2, 1.5]);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y0);
      ctx.lineTo(lx, ly - 5);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.save();
      ctx.translate(lx, ly);
      ctx.rotate(-ang);
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.beginPath();
      ctx.ellipse(2, 30, 10, 3, 0, 0, TAU);
      ctx.fill();
      ctx.fillStyle = '#394144';
      ctx.beginPath();
      ctx.moveTo(-3, -6);
      ctx.lineTo(3, -6);
      ctx.lineTo(9, 4);
      ctx.lineTo(-9, 4);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = ha('#ffffff', 0.14);
      ctx.fillRect(-2.5, -5.5, 1.2, 8);
      ctx.fillStyle = CS.lamp;
      ctx.beginPath();
      ctx.ellipse(0, 4, 8, 2.2, 0, 0, TAU);
      ctx.fill();
      ctx.globalCompositeOperation = 'lighter';
      softBlob(ctx, 0, 6, 18, CS.lamp, 0.25, 1.2, 0.9);
      ctx.restore();
    },
    steam(ctx, a, t) {
      // the stub of pipe, then a soft puff every few seconds that climbs the wall face and thins out
      ctx.fillStyle = 'rgba(0,0,0,0.5)';
      ctx.fillRect(a.x - 5, a.y - 12, 11, 14);
      ctx.fillStyle = '#353c3f';
      ctx.fillRect(a.x - 4, a.y - 14, 8, 14);
      ctx.fillStyle = '#23282a';
      ctx.beginPath();
      ctx.ellipse(a.x, a.y, 4, 1.8, 0, 0, TAU);
      ctx.fill();
      ctx.fillStyle = ha(CS.rust, 0.4);
      ctx.fillRect(a.x - 4, a.y - 8, 8, 2);
      const f = ((t + a.ph) % a.per) / a.per, span = 2.4 / a.per;
      if (f > span) return;
      const s = f / span;
      for (let k = 0; k < 4; k++) {
        const q = s * 1.3 - k * 0.12;
        if (q <= 0 || q >= 1) continue;
        const y = a.y - 2 - q * (a.y - 6), r = 5 + q * 14;
        softBlob(ctx, a.x + Math.sin(q * 3 + k) * 5, y, r, '#c4cdd0', 0.16 * Math.sin(q * Math.PI), 1.1, 0.9);
      }
    },
    drip(ctx, a, t) {
      const th = life.th;
      const f = ((t + a.ph) % a.per) / a.per;
      // a bead swells on the wall face, falls, and rings out on the floor
      if (f < 0.55) {
        const s = f / 0.55;
        ctx.fillStyle = ha(life.ti === 2 ? '#cdbaff' : '#bfe8d0', 0.25 + 0.25 * s);
        ctx.beginPath();
        ctx.ellipse(a.x, a.y0 + 2 + s * 2, 1 + s * 1.2, 1.2 + s * 1.6, 0, 0, TAU);
        ctx.fill();
      } else if (f < 0.65) {
        const s = (f - 0.55) / 0.1;
        ctx.fillStyle = ha('#e8fff4', 0.45);
        ctx.fillRect(a.x - 0.8, a.y0 + 4 + s * (a.y1 - a.y0 - 4), 1.6, 3.5);
      } else {
        const s = (f - 0.65) / 0.35;
        ctx.strokeStyle = ha(th.accent, 0.22 * (1 - s));
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.ellipse(a.x, a.y1, 2 + s * 12, (2 + s * 12) * 0.45, 0, 0, TAU);
        ctx.stroke();
        if (s < 0.5) {
          ctx.beginPath();
          ctx.ellipse(a.x, a.y1, 1 + s * 6, (1 + s * 6) * 0.45, 0, 0, TAU);
          ctx.stroke();
        }
      }
    },
    glint(ctx, a, t) {
      const f = ((t + a.ph) % a.per) / a.per;
      if (f > 0.25) return;
      const s = Math.sin((f / 0.25) * Math.PI);
      ctx.globalCompositeOperation = 'lighter';
      sparkle(ctx, a.x, a.y, 1.5 + s * 3, life.ti === 1 ? '#fff2c8' : life.th.accent, (life.ti === 3 ? 0.2 : 0.35) * s);
      ctx.globalCompositeOperation = 'source-over';
    },
    plant(ctx, a, t) {
      const th = life.th, ti = life.ti;
      const col = ti === 0 ? mix(th.deco, th.accent, 0.25, 0.8) : ti === 1 ? ha('#8a6a3a', 0.75) : mix(th.deco, th.accent, 0.3, 0.6);
      ctx.strokeStyle = 'rgba(0,0,0,0.3)';
      ctx.lineWidth = ti === 2 ? 3 : 2.2;
      ctx.lineCap = 'round';
      const sway = (b) => Math.sin(t * (ti === 2 ? 0.9 : 1.4) + b.ph + a.x * 0.01) * (ti === 2 ? 0.28 : 0.18);
      ctx.beginPath();
      for (const b of a.blades) {
        const an = b.a + sway(b);
        ctx.moveTo(a.x + 1, a.y + 1);
        ctx.quadraticCurveTo(a.x + Math.cos(b.a) * b.l * 0.5 + 1, a.y + Math.sin(b.a) * b.l * 0.5 + 1, a.x + Math.cos(an) * b.l + 1, a.y + Math.sin(an) * b.l + 1);
      }
      ctx.stroke();
      ctx.strokeStyle = col;
      ctx.lineWidth = ti === 2 ? 2 : 1.4;
      ctx.beginPath();
      for (const b of a.blades) {
        const an = b.a + sway(b);
        ctx.moveTo(a.x, a.y);
        ctx.quadraticCurveTo(a.x + Math.cos(b.a) * b.l * 0.5, a.y + Math.sin(b.a) * b.l * 0.5, a.x + Math.cos(an) * b.l, a.y + Math.sin(an) * b.l);
      }
      ctx.stroke();
      ctx.lineCap = 'butt';
    },
    mote(ctx, a, t) {
      const th = life.th, ti = life.ti;
      for (let i = 0; i < 5; i++) {
        const sd = a.seeds[i];
        const f = ((t * (0.08 + sd * 0.06) + sd * 7 + a.ph) % 1);
        const fade = Math.sin(f * Math.PI);
        let x, y;
        if (ti === 1) {
          // sand drifting sideways in a gentle wind
          x = a.bx + f * a.bw;
          y = a.by + 30 + sd * 60 + Math.sin(f * 6 + sd * 9) * 4;
          ctx.fillStyle = ha('#e8c890', 0.3 * fade);
          ctx.fillRect(x, y, 2.2, 1);
        } else {
          // spores (1) and bubbles (3) rising slowly
          x = a.x + (sd - 0.5) * 70 + Math.sin(t * 0.7 + sd * 10) * 6;
          y = a.by + a.bh - 6 - f * (a.bh - 12);
          if (ti === 2) {
            ctx.strokeStyle = ha('#d8ccff', 0.28 * fade);
            ctx.lineWidth = 0.8;
            ctx.beginPath();
            ctx.arc(x, y, 1.5 + sd * 1.5, 0, TAU);
            ctx.stroke();
          } else {
            ctx.fillStyle = ha(th.accent, 0.3 * fade);
            ctx.fillRect(x, y, 1.6, 1.6);
          }
        }
      }
    },
    bug(ctx, a, t, dt, ps) {
      // wander near home; run from any hero within reach, hide for a while, then come back
      let near = null, nd = 1e9;
      for (const p of ps) {
        if (!p || p.downed) continue;
        const d = Math.hypot(p.x - a.x, p.y - a.y);
        if (d < nd) {
          nd = d;
          near = p;
        }
      }
      const R = a.R;
      if (near && nd < 120) {
        a.a = Math.atan2(a.y - near.y, a.x - near.x) + (R() - 0.5) * 0.4;
        a.v = 95;
        a.hide = 3 + R() * 3;
        a.wait = 0;
      } else if (a.hide > 0) {
        a.hide -= dt;
        a.v = Math.max(0, a.v - 200 * dt);
      } else if (a.wait > 0) {
        a.wait -= dt;
        a.v = 0;
      } else {
        if (a.v === 0) {
          const back = Math.atan2(a.hy - a.y, a.hx - a.x);
          const far = Math.hypot(a.hx - a.x, a.hy - a.y) > a.home * 0.5;
          a.a = far ? back + (R() - 0.5) * 0.6 : R() * TAU;
          a.v = 18 + R() * 14;
          a.go = 0.4 + R() * 1.2;
        }
        a.go -= dt;
        if (a.go <= 0) {
          a.v = 0;
          a.wait = 0.6 + R() * 2.5;
        }
      }
      a.x += Math.cos(a.a) * a.v * dt;
      a.y += Math.sin(a.a) * a.v * dt;
      const dx = a.x - a.hx, dy = a.y - a.hy, d = Math.hypot(dx, dy);
      if (d > a.home) {
        a.x = a.hx + (dx / d) * a.home;
        a.y = a.hy + (dy / d) * a.home;
        if (a.hide <= 0) a.v = 0;
      }
      if (a.hide > 0 && d >= a.home - 1) return; // tucked away out of sight
      const ti = life.ti, s = a.sz;
      ctx.save();
      ctx.translate(a.x, a.y);
      ctx.rotate(a.a);
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.beginPath();
      ctx.ellipse(1, 1.5, 4.2 * s, 2.6 * s, 0, 0, TAU);
      ctx.fill();
      const step = a.v > 0 ? Math.sin(t * 30 + a.ph) * 1.2 : 0;
      ctx.strokeStyle = 'rgba(10,8,6,0.8)';
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      for (const sd of [-1, 1]) {
        for (let k = -1; k <= 1; k++) {
          ctx.moveTo(k * 1.6 * s, 0);
          ctx.lineTo(k * 1.6 * s + step * sd * (k === 0 ? -1 : 1), sd * 3.6 * s);
        }
      }
      ctx.stroke();
      ctx.fillStyle = ti === 0 ? '#1c2a1e' : ti === 1 ? '#3a2a14' : ti === 3 ? '#2a2e30' : '#231c33';
      ctx.beginPath();
      ctx.ellipse(0, 0, 3.6 * s, 2.2 * s, 0, 0, TAU);
      ctx.fill();
      // (in the Cold Shift these are tiny wind-up repair bots with an amber eye)
      ctx.fillStyle = ti === 1 ? ha('#e0b060', 0.45) : ti === 3 ? ha('#d08a30', 0.6) : ha(life.th.accent, 0.3);
      ctx.beginPath();
      ctx.ellipse(-0.6 * s, -0.4, 1.8 * s, 1 * s, 0, 0, TAU);
      ctx.fill();
      ctx.restore();
    },
  };



  // ---------------- Verdant Wreck (0) ----------------
  function verdantTile(S) {
    const { ctx, th, w, h, R } = S;
    const P = 80;
    for (let y = 0; y < h; y += P) {
      for (let x = 0; x < w; x += P) {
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
    // accent specks (fine texture, part of the tile)
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 110; i++) {
      ctx.fillStyle = ha(th.accent, S.rr(0.08, 0.28));
      const sz = S.rr(0.8, 1.8);
      ctx.fillRect(S.rr(2, w - 4), S.rr(2, h - 4), sz, sz);
    }
    ctx.restore();
  }

  function root(S, x, y, ang, len, wid, depth) {
    const { ctx, R } = S;
    const seg = 12;
    const n = Math.max(2, (len / seg) | 0);
    const pts = [[x, y, wid]];
    let a = ang, cx = x, cy = y;
    for (let i = 0; i < n; i++) {
      a += (R() - 0.5) * 0.7;
      cx += Math.cos(a) * seg;
      cy += Math.sin(a) * seg;
      const k = 1 - (i + 1) / n;
      pts.push([cx, cy, Math.max(0.8, wid * (0.25 + 0.75 * k))]);
    }
    // one dark outline, one body, one thin light line: three draws per root
    taperPath(ctx, pts, 1.25, 0, 0);
    ctx.fillStyle = 'rgba(2,10,6,0.55)';
    ctx.fill();
    taperPath(ctx, pts, 0, 0, 0);
    ctx.fillStyle = mix(S.th.deco, S.th.tile, 0.25);
    ctx.fill();
    ctx.strokeStyle = ha(S.th.accent, 0.07);
    ctx.lineWidth = Math.max(0.6, wid * 0.2);
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let i = 0; i < pts.length; i++) {
      if (i) ctx.lineTo(pts[i][0] - 0.7, pts[i][1] - 0.7);
      else ctx.moveTo(pts[i][0] - 0.7, pts[i][1] - 0.7);
    }
    ctx.stroke();
    if (depth > 0) {
      const nb = 1 + ((R() * 2) | 0);
      for (let b = 0; b < nb; b++) {
        const p = pts[1 + ((R() * (pts.length - 2)) | 0)];
        root(S, p[0], p[1], ang + (R() < 0.5 ? -1 : 1) * S.rr(0.5, 1.2), len * S.rr(0.3, 0.55), wid * 0.55, depth - 1);
      }
    }
  }


  function mossPatch(S, x, y, r) {
    stamp(S, 'moss', 160, (T, cx, cy) => mossPaint(T, cx, cy, 40), x, y, r / 40, S.R() * TAU);
  }
  function mossPaint(S, x, y, r) {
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
    stamp(S, 'fungi', 64, (T, cx, cy) => fungiPaint(T, cx, cy), x, y, 1, 0);
  }
  function fungiPaint(S, x, y) {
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
  }

  // ---------------- Glass Expanse (1) ----------------
  function glassTile(S) {
    const { ctx, th, w, h, R, E } = S;
    const C = 64;
    const cols = Math.round(w / C), rows = Math.round(h / C);
    // Tile edges stay straight; points along them come from the shared edge random (E), so every
    // variant fits next to every other one. Inner points are this variant's own.
    const edgeJit = [];
    for (let i = 0; i <= cols; i++) edgeJit.push(i === 0 || i === cols ? 0 : E() * 36 - 18);
    const pts = [];
    for (let j = 0; j <= rows; j++) {
      const row = [];
      for (let i = 0; i <= cols; i++) {
        const ex = i === 0 || i === cols, ey = j === 0 || j === rows;
        let px = i * C, py = j * C;
        if (ex && ey) { /* corner */ }
        else if (ey) px += edgeJit[i];
        else if (ex) py += edgeJit[j];
        else { px += S.rr(-18, 18); py += S.rr(-18, 18); }
        row.push([px, py]);
      }
      pts.push(row);
    }
    // fill plates one by one, but stroke every seam and lit edge in one batched path each
    const seams = new Path2D(), lits = new Path2D();
    const sheen = ha(th.accent, 0.03);
    const plate = (ps) => {
      const k = R();
      const pp = new Path2D();
      pp.moveTo(ps[0][0], ps[0][1]);
      for (let i = 1; i < ps.length; i++) pp.lineTo(ps[i][0], ps[i][1]);
      pp.closePath();
      ctx.fillStyle = k < 0.5 ? mix(th.tile, th.bg, k * 0.9) : mix(th.tile, th.deco, (k - 0.5) * 0.35);
      ctx.fill(pp);
      if (k > 0.8) {
        ctx.fillStyle = sheen;
        ctx.fill(pp);
      }
      seams.addPath(pp);
      const l = ps[ps.length - 1];
      lits.moveTo(l[0] + 1.2, l[1]);
      lits.lineTo(ps[0][0] + 1.2, ps[0][1] + 1.2);
      lits.lineTo(ps[1][0], ps[1][1] + 1.2);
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
    ctx.strokeStyle = ha(th.bg, 0.95);
    ctx.lineWidth = 1.6;
    ctx.stroke(seams);
    ctx.strokeStyle = ha(th.accent, 0.06);
    ctx.lineWidth = 0.8;
    ctx.stroke(lits);
    // hairline cracks and glints (fine texture, part of the tile)
    ctx.strokeStyle = ha('#ffe0a0', 0.08);
    ctx.lineWidth = 0.8;
    for (let i = 0; i < 40; i++) crack(S, S.rr(30, w - 30), S.rr(30, h - 30), S.rr(14, 40), R() * TAU, 2);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 44; i++) {
      const big = R() < 0.15;
      const x = S.rr(14, w - 14), y = S.rr(14, h - 14);
      sparkle(ctx, x, y, big ? S.rr(2.5, 4) : S.rr(1, 2), th.accent, big ? 0.35 : 0.22);
      if (big) softBlob(ctx, x, y, 10, th.accent, 0.05);
    }
    ctx.restore();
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
    stamp(S, 'drift', 240, (T, cx, cy) => driftPaint(T, cx, cy, 100, 0), x, y, r / 100, a);
  }
  function driftPaint(S, x, y, r, a) {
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
  }

  // ---------------- Undertow (2) ----------------
  function undertowTile(S) {
    const { ctx, th, w, h, R, E } = S;
    // Row heights and the flag that straddles the tile's side edge come from the shared edge
    // random (E), so every variant (also mirrored) continues its neighbours' rows seamlessly.
    const heights = [];
    for (let sum = 0; sum < h; ) {
      let rh = 38 + E() * 16;
      if (h - sum - rh < 38) rh = h - sum;
      heights.push(rh);
      sum += rh;
    }
    const flag = (x, y, fw, rh, k, extras) => {
      rrect(ctx, x + 1.5, y + 1.5, fw - 3, rh - 3, 5);
      ctx.fillStyle = k < 0.45 ? mix(th.tile, th.bg, k * 0.8) : mix(th.tile, th.deco, (k - 0.45) * 0.32);
      ctx.fill();
      if (k > 0.82) {
        ctx.fillStyle = ha('#cdbaff', 0.025);
        ctx.fill();
      }
      ctx.fillStyle = ha(th.accent, 0.05);
      ctx.fillRect(x + 4, y + 2, fw - 8, 1);
      ctx.fillStyle = 'rgba(0,0,0,0.3)';
      ctx.fillRect(x + 4, y + rh - 3, fw - 8, 1.2);
      if (!extras) return;
      if (R() < 0.1) carvedGlyph(ctx, x + fw / 2, y + rh / 2, S.rr(12, 18), R, th.edge, 0.08);
      if (R() < 0.3) {
        ctx.fillStyle = 'rgba(0,0,0,0.25)';
        for (let i = 0; i < 4; i++) {
          ctx.beginPath();
          ctx.arc(x + S.rr(6, fw - 6), y + S.rr(6, rh - 6), S.rr(0.8, 2), 0, TAU);
          ctx.fill();
        }
      }
    };
    let y = 0;
    for (const rh of heights) {
      const sw = 50 + E() * 50, sk = E();
      // the straddling flag, centred on the edge, drawn on both sides
      flag(-sw / 2, y, sw, rh, sk, false);
      flag(w - sw / 2, y, sw, rh, sk, false);
      let x = sw / 2;
      const end = w - sw / 2;
      while (x < end - 1) {
        let fw = S.rr(48, 110);
        if (end - (x + fw) < 40) fw = end - x;
        flag(x, y, fw, rh, R(), true);
        x += fw;
      }
      y += rh;
    }
    // tiny bubble rings (fine texture, part of the tile)
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = ha('#d8ccff', 0.12);
    ctx.lineWidth = 0.8;
    ctx.fillStyle = ha('#ffffff', 0.12);
    for (let i = 0; i < 34; i++) {
      const px = S.rr(6, w - 6), py = S.rr(6, h - 6), r = S.rr(1, 3.5);
      ctx.beginPath();
      ctx.arc(px, py, r, 0, TAU);
      ctx.stroke();
      ctx.fillRect(px - r * 0.5, py - r * 0.5, 1, 1);
    }
    ctx.restore();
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
    stamp(S, 'coral', 72, (T, cx, cy) => coralPaint(T, cx, cy), x, y, 1, S.rr(-0.4, 0.4));
  }
  function coralPaint(S, x, y) {
    const { ctx, R } = S;
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.beginPath();
    ctx.ellipse(x + 2, y + 3, 12, 8, 0, 0, TAU);
    ctx.fill();
    const n = 2 + ((R() * 3) | 0);
    for (let i = 0; i < n; i++) coral(S, x, y, R() * TAU, S.rr(7, 13), S.rr(2, 3.2), 2);
  }
  function anemone(S, x, y) {
    stamp(S, 'anemone', 40, (T, cx, cy) => anemonePaint(T, cx, cy), x, y, 1, S.R() * TAU);
  }
  function anemonePaint(S, x, y) {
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

  function causticPaint(S, x, y) {
    const { ctx, th, R } = S;
    const cr = 140;
    ctx.globalCompositeOperation = 'lighter';
    softBlob(ctx, x, y, cr, th.accent, 0.035);
    const m = 16 + ((R() * 8) | 0);
    for (let i = 0; i < m; i++) {
      const a = R() * TAU, d = Math.sqrt(R()) * cr * 0.9;
      blobPath(ctx, x + Math.cos(a) * d, y + Math.sin(a) * d * 0.8, S.rr(8, 20), R, 7, 0.35);
      ctx.strokeStyle = ha(th.accent, 0.03 + 0.04 * (1 - d / cr));
      ctx.lineWidth = S.rr(1, 2.4);
      ctx.stroke();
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
      stamp(S, 'caustic', 300, causticPaint, p[0], p[1], S.rr(60, 140) / 140, R() * TAU);
    }
    ctx.restore();
  }

  // ---------------- Stamps: small floor pieces painted once per floor, then copied ----------------
  // Moss, fungi, coral, sand drifts and caustics are painted into a few small variants the first
  // time a floor needs them, then placed with a random turn and size. Same look, far less work.
  const stampSets = new Map();
  function stamp(S, name, size, paint, x, y, scale, rot) {
    const key = name + '|' + S.ti + S.th.deco + S.th.accent + S.th.tile;
    let set = stampSets.get(key);
    if (!set) {
      set = [];
      stampSets.set(key, set);
      if (stampSets.size > 40) stampSets.delete(stampSets.keys().next().value);
    }
    const v = (S.R() * 4) | 0;
    let c = set[v];
    if (!c) {
      c = set[v] = document.createElement('canvas');
      c.width = c.height = size;
      const R = mulberry32(name.length * 7919 + name.charCodeAt(0) * 131 + v * 977 + S.ti * 31);
      paint({ ctx: c.getContext('2d'), th: S.th, ti: S.ti, R, rr: (a, b) => a + R() * (b - a), w: size, h: size }, size / 2, size / 2);
    }
    const { ctx } = S;
    ctx.save();
    ctx.translate(x, y);
    if (rot) ctx.rotate(rot);
    if (scale && scale !== 1) ctx.scale(scale, scale);
    ctx.drawImage(c, -size / 2, -size / 2);
    ctx.restore();
  }

  // ---------------- Landmarks: one or two big set pieces per room ----------------
  // Flat, half-sunken pieces of the world (players walk over them), dark and calm so that
  // monsters and bullets always stand out against them.
  function landmarkSpot(S, r) {
    let best = null, bestScore = Infinity;
    const { w, h, T } = S;
    const doorPts = [];
    if (S.doors.n) doorPts.push([w / 2, T]);
    if (S.doors.s) doorPts.push([w / 2, h - T]);
    if (S.doors.w) doorPts.push([T, h / 2]);
    if (S.doors.e) doorPts.push([w - T, h / 2]);
    for (let i = 0; i < 14; i++) {
      const x = S.rr(T + r * 0.6, w - T - r * 0.6), y = S.rr(T + r * 0.6 + 30, h - T - r * 0.6);
      let score = 0;
      for (const o of S.obstacles) {
        const dx = Math.max(o.x - x, 0, x - o.x - o.w), dy = Math.max(o.y - y, 0, y - o.y - o.h);
        const d = Math.hypot(dx, dy);
        if (d < r) score += (r - d) * (o.level > 1 ? 1.5 : 1);
      }
      for (const d of doorPts) {
        const dd = Math.hypot(d[0] - x, d[1] - y);
        if (dd < r + 120) score += (r + 120 - dd) * 2;
      }
      if (S.motifR && Math.hypot(x - S.cx, y - S.cy) < S.motifR + r * 0.5) score += 400;
      if (S.taken) for (const t of S.taken) if (Math.hypot(t[0] - x, t[1] - y) < t[2] + r) score += 500;
      if (score < bestScore) {
        bestScore = score;
        best = [x, y];
      }
    }
    (S.taken = S.taken || []).push([best[0], best[1], r]);
    return best;
  }
  function landmarks(S) {
    const list = LANDMARKS[S.ti];
    if (!list) return;
    const n = S.area > 1.3e6 ? 2 : 1;
    const start = (S.R() * list.length) | 0;
    for (let i = 0; i < n; i++) list[(start + i) % list.length](S);
  }
  function sinkEdge(S, x, y, rx, ry) {
    // a ring of loose floor and grit where a piece sinks into the ground
    const { ctx, th } = S;
    ctx.strokeStyle = 'rgba(0,0,0,0.35)';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
    ctx.stroke();
    ctx.strokeStyle = ha(th.deco, 0.35);
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }

  // Floor 1: a ship's engine bell, sunk nose-down in the deck, vanes and all.
  function lmEngine(S) {
    const { ctx, th } = S;
    const r = S.rr(95, 135);
    const [x, y] = landmarkSpot(S, r);
    softBlob(ctx, x + 10, y + 14, r * 1.25, '#000000', 0.55, 1, 0.85);
    const metal = mixHex(th.wall, '#7d8a90', 0.35);
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(1, 0.82);
    ctx.fillStyle = shade(metal, -0.25);
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.55)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * TAU;
      ctx.moveTo(Math.cos(a) * r * 0.78, Math.sin(a) * r * 0.78);
      ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    ctx.stroke();
    ctx.fillStyle = shade(metal, 0.15);
    for (let k = 0; k < 32; k++) {
      const a = (k / 32) * TAU;
      ctx.fillRect(Math.cos(a) * r * 0.9 - 1.5, Math.sin(a) * r * 0.9 - 1.5, 3, 3);
    }
    const g = ctx.createRadialGradient(0, 0, r * 0.1, 0, 0, r * 0.78);
    g.addColorStop(0, 'rgba(0,0,0,0.95)');
    g.addColorStop(0.7, shade(metal, -0.6));
    g.addColorStop(1, shade(metal, -0.35));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.78, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = shade(metal, -0.1);
    ctx.lineWidth = 5;
    ctx.beginPath();
    for (let k = 0; k < 9; k++) {
      const a = (k / 9) * TAU + 0.2;
      ctx.moveTo(Math.cos(a) * r * 0.2, Math.sin(a) * r * 0.2);
      ctx.quadraticCurveTo(Math.cos(a + 0.35) * r * 0.5, Math.sin(a + 0.35) * r * 0.5, Math.cos(a + 0.5) * r * 0.74, Math.sin(a + 0.5) * r * 0.74);
    }
    ctx.stroke();
    ctx.strokeStyle = ha(th.edge, 0.07);
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.globalCompositeOperation = 'lighter';
    softBlob(ctx, 0, 0, r * 0.35, '#ff8a4a', 0.06);
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = shade(metal, -0.3);
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.16, 0, TAU);
    ctx.fill();
    ctx.restore();
    sinkEdge(S, x, y, r + 4, (r + 4) * 0.82);
    for (let i = 0; i < 4; i++) {
      const a = S.rr(0.2, 1.8) + (S.R() < 0.5 ? Math.PI : 0);
      mossPatch(S, x + Math.cos(a) * r * 0.9, y + Math.sin(a) * r * 0.75, S.rr(20, 34));
    }
    root(S, x + r * 0.7, y - r * 0.4, S.rr(-0.5, 0.5), S.rr(90, 150), 7, 1);
  }

  // Floor 1: a long run of the old ship's hull plating with its portholes, sunk flush in the deck.
  function lmHullRun(S) {
    const { ctx, th } = S;
    const L = S.rr(320, 460), Wd = S.rr(70, 90);
    const [x, y] = landmarkSpot(S, L * 0.45);
    const a = S.R() < 0.5 ? S.rr(-0.25, 0.25) : Math.PI / 2 + S.rr(-0.2, 0.2);
    const metal = mixHex(th.wall, '#6f7d84', 0.3);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(a);
    ctx.fillStyle = 'rgba(0,0,0,0.4)';
    ctx.fillRect(-L / 2 + 6, -Wd / 2 + 8, L, Wd);
    ctx.fillStyle = shade(metal, -0.3);
    ctx.fillRect(-L / 2, -Wd / 2, L, Wd);
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    for (let u = -L / 2 + 60; u < L / 2; u += 60) ctx.fillRect(u, -Wd / 2, 2, Wd);
    ctx.fillStyle = shade(metal, 0.05);
    for (let u = -L / 2 + 6; u < L / 2 - 4; u += 10) {
      ctx.fillRect(u, -Wd / 2 + 4, 2, 2);
      ctx.fillRect(u, Wd / 2 - 6, 2, 2);
    }
    for (let u = -L / 2 + 30; u < L / 2 - 20; u += 60) {
      ctx.fillStyle = shade(metal, 0.1);
      ctx.beginPath();
      ctx.arc(u, 0, 15, 0, TAU);
      ctx.fill();
      ctx.fillStyle = '#05080a';
      ctx.beginPath();
      ctx.arc(u, 0, 11, 0, TAU);
      ctx.fill();
      softBlob(ctx, u, 1, 9, th.accent, 0.12);
      ctx.strokeStyle = ha('#ffffff', 0.12);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(u, 0, 8, -2.4, -1.2);
      ctx.stroke();
    }
    ctx.fillStyle = th.tile;
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo((s * L) / 2 + s * 2, -Wd / 2 - 2);
      for (let v = -Wd / 2; v <= Wd / 2; v += 10) ctx.lineTo((s * L) / 2 - s * S.rr(0, 16), v);
      ctx.lineTo((s * L) / 2 + s * 2, Wd / 2 + 2);
      ctx.closePath();
      ctx.fill();
    }
    ctx.strokeStyle = ha(th.edge, 0.06);
    ctx.lineWidth = 1;
    ctx.strokeRect(-L / 2 + 12, -Wd / 2 + 0.5, L - 24, Wd - 1);
    ctx.restore();
    for (let i = 0; i < 3; i++) {
      const d = S.rr(-L / 2, L / 2);
      mossPatch(S, x + Math.cos(a) * d, y + Math.sin(a) * d + S.rr(-20, 20), S.rr(14, 26));
    }
  }

  // Tapered outline along a list of [x, y, width] points.
  function taperPath(ctx, pts, grow, dx, dy) {
    ctx.beginPath();
    const L = [], Rr = [];
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i], q = pts[Math.min(i + 1, pts.length - 1)], o = pts[Math.max(i - 1, 0)];
      const da = Math.atan2(q[1] - o[1], q[0] - o[0]) + Math.PI / 2;
      const r = p[2] / 2 + grow;
      L.push([p[0] + Math.cos(da) * r + dx, p[1] + Math.sin(da) * r + dy]);
      Rr.push([p[0] - Math.cos(da) * r + dx, p[1] - Math.sin(da) * r + dy]);
    }
    ctx.moveTo(L[0][0], L[0][1]);
    for (const p of L) ctx.lineTo(p[0], p[1]);
    for (let i = Rr.length - 1; i >= 0; i--) ctx.lineTo(Rr[i][0], Rr[i][1]);
    ctx.closePath();
  }

  // Floor 1: one giant root breaks out of a wall and crawls across the floor.
  function lmGiantRoot(S) {
    const { ctx, th, w, h, T } = S;
    const side = SIDES[(S.R() * 4) | 0];
    let x, y, a;
    if (side === 'n') { x = S.rr(w * 0.2, w * 0.8); y = T; a = Math.PI / 2; }
    else if (side === 's') { x = S.rr(w * 0.2, w * 0.8); y = h - T; a = -Math.PI / 2; }
    else if (side === 'w') { x = T; y = S.rr(h * 0.25, h * 0.75); a = 0; }
    else { x = w - T; y = S.rr(h * 0.25, h * 0.75); a = Math.PI; }
    if (S.doors[side] && Math.abs(side === 'n' || side === 's' ? x - w / 2 : y - h / 2) < 220) {
      if (side === 'n' || side === 's') x = x < w / 2 ? w * 0.2 : w * 0.8;
      else y = y < h / 2 ? h * 0.22 : h * 0.78;
    }
    a += S.rr(-0.4, 0.4);
    const len = Math.min(S.rr(380, 560), (side === 'n' || side === 's' ? h : w) * 0.7);
    const wid = S.rr(38, 54);
    const pts = [];
    let cx = x, cy = y, aa = a;
    const n = 18;
    for (let i = 0; i <= n; i++) {
      pts.push([cx, cy, wid * (1 - 0.85 * Math.pow(i / n, 1.2))]);
      aa += (S.R() - 0.5) * 0.35;
      cx += (Math.cos(aa) * len) / n;
      cy += (Math.sin(aa) * len) / n;
    }
    taperPath(ctx, pts, 5, 8, 10);
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fill();
    taperPath(ctx, pts, 0, 0, 0);
    ctx.fillStyle = mixHex('#3e2f20', th.deco, 0.35);
    ctx.fill();
    ctx.save();
    ctx.clip();
    ctx.lineWidth = 1.4;
    for (let k = -3; k <= 3; k++) {
      ctx.strokeStyle = k % 2 ? 'rgba(0,0,0,0.35)' : ha('#e8d0a8', 0.06);
      ctx.beginPath();
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i], q = pts[Math.min(i + 1, pts.length - 1)], o = pts[Math.max(i - 1, 0)];
        const da = Math.atan2(q[1] - o[1], q[0] - o[0]) + Math.PI / 2;
        const off = (k / 7) * p[2] + Math.sin(i * 1.3 + k) * 1.5;
        const px = p[0] + Math.cos(da) * off, py = p[1] + Math.sin(da) * off;
        if (i) ctx.lineTo(px, py);
        else ctx.moveTo(px, py);
      }
      ctx.stroke();
    }
    ctx.strokeStyle = ha(th.accent, 0.06);
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      if (i) ctx.lineTo(p[0] - 2, p[1] - p[2] * 0.3);
      else ctx.moveTo(p[0] - 2, p[1] - p[2] * 0.3);
    }
    ctx.stroke();
    ctx.restore();
    for (let i = 3; i < pts.length - 2; i += 3) {
      const p = pts[i];
      root(S, p[0], p[1], a + (S.R() < 0.5 ? -1 : 1) * S.rr(0.8, 1.4), S.rr(50, 110), Math.max(3, p[2] * 0.2), 1);
      if (S.R() < 0.6) mossPatch(S, p[0] + S.rr(-10, 10), p[1] + S.rr(-10, 10), S.rr(14, 24));
    }
    for (let i = 0; i < 2; i++) {
      const p = pts[2 + ((S.R() * (pts.length - 5)) | 0)];
      fungi(S, p[0] + S.rr(-p[2], p[2]) * 0.6, p[1] + S.rr(-6, 6));
    }
  }

  // Floor 2: a wave of glass that froze as it broke, lying across the sand.
  function lmGlassWave(S) {
    const { ctx, th } = S;
    const L = S.rr(360, 520), D = S.rr(80, 110);
    const [x, y] = landmarkSpot(S, L * 0.45);
    const a = S.rr(-0.35, 0.35) + (S.R() < 0.3 ? Math.PI / 2 : 0);
    const glass = mixHex(th.accent, '#fff0c8', 0.3);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(a);
    const crest = (u) => -D * 0.5 - Math.sin(((u + L / 2) / L) * Math.PI) * 18 + Math.sin(u * 0.03) * 6;
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.beginPath();
    ctx.moveTo(-L / 2, D * 0.1);
    for (let u = -L / 2; u <= L / 2; u += 16) ctx.lineTo(u, crest(u) - 14);
    ctx.lineTo(L / 2, D * 0.1);
    ctx.closePath();
    ctx.fill();
    const g = ctx.createLinearGradient(0, -D * 0.7, 0, D * 0.5);
    g.addColorStop(0, ha(glass, 0.28));
    g.addColorStop(0.35, ha(th.accent, 0.12));
    g.addColorStop(1, ha(th.accent, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(-L / 2, D * 0.5);
    for (let u = -L / 2; u <= L / 2; u += 16) ctx.lineTo(u, crest(u));
    ctx.lineTo(L / 2, D * 0.5);
    ctx.closePath();
    ctx.fill();
    ctx.lineWidth = 1.2;
    for (let k = 1; k <= 3; k++) {
      ctx.strokeStyle = ha(glass, 0.12 - k * 0.025);
      ctx.beginPath();
      for (let u = -L / 2 + k * 18; u <= L / 2 - k * 18; u += 16) {
        const v = crest(u) + k * 16 + Math.sin(u * 0.05 + k) * 3;
        if (u === -L / 2 + k * 18) ctx.moveTo(u, v);
        else ctx.lineTo(u, v);
      }
      ctx.stroke();
    }
    ctx.strokeStyle = ha(glass, 0.5);
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    for (let u = -L / 2; u <= L / 2; u += 8) {
      if (u === -L / 2) ctx.moveTo(u, crest(u));
      else ctx.lineTo(u, crest(u));
    }
    ctx.stroke();
    ctx.strokeStyle = ha('#ffffff', 0.25);
    ctx.lineWidth = 0.8;
    ctx.stroke();
    for (let i = 0; i < 26; i++) {
      const u = S.rr(-L * 0.4, L * 0.4), v = crest(u) - S.rr(4, 22), r = S.rr(1, 2.6);
      ctx.fillStyle = ha(glass, S.rr(0.25, 0.5));
      ctx.beginPath();
      ctx.arc(u, v, r, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
    sandDrift(S, x - Math.sin(a) * D * 0.4, y + Math.cos(a) * D * 0.4, L * 0.3, a);
  }

  // Floor 2: a glass dome, mostly buried, cracked open over the dark below.
  function lmDome(S) {
    const { ctx, th } = S;
    const r = S.rr(90, 130);
    const [x, y] = landmarkSpot(S, r);
    const glass = mixHex(th.accent, '#fff0c8', 0.3);
    softBlob(ctx, x + 8, y + 12, r * 1.2, '#000000', 0.5, 1, 0.8);
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(1, 0.8);
    ctx.fillStyle = '#080503';
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, TAU);
    ctx.fill();
    ctx.fillStyle = ha(th.accent, 0.08);
    ctx.fill();
    for (let k = 0; k < 8; k++) {
      for (let ring = 0; ring < 3; ring++) {
        if (S.R() < 0.4) continue;
        const a0 = (k / 8) * TAU, a1 = ((k + 1) / 8) * TAU, r0 = [0, 0.35, 0.65][ring] * r, r1 = [0.35, 0.65, 1][ring] * r;
        ctx.fillStyle = ha(glass, S.rr(0.05, 0.14));
        ctx.beginPath();
        ctx.arc(0, 0, r1 - 1, a0 + 0.02, a1 - 0.02);
        ctx.arc(0, 0, r0 + 1, a1 - 0.02, a0 + 0.02, true);
        ctx.closePath();
        ctx.fill();
      }
    }
    ctx.strokeStyle = ha(glass, 0.22);
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * TAU;
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    for (const f of [0.35, 0.65, 1]) {
      ctx.moveTo(r * f, 0);
      ctx.arc(0, 0, r * f, 0, TAU);
    }
    ctx.stroke();
    ctx.restore();
    for (let i = 0; i < 3; i++) sandDrift(S, x + S.rr(-r * 0.6, r * 0.6), y + r * S.rr(0.3, 0.7), S.rr(60, 100), S.rr(-0.3, 0.3));
    sinkEdge(S, x, y, r + 3, (r + 3) * 0.8);
  }

  // Floor 3: the clockwork wreck. A great gear and its partner, sunk in the flags, with a fallen hand.
  function gearPath(ctx, r, teeth, depth) {
    ctx.beginPath();
    const n = teeth * 4;
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * TAU;
      const rr = i % 4 < 2 ? r : r - depth;
      if (i) ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
      else ctx.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
    }
    ctx.closePath();
  }
  function gear(S, x, y, r, rot, metal) {
    const { ctx, th } = S;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(1, 0.82);
    ctx.rotate(rot);
    gearPath(ctx, r + 2, Math.round(r / 9), Math.max(6, r * 0.1));
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fill();
    gearPath(ctx, r, Math.round(r / 9), Math.max(6, r * 0.1));
    ctx.fillStyle = shade(metal, -0.25);
    ctx.fill();
    ctx.strokeStyle = ha(th.edge, 0.08);
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = 'rgba(4,2,10,0.85)';
    const rim = r * 0.78, hub = r * 0.24;
    for (let k = 0; k < 5; k++) {
      const a0 = (k / 5) * TAU + 0.18, a1 = ((k + 1) / 5) * TAU - 0.18;
      ctx.beginPath();
      ctx.arc(0, 0, rim, a0, a1);
      ctx.arc(0, 0, hub + 6, a1, a0, true);
      ctx.closePath();
      ctx.fill();
    }
    ctx.fillStyle = shade(metal, 0.05);
    ctx.beginPath();
    ctx.arc(0, 0, hub, 0, TAU);
    ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.beginPath();
    ctx.arc(0, 0, hub * 0.4, 0, TAU);
    ctx.fill();
    ctx.restore();
  }
  function lmClockwork(S) {
    const { ctx, th } = S;
    const r = S.rr(100, 140);
    const [x, y] = landmarkSpot(S, r * 1.3);
    const metal = mixHex(th.wall, '#a08a60', 0.35);
    softBlob(ctx, x + 10, y + 12, r * 1.5, '#000000', 0.5, 1.2, 0.8);
    gear(S, x, y, r, S.rr(0, 1), metal);
    const a2 = S.rr(0, TAU), r2 = r * S.rr(0.42, 0.55);
    gear(S, x + Math.cos(a2) * (r + r2 - 10), y + Math.sin(a2) * (r + r2 - 10) * 0.82, r2, S.rr(0, 1), metal);
    const ha2 = a2 + Math.PI + S.rr(-0.6, 0.6), hl = r * 1.6;
    ctx.save();
    ctx.translate(x + Math.cos(ha2) * r * 0.5, y + Math.sin(ha2) * r * 0.4);
    ctx.rotate(ha2);
    ctx.fillStyle = 'rgba(0,0,0,0.4)';
    ctx.beginPath();
    ctx.moveTo(4, 6);
    ctx.lineTo(hl + 4, 6);
    ctx.lineTo(4, 16);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = shade(metal, -0.1);
    ctx.beginPath();
    ctx.moveTo(0, -6);
    ctx.lineTo(hl * 0.8, -3);
    ctx.lineTo(hl, 0);
    ctx.lineTo(hl * 0.8, 3);
    ctx.lineTo(0, 6);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = ha(th.edge, 0.1);
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, 9, 0, TAU);
    ctx.fill();
    ctx.restore();
    ctx.strokeStyle = ha(mixHex(metal, '#ffffff', 0.2), 0.35);
    ctx.lineWidth = 1.2;
    for (let i = 0; i < 4; i++) {
      const sa = S.rr(0, TAU), sd = r * S.rr(1.05, 1.5);
      const sx = x + Math.cos(sa) * sd, sy = y + Math.sin(sa) * sd * 0.8;
      ctx.beginPath();
      for (let t = 0; t < 4 * TAU; t += 0.4) {
        const rr2 = 2 + t * 0.9;
        if (t === 0) ctx.moveTo(sx + rr2, sy);
        else ctx.lineTo(sx + Math.cos(t) * rr2, sy + Math.sin(t) * rr2 * 0.8);
      }
      ctx.stroke();
    }
    for (let i = 0; i < 2; i++) coralClump(S, x + S.rr(-r, r), y + S.rr(-r, r) * 0.8);
  }
  // Floor 3: a great clock face fallen flat, cracked, half under a pool.
  function lmClockFace(S) {
    const { ctx, th } = S;
    const r = S.rr(100, 140);
    const [x, y] = landmarkSpot(S, r);
    const face = mixHex(th.wall, '#b8a888', 0.25);
    softBlob(ctx, x + 8, y + 12, r * 1.2, '#000000', 0.5, 1, 0.8);
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(1, 0.82);
    ctx.fillStyle = shade(face, -0.35);
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, TAU);
    ctx.fill();
    ctx.fillStyle = shade(face, -0.15);
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.88, 0, TAU);
    ctx.fill();
    ctx.fillStyle = shade(face, -0.5);
    for (let k = 0; k < 12; k++) {
      ctx.save();
      ctx.rotate((k / 12) * TAU);
      ctx.fillRect(-2, -r * 0.84, 4, k % 3 ? 10 : 18);
      ctx.restore();
    }
    ctx.strokeStyle = shade(face, -0.45);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.62, 0, TAU);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(0,0,0,0.6)';
    ctx.lineWidth = 1.5;
    const CS = { ctx, R: S.R };
    for (let i = 0; i < 3; i++) crack(CS, S.rr(-r * 0.3, r * 0.3), S.rr(-r * 0.3, r * 0.3), r * 0.8, S.rr(0, TAU), 2);
    ctx.fillStyle = shade(face, -0.55);
    ctx.save();
    ctx.rotate(S.rr(0, TAU));
    ctx.fillRect(-3, -r * 0.5, 6, r * 0.5);
    ctx.restore();
    ctx.beginPath();
    ctx.arc(0, 0, 8, 0, TAU);
    ctx.fill();
    ctx.restore();
    const pa = S.rr(0, TAU);
    ctx.fillStyle = 'rgba(4,2,14,0.5)';
    blobPath(ctx, x + Math.cos(pa) * r * 0.55, y + Math.sin(pa) * r * 0.45, r * 0.65, S.R, 10, 0.25, 1.2, 0.8);
    ctx.fill();
    ctx.strokeStyle = ha(th.accent, 0.12);
    ctx.lineWidth = 1;
    ctx.stroke();
    sinkEdge(S, x, y, r + 3, (r + 3) * 0.82);
  }
  // ---------------- The Cold Shift (3) ----------------
  // A repair hall deep in the ship whose roof gave out, so it snows indoors. Slate steel deck,
  // worn hazard paint, black oil, rust, snow heaped along the walls. Everything stays dark and
  // dull near the floor, so pale bullets and white muzzle flashes always read on top of it.
  const CS = {
    snow: '#aeb3b2', snowLit: '#d6d4cb', snowDk: '#6e7676', bone: '#d9d5c9', frost: '#c6d6db', rust: '#7c4422',
    oil: '#040506', paint: '#a8842c', paintDk: '#141617', lamp: '#eef5fa', ice: '#1a2427',
  };
  // Worn yellow and black diagonal hazard paint inside the rectangle x, y, w, h (current transform).
  function hazardBand(ctx, R, x, y, w, h, a, step) {
    step = step || 10;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    ctx.fillStyle = ha(CS.paint, a);
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = ha(CS.paintDk, a * 1.1);
    ctx.beginPath();
    for (let u = x - h; u < x + w + h; u += step * 2) {
      ctx.moveTo(u, y + h);
      ctx.lineTo(u + h, y);
      ctx.lineTo(u + h + step, y);
      ctx.lineTo(u + step, y + h);
      ctx.closePath();
    }
    ctx.fill();
    // chips where the paint wore through to bare metal
    ctx.fillStyle = 'rgba(30,34,36,0.85)';
    for (let i = 0, n = Math.max(1, Math.round((w * h) / 90)); i < n; i++) {
      const cx = x + R() * w, cy = y + R() * h;
      ctx.fillRect(cx, cy, 1 + R() * 4, 0.8 + R() * 2);
    }
    ctx.restore();
  }
  function hexNut(ctx, x, y, r, rot, col) {
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    poly(ctx, 6, r, rot, x + 1, y + 1.2);
    ctx.fill();
    ctx.fillStyle = col;
    poly(ctx, 6, r, rot, x, y);
    ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,0.7)';
    ctx.beginPath();
    ctx.arc(x, y, r * 0.42, 0, TAU);
    ctx.fill();
    ctx.fillStyle = ha('#ffffff', 0.12);
    ctx.fillRect(x - r * 0.5, y - r * 0.8, r, 0.8);
  }
  function coldTile(S) {
    const { ctx, th, w, h, R } = S;
    // 160 px deck plates; the grid divides the tile, so every variant meets its neighbours cleanly
    const P = 160;
    const plate = (x, y, pw, ph) => {
      const k = R();
      ctx.fillStyle = mix(th.tile, th.deco, 0.1 + k * 0.22);
      ctx.fillRect(x, y, pw, ph);
      // diamond tread on some plates
      if (R() < 0.3) {
        ctx.fillStyle = 'rgba(0,0,0,0.22)';
        for (let v = y + 6; v < y + ph - 4; v += 8) {
          for (let u = x + 6 + ((v / 8) % 2) * 6; u < x + pw - 6; u += 12) {
            ctx.save();
            ctx.translate(u, v);
            ctx.rotate(((u + v) / 4) % 2 < 1 ? 0.7 : -0.7);
            ctx.fillRect(-3, -0.7, 6, 1.4);
            ctx.restore();
          }
        }
      }
      // seams: dark on the far edges, a faint lit edge on the near ones
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      ctx.fillRect(x, y, pw, 1.6);
      ctx.fillRect(x, y, 1.6, ph);
      ctx.fillStyle = ha('#ffffff', 0.035);
      ctx.fillRect(x + 1.6, y + 1.6, pw - 2, 1);
      ctx.fillRect(x + 1.6, y + 1.6, 1, ph - 2);
      // corner bolts, some with a rust bleed
      for (const [bx, by] of [[x + 8, y + 8], [x + pw - 8, y + 8], [x + 8, y + ph - 8], [x + pw - 8, y + ph - 8]]) {
        if (R() < 0.25) continue;
        if (R() < 0.3) softBlob(ctx, bx, by + 5, S.rr(4, 9), CS.rust, 0.22, 0.7, 1.4);
        ctx.fillStyle = 'rgba(0,0,0,0.5)';
        ctx.beginPath();
        ctx.arc(bx + 0.5, by + 0.7, 2.4, 0, TAU);
        ctx.fill();
        ctx.fillStyle = mix(th.tile, '#8a9396', 0.35);
        ctx.beginPath();
        ctx.arc(bx, by, 1.9, 0, TAU);
        ctx.fill();
      }
      // scuffs from feet and dragged parts
      ctx.strokeStyle = ha('#ffffff', 0.03);
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 0, n = (R() * 5) | 0; i < n; i++) {
        const sx = x + S.rr(10, pw - 10), sy = y + S.rr(10, ph - 10), a = S.rr(-0.4, 0.4), l = S.rr(10, 40);
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx + Math.cos(a) * l, sy + Math.sin(a) * l);
      }
      ctx.stroke();
      // oil stain
      if (R() < 0.2) {
        const ox = x + S.rr(30, pw - 30), oy = y + S.rr(30, ph - 30), r = S.rr(10, 24);
        blobPath(ctx, ox, oy, r, R, 9, 0.3, 1.3, 0.8);
        ctx.fillStyle = 'rgba(0,0,0,0.35)';
        ctx.fill();
        ctx.strokeStyle = ha('#9aa6aa', 0.05);
        ctx.stroke();
      }
      // a floor drain
      if (R() < 0.07 && pw >= 120) {
        const dx = x + pw / 2, dy = y + ph / 2;
        ctx.fillStyle = 'rgba(0,0,0,0.55)';
        ctx.fillRect(dx - 18, dy - 12, 36, 24);
        ctx.fillStyle = mix(th.tile, '#7d878a', 0.3);
        for (let k = 0; k < 5; k++) ctx.fillRect(dx - 16, dy - 10 + k * 5, 32, 1.5);
        ctx.strokeStyle = 'rgba(0,0,0,0.6)';
        ctx.strokeRect(dx - 18.5, dy - 12.5, 37, 25);
      }
    };
    for (let j = 0; j < h / P; j++) {
      for (let i = 0; i < w / P; i++) {
        const x = i * P, y = j * P, sp = R();
        if (sp < 0.3) {
          plate(x, y, P / 2, P);
          plate(x + P / 2, y, P / 2, P);
        } else if (sp < 0.5) {
          plate(x, y, P, P / 2);
          plate(x, y + P / 2, P, P / 2);
        } else plate(x, y, P, P);
      }
    }
    // a worn hazard strip along one plate edge, now and then
    for (let i = 0, n = (R() * 3) | 0; i < n; i++) {
      const gx = ((R() * (w / P)) | 0) * P, gy = ((R() * (h / P)) | 0) * P;
      if (R() < 0.5) hazardBand(ctx, R, gx + 12, gy + 4, P - 24, 9, 0.28);
      else hazardBand(ctx, R, gx + 4, gy + 12, 9, P - 24, 0.28);
    }
    // fine frost speckle in a few clusters (dim: never brighter than mid grey)
    for (let c = 0; c < 6; c++) {
      const cx = S.rr(30, w - 30), cy = S.rr(30, h - 30), cr = S.rr(30, 70);
      ctx.fillStyle = ha(CS.frost, 0.07);
      for (let i = 0; i < 40; i++) {
        const a = R() * TAU, d = Math.sqrt(R()) * cr;
        ctx.fillRect(cx + Math.cos(a) * d, cy + Math.sin(a) * d * 0.8, 1 + R(), 1);
      }
    }
  }

  // stamps
  function frostPaint(S, x, y) {
    const { ctx, R } = S;
    softBlob(ctx, x, y, 80, CS.frost, 0.05);
    ctx.strokeStyle = ha(CS.frost, 0.1);
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    for (let i = 0; i < 16; i++) {
      // feathery frost: short branching strokes
      let a = R() * TAU, px = x + Math.cos(a) * R() * 50, py = y + Math.sin(a) * R() * 40;
      for (let k = 0; k < 4; k++) {
        const l = 6 + R() * 10, na = a + (R() - 0.5) * 1.4;
        const qx = px + Math.cos(na) * l, qy = py + Math.sin(na) * l;
        ctx.moveTo(px, py);
        ctx.lineTo(qx, qy);
        ctx.moveTo(qx, qy);
        ctx.lineTo(qx + Math.cos(na + 0.9) * l * 0.4, qy + Math.sin(na + 0.9) * l * 0.4);
        px = qx;
        py = qy;
      }
    }
    ctx.stroke();
    ctx.fillStyle = ha(CS.frost, 0.08);
    for (let i = 0; i < 60; i++) {
      const a = R() * TAU, d = Math.sqrt(R()) * 70;
      ctx.fillRect(x + Math.cos(a) * d, y + Math.sin(a) * d * 0.75, 1, 1);
    }
  }
  function snowMound(ctx, R, x, y, rx, ry, col, a) {
    // a low heap seen from above: soft body, lit crest toward the back (north), a faint shade on its south side
    blobPath(ctx, x, y, rx, R, 12, 0.22, 1, ry / rx);
    ctx.fillStyle = ha(col, a);
    ctx.fill();
    ctx.save();
    ctx.clip();
    softBlob(ctx, x - rx * 0.1, y - ry * 0.5, rx * 0.75, CS.snowLit, a * 0.5, 1, ry / rx);
    softBlob(ctx, x + rx * 0.1, y + ry * 0.9, rx * 0.8, '#000000', 0.25, 1, ry / rx);
    ctx.restore();
  }
  function snowPaint(S, x, y) {
    const { ctx, R } = S;
    // a dusting first, then a few lumps of different sizes, then loose grains at the edges
    softBlob(ctx, x, y, 66, CS.snow, 0.14, 1, 0.5);
    for (let i = 0; i < 5; i++) snowMound(ctx, R, x + S.rr(-34, 34), y + S.rr(-10, 10), S.rr(8, 22), S.rr(4, 9), CS.snow, 0.3);
    ctx.fillStyle = ha(CS.snow, 0.22);
    for (let i = 0; i < 40; i++) {
      const a = R() * TAU, d = 20 + R() * 50;
      ctx.fillRect(x + Math.cos(a) * d, y + Math.sin(a) * d * 0.45, 1 + R(), 1);
    }
  }
  function packedPaint(S, x, y) {
    const { ctx, R } = S;
    // the patch: overlapping flat lobes, brightest along the windward (north-west) edges
    for (let i = 0; i < 7; i++) {
      const px = x + S.rr(-80, 80), py = y + S.rr(-40, 40), r = S.rr(40, 75);
      blobPath(ctx, px, py, r, R, 12, 0.25, 1, 0.55);
      ctx.fillStyle = ha(CS.snow, 0.1);
      ctx.fill();
    }
    softBlob(ctx, x - 30, y - 20, 90, CS.bone, 0.08, 1.3, 0.5);
    // wind streaks
    ctx.strokeStyle = ha(CS.bone, 0.08);
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i < 30; i++) {
      const px = x + S.rr(-120, 100), py = y + S.rr(-45, 45), l = S.rr(14, 46);
      ctx.moveTo(px, py);
      ctx.lineTo(px + l, py + l * 0.12);
    }
    ctx.stroke();
    // a belt track rolled through it: two bands of cleats
    if (R() < 0.7) {
      const ty = y + S.rr(-20, 20), a = S.rr(-0.25, 0.25);
      ctx.save();
      ctx.translate(x, ty);
      ctx.rotate(a);
      for (const off of [-11, 11]) {
        ctx.fillStyle = 'rgba(0,0,0,0.16)';
        ctx.fillRect(-150, off - 4, 300, 8);
        ctx.fillStyle = 'rgba(0,0,0,0.14)';
        for (let u = -150; u < 150; u += 6) ctx.fillRect(u, off - 4, 2.5, 8);
      }
      ctx.restore();
    }
  }
  function snowDrift(S, x, y, scale) {
    stamp(S, 'snow', 160, snowPaint, x, y, scale || 1, 0);
  }

  // Snow heaped along the foot of every wall (doors kept clear).
  function wallSnow(S) {
    const { ctx, w, h, T, D, R } = S;
    const run = (side, L) => {
      ctx.save();
      sideFrame(ctx, side, w, h, T);
      const hT = T / 2, door = !!S.doors[side];
      ctx.beginPath();
      let started = false;
      const pts = [];
      for (let u = -L / 2 + T - 4; u <= L / 2 - T + 4; u += 12) {
        const gap = door && Math.abs(u) < D / 2 + 26;
        // deep in the corners, shallower midway, never in a doorway
        const edge = Math.min(u + L / 2 - T, L / 2 - T - u);
        const d = gap ? 0 : 8 + 16 * (0.5 + 0.5 * Math.sin(u * 0.017 + R() * 0.5)) + R() * 6 + Math.max(0, 70 - edge) * 0.35;
        pts.push([u, hT + d]);
      }
      ctx.moveTo(-L / 2 + T - 4, hT - 2);
      for (const p of pts) ctx.lineTo(p[0], p[1]);
      ctx.lineTo(L / 2 - T + 4, hT - 2);
      ctx.closePath();
      started = true;
      if (started) {
        ctx.fillStyle = ha(CS.snowDk, 0.75);
        ctx.fill();
        // lit crest close to the wall, darker toward the room
        const g = ctx.createLinearGradient(0, hT, 0, hT + 34);
        g.addColorStop(0, ha(CS.bone, 0.55));
        g.addColorStop(0.55, ha(CS.snow, 0.25));
        g.addColorStop(1, ha(CS.snow, 0));
        ctx.fillStyle = g;
        ctx.fill();
        ctx.strokeStyle = 'rgba(0,0,0,0.25)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        for (let i = 0; i < pts.length; i++) {
          if (pts[i][1] <= hT + 0.5) continue;
          ctx.moveTo(pts[i][0], pts[i][1] + 0.5);
          if (pts[i + 1] && pts[i + 1][1] > hT + 0.5) ctx.lineTo(pts[i + 1][0], pts[i + 1][1] + 0.5);
        }
        ctx.stroke();
      }
      ctx.restore();
    };
    run('n', w);
    run('s', w);
    run('e', h);
    run('w', h);
  }
  // Big drifts piled in the room's inside corners.
  function cornerSnow(S) {
    const { ctx, w, h, T, R } = S;
    for (const [cx, cy, sx, sy] of [[T, T, 1, 1], [w - T, T, -1, 1], [T, h - T, 1, -1], [w - T, h - T, -1, -1]]) {
      for (let k = 0; k < 4; k++) {
        const r = S.rr(26, 48) * (1 - k * 0.15);
        snowMound(ctx, R, cx + sx * S.rr(10, 50 + k * 18), cy + sy * S.rr(6, 30 + k * 10), r, r * 0.6, CS.snow, 0.42);
      }
      softBlob(ctx, cx + sx * 24, cy + sy * 14, 40, CS.bone, 0.22, 1.3, 0.7);
    }
  }
  function cable(S, x0, y0, x1, y1) {
    const { ctx } = S;
    const mx = (x0 + x1) / 2 + S.rr(-80, 80), my = (y0 + y1) / 2 + S.rr(-80, 80);
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(0,0,0,0.4)';
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(x0 + 1.5, y0 + 2);
    ctx.quadraticCurveTo(mx + 1.5, my + 2, x1 + 1.5, y1 + 2);
    ctx.stroke();
    ctx.strokeStyle = '#0b0d0e';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.quadraticCurveTo(mx, my, x1, y1);
    ctx.stroke();
    ctx.strokeStyle = ha('#ffffff', 0.07);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x0 - 1, y0 - 1.5);
    ctx.quadraticCurveTo(mx - 1, my - 1.5, x1 - 1, y1 - 1.5);
    ctx.stroke();
    ctx.lineCap = 'butt';
  }
  function setCold(S) {
    const { ctx, w, h, T, R } = S;
    // wind-packed snow on the open floor: broad, flat and muted, so shots still read on top of it
    for (let i = 0, n = Math.round(S.area / 500000) + 1; i < n; i++) {
      const p = S.pt(140);
      stamp(S, 'packed', 360, packedPaint, p[0], p[1], S.rr(0.8, 1.25), S.rr(-0.3, 0.3));
    }
    // worn lane paint: long, chipped, half gone
    for (let i = 0, n = 1 + ((R() * 2) | 0); i < n; i++) {
      const horiz = R() < 0.6;
      const c = horiz ? S.rr(T + 120, h - T - 120) : S.rr(T + 120, w - T - 120);
      const L = horiz ? w : h;
      ctx.fillStyle = ha(CS.paint, 0.16);
      for (let u = T + 30; u < L - T - 30; u += S.rr(14, 40)) {
        const len = S.rr(10, 60);
        if (R() < 0.35) continue;
        if (horiz) ctx.fillRect(u, c, len, 5);
        else ctx.fillRect(c, u, 5, len);
      }
    }
    // a power cable or two, from a wall into the room
    for (let i = 0, n = (R() * 2.2) | 0; i < n; i++) {
      const side = (R() * 4) | 0;
      const x0 = side === 0 ? T + 4 : side === 1 ? w - T - 4 : S.rr(T + 60, w - T - 60);
      const y0 = side === 2 ? T + 6 : side === 3 ? h - T - 4 : S.rr(T + 60, h - T - 60);
      const p = S.pt(120);
      cable(S, x0, y0, p[0], p[1]);
      hexNut(ctx, p[0], p[1], 5, R(), '#2a2f31');
    }
  }
  function decoCold(S) {
    const { ctx, R, area } = S;
    for (let i = 0, n = Math.round(area / 140000) + 2; i < n; i++) {
      const p = S.pt(30);
      stamp(S, 'frost', 200, frostPaint, p[0], p[1], S.rr(0.6, 1.2), R() * TAU);
    }
    for (let i = 0, n = Math.round(area / 300000) + 1; i < n; i++) {
      const p = S.pt(60);
      snowDrift(S, p[0], p[1], S.rr(0.6, 1));
    }
    // black oil puddles with a dull sheen
    for (let i = 0, n = Math.round(area / 260000) + 1; i < n; i++) {
      const p = S.pt(50), r = S.rr(14, 34);
      blobPath(ctx, p[0], p[1], r, R, 11, 0.32, 1.4, 0.7);
      ctx.fillStyle = ha(CS.oil, 0.6);
      ctx.fill();
      ctx.strokeStyle = ha('#8c9aa0', 0.06);
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.strokeStyle = ha('#b9a0c8', 0.05);
      ctx.beginPath();
      ctx.ellipse(p[0] - r * 0.2, p[1] - r * 0.1, r * 0.5, r * 0.18, -0.1, 0, TAU);
      ctx.stroke();
    }
    // spilled hex nuts and bolts
    for (let i = 0, n = Math.round(area / 90000) + 2; i < n; i++) {
      const p = S.pt(20);
      const m = 1 + ((R() * 4) | 0);
      for (let k = 0; k < m; k++) {
        const nx = p[0] + S.rr(-16, 16), ny = p[1] + S.rr(-10, 10);
        if (R() < 0.7) hexNut(ctx, nx, ny, S.rr(2.6, 4), R(), mix('#3a4144', '#5c6467', R()));
        else {
          ctx.save();
          ctx.translate(nx, ny);
          ctx.rotate(R() * TAU);
          ctx.fillStyle = 'rgba(0,0,0,0.4)';
          ctx.fillRect(-4, -0.4, 10, 2.6);
          ctx.fillStyle = '#4a5255';
          ctx.fillRect(-5, -1.5, 9, 2.2);
          ctx.fillStyle = '#5a6366';
          ctx.fillRect(-6.5, -2.6, 3, 4.4);
          ctx.restore();
        }
      }
    }
    // somebody small walked through the snow dust here
    if (R() < 0.6) {
      const p = S.pt(160);
      let x = p[0], y = p[1], a = R() * TAU;
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      for (let k = 0; k < 18; k++) {
        a += S.rr(-0.25, 0.25);
        x += Math.cos(a) * 14;
        y += Math.sin(a) * 14;
        if (x < S.T + 20 || y < S.T + 20 || x > S.w - S.T - 20 || y > S.h - S.T - 20) break;
        const sd = k % 2 ? 1 : -1;
        ctx.save();
        ctx.translate(x - Math.sin(a) * 4 * sd, y + Math.cos(a) * 4 * sd);
        ctx.rotate(a);
        ctx.fillRect(-3, -1.8, 6, 3.6);
        ctx.fillRect(3.5, -1.8, 1.5, 1.2);
        ctx.fillRect(3.5, 0.6, 1.5, 1.2);
        ctx.restore();
      }
    }
  }

  // Landmarks of the Cold Shift: flat pieces of the hall, sunk in the deck.
  // A turntable for robots under repair, its rim painted in worn hazard stripes.
  function lmTurntable(S) {
    const { ctx, th, R } = S;
    const r = S.rr(100, 140);
    const [x, y] = landmarkSpot(S, r);
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(1, 0.84);
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.beginPath();
    ctx.arc(0, 0, r + 6, 0, TAU);
    ctx.fill();
    // striped rim
    const n = 28;
    for (let k = 0; k < n; k++) {
      const a0 = (k / n) * TAU, a1 = ((k + 1) / n) * TAU;
      ctx.beginPath();
      ctx.arc(0, 0, r, a0, a1);
      ctx.arc(0, 0, r - 9, a1, a0, true);
      ctx.closePath();
      ctx.fillStyle = k % 2 ? ha(CS.paint, 0.3 + R() * 0.15) : ha(CS.paintDk, 0.8);
      ctx.fill();
    }
    // deck of the disc: radial plates
    const metal = mix(th.tile, '#5a6366', 0.25);
    ctx.fillStyle = metal;
    ctx.beginPath();
    ctx.arc(0, 0, r - 11, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.5)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * TAU + 0.2;
      ctx.moveTo(Math.cos(a) * r * 0.22, Math.sin(a) * r * 0.22);
      ctx.lineTo(Math.cos(a) * (r - 11), Math.sin(a) * (r - 11));
    }
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.62, 0, TAU);
    ctx.stroke();
    // two guide rails across
    for (const s of [-1, 1]) {
      ctx.fillStyle = 'rgba(0,0,0,0.5)';
      ctx.fillRect(-(r - 14), s * r * 0.18 - 3, (r - 14) * 2, 6);
      ctx.fillStyle = ha('#c0c8cb', 0.12);
      ctx.fillRect(-(r - 14), s * r * 0.18 - 3, (r - 14) * 2, 1.2);
    }
    // hub
    ctx.fillStyle = shade(metal, -0.35);
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.2, 0, TAU);
    ctx.fill();
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * TAU;
      hexNut(ctx, Math.cos(a) * r * 0.13, Math.sin(a) * r * 0.13, 2.6, a, '#4a5255');
    }
    ctx.restore();
    // frost creeping over one side and a little snow
    stamp(S, 'frost', 200, frostPaint, x + S.rr(-r * 0.4, r * 0.4), y + S.rr(-r * 0.3, r * 0.3), r / 110, R() * TAU);
    snowDrift(S, x + r * S.rr(0.6, 0.9) * (R() < 0.5 ? -1 : 1), y - r * 0.55, 0.7);
  }
  // A painted repair bay with its lift pads. Someone drew a chalk outline of the last patient.
  function lmRepairBay(S) {
    const { ctx, th, R } = S;
    const bw = S.rr(250, 330), bh = S.rr(160, 210);
    const [x, y] = landmarkSpot(S, Math.max(bw, bh) * 0.55);
    const x0 = x - bw / 2, y0 = y - bh / 2;
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    ctx.fillRect(x0, y0, bw, bh);
    // the bay line, worn through in places
    ctx.fillStyle = ha(CS.paint, 0.26);
    const edge = (ax, ay, len, horiz) => {
      for (let u = 0; u < len; u += 8) {
        if (R() < 0.18) continue;
        const l = Math.min(8, len - u);
        if (horiz) ctx.fillRect(ax + u, ay, l, 4);
        else ctx.fillRect(ax, ay + u, 4, l);
      }
    };
    edge(x0, y0, bw, true);
    edge(x0, y0 + bh - 4, bw, true);
    edge(x0, y0, bh, false);
    edge(x0 + bw - 4, y0, bh, false);
    // striped corners
    for (const [cx, cy, sx, sy] of [[x0, y0, 1, 1], [x0 + bw, y0, -1, 1], [x0, y0 + bh, 1, -1], [x0 + bw, y0 + bh, -1, -1]]) {
      hazardBand(ctx, R, sx > 0 ? cx : cx - 34, sy > 0 ? cy : cy - 8, 34, 8, 0.4, 6);
      hazardBand(ctx, R, sx > 0 ? cx : cx - 8, sy > 0 ? cy : cy - 34, 8, 34, 0.4, 6);
    }
    // lift pads
    for (const s of [-1, 1]) {
      const px = x + s * bw * 0.26, py = y + bh * 0.05, pr = Math.min(30, bh * 0.17);
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      ctx.beginPath();
      ctx.ellipse(px, py, pr + 4, (pr + 4) * 0.85, 0, 0, TAU);
      ctx.fill();
      ctx.fillStyle = mix(th.tile, '#5b6467', 0.3);
      ctx.beginPath();
      ctx.ellipse(px, py, pr, pr * 0.85, 0, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.45)';
      ctx.lineWidth = 1.2;
      for (let k = 1; k < 3; k++) {
        ctx.beginPath();
        ctx.ellipse(px, py, pr * k * 0.3, pr * k * 0.26, 0, 0, TAU);
        ctx.stroke();
      }
      ctx.fillStyle = ha(CS.rust, 0.3);
      ctx.beginPath();
      ctx.ellipse(px + pr * 0.3, py + pr * 0.3, pr * 0.3, pr * 0.15, 0.4, 0, TAU);
      ctx.fill();
    }
    // stencilled bay number, half worn away
    ctx.font = 'bold 44px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = ha(CS.paint, 0.18);
    ctx.fillText(String(2 + ((R() * 7) | 0)).padStart(2, '0'), x, y0 + bh - 32);
    ctx.fillStyle = mix(th.tile, th.bg, 0.4);
    for (let i = 0; i < 26; i++) ctx.fillRect(x - 30 + R() * 60, y0 + bh - 52 + R() * 40, 2 + R() * 6, 1 + R() * 2);
    // the chalk outline: a robot lying flat on its back, arms out
    ctx.strokeStyle = ha('#c9cfd1', 0.1);
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    const cx = x + S.rr(-10, 10), cy = y - bh * 0.12;
    ctx.beginPath();
    ctx.rect(cx - 9, cy - 42, 18, 15);
    ctx.rect(cx - 13, cy - 25, 26, 30);
    ctx.moveTo(cx - 13, cy - 20);
    ctx.lineTo(cx - 34, cy - 32);
    ctx.moveTo(cx + 13, cy - 20);
    ctx.lineTo(cx + 32, cy - 6);
    ctx.moveTo(cx - 7, cy + 5);
    ctx.lineTo(cx - 12, cy + 30);
    ctx.moveTo(cx + 7, cy + 5);
    ctx.lineTo(cx + 14, cy + 29);
    ctx.stroke();
    ctx.restore();
  }
  // A coolant pit, frozen over: dark ice, cracks, trapped bubbles, and a wrench stuck fast in it.
  function lmIcePit(S) {
    const { ctx, R } = S;
    const rx = S.rr(110, 150), ry = rx * S.rr(0.55, 0.7);
    const [x, y] = landmarkSpot(S, rx);
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    blobPath(ctx, x, y, rx + 8, R, 14, 0.06, 1, (ry + 8) / (rx + 8));
    ctx.fill();
    blobPath(ctx, x, y, rx, R, 14, 0.06, 1, ry / rx);
    const g = ctx.createLinearGradient(0, y - ry, 0, y + ry);
    g.addColorStop(0, '#0a0f11');
    g.addColorStop(0.5, CS.ice);
    g.addColorStop(1, '#141c1f');
    ctx.fillStyle = g;
    ctx.fill();
    ctx.save();
    ctx.clip();
    // depth: the far lip throws a shadow onto the ice
    ctx.fillStyle = 'rgba(0,0,0,0.4)';
    ctx.fillRect(x - rx, y - ry, rx * 2, ry * 0.3);
    // cracks
    ctx.strokeStyle = ha(CS.frost, 0.12);
    ctx.lineWidth = 0.9;
    const cs = { ctx, R };
    for (let i = 0; i < 4; i++) crack(cs, x + S.rr(-rx * 0.5, rx * 0.5), y + S.rr(-ry * 0.4, ry * 0.4), S.rr(30, 70), R() * TAU, 2);
    // trapped bubbles
    ctx.strokeStyle = ha(CS.frost, 0.1);
    ctx.lineWidth = 0.8;
    for (let i = 0; i < 18; i++) {
      ctx.beginPath();
      ctx.arc(x + S.rr(-rx * 0.8, rx * 0.8), y + S.rr(-ry * 0.6, ry * 0.7), S.rr(1, 3.5), 0, TAU);
      ctx.stroke();
    }
    // the wrench, frozen in at an angle
    ctx.translate(x + S.rr(-rx * 0.3, rx * 0.3), y + S.rr(-ry * 0.1, ry * 0.3));
    ctx.rotate(S.rr(-0.8, 0.8));
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fillRect(-20, 2, 44, 6);
    ctx.fillStyle = '#4a5154';
    ctx.fillRect(-22, -2, 36, 5);
    ctx.beginPath();
    ctx.arc(17, 0.5, 6, 0, TAU);
    ctx.fill();
    ctx.fillStyle = CS.ice;
    ctx.fillRect(15, -2, 9, 5);
    ctx.fillStyle = ha('#ffffff', 0.12);
    ctx.fillRect(-22, -2, 36, 1);
    ctx.restore();
    // frost rim
    ctx.strokeStyle = ha(CS.frost, 0.16);
    ctx.lineWidth = 3;
    blobPath(ctx, x, y, rx + 3, R, 14, 0.05, 1, (ry + 3) / (rx + 3));
    ctx.stroke();
    ctx.restore();
    // guard posts around it, each wearing a little snow hat
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * TAU + 0.3;
      const px = x + Math.cos(a) * (rx + 18), py = y + Math.sin(a) * (ry + 16);
      ctx.fillStyle = 'rgba(0,0,0,0.4)';
      ctx.fillRect(px - 3, py - 1, 8, 5);
      ctx.fillStyle = ha(CS.paint, 0.55);
      ctx.fillRect(px - 3, py - 14, 6, 14);
      ctx.fillStyle = CS.paintDk;
      ctx.fillRect(px - 3, py - 9, 6, 3);
      ctx.fillStyle = ha(CS.snow, 0.65);
      ctx.beginPath();
      ctx.ellipse(px, py - 14, 4, 2, 0, 0, TAU);
      ctx.fill();
    }
    stamp(S, 'frost', 200, frostPaint, x + rx * 0.8, y + ry * 0.4, 0.8, R() * TAU);
  }
  // Under a hole in the roof: a heap of snow with a fallen roof truss lying across it.
  function lmRoofFall(S) {
    const { ctx, R } = S;
    const r = S.rr(90, 120);
    const [x, y] = landmarkSpot(S, r);
    softBlob(ctx, x, y + 8, r * 1.2, '#000000', 0.35, 1, 0.6);
    snowDrift(S, x - r * 0.3, y - r * 0.05, 1.35);
    snowDrift(S, x + r * 0.35, y + r * 0.1, 1.15);
    softBlob(ctx, x, y - r * 0.1, r * 0.8, CS.bone, 0.12, 1.2, 0.5);
    // the truss: two chords and a zigzag web, drawn flat
    const a = S.rr(-0.5, 0.5), L = r * 1.9, tw = 18;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(a);
    ctx.fillStyle = 'rgba(0,0,0,0.4)';
    ctx.fillRect(-L / 2 + 4, -tw / 2 + 6, L, tw);
    const steel = '#3d4447';
    ctx.fillStyle = steel;
    ctx.fillRect(-L / 2, -tw / 2, L, 3.5);
    ctx.fillRect(-L / 2, tw / 2 - 3.5, L, 3.5);
    ctx.strokeStyle = steel;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    for (let u = -L / 2, k = 0; u < L / 2 - 14; u += 14, k++) {
      ctx.moveTo(u, k % 2 ? -tw / 2 + 2 : tw / 2 - 2);
      ctx.lineTo(u + 14, k % 2 ? tw / 2 - 2 : -tw / 2 + 2);
    }
    ctx.stroke();
    ctx.fillStyle = ha('#ffffff', 0.08);
    ctx.fillRect(-L / 2, -tw / 2, L, 1);
    ctx.fillStyle = ha(CS.rust, 0.35);
    for (let i = 0; i < 6; i++) ctx.fillRect(S.rr(-L / 2, L / 2), -tw / 2, S.rr(3, 10), 3.5);
    // snow resting on the upper chord
    ctx.fillStyle = ha(CS.snow, 0.5);
    for (let u = -L / 2 + 6; u < L / 2 - 6; u += S.rr(8, 20)) {
      ctx.beginPath();
      ctx.ellipse(u, -tw / 2, S.rr(3, 8), 1.6, 0, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
    // bits of roof panel scattered around
    for (let i = 0; i < 4; i++) {
      const px = x + S.rr(-r, r), py = y + S.rr(-r * 0.6, r * 0.6);
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(R() * TAU);
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.fillRect(-9, -4, 20, 10);
      ctx.fillStyle = '#2e3436';
      ctx.fillRect(-10, -6, 20, 10);
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      for (let k = -8; k < 10; k += 4) ctx.fillRect(k, -6, 1, 10);
      ctx.restore();
    }
  }

  // Where the work lamps of a Cold Shift room hang. Shared with light.js (which lights them) and
  // the swinging lamp of the room's life, so the fixtures and their light always agree.
  function coldLamps(o) {
    const w = o.w || G.W || 960, h = o.h || G.H || 640, T = G.T || 40, D = G.DOOR || 112, d = o.doors || {};
    const R = mulberry32(((o.seed | 0) * 7 + 0x1a3) | 0);
    const out = [];
    const along = (L, n, door) => {
      const us = [];
      for (let g = 0; g < 40 && us.length < n; g++) {
        const u = -L / 2 + 90 + R() * (L - 180);
        if (door && Math.abs(u) < D / 2 + 50) continue;
        if (us.some((q) => Math.abs(q - u) < 220)) continue;
        us.push(u);
      }
      return us;
    };
    for (const u of along(w, w > 1500 ? 3 : 2, d.n)) out.push({ side: 'n', x: w / 2 + u, y: T - 6, a: Math.PI / 2 });
    for (const u of along(h, h > 1100 ? 2 : 1, d.w)) out.push({ side: 'w', x: T - 8, y: h / 2 - u, a: 0 });
    for (const u of along(h, h > 1100 ? 2 : 1, d.e)) out.push({ side: 'e', x: w - T + 8, y: h / 2 + u, a: Math.PI });
    if (R() < 0.5) for (const u of along(w, 1, d.s)) out.push({ side: 's', x: w / 2 - u, y: h - T + 6, a: -Math.PI / 2 });
    // the first north lamp hangs on a chain and swings a little; one lamp somewhere is on its way out
    const north = out.filter((l) => l.side === 'n');
    if (north.length >= 2) north[0].swing = true;
    const steady = out.filter((l) => !l.swing);
    if (steady.length > 2 && R() < 0.6) steady[(R() * steady.length) | 0].faulty = true;
    return out;
  }
  // A wall work lamp: a dark shade and a pale lens, seen from above.
  function workLamp(ctx, len) {
    // local frame: the lamp points along +x from the wall at the origin
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    ctx.fillRect(-2, -9, 6, 18);
    ctx.fillStyle = '#2b3134';
    ctx.fillRect(-1, -3, 6, 6);
    ctx.beginPath();
    ctx.moveTo(4, -6);
    ctx.lineTo(4 + len, -9);
    ctx.lineTo(4 + len, 9);
    ctx.lineTo(4, 6);
    ctx.closePath();
    ctx.fillStyle = '#3a4245';
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.7)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = ha('#ffffff', 0.12);
    ctx.fillRect(5, -6, len - 2, 1);
    ctx.fillStyle = CS.lamp;
    ctx.fillRect(3 + len, -7.5, 2.4, 15);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    softBlob(ctx, 8 + len, 0, 16, CS.lamp, 0.22, 1, 1.3);
    ctx.restore();
  }
  function drawWallLamps(S) {
    const { ctx } = S;
    for (const l of coldLamps(S)) {
      if (l.swing) continue;
      ctx.save();
      ctx.translate(l.x, l.y);
      ctx.rotate(l.a);
      workLamp(ctx, 9);
      ctx.restore();
    }
  }
  // Frost and icicles on the wall tops, a pipe run along them (side frame: +v faces the room).
  function wallFrost(S, L, inGap) {
    const { ctx, T, R } = S;
    const hT = T / 2;
    // a pipe along the wall top, on brackets, with snow along it
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fillRect(-L / 2 + T, -5, L - 2 * T, 9);
    ctx.fillStyle = '#353c3f';
    ctx.fillRect(-L / 2 + T, -6, L - 2 * T, 7);
    ctx.fillStyle = ha('#ffffff', 0.08);
    ctx.fillRect(-L / 2 + T, -5, L - 2 * T, 1);
    for (let u = -L / 2 + T + S.rr(20, 60); u < L / 2 - T; u += S.rr(70, 120)) {
      ctx.fillStyle = '#272c2e';
      ctx.fillRect(u - 2.5, -8, 5, 11);
      ctx.fillStyle = ha(CS.rust, 0.4);
      ctx.fillRect(u - 2.5, 1, 5, S.rr(2, 6));
    }
    ctx.fillStyle = ha(CS.snow, 0.45);
    for (let u = -L / 2 + T; u < L / 2 - T; u += S.rr(10, 30)) {
      ctx.beginPath();
      ctx.ellipse(u, -6, S.rr(4, 12), 1.8, 0, 0, TAU);
      ctx.fill();
    }
    // frost streaks on the wall top
    for (let i = 0, n = Math.round(L / 22); i < n; i++) {
      const u = S.rr(-L / 2 + T, L / 2 - T);
      if (inGap(u, 10)) continue;
      ctx.fillStyle = ha(CS.frost, S.rr(0.04, 0.09));
      ctx.fillRect(u, -hT + 2, S.rr(1, 2), S.rr(6, hT - 8));
    }
    // rime along the inner lip and short icicles over the edge
    ctx.fillStyle = ha(CS.frost, 0.22);
    ctx.fillRect(-L / 2 + T, hT - 3, L - 2 * T, 1.5);
    ctx.beginPath();
    for (let u = -L / 2 + T + 4; u < L / 2 - T - 4; u += S.rr(5, 16)) {
      if (inGap(u, 6)) continue;
      const len = R() < 0.25 ? S.rr(6, 11) : S.rr(2, 5), wd = S.rr(1.2, 2.4);
      ctx.moveTo(u - wd, hT - 2);
      ctx.lineTo(u, hT - 2 + len);
      ctx.lineTo(u + wd, hT - 2);
      ctx.closePath();
    }
    ctx.fillStyle = ha(CS.frost, 0.45);
    ctx.fill();
  }
  // The north wall face of the Cold Shift: corrugated panels, a pipe run, a striped kick plate,
  // frost on the cap and icicles hanging from it.
  function northCold(S, top, fh) {
    const { ctx, w, T, R } = S;
    ctx.fillStyle = 'rgba(0,0,0,0.16)';
    for (let x = 0; x < w; x += 6) ctx.fillRect(x, top + 4, 2, fh - 9);
    ctx.fillStyle = ha('#ffffff', 0.025);
    for (let x = 3; x < w; x += 6) ctx.fillRect(x, top + 4, 1, fh - 9);
    // pipe run with brackets
    const py = top + 12;
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    ctx.fillRect(0, py + 2, w, 7);
    ctx.fillStyle = '#3a4245';
    ctx.fillRect(0, py, w, 6);
    ctx.fillStyle = ha('#ffffff', 0.1);
    ctx.fillRect(0, py + 1, w, 1);
    for (let x = S.rr(10, 50); x < w; x += S.rr(60, 110)) {
      ctx.fillStyle = '#23282a';
      ctx.fillRect(x, py - 1, 4, 8);
      if (R() < 0.4) {
        ctx.fillStyle = ha(CS.rust, 0.35);
        ctx.fillRect(x, py + 7, 3, S.rr(4, 10));
      }
    }
    // striped kick plate
    hazardBand(ctx, R, 0, T - 9, w, 5, 0.32, 7);
    // frost on the cap and icicles off it
    ctx.fillStyle = ha(CS.snow, 0.5);
    for (let x = 0; x < w; x += S.rr(8, 24)) {
      ctx.beginPath();
      ctx.ellipse(x, top + 1, S.rr(5, 14), 2, 0, 0, TAU);
      ctx.fill();
    }
    ctx.beginPath();
    for (let x = S.rr(2, 10); x < w; x += S.rr(4, 14)) {
      const len = R() < 0.2 ? S.rr(8, 16) : S.rr(2, 6), wd = S.rr(1, 2.2);
      ctx.moveTo(x - wd, top + 2);
      ctx.lineTo(x, top + 2 + len);
      ctx.lineTo(x + wd, top + 2);
      ctx.closePath();
    }
    ctx.fillStyle = ha(CS.frost, 0.5);
    ctx.fill();
  }

  // ---- blocks: machine housings of the Cold Shift ----
  const STENCIL = ['DO NOT LICK', 'COLD', 'C-12', 'BAY 4', 'KEEP SHUT', 'N-07'];
  function coldMachineFront(B, i, by) {
    const { ctx, x, w, base, lvl, low } = B;
    // a framed panel per level, its seams and rivets
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    rrect(ctx, x + 4, by + 3, w - 8, UNIT - 6, 1.5);
    ctx.fill();
    ctx.fillStyle = ha('#ffffff', 0.05);
    ctx.fillRect(x + 5, by + 3, w - 10, 1);
    ctx.fillStyle = 'rgba(0,0,0,0.4)';
    for (let u = x + 40 + ((B.R() * 20) | 0); u < x + w - 20; u += 44 + ((B.R() * 24) | 0)) ctx.fillRect(u, by + 3, 1.5, UNIT - 6);
    rivets(ctx, x + 6, x + w - 5, by + 1.5, 12, shade(base, 0.35));
    if (low) {
      // a one-high housing: a striped step edge right under the lip, so it reads as climbable
      hazardBand(ctx, B.R, x + 3, by + 3, w - 6, 6, 0.6, 6);
    } else {
      // tall housings: a striped corner post down every level, nobody steps on these
      const cx = B.R() < 0.5 ? x + 2 : x + w - 9;
      if (i === 0) B.post = cx;
      hazardBand(ctx, B.R, B.post != null ? B.post : cx, by, 7, UNIT, 0.45, 5);
      if (i === 0 && w > 50) {
        // louvres and a dim status light
        const gx = x + (B.post < x + w / 2 ? 16 : 8), gw = Math.min(30, w * 0.3);
        for (let k = 0; k < 4; k++) {
          ctx.fillStyle = 'rgba(0,0,0,0.55)';
          ctx.fillRect(gx, by + 6 + k * 3, gw, 1.5);
          ctx.fillStyle = ha('#ffffff', 0.05);
          ctx.fillRect(gx, by + 7.5 + k * 3, gw, 0.6);
        }
        const lx = gx + gw + 8;
        if (lx < x + w - 14) {
          ctx.fillStyle = 'rgba(0,0,0,0.7)';
          ctx.fillRect(lx - 2.5, by + 7, 5, 5);
          ctx.fillStyle = B.R() < 0.3 ? '#c8862e' : '#7f8d92';
          ctx.fillRect(lx - 1.5, by + 8, 3, 3);
        }
      }
      if (i === 1 && w > 70 && B.R() < 0.55) {
        const word = STENCIL[(B.R() * STENCIL.length) | 0];
        ctx.font = 'bold 7px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = ha('#c9cfd1', 0.3);
        const tx = B.post < x + w / 2 ? x + w / 2 + 4 : x + w / 2 - 4;
        ctx.fillText(word, tx, by + UNIT / 2 + 0.5);
      }
    }
    // rust running down from the rivets
    for (let k = 0, n = 1 + ((B.R() * 2) | 0); k < n; k++) {
      const rx = x + B.rr(6, w - 6), l = B.rr(5, UNIT - 4);
      const g = ctx.createLinearGradient(0, by + 2, 0, by + 2 + l);
      g.addColorStop(0, ha(CS.rust, 0.45));
      g.addColorStop(1, ha(CS.rust, 0));
      ctx.fillStyle = g;
      ctx.fillRect(rx, by + 2, B.rr(1, 2.2), l);
    }
    if (i === lvl - 1) {
      // black oil weeping out at the foot
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.fillRect(x + B.rr(4, w * 0.5), by + UNIT - 5, B.rr(8, 24), 5);
    }
  }
  function coldMachineTop(B) {
    const { ctx, x, w, h, ty, base, low } = B;
    // an access hatch and a fan grille, partly under the snow that lands next
    if (w > 34 && h > 26) {
      const hw = Math.min(40, w * 0.4), hh = Math.min(26, h * 0.5);
      const hx = x + w * 0.62 - hw / 2, hy = ty + h * 0.5 - hh / 2;
      ctx.strokeStyle = 'rgba(0,0,0,0.5)';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(hx, hy, hw, hh);
      ctx.fillStyle = shade(base, 0.25);
      ctx.fillRect(hx + 2, hy + 2, 2, 2);
      ctx.fillRect(hx + hw - 4, hy + 2, 2, 2);
      ctx.fillRect(hx + 2, hy + hh - 4, 2, 2);
      ctx.fillRect(hx + hw - 4, hy + hh - 4, 2, 2);
    }
    const r = Math.min(12, w * 0.2, h * 0.28);
    if (r > 5 && !low) {
      const fx = x + w * 0.24, fy = ty + h * 0.55;
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.beginPath();
      ctx.arc(fx, fy, r, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = shade(base, 0.1);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      for (let k = -r + 3; k < r; k += 3) {
        const half = Math.sqrt(r * r - k * k) - 1;
        ctx.moveTo(fx - half, fy + k);
        ctx.lineTo(fx + half, fy + k);
      }
      ctx.stroke();
    }
  }
  // Snow on any block top in the Cold Shift; on tall tops it stays dim so they still read as tall.
  function snowCap(B) {
    const { ctx, x, w, h, ty, low, R } = B;
    // a soft drift along the back of the top, its front edge a gentle wave (never a jagged line)
    const depth = h * B.rr(0.42, 0.62);
    const col = low ? mixHex(CS.snow, CS.snowDk, 0.45) : CS.snowDk;
    const n = Math.max(2, Math.round(w / 26));
    const ys = [];
    for (let k = 0; k <= n; k++) ys.push(ty + depth * (0.82 + R() * 0.3) - (k === 0 || k === n ? depth * 0.25 : 0));
    ctx.beginPath();
    ctx.moveTo(x - 1, ty - 1);
    ctx.lineTo(x + w + 1, ty - 1);
    ctx.lineTo(x + w + 1, ys[n]);
    for (let k = n; k > 0; k--) {
      const xa = x + (w * k) / n, xb = x + (w * (k - 1)) / n;
      ctx.quadraticCurveTo((xa + xb) / 2, Math.max(ys[k], ys[k - 1]) + depth * 0.12, xb, ys[k - 1]);
    }
    ctx.lineTo(x - 1, ty - 1);
    ctx.closePath();
    ctx.fillStyle = ha(col, low ? 0.5 : 0.55);
    ctx.fill();
    ctx.save();
    ctx.clip();
    softBlob(ctx, x + w * B.rr(0.3, 0.7), ty + 1, Math.max(w, 30) * 0.4, CS.snowLit, low ? 0.18 : 0.1, 1.2, 0.45);
    ctx.restore();
    // the drift's lower edge casts a thin shade onto the bare top
    ctx.strokeStyle = 'rgba(0,0,0,0.22)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(x + w, ys[n] + 0.8);
    for (let k = n; k > 0; k--) {
      const xa = x + (w * k) / n, xb = x + (w * (k - 1)) / n;
      ctx.quadraticCurveTo((xa + xb) / 2, Math.max(ys[k], ys[k - 1]) + depth * 0.12 + 0.8, xb, ys[k - 1] + 0.8);
    }
    ctx.stroke();
    if (R() < 0.5) {
      // little prints across the snow
      ctx.fillStyle = 'rgba(0,0,0,0.2)';
      for (let k = 0, px = x + B.rr(4, w * 0.3); k < 4 && px < x + w - 4; k++, px += 8) ctx.fillRect(px, ty + 2 + (k % 2) * 3, 3, 2);
    }
  }
  // Spare-parts racking in the Cold Shift: bins of gears, nuts and pipe ends instead of books.
  function smallGear(ctx, x, y, r, col) {
    ctx.fillStyle = col;
    ctx.beginPath();
    const n = Math.max(6, Math.round(r * 2));
    for (let k = 0; k < n * 2; k++) {
      const a = (k / (n * 2)) * TAU, rr = k % 2 ? r * 0.78 : r;
      ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    }
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,0.65)';
    ctx.beginPath();
    ctx.arc(x, y, r * 0.3, 0, TAU);
    ctx.fill();
  }
  function partsShelfFront(B, i, by) {
    const { ctx, x, w, base } = B;
    ctx.fillStyle = 'rgba(0,0,0,0.65)';
    ctx.fillRect(x + 3, by + 3, w - 6, UNIT - 5);
    const metal = ['#59615f', '#4c5456', '#6a6558', '#5d4a3c'];
    for (let u = x + 5; u < x + w - 8; ) {
      const pick = B.R(), col = metal[(B.R() * metal.length) | 0];
      if (pick < 0.3) {
        // a stack of gears on edge
        const r = B.rr(4, 7);
        smallGear(ctx, u + r, by + UNIT - 3 - r, r, col);
        u += r * 2 + 1.5;
      } else if (pick < 0.55) {
        // pipe ends, seen end-on
        for (let k = 0; k < 2; k++) {
          const py = by + UNIT - 6 - k * 7;
          ctx.fillStyle = col;
          ctx.beginPath();
          ctx.arc(u + 3.5, py, 3.4, 0, TAU);
          ctx.fill();
          ctx.fillStyle = 'rgba(0,0,0,0.7)';
          ctx.beginPath();
          ctx.arc(u + 3.5, py, 1.8, 0, TAU);
          ctx.fill();
        }
        u += 8;
      } else if (pick < 0.8) {
        // a parts bin with a worn label
        const bw = B.rr(12, 18);
        ctx.fillStyle = mixHex('#7a4a2a', base, 0.4);
        ctx.fillRect(u, by + UNIT - 11, bw, 9);
        ctx.fillStyle = ha('#d8d2c0', 0.35);
        ctx.fillRect(u + 3, by + UNIT - 8.5, bw - 6, 2.5);
        ctx.fillStyle = '#3c4244';
        for (let k = 0; k < 3; k++) ctx.fillRect(u + 2 + k * 4, by + UNIT - 13, 2.5, 2);
        u += bw + 2;
      } else u += 5;
    }
    ctx.fillStyle = shade(base, 0.08);
    ctx.fillRect(x, by + UNIT - 2.5, w, 2.5);
    ctx.fillStyle = shade(base, -0.1);
    ctx.fillRect(x, by, 3, UNIT);
    ctx.fillRect(x + w - 3, by, 3, UNIT);
    // a tag on a wire: the rack's part number
    if (i === 0 && w > 50) {
      ctx.fillStyle = ha(CS.paint, 0.6);
      ctx.fillRect(x + w - 16, by + 2, 9, 5);
    }
  }
  function partsShelfTop(B) {
    const { ctx, x, w, h, ty, low } = B;
    ctx.strokeStyle = 'rgba(0,0,0,0.3)';
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 3.5, ty + 3.5, w - 7, h - 7);
    // loose parts lying on top
    for (let k = 0, n = low ? 3 : 2; k < n; k++) {
      const px = x + B.rr(8, w - 8), py = ty + B.rr(6, h - 6);
      if (B.R() < 0.5) smallGear(ctx, px, py, B.rr(3.5, 6), '#5d6567');
      else hexNut(ctx, px, py, B.rr(2.5, 3.5), B.R(), '#565e60');
    }
  }
  function coldFront(B) {
    const { ctx, x, w, fy, H, low } = B;
    // rime creeping up from the floor
    const g = ctx.createLinearGradient(0, fy + H - 9, 0, fy + H);
    g.addColorStop(0, ha(CS.frost, 0));
    g.addColorStop(1, ha(CS.frost, 0.1));
    ctx.fillStyle = g;
    ctx.fillRect(x, fy + H - 9, w, 9);
    // icicles off the front lip; one-high housings keep a clean lip with only a couple of tiny ones
    const n = low ? (B.R() < 0.5 ? 1 : 0) : Math.max(1, Math.round(w / 16));
    ctx.beginPath();
    for (let k = 0; k < n; k++) {
      const ix = x + B.rr(5, w - 5), len = low ? B.rr(2, 4) : B.rr(3, 10), wd = B.rr(1, 2);
      ctx.moveTo(ix - wd, fy);
      ctx.lineTo(ix, fy + len);
      ctx.lineTo(ix + wd, fy);
      ctx.closePath();
    }
    ctx.fillStyle = ha(CS.frost, 0.5);
    ctx.fill();
    // a small bank of snow at the foot
    ctx.beginPath();
    ctx.moveTo(x, fy + H);
    for (let u = x; u <= x + w; u += 8) ctx.lineTo(u, fy + H - 1.5 - Math.abs(Math.sin(u * 0.07 + w)) * 4);
    ctx.lineTo(x + w, fy + H);
    ctx.closePath();
    ctx.fillStyle = ha(CS.snowDk, 0.7);
    ctx.fill();
  }
  function coldClutter(B) {
    const { ctx, x, w, h, ty, base } = B;
    const pick = B.R();
    if (pick < 0.45) {
      // an exhaust stub with icicles and a snow hat
      const px = x + w * B.rr(0.65, 0.82), py = ty + h * 0.4;
      ctx.fillStyle = 'rgba(0,0,0,0.4)';
      ctx.fillRect(px - 3, py - 1, 9, 3);
      ctx.fillStyle = shade(base, -0.25);
      ctx.fillRect(px - 3.5, py - 10, 7, 10);
      ctx.fillStyle = ha('#ffffff', 0.08);
      ctx.fillRect(px - 3.5, py - 10, 1.2, 10);
      ctx.fillStyle = ha(CS.snowDk, 0.85);
      ctx.beginPath();
      ctx.ellipse(px, py - 10.5, 4.5, 2, 0, 0, TAU);
      ctx.fill();
      ctx.fillStyle = ha(CS.frost, 0.5);
      ctx.beginPath();
      ctx.moveTo(px + 2, py - 9);
      ctx.lineTo(px + 2.8, py - 4);
      ctx.lineTo(px + 3.6, py - 9);
      ctx.fill();
    } else if (pick < 0.75) {
      // somebody's toolbox, left on top and snowed on
      const bx = x + w * B.rr(0.25, 0.6), by = ty + h * B.rr(0.35, 0.55);
      ctx.fillStyle = 'rgba(0,0,0,0.4)';
      ctx.fillRect(bx - 7, by + 1, 17, 4);
      ctx.fillStyle = '#6a2e1e';
      ctx.fillRect(bx - 8, by - 7, 16, 8);
      ctx.fillStyle = '#86402a';
      ctx.fillRect(bx - 8, by - 7, 16, 2.5);
      ctx.strokeStyle = '#1a1c1d';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(bx - 3.5, by - 10, 7, 3);
      ctx.fillStyle = ha(CS.snowDk, 0.85);
      ctx.beginPath();
      ctx.ellipse(bx + 2, by - 7, 5, 1.4, 0, 0, TAU);
      ctx.fill();
    } else {
      // a dead warning beacon
      const bx = x + w * B.rr(0.2, 0.8), by = ty + h * 0.35;
      ctx.fillStyle = '#23282a';
      ctx.fillRect(bx - 4, by - 2, 8, 4);
      ctx.fillStyle = '#5a3a1c';
      ctx.beginPath();
      ctx.ellipse(bx, by - 5, 3.5, 4.5, 0, Math.PI, TAU);
      ctx.fill();
      ctx.fillStyle = ha('#ffffff', 0.15);
      ctx.fillRect(bx - 1.5, by - 8, 1, 3);
      ctx.fillStyle = ha(CS.snowDk, 0.8);
      ctx.beginPath();
      ctx.ellipse(bx, by - 9, 3, 1.3, 0, 0, TAU);
      ctx.fill();
    }
  }

  const LANDMARKS = [[lmEngine, lmHullRun, lmGiantRoot], [lmGlassWave, lmDome], [lmClockwork, lmClockFace], [lmTurntable, lmRepairBay, lmIcePit, lmRoofFall]];

  // ---------------- Floor tiles: painted once per floor, reused by every room ----------------
  // Each floor has a few 640 px tile variants that fit next to each other in any order, so a room's
  // floor is a dozen image copies instead of a thousand shapes.
  const TILE = 640, TILE_VARIANTS = 5;
  const TILE_PAINT = [verdantTile, glassTile, undertowTile, coldTile];
  const tileSets = new Map();
  function tileFor(th, ti, v) {
    const key = ti + '|' + th.bg + th.tile + th.deco + th.accent + th.edge;
    let set = tileSets.get(key);
    if (!set) {
      set = [];
      tileSets.set(key, set);
      if (tileSets.size > 1) tileSets.delete(tileSets.keys().next().value); // only the current floor is kept
    }
    if (set[v]) return set[v];
    const c = document.createElement('canvas');
    c.width = c.height = TILE;
    const g = c.getContext('2d');
    const R = mulberry32(0x51ed + v * 977 + ti * 31);
    const TS = { ctx: g, th, ti, R, rr: (a, b) => a + R() * (b - a), E: mulberry32(0x7a11 + ti * 31), w: TILE, h: TILE };
    g.fillStyle = th.bg;
    g.fillRect(0, 0, TILE, TILE);
    TILE_PAINT[ti](TS);
    return (set[v] = c);
  }
  function floorFromTiles(S) {
    const seed = S.seed >>> 0;
    const ox = -(seed % TILE), oy = -((seed >>> 10) % TILE);
    for (let y = oy, j = 0; y < S.h; y += TILE, j++) {
      for (let x = ox, i = 0; x < S.w; x += TILE, i++) {
        const v = (Math.imul(i * 73856093 ^ j * 19349663 ^ seed, 0x9e3779b1) >>> 7) >>> 0;
        const tile = tileFor(S.th, S.ti, v % TILE_VARIANTS);
        // the flagstones (lit only on their top edges) can be mirrored left to right for more variety
        const fx = S.ti === 2 && v & 64, fy = false;
        if (fx || fy) {
          S.ctx.save();
          S.ctx.translate(x + (fx ? TILE : 0), y + (fy ? TILE : 0));
          S.ctx.scale(fx ? -1 : 1, fy ? -1 : 1);
          S.ctx.drawImage(tile, 0, 0);
          S.ctx.restore();
        } else S.ctx.drawImage(tile, x, y);
      }
    }
  }
  const FLOOR = [floorFromTiles, floorFromTiles, floorFromTiles, floorFromTiles];
  const SETPIECE = [setVerdant, setGlass, setUndertow, setCold];
  const DECO = [decoVerdant, decoGlass, decoUndertow, decoCold];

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
    // long soft cast shadow to the south-east, grows with height: stacked soft-edged layers
    // instead of a blur filter (much cheaper, same look)
    const blur = 10 + lvl * 6, ox = 4 + lvl * 4, oy = 3 + lvl * 3;
    ctx.fillStyle = 'rgba(0,0,0,0.17)';
    for (let k = 4; k >= 0; k--) {
      const g = (blur * (k - 1.5)) / 4;
      if (w + 2 * g > 2 && h + 2 * g > 2) rrect(ctx, x + ox - g, y + oy - g, w + 2 * g, h + 2 * g, Math.max(2, g + 4));
      else continue;
      ctx.fill();
    }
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
    } else if (ti === 3) {
      // a dark melt patch at the foot and snow blown into the front corners
      ctx.fillStyle = 'rgba(0,0,0,0.28)';
      blobPath(ctx, x + w * rr(0.3, 0.7), y + h + 5, Math.max(16, w * 0.3), R, 9, 0.3, 1.3, 0.35);
      ctx.fill();
      for (const cx of [x + rr(-4, 8), x + w - rr(-4, 8)]) if (R() < 0.7) softBlob(ctx, cx, y + h + rr(0, 4), rr(10, 18), CS.snowDk, 0.55, 1.5, 0.55);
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
    if (ti === 3) {
      wallSnow(S); // over the corner shade, so the heaps along the walls stay readable
      cornerSnow(S);
    }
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
      else if (ti === 3) wallFrost(S, L, inGap);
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
    // glowing inner edge line (skips door gaps): layered strokes instead of a blur
    ctx.save();
    const glowPasses = [[ha(th.edge, 0.07), 12], [ha(th.edge, 0.12), 6], [th.edge, 2.2], [ha('#ffffff', 0.45), 0.8]];
    for (const [stroke, lw] of glowPasses) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lw;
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
    if (ti === 3) drawWallLamps(S);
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
    if (ti === 3) {
      northCold(S, top, fh);
    } else if (ti === 0) {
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
    // wall sconces on alternate pilasters (the Cold Shift has its work lamps instead)
    for (let i = 0; i < (ti === 3 ? 0 : pil.length); i += 2) {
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
  // Blocks (cover). 3/4 view: the block covers x..x+w, its top face is y-H..y+h-H and its front
  // face hangs below that. Each kind has its own material; the floor tints it and adds its own
  // dressing (vines, sand, barnacles).
  // Low cover (level 1) always has a lighter top and a lit front lip: "you can vault this".
  // Tall cover (level 2+) has a dark top, a ledge per level and no lip: "solid".
  // ------------------------------------------------------------------
  const UNIT = 22;
  const KIND_DEFAULT = ['hull', 'rock', 'ruin', 'machine'];
  const MAT = {
    hull: '#5d6b72', rib: '#7a6048', machine: '#4f5d63', crate: '#6f5c3a', root: '#4c3a27', pod: '#3f4a2c',
    bone: '#b8ad94', planter: '#5a5048', bunk: '#596169', glass: '#d0a050', dune: '#b48c54', pillar: '#948a78',
    slab: '#7c7468', rock: '#6a6058', parapet: '#8a8394', ruin: '#6d6778', tower: '#77708a', bench: '#5c4634', shelf: '#5a4230',
  };
  const ROUND = { root: 9, pod: 16, dune: 14, bone: 10, tower: 99, pillar: 8, rock: 7, planter: 4 };
  const CYL = { tower: 1, pillar: 1, pod: 1, root: 1, bone: 1, dune: 1 };

  // A reused speckle texture so rough tops need one fill instead of hundreds of dots.
  const grimeCanvas = {};
  function grimePattern(ctx, dark, light) {
    const key = dark + light;
    let c = grimeCanvas[key];
    if (!c) {
      c = grimeCanvas[key] = document.createElement('canvas');
      c.width = c.height = 96;
      const g = c.getContext('2d');
      const R = mulberry32(key.length * 977 + key.charCodeAt(1) * 31 + key.charCodeAt(3));
      for (let i = 0; i < 300; i++) {
        g.globalAlpha = 0.15 + R() * 0.5;
        g.fillStyle = R() < 0.65 ? dark : light;
        g.fillRect(R() * 96, R() * 96, 0.8 + R() * 1.6, 0.8 + R() * 1.6);
      }
    }
    return ctx.createPattern(c, 'repeat');
  }

  // Block pictures are shared by blocks of the same kind, size and height on a floor, and kept for
  // the next visit, so most rooms after the first few copy finished pictures instead of painting.
  const BQ = 2, BM = 12;
  const blockPics = new Map();
  let blockPicPx = 0;
  const BLOCK_PIC_BUDGET = 6e6; // pixels (about 24 MB)
  function blockKey(o, th, ti) {
    const lvl = clamp((o.level | 0) || 1, 1, 3);
    const kind = MAT[o.kind] ? o.kind : KIND_DEFAULT[ti];
    return ti + th.wall + th.edge + '|' + kind + '|' + Math.round(o.w) + 'x' + Math.round(o.h) + 'x' + lvl;
  }
  function blockPic(o, th, ti) {
    const key = blockKey(o, th, ti);
    let c = blockPics.get(key);
    if (c) {
      blockPics.delete(key); // move to the newest end
      blockPics.set(key, c);
      return c;
    }
    const lvl = clamp((o.level | 0) || 1, 1, 3), H = UNIT * lvl;
    c = document.createElement('canvas');
    c.width = Math.ceil((o.w + BM * 2) * BQ);
    c.height = Math.ceil((o.h + H + BM * 2) * BQ);
    const g = c.getContext('2d');
    g.scale(BQ, BQ);
    g.translate(BM - o.x, BM + H - o.y);
    paintBlock(g, o, th, ti);
    blockPics.set(key, c);
    blockPicPx += c.width * c.height;
    while (blockPicPx > BLOCK_PIC_BUDGET && blockPics.size > 1) {
      const k = blockPics.keys().next().value;
      const old = blockPics.get(k);
      blockPicPx -= old.width * old.height;
      blockPics.delete(k);
    }
    return c;
  }
  function drawBlock(ctx, o, theme, themeIndex) {
    const th = theme || DEFAULT_THEME;
    const ti = themeIdx(themeIndex, th);
    let pic = null;
    try {
      pic = blockPic(o, th, ti);
    } catch (e) {
      pic = null;
    }
    if (!pic) return paintBlock(ctx, o, th, ti);
    const H = UNIT * clamp((o.level | 0) || 1, 1, 3);
    ctx.drawImage(pic, o.x - BM, o.y - H - BM, o.w + BM * 2, o.h + H + BM * 2);
  }

  function paintBlock(ctx, o, th, ti) {
    const lvl = clamp((o.level | 0) || 1, 1, 3);
    const kind = MAT[o.kind] ? o.kind : KIND_DEFAULT[ti];
    const H = UNIT * lvl;
    const x = o.x, y = o.y, w = o.w, h = o.h;
    // seeded by shape, not position, so equal blocks share one picture
    const R = mulberry32((Math.round(w) * 73 + Math.round(h) * 151 + lvl * 17 + ti * 131 + kind.length * 7919) | 0);
    const base = ti === 3 && kind === 'machine' ? mixHex('#545a5c', th.wall, 0.3) : mixHex(MAT[kind], th.wall, ti === 1 ? 0.38 : 0.48);
    const low = lvl === 1;
    const cyl = kind === 'tower' || (kind === 'pillar' && Math.abs(w - h) < 0.25 * Math.max(w, h));
    const rad = Math.min(ROUND[kind] || 3, w / 2, h / 2);
    const B = { cyl, ctx, th, ti, R, rr: (a, b) => a + R() * (b - a), lvl, low, x, y, w, h, H, ty: y - H, fy: y + h - H, kind, base, rad };
    ctx.save();
    ctx.lineCap = 'butt';
    ctx.lineJoin = 'miter';
    // ---- front (south) face ----
    const g = ctx.createLinearGradient(0, B.fy, 0, B.fy + H);
    g.addColorStop(0, low ? shade(base, 0.04) : shade(base, -0.22));
    g.addColorStop(1, low ? shade(base, -0.5) : shade(base, -0.68));
    ctx.fillStyle = g;
    if (cyl) cylFront(ctx, B);
    else rrect(ctx, x, B.fy - rad, w, H + rad, rad);
    ctx.fill();
    ctx.save();
    ctx.clip();
    const front = FRONT[kind];
    for (let i = 0; i < lvl; i++) {
      const by = B.fy + i * UNIT;
      if (front) front(B, i, by);
      if (i > 0 && cyl) {
        // ledges follow the round face
        ctx.strokeStyle = 'rgba(0,0,0,0.6)';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.ellipse(x + w / 2, by - h / 2 + 1.25, w / 2, h / 2, 0, 0, Math.PI);
        ctx.stroke();
        ctx.strokeStyle = ha(th.edge, 0.16);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.ellipse(x + w / 2, by - h / 2 - 0.5, w / 2, h / 2, 0, 0, Math.PI);
        ctx.stroke();
      } else if (i > 0) {
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        ctx.fillRect(x, by, w, 2.5);
        ctx.fillStyle = ha(th.edge, 0.16);
        ctx.fillRect(x, by - 1, w, 1);
      }
    }
    if (CYL[kind]) {
      const cg = ctx.createLinearGradient(x, 0, x + w, 0);
      cg.addColorStop(0, 'rgba(0,0,0,0.45)');
      cg.addColorStop(0.3, 'rgba(255,255,255,0.05)');
      cg.addColorStop(0.55, 'rgba(0,0,0,0)');
      cg.addColorStop(1, 'rgba(0,0,0,0.55)');
      ctx.fillStyle = cg;
      ctx.fillRect(x, B.fy - rad, w, H + rad);
    } else {
      ctx.fillStyle = 'rgba(255,255,255,0.06)';
      ctx.fillRect(x, B.fy, 2, H);
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.fillRect(x + w - 3, B.fy, 3, H);
    }
    floorFront(B);
    const ag = ctx.createLinearGradient(0, B.fy + H - 7, 0, B.fy + H);
    ag.addColorStop(0, 'rgba(0,0,0,0)');
    ag.addColorStop(1, 'rgba(0,0,0,0.6)');
    ctx.fillStyle = ag;
    ctx.fillRect(x, B.fy + H - 7, w, 7);
    ctx.restore();
    // ---- top face ----
    ctx.save();
    if (cyl) {
      ctx.beginPath();
      ctx.ellipse(x + w / 2, B.ty + h / 2, w / 2, h / 2, 0, 0, TAU);
    } else rrect(ctx, x, B.ty, w, h, rad);
    ctx.clip();
    const tg = ctx.createLinearGradient(0, B.ty, 0, B.ty + h);
    if (low) {
      // (the Cold Shift's pale edge colour and its snow already lift low tops, so they get less of it)
      const lt = ti === 3 ? [0.02, 0.06, 0, 0.03] : [0.1, 0.16, 0.05, 0.12];
      tg.addColorStop(0, mixHex(mixHex(base, '#ffffff', lt[0]), th.edge, lt[2]));
      tg.addColorStop(1, mixHex(mixHex(base, '#ffffff', lt[1]), th.edge, lt[3]));
    } else {
      tg.addColorStop(0, shade(base, -0.3));
      tg.addColorStop(1, shade(base, -0.48));
    }
    ctx.fillStyle = tg;
    ctx.fillRect(x, B.ty, w, h);
    ctx.globalAlpha = low ? 0.5 : 0.8;
    ctx.fillStyle = grimePattern(ctx, '#000000', mixHex(base, '#ffffff', 0.35));
    ctx.fillRect(x, B.ty, w, h);
    ctx.globalAlpha = 1;
    const top = TOP[kind];
    if (top) top(B);
    floorTop(B);
    if (low) {
      // worn grip band where hands land, along the front edge
      ctx.fillStyle = ha('#ffffff', 0.1);
      ctx.fillRect(x + 3, B.ty + h - 6, w - 6, 3);
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      ctx.fillRect(x, B.ty, w, 1.5);
    } else {
      // tall: a faint inset ring per extra level
      ctx.strokeStyle = 'rgba(0,0,0,0.3)';
      ctx.lineWidth = 1;
      for (let k = 1; k < lvl; k++) {
        const ins = 3 + k * 3;
        if (w - 2 * ins < 8 || h - 2 * ins < 8) break;
        if (cyl) {
          ctx.beginPath();
          ctx.ellipse(x + w / 2, B.ty + h / 2, w / 2 - ins, h / 2 - ins, 0, 0, TAU);
        } else rrect(ctx, x + ins + 0.5, B.ty + ins + 0.5, w - 2 * ins - 1, h - 2 * ins - 1, Math.max(0, rad - ins));
        ctx.stroke();
      }
    }
    ctx.restore();
    // ---- outline and the height cue ----
    if (cyl) {
      ctx.strokeStyle = 'rgba(0,0,0,0.75)';
      ctx.lineWidth = 1;
      cylFront(ctx, B);
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(x + w / 2, B.ty + h / 2, w / 2 - 0.5, h / 2 - 0.5, 0, 0, TAU);
      ctx.stroke();
      ctx.strokeStyle = ha(th.edge, low ? 0.6 : 0.18);
      ctx.lineWidth = low ? 2 : 1;
      ctx.beginPath();
      ctx.ellipse(x + w / 2, B.ty + h / 2, w / 2 - 1, h / 2 - 1, 0, low ? 0 : Math.PI, low ? Math.PI : TAU);
      ctx.stroke();
      if (!low) {
        const cl = CLUTTER[kind];
        if (cl) cl(B);
      }
      ctx.restore();
      return;
    }
    ctx.strokeStyle = 'rgba(0,0,0,0.75)';
    ctx.lineWidth = 1;
    rrect(ctx, x + 0.5, B.ty + 0.5, w - 1, h + H - 1, rad);
    ctx.stroke();
    ctx.strokeStyle = ha(th.edge, low ? 0.55 : 0.16);
    ctx.lineWidth = low ? 1.1 : 1;
    rrect(ctx, x + 1, B.ty + 1, w - 2, h - 2, Math.max(0, rad - 1));
    ctx.stroke();
    const lx = x + Math.max(2, rad * 0.55), lw = w - 2 * Math.max(2, rad * 0.55);
    if (low) {
      // lit front lip: a soft halo made of stacked bars (no blur filter), then the bright edge
      ctx.fillStyle = ha(th.edge, 0.1);
      ctx.fillRect(lx - 2, B.fy - 6, lw + 4, 10);
      ctx.fillStyle = ha(th.edge, 0.22);
      ctx.fillRect(lx - 1, B.fy - 4, lw + 2, 6);
      ctx.fillStyle = th.edge;
      ctx.fillRect(lx, B.fy - 2.2, lw, 2.2);
      ctx.fillStyle = ha('#ffffff', 0.75);
      ctx.fillRect(lx + 1, B.fy - 1.8, lw - 2, 0.9);
    } else {
      ctx.fillStyle = ha(th.edge, 0.3);
      ctx.fillRect(lx, B.fy - 0.5, lw, 1);
    }
    if (!low) {
      const cl = CLUTTER[kind];
      if (cl) cl(B);
    }
    ctx.restore();
  }

  // Front of a round block: from the widest line of the top ellipse down to the front of its base.
  function cylFront(ctx, B) {
    const { x, w, h, ty, H } = B;
    const cx = x + w / 2, cy = ty + h / 2;
    ctx.beginPath();
    ctx.moveTo(x, cy);
    ctx.lineTo(x, cy + H);
    ctx.ellipse(cx, cy + H, w / 2, h / 2, 0, Math.PI, 0, true);
    ctx.lineTo(x + w, cy);
    ctx.closePath();
  }

  // ---------------- per-kind front faces (called per level) ----------------
  function rivets(ctx, x0, x1, y, step, col) {
    ctx.fillStyle = col;
    for (let u = x0; u < x1; u += step) ctx.fillRect(u, y, 1.5, 1.5);
  }
  function chevrons(B, by, col) {
    const { ctx, x, w } = B;
    ctx.fillStyle = col;
    ctx.beginPath();
    for (let u = x + 8; u < x + w - 12; u += 14) {
      ctx.moveTo(u, by + 6);
      ctx.lineTo(u + 5, by + 11);
      ctx.lineTo(u, by + 16);
      ctx.lineTo(u + 3, by + 16);
      ctx.lineTo(u + 8, by + 11);
      ctx.lineTo(u + 3, by + 6);
      ctx.closePath();
    }
    ctx.fill();
  }
  function bricks(B, i, by, minW, maxW, hole) {
    const { ctx, x, w, base, th } = B;
    let u = x - (i % 2 ? 12 : 0);
    while (u < x + w) {
      const bw = B.rr(minW, maxW);
      if (hole && B.R() < hole) {
        ctx.fillStyle = 'rgba(0,0,0,0.55)';
        ctx.fillRect(u + 1, by + 1.5, bw - 2, UNIT - 3);
      } else {
        ctx.fillStyle = shade(base, B.rr(-0.2, 0.05) - (B.low ? 0 : 0.25));
        ctx.fillRect(u + 1, by + 1.5, bw - 2, UNIT - 3);
        ctx.fillStyle = ha(th.edge, 0.07);
        ctx.fillRect(u + 1, by + 1.5, bw - 2, 1);
      }
      u += bw;
    }
  }
  const FRONT = {
    hull(B, i, by) {
      const { ctx, x, w, low, th, base } = B;
      ctx.fillStyle = 'rgba(0,0,0,0.4)';
      for (let u = x + 26 + ((B.R() * 14) | 0); u < x + w - 6; u += 26 + ((B.R() * 18) | 0)) ctx.fillRect(u, by, 1.5, UNIT);
      rivets(ctx, x + 5, x + w - 4, by + 3, 13, shade(base, 0.3));
      if (w > 44 && B.R() < 0.7) {
        const vx = x + B.rr(8, w - 30);
        ctx.fillStyle = 'rgba(0,0,0,0.5)';
        for (let k = 0; k < 3; k++) ctx.fillRect(vx, by + 8 + k * 4, 20, 2);
      }
      if (low) chevrons(B, by, ha(th.edge, 0.2));
    },
    rib(B, i, by) {
      // an I-beam: light flange on top, dark under-flange, lightening holes in the web
      const { ctx, x, w, base } = B;
      ctx.fillStyle = shade(base, 0.15);
      ctx.fillRect(x, by, w, 3);
      ctx.fillStyle = 'rgba(0,0,0,0.45)';
      ctx.fillRect(x, by + UNIT - 4, w, 4);
      const n = Math.max(1, Math.round(w / 22));
      const step = w / n;
      for (let k = 0; k < n; k++) {
        const hx = x + step * (k + 0.5);
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        ctx.beginPath();
        ctx.ellipse(hx, by + UNIT / 2, Math.min(7, step * 0.3), 4.5, 0, 0, TAU);
        ctx.fill();
        ctx.strokeStyle = ha('#ffffff', 0.12);
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.ellipse(hx, by + UNIT / 2 + 0.6, Math.min(7, step * 0.3), 4.5, 0, 0.2, Math.PI - 0.2);
        ctx.stroke();
      }
      ctx.fillStyle = 'rgba(140,70,30,0.22)';
      for (let k = 0; k < 2; k++) ctx.fillRect(x + B.rr(2, w - 4), by + 3, B.rr(1.5, 3), B.rr(6, UNIT - 3));
    },
    machine(B, i, by) {
      if (B.ti === 3) return coldMachineFront(B, i, by);
      const { ctx, x, w, th, base } = B;
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      rrect(ctx, x + 4, by + 3, w - 8, UNIT - 6, 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(0,0,0,0.5)';
      const gx = x + 8, gw = Math.min(30, w * 0.35);
      for (let k = 0; k < 4; k++) ctx.fillRect(gx, by + 6 + k * 3, gw, 1.4);
      // a pipe across the face
      if (w > 40) {
        const py = by + UNIT - 8;
        ctx.fillStyle = shade(base, -0.35);
        ctx.fillRect(x + gw + 14, py, w - gw - 18, 5);
        ctx.fillStyle = ha('#ffffff', 0.12);
        ctx.fillRect(x + gw + 14, py + 1, w - gw - 18, 1);
      }
      if (i === 0) {
        const lx = x + w - 10, ly = by + 7;
        ctx.fillStyle = 'rgba(0,0,0,0.7)';
        ctx.fillRect(lx - 3, ly - 3, 6, 6);
        ctx.fillStyle = ha(th.accent, 0.75);
        ctx.fillRect(lx - 1.5, ly - 1.5, 3, 3);
        softBlob(ctx, lx, ly, 6, th.accent, 0.18);
      }
    },
    crate(B, i, by) {
      const { ctx, x, w, base } = B;
      ctx.strokeStyle = 'rgba(0,0,0,0.45)';
      ctx.lineWidth = 2;
      ctx.strokeRect(x + 2, by + 2, w - 4, UNIT - 4);
      ctx.strokeStyle = 'rgba(0,0,0,0.22)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let u = x + 9; u < x + w - 4; u += 9) {
        ctx.moveTo(u, by + 3);
        ctx.lineTo(u, by + UNIT - 3);
      }
      ctx.stroke();
      ctx.strokeStyle = shade(base, 0.2);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x + 4, by + UNIT - 4);
      ctx.lineTo(Math.min(x + w - 4, x + 4 + (UNIT - 8) * 2.4), by + 4);
      ctx.stroke();
      if (w > 50) {
        ctx.fillStyle = 'rgba(214,170,70,0.28)';
        ctx.fillRect(x + w - 26, by + 7, 16, 7);
      }
    },
    root(B, i, by) {
      const { ctx, x, w, th } = B;
      ctx.lineWidth = 1.2;
      for (let u = x + 3; u < x + w - 2; u += B.rr(4, 8)) {
        ctx.strokeStyle = B.R() < 0.5 ? 'rgba(0,0,0,0.35)' : ha('#e8d0a8', 0.08);
        ctx.beginPath();
        ctx.moveTo(u, by);
        ctx.quadraticCurveTo(u + B.rr(-3, 3), by + UNIT / 2, u + B.rr(-2, 2), by + UNIT);
        ctx.stroke();
      }
      if (B.R() < 0.5) {
        const kx = x + B.rr(10, w - 10);
        ctx.fillStyle = 'rgba(0,0,0,0.45)';
        ctx.beginPath();
        ctx.ellipse(kx, by + UNIT / 2, 4, 3, 0, 0, TAU);
        ctx.fill();
        ctx.strokeStyle = ha(th.deco, 0.5);
        ctx.stroke();
      }
    },
    pod(B, i, by) {
      const { ctx, x, w, th } = B;
      ctx.strokeStyle = ha(th.accent, 0.16);
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let u = x + 8; u < x + w - 6; u += 11) {
        ctx.moveTo(u, by);
        ctx.bezierCurveTo(u + 4, by + 6, u - 4, by + 14, u + 1, by + UNIT);
      }
      ctx.stroke();
    },
    bone(B, i, by) {
      const { ctx, x, w } = B;
      ctx.strokeStyle = 'rgba(40,30,20,0.4)';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      for (let k = 0; k < 2; k++) {
        const u = x + B.rr(6, w - 6);
        ctx.moveTo(u, by + 2);
        ctx.lineTo(u + B.rr(-4, 4), by + 10);
        ctx.lineTo(u + B.rr(-4, 4), by + UNIT - 3);
      }
      ctx.stroke();
    },
    planter(B, i, by) {
      const { ctx, x, w, base } = B;
      ctx.fillStyle = shade(base, 0.18);
      ctx.fillRect(x, by, w, 3);
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      for (let u = x + 10; u < x + w - 8; u += 16) ctx.fillRect(u, by + UNIT - 7, 4, 3);
      ctx.fillStyle = 'rgba(30,60,30,0.35)';
      ctx.fillRect(x + 2, by + UNIT - 4, w - 4, 2);
    },
    bunk(B, i, by) {
      const { ctx, x, w, base } = B;
      ctx.fillStyle = shade(base, -0.4);
      ctx.fillRect(x + 2, by, 4, UNIT);
      ctx.fillRect(x + w - 6, by, 4, UNIT);
      ctx.fillStyle = shade(base, 0.2);
      ctx.fillRect(x + 2, by + 3, w - 4, 2);
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      ctx.fillRect(x + 6, by + 7, w - 12, UNIT - 9);
      ctx.fillStyle = 'rgba(140,130,110,0.25)';
      ctx.fillRect(x + 6, by + 7, w - 12, 4);
    },
    glass(B, i, by) {
      const { ctx, x, w, th, low } = B;
      for (let u = x + 2; u < x + w - 2; u += B.rr(4, 10)) {
        ctx.fillStyle = ha(B.R() < 0.5 ? th.accent : '#000000', B.rr(0.04, low ? 0.16 : 0.1));
        ctx.fillRect(u, by, B.rr(1, 3), UNIT);
      }
      ctx.strokeStyle = ha('#ffe7b0', 0.18);
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      const cxp = x + B.rr(6, w - 6);
      ctx.moveTo(cxp, by + 2);
      ctx.lineTo(cxp + B.rr(-6, 6), by + UNIT * 0.5);
      ctx.lineTo(cxp + B.rr(-6, 6), by + UNIT - 2);
      ctx.stroke();
      ctx.fillStyle = ha('#fff3d0', low ? 0.14 : 0.07);
      ctx.beginPath();
      const sx = x + w * B.rr(0.15, 0.4);
      ctx.moveTo(sx, by);
      ctx.lineTo(sx + 9, by);
      ctx.lineTo(sx + 3, by + UNIT);
      ctx.lineTo(sx - 6, by + UNIT);
      ctx.closePath();
      ctx.fill();
    },
    dune(B, i, by) {
      const { ctx, x, w } = B;
      ctx.strokeStyle = 'rgba(60,35,10,0.3)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let k = 0; k < 3; k++) {
        const yy = by + 5 + k * 6;
        ctx.moveTo(x, yy);
        for (let u = x; u <= x + w; u += 8) ctx.lineTo(u, yy + Math.sin(u * 0.13 + k) * 1.5);
      }
      ctx.stroke();
    },
    pillar(B, i, by) {
      // fluted column: light and dark stripes, a band at the top and foot of each drum
      const { ctx, x, w, base } = B;
      for (let u = x + 3, k = 0; u < x + w - 3; u += 6, k++) {
        ctx.fillStyle = k % 2 ? 'rgba(0,0,0,0.22)' : ha('#ffffff', 0.05);
        ctx.fillRect(u, by + 3, 3, UNIT - 6);
      }
      ctx.fillStyle = shade(base, 0.12);
      ctx.fillRect(x, by, w, 3);
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.fillRect(x, by + UNIT - 3, w, 3);
    },
    slab(B, i, by) {
      const { ctx, x, w } = B;
      ctx.strokeStyle = 'rgba(0,0,0,0.28)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let k = 0; k < 3; k++) {
        const yy = by + 5 + k * 6 + B.rr(-1, 1);
        ctx.moveTo(x, yy);
        ctx.lineTo(x + w * 0.4, yy + B.rr(-1.5, 1.5));
        ctx.lineTo(x + w, yy + B.rr(-1.5, 1.5));
      }
      ctx.stroke();
      ctx.fillStyle = 'rgba(0,0,0,0.45)';
      ctx.beginPath();
      const cx0 = B.R() < 0.5 ? x : x + w, s = cx0 === x ? 1 : -1;
      ctx.moveTo(cx0, by);
      ctx.lineTo(cx0 + s * B.rr(6, 12), by);
      ctx.lineTo(cx0, by + B.rr(6, 12));
      ctx.fill();
    },
    rock(B, i, by) {
      const { ctx, x, w } = B;
      for (let k = 0; k < Math.max(2, w / 18); k++) {
        const u = x + B.rr(0, w);
        ctx.fillStyle = B.R() < 0.5 ? 'rgba(0,0,0,0.25)' : ha('#ffffff', 0.05);
        ctx.beginPath();
        ctx.moveTo(u, by);
        ctx.lineTo(u + B.rr(6, 16), by);
        ctx.lineTo(u + B.rr(0, 10), by + UNIT);
        ctx.lineTo(u - B.rr(2, 8), by + UNIT);
        ctx.closePath();
        ctx.fill();
      }
      ctx.strokeStyle = 'rgba(0,0,0,0.45)';
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      const u = x + B.rr(6, w - 6);
      ctx.moveTo(u, by);
      ctx.lineTo(u + B.rr(-5, 5), by + UNIT * 0.6);
      ctx.lineTo(u + B.rr(-5, 5), by + UNIT);
      ctx.stroke();
    },
    parapet(B, i, by) {
      // the top level is a balustrade (rail and posts with dark gaps); lower levels are masonry
      const { ctx, x, w, base } = B;
      if (i === 0) {
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        ctx.fillRect(x + 2, by + 4, w - 4, UNIT - 7);
        const n = Math.max(2, Math.round(w / 13));
        const step = (w - 6) / n;
        for (let k = 0; k < n; k++) {
          const px = x + 3 + step * (k + 0.5);
          ctx.fillStyle = shade(base, -0.05);
          ctx.beginPath();
          ctx.moveTo(px - 2, by + 4);
          ctx.quadraticCurveTo(px - 5, by + 12, px - 2.5, by + UNIT - 3);
          ctx.lineTo(px + 2.5, by + UNIT - 3);
          ctx.quadraticCurveTo(px + 5, by + 12, px + 2, by + 4);
          ctx.closePath();
          ctx.fill();
          ctx.fillStyle = ha('#ffffff', 0.08);
          ctx.fillRect(px - 2, by + 6, 1.2, UNIT - 10);
        }
        ctx.fillStyle = shade(base, 0.12);
        ctx.fillRect(x, by, w, 4);
        ctx.fillStyle = shade(base, -0.2);
        ctx.fillRect(x, by + UNIT - 3, w, 3);
      } else bricks(B, i, by, 22, 36, 0);
    },
    ruin(B, i, by) {
      bricks(B, i, by, 16, 32, 0.1);
      const { ctx, x, w, th } = B;
      for (let k = 0; k < 2; k++) {
        ctx.fillStyle = ha(th.accent, B.rr(0.04, 0.08));
        ctx.fillRect(x + B.rr(2, w - 2), by, 1.2, B.rr(6, UNIT));
      }
    },
    tower(B, i, by) {
      bricks(B, i, by, 14, 24, 0);
      const { ctx, x, w, th } = B;
      if (i === 0 && w > 50) {
        const sx = x + w * 0.5 - 3;
        ctx.fillStyle = 'rgba(0,0,0,0.8)';
        ctx.fillRect(sx, by + 4, 6, UNIT - 6);
        ctx.fillStyle = ha(th.accent, 0.25);
        ctx.fillRect(sx + 1.5, by + 7, 3, 4);
      }
    },
    bench(B, i, by) {
      const { ctx, x, w, base } = B;
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillRect(x + 2, by + 7, w - 4, UNIT - 7);
      ctx.fillStyle = shade(base, -0.25);
      ctx.fillRect(x + 4, by + 7, 6, UNIT - 7);
      ctx.fillRect(x + w - 10, by + 7, 6, UNIT - 7);
      if (w > 90) ctx.fillRect(x + w / 2 - 3, by + 7, 6, UNIT - 7);
      ctx.fillStyle = shade(base, 0.1);
      ctx.fillRect(x, by, w, 7);
      ctx.fillStyle = 'rgba(0,0,0,0.3)';
      ctx.fillRect(x, by + 6, w, 1);
    },
    shelf(B, i, by) {
      if (B.ti === 3) return partsShelfFront(B, i, by);
      // book spines in muted colours on a shelf board
      const { ctx, x, w, base } = B;
      ctx.fillStyle = 'rgba(0,0,0,0.65)';
      ctx.fillRect(x + 3, by + 3, w - 6, UNIT - 5);
      const cols = ['#6b3a3a', '#3a4f6b', '#5a5a3a', '#4a3a5f', '#6b5a3a', '#3a5f55'];
      for (let u = x + 4; u < x + w - 5; ) {
        const bw = B.rr(2.5, 5.5), bh = B.rr(UNIT - 12, UNIT - 6);
        if (B.R() < 0.12) {
          u += bw + 2;
          continue;
        }
        ctx.fillStyle = mixHex(cols[(B.R() * cols.length) | 0], B.th.wall, 0.45);
        ctx.fillRect(u, by + UNIT - 2 - bh, bw, bh);
        ctx.fillStyle = 'rgba(255,255,255,0.08)';
        ctx.fillRect(u, by + UNIT - 2 - bh + 2, bw, 1);
        u += bw + 0.6;
      }
      ctx.fillStyle = shade(base, 0.08);
      ctx.fillRect(x, by + UNIT - 2.5, w, 2.5);
      ctx.fillStyle = shade(base, -0.1);
      ctx.fillRect(x, by, 3, UNIT);
      ctx.fillRect(x + w - 3, by, 3, UNIT);
    },
  };

  // ---------------- per-kind top faces ----------------
  function hatch(ctx, cx, cy, r, base) {
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = shade(base, 0.12);
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(0,0,0,0.4)';
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.7, cy);
    ctx.lineTo(cx + r * 0.7, cy);
    ctx.moveTo(cx, cy - r * 0.7);
    ctx.lineTo(cx, cy + r * 0.7);
    ctx.stroke();
  }
  function facets(B, n, a) {
    const { ctx, x, w, h, ty } = B;
    const cx = x + w * B.rr(0.35, 0.65), cy = ty + h * B.rr(0.35, 0.65);
    const per = [];
    for (let k = 0; k < n; k++) {
      const t = (k + B.rr(0.1, 0.9)) / n;
      const p = t * 2 * (w + h);
      per.push(p < w ? [x + p, ty] : p < w + h ? [x + w, ty + p - w] : p < 2 * w + h ? [x + w - (p - w - h), ty + h] : [x, ty + h - (p - 2 * w - h)]);
    }
    for (let k = 0; k < n; k++) {
      const p = per[k], q = per[(k + 1) % n];
      ctx.fillStyle = B.R() < 0.5 ? ha('#ffffff', B.rr(0.02, a)) : 'rgba(0,0,0,' + B.rr(0.05, a * 1.6).toFixed(2) + ')';
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(p[0], p[1]);
      // include the corner if the edge wraps one
      ctx.lineTo(q[0], q[1]);
      ctx.closePath();
      ctx.fill();
    }
    ctx.strokeStyle = 'rgba(0,0,0,0.25)';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    for (const p of per) {
      ctx.moveTo(cx, cy);
      ctx.lineTo(p[0], p[1]);
    }
    ctx.stroke();
  }
  const TOP = {
    hull(B) {
      const { ctx, x, w, h, ty, th, base, low } = B;
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      for (let u = x + B.rr(18, 30); u < x + w - 8; u += B.rr(22, 34)) ctx.fillRect(u, ty, 1.4, h);
      rivets(ctx, x + 5, x + w - 4, ty + h - 6, 12, shade(base, 0.35));
      if (low) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(x, ty + 2, w, Math.min(5, h * 0.25));
        ctx.clip();
        ctx.fillStyle = ha(th.edge, 0.42);
        ctx.beginPath();
        for (let u = x - 10; u < x + w + 10; u += 9) {
          ctx.moveTo(u, ty + 8);
          ctx.lineTo(u + 4, ty + 8);
          ctx.lineTo(u + 9, ty);
          ctx.lineTo(u + 5, ty);
          ctx.closePath();
        }
        ctx.fill();
        ctx.restore();
      } else if (w > 40 && h > 40) hatch(ctx, x + w * B.rr(0.3, 0.7), ty + h * B.rr(0.35, 0.65), Math.min(12, w * 0.2, h * 0.2), base);
    },
    rib(B) {
      const { ctx, x, w, h, ty, base } = B;
      const along = w >= h;
      ctx.fillStyle = shade(base, -0.3);
      if (along) ctx.fillRect(x, ty + h / 2 - 2, w, 4);
      else ctx.fillRect(x + w / 2 - 2, ty, 4, h);
      ctx.fillStyle = shade(base, 0.3);
      if (along) {
        rivets(ctx, x + 4, x + w - 3, ty + 3, 9, shade(base, 0.3));
        rivets(ctx, x + 4, x + w - 3, ty + h - 5, 9, shade(base, 0.3));
      } else {
        for (let v = ty + 4; v < ty + h - 3; v += 9) {
          ctx.fillRect(x + 3, v, 1.5, 1.5);
          ctx.fillRect(x + w - 5, v, 1.5, 1.5);
        }
      }
      ctx.fillStyle = 'rgba(140,70,30,0.2)';
      for (let k = 0; k < 3; k++) {
        ctx.beginPath();
        ctx.ellipse(x + B.rr(0, w), ty + B.rr(0, h), B.rr(3, 8), B.rr(2, 5), 0, 0, TAU);
        ctx.fill();
      }
    },
    machine(B) {
      if (B.ti === 3) return coldMachineTop(B);
      const { ctx, x, w, h, ty, th, base } = B;
      const r = Math.min(13, w * 0.22, h * 0.3);
      if (r > 5) {
        const fx = x + w * 0.3, fy = ty + h * 0.5;
        ctx.fillStyle = 'rgba(0,0,0,0.55)';
        ctx.beginPath();
        ctx.arc(fx, fy, r, 0, TAU);
        ctx.fill();
        ctx.fillStyle = shade(base, -0.05);
        ctx.beginPath();
        for (let k = 0; k < 5; k++) {
          const a = (k / 5) * TAU + B.rr(0, 1);
          ctx.moveTo(fx, fy);
          ctx.arc(fx, fy, r * 0.85, a, a + 0.6);
          ctx.closePath();
        }
        ctx.fill();
        ctx.strokeStyle = shade(base, 0.25);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(fx, fy, r, 0, TAU);
        ctx.stroke();
      }
      ctx.fillStyle = 'rgba(0,0,0,0.4)';
      for (let k = 0; k < 4; k++) ctx.fillRect(x + w * 0.58, ty + h * 0.3 + k * 4, w * 0.3, 1.6);
      ctx.fillStyle = ha(th.accent, 0.55);
      ctx.fillRect(x + w - 9, ty + 5, 3, 3);
    },
    crate(B) {
      const { ctx, x, w, h, ty, base } = B;
      ctx.strokeStyle = 'rgba(0,0,0,0.4)';
      ctx.lineWidth = 2;
      ctx.strokeRect(x + 2.5, ty + 2.5, w - 5, h - 5);
      ctx.fillStyle = shade(base, -0.28);
      ctx.fillRect(x + w * 0.3, ty, 4, h);
      ctx.fillRect(x + w * 0.7 - 4, ty, 4, h);
      ctx.strokeStyle = 'rgba(0,0,0,0.18)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let v = ty + 8; v < ty + h - 3; v += 8) {
        ctx.moveTo(x + 3, v);
        ctx.lineTo(x + w - 3, v);
      }
      ctx.stroke();
      ctx.fillStyle = shade(base, 0.25);
      for (const [cx, cy] of [[x + 2, ty + 2], [x + w - 7, ty + 2], [x + 2, ty + h - 7], [x + w - 7, ty + h - 7]]) ctx.fillRect(cx, cy, 5, 5);
    },
    root(B) {
      const { ctx, x, w, h, ty, th } = B;
      const along = w >= h;
      ctx.lineWidth = 1.2;
      for (let k = 0; k < 7; k++) {
        ctx.strokeStyle = k % 2 ? 'rgba(0,0,0,0.3)' : ha('#e8d0a8', 0.07);
        ctx.beginPath();
        if (along) {
          const v = ty + B.rr(3, h - 3);
          ctx.moveTo(x, v);
          ctx.bezierCurveTo(x + w * 0.3, v + B.rr(-6, 6), x + w * 0.7, v + B.rr(-6, 6), x + w, v + B.rr(-3, 3));
        } else {
          const u = x + B.rr(3, w - 3);
          ctx.moveTo(u, ty);
          ctx.bezierCurveTo(u + B.rr(-6, 6), ty + h * 0.3, u + B.rr(-6, 6), ty + h * 0.7, u + B.rr(-3, 3), ty + h);
        }
        ctx.stroke();
      }
      for (let k = 0; k < 2; k++) softBlob(ctx, x + B.rr(0, w), ty + B.rr(0, h), B.rr(7, 14), th.deco, 0.8);
    },
    pod(B) {
      const { ctx, x, w, h, ty, th } = B;
      const cx = x + w / 2, cy = ty + h / 2;
      ctx.strokeStyle = ha(th.accent, 0.14);
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * TAU;
        ctx.moveTo(cx, cy);
        ctx.quadraticCurveTo(cx + Math.cos(a + 0.4) * w * 0.3, cy + Math.sin(a + 0.4) * h * 0.3, cx + Math.cos(a) * w * 0.5, cy + Math.sin(a) * h * 0.5);
      }
      ctx.stroke();
      ctx.fillStyle = 'rgba(0,0,0,0.5)';
      ctx.beginPath();
      ctx.ellipse(cx, cy, Math.min(w, h) * 0.12, Math.min(w, h) * 0.05, 0.3, 0, TAU);
      ctx.fill();
      softBlob(ctx, cx, cy, Math.min(w, h) * 0.25, th.accent, 0.12);
    },
    bone(B) {
      const { ctx, x, w, h, ty } = B;
      ctx.fillStyle = ha('#ffffff', 0.12);
      if (w >= h) ctx.fillRect(x + 4, ty + h * 0.4, w - 8, 3);
      else ctx.fillRect(x + w * 0.4, ty + 4, 3, h - 8);
      ctx.fillStyle = 'rgba(40,30,20,0.35)';
      for (let k = 0; k < 8; k++) ctx.fillRect(x + B.rr(3, w - 3), ty + B.rr(3, h - 3), 1.4, 1.4);
    },
    planter(B) {
      const { ctx, x, w, h, ty, th } = B;
      ctx.fillStyle = '#1d150e';
      rrect(ctx, x + 4, ty + 4, w - 8, h - 8, 3);
      ctx.fill();
      ctx.strokeStyle = mix(th.deco, th.accent, 0.35);
      ctx.lineWidth = 1.3;
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (let k = 0, n = Math.max(2, Math.round((w * h) / 700)); k < n; k++) {
        const px = x + B.rr(8, w - 8), py = ty + B.rr(8, h - 6);
        for (let j = 0; j < 4; j++) {
          const a = -Math.PI / 2 + (j - 1.5) * 0.5;
          const l = B.rr(5, 9);
          ctx.moveTo(px, py);
          ctx.lineTo(px + Math.cos(a) * l, py + Math.sin(a) * l);
        }
      }
      ctx.stroke();
    },
    bunk(B) {
      const { ctx, x, w, h, ty } = B;
      ctx.fillStyle = 'rgba(150,140,120,0.35)';
      rrect(ctx, x + 4, ty + 4, w - 8, h - 8, 4);
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.2)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x + w * 0.3, ty + 6);
      ctx.quadraticCurveTo(x + w * 0.45, ty + h * 0.6, x + w * 0.4, ty + h - 6);
      ctx.stroke();
      ctx.fillStyle = 'rgba(190,180,160,0.35)';
      if (w >= h) rrect(ctx, x + 6, ty + 6, Math.min(18, w * 0.2), h - 12, 3);
      else rrect(ctx, x + 6, ty + 6, w - 12, Math.min(18, h * 0.2), 3);
      ctx.fill();
    },
    glass(B) {
      const { ctx, x, w, h, ty, low } = B;
      facets(B, 6, low ? 0.12 : 0.08);
      const sg = ctx.createLinearGradient(x, ty, x + w, ty + h);
      sg.addColorStop(0, ha('#fff3d0', 0));
      sg.addColorStop(0.3, ha('#fff3d0', low ? 0.16 : 0.08));
      sg.addColorStop(0.38, ha('#fff3d0', 0));
      ctx.fillStyle = sg;
      ctx.fillRect(x, ty, w, h);
    },
    dune(B) {
      const { ctx, x, w, h, ty } = B;
      ctx.strokeStyle = 'rgba(70,40,10,0.28)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let v = ty + 6; v < ty + h - 3; v += 7) {
        ctx.moveTo(x, v);
        for (let u = x; u <= x + w; u += 8) ctx.lineTo(u, v + Math.sin(u * 0.09 + v) * 2);
      }
      ctx.stroke();
      softBlob(ctx, x + w * 0.4, ty + h * 0.35, Math.min(w, h) * 0.5, '#fff0c8', 0.1, 1.5, 1);
    },
    pillar(B) {
      const { ctx, x, w, h, ty, base } = B;
      const cx = x + w / 2, cy = ty + h / 2, r = Math.min(w, h) / 2 - 3;
      ctx.strokeStyle = shade(base, -0.35);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, TAU);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(0,0,0,0.3)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.6, 0, TAU);
      for (let k = 0; k < 12; k++) {
        const a = (k / 12) * TAU;
        ctx.moveTo(cx + Math.cos(a) * r * 0.75, cy + Math.sin(a) * r * 0.75);
        ctx.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
      }
      ctx.stroke();
    },
    slab(B) {
      const { ctx, x, w, h, ty } = B;
      ctx.strokeStyle = 'rgba(0,0,0,0.25)';
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 5.5, ty + 5.5, w - 11, h - 11);
      ctx.beginPath();
      for (let k = 0; k < 3; k++) {
        const v = ty + 10 + B.rr(0, h - 20);
        ctx.moveTo(x + 9, v);
        ctx.lineTo(x + 9 + B.rr(10, w - 18), v);
      }
      ctx.stroke();
    },
    rock(B) {
      facets(B, 7, 0.1);
    },
    parapet(B) {
      const { ctx, x, w, h, ty, base } = B;
      ctx.fillStyle = shade(base, 0.1);
      ctx.fillRect(x, ty + h * 0.5 - 1, w, 2);
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      for (let u = x + B.rr(20, 34); u < x + w - 8; u += B.rr(26, 40)) ctx.fillRect(u, ty, 1.2, h);
    },
    ruin(B) {
      const { ctx, x, w, h, ty, low, base } = B;
      ctx.fillStyle = 'rgba(0,0,0,0.3)';
      ctx.beginPath();
      for (let u = x + B.rr(14, 26); u < x + w - 8; u += B.rr(18, 30)) {
        ctx.rect(u, ty, 1.2, h);
      }
      ctx.fill();
      // rubble chunks
      for (let k = 0, n = Math.max(2, Math.round(w / 30)); k < n; k++) {
        const rx = x + B.rr(4, w - 10), ry = ty + B.rr(3, h - 8), s = B.rr(3, 6);
        ctx.fillStyle = shade(base, low ? 0.15 : -0.1);
        ctx.beginPath();
        ctx.moveTo(rx, ry + s);
        ctx.lineTo(rx + s * 0.4, ry);
        ctx.lineTo(rx + s * 1.3, ry + s * 0.3);
        ctx.lineTo(rx + s * 1.1, ry + s);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = 'rgba(0,0,0,0.35)';
        ctx.fillRect(rx, ry + s, s * 1.1, 1.5);
      }
      if (!low) {
        // broken back edge
        ctx.fillStyle = 'rgba(0,0,0,0.45)';
        ctx.beginPath();
        ctx.moveTo(x, ty);
        for (let u = x; u <= x + w; u += 8) ctx.lineTo(u, ty + B.rr(0, 6));
        ctx.lineTo(x + w, ty);
        ctx.closePath();
        ctx.fill();
      }
    },
    tower(B) {
      // a stone cap with merlons round the rim and a worn walk inside
      const { ctx, x, w, h, ty, base, th } = B;
      const cx = x + w / 2, cy = ty + h / 2, rx = w / 2, ry = h / 2;
      ctx.fillStyle = shade(base, -0.42);
      ctx.beginPath();
      ctx.ellipse(cx, cy + 2, rx * 0.72, ry * 0.72, 0, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.3)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.ellipse(cx, cy + 2, rx * 0.45, ry * 0.45, 0, 0, TAU);
      ctx.stroke();
      for (let k = 0; k < 12; k += 2) {
        const a0 = (k / 12) * TAU, a1 = ((k + 1) / 12) * TAU;
        ctx.fillStyle = shade(base, k < 6 ? -0.02 : -0.18);
        ctx.beginPath();
        ctx.ellipse(cx, cy, rx - 1, ry - 1, 0, a0, a1);
        ctx.ellipse(cx, cy, rx * 0.74, ry * 0.74, 0, a1, a0, true);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = 'rgba(0,0,0,0.35)';
        ctx.beginPath();
        ctx.ellipse(cx, cy + 2, rx * 0.74, ry * 0.74, 0, a0, a1);
        ctx.lineTo(cx + Math.cos(a1) * rx * 0.74, cy + Math.sin(a1) * ry * 0.74);
        ctx.fill();
      }
      softBlob(ctx, cx, cy, rx * 0.35, th.accent, 0.06);
    },

    bench(B) {
      const { ctx, x, w, h, ty, base } = B;
      const along = w >= h;
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      if (along) for (let v = ty + h / 4; v < ty + h - 2; v += h / 4) ctx.fillRect(x + 2, v, w - 4, 1.2);
      else for (let u = x + w / 4; u < x + w - 2; u += w / 4) ctx.fillRect(u, ty + 2, 1.2, h - 4);
      ctx.fillStyle = shade(base, -0.35);
      if (along) ctx.fillRect(x, ty, w, Math.min(8, h * 0.25));
      else ctx.fillRect(x, ty, Math.min(8, w * 0.25), h);
    },
    shelf(B) {
      if (B.ti === 3) return partsShelfTop(B);
      const { ctx, x, w, h, ty, low } = B;
      ctx.strokeStyle = 'rgba(0,0,0,0.3)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      const along = w >= h;
      for (let k = 1; k < 3; k++) {
        if (along) {
          ctx.moveTo(x, ty + (h * k) / 3);
          ctx.lineTo(x + w, ty + (h * k) / 3);
        } else {
          ctx.moveTo(x + (w * k) / 3, ty);
          ctx.lineTo(x + (w * k) / 3, ty + h);
        }
      }
      ctx.stroke();
      // a few loose books lying on top
      const cols = ['#7a4444', '#44597a', '#6a6a44', '#5a4470'];
      for (let k = 0, n = low ? 4 : 2; k < n; k++) {
        ctx.save();
        ctx.translate(x + B.rr(8, w - 8), ty + B.rr(6, h - 6));
        ctx.rotate(B.rr(-1, 1));
        ctx.fillStyle = mixHex(cols[k % 4], B.th.wall, 0.4);
        ctx.fillRect(-6, -4, 12, 8);
        ctx.fillStyle = 'rgba(255,255,255,0.15)';
        ctx.fillRect(-6, -4, 12, 1.2);
        ctx.restore();
      }
    },
  };

  // ---------------- floor dressing over any kind ----------------
  function floorFront(B) {
    const { ctx, th, ti, x, w, fy, H, low, lvl } = B;
    if (ti === 3) return coldFront(B);
    if (ti === 0) {
      // vines hanging from the lip
      const nv = Math.max(1, Math.round(w / (low ? 60 : 34)));
      ctx.lineCap = 'round';
      for (let i = 0; i < nv; i++) {
        if (B.R() < 0.4) continue;
        const vx = x + B.rr(5, w - 5), len = B.rr(H * 0.3, H * (low ? 0.55 : 0.9));
        const sw = B.rr(-5, 5);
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
      ctx.lineCap = 'butt';
    } else if (ti === 1) {
      // sand banked against the foot
      ctx.fillStyle = ha(mixHex(th.deco, '#d8b070', 0.3), 0.55);
      ctx.beginPath();
      ctx.moveTo(x, fy + H);
      for (let u = x; u <= x + w; u += 10) ctx.lineTo(u, fy + H - 3 - Math.abs(Math.sin(u * 0.05 + w)) * 5);
      ctx.lineTo(x + w, fy + H);
      ctx.closePath();
      ctx.fill();
    } else {
      // a dark water line and barnacles on tall faces
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      ctx.fillRect(x, fy + H * 0.55, w, H * 0.45);
      ctx.fillStyle = ha(th.accent, 0.1);
      ctx.fillRect(x, fy + H * 0.55, w, 1);
      if (!low) {
        for (let i = 0; i < 3 + lvl * 2; i++) {
          const bx = x + B.rr(4, w - 4), by = fy + B.rr(H * 0.5, H - 4), r = B.rr(1.5, 3.2);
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
  }
  function floorTop(B) {
    const { ctx, th, ti, x, w, h, ty, low, kind } = B;
    if (ti === 3) return snowCap(B);
    if (ti === 0) {
      if (!low && kind !== 'planter') for (let i = 0, n = Math.max(1, Math.round((w * h) / 2400)); i < n; i++) softBlob(ctx, x + B.rr(0, w), ty + B.rr(0, h), B.rr(8, 16), th.deco, 0.75);
    } else if (ti === 1) {
      // sand dusting toward the back edge
      softBlob(ctx, x + w * B.rr(0.3, 0.7), ty + 2, Math.max(w, 30) * 0.45, mixHex(th.deco, '#d8b070', 0.3), low ? 0.35 : 0.5, 1.2, 0.4);
      if (kind === 'glass' || kind === 'rock' || kind === 'slab') {
        ctx.strokeStyle = ha('#ffe7b0', 0.15);
        ctx.lineWidth = 0.8;
        const S = { ctx, R: B.R };
        for (let i = 0, n = 1 + Math.round((w * h) / 2500); i < n; i++) crack(S, x + B.rr(0, w), ty + B.rr(0, h), B.rr(8, 20), B.R() * TAU, 1);
      }
    } else if (!low) {
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      blobPath(ctx, x + w * B.rr(0.3, 0.7), ty + h * B.rr(0.3, 0.7), Math.min(w, h) * 0.25, B.R, 8, 0.3, 1.3, 0.8);
      ctx.fill();
    }
  }

  // ---------------- things rising above tall tops (at most 12 px) ----------------
  function frondsAndFungi(B) {
    const { ctx, th, x, w, h, ty } = B;
    const n = Math.max(2, Math.round(w / 26));
    ctx.strokeStyle = mix(th.deco, th.accent, 0.3);
    ctx.lineWidth = 1.4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const fx = x + B.rr(5, w - 5), fy = ty + B.rr(4, h - 3);
      for (let k = 0; k < 5; k++) {
        const a = -Math.PI / 2 + (k - 2) * 0.38 + B.rr(-0.1, 0.1);
        const l = B.rr(5, 11);
        ctx.moveTo(fx, fy);
        ctx.lineTo(fx + Math.cos(a) * l, fy + Math.sin(a) * l);
      }
    }
    ctx.stroke();
    for (let i = 0; i < 2; i++) {
      const fx = x + B.rr(6, w - 6), fy = ty + B.rr(6, h - 4);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      softBlob(ctx, fx, fy, 10, th.accent, 0.3);
      ctx.restore();
      ctx.fillStyle = mix(th.accent, '#ffffff', 0.3);
      ctx.beginPath();
      ctx.arc(fx, fy, 1.8, 0, TAU);
      ctx.fill();
    }
  }
  function glassSpikes(B, scale) {
    const { ctx, th, x, w, h, ty } = B;
    const n = Math.max(2, Math.round(w / 18));
    for (let i = 0; i < n; i++) {
      const bx = x + B.rr(5, w - 5), by = ty + B.rr(h * 0.3, h - 3);
      const ht = B.rr(8, Math.min(22, by - (ty - 12))) * (scale || 1), wd = B.rr(2.5, 4.5), lean = B.rr(-3, 3);
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.beginPath();
      ctx.ellipse(bx + 1, by + 1, wd + 1, 1.6, 0, 0, TAU);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(bx - wd, by);
      ctx.lineTo(bx + lean, by - ht);
      ctx.lineTo(bx + wd, by);
      ctx.closePath();
      ctx.fillStyle = ha('#fff6dc', 0.75);
      ctx.fill();
      ctx.fillStyle = ha(th.wall, 0.55);
      ctx.beginPath();
      ctx.moveTo(bx + lean, by - ht);
      ctx.lineTo(bx + wd, by);
      ctx.lineTo(bx + lean * 0.3, by);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = ha('#2a1a06', 0.8);
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(bx - wd, by);
      ctx.lineTo(bx + lean, by - ht);
      ctx.lineTo(bx + wd, by);
      ctx.stroke();
    }
  }
  function coralTop(B) {
    const { ctx, th, x, w, h, ty } = B;
    const S = { ctx, th, R: B.R, rr: B.rr };
    const n = Math.max(1, Math.round(w / 34));
    for (let i = 0; i < n; i++) {
      const cx = x + B.rr(8, w - 8), cy = ty + B.rr(h * 0.35, h - 4);
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.beginPath();
      ctx.ellipse(cx + 1, cy + 1, 6, 2.5, 0, 0, TAU);
      ctx.fill();
      for (let k = 0; k < 3; k++) coral(S, cx, cy, -Math.PI / 2 + B.rr(-0.8, 0.8), B.rr(4, 7), 2.4, 2, 0.9);
    }
    if (w > 30) anemonePaint(S, x + B.rr(6, w - 6), ty + B.rr(4, h - 4));
  }
  function floorClutter(B) {
    if (B.ti === 0) frondsAndFungi(B);
    else if (B.ti === 2) coralTop(B);
    else if (B.ti === 3 && B.R() < 0.4) coldClutter(B);
  }
  const CLUTTER = {
    hull: floorClutter,
    root: floorClutter,
    machine(B) {
      if (B.ti === 3) return coldClutter(B);
      // a bent exhaust stack with a faint warm glow
      const { ctx, x, w, ty, base, th } = B;
      const px = x + w * 0.75, py = ty + 10;
      ctx.fillStyle = shade(base, -0.3);
      ctx.fillRect(px - 3, py - 10, 6, 10);
      ctx.fillStyle = shade(base, 0.15);
      ctx.beginPath();
      ctx.ellipse(px, py - 10, 3.5, 1.6, 0, 0, TAU);
      ctx.fill();
      ctx.fillStyle = 'rgba(0,0,0,0.8)';
      ctx.beginPath();
      ctx.ellipse(px, py - 10, 2, 0.9, 0, 0, TAU);
      ctx.fill();
      if (B.ti === 0) frondsAndFungi(B);
      softBlob(ctx, px, py - 11, 6, th.accent, 0.12);
    },
    rib: floorClutter,
    pod(B) {
      floorClutter(B);
    },
    crate: floorClutter,
    glass(B) {
      glassSpikes(B, 1);
      const { ctx, x, w, ty } = B;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      sparkle(ctx, x + B.rr(6, w - 6), ty + B.rr(0, 4), 3.5, '#ffffff', 0.7);
      ctx.restore();
    },
    rock(B) {
      if (B.ti === 1) glassSpikes(B, 0.6);
      else floorClutter(B);
    },
    slab(B) {
      if (B.ti === 1 && B.R() < 0.5) glassSpikes(B, 0.5);
      else if (B.ti !== 1) floorClutter(B);
    },
    pillar(B) {
      if (B.ti === 2) coralTop(B);
      else if (B.ti === 0) floorClutter(B);
    },
    ruin(B) {
      if (B.ti !== 1) floorClutter(B);
    },
    tower(B) {
      if (B.ti === 2 && B.R() < 0.6) coralTop(B);
      else if (B.ti === 0) floorClutter(B);
    },
    parapet: floorClutter,
    shelf(B) {
      if (B.ti === 2 && B.R() < 0.5) coralTop(B);
      else if (B.ti === 0) floorClutter(B);
    },
  };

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
    const soft = ctx.createLinearGradient(0, hv - 15, 0, hv + 11);   // a gradient instead of shadowBlur, which is slow without a graphics card
    soft.addColorStop(0, ha(color, 0)); soft.addColorStop(0.3, ha(color, 0.14 * fl)); soft.addColorStop(0.5, ha(color, 0.5 * fl)); soft.addColorStop(0.7, ha(color, 0.14 * fl)); soft.addColorStop(1, ha(color, 0));
    ctx.fillStyle = soft;
    ctx.fillRect(-hu, hv - 15, D, 26);
    ctx.fillStyle = ha(color, 0.95 * fl);
    ctx.fillRect(-hu, hv - 3, D, 2.5);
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

  // Gun size on a stand: big enough to read the shape, small enough to leave the stand top in view.
  const GUN_STAND_SCALE = { longbow: 1.15, twinfang: 1.25 };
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
    // guns float a little higher, sized so that their lowest part clears the top of the stand
    ctx.translate(x, gun ? iy - 4 : iy);
    if (near) ctx.scale(1.12, 1.12);
    ctx.save();
    ctx.shadowColor = rim;
    ctx.shadowBlur = near ? 12 : 7;
    let shown = false;
    if (gun && G.art.drawGun) try { G.art.drawGun(ctx, item.gun, 0, 0, GUN_STAND_SCALE[item.gun] || 1.4, -0.12, t); shown = true; } catch (e) { shown = false; }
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
  // ------------------------------------------------------------------
  // The chest guns and Mods come out of: a worn mechanic's steel tool chest with a big hex-nut lock.
  //   drawChest(ctx, v, t, near)   v = { x, y, open 0..1, locked, place 0..3, seed, w }
  // Closed and fully open pictures are cached per place, width and wear variant; only the 0.45 s of
  // opening is painted live. The lock, its lamp, the light from inside and the near cue are drawn on top.
  // ------------------------------------------------------------------
  const CHEST = {
    paint: '#3a4d55', lit: '#485d66', dark: '#1e292e', steel: '#8b9297', steelDk: '#4b5256',
    hole: '#090b0c', lining: '#2a2521', lamp: '#d8963a', ready: '#fff0d4',
  };
  const CH = { D: 16, Hb: 21, tk: 7, MAX: (108 / 180) * Math.PI };
  const chestPics = new Map();
  // side view (d toward the viewer, z up) to the screen, the foot's middle at (0, 0)
  const chestY = (d, z) => d - CH.D - z;
  function chestLid(g, W, th, R, place, s) {
    const { D, Hb, tk } = CH;
    const c = Math.cos(th), sn = Math.sin(th);
    const zH = Hb + tk;
    const yHt = chestY(0, zH), yFt = chestY(D * c, zH + D * sn);
    const yFb = chestY(D * c + tk * sn, zH + D * sn - tk * c), yHb = chestY(tk * sn, zH - tk * c);
    const x0 = -W / 2;
    // the inside of the lid, once it is past upright-ish: dark lining with a foam insert and a wrench-shaped cut
    if (sn - c > 0) {
      const a = Math.min(yHb, yFb), b = Math.max(yHb, yFb);
      g.fillStyle = CHEST.lining;
      g.fillRect(x0 + 1, a, W - 2, b - a);
      g.fillStyle = 'rgba(0,0,0,0.45)';
      g.fillRect(x0 + 5, a + 2, W - 10, Math.max(0, b - a - 4));
      if (b - a > 8) {
        g.fillStyle = '#141110';
        g.save();
        g.translate(0, (a + b) / 2);
        g.rotate(-0.12);
        g.fillRect(-14, -1.5, 22, 3);
        g.beginPath();
        g.arc(11, 0, 3.6, 0, TAU);
        g.fill();
        g.restore();
      }
    }
    // the outer face, while it still faces the viewer
    if (c - sn > 0.02) {
      const a = Math.min(yHt, yFt), b = Math.max(yHt, yFt);
      const lg = g.createLinearGradient(0, a, 0, b);
      lg.addColorStop(0, CHEST.paint);
      lg.addColorStop(1, CHEST.lit);
      g.fillStyle = lg;
      g.fillRect(x0, a, W, b - a);
      g.strokeStyle = 'rgba(0,0,0,0.3)';
      g.lineWidth = 1;
      g.strokeRect(x0 + 6.5, a + 3, W - 13, Math.max(0, b - a - 6));
      g.fillStyle = ha('#ffffff', 0.07);
      g.fillRect(x0 + 7, a + 3.5, W - 14, 1);
      // wear along the front edge, bare steel showing
      g.fillStyle = ha(CHEST.steel, 0.5);
      for (let i = 0; i < 7; i++) g.fillRect(x0 + 2 + R() * (W - 6), b - 2 - R() * 3, 1 + R() * 3, 1);
      chestTouchLid(g, W, a, b, place, R, s);
    }
    // the band along the free edge
    const a = Math.min(yFt, yFb), b = Math.max(yFt, yFb);
    if (b - a > 0.5) {
      const bg = g.createLinearGradient(0, a, 0, b);
      bg.addColorStop(0, CHEST.lit);
      bg.addColorStop(1, CHEST.dark);
      g.fillStyle = bg;
      g.fillRect(x0, a, W, b - a);
      g.fillStyle = ha('#ffffff', 0.12);
      g.fillRect(x0 + 1, a, W - 2, 1);
      // bare steel caps on the dented corners
      g.fillStyle = CHEST.steelDk;
      g.fillRect(x0, a, 5, b - a);
      g.fillRect(-x0 - 5, a, 5, b - a);
      g.fillStyle = ha('#ffffff', 0.18);
      g.fillRect(x0 + 1, a + 1, 3, 1);
    }
    g.strokeStyle = 'rgba(0,0,0,0.75)';
    g.lineWidth = 1;
    g.strokeRect(x0 + 0.5, Math.min(yHt, yFt, yFb, yHb) + 0.5, W - 1, Math.max(yHt, yFt, yFb, yHb) - Math.min(yHt, yFt, yFb, yHb) - 1);
  }
  function chestTouchLid(g, W, a, b, place, R, s) {
    const x0 = -W / 2;
    if (place === 0) {
      for (let i = 0; i < 3; i++) softBlob(g, x0 + 6 + R() * (W - 12), a + R() * (b - a), 4 + R() * 4, '#3f6b40', 0.7, 1.3, 0.6);
    } else if (place === 1) {
      softBlob(g, x0 + W * (0.3 + R() * 0.4), a + 2, W * 0.35, '#b48c54', 0.45, 1.2, 0.35);
    } else if (place === 2) {
      g.fillStyle = 'rgba(0,0,0,0.22)';
      for (let i = 0; i < 3; i++) g.fillRect(x0 + 4 + R() * (W - 8), a, 2 + R() * 3, b - a);
    } else if (place === 3) {
      // snow on the lid, heaped toward the back
      g.beginPath();
      g.moveTo(x0, a - 0.5);
      g.lineTo(-x0, a - 0.5);
      g.lineTo(-x0, a + (b - a) * 0.55);
      // a soft wavy front edge
      for (let u = -x0; u > x0; u -= 9) g.quadraticCurveTo(u - 4.5, a + (b - a) * (0.72 + 0.12 * Math.sin(u * 0.5)), u - 9, a + (b - a) * (0.55 + 0.08 * Math.sin(u)));
      g.lineTo(x0, a + (b - a) * 0.6);
      g.closePath();
      g.fillStyle = ha('#b3b8b7', 0.85);
      g.fill();
      g.fillStyle = ha('#d9d5c9', 0.5);
      g.fillRect(x0 + 2, a - 1.5, W - 4, 2);
    }
  }
  function chestBody(g, W, R, place, inside) {
    const { D, Hb } = CH;
    const x0 = -W / 2, top = -Hb;
    // contact shadow
    softBlob(g, 2, 1, W * 0.62, '#000000', 0.6, 1, 0.22);
    g.fillStyle = 'rgba(0,0,0,0.45)';
    g.fillRect(x0 + 2, -2, W, 4);
    // the open top: dark well with a thin steel rim, the inside of the back wall just catching light
    if (inside) {
      g.fillStyle = CHEST.dark;
      g.fillRect(x0, top - D, W, D);
      g.fillStyle = CHEST.hole;
      g.fillRect(x0 + 2.5, top - D + 2.5, W - 5, D - 3);
      g.fillStyle = ha(CHEST.lining, 0.9);
      g.fillRect(x0 + 2.5, top - D + 2.5, W - 5, 3);
      g.fillStyle = ha(CHEST.steel, 0.4);
      g.fillRect(x0, top - D, W, 1);
    }
    // front face
    const fg = g.createLinearGradient(0, top, 0, 0);
    fg.addColorStop(0, CHEST.lit);
    fg.addColorStop(0.5, CHEST.paint);
    fg.addColorStop(1, CHEST.dark);
    g.fillStyle = fg;
    g.fillRect(x0, top, W, Hb);
    // drawer seam and its two pull slots
    g.fillStyle = 'rgba(0,0,0,0.55)';
    g.fillRect(x0 + 2, -6.5, W - 4, 1.4);
    g.fillStyle = ha('#ffffff', 0.08);
    g.fillRect(x0 + 2, -5, W - 4, 0.8);
    for (const sx of [-1, 1]) {
      g.fillStyle = '#0d1112';
      g.fillRect(sx < 0 ? x0 + 6 : -x0 - 18, -4, 12, 2);
    }
    // skid rail and feet
    g.fillStyle = '#15191b';
    g.fillRect(x0 + 1, -1.5, W - 2, 1.5);
    g.fillRect(x0 + 2, -1, 5, 2);
    g.fillRect(-x0 - 7, -1, 5, 2);
    // dented steel corner caps with rivets
    for (const sx of [-1, 1]) {
      const cx = sx < 0 ? x0 : -x0 - 6;
      g.fillStyle = CHEST.steelDk;
      g.beginPath();
      g.moveTo(cx, top);
      g.lineTo(cx + 6, top);
      g.lineTo(cx + 6, top + 5 + R() * 2);
      g.lineTo(cx + 5, top + 8);
      g.lineTo(cx + 6, -2);
      g.lineTo(cx, -2);
      g.closePath();
      g.fill();
      g.fillStyle = ha('#ffffff', 0.16);
      g.fillRect(cx + (sx < 0 ? 1 : 4), top + 1, 1, Hb - 4);
      g.fillStyle = '#9aa1a5';
      g.fillRect(cx + 2.5, top + 3, 1.3, 1.3);
      g.fillRect(cx + 2.5, -5, 1.3, 1.3);
      // a carry handle sticking out at the side
      g.strokeStyle = '#121617';
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(sx < 0 ? x0 : -x0, top + 6);
      g.lineTo(sx < 0 ? x0 - 3 : -x0 + 3, top + 7);
      g.lineTo(sx < 0 ? x0 - 3 : -x0 + 3, top + 12);
      g.lineTo(sx < 0 ? x0 : -x0, top + 13);
      g.stroke();
    }
    // chipped paint and a dent with its highlight
    g.fillStyle = ha(CHEST.steel, 0.35);
    for (let i = 0; i < 5; i++) g.fillRect(x0 + 6 + R() * (W - 12), top + R() * (Hb - 3), 0.8 + R() * 2.5, 0.8 + R());
    const dx = x0 + 10 + R() * (W - 20);
    g.strokeStyle = 'rgba(0,0,0,0.35)';
    g.lineWidth = 1;
    g.beginPath();
    g.arc(dx, top + 13, 3, Math.PI * 1.1, Math.PI * 1.9);
    g.stroke();
    g.strokeStyle = ha('#ffffff', 0.12);
    g.beginPath();
    g.arc(dx, top + 14, 3, Math.PI * 0.1, Math.PI * 0.9);
    g.stroke();
    // the lock's backing plate (the nut itself turns, so it is drawn live)
    g.fillStyle = '#1c2427';
    g.fillRect(-8, top + 3.5, 16, 13);
    g.strokeStyle = ha('#ffffff', 0.08);
    g.strokeRect(-7.5, top + 4, 15, 12);
    // the lamp's little housing above the lock
    g.fillStyle = '#121617';
    g.fillRect(-3, top + 0.5, 6, 3);
    g.strokeStyle = 'rgba(0,0,0,0.75)';
    g.lineWidth = 1;
    g.strokeRect(x0 + 0.5, top + 0.5, W - 1, Hb - 1);
    chestTouchBody(g, W, R, place);
  }
  function chestTouchBody(g, W, R, place) {
    const x0 = -W / 2, top = -CH.Hb;
    if (place === 0) {
      // a vine up the left corner, a little moss at the foot
      g.strokeStyle = '#2f5a34';
      g.lineWidth = 1.6;
      g.lineCap = 'round';
      g.beginPath();
      g.moveTo(x0 + 3, 1);
      g.quadraticCurveTo(x0 + 9, top + 12, x0 + 4, top + 1);
      g.stroke();
      g.fillStyle = '#4a7d4a';
      for (let k = 1; k <= 4; k++) {
        g.beginPath();
        g.ellipse(x0 + 5 + (k % 2 ? 2.5 : -1), 1 - k * 5, 2.4, 1.2, k % 2 ? 0.6 : -0.6, 0, TAU);
        g.fill();
      }
      g.lineCap = 'butt';
      softBlob(g, -x0 - 8, 0, 8, '#3f6b40', 0.7, 1.4, 0.5);
    } else if (place === 1) {
      // sand banked at the foot, glass splinters in it
      g.fillStyle = ha('#b48c54', 0.75);
      g.beginPath();
      g.moveTo(x0 - 4, 1.5);
      g.quadraticCurveTo(x0 + 6, -6, x0 + 18, 1.5);
      g.closePath();
      g.fill();
      g.beginPath();
      g.moveTo(-x0 - 14, 1.5);
      g.quadraticCurveTo(-x0 - 2, -4, -x0 + 5, 1.5);
      g.closePath();
      g.fill();
      for (let i = 0; i < 2; i++) {
        const sx = x0 + 4 + R() * (W - 8), sy = 1 + R() * 2;
        g.fillStyle = ha('#ffe7b0', 0.7);
        g.beginPath();
        g.moveTo(sx, sy);
        g.lineTo(sx + 1.5, sy - 4 - R() * 3);
        g.lineTo(sx + 3, sy);
        g.closePath();
        g.fill();
      }
    } else if (place === 2) {
      // a damp line and barnacle-like nuts grown on the lower corners
      g.fillStyle = 'rgba(0,0,0,0.25)';
      g.fillRect(x0, top + 13, W, CH.Hb - 13);
      g.fillStyle = ha('#b48cff', 0.12);
      g.fillRect(x0, top + 13, W, 1);
      for (const cx of [x0 + 4, -x0 - 4]) {
        for (let k = 0; k < 4; k++) hexNut(g, cx + (R() - 0.5) * 8, -2 - R() * 6, 1.4 + R() * 1.4, R(), '#3a3550');
      }
    } else if (place === 3) {
      // snow drifted against the foot
      g.fillStyle = ha('#9ea4a4', 0.85);
      g.beginPath();
      g.moveTo(x0 - 5, 1.5);
      g.quadraticCurveTo(x0 + 8, -7, x0 + 22, 1.5);
      g.closePath();
      g.fill();
      g.beginPath();
      g.moveTo(-x0 - 12, 1.5);
      g.quadraticCurveTo(-x0 - 1, -4, -x0 + 5, 1.5);
      g.closePath();
      g.fill();
      g.fillStyle = ha('#c6d6db', 0.5);
      g.fillRect(x0 + 8, -CH.Hb + 0.5, 1.2, 3);
      g.fillRect(-x0 - 12, -CH.Hb + 0.5, 1.2, 4);
    }
  }
  // lid angle with a small overshoot, nut turn and inside light, all from open 0..1
  function chestPose(o) {
    o = clamp(o || 0, 0, 1);
    const turn = clamp(o / 0.25, 0, 1);
    const p = clamp((o - 0.25) / 0.75, 0, 1);
    const k = 1.9, back = p >= 1 ? 1 : 1 + (k + 1) * Math.pow(p - 1, 3) + k * Math.pow(p - 1, 2);
    return { turn: (1 - Math.pow(1 - turn, 2)) * (Math.PI / 2), th: CH.MAX * back, light: o > 0.25 && o < 1 ? Math.sin(Math.PI * ((o - 0.25) / 0.75)) * (1 - p * 0.4) : 0 };
  }
  function paintChest(g, W, place, variant, th, inside) {
    const R = mulberry32(variant * 977 + place * 131 + 7);
    chestBody(g, W, R, place, inside);
    chestLid(g, W, th, R, place, 1);
  }
  const CHEST_M = 14, CHEST_TOP = 74;
  function chestPic(W, place, variant, open) {
    const key = W + '|' + place + '|' + variant + '|' + (open ? 1 : 0);
    let c = chestPics.get(key);
    if (c) return c;
    c = document.createElement('canvas');
    c.width = Math.ceil((W + CHEST_M * 2) * 2);
    c.height = Math.ceil((CHEST_TOP + CHEST_M) * 2);
    const g = c.getContext('2d');
    g.scale(2, 2);
    g.translate(W / 2 + CHEST_M, CHEST_TOP);
    paintChest(g, W, place, variant, open ? CH.MAX : 0, open);
    if (chestPics.size > 40) chestPics.delete(chestPics.keys().next().value);
    chestPics.set(key, c);
    return c;
  }
  function drawChest(ctx, v, t, near) {
    if (!v) return;
    t = t || 0;
    const x = +v.x || 0, y = +v.y || 0, o = clamp(+v.open || 0, 0, 1);
    const W = clamp(Math.round(+v.w || 54), 36, 90);
    const place = clamp((v.place | 0) || 0, 0, 3), variant = ((v.seed | 0) >>> 0) % 4;
    const pose = chestPose(o);
    ctx.save();
    ctx.translate(x, y);
    if (o <= 0 || o >= 1) {
      const c = chestPic(W, place, variant, o >= 1);
      ctx.drawImage(c, -W / 2 - CHEST_M, -CHEST_TOP, W + CHEST_M * 2, CHEST_TOP + CHEST_M);
    } else paintChest(ctx, W, place, variant, pose.th, true);
    // warm light from inside while it opens, gone by the end
    if (pose.light > 0.01) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      softBlob(ctx, 0, -CH.Hb - CH.D * 0.5, W * 0.55, '#ffcf8a', 0.55 * pose.light, 1, 0.45);
      softBlob(ctx, 0, -CH.Hb - CH.D - 10, W * 0.5, '#ffe2b0', 0.3 * pose.light, 0.8, 1.2);
      ctx.restore();
    }
    // the hex-nut lock: turns a quarter while it opens
    const ly = -CH.Hb + 10;
    ctx.save();
    ctx.translate(0, ly);
    ctx.rotate(pose.turn);
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    poly(ctx, 6, 6.6, Math.PI / 6, 0.6, 1);
    ctx.fill();
    const ng = ctx.createLinearGradient(-6, -6, 6, 6);
    ng.addColorStop(0, '#b3babd');
    ng.addColorStop(0.5, '#7d8589');
    ng.addColorStop(1, '#4a5054');
    ctx.fillStyle = ng;
    poly(ctx, 6, 6.2, Math.PI / 6);
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.6)';
    ctx.lineWidth = 0.8;
    ctx.stroke();
    ctx.fillStyle = '#23292b';
    ctx.beginPath();
    ctx.arc(0, 0, 2.6, 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#0b0d0e';
    ctx.fillRect(-0.7, -2.3, 1.4, 4.6); // key slot, so the quarter turn reads
    ctx.restore();
    // one small lamp above the lock: dim amber while locked, warm white when it can be opened, out once open
    if (o < 1) {
      const ready = !v.locked;
      const col = ready ? CHEST.ready : CHEST.lamp;
      const k = (ready ? 0.85 + 0.15 * Math.sin(t * 2.4) : 0.55) * (1 - o);
      ctx.fillStyle = mix('#3a2a14', col, k);
      ctx.fillRect(-2.5, -CH.Hb + 0.8, 5, 2.4);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      softBlob(ctx, 0, -CH.Hb + 2, ready ? 12 : 6, col, (ready ? 0.55 : 0.22) * k, 1.4, 0.8);
      if (ready) softBlob(ctx, 0, -CH.Hb + 9, 9, col, 0.12 * k, 1.2, 1); // just enough to catch the nut
      ctx.restore();
    }
    ctx.restore();
    if (near && o <= 0 && !v.locked) {
      ctx.save();
      ctx.strokeStyle = ha(CHEST.ready, 0.8);
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 4]);
      ctx.lineDashOffset = -t * 20;
      ctx.beginPath();
      ctx.ellipse(x, y + 1, W * 0.62 + Math.sin(t * 5), 11, 0, 0, TAU);
      ctx.stroke();
      ctx.restore();
    }
  }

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
    // for tools: how many rooms and block pictures are drawn ahead
    _artCache: () => ({ rooms: readyRooms.size, roomPx: readyPx, blocks: blockPics.size, blockPx: blockPicPx, warming: !!warmJob, life: life.actors.length }),
    renderRoom,
    drawBlock,
    drawDoorBarrier,
    drawPlayer,
    drawTrail,
    drawPickup,
    drawPedestal,
    drawChest,
    drawPortal,
    drawCursor,
    // the Cold Shift's work lamps, for light.js: where they hang, and where the swinging one is right now
    coldLamps,
    swingLamp: () => (life.ctx && life.lamp && life.ti === 3 ? life.lamp : null),
  };
})();
