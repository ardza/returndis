// LOOPBORN — items: relics, grafts, faults, consumables, alt-fires, weapon traits.
//
// Extra player fields this file relies on (core should honour / tolerate them):
//   p.tempDmg    = { mult, t }  damage-boost consumable. Core multiplies player damage by `mult`
//                               while t > 0 and counts t down (seconds).
//   p.tempMagnet = { px, t }    echo-magnet consumable. Core uses max(stats.magnet, px) while t > 0
//                               and counts t down.
//   p.inv        (s)            invulnerability timer, set by consumables / alts / relics.
//   p.shield     (0|1)          set to 1 while the Hollow Ward relic is charged; core's hurtPlayer
//                               consumes it and the relic notices and recharges.
//   p.echoes     (number)       read (never written) by the Leaking Purse fault; falls back to 8.
//   p._it        {}             private per-player item state owned by this file (timers, flags).
//
// Damage numbers passed to G.pShot / G.explode / G.damageEnemy here are already multiplied by
// G.playerDmgMul(p) (stats, Flow, overclock, temp buffs), so core should not scale them again.
// Alt-fires use G.after / G.over / G.fx (core) and G.wfx (weapons.js: ray, alongPath, zap, clearLine).
(() => {
  'use strict';
  const G = window.G;

  // ---------- small helpers ----------
  const TAU = Math.PI * 2;
  const st = (p) => p._it || (p._it = {});                       // per-player scratch state
  const dmgOf = (p, base) => base * (G.playerDmgMul ? G.playerDmgMul(p) : ((p.stats && p.stats.dmg) || 1));
  const sfx = (name) => { if (G.sfx) G.sfx(name); };
  const clock = () => (G.run && typeof G.run.time === 'number') ? G.run.time : performance.now() / 1000;

  // Internal cooldown keyed per player; returns true (and starts the cooldown) if ready.
  function ready(p, key, cd) {
    const m = st(p), t = clock(), last = m['cd_' + key];
    if (last !== undefined && t >= last && t - last < cd) return false;  // t < last => new loop, reset
    m['cd_' + key] = t;
    return true;
  }

  // Item-spawned bullets/damage run inside `busy` so hooks that spawn things don't re-trigger
  // each other synchronously (shot -> fire hook -> shot ...; damage -> kill hook -> damage ...).
  let busy = 0;
  function guarded(fn) { busy++; try { return fn(); } finally { busy--; } }
  function shot(p, x, y, a, speed, dmg, opts) {
    return guarded(() => {
      const b = G.pShot(p, x, y, a, speed, dmg, opts);
      if (b) b.item = true;
      return b;
    });
  }
  const hurtEnemy = (e, dmg, p) => guarded(() => G.damageEnemy(e, dmg, p));
  const boom = (x, y, r, dmg, p, c) => guarded(() => G.explode(x, y, r, dmg, p, c));

  // Keep a point inside the play area.
  function clampIn(x, y, r) {
    const T = G.T || 40;
    return { x: Math.max(T + r, Math.min(G.W - T - r, x)), y: Math.max(T + r, Math.min(G.H - T - r, y)) };
  }

  function partners(p) { return (G.players || []).filter((q) => q !== p); }

  // Distance from point to segment (for beam alts).
  function segDist(px, py, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L));
    return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
  }

  // =====================================================================
  // RELICS — passive, kept until the loop ends
  // =====================================================================
  const R = G.RELICS;

  R.splinter_heart = {
    name: 'Splinter Heart', desc: 'Kills burst into 3 seeking shards.',
    on: {
      kill(p, e) {
        if (busy) return;
        const base = Math.random() * TAU;
        for (let i = 0; i < 3; i++) {
          shot(p, e.x, e.y, base + i * TAU / 3, 360, dmgOf(p, 9),
            { size: 4, color: '#ff9de2', life: 1.6, home: 7 });
        }
      },
    },
  };

  R.ember_wake = {
    name: 'Ember Wake', desc: 'Dashing leaves a trail of searing embers.',
    on: {
      dash(p) { st(p).trail = 0.3; },
      tick(p, dt) {
        const s = st(p);
        if (!(s.trail > 0)) return;
        s.trail -= dt;
        s.trailAcc = (s.trailAcc || 0) + dt;
        while (s.trailAcc >= 0.035) {
          s.trailAcc -= 0.035;
          shot(p, p.x, p.y, 0, 0, dmgOf(p, 8), { size: 9, color: '#ff8a3d', life: 1.4, pierce: 99 });
        }
      },
    },
  };

  // Shield: first hit is negated; recharges on room clear or after 20 s.
  R.hollow_ward = {
    name: 'Hollow Ward', desc: 'Negates a hit. Recharges on room clear or 20s.',
    gain(p) { const s = st(p); s.ward = true; s.wardT = 0; p.shield = 1; },
    on: {
      tick(p, dt) {
        const s = st(p);
        if (s.ward && !(p.shield > 0)) { s.ward = false; s.wardT = 20; }    // core consumed it
        if (!s.ward) {
          s.wardT = (s.wardT || 20) - dt;
          if (s.wardT <= 0) { s.ward = true; p.shield = 1; G.text(p.x, p.y - 20, 'WARD', '#9fe8ff'); }
        }
      },
      roomClear(p) { const s = st(p); s.ward = true; p.shield = 1; },
    },
  };

  R.second_dawn = {
    name: 'Second Dawn', desc: 'Once per loop, rise from death at 40% HP.',
    gain(p) { st(p).dawnUsed = false; },
    on: {
      hurt(p) { tryDawn(p); },
      tick(p) { tryDawn(p); },
    },
  };
  function tryDawn(p) {
    const s = st(p);
    if (s.dawnUsed || !(p.hp <= 0 || p.downed)) return;
    s.dawnUsed = true;
    p.downed = false;
    p.hp = Math.ceil(p.maxHp * 0.4);
    p.inv = Math.max(p.inv || 0, 2.5);
    G.clearBullets(p.x, p.y, 300);
    G.particles(p.x, p.y, 40, '#fff2a8', 320, 0.9, 4);
    G.shake(8);
    G.banner('SECOND DAWN', 'The loop refuses you');
    sfx('revive');
  }

  R.panic_bloom = {
    name: 'Panic Bloom', desc: 'Hit below 30% HP: blast clears bullets. 15s cd.',
    on: {
      hurt(p) {
        if (p.hp > p.maxHp * 0.3 || p.hp <= 0 || !ready(p, 'panic', 15)) return;
        G.clearBullets(p.x, p.y, 260);
        boom(p.x, p.y, 160, dmgOf(p, 40), p, '#ff5d8f');
        p.inv = Math.max(p.inv || 0, 1);
        G.shake(6);
        sfx('explode');
      },
    },
  };

  // Co-op flavoured: proximity bonus (solo gets a smaller flat bonus so it is never dead weight).
  R.tether_lens = {
    name: 'Tether Lens', desc: 'Near an ally: +25% damage. Solo: +10%.',
    on: {
      fire(p, b) {
        const others = partners(p);
        if (!others.length) { b.dmg *= 1.1; return; }
        if (others.some((q) => !q.downed && Math.hypot(q.x - p.x, q.y - p.y) < 200)) b.dmg *= 1.25;
      },
    },
  };

  R.kin_lattice = {
    name: 'Kin Lattice', desc: 'Room clears heal every player for 10.',
    on: {
      roomClear() { (G.players || []).forEach((q) => { if (!q.downed) G.heal(q, 10); }); },
    },
  };

  R.vigil_flare = {
    name: 'Vigil Flare', desc: '+10 max HP. A falling ally wipes nearby bullets.',
    apply(s) { s.maxHp += 10; },
    on: {
      tick(p) {
        const s = st(p);
        s.prevDown = s.prevDown || {};
        partners(p).forEach((q) => {
          if (q.downed && !s.prevDown[q.id]) {
            G.clearBullets(q.x, q.y, 260);
            G.particles(q.x, q.y, 30, '#fff', 260, 0.7, 3);
            q.inv = Math.max(q.inv || 0, 1.5);
          }
          s.prevDown[q.id] = !!q.downed;
        });
      },
    },
  };

  R.static_bloom = {
    name: 'Static Bloom', desc: 'Every 8th shot is a double-damage piercing bolt.',
    on: {
      fire(p, b) {
        if (b.item) return;
        const s = st(p);
        s.bloomN = (s.bloomN || 0) + 1;
        if (s.bloomN % 8) return;
        b.dmg *= 2; b.pierce = (b.pierce || 0) + 3; b.size = (b.size || 4) * 1.5; b.color = '#c9a6ff';
      },
    },
  };

  R.overflow_halo = {
    name: 'Overflow Halo', desc: 'At max Flow, your shots gently seek.',
    on: { fire(p, b) { if (p.flow >= 5) b.home = (b.home || 0) + 2.5; } },
  };

  // Plain stat relics.
  R.keen_filament = { name: 'Keen Filament', desc: '+12% damage.', apply(s) { s.dmg *= 1.12; } };
  R.quick_coil = { name: 'Quickspring Coil', desc: '+12% fire rate.', apply(s) { s.fire *= 1.12; } };
  R.feather_engine = {
    name: 'Feather Engine', desc: 'Dash recharges 0.2s faster. +8% move speed.',
    apply(s) { s.dashCd = Math.max(0.3, s.dashCd - 0.2); s.speed *= 1.08; },
  };
  R.graven_plate = {
    name: 'Graven Plate', desc: '+25 max HP.',
    apply(s) { s.maxHp += 25; }, gain(p) { G.heal(p, 25); },
  };
  R.echo_lure = {
    name: 'Echo Lure', desc: 'Echoes drift to you from afar. +15% echoes.',
    apply(s) { s.magnet += 90; s.echo *= 1.15; },
  };
  R.root_siphon = { name: 'Root Siphon', desc: 'Clearing a room restores 8 HP.', apply(s) { s.healClear += 8; } };
  R.cold_core = { name: 'Cold Core', desc: 'Weapons overheat 30% slower.', apply(s) { s.heat *= 0.7; } };
  R.steady_pulse = {
    name: 'Steady Pulse', desc: 'Hits only cost 2 Flow levels.',
    apply(s) { s.flowKeep = Math.min(s.flowKeep, 2); },
  };
  R.flow_catalyst = { name: 'Flow Catalyst', desc: 'Flow builds 40% faster.', apply(s) { s.flowGain *= 1.4; } };

  // =====================================================================
  // GRAFTS — trade-offs: one upside, one downside
  // =====================================================================
  const GR = G.GRAFTS;

  GR.gutvine = {
    name: 'Gutvine', up: '+30% damage.', down: 'Take 25% more damage.',
    apply(s) { s.dmg *= 1.3; s.taken *= 1.25; },
  };
  GR.mirevein = {
    name: 'Mirevein', up: 'Clearing a room restores 15 HP.', down: '-20 max HP.',
    apply(s) { s.healClear += 15; s.maxHp = Math.max(20, s.maxHp - 20); },
  };
  GR.quillspine = {
    name: 'Quillspine', up: '+1 projectile per shot.', down: '-15% fire rate.',
    apply(s) { s.proj += 1; s.fire *= 0.85; },
  };
  GR.driftlung = {
    name: 'Driftlung', up: 'Dash recharges 40% faster.', down: 'Enemy bullets fly 12% faster.',
    apply(s) { s.dashCd *= 0.6; s.bspd *= 1.12; },
  };
  GR.coinmaw = {
    name: 'Coinmaw', up: '+50% echoes.', down: 'Healing is 30% weaker.',
    apply(s) { s.echo *= 1.5; s.healMul *= 0.7; },
  };
  GR.leechroot = {
    name: 'Leechroot', up: 'Kills restore 2 HP.', down: 'Health drops are half as common.',
    apply(s) { s.dropHeal *= 0.5; },
    on: { kill(p) { G.heal(p, 2); } },
  };
  GR.hotblood = {
    name: 'Hotblood', up: '+25% fire rate.', down: 'Weapons heat 40% faster.',
    apply(s) { s.fire *= 1.25; s.heat *= 1.4; },
  };
  GR.thornskin = {
    name: 'Thornskin', up: 'Getting hit sprays 10 thorns.', down: '-10% move speed.',
    apply(s) { s.speed *= 0.9; },
    on: {
      hurt(p) {
        if (busy || !ready(p, 'thorn', 0.4)) return;
        for (let i = 0; i < 10; i++) {
          shot(p, p.x, p.y, i * TAU / 10, 420, dmgOf(p, 14), { size: 4, color: '#9dff6b', life: 0.9, pierce: 1 });
        }
      },
    },
  };
  GR.paleglow = {
    name: 'Paleglow', up: 'Shots pierce 1 more enemy.', down: 'Alt-fire cooldown +40%.',
    apply(s) { s.pierce += 1; s.altCd *= 1.4; },
  };
  GR.hushmoth = {
    name: 'Hushmoth', up: 'Flow builds 60% faster.', down: '-15 max HP.',
    apply(s) { s.flowGain *= 1.6; s.maxHp = Math.max(20, s.maxHp - 15); },
  };

  // =====================================================================
  // FAULTS — afflictions; core tracks `clear` progress and removes them
  // =====================================================================
  const F = G.FAULTS;

  F.sluggish_coil = {
    name: 'Sluggish Coil', desc: 'Dash recharges twice as slowly.',
    apply(s) { s.dashCd *= 2; }, clear: { type: 'kills', n: 15 },
  };
  F.thin_blood = {
    name: 'Thin Blood', desc: 'All healing is halved.',
    apply(s) { s.healMul *= 0.5; }, clear: { type: 'rooms', n: 3 },
  };
  F.quickened_hail = {
    name: 'Quickened Hail', desc: 'Enemy bullets fly 20% faster.',
    apply(s) { s.bspd *= 1.2; }, clear: { type: 'kills', n: 20 },
  };
  F.leaking_purse = {
    name: 'Leaking Purse', desc: 'Getting hit spills 8 echoes.',
    clear: { type: 'echoes', n: 60 },
    on: {
      hurt(p) {
        const have = typeof p.echoes === 'number' ? p.echoes : 8;
        const n = Math.min(8, Math.floor(have));
        if (n > 0) { G.addEchoes(p, -n); G.text(p.x, p.y - 24, '-' + n, '#ffd76b'); }
      },
    },
  };
  F.fever_chamber = {
    name: 'Fever Chamber', desc: 'Weapons heat 60% faster.',
    apply(s) { s.heat *= 1.6; }, clear: { type: 'kills', n: 18 },
  };
  F.brittle_shell = {
    name: 'Brittle Shell', desc: 'Take 25% more damage.',
    apply(s) { s.taken *= 1.25; }, clear: { type: 'rooms', n: 2 },
  };
  F.jammed_relay = {
    name: 'Jammed Relay', desc: 'Alt-fire cooldown +75%.',
    apply(s) { s.altCd *= 1.75; }, clear: { type: 'kills', n: 12 },
  };
  F.leaden_limbs = {
    name: 'Leaden Limbs', desc: 'Move 15% slower.',
    apply(s) { s.speed *= 0.85; }, clear: { type: 'rooms', n: 2 },
  };
  F.dim_sense = {
    name: 'Dim Sense', desc: 'Echo pull shrinks. Echo gains -25%.',
    apply(s) { s.magnet = Math.min(s.magnet, 25); s.echo *= 0.75; }, clear: { type: 'echoes', n: 40 },
  };

  // =====================================================================
  // CONSUMABLES — one carried at a time
  // =====================================================================
  const C = G.CONSUMABLES;

  C.mending_vial = {
    name: 'Mending Vial', desc: 'Restore 35 HP.', color: '#5dffa1',
    use(p) { G.heal(p, 35); G.particles(p.x, p.y, 20, '#5dffa1', 160, 0.6, 3); sfx('heal'); },
  };
  C.phase_shard = {
    name: 'Phase Shard', desc: 'Become untouchable for 3 seconds.', color: '#9fe8ff',
    use(p) { p.inv = Math.max(p.inv || 0, 3); G.particles(p.x, p.y, 24, '#9fe8ff', 200, 0.6, 3); sfx('dash'); },
  };
  C.hush_charge = {
    name: 'Hush Charge', desc: 'Erase every enemy bullet and blast around you.', color: '#fff2a8',
    use(p) {
      G.clearBullets(p.x, p.y, Infinity);
      boom(p.x, p.y, 200, dmgOf(p, 60), p, '#fff2a8');
      G.shake(10); sfx('explode');
    },
  };
  C.fury_draught = {
    name: 'Fury Draught', desc: '+50% damage for 10 seconds.', color: '#ff5d5d',
    use(p) { p.tempDmg = { mult: 1.5, t: 10 }; G.text(p.x, p.y - 24, 'FURY', '#ff5d5d'); sfx('pickup'); },
  };
  C.lodestone = {
    name: 'Lodestone', desc: 'Pull in every echo for 8 seconds.', color: '#ffd76b',
    use(p) { p.tempMagnet = { px: 2000, t: 8 }; G.text(p.x, p.y - 24, 'PULL', '#ffd76b'); sfx('pickup'); },
  };
  C.swarm_jar = {
    name: 'Swarm Jar', desc: 'Release 14 hunting motes.', color: '#c9a6ff',
    use(p) {
      for (let i = 0; i < 14; i++) {
        shot(p, p.x, p.y, i * TAU / 14, 300, dmgOf(p, 18), { size: 5, color: '#c9a6ff', life: 3, home: 6 });
      }
      sfx('shoot_lobber');
    },
  };

  // =====================================================================
  // ALT-FIRES — rolled per gun, on cooldown. Big, readable, play out over time.
  // Damage here is called directly (not from a hook), so kill/hit relics still react to it.
  // =====================================================================
  const A = G.ALTS;
  const angDiff = (a, b) => { let d = (b - a) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; };
  const fwd = (p, d) => ({ x: p.x + Math.cos(p.aim) * d, y: p.y + Math.sin(p.aim) * d });
  const alive = (e) => !e.dead && !(e.spawnT > 0);
  // A free spot up to `d` px along the aim (steps back out of obstacles).
  function aimSpot(p, d, r = 14) {
    for (let k = d; k >= 20; k -= 20) {
      const q = clampIn(p.x + Math.cos(p.aim) * k, p.y + Math.sin(p.aim) * k, r);
      if (!G.inObstacle(q.x, q.y, r)) return q;
    }
    return { x: p.x, y: p.y };
  }
  // Remove enemy bullets within `r` of a polyline; returns how many were eaten.
  function eatAlong(pts, r) {
    let n = 0;
    for (let i = G.ebul.length - 1; i >= 0; i--) {
      const b = G.ebul[i];
      for (let j = 1; j < pts.length; j++) {
        const a = pts[j - 1], c = pts[j];
        if (segDist(b.x, b.y, a.x, a.y, c.x, c.y) < r + b.r) {
          if (n < 30) G.particles(b.x, b.y, 1, b.c, 60, 0.25, b.r * 0.6);
          G.ebul.splice(i, 1); n++; break;
        }
      }
    }
    return n;
  }
  function strokeLayers(ctx, pts, c, wid, alpha = 1) {
    ctx.globalCompositeOperation = 'lighter'; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (const [lw, cc] of [[wid * 3, G.hexA(c, 0.22 * alpha)], [wid * 1.3, G.hexA(c, 0.9 * alpha)], [wid * 0.45, G.hexA('#ffffff', alpha)]]) {
      ctx.strokeStyle = cc; ctx.lineWidth = lw; ctx.beginPath();
      pts.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y))); ctx.stroke();
    }
  }
  const glowAt = (ctx, x, y, c, r) => { const s = G.glow(c, r); ctx.drawImage(s, x - 3 * r, y - 3 * r, 6 * r, 6 * r); };

  // 1. Sustained beam that follows your aim and cuts bullets.
  A.sunder_beam = {
    name: 'Sunder Beam', desc: 'Channel a heavy beam for 1.6s. It cuts bullets.', cd: 10,
    fire(p) {
      const c = '#ff9de2', S = { pts: null };
      let acc = 0;
      const step = (dt) => {
        if (p.downed) { S.pts = null; return; }
        const m = fwd(p, 18);
        S.pts = G.wfx.ray(m.x, m.y, p.aim, 780, 0);
        eatAlong(S.pts, 14);
        acc += dt;
        while (acc >= 0.07) {
          acc -= 0.07;
          for (const h of G.wfx.alongPath(S.pts, 16)) { G.damageEnemy(h.e, dmgOf(p, 11), p); G.particles(h.e.x, h.e.y, 2, c, 160, 0.25, 2); }
        }
        if (Math.random() < 0.3) G.shake(2);
      };
      step(0);
      G.over(1.6, step);
      G.fx.push({ t: 0, dur: 1.6, draw(ctx, k) {
        if (!S.pts) return;
        const wid = 13 * (k < 0.1 ? k / 0.1 : k > 0.85 ? (1 - k) / 0.15 : 1) * (1 + 0.15 * Math.sin(k * 120));
        strokeLayers(ctx, S.pts, c, wid);
        const e = S.pts[S.pts.length - 1]; glowAt(ctx, e.x, e.y, c, 12);
        glowAt(ctx, S.pts[0].x, S.pts[0].y, '#ffffff', 9);
      } });
      sfx('shoot_rail');
    },
  };

  // 2. Volley of heavy rounds down the aim line.
  A.hammer_volley = {
    name: 'Hammer Volley', desc: 'Ten heavy rounds in half a second.', cd: 8,
    fire(p) {
      for (let i = 0; i < 10; i++) {
        G.after(i * 0.05, () => {
          if (p.downed) return;
          const m = fwd(p, 18);
          G.pShot(p, m.x, m.y, p.aim + (Math.random() - 0.5) * 0.06, 1300, dmgOf(p, 26), { size: 4.5, pierce: 1, color: '#fff2a8', life: 0.9 });
          G.particles(m.x, m.y, 3, '#fff2a8', 120, 0.08, 5);
          p.vx -= Math.cos(p.aim) * 25; p.vy -= Math.sin(p.aim) * 25;
          G.shake(2); sfx('shoot_rail');
        });
      }
    },
  };

  // 3. Gravity well: drags foes and bullets in for 1.6s, grinds them, then bursts.
  A.undertow_well = {
    name: 'Undertow Well', desc: 'A well drags foes and bullets in, then bursts.', cd: 11,
    fire(p) {
      const c = '#b07bff', from = fwd(p, 18), to = aimSpot(p, 280), S = { x: from.x, y: from.y, on: false };
      G.over(0.22, (dt, k) => { S.x = from.x + (to.x - from.x) * k; S.y = from.y + (to.y - from.y) * k; }, () => {
        S.x = to.x; S.y = to.y; S.on = true; G.shake(4); sfx('explode');
        let acc = 0;
        G.over(1.6, (dt) => {
          for (const e of G.enemies) {
            if (!alive(e)) continue;
            const dx = S.x - e.x, dy = S.y - e.y, d = Math.hypot(dx, dy);
            if (d > 200 || d < 8) continue;
            const pull = (e.isBoss ? 40 : 300) * dt, nx = e.x + dx / d * Math.min(pull, d - 8), ny = e.y + dy / d * Math.min(pull, d - 8);
            if (!G.inObstacle(nx, ny, e.r)) { e.x = nx; e.y = ny; }
          }
          for (let i = G.ebul.length - 1; i >= 0; i--) {
            const b = G.ebul[i], d = Math.hypot(S.x - b.x, S.y - b.y);
            if (d < 40) { G.particles(b.x, b.y, 1, c, 60, 0.2, 2); G.ebul.splice(i, 1); }
            else if (d < 240) { const ta = Math.atan2(S.y - b.y, S.x - b.x); b.a += Math.max(-5 * dt, Math.min(5 * dt, angDiff(b.a, ta))); }
          }
          acc += dt;
          while (acc >= 0.1) { acc -= 0.1; for (const e of G.enemies) if (alive(e) && Math.hypot(e.x - S.x, e.y - S.y) < 110 + e.r) G.damageEnemy(e, dmgOf(p, 9), p); }
        }, () => {
          S.on = false;
          G.explode(S.x, S.y, 150, dmgOf(p, 80), p, c); G.clearBullets(S.x, S.y, 150); G.shake(8);
        });
      });
      G.fx.push({ t: 0, dur: 1.85, draw(ctx, k) {
        const T = k * 1.85;
        if (!S.on && T < 0.25) { glowAt(ctx, S.x, S.y, c, 8); return; }
        ctx.globalCompositeOperation = 'lighter';
        for (let i = 0; i < 4; i++) {                                     // inward spiralling rings
          const f = ((T * 1.6 + i / 4) % 1), r = 200 * (1 - f);
          ctx.strokeStyle = G.hexA(c, 0.5 * f); ctx.lineWidth = 2 + 3 * f;
          ctx.beginPath(); ctx.arc(S.x, S.y, r, T * 3 + i, T * 3 + i + Math.PI * 1.4); ctx.stroke();
        }
        ctx.globalCompositeOperation = 'source-over';
        ctx.fillStyle = '#05030c'; ctx.beginPath(); ctx.arc(S.x, S.y, 16 + Math.sin(T * 20) * 2, 0, TAU); ctx.fill();
        ctx.globalCompositeOperation = 'lighter';
        ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(S.x, S.y, 18, 0, TAU); ctx.stroke();
        glowAt(ctx, S.x, S.y, c, 14);
      } });
    },
  };

  // 4. Swarm of homing micro-missiles that fan out, then dive.
  A.hornet_swarm = {
    name: 'Hornet Swarm', desc: 'Twelve seeker missiles fan out, then dive.', cd: 9,
    fire(p) {
      const c = '#ffd76b';
      for (let i = 0; i < 12; i++) {
        G.after(i * 0.03, () => {
          if (p.downed) return;
          const side = i % 2 ? 1 : -1, a = p.aim + side * (0.8 + Math.random() * 0.6);
          G.pShot(p, p.x, p.y, a, 320, dmgOf(p, 20), {
            size: 3.5, color: c, life: 2.6, explode: 34,
            tick: (b, dt) => {
              if (b.t > 0.18 && !b.home) b.home = 9;
              const sp = Math.hypot(b.vx, b.vy); if (sp < 720) { const k = (sp + 900 * dt) / (sp || 1); b.vx *= k; b.vy *= k; }
              if (Math.random() < 0.5) G.particles(b.x, b.y, 1, '#ff8a3d', 30, 0.25, 2);
            },
            draw: (ctx, b) => {
              const sp = Math.hypot(b.vx, b.vy) || 1, ux = b.vx / sp, uy = b.vy / sp;
              strokeLayers(ctx, [{ x: b.x - ux * 12, y: b.y - uy * 12 }, { x: b.x, y: b.y }], c, 2.6);
              glowAt(ctx, b.x, b.y, c, 4);
            },
          });
          if (i % 3 === 0) sfx('shoot_needle');
        });
      }
    },
  };

  // 5. Shield wall held in front of you; eats bullets, then fires them back as a spread.
  A.bulwark = {
    name: 'Bulwark', desc: 'Hold up a wall that eats bullets, then fires back.', cd: 12,
    fire(p) {
      const c = '#7fe8ff', S = { pts: null, eaten: 0, flash: 0 }, hitT = new Map();
      const place = () => {
        const cx = p.x + Math.cos(p.aim) * 46, cy = p.y + Math.sin(p.aim) * 46, nx = -Math.sin(p.aim), ny = Math.cos(p.aim), pts = [];
        for (let i = -4; i <= 4; i++) {                                    // slight curve around the player
          const t = i / 4, bend = (1 - t * t) * 10;
          pts.push({ x: cx + nx * 82 * t + Math.cos(p.aim) * bend, y: cy + ny * 82 * t + Math.sin(p.aim) * bend });
        }
        S.pts = pts;
      };
      place();
      G.over(3.5, (dt) => {
        if (p.downed) return;
        place();
        const n = eatAlong(S.pts, 9);
        if (n) { S.eaten += n; S.flash = 0.12; }
        S.flash = Math.max(0, S.flash - dt);
        for (const e of G.enemies) {
          if (!alive(e)) continue;
          let d = Infinity; for (let j = 1; j < S.pts.length; j++) d = Math.min(d, segDist(e.x, e.y, S.pts[j - 1].x, S.pts[j - 1].y, S.pts[j].x, S.pts[j].y));
          if (d > e.r + 8) continue;
          const last = hitT.get(e) || -1, t = clock();
          if (t - last < 0.25 && t >= last) continue;
          hitT.set(e, t); G.damageEnemy(e, dmgOf(p, 20), p);
          if (!e.isBoss) { e.vx += Math.cos(p.aim) * 320; e.vy += Math.sin(p.aim) * 320; }
        }
      }, () => {
        if (p.downed) return;
        const n = Math.min(24, 6 + S.eaten), m = fwd(p, 30);
        for (let i = 0; i < n; i++) G.pShot(p, m.x, m.y, p.aim + (i / (n - 1) - 0.5) * 1.2, 900, dmgOf(p, 16), { size: 3.5, color: c, life: 0.8 });
        G.text(p.x, p.y - 28, 'RETURN ×' + n, c); G.shake(5); sfx('shoot_scatter');
      });
      G.fx.push({ t: 0, dur: 3.5, draw(ctx, k) {
        if (!S.pts || p.downed) return;
        const a = (k > 0.9 ? (1 - k) / 0.1 : 1) * (0.75 + 0.25 * Math.sin(k * 60));
        strokeLayers(ctx, S.pts, S.flash > 0 ? '#ffffff' : c, 6 + (S.flash > 0 ? 3 : 0), a);
        ctx.globalAlpha = 0.5 * a; ctx.fillStyle = G.hexA(c, 0.35);
        for (let j = 0; j < S.pts.length; j += 2) glowAt(ctx, S.pts[j].x, S.pts[j].y, c, 4);
      } });
    },
  };

  // 6. Sticky charge: clings to the first foe it hits (or the floor), then detonates.
  A.limpet_charge = {
    name: 'Limpet Charge', desc: 'A sticky bomb clings to a foe, then detonates.', cd: 9,
    fire(p) {
      const c = '#ff5d5d', m = fwd(p, 18);
      const arm = (e, x, y) => {
        const S = { x, y, e };
        G.over(1.0, () => { if (S.e && !S.e.dead) { S.x = S.e.x; S.y = S.e.y; } }, () => {
          G.explode(S.x, S.y, 125, dmgOf(p, 170), p, c); G.clearBullets(S.x, S.y, 125); G.shake(9);
          G.particles(S.x, S.y, 30, '#ffb36b', 380, 0.5, 3);
        });
        G.fx.push({ t: 0, dur: 1.0, draw(ctx, k) {
          const blink = Math.floor(k * (6 + k * 18)) % 2 === 0;
          glowAt(ctx, S.x, S.y, blink ? '#ffffff' : c, 7 + 4 * k);
          ctx.globalCompositeOperation = 'lighter'; ctx.strokeStyle = G.hexA(c, 0.6); ctx.lineWidth = 2;
          ctx.beginPath(); ctx.arc(S.x, S.y, 125 * (1 - k) + 14, 0, TAU); ctx.stroke();
          ctx.setLineDash([4, 6]); ctx.strokeStyle = G.hexA(c, 0.3); ctx.beginPath(); ctx.arc(S.x, S.y, 125, 0, TAU); ctx.stroke();
        } });
        sfx('block');
      };
      G.pShot(p, m.x, m.y, p.aim, 720, dmgOf(p, 10), {
        size: 6, color: c, life: 0.55,
        onHit: (b, e) => arm(e, e.x, e.y),
        onEnd: (b) => arm(null, b.x, b.y),
        draw: (ctx, b) => glowAt(ctx, b.x, b.y, c, 6),
      });
      sfx('shoot_lobber');
    },
  };

  // 7. Expanding ring: wipes bullets as it grows and slams each foe once.
  A.shatter_nova = {
    name: 'Shatter Nova', desc: 'A ring bursts out, wiping bullets and foes.', cd: 8,
    fire(p) {
      const c = '#9fe8ff', cx = p.x, cy = p.y, hit = new Set(), R = 240;
      G.over(0.35, (dt, k) => {
        const r = R * k;
        G.clearBullets(cx, cy, r);
        for (const e of G.enemies) {
          if (!alive(e) || hit.has(e) || Math.hypot(e.x - cx, e.y - cy) > r + e.r) continue;
          hit.add(e); G.damageEnemy(e, dmgOf(p, 90), p);
          if (!e.isBoss) { const a = Math.atan2(e.y - cy, e.x - cx); e.vx += Math.cos(a) * 520; e.vy += Math.sin(a) * 520; }
        }
      });
      G.fx.push({ t: 0, dur: 0.45, draw(ctx, k) {
        const r = R * Math.min(1, k / 0.78);
        ctx.globalCompositeOperation = 'lighter';
        ctx.strokeStyle = G.hexA(c, 0.9 * (1 - k)); ctx.lineWidth = 14 * (1 - k) + 2;
        ctx.beginPath(); ctx.arc(cx, cy, r, 0, TAU); ctx.stroke();
        ctx.strokeStyle = G.hexA('#ffffff', 0.8 * (1 - k)); ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(cx, cy, r * 0.94, 0, TAU); ctx.stroke();
      } });
      G.shake(7); sfx('explode');
    },
  };

  // 8. Blink strike: fold space along your aim, cutting through anything in between.
  A.fold_step = {
    name: 'Fold Step', desc: 'Blink ahead, slicing all in between.', cd: 9,
    fire(p) {
      const c = '#ff9de2', ox = p.x, oy = p.y, r = p.r || 10;
      let dest = null;
      for (let d = 240; d >= 40; d -= 20) {
        const q = clampIn(ox + Math.cos(p.aim) * d, oy + Math.sin(p.aim) * d, r);
        if (!G.inObstacle(q.x, q.y, r)) { dest = q; break; }
      }
      if (dest) { p.x = dest.x; p.y = dest.y; p.vx = 0; p.vy = 0; }
      for (const e of G.enemies) if (alive(e) && segDist(e.x, e.y, ox, oy, p.x, p.y) < e.r + 18) G.damageEnemy(e, dmgOf(p, 50), p);
      G.explode(ox, oy, 80, dmgOf(p, 40), p, c);
      G.explode(p.x, p.y, 95, dmgOf(p, 55), p, c);
      G.clearBullets(p.x, p.y, 110);
      p.inv = Math.max(p.inv || 0, 0.5);
      const nx = p.x, ny = p.y;
      G.fx.push({ t: 0, dur: 0.4, draw(ctx, k) {
        strokeLayers(ctx, [{ x: ox, y: oy }, { x: nx, y: ny }], c, 10 * (1 - k), 1 - k);
        for (let i = 1; i < 5; i++) {                                     // afterimages
          const t = i / 5; ctx.globalAlpha = (1 - k) * 0.5;
          glowAt(ctx, ox + (nx - ox) * t, oy + (ny - oy) * t, c, 6);
        }
      } });
      G.shake(5); sfx('dash2');
    },
  };

  // 9. Tesla pylon: planted ahead, zaps up to 3 foes for 4 seconds.
  A.tesla_snare = {
    name: 'Tesla Snare', desc: 'Plant a pylon that zaps 3 foes for 4s.', cd: 11,
    fire(p) {
      const c = '#9fd8ff', S = aimSpot(p, 170, 16);
      let acc = 0;
      G.over(4, (dt) => {
        acc += dt;
        while (acc >= 0.25) {
          acc -= 0.25;
          const near = G.enemies.filter((e) => alive(e) && Math.hypot(e.x - S.x, e.y - S.y) < 240 + e.r && G.wfx.clearLine(S.x, S.y, e.x, e.y))
            .sort((a, b) => Math.hypot(a.x - S.x, a.y - S.y) - Math.hypot(b.x - S.x, b.y - S.y)).slice(0, 3);
          near.forEach((e) => { G.wfx.zap(S.x, S.y - 18, e.x, e.y, c, 2.2, 0.16); G.damageEnemy(e, dmgOf(p, 14), p); });
          if (near.length) sfx('shoot_needle');
        }
      });
      G.fx.push({ t: 0, dur: 4, draw(ctx, k) {
        const T = k * 4, a = k > 0.92 ? (1 - k) / 0.08 : 1;
        ctx.globalAlpha = a;
        ctx.fillStyle = '#0d1824'; ctx.strokeStyle = c; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(S.x, S.y - 24); ctx.lineTo(S.x + 9, S.y); ctx.lineTo(S.x, S.y + 8); ctx.lineTo(S.x - 9, S.y); ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.globalCompositeOperation = 'lighter';
        glowAt(ctx, S.x, S.y - 18, c, 5 + Math.sin(T * 30) * 1.5);
        ctx.strokeStyle = G.hexA(c, 0.12); ctx.lineWidth = 1.5; ctx.setLineDash([3, 9]);
        ctx.beginPath(); ctx.arc(S.x, S.y, 240, T * 0.5, T * 0.5 + TAU); ctx.stroke();
      } });
      sfx('block');
    },
  };

  // =====================================================================
  // WEAPON TRAITS — unlocked by kills with that gun type, rolled on drops.
  // Gun-specific ones are listed first, so a gun's first unlock is its own.
  // Generic traits also work on the hold guns (bow, burst rifle, beam): see weapons.js.
  // =====================================================================
  const TR = G.TRAITS;
  const add = (w, k, v) => { w[k] = (w[k] || 0) + v; };
  const mul = (w, k, v) => { if (typeof w[k] === 'number') w[k] *= v; };

  // --- generic ---
  TR.ricochet = { name: 'Ricochet', desc: 'Shots bounce twice. Beams reflect, arcs jump.', weapons: null, apply(w) { add(w, 'bounce', 2); } };
  TR.seeker = { name: 'Seeker', desc: 'Shots curve toward foes. Beams and arcs aim-assist.', weapons: null, apply(w) { add(w, 'home', 2.5); } };
  TR.hot_load = { name: 'Hot Load', desc: '+15% damage.', weapons: null, apply(w) { mul(w, 'dmg', 1.15); } };
  TR.swift_rounds = { name: 'Long Reach', desc: '+30% shot speed, beam length and arc range.', weapons: null, apply(w) { mul(w, 'speed', 1.3); } };
  TR.heat_sink = { name: 'Heat Sink', desc: 'Builds 30% less heat.', weapons: null, apply(w) { mul(w, 'heat', 0.7); } };
  TR.hair_trigger = { name: 'Hair Trigger', desc: '+15% fire rate, draw speed and beam ticks.', weapons: null, apply(w) { mul(w, 'rate', 1.15); } };

  TR.keen_edge = {
    name: 'Keen Edge', desc: '12% of shots crit for 2.5x damage.', weapons: null,
    on: {
      fire(p, b) {
        if (Math.random() >= 0.12) return;
        b.dmg *= 2.5; b.color = '#fff2a8'; b.size = (b.size || 4) * 1.3; b.crit = true;
      },
    },
  };
  TR.leech = {
    name: 'Leech Rounds', desc: 'Hits mend 1 HP (at most twice a second).', weapons: null,
    on: { hit(p) { if (ready(p, 'leech', 0.5)) G.heal(p, 1); } },
  };
  TR.death_arc = {
    name: 'Death Arc', desc: 'Kills arc lightning to 2 nearby foes.', weapons: null,
    on: {
      kill(p, e) {
        if (busy) return;
        const near = (G.enemies || [])
          .filter((o) => o !== e && !o.dead && Math.hypot(o.x - e.x, o.y - e.y) < 220)
          .sort((a, b) => Math.hypot(a.x - e.x, a.y - e.y) - Math.hypot(b.x - e.x, b.y - e.y))
          .slice(0, 2);
        near.forEach((o) => {
          if (G.wfx) G.wfx.zap(e.x, e.y, o.x, o.y, '#7fd8ff', 2, 0.15);
          hurtEnemy(o, dmgOf(p, 22), p);
        });
      },
    },
  };
  TR.splitter = {
    name: 'Splitter', desc: 'Hits split into 2 shards.', weapons: null,
    on: {
      hit(p, e, dmg) {
        if (busy || !ready(p, 'split', 0.12)) return;
        const a = Math.atan2(e.y - p.y, e.x - p.x), off = (e.r || 12) + 6;
        [-0.6, 0.6].forEach((da) => {
          const ang = a + da;
          shot(p, e.x + Math.cos(ang) * off, e.y + Math.sin(ang) * off, ang, 480,
            Math.max(2, (dmg || 6) * 0.4), { size: 3, color: '#ffb36b', life: 0.6 });
        });
      },
    },
  };

  // --- gun-specific (extra `w` fields are read by weapons.js) ---
  TR.twin_chamber = {
    name: 'Twin Chamber', desc: 'Fires two rounds at once, slightly spread.', weapons: ['carbine'],
    apply(w) { w.count = (w.count || 1) + 1; add(w, 'spread', 0.05); mul(w, 'dmg', 0.65); mul(w, 'heat', 1.1); },
  };
  TR.long_barrel = {
    name: 'Long Barrel', desc: 'Tighter, faster, longer shots. +10% damage.', weapons: ['carbine'],
    apply(w) { mul(w, 'speed', 1.25); mul(w, 'life', 1.3); mul(w, 'spread', 0.4); mul(w, 'dmg', 1.1); },
  };
  TR.wide_choke = {
    name: 'Wide Choke', desc: '+2 pellets per blast.', weapons: ['breacher'],
    apply(w) { w.count = (w.count || 9) + 2; mul(w, 'spread', 1.12); },
  };
  TR.slug_kick = {
    name: 'Slug Kick', desc: 'Pellets pierce once and hurl foes back.', weapons: ['breacher'],
    apply(w) { add(w, 'pierce', 1); w.kb = 260; },
  };
  TR.hot_spin = {
    name: 'Hot Spin', desc: 'Reaches full spin twice as fast.', weapons: ['torrent'],
    apply(w) { w.spinUp = 2; },
  };
  TR.tungsten_feed = {
    name: 'Tungsten Feed', desc: 'Rounds pierce 1 foe. +10% damage.', weapons: ['torrent'],
    apply(w) { add(w, 'pierce', 1); mul(w, 'dmg', 1.1); },
  };
  TR.quick_draw = {
    name: 'Quick Draw', desc: 'Draw 35% faster.', weapons: ['longbow'],
    apply(w) { w.chargeMul = 1.35; },
  };
  TR.split_nock = {
    name: 'Split Nock', desc: 'Full draws loose 2 extra arrows.', weapons: ['longbow'],
    apply(w) { w.splitNock = true; },
  };
  TR.fanned_hammer = {
    name: 'Fanned Hammer', desc: 'Every 6th shot fans out 4 extra rounds.', weapons: ['twinfang'],
    apply(w) { w.fanEvery = 6; },
  };
  TR.snakebite = {
    name: 'Snakebite', desc: 'Hits have a 10% chance to bite for 2x more.', weapons: ['twinfang'],
    on: {
      hit(p, e, dmg) {
        if (busy || e.dead || Math.random() >= 0.1) return;
        G.particles(e.x, e.y, 5, '#b8ff6b', 150, 0.3, 2.5);
        hurtEnemy(e, (dmg || 10) * 2, p);
      },
    },
  };
  TR.forked_arc = {
    name: 'Forked Arc', desc: 'Arcs jump to 2 more foes.', weapons: ['stormcoil'],
    apply(w) { add(w, 'chains', 2); },
  };
  TR.live_wire = {
    name: 'Live Wire', desc: 'Jumps keep full damage.', weapons: ['stormcoil'],
    apply(w) { w.chainKeep = 1; },
  };
  TR.four_beat = {
    name: 'Four-Beat', desc: 'Four-round bursts.', weapons: ['pulsar'],
    apply(w) { w.burst = 4; mul(w, 'heat', 1.15); },
  };
  TR.metronome = {
    name: 'Metronome', desc: 'Wider beat window, bigger beat bonus.', weapons: ['pulsar'],
    apply(w) { w.beatBonus = true; },
  };
  TR.deep_blast = {
    name: 'Deep Blast', desc: 'Grenade blasts 40% wider.', weapons: ['hailstorm'],
    apply(w) { mul(w, 'explode', 1.4); },
  };
  TR.long_cylinder = {
    name: 'Long Cylinder', desc: 'Nine shells before reloading.', weapons: ['hailstorm'],
    apply(w) { w.shells = 9; },
  };
  TR.focus_lens = {
    name: 'Focus Lens', desc: 'Beam heats up twice as fast.', weapons: ['lumen'],
    apply(w) { w.rampMul = 2; },
  };
  TR.prism = {
    name: 'Prism', desc: 'Two side beams at half power.', weapons: ['lumen'],
    apply(w) { w.prism = true; mul(w, 'heat', 1.15); },
  };
})();
