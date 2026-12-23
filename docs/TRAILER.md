# Trailer: full cut done, sharper version rendering

The first complete realistic cut exists (43 seconds, 14 shots, with sound). The owner approved the story and the sound, asked for no static, and wants
smooth transitions between the cameras. It is separate from the game and never ships in it. Sources are in `trailer/` (Blender through Python; `edit.py` puts the film together);
the rendered film is not in the repository.

**What they want**
- **"Michael Bay style"**: low hero angles, a camera that circles and never rests, orange sun against teal shadow, lens flares, huge explosions they don't look back at, slow motion, hard cuts, then sudden silence.
- It looks like a film, not a game: a **3D movie look**, with **no gameplay footage at all**. Fights are shot like movie fights too.
- Dramatic scenes with the robots, played completely straight. The game itself is not a comedy.
- **No voices or dialogue needed** if it is cinematic enough (newest decision). The pictures, the acting and the sound effects tell the story. **Music is allowed** (the owner had dropped it earlier, then allowed it again): original, made for the trailer.
  It must still tell a clear story, and it can be short: about 30 seconds, longer if the story needs it.

**Who is in it**
- **The leads are two brother robots**, ONE and TWO, both guys, made by the same mother. ONE is older by four minutes and never lets it go.
- **The owner picked their looks from the first character sheet: ONE is Drifter** (mint hood and poncho over a dark body) **and TWO is Duelist** (blue, blade ears, long scarf).
  They must look like the game's own models: flat crisp plates, the same proportions, heads and eyes, not rounder or more toy-like.
- **Their mother is Tally**, the old machine who rebuilds them every morning. She is fond of them and very dry (breakfast, wipe your feet, stop hitting your brother).
- Everyone plays it completely straight, as a big family drama. Nobody winks at the camera.
- **No deep narrator.** What the narrator used to say is now short text on a black screen, or Tally talking.

**The story (30 to 45 seconds, no words). One bolt tells it:**

1. Mom's old metal hands turn one last brass bolt into little Drifter's shoulder and tap it twice. Little Duelist watches.
2. Match cut: the same bolt, scratched, on the grown Drifter. The two brothers stand in a storm at sunset.
3. They walk toward us while a tower explodes behind them. The horizon fills with red eyes. They run.
4. The battle, in very short cuts. Duelist jumps in front of a hit meant for his brother.
5. Silence and rain. Duelist lies there with his eyes dark, one part missing. Drifter unscrews Mom's bolt from his own shoulder and gives it to him. Two taps. Nothing. Then his eyes flicker on.
6. Back to back, the camera circles, they charge into the light. NUTS & BOLTZ.
7. Afterwards: a heroic victory pose. A small creak. Drifter's arm falls off.

**No spoilers:** the trailer may show that Tally is their mother. It must not show who the last boss is, what the brothers were made from, or the ending.

**Older spoken script, not used any more** (about 75 seconds. The owner said it can be its own movie: somewhat relevant to the brothers, but above all catchy and entertaining.
A rough read with American voices and sound effects, no music, was made. The owner found earlier test voices too monotone, and did not like a deep narrator.)

| Shot | Who | Line |
|---|---|---|
| Black. One bolt drops on a workbench, bounces, rolls to a stop. An old metal hand picks it up. | Mom | I built you both... from the same box of parts. |
| Two small robots asleep on a shelf, side by side. | Mom | There was one bolt left over. I never found out whose it was. |
| Grown now, walking into a storm, shoulder to shoulder. | One / Two / One | Stay behind me. / You always say that! / And you never do it. |
| A kitchen doorway, warm light behind her. | Mom / Two / Mom | Look after your brother. / Which one of us? / Yes. |
| A ridge. The camera rises: the enemy goes on to the horizon. | Two / One | There's thousands of them. / Then we'd better get started. |
| The battle, shot like a war film. It cuts to silence. One brother is down in the rain, in pieces. | Two / One / Two | No. No, no, no. Get up. Get UP! / If I don't make it... tell Mom I was brave. / Tell her yourself! |
| Mom alone in the dark workshop. She opens a drawer. | Mom | You can break my boys. You can bend them. You can scatter them across the desert. But I kept... the instructions. |
| Eyes light up. Two silhouettes in the smoke. | Two / One | Together? / Together. |
| They run at the camera. Cut to black. | Title | NUTS & BOLTZ |
| Afterwards, very quiet. Two holds up a single bolt. | Two / One | Hey. Is this yours? / No. |
| One's arm falls off. | One | Yes. |

Good spare lines from the story writer: "I had two sons. I have had them four hundred times." / "You'll be back in ten minutes." "Tell her anyway."

**Voices:** made with the free Kokoro voice generator (`kokoro-onnx` on PyPI, model files from its GitHub releases). It has 54 voices in several accents,
and pitch, speed and effects can be changed. Check its licence before release.
