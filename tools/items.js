const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch(); const page = await b.newPage();
  const errs = [];
  page.on('console', m => { if (m.type() === 'error' && !/ERR_FILE/.test(m.text())) { errs.push(m.text()); console.log('ERR', m.text().slice(0, 500)); } });
  page.on('pageerror', e => { errs.push(String(e)); console.log('PAGEERR', JSON.stringify({m: e.message, n: e.name, s: e.stack, str: String(e)})); });
  await page.goto('file://' + require('path').join(__dirname, '../index.html')); await page.waitForTimeout(1000);
  const r = await page.evaluate(() => {
    const d = G._dbg, out = [];
    for (const coop of [false, true]) for (const gun of Object.keys(G.WEAPONS)) {
      d.S.coop = coop; d.newRun();
      const r = [...d.run.map.rooms.values()].find(r => r.type === 'combat'); d.enterRoom(r, 's');
      for (const q of d.players) q.echoes = 300;
      for (const p of d.players) {
        p.weapon = { id: gun, grade: 2, alt: Object.keys(G.ALTS)[Math.floor(Math.random() * 9)], traits: Object.keys(G.TRAITS).filter(t => !G.TRAITS[t].weapons || G.TRAITS[t].weapons.includes(gun)).slice(0, 4) };
        p.relics = Object.keys(G.RELICS); p.grafts = Object.keys(G.GRAFTS); p.faults = Object.keys(G.FAULTS).map(id => ({ id, prog: 0 }));
        p.wst = {}; G.recalc(p); for (const id of p.relics) G.RELICS[id].gain && G.RELICS[id].gain(p);
        p.gadgets = [0, 1, 2, 3].map(() => Object.keys(G.CONSUMABLES)[Math.floor(Math.random() * 6)]);
      }
      let t = 0;
      while (t < 6) {
        const p = d.players[0];
        d.mouse.down = (t % 1) < 0.85;
        d.keys.KeyE = (t % 2) < 0.05; d.pressed.ShiftLeft = (t % 1.3) < 0.02; d.pressed.KeyV = (t % 0.9) < 0.02; d.pressed.KeyQ = (t % 3) < 0.02;
        for (const q of d.players) { if (q.hp < 20) q.hp = 60; }
        d.step(1 / 60); t += 1 / 60;
        if (!d.enemies.length && d.room.cleared) break;
      }
      out.push(gun + (coop ? '/coop' : '') + ' hp=' + Math.round(d.players[0].hp) + ' en=' + d.enemies.length + ' fx=' + G.fx.length);
    }
    return out.join('\n') + '\nlogged errs: ' + [...d.errs].length;
  });
  console.log(r, '\nerrors', errs.length); await b.close();
})();
