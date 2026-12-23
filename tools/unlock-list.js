// Prints every character and item with what it does and how to unlock it, as JSON, straight from the game's own data.
// usage: node tools/unlock-list.js > list.json        Contains spoilers: secret ones are marked secret: true.
const { chromium } = require('playwright'), path = require('path');
(async () => {
  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 960, height: 640 } });
  await p.goto('file://' + path.join(__dirname, '../index.html'), { waitUntil: 'domcontentloaded' }); await p.waitForFunction(() => window.G && G.feats && G.art && G.art.CHARACTERS && G.WEAPONS);
  const out = await p.evaluate(() => {
    const by = {}; for (const f of G.feats.list) for (const r of G.feats.rewardsOf(f.id)) by[r.kind + ':' + r.id] = f;
    const cat = (f) => ({ id: f.id, name: f.name, description: typeof f.desc === 'function' ? f.desc() : f.desc });
    const how = (kind, id) => { const f = by[kind + ':' + id], o = { openAtStart: !f }; if (f) o.achievement = cat(f); if (f && f.hidden) o.secret = true; return o; };
    const items = (kind, table, does) => Object.entries(table).map(([id, d]) => Object.assign({ id, name: d.name }, does(d), how(kind, id)));
    const L = G.art.LOOKS, part = (k, i) => (L[k][i] && (L[k][i].name || L[k][i])) || '', T = G.TERMS;
    return {
      words: { mods: T.relics, glitchedMods: T.grafts },
      characters: G.art.CHARACTERS.map((c, i) => Object.assign({ id: c.id, name: c.name, tagLine: c.tag, head: part('head', i), body: part('body', i) }, how('character', i))),
      mods: items('relic', G.RELICS, (d) => ({ does: d.desc })),
      glitchedMods: items('graft', G.GRAFTS, (d) => ({ upside: d.up, catch: d.down })),
      gadgets: items('consumable', G.CONSUMABLES, (d) => ({ does: d.desc })),
      guns: items('weapon', G.WEAPONS, (d) => ({ does: d.desc || '' })),
      altFires: items('alt', G.ALTS, (d) => ({ does: d.desc, secondsBetweenUses: d.cd })),
      achievements: G.feats.list.map((f) => Object.assign(cat(f), { unlocks: G.feats.rewardsOf(f.id).map((r) => r.kind + ':' + r.id) }, f.hidden ? { secret: true } : {})),
    };
  });
  await b.close(); console.log(JSON.stringify(out, null, 1));
})().catch((e) => { console.error(e.message); process.exit(1); });
