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

  // ---------------------------------------------------------------- HUD: player panel
  const PW = 230, PH = 105, PH0 = 86; // PH0: height when no mods are owned yet
  const panelH = (p) => (p && p.mods && p.mods.length ? PH : PH0);
  function modsRow(ctx, mods, x, y, w, t, col) {
    const s = 13, gap = 2.5, max = 10;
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
  function playerPanel(ctx, p, x, y, t, idx) {
    const col = p.color || (idx ? C.p2 : C.p1);
    const mods = Array.isArray(p.mods) ? p.mods : [];
    const w = PW, h = panelH(p), L = x + 10, R = x + w - 10;
    const hp = Math.max(0, num(p.hp)), maxHp = Math.max(1, num(p.maxHp, 100));
    const hf = hp / maxHp;
    ctx.save();
    panel(ctx, x, y, w, h, col, { c: 9 });

    // header: chip, integrity numbers, flow chevrons on the right
    chamfer(ctx, L, y + 7, 24, 14, 4);
    ctx.fillStyle = col;
    ctx.fill();
    txt(ctx, p.label || 'P' + (idx + 1), L + 12, y + 14.5, 11, C.ink, 'center', 700, 1, 'middle');
    const low = hf < 0.3;
    const hpCol = low ? C.danger : col;
    const hs = String(Math.ceil(hp));
    txt(ctx, hs, L + 30, y + 20, 16, low ? C.danger : C.white, 'left', 700);
    txt(ctx, '/ ' + Math.round(maxHp), L + 33 + tw(ctx, hs, 16, 700), y + 19.5, 11, C.dim, 'left', 600);
    const flow = clamp(Math.floor(num(p.flow)), 0, 5);
    const fx0 = R - 5 * 11 + 1, fy = y + 8;
    for (let i = 0; i < 5; i++) {
      const cx = fx0 + i * 11;
      if (i < flow) {
        if (flow === 5) glowAt(ctx, col, cx + 5, fy + 5, 5, 0.35 + 0.15 * Math.sin(t * 6 + i));
        chevron(ctx, cx, fy, 10, 10, true, col);
      } else chevron(ctx, cx, fy, 10, 10, false, col);
    }
    if (flow < 5) {
      const px = fx0 + flow * 11;
      ctx.fillStyle = 'rgba(255,255,255,0.1)';
      ctx.fillRect(px, fy + 12, 9, 2);
      ctx.fillStyle = col;
      ctx.fillRect(px, fy + 12, 9 * clamp(num(p.flowProg)), 2);
    }
    txt(ctx, flow ? 'FLOW ' + ROM[flow] : 'FLOW', fx0 - 6, y + 18, 11, flow ? col : C.faint, 'right', 700, 1.5);

    // integrity bar
    let bx = L, bw = w - 20;
    const by = y + 26, bh = 9;
    if (p.shield) {
      const sx = L + 6, sy = by + 4.5;
      glowAt(ctx, '#bff9ff', sx, sy, 6, 0.6 + 0.2 * Math.sin(t * 5));
      hexPath(ctx, sx, sy, 6.5);
      ctx.fillStyle = 'rgba(200,250,255,0.25)';
      ctx.fill();
      ctx.strokeStyle = '#d8fdff';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      bx += 17; bw -= 17;
    }
    if (low) {
      const pulse = 0.5 + 0.5 * Math.sin(t * 8);
      ctx.save();
      ctx.shadowColor = C.danger; ctx.shadowBlur = 6 + 8 * pulse;
      ctx.strokeStyle = A(C.danger, 0.45 + 0.4 * pulse);
      ctx.lineWidth = 1;
      ctx.strokeRect(bx - 2.5, by - 2.5, bw + 5, bh + 5);
      ctx.restore();
    }
    meter(ctx, bx, by, bw, bh, hf, hpCol, { glow: true, edge: p.shield ? 'rgba(216,253,255,0.9)' : A(hpCol, 0.4) });
    ctx.fillStyle = 'rgba(3,6,11,0.55)';
    const ticks = Math.floor(maxHp / 10);
    if (ticks < 40) for (let i = 1; i <= ticks; i++) {
      const tx = bx + (bw * (i * 10)) / maxHp;
      if (tx < bx + bw - 1) ctx.fillRect(Math.round(tx), by + (i % 5 ? 5 : 0), 1, i % 5 ? bh - 5 : bh);
    }
    const gf = clamp(num(p.growth));
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.fillRect(bx, by + bh + 2, bw, 2);
    if (gf > 0) {
      ctx.fillStyle = A(mix(col, '#ffffff', 0.6), 0.9);
      ctx.fillRect(bx, by + bh + 2, bw * gf, 2);
    }

    // weapon: name, Mk badge, one pip per trait, heat readout
    const wp = p.weapon || {};
    const wy = y + 52;
    const grade = clamp(Math.round(num(wp.grade, 1)), 1, 4);
    const gs = 'Mk ' + ROM[grade];
    const gw = tw(ctx, gs, 11, 700);
    const nm = fit(ctx, wp.name || 'Unarmed', 104, 14, 700);
    txt(ctx, nm, L, wy, 14, wp.color ? mix(wp.color, '#ffffff', 0.35) : C.white, 'left', 700);
    const nmW = tw(ctx, nm, 14, 700);
    chamfer(ctx, L + nmW + 5, wy - 10, gw + 7, 13, 3);
    ctx.fillStyle = A(C.gold, 0.16);
    ctx.fill();
    ctx.strokeStyle = A(C.gold, 0.6);
    ctx.lineWidth = 1;
    ctx.stroke();
    txt(ctx, gs, L + nmW + 8.5, wy, 11, C.gold, 'left', 700);
    const nTraits = (wp.traits || []).filter(Boolean).length;
    for (let i = 0; i < Math.min(4, nTraits); i++) {
      const dx = L + nmW + gw + 18 + i * 7, dy = wy - 4;
      ctx.beginPath(); ctx.moveTo(dx, dy - 3); ctx.lineTo(dx + 3, dy); ctx.lineTo(dx, dy + 3); ctx.lineTo(dx - 3, dy); ctx.closePath();
      ctx.fillStyle = A(col, 0.85); ctx.fill();
    }
    const heat = clamp(num(p.heat));
    const oc = num(p.overclockT);
    const oh = p.overheat;
    if (oh) {
      const blink = Math.sin(t * 14) > -0.2;
      txt(ctx, 'OVERHEAT', R, wy, 11, blink ? C.danger : A(C.danger, 0.5), 'right', 700, 1.5);
    } else if (oc > 0) {
      txt(ctx, 'OC ' + oc.toFixed(1) + 's', R, wy, 11, C.gold, 'right', 700, 1.5);
    } else {
      txt(ctx, 'HEAT ' + Math.round(heat * 100) + '%', R, wy, 11, heat > 0.75 ? C.heat : C.dim, 'right', 600, 1);
    }
    const hy = wy + 4;
    if (oh) {
      const hw = w - 20, hh = 5;
      ctx.fillStyle = A(C.danger, 0.22);
      ctx.fillRect(L, hy, hw, hh);
      ctx.save();
      ctx.beginPath(); ctx.rect(L, hy, hw, hh); ctx.clip();
      ctx.strokeStyle = A(C.danger, 0.35);
      ctx.lineWidth = 2;
      for (let sx = -10 + ((t * 30) % 8); sx < hw + 10; sx += 8) { ctx.beginPath(); ctx.moveTo(L + sx, hy + hh); ctx.lineTo(L + sx + 6, hy); ctx.stroke(); }
      ctx.restore();
      const a = clamp(num(oh.winA)), b = clamp(num(oh.winB, a));
      ctx.save();
      ctx.shadowColor = C.gold; ctx.shadowBlur = 10;
      ctx.fillStyle = '#fff2c4';
      ctx.fillRect(L + hw * a, hy - 1, Math.max(2, hw * (b - a)), hh + 2);
      ctx.restore();
      const mp = L + hw * clamp(num(oh.prog));
      const inWin = num(oh.prog) >= a && num(oh.prog) <= b;
      ctx.fillStyle = inWin ? C.gold : '#ffffff';
      ctx.fillRect(mp - 1, hy - 3, 2, hh + 6);
      ctx.strokeStyle = A(C.danger, 0.7); ctx.lineWidth = 1;
      ctx.strokeRect(L - 0.5, hy - 0.5, hw + 1, hh + 1);
    } else {
      const hc = oc > 0 ? C.gold : heat < 0.5 ? mix(col, C.heat, heat * 2) : mix(C.heat, C.danger, (heat - 0.5) * 2);
      meter(ctx, L, hy, w - 20, 3, oc > 0 ? 1 : heat, hc, { seg: 10, edge: 'rgba(255,255,255,0.12)' });
    }

    // abilities: alt radial + name, dash, melee, consumable
    const ay = y + 73;
    const altF = clamp(num(p.altFrac, 1));
    const ax = L + 8;
    ctx.beginPath(); ctx.arc(ax, ay, 8, 0, Math.PI * 2);
    ctx.fillStyle = altF >= 1 ? A(col, 0.25) : 'rgba(255,255,255,0.05)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.14)'; ctx.lineWidth = 2.2; ctx.stroke();
    ctx.beginPath(); ctx.arc(ax, ay, 8, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * altF);
    ctx.strokeStyle = altF >= 1 ? col : A(col, 0.75); ctx.stroke();
    if (altF >= 1) glowAt(ctx, col, ax, ay, 4, 0.4 + 0.2 * Math.sin(t * 4));
    ctx.fillStyle = altF >= 1 ? C.white : C.dim;
    ctx.beginPath(); ctx.moveTo(ax - 2.5, ay - 3.5); ctx.lineTo(ax + 3.5, ay); ctx.lineTo(ax - 2.5, ay + 3.5); ctx.closePath(); ctx.fill();
    txt(ctx, fit(ctx, p.altName || '—', 76, 12, 700), L + 21, ay + 4, 12, altF >= 1 ? C.text : C.dim, 'left', 700);

    abilityChip(ctx, L + 101, ay - 10, 20, clamp(num(p.dashFrac, 1)), col, 'dash');
    abilityChip(ctx, L + 124, ay - 10, 20, clamp(num(p.meleeFrac, 1)), col, 'melee');

    const cx = L + 148, cw = R - cx, cy = ay - 10;
    chamfer(ctx, cx, cy, cw, 20, 5);
    ctx.fillStyle = 'rgba(255,255,255,0.04)';
    ctx.fill();
    const have = (p.gadgets || []).filter((g) => g && g.id), full = have.length === 4;
    ctx.strokeStyle = have.length ? A(full ? C.gold : col, 0.6) : 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 1;
    ctx.stroke();
    if (have.length) txt(ctx, 'GADGETS ' + have.length + '/4', cx + cw / 2, cy + 13.5, 10, full ? C.gold : C.text, 'center', 700, 0.3);
    else txt(ctx, 'NO GADGET', cx + cw / 2, cy + 14, 9, C.faint, 'center', 700, 0.3);

    // owned mods (clean, then glitched), max 10 then +N
    if (mods.length) {
      ctx.fillStyle = A(col, 0.12);
      ctx.fillRect(L, y + 86, w - 20, 1);
      modsRow(ctx, mods, L, y + 89, w - 20, t, col);
    }

    // downed overlay
    if (p.downed) {
      ctx.save();
      chamfer(ctx, x + 1, y + 24, w - 2, h - 25, 8);
      ctx.fillStyle = 'rgba(14,3,8,0.985)';
      ctx.fill();
      ctx.clip();
      ctx.strokeStyle = A(C.danger, 0.08);
      ctx.lineWidth = 6;
      for (let sx = -40 + ((t * 12) % 16); sx < w + 40; sx += 16) { ctx.beginPath(); ctx.moveTo(x + sx, y + h); ctx.lineTo(x + sx + 40, y + 24); ctx.stroke(); }
      ctx.restore();
      const pulse = 0.65 + 0.35 * Math.sin(t * 6);
      const my = y + 24 + (h - 24) / 2;
      ctx.save();
      ctx.shadowColor = C.danger; ctx.shadowBlur = 12 * pulse;
      txt(ctx, 'SIGNAL DOWN', x + w / 2, my - 8, 20, A(C.danger, 0.6 + 0.4 * pulse), 'center', 700, 4);
      ctx.restore();
      const rf = clamp(num(p.reviveFrac));
      meter(ctx, x + 24, my + 1, w - 48, 6, rf, C.white, { glow: true, edge: 'rgba(255,255,255,0.3)' });
      txt(ctx, rf > 0 ? 'RECONNECTING  ' + Math.round(rf * 100) + '%' : 'Your partner can hold interact to revive you', x + w / 2, my + 22, 11, C.text, 'center', 600, 1);
    }
    ctx.restore();
  }
  // co-op: what this player alone can spend, and their own rebuilds
  function walletTag(ctx, p, x, y, i) {
    const col = p.color || (i ? C.p2 : C.p1), n = String(Math.floor(num(p.echoes))), rc = Math.floor(num(p.recon));
    const w = 30 + tw(ctx, n, 14, 700) + 4 + tw(ctx, TERM('money', 'echoes').toUpperCase(), 11, 700, 0.5) + (rc ? 40 : 0), x0 = i ? x + PW - w : x;
    ctx.save();
    chamfer(ctx, x0, y, w, 20, 5); ctx.fillStyle = C.glass; ctx.fill(); ctx.strokeStyle = A(col, 0.45); ctx.lineWidth = 1; ctx.stroke();
    echoGlyph(ctx, x0 + 12, y + 10, 5);
    txt(ctx, n, x0 + 21, y + 15, 14, C.gold, 'left', 700);
    txt(ctx, TERM('money', 'echoes').toUpperCase(), x0 + 25 + tw(ctx, n, 14, 700), y + 14.5, 11, C.dim, 'left', 700, 0.5);
    if (rc) { reconGlyph(ctx, x0 + w - 28, y + 10, 5, '#ff9fd8'); txt(ctx, '×' + rc, x0 + w - 7, y + 14.5, 12, '#ffc6e8', 'right', 700); }
    ctx.restore(); return w;
  }
  // The four gadget slots, laid out like the D-pad that uses them: up, right, down, left
  function gadgetPad(ctx, p, x, y, i, t) {
    const g = p.gadgets || []; if (!g.some((q) => q && q.id) || p.downed) return;
    const s = 26, st = 25, x0 = i ? x + PW - s - st * 2 : x, at = [[st, 0], [st * 2, st], [st, st * 2], [0, st]];
    ctx.save();
    ctx.fillStyle = C.glass; ctx.fillRect(x0 + st, y + st, s, s);
    at.forEach(([dx, dy], k) => {
      const q = g[k] || {}, gx = x0 + dx, gy = y + dy, cc = q.color || C.gold;
      rrect(ctx, gx, gy, s, s, 5); ctx.fillStyle = C.glass; ctx.fill();
      if (q.id) { ctx.fillStyle = A(cc, 0.16); ctx.fill(); }
      ctx.strokeStyle = q.id ? A(cc, 0.85) : 'rgba(255,255,255,0.16)'; ctx.lineWidth = q.id ? 1.4 : 1; ctx.stroke();
      if (q.id) { if (!icon(ctx, gx + s / 2, gy + s / 2, 22, { kind: 'consumable', id: q.id }, t)) glowAt(ctx, cc, gx + s / 2, gy + s / 2, 5, 0.8); }
      else {                                                                  // an empty slot shows which way it is
        ctx.save(); ctx.translate(gx + s / 2, gy + s / 2); ctx.rotate(k * Math.PI / 2); ctx.fillStyle = 'rgba(255,255,255,0.2)';
        ctx.beginPath(); ctx.moveTo(0, -4); ctx.lineTo(4, 3); ctx.lineTo(-4, 3); ctx.closePath(); ctx.fill(); ctx.restore();
      }
      if (q.key) { ctx.fillStyle = 'rgba(4,8,14,0.9)'; ctx.fillRect(gx + s - 9, gy + s - 11, 9, 11); txt(ctx, q.key, gx + s - 4.5, gy + s - 1.5, 11, q.id ? C.white : C.dim, 'center', 700); }
    });
    ctx.restore();
  }
  function abilityChip(ctx, x, y, s, f, col, kind) {
    const ready = f >= 1;
    ctx.save();
    chamfer(ctx, x, y, s, s, 4);
    ctx.fillStyle = 'rgba(255,255,255,0.05)';
    ctx.fill();
    if (!ready && f > 0) {
      ctx.save(); ctx.clip();
      ctx.fillStyle = A(col, 0.28);
      ctx.fillRect(x, y + s * (1 - f), s, s * f);
      ctx.restore();
    } else if (ready) { ctx.fillStyle = A(col, 0.22); ctx.fill(); }
    ctx.strokeStyle = ready ? col : 'rgba(255,255,255,0.18)';
    ctx.lineWidth = 1;
    ctx.stroke();
    const ic = ready ? C.white : C.dim;
    ctx.strokeStyle = ic; ctx.fillStyle = ic; ctx.lineWidth = 1.6;
    const cx = x + s / 2, cy = y + s / 2;
    if (kind === 'dash') {
      for (let k = 0; k < 2; k++) {
        const ox = cx - 5 + k * 5;
        ctx.beginPath(); ctx.moveTo(ox, cy - 4.5); ctx.lineTo(ox + 4, cy); ctx.lineTo(ox, cy + 4.5); ctx.stroke();
      }
    } else {
      ctx.beginPath(); ctx.moveTo(cx - 5, cy + 5); ctx.lineTo(cx + 5, cy - 5); ctx.stroke();
      ctx.beginPath(); ctx.arc(cx - 1, cy + 1, 7, -2.6, -0.4); ctx.globalAlpha = 0.6; ctx.stroke();
    }
    ctx.restore();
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
    const pad = 8, head = 16;
    const w = Math.max(84, cols * px + pad * 2), h = head + pad - 2 + (rows - 1) * py + ch + pad;
    const x = VW() - 12 - w;
    const y = coop ? VH() - 12 - h : 12;
    panel(ctx, x, y, w, h, C.p1, { c: 8, tick: 0.6 });
    txt(ctx, 'SECTOR MAP', x + 8, y + 13, 11, C.dim, 'left', 700, 2);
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
          ctx.strokeStyle = both ? rgbaC(0.55) : rgbaC(0.22);
          ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x0 + dx * (px - cw), y0 + dy * (py - ch)); ctx.stroke();
        } else {
          ctx.strokeStyle = rgbaC(0.22);
          ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x0 + dx * (px - cw) * 0.45, y0 + dy * (py - ch) * 0.45); ctx.stroke();
        }
      }
    }
    // rooms
    for (const r of vis) {
      const rx = ox + (r.gx - gx0) * px, ry = oy + (r.gy - gy0) * py;
      const tc = ROOMCOL[r.type] || C.dim;
      chamfer(ctx, rx, ry, cw, ch, 3);
      if (r.current) {
        const pulse = 0.5 + 0.5 * Math.sin(t * 4);
        ctx.fillStyle = A(C.p1, 0.3 + 0.12 * pulse);
        ctx.fill();
        ctx.strokeStyle = C.p1; ctx.lineWidth = 1.5; ctx.stroke();
        ctx.strokeStyle = A(C.p1, 0.35 * pulse); ctx.lineWidth = 1;
        ctx.strokeRect(rx - 3, ry - 3, cw + 6, ch + 6);
      } else if (r.visited) {
        ctx.fillStyle = rgbaC(0.13);
        ctx.fill();
        ctx.strokeStyle = rgbaC(0.45); ctx.lineWidth = 1; ctx.stroke();
      } else {
        ctx.fillStyle = 'rgba(255,255,255,0.03)';
        ctx.fill();
        ctx.setLineDash([2, 2]);
        ctx.strokeStyle = 'rgba(160,190,210,0.4)'; ctx.lineWidth = 1; ctx.stroke();
        ctx.setLineDash([]);
      }
      if (r.type && r.type !== 'combat') roomIcon(ctx, r.type, rx + cw / 2, ry + ch / 2, Math.min(cw, ch) * 0.3, r.visited || r.current ? tc : A(tc, 0.75));
      else if ((r.visited || r.current) && !r.cleared) { ctx.fillStyle = C.danger; ctx.fillRect(rx + cw / 2 - 1.5, ry + ch / 2 - 1.5, 3, 3); }
    }
    ctx.restore();
  }

  // ---------------------------------------------------------------- HUD main
  function hud(ctx, v, t) {
    if (!v) return;
    t = num(t);
    ctx.save();
    const players = v.players || [];
    const coop = !!v.coop || players.length > 1;
    if (players[0]) playerPanel(ctx, players[0], 12, 12, t, 0);
    if (players[1]) playerPanel(ctx, players[1], VW() - 12 - PW, 12, t, 1);
    players.slice(0, 2).forEach((p, i) => { const x = i ? VW() - 12 - PW : 12, y = 12 + panelH(p) + 3; if (coop) walletTag(ctx, p, x, y, i); gadgetPad(ctx, p, x, y + (coop ? 24 : 2), i, t); });

    // status strip (top centre)
    const sw = 255, sx = (VW() - sw) / 2, sy = 12;
    panel(ctx, sx, sy, sw, 43, C.p1, { c: 7, tick: 0.55 });
    const fn = 'F' + (num(v.floorIdx) + 1) + '  ' + (v.floorName || '').toUpperCase();
    txt(ctx, fit(ctx, fn, sw - 84, 12, 700, 1.2), sx + 10, sy + 17, 12, C.white, 'left', 700, 1.2);
    txt(ctx, 'LOOP', sx + sw - 34, sy + 16.5, 11, C.dim, 'right', 700, 1.5);
    txt(ctx, String(num(v.loop)).padStart(2, '0'), sx + sw - 10, sy + 17.5, 14, C.p1, 'right', 700);
    ctx.fillStyle = rgbaC(0.12);
    ctx.fillRect(sx + 8, sy + 23, sw - 16, 1);
    const ry = sy + 36;
    const es = String(Math.floor(num(v.echoes))), vs = String(Math.floor(num(v.vestige)));
    if (!coop) {
      echoGlyph(ctx, sx + 16, ry - 4, 5);
      txt(ctx, es, sx + 25, ry + 0.5, 13, C.gold, 'left', 700);
      txt(ctx, TERM('money', 'echoes').toUpperCase(), sx + 28 + tw(ctx, es, 13, 700), ry, 11, C.faint, 'left', 700, 0.5);
    }
    const vx = coop ? sx + 16 : sx + 118;
    vestGlyph(ctx, vx, ry - 4, 5);
    txt(ctx, vs, vx + 9, ry + 0.5, 13, C.vest, 'left', 700);
    txt(ctx, TERM('meta', 'vestige').toUpperCase() + (coop ? ' EACH' : ''), vx + 12 + tw(ctx, vs, 13, 700), ry, 11, C.faint, 'left', 700, 0.5);
    const rc = Math.floor(num(v.recon));
    if (!coop) {
      reconGlyph(ctx, sx + sw - 32, ry - 4, 5, rc ? '#ff9fd8' : '#6b5a66');
      txt(ctx, '×' + rc, sx + sw - 10, ry + 0.5, 13, rc ? '#ffc6e8' : C.faint, 'right', 700);
    }

    // toast
    if (v.toast && v.toast.text && num(v.toast.a, 1) > 0) {
      ctx.save();
      ctx.globalAlpha = clamp(num(v.toast.a, 1));
      const tt = String(v.toast.text);
      const w2 = Math.min(520, tw(ctx, tt, 15, 700, 1) + 44);
      panel(ctx, (VW() - w2) / 2, 64, w2, 30, C.gold, { c: 7, tick: 0.7, edge: 0.4 });
      txt(ctx, fit(ctx, tt, w2 - 30, 15, 700, 1), VW() / 2, 84, 15, '#fff3d0', 'center', 700, 1);
      ctx.restore();
    }

    // faults (left, under P1)
    const faults = v.faults || [];
    if (faults.length) {
      let fy = 12 + panelH(players[0]) + 10 + (coop ? 22 : 0) + (players[0] && (players[0].gadgets || []).some((g) => g && g.id) ? 80 : 0);
      const fw = 214;
      txt(ctx, 'ACTIVE FAULTS', 14, fy + 10, 11, C.danger, 'left', 700, 2);
      fy += 16;
      for (const f of faults.slice(0, 4)) {
        panel(ctx, 12, fy, fw, 42, C.danger, { c: 6, tick: 0.8, edge: 0.35 });
        txt(ctx, fit(ctx, f.name, fw - 80, 13, 700), 22, fy + 16, 13, '#ffd0dc', 'left', 700);
        const n = Math.max(1, num(f.n, 1));
        const pr = num(f.prog);
        const isFrac = pr > 0 && pr < 1 && !Number.isInteger(pr);
        const done = isFrac ? pr * n : pr;
        const fr = clamp(isFrac ? pr : pr / n);
        const unit = f.type === 'echoes' ? 'ECHOES' : f.type === 'rooms' ? 'ROOMS' : 'KILLS';
        txt(ctx, Math.floor(done) + '/' + n + ' ' + unit, 12 + fw - 10, fy + 16, 11, C.dim, 'right', 700, 0.5);
        txt(ctx, fit(ctx, f.desc, fw - 20, 11, 500), 22, fy + 29, 11, C.dim, 'left', 500);
        meter(ctx, 22, fy + 34, fw - 20, 3, fr, C.danger, { edge: 'rgba(0,0,0,0)' });
        fy += 46;
      }
      if (faults.length > 4) txt(ctx, '+' + (faults.length - 4) + ' more', 22, fy + 10, 11, C.dim, 'left', 600);
    }

    minimap(ctx, v.minimap, coop, t);

    // boss bar
    const b = v.boss;
    const bw = 560, bx = (VW() - bw) / 2, byB = VH() - 34;
    if (b) {
      const f = clamp(num(b.frac));
      txt(ctx, (b.name || '').toUpperCase(), bx, byB - 8, 18, C.white, 'left', 700, 3);
      txt(ctx, fit(ctx, b.title || '', 220, 12, 600, 1), bx + bw, byB - 8, 12, C.dim, 'right', 600, 1);
      ctx.save();
      chamfer(ctx, bx - 4, byB - 3, bw + 8, 16, 5);
      ctx.fillStyle = rgbaD(0.8);
      ctx.fill();
      ctx.strokeStyle = A(C.danger, 0.45);
      ctx.stroke();
      ctx.restore();
      meter(ctx, bx, byB, bw, 10, f, C.danger, { glow: true, edge: 'rgba(0,0,0,0)' });
      // phase notches at 2/3 and 1/3
      const ph = Math.max(0, Math.round(num(b.phase, 0))) + 1; // b.phase is 0-based
      for (const q of [2 / 3, 1 / 3]) {
        const nx = bx + bw * q;
        ctx.fillStyle = 'rgba(3,6,11,0.9)';
        ctx.fillRect(nx - 1, byB - 2, 2, 14);
        ctx.fillStyle = f < q ? A(C.danger, 0.5) : C.white;
        ctx.beginPath(); ctx.moveTo(nx - 4, byB + 16); ctx.lineTo(nx + 4, byB + 16); ctx.lineTo(nx, byB + 11); ctx.fill();
      }
      txt(ctx, 'PHASE ' + (ROM[ph] || ph), bx, byB + 23, 11, C.danger, 'left', 700, 2);
      txt(ctx, Math.ceil(f * 100) + '%', bx + bw, byB + 23, 11, C.dim, 'right', 700, 1);
    }

    // interaction prompt
    const prs = Array.isArray(v.prompts) ? v.prompts : v.prompt ? [v.prompt] : [];
    const talk = !!(G.story && G.story._data && G.story._data.radio && G.story._data.radio.cur);      // someone is speaking, bottom left: keep clear
    if (prs.length > 1) prs.slice(0, 2).forEach((pr, i) => drawPrompt(ctx, pr, t, VW() / 2 + (i ? 225 : -225), talk ? VH() - 180 : undefined));   // both players are shopping
    else if (prs[0]) drawPrompt(ctx, prs[0], t, talk ? 570 : undefined);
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
    const m = /^\s*([+\-−])\s*(.*)$/.exec(l);
    if (m && glitched) return m[1] === '+' ? ['▲ ' + m[2], UP_C] : ['▼ ' + m[2], C.danger];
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
    const x = cxp - w / 2, y = (bottomOpt != null ? bottomOpt : VH() - 76) - h;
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
    txt(ctx, price > 0 ? 'PURCHASE' : mal || glitched ? 'INSTALL' : gun ? 'SWAP' : ref && ref.kind === 'consumable' ? 'TAKE' : ref ? 'INSTALL' : 'TAKE', kx, fy + 15, 12, C.text, 'left', 700, 2);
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
  function banner(ctx, title, sub, a) {
    a = clamp(num(a, 1));
    if (a <= 0 || !title) return;
    const W = VW(), y = VH() * 0.34;
    ctx.save();
    ctx.globalAlpha = a;
    const g = ctx.createLinearGradient(0, 0, W, 0);
    g.addColorStop(0, 'rgba(3,6,11,0)');
    g.addColorStop(0.25, 'rgba(3,6,11,0.62)');
    g.addColorStop(0.75, 'rgba(3,6,11,0.62)');
    g.addColorStop(1, 'rgba(3,6,11,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, y - 52, W, sub ? 96 : 80);
    const lg = ctx.createLinearGradient(0, 0, W, 0);
    lg.addColorStop(0, rgbaC(0));
    lg.addColorStop(0.5, rgbaC(0.8));
    lg.addColorStop(1, rgbaC(0));
    ctx.fillStyle = lg;
    const spread = 0.4 + 0.6 * ease(a);
    ctx.fillRect(W / 2 - (W / 2) * spread, y - 52, W * spread, 1);
    ctx.fillRect(W / 2 - (W / 2) * spread, y + (sub ? 43 : 27), W * spread, 1);
    const ls = 8 + (1 - a) * 10;
    const size = String(title).length > 22 ? 36 : 46;
    ctx.save();
    ctx.shadowColor = C.p1;
    ctx.shadowBlur = 22;
    txt(ctx, String(title).toUpperCase(), W / 2, y + 8, size, C.white, 'center', 700, ls);
    ctx.restore();
    if (sub) txt(ctx, String(sub).toUpperCase(), W / 2, y + 32, 15, C.p1, 'center', 600, 4);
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
    for (let y = 0; y < VH(); y += 3) ctx.fillRect(0, y, VW(), 1);
  }
  function vignette(ctx, a = 0.65) {
    if (MENU) return;
    const g = ctx.createRadialGradient(VW() / 2, VH() / 2, VH() * 0.3, VW() / 2, VH() / 2, VH() * 0.95);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, `rgba(0,0,0,${a})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, VW(), VH());
  }
  function skyBase(ctx, top = '#02040a', bot = '#0a1a2a') {
    if (MENU) { backdrop(ctx, curT); return; }
    const g = ctx.createLinearGradient(0, 0, 0, VH());
    g.addColorStop(0, top);
    g.addColorStop(1, bot);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, VW(), VH());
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
    const age = Math.max(0, t - screw.t0), p = clamp(age / 0.45), e = ease(p);
    const rot = (1 - e) * TAU * 1.5, sc = 1 + (1 - e) * 0.4;
    ctx.save();
    if (sc > 1.01) { ctx.translate(x, y); ctx.scale(sc, sc); ctx.translate(-x, -y); }
    bolt(ctx, x, y, r, rot);
    ctx.restore();
    if (age > 0.4 && age < 0.62) {
      const f = 1 - (age - 0.4) / 0.22;
      ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.strokeStyle = `rgba(255,214,140,${f})`; ctx.lineWidth = 1.4;
      for (let i = 0; i < 5; i++) {
        const a = -2.6 + i * 0.55, d0 = r * 1.5, d1 = r * (1.6 + (1 - f) * 1.4);
        ctx.beginPath(); ctx.moveTo(x + Math.cos(a) * d0, y + Math.sin(a) * d0); ctx.lineTo(x + Math.cos(a) * d1, y + Math.sin(a) * d1); ctx.stroke();
      }
      ctx.restore();
    }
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
  function wallArt() {
    if (WALL) return WALL;
    const W = 960, H = 640, K2 = 2;
    const c = mkCanvas(W * K2, H * K2), g = c.getContext('2d');
    g.scale(K2, K2);
    const r = rng(77);
    const bg = g.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#4b443e'); bg.addColorStop(1, '#2f2a26');
    g.fillStyle = bg; g.fillRect(0, 0, W, H);
    // riveted wall plates
    const pw = 192, ph = 128;
    for (let yy = 0; yy < H; yy += ph) {
      for (let xx = (yy / ph) % 2 ? -pw / 2 : 0; xx < W; xx += pw) {
        const tn = r();
        g.fillStyle = tn < 0.5 ? `rgba(0,0,0,${0.04 + tn * 0.12})` : `rgba(255,240,220,${(tn - 0.5) * 0.08})`;
        g.fillRect(xx, yy, pw, ph);
        g.fillStyle = 'rgba(18,12,8,0.6)'; g.fillRect(xx, yy, pw, 2); g.fillRect(xx, yy, 2, ph);
        g.fillStyle = 'rgba(255,240,220,0.07)'; g.fillRect(xx, yy + 2, pw, 1); g.fillRect(xx + 2, yy, 1, ph);
        for (let k = 14; k < pw - 4; k += 30) rivet(g, xx + k, yy + 9, 2);
        for (let k = 38; k < ph - 6; k += 30) rivet(g, xx + 10, yy + k, 2);
        if (r() < 0.55) {
          const sx = xx + r() * pw, sy = yy + r() * ph, sr = 12 + r() * 34;
          const sg = g.createRadialGradient(sx, sy, 0, sx, sy, sr);
          sg.addColorStop(0, 'rgba(110,60,22,0.2)'); sg.addColorStop(1, 'rgba(110,60,22,0)');
          g.fillStyle = sg; g.fillRect(sx - sr, sy - sr, sr * 2, sr * 2);
        }
      }
    }
    g.fillStyle = g.createPattern(steelTex(), 'repeat'); g.fillRect(0, 0, W, H);
    // pegboard
    const py = 226, pbh = 318;
    const pg = g.createLinearGradient(0, py, 0, py + pbh);
    pg.addColorStop(0, '#7d5735'); pg.addColorStop(1, '#5f4027');
    g.fillStyle = pg; g.fillRect(0, py, W, pbh);
    g.fillStyle = '#3a2717';
    for (let yy = py + 12; yy < py + pbh - 6; yy += 18) for (let xx = 10; xx < W; xx += 18) { g.beginPath(); g.arc(xx, yy, 2.1, 0, TAU); g.fill(); }
    g.fillStyle = 'rgba(255,220,180,0.08)';
    for (let yy = py + 12; yy < py + pbh - 6; yy += 18) for (let xx = 10; xx < W; xx += 18) g.fillRect(xx - 1.5, yy + 2, 3, 1);
    for (const [yy, hh] of [[py - 8, 9], [py + pbh - 1, 9]]) {
      const tg = g.createLinearGradient(0, yy, 0, yy + hh);
      tg.addColorStop(0, '#6e6760'); tg.addColorStop(1, '#3a3530');
      g.fillStyle = tg; g.fillRect(0, yy, W, hh);
      g.fillStyle = STEEL.dark; g.fillRect(0, yy + hh - 1, W, 1);
      for (let xx = 20; xx < W; xx += 80) rivet(g, xx, yy + hh / 2, 2);
    }
    // tools hanging on the pegboard
    const kinds = ['wrench', 'hammer', 'driver', 'pliers', 'tape', 'saw', 'driver', 'wrench'];
    let k = 0;
    for (let xx = 30; xx < W - 10; xx += 46 + r() * 30) {
      const kind = kinds[k++ % kinds.length];
      tool(g, kind, xx, py + 24 + r() * 40, 0.95 + r() * 0.25, (r() - 0.5) * 0.12);
      if (r() < 0.45) tool(g, kinds[(k + 3) % kinds.length], xx + 6, py + 160 + r() * 60, 0.9 + r() * 0.2, (r() - 0.5) * 0.14);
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
  function lamp(ctx, x, t, len = 26, pool = 1) {
    const a = Math.sin(t * 0.75) * 0.09;
    const hx = x + Math.sin(a) * len, hy = Math.cos(a) * len;
    if (pool > 0) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const dx = Math.sin(a) * 900;
      const cg = ctx.createLinearGradient(0, hy, 0, hy + 600);
      cg.addColorStop(0, `rgba(255,205,130,${0.13 * pool})`); cg.addColorStop(1, 'rgba(255,170,80,0)');
      ctx.fillStyle = cg;
      ctx.beginPath(); ctx.moveTo(hx - 16, hy + 18); ctx.lineTo(hx + 16, hy + 18); ctx.lineTo(hx + dx + 360, hy + 620); ctx.lineTo(hx + dx - 360, hy + 620); ctx.closePath(); ctx.fill();
      const px = hx + dx * 0.4, pyy = 330;
      const pg = ctx.createRadialGradient(px, pyy, 20, px, pyy, 440);
      pg.addColorStop(0, `rgba(255,190,110,${0.15 * pool})`); pg.addColorStop(1, 'rgba(255,190,110,0)');
      ctx.fillStyle = pg; ctx.fillRect(0, 0, VW(), VH());
      ctx.restore();
    }
    ctx.save();
    ctx.strokeStyle = '#1d1714'; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.moveTo(x, -2); ctx.lineTo(hx, hy); ctx.stroke();
    ctx.translate(hx, hy); ctx.rotate(-a);
    // bulb glow
    const bg = ctx.createRadialGradient(0, 22, 2, 0, 22, 40);
    bg.addColorStop(0, 'rgba(255,240,190,0.9)'); bg.addColorStop(0.3, 'rgba(255,200,120,0.35)'); bg.addColorStop(1, 'rgba(255,180,90,0)');
    ctx.fillStyle = bg; ctx.beginPath(); ctx.arc(0, 22, 40, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.arc(0, 22, 8, 0, Math.PI); ctx.fillStyle = '#fff6d8'; ctx.fill();
    // shade (enamel orange)
    ctx.beginPath(); ctx.moveTo(-7, 0); ctx.lineTo(7, 0); ctx.lineTo(28, 22); ctx.lineTo(-28, 22); ctx.closePath();
    const sg = ctx.createLinearGradient(-28, 0, 28, 0);
    sg.addColorStop(0, '#a24f12'); sg.addColorStop(0.4, '#f7a33a'); sg.addColorStop(1, '#b25a16');
    ctx.fillStyle = sg; ctx.fill();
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
    ctx.drawImage(wallArt(), 0, 0, W, H);
    gear(ctx, W - 26, 40, 74, 16, t * 0.12);
    gear(ctx, W - 132, 104, 42, 10, -t * 0.12 * 1.6 + 0.2);
    gear(ctx, 24, H - 20, 86, 18, -t * 0.08);
    if (o.lamp !== false) lamp(ctx, o.lampX != null ? o.lampX : W * 0.5, t, o.lampLen != null ? o.lampLen : 2, o.pool != null ? o.pool : 0.9);
    const vg = ctx.createRadialGradient(W / 2, H * 0.45, H * 0.3, W / 2, H / 2, H * 0.95);
    vg.addColorStop(0, 'rgba(20,10,4,0)'); vg.addColorStop(1, 'rgba(20,10,4,0.55)');
    ctx.fillStyle = vg; ctx.fillRect(0, 0, W, H);
  }
  // in-run overlay (pause, saves, options over the game)
  function overlay(ctx, a = 0.9) {
    const W = VW(), H = VH();
    ctx.fillStyle = `rgba(30,23,17,${a})`; ctx.fillRect(0, 0, W, H);
    ctx.save(); ctx.globalAlpha = 0.6; ctx.fillStyle = steelPattern(ctx); ctx.fillRect(0, 0, W, H); ctx.restore();
  }
  // workbench (title): wood top, steel front with a thin hazard trim, a vise and some loose hardware
  let BENCH = null;
  function benchArt() {
    if (BENCH) return BENCH;
    const W = 960, top = 566, K2 = 2, H = 640 - top + 10;
    const c = mkCanvas(W * K2, H * K2), g = c.getContext('2d');
    g.scale(K2, K2); g.translate(0, -top + 10);
    const wg = g.createLinearGradient(0, top - 8, 0, top + 12);
    wg.addColorStop(0, '#b67a45'); wg.addColorStop(1, '#7a4c27');
    g.fillStyle = wg; g.fillRect(0, top - 8, W, 20);
    const r = rng(5);
    g.strokeStyle = 'rgba(60,30,10,0.35)'; g.lineWidth = 1;
    for (let i = 0; i < 26; i++) { const y = top - 6 + r() * 16, x = r() * W; g.beginPath(); g.moveTo(x, y); g.bezierCurveTo(x + 60, y + 2, x + 120, y - 2, x + 200, y + 1); g.stroke(); }
    g.fillStyle = STEEL.dark; g.fillRect(0, top + 12, W, 2);
    const fg = g.createLinearGradient(0, top + 14, 0, 640);
    fg.addColorStop(0, '#4d4741'); fg.addColorStop(1, '#2a2521');
    g.fillStyle = fg; g.fillRect(0, top + 14, W, 640 - top);
    g.fillStyle = g.createPattern(steelTex(), 'repeat'); g.fillRect(0, top + 14, W, 640 - top);
    hazard(g, 0, top + 14, W, 7, 0.9);
    for (let x = 40; x < W; x += 120) rivet(g, x, top + 34, 2.4);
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
  function logoArt(cap) {
    if (LOGO[cap]) return LOGO[cap];
    const L = logoLayout(cap), padX = 26, padY = 34, K2 = 2;
    const W = Math.ceil(L.width + padX * 2 + 20), H = Math.ceil(cap * 1.55 + padY * 2);
    const c = mkCanvas(W * K2, H * K2), g = c.getContext('2d');
    g.scale(K2, K2);
    const oy = padY + cap * 0.18, ox = padX;
    const tilt = (i) => (hash(i * 3.1 + 1) - 0.5) * 0.06;
    const lift = (i) => (hash(i * 5.3 + 2) - 0.5) * cap * 0.05;
    const each = (fn) => L.pieces.forEach((p, i) => { if (p.ch === 'O') return; g.save(); const w = GLYPH_L[p.ch].w * cap; g.translate(ox + p.x + w / 2, oy + cap / 2 + lift(i)); g.rotate(tilt(i)); g.translate(-w / 2, -cap / 2); fn(p, i); g.restore(); });
    // ampersand (behind the letters a little): bent copper pipe
    const ampFont = `italic 700 ${Math.round(L.amp)}px "Times New Roman", "Liberation Serif", Georgia, serif`;
    const ax = ox + L.ampX + L.amp * 0.39, ay = oy + cap * 0.98;
    {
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
      for (const [rx, ry] of GLYPH_L[p.ch].rv) rivet(g, rx * cap, ry * cap, Math.max(2, cap * 0.035));
    });
    const nut = L.pieces.find((p) => p.ch === 'O');
    LOGO[cap] = { c, W, H, nutX: ox + nut.x + NUT_W * cap / 2, nutY: oy + cap / 2, cap, depth };
    return LOGO[cap];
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
  // draws the logo centred at (x, y); size = cap height in px
  function logo(ctx, x, y, t, cap = 84) {
    const art = logoArt(cap);
    const lx = x - art.W / 2, ly = y - art.H / 2;
    ctx.drawImage(art.c, lx, ly, art.W, art.H);
    // the nut snaps round a sixth of a turn every few seconds
    const cyc = t % 4.5, step = Math.floor(t / 4.5);
    const rot = (step + ease(clamp((cyc - 4.0) / 0.4))) * (Math.PI / 3) + Math.PI / 6;
    drawNut(ctx, lx + art.nutX, ly + art.nutY, cap * NUT_W / 2 + 2, rot, art.depth);
    // a glint sweeping across the steel
    const gp = (t * 0.22) % 1.5;
    if (gp < 1) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const gx = lx + gp * art.W;
      const gg = ctx.createLinearGradient(gx - 30, 0, gx + 30, 0);
      gg.addColorStop(0, 'rgba(255,240,210,0)'); gg.addColorStop(0.5, 'rgba(255,240,210,0.16)'); gg.addColorStop(1, 'rgba(255,240,210,0)');
      ctx.fillStyle = gg; ctx.fillRect(gx - 30, ly + 20, 60, art.H - 40);
      ctx.restore();
    }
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
  // the players' saved robots (for the title bench)
  const benchBots = [null, null];
  function savedBot(i, t) {
    const sv = G.save || {}, looks = sv.looks || [];
    const look = looks[i] || {};
    const opts = (G.art && G.art.LOOKS && G.art.LOOKS.color) || [];
    const c = opts[num(look.color, i)] || null;
    const p = benchBots[i] || (benchBots[i] = { x: 0, y: 0, vx: 0, vy: 0, aim: 0, sinceFire: 9, meleeCd: 0, dashT: 0, inv: 0, hurtT: 0, shield: 0, z: 0, landT: 0, downed: false, id: i, r: 10 });
    p.look = Object.assign({}, look); p.color = (c && (c.ui || c.hex)) || (i ? NEON.p2 : NEON.p1);
    p.aim = (i ? Math.PI - 0.5 : 0.5) + Math.sin(t * 0.5 + i * 2) * 0.35;
    return p;
  }

  // ---------------------------------------------------------------- menus (shared)
  function menuRowShop(ctx, it, x, y, w, h, sel, t, acc, defLabel) {
    const en = it.enabled !== false;
    ctx.save();
    if (sel) {
      paintPlate(ctx, x, y, w, h, 8, en ? acc : '#8a8178', true);
      hazard(ctx, x + w - 22, y + 2, 20, h - 4, 0.9);
      ctx.strokeStyle = STEEL.dark; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(x + w - 22, y + 1); ctx.lineTo(x + w - 22, y + h - 1); ctx.stroke();
      screwBolt(ctx, 'row:' + (it.id || it.label) + ':' + Math.round(x) + ':' + Math.round(y), x + 19, y + h / 2, Math.min(8, h * 0.2), t);
    } else {
      slotPlate(ctx, x, y, w, h, 8);
      boltHole(ctx, x + 19, y + h / 2, 4.5);
    }
    const lc = !en ? C.faint : sel ? C.ink : C.text;
    const hasSub = !!it.sub;
    const vw = it.value != null && it.value !== '' ? tw(ctx, String(it.value).toUpperCase(), 15, 700, 1.5) + 14 : 0;
    const lab = fit(ctx, String(it.label || defLabel).toUpperCase(), w - 46 - vw - (sel ? 22 : 0), 20, 700, 2);
    txt(ctx, lab, x + 38, y + (hasSub ? h / 2 - 1 : h / 2 + 7), 20, lc, 'left', 700, 2);
    if (hasSub) txt(ctx, fit(ctx, it.sub, w - 60 - vw, 12, 600), x + 38, y + h / 2 + 14, 12, sel ? 'rgba(28,19,10,0.8)' : en ? C.dim : C.faint, 'left', 600);
    if (vw) txt(ctx, String(it.value).toUpperCase(), x + w - (sel ? 30 : 14), y + h / 2 + 6, 15, sel ? C.ink : en ? acc : C.faint, 'right', 700, 1.5);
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

  // ---------------------------------------------------------------- title
  function wordmark(ctx, x, y, t, size = 96) {
    const word = 'LOOPBORN';
    const ls = size * 0.14;
    ctx.save();
    // glitch slice every few seconds
    const gph = t % 4.3;
    const glitch = gph < 0.18;
    const off = glitch ? (hash(Math.floor(t * 30)) - 0.5) * 14 : 0;
    ctx.globalCompositeOperation = 'lighter';
    txt(ctx, word, x - 2 + off, y, size, 'rgba(255,79,123,0.35)', 'center', 700, ls);
    txt(ctx, word, x + 2 - off, y, size, 'rgba(80,190,255,0.35)', 'center', 700, ls);
    ctx.globalCompositeOperation = 'source-over';
    ctx.shadowColor = C.p1;
    ctx.shadowBlur = 28;
    const g = ctx.createLinearGradient(0, y - size * 0.75, 0, y);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(0.55, '#dffcff');
    g.addColorStop(1, '#6fe9ff');
    txt(ctx, word, x, y, size, g, 'center', 700, ls);
    ctx.shadowBlur = 0;
    if (glitch) {
      const sy = y - size * (0.2 + hash(Math.floor(t * 20)) * 0.5);
      ctx.save();
      ctx.beginPath(); ctx.rect(0, sy, VW(), 6); ctx.clip();
      ctx.fillStyle = 'rgba(2,4,10,0.9)';
      ctx.fillRect(0, sy, VW(), 6);
      txt(ctx, word, x + off * 2, y, size, '#bff8ff', 'center', 700, ls);
      ctx.restore();
    }
    // horizontal scan through the letters
    const sp = (t * 0.35) % 1.6;
    if (sp < 1) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = rgbaC(0.10);
      ctx.fillRect(0, y - size * 0.75 + sp * size * 0.8, VW(), 2);
      ctx.restore();
    }
    ctx.restore();
  }
  function title(ctx, t, menu) {
    t = num(t);
    const W = VW(), H = VH();
    ctx.save();
    backdrop(ctx, t, { lampX: W / 2, lampLen: 16, pool: 1.15 });
    const items = (menu && menu.items) || [];
    // workbench with the players' saved robots
    const B = benchArt();
    ctx.drawImage(B.c, 0, B.top - 10, W, H - B.top + 10);
    const pl = items.find((i) => i.id === 'players');
    const two = pl ? /2/.test(String(pl.label || '')) : !!(G.save && G.save.players > 1);
    const feet = B.top - 3, sc = 3.2, bx = 468;
    if (two) { standFigure(ctx, savedBot(1, t), t, bx + 54, feet, sc * 0.92); standFigure(ctx, savedBot(0, t), t, bx - 50, feet, sc * 0.92); }
    else standFigure(ctx, savedBot(0, t), t, bx, feet, sc);
    sparks(ctx, 562, feet - 2, t, 3.6, -1, 14);
    // logo + tagline tag
    logo(ctx, W / 2, 112, t, 84);
    const tag = 'Some assembly required. Every morning.';
    const tgw = tw(ctx, tag, 17, 600, 1) + 48;
    plate(ctx, (W - tgw) / 2, 186, tgw, 32, null, { r: 6, rivets: false, stripe: false });
    rivet(ctx, (W - tgw) / 2 + 10, 202, 2.4); rivet(ctx, (W + tgw) / 2 - 10, 202, 2.4);
    txt(ctx, tag, W / 2, 208, 17, C.white, 'center', 600, 1);

    // menu
    const mx = 36, my = 236, mw = 316;
    const mh = Math.min(items.some((i) => i.sub) ? 52 : 46, Math.floor(300 / Math.max(1, items.length)) - 8);
    const ph = items.length * (mh + 8) + 50;
    plate(ctx, mx, my, mw, ph, C.p1);
    items.forEach((it, i) => menuRow(ctx, it, mx + 16, my + 18 + i * (mh + 8), mw - 32, mh, menu.sel === i, t));
    txt(ctx, '↑↓ / D-PAD  SELECT    ENTER / CROSS  OK', mx + mw / 2, my + ph - 14, 11, C.dim, 'center', 600, 1);

    controlsCard(ctx, 584, 236, 352, 384);
    txt(ctx, 'LOCAL CO-OP  1–2 PLAYERS  ·  v1.0', W / 2 - 14, H - 10, 11, C.dim, 'center', 600, 1.5);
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
    oy += 4;
    const ocl = wrap(ctx, 'Overheated? Tap fire again inside the bright window to OVERCLOCK.', w - 52, 12, 600);
    const obh = 10 + ocl.length * 15;
    chamfer(ctx, x + 16, oy, w - 32, obh, 5);
    ctx.fillStyle = A(C.gold, 0.12); ctx.fill();
    ctx.strokeStyle = A(C.gold, 0.4); ctx.lineWidth = 1; ctx.stroke();
    ocl.forEach((l, i) => txt(ctx, l, x + 26, oy + 17 + i * 15, 12, '#ffe7ad', 'left', 600));
    oy += obh + 8;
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
    ctx.fillRect(0, sy - 40, W, 40);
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
      it.rect = { x: lx + 184, y: ly + 7, w: 162, h: 25 }; it.tabRects = [];
      for (let k = 0; k < 2; k++) {
        const tx = lx + 184 + k * 83, on = num(info.who) === k, col = cols[k] || C.p1, v = String(Math.floor(num((info.vestiges || [])[k])));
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
      bigButton(ctx, it, ix, oy, iw, hb, sel === i, t, C.p1, cont.length ? 'Start a fresh loop' : '', !cont.length);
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
    const acc = it.kind === 'back' ? C.dim : it.kind === 'codex' || it.kind === 'feats' ? C.gold : it.kind === 'load' ? C.vest : C.p1;
    const en = it.enabled !== false;
    ctx.save();
    if (MENU) {
      if (sel) paintPlate(ctx, x, y, w, h, 7, en ? C.p1 : '#8a8178', true); else plate(ctx, x, y, w, h, null, { r: 7, rivets: false, stripe: false, flat: true });
      ctx.restore();
      ctx.save();
      const ix = x + 14, iy = y + h / 2, ic = sel ? C.ink : en ? acc : C.faint;
      ctx.strokeStyle = ic; ctx.fillStyle = ic; ctx.lineWidth = 1.5;
      if (it.kind === 'locker') { ctx.beginPath(); ctx.arc(ix, iy - 3, 4, 0, Math.PI * 2); ctx.stroke(); ctx.beginPath(); ctx.moveTo(ix - 6, iy + 7); ctx.quadraticCurveTo(ix, iy - 1, ix + 6, iy + 7); ctx.stroke(); }
      else if (it.kind === 'load') { ctx.strokeRect(ix - 6, iy - 6, 12, 12); ctx.fillRect(ix - 3, iy - 6, 6, 4); ctx.fillRect(ix - 4, iy + 1, 8, 1.4); ctx.fillRect(ix - 4, iy + 3.5, 8, 1.4); }
      else if (it.kind === 'feats') { ctx.beginPath(); ctx.moveTo(ix - 5, iy - 6); ctx.lineTo(ix + 5, iy - 6); ctx.lineTo(ix + 4, iy - 1); ctx.quadraticCurveTo(ix, iy + 3, ix - 4, iy - 1); ctx.closePath(); ctx.stroke(); ctx.fillRect(ix - 0.7, iy + 1, 1.4, 4); ctx.fillRect(ix - 4, iy + 5, 8, 1.6); }
      else if (it.kind === 'codex') { ctx.strokeRect(ix - 5, iy - 6, 10, 12); ctx.fillRect(ix - 3, iy - 3, 6, 1.2); ctx.fillRect(ix - 3, iy, 6, 1.2); ctx.fillRect(ix - 3, iy + 3, 4, 1.2); }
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
      if (sel) paintPlate(ctx, x, y, w, h, 10, en ? acc : '#8a8178', true);
      else plate(ctx, x, y, w, h, primary ? acc : null, { r: 10, stripe: !!primary });
      const cy = y + h / 2, r = Math.min(10, h * 0.2);
      if (sel) screwBolt(ctx, 'big:' + (it.id || it.label) + ':' + Math.round(x) + ':' + Math.round(y), x + 28, cy, r, t);
      else bolt(ctx, x + 28, cy, r * 0.9, 0.3, '#a8a095');
      const size = primary ? 22 : 18;
      const lab = fit(ctx, String(it.label || 'BEGIN LOOP').toUpperCase(), w - 70, size, 700, 2.5);
      txt(ctx, lab, x + 52, sub ? cy + 2 : cy + size * 0.35, size, !en ? C.faint : sel ? C.ink : C.white, 'left', 700, 2.5);
      if (sub) txt(ctx, fit(ctx, sub, w - 70, 12, 600), x + 53, cy + 18, 12, sel ? 'rgba(28,19,10,0.8)' : en ? C.dim : C.faint, 'left', 600, 0.5);
      if (sel) hazard(ctx, x + w - 16, y + 3, 13, h - 6, 0.9);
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
  function locker(ctx, t, menu, info) {
    t = num(t);
    info = info || {};
    const W = VW(), H = VH();
    const ed = info.player ? 1 : 0;
    const colors = info.colors || [C.p1, C.p2];
    const looks = info.looks || [];
    const acc = colors[ed] || (ed ? C.p2 : C.p1);
    ctx.save();
    skyBase(ctx, '#02050a', '#06121c');
    hexGrid(ctx, t, 0.03);
    orbs(ctx, t * 0.5, 0.5);
    txt(ctx, 'ROBOT LOCKER', 40, 58, 34, C.white, 'left', 700, 6);
    txt(ctx, 'SWAP PARTS ANY TIME  ·  LOOKS ONLY, NO STAT CHANGES', 42, 80, 12, C.dim, 'left', 600, 2.5);
    txt(ctx, '←→ CHANGE    ↑↓ SELECT', W - 40, 58, 11, C.dim, 'right', 700, 2);

    const items = (menu && menu.items) || [];
    const sel = menu ? menu.sel : -1;
    const isOpt = (it) => it.kind === 'option' || !it.kind;
    const optItems = items.filter(isOpt);
    const nOthers = items.length - optItems.length;
    const lx = 40, ly = 100, lw = 400;
    const stripOf = (it) => (it.key === 'color' || it.swatch) && swatchList(it).length > 1;
    // fit rows into the space left after the next-unlock line and the other buttons
    const bottom = H - 16 - nOthers * 44 - (info.lockedNext ? 40 : 0);
    const nStrip = optItems.filter(stripOf).length, nPlain = optItems.length - nStrip;
    let rh = Math.floor((bottom - ly - 52 - nStrip * 28 - optItems.length * 6) / Math.max(1, optItems.length));
    rh = clamp(rh, 40, 62);
    const lh = 44 + optItems.reduce((a, it) => a + rh + (stripOf(it) ? 28 : 0) + 6, 0) + 4;
    panel(ctx, lx, ly, lw, lh, acc);
    chamfer(ctx, lx + 16, ly + 12, 30, 18, 4);
    ctx.fillStyle = acc; ctx.fill();
    txt(ctx, 'P' + (ed + 1), lx + 31, ly + 26, 13, C.ink, 'center', 700, 1);
    txt(ctx, 'CUSTOMIZE', lx + 56, ly + 26, 12, acc, 'left', 700, 3);
    let oy = ly + 42;
    let ob = ly + lh + 8;
    if (info.lockedNext) {
      const ln = info.lockedNext;
      chamfer(ctx, lx, ob, lw, 32, 7);
      ctx.fillStyle = rgbaD(0.75); ctx.fill();
      ctx.strokeStyle = A(C.gold, 0.3); ctx.lineWidth = 1; ctx.stroke();
      padlock(ctx, lx + 16, ob + 16, 1, C.gold);
      txt(ctx, 'NEXT UNLOCK', lx + 30, ob + 20, 11, C.gold, 'left', 700, 2);
      const nx = lx + 30 + tw(ctx, 'NEXT UNLOCK', 11, 700, 2) + 10;
      const nm = String(ln.name || '');
      txt(ctx, fit(ctx, nm, 120, 13, 700), nx, ob + 20.5, 13, C.white, 'left', 700);
      const hx = nx + tw(ctx, fit(ctx, nm, 120, 13, 700), 13, 700) + 8;
      if (ln.hint) txt(ctx, fit(ctx, '— ' + ln.hint, lx + lw - 12 - hx, 11, 500), hx, ob + 20, 11, C.dim, 'left', 500);
      ob += 40;
    }
    items.forEach((it, i) => {
      const s = sel === i;
      if (isOpt(it)) {
        const hh = rh + (stripOf(it) ? 28 : 0);
        optionRow(ctx, it, lx + 12, oy, lw - 24, hh, s, t, acc, stripOf(it) ? swatchList(it) : null, ed);
        oy += hh + 6;
      } else {
        const h = 38;
        if (it.kind === 'back') {
          it.rect = { x: lx, y: ob, w: lw, h };
          bigButton(ctx, it, lx, ob, lw, h, s, t, acc, '', false);
        } else menuRow(ctx, it, lx, ob, lw, h, s, t, it.kind === 'switch' ? (ed ? C.p1 : C.p2) : acc, it.kind === 'random' ? 'Randomize' : '');
        if (it.kind === 'switch') {
          for (let k = 0; k < 2; k++) {
            const cx = lx + lw - 84 + k * 36;
            chamfer(ctx, cx, ob + h / 2 - 9, 30, 18, 4);
            ctx.fillStyle = k === ed ? colors[k] || C.p1 : 'rgba(255,255,255,0.08)'; ctx.fill();
            txt(ctx, 'P' + (k + 1), cx + 15, ob + h / 2 + 4.5, 12, k === ed ? C.ink : C.dim, 'center', 700, 1);
          }
        } else if (it.kind === 'random') {
          const cx = lx + lw - 34, cy = ob + h / 2;
          ctx.save(); ctx.translate(cx, cy); ctx.rotate(Math.sin(t * 2) * 0.2);
          rrect(ctx, -9, -9, 18, 18, 3); ctx.strokeStyle = acc; ctx.lineWidth = 1.5; ctx.stroke();
          ctx.fillStyle = acc;
          for (const [dx, dy] of [[-4, -4], [4, 4], [0, 0], [4, -4], [-4, 4]]) { ctx.beginPath(); ctx.arc(dx, dy, 1.6, 0, Math.PI * 2); ctx.fill(); }
          ctx.restore();
        }
        ob += h + 6;
      }
    });

    // preview stage
    const px = 464, py = 100, pw = 456, ph = 524;
    const duo = !!info.coop, spot = [578, 806];                 // two players stand side by side at the same size
    const fx = duo ? spot[ed] : 692, fy = duo ? 372 : 334;
    panel(ctx, px, py, pw, ph, acc, { fill: rgbaD(0.55) });
    if (!duo) txt(ctx, 'LIVE PREVIEW', px + 16, py + 24, 11, C.dim, 'left', 700, 2.5);
    // spotlight
    ctx.save();
    const sg = ctx.createRadialGradient(fx, fy - 40, 10, fx, fy, 260);
    sg.addColorStop(0, A(acc, 0.16)); sg.addColorStop(1, A(acc, 0));
    ctx.fillStyle = sg;
    ctx.fillRect(px + 2, py + 2, pw - 4, ph - 4);
    ctx.globalCompositeOperation = 'lighter';
    const cg = ctx.createLinearGradient(0, py, 0, fy + 110);
    cg.addColorStop(0, A(acc, 0)); cg.addColorStop(1, A(acc, 0.07));
    ctx.fillStyle = cg;
    ctx.beginPath(); ctx.moveTo(fx - 30, py + 4); ctx.lineTo(fx + 30, py + 4); ctx.lineTo(fx + 120, fy + 110); ctx.lineTo(fx - 120, fy + 110); ctx.closePath(); ctx.fill();
    ctx.restore();
    // turntable rings
    ctx.save();
    ctx.beginPath(); ctx.rect(px + 2, py + 2, pw - 4, ph - 4); ctx.clip();
    ctx.translate(fx, fy + 10);
    for (let i = 0; i < 3; i++) {
      ctx.save();
      ctx.rotate(t * (0.15 + i * 0.07) * (i % 2 ? -1 : 1));
      ctx.strokeStyle = A(acc, 0.06 + i * 0.03);
      ctx.setLineDash(i === 1 ? [6, 12] : [50, 18]);
      ctx.beginPath(); ctx.arc(0, 0, 140 + i * 34, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
    if (duo) {
      for (let k = 0; k < 2; k++) {
        drawFigure(ctx, previewFor(k, looks[k], colors[k], t), t, spot[k], fy, 5.4, 1);
        // a tab above each robot: L1 / R1 (Q / E) or a click picks who is being edited
        const on = k === ed, tx = spot[k] - 100, ty = py + 16, tb = { x: tx, y: ty, w: 200, h: 34 }, cy = ty + 22;
        if (MENU && on) paintPlate(ctx, tx, ty, 200, 34, 8, colors[k], true);
        else { chamfer(ctx, tx, ty, 200, 34, 8); ctx.fillStyle = on ? A(colors[k], 0.3) : rgbaD(0.7); ctx.fill(); ctx.strokeStyle = A(colors[k], on ? 1 : 0.55); ctx.lineWidth = 1.2; ctx.stroke(); }
        const kn = (info.keys || ['L1', 'R1'])[k], kw = Math.max(30, tw(ctx, kn, 14, 700, 0.5) + 14), kx = k ? tx + 200 - kw - 7 : tx + 7;
        rrect(ctx, kx, ty + 6, kw, 22, 6); ctx.fillStyle = '#1b1713'; ctx.fill(); ctx.strokeStyle = 'rgba(255,240,215,0.75)'; ctx.lineWidth = 1.2; ctx.stroke();
        txt(ctx, kn, kx + kw / 2, cy, 14, '#fff3dc', 'center', 700, 0.5);
        txt(ctx, 'PLAYER ' + (k + 1), k ? tx + (200 - kw - 7) / 2 : tx + kw + 7 + (200 - kw - 7) / 2, cy, 15, on && MENU ? C.ink : on ? C.white : C.text, 'center', 700, 2);
        if (menu && menu.tabs && menu.tabs[k]) Object.assign(menu.tabs[k], tb);
      }
    } else {
      drawFigure(ctx, previewFor(ed, looks[ed], colors[ed], t), t, fx, fy, 5.8, 1);
      lockerTag(ctx, fx, fy + 5.8 * 20 + 16, ed, colors[ed], true);
    }
    // readout: character name + description, or the selected row
    const chr = optItems.find((it) => it.key === 'character');
    const cur = items[sel];
    const ry = py + ph - 46;
    ctx.fillStyle = A(acc, 0.14); ctx.fillRect(px + 24, ry - 18, pw - 48, 1);
    if (chr) {
      txt(ctx, fit(ctx, String(chr.value || '').toUpperCase(), pw - 40, 20, 700, 4), px + pw / 2, ry + 4, 20, C.white, 'center', 700, 4);
      const sub = chr.sub || (String(chr.value) === 'Custom' ? 'Your own mix of parts' : '');
      if (sub) txt(ctx, fit(ctx, sub, pw - 40, 13, 500), px + pw / 2, ry + 24, 13, C.dim, 'center', 500);
    } else if (cur && isOpt(cur)) {
      const s2 = String(cur.label || '').toUpperCase() + '  ·  ' + String(cur.value == null ? '' : cur.value);
      txt(ctx, fit(ctx, s2, pw - 40, 13, 700, 2), px + pw / 2, ry + 14, 13, C.text, 'center', 700, 2);
    } else txt(ctx, 'LOOKS ONLY  ·  NO STAT CHANGES', px + pw / 2, ry + 14, 11, C.faint, 'center', 700, 2);
    vignette(ctx, 0.45);
    scanlines(ctx, 0.04);
    ctx.restore();
  }
  // all entries of a row (for the colour strip): from G.art.LOOKS[key], else just the current one
  function swatchList(it) {
    const L = G.art && G.art.LOOKS && G.art.LOOKS[it.key];
    if (Array.isArray(L) && L.length) return L.map((o) => (o && (o.hex || o.color)) || (typeof o === 'string' && o[0] === '#' ? o : '#888888'));
    return it.swatch ? [it.swatch] : [];
  }
  function padlock(ctx, x, y, k, col) {
    ctx.save();
    ctx.translate(x, y); ctx.scale(k, k);
    ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(0, -2, 3.5, Math.PI, 0); ctx.stroke();
    ctx.fillRect(-5, -2, 10, 8);
    ctx.restore();
  }
  function lockerTag(ctx, x, y, i, col, big) {
    const c = col || (i ? C.p2 : C.p1);
    const lab = 'P' + (i + 1) + (big ? '  ·  EDITING' : '');
    const w = tw(ctx, lab, big ? 12 : 11, 700, 2) + 20;
    chamfer(ctx, x - w / 2, y - 14, w, 20, 5);
    ctx.fillStyle = big ? c : rgbaD(0.8); ctx.fill();
    ctx.strokeStyle = c; ctx.lineWidth = 1; ctx.stroke();
    txt(ctx, lab, x, y + 0.5, big ? 12 : 11, big ? C.ink : c, 'center', 700, 2);
  }
  function optionRow(ctx, it, x, y, w, h, sel, t, acc, strip, ed) {
    it.rect = { x, y, w, h };
    const en = it.enabled !== false;
    ctx.save();
    chamfer(ctx, x, y, w, h, 7);
    ctx.fillStyle = sel ? A(acc, 0.16) : 'rgba(255,255,255,0.025)';
    ctx.fill();
    ctx.strokeStyle = sel ? A(acc, 0.7 + 0.2 * Math.sin(t * 5)) : rgbaC(0.1);
    ctx.lineWidth = 1;
    ctx.stroke();
    if (sel) { ctx.fillStyle = acc; ctx.fillRect(x, y + 6, 3, h - 12); }
    const top = strip ? 44 : h; // the label / arrows / value band
    const nOpen = it.open == null ? null : Math.round(num(it.open)), nAll = Math.round(num(it.count));
    const showOpen = nOpen != null && nAll > 1 && nOpen < nAll && top >= 38;
    txt(ctx, fit(ctx, String(it.label || '').toUpperCase(), 104, 12, 700, 2), x + 14, y + top / 2 + (showOpen ? -1 : 4.5), 12, en ? (sel ? C.white : C.dim) : C.faint, 'left', 700, 2);
    if (showOpen) txt(ctx, nOpen + '/' + nAll + ' unlocked', x + 14, y + top / 2 + 13, 11, C.faint, 'left', 600, 0.5);
    const s = Math.min(26, top - 12);
    const aL = x + 124, aR = x + w - s - 8, ay = y + (top - s) / 2;
    it.rectL = { x: aL, y: ay, w: s, h: s };
    it.rectR = { x: aR, y: ay, w: s, h: s };
    arrowBtn(ctx, aL, ay, s, -1, sel && en, acc);
    arrowBtn(ctx, aR, ay, s, 1, sel && en, acc);
    const mx = (aL + s + aR) / 2, vwMax = aR - aL - s - 16;
    const val = String(it.value == null ? '' : it.value);
    const cnt = Math.max(0, nAll);
    const dots = !strip && !it.sub && cnt > 1 && cnt <= 20 && h >= 40;
    const vy = it.sub ? y + top / 2 - 1 : dots ? y + top / 2 + 1 : y + top / 2 + 5;
    let vx = mx;
    const vs = fit(ctx, val, vwMax - (it.swatch ? 18 : 0), 15, 700);
    if (it.swatch) {
      const vw = tw(ctx, vs, 15, 700);
      const sx = mx - (vw + 18) / 2;
      ctx.beginPath(); ctx.arc(sx + 6, vy - 5, 6, 0, Math.PI * 2);
      ctx.fillStyle = it.swatch; ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.lineWidth = 1; ctx.stroke();
      vx = sx + 18 + vw / 2;
    }
    txt(ctx, vs, vx, vy, 15, en ? C.white : C.faint, 'center', 700);
    if (it.sub) txt(ctx, fit(ctx, String(it.sub), vwMax, 11, 500), mx, vy + 15, 11, C.dim, 'center', 500);
    if (dots) {
      const idx = Math.round(num(it.index));
      const dw = cnt > 12 ? 4 : 5, dg = cnt > 12 ? 2 : 3, tot = cnt * dw + (cnt - 1) * dg;
      for (let k = 0; k < cnt; k++) {
        ctx.fillStyle = k === idx ? acc : 'rgba(255,255,255,0.16)';
        ctx.fillRect(mx - tot / 2 + k * (dw + dg), y + h - 10, dw, 2);
      }
    }
    if (strip) {
      const n = strip.length, idx = Math.round(num(it.index));
      const taken = it.taken == null ? -1 : Math.round(num(it.taken, -1));
      const sw = Math.min(40, (w - 28 - (n - 1) * 8) / n), gap = 8;
      const tot = n * sw + (n - 1) * gap, sx0 = x + (w - tot) / 2, sy = y + top + 2;
      const lockedAt = (j) => { try { return !!(G.feats && G.feats.locked && G.feats.locked('look', it.key + ':' + j)); } catch (e) { return false; } };
      it.swatchRects = [];
      strip.forEach((hex, j) => {
        const bx = sx0 + j * (sw + gap);
        it.swatchRects.push({ x: bx, y: sy, w: sw, h: 20, index: j });
        const isT = j === taken, isSel = j === idx, lk = !isT && lockedAt(j);
        chamfer(ctx, bx, sy, sw, 20, 4);
        ctx.fillStyle = isT || lk ? A(hex, 0.3) : hex; ctx.fill();
        if (isSel) {
          ctx.save(); ctx.shadowColor = hex; ctx.shadowBlur = 10;
          ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2; ctx.stroke(); ctx.restore();
          ctx.fillStyle = '#ffffff';
          ctx.beginPath(); ctx.moveTo(bx + sw / 2 - 4, sy + 26); ctx.lineTo(bx + sw / 2 + 4, sy + 26); ctx.lineTo(bx + sw / 2, sy + 22); ctx.fill();
        } else { ctx.strokeStyle = 'rgba(255,255,255,0.22)'; ctx.lineWidth = 1; ctx.stroke(); }
        if (isT) {
          ctx.strokeStyle = 'rgba(3,6,11,0.85)'; ctx.lineWidth = 2;
          ctx.beginPath(); ctx.moveTo(bx + 3, sy + 3); ctx.lineTo(bx + sw - 3, sy + 17); ctx.stroke();
          const tag = 'P' + ((ed ? 0 : 1) + 1);
          chamfer(ctx, bx + sw / 2 - 10, sy + 4, 20, 12, 3); ctx.fillStyle = 'rgba(3,6,11,0.85)'; ctx.fill();
          txt(ctx, tag, bx + sw / 2, sy + 13.5, 11, C.white, 'center', 700);
        } else if (lk) padlock(ctx, bx + sw / 2, sy + 9, 1, 'rgba(3,6,11,0.85)');
      });
    }
    ctx.restore();
  }

  // ---------------------------------------------------------------- pause
  function pause(ctx, t, menu, info) {
    t = num(t);
    info = info || {};
    const W = VW(), H = VH();
    ctx.save();
    if (MENU) overlay(ctx, 0.95);
    else { ctx.fillStyle = 'rgba(2,4,9,0.9)'; ctx.fillRect(0, 0, W, H); }
    hexGrid(ctx, 0, 0.025);
    scanlines(ctx, 0.08);
    txt(ctx, 'PAUSED', W / 2, 54, 34, C.white, 'center', 700, 10);
    txt(ctx, 'TAKE A BREATHER  ·  WHAT YOU ARE CARRYING', W / 2, 76, 12, C.dim, 'center', 600, 3);
    let top = 96;
    if (info.objective) {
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
    const gap = 16, ph = 548 - top;
    const pw = n === 1 ? 760 : (W - 48 - gap) / 2;
    const x0 = (W - (pw * n + gap * (n - 1))) / 2;
    players.forEach((p, i) => loadoutPanel(ctx, p, x0 + i * (pw + gap), top, pw, ph, i));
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
        if (s) paintPlate(ctx, x, y, bw, bh, 8, acc, true); else plate(ctx, x, y, bw, bh, null, { r: 8, rivets: false, stripe: false, flat: true });
        let lab = String(it.label || '').toUpperCase();
        if (it.value != null && it.value !== '') lab += ': ' + String(it.value).toUpperCase();
        const bs = items.length > 4 ? 14 : 16;
        txt(ctx, fit(ctx, lab, bw - 16, bs, 700, 1.5), x + bw / 2, y + 21 + bs * 0.35, bs, it.enabled === false ? C.faint : s ? C.ink : danger ? '#ff9a8a' : C.text, 'center', 700, 1.5);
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
    panel(ctx, x, y, w, h, col, { fill: rgbaD(0.94) });
    chamfer(ctx, x + 14, y + 12, 30, 18, 4);
    ctx.fillStyle = col; ctx.fill();
    txt(ctx, p.label || 'P' + (idx + 1), x + 29, y + 26, 13, C.ink, 'center', 700, 1);
    txt(ctx, 'LOADOUT', x + 54, y + 26, 13, C.white, 'left', 700, 3);
    const pl = (n, one, many) => n + ' ' + (n === 1 ? one : many).toUpperCase();
    const counts = `${pl((p.relics || []).length, TERM('relic', 'Mod'), TERM('relics', 'Mods'))}  ·  ${pl((p.grafts || []).length, TERM('graft', 'Glitched Mod'), TERM('grafts', 'Glitched Mods'))}  ·  ${pl((p.faults || []).length, TERM('fault', 'Fault'), TERM('faults', 'Faults'))}`;
    txt(ctx, counts, x + w - 14, y + 26, 11, C.dim, 'right', 600, 1);
    const cw = (w - 42) / 2;
    const cA = x + 14, cB = x + 28 + cw;
    const top = y + 44, bot = y + h - 12;
    ctx.fillStyle = A(col, 0.15);
    ctx.fillRect(x + 21 + cw, top, 1, bot - top);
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
  function listColumn(ctx, list, x, y, w, bot) {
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
  function slotCard(ctx, it, d, x, y, w, h, sel, t, mode) {
    it.rect = { x, y, w, h };
    const en = it.enabled !== false;
    const conf = !!it.confirm;
    const acc = conf ? C.gold : mode === 'save' ? C.gold : C.p1;
    ctx.save();
    if (!en && !MENU) ctx.globalAlpha *= 0.5;
    panel(ctx, x, y, w, h, conf ? C.gold : sel ? acc : A(C.p1, 0.6), { fill: rgbaD(0.92) });
    if (!en && MENU) ctx.globalAlpha *= 0.55;
    if (sel || conf) {
      chamfer(ctx, x, y, w, h, 10);
      ctx.fillStyle = A(acc, conf ? 0.14 + 0.08 * Math.sin(t * 8) : 0.1);
      ctx.fill();
      ctx.strokeStyle = conf ? A(C.gold, 0.75 + 0.25 * Math.sin(t * 8)) : A(acc, 0.85);
      ctx.lineWidth = conf ? 2 : 1.5;
      ctx.stroke();
      ctx.fillStyle = acc; ctx.fillRect(x, y + 12, 3, h - 24);
    }
    // slot number block
    const nb = 56;
    chamfer(ctx, x + 14, y + (h - nb) / 2, nb, nb, 8);
    ctx.fillStyle = d ? A(acc, 0.16) : 'rgba(255,255,255,0.03)';
    ctx.fill();
    ctx.strokeStyle = d ? A(acc, 0.6) : 'rgba(255,255,255,0.15)';
    ctx.lineWidth = 1; ctx.stroke();
    txt(ctx, 'SLOT', x + 14 + nb / 2, y + h / 2 - 9, 11, C.dim, 'center', 700, 2);
    txt(ctx, String(num(it.n, 1)), x + 14 + nb / 2, y + h / 2 + 17, 24, d ? C.white : C.faint, 'center', 700);
    const tx = x + 84;
    if (!d) {
      txt(ctx, 'EMPTY', tx, y + h / 2 - 2, 18, C.faint, 'left', 700, 4);
      txt(ctx, mode === 'save' ? 'Save your loop here' : 'Nothing saved here yet', tx, y + h / 2 + 18, 12, C.dim, 'left', 500);
    } else {
      const r = d.run || {};
      const ps = Array.isArray(d.players) ? d.players : [];
      txt(ctx, 'LOOP ' + num(r.loop, 1), tx, y + 28, 20, C.white, 'left', 700, 2);
      const lw = tw(ctx, 'LOOP ' + num(r.loop, 1), 20, 700, 2);
      txt(ctx, 'FLOOR ' + (num(r.floor) + 1), tx + lw + 14, y + 28, 13, C.p1, 'left', 700, 2);
      txt(ctx, whenText(d.when), x + w - (ps.length === 2 ? 112 : 64) - 30, y + 26, 12, C.dim, 'right', 600, 0.5);
      const meta = [(Array.isArray(r.rooms) ? r.rooms.length : num(r.rooms)) + ' rooms', fmtClock(r.time), ps.length === 2 ? '2 players' : '1 player'];
      if (r.kills != null) meta.push(num(r.kills) + ' kills');
      txt(ctx, meta.join('  ·  '), tx, y + 46, 12, C.text, 'left', 600, 0.5);
      // per player: weapon + mod icons
      const figW = ps.length === 2 ? 112 : 64;
      const rowW = w - (tx - x) - figW - 16;
      ps.slice(0, 2).forEach((q, i) => {
        const ry = y + 58 + i * (ps.length === 2 ? 26 : 30);
        const pc = q.color || (i ? C.p2 : C.p1);
        chamfer(ctx, tx, ry + 3, 20, 13, 3); ctx.fillStyle = pc; ctx.fill();
        txt(ctx, 'P' + (i + 1), tx + 10, ry + 13.5, 11, C.ink, 'center', 700);
        const wid = q.weapon && q.weapon.id;
        const wn = (G.WEAPONS && G.WEAPONS[wid] && G.WEAPONS[wid].name) || wid || '';
        const gr = q.weapon && q.weapon.grade ? ' Mk ' + (ROM[clamp(Math.round(num(q.weapon.grade, 1)), 1, 4)] || '') : '';
        const wtxt = fit(ctx, wn + gr, 116, 12, 700);
        txt(ctx, wtxt, tx + 26, ry + 14, 12, C.white, 'left', 700);
        const mods = [...(q.relics || []).map((id) => ({ id, glitched: false })), ...(q.grafts || []).map((id) => ({ id, glitched: true }))];
        const mx = tx + 148, maxN = Math.max(0, Math.floor((rowW - 148 - 22) / 19));
        if (!mods.length) txt(ctx, 'no mods', mx, ry + 14, 11, C.faint, 'left', 600);
        mods.slice(0, maxN).forEach((m, k) => {
          let ok = false;
          if (canIcon()) { try { G.art.modIcon(ctx, mx + k * 19 + 8.5, ry + 9.5, 17, m.id, { glitched: m.glitched, t, kind: m.glitched ? 'graft' : 'relic' }); ok = true; } catch (e) { ok = false; } }
          if (!ok) { chamfer(ctx, mx + k * 19 + 2, ry + 3, 13, 13, 3); ctx.fillStyle = m.glitched ? A(GLITCH_V, 0.5) : A(pc, 0.35); ctx.fill(); }
        });
        if (mods.length > maxN) txt(ctx, '+' + (mods.length - maxN), mx + maxN * 19 + 2, ry + 14, 11, C.text, 'left', 700);
      });
      // hero figure(s)
      ctx.save();
      chamfer(ctx, x + w - figW - 24, y + 4, figW + 20, h - 8, 8);
      ctx.clip();
      ps.slice(0, 2).forEach((q, i) => {
        const fx = x + w - figW / 2 - 14 + (ps.length === 2 ? (i ? 24 : -24) : 0);
        drawFigure(ctx, slotFig('s' + it.n + '_' + i, q, i, t), t, fx, y + h / 2 + 10, 1.55, 1);
      });
      ctx.restore();
    }
    if (conf) {
      const lab = 'PRESS AGAIN TO OVERWRITE';
      const bw = tw(ctx, lab, 12, 700, 2) + 40;
      const bx = x + w - bw - 12, by = y - 11;
      chamfer(ctx, bx, by, bw, 22, 5);
      ctx.fillStyle = C.gold; ctx.fill();
      txt(ctx, '⚠ ' + lab, bx + bw / 2, by + 15, 12, C.ink, 'center', 700, 2);
    }
    ctx.restore();
  }
  function saves(ctx, t, menu, info) {
    t = num(t);
    info = info || {};
    const W = VW(), H = VH();
    const mode = info.mode === 'load' ? 'load' : 'save';
    ctx.save();
    if (info.inRun) {
      if (MENU) overlay(ctx, 0.92);
      else { ctx.fillStyle = 'rgba(2,4,9,0.88)'; ctx.fillRect(0, 0, W, H); }
      hexGrid(ctx, 0, 0.025);
    } else {
      skyBase(ctx);
      stars(ctx, t, 0.4);
      hexGrid(ctx, t, 0.035);
      vignette(ctx, 0.6);
    }
    scanlines(ctx, 0.06);
    txt(ctx, mode === 'save' ? 'SAVE GAME' : 'LOAD GAME', W / 2, 62, 34, C.white, 'center', 700, 8);
    txt(ctx, mode === 'save' ? 'Saves stay until you overwrite them. Saving mid-fight restarts that fight when you load.' : 'Loading never uses up a save.', W / 2, 88, 13, C.dim, 'center', 500, 0.5);
    const items = (menu && menu.items) || [];
    const sel = menu && typeof menu.sel === 'number' ? menu.sel : -1;
    const slots = Array.isArray(info.slots) ? info.slots : [];
    const w = 680, x = (W - w) / 2, h = 118;
    let y = 116, si = 0;
    items.forEach((it, i) => {
      if (it.kind === 'slot') {
        const d = slots[num(it.n, si + 1) - 1] || null;
        slotCard(ctx, it, it.empty ? null : d, x, y, w, h, sel === i, t, mode);
        y += h + 14; si++;
      }
    });
    items.forEach((it, i) => {
      if (it.kind === 'slot') return;
      const bw = 200, bh = 40, bx = (W - bw) / 2, by = Math.max(y + 4, H - 66);
      smallButton(ctx, it, bx, by, bw, bh, sel === i, t, 'Back');
      y = by + bh + 8;
    });
    ctx.restore();
  }

  // ---------------------------------------------------------------- options
  function options(ctx, t, menu, info) {
    t = num(t); info = info || {};
    const W = VW(), H = VH();
    ctx.save();
    if (info.inRun) { if (MENU) overlay(ctx, 0.93); else { ctx.fillStyle = 'rgba(2,4,9,0.9)'; ctx.fillRect(0, 0, W, H); } }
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
        ctx.drawImage(cv, m.e, m.f + y * m.d, VW() * m.a, h * m.d, dx, y, VW(), h);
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
    ctx.fillRect(0, 0, W, H);
    if (flash > 0) { ctx.fillStyle = A(C.danger, 0.35 * flash); ctx.fillRect(0, 0, W, H); }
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
    if (a4 > 0) continuePrompt(ctx, a4 * (0.75 + 0.25 * Math.sin(t * 4)), 'Press Enter / Cross (A) / click to go back to Mom\'s workshop');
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
    ctx.fillRect(0, 0, W, H);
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
    if (fl > 0) { ctx.fillStyle = `rgba(255,248,230,${0.55 * fl})`; ctx.fillRect(0, 0, W, H); }
    const a1 = clamp((e - 0.3) / 0.6);
    if (a1 > 0) {
      ctx.save();
      ctx.globalAlpha = a1;
      const bg = ctx.createLinearGradient(0, 0, W, 0);
      bg.addColorStop(0, 'rgba(3,5,10,0.2)'); bg.addColorStop(0.5, 'rgba(3,5,10,0.82)'); bg.addColorStop(1, 'rgba(3,5,10,0.2)');
      ctx.fillStyle = bg;
      ctx.fillRect(0, cy - 44, W, 156);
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
    if (a4 > 0) continuePrompt(ctx, a4 * (0.75 + 0.25 * Math.sin(t * 4)), 'Press Enter / Cross (A) / click to go back to Mom\'s workshop');
    scanlines(ctx, 0.06);
    vignette(ctx, 0.5);
    ctx.restore();
  }

  // ---------------------------------------------------------------- cursor
  function cursor(ctx, x, y, mode) {
    ctx.save();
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
  const T = themed;
  G.ui = { hud, banner, title: T(title), terminal: T(terminal), locker: T(locker), pause: T(pause), saves: T(saves), options: T(options), death: T(death), win: T(win), cursor,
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
