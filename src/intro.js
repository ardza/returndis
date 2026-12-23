// The Ardza Studios intro: a rocket lifts off, its smoke clears, and the logo is there. It plays once, before the title screen.
// Any key, click or controller button skips it. Everything is drawn and synthesised here; it needs nothing from the game,
// and the game starts normally without it (see main.js).
//   StudioIntro.play({ volume: 0..1 }) -> a promise that resolves when it has ended or was skipped.
// For checks: ?reducedintro shows the calm version, ?introcapture lets a script step it (window.__ardzaIntro).
var StudioIntro = (() => {
  "use strict";
  var volume = 0.7;
  var clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  var lerp = (a, b, t) => a + (b - a) * t;
  var RNG = class {
    constructor(seed) {
      this.seed = seed;
    }
    next() {
      let t = this.seed += 1831565813;
      t = Math.imul(t ^ t >>> 15, t | 1);
      t ^= t + Math.imul(t ^ t >>> 7, t | 61);
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    }
    range(a, b) {
      return a + this.next() * (b - a);
    }
    int(a, b) {
      return Math.floor(this.range(a, b + 1));
    }
    pick(arr) {
      return arr[Math.floor(this.next() * arr.length)];
    }
    chance(p) {
      return this.next() < p;
    }
  };

  function mulberry32(seed) {
    let s = seed >>> 0;
    return () => {
      let t = s += 1831565813;
      t = Math.imul(t ^ t >>> 15, t | 1);
      t ^= t + Math.imul(t ^ t >>> 7, t | 61);
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  var sharedCache = new WeakMap();
  function shared(ctx) {
    let s = sharedCache.get(ctx);
    if (s) return s;
    const sr = ctx.sampleRate;
    const rnd = mulberry32(28161);
    const noise = ctx.createBuffer(1, sr, sr);
    const nd = noise.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = rnd() * 2 - 1;
    const len = Math.floor(sr * 0.7);
    const room = ctx.createBuffer(2, len, sr);
    for (let ch = 0; ch < 2; ch++) {
      const d = room.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / sr;
        const white = rnd() * 2 - 1;
        lp += (white - lp) * (0.35 - 0.25 * Math.min(1, t / 0.5));
        d[i] = lp * Math.exp(-t * 7.5) * Math.min(1, t / 4e-3);
      }
      const refl = [0.011, 0.019, 0.027, 0.041, 0.053];
      for (let r = 0; r < refl.length; r++) {
        const i = Math.floor((refl[r] + ch * 17e-4 * (r + 1)) * sr);
        if (i < len) d[i] += 0.5 / (r + 1) * (r % 2 ? -1 : 1);
      }
      let e = 0;
      for (let i = 0; i < len; i++) e += d[i] * d[i];
      const norm = 1 / Math.sqrt(e);
      for (let i = 0; i < len; i++) d[i] *= norm;
    }
    const hlen = Math.floor(sr * 2.6);
    const hall = ctx.createBuffer(2, hlen, sr);
    for (let ch = 0; ch < 2; ch++) {
      const d = hall.getChannelData(ch);
      let lp = 0, e = 0;
      for (let i = 0; i < hlen; i++) {
        const t = i / sr;
        lp += (rnd() * 2 - 1 - lp) * (0.5 - 0.35 * Math.min(1, t / 2));
        d[i] = lp * Math.exp(-t * 2.6) * Math.min(1, t / 0.02);
        e += d[i] * d[i];
      }
      const norm = 1 / Math.sqrt(e);
      for (let i = 0; i < hlen; i++) d[i] *= norm;
    }
    const L3 = sr * 3;
    const long = ctx.createBuffer(1, L3, sr);
    const brown = ctx.createBuffer(1, L3, sr);
    const crackle = ctx.createBuffer(1, L3, sr);
    {
      const wd = long.getChannelData(0), bd = brown.getChannelData(0), cd = crackle.getChannelData(0);
      let b = 0, bpk = 0, cpk = 0, burst = 0;
      for (let i = 0; i < L3; i++) {
        const w = rnd() * 2 - 1;
        wd[i] = w;
        b = (b + 0.02 * w) * 0.995;
        bd[i] = b;
        bpk = Math.max(bpk, Math.abs(b));
        if (rnd() < 35e-4) burst = (rnd() < 0.5 ? -1 : 1) * Math.pow(rnd(), 2.5);
        cd[i] = burst * (0.6 + 0.4 * w);
        burst *= 0.82;
      }
      for (let i = 0; i < L3; i++) cpk = Math.max(cpk, Math.abs(cd[i]));
      for (let i = 0; i < L3; i++) {
        bd[i] /= bpk;
        cd[i] /= cpk;
      }
      const F = 256;
      for (const d of [wd, bd, cd]) for (let i = 0; i < F; i++) {
        d[i] *= i / F;
        d[L3 - 1 - i] *= i / F;
      }
    }
    s = { noise, room, hall, long, brown, crackle };
    sharedCache.set(ctx, s);
    return s;
  }
  function env(p, t, g, a, d) {
    a = Math.max(8e-4, a);
    d = Math.max(4e-3, d);
    p.setValueAtTime(0, t);
    p.linearRampToValueAtTime(g, t + a);
    p.exponentialRampToValueAtTime(Math.max(1e-4, g * 1e-3), t + a + d);
    p.linearRampToValueAtTime(0, t + a + d + 4e-3);
    return t + a + d + 6e-3;
  }
  function envHold(p, t, g, a, dur, r) {
    a = Math.max(2e-3, a);
    r = Math.max(0.02, Math.min(r, dur - a));
    p.setValueAtTime(0, t);
    p.linearRampToValueAtTime(g, t + a);
    p.setValueAtTime(g, t + dur - r);
    p.exponentialRampToValueAtTime(Math.max(1e-4, g * 1e-3), t + dur);
    p.linearRampToValueAtTime(0, t + dur + 5e-3);
    return t + dur + 8e-3;
  }
  function makeKit(ctx, dry, wet, t0, seed, defSend) {
    const rnd = mulberry32(seed);
    const { noise } = shared(ctx);
    const route = (node, send, pan) => {
      if (pan) {
        const p = ctx.createStereoPanner();
        p.pan.value = Math.max(-1, Math.min(1, pan));
        node.connect(p);
        node = p;
      }
      node.connect(dry);
      const s = send ?? defSend;
      if (s > 0) {
        const sg = ctx.createGain();
        sg.gain.value = s;
        node.connect(sg);
        sg.connect(wet);
      }
    };
    const kit = {
      ctx,
      t: t0,
      rnd,
      r: (a, b) => a + rnd() * (b - a),
      noise(o) {
        const t = t0 + (o.at ?? 0);
        const src = ctx.createBufferSource();
        src.buffer = noise;
        const f = ctx.createBiquadFilter();
        f.type = o.type ?? "bandpass";
        f.Q.value = o.q ?? 1;
        f.frequency.setValueAtTime(o.f, t);
        if (o.f2) f.frequency.exponentialRampToValueAtTime(o.f2, t + (o.a ?? 2e-3) + o.dur);
        const g = ctx.createGain();
        const end = env(g.gain, t, o.g, o.a ?? 2e-3, o.dur);
        src.connect(f);
        let last = f;
        if (o.am) {
          const amG = ctx.createGain();
          amG.gain.value = 0.5;
          const lfo = ctx.createOscillator();
          lfo.type = "square";
          lfo.frequency.value = o.am;
          const depth = ctx.createGain();
          depth.gain.value = 0.5;
          lfo.connect(depth);
          depth.connect(amG.gain);
          lfo.start(t);
          lfo.stop(end);
          f.connect(amG);
          last = amG;
        }
        last.connect(g);
        route(g, o.send, o.pan);
        const maxOff = Math.max(0, 1 - o.dur - 0.05);
        src.start(t, rnd() * maxOff);
        src.stop(end);
      },
      tone(o) {
        const t = t0 + (o.at ?? 0);
        const osc = ctx.createOscillator();
        osc.type = o.wave ?? "sine";
        osc.frequency.setValueAtTime(o.f, t);
        if (o.f2) osc.frequency.exponentialRampToValueAtTime(o.f2, t + (o.glide ?? o.dur));
        if (o.vib) {
          const lfo = ctx.createOscillator();
          lfo.frequency.value = o.vib;
          const depth = ctx.createGain();
          depth.gain.value = o.vibDepth ?? o.f * 0.02;
          lfo.connect(depth);
          depth.connect(osc.frequency);
          lfo.start(t);
          lfo.stop(t + (o.a ?? 3e-3) + o.dur + 0.02);
        }
        const g = ctx.createGain();
        const end = env(g.gain, t, o.g, o.a ?? 3e-3, o.dur);
        if (o.lp) {
          const f = ctx.createBiquadFilter();
          f.type = "lowpass";
          f.frequency.value = o.lp;
          f.Q.value = 0.5;
          osc.connect(f);
          f.connect(g);
        } else osc.connect(g);
        route(g, o.send, o.pan);
        osc.start(t);
        osc.stop(end);
      },
      metal(o) {
        const t = t0 + (o.at ?? 0);
        const ratios = o.ratios ?? [1, 2.76, 5.4, 8.93];
        const bus = ctx.createGain();
        bus.gain.value = o.g;
        ratios.forEach((r, i) => {
          const fr = o.f * r * (1 + (rnd() - 0.5) * 4e-3);
          if (fr > ctx.sampleRate * 0.45) return;
          const osc = ctx.createOscillator();
          osc.frequency.value = fr;
          const g = ctx.createGain();
          const end = env(g.gain, t, 1 / (1 + i * 0.8), 12e-4, o.dur / (1 + i * 0.6));
          osc.connect(g);
          g.connect(bus);
          osc.start(t);
          osc.stop(end);
        });
        route(bus, o.send, o.pan);
      },
      thunk(o) {
        const t = t0 + (o.at ?? 0);
        const osc = ctx.createOscillator();
        osc.frequency.setValueAtTime(o.f, t);
        osc.frequency.exponentialRampToValueAtTime(o.f2, t + o.dur * 0.6);
        const g = ctx.createGain();
        const end = env(g.gain, t, o.g, 2e-3, o.dur);
        osc.connect(g);
        route(g, o.send, o.pan);
        osc.start(t);
        osc.stop(end);
      },
      pad(o) {
        const t = t0 + (o.at ?? 0);
        const g = ctx.createGain();
        const end = envHold(g.gain, t, o.g, o.a ?? 0.05, o.dur, o.r ?? o.dur * 0.4);
        const f = ctx.createBiquadFilter();
        f.type = "lowpass";
        f.Q.value = o.q ?? 0.7;
        f.frequency.setValueAtTime(o.lp ?? 4e3, t);
        if (o.lp2) f.frequency.exponentialRampToValueAtTime(o.lp2, t + o.dur * 0.7);
        f.connect(g);
        let lfoDepth = null;
        if (o.vib) {
          const lfo = ctx.createOscillator();
          lfo.frequency.value = o.vib;
          lfoDepth = ctx.createGain();
          lfoDepth.gain.value = o.vibDepth ?? 8;
          lfo.connect(lfoDepth);
          lfo.start(t);
          lfo.stop(end);
        }
        const det = o.detune ?? 7;
        const per = 1 / Math.sqrt(o.freqs.length * 2);
        for (const fr of o.freqs) for (const sgn of [-1, 1]) {
          const osc = ctx.createOscillator();
          osc.type = o.wave ?? "sawtooth";
          osc.frequency.value = fr;
          osc.detune.value = sgn * det + (rnd() - 0.5) * 2;
          if (lfoDepth) lfoDepth.connect(osc.detune);
          const og = ctx.createGain();
          og.gain.value = per;
          osc.connect(og);
          og.connect(f);
          osc.start(t);
          osc.stop(end);
        }
        route(g, o.send, o.pan);
      },
      layer(o) {
        const t = t0 + (o.at ?? 0);
        const sh = shared(ctx);
        const src = ctx.createBufferSource();
        src.buffer = o.src === "brown" ? sh.brown : o.src === "crackle" ? sh.crackle : sh.long;
        src.loop = true;
        if (o.rate) {
          src.playbackRate.setValueAtTime(o.rate[0][1], t + o.rate[0][0]);
          for (const [tt, v] of o.rate.slice(1)) src.playbackRate.linearRampToValueAtTime(v, t + tt);
        }
        const f = ctx.createBiquadFilter();
        f.type = o.type ?? "lowpass";
        f.Q.value = o.q ?? 0.7;
        f.frequency.setValueAtTime(o.f[0][1], t + o.f[0][0]);
        for (const [tt, v] of o.f.slice(1)) f.frequency.exponentialRampToValueAtTime(v, t + tt);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0, t);
        for (const [tt, v] of o.g) g.gain.linearRampToValueAtTime(v, t + Math.max(tt, 1e-3));
        const end = t + o.g[o.g.length - 1][0];
        g.gain.setValueAtTime(0, end + 1e-3);
        src.connect(f);
        f.connect(g);
        let out = g;
        if (o.drive) {
          const ws = ctx.createWaveShaper();
          const n = 1024, curve = new Float32Array(n), k = o.drive, norm = Math.tanh(k);
          for (let i = 0; i < n; i++) {
            const x = i / (n - 1) * 2 - 1;
            curve[i] = Math.tanh(k * x) / norm;
          }
          ws.curve = curve;
          ws.oversample = "2x";
          g.connect(ws);
          out = ws;
        }
        route(out, o.send, o.pan);
        src.start(t, rnd() * 2.9);
        src.stop(end + 0.02);
      },
      click(o) {
        kit.noise({ at: o.at, dur: o.dur ?? 7e-3, f: o.f, q: o.q ?? 2, g: o.g, a: 8e-4, send: o.send, pan: o.pan });
      }
    };
    return kit;
  }
  var ROAR = { D: { g: 1.05, sub: 1.2, crackle: 0.5, drive: 3, bright: 3400 } };
  function ignite(k, st) {
    [0, 0.06, 0.13, 0.19, 0.3].forEach((at, i) => {
      k.click({ at: at + k.r(0, 0.02), f: k.r(900, 2600), q: 0.8, g: 0.5 + i * 0.08, dur: 0.012, pan: k.r(-0.4, 0.4) });
      k.thunk({ at, f: k.r(160, 240), f2: 70, dur: 0.07, g: 0.35 + i * 0.08 });
    });
    k.layer({ src: "crackle", type: "bandpass", q: 0.6, f: [[0, 2500], [0.6, 1800]], g: [[0, 0], [0.08, 0.5], [0.5, 0.7], [0.9, 0]], pan: -0.3 });
    k.layer({ src: "crackle", type: "bandpass", q: 0.6, f: [[0, 2200], [0.6, 1600]], g: [[0, 0], [0.1, 0.45], [0.5, 0.65], [0.9, 0]], pan: 0.3 });
    k.layer({ src: "white", type: "lowpass", q: 1, f: [[0, 300], [0.35, 1800], [0.9, 1200]], g: [[0, 0], [0.25, 0.3], [0.6, 0.35], [0.95, 0]], drive: st.drive });
    k.layer({ src: "brown", type: "lowpass", f: [[0, 120], [0.8, 200]], g: [[0, 0], [0.3, 0.35 * st.sub], [0.65, 0.5 * st.sub], [1, 0]] });
    k.thunk({ at: 0.32, f: 70, f2: 35, dur: 0.6, g: 0.5 * st.sub });
    if (st.synth) k.pad({ freqs: [33, 33.4], dur: 0.95, g: 0.35, a: 0.4, r: 0.3, wave: "sawtooth", lp: 200, lp2: 500 });
  }
  function launch(k, st) {
    const G = st.g;
    const env2 = [[0, 0], [0.15, 0.3 * G], [0.7, 0.6 * G], [1.2, 0.95 * G], [1.4, 1 * G], [1.8, 0.55 * G], [2.8, 0.2 * G], [4, 0.05 * G], [4.4, 0]];
    const lpCurve = [[0, 1800], [0.9, st.bright], [1.4, st.bright * 0.8], [2, 900], [3, 400], [4.4, 180]];
    const rate = [[0, 1], [1.4, 1], [3.5, 0.7]];
    k.layer({ src: "white", type: "lowpass", q: 0.8, f: lpCurve, g: env2.map(([t, v]) => [t, v * 0.55]), rate, drive: st.drive, pan: -0.45 });
    k.layer({ src: "white", type: "lowpass", q: 0.8, f: lpCurve, g: env2.map(([t, v]) => [t, v * 0.55]), rate, drive: st.drive, pan: 0.45 });
    k.layer({ src: "brown", type: "lowpass", q: 1.2, f: [[0, 400], [1.4, 700], [2.6, 250], [4.4, 120]], g: env2.map(([t, v]) => [t, v * 0.9]), rate, drive: st.drive * 0.8 });
    k.layer({ src: "brown", type: "lowpass", q: 0.7, f: [[0, 90], [3.6, 60]], g: [[0, 0], [0.3, 0.45 * st.sub], [1.4, 0.95 * st.sub], [2.2, 0.45 * st.sub], [3.6, 0]] });
    k.pad({ freqs: [34], dur: 2.8, g: 0.35 * st.sub, a: 0.4, r: 1.4, wave: "sine" });
    if (st.crackle > 0) {
      for (const pan of [-0.5, 0.5]) {
        k.layer({ src: "crackle", type: "highpass", q: 0.5, f: [[0, 700], [1.4, 900], [2.2, 300]], g: [[0, 0], [0.3, 0.35 * st.crackle], [1.3, 0.9 * st.crackle], [2, 0.2 * st.crackle], [2.6, 0]], rate, pan });
      }
    }
    if (st.synth) {
      k.pad({ freqs: [41.2, 41.7, 82.4], dur: 3.4, g: 0.5, a: 0.3, r: 1.8, wave: "sawtooth", lp: 300, lp2: 2200, q: 6, detune: 18 });
      k.tone({ f: 110, f2: 330, glide: 1.4, dur: 2.2, wave: "sawtooth", lp: 1400, g: 0.25, a: 0.3 });
      k.tone({ f: 111, f2: 333, glide: 1.4, dur: 2.2, wave: "square", lp: 1100, g: 0.15, a: 0.3 });
    }
  }
  function zip(k, st, thunder = 1) {
    k.layer({ src: "white", type: "bandpass", q: 1.5, f: [[0, 3500], [0.5, 700]], g: [[0, 0], [0.08, 0.35], [0.6, 0]], pan: 0.2 });
    k.layer({ src: "brown", type: "lowpass", q: 0.9, f: [[0, 260], [1.5, 140], [3.2, 70]], g: [[0, 0], [0.5, 0.5 * thunder], [1.2, 0.35 * thunder], [1.8, 0.3 * thunder], [2.7, 0]], drive: st.drive * 0.6 });
    [0.6, 1.3, 1.9].forEach((at, i) => k.noise({ at, dur: 0.8, f: 160 - i * 25, type: "lowpass", q: 1, g: 0.35 * thunder / (i + 1), a: 0.25, pan: i % 2 ? 0.4 : -0.4 }));
  }
  function smoke(k, g = 1) {
    k.layer({ src: "white", type: "bandpass", q: 0.7, f: [[0, 900], [2, 1400], [4.5, 2200]], g: [[0, 0], [0.8, 0.22 * g], [2.8, 0.18 * g], [4.5, 0]], pan: -0.3 });
    k.layer({ src: "white", type: "bandpass", q: 0.7, f: [[0, 1100], [2, 1700], [4.5, 2600]], g: [[0, 0], [1, 0.2 * g], [2.8, 0.16 * g], [4.5, 0]], pan: 0.3 });
  }
  function glint(k, notes, o = {}) {
    notes.forEach((m, i) => {
      const u = i / Math.max(1, notes.length - 1);
      k.metal({ at: 0.02 + u * 0.7, f: mtof(m), ratios: o.ratios ?? [1, 4], dur: o.dur ?? 0.7, g: (o.g ?? 0.12) * (1 - u * 0.3), pan: -0.8 + 1.6 * u });
    });
    k.noise({ at: 0.05, dur: 0.6, f: 7e3, f2: 11e3, type: "bandpass", q: 1.5, g: 0.05, a: 0.25 });
  }
  var mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
  var INTRO_STINGERS = {
    D: {
      send: 0.4,
      cues: {
        ignite: (k) => ignite(k, ROAR.D),
        launch: (k) => launch(k, ROAR.D),
        zip: (k) => zip(k, ROAR.D, 1.2),
        reveal: (k) => {
          smoke(k, 0.9);
          k.pad({ at: 0.2, freqs: [26, 33, 38].map(mtof), dur: 2.7, g: 0.5, a: 1.8, r: 0.2, wave: "sawtooth", lp: 160, lp2: 520, q: 2, detune: 12 });
          [86, 87].forEach((m, i) => k.tone({ at: 0.8 + i * 0.4, f: mtof(m), dur: 1.8, wave: "sine", g: 0.035, a: 1, vib: 0.6 + i * 0.3, vibDepth: 5 }));
          k.noise({ at: 2.2, dur: 0.6, f: 300, f2: 2500, type: "bandpass", q: 1, g: 0.18, a: 0.55 });
        },
        clear: (k) => {
          k.thunk({ f: 60, f2: 32, dur: 1, g: 0.9 });
          k.noise({ dur: 0.12, f: 1500, type: "lowpass", g: 0.5 });
          k.metal({ f: 140, ratios: [1, 2.76, 5.4, 8.93, 13.3], dur: 2.2, g: 0.45, send: 0.55 });
          k.metal({ at: 0.01, f: 410, ratios: [1, 2.32, 4.25], dur: 1.2, g: 0.15 });
          k.pad({ freqs: [26, 38].map(mtof), dur: 2.3, g: 0.35, a: 0.05, r: 2, wave: "sawtooth", lp: 400, lp2: 140, detune: 10 });
          glint(k, [88, 91, 95, 98], { g: 0.06, ratios: [1, 2.76, 5.4], dur: 0.5 });
        },
        end: () => {
        }
      }
    }
  };
  var INTRO_TRIMS = { D: 0.1726 };
  function renderIntroCue(ctx, dest, cue, variant, when = ctx.currentTime, seed = Math.random() * 2 ** 31 | 0) {
    const st = INTRO_STINGERS[variant];
    if (!st || !st.cues[cue]) return;
    const trim = ctx.createGain();
    trim.gain.value = (INTRO_TRIMS[variant] ?? 1) * Math.pow(10, (st.level?.[cue] ?? 0) / 20);
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 22;
    trim.connect(hp);
    hp.connect(dest);
    const conv = ctx.createConvolver();
    conv.normalize = false;
    conv.buffer = shared(ctx).hall;
    conv.connect(trim);
    st.cues[cue](makeKit(ctx, trim, conv, when, seed, st.send));
  }

  // Plays the cues at the game's own volume, on a sound context that is closed again when the intro is over.
  var sfx = {
    ctx: null, bus: null,
    unlock() {
      if (!this.ctx) {
        const AC = globalThis.AudioContext ?? globalThis.webkitAudioContext;
        if (!AC) return;
        this.ctx = new AC({ latencyHint: "interactive" });
        this.bus = this.ctx.createGain();
        this.bus.gain.value = volume;
        this.bus.connect(this.ctx.destination);
        shared(this.ctx);
      }
      if (this.ctx.state === "suspended") void this.ctx.resume();
    },
    // Only where sound is allowed without a click: the desktop game, or a page that has been clicked before.
    tryAutoUnlock() {
      const nav = globalThis.navigator;
      if (/Electron\//.test(nav?.userAgent ?? "") || nav?.userActivation?.hasBeenActive) this.unlock();
    },
    introCue(name) {
      const c = this.ctx;
      if (!c || !this.bus || volume <= 0) return;
      if (c.state !== "running") { void c.resume(); return; }
      renderIntroCue(c, this.bus, name, "D", c.currentTime + 5e-3);
    },
    stopIntro(fade = 0.12) {
      const c = this.ctx;
      if (!c || !this.bus) return;
      const now = c.currentTime;
      this.bus.gain.setValueAtTime(this.bus.gain.value, now);
      this.bus.gain.linearRampToValueAtTime(0, now + fade);
    },
    close(after) {
      const c = this.ctx;
      this.ctx = this.bus = null;
      if (c) setTimeout(() => { try { void c.close(); } catch { } }, after);
    }
  };
  // The word STUDIOS as outlines (from the Oswald typeface, SIL Open Font License), so it looks right without a download.
  var UPM = 1000, CAP = 0.81, GLYPHS = {
    S: [0.494, "M265 -11Q192 -11 143 18Q94 46 69 101Q44 156 41 236L168 261Q170 214 180 178Q189 142 208 122Q228 103 260 103Q296 103 311 124Q326 146 326 179Q326 232 302 266Q278 300 238 334L136 424Q93 461 68 506Q42 552 42 619Q42 715 98 767Q154 819 251 819Q308 819 346 802Q384 784 406 753Q429 722 440 682Q451 643 454 599L328 577Q326 615 320 645Q313 675 296 692Q280 709 248 709Q215 709 198 688Q180 666 180 634Q180 593 197 566Q214 540 246 512L347 423Q397 381 432 324Q468 268 468 188Q468 130 442 85Q417 40 372 14Q326 -11 265 -11Z"],
    T: [0.43, "M142 0V701H13V810H417V701H290V0Z"],
    U: [0.566, "M283 -11Q193 -11 143 22Q93 55 74 116Q55 177 55 262V810H199V245Q199 207 204 174Q209 140 228 120Q246 99 283 99Q322 99 340 120Q357 140 362 174Q368 207 368 245V810H511V262Q511 177 492 116Q473 55 424 22Q374 -11 283 -11Z"],
    D: [0.557, "M61 0V810H252Q351 810 406 783Q462 756 486 700Q509 644 509 558V262Q509 174 486 116Q462 57 408 28Q353 0 258 0ZM209 103H254Q305 103 327 121Q349 139 354 174Q359 208 359 258V568Q359 617 352 647Q345 677 323 691Q301 705 252 705H209Z"],
    I: [0.275, "M65 0V810H211V0Z"],
    O: [0.563, "M281 -11Q195 -11 144 21Q93 53 71 113Q49 173 49 255V558Q49 640 71 698Q93 757 144 788Q195 819 281 819Q369 819 420 788Q470 757 492 698Q515 640 515 558V254Q515 173 492 114Q470 54 420 22Q369 -11 281 -11ZM281 98Q318 98 336 114Q353 130 359 158Q365 186 365 219V592Q365 626 359 653Q353 680 336 696Q318 711 281 711Q246 711 228 696Q210 680 204 653Q198 626 198 592V219Q198 186 204 158Q209 130 227 114Q245 98 281 98Z"]
  };
  var INTRO_TIMELINE = [
    { cue: "ignite", t: 0.25, what: "engine lights on the pad; exhaust billows out from the base" },
    { cue: "launch", t: 0.9, what: "lift-off; rocket climbs straight up, accelerating, through its own smoke" },
    { cue: "zip", t: 2.3, what: "rocket leaves the top of the frame; smoke cloud fills the middle" },
    { cue: "reveal", t: 2.7, what: "smoke starts to thin; the wordmark begins to show through" },
    { cue: "clear", t: 5.5, what: "logo fully clear; a few wisps drift; hold" },
    { cue: "end", t: 7.9, what: "faded to black, hand over to the menu" }
  ];
  var INTRO_TIMELINE_REDUCED = [
    { cue: "reveal", t: 0.3, what: "logo fades up" },
    { cue: "clear", t: 1.5, what: "logo fully up; hold" },
    { cue: "end", t: 4.6, what: "faded out, hand over to the menu" }
  ];
  var cueListeners = new Set();
  function onCue(fn) {
    cueListeners.add(fn);
    return () => cueListeners.delete(fn);
  }
  var params = () => new URLSearchParams(location.search);
  var END_T = 7.9;
  var FADE_OUT_T = 7.3;
  var R_END_T = 4.6;
  var R_FADE_T = 4;
  var T_IGNITE = 0.25;
  var T_LIFT = 0.9;
  var T_GONE = 2.3;
  var ALIEN = "#8bf26c";
  var INK = "#140b33";
  var SMOKE_SCALE = 0.25;
  var smooth = (a, b, x) => {
    const u = clamp((x - a) / (b - a), 0, 1);
    return u * u * (3 - 2 * u);
  };
  var deg = (d) => d * Math.PI / 180;
  var poly = (c, pts) => {
    c.moveTo(pts[0], pts[1]);
    for (let i = 2; i < pts.length; i += 2) c.lineTo(pts[i], pts[i + 1]);
    c.closePath();
  };
  var LETTERS = {
    A: { w: 0.94, fill: (c) => {
      poly(c, [0, 1, 0.35, 0, 0.59, 0, 0.94, 1, 0.7, 1, 0.47, 0.3, 0.24, 1]);
      c.rect(0.27, 0.62, 0.4, 0.17);
    } },
    R: {
      w: 0.86,
      fill: (c) => {
        c.rect(0, 0, 0.22, 1);
        c.moveTo(0.1, 0);
        c.lineTo(0.5, 0);
        c.arc(0.5, 0.31, 0.31, deg(-90), deg(90));
        c.lineTo(0.1, 0.62);
        c.closePath();
        poly(c, [0.36, 0.56, 0.61, 0.56, 0.88, 1, 0.62, 1]);
      },
      cut: (c) => {
        c.moveTo(0.22, 0.2);
        c.lineTo(0.49, 0.2);
        c.arc(0.49, 0.31, 0.11, deg(-90), deg(90));
        c.lineTo(0.22, 0.42);
        c.closePath();
      }
    },
    D: {
      w: 0.92,
      fill: (c) => {
        c.moveTo(0, 0);
        c.lineTo(0.42, 0);
        c.arc(0.42, 0.5, 0.5, deg(-90), deg(90));
        c.lineTo(0, 1);
        c.closePath();
      },
      cut: (c) => {
        c.moveTo(0.22, 0.2);
        c.lineTo(0.42, 0.2);
        c.arc(0.42, 0.5, 0.3, deg(-90), deg(90));
        c.lineTo(0.22, 0.8);
        c.closePath();
      }
    },
    Z: { w: 0.84, fill: (c) => poly(c, [0.02, 0, 0.84, 0, 0.84, 0.19, 0.31, 0.81, 0.84, 0.81, 0.84, 1, 0, 1, 0, 0.81, 0.53, 0.19, 0.02, 0.19]) }
  };
  var WORD = "ARDZA";
  var TRACK = 0.11;
  var WORD_UNITS = [...WORD].reduce((s, ch) => s + LETTERS[ch].w, 0) + TRACK * (WORD.length - 1);
  function makeClouds(seed, size = 192) {
    const r = new RNG(seed);
    const G = 33, grid = Array.from({ length: G * G }, () => r.next());
    const val = (x, y) => {
      const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
      const sx = xf * xf * (3 - 2 * xf), sy = yf * yf * (3 - 2 * yf);
      const g = (i, j) => grid[(j % G + G) % G * G + (i % G + G) % G];
      return lerp(lerp(g(xi, yi), g(xi + 1, yi), sx), lerp(g(xi, yi + 1), g(xi + 1, yi + 1), sx), sy);
    };
    const mk = (lit, dark) => {
      const c = document.createElement("canvas");
      c.width = c.height = size;
      const x = c.getContext("2d");
      const img = x.createImageData(size, size);
      for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
        const u = i / size, v = j / size;
        let n = 0, amp = 0.5, f = 3;
        for (let o = 0; o < 5; o++) {
          n += amp * val(u * f + o * 7.3, v * f + o * 3.1);
          amp *= 0.5;
          f *= 2;
        }
        const dx = u - 0.5, dy = v - 0.5, d = Math.sqrt(dx * dx + dy * dy) * 2;
        const fall = Math.pow(clamp(1 - d, 0, 1), 1.4);
        const a = clamp((n - 0.28) * 1.9, 0, 1) * fall;
        const light = clamp(0.55 + (n - 0.5) * 1.1 - dy * 0.6, 0, 1);
        const k = (j * size + i) * 4;
        img.data[k] = lerp(dark[0], lit[0], light);
        img.data[k + 1] = lerp(dark[1], lit[1], light);
        img.data[k + 2] = lerp(dark[2], lit[2], light);
        img.data[k + 3] = Math.round(a * 255);
      }
      x.putImageData(img, 0, 0);
      return c;
    };
    return { cool: mk([232, 234, 244], [104, 110, 146]), warm: mk([255, 222, 168], [196, 96, 64]) };
  }
  function makeSprite(r, g, b, core = 0.6) {
    const c = document.createElement("canvas");
    c.width = c.height = 128;
    const x = c.getContext("2d");
    const gr = x.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, `rgba(${r},${g},${b},1)`);
    gr.addColorStop(0.45, `rgba(${r},${g},${b},${core})`);
    gr.addColorStop(1, `rgba(${r},${g},${b},0)`);
    x.fillStyle = gr;
    x.fillRect(0, 0, 128, 128);
    return c;
  }
  function playStudioIntro(host) {
    const q = params();
    const reduced = q.has("reducedintro") || (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false);
    const capture = q.has("introcapture");
    const timeline = reduced ? INTRO_TIMELINE_REDUCED : INTRO_TIMELINE;
    const endT = reduced ? R_END_T : END_T;
    sfx.tryAutoUnlock();
    const offSound = onCue((c, info) => {
      if (info.skipped) return sfx.stopIntro();
      if (info.reduced && c !== "clear") return;
      sfx.introCue(c);
    });
    const wrap = document.createElement("div");
    wrap.className = "ardza-intro";
    wrap.style.cssText = "position:fixed;inset:0;z-index:500;background:#000;cursor:none;opacity:1;transition:opacity .4s ease";
    const canvas = document.createElement("canvas");
    canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;display:block";
    wrap.appendChild(canvas);
    host.appendChild(wrap);
    const ctx = canvas.getContext("2d");
    const smokeCv = document.createElement("canvas");
    const sctx = smokeCv.getContext("2d");
    const rng = new RNG(666922);
    const R = () => rng.next();
    const sprSpark = makeSprite(255, 150, 60);
    const CLOUD_N = 5;
    const clouds = Array.from({ length: CLOUD_N }, (_, i) => makeClouds(101 + i * 17));
    let w = 0, h = 0, dpr = 1, H = 0, cx = 0, cy = 0, L = 0, padX = 0, horizonY = 0, planetR = 0;
    let sky = null, vignette = null;
    let logo = null, logoMask = null;
    let logoBox = { x: 0, y: 0, w: 0, h: 0 };
    let stars = [];
    const groundY = (x) => horizonY + planetR - Math.sqrt(Math.max(0, planetR * planetR - (x - w / 2) ** 2));
    const horizonShift = (_t) => 0;
    function layout() {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = Math.max(320, window.innerWidth);
      h = Math.max(200, window.innerHeight);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      smokeCv.width = Math.max(64, Math.round(w * SMOKE_SCALE));
      smokeCv.height = Math.max(36, Math.round(h * SMOKE_SCALE));
      H = Math.min(w * 0.5 / WORD_UNITS, h * 0.19);
      cx = w / 2;
      cy = h * 0.42;
      L = 0.13 * h;
      horizonY = h * 0.9;
      planetR = Math.max(w, h) * 1.6;
      padX = cx;
      const area = w * h / (1920 * 1080);
      const srng = new RNG(77);
      stars = [220, 110, 34].map((n, layer) => Array.from({ length: Math.round(n * area) }, () => {
        const warm = srng.next() < 0.18;
        return {
          x: srng.next(),
          y: srng.next() * 0.95,
          r: (0.5 + srng.next() * 0.8) * (1 + layer * 0.55),
          ph: srng.next() * 6.28,
          f: 0.6 + srng.next() * 2.2,
          c: warm ? "255,226,190" : srng.next() < 0.3 ? "190,210,255" : "235,240,255"
        };
      }));
      buildBackdrops();
      buildLogo();
    }
    function offscreen() {
      const c = document.createElement("canvas");
      c.width = canvas.width;
      c.height = canvas.height;
      const x = c.getContext("2d");
      x.setTransform(dpr, 0, 0, dpr, 0, 0);
      return [c, x];
    }
    function buildBackdrops() {
      let [c, x] = offscreen();
      const g = x.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, "#03040c");
      g.addColorStop(0.55, "#08102b");
      g.addColorStop(1, "#141c4a");
      x.fillStyle = g;
      x.fillRect(0, 0, w, h);
      const blob = (bx, by, r, col, a) => {
        const rg = x.createRadialGradient(bx, by, 0, bx, by, r);
        rg.addColorStop(0, `rgba(${col},${a})`);
        rg.addColorStop(1, `rgba(${col},0)`);
        x.fillStyle = rg;
        x.fillRect(0, 0, w, h);
      };
      blob(w * 0.82, h * 0.2, h * 0.6, "92,40,150", 0.2);
      blob(w * 0.7, h * 0.1, h * 0.35, "200,70,140", 0.07);
      blob(w * 0.14, h * 0.6, h * 0.55, "20,110,140", 0.14);
      blob(w * 0.5, h * 0.95, h * 0.5, "70,90,220", 0.18);
      const pcx = w / 2, pcy = horizonY + planetR;
      x.save();
      x.beginPath();
      x.arc(pcx, pcy, planetR, 0, Math.PI * 2);
      x.clip();
      const pg = x.createLinearGradient(0, horizonY - 10, 0, h);
      pg.addColorStop(0, "#2a2c5a");
      pg.addColorStop(0.18, "#17183a");
      pg.addColorStop(1, "#07071a");
      x.fillStyle = pg;
      x.fillRect(0, horizonY - 40, w, h);
      const crng = new RNG(9);
      for (let i = 0; i < 26; i++) {
        const kx = crng.next() * w, ky = groundY(kx) + 6 + crng.next() * (h - horizonY) * 0.9;
        const kr = (4 + crng.next() * 22) * (h / 1080) * (0.5 + (ky - horizonY) / (h - horizonY + 1));
        x.fillStyle = "rgba(5,5,20,.45)";
        x.beginPath();
        x.ellipse(kx, ky, kr, kr * 0.32, 0, 0, Math.PI * 2);
        x.fill();
        x.strokeStyle = "rgba(120,130,220,.12)";
        x.lineWidth = 1;
        x.beginPath();
        x.ellipse(kx, ky + kr * 0.05, kr, kr * 0.32, 0, 0.1, Math.PI - 0.1);
        x.stroke();
      }
      x.restore();
      x.save();
      x.globalCompositeOperation = "lighter";
      for (const [lw, a] of [[14, 0.05], [6, 0.12], [2, 0.5]]) {
        x.strokeStyle = `rgba(120,140,255,${a})`;
        x.lineWidth = lw * (h / 1080);
        x.beginPath();
        x.arc(pcx, pcy, planetR, Math.PI * 1.1, Math.PI * 1.9);
        x.stroke();
      }
      x.restore();
      sky = c;
      [c, x] = offscreen();
      const vg = x.createRadialGradient(w / 2, h * 0.46, Math.min(w, h) * 0.35, w / 2, h * 0.46, Math.hypot(w, h) * 0.62);
      vg.addColorStop(0, "rgba(0,0,0,0)");
      vg.addColorStop(1, "rgba(0,0,6,.6)");
      x.fillStyle = vg;
      x.fillRect(0, 0, w, h);
      vignette = c;
    }
    function buildLogo() {
      const pad = 0.5 * H;
      const studSize = 0.2 * H;
      const bw = WORD_UNITS * H + pad * 2, bh = H * 1.75 + pad * 2;
      logoBox = { x: cx - bw / 2, y: cy - H / 2 - pad, w: bw, h: bh };
      const mk = () => {
        const c2 = document.createElement("canvas");
        c2.width = Math.ceil(bw * dpr);
        c2.height = Math.ceil(bh * dpr);
        const x2 = c2.getContext("2d");
        x2.setTransform(dpr, 0, 0, dpr, 0, 0);
        return [c2, x2];
      };
      const letterPath = (x2, which) => {
        let ox = pad;
        x2.beginPath();
        for (const ch of WORD) {
          const Lr = LETTERS[ch];
          x2.save();
          x2.translate(ox, pad);
          x2.scale(H, H);
          if (which === "fill") Lr.fill(x2);
          else Lr.cut?.(x2);
          x2.restore();
          ox += (Lr.w + TRACK) * H;
        }
      };
      const drawLetters = (x2, style) => {
        x2.save();
        letterPath(x2, "fill");
        x2.fillStyle = style;
        x2.fill();
        x2.globalCompositeOperation = "destination-out";
        letterPath(x2, "cut");
        x2.fill();
        x2.restore();
      };
      const [mc, mx] = mk();
      drawLetters(mx, "#fff");
      const [lc, lx] = mk();
      const grad = lx.createLinearGradient(0, pad, 0, pad + H);
      grad.addColorStop(0, "#fff7e6");
      grad.addColorStop(0.46, "#ffd88c");
      grad.addColorStop(0.5, "#f4a24a");
      grad.addColorStop(1, "#d4582a");
      drawLetters(lx, grad);
      const [hc, hx] = mk();
      hx.drawImage(mc, 0, 0, bw, bh);
      hx.globalCompositeOperation = "destination-out";
      hx.drawImage(mc, 0, 0.022 * H, bw, bh);
      const [dc, dx] = mk();
      dx.drawImage(mc, 0, 0, bw, bh);
      dx.globalCompositeOperation = "destination-out";
      dx.drawImage(mc, 0, -0.03 * H, bw, bh);
      dx.globalCompositeOperation = "source-in";
      dx.fillStyle = "rgba(90,24,24,.55)";
      dx.fillRect(0, 0, bw, bh);
      const [c, x] = mk();
      x.save();
      x.filter = `blur(${0.12 * H}px)`;
      x.globalAlpha = 0.55;
      x.drawImage(lc, 0, 0, bw, bh);
      x.restore();
      x.save();
      x.filter = `blur(${0.35 * H}px)`;
      x.globalAlpha = 0.35;
      x.drawImage(lc, 0, 0, bw, bh);
      x.restore();
      const [sc, sxx] = mk();
      sxx.drawImage(mc, 0.025 * H, 0.055 * H, bw, bh);
      sxx.globalCompositeOperation = "source-in";
      sxx.fillStyle = "#0b0620";
      sxx.fillRect(0, 0, bw, bh);
      x.globalAlpha = 0.75;
      x.drawImage(sc, 0, 0, bw, bh);
      x.globalAlpha = 1;
      x.drawImage(lc, 0, 0, bw, bh);
      x.drawImage(dc, 0, 0, bw, bh);
      x.globalAlpha = 0.85;
      x.drawImage(hc, 0, 0, bw, bh);
      x.globalAlpha = 1;
      const sy = pad + H + 0.42 * H;
      const text = "STUDIOS", track = studSize * 0.75;
      const ws = [...text].map((ch) => GLYPHS[ch][0] * studSize);
      const total = ws.reduce((a, b) => a + b, 0) + track * (text.length - 1);
      let tx = bw / 2 - total / 2;
      x.fillStyle = "#d9dcef";
      x.shadowColor = "rgba(255,170,90,.35)";
      x.shadowBlur = 0.08 * H * dpr;
      [...text].forEach((ch, i) => {
        x.save();
        x.translate(tx, sy + CAP / 2 * studSize);
        x.scale(studSize / UPM, -studSize / UPM);
        x.fill(new Path2D(GLYPHS[ch][1]));
        x.restore();
        tx += ws[i] + track;
      });
      x.shadowBlur = 0;
      const rl = 0.7 * H, gap = 0.32 * H;
      const lg = (x0, x1) => {
        const g2 = x.createLinearGradient(x0, 0, x1, 0);
        g2.addColorStop(0, "rgba(255,200,130,0)");
        g2.addColorStop(1, "rgba(255,200,130,.75)");
        return g2;
      };
      x.lineWidth = Math.max(1.2, 0.012 * H);
      x.strokeStyle = lg(bw / 2 - total / 2 - gap - rl, bw / 2 - total / 2 - gap);
      x.beginPath();
      x.moveTo(bw / 2 - total / 2 - gap - rl, sy);
      x.lineTo(bw / 2 - total / 2 - gap, sy);
      x.stroke();
      x.strokeStyle = lg(bw / 2 + total / 2 + gap + rl, bw / 2 + total / 2 + gap);
      x.beginPath();
      x.moveTo(bw / 2 + total / 2 + gap, sy);
      x.lineTo(bw / 2 + total / 2 + gap + rl, sy);
      x.stroke();
      logo = c;
      logoMask = mc;
    }
    function drawRocket(x, y, ang, sx, sy, flame, tt) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(ang);
      ctx.scale(L * sx, L * sy);
      const ol = 0.022;
      if (flame > 0) {
        const fl = (0.32 + 0.28 * flame) * (0.82 + 0.12 * Math.sin(tt * 53) + 0.1 * Math.sin(tt * 91 + 1.3)), wd = 0.08;
        const tear = (len, wid, col) => {
          ctx.fillStyle = col;
          ctx.beginPath();
          ctx.moveTo(-0.44, -wid);
          ctx.quadraticCurveTo(-0.44 - len * 0.45, -wid * 1.5, -0.44 - len, 0);
          ctx.quadraticCurveTo(-0.44 - len * 0.45, wid * 1.5, -0.44, wid);
          ctx.closePath();
          ctx.fill();
        };
        tear(fl, wd * 1.25, "rgba(255,84,46,.9)");
        tear(fl * 0.72, wd * 0.95, "rgba(255,168,60,.95)");
        tear(fl * 0.4, wd * 0.6, "rgba(255,250,222,1)");
      }
      ctx.lineJoin = "round";
      ctx.strokeStyle = INK;
      ctx.lineWidth = ol;
      const fin = (s) => {
        ctx.beginPath();
        ctx.moveTo(-0.06, -0.155 * s);
        ctx.lineTo(-0.34, -0.34 * s);
        ctx.quadraticCurveTo(-0.45, -0.37 * s, -0.43, -0.27 * s);
        ctx.lineTo(-0.38, -0.115 * s);
        ctx.closePath();
        const fg = ctx.createLinearGradient(0, -0.1 * s, 0, -0.36 * s);
        fg.addColorStop(0, "#ff4f5e");
        fg.addColorStop(1, "#a8102c");
        ctx.fillStyle = fg;
        ctx.fill();
        ctx.stroke();
      };
      fin(1);
      fin(-1);
      ctx.fillStyle = "#4a4f72";
      ctx.beginPath();
      ctx.moveTo(-0.37, -0.075);
      ctx.lineTo(-0.455, -0.1);
      ctx.lineTo(-0.455, 0.1);
      ctx.lineTo(-0.37, 0.075);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      const body = new Path2D();
      body.moveTo(0.52, 0);
      body.bezierCurveTo(0.4, -0.13, 0.16, -0.185, -0.1, -0.175);
      body.lineTo(-0.38, -0.125);
      body.lineTo(-0.38, 0.125);
      body.lineTo(-0.1, 0.175);
      body.bezierCurveTo(0.16, 0.185, 0.4, 0.13, 0.52, 0);
      body.closePath();
      const bg = ctx.createLinearGradient(0, -0.18, 0, 0.18);
      bg.addColorStop(0, "#fffaf0");
      bg.addColorStop(0.38, "#efe5d4");
      bg.addColorStop(1, "#a79bbb");
      ctx.fillStyle = bg;
      ctx.fill(body);
      ctx.save();
      ctx.clip(body);
      const ng = ctx.createLinearGradient(0, -0.18, 0, 0.18);
      ng.addColorStop(0, "#ff7a7f");
      ng.addColorStop(0.45, "#e8344a");
      ng.addColorStop(1, "#8e0f28");
      ctx.fillStyle = ng;
      ctx.beginPath();
      ctx.moveTo(0.27, -0.3);
      ctx.quadraticCurveTo(0.24, 0, 0.27, 0.3);
      ctx.lineTo(0.6, 0.3);
      ctx.lineTo(0.6, -0.3);
      ctx.fill();
      ctx.fillRect(-0.31, -0.3, 0.06, 0.6);
      ctx.strokeStyle = "rgba(255,255,255,.55)";
      ctx.lineWidth = 0.022;
      ctx.beginPath();
      ctx.moveTo(-0.33, -0.095);
      ctx.quadraticCurveTo(0.05, -0.16, 0.36, -0.1);
      ctx.stroke();
      ctx.restore();
      ctx.strokeStyle = INK;
      ctx.lineWidth = ol;
      ctx.stroke(body);
      ctx.fillStyle = "#b8183a";
      ctx.beginPath();
      ctx.moveTo(-0.14, -0.022);
      ctx.lineTo(-0.46, -0.03);
      ctx.lineTo(-0.46, 0.03);
      ctx.lineTo(-0.14, 0.022);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#8a8fb2";
      ctx.beginPath();
      ctx.arc(0.09, 0, 0.088, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      const gl = ctx.createRadialGradient(0.07, -0.025, 5e-3, 0.09, 0, 0.07);
      gl.addColorStop(0, "#b8f4ff");
      gl.addColorStop(1, "#1f4f95");
      ctx.fillStyle = gl;
      ctx.beginPath();
      ctx.arc(0.09, 0, 0.066, 0, Math.PI * 2);
      ctx.fill();
      ctx.save();
      ctx.translate(0.09, 0);
      ctx.rotate(-ang);
      ctx.fillStyle = ALIEN;
      ctx.beginPath();
      ctx.ellipse(0, 0.014, 0.034, 0.04, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#0a0d14";
      ctx.beginPath();
      ctx.ellipse(-0.014, 8e-3, 0.011, 7e-3, 0.4, 0, Math.PI * 2);
      ctx.ellipse(0.014, 8e-3, 0.011, 7e-3, -0.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      ctx.strokeStyle = "rgba(255,255,255,.75)";
      ctx.lineWidth = 0.014;
      ctx.beginPath();
      ctx.arc(0.09, 0, 0.048, Math.PI * 1.1, Math.PI * 1.5);
      ctx.stroke();
      ctx.restore();
      if (flame > 0) {
        const nx = x - Math.cos(ang) * 0.5 * L * sx, ny = y - Math.sin(ang) * 0.5 * L * sx, s = L * (0.7 + 0.5 * flame);
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        ctx.globalAlpha = 0.55;
        ctx.drawImage(sprSpark, nx - s / 2, ny - s / 2, s, s);
        ctx.restore();
      }
    }
    function drawPad(tt) {
      const gy = groundY(padX) + horizonShift(tt);
      const s = L * 1.6;
      ctx.save();
      ctx.fillStyle = "#0d0e26";
      ctx.strokeStyle = "#2b2f63";
      ctx.lineWidth = Math.max(1, 0.01 * s);
      ctx.beginPath();
      ctx.moveTo(padX - 0.36 * s, gy + 0.02 * s);
      ctx.lineTo(padX - 0.28 * s, gy - 0.07 * s);
      ctx.lineTo(padX + 0.28 * s, gy - 0.07 * s);
      ctx.lineTo(padX + 0.36 * s, gy + 0.02 * s);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      const gx = padX - 0.42 * s, top = gy - 0.95 * s, tw = 0.13 * s;
      ctx.fillStyle = "#0b0c22";
      ctx.fillRect(gx - tw / 2, top, tw, gy - top - 0.02 * s);
      ctx.beginPath();
      for (let yy = top; yy < gy - 0.1 * s; yy += 0.13 * s) {
        ctx.moveTo(gx - tw / 2, yy);
        ctx.lineTo(gx + tw / 2, yy + 0.13 * s);
        ctx.moveTo(gx + tw / 2, yy);
        ctx.lineTo(gx - tw / 2, yy + 0.13 * s);
      }
      ctx.rect(gx - tw / 2, top, tw, gy - top - 0.02 * s);
      ctx.stroke();
      const arm = 1 - smooth(0.6, 1, tt);
      ctx.fillStyle = "#2b2f63";
      ctx.fillRect(gx + tw / 2, top + 0.3 * s, 0.25 * s * arm, 0.035 * s);
      const on = Math.sin(tt * 7) > 0.2 ? 1 : 0.25;
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = on;
      const bs = 0.22 * s;
      ctx.drawImage(sprSpark, gx - bs / 2, top - 0.04 * s - bs / 2, bs, bs);
      ctx.fillStyle = "#ff5a4a";
      ctx.beginPath();
      ctx.arc(gx, top - 0.04 * s, 0.022 * s, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    let t = 0;
    const puffs = [];
    let sparks = [];
    let lastNozzle = null;
    const addPuff = (p) => {
      const wisp = R() < 0.14;
      puffs.push({
        vx: 0,
        vy: 0,
        born: t,
        r0: 0.04 * h,
        grow: 0.7 + R() * 0.6,
        drag: 1.2,
        rise: -0.01 * h,
        rot: R() * Math.PI * 2,
        spin: (R() - 0.5) * 0.5,
        v: Math.floor(R() * CLOUD_N),
        a: wisp ? 0.2 + R() * 0.12 : 0.55 + R() * 0.3,
        fadeAt: wisp ? 6.3 + R() * 0.8 : 2.7 + R() * 1.3,
        fadeDur: wisp ? 1.2 : 0.9 + R() * 0.6,
        ...p
      });
    };
    const padTop = () => groundY(padX) - 0.07 * L * 1.6;
    const climbA = () => 2 * (padTop() + 1.2 * L) / (T_GONE - T_LIFT) ** 2;
    function rocketPose(tt) {
      const base = padTop() - L / 2;
      if (tt < T_LIFT) {
        const s2 = 1 - 0.1 * smooth(T_IGNITE, T_LIFT, tt);
        return { x: padX, y: padTop() - L * s2 / 2, ang: -Math.PI / 2, sx: s2, sy: 1 / Math.sqrt(s2), speed: 0 };
      }
      const u = tt - T_LIFT;
      const A = climbA();
      const y = base - 0.5 * A * u * u;
      if (y < -L * 1.2) return null;
      const speed = A * u;
      const s = 1 + Math.min(0.32, speed / (h * 3.5)) + 0.18 * Math.exp(-u * 6);
      return { x: padX + Math.sin(u * 3.2) * 4e-3 * w * u, y, ang: -Math.PI / 2 + Math.cos(u * 3.2) * 0.02, sx: s, sy: 1 / Math.sqrt(s), speed };
    }
    const flameAt = (tt) => tt < T_IGNITE ? 0 : tt < T_LIFT ? 0.2 + 0.6 * smooth(T_IGNITE, T_LIFT, tt) : 1.1;
    function advance(dt) {
      const prev = t;
      t += dt;
      for (const c of timeline) if (prev < c.t && t >= c.t) cue(c.cue, false);
      if (reduced) return;
      const pose = rocketPose(t);
      const nozzle = pose ? [pose.x, pose.y + pose.sx * L * 0.47] : null;
      if (t > T_IGNITE && t < 1.7) {
        const rate = 45 * smooth(T_IGNITE, 0.45, t) * (1 - smooth(1.3, 1.7, t));
        for (let n = rate * dt; n > 0; n--) if (R() < n) {
          const side = R() < 0.5 ? -1 : 1;
          addPuff({
            x: padX + side * R() * 0.03 * w,
            y: padTop() - R() * 0.03 * h,
            vx: side * (0.08 + R() * 0.42) * w,
            vy: -(R() * 0.06) * h,
            drag: 1.3,
            r0: 0.045 * h,
            r1: (0.13 + R() * 0.14) * h,
            fadeAt: 2.2 + R() * 1.6
          });
        }
      }
      if (nozzle && t >= T_LIFT && nozzle[1] > -0.1 * h) {
        const from = lastNozzle ?? nozzle;
        const inBand = Math.abs(nozzle[1] - (cy + 0.35 * H)) < 0.9 * H + 0.1 * h;
        const rate = 80 + (inBand ? 160 : 0);
        for (let n = rate * dt; n > 0; n--) if (R() < n) {
          const f = R(), x = lerp(from[0], nozzle[0], f), y = lerp(from[1], nozzle[1], f);
          const wide = inBand && R() < 0.62;
          const side = R() < 0.5 ? -1 : 1;
          addPuff(wide ? { x, y: y + (R() - 0.5) * 0.1 * h, vx: side * (0.1 + R() * 0.62) * w, vy: (R() - 0.5) * 0.14 * h, drag: 1.7, r0: 0.05 * h, r1: (0.15 + R() * 0.15) * h, a: 0.72 + R() * 0.25 } : { x, y, vx: (R() - 0.5) * 0.14 * w, vy: (0.02 + R() * 0.1) * h, drag: 1.1, r0: 0.045 * h, r1: (0.13 + R() * 0.16) * h });
        }
        lastNozzle = nozzle;
      } else if (nozzle && t > T_IGNITE) {
        for (let n = 60 * dt; n > 0; n--) if (R() < n) sparks.push({ x: nozzle[0] + (R() - 0.5) * 0.02 * h, y: nozzle[1], vx: (R() - 0.5) * 0.3 * h, vy: -(R() * 0.05) * h, age: 0, life: 0.2 + R() * 0.25, r: 6e-3 * h });
      } else lastNozzle = null;
      for (const p of puffs) {
        const k = Math.exp(-p.drag * dt);
        p.vx *= k;
        p.vy *= k;
        p.x += (p.vx + 6e-3 * w) * dt;
        p.y += (p.vy + p.rise) * dt;
        p.rot += p.spin * dt;
      }
      for (const s of sparks) {
        s.vx *= Math.exp(-2 * dt);
        s.vy *= Math.exp(-2 * dt);
        s.vy += 0.15 * h * dt;
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        s.age += dt;
      }
      sparks = sparks.filter((s) => s.age < s.life);
    }
    function drawSmoke() {
      const k = smokeCv.width / w;
      sctx.setTransform(1, 0, 0, 1, 0, 0);
      sctx.clearRect(0, 0, smokeCv.width, smokeCv.height);
      const pose = reduced ? null : rocketPose(t);
      const fl = reduced ? 0 : flameAt(t);
      const nz = pose ? [pose.x, pose.y + pose.sx * L * 0.47] : [padX, padTop()];
      for (const p of puffs) {
        const age = t - p.born;
        const r = (p.r0 + (p.r1 - p.r0) * (1 - Math.exp(-age * p.grow)) + Math.max(0, age) * 8e-3 * h) * k;
        const a = p.a * Math.min(1, age / 0.18 + 0.1) * (1 - smooth(p.fadeAt, p.fadeAt + p.fadeDur, t));
        if (a < 4e-3 || r < 0.5) continue;
        const warm = pose || t < T_LIFT ? clamp(fl * 0.9 * Math.exp(-Math.hypot(p.x - nz[0], p.y - nz[1]) / (0.14 * h)), 0, 1) : 0;
        sctx.save();
        sctx.translate(p.x * k, p.y * k);
        sctx.rotate(p.rot);
        const cl = clouds[p.v];
        if (warm < 0.97) {
          sctx.globalAlpha = a * (1 - warm);
          sctx.drawImage(cl.cool, -r, -r, r * 2, r * 2);
        }
        if (warm > 0.03) {
          sctx.globalAlpha = a * warm;
          sctx.drawImage(cl.warm, -r, -r, r * 2, r * 2);
        }
        sctx.restore();
      }
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(smokeCv, 0, 0, w, h);
      ctx.restore();
    }
    let glintCv = null;
    function drawLogo(alpha) {
      if (!logo || alpha <= 0) return;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.drawImage(logo, logoBox.x, logoBox.y, logoBox.w, logoBox.h);
      ctx.restore();
    }
    function drawGlint() {
      const g0 = 5.5, g1 = 6.25;
      if (reduced || t < g0 || t > g1 || !logoMask) return;
      if (!glintCv) glintCv = document.createElement("canvas");
      if (glintCv.width !== logoMask.width || glintCv.height !== logoMask.height) {
        glintCv.width = logoMask.width;
        glintCv.height = logoMask.height;
      }
      const gx = glintCv.getContext("2d");
      gx.setTransform(1, 0, 0, 1, 0, 0);
      gx.globalCompositeOperation = "source-over";
      gx.clearRect(0, 0, glintCv.width, glintCv.height);
      gx.drawImage(logoMask, 0, 0);
      gx.globalCompositeOperation = "source-in";
      const u = (t - g0) / (g1 - g0), W = glintCv.width, bx = -0.2 * W + u * 1.4 * W;
      const gr = gx.createLinearGradient(bx - 0.08 * W, 0, bx + 0.08 * W, glintCv.height);
      gr.addColorStop(0, "rgba(255,255,255,0)");
      gr.addColorStop(0.5, "rgba(255,250,235,.85)");
      gr.addColorStop(1, "rgba(255,255,255,0)");
      gx.fillStyle = gr;
      gx.fillRect(0, 0, W, glintCv.height);
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = 0.55 * Math.sin(u * Math.PI);
      ctx.drawImage(glintCv, logoBox.x, logoBox.y, logoBox.w, logoBox.h);
      ctx.restore();
    }
    function draw() {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";
      ctx.drawImage(sky, 0, 0, w, h);
      const shake = reduced ? 0 : 4e-3 * h * smooth(T_IGNITE, T_LIFT, t) * (1 - smooth(T_LIFT, 1.5, t));
      ctx.save();
      if (shake > 0.1) ctx.translate(Math.sin(t * 97) * shake, Math.cos(t * 83) * shake);
      stars.forEach((layer, li) => {
        const drift = reduced ? 0 : t * (3e-3 + li * 5e-3) * w;
        for (const s of layer) {
          let x = (s.x * w - drift) % w;
          if (x < 0) x += w;
          const y = s.y * h * 0.92;
          if (y > groundY(x) - 2) continue;
          const tw = reduced ? 0.85 : 0.62 + 0.38 * Math.sin(t * s.f * 2 + s.ph);
          ctx.fillStyle = `rgba(${s.c},${tw})`;
          if (s.r < 1.2) ctx.fillRect(x, y, s.r, s.r);
          else {
            ctx.beginPath();
            ctx.arc(x, y, s.r * 0.6, 0, Math.PI * 2);
            ctx.fill();
            if (li === 2 && s.ph < 1.2) {
              ctx.globalAlpha = 0.35 * tw;
              ctx.fillRect(x - s.r * 3, y - 0.4, s.r * 6, 0.8);
              ctx.fillRect(x - 0.4, y - s.r * 3, 0.8, s.r * 6);
              ctx.globalAlpha = 1;
            }
          }
        }
      });
      drawLogo(reduced ? smooth(0.3, 1.5, t) : smooth(2.3, 3.6, t));
      drawGlint();
      drawPad(reduced ? 0 : t);
      const fl = reduced ? 0 : flameAt(t) * (1 - smooth(T_LIFT, 1.6, t));
      if (fl > 0.01) {
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        ctx.globalAlpha = 0.5 * fl;
        ctx.drawImage(sprSpark, padX - 0.3 * w, padTop() - 0.12 * h, 0.6 * w, 0.24 * h);
        ctx.restore();
      }
      const pose = reduced ? null : rocketPose(t);
      if (reduced) drawRocket(padX, padTop() - L / 2, -Math.PI / 2, 1, 1, 0, 0);
      drawSmoke();
      if (pose) {
        const jx = t > T_IGNITE && t < T_LIFT ? Math.sin(t * 131) * 25e-4 * h : 0;
        drawRocket(pose.x + jx, pose.y, pose.ang, pose.sx, pose.sy, flameAt(t), t);
      }
      if (sparks.length) {
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        for (const s of sparks) {
          const u = s.age / s.life;
          ctx.globalAlpha = 0.9 * (1 - u);
          const r = s.r * 2 * (1 - u * 0.5);
          ctx.drawImage(sprSpark, s.x - r, s.y - r, r * 2, r * 2);
        }
        ctx.restore();
      }
      ctx.restore();
      ctx.drawImage(vignette, 0, 0, w, h);
      const fadeIn = reduced ? smooth(0, 0.6, t) : smooth(0, 0.35, t);
      const fadeOut = reduced ? smooth(R_FADE_T, R_END_T, t) : smooth(FADE_OUT_T, END_T, t);
      const black = Math.max(1 - fadeIn, fadeOut);
      if (black > 1e-3) {
        ctx.fillStyle = `rgba(0,0,0,${black})`;
        ctx.fillRect(0, 0, w, h);
      }
    }
    let resolveFn = () => {
    };
    const done = new Promise((r) => resolveFn = r);
    let finished = false, skippedOut = false, raf = 0;
    const wallStart = performance.now();
    let padPrev = null;
    function cue(c, skipped) {
      for (const fn of cueListeners) {
        try {
          fn(c, { t, skipped, reduced });
        } catch (e) {
          console.warn("intro cue listener failed", e);
        }
      }
    }
    function finish(skipped) {
      if (finished) return;
      finished = true;
      skippedOut = skipped;
      if (skipped) cue("end", true);
      wrap.style.opacity = "0";
      setTimeout(() => {
        resolveFn();
      }, skipped ? 120 : 0);
      setTimeout(cleanup, 450);
    }
    function cleanup() {
      offSound();
      cancelAnimationFrame(raf);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", layout);
      wrap.removeEventListener("pointerdown", onPointer);
      wrap.remove();
      sfx.close(skippedOut ? 0 : 2500);   // let the last ring die away under the title screen
      if (capture) delete window.__ardzaIntro;
    }
    const armed = () => performance.now() - wallStart > 300;
    const IGNORE = new Set(["Shift", "Control", "Alt", "Meta", "OS", "F11", "F12", "AltGraph", "CapsLock", "Tab"]);
    const onKey = (e) => {
      if (e.repeat || IGNORE.has(e.key) || !armed()) return;
      e.preventDefault();
      e.stopImmediatePropagation();   // the key that skips must not also press a menu button
      finish(true);
    };
    const onPointer = () => {
      if (armed()) finish(true);
    };
    function pollPad() {
      const pads = navigator.getGamepads ? navigator.getGamepads() : [];
      const now = [];
      for (const p of pads) if (p) p.buttons.forEach((b, i) => {
        now[p.index * 32 + i] = b.pressed || b.value > 0.5;
      });
      if (padPrev && armed()) {
        for (let i = 0; i < now.length; i++) if (now[i] && !padPrev[i]) {
          finish(true);
          break;
        }
      }
      padPrev = now;
    }
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", layout);
    wrap.addEventListener("pointerdown", onPointer);
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    Promise.resolve().then(() => {
      if (finished) return;
      layout();
      if (reduced) {
        for (let i = 0; i < 14; i++) addPuff({ x: cx + (R() - 0.5) * 0.8 * w, y: cy + (R() - 0.3) * 0.4 * h, r1: (0.1 + R() * 0.1) * h, r0: (0.1 + R() * 0.1) * h, born: -10, a: 0.14 + R() * 0.1, fadeAt: 99, fadeDur: 1, rise: 0 });
      }
      if (capture) {
        window.__ardzaIntro = {
          step(dt) {
            if (finished) return true;
            advance(dt);
            draw();
            if (t >= endT) finish(false);
            return finished;
          },
          get t() {
            return t;
          },
          get done() {
            return finished;
          }
        };
        draw();
        return;
      }
      let last = performance.now();
      const frame = (now) => {
        if (finished && !wrap.isConnected) return;
        let dt = Math.min(0.4, Math.max(0, (now - last) / 1e3));   // a slow computer drops frames instead of playing it in slow motion
        last = now;
        pollPad();
        if (!finished) {
          while (dt > 0) { advance(Math.min(0.05, dt)); dt -= 0.05; }
          if (t >= endT) finish(false);
        }
        draw();
        raf = requestAnimationFrame(frame);
      };
      raf = requestAnimationFrame(frame);
    });
    return done;
  }

  function play(opts = {}) {
    if (opts.volume != null) volume = Math.max(0, Math.min(1, opts.volume));
    return playStudioIntro(document.body);
  }
  return { play };
})();
