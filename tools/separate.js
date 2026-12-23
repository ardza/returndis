// Co-op: everything is separate per player (echoes, loot, vestige, upgrades, gun mastery, Fault progress, rebuilds). Also checks the Options menu.
const { chromium } = require('playwright'), path = require('path'), SH = path.join(__dirname, '../shots/'); require('fs').mkdirSync(SH, { recursive: true });
(async () => {
  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 960, height: 640 }, deviceScaleFactor: 2 }); p.on('pageerror', e => console.log('PAGEERR', e.message)); p.on('console', m => m.type() === 'error' && !/ERR_FILE/.test(m.text()) && console.log('ERR', m.text().slice(0, 300)));
  await p.goto('file://' + path.join(__dirname, '../index.html'), { waitUntil: 'domcontentloaded' }); await p.waitForTimeout(600);
  const out = await p.evaluate(() => {
    window.requestAnimationFrame = () => 0; const d = G._dbg, o = {}, S = d.S, bad = o.bad = [], ok = (n, c) => { if (!c) bad.push(n); };
    const menu = () => { S.menu = null; d.step(1 / 60); d.render(); return S.menu.items; }, press = k => { d.pressed[k] = true; d.step(1 / 60); d.pressed[k] = false; d.render(); };
    S.coop = true; d.save.vestige = 100; d.save.up = {}; d.save.p2 = { vestige: 30, up: {}, prof: {} }; d.toTerminal(); menu();
    const pick = id => { S.menuSel = S.menu.items.findIndex(i => i.id === id); press('Enter'); };
    pick('hp'); ok('P1 pays alone', d.save.vestige === 70 && d.save.p2.vestige === 30 && d.save.up.hp === 1 && !d.save.p2.up.hp);
    pick('upWho'); ok('switched to P2', S.upP === 1); pick('hp'); ok('P2 pays alone', d.save.p2.vestige === 0 && d.save.vestige === 70 && d.save.p2.up.hp === 1); pick('hp'); ok('P2 cannot overspend', d.save.p2.up.hp === 1);
    d.save.p2.up = {}; d.newRun(); const [a, q] = d.players; ok('upgrade only on P1', a.maxHp === 115 && q.maxHp === 100);
    const room = t => { let r; for (let k = 0; k < 30 && !r; k++) { r = [...d.run.map.rooms.values()].find(r => r.type === t); if (!r) d.startFloor(0); } d.enterRoom(r, 's'); for (let k = 0; k < 60; k++) d.step(1 / 60); return r; };
    const take = (pl, it) => { pl.x = it.x; pl.y = it.y; const o2 = d.players.find(z => z !== pl); o2.x = it.x + 200; o2.y = it.y + 200; d.pressed[pl.id ? 'Enter' : 'KeyF'] = true; d.step(1 / 60); d.pressed.Enter = d.pressed.KeyF = false; };
    const shop = room('shop'), it = shop.items[0]; a.echoes = 500; q.echoes = 20; const pr = it.price;
    take(q, it); ok('P2 refused', q.echoes === 20 && !q.relics.length); take(a, it); ok('P1 buys, P2 not charged', a.echoes === 500 - pr && q.echoes === 20 && a.relics.length === 1); ok('still there for P2', !it.gone);
    take(a, it); ok('P1 cannot buy twice', a.echoes === 500 - pr && a.relics.length === 1); q.echoes = 900; take(q, it); ok('P2 buys their own', q.echoes === 900 - pr && q.relics[0] === a.relics[0] && it.gone);
    const rc = shop.items.find(i => i.kind === 'recon'); a.echoes = 900; take(a, rc); ok('rebuild is P1 only', a.recon === 1 && !q.recon);
    a.inv = q.inv = 0; a.relics = []; q.relics = []; a.shield = q.shield = 0; q.hp = 1; G.hurtPlayer(q, 50); a.inv = 0; a.hp = 1; G.hurtPlayer(a, 50); ok('P1 rebuilt, P2 still down', !a.downed && q.downed && S.screen === 'play'); q.downed = false; q.hp = 100; for (let k = 0; k < 40; k++) d.step(1 / 60);
    const w = { kind: 'weapon', x: 500, y: 400 }; const id0 = Object.keys(G.WEAPONS)[2]; w.wpn = { id: id0, grade: 2, alt: null, traits: [] }; w.wpn2 = { id: id0, grade: 2, alt: null, traits: [] }; w.resolved = true; d.room.items.length = 0; d.room.items.push(w);
    const oa = a.weapon.id, oq = q.weapon.id; take(a, w); take(q, w); ok('both get the gun', a.weapon.id === id0 && q.weapon.id === id0 && a.weapon !== q.weapon && w.gone); ok('old guns left for their owners', d.room.items.filter(i => !i.gone).map(i => i.by ? i.by[0] : i.kind + '?').sort().join() === '0,1');
    a.faults = [{ id: 'leaking_purse', prog: 0 }]; q.faults = []; const ea = a.echoes, eq = q.echoes, fa = a.flow = 0; q.flow = 0; G.addEchoes(q, 10); ok('partner echoes do not clear my Fault', a.faults[0].prog === 0 && a.echoes === ea && q.echoes > eq);
    d.room.pickups.length = 0; d.room.pickups.push({ k: 'echo', x: a.x, y: a.y, vx: 0, vy: 0, v: 5 }); q.x = a.x + 300; const e1 = a.echoes, e2 = q.echoes; for (let k = 0; k < 3; k++) d.step(1 / 60); ok('a pickup pays both', a.echoes > e1 && q.echoes > e2);
    d.save.vestige = d.save.p2.vestige = 0; d.run.vestige = 12; d.saveRun('t'); const ec = d.players.map(z => z.echoes); d.resumeRun('t'); ok('wallets survive a save', d.players.map(z => z.echoes).join() === ec.join()); d.die(); ok('both bank vestige', d.save.vestige === 12 && d.save.p2.vestige === 12);
    // options
    S.screen = 'title'; menu(); ok('no aim entry', !S.menu.items.some(i => /aim/i.test(i.label))); S.menuSel = S.menu.items.findIndex(i => i.id === 'options'); press('Enter'); ok('opens', S.screen === 'options'); menu(); o.rows = S.menu.items.map(i => i.label + '=' + i.value);
    const v0 = G.getVolume(); S.menuSel = 0; press('ArrowLeft'); ok('volume down', Math.abs(G.getVolume() - (v0 - 0.1)) < 0.06); const li = S.menu.items.findIndex(i => i.key === 'light'); S.menuSel = li; press('ArrowRight'); ok('light high', G.light.quality === 2 && !G.light.auto); press('ArrowRight'); press('ArrowRight'); ok('light off', G.light.quality === 0); press('ArrowRight'); ok('light auto', G.light.auto);
    press('Escape'); ok('back to title', S.screen === 'title'); o.errs = d.errs.size; return o;
  });
  console.log(JSON.stringify(out)); console.log(out.bad.length ? 'FAILED' : 'ALL GOOD');
  for (const [n, f] of Object.entries({ opt: () => { const d = G._dbg; d.S.screen = 'title'; d.S.menu = null; d.step(0.016); d.S.menuSel = d.S.menu.items.findIndex(i => i.id === 'options'); d.pressed.Enter = true; d.step(0.016); d.pressed.Enter = false; }, up: () => { const d = G._dbg; d.save.vestige = 145; d.save.p2.vestige = 62; d.save.p2.up = { dmg: 2 }; d.S.coop = true; d.toTerminal(); d.S.upP = 1; } })) { await p.evaluate(f); await p.evaluate(() => { for (let i = 0; i < 3; i++) { G._dbg.step(0.016); G._dbg.render(); } }); await p.screenshot({ path: SH + 'sep_' + n + '.png' }); }
  await b.close();
})();
