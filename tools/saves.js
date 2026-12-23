const { chromium } = require('playwright');
const SHOTS = require('path').join(__dirname, '../shots/'); require('fs').mkdirSync(SHOTS, { recursive: true });
(async () => {
  const b = await chromium.launch(); const c = await b.newContext({ viewport: { width: 960, height: 640 } }); let p;
  const open = async () => { p = await c.newPage(); p.on('pageerror', e => console.log('PAGEERR', e.stack)); p.on('console', m => m.type() === 'error' && !/ERR_FILE/.test(m.text()) && console.log('ERR', m.text().slice(0, 400))); await p.goto('file://' + require('path').join(__dirname, '../index.html'), { waitUntil: 'domcontentloaded' }); await p.waitForTimeout(500); };
  const snap = () => p.evaluate(() => { const d = G._dbg; return JSON.stringify({ scr: d.S.screen, floor: d.run.floor, room: [d.room.gx, d.room.gy, d.room.type, d.room.cleared], cleared: [...d.run.map.rooms.values()].filter(r => r.cleared).length, vis: [...d.run.map.rooms.values()].filter(r => r.visited).length, n: d.run.map.rooms.size, echoes: d.players.map(q => q.echoes), kills: d.run.kills, pl: d.players.map(q => [q.id, q.hp, q.maxHp, q.weapon, q.relics, q.grafts, q.faults, q.gadgets, q.flow, q.color]) }); });
  await open();
  await p.evaluate(() => { const d = G._dbg; d.S.coop = true; d.newRun(); d.startFloor(1); d.players[0].echoes = 77; d.players[1].echoes = 21; d.run.kills = 12; const R = [...d.run.map.rooms.values()];
    const [a, q] = d.players; a.relics.push(Object.keys(G.RELICS)[2]); q.grafts.push(Object.keys(G.GRAFTS)[1]); q.gadgets = [null, Object.keys(G.CONSUMABLES)[0], null, Object.keys(G.CONSUMABLES)[1]]; a.faults.push({ id: Object.keys(G.FAULTS)[0], prog: 4 }); a.weapon = { id: 'carbine', grade: 3, alt: Object.keys(G.ALTS)[1], traits: [Object.keys(G.TRAITS)[0]] }; G.recalc(a); G.recalc(q); a.hp = 41; q.hp = 63; a.flow = 3;
    const t = R.find(r => r.type === 'shop') || R[1]; d.enterRoom(t, 'n'); });
  const before = await snap();
  await p.keyboard.press('Escape'); await p.waitForTimeout(100); await p.evaluate(() => { const i = G._dbg.S.menu.items.findIndex(x => x.id === 'savequit'); G._dbg.S.menuSel = i; }); await p.keyboard.press('Enter'); await p.waitForTimeout(200);
  console.log('after save+quit:', await p.evaluate(() => G._dbg.S.screen)); await p.close();
  await open(); await p.evaluate(() => G._dbg.toTerminal()); await p.waitForTimeout(150);
  console.log('first terminal row:', await p.evaluate(() => JSON.stringify([G._dbg.S.menu.items[0].label, G._dbg.S.menu.items[0].sub])));
  await p.screenshot({ path: SHOTS + 'terminal.png' });
  await p.keyboard.press('Enter'); await p.waitForTimeout(100);
  if (await p.evaluate(() => G._dbg.S.screen === 'bench')) { for (const k of ['Space', 'KeyL', 'KeyW', 'ArrowUp', 'Space', 'Enter']) { await p.keyboard.press(k, { delay: 60 }); await p.waitForTimeout(80); } await p.waitForTimeout(1100); }   // both say who plays on what first
  const after = await snap();
  console.log('resume identical:', before === after); if (before !== after) console.log(before, '\n', after);
  await p.waitForTimeout(800); await p.screenshot({ path: SHOTS + 'resumed.png' });
  await p.evaluate(() => G._dbg.die()); console.log('saved run gone after death:', await p.evaluate(() => G._dbg.peekRun() === null));
  await p.evaluate(() => { localStorage.setItem('loopborn.save.v1', '{broken'); localStorage.setItem('loopborn.run.v1', '{"v":1,"rooms":[],"players":[],"run":{}}'); }); await p.close();
  await open(); console.log('damaged save, backup loaded, loops =', await p.evaluate(() => G.save.loops)); await p.evaluate(() => { G._dbg.resumeRun(); }); console.log('damaged run ->', await p.evaluate(() => G._dbg.S.screen));
  await b.close();
})();
