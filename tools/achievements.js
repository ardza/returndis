// earns every achievement with realistic event sequences; checks pools, persistence, bad input
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 960, height: 640 } }); let bad = 0;
  p.on('console', m => { if (/error|warn/.test(m.type()) && !/^light:/.test(m.text()) && !/ERR_|Failed to load/.test(m.text())) { bad++; console.log(m.type(), m.text()); } }); p.on('pageerror', e => { bad++; console.log('PAGEERR', e.message); });
  let seed = null; await p.exposeFunction('seedOf', () => 0);
  const go = async (sd) => { if (sd) { await p.goto('file://' + require('path').join(__dirname, '..') + '/src/CONTRACT.md'); await p.evaluate(o => { localStorage.clear(); if (o.k) localStorage.setItem(o.k, JSON.stringify(o.v)); }, sd); } await p.goto('file://' + require('path').join(__dirname, '..') + '/index.html', { waitUntil: 'domcontentloaded' }); await p.waitForTimeout(500); };
  await go({});
  const ok = (n, c, x = '') => { if (!c) bad++; console.log(c ? 'ok  ' : 'FAIL', n, x); };
  const T = { relic: 'RELICS', graft: 'GRAFTS', weapon: 'WEAPONS', alt: 'ALTS', consumable: 'CONSUMABLES' };
  const pools = () => p.evaluate(T => { const o = {}; for (const k in T) { const a = Object.keys(G[T[k]]); o[k] = [a.filter(i => !G.feats.locked(k, i)).length, a.length]; } o.character = [[...Array(19).keys()].filter(i => !G.feats.locked('character', i)).length, 19]; return o; }, T);
  const P0 = await pools(); console.log('open/total', JSON.stringify(P0));
  ok('minimums', P0.relic[0] >= 14 && P0.graft[0] >= 7 && P0.weapon[0] >= 5 && P0.alt[0] >= 5 && P0.character[0] === 4);
  ok('starter + default looks open', await p.evaluate(() => !G.feats.locked('weapon', 'carbine') && [0, 1, 2, 3, '0', '3'].every(i => !G.feats.locked('character', i)) && [4, '4', 18, '18'].every(i => G.feats.locked('character', i)) && !G.feats.locked('color', 5)));
  console.log('hints:', await p.evaluate(() => [G.feats.hint('weapon', 'longbow'), G.feats.hint('relic', 'orbit_drone'), G.feats.hint('character', 4), G.feats.hint('character', '13'), G.feats.hint('character', 2), '[' + G.feats.hint('relic', 'keen_filament') + ']'].join(' | ')));
  ok('every reward valid', await p.evaluate(() => G.feats.list.every(f => G.feats.rewardsOf(f.id).length === f.give.length)));
  ok('coop + hidden are trophies', await p.evaluate(() => G.feats.list.filter(f => f.cat === 'coop' || f.hidden).every(f => !f.give.length)));
  ok('unique ids', await p.evaluate(() => new Set(G.feats.list.map(f => f.id)).size === G.feats.list.length), await p.evaluate(() => G.feats.list.length));
  const res = await p.evaluate(() => {
    window.requestAnimationFrame = () => 0;
    const d = G._dbg, E = (n, i) => G.feats.event(n, i), out = [], done = id => !!G.save.feats.done[id];
    const kill = (n, o = {}) => { for (let i = 0; i < n; i++) E('kill', Object.assign({ enemy: 'sporeling', player: 0, weapon: 'carbine', elite: false, melee: false, alt: false }, o)); };
    const room = (o = {}) => E('room_clear', Object.assign({ type: 'combat', noHit: false, time: 60, floor: 0 }, o));
    const start = coop => { d.S.coop = !!coop; d.newRun(); };
    const step = (id, fn, near) => { const a = done(id); if (near) { near(); if (done(id)) out.push('EARLY ' + id); } fn(); out.push((!a && done(id) ? 'ok ' : 'FAIL(' + a + ',' + done(id) + ') ') + id); };
    start();
    step('self_test', () => kill(1), () => kill(9));
    step('works_on_my_machine', () => E('glitched', { count: 1 })); step('unstable_build', () => E('glitched', { count: 3 }), () => E('glitched', { count: 2 })); step('fully_corrupted', () => E('glitched', { count: 5 }));
    step('cutting_edge', () => kill(1, { melee: true }), () => kill(14, { melee: true }));
    step('clean_sweep', () => E('bullet_cut', { n: 8 }), () => E('bullet_cut', { n: 7 })); step('bullet_barber', () => { for (let i = 0; i < 15; i++) E('bullet_cut', { n: 3 }); });
    step('big_game', () => kill(10, { elite: true }));
    step('not_a_scratch', () => room({ noHit: true }), () => room());
    step('hard_to_hit', () => { for (let i = 0; i < 3; i++) room({ noHit: true }); }, () => { room({ noHit: true }); room(); });
    step('speed_cleaning', () => room({ time: 19 }), () => room({ time: 20.1 }));
    step('photo_finish', () => { d.players[0].hp = 8; room(); d.players[0].hp = 100; });
    step('weed_killer', () => E('boss_down', { floor: 0, noHit: false, time: 80 })); step('short_meeting', () => E('boss_down', { floor: 0, noHit: false, time: 40 }));
    step('going_down', () => E('floor', { floor: 1 }), () => E('floor', { floor: 0 })); step('the_deep_end', () => E('floor', { floor: 2 })); step('handle_with_care', () => E('boss_down', { floor: 1, noHit: false, time: 80 })); step('flawless', () => E('boss_down', { floor: 2, noHit: true, time: 80 }));
    step('style_points', () => E('vault', { style: 'slide' }), () => { E('vault', { style: 'roll' }); E('vault', { style: 'hurdle' }); E('vault', { style: 'roll' }); });
    step('up_and_over', () => E('vault', { style: 'roll' }));
    step('in_the_zone', () => E('flow', { level: 5 }), () => E('flow', { level: 4 }));
    step('perfect_vent', () => E('overclock', { player: 0 })); step('red_line', () => { for (let i = 0; i < 9; i++) E('overclock', { player: 0 }); });
    step('window_shopping', () => kill(1, { weapon: 'torrent' }), () => kill(1, { weapon: 'breacher' })); step('favourite_toy', () => kill(59, { weapon: 'torrent' }), () => kill(10, { weapon: 'breacher' }));
    step('top_shelf', () => E('weapon', { id: 'torrent', grade: 3 }), () => E('weapon', { id: 'torrent', grade: 2 }));
    out.push('ok scrap_value');
    step('old_faithful', () => kill(100)); step('walking_disaster', () => kill(310));
    step('message_received', () => E('log_found', { total: 1 })); step('archivist', () => E('log_found', { total: 10 }), () => E('log_found', { total: 9 }));
    step('bug_fix', () => { E('fault'); E('fault_cleared'); });
    step('first_purchase', () => E('buy', { kind: 'relic', price: 110 })); step('big_spender', () => { for (let i = 0; i < 6; i++) E('buy', { kind: 'heal', price: 85 }); });
    step('nest_egg', () => { d.players[0].echoes = 200; G.feats.update(0.016); }, () => { d.players[0].echoes = 199.9; G.feats.update(0.016); }); d.players[0].echoes = 0;
    step('fully_loaded', () => E('mods', { count: 6 }));
    step('cartographer', () => { for (let i = 0; i < 20; i++) room(); });
    step('no_stone_unturned', () => { for (const r of d.run.map.rooms.values()) if (r.type === 'combat') r.cleared = true; room(); });
    if (done('here_we_go_again')) out.push('EARLY loop'); step('suit_up', () => { E('vault', { style: 'roll' }); E('overclock', { player: 0 }); room({ noHit: true }); }, () => {
      const p = d.players[0], go = (fl, v, o, nh) => { d.enterRoom([...d.run.map.rooms.values()].find(r => r !== d.room), 's'); p.flow = fl; if (v) E('vault', { style: 'roll' }); if (o) E('overclock', { player: 0 }); room({ noHit: nh }); };
      go(5, 1, 0, true); go(5, 0, 1, true); go(4, 1, 1, true); go(5, 1, 1, false); go(5, 0, 0, true); d.enterRoom([...d.run.map.rooms.values()].find(r => r !== d.room), 's'); }); d.players[0].flow = 0;
    step('here_we_go_again', () => start());
    step('loopbreaker', () => E('win', { depth: 1, coop: false, time: 1600 })); step('time_trial', () => E('win', { depth: 1, coop: false, time: 1400 }));
    step('held_together', () => { d.players[0].grafts = Object.keys(G.GRAFTS).slice(0, 3); E('win', { depth: 1, coop: false, time: 1600 }); }); step('deeper_still', () => E('win', { depth: 2, coop: false, time: 1600 }));
    if (!done('loopborn')) out.push('NOT SOLO loopborn');
    start(true);
    step('better_together', () => { for (let i = 0; i < 5; i++) room(); }); step('jump_start', () => E('revive'));
    { const e = d.players[1]; e.echoes = 260; G.feats.update(0.016); out.push((G.save.feats.n.hold === 260 ? 'ok ' : 'FAIL ') + 'player 2 echoes count'); }
    step('fair_share', () => kill(1, { player: 1 }), () => { kill(40); kill(24, { player: 1 }); });
    out.push((done('loopborn') ? 'ok ' : 'FAIL ') + 'loopborn');
    const miss = G.feats.list.filter(f => !out.some(o => o.endsWith(' ' + f.id))); if (miss.length) out.push('missing: ' + miss.map(f => f.id));
    for (const n of ['nope', 'toString', '__proto__', undefined]) E(n, {}); for (const n of ['kill', 'buy', 'win', 'flow', 'mods', 'boss_down', 'room_clear', 'weapon', 'log_found', 'vault', 'bullet_cut', 'glitched']) { E(n); E(n, null); E(n, { n: NaN, price: 'x', count: null }); }
    G.feats.locked('zzz', 'q'); G.feats.locked(); G.feats.hint(); return out;
  });
  const f = res.filter(r => !r.startsWith('ok ')); if (f.length) bad++; console.log('steps ok:', res.length - f.length, 'others:', f);
  const all = await p.evaluate(() => G.feats.summary()); ok('all earned', all.done === all.total, JSON.stringify(all));
  await p.evaluate(() => G.writeSave()); await go(); ok('survives reload', (await p.evaluate(() => G.feats.summary().done)) === all.total);
  const P1 = await pools(); ok('all open after', Object.values(P1).every(([a, c]) => a === c), JSON.stringify(P1));
  await go({});
  ok('next-room rule', await p.evaluate(() => { const d = G._dbg; d.S.coop = false; d.newRun(); const a = G.feats.locked('relic', 'orbit_drone'); for (let i = 0; i < 99; i++) G.feats.event('kill', { weapon: 'carbine' }); if (G.save.feats.done.scrap_value) return false; G.feats.event('kill', { weapon: 'carbine' }); if (!G.save.feats.done.scrap_value) return false; const c = G.feats.locked('relic', 'orbit_drone'), r = [...d.run.map.rooms.values()].find(r => r.type === 'combat'); d.enterRoom(r, 's'); return a && c && !G.feats.locked('relic', 'orbit_drone'); }));
  const w = await p.evaluate(() => { let n = 0; const w = G.writeSave; G.writeSave = () => { n++; w(); }; for (let i = 0; i < 300; i++) G.feats.event('kill', { weapon: 'carbine' }); G.writeSave = w; return n; }); ok('throttled', w <= 5, w);
  const KEY = await p.evaluate(() => Object.keys(localStorage).find(k => { try { return JSON.parse(localStorage[k]).feats; } catch (e) { return false; } })); console.log('key', KEY);
  for (const [n, s] of [['corrupt', { feats: { v: 1, n: 5, sets: { guns: 'x' }, done: { ghosts: 1 }, by: null } }], ['corrupt2', { feats: 'hi' }], ['old save', { kills: 340, loops: 6, bestFloor: 3, wins: 0, prof: { carbine: 120, torrent: 40 }, p2: { prof: { torrent: 30, lumen: 5 } }, looks: [{ head: 9, body: 2, color: 5 }, { head: 1, body: 1, color: 1 }] }]]) {
    await go({ k: KEY, v: s });
    console.log(n, await p.evaluate(() => { G.feats.event('kill', { weapon: 'torrent' }); return JSON.stringify([G.feats.summary(), Object.keys(G.save.feats.done), 'worn look locked: ' + G.feats.locked('character', 9), G.feats.locked('character', 10), G.save.feats.n.kills, G.save.feats.by]); }));
  }
  console.log(bad ? 'PROBLEMS ' + bad : 'ALL GOOD'); await b.close();
})();
