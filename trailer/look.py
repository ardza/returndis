"""Materials, lights and render settings shared by all trailer shots (Blender Cycles on the CPU)."""
import math, os
import bpy
from mathutils import Vector


class N:
    """Tiny helper to build shader node trees without boilerplate."""
    def __init__(self, tree): self.t = tree
    def __call__(self, kind, _set=None, _out=0, **ins):
        n = self.t.nodes.new(kind)
        for k, v in (_set or {}).items(): setattr(n, k, v)
        for k, v in ins.items(): self.put(n, k, v)
        return n
    def put(self, n, k, v):
        s = n.inputs[int(k[1:])] if k[0] == 'i' and k[1:].isdigit() else n.inputs[k.replace('_', ' ')]
        if isinstance(v, bpy.types.NodeSocket): self.t.links.new(v, s)
        elif isinstance(v, bpy.types.Node): self.t.links.new(v.outputs[0], s)
        else: s.default_value = v
    def math(self, op, a, b=0.0, c=0.0, clamp=False): return self('ShaderNodeMath', {'operation': op, 'use_clamp': clamp}, i0=a, i1=b, i2=c).outputs[0]
    def mul(self, a, b): return self.math('MULTIPLY', a, b)
    def add(self, a, b): return self.math('ADD', a, b)
    def ramp(self, x, lo, hi, a=0.0, b=1.0): return self('ShaderNodeMapRange', {'interpolation_type': 'SMOOTHSTEP'}, i0=x, i1=lo, i2=hi, i3=a, i4=b).outputs[0]
    def mix(self, k, a, b):
        n = self.t.nodes.new('ShaderNodeMix'); n.data_type = 'RGBA'; ins = [s for s in n.inputs if s.enabled]
        for s, v in zip(ins, (k, a, b)):
            if isinstance(v, bpy.types.NodeSocket): self.t.links.new(v, s)
            else: s.default_value = v
        return [o for o in n.outputs if o.enabled][0]
    def noise(self, vec, scale, detail=3, rough=0.55, dist=0.0): return self('ShaderNodeTexNoise', Vector=vec, Scale=scale, Detail=detail, Roughness=rough, Distortion=dist).outputs[0]
    def scale(self, vec, s, off=(0, 0, 0)): return self('ShaderNodeMapping', Vector=vec, Scale=s, Location=off).outputs[0]


def lin(h, k=1.0):
    h = h.lstrip('#'); c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(k * (v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4) for v in c) + (1,)


def material(name):
    m = bpy.data.materials.new(name); m.use_nodes = True; t = m.node_tree; t.nodes.clear(); n = N(t); out = n('ShaderNodeOutputMaterial')
    return m, n, out


TEX = os.environ.get('TRAILER_TEX', '/tmp/trailer_tex')


def img(n, name, uv, non_color=True):
    p = f'{TEX}/{name}.png'; i = bpy.data.images.get(f'{name}.png') or bpy.data.images.load(p); i.colorspace_settings.name = 'Non-Color' if non_color else 'sRGB'
    return n('ShaderNodeTexImage', {'image': i}, Vector=uv)


def split(n, c): s = n('ShaderNodeSeparateColor', i0=c); return s.outputs[0], s.outputs[1], s.outputs[2]


def worn(n):
    """Texture space in robot units with a different offset per part, plus the shared maps on it."""
    uv = n('ShaderNodeUVMap').outputs[0]; r = n('ShaderNodeObjectInfo').outputs['Random']; o = n('ShaderNodeCombineXYZ', X=n.mul(r, 37.0), Y=n.mul(r, 91.0)).outputs[0]
    v = n('ShaderNodeVectorMath', {'operation': 'ADD'}, i0=uv, i1=o).outputs[0]; at = lambda k: n('ShaderNodeVectorMath', {'operation': 'SCALE'}, i0=v, Scale=k).outputs[0]
    return at, split(n, img(n, 'wear', at(1 / 14)).outputs[0]), split(n, img(n, 'wear', at(1 / 61)).outputs[0])[1]


def beads(n, at, k=1 / 11): return img(n, 'beads', at(k)).outputs[0]


def paint(name, col, metallic=0.55, rough=0.36, wet=1.0, wearc=(0.40, 0.41, 0.43, 1), grime=0.75, chips=1.0, coat=1.0):
    """Painted armor that has been through a war: chips to bare steel where the noise and the edges agree, scratches, soot, oil and rain running down."""
    m, n, out = material(name); at, (scr, mid, fine), big = worn(n); wear = n('ShaderNodeAttribute', {'attribute_name': 'wear'}).outputs['Fac']; dk = lambda k: tuple(v * k for v in col[:3]) + (1,); pos = n('ShaderNodeNewGeometry').outputs['Position']
    run = split(n, img(n, 'wear', n.scale(n('ShaderNodeUVMap').outputs[0], (0.32, 0.025, 1))).outputs[0])[1]; nz = n('ShaderNodeSeparateXYZ', i0=n('ShaderNodeNewGeometry').outputs['Normal']).outputs[2]
    k = n.add(n.mul(wear, 0.34), n.add(n.mul(mid, 0.62), n.mul(fine, 0.30))); edge = n.ramp(k, 0.80, 0.86); lipc = n.ramp(k, 0.765, 0.80); bare = n.mul(n.math('MAXIMUM', edge, n.mul(scr, 0.55)), chips)
    dirt = n.mul(n.math('MAXIMUM', n.ramp(big, 0.40, 0.66), n.mul(n.ramp(run, 0.50, 0.72), 0.75)), grime); soot = n.mul(n.ramp(nz, 0.2, -0.5), 0.5)
    c = n.mix(n.mul(n.ramp(mid, 0.3, 0.75), 0.30), col, dk(0.62)); c = n.mix(dirt, c, (col[0] * 0.10 + 0.006, col[1] * 0.10 + 0.005, col[2] * 0.10 + 0.004, 1)); c = n.mix(soot, c, dk(0.12)); c = n.mix(n.mul(lipc, 0.8), c, dk(0.25)); c = n.mix(bare, c, wearc)
    r = n.add(n.add(rough - 0.06, n.mul(mid, 0.24)), n.mul(dirt, 0.22)); b0 = n('ShaderNodeBump', Strength=0.5, Distance=0.0016, Height=n.add(n.mul(bare, -1.0), n.add(n.mul(fine, 0.35), n.mul(big, 0.5)))).outputs[0]
    kw = dict(Coat_Normal=n('ShaderNodeBump', Strength=1.0, Distance=0.010, Height=n.add(beads(n, at), n.mul(run, 0.35)), Normal=b0).outputs[0]) if wet else {}
    n.put(out, 'Surface', n('ShaderNodeBsdfPrincipled', Base_Color=c, Metallic=n.math('MAXIMUM', bare, metallic), Roughness=r, Normal=b0, Coat_Weight=n.mul(n.math('SUBTRACT', 1.0, n.mul(dirt, 0.6)), coat), Coat_Roughness=0.08, Coat_IOR=1.45, **kw).outputs[0]); return m


def metal(name, col, rough=0.3, wet=1.0, dirt=0.6):
    m, n, out = material(name); at, (scr, mid, fine), big = worn(n); c = n.mix(n.mul(n.ramp(n.add(n.mul(mid, 0.5), n.mul(big, 0.5)), 0.42, 0.68), dirt), col, tuple(v * 0.25 for v in col[:3]) + (1,))
    b0 = n('ShaderNodeBump', Strength=0.35, Distance=0.0012, Height=n.add(fine, n.mul(scr, -1.0))).outputs[0]; kw = dict(Coat_Weight=0.6, Coat_Roughness=0.06, Coat_Normal=n('ShaderNodeBump', Strength=1.0, Distance=0.010, Height=beads(n, at), Normal=b0).outputs[0]) if wet else {}
    n.put(out, 'Surface', n('ShaderNodeBsdfPrincipled', Base_Color=c, Metallic=1.0, Roughness=n.add(rough - 0.1, n.mul(mid, 0.35)), Normal=b0, **kw).outputs[0]); return m


def plain(name, col, rough=0.6, metallic=0.0, coat=0.0):
    m, n, out = material(name); n.put(out, 'Surface', n('ShaderNodeBsdfPrincipled', Base_Color=col, Roughness=rough, Metallic=metallic, Coat_Weight=coat, Coat_Roughness=0.05).outputs[0]); return m


def fabric(name, col, wet=1.0):
    m, n, out = material(name); vec = n('ShaderNodeTexCoord').outputs['Object']; a = n.noise(vec, 1.1, 5); w = n('ShaderNodeTexWave', {'bands_direction': 'DIAGONAL'}, Vector=vec, Scale=5.5, Distortion=0.3).outputs[0]
    c = n.mix(n.ramp(a, 0.35, 0.7), col, tuple(v * 0.35 for v in col[:3]) + (1,)); b = n('ShaderNodeBump', Strength=0.6, Distance=0.004, Height=n.add(w, n.mul(a, 1.5))).outputs[0]
    n.put(out, 'Surface', n('ShaderNodeBsdfPrincipled', Base_Color=c, Roughness=n.ramp(a, 0.3, 0.7, 0.35, 0.7), Normal=b, Coat_Weight=0.3 * wet, Coat_Roughness=0.2).outputs[0]); return m


def glow(name, col, power):
    m, n, out = material(name); n.put(out, 'Surface', n('ShaderNodeEmission', Color=col, Strength=power).outputs[0]); return m


def lamp(name, col, power, wet=1.0):
    """A light strip behind frosted, scratched, rain-beaded glass: bright in the middle, falling off at the edges, never a flat sticker."""
    m, n, out = material(name); at, (scr, mid, fine), big = worn(n); face = n('ShaderNodeLayerWeight', Blend=0.5).outputs['Facing']; core = n.ramp(face, 0.75, 0.05, 0.10, 1.0); wear = n('ShaderNodeAttribute', {'attribute_name': 'wear'}).outputs['Fac']
    k = n.mul(n.mul(core, n.ramp(mid, 0.25, 0.75, 1.15, 0.45)), n.mul(n.ramp(scr, 0, 1, 1.0, 0.5), n.ramp(wear, 0.0, 1.0, 1.0, 0.25))); b0 = n('ShaderNodeBump', Strength=1.0, Distance=0.010, Height=beads(n, at)).outputs[0]
    n.put(out, 'Surface', n('ShaderNodeBsdfPrincipled', Base_Color=(0.02, 0.05, 0.06, 1), Roughness=0.12, Normal=b0, Emission_Color=col, Emission_Strength=n.mul(k, power)).outputs[0]); return m


def eye(name, col, power=5.0):
    """A lens set behind the visor glass: a small hot core, fine rings around it, soft falloff inside the slanted shape. Node 'bright' dims or flares it."""
    m, n, out = material(name); u = n('ShaderNodeAttribute', {'attribute_name': 'eu'}).outputs['Fac']; v = n('ShaderNodeAttribute', {'attribute_name': 'ev'}).outputs['Fac']; b = n('ShaderNodeValue'); b.name = 'bright'; b.outputs[0].default_value = 1.0
    r = n.math('MAXIMUM', n.math('ABSOLUTE', u), n.math('ABSOLUTE', v)); shape = n.ramp(r, 1.02, 0.80); d = n.math('SQRT', n.add(n.mul(u, u), n.mul(v, v))); core = n.ramp(d, 0.62, 0.10); ring = n.ramp(n.math('ABSOLUTE', n.math('SUBTRACT', n.math('FRACT', n.mul(d, 3.4)), 0.5)), 0.30, 0.46, 1.0, 0.45); halo = n.ramp(r, 1.28, 0.9, 0.0, 0.05)
    k = n.add(n.mul(n.mul(shape, ring), n.add(n.mul(core, 1.1), 0.34)), halo); hot = tuple(c ** 1.1 + (1 - c) * 0.22 for c in col[:3]) + (1,); em = n('ShaderNodeEmission', Color=n.mix(core, col, hot), Strength=n.mul(n.mul(k, power), b.outputs[0])).outputs[0]
    gl = n('ShaderNodeBsdfPrincipled', Base_Color=(0.004, 0.006, 0.010, 1), Roughness=0.10, Coat_Weight=1.0, Coat_Roughness=0.04).outputs[0]; n.put(out, 'Surface', n('ShaderNodeAddShader', i0=gl, i1=em).outputs[0]); return m


def wetcloth(name, col, glowcol, kind, power=2.5):
    """Heavy woven cloth, soaked and dirty: visible weave, creases, darker wet hem, torn threads at the edge, and the lit edge of the poncho or scarf."""
    m, n, out = material(name); at, (scr, mid, fine), big = worn(n); uv = n('ShaderNodeUVMap').outputs[0]; u = n('ShaderNodeAttribute', {'attribute_name': 'cu'}).outputs['Fac']; v = n('ShaderNodeAttribute', {'attribute_name': 'cv'}).outputs['Fac']; dk = lambda k: tuple(c * k for c in col[:3]) + (1,)
    c = n.mix(n.mul(n.ramp(big, 0.32, 0.62), 0.75), col, dk(0.30)); c = n.mix(n.mul(n.ramp(mid, 0.45, 0.75), 0.45), c, dk(0.40)); c = n.mix(n.mul(n.ramp(v, 0.5, 1.0), 0.65), c, tuple(q * 0.22 + 0.004 for q in col[:3]) + (1,))
    wv = lambda ax: n('ShaderNodeTexWave', {'bands_direction': ax}, Vector=uv, Scale=2.3, Distortion=0.35, Detail=1.0).outputs[0]; weave = n.math('MAXIMUM', wv('X'), wv('Y')); crease = n('ShaderNodeTexNoise', {'noise_type': 'RIDGED_MULTIFRACTAL'}, Vector=n.scale(uv, (0.16, 0.10, 1)), Scale=1.0, Detail=3).outputs[0]
    h = n.add(n.mul(weave, 0.30), n.add(n.mul(crease, 0.8), n.mul(mid, 0.5))); b = n('ShaderNodeBump', Strength=0.45, Distance=0.006, Height=h).outputs[0]; c = n.mix(n.mul(n.math('SUBTRACT', 1.0, weave), 0.35), c, dk(0.25)); lit = 0.0
    if kind == 'poncho': lit = n.mul(n.ramp(n.math('ABSOLUTE', n.math('SUBTRACT', v, 0.915)), 0.013, 0.007), n.ramp(mid, 0.70, 0.45, 0.25, 1.0))
    elif kind == 'scarf': lit = n.mul(n.ramp(n.math('ABSOLUTE', n.math('SUBTRACT', v, 0.93)), 0.016, 0.009), 0.9)
    bs = n('ShaderNodeBsdfPrincipled', Base_Color=c, Metallic=0.0, Roughness=n.math('MULTIPLY_ADD', big, 0.35, 0.42), Specular_IOR_Level=0.7, Normal=b, Sheen_Weight=0.25, Sheen_Roughness=0.4, Coat_Weight=n.ramp(big, 0.35, 0.65, 0.05, 0.45), Coat_Roughness=0.25, Coat_Normal=b, Emission_Color=glowcol, Emission_Strength=n.mul(lit, power) if kind != 'hood' else 0.0).outputs[0]
    if kind != 'hood': thr = n('ShaderNodeTexNoise', Vector=n.scale(uv, (3.2, 0.35, 1)), Scale=1.0, Detail=1).outputs[0]; k = n.math('GREATER_THAN', v, n.math('MULTIPLY_ADD', thr, 0.075, 0.945)); bs = n('ShaderNodeMixShader', i0=k, i1=bs, i2=n('ShaderNodeBsdfTransparent').outputs[0]).outputs[0]
    n.put(out, 'Surface', bs); return m


def suit_slots(hexcol, accent, wet=1.0, glow_power=2.5):
    """The material list in the order used by hero.js, plus brass and the panel gap. The colors are the ones on the character sheet."""
    c8 = lambda h: [int(h.lstrip('#')[i:i + 2], 16) for i in (0, 2, 4)]; hx = lambda c: '#' + ''.join('%02x' % int(min(255, v)) for v in c); mx = lambda a, b, k: [p + (q - p) * k for p, q in zip(a, b)]
    s, a = c8(hexcol), c8(accent); g = lin(accent); tint = tuple(v ** 1.35 for v in g[:3]) + (1,); drift = accent == '#5dffc3'; cl = mx(a, (16, 20, 46), 0.2); cl = (0.13, 0.43, 0.28, 1) if drift else (0.20, 0.33, 0.62, 1)
    slots = Slots([paint('shell', (0.050, 0.072, 0.155, 1) if drift else (0.014, 0.125, 0.56, 1), wet=wet, metallic=0.35, grime=0.6), paint('shell2', (0.030, 0.040, 0.080, 1) if drift else (0.022, 0.052, 0.17, 1), wet=wet, rough=0.42), metal('frame', lin('#3a435c'), 0.38, wet), metal('steel', lin('#92a0ba'), 0.28, wet), metal('gun', lin('#545f78'), 0.35, wet), lamp('glow', tint, glow_power, wet), plain('faceglass', (0.004, 0.006, 0.011, 1), 0.12, 0.0, 1.0),
             paint('cloth', cl, metallic=0.3, rough=0.4, wet=wet, chips=0.9, grime=0.7), plain('glass', (0.02, 0.05, 0.07, 1), 0.05), metal('brass', (0.86, 0.48, 0.13, 1) if not wet else (0.62, 0.33, 0.095, 1), 0.2 + 0.10 * bool(wet), wet, 0.25 + 0.65 * bool(wet)), plain('seam', (0.006, 0.006, 0.007, 1), 0.7)]); slots.cloth = wetcloth('wetcloth', cl, tint, 'poncho' if drift else 'scarf', glow_power); slots.hood = wetcloth('hoodcloth', cl, tint, 'hood'); return slots


class Slots(list): cloth = hood = None


def aim(o, target): o.rotation_mode = 'QUATERNION'; o.rotation_quaternion = (Vector(target) - o.location).to_track_quat('-Z', 'Y')


def area(name, loc, target, size, power, col, size_y=None, cam=False, glossy=True):
    l = bpy.data.lights.new(name, 'AREA'); l.energy = power; l.color = col[:3]; l.shape = 'RECTANGLE'; l.size = size; l.size_y = size_y or size
    o = bpy.data.objects.new(name, l); bpy.context.scene.collection.objects.link(o); o.location = loc; aim(o, target); o.visible_camera = cam; o.visible_glossy = glossy; return o


os.setpriority(os.PRIO_PROCESS, 0, 10)      # other work runs on this machine: renders always give way


def reset(w=1920, h=804, samples=64, threads=4, fps=24, noise=0.02, clamp=8.0):
    bpy.ops.wm.read_factory_settings(use_empty=True); s = bpy.context.scene; s.render.engine = 'CYCLES'; c = s.cycles; c.device = 'CPU'
    s.render.threads_mode = 'FIXED'; s.render.threads = min(threads, int(os.environ.get('TRAILER_THREADS', 3))); s.render.resolution_x = w; s.render.resolution_y = h; s.render.resolution_percentage = 100; s.render.fps = fps
    c.samples = samples; c.use_adaptive_sampling = True; c.adaptive_threshold = noise; c.use_denoising = True; c.denoiser = 'OPENIMAGEDENOISE'; c.denoising_input_passes = 'RGB_ALBEDO_NORMAL'
    c.max_bounces = 5; c.diffuse_bounces = 1; c.glossy_bounces = 4; c.transmission_bounces = 2; c.transparent_max_bounces = 6; c.caustics_reflective = False; c.caustics_refractive = False; c.sample_clamp_indirect = clamp; c.blur_glossy = 0.6
    s.render.use_persistent_data = True; s.render.film_transparent = True; s.view_settings.view_transform = 'Raw' if False else 'Standard'
    vl = s.view_layers[0]; vl.use_pass_z = True
    s.world = bpy.data.worlds.new('w'); s.world.use_nodes = True; return s


def exr(s, path):
    im = s.render.image_settings
    try: im.media_type = 'MULTI_LAYER_IMAGE'
    except Exception: pass
    im.file_format = 'OPEN_EXR_MULTILAYER'; im.color_depth = '16'; im.exr_codec = 'ZIP'; s.render.filepath = path


def camera(s, loc, target, lens, fstop=2.0, focus=None, sensor=36):
    c = bpy.data.cameras.new('cam'); o = bpy.data.objects.new('cam', c); s.collection.objects.link(o); o.location = loc; aim(o, target); c.lens = lens; c.sensor_width = sensor; s.camera = o
    if fstop: c.dof.use_dof = True; c.dof.aperture_fstop = fstop; c.dof.focus_distance = focus or (Vector(target) - Vector(loc)).length; c.dof.aperture_blades = 7
    return o
