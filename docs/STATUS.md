# NUTS & BOLTZ: status and to-do

Last updated 2026-12-24 (UTC). Branch: `claude/relaxed-einstein-16n2w5`. Everything is committed there; `main` is still nearly empty.
Design decisions are in `CLAUDE.md`; how the files connect is in `src/CONTRACT.md`.

## Where the game stands

Playable from the title screen through three floors and three bosses, to an ending, and back into the next loop.
After the first escape a fourth place, the Cold Shift (a frozen workshop, boss: the Foreman), opens between floors 2 and 3; see `docs/COLD_SHIFT.md`.
A bot finishes full loops, solo and co-op, without errors, and the .exe builds and starts on GitHub's Windows machine after every push.
The owner and his brother have played the .exe on a real PC (2026-12-24): it runs well, no crashes, no slow loading. They beat the first place in 15 to 20 minutes without anyone going down,
so the game was made harder, see "Difficulty" below. **The new tuning has only been played by bots.**

| Area | File | State |
|---|---|---|
| Engine, controls, auto-aim, saving, co-op, big map | `core.js` | Working |
| Robot heroes, customization | `hero.js` | Done: 19 characters, Stoker included. Stoker's look is final: the owner wants it exactly as it is |
| Monsters and bosses | `enemies.js` | Done. Every boss has its own moves, at most two shared patterns, and peaks below 90 shots on screen |
| Guns, alt-fires, traits | `weapons.js`, `items.js` | Done: 12 arm guns, 9 alt-fires, 34 traits; all guns near 85 damage a second, the starter 68. Three of the guns turn up from the Cold Shift on (`docs/COLD_GUNS.md`) |
| Mods, Glitched Mods, Faults, gadgets, Mod Shop | `items.js`, `mods.js` | Done: 25, 15, 9 and 8 |
| Rooms, hazards | `rooms.js` | Done: 28 fight layouts, 18 special and boss rooms, 6 hazards, breakable objects |
| Room art | `art.js` | Done, including the different kinds of blocks |
| Lighting | `light.js` | Done; lowers itself on slow PCs (`light-auto.js`); not measured on a real graphics card |
| Story | `story.js` | Done: intro, 24 notes, radio lines, 7 endings, archive. Every line was rewritten and read once more |
| Achievements | `feats.js` | Done: 53. Notes stay small, in the corner, and wait for the room to be clear |
| Menus, status panels | `ui.js` | Done, calm workshop look; character screen redone 2026-12-23 (big robots, no boxes); not tried with a real controller |
| Home screen | `title.js`, `title-art.js` | Done: a torn-off head in the sand after a battle, eyes failing and coming back, blowing sand, smoke and a torn scarf on the sword; the brother stands behind when couch play is on |
| Sound and music | `audio.js` | Done, made in code, no hiss; measured, not reviewed by ear |
| Windows .exe | `desktop/`, `package.json`, `.github/workflows/build-exe.yml` | Builds and passes a start-up test on GitHub; unsigned |
| Trailer | `trailer/`, `docs/TRAILER.md` | Done: 43 s, every shot rendered at the larger size; the owner approved story and sound, and has the final version to look at |

## The story (spoilers)

**Premise.** Tarry is a salvage town of 406 people around a very big hole with an old, huge ship at the bottom. On Monday at 6:12 in the
evening, black water came up the shaft. The winch boss, Odile Penn, told a strange machine from the wreck to "hold that", and it did, so every
day is now Monday. The machine is Tally, the Loop Terminal. The heroes are the town's two salvage robots, ONE and TWO: two brothers, and Tally
is their mother. When they get smashed, Mom rebuilds them by breakfast. In solo play TWO is on the radio.

**Goal.** Beat the three guardians, bring back the nine ship parts (one per guardian beaten, kept across loops) and fly everybody out.
Wins 1 to 3 fix and launch the ship, wins 4 to 6 bring Mom home, and win 7 onward fixes other stuck Mondays.

**Twist.** The ship is the town's own, sent back through time. Going down the shaft is going later in time. The last boss, the Recurrent, is Tally,
still holding Monday shut so everyone can get out. The robots were built on the first night, from one spare part and one good minute from each person.

## To do, in order

1. **The new difficulty needs people:** couch play and solo, on Normal, through the first place and further. Nobody has reported on the second place or later yet.
   Bots dodge worse than people, so their numbers only compare one version with another.
2. **Drawing speed** on a real graphics card (`perf.js`, `light-bench.js`). Without one, robots cost about 3 ms each; the game then draws at 1x size.
3. **Character sheet:** done with `tools/character-sheet.js`; make it again whenever items or goals change. The copy without `--secrets` is the one the owner can show to anyone.
4. **Listen** to the sounds in play: do the boss warnings read, is the enemy-fire hum welcome.
5. **Super move (owner's idea, for later):** a meter that fills up as you play. When it is full, click both sticks (L3 + R3, which are free) for something powerful
   and cool. In co-op, both players clicking their sticks together should do a bigger, shared version. Each player fills their own meter.
   Not designed yet: what fills it, what it does, and its keyboard keys. Don't build it before the owner asks.

## Difficulty

`G.LEVELS` and `setDiff` in `core.js`. Options has **Gentle, Normal and Hard** (it belongs to the PC, counts from the next room). Gentle is the game as it was before 2026-12-24.
What Normal added after the owner's first run:

- The first place cost a bot 15 health a room and the second one 75, so the first now climbs room by room: more waves, more tough monsters, faster shots.
- Couch play: more health on monsters and bosses, quicker attacks, and every monster picks its own player, so the partner is not left alone. A boss takes turns between the two.
- Every other aimed volley goes where you are running to (`shootAt` in `enemies.js`). The next wave does not wait for the last straggler. Fewer free repairs.
- The first boss goes easy only on a lone player who has never beaten it.

Bots, couch play, first place, health lost per room on average: Gentle 26, Normal 40, Hard 62. A beginner pair beats the first boss without healing 100%, 38% and 4% of the time.
Later rooms get only part of the extra (`w`), because they were hard already; later bosses take 15 to 45% longer. Measure with `LEVEL=hard node tools/fair-fight.js 0 ok 25 1` and `boss-fight.js`.

## Better graphics (an idea being tried)

The owner asked (2026-12-24) how to bring the whole game closer to the look of the home screen. The plan: keep the game, replace the art with art made in Blender, one place at a time,
keeping the current look until the new one is better. Order: rooms, monsters and bosses, robots (every head, body, color and gun must mix), light and effects.
`trailer/room_test/` makes the first test picture: a staged Cold Shift fight in Press Row, from the game's real camera. It is a picture only; nothing of it is in the game. The owner has not judged it yet.
If he likes it, the next step is that one room playable, checked for speed and load time on his PC.

## Good to know

- `docs/art/` holds the pictures the owner has seen. `tools/` holds the checks (table in `CLAUDE.md`).
- The 14% of dashes into low boxes that don't vault are mostly boxes too wide to cross (over 260 px) or with no room to land. Not confirmed.
- The playthrough bot heals the players and adds damage, so it proves stability, not difficulty. For difficulty use `tools/fair-fight.js`: its bot dodges worse
  than a person, so compare floors with it rather than trusting the exact numbers. No monster needs to be "exposed" to be hurt: glowing is only a warning.
- Difficulty lives in `setDiff` (`core.js`): ordinary rooms climb gently per floor, the boss room keeps steeper numbers. A typical room costs the `ok` bot about 15, 52 and 86 health on floors 1 to 3.
- Monsters find their way round blocks with `G.rooms.way`; a new monster that moves by itself should use `G.steer`.
- A bot test of 355 loops with controllers only (December 2026) found the first boss to be the big wall for weak players; she was made gentler. Couch play is much easier than solo, probably because of reviving.
- Crowds take turns: past 4 monsters (5 in co-op) each attacks less often (`updEnemy`).
- A test that removes boxes must also clear `room.walls` and `room.low`, or players bump into invisible walls.
