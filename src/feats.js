/*
 * NUTS & BOLTZ — feats.js
 *
 * Achievements and the item unlocks they give.
 *
 *   G.feats.event(name, info)      core reports what happened (kill, room_clear, boss_down, ...)
 *   G.feats.locked(kind, id)       true while an item is locked. kinds: relic graft weapon alt consumable character
 *   G.feats.hint(kind, id)         one line saying how to unlock it ('' when it is not locked)
 *   G.feats.update(dt)             pop-up timing, throttled saving
 *   G.feats.draw(ctx, t)           the unlock pop-up (screen coordinates)
 *   G.feats.screen                 { open, update, draw, done } the ACHIEVEMENTS screen
 *   G.feats.summary()              { done, total } for menu labels
 *
 * Progress lives in G.save.feats and is re-read on every call:
 * One record for the whole save: both co-op players earn and share the same unlocks.
 *   { v, n: {stat: number}, sets: {stat: [ids]}, by: {gun: kills}, done: {feat: when}, own: {'character:7': 1} }
 * Items are always looked up by id at draw time, so renaming one never needs a change here.
 */
(() => {
  'use strict';
  const G = window.G;

  // ================================================================ the achievements
  // stat = which counter it watches, goal = value needed (once: a level to reach, so no 1/3 style progress). give = what it unlocks, as 'kind:id'
  // ('character:7' opens head 7 and body 7; 0-3 are always open, and every color is). An empty give is a trophy.
  // Co-op achievements are trophies, so solo players miss nothing. So are the hidden ones, except the one with the secret character.
  const STARTER = 'carbine';
  const nameIn = (table, id, fallback) => { const d = G[table] && G[table][id]; return (d && d.name) || fallback; };
  const title = (s) => String(s).toLowerCase().replace(/(^|[\s-])(\S)/g, (m, a, b) => a + b.toUpperCase());
  const boss = (i, fallback) => title(nameIn('BOSSES', i, fallback));

  const CATS = [
    ['combat', 'Combat', '#ff8f5a'], ['bosses', 'Bosses', '#ff7466'], ['movement', 'Movement', '#7fd694'], ['weapons', 'Weapons', '#7cc0ec'],
    ['explore', 'Explore', '#bdb2ea'], ['glitched', 'Glitched', '#c9e25a'], ['money', 'Money', '#ffd25e'], ['mastery', 'Mastery', '#ffb347'],
    ['coop', 'Co-op', '#9ddb7e'], ['hidden', 'Hidden', '#eda3c4'],
  ];
  // Time limits, set from tools/balance.js: about what a good player manages now and then.
  const FAST_ROOM = 8, FAST_BOSS = 45, FAST_WIN = 25;       // seconds, seconds, minutes
  const LIST = [
    // ---- combat
    { id: 'self_test', cat: 'combat', icon: 'bot', name: 'Power-On Self Test', desc: 'Defeat 10 enemies.', stat: 'kills', goal: 10, give: ['consumable:swarm_jar'] },
    { id: 'scrap_value', cat: 'combat', icon: 'gear', name: 'Scrap Value', desc: 'Defeat 300 enemies.', stat: 'kills', goal: 300, give: ['relic:orbit_drone'] },
    { id: 'walking_disaster', cat: 'combat', icon: 'burst', name: 'Walking Disaster', desc: 'Defeat 1,000 enemies.', stat: 'kills', goal: 1000, give: ['relic:ember_wake'] },
    { id: 'cutting_edge', cat: 'combat', icon: 'blade', name: 'Cutting Edge', desc: 'Defeat 15 enemies with melee swings.', stat: 'melee', goal: 15, give: ['relic:kinetic_edge'] },
    { id: 'bullet_barber', cat: 'combat', icon: 'slice', name: 'Bullet Barber', desc: 'Cut down 150 bullets with melee swings.', stat: 'cut', goal: 150, give: ['alt:bulwark'] },
    { id: 'big_game', cat: 'combat', icon: 'crosshair', name: 'Big Game', desc: 'Defeat 40 elite enemies.', stat: 'elites', goal: 40, give: ['graft:berserk_kernel'] },
    { id: 'not_a_scratch', cat: 'combat', icon: 'shield', name: 'Not a Scratch', desc: 'Clear 15 combat rooms without being hit.', stat: 'clean', goal: 15, give: ['alt:fold_step'] },
    { id: 'hard_to_hit', cat: 'combat', icon: 'shields', name: 'Hard to Hit', desc: 'Clear 8 combat rooms in a row without being hit.', stat: 'cleanRow', goal: 8, give: ['graft:ghost_frame'] },
    { id: 'speed_cleaning', cat: 'combat', icon: 'timer', name: 'Speed Cleaning', desc: `Clear a combat room in under ${FAST_ROOM} seconds.`, stat: 'quick', goal: 1, give: ['relic:steady_pulse'] },
    // ---- bosses
    { id: 'weed_killer', cat: 'bosses', icon: 'thorn', name: 'Weed Killer', desc: () => `Defeat ${boss(0, 'the floor 1 boss')} on floor 1.`, stat: 'boss0', goal: 1, give: ['weapon:longbow'] },
    { id: 'handle_with_care', cat: 'bosses', icon: 'shard', name: 'Handle With Care', desc: () => `Defeat ${boss(1, 'the floor 2 boss')} on floor 2.`, stat: 'boss1', goal: 1, give: ['weapon:hailstorm'] },
    { id: 'short_meeting', cat: 'bosses', icon: 'timer', name: 'Short Meeting', desc: `Defeat a boss in under ${FAST_BOSS} seconds.`, stat: 'bossFast', goal: 1, give: [] },
    { id: 'flawless', cat: 'bosses', icon: 'crown', name: 'Flawless Victory', desc: 'Defeat a boss without being hit.', stat: 'bossClean', goal: 1, give: ['character:15'] },
    // ---- movement
    { id: 'up_and_over', cat: 'movement', icon: 'vault', name: 'Up and Over', desc: 'Vault over low cover 25 times.', stat: 'vaults', goal: 25, give: ['relic:dash_blade'] },
    { id: 'style_points', cat: 'movement', icon: 'star', name: 'Style Points', desc: 'Pull off all 3 vaults: roll, hurdle and slide.', stat: 'styles', goal: 3, give: ['character:4'] },
    { id: 'in_the_zone', cat: 'movement', icon: 'flow', name: 'In the Zone', desc: 'Reach maximum Flow.', stat: 'flowMax', goal: 1, give: ['relic:overflow_halo'] },
    // ---- weapons
    { id: 'perfect_vent', cat: 'weapons', icon: 'heat', name: 'Perfect Vent', desc: 'Overclock: when overheated, press fire in the bright window.', stat: 'overclock', goal: 1, give: ['relic:overclock_sync'] },
    { id: 'red_line', cat: 'weapons', icon: 'gauge', name: 'Red Line', desc: 'Overclock 30 times.', stat: 'overclock', goal: 30, give: ['relic:heat_vent'] },
    { id: 'window_shopping', cat: 'weapons', icon: 'guns', name: 'Try Before You Buy', desc: 'Defeat enemies with 6 different guns.', stat: 'guns', goal: 6, give: ['weapon:pulsar'] },
    { id: 'favourite_toy', cat: 'weapons', icon: 'heart', name: 'Favorite Toy', desc: () => `Defeat 250 enemies with one gun other than the ${nameIn('WEAPONS', STARTER, 'starter')}.`, stat: 'gunBest', goal: 250, give: ['weapon:lumen'] },
    { id: 'top_shelf', cat: 'weapons', icon: 'chevrons', name: 'Top Shelf', desc: 'Pick up a gun of grade Mk IV.', stat: 'grade', goal: 4, once: true, give: ['alt:sunder_beam'] },
    { id: 'old_faithful', cat: 'weapons', icon: 'gun', name: 'Old Faithful', desc: () => `Defeat 600 enemies with the ${nameIn('WEAPONS', STARTER, 'starter gun')}.`, stat: 'gunStart', goal: 600, give: [] },
    // ---- exploration
    { id: 'here_we_go_again', cat: 'explore', icon: 'loop', name: 'Here We Go Again', desc: 'Start your second loop.', stat: 'loops', goal: 2, give: ['relic:panic_bloom'] },
    { id: 'regular_customer', cat: 'explore', icon: 'loop', name: 'Regular Customer', desc: 'Start your third loop.', stat: 'loops', goal: 3, give: ['consumable:oil_can'] },
    { id: 'part_of_the_furniture', cat: 'explore', icon: 'gear', name: 'Part of the Furniture', desc: 'Start your fifth loop.', stat: 'loops', goal: 5, give: ['character:13'] },
    { id: 'old_hand', cat: 'explore', icon: 'wrench', name: 'Old Hand', desc: 'Start your eighth loop.', stat: 'loops', goal: 8, give: ['graft:thornskin'] },
    { id: 'going_down', cat: 'explore', icon: 'depth', name: 'Going Down', desc: 'Reach floor 2.', stat: 'floorTop', goal: 2, once: true, give: ['character:6'] },
    { id: 'the_deep_end', cat: 'explore', icon: 'wave', name: 'The Deep End', desc: 'Reach the drowned halls of the last floor.', stat: 'floorTop', goal: 3, once: true, give: ['character:16'] },
    { id: 'cartographer', cat: 'explore', icon: 'map', name: 'Cartographer', desc: 'Clear 60 combat rooms.', stat: 'rooms', goal: 60, give: ['alt:tesla_snare'] },
    { id: 'grand_tour', cat: 'explore', icon: 'map', name: 'Grand Tour', desc: 'Clear 150 combat rooms.', stat: 'rooms', goal: 150, give: ['graft:coinmaw'] },
    { id: 'no_stone_unturned', cat: 'explore', icon: 'flag', name: 'No Stone Unturned', desc: 'Clear every combat room on a floor.', stat: 'sweep', goal: 1, give: ['character:5'] },
    { id: 'message_received', cat: 'explore', icon: 'log', name: 'Message Received', desc: 'Find a note.', stat: 'logs', goal: 1, give: ['consumable:lodestone'] },
    { id: 'archivist', cat: 'explore', icon: 'logs', name: 'Archivist', desc: 'Find 15 notes.', stat: 'logs', goal: 15, give: ['character:7'] },
    // ---- glitched mods
    { id: 'works_on_my_machine', cat: 'glitched', icon: 'chip', name: 'Works on My Machine', desc: 'Install a glitched mod.', stat: 'glitched', goal: 1, give: ['graft:blink_drive'] },
    { id: 'unstable_build', cat: 'glitched', icon: 'chips', name: 'Unstable Build', desc: 'Carry 4 glitched mods at once.', stat: 'glitched', goal: 4, give: ['graft:rogue_daemon'] },
    { id: 'fully_corrupted', cat: 'glitched', icon: 'glitch', name: 'Fully Corrupted', desc: 'Carry 8 glitched mods at once.', stat: 'glitched', goal: 8, give: ['character:9'] },
    { id: 'bug_fix', cat: 'glitched', icon: 'wrench', name: 'Bug Fix', desc: 'Purge a Fault by finishing its task.', stat: 'faultsCleared', goal: 1, give: [] },
    // ---- money
    { id: 'first_purchase', cat: 'money', icon: 'cart', name: 'Valued Customer', desc: 'Buy something from a shop.', stat: 'buys', goal: 1, give: ['relic:echo_lure'] },
    { id: 'nest_egg', cat: 'money', icon: 'coins', name: 'Nest Egg', desc: 'Hold 1,000 echoes at once.', stat: 'hold', goal: 1000, give: ['graft:echo_furnace'] },
    { id: 'big_spender', cat: 'money', icon: 'coin', name: 'Big Spender', desc: 'Spend 6,000 echoes in total.', stat: 'spent', goal: 6000, give: ['character:14'] },
    // ---- mastery
    { id: 'fully_loaded', cat: 'mastery', icon: 'stack', name: 'Fully Loaded', desc: 'Carry 12 mods at once.', stat: 'mods', goal: 12, give: ['graft:leechroot'] },
    { id: 'loopbreaker', cat: 'mastery', icon: 'loopbreak', name: 'Loopbreaker', desc: 'Escape: beat every floor in one loop.', stat: 'depth', goal: 1, give: ['character:12'] },
    { id: 'deeper_still', cat: 'mastery', icon: 'depth', name: 'Deeper Still', desc: 'Escape again at depth 2.', stat: 'depth', goal: 2, once: true, give: ['character:11'] },
    { id: 'time_trial', cat: 'mastery', icon: 'timer', name: 'Time Trial', desc: `Escape in under ${FAST_WIN} minutes.`, stat: 'winFast', goal: 1, give: ['character:10'] },
    { id: 'held_together', cat: 'mastery', icon: 'glitch', name: 'Held Together by Bugs', desc: 'Escape while carrying 6 or more glitched mods.', stat: 'winGlitched', goal: 1, give: ['character:8'] },
    { id: 'loopborn', cat: 'mastery', icon: 'star', name: 'Nuts & Boltz', desc: 'Earn 40 other achievements.', stat: 'earned', goal: 40, give: ['character:17'] },
    // ---- co-op (trophies)
    { id: 'better_together', cat: 'coop', icon: 'duo', name: 'Better Together', desc: 'Clear 5 combat rooms with a partner.', stat: 'coopRooms', goal: 5, give: [] },
    { id: 'jump_start', cat: 'coop', icon: 'plus', name: 'Jump Start', desc: 'Revive a fallen partner.', stat: 'revives', goal: 1, give: [] },
    { id: 'fair_share', cat: 'coop', icon: 'scales', name: 'Fair Share', desc: 'Both players defeat 25 enemies in the same loop.', stat: 'coopShare', goal: 25, give: [] },
    // ---- hidden: nothing about them shows until they are earned. suit_up opens a secret character, so never name it anywhere else.
    { id: 'suit_up', cat: 'hidden', icon: 'jet', name: 'Suit Up', desc: 'Clear a room unhit at maximum Flow, using a vault and an Overclock.', stat: 'suitUp', goal: 1, hidden: true, give: ['character:18'] },
    { id: 'photo_finish', cat: 'hidden', icon: 'heart', name: 'Photo Finish', desc: 'Clear a combat room with 10 health or less.', stat: 'photo', goal: 1, hidden: true, give: [] },
    { id: 'clean_sweep', cat: 'hidden', icon: 'slice', name: 'Clean Sweep', desc: 'Cut down 8 bullets with one swing.', stat: 'cutOnce', goal: 8, hidden: true, give: [] },
  ];
  // Core sets G.altHit once it can tell alt-fire kills apart; without it this one could never be earned, so it is left out.
  if (G.altHit !== undefined) LIST.splice(LIST.findIndex((f) => f.id === 'big_game'), 0, { id: 'other_barrel', cat: 'combat', icon: 'burst', name: 'The Other Barrel', desc: 'Defeat 100 enemies with alt-fires.', stat: 'altKills', goal: 100, give: ['relic:alt_recycler'] });
  // The Cold Shift (place 3) counts only once it is built: without its boss and rooms these could never be earned, so they are left out.
  const COLD_SAFE = 5;
  if (G.BOSSES && G.BOSSES[3] && G.rooms && G.rooms.places > 3) {
    LIST.splice(LIST.findIndex((f) => f.id === 'short_meeting'), 0, { id: 'quitting_time', cat: 'bosses', icon: 'wrench', name: 'Quitting Time', desc: () => `Defeat ${boss(3, 'the Foreman').replace(/^The /, 'the ')} in the Cold Shift.`, stat: 'boss3', goal: 1, give: [] });
    LIST.splice(LIST.findIndex((f) => f.id === 'the_deep_end') + 1, 0,
      { id: 'clocking_in', cat: 'explore', icon: 'flag', name: 'Clocking In', desc: 'Reach the Cold Shift, which opens after your first escape.', stat: 'cold', goal: 1, give: [] });
    LIST.splice(LIST.findIndex((f) => f.id === 'hard_to_hit') + 1, 0,
      { id: 'safety_record', cat: 'combat', icon: 'shield', name: 'Safety Record', desc: `Clear ${COLD_SAFE} combat rooms in the Cold Shift without being hit.`, stat: 'coldClean', goal: COLD_SAFE, give: [] });
  }
  const byId = {}, byStat = {}, catOf = {};
  for (const [id, name, col] of CATS) catOf[id] = { id, name, col };
  for (const f of LIST) { byId[f.id] = f; (byStat[f.stat] = byStat[f.stat] || []).push(f); }
  const descOf = (f) => (typeof f.desc === 'function' ? f.desc() : f.desc);

  // ================================================================ saved progress
  const isObj = (o) => !!o && typeof o === 'object' && !Array.isArray(o);
  const num = (v, d = 0) => (typeof v === 'number' && isFinite(v) ? v : d);
  function sv() {
    const save = G.save || (G.save = {});
    let s = save.feats;
    if (!isObj(s)) { s = save.feats = {}; }
    for (const k of ['n', 'sets', 'by', 'done', 'own']) if (!isObj(s[k])) s[k] = {};
    if (!s.v) { s.v = 1; adopt(save, s); }
    return s;
  }
  // First run with achievements on an older save: count what the player already did, quietly.
  function adopt(save, s) {
    const n = s.n, best = num(save.bestFloor), wins = num(save.wins);
    n.kills = num(save.kills); n.loops = num(save.loops); n.logs = num(save.logsFound); n.depth = wins; n.floorTop = wins ? 3 : best;
    if (best >= 2 || wins) n.boss0 = 1;
    if (best >= 3 || wins) n.boss1 = 1;
    for (const prof of [save.prof, isObj(save.p2) && save.p2.prof]) if (isObj(prof)) for (const [id, k] of Object.entries(prof)) if (num(k) > 0) { s.by[id] = num(s.by[id]) + k; note(s, 'guns', id); }   // both players count
    n.gunStart = num(s.by[STARTER]);
    for (const [id, k] of Object.entries(s.by)) if (id !== STARTER) n.gunBest = Math.max(num(n.gunBest), k);
    if (num(save.loops) > 0) for (const L of Array.isArray(save.looks) ? save.looks : []) if (isObj(L)) for (const i of [L.head, L.body]) if (num(i) >= OPEN_CHARS) s.own['character:' + i] = 1;   // never take away what they wear
    for (const f of LIST) if (num(n[f.stat]) >= f.goal) s.done[f.id] = Date.now();
    n.earned = earnedCount(s); dirty = true;
  }
  const earnedCount = (s) => LIST.filter((f) => f.stat !== 'earned' && s.done[f.id]).length;
  function note(s, stat, id) {
    const list = Array.isArray(s.sets[stat]) ? s.sets[stat] : (s.sets[stat] = []);
    if (list.includes(id)) return;
    list.push(id); s.n[stat] = list.length; dirty = true;
  }
  let dirty = false, lastWrite = 0;
  const clock = () => performance.now() / 1000;
  function flush(force) {
    if (!dirty || (!force && clock() - lastWrite < 5)) return;
    dirty = false; lastWrite = clock();
    if (G.writeSave) G.writeSave();
  }

  // ================================================================ rewards
  // Items are checked against the real tables on first use, so a reward whose item was removed is simply skipped.
  const MIN_OPEN = { relic: 14, graft: 7, weapon: 5, alt: 5, consumable: 3 };
  const OPEN_CHARS = 4;                                     // characters 0-3 are never locked
  const TABLE = { relic: 'RELICS', graft: 'GRAFTS', weapon: 'WEAPONS', alt: 'ALTS', consumable: 'CONSUMABLES' };
  let rewards = null;                                       // { byKey: 'relic:x' -> feat, of: feat id -> [{kind, id, key}] }
  function build() {
    const r = { byKey: {}, of: {} }, count = {};
    for (const f of LIST) {
      r.of[f.id] = [];
      for (const key of f.give || []) {
        const cut = key.indexOf(':'), kind = key.slice(0, cut), id = key.slice(cut + 1);
        if (r.byKey[key]) continue;
        if (kind === 'character') { if (!(+id >= OPEN_CHARS)) continue; } else {
          const all = G[TABLE[kind]];
          if (!all || !all[id] || (kind === 'weapon' && id === STARTER)) continue;
          if (Object.keys(all).length - (count[kind] || 0) - 1 < MIN_OPEN[kind]) continue;    // keep the first-run pool varied
          count[kind] = (count[kind] || 0) + 1;
        }
        r.byKey[key] = f; r.of[f.id].push({ kind, id, key });
      }
    }
    return r;
  }
  const rw = () => rewards || (rewards = build());
  const fresh = {};                                         // items unlocked in this room join the drops from the next one
  function owner(kind, id) {                                // the unearned achievement holding this item, or null
    const key = kind + ':' + id, f = rw().byKey[key];
    if (!f) return null;
    const s = sv();
    return s.done[f.id] || s.own[key] ? null : f;
  }
  function locked(kind, id) {
    if (owner(kind, id)) return true;
    const m = fresh[kind + ':' + id];
    if (!m) return false;
    if (m.run === G.run && m.room === G.room && G.S && G.S.screen === 'play') return true;
    delete fresh[kind + ':' + id]; return false;
  }
  function hint(kind, id) {
    const f = owner(kind, id); if (!f) return '';
    if (f.hidden) return kind === 'character' ? '' : 'Unlocked by a hidden achievement';      // a secret character has no hint: it is not there at all
    const p = progress(f);
    return descOf(f).replace(/\.$/, '') + (f.goal > 1 && !f.once ? ` (${p}/${f.goal})` : '');
  }
  const progress = (f) => { const s = sv(); return s.done[f.id] ? f.goal : Math.min(f.goal, Math.floor(num(s.n[f.stat]))); };

  const KIND = {
    relic: () => (G.TERMS && G.TERMS.relic) || 'Mod', graft: () => (G.TERMS && G.TERMS.graft) || 'Glitched Mod', weapon: () => 'Gun', alt: () => 'Alt-fire', consumable: () => 'Gadget',
  };
  const character = (i) => (G.art && G.art.CHARACTERS && G.art.CHARACTERS[i]) || null;
  function info(r) {                                        // display name and type of one reward, by id
    if (r.kind === 'character') { const c = character(+r.id); return { name: String((c && c.name) || (typeof c === 'string' && c) || 'New character'), type: 'Character', part: r.kind }; }
    return { name: nameIn(TABLE[r.kind], r.id, '?'), type: KIND[r.kind](), part: r.kind };
  }

  // ================================================================ events
  const co = () => !!((G.run && G.run.coop) || (G.players && G.players.length > 1));
  function mem() {                                          // per-loop scratch, kept on the run so save slots carry it
    if (!G.run) return { row: 0, k: [0, 0] };
    const m = isObj(G.run.feats) ? G.run.feats : (G.run.feats = {});
    if (!Array.isArray(m.k)) m.k = [0, 0];
    m.row = num(m.row); return m;
  }
  let tricks = {};
  const moves = () => (tricks.room === G.room ? tricks : (tricks = { room: G.room }));      // what was pulled off in this room so far
  function raise(s, stat, v) { if (num(v) > num(s.n[stat])) { s.n[stat] = num(v); dirty = true; test(s, stat); } }
  const add = (s, stat, k = 1) => raise(s, stat, num(s.n[stat]) + Math.max(0, num(k)));
  function collect(s, stat, id) { if (id == null || id === '') return; note(s, stat, String(id)); test(s, stat); }
  function test(s, stat) { for (const f of byStat[stat] || []) if (!s.done[f.id] && num(s.n[stat]) >= f.goal) earn(s, f); }
  function earn(s, f) {
    s.done[f.id] = Date.now(); unseen[f.id] = true; dirty = true;
    for (const r of rw().of[f.id]) if (r.kind !== 'character' && G.run) fresh[r.key] = { run: G.run, room: G.room };
    queue.push(f); raise(s, 'earned', earnedCount(s)); flush(true);
  }
  const ON = {
    kill(s, i) {
      add(s, 'kills'); if (i.elite) add(s, 'elites'); if (i.melee) add(s, 'melee'); if (i.alt) add(s, 'altKills');
      const w = i.weapon;
      if (w) {
        collect(s, 'guns', w); s.by[w] = num(s.by[w]) + 1;
        raise(s, w === STARTER ? 'gunStart' : 'gunBest', s.by[w]);
      }
      if (co()) { const m = mem(), p = i.player ? 1 : 0; m.k[p] = num(m.k[p]) + 1; raise(s, 'coopShare', Math.min(num(m.k[0]), num(m.k[1]))); }
    },
    room_clear(s, i) {
      const mv = moves();
      if (i.noHit && mv.vault && mv.overclock && (G.players || []).some((p) => !p.downed && num(p.flow) >= 5)) add(s, 'suitUp');
      if (i.type !== 'combat') return;
      const m = mem();
      add(s, 'rooms');
      if (i.noHit) { add(s, 'clean'); if (i.floor === 3) add(s, 'coldClean'); m.row++; raise(s, 'cleanRow', m.row); } else m.row = 0;
      if (num(i.time, 999) < FAST_ROOM) add(s, 'quick');
      if (co()) add(s, 'coopRooms');
      if ((G.players || []).some((p) => !p.downed && p.hp > 0 && p.hp <= 10)) add(s, 'photo');
      const rooms = G.run && G.run.map && G.run.map.rooms ? [...G.run.map.rooms.values()].filter((r) => r.type === 'combat') : [];
      if (rooms.length && rooms.every((r) => r.cleared)) add(s, 'sweep');
    },
    boss_down(s, i) {
      if (i.floor === 0 || i.floor === 1 || i.floor === 3) add(s, 'boss' + i.floor);
      if (i.noHit) add(s, 'bossClean');
      if (num(i.time, 999) < FAST_BOSS) add(s, 'bossFast');
    },
    loop_start(s) { raise(s, 'loops', num(G.save && G.save.loops) || num(s.n.loops) + 1);   // core has already counted this loop
    },
    floor(s, i) { if (i.floor === 3) add(s, 'cold'); else raise(s, 'floorTop', num(i.floor) + 1); },      // i.floor is the place: 3 is the Cold Shift, which comes before the Undertow (2)
    win(s, i) {
      raise(s, 'depth', Math.max(1, num(i.depth, 1)));
      if (num(i.time, 1e9) < FAST_WIN * 60) add(s, 'winFast');
      if ((G.players || []).some((p) => (p.grafts || []).length >= 6)) add(s, 'winGlitched');
    },
    overclock(s) { moves().overclock = true; add(s, 'overclock'); },
    vault(s, i) { moves().vault = true; add(s, 'vaults'); collect(s, 'styles', i.style); },
    flow(s, i) { if (num(i.level) >= 5) add(s, 'flowMax'); },
    glitched(s, i) { raise(s, 'glitched', i.count); },
    mods(s, i) { raise(s, 'mods', i.count); },
    fault_cleared(s) { add(s, 'faultsCleared'); },
    buy(s, i) { add(s, 'buys'); add(s, 'spent', i.price); },
    revive(s) { add(s, 'revives'); },
    log_found(s, i) { raise(s, 'logs', Math.max(num(i.total), num(s.n.logs) + (i.total == null ? 1 : 0))); },
    weapon(s, i) { raise(s, 'grade', i.grade); },
    bullet_cut(s, i) { add(s, 'cut', num(i.n, 1)); raise(s, 'cutOnce', i.n); },
  };
  function guard(fn, fallback) {                            // nothing here may ever break the game
    return (...a) => { try { return fn(...a); } catch (e) { if (!guard.said) { guard.said = true; console.warn('feats:', e); } return fallback; } };
  }
  const event = guard((name, i) => { if (Object.prototype.hasOwnProperty.call(ON, name)) { ON[name](sv(), i || {}); flush(); } });

  // ================================================================ drawing helpers
  // The workshop look comes from the shared kit on G.ui (see ui.js); every piece has a plain stand-in here.
  const FONT = '"Rajdhani", "Segoe UI", system-ui, sans-serif';
  const GOLD = '#ffcf5c', WHITE = '#fbf3e6', TEXT = '#e9dcc8', DIM = '#bfae99', FAINT = '#94846f', INK = '#1c130a', AMBER = '#ffb347', DARK = '#17110c';
  const kit = (name, ...a) => {                             // draws with the shared piece; false when it is missing or fails
    const fn = G.ui && G.ui[name]; if (typeof fn !== 'function') return false;
    const c = a[0]; c.save(); try { fn(...a); return true; } catch (e) { return false; } finally { c.restore(); }
  };
  const TAU = Math.PI * 2;
  const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
  const ease = (x) => 1 - Math.pow(1 - clamp(x), 3);
  function rgb(hex) { const n = parseInt(String(hex).replace('#', '').slice(0, 6), 16) || 0; return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
  const cache = {};
  const A = (hex, a) => { const c = cache[hex] || (cache[hex] = rgb(hex)); return `rgba(${c[0]},${c[1]},${c[2]},${a})`; };
  function font(ctx, size, weight, ls) { ctx.font = `${weight} ${size}px ${FONT}`; if ('letterSpacing' in ctx) ctx.letterSpacing = (ls || 0) + 'px'; }
  function txt(ctx, s, x, y, size, col, align = 'left', weight = 600, ls = 0) {
    font(ctx, size, weight, ls); ctx.fillStyle = col; ctx.textAlign = align; ctx.textBaseline = 'alphabetic';
    ctx.fillText(s, x, y); if (ls) font(ctx, size, weight, 0);
  }
  function tw(ctx, s, size, weight = 600, ls = 0) { font(ctx, size, weight, ls); const w = ctx.measureText(s).width; if (ls) font(ctx, size, weight, 0); return w; }
  function fit(ctx, s, maxW, size, weight = 600, ls = 0) {
    if (tw(ctx, s, size, weight, ls) <= maxW) return s;
    while (s.length > 1 && tw(ctx, s + '…', size, weight, ls) > maxW) s = s.slice(0, -1);
    return s.trimEnd() + '…';
  }
  function wrap(ctx, s, maxW, size, weight) {
    const out = []; let line = '';
    for (const w of String(s).split(' ')) { const t = line ? line + ' ' + w : w; if (line && tw(ctx, t, size, weight) > maxW) { out.push(line); line = w; } else line = t; }
    if (line) out.push(line); return out;
  }
  function chamfer(ctx, x, y, w, h, c) {
    ctx.beginPath(); ctx.moveTo(x + c, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w, y + h - c); ctx.lineTo(x + w - c, y + h); ctx.lineTo(x, y + h); ctx.lineTo(x, y + c); ctx.closePath();
  }
  function rr(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }
  function plate(ctx, x, y, w, h, acc, o) {                 // steel plate
    if (kit('plate', ctx, x, y, w, h, acc, o)) return;
    rr(ctx, x, y, w, h, 8); ctx.fillStyle = (o && o.tone) || '#4a443e'; ctx.fill(); ctx.strokeStyle = DARK; ctx.lineWidth = 2; ctx.stroke();
  }
  function paint(ctx, x, y, w, h, r, col) {                 // painted plate, for what is selected
    rr(ctx, x, y, w, h, r); ctx.fillStyle = col; ctx.fill();
    const g = ctx.createLinearGradient(0, y, 0, y + h); g.addColorStop(0, 'rgba(255,255,255,0.28)'); g.addColorStop(0.5, 'rgba(255,255,255,0)'); g.addColorStop(1, 'rgba(0,0,0,0.18)'); ctx.fillStyle = g; ctx.fill();
    ctx.strokeStyle = DARK; ctx.lineWidth = 2; ctx.stroke();
  }
  function bolt(ctx, x, y, r, rot) { if (!kit('bolt', ctx, x, y, r, rot)) { ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fillStyle = '#c9c3ba'; ctx.fill(); } }
  function hole(ctx, x, y, r) {                             // where a bolt will go
    ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fillStyle = '#120d09'; ctx.fill();
    ctx.beginPath(); ctx.arc(x, y + 0.6, r, 0.3, 2.8); ctx.strokeStyle = 'rgba(255,240,220,0.28)'; ctx.lineWidth = 1; ctx.stroke();
  }
  function hex(ctx, x, y, r) { ctx.beginPath(); for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3 - Math.PI / 2; ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r); } ctx.closePath(); }

  // ---- pictograms, drawn in a ±12 box with stroke and fill already set
  const L = (c, ...p) => { c.beginPath(); for (let i = 0; i < p.length; i += 2) c.lineTo(p[i], p[i + 1]); c.stroke(); };
  const P = (c, ...p) => { c.beginPath(); for (let i = 0; i < p.length; i += 2) c.lineTo(p[i], p[i + 1]); c.closePath(); };
  const O = (c, x, y, r, a0 = 0, a1 = TAU) => { c.beginPath(); c.arc(x, y, r, a0, a1); };
  const dot = (c, x, y, r) => { O(c, x, y, r); c.fill(); };
  const soft = (c, k, fn) => { const a = c.globalAlpha; c.globalAlpha = a * k; fn(); c.globalAlpha = a; };
  const shieldPath = (c) => { c.beginPath(); c.moveTo(0, -11); c.lineTo(9, -7); c.lineTo(9, 1); c.quadraticCurveTo(8, 8, 0, 12); c.quadraticCurveTo(-8, 8, -9, 1); c.lineTo(-9, -7); c.closePath(); };
  const starPath = (c, r, r2, n) => { c.beginPath(); for (let i = 0; i < n * 2; i++) { const a = i * Math.PI / n - Math.PI / 2, q = i % 2 ? r2 : r; c.lineTo(Math.cos(a) * q, Math.sin(a) * q); } c.closePath(); };
  const heartPath = (c) => { c.beginPath(); c.moveTo(0, 10); c.bezierCurveTo(-16, -1, -10, -13, 0, -5); c.bezierCurveTo(10, -13, 16, -1, 0, 10); c.closePath(); };
  const page = (c, x, y) => { P(c, x - 6, y - 9, x + 3, y - 9, x + 7, y - 5, x + 7, y + 9, x - 6, y + 9); };
  const gunShape = (c, y) => { P(c, -11, y - 3, 6, y - 3, 6, y - 1.5, 12, y - 1.5, 12, y + 1.5, 2, y + 1.5, 0, y + 4, -4, y + 4, -5, y + 9, -9, y + 9, -8, y + 2, -11, y + 2); };
  const chipShape = (c, x, y, r) => {
    c.beginPath(); c.rect(x - r, y - r, r * 2, r * 2);
    for (const k of [-0.5, 0.5]) { c.moveTo(x + k * r, y - r); c.lineTo(x + k * r, y - r - 3); c.moveTo(x + k * r, y + r); c.lineTo(x + k * r, y + r + 3); c.moveTo(x - r, y + k * r); c.lineTo(x - r - 3, y + k * r); c.moveTo(x + r, y + k * r); c.lineTo(x + r + 3, y + k * r); }
  };
  const ICON = {
    bot(c) { P(c, -8, -5, -5, -9, 5, -9, 8, -5, 8, 5, 4, 9, -4, 9, -8, 5); c.stroke(); c.fillRect(-5, -3, 10, 3.5); L(c, 0, -9, 0, -12); L(c, -3, 5, 3, 5); },
    gear(c) { O(c, 0, 0, 7); c.stroke(); for (let i = 0; i < 8; i++) { const a = i * TAU / 8; L(c, Math.cos(a) * 7.5, Math.sin(a) * 7.5, Math.cos(a) * 11, Math.sin(a) * 11); } dot(c, 0, 0, 2.5); },
    burst(c) { starPath(c, 12, 5, 8); c.stroke(); dot(c, 0, 0, 3); },
    blade(c) { P(c, 10, -11, 11, -7, -3, 6, -6, 3); c.fill(); L(c, -8, 1, -1, 8); L(c, -5, 5, -10, 10); },
    slice(c) { L(c, -11, 8, 11, -8); soft(c, 0.75, () => { O(c, -5, -6, 3.2); c.fill(); O(c, 6, 5, 3.2); c.fill(); }); soft(c, 0.4, () => { L(c, -11, 2, 3, -8); L(c, -3, 10, 11, 0); }); },
    crosshair(c) { O(c, 0, 0, 8); c.stroke(); for (const [x, y] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) L(c, x * 5, y * 5, x * 12, y * 12); dot(c, 0, 0, 1.8); },
    shield(c) { shieldPath(c); c.stroke(); L(c, -4, 0, -1, 4, 5, -4); },
    shields(c) { c.save(); c.translate(-3.5, 0); c.scale(0.8, 0.8); soft(c, 0.45, () => { shieldPath(c); c.stroke(); }); c.translate(8.5, 0); shieldPath(c); soft(c, 0.3, () => c.fill()); c.stroke(); c.restore(); },
    timer(c) { O(c, 0, 1.5, 9); c.stroke(); L(c, 0, 1.5, 0, -4); L(c, 0, 1.5, 4, 3.5); L(c, -3, -11, 3, -11); L(c, 0, -11, 0, -8); },
    thorn(c) { for (let i = 0; i < 6; i++) { c.save(); c.rotate(i * TAU / 6); P(c, -2.6, -5, 0, -12, 2.6, -5); c.fill(); c.restore(); } O(c, 0, 0, 5); c.stroke(); dot(c, 0, 0, 2); },
    shard(c) { P(c, 0, -12, 7, -3, 3, 12, -4, 11, -8, -1); c.stroke(); L(c, 0, -12, -1, 0, 3, 12); L(c, -8, -1, -1, 0, 7, -3); },
    crown(c) { P(c, -10, 7, -11, -6, -5, 0, 0, -9, 5, 0, 11, -6, 10, 7); c.stroke(); L(c, -9, 10.5, 9, 10.5); dot(c, 0, 3, 1.6); },
    vault(c) { soft(c, 0.45, () => c.fillRect(-5, 3, 10, 8)); c.strokeRect(-5, 3, 10, 8); c.beginPath(); c.arc(0, 4, 11, Math.PI * 1.05, Math.PI * 1.85); c.stroke(); P(c, 12, 1, 5, -1, 11, -6); c.fill(); },
    star(c) { starPath(c, 12, 5, 5); soft(c, 0.3, () => c.fill()); c.stroke(); },
    flow(c) { for (let i = 0; i < 3; i++) soft(c, 0.4 + i * 0.3, () => L(c, -10 + i * 7, -8, -4 + i * 7, 0, -10 + i * 7, 8)); },
    heat(c) { c.beginPath(); c.moveTo(0, -12); c.quadraticCurveTo(9, -3, 8, 4); c.quadraticCurveTo(7, 11, 0, 11); c.quadraticCurveTo(-7, 11, -8, 4); c.quadraticCurveTo(-7, -1, -3, -4); c.quadraticCurveTo(-1, -7, 0, -12); c.closePath(); c.stroke(); dot(c, 0, 5, 3); },
    gauge(c) { O(c, 0, 3, 10, Math.PI * 0.95, Math.PI * 2.05); c.stroke(); L(c, 0, 3, 6, -4); dot(c, 0, 3, 2); soft(c, 0.6, () => { L(c, -6, 3, -7.5, 3); L(c, 0, -5, 0, -4); }); L(c, -6, 9, 6, 9); },
    gun(c) { gunShape(c, 0); c.fill(); },
    guns(c) { c.save(); c.scale(0.82, 0.82); gunShape(c, -9); c.fill(); soft(c, 0.55, () => { gunShape(c, 4); c.fill(); }); c.restore(); },
    heart(c) { heartPath(c); soft(c, 0.3, () => c.fill()); c.stroke(); },
    chevrons(c) { for (let i = 0; i < 3; i++) L(c, -9, 0 - i * 5 + 8, 0, -6 - i * 5 + 8, 9, 0 - i * 5 + 8); },
    loop(c) { O(c, 0, 0, 9, -0.6, Math.PI * 1.55); c.stroke(); P(c, 3, -13, 3, -4, 9, -9); c.fill(); },
    loopbreak(c) { O(c, 0, 0, 9, -0.2, Math.PI * 1.25); c.stroke(); L(c, 1, -1, 11, -11); L(c, 4.5, -11, 11, -11, 11, -4.5); },
    map(c) { for (const [x, y, f] of [[-7, -5, 1], [1, -5, 0], [1, 4, 1], [9, 4, 0]]) { c.beginPath(); c.rect(x - 3, y - 3, 6, 6); f ? c.fill() : c.stroke(); } L(c, -4, -5, -2, -5); L(c, 1, -2, 1, 1); L(c, 4, 4, 6, 4); },
    flag(c) { L(c, -7, -11, -7, 12); P(c, -7, -10, 9, -5.5, -7, 0); soft(c, 0.85, () => c.fill()); },
    log(c) { page(c, 0, 0); c.stroke(); L(c, -2.5, -2, 3.5, -2); L(c, -2.5, 2, 3.5, 2); },
    logs(c) { soft(c, 0.45, () => { page(c, -4, -2); c.stroke(); }); c.save(); page(c, 3, 2); c.stroke(); L(c, 0, 0, 6, 0); L(c, 0, 4, 6, 4); c.restore(); },
    chip(c) { chipShape(c, 0, 0, 7); c.stroke(); L(c, -4, 2, -1.5, -3, 1.5, 3, 4, -2); },
    chips(c) { soft(c, 0.5, () => { chipShape(c, -3.5, -3.5, 5); c.stroke(); }); c.save(); c.fillStyle = 'rgba(6,10,16,0.9)'; c.fillRect(-1, -1, 10, 10); c.restore(); chipShape(c, 4, 4, 5); c.stroke(); dot(c, 4, 4, 1.8); },
    glitch(c) { for (const [y, x, w] of [[-10, -6, 12], [-6, -9, 10], [-2, -3, 12], [2, -10, 14], [6, -5, 9]]) c.fillRect(x, y, w, 3); soft(c, 0.45, () => { c.fillRect(7, -6, 5, 3); c.fillRect(8, 2, 4, 3); c.fillRect(-12, 6, 4, 3); }); },
    wrench(c) { c.save(); c.rotate(Math.PI / 4); c.fillRect(-2, -3, 4, 14); O(c, 0, -6, 5.5, -0.9, Math.PI + 0.9); c.lineWidth *= 1.8; c.stroke(); c.restore(); },
    cart(c) { L(c, -12, -8, -8, -8, -5, 4, 7, 4, 10, -5, -7, -5); dot(c, -3, 8.5, 2); dot(c, 6, 8.5, 2); },
    coin(c) { O(c, 0, 0, 10.5); c.stroke(); P(c, 0, -6, 4.3, 0, 0, 6, -4.3, 0); c.fill(); },
    coins(c) { for (const [x, y] of [[-5, 5], [5, 5], [0, -5]]) { P(c, x, y - 6, x + 4.3, y, x, y + 6, x - 4.3, y); soft(c, 0.35, () => c.fill()); c.stroke(); } },
    stack(c) { for (let i = 0; i < 3; i++) { P(c, 0, -10 + i * 5, 10, -4.5 + i * 5, 0, 1 + i * 5, -10, -4.5 + i * 5); if (!i) c.fill(); else { L(c, -10, -4.5 + i * 5, 0, 1 + i * 5, 10, -4.5 + i * 5); } } },
    depth(c) { for (let i = 0; i < 3; i++) soft(c, 1 - i * 0.28, () => { c.beginPath(); c.ellipse(0, 7 - i * 7, 10 - i * 1.5, 3.6, 0, 0, TAU); i ? c.stroke() : c.fill(); }); },
    duo(c) { for (const x of [-5.5, 5.5]) { O(c, x, -5, 3.6); c.stroke(); c.beginPath(); c.arc(x, 9, 6, Math.PI, TAU); c.closePath(); soft(c, x < 0 ? 0.35 : 0.9, () => c.fill()); c.stroke(); } },
    plus(c) { P(c, -3.5, -11, 3.5, -11, 3.5, -3.5, 11, -3.5, 11, 3.5, 3.5, 3.5, 3.5, 11, -3.5, 11, -3.5, 3.5, -11, 3.5, -11, -3.5, -3.5, -3.5); soft(c, 0.35, () => c.fill()); c.stroke(); },
    scales(c) { L(c, 0, -11, 0, 10); L(c, -5, 10.5, 5, 10.5); L(c, -9, -7, 9, -7); for (const x of [-9, 9]) { L(c, x - 3.5, 2, x, -6, x + 3.5, 2); c.beginPath(); c.arc(x, 2, 3.5, 0, Math.PI); c.fill(); } },
    lock(c) { c.beginPath(); c.rect(-7, -1, 14, 11); soft(c, 0.85, () => c.fill()); c.beginPath(); c.arc(0, -2, 5, Math.PI, TAU); c.stroke(); },
    wave(c) { for (const [y, k] of [[-6, 0.45], [0, 0.75], [6, 1]]) soft(c, k, () => { c.beginPath(); c.moveTo(-11, y); c.quadraticCurveTo(-7.5, y - 5, -3.7, y); c.quadraticCurveTo(0, y + 5, 3.7, y); c.quadraticCurveTo(7.5, y - 5, 11, y); c.stroke(); }); },
    jet(c) { P(c, 0, -12, 4, -5, 4, 3, -4, 3, -4, -5); c.stroke(); P(c, 4, -3, 11, 4, 4, 3); c.fill(); P(c, -4, -3, -11, 4, -4, 3); c.fill(); soft(c, 0.75, () => { L(c, -2, 6, -2, 10); L(c, 2, 6, 2, 10); L(c, 0, 6, 0, 12); }); },
    // reward types
    alt(c) { O(c, 0, 0, 10); c.stroke(); P(c, 2, -8, -5, 1.5, -0.5, 1.5, -2, 8, 5, -1.5, 0.5, -1.5); c.fill(); },
    character(c) { P(c, -7, -4, -5, -11, 5, -11, 7, -4, 5, 1, -5, 1); c.stroke(); c.fillRect(-4, -7, 8, 3.2); c.beginPath(); c.moveTo(-11, 11); c.quadraticCurveTo(-10, 4, -4, 4); c.lineTo(4, 4); c.quadraticCurveTo(10, 4, 11, 11); c.closePath(); soft(c, 0.35, () => c.fill()); c.stroke(); },
    trophy(c) { P(c, -6.5, -10, 6.5, -10, 5, -1, 0, 3.5, -5, -1); soft(c, 0.35, () => c.fill()); c.stroke(); O(c, -7, -6, 3.4, Math.PI * 0.5, Math.PI * 1.6); c.stroke(); O(c, 7, -6, 3.4, -Math.PI * 0.6, Math.PI * 0.5); c.stroke(); L(c, 0, 4, 0, 8); L(c, -5, 10, 5, 10); },
  };
  function icon(ctx, name, x, y, size, col, a = 1) {
    ctx.save(); ctx.translate(x, y); ctx.scale(size / 24, size / 24); ctx.globalAlpha *= a;
    ctx.strokeStyle = ctx.fillStyle = col; ctx.lineWidth = 1.9; ctx.lineJoin = ctx.lineCap = 'round';
    (ICON[name] || ICON.star)(ctx); ctx.restore();
  }
  function badge(ctx, f, x, y, r, state) {                  // enamelled hex nut when earned, an empty socket until then
    const col = catOf[f.cat].col, on = state === 'done';
    if (on) {
      hex(ctx, x + 1, y + 2.5, r); ctx.fillStyle = 'rgba(0,0,0,0.4)'; ctx.fill();
      hex(ctx, x, y, r); const g = ctx.createLinearGradient(x - r, y - r, x + r, y + r); g.addColorStop(0, '#fffaf0'); g.addColorStop(0.45, '#b9b0a4'); g.addColorStop(1, '#655d54'); ctx.fillStyle = g; ctx.fill(); ctx.strokeStyle = DARK; ctx.lineWidth = 1.6; ctx.stroke();
      hex(ctx, x, y, r * 0.83); ctx.fillStyle = col; ctx.fill();
      const e = ctx.createLinearGradient(x, y - r, x, y + r); e.addColorStop(0, 'rgba(255,255,255,0.3)'); e.addColorStop(0.5, 'rgba(255,255,255,0)'); e.addColorStop(1, 'rgba(0,0,0,0.25)'); ctx.fillStyle = e; ctx.fill(); ctx.strokeStyle = 'rgba(28,19,10,0.8)'; ctx.lineWidth = 1.4; ctx.stroke();
    } else {
      hex(ctx, x, y, r); ctx.fillStyle = 'rgba(20,14,9,0.7)'; ctx.fill(); ctx.strokeStyle = 'rgba(255,240,220,0.16)'; ctx.lineWidth = 1.2; ctx.stroke();
    }
    if (state === 'hidden') txt(ctx, '?', x, y + r * 0.34, r, DIM, 'center', 700);
    else icon(ctx, f.icon, x, y, r * 1.02, on ? INK : A(DIM, 0.95));
  }
  // Head-and-shoulders picture of a character, drawn once by the hero art and kept.
  const FACE_PX = 160, FACE_ZOOM = 4.4, FACE_Y = 1.3, faces = {};
  function portrait(i) {
    if (faces[i] !== undefined) return faces[i];
    faces[i] = null;
    if (!character(i) || !G.art.drawPlayer) return null;
    const c = document.createElement('canvas'), g = c.getContext('2d'); c.width = c.height = FACE_PX;
    const p = { id: 0, x: 0, y: 0, vx: 0, vy: 0, r: 10, aim: 1.1, look: { head: i, body: i, color: num(character(i).color) }, color: '#7ff7ff', sinceFire: 9, meleeCd: 0, dashT: 0, inv: 0, hurtT: 0, shield: 0, z: 0, landT: 0, downed: false, vault: null, trail: [], flow: 0, overclockT: 0, heat: 0, hp: 100, maxHp: 100, weapon: { id: STARTER, grade: 1, traits: [] } };
    try {
      for (let k = 0; k < 12; k++) {                        // a few frames so the pose settles
        g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, FACE_PX, FACE_PX); g.setTransform(FACE_ZOOM, 0, 0, FACE_ZOOM, FACE_PX / 2, FACE_PX * FACE_Y);
        g.save(); G.art.drawPlayer(g, p, 1 + k / 30); g.restore();
      }
      faces[i] = c;
    } catch (e) { /* keep the plain glyph */ }
    return faces[i];
  }
  // Held inside a rounded tile unless the art module draws the item itself.
  function rewardIcon(ctx, r, x, y, size, t, a = 1) {
    const d = info(r); ctx.save(); ctx.globalAlpha *= a;
    if (TABLE[r.kind] && r.kind !== 'weapon' && r.kind !== 'alt' && G.art && typeof G.art.modIcon === 'function') {
      ctx.save(); let ok = true;
      try { G.art.modIcon(ctx, x, y, size, r.id, { glitched: r.kind === 'graft', kind: r.kind, t }); } catch (e) { ok = false; }
      ctx.restore(); if (ok) { ctx.restore(); return; }
    }
    const h = size / 2, col = (r.kind === 'weapon' ? (G.WEAPONS[r.id] || {}).color : r.kind === 'alt' ? '#7cc0ec' : null) || AMBER;
    chamfer(ctx, x - h, y - h, size, size, size * 0.2);
    ctx.fillStyle = 'rgba(24,17,11,0.94)'; ctx.fill(); ctx.fillStyle = A(col, 0.12); ctx.fill(); ctx.strokeStyle = A(col, 0.75); ctx.lineWidth = 1.3; ctx.stroke();
    const face = r.kind === 'character' ? portrait(+r.id) : null;
    if (face) { ctx.save(); chamfer(ctx, x - h, y - h, size, size, size * 0.2); ctx.clip(); ctx.drawImage(face, x - h, y - h, size, size); ctx.restore();
    } else if (r.kind === 'weapon' && G.art && G.art.drawGun) G.art.drawGun(ctx, r.id, x, y, size / 30, -0.35, 0);
    else icon(ctx, r.kind === 'weapon' ? 'gun' : d.part, x, y, size * 0.62, col);
    ctx.restore();
  }
  function rewardWords(f) {
    const list = rw().of[f.id].map(info);
    if (!list.length) return { name: '', type: '' };
    return { name: list.map((d) => d.name).join(' + '), type: list.length > 1 ? list.map((d) => d.type).join(' + ') : list[0].type };
  }

  // ================================================================ pop-up
  // While a player is behind it, it goes see-through: nobody should lose sight of their robot over a trophy.
  // Small, in the bottom-right corner, one at a time, and never during a fight: a note waits until the room is clear.
  const queue = []; let cur = null, veil = 1; const SHOW = 3.6;
  // only in play (once the room is clear) and on the title; menus, pause, death and win keep their corners for their own words
  const quiet = () => { const sc = G.S && G.S.screen; if (sc === 'title') return true; if (sc !== 'play') return false; return !(G.enemies || []).some((e) => e && !e.dead && !e.gone) && !(G.run && G.run.boss && !G.run.boss.dead); };
  const noteBox = () => {
    const w = 264, h = 46, play = G.S && G.S.screen === 'play', coop = (G.players || []).length > 1;
    return { w, h, x: (+G.VW || 960) - 12 - w - (play && coop ? 160 : 0), y: 640 - 12 - h };      // in couch play the room map holds the corner
  };
  const covers = () => { const c = G.cam, b = noteBox(); return !!c && G.S && G.S.screen === 'play' && (G.players || []).some((p) => { const x = p.x - c.x, y = p.y - c.y; return x > b.x - 20 && x < b.x + b.w + 20 && y > b.y - 30 && y < b.y + b.h + 20; }); };
  const update = guard((dt) => {
    dt = num(dt);
    if (G.run) for (const p of G.players || []) if (num(p.echoes) >= 1) raise(sv(), 'hold', Math.floor(p.echoes));
    veil += ((covers() ? 0.16 : 1) - veil) * Math.min(1, dt * 12);
    if (cur && !quiet() && cur.t < SHOW - 0.4) cur.t = SHOW - 0.4;           // the screen changed under it: let it go quickly
    if (cur && (cur.t += dt) >= SHOW) cur = null;
    if (!cur && queue.length && quiet()) { cur = { f: queue.shift(), t: 0 }; if (G.sfx) G.sfx('item'); }
    flush();
  });
  const draw = guard((ctx, t) => {
    if (!cur) return;
    { const sc = G.S && G.S.screen; if (sc && sc !== 'play' && sc !== 'title') return; }
    const f = cur.f, col = catOf[f.cat].col, k = Math.min(ease(cur.t / 0.4), ease((SHOW - cur.t) / 0.4));
    const { w, h, x, y: y0 } = noteBox(), y = y0 + (1 - k) * 6;
    const words = rewardWords(f);
    ctx.save(); ctx.globalAlpha = k * veil;
    rr(ctx, x, y, w, h, 5); ctx.fillStyle = 'rgba(20,14,9,0.88)'; ctx.fill();
    ctx.strokeStyle = 'rgba(255,236,210,0.14)'; ctx.lineWidth = 1; ctx.stroke();
    badge(ctx, f, x + 23, y + h / 2, 14, 'done');
    const tx = x + 46, room = x + w - 10 - tx;
    txt(ctx, fit(ctx, f.name, room, 15, 700, 0.3), tx, y + 20, 15, WHITE, 'left', 700, 0.3);
    if (words.name) txt(ctx, fit(ctx, 'Unlocked: ' + words.name, room, 12, 600), tx, y + 36, 12, A(col, 0.9), 'left', 600);
    else txt(ctx, 'Achievement earned', tx, y + 36, 12, DIM, 'left', 600);
    ctx.restore();
  });

  // ================================================================ the ACHIEVEMENTS screen
  const unseen = {};                                        // earned since the screen was last closed: marked NEW
  const VX = 40, VW = 868, TOP = 136, BOT = 594, CW = 429, CH = 94, GAP = 10, HEAD = 34;
  let rows = null, total = 0;                               // cards in reading order with their place in the scroll
  function layout() {
    rows = []; let y = 0;
    for (const [id] of CATS) {
      const fs = LIST.filter((f) => f.cat === id); if (!fs.length) continue;
      const head = y; y += HEAD;
      fs.forEach((f, i) => rows.push({ f, cat: id, head, col: i % 2, y: y + (i >> 1) * (CH + GAP) }));
      y += Math.ceil(fs.length / 2) * (CH + GAP) + 10;
    }
    total = y - 10 - GAP;
  }
  const V = { sel: 0, tab: -1, y: 0, to: 0, mx: -1, my: -1, wheel: 0, t0: 0, on: false };
  const maxY = () => Math.max(0, total - (BOT - TOP));
  const summary = () => { const s = sv(); return { done: LIST.filter((f) => s.done[f.id]).length, total: LIST.length }; };
  const SHORT = { movement: 'Moves', weapons: 'Guns' };
  const tabs = CATS.map(([id, name, col], i) => ({ id, name: SHORT[id] || name, col, x: VX + i * 87.2, y: 92, w: 83.2, h: 30 }));
  const BACK = { x: 40, y: 604, w: 128, h: 28 }, BAR = { x: 914, y: TOP, w: 8, h: BOT - TOP };
  const inside = (q, x, y, m = 0) => x >= q.x - m && x <= q.x + q.w + m && y >= q.y - m && y <= q.y + q.h + m;
  function reveal(i) {                                      // scroll just enough to show a card (with its heading)
    const r = rows[i], first = r.y - r.head <= HEAD;
    if (r.y - V.to < 4) V.to = first ? r.head : r.y - 8;
    else if (first && r.head < V.to) V.to = r.head;
    if (r.y + CH - V.to > BOT - TOP - 4) V.to = r.y + CH - (BOT - TOP) + 8;
    V.to = clamp(V.to, 0, maxY());
  }
  function jump(cat) { const i = rows.findIndex((r) => r.cat === cat); if (i >= 0) { V.sel = i; V.to = clamp(rows[i].head, 0, maxY()); } }
  const tick = () => { if (G.sfx) G.sfx('menu_move'); };
  window.addEventListener('wheel', (e) => { if (V.on && G.S && G.S.screen === 'feats') V.wheel += e.deltaMode === 1 ? e.deltaY * 32 : e.deltaY; }, { passive: true });

  const screen = {
    done: false,
    open: guard(() => { layout(); Object.assign(V, { sel: 0, tab: -1, y: 0, to: 0, mx: -1, my: -1, wheel: 0, t0: 0, on: true }); screen.done = false; rewards = null; for (const k in faces) delete faces[k]; }),
    update: guard((dt, i) => {
      if (!rows) layout();
      i = i || {}; V.t0 += num(dt);
      const n = rows.length, r = rows[V.sel], before = V.sel, tab0 = V.tab;
      if (V.tab >= 0) {
        if (i.left || i.right) { V.tab = clamp(V.tab + (i.right ? 1 : -1), 0, CATS.length - 1); jump(CATS[V.tab][0]); }
        if (i.down || i.ok) { V.tab = -1; }
      } else {
        if (i.right && r.col === 0 && rows[V.sel + 1] && rows[V.sel + 1].y === r.y) V.sel++;
        if (i.left && r.col === 1) V.sel--;
        if (i.down) { const j = rows.findIndex((q) => q.y > r.y); if (j >= 0) { const m = rows.findIndex((q) => q.y === rows[j].y && q.col === r.col); V.sel = m >= 0 ? m : j; } }
        if (i.up) { let j = -1; for (let q = 0; q < n; q++) if (rows[q].y < r.y) j = q; if (j < 0) V.tab = 0; else { const m = rows.findIndex((q) => q.y === rows[j].y && q.col === r.col); V.sel = m >= 0 ? m : j; } }
        if (V.sel !== before) reveal(V.sel);
      }
      if (V.sel !== before || V.tab !== tab0) tick();
      // mouse
      const mx = num(i.mx, -1), my = num(i.my, -1), moved = V.mx >= 0 && (mx !== V.mx || my !== V.my); V.mx = mx; V.my = my;
      if (V.wheel) { V.to = clamp(V.to + clamp(V.wheel, -400, 400), 0, maxY()); V.wheel = 0; }
      const at = rows.findIndex((q) => my >= TOP && my <= BOT && inside({ x: VX + q.col * (CW + GAP), y: TOP + q.y - V.y, w: CW, h: CH }, mx, my));
      if (moved && at >= 0) { V.sel = at; V.tab = -1; }
      if (i.click) {
        const tb = tabs.findIndex((q) => inside(q, mx, my, 2));
        if (tb >= 0) { V.tab = tb; jump(tabs[tb].id); tick(); }
        else if (inside(BAR, mx, my, 8)) V.to = clamp((my - BAR.y) / BAR.h * total - (BOT - TOP) / 2, 0, maxY());
        else if (inside(BACK, mx, my, 4)) close();
        else if (at >= 0) { V.sel = at; reveal(at); }
      }
      V.y += (V.to - V.y) * Math.min(1, num(dt, 0.016) * 16); if (Math.abs(V.to - V.y) < 0.4) V.y = V.to;
      if (i.back) close();
    }),
    draw: guard((ctx, t) => {
      if (!rows) layout();
      const s = sv(), sum = summary();
      ctx.save();
      if (!kit('backdrop', ctx, t, { lampX: 560, pool: 0.6 })) { ctx.fillStyle = '#2f2620'; const ex = Math.max(0, +G.VX || 0); ctx.fillRect(-ex, 0, 960 + 2 * ex, 640); }
      const sel = rows[V.sel], acc = catOf[V.tab >= 0 ? CATS[V.tab][0] : sel.cat].col;
      // header
      plate(ctx, 676, 18, 244, 62, GOLD, { r: 8 });
      txt(ctx, 'ACHIEVEMENTS', 40, 56, 34, WHITE, 'left', 700, 6);
      txt(ctx, 'UNLOCKED GEAR STARTS TURNING UP IN YOUR RUNS, FOR BOTH PLAYERS', 42, 78, 12, DIM, 'left', 600, 2);
      const cw2 = tw(ctx, ' / ' + sum.total, 20, 700); txt(ctx, ' / ' + sum.total, 908, 54, 20, DIM, 'right', 700); txt(ctx, String(sum.done), 908 - cw2, 54, 34, GOLD, 'right', 700);
      bar(ctx, 688, 66, 220, 6, sum.done / sum.total, GOLD);
      // category tabs
      tabs.forEach((q, i) => {
        const fs = LIST.filter((f) => f.cat === q.id), dn = fs.filter((f) => s.done[f.id]).length, on = V.tab >= 0 ? V.tab === i : sel.cat === q.id;
        if (on) { paint(ctx, q.x, q.y, q.w, q.h, 6, q.col); if (V.tab === i) { rr(ctx, q.x - 2.5, q.y - 2.5, q.w + 5, q.h + 5, 8); ctx.strokeStyle = WHITE; ctx.lineWidth = 2; ctx.stroke(); } } else plate(ctx, q.x, q.y, q.w, q.h, null, { r: 6, rivets: false, stripe: false, flat: true });
        txt(ctx, q.name, q.x + 8, q.y + 20, 13, on ? INK : TEXT, 'left', 700, 0.3);
        txt(ctx, dn === fs.length ? '✓' : dn + '/' + fs.length, q.x + q.w - 7, q.y + 20, 12, on ? 'rgba(28,19,10,0.85)' : dn === fs.length ? q.col : DIM, 'right', 700);
      });
      // cards
      rr(ctx, VX - 12, TOP - 6, VW + 26, BOT - TOP + 10, 8); ctx.fillStyle = 'rgba(24,17,11,0.8)'; ctx.fill(); ctx.strokeStyle = DARK; ctx.lineWidth = 2; ctx.stroke();
      ctx.save(); ctx.beginPath(); ctx.rect(VX - 8, TOP - 4, VW + 16, BOT - TOP + 6); ctx.clip();
      const heads = {};
      rows.forEach((r, i) => {
        const y = TOP + r.y - V.y;
        if (!heads[r.cat]) { heads[r.cat] = 1; const hy = TOP + r.head - V.y; if (hy > TOP - HEAD && hy < BOT) heading(ctx, catOf[r.cat], hy); }
        if (y > BOT || y + CH < TOP - 4) return;
        card(ctx, r.f, VX + r.col * (CW + GAP), y, i === V.sel && V.tab < 0, s, t);
      });
      ctx.restore();
      if (V.y > 1) shade(ctx, TOP - 4, 26, 1); if (V.y < maxY() - 1) shade(ctx, BOT + 2, 30, -1);
      // scroll bar
      ctx.fillStyle = 'rgba(255,240,220,0.1)'; ctx.fillRect(BAR.x, BAR.y, 4, BAR.h);
      const th = BAR.h * (BOT - TOP) / total; ctx.fillStyle = acc; ctx.fillRect(BAR.x, BAR.y + (BAR.h - th) * (V.y / (maxY() || 1)), 4, th);
      // footer
      const hot = inside(BACK, V.mx, V.my, 4);
      if (hot) paint(ctx, BACK.x, BACK.y, BACK.w, BACK.h, 7, AMBER); else plate(ctx, BACK.x, BACK.y, BACK.w, BACK.h, null, { r: 7, rivets: false, stripe: false });
      ctx.beginPath(); ctx.moveTo(BACK.x + 17, BACK.y + 9); ctx.lineTo(BACK.x + 11, BACK.y + 14); ctx.lineTo(BACK.x + 17, BACK.y + 19); ctx.strokeStyle = hot ? INK : TEXT; ctx.lineWidth = 2; ctx.stroke();
      txt(ctx, 'BACK', BACK.x + 26, BACK.y + 19, 14, hot ? INK : WHITE, 'left', 700, 1);
      { const ps = (G.players || []).filter(Boolean), pad = G.padCount && G.padCount() > 0 && (ps.some((p) => p.dev === 'pad') || !ps.some((p) => p.dev === 'kbm'));
        let xb = false; try { xb = pad && [...(navigator.getGamepads ? navigator.getGamepads() : [])].some((g) => g && g.connected && /xbox|xinput|045e/i.test(g.id)); } catch (e) { /* no pads */ }
        txt(ctx, !pad ? 'Esc' : xb ? 'B' : 'Circle', BACK.x + BACK.w - 10, BACK.y + 19, 12, hot ? INK : DIM, 'right', 600); }
      txt(ctx, V.tab >= 0 ? '← → category     ↓ browse' : G.padCount && G.padCount() ? 'Stick to browse' : 'Arrows to browse     Wheel to scroll', 908, 623, 13, TEXT, 'right', 600, 0.4);
      ctx.restore();
    }),
  };
  function close() { screen.done = true; V.on = false; for (const k in unseen) delete unseen[k]; flush(true); }
  function shade(ctx, y, h, dir) { const g = ctx.createLinearGradient(0, y, 0, y + h * dir), c = '30,22,15'; g.addColorStop(0, `rgba(${c},0.9)`); g.addColorStop(1, `rgba(${c},0)`); ctx.fillStyle = g; ctx.fillRect(VX - 6, dir > 0 ? y : y - h, VW + 12, h); }
  function bar(ctx, x, y, w, h, k, col) {
    ctx.fillStyle = 'rgba(16,11,7,0.75)'; ctx.fillRect(x, y, w, h); k = clamp(k); if (k <= 0) return;
    const g = ctx.createLinearGradient(x, 0, x + w, 0); g.addColorStop(0, A(col, 0.65)); g.addColorStop(1, col); ctx.fillStyle = g; ctx.fillRect(x, y, Math.max(2, w * k), h);
  }
  function heading(ctx, c, y) {
    ctx.fillStyle = c.col; ctx.fillRect(VX, y + 9, 4, 14);
    const s = c.name.toUpperCase(); txt(ctx, s, VX + 13, y + 21, 15, c.col, 'left', 700, 3);
    const w = tw(ctx, s, 15, 700, 3); ctx.fillStyle = A(c.col, 0.35); ctx.fillRect(VX + 22 + w, y + 16, VW - 22 - w, 1);
    if (c.id === 'coop') txt(ctx, 'TROPHIES', VX + VW, y + 11, 11, DIM, 'right', 700, 1.5);
  }
  function card(ctx, f, x, y, sel, s, t) {
    const done = !!s.done[f.id], secret = f.hidden && !done, col = catOf[f.cat].col, gifts = rw().of[f.id], split = x + CW - 132;
    ctx.save();
    plate(ctx, x, y, CW, CH, done ? col : null, { r: 8, rivets: false, stripe: done, flat: true, tone: done ? '#5b524a' : '#3a332d' });
    for (const [bx, by2, n] of [[11, 11, 0], [CW - 11, 11, 1], [11, CH - 11, 2], [CW - 11, CH - 11, 3]]) done ? bolt(ctx, x + bx, y + by2, 4.2, (n * 1.7 + f.id.length) % 1) : hole(ctx, x + bx, y + by2, 3.2);
    if (sel) { rr(ctx, x, y, CW, CH, 8); ctx.fillStyle = 'rgba(255,190,100,0.10)'; ctx.fill(); ctx.strokeStyle = A(AMBER, 0.85 + 0.15 * Math.sin(t * 5)); ctx.lineWidth = 3; ctx.stroke(); }
    badge(ctx, f, x + 42, y + CH / 2, 28, secret ? 'hidden' : done ? 'done' : 'open');
    // words
    const tx = x + 82, w = split - tx - 10;
    txt(ctx, fit(ctx, secret ? 'Hidden' : f.name, w, 17, 700), tx, y + 24, 17, done ? WHITE : secret ? DIM : TEXT, 'left', 700);
    wrap(ctx, secret ? 'Keep playing to discover this one.' : descOf(f), w, 13.5, 500).slice(0, 2).forEach((l, i) => txt(ctx, l, tx, y + 41 + i * 15, 13.5, done ? '#eadcc6' : '#cdbda7', 'left', 500));
    const by = y + CH - 14;
    if (done) {
      ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(tx + 1, by - 1); ctx.lineTo(tx + 4.5, by + 2.5); ctx.lineTo(tx + 11, by - 5); ctx.stroke();
      txt(ctx, 'EARNED', tx + 18, by + 3, 12, col, 'left', 700, 1.5);
      if (unseen[f.id]) { const nx = tx + 82; chamfer(ctx, nx, by - 9, 36, 15, 4); ctx.fillStyle = GOLD; ctx.fill(); txt(ctx, 'NEW', nx + 18, by + 3, 12, INK, 'center', 700, 1); }
    } else if (!secret) {
      const goal = f.once ? 1 : f.goal, p = f.once ? 0 : progress(f), lab = p + ' / ' + goal, lw = Math.max(54, tw(ctx, lab, 13, 700) + 8);
      bar(ctx, tx, by - 4, w - lw, 5, p / goal, col); txt(ctx, lab, tx + w, by + 2.5, 13, p ? WHITE : DIM, 'right', 700);
    }
    // reward
    ctx.fillStyle = 'rgba(15,10,6,0.55)'; ctx.fillRect(split, y + 12, 1.5, CH - 24); ctx.fillStyle = 'rgba(255,240,220,0.1)'; ctx.fillRect(split + 1.5, y + 12, 1, CH - 24);
    const cx = split + 66, words = rewardWords(f);
    if (secret) { icon(ctx, 'lock', cx, y + 36, 24, A(DIM, 0.7)); txt(ctx, '???', cx, y + 68, 13, DIM, 'center', 700, 1); }
    else if (gifts.length) {
      gifts.forEach((r, i) => {
        const ix = cx + (i - (gifts.length - 1) / 2) * 44; rewardIcon(ctx, r, ix, y + 30, 38, t, done ? 1 : 0.6);
        if (!done) { ctx.beginPath(); ctx.arc(ix + 15, y + 45, 8, 0, TAU); ctx.fillStyle = '#1f1711'; ctx.fill(); ctx.strokeStyle = A(DIM, 0.6); ctx.lineWidth = 1; ctx.stroke(); icon(ctx, 'lock', ix + 15, y + 44.5, 9.5, TEXT); }
      });
      txt(ctx, fit(ctx, words.name, 122, 13, 700), cx, y + 67, 13, done ? WHITE : TEXT, 'center', 700);
      txt(ctx, fit(ctx, words.type, 100, 11.5, 600), cx, y + 81, 11.5, done ? A(col, 0.95) : DIM, 'center', 600);
    } else { icon(ctx, 'trophy', cx, y + 36, 28, done ? GOLD : A(DIM, 0.6)); txt(ctx, 'Achievement', cx, y + 70, 13, done ? GOLD : DIM, 'center', 600); }
    ctx.restore();
  }

  G.feats = {
    event, update, draw, screen,
    locked: guard(locked, false), hint: guard(hint, ''), summary: guard(summary, { done: 0, total: LIST.length }),
    list: LIST, rewardsOf: (id) => rw().of[id] || [],       // read-only, for tests and other screens
  };
})();
