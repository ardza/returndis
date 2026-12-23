/*
 * NUTS & BOLTZ — audio.js
 *
 * Every sound in the game is synthesized at runtime with the Web Audio API.
 * No external assets.
 *
 * Public API (all functions are safe to call at any time and never throw):
 *   G.audioInit()            create / resume the AudioContext (call from a user gesture)
 *   G.sfx(name, arg)         one-shot sound effect (arg = level for 'flow_up')
 *   G.music(mode)            mode = 0 | 1 | 2 (floor / biome), 'menu', 'boss', or null (fade out)
 *   G.musicIntensity(v)      0 = calm ambience, 1 = combat (adds a driving pulse/percussion layer)
 *   G.setVolume(v)           master volume 0..1
 *   G.getVolume()            current master volume
 *   G.setMusicVolume(v), G.getMusicVolume(), G.setSfxVolume(v), G.getSfxVolume()   0..1 each
 *   G.toggleMute()           toggles mute, returns the new muted state (true = muted)
 *   G.isMuted()              current muted state
 *
 * Signal graph:
 *   sfx voices ──► sfxBus ──┐
 *   music layers ─► musicBus ┼─► master (volume / mute) ─► compressor ─► destination
 *   arp sends ──► delay ─────┘
 */
(() => {
  'use strict';
  const G = window.G;

  // ---------------------------------------------------------------------------
  // State
  // ---------------------------------------------------------------------------
  let ctx = null;            // AudioContext (created lazily in audioInit)
  let master = null;         // master volume gain
  let comp = null;           // gentle bus compressor / limiter
  let sfxBus = null;         // all one-shot effects
  let musicBus = null;       // all music layers
  let delayIn = null;        // shared feedback-delay send for the music arps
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

  // Voice bookkeeping, so a storm of effects cannot pile up endlessly.
  let activeVoices = 0;
  const MAX_VOICES = 72;
  const lastPlayed = Object.create(null);   // name → ctx time last played (throttling)

  // Minimum gap (seconds) between repeats of frequent sounds.
  const THROTTLE = {
    shoot_carbine: 0.05, shoot_scatter: 0.06, shoot_needle: 0.045, shoot_lobber: 0.06, shoot_rail: 0.06,
    eshot: 0.07, hit: 0.04, pickup: 0.05, kill: 0.03, explode: 0.045, block: 0.05,
    menu_move: 0.03, dash2: 0.08, overclock: 0.05,
  };

  // Sounds that may play even when the voice cap is reached.
  const PRIORITY = new Set(['boss', 'boss_die', 'death', 'win', 'phase', 'revive', 'downed', 'item',
    'fault', 'clear', 'portal', 'hurt', 'rupture', 'menu_ok']);

  const now = () => ctx.currentTime;

  // ---------------------------------------------------------------------------
  // Initialisation
  // ---------------------------------------------------------------------------
  function build() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) { failed = true; return; }
    ctx = new AC();

    comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.knee.value = 12;
    comp.ratio.value = 4;
    comp.attack.value = 0.004;
    comp.release.value = 0.18;
    comp.connect(ctx.destination);

    master = ctx.createGain();
    master.gain.value = muted ? 0 : volume;
    master.connect(comp);

    sfxBus = ctx.createGain();
    sfxBus.gain.value = 0.9 * sfxVol;
    sfxBus.connect(master);

    musicBus = ctx.createGain();
    musicBus.gain.value = 0.55 * musicVol;
    musicBus.connect(master);

    // Shared music delay: input → delay → lowpass → feedback loop, output to musicBus.
    delayIn = ctx.createGain();
    delayIn.gain.value = 1;
    const dl = ctx.createDelay(2.0);
    dl.delayTime.value = 0.42;
    const fb = ctx.createGain();
    fb.gain.value = 0.38;
    const dlp = ctx.createBiquadFilter();
    dlp.type = 'lowpass';
    dlp.frequency.value = 2200;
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

  // ---------------------------------------------------------------------------
  // Low-level voice helpers
  // ---------------------------------------------------------------------------

  /** Attack/decay envelope on an AudioParam: 0 → vol over `a`, exponential fall to silence by `dur`. */
  function env(param, t, a, dur, vol, hold) {
    param.setValueAtTime(0.0001, t);
    param.linearRampToValueAtTime(vol, t + a);
    if (hold) param.setValueAtTime(vol, t + a + hold);
    param.exponentialRampToValueAtTime(0.0001, t + dur);
  }

  function voiceStarted(src) {
    activeVoices++;
    src.onended = () => { activeVoices--; try { src.disconnect(); } catch (e) { /* ignore */ } };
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
   * p: { type, f, f1 (glide target), glide, dur, vol, a (attack), hold, at (delay s),
   *      detune, filter, ff, ff1, fglide, q, fm: [ratio, depthHz], vib: [rateHz, depthHz], dest }
   */
  function tone(p) {
    const t = now() + (p.at || 0);
    const o = ctx.createOscillator();
    o.type = p.type || 'sine';
    o.frequency.setValueAtTime(p.f, t);
    if (p.f1) o.frequency.exponentialRampToValueAtTime(Math.max(1, p.f1), t + (p.glide || p.dur));
    if (p.detune) o.detune.value = p.detune;
    const extra = [];
    if (p.fm) {                       // simple 2-operator FM for bells / metallic tones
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
    env(g.gain, t, p.a || 0.004, p.dur, p.vol, p.hold);
    filterStage(o, p, t).connect(g);
    g.connect(p.dest || sfxBus);
    const end = t + p.dur + 0.05;
    o.start(t); o.stop(end);
    for (const x of extra) { x.start(t); x.stop(end); }
    voiceStarted(o);
  }

  /** Filtered noise voice. p: { dur, vol, a, hold, at, filter, ff, ff1, fglide, q, rate, dest } */
  function noise(p) {
    const t = now() + (p.at || 0);
    const s = ctx.createBufferSource();
    s.buffer = noiseBuf;
    s.loop = true;
    if (p.rate) s.playbackRate.value = p.rate;
    const g = ctx.createGain();
    env(g.gain, t, p.a || 0.003, p.dur, p.vol, p.hold);
    filterStage(s, p, t).connect(g);
    g.connect(p.dest || sfxBus);
    s.start(t, Math.random() * 1.5);
    s.stop(t + p.dur + 0.05);
    voiceStarted(s);
  }

  /** Noise that swells IN (reverse-cymbal feel), cut sharply at the end. */
  function swell(p) {
    const t = now() + (p.at || 0);
    const s = ctx.createBufferSource();
    s.buffer = noiseBuf;
    s.loop = true;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(p.vol, t + p.dur);
    g.gain.linearRampToValueAtTime(0.0001, t + p.dur + 0.03);
    filterStage(s, p, t).connect(g);
    g.connect(p.dest || sfxBus);
    s.start(t, Math.random());
    s.stop(t + p.dur + 0.08);
    voiceStarted(s);
  }

  const rnd = (a, b) => a + Math.random() * (b - a);
  const semi = (f, n) => f * Math.pow(2, n / 12);

  // ---------------------------------------------------------------------------
  // Sound effect library
  // ---------------------------------------------------------------------------
  const SFX = {
    // ---- player weapons -----------------------------------------------------
    shoot_carbine() {
      const f = rnd(820, 900);
      tone({ type: 'square', f, f1: f * 0.45, dur: 0.07, vol: 0.05, filter: 'lowpass', ff: 3200, ff1: 900 });
      noise({ dur: 0.03, vol: 0.04, filter: 'highpass', ff: 4000 });
    },
    shoot_scatter() {
      noise({ dur: 0.13, vol: 0.11, filter: 'bandpass', ff: 1600, ff1: 400, q: 0.9 });
      tone({ type: 'triangle', f: 260, f1: 90, dur: 0.12, vol: 0.12 });
    },
    shoot_needle() {
      const f = rnd(2100, 2400);
      tone({ type: 'sine', f, f1: f * 0.62, dur: 0.05, vol: 0.045 });
      tone({ type: 'square', f: f * 2, dur: 0.02, vol: 0.012, filter: 'highpass', ff: 3000 });
    },
    shoot_lobber() {
      tone({ type: 'triangle', f: 180, f1: 520, dur: 0.14, vol: 0.13 });
      tone({ type: 'sine', f: 90, f1: 60, dur: 0.12, vol: 0.12 });
    },
    shoot_rail() {
      tone({ type: 'sawtooth', f: 2400, f1: 160, dur: 0.28, vol: 0.09, filter: 'lowpass', ff: 6000, ff1: 500 });
      tone({ type: 'sine', f: 110, f1: 45, dur: 0.22, vol: 0.2 });
      noise({ dur: 0.2, vol: 0.07, filter: 'highpass', ff: 2500, ff1: 6000 });
    },

    // ---- enemy fire (very quiet; hundreds of these happen) --------------------
    eshot() {
      const f = rnd(520, 700);
      tone({ type: 'sine', f, f1: f * 0.7, dur: 0.05, vol: 0.016 });
    },

    // ---- impacts & combat ----------------------------------------------------
    hit() {
      const f = rnd(260, 340);
      tone({ type: 'square', f, f1: f * 0.5, dur: 0.045, vol: 0.035, filter: 'lowpass', ff: 1800 });
      noise({ dur: 0.025, vol: 0.03, filter: 'bandpass', ff: 2500, q: 1.2 });
    },
    kill() {
      noise({ dur: 0.2, vol: 0.12, filter: 'bandpass', ff: 1200, ff1: 200, q: 1 });
      tone({ type: 'triangle', f: rnd(380, 440), f1: 70, dur: 0.18, vol: 0.12 });
      tone({ type: 'sine', f: 1600, f1: 2600, dur: 0.08, vol: 0.025, at: 0.02 });
    },
    elite_kill() {
      noise({ dur: 0.45, vol: 0.18, filter: 'lowpass', ff: 3000, ff1: 150 });
      tone({ type: 'sawtooth', f: 300, f1: 50, dur: 0.4, vol: 0.12, filter: 'lowpass', ff: 1500, ff1: 200 });
      tone({ type: 'sine', f: 1046, dur: 0.6, vol: 0.06, fm: [3.5, 600], at: 0.05 });
      tone({ type: 'sine', f: 1568, dur: 0.5, vol: 0.04, fm: [2.01, 400], at: 0.12 });
    },
    hurt() {
      tone({ type: 'sawtooth', f: 240, f1: 60, dur: 0.28, vol: 0.2, filter: 'lowpass', ff: 1400, ff1: 300 });
      tone({ type: 'square', f: 180, f1: 90, dur: 0.15, vol: 0.06, detune: 30 });
      noise({ dur: 0.16, vol: 0.12, filter: 'bandpass', ff: 900, q: 0.7 });
    },
    block() {
      tone({ type: 'triangle', f: 1250, dur: 0.14, vol: 0.08, fm: [1.41, 500] });
      tone({ type: 'sine', f: 1870, dur: 0.1, vol: 0.04 });
    },
    dash() {
      noise({ dur: 0.2, vol: 0.1, filter: 'bandpass', ff: 400, ff1: 2600, q: 1.6, a: 0.02 });
      tone({ type: 'sine', f: 300, f1: 700, dur: 0.12, vol: 0.03 });
    },
    dash2() {
      noise({ dur: 0.32, vol: 0.1, filter: 'bandpass', ff: 1800, ff1: 250, q: 1.4, a: 0.03 });
      tone({ type: 'sawtooth', f: 140, f1: 60, dur: 0.3, vol: 0.06, filter: 'lowpass', ff: 600 });
    },
    rupture() {
      tone({ type: 'sine', f: 130, f1: 28, dur: 0.7, vol: 0.42 });
      tone({ type: 'sawtooth', f: 70, f1: 35, dur: 0.6, vol: 0.12, filter: 'lowpass', ff: 900, ff1: 120 });
      noise({ dur: 0.7, vol: 0.28, filter: 'lowpass', ff: 4000, ff1: 120 });
      tone({ type: 'sine', f: 600, f1: 2400, dur: 0.35, vol: 0.04, fm: [1.5, 300] });
    },
    alt() {
      tone({ type: 'sawtooth', f: 260, f1: 980, dur: 0.16, vol: 0.08, filter: 'lowpass', ff: 3000 });
      tone({ type: 'square', f: 520, f1: 1300, dur: 0.12, vol: 0.03, at: 0.02 });
      noise({ dur: 0.12, vol: 0.06, filter: 'highpass', ff: 2000 });
    },
    explode() {
      noise({ dur: 0.55, vol: 0.28, filter: 'lowpass', ff: 3200, ff1: 160 });
      tone({ type: 'sine', f: 110, f1: 32, dur: 0.45, vol: 0.32 });
    },

    // ---- pickups & items -----------------------------------------------------
    pickup() {
      const f = rnd(1500, 1750);
      tone({ type: 'sine', f, f1: f * 1.25, dur: 0.06, vol: 0.03 });
    },
    heal() {
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) =>
        tone({ type: 'triangle', f, dur: 0.3, vol: 0.07, at: i * 0.06, a: 0.02 }));
      tone({ type: 'sine', f: 261.6, dur: 0.6, vol: 0.06, a: 0.08 });
    },
    item() {
      // Magical: FM bells climbing an alien scale + a shimmering pad swell.
      const notes = [659.25, 830.6, 987.8, 1244.5, 1318.5, 1661.2];
      notes.forEach((f, i) => tone({ type: 'sine', f, dur: 0.7, vol: 0.06, at: i * 0.055, fm: [3.01, f * 0.8] }));
      tone({ type: 'sawtooth', f: 329.6, dur: 1.4, vol: 0.05, a: 0.4, filter: 'lowpass', ff: 600, ff1: 3000, fglide: 1.0, detune: -8 });
      tone({ type: 'sawtooth', f: 329.6, dur: 1.4, vol: 0.05, a: 0.4, filter: 'lowpass', ff: 600, ff1: 3000, fglide: 1.0, detune: 9 });
      noise({ dur: 1.0, vol: 0.03, filter: 'highpass', ff: 6000, a: 0.3 });
    },
    fault() {
      // Ominous: detuned low saws swelling, then a descending tritone stab.
      tone({ type: 'sawtooth', f: 55, dur: 1.6, vol: 0.14, a: 0.35, filter: 'lowpass', ff: 200, ff1: 700, fglide: 0.8 });
      tone({ type: 'sawtooth', f: 58.3, dur: 1.6, vol: 0.12, a: 0.35, filter: 'lowpass', ff: 200, ff1: 700, fglide: 0.8 });
      tone({ type: 'sine', f: 466.2, f1: 440, dur: 0.9, vol: 0.06, vib: [6, 8], at: 0.15 });
      tone({ type: 'sine', f: 329.6, f1: 311.1, dur: 1.0, vol: 0.06, vib: [5, 6], at: 0.35 });
      swell({ dur: 0.5, vol: 0.06, filter: 'bandpass', ff: 600, q: 2 });
    },

    // ---- rooms / world -------------------------------------------------------
    clear() {
      [392, 523.25, 659.25, 783.99].forEach((f, i) =>
        tone({ type: 'triangle', f, dur: 0.35, vol: 0.08, at: i * 0.07 }));
      tone({ type: 'sine', f: 1567.98, dur: 1.0, vol: 0.05, at: 0.28, fm: [2.0, 500] });
      tone({ type: 'sine', f: 196, dur: 0.9, vol: 0.08, a: 0.05 });
    },
    door() {
      tone({ type: 'sawtooth', f: 70, f1: 130, dur: 0.45, vol: 0.1, filter: 'lowpass', ff: 500, a: 0.04 });
      noise({ dur: 0.4, vol: 0.06, filter: 'bandpass', ff: 3000, ff1: 800, q: 0.6, a: 0.05 });
      tone({ type: 'sine', f: 880, dur: 0.12, vol: 0.03, at: 0.35 });
    },
    portal() {
      tone({ type: 'sine', f: 180, f1: 1500, dur: 1.1, vol: 0.12, vib: [9, 25], a: 0.1 });
      tone({ type: 'triangle', f: 90, f1: 750, dur: 1.1, vol: 0.06, a: 0.1, detune: 12 });
      noise({ dur: 1.0, vol: 0.06, filter: 'bandpass', ff: 300, ff1: 5000, q: 3, a: 0.2 });
    },

    // ---- bosses --------------------------------------------------------------
    boss() {
      // Big intro: impact, sub drop, menacing filter sweep on a detuned cluster, dissonant whine.
      noise({ dur: 1.2, vol: 0.35, filter: 'lowpass', ff: 2500, ff1: 80 });
      tone({ type: 'sine', f: 90, f1: 30, dur: 2.4, vol: 0.45 });
      for (const [f, dt] of [[55, -10], [58.3, 8], [82.4, 0], [110, 5]]) {
        tone({ type: 'sawtooth', f, dur: 3.0, vol: 0.08, a: 0.3, detune: dt,
          filter: 'lowpass', ff: 180, ff1: 1800, fglide: 1.4, q: 4 });
      }
      tone({ type: 'sine', f: 1864.7, f1: 1760, dur: 2.2, vol: 0.03, vib: [7, 20], a: 0.6, at: 0.3 });
      noise({ dur: 0.6, vol: 0.2, filter: 'lowpass', ff: 1800, ff1: 100, at: 1.6 });
      tone({ type: 'sine', f: 70, f1: 30, dur: 1.2, vol: 0.35, at: 1.6 });
    },
    phase() {
      swell({ dur: 0.45, vol: 0.14, filter: 'highpass', ff: 1500 });
      tone({ type: 'sawtooth', f: 90, f1: 900, dur: 0.5, vol: 0.1, filter: 'lowpass', ff: 300, ff1: 4000, q: 6 });
      noise({ dur: 0.8, vol: 0.25, filter: 'lowpass', ff: 3000, ff1: 120, at: 0.45 });
      tone({ type: 'sine', f: 100, f1: 35, dur: 0.8, vol: 0.38, at: 0.45 });
      tone({ type: 'square', f: 233, dur: 0.6, vol: 0.04, at: 0.45, filter: 'lowpass', ff: 1200 });
    },
    boss_die() {
      // Chain of explosions, then a rising crystalline shimmer.
      for (let i = 0; i < 6; i++) {
        const at = i * 0.28 + rnd(0, 0.08);
        noise({ dur: 0.6, vol: 0.25, filter: 'lowpass', ff: 3500, ff1: 140, at });
        tone({ type: 'sine', f: rnd(90, 130), f1: 30, dur: 0.5, vol: 0.28, at });
      }
      noise({ dur: 2.5, vol: 0.3, filter: 'lowpass', ff: 4000, ff1: 60, at: 1.7 });
      tone({ type: 'sine', f: 60, f1: 22, dur: 2.6, vol: 0.45, at: 1.7 });
      [523.25, 659.25, 783.99, 1046.5, 1318.5, 1568].forEach((f, i) =>
        tone({ type: 'sine', f, dur: 1.6, vol: 0.05, at: 2.1 + i * 0.12, fm: [2.0, f * 0.5] }));
    },

    // ---- weapon heat / timing -----------------------------------------------
    overheat() {
      [0, 0.12, 0.24].forEach((at, i) =>
        tone({ type: 'square', f: i % 2 ? 330 : 440, dur: 0.09, vol: 0.06, at, filter: 'lowpass', ff: 2000 }));
      noise({ dur: 0.6, vol: 0.07, filter: 'highpass', ff: 3000, ff1: 1200, a: 0.05 });
    },
    overclock() {
      tone({ type: 'sine', f: 1760, dur: 0.18, vol: 0.09, fm: [1.5, 300] });
      tone({ type: 'triangle', f: 2637, dur: 0.14, vol: 0.05, at: 0.03 });
      tone({ type: 'sine', f: 3520, dur: 0.12, vol: 0.03, at: 0.06 });
    },

    // ---- flow (kill streak) --------------------------------------------------
    flow_up(level) {
      const lv = Math.max(1, Math.min(5, Math.round(+level || 1)));
      const base = semi(440, (lv - 1) * 3);        // each level climbs a minor third
      [0, 4, 7].forEach((n, i) =>
        tone({ type: 'triangle', f: semi(base, n), dur: 0.2, vol: 0.06, at: i * 0.045 }));
      tone({ type: 'sine', f: semi(base, 12), dur: 0.35, vol: 0.04, at: 0.14, fm: [2.0, 200] });
    },
    flow_lost() {
      tone({ type: 'sawtooth', f: 620, f1: 140, dur: 0.4, vol: 0.07, filter: 'lowpass', ff: 2200, ff1: 300 });
      tone({ type: 'sine', f: 310, f1: 70, dur: 0.4, vol: 0.06 });
    },

    // ---- co-op ---------------------------------------------------------------
    revive() {
      tone({ type: 'sine', f: 330, f1: 990, dur: 0.6, vol: 0.1, a: 0.05 });
      [659.25, 830.6, 987.8, 1318.5].forEach((f, i) =>
        tone({ type: 'triangle', f, dur: 0.35, vol: 0.06, at: 0.3 + i * 0.07 }));
    },
    downed() {
      tone({ type: 'sawtooth', f: 420, f1: 55, dur: 0.9, vol: 0.13, filter: 'lowpass', ff: 1800, ff1: 200 });
      tone({ type: 'sine', f: 220, f1: 40, dur: 0.9, vol: 0.12 });
      noise({ dur: 0.5, vol: 0.1, filter: 'bandpass', ff: 700, ff1: 200 });
    },

    // ---- UI / shop -----------------------------------------------------------
    menu_move() { tone({ type: 'sine', f: 920, dur: 0.035, vol: 0.04 }); },
    menu_ok() {
      tone({ type: 'triangle', f: 660, dur: 0.08, vol: 0.07 });
      tone({ type: 'triangle', f: 990, dur: 0.14, vol: 0.07, at: 0.06 });
    },
    buy() {
      tone({ type: 'sine', f: 1318.5, dur: 0.1, vol: 0.07, fm: [2, 300] });
      tone({ type: 'sine', f: 1760, dur: 0.25, vol: 0.07, at: 0.07, fm: [2, 400] });
      noise({ dur: 0.06, vol: 0.03, filter: 'highpass', ff: 5000 });
    },
    deny() {
      tone({ type: 'square', f: 140, dur: 0.1, vol: 0.06, filter: 'lowpass', ff: 900 });
      tone({ type: 'square', f: 120, dur: 0.14, vol: 0.06, at: 0.12, filter: 'lowpass', ff: 900 });
    },

    // ---- run end -------------------------------------------------------------
    death() {
      // Loop reset: a "tape-rewind" pitch dive, crushing boom, then a cold rising shimmer (the loop restarts).
      tone({ type: 'sawtooth', f: 880, f1: 40, dur: 1.2, vol: 0.12, filter: 'lowpass', ff: 3000, ff1: 150 });
      tone({ type: 'sawtooth', f: 886, f1: 41, dur: 1.2, vol: 0.1, filter: 'lowpass', ff: 3000, ff1: 150 });
      noise({ dur: 1.6, vol: 0.32, filter: 'lowpass', ff: 3000, ff1: 60, at: 0.25 });
      tone({ type: 'sine', f: 85, f1: 20, dur: 2.8, vol: 0.5, at: 0.25 });
      tone({ type: 'sine', f: 41.2, dur: 3.2, vol: 0.12, a: 0.6, at: 0.6 });
      swell({ dur: 1.4, vol: 0.08, filter: 'bandpass', ff: 2500, q: 1.5, at: 1.2 });
      [329.6, 392, 466.2, 587.3, 698.5].forEach((f, i) =>
        tone({ type: 'sine', f, dur: 1.8, vol: 0.04, at: 2.6 + i * 0.15, fm: [3.01, f * 0.6] }));
    },
    win() {
      const chord = [261.6, 329.6, 392, 523.25, 659.25, 783.99, 1046.5];
      chord.forEach((f, i) => tone({ type: 'triangle', f, dur: 1.2, vol: 0.06, at: i * 0.09 }));
      for (const f of [130.8, 196, 261.6, 329.6]) {
        tone({ type: 'sawtooth', f, dur: 3.0, vol: 0.035, a: 0.6, at: 0.6,
          filter: 'lowpass', ff: 500, ff1: 2500, fglide: 1.6, detune: rnd(-8, 8) });
      }
      tone({ type: 'sine', f: 2093, dur: 2.0, vol: 0.04, at: 0.8, fm: [2.0, 800] });
    },
  };

  G.sfx = function sfx(name, arg) {
    try {
      if (failed || !ctx || muted) return;
      const fn = SFX[name];
      if (!fn) return;                                   // unknown → silently ignore
      if (ctx.state !== 'running') return;               // not yet unlocked
      const t = now();
      const gap = THROTTLE[name];
      if (gap) {
        if (t - (lastPlayed[name] || -1) < gap) return;
        lastPlayed[name] = t;
      }
      if (activeVoices > MAX_VOICES && !PRIORITY.has(name)) return;
      fn(arg);
    } catch (e) { /* never let audio break the game */ }
  };

  // ---------------------------------------------------------------------------
  // Generative music
  // ---------------------------------------------------------------------------
  /*
   * Each mode is a small "patch". A layer = a sustained pad (detuned oscillators through a slowly
   * breathing lowpass), a sub drone, an optional wind/noise bed, a sparse random-walk arpeggio sent
   * into a shared delay, and a combat layer (kick, hats, pulsing bass) whose gain follows
   * musicIntensity. A lookahead scheduler (setInterval + AudioContext time) places notes on a
   * 16th-note grid. Pad chords move every two bars through the patch's progression.
   */
  const PATCHES = {
    // The Verdant Wreck — overgrown alien wreckage: warm-dark aeolian, soft woody triangle arps.
    0: { root: 55.0, scale: [0, 2, 3, 5, 7, 8, 10], prog: [0, 5, 3, 6], tempo: 84,
      padWave: 'sawtooth', cutoff: 620, lfo: 0.06, padVol: 0.05,
      arpWave: 'triangle', arpOct: 3, arpProb: 0.32, arpVol: 0.05, bell: false, wind: 0.012, windF: 900,
      drum: 'tribal' },
    // The Glass Expanse — glass desert: double-harmonic scale, glassy FM bells, airy wind.
    1: { root: 73.42, scale: [0, 1, 4, 5, 7, 8, 11], prog: [0, 3, 1, 4], tempo: 96,
      padWave: 'triangle', cutoff: 1300, lfo: 0.09, padVol: 0.06,
      arpWave: 'sine', arpOct: 3, arpProb: 0.42, arpVol: 0.045, bell: true, wind: 0.03, windF: 3200,
      drum: 'tick' },
    // The Undertow — drowned violet abyss: deep phrygian, slow, heavy delay, murky.
    2: { root: 43.65, scale: [0, 1, 3, 5, 7, 8, 10], prog: [0, 1, 5, 4], tempo: 68,
      padWave: 'sawtooth', cutoff: 420, lfo: 0.045, padVol: 0.055,
      arpWave: 'sine', arpOct: 4, arpProb: 0.22, arpVol: 0.05, bell: true, wind: 0.02, windF: 350,
      drum: 'deep' },
    // Title / menu — sparse, suspended, mysterious.
    menu: { root: 65.41, scale: [0, 2, 3, 7, 8], prog: [0, 3, 2, 4], tempo: 70,
      padWave: 'triangle', cutoff: 800, lfo: 0.05, padVol: 0.055,
      arpWave: 'sine', arpOct: 3, arpProb: 0.2, arpVol: 0.045, bell: true, wind: 0.01, windF: 1500,
      drum: 'tick' },
  };

  /** Boss variant: built from the last biome played — faster, brighter, harsher, extra stabs. */
  function bossPatch(base) {
    const p = Object.assign({}, base);
    p.tempo = Math.round(base.tempo * 1.4);
    p.cutoff = base.cutoff * 1.7;
    p.arpProb = Math.min(0.75, base.arpProb + 0.3);
    p.arpWave = 'sawtooth';
    p.bell = false;
    p.padWave = 'sawtooth';
    p.boss = true;
    p.drum = 'boss';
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

  function makeLayer(P) {
    const t = now();
    const L = { P, oscs: [], step: 0, next: t + 0.1, chord: 0, arpDeg: 7, dead: false };

    // Layer output (crossfade gain).
    L.out = ctx.createGain();
    L.out.gain.setValueAtTime(0.0001, t);
    L.out.gain.exponentialRampToValueAtTime(1, t + FADE);
    L.out.connect(musicBus);

    // --- pad: 4 detuned voices through a breathing lowpass ---
    L.padF = ctx.createBiquadFilter();
    L.padF.type = 'lowpass';
    L.padF.frequency.value = P.cutoff;
    L.padF.Q.value = P.boss ? 5 : 2;
    const padG = ctx.createGain();
    padG.gain.value = P.padVol;
    L.padF.connect(padG);
    padG.connect(L.out);

    const lfo = ctx.createOscillator();
    lfo.frequency.value = P.lfo;
    const lfoG = ctx.createGain();
    lfoG.gain.value = P.cutoff * 0.5;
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
    const subG = ctx.createGain();
    subG.gain.value = 0.09;
    sub.connect(subG);
    subG.connect(L.out);
    sub.start(t);
    L.oscs.push(sub);

    // --- wind / noise bed ---
    if (P.wind > 0) {
      const ns = ctx.createBufferSource();
      ns.buffer = noiseBuf;
      ns.loop = true;
      const nf = ctx.createBiquadFilter();
      nf.type = 'bandpass';
      nf.frequency.value = P.windF;
      nf.Q.value = 1.2;
      const wl = ctx.createOscillator();
      wl.frequency.value = 0.11;
      const wlg = ctx.createGain();
      wlg.gain.value = P.windF * 0.45;
      wl.connect(wlg);
      wlg.connect(nf.frequency);
      const ng = ctx.createGain();
      ng.gain.value = P.wind;
      ns.connect(nf);
      nf.connect(ng);
      ng.connect(L.out);
      ns.start(t);
      wl.start(t);
      L.oscs.push(ns, wl);
    }

    // --- arp bus (dry + delay send) ---
    L.arp = ctx.createGain();
    L.arp.gain.value = 1;
    L.arp.connect(L.out);
    L.send = ctx.createGain();
    L.send.gain.value = P.boss ? 0.25 : 0.55;
    L.arp.connect(L.send);
    L.send.connect(delayIn);

    // --- combat layer (follows intensity) ---
    L.perc = ctx.createGain();
    L.perc.gain.value = 0.0001;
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

  function applyIntensity(L, t) {
    const v = Math.max(0, Math.min(1, intensity));
    L.perc.gain.setTargetAtTime(Math.max(0.0001, v), t, 0.6);
    L.padF.frequency.setTargetAtTime(L.P.cutoff * (1 + v * 0.8), t, 0.8);
  }

  function killLayer(L) {
    if (!L || L.dead) return;
    L.dead = true;
    const t = now();
    L.out.gain.cancelScheduledValues(t);
    L.out.gain.setValueAtTime(Math.max(0.0001, L.out.gain.value), t);
    L.out.gain.exponentialRampToValueAtTime(0.0001, t + FADE);
    for (const o of L.oscs) { try { o.stop(t + FADE + 0.1); } catch (e) { /* already stopped */ } }
    setTimeout(() => { try { L.out.disconnect(); L.send.disconnect(); } catch (e) { /* ignore */ } },
      (FADE + 0.5) * 1000);
  }

  // ---- scheduled note voices (all target a layer bus) ----
  function mNote(dest, t, f, dur, vol, type, fm) {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = f;
    const g = ctx.createGain();
    env(g.gain, t, 0.008, dur, vol);
    let src = o;
    if (type === 'sawtooth' || type === 'square') {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(f * 6, t);
      lp.frequency.exponentialRampToValueAtTime(f * 1.2, t + dur);
      o.connect(lp);
      src = lp;
    }
    src.connect(g);
    g.connect(dest);
    let m = null;
    if (fm) {
      m = ctx.createOscillator();
      m.frequency.value = f * fm[0];
      const mg = ctx.createGain();
      mg.gain.setValueAtTime(fm[1], t);
      mg.gain.exponentialRampToValueAtTime(1, t + dur);
      m.connect(mg);
      mg.connect(o.frequency);
      m.start(t); m.stop(t + dur + 0.05);
    }
    o.start(t); o.stop(t + dur + 0.05);
    o.onended = () => { try { g.disconnect(); } catch (e) { /* ignore */ } };
  }

  function kick(dest, t, vol, low) {
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(low ? 90 : 140, t);
    o.frequency.exponentialRampToValueAtTime(low ? 32 : 42, t + 0.18);
    const g = ctx.createGain();
    env(g.gain, t, 0.002, 0.35, vol);
    o.connect(g); g.connect(dest);
    o.start(t); o.stop(t + 0.4);
  }

  function hat(dest, t, vol, dur, freq) {
    const s = ctx.createBufferSource();
    s.buffer = noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = 'highpass';
    f.frequency.value = freq || 7000;
    const g = ctx.createGain();
    env(g.gain, t, 0.001, dur, vol);
    s.connect(f); f.connect(g); g.connect(dest);
    s.start(t, Math.random() * 1.5); s.stop(t + dur + 0.02);
  }

  /** Schedule everything that happens on 16th-note `step` at time `t`. */
  function scheduleStep(L, step, t) {
    const P = L.P;
    const s16 = step % 16;
    const bar = Math.floor(step / 16);
    const stepDur = 60 / P.tempo / 4;

    // Chord change every two bars.
    if (s16 === 0 && bar % 2 === 0) {
      L.chord = (bar / 2) % P.prog.length;
      setChord(L, L.chord, t);
    }

    // Sparse random-walk arpeggio around the current chord.
    const onGrid = P.boss ? (step % 2 === 0) : (s16 % 2 === 0 || Math.random() < 0.15);
    if (onGrid && Math.random() < P.arpProb) {
      const chordRoot = P.prog[L.chord % P.prog.length];
      L.arpDeg += [-2, -1, 1, 2, 2, 4, -3][(Math.random() * 7) | 0];
      if (L.arpDeg < 2) L.arpDeg += 5;
      if (L.arpDeg > 13) L.arpDeg -= 6;
      const f = degFreq(P, chordRoot + L.arpDeg, P.arpOct - 2);
      const dur = P.boss ? stepDur * 1.8 : stepDur * rnd(2, 5);
      mNote(L.arp, t, f, dur, P.arpVol * rnd(0.6, 1), P.arpWave, P.bell ? [3.5, f * 0.7] : null);
    }

    // A rare high alien "ping" for atmosphere.
    if (!P.boss && Math.random() < 0.01) {
      const f = degFreq(P, (Math.random() * 7) | 0, 5);
      mNote(L.arp, t, f, 1.5, 0.02, 'sine', [1.41, f * 1.5]);
    }

    // Boss: a heavy low stab on each bar.
    if (P.boss && s16 === 0) {
      const f = degFreq(P, P.prog[L.chord % P.prog.length], 1);
      mNote(L.out, t, f, stepDur * 6, 0.06, 'sawtooth');
      mNote(L.out, t, f * 1.5, stepDur * 6, 0.035, 'sawtooth');
    }

    // ---- combat layer (only scheduled when it would be audible) ----
    if (intensity < 0.03) return;
    const d = L.perc;
    const bassF = degFreq(P, P.prog[L.chord % P.prog.length], 0) * (P.root < 50 ? 2 : 1);
    switch (P.drum) {
      case 'tribal':                         // Verdant: syncopated thuds + shaker
        if (s16 === 0 || s16 === 6 || s16 === 10) kick(d, t, 0.32);
        if (s16 % 4 === 2) hat(d, t, 0.035, 0.05, 5000);
        if (s16 % 2 === 0) mNote(d, t, bassF, stepDur * 1.2, 0.05, 'sawtooth');
        break;
      case 'tick':                           // Glass / menu: crisp ticks, four-on-floor, octave bass
        if (s16 % 4 === 0) kick(d, t, 0.28);
        hat(d, t, s16 % 2 ? 0.015 : 0.03, 0.03, 8000);
        if (s16 % 2 === 0) mNote(d, t, bassF * (s16 % 4 ? 2 : 1), stepDur, 0.045, 'square');
        break;
      case 'deep':                           // Undertow: slow heartbeat, swelling bass
        if (s16 === 0 || s16 === 3) kick(d, t, 0.38, true);
        if (s16 === 8) hat(d, t, 0.03, 0.25, 2500);
        if (s16 % 4 === 0) mNote(d, t, bassF, stepDur * 3.5, 0.06, 'sawtooth');
        break;
      case 'boss':                           // Boss: driving 8ths, rolling bass 16ths
      default:
        if (s16 % 4 === 0 || s16 === 14) kick(d, t, 0.36);
        if (s16 % 8 === 4) hat(d, t, 0.06, 0.12, 2000);   // snare-ish
        hat(d, t, s16 % 2 ? 0.015 : 0.03, 0.03, 7500);
        mNote(d, t, bassF * (s16 % 4 === 3 ? 1.5 : 1), stepDur * 0.9, 0.05, 'sawtooth');
        break;
    }
  }

  function tick() {
    try {
      if (!ctx || !current || current.dead) return;
      const L = current;
      const t = now();
      if (L.next < t - 0.25) L.next = t + 0.05;      // tab was throttled: resync rather than burst
      const stepDur = 60 / L.P.tempo / 4;
      while (L.next < t + LOOKAHEAD) {
        scheduleStep(L, L.step, L.next);
        L.next += stepDur;
        L.step++;
      }
    } catch (e) { /* keep the scheduler alive */ }
  }

  function startScheduler() {
    if (schedTimer == null) schedTimer = setInterval(tick, 25);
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
    killLayer(current);
    current = null;
    currentMode = mode == null ? undefined : mode;
    if (P) current = makeLayer(P);
  }

  G.music = function music(mode) {
    try {
      if (failed) return;
      if (typeof mode === 'string' && mode !== 'menu' && mode !== 'boss' && isFinite(+mode)) mode = +mode;
      if (typeof mode === 'number') mode = Math.max(0, Math.min(2, Math.floor(mode)));
      if (mode === undefined) mode = null;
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
      if (ctx && sfxBus) { sfxBus.gain.setTargetAtTime(0.9 * sfxVol, now(), 0.03); musicBus.gain.setTargetAtTime(0.55 * musicVol, now(), 0.03); }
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
})();
