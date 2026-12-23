// The secret suit: held buttons at the start dress only that player, menus never mention it, saves keep it, colours never clash.
const { chromium } = require('playwright'), path = require('path');
const SHOTS = path.join(__dirname, '../shots/'); require('fs').mkdirSync(SHOTS, { recursive: true });
(async () => {
  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 1280, height: 720 } }); let bad = 0;
  p.on('pageerror', e => { bad++; console.log('PAGEERR', e.message); });
  await p.goto('file://' + path.join(__dirname, '../index.html'), { waitUntil: 'domcontentloaded' }); await p.waitForTimeout(500);
  const out = await p.evaluate(() => {
    window.requestAnimationFrame = () => 0; const d = G._dbg, S = d.S, L = d.save.looks, fails = [], ok = (n, c) => { if (!c) fails.push(n); };
    G.ui.couch = null;   // without the bench; tools/couch.js checks the suit there
    const N = G.art.CHARACTERS.findIndex(c => c.id === 'steelboy'), RED = G.art.CHARACTERS[N].color; let held = [[], []];
    const pad = k => ({ connected: true, index: k, id: 'DualSense', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, (_, j) => ({ pressed: held[k].includes(j), value: held[k].includes(j) ? 1 : 0 })) });
    navigator.getGamepads = () => [pad(0), pad(1)];
    const tick = () => { S.introT = 0; d.readPads ? d.readPads() : 0; d.step(1 / 60); };
    const press = id => { S.menu = null; d.step(1 / 60); const i = S.menu.items.findIndex(x => x.id === id || x.key === id); if (i < 0) { fails.push('no menu entry ' + id); return; } S.menuSel = S.menu.sel = i; d.pressed.Enter = true; d.step(1 / 60); if (id === 'begin' && S.sure === 'begin') { d.pressed.Enter = true; d.step(1 / 60); } };   // a waiting loop is asked about first
    const suit = q => q.look.head === N && q.look.body === N, BLACK = G.art.LOOKS.color.length, col = i => d.players[i].look.color, wipe = () => { S.suit = [null, null]; };
    const begin = (h0, h1) => { wipe(); d.toTerminal(); held = [h0, h1]; tick(); tick(); press('begin'); held = [[], []]; tick(); };
    const lock = who => { S.screen = 'pause'; press('locker'); S.lockP = who; S.menu = null; d.step(1 / 60); }, done = () => press('lockBack'), P = d.players, clash = () => P[0].color === P[1].color;
    S.coop = true; L[0] = Object.assign(L[0], { head: 0, body: 0, color: 0 }); L[1] = Object.assign(L[1], { head: 1, body: 1, color: 1 });
    begin([], []); ok('nothing held: nobody', !P.some(suit)); begin([6], [7]); ok('one button each: nobody', !P.some(suit));
    begin([6, 7], []); ok('player one only', suit(P[0]) && !suit(P[1])); ok('red', col(0) === RED); ok('looks not touched', L[0].head === 0 && L[1].head === 1);
    // held while choosing Play on the title
    wipe(); S.screen = 'title'; held = [[], [6, 7]]; tick(); tick(); press('go'); held = [[], []]; tick(); if (S.screen === 'saves') press('file'); if (S.screen === 'scene') d.toTerminal(); press('begin'); ok('held at Play', !suit(P[0]) && suit(P[1]) && col(1) === RED);
    // the partner turns red and back
    begin([6, 7], []); lock(1); for (let g = 0; g < 7 && L[1].color !== RED; g++) press('color'); done(); ok('partner may take red', L[1].color === RED); ok('then the suit is black', suit(P[0]) && col(0) === BLACK && !clash());
    d.render(); d.saveRun(); wipe(); d.toTerminal(); press('continue'); ok('kept in a saved loop', suit(P[0]) && !suit(P[1]) && col(0) === BLACK);
    lock(1); press('color'); done(); ok('partner leaves red: red again', col(0) === RED && col(1) !== RED);
    lock(1); ok('no black for the partner', d.buildMenu().items.find(i => i.key === 'color').count === BLACK); done();
    // both
    begin([6, 7], [6, 7]); ok('both', P.every(suit) && col(0) === RED && col(1) === BLACK && !clash());
    for (const w of [0, 1]) { const seen = new Set(); lock(w); for (let g = 0; g < 8; g++) { press('color'); seen.add(S.suit[w].c); if (S.suit[0].c != null && S.suit[0].c === S.suit[1].c) fails.push('same colour picked'); } done(); ok('any colour, player ' + (w + 1), seen.size >= BLACK && P.every(suit) && !clash()); }
    begin([6, 7], []); d.newRun(); ok('stays on for the next loop', suit(P[0]));
    lock(0); press('character'); done(); ok('changing robots takes it off', !suit(P[0]) && col(0) < BLACK && !clash()); lock(0);
    ok('not counted', d.buildMenu().items.filter(i => i.count && i.key !== 'color').every(i => i.count === G.art.CHARACTERS.length - 1)); done();
    // earned for good: black is on offer, and gone again with the suit
    G.save.feats.own['character:' + N] = 1; L[0].head = L[0].body = N; L[0].color = RED; lock(0); ok('black for the earned one', d.buildMenu().items.find(i => i.key === 'color').count === BLACK + 1); L[0].color = BLACK; press('character'); ok('black ends with the armor', L[0].color < BLACK); done(); delete G.save.feats.own['character:' + N];
    S.coop = false; L[0].head = L[0].body = L[0].color = 0; wipe(); d.toTerminal(); d.keys.KeyB = d.keys.KeyY = true; press('begin'); d.keys.KeyB = d.keys.KeyY = false; ok('keyboard, alone', suit(P[0]));
    S.coop = true; L[1].color = 1; begin([6, 7], [6, 7]); for (let i = 0; i < 200; i++) tick(); d.render(); lock(1); d.render(); return { fails, errs: [...d.errs].slice(0, 3) };
  });
  await p.screenshot({ path: SHOTS + 'secret-suit.png' }); console.log(JSON.stringify(out)); await b.close(); process.exit(out.fails.length || out.errs.length || bad ? 1 : 0);
})();
