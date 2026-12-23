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
  ok('coop + hidden are trophies, but for the secret one', await p.evaluate(() => G.feats.list.filter(f => (f.cat === 'coop' || f.hidden) && f.id !== 'suit_up').every(f => !f.give.length)));
  // the secret character: every word drawn on every page of the screen, and every portrait, before and after he is earned
  const peek = () => p.evaluate(() => {
    const raf = window.requestAnimationFrame; window.requestAnimationFrame = () => 0; const c = document.createElement('canvas'); c.width = 960; c.height = 640; const x = c.getContext('2d'), said = new Set(), faces = new Set(), C2 = CanvasRenderingContext2D.prototype, ft = C2.fillText, dp = G.art.drawPlayer;
    C2.fillText = function (t, ...a) { said.add(String(t)); return ft.call(this, t, ...a); }; G.art.drawPlayer = (k, q, ...a) => { faces.add(q.look && q.look.head); return dp(k, q, ...a); };
    const scr = G.feats.screen; scr.open(); const none = { up: false, down: false, left: false, right: false, ok: false, back: false }; for (let i = 0; i < 40; i++) { scr.update(1 / 60, Object.assign({}, none, { down: true })); for (let k = 0; k < 30; k++) scr.update(1 / 60, none); scr.draw(x, i); }
    C2.fillText = ft; G.art.drawPlayer = dp; window.requestAnimationFrame = raf; const n = G.art.CHARACTERS.findIndex(q => q.id === 'steelboy'), f = G.feats.list.find(q => q.id === 'suit_up'), all = [...said].join(' ');
    return { words: said.size, faces: faces.size, name: all.includes(G.art.CHARACTERS[n].name), feat: all.includes(f.name) || all.includes(f.desc.slice(0, 20)), face: faces.has(n), hint: G.feats.hint('character', n) };
  });
  const before = await peek(); ok('secret character shows nowhere', before.words > 60 && before.faces > 3 && !before.name && !before.feat && !before.face && !before.hint, JSON.stringify(before));
  ok('unique ids', await p.evaluate(() => new Set(G.feats.list.map(f => f.id)).size === G.feats.list.length), await p.evaluate(() => G.feats.list.length));
  const res = await p.evaluate(() => {
    window.requestAnimationFrame = () => 0;
    const inDesc = id => +/under (\d+)/.exec(G.feats.list.find(f => f.id === id).desc)[1], L = { room: inDesc('speed_cleaning'), boss: inDesc('short_meeting'), win: inDesc('time_trial') };
    const d = G._dbg, E = (n, i) => G.feats.event(n, i), out = [], done = id => !!G.save.feats.done[id];
    const kill = (n, o = {}) => { for (let i = 0; i < n; i++) E('kill', Object.assign({ enemy: 'sporeling', player: 0, weapon: 'carbine', elite: false, melee: false, alt: false }, o)); };
    const room = (o = {}) => E('room_clear', Object.assign({ type: 'combat', noHit: false, time: 60, floor: 0 }, o));
    const start = coop => { d.S.coop = !!coop; d.newRun(); };
    const step = (id, fn, near) => { const a = done(id); if (near) { near(); if (done(id)) out.push('EARLY ' + id); } fn(); out.push((!a && done(id) ? 'ok ' : 'FAIL(' + a + ',' + done(id) + ') ') + id); };
    const g = id => G.feats.list.find(f => f.id === id).goal, N = (n, fn) => { for (let i = 0; i < n; i++) fn(i); };       // goals come from the game, so tuning them never breaks this
    const count = (id, one) => step(id, one, () => N(g(id) - 1 - Math.floor(G.save.feats.n[G.feats.list.find(f => f.id === id).stat] || 0), one));
    start();
    count('self_test', () => kill(1));
    step('works_on_my_machine', () => E('glitched', { count: 1 })); for (const id of ['unstable_build', 'fully_corrupted']) step(id, () => E('glitched', { count: g(id) }), () => E('glitched', { count: g(id) - 1 }));
    count('cutting_edge', () => kill(1, { melee: true })); step('clean_sweep', () => E('bullet_cut', { n: 8 }), () => E('bullet_cut', { n: 7 })); count('bullet_barber', () => E('bullet_cut', { n: 1 }));
    count('big_game', () => kill(1, { elite: true })); if (G.altHit !== undefined) count('other_barrel', () => kill(1, { alt: true }));
    count('not_a_scratch', () => { room({ noHit: true }); room(); }); step('hard_to_hit', () => room({ noHit: true }), () => { N(g('hard_to_hit') - 1, () => room({ noHit: true })); room(); N(g('hard_to_hit') - 1, () => room({ noHit: true })); });
    step('speed_cleaning', () => room({ time: L.room - 0.1 }), () => room({ time: L.room + 0.1 }));
    step('photo_finish', () => { d.players[0].hp = 8; room(); d.players[0].hp = 100; });
    step('weed_killer', () => E('boss_down', { floor: 0, noHit: false, time: 900 })); step('short_meeting', () => E('boss_down', { floor: 0, noHit: false, time: L.boss - 1 }), () => E('boss_down', { floor: 0, noHit: false, time: L.boss + 1 }));
    step('going_down', () => E('floor', { floor: 1 }), () => E('floor', { floor: 0 })); step('the_deep_end', () => E('floor', { floor: 2 })); step('handle_with_care', () => E('boss_down', { floor: 1, noHit: false, time: 900 })); step('flawless', () => E('boss_down', { floor: 2, noHit: true, time: 900 }));
    if (G.feats.list.some(f => f.id === 'clocking_in')) { step('clocking_in', () => E('floor', { floor: 3 })); step('quitting_time', () => E('boss_down', { floor: 3, noHit: false, time: 900 })); count('safety_record', () => room({ noHit: true, floor: 3 })); }
    step('style_points', () => E('vault', { style: 'slide' }), () => { E('vault', { style: 'roll' }); E('vault', { style: 'hurdle' }); E('vault', { style: 'roll' }); }); count('up_and_over', () => E('vault', { style: 'roll' }));
    step('in_the_zone', () => E('flow', { level: 5 }), () => E('flow', { level: 4 }));
    step('perfect_vent', () => E('overclock', { player: 0 })); count('red_line', () => E('overclock', { player: 0 }));
    { const guns = Object.keys(G.WEAPONS).filter(w => w !== 'carbine' && w !== 'torrent'); step('window_shopping', () => kill(1, { weapon: guns[g('window_shopping') - 2] }), () => N(g('window_shopping') - 2, i => kill(1, { weapon: guns[i] }))); }
    step('favourite_toy', () => kill(1, { weapon: 'torrent' }), () => kill(g('favourite_toy') - 1, { weapon: 'torrent' })); step('top_shelf', () => E('weapon', { id: 'torrent', grade: g('top_shelf') }), () => E('weapon', { id: 'torrent', grade: g('top_shelf') - 1 }));
    if (!done('scrap_value')) count('scrap_value', () => kill(1)); else out.push('ok scrap_value'); count('old_faithful', () => kill(1)); if (!done('walking_disaster')) count('walking_disaster', () => kill(1)); else out.push('ok walking_disaster');
    step('message_received', () => E('log_found', { total: 1 })); step('archivist', () => E('log_found', { total: g('archivist') }), () => E('log_found', { total: g('archivist') - 1 }));
    step('bug_fix', () => { E('fault'); E('fault_cleared'); });
    step('first_purchase', () => E('buy', { kind: 'relic', price: 110 })); count('big_spender', () => E('buy', { kind: 'heal', price: 1 }));
    { const h = g('nest_egg'); step('nest_egg', () => { d.players[0].echoes = h; G.feats.update(0.016); }, () => { d.players[0].echoes = h - 0.1; G.feats.update(0.016); }); } d.players[0].echoes = 0;
    step('fully_loaded', () => E('mods', { count: g('fully_loaded') }), () => E('mods', { count: g('fully_loaded') - 1 }));
    count('cartographer', () => room()); count('grand_tour', () => room());
    step('no_stone_unturned', () => { for (const r of d.run.map.rooms.values()) if (r.type === 'combat') r.cleared = true; room(); });
    if (done('here_we_go_again')) out.push('EARLY loop'); step('suit_up', () => { E('vault', { style: 'roll' }); E('overclock', { player: 0 }); room({ noHit: true }); }, () => {
      const p = d.players[0], go = (fl, v, o, nh) => { d.enterRoom([...d.run.map.rooms.values()].find(r => r !== d.room), 's'); p.flow = fl; if (v) E('vault', { style: 'roll' }); if (o) E('overclock', { player: 0 }); room({ noHit: nh }); };
      go(5, 1, 0, true); go(5, 0, 1, true); go(4, 1, 1, true); go(5, 1, 1, false); go(5, 0, 0, true); d.enterRoom([...d.run.map.rooms.values()].find(r => r !== d.room), 's'); }); d.players[0].flow = 0;
    step('here_we_go_again', () => start()); for (const id of ['regular_customer', 'part_of_the_furniture', 'old_hand']) step(id, start, () => N(g(id) - 1 - G.save.feats.n.loops, start));
    step('loopbreaker', () => E('win', { depth: 1, coop: false, time: L.win * 60 + 9 })); step('time_trial', () => E('win', { depth: 1, coop: false, time: L.win * 60 - 9 }));
    step('held_together', () => { d.players[0].grafts = Object.keys(G.GRAFTS).slice(0, 6); E('win', { depth: 1, coop: false, time: 9999 }); }); step('deeper_still', () => E('win', { depth: 2, coop: false, time: 9999 }));
    if (!done('loopborn')) out.push('NOT SOLO loopborn');
    start(true);
    step('better_together', () => { for (let i = 0; i < 5; i++) room(); }); step('jump_start', () => E('revive'));
    { const e = d.players[1]; e.echoes = 7360; G.feats.update(0.016); out.push((G.save.feats.n.hold === 7360 ? 'ok ' : 'FAIL ') + 'player 2 echoes count'); }
    step('fair_share', () => kill(1, { player: 1 }), () => { kill(40); kill(24, { player: 1 }); });
    out.push((done('loopborn') ? 'ok ' : 'FAIL ') + 'loopborn');
    const miss = G.feats.list.filter(f => !out.some(o => o.endsWith(' ' + f.id))); if (miss.length) out.push('missing: ' + miss.map(f => f.id));
    for (const n of ['nope', 'toString', '__proto__', undefined]) E(n, {}); for (const n of ['kill', 'buy', 'win', 'flow', 'mods', 'boss_down', 'room_clear', 'weapon', 'log_found', 'vault', 'bullet_cut', 'glitched']) { E(n); E(n, null); E(n, { n: NaN, price: 'x', count: null }); }
    G.feats.locked('zzz', 'q'); G.feats.locked(); G.feats.hint(); return out;
  });
  const f = res.filter(r => !r.startsWith('ok ')); if (f.length) bad++; console.log('steps ok:', res.length - f.length, 'others:', f);
  const all = await p.evaluate(() => G.feats.summary()); ok('all earned', all.done === all.total, JSON.stringify(all));
  const after = await peek(); ok('once earned he is on the list', after.name && after.feat && !after.hint, JSON.stringify(after));
  await p.evaluate(() => G.writeSave()); await go(); ok('survives reload', (await p.evaluate(() => G.feats.summary().done)) === all.total);
  const P1 = await pools(); ok('all open after', Object.values(P1).every(([a, c]) => a === c), JSON.stringify(P1));
  await go({});
  ok('next-room rule', await p.evaluate(() => { const d = G._dbg; d.S.coop = false; d.newRun(); const a = G.feats.locked('relic', 'orbit_drone'), goal = G.feats.list.find(f => f.id === 'scrap_value').goal; for (let i = 0; i < goal - 1; i++) G.feats.event('kill', { weapon: 'carbine' }); if (G.save.feats.done.scrap_value) return false; G.feats.event('kill', { weapon: 'carbine' }); if (!G.save.feats.done.scrap_value) return false; const c = G.feats.locked('relic', 'orbit_drone'), r = [...d.run.map.rooms.values()].find(r => r.type === 'combat'); d.enterRoom(r, 's'); return a && c && !G.feats.locked('relic', 'orbit_drone'); }));
  const w = await p.evaluate(() => { let n = 0; const w = G.writeSave; G.writeSave = () => { n++; w(); }; for (let i = 0; i < 300; i++) G.feats.event('kill', { weapon: 'carbine' }); G.writeSave = w; return n; }); ok('throttled', w <= 5, w);
  const KEY = await p.evaluate(() => Object.keys(localStorage).find(k => { try { return JSON.parse(localStorage[k]).feats; } catch (e) { return false; } })); console.log('key', KEY);
  for (const [n, s] of [['corrupt', { feats: { v: 1, n: 5, sets: { guns: 'x' }, done: { ghosts: 1 }, by: null } }], ['corrupt2', { feats: 'hi' }], ['old save', { kills: 340, loops: 6, bestFloor: 3, wins: 0, prof: { carbine: 120, torrent: 40 }, p2: { prof: { torrent: 30, lumen: 5 } }, looks: [{ head: 9, body: 2, color: 5 }, { head: 1, body: 1, color: 1 }] }]]) {
    await go({ k: KEY, v: s });
    console.log(n, await p.evaluate(() => { G.feats.event('kill', { weapon: 'torrent' }); return JSON.stringify([G.feats.summary(), Object.keys(G.save.feats.done), 'worn look locked: ' + G.feats.locked('character', 9), G.feats.locked('character', 10), G.save.feats.n.kills, G.save.feats.by]); }));
  }
  console.log(bad ? 'PROBLEMS ' + bad : 'ALL GOOD'); await b.close();
})();
