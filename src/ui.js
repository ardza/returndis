/*
 * LOOPBORN — ui.js
 *
 * All 2D overlay drawing: in-game HUD, banners, title screen, loop terminal, pause,
 * death / win screens and the mouse cursor. Pure Canvas 2D, no DOM, no images.
 * Core owns all state and input; these functions only draw. Menu functions write
 * `item.rect = {x, y, w, h}` (logical px) back onto each menu item for hover / click.
 *
 *   G.ui.hud(ctx, v, t)
 *   G.ui.banner(ctx, title, sub, a)
 *   G.ui.title(ctx, t, menu)
 *   G.ui.terminal(ctx, t, menu, info)
 *   G.ui.pause(ctx, t, menu, info)
 *   G.ui.death(ctx, t, info)      info.elapsed (optional) = seconds since the screen opened
 *   G.ui.win(ctx, t, info)        info.elapsed (optional) = seconds since the screen opened
 *   G.ui.cursor(ctx, x, y, mode)  mode 'menu' | 'aim'
 *
 * `ctx` is already scaled to the 960x640 logical screen and NOT camera-translated.
 */
(() => {
  'use strict';
  const G = window.G;

  // ---------------------------------------------------------------- palette / fonts
  const FONT = '"Rajdhani", "Segoe UI", system-ui, sans-serif';
  const C = {
    p1: '#7ff7ff', p2: '#9dff7a', danger: '#ff4f7b', gold: '#ffd36b', graft: '#c38bff',
    vest: '#a9b8ff', heat: '#ffa24a', white: '#eef6ff', text: '#d6e4f0', dim: '#8ea3b8',
    faint: '#5b6c80', glass: rgbaD(0.72), glassHi: 'rgba(12,20,30,0.82)', ink: '#03060b',
  };
  const ROM = ['', 'I', 'II', 'III', 'IV', 'V'];
  const FLOWN = ['IDLE', 'KINDLED', 'ATTUNED', 'RESONANT', 'SURGING', 'APEX'];
  const VW = () => G.VW || 960;
  const VH = () => G.VH || 640;
  // Wide screens: menus keep a 960 layout and core shifts them by G.VX; their backgrounds reach EX() further on each side.
  // Cached wall pictures are made XM wider on each side once (the widest screen, 1138) and drawn shifted.
  const EX = () => Math.max(0, +G.VX || 0), XM = 89, WA = 960 + 2 * XM;
  const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
  const num = (v, d = 0) => (typeof v === 'number' && isFinite(v) ? v : d);
  const ease = (x) => 1 - Math.pow(1 - clamp(x), 3);

  function hexToRgb(hex) {
    let h = String(hex || '#ffffff').replace('#', '');
    if (h.length === 3) h = h.split('').map((c) => c + c).join('');
    const n = parseInt(h.slice(0, 6), 16) || 0;
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const rgbCache = {};
  function A(hex, a) {
    if (G.hexA && hex && hex[0] === '#') return G.hexA(hex, a);
    const c = rgbCache[hex] || (rgbCache[hex] = hexToRgb(hex));
    return `rgba(${c[0]},${c[1]},${c[2]},${a})`;
  }
  function mix(h1, h2, f) {
    const a = hexToRgb(h1), b = hexToRgb(h2);
    const r = (i) => Math.round(a[i] + (b[i] - a[i]) * clamp(f)).toString(16).padStart(2, '0');
    return '#' + r(0) + r(1) + r(2);
  }
  // deterministic PRNG for static decoration
  function rng(seed) {
    let s = seed >>> 0 || 1;
    return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  }
  const hash = (n) => {
    const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
    return x - Math.floor(x);
  };

  // ---------------------------------------------------------------- primitives
  function font(size, weight = 600) { return `${weight} ${size}px ${FONT}`; }
  function setLS(ctx, px) { if ('letterSpacing' in ctx) ctx.letterSpacing = px + 'px'; }
  function txt(ctx, s, x, y, size, col, align = 'left', weight = 600, ls = 0, base = 'alphabetic') {
    ctx.font = font(size, weight);
    ctx.fillStyle = col;
    ctx.textAlign = align;
    ctx.textBaseline = base;
    if (ls) setLS(ctx, ls);
    if (MENU && typeof col === 'string' && col[0] === '#' && lum(col) > 0.5) {
      ctx.shadowColor = 'rgba(12,7,2,0.75)'; ctx.shadowOffsetY = size >= 24 ? 2 : 1; ctx.shadowOffsetX = 0; ctx.shadowBlur = 0;
      ctx.fillText(s, x, y);
      ctx.shadowColor = 'transparent'; ctx.shadowOffsetY = 0;
    } else ctx.fillText(s, x, y);
    if (ls) setLS(ctx, 0);
  }
  function tw(ctx, s, size, weight = 600, ls = 0) {
    ctx.font = font(size, weight);
    if (ls) setLS(ctx, ls);
    const w = ctx.measureText(s).width;
    if (ls) setLS(ctx, 0);
    return w;
  }
  function fit(ctx, s, maxW, size, weight = 600, ls = 0) {
    s = String(s == null ? '' : s);
    if (tw(ctx, s, size, weight, ls) <= maxW) return s;
    while (s.length > 1 && tw(ctx, s + '…', size, weight, ls) > maxW) s = s.slice(0, -1);
    return s.replace(/\s+$/, '') + '…';
  }
  function wrap(ctx, s, maxW, size, weight = 500) {
    const words = String(s || '').split(/\s+/).filter(Boolean);
    const out = [];
    let line = '';
    for (const w of words) {
      const test = line ? line + ' ' + w : w;
      if (line && tw(ctx, test, size, weight) > maxW) { out.push(line); line = w; } else line = test;
    }
    if (line) out.push(line);
    return out;
  }
  function chamfer(ctx, x, y, w, h, c) {
    if (MENU) { rrect(ctx, x, y, w, h, Math.max(0, Math.min(c * 0.7, w / 2, h / 2))); return; }
    c = Math.min(c, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + c, y);
    ctx.lineTo(x + w, y);
    ctx.lineTo(x + w, y + h - c);
    ctx.lineTo(x + w - c, y + h);
    ctx.lineTo(x, y + h);
    ctx.lineTo(x, y + c);
    ctx.closePath();
  }
  function rrect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  // dark glass panel with thin accent line, angled corners and bright corner ticks
  function panel(ctx, x, y, w, h, acc, o = {}) {
    if (MENU) { plate(ctx, x, y, w, h, acc, o); return; }
    const c = o.c != null ? o.c : 10;
    ctx.save();
    chamfer(ctx, x, y, w, h, c);
    ctx.fillStyle = o.fill || C.glass;
    ctx.fill();
    if (o.sheen !== false) {
      const g = ctx.createLinearGradient(x, y, x, y + h);
      g.addColorStop(0, A(acc, 0.09));
      g.addColorStop(0.35, A(acc, 0.0));
      ctx.fillStyle = g;
      ctx.fill();
    }
    ctx.lineWidth = 1;
    ctx.strokeStyle = A(acc, o.edge != null ? o.edge : 0.32);
    ctx.stroke();
    // bright accents
    ctx.strokeStyle = A(acc, o.tick != null ? o.tick : 0.95);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x, y + c + 12); ctx.lineTo(x, y + c); ctx.lineTo(x + c, y); ctx.lineTo(x + c + 26, y);
    ctx.moveTo(x + w, y + h - c - 12); ctx.lineTo(x + w, y + h - c); ctx.lineTo(x + w - c, y + h); ctx.lineTo(x + w - c - 26, y + h);
    ctx.stroke();
    ctx.lineWidth = 1;
    ctx.strokeStyle = A(acc, 0.55);
    ctx.beginPath();
    ctx.moveTo(x + w - 8, y + 0.5); ctx.lineTo(x + w - 0.5, y + 0.5); ctx.lineTo(x + w - 0.5, y + 8);
    ctx.moveTo(x + 0.5, y + h - 8); ctx.lineTo(x + 0.5, y + h - 0.5); ctx.lineTo(x + 8, y + h - 0.5);
    ctx.stroke();
    ctx.restore();
  }
  function glowAt(ctx, col, x, y, r, a = 1) {
    if (!G.glow || r <= 0) return;
    const spr = G.glow(col, r);
    if (!spr) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha *= a;
    ctx.drawImage(spr, x - 3 * r, y - 3 * r, 6 * r, 6 * r);
    ctx.restore();
  }
  // generic horizontal meter
  function meter(ctx, x, y, w, h, f, col, o = {}) {
    f = clamp(f);
    ctx.save();
    ctx.fillStyle = o.back || 'rgba(255,255,255,0.07)';
    ctx.fillRect(x, y, w, h);
    if (f > 0) {
      const g = ctx.createLinearGradient(x, y, x, y + h);
      g.addColorStop(0, mix(col, '#ffffff', 0.45));
      g.addColorStop(0.5, col);
      g.addColorStop(1, A(col, 0.75));
      ctx.fillStyle = g;
      ctx.fillRect(x, y, w * f, h);
      if (o.glow) {
        ctx.shadowColor = col;
        ctx.shadowBlur = 8;
        ctx.fillRect(x + w * f - 1.5, y, 1.5, h);
        ctx.shadowBlur = 0;
      }
    }
    if (o.seg) {
      ctx.fillStyle = 'rgba(3,6,11,0.75)';
      for (let i = 1; i < o.seg; i++) ctx.fillRect(Math.round(x + (w * i) / o.seg), y, 1, h);
    }
    ctx.strokeStyle = o.edge || A(col, 0.35);
    ctx.lineWidth = 1;
    ctx.strokeRect(x - 0.5, y - 0.5, w + 1, h + 1);
    ctx.restore();
  }
  function keycap(ctx, x, y, label, size = 12, col = C.white, align = 'left') {
    const w = Math.max(size + 8, tw(ctx, label, size, 700) + 10);
    const h = size + 8;
    const kx = align === 'right' ? x - w : align === 'center' ? x - w / 2 : x;
    ctx.save();
    rrect(ctx, kx, y, w, h, 3);
    ctx.fillStyle = 'rgba(22,32,46,0.95)';
    ctx.fill();
    ctx.strokeStyle = A(col, 0.55);
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.fillRect(kx + 1, y + 1, w - 2, h / 2 - 1);
    txt(ctx, label, kx + w / 2, y + h / 2 + 0.5, size, col, 'center', 700, 0, 'middle');
    ctx.restore();
    return w;
  }

  // ---------------------------------------------------------------- glyphs
  function echoGlyph(ctx, x, y, s, col = C.gold) {
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(x, y - s); ctx.lineTo(x + s * 0.72, y); ctx.lineTo(x, y + s); ctx.lineTo(x - s * 0.72, y);
    ctx.closePath();
    ctx.fillStyle = A(col, 0.25);
    ctx.fill();
    ctx.strokeStyle = col;
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.fillStyle = '#fff6dc';
    ctx.beginPath();
    ctx.moveTo(x, y - s * 0.4); ctx.lineTo(x + s * 0.28, y); ctx.lineTo(x, y + s * 0.4); ctx.lineTo(x - s * 0.28, y);
    ctx.fill();
    ctx.restore();
  }
  function hexPath(ctx, x, y, r, rot = 0) {
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = rot + (i * Math.PI) / 3 - Math.PI / 2;
      i ? ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r) : ctx.moveTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
    }
    ctx.closePath();
  }
  function vestGlyph(ctx, x, y, s, col = C.vest) {
    ctx.save();
    hexPath(ctx, x, y, s);
    ctx.fillStyle = A(col, 0.2);
    ctx.fill();
    ctx.strokeStyle = col;
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, s * 0.32, 0, Math.PI * 2);
    ctx.fillStyle = '#eef0ff';
    ctx.fill();
    ctx.restore();
  }
  function reconGlyph(ctx, x, y, s, col = '#ff9fd8') {
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, s, 0, Math.PI * 2);
    ctx.fillStyle = A(col, 0.18);
    ctx.fill();
    ctx.strokeStyle = col;
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.fillStyle = '#ffe8f6';
    const k = s * 0.26;
    ctx.fillRect(x - k, y - s * 0.62, k * 2, s * 1.24);
    ctx.fillRect(x - s * 0.62, y - k, s * 1.24, k * 2);
    ctx.restore();
  }
  function chevron(ctx, x, y, w, h, filled, col) {
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + w * 0.45, y);
    ctx.lineTo(x + w, y + h / 2);
    ctx.lineTo(x + w * 0.45, y + h);
    ctx.lineTo(x, y + h);
    ctx.lineTo(x + w * 0.55, y + h / 2);
    ctx.closePath();
    if (filled) { ctx.fillStyle = col; ctx.fill(); } else { ctx.strokeStyle = A(col, 0.4); ctx.lineWidth = 1; ctx.stroke(); }
  }
  // icon for room types / item kinds; s = half size
  function roomIcon(ctx, type, x, y, s, col) {
    ctx.save();
    ctx.lineWidth = 1.3;
    ctx.strokeStyle = col;
    ctx.fillStyle = col;
    switch (type) {
      case 'start':
        ctx.beginPath(); ctx.arc(x, y, s * 0.7, 0.4, Math.PI * 2 - 0.2); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(x + s * 0.75, y - s * 0.05); ctx.lineTo(x + s * 0.4, y - s * 0.45); ctx.lineTo(x + s * 1.05, y - s * 0.45); ctx.fill();
        break;
      case 'treasure':
        ctx.beginPath(); ctx.moveTo(x, y - s); ctx.lineTo(x + s * 0.75, y); ctx.lineTo(x, y + s); ctx.lineTo(x - s * 0.75, y); ctx.closePath(); ctx.fill();
        break;
      case 'graft':
        ctx.beginPath(); ctx.moveTo(x, y - s); ctx.quadraticCurveTo(x + s, y + s * 0.1, x, y + s); ctx.quadraticCurveTo(x - s, y + s * 0.1, x, y - s); ctx.fill();
        ctx.fillStyle = C.ink; ctx.beginPath(); ctx.arc(x, y + s * 0.25, s * 0.28, 0, Math.PI * 2); ctx.fill();
        break;
      case 'shop':
        ctx.beginPath(); ctx.arc(x, y, s * 0.82, 0, Math.PI * 2); ctx.stroke();
        echoGlyph(ctx, x, y, s * 0.55, col);
        break;
      case 'malign':
        ctx.beginPath(); ctx.moveTo(x, y - s); ctx.lineTo(x + s, y + s * 0.8); ctx.lineTo(x - s, y + s * 0.8); ctx.closePath(); ctx.stroke();
        ctx.fillRect(x - 0.8, y - s * 0.35, 1.6, s * 0.65); ctx.fillRect(x - 0.8, y + s * 0.45, 1.6, 1.6);
        break;
      case 'boss':
        ctx.beginPath();
        for (let i = 0; i < 10; i++) {
          const a = (i * Math.PI) / 5 - Math.PI / 2, r = i % 2 ? s * 0.45 : s;
          i ? ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r) : ctx.moveTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
        }
        ctx.closePath(); ctx.fill();
        break;
      default: break;
    }
    ctx.restore();
  }
  const ROOMCOL = { start: C.p1, combat: C.dim, treasure: C.gold, graft: C.graft, shop: C.gold, malign: C.danger, boss: C.danger };

  // ---------------------------------------------------------------- HUD: mod icons
  function modsRow(ctx, mods, x, y, w, t, col) {
    const s = 13, gap = 2.5, room = (n) => n * (s + gap) - gap;
    let max = Math.min(mods.length, 10);
    if (max < mods.length || room(max) > w) {                     // leave space for "+n" and never run past the width it was given
      const lw = tw(ctx, '+' + mods.length, 11, 700, 0.5) + 4;
      max = Math.max(0, Math.min(max, Math.floor((w - lw + gap) / (s + gap))));
    }
    let mx = x;
    for (const m of mods.slice(0, max)) {
      if (!m) continue;
      const glitched = !!m.glitched;
      let ok = false;
      if (canIcon()) { try { G.art.modIcon(ctx, mx + s / 2, y + s / 2, s, m.id, { glitched, t, kind: glitched ? 'graft' : 'relic' }); ok = true; } catch (e) { ok = false; } }
      if (!ok) {
        chamfer(ctx, mx + 1, y + 1, s - 2, s - 2, 3);
        ctx.fillStyle = glitched ? A(GLITCH_V, 0.5) : A(col, 0.35);
        ctx.fill();
      }
      mx += s + gap;
    }
    if (mods.length > max) txt(ctx, '+' + (mods.length - max), mx + 1, y + s - 2.5, 11, C.text, 'left', 700, 0.5);
  }

  // ---------------------------------------------------------------- HUD: minimap
  function minimap(ctx, mm, coop, t) {
    const rooms = (mm && mm.rooms) || [];
    const vis = rooms.filter((r) => r.seen || r.visited || r.current);
    if (!vis.length) return;
    let gx0 = Infinity, gx1 = -Infinity, gy0 = Infinity, gy1 = -Infinity;
    for (const r of vis) { gx0 = Math.min(gx0, r.gx); gx1 = Math.max(gx1, r.gx); gy0 = Math.min(gy0, r.gy); gy1 = Math.max(gy1, r.gy); }
    const cols = gx1 - gx0 + 1, rows = gy1 - gy0 + 1;
    let px = 24, py = 18;
    const maxW = 128, maxH = 100;
    const sc = Math.min(1, maxW / (cols * px), maxH / (rows * py));
    px *= sc; py *= sc;
    const cw = px * 0.72, ch = py * 0.68;
    const pad = 8, head = 0;
    const w = Math.max(60, cols * px + pad * 2), h = head + pad - 2 + (rows - 1) * py + ch + pad;
    const x = VW() - 10 - w;
    const y = coop ? VH() - 10 - h : 10;
    ctx.save(); ctx.translate(x + w / 2, y + h / 2); ctx.scale((w + 60) / 520, (h + 60) / 520);
    ctx.fillStyle = shadeGrad(ctx); ctx.fillRect(-260, -260, 520, 520); ctx.restore();
    const ox = x + (w - cols * px) / 2 + (px - cw) / 2, oy = y + head + pad - 2;
    const key = (gx, gy) => gx + ',' + gy;
    const byPos = {};
    for (const r of vis) byPos[key(r.gx, r.gy)] = r;
    const cxOf = (r) => ox + (r.gx - gx0) * px + cw / 2;
    const cyOf = (r) => oy + (r.gy - gy0) * py + ch / 2;
    ctx.save();
    // connectors
    ctx.lineWidth = 2;
    const DIRS = { n: [0, -1], s: [0, 1], e: [1, 0], w: [-1, 0] };
    for (const r of vis) {
      const d = r.doors || {};
      for (const k in DIRS) {
        if (!d[k]) continue;
        const [dx, dy] = DIRS[k];
        const nb = byPos[key(r.gx + dx, r.gy + dy)];
        const x0 = cxOf(r) + dx * cw / 2, y0 = cyOf(r) + dy * ch / 2;
        if (nb) {
          if (k === 'w' || k === 'n') continue;
          const both = (r.visited || r.current) && (nb.visited || nb.current);
          ctx.strokeStyle = both ? 'rgba(241,229,211,0.5)' : 'rgba(241,229,211,0.2)';
          ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x0 + dx * (px - cw), y0 + dy * (py - ch)); ctx.stroke();
        } else {
          ctx.strokeStyle = 'rgba(241,229,211,0.2)';
          ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x0 + dx * (px - cw) * 0.45, y0 + dy * (py - ch) * 0.45); ctx.stroke();
        }
      }
    }
    // rooms
    for (const r of vis) {
      const rx = ox + (r.gx - gx0) * px, ry = oy + (r.gy - gy0) * py;
      const tc = ROOMCOL[r.type] || C.dim;
      rrect(ctx, rx, ry, cw, ch, 2);
      if (r.current) {
        ctx.fillStyle = 'rgba(241,229,211,0.85)'; ctx.fill();
      } else if (r.visited) {
        ctx.fillStyle = 'rgba(70,56,42,0.85)'; ctx.fill();
        ctx.strokeStyle = 'rgba(241,229,211,0.4)'; ctx.lineWidth = 1; ctx.stroke();
      } else {
        ctx.fillStyle = 'rgba(30,22,16,0.6)'; ctx.fill();
        ctx.strokeStyle = 'rgba(241,229,211,0.22)'; ctx.lineWidth = 1; ctx.stroke();
      }
      if (r.type && r.type !== 'combat') roomIcon(ctx, r.type, rx + cw / 2, ry + ch / 2, Math.min(cw, ch) * 0.3, r.current ? '#2a1e14' : r.visited ? tc : A(tc, 0.75));
      else if ((r.visited || r.current) && !r.cleared) { ctx.fillStyle = C.danger; ctx.fillRect(rx + cw / 2 - 1.5, ry + ch / 2 - 1.5, 3, 3); }
    }
    ctx.restore();
  }

  // ---------------------------------------------------------------- HUD (calm): close to the edges, no boxes, only what you need now
  // One soft shade behind each corner instead of frames. Health always; heat only when there is heat; gadgets only when you have one.
  const CALM = { shade: null };
  const HUD_W = 196;
  const HUD_BOTTOM = [0, 0];      // where each corner of the HUD ends (G.ui.hudBottom), so hints can sit below it
  function shadeGrad(ctx) {
    if (!CALM.shade) { const g = ctx.createRadialGradient(0, 0, 10, 0, 0, 260); g.addColorStop(0, 'rgba(12,8,5,0.62)'); g.addColorStop(1, 'rgba(12,8,5,0)'); CALM.shade = g; }
    return CALM.shade;
  }
  function hudShade(ctx, right) {
    ctx.save(); ctx.translate(right ? VW() : 0, 0); ctx.scale(right ? -1.15 : 1.15, 0.62); ctx.fillStyle = shadeGrad(ctx); ctx.fillRect(0, 0, 260, 260); ctx.restore();
  }
  const WARM = { text: '#f1e5d3', dim: '#b9a991', faint: '#8a7d6c', back: 'rgba(16,11,7,0.78)', line: 'rgba(255,236,210,0.22)', heat: '#ffa24a', gold: '#ffd36b' };
  function bar(ctx, x, y, w, h, f, col) {
    ctx.fillStyle = WARM.back; ctx.fillRect(x, y, w, h);
    if (f > 0) { ctx.fillStyle = col; ctx.fillRect(x, y, w * clamp(f), h); ctx.fillStyle = 'rgba(255,255,255,0.18)'; ctx.fillRect(x, y, w * clamp(f), 1); }
    ctx.strokeStyle = WARM.line; ctx.lineWidth = 1; ctx.strokeRect(x - 0.5, y - 0.5, w + 1, h + 1);
  }
  function calmPlayer(ctx, p, x, y, t, idx, coop) {
    const col = p.color || (idx ? C.p2 : C.p1), w = HUD_W;
    const hp = Math.max(0, num(p.hp)), maxHp = Math.max(1, num(p.maxHp, 100)), hf = hp / maxHp, low = hf < 0.3;
    ctx.save();
    // line 1: who, health number, flow
    let lx = x;
    if (coop) { txt(ctx, p.label || 'P' + (idx + 1), lx, y + 13, 13, col, 'left', 800, 1); lx += 26; }
    txt(ctx, String(Math.ceil(hp)), lx, y + 13, 16, low ? C.danger : WARM.text, 'left', 700);
    const fl = Math.max(0, Math.floor(num(p.flow))), fp = clamp(num(p.flowProg));
    for (let k = 0; k < 5; k++) {
      const cx = x + w - 5 - (4 - k) * 9, on = k < fl, part = k === fl ? fp : 0;
      ctx.strokeStyle = on ? WARM.gold : part > 0 ? A(WARM.gold, 0.25 + part * 0.5) : 'rgba(255,236,210,0.18)'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(cx - 3, y + 4); ctx.lineTo(cx + 1, y + 8.5); ctx.lineTo(cx - 3, y + 13); ctx.stroke();
    }
    // health bar (with the shield on the end)
    let by = y + 19;
    bar(ctx, x, by, w, 7, hf, low ? C.danger : col);
    if (p.shield) { ctx.strokeStyle = 'rgba(216,246,255,0.9)'; ctx.lineWidth = 1.5; ctx.strokeRect(x - 1.5, by - 1.5, w + 3, 10); }
    const gf = clamp(num(p.growth)); if (gf > 0) { ctx.fillStyle = A(mix(col, '#ffffff', 0.6), 0.8); ctx.fillRect(x, by + 8, w * gf, 1); }
    by += 11;
    // heat: only when there is some; the overheat window shows as the bright stretch
    const heat = clamp(num(p.heat)), oh = p.overheat, oc = num(p.overclockT) > 0;
    if (heat > 0.03 || oh || oc) {
      bar(ctx, x, by, w, 3, oh ? oh.prog : heat, oc ? WARM.gold : oh ? C.danger : WARM.heat);
      if (oh) { ctx.fillStyle = 'rgba(255,246,228,0.9)'; ctx.fillRect(x + w * clamp(num(oh.winA)), by - 1, Math.max(2, w * (clamp(num(oh.winB)) - clamp(num(oh.winA)))), 5); }
      by += 6;
    }
    // gun and its alt-fire (a small pie fills while the alt-fire recharges)
    const wp = p.weapon || {}, wy = by + 15;
    const mk = num(wp.grade) > 1 ? ' Mk ' + (ROM[num(wp.grade)] || wp.grade) : '', room = w * 0.62, wn = fit(ctx, String(wp.name || ''), room - tw(ctx, mk, 13, 700), 13, 700) + mk;      // the grade is never cut off
    txt(ctx, wn, x, wy, 13, WARM.text, 'left', 700);
    const af = clamp(num(p.altFrac)), ax = x + tw(ctx, wn, 13, 700) + 12;
    ctx.beginPath(); ctx.arc(ax, wy - 4.5, 5, 0, TAU); ctx.fillStyle = WARM.back; ctx.fill();
    ctx.beginPath(); ctx.moveTo(ax, wy - 4.5); ctx.arc(ax, wy - 4.5, 5, -Math.PI / 2, -Math.PI / 2 + TAU * af); ctx.closePath(); ctx.fillStyle = af >= 1 ? col : A(col, 0.5); ctx.fill();
    txt(ctx, fit(ctx, String(p.altName || ''), x + w - ax - 10, 12, 600), ax + 9, wy, 12, af >= 1 ? WARM.dim : WARM.faint, 'left', 600);
    by = wy + 6;
    // money, rebuilds and mods on one quiet line
    let mx = x;
    echoGlyph(ctx, mx + 5, by + 8, 4.5); const es = String(Math.floor(num(p.echoes)));
    txt(ctx, es, mx + 13, by + 12.5, 13, WARM.gold, 'left', 700); mx += 20 + tw(ctx, es, 13, 700);
    const rc = Math.floor(num(p.recon)); if (rc) { reconGlyph(ctx, mx + 5, by + 8, 4.5, '#ff9fd8'); txt(ctx, '×' + rc, mx + 12, by + 12.5, 12, '#ffc6e8', 'left', 700); mx += 34; }
    const mods = Array.isArray(p.mods) ? p.mods : [];
    if (mods.length) modsRow(ctx, mods, mx + 4, by + 2, w - (mx - x) - 4, t, col);
    by += 20;
    // gadgets: only the ones you carry, each with its D-pad direction
    const g = p.gadgets || [];
    if (g.some((q) => q && q.id) && !p.downed) {
      let gx = x;
      g.forEach((q, k) => {
        if (!q || !q.id) return;
        ctx.fillStyle = WARM.back; ctx.fillRect(gx, by, 24, 24); ctx.strokeStyle = WARM.line; ctx.strokeRect(gx - 0.5, by - 0.5, 25, 25);
        if (!icon(ctx, gx + 12, by + 12, 20, { kind: 'consumable', id: q.id }, t)) { ctx.fillStyle = q.color || WARM.gold; ctx.beginPath(); ctx.arc(gx + 12, by + 12, 5, 0, TAU); ctx.fill(); }
        ctx.save(); ctx.translate(gx + 12, by + 31); ctx.rotate(k * Math.PI / 2); ctx.fillStyle = k === g.findIndex((z) => z && z.id) ? WARM.gold : WARM.dim;
        ctx.beginPath(); ctx.moveTo(0, -3); ctx.lineTo(3, 2); ctx.lineTo(-3, 2); ctx.closePath(); ctx.fill(); ctx.restore();
        gx += 30;
      });
      by += 38;
    }
    // down: the bar becomes the repair meter
    if (p.downed && coop) {
      const rf = clamp(num(p.reviveFrac));
      txt(ctx, "YOU'RE DOWN", x, by + 12, 14, C.danger, 'left', 800, 2);
      bar(ctx, x, by + 18, w, 4, rf, WARM.text);
      txt(ctx, fit(ctx, rf > 0 ? 'Getting fixed  ' + Math.round(rf * 100) + '%' : 'Partner: hold ' + (p.reviveKey || 'Square') + ' to fix you', w, 12, 600), x, by + 36, 12, WARM.text, 'left', 600);
      by += 42;
    }
    ctx.restore();
    return by - y;
  }
  function faultList(ctx, faults, x, fy, right) {
    const fw = 214, ax = right ? x + fw - 4 : x + 4;
    txt(ctx, TERM('faults', 'Faults').toUpperCase(), ax, fy + 10, 11, C.danger, right ? 'right' : 'left', 700, 2);
    fy += 16;
    for (const f of faults.slice(0, 4)) {
      ctx.fillStyle = 'rgba(16,11,7,0.6)'; ctx.fillRect(x, fy, fw, 40);
      txt(ctx, fit(ctx, f.name, fw - 80, 13, 700), x + 10, fy + 16, 13, '#ffd0dc', 'left', 700);
      const n = Math.max(1, num(f.n, 1)), pr = num(f.prog);
      const isFrac = pr > 0 && pr < 1 && !Number.isInteger(pr);
      const done = isFrac ? pr * n : pr, fr = clamp(isFrac ? pr : pr / n);
      const unit = f.type === 'echoes' ? 'ECHOES' : f.type === 'rooms' ? 'ROOMS' : 'KILLS';
      txt(ctx, Math.floor(done) + '/' + n + ' ' + unit, x + fw - 10, fy + 16, 11, C.dim, 'right', 700, 0.5);
      txt(ctx, fit(ctx, f.desc, fw - 20, 11, 500), x + 10, fy + 29, 11, C.dim, 'left', 500);
      meter(ctx, x + 10, fy + 34, fw - 20, 3, fr, C.danger, { edge: 'rgba(0,0,0,0)' });
      fy += 46;
    }
    if (faults.length > 4) { txt(ctx, '+' + (faults.length - 4) + ' more', ax, fy + 10, 11, C.dim, right ? 'right' : 'left', 600); fy += 14; }
    return fy;
  }
  // ---------------------------------------------------------------- HUD main
  function hud(ctx, v, t) {
    if (!v) return;
    t = num(t);
    ctx.save();
    const players = v.players || [];
    const coop = !!v.coop || players.length > 1;
    hudShade(ctx, false); if (players[1]) hudShade(ctx, true);
    const hA = players[0] ? calmPlayer(ctx, players[0], 16, 12, t, 0, coop) : 0;
    const hB = players[1] ? calmPlayer(ctx, players[1], VW() - 16 - HUD_W, 12, t, 1, coop) : 0;
    HUD_BOTTOM[0] = 12 + hA; HUD_BOTTOM[1] = 12 + hB;

    // toast
    if (v.toast && v.toast.text && num(v.toast.a, 1) > 0) {
      ctx.save();
      ctx.globalAlpha = clamp(num(v.toast.a, 1));
      const tt = String(v.toast.text);
      const w2 = Math.min(520, tw(ctx, tt, 15, 700, 1) + 44);
      const ty = v.boss ? 50 : 66;
      ctx.fillStyle = 'rgba(16,11,7,0.8)'; ctx.beginPath(); rrect(ctx, (VW() - w2) / 2, ty, w2, 28, 4); ctx.fill();
      txt(ctx, fit(ctx, tt, w2 - 30, 15, 700, 1), VW() / 2, ty + 19, 15, '#fff3d0', 'center', 700, 1);
      ctx.restore();
    }

    // faults: each player's own list under their own corner (core sends one list, P1's first)
    const faults = v.faults || [];
    if (faults.length) {
      const gp = G.players || [], n0 = coop && gp[0] && Array.isArray(gp[0].faults) ? gp[0].faults.length : faults.length;
      const lists = coop ? [faults.slice(0, n0), faults.slice(n0)] : [faults];
      lists.forEach((fl, k) => { if (fl.length) HUD_BOTTOM[k] = faultList(ctx, fl, k ? VW() - 12 - 214 : 12, HUD_BOTTOM[k] + 4, k === 1); });
    }

    minimap(ctx, v.minimap, coop, t);

    // boss bar: top middle, between the two HUD corners, slim and quiet (the bottom of the screen stays clear for the fight)
    const b = v.boss;
    if (b) {
      const f = clamp(num(b.frac)), bw = 420, bx = Math.round((VW() - bw) / 2), by = 30;
      const nm = fit(ctx, (b.name || '').toUpperCase(), bw, 12, 700, 3), nw = tw(ctx, nm, 12, 700, 3) + 20;
      ctx.fillStyle = 'rgba(16,11,7,0.62)'; ctx.beginPath(); rrect(ctx, (VW() - nw) / 2, by - 21, nw, 18, 3); ctx.fill();      // keeps the name readable over the fight
      txt(ctx, nm, VW() / 2, by - 7, 12, '#f1e5d3', 'center', 700, 3);
      ctx.fillStyle = 'rgba(16,11,7,0.78)'; ctx.fillRect(bx - 2, by - 2, bw + 4, 8);
      ctx.fillStyle = C.danger; ctx.fillRect(bx, by, Math.round(bw * f), 4);
      ctx.fillStyle = 'rgba(255,255,255,0.16)'; ctx.fillRect(bx, by, Math.round(bw * f), 1);
      for (const q of [2 / 3, 1 / 3]) {                                         // phase marks
        const nx = Math.round(bx + bw * q);
        ctx.fillStyle = f < q ? 'rgba(255,236,210,0.3)' : 'rgba(255,236,210,0.85)'; ctx.fillRect(nx - 1, by - 4, 2, 12);
      }
    }

    // interaction prompt
    const prs = Array.isArray(v.prompts) ? v.prompts : v.prompt ? [v.prompt] : [];
    // The cards stay low (the radio steps aside while one is open), but never on top of the item and its price:
    // below it when there is room, else above it.
    const cam = G.cam || { x: 0, y: 0 }, near = (G.players || []).filter((q) => q && q.near && !q.downed);
    const iy = near.length ? Math.max(...near.map((q) => num(q.near.y) - num(cam.y))) : null;
    const place = (h) => {
      const b = VH() - 76;
      if (iy == null || iy + 48 <= b - h) return b;
      const lo = iy + 48 + h + 6; if (lo <= VH() - 10) return lo;
      return iy - 64 - h >= 96 ? iy - 64 : b;
    };
    if (prs.length > 1) prs.slice(0, 2).forEach((pr, i) => drawPrompt(ctx, pr, t, VW() / 2 + (i ? 225 : -225), place));   // both players are shopping
    else if (prs[0]) drawPrompt(ctx, prs[0], t, undefined, place);
    ctx.restore();
  }

  // ---------------------------------------------------------------- item lookup (by id, else by name)
  const TERM = (k, d) => (G.TERMS && G.TERMS[k]) || d;
  const GLITCH_V = '#b45cff', GLITCH_A = '#c8ff3c', UP_C = '#7dff8a';
  function findByName(name) {
    if (!name) return null;
    const n = String(name).toLowerCase();
    const tables = [['relic', G.RELICS], ['graft', G.GRAFTS], ['consumable', G.CONSUMABLES]];
    for (const [kind, tb] of tables) {
      if (!tb) continue;
      for (const id in tb) { const nm = tb[id] && tb[id].name; if (nm && (n === nm.toLowerCase() || n.startsWith(nm.toLowerCase() + ' ('))) return { kind, id }; }
    }
    return null;
  }
  function resolveItem(o) {
    if (!o) return null;
    if (o.id && (o.kind || (G.GRAFTS && G.GRAFTS[o.id]) || (G.RELICS && G.RELICS[o.id]) || (G.CONSUMABLES && G.CONSUMABLES[o.id]))) {
      const kind = o.kind || (G.GRAFTS && G.GRAFTS[o.id] ? 'graft' : G.CONSUMABLES && G.CONSUMABLES[o.id] ? 'consumable' : 'relic');
      return { kind, id: o.id };
    }
    return findByName(o.name || o.title);
  }
  const canIcon = () => !!(G.art && G.art.modIcon);
  function icon(ctx, x, y, size, ref, t) {
    if (!ref || !canIcon()) return false;
    if (ref.kind === 'weapon') { try { G.art.drawGun(ctx, ref.id, x, y, size / 28, -0.3, t); return true; } catch (e) { return false; } }
    try { G.art.modIcon(ctx, x, y, size, ref.id, { kind: ref.kind, glitched: ref.kind === 'graft', t }); return true; } catch (e) { return false; }
  }
  // subtle glitch treatment for a glitched-mod card
  function glitchCard(ctx, x, y, w, h, t) {
    const seed = Math.floor(t * 7);
    ctx.save();
    chamfer(ctx, x, y, w, h, 10); ctx.clip();
    ctx.fillStyle = 'rgba(200,255,60,0.035)';
    for (let yy = y + ((t * 30) % 4); yy < y + h; yy += 4) ctx.fillRect(x, yy, w, 1);
    if (hash(seed * 1.3) > 0.55) {
      const sy = y + hash(seed * 2.1) * h;
      ctx.fillStyle = A(GLITCH_V, 0.22); ctx.fillRect(x, sy, w, 2 + hash(seed) * 3);
      ctx.fillStyle = A(GLITCH_A, 0.25); ctx.fillRect(x + hash(seed * 4.4) * w * 0.7, sy + 4, 30 + hash(seed * 5.5) * 60, 1);
    }
    ctx.restore();
    // offset edge ghosts
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    chamfer(ctx, x - 1.5, y, w, h, 10); ctx.strokeStyle = 'rgba(255,42,109,0.35)'; ctx.lineWidth = 1; ctx.stroke();
    chamfer(ctx, x + 1.5, y, w, h, 10); ctx.strokeStyle = 'rgba(34,230,255,0.3)'; ctx.stroke();
    ctx.restore();
  }
  function lineStyle(l, glitched) {
    const m = /^\s*([+\-−])\s*(.*)$/.exec(l), sign = /^\s*[+\-−]\d/.test(l) ? l.trim()[0] : '';      // '+1 projectile' keeps its plus
    if (m && glitched) return m[1] === '+' ? ['▲ ' + sign + m[2], UP_C] : ['▼ ' + sign + m[2], C.danger];
    return [l, C.text];
  }
  function drawPrompt(ctx, pr, t, cxOpt, bottomOpt) {
    const gun = pr.kind === 'weapon' && G.art && G.art.drawGun && (G.WEAPONS || {})[pr.id];
    const ref = gun ? { kind: 'weapon', id: pr.id } : resolveItem(Object.assign({ name: pr.title }, pr));
    const hasIcon = !!ref && canIcon();
    const glitched = ref && ref.kind === 'graft';
    const w = hasIcon ? 430 : 380;
    const tx0 = hasIcon ? 92 : 16;
    const lines = [];
    for (const l of pr.lines || []) {
      const [s0, c0] = lineStyle(l, glitched);
      for (const q of wrap(ctx, s0, w - tx0 - 16, 13, 500)) lines.push([q, c0]);
    }
    const shown = lines.slice(0, 5);
    const mal = !!pr.malign;
    const tagH = hasIcon ? 14 : 0;
    const h = Math.max(64 + tagH + shown.length * 17, hasIcon ? 108 : 0) + (mal ? 22 : 0);
    const cxp = cxOpt != null ? cxOpt : VW() / 2;
    const x = cxp - w / 2, y = (typeof bottomOpt === 'function' ? bottomOpt(h) : bottomOpt != null ? bottomOpt : VH() - 76) - h;
    const roleCol = ref && G.art && G.art.modRoleColor && ref.kind === 'relic' ? G.art.modRoleColor(ref.id) : null;
    const acc = mal ? C.danger : gun ? gun.color || C.p1 : glitched ? GLITCH_V : ref && ref.kind === 'consumable' ? (((G.CONSUMABLES || {})[ref.id] || {}).color || C.p1) : roleCol || C.p1;
    ctx.save();
    panel(ctx, x, y, w, h, acc, { fill: glitched ? 'rgba(14,6,22,0.86)' : C.glassHi, c: 10 });
    if (glitched) glitchCard(ctx, x, y, w, h, t);
    let cy = y + 24;
    if (mal) {
      ctx.save();
      ctx.beginPath(); ctx.rect(x + 1, y + 1, w - 2, 18); ctx.clip();
      ctx.fillStyle = A(C.danger, 0.18);
      ctx.fillRect(x, y, w, 18);
      ctx.strokeStyle = A(C.danger, 0.35); ctx.lineWidth = 4;
      for (let sx = -20 + ((t * 20) % 14); sx < w + 20; sx += 14) { ctx.beginPath(); ctx.moveTo(x + sx, y + 20); ctx.lineTo(x + sx + 12, y); ctx.stroke(); }
      ctx.restore();
      txt(ctx, '⚠ ' + TERM('malign', 'Corrupted').toUpperCase() + ' — MAY CARRY A ' + TERM('fault', 'Fault').toUpperCase(), x + w / 2, y + 14, 11, '#ffd0dc', 'center', 700, 2);
      cy += 20;
    }
    if (hasIcon) {
      const iy = cy - 12 + 42;
      // icon bay
      chamfer(ctx, x + 14, iy - 36, 70, 72, 8);
      ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.fill();
      ctx.strokeStyle = A(acc, 0.35); ctx.lineWidth = 1; ctx.stroke();
      glowAt(ctx, glitched ? '#ff3df0' : acc, x + 49, iy, 16, 0.25);
      icon(ctx, x + 49, iy, 56, ref, t);
      const kindLabel = ref.kind === 'graft' ? TERM('graft', 'Glitched Mod') : ref.kind === 'consumable' ? 'Gadget' : gun ? 'Gun' : TERM('relic', 'Mod');
      const role = ref.kind === 'relic' && G.art.modRole ? '  ·  ' + G.art.modRole(ref.id).toUpperCase() : '';
      txt(ctx, kindLabel.toUpperCase() + role, x + tx0, cy - 4, 11, glitched ? GLITCH_A : acc, 'left', 700, 2.5);
      cy += tagH;
    }
    if (pr.who) { chamfer(ctx, x + w - 38, y + (mal ? 26 : 9), 26, 15, 4); ctx.fillStyle = pr.color || C.p1; ctx.fill(); txt(ctx, pr.who, x + w - 25, y + (mal ? 37.5 : 20.5), 11, C.ink, 'center', 700); }
    // title (with RGB ghosts when glitched)
    const title = fit(ctx, String(pr.title || '').replace(/\s*\((glitched mod|graft)\)\s*$/i, ''), w - tx0 - 16, 19, 700, 1);
    if (glitched) {
      ctx.save(); ctx.globalCompositeOperation = 'lighter';
      const jd = hash(Math.floor(t * 9)) > 0.8 ? 2.5 : 1;
      txt(ctx, title, x + tx0 - jd, cy, 19, 'rgba(255,42,109,0.45)', 'left', 700, 1);
      txt(ctx, title, x + tx0 + jd, cy, 19, 'rgba(34,230,255,0.4)', 'left', 700, 1);
      ctx.restore();
    }
    txt(ctx, title, x + tx0, cy, 19, mal ? '#ffd0dc' : glitched ? '#f1e4ff' : C.white, 'left', 700, 1);
    cy += 18;
    for (const [l, c0] of shown) { txt(ctx, l, x + tx0, cy, 13, c0, 'left', c0 === C.text ? 500 : 600); cy += 17; }
    // footer
    const fy = y + h - 28;
    ctx.fillStyle = A(acc, 0.15);
    ctx.fillRect(x + tx0 - 4, fy - 4, w - tx0 - 8, 1);
    const price = num(pr.price);
    let kx = x + tx0;
    const kw = keycap(ctx, kx, fy + 1, String(pr.key || 'F'), 12, mal ? C.danger : glitched ? GLITCH_A : C.p1);
    kx += kw + 8;
    txt(ctx, pr.verb ? pr.verb : price > 0 ? 'PURCHASE' : mal || glitched ? 'INSTALL' : gun ? 'SWAP' : ref && ref.kind === 'consumable' ? 'TAKE' : ref ? 'INSTALL' : 'TAKE', kx, fy + 15, 12, C.text, 'left', 700, 2);
    if (pr.hint && !(price > 0)) txt(ctx, pr.hint, kx + tw(ctx, mal || glitched ? 'INSTALL' : gun ? 'SWAP' : ref && ref.kind === 'consumable' ? 'TAKE' : 'INSTALL', 12, 700, 2) + 8, fy + 15, 13, C.dim, 'left', 500);
    if (price > 0) {
      const ok = pr.canAfford !== false;
      const pc = ok ? C.gold : C.danger;
      const ps = String(price);
      txt(ctx, ps, x + w - 16, fy + 16, 16, pc, 'right', 700);
      echoGlyph(ctx, x + w - 24 - tw(ctx, ps, 16, 700), fy + 10, 6, pc);
      if (!ok) txt(ctx, 'NOT ENOUGH ' + TERM('money', 'echoes').toUpperCase(), x + w - 38 - tw(ctx, ps, 16, 700), fy + 15, 11, C.danger, 'right', 700, 1);
    }
    ctx.restore();
  }

  // ---------------------------------------------------------------- banner
  // Big words across the middle (floor start, someone down, the boss): a warm band, plain type, no glow.
  let BAND = null;
  function banner(ctx, title, sub, a) {
    a = clamp(num(a, 1));
    if (a <= 0 || !title) return;
    const W = VW(), y = VH() * 0.34;
    ctx.save();
    ctx.globalAlpha = a;
    if (!BAND) { BAND = ctx.createLinearGradient(0, 0, W, 0); BAND.addColorStop(0, 'rgba(16,11,7,0)'); BAND.addColorStop(0.28, 'rgba(16,11,7,0.6)'); BAND.addColorStop(0.72, 'rgba(16,11,7,0.6)'); BAND.addColorStop(1, 'rgba(16,11,7,0)'); }
    // the words stay between the two HUD columns (fault lists, hints): the title shrinks, the line under it wraps
    const MW = 440, T = String(title).toUpperCase();
    let size = 38, ls = 8;
    while (size > 20 && tw(ctx, T, size, 700, ls) > MW) { size -= 2; ls = Math.max(3, ls - 0.5); }
    const sl = sub ? wrap(ctx, String(sub).toUpperCase(), MW, 13, 600).slice(0, 3) : [];
    ctx.fillStyle = BAND;
    ctx.fillRect(0, y - 44, W, 68 + (sl.length ? 16 + sl.length * 17 : 0));
    txt(ctx, fit(ctx, T, MW, size, 700, ls), W / 2, y + 6, size, '#f1e5d3', 'center', 700, ls);
    sl.forEach((l, k) => txt(ctx, l, W / 2, y + 30 + k * 17, 13, '#c9a978', 'center', 600, 0));
    ctx.restore();
  }

  // ---------------------------------------------------------------- backgrounds
  const STARS = (() => {
    const r = rng(7331), out = [];
    for (let i = 0; i < 170; i++) out.push({ x: r() * 960, y: r() * 560, z: 0.2 + r() * 0.8, s: r() * 6.28, b: r() });
    return out;
  })();
  const ORBS = (() => {
    const r = rng(99), cols = [C.p1, C.graft, '#4f9bff', C.p2, '#ff6fb0'];
    const out = [];
    for (let i = 0; i < 9; i++) out.push({ x: r() * 960, y: 60 + r() * 420, r: 30 + r() * 70, c: cols[i % cols.length], sp: 0.05 + r() * 0.12, ph: r() * 6.28, a: 0.06 + r() * 0.09 });
    return out;
  })();
  function stars(ctx, t, drift) {
    if (MENU) return;
    for (const s of STARS) {
      const x = (((s.x - t * drift * s.z * 6) % 960) + 960) % 960;
      const tw2 = 0.45 + 0.55 * Math.abs(Math.sin(t * (0.6 + s.b) + s.s));
      ctx.fillStyle = `rgba(${200 + 55 * s.b | 0},${230},255,${(0.25 + 0.6 * s.z) * tw2})`;
      const sz = s.z > 0.85 ? 2 : s.z > 0.5 ? 1.4 : 1;
      ctx.fillRect(x, s.y, sz, sz);
    }
  }
  function orbs(ctx, t, k = 1) {
    if (MENU) return;
    for (const o of ORBS) {
      const x = o.x + Math.sin(t * o.sp + o.ph) * 60, y = o.y + Math.cos(t * o.sp * 0.8 + o.ph) * 30;
      glowAt(ctx, o.c, x, y, o.r * 0.5, o.a * k * 1.6);
    }
  }
  function scanlines(ctx, a = 0.06) {
    if (MENU) return;
    ctx.fillStyle = `rgba(0,0,0,${a})`;
    for (let y = 0; y < VH(); y += 3) ctx.fillRect(-EX(), y, VW() + 2 * EX(), 1);
  }
  function vignette(ctx, a = 0.65) {
    if (MENU) return;
    const g = ctx.createRadialGradient(VW() / 2, VH() / 2, VH() * 0.3, VW() / 2, VH() / 2, VH() * 0.95);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, `rgba(0,0,0,${a})`);
    ctx.fillStyle = g;
    ctx.fillRect(-EX(), 0, VW() + 2 * EX(), VH());
  }
  function skyBase(ctx, top = '#02040a', bot = '#0a1a2a') {
    if (MENU) { backdrop(ctx, curT); return; }
    const g = ctx.createLinearGradient(0, 0, 0, VH());
    g.addColorStop(0, top);
    g.addColorStop(1, bot);
    ctx.fillStyle = g;
    ctx.fillRect(-EX(), 0, VW() + 2 * EX(), VH());
  }
  function planet(ctx, t) {
    if (MENU) return;
    const W = VW(), H = VH();
    const cx = W / 2 + Math.sin(t * 0.05) * 20, cy = H + 980, R = 1060;
    // atmosphere
    const ag = ctx.createRadialGradient(cx, cy, R - 10, cx, cy, R + 120);
    ag.addColorStop(0, rgbaC(0.35));
    ag.addColorStop(0.15, 'rgba(70,160,255,0.16)');
    ag.addColorStop(1, 'rgba(40,80,160,0)');
    ctx.fillStyle = ag;
    ctx.beginPath(); ctx.arc(cx, cy, R + 120, 0, Math.PI * 2); ctx.fill();
    const pg = ctx.createLinearGradient(0, cy - R, 0, cy - R + 140);
    pg.addColorStop(0, '#0e2a3a');
    pg.addColorStop(0.3, '#061019');
    pg.addColorStop(1, '#020509');
    ctx.fillStyle = pg;
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill();
    // surface bands
    ctx.save();
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.clip();
    ctx.strokeStyle = rgbaC(0.06);
    ctx.lineWidth = 1;
    for (let i = 1; i < 7; i++) { ctx.beginPath(); ctx.arc(cx, cy, R - i * i * 4, Math.PI * 1.2, Math.PI * 1.8); ctx.stroke(); }
    ctx.restore();
    ctx.strokeStyle = 'rgba(190,252,255,0.85)';
    ctx.lineWidth = 1.5;
    ctx.shadowColor = C.p1; ctx.shadowBlur = 16;
    ctx.beginPath(); ctx.arc(cx, cy, R, Math.PI * 1.25, Math.PI * 1.75); ctx.stroke();
    ctx.shadowBlur = 0;
  }
  // the orbital "loop" ring with a travelling spark (time loop motif)
  function orbitRing(ctx, cx, cy, rx, ry, rot, t, col, a = 1) {
    if (MENU) return;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rot);
    ctx.strokeStyle = A(col, 0.14 * a);
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = A(col, 0.07 * a);
    ctx.beginPath(); ctx.ellipse(0, 0, rx + 8, ry + 3, 0, 0, Math.PI * 2); ctx.stroke();
    const ang = t * 0.5;
    for (let i = 0; i < 26; i++) {
      const aa = ang - i * 0.03;
      const x = Math.cos(aa) * rx, y = Math.sin(aa) * ry;
      ctx.fillStyle = A(col, (1 - i / 26) * 0.8 * a);
      const s = 2.6 * (1 - i / 30);
      ctx.fillRect(x - s / 2, y - s / 2, s, s);
    }
    ctx.restore();
    const hx = cx + Math.cos(rot) * Math.cos(ang) * rx - Math.sin(rot) * Math.sin(ang) * ry;
    const hy = cy + Math.sin(rot) * Math.cos(ang) * rx + Math.cos(rot) * Math.sin(ang) * ry;
    glowAt(ctx, col, hx, hy, 6, a);
  }
  function hexGrid(ctx, t, a = 0.05) {
    if (MENU) return;
    ctx.save();
    ctx.strokeStyle = `rgba(127,247,255,${a})`;
    ctx.lineWidth = 1;
    const r = 22, dx = r * Math.sqrt(3), dy = r * 1.5;
    const off = (t * 4) % dy;
    for (let row = -1; row < VH() / dy + 2; row++) {
      for (let col = -1; col < VW() / dx + 2; col++) {
        const x = col * dx + (row % 2 ? dx / 2 : 0), y = row * dy - off;
        hexPath(ctx, x, y, r - 2, Math.PI / 6 * 0);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  // ================================================================ WORKSHOP THEME (all menu screens)
  // Menus are drawn as a warm robot workshop: riveted steel plates, a pegboard of tools, a swinging work lamp,
  // turning gears and the odd shower of sparks. The in-play HUD keeps the original look.
  // While a menu screen draws, MENU is true and C holds the SHOP palette; shared helpers (panel, chamfer,
  // skyBase, menuRow, bigButton, smallButton, drawFigure ...) switch to the workshop style.
  const TAU = Math.PI * 2;
  var MENU = false, curT = 0; // var: read by hoisted helpers
  const NEON = Object.assign({}, C);
  const SHOP = {
    p1: '#ffb547', gold: '#ffd36b', white: '#fff7ea', text: '#f1e5d3', dim: '#cdbda5', faint: '#94877a', ink: '#1c130a',
    glass: 'rgba(44,40,37,0.94)', glassHi: 'rgba(56,51,47,0.96)', danger: '#ff6a55', vest: '#b8c4ff', heat: '#ffa24a', graft: '#c99dff',
  };
  const STEEL = { dark: '#17120e', plate: '#3b3734', amber: '#ffb547', amber2: '#e8892a', copper: '#d9823e', wood: '#8c5a32' };
  function themed(fn) {
    return function () {
      const prev = MENU;
      if (typeof arguments[1] === 'number') curT = arguments[1];
      if (!prev) { MENU = true; Object.assign(C, SHOP); }
      try { return fn.apply(null, arguments); } finally { if (!prev) { MENU = false; Object.assign(C, NEON); } }
    };
  }
  function mkCanvas(w, h) {
    if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
    const c = document.createElement('canvas'); c.width = w; c.height = h; return c;
  }
  // colours that were hard-wired to the neon look: amber / warm steel while a menu draws
  function rgbaC(a) { return MENU ? `rgba(255,181,71,${a})` : `rgba(127,247,255,${a})`; }
  function rgbaD(a) { return MENU ? `rgba(40,35,31,${Math.max(a, 0.92)})` : `rgba(6,10,16,${a})`; }
  const lum = (hex) => { const c = hexToRgb(hex); return (0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]) / 255; };

  // brushed steel + scratches, tiled
  let TEX = null;
  function steelTex() {
    if (TEX) return TEX;
    const c = mkCanvas(256, 256), g = c.getContext('2d'), r = rng(4242);
    for (let i = 0; i < 240; i++) {
      g.fillStyle = r() < 0.5 ? `rgba(255,245,230,${0.015 + r() * 0.035})` : `rgba(0,0,0,${0.02 + r() * 0.05})`;
      g.fillRect(0, Math.floor(r() * 256), 256, 1);
    }
    g.lineCap = 'round';
    for (let i = 0; i < 40; i++) {
      const x = 10 + r() * 236, y = 10 + r() * 236, a = r() * Math.PI, l = 5 + r() * 22;
      g.strokeStyle = r() < 0.6 ? `rgba(255,250,240,${0.05 + r() * 0.09})` : `rgba(0,0,0,${0.08 + r() * 0.1})`;
      g.lineWidth = 0.5 + r() * 0.6;
      g.beginPath(); g.moveTo(x, y);
      g.quadraticCurveTo(x + Math.cos(a) * l * 0.5 + (r() - 0.5) * 4, y + Math.sin(a) * l * 0.5, x + Math.cos(a) * l, y + Math.sin(a) * l);
      g.stroke();
    }
    TEX = c; return c;
  }
  const patCache = new WeakMap();
  function steelPattern(ctx) {
    let p = patCache.get(ctx);
    if (!p) { p = ctx.createPattern(steelTex(), 'repeat'); patCache.set(ctx, p); }
    return p;
  }
  function rivet(ctx, x, y, r = 3) {
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.beginPath(); ctx.arc(x + 0.7, y + 1, r, 0, TAU); ctx.fill();
    const g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r);
    g.addColorStop(0, '#f6f0e6'); g.addColorStop(0.45, '#a8a095'); g.addColorStop(1, '#4a433d');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
  }
  // a hex bolt head on a washer, seen from above
  function bolt(ctx, x, y, r, rot = 0, tone = '#c9c3ba') {
    ctx.save();
    ctx.beginPath(); ctx.arc(x + 0.8, y + 1.2, r * 1.3, 0, TAU); ctx.fillStyle = 'rgba(0,0,0,0.4)'; ctx.fill();
    ctx.beginPath(); ctx.arc(x, y, r * 1.28, 0, TAU);
    ctx.fillStyle = '#77706a'; ctx.fill(); ctx.strokeStyle = STEEL.dark; ctx.lineWidth = 1.2; ctx.stroke();
    ctx.translate(x, y); ctx.rotate(rot);
    hexPath(ctx, 0, 0, r, Math.PI / 6);
    const g = ctx.createLinearGradient(-r, -r, r, r);
    g.addColorStop(0, '#ffffff'); g.addColorStop(0.45, tone); g.addColorStop(1, '#5d5750');
    ctx.fillStyle = g; ctx.fill();
    ctx.strokeStyle = STEEL.dark; ctx.lineWidth = 1.3; ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 0, r * 0.6, 0, TAU);
    ctx.strokeStyle = 'rgba(255,255,255,0.45)'; ctx.lineWidth = 1; ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 0, r * 0.6, 0.6, 2.6);
    ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.stroke();
    ctx.restore();
  }
  function boltHole(ctx, x, y, r) {
    ctx.beginPath(); ctx.arc(x, y, r, 0, TAU);
    ctx.fillStyle = '#16110d'; ctx.fill();
    ctx.strokeStyle = 'rgba(255,240,220,0.18)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(x, y, r, 0.3, 2.8); ctx.stroke();
  }
  // the selected row's bolt screws itself in: spins down and settles over ~0.45 s, with a tiny spark
  const screw = { key: null, t0: 0 };
  function screwBolt(ctx, key, x, y, r, t) {
    if (screw.key !== key) { screw.key = key; screw.t0 = t; }
    // the chosen button's bolt turns home a sixth of a turn, once, and stays
    const age = stillNow() ? 9 : Math.max(0, t - screw.t0), e = ease(clamp(age / 0.3));
    bolt(ctx, x, y, r, (1 - e) * (Math.PI / 3));
  }
  // riveted steel plate (the workshop version of panel)
  function plate(ctx, x, y, w, h, acc, o = {}) {
    const r = o.r != null ? o.r : Math.min(9, w / 4, h / 4);
    ctx.save();
    if (!o.flat) { ctx.shadowColor = 'rgba(12,7,2,0.5)'; ctx.shadowBlur = 12; ctx.shadowOffsetY = 5; }
    rrect(ctx, x, y, w, h, r);
    const base = o.tone || STEEL.plate;
    const g = ctx.createLinearGradient(x, y, x, y + h);
    g.addColorStop(0, mix(base, '#ffffff', 0.07)); g.addColorStop(1, mix(base, '#000000', 0.2));
    ctx.fillStyle = g; ctx.fill();
    ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
    ctx.save(); ctx.clip(); ctx.fillStyle = steelPattern(ctx); ctx.fillRect(x, y, w, h); ctx.restore();
    rrect(ctx, x + 1.5, y + 1.5, w - 3, h - 3, Math.max(0, r - 1.5));
    ctx.strokeStyle = 'rgba(255,240,220,0.13)'; ctx.lineWidth = 1.5; ctx.stroke();
    rrect(ctx, x, y, w, h, r);
    ctx.strokeStyle = STEEL.dark; ctx.lineWidth = 2; ctx.stroke();
    if (acc && o.stripe !== false && w > 90 && h > 30) {
      rrect(ctx, x + 22, y - 2.5, Math.min(64, w * 0.28), 5, 2.5);
      ctx.fillStyle = acc; ctx.fill(); ctx.strokeStyle = STEEL.dark; ctx.lineWidth = 1; ctx.stroke();
    }
    if (o.rivets !== false && w >= 70 && h >= 44) {
      const m = 7.5;
      rivet(ctx, x + m, y + m, 2.4); rivet(ctx, x + w - m, y + m, 2.4);
      rivet(ctx, x + m, y + h - m, 2.4); rivet(ctx, x + w - m, y + h - m, 2.4);
    }
    ctx.restore();
  }
  // diagonal black / yellow hazard stripes in a box (used sparingly)
  function hazard(ctx, x, y, w, h, a = 1) {
    ctx.save();
    ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
    ctx.globalAlpha *= a;
    ctx.fillStyle = '#f2b21c'; ctx.fillRect(x, y, w, h);
    ctx.fillStyle = '#1d1712';
    const s = Math.max(8, h * 1.2);
    for (let k = -h; k < w + h; k += s * 2) {
      ctx.beginPath(); ctx.moveTo(x + k, y + h); ctx.lineTo(x + k + s, y + h); ctx.lineTo(x + k + s + h, y); ctx.lineTo(x + k + h, y); ctx.closePath(); ctx.fill();
    }
    ctx.restore();
  }
  // amber painted plate (selected rows / buttons)
  function paintPlate(ctx, x, y, w, h, r, acc, lift) {
    ctx.save();
    if (lift) { ctx.shadowColor = 'rgba(10,6,2,0.45)'; ctx.shadowBlur = 8; ctx.shadowOffsetY = 3; }
    rrect(ctx, x, y, w, h, r);
    const g = ctx.createLinearGradient(0, y, 0, y + h);
    g.addColorStop(0, mix(acc, '#ffffff', 0.28)); g.addColorStop(0.5, acc); g.addColorStop(1, mix(acc, '#000000', 0.18));
    ctx.fillStyle = g; ctx.fill();
    ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
    ctx.save(); ctx.clip(); ctx.globalAlpha = 0.55; ctx.fillStyle = steelPattern(ctx); ctx.fillRect(x, y, w, h); ctx.restore();
    rrect(ctx, x + 1.5, y + 1.5, w - 3, h - 3, Math.max(0, r - 1.5));
    ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 1.2; ctx.stroke();
    rrect(ctx, x, y, w, h, r);
    ctx.strokeStyle = STEEL.dark; ctx.lineWidth = 2; ctx.stroke();
    ctx.restore();
  }
  // recessed steel slot (unselected rows / buttons)
  function slotPlate(ctx, x, y, w, h, r) {
    rrect(ctx, x, y, w, h, r);
    ctx.fillStyle = 'rgba(22,17,13,0.6)'; ctx.fill();
    ctx.save(); ctx.clip();
    ctx.strokeStyle = 'rgba(0,0,0,0.5)'; ctx.lineWidth = 3;
    rrect(ctx, x - 1, y - 1, w + 2, h + 2, r); ctx.stroke();
    ctx.restore();
    ctx.strokeStyle = 'rgba(255,240,220,0.1)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x + r, y + h + 0.5); ctx.lineTo(x + w - r, y + h + 0.5); ctx.stroke();
  }

  // ---- static art, cached once
  function tool(g, kind, x, y, s, rot) {
    g.save(); g.translate(x, y); g.rotate(rot); g.scale(s, s);
    g.lineJoin = 'round';
    const steel = (y0, y1) => { const k = g.createLinearGradient(-6, 0, 6, 0); k.addColorStop(0, '#6f6a64'); k.addColorStop(0.45, '#e9e4dc'); k.addColorStop(1, '#8a847c'); return k; };
    const out = () => { g.strokeStyle = '#1d1611'; g.lineWidth = 1.6 / s * 1.4; g.stroke(); };
    // peg hook
    g.fillStyle = '#5a5650'; g.fillRect(-1.5, -6, 3, 6);
    if (kind === 'wrench') {
      g.beginPath(); rrect(g, -3.5, 0, 7, 62, 3); g.fillStyle = steel(); g.fill(); out();
      g.beginPath(); g.arc(0, 4, 9, 0, TAU); g.fillStyle = steel(); g.fill(); out();
      g.beginPath(); g.moveTo(-3.5, -6); g.lineTo(3.5, -6); g.lineTo(3.5, 4); g.lineTo(-3.5, 4); g.closePath(); g.fillStyle = '#7a5434'; g.fill();
      g.beginPath(); g.arc(0, 62, 7, 0, TAU); g.fillStyle = steel(); g.fill(); out();
      hexPath(g, 0, 62, 3.5); g.fillStyle = '#4a3a2c'; g.fill();
    } else if (kind === 'hammer') {
      g.beginPath(); rrect(g, -3, 6, 6, 58, 3); g.fillStyle = '#c98b4e'; g.fill(); out();
      g.beginPath(); rrect(g, -3.2, 44, 6.4, 20, 3); g.fillStyle = '#d0402e'; g.fill(); out();
      g.beginPath(); rrect(g, -15, -2, 30, 11, 2); g.fillStyle = steel(); g.fill(); out();
      g.beginPath(); g.moveTo(15, -2); g.lineTo(21, -6); g.lineTo(19, 3); g.lineTo(15, 9); g.closePath(); g.fillStyle = '#8a847c'; g.fill(); out();
    } else if (kind === 'driver') {
      g.beginPath(); rrect(g, -5, 0, 10, 26, 4); g.fillStyle = '#f2b21c'; g.fill(); out();
      g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(-1, 3, 2, 20);
      g.beginPath(); g.rect(-1.6, 26, 3.2, 32); g.fillStyle = steel(); g.fill(); out();
      g.beginPath(); g.moveTo(-1.6, 58); g.lineTo(1.6, 58); g.lineTo(0.6, 63); g.lineTo(-0.6, 63); g.closePath(); g.fill();
    } else if (kind === 'pliers') {
      for (const sd of [-1, 1]) {
        g.beginPath(); g.moveTo(sd * 2, 0); g.quadraticCurveTo(sd * 9, 24, sd * 7, 52); g.lineTo(sd * 3, 52); g.quadraticCurveTo(sd * 4, 24, sd * -1, 4); g.closePath();
        g.fillStyle = '#d0402e'; g.fill(); out();
      }
      g.beginPath(); g.moveTo(-4, 0); g.lineTo(4, 0); g.lineTo(2, -16); g.lineTo(-2, -16); g.closePath(); g.fillStyle = steel(); g.fill(); out();
      g.beginPath(); g.arc(0, 2, 3, 0, TAU); g.fillStyle = '#5d5750'; g.fill();
    } else if (kind === 'tape') {
      g.beginPath(); rrect(g, -13, 0, 26, 26, 6); g.fillStyle = '#f2b21c'; g.fill(); out();
      g.beginPath(); g.arc(0, 13, 6, 0, TAU); g.fillStyle = '#2b241e'; g.fill();
      g.fillStyle = '#e9e4dc'; g.fillRect(-13, 22, -14, 3);
    } else if (kind === 'saw') {
      g.beginPath(); g.moveTo(-6, 0); g.lineTo(6, 0); g.lineTo(8, 60); g.lineTo(-10, 60); g.closePath(); g.fillStyle = steel(); g.fill(); out();
      g.fillStyle = '#4a443e';
      for (let k = 4; k < 60; k += 4) { g.beginPath(); g.moveTo(8 - (60 - k) * 0.03, k); g.lineTo(11, k + 2); g.lineTo(8 - (60 - k) * 0.03, k + 4); g.fill(); }
      g.beginPath(); rrect(g, -8, -16, 16, 18, 5); g.fillStyle = '#8c5a32'; g.fill(); out();
      g.beginPath(); rrect(g, -3.5, -12, 7, 9, 3); g.fillStyle = '#3b2a1c'; g.fill();
    }
    g.restore();
  }
  let WALL = null;
  // The workshop wall, 960 wide in the middle plus XM of the same wall on each side (wide screens).
  // The middle is drawn exactly as before (same random numbers); the sides get their own plates, tools and shelves.
  function wallArt() {
    if (WALL) return WALL;
    const W = 960, H = 640, K2 = 2, L = -XM, R = W + XM;
    const c = mkCanvas(WA * K2, H * K2), g = c.getContext('2d');
    g.scale(K2, K2); g.translate(XM, 0);
    const r = rng(77), r2 = rng(78);
    const bg = g.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#4b443e'); bg.addColorStop(1, '#2f2a26');
    g.fillStyle = bg; g.fillRect(L, 0, R - L, H);
    // riveted wall plates
    const pw = 192, ph = 128;
    const py = 226, pbh = 318;
    const plateAt = (xx, yy, rr) => {
      if (yy >= py && yy + ph <= py + pbh) { rr(); if (rr() < 0.55) { rr(); rr(); rr(); } return; }   // behind the pegboard: same numbers, nothing drawn
      const tn = rr();
      g.fillStyle = tn < 0.5 ? `rgba(0,0,0,${0.04 + tn * 0.12})` : `rgba(255,240,220,${(tn - 0.5) * 0.08})`;
      g.fillRect(xx, yy, pw, ph);
      g.fillStyle = 'rgba(18,12,8,0.6)'; g.fillRect(xx, yy, pw, 2); g.fillRect(xx, yy, 2, ph);
      g.fillStyle = 'rgba(255,240,220,0.07)'; g.fillRect(xx, yy + 2, pw, 1); g.fillRect(xx + 2, yy, 1, ph);
      for (let k = 14; k < pw - 4; k += 30) rivet(g, xx + k, yy + 9, 2);
      for (let k = 38; k < ph - 6; k += 30) rivet(g, xx + 10, yy + k, 2);
      if (rr() < 0.55) {
        const sx = xx + rr() * pw, sy = yy + rr() * ph, sr = 12 + rr() * 34;
        const sg = g.createRadialGradient(sx, sy, 0, sx, sy, sr);
        sg.addColorStop(0, 'rgba(110,60,22,0.2)'); sg.addColorStop(1, 'rgba(110,60,22,0)');
        g.fillStyle = sg; g.fillRect(sx - sr, sy - sr, sr * 2, sr * 2);
      }
    };
    for (let yy = 0; yy < H; yy += ph) {
      const x0 = (yy / ph) % 2 ? -pw / 2 : 0;
      let xe = x0; while (xe < W) xe += pw;
      for (let xx = x0 - pw; xx + pw > L; xx -= pw) plateAt(xx, yy, r2);       // the sides first, with their own numbers
      for (let xx = xe; xx < R; xx += pw) plateAt(xx, yy, r2);
      for (let xx = x0; xx < W; xx += pw) plateAt(xx, yy, r);
    }
    g.fillStyle = g.createPattern(steelTex(), 'repeat'); g.fillRect(L, 0, R - L, H);
    // pegboard
    const pg = g.createLinearGradient(0, py, 0, py + pbh);
    pg.addColorStop(0, '#7d5735'); pg.addColorStop(1, '#5f4027');
    g.fillStyle = pg; g.fillRect(L, py, R - L, pbh);
    const x0h = 10 - Math.floor((10 - L) / 18) * 18;
    g.fillStyle = '#3a2717';
    g.beginPath();                                                                   // all the holes in one path: one fill, not a thousand
    for (let yy = py + 12; yy < py + pbh - 6; yy += 18) for (let xx = x0h; xx < R; xx += 18) { g.moveTo(xx + 2.1, yy); g.arc(xx, yy, 2.1, 0, TAU); }
    g.fill();
    g.fillStyle = 'rgba(255,220,180,0.08)'; g.beginPath();
    for (let yy = py + 12; yy < py + pbh - 6; yy += 18) for (let xx = x0h; xx < R; xx += 18) g.rect(xx - 1.5, yy + 2, 3, 1);
    g.fill();
    for (const [yy, hh] of [[py - 8, 9], [py + pbh - 1, 9]]) {
      const tg = g.createLinearGradient(0, yy, 0, yy + hh);
      tg.addColorStop(0, '#6e6760'); tg.addColorStop(1, '#3a3530');
      g.fillStyle = tg; g.fillRect(L, yy, R - L, hh);
      g.fillStyle = STEEL.dark; g.fillRect(L, yy + hh - 1, R - L, 1);
      for (let xx = 20 - 80 * Math.ceil((20 - L) / 80); xx < R; xx += 80) rivet(g, xx, yy + hh / 2, 2);
    }
    // tools hanging on the pegboard
    const kinds = ['wrench', 'hammer', 'driver', 'pliers', 'tape', 'saw', 'driver', 'wrench'];
    let k = 0;
    for (let xx = 30; xx < W - 10; xx += 46 + r() * 30) {
      const kind = kinds[k++ % kinds.length];
      tool(g, kind, xx, py + 24 + r() * 40, 0.95 + r() * 0.25, (r() - 0.5) * 0.12);
      if (r() < 0.45) tool(g, kinds[(k + 3) % kinds.length], xx + 6, py + 160 + r() * 60, 0.9 + r() * 0.2, (r() - 0.5) * 0.14);
    }
    // the sides: more tools on the pegboard, and a short shelf of tins above it
    for (const [xa, xb] of [[L + 16, -30], [W + 32, R - 12]]) {
      for (let xx = xa; xx < xb; xx += 40 + r2() * 14) {
        tool(g, kinds[(k++ + 2) % kinds.length], xx, py + 24 + r2() * 40, 0.95 + r2() * 0.2, (r2() - 0.5) * 0.12);
        if (r2() < 0.6) tool(g, kinds[(k + 5) % kinds.length], xx + 8, py + 170 + r2() * 50, 0.9 + r2() * 0.2, (r2() - 0.5) * 0.14);
      }
    }
    for (const sx of [L + 10, W + 14]) {
      const sw = XM - 26, sy = py - 46;
      g.fillStyle = '#3d3732'; g.fillRect(sx, sy, sw, 6); g.fillStyle = 'rgba(255,240,220,0.2)'; g.fillRect(sx, sy, sw, 1.5);
      g.fillStyle = STEEL.dark; g.fillRect(sx + 6, sy + 6, 3, 10); g.fillRect(sx + sw - 9, sy + 6, 3, 10);
      for (let q = 0, tx = sx + 6; q < 3 && tx < sx + sw - 14; q++) {
        const tw2 = 12 + r2() * 8, th = 14 + r2() * 12, col = ['#8a5a32', '#6f7a72', '#9a8f80'][q % 3];
        g.fillStyle = col; g.fillRect(tx, sy - th, tw2, th); g.strokeStyle = STEEL.dark; g.lineWidth = 1.2; g.strokeRect(tx, sy - th, tw2, th);
        g.fillStyle = 'rgba(255,240,220,0.18)'; g.fillRect(tx + 2, sy - th + 2, 2, th - 4);
        tx += tw2 + 5;
      }
    }
    WALL = c; return c;
  }
  const GEARS = {};
  function gearSprite(R, teeth) {
    const key = R + ':' + teeth;
    if (GEARS[key]) return GEARS[key];
    const S2 = 2, size = Math.ceil(R * 2 + 12);
    const c = mkCanvas(size * S2, size * S2), g = c.getContext('2d');
    g.scale(S2, S2); g.translate(size / 2, size / 2);
    const ri = R * 0.84, tooth = TAU / teeth;
    g.beginPath();
    for (let i = 0; i < teeth; i++) {
      const a = i * tooth;
      g.lineTo(Math.cos(a - tooth * 0.3) * ri, Math.sin(a - tooth * 0.3) * ri);
      g.lineTo(Math.cos(a - tooth * 0.18) * R, Math.sin(a - tooth * 0.18) * R);
      g.lineTo(Math.cos(a + tooth * 0.18) * R, Math.sin(a + tooth * 0.18) * R);
      g.lineTo(Math.cos(a + tooth * 0.3) * ri, Math.sin(a + tooth * 0.3) * ri);
    }
    g.closePath();
    for (let i = 0; i < 5; i++) { const a = i * TAU / 5 + 0.3; g.moveTo(Math.cos(a) * R * 0.5 + R * 0.17, Math.sin(a) * R * 0.5); g.arc(Math.cos(a) * R * 0.5, Math.sin(a) * R * 0.5, R * 0.17, 0, TAU, true); }
    g.moveTo(R * 0.14, 0); g.arc(0, 0, R * 0.14, 0, TAU, true);
    const gg = g.createLinearGradient(-R, -R, R, R);
    gg.addColorStop(0, '#9a9188'); gg.addColorStop(0.5, '#6d665f'); gg.addColorStop(1, '#3e3833');
    g.fillStyle = gg; g.fill('evenodd');
    g.strokeStyle = STEEL.dark; g.lineWidth = 2; g.stroke();
    g.beginPath(); g.arc(0, 0, R * 0.74, 0, TAU); g.strokeStyle = 'rgba(255,240,220,0.15)'; g.lineWidth = 2; g.stroke();
    g.beginPath(); g.arc(0, 0, R * 0.26, 0, TAU); g.strokeStyle = 'rgba(0,0,0,0.35)'; g.lineWidth = 3; g.stroke();
    GEARS[key] = { c, size };
    return GEARS[key];
  }
  function gear(ctx, x, y, R, teeth, rot) {
    const s = gearSprite(R, teeth);
    ctx.save(); ctx.translate(x, y); ctx.rotate(rot);
    ctx.drawImage(s.c, -s.size / 2, -s.size / 2, s.size, s.size);
    ctx.restore();
  }
  // a hanging work lamp that swings a little, throwing a warm pool of light
  // gradients are made once (at the origin) and moved into place, so a frame allocates nothing
  const LAMPG = new Map();
  function lampGrads(ctx, pool) {
    let o = LAMPG.get(pool); if (o) return o;
    const cg = ctx.createLinearGradient(0, 0, 0, 600);
    cg.addColorStop(0, `rgba(255,205,130,${0.13 * pool})`); cg.addColorStop(1, 'rgba(255,170,80,0)');
    const pg = ctx.createRadialGradient(0, 0, 20, 0, 0, 440);
    pg.addColorStop(0, `rgba(255,190,110,${0.15 * pool})`); pg.addColorStop(1, 'rgba(255,190,110,0)');
    const bg = ctx.createRadialGradient(0, 22, 2, 0, 22, 40);
    bg.addColorStop(0, 'rgba(255,240,190,0.9)'); bg.addColorStop(0.3, 'rgba(255,200,120,0.35)'); bg.addColorStop(1, 'rgba(255,180,90,0)');
    const sg = ctx.createLinearGradient(-28, 0, 28, 0);
    sg.addColorStop(0, '#a24f12'); sg.addColorStop(0.4, '#f7a33a'); sg.addColorStop(1, '#b25a16');
    o = { cg, pg, bg, sg }; LAMPG.set(pool, o); return o;
  }
  // a hanging work lamp that swings a little, throwing a warm pool of light
  function lamp(ctx, x, t, len = 26, pool = 1, coneOnly = false) {
    const a = Math.sin(t * 0.75) * 0.09;
    const hx = x + Math.sin(a) * len, hy = Math.cos(a) * len, LG = lampGrads(ctx, pool);
    if (pool > 0) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const dx = Math.sin(a) * 900;
      ctx.save(); ctx.translate(0, hy); ctx.fillStyle = LG.cg;
      ctx.beginPath(); ctx.moveTo(hx - 16, 18); ctx.lineTo(hx + 16, 18); ctx.lineTo(hx + dx + 360, 620); ctx.lineTo(hx + dx - 360, 620); ctx.closePath(); ctx.fill();
      ctx.restore();
      const px = hx + dx * 0.4, pyy = 330;
      if (!coneOnly) { ctx.translate(px, pyy); ctx.fillStyle = LG.pg; ctx.fillRect(-px, -pyy, VW(), VH()); }
      ctx.restore();
    }
    ctx.save();
    ctx.strokeStyle = '#1d1714'; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.moveTo(x, -2); ctx.lineTo(hx, hy); ctx.stroke();
    ctx.translate(hx, hy); ctx.rotate(-a);
    // bulb glow
    ctx.fillStyle = LG.bg; ctx.beginPath(); ctx.arc(0, 22, 40, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.arc(0, 22, 8, 0, Math.PI); ctx.fillStyle = '#fff6d8'; ctx.fill();
    // shade (enamel orange)
    ctx.beginPath(); ctx.moveTo(-7, 0); ctx.lineTo(7, 0); ctx.lineTo(28, 22); ctx.lineTo(-28, 22); ctx.closePath();
    ctx.fillStyle = LG.sg; ctx.fill();
    ctx.strokeStyle = STEEL.dark; ctx.lineWidth = 2; ctx.stroke();
    ctx.beginPath(); ctx.ellipse(0, 22, 28, 3, 0, 0, TAU); ctx.fillStyle = '#3a2412'; ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#5d5750'; ctx.fillRect(-4, -5, 8, 6);
    ctx.restore();
  }
  // a burst of sparks every `period` seconds from (x, y)
  function sparks(ctx, x, y, t, period = 3.4, dir = -1, n = 16) {
    const cyc = Math.floor(t / period), age = t - cyc * period;
    if (age > 0.95) return;
    ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.lineCap = 'round';
    for (let i = 0; i < n; i++) {
      const h1 = hash(cyc * 31 + i), h2 = hash(cyc * 17 + i * 7);
      const life = 0.35 + h1 * 0.55;
      if (age > life) continue;
      const ang = -Math.PI / 2 + dir * (0.25 + h1 * 1.2), sp = 90 + h2 * 170;
      const vx = Math.cos(ang) * sp, vy = Math.sin(ang) * sp + 620 * age;
      const px = x + Math.cos(ang) * sp * age, py = y + Math.sin(ang) * sp * age + 310 * age * age;
      const f = 1 - age / life;
      ctx.strokeStyle = `rgba(255,${(170 + 70 * f) | 0},${(70 + 110 * f) | 0},${f})`; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px - vx * 0.025, py - vy * 0.025); ctx.stroke();
    }
    ctx.restore();
  }
  // the full workshop wall: cached wall + gears + lamp + warm vignette
  function backdrop(ctx, t, o = {}) {
    const W = VW(), H = VH();
    ctx.drawImage(wallArt(), W / 2 - WA / 2, 0, WA, H);
    gear(ctx, W - 26, 40, 74, 16, t * 0.12);
    gear(ctx, W - 132, 104, 42, 10, -t * 0.12 * 1.6 + 0.2);
    gear(ctx, 24, H - 20, 86, 18, -t * 0.08);
    if (o.lamp !== false) lamp(ctx, o.lampX != null ? o.lampX : W * 0.5, t, o.lampLen != null ? o.lampLen : 2, o.pool != null ? o.pool : 0.9);
    wallVignette(ctx);
  }
  let VIG = null;
  function wallVignette(ctx) {
    const W = VW(), H = VH();
    if (!VIG || VIG.W !== W || VIG.H !== H) {
      const vg = ctx.createRadialGradient(W / 2, H * 0.45, H * 0.3, W / 2, H / 2, H * 0.95);
      vg.addColorStop(0, 'rgba(20,10,4,0)'); vg.addColorStop(1, 'rgba(20,10,4,0.55)');
      VIG = { W, H, g: vg };
    }
    ctx.fillStyle = VIG.g; ctx.fillRect(-EX(), 0, W + 2 * EX(), H);
  }
  // in-run overlay (pause, saves, options over the game)
  function overlay(ctx, a = 0.9) {
    const W = VW(), H = VH();
    ctx.fillStyle = `rgba(30,23,17,${a})`; ctx.fillRect(-EX(), 0, W + 2 * EX(), H);
    ctx.save(); ctx.globalAlpha = 0.6; ctx.fillStyle = steelPattern(ctx); ctx.fillRect(-EX(), 0, W + 2 * EX(), H); ctx.restore();
  }
  // workbench (title): wood top, steel front with a thin hazard trim, a vise and some loose hardware
  let BENCH = null;
  function benchArt() {
    if (BENCH) return BENCH;
    const W = 960, top = 566, K2 = 2, H = 640 - top + 10, L = -XM, R = W + XM;      // XM more bench on each side (wide screens)
    const c = mkCanvas(WA * K2, H * K2), g = c.getContext('2d');
    g.scale(K2, K2); g.translate(XM, -top + 10);
    const wg = g.createLinearGradient(0, top - 8, 0, top + 12);
    wg.addColorStop(0, '#b67a45'); wg.addColorStop(1, '#7a4c27');
    g.fillStyle = wg; g.fillRect(L, top - 8, R - L, 20);
    const r = rng(5), r2 = rng(6);
    g.strokeStyle = 'rgba(60,30,10,0.35)'; g.lineWidth = 1;
    for (let i = 0; i < 26; i++) { const y = top - 6 + r() * 16, x = r() * W; g.beginPath(); g.moveTo(x, y); g.bezierCurveTo(x + 60, y + 2, x + 120, y - 2, x + 200, y + 1); g.stroke(); }
    for (let i = 0; i < 6; i++) { const y = top - 6 + r2() * 16, x = i < 3 ? -200 - r2() * 110 : W + r2() * (XM - 30); g.beginPath(); g.moveTo(x, y); g.bezierCurveTo(x + 60, y + 2, x + 120, y - 2, x + 200, y + 1); g.stroke(); }
    g.fillStyle = STEEL.dark; g.fillRect(L, top + 12, R - L, 2);
    const fg = g.createLinearGradient(0, top + 14, 0, 640);
    fg.addColorStop(0, '#4d4741'); fg.addColorStop(1, '#2a2521');
    g.fillStyle = fg; g.fillRect(L, top + 14, R - L, 640 - top);
    g.fillStyle = g.createPattern(steelTex(), 'repeat'); g.fillRect(L, top + 14, R - L, 640 - top);
    const hz = -Math.ceil(XM / 16.8) * 16.8; hazard(g, hz, top + 14, R - hz, 7, 0.9);      // whole stripes to the left, so the middle lines up as before
    for (let x = 40 - 120; x < R; x += 120) rivet(g, x, top + 34, 2.4);
    // loose nuts and bolts
    for (let i = 0; i < 9; i++) {
      const x = 380 + r() * 200, y = top - 3 + r() * 6;
      if (x > 440 && x < 520) continue;
      if (r() < 0.5) { hexPath(g, x, y, 4, r()); g.fillStyle = '#a39b90'; g.fill(); g.strokeStyle = STEEL.dark; g.lineWidth = 1; g.stroke(); g.beginPath(); g.arc(x, y, 1.6, 0, TAU); g.fillStyle = '#2a241f'; g.fill(); }
      else { g.save(); g.translate(x, y); g.rotate(r() * 3); g.fillStyle = '#b9b2a8'; g.fillRect(-7, -1.5, 12, 3); hexPath(g, -8, 0, 3); g.fill(); g.strokeStyle = STEEL.dark; g.stroke(); g.restore(); }
    }
    BENCH = { c, top };
    return BENCH;
  }

  // ---- the logo: NUTS & BOLTZ in stamped steel, the O of BOLTZ is a hex nut, the & is bent copper pipe
  const LS = 0.25, LW = 0.7, LC = 0.14;
  const GLYPH_L = {
    N: { w: LW, p: [[[0, 0], [LS, 0], [LW - LS, 0.6], [LW - LS, 0], [LW, 0], [LW, 1], [LW - LS, 1], [LS, 0.4], [LS, 1], [0, 1]]], rv: [[LS / 2, 0.1], [LW - LS / 2, 0.9]] },
    U: { w: LW, p: [[[0, 0], [LS, 0], [LS, 1 - LS], [LW - LS, 1 - LS], [LW - LS, 0], [LW, 0], [LW, 1 - LC], [LW - LC, 1], [LC, 1], [0, 1 - LC]]], rv: [[LS / 2, 0.1], [LW - LS / 2, 0.1]] },
    T: { w: LW, p: [[[0, 0], [LW, 0], [LW, LS], [LW / 2 + LS / 2, LS], [LW / 2 + LS / 2, 1], [LW / 2 - LS / 2, 1], [LW / 2 - LS / 2, LS], [0, LS]]], rv: [[0.09, LS / 2], [LW - 0.09, LS / 2]] },
    S: { w: LW, p: [[[LC, 0], [LW, 0], [LW, LS], [LS, LS], [LS, 0.5 - LS / 2], [LW - LC, 0.5 - LS / 2], [LW, 0.5 - LS / 2 + LC], [LW, 1 - LC], [LW - LC, 1], [0, 1], [0, 1 - LS], [LW - LS, 1 - LS], [LW - LS, 0.5 + LS / 2], [LC, 0.5 + LS / 2], [0, 0.5 + LS / 2 - LC], [0, LC]]], rv: [[LW - 0.09, LS / 2], [0.09, 1 - LS / 2]] },
    B: { w: LW, p: [[[0, 0], [LW - LC, 0], [LW, LC], [LW, 0.5 - 0.06], [LW - 0.05, 0.5], [LW, 0.5 + 0.06], [LW, 1 - LC], [LW - LC, 1], [0, 1]], [[LS, LS], [LS, 0.5 - LS * 0.4], [LW - LS, 0.5 - LS * 0.4], [LW - LS, LS]], [[LS, 0.5 + LS * 0.4], [LS, 1 - LS], [LW - LS, 1 - LS], [LW - LS, 0.5 + LS * 0.4]]], rv: [[LS / 2, 0.1], [LS / 2, 0.9]] },
    L: { w: LW * 0.9, p: [[[0, 0], [LS, 0], [LS, 1 - LS], [LW * 0.9, 1 - LS], [LW * 0.9, 1], [0, 1]]], rv: [[LS / 2, 0.1], [LW * 0.9 - 0.09, 1 - LS / 2]] },
    Z: { w: LW, p: [[[0, 0], [LW, 0], [LW, LS], [LS + 0.05, 1 - LS], [LW, 1 - LS], [LW, 1], [0, 1], [0, 1 - LS], [LW - LS - 0.05, LS], [0, LS]]], rv: [[0.09, LS / 2], [LW - 0.09, 1 - LS / 2]] },
  };
  const NUT_W = 0.84, GAP = 0.1;
  function letterPath(g, ch, x, y, s) {
    const d = GLYPH_L[ch];
    g.beginPath();
    for (const poly of d.p) poly.forEach(([px, py], i) => (i ? g.lineTo(x + px * s, y + py * s) : g.moveTo(x + px * s, y + py * s)));
  }
  function nutShape(g, cx, cy, R, rot) {
    hexPath(g, cx, cy, R, rot);
    g.moveTo(cx + R * 0.42, cy); g.arc(cx, cy, R * 0.42, 0, TAU, true);
  }
  // layout in letter units; returns pieces with x positions
  function logoLayout(cap) {
    const amp = cap * 1.25;
    const words = [['N', 'U', 'T', 'S'], ['B', 'O', 'L', 'T', 'Z']];
    let x = 0;
    const pieces = [];
    words[0].forEach((ch, i) => { pieces.push({ ch, x }); x += GLYPH_L[ch].w * cap + GAP * cap; });
    x += cap * 0.12;
    const ampX = x; x += amp * 0.78 + cap * 0.2;
    words[1].forEach((ch) => { const w = ch === 'O' ? NUT_W : GLYPH_L[ch].w; pieces.push({ ch, x }); x += w * cap + GAP * cap; });
    return { pieces, ampX, amp, width: x - GAP * cap };
  }
  const LOGO = {};
  // Where each piece of the logo sits (for the title's entrance, which drops the letters in one by one and screws their rivets in).
  // sel: a letter's index in the layout, or 'amp'. Each piece gets its own small canvas; the whole logo is one more.
  function logoMeta(cap) {
    const key = 'm' + cap; if (LOGO[key]) return LOGO[key];
    const L = logoLayout(cap), padX = 26, padY = 34;
    const W = Math.ceil(L.width + padX * 2 + 20), H = Math.ceil(cap * 1.55 + padY * 2), oy = padY + cap * 0.18, ox = padX;
    const tilt = (i) => (hash(i * 3.1 + 1) - 0.5) * 0.06, lift = (i) => (hash(i * 5.3 + 2) - 0.5) * cap * 0.05;
    const pieces = [];
    L.pieces.forEach((p, i) => {
      if (p.ch === 'O') return;
      const w = GLYPH_L[p.ch].w * cap, cx = ox + p.x + w / 2, cy = oy + cap / 2 + lift(i), a = tilt(i), ca = Math.cos(a), sa = Math.sin(a);
      const rv = GLYPH_L[p.ch].rv.map(([rx, ry]) => { const lx = rx * cap - w / 2, ly = ry * cap - cap / 2; return [cx + lx * ca - ly * sa, cy + lx * sa + ly * ca]; });
      pieces.push({ sel: i, x0: Math.floor(ox + p.x - 24), x1: Math.ceil(ox + p.x + w + 30), rv, ch: p.ch });
    });
    const ax0 = Math.floor(ox + L.ampX + L.amp * 0.39 - L.amp * 0.7);
    pieces.splice(4, 0, { sel: 'amp', x0: ax0, x1: Math.ceil(ax0 + L.amp * 1.4) + 2, rv: [], ch: '&' });
    return (LOGO[key] = { L, W, H, ox, oy, tilt, lift, pieces });
  }
  function logoArt(cap, sel) {
    const key = sel == null ? cap : cap + ':' + sel;
    if (LOGO[key]) return LOGO[key];
    const M = logoMeta(cap), L = M.L, K2 = 2, W = M.W, H = M.H, oy = M.oy, ox = M.ox, tilt = M.tilt, lift = M.lift;
    const part = sel == null ? null : M.pieces.find((q) => q.sel === sel), x0 = part ? part.x0 : 0, cw = part ? part.x1 - part.x0 : W;
    const c = mkCanvas(cw * K2, H * K2), g = c.getContext('2d');
    g.scale(K2, K2); g.translate(-x0, 0);
    const each = (fn) => L.pieces.forEach((p, i) => { if (p.ch === 'O' || (sel != null && sel !== i)) return; g.save(); const w = GLYPH_L[p.ch].w * cap; g.translate(ox + p.x + w / 2, oy + cap / 2 + lift(i)); g.rotate(tilt(i)); g.translate(-w / 2, -cap / 2); fn(p, i); g.restore(); });
    // ampersand (behind the letters a little): bent copper pipe
    const ampFont = `italic 700 ${Math.round(L.amp)}px "Times New Roman", "Liberation Serif", Georgia, serif`;
    const ax = ox + L.ampX + L.amp * 0.39, ay = oy + cap * 0.98;
    if (sel == null || sel === 'amp') {
      const ac = mkCanvas(Math.ceil(L.amp * 1.4) * K2, Math.ceil(L.amp * 1.4) * K2), a2 = ac.getContext('2d');
      a2.scale(K2, K2);
      const cx = L.amp * 0.7, by = L.amp * 1.08;
      a2.font = ampFont; a2.textAlign = 'center'; a2.textBaseline = 'alphabetic';
      a2.lineJoin = 'round';
      for (let d = 9; d >= 1; d--) { a2.fillStyle = d > 7 ? 'rgba(0,0,0,0.35)' : '#5a2a10'; a2.fillText('&', cx + d * 0.5, by + d * 0.9); }
      a2.strokeStyle = '#2a1408'; a2.lineWidth = 7; a2.strokeText('&', cx, by);
      const cg = a2.createLinearGradient(0, by - L.amp * 0.8, 0, by);
      cg.addColorStop(0, '#ffe0b0'); cg.addColorStop(0.3, '#f0a160'); cg.addColorStop(0.6, '#b85f24'); cg.addColorStop(1, '#e48a46');
      a2.fillStyle = cg; a2.fillText('&', cx, by);
      // pipe sheen: light streaks only on the glyph
      a2.globalCompositeOperation = 'source-atop';
      const hg = a2.createLinearGradient(cx - L.amp * 0.5, 0, cx + L.amp * 0.5, 0);
      hg.addColorStop(0, 'rgba(255,255,255,0)'); hg.addColorStop(0.42, 'rgba(255,240,215,0.28)'); hg.addColorStop(0.5, 'rgba(255,250,235,0.5)'); hg.addColorStop(0.58, 'rgba(255,240,215,0.28)'); hg.addColorStop(1, 'rgba(255,255,255,0)');
      a2.fillStyle = hg; a2.fillRect(0, by - L.amp, L.amp * 1.4, L.amp * 0.5);
      a2.strokeStyle = 'rgba(255,248,230,0.55)'; a2.lineWidth = 1.5; a2.strokeText('&', cx - 1.2, by - 1.5);
      a2.globalCompositeOperation = 'source-over';
      g.drawImage(ac, ax - cx, ay - by, L.amp * 1.4, L.amp * 1.4);
    }
    // drop shadow + extrusion
    const depth = Math.round(cap * 0.11);
    g.save(); g.shadowColor = 'rgba(0,0,0,0.55)'; g.shadowBlur = 14; g.shadowOffsetY = 10; g.shadowOffsetX = 4;
    each((p) => { letterPath(g, p.ch, depth * 0.5, depth, cap); g.fillStyle = '#211b17'; g.fill('evenodd'); });
    g.restore();
    for (let d = depth; d >= 1; d--) each((p) => { letterPath(g, p.ch, d * 0.5, d, cap); g.fillStyle = mix('#2b2521', '#6b635b', 1 - d / depth); g.fill('evenodd'); });
    // outline + face
    each((p) => {
      letterPath(g, p.ch, 0, 0, cap);
      g.lineJoin = 'round'; g.strokeStyle = '#17120e'; g.lineWidth = 4; g.stroke();
      const fg = g.createLinearGradient(0, 0, 0, cap);
      fg.addColorStop(0, '#fbf8f3'); fg.addColorStop(0.42, '#c3beb7'); fg.addColorStop(0.5, '#a39d95'); fg.addColorStop(1, '#ddd8d0');
      g.fillStyle = fg; g.fill('evenodd');
      g.save(); g.clip('evenodd');
      g.fillStyle = steelPattern(g); g.globalAlpha = 1; g.fillRect(-4, -4, cap, cap + 8);
      g.globalAlpha = 1;
      g.translate(1.6, 2); letterPath(g, p.ch, 0, 0, cap); g.strokeStyle = 'rgba(255,255,255,0.75)'; g.lineWidth = 2.4; g.stroke();
      g.translate(-3.2, -4); letterPath(g, p.ch, 0, 0, cap); g.strokeStyle = 'rgba(40,30,22,0.45)'; g.lineWidth = 2.4; g.stroke();
      g.restore();
      if (sel == null) for (const [rx, ry] of GLYPH_L[p.ch].rv) rivet(g, rx * cap, ry * cap, Math.max(2, cap * 0.035));
    });
    const nut = L.pieces.find((p) => p.ch === 'O');
    LOGO[key] = { c, W, H, x0, cw, nutX: ox + nut.x + NUT_W * cap / 2, nutY: oy + cap / 2, cap, depth };
    return LOGO[key];
  }
  function drawNut(ctx, cx, cy, R, rot, depth) {
    ctx.save();
    for (let d = depth; d >= 1; d--) { ctx.beginPath(); nutShape(ctx, cx + d * 0.5, cy + d, R, rot); ctx.fillStyle = mix('#2b2521', '#6b635b', 1 - d / depth); ctx.fill('evenodd'); }
    ctx.beginPath(); nutShape(ctx, cx, cy, R, rot);
    ctx.lineJoin = 'round'; ctx.strokeStyle = '#17120e'; ctx.lineWidth = 4; ctx.stroke();
    const g = ctx.createLinearGradient(cx - R, cy - R, cx + R, cy + R);
    g.addColorStop(0, '#fffaf0'); g.addColorStop(0.45, '#d9b25a'); g.addColorStop(0.55, '#b58a36'); g.addColorStop(1, '#e8c77a');
    ctx.fillStyle = g; ctx.fill('evenodd');
    // chamfer ring and thread hints
    ctx.beginPath(); ctx.arc(cx, cy, R * 0.8, 0, TAU); ctx.strokeStyle = 'rgba(255,255,255,0.4)'; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.beginPath(); ctx.arc(cx, cy, R * 0.42, 0, TAU); ctx.strokeStyle = '#17120e'; ctx.lineWidth = 2.5; ctx.stroke();
    ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = 1;
    for (let k = 0; k < 3; k++) { ctx.beginPath(); ctx.arc(cx, cy, R * (0.46 + k * 0.06), rot + 0.4 + k, rot + 2 + k); ctx.stroke(); }
    ctx.restore();
  }
  // draws the logo centred at (x, y); size = cap height in px.
  // o.e: seconds since the title first appeared (entrance: letters drop and clank, rivets screw in, the nut spins down last);
  const LOGO_IN = 1.55;
  function logo(ctx, x, y, t, cap = 84, o) {
    const art = logoArt(cap), e = o && o.e != null ? o.e : 99;
    const lx = x - art.W / 2, ly = y - art.H / 2;
    let nutDy = 0, nutSpin = 0, nutA = 1;
    if (e < LOGO_IN) {
      const M = logoMeta(cap), n = M.pieces.length, rr = Math.max(2, cap * 0.035);
      for (let k = 0; k < n; k++) {
        const q = M.pieces[k], st = 0.05 + k * 0.055, u = (e - st) / 0.26;
        if (u <= 0) continue;
        let dy, rot = 0;
        if (u < 1) dy = -110 * (1 - u * u);
        else { const v = e - st - 0.26; dy = -7 * Math.exp(-v * 11) * Math.abs(Math.cos(v * 24)); rot = 0.035 * Math.exp(-v * 12) * Math.sin(v * 38) * (k % 2 ? 1 : -1); }
        const pc = logoArt(cap, q.sel), bx = lx + q.x0, mid = bx + pc.cw / 2, base = ly + art.H * 0.75;
        ctx.save(); ctx.globalAlpha *= clamp(u * 4);
        ctx.translate(mid, base + dy); ctx.rotate(rot); ctx.translate(-mid, -base);
        ctx.drawImage(pc.c, bx, ly, pc.cw, art.H);
        // its rivets screw themselves in once it has landed
        for (let j = 0; j < q.rv.length; j++) {
          const w = (e - st - 0.36 - j * 0.12) / 0.32;
          if (w <= 0) continue;
          const sc = 1 + (1 - ease(w)) * 1.3, [rx, ry] = q.rv[j];
          ctx.save(); ctx.translate(lx + rx, ly + ry); ctx.scale(sc, sc);
          rivet(ctx, 0, 0, rr);
          if (w < 1) { const a = (1 - ease(w)) * 9; ctx.strokeStyle = 'rgba(30,22,16,0.8)'; ctx.lineWidth = 0.9; ctx.beginPath(); ctx.moveTo(Math.cos(a) * -rr, Math.sin(a) * -rr); ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); ctx.stroke(); }
          ctx.restore();
        }
        ctx.restore();
      }
      // the nut comes last, spinning down onto its thread
      const u = (e - 0.62) / 0.34;
      if (u <= 0) nutA = 0;
      else if (u < 1) { nutDy = -120 * (1 - u * u); nutSpin = (1 - u) * 5; nutA = clamp(u * 4); }
      else { const v = e - 0.96; nutDy = -6 * Math.exp(-v * 10) * Math.abs(Math.cos(v * 22)); }
    } else ctx.drawImage(art.c, lx, ly, art.W, art.H);
    const rot = Math.PI / 6 + nutSpin;   // the nut sits still: nothing on the name moves on a timer
    if (nutA > 0) { ctx.save(); ctx.globalAlpha *= nutA; drawNut(ctx, lx + art.nutX, ly + art.nutY + nutDy, cap * NUT_W / 2 + 2, rot, art.depth); ctx.restore(); }
    return art;
  }
  // robot standing on a steel turntable (menus)
  function standFigure(ctx, p, t, x, feetY, sc, a = 1) {
    ctx.save();
    ctx.globalAlpha *= a;
    ctx.save();
    ctx.translate(x, feetY);
    ctx.scale(1, 0.3);
    ctx.beginPath(); ctx.arc(0, 4 / 0.3, sc * 17, 0, TAU); ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.fill();
    ctx.beginPath(); ctx.arc(0, 0, sc * 16, 0, TAU);
    const g = ctx.createLinearGradient(-sc * 16, 0, sc * 16, 0);
    g.addColorStop(0, '#5d5750'); g.addColorStop(0.5, '#b9b2a8'); g.addColorStop(1, '#4a443e');
    ctx.fillStyle = g; ctx.fill(); ctx.strokeStyle = STEEL.dark; ctx.lineWidth = 2 / 0.3; ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 0, sc * 12, 0, TAU); ctx.strokeStyle = 'rgba(0,0,0,0.3)'; ctx.lineWidth = 1.5 / 0.3; ctx.stroke();
    for (let k = 0; k < 6; k++) { const aa = k * TAU / 6 + t * 0.4; ctx.beginPath(); ctx.arc(Math.cos(aa) * sc * 14, Math.sin(aa) * sc * 14, 1.6 / 0.6, 0, TAU); ctx.fillStyle = '#e9e2d6'; ctx.fill(); }
    ctx.restore();
    ctx.save();
    ctx.translate(x, feetY - sc * 13);
    ctx.scale(sc, sc);
    let drawn = false;
    if (G.art && typeof G.art.drawPlayer === 'function') { try { G.art.drawPlayer(ctx, p, t); drawn = true; } catch (e) { drawn = false; } }
    if (!drawn) {
      ctx.fillStyle = '#2b2622'; ctx.strokeStyle = p.color || C.p1; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(0, 0, 10, 0, TAU); ctx.fill(); ctx.stroke();
    }
    ctx.restore();
    ctx.restore();
  }
  // death: the robot shakes loose a handful of nuts and bolts that bounce and settle
  function scrap(ctx, x, y, e, floor) {
    for (let i = 0; i < 14; i++) {
      const h1 = hash(i * 7.7 + 1), h2 = hash(i * 3.3 + 5), h3 = hash(i * 9.1 + 2);
      const vx = (h1 - 0.5) * 520, vy = -160 - h2 * 260, g = 900;
      const t0 = Math.min(e, 2.4);
      let px = x + vx * t0 * 0.6, py = y + vy * t0 + g * t0 * t0 / 2;
      const tHit = (-vy + Math.sqrt(vy * vy + 2 * g * (floor - y))) / g;
      if (t0 > tHit) { const tb = t0 - tHit, vb = (vy + g * tHit) * -0.35; py = Math.min(floor, floor + vb * tb + g * tb * tb / 2); px = x + vx * 0.6 * (tHit + tb * 0.4); }
      const rot = t0 * (h3 - 0.5) * 14;
      ctx.save(); ctx.globalAlpha *= clamp(e * 3);
      if (i % 2) bolt(ctx, px, py, 5 + h3 * 3, rot, '#b5aca1');
      else { ctx.save(); ctx.translate(px, py); ctx.rotate(rot); hexPath(ctx, 0, 0, 6 + h3 * 3); ctx.fillStyle = '#9c938a'; ctx.fill(); ctx.strokeStyle = STEEL.dark; ctx.lineWidth = 1.2; ctx.stroke(); ctx.beginPath(); ctx.arc(0, 0, 2.6 + h3, 0, TAU); ctx.fillStyle = '#1d1712'; ctx.fill(); ctx.restore(); }
      ctx.restore();
    }
  }
  // ---------------------------------------------------------------- menus (shared)
  // A value that moves to where it is told with weight, then stops (one per key: a menu's marker, an underline).
  const GLIDE = new Map();
  function glide(key, to, t, rate = 16) {
    let g = GLIDE.get(key); t = num(t);
    if (!g || t < g.t || t - g.t > 0.5) { g = { v: to, t }; GLIDE.set(key, g); return to; }
    const dt = Math.min(0.1, t - g.t); g.t = t;
    if (dt > 0) g.v += (to - g.v) * (1 - Math.exp(-dt * rate));
    if (Math.abs(g.v - to) < 0.3) g.v = to;
    return g.v;
  }
  // Menu rows in the workshop: words on the steel, a short amber bar marks the choice. No plates, no glow, nothing on a timer.
  function menuRowShop(ctx, it, x, y, w, h, sel, t, acc, defLabel) {
    const en = it.enabled !== false;
    ctx.save();
    if (sel) {
      ctx.fillStyle = 'rgba(14,9,5,0.28)'; ctx.fillRect(x, y, w, h);
      const my = glide('row:' + Math.round(x) + ':' + Math.round(w), y, t);
      ctx.fillStyle = en ? acc : '#8a8178'; ctx.fillRect(x, Math.round(my) + 7, 3, h - 14);
    }
    ctx.fillStyle = 'rgba(255,236,210,0.07)'; ctx.fillRect(x + 16, y + h + 3, w - 16, 1);
    const lc = !en ? C.faint : sel ? C.white : C.dim;
    const hasSub = !!it.sub;
    const vw = it.value != null && it.value !== '' ? tw(ctx, String(it.value).toUpperCase(), 15, 700, 1.5) + 14 : 0;
    const lab = fit(ctx, String(it.label || defLabel).toUpperCase(), w - 34 - vw, 19, 700, 2.5);
    txt(ctx, lab, x + 20, y + (hasSub ? h / 2 - 1 : h / 2 + 7), 19, lc, 'left', 700, 2.5);
    if (hasSub) txt(ctx, fit(ctx, it.sub, w - 40 - vw, 12, 600), x + 20, y + h / 2 + 14, 12, en ? (sel ? C.text : C.faint) : C.faint, 'left', 600);
    if (vw) txt(ctx, String(it.value).toUpperCase(), x + w - 12, y + h / 2 + 6, 15, en ? (sel ? acc : A(acc, 0.7)) : C.faint, 'right', 700, 1.5);
    ctx.restore();
  }
  function menuRow(ctx, it, x, y, w, h, sel, t, acc = C.p1, defLabel = '') {
    it.rect = { x, y, w, h };
    if (MENU) { menuRowShop(ctx, it, x, y, w, h, sel, t, acc, defLabel); return; }
    const en = it.enabled !== false;
    ctx.save();
    if (sel) {
      const pulse = 0.5 + 0.5 * Math.sin(t * 5);
      chamfer(ctx, x, y, w, h, 8);
      const g = ctx.createLinearGradient(x, 0, x + w, 0);
      g.addColorStop(0, A(acc, 0.28));
      g.addColorStop(1, A(acc, 0.04));
      ctx.fillStyle = g;
      ctx.fill();
      ctx.strokeStyle = A(acc, 0.5 + 0.3 * pulse);
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = acc;
      ctx.fillRect(x, y + 8, 3, h - 16);
      ctx.beginPath();
      const ax = x - 14 + Math.sin(t * 5) * 2;
      ctx.moveTo(ax, y + h / 2 - 6); ctx.lineTo(ax + 7, y + h / 2); ctx.lineTo(ax, y + h / 2 + 6); ctx.closePath();
      ctx.fill();
    } else {
      chamfer(ctx, x, y, w, h, 8);
      ctx.fillStyle = rgbaD(0.5);
      ctx.fill();
      ctx.strokeStyle = rgbaC(0.1);
      ctx.stroke();
    }
    const lc = !en ? C.faint : sel ? C.white : C.text;
    const hasSub = !!it.sub;
    txt(ctx, String(it.label || defLabel).toUpperCase(), x + 18, y + (hasSub ? h / 2 - 1 : h / 2 + 7), 20, lc, 'left', 700, 3);
    if (hasSub) txt(ctx, fit(ctx, it.sub, w - 110, 12, 500), x + 18, y + h / 2 + 14, 12, en ? C.dim : C.faint, 'left', 500);
    if (it.value != null && it.value !== '') {
      txt(ctx, String(it.value).toUpperCase(), x + w - 16, y + h / 2 + 6, 15, en ? acc : C.faint, 'right', 700, 2);
    }
    ctx.restore();
  }

  // ---------------------------------------------------------------- title: the home screen
  const RMQ = (() => { try { return window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null; } catch (e) { return null; } })();
  const TS = { t0: null, last: null, pic: null, still: null };
  function stillNow() { return TS.still != null ? !!TS.still : !!(RMQ && RMQ.matches); }
  // The home screen: one close shot (title.js), the name and four words of menu on the dark side of it. No plate, nothing else.
  function title(ctx, t, menu) {
    t = num(t); const W = VW(), H = VH(), still = stillNow(), x0 = -EX(), w = W + 2 * EX();
    if (TS.t0 == null) { TS.t0 = t; TS.last = t; }
    let dt = t - TS.last; TS.last = t; if (!(dt > 0 && dt < 0.25)) dt = 0;
    const e = still ? 99 : t - TS.t0, fade = (d, len) => clamp((e - d) / len), items = (menu && menu.items) || [];
    ctx.save();
    ctx.fillStyle = '#050403'; ctx.fillRect(x0, 0, w, H);
    let drawn = false; if (G.titleScene) try { drawn = G.titleScene.draw(ctx, { x: x0, w, h: H, t, dt, still: !!TS.still, two: !!(G.S && G.S.coop) }); } catch (err) { drawn = false; }
    if (!drawn) TS.pic = null; else if (TS.pic == null) TS.pic = e < 1 ? t : t - 9;
    const dark = drawn && !still ? 1 - ease(clamp((t - TS.pic) / 1.4)) : 0; if (dark > 0) { ctx.fillStyle = `rgba(5,4,3,${dark})`; ctx.fillRect(x0, 0, w, H); }
    // on narrow windows the helmet comes closer to the words: keep that side dark
    const mx = Math.max(x0 + w * 0.066, x0 + 40); { const g = ctx.createLinearGradient(x0, 0, x0 + Math.max(w * 0.46, 420), 0); g.addColorStop(0, 'rgba(5,4,3,.62)'); g.addColorStop(0.7, 'rgba(5,4,3,.42)'); g.addColorStop(1, 'rgba(5,4,3,0)'); ctx.fillStyle = g; ctx.fillRect(x0, 0, w, H); }
    const cap = 41, art = logoArt(cap);
    ctx.save(); ctx.globalAlpha *= fade(0, 0.8); logo(ctx, mx - 24 + art.W / 2, 176, 0, cap); ctx.restore();
    const my = 292, mh = 46, mw = 300;
    ctx.save(); ctx.globalAlpha *= fade(0.3, 0.6);
    items.forEach((it, i) => {
      const y = my + i * mh, sel = menu.sel === i, k = glide('home' + i, sel ? 1 : 0, t), en = it.enabled !== false; it.rect = { x: mx - 14, y, w: mw, h: mh };
      if (k > 0.01) { ctx.fillStyle = A('#ffb35c', k); ctx.fillRect(mx, y + mh / 2 - 9, 3, 18); }
      txt(ctx, String(it.label || '').toUpperCase(), mx + 16 * k, y + mh / 2 + 8, 23, !en ? C.faint : sel ? C.white : 'rgba(226,208,184,.62)', 'left', 700, 3);
      if (it.sub) txt(ctx, it.sub, mx + 16 * k, y + mh / 2 + 22, 12, 'rgba(226,208,184,.5)', 'left', 600);
    });
    ctx.restore();
    txt(ctx, 'v1.0', x0 + w - 20, H - 16, 11, 'rgba(226,208,184,.3)', 'right', 600, 1);
    ctx.restore();
  }
  function controlsCard(ctx, x, y, w, h) {
    panel(ctx, x, y, w, h, C.p1);
    txt(ctx, 'CONTROLS', x + 18, y + 26, 14, C.white, 'left', 700, 3);
    const rows = [
      ['Move', 'WASD', 'L-Stick', ''],
      ['Aim by hand', 'Mouse', 'R-Stick (hold)', ''],
      ['Fire', 'LMB', 'R2', 'RT'],
      ['Alt-fire', 'RMB / E', 'L2 / R1', 'LT / RB'],
      ['Dash · Vault', 'Space / Shift', 'Cross / Circle', 'A / B'],
      ['Interact · Melee', 'F  ·  V / MMB', 'Square', 'X'],
      ['Gadgets (4)', '1 2 3 4', 'D-Pad', 'D-Pad'],
      ['Quick gadget', 'Q', 'Triangle', 'Y'],
      ['Map', 'M', 'Touchpad', 'View'],
      ['Pause', 'Esc', 'Options', 'Menu'],
    ];
    const cA = x + 16, cK = x + Math.round(w * 0.3), cP = x + Math.round(w * 0.565), cX = x + w - 16;
    const hy = y + 46;
    txt(ctx, 'ACTION', cA, hy, 11, C.p1, 'left', 700, 1.5);
    txt(ctx, 'KEYBOARD', cK, hy, 11, C.p1, 'left', 700, 1.5);
    txt(ctx, 'PS5', cP, hy, 11, C.p1, 'left', 700, 1.5);
    txt(ctx, 'XBOX', cX, hy, 11, C.dim, 'right', 700, 1.5);
    ctx.fillStyle = A(C.p1, 0.35); ctx.fillRect(x + 14, hy + 5, w - 28, 1);
    const RH = 19;
    rows.forEach(([a, k, ps, xb], i) => {
      const ry = hy + 9 + i * RH;
      if (i % 2) { ctx.fillStyle = 'rgba(255,240,220,0.035)'; ctx.fillRect(x + 12, ry - 1, w - 24, RH); }
      txt(ctx, a, cA, ry + 13, 13, C.text, 'left', 600);
      keycap(ctx, cK, ry, k, 11, C.white, 'left');
      keycap(ctx, cP, ry, ps, 11, C.white, 'left');
      if (xb) txt(ctx, xb, cX, ry + 13, 11, C.dim, 'right', 700, 0.5);
    });
    let oy = hy + 9 + rows.length * RH + 6;
    txt(ctx, fit(ctx, 'Hold fire to shoot. Aiming is automatic.', w - 32, 12, 700), x + 16, oy + 9, 12, C.p1, 'left', 700);
    oy += 16;
    for (const l of wrap(ctx, 'Dash into low cover to vault it. Hold interact by a downed partner to revive.', w - 32, 11, 600)) {
      txt(ctx, l, x + 16, oy + 8, 11, C.dim, 'left', 600); oy += 14;
    }
    for (const l of wrap(ctx, 'Gun overheated? Tap fire again inside the bright window to overclock it.', w - 32, 11, 600)) {
      txt(ctx, l, x + 16, oy + 8, 11, C.dim, 'left', 600); oy += 14;
    }
    oy += 8;
    // P2 keyboard
    txt(ctx, 'P2 ON KEYBOARD', x + 16, oy + 10, 11, C.p2, 'left', 700, 2);
    txt(ctx, 'auto-aim', x + w - 16, oy + 10, 11, C.dim, 'right', 600, 1);
    const p2 = [['Arrows', 'move'], ['/', 'fire'], ['. / R-Shift', 'dash · vault'], [',', 'alt'], ['K', 'melee'], ['Enter', 'interact'], ['7 8 9 0', 'gadgets']];
    let px = x + 16, pyy = oy + 16;
    for (const [k, a] of p2) {
      const need = tw(ctx, k, 11, 700) + 10 + 4 + tw(ctx, a, 12, 600) + 11;
      if (px + need > x + w - 12) { px = x + 16; pyy += 21; }
      const kw = keycap(ctx, px, pyy, k, 11, C.p2);
      txt(ctx, a, px + kw + 4, pyy + 14, 12, C.text, 'left', 600);
      px += need;
    }
  }

  // ---------------------------------------------------------------- terminal
  // the two buttons that switch between P1 and P2 (workshop upgrades): shoulder buttons on a pad, Q and E on a keyboard
  function flipKeys(info) {
    let pads = [];
    try { pads = [...(navigator.getGamepads ? navigator.getGamepads() : [])].filter((g) => g && g.connected); } catch (e) { /* none */ }
    if (!pads.length && !num(info && info.pads)) return ['Q', 'E'];
    return pads.some((g) => /xbox|xinput|045e/i.test(g.id)) ? ['LB', 'RB'] : ['L1', 'R1'];
  }
  function terminal(ctx, t, menu, info) {
    t = num(t);
    info = info || {};
    const W = VW(), H = VH();
    ctx.save();
    skyBase(ctx, '#02050a', '#06121c');
    hexGrid(ctx, t, 0.035);
    orbs(ctx, t * 0.6, 0.6);
    // reconstitution chamber rings (right)
    if (!MENU) {
    ctx.save();
    ctx.translate(760, 300);
    for (let i = 0; i < 4; i++) {
      ctx.save();
      ctx.rotate(t * (0.12 + i * 0.05) * (i % 2 ? -1 : 1));
      ctx.strokeStyle = A(i % 2 ? C.vest : C.p1, 0.07 + i * 0.015);
      ctx.lineWidth = 1 + (i === 1 ? 2 : 0);
      ctx.setLineDash(i % 2 ? [4, 10] : [60, 20, 8, 20]);
      ctx.beginPath(); ctx.arc(0, 0, 150 + i * 46, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
    // sweep line
    const sy = (t * 60) % (H + 80) - 40;
    const sg = ctx.createLinearGradient(0, sy - 40, 0, sy);
    sg.addColorStop(0, rgbaC(0));
    sg.addColorStop(1, rgbaC(0.06));
    ctx.fillStyle = sg;
    ctx.fillRect(-EX(), sy - 40, W + 2 * EX(), 40);
    }

    // header
    txt(ctx, "MOM'S WORKSHOP", 40, 58, 34, C.white, 'left', 700, 6);
    txt(ctx, 'GOOD AS NEW BY BREAKFAST  ·  YOU KEEP YOUR VESTIGE', 42, 80, 12, C.dim, 'left', 600, 2.5);
    // story goal tracker (or idle status light)
    const pr = info.progress;
    if (pr && pr.need) {
      const px = 600, py = 26, pw = 320, phh = 60;
      panel(ctx, px, py, pw, phh, C.gold, { c: 8, tick: 0.8, edge: 0.35 });
      txt(ctx, 'OBJECTIVE', px + 14, py + 18, 11, C.gold, 'left', 700, 2.5);
      const hv = Math.max(0, num(pr.have)), nd = Math.max(1, num(pr.need, 1));
      txt(ctx, hv + ' / ' + nd, px + pw - 14, py + 19, 14, '#fff3d0', 'right', 700, 1);
      txt(ctx, fit(ctx, pr.label || '', pw - 28, 13, 600), px + 14, py + 37, 13, C.text, 'left', 600);
      // segmented goal pips
      const segW = (pw - 28 - (nd - 1) * 3) / nd;
      for (let i = 0; i < nd; i++) {
        const sx = px + 14 + i * (segW + 3);
        ctx.fillStyle = i < hv ? C.gold : 'rgba(255,211,107,0.15)';
        ctx.fillRect(sx, py + 45, Math.max(2, segW), 5);
        if (i < hv) glowAt(ctx, C.gold, sx + segW / 2, py + 47, 3, 0.25);
      }
    } else {
      const blink = Math.sin(t * 3) > 0;
      ctx.fillStyle = blink ? C.p2 : A(C.p2, 0.3);
      ctx.beginPath(); ctx.arc(W - 46, 52, 4, 0, Math.PI * 2); ctx.fill();
      txt(ctx, 'ANCHOR STABLE', W - 56, 56, 11, C.p2, 'right', 700, 2);
    }

    const items = (menu && menu.items) || [];
    const ups = [], others = [], who = [], cols = info.colors || [C.p1, C.p2];
    items.forEach((it, i) => (it.kind === 'who' ? who : it.kind === 'upgrade' || !it.kind ? ups : others).push([it, i]));
    const sel = menu ? menu.sel : -1;

    // upgrade list
    const lx = 40, ly = 102, lw = 540;
    const rh = Math.min(54, Math.max(36, Math.floor(452 / Math.max(1, ups.length)) - 6));
    const lh = Math.min(500, 46 + ups.length * (rh + 6) + 6);
    panel(ctx, lx, ly, lw, lh, C.p1);
    txt(ctx, 'UPGRADES', lx + 16, ly + 24, 12, C.p1, 'left', 700, 3);
    for (const [it, i] of who) {                             // co-op: each player shops with their own vestige
      const TX = lx + 166, fk = flipKeys(info);
      it.rect = { x: TX, y: ly + 7, w: 162, h: 25 }; it.tabRects = [];
      txt(ctx, fk[0], TX - 6, ly + 24, 11, C.dim, 'right', 700, 0.5);           // the shoulder buttons that switch between the two
      txt(ctx, fk[1], TX + 168, ly + 24, 11, C.dim, 'left', 700, 0.5);
      for (let k = 0; k < 2; k++) {
        const tx = TX + k * 83, on = num(info.who) === k, col = cols[k] || C.p1, v = String(Math.floor(num((info.vestiges || [])[k])));
        it.tabRects.push({ x: tx, y: ly + 7, w: 79, h: 25 });
        chamfer(ctx, tx, ly + 7, 79, 25, 6); ctx.fillStyle = on ? col : rgbaD(0.8); ctx.fill();
        ctx.strokeStyle = sel === i && on ? C.white : A(col, on ? 1 : 0.5); ctx.lineWidth = sel === i && on ? 2 : 1; ctx.stroke();
        txt(ctx, 'P' + (k + 1), tx + 10, ly + 24, 13, on ? C.ink : col, 'left', 700, 1);
        vestGlyph(ctx, tx + 38, ly + 19.5, 5, on ? C.ink : C.vest); txt(ctx, v, tx + 47, ly + 24, 12, on ? C.ink : C.text, 'left', 700);
      }
    }
    txt(ctx, 'LEVEL', lx + lw - 178, ly + 24, 11, C.faint, 'left', 700, 2);
    txt(ctx, 'COST', lx + lw - 16, ly + 24, 11, C.faint, 'right', 700, 2);
    ups.forEach(([it, i], k) => upgradeRow(ctx, it, lx + 12, ly + 38 + k * (rh + 6), lw - 24, rh, sel === i, t));

    // right column
    const ix = 600, iw = 320;
    let oy = 102;
    const find = (k) => others.filter(([it]) => it.kind === k);
    const cont = find('continue');
    for (const [it, i] of cont) {
      it.rect = { x: ix, y: oy, w: iw, h: 60 };
      bigButton(ctx, it, ix, oy, iw, 60, sel === i, t, C.gold, it.sub, true);
      oy += 68;
    }
    // vestige + stats
    const ih = 112;
    panel(ctx, ix, oy, iw, ih, C.vest);
    txt(ctx, info.coop ? 'P' + (num(info.who) + 1) + ' VESTIGE' : 'VESTIGE', ix + 16, oy + 22, 11, C.vest, 'left', 700, 3);
    vestGlyph(ctx, ix + 27, oy + 45, 10);
    ctx.save();
    ctx.shadowColor = C.vest; ctx.shadowBlur = 14;
    txt(ctx, String(Math.floor(num(info.vestige))), ix + 44, oy + 56, 30, '#eef0ff', 'left', 700);
    ctx.restore();
    const stats = [['LOOPS', info.loops], ['BEST FLOOR', info.bestFloor], ['DEPTH', info.wins], ['KILLS', info.kills]];
    const sw4 = (iw - 32) / 4;
    stats.forEach(([k, val], i) => {
      const cx = ix + 16 + i * sw4, cy = oy + 70;
      ctx.fillStyle = 'rgba(169,184,255,0.14)';
      ctx.fillRect(cx, cy, sw4 - 8, 1);
      txt(ctx, k, cx, cy + 14, 11, C.dim, 'left', 700, 1);
      txt(ctx, String(num(val)), cx, cy + 34, 17, C.white, 'left', 700);
    });
    oy += ih + 8;
    for (const [it, i] of find('players')) {
      it.rect = { x: ix, y: oy, w: iw, h: 46 };
      squadRow(ctx, it, info, ix, oy, iw, sel === i, t, 46);
      oy += 52;
      if (/2/.test(info.playersLabel || it.label || '')) { deviceHint(ctx, info, ix, oy, iw); oy += 72; }
    }
    for (const [it, i] of find('begin')) {
      const hb = cont.length ? 50 : 60;
      it.rect = { x: ix, y: oy, w: iw, h: hb };
      bigButton(ctx, it, ix, oy, iw, hb, sel === i, t, C.p1, cont.length ? (it.sub || 'Start a fresh loop') : '', !cont.length);
      oy += hb + 8;
    }
    // secondary row: locker / archive / back (and any unknown kinds)
    const small = others.filter(([it]) => !['continue', 'players', 'begin'].includes(it.kind));
    if (small.length) {
      // up to 3 per row; 4 split 2+2, 5 split 3+2
      const g = 8, rows = [];
      const per = small.length <= 2 ? small.length : 2;
      for (let k = 0; k < small.length; k += per) rows.push(small.slice(k, k + per));
      const bh = rows.length > 2 ? 32 : rows.length > 1 ? 36 : 40;
      const DEF = { options: 'Options', locker: 'Robot locker', codex: 'Archive', back: 'Title', load: 'Load game', feats: 'Achievements' };
      for (const row of rows) {
        const bw = (iw - g * (row.length - 1)) / row.length;
        row.forEach(([it, i], k) => smallButton(ctx, it, ix + k * (bw + g), oy, bw, bh, sel === i, t, DEF[it.kind] || ''));
        oy += bh + 6;
      }
    }
    vignette(ctx, 0.5);
    scanlines(ctx, 0.04);
    ctx.restore();
  }
  function smallButton(ctx, it, x, y, w, h, sel, t, def) {
    it.rect = { x, y, w, h };
    const acc = it.kind === 'back' ? C.dim : it.kind === 'delete' ? C.danger : it.kind === 'codex' || it.kind === 'feats' ? C.gold : it.kind === 'load' ? C.vest : C.p1;
    const en = it.enabled !== false;
    ctx.save();
    if (MENU) {
      if (sel) paintPlate(ctx, x, y, w, h, 7, en ? (it.kind === 'delete' ? C.danger : C.p1) : '#8a8178', true); else plate(ctx, x, y, w, h, null, { r: 7, rivets: false, stripe: false, flat: true });
      ctx.restore();
      ctx.save();
      const ix = x + 14, iy = y + h / 2, ic = sel ? C.ink : en ? acc : C.faint;
      ctx.strokeStyle = ic; ctx.fillStyle = ic; ctx.lineWidth = 1.5;
      if (it.kind === 'locker') { ctx.beginPath(); ctx.arc(ix, iy - 3, 4, 0, Math.PI * 2); ctx.stroke(); ctx.beginPath(); ctx.moveTo(ix - 6, iy + 7); ctx.quadraticCurveTo(ix, iy - 1, ix + 6, iy + 7); ctx.stroke(); }
      else if (it.kind === 'load') { ctx.strokeRect(ix - 6, iy - 6, 12, 12); ctx.fillRect(ix - 3, iy - 6, 6, 4); ctx.fillRect(ix - 4, iy + 1, 8, 1.4); ctx.fillRect(ix - 4, iy + 3.5, 8, 1.4); }
      else if (it.kind === 'feats') { ctx.beginPath(); ctx.moveTo(ix - 5, iy - 6); ctx.lineTo(ix + 5, iy - 6); ctx.lineTo(ix + 4, iy - 1); ctx.quadraticCurveTo(ix, iy + 3, ix - 4, iy - 1); ctx.closePath(); ctx.stroke(); ctx.fillRect(ix - 0.7, iy + 1, 1.4, 4); ctx.fillRect(ix - 4, iy + 5, 8, 1.6); }
      else if (it.kind === 'codex') { ctx.strokeRect(ix - 5, iy - 6, 10, 12); ctx.fillRect(ix - 3, iy - 3, 6, 1.2); ctx.fillRect(ix - 3, iy, 6, 1.2); ctx.fillRect(ix - 3, iy + 3, 4, 1.2); }
      else if (it.kind === 'delete') {                  // a small bin
        ctx.fillRect(ix - 6, iy - 6, 12, 1.6); ctx.fillRect(ix - 2, iy - 8, 4, 2);
        ctx.beginPath(); ctx.moveTo(ix - 5, iy - 3.5); ctx.lineTo(ix + 5, iy - 3.5); ctx.lineTo(ix + 4, iy + 7); ctx.lineTo(ix - 4, iy + 7); ctx.closePath(); ctx.stroke();
        for (const dx of [-2, 0, 2]) ctx.fillRect(ix + dx - 0.5, iy - 1.5, 1, 6.5);
      }
      else if (it.kind === 'options') { for (let k = 0; k < 3; k++) { const yy = iy - 5 + k * 5; ctx.fillRect(ix - 6, yy - 0.6, 12, 1.2); ctx.beginPath(); ctx.arc(ix + [-2, 3, -3][k], yy, 2, 0, Math.PI * 2); ctx.fill(); } }
      else { ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(ix + 3, iy - 5); ctx.lineTo(ix - 3, iy); ctx.lineTo(ix + 3, iy + 5); ctx.stroke(); }
      const lab = String(it.kind === 'locker' ? 'Robot locker' : it.label || def).toUpperCase();
      txt(ctx, fit(ctx, lab, w - 34, 12, 700, 0.8), x + 27, y + h / 2 + 4.5, 12, !en ? C.faint : sel ? C.ink : C.text, 'left', 700, 0.8);
      ctx.restore();
      return;
    }
    chamfer(ctx, x, y, w, h, 7);
    ctx.fillStyle = rgbaD(0.75);
    ctx.fill();
    if (sel) { ctx.fillStyle = A(acc, 0.24); ctx.fill(); }
    ctx.strokeStyle = sel ? A(acc, 0.8 + 0.2 * Math.sin(t * 5)) : A(acc, 0.28);
    ctx.lineWidth = 1;
    ctx.stroke();
    if (sel) { ctx.fillStyle = acc; ctx.fillRect(x + 10, y + h - 3, w - 20, 2); }
    // icon
    const ix = x + 14, iy = y + h / 2;
    ctx.strokeStyle = en ? acc : C.faint; ctx.fillStyle = en ? acc : C.faint; ctx.lineWidth = 1.4;
    if (it.kind === 'locker') { ctx.beginPath(); ctx.arc(ix, iy - 3, 4, 0, Math.PI * 2); ctx.stroke(); ctx.beginPath(); ctx.moveTo(ix - 6, iy + 7); ctx.quadraticCurveTo(ix, iy - 1, ix + 6, iy + 7); ctx.stroke(); }
    else if (it.kind === 'load') { ctx.strokeRect(ix - 6, iy - 6, 12, 12); ctx.fillRect(ix - 3, iy - 6, 6, 4); ctx.fillRect(ix - 4, iy + 1, 8, 1.4); ctx.fillRect(ix - 4, iy + 3.5, 8, 1.4); }
    else if (it.kind === 'feats') { ctx.beginPath(); ctx.moveTo(ix - 5, iy - 6); ctx.lineTo(ix + 5, iy - 6); ctx.lineTo(ix + 4, iy - 1); ctx.quadraticCurveTo(ix, iy + 3, ix - 4, iy - 1); ctx.closePath(); ctx.stroke(); ctx.fillRect(ix - 0.7, iy + 1, 1.4, 4); ctx.fillRect(ix - 4, iy + 5, 8, 1.6); }
    else if (it.kind === 'codex') { ctx.strokeRect(ix - 5, iy - 6, 10, 12); ctx.fillRect(ix - 3, iy - 3, 6, 1.2); ctx.fillRect(ix - 3, iy, 6, 1.2); ctx.fillRect(ix - 3, iy + 3, 4, 1.2); }
    else if (it.kind === 'options') { for (let k = 0; k < 3; k++) { const yy = iy - 5 + k * 5; ctx.fillRect(ix - 6, yy - 0.6, 12, 1.2); ctx.beginPath(); ctx.arc(ix + [-2, 3, -3][k], yy, 2, 0, Math.PI * 2); ctx.fill(); } }
    else { ctx.beginPath(); ctx.moveTo(ix + 3, iy - 5); ctx.lineTo(ix - 3, iy); ctx.lineTo(ix + 3, iy + 5); ctx.stroke(); }
    const lab = String(it.kind === 'locker' ? 'Robot locker' : it.label || def).toUpperCase();
    txt(ctx, fit(ctx, lab, w - 34, 11, 700, 0.8), x + 27, y + h / 2 + 4, 11, !en ? C.faint : sel ? C.white : C.text, 'left', 700, 0.8);
    ctx.restore();
  }
  function upgradeRow(ctx, it, x, y, w, h, sel, t) {
    it.rect = { x, y, w, h };
    const lvl = num(it.level), max = Math.max(1, num(it.max, 1));
    const maxed = lvl >= max || num(it.cost) <= 0;
    const afford = it.enabled !== false;
    ctx.save();
    chamfer(ctx, x, y, w, h, 7);
    if (sel) {
      const g = ctx.createLinearGradient(x, 0, x + w, 0);
      g.addColorStop(0, A(C.p1, 0.24));
      g.addColorStop(1, A(C.p1, 0.05));
      ctx.fillStyle = g;
    } else ctx.fillStyle = 'rgba(255,255,255,0.025)';
    ctx.fill();
    ctx.strokeStyle = sel ? A(C.p1, 0.7 + 0.2 * Math.sin(t * 5)) : rgbaC(0.1);
    ctx.lineWidth = 1;
    ctx.stroke();
    if (sel) { ctx.fillStyle = C.p1; ctx.fillRect(x, y + 6, 3, h - 12); }
    const twoLine = h >= 44 && it.sub;
    txt(ctx, fit(ctx, String(it.label || '').toUpperCase(), w - 230, 16, 700, 2), x + 14, y + (twoLine ? h / 2 - 2 : h / 2 + 6), 16, maxed ? C.gold : C.white, 'left', 700, 2);
    if (twoLine) txt(ctx, fit(ctx, it.sub, w - 200, 12, 500), x + 14, y + h / 2 + 14, 12, C.dim, 'left', 500);
    // pips
    const pipW = Math.min(14, 100 / max - 3);
    const px = x + w - 178;
    for (let i = 0; i < max; i++) {
      const bx = px + i * (pipW + 3), by = y + h / 2 - 5;
      chamfer(ctx, bx, by, pipW, 10, 3);
      if (i < lvl) { ctx.fillStyle = maxed ? C.gold : C.p1; ctx.fill(); }
      else { ctx.strokeStyle = rgbaC(0.35); ctx.stroke(); }
    }
    // cost
    if (maxed) txt(ctx, 'MAX', x + w - 14, y + h / 2 + 6, 15, C.gold, 'right', 700, 3);
    else {
      const cs = String(num(it.cost));
      const cc = afford ? C.vest : C.danger;
      txt(ctx, cs, x + w - 14, y + h / 2 + 6, 17, cc, 'right', 700);
      vestGlyph(ctx, x + w - 24 - tw(ctx, cs, 17, 700), y + h / 2, 6, cc);
    }
    ctx.restore();
  }
  function squadRow(ctx, it, info, x, y, w, sel, t, h = 50) {
    ctx.save();
    panel(ctx, x, y, w, h, sel ? C.p2 : C.p1, { c: 8, tick: sel ? 1 : 0.4, edge: sel ? 0.6 : 0.2, fill: sel ? 'rgba(14,26,18,0.8)' : C.glass });
    txt(ctx, 'SQUAD', x + 16, y + h / 2 - 6, 11, C.dim, 'left', 700, 2);
    const lab = info.playersLabel || it.value || it.label || '1 PLAYER';
    txt(ctx, String(lab).toUpperCase(), x + 16, y + h / 2 + 14, 18, C.white, 'left', 700, 3);
    const two = /2/.test(lab);
    for (let k = 0; k < 2; k++) {
      const on = k === 0 || two;
      const cx = x + w - 92 + k * 26, cy = y + h / 2;
      ctx.beginPath(); ctx.arc(cx, cy - 4, 5, 0, Math.PI * 2);
      ctx.moveTo(cx - 9, cy + 11); ctx.quadraticCurveTo(cx, cy - 2, cx + 9, cy + 11);
      ctx.fillStyle = on ? ((info.colors || [])[k] || (k ? C.p2 : C.p1)) : 'rgba(255,255,255,0.12)';
      ctx.fill();
    }
    const ax = x + w - 24 + (sel ? Math.sin(t * 5) * 1.5 : 0);
    ctx.fillStyle = sel ? C.p2 : C.dim;
    const my = y + h / 2;
    ctx.beginPath(); ctx.moveTo(ax - 4, my - 7); ctx.lineTo(ax + 3, my); ctx.lineTo(ax - 4, my + 7); ctx.fill();
    ctx.beginPath(); ctx.moveTo(x + w - 42, my - 7); ctx.lineTo(x + w - 49, my); ctx.lineTo(x + w - 42, my + 7); ctx.fill();
    ctx.restore();
  }
  function deviceHint(ctx, info, x, y, w) {
    const pads = num(info.pads);
    let a, b;
    if (pads <= 0) { a = 'Keyboard + Mouse'; b = 'Keyboard arrows (auto-aim)'; }
    else if (pads === 1) { a = 'Keyboard + Mouse'; b = 'Gamepad'; }
    else { a = 'Gamepad 1 (or Keyboard + Mouse)'; b = 'Gamepad 2'; }
    ctx.save();
    chamfer(ctx, x, y, w, 66, 6);
    ctx.fillStyle = rgbaD(0.7);
    ctx.fill();
    ctx.strokeStyle = 'rgba(157,255,122,0.25)';
    ctx.stroke();
    txt(ctx, 'CONTROLS  ·  ' + pads + ' CONTROLLER' + (pads === 1 ? '' : 'S') + ' FOUND', x + 12, y + 16, 11, C.dim, 'left', 700, 1.5);
    const row = (lab, col, s, ry) => {
      chamfer(ctx, x + 12, ry - 11, 24, 15, 3);
      ctx.fillStyle = col; ctx.fill();
      txt(ctx, lab, x + 24, ry, 11, C.ink, 'center', 700);
      txt(ctx, fit(ctx, s, w - 60, 13, 600), x + 44, ry + 1, 13, C.text, 'left', 600);
    };
    row('P1', (info.colors || [])[0] || C.p1, a, y + 36);
    row('P2', (info.colors || [])[1] || C.p2, b, y + 56);
    ctx.restore();
  }
  // large call-to-action button (begin / continue loop)
  function bigButton(ctx, it, x, y, w, h, sel, t, acc, sub, primary) {
    const en = it.enabled !== false;
    if (MENU) {
      ctx.save();
      plate(ctx, x, y, w, h, null, { r: 10, rivets: false, stripe: false, flat: true });
      if (sel) { rrect(ctx, x, y, w, h, 10); ctx.strokeStyle = A(en ? acc : '#8a8178', 0.85); ctx.lineWidth = 1.5; ctx.stroke(); ctx.fillStyle = en ? acc : '#8a8178'; ctx.fillRect(x + 1, y + 10, 3, h - 20); }
      const cy = y + h / 2, r = Math.min(10, h * 0.2);
      if (sel) screwBolt(ctx, 'big:' + (it.id || it.label) + ':' + Math.round(x) + ':' + Math.round(y), x + 28, cy, r, t);
      else bolt(ctx, x + 28, cy, r * 0.9, 0.3, '#a8a095');
      const size = primary ? 22 : 18;
      const lab = fit(ctx, String(it.label || 'BEGIN LOOP').toUpperCase(), w - 70, size, 700, 2.5);
      txt(ctx, lab, x + 52, sub ? cy + 2 : cy + size * 0.35, size, !en ? C.faint : sel ? C.white : C.dim, 'left', 700, 2.5);
      if (sub) txt(ctx, fit(ctx, sub, w - 70, 12, 600), x + 53, cy + 18, 12, en ? (sel ? C.text : C.faint) : C.faint, 'left', 600, 0.5);
      ctx.restore();
      return;
    }
    const acc2 = acc === C.gold ? '#ff9f4a' : '#3a8cff';
    ctx.save();
    const pulse = 0.5 + 0.5 * Math.sin(t * 3.5);
    if (sel || primary) glowAt(ctx, acc, x + w / 2, y + h / 2, 50, (sel ? 0.18 : 0.08) + 0.1 * pulse);
    chamfer(ctx, x, y, w, h, 12);
    ctx.fillStyle = rgbaD(0.85);
    ctx.fill();
    const g = ctx.createLinearGradient(x, y, x + w, y + h);
    const k = sel ? 1 : primary ? 0.55 : 0.3;
    g.addColorStop(0, A(acc, 0.5 * k));
    g.addColorStop(1, A(acc2, 0.4 * k));
    ctx.fillStyle = en ? g : 'rgba(255,255,255,0.05)';
    ctx.fill();
    ctx.strokeStyle = sel ? mix(acc, '#ffffff', 0.7) : A(acc, primary ? 0.7 : 0.4);
    ctx.lineWidth = sel ? 2 : 1;
    ctx.stroke();
    // loop ring icon
    const cy = y + h / 2, r = Math.min(11, h * 0.2);
    ctx.strokeStyle = C.white;
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(x + 30, cy, r, 0.6 + t * 2, Math.PI * 1.7 + t * 2); ctx.stroke();
    const ea = Math.PI * 1.7 + t * 2;
    ctx.fillStyle = C.white;
    ctx.beginPath(); ctx.arc(x + 30 + Math.cos(ea) * r, cy + Math.sin(ea) * r, 2.5, 0, Math.PI * 2); ctx.fill();
    const size = primary ? 22 : 18;
    const lab = fit(ctx, String(it.label || 'BEGIN LOOP').toUpperCase(), w - 70, size, 700, 3);
    ctx.save();
    ctx.shadowColor = acc; ctx.shadowBlur = sel ? 16 : 0;
    txt(ctx, lab, x + 52, sub ? cy + 2 : cy + size * 0.35, size, en ? C.white : C.faint, 'left', 700, 3);
    ctx.restore();
    if (sub) txt(ctx, fit(ctx, sub, w - 70, 12, 600), x + 53, cy + 18, 12, en ? mix(acc, '#ffffff', 0.5) : C.faint, 'left', 600, 0.5);
    ctx.restore();
  }

  // ---------------------------------------------------------------- robot locker
  const previews = [null, null];
  function previewFor(i, look, color, t) {
    const p = previews[i] || (previews[i] = { x: 0, y: 0, vx: 0, vy: 0, aim: 0, look: null, color: '#7ff7ff', sinceFire: 9, meleeCd: 0, dashT: 0, inv: 0, hurtT: 0, shield: 0, z: 0, landT: 0, downed: false, id: i, r: 10 });
    p.look = look; p.color = color || (i ? C.p2 : C.p1); p.aim = t * 0.5 + i * 0.6;
    return p;
  }
  function drawFigure(ctx, p, t, x, y, sc, a) {
    if (MENU) { standFigure(ctx, p, t, x, y + sc * 13, sc, a); return; }
    ctx.save();
    ctx.globalAlpha *= a;
    // pedestal
    ctx.save();
    ctx.translate(x, y + sc * 13);
    ctx.scale(1, 0.32);
    const pg = ctx.createRadialGradient(0, 0, 0, 0, 0, sc * 22);
    pg.addColorStop(0, A(p.color, 0.35)); pg.addColorStop(1, A(p.color, 0));
    ctx.fillStyle = pg;
    ctx.beginPath(); ctx.arc(0, 0, sc * 22, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = A(p.color, 0.6); ctx.lineWidth = 2 / 0.32 * 0.5;
    ctx.beginPath(); ctx.arc(0, 0, sc * 16, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([sc * 2, sc * 3]);
    ctx.lineDashOffset = -t * sc * 6;
    ctx.strokeStyle = A(p.color, 0.35);
    ctx.beginPath(); ctx.arc(0, 0, sc * 19, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
    // holo column
    const hg = ctx.createLinearGradient(0, y - sc * 26, 0, y + sc * 13);
    hg.addColorStop(0, A(p.color, 0)); hg.addColorStop(1, A(p.color, 0.05));
    ctx.fillStyle = hg;
    ctx.fillRect(x - sc * 16, y - sc * 26, sc * 32, sc * 39);
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(sc, sc);
    let drawn = false;
    if (G.art && typeof G.art.drawPlayer === 'function') {
      try { G.art.drawPlayer(ctx, p, t); drawn = true; } catch (e) { drawn = false; }
    }
    if (!drawn) {
      // fallback silhouette until art.js is present
      glowAt(ctx, p.color, 0, 0, 10, 0.5);
      ctx.fillStyle = '#0d1520'; ctx.strokeStyle = p.color; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(0, 0, 10, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.rotate(p.aim);
      ctx.fillStyle = p.color;
      ctx.fillRect(4, -2.5, 10, 5);
      ctx.beginPath(); ctx.ellipse(3, 0, 3, 5.5, 0, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
    // scan line sweep
    const sy = y - sc * 24 + ((t * 0.6) % 1) * sc * 36;
    ctx.fillStyle = A(p.color, 0.25);
    ctx.fillRect(x - sc * 14, sy, sc * 28, 1);
    ctx.restore();
  }
  function arrowBtn(ctx, x, y, s, dir, hot, col) {
    chamfer(ctx, x, y, s, s, 5);
    ctx.fillStyle = hot ? A(col, 0.25) : 'rgba(255,255,255,0.04)';
    ctx.fill();
    ctx.strokeStyle = hot ? col : rgbaC(0.25);
    ctx.lineWidth = 1;
    ctx.stroke();
    const cx = x + s / 2, cy = y + s / 2;
    ctx.fillStyle = hot ? C.white : C.dim;
    ctx.beginPath();
    ctx.moveTo(cx - 3 * dir, cy - 6); ctx.lineTo(cx + 4 * dir, cy); ctx.lineTo(cx - 3 * dir, cy + 6);
    ctx.closePath(); ctx.fill();
  }
  function padlock(ctx, x, y, k, col) {
    ctx.save();
    ctx.translate(x, y); ctx.scale(k, k);
    ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(0, -2, 3.5, Math.PI, 0); ctx.stroke();
    ctx.fillRect(-5, -2, 10, 8);
    ctx.restore();
  }
  // ---------------------------------------------------------------- the bench: robot locker and couch play
  // One dark workshop seen side-on. Each robot stands on its own stand under its own lamp; the choices are plain type
  // on the robot's outer side, each at the height of the part it changes. The robot is the picture.
  // Couch play: a player steps up with their own controller; the little controller under the stand lights what they press.
  const BEN = { FEET: 498, SC: 7.1, SPOT2: [304, 656], SPOT1: 356, EDGE: 140, LAMP: -6, NARROW: [322, 638], EDGE_N: 132 };
  const benchWide = () => EX() >= 40;                                               // a 16:9 screen has room at the sides; 3:2 brings the stands in a little
  const ROWU = { character: -45, head: -30, body: -14, color: 3 };                 // each row at the height of its part, in robot units above the hips
  const PART = { head: 54, body: 74, color: 38 };                                  // where a leader line stops: just short of the robot's outline
  const COUCH = { aim: [Math.PI / 2, Math.PI / 2], last: 0, look: ['', ''], lookT: [-9, -9], val: new Map() };
  const GLYPH = { cross: 1, circle: 1, square: 1, triangle: 1 };
  // a key cap in the locker's style; PlayStation face buttons get their shape instead of the word. Returns the width.
  function couchCap(ctx, x, cy, label, size = 13, align = 'left', hot) {
    label = String(label == null ? '' : label);
    const g = GLYPH[label.toLowerCase()] ? label.toLowerCase() : null;
    const w = g ? size + 12 : Math.max(size + 12, tw(ctx, label, size, 700, 0.5) + 14), h = size + 9;
    const kx = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x;
    rrect(ctx, kx, cy - h / 2, w, h, 5); ctx.fillStyle = hot || '#1b1713'; ctx.fill();
    ctx.strokeStyle = 'rgba(255,240,215,0.6)'; ctx.lineWidth = 1.2; ctx.stroke();
    const ink = hot ? C.ink : '#fff3dc';
    if (g) {
      const r = size * 0.34, cx = kx + w / 2;
      ctx.save(); ctx.strokeStyle = ink; ctx.lineWidth = 1.8; ctx.lineCap = 'round'; ctx.beginPath();
      if (g === 'cross') { ctx.moveTo(cx - r, cy - r); ctx.lineTo(cx + r, cy + r); ctx.moveTo(cx + r, cy - r); ctx.lineTo(cx - r, cy + r); }
      else if (g === 'circle') ctx.arc(cx, cy, r, 0, TAU);
      else if (g === 'square') ctx.rect(cx - r * 0.85, cy - r * 0.85, r * 1.7, r * 1.7);
      else { ctx.moveTo(cx, cy - r); ctx.lineTo(cx + r * 1.05, cy + r * 0.75); ctx.lineTo(cx - r * 1.05, cy + r * 0.75); ctx.closePath(); }
      ctx.stroke(); ctx.restore();
    } else txt(ctx, label, kx + w / 2, cy + 0.5, size, ink, 'center', 700, 0.5, 'middle');
    return w;
  }
  const capW = (ctx, label, size) => (GLYPH[String(label).toLowerCase()] ? size + 12 : Math.max(size + 12, tw(ctx, String(label), size, 700, 0.5) + 14));
  // the stand: a turned steel disc on the floor
  function pedestal(ctx, x, feetY, r, light) {
    ctx.save();
    ctx.translate(x, feetY); ctx.scale(1, 0.26);
    ctx.beginPath(); ctx.arc(0, 26, r * 1.12, 0, TAU); ctx.fillStyle = 'rgba(0,0,0,0.45)'; ctx.fill();
    ctx.fillStyle = '#2a2521'; ctx.fillRect(-r, 0, r * 2, 26); ctx.beginPath(); ctx.arc(0, 26, r, 0, Math.PI); ctx.fill();   // the rim
    ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU);
    const g = ctx.createLinearGradient(-r, 0, r, 0);
    g.addColorStop(0, '#4a443e'); g.addColorStop(0.45, '#a39b90'); g.addColorStop(0.6, '#8a8279'); g.addColorStop(1, '#3a3530');
    ctx.fillStyle = g; ctx.fill(); ctx.strokeStyle = STEEL.dark; ctx.lineWidth = 2 / 0.26; ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 0, r * 0.78, 0, TAU); ctx.strokeStyle = 'rgba(0,0,0,0.28)'; ctx.lineWidth = 1.5 / 0.26; ctx.stroke();
    ctx.fillStyle = '#d9d2c6';
    for (let k = 0; k < 6; k++) { const a = k * TAU / 6 + 0.3; ctx.beginPath(); ctx.ellipse(Math.cos(a) * r * 0.89, Math.sin(a) * r * 0.89, 2, 2 / 0.26, 0, 0, TAU); ctx.fill(); }
    if (light < 1) { ctx.beginPath(); ctx.arc(0, 0, r + 2, 0, TAU); ctx.rect(-r - 2, 0, r * 2 + 4, 28); ctx.arc(0, 26, r + 2, 0, Math.PI); ctx.fillStyle = `rgba(10,7,5,${0.72 * (1 - light)})`; ctx.fill(); }
    ctx.restore();
  }
  // a game pad, seen from above: symmetric sticks, D-pad, four face buttons, shoulders. Pressed parts light in the player's colour.
  function padFig(ctx, cx, cy, s, live, col, o = {}) {
    const B = (live && live.btn) || [], on = (i) => !!B[i], off = '#4a433d', line = o.ghost ? 'rgba(255,240,220,0.22)' : STEEL.dark;
    const shape = (lit) => { if (!o.ghost) { ctx.fillStyle = lit ? col : off; ctx.fill(); } ctx.strokeStyle = line; ctx.lineWidth = 1.4 / s; ctx.stroke(); };
    ctx.save(); ctx.translate(cx, cy); ctx.scale(s, s);
    for (const [i, x, yy, w, hh] of [[6, -46, -38, 20, 9], [7, 26, -38, 20, 9], [4, -50, -32, 26, 7], [5, 24, -32, 26, 7]]) { rrect(ctx, x, yy, w, hh, 3); shape(on(i)); }
    ctx.beginPath();
    ctx.moveTo(-36, -28); ctx.bezierCurveTo(-12, -31, 12, -31, 36, -28);
    ctx.bezierCurveTo(50, -26, 56, -8, 58, 12); ctx.bezierCurveTo(60, 30, 52, 40, 44, 38);
    ctx.bezierCurveTo(36, 36, 30, 22, 22, 16); ctx.bezierCurveTo(10, 12, -10, 12, -22, 16);
    ctx.bezierCurveTo(-30, 22, -36, 36, -44, 38); ctx.bezierCurveTo(-52, 40, -60, 30, -58, 12);
    ctx.bezierCurveTo(-56, -8, -50, -26, -36, -28); ctx.closePath();
    if (!o.ghost) { const g = ctx.createLinearGradient(0, -30, 0, 38); g.addColorStop(0, '#3a3430'); g.addColorStop(1, '#221d19'); ctx.fillStyle = g; ctx.fill(); }
    ctx.strokeStyle = o.ghost ? 'rgba(255,240,220,0.28)' : 'rgba(255,240,220,0.35)'; ctx.lineWidth = (o.ghost ? 1.6 : 1.2) / s; ctx.stroke();
    const dx = -34, dy = -8;
    for (const [i, ox, oy] of [[12, 0, -7], [13, 0, 7], [14, -7, 0], [15, 7, 0]]) { rrect(ctx, dx + ox - 3.6, dy + oy - 3.6, 7.2, 7.2, 1.5); shape(on(i)); }
    const fx = 34, fy = -8;
    for (const [i, ox, oy] of [[3, 0, -8], [1, 8, 0], [0, 0, 8], [2, -8, 0]]) { ctx.beginPath(); ctx.arc(fx + ox, fy + oy, 4.4, 0, TAU); shape(on(i)); }
    if (!o.xbox) { rrect(ctx, -13, -25, 26, 13, 3); shape(on(17)); }
    else { ctx.beginPath(); ctx.arc(0, -20, 4, 0, TAU); shape(on(16)); }
    for (const [i, ox] of [[8, -19], [9, 19]]) { rrect(ctx, ox - 3, -22, 6, 4, 1.5); shape(on(i)); }
    for (const [k, sx] of [[0, -16], [1, 16]]) {
      const ax = live ? clamp(num(k ? live.rx : live.lx), -1, 1) : 0, ay = live ? clamp(num(k ? live.ry : live.ly), -1, 1) : 0;
      ctx.beginPath(); ctx.arc(sx, 8, 8.5, 0, TAU); if (!o.ghost) { ctx.fillStyle = '#16120f'; ctx.fill(); } ctx.strokeStyle = line; ctx.lineWidth = 1.4 / s; ctx.stroke();
      ctx.beginPath(); ctx.arc(sx + ax * 3.8, 8 + ay * 3.8, 5.8, 0, TAU); shape(on(10 + k) || Math.hypot(ax, ay) > 0.25);
    }
    ctx.restore();
  }
  // a keyboard player, as small as the pad: four movement keys, the ok key (Space or Enter), and the mouse for the first keyboard
  function kbIcon(ctx, cx, cy, live, col, kind) {
    const B = (live && live.btn) || [], lx = live ? num(live.lx) : 0, ly = live ? num(live.ly) : 0, k2 = kind === 'kb2';
    const key = (x, y, w, h, lit) => { rrect(ctx, x, y, w, h, 2); ctx.fillStyle = lit ? col : '#3a3430'; ctx.fill(); ctx.strokeStyle = 'rgba(255,240,215,0.35)'; ctx.lineWidth = 1; ctx.stroke(); };
    ctx.save(); ctx.translate(cx, cy);
    const u = 9, g = 2, ox = k2 ? -2 : -22;
    key(ox, -u - g / 2, u, u, B[12] || ly < -0.4);
    key(ox - u - g, g / 2, u, u, B[14] || lx < -0.4); key(ox, g / 2, u, u, B[13] || ly > 0.4); key(ox + u + g, g / 2, u, u, B[15] || lx > 0.4);
    if (k2) { key(ox + 2 * (u + g) + 4, -u - g / 2, u + 3, u * 2 + g, B[0]); }                                  // Enter
    else { key(ox + 2 * (u + g) + 4, g / 2, 22, u, B[0]);                                                   // Space
      ctx.beginPath(); ctx.ellipse(26, 0, 6, 9, 0, 0, TAU); ctx.fillStyle = '#3a3430'; ctx.fill();
      if (B[7] || B[6]) { ctx.save(); ctx.beginPath(); ctx.ellipse(26, 0, 6, 9, 0, 0, TAU); ctx.clip(); ctx.fillStyle = col; if (B[7]) ctx.fillRect(20, -9, 6, 8); if (B[6]) ctx.fillRect(26, -9, 6, 8); ctx.restore(); }
      ctx.beginPath(); ctx.ellipse(26, 0, 6, 9, 0, 0, TAU); ctx.moveTo(26, -9); ctx.lineTo(26, -1); ctx.strokeStyle = 'rgba(255,240,215,0.35)'; ctx.lineWidth = 1; ctx.stroke(); }
    ctx.restore();
  }
  // ---- the room, cached once per pixel scale: a dark base and, for each stand, the same room as its lamp lights it
  let BSC = null;
  // the wall behind the stands: big riveted plates above a rail, plain boards below it. Nothing hangs on it, so it never fights the robots or the type.
  function benchWall(g) {
    const L = -XM, R = 960 + XM, rail = 300, hz = 452, r = rng(57);
    const bg = g.createLinearGradient(0, 0, 0, rail); bg.addColorStop(0, '#463f39'); bg.addColorStop(1, '#3a342f');
    g.fillStyle = bg; g.fillRect(L, 0, R - L, rail);
    const pw = 236, ph = 150;
    for (let yy = 0, row = 0; yy < rail; yy += ph, row++) {
      for (let xx = L - (row % 2 ? pw / 2 : 0) - ((-L) % pw); xx < R; xx += pw) {
        const tn = r(), h = Math.min(ph, rail - yy);
        g.fillStyle = tn < 0.5 ? `rgba(0,0,0,${0.03 + tn * 0.08})` : `rgba(255,240,220,${(tn - 0.5) * 0.05})`; g.fillRect(xx, yy, pw, h);
        g.fillStyle = 'rgba(18,12,8,0.5)'; g.fillRect(xx, yy, pw, 2); g.fillRect(xx, yy, 2, h);
        g.fillStyle = 'rgba(255,240,220,0.05)'; g.fillRect(xx, yy + 2, pw, 1); g.fillRect(xx + 2, yy, 1, h);
        for (const [rx, ry] of [[10, 10], [pw - 10, 10], [10, h - 10], [pw - 10, h - 10]]) if (h > 24) rivet(g, xx + rx, yy + ry, 1.8);
        if (r() < 0.4) {                                                      // an old rust run from a rivet
          const sx = xx + 10 + r() * (pw - 20), sy = yy + 12, sl = 20 + r() * 50, sg = g.createLinearGradient(0, sy, 0, sy + sl);
          sg.addColorStop(0, 'rgba(105,58,24,0.16)'); sg.addColorStop(1, 'rgba(105,58,24,0)'); g.fillStyle = sg; g.fillRect(sx - 1.5, sy, 3 + r() * 2, sl);
        }
      }
    }
    g.fillStyle = g.createPattern(steelTex(), 'repeat'); g.fillRect(L, 0, R - L, rail);
    // boards below the rail
    const bd = g.createLinearGradient(0, rail, 0, hz); bd.addColorStop(0, '#4d3624'); bd.addColorStop(1, '#3a291b');
    g.fillStyle = bd; g.fillRect(L, rail, R - L, hz - rail);
    for (let xx = L - ((-L) % 58); xx < R; xx += 58) {
      g.fillStyle = 'rgba(14,9,5,0.55)'; g.fillRect(xx, rail, 1.5, hz - rail);
      g.fillStyle = 'rgba(255,225,190,0.04)'; g.fillRect(xx + 1.5, rail, 1, hz - rail);
      const tn = r(); g.fillStyle = tn < 0.5 ? `rgba(0,0,0,${tn * 0.12})` : `rgba(255,225,190,${(tn - 0.5) * 0.05})`; g.fillRect(xx + 2.5, rail, 55.5, hz - rail);
      for (let k = 0; k < 3; k++) { g.fillStyle = 'rgba(20,12,6,0.18)'; g.fillRect(xx + 6 + r() * 44, rail + 10 + r() * 120, 1, 14 + r() * 30); }
    }
    const tg = g.createLinearGradient(0, rail - 5, 0, rail + 6); tg.addColorStop(0, '#6e6760'); tg.addColorStop(1, '#35302b');
    g.fillStyle = tg; g.fillRect(L, rail - 5, R - L, 11); g.fillStyle = STEEL.dark; g.fillRect(L, rail + 5, R - L, 1.5);
    g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(L, rail + 6.5, R - L, 5);
  }
  function benchPaint(g, lit) {
    benchWall(g);
    const hz = 452;
    // skirting and floor boards running away from the viewer
    const sk = g.createLinearGradient(0, hz - 14, 0, hz); sk.addColorStop(0, '#4a3523'); sk.addColorStop(1, '#2a1d13');
    g.fillStyle = sk; g.fillRect(-XM, hz - 14, WA, 14);
    const fl = g.createLinearGradient(0, hz, 0, 640); fl.addColorStop(0, '#4a3524'); fl.addColorStop(1, '#22170f');
    g.fillStyle = fl; g.fillRect(-XM, hz, WA, 640 - hz);
    g.lineWidth = 1.2;
    for (let x = -XM - 700; x < 960 + XM + 700; x += 34) {
      const xb = 480 + (x - 480) * 2.4;
      g.strokeStyle = 'rgba(16,10,6,0.55)'; g.beginPath(); g.moveTo(x, hz); g.lineTo(xb, 640); g.stroke();
      g.strokeStyle = 'rgba(255,225,190,0.05)'; g.beginPath(); g.moveTo(x + 1.2, hz); g.lineTo(xb + 2.8, 640); g.stroke();
    }
    const r = rng(91);
    for (let i = 0; i < 70; i++) { const y = hz + 6 + r() * (640 - hz - 6), k = (y - hz) / (640 - hz), x = -XM + r() * WA; g.fillStyle = r() < 0.5 ? `rgba(0,0,0,${0.08 + r() * 0.12})` : `rgba(255,220,180,${0.02 + r() * 0.04})`; g.fillRect(x, y, 8 + r() * 40 * (0.5 + k), 1 + k * 1.5); }
    const sh = g.createLinearGradient(0, hz - 90, 0, hz - 14); sh.addColorStop(0, 'rgba(10,7,5,0)'); sh.addColorStop(1, 'rgba(10,7,5,0.45)');
    g.fillStyle = sh; g.fillRect(-XM, hz - 90, WA, 76);
    if (lit) { g.globalCompositeOperation = 'multiply'; g.fillStyle = '#ffdcb0'; g.fillRect(-XM, 0, WA, 640); g.globalCompositeOperation = 'source-over'; }
    else {
      g.fillStyle = 'rgba(8,5,3,0.92)'; g.fillRect(-XM, 0, WA, 640);
      const v = g.createRadialGradient(480, 330, 200, 480, 330, 720); v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(0,0,0,0.55)');
      g.fillStyle = v; g.fillRect(-XM, 0, WA, 640);
      const e = g.createLinearGradient(-XM, 0, 960 + XM, 0);                     // the far sides, where the type sits, fall away into shadow
      e.addColorStop(0, 'rgba(4,3,2,0.6)'); e.addColorStop(0.24, 'rgba(4,3,2,0)'); e.addColorStop(0.76, 'rgba(4,3,2,0)'); e.addColorStop(1, 'rgba(4,3,2,0.6)');
      g.fillStyle = e; g.fillRect(-XM, 0, WA, 640);
    }
  }
  function benchScene(k) {
    if (BSC && BSC.k === k) return BSC;
    const c = mkCanvas(Math.round(WA * k), Math.round(640 * k)), g = c.getContext('2d');
    g.scale(k, k); g.translate(XM, 0); benchPaint(g, false);
    BSC = { k, base: c, lit: new Map() };
    return BSC;
  }
  // the room as one lamp at x lights it: bright in a soft pool on the wall and the floor, nothing elsewhere
  function benchLit(k, x) {
    const S0 = benchScene(k); let c = S0.lit.get(x); if (c) return c;
    const R = 330, H = 640;
    c = mkCanvas(Math.round(R * 2 * k), Math.round(H * k)); const g = c.getContext('2d');
    g.scale(k, k); g.translate(R - x, 0); benchPaint(g, true);
    const m = mkCanvas(Math.round(R * 2 * k), Math.round(H * k)), q = m.getContext('2d');
    q.scale(k, k); q.translate(R - x, 0);
    const pool = (cx, cy, rx, ry, a) => { q.save(); q.translate(cx, cy); q.scale(rx, ry); const rg = q.createRadialGradient(0, 0, 0, 0, 0, 1); rg.addColorStop(0, `rgba(0,0,0,${a})`); rg.addColorStop(0.55, `rgba(0,0,0,${a * 0.45})`); rg.addColorStop(1, 'rgba(0,0,0,0)'); q.fillStyle = rg; q.fillRect(-1, -1, 2, 2); q.restore(); };
    q.globalCompositeOperation = 'lighter';
    const top = BEN.LAMP + 22;
    pool(x, 262, 190, 272, 0.4);                                  // the wall behind the robot
    pool(x, BEN.FEET + 6, 322, 84, 1);                           // the floor under the stand
    q.beginPath(); q.moveTo(x - 24, top); q.lineTo(x + 24, top); q.lineTo(x + 205, BEN.FEET); q.lineTo(x - 205, BEN.FEET); q.closePath();
    const cg = q.createLinearGradient(0, top, 0, BEN.FEET); cg.addColorStop(0, 'rgba(0,0,0,0.18)'); cg.addColorStop(1, 'rgba(0,0,0,0.03)'); q.fillStyle = cg; q.fill();
    g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'destination-in'; g.drawImage(m, 0, 0);
    S0.lit.set(x, c); return c;
  }
  function benchBack(ctx, spots, lights, warm) {
    const k = clamp(Math.round((ctx.getTransform ? Math.abs(ctx.getTransform().a) : 2) * 4) / 4 || 2, 1, 2), S0 = benchScene(k);
    ctx.drawImage(S0.base, -XM, 0, WA, 640);
    spots.forEach((x, i) => {
      const l = clamp(num(lights[i])); if (l <= 0.01) return;
      const c = benchLit(k, x); ctx.save(); ctx.globalAlpha = l; ctx.drawImage(c, x - 330, 0, 660, 640);
      if (warm && warm[i] > 0.01) { ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = 0.22 * warm[i] * l; ctx.drawImage(c, x - 330, 0, 660, 640); }
      ctx.restore();
    });
  }
  // the lamp over a stand: a cord from the dark above, an enamel shade, a bulb that glows a little when it is on
  function benchLamp(ctx, x, on) {
    const LG = lampGrads(ctx, 1), y = BEN.LAMP;
    ctx.save();
    ctx.strokeStyle = '#120d0a'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x, -EX() - 2); ctx.lineTo(x, y); ctx.stroke();
    ctx.translate(x, y);
    if (on > 0.01) { ctx.save(); ctx.globalAlpha *= on * 0.7; ctx.fillStyle = LG.bg; ctx.beginPath(); ctx.arc(0, 22, 40, 0, TAU); ctx.fill(); ctx.restore(); }
    ctx.beginPath(); ctx.arc(0, 22, 7, 0, Math.PI); ctx.fillStyle = on > 0.4 ? '#fff6d8' : '#4a433c'; ctx.fill();
    ctx.beginPath(); ctx.moveTo(-6, 0); ctx.lineTo(6, 0); ctx.lineTo(26, 22); ctx.lineTo(-26, 22); ctx.closePath();
    ctx.fillStyle = on > 0.01 ? LG.sg : '#5a3c24'; ctx.fill(); ctx.strokeStyle = STEEL.dark; ctx.lineWidth = 1.5; ctx.stroke();
    if (on < 1) { ctx.fillStyle = `rgba(10,7,5,${0.6 * (1 - on)})`; ctx.fill(); }
    ctx.fillStyle = '#3a3530'; ctx.fillRect(-3, -4, 6, 5);
    ctx.restore();
  }
  // a robot on the bench: turns smoothly to `want`; a changed part drops in 6 px with weight
  function benchRobot(ctx, i, look, col, t, x, feet, sc, want, o = {}) {
    let d = want - COUCH.aim[i]; d = Math.atan2(Math.sin(d), Math.cos(d));
    COUCH.aim[i] += o.snap ? d : d * Math.min(1, (o.dt || 0) * 9);
    const sig = look ? [look.head, look.body, look.color].join() : '';
    if (sig !== COUCH.look[i]) { if (COUCH.look[i] && !o.snap) COUCH.lookT[i] = t; COUCH.look[i] = sig; }
    const drop = -6 * (1 - ease(clamp((t - COUCH.lookT[i]) / 0.12)));
    const p = previewFor(i, look, col, t); p.aim = COUCH.aim[i];
    p.stand = true; p.nod = clamp(num(o.nod));                    // hero.js: a proper standing pose, and a nod (0..1) when the player gets ready
    ctx.save();
    ctx.globalAlpha *= o.a == null ? 1 : o.a;
    if (o.dark && 'filter' in ctx) ctx.filter = 'brightness(' + Math.round(100 - 60 * o.dark) + '%)';     // a dark stand: the robot stands in shadow, not see-through
    ctx.translate(x, feet - sc * 13 + drop + (o.dy || 0)); ctx.scale(sc, sc);
    let drawn = false;
    if (G.art && typeof G.art.drawPlayer === 'function') { try { G.art.drawPlayer(ctx, p, t); drawn = true; } catch (e) { drawn = false; } }
    if (!drawn) { ctx.fillStyle = '#2b2622'; ctx.strokeStyle = col; ctx.lineWidth = 1.5 / sc; ctx.beginPath(); ctx.arc(0, -14, 12, 0, TAU); ctx.fill(); ctx.stroke(); }
    ctx.restore();
  }
  // under a lit stand: a soft long shadow thrown back across the boards, and a little of the robot's paint on the polished floor
  function benchShadow(ctx, x, feet, side, l) {
    if (l < 0.02) return;
    ctx.save();
    ctx.translate(x + side * 165, feet + 2); ctx.rotate(Math.atan2(-10, side * 230)); ctx.scale(200, 21);
    const g = ctx.createRadialGradient(-0.85, 0, 0, -0.85, 0, 1.85);
    g.addColorStop(0, `rgba(6,4,2,${0.6 * l})`); g.addColorStop(0.5, `rgba(6,4,2,${0.42 * l})`); g.addColorStop(1, 'rgba(6,4,2,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, 1, 0, TAU); ctx.fill();
    ctx.restore();
  }
  function benchSheen(ctx, x, feet, col, l) {
    if (l < 0.02) return;
    ctx.save();
    ctx.translate(x, feet); ctx.scale(46, 46 * 0.26);                               // on the stand's top, round the feet
    let g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1); g.addColorStop(0, A(col, 0.2 * l)); g.addColorStop(1, A(col, 0));
    ctx.fillStyle = g; ctx.fillRect(-1, -1, 2, 2);
    ctx.restore(); ctx.save();
    ctx.translate(x, feet + 27); ctx.scale(52, 88);                                 // on the boards in front of the stand
    g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1); g.addColorStop(0, A(col, 0.22 * l)); g.addColorStop(0.5, A(col, 0.07 * l)); g.addColorStop(1, A(col, 0));
    ctx.fillStyle = g; ctx.fillRect(-1, 0, 2, 1);
    ctx.restore();
  }
  // a little dust turning slowly in the lamp light
  function benchDust(ctx, x, t, l) {
    if (l < 0.05) return;
    const r = rng(311 + Math.round(x)), top = BEN.LAMP + 40, span = BEN.FEET - 70 - top;
    ctx.save(); ctx.fillStyle = '#ffe8c6';
    for (let k = 0; k < 15; k++) {
      const u = r() * 2 - 1, v = r(), sp = 3 + r() * 4, ph = r() * TAU, sz = 1.1 + r() * 1.1;
      const y = top + ((v * span + t * sp) % span), half = 22 + (y - top) / span * 170;
      const fade = Math.max(0, Math.min(1, (y - top) / 50, (top + span - y) / 50));
      ctx.globalAlpha = l * 0.42 * fade * (0.55 + 0.45 * Math.sin(t * 0.6 + ph * 3));
      ctx.fillRect(x + u * half * 0.75 + Math.sin(t * 0.35 + ph) * 7, y, sz, sz);
    }
    ctx.restore();
  }
  function chevron(ctx, x, y, dir, col, k = 1) {
    ctx.save(); ctx.strokeStyle = col; ctx.lineWidth = 1.5 * Math.min(k, 1.4); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.beginPath(); ctx.moveTo(x - 2.5 * k * dir, y - 5 * k); ctx.lineTo(x + 2.5 * k * dir, y); ctx.lineTo(x - 2.5 * k * dir, y + 5 * k); ctx.stroke(); ctx.restore();
  }
  // a value that just changed comes in over 120 ms
  function fresh(key, v, t) {
    const o = COUCH.val.get(key);
    if (!o || o.v !== v) { COUCH.val.set(key, { v, t: o ? t : -9 }); return 0.35; }
    return 0.35 + 0.65 * ease(clamp((t - o.t) / 0.12));
  }
  // words broken into lines no wider than maxW; a word is never cut
  function wrapWords(ctx, s, maxW, size, weight, even = true) {
    const words = String(s == null ? '' : s).split(/\s+/).filter(Boolean);
    const brk = (mw) => { const out = []; let line = ''; for (const w of words) { const tryL = line ? line + ' ' + w : w; if (!line || tw(ctx, tryL, size, weight) <= mw) line = tryL; else { out.push(line); line = w; } } if (line) out.push(line); return out; };
    let out = brk(maxW);
    if (even && out.length > 1) {                                            // the same number of lines, as even as they go: no word left alone on the last one
      let lo = maxW * 0.4, hi = maxW;
      for (let k = 0; k < 8; k++) { const m = (lo + hi) / 2; if (brk(m).length > out.length) lo = m; else hi = m; }
      out = brk(hi);
    }
    return out;
  }
  // true when nothing open comes after this entry: stepping on wraps round, and the next ones are still locked
  function atListEnd(it) {
    const i = Math.round(num(it.index, -1)); if (i < 0) return true;
    const L = it.key === 'character' ? G.art && G.art.CHARACTERS : G.art && G.art.LOOKS && G.art.LOOKS[it.key];
    const f = G.feats && G.feats.locked;
    if (!Array.isArray(L) || typeof f !== 'function') return i >= num(it.open, 1) - 1;
    for (let j = i + 1; j < L.length; j++) { let lk = true; try { lk = !!f('character', String(j)); } catch (e) {} if (!lk) return false; }
    return true;
  }
  // the line under a chosen row: the character's joke, or, at the end of what is open (or for a custom build), what comes next and how to get it
  function rowNote(it, hint) {
    if (!it || !(it.key === 'character' || it.key === 'head' || it.key === 'body')) return null;
    const custom = it.key === 'character' && (it.value === 'Custom' || num(it.index, -1) < 0);
    if (hint && hint.name && (custom || atListEnd(it))) return { hint };
    if (it.key === 'character' && !custom && it.sub) return { joke: String(it.sub) };
    return null;
  }
  // The choices beside a robot. side -1: type on the left of the robot (right-aligned), +1: on the right.
  // Writes rect, rectL, rectR and swatchRects for the mouse. Returns nothing.
  function benchColumn(ctx, o) {
    const { items, sel, x, side, feet, sc, acc, t, ed } = o, al = side < 0 ? 'right' : 'left';
    const edge = x + side * (o.edge || BEN.EDGE), far = side < 0 ? 30 - EX() : 930 + EX(), colW = Math.abs(edge - far) - 16;
    const hip = feet - sc * 13, Y = {}; for (const k in ROWU) Y[k] = hip + ROWU[k] * sc;
    const ys = Object.values(Y).sort((a, b) => a - b), below = (y) => { for (const v of ys) if (v > y + 1) return v; return y + 120; };
    let free = Y.color + 100;
    const at = (it) => { const y = Y[it.key]; if (y != null) return y; const v = free; free += 44; return v; };
    items.forEach((it, idx) => {
      if (!it) return;
      const isSel = idx === sel && !o.dim, opt = it.kind === 'option' || !it.kind;
      if (!opt) return;
      const y = at(it), big = it.key === 'character';
      ctx.save();
      if (it.key === 'color' || (Array.isArray(it.swatches) && it.swatches.length > 1 && !big)) {
        // six paint dabs; the partner's one crossed out
        const sw = swatchList(it), n = sw.length; let r = isSel ? 10 : 8.5; const idxC = Math.round(num(it.index)), taken = it.taken == null ? -1 : Math.round(num(it.taken, -1));
        const gap = Math.min(isSel ? 32 : 27, n > 1 ? (colW - 2 * r - 44) / (n - 1) : 0);
        if (n > 1) r = Math.max(4.5, Math.min(r, (gap - 5) / 2));
        const tot = (n - 1) * gap, x0 = side < 0 ? edge - tot - r : edge + r, dy = y + (isSel ? 4 : 0);
        it.swatchRects = [];
        sw.forEach((hex, j) => {
          const cx = x0 + j * gap; it.swatchRects.push({ x: cx - gap / 2, y: dy - 15, w: gap, h: 30, index: j });
          const isT = j === taken;
          ctx.beginPath(); ctx.arc(cx, dy, r, 0, TAU); ctx.fillStyle = hex; ctx.globalAlpha = isT ? 0.3 : 1; ctx.fill();
          ctx.strokeStyle = 'rgba(12,8,5,0.8)'; ctx.lineWidth = 1; ctx.stroke(); ctx.globalAlpha = 1;
          if (isT) { ctx.strokeStyle = 'rgba(235,225,210,0.55)'; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.moveTo(cx - r - 1, dy + r + 1); ctx.lineTo(cx + r + 1, dy - r - 1); ctx.stroke(); }
          if (j === idxC) { ctx.beginPath(); ctx.arc(cx, dy, r + 4, 0, TAU); ctx.strokeStyle = isSel ? '#fff3dc' : 'rgba(255,243,220,0.55)'; ctx.lineWidth = 1.5; ctx.stroke(); }
        });
        const L = x0 - gap / 2 - 8, Rr = x0 + tot + gap / 2 + 8;
        it.rectL = { x: L - 24, y: dy - 16, w: 24, h: 32 }; it.rectR = { x: Rr, y: dy - 16, w: 24, h: 32 };
        const bx0 = Math.min(L - 24, side < 0 ? far : edge - 8), bx1 = side < 0 ? Math.max(Rr + 24, edge + 8) : Math.max(Rr + 24, far);
        it.rect = { x: bx0, y: dy - 46, w: bx1 - bx0, h: 64 };
        if (isSel) {
          const a = fresh(ed + ':color', String(it.value), t);
          ctx.globalAlpha *= a;
          txt(ctx, fit(ctx, String(it.value == null ? '' : it.value), colW, 20, 600), edge, dy - 26, 20, C.text, al, 600, 0.5);
          ctx.globalAlpha = 1;
          chevron(ctx, L - 10, dy, -1, acc, 1.3); chevron(ctx, Rr + 10, dy, 1, acc, 1.3);
          leader(ctx, side < 0 ? Rr + 24 : L - 24, dy, x + side * PART.color, acc);
        }
        ctx.restore();
        return;
      }
      const ls = big ? (isSel ? 3 : 2.5) : isSel ? 0.5 : 0.3, v = String(it.value == null ? '' : it.value), room = colW - (isSel ? 40 : 0);
      let sz = big ? (isSel ? 40 : 32) : isSel ? 26 : 20;
      while (sz > (big ? 16 : 14) && tw(ctx, v, sz, 700, ls) > room) sz -= 1;                  // a long name gets smaller before it gets cut
      const s = fit(ctx, v, room, sz, 700, ls), w = tw(ctx, s, sz, 700, ls);
      const tL = side < 0 ? edge - w : edge, tR = tL + w, cy = y - sz * 0.34, ck = clamp(sz / 18, 1, 1.7);
      ctx.globalAlpha *= isSel ? fresh(ed + ':' + it.key, v, t) : 1;
      txt(ctx, s, edge, y, sz, isSel ? C.white : big ? C.text : C.dim, al, 700, ls);
      ctx.globalAlpha = 1;
      if (isSel) {
        txt(ctx, String(it.label || '').toUpperCase(), edge, y - sz - 9, 13, acc, al, 700, 2.5);
        chevron(ctx, tL - 10 - 4 * ck, cy, -1, acc, ck); chevron(ctx, tR + 10 + 4 * ck, cy, 1, acc, ck);
        if (!big) leader(ctx, side < 0 ? tR + 32 : tL - 32, cy, x + side * (PART[it.key] || 44), acc);
        const note = rowNote(it, o.hint);
        if (note) {
          const lim = below(y) - 22;                                             // the last line stays clear of the next row
          let ns = colW < 170 ? 14 : 16, lines;
          for (;;) {
            lines = note.joke ? wrapWords(ctx, note.joke, colW, ns, 500).map((q) => [q, C.dim, 500])
              : [['Next: ' + note.hint.name, C.text, 700], ...wrapWords(ctx, note.hint.hint || '', colW, ns, 500).map((q) => [q, C.dim, 500])];
            if (ns <= 12 || y + 26 + (lines.length - 1) * (ns + 4) <= lim) break;
            ns -= 1;
          }
          lines.forEach(([q, c2, wgt], k) => txt(ctx, q, edge, y + 26 + k * (ns + 4), ns, c2, al, wgt));
        }
      }
      it.rectL = { x: tL - 30, y: y - sz - 4, w: 28, h: sz + 14 }; it.rectR = { x: tR + 2, y: y - sz - 4, w: 28, h: sz + 14 };
      const bx0 = side < 0 ? Math.min(far, tL - 30) : edge - 8, bx1 = side < 0 ? edge + 8 : Math.max(far, tR + 30);
      it.rect = { x: bx0, y: y - sz - 10, w: bx1 - bx0, h: sz + 22 };
      ctx.restore();
    });
    // Randomize: one quiet line under the colours
    const rnd = items.find((it) => it && it.kind === 'random');
    if (rnd) {
      const y = Y.color + 58, isSel = items[sel] === rnd && !o.dim, sz = isSel ? 22 : 18, s = String(rnd.label || 'Randomize'), w = tw(ctx, s, sz, 600, 1);
      txt(ctx, s, edge, y, sz, isSel ? C.white : C.faint, al, 600, 1);
      if (isSel && o.okKey) couchCap(ctx, side < 0 ? edge - w - 12 : edge + w + 12, y - sz * 0.35, o.okKey, 13, side < 0 ? 'right' : 'left');
      const bx0 = side < 0 ? Math.min(far, edge - w - 70) : edge - 8, bx1 = side < 0 ? edge + 8 : Math.max(far, edge + w + 70);
      rnd.rect = { x: bx0, y: y - 24, w: bx1 - bx0, h: 34 };
    }
  }
  function leader(ctx, x0, y, x1, col) {
    ctx.save(); ctx.strokeStyle = A(col, 0.55); ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x0, Math.round(y) + 0.5); ctx.lineTo(x1, Math.round(y) + 0.5); ctx.stroke();
    ctx.fillStyle = col; ctx.beginPath(); ctx.arc(x1, Math.round(y) + 0.5, 2.2, 0, TAU); ctx.fill(); ctx.restore();
  }
  // the one word under the robot (Ready / Done)
  function benchWord(ctx, it, x, y, isSel, ready, acc, okKey, readyT) {
    if (!it) return;
    const s = ready ? 'READY' : String(it.label || 'Ready').toUpperCase(), sz = ready || isSel ? 30 : 24, ls = ready || isSel ? 6 : 5;
    const k = ready ? ease(clamp(num(readyT) / 0.3)) : 1, w = tw(ctx, s, sz, 700, ls);
    txt(ctx, s, x + ls / 2, y + (1 - k) * 3, sz, ready ? acc : isSel ? C.white : C.faint, 'center', 700, ls);
    if (isSel && !ready && okKey) couchCap(ctx, x + w / 2 + 14, y - sz * 0.34, okKey, 14);
    if (isSel && !ready) { ctx.fillStyle = acc; ctx.fillRect(x - w / 2 + ls / 2, y + 8, w - ls, 2); }
    it.rect = { x: x - 130, y: y - 36, w: 260, h: 50 };
  }
  // one quiet line of hints at the bottom
  function benchHints(ctx, segs) {
    const W = VW(), hy = VH() - 19, F = 15, K = 13, GAP = 30;
    const segW = (s) => (s.caps && s.caps.length ? s.caps.reduce((a, k) => a + capW(ctx, k, K) + 5, 0) : tw(ctx, s.text, F, 700, 1) + 7) + tw(ctx, s.l, F, 600, 1) + 6;
    const total = segs.reduce((a, s) => a + segW(s), 0) + (segs.length - 1) * GAP;
    let hx = W / 2 - total / 2;
    for (const s of segs) {
      if (s.caps && s.caps.length) for (const k of s.caps) hx += couchCap(ctx, hx, hy, k, K) + 5;
      else { txt(ctx, s.text, hx, hy + 5, F, C.dim, 'left', 700, 1); hx += tw(ctx, s.text, F, 700, 1) + 7; }
      txt(ctx, s.l, hx + 2, hy + 5, F, C.faint, 'left', 600, 1); hx += tw(ctx, s.l, F, 600, 1) + 6 + GAP;
    }
  }
  const accOf = (col) => (lum(col) < 0.22 ? mix(col, '#ffffff', 0.5) : col);
  // who stands here and what they hold, on one line under the stand
  function benchWho(ctx, x, y, i, acc, kind, live, xbox, lost) {
    const lab = 'PLAYER ' + (i + 1), lw = tw(ctx, lab, 16, 700, 3), iw = 70, tot = lw + 16 + iw, lx = x - tot / 2;
    txt(ctx, lab, lx, y + 6, 16, acc, 'left', 700, 3);
    ctx.save(); ctx.globalAlpha *= lost ? 0.35 : 1;
    if (kind === 'kbm' || kind === 'kb2') { ctx.translate(lx + lw + 16 + iw / 2, y); ctx.scale(1.15, 1.15); kbIcon(ctx, 0, 0, lost ? null : live, acc, kind); }
    else padFig(ctx, lx + lw + 16 + iw / 2, y, 0.6, lost ? null : live, acc, { xbox });
    ctx.restore();
  }
  function couch(ctx, t, c) {
    t = num(t); c = c || {};
    const W = VW(), bays = Array.isArray(c.bays) ? c.bays.slice(0, 2) : [], go = clamp(num(c.go));
    let dt = t - COUCH.last; COUCH.last = t; if (!(dt > 0 && dt < 0.25)) dt = 0;
    const FEET = BEN.FEET, SC = BEN.SC, wide = benchWide(), SP = wide ? BEN.SPOT2 : BEN.NARROW, EDGE = wide ? BEN.EDGE : BEN.EDGE_N;
    const st = bays.map((b) => {
      b = b || {}; const joined = !!b.joined, jt = joined ? Math.max(0, num(b.joinT)) : 0;
      return { b, joined, jt, ready: joined && !!b.ready, lost: joined && !!b.lost };
    });
    const light = st.map((s) => (s.joined ? ease(clamp(s.jt / 0.35)) * (s.lost ? 0.3 : 0.86) + (s.ready ? 0.14 : 0) : 0) * (1 - go));
    const warm = st.map((s) => (s.ready ? ease(clamp(num(s.b.readyT) / 0.4)) : 0));
    ctx.save();
    benchBack(ctx, SP, light, warm);
    txt(ctx, c.mode === 'locker' ? 'ROBOT LOCKER' : 'COUCH PLAY', W / 2 + 3, 36, 16, C.faint, 'center', 700, 6);
    const caps = { swap: [], back: [] };
    st.forEach((s, i) => {
      const { b, joined, jt, ready, lost } = s, x = SP[i], side = i ? 1 : -1;
      b.rect = i ? { x: W / 2, y: 0, w: W / 2 + EX(), h: VH() } : { x: -EX(), y: 0, w: W / 2 + EX(), h: VH() };
      const col = b.color || (i ? C.p2 : C.p1), acc = accOf(col), keys = b.keys || {}, kind = b.kind || (b.dev === 'kbm' || b.dev === 'kb2' ? b.dev : joined ? 'pad' : null);
      if (joined && !lost) { caps.swap.push(keys.swap); caps.back.push(keys.back); }
      benchLamp(ctx, x, light[i]);
      benchDust(ctx, x, t, light[i]);
      pedestal(ctx, x, FEET, SC * 11, joined ? 0.35 + 0.65 * light[i] : 0.12);
      if (joined) benchShadow(ctx, x, FEET, side, light[i] * clamp(jt / 0.3));
      const items = Array.isArray(b.items) ? b.items : [], sel = num(b.sel, -1);
      if (joined) {
        benchSheen(ctx, x, FEET, col, light[i] * clamp(jt / 0.3) * (lost ? 0 : 1));
        const want = b.aim != null && isFinite(b.aim) ? num(b.aim) : Math.PI / 2 - side * 0.32;
        const nod = ready ? clamp(num(b.readyT) / 0.6) : 0;            // runs once from 0 to 1
        benchRobot(ctx, i, b.look, col, t, x, FEET, SC, want, { dt, snap: jt < 0.02, a: clamp(jt / 0.18), dark: lost ? 1 : 0, nod, dy: -6 * (1 - ease(clamp(jt / 0.25))) });
        benchWho(ctx, x, FEET + 48, i, acc, kind, b.live, !!b.xbox, lost);
        ctx.save(); if (ready || lost) ctx.globalAlpha *= 0.3;
        benchColumn(ctx, { items, sel, x, side, feet: FEET, sc: SC, acc, t, ed: i, dim: ready || lost, hint: b.hint, okKey: keys.ok, edge: EDGE });
        ctx.restore();
        const rdy = items.find((it) => it && it.kind === 'ready');
        if (lost) { txt(ctx, 'Controller is off', x, FEET + 92, 20, C.dim, 'center', 600); if (rdy) rdy.rect = { x: x - 130, y: FEET + 56, w: 260, h: 50 }; }
        else benchWord(ctx, rdy, x, FEET + 92, items[sel] === rdy, ready, acc, keys.ok, b.readyT);
      } else {
        COUCH.look[i] = '';
        padFig(ctx, x, 300, 1.3, null, acc, { ghost: true, xbox: !!b.xbox });
        const cy = 398, lead = 'Press', tail = 'to join', kw = capW(ctx, keys.join || '', 20);
        const wl = tw(ctx, lead, 24, 600), wt = tw(ctx, tail, 24, 600), tot = wl + 12 + kw + 12 + wt, sx = x - tot / 2;
        txt(ctx, lead, sx, cy + 8, 24, C.text, 'left', 600);
        couchCap(ctx, sx + wl + 12, cy, keys.join || '', 20);
        txt(ctx, tail, sx + wl + 12 + kw + 12, cy + 8, 24, C.text, 'left', 600);
        if (c.kbFree && keys.joinKb) {
          const a = 'or', bb = 'on the keyboard', wa = tw(ctx, a, 16, 500), wb = tw(ctx, bb, 16, 500), kk = capW(ctx, keys.joinKb, 14);
          const t2 = wa + 9 + kk + 9 + wb, s2 = x - t2 / 2;
          txt(ctx, a, s2, cy + 46, 16, C.faint, 'left', 500);
          couchCap(ctx, s2 + wa + 9, cy + 41, keys.joinKb, 14);
          txt(ctx, bb, s2 + wa + 9 + kk + 9, cy + 46, 16, C.faint, 'left', 500);
        }
        txt(ctx, 'PLAYER ' + (i + 1), x + 1.5, FEET + 54, 16, C.faint, 'center', 700, 3);
      }
    });
    const uniq = (a) => a.filter((v, j) => v && a.indexOf(v) === j);
    const segs = [];
    if (st.some((s) => s.joined)) segs.push({ text: '\u2190\u2192', l: 'change' }, { text: '\u2191\u2193', l: 'select' });
    const sw = uniq(caps.swap), bk = uniq(caps.back);
    if (sw.length) segs.push({ caps: sw, l: 'switch sides' });
    segs.push(bk.length ? { caps: bk, l: 'back' } : { text: 'Esc', l: 'back' });
    ctx.save(); ctx.globalAlpha *= 1 - go; benchHints(ctx, segs); ctx.restore();
    if (go > 0) { ctx.fillStyle = `rgba(4,3,2,${0.9 * go * go})`; ctx.fillRect(-EX(), 0, W + 2 * EX(), VH()); }
    ctx.restore();
  }
  // the robot locker on its own: the same room, one robot, the choices on its right
  function locker(ctx, t, menu, info) {
    t = num(t); info = info || {};
    const W = VW(), ed = info.player ? 1 : 0, colors = info.colors || [C.p1, C.p2], looks = info.looks || [];
    const col = colors[ed] || (ed ? C.p2 : C.p1), acc = accOf(col), x = BEN.SPOT1, FEET = BEN.FEET, SC = BEN.SC;
    let dt = t - COUCH.last; COUCH.last = t; if (!(dt > 0 && dt < 0.25)) dt = 0;
    const items = (menu && menu.items) || [], sel = menu ? num(menu.sel, -1) : -1;
    ctx.save();
    benchBack(ctx, [x], [1], [0]);
    txt(ctx, 'ROBOT LOCKER', 34 - EX(), 36, 16, C.faint, 'left', 700, 6);            // in the corner: the type column needs the top on the right
    benchLamp(ctx, x, 1);
    benchDust(ctx, x, t, 1);
    pedestal(ctx, x, FEET, SC * 11, 1);
    benchShadow(ctx, x, FEET, -1, 1);
    benchSheen(ctx, x, FEET, col, 1);
    benchRobot(ctx, ed, looks[ed], col, t, x, FEET, SC, Math.PI / 2 - 0.3, { dt });
    benchColumn(ctx, { items, sel, x, side: 1, feet: FEET, sc: SC, acc, t, ed, hint: info.lockedNext });
    if (info.coop && menu && menu.tabs) {                                    // couch play without the bench: whose robot this is
      const keys = info.keys || ['L1', 'R1'];
      for (let k = 0; k < 2; k++) {
        const on = k === ed, lab = 'PLAYER ' + (k + 1), lw = tw(ctx, lab, 16, 700, 3), bx = x - 170 + k * 190, by = FEET + 56;
        txt(ctx, lab, bx, by, 16, on ? accOf(colors[k] || C.p1) : C.faint, 'left', 700, 3);
        couchCap(ctx, bx + lw + 10, by - 6, keys[k], 13);
        if (menu.tabs[k]) Object.assign(menu.tabs[k], { x: bx - 6, y: by - 24, w: lw + 60, h: 34 });
      }
    }
    const done = items.find((it) => it && it.kind === 'back');
    benchWord(ctx, done, x, FEET + 92, items[sel] === done, false, acc, null, 0);
    benchHints(ctx, [{ text: '\u2190\u2192', l: 'change' }, { text: '\u2191\u2193', l: 'select' }, { text: 'Esc', l: 'back' }]);
    ctx.restore();
  }
  // all entries of a row (for the colour strip): from G.art.LOOKS[key], else just the current one
  function swatchList(it) {
    if (Array.isArray(it.swatches) && it.swatches.length) return it.swatches;
    const L = G.art && G.art.LOOKS && G.art.LOOKS[it.key];
    if (Array.isArray(L) && L.length) return L.map((o) => (o && (o.hex || o.color)) || (typeof o === 'string' && o[0] === '#' ? o : '#888888'));
    return it.swatch ? [it.swatch] : [];
  }

  // ---------------------------------------------------------------- pause
  // The line under the chosen word slides there with weight and stops; nothing else moves.
  function underTo(ctx, x, y, w, col, t) {
    const ux = glide('under:x:' + y, x, t), uw = glide('under:w:' + y, w, t);
    ctx.fillStyle = col; ctx.fillRect(Math.round(ux - uw / 2), y, Math.round(uw), 2);
  }
  function pause(ctx, t, menu, info) {
    t = num(t);
    info = info || {};
    const W = VW(), H = VH();
    ctx.save();
    if (MENU) overlay(ctx, 0.95);
    else { ctx.fillStyle = 'rgba(2,4,9,0.9)'; ctx.fillRect(-EX(), 0, W + 2 * EX(), H); }
    hexGrid(ctx, 0, 0.025);
    scanlines(ctx, 0.08);
    let top = 96;
    if (MENU) {
      txt(ctx, 'PAUSED', W / 2, 52, 26, C.white, 'center', 700, 9);
      const say = info.toast || info.objective;                    // 'Game saved', or why the game stopped, takes the place of the goal for a moment
      if (say) txt(ctx, fit(ctx, String(say), W - 160, 14, 600), W / 2, 80, 14, info.toast ? C.white : C.dim, 'center', info.toast ? 700 : 600);
      top = 112;
    } else {
    txt(ctx, 'PAUSED', W / 2, 54, 34, C.white, 'center', 700, 10);
    txt(ctx, 'TAKE A BREATHER  ·  WHAT YOU ARE CARRYING', W / 2, 76, 12, C.dim, 'center', 600, 3);
    }
    if (info.objective && !MENU) {
      const os = String(info.objective);
      const ow = Math.min(W - 80, tw(ctx, os, 13, 600) + tw(ctx, 'OBJECTIVE', 11, 700, 2.5) + 56);
      const ox = (W - ow) / 2;
      chamfer(ctx, ox, 86, ow, 24, 6);
      ctx.fillStyle = A(C.gold, 0.1); ctx.fill();
      ctx.strokeStyle = A(C.gold, 0.45); ctx.lineWidth = 1; ctx.stroke();
      const lw0 = tw(ctx, 'OBJECTIVE', 11, 700, 2.5);
      txt(ctx, 'OBJECTIVE', ox + 14, 102, 11, C.gold, 'left', 700, 2.5);
      txt(ctx, fit(ctx, os, ow - lw0 - 40, 13, 600), ox + 26 + lw0, 103, 13, '#fff3d0', 'left', 600);
      top = 118;
    }
    const players = info.players || [];
    const n = Math.max(1, players.length);
    const gap = MENU ? 40 : 16, ph = (MENU ? 556 : 548) - top;
    const pw = n === 1 ? 760 : (W - (MENU ? 96 : 48) - gap) / 2;
    const x0 = (W - (pw * n + gap * (n - 1))) / 2;
    players.forEach((p, i) => loadoutPanel(ctx, p, x0 + i * (pw + gap), top, pw, ph, i));
    if (MENU && n > 1) { ctx.fillStyle = 'rgba(255,236,210,0.12)'; ctx.fillRect(Math.round(W / 2), top + 4, 1, ph - 8); }
    // menu buttons horizontal
    const items = (menu && menu.items) || [];
    const bg = 14, bh = 42;
    const bw = Math.min(200, (W - 80 - bg * Math.max(0, items.length - 1)) / Math.max(1, items.length));
    const bx0 = (W - (items.length * bw + (items.length - 1) * bg)) / 2;
    items.forEach((it, i) => {
      const x = bx0 + i * (bw + bg), y = H - 70;
      const s = menu.sel === i;
      it.rect = { x, y, w: bw, h: bh };
      const danger = it.id === 'abandon' || /abandon/i.test(it.label || '');
      const acc = danger ? C.danger : /save/i.test(it.label || '') ? C.gold : C.p1;
      if (MENU) {
        let lab = String(it.label || '').toUpperCase();
        if (it.value != null && it.value !== '') lab += ': ' + String(it.value).toUpperCase();
        const bs = 14, lt = fit(ctx, lab, bw - 8, bs, 700, 2.5);
        txt(ctx, lt, x + bw / 2, y + 26, bs, it.enabled === false ? C.faint : s ? (danger ? '#ff9a8a' : C.white) : danger ? A('#ff9a8a', 0.6) : C.dim, 'center', 700, 2.5);
        if (s) underTo(ctx, x + bw / 2, y + 34, tw(ctx, lt, bs, 700, 2.5), danger ? '#ff9a8a' : acc, t);
        return;
      }
      chamfer(ctx, x, y, bw, bh, 9);
      ctx.fillStyle = rgbaD(0.96);
      ctx.fill();
      if (s) { ctx.fillStyle = A(acc, 0.26); ctx.fill(); }
      ctx.strokeStyle = s ? acc : A(acc, 0.3);
      ctx.lineWidth = s ? 1.5 : 1;
      ctx.stroke();
      if (s) { ctx.fillStyle = acc; ctx.fillRect(x + 14, y + bh - 3, bw - 28, 2); }
      let lab = String(it.label || '').toUpperCase();
      if (it.value != null && it.value !== '') lab += ': ' + String(it.value).toUpperCase();
      const bs = items.length > 4 ? 13 : 16, bl = items.length > 4 ? 1 : 2;
      txt(ctx, fit(ctx, lab, bw - 16, bs, 700, bl), x + bw / 2, y + 21 + bs * 0.35, bs, it.enabled === false ? C.faint : s ? C.white : C.text, 'center', 700, bl);
    });
    ctx.restore();
  }
  function loadoutPanel(ctx, p, x, y, w, h, idx) {
    const col = p.color || (idx ? C.p2 : C.p1);
    if (MENU) {
      txt(ctx, p.label || 'P' + (idx + 1), x + 14, y + 26, 14, col, 'left', 800, 2);
    } else {
    panel(ctx, x, y, w, h, col, { fill: rgbaD(0.94) });
    chamfer(ctx, x + 14, y + 12, 30, 18, 4);
    ctx.fillStyle = col; ctx.fill();
    txt(ctx, p.label || 'P' + (idx + 1), x + 29, y + 26, 13, C.ink, 'center', 700, 1);
    txt(ctx, 'LOADOUT', x + 54, y + 26, 13, C.white, 'left', 700, 3);
    }
    const pl = (n, one, many) => n + ' ' + (n === 1 ? one : many).toUpperCase();
    const counts = `${pl((p.relics || []).length, TERM('relic', 'Mod'), TERM('relics', 'Mods'))}  ·  ${pl((p.grafts || []).length, TERM('graft', 'Glitched Mod'), TERM('grafts', 'Glitched Mods'))}  ·  ${pl((p.faults || []).length, TERM('fault', 'Fault'), TERM('faults', 'Faults'))}`;
    if (!MENU || (p.relics || []).length + (p.grafts || []).length + (p.faults || []).length) txt(ctx, counts, x + w - 14, y + 26, 11, C.dim, 'right', 600, 1);
    const cw = (w - 42) / 2;
    const cA = x + 14, cB = x + 28 + cw;
    const top = y + 44, bot = y + h - 12;
    if (!MENU) { ctx.fillStyle = A(col, 0.15); ctx.fillRect(x + 21 + cw, top, 1, bot - top); }
    // column A: weapon, alt, traits, faults
    const wp = p.weapon || {};
    const A1 = [];
    A1.push({ head: 'ARMAMENT', col: C.gold });
    const grade = clamp(Math.round(num(wp.grade, 1)), 1, 4);
    A1.push({ name: (wp.name || 'Unarmed') + (/\bMk\b/.test(wp.name || '') ? '' : '  ·  Mk ' + ROM[grade]), desc: '', nc: C.white, big: true });
    if (wp.alt) A1.push({ name: 'ALT  ' + wp.alt.name, desc: wp.alt.desc, nc: col });
    for (const tr of wp.traits || []) A1.push({ name: tr.name || tr, desc: tr.desc || '', nc: '#ffe7ad', dot: C.gold });
    if ((p.gadgets || []).length) {
      A1.push({ head: 'GADGETS', col: C.good || '#9fffb0' });
      for (const g of p.gadgets) A1.push({ name: g.name + '  ·  ' + g.key, desc: g.desc, nc: C.white, ref: { kind: 'consumable', id: g.id } });
    }
    if ((p.faults || []).length) {
      A1.push({ head: TERM('faults', 'Faults').toUpperCase(), col: C.danger });
      for (const f of p.faults) A1.push({ name: f.name, desc: f.desc, nc: '#ffd0dc', dot: C.danger });
    }
    const B1 = [];
    B1.push({ head: TERM('relics', 'Mods').toUpperCase(), col });
    if (!(p.relics || []).length) B1.push({ name: 'None installed', desc: '', nc: C.faint });
    for (const r of p.relics || []) B1.push({ name: r.name, desc: r.desc, nc: C.white, dot: col, ref: r.id ? { kind: 'relic', id: r.id } : findByName(r.name) });
    if ((p.grafts || []).length) {
      B1.push({ head: TERM('grafts', 'Glitched Mods').toUpperCase(), col: GLITCH_V });
      for (const g of p.grafts) B1.push({ name: g.name, up: g.up, down: g.down, nc: '#e6d2ff', dot: C.graft, ref: g.id ? { kind: 'graft', id: g.id } : findByName(g.name) });
    }
    listColumn(ctx, A1, cA, top, cw, bot);
    listColumn(ctx, B1, cB, top, cw, bot);
  }
  // When everything does not fit with its description, the list gets denser instead of cutting off:
  // first names only, then names in two columns. Only past that does it say "+n more".
  function listNeed(ctx, list, w) {
    let n = 0;
    for (const e of list) {
      if (e.head) { n += 24; continue; }
      const ind = e.ref && canIcon() ? 30 : 12;
      const dl = e.up || e.down ? 2 : wrap(ctx, e.desc || '', w - ind, 11, 500).slice(0, 2).filter(Boolean).length;
      n += Math.max(18 + dl * 14 + 4, e.ref && canIcon() ? 30 : 0);
    }
    return n;
  }
  function listDense(ctx, list, x, y, w, bot, cols) {
    let cy = y, k = 0;
    const cw = (w - (cols - 1) * 12) / cols, rh = 19;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (e.head) {
        if (k % cols) cy += rh;
        k = 0;
        if (cy + 24 + rh > bot) { const rest = list.slice(i).filter((q) => !q.head).length; if (rest) txt(ctx, '+' + rest + ' more', x, cy + 12, 11, C.dim, 'left', 600, 1); return; }
        txt(ctx, e.head, x, cy + 16, 11, e.col, 'left', 700, 2.5);
        ctx.fillStyle = A(e.col, 0.25); ctx.fillRect(x + tw(ctx, e.head, 11, 700, 2.5) + 6, cy + 12, w - tw(ctx, e.head, 11, 700, 2.5) - 6, 1);
        cy += 24; continue;
      }
      const col = k % cols;
      if (cy + rh > bot) { const rest = list.slice(i).filter((q) => !q.head).length; txt(ctx, '+' + rest + ' more', x, cy + 12, 11, C.dim, 'left', 600, 1); return; }
      const ex = x + col * (cw + 12);
      let nx = ex;
      if (e.ref && icon(ctx, ex + 8, cy + 8, 16, e.ref, 0)) nx += 20;
      else if (e.dot) { ctx.fillStyle = e.dot; ctx.beginPath(); ctx.moveTo(ex + 3, cy + 5); ctx.lineTo(ex + 6, cy + 9); ctx.lineTo(ex + 3, cy + 13); ctx.lineTo(ex, cy + 9); ctx.fill(); nx += 12; }
      const sz = e.big ? 15 : cols > 1 ? 12 : 13;
      txt(ctx, fit(ctx, e.name, cw - (nx - ex), sz, cols > 1 ? 600 : 700), nx, cy + 13, sz, e.nc, 'left', cols > 1 ? 600 : 700);
      k++;
      if (e.big || k % cols === 0) { cy += rh; k = 0; }
    }
  }
  function listColumn(ctx, list, x, y, w, bot) {
    if (MENU && listNeed(ctx, list, w) > bot - y) {
      const items = list.filter((e) => !e.head).length, heads = list.length - items;
      listDense(ctx, list, x, y, w, bot, heads * 24 + items * 19 <= bot - y ? 1 : 2);
      return;
    }
    let cy = y;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      let need;
      let dl = [];
      if (e.head) need = 24;
      else {
        const ind = e.ref && canIcon() ? 30 : 12;
        if (e.up || e.down) dl = [['▲ ' + (e.up || ''), UP_C], ['▼ ' + (e.down || ''), C.danger]];
        else dl = wrap(ctx, e.desc || '', w - ind, 11, 500).slice(0, 2).map((s) => [s, C.dim]);
        need = Math.max(18 + dl.length * 14 + 4, e.ref && canIcon() ? 30 : 0);
      }
      if (cy + need > bot - (i < list.length - 1 ? 16 : 0)) {
        const rest = list.slice(i).filter((q) => !q.head).length;
        if (rest) txt(ctx, '+' + rest + ' more', x, cy + 12, 11, C.dim, 'left', 600, 1);
        return;
      }
      if (e.head) {
        txt(ctx, e.head, x, cy + 16, 11, e.col, 'left', 700, 2.5);
        ctx.fillStyle = A(e.col, 0.25);
        ctx.fillRect(x + tw(ctx, e.head, 11, 700, 2.5) + 6, cy + 12, w - tw(ctx, e.head, 11, 700, 2.5) - 6, 1);
      } else {
        let nx = x;
        if (e.ref && icon(ctx, x + 12, cy + 14, 24, e.ref, 0)) nx += 30;
        else if (e.dot) {
          ctx.fillStyle = e.dot;
          ctx.beginPath(); ctx.moveTo(x + 3, cy + 6); ctx.lineTo(x + 6, cy + 10); ctx.lineTo(x + 3, cy + 14); ctx.lineTo(x, cy + 10); ctx.fill();
          nx += 12;
        }
        const sz = e.big ? 16 : 13;
        txt(ctx, fit(ctx, e.name, w - (nx - x), sz, 700), nx, cy + 14, sz, e.nc, 'left', 700);
        dl.forEach(([s, c], k) => txt(ctx, fit(ctx, s, w - (nx - x), 11, 500), nx, cy + 29 + k * 14, 11, c, 'left', 500));
      }
      cy += need;
    }
  }

  // ---------------------------------------------------------------- save / load slots
  const slotFigs = {};
  function slotFig(key, q, idx, t) {
    const p = slotFigs[key] || (slotFigs[key] = { x: 0, y: 0, vx: 0, vy: 0, aim: 0, sinceFire: 9, meleeCd: 0, dashT: 0, inv: 0, hurtT: 0, shield: 0, z: 0, landT: 0, downed: false, id: idx, r: 10 });
    p.look = q.look || null; p.color = q.color || (idx ? C.p2 : C.p1); p.aim = 0.4 + Math.sin(t * 0.6 + idx) * 0.5; p.id = idx;
    return p;
  }
  function fmtClock(s) { s = Math.max(0, Math.floor(num(s))); const m = Math.floor(s / 60); return m >= 60 ? Math.floor(m / 60) + 'h ' + String(m % 60).padStart(2, '0') + 'm' : m + ':' + String(s % 60).padStart(2, '0'); }
  function whenText(ms) {
    if (!ms) return '';
    const m = Math.round((Date.now() - ms) / 60000);
    return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + ' h ago' : new Date(ms).toLocaleDateString();
  }
  // One of the three games. d (from core.js): { loops, wins, best, unlocks, when, looks, coop, run } or null for a new one.
  function gameCard(ctx, it, d, x, y, w, h, sel, t) {
    it.rect = { x, y, w, h };
    const conf = !!it.confirm, acc = conf ? '#ff6b57' : C.p1;
    ctx.save();
    panel(ctx, x, y, w, h, sel || conf ? acc : A(C.p1, 0.6), { fill: rgbaD(0.92) });
    if (it.enabled === false) ctx.globalAlpha *= 0.5;
    if (sel || conf) { chamfer(ctx, x, y, w, h, 10); ctx.fillStyle = A(acc, conf ? 0.18 : 0.1); ctx.fill(); ctx.strokeStyle = A(acc, 0.9); ctx.lineWidth = conf ? 2.5 : 1.5; ctx.stroke(); }
    const nb = 56; chamfer(ctx, x + 14, y + (h - nb) / 2, nb, nb, 8); ctx.fillStyle = d ? A(acc, 0.16) : 'rgba(255,255,255,0.03)'; ctx.fill();
    ctx.strokeStyle = d ? A(acc, 0.6) : 'rgba(255,255,255,0.15)'; ctx.lineWidth = 1; ctx.stroke();
    txt(ctx, 'GAME', x + 14 + nb / 2, y + h / 2 - 9, 11, C.dim, 'center', 700, 2);
    txt(ctx, String(num(it.n, 1)), x + 14 + nb / 2, y + h / 2 + 17, 24, d ? C.white : C.faint, 'center', 700);
    const tx = x + 90;
    if (!d) {
      txt(ctx, 'NEW GAME', tx, y + h / 2 - 1, 22, sel ? C.white : C.text, 'left', 700, 3);
      txt(ctx, 'Start from the beginning, with nothing unlocked', tx, y + h / 2 + 21, 14, C.dim, 'left', 500);
    } else {
      const a = 'LOOP ' + Math.max(1, num(d.loops)); txt(ctx, a, tx, y + 34, 22, C.white, 'left', 700, 2);
      txt(ctx, whenText(d.when), tx + tw(ctx, a, 22, 700, 2) + 16, y + 34, 13, C.dim, 'left', 600, 0.5);
      txt(ctx, `${num(d.unlocks)} achievement${num(d.unlocks) === 1 ? '' : 's'}  ·  ${num(d.wins) ? 'escaped ' + (num(d.wins) === 1 ? 'once' : num(d.wins) + ' times') : 'best: floor ' + clamp(num(d.best), 1, 4)}`, tx, y + 60, 15, C.text, 'left', 600, 0.4);
      txt(ctx, d.run ? `Saved loop: floor ${num(d.run.floorNo) || num(d.run.floor) + 1}, ${num(d.run.rooms)} room${num(d.run.rooms) === 1 ? '' : 's'} cleared` : 'No saved loop', tx, y + 84, 14, d.run ? C.p1 : C.faint, 'left', 600, 0.4);
      const cols = G.art && G.art.LOOKS ? [...G.art.LOOKS.color, G.art.LOOKS.black] : [], looks = (Array.isArray(d.looks) ? d.looks : []).slice(0, d.coop ? 2 : 1), figW = looks.length === 2 ? 112 : 64;
      ctx.save(); chamfer(ctx, x + w - figW - 24, y + 4, figW + 20, h - 8, 8); ctx.clip();
      looks.forEach((L, i) => { const k = cols[L.color] || {}; drawFigure(ctx, slotFig('g' + it.n + '_' + i, { look: L, color: k.ui || k.hex }, i, t), t, x + w - figW / 2 - 14 + (looks.length === 2 ? (i ? 24 : -24) : 0), y + h / 2 + 10, 1.55, 1); });
      ctx.restore();
    }
    if (conf) { const lab = 'PRESS AGAIN TO DELETE THIS GAME AND ITS UNLOCKS', lw = tw(ctx, lab, 13, 700, 1) + 24; ctx.fillStyle = acc; chamfer(ctx, x + w / 2 - lw / 2, y + h - 13, lw, 24, 5); ctx.fill(); txt(ctx, lab, x + w / 2, y + h + 4, 13, C.ink, 'center', 700, 1); }
    ctx.restore();
  }

  function saves(ctx, t, menu, info) {
    t = num(t);
    info = info || {};
    const W = VW(), H = VH();
    ctx.save();
    if (info.inRun) {
      if (MENU) overlay(ctx, 0.92);
      else { ctx.fillStyle = 'rgba(2,4,9,0.88)'; ctx.fillRect(-EX(), 0, W + 2 * EX(), H); }
      hexGrid(ctx, 0, 0.025);
    } else {
      skyBase(ctx);
      stars(ctx, t, 0.4);
      hexGrid(ctx, t, 0.035);
      vignette(ctx, 0.6);
    }
    scanlines(ctx, 0.06);
    txt(ctx, info.deleting ? 'DELETE A GAME' : 'YOUR GAMES', W / 2, 62, 34, C.white, 'center', 700, 8);
    txt(ctx, info.deleting ? 'Everything in it goes: unlocks, achievements, upgrades and the saved loop.' : 'Each game keeps its own unlocks, achievements, upgrades and robots.', W / 2, 88, 14, C.dim, 'center', 500, 0.5);
    const items = (menu && menu.items) || [];
    const sel = menu && typeof menu.sel === 'number' ? menu.sel : -1;
    const slots = Array.isArray(info.slots) ? info.slots : [];
    const w = 680, x = (W - w) / 2, h = 118;
    let y = 116, si = 0;
    items.forEach((it, i) => {
      if (it.kind === 'slot') {
        const d = slots[num(it.n, si + 1) - 1] || null;
        gameCard(ctx, it, it.empty ? null : d, x, y, w, h, sel === i, t);
        y += h + 14; si++;
      }
    });
    const btns = items.filter((it) => it.kind !== 'slot'), bw = 200, gap = 16;
    btns.forEach((it, k) => smallButton(ctx, it, W / 2 - (btns.length * (bw + gap) - gap) / 2 + k * (bw + gap), Math.max(y + 4, H - 66), bw, 40, items.indexOf(it) === sel, t, it.label || 'Back'));
    ctx.restore();
  }

  // ---------------------------------------------------------------- options
  function options(ctx, t, menu, info) {
    t = num(t); info = info || {};
    const W = VW(), H = VH();
    ctx.save();
    if (info.inRun) { if (MENU) overlay(ctx, 0.93); else { ctx.fillStyle = 'rgba(2,4,9,0.9)'; ctx.fillRect(-EX(), 0, W + 2 * EX(), H); } }
    else { skyBase(ctx); stars(ctx, t, 0.4); hexGrid(ctx, t, 0.035); vignette(ctx, 0.6); }
    scanlines(ctx, 0.06);
    txt(ctx, 'OPTIONS', W / 2, 62, 34, C.white, 'center', 700, 8);
    const items = (menu && menu.items) || [], sel = menu && typeof menu.sel === 'number' ? menu.sel : -1;
    const x = 28, w = 420, y0 = 104, rh = 56, rows = items.filter((it) => it.kind === 'setting').length;
    panel(ctx, x, y0, w, rows * (rh + 6) + 18, C.p1, { fill: rgbaD(0.8) });
    let y = y0 + 12;
    items.forEach((it, i) => {
      if (it.kind !== 'setting') return;
      const on = sel === i, rx = x + 12, rw = w - 24;
      it.rect = { x: rx, y, w: rw, h: rh };
      chamfer(ctx, rx, y, rw, rh, 7); ctx.fillStyle = on ? A(C.p1, 0.16) : 'rgba(255,255,255,0.025)'; ctx.fill();
      ctx.strokeStyle = on ? A(C.p1, 0.7 + 0.2 * Math.sin(t * 5)) : rgbaC(0.1); ctx.lineWidth = 1; ctx.stroke();
      if (on) { ctx.fillStyle = C.p1; ctx.fillRect(rx, y + 6, 3, rh - 12); }
      txt(ctx, String(it.label).toUpperCase(), rx + 14, y + (it.sub ? 25 : rh / 2 + 5), 14, C.white, 'left', 700, 1.5);
      if (it.sub) txt(ctx, fit(ctx, it.sub, 190, 11, 500), rx + 14, y + 41, 11, C.dim, 'left', 500);
      const ax = rx + rw - 184, ay = y + rh / 2 - 13;
      arrowBtn(ctx, ax, ay, 26, -1, on, C.p1); arrowBtn(ctx, rx + rw - 34, ay, 26, 1, on, C.p1);
      it.rectL = { x: ax, y: ay, w: 26, h: 26 };
      const mx = ax + 32, mw = 112;
      if (it.bar != null) {
        it.barRect = { x: mx, y: y + 6, w: mw, h: rh - 12 };
        txt(ctx, it.value, mx + mw / 2, y + 24, 13, C.white, 'center', 700, 1);
        ctx.fillStyle = 'rgba(255,255,255,0.1)'; ctx.fillRect(mx, y + 33, mw, 6);
        ctx.fillStyle = on ? C.p1 : A(C.p1, 0.6); ctx.fillRect(mx, y + 33, mw * clamp(num(it.bar)), 6);
        ctx.fillStyle = C.white; ctx.fillRect(mx + (mw - 3) * clamp(num(it.bar)), y + 30, 3, 12);
      } else txt(ctx, String(it.value).toUpperCase(), mx + mw / 2, y + rh / 2 + 5, 15, C.white, 'center', 700, 1.5);
      y += rh + 6;
    });
    controlsCard(ctx, 470, y0, 462, 366);
    items.forEach((it, i) => { if (it.kind !== 'setting') smallButton(ctx, it, (W - 200) / 2, H - 66, 200, 40, sel === i, t, 'Back'); });
    txt(ctx, '◄ ► CHANGE    ▲ ▼ MOVE', W / 2, H - 82, 11, C.dim, 'center', 600, 1.5);
    ctx.restore();
  }

  // ---------------------------------------------------------------- death / win
  const timers = { death: { t0: 0, last: -1 }, win: { t0: 0, last: -1 } };
  function localT(key, t, info) {
    if (info && typeof info.elapsed === 'number') return info.elapsed;
    const s = timers[key];
    if (s.last < 0 || t < s.last || t - s.last > 0.5) s.t0 = t;
    s.last = t;
    return t - s.t0;
  }
  function fmtTime(s) {
    s = Math.max(0, Math.floor(num(s)));
    const m = Math.floor(s / 60);
    return (m >= 60 ? Math.floor(m / 60) + ':' + String(m % 60).padStart(2, '0') : String(m)) + ':' + String(s % 60).padStart(2, '0');
  }
  function statsPanel(ctx, info, y, acc, a) {
    const W = VW();
    const w = 600, x = (W - w) / 2, h = 112;
    ctx.save();
    ctx.globalAlpha *= a;
    panel(ctx, x, y + (1 - a) * 12, w, h, acc, { fill: rgbaD(0.9) });
    const yy = y + (1 - a) * 12;
    const cells = [
      ['FLOOR', String(num(info.floor))], ['ROOMS', String(num(info.rooms))], ['KILLS', String(num(info.kills))], ['TIME', fmtTime(info.time)],
      ['ECHOES', String(info.echoes == null ? 0 : info.echoes)], [info.coop ? 'VESTIGE EACH' : 'VESTIGE BANKED', '+' + num(info.vestigeBanked)], ['LOOP', String(num(info.loop))],
    ];
    if (info.depth != null) cells.push(['DEPTH', String(num(info.depth))]);
    const perRow = 4, cw = (w - 32) / perRow;
    cells.forEach(([k, val], i) => {
      const cx = x + 16 + (i % perRow) * cw, cy = yy + 14 + Math.floor(i / perRow) * 48;
      txt(ctx, k, cx, cy + 12, 11, C.dim, 'left', 700, 2);
      const vc = k.startsWith('VESTIGE') ? C.vest : k === 'ECHOES' ? C.gold : C.white;
      txt(ctx, val, cx, cy + 36, 22, vc, 'left', 700);
    });
    ctx.restore();
  }
  function selfGlitch(ctx, k, t) {
    // displace horizontal bands of what is already on the canvas (the frozen game)
    if (k <= 0 || !ctx.getTransform) return;
    try {
      const m = ctx.getTransform();
      const cv = ctx.canvas;
      const bands = 7;
      for (let i = 0; i < bands; i++) {
        const seed = Math.floor(t * 18) * 13 + i * 7;
        const y = hash(seed) * VH(), h = 4 + hash(seed + 1) * 26;
        const dx = (hash(seed + 2) - 0.5) * 70 * k;
        const ex = Math.min(EX(), m.e / (m.a || 1));                         // whole width, margins included
        ctx.drawImage(cv, m.e - ex * m.a, m.f + y * m.d, (VW() + 2 * ex) * m.a, h * m.d, dx - ex, y, VW() + 2 * ex, h);
      }
    } catch (e) { /* ignore */ }
  }
  function death(ctx, t, info) {
    info = info || {};
    t = num(t);
    const e = localT('death', t, info);
    const W = VW(), H = VH();
    ctx.save();
    const gk = Math.max(0, 1 - e / 1.2) + (Math.sin(e * 7) > 0.97 ? 0.4 : 0);
    selfGlitch(ctx, gk, t);
    // red flash then darken
    const flash = Math.max(0, 1 - e / 0.35);
    ctx.fillStyle = `rgba(4,2,6,${0.35 + 0.55 * ease(e / 1.0)})`;
    ctx.fillRect(-EX(), 0, W + 2 * EX(), H);
    if (flash > 0) { ctx.fillStyle = A(C.danger, 0.35 * flash); ctx.fillRect(-EX(), 0, W + 2 * EX(), H); }
    if (MENU) scrap(ctx, W / 2, H / 2 - 30, e, H - 70);
    // chromatic tint split
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = A(C.danger, 0.05);
    ctx.fillRect(-4, 0, W, H);
    ctx.fillStyle = 'rgba(80,190,255,0.04)';
    ctx.fillRect(4, 0, W, H);
    ctx.restore();
    // rewind dial
    const cx = W / 2, cy = 214;
    const spin = -e * (3 + 6 * Math.max(0, 1 - e / 2));
    ctx.save();
    ctx.globalAlpha = clamp(e / 0.6);
    for (let i = 0; i < 3; i++) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(spin * (1 + i * 0.4));
      ctx.strokeStyle = A(i === 1 ? C.p1 : C.danger, 0.2 + i * 0.06);
      ctx.lineWidth = i === 1 ? 2 : 1;
      ctx.setLineDash(i === 0 ? [30, 14] : i === 1 ? [90, 30, 6, 30] : [3, 9]);
      ctx.beginPath(); ctx.arc(0, 0, 120 + i * 26, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
    }
    // rewind chevrons
    for (let k = 0; k < 3; k++) {
      const a = 0.25 + 0.6 * ((Math.sin(e * 8 - k * 0.9) + 1) / 2);
      ctx.fillStyle = A(C.p1, a);
      const bx = cx + 30 - k * 22;
      ctx.beginPath(); ctx.moveTo(bx, cy - 74); ctx.lineTo(bx - 16, cy - 64); ctx.lineTo(bx, cy - 54); ctx.closePath(); ctx.fill();
    }
    ctx.restore();
    // INTEGRITY LOST
    const a1 = clamp((e - 0.25) / 0.4);
    if (a1 > 0) {
      ctx.save();
      ctx.globalAlpha = a1;
      const jit = e < 1.4 && hash(Math.floor(e * 24)) > 0.7 ? (hash(Math.floor(e * 31)) - 0.5) * 16 : 0;
      ctx.globalCompositeOperation = 'lighter';
      txt(ctx, 'FELL TO PIECES', cx - 3 + jit, cy + 18, 58, 'rgba(255,79,123,0.5)', 'center', 700, 10);
      txt(ctx, 'FELL TO PIECES', cx + 3 - jit, cy + 18, 58, 'rgba(80,200,255,0.35)', 'center', 700, 10);
      ctx.globalCompositeOperation = 'source-over';
      ctx.shadowColor = C.danger; ctx.shadowBlur = 24;
      txt(ctx, 'FELL TO PIECES', cx + jit * 0.3, cy + 18, 58, '#ffe1e8', 'center', 700, 10);
      ctx.restore();
      if (info.cause) txt(ctx, 'SIGNAL TERMINATED BY  ' + String(info.cause).toUpperCase(), cx, cy + 50, 12, A(C.danger, a1), 'center', 700, 3);
    }
    const a2 = clamp((e - 1.3) / 0.6);
    if (a2 > 0) {
      ctx.save();
      ctx.globalAlpha = a2;
      const line = String(info.line || 'Mom will have you back by breakfast.');
      const long = line.length > 34;
      const sz = long ? 20 : 26, ls = long ? 1 : 4 + (1 - a2) * 8;
      const ls2 = wrap(ctx, line, 820, sz, 500).slice(0, 2);
      ls2.forEach((q, k) => txt(ctx, q, cx, cy + 96 + k * (sz + 6) - (ls2.length - 1) * 8, sz, C.white, 'center', 500, ls));
      ctx.restore();
    }
    const a3 = clamp((e - 2.0) / 0.5);
    if (a3 > 0) statsPanel(ctx, info, 360, C.danger, a3);
    const a4 = clamp((e - 2.6) / 0.4);
    if (a4 > 0) continuePrompt(ctx, a4 * (0.75 + 0.25 * Math.sin(t * 4)), `Press ${(info && info.key) || 'Enter'} to go back to Mom's workshop`);
    scanlines(ctx, 0.08);
    vignette(ctx, 0.6);
    ctx.restore();
  }
  function continuePrompt(ctx, a, s) {
    ctx.save();
    ctx.globalAlpha = clamp(a);
    const g = ctx.createLinearGradient(0, 0, VW(), 0);
    g.addColorStop(0, 'rgba(3,5,10,0)'); g.addColorStop(0.5, 'rgba(3,5,10,0.85)'); g.addColorStop(1, 'rgba(3,5,10,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, VH() - 80, VW(), 40);
    txt(ctx, s.toUpperCase(), VW() / 2, VH() - 54, 14, C.text, 'center', 700, 3);
    ctx.restore();
  }
  const CRACKS = (() => {
    const r = rng(4242), out = [];
    for (let i = 0; i < 14; i++) {
      const ang = (i / 14) * Math.PI * 2 + r() * 0.3;
      const pts = [[0, 0]];
      let a = ang, len = 0;
      for (let k = 0; k < 7; k++) {
        a += (r() - 0.5) * 0.7;
        len += 30 + r() * 60;
        pts.push([Math.cos(a) * len, Math.sin(a) * len * 0.8]);
      }
      out.push({ pts, c: i % 3 === 0 ? C.p1 : C.gold });
    }
    return out;
  })();
  function win(ctx, t, info) {
    info = info || {};
    t = num(t);
    const e = localT('win', t, info);
    const W = VW(), H = VH();
    ctx.save();
    ctx.fillStyle = `rgba(3,5,10,${0.4 + 0.45 * ease(e / 1.2)})`;
    ctx.fillRect(-EX(), 0, W + 2 * EX(), H);
    stars(ctx, t, 0.5);
    const cx = W / 2, cy = 214;
    // fracture lines
    const grow = ease(e / 1.6);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.translate(cx, cy);
    for (const cr of CRACKS) {
      const n = cr.pts.length;
      const upto = grow * (n - 1);
      ctx.strokeStyle = A(MENU && cr.c === NEON.p1 ? '#ffd9a0' : cr.c, 0.42);
      ctx.lineWidth = 1.2;
      ctx.shadowColor = cr.c; ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      for (let k = 1; k < n; k++) {
        const f = clamp(upto - (k - 1));
        if (f <= 0) break;
        const [x0, y0] = cr.pts[k - 1], [x1, y1] = cr.pts[k];
        ctx.lineTo(x0 + (x1 - x0) * f, y0 + (y1 - y0) * f);
      }
      ctx.stroke();
    }
    ctx.shadowBlur = 0;
    ctx.restore();
    glowAt(ctx, C.gold, cx, cy, 60 + 10 * Math.sin(t * 2), 0.35 * grow);
    glowAt(ctx, '#ffffff', cx, cy, 20, 0.5 * grow);
    // drifting shards
    for (let i = 0; i < 24; i++) {
      const ang = hash(i) * Math.PI * 2, sp = 30 + hash(i + 40) * 90;
      const d = e * sp;
      const x = cx + Math.cos(ang) * d, y = cy + Math.sin(ang) * d * 0.8;
      const s = 3 + hash(i + 7) * 6;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(e * (hash(i + 3) - 0.5) * 4);
      ctx.globalAlpha = clamp(1 - e / 6) * 0.8;
      ctx.fillStyle = i % 3 ? C.gold : C.p1;
      ctx.beginPath(); ctx.moveTo(0, -s); ctx.lineTo(s * 0.5, s * 0.6); ctx.lineTo(-s * 0.4, s * 0.3); ctx.closePath(); ctx.fill();
      ctx.restore();
    }
    // white flash
    const fl = Math.max(0, 1 - e / 0.5);
    if (fl > 0) { ctx.fillStyle = `rgba(255,248,230,${0.55 * fl})`; ctx.fillRect(-EX(), 0, W + 2 * EX(), H); }
    const a1 = clamp((e - 0.3) / 0.6);
    if (a1 > 0) {
      ctx.save();
      ctx.globalAlpha = a1;
      const bg = ctx.createLinearGradient(-EX(), 0, W + EX(), 0);
      bg.addColorStop(0, 'rgba(3,5,10,0.2)'); bg.addColorStop(0.5, 'rgba(3,5,10,0.82)'); bg.addColorStop(1, 'rgba(3,5,10,0.2)');
      ctx.fillStyle = bg;
      ctx.fillRect(-EX(), cy - 44, W + 2 * EX(), 156);
      ctx.shadowColor = C.gold; ctx.shadowBlur = 26;
      txt(ctx, 'MONDAY IS OVER', cx, cy + 18, 52, '#fff4d6', 'center', 700, 8 + (1 - a1) * 10);
      ctx.restore();
    }
    const a2 = clamp((e - 1.2) / 0.6);
    if (a2 > 0) {
      ctx.save();
      ctx.globalAlpha = a2;
      txt(ctx, 'You broke free — but the loop remembers.', cx, cy + 62, 18, C.text, 'center', 500, 2);
      const d = Math.max(0, Math.round(num(info.depth)));
      const s = 'THE LOOP DEEPENS  ·  DEPTH ' + d + ' → ' + (d + 1) + '  ·  ENEMIES GROW HARDER';
      const sw = tw(ctx, s, 13, 700, 3) + 40;
      chamfer(ctx, cx - sw / 2, cy + 78, sw, 28, 7);
      ctx.fillStyle = A(C.danger, 0.14); ctx.fill();
      ctx.strokeStyle = A(C.danger, 0.55); ctx.stroke();
      txt(ctx, s, cx, cy + 97, 13, '#ffd0dc', 'center', 700, 3);
      ctx.restore();
    }
    const a3 = clamp((e - 2.0) / 0.5);
    if (a3 > 0) statsPanel(ctx, info, 360, C.gold, a3);
    const a4 = clamp((e - 2.6) / 0.4);
    if (a4 > 0) continuePrompt(ctx, a4 * (0.75 + 0.25 * Math.sin(t * 4)), `Press ${(info && info.key) || 'Enter'} to go back to Mom's workshop`);
    scanlines(ctx, 0.06);
    vignette(ctx, 0.5);
    ctx.restore();
  }

  // ---------------------------------------------------------------- cursor
  // The menu pointer only shows while the mouse is in use: it fades out 2 s after the mouse last moved, and is never drawn
  // before the mouse has moved at all (so a controller player never sees it).
  const PTR = { x: null, y: null, at: -1e9 };
  function cursor(ctx, x, y, mode) {
    const now = (typeof performance !== 'undefined' ? performance.now() : Date.now()) / 1000;
    if (PTR.x === null) { PTR.x = x; PTR.y = y; }
    else if (Math.abs(x - PTR.x) + Math.abs(y - PTR.y) > 0.5) { PTR.x = x; PTR.y = y; PTR.at = now; }
    const shown = mode === 'aim' ? 1 : clamp(1 - (now - PTR.at - 2) / 0.4);
    if (shown <= 0) return;
    ctx.save();
    ctx.globalAlpha *= shown;
    ctx.translate(Math.round(x) + 0.5, Math.round(y) + 0.5);
    const manual = !!(G.players && G.players[0] && G.players[0].manual);
    if (mode === 'aim' && !manual) {
      ctx.beginPath(); ctx.arc(0, 0, 5, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(0,0,0,0.45)'; ctx.lineWidth = 2.5; ctx.stroke();
      ctx.strokeStyle = 'rgba(238,252,255,0.35)'; ctx.lineWidth = 1; ctx.stroke();
      ctx.beginPath(); ctx.arc(0, 0, 1.8, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(238,252,255,0.85)'; ctx.fill();
    } else if (mode === 'aim') {
      const r = 9, gap = 4, len = 6;
      const draw = (col, lw) => {
        ctx.strokeStyle = col; ctx.lineWidth = lw;
        ctx.beginPath(); ctx.arc(0, 0, r, 0.35, Math.PI / 2 - 0.35); ctx.stroke();
        ctx.beginPath(); ctx.arc(0, 0, r, Math.PI / 2 + 0.35, Math.PI - 0.35); ctx.stroke();
        ctx.beginPath(); ctx.arc(0, 0, r, Math.PI + 0.35, Math.PI * 1.5 - 0.35); ctx.stroke();
        ctx.beginPath(); ctx.arc(0, 0, r, Math.PI * 1.5 + 0.35, Math.PI * 2 - 0.35); ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(r + gap - 2, 0); ctx.lineTo(r + gap + len, 0);
        ctx.moveTo(-r - gap + 2, 0); ctx.lineTo(-r - gap - len, 0);
        ctx.moveTo(0, r + gap - 2); ctx.lineTo(0, r + gap + len);
        ctx.moveTo(0, -r - gap + 2); ctx.lineTo(0, -r - gap - len);
        ctx.stroke();
      };
      draw('rgba(0,0,0,0.75)', 3.5);
      draw('#f2fdff', 1.5);
      ctx.fillStyle = 'rgba(0,0,0,0.7)';
      ctx.fillRect(-2, -2, 4, 4);
      ctx.fillStyle = C.p1;
      ctx.fillRect(-1, -1, 2, 2);
    } else {
      ctx.beginPath();
      ctx.moveTo(0, 0); ctx.lineTo(0, 17); ctx.lineTo(4.5, 13); ctx.lineTo(8, 20); ctx.lineTo(10.5, 19); ctx.lineTo(7, 12); ctx.lineTo(13, 12);
      ctx.closePath();
      ctx.fillStyle = '#eefcff';
      ctx.fill();
      ctx.strokeStyle = 'rgba(2,6,12,0.9)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.strokeStyle = C.p1;
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(1.5, 3); ctx.lineTo(1.5, 13); ctx.stroke();
    }
    ctx.restore();
  }

  // Menu screens draw in the workshop theme. The shared pieces are exposed for other modules (feats.js, story.js):
  //   G.ui.backdrop(ctx, t, { lamp, lampX, pool })   full workshop wall (cached) with gears and the swinging lamp
  //   G.ui.overlay(ctx, a)                            warm dim layer for screens drawn over the game
  //   G.ui.plate(ctx, x, y, w, h, accent, { r, rivets, stripe, flat })   riveted steel panel
  //   G.ui.button(ctx, item, x, y, w, h, selected, t, accent)   menu row (sets item.rect; bolt screws in when selected)
  //   G.ui.bigButton(ctx, item, x, y, w, h, selected, t, accent, sub, primary), G.ui.smallButton(ctx, item, x, y, w, h, selected, t, defaultLabel)
  //   G.ui.text(ctx, s, x, y, size, color, align, weight, letterSpacing), G.ui.bolt(ctx, x, y, r, rot), G.ui.rivet(ctx, x, y, r),
  //   G.ui.hazard(ctx, x, y, w, h), G.ui.logo(ctx, cx, cy, t, capHeight), G.ui.palette (colours), G.ui.font (font family)
  // ---------------------------------------------------------------- big map: a little scale model of the floor on the bench
  // G.ui.map(ctx, v, t). v = { minimap: { rooms: [{ gx, gy, type, visited, seen, current, cleared, doors, w?, h?, name?, note?, exit?, left? }] },
  //   sel: { gx, gy } | null, canTravel, reason, players: [{ color, gx, gy }], keys, floor?, view: { yaw, tilt, zoom, x, y } }.
  // Rooms are low blocks on a blueprint pinned to a steel plate, drawn from flat shaded faces sorted back to front (no library).
  // view: yaw in radians (free), tilt in radians (35 to 80 degrees; a value above 3 is read as degrees), zoom 1 = fit, x/y = the
  // point looked at in room-grid units. Labels always face the viewer and never overlap. G.ui.mapPick(v) gives the room nearest
  // the middle of the view, G.ui.mapAt(v, x, y) the room under a screen point (for a mouse click).
  const MAPT = {
    shop: { icon: 'shop', word: 'SHOP', name: () => (G.TERMS && G.TERMS.shop) || 'Mod Shop', col: '#ffd36b' },
    treasure: { icon: 'chest', word: 'CHEST', name: () => 'Chest room', col: '#ffd36b' },
    boss: { icon: 'boss', word: 'BOSS', name: () => 'Boss door', col: '#ff6a55' },
    graft: { icon: 'glitch', word: () => ((G.TERMS && G.TERMS.grafts) || 'Glitched Mods').toUpperCase(), name: () => (G.TERMS && G.TERMS.grafts) || 'Glitched Mods', col: '#c99dff' },
    malign: { icon: 'malign', word: () => ((G.TERMS && G.TERMS.malign) || 'Corrupted').toUpperCase(), name: () => ((G.TERMS && G.TERMS.malign) || 'Corrupted') + ' cache', col: '#ff6a55' },
    start: { icon: 'start', word: 'START', name: () => 'Landing room', col: '#ffb547' },
  };
  const MAPCOL = { combat: '#c39a68', start: '#d9a45a', shop: '#e0b85a', treasure: '#e0b85a', boss: '#a8524a', graft: '#a98bc9', malign: '#b8584c' };
  const SHADES = new Map();
  function shadeOf(hex, k) { k = Math.round(k * 20) / 20; const key = hex + k; let s = SHADES.get(key); if (!s) { s = mix('#120c08', hex, k); SHADES.set(key, s); } return s; }
  const ROOMS_OF = (v) => (((v && v.minimap && v.minimap.rooms) || []).filter((r) => r && (r.seen || r.visited || r.current)));
  function mapCam(v, rooms) {
    const vw = (v && v.view) || {}, W = VW(), H = VH();
    let tilt = num(vw.tilt, 1.05); if (tilt > 3) tilt = tilt * Math.PI / 180; tilt = clamp(tilt, 0.55, 1.45);
    const yaw = num(vw.yaw, 0), cur = rooms.find((r) => r.current) || rooms[0] || { gx: 0, gy: 0 };
    let gx0 = Infinity, gx1 = -Infinity, gy0 = Infinity, gy1 = -Infinity;
    for (const r of rooms) { gx0 = Math.min(gx0, r.gx); gx1 = Math.max(gx1, r.gx); gy0 = Math.min(gy0, r.gy); gy1 = Math.max(gy1, r.gy); }
    if (!rooms.length) gx0 = gx1 = gy0 = gy1 = 0;
    const diag = Math.hypot(gx1 - gx0 + 1, gy1 - gy0 + 1), fit = clamp(560 / (diag + 0.8), 46, 118), S = fit * clamp(num(vw.zoom, 1), 0.4, 3);
    return { yaw, tilt, cY: Math.cos(yaw), sY: Math.sin(yaw), sT: Math.sin(tilt), cT: Math.cos(tilt), S, x: num(vw.x, cur.gx), y: num(vw.y, cur.gy), ox: W * 0.44, oy: H * 0.53, gx0, gx1, gy0, gy1 };
  }
  // world (grid x, grid y, height) -> screen; P.d is the depth (bigger = nearer the viewer)
  const P = { X: 0, Y: 0, d: 0 };
  function mproj(c, x, y, z) { const rx = x - c.x, ry = y - c.y, u = rx * c.cY - ry * c.sY, d = rx * c.sY + ry * c.cY; P.X = c.ox + u * c.S; P.Y = c.oy + (d * c.sT - z * c.cT) * c.S; P.d = d; return P; }
  function roomSize(r) { return [clamp(num(r.w, 1280) / 2300, 0.5, 0.8), clamp(num(r.h, 880) / 2300, 0.36, 0.72)]; }
  // a box from (x0,y0)-(x1,y1), z0..z1: the sides that face the viewer, then the top. The light comes from the far top-left of the floor.
  const LX = -0.55, LY = -0.83;
  function mbox(ctx, c, x0, y0, x1, y1, z0, z1, col, o) {
    const pts = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], nrm = [[0, -1], [1, 0], [0, 1], [-1, 0]];
    ctx.lineJoin = 'round';
    for (let i = 0; i < 4; i++) {
      const [nx, ny] = nrm[i]; if (nx * c.sY + ny * c.cY <= 0.001) continue;          // faces away
      const a = pts[i], b = pts[(i + 1) % 4], lit = 0.5 + 0.3 * Math.max(0, nx * LX + ny * LY);
      ctx.beginPath(); mproj(c, a[0], a[1], z0); ctx.moveTo(P.X, P.Y); mproj(c, b[0], b[1], z0); ctx.lineTo(P.X, P.Y); mproj(c, b[0], b[1], z1); ctx.lineTo(P.X, P.Y); mproj(c, a[0], a[1], z1); ctx.lineTo(P.X, P.Y); ctx.closePath();
      ctx.fillStyle = shadeOf(o && o.side || col, lit); ctx.fill(); ctx.strokeStyle = 'rgba(18,12,8,0.75)'; ctx.lineWidth = 1; ctx.stroke();
    }
    ctx.beginPath(); for (let i = 0; i < 4; i++) { mproj(c, pts[i][0], pts[i][1], z1); i ? ctx.lineTo(P.X, P.Y) : ctx.moveTo(P.X, P.Y); } ctx.closePath();
    if (!(o && o.noTop)) { ctx.fillStyle = shadeOf(col, 0.98); ctx.fill(); ctx.strokeStyle = 'rgba(18,12,8,0.8)'; ctx.lineWidth = 1.2; ctx.stroke(); }
  }
  function topPath(ctx, c, r, z) { const [w, h] = roomSize(r); ctx.beginPath(); mproj(c, r.gx - w / 2, r.gy - h / 2, z); ctx.moveTo(P.X, P.Y); mproj(c, r.gx + w / 2, r.gy - h / 2, z); ctx.lineTo(P.X, P.Y); mproj(c, r.gx + w / 2, r.gy + h / 2, z); ctx.lineTo(P.X, P.Y); mproj(c, r.gx - w / 2, r.gy + h / 2, z); ctx.lineTo(P.X, P.Y); ctx.closePath(); }
  const RH = 0.16;                                                // block height of a visited room
  const roomZ = (r) => (r.visited || r.current ? RH : 0.012);
  const wayDown = (r) => !!(r.exit || (r.type === 'boss' && r.cleared));
  const hasNote = (r) => !!(r.note || r.log || r.story);
  function roomWord(r) {
    if (wayDown(r)) return 'WAY DOWN';
    const m = MAPT[r.type]; if (m) return typeof m.word === 'function' ? m.word() : m.word;
    if (hasNote(r)) return 'NOTE';
    return '';
  }
  function roomName(r) {
    if (r.name) return String(r.name);
    if (wayDown(r)) return 'The way down';
    const m = MAPT[r.type]; if (m) return m.name();
    return r.visited || r.current ? (r.cleared ? 'Cleared room' : 'Fight room') : 'Room not visited yet';
  }
  // the little icons on top of the special rooms (screen space, always facing you)
  function mapIcon(ctx, kind, x, y, s, col) {
    ctx.save(); ctx.translate(x, y); ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.arc(0, 0, s, 0, TAU); ctx.fillStyle = 'rgba(28,20,14,0.92)'; ctx.fill(); ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.stroke();
    const k = s / 14; ctx.scale(k, k); ctx.strokeStyle = '#17120e'; ctx.lineWidth = 1.4;
    if (kind === 'shop') {                                       // hanging sign with a nut on it
      ctx.fillStyle = '#8a847c'; ctx.fillRect(-6, -9, 1.5, 4); ctx.fillRect(4.5, -9, 1.5, 4);
      ctx.beginPath(); rrect(ctx, -9, -5, 18, 12, 2); ctx.fillStyle = '#ffd36b'; ctx.fill(); ctx.stroke();
      hexPath(ctx, 0, 1, 4); ctx.fillStyle = '#6b4a14'; ctx.fill(); ctx.beginPath(); ctx.arc(0, 1, 1.6, 0, TAU); ctx.fillStyle = '#ffd36b'; ctx.fill();
    } else if (kind === 'chest') {
      ctx.beginPath(); rrect(ctx, -9, -3, 18, 10, 1.5); ctx.fillStyle = '#a0632e'; ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-9, -3); ctx.quadraticCurveTo(0, -11, 9, -3); ctx.closePath(); ctx.fillStyle = '#c47d3c'; ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#ffd36b'; ctx.fillRect(-2, -4, 4, 5); ctx.strokeRect(-2, -4, 4, 5);
    } else if (kind === 'boss') {                                // an angry bolt head
      hexPath(ctx, 0, 0, 9.5); ctx.fillStyle = '#d0402e'; ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#fff7ea'; ctx.beginPath(); ctx.moveTo(-6, -2.5); ctx.lineTo(-1.5, -0.5); ctx.lineTo(-5.5, 1.5); ctx.closePath(); ctx.fill(); ctx.beginPath(); ctx.moveTo(6, -2.5); ctx.lineTo(1.5, -0.5); ctx.lineTo(5.5, 1.5); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#17120e'; ctx.fillRect(-4, 4, 8, 1.6);
    } else if (kind === 'down') {                                // an open hatch with an arrow
      ctx.beginPath(); ctx.ellipse(0, 3, 9, 5, 0, 0, TAU); ctx.fillStyle = '#0d0a08'; ctx.fill(); ctx.strokeStyle = '#8a847c'; ctx.lineWidth = 1.6; ctx.stroke();
      ctx.strokeStyle = '#ffd36b'; ctx.lineWidth = 2.6; ctx.beginPath(); ctx.moveTo(0, -9); ctx.lineTo(0, 2); ctx.moveTo(-4, -2); ctx.lineTo(0, 2.5); ctx.lineTo(4, -2); ctx.stroke();
    } else if (kind === 'note') {
      ctx.rotate(-0.12); ctx.beginPath(); rrect(ctx, -7, -9, 14, 18, 1.5); ctx.fillStyle = '#f1e5d3'; ctx.fill(); ctx.stroke();
      ctx.strokeStyle = '#8a7d6c'; ctx.lineWidth = 1.2; for (let i = 0; i < 4; i++) { ctx.beginPath(); ctx.moveTo(-4, -5 + i * 3.6); ctx.lineTo(i === 3 ? 1 : 4, -5 + i * 3.6); ctx.stroke(); }
    } else if (kind === 'glitch' || kind === 'malign') {        // a mod chip; glitched ones are cut through, corrupted ones cracked red
      ctx.beginPath(); rrect(ctx, -8, -8, 16, 16, 2); ctx.fillStyle = kind === 'glitch' ? '#8e6bc0' : '#a83a2c'; ctx.fill(); ctx.stroke();
      ctx.strokeStyle = '#17120e'; for (let i = -1; i <= 1; i++) { ctx.beginPath(); ctx.moveTo(-11, i * 5); ctx.lineTo(-8, i * 5); ctx.moveTo(8, i * 5); ctx.lineTo(11, i * 5); ctx.stroke(); }
      ctx.strokeStyle = kind === 'glitch' ? '#f0e4ff' : '#ffd0c4'; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(-5, -5); ctx.lineTo(0, -1); ctx.lineTo(-2, 1); ctx.lineTo(5, 5); ctx.stroke();
    } else if (kind === 'start') {
      ctx.fillStyle = '#8a847c'; ctx.fillRect(-5, -9, 2, 18); ctx.beginPath(); ctx.moveTo(-3, -9); ctx.lineTo(8, -5); ctx.lineTo(-3, -1); ctx.closePath(); ctx.fillStyle = '#ffb547'; ctx.fill(); ctx.stroke();
    } else if (kind === 'unknown') {
      ctx.font = '800 15px Rajdhani, system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.fillStyle = '#cdbda5'; ctx.fillText('?', 0, 5.5);
    }
    ctx.restore();
  }
  // things still lying in a room: small round badges (items, gadget, gun, health)
  function leftBadges(r) {
    const L = r.left; if (!L) return null; const out = [];
    if (num(L.items) > 0) out.push(['items', num(L.items)]); if (L.gadget) out.push(['gadget', 0]); if (L.weapon) out.push(['weapon', 0]); if (L.health) out.push(['health', 0]);
    return out.length ? out : null;
  }
  function leftIcon(ctx, kind, n, x, y) {
    ctx.save(); ctx.translate(x, y);
    ctx.beginPath(); ctx.arc(0, 0, 8.5, 0, TAU); ctx.fillStyle = '#f1e5d3'; ctx.fill(); ctx.strokeStyle = '#17120e'; ctx.lineWidth = 1.4; ctx.stroke();
    ctx.fillStyle = '#17120e'; ctx.strokeStyle = '#17120e';
    if (kind === 'items') { ctx.font = '800 11px Rajdhani, system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.fillText(String(Math.min(9, n)), 0, 4); }
    else if (kind === 'health') { ctx.fillStyle = '#d0402e'; ctx.fillRect(-1.6, -5, 3.2, 10); ctx.fillRect(-5, -1.6, 10, 3.2); }
    else if (kind === 'gadget') { ctx.beginPath(); ctx.arc(0, 1, 4, 0, TAU); ctx.fill(); ctx.fillRect(-1, -6, 2, 3); }
    else { ctx.fillRect(-5.5, -2.5, 9, 3.4); ctx.fillRect(-4.5, 0, 3, 4.5); }
    ctx.restore();
  }
  function leftWords(r) {
    const L = r.left || {}, w = [];
    if (num(L.items) > 0) w.push(L.items + (L.items === 1 ? ' item' : ' items')); if (L.gadget) w.push('a gadget'); if (L.weapon) w.push('a gun'); if (L.health) w.push('health');
    return w.join(' · ');
  }
  function mapKeys(v) {
    const k = v && v.keys;
    if (Array.isArray(k)) return k;
    const o = k || {};
    return [[o.move || 'WASD', 'move'], [o.turn || 'Drag', 'turn'], [o.zoom || 'Wheel', 'zoom'], [o.travel || 'Enter', 'travel'], [o.close || 'M / Esc', 'close']];
  }

  function mapScreen(ctx, v, t) {
    t = num(t); v = v || {}; const W = VW(), H = VH(), rooms = ROOMS_OF(v), c = mapCam(v, rooms);
    const key = (x, y) => x * 1000 + y, at = new Map(); for (const r of rooms) at.set(key(r.gx, r.gy), r);
    const sel = v.sel ? at.get(key(v.sel.gx, v.sel.gy)) : null;
    ctx.save();
    backdrop(ctx, t, { lamp: false });
    ctx.fillStyle = 'rgba(16,11,7,0.35)'; ctx.fillRect(-EX(), 0, W + 2 * EX(), H);
    // the base: a steel plate with the blueprint pinned on top
    const m = 0.85, bx0 = c.gx0 - m, bx1 = c.gx1 + m, by0 = c.gy0 - m, by1 = c.gy1 + m;
    mbox(ctx, c, bx0 - 0.12, by0 - 0.12, bx1 + 0.12, by1 + 0.12, -0.2, -0.02, '#6d665f');
    mbox(ctx, c, bx0, by0, bx1, by1, -0.02, 0, '#2c5f8a', { side: '#c9c0b2' });
    ctx.strokeStyle = 'rgba(210,232,255,0.16)'; ctx.lineWidth = 1; ctx.beginPath();
    for (let gx = Math.ceil(bx0 * 4) / 4; gx <= bx1; gx += 0.25) { mproj(c, gx, by0, 0); ctx.moveTo(P.X, P.Y); mproj(c, gx, by1, 0); ctx.lineTo(P.X, P.Y); }
    for (let gy = Math.ceil(by0 * 4) / 4; gy <= by1; gy += 0.25) { mproj(c, bx0, gy, 0); ctx.moveTo(P.X, P.Y); mproj(c, bx1, gy, 0); ctx.lineTo(P.X, P.Y); }
    ctx.stroke();
    for (const [px, py] of [[bx0 + 0.15, by0 + 0.15], [bx1 - 0.15, by0 + 0.15], [bx1 - 0.15, by1 - 0.15], [bx0 + 0.15, by1 - 0.15]]) { mproj(c, px, py, 0); ctx.beginPath(); ctx.arc(P.X, P.Y, 4, 0, TAU); ctx.fillStyle = '#d0402e'; ctx.fill(); ctx.strokeStyle = '#17120e'; ctx.lineWidth = 1.2; ctx.stroke(); }
    // corridors: short bridges between rooms, stubs toward rooms not seen yet
    const DIRS = { e: [1, 0], s: [0, 1], w: [-1, 0], n: [0, -1] };
    for (const r of rooms) {
      const d = r.doors || {}, [w, h] = roomSize(r);
      for (const k in DIRS) {
        if (!d[k]) continue; const [dx, dy] = DIRS[k], nb = at.get(key(r.gx + dx, r.gy + dy));
        if (nb && (k === 'w' || k === 'n')) continue;
        const lit = (r.visited || r.current) && nb && (nb.visited || nb.current), hw = 0.07, z = lit ? 0.06 : 0.015;
        const a = dx ? r.gx + dx * w / 2 : r.gy + dy * h / 2, b = nb ? (dx ? nb.gx - dx * roomSize(nb)[0] / 2 : nb.gy - dy * roomSize(nb)[1] / 2) : a + (dx || dy) * 0.14;
        if (dx) mbox(ctx, c, Math.min(a, b), r.gy - hw, Math.max(a, b), r.gy + hw, 0, z, lit ? '#9c958c' : '#5a7f9f');
        else mbox(ctx, c, r.gx - hw, Math.min(a, b), r.gx + hw, Math.max(a, b), 0, z, lit ? '#9c958c' : '#5a7f9f');
      }
    }
    // rooms, back to front
    const order = rooms.slice().sort((a, b) => (a.gx * c.sY + a.gy * c.cY) - (b.gx * c.sY + b.gy * c.cY));
    for (const r of order) {
      const [w, h] = roomSize(r), z = roomZ(r), col = MAPCOL[r.type] || MAPCOL.combat;
      if (r.visited || r.current) {
        mbox(ctx, c, r.gx - w / 2, r.gy - h / 2, r.gx + w / 2, r.gy + h / 2, 0, z, col, { side: '#8f8880' });
        // a thin steel rim and, on the floor of a cleared room, nothing; an uncleared one gets a hatched band
        topPath(ctx, c, r, z); ctx.strokeStyle = 'rgba(255,246,228,0.35)'; ctx.lineWidth = 1; ctx.stroke();
      } else {
        topPath(ctx, c, r, 0.012); ctx.fillStyle = 'rgba(200,225,250,0.10)'; ctx.fill();
        ctx.setLineDash([5, 4]); ctx.strokeStyle = 'rgba(220,236,255,0.75)'; ctx.lineWidth = 1.6; ctx.stroke(); ctx.setLineDash([]);
      }
      if (r.current) {                                             // lit by a small lamp
        topPath(ctx, c, r, z); ctx.save(); ctx.clip(); mproj(c, r.gx, r.gy, z);
        ctx.globalCompositeOperation = 'lighter'; ctx.fillStyle = 'rgba(255,200,120,0.32)'; ctx.beginPath(); ctx.ellipse(P.X, P.Y, w * c.S * 0.55, h * c.S * 0.55 * c.sT + 4, 0, 0, TAU); ctx.fill(); ctx.restore();
      }
      if (r === sel) { topPath(ctx, c, r, z + 0.002); ctx.strokeStyle = '#ffb547'; ctx.lineWidth = 3.2; ctx.stroke(); ctx.strokeStyle = 'rgba(255,240,210,0.9)'; ctx.lineWidth = 1; ctx.stroke(); }
    }
    // icons, figures and words, always upright; nearer ones last
    const s = clamp(c.S * 0.15, 10, 16), boxes = [];
    const free = (x, y, w, h) => { for (const b of boxes) if (x < b[0] + b[2] && x + w > b[0] && y < b[1] + b[3] && y + h > b[1]) return false; boxes.push([x, y, w, h]); return true; };
    const labels = [];
    for (const r of order) {
      const z = roomZ(r); mproj(c, r.gx, r.gy, z); const X = P.X, Y = P.Y;
      const word = roomWord(r), kind = wayDown(r) ? 'down' : MAPT[r.type] ? MAPT[r.type].icon : hasNote(r) ? 'note' : !(r.visited || r.current) ? 'unknown' : null;
      let iy = Y - s - 4;
      if (r.current) {                                             // the lamp above, the players' little figures on the floor
        const ly = Y - c.S * 0.55 * c.cT - 26;
        ctx.strokeStyle = '#1d1714'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(X, ly - 30); ctx.lineTo(X, ly); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(X - 4, ly); ctx.lineTo(X + 4, ly); ctx.lineTo(X + 11, ly + 8); ctx.lineTo(X - 11, ly + 8); ctx.closePath(); ctx.fillStyle = '#e08a2c'; ctx.fill(); ctx.strokeStyle = '#17120e'; ctx.stroke();
        ctx.beginPath(); ctx.arc(X, ly + 9, 3.2, 0, Math.PI); ctx.fillStyle = '#fff6d8'; ctx.fill();
        const ps = (v.players || []).filter((p) => p && p.gx === r.gx && p.gy === r.gy);
        ps.forEach((p, i) => {
          const fx = X + (ps.length > 1 ? (i ? 9 : -9) : 0) * clamp(c.S / 90, 0.8, 1.3), fy = Y + 2, k = clamp(c.S / 90, 0.85, 1.35);
          ctx.save(); ctx.translate(fx, fy); ctx.scale(k, k);
          ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.beginPath(); ctx.ellipse(0, 0, 6, 2, 0, 0, TAU); ctx.fill();
          ctx.fillStyle = p.color || '#ffb547'; ctx.strokeStyle = '#17120e'; ctx.lineWidth = 1.4;
          ctx.beginPath(); rrect(ctx, -4, -15, 8, 14, 3.5); ctx.fill(); ctx.stroke(); ctx.beginPath(); ctx.arc(0, -19, 4.2, 0, TAU); ctx.fill(); ctx.stroke();
          ctx.fillStyle = '#9fe8ff'; ctx.fillRect(-2.4, -20, 4.8, 1.6);
          ctx.restore();
        });
        iy = Y - s - 26;
        free(X - 14, Y - 26, 28, 28);
      }
      if (kind) { if (free(X - s, iy - s, s * 2, s * 2) || ((r === sel || r.current) && boxes.push([X - s, iy - s, s * 2, s * 2]))) mapIcon(ctx, kind, X, iy, s, kind === 'unknown' ? '#cdbda5' : (MAPT[r.type] || {}).col || '#ffd36b'); }
      const lb = leftBadges(r);
      if (lb) lb.forEach((b, i) => leftIcon(ctx, b[0], b[1], X + (kind ? s + 6 : -((lb.length - 1) * 9)) + i * 18, iy + (kind ? 0 : 0)));
      // where the words may go: under the room (or under its icon), else stacked above the icon, never over it
      const top = kind ? iy - s - 21 : iy - 21;
      if (word || r.current) labels.push([r, X, r.current ? [Y + 6, Y + 22, top] : [iy + s + 4, iy + s + 20, top], r.current ? 'YOU ARE HERE' : word]);
    }
    // words last, most important first, each only where it fits
    labels.sort((a, b) => (b[0] === sel) - (a[0] === sel) || (b[0].current ? 1 : 0) - (a[0].current ? 1 : 0));
    for (const [r, X, ys, word] of labels) {
      const w = tw(ctx, word, 12, 800, 1.2) + 12;
      for (const y of ys) {
        if (!free(X - w / 2, y, w, 17)) continue;
        ctx.fillStyle = 'rgba(20,14,9,0.86)'; ctx.beginPath(); rrect(ctx, X - w / 2, y, w, 17, 4); ctx.fill();
        txt(ctx, word, X, y + 13, 12, r.current ? '#ffb547' : (MAPT[r.type] || {}).col || '#fff7ea', 'center', 800, 1.2);
        break;
      }
    }
    // the look point and the compass (which way is up on the real floor)
    ctx.strokeStyle = 'rgba(255,240,210,0.7)'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(c.ox, c.oy, 7, 0, TAU); ctx.moveTo(c.ox - 12, c.oy); ctx.lineTo(c.ox - 4, c.oy); ctx.moveTo(c.ox + 4, c.oy); ctx.lineTo(c.ox + 12, c.oy); ctx.stroke();
    {
      const cx = 66, cy = H - 96, ux = Math.sin(c.yaw), uy = -Math.cos(c.yaw) * c.sT, l = Math.hypot(ux, uy) || 1;
      ctx.beginPath(); ctx.arc(cx, cy, 30, 0, TAU); ctx.fillStyle = 'rgba(28,20,14,0.9)'; ctx.fill(); ctx.strokeStyle = '#8a847c'; ctx.lineWidth = 2; ctx.stroke();
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(Math.atan2(uy / l, ux / l) + Math.PI / 2);
      ctx.beginPath(); ctx.moveTo(0, -22); ctx.lineTo(7, 2); ctx.lineTo(0, -3); ctx.lineTo(-7, 2); ctx.closePath(); ctx.fillStyle = '#ffb547'; ctx.fill(); ctx.strokeStyle = '#17120e'; ctx.lineWidth = 1.2; ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, 22); ctx.lineTo(5, 4); ctx.lineTo(-5, 4); ctx.closePath(); ctx.fillStyle = '#6d665f'; ctx.fill(); ctx.stroke();
      ctx.restore(); txt(ctx, 'UP', cx, cy + 46, 11, C.dim, 'center', 800, 2);
    }
    // title plate and legend
    plate(ctx, 18, 16, 250, 46, C.p1, { r: 8 });
    txt(ctx, 'FLOOR MAP', 34, 46, 20, C.white, 'left', 800, 3);
    if (v.floor != null) txt(ctx, 'FLOOR ' + v.floor, 254, 46, 13, C.p1, 'right', 700, 1.5);
    {
      const items = [['shop', 'Shop', '#ffd36b'], ['chest', 'Chest', '#ffd36b'], ['note', 'Note', '#ffd36b'], ['boss', 'Boss', '#ff6a55'], ['down', 'Way down', '#ffd36b'], ['unknown', 'Not visited', '#cdbda5']];
      const lx = 18, ly = 76, lh = 26;
      plate(ctx, lx, ly, 150, items.length * lh + 18, null, { r: 8, rivets: false, stripe: false });
      items.forEach(([k, w, col], i) => { mapIcon(ctx, k, lx + 22, ly + 22 + i * lh, 10, col); txt(ctx, w, lx + 40, ly + 27 + i * lh, 13, C.text, 'left', 700); });
    }
    // the card for the selected room
    if (sel) {
      const cw = 290, ch = 140, x = W - cw - 16, y = H - ch - 50, kind = wayDown(sel) ? 'down' : MAPT[sel.type] ? MAPT[sel.type].icon : hasNote(sel) ? 'note' : !(sel.visited || sel.current) ? 'unknown' : null;
      plate(ctx, x, y, cw, ch, C.p1, { r: 10 });
      if (kind) mapIcon(ctx, kind, x + 30, y + 32, 15, kind === 'unknown' ? '#cdbda5' : (MAPT[sel.type] || {}).col || '#ffd36b');
      txt(ctx, fit(ctx, roomName(sel).toUpperCase(), cw - (kind ? 70 : 36), 18, 800, 1.5), x + (kind ? 54 : 18), y + 38, 18, C.white, 'left', 800, 1.5);
      const st = (!(sel.visited || sel.current) ? 'Not visited yet' : sel.cleared ? 'Cleared' : 'Not cleared yet') + (sel.current ? '  ·  you are here' : '');
      txt(ctx, st, x + 18, y + 62, 14, sel.current ? C.p1 : C.dim, 'left', 700);
      const lw = leftWords(sel);
      txt(ctx, fit(ctx, lw ? 'Still here: ' + lw : hasNote(sel) ? 'A note is waiting here' : '', cw - 36, 14, 600), x + 18, y + 84, 14, C.text, 'left', 600);
      const by = y + ch - 44, kk = mapKeys(v).find((q) => /travel/i.test(q[1]));
      if (v.canTravel) { paintPlate(ctx, x + 14, by, cw - 28, 34, 7, C.p1, true); txt(ctx, (kk ? '[' + kk[0] + ']  ' : '') + 'TRAVEL HERE', x + cw / 2, by + 23, 16, C.ink, 'center', 800, 2); }
      else { slotPlate(ctx, x + 14, by, cw - 28, 34, 7); txt(ctx, fit(ctx, v.reason || (sel.current ? 'Pick another room' : "Can't travel there"), cw - 50, 14, 700), x + cw / 2, by + 22, 14, C.dim, 'center', 700); }
    }
    // button hints for the device in use
    {
      const ks = mapKeys(v); let w = 0; const parts = ks.map(([k, l]) => { const a = tw(ctx, k, 12, 800, 1) + 14, b = tw(ctx, l, 12, 600, 1); w += a + b + 26; return [k, l, a, b]; });
      let x = (W - w) / 2 + 10; const y = H - 30;
      ctx.fillStyle = 'rgba(20,14,9,0.85)'; ctx.beginPath(); rrect(ctx, x - 14, y - 6, w + 8, 26, 6); ctx.fill();
      for (const [k, l, a, b] of parts) { slotPlate(ctx, x, y - 2, a, 18, 4); txt(ctx, k, x + a / 2, y + 11, 12, C.p1, 'center', 800, 1); txt(ctx, l, x + a + 6, y + 11, 12, C.text, 'left', 600, 1); x += a + b + 26; }
    }
    ctx.restore();
  }
  // the room nearest the look point; it keeps the current choice unless another is clearly nearer, so turning never flips it
  function mapPick(v) {
    const rooms = ROOMS_OF(v); if (!rooms.length) return null; const c = mapCam(v, rooms);
    let best = null, bd = Infinity, cur = null, cd = Infinity;
    for (const r of rooms) { const d = Math.hypot(r.gx - c.x, (r.gy - c.y)); if (d < bd) { bd = d; best = r; } if (v.sel && r.gx === v.sel.gx && r.gy === v.sel.gy) { cur = r; cd = d; } }
    const pick = cur && cd < bd + 0.2 && cd < 0.75 ? cur : best;
    return pick ? { gx: pick.gx, gy: pick.gy } : null;
  }
  // the room under a screen point (mouse click), nearest the viewer first
  function mapAt(v, x, y) {
    const rooms = ROOMS_OF(v); if (!rooms.length) return null; const c = mapCam(v, rooms);
    const order = rooms.slice().sort((a, b) => (b.gx * c.sY + b.gy * c.cY) - (a.gx * c.sY + a.gy * c.cY));
    for (const r of order) {
      const [w, h] = roomSize(r), z = roomZ(r), q = [];
      for (const [dx, dy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { mproj(c, r.gx + dx * w / 2, r.gy + dy * h / 2, z); q.push([P.X, P.Y]); }
      let inside = false; for (let i = 0, j = 3; i < 4; j = i++) { const [xi, yi] = q[i], [xj, yj] = q[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside; }
      if (inside) return { gx: r.gx, gy: r.gy };
    }
    return null;
  }

  const T = themed;
  G.ui = { hudBottom: HUD_BOTTOM, hud, banner, title: T(title), map: T(mapScreen), mapPick, mapAt, titleCtl: { replay() { TS.t0 = TS.pic = null; }, set still(v) { TS.still = v; }, get still() { return stillNow(); } }, terminal: T(terminal), locker: T(locker), couch: T(couch), pause: T(pause), saves: T(saves), options: T(options), death: T(death), win: T(win), cursor,
    promptCard: (ctx, pr, t, cx, bottom) => { ctx.save(); drawPrompt(ctx, pr, num(t), cx, bottom); ctx.restore(); },
    backdrop: T((ctx, t, o) => backdrop(ctx, num(t), o || {})), overlay: T((ctx, a) => overlay(ctx, a == null ? 0.92 : a)),
    plate: T((ctx, x, y, w, h, acc, o) => plate(ctx, x, y, w, h, acc || SHOP.p1, o || {})),
    button: T((ctx, it, x, y, w, h, sel, t, acc) => menuRow(ctx, it, x, y, w, h, !!sel, num(t), acc || SHOP.p1)),
    bigButton: T((ctx, it, x, y, w, h, sel, t, acc, sub, primary) => bigButton(ctx, it, x, y, w, h, !!sel, num(t), acc || SHOP.p1, sub, primary)),
    smallButton: T((ctx, it, x, y, w, h, sel, t, def) => smallButton(ctx, it, x, y, w, h, !!sel, num(t), def || '')),
    text: T((ctx, s, x, y, size, col, align, weight, ls) => txt(ctx, s, x, y, size, col || SHOP.white, align || 'left', weight || 600, ls || 0)),
    bolt: T((ctx, x, y, r, rot) => bolt(ctx, x, y, r || 8, rot || 0)), rivet: (ctx, x, y, r) => rivet(ctx, x, y, r || 3),
    hazard: (ctx, x, y, w, h, a) => hazard(ctx, x, y, w, h, a == null ? 1 : a), logo: T((ctx, x, y, t, cap) => logo(ctx, x, y, num(t), cap || 84)),
    palette: Object.assign({}, SHOP, STEEL), font: FONT };
})();
