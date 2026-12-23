# LOOPBORN — module contract

Plain browser JavaScript, no build step, no modules. `index.html` loads, in order:

1. `src/core.js`      – creates `window.G`, helpers, state, rendering, input (owner: core)
2. `src/audio.js`     – `G.sfx(name)`, music (owner: audio)
   `src/weapons.js`   – fills `G.WEAPONS`; `src/art.js` – `G.art`; `src/ui.js` – `G.ui`
3. `src/enemies.js`   – `G.ENEMIES`, `G.POOLS`, `G.BOSSES` (owner: enemies)
4. `src/items.js`     – `G.RELICS`, `G.GRAFTS`, `G.FAULTS`, `G.CONSUMABLES`, `G.ALTS`, `G.TRAITS` (owner: items)
5. `src/main.js`      – boots the game (owner: core)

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
  `G.heal(p, n)`, `G.addEchoes(p, n)`, `G.nearestEnemy(x, y, maxDist)`, `G.hurtPlayer(p, dmg)`.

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
