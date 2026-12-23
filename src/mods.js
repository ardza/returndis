/*
 * NUTS & BOLTZ — mods.js
 *
 * Vector art for the item systems:
 *   Mods          (G.RELICS)      clean suit hardware, all upside
 *   Glitched Mods (G.GRAFTS)      corrupted hardware: strong upside with a catch
 *   Consumables   (G.CONSUMABLES) single-use cartridges
 *
 *   G.art.modIcon(ctx, x, y, size, id, { glitched, t, locked, kind })
 *   G.art.drawModPedestal(ctx, it, t, near)   it = { kind, id, x, y, malign, price, name }
 *   G.art.drawVendor(ctx, x, y, t, near)      Mod Shop stand, (x, y) = ground centre
 *   G.art.modRole(id) -> 'attack' | 'defence' | 'movement' | 'support'
 *
 * Everything is keyed by item id, never by display name.
 */
(() => {
  'use strict';
  const G = window.G;
  G.art = G.art || {};

  const TAU = Math.PI * 2;
  const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
  const hash = (n) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
  const strHash = (s) => { let h = 7; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return h; };
  function rgb(hex) {
    let h = String(hex || '#ffffff').replace('#', '');
    if (h.length === 3) h = h.split('').map((c) => c + c).join('');
    const n = parseInt(h.slice(0, 6), 16) || 0;
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const A = (hex, a) => { const c = rgb(hex); return `rgba(${c[0]},${c[1]},${c[2]},${a})`; };
  function mix(h1, h2, f) {
    const a = rgb(h1), b = rgb(h2);
    const r = (i) => Math.round(a[i] + (b[i] - a[i]) * clamp(f)).toString(16).padStart(2, '0');
    return '#' + r(0) + r(1) + r(2);
  }

  // ------------------------------------------------------------------ roles / palettes
  const ROLE_COL = { attack: '#ff7b54', defence: '#5fb3ff', movement: '#5dffb0', support: '#ffd36b' };
  const ROLE = {
    // mods
    splinter_heart: 'attack', static_bloom: 'attack', overflow_halo: 'attack', keen_filament: 'attack', quick_coil: 'attack', tether_lens: 'attack', cold_core: 'attack',
    hollow_ward: 'defence', second_dawn: 'defence', panic_bloom: 'defence', vigil_flare: 'defence', graven_plate: 'defence', root_siphon: 'defence',
    ember_wake: 'movement', feather_engine: 'movement',
    kin_lattice: 'support', echo_lure: 'support', steady_pulse: 'support', flow_catalyst: 'support',
    // glitched mods
    gutvine: 'attack', quillspine: 'attack', hotblood: 'attack', paleglow: 'attack',
    mirevein: 'defence', leechroot: 'defence', thornskin: 'defence',
    driftlung: 'movement', coinmaw: 'support', hushmoth: 'support',
  };
  const GLITCH = { edge: '#b45cff', glyph: '#c8ff3c', trace: '#ff3df0', fill1: '#1a0b24', fill2: '#07040c' };
  function kindOf(id, opts) {
    if (opts && opts.kind) return opts.kind === 'graft' ? 'graft' : opts.kind;
    if (G.GRAFTS && G.GRAFTS[id]) return 'graft';
    if (G.CONSUMABLES && G.CONSUMABLES[id]) return 'consumable';
    return 'relic';
  }
  function modRole(id) {
    const d = (G.RELICS && G.RELICS[id]) || (G.GRAFTS && G.GRAFTS[id]);
    if (d && d.role) { const r = String(d.role).toLowerCase(); if (r.startsWith('mov')) return 'movement'; if (r.startsWith('def')) return 'defence'; if (r.startsWith('att')) return 'attack'; if (r.startsWith('sup')) return 'support'; }
    if (ROLE[id]) return ROLE[id];
    const roles = ['attack', 'defence', 'movement', 'support'];
    return roles[strHash(String(id)) % 4];
  }
  function palette(id, kind, glitched, locked) {
    if (locked) return { edge: '#5b6c80', glyph: '#8ea3b8', trace: '#3c4a5a', fill1: '#10161e', fill2: '#080b10' };
    if (glitched) return GLITCH;
    const c = kind === 'consumable' ? ((G.CONSUMABLES && G.CONSUMABLES[id] && G.CONSUMABLES[id].color) || '#9fffb0') : ROLE_COL[modRole(id)];
    return { edge: c, glyph: mix(c, '#ffffff', 0.35), trace: c, fill1: mix(c, '#0b1520', 0.86), fill2: '#060a10' };
  }

  // ------------------------------------------------------------------ glyph primitives (unit box ±32)
  let LW = 2.4;   // current glyph line width (set per draw, scaled for small sizes)
  function line(ctx, pts, close) { ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); if (close) ctx.closePath(); ctx.stroke(); }
  function poly(ctx, pts) { ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); ctx.fill(); }
  function circ(ctx, x, y, r, fill) { ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); fill ? ctx.fill() : ctx.stroke(); }
  function arc(ctx, x, y, r, a0, a1) { ctx.beginPath(); ctx.arc(x, y, r, a0, a1); ctx.stroke(); }
  function star(ctx, x, y, r1, r2, n, rot = -Math.PI / 2) {
    ctx.beginPath();
    for (let i = 0; i < n * 2; i++) { const a = rot + (i * Math.PI) / n, r = i % 2 ? r2 : r1; i ? ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r) : ctx.moveTo(x + Math.cos(a) * r, y + Math.sin(a) * r); }
    ctx.closePath();
  }
  function hex(ctx, x, y, r) { ctx.beginPath(); for (let i = 0; i < 6; i++) { const a = (i * Math.PI) / 3 - Math.PI / 2; i ? ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r) : ctx.moveTo(x + Math.cos(a) * r, y + Math.sin(a) * r); } ctx.closePath(); }
  function diamond(ctx, x, y, r) { ctx.beginPath(); ctx.moveTo(x, y - r); ctx.lineTo(x + r * 0.72, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r * 0.72, y); ctx.closePath(); }

  // One picture per id, drawn with ctx.strokeStyle / fillStyle already set to the glyph colour.
  const GLYPH = {
    // ---- mods: attack
    splinter_heart(ctx) {   // core crystal bursting into three seeking shards
      diamond(ctx, 0, 2, 8); ctx.fill();
      for (const a of [-2.2, -0.95, 0.35]) {
        const x = Math.cos(a) * 13, y = Math.sin(a) * 13 + 2;
        ctx.save(); ctx.translate(x, y); ctx.rotate(a + Math.PI / 2);
        poly(ctx, [[0, -4.5], [2, 1.5], [-2, 1.5]]); ctx.restore();
        ctx.globalAlpha *= 0.5; line(ctx, [[Math.cos(a) * 7, Math.sin(a) * 7 + 2], [Math.cos(a) * 10, Math.sin(a) * 10 + 2]]); ctx.globalAlpha /= 0.5;
      }
    },
    static_bloom(ctx) {     // piercing bolt through a ring of 8 ticks (every 8th shot)
      for (let i = 0; i < 8; i++) { const a = (i / 8) * TAU - Math.PI / 2; ctx.save(); if (i) ctx.globalAlpha *= 0.4; line(ctx, [[Math.cos(a) * 12, Math.sin(a) * 12], [Math.cos(a) * 15.5, Math.sin(a) * 15.5]]); ctx.restore(); }
      poly(ctx, [[3, -11], [-5, 1], [0, 1], [-3, 11], [6, -2], [1, -2]]);
    },
    overflow_halo(ctx) {    // halo with a curving seeker
      ctx.save(); ctx.scale(1, 0.42); arc(ctx, 0, -18, 11, 0, TAU); ctx.restore();
      arc(ctx, -2, 6, 9, Math.PI * 0.9, Math.PI * 2.1);
      poly(ctx, [[7, 9], [11, 3], [3, 4]]);
      circ(ctx, -11, 5, 2, true);
    },
    keen_filament(ctx) {    // needle with wound filament
      poly(ctx, [[0, -15], [2.2, 8], [0, 12], [-2.2, 8]]);
      ctx.globalAlpha *= 0.8;
      for (let i = 0; i < 4; i++) { const y = -5 + i * 4; line(ctx, [[-6, y + 1.5], [6, y - 1.5]]); }
      ctx.globalAlpha /= 0.8;
    },
    quick_coil(ctx) {       // spring coil with speed lines
      const pts = []; for (let i = 0; i <= 10; i++) pts.push([-6 + (i % 2) * 12, -12 + i * 2.4]);
      line(ctx, pts);
      ctx.globalAlpha *= 0.6; line(ctx, [[10, -8], [15, -8]]); line(ctx, [[10, 0], [16, 0]]); line(ctx, [[10, 8], [14, 8]]); ctx.globalAlpha /= 0.6;
    },
    tether_lens(ctx) {      // two nodes linked through a lens
      circ(ctx, -11, 0, 4, true); circ(ctx, 11, 0, 4, true);
      ctx.globalAlpha *= 0.6; line(ctx, [[-7, 0], [7, 0]]); ctx.globalAlpha /= 0.6;
      ctx.save(); ctx.scale(0.45, 1); circ(ctx, 0, 0, 12); ctx.restore();
    },
    cold_core(ctx) {        // snowflake in a core ring
      arc(ctx, 0, 0, 14, 0, TAU);
      for (let i = 0; i < 3; i++) { const a = (i / 3) * Math.PI; line(ctx, [[Math.cos(a) * 9, Math.sin(a) * 9], [-Math.cos(a) * 9, -Math.sin(a) * 9]]); }
      circ(ctx, 0, 0, 2.5, true);
    },
    // ---- mods: defence
    hollow_ward(ctx) {      // hollow hex shield
      hex(ctx, 0, 0, 14); ctx.stroke();
      ctx.globalAlpha *= 0.4; hex(ctx, 0, 0, 9); ctx.fill(); ctx.globalAlpha /= 0.4;
      hex(ctx, 0, 0, 4.5); ctx.stroke();
    },
    second_dawn(ctx) {      // reboot: power symbol inside a restart arrow
      arc(ctx, 0, 1, 12, -Math.PI * 0.32, Math.PI * 1.32 - 0.25);
      poly(ctx, [[8.5, -10.5], [12.5, -4], [5.5, -4.5]]);
      line(ctx, [[0, -9], [0, 1]]);
      ctx.globalAlpha *= 0.6; arc(ctx, 0, 1, 5.5, -Math.PI * 0.3, Math.PI * 1.3); ctx.globalAlpha /= 0.6;
    },
    panic_bloom(ctx) {      // emergency burst petals
      star(ctx, 0, 0, 15, 6, 8); ctx.stroke();
      ctx.fillRect(-1.3, -6, 2.6, 7.5); ctx.fillRect(-1.3, 3.5, 2.6, 2.6);
    },
    vigil_flare(ctx) {      // flare star above a small shield
      star(ctx, 0, -6, 9, 2.4, 4); ctx.fill();
      line(ctx, [[-8, 4], [8, 4], [8, 9], [0, 15], [-8, 9]], true);
    },
    graven_plate(ctx) {     // engraved armour plate with plus
      line(ctx, [[-12, -13], [12, -13], [13, 3], [0, 15], [-13, 3]], true);
      ctx.fillRect(-1.6, -8, 3.2, 14); ctx.fillRect(-7, -2.6, 14, 3.2);
    },
    root_siphon(ctx) {      // field patch: bandage plate with a plus and stitch dots
      ctx.save(); ctx.rotate(-0.5); line(ctx, [[-14, -6], [14, -6], [14, 6], [-14, 6]], true);
      ctx.fillRect(-1.6, -4.5, 3.2, 9); ctx.fillRect(-4.5, -1.6, 9, 3.2);
      for (const x0 of [-10, -7, 7, 10]) circ(ctx, x0, 0, 1.1, true);
      ctx.restore();
    },
    // ---- mods: movement
    ember_wake(ctx) {       // dash chevron leaving embers
      line(ctx, [[2, -11], [13, 0], [2, 11]]); line(ctx, [[-5, -11], [6, 0], [-5, 11]]);
      circ(ctx, -11, 0, 2.4, true); circ(ctx, -15, -5, 1.6, true); circ(ctx, -14, 6, 1.4, true);
    },
    feather_engine(ctx) {   // feather vane over a thruster
      ctx.beginPath(); ctx.moveTo(-10, 12); ctx.quadraticCurveTo(-8, -10, 12, -14); ctx.quadraticCurveTo(6, 6, -10, 12); ctx.stroke();
      line(ctx, [[-10, 12], [8, -10]]);
      for (let i = 1; i < 4; i++) line(ctx, [[-10 + i * 4.5, 12 - i * 5.5], [-6 + i * 4.5, 9 - i * 5.5 + 6]]);
      ctx.globalAlpha *= 0.6; poly(ctx, [[-12, 13], [-16, 16], [-14, 10]]); ctx.globalAlpha /= 0.6;
    },
    // ---- mods: support
    kin_lattice(ctx) {      // three linked allies
      const P = [[0, -11], [-11, 8], [11, 8]];
      ctx.globalAlpha *= 0.6; line(ctx, P, true); ctx.globalAlpha /= 0.6;
      for (const [x, y] of P) circ(ctx, x, y, 4, true);
      ctx.fillRect(-1.2, -1, 2.4, 7); ctx.fillRect(-3.5, 1.3, 7, 2.4);
    },
    echo_lure(ctx) {        // magnet pulling an echo
      ctx.lineWidth = LW * 1.6;
      ctx.beginPath(); ctx.moveTo(-9, -13); ctx.lineTo(-9, 1); ctx.arc(0, 1, 9, Math.PI, 0, true); ctx.lineTo(9, -13); ctx.stroke();
      ctx.lineWidth = LW;
      diamond(ctx, 0, -6, 4.5); ctx.fill();
    },
    steady_pulse(ctx) {     // calm heartbeat trace
      line(ctx, [[-15, 2], [-7, 2], [-4, -6], [0, 9], [3, -2], [5, 2], [15, 2]]);
      ctx.globalAlpha *= 0.45; line(ctx, [[-15, 10], [15, 10]]); line(ctx, [[-15, -10], [15, -10]]); ctx.globalAlpha /= 0.45;
    },
    flow_catalyst(ctx) {    // stacked flow chevrons rising
      for (let i = 0; i < 3; i++) { ctx.globalAlpha *= 0.45 + i * 0.27; line(ctx, [[-10, 10 - i * 9], [0, 2 - i * 9], [10, 10 - i * 9]]); ctx.globalAlpha /= 0.45 + i * 0.27; }
    },
    // ---- glitched mods
    gutvine(ctx) {          // overvolt bus: bus bar arcing a bolt, cracked
      ctx.fillRect(-14, 9, 28, 4);
      poly(ctx, [[4, -15], [-6, 0], [0, 0], [-4, 9], [8, -4], [2, -4]]);
      ctx.save(); ctx.strokeStyle = 'rgba(0,0,0,0.85)'; ctx.shadowBlur = 0; ctx.lineWidth = LW * 0.7; line(ctx, [[-10, 9], [-7, 13]]); line(ctx, [[6, 9], [9, 13]]); ctx.restore();
      ctx.globalAlpha *= 0.6; line(ctx, [[-14, -6], [-10, -3]]); line(ctx, [[14, -10], [10, -6]]); ctx.globalAlpha /= 0.6;
    },
    mirevein(ctx) {         // leaky nanites: droplet shedding a trail of nano-dots
      ctx.beginPath(); ctx.moveTo(-2, -15); ctx.quadraticCurveTo(10, 0, -2, 11); ctx.quadraticCurveTo(-14, 0, -2, -15); ctx.stroke();
      ctx.fillRect(-4, -2, 4, 4);
      circ(ctx, 8, 9, 1.8, true); circ(ctx, 12, 13, 1.4, true); circ(ctx, 6, 15, 1.1, true);
    },
    quillspine(ctx) {       // three diverging quills
      for (const a of [-0.45, 0, 0.45]) { ctx.save(); ctx.rotate(a); poly(ctx, [[0, -15], [2.2, 4], [0, 12], [-2.2, 4]]); ctx.restore(); }
    },
    driftlung(ctx) {        // unstable thrusters: twin nozzles, uneven flames
      line(ctx, [[-12, -12], [-4, -12], [-5, -2], [-11, -2]], true);
      line(ctx, [[4, -12], [12, -12], [11, -2], [5, -2]], true);
      poly(ctx, [[-11, 0], [-5, 0], [-8, 15]]);
      poly(ctx, [[5, 0], [11, 0], [8, 7]]);
    },
    coinmaw(ctx) {          // jaws around an echo coin
      line(ctx, [[-14, -4], [-10, -12], [-5, -6], [0, -13], [5, -6], [10, -12], [14, -4]]);
      line(ctx, [[-14, 4], [-10, 12], [-5, 6], [0, 13], [5, 6], [10, 12], [14, 4]]);
      diamond(ctx, 0, 0, 5); ctx.fill();
    },
    leechroot(ctx) {        // siphon bug: beetle with a feeding drip
      ctx.beginPath(); ctx.ellipse(0, 1, 7, 10, 0, 0, TAU); ctx.fill();
      ctx.save(); ctx.strokeStyle = 'rgba(0,0,0,0.8)'; ctx.shadowBlur = 0; ctx.lineWidth = 1.4; line(ctx, [[0, -8], [0, 11]]); ctx.restore();
      circ(ctx, 0, -11, 3.5, true);
      for (const y0 of [-4, 1, 6]) { line(ctx, [[-7, y0], [-13, y0 - 3]]); line(ctx, [[7, y0], [13, y0 - 3]]); }
      line(ctx, [[-2, -14], [-5, -17]]); line(ctx, [[2, -14], [5, -17]]);
    },
    hotblood(ctx) {         // flame over a heat bar
      ctx.beginPath(); ctx.moveTo(0, -15); ctx.quadraticCurveTo(10, -3, 6, 6); ctx.quadraticCurveTo(3, 11, 0, 11); ctx.quadraticCurveTo(-8, 10, -7, 2); ctx.quadraticCurveTo(-6, -4, -2, -6); ctx.quadraticCurveTo(-2, -1, 1, 0); ctx.quadraticCurveTo(3, -7, 0, -15); ctx.fill();
      ctx.fillRect(-12, 13, 24, 2.4);
    },
    thornskin(ctx) {        // spiked shell
      star(ctx, 0, 0, 15, 9, 10); ctx.stroke();
      circ(ctx, 0, 0, 4, true);
    },
    paleglow(ctx) {         // arrow piercing two plates
      ctx.globalAlpha *= 0.55; ctx.fillRect(-7, -12, 3, 24); ctx.fillRect(3, -12, 3, 24); ctx.globalAlpha /= 0.55;
      line(ctx, [[-15, 0], [12, 0]]); poly(ctx, [[15, 0], [9, -4.5], [9, 4.5]]);
    },
    hushmoth(ctx) {         // corrupt tempo: metronome with a skipping arm
      line(ctx, [[-11, 14], [-5, -13], [5, -13], [11, 14]], true);
      line(ctx, [[0, 9], [9, -11]]);
      ctx.fillRect(3, -6, 5, 3);
      ctx.globalAlpha *= 0.5; line(ctx, [[0, 9], [-8, -10]]); ctx.globalAlpha /= 0.5;
    },
    // ---- newer mods
    dash_blade(ctx) {       // edge on a dash vector
      poly(ctx, [[14, -12], [-8, 6], [-12, 2]]);
      ctx.globalAlpha *= 0.55; line(ctx, [[-14, 10], [-4, 10]]); line(ctx, [[-11, 14], [2, 14]]); ctx.globalAlpha /= 0.55;
    },
    overclock_sync(ctx) {   // gauge pinned in the hot zone
      arc(ctx, 0, 5, 13, Math.PI, TAU);
      ctx.save(); ctx.lineWidth = LW * 2; arc(ctx, 0, 5, 13, Math.PI * 1.72, TAU); ctx.restore();
      line(ctx, [[0, 5], [9, -4]]); circ(ctx, 0, 5, 2.5, true);
      line(ctx, [[-12, 11], [12, 11]]);
    },
    kinetic_edge(ctx) {     // fan of five blades
      for (let i = 0; i < 5; i++) { const a = -Math.PI / 2 + (i - 2) * 0.42; ctx.save(); ctx.rotate(a + Math.PI / 2); poly(ctx, [[0, -15], [2.2, -6], [0, -3], [-2.2, -6]]); ctx.restore(); }
      arc(ctx, 0, 0, 5, Math.PI * 1.05, Math.PI * 1.95); circ(ctx, 0, 4, 2.5, true);
    },
    alt_recycler(ctx) {     // two chasing arrows
      arc(ctx, 0, 0, 11, -Math.PI * 0.95, -Math.PI * 0.1); arc(ctx, 0, 0, 11, Math.PI * 0.05, Math.PI * 0.9);
      poly(ctx, [[11.5, 2], [6, -3], [14, -5]]); poly(ctx, [[-11.5, -2], [-6, 3], [-14, 5]]);
      circ(ctx, 0, 0, 2.6, true);
    },
    heat_vent(ctx) {        // grille with rising heat
      for (let i = 0; i < 3; i++) ctx.fillRect(-12, 3 + i * 4.5, 24, 2.4);
      for (const x0 of [-7, 0, 7]) { ctx.beginPath(); ctx.moveTo(x0, 0); ctx.quadraticCurveTo(x0 + 3, -5, x0, -9); ctx.quadraticCurveTo(x0 - 3, -12, x0, -15); ctx.stroke(); }
    },
    orbit_drone(ctx) {      // drone on an orbit
      ctx.save(); ctx.scale(1, 0.45); arc(ctx, 0, 0, 14, 0, TAU); ctx.restore();
      circ(ctx, 0, 0, 3.5, true);
      ctx.fillRect(7, -12, 9, 6); line(ctx, [[11.5, -6], [11.5, -2]]);
    },
    berserk_kernel(ctx) {   // cracked heart chip with surge arrow
      ctx.beginPath(); ctx.moveTo(0, 12); ctx.bezierCurveTo(-16, 1, -10, -13, 0, -5); ctx.bezierCurveTo(10, -13, 16, 1, 0, 12); ctx.stroke();
      ctx.save(); ctx.beginPath(); ctx.rect(-16, 0, 32, 14); ctx.clip(); ctx.beginPath(); ctx.moveTo(0, 12); ctx.bezierCurveTo(-16, 1, -10, -13, 0, -5); ctx.bezierCurveTo(10, -13, 16, 1, 0, 12); ctx.fill(); ctx.restore();
      line(ctx, [[0, -5], [-2, 0], [2, 3], [0, 7]]);
      poly(ctx, [[12, -15], [16, -9], [8, -9]]);
    },
    blink_drive(ctx) {      // afterimages along a blink
      ctx.save(); ctx.globalAlpha *= 0.3; circ(ctx, -10, 4, 5, true); ctx.globalAlpha /= 0.3 / 0.6; circ(ctx, -3, 1, 5, true); ctx.restore();
      circ(ctx, 5, -2, 5.5, true);
      line(ctx, [[10, -9], [14, -13]]); poly(ctx, [[15, -14], [9, -14], [15, -8]]);
    },
    echo_furnace(ctx) {     // echo burning in a furnace mouth
      line(ctx, [[-13, 14], [-13, -3], [-7, -9], [7, -9], [13, -3], [13, 14]]);
      diamond(ctx, 0, 3, 7); ctx.fill();
      for (const x0 of [-8, 8]) line(ctx, [[x0, 8], [x0, 14]]);
    },
    rogue_daemon(ctx) {     // horned daemon process
      poly(ctx, [[-11, -6], [-15, -15], [-6, -9]]); poly(ctx, [[11, -6], [15, -15], [6, -9]]);
      line(ctx, [[-11, -8], [11, -8], [9, 9], [0, 14], [-9, 9]], true);
      ctx.fillRect(-7, -3, 4, 3); ctx.fillRect(3, -3, 4, 3);
      line(ctx, [[-4, 6], [4, 6]]);
    },
    ghost_frame(ctx) {      // half-present frame: hits pass through
      ctx.beginPath(); ctx.moveTo(-10, 13); ctx.lineTo(-10, -3); ctx.arc(0, -3, 10, Math.PI, 0); ctx.lineTo(10, 13);
      for (let i = 0; i < 4; i++) ctx.lineTo(10 - (i + 0.5) * 5, i % 2 ? 13 : 9);
      ctx.lineTo(-10, 13); ctx.stroke();
      ctx.save(); ctx.setLineDash([2, 3]); line(ctx, [[-15, 2], [15, 2]]); ctx.restore();
      ctx.fillRect(-5, -5, 3, 4); ctx.fillRect(2, -5, 3, 4);
    },
    // ---- consumables (drawn inside a capsule, ±11)
    mending_vial(ctx) { ctx.fillRect(-2, -9, 4, 18); ctx.fillRect(-9, -2, 18, 4); },
    phase_shard(ctx) {
      ctx.globalAlpha *= 0.4; poly(ctx, [[-1, -11], [5, -3], [1, 11], [-5, 1]]); ctx.globalAlpha /= 0.4;
      poly(ctx, [[2, -11], [8, -3], [4, 11], [-2, 1]]);
    },
    hush_charge(ctx) { circ(ctx, 0, 0, 3, true); arc(ctx, 0, 0, 7, 0, TAU); ctx.globalAlpha *= 0.5; arc(ctx, 0, 0, 11, 0, TAU); ctx.globalAlpha /= 0.5; },
    fury_draught(ctx) { poly(ctx, [[0, -11], [8, -1], [3, -1], [3, 10], [-3, 10], [-3, -1], [-8, -1]]); },
    lodestone(ctx) { ctx.lineWidth = LW * 1.5; ctx.beginPath(); ctx.moveTo(-7, -10); ctx.lineTo(-7, 1); ctx.arc(0, 1, 7, Math.PI, 0, true); ctx.lineTo(7, -10); ctx.stroke(); ctx.lineWidth = LW; },
    swarm_jar(ctx) { for (let i = 0; i < 7; i++) { const a = i * 2.4, r = 2 + i * 1.3; circ(ctx, Math.cos(a) * r, Math.sin(a) * r, 1.8 - i * 0.12, true); } },
    jumper_cables(ctx) {    // two clamps on one cable, a spark between them
      ctx.lineWidth = LW * 1.1; ctx.beginPath(); ctx.moveTo(-6, -2); ctx.bezierCurveTo(-7, 13, 7, 13, 6, -2); ctx.stroke(); ctx.lineWidth = LW;
      for (const s of [-1, 1]) { poly(ctx, [[s * 6 - 2.6, -2], [s * 6 + 2.6, -2], [s * 6 + 3.4, -8], [s * 6 + 0.9, -10.5], [s * 6 + 0.9, -6], [s * 6 - 0.9, -6], [s * 6 - 0.9, -10.5], [s * 6 - 3.4, -8]]); }
      poly(ctx, [[1.2, -5], [-2.2, 1.2], [-0.2, 1.2], [-1.2, 6], [2.2, 0], [0.2, 0]]);
    },
    oil_can(ctx) {          // long-spouted can with a drop
      poly(ctx, [[-8, 0], [3, 0], [5, 10], [-10, 10]]); line(ctx, [[1, 0], [9, -9]]); line(ctx, [[-5, 0], [-5, -4], [0, -4], [0, 0]]);
      ctx.beginPath(); ctx.moveTo(9.5, -6.5); ctx.quadraticCurveTo(12.5, -1.5, 9.5, -0.8); ctx.quadraticCurveTo(6.8, -1.5, 9.5, -6.5); ctx.fill();
    },
  };
  // fallback picture for unknown ids: a hashed 3×3 die pattern
  function defaultGlyph(ctx, id) {
    const h = strHash(String(id));
    ctx.globalAlpha *= 0.35; ctx.strokeRect(-12, -12, 24, 24); ctx.globalAlpha /= 0.35;
    for (let i = 0; i < 9; i++) {
      if (((h >> i) & 1) || i === 4) ctx.fillRect(-10 + (i % 3) * 7.5, -10 + Math.floor(i / 3) * 7.5, 5, 5);
    }
  }

  // ------------------------------------------------------------------ frames
  function chamferPath(ctx, x, y, w, h, c) {
    ctx.beginPath();
    ctx.moveTo(x + c, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w, y + h - c); ctx.lineTo(x + w - c, y + h); ctx.lineTo(x, y + h); ctx.lineTo(x, y + c); ctx.closePath();
  }
  // broken silhouette for glitched hardware: bitten corner + jagged right edge
  function brokenPath(ctx) {
    ctx.beginPath();
    ctx.moveTo(-17, -25); ctx.lineTo(8, -25); ctx.lineTo(12, -21); ctx.lineTo(16, -25); ctx.lineTo(25, -25);
    ctx.lineTo(25, -6); ctx.lineTo(21, -3); ctx.lineTo(26, 2); ctx.lineTo(25, 16);
    ctx.lineTo(16, 25); ctx.lineTo(-25, 25); ctx.lineTo(-25, -9); ctx.lineTo(-21, -12); ctx.lineTo(-25, -15); ctx.lineTo(-25, -17);
    ctx.closePath();
  }
  function modFrame(ctx, P, glitched, mono) {
    if (glitched) brokenPath(ctx); else chamferPath(ctx, -25, -25, 50, 50, 9);
    if (!mono) {
      const g = ctx.createLinearGradient(0, -25, 0, 25);
      g.addColorStop(0, P.fill1); g.addColorStop(1, P.fill2);
      ctx.fillStyle = g; ctx.fill();
    }
    ctx.strokeStyle = P.edge; ctx.lineWidth = Math.max(2, LW * 0.9); ctx.stroke();
    // pins
    ctx.fillStyle = P.edge;
    for (let i = 0; i < 3; i++) { ctx.fillRect(-29.5, -11 + i * 10, 4.5, 3); ctx.fillRect(25, -11 + i * 10, 4.5, 3); }
    for (let i = 0; i < 2; i++) { ctx.fillRect(-6 + i * 10, 25, 3, 4); }
    // traces
    ctx.strokeStyle = mono ? P.trace : A(P.trace, 0.45); ctx.lineWidth = Math.max(1.2, LW * 0.5);
    ctx.beginPath();
    ctx.moveTo(-25, -9.5); ctx.lineTo(-20, -9.5); ctx.lineTo(-17, -13);
    ctx.moveTo(-25, 10.5); ctx.lineTo(-19, 10.5); ctx.lineTo(-16, 15);
    ctx.moveTo(25, -9.5); ctx.lineTo(20, -9.5); ctx.lineTo(17, -14);
    ctx.moveTo(25, 10.5); ctx.lineTo(19, 10.5); ctx.lineTo(16, 16);
    ctx.stroke();
    // inner die
    chamferPath(ctx, -18, -18, 36, 36, 6);
    if (!mono) { ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.fill(); }
    ctx.strokeStyle = mono ? P.edge : A(P.edge, 0.3); ctx.lineWidth = 1; ctx.stroke();
    // screw dots
    ctx.fillStyle = mono ? P.edge : A(P.edge, 0.7);
    ctx.fillRect(19, -21, 2.5, 2.5); ctx.fillRect(-21.5, 18.5, 2.5, 2.5);
  }
  function capsuleFrame(ctx, P, mono) {
    const r = 13;
    ctx.beginPath();
    ctx.moveTo(-r, -14); ctx.arc(0, -14, r, Math.PI, 0); ctx.lineTo(r, 14); ctx.arc(0, 14, r, 0, Math.PI); ctx.closePath();
    if (!mono) {
      const g = ctx.createLinearGradient(-r, 0, r, 0);
      g.addColorStop(0, P.fill2); g.addColorStop(0.45, P.fill1); g.addColorStop(1, P.fill2);
      ctx.fillStyle = g; ctx.fill();
    }
    ctx.strokeStyle = P.edge; ctx.lineWidth = Math.max(2, LW * 0.9); ctx.stroke();
    ctx.fillStyle = P.edge;
    ctx.fillRect(-r, -17, r * 2, 3); ctx.fillRect(-r, 15, r * 2, 3);
    ctx.fillRect(-4, -30, 8, 4);
    if (!mono) { ctx.fillStyle = 'rgba(255,255,255,0.12)'; ctx.fillRect(-r + 3, -12, 3, 24); }
  }

  // draw frame + glyph, all in unit space
  function drawCore(ctx, id, kind, P, glitched, mono, glow) {
    const cons = kind === 'consumable';
    if (cons) capsuleFrame(ctx, P, mono); else modFrame(ctx, P, glitched, mono);
    ctx.save();
    if (cons) ctx.scale(0.85, 0.85);
    else ctx.scale(0.92, 0.92);
    ctx.strokeStyle = P.glyph; ctx.fillStyle = P.glyph;
    ctx.lineWidth = LW; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    if (glow && !mono) { ctx.shadowColor = P.edge; ctx.shadowBlur = glow; }
    const f = GLYPH[id];
    try { f ? f(ctx) : defaultGlyph(ctx, id); } catch (e) { defaultGlyph(ctx, id); }
    ctx.restore();
  }

  function modIcon(ctx, x, y, size, id, opts) {
    opts = opts || {};
    const t = typeof opts.t === 'number' ? opts.t : 0;
    const kind = kindOf(id, opts);
    const glitched = !opts.locked && (opts.glitched != null ? !!opts.glitched : kind === 'graft');
    const P = palette(id, kind, glitched, opts.locked);
    const k = size / 64;
    LW = Math.max(2.4, 1.1 / k);
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(k, k);
    const glow = size >= 28 ? 6 * Math.min(2, size / 48) : 0;
    if (!glitched) {
      drawCore(ctx, id, kind, P, false, false, glow);
      if (opts.locked) {
        ctx.fillStyle = 'rgba(4,6,10,0.55)';
        chamferPath(ctx, -25, -25, 50, 50, 9); ctx.fill();
        ctx.strokeStyle = '#c9d6e3'; ctx.fillStyle = '#c9d6e3'; ctx.lineWidth = Math.max(2.4, LW);
        ctx.fillRect(-7, -2, 14, 11); arc(ctx, 0, -3, 5, Math.PI, TAU);
      }
    } else {
      const seed = Math.floor(t * 9);
      const burst = hash(seed * 1.7) > 0.72;            // occasional strong twitch
      const d = (burst ? 3.5 : 1.6) + Math.sin(t * 23) * 0.6;
      // RGB split ghosts
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha *= 0.55;
      ctx.save(); ctx.translate(-d, 0); drawCore(ctx, id, kind, { edge: '#ff2a6d', glyph: '#ff2a6d', trace: '#ff2a6d' }, true, true, 0); ctx.restore();
      ctx.save(); ctx.translate(d, 0.5); drawCore(ctx, id, kind, { edge: '#22e6ff', glyph: '#22e6ff', trace: '#22e6ff' }, true, true, 0); ctx.restore();
      ctx.restore();
      drawCore(ctx, id, kind, P, true, false, glow);
      // misaligned slices
      const nSl = burst ? 3 : 2;
      for (let i = 0; i < nSl; i++) {
        const sy = -26 + hash(seed * 3.1 + i * 7.3) * 46, sh = 3 + hash(seed + i * 5.7) * 6;
        const dx = (hash(seed * 2.3 + i) - 0.5) * (burst ? 16 : 7);
        ctx.save();
        ctx.beginPath(); ctx.rect(-32, sy, 64, sh); ctx.clip();
        ctx.fillStyle = '#07040c'; ctx.fillRect(-32, sy, 64, sh);
        ctx.translate(dx, 0);
        drawCore(ctx, id, kind, P, true, false, 0);
        ctx.restore();
      }
      // scan tearing
      ctx.fillStyle = 'rgba(200,255,60,0.12)';
      for (let yy = -24; yy < 26; yy += 4) ctx.fillRect(-25, yy + ((t * 20) % 4), 50, 1);
      // dead pixels
      for (let i = 0; i < 5; i++) {
        const px = -22 + hash(i * 13.1 + 2) * 44, py = -22 + hash(i * 7.7 + 9) * 44;
        const on = hash(seed * 0.5 + i) > 0.35;
        if (!on) continue;
        ctx.fillStyle = i % 3 === 0 ? '#000' : i % 3 === 1 ? '#c8ff3c' : '#ff3df0';
        ctx.fillRect(Math.round(px), Math.round(py), 3, 3);
      }
    }
    ctx.restore();
  }

  // ------------------------------------------------------------------ world pedestal (3/4 view)
  function glowSpr(ctx, col, x, y, r, a) {
    if (!G.glow || r <= 0) return;
    const s = G.glow(col, r);
    if (!s) return;
    ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha *= a;
    ctx.drawImage(s, x - 3 * r, y - 3 * r, 6 * r, 6 * r);
    ctx.restore();
  }
  function plinth(ctx, x, y, rx, col, t, near, malign, glitched) {
    const ry = rx * 0.38;
    // shadow
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.beginPath(); ctx.ellipse(x, y + 7, rx + 6, ry + 3, 0, 0, TAU); ctx.fill();
    // side band
    const top = y - 6, bot = y + 3;
    const sg = ctx.createLinearGradient(x - rx, 0, x + rx, 0);
    sg.addColorStop(0, '#0b1018'); sg.addColorStop(0.45, '#1c2633'); sg.addColorStop(1, '#090d14');
    ctx.fillStyle = sg;
    ctx.beginPath(); ctx.ellipse(x, bot, rx, ry, 0, 0, Math.PI); ctx.lineTo(x - rx, top); ctx.ellipse(x, top, rx, ry, 0, Math.PI, 0, true); ctx.closePath(); ctx.fill();
    // vents on the side
    ctx.fillStyle = A(col, 0.55);
    for (let i = -2; i <= 2; i++) ctx.fillRect(x + i * rx * 0.32 - 1.5, y - 1, 3, 2);
    // top plate
    ctx.fillStyle = '#243142';
    ctx.beginPath(); ctx.ellipse(x, top, rx, ry, 0, 0, TAU); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.18)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.ellipse(x, top, rx, ry, 0, Math.PI, TAU); ctx.stroke();
    // emitter ring
    const pulse = 0.6 + 0.4 * Math.sin(t * 3);
    ctx.strokeStyle = A(col, (near ? 0.95 : 0.6) * (glitched ? (hash(Math.floor(t * 14)) > 0.2 ? 1 : 0.2) : 1));
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.ellipse(x, top, rx * 0.62, ry * 0.62, 0, 0, TAU); ctx.stroke();
    ctx.fillStyle = A(col, 0.35 * pulse);
    ctx.beginPath(); ctx.ellipse(x, top, rx * 0.4, ry * 0.4, 0, 0, TAU); ctx.fill();
    // ground ring: interaction / corruption marker
    if (near || malign) {
      const rc = malign ? '#ff3b6b' : col;
      ctx.save();
      ctx.strokeStyle = A(rc, near ? 0.7 : 0.45);
      ctx.lineWidth = 1.5;
      ctx.setLineDash(malign ? [4, 4] : [10, 6]);
      ctx.lineDashOffset = -t * 20;
      ctx.beginPath(); ctx.ellipse(x, y + 6, rx + 12, ry + 6, 0, 0, TAU); ctx.stroke();
      ctx.restore();
    }
  }
  function beam(ctx, x, yTop, yBot, wTop, wBot, col, a, broken, t) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const g = ctx.createLinearGradient(0, yBot, 0, yTop);
    g.addColorStop(0, A(col, 0.32 * a)); g.addColorStop(1, A(col, 0));
    ctx.fillStyle = g;
    if (!broken) {
      ctx.beginPath(); ctx.moveTo(x - wBot, yBot); ctx.lineTo(x + wBot, yBot); ctx.lineTo(x + wTop, yTop); ctx.lineTo(x - wTop, yTop); ctx.closePath(); ctx.fill();
    } else {
      const seg = 5;
      for (let i = 0; i < seg; i++) {
        if (hash(Math.floor(t * 12) + i * 3.3) < 0.25) continue;
        const f0 = i / seg, f1 = (i + 0.7) / seg;
        const y0 = yBot + (yTop - yBot) * f0, y1 = yBot + (yTop - yBot) * f1;
        const w0 = wBot + (wTop - wBot) * f0, w1 = wBot + (wTop - wBot) * f1;
        const dx = (hash(i * 9.1 + Math.floor(t * 8)) - 0.5) * 6;
        ctx.beginPath(); ctx.moveTo(x - w0 + dx, y0); ctx.lineTo(x + w0 + dx, y0); ctx.lineTo(x + w1 + dx, y1); ctx.lineTo(x - w1 + dx, y1); ctx.closePath(); ctx.fill();
      }
    }
    ctx.restore();
  }
  function drawModPedestal(ctx, it, t, near) {
    t = t || 0;
    const id = it.id;
    const kind = it.kind === 'graft' ? 'graft' : it.kind === 'consumable' ? 'consumable' : 'relic';
    const glitched = kind === 'graft';
    const P = palette(id, kind, glitched, false);
    const col = glitched ? GLITCH.edge : P.edge;
    const x = it.x, y = it.y;
    const ph = (strHash(String(id)) % 100) / 16;
    ctx.save();
    plinth(ctx, x, y, kind === 'consumable' ? 15 : 19, col, t, near, it.malign, glitched);
    const bob = Math.sin(t * 2 + ph) * 2.5;
    const my = y - 34 + bob;
    beam(ctx, x, my + 4, y - 7, 11, 7, col, near ? 1.3 : 1, glitched, t);
    glowSpr(ctx, glitched ? GLITCH.trace : col, x, my, 12, (near ? 0.55 : 0.35) * (glitched ? 0.8 + 0.4 * hash(Math.floor(t * 10)) : 1));
    // slow turn: squash horizontally, flip shading on the back face
    // gentle turntable sway (never edge-on, so the icon always reads)
    const ang = Math.sin(t * 0.9 + ph) * 0.85;
    const turn = Math.cos(ang);
    const sx = turn;
    let flick = 1;
    if (glitched) flick = hash(Math.floor(t * 16) + 3.3) > 0.12 ? 1 : 0.25;
    ctx.save();
    ctx.globalAlpha *= flick;
    ctx.translate(x + (glitched && hash(Math.floor(t * 7)) > 0.85 ? 3 : 0), my);
    ctx.scale(sx, 1);
    const size = kind === 'consumable' ? 24 : 28;
    modIcon(ctx, 0, 0, size, id, { kind, glitched, t });
    ctx.restore();
    // module thickness: a lit side edge on the turning side
    const ew = (1 - sx) * 7;
    if (ew > 0.6) {
      const ex = ang > 0 ? x + (size / 2) * sx * 0.82 : x - (size / 2) * sx * 0.82 - ew;
      ctx.fillStyle = A(col, 0.55 * flick);
      ctx.fillRect(ex, my - size * 0.36, ew, size * 0.72);
    }
    // broken fragments shed by glitched hardware
    if (glitched) {
      for (let i = 0; i < 7; i++) {
        const life = (t * 0.6 + hash(i * 4.7)) % 1;
        const a0 = hash(i * 2.9) * TAU;
        const fx = x + Math.cos(a0) * (10 + life * 18), fy = my + Math.sin(a0) * 8 - life * 22;
        const s = 1.5 + hash(i * 6.1) * 2.5;
        ctx.fillStyle = A(i % 3 === 0 ? GLITCH.glyph : i % 3 === 1 ? GLITCH.trace : GLITCH.edge, (1 - life) * 0.9);
        ctx.fillRect(Math.round(fx), Math.round(fy), s, s);
      }
    } else {
      // tidy orbiting sparks
      for (let i = 0; i < 3; i++) {
        const a = t * 1.6 + (i * TAU) / 3;
        const ox = Math.cos(a) * 18, oy = Math.sin(a) * 5;
        ctx.fillStyle = A(col, oy > 0 ? 0.9 : 0.35);
        ctx.fillRect(x + ox - 1, my + 8 + oy - 1, 2, 2);
      }
    }
    if (near) {
      // floating chevron over the item
      const cy = my - 24 + Math.sin(t * 5) * 2;
      ctx.fillStyle = glitched ? GLITCH.glyph : '#ffffff';
      ctx.beginPath(); ctx.moveTo(x - 5, cy - 3); ctx.lineTo(x + 5, cy - 3); ctx.lineTo(x, cy + 2); ctx.closePath(); ctx.fill();
    }
    ctx.restore();
  }

  // ------------------------------------------------------------------ Mod Shop vendor
  const VENDOR_STOCK = ['keen_filament', 'hollow_ward', 'feather_engine'];
  function drawVendor(ctx, x, y, t, near) {
    t = t || 0;
    const cyan = '#7ff7ff', gold = '#ffd36b';
    ctx.save();
    // shadow
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.beginPath(); ctx.ellipse(x, y + 4, 52, 12, 0, 0, TAU); ctx.fill();

    // --- robot shopkeeper (behind the counter)
    const bob = Math.sin(t * 2.2) * 1.5;
    const lean = near ? -2 : 0;
    const rx = x - 6, ry = y - 30 + bob;
    // hover glow under torso
    glowSpr(ctx, cyan, rx, y - 26, 10, 0.25);
    // torso
    ctx.fillStyle = '#1f2a38';
    ctx.beginPath(); ctx.moveTo(rx - 15, ry); ctx.lineTo(rx - 12, ry - 18); ctx.lineTo(rx + 12, ry - 18); ctx.lineTo(rx + 15, ry); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#2c3a4c'; ctx.fillRect(rx - 10, ry - 16, 20, 4);
    ctx.fillStyle = A(gold, 0.85); ctx.fillRect(rx - 3, ry - 10, 6, 6);              // chest echo light
    ctx.fillStyle = '#ffffff'; ctx.fillRect(rx - 1, ry - 8, 2, 2);
    // neck + head (monitor)
    const hx = rx + lean, hy = ry - 22 + Math.sin(t * 2.2 + 0.6) * 0.8;
    ctx.fillStyle = '#121a24'; ctx.fillRect(rx - 3, ry - 22, 6, 5);
    ctx.fillStyle = '#2a3747';
    ctx.beginPath(); ctx.roundRect ? ctx.roundRect(hx - 15, hy - 20, 30, 20, 4) : ctx.rect(hx - 15, hy - 20, 30, 20); ctx.fill();
    ctx.fillStyle = '#071017';
    ctx.fillRect(hx - 12, hy - 17, 24, 14);
    // face
    const blink = (t % 3.4) < 0.12;
    ctx.fillStyle = cyan;
    ctx.save(); ctx.shadowColor = cyan; ctx.shadowBlur = 6;
    if (near) {
      ctx.strokeStyle = cyan; ctx.lineWidth = 1.6;
      for (const ex of [-5, 5]) { ctx.beginPath(); ctx.moveTo(hx + ex - 3, hy - 9); ctx.lineTo(hx + ex, hy - 12); ctx.lineTo(hx + ex + 3, hy - 9); ctx.stroke(); }
      ctx.fillRect(hx - 3, hy - 6, 6, 1.5);
    } else if (blink) {
      ctx.fillRect(hx - 7, hy - 10, 5, 1.5); ctx.fillRect(hx + 2, hy - 10, 5, 1.5);
    } else {
      const look = Math.sin(t * 0.7) * 1.5;
      ctx.fillRect(hx - 7 + look, hy - 13, 4, 5); ctx.fillRect(hx + 3 + look, hy - 13, 4, 5);
    }
    ctx.restore();
    // scan line on the face screen
    ctx.fillStyle = 'rgba(127,247,255,0.12)'; ctx.fillRect(hx - 12, hy - 17 + ((t * 10) % 14), 24, 1);
    // ear bolts + antenna with blinking tip
    ctx.fillStyle = '#3b4b5f'; ctx.fillRect(hx - 17, hy - 13, 3, 6); ctx.fillRect(hx + 14, hy - 13, 3, 6);
    ctx.strokeStyle = '#3b4b5f'; ctx.lineWidth = 1.5;
    const sway = Math.sin(t * 3) * 2;
    ctx.beginPath(); ctx.moveTo(hx + 8, hy - 20); ctx.quadraticCurveTo(hx + 9, hy - 25, hx + 10 + sway, hy - 28); ctx.stroke();
    const tip = (t % 1.2) < 0.6;
    ctx.fillStyle = tip ? gold : '#6a5a30';
    ctx.beginPath(); ctx.arc(hx + 10 + sway, hy - 29, 2, 0, TAU); ctx.fill();
    if (tip) glowSpr(ctx, gold, hx + 10 + sway, hy - 29, 3, 0.6);
    // arms: left rests on the counter, right polishes (or waves when near)
    ctx.strokeStyle = '#3b4b5f'; ctx.lineWidth = 3.5; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(rx - 13, ry - 14); ctx.lineTo(rx - 20, ry - 4); ctx.lineTo(rx - 14, y - 26); ctx.stroke();
    let ax, ay;
    if (near) { ax = rx + 24; ay = ry - 26 + Math.sin(t * 9) * 4; }
    else { const pa = t * 4; ax = rx + 22 + Math.cos(pa) * 5; ay = y - 28 + Math.sin(pa) * 2; }
    ctx.beginPath(); ctx.moveTo(rx + 13, ry - 14); ctx.lineTo(rx + 20, near ? ry - 18 : ry - 6); ctx.lineTo(ax, ay); ctx.stroke();
    ctx.fillStyle = near ? '#5a6b80' : A(gold, 0.8);                                  // cloth or open hand
    ctx.fillRect(ax - 3, ay - 2.5, 6, 5);

    // --- counter
    const cw = 90, ch = 24, cx0 = x - cw / 2, ctop = y - ch;
    // top surface (3/4 view)
    ctx.fillStyle = '#2b3849';
    ctx.beginPath(); ctx.moveTo(cx0 + 4, ctop - 6); ctx.lineTo(cx0 + cw - 4, ctop - 6); ctx.lineTo(cx0 + cw, ctop); ctx.lineTo(cx0, ctop); ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.15)'; ctx.fillRect(cx0 + 4, ctop - 6, cw - 8, 1);
    // stock on display, in holo slots
    VENDOR_STOCK.forEach((id, i) => {
      const sx = cx0 + 22 + i * 23, sy = ctop - 13 + Math.sin(t * 2 + i) * 1;
      ctx.fillStyle = A(cyan, 0.25);
      ctx.beginPath(); ctx.ellipse(sx, ctop - 3, 7, 2, 0, 0, TAU); ctx.fill();
      modIcon(ctx, sx, sy, 13, id, { t });
    });
    // front face
    const fg = ctx.createLinearGradient(0, ctop, 0, y);
    fg.addColorStop(0, '#1a2431'); fg.addColorStop(1, '#0c121a');
    ctx.fillStyle = fg;
    ctx.fillRect(cx0, ctop, cw, ch);
    ctx.fillStyle = A(gold, 0.9); ctx.fillRect(cx0, ctop, cw, 2);
    ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.fillRect(cx0, y - 3, cw, 3);
    // sign panel
    const flick = hash(Math.floor(t * 6)) > 0.06 ? 1 : 0.4;
    ctx.fillStyle = '#05080d'; ctx.fillRect(cx0 + 8, ctop + 5, cw - 16, 14);
    ctx.save();
    ctx.globalAlpha *= flick;
    ctx.font = `700 11px "Rajdhani", "Segoe UI", system-ui, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    if ('letterSpacing' in ctx) ctx.letterSpacing = '2px';
    ctx.shadowColor = gold; ctx.shadowBlur = near ? 10 : 6;
    ctx.fillStyle = '#ffe7a6';
    const label = ((G.TERMS && G.TERMS.shop) || 'Mod Shop').toUpperCase();
    ctx.fillText(label, x + 1, ctop + 12.5);
    ctx.restore();
    // side lights
    for (const sx of [cx0 + 3, cx0 + cw - 5]) { ctx.fillStyle = A(cyan, 0.5 + 0.5 * Math.sin(t * 4 + sx)); ctx.fillRect(sx, ctop + 6, 2, 12); }
    // speech pip when near
    if (near) {
      const bx = hx + 22, by = hy - 30;
      ctx.fillStyle = 'rgba(6,10,16,0.9)'; ctx.strokeStyle = gold; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(bx + 30, by); ctx.lineTo(bx + 30, by + 14); ctx.lineTo(bx + 6, by + 14); ctx.lineTo(bx - 2, by + 19); ctx.lineTo(bx + 1, by + 14); ctx.lineTo(bx, by + 14); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = gold;
      ctx.beginPath(); ctx.moveTo(bx + 15, by + 2.5); ctx.lineTo(bx + 19, by + 7); ctx.lineTo(bx + 15, by + 11.5); ctx.lineTo(bx + 11, by + 7); ctx.closePath(); ctx.fill();
    }
    ctx.restore();
  }

  G.art.modIcon = modIcon;
  G.art.modRole = modRole;
  G.art.modRoleColor = (id) => ROLE_COL[modRole(id)];
  G.art.drawModPedestal = drawModPedestal;
  G.art.drawVendor = drawVendor;
})();
