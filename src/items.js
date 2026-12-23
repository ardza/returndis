// LOOPBORN — items: relics, grafts, faults, consumables, alt-fires, weapon traits.
//
// Extra player fields this file relies on (core should honour / tolerate them):
//   p.tempDmg    = { mult, t }  damage-boost consumable. Core multiplies player damage by `mult`
//                               while t > 0 and counts t down (seconds).
//   p.tempMagnet = { px, t }    echo-magnet consumable. Core uses max(stats.magnet, px) while t > 0
//                               and counts t down.
//   p.inv        (s)            invulnerability timer, set by consumables / alts / relics.
//   p.shield     (0|1)          set to 1 while the Hollow Ward relic is charged. If core's hurtPlayer
//                               consumes it (shield--, negate the hit), the relic notices and recharges.
//                               If core ignores it, the relic's hurt hook refunds the damage instead.
//   p.echoes     (number)       read (never written) by the Leaking Purse fault; falls back to 8.
//   p._it        {}             private per-player item state owned by this file (timers, flags).
//
// Damage numbers passed to G.pShot / G.explode / G.damageEnemy here are already multiplied by
// p.stats.dmg, so core should not scale them again.
(() => {
  'use strict';
  const G = window.G;

  // ---------- small helpers ----------
  const TAU = Math.PI * 2;
  const st = (p) => p._it || (p._it = {});                       // per-player scratch state
  const dmgOf = (p, base) => base * ((p.stats && p.stats.dmg) || 1);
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
      hurt(p, dmg) {
        const s = st(p);
        if (!s.ward || !(dmg > 0)) return;
        s.ward = false; s.wardT = 20; p.shield = 0;
        p.hp = Math.min(p.maxHp, p.hp + dmg);                               // refund the hit
        if (p.downed && p.hp > 0) p.downed = false;
        p.inv = Math.max(p.inv || 0, 0.8);
        G.particles(p.x, p.y, 18, '#9fe8ff', 220, 0.5, 3);
        G.text(p.x, p.y - 20, 'WARDED', '#9fe8ff');
      },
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
        sfx('blast');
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
    use(p) { p.inv = Math.max(p.inv || 0, 3); G.particles(p.x, p.y, 24, '#9fe8ff', 200, 0.6, 3); sfx('phase'); },
  };
  C.hush_charge = {
    name: 'Hush Charge', desc: 'Erase every enemy bullet and blast around you.', color: '#fff2a8',
    use(p) {
      G.clearBullets(p.x, p.y, Infinity);
      boom(p.x, p.y, 200, dmgOf(p, 60), p, '#fff2a8');
      G.shake(10); sfx('blast');
    },
  };
  C.fury_draught = {
    name: 'Fury Draught', desc: '+50% damage for 10 seconds.', color: '#ff5d5d',
    use(p) { p.tempDmg = { mult: 1.5, t: 10 }; G.text(p.x, p.y - 24, 'FURY', '#ff5d5d'); sfx('buff'); },
  };
  C.lodestone = {
    name: 'Lodestone', desc: 'Pull in every echo for 8 seconds.', color: '#ffd76b',
    use(p) { p.tempMagnet = { px: 2000, t: 8 }; G.text(p.x, p.y - 24, 'PULL', '#ffd76b'); sfx('buff'); },
  };
  C.swarm_jar = {
    name: 'Swarm Jar', desc: 'Release 14 hunting motes.', color: '#c9a6ff',
    use(p) {
      for (let i = 0; i < 14; i++) {
        shot(p, p.x, p.y, i * TAU / 14, 300, dmgOf(p, 18), { size: 5, color: '#c9a6ff', life: 3, home: 6 });
      }
      sfx('alt');
    },
  };

  // =====================================================================
  // ALT-FIRES — one per weapon, on cooldown
  // =====================================================================
  const A = G.ALTS;

  A.hush_wave = {
    name: 'Hush Wave', desc: 'Shockwave that erases nearby bullets.', cd: 9,
    fire(p) {
      G.clearBullets(p.x, p.y, 210);
      boom(p.x, p.y, 170, dmgOf(p, 50), p, '#9fe8ff');
      G.particles(p.x, p.y, 40, '#9fe8ff', 420, 0.4, 3);
      G.shake(6); sfx('blast');
    },
  };

  A.wasp_choir = {
    name: 'Wasp Choir', desc: 'Loose 10 homing darts.', cd: 8,
    fire(p) {
      for (let i = 0; i < 10; i++) {
        const a = p.aim + (i - 4.5) * 0.16;
        shot(p, p.x, p.y, a, 340 + i * 12, dmgOf(p, 16), { size: 4, color: '#ffd76b', life: 2.4, home: 5 });
      }
      sfx('alt');
    },
  };

  A.spire_lance = {
    name: 'Spire Lance', desc: 'A heavy bolt that pierces everything.', cd: 7,
    fire(p) {
      shot(p, p.x, p.y, p.aim, 1100, dmgOf(p, 120), { size: 9, color: '#ff9de2', life: 1, pierce: 99 });
      G.shake(4); sfx('alt');
    },
  };

  A.seed_clutch = {
    name: 'Seed Clutch', desc: 'Scatter 5 bursting seed-mines.', cd: 10,
    fire(p) {
      for (let i = 0; i < 5; i++) {
        const a = p.aim + (i - 2) * 0.22;
        shot(p, p.x, p.y, a, 260 + Math.random() * 120, dmgOf(p, 35),
          { size: 7, color: '#9dff6b', life: 0.7, explode: 75 });
      }
      sfx('alt');
    },
  };

  // Instant beam: hits everything along a line and cuts bullets on its path.
  A.arc_tether = {
    name: 'Arc Tether', desc: 'Instant beam that cuts foes and bullets.', cd: 8,
    fire(p) {
      const L = 720, cx = Math.cos(p.aim), cy = Math.sin(p.aim);
      const bx = p.x + cx * L, by = p.y + cy * L;
      (G.enemies || []).slice().forEach((e) => {
        if (!e.dead && segDist(e.x, e.y, p.x, p.y, bx, by) < (e.r || 12) + 14) hurtEnemy(e, dmgOf(p, 85), p);
      });
      for (let d = 30; d <= L; d += 45) {
        const x = p.x + cx * d, y = p.y + cy * d;
        if (x < 0 || y < 0 || x > G.W || y > G.H) break;
        G.clearBullets(x, y, 22);
        G.particles(x, y, 2, '#7fd8ff', 60, 0.35, 3);
      }
      G.shake(3); sfx('beam');
    },
  };

  // Collapses a point ahead: drags enemies in, eats bullets, detonates.
  A.collapse_point = {
    name: 'Collapse Point', desc: 'Implode a point: drag foes in, eat bullets.', cd: 11,
    fire(p) {
      const tgt = G.nearestEnemy(p.x + Math.cos(p.aim) * 240, p.y + Math.sin(p.aim) * 240, 200);
      const c = tgt ? { x: tgt.x, y: tgt.y } : clampIn(p.x + Math.cos(p.aim) * 240, p.y + Math.sin(p.aim) * 240, 20);
      (G.enemies || []).forEach((e) => {
        const d = Math.hypot(e.x - c.x, e.y - c.y);
        if (e.dead || d > 280) return;
        const k = e.isBoss ? 0.1 : 0.6;                                    // bosses barely budge
        const nx = e.x + (c.x - e.x) * k, ny = e.y + (c.y - e.y) * k;
        if (!G.inObstacle(nx, ny, e.r || 12)) { e.x = nx; e.y = ny; }
      });
      G.clearBullets(c.x, c.y, 220);
      boom(c.x, c.y, 140, dmgOf(p, 75), p, '#b07bff');
      G.particles(c.x, c.y, 36, '#b07bff', -300, 0.5, 3);
      G.shake(7); sfx('blast');
    },
  };

  // Teleport along aim; blasts at both ends, brief invulnerability.
  A.fold_step = {
    name: 'Fold Step', desc: 'Blink ahead, bursting where you leave and land.', cd: 10,
    fire(p) {
      const ox = p.x, oy = p.y, r = p.r || 10;
      let dest = null;
      for (let d = 220; d >= 40; d -= 20) {
        const q = clampIn(ox + Math.cos(p.aim) * d, oy + Math.sin(p.aim) * d, r);
        if (!G.inObstacle(q.x, q.y, r)) { dest = q; break; }
      }
      boom(ox, oy, 90, dmgOf(p, 45), p, '#ff9de2');
      if (dest) { p.x = dest.x; p.y = dest.y; p.vx = 0; p.vy = 0; }
      G.clearBullets(p.x, p.y, 100);
      boom(p.x, p.y, 90, dmgOf(p, 45), p, '#ff9de2');
      p.inv = Math.max(p.inv || 0, 0.5);
      G.particles(ox, oy, 16, '#ff9de2', 200, 0.4, 3);
      G.particles(p.x, p.y, 16, '#ff9de2', 200, 0.4, 3);
      sfx('blink');
    },
  };

  // =====================================================================
  // WEAPON TRAITS — unlocked through proficiency, rolled on drops
  // =====================================================================
  const TR = G.TRAITS;
  const add = (w, k, v) => { w[k] = (w[k] || 0) + v; };
  const mul = (w, k, v) => { if (typeof w[k] === 'number') w[k] *= v; };

  // --- generic ---
  TR.ricochet = { name: 'Ricochet Rounds', desc: 'Shots bounce off walls twice.', weapons: null, apply(w) { add(w, 'bounce', 2); } };
  TR.seeker = { name: 'Seeker Rounds', desc: 'Shots curve toward enemies.', weapons: null, apply(w) { add(w, 'home', 2.5); } };
  TR.hot_load = { name: 'Hot Load', desc: '+15% damage.', weapons: null, apply(w) { mul(w, 'dmg', 1.15); } };
  TR.swift_rounds = { name: 'Swift Rounds', desc: 'Shots fly 30% faster.', weapons: null, apply(w) { mul(w, 'speed', 1.3); } };
  TR.heat_sink = { name: 'Heat Sink', desc: 'Builds 30% less heat.', weapons: null, apply(w) { mul(w, 'heat', 0.7); } };
  TR.hair_trigger = { name: 'Hair Trigger', desc: '+15% fire rate.', weapons: null, apply(w) { mul(w, 'rate', 1.15); } };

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
          for (let i = 1; i <= 5; i++) {                                   // spark trail along the arc
            const t = i / 6;
            G.particles(e.x + (o.x - e.x) * t, e.y + (o.y - e.y) * t, 1, '#7fd8ff', 40, 0.3, 3);
          }
          hurtEnemy(o, dmgOf(p, 22), p);
        });
      },
    },
  };

  TR.splitter = {
    name: 'Splitter Rounds', desc: 'Hits split into 2 shards.', weapons: null,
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

  // --- weapon-specific ---
  TR.burst_chamber = {
    name: 'Burst Chamber', desc: 'Fires a twin round, slightly spread.', weapons: ['carbine'],
    apply(w) { w.count = (w.count || 1) + 1; add(w, 'spread', 0.05); mul(w, 'dmg', 0.8); },
  };
  TR.wide_choke = {
    name: 'Wide Choke', desc: '+3 pellets per blast.', weapons: ['scatter'],
    apply(w) { w.count = (w.count || 7) + 3; mul(w, 'spread', 1.15); },
  };
  TR.barbed_needles = {
    name: 'Barbed Needles', desc: 'Every 6th hit rips for 25 bonus damage.', weapons: ['needle'],
    on: {
      hit(p, e) {
        if (busy || e.dead) return;
        const s = st(p);
        s.barb = (s.barb || 0) + 1;
        if (s.barb % 6) return;
        G.particles(e.x, e.y, 6, '#ff5d8f', 160, 0.3, 3);
        hurtEnemy(e, dmgOf(p, 25), p);
      },
    },
  };
  TR.deep_blast = {
    name: 'Deep Blast', desc: 'Explosions 40% wider.', weapons: ['lobber'],
    apply(w) { mul(w, 'explode', 1.4); },
  };
  TR.overpierce = {
    name: 'Overpierce', desc: 'Pierces 3 more foes. +10% damage.', weapons: ['rail'],
    apply(w) { add(w, 'pierce', 3); mul(w, 'dmg', 1.1); },
  };
  TR.cluster_payload = {
    name: 'Cluster Payload', desc: 'Blasts scatter 3 bomblets.', weapons: ['lobber'],
    on: {
      hit(p, e) {
        if (busy || !ready(p, 'cluster', 0.25)) return;
        for (let i = 0; i < 3; i++) {
          const a = Math.random() * TAU, off = (e.r || 12) + 8;
          shot(p, e.x + Math.cos(a) * off, e.y + Math.sin(a) * off, a, 180, dmgOf(p, 12),
            { size: 4, color: '#ffb36b', life: 0.45, explode: 40 });
        }
      },
    },
  };
})();
