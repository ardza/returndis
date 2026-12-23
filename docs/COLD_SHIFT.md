# The Cold Shift: the fourth place

Asked for by the owner on 2026-12-23. This is the shared brief; each area adds its own part and keeps this file true.

**What it is.** A huge frozen repair hall deep in the ship. The roof gave out long ago and it snows inside. The machines were never told
to stop, so the belts still run, the presses still stamp, and nothing gets repaired. Light and a little funny, never grim.

**When.** Opens after the first escape (`save.wins > 0`). Order of a loop is then 1 Verdant Wreck, 2 Glass Expanse, **3 Cold Shift**, 4 Undertow.
The Undertow stays last because the story ends with its boss. The nine ship parts stay three per *old* guardian: this place gives no ship part.

**In code.** It is place **3**: `run.floor === 3`, `THEMES[3]`, `POOLS[3]`, `BOSSES[3]`, `HAZARD_POOL[3]`, music patch 3 and so on. `run.floor` is the place, never the number shown to
the player: that is `G.floorNo()`. How tough a place is: `G.tier(place)` (0, 1, 2, and 1.5 for this one). In tests: `G._dbg.startFloor(3)`.
It stays locked in real play until both `G.BOSSES[3]` and `G.rooms.places > 3` exist, so half-finished work never reaches a player.

**Look.** Bone white, slate grey, rust, and black oil. Snow heaped along walls and on blocks, frost at the edges, cold white work lamps, worn hazard paint. Not blue and not violet
(that is the Undertow), not red (red means danger). Floors stay dark enough for bullets to read. No neon, no candy gloss.

**What plays differently.** *Conveyor belts* carry everyone standing on them, robots and monsters alike, slowly enough to walk against. *Stamping presses* slam a marked square on a steady beat.
Warnings as everywhere: warm outline of exactly the area that will hurt, at least 0.8 s before.

**Monsters (3 new, plus one or two old ones for variety).** Broken repair machines with animal movement, easy to tell apart by outline, big readable wind-ups. Nothing humanoid: the heroes are the only robots with a face.
**Boss: THE FOREMAN.** An overhead crane-built works boss who will not let the shift end. His own moves, not a copy of the other three.

**Rules.** Everything original. Quiet screen, few words. No horns, no hiss or static, no wind bed, metal low, dull and short. Old ids never change; new ids are lowercase words and then never change either.

## Boss moves

THE FOREMAN's move labels (`bm_<label>_warn` while the warning shows, `bm_<label>` when it strikes):
- `hook`: the crane swings its wrecking hook back and forth along a marked lane; a heavy pendulum, two or three passes.
- `crates`: crates are let down onto marked squares near each player; each lands with a thud and bursts four ways.
- `belt`: lanes of loose bolts run across the room like a conveyor, in groups with gaps; the lanes are marked first. In phases 2 and 3 he also throws a small aimed handful now and then while the belts run.
- `magnet`: the magnet switches on and scrap on a marked ring round him is pulled in towards him, with one clear gap.
- `presses` (last phase): a row of marked squares slams one after another, marching towards the players like a press line.
- Shared: `fans` (aimed volleys, phase 1) and `summon` (calls up one Stamper, phase 2).
