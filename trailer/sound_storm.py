"""Sound for the storm shot, synthesised from scratch: rain, wind, rain on metal, heavy steps, neck servos, thunder. No music.

  python sound_storm.py <out.wav> [seconds]
"""
import sys, math
import numpy as np
from scipy.signal import butter, sosfilt, fftconvolve
from scipy.io import wavfile

SR = 48000; CYCLE = 1.2; r = np.random.default_rng(7)
D = float(sys.argv[2]) if len(sys.argv) > 2 else 6.5; N = int(SR * D); t = np.arange(N) / SR; mix = np.zeros((N, 2))


def flt(x, lo=None, hi=None, o=2):
    if lo: x = sosfilt(butter(o, lo, 'high', fs=SR, output='sos'), x, axis=0)
    if hi: x = sosfilt(butter(o, hi, 'low', fs=SR, output='sos'), x, axis=0)
    return x


def put(s, at, pan=0.0, g=1.0):
    i = int(at * SR); j = max(0, -i); i = max(i, 0); n = min(len(s) - j, N - i)
    if n > 0: a = (pan + 1) * math.pi / 4; mix[i:i + n, 0] += s[j:j + n] * math.cos(a) * g; mix[i:i + n, 1] += s[j:j + n] * math.sin(a) * g


def ring(freqs, dec, n): q = np.arange(n) / SR; return sum(a * np.sin(2 * np.pi * f * q + r.random() * 6) * np.exp(-q / (dec * d)) for f, a, d in freqs)


# rain: a wide wash with slow gusts, plus thousands of single drops
gust = 0.75 + 0.25 * np.sin(t * 0.9 + 0.5) * np.sin(t * 0.37 + 2); slow = np.interp(t, np.linspace(0, D, 14), r.uniform(0.75, 1.15, 14))
for c in (0, 1): w = r.standard_normal(N); mix[:, c] += (flt(w, 900, 7500) * 0.115 + flt(w, 200, 900) * 0.060) * gust * slow
for _ in range(int(D * 420)): f = r.uniform(1800, 8500); n = int(SR * r.uniform(0.002, 0.008)); q = np.arange(n) / SR; put(np.sin(2 * np.pi * f * q) * np.exp(-q * 700) * r.random() ** 3, r.uniform(0, D), r.uniform(-1, 1), 0.10)
for _ in range(int(D * 34)): f = r.uniform(900, 3200); put(ring([(f, 1, 1), (f * 2.76, 0.5, 0.6), (f * 5.4, 0.25, 0.35)], r.uniform(0.012, 0.05), int(SR * 0.16)), r.uniform(0, D), r.uniform(-0.35, 0.35), 0.045 * r.random() ** 1.5 * 2)     # on their shoulders
w = flt(np.cumsum(r.standard_normal(N)) * 0.02, 25, 240); mix += (w / np.abs(w).max() * (0.10 + 0.06 * np.sin(t * 1.3 + 1)))[:, None]


def step(weight, tone):
    n = int(SR * 0.55); q = np.arange(n) / SR; no = r.standard_normal(n); thud = np.sin(2 * np.pi * (46 * q + 26 * (1 - np.exp(-q * 34)) / 34 * 2.0)) * np.exp(-q * 13) * 0.95 * weight; crunch = flt(no, 700, 4200) * np.exp(-q * 34) * 0.42; splash = flt(r.standard_normal(n), 1500, 9000) * np.exp(-((q - 0.055) / 0.05) ** 2) * 0.20
    clank = ring([(tone, 0.8, 1), (tone * 1.51, 0.6, 0.8), (tone * 2.34, 0.45, 0.6), (tone * 3.87, 0.25, 0.4)], 0.055, n) * 0.17; toe = np.roll(flt(no, 400, 2600) * np.exp(-q * 45) * 0.16, int(0.13 * SR)); return thud + crunch + splash + clank + toe


for who, off, pan, tone, wt in ((0.02, 0.0, -0.32, 214, 1.0), (0.41 + 0.035 / CYCLE, 0.0, 0.32, 251, 0.92)):
    for k in range(-1, int(D / CYCLE * 2) + 2):
        at = (k * 0.5 - who) * CYCLE + 0.045
        if -0.2 < at < D: put(step(wt, tone * r.uniform(0.97, 1.03)), at, pan, (0.27 + 0.22 * at / D))


def servo(d, f0, f1):
    n = int(SR * d); q = np.linspace(0, 1, n); f = f0 + (f1 - f0) * np.sin(q * np.pi) ** 0.8; p = 2 * np.pi * np.cumsum(f) / SR; return (np.sin(p) + 0.5 * np.sin(2.01 * p) + 0.3 * np.sign(np.sin(p * 0.5))) * np.sin(np.pi * q) ** 0.6


put(flt(servo(0.50, 170, 330), 150, 2600), 2.10, 0.30, 0.050); put(flt(servo(0.45, 150, 280), 150, 2400), 3.20, -0.30, 0.038); put(flt(servo(0.55, 165, 300), 150, 2600), 3.95, 0.30, 0.045)

# lightning on frame 104, thunder right on its heels
at = 104 / 24; n = int(SR * (D - at)); q = np.arange(n) / SR; cr = np.zeros(n)
for _ in range(46): i = int(abs(r.normal(0.10, 0.13)) * SR); m = min(n - i, int(SR * 0.09)); m > 0 and cr.__setitem__(slice(i, i + m), cr[i:i + m] + r.standard_normal(m) * np.exp(-np.arange(m) / SR * r.uniform(40, 130)) * r.uniform(0.2, 1))
b = flt(np.cumsum(r.standard_normal(n)), 28, 150); b /= np.abs(b).max(); roll = b * (np.exp(-q / 1.5) * (1 - np.exp(-q * 9)) * (1 + 0.45 * np.sin(q * 9 + 1) * np.sin(q * 3.3))); mid = flt(r.standard_normal(n), 120, 900) * np.exp(-q / 0.55) * (1 - np.exp(-q * 14)) * 0.4
th = flt(cr, 180, 7000) * 0.62 + roll * 1.05 + mid * 0.55; put(th, at + 0.05, -0.08, 0.95); put(np.roll(th, 900) * 0.6, at + 0.05, 0.5, 0.5)

# one shared wet, open space
ir = r.standard_normal((int(SR * 1.3), 2)) * np.exp(-np.arange(int(SR * 1.3)) / SR * 4.2)[:, None]; ir = flt(ir, 180, 3800); ir /= np.sqrt((ir ** 2).sum(0)); wet = np.stack([fftconvolve(mix[:, c], ir[:, c])[:N] for c in (0, 1)], 1); mix = mix + wet * 0.20
mix *= np.minimum(1, t / 0.35)[:, None] * np.minimum(1, (D - t) / 0.03)[:, None]; mix = np.tanh(mix * 1.35); mix *= 0.89 / np.abs(mix).max(); wavfile.write(sys.argv[1], SR, (mix * 32767).astype(np.int16)); print('peak ok, %.2f s' % D)
