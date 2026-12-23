# title_shot.py <outdir> <width> <samples> <threads> <layers...>
# The close shot on the game's home screen: one camera, one picture per light, so the game (src/title.js) can flicker them.
#   A, B fire from the left and from the front | R cold edge | E eyes | mask the glass | refl, pos what each point of the glass reflects
# Needs Blender's Python (bpy) and the textures (python trailer/textures.py /tmp/trailer_tex). Then: title_pack.py <outdir> src/title-art.js
#   python trailer/title_shot.py out 2240 40 2 A R & python trailer/title_shot.py out 2240 40 2 B E mask refl pos
import sys, os, math; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
import bpy, numpy as np; from mathutils import Vector
from robots import *; from look import *
AR=2.34
def build(W,spp,cam=(0.50,-0.88,-0.10),tgt=(-0.215,0,0.035),lens=70,look=(0.0,0.10),tilt=-0.05,threads=3,f=2.8,eopen=.62,ebright=.3):
    s=reset(W, round(W/AR/2)*2, spp, threads=threads, noise=.015); s.render.film_transparent=False
    for n in s.world.node_tree.nodes:
        if n.bl_idname=='ShaderNodeBackground': n.inputs[0].default_value=(0,0,0,1); n.inputs[1].default_value=0
    b=Brother('duelist', wet=0.0); b.set(pose(at=(0,0,22.2),look=look,tilt=tilt,feet=((0.8,3.6,0,.25),(-1.2,-3.6,0,-.35)))); b.root.rotation_euler=(0,0,-math.pi/2); b.eye(eopen,ebright)
    bpy.context.view_layer.update(); h=b.b['head'].matrix_world.translation; c=h+Vector((0,0,0.12))
    o=camera(s,c+Vector(cam),c+Vector(tgt),lens,f,focus=(Vector(cam)-Vector((0.03,-0.14,0.02))).length)
    s.render.image_settings.file_format='PNG'; return s,b,c,o
out,W,spp,th=sys.argv[1],int(sys.argv[2]),int(sys.argv[3]),int(sys.argv[4])
s,b,c,o=build(W,spp,cam=(0.55,-0.97,-0.115),tgt=(-0.235,0,0.020),lens=66,look=(0,.12),tilt=-.06,threads=th,f=2.4,eopen=.46,ebright=1)
import bmesh; me_=bpy.data.objects['duelist_brow'].data; bm_=bmesh.new(); bm_.from_mesh(me_); bm_.normal_update(); f0=max(bm_.faces,key=lambda f:f.calc_area()); d0=[f.normal.dot(f.calc_center_median()-Vector((0,0,4))) for f in bm_.faces]; maj=sum(x>0 for x in d0)>len(d0)/2
bad=[f for f,x in zip(bm_.faces,d0) if (x>0)!=maj]; print('FLIPPED',len(bad),flush=True); bmesh.ops.reverse_faces(bm_,faces=bad); bm_.to_mesh(me_); me_.update()          # a few faces at the plate's corners were wound the wrong way and grew into spikes
MATS=lambda n:[m for m in bpy.data.materials if m.name.startswith(n)]
def surf(m,node_fn):
    nt=m.node_tree; nt.nodes.clear(); outn=nt.nodes.new('ShaderNodeOutputMaterial'); nt.links.new(node_fn(nt),outn.inputs['Surface'])
def emis(col,k=1):
    def f(nt): e=nt.nodes.new('ShaderNodeEmission'); e.inputs[0].default_value=(*col,1); e.inputs[1].default_value=k; return e.outputs[0]
    return f
def glass(nt):       # nearly black, with fine scratches and wiped dust that catch the fire
    N=nt.nodes.new; L=nt.links.new; tc=N('ShaderNodeTexCoord'); mp=N('ShaderNodeMapping'); mp.inputs['Scale'].default_value=(.13,.13,.13); L(tc.outputs['Object'],mp.inputs[0])
    im=N('ShaderNodeTexImage'); im.image=bpy.data.images.get('wear.png') or bpy.data.images.load('/tmp/trailer_tex/wear.png'); im.image.colorspace_settings.name='Non-Color'; im.projection='BOX'; im.projection_blend=.3; L(mp.outputs[0],im.inputs[0])
    sp=N('ShaderNodeSeparateColor'); L(im.outputs[0],sp.inputs[0]); r=N('ShaderNodeMapRange'); r.inputs[1].default_value=.55; r.inputs[2].default_value=1; r.inputs[3].default_value=.0015; r.inputs[4].default_value=.05; L(sp.outputs[0],r.inputs[0])
    d=N('ShaderNodeBsdfDiffuse'); cb=N('ShaderNodeCombineColor'); [L(r.outputs[0],cb.inputs[i]) for i in range(3)]; L(cb.outputs[0],d.inputs[0]); return d.outputs[0]
def vec(kind):
    def f(nt):
        N=nt.nodes.new; L=nt.links.new; q=N('ShaderNodeTexCoord').outputs['Reflection'] if kind=='refl' else N('ShaderNodeNewGeometry').outputs['Position']; e=N('ShaderNodeEmission'); 
        if kind=='refl': a=N('ShaderNodeVectorMath'); a.operation='MULTIPLY_ADD'; L(q,a.inputs[0]); a.inputs[1].default_value=(.5,.5,.5); a.inputs[2].default_value=(.5,.5,.5)
        else: a=N('ShaderNodeVectorMath'); a.operation='SUBTRACT'; L(q,a.inputs[0]); a.inputs[1].default_value=tuple(c-Vector((.5,.5,.5)))
        L(a.outputs[0],e.inputs[0]); return e.outputs[0]
    return f
def eyes(nt):
    N=nt.nodes.new; L=nt.links.new; u=N('ShaderNodeAttribute'); u.attribute_name='eu'; v=N('ShaderNodeAttribute'); v.attribute_name='ev'
    def m(op,a,b2=None):
        q=N('ShaderNodeMath'); q.operation=op
        for i,x in enumerate((a,b2)):
            if x is None: continue
            if isinstance(x,(int,float)): q.inputs[i].default_value=x
            else: L(x,q.inputs[i])
        return q.outputs[0]
    U,V=u.outputs['Fac'],v.outputs['Fac']; r=m('MAXIMUM',m('ABSOLUTE',U),m('ABSOLUTE',V)); mr=N('ShaderNodeMapRange'); mr.interpolation_type='SMOOTHSTEP'; mr.inputs[1].default_value=1; mr.inputs[2].default_value=.45; L(r,mr.inputs[0])
    e=N('ShaderNodeEmission'); e.inputs[0].default_value=(.22,.55,1,1); L(m('MULTIPLY',m('ADD',m('MULTIPLY',mr.outputs[0],1.6),.12),1.0),e.inputs[1]); return e.outputs[0]
allm=list(bpy.data.materials); done=[]
for mode in sorted(sys.argv[5:],key=lambda m:m in ("mask","refl","pos")):       # the data passes repaint everything, so they come last
    for l in done: bpy.data.objects.remove(l,do_unlink=True)
    done=[]; black=mode in('mask','refl','pos')
    G=MATS('faceglass')
    for m in G: surf(m,{'mask':emis((1,1,1)),'refl':vec('refl'),'pos':vec('pos')}.get(mode,glass))
    for m in MATS('duelisteye'): surf(m,eyes if mode=='E' else {'mask':emis((1,1,1)),'refl':vec('refl'),'pos':vec('pos')}.get(mode,glass))
    if mode=='A': done=[area('A',c+Vector((-0.80,-0.80,-0.30)),c,0.34,40,(1,.40,.115))]
    if mode=='B': done=[area('B',c+Vector((-0.10,-1.05,-0.62)),c,0.34,30,(1,.34,.085))]
    if mode=='R': done=[area('R',c+Vector((0.75,0.95,0.55)),c,0.55,7,(.42,.60,1)),area('F',c+Vector((-.9,-.6,1.2)),c,1.4,1.1,(.75,.62,.5))]
    for m in allm:                                    # strips on the ears stay dark
        if m.name.startswith('glow'): surf(m,emis((0,0,0)))
        if black and not m.name.startswith(('faceglass','duelisteye')) : surf(m,emis((0,0,0)))
    data=mode in('refl','pos'); s.cycles.use_denoising=not (data or mode=='mask'); o.data.dof.use_dof=not data; s.cycles.samples=1 if data else 10 if mode in('E','mask') else spp; s.cycles.use_adaptive_sampling=not data; s.cycles.pixel_filter_type='BOX' if data else 'BLACKMAN_HARRIS'
    if data: s.cycles.filter_width=.01
    s.view_settings.view_transform='Raw' if data else 'Standard'
    im=s.render.image_settings; im.file_format='OPEN_EXR' if data else 'PNG'; im.color_depth='32' if data else '16'
    s.render.filepath=f'{out}/{mode}.'+('exr' if data else 'png'); bpy.ops.render.render(write_still=True); print('LAYER',mode,flush=True)
for n in ('pos','refl'):            # as plain arrays for the packing step
    if n in sys.argv[5:]:
        i=bpy.data.images.load(f'{out}/{n}.exr'); i.colorspace_settings.name='Non-Color'; w,h=i.size; a=np.empty(w*h*4,np.float32); i.pixels.foreach_get(a); np.save(f'{out}/{n}.npy',a.reshape(h,w,4)[::-1,:,:3])
