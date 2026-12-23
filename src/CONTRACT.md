# NUTS & BOLTZ — module contract

Plain browser JavaScript, no build step, no modules. `index.html` loads the files in this order:

| File | Fills | Notes |
|---|---|---|
| `core.js` | `window.G`: state, input, rules, saving, camera, main loop | Calls everything below inside `safe()`; each visual module is optional |
| `audio.js` | `G.sfx(name)`, `G.musicIntensity(n)`, music | Synthesised |
| `enemies.js` | `G.ENEMIES`, `G.POOLS`, `G.BOSSES` | |
| `weapons.js`, `items.js` | `G.WEAPONS`; `G.RELICS`, `G.GRAFTS`, `G.FAULTS`, `G.CONSUMABLES`, `G.ALTS`, `G.TRAITS` | |
| `rooms.js` | `G.rooms.pick(room, floor, rng)`, `G.rooms.hazards[type]` | |
| `story.js` | `G.story` | |
| `light.js` | `G.light.draw(ctx, v)`, `.post(ctx, v)`, `.quality` (0 to 2), `.auto` | |
| `art.js` | `G.art`: rooms, blocks, doors, pickups, portal, pedestals | Its old `drawPlayer` is replaced by `hero.js` |
| `hero.js` | `G.art.drawPlayer`, `drawTrail`, `LOOKS`, `CHARACTERS` | Loads after `art.js` on purpose |
| `feats.js` | `G.feats`: achievements and locks | |
| `mods.js` | `G.art.modIcon`, `drawModPedestal`, `drawVendor`, `modRole`, `modRoleColor` | |
| `title.js`, `title-art.js` | `G.titleScene.draw(ctx, { x, w, h, t, dt, still, two })`: the home screen's picture; returns false until it is ready | Loads before `ui.js`, which draws the name and the menu over it and shows plain dark if it is missing |
| `ui.js` | `G.ui`: menus, status panels, cards | |
| `main.js` | Starts the game | |

**Old names in the code:** *relic* = Mod, *graft* = Glitched Mod, *consumable* = gadget, *malign* = Corrupted, *vestige* = permanent currency.
Players only ever see the words in `G.TERMS`.

Content files only *register* data/functions at load time (`G.ENEMIES = G.ENEMIES || {}` style is fine,
core pre-creates the objects). They call `G.*` helpers only at runtime (inside update/draw/hook functions).
Every file is wrapped in `(() => { 'use strict'; ... })();`.

## Coordinates
- Screen is `G.VW = 960` x `G.VH = 640` with a scrolling camera. `G.W`/`G.H` are the CURRENT ROOM's size
  (varies, bigger than the screen; read them at runtime). Walls `G.T = 40` thick.
  Play interior: x ∈ [T, W−T], y ∈ [T, H−T]. Door gaps are centred on each wall.
- `G.TAU = Math.PI * 2`. Angles in radians, 0 = +x (right), +y is down.
- Drawing: `ctx` is already transformed to logical coords. Use `globalCompositeOperation` and
  `shadowBlur` responsibly; always `ctx.save()/restore()`.

## Game state (read-only unless noted)
- `G.run` – `{ floor: 0..2, depth: wins so far, diff: {hp, dmg, bspd, rate}, coop: bool, time }`
- `G.players` – array of 1 or 2 players. Player fields: `x, y, r (10), vx, vy, hp, maxHp, downed (bool),
  id (0|1), color, aim (radians), stats (see below), flow (0..5), relics [ids], grafts [ids], faults [...]`.
- `G.enemies` – live enemies (bosses included; boss has `e.isBoss === true`).
- `G.ebul` – enemy bullets array (you may splice/clear it, e.g. bullet-clearing effects).
- `G.room` – current room `{type, cleared, ...}`.

## Helpers provided by core
- `G.target(e)` → nearest non-downed player (falls back to any player). Never null in play.
- `G.eShot(x, y, angle, speed, radius, color, opts)` – enemy bullet.
  opts: `dmg` (default 12, scaled by difficulty), `life` (s, default 7), `av` (angular velocity rad/s, curving),
  `acc` (speed change px/s², may be negative; speed floors at 30), `home` (turn rate rad/s toward target),
  `homeT` (s homing lasts), `delay` (s before it starts moving; drawn dimmed meanwhile).
- `G.fan(x, y, angle, n, step, speed, radius, color, opts)` – n bullets centred on angle, `step` rad apart.
- `G.ring(x, y, n, offset, speed, radius, color, opts)` – n bullets evenly around a circle.
- `G.every(obj, key, interval, dt)` → integer count of triggers this frame (timer kept in `obj.tm[key]`).
- `G.steer(e, tx, ty, speed, dt, accel=4)` – eases `e.vx/e.vy` toward a target point.
- `G.findSpawn(minDistFromPlayers = 240)` → `{x, y}` free interior point.
- `G.inObstacle(x, y, r)` → bool.
- `G.spawnEnemy(type, x, y, {elite})` → enemy (gets spawn telegraph). Use for summons; keep totals sane (≤ 8).
- `G.shake(amount)` (≈2 small … 14 huge), `G.particles(x, y, n, color, speed = 200, life = 0.5, size = 3)`.
- `G.text(x, y, str, color)` floating text. `G.banner(title, sub)` big centred message.
- `G.sfx(name)` – sound (no-op until audio loads). `G.glow(color, r)` → cached glow sprite canvas,
  draw with `ctx.drawImage(spr, x - 3*r, y - 3*r, 6*r, 6*r)`; looks best with `ctx.globalCompositeOperation='lighter'`.
- `G.hexA(hex, alpha)` → `rgba()` string.
- Player-side (for items.js): `G.pShot(p, x, y, angle, speed, dmg, opts)` player bullet
  (opts: `size, color, life, pierce, explode (radius), home (turn rad/s), bounce (n)`),
  `G.damageEnemy(e, dmg, p)`, `G.explode(x, y, radius, dmg, p, color)` (damages enemies, clears no bullets),
  `G.clearBullets(x, y, radius)` (removes enemy bullets in radius, with sparkle; radius Infinity = all),
  `G.heal(p, n)`, `G.addEchoes(p, n)` (pays that player's own wallet, `p.echoes`; `p = null` pays everyone), `G.nearestEnemy(x, y, maxDist)`, `G.hurtPlayer(p, dmg)`.

## Enemies (`src/enemies.js`)
```js
G.ENEMIES.drifter = {
  name: 'Drifter', hp: 34, r: 13, speed: 80, color: '#ff4f7b', bc: '#ff4f7b', echo: 2,
  init(e) {},                 // optional, set e.state etc.
  update(e, dt, rate) {},     // AI: set e.vx/e.vy, fire with G.eShot/fan/ring. rate = fire-rate multiplier (≥1)
  draw(ctx, e) {},            // draw centred at e.x,e.y. If e.flash > 0 draw solid white (hit flash).
};
G.POOLS = [ [[type, weight], ...] /*floor 0*/, [...] /*floor 1*/, [...] /*floor 2*/ ];
```
Core owns enemy fields: `x, y, vx, vy, r, hp, maxHp, elite, spawnT, flash, dead, hitWall (true the frame it
bumped a wall), t (age s), tm {}, st (free timer, core does NOT advance it), state, ang, seed (0..10), def`.
Core integrates velocity, resolves wall/obstacle collisions, clamps to the interior, deals contact damage,
draws the spawn telegraph, elite halo and HP bar. `update` is only called once the spawn telegraph is done.
Elites have ×1.35 radius, ×2 HP, fire `rate` ×1.25 – the def can also check `e.elite` for extra bullets.

## Bosses (`src/enemies.js`)
```js
G.BOSSES[floor] = { name: 'THE THORNMOTHER', title: 'Root of the Verdant Wreck', hp: 1500, r: 38,
  color, bc, init(b), update(b, dt), draw(ctx, b) };
```
Boss object is an enemy with `isBoss: true`; same core-managed fields. Core: intro banner, HP bar with name,
contact damage, death and rewards, ×(1+0.35·depth) HP. Boss owns its phases (e.g. by `b.hp / b.maxHp`)
and its attack cycle. Call `G.text`/`G.shake`/`G.sfx('phase')` on phase changes.

## Items (`src/items.js`)
Stats object `s` (rebuilt from base each time items change; mutate it in `apply`):
`dmg (mult), fire (fire-rate mult), dashCd (s), maxHp, speed (mult), proj (+projectiles), pierce (+),
taken (damage-taken mult), bspd (enemy bullet speed mult), altCd (mult), echo (mult), magnet (px),
healClear (hp per room clear), flowGain (mult), flowKeep (levels lost on hit, default 5 = reset), heat (overheat rate mult),
healMul (mult on healing), dropHeal (health drop chance mult)`.

```js
G.RELICS.id = { name, desc, apply(s, p), gain(p), on: { kill(p,e), hurt(p,dmg), roomClear(p), dash(p),
                fire(p, bullet), hit(p, e, dmg), tick(p, dt), floor(p) } };   // all optional
G.GRAFTS.id = { name, up, down, apply(s,p), on: {...} };       // trade-off "parasite" item: one upside, one downside
G.FAULTS.id = { name, desc, apply(s,p), on: {...}, clear: { type: 'kills'|'echoes'|'rooms', n } };
G.CONSUMABLES.id = { name, desc, color, use(p) };              // single carry slot, used with Q / pad Y
G.ALTS.id   = { name, desc, cd (seconds), fire(p) };           // weapon alt-fire (right click / pad RB)
G.TRAITS.id = { name, desc, weapons: ['carbine', ...] | null (any), apply(w), on: { fire(p,b), hit(p,e,dmg), kill(p,e) } };
```
`w` passed to trait `apply` is the weapon's mutable firing stats `{rate, dmg, speed, spread, count, size, life,
pierce, explode, heat, home, bounce}`. Hook `on` functions are called by core for the owning player only.

A gun with `from: <place>` is only rolled in that place and in the places after it in this loop (`reached()` in core.js); in its own place about half the guns are its own.
`G.enemyDt(e, dt)` (weapons.js, optional) gives a monster's own time for this frame, between 0 and `dt`: the Cold Snap slows and freezes with it. Core uses it for `e.t`, `def.update` and
movement only; contact damage and drawing stay on real time.

**Co-op rule:** a graft's `down` and every fault may only affect the player who carries it. Never use `bspd` or `dropHeal` for them:
those are shared (core ignores both now). Check with `tools/coop-fairness.js`.

## Players, view and blocks
- 3/4 view: `x, y` is where feet touch the ground. Heroes are about 48 px tall. Things are drawn sorted by `y`.
- Enemies set `e.artH` (height in px) so that health bars and the lock-on bracket fit the drawing.
- Extra player fields for drawing: `aim, vx, vy, dashT, vault, z, landT, hurtT, inv, shield, sinceFire, meleeCd, oh, overclockT, downed, revive, look, color`.
- Blocks: `{ x, y, w, h, level, kind, seed }`. Level 1 is vaulted by dashing into it (`p.vault = { k, style: 'roll' | 'hurdle' | 'slide', side, ... }`),
  level 2 and up is solid. Each level shows 22 px of front face. `room.walls` and `room.low` are derived from `room.obstacles`.

## Customization
- `G.art.CHARACTERS[i] = { id, name, tag, color }`; `G.art.LOOKS = { head: [{ name }], body: [{ name }], color: [{ name, hex, ui }] }`.
  Head `i` and body `i` belong to character `i`. Characters 0 to 3 are open at the start. Add new ones at the end only: saves store positions.
- `save.looks[player] = { head, body, color }`, copied to `p.look`. `p.color` is the color's `ui` value.
- Two players never share a color (`colorTaken`, `fixLooks` in core).

## Locks and achievements (`feats.js`)
- `G.feats.locked(kind, id)`, `hint(kind, id)`, `event(name, info)`, `update(dt)`, `draw(ctx, t)`, `screen`, `summary()`.
- Kinds: `relic graft weapon alt consumable character`. Anything that no achievement gives is open.
- Events from core: `kill boss_down room_clear floor loop_start win death vault overclock flow bullet_cut revive buy mods glitched weapon fault fault_cleared log_found`.

## Story (`story.js`)
- `event(name, info)`, `update(dt)`, `draw(ctx, t)`, `nextLog`, `collect(id)`, `logCard(ctx, log, k)`, `intro()`, `ending(wins)`, `codex`, `deathLine`, `objective(info)`, `progress`.
- Scenes are `{ start(), update(dt, input), draw(ctx, t), done }`. Progress is in `G.save.story`.

## Rooms and hazards (`rooms.js`)
- `pick` returns `{ name, w, h, obstacles, hazards, caches }`. Hazards are `{ type, x, y, ... }`, with `init(h)`, `update(h, dt, { room, run })`, `draw(ctx, h, t)`.
- Check layouts with `node tools/check-rooms.js`.

## Menus (`ui.js`)
- `hud, banner, title, terminal, locker, pause, saves, death, win, cursor, promptCard`. Core builds `menu.items`; the UI sets `rect` (and `rectL` for left arrows) on each
  item so that the mouse works. Every screen has a plain fallback or is skipped if it is missing.

## Screen size
The view is 640 high and `G.VW` wide: 960 on a 3:2 window up to 1138 on 16:9. It can change while the game runs. Never write 960 for the screen in play: HUD, map, banners, notes and lighting use `G.VW`.
Menus, story scenes, the archive, the achievement list, the pause, death and win screens keep a 960-wide layout: core draws them shifted by `G.VX`, with `G.VW` set to 960 meanwhile. Their backgrounds must reach from `-G.VX` to `960 + G.VX`.

## Big map (`core.js` drives it, `ui.js` draws it)
`S.screen === 'map'` while it is open; the run waits. `G.ui.map(ctx, v, t)` draws it, `G.ui.mapPick(v)` gives the room nearest the middle of the view and `G.ui.mapAt(v, x, y)`
the room under a point. `v` comes from `mapView()` in core: `minimap.rooms`, `sel`, `canTravel`, `reason`, `view { yaw, tilt, zoom, x, y }`, `players`, `keys`. `mapBlock(room)` says why you cannot jump there ('' = you can).

## Arm guns (`hero.js`)
Guns replace the forearm. `G.art.muzzleAt(id, aim, left)` is where a shot leaves the barrel (`G.art.GUN_MUZZLE` holds the lengths, `G.art.gunTip` the drawn tip); weapons must start shots there.
`noGun: true` in the draw options leaves the arm bare (menus, story).

## Boss moves
Warnings live on the boss while it winds up. `G.bossDanger(b, x, y)` tells a bot whether a point is about to be hit. Sounds come from `G.bossSfx` in `audio.js`, which reads the move's own state:
boss code should not play sounds itself, and `sfx('phase')` is only for a real phase change (it moves the music up a stage).

## Saving (in `core.js`)
- `store.get/set/has/del` uses files in the desktop app (`window.loopbornDesktop`) and localStorage in a browser. Every write keeps a `.bak`.
- Keys: `loopborn.save.v1` (progress), `loopborn.run.v1` (automatic crash backup), `loopborn.slot.1` to `.3` (manual saves).
- Functions: `saveRun(key)`, `peekRun(key)`, `resumeRun(key)`, `openSaves('save' | 'load')`. Saves hold ids, never functions; see `SKIP` for fields left out.
