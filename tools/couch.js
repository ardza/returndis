// The couch play bench: both players join with a button on their own controller, change their robots at the same time, and the
// robot they chose is the one their controller drives. Also: keyboard players, switching sides, a controller that drops out, the pause menu.
//   node tools/couch.js [random seconds]
const { chromium } = require('playwright'), path = require('path'), url = 'file://' + path.join(__dirname, '../index.html'), SECS = +process.argv[2] || 12;
(async () => {
  const b = await chromium.launch(), errs = [], fails = [];
  const open = async () => { const p = await b.newPage({ viewport: { width: 960, height: 640 } }); p.on('pageerror', e => errs.push(e.message));
    await p.addInitScript(() => { window.PADS = []; window.mk = (i, id) => ({ index: i, connected: true, id: id || 'DualSense', mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 18 }, () => ({ pressed: false, value: 0 })) }); navigator.getGamepads = () => PADS; });
    await p.goto(url); await p.waitForFunction(() => window.G && G._dbg);
    await p.evaluate(() => {
      window.requestAnimationFrame = () => 0; const d = G._dbg, S = d.S; window.D = d; window.bad = []; window.stub = !G.ui.couch; if (stub) G.ui.couch = () => {};
      window.ok = (n, v) => { if (!v) bad.push(n); }; window.tick = (n = 1) => { for (let i = 0; i < n; i++) { d.step(1 / 60); d.render(); } };
      const set = (g, bs) => g.buttons.forEach((q, i) => { q.pressed = bs.includes(i); q.value = +q.pressed; });
      window.hold = {}; window.pad = (i, ...bs) => { const g = PADS.find(q => q.index === i); set(g, [...(hold[i] || []), ...bs]); tick(); set(g, hold[i] || []); tick(); };
      window.key = c => { d.pressed[c] = d.keys[c] = true; tick(); d.keys[c] = false; tick(); };
      window.go = () => { S.screen = 'title'; S.coop = true; S.menu = null; S.menuSel = 0; tick(2); const g = PADS[0]; if (g) pad(g.index, 0); else key('Enter'); for (let i = 0; i < 4 && S.screen !== 'bench'; i++) { if (g) pad(g.index, 0); else key('Enter'); } ok('the bench opens, not ' + S.screen, S.screen === 'bench'); tick(3); };
      window.ready = (i, f) => { const b = S.bench.bays[i]; for (let n = 0; n < 9 && b.sel !== b.items.length - 1; n++) f('down'); f('ok'); };
      window.P = i => w => pad(i, w === 'down' ? 13 : 0); window.K = w => key(w === 'down' ? 'KeyS' : 'Space'); window.K2 = w => key(w === 'down' ? 'ArrowDown' : 'Enter');
      window.begin = () => { tick(60); if (S.screen === 'scene') d.toTerminal(); tick(2); ok('the bench closes, not ' + S.screen, S.screen === 'terminal'); d.newRun(); d.run.story = 0; for (let i = 0; i < 90; i++) d.step(1 / 60); S.screen = 'play'; };
      window.moves = f => { const was = d.players.map(q => [q.x, q.y]); f(1); for (let i = 0; i < 12; i++) { S.screen = 'play'; d.players.forEach(q => { q.dashT = 0; }); d.step(1 / 60); } f(0); const m = d.players.map((q, i) => Math.hypot(q.x - was[i][0], q.y - was[i][1])); for (let i = 0; i < 20; i++) d.step(1 / 60); return m[0] > 12 && m[1] < 12 ? 0 : m[1] > 12 && m[0] < 12 ? 1 : 'both or none ' + m.map(Math.round); };
      window.stick = i => v => { PADS.find(q => q.index === i).axes[0] = v; }; window.kd = c => v => { d.keys[c] = !!v; };
    }); return p; };
  const run = async (name, f, arg) => { const p = await open(); let r; try { r = await p.evaluate(f, arg); } catch (e) { errs.push(name + ': ' + e.message.slice(0, 300)); await p.close(); return; }
    const all = await p.evaluate(() => [bad, [...D.errs], stub]); fails.push(...all[0].map(x => name + ': ' + x)); errs.push(...all[1].map(x => name + ': ' + x)); if (all[2]) console.log(name, '(no picture yet)'); if (r) console.log(name, JSON.stringify(r)); await p.close(); };
  await Promise.all([
    run('two controllers, second one first', () => {
      const S = D.S; PADS = [mk(0), mk(1)]; go(); const L = G.save.looks, bays = S.bench.bays; pad(1, 0); ok('pad 2 sits left', bays[0].dev === 1 && bays[1].dev === null); pad(0, 0); ok('pad 1 sits right', bays[1].dev === 0);
      const h = L.map(l => l.head); PADS[1].buttons[13].pressed = PADS[0].buttons[15].pressed = true; tick(); PADS[1].buttons[13].pressed = PADS[0].buttons[15].pressed = false; tick(); ok('both at the same moment', bays[0].sel === 1 && L[0].head === h[0] && L[1].head !== h[1]);
      pad(1, 15); ok('left changes only their own head', L[0].head !== h[0]); const l1 = JSON.stringify(L[1]); pad(1, 15); ok('partner untouched', JSON.stringify(L[1]) === l1);
      for (const [k, i] of [[1, 0], [0, 1]]) { while (bays[i].items[bays[i].sel].key !== 'color') pad(k, 13); for (let n = 0; n < 14; n++) { pad(k, 15); ok('never the same colour', L[0].color !== L[1].color); } }
      const want = L.map(l => [l.head, l.body, l.color].join()); ready(0, P(1)); ok('left is ready', bays[0].ready && !bays[1].ready); pad(1, 1); ok('and can take it back', !bays[0].ready); ready(0, P(1)); tick(80); ok('waits for the partner', S.screen === 'bench'); ready(1, P(0)); begin();
      ok('the robots they made', D.players.every((q, i) => [q.look.head, q.look.body, q.look.color].join() === want[i])); ok('pad 2 drives player 1: ' + moves(stick(1)), moves(stick(1)) === 0); ok('pad 1 drives player 2', moves(stick(0)) === 1);
      PADS = [PADS[1]]; S.screen = 'play'; D.step(1 / 60); ok('a lost pad pauses', S.screen === 'pause'); PADS = [mk(0), PADS[0]]; D.step(1 / 60); ok('and comes back to its owner', moves(stick(0)) === 1 && moves(stick(1)) === 0);
      S.screen = 'pause'; S.menuSel = 2; S.menu = null; tick(); pad(1, 0); ok('locker from the pause menu', S.screen === 'bench' && S.bench.mode === 'locker'); ok('both already there', S.bench.bays[0].dev === 1 && S.bench.bays[1].dev === 0); pad(0, 15); pad(0, 1); ok('one done, still open', S.screen === 'bench'); pad(1, 1); tick(60); ok('both done: back to pause, not ' + S.screen, S.screen === 'pause'); ok('worn at once', D.players[1].look.head === L[1].head); ok('still their own controllers', moves(stick(0)) === 1 && moves(stick(1)) === 0);
    }),
    run('controller and keyboard', () => {
      const S = D.S; PADS = [mk(4, 'Xbox 360 Controller (XInput)')]; go(); const B = S.bench.bays; pad(4, 0); key('Space'); ok('keyboard sits right', B[0].dev === 4 && B[1].dev === 'kbm'); key('ArrowDown'); ok('arrows work too', B[1].sel === 1 && B[0].sel === 0); ready(0, P(4)); ready(1, K); begin();
      ok('pad drives player 1', moves(stick(4)) === 0); ok('keyboard drives player 2', moves(kd('KeyD')) === 1); ok('hints', G.deviceOf(D.players[1]) === 'kbm'); D.players[0].inv = 9;
      S.screen = 'title'; tick(2); go(); const C = S.bench.bays; key('Space'); pad(4, 0); ok('the other way round', C[0].dev === 'kbm' && C[1].dev === 4); pad(4, 4); ok('switched sides', C[0].dev === 4 && C[1].dev === 'kbm'); key('KeyE'); ok('and back', C[0].dev === 'kbm'); ready(0, K); ready(1, P(4)); begin(); ok('keyboard is player 1', moves(kd('KeyD')) === 0 && moves(stick(4)) === 1);
    }),
    run('one keyboard for two', () => {
      const S = D.S; PADS = []; go(); const B = S.bench.bays; key('Space'); key('KeyL'); ok('both halves', B[0].dev === 'kbm' && B[1].dev === 'kb2'); key('ArrowDown'); key('ArrowDown'); key('KeyS'); ok('each half its own', B[0].sel === 1 && B[1].sel === 2);
      key('Escape'); ok('left stands up', B[0].dev === null && B[1].dev === 'kb2'); key('Space'); ready(0, K); ready(1, K2); begin(); ok('W A S D is player 1', moves(kd('KeyD')) === 0); ok('arrows are player 2', moves(kd('ArrowRight')) === 1);
    }),
    run('dropping out and going back', () => {
      const S = D.S; PADS = [mk(0), mk(1)]; go(); const B = S.bench.bays, [g0, g1] = PADS; pad(0, 0); pad(1, 0); ready(0, P(0)); PADS = [g1]; tick(2); ok('lost shows', B[0].lost && !B[0].ready); PADS = [g0, g1]; tick(2); ok('back again', !B[0].lost && B[0].dev === 0);
      PADS = [g1]; tick(); PADS = [g1, mk(2)]; tick(); pad(2, 0); ok('another controller may take the empty place', B[0].dev === 2); pad(2, 1); pad(1, 1); ok('both stood up', B.every(q => q.dev === null)); pad(1, 1); ok('and back to the games, not ' + S.screen, S.screen === 'saves' || S.screen === 'title');
      S.coop = false; S.screen = 'title'; S.menu = null; S.menuSel = 0; tick(2); pad(1, 0); if (S.screen === 'saves') pad(1, 0); ok('alone: no bench', S.screen !== 'bench'); D.toTerminal(); D.newRun(); for (let i = 0; i < 90; i++) D.step(1 / 60); S.screen = 'play'; ok('alone, any controller', D.players.length === 1 && (() => { const x = D.players[0].x; PADS[1].axes[0] = 1; for (let i = 0; i < 12; i++) D.step(1 / 60); return Math.abs(D.players[0].x - x) > 12; })());
    }),
    run('the hidden suit', () => {
      const S = D.S, N = G.art.CHARACTERS.findIndex(c => c.id === 'steelboy'), RED = G.art.CHARACTERS[N].color, BLACK = G.art.LOOKS.color.length, on = i => D.lookOf(i).head === N && D.lookOf(i).body === N, col = i => D.lookOf(i).color; PADS = [mk(0), mk(1)]; G.save.looks[0].color = 0; G.save.looks[1].color = 1;
      const open = (h0, h1) => { S.suit = [null, null]; hold = { 0: h0, 1: h1 }; const press = on => PADS.forEach(g => g.buttons.forEach((q, i) => { q.pressed = on && hold[g.index].includes(i); q.value = +q.pressed; })); press(true); go(); hold = {}; press(false); };
      go(); pad(0, 0); pad(1, 0); ok('nothing held: nobody', !on(0) && !on(1)); open([6], [7]); pad(0, 0); pad(1, 0); ok('one trigger each: nobody', !on(0) && !on(1));
      open([], [6, 7]); ok('nothing shows before joining', !on(0) && !on(1)); pad(0, 0); pad(1, 0); ok('held at Play by the second controller', !on(0) && on(1) && col(1) === RED); pad(1, 4); ok('he changes sides with his controller', on(0) && !on(1)); pad(1, 1); ok('he left', !on(0)); pad(1, 0); ok('and is back', on(0));
      pad(1, 15); ok('another robot takes it off', !on(0)); pad(1, 1); pad(1, 0); ok('and off it stays', !on(0));
      open([6, 7], [6, 7]); pad(1, 0); pad(0, 0); ok('both', on(0) && on(1) && col(0) === RED && col(1) === BLACK); const B = S.bench.bays; ok('row count gives nothing away', D.buildMenu && B.every(q => q.items.length === 6)); ready(0, P(1)); ready(1, P(0)); begin(); ok('both in the game', D.players.every(q => q.look.head === N) && D.players[0].color !== D.players[1].color);
      S.suit = [null, null]; go(); hold = { 0: [6, 7] }; pad(0, 0); hold = {}; ok('held while stepping up', on(0));
    }),
    run('hammering everything', secs => {
      const S = D.S, t0 = performance.now(); let a = 7, n = 0, starts = 0; const rnd = () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t ^= t + Math.imul(t ^ t >>> 7, 61 | t); return ((t ^ t >>> 14) >>> 0) / 4294967296; }, of = l => l[Math.floor(rnd() * l.length)]; PADS = [mk(0), mk(1)]; const all = PADS.slice(); go();
      while (performance.now() - t0 < secs * 1000) {
        if (S.screen !== 'bench') { starts++; PADS = all.slice(); S.screen = 'title'; S.coop = true; go(); }
        if (rnd() < 0.7) { const i = of([0, 1]); if (PADS.some(q => q.index === i)) pad(i, of([0, 0, 1, 4, 5, 12, 13, 13, 14, 15, 15, 9, 2, 3])); } else if (rnd() < 0.8) key(of(['Space', 'Enter', 'KeyL', 'KeyW', 'KeyS', 'KeyA', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowRight', 'KeyQ', 'KeyK', 'Escape', 'Backspace'])); else if (rnd() < 0.5) PADS = all.filter(() => rnd() < 0.8); else { D.mouse.x = rnd() * 960; D.mouse.y = rnd() * 640; D.mouse.clicked = true; tick(); }
        n++; const B = S.bench, L = G.save.looks; if (B) { ok('two on one device', B.bays[0].dev == null || B.bays[0].dev !== B.bays[1].dev); const c = G._dbg.lookOf ? [0, 1].map(i => G._dbg.lookOf(i).color) : L.map(l => l.color); ok('same colour', c[0] !== c[1]); }
        ok('a locked part', L.every(l => ['head', 'body'].every(k => !G.feats.locked('character', String(l[k])))));
        if (bad.length > 5) break;
      } return { presses: n, starts };
    }, SECS),
  ]);
  console.log(JSON.stringify({ fails: [...new Set(fails)], errs: [...new Set(errs)] })); console.log(fails.length || errs.length ? 'PROBLEMS' : 'ALL GOOD'); await b.close(); process.exit(fails.length || errs.length ? 1 : 0);
})();
