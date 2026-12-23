"""All sound for the trailer: music, effects and the mix. Every time comes from timeline.json, so run it again after a change there.

  python sound.py [samples dir] [out dir]      writes mix.wav, music.wav, effects.wav, mix_no_music.wav (48 kHz stereo)

The owner's rules: no horns or brass, nothing tinkly or chiming, metal is low, dull and short, and the battle must not sound chaotic.

Music: written for this trailer. Five notes (A D C G F) are the brothers' theme. The last note is always the one that "comes home":
it lands when their eyes light up, both times. In the battle it is left out on purpose, because the brothers get cut off.
The instruments are real recordings: VSCO 2 Community Edition by Versilian Studios / Sam Gossner, some by Ivy Audio / Simon Dalzell,
licence CC0 1.0 (public domain), https://github.com/sgossner/VSCO-2-CE. Used: upright piano, string sections, contrabass, bass drums, hand drums.
Fetched on the first run. All the effects are synthesised here, some with a drum from the same library underneath.
"""
import os, re, sys, json, math, subprocess
import numpy as np
from scipy.signal import butter, sosfilt, fftconvolve, resample_poly
from scipy.ndimage import minimum_filter1d, uniform_filter1d
from scipy.io import wavfile
import warnings; warnings.filterwarnings('ignore', category=wavfile.WavFileWarning)

HERE = os.path.dirname(os.path.abspath(__file__)); WORK = '/tmp/claude-0/s/732749002963/scratchpad/trailer'
LIB = sys.argv[1] if len(sys.argv) > 1 else WORK + '/samples/vsco'; OUT = sys.argv[2] if len(sys.argv) > 2 else WORK
SR = 48000; r = np.random.default_rng(11)
TL = json.load(open(HERE + '/timeline.json')); LEN = TL['length']; N = round(LEN * SR); SH = {s['id']: s for s in TL['shots']}
T = np.arange(N) / SR


# ---------- times ----------
def cut(i, end=False): return SH[i]['out' if end else 'in']


def keys(i, *default):
    """The moments named in a shot's text ("explodes at 10.6"), in order; the defaults are used if there are fewer."""
    s = SH[i]; f = [float(x) for x in re.findall(r'\d+\.\d+', s['what']) if s['in'] <= float(x) <= s['out']]
    return f + [s['in'] + d for d in default[len(f):]]


TAP1, TAP2, EYES1 = keys('1b_taps', 0.6, 1.1, 1.8)[:3]
BOOM = keys('3a_walk', 2.2)[0]; BUMP = keys('3b_horizon', 1.4)[0]; FLASH = keys('4c_save', 1.8)[0]
TAP3, TAP4 = keys('5b_bolt', 3.2, 3.7)[:2]; FLICK, EYES2 = keys('5c_eyes', 1.4, 2.0)[:2]; CREAK, ARM = keys('7_arm', 1.8, 2.4)[:2]
_c0, _k = cut('4b_clash'), (cut('4b_clash', True) - cut('4b_clash')) / 3.2
CUT1, FIST, BOLT, FIELD = [_c0 + x * _k for x in (0.48, 1.22, 1.78, 2.20)]      # as shot_battle.py plays it: Duelist's blade, Drifter's fist, the hit on Mom's bolt, the field going up
FLOOR = (keys('7_arm')[2:] or [ARM + 0.42])[0]      # the arm reaches the floor; a third time in that shot's text overrides it
TITLE = (keys('title') or [cut('title')])[0]


# ---------- tools ----------
def flt(x, lo=None, hi=None, o=2):
    if lo: x = sosfilt(butter(o, lo, 'high', fs=SR, output='sos'), x, axis=0)
    if hi: x = sosfilt(butter(o, min(hi, 23000), 'low', fs=SR, output='sos'), x, axis=0)
    return x


def noise(d): return r.standard_normal(int(d * SR))
def tt(d): return np.arange(int(d * SR)) / SR
def norm(x): return x / (np.abs(x).max() + 1e-9)
def db(g): return 10 ** (g / 20)
def curve(d, *pts): p = np.array(pts, float).reshape(-1, 2); return np.interp(tt(d), p[:, 0], p[:, 1])
def drive(x, a): return np.tanh(x * a) / math.tanh(a)


def wander(n, rate, lo, hi):
    """A slow random curve between lo and hi, `rate` turns a second."""
    k = max(4, int(n / SR * rate) + 4); q = np.linspace(0, k - 1, n); p = r.uniform(lo, hi, k + 1); i = q.astype(int); u = q - i; u = u * u * (3 - 2 * u); return p[i] * (1 - u) + p[i + 1] * u


def sweep(x, fc, o=2):
    """A low-pass whose cutoff moves along the curve fc: a blend of fixed filters one octave apart."""
    fs = 60 * 2.0 ** np.arange(9); y = np.zeros_like(x); u = np.clip(np.log2(np.maximum(fc, 61) / 60), 0, 7.999); i = u.astype(int); u = u - i
    for k, f in enumerate(fs): w = np.where(i == k, 1 - u, 0) + np.where(i == k - 1, u, 0); w.any() and np.add(y, flt(x, None, f, o) * w, out=y)
    return y


class Bus:
    """A stereo track plus what it sends to its room."""
    def __init__(s): s.dry = np.zeros((N, 2)); s.wet = np.zeros((N, 2))

    def put(s, x, at, g=1.0, pan=0.0, send=0.0):
        if x.ndim == 1: a = (np.clip(pan, -1, 1) + 1) * math.pi / 4; x = np.stack([x * np.cos(a), x * np.sin(a)], 1) * 1.19
        i = round(at * SR); j = max(0, -i); i = max(i, 0); n = min(len(x) - j, N - i)
        if n > 0: s.dry[i:i + n] += x[j:j + n] * g; s.wet[i:i + n] += x[j:j + n] * g * send


def room(rt, pre=0.0, er=()):
    """A made-up room: noise that dies away at its own speed in each band. rt = seconds to fade per band, lows first."""
    d = max(rt); n = int(d * SR); q = tt(d); y = np.zeros((n, 2)); ed = [(None, 200), (200, 600), (600, 1800), (1800, 5000), (5000, 11000)]
    for (lo, hi), t60 in zip(ed, rt): y += flt(r.standard_normal((n, 2)), lo, hi) * np.exp(-6.9 * q / t60)[:, None]
    y *= np.minimum(1, q / 0.012 + 0.1)[:, None]; y /= np.sqrt((y ** 2).sum(0)); y = np.vstack([np.zeros((int(pre * SR), 2)), y])
    for t, g, p in er: i = int(t * SR); y[i:i + 40, 0] += g * (1 - p) * np.hanning(40) / 6; y[i:i + 40, 1] += g * (1 + p) * np.hanning(40) / 6
    return y


def verb(x, ir): return np.stack([fftconvolve(x[:, c], ir[:, c])[:N] for c in (0, 1)], 1)


# ---------- recorded instruments ----------
PC = {'C': 0, 'D': 2, 'E': 4, 'F': 5, 'G': 7, 'A': 9, 'B': 11}
SETS = {'piano': ('Keys/Upright Piano', r'dyn([12])_rr1_(\d+)', 0), 'cello': ('Strings/Cello Section/susvib', r'susvib_([A-G]#?)(\d)_v(\d)_1', 2), 'cellospic': ('Strings/Cello Section/spic', r'spic_([A-G]#?)(\d)_v(\d)_RR(\d)', 2),
        'cellotrem': ('Strings/Cello Section/trem', r'trem_([A-G]#?)(\d)_v(\d)_1', 2), 'violin': ('Strings/Violin Section/susVib', r'susVib_([A-G]#?)(\d)_v(\d)', 2), 'viola': ('Strings/Viola Section/susvib', r'susvib_([A-G]#?)(\d)_v(\d)_1', 2),
        'violaspic': ('Strings/Viola Section/spic', r'spic_([A-G]#?)(\d)_v(\d)_rr(\d)', 2), 'bass': ('Strings/Solo Contrabass/SusVib', r'SusVib_([A-G]#?)(\d)_v(\d)', 2), 'basspic': ('Strings/Solo Contrabass/Spic', r'Spic_([A-G]#?)(\d)_v(\d)_rr(\d)', 2)}
NEED = [v[0] for v in SETS.values()] + ['VSCO 1 Percussion/drums/bass', 'VSCO 1 Percussion/drums/other/ethnic/giant', 'VSCO 1 Percussion/drums/tenor/tenor_lower', 'VSCO 1 Percussion/varWood/log_drum']


def fetch():
    if not os.path.isdir(LIB + '/.git'): subprocess.run(['git', 'clone', '-q', '--filter=blob:none', '--no-checkout', '--depth', '1', 'https://github.com/sgossner/VSCO-2-CE', LIB], check=True)
    if any(not os.path.isdir(f'{LIB}/{d}') for d in NEED): subprocess.run(['git', '-C', LIB, 'checkout', 'HEAD', '--'] + NEED, check=True)


_c = {}


def load(p):
    if p not in _c:
        sr, x = wavfile.read(p); x = x / (32768.0 if x.dtype == np.int16 else 2.0 ** 31); x = x if x.ndim > 1 else np.stack([x, x], 1)
        e = np.abs(x).max(1); on = np.argmax(e > 0.06 * e.max()); _c[p] = (sr, x[max(0, on - int(0.006 * sr)):])
    return _c[p]


def bank(name):
    if name not in _c:
        d, pat, off = SETS[name]; b = {}
        for f in sorted(os.listdir(f'{LIB}/{d}')):
            m = re.search(pat, f)
            if m and name == 'piano': b.setdefault(int(m[1]), {}).setdefault(21 + 2 * int(m[2]), []).append(f'{LIB}/{d}/{f}')      # numbered every second key from the lowest A
            elif m: g = m.groups(); v = int(g[2]); b.setdefault(v, {}).setdefault(12 * (int(g[1]) + off) + PC[g[0][0]] + ('#' in g[0]), []).append(f'{LIB}/{d}/{f}')
        _c[name] = b
    return _c[name]


def play(p, ratio, d, bend=None):
    """One recording at another speed, `d` seconds long. bend: extra semitones along the note."""
    sr, x = load(p); n = int(d * SR); s = np.full(n, sr / SR * ratio)
    if bend is not None: s = s * 2 ** (np.interp(np.arange(n), np.linspace(0, n, len(bend)), bend) / 12)
    q = np.cumsum(s) - s[0]; ok = q < len(x) - 2; i = np.minimum(q.astype(int), len(x) - 2); u = (q - i)[:, None]; return (x[i] * (1 - u) + x[i + 1] * u) * ok[:, None]


def note(name, m, d, soft=False, att=0.01, rel=0.12, rr=0, bend=None):
    b = bank(name); v = (min if soft else max)(b); k = min(b[v], key=lambda q: (abs(q - m), q)); c = b[v][k]
    x = play(c[rr % len(c)], 2 ** ((m - k + r.normal(0, 0.03)) / 12), d + rel, bend); e = np.minimum(1, tt(d + rel)[:len(x)] / att) * np.clip((d + rel - tt(d + rel)[:len(x)]) / rel, 0, 1) ** 1.5
    b0 = load(c[rr % len(c)])[1]; lv = np.sqrt((b0[:int(1.5 * 44100)] ** 2).mean()); return x * e[:, None] * (0.1 / lv)


def drum(path, d, ratio=1.0, hi=None):
    x = play(f'{LIB}/VSCO 1 Percussion/{path}.wav', ratio, d); x = x * np.clip((d - tt(d)[:len(x)]) / (0.4 * d), 0, 1)[:, None]; x = norm(x); return flt(x, 25, hi)


# ---------- effects ----------
def modes(d, fs, dec, amp=None):
    q = tt(d); y = np.zeros(len(q))
    for i, f in enumerate(fs): f *= r.uniform(0.985, 1.015); y += (amp[i] if amp else 0.75 ** i) * np.sin(2 * np.pi * f * q + r.random() * 6) * np.exp(-q / (dec / (1 + 0.35 * i)))
    return y


def knock(f=185, dec=0.035, grit=0.5, weight=0.8, top=1900):
    """Heavy damped metal, a wrench on a thick bench: a few low tones that die at once, a puff of grit, a thump. No ring."""
    d = 0.24; q = tt(d); m = modes(d, [f, f * 1.43, f * 1.97, f * 2.81, f * 3.7], dec); hit = flt(noise(d), 250, 1500) * np.exp(-q / 0.006) * grit * 1.5
    low = np.sin(2 * np.pi * (f * 0.5 * q + 1.2 * (1 - np.exp(-q / 0.012)))) * np.exp(-q / 0.05) * weight; x = np.minimum(1, q / 0.0007) * (m + hit + low); x = flt(x, 45, top, 3); return norm(drive(x * 0.6, 1.6) * np.clip((0.2 - q) / 0.08, 0, 1))


def clickw(f):
    """One soft click of a ratchet, more wood than metal."""
    d = 0.09; q = tt(d); return norm(flt(modes(d, [f, f * 1.62, f * 2.3], 0.011) + flt(noise(d), 300, 1400) * np.exp(-q / 0.004) * 1.3 + np.sin(2 * np.pi * f * 0.45 * q) * np.exp(-q / 0.018) * 0.7, 80, 1800, 3) * np.clip((d - q) / 0.03, 0, 1))


def turn(bus, at, d, clicks, g, pan=0.0, f=430, send=0.1):
    """One turn of the wrist: clicks that speed up and slow down, with dry friction under them."""
    u = (np.arange(clicks) + 0.5) / clicks; p = np.arccos(1 - 2 * u) / np.pi
    for k, a in enumerate(p): bus.put(clickw(f * r.uniform(0.94, 1.06) * (1 + 0.05 * k / clicks)), at + a * d + r.normal(0, 0.003), g * 1.35 * r.uniform(0.7, 1.0), pan, send)
    n = noise(d); q = tt(d) / d; bus.put(flt(n, 180, 1100) * np.sin(np.pi * q) ** 1.5 * wander(len(n), 45, 0.1, 1) * 0.16, at, g, pan, send)


def grains(d, dens, f, dec, pan=0.6):
    """Thousands of tiny drops or bits of grit: random clicks, each shaped by a short burst of noise. dens = number a second (a curve is fine)."""
    n = int(d * SR); y = np.zeros((n, 2)); k = int(6 * dec * SR); q = np.arange(k) / SR
    for _ in range(5):
        g = flt(r.standard_normal(k + 400), f[0] * r.uniform(0.8, 1.3), f[1] * r.uniform(0.6, 1.1))[400:] * np.exp(-q / dec / r.uniform(0.6, 1.4)) * np.minimum(1, q / 0.0004); g = norm(g)
        t = (r.random(n) < np.broadcast_to(dens, n) / SR / 5) * r.random(n) ** 3.0; p = r.uniform(-pan, pan, n)
        for c in (0, 1): y[:, c] += fftconvolve(t * (1 + (2 * c - 1) * p), g)[:n]
    return y


def rain(d, close=0.0):
    """Rain on mud. close: how much of it lands right by the ear, on their bodies: dull pats, not pings."""
    n = int(d * SR); w = np.stack([flt(r.standard_normal(n), 350, 5200, 1) + 0.9 * flt(r.standard_normal(n), 120, 700, 1) for _ in (0, 1)], 1) * 0.020 * (wander(n, 0.7, 0.75, 1.2) * wander(n, 3, 0.92, 1.08))[:, None]
    y = w + grains(d, 1500, (900, 6500), 0.0016) * 0.10 + grains(d, 160, (400, 2600), 0.005) * 0.12
    if close: y += grains(d, 26, (220, 1300), 0.012, 0.4) * 0.30 * close + grains(d, 60, (600, 3500), 0.003, 0.8) * 0.18 * close
    return y


def wind(d, f=300, deep=0.6):
    n = int(d * SR); return np.stack([sweep(flt(r.standard_normal(n), 45), wander(n, 0.5, f * 0.5, f * 1.7)) * wander(n, 0.6, 1 - deep, 1.0) for _ in (0, 1)], 1) * 0.2


def step(weight=1.0, wet=1.0):
    """A heavy robot foot in shallow water and mud."""
    d = 0.7; q = tt(d); f = r.uniform(0.92, 1.08); thud = np.sin(2 * np.pi * (52 * f * q + 0.9 * (1 - np.exp(-q / 0.03)))) * np.exp(-q / 0.075) * weight; mud = flt(noise(d), 90, 520) * np.exp(-q / 0.05) * np.minimum(1, q / 0.003) * 1.3
    x = np.stack([drive(thud + mud * 0.8, 1.4)] * 2, 1); e = np.exp(-np.maximum(q - 0.03, 0) / 0.11) * np.minimum(1, q / 0.035) ** 2
    sp = np.stack([sweep(flt(noise(d), 350), 5200 * np.exp(-q / 0.2) + 500) for _ in (0, 1)], 1) * (e * wander(len(q), 60, 0.25, 1))[:, None] * 0.55 + grains(d, 900 * np.exp(-np.maximum(q - 0.06, 0) / 0.14) * (q > 0.05), (500, 3800), 0.004) * 0.35
    body = modes(d, [118 * f, 171 * f, 246 * f], 0.03) * np.minimum(1, q / 0.004) * 0.22; return x + sp * wet + body[:, None]


def burst(d, size=1.0):
    """The roar of an explosion: every band has its own speed, lows last longest, with a rough, tearing surface."""
    q = tt(d); n = len(q); y = np.zeros((n, 2))
    for lo, hi, a, dec, g in ((32, 90, 0.05, 1.1, 1.2), (80, 260, 0.03, 0.85, 1.5), (240, 800, 0.02, 0.6, 1.05), (700, 2400, 0.010, 0.36, 0.62), (2000, 7000, 0.004, 0.18, 0.34)):
        for c in (0, 1): z = flt(r.standard_normal(n), lo, hi); z /= z.std(); y[:, c] += z * g * np.minimum(1, q / a) * (0.88 * np.exp(-q / (dec * size * 0.8)) + 0.12 * np.exp(-q / (dec * size * 2.2))) * np.exp(wander(n, 22, -0.7, 0.45))
    return drive(y * 0.32, 1.7) * np.clip((d - q) / (0.4 * d), 0, 1)[:, None]


def thump(d=1.2, f0=80, f1=31, dec=0.38, a=2.2):
    q = tt(d); x = np.sin(2 * np.pi * (f1 * q + (f0 - f1) * 0.07 * (1 - np.exp(-q / 0.07)))) * np.exp(-q / dec) + flt(noise(d), 40, 180) * np.exp(-q / 0.06) * 1.6; return drive(x * np.minimum(1, q / 0.002), a) * np.clip((d - q) / 0.25, 0, 1)


def whoosh(d, peak=0.6, lo=120, hi=1800, sharp=2.0):
    """Air moving past: noise that opens and closes."""
    q = tt(d) / d; e = np.where(q < peak, (q / peak) ** sharp, np.clip((1 - q) / (1 - peak), 0, 1) ** (sharp * 0.8)); return np.stack([sweep(flt(noise(d), 50), lo * (hi / lo) ** e) * e for _ in (0, 1)], 1) * 0.9


def crash(size=1.0):
    """Two heavy machines meeting: a car door the size of a wall. Thump, crunch of buckling plate, no ring."""
    d = 0.9; q = tt(d); cr = np.zeros(len(q))
    for _ in range(7): i = int(r.exponential(0.035) * SR); k = tt(0.12); cr[i:i + len(k)] += (flt(noise(0.12), 160, r.uniform(700, 2000)) * np.exp(-k / r.uniform(0.012, 0.04)))[:len(cr) - i] * r.uniform(0.4, 1)
    m = modes(d, [96, 143, 212, 318, 455], 0.06); x = thump(d, 95, 42, 0.16, 2.0) * 0.85 + cr * 1.7 + m * 0.6; x = np.stack([x + flt(noise(d), 200, 1700) * np.exp(-q / 0.06) * 0.7 for _ in (0, 1)], 1); return drive(flt(x, 30, 3200) * 0.7 * size, 1.8) * np.clip((0.7 - q) / 0.3, 0, 1)[:, None]


def scrape(d, lo=140, hi=1100, rate=70): n = noise(d); q = tt(d) / d; return flt(n, lo, hi) * wander(len(n), rate, 0.0, 1.0) ** 2 * np.minimum(1, q / 0.1) * (1 - q) ** 1.2


def build_effects():
    shop, field, close = Bus(), Bus(), Bus()

    # 1. the workshop: a quiet room, a hand, a ratchet, two knocks
    e6 = cut('2_match'); d = e6 + 0.02; rt = np.stack([flt(noise(d), 60, 420, 1) for _ in (0, 1)], 1) * 0.010; shop.put(rt * curve(d, 0, 0, 0.9, 1, d - 0.1, 1, d, 0)[:, None], 0, 1, 0, 0)
    fire = grains(d, 7, (180, 1100), 0.007, 0.5) * 0.10; shop.put(fire * curve(d, 0, 0, 1, 1, d - 0.05, 1, d, 0)[:, None], 0, 1, 0, 0.3)
    c1 = cut('1a_hands', True)
    for t in (0.35, 0.52): shop.put(flt(clickw(240), None, 900), c1 * t / 3.4, 0.10, -0.3, 0.4)                                                 # the lamp catches
    for k, (a, w, c) in enumerate(((0.55, 0.70, 9), (1.60, 0.60, 7), (2.50, 0.55, 5))): turn(shop, a * c1 / 3.4, w * c1 / 3.4, c,      # three turns, as shot_workshop.py plays them
        0.15 + 0.02 * k, 0.08 - 0.05 * k, 430 - 25 * k, 0.35)
    shop.put(scrape(0.16, 120, 600) * 0.5, c1 * 0.93, 0.16, 0, 0.3)
    tap = [knock(178, 0.036, 0.5, 0.85), knock(171, 0.038, 0.45, 0.9)]
    for a, x, g in ((TAP1, tap[0], 0.40), (TAP2, tap[1], 0.44)): shop.put(x, a, g, 0.03, 0.45)
    hum = lambda d, f: sum(np.sin(2 * np.pi * f * k * tt(d) * (1 + 0.0007 * r.normal()) + r.random() * 6) / k ** 1.6 for k in (1, 2, 3, 4)) * wander(int(d * SR), 5, 0.8, 1)
    def eyes(bus, at, g, d=1.1, send=0.3): q = tt(d); bus.put(flt(hum(d, 98) + 0.7 * hum(d, 147), 60, 900) * np.minimum(1, q / 0.09) * np.exp(-q / 0.38) * np.clip((d - q) / 0.3, 0, 1) * 0.3, at, g, 0, send); bus.put(flt(thump(0.4, 90, 60, 0.07, 1.2), 40, 400), at, g * 0.35, 0, send)
    eyes(shop, EYES1, 0.13); eyes(shop, EYES1 + 0.08, 0.10)

    # 2-3. the storm: rain, wind, steps, the tower
    a, b = e6, FLASH + 0.06; d = b - a; lvl = curve(d, 0, 1.25, 0.8, 1.0, d, 1.0)
    field.put(rain(d, 0.35) * lvl[:, None], a, 1.0, 0, 0.15); field.put(wind(d, 260) * lvl[:, None], a, 0.75, 0, 0.1); field.put(flt(burst(3.0, 1.2), None, 260), a - 0.02, 0.15, 0, 0.4)     # the cut lands with a roll of thunder
    beat = 0.6; k0 = math.ceil((cut('3a_walk') - BOOM) / beat)
    for k in range(-4, int((cut('3b_horizon', True) - BOOM) / beat) + 1):                                                                        # they walk on the beat, one a hair after the other
        at = BOOM + k * beat
        if cut('2_match') + 1.2 < at < cut('3b_horizon') + 0.1:
            g = np.interp(at, [e6 + 1, cut('3a_walk'), cut('3b_horizon')], [0.14, 0.29, 0.40])
            for off, pan, w in ((0.0, -0.28, 1.0), (0.065, 0.30, 0.85)): field.put(step(w), at + off + r.normal(0, 0.006), g, pan, 0.18)
    field.put(thump(1.6, 78, 30, 0.45, 2.6), BOOM, 0.80, 0, 0.25); field.put(drum('drums/bass/bdrum3_fff_1', 2.5, 0.62, 500), BOOM, 0.55, 0, 0.3)
    dd = 5.0; field.put(whoosh(0.5, 0.92, 60, 500), BOOM - 0.03, 0.4, 0, 0.1); field.put(burst(dd, 1.25), BOOM + 0.22, 0.85, 0, 0.25); field.put(burst(2.4, 0.7), BOOM + 0.62, 0.24, 0.35, 0.3); field.put(burst(2.2, 0.8), BOOM + 1.12, 0.14, -0.4, 0.4)
    q = tt(3.6); dens = np.interp(q, [0, 0.7, 1.3, 3.6], [0, 0.4, 1, 0]) ** 1.3; field.put(grains(3.6, 420 * dens, (250, 2600), 0.006, 0.9), BOOM + 0.3, 0.22, 0, 0.15)
    for _ in range(15): t = r.triangular(0.8, 1.4, 3.3); s = r.uniform(0.3, 1) ** 1.5; x = flt(thump(0.5, 95, 55, 0.05 + 0.04 * s, 1.5) + 0.5 * flt(noise(0.5), 120, 900) * np.exp(-tt(0.5) / 0.05), 35, 1300); field.put(x, BOOM + t, 0.26 * s, r.uniform(-0.9, 0.9), 0.3)

    # 3b. the horizon wakes up: many far-off feet, a low charge rising as the red eyes light
    a, b = cut('3b_horizon'), cut('4a_run'); d = b - a + 0.05; q = tt(d); h = np.stack([flt(noise(d), 38, 150) for _ in (0, 1)], 1) * (q / d)[:, None] ** 1.3 * 0.5; field.put(h, a, 0.5, 0, 0.3)
    for t in np.sort(r.uniform(0.25, d, 34)): field.put(flt(thump(0.35, 85, 48, 0.05, 1.3), 35, 300), a + t, 0.09 * (0.3 + t / d), r.uniform(-1, 1), 0.7)
    for i in range(5): x = flt(hum(0.9, 61 + 3 * i), 50, 420) * np.minimum(1, tt(0.9) / 0.05) * np.exp(-tt(0.9) / 0.25); field.put(x, a + 0.32 + 0.29 * i, 0.12, (-1) ** i * (0.25 + 0.13 * i), 0.5)
    close.put(knock(128, 0.04, 0.8, 1.0, 1300), BUMP, 0.55, 0.05, 0.25); close.put(scrape(0.14, 200, 1200, 40), BUMP - 0.03, 0.12, 0.05, 0.1)

    # 4a. the run: fast feet in mud right by the lens
    a, b = cut('4a_run'), cut('4b_clash')
    for cyc, ph, pan, w in ((0.28, 0.20, -0.32, 1.0), (0.26, 0.04, 0.36, 0.85)):                                                                  # Drifter's and Duelist's stride
        for k in range(1, 9):
            u = (k - ph) * cyc if ph > 0.1 else (k - 1) * cyc + 0.01
            if u < b - a - 0.04: field.put(step(w, 1.2), a + u, 0.27 + 0.10 * u / (b - a), pan, 0.12)
    field.put(flt(burst(1.6, 0.6), None, 1500), a + 0.47, 0.19, 0.45, 0.6)
    field.put(whoosh(b - a, 0.93, 90, 900, 1.6), a, 0.55, 0, 0.1)

    # 4b. few hits, each with room around it
    c = cut('4b_clash'); mallet = lambda at, g, pan: field.put(drum('drums/other/ethnic/giant/mallet/EthnicLargeMallet_hit_ff_1', 1.2, 0.8, 900), at, g, pan, 0.3)
    for at, pan, g in ((CUT1, 0.25, 0.72), (FIST, -0.1, 0.80)): field.put(whoosh(0.50, 0.92, 80, 1500, 2.4), at - 0.46, 0.45, -pan, 0.1); field.put(crash(1.1), at, g, pan, 0.3); mallet(at, 0.25, pan)
    field.put(scrape(0.22, 180, 1500, 90), CUT1 + 0.02, 0.40, 0.25, 0.2)                                                                            # the blade goes through
    close.put(knock(150, 0.045, 0.7, 1.0, 1600), BOLT, 0.85, 0.0, 0.25); close.put(thump(0.5, 85, 45, 0.10, 1.6), BOLT, 0.35, 0, 0.2)              # the bolt from the workshop takes a hit and holds: the same knock, harder
    field.put(thump(1.4, 82, 32, 0.4, 2.4), FIELD, 0.70, 0, 0.2); field.put(burst(2.2, 0.9), FIELD + 0.05, 0.70, 0, 0.35)                          # the whole field goes up, in slow motion
    x = whoosh(0.8, 0.45, 100, 1300); field.put(x * np.stack([np.linspace(1, 0.1, len(x)), np.linspace(0.1, 1, len(x))], 1), FIELD + 0.25, 0.5, 0, 0.2)      # wreckage past the lens

    # 4c. slow motion: the world drops an octave, something is coming, white
    a = cut('4c_save'); d = FLASH - a; field.put(whoosh(1.3, 0.22, 55, 420, 1.3), a - 0.1, 1.0, 0, 0.4); field.put(thump(1.6, 58, 27, 0.6, 1.8), a, 0.50, 0, 0.2)
    q = tt(d); inc = np.stack([sweep(flt(noise(d), 40), 90 * 8 ** (q / d) ** 2) * wander(len(q), 26, 0.35, 1) for _ in (0, 1)], 1) * (q / d)[:, None] ** 2.2; field.put(inc, a, 1.0, 0.0, 0.15)
    for t in (0.42, 0.62): field.put(flt(thump(0.5, 70, 44, 0.08, 1.5), 30, 300), a + t * d, 0.40, 0, 0.1)
    field.put(thump(0.9, 110, 36, 0.20, 3.0), FLASH, 0.95, 0, 0.1); field.put(burst(0.7, 0.3), FLASH, 0.95, 0, 0.08)

    # 5. ears shut, then only rain
    a = FLASH + 0.05; b = cut('5c_eyes', True); d = b - a; x = rain(d, 1.0); q = tt(d); op = np.clip((q - 0.35) / 2.4, 0, 1)[:, None] ** 1.5; muf = flt(x, None, 260) * 1.5
    x = (muf * (1 - op) + x * op) * curve(d, 0, 0.0, 0.4, 0.5, 2.6, 1.0, FLICK - a - 0.5, 0.72, d, 0.9)[:, None]; close.put(x, a, 1.0, 0, 0.06)
    q = tt(1.9); close.put(np.stack([flt(noise(1.9), 700, 1050, 4) for _ in (0, 1)], 1) * (np.minimum(1, q / 0.12) * (1 - q / 1.9) ** 2)[:, None], FLASH + 0.12, 0.045, 0, 0)     # deaf ears: a soft, dull hush, no whistle
    close.put(flt(step(0.6, 0.6), None, 1500), cut('5a_silence') + 1.75, 0.20, 0.2, 0.15); close.put(scrape(0.45, 90, 500, 20), cut('5a_silence') + 1.85, 0.22, 0.2, 0.1)                              # he kneels
    a, e = cut('5b_bolt'), TAP3; w = e - a
    for k, (t, c, f, g) in enumerate(((0.18, 7, 350, 0.13), (0.38, 6, 360, 0.12), (0.66, 7, 380, 0.13), (0.83, 5, 355, 0.15))): turn(close, a + t * w, 0.14 * w, c, g, (0.15, 0.15, -0.08, -0.08)[k], f, 0.05)
    for at, x, g in ((TAP3, tap[0], 0.40), (TAP4, tap[1], 0.44)): close.put(x, at, g, -0.05, 0.10)                                      # the same two knocks as in the workshop
    for t, dd, g in ((0, 0.07, 0.8), (0.12, 0.04, 0.5), (0.30, 0.10, 0.7), (EYES2 - FLICK - 0.13, 0.09, 1.0)): q = tt(dd); bz = np.sign(np.sin(2 * np.pi * 60 * q)) * 0.4 + noise(dd) * 0.8 * (r.random(len(q)) < 0.25); close.put(flt(bz, 90, 1500) * np.minimum(1, q / 0.002) * np.clip((dd - q) / 0.02, 0, 1), FLICK + t, 0.16 * g, 0.05, 0.12)
    eyes(close, EYES2, 0.42, 1.3, 0.25); close.put(thump(0.9, 70, 40, 0.2, 1.4), EYES2, 0.20, 0, 0.2)

    # 6. up, around, into the light
    a, b = cut('6_charge'), TITLE - 0.10; d = b - a; g = curve(d, 0, 0.6, 1.0, 1.0, d - 0.03, 1.2, d, 0)[:, None]; field.put(rain(d, 0.3) * g, a, 1.3, 0, 0.12); field.put(wind(d, 300) * g, a, 0.9, 0, 0.1)
    close.put(knock(140, 0.04, 0.7, 1.0, 1400), a + 0.12, 0.60, 0, 0.3); field.put(step(1.0), a + 0.42, 0.42, 0.1, 0.2)
    x = whoosh(1.9, 0.5, 90, 900, 1.2); p = np.linspace(-1.2, 1.2, len(x)) * 0.8; aa = (np.clip(p, -1, 1) + 1) * math.pi / 4; field.put(x * np.stack([np.cos(aa), np.sin(aa)], 1) * 1.3, a + 0.55, 0.9, 0, 0.15)      # the camera circles
    k = 0; a2 = a + 0.62 * d
    while a2 + k * 0.19 < b - 0.06: field.put(step(1.0, 1.0), a2 + k * 0.19 + r.normal(0, 0.008), 0.38 + 0.015 * k, (-0.35, 0.35)[k % 2], 0.12); k += 1
    d2 = b - a2; field.put(whoosh(d2, 0.985, 70, 2600, 1.8), a2, 1.0, 0, 0.0)

    # title: the heaviest thing in the film, then its echo dies
    field.put(thump(2.6, 98, 38, 0.6, 3.2), TITLE, 0.62, 0, 0.3); field.put(crash(1.5), TITLE, 1.1, 0, 0.9); field.put(flt(burst(2.4, 0.8), 90), TITLE, 0.8, 0, 0.7); field.put(drum('drums/bass/bdrum_fff_1', 3.0, 0.7, 700), TITLE, 0.6, 0, 0.5)

    # 7. morning, played completely straight
    a = cut('7_arm'); d = LEN - a; g = curve(d, 0, 0, 0.7, 1, d - 0.35, 1, d - 0.02, 0)[:, None]; close.put(wind(d, 170, 0.5) * g, a, 0.34, 0, 0.1); close.put(grains(d, 5, (250, 1400), 0.009, 0.8) * g, a, 0.13, 0, 0.3)
    d = 0.42; q = tt(d); ph = np.cumsum(np.interp(q, [0, 0.2, 0.42], [34, 58, 41]) * np.exp(wander(len(q), 30, -0.15, 0.15))) / SR; pulses = np.diff(np.floor(ph), prepend=0); body = modes(0.05, [265, 410, 640, 905], 0.007); cr = fftconvolve(pulses * r.uniform(0.6, 1, len(q)), body)[:len(q)]
    close.put(flt(cr, 150, 1700) * np.sin(np.pi * q / d) ** 0.7, CREAK, 0.17, 0.12, 0.15)
    fall = FLOOR; close.put(clickw(300), ARM, 0.26, 0.12, 0.1); close.put(norm(crash(0.8)[:, 0]) * 0.9 + 0, fall, 0.50, 0.15, 0.2); close.put(scrape(0.34, 110, 900, 60), fall + 0.12, 0.50, 0.2, 0.1)
    d = min(0.95, LEN - fall - 0.62); q = tt(d); ph = np.cumsum(np.interp(q, [0, d], [17, 6])) / SR; x = flt(noise(d), 110, 480) * (0.35 + 0.65 * np.sin(np.pi * ph) ** 6) * (1 - q / d) ** 0.7; close.put(x, fall + 0.52, 0.46, np.linspace(0.2, 0.55, len(q)), 0.1); close.put(knock(210, 0.022, 0.3, 0.6, 1100), fall + 0.52 + d - 0.03, 0.20, 0.55, 0.12)     # the bolt rolls off and stops
    far = field.dry + verb(field.wet, room([2.6, 2.1, 1.4, 0.7, 0.35], 0.03, ((0.09, 0.4, -0.7), (0.17, 0.3, 0.7)))); far *= np.interp(T, [FLASH + 0.12, FLASH + 0.35, FLASH + 1.2, EYES2, EYES2 + 0.1], [1, 0.07, 0, 0, 1])[:, None]      # the battle is gone in a blink
    return far + shop.dry + verb(shop.wet, room([0.45, 0.4, 0.32, 0.22, 0.12], 0.004, ((0.007, 0.5, -0.5), (0.013, 0.4, 0.5), (0.021, 0.3, -0.2)))) + close.dry + verb(close.wet, room([0.9, 0.8, 0.6, 0.35, 0.2], 0.01))


# ---------- music ----------
THEME = (57, 62, 60, 67, 65)      # A D C G F


def build_music():
    felt, orch, drums = Bus(), Bus(), Bus()

    def pno(m, at, g=1.0, d=3.0):
        x = flt(note('piano', m, d, True, 0.004, 1.2), 60, 1300, 1); x *= 0.1 / np.sqrt((x[:SR] ** 2).mean()); q = tt(len(x) / SR + 0.01)[:len(x)]; felt.put(x * (np.exp(-q / 2.2) * np.clip((len(q) - np.arange(len(q))) / (0.3 * SR), 0, 1))[:, None], at, 0.60 * g, 0, 0.35)

    def st(name, m, at, d, g=1.0, a=0.08, rel=0.25, soft=False, swell=None, pan=0.0, send=0.35, bend=None):
        x = note(name, m, d, soft, a, rel, bend=bend); x = x if swell is None else x * np.interp(np.linspace(0, 1, len(x)), np.linspace(0, 1, len(swell)), swell)[:, None]
        w = np.array([1 - max(0, pan), 1 + min(0, pan)]); orch.put(x * w, at, 0.5 * g, 0, send)

    def big(m, at, d, g, top=True, low=True):
        """The theme note at full size: low strings in octaves, higher ones above when the scene opens up."""
        at -= 0.05; d += 0.05
        if low: st('bass', m - 24, at, d, 0.95 * g, 0.05); st('cello', m - 12, at, d, 1.0 * g, 0.05, pan=0.25); st('cello', m - 12, at + 0.015, d, 0.55 * g, 0.09, soft=True, pan=0.4)
        st('viola', m, at, d, 0.75 * g, 0.07, pan=0.1)
        if top: st('violin', m + 12, at - 0.06, d, 0.62 * g, 0.09, pan=-0.35); st('violin', m, at, d, 0.5 * g, 0.09, soft=True, pan=-0.25)

    def boom(at, g, big_=False): drums.put(drum('drums/other/ethnic/giant/mallet/EthnicLargeMallet_hit_' + ('ff_2' if big_ else 'f_1'), 1.6, 0.86 * r.uniform(0.99, 1.01), 2200), at, 0.55 * g, 0, 0.35); drums.put(drum('drums/bass/bdrum_' + ('fff_2' if big_ else 'f_1'), 2.2, 0.85, 900), at, 0.6 * g, 0, 0.3)
    def tick(at, g, k): drums.put(drum('drums/tenor/tenor_lower/tenor_' + ('mf_1', 'mf_2', 'mf_3', 'mf_4')[k % 4], 0.6, 0.72, 1600), at, 0.32 * g, (-0.2, 0.25)[k % 2], 0.3)
    def chug(name, m, at, g, k): orch.put(note(name, m, 0.17, False, 0.002, 0.14, rr=k), at, 0.20 * g * r.uniform(0.85, 1.05), 0, 0.25)

    # 1. four notes while she works; the fifth when their eyes open
    c1 = cut('1a_hands', True)
    for m, f, g in zip(THEME, (0.24, 0.44, 0.64, 0.87), (0.85, 0.95, 0.85, 1.0)): pno(m, f * c1, g)
    pno(50, 0.44 * c1, 0.5); pno(48, 0.64 * c1, 0.45); st('cello', 50, 0.44 * c1, TAP1 - 0.44 * c1, 0.10, 0.9, 1.2, True); st('viola', 57, 0.64 * c1, TAP2 - 0.64 * c1, 0.07, 1.0, 1.0, True)
    end = cut('2_match') - EYES1; pno(THEME[4], EYES1, 1.1); pno(53, EYES1, 0.6); pno(57, EYES1 + 0.02, 0.45); st('cello', 41, EYES1 - 0.1, end, 0.22, 0.5, 0.2, True, (0.6, 1, 1.6)); st('viola', 60, EYES1, end - 0.05, 0.14, 0.5, 0.2, True, (0.6, 1, 1.6))

    # 2. grown up: the floor drops out
    a, w = cut('2_match'), cut('3a_walk'); boom(a, 1.1, True); d = w - a + 0.4
    for name, m, g in (('bass', 26, 0.9), ('bass', 38, 0.6), ('cello', 38, 0.8), ('cello', 45, 0.5)): st(name, m, a, d, g * 0.75, 0.04, 0.5, swell=(1, 0.75, 0.6, 0.9))
    st('viola', 57, a + 0.5, d - 0.5, 0.35, 1.0, 0.4, swell=(0.3, 1)); st('violin', 62, a + 1.0, d - 1.0, 0.28, 0.9, 0.4, swell=(0.2, 1), pan=-0.3)

    # 3a. the walk: a drum on every step, the theme low and wide; its fourth note is the explosion
    b = 0.6; end = cut('3b_horizon'); k = math.ceil((a + 1.1 - BOOM) / b)
    while BOOM + k * b < end - 0.05:
        t = BOOM + k * b; g = np.interp(t, [a, w, BOOM, end], [0.25, 0.55, 0.9, 0.85]); boom(t, g * (1.0 if k % 2 == 0 else 0.62), k % 4 == 0 and t > w)
        for j in range(2):
            if t + j * b / 2 > w - 0.4: chug('cellospic', (38, 38, 45, 38, 41, 38, 45, 43)[(2 * k + j) % 8], t + j * b / 2, g * (1.0 if j == 0 else 0.7), 2 * k + j); j == 0 and chug('basspic', 26, t, g, k)
        k += 1
    for m, kb, L in zip(THEME, (-3, -2, -1, 0, 2), (1, 1, 1, 2, (end - BOOM) / b - 2)): big(m, BOOM + kb * b, L * b - 0.02, 0.85 if kb < 0 else 0.95, top=kb >= 0)
    for m, kb, L in ((50, -3, 2), (53, -3, 1), (55, -1, 1), (48, 0, 2), (52, 0, 2), (50, 2, 2), (57, 2, 2)): st('cello', m, BOOM + kb * b, L * b, 0.42, 0.1, pan=0.3)

    # 3b. held breath: low tremolo, a slow climb
    c = cut('4a_run'); d = c - end; boom(end, 0.9, True)
    for name, m, g in (('bass', 26, 0.7), ('cellotrem', 38, 0.9), ('cellotrem', 45, 0.6), ('cellotrem', 50, 0.4)): st(name, m, end, d, g, 0.25, 0.1, swell=(0.35, 0.5, 1.15))
    st('viola', 57, end + 0.3, d - 0.3, 0.55, 0.6, 0.08, swell=(0.1, 0.35, 1.1), bend=(0, 0, 0, 1)); st('violin', 62, end + 0.3, d - 0.3, 0.5, 0.6, 0.08, swell=(0.1, 0.3, 1.2), bend=(0, 0, 0, 1), pan=-0.3)

    # 4a-b. run and fight: one drive under everything, four notes of the theme over it. The fifth never comes.
    e = cut('4b_clash'); f = cut('4c_save'); bt = (e - c) / 4
    for k in range(8): t = c + k * bt / 2; g = 0.7 + 0.5 * k / 8; chug('cellospic', (38, 38, 41, 38, 43, 38, 45, 48)[k], t, g, k); chug('violaspic', (50, 50, 53, 50, 55, 50, 57, 60)[k], t, 0.8 * g, k); k % 2 == 0 and (boom(t, 0.6 + 0.05 * k), chug('basspic', 26, t, g, k)); k % 2 and tick(t, 0.8 + 0.06 * k, k)
    st('cello', 45, c, e - c, 0.5, 0.2, 0.05, swell=(0.5, 1.2)); st('viola', 57, c, e - c, 0.45, 0.2, 0.05, swell=(0.4, 1.2)); st('bass', 26, c, e - c, 0.7, 0.05, 0.05)
    at = np.interp(np.arange(17), [0, 2, 6, 9, 11, 16], [e, CUT1, FIST, BOLT, FIELD, f]); marks = {0: 38, 2: 38, 6: 46, 9: 41, 11: 36}; m = 38      # the pulse leans so that a drum and a theme note fall on every blow
    for k in range(16): m = marks.get(k, m); chug('cellospic', m + (0, 0, 12, 0)[k % 4], at[k], 1.0 if k in marks else 0.75, k); chug('violaspic', m + 12 + (0, 7, 12, 7)[k % 4], at[k], 0.75, k); k in marks and boom(at[k], 1.05, True); k in (4, 13) and boom(at[k], 0.5)
    for i, (m, a, b, R) in enumerate(zip(THEME, (CUT1, FIST, BOLT, FIELD), (FIST, BOLT, FIELD, f), (38, 46, 41, 36))): L = b - a; big(m, a, L - 0.02, 1.0 + 0.05 * i); st('cello', R + 12, a, L, 0.4, 0.05, pan=0.3); st('viola', R + 19, a, L, 0.35, 0.06); st('bass', R - 12, a, L, 0.6, 0.04)
    st('bass', 26, e, CUT1 - e, 0.8, 0.03); st('cello', 45, e, CUT1 - e, 0.6, 0.05, swell=(0.6, 1.2))

    # 4c. time stops: the held note climbs with nowhere to go, and is cut
    d = FLASH - f; boom(f, 1.1, True); st('bass', 26, f, d, 0.8, 0.05, 0.02, swell=(1, 0.6, 1)); st('cellotrem', 38, f, d, 0.6, 0.2, 0.02, swell=(0.5, 0.5, 1.2))
    for name, m, g, p in (('cello', 57, 0.55, 0.3), ('viola', 62, 0.6, 0.1), ('violin', 67, 0.6, -0.3), ('violin', 62, 0.45, -0.4)): st(name, m, f, d, g, 0.15, 0.02, swell=(0.35, 0.45, 0.8, 1.35), bend=(0, 0, 0.5, 2, 5), pan=p)
    cutoff = FLASH + 0.03

    # 5. the piano again, alone and slow. It stops before the last note.
    a = cut('5b_bolt'); w = TAP3 - a
    for m, u, g in zip(THEME, (0.08, 0.32, 0.58, 0.82), (1.15, 1.25, 1.1, 1.3)): pno(m, a + u * w, g, 3.4)
    pno(50, a + 0.32 * w, 0.5, 3)

    # the last note, and what it wakes
    a, end = cut('6_charge'), TITLE - 0.13; pno(THEME[4], EYES2, 1.25, 3); pno(53, EYES2, 0.8, 3); pno(41, EYES2, 0.6, 3); d = a - EYES2
    for name, m, g in (('bass', 29, 0.7), ('cello', 41, 0.8), ('cello', 48, 0.6), ('viola', 57, 0.6), ('viola', 60, 0.5), ('violin', 65, 0.5)): st(name, m, EYES2 + 0.1, d, g, 0.3, 0.12, swell=(0.15, 0.4, 1.2))
    bt = (TITLE - a) / 10; root = (38, 38, 46, 46, 41, 41, 48, 48, 41, 41)
    for k in range(20):
        t = a + k * bt / 2; m = root[k // 2]; g = 0.85 + 0.35 * k / 20
        if t > end - 0.1: break
        chug('cellospic', m + (0, 0, 12, 0)[k % 4], t, g, k); chug('violaspic', m + 12 + (0, 7, 12, 7)[k % 4], t, 0.85 * g, k); k % 4 == 0 and boom(t, 1.1 * g, True); k % 4 == 2 and boom(t, 0.65 * g); k % 2 and tick(t, 0.8 * g, k)
    for i, m in enumerate(THEME):
        t = a + 2 * i * bt; L = min(2 * bt - 0.02, end - t); g = 1.0 + 0.06 * i; big(m, t, L, g); R = root[2 * i]
        for name, q, v in (('cello', R + 12, 0.45), ('viola', R + 16 if R in (46, 41, 48) else R + 15, 0.45), ('violin', R + 19 + 12, 0.42), ('bass', R - 12, 0.7)): st(name, q, t, L, v * g, 0.05, 0.1)

    # title: one hit, open and home (F)
    boom(TITLE, 1.5, True); drums.put(drum('drums/other/ethnic/giant/mallet/EthnicLargeMallet_hit_ff_1', 2.4, 0.6, 1200), TITLE, 0.9, 0, 0.6)
    for name, m, g in (('bass', 29, 1.0), ('cello', 41, 1.0), ('cello', 48, 0.8), ('viola', 53, 0.6), ('viola', 60, 0.5)): st(name, m, TITLE, 0.35, g, 0.01, 1.3, send=0.7)

    hall = room([2.6, 2.4, 2.0, 1.4, 0.8], 0.025, ((0.031, 0.3, -0.6), (0.043, 0.3, 0.6))); o = flt(orch.dry + drums.dry * 0.75, 32) + verb(flt(orch.wet + drums.wet * 0.7, 60, 7000), hall) * 0.75
    gate = np.ones(N); i, j = int(cutoff * SR), int(cut('5a_silence') * SR); gate[i:] = 0; k = int((EYES2 - 0.02) * SR); gate[k:] = 1; gate[k - 480:k] = np.linspace(0, 1, 480); gate[i - 720:i] = np.linspace(1, 0, 720)                                              # cut dead, reverb too
    g1, g2 = int((TITLE - 0.13) * SR), int(TITLE * SR); gate[g1:g2] *= np.interp(np.arange(g2 - g1), [0, (g2 - g1) * 0.4, g2 - g1], [1, 0.12, 0.05])                                                                                             # a breath before the title
    g3 = int(cut('7_arm') * SR); gate[g3 - SR // 2:g3] *= np.linspace(1, 0, SR // 2); gate[g3:] = 0
    fg = np.ones(N); i = int(cut('2_match') * SR); fg[i:int(cut('5b_bolt') * SR)] = 0; i = int((a + 0.8) * SR); fg[i:] = 0
    small = room([1.3, 1.2, 0.9, 0.6, 0.3], 0.012); return o * gate[:, None] * 0.62, (felt.dry + verb(felt.wet, small)) * fg[:, None]


# ---------- mix ----------
def limiter(x, ceil=-1.6, rel=0.18):
    """Turns loud moments down smoothly, ahead of time, so nothing clips between samples either."""
    c = db(ceil); pk = np.abs(np.stack([resample_poly(x[:, k], 4, 1) for k in (0, 1)], 1)).max(1); m = SR // 1000; b = pk[:len(pk) // (4 * m) * 4 * m].reshape(-1, 4 * m).max(1); need = np.minimum(1, c / np.maximum(b, 1e-6)); need = minimum_filter1d(need, 7); g = np.empty_like(need); s = 1.0; k = math.exp(-0.001 / rel)
    for i, v in enumerate(need): s = min(v, 1 - (1 - s) * k); g[i] = s
    return np.interp(np.arange(len(x)) / m, np.arange(len(g)) + 0.5, uniform_filter1d(g, 5))


def loudness(x):
    """Integrated loudness in LUFS (ITU-R BS.1770)."""
    from scipy.signal import lfilter
    y = lfilter([1.53512485958697, -2.69169618940638, 1.19839281085285], [1, -1.69065929318241, 0.73248077421585], x, axis=0); y = lfilter([1, -2, 1], [1, -1.99004745483398, 0.99007225036621], y, axis=0); h = SR // 10; e = (y[:len(y) // h * h] ** 2).sum(1).reshape(-1, h).mean(1); e = np.convolve(e, np.ones(4) / 4, 'valid')
    l = -0.691 + 10 * np.log10(e + 1e-12); q = l > -70; rel = -0.691 + 10 * np.log10(e[q].mean()) - 10; return -0.691 + 10 * np.log10(e[q & (l > rel)].mean())


def master(x, target=-16.0):
    g = 1.0
    for _ in range(5): c = limiter(x * g) * g; g *= db(target - loudness(x * c[:, None]))
    return limiter(x * g) * g


def save(name, x): wavfile.write(f'{OUT}/{name}.wav', SR, (np.clip(x, -1, 1) * 32767 + r.uniform(-0.5, 0.5, x.shape)).round().astype(np.int16))


def main():
    fetch(); fx = build_effects(); orch, felt = build_music()
    env = np.sqrt(uniform_filter1d((flt(fx, 60, 4000) ** 2).sum(1), int(0.05 * SR))); duck = 1 / (1 + (env / 0.40) ** 1.5) ** 0.33; duck = uniform_filter1d(minimum_filter1d(duck, int(0.06 * SR)), int(0.12 * SR)); mus = orch * 3.4 * duck[:, None] + felt      # the music steps back under the big hits
    mix = fx + mus; g = master(mix)[:, None]; save('mix', mix * g); save('music', mus * g); save('effects', fx * g); g2 = master(fx, -18.0)[:, None]; save('mix_no_music', fx * g2)
    print('%.2f s  %.1f LUFS  peak %.2f dB' % (len(mix) / SR, loudness(mix * g), 20 * np.log10(np.abs(mix * g).max())))


if __name__ == '__main__': main()
