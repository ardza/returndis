const { chromium } = require('playwright');
(async () => { const b = await chromium.launch(); const p = await b.newPage(); p.on('console', m => m.type() === 'error' && !/ERR_FILE/.test(m.text()) && console.log('ERR', m.text().slice(0, 300))); await p.goto('file://' + require('path').join(__dirname, '../index.html'), { waitUntil: 'domcontentloaded' }); await p.waitForTimeout(500);
 console.log(await p.evaluate(() => { window.requestAnimationFrame = () => 0; const d = G._dbg, bad = []; let n = 0;
  const probe = (kind, id) => { d.S.coop = true; d.newRun(); const r = [...d.run.map.rooms.values()].find(r => r.type === 'combat'); d.enterRoom(r, 's'); G.enemies.length = 0; const [a, q] = d.players; if (kind === 'graft') a.grafts.push(id); if (kind === 'fault') a.faults.push({ id, prog: 0 }); G.recalc(a); G.recalc(q);
   a.echoes = q.echoes = 500; G.ebul.length = 0; G.eShot(300, 300, 0, 200, 6, '#f00'); const spd = G.ebul[0].s; G.ebul.length = 0; a.inv = 0; G.hurtPlayer(a, 5); d.pressed.ShiftLeft = true; d.keys.KeyD = true; d.step(1 / 60); d.keys.KeyD = false; for (let i = 0; i < 20; i++) d.step(1 / 60);
   return { spd, echoes: q.echoes, p2: JSON.stringify([q.stats, q.hp, q.heat]), p1: JSON.stringify([a.stats, a.maxHp, +a.heat.toFixed(3)]) }; };
  const base = probe(); for (const [k, t] of [['graft', G.GRAFTS], ['fault', G.FAULTS]]) for (const id in t) { n++; const xs = [probe(k, id), probe(k, id), probe(k, id), probe(k, id)];   // a real spill happens every time; a stray pickup in a random room does not
    for (const f of ['spd', 'echoes', 'p2']) if (xs.every(x => x[f] !== base[f])) bad.push(t[id].name + ': ' + f); }
  const h = id => { const x = probe(...id); return JSON.parse(x.p1)[2]; };
  return JSON.stringify({ checked: n, spillsOntoPartnerOrTeam: bad, heat: { none: h([]), thrusters: h(['graft', 'driftlung']), furnace: h(['graft', 'echo_furnace']), backfire: h(['fault', 'leaking_purse']) }, errs: d.errs.size }); })); await b.close(); })();
