# NUTS & BOLTZ: status and to-do

Last updated 2026-12-23 (UTC). Branch: `claude/relaxed-einstein-16n2w5`. Everything is committed there; `main` is still nearly empty.
Design decisions are in `CLAUDE.md`; how the files connect is in `src/CONTRACT.md`.

## Where the game stands

Playable from the title screen through three floors and three bosses, to an ending, and back into the next loop.
A bot finishes full loops, solo and co-op, without errors.
**No person has played it yet**, with a controller or otherwise, and **nobody has run the .exe on real Windows yet**.

| Area | File | State |
|---|---|---|
| Engine, controls, auto-aim, saving, co-op | `core.js` | Working |
| Robot heroes, customization | `hero.js` | Working; 19 characters drawn, Steel Boy included; some animations need polish |
| Monsters and bosses | `enemies.js` | Floor 1 and the Thornmother redrawn; **floors 2 and 3 still use flat stand-in shapes** |
| Guns, alt-fires, traits | `weapons.js`, `items.js` | Done: 9 guns, 9 alt-fires, 28 traits |
| Mods, Glitched Mods, Faults, gadgets, Mod Shop | `items.js`, `mods.js` | Done: 25, 15, 9 and 6 |
| Rooms, hazards | `rooms.js` | Done: 28 fight layouts, 18 special and boss rooms, 6 hazards |
| Room art | `art.js` | Done |
| Lighting | `light.js` | Done; heavy at 2x size without a graphics card; not measured on a real one |
| Story | `story.js` | Done: intro, 24 logs, radio lines, 7 endings, archive |
| Achievements | `feats.js` | Done: 47, of which 24 unlock items and 14 unlock characters |
| Menus, status panels | `ui.js` | Done; not tried with a real controller |
| Sound and music | `audio.js` | Done, made in code; not reviewed by ear |
| Windows .exe | `desktop/`, `package.json`, `.github/workflows/build-exe.yml` | Builds on GitHub after every push; tested under Electron on Linux only; unsigned |

## The story (spoilers)

**Premise.** Tarry is a salvage town of 406 people around a very big hole with an old, huge ship at the bottom. On Monday at 6:12 in the
evening, black water came up the shaft. The winch boss, Odile Penn, told a strange machine from the wreck to "hold that", and it did, so every
day is now Monday. The machine is Tally, the Loop Terminal. The heroes are the town's two salvage robots, ONE and TWO: two brothers, and Tally
is their mother. When they get smashed, Mom rebuilds them by breakfast. In solo play TWO is on the radio.

**Goal.** Beat the three guardians, bring back the nine ship parts (one per guardian beaten, kept across loops) and fly everybody out.
Wins 1 to 3 fix and launch the ship, wins 4 to 6 bring Mom home, and win 7 onward mends other stuck Mondays.

**Twist.** The ship is the town's own, sent back through time. Going down the shaft is going later in time. The last boss, the Recurrent, is Tally,
still holding Monday shut so everyone can get out. The robots were built on the first night, from one spare part and one good minute from each person.

## To do, in order

1. **Characters:** polish the animations (slide vault, melee, dash) and lower the drawing cost in `hero.js`.
   Core, the locker and achievements already use this layout. Show the owner the sheet.
2. **Menu theme:** menus are being redone as a warm robot workshop (`ui.js` first, then `feats.js` and `story.js`).
   Steel Boy is redrawn (smooth helmet, gold faceplate, round chest light). The owner wants him as close to Iron Man as possible: this is a
   personal game that will not be sold. If it is ever shared publicly, change him first.
   Monsters are all redrawn. Riptide and Cinderwisp are small at game size; make them bigger if they are hard to see.
3. **Drawing speed.** Measure on a real graphics card. In software rendering, robots cost about 3 ms each and lighting 14 to 21 ms at 2x size.
   Ideas: fewer faces per robot part, merge the dark joints, lower light quality. Players can lower the lighting in Options.
   The automatic quality drop is untested.
4. **Hero animation polish:** slide vault (reads as a crouch), roll tuck, melee smear and arm pose, dash wind-up and recovery, glider fins
   unfolding, a small overshoot on stops, hiding the hip blade while it is swung.
5. **Co-op:** real two-player play with two controllers.
6. **Playtest and balance:** boss health, hazard damage, achievement limits (20 s room, 45 s boss, 25 min win), prices. All numbers are estimates.
7. **Windows:** run the .exe on a real PC, with controllers. The owner has had other games crash, so check stability first.
8. **Smaller things:**
   - Dedicated hazard sounds (they borrow others now), especially a bell.
   - `art.js` could use each block's `kind` tag (hull, rib, root, pillar, shelf) for a different look.
   - `kill` events always say `alt: false`, so there is no alt-fire achievement.
   - Optional breakable objects (`G.rooms.breakables`) were never started.
   - Check in play: radio line pacing, controller input in story screens, the win-5 and win-7 endings, light at portals and explosions.
9. **Super move (owner's idea, for later):** a meter that fills up as you play. When it is full, click both sticks (L3 + R3, which are free) for something powerful
   and cool. In co-op, both players clicking their sticks together should do a bigger, shared version. Each player fills their own meter.
   Not designed yet: what fills it, what it does, and its keyboard keys.

## Good to know

- `docs/art/` holds the pictures the owner has seen. `tools/` holds the checks (table in `CLAUDE.md`).
- The 14% of dashes into low boxes that don't vault are mostly boxes too wide to cross (over 260 px) or with no room to land. Not confirmed.
- The playthrough bot heals the players and adds damage, so it proves stability, not difficulty. For difficulty use `tools/fair-fight.js`: its bot dodges worse
  than a person, so compare floors with it rather than trusting the exact numbers. No monster needs to be "exposed" to be hurt: glowing is only a warning.
- Crowds take turns: past 4 monsters (5 in co-op) each attacks less often (`updEnemy`).
- A test that removes boxes must also clear `room.walls` and `room.low`, or players bump into invisible walls.
