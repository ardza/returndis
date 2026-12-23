const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 960, height: 640 } });
  p.on('console', m => m.type() === 'error' && !/ERR_FILE/.test(m.text()) && console.log('ERR', m.text().slice(0, 500))); p.on('pageerror', e => console.log('PAGEERR', e.stack));
  await p.goto('file://' + require('path').join(__dirname, '../index.html'), { waitUntil: 'domcontentloaded' }); await p.waitForTimeout(400);
  const out = await p.evaluate(() => {
    window.requestAnimationFrame = () => 0; const o = {}, d = G._dbg;
    const pad = { index: 0, connected: true, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })), mapping: 'standard', id: 'fake' }; let on = false;
    navigator.getGamepads = () => on ? [pad] : [];
    const setup = coop => { d.S.coop = coop; d.newRun(); const r = [...d.run.map.rooms.values()].find(r => r.type === 'combat'); d.enterRoom(r, 's'); for (let i = 0; i < 100; i++) d.step(1 / 60); };
    const ang = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
    // 1. auto-aim shots actually hit, holding fire and nothing else, across many fights
    let shots = 0, dmg = 0, locked = 0, frames = 0, err = 0; const od = G.damageEnemy; G.damageEnemy = (e, x, q, ...r) => { dmg++; return od(e, x, q, ...r); };
    for (let k = 0; k < 12; k++) { setup(false); const q = d.players[0]; for (let i = 0; i < 480; i++) { q.hp = q.maxHp; d.mouse.down = true; const n = G.pbul.length; d.step(1 / 60); if (G.pbul.length > n) shots++; if (G.enemies.some(e => !e.dead && e.spawnT <= 0)) { frames++; if (q.tgt) { locked++; err += ang(q.aim, Math.atan2(q.tgt.y - q.y, q.tgt.x - q.x)); } } } d.mouse.down = false; }
    o.shots = shots; o.hits = dmg; o.kills = d.run.kills; o.lockedPct = Math.round(locked / frames * 100); o.meanAimErrDeg = +(err / locked * 57.3).toFixed(1);
    // 2. no lock-on and no shots until R2 is held; the first shot already points at the target
    on = true; setup(false); const q = d.players[0]; const nb = G.pbul.length; let idleLock = false; for (let i = 0; i < 60; i++) { q.hp = q.maxHp; d.step(1 / 60); idleLock ||= !!q.tgt; } o.idle = { locks: idleLock, shoots: G.pbul.length > nb };
    q.heat = 0; q.fireCd = 0; pad.buttons[7] = { pressed: true, value: 1 }; d.step(1 / 60); o.firstShotErrDeg = q.tgt ? +(ang(q.aim, Math.atan2(q.tgt.y - q.y, q.tgt.x - q.x)) * 57.3).toFixed(1) : 'no target';
    for (let i = 0; i < 6; i++) d.step(1 / 60); const lockTo = q.tgt; pad.buttons[7] = { pressed: false, value: 0 }; q.tgt = lockTo;
    const hasT = !!q.tgt, away = q.tgt ? Math.atan2(q.tgt.y - q.y, q.tgt.x - q.x) + Math.PI : 1; pad.axes[2] = Math.cos(away); pad.axes[3] = Math.sin(away);
    for (let i = 0; i < 12; i++) d.step(1 / 60); o.override = { hadTarget: hasT, manual: q.manual, errDeg: +(ang(q.aim, away) * 57.3).toFixed(1) };
    const n0 = G.pbul.length; for (let i = 0; i < 30; i++) d.step(1 / 60); o.stickAloneFires = G.pbul.length > n0;
    pad.buttons[7] = { pressed: true, value: 1 }; q.heat = 0; for (let i = 0; i < 20; i++) d.step(1 / 60); o.r2Fires = q.heat > 0; pad.buttons[7] = { pressed: false, value: 0 };
    q.altCd = 0; pad.buttons[5] = { pressed: true, value: 1 }; d.step(1 / 60); o.r1Alt = q.altCd > 0; pad.buttons[5] = { pressed: false, value: 0 };
    for (let i = 0; i < 5; i++) d.step(1 / 60); q.altCd = 0; pad.buttons[6] = { pressed: true, value: 1 }; d.step(1 / 60); o.l2Alt = q.altCd > 0; pad.buttons[6] = { pressed: false, value: 0 };
    const tap = (n, f) => { pad.buttons[n] = { pressed: true, value: 1 }; d.step(1 / 60); const v = f(); pad.buttons[n] = { pressed: false, value: 0 }; for (let i = 0; i < 50; i++) d.step(1 / 60); return v; };
    const drop = () => { const it = { kind: 'relic', id: Object.keys(G.RELICS)[0], resolved: true, x: q.x, y: q.y }; d.room.items.push(it); return it; }; let it = drop(); q.meleeCd = 0;
    d.step(1 / 60); q.meleeCd = 0; o.squareTakes = tap(2, () => !!it.gone && !(q.meleeCd > 0)); q.meleeCd = 0; o.squareMelees = tap(2, () => q.meleeCd > 0); q.meleeCd = 0; q.gadgets = Object.keys(G.CONSUMABLES).slice(0, 4); o.dpadSlots = [12, 15, 13, 14].map((b, i) => { q.gadgets = Object.keys(G.CONSUMABLES).slice(0, 4); return tap(b, () => q.gadgets.map(g => g ? 1 : 0).join('')); }).join(' '); q.gadgets = [null, null, Object.keys(G.CONSUMABLES)[0], null]; o.triangleUsesGadget = tap(3, () => !q.gadgets.some(Boolean) && !(q.meleeCd > 0));
    // reviving: standing close is not enough, holding Square is, and it never swings the blade
    on = true; setup(true); const [a, z] = d.players; const near = () => { z.x = a.x + 30; z.y = a.y; a.hp = a.maxHp; a.inv = z.inv = 9; G.enemies.length = 0; }; a.downed = true; a.hp = 0; for (let i = 0; i < 180; i++) { near(); a.hp = 0; d.step(1 / 60); } o.reviveNeedsHold = a.downed && a.revive === 0;
    z.meleeCd = 0; pad.buttons[2] = { pressed: true, value: 1 }; let fr = 0; while (a.downed && fr++ < 300) { near(); a.hp = 0; d.step(1 / 60); if (fr === 40) { const F = CanvasRenderingContext2D.prototype.fillText, seen = []; CanvasRenderingContext2D.prototype.fillText = function (s) { seen.push(String(s)); return F.apply(this, arguments); }; d.render(); CanvasRenderingContext2D.prototype.fillText = F; o.reviveHint = seen.find(s => / TO REVIVE$/.test(s)) || null; } } pad.buttons[2] = { pressed: false, value: 0 }; o.revivedAfterSec = +(fr / 60).toFixed(1); o.noSwing = !(z.meleeCd > 0);
    setup(false);
    pad.axes[2] = pad.axes[3] = 0; pad.buttons[7] = { pressed: true, value: 1 }; for (let i = 0; i < 30; i++) d.step(1 / 60); o.afterRelease = { manual: d.players[0].manual, target: !!d.players[0].tgt }; pad.buttons[7] = { pressed: false, value: 0 }; for (let i = 0; i < 40; i++) d.step(1 / 60); o.lockEndsAfterFiring = !d.players[0].tgt;
    // 3. mouse override in co-op: P1 mouse, P2 pad stays auto
    setup(true); d.mouse.x = 900; d.mouse.y = 600; d.mouse.mv = 50; d.mouse.moved = true; for (let i = 0; i < 6; i++) d.step(1 / 60); o.mouse = { p1: d.players[0].manual, p2: d.players[1].manual }; d.mouse.down = true; pad.buttons[7] = { pressed: true, value: 1 }; for (let i = 0; i < 70; i++) d.step(1 / 60); o.mouseLater = { p1: d.players[0].manual, tgts: d.players.map(x => !!x.tgt) };
    // 4. the bow is aimed by hand: it follows the stick, keeps that aim when the stick is let go, and never locks on; the next gun is automatic again
    d.mouse.down = false; pad.axes.fill(0); pad.buttons[7] = { pressed: false, value: 0 }; setup(false); const w = d.players[0], bow = () => { w.weapon = { id: 'longbow', grade: 1, alt: null, traits: [] }; w.wst = {}; G.recalc(w); w.heat = 0; w.oh = null; w.fireCd = 0; };
    let lockd = false; const go = n => { for (let i = 0; i < n; i++) { w.hp = w.maxHp; w.inv = 9; d.step(1 / 60); lockd ||= !!w.tgt; } }, deg = x => +(ang(w.aim, x) * 57.3).toFixed(0), r2 = v => { pad.buttons[7] = { pressed: v, value: v ? 1 : 0 }; };
    bow(); r2(true); pad.axes[0] = -1; go(30); const run = deg(Math.PI); pad.axes[0] = 0; pad.axes[3] = 1; go(10); const st = deg(Math.PI / 2); pad.axes[3] = 0; go(25); const kept = deg(Math.PI / 2); G.pbul.length = 0; r2(false); d.step(1 / 60); const s = G.pbul[0];
    o.bow = { runErrDeg: run, stickErrDeg: st, letGoErrDeg: kept, shotErrDeg: s ? +(ang(Math.atan2(s.vy, s.vx), Math.PI / 2) * 57.3).toFixed(0) : 'no shot', everLocked: lockd };
    go(40); w.weapon = { id: 'carbine', grade: 1, alt: null, traits: [] }; w.wst = {}; G.recalc(w); r2(true); go(20); o.nextGunAutomatic = !!w.tgt || !G.enemies.some(e => !e.dead); r2(false); go(30);
    on = false; bow(); lockd = false; w.dev = 'kbm'; d.mouse.x = 900; d.mouse.y = 100; d.mouse.down = true; go(30); o.bowMouse = { errDeg: deg(Math.atan2(100 + d.cam.y - w.y, 900 + d.cam.x - w.x)), everLocked: lockd }; d.mouse.down = false; go(20);
    o.errs = d.errs.size; return o;
  });
  console.log(JSON.stringify(out, null, 1)); await b.close();
})();
