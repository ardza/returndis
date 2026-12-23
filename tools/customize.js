// Customization rules: locks, never two players in one colour, same build allowed, saved looks repaired.
const { chromium } = require('playwright');
const SHOTS = require('path').join(__dirname, '../shots/'); require('fs').mkdirSync(SHOTS, { recursive: true });
(async () => {
  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 1200, height: 800 } });
  p.on('pageerror', e => console.log('PAGEERR', e.message)); p.on('console', m => m.type() === 'error' && console.log('ERR', m.text().slice(0, 300)));
  await p.goto('file://' + require('path').join(__dirname, '../index.html'), { waitUntil: 'domcontentloaded' }); await p.waitForTimeout(500);
  const out = await p.evaluate(() => {
    window.requestAnimationFrame = () => 0; const d = G._dbg, S = d.S, L = d.save.looks, r = {}, fails = [];
    const ok = (n, c) => { if (!c) fails.push(n); };
    G.ui.couch = null;   // the plain locker (alone, or as a fallback); tools/couch.js checks the bench where both change robots at once
    S.coop = true; d.toTerminal();
    const act = id => { S.menu = d.buildMenu(); return S.menu.items.find(i => i.id === id); };
    const press = (k, code) => { S.menu = null; d.step(1 / 60); const i = S.menu.items.findIndex(x => x.key === k || x.id === k); S.menuSel = i; S.menu.sel = i; d.pressed[code] = true; d.step(1 / 60); };
    S.menu = d.buildMenu(); S.menuSel = S.menu.items.findIndex(i => i.id === 'locker'); d.pressed.Enter = true; d.step(1 / 60); d.step(1 / 60);
    r.screen = S.screen; r.rows = d.buildMenu().items.map(i => i.label + (i.count ? ' ' + i.open + '/' + i.count : ''));
    const lockedNow = i => !!(G.feats && G.feats.locked && G.feats.locked('character', String(i)));
    let clash = 0, bad = 0; const seen = { character: new Set(), head: new Set(), body: new Set(), color: new Set() };
    for (const who of [0, 1]) { S.lockP = who; for (const k of ['character', 'head', 'body', 'color', 'lookRandom']) for (let n = 0; n < 24; n++) {
      press(k, k === 'lookRandom' ? 'Enter' : n % 5 === 4 ? 'KeyA' : 'KeyD'); const l = L[who];
      if (seen[k]) seen[k].add(k === 'character' ? l.head : l[k]); if (L[0].color === L[1].color) clash++; if (lockedNow(l.head) || lockedNow(l.body)) bad++; } }
    { S.lockP = 0; S.menu = null; d.step(1 / 60); d.render(); const tap = c => { d.pressed[c] = true; d.step(1 / 60); };
      tap('KeyE'); ok('E goes to player two', S.lockP === 1); tap('KeyQ'); ok('Q goes back', S.lockP === 0); d.step(1 / 60); d.render();
      const q = S.lockTabs[1]; ok('tabs are drawn', q.w > 0); d.mouse.x = q.x + 20; d.mouse.y = q.y + 10; d.mouse.clicked = true; d.step(1 / 60); ok('a click on a tab', S.lockP === 1); d.mouse.x = d.mouse.y = 0; d.mouse.clicked = false;
      const gp = i => ({ connected: true, index: 0, id: 'DualSense', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, (_, j) => ({ pressed: j === i, value: j === i ? 1 : 0 })) }); let now = null; navigator.getGamepads = () => now ? [now] : [];
      for (const [i, w] of [[4, 0], [5, 1]]) { now = gp(-1); d.step(1 / 60); now = gp(i); d.step(1 / 60); d.step(1 / 60); ok((i === 4 ? 'L1' : 'R1') + ' changes the player once', S.lockP === w); }
      now = null; d.step(1 / 60); d.step(1 / 60); }
    r.reached = Object.fromEntries(Object.entries(seen).map(([k, v]) => [k, [...v].sort((a, b) => a - b).join(',')])); r.clash = clash; r.lockedWorn = bad;
    L[0].head = L[0].body = L[1].head = L[1].body = 2; d.newRun(); ok('same build allowed', d.players[0].look.head === d.players[1].look.head); ok('different colours in play', d.players[0].color !== d.players[1].color);
    S.coop = false; L[0].color = L[1].color; S.coop = true; d.newRun(); ok('switching to co-op separates colours', d.players[0].color !== d.players[1].color);
    // from the pause menu, in the middle of a run
    { const q = d.players[1], hp = q.hp, look0 = JSON.stringify(q.look), x = q.x; S.screen = 'pause'; press('locker', 'Enter'); ok('pause opens the locker', S.screen === 'locker' && S.lockFrom === 'pause');
      S.lockP = 1; const want = L[1].head === 0 ? 1 : 0; L[1].head = want; L[1].body = want; press('color', 'KeyD'); const c = L[1].color; press('lockBack', 'Enter');
      ok('back to the pause menu', S.screen === 'pause'); ok('new look worn at once', q.look.head === want && q.look.color === c && JSON.stringify(q.look) !== look0); ok('same run goes on', d.players[1] === q && q.hp === hp && q.x === x);
      ok('colours still differ after a change', d.players[0].color !== d.players[1].color); S.menu = null; press('resume', 'Enter'); ok('resumes', S.screen === 'play'); d.render(); }
    r.colors = d.players.map(q => q.color); r.errs = [...d.errs].slice(0, 3); r.fails = fails; S.screen = 'locker'; S.menu = null; d.step(1 / 60); d.render(); return r;
  });
  console.log(JSON.stringify(out, null, 1)); await p.screenshot({ path: SHOTS + 'locker.png' }); await b.close();
})();
