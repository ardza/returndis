"""The edit. Joins every shot into one film; whatever is not rendered yet falls back to the rough version, so there is always a whole film.

  python edit.py                       the film: trailer/rough_cut.mp4
  python edit.py animatic              only the grey rough version: trailer/animatic.mp4
  python edit.py title <tier> <width> <samples> <fps> [t0 t1] [force]     renders the title letters

Pictures come from <scratch>/shots/<tier>/<shot id>/<film frame number, 5 digits>.jpg, tiers in order of preference: real, animatic.
Any frame rate will do: a missing frame holds the one before it, never a blend of two.
"""
import sys, os, json, subprocess, math
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__)); OUT = os.environ.get('TRAILER_OUT', '/tmp/claude-0/s/732749002963/scratchpad/trailer'); FONT = '/usr/share/fonts/opentype/inter/InterDisplay-Black.otf'


def title_table():
    sys.path.insert(0, HERE); from act import Shot, main, LK, V, U, box, stage, plain, glow, seg, hit, shake, Euler, bpy, material, sm, clamp

    class Title(Shot):
        """Heavy worn steel, cast, scratched and wet. The ampersand is brass, like the bolt."""
        def build(self):
            S, R = self.S, self.real; font = bpy.data.fonts.load(FONT); steel = LK.metal('tsteel', (0.40, 0.42, 0.46, 1), 0.34, 1.0, 0.8) if R else plain('ts', (0.55, 0.55, 0.57, 1), 0.5); brass = LK.metal('tbrass', (0.80, 0.46, 0.13, 1), 0.28, 1.0, 0.6) if R else plain('tb', (0.85, 0.5, 0.1, 1), 0.5); self.root = V((0, 0, 0)); x = 0; L = []
            for ch in 'NUTS & BOLTZ':
                if ch == ' ': x += 6.2; continue
                c = bpy.data.curves.new('t', 'FONT'); c.body = ch; c.font = font; c.size = 20; c.extrude = 1.7; c.bevel_depth = 0.42; c.bevel_resolution = 1; c.resolution_u = 6; o = bpy.data.objects.new('t' + ch, c); bpy.context.scene.collection.objects.link(o); o.parent = stage(); o.rotation_mode = 'QUATERNION'; o.rotation_quaternion = Euler((math.pi / 2, 0, 0)).to_quaternion(); c.materials.append(brass if ch == '&' else steel); bpy.context.view_layer.update(); w = o.dimensions.x / U if False else max(v[0] for v in o.bound_box) - min(v[0] for v in o.bound_box); o.location = (x - min(v[0] for v in o.bound_box), 0, 0); x += w + 1.15; L.append(o)
            for o in L: o.location.x -= x / 2
            self.w = x; S.world((0.10, 0.18, 0.22), 0.10)
        def pose(self, t):
            u = t - 36.4; on = seg(t, 36.45, 36.55); k = u / 2.4; S = self.S; S.area('front', (-10, -170, 60), (0, 0, 6), 150, 420 * on, (1.0, 0.84, 0.68)); S.area('sweep', (-150 + 300 * seg(t, 36.5, 38.4), -60, 46), (-75 + 150 * seg(t, 36.5, 38.4), 0, 6), 24, 45 * on, (1.0, 0.70, 0.40)); S.area('back', (10, 60, 50), (0, 0, 6), 60, 60 * on, (0.35, 0.65, 0.85)); S.area('low', (0, -60, -30), (0, 0, 6), 40, 9 * on, (1.0, 0.35, 0.10)); j = shake(t, 1.0 * math.exp(-u * 6), 16); S.view(V((0, -222 + 14 * k, 2)) + j, V((0, 0, 7.2)) + j, 36 * 1.0 * (150 / self.w))
        def paint(self, p, t):
            u = t - 36.4; p.backdrop((0.004, 0.006, 0.007)); p.puff((-60, 30, -4), 50, 0, (0.03, 0.035, 0.04), 0.5 * sm(u * 2), 2, u * 0.1, (0.7, 0.35, 0.15), soft=60); p.puff((50, 30, -8), 60, 0, (0.03, 0.035, 0.04), 0.5 * sm(u * 2), 5, -u * 0.1, (0.7, 0.35, 0.15), soft=60); p.burst(u - 0.06, (0, -6, 4), 220, 150, 3, w=0.16, life=1.3, g=60, dirn=(0, -0.2, 0.2)); p.embers(t, (-90, 90, -30, 30), 60, 60, wind=(4, 0, 8), col=(3.0, 1.1, 0.25), w=0.16)
            return p.finish(exp=1.25, bloom=0.10, vig=0.5, f=round(t * 24), fade=float(1 - sm((t - 38.45) / 0.35)) if t > 38.45 else 1.0, flash=0.35 * math.exp(-max(u - 0.04, 0) * 18) if u >= 0.04 else 0)
    return {'title': Title}


def frames(shot, order):
    """The best tier that has this shot, as {film frame: path}. Half-finished real shots are used where they exist and patched with rough ones."""
    f0, f1 = round(shot['in'] * 24), round(shot['out'] * 24); got = {}
    for tier in order:
        d = f'{OUT}/shots/{tier}/{shot["id"]}'
        if os.path.isdir(d): got[tier] = sorted(int(f[:5]) for f in os.listdir(d) if f.endswith('.jpg') and f[:5].isdigit() and f0 <= int(f[:5]) < f1)
    fs = got.get('real') or []; done = min((fs[-1] - fs[0] + 3) / (f1 - f0), 2.15 * len(fs) / (f1 - f0)) if fs else 0      # the whole length, at 12 pictures a second or better
    if done < 0.9 and 'animatic' in got and 'PART' not in os.environ: got['real'], n = [], got.get('real')          # no jumping between real and grey inside one shot (PART=1 allows it)
    if len(got.get('night') or []) < f1 - f0: got.pop('night', None)          # the night version of a shot counts only when every frame is there
    else: got['real'] = []
    out = {}
    for tier in order[::-1]:
        fs = got.get(tier) or []; gap = 6 if tier in ('real', 'night') else 99
        for a, b in zip(fs, fs[1:] + [f1 if fs and f1 - fs[-1] <= gap else (fs[-1] + 1 if fs else f1)]):
            for f in range(a, b if b - a <= gap else a + 1): out[f] = (tier, a, b if b in fs else a)
    return out, {t: len(v) for t, v in got.items()}


def build(order, dst, W=1280):
    import cv2
    P = json.load(open(HERE + '/timeline.json')); H = round(W / 2.39 / 2) * 2; N = round(P['length'] * 24); wav = f'{OUT}/mix.wav'; snd = ['-i', wav] if os.path.exists(wav) else ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo']
    ff = subprocess.Popen(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'bgr24', '-s', f'{W}x{H}', '-r', '24', '-i', '-', *snd, '-map', '0:v', '-map', '1:a', '-t', f'{N / 24:.3f}', '-c:v', 'libx264', '-profile:v', 'high', '-level', '4.0', '-preset', 'slow', '-crf', '17', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', dst + '.part.mp4'], stdin=subprocess.PIPE)
    memo = {}
    def get(p):
        if p not in memo:
            if len(memo) > 6: memo.pop(next(iter(memo)))
            im = cv2.imread(p); im = np.zeros((H, W, 3), np.uint8) if im is None else im; memo[p] = im if im.shape[:2] == (H, W) else cv2.resize(im, (W, H), interpolation=cv2.INTER_LANCZOS4)
        return memo[p]
    src = {}; report = []
    for s in P['shots']:
        o, n = frames(s, order); src.update({f: (s['id'], *v) for f, v in o.items()}); a, b = round(s['in'] * 24), round(s['out'] * 24); report.append((s['id'], b - a, sum(o.get(f, ('',))[0] in ('real', 'night') for f in range(a, b)), sum(f not in o for f in range(a, b)), n))
    for f in range(N):
        im = np.zeros((H, W, 3), np.uint8)
        if f in src: id, tier, a, b = src[f]; p = lambda q: f'{OUT}/shots/{tier}/{id}/{q:05d}.jpg'; im = get(p(a))                      # hold the frame: blending two pictures leaves ghosts
        ff.stdin.write(im.tobytes())
    ff.stdin.close(); ff.wait(); os.replace(dst + '.part.mp4', dst); print('wrote', dst, 'with sound' if len(snd) == 2 else 'silent')
    for id, n, r, miss, got in report: print(f'  {id:12s} {n:4d} frames, {r:4d} real, {miss:3d} missing   {got}')


if __name__ == '__main__':
    if len(sys.argv) > 2 and sys.argv[1] == 'title': T = title_table(); from act import main; main(T)
    elif len(sys.argv) > 1 and sys.argv[1] == 'animatic': build(['animatic'], f'{OUT}/animatic.mp4', 960)
    else: build(['night', 'real', 'animatic'], f'{OUT}/rough_cut.mp4')
