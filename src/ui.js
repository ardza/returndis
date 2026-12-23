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
    faint: '#5b6c80', glass: 'rgba(6,10,16,0.72)', glassHi: 'rgba(12,20,30,0.82)', ink: '#03060b',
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
    ctx.fillText(s, x, y);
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
    txt(ctx, nm, L, wy, 14, C.white, 'left', 700);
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
    const cons = p.consumable;
    ctx.strokeStyle = cons ? A(cons.color || C.gold, 0.7) : 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 1;
    ctx.stroke();
    if (cons) {
      const cc = cons.color || C.gold;
      const ref = cons.id ? { kind: 'consumable', id: cons.id } : findByName(cons.name);
      if (!(ref && icon(ctx, cx + 10, cy + 10, 16, ref, t))) {
        glowAt(ctx, cc, cx + 10, cy + 10, 4, 0.5);
        ctx.beginPath(); ctx.moveTo(cx + 10, cy + 4); ctx.lineTo(cx + 15, cy + 10); ctx.lineTo(cx + 10, cy + 16); ctx.lineTo(cx + 5, cy + 10); ctx.closePath();
        ctx.fillStyle = cc; ctx.fill();
      }
      txt(ctx, cons.key ? 'READY' : fit(ctx, cons.name, cw - 23, 11, 700), cx + 20, cy + 14, 11, C.text, 'left', 700, 0.5);
    } else txt(ctx, 'NO GADGET', cx + cw / 2, cy + 14, 9, C.faint, 'center', 700, 0.3);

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
  // The gadget you carry, by full name, with the button that uses it
  function gadgetTag(ctx, p, x, y, i, used) {
    const c = p.consumable; if (!c || p.downed) return;
    const col = c.color || C.gold, k = String(c.key || ''), n = String(c.name).toUpperCase(), kw = tw(ctx, k, 12, 700) + 12, w = kw + tw(ctx, n, 12, 700, 0.5) + 16, x0 = i ? x + PW - used - w : x + used;
    ctx.save();
    chamfer(ctx, x0, y, w, 20, 5); ctx.fillStyle = C.glass; ctx.fill(); ctx.strokeStyle = A(col, 0.6); ctx.lineWidth = 1; ctx.stroke();
    ctx.fillStyle = col; ctx.fillRect(x0 + 4, y + 3, kw, 14); txt(ctx, k, x0 + 4 + kw / 2, y + 14.5, 12, '#071018', 'center', 700);
    txt(ctx, n, x0 + kw + 10, y + 14.5, 12, C.text, 'left', 700, 0.5);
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
          ctx.strokeStyle = both ? 'rgba(127,247,255,0.55)' : 'rgba(127,247,255,0.22)';
          ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x0 + dx * (px - cw), y0 + dy * (py - ch)); ctx.stroke();
        } else {
          ctx.strokeStyle = 'rgba(127,247,255,0.22)';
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
        ctx.fillStyle = 'rgba(127,247,255,0.13)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(127,247,255,0.45)'; ctx.lineWidth = 1; ctx.stroke();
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
    players.slice(0, 2).forEach((p, i) => { const x = i ? VW() - 12 - PW : 12, y = 12 + panelH(p) + 3; gadgetTag(ctx, p, x, y, i, coop ? walletTag(ctx, p, x, y, i) + 4 : 0); });

    // status strip (top centre)
    const sw = 255, sx = (VW() - sw) / 2, sy = 12;
    panel(ctx, sx, sy, sw, 43, C.p1, { c: 7, tick: 0.55 });
    const fn = 'F' + (num(v.floorIdx) + 1) + '  ' + (v.floorName || '').toUpperCase();
    txt(ctx, fit(ctx, fn, sw - 84, 12, 700, 1.2), sx + 10, sy + 17, 12, C.white, 'left', 700, 1.2);
    txt(ctx, 'LOOP', sx + sw - 34, sy + 16.5, 11, C.dim, 'right', 700, 1.5);
    txt(ctx, String(num(v.loop)).padStart(2, '0'), sx + sw - 10, sy + 17.5, 14, C.p1, 'right', 700);
    ctx.fillStyle = 'rgba(127,247,255,0.12)';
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
      let fy = 12 + panelH(players[0]) + 10 + (coop || players[0] && players[0].consumable ? 22 : 0);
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
      ctx.fillStyle = 'rgba(6,10,16,0.8)';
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
    const ref = resolveItem(Object.assign({ name: pr.title }, pr));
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
    const acc = mal ? C.danger : glitched ? GLITCH_V : ref && ref.kind === 'consumable' ? (((G.CONSUMABLES || {})[ref.id] || {}).color || C.p1) : roleCol || C.p1;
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
      const kindLabel = ref.kind === 'graft' ? TERM('graft', 'Glitched Mod') : ref.kind === 'consumable' ? 'Gadget' : TERM('relic', 'Mod');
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
    txt(ctx, price > 0 ? 'PURCHASE' : mal || glitched ? 'INSTALL' : ref && ref.kind === 'consumable' ? 'TAKE' : ref ? 'INSTALL' : 'TAKE', kx, fy + 15, 12, C.text, 'left', 700, 2);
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
    lg.addColorStop(0, 'rgba(127,247,255,0)');
    lg.addColorStop(0.5, 'rgba(127,247,255,0.8)');
    lg.addColorStop(1, 'rgba(127,247,255,0)');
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
    for (const s of STARS) {
      const x = (((s.x - t * drift * s.z * 6) % 960) + 960) % 960;
      const tw2 = 0.45 + 0.55 * Math.abs(Math.sin(t * (0.6 + s.b) + s.s));
      ctx.fillStyle = `rgba(${200 + 55 * s.b | 0},${230},255,${(0.25 + 0.6 * s.z) * tw2})`;
      const sz = s.z > 0.85 ? 2 : s.z > 0.5 ? 1.4 : 1;
      ctx.fillRect(x, s.y, sz, sz);
    }
  }
  function orbs(ctx, t, k = 1) {
    for (const o of ORBS) {
      const x = o.x + Math.sin(t * o.sp + o.ph) * 60, y = o.y + Math.cos(t * o.sp * 0.8 + o.ph) * 30;
      glowAt(ctx, o.c, x, y, o.r * 0.5, o.a * k * 1.6);
    }
  }
  function scanlines(ctx, a = 0.06) {
    ctx.fillStyle = `rgba(0,0,0,${a})`;
    for (let y = 0; y < VH(); y += 3) ctx.fillRect(0, y, VW(), 1);
  }
  function vignette(ctx, a = 0.65) {
    const g = ctx.createRadialGradient(VW() / 2, VH() / 2, VH() * 0.3, VW() / 2, VH() / 2, VH() * 0.95);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, `rgba(0,0,0,${a})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, VW(), VH());
  }
  function skyBase(ctx, top = '#02040a', bot = '#0a1a2a') {
    const g = ctx.createLinearGradient(0, 0, 0, VH());
    g.addColorStop(0, top);
    g.addColorStop(1, bot);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, VW(), VH());
  }
  function planet(ctx, t) {
    const W = VW(), H = VH();
    const cx = W / 2 + Math.sin(t * 0.05) * 20, cy = H + 980, R = 1060;
    // atmosphere
    const ag = ctx.createRadialGradient(cx, cy, R - 10, cx, cy, R + 120);
    ag.addColorStop(0, 'rgba(127,247,255,0.35)');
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
    ctx.strokeStyle = 'rgba(127,247,255,0.06)';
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

  // ---------------------------------------------------------------- menus (shared)
  function menuRow(ctx, it, x, y, w, h, sel, t, acc = C.p1, defLabel = '') {
    it.rect = { x, y, w, h };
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
      ctx.fillStyle = 'rgba(6,10,16,0.5)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(127,247,255,0.1)';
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
      ctx.fillStyle = 'rgba(127,247,255,0.10)';
      ctx.fillRect(0, y - size * 0.75 + sp * size * 0.8, VW(), 2);
      ctx.restore();
    }
    ctx.restore();
  }
  function title(ctx, t, menu) {
    t = num(t);
    const W = VW(), H = VH();
    ctx.save();
    skyBase(ctx, '#010309', '#071624');
    stars(ctx, t, 1);
    orbs(ctx, t, 1);
    orbitRing(ctx, W / 2, 175, 470, 64, -0.07, t, C.p1, 0.9);
    orbitRing(ctx, W / 2, 175, 360, 40, 0.05, -t * 0.7 + 2, C.graft, 0.5);
    planet(ctx, t);
    // drifting dust (near layer)
    for (let i = 0; i < 40; i++) {
      const x = (((hash(i) * W - t * (10 + hash(i + 9) * 20)) % W) + W) % W;
      const y = 300 + hash(i + 3) * 320 + Math.sin(t + i) * 6;
      ctx.fillStyle = `rgba(127,247,255,${0.1 + hash(i + 5) * 0.25})`;
      ctx.fillRect(x, y, 1.5, 1.5);
    }
    // header tag
    txt(ctx, 'CHASSIS DIAGNOSTIC  //  TEMPORAL ANCHOR ENGAGED', W / 2, 74, 12, A(C.p1, 0.75), 'center', 600, 4);
    wordmark(ctx, W / 2, 182, t, 100);
    // tagline with rule
    const lg = ctx.createLinearGradient(W / 2 - 220, 0, W / 2 + 220, 0);
    lg.addColorStop(0, 'rgba(127,247,255,0)');
    lg.addColorStop(0.5, 'rgba(127,247,255,0.6)');
    lg.addColorStop(1, 'rgba(127,247,255,0)');
    ctx.fillStyle = lg;
    ctx.fillRect(W / 2 - 220, 202, 440, 1);
    txt(ctx, 'Every death is a return.', W / 2, 228, 19, '#cfeef7', 'center', 500, 3);

    // menu
    const items = (menu && menu.items) || [];
    const mx = 76, my = 276, mw = 340;
    const mh = Math.min(items.some((i) => i.sub) ? 52 : 44, Math.floor(316 / Math.max(1, items.length)) - 8);
    panel(ctx, mx - 26, my - 22, mw + 48, items.length * (mh + 8) + 46, C.p1, { tick: 0.6, edge: 0.18, fill: 'rgba(6,10,16,0.55)' });
    items.forEach((it, i) => menuRow(ctx, it, mx, my + i * (mh + 8), mw, mh, menu.sel === i, t));
    txt(ctx, '↑↓ / D-PAD  SELECT    ENTER / CROSS  CONFIRM', mx, my + items.length * (mh + 8) + 12, 11, C.dim, 'left', 600, 1.5);

    controlsCard(ctx, 470, 248, 462, 366);

    txt(ctx, 'LOCAL CO-OP 1–2 PLAYERS  ·  v1.0', W - 16, H - 8, 11, C.faint, 'right', 600, 2);
    vignette(ctx, 0.55);
    scanlines(ctx, 0.05);
    ctx.restore();
  }
  function controlsCard(ctx, x, y, w, h) {
    panel(ctx, x, y, w, h, C.p1, { fill: 'rgba(6,10,16,0.7)' });
    txt(ctx, 'CONTROLS', x + 16, y + 22, 13, C.white, 'left', 700, 3);
    const colW = (w - 40) / 2;
    const kbm = [['WASD', 'Move'], ['Mouse', 'Move to aim by hand'], ['LMB', 'Fire'], ['RMB / E', 'Alt-fire'], ['Space / Shift', 'Dash · Vault'],
      ['V / MMB', 'Melee'], ['F', 'Interact'], ['Q', 'Use gadget'], ['Esc', 'Pause']];
    // PlayStation name first, Xbox equivalent shown dim on the right
    const pad = [['L-Stick', 'Move', ''], ['R-Stick', 'Aim by hand (hold)', ''], ['R2', 'Fire', 'RT'], ['L2 / R1', 'Alt-fire', 'LT / RB'], ['Cross / Circle', 'Dash · Vault', 'A / B'],
      ['Square', 'Interact · Melee', 'X'], ['Triangle', 'Use gadget', 'Y'], ['Options', 'Pause', 'Menu']];
    const RH = 19;
    const col = (list, cx, head, sub) => {
      txt(ctx, head, cx, y + 44, 11, C.p1, 'left', 700, 2);
      if (sub) txt(ctx, sub, cx + colW, y + 44, 11, C.dim, 'right', 700, 1);
      ctx.fillStyle = A(C.p1, 0.3);
      ctx.fillRect(cx, y + 49, colW, 1);
      list.forEach(([k, a, xb], i) => {
        const ry = y + 55 + i * RH;
        keycap(ctx, cx + 76, ry, k, 11, C.white, 'right');
        txt(ctx, a, cx + 84, ry + 14, 13, C.text, 'left', 600);
        if (xb) txt(ctx, xb, cx + colW, ry + 14, 11, C.dim, 'right', 700, 0.5);
      });
    };
    col(kbm, x + 16, 'KEYBOARD + MOUSE', '');
    col(pad, x + 24 + colW, 'GAMEPAD', 'PS5  /  XBOX');
    // notes
    let oy = y + 55 + 9 * RH + 6;
    {
      txt(ctx, fit(ctx, 'Hold fire to shoot. Aiming is automatic.', w - 32, 11, 700), x + 16, oy + 8, 11, C.p1, 'left', 700);
      oy += 15;
    }
    txt(ctx, fit(ctx, 'Dash into low cover to vault it.  Hold interact by a downed partner to revive.', w - 32, 11, 600), x + 16, oy + 8, 11, C.dim, 'left', 600);
    oy += 16;
    chamfer(ctx, x + 16, oy, w - 32, 24, 5);
    ctx.fillStyle = A(C.gold, 0.1); ctx.fill();
    ctx.strokeStyle = A(C.gold, 0.35); ctx.stroke();
    txt(ctx, fit(ctx, 'Overheated? Tap fire again inside the bright window to OVERCLOCK.', w - 52, 12, 600), x + 26, oy + 16, 12, '#ffe7ad', 'left', 600);
    // P2 keyboard
    const py = oy + 32;
    txt(ctx, 'P2 ON KEYBOARD', x + 16, py + 12, 11, C.p2, 'left', 700, 2);
    txt(ctx, 'auto-aim', x + w - 16, py + 12, 11, C.dim, 'right', 600, 1);
    const p2 = [['Arrows', 'move'], ['/', 'fire'], ['. / R-Shift', 'dash · vault'], [',', 'alt'], ['K', 'melee'], ['Enter', 'interact'], ['L', 'use gadget']];
    let px = x + 16, pyy = py + 18;
    for (const [k, a] of p2) {
      const need = tw(ctx, k, 11, 700) + 10 + 4 + tw(ctx, a, 12, 600) + 11;
      if (px + need > x + w - 12) { px = x + 16; pyy += 22; }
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
    sg.addColorStop(0, 'rgba(127,247,255,0)');
    sg.addColorStop(1, 'rgba(127,247,255,0.06)');
    ctx.fillStyle = sg;
    ctx.fillRect(0, sy - 40, W, 40);

    // header
    txt(ctx, 'LOOP TERMINAL', 40, 58, 34, C.white, 'left', 700, 6);
    txt(ctx, 'RECONSTITUTION BAY  //  VESTIGE PERSISTS BETWEEN LOOPS', 42, 80, 12, C.dim, 'left', 600, 2.5);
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
    txt(ctx, 'CHASSIS UPGRADES', lx + 16, ly + 24, 12, C.p1, 'left', 700, 3);
    for (const [it, i] of who) {                             // co-op: each player shops with their own vestige
      it.rect = { x: lx + 184, y: ly + 7, w: 162, h: 25 }; it.tabRects = [];
      for (let k = 0; k < 2; k++) {
        const tx = lx + 184 + k * 83, on = num(info.who) === k, col = cols[k] || C.p1, v = String(Math.floor(num((info.vestiges || [])[k])));
        it.tabRects.push({ x: tx, y: ly + 7, w: 79, h: 25 });
        chamfer(ctx, tx, ly + 7, 79, 25, 6); ctx.fillStyle = on ? col : 'rgba(6,10,16,0.8)'; ctx.fill();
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
    chamfer(ctx, x, y, w, h, 7);
    ctx.fillStyle = 'rgba(6,10,16,0.75)';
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
    ctx.strokeStyle = sel ? A(C.p1, 0.7 + 0.2 * Math.sin(t * 5)) : 'rgba(127,247,255,0.1)';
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
      else { ctx.strokeStyle = 'rgba(127,247,255,0.35)'; ctx.stroke(); }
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
    ctx.fillStyle = 'rgba(6,10,16,0.7)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(157,255,122,0.25)';
    ctx.stroke();
    txt(ctx, 'INPUT ROUTING  ·  ' + pads + ' PAD' + (pads === 1 ? '' : 'S') + ' DETECTED', x + 12, y + 16, 11, C.dim, 'left', 700, 1.5);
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
    const acc2 = acc === C.gold ? '#ff9f4a' : '#3a8cff';
    ctx.save();
    const pulse = 0.5 + 0.5 * Math.sin(t * 3.5);
    if (sel || primary) glowAt(ctx, acc, x + w / 2, y + h / 2, 50, (sel ? 0.18 : 0.08) + 0.1 * pulse);
    chamfer(ctx, x, y, w, h, 12);
    ctx.fillStyle = 'rgba(6,10,16,0.85)';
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
    ctx.strokeStyle = hot ? col : 'rgba(127,247,255,0.25)';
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
    txt(ctx, 'BUILD YOUR ROBOT  //  LOOKS ONLY, NO STAT CHANGES', 42, 80, 12, C.dim, 'left', 600, 2.5);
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
      ctx.fillStyle = 'rgba(6,10,16,0.75)'; ctx.fill();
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
    const fx = 692, fy = 334;
    panel(ctx, px, py, pw, ph, acc, { fill: 'rgba(6,10,16,0.55)' });
    txt(ctx, 'LIVE PREVIEW', px + 16, py + 24, 11, C.dim, 'left', 700, 2.5);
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
    const coop = !!info.coop;
    if (coop) {
      const other = 1 - ed;
      const po = previewFor(other, looks[other], colors[other], t);
      const pe = previewFor(ed, looks[ed], colors[ed], t);
      const ox = ed ? 552 : 836;
      drawFigure(ctx, po, t, ox, fy + 70, 3, 0.5);
      drawFigure(ctx, pe, t, ed ? 730 : 664, fy, 5.6, 1);
      lockerTag(ctx, ox, fy + 70 + 3 * 20 + 18, other, colors[other], false);
      lockerTag(ctx, ed ? 730 : 664, fy + 5.6 * 20 + 16, ed, colors[ed], true);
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
    ctx.fillStyle = big ? c : 'rgba(6,10,16,0.8)'; ctx.fill();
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
    ctx.strokeStyle = sel ? A(acc, 0.7 + 0.2 * Math.sin(t * 5)) : 'rgba(127,247,255,0.1)';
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
    ctx.fillStyle = 'rgba(2,4,9,0.9)';
    ctx.fillRect(0, 0, W, H);
    hexGrid(ctx, 0, 0.025);
    scanlines(ctx, 0.08);
    txt(ctx, 'PAUSED', W / 2, 54, 34, C.white, 'center', 700, 10);
    txt(ctx, 'SYSTEMS SUSPENDED  ·  LOADOUT DIAGNOSTIC', W / 2, 76, 12, C.dim, 'center', 600, 3);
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
      chamfer(ctx, x, y, bw, bh, 9);
      ctx.fillStyle = 'rgba(6,10,16,0.96)';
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
    panel(ctx, x, y, w, h, col, { fill: 'rgba(6,10,16,0.94)' });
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
    if (!en) ctx.globalAlpha *= 0.5;
    panel(ctx, x, y, w, h, conf ? C.gold : sel ? acc : A(C.p1, 0.6), { fill: 'rgba(6,10,16,0.92)' });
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
      ctx.fillStyle = 'rgba(2,4,9,0.88)';
      ctx.fillRect(0, 0, W, H);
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
    if (info.inRun) { ctx.fillStyle = 'rgba(2,4,9,0.9)'; ctx.fillRect(0, 0, W, H); hexGrid(ctx, 0, 0.025); }
    else { skyBase(ctx); stars(ctx, t, 0.4); hexGrid(ctx, t, 0.035); vignette(ctx, 0.6); }
    scanlines(ctx, 0.06);
    txt(ctx, 'OPTIONS', W / 2, 62, 34, C.white, 'center', 700, 8);
    const items = (menu && menu.items) || [], sel = menu && typeof menu.sel === 'number' ? menu.sel : -1;
    const x = 28, w = 420, y0 = 104, rh = 56, rows = items.filter((it) => it.kind === 'setting').length;
    panel(ctx, x, y0, w, rows * (rh + 6) + 18, C.p1, { fill: 'rgba(6,10,16,0.8)' });
    let y = y0 + 12;
    items.forEach((it, i) => {
      if (it.kind !== 'setting') return;
      const on = sel === i, rx = x + 12, rw = w - 24;
      it.rect = { x: rx, y, w: rw, h: rh };
      chamfer(ctx, rx, y, rw, rh, 7); ctx.fillStyle = on ? A(C.p1, 0.16) : 'rgba(255,255,255,0.025)'; ctx.fill();
      ctx.strokeStyle = on ? A(C.p1, 0.7 + 0.2 * Math.sin(t * 5)) : 'rgba(127,247,255,0.1)'; ctx.lineWidth = 1; ctx.stroke();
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
    panel(ctx, x, y + (1 - a) * 12, w, h, acc, { fill: 'rgba(6,10,16,0.9)' });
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
      txt(ctx, 'INTEGRITY LOST', cx - 3 + jit, cy + 18, 58, 'rgba(255,79,123,0.5)', 'center', 700, 10);
      txt(ctx, 'INTEGRITY LOST', cx + 3 - jit, cy + 18, 58, 'rgba(80,200,255,0.35)', 'center', 700, 10);
      ctx.globalCompositeOperation = 'source-over';
      ctx.shadowColor = C.danger; ctx.shadowBlur = 24;
      txt(ctx, 'INTEGRITY LOST', cx + jit * 0.3, cy + 18, 58, '#ffe1e8', 'center', 700, 10);
      ctx.restore();
      if (info.cause) txt(ctx, 'SIGNAL TERMINATED BY  ' + String(info.cause).toUpperCase(), cx, cy + 50, 12, A(C.danger, a1), 'center', 700, 3);
    }
    const a2 = clamp((e - 1.3) / 0.6);
    if (a2 > 0) {
      ctx.save();
      ctx.globalAlpha = a2;
      const line = String(info.line || 'The loop resets.');
      const long = line.length > 34;
      const sz = long ? 20 : 26, ls = long ? 1 : 4 + (1 - a2) * 8;
      const ls2 = wrap(ctx, line, 820, sz, 500).slice(0, 2);
      ls2.forEach((q, k) => txt(ctx, q, cx, cy + 96 + k * (sz + 6) - (ls2.length - 1) * 8, sz, C.white, 'center', 500, ls));
      ctx.restore();
    }
    const a3 = clamp((e - 2.0) / 0.5);
    if (a3 > 0) statsPanel(ctx, info, 360, C.danger, a3);
    const a4 = clamp((e - 2.6) / 0.4);
    if (a4 > 0) continuePrompt(ctx, a4 * (0.75 + 0.25 * Math.sin(t * 4)), 'Press Enter / Cross (A) / click to return to the Terminal');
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
      ctx.strokeStyle = A(cr.c, 0.42);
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
      txt(ctx, 'THE CYCLE FRACTURES', cx, cy + 18, 52, '#fff4d6', 'center', 700, 8 + (1 - a1) * 10);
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
    if (a4 > 0) continuePrompt(ctx, a4 * (0.75 + 0.25 * Math.sin(t * 4)), 'Press Enter / Cross (A) / click to return to the Terminal');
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

  G.ui = { hud, banner, title, terminal, locker, pause, saves, options, death, win, cursor, promptCard: (ctx, pr, t, cx, bottom) => { ctx.save(); drawPrompt(ctx, pr, num(t), cx, bottom); ctx.restore(); } };
})();
