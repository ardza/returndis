// Exports the two trailer brothers for the film renderer, exactly as they stand on the first character sheet the owner picked them from.
//   node trailer/export_parts.js <outdir>
// That sheet was drawn by src/hero.js as first committed (3e16aca), so this reads that version from git, not the working file.
// Writes brothers.json (facets, materials and frames per bone, colors, eyes) and <name>_<view>.png: the game's own drawing without the gun.
'use strict';
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const root = path.join(__dirname, '..'), out = process.argv[2]; if (!out) { console.log('usage: node trailer/export_parts.js <outdir>'); process.exit(1); }
let src = execFileSync('git', ['show', '3e16aca:src/hero.js'], { cwd: root, encoding: 'utf8', maxBuffer: 1e8 });
const swap = (a, b) => { if (!src.includes(a)) throw new Error('hook not found: ' + a); src = src.replace(a, () => b); };
swap('function flush(ctx, ox, oy, pal) {', 'function flush(ctx, ox, oy, pal) {\n    G.__items = items.slice(0, ni).filter((q) => !q.fn).map((q) => ({ me: q.me, m: [...q.f.m], o: [...q.f.o] }));');
swap('putAll(gun.parts, gf, 0.4);', '');
swap('    return mesh(verts, faces, mats);\n  }\n  const ball', `    const me = mesh(verts, faces, mats); me.src = { ax, sq: o.sq || 2, rings: rings.map((q) => [...q]), mats: rings.slice(1).map((_, r) => Array.from({ length: 90 }, (_, i) => mf(r, wrap((i + 0.5) / 90 * TAU)))) }; return me;\n  }\n  const ball`);
swap('G.art.LOOKS = LOOKS;', 'G.__film = { part, SUITS, HEADS, PACKS, HILTS, NECK, HIPJ, JOINT, JOINT2, footM, handM, LOOKS, palette, dims: { L1, L2, A1, A2, SHY, SHZ } };\n  G.art.LOOKS = LOOKS;');
const LOOK = { drifter: { helmet: 5, suit: 4, pack: 2, suitColor: 7, accent: 4 }, duelist: { helmet: 1, suit: 2, pack: 0, suitColor: 1, accent: 6, blade: 1 } };
const VIEWS = { drifter: { sheet: 1.2, front: Math.PI / 2, side: 0.5 }, duelist: { sheet: 2.4, front: Math.PI / 2, side: 0.5 } };

const page = ({ name, look, views }) => {
  const F = G.__film, s = F.part('s', F.SUITS, look.suit), hd = F.part('h', F.HEADS, look.helmet), L = (x) => [].concat(x).map((q) => q.m || q);
  const bones = { pelvis: L(s.pelvis), chest: [...L(s.chest), F.NECK], head: L(hd.parts), pack: L(F.part('p', F.PACKS, look.pack)), hilt: L(F.part('b', F.HILTS, look.blade || 0)), capL: L(s.cap[0]), capR: L(s.cap[1]) };
  for (const q of ['L', 'R']) Object.assign(bones, { ['thigh' + q]: L(s.thigh), ['shin' + q]: L(s.shin), ['foot' + q]: [F.footM], ['upper' + q]: L(s.upper), ['fore' + q]: L(s.fore), ['hand' + q]: [F.handM], ['hip' + q]: [F.HIPJ], ['knee' + q]: [F.JOINT], ['elbow' + q]: [F.JOINT2] });
  const dump = (m) => ({ v: Array.from({ length: m.n }, (_, i) => [m.V[i * 3], m.V[i * 3 + 1], m.V[i * 3 + 2]].map((v) => +v.toFixed(4))), f: m.F, mats: m.M, loft: m.src });
  const col = F.LOOKS.suitColor[look.suitColor].hex, acc = F.LOOKS.accent[look.accent].hex, res = { color: col, accent: acc, eyes: hd.eyes, dims: F.dims, bones: Object.fromEntries(Object.entries(bones).map(([k, v]) => [k, v.map(dump)])), poses: {}, pics: {} };
  for (const [view, aim] of Object.entries(views)) {
    const q = { id: 0, x: 0, y: 0, vx: 0, vy: 0, aim, sinceFire: 9, meleeCd: 0, dashT: 0, hurtT: 0, shield: 0, z: 0, landT: 0, trail: [], look, color: acc }, c = document.createElement('canvas'), S = 14; c.width = 70 * S; c.height = 84 * S; const x = c.getContext('2d'), nul = document.createElement('canvas').getContext('2d');
    for (let k = 0; k < 81; k++) G.art.drawPlayer(nul, q, k / 60); x.scale(S, S); x.translate(35, 60); G.art.drawPlayer(x, q, 81 / 60); res.pics[view] = c.toDataURL('image/png').split(',')[1];
    const seen = new Map(), P = {};                             // the k-th time a shared mesh is drawn tells left from right
    for (const it of G.__items) { const n = seen.get(it.me) || 0; seen.set(it.me, n + 1); const own = Object.keys(bones).filter((b) => bones[b].includes(it.me)); const b = own[own.length > 1 ? n : 0]; if (b && !P[b]) P[b] = { m: it.m, o: it.o }; }
    res.poses[view] = P;
  }
  return res;
};
(async () => {
  const { chromium } = require('playwright'); fs.mkdirSync(out, { recursive: true }); const br = await chromium.launch(), p = await br.newPage(), all = {}; p.on('pageerror', (e) => console.log('PAGEERR', e.message));
  await p.setContent('<script>window.G={}</script>'); await p.addScriptTag({ content: src });
  for (const name of Object.keys(LOOK)) { const r = await p.evaluate(page, { name, look: LOOK[name], views: VIEWS[name] }); for (const [v, d] of Object.entries(r.pics)) fs.writeFileSync(path.join(out, `${name}_${v}.png`), Buffer.from(d, 'base64')); delete r.pics; all[name] = r; console.log(name, r.color, r.accent, Object.keys(r.poses.sheet).length, 'of', Object.keys(r.bones).length, 'bones'); }
  fs.writeFileSync(path.join(out, 'brothers.json'), JSON.stringify(all)); await br.close();
})();
