const { chromium } = require('playwright');
const SHOTS = require('path').join(__dirname, '../shots/'); require('fs').mkdirSync(SHOTS, { recursive: true });
(async () => {
  const b = await chromium.launch(); const c = await b.newContext({ viewport: { width: 960, height: 640 } }); let p;
  const open = async () => { p = await c.newPage(); p.on('pageerror', e => console.log('PAGEERR', e.stack)); p.on('console', m => m.type() === 'error' && !/ERR_FILE/.test(m.text()) && console.log('ERR', m.text().slice(0, 400))); await p.goto('file://' + require('path').join(__dirname, '../index.html'), { waitUntil: 'domcontentloaded' }); await p.waitForTimeout(400); };
  const pick = async (id, n) => { await p.waitForTimeout(80); const ok = await p.evaluate(([id, n]) => { const S = G._dbg.S, i = S.menu.items.findIndex(x => x.id === id && (!n || x.n === n)); if (i < 0) return JSON.stringify(S.menu.items.map(x => x.id)); S.menuSel = i; return true; }, [id, n]); if (ok !== true) console.log('no item', id, ok); await p.keyboard.press('Enter'); await p.waitForTimeout(80); };
  const st = () => p.evaluate(() => { const d = G._dbg; return JSON.stringify({ s: d.S.screen, fl: d.run && d.run.floor, e: d.players[0] && d.players[0].echoes, hp: d.players.map(q => q.hp), v: G.save.vestige }); });
  await open(); await p.evaluate(() => { G.save.vestige = 0; const d = G._dbg; d.newRun(); d.players[0].echoes = 11; d.run.vestige = 30; });
  await p.keyboard.press('Escape'); await pick('save'); await p.screenshot({ path: SHOTS + 'saves.png' }); await pick('slot', 1); console.log('saved', await p.evaluate(() => JSON.stringify(G._dbg.S.menu.items.map(x => x.label + ' | ' + x.sub))));
  await p.keyboard.press('Escape'); await p.waitForTimeout(80); await p.keyboard.press('Escape'); await p.waitForTimeout(80); await p.evaluate(() => { const d = G._dbg; d.startFloor(1); d.players[0].echoes = 99; });
  await p.keyboard.press('Escape'); await pick('save'); await pick('slot', 2); await pick('slot', 1); console.log('overwrite asks:', await p.evaluate(() => G._dbg.S.menu.items[0].label)); await p.keyboard.press('Escape'); await p.waitForTimeout(80); await p.keyboard.press('Escape'); await p.waitForTimeout(80);
  await p.evaluate(() => G._dbg.die()); console.log('died', await st()); await p.waitForTimeout(1500); await p.keyboard.press('Enter'); await p.waitForTimeout(150); await pick('load'); await pick('slot', 1); console.log('slot1 after death', await st());
  await p.evaluate(() => G._dbg.die()); console.log('die again, no extra vestige', await st()); await p.close();
  await open(); await p.evaluate(() => G._dbg.toTerminal()); await pick('load'); await p.screenshot({ path: SHOTS + 'load.png' }); await pick('slot', 2); console.log('slot2 after restart', await st());
  await b.close();
})();
