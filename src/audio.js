/*
 * NUTS & BOLTZ — audio.js
 *
 * Every sound in the game is synthesised at runtime with the Web Audio API. There are no sound files.
 *
 * Sound rules from the owner (apply to every sound here, music included):
 *   - No horns or brass-like sounds. Music uses low strings, soft pads, drums and bass.
 *   - No bells, chimes, glass tinkles or music boxes (unless the screen really shows wind chimes).
 *   - Metal is heavy and damped: body below ~400 Hz, a short dull knock with a little grit, everything
 *     above ~2 kHz rolled off, dead within 0.1–0.25 s, one hit at a time. Clicks are soft and dry.
 *   - Robots sound like soft servo hums, pressurised air, warm electric tones and low thumps.
 *   - No steady staticky noise (rain, hiss, steam, wind): noise is dark, soft, short and rare.
 *   - The mix must never get chaotic: see "The mix" below.
 *
 * Public API (every function is safe to call at any time and never throws):
 *   G.audioInit()            create / resume the AudioContext (call from a user gesture)
 *   G.sfx(name, arg)         one-shot sound effect; unknown names are ignored. `arg` is optional:
 *                              a player object or { p: player } (player two's sounds sit lower and to the
 *                              right), a number (flow level, charge, progress…) or { charge, i, k, pan }.
 *   G.music(mode)            0 | 1 | 2 (floor / biome), 'menu', 'boss', or null (fade out)
 *   G.musicIntensity(v)      0 = calm, 1 = combat (the music gets fuller, not louder)
 *   G.musicStage(n)          boss music stage 0..2 (G.bossSfx keeps it equal to the boss's phase)
 *   G.bossSfx(b, state, fin) called by enemies.js once per boss frame: plays each boss move's warning,
 *                            strike and small parts (bm_* sounds) from the move's own state; no sound calls in boss code
 *   G.setVolume(v), G.getVolume()                                     master volume 0..1
 *   G.setMusicVolume(v), G.getMusicVolume(), G.setSfxVolume(v), G.getSfxVolume()   0..1 each
 *   G.toggleMute()           toggles mute, returns the new muted state (true = muted)
 *   G.isMuted()              current muted state
 *   G.sfxNames()             every sound name (for tools)
 *   G._audioLab.render(...)  offline rendering for the balance tools (see the end of this file)
 *
 * Keep-alive sounds (call again and again while the thing lasts; they fade out by themselves when the
 * calls stop): gun_lumen (beam), gun_longbow_draw (drawing), lowhp (low-health heartbeat), eshot (the
 * enemy-fire bed). gun_torrent is called once per shot; its motor spins up and winds down by itself.
 *
 * The mix:
 *   Groups, in order of importance:  A danger to you (hits on a player, low health, a brother down, boss and
 *   heavy wind-ups, hazards) > B your own actions (guns, dash, melee, pickups) > C everything else (enemy fire,
 *   bullet hits, deaths, explosions, breakables) ; U = menus and stingers (never pushed back).
 *   - When an A sound plays, B and C step back a little for a moment.
 *   - The same sound again within a few hundredths of a second does not stack: the first one gets a little
 *     fuller instead. Each kind has a small cap on copies playing at once; past a soft total, C sounds are
 *     dropped first, then B. A and U always play.
 *   - Repeated sounds (automatic guns, hits, pickups) get a little quieter and softer the longer they go on.
 *   - A gentle dip around 3 kHz on all effects deepens when the room is busy (that range tires the ear).
 *   - Music: fuller in a fight, not louder, with a dip where the guns sit; it ducks under big moments.
 *   - A gentle glue compressor and a safety limiter at -1 dBFS sit at the end; neither should pump.
 *
 * Signal graph:
 *   voices ─► event gain ─(lowpass if tired)─(panner)─► group bus A/B/C/U ─► de-harsh EQ ─► sfxBus ─┐
 *   music layers ─► layer EQ ─► level ─► musicBus ─► duck ──────────────────────────────────────────┼─► master ─► glue ─► limiter ─► out
 *   arp sends / far ambience ─► delay ─► musicBus                                                    │
 */
(() => {
  'use strict';
  const G = window.G;

  // ---------------------------------------------------------------------------
  // State
  // ---------------------------------------------------------------------------
  let ctx = null;            // AudioContext (created lazily in audioInit)
  let master = null;         // master volume gain
  let comp = null;           // gentle glue compressor
  let limiter = null;        // safety limiter
  let sfxBus = null;         // all effects
  let deharsh = null;        // peaking dip around 3 kHz on all effects
  let bus = null;            // group buses { A, B, C, U }
  let musicBus = null;       // all music layers
  let duck = null;           // music ducking gain (dips under big moments)
  let delayIn = null;        // shared feedback-delay send for the music arps and the far workshop sounds
  let noiseBuf = null;       // 2 s of white noise, reused by every noise voice
  let failed = false;        // Web Audio missing or broken → everything is a no-op

  let volume = 0.7;
  let muted = false, musicVol = 1, sfxVol = 1;          // the last two are the player's own mix, 0..1
  try {
    const v = parseFloat(localStorage.getItem('loopborn_vol'));
    if (isFinite(v)) volume = Math.min(1, Math.max(0, v));
    muted = localStorage.getItem('loopborn_mute') === '1';
    const part = (k) => { const n = parseFloat(localStorage.getItem(k)); return isFinite(n) ? Math.min(1, Math.max(0, n)) : 1; };
    musicVol = part('loopborn_music'); sfxVol = part('loopborn_sfx');
  } catch (e) { /* storage unavailable: keep defaults */ }

  // Mix bookkeeping.
  let vEnds = [];                          // end times of oscillators / noise sources sounding (hard safety cap)
  const MAX_VOICES = 90;
  let evs = [];                            // sound events still sounding: { key, name, grp, t, end, g, base, n }
  let lastEv = Object.create(null);        // key → newest event
  let fatigue = Object.create(null);       // key → { f, t }
  let S = {};                              // small per-sound memory (alternating sides, burst index…)
  let crowdC = 1, crowdB = 1;              // current C- and B-bus levels from crowding
  let backUntil = 0;                       // B/C stepped back until this time (an A sound is playing)
  let stats = { played: 0, merged: 0, capped: 0, dropped: 0 };   // what the mix did (read by the lab)

  // Offline rendering ("lab") support: now() = ctx time + tOff, so events can be placed on a virtual clock.
  let tOff = 0;
  let lab = false;

  // While one sound plays: its loudness trim, where its voices go, and the event they belong to.
  let trim = 1;
  let out = null;          // event gain (voices connect here)
  let outBase = null;      // the event's panner or group bus (sustained voices connect here)
  let curEv = null;
  let curPan = null;       // the event's panner, if it has one
  let basePan = 0;

  const now = () => ctx.currentTime + tOff;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const rnd = (a, b) => a + Math.random() * (b - a);
  const pick = (arr) => arr[(Math.random() * arr.length) | 0];
  const later = (fn, ms) => { if (!lab) setTimeout(fn, ms); };     // never disconnect nodes of an offline render

  // Merge window (seconds): the same sound again inside it makes the first one fuller instead of stacking.
  const MERGE_DEFAULT = 0.035;
  const MERGE = {
    gun_carbine: 0.045, gun_twinfang: 0.04, gun_torrent: 0.03, gun_stormcoil: 0.06, gun_pulsar: 0.03,
    gun_pulsar_beat: 0.03, gun_hailstorm: 0.06, gun_hailstorm_bounce: 0.06, gun_breacher: 0.12,
    gun_longbow_ready: 0.2, gun_hailstorm_blast: 0.06, shoot_carbine: 0.05, shoot_scatter: 0.06,
    shoot_needle: 0.045, shoot_lobber: 0.06, shoot_rail: 0.06,
    gun_riveter: 0.045, gun_riveter_pop: 0.02, gun_haulline: 0.15, gun_haulline_hit: 0.06, gun_coldsnap_freeze: 0.06, gun_coldsnap_crack: 0.05,
    hit: 0.05, pickup: 0.06, kill: 0.05, explode: 0.06, block: 0.05, melee_cut: 0.05, menu_move: 0.03,
    dash2: 0.08, overclock: 0.05, grab: 0.05, revive_tick: 0.1, land: 0.08, hz_warn: 0.12, breakable: 0.05, hz_press: 0.1, hz_press_warn: 0.15,
    bm_pods_burst: 0.12, bm_pods_throw: 0.1, bm_crates_hit: 0.1, bm_belt_hit: 0.12, bm_presses_hit: 0.1, bm_hook_hit: 0.3, bm_strikes_tick: 0.07, bm_shed_burst: 0.12, bm_whip: 0.2,
  };
  // How many copies of one sound may sound at once (default 4).
  const PER_NAME = { hit: 2, pickup: 2, kill: 3, explode: 3, elite_kill: 2, breakable: 3, gun_hailstorm_bounce: 2,
    gun_hailstorm_blast: 3, melee_cut: 2, dash2: 2, block: 2,
    hz_press: 2, hz_press_warn: 2, gun_riveter_pop: 3, gun_haulline_hit: 2, gun_coldsnap_freeze: 2, gun_coldsnap_crack: 2, bm_crates_hit: 2, bm_belt_hit: 2, bm_presses_hit: 2, bm_pods_burst: 2, bm_pods_throw: 2, bm_strikes_tick: 2, bm_shed_burst: 2 };
  const MUSIC_BUS = 0.45;     // music sits a few dB under the guns
  const SOFT_TOTAL = 14;     // past this many events, C sounds are dropped
  const HARD_TOTAL = 22;     // past this many, B sounds are dropped too (A and U always play)
  // Keep-alive sounds handle their own repeats.
  const SUSTAINED = new Set(['gun_lumen', 'gun_coldsnap', 'gun_longbow_draw', 'lowhp', 'eshot', 'bm_beam_on', 'bm_burrow_travel']);

  // Importance groups (see "The mix" above). Anything not listed: hz_* → A, gun_/shoot_/vault → B, else C.
  const GROUP = Object.create(null);
  'hurt downed lowhp windup boss phase death'.split(' ').forEach((n) => { GROUP[n] = 'A'; });
  'dash melee melee_cut pickup grab gadget land alt rupture overheat overclock block revive_tick flow_up flow_lost heal'
    .split(' ').forEach((n) => { GROUP[n] = 'B'; });
  'menu_move menu_ok buy deny item chest fault clear portal win boss_die door revive'.split(' ').forEach((n) => { GROUP[n] = 'U'; });
  // Boss moves: warnings and strikes are danger (A); the small repeated parts of a move are C.
  'bm_strikes_tick bm_pods_throw bm_shed_hang bm_burrow_travel bm_beam_on bm_crates_hit bm_belt_hit'.split(' ').forEach((n) => { GROUP[n] = 'C'; });
  function grpOf(name) {
    if (GROUP[name]) return GROUP[name];
    if (name.startsWith('hz_') || name.startsWith('bm_')) return 'A';
    if (name.startsWith('gun_') || name.startsWith('shoot_') || name.startsWith('vault')) return 'B';
    return 'C';
  }
  // Sounds whose loudness should wear down when repeated fast.
  const TIRES = (name) => (name.startsWith('gun_') && name !== 'gun_riveter_pop') ||   // a row of rivet pops stays even
    name.startsWith('shoot_') || name === 'hit' || name === 'pickup' || name === 'kill' || name === 'explode';

  // Music ducking under big moments: name → [music level 0..1, seconds held before it recovers].
  const DUCK = {
    boss: [0.45, 2.6], boss_die: [0.4, 3.2], death: [0.35, 3.2], win: [0.5, 3], phase: [0.55, 1.3],
    item: [0.72, 1.0], fault: [0.62, 1.5], rupture: [0.7, 0.6], explode: [0.9, 0.25], hurt: [0.82, 0.3],
    downed: [0.6, 1.0], revive: [0.78, 0.8], clear: [0.8, 0.8], portal: [0.7, 1.0], elite_kill: [0.85, 0.5],
    gun_breacher: [0.92, 0.15], gun_longbow_perfect: [0.8, 0.4], gun_pulsar_beat: [0.94, 0.1], windup: [0.85, 0.6],
    bm_bell_ring: [0.6, 1.2], bm_burrow_rise: [0.8, 0.5], bm_strangle: [0.8, 0.6], bm_refract: [0.85, 0.5], bm_hands: [0.85, 0.5],
    hz_press: [0.88, 0.3], hz_bell: [0.72, 1.2], hz_maelstrom: [0.75, 0.5], hz_glassplate: [0.82, 0.4], hz_sporepod: [0.84, 0.3],
    hz_conduit: [0.86, 0.4], hz_prism: [0.86, 0.5], gadget: [0.9, 0.3], gun_swap: [0.88, 0.3],
  };

  // Loudness trims per sound, measured offline (scratchpad tool: render each sound, K-weighted
  // momentary loudness, then scale toward a target per category). 1 = as designed.
  // BEGIN TRIM
  const TRIM = {
    alt: 1.659, block: 1.095, bm_beam: 1.189, bm_beam_on: 0.708, bm_beam_warn: 0.556, bm_bell_go: 1.679,
    bm_bell_ring: 0.785, bm_bell_warn: 0.473, bm_belt: 1.738, bm_belt_hit: 4.467, bm_belt_warn: 0.861,
    bm_burrow_rise: 0.892, bm_burrow_sink: 0.813, bm_burrow_travel: 0.474, bm_burrow_warn: 0.955, bm_crates: 1.259,
    bm_crates_hit: 1.303, bm_crates_warn: 0.684, bm_hands: 1.135, bm_hands_warn: 2.089, bm_hook: 0.724,
    bm_hook_hit: 1.059, bm_hook_warn: 0.794, bm_magnet: 0.881, bm_magnet_warn: 0.422, bm_pods_burst: 1.162,
    bm_pods_throw: 1.603, bm_presses: 0.832, bm_presses_hit: 1.047, bm_presses_warn: 0.684, bm_refract: 1.135,
    bm_refract_warn: 0.767, bm_replay: 1.174, bm_replay_warn: 0.617, bm_roots: 1.973, bm_roots_warn: 0.468,
    bm_shed_burst: 2.089, bm_shed_hang: 0.556, bm_shed_peel: 1.927, bm_strangle: 1.023, bm_strangle_warn: 0.661,
    bm_strikes_tick: 1.496, bm_strikes_warn: 0.437, bm_whip: 1.531, bm_whip_warn: 0.668, boss: 0.676, boss_die: 0.794,
    breakable: 1.048, buy: 0.902, chest: 0.978, clear: 0.716, dash: 3.313, dash2: 1.216, death: 0.653, deny: 0.933,
    door: 0.912, downed: 1.288, elite_kill: 0.569, explode: 0.758, fault: 0.892, flow_lost: 1.349, flow_up: 1.012,
    gadget: 1.496, grab: 1.463, gun_breacher: 1.047, gun_breacher_pump: 1.047, gun_carbine: 2.065,
    gun_coldsnap: 1.084, gun_coldsnap_crack: 1.084, gun_coldsnap_freeze: 1.084, gun_hailstorm: 1.275,
    gun_hailstorm_blast: 0.803, gun_hailstorm_bounce: 1.275, gun_hailstorm_reload: 1.275, gun_haulline: 1.928,
    gun_haulline_hit: 1.928, gun_longbow: 0.934, gun_longbow_draw: 0.934, gun_longbow_perfect: 0.934,
    gun_longbow_ready: 1.084, gun_lumen: 0.602, gun_pulsar: 1.514, gun_pulsar_beat: 1.514, gun_riveter: 1.64,
    gun_riveter_pop: 1.64, gun_stormcoil: 5.755, gun_swap: 1.161, gun_torrent: 0.923, gun_twinfang: 3.507,
    heal: 1.047, hit: 1.738, hurt: 1.259, hz_bell: 0.776, hz_bell_warn: 0.617, hz_conduit: 1.059,
    hz_conduit_warn: 1.513, hz_glassplate: 1.365, hz_glassplate_warn: 4.499, hz_maelstrom: 0.881,
    hz_maelstrom_pull: 0.989, hz_maelstrom_warn: 1.122, hz_press: 0.841, hz_press_warn: 0.556, hz_prism: 0.776,
    hz_prism_warn: 0.653, hz_sporepod: 1.274, hz_sporepod_warn: 0.923, hz_warn: 1.135, item: 0.822, kill: 0.944,
    land: 1.023, melee: 2.161, melee_cut: 1.659, menu_move: 2.4, menu_ok: 0.569, overclock: 1.585, overheat: 1.531,
    phase: 0.794, pickup: 1.302, portal: 0.933, revive: 1.012, revive_tick: 1.604, rupture: 0.785,
    shoot_carbine: 2.065, shoot_lobber: 1.928, shoot_needle: 4.417, shoot_rail: 1.447, shoot_scatter: 2.754,
    vault: 1.216, vault_hurdle: 1.216, vault_roll: 0.912, vault_slide: 1.274, win: 1.289, windup: 0.484,
  };
  // END TRIM

  // ---------------------------------------------------------------------------
  // Initialisation
  // ---------------------------------------------------------------------------
  function build(offline, labOpts) {
    if (offline) ctx = offline;
    else {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) { failed = true; return; }
      ctx = new AC({ latencyHint: 'interactive' });
    }
    const raw = !!(labOpts && labOpts.raw);

    comp = ctx.createDynamicsCompressor();          // gentle glue: 2:1 from -12 dB, slow enough not to pump
    comp.threshold.value = -12;
    comp.knee.value = 10;
    comp.ratio.value = 2;
    comp.attack.value = 0.02;
    comp.release.value = 0.3;

    limiter = ctx.createDynamicsCompressor();       // safety net only
    limiter.threshold.value = -1;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.1;

    master = ctx.createGain();
    master.gain.value = labOpts ? (labOpts.volume != null ? labOpts.volume : 1) : (muted ? 0 : volume);
    if (raw) master.connect(ctx.destination);
    else { master.connect(comp); comp.connect(limiter); limiter.connect(ctx.destination); }

    sfxBus = ctx.createGain();
    sfxBus.gain.value = 0.9 * (labOpts ? 1 : sfxVol);
    sfxBus.connect(master);
    deharsh = ctx.createBiquadFilter();
    deharsh.type = 'peaking';
    deharsh.frequency.value = 3200;
    deharsh.Q.value = 0.8;
    deharsh.gain.value = -2;
    deharsh.connect(sfxBus);
    bus = {};
    for (const k of ['A', 'B', 'C', 'U']) { bus[k] = ctx.createGain(); bus[k].connect(deharsh); }
    out = outBase = bus.U;

    duck = ctx.createGain();
    duck.gain.value = 1;
    duck.connect(master);
    musicBus = ctx.createGain();
    musicBus.gain.value = MUSIC_BUS * (labOpts ? 1 : musicVol);
    musicBus.connect(duck);

    // Shared music delay: input → delay → lowpass → feedback loop, output to musicBus.
    delayIn = ctx.createGain();
    delayIn.gain.value = 1;
    const dl = ctx.createDelay(2.0);
    dl.delayTime.value = 0.42;
    const fb = ctx.createGain();
    fb.gain.value = 0.36;
    const dlp = ctx.createBiquadFilter();
    dlp.type = 'lowpass';
    dlp.frequency.value = 1800;
    delayIn.connect(dl);
    dl.connect(dlp);
    dlp.connect(fb);
    fb.connect(dl);
    dlp.connect(musicBus);
    delayIn.delayNode = dl;

    // White noise buffer.
    const len = Math.floor(ctx.sampleRate * 2);
    noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  }

  G.audioInit = function audioInit() {
    try {
      if (failed) return;
      const fresh = !ctx;
      if (fresh) build();
      if (!ctx) return;
      if (ctx.state === 'suspended' && ctx.resume) {
        const p = ctx.resume();
        if (p && p.catch) p.catch(() => {});
      }
      if (fresh) {
        startScheduler();
        if (pendingMode !== undefined) { const m = pendingMode; pendingMode = undefined; setMusic(m); }
      }
    } catch (e) {
      failed = true;
    }
  };

  // Sound may start without a click in the desktop app, or once the page has been clicked (e.g. to skip the intro).
  function mayAutoStart() {
    try {
      const nav = window.navigator || {};
      return /Electron\//.test(nav.userAgent || '') || !!(nav.userActivation && nav.userActivation.hasBeenActive);
    } catch (e) { return false; }
  }

  // ---------------------------------------------------------------------------
  // Low-level voice helpers
  // ---------------------------------------------------------------------------

  /** Attack/decay envelope on an AudioParam: 0 → vol over `a`, exponential fall to silence by `dur`. */
  function env(param, t, a, dur, vol, hold) {
    param.setValueAtTime(0.0001, t);
    param.linearRampToValueAtTime(Math.max(0.0002, vol), t + a);
    if (hold) param.setValueAtTime(Math.max(0.0002, vol), t + a + hold);
    param.exponentialRampToValueAtTime(0.0001, t + Math.max(dur, a + (hold || 0) + 0.005));
  }

  /** Freeze an AudioParam's automation at time t (keeps the current value). */
  function holdAt(param, t) {
    if (param.cancelAndHoldAtTime) param.cancelAndHoldAtTime(t);
    else { const v = param.value; param.cancelScheduledValues(t); param.setValueAtTime(v, t); }
  }

  /** Keep a sustained param at `level` now; if nobody refreshes it within `holdT` it eases to `rest`. */
  function keep(param, t, level, holdT, rest, tcIn, tcOut) {
    holdAt(param, t);
    param.setTargetAtTime(level, t, tcIn);
    param.setTargetAtTime(rest, t + holdT, tcOut);
  }

  function voiceStarted(src, end) {
    vEnds.push(end);
    if (curEv && end > curEv.end) curEv.end = end;
    src.onended = () => { try { src.disconnect(); } catch (e) { /* ignore */ } };
  }

  /** Optional filter stage. Returns the node to connect the envelope gain from. */
  function filterStage(src, p, t) {
    if (!p.filter) return src;
    const f = ctx.createBiquadFilter();
    f.type = p.filter;
    f.frequency.setValueAtTime(p.ff || 1000, t);
    if (p.ff1) f.frequency.exponentialRampToValueAtTime(Math.max(20, p.ff1), t + (p.fglide || p.dur));
    f.Q.value = p.q || 0.8;
    src.connect(f);
    return f;
  }

  /**
   * Oscillator voice.
   * p: { type, f, f1 (glide target), glide, dur, vol, a (attack), hold, at (delay s), t (absolute start),
   *      detune, filter, ff, ff1, fglide, q, fm: [ratio, depthHz], vib: [rateHz, depthHz], dest }
   * Without `dest` the voice goes to the current sound event and gets its loudness trim.
   */
  function tone(p) {
    const t = (p.t != null ? p.t : now()) + (p.at || 0);
    const o = ctx.createOscillator();
    o.type = p.type || 'sine';
    o.frequency.setValueAtTime(p.f, t);
    if (p.f1) o.frequency.exponentialRampToValueAtTime(Math.max(1, p.f1), t + (p.glide || p.dur));
    if (p.detune) o.detune.value = p.detune;
    const extra = [];
    if (p.fm) {                       // 2-operator FM (used only for low, damped knocks and warm tones)
      const m = ctx.createOscillator();
      const mg = ctx.createGain();
      m.frequency.value = p.f * p.fm[0];
      mg.gain.setValueAtTime(p.fm[1], t);
      mg.gain.exponentialRampToValueAtTime(Math.max(0.01, p.fm[1] * 0.05), t + p.dur);
      m.connect(mg);
      mg.connect(o.frequency);
      extra.push(m);
    }
    if (p.vib) {                      // vibrato LFO
      const l = ctx.createOscillator();
      const lg = ctx.createGain();
      l.frequency.value = p.vib[0];
      lg.gain.value = p.vib[1];
      l.connect(lg);
      lg.connect(o.frequency);
      extra.push(l);
    }
    const g = ctx.createGain();
    env(g.gain, t, p.a || 0.004, p.dur, p.vol * (p.dest ? 1 : trim), p.hold);
    filterStage(o, p, t).connect(g);
    g.connect(p.dest || out);
    const end = t + p.dur + 0.05;
    o.start(t); o.stop(end);
    for (const x of extra) { x.start(t); x.stop(end); }
    voiceStarted(o, end);
  }

  /** Filtered noise voice. p: { dur, vol, a, hold, at, t, filter, ff, ff1, fglide, q, rate, dest, lp } */
  function noise(p) {
    const t = (p.t != null ? p.t : now()) + (p.at || 0);
    const s = ctx.createBufferSource();
    s.buffer = noiseBuf;
    s.loop = true;
    if (p.rate) s.playbackRate.value = p.rate;
    const g = ctx.createGain();
    env(g.gain, t, p.a || 0.003, p.dur, p.vol * (p.dest ? 1 : trim), p.hold);
    let node = filterStage(s, p, t);
    if (p.lp) { const l = biquad('lowpass', p.lp, 0.7); node.connect(l); node = l; }
    node.connect(g);
    g.connect(p.dest || out);
    s.start(t, Math.random() * 1.5);
    const end = t + p.dur + 0.05;
    s.stop(end);
    voiceStarted(s, end);
  }

  /** Noise that swells IN, cut at the end (a riser / breath in). */
  function swell(p) {
    const t = (p.t != null ? p.t : now()) + (p.at || 0);
    const s = ctx.createBufferSource();
    s.buffer = noiseBuf;
    s.loop = true;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, p.vol * (p.dest ? 1 : trim)), t + p.dur);
    g.gain.linearRampToValueAtTime(0.0001, t + p.dur + 0.04);
    filterStage(s, p, t).connect(g);
    g.connect(p.dest || out);
    s.start(t, Math.random());
    const end = t + p.dur + 0.08;
    s.stop(end);
    voiceStarted(s, end);
  }

  /** A soft, dry click (latches, sockets, ratchets): a tick of lowpassed noise, nothing bright. */
  function click(at, f, vol, dur) {
    noise({ at, dur: dur || 0.014, vol, filter: 'bandpass', ff: Math.min(f || 1400, 1800), q: 1.1, a: 0.0008, lp: 2200 });
  }

  /**
   * Heavy, damped metal: a dull knock below ~400 Hz with a little grit, rolled off above ~1.8 kHz,
   * dead within 0.1–0.25 s. (A wrench on a thick workbench, never keys or coins.)
   */
  function knock(p) {
    const f = Math.min(p.f || 180, 400), dur = clamp(p.dur || 0.15, 0.1, 0.25);
    tone({ at: p.at, type: 'sine', f, f1: f * 0.85, dur, vol: p.vol, a: 0.001,
      fm: [p.ratio || 1.47, f * (p.grit != null ? p.grit : 0.8)], filter: 'lowpass', ff: 1800, q: 0.5 });
    noise({ at: p.at, dur: Math.min(0.05, dur), vol: p.vol * 0.5, filter: 'lowpass', ff: 1400, a: 0.001 });
  }

  /** A low, warm thump (body of hits, landings, menu confirms). */
  function thump(at, f, vol, dur) {
    tone({ at, type: 'sine', f, f1: f * 0.55, dur: dur || 0.12, vol, a: 0.002 });
  }

  /** Point this event's panner (relative to the player's own place). */
  function panTo(pan) {
    if (curPan) curPan.pan.value = clamp(basePan + pan, -1, 1);
  }

  function osc(type, f, s) { const o = ctx.createOscillator(); o.type = type; o.frequency.value = f; s.nodes.push(o); return o; }
  function gainNode(v) { const g = ctx.createGain(); g.gain.value = v; return g; }
  function biquad(type, f, q) { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q || 0.7; return b; }

  // ---- sustained ("keep-alive") voices --------------------------------------
  let sus = Object.create(null);     // key → { g, nodes, born, last, hold, dead, d }

  /** Player id from a sound's arg (a player object, { p }, or { id }), else null. */
  function playerId(arg) {
    if (!arg || typeof arg !== 'object') return null;
    if (arg.p && arg.p.id != null) return arg.p.id;
    if (arg.id != null) return arg.id;
    return null;
  }

  /**
   * Start (once) or refresh a sustained voice. `setup(s, t)` builds sources into s.nodes feeding s.g;
   * `update(s, t, fresh, dt)` re-aims its params with keep(), which also schedules the fade if calls stop.
   */
  function sustain(key, hold, dead, setup, update) {
    const t = now();
    let s = sus[key];
    if (s && t > s.last + s.hold + s.dead) { endSustain(key, t); s = null; }   // it already faded: begin anew
    const fresh = !s;
    if (fresh) {
      s = sus[key] = { born: t, last: t, hold, dead, nodes: [], d: {} };
      s.g = ctx.createGain();
      s.g.gain.value = 0.0001;
      s.g.connect(outBase);
      setup(s, t);
      for (const n of s.nodes) n.start(t);
    }
    const dt = t - s.last;
    s.last = t;
    update(s, t, fresh, dt);
    return s;
  }

  function endSustain(key, t) {
    const s = sus[key];
    if (!s) return;
    delete sus[key];
    for (const n of s.nodes) { try { n.stop(t + 0.05); } catch (e) { /* ignore */ } }
    later(() => { try { s.g.disconnect(); } catch (e) { /* ignore */ } }, 400);
  }

  function reapSustains() {
    const t = now();
    for (const k in sus) { const s = sus[k]; if (t > s.last + s.hold + s.dead) endSustain(k, t); }
  }

  // ---------------------------------------------------------------------------
  // Musical key (so the Pulsar and the hazards sit in the music)
  // ---------------------------------------------------------------------------
  function keyChord(lo) {
    const L = current, P = L ? L.P : PATCHES.menu;
    const d = L ? P.prog[L.chord % P.prog.length] : 0;
    let r = degFreq(P, d, 0);
    while (r < lo) r *= 2;
    while (r >= lo * 2) r /= 2;
    const up = (f) => { while (f <= r) f *= 2; while (f > r * 2) f /= 2; return f; };
    return [r, up(degFreq(P, d + 2, 0)), up(degFreq(P, d + 4, 0))].sort((a, b) => a - b);
  }

  // ---------------------------------------------------------------------------
  // Sound effect library
  // ---------------------------------------------------------------------------
  const SFX = {
    // ======== guns: one name per gun id (weapons.js `sfx: 'gun_<id>'`, pass the player) ==========

    // Pulse Carbine: a tight, punchy pulse. Two alternating bodies and small drift keep 9 shots/s from tiring.
    gun_carbine() {
      const k = rnd(0.95, 1.05), alt = (S.carb = !S.carb);
      tone({ type: 'sine', f: 400 * k, f1: 130 * k, dur: 0.075, vol: 0.24 * rnd(0.88, 1), a: 0.001 });
      tone({ type: 'triangle', f: (alt ? 900 : 820) * k, f1: 420, dur: 0.035, vol: 0.06, filter: 'lowpass', ff: 2400, a: 0.001 });
      click(0, rnd(1300, 1700), 0.07, 0.014);
    },

    // Breacher: a fat boom. The pump is its own call (gun_breacher_pump), ~0.3 s later.
    gun_breacher() {
      const k = rnd(0.94, 1.04);
      tone({ type: 'sine', f: 96 * k, f1: 36, dur: 0.34, vol: 0.55, a: 0.002 });
      tone({ type: 'sawtooth', f: 150 * k, f1: 60, dur: 0.18, vol: 0.12, filter: 'lowpass', ff: 800, ff1: 200 });
      noise({ dur: 0.36, vol: 0.4, filter: 'lowpass', ff: 2400, ff1: 180, a: 0.001 });
      noise({ dur: 0.04, vol: 0.18, filter: 'bandpass', ff: 1500, q: 0.7, a: 0.0008 });
    },
    gun_breacher_pump() {                           // slide back, slide forward: two dry clacks on a low knock
      click(0, 1200, 0.2, 0.04);
      knock({ f: 190, dur: 0.1, vol: 0.13 });
      click(0.14, 1500, 0.22, 0.035);
      knock({ at: 0.14, f: 240, dur: 0.12, vol: 0.15 });
    },

    // Sprocket (id torrent): call once per shot. A servo motor spins up with the fire rate, a dry rattle
    // rides on top, and the motor winds down by itself when the shots stop.
    gun_torrent(arg) {
      const key = 'gun_torrent:' + (playerId(arg) != null ? playerId(arg) : '');
      sustain(key, 0.22, 1.2, (s, t) => {
        const a = osc('sawtooth', 30, s), b = osc('triangle', 45, s), w = osc('sine', 200, s);
        const lp = biquad('lowpass', 400, 1.2), wg = gainNode(0.22);
        a.connect(lp); b.connect(lp); lp.connect(s.g); w.connect(wg); wg.connect(s.g);
        s.d = { a, b, w, lp, iv: 0.18 };
        noise({ dur: 0.38, vol: 0.05, filter: 'bandpass', ff: 250, ff1: 900, q: 1.5, a: 0.05 });   // spin-up whirr
        a.frequency.setValueAtTime(14, t); b.frequency.setValueAtTime(21, t); w.frequency.setValueAtTime(110, t);
      }, (s, t, fresh, dt) => {
        const d = s.d;
        if (!fresh) d.iv = d.iv * 0.6 + clamp(dt, 0.03, 0.3) * 0.4;
        const spin = clamp((1 / d.iv - 5.6) / 15, 0, 1);
        const f = 32 + 60 * spin;
        keep(d.a.frequency, t, f, 0.22, 10, 0.12, 0.28);
        keep(d.b.frequency, t, f * 1.5, 0.22, 15, 0.12, 0.28);
        keep(d.w.frequency, t, 190 + 230 * spin, 0.22, 70, 0.12, 0.3);      // servo whine, kept low and warm
        keep(d.lp.frequency, t, 380 + 700 * spin, 0.22, 160, 0.1, 0.3);
        keep(s.g.gain, t, 0.1 * (0.6 + 0.4 * spin) * trim, 0.22, 0.0001, 0.05, 0.3);
      });
      // the rattle: every shot a little different, dry and low
      click(0, rnd(900, 1600), rnd(0.13, 0.2), rnd(0.016, 0.03));
      tone({ type: 'triangle', f: rnd(85, 130), f1: 55, dur: 0.035, vol: rnd(0.07, 0.1), a: 0.001 });
    },

    // Arc Longbow: gun_longbow_draw while drawing (every frame; arg = charge 0..1 or { charge, p }),
    // gun_longbow_ready at full draw, gun_longbow on release (arg = charge), gun_longbow_perfect on a perfect release.
    gun_longbow_draw(arg) {
      const key = 'gun_longbow_draw:' + (playerId(arg) != null ? playerId(arg) : '');
      return sustain(key, 0.1, 0.4, (s) => {
        const tri = osc('triangle', 150, s), hum = osc('sine', 300, s);
        const lp = biquad('lowpass', 500, 2), hg = gainNode(0.25);
        tri.connect(lp); lp.connect(s.g); hum.connect(hg); hg.connect(s.g);
        s.d = { tri, hum, lp, creak: 0 };
      }, (s, t) => {
        const given = typeof arg === 'number' ? arg : arg && typeof arg === 'object' && arg.charge != null ? +arg.charge : null;
        const c = clamp(given != null ? given : (t - s.born) / 0.75, 0, 1);
        const d = s.d;
        keep(d.tri.frequency, t, 140 + 220 * c, 0.1, 110, 0.04, 0.05);      // tension rises, stays low and warm
        keep(d.hum.frequency, t, 280 + 260 * c, 0.1, 220, 0.04, 0.05);
        keep(d.lp.frequency, t, 450 + 650 * c, 0.1, 300, 0.04, 0.05);
        keep(s.g.gain, t, (0.04 + 0.06 * c) * trim, 0.1, 0.0001, 0.03, 0.03);
        if (c < 1 && t - d.creak > rnd(0.07, 0.16)) {                 // the limbs creak as they bend (low, woody)
          d.creak = t;
          noise({ dur: rnd(0.025, 0.05), vol: rnd(0.07, 0.12), filter: 'bandpass', ff: rnd(260, 560), q: 6, a: 0.002 });
        }
      });
    },
    gun_longbow_ready() {                           // full draw: a soft, warm "bloom", not a ping
      tone({ type: 'sine', f: 330, f1: 392, dur: 0.3, vol: 0.09, a: 0.03 });
      tone({ type: 'sine', f: 495, dur: 0.25, vol: 0.04, a: 0.04 });
      noise({ dur: 0.18, vol: 0.03, filter: 'bandpass', ff: 900, q: 0.8, a: 0.05 });
    },
    gun_longbow(arg) {
      const c = clamp(typeof arg === 'number' ? arg : arg && arg.charge != null ? +arg.charge : 1, 0.15, 1);
      const k = 0.45 + 0.55 * c, f = rnd(140, 158) * (0.85 + 0.2 * c);
      tone({ type: 'sawtooth', f, f1: f * 0.78, dur: 0.3, vol: 0.13 * k, filter: 'lowpass', ff: 1800, ff1: 240, a: 0.001 });
      tone({ type: 'triangle', f: f * 2, dur: 0.26, vol: 0.05 * k, vib: [17, 7], a: 0.001 });    // the string thrums
      noise({ dur: 0.12, vol: 0.15 * k, filter: 'bandpass', ff: 1800, ff1: 500, q: 1.2, a: 0.001 });   // thwip
      thump(0, 110, 0.18 * k, 0.12);
    },
    gun_longbow_perfect(arg) {                      // perfect release: the same twang, a short soft crack, a deep warm thump
      SFX.gun_longbow(arg != null ? arg : 1);
      noise({ dur: 0.035, vol: 0.3, filter: 'bandpass', ff: 1600, q: 0.6, a: 0.0005, lp: 3500 });
      thump(0.005, 140, 0.38, 0.25);
      tone({ type: 'sine', f: 280, f1: 330, dur: 0.2, vol: 0.07, a: 0.01 });
    },

    // Twin Vipers (id twinfang): quick spits with a hint of hiss, left-right-left around the player.
    gun_twinfang() {
      const left = (S.viper = !S.viper);
      panTo(left ? -0.25 : 0.25);
      const f = (left ? 760 : 840) * rnd(0.96, 1.04);
      tone({ type: 'triangle', f, f1: f * 0.4, dur: 0.04, vol: 0.07, filter: 'lowpass', ff: 2200, a: 0.001 });
      tone({ type: 'sine', f: 290 * rnd(0.95, 1.05), f1: 120, dur: 0.05, vol: 0.15, a: 0.001 });
      noise({ dur: rnd(0.04, 0.06), vol: 0.02, filter: 'bandpass', ff: rnd(1800, 2300), q: 0.8, a: 0.004, lp: 2600 });   // only a hint of hiss
    },

    // Stormcoil: crackling electricity. A falling zap, a warbling low buzz, a few crackle grains.
    gun_stormcoil() {
      tone({ type: 'sawtooth', f: 1100 * rnd(0.85, 1.15), f1: 200, dur: 0.1, vol: 0.05, filter: 'lowpass', ff: 2500 });
      tone({ type: 'square', f: 105 * rnd(0.9, 1.1), dur: 0.17, vol: 0.045, filter: 'lowpass', ff: 1000, vib: [37, 30] });
      const n = 4 + ((Math.random() * 3) | 0);
      for (let i = 0; i < n; i++) {
        noise({ at: rnd(0, 0.13), dur: rnd(0.006, 0.018), vol: rnd(0.08, 0.15), filter: 'bandpass', ff: rnd(700, 1900), q: 1.5, a: 0.0005, lp: 2600 });
      }
    },

    // Pulsar: once per round of the burst. Warm notes climbing the current music chord (auto-indexed by
    // timing, or arg { i }). gun_pulsar_beat = the same round when the burst landed on the beat.
    gun_pulsar(arg) { pulsarNote(arg, false); },
    gun_pulsar_beat(arg) { pulsarNote(arg, true); },

    // Hail Revolver (id hailstorm): shot = a dull clunk + blast. Bounce, reload and the shell bursting are their own calls.
    gun_hailstorm() {
      knock({ f: 170 * rnd(0.95, 1.05), dur: 0.12, vol: 0.15 });
      thump(0.012, 125, 0.3, 0.19);
      noise({ at: 0.012, dur: 0.15, vol: 0.16, filter: 'bandpass', ff: 1000, ff1: 350, q: 0.8 });
    },
    gun_hailstorm_bounce() {                       // the nut bouncing: a dull, rubbery thud, never twice the same
      const f = rnd(130, 190);
      tone({ type: 'sine', f, f1: f * 0.6, dur: rnd(0.06, 0.09), vol: 0.12, a: 0.001 });
      noise({ dur: 0.03, vol: 0.05, filter: 'lowpass', ff: 700 });
    },
    gun_hailstorm_reload() {                       // cylinder turns with soft dry clicks, then a low clunk shut
      for (let i = 0; i < 6; i++) click(i * 0.045, 1100 + i * 60, 0.12, 0.012);
      click(0.36, 1000, 0.22, 0.04);
      knock({ at: 0.36, f: 210, dur: 0.14, vol: 0.16 });
    },
    gun_hailstorm_blast() {                        // a shell bursting
      noise({ dur: 0.4, vol: 0.3, filter: 'lowpass', ff: 2400, ff1: 200 });
      tone({ type: 'sine', f: 145, f1: 40, dur: 0.3, vol: 0.36 });
    },

    // Lumen Lance: a warm singing beam. Call every frame/tick while it is on; it burns hotter (fuller,
    // slightly higher) over ~1.8 s and sighs out when the calls stop. arg = ramp 0..1 (optional) or { p }.
    gun_lumen(arg) {
      const key = 'gun_lumen:' + (playerId(arg) != null ? playerId(arg) : '');
      sustain(key, 0.16, 0.8, (s, t) => {
        const f0 = 196;
        const tri = osc('triangle', f0, s), oct = osc('sine', f0 * 2, s), fifth = osc('sine', f0 * 1.5, s), sub = osc('sine', f0 / 2, s);
        const lfo = osc('sine', 5.2, s), lfoG = gainNode(10);
        lfo.connect(lfoG); for (const o of [tri, oct, fifth]) lfoG.connect(o.detune);
        const f1 = biquad('bandpass', 600, 2.5), lp = biquad('lowpass', 900, 0.6), lp2 = biquad('lowpass', 1300, 0.6);
        const tg = gainNode(1.0), fg = gainNode(0.7), og = gainNode(0.32), fiveG = gainNode(0.14), subG = gainNode(0.22);
        tri.connect(tg); tri.connect(f1); f1.connect(fg); tg.connect(lp); fg.connect(lp);
        oct.connect(og); og.connect(lp); fifth.connect(fiveG); fiveG.connect(lp); sub.connect(subG); subG.connect(lp);
        lp.connect(lp2); lp2.connect(s.g);
        s.d = { tri, oct, fifth, f1, lp };
        tone({ type: 'sine', f: 150, f1: f0 * 2, dur: 0.22, vol: 0.07, a: 0.02 });   // it sings in
        swell({ dur: 0.12, vol: 0.04, filter: 'bandpass', ff: 700, q: 0.8 });
      }, (s, t) => {
        const given = typeof arg === 'number' ? arg : arg && typeof arg === 'object' && arg.ramp != null ? +arg.ramp : null;
        const r = clamp(given != null ? given : (t - s.born) / 1.8, 0, 1), d = s.d;
        const cents = 200 * r;
        for (const o of [d.tri, d.oct, d.fifth]) keep(o.detune, t, cents, 0.16, cents - 300, 0.15, 0.08);
        keep(d.f1.frequency, t, 600 + 250 * r, 0.16, 500, 0.2, 0.1);
        keep(d.lp.frequency, t, 900 + 500 * r, 0.16, 500, 0.2, 0.08);
        keep(s.g.gain, t, (0.13 + 0.04 * r) * trim, 0.16, 0.0001, 0.06, 0.07);
      });
    },

    // Swapping guns: the arm attachment unclicks from its socket, ratchets round softly and locks with a low clunk.
    gun_swap() {
      click(0, 1300, 0.2, 0.016);
      for (let i = 0; i < 4; i++) click(0.08 + i * 0.045, 1000 + i * 100, 0.11, 0.012);
      knock({ at: 0.28, f: 150, dur: 0.16, vol: 0.22 });
      noise({ at: 0.27, dur: 0.06, vol: 0.06, filter: 'bandpass', ff: 600, q: 0.7 });   // a puff of air
    },

    // ======== older weapon names (still used by alt-fires and items) ===========================
    shoot_carbine() { SFX.gun_carbine(); },
    shoot_scatter() {
      noise({ dur: 0.13, vol: 0.11, filter: 'bandpass', ff: 1200, ff1: 350, q: 0.9 });
      tone({ type: 'triangle', f: 240, f1: 90, dur: 0.12, vol: 0.12 });
    },
    shoot_needle() {                                // a soft electric dart
      const f = rnd(700, 820);
      tone({ type: 'sine', f, f1: f * 0.55, dur: 0.06, vol: 0.06 });
      noise({ dur: 0.03, vol: 0.03, filter: 'bandpass', ff: 1500, q: 0.8 });
    },
    shoot_lobber() {
      tone({ type: 'triangle', f: 160, f1: 360, dur: 0.14, vol: 0.12 });
      thump(0, 90, 0.12, 0.12);
    },
    shoot_rail() {                                  // a heavy charged shot: falling zap and a deep push of air
      tone({ type: 'sawtooth', f: 1300, f1: 140, dur: 0.24, vol: 0.08, filter: 'lowpass', ff: 2200, ff1: 400 });
      thump(0, 110, 0.22, 0.22);
      noise({ dur: 0.2, vol: 0.07, filter: 'bandpass', ff: 1400, ff1: 500, q: 0.7 });
    },

    // ---- enemy fire: one soft, shared low thrum whose level follows how much is being fired ----
    // (call G.sfx('eshot') for every enemy bullet; it never makes a pop per bullet)
    eshot() {
      // One soft shared bed for all enemy fire: a low, wobbling hum that grows with the number of bullets.
      // No noise in it at all (the owner dislikes static and hiss). Calls are cheap: params update at most every 30 ms.
      sustain('eshot_bed', 0.25, 1.0, (s) => {
        const hum = osc('triangle', 140, s), lp = biquad('lowpass', 400, 0.7), hg = gainNode(0.6), wob = osc('sine', 6, s), wg = gainNode(12);
        const sub = osc('sine', 70, s), sg = gainNode(0.35);
        wob.connect(wg); wg.connect(hum.frequency);
        hum.connect(lp); lp.connect(hg); hg.connect(s.g); sub.connect(sg); sg.connect(s.g);
        s.d = { rate: 0, lp, u: -1, lt: now() };
      }, (s, t) => {
        const d = s.d;
        d.rate = d.rate * Math.exp(-Math.max(0, t - d.lt) / 0.3) + 1; d.lt = t;   // ≈ bullets in the last 0.3 s
        if (t - d.u < 0.03) return;
        d.u = t;
        const lvl = Math.min(0.05, 0.012 * Math.sqrt(d.rate));
        keep(s.g.gain, t, lvl * trim, 0.25, 0.0001, 0.08, 0.12);
        keep(d.lp.frequency, t, 300 + Math.min(150, d.rate * 8), 0.25, 250, 0.2, 0.3);
      });
    },


    // ---- the Cold Shift guns ------------------------------------------------
    // Rivet Driver (id riveter): each rivet goes in with a short pneumatic piston "thunk": a low pitched puff
    // (a falling sine, no air noise), a dry soft click and a low body. Never twice the same.
    gun_riveter() {
      const f = rnd(150, 175);
      tone({ type: 'sine', f: f * 1.6, f1: f * 0.7, dur: 0.06, vol: 0.12, a: 0.001 });
      tone({ type: 'triangle', f: f * 0.6, f1: f * 0.4, dur: 0.07, vol: 0.06, a: 0.001, filter: 'lowpass', ff: 500 });
      click(0.004, rnd(800, 1000), rnd(0.08, 0.11), 0.014);
    },
    // Let go: the rivets go off in the order they went in. arg.i = place in the row (0..7): each one a soft round
    // pop one step higher on the current chord, so a quick row is a short rising roll, not a rattle.
    gun_riveter_pop(arg) {
      const i = Math.max(0, Math.min(7, (arg && typeof arg === 'object' && arg.i != null ? arg.i : typeof arg === 'number' ? arg : 0) | 0));
      const ch = keyChord(130), f = ch[i % 3] * (i >= 6 ? 4 : i >= 3 ? 2 : 1) * 0.5;
      tone({ type: 'sine', f: f * 1.25, f1: f, dur: 0.11, vol: 0.12, a: 0.002 });
      tone({ type: 'triangle', f, dur: 0.09, vol: 0.04, a: 0.002, filter: 'lowpass', ff: 700 });
      thump(0, 95 + i * 6, 0.12 - i * 0.008, 0.09);
    },
    // Haul Line: one call per swing. The cable drum pays out (three soft dry clicks), the loaded hook goes by
    // with a deep, dark swoop (a low sine rising and falling; no air noise, it repeats too often for that).
    gun_haulline(arg) {
      const w = clamp(arg && typeof arg === 'object' && arg.dur ? +arg.dur : 0.5, 0.3, 1);
      for (let i = 0; i < 3; i++) click(i * 0.05, 650 - i * 60, 0.07, 0.018);
      tone({ type: 'sine', f: 55, f1: 82, dur: w * 0.55, vol: 0.14, a: w * 0.25 });
      tone({ at: w * 0.5, type: 'sine', f: 82, f1: 52, dur: w * 0.5, vol: 0.11, a: 0.02 });
    },
    gun_haulline_hit() {                           // the steel hook connects: a heavy, dull thud
      thump(0, rnd(95, 110), 0.24, 0.16);
      knock({ f: rnd(160, 190), dur: 0.12, vol: 0.09, grit: 0.35 });
    },
    // Cold Snap: kept alive while blowing (call every frame, like gun_lumen). A soft low hum with slow movement:
    // two sines a fifth apart drifting against a lowpassed triangle, breathing slowly. No air, no noise at all.
    gun_coldsnap(arg) {
      const key = 'gun_coldsnap:' + (playerId(arg) != null ? playerId(arg) : '');
      sustain(key, 0.14, 0.45, (s2) => {
        const f0 = 110;
        const a = osc('sine', f0, s2), b = osc('sine', f0 * 1.5, s2), tri = osc('triangle', f0 / 2, s2);
        const lp = biquad('lowpass', 420, 0.7), ag = gainNode(0.7), bg = gainNode(0.3), tg = gainNode(0.5);
        const drift = osc('sine', 0.35, s2), dg = gainNode(14);                     // slow movement: a few cents of drift
        drift.connect(dg); dg.connect(a.detune); dg.connect(b.detune);
        const br = osc('sine', 0.8, s2), brg = gainNode(0.25), body = gainNode(0.75);  // and a slow breath in the level
        br.connect(brg); brg.connect(body.gain);
        a.connect(ag); b.connect(bg); tri.connect(lp); lp.connect(tg);
        ag.connect(body); bg.connect(body); tg.connect(body); body.connect(s2.g);
        s2.d = { lp };
        tone({ type: 'sine', f: 70, f1: f0, dur: 0.15, vol: 0.05, a: 0.03 });       // it comes on softly
      }, (s2, t) => {
        keep(s2.d.lp.frequency, t, 420 + 80 * Math.sin(t * 0.7), 0.14, 300, 0.2, 0.2);
        keep(s2.g.gain, t, 0.11 * trim, 0.14, 0.0001, 0.05, 0.08);
      });
    },
    gun_coldsnap_freeze() {                        // a target freezes solid: a low settling "fwmp" and a soft dry knock (ice, not glass)
      tone({ type: 'sine', f: 180, f1: 110, dur: 0.16, vol: 0.17, a: 0.006 });
      knock({ at: 0.03, f: 260, dur: 0.1, vol: 0.1, grit: 0.2 });
    },
    gun_coldsnap_crack() {                         // a frozen target cracks: a dry, soft crunch and a low knock
      knock({ f: rnd(210, 250), dur: 0.11, vol: 0.2, grit: 0.45 });
      click(0.005, 1100, 0.14, 0.02);
      thump(0.01, 120, 0.26, 0.1);
    },

    // ---- impacts & combat ----------------------------------------------------
    hit() {
      const f = rnd(240, 320);
      tone({ type: 'triangle', f, f1: f * 0.5, dur: 0.045, vol: 0.05, a: 0.001 });
      noise({ dur: 0.025, vol: 0.03, filter: 'bandpass', ff: rnd(1000, 1400), q: 1 });
    },
    kill() {                                        // a soft pop and a short crunch
      noise({ dur: 0.18, vol: 0.12, filter: 'bandpass', ff: 1000, ff1: 200, q: 0.9 });
      tone({ type: 'triangle', f: rnd(360, 420), f1: 70, dur: 0.16, vol: 0.12 });
      thump(0.01, 120, 0.1, 0.1);
    },
    elite_kill() {
      noise({ dur: 0.45, vol: 0.2, filter: 'lowpass', ff: 2400, ff1: 150 });
      tone({ type: 'sawtooth', f: 260, f1: 50, dur: 0.4, vol: 0.1, filter: 'lowpass', ff: 900, ff1: 200 });
      thump(0, 90, 0.3, 0.35);
      swell({ dur: 0.12, vol: 0.05, filter: 'bandpass', ff: 600, q: 0.8 });
    },
    breakable() {                                   // something breaks: thuds and crunch, pieces falling
      noise({ dur: 0.14, vol: 0.16, filter: 'bandpass', ff: 900, q: 0.8, lp: 2200 });
      thump(0, 120, 0.16, 0.12);
      for (let i = 0; i < 3; i++) {
        const at = 0.08 + i * rnd(0.06, 0.1);
        thump(at, rnd(90, 150), 0.07, 0.08);
        noise({ at, dur: 0.05, vol: 0.05, filter: 'bandpass', ff: rnd(500, 900), q: 1, lp: 2000 });
      }
    },
    hurt() {                                        // danger: clear, low and unmistakable, never piercing
      tone({ type: 'sawtooth', f: 220, f1: 60, dur: 0.28, vol: 0.18, filter: 'lowpass', ff: 1200, ff1: 300 });
      thump(0, 130, 0.25, 0.2);
      noise({ dur: 0.14, vol: 0.11, filter: 'bandpass', ff: 800, q: 0.7 });
    },
    lowhp() {                                       // low health: keep calling while low; a soft heartbeat
      sustain('lowhp', 0.3, 0.6, () => {}, (s, t, fresh) => {
        if (fresh) s.d.next = t;
        keep(s.g.gain, t, 1 * trim, 0.3, 0.0001, 0.05, 0.1);
        if (t >= s.d.next) {
          for (const [at, v] of [[0, 0.22], [0.2, 0.15]]) {
            tone({ t: t + at, dest: s.g, type: 'sine', f: 62, f1: 44, dur: 0.16, vol: v, a: 0.006 });
          }
          s.d.next = t + 0.9;
        }
      });
    },
    windup(arg) {                                   // a heavy attack or boss move is winding up (arg = seconds, default 0.6)
      const d = clamp(typeof arg === 'number' ? arg : 0.6, 0.3, 2);
      swell({ dur: d, vol: 0.09, filter: 'bandpass', ff: 250, ff1: 650, fglide: d, q: 1 });   // a deep breath in
      tone({ type: 'sine', f: 60, f1: 110, dur: d + 0.05, vol: 0.2, a: d * 0.8, vib: [d < 0.8 ? 9 : 6, 4] });
      tone({ type: 'triangle', f: 120, f1: 220, dur: d + 0.05, vol: 0.05, a: d * 0.8, filter: 'lowpass', ff: 700 });
    },
    block() {                                       // a shield takes the hit: dull thud
      thump(0, 180, 0.18, 0.12);
      noise({ dur: 0.05, vol: 0.09, filter: 'lowpass', ff: 1200 });
    },
    dash() {                                        // a burst of pressurised air
      noise({ dur: 0.18, vol: 0.1, filter: 'bandpass', ff: 350, ff1: 1100, q: 1.2, a: 0.02 });
      tone({ type: 'sine', f: 220, f1: 420, dur: 0.12, vol: 0.04 });
    },
    dash2() {
      noise({ dur: 0.3, vol: 0.1, filter: 'bandpass', ff: 1400, ff1: 250, q: 1.2, a: 0.03 });
      tone({ type: 'sawtooth', f: 130, f1: 60, dur: 0.28, vol: 0.05, filter: 'lowpass', ff: 500 });
    },
    // Melee swing (an arm blade), and the cut when it slices a bullet.
    melee() {
      noise({ dur: 0.15, vol: 0.14, filter: 'bandpass', ff: rnd(700, 900), ff1: 2000, q: 1.2, a: 0.025 });
      thump(0.03, 170, 0.1, 0.08);
    },
    melee_cut() {
      noise({ dur: 0.05, vol: 0.09, filter: 'bandpass', ff: 1800, q: 0.7, lp: 3500 });
      tone({ type: 'sine', f: 520, f1: 300, dur: 0.07, vol: 0.06 });
    },
    rupture() {
      tone({ type: 'sine', f: 130, f1: 28, dur: 0.7, vol: 0.42 });
      tone({ type: 'sawtooth', f: 70, f1: 35, dur: 0.6, vol: 0.1, filter: 'lowpass', ff: 600, ff1: 120 });
      noise({ dur: 0.7, vol: 0.28, filter: 'lowpass', ff: 3000, ff1: 120 });
    },
    alt() {                                         // alt-fire: a warm electric whump and a puff of air
      tone({ type: 'sine', f: 180, f1: 420, dur: 0.16, vol: 0.12 });
      tone({ type: 'triangle', f: 360, f1: 600, dur: 0.12, vol: 0.04, at: 0.02, filter: 'lowpass', ff: 1500 });
      noise({ dur: 0.14, vol: 0.07, filter: 'bandpass', ff: 900, ff1: 1600, q: 0.8 });
    },
    explode() {
      noise({ dur: 0.55, vol: 0.28, filter: 'lowpass', ff: 2600, ff1: 160 });
      tone({ type: 'sine', f: 110 * rnd(0.92, 1.08), f1: 32, dur: 0.45, vol: 0.32 });
    },

    // ---- movement: vaults over low boxes (core picks roll, hurdle or slide) --------------------
    vault(arg) {
      const style = typeof arg === 'string' ? arg : arg && arg.style;
      (SFX['vault_' + style] || SFX.vault_hurdle)();
    },
    vault_roll() {
      thump(0, 120, 0.18, 0.1);
      noise({ dur: 0.26, vol: 0.1, filter: 'lowpass', ff: 600, a: 0.05 });          // tumbling over
      thump(0.28, 110, 0.18, 0.1);
      click(0.29, 900, 0.06, 0.02);
    },
    vault_hurdle() {
      noise({ dur: 0.2, vol: 0.09, filter: 'bandpass', ff: 600, ff1: 1400, q: 1.1, a: 0.04 });
      tone({ type: 'sine', f: 220, f1: 380, dur: 0.1, vol: 0.05 });                 // a springy servo hop
      SFX.land(0.3);
    },
    vault_slide() {
      noise({ dur: 0.36, vol: 0.1, filter: 'bandpass', ff: 1100, ff1: 700, q: 1.3, a: 0.02 });   // sliding across
      tone({ type: 'sawtooth', f: 80, dur: 0.3, vol: 0.05, filter: 'lowpass', ff: 320, a: 0.03 });
      SFX.land(0.36);
    },
    land(at) {
      const a = typeof at === 'number' ? at : 0;
      thump(a, 145, 0.17, 0.09);
      knock({ at: a, f: 230, dur: 0.1, vol: 0.05, grit: 0.5 });
    },

    // ---- pickups & items -----------------------------------------------------
    pickup() {                                      // echo shard: a short, warm, rounded blip (notes from a pentatonic set)
      const f = pick([392, 440, 523.25, 587.3, 659.25]) * rnd(0.995, 1.005);
      tone({ type: 'sine', f: f * 0.92, f1: f, dur: 0.09, vol: 0.06, a: 0.006 });
    },
    grab() {                                        // picking something up: a magnet pull and a soft latch
      tone({ type: 'sine', f: 260, f1: 480, dur: 0.09, vol: 0.08, a: 0.01 });
      click(0.075, 1200, 0.12, 0.015);
      thump(0.075, 160, 0.08, 0.07);
    },
    gadget() {                                      // using a gadget: soft click, pneumatic hiss, warm electric rise
      click(0, 1300, 0.14, 0.012);
      noise({ dur: 0.22, vol: 0.1, filter: 'bandpass', ff: 900, ff1: 400, q: 1, a: 0.01, lp: 1500 });
      tone({ type: 'sine', f: 260, f1: 520, dur: 0.18, vol: 0.09, at: 0.03, a: 0.02 });
      thump(0, 140, 0.1, 0.1);
    },
    heal() {                                        // a warm low chord blooming in
      for (const [f, at] of [[261.6, 0], [329.6, 0.05], [392, 0.1]]) tone({ type: 'sine', f, dur: 0.55, vol: 0.06, at, a: 0.08 });
      noise({ dur: 0.4, vol: 0.025, filter: 'bandpass', ff: 700, q: 0.7, a: 0.15 });
    },
    chest() {                                       // a steel tool chest opens: the big nut turns a quarter, the lid lifts and settles
      knock({ f: 150, dur: 0.12, vol: 0.13, grit: 0.3 });                       // the nut: one dull ratchet knock
      click(0.03, 900, 0.07, 0.02);
      tone({ at: 0.08, type: 'triangle', f: 70, f1: 95, dur: 0.26, vol: 0.06, a: 0.12, filter: 'lowpass', ff: 300 });   // the heavy lid comes up
      thump(0.35, 95, 0.3, 0.22);                                               // and settles
      noise({ at: 0.35, dur: 0.08, vol: 0.05, filter: 'lowpass', ff: 450, ff1: 150 });
      tone({ at: 0.36, type: 'sine', f: 196, dur: 0.34, vol: 0.06, a: 0.04 });   // a small warm note under it
      tone({ at: 0.38, type: 'sine', f: 293.7, dur: 0.3, vol: 0.03, a: 0.05 });
    },
    item() {                                        // a Mod acquired: warm pad chord swelling up, soft thump, air rising
      for (const [f, dt] of [[220, -6], [277.2, 5], [329.6, -3], [440, 4]]) {
        tone({ type: 'triangle', f, dur: 1.4, vol: 0.055, a: 0.25, detune: dt, filter: 'lowpass', ff: 700, ff1: 1100, fglide: 0.8 });
      }
      thump(0, 110, 0.15, 0.3);
      swell({ dur: 0.6, vol: 0.05, filter: 'bandpass', ff: 500, ff1: 1200, fglide: 0.6, q: 0.8 });
    },
    fault() {                                       // ominous: a dark low string rumble and a slow sinking pulse
      tone({ type: 'sawtooth', f: 55, dur: 1.6, vol: 0.1, a: 0.4, filter: 'lowpass', ff: 320, vib: [4, 0.6] });
      tone({ type: 'sawtooth', f: 58.3, dur: 1.6, vol: 0.09, a: 0.4, filter: 'lowpass', ff: 320, vib: [3.6, 0.6] });
      for (const at of [0.1, 0.55, 1.0]) thump(at, 80 - at * 15, 0.16, 0.3);
      swell({ dur: 0.6, vol: 0.05, filter: 'bandpass', ff: 400, q: 1.2 });
    },

    // ---- rooms / world -------------------------------------------------------
    clear() {                                       // room cleared: a satisfying low drum and a warm chord
      thump(0, 100, 0.22, 0.35);
      for (const [f, at] of [[196, 0.02], [246.9, 0.06], [293.7, 0.1], [392, 0.14]]) {
        tone({ type: 'triangle', f, dur: 1.0, vol: 0.06, at, a: 0.05, filter: 'lowpass', ff: 900 });
      }
    },
    door() {                                        // a heavy door: low rumble, a hiss of air, a damped clunk
      tone({ type: 'sawtooth', f: 70, f1: 110, dur: 0.45, vol: 0.09, filter: 'lowpass', ff: 400, a: 0.04 });
      noise({ dur: 0.4, vol: 0.06, filter: 'bandpass', ff: 1400, ff1: 600, q: 0.6, a: 0.05 });
      knock({ at: 0.38, f: 130, dur: 0.18, vol: 0.18 });
    },
    portal() {
      tone({ type: 'sine', f: 140, f1: 900, dur: 1.1, vol: 0.11, vib: [7, 12], a: 0.1 });
      tone({ type: 'triangle', f: 70, f1: 450, dur: 1.1, vol: 0.06, a: 0.1, detune: 12, filter: 'lowpass', ff: 1200 });
      noise({ dur: 1.0, vol: 0.06, filter: 'bandpass', ff: 300, ff1: 2200, q: 1.5, a: 0.2 });
    },

    // ---- hazards (rooms.js HZ ids: 'hz_<id>' when it strikes, 'hz_<id>_warn' when its warning starts) ----
    hz_warn(arg) {                                  // generic warning: a low, soft double pulse
      const k = clamp(typeof arg === 'number' ? arg : 0, 0, 1), f = 150 * Math.pow(2, k * 0.5);
      tone({ type: 'sine', f, dur: 0.12, vol: 0.12, a: 0.008 });
      tone({ type: 'sine', f, dur: 0.14, vol: 0.12, at: 0.17, a: 0.008 });
    },
    hz_sporepod_warn() {                            // a wet swelling
      swell({ dur: 1.0, vol: 0.07, filter: 'lowpass', ff: 300, ff1: 1100 });
      tone({ type: 'sine', f: 85, f1: 120, dur: 1.1, vol: 0.06, vib: [8, 18], a: 0.8 });
    },
    hz_sporepod() {                                 // the pod bursts: wet pop and a soft spray
      noise({ dur: 0.3, vol: 0.3, filter: 'bandpass', ff: 800, ff1: 240, q: 1.1, a: 0.001 });
      tone({ type: 'sine', f: 210, f1: 55, dur: 0.22, vol: 0.32 });
      noise({ at: 0.05, dur: 0.5, vol: 0.05, filter: 'bandpass', ff: 2000, q: 0.5, a: 0.03, lp: 4000 });
    },
    hz_conduit_warn() {                             // the arc charges: hum rising, a few sparks
      tone({ type: 'sawtooth', f: 60, f1: 110, dur: 1.0, vol: 0.05, filter: 'lowpass', ff: 300, ff1: 900, a: 0.6 });
      for (let i = 0; i < 4; i++) noise({ at: 0.3 + i * 0.17 + rnd(0, 0.05), dur: 0.01, vol: 0.09, filter: 'bandpass', ff: rnd(1200, 2500), q: 1.5 });
    },
    hz_conduit() {                                  // live arc: a snap, then a buzzing crackle for its live time
      noise({ dur: 0.05, vol: 0.28, filter: 'bandpass', ff: 1500, q: 0.6, a: 0.0005, lp: 4000 });
      tone({ type: 'square', f: 100, dur: 1.1, vol: 0.06, hold: 0.8, filter: 'lowpass', ff: 900, vib: [45, 40] });
      for (let i = 0; i < 12; i++) noise({ at: rnd(0, 1.05), dur: rnd(0.006, 0.018), vol: rnd(0.06, 0.13), filter: 'bandpass', ff: rnd(900, 3000), q: 1.5, lp: 4000 });
    },
    hz_prism_warn() {                               // the lens warms up: a rising warm hum
      tone({ type: 'sine', f: 150, f1: 300, dur: 1.0, vol: 0.08, a: 0.7 });
      swell({ dur: 1.0, vol: 0.04, filter: 'bandpass', ff: 500, q: 1 });
    },
    hz_prism() {                                    // the beam ignites and hums through its sweep (~3 s)
      noise({ dur: 0.1, vol: 0.18, filter: 'bandpass', ff: 1200, q: 0.6, a: 0.001 });
      tone({ type: 'sine', f: 196, dur: 3.0, vol: 0.08, hold: 2.5, a: 0.05, vib: [4.5, 2] });
      tone({ type: 'sine', f: 294, dur: 3.0, vol: 0.04, hold: 2.5, a: 0.08 });
      noise({ dur: 3.0, vol: 0.02, hold: 2.4, a: 0.2, filter: 'lowpass', ff: 400, q: 0.7 });
    },
    hz_glassplate_warn() {                          // the floor cracks: soft dry ticks, faster and faster (1.2 s)
      let t = 0;
      for (let i = 0; i < 10; i++) { t += 0.2 * Math.pow(0.82, i); click(t, rnd(900, 1500), 0.1, 0.01); }
    },
    hz_glassplate() {                               // the floor gives way: a crunch and a heavy thud
      noise({ dur: 0.35, vol: 0.24, filter: 'bandpass', ff: 1100, ff1: 500, q: 0.6, a: 0.001, lp: 3000 });
      thump(0, 120, 0.3, 0.25);
      for (let i = 0; i < 4; i++) noise({ at: rnd(0.05, 0.3), dur: 0.05, vol: 0.07, filter: 'bandpass', ff: rnd(400, 900), q: 1 });
    },
    hz_maelstrom_warn() { SFX.hz_warn(0.2); },
    hz_maelstrom_pull() {                           // the pull: a swirling, rising whoosh (~2.2 s)
      noise({ dur: 2.2, vol: 0.1, filter: 'bandpass', ff: 180, ff1: 500, q: 1.5, a: 1.0, hold: 0.9 });
      tone({ type: 'sine', f: 50, f1: 70, dur: 2.2, vol: 0.12, vib: [3, 8], a: 0.5 });
    },
    hz_maelstrom() {                                // the eye snaps shut
      noise({ dur: 0.5, vol: 0.3, filter: 'lowpass', ff: 1800, ff1: 100, a: 0.001 });
      tone({ type: 'sine', f: 90, f1: 30, dur: 0.5, vol: 0.4 });
      noise({ at: 0.03, dur: 0.3, vol: 0.1, filter: 'bandpass', ff: 700, q: 0.8 });
    },
    hz_bell_warn() {                                // the drowned bell stirs: a low swelling hum in the music's key
      const f = keyChord(55)[0];
      tone({ type: 'sine', f, dur: 1.1, vol: 0.1, a: 0.9, vib: [0.9, 1] });
      swell({ dur: 1.0, vol: 0.03, filter: 'bandpass', ff: 300, q: 1.5 });
    },
    hz_bell() {                                     // the drowned bell's ring goes out: a low, soft double pulse under water
      const f = keyChord(55)[0];
      for (const [at, v] of [[0, 0.34], [0.26, 0.26]]) {
        tone({ at, type: 'sine', f, f1: f * 0.92, dur: 0.6, vol: v, a: 0.01 });
        tone({ at, type: 'sine', f: f * 2, f1: f * 1.84, dur: 0.4, vol: v * 0.3, a: 0.01 });
      }
      noise({ dur: 0.9, vol: 0.06, filter: 'lowpass', ff: 500, ff1: 150, a: 0.05 });   // water pushed aside
    },

    // ---- bosses (drums, sub and low strings; no brass) -------------------------------------
    boss() {
      noise({ dur: 1.2, vol: 0.32, filter: 'lowpass', ff: 2000, ff1: 80 });
      tone({ type: 'sine', f: 90, f1: 30, dur: 2.4, vol: 0.45 });
      for (const [f, dt] of [[55, -9], [55, 8], [82.4, -4], [110, 5]]) {          // low strings swell in
        tone({ type: 'sawtooth', f, dur: 3.0, vol: 0.05, a: 0.9, detune: dt, vib: [5, f * 0.006], filter: 'lowpass', ff: 420, q: 0.5 });
      }
      for (const at of [0.8, 1.2, 1.6]) { thump(at, 75, 0.3, 0.45); noise({ at, dur: 0.2, vol: 0.12, filter: 'lowpass', ff: 900 }); }   // drums
      tone({ type: 'sine', f: 70, f1: 30, dur: 1.2, vol: 0.35, at: 1.6 });
    },
    phase() {                                       // the boss changes: a rising rush of air, then a big drum and sub
      swell({ dur: 0.45, vol: 0.12, filter: 'bandpass', ff: 300, ff1: 900, fglide: 0.45, q: 0.7 });
      noise({ dur: 0.7, vol: 0.2, filter: 'lowpass', ff: 1200, ff1: 120, at: 0.45 });
      tone({ type: 'sine', f: 100, f1: 35, dur: 0.8, vol: 0.38, at: 0.45 });
      thump(0.45, 70, 0.3, 0.5);
      if (currentMode === 'boss' && !S.bossHook) setStage((current ? current.stage : 0) + 1);   // the boss music builds (G.bossSfx sets it exactly when it runs)
    },
    boss_die() {                                    // a chain of explosions, then a warm low chord rising
      for (let i = 0; i < 6; i++) {
        const at = i * 0.28 + rnd(0, 0.08);
        noise({ dur: 0.6, vol: 0.25, filter: 'lowpass', ff: 2800, ff1: 140, at });
        tone({ type: 'sine', f: rnd(90, 130), f1: 30, dur: 0.5, vol: 0.28, at });
      }
      noise({ dur: 2.5, vol: 0.3, filter: 'lowpass', ff: 1500, ff1: 60, at: 1.7 });
      tone({ type: 'sine', f: 60, f1: 22, dur: 2.6, vol: 0.45, at: 1.7 });
      for (const [f, dt] of [[130.8, -5], [196, 4], [261.6, -3], [329.6, 6]]) {
        tone({ type: 'triangle', f, dur: 2.2, vol: 0.05, at: 2.0, a: 0.6, detune: dt, filter: 'lowpass', ff: 900 });
      }
    },


    // ---- Cold Shift: stamping press ----
    hz_press_warn(arg) {                            // "move": a hydraulic build-up, low and rising, with three counting knocks
      const d = clamp(typeof arg === 'number' ? arg : 0.9, 0.8, 2);
      tone({ type: 'triangle', f: 55, f1: 95, dur: d, vol: 0.12, a: d * 0.7, filter: 'lowpass', ff: 320, vib: [6, 5] });
      tone({ type: 'sine', f: 110, f1: 165, dur: d, vol: 0.05, a: d * 0.85 });
      for (const k of [0.25, 0.55, 0.8]) knock({ at: d * k, f: 140 + k * 60, dur: 0.12, vol: 0.09, grit: 0.25 });
    },
    hz_press() {                                    // it slams: one heavy, dull thud, felt in the floor
      tone({ type: 'sine', f: 82, f1: 30, dur: 0.5, vol: 0.45, a: 0.002 });
      thump(0, 140, 0.22, 0.12);
      noise({ dur: 0.12, vol: 0.08, filter: 'lowpass', ff: 420, ff1: 120 });   // a short dark push of air, no hiss
    },

    // ---- boss moves (driven by G.bossSfx, one call per boss frame) ------------
    // Named bm_<move>_<part>. Warnings are low swells and soft pulses; strikes are low thumps and
    // dark air. Nothing bright, no bells, no brass, no steady noise.
    bm_whip_warn(d) {                               // Vine whip: a heavy bough bending back, a low creak
      const w = clamp(d || 0.9, 0.3, 1.6);
      tone({ type: 'triangle', f: 70, f1: 105, dur: w, vol: 0.12, a: w * 0.7, filter: 'lowpass', ff: 400, vib: [7, 6] });
      for (let i = 0; i < 3; i++) knock({ at: i * w * 0.3, f: rnd(110, 150), dur: 0.14, vol: 0.06, grit: 0.4 });
    },
    bm_whip() {                                     // the lash: a dark whoosh and a slap of wood on stone
      swell({ dur: 0.22, vol: 0.12, filter: 'bandpass', ff: 220, ff1: 700, fglide: 0.2, q: 0.9 });
      thump(0.2, 95, 0.3, 0.2);
      noise({ at: 0.2, dur: 0.08, vol: 0.08, filter: 'lowpass', ff: 700 });
    },
    bm_roots_warn(d) {                              // Creeping roots: the ground rumbles before they break out
      const w = clamp(d || 0.8, 0.3, 1.6);
      tone({ type: 'sine', f: 42, f1: 55, dur: w + 0.2, vol: 0.22, a: w * 0.6, vib: [11, 3] });
      noise({ dur: w, vol: 0.05, filter: 'lowpass', ff: 200, ff1: 320, a: w * 0.7 });
    },
    bm_roots() {                                    // they break the floor: a run of low muffled crunches
      for (let i = 0; i < 5; i++) {
        const at = i * 0.09 + rnd(0, 0.03);
        thump(at, rnd(70, 95), 0.16 - i * 0.02, 0.16);
        noise({ at, dur: 0.06, vol: 0.06, filter: 'lowpass', ff: 600 });
      }
    },
    bm_pods_throw() {                               // Seed pods: lobbed with a soft hollow "thoop"
      tone({ type: 'sine', f: rnd(210, 240), f1: 120, dur: 0.14, vol: 0.12, a: 0.004 });
      noise({ dur: 0.08, vol: 0.04, filter: 'lowpass', ff: 500 });
    },
    bm_pods_burst() {                               // a pod lands and bursts: a wet, low pop
      tone({ type: 'sine', f: rnd(150, 175), f1: 50, dur: 0.22, vol: 0.26, a: 0.002 });
      noise({ dur: 0.14, vol: 0.1, filter: 'lowpass', ff: 650, ff1: 200 });
    },
    bm_strangle_warn(d) {                           // Strangling ring: roots tighten round you, a slow low groan
      const w = clamp(d || 1, 0.3, 1.8);
      tone({ type: 'sawtooth', f: 55, f1: 62, dur: w + 0.2, vol: 0.05, a: w * 0.5, filter: 'lowpass', ff: 260, q: 0.6, vib: [3, 4] });
      tone({ type: 'sine', f: 82, f1: 92, dur: w + 0.2, vol: 0.1, a: w * 0.6 });
    },
    bm_strangle() {                                 // they close: one deep thud and a long low creak
      thump(0, 60, 0.38, 0.5);
      tone({ type: 'triangle', f: 90, f1: 70, dur: 0.6, vol: 0.06, filter: 'lowpass', ff: 350, vib: [5, 5], at: 0.05 });
    },
    bm_beam_warn(d) {                               // Mirror beam: a warm tone gathers, a fifth opens over it
      const w = clamp(d || 1.1, 0.3, 1.8), f = keyChord(110)[0];
      tone({ type: 'sine', f: f * 0.75, f1: f, dur: w + 0.1, vol: 0.1, a: w * 0.8 });
      tone({ type: 'sine', f: f * 1.5, dur: w + 0.1, vol: 0.035, a: w * 0.9 });
    },
    bm_beam() {                                     // it fires: a soft heavy push of light
      thump(0, 85, 0.32, 0.3);
      tone({ type: 'triangle', f: 170, f1: 140, dur: 0.35, vol: 0.06, filter: 'lowpass', ff: 600 });
    },
    bm_beam_on() {                                  // keep-alive while the beam is on: a warm low drone, no fizz
      sustain('bm_beam_on:', 0.15, 0.5, (s2) => {
        const f = keyChord(55)[0];
        const a = osc('sawtooth', f, s2), b = osc('sine', f * 2, s2), lp = biquad('lowpass', 380, 0.8), bg = gainNode(0.5);
        a.detune.value = -6; a.connect(lp); lp.connect(s2.g); b.connect(bg); bg.connect(s2.g);
      }, (s2, t) => { keep(s2.g.gain, t, 0.05 * trim, 0.15, 0.0001, 0.15, 0.15); });
    },
    bm_burrow_sink() {                              // Burrow: it slides down into the sand, a falling rumble
      tone({ type: 'sine', f: 90, f1: 38, dur: 0.6, vol: 0.26, a: 0.03 });
      noise({ dur: 0.5, vol: 0.07, filter: 'lowpass', ff: 400, ff1: 120 });
    },
    bm_burrow_travel() {                            // keep-alive while it moves under the floor: a deep, slow rumble
      sustain('bm_burrow_travel:', 0.15, 0.4, (s2) => {
        const a = osc('sine', 38, s2), lfo = osc('sine', 3.2, s2), lg = gainNode(0.3), ag = gainNode(0.7);
        a.connect(ag); ag.connect(s2.g); lfo.connect(lg); lg.connect(ag.gain);
      }, (s2, t) => { keep(s2.g.gain, t, 0.22 * trim, 0.15, 0.0001, 0.12, 0.12); });
    },
    bm_burrow_warn() {                              // where it will come up: a low, soft double pulse from below
      for (const at of [0, 0.2]) tone({ at, type: 'sine', f: 70, f1: 60, dur: 0.18, vol: 0.22, a: 0.01 });
    },
    bm_burrow_rise() {                              // it bursts out: a deep heavy thump and falling sand
      thump(0, 65, 0.45, 0.45);
      tone({ type: 'sine', f: 120, f1: 45, dur: 0.4, vol: 0.2 });
      noise({ dur: 0.5, vol: 0.1, filter: 'lowpass', ff: 600, ff1: 150, at: 0.03 });
    },
    bm_shed_peel() {                                // Shed: glass plates crack off. Low cracks, never a tinkle
      for (let i = 0; i < 4; i++) knock({ at: i * 0.11 + rnd(0, 0.04), f: rnd(150, 230), dur: 0.12, vol: 0.09, grit: 0.5 });
      noise({ dur: 0.3, vol: 0.05, filter: 'lowpass', ff: 500 });
    },
    bm_shed_hang() {                                // they stand round it and gather: a soft low swell
      tone({ type: 'sine', f: 98, f1: 130, dur: 0.7, vol: 0.08, a: 0.5 });
    },
    bm_shed_burst() {                               // a plate bursts: a dull crunch and a thud
      thump(0, 110, 0.2, 0.14);
      noise({ dur: 0.1, vol: 0.09, filter: 'lowpass', ff: 900, ff1: 300 });
    },
    bm_refract_warn(d) {                            // Refraction: a warm chord opens up, slowly
      const w = clamp(d || 1, 0.3, 1.8), ch = keyChord(110);
      ch.forEach((f, i) => tone({ type: 'sine', f, dur: w + 0.15, vol: 0.06 - i * 0.012, a: w * (0.5 + 0.15 * i) }));
    },
    bm_refract() {                                  // the beams sweep: a deep whump and a low swish
      thump(0, 80, 0.34, 0.32);
      swell({ dur: 0.5, vol: 0.06, filter: 'bandpass', ff: 300, ff1: 150, fglide: 0.5, q: 0.8 });
    },
    bm_hands_warn(d) {                              // Clock hands: a slow, deep tick-tock, like a tower clock heard from inside
      const w = clamp(d || 1, 0.4, 2), n = Math.max(2, Math.round(w / 0.32));
      for (let i = 0; i < n; i++) knock({ at: i * (w / n), f: i % 2 ? 120 : 140, dur: 0.12, vol: 0.1, grit: 0.25 });
    },
    bm_hands() {                                    // the hands move: a heavy gear turning, low and soft
      thump(0, 70, 0.34, 0.3);
      tone({ type: 'triangle', f: 60, f1: 52, dur: 0.6, vol: 0.06, filter: 'lowpass', ff: 300, vib: [12, 3] });
    },
    bm_bell_warn(d) {                               // The bell (not a bell sound): a low hum swells up in the key
      const w = clamp(d || 1, 0.3, 1.8), f = keyChord(55)[0];
      tone({ type: 'sine', f, dur: w + 0.1, vol: 0.14, a: w * 0.85, vib: [1.2, 1] });
      tone({ type: 'sine', f: f * 2, dur: w + 0.1, vol: 0.04, a: w * 0.9 });
    },
    bm_bell_ring() {                                // every bullet stops: the low, soft double pulse, felt more than heard
      SFX.hz_bell();
      thump(0, 55, 0.3, 0.5);
    },
    bm_bell_go() {                                  // they fly on: a soft low release
      tone({ type: 'sine', f: keyChord(55)[0] * 2, f1: keyChord(55)[0], dur: 0.35, vol: 0.12, a: 0.01 });
    },
    bm_replay_warn(d) {                             // Replay: a sound pulled backwards, swelling up and stopping dead
      const w = clamp(d || 0.9, 0.3, 1.6);
      tone({ type: 'triangle', f: 80, f1: 160, dur: w, vol: 0.1, a: w * 0.95, filter: 'lowpass', ff: 500 });
      swell({ dur: w, vol: 0.05, filter: 'lowpass', ff: 200, ff1: 500, fglide: w });
    },
    bm_replay() {                                   // the ghost fires: a hollow, soft thump
      thump(0, 100, 0.3, 0.25);
      tone({ type: 'sine', f: 200, f1: 150, dur: 0.25, vol: 0.06 });
    },
    bm_strikes_warn(d) {                            // Twelve strikes: the dial lights up under a low swell
      const w = clamp(d || 1, 0.3, 2);
      tone({ type: 'sine', f: 65, f1: 82, dur: w + 0.1, vol: 0.14, a: w * 0.8 });
    },
    bm_strikes_tick(i) {                            // each hour strikes: a deep wooden "tock", walking down the key
      const ch = keyChord(110), f = ch[(+i || 0) % ch.length] * 0.75;
      knock({ f: Math.min(f, 260), dur: 0.14, vol: 0.12, grit: 0.3 });
      thump(0, 80, 0.12, 0.1);
    },

    // ---- THE FOREMAN (the Cold Shift's boss): crane, crates, belts, magnet, press line ----
    // bm_<label>_hit is each repeated part of a move (a pass, a crate, a slam): G.bossSfx plays it when the
    // move's own counter (s.k or s.i) goes up after it struck, or the boss code may call it directly.
    bm_hook_warn(d) {                               // the crane winds up: a low motor rising, a slow soft ratchet
      const w = clamp(d || 1, 0.4, 2);
      tone({ type: 'triangle', f: 48, f1: 85, dur: w + 0.1, vol: 0.12, a: w * 0.6, filter: 'lowpass', ff: 300, vib: [9, 3] });
      const n = Math.max(3, Math.round(w / 0.18));
      for (let i = 0; i < n; i++) click(i * (w / n), 700, 0.06 + 0.04 * (i / n), 0.02);
    },
    bm_hook() {                                     // the hook swings past: a deep pendulum whoosh, dark and heavy
      swell({ dur: 0.8, vol: 0.12, filter: 'bandpass', ff: 140, ff1: 420, fglide: 0.4, q: 0.9 });
      tone({ type: 'sine', f: 60, f1: 95, dur: 0.8, vol: 0.2, a: 0.35 });
      thump(0.38, 70, 0.18, 0.2);
    },
    bm_hook_hit() {                                 // each further pass
      swell({ dur: 0.6, vol: 0.08, filter: 'bandpass', ff: 140, ff1: 360, fglide: 0.3, q: 0.9 });
      tone({ type: 'sine', f: 58, f1: 85, dur: 0.6, vol: 0.13, a: 0.25 });
    },
    bm_crates_warn(d) {                             // the winch lets them down: a slow descending hum
      const w = clamp(d || 0.9, 0.4, 2);
      tone({ type: 'triangle', f: 120, f1: 70, dur: w + 0.1, vol: 0.1, a: w * 0.3, filter: 'lowpass', ff: 350 });
      tone({ type: 'sine', f: 60, f1: 45, dur: w + 0.1, vol: 0.1, a: w * 0.5 });
    },
    bm_crates() {                                   // a crate lands: a heavy wooden thud and a dull crunch
      thump(0, 75, 0.36, 0.3);
      knock({ f: 160, dur: 0.16, vol: 0.12, grit: 0.4 });
      noise({ dur: 0.14, vol: 0.09, filter: 'lowpass', ff: 600, ff1: 180 });
    },
    bm_crates_hit() { thump(0, rnd(78, 92), 0.26, 0.24); noise({ dur: 0.1, vol: 0.07, filter: 'lowpass', ff: 550, ff1: 180 }); },
    bm_belt_warn(d) {                               // the belts start: a motor rising and rollers speeding up
      const w = clamp(d || 0.9, 0.4, 2);
      tone({ type: 'triangle', f: 40, f1: 70, dur: w + 0.1, vol: 0.12, a: w * 0.7, filter: 'lowpass', ff: 260 });
      let at = 0, gap = w / 3;
      while (at < w) { tone({ at, type: 'sine', f: 120, f1: 80, dur: 0.07, vol: 0.07, a: 0.002 }); at += gap; gap *= 0.72; }
    },
    bm_belt() {                                     // the bolts ride in: a low dull rattle, never a clink
      for (let i = 0; i < 6; i++) tone({ at: i * 0.05 + rnd(0, 0.02), type: 'sine', f: rnd(130, 190), f1: 90, dur: 0.05, vol: 0.06, a: 0.002 });
      thump(0, 65, 0.2, 0.3);
    },
    bm_belt_hit() { for (let i = 0; i < 3; i++) tone({ at: i * 0.05, type: 'sine', f: rnd(130, 180), f1: 90, dur: 0.05, vol: 0.05, a: 0.002 }); },
    bm_magnet_warn(d) {                             // the magnet charges: a warm electric hum swelling with a slow throb
      const w = clamp(d || 1, 0.4, 2);
      tone({ type: 'sine', f: 55, f1: 82, dur: w + 0.15, vol: 0.16, a: w * 0.8, vib: [4, 3] });
      tone({ type: 'triangle', f: 110, f1: 164, dur: w + 0.15, vol: 0.05, a: w * 0.9, filter: 'lowpass', ff: 400 });
    },
    bm_magnet() {                                   // it switches on: a deep "thoom" and the scrap drags in (low, no clatter)
      thump(0, 55, 0.4, 0.5);
      tone({ type: 'sine', f: 82, f1: 70, dur: 1.0, vol: 0.12, a: 0.05 });
      for (let i = 0; i < 4; i++) tone({ at: 0.2 + i * 0.16, type: 'sine', f: rnd(100, 140), f1: 70, dur: 0.08, vol: 0.05, a: 0.003 });
    },
    bm_presses_warn(d) {                            // the press line arms: a deeper version of the press warning
      const w = clamp(d || 1, 0.8, 2);
      tone({ type: 'triangle', f: 45, f1: 80, dur: w, vol: 0.13, a: w * 0.7, filter: 'lowpass', ff: 300, vib: [5, 4] });
      for (const k of [0.3, 0.6, 0.85]) knock({ at: w * k, f: 120 + k * 50, dur: 0.12, vol: 0.09, grit: 0.25 });
    },
    bm_presses() { SFX.hz_press(); },               // the first slam
    bm_presses_hit(i) {                             // each slam marching closer: the same dull thud, one step higher each time
      const k = Math.min(6, +i || 0);
      tone({ type: 'sine', f: 78 * Math.pow(2, k / 24), f1: 30, dur: 0.42, vol: 0.36, a: 0.002 });
      thump(0, 140, 0.16, 0.1);
    },

    // ---- weapon heat / timing -----------------------------------------------
    overheat() {                                    // a vent of steam and two low thumps
      noise({ dur: 0.4, vol: 0.08, filter: 'bandpass', ff: 1100, ff1: 500, q: 0.6, a: 0.03, lp: 2000 });
      thump(0, 130, 0.14, 0.1);
      thump(0.14, 110, 0.12, 0.1);
    },
    overclock() {                                   // perfect timing: a warm, round "bloop" with a soft air puff
      tone({ type: 'sine', f: 330, f1: 660, dur: 0.14, vol: 0.12, a: 0.004 });
      tone({ type: 'sine', f: 495, dur: 0.16, vol: 0.05, at: 0.04, a: 0.01 });
      noise({ dur: 0.08, vol: 0.04, filter: 'bandpass', ff: 900, q: 0.8 });
    },

    // ---- flow (kill streak) --------------------------------------------------
    flow_up(level) {                                // warm and rounded; each level a little higher
      const lv = Math.max(1, Math.min(5, Math.round(+level || 1)));
      const base = 220 * Math.pow(2, (lv - 1) * 3 / 12);
      [0, 4, 7].forEach((n, i) => tone({ type: 'sine', f: base * Math.pow(2, n / 12), dur: 0.22, vol: 0.07, at: i * 0.05, a: 0.01 }));
    },
    flow_lost() {
      tone({ type: 'sawtooth', f: 500, f1: 130, dur: 0.4, vol: 0.06, filter: 'lowpass', ff: 1200, ff1: 300 });
      tone({ type: 'sine', f: 260, f1: 70, dur: 0.4, vol: 0.06 });
    },

    // ---- co-op ---------------------------------------------------------------
    revive() {                                      // a brother is back up: a warm rising swell and chord
      tone({ type: 'sine', f: 165, f1: 330, dur: 0.6, vol: 0.12, a: 0.05 });
      for (const [f, at] of [[261.6, 0.3], [329.6, 0.36], [392, 0.42]]) tone({ type: 'sine', f, dur: 0.6, vol: 0.06, at, a: 0.04 });
    },
    revive_tick(arg) {                              // while holding to revive: arg = progress 0..1, pitch rises with it
      const k = clamp(typeof arg === 'number' ? arg : arg && arg.k != null ? +arg.k : 0, 0, 1);
      tone({ type: 'sine', f: 220 * Math.pow(2, k), dur: 0.1, vol: 0.07, a: 0.01 });
    },
    downed() {
      tone({ type: 'sawtooth', f: 360, f1: 55, dur: 0.9, vol: 0.12, filter: 'lowpass', ff: 1200, ff1: 200 });
      tone({ type: 'sine', f: 200, f1: 40, dur: 0.9, vol: 0.13 });
      noise({ dur: 0.5, vol: 0.1, filter: 'bandpass', ff: 600, ff1: 200 });
    },

    // ---- UI / shop: soft workshop mechanics ----------------------------------
    menu_move() {                                   // a nut turning a notch: a soft, dry click
      click(0, rnd(1100, 1400), 0.1, 0.012);
      thump(0, rnd(280, 320), 0.035, 0.035);
    },
    menu_ok() {                                     // a soft, warm knock on the workbench
      thump(0, 180, 0.2, 0.14);
      knock({ f: 230, dur: 0.12, vol: 0.07, grit: 0.5 });
    },
    buy() {                                         // a warm confirm and a puff of air (never coins)
      thump(0, 160, 0.15, 0.12);
      tone({ type: 'sine', f: 330, f1: 440, dur: 0.2, vol: 0.08, at: 0.05, a: 0.01 });
      noise({ dur: 0.12, vol: 0.04, filter: 'bandpass', ff: 900, q: 0.8, at: 0.03 });
    },
    deny() {                                        // two soft low bumps
      thump(0, 120, 0.12, 0.09);
      thump(0.13, 100, 0.12, 0.11);
    },

    // ---- run end -------------------------------------------------------------
    death() {                                       // loop reset: a falling "rewind", a deep boom, a slow dark swell
      tone({ type: 'sawtooth', f: 600, f1: 40, dur: 1.2, vol: 0.1, filter: 'lowpass', ff: 1800, ff1: 150 });
      tone({ type: 'sawtooth', f: 604, f1: 41, dur: 1.2, vol: 0.08, filter: 'lowpass', ff: 1800, ff1: 150 });
      noise({ dur: 1.6, vol: 0.3, filter: 'lowpass', ff: 2400, ff1: 60, at: 0.25 });
      tone({ type: 'sine', f: 85, f1: 20, dur: 2.8, vol: 0.5, at: 0.25 });
      tone({ type: 'sine', f: 41.2, dur: 3.2, vol: 0.12, a: 0.6, at: 0.6 });
      for (const [f, dt] of [[146.8, -4], [174.6, 5], [220, -2]]) {
        tone({ type: 'triangle', f, dur: 2.0, vol: 0.045, at: 2.4, a: 0.7, detune: dt, filter: 'lowpass', ff: 700 });
      }
    },
    win() {                                         // a warm, wide major chord with a drum, swelling up
      thump(0, 90, 0.25, 0.5);
      for (const [f, dt] of [[130.8, -5], [196, 4], [261.6, -3], [329.6, 5], [392, 0]]) {
        tone({ type: 'triangle', f, dur: 3.0, vol: 0.05, a: 0.5, at: 0.1, detune: dt, filter: 'lowpass', ff: 700, ff1: 1300, fglide: 1.5 });
      }
      swell({ dur: 1.2, vol: 0.05, filter: 'bandpass', ff: 500, ff1: 1400, fglide: 1.2, q: 0.7 });
    },
  };

  /** One Pulsar round: warm notes up the current chord; on the beat a round low thump under it. */
  function pulsarNote(arg, beat) {
    const t = now();
    let i;
    if (arg && typeof arg === 'object' && arg.i != null) i = arg.i | 0;
    else i = t - (S.pulT || -9) < 0.12 ? (S.pulI || 0) + 1 : 0;
    S.pulT = t; S.pulI = i;
    const notes = keyChord(330), f = notes[Math.min(2, i)] * (i > 2 ? 2 : 1);
    tone({ type: 'triangle', f, dur: 0.1, vol: 0.06, filter: 'lowpass', ff: 1400, a: 0.002 });
    tone({ type: 'sine', f, dur: 0.13, vol: 0.11, a: 0.002 });
    if (i === 0) thump(0, 220, 0.1, 0.05);
    if (beat) {
      tone({ type: 'sine', f: f / 2, dur: 0.2, vol: 0.08, a: 0.005 });
      if (i === 0) thump(0, 150, 0.3, 0.16);                                          // the on-beat hit
    }
  }

  // ---- music ducking --------------------------------------------------------
  let duckLvl = 1, duckEnd = 0;
  function duckMusic(level, hold) {
    if (!duck) return;
    const t = now();
    const active = t < duckEnd;
    if (active && level >= duckLvl && t + hold <= duckEnd) return;     // a deeper, longer dip is already on
    duckLvl = active ? Math.min(duckLvl, level) : level;
    duckEnd = Math.max(active ? duckEnd : 0, t + hold);
    holdAt(duck.gain, t);
    duck.gain.setTargetAtTime(duckLvl, t, 0.04);
    duck.gain.setTargetAtTime(1, duckEnd, 0.5);
  }

  // ---- the mix: events, priorities, crowding --------------------------------
  /** An extra copy of a sound inside its merge window: make the first one a little fuller instead. */
  function thicken(ev, t) {
    ev.n++;
    const g = ev.base * Math.min(1.4, 1 + 0.12 * Math.log2(ev.n + 1));
    ev.g.gain.setTargetAtTime(g, t, 0.01);
  }

  /** A sound of group A is playing: B and C step back a little for a moment. */
  function stepBack(t) {
    backUntil = Math.max(backUntil, t + 0.35);
    keep(bus.B.gain, t, 0.7 * crowdB, 0.35, crowdB, 0.01, 0.12);
    keep(bus.C.gain, t, 0.5 * crowdC, 0.35, crowdC, 0.01, 0.12);
  }

  /** Re-aim the crowd-dependent levels after an event starts. */
  function crowd(t) {
    const nC = evs.reduce((a, e) => a + (e.grp === 'C'), 0);
    crowdC = clamp(1 / (1 + 0.15 * Math.max(0, nC - 2)), 0.4, 1);
    crowdB = clamp(1 / (1 + 0.08 * Math.max(0, evs.length - 5)), 0.65, 1);     // a packed room: even your own sounds ease back a little
    if (t > backUntil) { bus.C.gain.setTargetAtTime(crowdC, t, 0.08); bus.B.gain.setTargetAtTime(crowdB, t, 0.15); }
    deharsh.gain.setTargetAtTime(-2 - 3 * Math.min(1, evs.length / 14), t, 0.1);
  }

  /** Play a sound now (no unlock/mute checks: G.sfx and the lab do those). */
  function play(name, arg) {
    const fn = SFX[name];
    if (!fn) return;                                   // unknown → silently ignore
    const t = now();
    const grp = grpOf(name);
    const pid = playerId(arg);
    const key = pid != null ? name + ':' + pid : name;
    // A keep-alive sound that is already running only needs refreshing: no new event chain each frame.
    // (Its key must match the one its sustain() uses: eshot_bed, lowhp, else name + ':' + player.)
    const susKey = name === 'eshot' ? 'eshot_bed' : name === 'lowhp' ? 'lowhp' : name + ':' + (pid != null ? pid : '');
    if (SUSTAINED.has(name) && sus[susKey]) {
      trim = TRIM[name] || 1; out = outBase = bus[grp];
      try { fn(arg); } finally { trim = 1; out = outBase = bus.U; }
      return;
    }
    if (evs.length) evs = evs.filter((e) => e.end > t);

    if (!SUSTAINED.has(name)) {
      const last = lastEv[key];
      const win = MERGE[name] != null ? MERGE[name] : MERGE_DEFAULT;
      if (last && t - last.t < win) { thicken(last, t); stats.merged++; return; }   // fuller, not a pile
      let same = 0, newest = null;
      for (const e of evs) if (e.name === name) { same++; if (!newest || e.t > newest.t) newest = e; }
      if (same >= (PER_NAME[name] || 4)) { if (newest) thicken(newest, t); stats.capped++; return; }
      if (grp === 'C' && evs.length >= SOFT_TOTAL) { stats.dropped++; return; }    // crowded: C goes first
      if (grp === 'B' && evs.length >= HARD_TOTAL) { stats.dropped++; return; }
    }
    if (vEnds.length > MAX_VOICES / 2) vEnds = vEnds.filter((e) => e > t);
    if (vEnds.length > MAX_VOICES && grp !== 'A' && grp !== 'U') { stats.dropped++; return; }
    stats.played++;

    // Repeats wear down a little: quieter and softer the longer they go on.
    let tired = 0;
    if (TIRES(name)) {
      const F = fatigue[key] || (fatigue[key] = { f: 0, t });
      F.f = F.f * Math.exp(-(t - F.t) / 1.5) + 1; F.t = t;
      tired = F.f;
    }
    const p2 = pid === 1 && grp === 'B';                // player two: a bit lower and to the right
    const base = (tired > 3 ? Math.max(0.6, 1 / (1 + 0.035 * (tired - 3))) : 1) * (p2 ? 0.8 : 1) * (TIRES(name) ? rnd(0.9, 1) : 1);


    const ev = { key, name, grp, t, end: t + 0.05, n: 1, base };
    ev.g = ctx.createGain();
    ev.g.gain.value = base;
    let node = ev.g;
    if (tired > 3) {
      const lp = biquad('lowpass', Math.max(2400, 12000 / (1 + 0.06 * tired)), 0.6);
      node.connect(lp); node = lp;
    }
    basePan = p2 ? 0.35 : 0;
    curPan = null;
    if (grp === 'B' && ctx.createStereoPanner) {
      curPan = ctx.createStereoPanner();
      curPan.pan.value = basePan;
      node.connect(curPan); node = curPan;
    }
    if (arg && typeof arg === 'object' && isFinite(arg.pan)) {
      if (!curPan && ctx.createStereoPanner) { curPan = ctx.createStereoPanner(); node.connect(curPan); node = curPan; }
      basePan = clamp(+arg.pan, -1, 1); if (curPan) curPan.pan.value = basePan;
    }
    node.connect(bus[grp]);
    trim = TRIM[name] || 1;
    out = ev.g; outBase = curPan || bus[grp]; curEv = ev;
    try {
      fn(arg);
    } finally {
      trim = 1; out = outBase = bus.U; curEv = null; curPan = null; basePan = 0;
    }
    if (!SUSTAINED.has(name)) { evs.push(ev); lastEv[key] = ev; }
    if (grp === 'A') stepBack(t);
    crowd(t);
    const dk = DUCK[name];
    if (dk) duckMusic(dk[0], dk[1]);
  }

  G.sfx = function sfx(name, arg) {
    try {
      if (failed || !ctx || muted) return;
      if (ctx.state !== 'running') return;               // not yet unlocked
      play(name, arg);
    } catch (e) { audioErrs.n++; audioErrs.last = name + ': ' + e.message; }   // never let audio break the game (tools read G._audioLab.errors)
  };
  const audioErrs = { n: 0, last: '' };

  G.sfxNames = () => Object.keys(SFX);

  // ---------------------------------------------------------------------------
  // Generative music
  // ---------------------------------------------------------------------------
  /*
   * Each mode is a small "patch". A layer = a sustained pad (detuned oscillators through a slowly
   * breathing lowpass), a sub drone, no wind or noise bed at all (the owner dislikes static and hiss; gusts are off: wind 0), a sparse random-walk arpeggio of soft plucks
   * sent into a shared delay, and a combat layer (drums, pulsing bass) whose gain follows musicIntensity.
   * In a fight the pad, drone and plucks step down as the drums come in (fuller, not louder) and a dip
   * around 2.5 kHz leaves room for the guns. A lookahead scheduler (setInterval + AudioContext time)
   * places notes on a 16th-note grid; pad chords move every two bars. No bells, no brass: plucks are
   * sines/triangles through a lowpass, boss music uses drums and low strings.
   * The menu adds a workshop ambience (lamp hum, a far dull knock, a drip). Boss music has stages 0..2.
   * `lvl` is the patch's loudness trim from the balance tool.
   */
  const PATCHES = {
    // Floor 1 — The Verdant Wreck: warm-dark aeolian, soft woody plucks.
    0: { root: 55.0, scale: [0, 2, 3, 5, 7, 8, 10], prog: [0, 5, 3, 6], tempo: 84,
      padWave: 'sawtooth', cutoff: 620, lfo: 0.06, padVol: 0.05,
      arpWave: 'triangle', arpOct: 3, arpProb: 0.32, arpVol: 0.05, wind: 0, windF: 400,
      drum: 'tribal', lvl: 1.06, bossLvl: 1.2 },
    // Floor 2 — The Glass Expanse: double-harmonic scale, airy wind, soft round plucks.
    1: { root: 73.42, scale: [0, 1, 4, 5, 7, 8, 11], prog: [0, 3, 1, 4], tempo: 96,
      padWave: 'triangle', cutoff: 1100, lfo: 0.09, padVol: 0.06,
      arpWave: 'sine', arpOct: 3, arpProb: 0.42, arpVol: 0.05, wind: 0, windF: 500,
      drum: 'tick', lvl: 0.8, bossLvl: 1.07 },
    // Floor 3 — The Undertow: deep phrygian, slow, heavy delay, murky.
    2: { root: 43.65, scale: [0, 1, 3, 5, 7, 8, 10], prog: [0, 1, 5, 4], tempo: 68,
      padWave: 'sawtooth', cutoff: 420, lfo: 0.045, padVol: 0.055,
      arpWave: 'sine', arpOct: 4, arpProb: 0.22, arpVol: 0.055, wind: 0, windF: 250,
      drum: 'deep', lvl: 1.1, bossLvl: 1.25 },
    // Place 4 in play order (index 3) — The Cold Shift: a frozen repair hall whose machines never stopped.
    // G dorian (wry: the raised sixth), warm low triangle pad against the cold, and a work rhythm that
    // never stops, made of low, dull, short machine thuds (presses, belt rollers), never metal clinks.
    3: { root: 49.0, scale: [0, 2, 3, 5, 7, 9, 10], prog: [0, 3, 6, 4], tempo: 88,
      padWave: 'triangle', cutoff: 560, lfo: 0.05, padVol: 0.05,
      arpWave: 'triangle', arpOct: 3, arpProb: 0.2, arpVol: 0.045, wind: 0, windF: 300,
      drum: 'shift', machine: true, lvl: 0.92, bossLvl: 1.15 },
    // Title / menu — a cosy workshop: D major (the key the studio intro ends in), soft felt-piano plucks.
    menu: { root: 73.42, scale: [0, 2, 4, 5, 7, 9, 11], prog: [0, 3, 5, 4], tempo: 70,
      padWave: 'triangle', cutoff: 850, lfo: 0.05, padVol: 0.05,
      arpWave: 'sine', arpOct: 3, arpProb: 0.2, arpVol: 0.05, wind: 0, windF: 1500,
      drum: 'tick', workshop: true, lvl: 0.85 },
  };
  const BOSS_LVL = 1;          // loudness trim of the boss variant (balance tool)

  /** Boss variant: built from the last biome played — faster, darker strings, drums. */
  function bossPatch(base) {
    const p = Object.assign({}, base);
    p.baseTempo = p.tempo = Math.round(base.tempo * 1.4);
    p.cutoff = Math.min(900, base.cutoff * 1.3);
    p.arpProb = Math.min(0.7, base.arpProb + 0.25);
    p.arpWave = 'triangle';
    p.padWave = 'sawtooth';
    p.boss = true;
    p.drum = 'boss';
    p.workshop = false;
    p.lvl = BOSS_LVL * (base.bossLvl || 1);
    return p;
  }

  let current = null;          // active layer
  let currentMode;             // mode key of the active layer (undefined = none)
  let pendingMode;             // requested before audioInit
  let lastBiome = 0;
  let intensity = 0;           // target 0..1
  let schedTimer = null;

  const LOOKAHEAD = 0.14;      // seconds of audio scheduled ahead
  const FADE = 2.2;            // crossfade time

  /** Pitch of scale degree `deg` (can exceed scale length → next octave) above patch root × 2^oct. */
  function degFreq(P, deg, oct) {
    const n = P.scale.length;
    const o = Math.floor(deg / n);
    const i = ((deg % n) + n) % n;
    return P.root * Math.pow(2, (oct || 0) + o + P.scale[i] / 12);
  }

  function makeLayer(P, gentle) {
    const t = now();
    const L = { P, oscs: [], step: 0, next: t + 0.1, chord: 0, arpDeg: 7, dead: false, stage: 0,
      arpFrom: gentle ? 32 : 0, nextKnock: t + rnd(4, 7), nextDrip: t + rnd(1.5, 3) };

    // Layer output (crossfade gain) → EQ (room for the guns in a fight) → level trim → music bus.
    L.out = ctx.createGain();
    L.out.gain.setValueAtTime(0.0001, t);
    if (gentle) {                       // after the studio intro: let its ring die first, then come in slowly
      L.out.gain.setValueAtTime(0.0001, t + 0.9);
      L.out.gain.exponentialRampToValueAtTime(1, t + 6.5);
    } else L.out.gain.exponentialRampToValueAtTime(1, t + FADE);
    L.eq = biquad('peaking', 2500, 0.7);
    L.eq.gain.value = 0;
    L.lvl = gainNode(P.lvl || 1);
    L.out.connect(L.eq);
    L.eq.connect(L.lvl);
    L.lvl.connect(musicBus);

    // --- pad: 4 detuned voices through a breathing lowpass ---
    L.padF = biquad('lowpass', P.cutoff, P.boss ? 1.5 : 1.2);
    L.padG = gainNode(P.padVol);
    L.padF.connect(L.padG);
    L.padG.connect(L.out);

    const lfo = ctx.createOscillator();
    lfo.frequency.value = P.lfo;
    const lfoG = gainNode(P.cutoff * 0.4);
    lfo.connect(lfoG);
    lfoG.connect(L.padF.frequency);
    lfo.start(t);
    L.oscs.push(lfo);

    L.pad = [];
    const detunes = [-7, 6, -3, 9];
    for (let i = 0; i < 4; i++) {
      const o = ctx.createOscillator();
      o.type = P.padWave;
      o.detune.value = detunes[i];
      o.frequency.value = P.root * 2;
      o.connect(L.padF);
      o.start(t);
      L.pad.push(o);
      L.oscs.push(o);
    }

    // --- sub drone ---
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.value = P.root;
    L.subG = gainNode(0.09);
    sub.connect(L.subG);
    L.subG.connect(L.out);
    sub.start(t);
    L.oscs.push(sub);

    // --- wind: no steady hiss (the owner finds constant noise unpleasant); a dark, soft gust now and then ---
    if (P.wind > 0) {
      const ns = ctx.createBufferSource();
      ns.buffer = noiseBuf;
      ns.loop = true;
      const nf = biquad('lowpass', Math.min(500, P.windF), 0.7);
      const wl = ctx.createOscillator();
      wl.frequency.value = 0.11;
      const wlg = gainNode(Math.min(500, P.windF) * 0.3);
      wl.connect(wlg);
      wlg.connect(nf.frequency);
      const ng = gainNode(0.0001);
      L.gust = ng;
      L.nextGust = t + rnd(6, 12);
      ns.connect(nf);
      nf.connect(ng);
      ng.connect(L.out);
      ns.start(t);
      wl.start(t);
      L.oscs.push(ns, wl);
    }

    // --- workshop ambience (menu): a lamp's mains hum with a slow flutter ---
    if (P.workshop) {
      L.amb = gainNode(1);
      L.amb.connect(L.out);
      const hum = gainNode(0.0001);
      hum.gain.setTargetAtTime(1, t, 1.5);
      hum.connect(L.amb);
      const h1 = ctx.createOscillator(); h1.frequency.value = 100;
      const h2 = ctx.createOscillator(); h2.frequency.value = 50;
      const h3 = ctx.createOscillator(); h3.type = 'sawtooth'; h3.frequency.value = 100;
      const g1 = gainNode(0.011), g2 = gainNode(0.016), g3 = gainNode(0.006), lp = biquad('lowpass', 380, 0.7);
      h1.connect(g1); g1.connect(hum); h2.connect(g2); g2.connect(hum); h3.connect(lp); lp.connect(g3); g3.connect(hum);
      const fl = ctx.createOscillator(); fl.frequency.value = 0.23;
      const flg = gainNode(0.25); fl.connect(flg); flg.connect(hum.gain);
      for (const o of [h1, h2, h3, fl]) { o.start(t); L.oscs.push(o); }
      L.ambSend = gainNode(0.7);                 // far sounds go through the delay too
      L.ambSend.connect(delayIn);
    }

    // --- the Cold Shift: a machine groove that never stops (low, dull, short thuds) and a faint cold lamp ---
    if (P.machine) {
      L.mach = gainNode(1);
      L.mach.connect(L.out);
      L.machSend = gainNode(0.18);                  // a little of the hall
      L.mach.connect(L.machSend);
      L.machSend.connect(delayIn);
      const lamp = gainNode(0.0001);                // two soft sines a fifth apart, slowly beating: cold light, not hiss
      lamp.gain.setTargetAtTime(1, t, 3);
      lamp.connect(L.out);
      for (const [f, v, dt] of [[P.root * 8, 0.0045, 0], [P.root * 12, 0.003, 2.5]]) {
        const o = ctx.createOscillator(); o.frequency.value = f; o.detune.value = dt;
        const g = gainNode(v); o.connect(g); g.connect(lamp); o.start(t); L.oscs.push(o);
      }
      L.hiccup = 3 + ((Math.random() * 3) | 0);     // bars until the machine next skips a beat (it is a bit wry)
    }

    // --- arp bus (dry + delay send) ---
    L.arp = gainNode(1);
    L.arp.connect(L.out);
    L.send = gainNode(P.boss ? 0.25 : 0.5);
    L.arp.connect(L.send);
    L.send.connect(delayIn);

    // --- combat layer (follows intensity) ---
    L.perc = gainNode(0.0001);
    L.perc.connect(L.out);

    // Delay time synced to a dotted 8th of this tempo.
    const beat = 60 / P.tempo;
    delayIn.delayNode.delayTime.setTargetAtTime(Math.min(1.9, beat * 0.75), t, 0.5);

    setChord(L, 0, t);
    applyIntensity(L, t);
    return L;
  }

  /** Glide the pad voices to chord number `idx` of the progression. */
  function setChord(L, idx, t) {
    const P = L.P;
    const d = P.prog[idx % P.prog.length];
    const tones = [degFreq(P, d, 1), degFreq(P, d + 2, 1), degFreq(P, d + 4, 1), degFreq(P, d, 2)];
    L.pad.forEach((o, i) => o.frequency.setTargetAtTime(tones[i], t, 0.6));
  }

  /** Fight = fuller, not louder: drums come in, pad/drone/plucks step down, a dip where the guns sit. */
  function applyIntensity(L, t) {
    const v = Math.max(0, Math.min(1, intensity));
    L.perc.gain.setTargetAtTime(Math.max(0.0001, v), t, 0.6);
    L.padG.gain.setTargetAtTime(L.P.padVol * (1 - 0.2 * v), t, 0.8);
    L.subG.gain.setTargetAtTime(0.09 * (1 - 0.15 * v), t, 0.8);
    L.arp.gain.setTargetAtTime(1 - 0.15 * v, t, 0.8);
    L.eq.gain.setTargetAtTime(-4 * v, t, 0.8);
    if (L.P.boss) L.lvl.gain.setTargetAtTime((L.P.lvl || 1) * (1 + 0.09 * L.stage), t, 1.5);   // the boss music grows a little each stage
    const lift = L.P.boss ? 1 + 0.2 * L.stage : 1;
    L.padF.frequency.setTargetAtTime(Math.min(1400, L.P.cutoff * (1 + v * 0.5) * lift), t, 0.8);
  }

  /** Boss music stage 0..2: denser plucks and drums, then faster with a low string ostinato. */
  function setStage(n) {
    const L = current;
    if (!L || !L.P.boss || L.dead) return;
    const s = clamp(n | 0, 0, 2);
    if (s === L.stage) return;
    L.stage = s;
    L.P = Object.assign({}, L.P, { tempo: Math.round(L.P.baseTempo * (s >= 2 ? 1.1 : 1)) });
    applyIntensity(L, now());
  }

  function killLayer(L) {
    if (!L || L.dead) return;
    L.dead = true;
    const t = now();
    holdAt(L.out.gain, t);
    L.out.gain.setTargetAtTime(0.0001, t, FADE / 4);
    for (const o of L.oscs) { try { o.stop(t + FADE + 0.4); } catch (e) { /* already stopped */ } }
    later(() => { try { L.lvl.disconnect(); L.send.disconnect(); if (L.ambSend) L.ambSend.disconnect(); } catch (e) { /* ignore */ } },
      (FADE + 0.8) * 1000);
  }

  // ---- scheduled note voices (all target a layer bus) ----
  /** A soft pluck (sine/triangle through a lowpass) or, for bass, a saw with a short filter fall. */
  function mNote(dest, t, f, dur, vol, type) {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = f;
    const g = ctx.createGain();
    env(g.gain, t, 0.008, dur, vol);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = 0.5;
    if (f < 200) {                                    // bass: a short, round filter fall
      lp.frequency.setValueAtTime(f * 4, t);
      lp.frequency.exponentialRampToValueAtTime(f * 1.5, t + dur);
    } else lp.frequency.value = Math.min(1300, f * 2.2);
    o.connect(lp); lp.connect(g); g.connect(dest);
    o.start(t); o.stop(t + dur + 0.05);
    o.onended = () => { try { g.disconnect(); } catch (e) { /* ignore */ } };
  }

  /** A bowed low string note: two detuned saws, fixed dark filter, slow-ish attack, gentle vibrato. */
  function stringNote(dest, t, f, dur, vol, attack) {
    for (const dt of [-6, 6]) {
      tone({ t, dest, type: 'sawtooth', f, detune: dt, dur, vol: vol / 2, a: attack, vib: [5.2, f * 0.005], filter: 'lowpass', ff: Math.min(900, f * 4), q: 0.5 });
    }
  }

  function kick(dest, t, vol, low) {
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(low ? 90 : 130, t);
    o.frequency.exponentialRampToValueAtTime(low ? 32 : 42, t + 0.18);
    const g = ctx.createGain();
    env(g.gain, t, 0.002, 0.35, vol);
    o.connect(g); g.connect(dest);
    o.start(t); o.stop(t + 0.4);
  }

  /** Soft brushed percussion: short noise through a dark bandpass (no bright sizzle, no hiss). */
  function hat(dest, t, vol, dur, freq) {
    const s = ctx.createBufferSource();
    s.buffer = noiseBuf;
    const f = biquad('bandpass', Math.min(freq || 3000, 1800), 0.7);   // soft and dark: never a hiss (owner's rule)
    const lp = biquad('lowpass', 2400, 0.5);
    const g = ctx.createGain();
    env(g.gain, t, 0.001, dur, vol);
    s.connect(f); f.connect(lp); lp.connect(g); g.connect(dest);
    s.start(t, Math.random() * 1.5); s.stop(t + dur + 0.02);
  }

  /** A machine thud: a short, dull, low body (sine pitch fall plus a low triangle), no metal, no noise. */
  function mThud(dest, t, f, vol, dur) {
    tone({ t, dest, type: 'sine', f, f1: f * 0.5, dur: dur || 0.16, vol, a: 0.002 });
    tone({ t, dest, type: 'triangle', f: f * 1.5, f1: f * 0.9, dur: (dur || 0.16) * 0.5, vol: vol * 0.3, a: 0.002, filter: 'lowpass', ff: 500 });
  }

  /**
   * The Cold Shift's work rhythm, every bar, calm or not: a press stamp on 1, its pneumatic return
   * (a soft low "huff" of pitch, not air noise) on 3, belt rollers on the off-beats, a tired double
   * knock before the bar ends. Every few bars the machine hiccups: a beat goes missing, then comes late.
   */
  function machineStep(L, s16, bar, t, stepDur) {
    const P = L.P, d = L.mach, fight = intensity, root = P.root;
    const skip = bar % L.hiccup === L.hiccup - 1;
    if (s16 === 0) { mThud(d, t, 72, 0.2, 0.24); tone({ t, dest: d, type: 'sine', f: root * 2, f1: root * 1.9, dur: 0.3, vol: 0.03, a: 0.004 }); }
    if (s16 === 8 && !skip) tone({ t, dest: d, type: 'triangle', f: 95, f1: 140, dur: 0.18, vol: 0.05, a: 0.03, filter: 'lowpass', ff: 380 });
    if (s16 === 9 && skip) mThud(d, t, 64, 0.12, 0.2);                       // the late, heavy one
    if (s16 % 4 === 2) mThud(d, t, 125 + (s16 === 10 ? 10 : 0), 0.045 + 0.02 * fight, 0.07);   // belt rollers
    if (s16 === 13 || s16 === 14) mThud(d, t, 100, 0.05, 0.08);
    if (s16 === 15 && skip) L.hiccup = 3 + ((Math.random() * 3) | 0);
    void stepDur;
  }

  /** A low tom / timpani-ish drum. */
  function tom(dest, t, f, vol) {
    tone({ t, dest, type: 'sine', f, f1: f * 0.7, dur: 0.4, vol, a: 0.002 });
    hat(dest, t, vol * 0.2, 0.06, 900);
  }

  /** Workshop ambience events: a far, dull knock now and then, and a slow drip. */
  function workshopEvents(L, t) {
    if (t >= L.nextKnock) {
      const n = pick([1, 2, 2, 3]), f = rnd(120, 170), gap = rnd(0.3, 0.45);
      for (let i = 0; i < n; i++) {
        const at = t + i * gap;
        for (const d of [L.amb, L.ambSend]) {
          tone({ t: at, dest: d, type: 'sine', f: f * rnd(0.97, 1.03), f1: f * 0.8, dur: 0.18, vol: 0.03, a: 0.002, fm: [1.47, f * 0.6], filter: 'lowpass', ff: 700 });
        }
        noise({ t: at, dest: L.amb, dur: 0.03, vol: 0.015, filter: 'lowpass', ff: 600 });
      }
      L.nextKnock = t + rnd(6, 13);
    }
    if (t >= L.nextDrip) {
      const f = rnd(450, 700);
      for (const d of [L.amb, L.ambSend]) tone({ t, dest: d, type: 'sine', f, f1: f * 1.6, dur: 0.07, vol: 0.022, a: 0.003 });
      L.nextDrip = t + rnd(2.5, 6.5);
    }
  }

  /** Schedule everything that happens on 16th-note `step` at time `t`. */
  function scheduleStep(L, step, t) {
    const P = L.P;
    const s16 = step % 16;
    const bar = Math.floor(step / 16);
    const stepDur = 60 / P.tempo / 4;
    const stg = P.boss ? L.stage : 0;

    // Chord change every two bars.
    if (s16 === 0 && bar % 2 === 0) {
      L.chord = (bar / 2) % P.prog.length;
      setChord(L, L.chord, t);
    }

    if (P.workshop) workshopEvents(L, t);
    if (P.machine && L.mach) machineStep(L, s16, bar, t, stepDur);
    if (L.gust && t >= L.nextGust) {               // a rare, dark gust swells and fades (~4 s)
      L.gust.gain.setTargetAtTime(P.wind * 0.7, t, 0.8);
      L.gust.gain.setTargetAtTime(0.0001, t + 2.5, 1.0);
      L.nextGust = t + rnd(14, 26);
    }

    // Sparse random-walk plucks around the current chord.
    const onGrid = P.boss ? (stg >= 1 || step % 2 === 0) : (s16 % 2 === 0 || Math.random() < 0.15);
    if (step >= L.arpFrom && onGrid && Math.random() < P.arpProb + 0.1 * stg) {
      const chordRoot = P.prog[L.chord % P.prog.length];
      L.arpDeg += [-2, -1, 1, 2, 2, 4, -3][(Math.random() * 7) | 0];
      if (L.arpDeg < 2) L.arpDeg += 5;
      if (L.arpDeg > 13) L.arpDeg -= 6;
      const f = degFreq(P, chordRoot + L.arpDeg, P.arpOct - 2);
      const dur = P.boss ? stepDur * 1.8 : stepDur * rnd(2, 4);
      mNote(L.arp, t, f, dur, P.arpVol * rnd(0.6, 1), P.arpWave);
    }

    // Boss: a low drum on each bar (and mid-bar from stage 1); a bowed low string ostinato from stage 2.
    if (P.boss && (s16 === 0 || (stg >= 1 && s16 === 8))) {
      const f = degFreq(P, P.prog[L.chord % P.prog.length], 0);
      tom(L.out, t, Math.max(55, Math.min(110, f)), 0.12);
      stringNote(L.out, t, degFreq(P, P.prog[L.chord % P.prog.length], 1), stepDur * 7, 0.05, 0.08);
    }
    if (P.boss && stg >= 2 && s16 % 2 === 0) {
      const f = degFreq(P, P.prog[L.chord % P.prog.length] + (s16 % 8 === 6 ? 4 : 0), 1);
      stringNote(L.perc, t, f, stepDur * 1.6, 0.04, 0.02);
    }

    // ---- combat layer (only scheduled when it would be audible) ----
    if (intensity < 0.03) return;
    const d = L.perc;
    const bassF = degFreq(P, P.prog[L.chord % P.prog.length], 0) * (P.root < 50 ? 2 : 1);
    switch (P.drum) {
      case 'tribal':                         // Verdant: syncopated thuds + shaker
        if (s16 === 0 || s16 === 6 || s16 === 10) kick(d, t, 0.3);
        if (s16 % 4 === 2) hat(d, t, 0.03, 0.05, 3000);
        if (s16 % 2 === 0) mNote(d, t, bassF, stepDur * 1.2, 0.05, 'sawtooth');
        break;
      case 'tick':                           // Glass / menu: soft ticks, four-on-floor, octave bass
        if (s16 % 4 === 0) kick(d, t, 0.26);
        hat(d, t, s16 % 2 ? 0.012 : 0.024, 0.03, 3500);
        if (s16 % 2 === 0) mNote(d, t, bassF * (s16 % 4 ? 2 : 1), stepDur, 0.045, 'triangle');
        break;
      case 'deep':                           // Undertow: slow heartbeat, swelling bass
        if (s16 === 0 || s16 === 3) kick(d, t, 0.36, true);
        if (s16 === 8) hat(d, t, 0.03, 0.25, 1500);
        if (s16 % 4 === 0) mNote(d, t, bassF, stepDur * 3.5, 0.06, 'sawtooth');
        break;
      case 'shift':                          // Cold Shift: the machines push harder; a wry walking bass, no cymbals
        if (s16 === 0 || s16 === 6 || s16 === 8) kick(d, t, s16 === 6 ? 0.18 : 0.3);
        if (s16 === 4 || s16 === 12) mThud(d, t, 150, 0.09, 0.1);              // a dull "snare" of machine body
        if (s16 % 2 === 0) mNote(d, t, bassF * [1, 1, 1.5, 1, 1.335, 1, 1.5, 1.78][(s16 / 2) | 0], stepDur * 1.5, 0.05, 'triangle');
        break;
      case 'boss':                           // Boss: driving 8ths, rolling bass; busier each stage
      default:
        if (s16 % 4 === 0 || s16 === 14 || (stg >= 1 && s16 === 10)) kick(d, t, 0.34);
        if (s16 % 8 === 4) hat(d, t, 0.05, 0.12, 1500);   // a soft snare
        if (stg >= 2 && s16 === 15) hat(d, t, 0.04, 0.08, 1500);
        hat(d, t, (s16 % 2 ? 0.012 : 0.024) * (stg >= 2 ? 1.4 : 1), 0.03, 3500);
        mNote(d, t, bassF * (s16 % 4 === 3 ? 1.5 : 1), stepDur * 0.9, 0.05, 'sawtooth');
        break;
    }
  }

  function tick() {
    try {
      if (!ctx) return;
      reapSustains();
      if (!current || current.dead) return;
      const L = current;
      const t = now();
      if (L.next < t - 0.25) L.next = t + 0.05;      // tab was throttled: resync rather than burst
      while (L.next < t + LOOKAHEAD) {
        scheduleStep(L, L.step, L.next);
        L.next += 60 / L.P.tempo / 4;
        L.step++;
      }
    } catch (e) { /* keep the scheduler alive */ }
  }

  function startScheduler() {
    if (schedTimer == null) schedTimer = setInterval(() => { if (!lab) tick(); }, 25);
  }

  function setMusic(mode) {
    if (mode === currentMode && (current || mode == null)) return;
    let P = null;
    if (mode === 'boss') P = bossPatch(PATCHES[lastBiome]);
    else if (mode != null && PATCHES[mode]) {
      P = PATCHES[mode];
      if (typeof mode === 'number') lastBiome = mode;
    }
    if (mode != null && !P) return;                  // unknown mode: ignore
    const gentle = mode === 'menu' && !current;      // from silence (game start, after the intro)
    killLayer(current);
    current = null;
    currentMode = mode == null ? undefined : mode;
    if (P) current = makeLayer(P, gentle);
  }

  function normMode(mode) {
    if (typeof mode === 'string' && mode !== 'menu' && mode !== 'boss' && isFinite(+mode)) mode = +mode;
    if (typeof mode === 'number') mode = Math.max(0, Math.min(3, Math.floor(mode)));   // places 0..3 (3 = the Cold Shift)
    if (mode === undefined) mode = null;
    return mode;
  }

  G.music = function music(mode) {
    try {
      if (failed) return;
      mode = normMode(mode);
      if (!ctx && mode != null && mayAutoStart()) G.audioInit();
      if (!ctx) { pendingMode = mode; return; }
      setMusic(mode);
    } catch (e) { /* ignore */ }
  };

  G.musicIntensity = function musicIntensity(v) {
    try {
      intensity = Math.max(0, Math.min(1, +v || 0));
      if (ctx && current && !current.dead) applyIntensity(current, now());
    } catch (e) { /* ignore */ }
  };


  // Boss moves. enemies.js calls G.bossSfx(b, b.as, fin) once per boss frame; this watches the move's
  // own state (label, s.ph, counters) and plays its parts, so the boss code needs no sound calls.
  // It also keeps the boss music's stage equal to the boss's phase.
  const bossSeen = new WeakMap();
  const BOSS_MOVES = new Set('whip roots pods strangle beam burrow shed refract hands bell replay strikes hook crates belt magnet presses'.split(' '));
  const HIT_MOVES = new Set(['hook', 'crates', 'belt', 'presses']);   // their repeated parts: bm_<label>_hit
  G.bossSfx = function bossSfx(b, s, fin) {
    try {
      if (!b || !s) return;
      S.bossHook = true;
      if (currentMode === 'boss' && ctx && current && current.stage !== Math.min(2, b.phase | 0) && !(b.dying > 0)) setStage(Math.min(2, b.phase | 0));
      const label = (b.cur && b.cur.label) || '';
      let m = bossSeen.get(s);
      if (!m) { m = { ph: null, k: 0, done: 0, i: 0, wu: false }; bossSeen.set(s, m); }
      const ph = s.ph != null ? s.ph : null, d = s.wind || 0;
      const say = (n, a) => { if (SFX[n]) G.sfx(n, a); };
      if (ph !== m.ph) {
        const from = m.ph; m.ph = ph;
        if (ph === 'wind') say('bm_' + label + '_warn', d);
        else if (ph === 'go' || ph === 'on') say('bm_' + label);
        else if (label === 'burrow') say('bm_burrow_' + ph);
        else if (label === 'shed') say('bm_shed_' + ph);              // peel, hang
        void from;
      }
      if (fin && label === 'shed') say('bm_shed_burst');             // every plate bursts at once
      if (fin && label === 'bell') say('bm_bell_go');                // the frozen bullets fly on
      if (label === 'beam' && ph === 'on') say('bm_beam_on');
      if (label === 'burrow' && ph === 'travel') say('bm_burrow_travel');
      if (label === 'pods') {
        const k = s.k | 0; if (k > m.k) { m.k = k; say('bm_pods_throw'); }
        const done = (s.pods || []).reduce((n, q) => n + (q.done ? 1 : 0), 0); if (done > m.done) { m.done = done; say('bm_pods_burst'); }
      }
      if (HIT_MOVES.has(label) && ph != null && ph !== 'wind') {      // a pass, a crate, a slam: when its counter goes up
        const c = Math.max(s.k | 0, s.i | 0);
        if (m.c == null) m.c = c; else if (c > m.c) { m.c = c; say('bm_' + label + '_hit', c); }
      }
      if (label === 'strikes' && ph === 'go') { const i = s.i | 0; if (i > m.i) { m.i = i; say('bm_strikes_tick', i); } }
      // any other move that shows a wind-up gets the general one
      if (!BOSS_MOVES.has(label) && b.windUp && !m.wu) say('windup', 0.7);
      m.wu = !!b.windUp;
    } catch (e) { /* never break the boss */ }
  };

  G.musicStage = function musicStage(n) {
    try { if (ctx) setStage(+n || 0); } catch (e) { /* ignore */ }
  };

  // ---------------------------------------------------------------------------
  // Volume / mute
  // ---------------------------------------------------------------------------
  function applyMaster() {
    if (!ctx || !master) return;
    const t = now();
    master.gain.cancelScheduledValues(t);
    master.gain.setTargetAtTime(muted ? 0 : volume, t, 0.03);
  }

  function persist() {
    try {
      localStorage.setItem('loopborn_vol', String(volume));
      localStorage.setItem('loopborn_mute', muted ? '1' : '0');
      localStorage.setItem('loopborn_music', String(musicVol)); localStorage.setItem('loopborn_sfx', String(sfxVol));
    } catch (e) { /* ignore */ }
  }

  G.setVolume = function setVolume(v) {
    try {
      const n = +v;
      if (!isFinite(n)) return;
      volume = Math.max(0, Math.min(1, n));
      applyMaster();
      persist();
    } catch (e) { /* ignore */ }
  };

  G.getVolume = () => volume;

  // Music and effects have their own sliders on top of the master volume.
  const part = (set) => (v) => {
    try {
      const n = +v; if (!isFinite(n)) return;
      set(Math.max(0, Math.min(1, n))); persist();
      if (ctx && sfxBus) { sfxBus.gain.setTargetAtTime(0.9 * sfxVol, now(), 0.03); musicBus.gain.setTargetAtTime(MUSIC_BUS * musicVol, now(), 0.03); }
    } catch (e) { /* ignore */ }
  };
  G.setMusicVolume = part((v) => { musicVol = v; }); G.getMusicVolume = () => musicVol;
  G.setSfxVolume = part((v) => { sfxVol = v; }); G.getSfxVolume = () => sfxVol;

  G.toggleMute = function toggleMute() {
    try {
      muted = !muted;
      applyMaster();
      persist();
    } catch (e) { /* ignore */ }
    return muted;
  };

  G.isMuted = () => muted;

  // ---------------------------------------------------------------------------
  // Offline rendering lab (for the balance tools; not used by the game)
  // ---------------------------------------------------------------------------
  /*
   * G._audioLab.render(events, seconds, opts) → Promise<AudioBuffer>
   *   events: [[time, 'sfx', name, arg] | [time, 'music', mode] | [time, 'intensity', v] | [time, 'stage', n], ...]
   *   opts:   { raw: true → no compressor/limiter, volume (master, default 1), sampleRate (default 48000) }
   * The live audio state is put aside while the events are scheduled and restored before rendering starts.
   */
  G._audioLab = {
    render(events, seconds, opts) {
      opts = opts || {};
      const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
      const sr = opts.sampleRate || 48000;
      const off = new OAC(2, Math.ceil(sr * seconds), sr);
      const saved = { ctx, master, comp, limiter, sfxBus, deharsh, bus, musicBus, duck, delayIn, noiseBuf, out, outBase,
        current, currentMode, lastBiome, intensity, sus, evs, lastEv, fatigue, S, vEnds, duckLvl, duckEnd, crowdC, crowdB, backUntil };
      lab = true;
      try {
        current = null; currentMode = undefined; intensity = 0; sus = Object.create(null); evs = [];
        lastEv = Object.create(null); fatigue = Object.create(null); S = {}; vEnds = [];
        duckLvl = 1; duckEnd = 0; crowdC = 1; crowdB = 1; backUntil = 0; stats = { played: 0, merged: 0, capped: 0, dropped: 0 };
        build(off, opts);
        const ev = events.slice().sort((a, b) => a[0] - b[0]);
        let i = 0;
        for (let vt = 0; vt <= seconds + 1e-9; vt += 0.02) {
          while (i < ev.length && ev[i][0] <= vt + 1e-9) {
            const e = ev[i++];
            tOff = e[0];
            if (e[1] === 'sfx') play(e[2], e[3]);
            else if (e[1] === 'music') setMusic(normMode(e[2]));
            else if (e[1] === 'intensity') { intensity = clamp(+e[2] || 0, 0, 1); if (current) applyIntensity(current, now()); }
            else if (e[1] === 'stage') setStage(+e[2] || 0);
          }
          tOff = vt;
          tick();
        }
        G._audioLab.stats = stats;
        return off.startRendering();
      } finally {
        ({ ctx, master, comp, limiter, sfxBus, deharsh, bus, musicBus, duck, delayIn, noiseBuf, out, outBase,
          current, currentMode, lastBiome, intensity, sus, evs, lastEv, fatigue, S, vEnds, duckLvl, duckEnd, crowdC, crowdB, backUntil } = saved);
        tOff = 0; trim = 1; lab = false;
      }
    },
    names: () => Object.keys(SFX),
    errors: () => audioErrs,
    state: () => (ctx ? ctx.state : 'none'),
  };
})();
