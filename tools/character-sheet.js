// The parts catalogue: every robot, Mod, gadget and gun with what it does and what unlocks it, as pictures and one PDF. Made from the game's own data.
//   node tools/character-sheet.js <output folder> [--secrets]      without --secrets nothing in it mentions the hidden things, so it can be shown to anyone
const { chromium } = require('playwright'), path = require('path'), fs = require('fs'), { execFileSync } = require('child_process');
const out = path.resolve(process.argv[2] || path.join(__dirname, '../shots/sheet')), SECRETS = process.argv.includes('--secrets'); fs.mkdirSync(out, { recursive: true });
const data = JSON.parse(execFileSync(process.execPath, [path.join(__dirname, 'unlock-list.js')], { env: process.env, maxBuffer: 1e8 }));
const CSS = `
*{box-sizing:border-box;margin:0;padding:0} html,body{background:#efe4cf} body{width:1000px;font-family:Rajdhani,system-ui,sans-serif;color:#2a2018;overflow:visible!important}
body{display:block!important;height:auto!important} html{height:auto!important;overflow:visible!important}
.page{width:1000px;padding:44px 48px 40px} header{display:flex;align-items:baseline;justify-content:space-between;border-bottom:3px solid #2a2018;padding-bottom:12px;margin-bottom:8px}
h1{font-size:46px;font-weight:700;line-height:1;letter-spacing:.5px} header span{font-size:19px;font-weight:600;color:#7a6449}
h2{font-size:30px;font-weight:700;margin:34px 0 2px;padding-bottom:6px;border-bottom:2px solid #2a2018}
.bots{display:grid;grid-template-columns:1fr 1fr;column-gap:36px} .bot{display:flex;gap:12px;padding:16px 0;border-bottom:1px solid #cdbb9c;break-inside:avoid}
.bot canvas{width:132px;height:212px;margin-top:-8px;flex:none} .bot h3{font-size:29px;font-weight:700;line-height:1} .tag{font-size:18px;font-weight:500;color:#6d5a43;line-height:1.2;margin:5px 0 9px}
.part{font-size:18px;font-weight:600;line-height:1.35} .part i,.how i{font-style:normal;color:#8a7252;font-weight:600}
.how{font-size:18px;font-weight:700;line-height:1.2;margin-top:7px;color:#a3470f} .how.open{color:#3d6b3a}
.row{display:grid;grid-template-columns:76px 1fr 330px;gap:14px;align-items:center;padding:11px 0;border-bottom:1px solid #cdbb9c;break-inside:avoid} .row canvas{width:72px;height:60px}
.row h3{font-size:23px;font-weight:700;line-height:1.05} .row p{font-size:19px;font-weight:500;line-height:1.2;margin-top:2px} .row .catch{color:#8c2f22} .row .how{margin:0}
.note{font-size:20px;font-weight:500;line-height:1.35;margin-top:14px}`;
(async () => {
  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 1000, height: 1400 }, deviceScaleFactor: 2 });
  await p.addInitScript(() => { let n = 0; const r = window.requestAnimationFrame; window.requestAnimationFrame = f => ++n > 4 ? 0 : r.call(window, f); });
  await p.goto('file://' + path.join(__dirname, '../index.html')); await p.waitForFunction(() => window.G && G.art && G.art.modIcon && G.art.drawPlayer); await p.evaluate(() => Promise.all(['500', '600', '700'].map(w => document.fonts.load(w + ' 16px Rajdhani'))));
  const names = await p.evaluate(([d, css, secrets]) => {
    document.body.innerHTML = ''; const st = document.createElement('style'); st.textContent = css; document.head.append(st);
    const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }, esc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
    const page = (id, title, sub) => { const s = el('section', 'page'); s.id = id; s.append(el('header', '', `<h1>${title}</h1><span>${sub}</span>`)); document.body.append(s); return s; };
    const how = x => x.openAtStart ? '<div class="how open">' + (x.head ? 'Yours' : 'In the game') + ' from the start</div>' : `<div class="how">${esc(x.achievement.description)}<br><i>${esc(x.achievement.name)}</i></div>`;
    const canvas = (w, h, draw) => { const c = el('canvas'); c.width = w * 3; c.height = h * 3; const g = c.getContext('2d'); g.scale(3, 3); draw(g); return c; };
    const L = G.art.LOOKS, cols = L.color, bots = d.characters.map((c, i) => ({ c, i })).filter(q => !q.c.secret);
    const robot = i => canvas(132, 212, g => {
      g.fillStyle = 'rgba(60,40,20,0.18)'; g.beginPath(); g.ellipse(66, 200, 40, 8, 0, 0, 7); g.fill(); const k = cols[i % cols.length], q = { x: 0, y: 0, vx: 0, vy: 0, aim: 1.15, sinceFire: 9, meleeCd: 0, dashT: 0, inv: 0, hurtT: 0, shield: 0, z: 0, landT: 0, downed: false, id: 900 + i, r: 10, noGun: true, look: { head: i, body: i, color: i % cols.length }, color: k.ui || k.hex };
      const s = 3, probe = document.createElement('canvas').getContext('2d'); for (let f = 0; f < 50; f++) G.art.drawPlayer(probe, q, 1 + f / 60); g.save(); g.translate(66, 162); g.scale(s, s); G.art.drawPlayer(g, q, 1 + 50 / 60); g.restore(); });
    const P1 = page('1-robots', 'NUTS &amp; BOLTZ', `Robots: ${bots.length}`), grid = el('div', 'bots'); P1.append(grid);
    for (const { c, i } of bots) { const r = el('div', 'bot'), t = el('div'); t.innerHTML = `<h3>${esc(c.name)}</h3><div class="tag">${esc(c.tagLine)}</div><div class="part"><i>Head</i> ${esc(c.head)}<br><i>Body</i> ${esc(c.body)}</div>${how(c)}`; r.append(robot(i), t); grid.append(r); }
    P1.append(el('p', 'note', 'Unlocking a robot also gives you its head and body for mixing. All six colors are open from the start: ' + cols.map(k => esc(k.name || '')).filter(Boolean).join(', ') + '.'));
    const icon = (x, kind) => canvas(72, 60, g => { if (kind === 'weapon') G.art.drawGun(g, x.id, 36, 30, 1.9, 0, 0.4); else G.art.modIcon(g, 36, 30, 52, x.id, { t: 1, kind, glitched: kind === 'graft' }); });
    const list = (host, items, kind) => { for (const x of items.filter(q => !q.secret)) { const r = el('div', 'row'), t = el('div'), h = el('div', '', how(x)); t.innerHTML = `<h3>${esc(x.name)}</h3><p>${esc(x.does || x.upside)}</p>` + (x.catch ? `<p class="catch">${esc(x.catch)}</p>` : ''); r.append(icon(x, kind), t, h); host.append(r); } };
    list(page('2-mods', 'Mods', 'All good, no catch'), d.mods, 'relic');
    const P3 = page('3-glitched-mods-and-gadgets', 'Glitched Mods', 'Strong, with a catch'); list(P3, d.glitchedMods, 'graft'); P3.append(el('h2', '', 'Gadgets')); list(P3, d.gadgets, 'consumable');
    const P4 = page('4-guns', 'Guns', 'They replace your arm'); list(P4, d.guns, 'weapon'); P4.append(el('h2', '', 'Alt-fires')); list(P4, d.altFires, 'alt');
    const tro = d.achievements.filter(a => !a.unlocks.length && (secrets || !a.secret)); P4.append(el('h2', '', 'Achievements just for bragging'));
    for (const a of tro) P4.append(el('p', 'note', `<b>${esc(a.name)}</b><br>${esc(a.description)}`));
    if (secrets) { const P5 = page('5-secret', 'Secret', 'Keep this page to yourself'); for (const c of d.characters.filter(q => q.secret)) P5.append(el('h2', '', esc(c.name)), el('p', 'tag', esc(c.tagLine)), el('div', 'part', `<i>Head</i> ${esc(c.head)}<br><i>Body</i> ${esc(c.body)}`), el('p', 'note', `<b>The quick way.</b> Hold L2 and R2 (LT and RT on Xbox, B and Y on a keyboard) while you choose Play, a game, or start a loop. Whoever is holding them gets the suit. You can both do it at once, in different colors. It stays on until you close the game or change robots.`), el('p', 'note', `<b>The hard way.</b> ${esc(c.achievement.description)} <i>(${esc(c.achievement.name)})</i>`), el('p', 'note', '<b>Colors.</b> Red to begin with. If your partner is red, the suit turns black, and black belongs to this suit alone. You can also pick any other color.')); }
    return [...document.querySelectorAll('.page')].map(s => s.id);
  }, [data, CSS, SECRETS]);
  for (const n of names) await p.locator('[id="' + n + '"]').screenshot({ path: path.join(out, n + '.png') });
  await p.addStyleTag({ content: '.page{break-after:page}.page:last-child{break-after:auto}canvas{print-color-adjust:exact}' }); await p.pdf({ path: path.join(out, 'nuts-and-boltz-parts.pdf'), width: '1000px', height: '1414px', printBackground: true });
  console.log(names.join('\n')); await b.close();
})().catch(e => { console.error(e); process.exit(1); });
