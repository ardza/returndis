# NUTS & BOLTZ: project guide

NUTS & BOLTZ is a top-down 2D twin-stick bullet-hell roguelite with a time loop, for one player
or two on the same screen. It is plain browser JavaScript with Canvas 2D and no build step, and it also ships as a Windows .exe.

**Read next:** `docs/STATUS.md` (what is done, what is left, known problems), then `src/CONTRACT.md` (how the files talk to each other).
`README.md` has the controls and the .exe instructions.

## Design decisions made by the project owner

These are settled. Don't reopen them; build on them.

- **Name:** NUTS & BOLTZ, with an ampersand (never the word "and") and a Z. It was called LOOPBORN; that word survives only in save keys,
  `window.loopbornDesktop` and ids, which must not change. File names use `NutsBoltz`.
- **It must feel like an indie studio made it, never like a mobile game.** No pop-ups that beg for attention, no badges, confetti, bouncing buttons,
  reward showers, candy gloss or glow on everything. Few words, a quiet screen in a fight, confident type and spacing, one light source, texture and wear,
  animation with weight, and details nobody asked for. When in doubt, take something away.
- **Menu theme:** a warm robot workshop (steel plates, hex nuts, bolts, lamp light). The owner disliked the neon sci-fi menus.
- **Feel:** systems work like Returnal (time loop, dash, alt-fire, overheat timing, risky items, shops), but nothing is copied:
  no Returnal names, enemies, bosses, maps, guns, text or art. "Very similar, not the same."
- **Co-op:** optional, same screen only. No online play.
- **Rooms:** big, with a scrolling camera. Never small rooms.
- **Controls:** R2 fires. **Both** R1 and L2 are alt-fire. **Square is interact and melee:** it interacts when there is
  something to use or a downed partner to revive (hold), and is melee the rest of the time. **Up to four gadgets** (one-use abilities you pick up), one per slot, no stacking, used with the **D-pad**. Triangle uses the first one you have. L3 and R3 do nothing. The right stick only overrides the aim; it never moves the camera.
  **The touchpad opens the big map** (M on the keyboard): left stick moves through it, right stick turns it, and you can jump to any cleared room when no fight is on. In co-op both players jump together.
- **Aiming:** automatic, with manual override while the right stick is held or the mouse moves. Only the aim is automatic:
  **nothing shoots unless R2 is held**, and the lock-on only happens while attacking. Otherwise the robot faces where it runs.
  **The Arc Longbow is the one exception:** you aim it yourself with the right stick (or mouse) and R2 draws and looses.
- **Guns:** start with one, find the others. Each found gun rolls its own alt-fire. The guns are deliberately different from Returnal's.
- **Melee:** yes. It also cuts bullets.
- **No free ride:** holding R2 and mashing dash must not win the game. A vault uses up the dash, exactly like a dash does.
- **Not too easy:** the owner and his brother beat the first place without going down once (2026-12-24) and asked for a harder game. Normal is tuned for two good players; Gentle and Hard are in Options. Harder means smarter and busier, always fair: never hidden attacks or shorter warnings than you can react to.
- **Team move (L3 + R3):** both players clicking both sticks at once is saved for a co-op move. The owner said to hold off on it (2026-12-23): don't build it until asked.
- **Monsters:** attack wind-ups must be easy to notice at real game size, from any angle (the owner found the first Lunger and Thornspire too subtle).
- **Boxes:** one-high boxes are vaulted with a random animation (roll, hurdle or slide). Two-high and taller are solid cover. No bullet heights.
- **Heroes:** sleek, human-sized **robots**, *not mechs*. Real animated characters with very smooth animation, never dots or blobs.
  The owner approved the style of the first six (Courier, Drifter, Seer, Duelist, Tinker, Sprinter) and wants more like them.
- **Customization:** each player picks a **head**, a **body** and **one main color**. The accent color never changes.
  Four characters are open at the start, and 15 to 20 in total are unlocked by playing (18 plus one special, Stoker). Unlocking a character gives its head and body.
  There are only 5 or 6 colors, all open. **The two players can never have the same color**; the same character build is fine.
  Robots can be changed **at any time**, also in the middle of a run (pause, then Robot locker).
- **Character screen:** the robots are the picture: big, standing well (`p.stand` in `hero.js`), under a lamp in a dark workshop, with plain large type beside them. The owner called the earlier version with boxes and forms ugly.
- **Couch play starts at the bench:** after choosing a game, each player steps up with a button on their own controller, sees that controller light up next to their robot,
  and both change their robots **at the same time**; both press Ready. The robot locker opens the same screen in couch play.
- **Alt-fires** are not tied to a gun: every found gun rolls one of all the open ones.
- **Stoker is a secret** (called Steel Boy at first; his id stays `steelboy`, never rename it). Nothing in the menus, locker, achievements or README may hint at him before he is earned. Holding **L2 + R2** (keyboard: B + Y)
  while choosing Play, a game, or starting a loop dresses the player holding them, and **both players can be him at once**, in different colors.
  He starts red; while the partner is red he is **black**, and red again when the partner changes. He can wear any color, and **black is his alone**.
  The suit stays on until the game is closed or that player changes robots.
- **Character sheet (after the trailer, once the characters are finished):** a glossary *outside* the game with every character, head, body and item, and what unlocks each.
- **Co-op is separate:** each player has their own echoes, vestige, upgrades, gun mastery, Faults, rebuilds and their own choice of items: the brothers must never be mirror copies of each other.
  Guns, Mods, Glitched Mods and gadgets are single things: whoever takes one has it, the partner gets no copy. Sometimes one lies there, sometimes two or three
  *different* ones to choose from (one each out of a free group; in the shop you buy what you can pay for). They come from cleared rooms, tool chests, tougher monsters, risky rooms, bosses and the shop.
  Only health and rebuilds are the same for both. A gun or gadget you put down stays on the floor for either player, so they can trade.
  A pickup pays both players in full, so nobody races for it. **Only character unlocks (and the achievement list) are shared.**
- **Start-up:** the Ardza Studios intro (rocket launch, `src/intro.js`, the owner's own, with its "dark" sound) plays first; any button skips it. Then the home screen (`src/title.js`): after a battle, **a brother's battered head lies torn off in the sand of a planet**, his sword and a dead war machine behind it. His eyes glitch, fade and go dark like he is running out of life, then a spark brings them back. With couch play on, his brother stands on the rise behind. The owner asked for all of this; he found the version before it, a fire reflected in the visor, cheesy. The owner found the earlier scene with small robots doing things "janky" and "dumb": no puppet scenes there, it must be smooth and look cool.
- **Options menu** instead of an aim setting: aiming is always automatic with manual override, so it needs no switch.
- **Sound:** never chaotic, even when a room is. Few sounds at once, the important ones on top (danger to you first), many equal sounds merged into one, nothing harsh.
  **No horns of any kind, and no static or hiss** (no noise beds: no wind, no rain wash, no crackle). No metal clinking that sounds like wind chimes: metal is low, dull and short. (Real wind chimes, meant as wind chimes, are fine.) The same goes for the trailer.
- **Trailer:** a short movie in "Michael Bay style", with a 3D film look and no gameplay. A story without words, about 30 to 45 seconds; music is allowed.
  It must look **realistic, like real machines in a film**; the drawings of the characters are only the basis.
  It stars Drifter and Duelist, **only in the trailer** (because they look cool): the game's own starters and brothers stay as they are. It does not have to wait for the finished game. See `docs/TRAILER.md`.
- **Items theme:** *Mods* are pure upside. *Glitched Mods* have a strong upside and a catch. *Faults* are temporary problems.
  They are bought in the *Mod Shop*. All player-facing words come from `G.TERMS`.
- **Co-op fairness:** a catch or a Fault only ever affects the player who carries it. Nothing bad may touch shared things
  (enemy bullets, health drops). `tools/coop-fairness.js` checks this.
- **Story:** light and fun, with a clear goal the players are trying to reach. Not deep or heavy. The two heroes are **two brother robots**
  (both guys) made by the same **mother bot**, Tally.
- **Saving:** three separate games. **Everything unlocked belongs to that game only** (characters, achievements, items, upgrades, robots, story);
  a new game starts with nothing, and deleting a game deletes its unlocks. Only the options belong to the PC. Each game has one loop saved by hand
  (loading or dying never deletes it) and a hidden crash backup.
- **Achievements** unlock new items and new characters.
- **Delivery:** a Windows .exe. It must not crash, and it must load fast (the owner has had trouble with load times). The trailer is separate and never ships in the game.

## Working style the owner wants

- Act as the lead developer: use subagents for separate areas (characters, monsters, rooms, lighting, story and so on), and keep moving.
- Show real in-game screenshots as soon as something is made. Say clearly when something in a picture is a stand-in.
- Make sensible choices without stopping to ask about small things.

## Running and checking

```bash
npm start                              # desktop window (after npm install)
for f in src/*.js; do node --check $f; done
node tools/playthrough.js 1 1          # a bot plays: <co-op 0|1> <runs>
```

Or open `index.html` in a browser. The tools need Playwright (preinstalled in Claude Code cloud sessions). Pictures go to `shots/`, which is not committed.

| Tool | Checks |
|---|---|
| `playthrough.js <coop> <runs> [seconds] [escapes]` | Full loops by a bot: crashes, stalls, bad numbers. With 1 escape the Cold Shift is included |
| `aim.js` | Auto-aim, manual override, fire and alt-fire buttons |
| `saves.js`, `slots.js` | Automatic backup, damaged saves, the three separate games and deleting one |
| `intro.js` | The studio intro plays, ends on the title, can be skipped, never blocks the game |
| `vault.js` | Vaulting low boxes, never crossing tall ones |
| `coop-doors.js` | The partner is brought along through doors |
| `secret-suit.js` | The hidden suit: who gets it, that nothing gives it away, colors |
| `couch.js [seconds]` | The couch play bench: joining, both customizing at once, who drives whom, switching sides, lost controllers |
| `customize.js` | Head, body and color choices, locks, players never sharing a color |
| `light-bench.js`, `light-fuzz.js` | Lighting cost and robustness |
| `coop-fairness.js` | No item's catch reaches the partner |
| `separate.js` | Co-op wallets, loot and upgrades are separate; the Options menu |
| `guns.js`, `items.js` | Every gun, alt-fire and item |
| `load-times.js [slow-down]` | Waiting times: start-up, new game, every room |
| `boss-fight.js <floor> <ok, weak or new> <seconds> <co-op>`, `boss-shots.js` | How hard and long the bosses are (`new` plays like a beginner); pictures of them |
| `light-auto.js` | The lighting lowers itself on slow PCs and recovers |
| `pads.js` | Each player keeps their controller, nobody is held in a block on slow frames, loading in a clear spot, no double pay from a saved fight |
| `map.js` | The big map: sticks, jumping, both players, not during a fight |
| `edge-cases.js`, `chaos.js <seconds> <seed> <co-op>` | Old bugs stay fixed; a bot that tries to break the game |
| `perf.js` | Drawing cost per part |
| `character-sheet.js <folder> [--secrets]` | Makes the parts catalogue (pictures and a PDF); without `--secrets` it gives nothing away |
| `balance.js`, `unlock-list.js` | Prices, item strength and how fast things unlock over many loops; what unlocks what |
| `fair-fight.js <place 0-3> <ok or weak> <seconds> <co-op 0 or 1>` | How much health normal rooms cost a simple dodging bot, with no healing |
| `roll-spam.js <place 0-3> <spam, walk, hop or dodge> <rooms or boss> <seconds>` | Holding fire and mashing dash, or hopping over one box, must not be a way to win |
| `hiding.js <place 0-3> <tries>` | Standing behind a block is never safe for long: every kind of monster comes round it |
| `screenshots.js [floors]`, `shop-shot.js` | Pictures of real play |

In the browser console, `G._dbg` exposes the game's insides (`newRun`, `startFloor`, `enterRoom`, `step`, `render`, `players`, `run`, `S`, ...).

## Rules for the code

- Each file in `src/` owns one area (see `src/CONTRACT.md`). Every visual module is optional: `core.js` has a plain fallback, so a missing
  or broken module must never stop the game.
- Saved games store item and gun **ids**. Never rename ids (some, such as `gutvine`, no longer match the display name). Change `name` instead.
- `p.overclockT`, `p.oh`, `p.meleeCd`, `p.altCd` and `p.dashT` are read by items. Don't rename them.
- Everything is drawn and synthesised in code; there are no image or sound files. Keep it original. The one exception is `src/title-art.js`: the still parts of the home screen,
  rendered from our own models by `trailer/title_shot.py` and packed by `trailer/title_pack.py`. Don't edit it by hand.
- Every push to a `claude/**` branch builds the .exe on GitHub (Actions → Build Windows exe → NutsBoltz-windows).
