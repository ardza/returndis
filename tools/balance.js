// Balance table. Bots of three skill levels play whole careers (loop after loop, upgrades kept) through the real controls, with
// NO healing and NO extra damage. The numbers go into shots/balance/<tag>.jsonl, so many short runs add up to one table.
//
//   node tools/balance.js play skill=weak|ok|good coop=0|1 [id=1] [loops=10] [secs=50] [tag=now] [patch=file.json]
//        plays career number <id>; call it again to carry on where it stopped (also in the middle of a loop)
//   node tools/balance.js table <tag> [<tag2>]           one table per skill, two tags side by side
//   node tools/balance.js items [secs=50] [tag=now] [kind=relic|graft|consumable] [floor=1] [only=id,id]   what is each Mod worth? the same rooms with and without it
//   node tools/balance.js worth <tag>                    table of those
//
// patch=file.json tries out changes to other files without touching them: [["src/core.js", "old text", "new text"], ...]
//
// They read the shapes bosses paint on the floor (arcs, lines, landing spots, rings) with the same delay, and miss some.
// The bots notice a bullet only some time after it was fired, overlook some altogether, misjudge curving ones, and don't shoot all the time:
//   weak = a new player: 0.35 s late, overlooks a third, fires 70% of the time, never dashes, hardly uses alt-fire, blade and gadgets
//   ok   = 0.24 s, overlooks 15%, fires 85%, dashes, uses gadgets when hurt, sometimes overclocks
//   good = 0.17 s, overlooks 4%, fires 95%, overclocks, cuts bullets, uses gadgets well
// These levels are guesses about people. Trust the differences between two tables more than any single number.
// Between fights they jump to where they want to go, and the walk (at running speed), 2 s per room and 4 s per item card are added to the clock.
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..'), DIR = path.join(ROOT, 'shots/balance'), mode = process.argv[2] || 'help';
const opt = Object.fromEntries(process.argv.slice(3).filter(a => a.includes('=')).map(a => a.split(/=(.*)/s).slice(0, 2))), plain = process.argv.slice(3).filter(a => !a.includes('='));
const secs = +(opt.secs || 50), tag = opt.tag || 'now', file = t => path.join(DIR, t + '.jsonl'), read = f => fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map(JSON.parse) : [];
fs.mkdirSync(DIR, { recursive: true });

// ------------------------------------------------------------------------------------------------ runs inside the page
function install() {
  window.requestAnimationFrame = () => 0;
  const d = G._dbg, dt = 1 / 60, TAU = Math.PI * 2, D = { n: [0, -1], s: [0, 1], e: [1, 0], w: [-1, 0] };
  const SK = { weak: { lag: 0.35, blind: 0.35, up: 0.7, react: 18, see: 0.4, noise: 1.1, dash: 0, oc: 0, alt: 0.01, melee: 0.01, gad: 0.004, line: 0 }, ok: { lag: 0.24, blind: 0.15, up: 0.85, react: 9, see: 0.6, noise: 0.3, dash: 7, oc: 0.4, alt: 0.04, melee: 0.06, gad: 0.02, line: 0.6 }, good: { lag: 0.17, blind: 0.04, up: 0.95, react: 4, see: 0.6, noise: 0.1, dash: 5, oc: 0.8, alt: 0.15, melee: 0.3, gad: 0.1, line: 1.2 } };
  const KP = [['KeyW', 'KeyS', 'KeyA', 'KeyD', 'ShiftLeft'], ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Period']];
  let B = null, sk = null, mind = [{}, {}], path = null;
  const F = () => B.f[d.run.floor] || (B.f[d.run.floor] = { time: 0, fight: 0, lost: [0, 0], hits: 0, rooms: [], by: {}, down: 0, rebuilt: 0, earned: [0, 0], spent: [0, 0], mods: 0, glitched: 0, malign: 0, gadgets: 0, seen: 0, used: 0, heals: 0, guns: 0, dmg: 0, shops: [], boss: null, buys: {} });
  const gun = p => { const g = B.g || (B.g = {}), k = p.weapon.id; return g[k] || (g[k] = [0, 0]); };                 // damage done, seconds fought with it
  // ---- who did it: every shot remembers who fired it
  let src = '?', direct = [null, null];
  for (const [id, e] of Object.entries(G.ENEMIES)) { const u = e.update; e.update = function (x, ...a) { src = e.name || id; return u.call(this, x, ...a); }; }
  G.BOSSES.forEach(b => { const u = b.update; b.update = function (x, ...a) { src = b.name; return u.call(this, x, ...a); }; });
  for (const [id, h] of Object.entries(G.rooms && G.rooms.hazards || {})) if (h.update) { const u = h.update; h.update = function (...a) { src = 'hazard ' + id; return u.apply(this, a); }; }
  const shot = G.eShot; G.eShot = (...a) => { const b = shot(...a); if (b) { b.who = src; b.lot = Math.random(); } return b; };
  const hurt = G.hurtPlayer; G.hurtPlayer = (p, n) => { const r = hurt(p, n); if (r) direct[p.id] = src; return r; };
  const dmgE = G.damageEnemy; G.damageEnemy = (e, n, p) => { const h = e.hp; const r = dmgE(e, n, p); if (B && B.on && e && e.hp < h) { const n = h - Math.max(0, e.hp); F().dmg += n; mind.quiet = 0; if (p) gun(p)[0] += n; } return r; };
  // ---- steering
  const wallAt = (x, y, r) => { for (const w of d.room.walls || []) if (x > w.x - r && x < w.x + w.w + r && y > w.y - r && y < w.y + w.h + r) return true; return false; };
  function clear(x1, y1, x2, y2) { const n = Math.ceil(Math.hypot(x2 - x1, y2 - y1) / 16); for (let i = 1; i < n; i++) { const x = x1 + (x2 - x1) * i / n, y = y1 + (y2 - y1) * i / n; for (const o of d.room.obstacles) if (x > o.x && x < o.x + o.w && y > o.y && y < o.y + o.h) return false; } return true; }
  function route(q, e) {                                          // walking directions around the furniture, on a 40 px grid
    const C = 40, W = Math.ceil(d.room.w / C), H = Math.ceil(d.room.h / C), id = (x, y) => y * W + x, sx = q.x / C | 0, sy = q.y / C | 0, tx = Math.max(1, Math.min(W - 2, e.x / C | 0)), ty = Math.max(1, Math.min(H - 2, e.y / C | 0));
    if (!d.room.grid || d.room.grid.length !== W * H) { const g = new Uint8Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) g[id(x, y)] = wallAt(x * C + 20, y * C + 20, 12) ? 1 : 0; Object.defineProperty(d.room, 'grid', { value: g, configurable: true, enumerable: false }); }
    const g = d.room.grid, from = new Int32Array(W * H).fill(-1), Q = [id(tx, ty)]; if (g[Q[0]]) { let bd = 1e9, bc = Q[0]; for (let y = Math.max(1, ty - 2); y <= Math.min(H - 2, ty + 2); y++) for (let x = Math.max(1, tx - 2); x <= Math.min(W - 2, tx + 2); x++) { const X = x * C + 20, Y = y * C + 20, L = Math.hypot(X - e.x, Y - e.y); if (!g[id(x, y)] && L < bd && clear(X, Y, e.x, e.y)) { bd = L; bc = id(x, y); } } Q[0] = bc; } from[Q[0]] = Q[0];
    for (let h = 0; h < Q.length; h++) { const c = Q[h], x = c % W, y = c / W | 0; if (x === sx && y === sy) { const n = from[c]; return [(n % W) * C + 20 - q.x, (n / W | 0) * C + 20 - q.y]; }
      for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) { const X = x + a, Y = y + b, n = id(X, Y); if (X < 0 || Y < 0 || X >= W || Y >= H || from[n] >= 0 || g[n] && !(X === sx && Y === sy) || a && b && (g[id(x + a, y)] || g[id(x, y + b)])) continue; from[n] = c; Q.push(n); } }
    return null;
  }
  function gadget(q, i, m) {                                         // when would a player reach for this one?
    const foes = G.enemies.filter(e => !e.dead && !(e.spawnT > 0) && Math.hypot(e.x - q.x, e.y - q.y) < 420), boss = foes.some(e => e.isBoss), near = G.ebul.filter(b => Math.hypot(b.x - q.x, b.y - q.y) < 170).length, hp = q.hp / q.maxHp, pal = d.players.find(o => o !== q);
    const want = { mending_vial: hp < 0.55, phase_shard: hp < 0.5 && near > 4, hush_charge: near > (hp < 0.5 ? 6 : 14), fury_draught: boss || foes.length > 3, swarm_jar: boss || foes.length > 3, lodestone: d.room.pickups.filter(k => k.k === 'echo').length > 8 || boss, jumper_cables: pal && pal.downed || hp < 0.6 || boss && !pal, oil_can: foes.length > 3 || boss };
    for (let s = 0; s < 4; s++) if (q.gadgets[s] && want[q.gadgets[s]]) { d.pressed['Digit' + (i ? [7, 8, 9, 0][s] : s + 1)] = true; F().used++; return; }
  }
  // Shapes a boss paints on the floor before it strikes (arc, lines, landing spots, a closing ring with one gap): how deep is this point inside them?
  function marked(x, y, marks) {
    let c = 0; const ang = (a, b) => Math.abs(((a - b) % TAU + TAU * 1.5) % TAU - Math.PI);
    for (const m of marks) {
      if (m.k === 'wedge') { const L = Math.hypot(x - m.x, y - m.y), off = ang(Math.atan2(y - m.y, x - m.x), m.a0 + m.span / 2), half = Math.min(Math.PI, Math.abs(m.span) / 2), deep = Math.min(m.r1 + 16 - L, (half - off) * L + 16); if (off < half + 0.15 && deep > 0) c += 1 + deep / 70; }
      else if (m.k === 'circ') { const h = m.R + 14 - Math.hypot(x - m.x, y - m.y); if (h > 0) c += 1 + h / 40; }
      else if (m.k === 'ring' && m.gw) { const L = Math.hypot(x - m.x, y - m.y), off = ang(Math.atan2(y - m.y, x - m.x), m.ga); if (L < m.R + 20) c += Math.max(0, off - m.gw / 2) * 1.5; }
      else if (m.k === 'lines') for (let j = 1; j < m.pts.length; j++) { const [ax, ay] = m.pts[j - 1], bx = m.pts[j][0] - ax, by = m.pts[j][1] - ay, u = Math.max(0, Math.min(1, ((x - ax) * bx + (y - ay) * by) / (bx * bx + by * by || 1))), h = m.w / 2 + 16 - Math.hypot(ax + bx * u - x, ay + by * u - y); if (h > 0) c += 1 + h / 14; }
    }
    return c;
  }
  function drive(q, i, t) {
    const K = KP[i], m = mind[i]; if (q.downed) { K.slice(0, 4).forEach(k => { d.keys[k] = false; }); if (i) d.keys.Slash = false; else d.mouse.down = false; return; }
    const e = G.nearestEnemy(q.x, q.y), pal = d.players.find(o => o !== q && o.downed);
    let fire = !!e, press = false;
    if (q.oh) { fire = false; if (!m.oh) m.oh = Math.random() < sk.oc ? 1 : 2; if (m.oh === 1 && q.oh.t / q.oh.dur >= q.oh.a + 0.05) { press = fire = true; m.oh = 2; } }
    else { m.oh = 0; if (sk.oc < 0.6) { if (q.heat > 0.86) m.cool = true; if (q.heat < 0.3) m.cool = false; if (m.cool) fire = false; } }
    if (q.weapon.id === 'longbow' && t % 66 > 60) fire = false;                      // draw, loose, draw again
    if (t % 60 === i) m.lapse = Math.random() > sk.up; if (!e || m.lapse && !press) fire = false;      // nobody holds the trigger all the time
    if (i) { d.keys.Slash = fire; if (press) d.pressed.Slash = true; } else { d.mouse.down = fire; if (press) d.mouse.clicked = true; d.mouse.mv = 0; if (e) { d.mouse.x = e.x - d.cam.x; d.mouse.y = e.y - d.cam.y; } }
    const alt = e && q.altCd <= 0 && Math.random() < sk.alt && Math.hypot(e.x - q.x, e.y - q.y) < 380; if (i) d.keys.Comma = !!alt; else d.keys.KeyE = !!alt;
    if (e && q.meleeCd <= 0 && (Math.hypot(e.x - q.x, e.y - q.y) - e.r < 60 || sk.melee > 0.2 && G.ebul.filter(b => Math.hypot(b.x - q.x, b.y - q.y) < 62).length > 1) && Math.random() < sk.melee) d.pressed[i ? 'KeyK' : 'KeyV'] = true;
    if (Math.random() < sk.gad) gadget(q, i, m);
    const hold = pal && Math.hypot(pal.x - q.x, pal.y - q.y) < 52; d.keys[i ? 'Enter' : 'KeyF'] = !!hold;
    if ((t + i * 4) % sk.react) return;
    let go = [0, 0], best = 1e9, to = null;
    if (e && !pal) { if (!clear(q.x, q.y, e.x, e.y) || Math.hypot(e.x - q.x, e.y - q.y) > 560) to = route(q, e); } else if (pal && !hold) to = route(q, pal);
    const tl = to && Math.hypot(...to) || 1, bul = G.ebul.filter(u => u.lot > sk.blind && u.t + (u.delay > 0 ? 9 : 0) >= sk.lag && Math.hypot(u.x - q.x, u.y - q.y) < 420), foes = G.enemies.filter(o => !o.dead && Math.hypot(o.x - q.x, o.y - q.y) < 420), sp = 270 * q.stats.speed;
    const bs = d.run.boss, sg = bs && !bs.dead && bs.sig && bs.sig.filter(z => z.k === 'wedge' || z.k === 'circ' || z.k === 'lines' || z.k === 'ring') || [];      // floor signs: seen after the same delay as bullets, sometimes missed
    if (!sg.length) m.sg = 0; else if (!m.sg) { m.sg = d.run.time; m.miss = Math.random() < sk.blind; } const marks = m.sg && !m.miss && d.run.time - m.sg >= sk.lag ? sg : [];
    for (let k = 0; k < 9; k++) {
      const a = k / 8 * TAU, mx = k === 8 ? 0 : Math.round(Math.cos(a)), my = k === 8 ? 0 : Math.round(Math.sin(a)), ml = Math.hypot(mx, my) || 1; let c = 0;
      for (let s = 0.08; s < sk.see; s += 0.08) {
        const x = q.x + mx / ml * sp * s, y = q.y + my / ml * sp * s;
        if (x < 50 || y < 60 || x > d.room.w - 50 || y > d.room.h - 50) c += 6; if (wallAt(x, y, 12)) c += 3;
        for (const u of bul) { const mv = u.delay > 0 ? Math.max(0, s - u.delay) : s, a0 = u.a - (u.av || 0) * sk.lag * 2, H = Math.hypot(u.x + Math.cos(a0) * u.s * mv - x, u.y + Math.sin(a0) * u.s * mv - y); if (H < 34) c += (34 - H) / (6 + s * 12); }
        for (const o of foes) { const H = Math.hypot(o.x + o.vx * (s - sk.lag) - x, o.y + o.vy * (s - sk.lag) - y), R = 100 + o.r * 1.6; if (H < R) c += (R - H) / 50; }
      }
      if (marks.length) c += 2.5 * marked(q.x + mx / ml * sp * 0.3, q.y + my / ml * sp * 0.3, marks);
      if (sk.line) for (const o of foes) if (o.state === 'wind' || o.state === 'dash') { const L = Math.hypot(q.x - o.x, q.y - o.y) || 1, off = Math.abs((mx / ml * 90) * (q.y - o.y) / L - (my / ml * 90) * (q.x - o.x) / L); c += sk.line * (1 - Math.min(1, off / 60)); }     // step off the line of a charge
      if (e && !pal) c += Math.abs(Math.hypot(e.x - q.x - mx * 80, e.y - q.y - my * 80) - 260 - e.r) / 260;
      if (to) c -= (mx / ml * to[0] + my / ml * to[1]) / tl * (pal ? 3 : 1.6) * (k === 8 ? 0 : 1); if (hold && k !== 8) c += 4;
      c += Math.random() * sk.noise; if (c < best) { best = c; go = [mx, my]; }
    }
    d.keys[K[0]] = go[1] < 0; d.keys[K[1]] = go[1] > 0; d.keys[K[2]] = go[0] < 0; d.keys[K[3]] = go[0] > 0;
    if (sk.dash && best > sk.dash) d.pressed[K[4]] = true;
  }
  const still = () => { for (const k in d.keys) d.keys[k] = false; d.mouse.down = false; d.mouse.mv = 0; };
  // ---- one step, with the accounts kept
  function step() {
    const run = d.run, ps = d.players, fl = F(), pre = ps.map(q => [q.hp, q.downed, q.echoes, q.recon]), bul = G.ebul.map(b => [b.x, b.y, b.who + (b.src ? ': ' + b.src : ''), b.s]), t0 = run.time, room = d.room; direct = [null, null];
    d.step(dt); if (d.run !== run) return;
    ps.forEach((q, i) => {
      const L = pre[i][0] - q.hp, fell = q.downed && !pre[i][1] || q.recon < pre[i][3];
      if (q.echoes > pre[i][2]) fl.earned[i] += q.echoes - pre[i][2];
      if (L > 0.5 && L < 500 || fell) {
        let who = direct[i]; if (!who) { const c = G.enemies.find(e => Math.hypot(e.x - q.x, e.y - q.y) < e.r + 14); let bb = null, bd = 60; for (const b of bul) { const h = Math.hypot(b[0] - q.x, b[1] - q.y); if (h < bd) { bd = h; bb = b; } } who = c && !(bb && bd < 14) ? 'touched ' + (c.def.name || c.type) : bb ? bb[2] : q.grafts.includes('rogue_daemon') && Math.abs(L - 1) < 0.3 ? 'own Mod' : 'a shockwave or the like'; }
        const n = Math.max(0, fell && L < 0 ? pre[i][0] : L); fl.lost[i] += n; fl.hits++; fl.by[who] = (fl.by[who] || 0) + n; mind.rl = (mind.rl || 0) + n; B.killer = who; if (fell) fl.down++; if (q.recon < pre[i][3]) fl.rebuilt++;
      }
    });
    if (d.run === run && run.time > t0) { fl.time += run.time - t0; if (!room.cleared) { fl.fight += run.time - t0; for (const q of ps) if (!q.downed) gun(q)[1] += run.time - t0; } }
  }
  const walk = (q, x, y, extra = 0) => { const s = Math.hypot(x - q.x, y - q.y) / 270 * 1.15 + extra; if (!q.id) { d.run.time += s; F().time += s; } q.x = x; q.y = y; q.vx = q.vy = 0; };
  const card = s => { d.run.time += s; F().time += s; };
  // ---- loot
  const wants = (q, it) => {                                        // 0 = no thanks, otherwise how much
    if (it.gone || it.by && it.by.includes(q.id) || q.downed || q['no' + it.n]) return 0;
    if (it.kind === 'chest') return d.room.cleared && !it.open ? 90 : 0;
    if (it.kind === 'relic') return it.malign && Math.random() > (it.pick = it.pick || Math.random()) + 0.3 ? 0 : 55;
    if (it.kind === 'graft') return Math.random() < 0.7 ? 50 : 0;
    if (it.kind === 'consumable') return q.gadgets.includes(null) ? 35 : 0;
    if (it.kind === 'heal') return q.maxHp - q.hp > 30 || !it.price ? 20 + 80 * (1 - q.hp / q.maxHp) : 0;
    if (it.kind === 'recon') return q.recon ? 0 : 60;
    if (it.kind === 'log') return q.id ? 0 : 10;
    if (it.kind === 'weapon') { const w = q.id && it.wpn2 || it.wpn, g = w.grade - q.weapon.grade; return it.starter && q.weapon.id === 'carbine' && q.weapon.grade < 2 || g > 0 || g === 0 && w.id !== q.weapon.id && Math.random() < 0.35 ? 45 : 0; }
    return 0;
  };
  function take(q, it) {
    const fl = F(), e0 = q.echoes, n = [q.relics.length, q.grafts.length, q.gadgets.filter(Boolean).length]; walk(q, it.x, it.y, 0); q.inv = 0.1; still();
    d.pressed[q.id ? 'Enter' : 'KeyF'] = true; d.step(dt); card(it.kind === 'log' ? 12 : 4);
    for (let k = 0; k < 90 && d.S.screen === 'log'; k++) { d.pressed.Enter = true; d.step(dt); }
    const paid = Math.max(0, e0 - q.echoes); if (it.price && paid > 1) { fl.spent[q.id] += paid; fl.buys[it.kind] = (fl.buys[it.kind] || 0) + 1; }
    if (q.relics.length > n[0]) { fl.mods++; if (it.malign) fl.malign++; } if (q.grafts.length > n[1]) fl.glitched++; if (q.gadgets.filter(Boolean).length > n[2]) fl.gadgets++; if (it.kind === 'weapon') fl.guns++; if (it.kind === 'heal') fl.heals++;
  }
  function loot() {
    const rm = d.room; still();
    for (let k = 0; k < 200 && rm.pickups.some(p => p.k !== 'heal' && !p.stash) && d.room === rm; k++) step();
    for (const q of d.players) { if (q.downed) { const o = d.players.find(z => z !== q); if (o && !o.downed) { walk(o, q.x + 20, q.y); for (let k = 0; k < 200 && q.downed; k++) { d.keys[o.id ? 'Enter' : 'KeyF'] = true; step(); } still(); } } }
    for (let g = 0; g < 80 && rm.pickups.length; g++) { const k = rm.pickups.find(p => (p.k === 'heal' || p.stash) && !p.botted); if (!k) break; k.botted = true; for (const q of d.players) { if (q.downed || k.by && k.by.includes(q.id)) continue; if (k.k !== 'heal' && q.id) continue; walk(q, k.x, k.y); if (k.k === 'heal') F().heals++; } step(); step(); }
    rm.items.forEach((it, i) => { it.n = it.n || Math.random().toString(36).slice(2, 7); if (it.kind === 'consumable' && !it.counted) { it.counted = true; F().seen++; } });
    for (const q of d.players) {
      const sale = rm.items.filter(it => it.price), shop = { floor: d.run.floor, type: rm.type, have: Math.round(q.echoes), choices: 0, bought: 0 };
      for (let g = 0; g < 14; g++) {
        const all = rm.items.map(it => [wants(q, it), it]).filter(a => a[0] > 0), free = all.filter(a => !a[1].price), can = all.filter(a => a[1].price && a[1].price <= q.echoes);
        for (const it of rm.items) if (!it.price && !all.some(a => a[1] === it)) q['no' + it.n] = 1;                  // a no is a no
        const got = q.weapon; if (free.length) { take(q, free[0][1]); q['no' + free[0][1].n] = 1; if (q.weapon !== got) rm.items.forEach(it => { if (it.kind === 'weapon' && !it.n) { it.n = 'old'; q.noold = 1; } }); rm.items.forEach(it => { it.n = it.n || 'x' + Math.random().toString(36).slice(2, 6); }); continue; }
        if (!can.length) break;
        if (can.length > 1 && can.reduce((s, a) => s + a[1].price, 0) > q.echoes) shop.choices++;                      // wants two or more, can pay for each, not for all
        take(q, can.sort((a, b) => b[0] - a[0])[0][1]); shop.bought++;
      }
      if (sale.length > 1) { const o = F().shops, old = o.find(s => s.who === q.id); if (old) { old.choices += shop.choices; old.bought += shop.bought; old.have = Math.max(old.have, shop.have); } else o.push(Object.assign(shop, { who: q.id })); }
    }
    rm.looted = true;
  }
  function travel() {
    const run = d.run, rm = d.room; if (rm.portal) { if (rm.portal.t <= 1.1) return step(); walk(d.players.find(q => !q.downed), rm.portal.x, rm.portal.y); for (let k = 0; k < 60 && d.room === rm && d.S.screen === 'play'; k++) step(); return; }
    const at = (x, y) => run.map.rooms.get(x + ',' + y), Q = [[rm, null]], seen = new Set([rm]); let go = null, back = null, boss = null;
    while (Q.length) { const [r, f] = Q.shift(); if (!r.visited) { if (r.type === 'boss') boss = boss || f; else go = go || f; continue; }
      if (f && r.type === 'shop' && !back && d.players.some(q => r.items.some(it => it.price && it.price <= q.echoes && wants(q, it) > 30))) back = f;
      for (const k in D) if (r.doors[k]) { const n = at(r.gx + D[k][0], r.gy + D[k][1]); if (n && !seen.has(n)) { seen.add(n); Q.push([n, f || k]); } } }
    const k = go || back || boss; if (!k) { B.stuck = 'no way on'; return; }
    d.players.forEach((q, i) => walk(q, k === 'e' ? rm.w - 2 : k === 'w' ? 2 : rm.w / 2, k === 's' ? rm.h - 2 : k === 'n' ? 2 : rm.h / 2, i ? 0 : 2)); rm.looted = rm.type !== 'shop';
    for (let n = 0; n < 60 && d.room === rm && d.S.screen === 'play'; n++) step();
  }
  function entered() {
    mind = [{}, {}]; mind.quiet = 0; mind.rl = 0; mind.t0 = d.run.time; B.room = d.room.gx + ',' + d.room.gy + ',' + d.run.floor;
    try { B.back = null; const s = JSON.stringify(B); B.back = s; B.run = localStorage['loopborn.run.v1']; } catch (e) {}
  }
  function left(ok) {
    const rm = d.room, sec = d.run.time - mind.t0; if (rm.type === 'boss') F().boss = { sec: Math.round(sec), lost: Math.round(mind.rl), ok, left: ok ? 0 : Math.round(100 * Math.max(0, (d.run.boss || {}).hp || 0) / ((d.run.boss || {}).maxHp || 1)), hit: !!rm.hurt };
    else F().rooms.push([Math.round(sec * 10) / 10, Math.round(mind.rl), rm.hurt ? 1 : 0]);
  }
  window.BOT = {
    start(skill, coop) { sk = SK[skill]; d.S.coop = coop; B = { on: 1, skill, coop, f: {}, feats: Object.keys(G.save.feats && G.save.feats.done || {}), vest0: G.save.vestige }; d.newRun(); B.loop = d.run.loop; B.maxHp0 = d.players[0].maxHp; B.dmg0 = +d.players[0].stats.dmg.toFixed(2); entered(); },
    resume(skill, coop, s, run) { sk = SK[skill]; d.S.coop = coop; localStorage['loopborn.run.v1'] = run; B = JSON.parse(s); d.resumeRun(); entered(); },
    go(ms) {                                                            // play for a while; returns the result when the loop is over
      const end = performance.now() + ms; let t = 0;
      while (performance.now() < end && !B.over) {
        if (d.S.screen === 'log') { d.pressed.Enter = true; d.step(dt); continue; }
        if (d.S.screen !== 'play') { B.over = d.S.screen; break; }
        const key = d.room.gx + ',' + d.room.gy + ',' + d.run.floor; if (key !== B.room) entered();
        if (!d.room.cleared) {
          const rm = d.room; for (let n = 0; n < 30 && !rm.cleared && d.room === rm && d.S.screen === 'play'; n++) { t++; d.players.forEach((q, i) => drive(q, i, t)); step(); mind.quiet++; }
          if (d.S.screen === 'dead') { left(false); B.over = 'dead'; } else if (rm.cleared) left(true); else if (mind.quiet > 60 * 25) { B.stuckN = (B.stuckN || 0) + 1; B.stuckAt = rm.name; for (const e of G.enemies.slice()) { const s = G.findSpawn(150); e.x = s.x; e.y = s.y; } mind.quiet = 0; }      // nobody could reach anybody for 25 s
        } else if (!d.room.looted) loot(); else travel();
        if (B.stuck) B.over = 'stuck';
      }
      if (!B.over) return null;
      const done = Object.keys(G.save.feats && G.save.feats.done || {}), won = d.S.screen === 'win'; still();
      const items = f => (G.feats.rewardsOf(f) || []).map(r => r.key || r.kind + ':' + r.id);
      const r = { n: Object.assign({}, G.save.feats && G.save.feats.n), skill: B.skill, coop: B.coop, loop: B.loop, end: B.over, floor: d.run.floor, depth: d.run.depth, min: +(d.run.time / 60).toFixed(1), kills: d.run.kills, killer: won ? '' : B.killer, vestige: Math.round(d.run.vestige), hp0: B.maxHp0, dmg0: B.dmg0, mods: d.players.map(q => q.relics), glitched: d.players.map(q => q.grafts), guns: d.players.map(q => q.weapon.id + q.weapon.grade), dmg1: +G.playerDmgMul(d.players[0]).toFixed(2), f: B.f, g: B.g, feats: done.filter(x => !B.feats.includes(x)), stuck: B.stuckN || 0, stuckAt: B.stuckAt, errs: d.errs.size };
      r.unlocks = r.feats.flatMap(items);
      // spend the vestige: the cheapest upgrade first, as most players do
      const names = []; for (const [me, w] of [[G.save, 0], [G.save.p2, 1]]) { if (w && !B.coop) break; for (let g = 0; g < 40; g++) { const c = G.UPGRADES.filter(u => (me.up[u.id] || 0) < u.max).map(u => [u.cost(me.up[u.id] || 0), u]).sort((a, b) => a[0] - b[0])[0]; if (!c || c[0] > me.vestige) break; me.vestige -= c[0]; me.up[c[1].id] = (me.up[c[1].id] || 0) + 1; if (!w) names.push(c[1].id); } }
      r.bought = names; G.writeSave(); B = null; return r;
    },
    state: () => B && B.back ? { b: B.back, run: B.run } : null,
    // ---- what one item is worth: the same kind of rooms with and without it
    trial(kind, id, floor) {
      sk = SK.ok; d.S.coop = false; d.newRun(); if (floor) d.startFloor(floor); const q = d.players[0]; B = { on: 1, f: {}, loop: 0 }; q.weapon = { id: 'carbine', grade: 1 + floor, alt: 'hammer_volley', traits: [] }; q.recon = 9; q.echoes = 150;
      if (kind === 'consumable') { if (id) q.gadgets[0] = id; } else if (id) { q[kind === 'relic' ? 'relics' : 'grafts'].push(id); G.recalc(q); const T = kind === 'relic' ? G.RELICS : G.GRAFTS; if (T[id].gain) T[id].gain(q); }
      G.recalc(q); q.hp = q.maxHp; const rooms = [...d.run.map.rooms.values()].filter(r => r.type === 'combat').slice(0, 3); let lost = 0, sec = 0, heal = 0, t = 0;
      for (const rm of rooms) { d.enterRoom(rm, 's'); entered(); const t0 = d.run.time; let h = q.hp; while (!rm.cleared && d.run.time - t0 < 90) { t++; drive(q, 0, t); if (q.hp < q.maxHp * 0.12) { q.hp += 50; lost += 0; } const a = q.hp; step(); if (q.hp > a) heal += q.hp - a; if (q.recon < 9) q.recon = 9; } sec += d.run.time - t0; for (let k = 0; k < 20; k++) step(); }
      for (const f of Object.values(B.f)) lost += f.lost[0]; still(); B.on = 0; return { kind, id: id || '', floor, lost: lost / q.maxHp * 100, sec, heal: heal / q.maxHp * 100 };
    },
  };
}

// ------------------------------------------------------------------------------------------------ outside the page
async function open() {
  const { chromium } = require('playwright'), b = await chromium.launch(), c = await b.newContext({ viewport: { width: 960, height: 640 } }), p = await c.newPage();
  p.on('pageerror', e => console.log('PAGEERR', e.message)); p.on('console', m => { if (m.type() === 'error' && !/ERR_|Failed/.test(m.text())) console.log('ERR', m.text().slice(0, 300)); });
  if (opt.patch) { const P = JSON.parse(fs.readFileSync(opt.patch, 'utf8')); for (const f of new Set(P.map(x => x[0]))) { let s = fs.readFileSync(path.join(ROOT, f), 'utf8'); for (const [g, from, to] of P) if (g === f) { if (!s.includes(from)) throw new Error('patch does not fit ' + f + ': ' + from.slice(0, 80)); s = s.replace(from, () => to); } await p.route('**/' + f, r => r.fulfill({ body: s, contentType: 'text/javascript' })); } }
  const load = async store => { await p.goto('file://' + ROOT + '/src/CONTRACT.md'); await p.evaluate(s => { localStorage.clear(); for (const k in s) localStorage[k] = s[k]; }, store || {}); await p.goto('file://' + ROOT + '/index.html', { waitUntil: 'domcontentloaded' }); await p.waitForFunction(() => window.G && G._dbg && G.feats); await p.evaluate(install); };
  return { b, p, load };
}
async function play() {
  const skill = opt.skill || 'ok', coop = opt.coop === '1', id = opt.id || '1', loops = +(opt.loops || 10), cf = path.join(DIR, `${tag}-${skill}-${coop ? 2 : 1}p-${id}.career`), t0 = Date.now(), end = t0 + secs * 1000;
  let C = fs.existsSync(cf) ? JSON.parse(fs.readFileSync(cf, 'utf8')) : { n: 0, store: {}, mid: null }; if (C.n >= loops) { console.log('career done'); return; }
  const { b, p, load } = await open(); await load(C.store);
  while (C.n < loops && Date.now() < end) {
    if (C.mid) await p.evaluate(({ skill, coop, m }) => BOT.resume(skill, coop, m.b, m.run), { skill, coop, m: C.mid }); else await p.evaluate(({ skill, coop }) => BOT.start(skill, coop), { skill, coop }); C.mid = null;
    let r = null; while (!r && Date.now() < end) r = await p.evaluate(ms => BOT.go(ms), Math.min(2000, Math.max(50, end - Date.now())));
    C.store = await p.evaluate(() => Object.assign({}, localStorage)); C.mid = r ? null : await p.evaluate(() => BOT.state());
    if (r) { C.n++; r.id = id; fs.appendFileSync(file(tag), JSON.stringify(r) + '\n'); console.log(`${skill}${coop ? ' co-op' : ''} #${id} loop ${r.loop}: ${r.end} on floor ${r.floor + 1}, ${r.min} min, ${r.kills} kills, by ${r.killer}; bosses ${Object.values(r.f).map(f => f.boss ? (f.boss.ok ? 'won ' : 'lost ' + f.boss.left + '% ') + f.boss.sec + 's' : '-').join(' ')}; unlocked ${r.unlocks.length}; stuck ${r.stuck} ${r.stuckAt || ''}; errors ${r.errs}`); }
    fs.writeFileSync(cf, JSON.stringify(C));
  }
  await b.close(); console.log(`career ${id}: ${C.n} of ${loops} loops`);
}
async function items() {
  const { b, p, load } = await open(), kind = opt.kind || 'relic', floor = +(opt.floor || 1), end = Date.now() + secs * 1000; await load({}); let n = 0;
  const ids = opt.only ? ['', ...opt.only.split(',')] : ['', '', ...await p.evaluate(k => Object.keys(k === 'relic' ? G.RELICS : k === 'graft' ? G.GRAFTS : G.CONSUMABLES), kind)], had = {}; for (const r of read(file(tag + '-items'))) if (r.kind === kind) had[r.id] = (had[r.id] || 0) + 1;
  while (Date.now() < end) { const id = ids.reduce((a, x) => (had[x] || 0) / (x ? 1 : 3) < (had[a] || 0) / (a ? 1 : 3) ? x : a); const r = await p.evaluate(a => BOT.trial(...a), [kind, id, floor]); had[id] = (had[id] || 0) + 1; n++; fs.appendFileSync(file(tag + '-items'), JSON.stringify(r) + '\n'); }
  await b.close(); console.log(n + ' trials of three rooms');
}
const avg = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN, med = a => a.length ? a.slice().sort((x, y) => x - y)[a.length >> 1] : NaN, r0 = x => isNaN(x) ? '-' : Math.round(x), r1 = x => isNaN(x) ? '-' : x.toFixed(1), pc = (a, b) => b ? Math.round(a / b * 100) + '%' : '-';
function column(R) {
  const o = {}, np = R[0] && R[0].coop ? 2 : 1, first = R.filter(r => r.loop <= 3), won = R.filter(r => r.end === 'win'); o['loops played'] = R.length;
  o['reached first boss (loop 1-3)'] = pc(first.filter(r => r.f[0] && r.f[0].boss).length, first.length);
  const ids = [...new Set(R.map(r => r.id))], firstWin = b => ids.map(i => { const r = R.filter(x => x.id === i && x.f[b] && x.f[b].boss && x.f[b].boss.ok)[0]; return r ? r.loop : null; }); for (const b of [0, 1, 2]) o['boss ' + (b + 1) + ' first beaten in loop'] = firstWin(b).map(x => x || 'never').join(', ');
  for (const b of [0, 1, 2]) { const T = R.map(r => r.f[b] && r.f[b].boss).filter(Boolean), W = T.filter(x => x.ok); o['boss ' + (b + 1) + ' won'] = W.length + ' of ' + T.length; o['   seconds, best and typical'] = o['   seconds, best and typical'] || ''; o['boss ' + (b + 1) + ' seconds best / typical'] = W.length ? Math.min(...W.map(x => x.sec)) + ' / ' + med(W.map(x => x.sec)) : '-'; } delete o['   seconds, best and typical'];
  o['won loops'] = pc(won.length, R.length); o['minutes, won loops'] = won.length ? r0(Math.min(...won.map(r => r.min))) + ' to ' + r0(Math.max(...won.map(r => r.min))) : '-'; o['minutes, all'] = r0(avg(R.map(r => r.min)));
  for (const f of [0, 1, 2]) {
    const X = R.map(r => r.f[f]).filter(Boolean), done = X.filter(x => x.boss && x.boss.ok); if (!X.length) continue; const k = 'F' + (f + 1) + ' ', rooms = X.flatMap(x => x.rooms);
    o[k + 'visits / finished / falls'] = X.length + ' / ' + done.length + ' / ' + X.reduce((s, x) => s + x.down, 0);
    o[k + 'health lost per room'] = r0(avg(rooms.map(r => r[1] / np))); o[k + 'rooms without a hit'] = pc(rooms.filter(r => !r[2]).length, rooms.length); o[k + 'room seconds fastest 10% / typical'] = r0(rooms.map(r => r[0]).sort((a, b) => a - b)[rooms.length / 10 | 0]) + ' / ' + r0(med(rooms.map(r => r[0])));
    o[k + 'damage per second'] = r0(X.reduce((s, x) => s + x.dmg, 0) / X.reduce((s, x) => s + x.fight, 0) / np); o[k + 'minutes'] = r1(avg((done.length ? done : X).map(x => x.time / 60)));
    const Y = done.length > 2 ? done : X, per = g => r1(avg(Y.map(g))), pp = a => (a[0] + a[1]) / np; o[k + 'echoes earned / spent'] = r0(avg(Y.map(x => pp(x.earned)))) + ' / ' + r0(avg(Y.map(x => pp(x.spent)))); o[k + 'Mods / Glitched / gadgets used'] = per(x => x.mods / np) + ' / ' + per(x => x.glitched / np) + ' / ' + per(x => x.used / np); o[k + 'gadgets seen'] = per(x => x.seen);
    const S = X.flatMap(x => x.shops).filter(s => s.type === 'shop'); o[k + 'shop: wallet / choices / bought'] = r0(med(S.map(s => s.have))) + ' / ' + r1(avg(S.map(s => s.choices))) + ' / ' + r1(avg(S.map(s => s.bought)));
    const by = {}; for (const x of X) for (const w in x.by) by[w] = (by[w] || 0) + x.by[w]; const tot = Object.values(by).reduce((a, b) => a + b, 0); o[k + 'hurt by'] = Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([w, n]) => w + ' ' + pc(n, tot)).join(', ');
  }
  const kl = {}; R.filter(r => r.killer).forEach(r => { kl[r.killer] = (kl[r.killer] || 0) + 1; }); o['ended by'] = Object.entries(kl).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([w, n]) => w + ' ' + n).join(', ');
  const L = [...new Set(R.map(r => r.loop))].sort((a, b) => a - b), per = g => L.map(l => { const x = R.filter(r => r.loop === l); return g(x); }).join(' ');
  o['per loop: floors beaten'] = per(x => r1(avg(x.map(r => r.end === 'win' ? 3 : r.floor)))); o['per loop: unlocks'] = per(x => r1(avg(x.map(r => r.unlocks.length)))); o['loops with nothing new'] = pc(R.filter(r => r.loop <= 10 && !r.unlocks.length).length, R.filter(r => r.loop <= 10).length); o['per loop: vestige'] = per(x => r0(avg(x.map(r => r.vestige)))); o['per loop: starting health'] = per(x => r0(avg(x.map(r => r.hp0))));
  o['per loop: new characters'] = per(x => r1(avg(x.map(r => r.unlocks.filter(u => u.startsWith('character:')).length)))); o['per career: achievements / characters / longest dry spell'] = ids.map(i => { const x = R.filter(r => r.id === i).sort((a, b) => a.loop - b.loop); let dry = 0, d = 0; for (const r of x) { d = r.unlocks.length ? 0 : d + 1; dry = Math.max(dry, d); } return x.reduce((s, r) => s + r.feats.length, 0) + ' / ' + x.reduce((s, r) => s + r.unlocks.filter(u => u.startsWith('character:')).length, 0) + ' / ' + dry; }).join(', ');
  const gs = {}; for (const r of R) for (const k in r.g || {}) { const g = gs[k] = gs[k] || [0, 0]; g[0] += r.g[k][0]; g[1] += r.g[k][1]; } o['damage per second with'] = Object.entries(gs).filter(x => x[1][1] > 60).map(([k, g]) => [k, g[0] / g[1]]).sort((a, b) => b[1] - a[1]).map(([k, n]) => k + ' ' + r0(n)).join(', ');
  o['stuck fights / errors'] = R.reduce((s, r) => s + r.stuck, 0) + ' / ' + Math.max(...R.map(r => r.errs)); return o;
}
function table() {
  const T = (plain.length ? plain : ['now']).map(t => [t, read(file(t))]);
  for (const coop of [false, true]) for (const skill of ['weak', 'ok', 'good']) {
    const C = T.map(([t, R]) => [t, R.filter(r => r.skill === skill && r.coop === coop)]).filter(c => c[1].length); if (!C.length) continue; const O = C.map(c => column(c[1])), keys = [...new Set(O.flatMap(Object.keys))];
    console.log(`\n=== ${skill}, ${coop ? 'co-op' : 'solo'} ===\n${''.padEnd(38)}${C.map(c => c[0].padEnd(C.length > 1 ? 62 : 10)).join('')}`); for (const k of keys) console.log(k.padEnd(38) + O.map(o => String(o[k] == null ? '-' : o[k]).padEnd(C.length > 1 ? 62 : 10)).join(''));
  }
}
function worth() {
  const R = read(file((plain[0] || 'now') + '-items')); for (const kind of ['relic', 'graft', 'consumable']) { const X = R.filter(r => r.kind === kind); if (!X.length) continue; const base = X.filter(r => !r.id), m = f => avg(base.map(f)), se = a => { const v = avg(a); return Math.sqrt(avg(a.map(x => (x - v) ** 2)) / a.length); }, net = r => r.lost - r.heal;
    console.log(`\n${kind}: three rooms on floor ${X[0].floor + 1} without it: ${r0(m(net))}% of health lost (${base.length} tries), ${r0(m(r => r.sec))} s`); const ids = [...new Set(X.map(r => r.id))].filter(Boolean);
    for (const [id, dl, ds, e, n] of ids.map(id => { const x = X.filter(r => r.id === id); return [id, m(net) - avg(x.map(net)), 100 - avg(x.map(r => r.sec)) / m(r => r.sec) * 100, se(x.map(net)), x.length]; }).sort((a, b) => b[1] + b[2] * 2 - a[1] - a[2] * 2)) console.log(id.padEnd(20), 'health saved', String(r0(dl)).padStart(4), '±' + String(r0(e)).padEnd(4), 'faster by', String(r0(ds)).padStart(4) + '%', ' tries', n); }
}
({ play, items, table, worth }[mode] || (() => console.log(fs.readFileSync(__filename, 'utf8').split('\n').filter(l => l.startsWith('//')).join('\n'))))();
