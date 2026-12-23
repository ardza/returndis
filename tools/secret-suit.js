// The secret suit: held buttons at the start dress only that player, menus never mention it, saves keep it, colours never clash.
const { chromium } = require('playwright'), path = require('path');
const SHOTS = path.join(__dirname, '../shots/'); require('fs').mkdirSync(SHOTS, { recursive: true });
(async () => {
  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 1280, height: 720 } }); let bad = 0;
  p.on('pageerror', e => { bad++; console.log('PAGEERR', e.message); });
  await p.goto('file://' + path.join(__dirname, '../index.html'), { waitUntil: 'domcontentloaded' }); await p.waitForTimeout(500);
  const out = await p.evaluate(() => {
    window.requestAnimationFrame = () => 0; const d = G._dbg, S = d.S, L = d.save.looks, fails = [], ok = (n, c) => { if (!c) fails.push(n); };
    const N = G.art.CHARACTERS.findIndex(c => c.id === 'steelboy'), RED = G.art.CHARACTERS[N].color; let held = [[], []];
    const pad = k => ({ connected: true, index: k, id: 'DualSense', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, (_, j) => ({ pressed: held[k].includes(j), value: held[k].includes(j) ? 1 : 0 })) });
    navigator.getGamepads = () => [pad(0), pad(1)];
    const tick = () => { S.introT = 0; d.readPads ? d.readPads() : 0; d.step(1 / 60); };
    const press = id => { S.menu = null; d.step(1 / 60); const i = S.menu.items.findIndex(x => x.id === id || x.key === id); if (i < 0) { fails.push('no menu entry ' + id); return; } S.menuSel = S.menu.sel = i; d.pressed.Enter = true; d.step(1 / 60); };
    const suit = q => q.look.head === N && q.look.body === N, wipe = () => { S.suit = [false, false]; };
    const begin = (h0, h1) => { wipe(); d.toTerminal(); held = [h0, h1]; tick(); tick(); press('begin'); held = [[], []]; tick(); };
    S.coop = true; L[0] = Object.assign(L[0], { head: 0, body: 0, color: 0 }); L[1] = Object.assign(L[1], { head: 1, body: 1, color: 1 });
    begin([], []); ok('nothing held: nobody', !d.players.some(suit)); begin([6], [7]); ok('one button each: nobody', !d.players.some(suit));
    begin([6, 7], []); ok('player one only', suit(d.players[0]) && !suit(d.players[1])); ok('red suit', d.players[0].look.color === RED); ok('looks not touched', L[0].head === 0 && L[1].head === 1);
    d.render(); d.saveRun(); wipe(); d.toTerminal(); press('continue'); ok('kept in a saved loop', suit(d.players[0]) && !suit(d.players[1]));
    begin([], [6, 7]); ok('player two only', !suit(d.players[0]) && suit(d.players[1]));
    L[0].color = RED; begin([], [6, 7]); ok('partner wears red', suit(d.players[1]) && d.players[0].color !== d.players[1].color); begin([6, 7], [6, 7]); ok('both, partner red', d.players.every(suit) && d.players[0].color !== d.players[1].color);
    L[0].color = 0; L[1].color = RED; begin([6, 7], [6, 7]); ok('both, two red', d.players.every(suit) && d.players[0].color !== d.players[1].color); L[1].color = 1;
    begin([6, 7], []); d.newRun(); ok('stays on for the next loop', suit(d.players[0]));
    S.screen = 'pause'; press('locker'); S.lockP = 0; S.menu = null; d.step(1 / 60); const rows = d.buildMenu().items.filter(i => i.count);
    ok('not counted', rows.filter(i => i.key !== 'color').every(i => i.count === G.art.CHARACTERS.length - 1)); press('character'); press('lockBack'); ok('changing robots takes it off', !suit(d.players[0]));
    S.coop = false; L[0].color = 0; wipe(); d.toTerminal(); d.keys.KeyB = d.keys.KeyY = true; press('begin'); d.keys.KeyB = d.keys.KeyY = false; ok('keyboard, alone', suit(d.players[0]));
    S.coop = true; begin([6, 7], []); for (let i = 0; i < 80; i++) tick(); d.render(); return { fails, errs: [...d.errs].slice(0, 3) };
  });
  await p.screenshot({ path: SHOTS + 'secret-suit.png' }); console.log(JSON.stringify(out)); await b.close(); process.exit(out.fails.length || out.errs.length || bad ? 1 : 0);
})();
