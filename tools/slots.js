// Three separate games: unlocks, upgrades, robots and saved loops never leak from one to another, deleting one deletes all of it, options stay.
const { chromium } = require('playwright'), path = require('path');
const SHOTS = path.join(__dirname, '../shots/'); require('fs').mkdirSync(SHOTS, { recursive: true });
(async () => {
  const b = await chromium.launch(), c = await b.newContext({ viewport: { width: 1280, height: 854 } }), fails = []; let p;
  const ok = (n, v) => { if (!v) fails.push(n); };
  const open = async () => { if (p) await p.close(); p = await c.newPage(); p.on('pageerror', e => fails.push('PAGEERR ' + e.message));
    await p.goto('file://' + path.join(__dirname, '../index.html'), { waitUntil: 'domcontentloaded' }); await p.waitForTimeout(400);
    await p.evaluate(() => { window.requestAnimationFrame = () => 0; const d = G._dbg, S = d.S; window.tick = (n = 1) => { for (let i = 0; i < n; i++) d.step(1 / 60); };
      window.pick = (id, n) => { S.menu = null; tick(); const i = S.menu.items.findIndex(x => x.id === id && (!n || x.n === n)); if (i < 0 || !S.menu.items[i].enabled) return false; S.menuSel = S.menu.sel = i; d.pressed.Enter = true; tick(); return true; };
      window.skipIntro = () => { if (S.screen === 'scene') { G.save.story.intro = 1; d.toTerminal(); } }; }); };
  const shot = async n => { await p.evaluate(() => { tick(); G._dbg.render(); }); await p.screenshot({ path: SHOTS + n + '.png' }); };
  await open();
  let r = await p.evaluate(() => { const d = G._dbg, o = {}; pick('go'); o.first = d.S.screen; skipIntro(); o.file = d.file; pick('begin'); o.play = d.S.screen; G.save.vestige = 77; G.save.up.hp = 2; G.save.feats.own['character:7'] = 1; G.save.feats.done.archivist = 5; G.save.looks[0] = { head: 7, body: 7, color: 2 };
    d.players[0].echoes = 11; d.S.screen = 'pause'; o.saved = pick('save'); d.players[0].echoes = 99; d.S.screen = 'pause'; pick('savequit'); d.toTerminal(); return o; });
  ok('the first start skips the choice', r.first !== 'saves' && r.file === 1); ok('plays', r.play === 'play'); ok('saves by hand', r.saved);
  r = await p.evaluate(() => { const d = G._dbg, o = {}; o.load = pick('load'); o.echoes = d.players[0].echoes; d.die(); d.toTerminal(); o.after = pick('load') && d.players[0].echoes; d.S.screen = 'title'; d.S.menuSel = 0; pick('go'); o.screen = d.S.screen; o.locked1 = G.feats.locked('character', '7'); return o; });
  ok('loads the saved loop', r.load && r.echoes === 11); ok('dying keeps it', r.after === 11); ok('now you choose a game', r.screen === 'saves'); ok('unlocked in game 1', !r.locked1); await shot('games');
  r = await p.evaluate(() => { const d = G._dbg, o = {}; pick('file', 2); skipIntro(); const s = G.save; o.f = d.file; o.v = s.vestige; o.up = s.up.hp || 0; o.lock = G.feats.locked('character', '7'); o.look = s.looks[0].head; o.loops = s.loops; tick(); o.load = pick('load'); o.cont = pick('continue'); pick('begin'); s.vestige = 5; d.S.screen = 'pause'; pick('savequit'); return o; });
  ok('game 2 starts empty', r.f === 2 && r.v === 0 && r.up === 0 && r.loops === 0); ok('game 2 has no unlocks', r.lock && r.look !== 7); ok('game 2 has no saved loop', !r.load && !r.cont);
  await p.evaluate(() => { G.shake(0); G._dbg.S.optFrom = 'title'; }); await open();
  r = await p.evaluate(() => { const d = G._dbg, o = { f: d.file, v: G.save.vestige }; pick('go'); pick('file', 1); skipIntro(); o.v1 = G.save.vestige; o.look = G.save.looks[0].head; o.lock = G.feats.locked('character', '7'); d.S.screen = 'title'; pick('go'); pick('fileDel'); o.empty = pick('file', 3); pick('file', 1); o.still = !!d.fileInfo(1); return o; });
  ok('restart remembers the last game', r.f === 2 && r.v === 5); ok('game 1 is untouched', r.v1 === 77 && r.look === 7 && !r.lock); ok('an empty game cannot be deleted', !r.empty); ok('deleting asks first', r.still); await shot('games-delete');
  r = await p.evaluate(() => { const d = G._dbg, o = {}; d.S.menu = null; tick(); d.pressed.Enter = true; tick(); o.gone = !d.fileInfo(1); o.lock = G.feats.locked('character', '7'); o.keys = Object.keys(localStorage).filter(k => /save\.v1|run\.v1|slot\.1/.test(k)); o.two = d.fileInfo(2); pick('file', 1); skipIntro(); o.v = G.save.vestige; o.look = G.save.looks[0].head; return o; });
  ok('deleted', r.gone && r.lock && !r.keys.length); ok('game 2 survives', !!r.two); ok('nothing comes back', r.v === 0 && r.look !== 7);
  // saves from before there were separate games
  const kept = await p.evaluate(() => { G._dbg.newRun(); G._dbg.saveRun('loopborn.slot.2'); return localStorage['loopborn.slot.2']; });
  const old = JSON.stringify({ vestige: 40, loops: 3, feats: { v: 1, n: {}, sets: {}, by: {}, done: {}, own: { 'character:7': 1 } }, opts: { light: 'low', shake: 0 } });
  const c2 = await b.newContext(); await c2.addInitScript(([o, k]) => { localStorage['loopborn.save.v1'] = o; localStorage['loopborn.slot.2'] = k; }, [old, kept]);
  p = await c2.newPage(); p.on('pageerror', e => fails.push('PAGEERR ' + e.message)); await p.goto('file://' + path.join(__dirname, '../index.html'), { waitUntil: 'domcontentloaded' }); await p.waitForTimeout(400);
  r = await p.evaluate(() => { const d = G._dbg; return { a: G.save.vestige, two: d.fileInfo(2), three: d.fileInfo(3), errs: [...d.errs] }; });
  ok('old saves become games', r.a === 40 && r.two && r.two.loops === 3 && r.two.run && !r.three); ok('no errors', !r.errs.length);
  console.log(fails.length ? 'FAILS ' + JSON.stringify(fails) : 'slots ok'); await b.close(); process.exit(fails.length ? 1 : 0);
})();
