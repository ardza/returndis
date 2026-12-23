# The Cold Shift guns

Asked for by the owner on 2026-12-23. Three guns that turn up from the Cold Shift onward in a loop (`from: 3` on the gun; the loot code reads it).
Each one plays by a rule none of the nine older guns has. All words are the player's words: short and plain. All guns are arm attachments, as before.

| id (never changes) | Name | What it does | Look and color |
|---|---|---|---|
| `riveter` | Rivet Driver | Hold R2 to drive rivets that **stay in** whatever they hit. **Let go and they all go off**, in the order they went in; the more in one target, the harder. A rivet that hits a wall stays there and waits too | A stubby pneumatic hammer with a piston that jumps at every shot; rust orange-brown body, bone white cap. Shots `#ffc9a3`, a short thick peg with a flat head |
| `haulline` | Haul Line | A winch swings a **loaded hook on a cable** in wide arcs in front of you, left to right and back. Hits everything it passes and knocks it about, but only as far as the cable reaches. It swings wider and longer the longer you hold | A cable drum on the forearm that really turns; oil black with worn yellow stripes. Cable and hook `#d9b24a`, hook solid steel |
| `coldsnap` | Cold Snap | A short, wide cone of freezing breath. Targets frost over, slow down, then **freeze solid** for a moment; the next hard hit **cracks** them for extra damage. Bosses and the tough ones are slowed a little and crack, but never stop | A fat coolant bottle with a frosted fan nozzle; pale mint-white with frost. Breath `#d6fff2`: angular ice flakes, never round balls, never thick fog |

Rules for all three:
- About 85 damage a second on one target at Mk I, like the others (`tools/guns.js dps`); each weak somewhere: the Riveter pays out late, the Haul Line has short reach, the Cold Snap shortest of all.
- Aiming works as for all guns: automatic while R2 is held, right stick overrides. Nothing happens without R2 (the rivets go off *because* R2 is let go).
- Heat, dash, alt-fire, Mods and traits work as on other guns. No free ride: holding R2 and dashing about must not win.
- In a fight the screen stays quiet and enemy bullets stay the brightest round things on it. Colors must not be mistaken for danger red or for enemy bullets.
- Co-op: nothing one player's gun does may hurt or slow the partner.
- Traits (upgrades that unlock per gun): two each.
- Sounds `gun_riveter`, `gun_riveter_pop` (arg.i = which one in the row), `gun_haulline` (one per swing), `gun_haulline_hit`, `gun_coldsnap` (kept alive while blowing, like `gun_lumen`), `gun_coldsnap_freeze`, `gun_coldsnap_crack`. The owner's sound rules
  hold: no horns, no hiss, static or noise bed (so the cold breath is a soft low hum with slow movement, not air), no clinking that sounds like wind chimes; metal low, dull and short; ice as a soft dry knock, not glass.
