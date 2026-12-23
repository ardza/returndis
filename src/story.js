/*
 * NUTS & BOLTZ — story.js
 *
 * The goal, in one sentence: beat the three guardians, bring back nine ship parts,
 * and fly the whole town of Tarry out of a Monday that keeps repeating.
 * The heroes are two brothers, the town's salvage robots, call signs ONE and TWO.
 * Their mother is TALLY, the old machine: she built them and rebuilds them every morning in Mom's Workshop.
 * ONE is older by four minutes and never lets it go. Tally is "she"; the Recurrent is "it"
 * until the third win, when everybody finds out who it is.
 *
 * Stage 1 (wins 0-2)  fix the ship      nine parts, three from each guardian
 * Stage 2 (wins 3-5)  bring Mom home     Tally is the one still holding the day shut
 * Stage 3 (wins 6+)   mend more Mondays endless victory laps
 *
 * The Cold Shift (place 3) opens after the first win, between the Glass Expanse and the Undertow. It holds no ship part.
 * A "floor" in this file is the PLACE (0 wreck, 1 glass, 2 undertow, 3 cold shift); floorNoOf() gives the number players see.
 *
 *   G.story.event(name, info)            run events; decides whether anyone talks
 *   G.story.update(dt) / draw(ctx, t)    in-run radio panel, bottom-left
 *   G.story.objective(info)              short current goal (<= 48 characters)
 *   G.story.progress()                   { label, have, need } for Mom's Workshop
 *   G.story.nextLog(floor)               next unread log for a floor, or null
 *   G.story.collect(id) / logCard(ctx, log, a)
 *   G.story.intro, G.story.ending(depth) skippable illustrated scenes
 *   G.story.codex                        archive of found logs and bestiary
 *   G.story.deathLine(info)              one line for the loop-reset screen
 *
 * Progress lives in G.save.story, re-read on every call so save slots can swap it.
 * Every public entry point is guarded: story must never be able to break a run.
 */
(() => {
  'use strict';
  const G = window.G;
  const VW = 960, VH = 640, TAU = Math.PI * 2;
  // Wide screens: scenes and lists keep this 960 layout (core shifts them by G.VX); full-screen fills reach EX() further on each side.
  // In play the screen is G.VW wide.
  const EX = () => Math.max(0, +G.VX || 0), PW = () => +G.VW || VW;

  // ---------------------------------------------------------------- guards / save
  const warned = new Set();
  function warn(err) {
    const k = String((err && err.stack) || err).slice(0, 200);
    if (warned.has(k)) return;
    warned.add(k);
    console.warn('[story]', err);
  }
  function guard(fn, fallback) {
    return function (...a) { try { return fn.apply(this, a); } catch (err) { warn(err); return fallback; } };
  }
  function st() {
    const sv = G.save || (G.save = {});
    let s = sv.story;
    if (!s || typeof s !== 'object') s = sv.story = {};
    if (!s.logs || typeof s.logs !== 'object') s.logs = {};
    if (!s.said || typeof s.said !== 'object') s.said = {};
    if (!s.foes || typeof s.foes !== 'object') s.foes = {};
    if (!s.deaths || typeof s.deaths !== 'object') s.deaths = {};
    if (!Array.isArray(s.learned) || s.learned.length !== 2) s.learned = [{}, {}];
    if (!Array.isArray(s.parts) || s.parts.length !== 3) s.parts = [0, 0, 0];
    return s;
  }
  const persist = () => { try { if (G.writeSave) G.writeSave(); } catch (e) { warn(e); } };
  const wins = () => Math.max(0, Math.floor(Number(G.save && G.save.wins) || 0));
  const sfx = (n) => { try { if (G.sfx) G.sfx(n); } catch (e) { warn(e); } };

  // ---------------------------------------------------------------- goal
  const BOSS = ['Thornmother', 'Leviathan', 'Recurrent', 'Foreman'];
  const PARTS = [
    ['Seed Heart', 'Root Coil', 'Green Lung'],
    ['Star Lens', 'Mirror Sail', 'Sun Rudder'],
    ['Hour Key', 'Quiet Engine', 'Last Bolt'],
  ];
  const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  // The Cold Shift: built (its boss and rooms exist), then open for this save (after the first win).
  const coldOpen = () => !!(G.BOSSES && G.BOSSES[3] && G.rooms && G.rooms.places > 3 && (wins() > 0 || (G.run && G.run.floor === 3)));
  const placeOrder = () => (coldOpen() ? [0, 1, 3, 2] : [0, 1, 2]);
  const floorNoOf = (place) => placeOrder().indexOf(place) + 1 || 1;
  // Every finished loop has beaten all three guardians that hold parts, so wins are a floor for each count.
  function partsOf(f) { return Math.min(3, Math.max(Number(st().parts[f]) || 0, wins())); }
  function haveParts() { return partsOf(0) + partsOf(1) + partsOf(2); }
  const stage = (w) => (w < 3 ? 1 : w < 6 ? 2 : 3);

  function objective(info) {
    info = info || {};
    const f = Math.max(0, Math.min(3, Number(info.floor) || 0));
    const w = info.depth == null ? wins() : Number(info.depth) || 0;
    const s = stage(w);
    if (info.bossDown) {
      if (f === 2) return s === 1 ? 'Last guardian down. Get back to Tarry' : 'Guardian down. Get back to the ship';
      return s === 1 && f < 3 ? 'Part secured. Take the way down' : 'Way is clear. Keep going down';
    }
    if (s === 1) {
      if (f === 3) return 'No parts on this floor. Get past the Foreman';
      const n = partsOf(f);
      return n < 3 ? `Take the ${PARTS[f][n]} from the ${BOSS[f]}` : `Get past the ${BOSS[f]} and keep going`;
    }
    if (s === 2) return f === 2 ? 'Beat the Recurrent. Bring Mom home' : `Go back for Mom. Get past the ${BOSS[f]}`;
    return f === 2 ? 'Beat the Recurrent. Fix this Monday' : `Another Monday to fix. Beat the ${BOSS[f]}`;
  }
  function progress() {
    const w = wins(), s = stage(w);
    if (s === 1) return { label: 'Fix the ship: parts recovered', have: haveParts(), need: 9 };
    if (s === 2) return { label: 'Bring Mom home: rings opened', have: w - 3, need: 3 };
    const n = w - 6;
    return { label: 'Mondays fixed so far: ' + n, have: n % 5, need: 5 };
  }

  // ---------------------------------------------------------------- cast
  // each brother wears what that player picked in the Robot Locker; in solo play Two never copies One's color
  const lookOf = (i) => {
    const k = (Array.isArray(G.save && G.save.looks) ? G.save.looks : [])[i], int = (v, d) => (Number.isInteger(v) && v >= 0 ? v : d);
    const l = { head: int(k && k.head, i), body: int(k && k.body, i), color: int(k && k.color, i) };
    const n = (G.art && G.art.LOOKS && G.art.LOOKS.color || []).length;
    if (i && n > 1 && l.color === lookOf(0).color) l.color = (l.color + 1) % n;
    return l;
  };
  const heroCol = (i) => {
    const pick = ((G.art && G.art.LOOKS && G.art.LOOKS.color) || [])[lookOf(i).color];
    if (pick && typeof pick.ui === 'string' && pick.ui[0] === '#') return pick.ui;
    const p = G.players && G.players[i];
    return (p && typeof p.color === 'string' && p.color[0] === '#' && p.color) || (i ? '#9dff7a' : '#7ff7ff');
  };
  const CAST = {
    ODILE: { name: 'ODILE', sub: 'WINCH', col: () => '#ffb562' },
    ONE: { name: 'ONE', sub: 'LINE 1', col: () => heroCol(0) },
    TWO: { name: 'TWO', sub: 'LINE 2', col: () => heroCol(1) },
    TALLY: { name: 'TALLY', sub: 'WORKSHOP', col: () => '#a9b8ff' },
    GARDEN: { name: 'THE GARDEN', sub: 'UNKNOWN SOURCE', col: () => '#ff7ab8' },
    MIRROR: { name: 'THE MIRRORS', sub: 'UNKNOWN SOURCE', col: () => '#ffc35a' },
    FOREMAN: { name: 'THE FOREMAN', sub: 'WORKS OFFICE', col: () => '#dfe3d8' },
    REC: { name: '???', sub: 'BELOW YOU', col: () => '#c77dff' },
    MAN: { name: '', sub: '', col: () => '#e8d3b0' },
    WOMAN: { name: '', sub: '', col: () => '#8fe3b4' },
    NOTE: { name: '', sub: '', col: () => '#fff1b8' },
  };
  const cast = (id) => {
    const c = CAST[id] || CAST.TALLY;
    return { name: id === 'REC' && wins() >= 3 ? 'TALLY, BELOW' : c.name, sub: c.sub, col: c.col(), id };
  };

  // ---------------------------------------------------------------- radio lines
  // [who, text] pairs, played in order. c = condition, r = may repeat once everything new is used up.
  const solo = (c) => !c.coop, coop = (c) => c.coop;
  const L = (c, ...d) => ({ c, d });
  const R = (c, ...d) => ({ c, d, r: 1 });
  const LINES = {
    loop_start: [
      L((c) => c.four && c.depth >= 1, ['ODILE', "The water's lower than it was. There's a deck showing under the glass, and somebody left the lights on."]),
      L((c) => c.loop === 1 && !c.coop, ['ODILE', "Rope's good. Your brother's up here on the radio with me. Get the parts, and stay out of the flowers."]),
      L((c) => c.loop === 1 && c.coop, ['ODILE', "Line One, Line Two, both clipped on. Before you two start arguing about who's in charge, it's me."]),
      L((c) => c.loop === 2, ['TALLY', 'Welcome back, dear. It is Monday again. I found nearly all of your screws. Wipe your feet.']),
      L((c) => c.loop >= 3, ['ONE', "I'm the oldest. I'm in charge."], ['TWO', 'By four minutes!'], ['ONE', 'Four minutes is a lot. Move.']),
      L((c) => c.loop >= 4 && c.depth < 1, ['ODILE', 'Monday. Same eggs, same weather, same 6:12. Nine parts and we get out of here.']),
      L((c) => c.loop >= 4 && c.depth < 1, ['TALLY', 'Vestige is the part you get to keep. Bring it to my workshop and I will put it to use.']),
      L((c) => c.loop >= 5 && c.depth < 1, ['TWO', 'So I told Harlan about the loop, and he was great about it! He had all these questions, and...'], ['ODILE', 'And?'], ['TWO', 'And then it was 6:12.']),
      L((c) => c.loop >= 5, ['TWO', "Mom asked who lost her good wrench. Don't worry, I covered for you."], ['ONE', 'I gave it to you.'], ['TWO', 'Oh. Oh no.']),
      L((c) => c.loop >= 6, ['TALLY', 'You lean left when you dodge. The things down there have noticed.']),
      L((c) => c.loop >= 7 && c.depth < 3, ['ONE', 'Where did you learn to swim?'], ['TWO', 'The quarry. My brother pushed me in.'], ['ONE', "I'm your brother."], ['TWO', '...Did you push me in a quarry?']),
      L((c) => c.loop >= 8 && c.coop, ['TALLY', 'Somebody came home with a dent shaped like an elbow. Stop hitting your brother.'], ['TWO', 'Which one of us?'], ['TALLY', 'Yes.']),
      L((c) => c.loop >= 8 && !c.coop, ['TWO', 'I could do this with my eyes off. Mom, tell him I could do this with my eyes off.'], ['TALLY', 'Then you may do the dishes, dear.']),
      L((c) => c.depth === 1, ['ODILE', "It's Tuesday. A real one. It rained, and the whole town stood in it. Go get us a Wednesday."]),
      L((c) => c.depth === 2, ['ODILE', '{Have} parts out of nine. The town is packing. I told Harlan one bag.']),
      L((c) => c.depth === 2, ['TWO', "So we fix the ship, and it gets a hundred years old, and we find it, and we fix it? Can that be right?"]),
      L((c) => c.depth === 3, ['ODILE', "Ship's parked right above you, engine running. Get her and get back."]),
      L((c) => c.depth >= 3 && c.depth < 6, ['TALLY', 'Odile told me what happens to me. I asked if everybody got out. She said yes.']),
      L((c) => c.depth >= 3 && c.depth < 6, ['ONE', "We're going down to get you, Mom."], ['TALLY', 'I am right here, dear.'], ['ONE', 'The other you.'], ['TALLY', 'Oh. Then take her a blanket.']),
      L((c) => c.depth >= 4 && c.depth < 6, ['ODILE', 'Harlan started a choir up here. Hurry up.']),
      L((c) => c.depth >= 6, ['TALLY', 'A new Monday and the same hole. The people in this town have not met us yet.']),
      L((c) => c.depth >= 6, ['ODILE', "Another town, another me. Be nice to her. She's had a long day."]),
      R((c) => c.loop > 3, ['ODILE', 'Both ropes are good. Down you go.']),
      R((c) => c.loop > 3, ['TALLY', 'Loop {loop}. I have tightened everything.']),
      R((c) => c.loop > 3 && !c.coop, ['TWO', "I'll be on the radio. I mean, I'm always on the radio. But I'm here!"]),
      R((c) => c.loop > 3 && c.coop, ['TWO', 'Can I pick the door this time? You always pick the door.']),
      R((c) => c.loop > 3, ['ODILE', 'Clip on. Check your knots. Go.']),
    ],
    floor0: [
      R((c) => c.loop > 2, ['TALLY', 'You are on the garden deck. Please do not eat anything.']),
      L((c) => c.loop > 3, ['TWO', "Did you see the lockers? They're all empty, and the floor's been swept. Who sweeps before they crash?"]),
      R((c) => c.loop > 2, ['ODILE', 'Garden deck. Watch the flowers.']),
    ],
    floor1: [
      L(null, ['ONE', "Odile. There's a sun down here."], ['ODILE', 'Then stay in the shade. Next part is under all that glass.']),
      L(null, ['TWO', "Three hills, and the middle one's got a notch in it. I know those hills. How do I know those hills?"]),
      L((c) => c.depth === 2, ['ODILE', "That glass is where we take off from. Don't scratch it."]),
      R(null, ['TALLY', 'The glass is thirty feet thick. You will not fall through.']),
      R(null, ['ODILE', 'Glass deck. Bright out there. Keep moving.']),
    ],
    floor2: [
      L(null, ['TWO', "That's the end of the rope, Odile. There's, uh, there's more hole."], ['ODILE', "I'll tie on another one. Last guardian's down there."]),
      L((c) => c.depth < 3, ['ONE', 'Marks all over this wall. In fives.'], ['TWO', 'Is somebody counting us?']),
      L((c) => c.depth >= 3 && c.depth < 6, ['TALLY', 'Say hello to me for me.']),
      R(null, ['TALLY', 'I do not have a time for where you are. It is very late.']),
    ],
    floor3: [      // the Cold Shift; the first line also teaches the presses
      L(null, ['TWO', "It's snowing. Odile, it's snowing, and we're indoors, so how is it, where's it coming from?"], ['ODILE', 'The roof fell in. Stay off the marked squares. Something in there is still stamping.']),
      L(null, ['ONE', 'The belts are all running.'], ['TALLY', 'It is a repair hall. It ran out of ship, so the machines have been repairing each other.']),
      L((c) => c.depth < 3, ['ONE', "There's a job sheet on the wall. One ship, nine parts missing."], ['ODILE', "Huh. That's my list."]),
      L((c) => c.depth >= 3 && c.depth < 6, ['ODILE', "Your mother's one floor down. Don't let that crane give you a job."]),
      L((c) => c.depth >= 6, ['ODILE', "Different Monday, same crane. Don't sign anything."]),
      L((c) => c.coop, ['TWO', 'Can I make one snowball?'], ['ONE', 'No.'], ['TWO', 'I already made it.']),
      R(null, ['TALLY', 'It is nine below in there. I gave you the winter oil.']),
      R(null, ['ODILE', 'Repair hall. Stay off the marked squares.']),
      R(null, ['TALLY', 'If a belt is going your way, use it.']),
    ],
    room_treasure: [
      L(null, ['TALLY', 'The ship is full of spare mods. That one has no catch, so take it.']),
      L((c) => c.loop > 2, ['TWO', 'Ooh. Presents.'], ['ONE', 'Oldest first.']),
      R((c) => c.loop > 3, ['ODILE', 'Spare parts. Take what fits.']),
      R((c) => c.loop > 3, ['TWO', "Is that for us? That's for us, right?"]),
    ],
    room_shop: [
      L(null, ['TALLY', 'Spend your echoes at the Mod Shop. They do not come home with you.']),
      L(coop, ['TWO', 'Can I borrow some echoes?'], ['ONE', 'No.'], ['TWO', "I'm telling Mom."], ['TALLY', 'I heard. No.']),
      R((c) => c.loop > 3, ['ODILE', 'Mod Shop. Spend it or lose it.']),
      R((c) => c.loop > 3, ['TWO', 'What are we getting? Can we get the big one?']),
      R((c) => c.loop > 3, ['TALLY', 'If you are hurt, buy the Integrity Cell first.']),
    ],
    room_graft: [
      L(null, ['ODILE', "Glitched mods. Strong, and there's something wrong with every one. Read the label."]),
      R((c) => c.loop > 3, ['TALLY', 'Glitched mods. Read both halves of the label.']),
      R((c) => c.loop > 3, ['ODILE', 'Strong stuff, with a catch. Your call.']),
    ],
    room_malign: [
      L(null, ['TALLY', 'These work very well and may also break something in you. I thought you should have both facts.']),
      L((c) => c.loop > 2, ['TWO', "It's red and it's humming. I think we should touch it."], ['ONE', 'You said that about the toaster.']),
      R((c) => c.loop > 3, ['TALLY', 'That one may give you a Fault. Decide before you touch it.']),
      R((c) => c.loop > 3, ['ODILE', 'Red light means it bites. Up to you.']),
    ],
    boss_intro0: [
      L(null, ['GARDEN', 'LUNCH IS SERVED. SIT DOWN.']),
      L(null, ['TALLY', "That is the ship's kitchen garden. I told it you are robots. It says you look thin."]),
      L((c) => c.depth >= 1, ['ODILE', 'It grew back. It does that. Same plan as last time.']),
      R((c) => c.loop > 2, ['GARDEN', 'YOU LEFT WITHOUT FINISHING. SIT DOWN.']),
      R((c) => c.loop > 2, ['GARDEN', 'THERE IS PLENTY FOR EVERYBODY.']),
    ],
    boss_intro1: [
      L(null, ['TWO', 'It swims! It swims through the glass! Did everybody know it swims?']),
      L(null, ['TALLY', 'That is a mirror field. It was told to chase light, and you are covered in lights.']),
      L((c) => c.depth >= 1, ['ODILE', "Rafi hasn't built that thing yet. I told him to put a switch on it."]),
      R((c) => c.loop > 2, ['MIRROR', 'LIGHT. FOUND LIGHT.']),
    ],
    boss_intro2: [
      L((c) => c.depth < 3, ['REC', 'Four hundred and four. Four hundred and five. Four hundred and... who is there?']),
      L((c) => c.depth < 3, ['REC', 'You are late. Wipe your feet.'], ['TWO', 'Did it just tell us to wipe our feet?']),
      L((c) => c.depth < 3, ['REC', 'You again. Left foot first. Same as last time.']),
      L((c) => c.depth >= 3 && c.depth < 6, ['REC', 'Please do not make me drop them. I was told to hold.']),
      L((c) => c.depth === 4 || c.depth === 5, ['REC', 'I know you two. I made you. One of you was four minutes early.']),
      R((c) => c.depth >= 6, ['REC', 'Is it you? Is it time?']),
      R((c) => c.depth >= 6, ['REC', 'Did Odile send you? She has to tell me herself.']),
      R((c) => c.depth < 6, ['REC', 'You may not have the day. I am still using it.']),
      R((c) => c.depth < 6, ['REC', 'Stay back, please. You will make me lose count.']),
    ],
    boss_intro3: [
      L((c) => c.depth < 3, ['FOREMAN', 'WHO IS FIXING THE SHIP?'], ['ONE', 'We are.'], ['FOREMAN', 'THEN YOU WORK HERE.']),
      L((c) => c.depth >= 3, ['FOREMAN', 'WHERE IS THE SHIP?'], ['ONE', 'It left. It flew.'], ['FOREMAN', 'IT DID NOT SIGN OUT.']),
      L(null, ['TALLY', 'That is the works boss. He was told that the shift ends when the ship is fixed.']),
      R(null, ['FOREMAN', 'YOUR BREAK IS OVER.']),
      R(null, ['FOREMAN', 'YOU LEFT WITHOUT CLOCKING OUT.']),
    ],
    boss_phase0: [
      R(null, ['GARDEN', 'EAT YOUR GREENS.']),
      L(null, ['GARDEN', 'SECOND COURSE.']),
      R(null, ['GARDEN', 'YOU HAVE NOT TOUCHED YOUR PLATE.']),
    ],
    boss_phase1: [
      R(null, ['TWO', "It's turning over! Stay off the bright side!"]),
      R(null, ['MIRROR', 'BRIGHTER. BRIGHTER.']),
      R(null, ['ODILE', "It's speeding up. Don't stop moving."]),
    ],
    boss_phase2: [
      L(null, ['REC', 'I was told to hold. I am holding.']),
      L(null, ['REC', 'If I let go, they fall.']),
      L((c) => c.depth >= 3 && c.depth < 6, ['REC', 'Is Odile well? Do not tell me. I am working.']),
      L((c) => c.depth >= 3 && c.depth < 6, ['REC', 'Have you boys had breakfast? Answer quickly. I am holding something.']),
      R(null, ['REC', 'One more minute.']),
      R(null, ['REC', 'I will not put it down.']),
    ],
    boss_phase3: [
      R(null, ['FOREMAN', 'WE ARE BEHIND SCHEDULE.']),
      L(null, ['TWO', "Can we quit? How do we quit?"]),
      R(null, ['FOREMAN', 'OVERTIME.']),
      R(null, ['TALLY', 'When he turns on the magnet, look for the gap and stand in it.']),
    ],
    boss_down0: [
      L(null, ['ODILE', "That's one guardian. There's a hatch under the roots. Next part's at the bottom of it."]),
      L(null, ['TWO', "Odile, there's a table down here, and it's all set. It's set for, hang on, 406. That's Tarry. That's exactly Tarry."], ['ODILE', 'Keep moving.']),
      R(null, ['TALLY', 'It has stopped serving. You may go down.']),
      R(null, ['ODILE', "One down. Hatch is open."]),
    ],
    boss_down1: [
      L(null, ['TWO', 'The sun went out! It just, like somebody found the switch!'], ['ODILE', 'Two down. {togo} Check your knots.']),
      R((c) => !c.four, ['TALLY', 'The mirrors are off. It will be dark from here.']),
      R((c) => c.four, ['TALLY', 'The mirrors are off. It gets cold from here.']),
      R(null, ['ODILE', 'Two down. {togo}']),
    ],
    boss_down2: [
      R((c) => c.depth < 3, ['ODILE', "You did it. Hold on tight. We're pulling you up."]),
      R((c) => c.depth < 3, ['ODILE', "That's the last one. Hold on to the rope."]),
      R((c) => c.depth >= 3 && c.depth < 6, ['REC', 'Oh. That is a little lighter. Thank you, boys.']),
      R((c) => c.depth >= 6, ['TALLY', 'That is one more of me who can rest. Hold on, I am pulling you up.']),
    ],
    boss_down3: [
      L(null, ['FOREMAN', 'IS IT DONE?'], ['ODILE', "It's done. Go home."], ['FOREMAN', 'GOOD. I WILL JUST SWEEP UP.']),
      L(null, ['TALLY', 'He asked me whether you did good work. I said yes.']),
      R(null, ['ODILE', 'Three down. One left.']),
      R(null, ['TALLY', 'He has clocked out. You may go down.']),
    ],
    first_kill: [
      L((c) => c.loop === 1, ['TALLY', 'Those gold bits are echoes, which are loose seconds. Pick them up. The Mod Shop takes them.']),
      L((c) => c.loop > 1 && c.coop, ['ONE', 'That one was mine.'], ['TWO', "Are we counting? I didn't know we were counting. What's the score?"], ['ONE', 'One to nothing.']),
      L((c) => c.loop > 1, ['TALLY', 'It will be back tomorrow. So will you.']),
      R((c) => c.loop > 1, ['ODILE', "That's one."]),
      R((c) => c.loop > 3, ['TWO', 'Got one! Did you see that?']),
    ],
    low_hp: [
      R(solo, ['TWO', 'Slow down, slow down! If you break, I have to tell Mom.']),
      R(coop, ['ODILE', "{who}'s in trouble. Go stand in front of your brother."]),
      R(null, ['ODILE', "You're leaking oil. Back off."]),
      R(null, ['TALLY', 'You cannot take much more. Look for an Integrity Cell.']),
      R(solo, ['TWO', "That's a lot of smoke. Is that, are you supposed to smoke?"]),
      R(coop, ['ONE', 'Get behind me.']),
    ],
    ally_down: [
      L(null, ['TALLY', 'I have your brother\'s spare parts here. Hold on to him.']),
      R(null, ['ODILE', 'Brother down. Go get him.']),
      R(null, ['TALLY', 'Stay beside your brother. I need a few seconds.']),
      R(null, ['ODILE', 'Nobody gets left down there. Move.']),
    ],
    ally_revived: [
      L(null, ['TWO', 'I had it under control.'], ['ONE', 'You were lying down.']),
      L(null, ['ONE', "Don't tell Mom."], ['TALLY', 'This is an open channel, dear.']),
      R(null, ['TALLY', 'He is up. Good.']),
      R(null, ['ODILE', 'Two on the rope. Good.']),
    ],
    graft: [
      L(null, ['TALLY', 'That mod has been in the black water. It is strong, and something in it is wrong.']),
      R(null, ['ODILE', "That one's glitched. Keep an eye on it."]),
      R(null, ['TWO', 'Does it feel weird? It looks like it feels weird.']),
    ],
    fault: [
      L(null, ['TALLY', 'You have a Fault. I built you on a workbench with a butter knife, so I am not surprised.']),
      R(null, ['ODILE', "That's a Fault. Keep busy and it clears."]),
      R(null, ['TALLY', 'A Fault. It is temporary, dear.']),
    ],
    log_first: [L(null, ['TALLY', "You found somebody's notes. I will keep them in the Archive, up in my workshop."])],
    log_half: [L(null, ['ODILE', "You're reading all of those? Fine. Then we should talk. After."])],
    log_all: [L(null, ['TALLY', 'That is every note there is. I have read them again, in order. Thank you, boys.'])],
  };
  const hash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); };
  for (const k in LINES) for (const e of LINES[k]) e.id = hash(k + e.d[0][1]);

  // ---------------------------------------------------------------- logs
  const LOGS = [
    // Floor 1 — The Verdant Wreck
    { id: 'v1', f: 0, title: 'Rule One', speaker: 'Odile Penn, winch boss', face: 'ODILE',
      text: "New hands, read this. Two ropes go down the shaft. You clip to one, your partner clips to the other. Nobody goes down alone. The wreck is a hundred years old and still growing. Don't eat anything. If a flower turns to look at you, leave the room. Dinner is at seven. We haven't made it to seven in a while." },
    { id: 'v2', f: 0, title: 'Swept Floor', speaker: 'Harlan Voss, salvage crew', face: 'MAN',
      text: "Thirty years I've worked wrecks. River barges, a grain train, one time a circus boat, remind me to tell you about that. People leave a wreck in a hurry. They leave boots. They leave teeth! That big hull has four hundred bunks, all made up neat, and not one sock. Somebody mopped. They mopped, and then they crashed it. I've never been so insulted by a boat." },
    { id: 'v3', f: 0, title: 'Lunch', speaker: 'Ines Quill, plant doctor', face: 'WOMAN',
      text: "The ship's garden deck was built to feed a crowd, and it was never told to stop. It still grows 406 lunches a day. I counted twice, and then a third time because I was enjoying it. When no one comes to eat, the lunches get up and go looking. So the Sporelings are, technically, lunch. I've asked the crew to stop saying that." },
    { id: 'v4', f: 0, title: 'Notice to Residents', speaker: 'Mayor Sol Addy', face: 'MAN',
      text: "NOTICE. The clock in the square stopped at 6:12 last evening. Mrs. Penn has been instructed to repair it. Until then, residents shall estimate. The mother of the two robots shall also prevent them from leaving oil upon the chapel steps. By order, Mayor Sol Addy.\n\nTALLY, added below: he has posted this notice 31 times. It is a good notice. I have spoken to the boys." },
    { id: 'v5', f: 0, title: 'Hold That', speaker: 'Odile Penn, winch boss', face: 'ODILE',
      text: "Found an old machine at the back of the wreck. Bolted down, still warm. I said hello and she woke up. Asked what she did. \"I hold things,\" she said. That was spring. Monday the black water came up, with the whole town standing there and about a minute left. I pointed at the clock and said: hold that. I didn't think she could." },
    { id: 'v6', f: 0, title: 'The Stamp', speaker: 'Harlan Voss, salvage crew', face: 'MAN',
      text: "Every patched plate on that ship has a stamp on it. Three lines and a half circle. Now, I know stamps, my uncle sold fake silver. I showed a rubbing around at lunch, and Penn went the color of milk and said it's a common stamp. Common! It's painted over her own workshop door! She opened that shop in the spring. Those plates are a hundred years old. I can do the math. I don't care for it." },
    { id: 'v7', f: 0, title: 'What Vestige Is', speaker: 'Tally, old machine', face: 'TALLY',
      text: "People waste time. I mean that kindly. Five minutes looking for keys. Ten minutes at a window. They do not miss it, so I collect it, and that is vestige. It stays put when the day goes back. I did ask permission. Mrs. Voss said, \"Take it, honey, I was only waiting for the kettle.\" Then I asked if I could have the kettle." },
    { id: 'v8', f: 0, gate: 1, title: 'Taped Inside a Cupboard', speaker: 'Not signed', face: 'NOTE',
      text: "To whoever opens this. Sorry about the landing. The ship flies herself, but she never learned to park. Everything you need is on board: the hull, the mods, the seeds, and the machine in the back. Say hello and she'll wake up. Please be nice to her. She waited a long time for us. There are plums here. Come and see." },
    // Floor 2 — The Glass Expanse
    { id: 'g1', f: 1, title: "There's a Sun Down Here", speaker: 'Harlan Voss, salvage crew', face: 'MAN',
      text: "So I go down thirty-six hundred feet, which at my age, with this knee, and there's a sun. It burned the back of my neck. I've seen a two-headed calf, and I've seen my brother-in-law pay for lunch, and I'm telling you there is a sun down that hole. We had a crew meeting. Motion to go home and send the robots next time: carried, nine to nothing." },
    { id: 'g2', f: 1, title: 'Not a Crater', speaker: 'Ines Quill, plant doctor', face: 'WOMAN',
      text: "The sand melted in one flash, hotter than any furnace, pointing straight down. The glass is thirty feet thick in the middle, a quarter inch at the edge, and a perfect circle. I measured it four times. I have to cross out \"crater\" in eleven places, because the heat came from something taking off. Something the size of a town. I haven't slept. I'm fine." },
    { id: 'g3', f: 1, title: 'Postcard', speaker: 'Two, second line', face: 'TWO',
      text: "Okay, so I stopped to charge on a ridge. Three hills, and the middle one has a notch in it. And I'm thinking, I know this, where do I know this? It's the view from the chapel steps! Odile has it on a postcard over the winch! Same hills, same notch. So where's the chapel? Where's, I mean, where is everybody?" },
    { id: 'g4', f: 1, title: 'Down Is Later', speaker: 'Odile Penn, winch boss', face: 'ODILE',
      text: "Fine. Here it is. Every rung you climb down is later. The wreck is now. The glass is next year, or close. The dark water at the bottom is so late there's no one left to ask. I didn't tell you. I figured you'd stop going. You found out and you went anyway. So. That's all." },
    { id: 'g5', f: 1, title: 'It Ripples', speaker: 'Rafi Oye, engineer', face: 'MAN',
      text: "The mirror field is DONE! Nine thousand panes, all pointing at one spot, to give the ship one giant shove! The kids call it the Leviathan because of how it ripples, and honestly, great name! I gave it one instruction: chase the light and don't stop. Somebody should switch it off after we leave. I would, but I just had an idea about the toilets!" },
    { id: 'g6', f: 1, title: 'No Receipt', speaker: 'Tally, old machine', face: 'TALLY',
      text: "Two asked me who ordered him. He had heard that robots are ordered. I checked the town books. Winches ordered: one. Robots ordered: none. There is no receipt. He looked worried, so I told him the truth. Nobody ordered you, dear. I wanted you. Then he asked what I made him out of. Odile said not to bring that up right before a dive." },
    { id: 'g7', f: 1, title: 'Chapel Roof', speaker: 'One, first line', face: 'ONE',
      text: "When I was nine I fell off the chapel roof into the mayor's roses. I tell that story well. Today Harlan told it. Same roof. Same roses. He has the scar on his chin. I laughed along. Then I checked some facts. I'm a robot. I was never nine. I told my brother, and he said he's the one who fell off. We are not discussing it further." },
    { id: 'g8', f: 1, gate: 1, title: 'Crowd Noise', speaker: 'Ines Quill, plant doctor', face: 'WOMAN',
      text: "The glass holds sound. Tap it and it plays back. About four hundred people, counting down from ten, up to two seconds out of time. Somebody giggles at six. Somebody yells that they left the stove on, and everybody yells back that it doesn't matter. Then a roar, for eleven seconds, and then just glass. They weren't screaming. I want that written down. They were cheering." },
    // Floor 3 — The Undertow
    { id: 'u1', f: 2, title: 'Do Not Paddle', speaker: 'Ines Quill, plant doctor', face: 'WOMAN',
      text: "I should stop calling it water, because it doesn't make you wet. I left a wrench in it for 60 seconds and got back a handful of rust. I left a mod in it and got it back glitched: exactly twice as strong, and wrong somewhere. My best guess is old time, every hour that ever ran down the shaft. This is the best week of my life. No one is to wade in it. Harlan." },
    { id: 'u2', f: 2, title: 'The Winch Song', speaker: 'Two, second line', face: 'TWO',
      text: "The little lights down here copy you! I waved, and one waved. I hummed the winch song, and one hummed it back, kind of late, which, cute. But then it did the next verse, and I hadn't done the next verse yet. So I don't think they're animals? I think they're what's left when the same evening goes by too many times. I stopped humming." },
    { id: 'u3', f: 2, title: 'Marks on the Wall', speaker: 'One, first line', face: 'ONE',
      text: "Somebody is keeping count on the wall. Small marks, in fives. I walked along them for an hour and never reached the first one. The old ones are almost worn away. The newest is still sharp. One mark for every time we came down. Today's is already there. I hadn't told anyone we were coming." },
    { id: 'u4', f: 2, title: 'Why Two', speaker: 'Odile Penn, winch boss', face: 'ODILE',
      text: "You asked why it takes two of you. Anybody alone goes back to what worked last time. Same door, same foot. The thing at the bottom has seen all of it. Brothers argue. You change the plan halfway down to win a bet. I can't guess what you'll do next, so it can't either. That's the whole plan. Sorry." },
    { id: 'u5', f: 2, title: 'What It Says', speaker: 'One, first line', face: 'ONE',
      text: "I got close enough to hear it. I expected threats. It was counting. \"Four hundred and four. Four hundred and five. Four hundred and six.\" Then it lost its place and started over. I know that voice. It told me to wipe my feet this morning. I haven't told my brother. I'm the oldest. I'll handle it." },
    { id: 'u6', f: 2, title: 'If Nobody Says Stop', speaker: 'Tally, old machine', face: 'TALLY',
      text: "One asked me what I would do if I was never told to stop. I said I would carry on. Somebody gave me something to hold, and I cannot put it down just because they have left the room. One did not say anything for a while. Then he hugged my cabinet. I have logged it as a stuck arm." },
    { id: 'u7', f: 2, gate: 1, title: 'A Kettle, a Bicycle, Half a Piano', speaker: 'Tally, old machine', face: 'TALLY',
      text: "On the first night we needed somebody to go down the shaft, and the town had no one to spare. So I asked each person for one spare part and one good minute. I was given a kettle, a bicycle, half a piano, and the time Harlan fell off the chapel. It was too much for one boy, so I built two, four minutes apart. They began arguing at once. That is how I knew they both worked." },
    { id: 'u8', f: 2, gate: 1, title: 'The List', speaker: 'Odile Penn, winch boss', face: 'ODILE',
      text: "Patch the hull, done. Fuel, done. Find Harlan, done, twice. Bring Tally. She won't come. Says somebody has to hold the door until we're all through, and she's the one with the grip. Asked what I tell the boys. \"Tell them breakfast is in the oven,\" she said. I said we'd come back for her. She said, \"I am good at waiting.\" One thing left on the list. Go back for Tally." },
    // The Cold Shift (place 3). Added last so that the older notes keep their numbers.
    { id: 'c1', f: 3, title: 'House Rules', speaker: 'Odile Penn, winch boss', face: 'ODILE',
      text: "The water dropped and left us a repair hall. Rules. The presses drop on a beat. Count it out loud, I don't care how it sounds. Don't stand on a belt to think. If something in there hands you a broom, put it down. Rafi kept his. He swept for six hours, and now he wants me to come and look at the floor." },
    { id: 'c2', f: 3, title: 'Back in Ten Minutes', speaker: 'Harlan Voss, salvage crew', face: 'MAN',
      text: "There's a break room. I found it by the smell of coffee, which was frozen solid, but I've got a nose, ask anybody. Forty-one coat hooks, and a sign on the door: BACK IN TEN MINUTES. Now, my own record for a ten-minute break is four hours. There was a horse involved. But I came back! And I'd have put the lid on the coffee." },
    { id: 'c3', f: 3, title: 'Fourteen Donors', speaker: 'Ines Quill, plant doctor', face: 'WOMAN',
      text: "Harlan says these machines are broken. Each one has been repaired about two hundred times! The hall ran out of ship, so they started on each other, with whatever was nearest. I opened up a small one and found parts from 14 different machines and a soup ladle. It walks on four legs because there were four of something. As engineering it's dreadful. I drew it from six sides. I'm going back for the ladle." },
    { id: 'c4', f: 3, title: 'Job Sheet', speaker: 'The Foreman, stamped in tin', face: 'FOREMAN',
      text: "SHIFT 1. ONE SHIP, NINE PARTS MISSING. SENT FOR PARTS.\nSHIFT 2. NO PARTS. SWEPT.\nSHIFT 800. NO PARTS. SWEPT.\nSHIFT 9,116. ROOF CAME DOWN. SWEPT UP THE ROOF.\nSHIFT 9,117. SNOW. SWEPT. MORE SNOW.\nSHIFT 9,118. CREW ASKED WHEN THE SHIFT ENDS. TOLD THEM WHEN THE JOB IS DONE. CREW IS NOW ONE BELT." },
    { id: 'c5', f: 3, title: 'Suggestion Box', speaker: 'Rafi Oye, engineer', face: 'MAN',
      text: "They have a SUGGESTION BOX! I put in eleven! One, heaters. Two, a belt that goes back the other way. Nine is a hat for the crane, and I did a drawing! I came back after lunch and every single one was stamped RECEIVED! Odile says the press stamps everything, and it got my sandwich too. Okay, but eleven! In one lunch! The mayor still hasn't answered me about the toilets!" },
    { id: 'c6', f: 3, title: 'Notice Regarding Snow', speaker: 'Mayor Sol Addy', face: 'MAN',
      text: "NOTICE. Snow has been observed coming up out of the hole. Snow is not scheduled. It shall go back down. Residents shall not build figures of it upon the chapel steps, and shall in particular not build the Mayor. This notice is posted at both ends of the hole. By order, Mayor Sol Addy.\n\nTALLY, added below: the boys have apologized. It was a good likeness." },
    { id: 'c7', f: 3, title: 'The Next Foreman', speaker: 'Tally, old machine', face: 'TALLY',
      text: "I called the works boss on the radio. He is a crane. I asked who is allowed to send him home. He said the next foreman, when the next foreman comes. I asked who sends for the next foreman. He said that is the next foreman's job. I could hear him sweeping while we talked, so I said it sounded very clean. He asked if I was looking for work." },
    { id: 'c8', f: 3, gate: 2, title: 'Time Cards', speaker: 'One, first line', face: 'ONE',
      text: "There's a rack of time cards by the door. Forty-one of them, and I know every name. Quill. Oye. The mayor has a card with no hours on it. The last one is Voss. He clocked out for a ten-minute break and never clocked back in. I took it up to Harlan. He read it twice and said it doesn't sound like him. My brother had to leave the room." },
  ];
  const LOG_BY_ID = {};
  LOGS.forEach((l, i) => { l.n = i + 1; LOG_BY_ID[l.id] = l; });
  const logsNow = () => (coldOpen() ? LOGS : LOGS.filter((l) => l.f < 3 || st().logs[l.id]));      // notes nobody can reach yet are not counted
  const pub = (l) => ({ id: l.id, title: l.title, speaker: l.speaker, text: l.text });

  let offerRun = null, offered = new Set();
  function nextLog(floor) {
    const s = st(), f = Number(floor) || 0;
    if (G.run !== offerRun) { offerRun = G.run; offered = new Set(); }
    for (const l of LOGS) {
      if (l.f !== f || s.logs[l.id] || offered.has(l.id)) continue;
      if (l.gate && wins() < l.gate) continue;
      if (G.run) offered.add(l.id);
      return pub(l);
    }
    return null;
  }
  function collect(id) {
    const s = st();
    if (!LOG_BY_ID[id] || s.logs[id]) return;
    s.logs[id] = 1;
    persist();
    const n = LOGS.filter((l) => s.logs[l.id]).length;
    if (n === 1) say('log_first', {}, { gap: 0 });
    else if (n === 12) say('log_half', {}, { gap: 0 });
    else if (n === logsNow().length) say('log_all', {}, { gap: 0 });
  }

  // ---------------------------------------------------------------- bestiary
  const FOES = [
    { id: 'sporeling', text: "This is lunch. The garden grows one for everybody in Tarry, and they go looking for whoever has not eaten. It fires three seeds at a time. Step between them." },
    { id: 'thornspire', text: "The garden fence. It spins, and its thorns fill the room in a spiral. Walk around with the spiral, and deal with it before anything else joins in." },
    { id: 'bloomer', text: "A dinner bell that has learned to explode. It swells up right before it pops. Keep back, and go through a gap in the ring." },
    { id: 'lunger', text: "The garden's idea of a waiter. It draws a line where it is about to go, and then it goes there very fast. Step off the line, then shoot it." },
    { id: 'prism', text: "One of Rafi's mirror posts, still on guard. It is slow to turn. Keep circling and its shots will not catch up with you." },
    { id: 'shardcaster', text: "A loose pane from the mirror field. It throws two curved fans that close like scissors. Go through the middle." },
    { id: 'cinderwisp', text: "A spark left over from a very hot takeoff. It drops small clusters behind it. They look harmless and then they burst." },
    { id: 'rivetback', f: 3, text: "It was built to rivet plates, and it can no longer tell a plate from a floor. It plants its feet and stitches a line of rivets straight out. Step to the side, and stay off the rivets until they fade." },
    { id: 'stamper', f: 3, text: "A small press on springs. It marks a circle and lands on it, and then two rings spread out. Leave the circle first. The second ring has its gaps in the same places, so stay where the first one missed you." },
    { id: 'spooler', f: 3, text: "It was built to lay cable, and it still takes pride in it. It pegs one end down, rolls away, and pulls the cable tight. Do not be standing on the cable when it does. After that the pieces drift off to both sides." },
    { id: 'lurewisp', text: "It copies what it sees, a little late. Its orbs follow you. Turn sharply and they will lose you." },
    { id: 'gyre', text: "A knot of old time. It fires two spirals that turn opposite ways, and then it rests. Shoot it while it rests." },
    { id: 'riptide', text: "A piece of the black water that would not wait for 6:12. It charges three times in a row and then it is tired. The second charge is the one that catches people." },
    { id: 'boss0', boss: 0, text: "THE KITCHEN. She was planted to feed a ship full of people, and told that no one should go hungry. Then they all got off. She is worried sick. She is sitting on the ship's green parts because they are still warm." },
    { id: 'boss1', boss: 1, text: "THE MIRRORS. Nine thousand panes, built to push one ship into the sky. They did it. They were never switched off, so they are still chasing light, and I put a great many lights on you boys." },
    { id: 'boss3', f: 3, boss: 3, text: "THE WORKS BOSS. He was told that the shift ends when the ship is fixed. He sent for nine parts, and no one answered. He is a fair boss and he keeps a very clean floor. He believes you are the new hires, so expect him to be strict." },
    { id: 'boss2', boss: 2, text: '"THAT WHICH WAS ALWAYS HERE." I do not know what this is. It lives at the very end of the shaft, and it counts. It knows how you move. It does not want to let go of Monday.',
      text2: "THIS ONE IS ME. Odile asked me to hold the day shut so the town could get out. I held it for ten thousand years, and I forgot how to stop. I know every move you have, because I built them. Be gentle, please. If that does not work, be thorough." },
  ];
  const foeDef = (f) => (f.boss != null ? (G.BOSSES || [])[f.boss] : (G.ENEMIES || {})[f.id]);
  function bestiary() {
    const list = FOES.filter((f) => f.f !== 3 || (coldOpen() && foeDef(f))), known = new Set(FOES.map((f) => f.id));
    const extra = Object.keys(G.ENEMIES || {}).filter((k) => !known.has(k)).map((k) => ({ id: k, text: 'I have not written this one up yet. Harlan left a note that says "big, rude, avoid".' }));
    list.splice(list.findIndex((f) => f.boss != null), 0, ...extra);
    return list;
  }

  // ---------------------------------------------------------------- loop-reset lines
  const DEATHS = [
    { c: (c) => c.quit, t: ['You let go of the rope. Odile pretends not to notice.', 'You went up early. Tally had left the light on.', 'A short one today.'] },
    { c: (c) => c.boss === 0, t: ['The garden is glad you stayed for lunch.', 'She had already set your place.'] },
    { c: (c) => c.boss === 1, t: ['It chases light. You are covered in lights.', 'The Leviathan went back to looking for the sun.'] },
    { c: (c) => c.boss === 3, t: ['He has put you down as on a break.', 'The Foreman swept you up. He was very thorough.'] },
    { c: (c) => c.boss === 2 && c.depth < 3, t: ['It makes a small, neat mark on the wall.', 'It knew you would dodge left.'] },
    { c: (c) => c.boss === 2 && c.depth >= 3, t: ['"Sorry, dear," she says. "I am still holding."', 'Mom knows how you move. Mom built you.'] },
    { c: (c) => c.loop === 1, t: ['You wake up on a workbench in Tarry. It is Monday.'] },
    { c: (c) => c.coop, t: ['Tally rebuilds you in order of age. One brings it up all day.', 'You are each blaming the other one. Tally has written down both versions.'] },
    { c: (c) => !c.coop, t: ['Two says he would have dodged that. Two was sitting down.', "Your brother saved you a seat. It's the wobbly one."] },
    { c: (c) => c.floor === 0, t: ['Something green is already nesting in your old chest plate.', 'A flower turns around to see what the noise was.'] },
    { c: (c) => c.floor === 1, t: ['The glass will keep the sound of you swearing.', 'You were nearly halfway. You were also on fire.'] },
    { c: (c) => c.floor === 3, t: ['You have been stamped. It says RECEIVED.', 'Something in the repair hall is already wearing your left arm.'] },
    { c: (c) => c.floor === 2, t: ['You were close enough to hear it counting.', 'The black water puts you back where it found you.'] },
    { c: null, t: ['Tally has found most of your screws.', 'The clock in the square says 6:12.', 'Tally kept your vestige. The echoes are gone.',
      'Back up the rope for repairs.', "You'll remember where that one was standing.",
      'Same hole. New you. Mostly the same bolts.', "One of your knees is new. You'll find out which."] },
  ];

  // ================================================================
  // radio: queue, pacing, choice of line
  // ================================================================
  const COOL = 14;                                   // quiet seconds after every conversation
  const radio = { q: [], cur: null, cool: 0, last: {}, clock: 0, scan: 0, boss: null, phase: 0, held: 0, run: null, ran: new Set() };

  function ctxOf(info) {
    const run = G.run || {};
    return {
      loop: Number(info.loop != null ? info.loop : run.loop) || Number(G.save && G.save.loops) || 1,
      depth: Number(info.depth != null ? info.depth : run.depth != null ? run.depth : wins()) || 0,
      coop: !!(info.coop != null ? info.coop : run.coop), floor: Number(info.floor != null ? info.floor : run.floor) || 0,
      four: Array.isArray(run.route) && run.route.includes(3),      // this loop goes through the Cold Shift
    };
  }
  function pickLine(key, c) {
    let pool = (LINES[key] || []).filter((e) => { try { return !e.c || e.c(c); } catch (err) { return false; } });
    if (!pool.length) return null;
    const said = st().said;
    if (radio.run !== G.run) { radio.run = G.run; radio.ran.clear(); }
    pool = pool.filter((e) => !radio.ran.has(e.id));   // nothing is said twice in one run
    const fresh = pool.find((e) => !said[e.id]);
    if (fresh) return fresh;
    return pool.filter((e) => e.r).sort((a, b) => said[a.id] - said[b.id])[0] || null;
  }
  function fill(text, info, c) {
    const p = info && info.p, id = p && typeof p === 'object' ? p.id : p;
    const v = { togo: c.four ? 'Two left.' : 'One left.', loop: c.loop, depth: c.depth, day: DAYS[c.depth % 7], have: haveParts(), Have: (n => n[0].toUpperCase() + n.slice(1))(['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'][haveParts()] || String(haveParts())), who: id === 1 ? 'Line Two' : 'Line One' };
    return text.replace(/\{(\w+)\}/g, (m, k) => (v[k] == null ? m : v[k]));
  }
  const bossOn = () => !!(G.run && G.run.boss && !G.run.boss.dead);
  // a guardian that is winding up or firing is not talked over: lines wait for the pause between two attacks
  const bossBusy = () => { const b = bossOn() && G.run.boss; return !!b && !(b.spawnT > 0) && !(b.trans > 0) && !!b.cur; };
  function push(who, text, delay) { radio.q.push({ who, text, delay: delay || 0 }); }
  // opts: pri (jumps the queue), keep (do not clear it), gap (min seconds since this key last spoke), delay, chance
  function say(key, info, o) {
    o = o || {};
    const now = radio.clock;
    if (o.chance != null && Math.random() > o.chance) return false;
    if (radio.last[key] != null && now - radio.last[key] < (o.gap == null ? 20 : o.gap)) return false;
    if (!o.pri && (radio.cur || radio.q.length || radio.cool > 0 || teach.busy() || bossOn())) return false;
    const c = ctxOf(info || {}), e = pickLine(key, c);
    if (!e) return false;
    if (o.pri && !o.keep) radio.q.length = 0;
    if (o.pri && radio.cur) radio.cur.t = Math.max(radio.cur.t, radio.cur.end - 0.3);
    radio.last[key] = now;
    const said = st().said;
    said[e.id] = (said[e.id] || 0) + 1;
    radio.ran.add(e.id);
    e.d.forEach(([who, t], i) => push(who, fill(t, info, c), i ? 0.15 : o.delay || 0));
    return true;
  }
  function hush() { teach.reset(); radio.held = 0; radio.q.length = 0; radio.cur = null; radio.cool = 0; radio.boss = null; radio.toast = null; }

  function event(name, info) {
    info = info || {};
    const f = Math.max(0, Math.min(3, Number(info.floor != null ? info.floor : (G.run && G.run.floor)) || 0));
    switch (name) {
      case 'loop_start': hush(); radio.last = {}; say('loop_start', info, { pri: 1, gap: 0, delay: 1.6 }); break;
      case 'floor':
        if (f === 0 && radio.q.length) break;      // the loop greeting is already waiting
        say('floor' + f, info, { pri: f > 0, gap: 0, delay: 2.2, chance: f ? 1 : 0.5 });
        break;
      case 'room':
        if (info.type === 'shop' && teach.wants('shop')) break;      // the first visit is a lesson instead
        if (info.type === 'combat' || info.type === 'boss' || info.type === 'start') break;
        say('room_' + info.type, info, { gap: 60, delay: 0.5 });
        break;
      case 'boss_intro': radio.q.length = 0; say('boss_intro' + f, info, { pri: 1, gap: 0, delay: 0.3 }); break;
      case 'boss_phase': say('boss_phase' + f, info, { gap: 8, pri: 1, delay: 0.2, chance: f === 2 ? 1 : 0.65 }); break;
      case 'boss_down': bossDown(f, info); break;
      case 'first_kill': say('first_kill', info, { gap: 0, delay: 0.6, chance: ctxOf(info).loop < 3 ? 1 : 0.25 }); break;
      case 'low_hp': say('low_hp', info, { gap: 75, delay: 0.1 }); break;
      case 'ally_down': if (!teach.wants('revive')) say('ally_down', info, { gap: 25, pri: 1 }); break;
      case 'ally_revived': say('ally_revived', info, { gap: 40, delay: 0.6, chance: 0.75 }); break;
      case 'graft': if (!teach.wants('glitch')) say('graft', info, { gap: 40, delay: 0.6 }); break;
      case 'fault': say('fault', info, { gap: 40, delay: 0.8 }); break;
      case 'death': case 'win': hush(); break;
      default: if (LINES[name]) say(name, info);
    }
  }
  function bossDown(f, info) {
    const s = st(), before = PARTS[f] ? partsOf(f) : 0, w = ctxOf(info).depth;
    radio.q.length = 0;
    // a reloaded save can beat the same guardian twice in one loop: that still counts as one part
    const key = (G.run && G.run.id != null ? G.run.id : 'x') + ':' + f;
    if (!Array.isArray(s.got)) s.got = [];
    if (PARTS[f] && stage(w) === 1 && before < 3 && !(G.run && G.run.id != null && s.got.includes(key))) {
      s.got = s.got.concat(key).slice(-40);
      s.parts[f] = before + 1;
      persist();
      const part = PARTS[f][before], n = haveParts();
      radio.toast = { t: 1.1, text: `SHIP PART: ${part.toUpperCase()}  (${n} OF 9)` };
      push('TALLY', n >= 9 ? `${part}. That is nine. Nine of nine! Get back up here, we are leaving.` : `${part}, recovered. That is ${n} ship ${n === 1 ? 'part' : 'parts'} out of nine.`, 1.2);
    }
    say('boss_down' + f, info, { pri: 1, keep: 1, gap: 0, delay: radio.q.length ? 0.2 : 1.4 });
  }

  function update(dt) {
    dt = Math.min(0.1, Number(dt) || 0);
    radio.clock += dt;
    if (radio.toast && (radio.toast.t -= dt) <= 0) { const t = radio.toast.text; radio.toast = null; if (G.toast) G.toast(t); }
    // note which creatures have been met, and watch the boss for phase changes
    if ((radio.scan -= dt) <= 0) {
      radio.scan = 0.4;
      const foes = st().foes;
      let hit = false;
      for (const e of G.enemies || []) {
        if (!e || e.spawnT > 0) continue;
        const id = e.isBoss ? 'boss' + ((G.run && G.run.floor) || 0) : e.type;
        if (id && !foes[id]) { foes[id] = 1; hit = true; }
      }
      if (hit) persist();
    }
    const b = G.run && G.run.boss;
    if (b !== radio.boss) { radio.boss = b; radio.phase = (b && b.phase) || 0; }
    else if (b && (b.phase || 0) > radio.phase) { radio.phase = b.phase; event('boss_phase', { floor: G.run.floor, phase: b.phase }); }
    // playback
    const c = radio.cur, card = (G.players || []).some((p) => p && p.near && !p.downed);      // an item card is open: the radio waits out of sight
    radio.hide = clamp((radio.hide || 0) + (card ? dt : -dt) * 6);
    if (c) {
      if (!card) c.t += dt;
      if (c.t >= c.end) { radio.cur = null; radio.cool = radio.q.length ? 0 : COOL; }
    } else if (card) { /* nothing new starts behind an item card */ } else if (radio.q.length) {
      const n = radio.q[0];
      if ((n.delay -= dt) <= 0 && bossBusy() && (radio.held += dt) < 6) { /* wait for the pause */ }
      else if (n.delay <= 0 && radio.held >= 6) { radio.q.length = 0; radio.held = 0; }      // too late to matter now
      else if (n.delay <= 0) {
        radio.q.shift(); radio.held = 0;
        radio.cur = { who: n.who, text: n.text, t: 0, end: 0.25 + n.text.length / 48 + 1.9 + n.text.length * 0.026 };
        sfx('menu_move');
      }
    } else if (radio.cool > 0) radio.cool -= dt;
    teach.update(dt);
  }

  // ================================================================
  // drawing primitives (matched to ui.js: dark glass, chamfered panels, Rajdhani)
  // ================================================================
  const FONT = '"Rajdhani", "Segoe UI", system-ui, sans-serif';
  const C = { p1: '#7ff7ff', p2: '#9dff7a', gold: '#ffd36b', danger: '#ff4f7b', violet: '#b48cff', white: '#eef6ff', text: '#d6e4f0', dim: '#8ea3b8', faint: '#5b6c80', glass: 'rgba(6,10,16,0.82)' };
  const FLOOR = [
    { name: 'THE VERDANT WRECK', col: '#4dffa6' }, { name: 'THE GLASS EXPANSE', col: '#ffc35a' }, { name: 'THE UNDERTOW', col: '#b48cff' }, { name: 'THE COLD SHIFT', col: '#e8f3f5' },
  ];
  const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
  const ease = (x) => 1 - Math.pow(1 - clamp(x), 3);
  const smooth = (x) => { x = clamp(x); return x * x * (3 - 2 * x); };
  const lerp = (a, b, k) => a + (b - a) * k;
  function rgb(hex) {
    let h = String(hex || '#ffffff').slice(1);
    if (h.length === 3) h = h.split('').map((c) => c + c).join('');
    const n = parseInt(h.slice(0, 6), 16) || 0;
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const A = (hex, a) => { const c = rgb(hex); return `rgba(${c[0]},${c[1]},${c[2]},${a})`; };
  function rng(seed) { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

  function txt(ctx, s, x, y, size, col, align, weight, ls) {
    ctx.font = `${weight || 600} ${size}px ${FONT}`;
    ctx.fillStyle = col;
    ctx.textAlign = align || 'left';
    ctx.textBaseline = 'alphabetic';
    if ('letterSpacing' in ctx) ctx.letterSpacing = (ls || 0) + 'px';
    ctx.fillText(s, x, y);
    if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
  }
  function tw(ctx, s, size, weight, ls) {
    ctx.font = `${weight || 600} ${size}px ${FONT}`;
    if ('letterSpacing' in ctx) ctx.letterSpacing = (ls || 0) + 'px';
    const w = ctx.measureText(s).width;
    if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
    return w;
  }
  function fit(ctx, s, maxW, size, weight, ls) {
    s = String(s == null ? '' : s);
    if (tw(ctx, s, size, weight, ls) <= maxW) return s;
    while (s.length > 1 && tw(ctx, s + '…', size, weight, ls) > maxW) s = s.slice(0, -1);
    return s.trim() + '…';
  }
  function wrap(ctx, s, maxW, size, weight) {
    const out = [];
    for (const para of String(s || '').split('\n')) {
      let line = '';
      for (const w of para.split(/\s+/).filter(Boolean)) {
        const test = line ? line + ' ' + w : w;
        if (line && tw(ctx, test, size, weight) > maxW) { out.push(line); line = w; } else line = test;
      }
      out.push(line);
    }
    return out;
  }
  // draws already-wrapped lines, revealing the first n characters, so words never jump line while typing
  function typed(ctx, lines, n, x, y, lh, size, col, weight, align) {
    for (const l of lines) {
      if (n <= 0) break;
      txt(ctx, n >= l.length ? l : l.slice(0, Math.floor(n)), x, y, size, col, align, weight);
      n -= l.length + 1;
      y += l ? lh : lh * 0.5;
    }
    return y;
  }
  // the confirm and back buttons by their real names: keyboard, PlayStation or Xbox, whichever is in use
  function keyWords() {
    const ps = (G.players || []).filter(Boolean), padN = G.padCount ? G.padCount() : 0;
    const pad = padN > 0 && (ps.some((p) => p.dev === 'pad') || !ps.some((p) => p.dev === 'kbm'));
    if (!pad) return { ok: 'ENTER', back: 'ESC' };
    let xb = false;
    try { xb = [...(navigator.getGamepads ? navigator.getGamepads() : [])].some((g) => g && g.connected && /xbox|xinput|045e/i.test(g.id)); } catch (e) { /* no pads */ }
    return xb ? { ok: 'A', back: 'B' } : { ok: 'CROSS', back: 'CIRCLE' };
  }
  function chamfer(ctx, x, y, w, h, c) {
    ctx.beginPath();
    ctx.moveTo(x + c, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w, y + h - c);
    ctx.lineTo(x + w - c, y + h); ctx.lineTo(x, y + h); ctx.lineTo(x, y + c);
    ctx.closePath();
  }
  function panel(ctx, x, y, w, h, acc, o) {
    o = o || {};
    const c = o.c || 10;
    ctx.save();
    chamfer(ctx, x, y, w, h, c);
    ctx.fillStyle = o.fill || C.glass;
    ctx.fill();
    const g = ctx.createLinearGradient(x, y, x, y + h);
    g.addColorStop(0, A(acc, 0.1)); g.addColorStop(0.4, A(acc, 0));
    ctx.fillStyle = g; ctx.fill();
    ctx.lineWidth = 1; ctx.strokeStyle = A(acc, 0.32); ctx.stroke();
    ctx.strokeStyle = A(acc, 0.95); ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x, y + c + 12); ctx.lineTo(x, y + c); ctx.lineTo(x + c, y); ctx.lineTo(x + c + 26, y);
    ctx.moveTo(x + w, y + h - c - 12); ctx.lineTo(x + w, y + h - c); ctx.lineTo(x + w - c, y + h); ctx.lineTo(x + w - c - 26, y + h);
    ctx.stroke();
    ctx.restore();
  }
  // soft light without shadowBlur
  function light(ctx, x, y, r, col, a, sy) {
    if (r <= 0 || a <= 0) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.translate(x, y);
    if (sy) ctx.scale(1, sy);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
    g.addColorStop(0, A(col, a)); g.addColorStop(0.35, A(col, a * 0.42)); g.addColorStop(1, A(col, 0));
    ctx.fillStyle = g;
    ctx.fillRect(-r, -r, r * 2, r * 2);
    ctx.restore();
  }
  function vgrad(ctx, stops, y0, y1) {
    const g = ctx.createLinearGradient(0, y0 || 0, 0, y1 == null ? VH : y1);
    for (const [p, c] of stops) g.addColorStop(p, c);
    return g;
  }
  function vignette(ctx, a) {
    const g = ctx.createRadialGradient(VW / 2, VH / 2, 200, VW / 2, VH / 2, 620);
    g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, `rgba(0,0,0,${a})`);
    ctx.fillStyle = g; ctx.fillRect(0, 0, VW, VH);
  }
  // still layers are painted once at 2x and reused; dropped when a scene closes
  const layers = new Map();
  function layer(ctx, key, paint) {
    let c = layers.get(key);
    if (!c) {
      if (layers.size > 7) layers.delete(layers.keys().next().value);
      c = document.createElement('canvas');
      c.width = VW * 2; c.height = VH * 2;
      const g = c.getContext('2d');
      g.scale(2, 2);
      paint(g);
      layers.set(key, c);
    }
    ctx.drawImage(c, 0, 0, VW, VH);
  }

  // ---------------------------------------------------------------- faces: tiny bust portraits
  function tallyFace(ctx, x, y, s, col, t, o) {
    // two bar eyes and a pulse line: the same face in the workshop and at the bottom of the shaft
    o = o || {};
    const blink = o.rest ? 0.12 : Math.sin(t * 0.9 + 1) > 0.985 || Math.sin(t * 2.3) > 0.996 ? 0.12 : 1;
    ctx.save();
    ctx.fillStyle = col;
    const h = s * 0.42 * blink;
    ctx.fillRect(x - s * 0.34, y - s * 0.12 - h / 2, s * 0.15, h);
    ctx.fillRect(x + s * 0.19, y - s * 0.12 - h / 2, s * 0.15, h);
    ctx.strokeStyle = col; ctx.lineWidth = Math.max(1, s * 0.045);
    ctx.beginPath();
    for (let i = 0; i <= 14; i++) {
      const k = i / 14, amp = (o.talk || 0) * Math.sin(k * Math.PI) * s * 0.16;
      const px = x - s * 0.34 + k * s * 0.68, py = y + s * 0.32 + Math.sin(k * 16 + t * 15) * amp;
      i ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
    }
    ctx.stroke();
    ctx.restore();
  }
  function portrait(ctx, id, x, y, s, t, talk) {
    const col = cast(id).col, cx = x + s / 2, k = s / 48;
    ctx.save();
    chamfer(ctx, x, y, s, s, 6 * k);
    const bg = ctx.createLinearGradient(x, y, x, y + s);
    bg.addColorStop(0, A(col, 0.26)); bg.addColorStop(1, A(col, 0.05));
    ctx.fillStyle = '#140e0a'; ctx.fill();
    ctx.fillStyle = bg; ctx.fill();
    ctx.save(); ctx.clip();
    ctx.translate(cx, y + s);
    ctx.scale(k, k);
    const dark = '#0a121b', rim = A(col, 0.95), mid = A(col, 0.35), bob = Math.sin(t * 9) * 0.8 * talk;
    ctx.lineWidth = 1.6; ctx.strokeStyle = rim; ctx.lineJoin = 'round';
    const shoulders = (w, h) => {
      ctx.beginPath(); ctx.moveTo(-w, 4); ctx.lineTo(-w, -h + 5); ctx.quadraticCurveTo(-w, -h, -w + 7, -h - 1);
      ctx.lineTo(w - 7, -h - 1); ctx.quadraticCurveTo(w, -h, w, -h + 5); ctx.lineTo(w, 4); ctx.closePath();
      ctx.fillStyle = dark; ctx.fill(); ctx.stroke();
    };
    if (id === 'ONE' || id === 'TWO') {
      // brothers: one family of head (flat crown, heavy brow, square jaw). ONE keeps his neat; TWO has a bent aerial, a chin patch and a raised brow.
      const two = id === 'TWO', poly = (...q) => { ctx.beginPath(); for (let i = 0; i < q.length; i += 2) ctx.lineTo(q[i], q[i + 1]); ctx.closePath(); };
      shoulders(21, 11);
      ctx.translate(0, bob);
      ctx.fillStyle = mid; ctx.fillRect(-6, -15, 12, 5);
      ctx.beginPath(); ctx.moveTo(9, -37); if (two) ctx.lineTo(10, -40); ctx.lineTo(two ? 15 : 10, two ? -42 : -44); ctx.stroke();
      ctx.beginPath(); ctx.arc(two ? 16 : 10, two ? -42.5 : -45, 1.8, 0, TAU); ctx.fillStyle = rim; ctx.fill();
      for (const e of [-1, 1]) { poly(e * 13, -31, e * 16.5, -30, e * 16.5, -23, e * 13, -22); ctx.fillStyle = mid; ctx.fill(); ctx.stroke(); }
      poly(-13.5, -34, -10, -38, 10, -38, 13.5, -34, 13.5, -20, 8, -13, -8, -13, -13.5, -20);
      ctx.fillStyle = dark; ctx.fill(); ctx.stroke();
      ctx.fillStyle = A(col, 0.9);
      const eh = Math.sin(t * 1.3 + (two ? 2 : 0)) > 0.98 ? 1 : 4;
      ctx.fillRect(-9, -28, 6, eh); ctx.fillRect(3, -28, 6, eh);
      ctx.fillStyle = A(col, 0.6);
      poly(-11, -32.5, -1.5, -30.5, -1.5, -28.7, -11, -30);
      ctx.fill();
      const up = two ? -2.4 : 0; poly(11, -32.5 + up, 1.5, -30.5 + up * 0.5, 1.5, -28.7 + up * 0.5, 11, -30 + up); ctx.fill();
      ctx.lineWidth = 1.3; ctx.beginPath(); ctx.moveTo(-4.5, -17.5); ctx.lineTo(4.5, two ? -19 : -17.5); ctx.stroke();
      if (two) { ctx.fillStyle = mid; ctx.fillRect(-11, -21, 5, 4); }
    } else if (id === 'TALLY') {
      ctx.fillStyle = dark;
      ctx.fillRect(-17, -40, 34, 30); ctx.strokeRect(-17, -40, 34, 30);
      ctx.beginPath(); ctx.moveTo(-10, 2); ctx.lineTo(-7, -10); ctx.lineTo(7, -10); ctx.lineTo(10, 2); ctx.fill(); ctx.stroke();
      tallyFace(ctx, 0, -25, 26, A(col, 0.95), t, { talk });
    } else if (id === 'REC') {
      for (let i = 0; i < 3; i++) {
        ctx.save(); ctx.translate(0, -24); ctx.rotate(t * (i % 2 ? -0.5 : 0.35) * (1 + i * 0.3));
        ctx.strokeStyle = A(col, 0.9 - i * 0.22); ctx.setLineDash([9 - i, 4]);
        ctx.beginPath(); ctx.arc(0, 0, 20 - i * 4, 0, TAU); ctx.stroke(); ctx.restore();
      }
      tallyFace(ctx, 0, -24, 14, A(col, 0.95), t, { talk });
    } else if (id === 'GARDEN') {
      ctx.translate(0, -24);
      for (let i = 0; i < 6; i++) {
        ctx.save(); ctx.rotate(i * TAU / 6 + t * 0.2); ctx.beginPath(); ctx.ellipse(12, 0, 8 + talk * Math.sin(t * 12 + i), 4.6, 0, 0, TAU);
        ctx.fillStyle = A(col, 0.18); ctx.fill(); ctx.stroke(); ctx.restore();
      }
      ctx.beginPath(); ctx.arc(0, 0, 4.5, 0, TAU); ctx.fillStyle = col; ctx.fill();
    } else if (id === 'MIRROR') {
      for (let r = 0; r < 3; r++) for (let q = 0; q < 3; q++) {
        const px = (q - 1) * 13, py = -37 + r * 13, b = 0.15 + 0.65 * Math.max(0, Math.sin(t * 2.4 + r + q * 0.8));
        ctx.beginPath(); ctx.moveTo(px, py - 6); ctx.lineTo(px + 5, py); ctx.lineTo(px, py + 6); ctx.lineTo(px - 5, py); ctx.closePath();
        ctx.fillStyle = A(col, b); ctx.fill(); ctx.stroke();
      }
    } else if (id === 'FOREMAN') {
      // a crane seen from the shop floor: rail, trolley, cab with one lamp, hook
      ctx.fillStyle = mid; ctx.fillRect(-26, -44, 52, 5); ctx.strokeRect(-26, -44, 52, 5);
      ctx.translate(Math.sin(t * 0.7) * 3, 0);
      ctx.fillStyle = dark; ctx.fillRect(-9, -41, 18, 6); ctx.strokeRect(-9, -41, 18, 6);
      ctx.beginPath(); ctx.moveTo(-15, -35); ctx.lineTo(15, -35); ctx.lineTo(18, -19); ctx.lineTo(-18, -19); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = A('#ffcf8a', 0.55 + 0.4 * talk * Math.abs(Math.sin(t * 11))); ctx.fillRect(-11, -30, 22, 6);
      ctx.beginPath(); ctx.moveTo(0, -19); ctx.lineTo(0, -12); ctx.moveTo(0, -12); ctx.arc(0, -7, 5, -Math.PI / 2, Math.PI * 0.8); ctx.stroke();
    } else if (id === 'NOTE') {
      ctx.translate(0, -24); ctx.rotate(-0.08);
      ctx.fillStyle = A(col, 0.85); ctx.fillRect(-13, -17, 26, 34);
      ctx.fillStyle = 'rgba(20,16,6,0.6)'; for (let i = 0; i < 6; i++) ctx.fillRect(-9, -11 + i * 5, i === 5 ? 9 : 18 - (i % 3) * 2, 1.4);
      ctx.fillStyle = A('#ffffff', 0.5); ctx.fillRect(-6, -21, 12, 6);
    } else {
      // people: Odile has goggles and a headscarf, others get a hat or a bun
      shoulders(17, 10);
      ctx.translate(0, bob);
      ctx.fillStyle = dark;
      ctx.fillRect(-4, -16, 8, 8);
      ctx.beginPath(); ctx.ellipse(0, -24, 10, 11.5, 0, 0, TAU); ctx.fill(); ctx.stroke();
      if (id === 'ODILE') {
        ctx.beginPath(); ctx.moveTo(-11.5, -25); ctx.quadraticCurveTo(-12, -39, 0, -39); ctx.quadraticCurveTo(12, -39, 11.5, -25); ctx.quadraticCurveTo(0, -33, -11.5, -25); ctx.closePath();
        ctx.fillStyle = mid; ctx.fill(); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(10, -32); ctx.lineTo(18, -37); ctx.lineTo(16, -29); ctx.closePath(); ctx.fill(); ctx.stroke();
        for (const gx of [-4.6, 4.6]) { ctx.beginPath(); ctx.arc(gx, -23, 3.9, 0, TAU); ctx.fillStyle = A(col, 0.55); ctx.fill(); ctx.stroke(); }
      } else {
        ctx.fillStyle = mid;
        if (id === 'WOMAN') { ctx.beginPath(); ctx.arc(0, -38, 5, 0, TAU); ctx.fill(); ctx.stroke(); ctx.beginPath(); ctx.arc(0, -26, 11, Math.PI, TAU); ctx.fill(); ctx.stroke(); }
        else { ctx.beginPath(); ctx.moveTo(-15, -29); ctx.lineTo(15, -29); ctx.moveTo(-10, -29); ctx.quadraticCurveTo(-9, -39, 0, -39); ctx.quadraticCurveTo(9, -39, 10, -29); ctx.fill(); ctx.stroke(); }
        ctx.fillStyle = A(col, 0.9); ctx.fillRect(-5, -24, 2.4, 2.4); ctx.fillRect(3, -24, 2.4, 2.4);
      }
    }
    ctx.restore();
    chamfer(ctx, x, y, s, s, 6 * k);
    ctx.lineWidth = 1; ctx.strokeStyle = A(col, 0.5); ctx.stroke();
    ctx.restore();
  }

  // ================================================================
  // radio panel
  // ================================================================
  function drawRadio(ctx, t) {
    const c = radio.cur;
    if (!c) return;
    t = Number(t) || 0;
    const who = cast(c.who), W = 330, X = 12, BOT = 560, TX = X + 66, TWD = W - 66 - 14;
    const a = clamp(Math.min(c.t / 0.2, (c.end - c.t) / 0.3));
    if (a <= 0) return;
    const lines = wrap(ctx, c.text, TWD, 14.5, 500);
    const H = Math.max(68, 36 + lines.length * 17), Y = BOT - H;
    // fade back when a player is standing underneath
    let under = 0;
    const cam = G.cam || { x: 0, y: 0 };
    for (const p of G.players || []) {
      const px = p.x - cam.x, py = p.y - cam.y;
      if (px > X - 14 && px < X + W + 14 && py > Y - 14 && py < BOT + 24) under = 1;
    }
    c.dim = lerp(c.dim == null ? 1 : c.dim, under ? 0.32 : 1, 0.12);
    if ((radio.hide || 0) >= 1) return;
    const n = (c.t - 0.2) * 48, talk = n < c.text.length ? 1 : 0;
    ctx.save();
    ctx.globalAlpha = a * c.dim * (1 - (radio.hide || 0));
    ctx.translate((1 - ease(c.t / 0.25)) * -24, 0);
    // the workshop look: one warm dark plate, a thin worn edge, the speaker's colour only on a short bar and the name
    ctx.beginPath(); ctx.roundRect ? ctx.roundRect(X, Y, W, H, 5) : ctx.rect(X, Y, W, H);
    ctx.fillStyle = 'rgba(20,14,9,0.86)'; ctx.fill();
    ctx.strokeStyle = 'rgba(255,236,210,0.14)'; ctx.lineWidth = 1; ctx.stroke();
    ctx.fillStyle = 'rgba(255,236,210,0.06)'; ctx.fillRect(X + 5, Y + 1, W - 10, 1);
    ctx.fillStyle = A(who.col, 0.8); ctx.fillRect(X, Y + 10, 2, H - 20);
    portrait(ctx, c.who, X + 10, Y + 10, 46, t, talk);
    txt(ctx, who.name, TX, Y + 19, 13, who.col, 'left', 700, 1.5);
    const nw = tw(ctx, who.name, 13, 700, 1.5);
    txt(ctx, who.sub, TX + nw + 7, Y + 19, 11, '#8a7d6c', 'left', 700, 1);
    // signal bars
    for (let i = 0; i < 9; i++) {
      const h = talk ? 2 + 7 * Math.abs(Math.sin(t * 11 + i * 1.7) * Math.sin(t * 5 + i)) : 2;
      ctx.fillStyle = A(who.col, 0.45);
      ctx.fillRect(X + W - 44 + i * 4, Y + 15 - h / 2, 2, h);
    }
    typed(ctx, lines, n, TX, Y + 37, 17, 14.5, '#efe3d0', 500);
    ctx.restore();
  }

  // ================================================================
  // learning by playing: one short line at the moment it is needed, separately for each player.
  // Doing the thing is what teaches it (even before the line shows), and a learned lesson never comes back.
  // ================================================================
  const teach = (() => {
    const XB = { move: 'Left stick', aim: 'Right stick', fire: 'RT', alt: 'RB or LT', dash: 'A', act: 'X', gadget: 'Y', map: 'View' };
    const PS = { move: 'Left stick', aim: 'Right stick', fire: 'R2', alt: 'R1 or L2', dash: 'Cross', act: 'Square', gadget: 'Triangle', map: 'Touchpad' };
    const KEYS = {
      xb: XB, ps: PS,
      any: { move: 'Left stick', aim: 'Right stick', fire: 'R2', alt: 'R1 or L2', dash: 'Cross / A', act: 'Square / X', gadget: 'Triangle / Y', map: 'Touchpad / View' },
      kbm: { move: 'W A S D', aim: 'Mouse', fire: 'Left mouse', alt: 'Right mouse', dash: 'Space', act: 'F', swing: 'V', gadget: 'Q', map: 'M' },
      kb2: { move: 'Arrow keys', fire: '/', alt: ',', dash: '.', act: 'Enter', swing: 'K', gadget: 'L', map: 'M' },
    };
    // the same sharing of devices as core.js
    function device(p) {
      const np = G.padCount ? G.padCount() : 0, two = (G.players || []).length > 1;
      let pad = -1;
      if (G.deviceOf) { const d = G.deviceOf(p); if (typeof d === 'string') return d; pad = d; }
      else if (!two) pad = np && p.dev === 'pad' ? 0 : -1;
      else if (np >= 2) pad = p.id ? 1 : p.dev === 'pad' ? 0 : -1;
      else if (np === 1) pad = p.id ? 0 : -1;
      else if (p.id) return 'kb2';
      if (pad < 0) return 'kbm';
      const list = navigator.getGamepads ? [...navigator.getGamepads()].filter((g) => g && g.connected) : [], name = String((list[pad] || {}).id || '');
      return /xbox|xinput|045e/i.test(name) ? 'xb' : /054c|playstation|dualsense|dualshock|wireless controller/i.test(name) ? 'ps' : 'any';
    }
    const keyOf = (p, k) => { const d = KEYS[device(p)]; return d[k] || (k === 'swing' ? d.act : ''); };

    const near = (list, p, r, ok) => { let b = null, bd = r; for (const o of list || []) { if (!o || o.dead || o.gone || (ok && !ok(o))) continue; const d = Math.hypot(o.x - p.x, o.y - p.y); if (d < bd) { bd = d; b = o; } } return b; };
    const foe = (p, r) => near(G.enemies, p, r, (e) => !(e.spawnT > 0) && Math.abs(e.x - p.x) < 420 && Math.abs(e.y - p.y) < 270);      // on screen
    const shot = (p, r) => near(G.ebul, p, r);
    const boxGap = (p, o) => Math.hypot(Math.max(o.x - p.x, 0, p.x - o.x - o.w), Math.max(o.y - p.y, 0, p.y - o.y - o.h));
    const pockets = (p) => (p.gadgets || []).filter(Boolean).length;
    const owned = (p) => p.relics.length + p.grafts.length + pockets(p) + (p.recon || 0);
    // say: what the brother says, [Two talking to One, One talking to Two], or Mom's words. when: is it needed right now.
    const LESSONS = [
      { id: 'revive', now: 1, mom: 'Your brother is down. Stand next to him and hold on, and I can restart him.', key: 'act', act: 'Hold to restart him',
        when: (p) => G.players.some((q) => q !== p && q.downed) },
      { id: 'heat', now: 1, mom: 'Your gun is too hot, dear. Let go, then press once when the line is in the bright part.', key: 'fire', act: 'Press once, on the bright part',
        when: (p) => !!p.oh },
      { id: 'glitch', now: 1, mom: 'That mod is glitched. It helps you, but there is a catch.', act: (p) => ((G.GRAFTS || {})[p.grafts[p.grafts.length - 1]] || {}).down || '', bad: 1,
        when: (p, s) => s.newGraft && p.grafts.length > 0 },
      { id: 'shop', mom: 'Everything here costs echoes. Stand next to what you want, dear.', key: 'act', act: 'Buy it',
        when: (p) => G.room && G.room.type === 'shop' && !!near(G.room.items, p, 900, (i) => i.price && i.price <= p.echoes && !(i.by && i.by.includes(p.id))) },
      { id: 'bow', mom: 'That bow does not aim for you. You have to point it yourself.', key: 'aim', act: (p) => `Aim, then hold ${keyOf(p, 'fire')}`,
        when: (p) => p.weapon && p.weapon.id === 'longbow' && device(p) !== 'kb2' },
      { id: 'fire', say: ["It's coming this way! Hold the trigger! It aims for you, you just hold it!", 'Hold the trigger. It aims by itself.'], key: 'fire', act: 'Hold to shoot',
        when: (p) => !!foe(p, 500) },
      { id: 'dash', say: ["Go through the bullets! I'm serious! They can't touch you when you dash!", "Don't run from bullets. Dash through them."], key: 'dash', act: 'Dash through',
        when: (p, s) => s.has.fire && p.dashCd <= 0 && !!shot(p, 150) },
      { id: 'melee', mom: 'Your arm can cut bullets, dear. Swing at them.', key: 'swing', act: 'Swing at bullets',
        when: (p, s) => s.has.dash && p.meleeCd <= 0 && !!shot(p, 110) },
      { id: 'alt', say: ['Wait, there are two triggers? What does the other one do? Press it!', 'Use the big shot. The other trigger.'], key: 'alt', act: 'Big shot, then it recharges',
        when: (p, s) => s.has.fire && p.altCd <= 0 && p.weapon && p.weapon.alt && !!foe(p, 420) },
      { id: 'gadget', say: ["You've got a gadget! What does it do? Use it, use it!", "Use your gadget. That's what it's for."], key: 'gadget', act: 'Use it. It works once',
        when: (p, s) => s.has.fire && pockets(p) > 0 && !!foe(p, 480) },
      { id: 'flow', told: 1, mom: 'See the arrows by your health? They fill up while you fight and drop when you get hit. Keep them full and you hit harder.', act: "Don't get hit",
        when: (p, s) => s.has.fire && s.has.dash && p.flow >= 1 },
      { id: 'map', calm: 1, say: ['Where even are we? Open the map! You can jump back to rooms we finished!', 'Check the map. You can jump to any room we cleared.'], key: 'map', act: 'Open the map',
        when: () => !!(G.run && G.run.map) && [...G.run.map.rooms.values()].filter((r) => r.visited && r.cleared).length >= 4 },
      { id: 'pick', calm: 1, say: ["Ooh, what's that? Go look! What is it?", "That's ours. Go get it."], key: 'act', act: 'Pick it up',
        when: (p) => !!near(G.room && G.room.items, p, 340, (i) => !i.price && !(i.by && i.by.includes(p.id))) },
      { id: 'vault', calm: 1, say: ['That box is pretty short. I bet you can get over it. Dash at it!', 'Low box. Dash into it and go over.'], key: 'dash', act: 'Dash into a low box',
        when: (p) => ((G.room && G.room.low) || []).some((o) => boxGap(p, o) < 95) },
      { id: 'move', calm: 1, say: ["You know you've got legs, right? Try the legs!", 'Stop standing there. Walk.'], key: 'move', act: 'Walk',
        when: (p, s) => s.time > 3 },
    ];
    const BY = {}; for (const l of LESSONS) BY[l.id] = l;
    const LAST = 9, MAXSHOW = 4;
    const fresh = () => ({ cur: null, gap: 2, time: 0, walked: 0, shot: 0, rest: {}, shows: {}, dashes: 0, swings: 0, prev: null, newGraft: false, has: {} });
    let P = [fresh(), fresh()], run = null, room = null;
    const known = (p) => st().learned[p.id ? 1 : 0] || (st().learned[p.id ? 1 : 0] = {});
    function learn(p, s, id) {
      const k = known(p);
      if (s.cur && s.cur.id === id && !s.cur.out) { s.cur.done = true; s.cur.out = 0.001; s.gap = 5; }
      if (!k[id]) { k[id] = 1; persist(); }
    }
    // what did this player just do?
    function watch(p, s, dt) {
      const k = s.has = known(p), v = s.prev, cur = s.cur && s.cur.id, now = { alt: p.altCd, dash: p.dashT, swing: p.meleeCd, over: p.overclockT, own: owned(p), pock: pockets(p), graft: p.grafts.length, gun: p.weapon, echo: p.echoes, down: G.players.some((q) => q !== p && q.downed), room: G.room };
      s.prev = now;
      if (!v || v.room !== now.room) return;
      if (!k.move) { s.walked += Math.hypot(p.vx, p.vy) * dt; if (s.walked > 110) learn(p, s, 'move'); }
      if (p.sinceFire < 0.08) { s.shot += dt; if (!k.fire && s.shot > 0.5) learn(p, s, 'fire'); if (!k.bow && p.weapon && p.weapon.id === 'longbow') learn(p, s, 'bow'); }
      if (!k.alt && now.alt > v.alt + 0.5) learn(p, s, 'alt');
      if (!k.dash && now.dash > 0 && !(v.dash > 0) && (cur === 'dash' || shot(p, 120) || ++s.dashes > 5)) learn(p, s, 'dash');
      if (!k.melee && now.swing > 0.2 && now.swing > v.swing + 0.2 && (cur === 'melee' || shot(p, 120) || ++s.swings > 5)) learn(p, s, 'melee');
      if (!k.heat && now.over > 0 && !(v.over > 0)) learn(p, s, 'heat');
      if (!k.vault && p.vault) learn(p, s, 'vault');
      if (!k.map && G.mapSeen) learn(p, s, 'map');
      if (!k.gadget && now.pock < v.pock) learn(p, s, 'gadget');
      if (!k.pick && (now.own > v.own || now.gun !== v.gun)) learn(p, s, 'pick');
      if (!k.shop && now.own + (now.gun !== v.gun ? 1 : 0) >= v.own && now.echo < v.echo && G.room && G.room.type === 'shop') learn(p, s, 'shop');
      if (!k.revive && v.down && !now.down && !p.downed) learn(p, s, 'revive');
      if (now.graft > v.graft) s.newGraft = true;
    }
    function update(dt) {
      if (!G.run || !Array.isArray(G.players)) return;
      if (run !== G.run) { run = G.run; P = [fresh(), fresh()]; }
      const swap = room !== G.room; room = G.room;
      const fight = (G.enemies || []).some((e) => !e.dead), talking = !!radio.cur || radio.q.some((q) => q.delay < 1.5);
      for (const p of G.players) {
        const s = P[p.id ? 1 : 0];
        s.time += dt;
        watch(p, s, dt);
        for (const id in s.rest) s.rest[id] -= dt;
        const c = s.cur, card = !!p.near && !p.downed;      // an item card is open for this player: the hint waits and steps aside
        if (c) {
          c.hide = clamp((c.hide || 0) + (card && !c.out ? dt : -dt) * 6);
          if (card && !c.out) continue;
          c.t += dt;
          if (c.out) { if ((c.out += dt) > (c.done ? 0.85 : 0.3)) { s.cur = null; if (c.id === 'glitch') s.newGraft = false; } continue; }
          const l = BY[c.id];
          const over = c.t > LAST || p.downed || (swap && !l.now) || (!l.now && radio.cur) || (l.calm && fight) || (c.id === 'revive' && !l.when(p, s)) || (c.id === 'heat' && c.t > 4.5 && !l.when(p, s));
          if ((c.id === 'glitch' || l.told) && c.t > 6.5) { learn(p, s, c.id); c.done = false; }
          else if (over) { c.out = 0.001; s.gap = 6; s.rest[c.id] = 45; if (s.shows[c.id] >= MAXSHOW) learn(p, s, c.id); }
          if (c.out || l.now) continue;
        }
        s.gap -= dt;
        if (p.downed) continue;
        for (const l of LESSONS) {
          if (s.has[l.id] || s.rest[l.id] > 0 || (c && c.id === l.id)) continue;
          if (card || (!l.now && (c || s.gap > 0 || talking || bossOn() || (l.calm && fight) || swap))) continue;
          if (!l.when(p, s)) continue;
          s.cur = { id: l.id, t: 0, out: 0, done: false, key: l.key ? keyOf(p, l.key) : '', act: typeof l.act === 'function' ? l.act(p) : l.act, who: l.mom ? 'TALLY' : p.id ? 'ONE' : 'TWO', text: l.mom || l.say[p.id ? 1 : 0], bad: l.bad };
          s.shows[l.id] = (s.shows[l.id] || 0) + 1;
          sfx('menu_move');
          break;
        }
      }
    }
    // a small card under that player's own status panel
    function draw(ctx) {
      const list = G.players || [], cam = G.cam || { x: 0, y: 0 };
      for (const p of list) {
        const c = P[p.id ? 1 : 0].cur;
        if (!c) continue;
        const hb = G.ui && G.ui.hudBottom ? Number(G.ui.hudBottom[p.id ? 1 : 0]) || 0 : 0;      // below the HUD corner (and its fault list)
        const W0 = 232, X = p.id ? PW() - 12 - W0 : 12, Y = Math.max(list.length > 1 ? 236 : 214, hb + 12), who = cast(c.who), acc = c.bad ? '#ff7a6b' : heroCol(p.id ? 1 : 0);
        const lines = wrap(ctx, c.text, W0 - 24, 14.5, 600), kw = c.key ? tw(ctx, c.key, 13, 700, 0.3) + 14 : 0;
        const acts = wrap(ctx, (c.bad ? 'Catch: ' : '') + c.act, c.key && kw < 112 ? W0 - 24 - kw - 8 : W0 - 24, 13.5, 700), below = kw >= 112;
        const H = 30 + lines.length * 17 + 8 + (below ? 24 : 0) + Math.max(c.key && !below ? 22 : 0, acts.length * 16 + 4) + 6;
        let a = clamp(c.t / 0.18); if (c.out) a = clamp(((c.done ? 0.85 : 0.3) - c.out) / 0.25);
        a *= 1 - (c.hide || 0); if (a <= 0) continue;
        let under = 0;
        for (const q of list) { const x = q.x - cam.x, y = q.y - cam.y; if (x > X - 16 && x < X + W0 + 16 && y > Y - 10 && y < Y + H + 34) under = 1; }
        c.dim = lerp(c.dim == null ? 1 : c.dim, under ? 0.3 : 1, 0.15);
        ctx.save();
        ctx.globalAlpha = a * c.dim;
        ctx.translate((1 - ease(c.t / 0.22)) * (p.id ? 20 : -20), 0);
        box(ctx, X, Y, W0, H, 5); ctx.fillStyle = 'rgba(20,14,9,0.88)'; ctx.fill();
        ctx.strokeStyle = 'rgba(255,236,210,0.14)'; ctx.lineWidth = 1; ctx.stroke();
        ctx.fillStyle = A(c.done ? '#9be86a' : acc, 0.8); ctx.fillRect(p.id ? X + W0 - 2 : X, Y + 10, 2, H - 20);
        txt(ctx, c.who === 'TALLY' ? 'MOM' : who.name, X + 12, Y + 19, 12, who.col, 'left', 700, 1.4);
        let y = Y + 37;
        for (const l of lines) { txt(ctx, l, X + 12, y, 14.5, C.white, 'left', 600); y += 17; }
        y += 4;
        if (c.done) {
          ctx.strokeStyle = '#9be86a'; ctx.lineWidth = 3; ctx.lineCap = 'round';
          ctx.beginPath(); ctx.moveTo(X + 14, y + 2); ctx.lineTo(X + 19, y + 7); ctx.lineTo(X + 28, y - 5); ctx.stroke();
          txt(ctx, 'Got it', X + 36, y + 7, 14, '#9be86a', 'left', 700);
        } else {
          let x = X + 12;
          if (c.key) {
            box(ctx, x, y - 9, kw, 20, 5); ctx.fillStyle = '#f1e5d3'; ctx.fill();
            txt(ctx, c.key, x + kw / 2, y + 5.5, 13, '#1d1712', 'center', 700, 0.3);
            if (below) y += 24; else x += kw + 8;
          }
          for (const l of acts) { txt(ctx, l, x, y + 5.5, 13.5, c.bad ? '#ff9a8c' : C.gold, 'left', 700); y += 16; }
        }
        ctx.restore();
      }
    }
    return {
      update, draw, LESSONS, KEYS, device, state: () => P,
      reset() { P = [fresh(), fresh()]; run = G.run; },
      busy: () => P.some((s) => !!s.cur),
      // is someone who can act still missing this lesson? then the radio leaves the explaining to it
      wants: (id) => (G.players || []).some((p) => !p.downed && !known(p)[id]),
    };
  })();

  // ================================================================
  // workshop look (shared with the menus through G.ui, with a plain fallback for every piece)
  // ================================================================
  const W = { white: '#fff7ea', text: '#f1e5d3', dim: '#cdbda5', faint: '#a3968a', amber: '#ffb547', dark: '#17120e', ink: '#2b1d10', ink2: '#6b5338' };
  const STEEL_ACC = ['#8fdc9c', '#ffc35a', '#cbb0ff', '#dfe6e4', '#ff8a6a'], INK_ACC = ['#1c6b42', '#94530a', '#5f3c9e', '#46565b', '#a8321f'];      // places 0-3, creatures: on steel, on paper
  function shop(name, ...a) {
    const f = G.ui && G.ui[name];
    if (typeof f !== 'function') return false;
    a[0].save();
    try { f(...a); return true; } catch (e) { warn(e); return false; } finally { a[0].restore(); }
  }
  function box(ctx, x, y, w, h, r) { ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(x, y, w, h, r); else ctx.rect(x, y, w, h); }
  function wall(ctx, t, o) {
    if (shop('backdrop', ctx, t, o)) return;
    ctx.fillStyle = vgrad(ctx, [[0, '#4a4039'], [0.35, '#3a322c'], [0.36, '#9a673a'], [0.85, '#7a4e2a'], [0.86, '#2e2722'], [1, '#231d19']]); ctx.fillRect(-EX(), 0, VW + 2 * EX(), VH);
  }
  function plate(ctx, x, y, w, h, acc, o) {
    if (shop('plate', ctx, x, y, w, h, acc, o)) return;
    box(ctx, x, y, w, h, 8); ctx.fillStyle = '#3b3734'; ctx.fill(); ctx.strokeStyle = W.dark; ctx.lineWidth = 2; ctx.stroke();
    if (acc) { ctx.fillStyle = acc; ctx.fillRect(x + 22, y - 2, 60, 4); }
  }
  // a sheet of catalogue paper: flat shadow, warm cream, a few fibres
  function paper(ctx, x, y, w, h, o) {
    o = o || {};
    ctx.fillStyle = 'rgba(15,8,2,0.38)'; ctx.fillRect(x + 3, y + 6, w, h);
    const g = ctx.createLinearGradient(x, y, x, y + h);
    g.addColorStop(0, '#f8eed6'); g.addColorStop(1, '#ead9b6');
    ctx.fillStyle = g; ctx.fillRect(x, y, w, h);
    const r = rng(o.seed || 31);
    for (let i = 0; i < 46; i++) { ctx.fillStyle = r() < 0.5 ? 'rgba(120,80,30,0.10)' : 'rgba(255,255,255,0.35)'; ctx.fillRect(x + 4 + r() * (w - 14), y + 4 + r() * (h - 8), 2 + r() * 6, 1); }
    ctx.strokeStyle = 'rgba(70,45,18,0.55)'; ctx.lineWidth = 1; ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
  }
  function screw(ctx, x, y, r, rot) {
    if (shop('bolt', ctx, x, y, r, rot)) return;
    ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fillStyle = '#b9b2a8'; ctx.fill(); ctx.strokeStyle = W.dark; ctx.lineWidth = 1.5; ctx.stroke();
  }
  // bulldog clip holding the top of a page
  function clip(ctx, x, y) {
    ctx.save(); ctx.translate(x, y);
    ctx.strokeStyle = W.dark; ctx.lineWidth = 7; ctx.beginPath(); ctx.arc(0, -13, 9, Math.PI * 0.95, Math.PI * 2.05); ctx.stroke();
    ctx.strokeStyle = '#a39b90'; ctx.lineWidth = 3.4; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-34, -12); ctx.lineTo(34, -12); ctx.lineTo(44, 9); ctx.lineTo(-44, 9); ctx.closePath();
    const g = ctx.createLinearGradient(0, -12, 0, 9); g.addColorStop(0, '#ffca73'); g.addColorStop(1, '#c9772a');
    ctx.fillStyle = g; ctx.fill(); ctx.strokeStyle = W.dark; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = 'rgba(255,245,220,0.5)'; ctx.fillRect(-30, -9, 60, 2);
    ctx.restore();
  }

  // ================================================================
  // log card: a note on a steel clipboard
  // ================================================================
  function logCard(ctx, log, a) {
    if (!log) return;
    a = clamp(a == null ? 1 : Number(a));
    const full = LOG_BY_ID[log.id] || {}, fl = FLOOR[full.f || 0], w = 600, x = (VW - w) / 2;
    const lines = wrap(ctx, log.text, w - 60, 18, 600);
    const bodyH = lines.reduce((s, l) => s + (l ? 25 : 12.5), 0);
    const h = 108 + bodyH + 50, y = Math.round((VH - h) / 2) + (1 - ease(a)) * 14 + 6;
    ctx.save();
    ctx.globalAlpha = a;
    if (!shop('overlay', ctx, 0.7)) { ctx.fillStyle = 'rgba(30,23,17,0.7)'; ctx.fillRect(-EX(), 0, VW + 2 * EX(), VH); }
    ctx.globalAlpha = a;
    const ink = INK_ACC[full.f || 0];
    plate(ctx, x - 16, y - 16, w + 32, h + 32, null, { stripe: false });
    paper(ctx, x, y, w, h, { seed: 7 + (full.n || 0) });
    clip(ctx, VW / 2, y - 6);
    portrait(ctx, full.face || 'NOTE', x + 28, y + 24, 60, 0.4, 0);
    txt(ctx, fit(ctx, log.title, w - 200, 26, 700, 0.5), x + 106, y + 52, 26, W.ink, 'left', 700, 0.5);
    txt(ctx, fit(ctx, log.speaker, w - 140, 14, 600), x + 106, y + 75, 14, ink, 'left', 700, 0.5);
    if (full.n) txt(ctx, `NOTE ${full.n} / ${logsNow().length}`, x + w - 24, y + 30, 12, W.ink2, 'right', 700, 2);
    ctx.fillStyle = A(ink, 0.45); ctx.fillRect(x + 28, y + 98, w - 56, 1.5);
    typed(ctx, lines, 1e9, x + 30, y + 126, 25, 18, W.ink, 600);
    { const kw = keyWords(); txt(ctx, (kw.ok === 'ENTER' ? 'F or Enter' : kw.ok === 'A' ? 'A or X' : 'Cross or Square') + ' to close', x + w / 2, y + h - 18, 13, W.ink2, 'center', 700, 1); }
    ctx.restore();
  }

  // ================================================================
  // scene art: props
  // ================================================================
  function stars(ctx, seed, n, yMax, a) {
    const r = rng(seed);
    for (let i = 0; i < n; i++) {
      const x = r() * VW, y = Math.pow(r(), 1.3) * yMax, s = r();
      ctx.fillStyle = `rgba(${210 + r() * 45 | 0},${225 + r() * 30 | 0},255,${(0.25 + s * 0.75) * a * (1 - y / yMax * 0.7)})`;
      ctx.fillRect(x, y, s > 0.93 ? 2.2 : 1.2, s > 0.93 ? 2.2 : 1.2);
    }
  }
  // Tarry's three hills, the middle one with a notch. The same outline returns on every floor of the story.
  function hills(ctx, base, col, rim) {
    ctx.beginPath();
    ctx.moveTo(-10, VH); ctx.lineTo(-10, base - 4);
    ctx.bezierCurveTo(60, base - 20, 110, base - 70, 175, base - 72);
    ctx.bezierCurveTo(240, base - 74, 270, base - 24, 330, base - 34);
    ctx.bezierCurveTo(380, base - 48, 410, base - 104, 452, base - 122);
    ctx.lineTo(470, base - 84); ctx.lineTo(486, base - 82); ctx.lineTo(502, base - 126);
    ctx.bezierCurveTo(560, base - 108, 590, base - 40, 640, base - 30);
    ctx.bezierCurveTo(700, base - 26, 730, base - 88, 800, base - 90);
    ctx.bezierCurveTo(870, base - 90, 900, base - 30, 970, base - 18);
    ctx.lineTo(970, VH); ctx.closePath();
    ctx.fillStyle = col; ctx.fill();
    if (rim) { ctx.strokeStyle = rim; ctx.lineWidth = 1.6; ctx.stroke(); }
  }
  function house(ctx, x, base, w, h, roof, col, win, r) {
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.moveTo(x, base); ctx.lineTo(x, base - h);
    if (roof === 0) { ctx.lineTo(x + w / 2, base - h - w * 0.42); ctx.lineTo(x + w, base - h); }
    else if (roof === 1) { ctx.lineTo(x, base - h - w * 0.3); ctx.lineTo(x + w, base - h); }
    else ctx.lineTo(x + w, base - h);
    ctx.lineTo(x + w, base); ctx.closePath(); ctx.fill();
    if (roof !== 1 && r() > 0.45) ctx.fillRect(x + w * 0.68, base - h - w * 0.42, 5, w * 0.36);
    if (!win) return;
    for (let wy = base - h + 8; wy < base - 9; wy += 14) for (let wx = x + 6; wx < x + w - 8; wx += 11) {
      if (r() < 0.38) continue;
      ctx.fillStyle = A(win, 0.55 + r() * 0.45);
      ctx.fillRect(wx, wy, 4.5, 6);
    }
  }
  // the town, in two rows, with its chapel and clock tower
  function town(ctx, base, o) {
    const r = rng(o.seed || 77);
    for (let x = 20; x < 930;) { const w = 26 + r() * 28; house(ctx, x, base - 8, w, 20 + r() * 26, r() * 3 | 0, o.back, o.win && r() > 0.3 ? o.win : null, r); x += w + 2 + r() * 8; }
    // chapel
    ctx.fillStyle = o.front;
    ctx.fillRect(232, base - 44, 62, 46);
    ctx.beginPath(); ctx.moveTo(226, base - 44); ctx.lineTo(263, base - 70); ctx.lineTo(300, base - 44); ctx.fill();
    ctx.fillRect(212, base - 72, 22, 74);
    ctx.beginPath(); ctx.moveTo(209, base - 72); ctx.lineTo(223, base - 114); ctx.lineTo(237, base - 72); ctx.fill();
    if (o.win) { ctx.fillStyle = A(o.win, 0.9); for (const cx of [246, 262, 278]) { ctx.beginPath(); ctx.arc(cx, base - 26, 4, Math.PI, 0); ctx.lineTo(cx + 4, base - 12); ctx.lineTo(cx - 4, base - 12); ctx.fill(); } }
    // clock tower
    ctx.fillStyle = o.front;
    ctx.fillRect(676, base - 104, 34, 106);
    ctx.beginPath(); ctx.moveTo(671, base - 104); ctx.lineTo(693, base - 134); ctx.lineTo(715, base - 104); ctx.fill();
    for (let x = 0; x < 950;) {
      const w = 30 + r() * 34, h = 18 + r() * 24;
      if (!(x + w > 205 && x < 304) && !(x + w > 670 && x < 716)) house(ctx, x, base + 4, w, h, r() * 3 | 0, o.front, o.win, r);
      x += w + r() * 10;
    }
    ctx.fillStyle = o.front; ctx.fillRect(0, base, VW, 40);
  }
  function clock(ctx, x, y, r, h, m, face, ink) {
    ctx.save();
    ctx.translate(x, y);
    ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.fillStyle = face; ctx.fill();
    ctx.strokeStyle = ink; ctx.lineWidth = Math.max(1, r * 0.07); ctx.stroke();
    if (r > 20) for (let i = 0; i < 12; i++) {
      const a = i * TAU / 12, q = i % 3 ? 0.86 : 0.76;
      ctx.lineWidth = i % 3 ? r * 0.025 : r * 0.06;
      ctx.beginPath(); ctx.moveTo(Math.sin(a) * r * q, -Math.cos(a) * r * q); ctx.lineTo(Math.sin(a) * r * 0.93, -Math.cos(a) * r * 0.93); ctx.stroke();
    }
    ctx.lineCap = 'round';
    const ha = (h % 12 + m / 60) * TAU / 12, ma = m * TAU / 60;
    ctx.lineWidth = r * 0.1; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(Math.sin(ha) * r * 0.48, -Math.cos(ha) * r * 0.48); ctx.stroke();
    ctx.lineWidth = r * 0.06; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(Math.sin(ma) * r * 0.74, -Math.cos(ma) * r * 0.74); ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 0, r * 0.07, 0, TAU); ctx.fillStyle = ink; ctx.fill();
    ctx.restore();
  }
  // winch frame standing over the shaft, with both lines running down
  function winch(ctx, x, base, s, col, t) {
    ctx.save();
    ctx.translate(x, base); ctx.scale(s, s);
    ctx.strokeStyle = col; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.lineWidth = 6; ctx.beginPath(); ctx.moveTo(-92, 14); ctx.lineTo(-22, -150); ctx.lineTo(22, -150); ctx.lineTo(92, 14); ctx.stroke();
    ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(-70, -36); ctx.lineTo(70, -36); ctx.moveTo(-48, -88); ctx.lineTo(48, -88); ctx.moveTo(-70, -36); ctx.lineTo(48, -88); ctx.moveTo(70, -36); ctx.lineTo(-48, -88); ctx.stroke();
    for (const sx of [-17, 17]) {
      ctx.save(); ctx.translate(sx, -156); ctx.rotate(t * 0.6 * Math.sign(sx));
      ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(0, 0, 14, 0, TAU); ctx.moveTo(-14, 0); ctx.lineTo(14, 0); ctx.moveTo(0, -14); ctx.lineTo(0, 14); ctx.stroke(); ctx.restore();
    }
    [heroCol(0), heroCol(1)].forEach((c, i) => {
      const lx = i ? 17 : -17;
      ctx.strokeStyle = A(c, 0.3); ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(lx, -142); ctx.lineTo(lx, 8); ctx.stroke();
      ctx.strokeStyle = c; ctx.lineWidth = 1.8; ctx.beginPath(); ctx.moveTo(lx, -142); ctx.lineTo(lx, 8); ctx.stroke();
    });
    ctx.restore();
  }
  function shaft(ctx, x, y, rx, ry, col, rim) {
    ctx.save();
    ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
    ctx.fillStyle = '#010204'; ctx.fill();
    const g = ctx.createRadialGradient(x, y + ry * 0.7, 2, x, y, rx);
    g.addColorStop(0, A(col, 0.75)); g.addColorStop(0.6, A(col, 0.12)); g.addColorStop(1, A(col, 0));
    ctx.fillStyle = g; ctx.fill();
    ctx.lineWidth = 4; ctx.strokeStyle = rim; ctx.stroke();
    ctx.restore();
  }
  function person(ctx, x, y, s, col, o) {
    // small standing townsperson
    o = o || {};
    ctx.save(); ctx.translate(x, y); ctx.scale(s * (o.flip ? -1 : 1), s);
    ctx.fillStyle = col;
    ctx.beginPath(); ctx.arc(0, -31, 5, 0, TAU); ctx.fill();
    if (o.hat) ctx.fillRect(-7, -35, 14, 2.4);
    ctx.beginPath(); ctx.moveTo(-6, -25); ctx.quadraticCurveTo(0, -28, 6, -25); ctx.lineTo(7, -10); ctx.lineTo(4, -9); ctx.lineTo(4, 0); ctx.lineTo(1, 0); ctx.lineTo(0, -8); ctx.lineTo(-1, 0); ctx.lineTo(-4, 0); ctx.lineTo(-4, -9); ctx.lineTo(-7, -10); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = col; ctx.lineWidth = 3; ctx.lineCap = 'round';
    if (o.arm != null) { ctx.beginPath(); ctx.moveTo(5, -23); ctx.lineTo(5 + Math.cos(o.arm) * 13, -23 - Math.sin(o.arm) * 13); ctx.stroke(); }
    if (o.arm2 != null) { ctx.beginPath(); ctx.moveTo(-5, -23); ctx.lineTo(-5 - Math.cos(o.arm2) * 13, -23 - Math.sin(o.arm2) * 13); ctx.stroke(); }
    if (o.bag) ctx.fillRect(7, -10, 8, 9);
    ctx.restore();
  }
  // The brothers themselves: the real robots from hero.js, one stand-in player object each so their springs and steps carry on
  // from frame to frame. (x, y) is the ground between the feet. o.aim = where he faces (0 right, PI/2 toward us),
  // o.pose = 'ride' (one hand up on the line), 'sit' or 'leap' (o.k = 0..1), o.move = legs follow x, o.tint / o.dim = scene light.
  const BRO = [0, 1].map((id) => ({ id, x: 0, y: 0, vx: 0, vy: 0, aim: 0, look: null, color: '#fff', sinceFire: 9, meleeCd: 0, dashT: 0, inv: 0, hurtT: 0, shield: 0, z: 0, landT: 0, downed: false, trail: [], r: 10 }));
  const broArt = [null, null];
  let broBad = false;
  function robot(ctx, x, y, s, col, o) {
    o = o || {};
    const i = o.two ? 1 : 0, a = o.alpha == null ? 1 : o.alpha;
    if (a <= 0) return;
    if (!broBad && G.art && typeof G.art.drawPlayer === 'function') {
      try { realRobot(ctx, i, x, y, s, o, a); light(ctx, x, y - 34 * s, 24 * s, col, 0.14 * a); return; } catch (err) { broBad = true; warn(err); }
    }
    ctx.save(); ctx.globalAlpha *= a; lineRobot(ctx, x, y, s, col, o); ctx.restore();
  }
  function realRobot(ctx, i, x, y, s, o, a) {
    const p = BRO[i], t = (typeof performance !== 'undefined' ? performance.now() : Date.now()) / 1000, dt = clamp(t - (p.t || 0), 0, 0.05), k = o.k == null ? 0.5 : o.k, dir = o.flip ? -1 : 1;
    p.t = t;
    const nx = x / s, ny = y / s - 11, vx = o.move && dt > 0.001 ? clamp((nx - p.x) / dt, -300, 300) : 0;
    p.vx = o.move ? lerp(p.vx, vx, 0.3) : 0; p.x = nx; p.y = ny;
    p.noGun = !o.gun;                               // two ordinary hands, except on the way down to a fight
    p.look = lookOf(i); p.color = heroCol(i); p.aim = o.aim != null ? o.aim : o.flip ? Math.PI - 0.85 : 0.85;
    p.vault = o.pose === 'ride' ? { k: 0.42 + Math.sin(t * 1.7 + i * 2) * 0.07, dx: dir, dy: 0, style: 'hurdle', side: dir }
      : o.pose === 'sit' ? { k: 0.5 + Math.sin(t * 0.9 + i) * 0.02, dx: dir, dy: 0.5, style: 'slide', side: i ? -1 : 1 }
      : o.pose === 'leap' && k > 0 && k < 1 ? { k, dx: dir, dy: 0, style: 'hurdle', side: dir } : null;
    // painted on his own little canvas first, so the scene's light can fall on him and nothing else
    const m = ctx.getTransform ? ctx.getTransform() : { a: 1, b: 0 }, q = clamp(s * Math.hypot(m.a, m.b), 1, 9), W0 = 112, H0 = 92, w = Math.ceil(W0 * q), h = Math.ceil(H0 * q);
    const c = broArt[i] || (broArt[i] = document.createElement('canvas'));
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    const g = c.getContext('2d');
    g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1; g.clearRect(0, 0, w, h);
    g.setTransform(q, 0, 0, q, (W0 / 2 - nx) * q, (H0 - 26 - ny) * q);
    g.save(); G.art.drawPlayer(g, p, t); g.restore();
    g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'source-atop';
    if (o.tint) { g.fillStyle = A(o.tint, o.dim == null ? 0.22 : o.dim); g.fillRect(0, 0, w, h); }
    const sh = g.createLinearGradient(0, h * 0.35, 0, h * 0.85); sh.addColorStop(0, 'rgba(8,6,18,0)'); sh.addColorStop(1, 'rgba(8,6,18,0.34)'); g.fillStyle = sh; g.fillRect(0, 0, w, h);
    ctx.save(); ctx.globalAlpha *= a;
    if (o.pose !== 'ride' && !o.noShadow) { ctx.fillStyle = 'rgba(0,0,0,0.38)'; ctx.beginPath(); ctx.ellipse(x, (o.ground || y) - s * 0.5, 13 * s, 3.6 * s, 0, 0, TAU); ctx.fill(); }
    ctx.drawImage(c, x - W0 / 2 * s, y - (H0 - 15) * s, W0 * s, H0 * s);
    ctx.restore();
  }
  function lineRobot(ctx, x, y, s, col, o) {
    // plain fallback when hero.js cannot draw. Salvage robot: dark body, colored edge light. The brothers share a square-jawed head; ONE has a straight aerial, TWO a bent one.
    o = o || {};
    const body = o.body || '#0b131c', two = !!o.two;
    ctx.save(); ctx.translate(x, y); ctx.scale(s * (o.flip ? -1 : 1), s); ctx.rotate(o.rot || 0);
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    const lw = o.lw || 1.1;
    const part = (fn) => { ctx.beginPath(); fn(); ctx.fillStyle = body; ctx.fill(); ctx.strokeStyle = A(col, 0.85); ctx.lineWidth = lw; ctx.stroke(); };
    const limb = (pts, w) => {
      ctx.beginPath(); pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
      ctx.strokeStyle = A(col, 0.85); ctx.lineWidth = w + lw * 2; ctx.stroke(); ctx.strokeStyle = body; ctx.lineWidth = w; ctx.stroke();
    };
    const sw = o.swing || 0;
    if (o.sit) { limb([[-3, -10], [6, -9], [8, 0]], 3.4); limb([[2, -10], [11, -9], [13, 0]], 3.4); }
    else if (o.climb) { limb([[-4, -10], [-9, -4], [-6, 3]], 3.4); limb([[4, -10], [9, -5], [8, 2]], 3.4); }
    else { limb([[-4, -10], [-5 - sw, -5], [-5, 0]], 3.4); limb([[4, -10], [5 + sw, -5], [5, 0]], 3.4); }
    if (o.climb) limb([[5, -23], [8, -30], [1, -36]], 3);
    else limb([[7, -23], [10 + (o.reach || 0) * 4, -17 - (o.reach || 0) * 6], [10 + (o.reach || 0) * 10, -11 - (o.reach || 0) * 12]], 3);
    part(() => { ctx.roundRect ? ctx.roundRect(-8, -26, 16, 17, 3.5) : ctx.rect(-8, -26, 16, 17); });
    limb([[-7, -23], [-11, -17], [-10, -11]], 3);
    part(() => { ctx.moveTo(-7.5, -39); ctx.lineTo(-5.5, -41); ctx.lineTo(6, -41); ctx.lineTo(8, -39); ctx.lineTo(8, -31); ctx.lineTo(5.5, -28); ctx.lineTo(-5, -28); ctx.lineTo(-7.5, -31); ctx.closePath(); });
    ctx.fillStyle = col; ctx.fillRect(-1.5, -37, 3, 4.4); ctx.fillRect(3, -37, 3, 4.4);
    ctx.fillStyle = A(col, 0.75); ctx.beginPath(); ctx.arc(0, -18, 2, 0, TAU); ctx.fill();
    ctx.strokeStyle = A(col, 0.85); ctx.lineWidth = lw; ctx.beginPath(); ctx.moveTo(-4, -41); if (two) ctx.lineTo(-4.5, -45); ctx.lineTo(two ? -8 : -5, -47); ctx.stroke();
    ctx.beginPath(); ctx.arc(two ? -9 : -5, two ? -47.5 : -48, 1.3, 0, TAU); ctx.fill();
    ctx.restore();
    light(ctx, x + 2 * s, y - 35 * s, 20 * s, col, 0.28);
  }
  function hullPath(ctx) {
    ctx.beginPath();
    ctx.moveTo(-205, -14);
    ctx.bezierCurveTo(-190, -58, -90, -74, 20, -68);
    ctx.bezierCurveTo(116, -62, 186, -34, 224, 6);
    ctx.bezierCurveTo(184, 38, 92, 56, 0, 58);
    ctx.bezierCurveTo(-100, 60, -186, 44, -205, 20);
    ctx.closePath();
  }
  function ship(ctx, x, y, s, rot, o) {
    const rim = o.rim || C.p1, body = o.body || '#0c1720', r = rng(9);
    ctx.save(); ctx.translate(x, y); ctx.rotate(rot || 0); ctx.scale(s, s);
    ctx.lineJoin = 'round';
    const lw = (o.lw || 1.6) / s;
    ctx.fillStyle = o.fin || body; ctx.strokeStyle = A(rim, 0.8); ctx.lineWidth = lw;
    for (const pts of [[[-196, -30], [-250, -116], [-206, -112], [-116, -62]], [[-140, 50], [-186, 104], [-146, 104], [-54, 56]]]) {
      ctx.beginPath(); pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.closePath(); ctx.fill(); ctx.stroke();
    }
    ctx.beginPath(); ctx.moveTo(40, -66); ctx.quadraticCurveTo(54, -96, 88, -90); ctx.quadraticCurveTo(116, -82, 128, -50); ctx.closePath(); ctx.fill(); ctx.stroke();
    // engine bells
    for (const ey of [-8, 22]) { ctx.beginPath(); ctx.moveTo(-200, ey - 11); ctx.lineTo(-232, ey - 16); ctx.lineTo(-232, ey + 16); ctx.lineTo(-200, ey + 11); ctx.closePath(); ctx.fill(); ctx.stroke(); }
    hullPath(ctx);
    const g = ctx.createLinearGradient(0, -74, 0, 60);
    g.addColorStop(0, o.top || '#1d3442'); g.addColorStop(0.55, body); g.addColorStop(1, '#05090e');
    ctx.fillStyle = g; ctx.fill(); ctx.stroke();
    ctx.save(); hullPath(ctx); ctx.clip();
    ctx.strokeStyle = A(rim, 0.2); ctx.lineWidth = lw * 0.8;
    for (const k of [-44, -6, 34]) { ctx.beginPath(); ctx.moveTo(-210, k); ctx.quadraticCurveTo(20, k * 1.25, 230, 6); ctx.stroke(); }
    for (let i = 0; i < 11; i++) { const px = -190 + i * 38; ctx.beginPath(); ctx.moveTo(px, -80); ctx.quadraticCurveTo(px + 14, 0, px, 64); ctx.stroke(); }
    if (o.holes) for (let i = 0; i < o.holes; i++) { const hx = -140 + r() * 280, hy = -40 + r() * 76; ctx.fillStyle = '#020407'; ctx.beginPath(); for (let k = 0; k < 7; k++) { const a = k * TAU / 7, q = 8 + r() * 13; ctx.lineTo(hx + Math.cos(a) * q * 1.4, hy + Math.sin(a) * q); } ctx.closePath(); ctx.fill(); ctx.strokeStyle = A(rim, 0.4); ctx.stroke(); }
    if (o.patches) for (let i = 0; i < o.patches; i++) { ctx.save(); ctx.translate(-150 + r() * 290, -36 + r() * 66); ctx.rotate((r() - 0.5) * 0.4); ctx.fillStyle = ['#4a3a24', '#2b4a48', '#51303a'][i % 3]; ctx.fillRect(-13, -9, 26, 18); ctx.strokeStyle = 'rgba(255,225,170,0.5)'; ctx.strokeRect(-13, -9, 26, 18); ctx.restore(); }
    ctx.restore();
    const lit = o.lit || 0;
    for (let row = 0; row < 2; row++) for (let i = 0; i < 18; i++) {
      const wx = -150 + i * 17, wy = (row ? 12 : -26) + Math.pow((wx - 20) / 190, 2) * (row ? -4 : 12);
      const on = lit > 0 && (i + row * 18) / 36 < lit;
      ctx.fillStyle = on ? A(o.win || '#ffd98a', 0.95) : 'rgba(0,0,0,0.55)';
      ctx.fillRect(wx, wy, 7, 5);
    }
    ctx.restore();
  }
  // a guardian, drawn with its real in-game art when that is available
  const badArt = new Set();
  function creature(ctx, def, x, y, size, t, key) {
    if (!def || typeof def.draw !== 'function' || badArt.has(key)) return false;
    const r = def.r || 14, k = size / r;
    const e = { x: 0, y: 0, vx: 0, vy: 0, r, hp: 100, maxHp: 100, t, seed: 1, ang: 0, rot: t, flash: 0, phase: 0, trail: [], tm: {}, st: 0, state: '', elite: false, isBoss: r > 30, dead: false, spawnT: 0, def, color: def.color, bc: def.bc, type: key };
    ctx.save();
    try {
      if (def.init) { const keep = { rot: e.rot, t: e.t }; def.init(e); Object.assign(e, { rot: keep.rot, t: keep.t, face: 0, tele: null, trail: [], intro: 0, dying: 0, trans: 0, phaseAge: 99 }); for (const q in e) if (/^(cd|cd2|charge|pulse|fire|k)$/.test(q)) e[q] = q[0] === 'c' && q !== 'charge' ? 2 : 0; }
      ctx.translate(x, y); ctx.scale(k, k);
      def.draw(ctx, e);
      ctx.restore();
      return true;
    } catch (err) {
      badArt.add(key); warn(err);
      ctx.restore();
      return false;
    }
  }
  function rings(ctx, x, y, r, t, col, n, open) {
    // the Recurrent, large: dials inside dials. open 0..1 lets them drift apart.
    ctx.save(); ctx.translate(x, y);
    for (let i = 0; i < n; i++) {
      const q = r * (1 - i * 0.14), dir = i % 2 ? -1 : 1;
      ctx.save();
      ctx.translate(Math.cos(i * 2.4) * open * r * 0.5, Math.sin(i * 2.4) * open * r * 0.32);
      ctx.scale(1, 1 - open * 0.25 * (i % 3));
      ctx.rotate(t * 0.12 * dir * (1 + i * 0.35) + i);
      ctx.globalAlpha = (1 - open * 0.45) * (0.95 - i * 0.09);
      ctx.strokeStyle = i % 2 ? col : '#ffd6f4'; ctx.lineWidth = i % 2 ? 5 : 2;
      ctx.setLineDash(i % 2 ? [q * 0.9, q * 0.16] : [q * 0.05, q * 0.055]);
      ctx.beginPath(); ctx.arc(0, 0, q, 0, TAU * (1 - open * 0.18)); ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  }
  function hourKey(ctx, x, y, s, col) {
    ctx.save(); ctx.translate(x, y); ctx.scale(s, s); ctx.rotate(-0.5);
    ctx.strokeStyle = col; ctx.lineWidth = 4; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.arc(0, -16, 11, 0, TAU); ctx.moveTo(0, -5); ctx.lineTo(0, 26); ctx.moveTo(0, 18); ctx.lineTo(9, 18); ctx.moveTo(0, 26); ctx.lineTo(11, 26); ctx.stroke();
    ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(0, -16); ctx.lineTo(0, -23); ctx.moveTo(0, -16); ctx.lineTo(5, -14); ctx.stroke();
    ctx.restore();
  }
  function terminal(ctx, x, y, s, t, o) {
    // Tally's cabinet; (x, y) is the middle of its base
    o = o || {};
    const col = '#a9b8ff', body = '#141c30';      // Mom looks the same wherever she is drawn, and matches her radio portrait
    ctx.save(); ctx.translate(x, y); ctx.scale(s, s);
    ctx.lineJoin = 'round'; ctx.lineWidth = 2.5;
    ctx.fillStyle = body; ctx.strokeStyle = A(col, 0.7);
    ctx.beginPath(); ctx.moveTo(-62, 0); ctx.lineTo(-52, -78); ctx.lineTo(52, -78); ctx.lineTo(62, 0); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.fillStyle = A(col, 0.28); for (let r = 0; r < 3; r++) for (let i = 0; i < 8; i++) ctx.fillRect(-41 + i * 10.6 - r, -58 + r * 11, 7.4, 6.4);
    ctx.fillStyle = A(C.gold, 0.8); ctx.fillRect(36, -18, 9, 5); ctx.fillStyle = A(C.danger, 0.8); ctx.fillRect(-45, -18, 9, 5);
    ctx.fillStyle = body;
    ctx.beginPath(); ctx.moveTo(-60, -86); ctx.lineTo(-54, -178); ctx.lineTo(54, -178); ctx.lineTo(60, -86); ctx.closePath(); ctx.fill(); ctx.stroke();
    const g = ctx.createRadialGradient(0, -132, 4, 0, -132, 62);
    g.addColorStop(0, A(col, o.dim ? 0.25 : 0.6)); g.addColorStop(1, A(col, o.dim ? 0.06 : 0.16));
    ctx.fillStyle = '#041018'; ctx.fillRect(-46, -170, 92, 76); ctx.fillStyle = g; ctx.fillRect(-46, -170, 92, 76);
    tallyFace(ctx, 0, -132, 58, o.dim ? A(col, 0.8) : '#eaffff', t, { talk: o.talk == null ? 0.5 : o.talk, rest: o.rest });
    ctx.fillStyle = 'rgba(0,0,0,0.16)'; for (let i = -168; i < -95; i += 4) ctx.fillRect(-46, i, 92, 1.4);
    ctx.strokeStyle = A(col, 0.5); ctx.lineWidth = 2; ctx.strokeRect(-46, -170, 92, 76);
    ctx.beginPath(); ctx.moveTo(40, -178); ctx.lineTo(50, -204); ctx.stroke(); ctx.beginPath(); ctx.arc(51, -207, 4, 0, TAU); ctx.fillStyle = Math.sin(t * 4) > 0 ? C.gold : A(C.gold, 0.35); ctx.fill();
    ctx.restore();
    if (!o.dim) light(ctx, x, y - 132 * s, 190 * s, col, 0.3);
  }
  function motes(ctx, t, n, col, o) {
    o = o || {};
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < n; i++) {
      const s = Math.sin(i * 127.1) * 43758.5, f = s - Math.floor(s), s2 = Math.sin(i * 311.7) * 24634.6, g = s2 - Math.floor(s2);
      const life = ((t * (o.speed || 0.08) * (0.5 + f)) + g) % 1;
      const x = (o.x0 || 0) + f * (o.w || VW) + Math.sin(t * 0.7 + i) * 14, y = lerp(o.y0 == null ? 500 : o.y0, o.y1 == null ? 40 : o.y1, life);
      ctx.fillStyle = A(col, Math.sin(life * Math.PI) * (o.a || 0.7) * (0.4 + g * 0.6));
      const z = 1.2 + f * (o.size || 1.8);
      ctx.fillRect(x, y, z, z);
    }
    ctx.restore();
  }

  // ================================================================
  // scene art: pictures. Each is (ctx, t) => void on the full 960x640 frame; captions cover y > 490.
  // ================================================================
  const DUSK = { back: '#1a1430', front: '#0a0a18', win: '#ffc46b', seed: 77 };
  const ART = {
    tarry(ctx, t) {
      layer(ctx, 'tarry', (g) => {
        g.fillStyle = vgrad(g, [[0, '#0a0c22'], [0.3, '#2a1c4a'], [0.46, '#8a3f5e'], [0.55, '#f0955a'], [0.6, '#ffcf8a'], [1, '#1a1020']]); g.fillRect(0, 0, VW, VH);
        stars(g, 5, 150, 230, 0.9);
        light(g, 640, 352, 330, '#ffb066', 0.6, 0.55);
        hills(g, 356, '#3b2148', 'rgba(255,190,140,0.35)');
        light(g, 480, 360, 520, '#ff9a5a', 0.16, 0.3);
        town(g, 372, DUSK);
        g.fillStyle = vgrad(g, [[0, '#0d0b18'], [1, '#04050a']], 392); g.fillRect(0, 392, VW, 260);
        clock(g, 693, 290, 11, 6, 11, '#ffe6ae', '#2a1420');
        light(g, 693, 290, 40, '#ffd98a', 0.5);
      });
      const f = 0.75 + 0.25 * Math.sin(t * 1.4);
      shaft(ctx, 480, 440, 170, 32, C.p1, '#241c30');
      light(ctx, 480, 440, 210, '#4dffd0', 0.3 * f, 0.6);
      winch(ctx, 480, 440, 1.05, '#07070f', t);
      for (const [x, s, o] of [[300, 0.8, { hat: 1 }], [322, 0.74, { flip: 1, arm: 0.9 }], [650, 0.85, { arm: 2.4 }], [708, 0.8, { bag: 1 }]]) person(ctx, x, 446, s, '#06060c', o);
      motes(ctx, t, 26, '#9dffe0', { x0: 340, w: 280, y0: 440, y1: 180, a: 0.8 });
    },
    wreck(ctx, t) {
      layer(ctx, 'wreck', (g) => {
        g.fillStyle = vgrad(g, [[0, '#0d2a26'], [0.4, '#07181a'], [1, '#020607']]); g.fillRect(0, 0, VW, VH);
        // cavern walls
        const r = rng(3); g.fillStyle = '#030a0b';
        g.beginPath(); g.moveTo(0, 0); for (let x = 0; x <= VW; x += 40) g.lineTo(x, 34 + r() * 44 + Math.pow(Math.abs(x - 560) / 480, 2) * 80); g.lineTo(VW, 0); g.fill();
        g.beginPath(); g.moveTo(0, VH); for (let x = 0; x <= VW; x += 34) g.lineTo(x, 436 - r() * 26 - Math.pow(Math.abs(x - 500) / 480, 2) * 50); g.lineTo(VW, VH); g.fill();
        ship(g, 470, 276, 1.72, 0.13, { rim: '#4dffb0', body: '#0a1f1e', top: '#1f4a42', fin: '#0b2523', holes: 6 });
        // moss and vines
        for (let i = 0; i < 40; i++) {
          const x = 130 + r() * 690, y = 150 + Math.abs(x - 470) * 0.1 + r() * 30 + (x - 470) * 0.13, l = 34 + r() * 130;
          g.strokeStyle = A(['#1f7a55', '#2fae75', '#135a40'][i % 3], 0.85); g.lineWidth = 1.4 + r() * 2.4;
          g.beginPath(); g.moveTo(x, y); const cx = x + (r() - 0.5) * 40; g.quadraticCurveTo(cx, y + l * 0.6, x + (r() - 0.5) * 22, y + l); g.stroke();
          g.fillStyle = A('#3fdc92', 0.75); for (let k = 0.3; k < 1; k += 0.22) { g.beginPath(); g.ellipse(x + (cx - x) * k * 0.7, y + l * k, 4.4, 2, r() * 3, 0, TAU); g.fill(); }
          if (r() > 0.62) { g.fillStyle = '#ff8fc0'; g.beginPath(); g.arc(x, y + l, 2.6, 0, TAU); g.fill(); light(g, x, y + l, 18, '#ff7ab8', 0.5); }
        }
      });
      // daylight from the shaft
      ctx.save(); ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 4; i++) { const a = 0.055 + 0.03 * Math.sin(t * 0.6 + i * 2), g = ctx.createLinearGradient(0, 0, 0, 440); g.addColorStop(0, A('#b6ffe0', a * 2)); g.addColorStop(1, A('#b6ffe0', 0)); ctx.fillStyle = g; const x = 560 + i * 34; ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x + 26, 0); ctx.lineTo(x - 130 + i * 30, 450); ctx.lineTo(x - 230 + i * 30, 450); ctx.fill(); }
      ctx.restore();
      // the missing parts blink on the hull as empty sockets
      const px = [250, 330, 415, 500, 585, 660, 735, 372, 560], py = [255, 306, 248, 318, 268, 332, 310, 352, 372];
      for (let i = 0; i < 9; i++) {
        const on = clamp((t - 1.2 - i * 0.22) * 4), pulse = 0.55 + 0.45 * Math.sin(t * 4 - i * 0.7);
        if (on <= 0) continue;
        ctx.strokeStyle = A(C.gold, on * (0.45 + 0.55 * pulse)); ctx.lineWidth = 2; ctx.setLineDash([5, 4]);
        ctx.beginPath(); ctx.arc(px[i], py[i], 13 + (1 - on) * 24, 0, TAU); ctx.stroke(); ctx.setLineDash([]);
        light(ctx, px[i], py[i], 28, C.gold, 0.3 * on * pulse);
      }
      person(ctx, 742, 432, 0.9, '#010404', { arm: 1.1 }); light(ctx, 750, 392, 46, '#ffd98a', 0.7);
      person(ctx, 776, 434, 0.86, '#010404', { hat: 1, flip: 1 });
      motes(ctx, t, 40, '#8fffc8', { y0: 450, y1: 60, a: 0.7 });
    },
    flood(ctx, t) {
      layer(ctx, 'flood', (g) => {
        g.fillStyle = vgrad(g, [[0, '#14061f'], [0.35, '#4a1240'], [0.55, '#c23a4e'], [0.62, '#ff8a5a'], [1, '#12060f']]); g.fillRect(0, 0, VW, VH);
        light(g, 480, 360, 560, '#ff5a6a', 0.35, 0.5);
        hills(g, 356, '#2d0f33', 'rgba(255,140,130,0.4)');
        town(g, 372, { back: '#1a0a22', front: '#0a0510', win: '#ffb05a', seed: 77 });
        g.fillStyle = '#07030b'; g.fillRect(0, 392, VW, 260);
      });
      const up = ease(t / 3), sway = Math.sin(t * 0.8) * 8;
      // the column, spreading at the top
      const top = lerp(400, 84, up), wide = lerp(120, 330, up);
      const wave = (dx, dy, k) => {
        ctx.beginPath(); ctx.moveTo(480 - 150 * k, 448);
        ctx.bezierCurveTo(480 - 96 * k, 380, 480 - 84 * k, top + 150, 480 - wide * k * 0.62 + sway, top + 78 + dy);
        ctx.bezierCurveTo(480 - wide * k * 1.05 + sway, top + 92 + dy, 480 - wide * k * 1.12, top + 26 + dy, 480 - wide * k * 0.7 + sway, top + dy);
        for (let i = 0; i <= 14; i++) { const q = i / 14, x = 480 + sway + (q - 0.5) * 2 * wide * k * 0.7; ctx.lineTo(x, top + dy - Math.sin(q * Math.PI) * 30 + Math.sin(i * 1.7 + t * 3 + dx) * 7); }
        ctx.bezierCurveTo(480 + wide * k * 1.12, top + 26 + dy, 480 + wide * k * 1.05 + sway, top + 92 + dy, 480 + wide * k * 0.62 + sway, top + 78 + dy);
        ctx.bezierCurveTo(480 + 84 * k, top + 150, 480 + 96 * k, 380, 480 + 150 * k, 448); ctx.closePath();
      };
      light(ctx, 480, top + 70, 420, '#a040ff', 0.4 * up);
      wave(0, 0, 1);
      const g = ctx.createLinearGradient(0, top - 30, 0, 450); g.addColorStop(0, '#2a1156'); g.addColorStop(0.3, '#0d0522'); g.addColorStop(1, '#030108');
      ctx.fillStyle = g; ctx.fill(); ctx.strokeStyle = '#c79bff'; ctx.lineWidth = 3; ctx.stroke();
      ctx.save(); wave(0, 0, 1); ctx.clip();
      ctx.strokeStyle = 'rgba(180,130,255,0.32)'; ctx.lineWidth = 2;
      for (let i = -5; i <= 5; i++) { ctx.beginPath(); for (let q = 0; q <= 20; q++) { const y = lerp(450, top - 20, q / 20), sp = 22 + Math.pow(q / 20, 3) * wide * 0.19; ctx.lineTo(480 + i * sp + Math.sin(q * 0.8 - t * 5 + i) * 5 + sway * q / 20, y); } ctx.stroke(); }
      ctx.restore();
      ctx.save(); ctx.globalAlpha = smooth((t - 1) / 1.2) * 0.9;
      clock(ctx, 480 + sway, top + 58, 62, 6, 12, 'rgba(20,6,40,0.55)', '#f0dcff'); light(ctx, 480 + sway, top + 58, 130, '#b48cff', 0.4); ctx.restore();
      shaft(ctx, 480, 446, 170, 24, '#a040ff', '#1b0c26');
      [[120, 0.8, 1], [160, 0.75, 1], [214, 0.82, 1], [742, 0.8, 0], [790, 0.76, 0], [846, 0.84, 0]].forEach(([x, s, fl], i) => person(ctx, x + (fl ? -1 : 1) * t * 5, 448 - Math.abs(Math.sin(t * 9 + i)) * 3, s, '#040107', { flip: fl, arm: 1.2 + Math.sin(t * 8 + i) * 0.4, arm2: 1.1 }));
      for (let i = 0; i < 46; i++) { const f = (i * 0.618) % 1, l = (t * 0.55 + f * 7) % 1, a = -Math.PI * (0.1 + f * 0.8); ctx.fillStyle = A('#d9b8ff', (1 - l) * up * 0.8); const z = 2 + f * 3; ctx.fillRect(480 + Math.cos(a) * (wide * 0.5 + l * 240), top + 40 + Math.sin(a) * l * 90 + l * l * 210, z, z); }
    },
    hold(ctx, t) {
      layer(ctx, 'hold', (g) => {
        g.fillStyle = vgrad(g, [[0, '#071019'], [0.7, '#0b1b28'], [1, '#04070c']]); g.fillRect(0, 0, VW, VH);
        // wide window onto the frozen wave
        g.save(); g.beginPath(); g.rect(60, 60, 470, 260); g.clip();
        g.fillStyle = vgrad(g, [[0, '#3c1446'], [1, '#ff8a5a']], 60, 330); g.fillRect(60, 60, 470, 260);
        g.fillStyle = '#12061f'; g.beginPath(); g.moveTo(60, 320); g.lineTo(60, 120); g.bezierCurveTo(170, 70, 300, 80, 372, 140); g.bezierCurveTo(412, 176, 396, 216, 356, 206); g.bezierCurveTo(330, 198, 336, 172, 354, 172); g.bezierCurveTo(300, 140, 262, 230, 282, 320); g.closePath(); g.fill();
        g.strokeStyle = '#c79bff'; g.lineWidth = 3; g.stroke();
        const r = rng(8); for (let i = 0; i < 46; i++) { g.fillStyle = A('#e0c4ff', 0.4 + r() * 0.6); g.beginPath(); g.arc(300 + r() * 220, 80 + r() * 180, 1 + r() * 3.4, 0, TAU); g.fill(); }
        g.translate(270, 0); g.scale(0.5, 0.5); town(g, 640, { back: '#2b1030', front: '#160818', win: '#ffc46b', seed: 77 }); g.restore();
        g.strokeStyle = '#1d3344'; g.lineWidth = 10; g.strokeRect(60, 60, 470, 260); g.lineWidth = 6; g.beginPath(); g.moveTo(295, 60); g.lineTo(295, 320); g.stroke();
        // workshop: shelves, hooks, spare robot parts
        g.fillStyle = '#0a1620'; g.fillRect(0, 380, VW, 260); g.strokeStyle = '#1b3040'; g.lineWidth = 3; g.beginPath(); g.moveTo(0, 380); g.lineTo(VW, 380); g.stroke();
        g.fillStyle = '#132532'; g.fillRect(800, 150, 160, 8); g.fillRect(800, 240, 160, 8);
        g.strokeStyle = '#2d4b5e'; g.lineWidth = 3;
        g.beginPath(); g.arc(836, 126, 20, 0.2, Math.PI - 0.2, true); g.lineTo(816, 146); g.lineTo(856, 146); g.closePath(); g.stroke(); g.beginPath(); g.arc(838, 104, 9, Math.PI, 0); g.stroke();
        g.beginPath(); g.arc(910, 126, 20, 0, TAU); g.moveTo(910, 106); g.lineTo(910, 146); g.moveTo(890, 126); g.lineTo(930, 126); g.stroke();
        g.strokeRect(822, 208, 40, 30); g.beginPath(); for (let i = 1; i < 6; i++) { g.moveTo(822 + i * 6.7, 214); g.lineTo(822 + i * 6.7, 238); } g.moveTo(890, 238); g.lineTo(896, 206); g.lineTo(920, 206); g.lineTo(926, 238); g.closePath(); g.stroke();
      });
      const pulse = clamp((t - 2.2) / 0.5);
      terminal(ctx, 654, 448, 1.5, t, { talk: t > 2.6 && t < 5 ? 1 : 0.15 });
      // the hold: a ring that rolls out and stops everything
      ctx.save(); ctx.beginPath(); ctx.rect(0, 0, VW, 640); ctx.clip();
      for (let i = 0; i < 3; i++) { const q = clamp((t - 2.4 - i * 0.35) / 1.8); if (q > 0 && q < 1) { ctx.strokeStyle = A(C.p1, (1 - q) * 0.8); ctx.lineWidth = 5 * (1 - q) + 1; ctx.beginPath(); ctx.arc(654, 250, ease(q) * 700, 0, TAU); ctx.stroke(); } }
      ctx.restore();
      if (pulse > 0) { ctx.save(); ctx.globalAlpha = pulse; ctx.translate(654, 250); ctx.strokeStyle = A(C.p1, 0.5); ctx.lineWidth = 2; ctx.setLineDash([3, 9]); ctx.rotate(t * 0.05); ctx.beginPath(); ctx.arc(0, 0, 150, 0, TAU); ctx.stroke(); ctx.setLineDash([70, 26]); ctx.rotate(-t * 0.12); ctx.beginPath(); ctx.arc(0, 0, 164, 0, TAU); ctx.stroke(); ctx.restore(); }
      // Odile from behind, pointing at it
      ctx.save(); ctx.translate(486, 480);
      ctx.fillStyle = '#030609'; ctx.strokeStyle = A(C.p1, 0.8); ctx.lineWidth = 2.5; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(-62, 30); ctx.bezierCurveTo(-62, -70, -46, -104, -12, -112); ctx.lineTo(14, -112); ctx.bezierCurveTo(44, -104, 52, -70, 54, 30); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(34, -96); ctx.quadraticCurveTo(66, -92, 104, -128); ctx.lineTo(112, -120); ctx.quadraticCurveTo(76, -66, 40, -66); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.ellipse(2, -142, 24, 28, 0, 0, TAU); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#4a3117'; ctx.strokeStyle = '#ffb562'; ctx.beginPath(); ctx.moveTo(-26, -134); ctx.bezierCurveTo(-30, -178, 34, -178, 28, -136); ctx.bezierCurveTo(12, -152, -10, -152, -26, -134); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-24, -146); ctx.lineTo(-44, -158); ctx.lineTo(-40, -138); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.restore();
    },
    goal(ctx, t) {
      // cross-section of the shaft: three floors, three guardians, nine parts
      const bands = [[56, 194, '#0b2a20', '#4dffa6'], [200, 338, '#3a2509', '#ffc35a'], [344, 482, '#1d1340', '#b48cff']];
      layer(ctx, 'goal', (g) => {
        g.fillStyle = '#04060b'; g.fillRect(0, 0, VW, VH);
        const r = rng(21);
        bands.forEach(([y0, y1, bg, col], b) => {
          g.fillStyle = vgrad(g, [[0, bg], [1, '#05070d']], y0, y1 + 40); g.fillRect(0, y0, VW, y1 - y0);
          light(g, b === 1 ? 700 : 260, (y0 + y1) / 2, 260, col, 0.3, 0.6);
          if (b === 0) for (let i = 0; i < 46; i++) { const x = r() * VW, l = 14 + r() * 54; g.strokeStyle = A('#2fae75', 0.7); g.lineWidth = 2; g.beginPath(); g.moveTo(x, y0); g.quadraticCurveTo(x + 12 * (r() - 0.5), y0 + l * 0.6, x + 16 * (r() - 0.5), y0 + l); g.stroke(); }
          if (b === 1) for (let i = 0; i < 40; i++) { const x = r() * VW, h = 10 + r() * 46; g.fillStyle = A('#ffce7a', 0.12 + r() * 0.25); g.beginPath(); g.moveTo(x - 9, y1); g.lineTo(x + (r() - 0.5) * 16, y1 - h); g.lineTo(x + 9, y1); g.fill(); }
          if (b === 2) for (let i = 0; i < 7; i++) { g.strokeStyle = A('#b48cff', 0.12 + i * 0.03); g.lineWidth = 1.6; g.beginPath(); for (let x = 0; x <= VW; x += 16) g.lineTo(x, y0 + 40 + i * 15 + Math.sin(x * 0.02 + i) * 5); g.stroke(); }
          g.fillStyle = '#020308'; for (let x = 0; x < VW; x += 22) { g.fillRect(x, y1 - 4 - r() * 7, 23, 16); if (b) g.fillRect(x, y0 - 6, 23, 6 + r() * 9); }
        });
        // the shaft itself
        g.fillStyle = 'rgba(2,4,9,0.8)'; g.fillRect(418, 40, 124, 460);
        g.strokeStyle = '#1b2a38'; g.lineWidth = 4; g.beginPath(); g.moveTo(418, 40); g.lineTo(418, 500); g.moveTo(542, 40); g.lineTo(542, 500); g.stroke();
        g.strokeStyle = 'rgba(120,160,190,0.14)'; g.lineWidth = 2; for (let y = 56; y < 490; y += 24) { g.beginPath(); g.moveTo(418, y); g.lineTo(542, y); g.stroke(); }
        g.fillStyle = '#04060b'; g.fillRect(0, 0, VW, 50);
      });
      const cols = [heroCol(0), heroCol(1)], go = smooth(t / 5), ys = [lerp(200, 296, go), lerp(100, 160, go)];
      cols.forEach((c, i) => {
        const x = i ? 507 : 453, y = ys[i] + Math.sin(t * 2 + i) * 2;
        ctx.strokeStyle = A(c, 0.28); ctx.lineWidth = 7; ctx.beginPath(); ctx.moveTo(x, 40); ctx.lineTo(x, 498); ctx.stroke();
        ctx.strokeStyle = c; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x, 40); ctx.lineTo(x, 498); ctx.stroke();
        light(ctx, x, y, 90, c, 0.3);
        robot(ctx, x + (i ? -12 : 12), y + 56, 2, c, { gun: 1, climb: 1, pose: 'ride', two: i, flip: i, tint: i ? '#1f6a50' : '#8a5a20', dim: 0.16 });
      });
      bands.forEach(([y0, y1, , col], b) => {
        const cx = b === 1 ? 700 : 260, cy = (y0 + y1) / 2 + 6, a = clamp((t - 0.5 - b * 0.7) * 2.2);
        ctx.save(); ctx.globalAlpha = a;
        if (!creature(ctx, (G.BOSSES || [])[b], cx, cy + (b ? 0 : 26), b ? 34 : 28, t * 0.8 + b, 'boss' + b)) rings(ctx, cx, cy, 40, t, col, 4, 0);
        const tx = b === 1 ? 830 : 130;
        const right = b === 1;
        txt(ctx, ['THE THORNMOTHER', 'GLASS LEVIATHAN', 'THE RECURRENT'][b], right ? 910 : 50, y0 + 27, 13, col, right ? 'right' : 'left', 700, 2);
        for (let i = 0; i < 3; i++) {
          const gx = tx + (i - 1) * 30 + (right ? 10 : -10), gy = cy + 6 + Math.sin(t * 2.2 + i + b) * 3;
          ctx.save(); ctx.translate(gx, gy); ctx.rotate(Math.PI / 4);
          ctx.fillStyle = A(C.gold, 0.28); ctx.strokeStyle = C.gold; ctx.lineWidth = 2; ctx.fillRect(-7, -7, 14, 14); ctx.strokeRect(-7, -7, 14, 14); ctx.restore();
          light(ctx, gx, gy, 22, C.gold, 0.4);
        }
        txt(ctx, '3 PARTS', tx + (right ? 10 : -10), cy + 38, 12, C.gold, 'center', 700, 2);
        ctx.restore();
      });
    },

    // ---- endings
    letgo(ctx, t, o) {
      layer(ctx, 'letgo', (g) => {
        g.fillStyle = vgrad(g, [[0, '#0b0720'], [0.6, '#1c1046'], [1, '#05030e']]); g.fillRect(0, 0, VW, VH);
        for (let i = 0; i < 13; i++) { g.strokeStyle = A('#b48cff', 0.05 + i * 0.012); g.lineWidth = 2; g.beginPath(); for (let x = 0; x <= VW; x += 16) g.lineTo(x, 400 + i * i * 1.4 + Math.sin(x * 0.014 + i * 1.3) * 7); g.stroke(); }
      });
      const op = ease(t / 6) * (o && o.open != null ? o.open : 1);
      light(ctx, 480, 240, 400, '#ff9ae8', 0.24 + 0.1 * Math.sin(t)); light(ctx, 480, 240, 150, '#fff0c0', 0.75 * op);
      rings(ctx, 480, 240, 180, t * 2.2, '#c77dff', 6, op);
      if (o && o.tally) { terminal(ctx, 480, 320, 0.62, t, { talk: 0.8 }); }
      else { const kb = Math.sin(t * 1.6) * 5; light(ctx, 480, 240 + kb, 90, C.gold, 0.9); hourKey(ctx, 480, 236 + kb, 1.7, '#4a2c0c'); }
      [0, 1].forEach((i) => robot(ctx, i ? 668 : 292, 470, 2.7, heroCol(i), { two: i, flip: i, reach: 0.6, tint: '#b070ff' }));
      motes(ctx, t, 50, '#ffd6f4', { x0: 200, w: 560, y0: 420, y1: 20, a: 0.9 });
    },
    clock613(ctx, t) {
      layer(ctx, 'c613', (g) => {
        g.fillStyle = vgrad(g, [[0, '#120a26'], [0.6, '#4a1f4c'], [1, '#160a1c']]); g.fillRect(0, 0, VW, VH);
        stars(g, 12, 120, 400, 0.8);
        g.fillStyle = '#0b0713'; g.beginPath(); g.moveTo(290, VH); g.lineTo(300, 66); g.lineTo(480, -60); g.lineTo(660, 66); g.lineTo(670, VH); g.fill();
        g.strokeStyle = '#2a1b38'; g.lineWidth = 3; for (let y = 90; y < 500; y += 34) { g.beginPath(); g.moveTo(300, y); g.lineTo(660, y); g.stroke(); for (let x = 320 + (y / 34 % 2 | 0) * 28; x < 650; x += 56) { g.beginPath(); g.moveTo(x, y); g.lineTo(x, y + 34); g.stroke(); } }
        light(g, 480, 236, 330, '#ffcf80', 0.45);
      });
      // black water sinking back
      const down = smooth((t - 2.6) / 4);
      const y0 = lerp(368, 520, down);
      const tick = smooth((t - 2.2) / 0.25), over = t > 2.45 ? Math.exp(-(t - 2.45) * 7) * Math.sin((t - 2.45) * 40) * 0.25 : 0;
      clock(ctx, 480, 236, 146, 6, 12 + tick + over, '#ffe9bd', '#2a1626');
      if (t > 2.2) { const q = clamp((t - 2.2) / 1.2); if (q < 1) { ctx.strokeStyle = A('#fff0c0', 1 - q); ctx.lineWidth = 6 * (1 - q); ctx.beginPath(); ctx.arc(480, 236, 150 + ease(q) * 330, 0, TAU); ctx.stroke(); } }
      txt(ctx, t < 2.3 ? '6:12' : '6:13', 480, 178, 24, A('#2a1626', 0.85), 'center', 700, 3);
      ctx.beginPath(); ctx.moveTo(0, VH); for (let x = 0; x <= VW; x += 14) ctx.lineTo(x, y0 + Math.sin(x * 0.021 + t * 2) * 9 + Math.sin(x * 0.05 - t * 3) * 4); ctx.lineTo(VW, VH); ctx.closePath();
      ctx.fillStyle = vgrad(ctx, [[0, '#1c0c3c'], [0.4, '#07030f'], [1, '#030107']], y0); ctx.fill(); ctx.strokeStyle = '#b48cff'; ctx.lineWidth = 3; ctx.stroke();
      motes(ctx, t, 26, '#ffe2a8', { y0: 420, y1: 40, a: 0.6 });
    },
    tuesday(ctx, t) {
      layer(ctx, 'tue', (g) => {
        g.fillStyle = vgrad(g, [[0, '#2f7fae'], [0.3, '#7ec4cf'], [0.5, '#ffe4b0'], [0.6, '#ffb877'], [1, '#3a2a30']]); g.fillRect(0, 0, VW, VH);
        hills(g, 356, '#5a7f8e', 'rgba(255,245,210,0.7)');
        town(g, 372, { back: '#57546c', front: '#2c2a3e', win: '#fff0c0', seed: 77 });
        g.fillStyle = vgrad(g, [[0, '#4a4450'], [1, '#14121c']], 392); g.fillRect(0, 392, VW, 260);
        clock(g, 693, 290, 11, 7, 0, '#fffbe6', '#2a2038');
      });
      const sy = lerp(330, 250, ease(t / 7));
      light(ctx, 240, sy, 380, '#fff0b8', 0.7); ctx.fillStyle = '#fffbe0'; ctx.beginPath(); ctx.arc(240, sy, 30, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.75)'; for (const [x, y, s] of [[560, 120, 1], [760, 80, 0.7], [390, 74, 0.6]]) { const cx = x + t * 5; ctx.beginPath(); ctx.ellipse(cx, y, 58 * s, 13 * s, 0, 0, TAU); ctx.ellipse(cx - 20 * s, y - 10 * s, 26 * s, 15 * s, 0, 0, TAU); ctx.ellipse(cx + 16 * s, y - 13 * s, 30 * s, 18 * s, 0, 0, TAU); ctx.fill(); }
      ctx.strokeStyle = '#2c2a3e'; ctx.lineWidth = 2; for (let i = 0; i < 6; i++) { const x = 460 + i * 26 + t * 14, y = 170 + Math.sin(i * 2) * 20, w = 5 + Math.sin(t * 7 + i) * 3; ctx.beginPath(); ctx.moveTo(x - 7, y - w); ctx.quadraticCurveTo(x - 3, y - 3, x, y); ctx.quadraticCurveTo(x + 3, y - 3, x + 7, y - w); ctx.stroke(); }
      // the whole town out in the square, hands up
      for (let i = 0; i < 22; i++) { const x = 150 + i * 31 + (i * 37 % 13), jump = Math.max(0, Math.sin(t * 5 + i * 1.9)) * 9; person(ctx, x, 462 + (i * 29 % 22) - jump, 1 + (i % 3) * 0.12, ['#1b1826', '#241f33', '#17141f'][i % 3], { hat: i % 4 === 0, arm: 1.1 + Math.sin(t * 6 + i) * 0.3, arm2: i % 3 ? 1.2 : null }); }
      [0, 1].forEach((i) => { const k = clamp(((t * 0.62 + i * 0.45) % 1) / 0.5); robot(ctx, i ? 556 : 444, 474 - Math.sin(k * Math.PI) * 34, 2.3, heroCol(i), { two: i, flip: i, body: '#1a2430', pose: 'leap', k, ground: 474, tint: '#ffd9a0', dim: 0.12 }); });
      for (let i = 0; i < 40; i++) { const f = (i * 0.618) % 1, l = (t * 0.16 + f * 5) % 1; ctx.fillStyle = [C.gold, C.danger, C.p1, C.p2][i % 4]; ctx.save(); ctx.translate((f * 1213 + i * 31) % VW, l * 480 - 10); ctx.rotate(t * 3 + i); ctx.fillRect(-3, -1.5, 6, 3); ctx.restore(); }
    },
    waking(ctx, t) {
      ART.cavern(ctx);
      const n = haveParts() / 9, lit = n * smooth((t - 0.8) / 2.2);
      ship(ctx, 480, 262, 1.66, 0.05, { rim: '#7fe8c8', body: '#0c2326', top: '#2a5a56', fin: '#0f2c2e', lit, patches: 2 + Math.round(n * 7), holes: Math.max(0, 5 - Math.round(n * 6)) });
      light(ctx, 440, 250, 330 * lit + 60, '#ffd98a', 0.22 + lit * 0.4, 0.5);
      partsRow(ctx, t);
      for (const [x, f] of [[180, 0], [214, 1], [760, 0], [806, 1]]) person(ctx, x, 444, 1, '#010304', { flip: f, hat: x % 4 === 0, arm: 1.2 });
      [0, 1].forEach((i) => robot(ctx, i ? 566 : 394, 464, 2.4, heroCol(i), { two: i, flip: i, aim: i ? -2.2 : -0.9, tint: '#1f7a66' }));
      motes(ctx, t, 34, '#8fffc8', { y0: 450, y1: 80, a: 0.6 });
    },
    cavern(ctx) {
      layer(ctx, 'cavern', (g) => {
        g.fillStyle = vgrad(g, [[0, '#0d2a2a'], [0.5, '#081a1c'], [1, '#020607']]); g.fillRect(0, 0, VW, VH);
        const r = rng(4); g.fillStyle = '#030a0b';
        g.beginPath(); g.moveTo(0, 0); for (let x = 0; x <= VW; x += 36) g.lineTo(x, 20 + r() * 36 + Math.pow(Math.abs(x - 480) / 480, 2) * 90); g.lineTo(VW, 0); g.fill();
        g.beginPath(); g.moveTo(0, VH); for (let x = 0; x <= VW; x += 34) g.lineTo(x, 450 - r() * 14 - Math.pow(Math.abs(x - 480) / 480, 2) * 40); g.lineTo(VW, VH); g.fill();
        g.strokeStyle = '#0c1d20'; g.lineWidth = 7; for (const x of [150, 330, 640, 810]) { g.beginPath(); g.moveTo(x, 452); g.lineTo(x, 330); g.moveTo(x - 40, 452); g.lineTo(x, 380); g.moveTo(x + 40, 452); g.lineTo(x, 380); g.stroke(); }
      });
    },
    sign(ctx, t, o) {
      const old = o && o.old;
      layer(ctx, old ? 'signold' : 'sign', (g) => {
        g.fillStyle = vgrad(g, old ? [[0, '#16282a'], [1, '#0a1214']] : [[0, '#2c4452'], [1, '#121e28']]); g.fillRect(0, 0, VW, VH);
        const r = rng(old ? 66 : 31);
        for (let y = -20; y < 520; y += 130) for (let x = -40 - (y / 130 % 2 | 0) * 90; x < VW; x += 220) {
          g.fillStyle = `rgba(${old ? '130,150,120' : '170,205,225'},${0.03 + r() * 0.06})`; g.fillRect(x + 3, y + 3, 214, 124);
          g.strokeStyle = 'rgba(0,0,0,0.5)'; g.lineWidth = 3; g.strokeRect(x, y, 220, 130);
          g.fillStyle = 'rgba(210,230,240,0.24)'; for (let i = 0; i < 8; i++) { g.beginPath(); g.arc(x + 14 + i * 27, y + 9, 2.4, 0, TAU); g.arc(x + 14 + i * 27, y + 121, 2.4, 0, TAU); g.fill(); }
        }
        const paint = old ? 'rgba(214,220,196,' : 'rgba(248,252,255,';
        for (const [s, x, y, z, a] of NAMES) { g.save(); g.translate(x, y); g.rotate(a); txt(g, s, 0, 0, z, paint + (old ? 0.42 : 0.95) + ')', 'center', 700, 1); g.restore(); }
        if (old) {
          for (let i = 0; i < 120; i++) { const x = r() * VW, y = Math.pow(r(), 0.8) * 500, q = Math.hypot(x - 480, (y - 250) * 1.5); if (q < 250) continue; g.fillStyle = A(['#1c5a3a', '#2a7a4c', '#124030'][i % 3], 0.75); g.beginPath(); g.ellipse(x, y, 16 + r() * 34, 10 + r() * 20, r() * 3, 0, TAU); g.fill(); }
          for (let i = 0; i < 40; i++) { const x = r() * VW; if (Math.abs(x - 480) < 230) continue; g.strokeStyle = A('#2fae75', 0.7); g.lineWidth = 2.4; g.beginPath(); g.moveTo(x, 0); g.quadraticCurveTo(x + 24 * (r() - 0.5), 120, x + 40 * (r() - 0.5), 120 + r() * 260); g.stroke(); }
        } else { g.fillStyle = 'rgba(248,252,255,0.8)'; for (const [x, y] of [[352, 168], [640, 330], [214, 356]]) g.fillRect(x, y, 2.4, 12 + (x % 9)); }
      });
      const lx = 480 + Math.sin(t * 0.5) * (old ? 90 : 160), ly = 240 + Math.cos(t * 0.7) * 30;
      ctx.save(); ctx.globalCompositeOperation = 'multiply'; const g = ctx.createRadialGradient(lx, ly, 60, lx, ly, old ? 430 : 620); g.addColorStop(0, '#fff6dc'); g.addColorStop(1, old ? '#0a1014' : '#26323c'); ctx.fillStyle = g; ctx.fillRect(0, 0, VW, VH); ctx.restore();
      light(ctx, lx, ly, 300, '#ffd98a', 0.28);
      if (old) { person(ctx, 150, 505, 3.4, '#05090a', { hat: 1, arm: 0.55 }); [0, 1].forEach((i) => robot(ctx, i ? 868 : 760, 476, 2.9, heroCol(i), { two: i, flip: 1, tint: '#0a1a18', dim: 0.4 })); }
      else { person(ctx, 128, 505, 3.2, '#070c11', { hat: 1, arm: 0.9 }); person(ctx, 850, 505, 3.1, '#070c11', { flip: 1, arm: 1.0 }); robot(ctx, 650, 476, 2.9, heroCol(0), { flip: 1, reach: 1, tint: '#ffd98a', dim: 0.1 }); robot(ctx, 322, 476, 2.6, heroCol(1), { two: 1, reach: 0.8, tint: '#ffd98a', dim: 0.1 }); }
    },
    launch(ctx, t, o) {
      const ghost = o && o.ghost;
      layer(ctx, ghost ? 'lghost' : 'launch', (g) => {
        g.fillStyle = vgrad(g, ghost ? [[0, '#2a1a0c'], [0.5, '#7a4a18'], [0.62, '#ffc96a'], [1, '#2a1606']] : [[0, '#0a1230'], [0.4, '#3a2a5a'], [0.6, '#ff9a5a'], [1, '#1a0d0a']]); g.fillRect(0, 0, VW, VH);
        if (!ghost) stars(g, 40, 160, 260, 1);
        hills(g, 376, ghost ? '#6a431a' : '#33203f', 'rgba(255,220,160,0.55)');
        // glass plain
        g.fillStyle = vgrad(g, [[0, '#ffcf80'], [0.12, '#a8651e'], [1, '#140903']], 380); g.fillRect(0, 380, VW, 280);
        const r = rng(14); for (let i = 0; i < 70; i++) { const x = r() * VW, y = 386 + r() * 110, k = (y - 380) / 110; g.fillStyle = A('#ffe9b8', 0.08 + r() * 0.3); g.beginPath(); g.moveTo(x, y); g.lineTo(x + 40 * k + 14, y + 3); g.lineTo(x + 20 * k, y + 9 * k + 2); g.fill(); }
      });
      const up = ghost ? 0.62 : ease(clamp((t - 1.6) / 6)), y = lerp(330, 116, up), sh = t > 1 && !ghost ? Math.sin(t * 47) * 2.2 : 0;
      ctx.save(); ctx.globalAlpha = ghost ? 0.42 + 0.14 * Math.sin(t * 1.5) : 1;
      if (t > 0.9 || ghost) {
        const g = ctx.createLinearGradient(0, y + 60, 0, 420); g.addColorStop(0, 'rgba(255,255,255,0.95)'); g.addColorStop(0.4, 'rgba(255,226,150,0.75)'); g.addColorStop(1, 'rgba(255,180,90,0.35)');
        ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.fillStyle = g; const w = 70 + Math.sin(t * 30) * 5;
        ctx.beginPath(); ctx.moveTo(480 - w * 0.5, y + 56); ctx.lineTo(480 + w * 0.5, y + 56); ctx.lineTo(480 + w * 1.6, 420); ctx.lineTo(480 - w * 1.6, 420); ctx.fill(); ctx.restore();
        light(ctx, 480, 410, 520, '#ffd98a', ghost ? 0.4 : 0.85, 0.22); light(ctx, 480, y + 70, 200, '#fff3cf', 0.8);
      }
      ship(ctx, 480 + sh, y, 0.92, -0.05, { rim: '#ffe2a8', body: '#2a2a3a', top: '#6a6478', fin: '#38344a', lit: 1, patches: 9, win: '#fff0c0' });
      ctx.restore();
      if (!ghost && t > 1) for (let i = 0; i < 60; i++) { const f = (i * 0.618) % 1, l = (t * 0.7 + f * 9) % 1, dir = i % 2 ? 1 : -1; ctx.fillStyle = A(i % 3 ? '#ffcf80' : '#fff6dc', (1 - l) * 0.8); ctx.fillRect(480 + dir * (60 + l * 470 * (0.4 + f)), 412 - Math.sin(l * Math.PI) * 60 * f, 3 + f * 5, 2 + f * 3); }
      if (ghost) [0, 1].forEach((i) => robot(ctx, i ? 252 : 156, 472, 2.7, heroCol(i), { two: i, reach: i ? 0 : 1, aim: -0.7, tint: '#ff9a5a' }));
    },
    list(ctx, t) {
      ART.cavern(ctx);
      const n = haveParts() / 9;
      ship(ctx, 480, 250, 1.6, 0.03, { rim: '#7fe8c8', body: '#0c2326', top: '#2f625c', fin: '#0f2c2e', lit: n, patches: 9 });
      light(ctx, 440, 240, 380, '#ffd98a', 0.4, 0.5);
      for (let i = 0; i < 5; i++) { const x = 250 + i * 110, y = 214 + (i % 2) * 90, s = Math.max(0, Math.sin(t * 9 + i * 2)); light(ctx, x, y, 30 + s * 34, '#bfe9ff', s); }
      partsRow(ctx, t);
      ctx.save(); ctx.translate(760, 330); ctx.rotate(0.05); ctx.fillStyle = '#f2e6c4'; ctx.fillRect(-52, -78, 104, 150); ctx.fillStyle = 'rgba(40,26,10,0.75)';
      for (let i = 0; i < 8; i++) { ctx.fillRect(-26, -58 + i * 16, 56 - (i * 17) % 24, 2.4); if (i < 7) { ctx.strokeStyle = '#2f8f5a'; ctx.lineWidth = 2.4; ctx.beginPath(); ctx.moveTo(-42, -58 + i * 16); ctx.lineTo(-38, -54 + i * 16); ctx.lineTo(-31, -63 + i * 16); ctx.stroke(); } } ctx.restore();
      person(ctx, 690, 468, 2.6, '#020506', { arm: 0.5 }); person(ctx, 178, 468, 2.4, '#020506', { hat: 1, arm: 1.6 });
      [0, 1].forEach((i) => robot(ctx, i ? 396 : 292, 472, 2.6, heroCol(i), { two: i, reach: i, tint: '#1f7a66' }));
    },
    boarding(ctx, t) {
      layer(ctx, 'board', (g) => {
        g.fillStyle = vgrad(g, [[0, '#0d1836'], [0.45, '#54407a'], [0.6, '#ff9f77'], [1, '#170d14']]); g.fillRect(0, 0, VW, VH);
        stars(g, 18, 120, 220, 0.8); hills(g, 380, '#33264f', 'rgba(255,200,160,0.5)');
        g.fillStyle = vgrad(g, [[0, '#20182a'], [1, '#08060c']], 404); g.fillRect(0, 404, VW, 240);
      });
      ship(ctx, 450, 250, 1.75, 0, { rim: '#bfefff', body: '#1c2a3a', top: '#53708a', fin: '#233448', lit: smooth(t / 3), patches: 9 });
      light(ctx, 430, 250, 430, '#ffe0a0', 0.38, 0.5);
      ctx.fillStyle = '#0b0f18'; ctx.strokeStyle = '#ffe0a0'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(560, 330); ctx.lineTo(616, 330); ctx.lineTo(790, 446); ctx.lineTo(728, 446); ctx.closePath(); ctx.fill(); ctx.stroke();
      light(ctx, 588, 326, 80, '#fff0c0', 0.9);
      for (let i = 0; i < 16; i++) { const q = (i / 16 + t * 0.018) % 1, bob = Math.abs(Math.sin(t * 5 + i)) * 2.5; let x, y; if (q < 0.7) { x = lerp(80, 752, q / 0.7); y = 456; } else { const k = (q - 0.7) / 0.3; x = lerp(752, 590, k); y = lerp(446, 334, k); } person(ctx, x, y - bob, 1.12 - (q > 0.7 ? (q - 0.7) * 1.2 : 0), '#07060c', { bag: q < 0.7, hat: i % 3 === 0, flip: q > 0.7 }); }
      // Harlan's four bags
      person(ctx, 860, 462, 1.5, '#07060c', { hat: 1, flip: 1, arm: 1.3, arm2: 1.3 }); ctx.fillStyle = '#07060c'; ctx.fillRect(826, 446, 20, 16); ctx.fillRect(830, 430, 15, 16); ctx.fillRect(880, 444, 26, 18); ctx.fillRect(884, 428, 16, 16);
      // the brothers come running in last, then stop to look up at her
      [0, 1].forEach((i) => { const e = ease((t - 0.4 - i * 0.35) / 2.6); robot(ctx, lerp(-90, i ? 236 : 340, e), 474, 2.5, heroCol(i), { two: i, move: 1, aim: e > 0.985 ? -0.75 : 0.12, tint: '#ff9f77', dim: 0.16 }); });
      partsRow(ctx, t);
    },
    alone(ctx, t) {
      layer(ctx, 'alone', (g) => {
        g.fillStyle = vgrad(g, [[0, '#05030f'], [0.5, '#1a0f3e'], [0.62, '#3a2268'], [0.63, '#0c0720'], [1, '#030208']]); g.fillRect(0, 0, VW, VH);
        stars(g, 90, 230, 400, 0.9);
        const r = rng(2); g.strokeStyle = 'rgba(200,170,255,0.3)'; g.lineWidth = 2;
        for (let row = 0; row < 4; row++) for (let x = 40; x < 930; x += 32) { if (Math.abs(x - 480) < 150 - row * 12) continue; const y = 60 + row * 44 + r() * 5; g.globalAlpha = 0.25 + r() * 0.5; for (let i = 0; i < 4; i++) { g.beginPath(); g.moveTo(x + i * 5, y); g.lineTo(x + i * 5 + 1, y + 20); g.stroke(); } g.beginPath(); g.moveTo(x - 3, y + 15); g.lineTo(x + 20, y + 5); g.stroke(); }
        g.globalAlpha = 1;
      });
      rings(ctx, 480, 260, 190, t * 1.2, '#8f63d8', 5, 0.06);
      light(ctx, 480, 250, 300, '#b48cff', 0.34);
      terminal(ctx, 480, 400, 1.02, t, { talk: 0.9 });
      ctx.save(); ctx.globalAlpha = 0.25; ctx.translate(0, 806); ctx.scale(1, -1); terminal(ctx, 480, 402, 1.02, t, { talk: 0.9, dim: 1 }); ctx.restore();
      ctx.strokeStyle = 'rgba(180,140,255,0.4)'; ctx.lineWidth = 2; for (let i = 0; i < 4; i++) { const q = (t * 0.22 + i / 4) % 1; ctx.globalAlpha = 1 - q; ctx.beginPath(); ctx.ellipse(480, 404, 60 + q * 380, 8 + q * 44, 0, 0, TAU); ctx.stroke(); } ctx.globalAlpha = 1;
      const n = Math.floor(clamp(t / 6) * 406); txt(ctx, n + ' / 406 CLEAR', 480, 60, 20, A('#e6d4ff', 0.9), 'center', 700, 4);
    },
    made(ctx, t) {
      layer(ctx, 'made', (g) => {
        g.fillStyle = vgrad(g, [[0, '#0a0e22'], [0.6, '#1a1c3a'], [1, '#05060c']]); g.fillRect(0, 0, VW, VH);
        stars(g, 33, 100, 260, 0.7); hills(g, 240, '#131833', 'rgba(160,190,255,0.25)');
        g.save(); g.translate(0, -118); town(g, 372, { back: '#1a2040', front: '#0c1022', win: '#ffd98a', seed: 77 }); g.restore();
        g.fillStyle = '#080a14'; g.fillRect(0, 290, VW, 400);
        g.fillStyle = '#1a2230'; g.fillRect(250, 444, 460, 14); g.fillRect(280, 458, 14, 60); g.fillRect(666, 458, 14, 60);
      });
      // one minute from every window
      const cols = [heroCol(0), heroCol(1)];
      ctx.save(); ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 120; i++) {
        const f = (i * 0.618034) % 1, l = (t * 0.2 + f * 13 + i * 0.013) % 1, side = i % 2, k = smooth(l);
        const sx = 30 + (i * 83.7) % 900, tx = side ? 556 : 404, x = lerp(sx, tx, k) + Math.sin(l * 9 + i) * 18 * (1 - k), y = lerp(236, 400, Math.pow(l, 1.5)) - Math.sin(l * Math.PI) * 50;
        ctx.fillStyle = A(l < 0.5 ? '#ffd98a' : cols[side], Math.sin(l * Math.PI) * 0.95); const z = 2 + f * 2.4; ctx.fillRect(x, y, z, z);
      }
      ctx.restore();
      cols.forEach((c, i) => { light(ctx, i ? 556 : 404, 390, 150, c, 0.38); robot(ctx, i ? 556 : 404, 449, 3.1, c, { two: i, flip: i, reach: 0.5, alpha: clamp((t - 0.4 - i * 1.5) / 1.1), tint: '#ffd98a', dim: 0.1 }); });
      // odds and ends floating in: kettle, bicycle wheel, piano keys
      ctx.strokeStyle = '#ffe2a8'; ctx.lineWidth = 2.5; const b = (p) => Math.sin(t * 1.4 + p) * 6;
      ctx.save(); ctx.translate(268, 356 + b(0)); ctx.beginPath(); ctx.moveTo(-18, 14); ctx.lineTo(-14, -12); ctx.lineTo(14, -12); ctx.lineTo(18, 14); ctx.closePath(); ctx.moveTo(17, 4); ctx.lineTo(30, -8); ctx.moveTo(-12, -14); ctx.quadraticCurveTo(0, -36, 12, -14); ctx.stroke(); ctx.restore();
      ctx.save(); ctx.translate(692, 350 + b(2)); ctx.rotate(t * 0.8); ctx.beginPath(); ctx.arc(0, 0, 24, 0, TAU); for (let i = 0; i < 5; i++) { const a = i * Math.PI / 5; ctx.moveTo(Math.cos(a) * 24, Math.sin(a) * 24); ctx.lineTo(-Math.cos(a) * 24, -Math.sin(a) * 24); } ctx.stroke(); ctx.restore();
      ctx.save(); ctx.translate(480, 326 + b(4)); ctx.rotate(0.12); ctx.fillStyle = '#fff3d6'; ctx.fillRect(-36, -12, 72, 26); ctx.fillStyle = '#10131f'; for (let i = 0; i < 7; i++) { ctx.fillRect(-36 + i * 10.3, -12, 1.2, 26); if (i % 7 !== 2 && i % 7 !== 6) ctx.fillRect(-29 + i * 10.3, -12, 6, 15); } ctx.restore();
    },
    hover(ctx, t) {
      layer(ctx, 'hover', (g) => {
        g.fillStyle = vgrad(g, [[0, '#0a1026'], [0.5, '#2c3266'], [0.62, '#e0a070'], [1, '#170e0a']]); g.fillRect(0, 0, VW, VH);
        stars(g, 55, 170, 300, 1); hills(g, 384, '#2a2244', 'rgba(255,210,160,0.45)');
        g.fillStyle = vgrad(g, [[0, '#c98a3c'], [0.15, '#7a4a18'], [1, '#120803']], 396); g.fillRect(0, 396, VW, 250);
        const r = rng(15); for (let i = 0; i < 50; i++) { const x = r() * VW, y = 402 + r() * 90; g.fillStyle = A('#ffe9b8', 0.06 + r() * 0.22); g.fillRect(x, y, 20 + r() * 50, 1.6); }
      });
      const y = 150 + Math.sin(t * 1.1) * 6;
      shaft(ctx, 480, 446, 130, 22, '#b48cff', '#3a2412');
      ctx.save(); ctx.globalCompositeOperation = 'lighter'; const g = ctx.createLinearGradient(0, y + 60, 0, 440); g.addColorStop(0, 'rgba(255,240,200,0.4)'); g.addColorStop(1, 'rgba(255,240,200,0.03)'); ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(430, y + 50); ctx.lineTo(530, y + 50); ctx.lineTo(610, 446); ctx.lineTo(350, 446); ctx.fill(); ctx.restore();
      ship(ctx, 480, y, 1.3, 0, { rim: '#bfefff', body: '#1c2a3a', top: '#5a7892', fin: '#26394e', lit: 1, patches: 9 });
      light(ctx, 480, y, 380, '#ffe0a0', 0.35, 0.5);
      for (let i = 0; i < 9; i++) person(ctx, 420 + i * 16, y - 77 + Math.pow((i - 1) / 8, 2) * 14, 0.42, '#05070c', { arm: 1.2 + Math.sin(t * 5 + i) * 0.4 });
      const go = smooth(t / 7);
      [0, 1].forEach((i) => { const x = i ? 540 : 420, ry = lerp(y + 140, 376, go) + (i ? 0 : 50); ctx.strokeStyle = A(heroCol(i), 0.3); ctx.lineWidth = 6; ctx.beginPath(); ctx.moveTo(x, y + 56); ctx.lineTo(x, 450); ctx.stroke(); ctx.strokeStyle = heroCol(i); ctx.lineWidth = 2; ctx.stroke(); robot(ctx, x + (i ? -13 : 13), ry, 2.1, heroCol(i), { gun: 1, climb: 1, pose: 'ride', two: i, flip: i, tint: '#ffd9a0', dim: 0.12 }); });
    },
    climb(ctx, t) {
      layer(ctx, 'climb', (g) => {
        g.fillStyle = vgrad(g, [[0, '#ffe9b0'], [0.12, '#8fd8b0'], [0.35, '#1d5a48'], [0.6, '#6a4312'], [0.85, '#24154c'], [1, '#08040f']]); g.fillRect(0, 0, VW, VH);
        g.fillStyle = '#04070b'; const r = rng(6);
        for (const s of [0, 1]) { g.beginPath(); g.moveTo(s ? VW : 0, 0); for (let y = 0; y <= VH; y += 26) { const q = 250 + r() * 34 - Math.sin(y / VH * Math.PI) * 60; g.lineTo(s ? VW - q : q, y); } g.lineTo(s ? VW : 0, VH); g.fill(); }
        light(g, 480, 0, 460, '#fff3cf', 0.8);
      });
      const y = lerp(372, 300, smooth(t / 8)), sw = Math.sin(t * 1.3) * 0.04;
      ctx.save(); ctx.translate(480, 0); ctx.rotate(sw); ctx.translate(-480, 0);
      [0, 1].forEach((i) => { const x = i ? 590 : 370; ctx.strokeStyle = heroCol(i); ctx.lineWidth = 2.4; ctx.beginPath(); ctx.moveTo(x, -40); ctx.lineTo(x, y + 60); ctx.moveTo(x, y - 20); ctx.lineTo(i ? 530 : 430, y - 62); ctx.stroke(); });
      terminal(ctx, 480, y + 66, 0.8, t, { talk: 1 });
      [0, 1].forEach((i) => robot(ctx, i ? 606 : 354, y + 92, 2.8, heroCol(i), { climb: 1, pose: 'ride', two: i, flip: i === 0, tint: '#ffe9b0', dim: 0.12 }));
      ctx.restore();
      motes(ctx, t, 50, '#ffe9b0', { x0: 260, w: 440, y0: 520, y1: -20, a: 0.8 });
    },
    plums(ctx, t) {
      layer(ctx, 'plums', (g) => {
        g.fillStyle = vgrad(g, [[0, '#2a4a9a'], [0.35, '#6fb0d8'], [0.58, '#ffe0b0'], [1, '#2a4a2a']]); g.fillRect(0, 0, VW, VH);
        for (const [x, y, q, c] of [[700, 96, 46, '#fff6e0'], [812, 156, 20, '#ffd0c0']]) { light(g, x, y, q * 3, c, 0.35); g.fillStyle = c; g.globalAlpha = 0.9; g.beginPath(); g.arc(x, y, q, 0, TAU); g.fill(); g.globalAlpha = 0.14; g.fillStyle = '#6a7aa0'; g.beginPath(); g.arc(x - q * 0.3, y - q * 0.2, q * 0.22, 0, TAU); g.arc(x + q * 0.35, y + q * 0.3, q * 0.3, 0, TAU); g.fill(); g.globalAlpha = 1; }
        g.fillStyle = '#5f9a78'; g.beginPath(); g.moveTo(0, 380); g.quadraticCurveTo(230, 300, 480, 366); g.quadraticCurveTo(720, 410, 960, 330); g.lineTo(960, 640); g.lineTo(0, 640); g.fill();
        ship(g, 250, 312, 0.95, -0.02, { rim: '#e8fff4', body: '#30404c', top: '#8aa6b4', fin: '#3b4f5e', lit: 1, patches: 9 });
        g.fillStyle = vgrad(g, [[0, '#4a8a52'], [1, '#122a18']], 390); g.beginPath(); g.moveTo(0, 410); g.quadraticCurveTo(480, 372, 960, 408); g.lineTo(960, 640); g.lineTo(0, 640); g.fill();
        const r = rng(19);
        for (const [x, y, s] of [[560, 420, 0.8], [672, 412, 0.7], [880, 440, 1.25], [60, 446, 1.1], [420, 408, 0.55]]) {
          g.strokeStyle = '#3a261c'; g.lineWidth = 13 * s; g.lineCap = 'round'; g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + 6 * s, y - 50 * s, x - 2, y - 84 * s); g.stroke();
          for (let i = 0; i < 26; i++) { const a = r() * TAU, d = Math.sqrt(r()) * 58 * s; g.fillStyle = ['#2f6e42', '#3f8a50', '#5aa862'][i % 3]; g.beginPath(); g.arc(x + Math.cos(a) * d, y - 112 * s + Math.sin(a) * d * 0.72, (13 + r() * 9) * s, 0, TAU); g.fill(); }
          for (let i = 0; i < 16; i++) { const a = r() * TAU, d = Math.sqrt(r()) * 58 * s, px = x + Math.cos(a) * d, py = y - 104 * s + Math.sin(a) * d * 0.72; g.fillStyle = '#8a3a9a'; g.beginPath(); g.arc(px, py, 4.6 * s, 0, TAU); g.fill(); g.fillStyle = 'rgba(255,220,255,0.7)'; g.fillRect(px - 2 * s, py - 2 * s, 1.6 * s, 1.6 * s); }
        }
      });
      terminal(ctx, 610, 470, 0.72, t, { talk: 0.8 });
      ctx.fillStyle = '#8a3a9a'; ctx.beginPath(); ctx.arc(600, 337, 5, 0, TAU); ctx.fill();
      [0, 1].forEach((i) => robot(ctx, i ? 730 : 486, 474, 2.7, heroCol(i), { sit: 1, pose: 'sit', two: i, flip: i, body: '#1c2a36', tint: '#ffe0b0', dim: 0.1 }));
      for (const [x, s, o] of [[330, 1.3, { hat: 1, arm: 1.2 }], [372, 1.25, { arm: 0.6, flip: 1 }], [150, 1.1, { bag: 1 }], [196, 1.1, { hat: 1 }], [800, 1.35, { arm: 1.5 + Math.sin(t * 3) * 0.2 }]]) person(ctx, x, 460, s, '#14241c', o);
      for (let i = 0; i < 16; i++) { const f = (i * 0.618) % 1, l = (t * 0.07 + f) % 1; ctx.fillStyle = 'rgba(255,240,250,0.8)'; ctx.fillRect((f * 1500 + l * 220) % VW, 200 + l * 270, 3, 2); }
    },
    sendback(ctx, t) {
      layer(ctx, 'send', (g) => {
        g.fillStyle = vgrad(g, [[0, '#080a20'], [0.5, '#1c2858'], [1, '#04050c']]); g.fillRect(0, 0, VW, VH);
        stars(g, 71, 320, 620, 1);
      });
      // the way back: a tunnel of clock rings
      ctx.save(); ctx.translate(660, 220);
      for (let i = 0; i < 9; i++) { const q = ((i / 9 + t * 0.05) % 1), r = 20 + q * q * 420; ctx.globalAlpha = Math.sin(q * Math.PI) * 0.8; ctx.strokeStyle = i % 2 ? '#7ff7ff' : '#c79bff'; ctx.lineWidth = 1.5 + q * 5; ctx.setLineDash([r * 0.3, r * 0.1]); ctx.beginPath(); ctx.ellipse(0, 0, r, r * 0.8, t * 0.1 * (i % 2 ? 1 : -1), 0, TAU); ctx.stroke(); }
      ctx.restore(); ctx.setLineDash([]); ctx.globalAlpha = 1;
      light(ctx, 660, 220, 170, '#fff0d0', 0.9);
      const k = smooth(t / 9);
      light(ctx, lerp(300, 480, k) - 120, lerp(330, 270, k) + 20, 160, '#7ff7ff', 0.6);
      ship(ctx, lerp(300, 480, k), lerp(330, 270, k), lerp(0.95, 0.5, k), -0.24, { rim: '#bfefff', body: '#1c2a3a', top: '#53708a', fin: '#26394e', lit: 0.06, patches: 9 });
      // the note
      ctx.save(); ctx.translate(838, 372 + Math.sin(t) * 4); ctx.rotate(0.06); ctx.fillStyle = '#f6ebc9'; ctx.fillRect(-84, -74, 168, 146); ctx.fillStyle = 'rgba(255,255,255,0.5)'; ctx.fillRect(-24, -84, 48, 18);
      ['To whoever', 'opens this.', 'Sorry about', 'the landing.'].forEach((s, i) => txt(ctx, s, -66, -34 + i * 26, 20, '#3a2a18', 'left', 600)); ctx.restore();
    },
    beads(ctx, t) {
      layer(ctx, 'beads', (g) => { g.fillStyle = vgrad(g, [[0, '#090714'], [0.6, '#1a1238'], [1, '#04030a']]); g.fillRect(0, 0, VW, VH); stars(g, 101, 260, 640, 0.9); });
      const pos = (i) => { const q = (i - 4 + ((t * 0.12) % 1)); return [480 + q * 215, 230 + Math.sin(q * 0.9) * 74, 1 - Math.min(0.62, Math.abs(q) * 0.2)]; };
      ctx.strokeStyle = 'rgba(180,210,255,0.5)'; ctx.lineWidth = 2; ctx.beginPath(); for (let q = -5; q <= 5; q += 0.2) ctx.lineTo(480 + q * 215, 230 + Math.sin(q * 0.9) * 74); ctx.stroke();
      const base = Math.floor(t * 0.12);
      for (let i = 0; i < 9; i++) {
        const [x, y, s] = pos(i), r = 92 * s, done = i - base > 4;
        ctx.save(); ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.clip();
        ctx.fillStyle = vgrad(ctx, done ? [[0, '#5aa8d0'], [0.7, '#ffe0a8'], [1, '#ffc080']] : [[0, '#2a1244'], [0.7, '#c23a4e'], [1, '#ff8a5a']], y - r, y + r); ctx.fillRect(x - r, y - r, r * 2, r * 2);
        ctx.translate(x - 480 * 0.24 * s, y - 330 * 0.24 * s); ctx.scale(0.24 * s, 0.24 * s); hills(ctx, 356, done ? '#4a7a8a' : '#33123a'); ctx.fillStyle = done ? '#24303e' : '#12061a'; const rr = rng(77); for (let hx = 60; hx < 900; hx += 52) house(ctx, hx, 400, 44, 24 + rr() * 40, hx % 3, done ? '#24303e' : '#12061a', '#ffd98a', rr); ctx.fillStyle = done ? '#24303e' : '#12061a'; ctx.fillRect(0, 396, 960, 400);
        ctx.restore();
        ctx.strokeStyle = done ? '#bff4ff' : '#c79bff'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.stroke(); light(ctx, x, y, r * 1.5, done ? '#8fe8ff' : '#a040ff', 0.2);
        if (s > 0.55) { ctx.globalAlpha = clamp((s - 0.5) * 3); txt(ctx, done ? 'TUESDAY' : 'MONDAY  6:12', x, y + r + 24, 13, done ? '#bff4ff' : '#d9b8ff', 'center', 700, 2); ctx.globalAlpha = 1; }
      }
      [0, 1].forEach((i) => robot(ctx, i ? 322 : 92, 474, 2.7, heroCol(i), { two: i, flip: i, tint: '#6a5ad0' })); terminal(ctx, 207, 474, 0.62, t, { talk: 0.7 });
    },
  };
  const NAMES = [
    ['HARLAN VOSS', 330, 146, 34, -0.05], ['Ines Quill', 566, 118, 27, 0.04], ['Mrs Voss', 214, 226, 25, 0.06], ['MAYOR SOL ADDY', 520, 214, 44, -0.02],
    ['Odile Penn', 720, 164, 27, -0.07], ['Rafi O.', 330, 292, 27, -0.08], ['ONE', 448, 300, 33, 0.03], ['TWO', 540, 312, 33, -0.05], ['the baker', 668, 280, 24, 0.05],
    ['Mayor Sol Addy (again)', 470, 384, 24, 0.02], ['J. Voss', 160, 134, 22, 0.08], ['Pip, age 6', 770, 372, 25, -0.06], ['Bea + Tom', 250, 380, 24, -0.04], ['Aunt Fen', 806, 262, 23, 0.06], ['the other baker', 700, 68, 21, 0.02], ['Dov', 420, 68, 28, -0.04], ['Lark', 116, 318, 26, -0.1],
  ];
  function partsRow(ctx, t) {
    const n = haveParts(), w = 9 * 34;
    for (let i = 0; i < 9; i++) {
      const x = 480 - w / 2 + 17 + i * 34, y = 62, on = i < n && t > 0.6 + i * 0.16, pop = clamp((t - 0.6 - i * 0.16) * 5);
      ctx.save(); ctx.translate(x, y); ctx.rotate(Math.PI / 4);
      const s = 8 * (on ? 1 + Math.sin(pop * Math.PI) * 0.6 : 1);
      ctx.fillStyle = on ? C.gold : 'rgba(0,0,0,0.45)'; ctx.strokeStyle = on ? '#fff3cf' : A(C.gold, 0.45); ctx.lineWidth = 1.6;
      ctx.fillRect(-s, -s, s * 2, s * 2); ctx.strokeRect(-s, -s, s * 2, s * 2); ctx.restore();
      if (on) light(ctx, x, y, 26, C.gold, 0.45);
    }
    txt(ctx, `${n} OF 9 SHIP PARTS`, 480, 98, 14, '#fff3cf', 'center', 700, 3);
  }

  // ================================================================
  // scene player
  // ================================================================
  const INTRO = [
    { art: 'tarry', cap: "This is Tarry. Population 406. It's a small town around a very big hole." },
    { art: 'wreck', cap: "Down the hole there's a ship. It's old, it's huge, and it would still fly if it weren't missing nine parts." },
    { art: 'flood', cap: "On Monday, at 6:12 in the evening, black water came up the hole. The whole town had about a minute left." },
    { art: 'hold', cap: 'Odile Penn turned to Tally, an old machine from the wreck, and said: hold that. So Tally took hold of the day and did not let go. Now every day is Monday.' },
    { art: 'goal', cap: "Tally has two sons, and that's you. You're brothers, you're robots, and you're good at holes. Beat three guardians, bring back nine parts, and fly everybody out. If you get smashed, Mom will have you rebuilt by breakfast.", hold: 1.5 },
  ];
  const W9 = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
  function endingPanels(d) {
    const n = haveParts();
    if (d <= 1) return [
      { art: 'letgo', cap: 'The Recurrent comes apart, ring by ring. Inside is the Hour Key, still ticking. "One day," it says. "You may have one day."' },
      { art: 'clock613', cap: 'Up in Tarry, the black water reaches the top, stops, and goes back down. The clock in the square says 6:13.' },
      { art: 'tuesday', cap: "Then it's Tuesday. The baker has to think of something new to make. The mayor says it looks like rain, and the whole square cheers." },
      { art: 'waking', cap: `Down in the wreck, some of the lights come on. That's ${W9[n] || n} parts out of nine. The water will be back at 6:12, and so will you.` },
    ];
    if (d === 2) return [
      { art: 'sign', cap: "It takes the whole town to patch the hull. When it's done, everybody signs the inside in white paint. The mayor signs twice." },
      { art: 'sign', o: { old: 1 }, cap: "Then Harlan scrapes the moss off an old plate next door. It's a hundred years old, and it has the same names on it. The mayor signed twice." },
      { art: 'launch', o: { ghost: 1 }, cap: "So the wreck is your own ship. You all fly out in it, and then somebody sends it back a hundred years, so that you'll find it." },
      { art: 'list', cap: `"So who built it?" asks the mayor. No one can tell him. That's ${W9[n] || n} parts out of nine. "One more trip," says Odile.` },
    ];
    if (d === 3) return [
      { art: 'boarding', cap: 'Nine parts out of nine. All of Tarry goes aboard with one bag each. Harlan has four.' },
      { art: 'launch', cap: 'They count down from ten, all out of time. Somebody yells that they left the stove on. The ship goes up so hot that the sand turns to glass.' },
      { art: 'alone', cap: 'Then the radio crackles. "Four hundred and six, clear." You both know that voice. The Recurrent is Mom. She has been holding Monday shut for ten thousand years, so you could all get out.' },
      { art: 'made', cap: 'You knew she made you. You never knew what from. On the first night, everyone in Tarry gave her one spare part and one good minute, and she built two brothers. One of you was ready four minutes early.' },
      { art: 'hover', cap: 'Odile parks the ship over the hills and drops two ropes. "Nobody goes down alone," she says, "and nobody gets left down there. Go get your mother."' },
    ];
    if (d === 4) return [
      { art: 'letgo', o: { tally: 1, open: 0.35 }, cap: '"I know you two," says what is left of Tally. "You are my boys. You have mud on you. Did everybody get out?"' },
      { art: 'alone', cap: 'Everybody but you, Mom. She thinks about that. "Then I had better finish up," she says. One ring open. Two to go.' },
    ];
    if (d === 5) return [
      { art: 'letgo', o: { tally: 1, open: 0.65 }, cap: '"You came back again," says Tally. "I had a speech ready about why you should not, and I have lost my place. Are you both eating?"' },
      { art: 'hover', cap: "Two rings open. One to go. Up on the ship, Harlan's choir has learned a second song. It's better than the first one." },
    ];
    if (d === 6) return [
      { art: 'letgo', o: { tally: 1, open: 1 }, cap: '"Are they clear?" asks Tally. "All of them?" All of them, Mom. "Oh," she says. "Good." And after ten thousand years, she lets go.' },
      { art: 'climb', cap: 'Monday ends. You carry her all the way back up, one brother on each side, and she complains about the stairs. There are no stairs.' },
      { art: 'plums', cap: 'They land in a place with two moons and a lot of plums. Population: 409. You stop at her door to wipe your feet. "Never mind that, dear," says Tally. "Breakfast."' },
      { art: 'sendback', cap: 'Then they mop the ship, leave a note in the kitchen, and send it back to where it all began. Tally packs a copy of herself. "Somebody has to have the boys," she says.' },
    ];
    return [
      { art: 'beads', cap: "That's another Monday fixed. There are hundreds more, all in a row, and in every one of them it's almost 6:12." },
      { art: 'plums', cap: `"That makes ${d - 6}," says Tally, from her chair under the plum tree. "Off you go, then. Look after your brother." She says it to both of you.` },
    ];
  }

  const CPS = 52;
  function makeScene(getPanels, o) {
    o = o || {};
    let panels = [], i = 0, t = 0, out = 0, total = 0;
    const len = (p) => 0.5 + p.cap.length / CPS + 1.7 + p.cap.length * 0.019 + (p.hold || 0) + (o.slow || 0);
    const sc = {
      done: false,
      get panel() { return i; },
      get count() { return panels.length; },
      start: guard(() => { panels = getPanels(); i = 0; t = 0; out = 0; total = 0; sc.done = false; layers.clear(); }),
      update: guard((dt, input) => {
        if (sc.done) return;
        if (!panels.length) panels = getPanels();
        dt = Math.min(0.1, Number(dt) || 0); input = input || {};
        t += dt; total += dt;
        if (out) { out += dt; if (out > 0.45) finish(); return; }
        if (total < 0.3) return;                       // ignore the press that opened the scene
        const p = panels[i], typedAt = 0.5 + p.cap.length / CPS;
        if (input.back) { out = 0.001; return; }
        if (input.ok || input.click) { if (t < typedAt) { t = typedAt; return; } next(); return; }
        if (t > len(p)) next();
      }),
      draw: guard((ctx) => {
        if (!panels.length) panels = getPanels();
        const p = panels[Math.min(i, panels.length - 1)];
        ctx.save();
        // the drawing is pinned to the workshop wall, its caption is on a steel plate below
        wall(ctx, total, { lamp: false });
        const K = 0.84, AW = VW * K, AH = 420, AX = (VW - AW) / 2, AY = 30, B = 11, acc = o.col || W.amber, settle = 1 - ease(t / 0.5);
        ctx.save();
        ctx.translate(VW / 2, AY); ctx.rotate((i % 2 ? 0.004 : -0.004) + settle * (i % 2 ? -0.012 : 0.012)); ctx.translate(-VW / 2, -AY);
        paper(ctx, AX - B, AY - B, AW + B * 2, AH + B * 2, { seed: 40 + i });
        ctx.save();
        ctx.beginPath(); ctx.rect(AX, AY, AW, AH); ctx.clip();
        ctx.fillStyle = '#000'; ctx.fillRect(AX, AY, AW, AH);
        ctx.translate(AX, AY); ctx.scale(K, K);
        ctx.save();
        const z = 1.012 + Math.min(t, 14) * 0.0032;      // slow push in
        ctx.translate(VW / 2, 250); ctx.scale(z, z); ctx.translate(-VW / 2, -250);
        const art = ART[p.art];
        try { art(ctx, t, p.o); } catch (err) { warn(err); }
        ctx.restore();
        ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over'; ctx.setLineDash([]);
        vignette(ctx, 0.35);
        ctx.restore();
        ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over'; ctx.setLineDash([]);
        if (t < 0.45 && i > 0) { ctx.fillStyle = `rgba(243,230,202,${clamp(1 - t / 0.45)})`; ctx.fillRect(AX, AY, AW, AH); }
        ctx.strokeStyle = 'rgba(43,29,16,0.8)'; ctx.lineWidth = 1.5; ctx.strokeRect(AX, AY, AW, AH);
        for (const e of [0, 1]) screw(ctx, AX + 6 + e * (AW - 12), AY - 3, 7, 0.4 + e * 0.7);
        ctx.restore();
        // caption
        const lines = wrap(ctx, p.cap, 760, 21, 600), y0 = 520 + (3 - Math.min(3, lines.length)) * 13;
        plate(ctx, 72, 486, 816, 138, acc);
        ctx.fillStyle = A(acc, 0.9); ctx.fillRect(88, y0 - 18, 3, lines.length * 27 - 3);
        typed(ctx, lines, (t - 0.5) * CPS, 102, y0, 27, 21, W.white, 600);
        for (let k = 0; k < panels.length; k++) { ctx.fillStyle = k === i ? acc : k < i ? A(acc, 0.5) : 'rgba(255,240,220,0.2)'; ctx.fillRect(102 + k * 24, 603, 18, 3); }
        { const kw = keyWords(); txt(ctx, kw.ok + '  NEXT      ' + kw.back + '  SKIP', 866, 608, 12, W.dim, 'right', 700, 1.5); }
        const fade = Math.max(i ? 0 : 1 - t / 0.45, out / 0.45);
        if (fade > 0) { ctx.fillStyle = `rgba(0,0,0,${clamp(fade)})`; ctx.fillRect(-EX(), 0, VW + 2 * EX(), VH); }
        ctx.restore();
      }),
    };
    function next() { if (i + 1 >= panels.length) { if (!out) out = 0.001; return; } i++; t = 0; sfx('menu_move'); }
    function finish() { sc.done = true; layers.clear(); if (o.onDone) o.onDone(); }
    return sc;
  }
  const intro = makeScene(() => INTRO, { onDone() { st().intro = 1; persist(); } });
  intro.needed = guard(() => !st().intro, false);
  function ending(depth) {
    const d = Math.max(1, Math.floor(Number(depth) || wins() || 1));
    const e = makeScene(() => endingPanels(d), { slow: 0.8, col: d >= 6 ? C.gold : d >= 3 ? STEEL_ACC[2] : W.amber, onDone() { const s = st(); s.end = Math.max(s.end || 0, d); persist(); } });
    e.start();
    return e;
  }

  // ================================================================
  // archive: found notes and the bestiary
  // ================================================================
  // one tab per floor in the order they are met, then the creatures (FOE); the Cold Shift gets its tab once it is open
  const FOE = 4, tabList = () => placeOrder().map((p, i) => ({ n: 'F' + (i + 1), p })).concat({ n: 'BESTIARY', p: FOE });
  const placeAt = (tab) => (tabList()[tab] || tabList()[0]).p;
  const cx = { tab: 0, sel: 0, mx: -1, my: -1, t: 0, rows: [], tabs: [], back: null };
  function entries(tab) {
    const s = st();
    const p = placeAt(tab);
    if (p !== FOE) return LOGS.filter((l) => l.f === p).map((l) => ({ kind: 'log', open: !!s.logs[l.id], title: l.title, item: l }));
    return bestiary().map((f) => ({ kind: 'foe', open: !!s.foes[f.id], title: (foeDef(f) || {}).name || f.id, item: f }));
  }
  const inR = (r, x, y) => r && x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
  function setTab(n) { const k = tabList().length; cx.tab = (n + k) % k; cx.sel = 0; sfx('menu_move'); }
  const codex = {
    done: false,
    open: guard(() => {
      codex.done = false; cx.t = 0; cx.mx = cx.my = -1;
      const s = st();
      cx.tab = Math.max(0, placeOrder().findIndex((f) => LOGS.some((l) => l.f === f && s.logs[l.id])));
      cx.sel = Math.max(0, entries(cx.tab).findIndex((e) => e.open));
    }),
    update: guard((dt, i) => {
      i = i || {}; cx.t += Number(dt) || 0;
      const list = entries(cx.tab), n = list.length;
      if (i.back) { codex.done = true; sfx('menu_ok'); return; }
      if (i.left) setTab(cx.tab - 1);
      else if (i.right || (i.ok && cx.t > 0.25)) setTab(cx.tab + 1);
      else if (i.up) { if (cx.sel > 0) { cx.sel--; sfx('menu_move'); } else { setTab(cx.tab - 1); cx.sel = entries(cx.tab).length - 1; } }
      else if (i.down) { if (cx.sel < n - 1) { cx.sel++; sfx('menu_move'); } else setTab(cx.tab + 1); }
      const moved = i.mx !== cx.mx || i.my !== cx.my, first = cx.mx === -1;
      cx.mx = i.mx; cx.my = i.my;
      if ((moved && !first) || i.click) { const k = cx.rows.findIndex((r) => inR(r, i.mx, i.my)); if (k >= 0 && k < entries(cx.tab).length && k !== cx.sel) { cx.sel = k; if (i.click) sfx('menu_move'); } }
      if (i.click) {
        const k = cx.tabs.findIndex((r) => inR(r, i.mx, i.my)); if (k >= 0 && k !== cx.tab) setTab(k);
        if (inR(cx.back, i.mx, i.my)) { codex.done = true; sfx('menu_ok'); }
      }
    }),
    draw: guard((ctx, t) => {
      t = Number(t) || 0;
      const list = entries(cx.tab), tabs = tabList(), place = placeAt(cx.tab), acc = STEEL_ACC[place], ink = INK_ACC[place];
      cx.sel = Math.max(0, Math.min(cx.sel, list.length - 1));
      ctx.save();
      wall(ctx, t, { lampX: 480 });
      const s = st(), logs = logsNow(), nl = logs.filter((l) => s.logs[l.id]).length, foes = bestiary(), nf = foes.filter((f) => s.foes[f.id]).length;
      txt(ctx, 'ARCHIVE', 40, 58, 34, W.white, 'left', 700, 6);
      txt(ctx, "MOM'S PARTS CATALOG  //  NOTES AND CREATURES", 42, 80, 12, W.dim, 'left', 600, 2.5);
      box(ctx, 742, 30, 186, 52, 7); ctx.fillStyle = 'rgba(28,21,16,0.88)'; ctx.fill(); ctx.strokeStyle = W.dark; ctx.lineWidth = 1.5; ctx.stroke();
      txt(ctx, `${nl} / ${logs.length} NOTES`, 918, 51, 15, W.amber, 'right', 700, 2);
      txt(ctx, `${nf} / ${foes.length} CREATURES`, 918, 73, 15, STEEL_ACC[FOE], 'right', 700, 2);
      // tabs
      cx.tabs = [];
      const step = tabs.length > 4 ? 57 : 74;
      tabs.forEach(({ n, p }, i) => {
        const w = p === FOE ? (tabs.length > 4 ? 116 : 122) : step - 8, x = 40 + i * step, y = 98, on = i === cx.tab, col = STEEL_ACC[p];
        box(ctx, x, y, w, 30, 6);      // index tabs: the open one is paper
        ctx.fillStyle = on ? '#f5e8cb' : 'rgba(40,34,30,0.95)'; ctx.fill(); ctx.strokeStyle = on ? W.dark : A(col, 0.45); ctx.lineWidth = on ? 1.6 : 1; ctx.stroke();
        if (on) { ctx.fillStyle = INK_ACC[p]; ctx.fillRect(x + 8, y + 25, w - 16, 2.5); }
        txt(ctx, n, x + w / 2, y + 20, 14, on ? W.ink : col, 'center', 700, 2);
        cx.tabs.push({ x, y, w, h: 30 });
      });
      // list
      const LX = 40, LY = 138, LW = 344, LH = 448;
      plate(ctx, LX, LY, LW, LH, acc);
      txt(ctx, place !== FOE ? FLOOR[place].name : 'CREATURES', LX + 18, LY + 25, 13, acc, 'left', 700, 2.5);
      const avail = LH - 48, rh = Math.min(46, avail / list.length);
      cx.rows = list.map((e, i) => {
        const y = LY + 38 + i * rh, on = i === cx.sel, r = { x: LX + 10, y, w: LW - 20, h: rh - 4 };
        box(ctx, r.x, r.y, r.w, r.h, 5);
        ctx.fillStyle = on ? A(W.amber, 0.24) : 'rgba(18,13,10,0.42)'; ctx.fill(); ctx.strokeStyle = on ? W.amber : 'rgba(255,240,220,0.07)'; ctx.lineWidth = on ? 1.5 : 1; ctx.stroke();
        if (on) { ctx.fillStyle = W.amber; ctx.fillRect(r.x, r.y + 5, 3, r.h - 10); }
        const ty = r.y + r.h / 2 + 5, no = e.kind === 'log' ? String(e.item.n).padStart(2, '0') : String(i + 1).padStart(2, '0');
        txt(ctx, no, r.x + 14, ty, 13, e.open ? acc : W.faint, 'left', 700, 1);
        txt(ctx, e.open ? fit(ctx, e.title, r.w - 64, 16, 600) : e.kind === 'log' ? 'Not found yet' : 'Not met yet', r.x + 44, ty, 16, e.open ? (on ? W.white : W.text) : W.faint, 'left', 600, 0.3);
        if (!e.open) lock(ctx, r.x + r.w - 18, r.y + r.h / 2, W.faint);
        return r;
      });
      // reading pane: a page of the catalogue, clipped to a steel board
      const RX = 402, RW = 518;
      plate(ctx, RX, 98, RW, 488, null, { stripe: false });
      paper(ctx, RX + 11, 109, RW - 22, 466, { seed: 11 + cx.tab * 30 + cx.sel });
      clip(ctx, RX + RW / 2, 104);
      const e = list[cx.sel];
      if (e && e.kind === 'log') logPane(ctx, e, RX, 98, RW, ink, t); else if (e) foePane(ctx, e, RX, 98, RW, ink, t);
      // footer
      box(ctx, 32, 599, 420, 25, 6); ctx.fillStyle = 'rgba(28,21,16,0.8)'; ctx.fill();
      { const kw = keyWords(); txt(ctx, 'UP / DOWN  BROWSE      ' + kw.ok + '  NEXT SECTION      ' + kw.back + '  BACK', 42, 616, 12, W.dim, 'left', 700, 1.5); }
      cx.back = { x: 800, y: 594, w: 120, h: 32 };
      const hov = inR(cx.back, cx.mx, cx.my);
      plate(ctx, 800, 594, 120, 32, null, { r: 7, rivets: false, stripe: false, flat: true });
      if (hov) { box(ctx, 801, 595, 118, 30, 6); ctx.fillStyle = W.amber; ctx.fill(); }
      txt(ctx, 'BACK', 860, 616, 15, hov ? W.dark : W.white, 'center', 700, 3);
      ctx.restore();
    }),
  };
  function lock(ctx, x, y, col, k) {
    k = k || 1; ctx.save(); ctx.translate(x, y); ctx.scale(k, k); ctx.fillStyle = col; ctx.strokeStyle = col; ctx.lineWidth = 1.6;
    ctx.fillRect(-5, -1, 10, 7.5); ctx.beginPath(); ctx.arc(0, -1, 3.4, Math.PI, 0); ctx.stroke(); ctx.restore();
  }
  function lockedPane(ctx, x, y, w, l1, l2) {
    lock(ctx, x + w / 2, y + 190, A(W.ink2, 0.55), 5);
    txt(ctx, l1, x + w / 2, y + 262, 20, W.ink, 'center', 700, 2);
    wrap(ctx, l2, w - 140, 16, 600).forEach((l, i) => txt(ctx, l, x + w / 2, y + 290 + i * 22, 16, W.ink2, 'center', 600));
  }
  function logPane(ctx, e, x, y, w, acc, t) {
    const l = e.item;
    if (!e.open) { lockedPane(ctx, x, y, w, 'NOT FOUND YET', l.gate && wins() < l.gate ? `This one turns up on Floor ${floorNoOf(l.f)} after you've beaten the Recurrent${l.gate > 1 ? ' twice' : ''}.` : `Somebody dropped this on Floor ${floorNoOf(l.f)}. Look in quiet rooms.`); return; }
    portrait(ctx, l.face || 'NOTE', x + 26, y + 26, 72, t, 0.35);
    const tl = wrap(ctx, l.title, w - 140, 27, 700).slice(0, 2);
    tl.forEach((s, i) => txt(ctx, s, x + 116, y + 54 + i * 28, 27, W.ink, 'left', 700, 0.4));
    txt(ctx, l.speaker, x + 116, y + 78 + (tl.length - 1) * 28, 15, acc, 'left', 700, 0.5);
    ctx.fillStyle = A(acc, 0.45); ctx.fillRect(x + 26, y + 126, w - 52, 1);
    typed(ctx, wrap(ctx, l.text, w - 56, 18, 600), 1e9, x + 28, y + 160, 26, 18, W.ink, 600);
  }
  function foePane(ctx, e, x, y, w, acc, t) {
    const f = e.item, def = foeDef(f) || {};
    if (!e.open) { lockedPane(ctx, x, y, w, 'NOT MET YET', 'Tally only writes up things you have bumped into yourself.'); return; }
    ctx.save(); box(ctx, x + 26, y + 26, w - 52, 208, 3); ctx.fillStyle = '#1f3a52'; ctx.fill(); ctx.strokeStyle = W.ink; ctx.lineWidth = 1.5; ctx.stroke(); ctx.clip(); ctx.lineWidth = 1;      // blueprint
    ctx.strokeStyle = 'rgba(190,225,255,0.13)'; for (let q = 0; q < w; q += 22) { ctx.beginPath(); ctx.moveTo(x + 26 + q, y); ctx.lineTo(x + 26 + q, y + 240); ctx.stroke(); } for (let q = 0; q < 220; q += 22) { ctx.beginPath(); ctx.moveTo(x, y + 26 + q); ctx.lineTo(x + w, y + 26 + q); ctx.stroke(); }
    light(ctx, x + w / 2, y + 130, 160, def.color && def.color[0] === '#' ? def.color : acc, 0.22);
    creature(ctx, def, x + w / 2, y + (f.boss != null ? 196 : 176), f.boss === 0 ? 46 : f.boss === 1 ? 38 : f.boss === 2 ? 40 : f.boss === 3 ? 48 : 32, t, f.id);   // standing creatures are drawn upwards from their feet
    ctx.restore();
    txt(ctx, fit(ctx, String(def.name || f.id), w - 56, 28, 700, 1), x + 28, y + 274, 28, W.ink, 'left', 700, 1);
    txt(ctx, fit(ctx, f.boss != null ? def.title || 'Guardian' : 'Creature', w - 60, 14, 600, 1), x + 28, y + 296, 14, acc, 'left', 700, 1);
    typed(ctx, wrap(ctx, f.text2 && wins() >= 3 ? f.text2 : f.text, w - 56, 18, 600), 1e9, x + 28, y + 332, 26, 18, W.ink, 600);
  }

  // ================================================================
  // loop-reset line
  // ================================================================
  const dl = { key: null, text: '' };
  function deathLine(info) {
    info = info || {};
    const run = G.run || {}, c = ctxOf(info), key = (run.id || '') + '/' + c.loop + '/' + (G.save && G.save.deaths);
    if (dl.key === key && dl.text) return dl.text;                 // safe to call every frame
    c.quit = info.cause === 'Abandoned';
    c.boss = run.boss ? c.floor : -1;
    const used = st().deaths, pool = [];
    for (const g of DEATHS) { if (g.c && !g.c(c)) continue; g.t.forEach((s) => pool.push({ s, n: used[hash(s)] || 0 })); if (c.quit || c.boss >= 0 || c.loop === 1) break; }
    const low = Math.min(...pool.map((p) => p.n)), best = pool.filter((p) => p.n === low);
    // early groups are the most specific, so prefer them while they are fresh
    const p = c.quit || c.boss >= 0 || c.loop === 1 ? best[0] : best[Math.floor(Math.random() * Math.min(best.length, 6))];
    used[hash(p.s)] = p.n + 1;
    dl.key = key; dl.text = p.s;
    return p.s;
  }

  // ---------------------------------------------------------------- register
  G.story = {
    event: guard(event), update: guard(update), draw: guard((ctx, t) => { drawRadio(ctx, t); teach.draw(ctx); }),
    objective: guard(objective, ''), progress: guard(progress, { label: 'Fix the ship: parts recovered', have: 0, need: 9 }),
    nextLog: guard(nextLog, null), collect: guard(collect), logCard: guard(logCard),
    intro, ending: guard(ending, null), codex, deathLine: guard(deathLine, ''),
    // for tests and tools
    _data: { LINES, LOGS, FOES, DEATHS, INTRO, endingPanels, PARTS, radio, teach, codexState: cx },
  };
})();
