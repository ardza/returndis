# scene.py <out.png> <width> <samples> [crop x0 x1 y0 y1]   One Cold Shift fight in the home screen style, from the game's own camera (floor foreshortened by 0.6, no perspective).
# A test of what the game could look like with art made in Blender. Needs Blender's Python (bpy) and the textures (python trailer/textures.py /tmp/trailer_tex). About 8 minutes at full size on 4 cores:
#   python trailer/room_test/scene.py full.exr 2560 44 && python trailer/room_test/finish.py full.exr - picture.png
# grab.json holds the real room (Press Row) and the two robots exactly as the game posed them. room.py builds the room, foes.py the three machines, heroes.py the robots, act.py the light and the fight.
import sys, os, math, json
HERE=os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0,os.path.dirname(HERE)); os.environ.setdefault('TRAILER_THREADS','4')
import bpy, bmesh, numpy as np; from mathutils import Vector as V, Matrix, Euler, noise as mno
from look import *; from robots import new_obj, finish, project_uv, U, TAU
G=json.load(open(HERE+'/grab.json')); rng=np.random.default_rng(4)
out=os.path.abspath(sys.argv[1]); W=int(sys.argv[2]); SPP=int(sys.argv[3]); CR=[float(v) for v in sys.argv[4:8]]
KY=.6; CX,CY=1000,226; VW,VH=1137.8,640
s=reset(W,round(W*9/16),SPP,threads=4,noise=.015,clamp=5); s.view_layers[0].use_pass_z=True; s.render.film_transparent=False; s.cycles.diffuse_bounces=2; s.cycles.max_bounces=6
if CR: s.render.use_border=True; s.render.use_crop_to_border=True; s.render.border_min_x,s.render.border_max_x,s.render.border_min_y,s.render.border_max_y=CR
ROOT=bpy.data.objects.new('root',None); s.collection.objects.link(ROOT); ROOT.scale=(U,)*3
def P(x,y,z=0): return V((x-CX,-(y-CY)/KY,z))                      # game position -> the scene, in game pixels
def R(a,b): return float(rng.uniform(a,b))
# ---------------------------------------------------------------- materials
def steel(name,col,rough=.5,frost=.5,rust=.25,tread=False,metallic=.6,scale=1.0,snowtop=.0):
    """Old plate: worn, stained, rust bleeding from the seams, frost where it has settled, wet and dark where it melted."""
    m,n,o=material(name); geo=n('ShaderNodeNewGeometry'); pos=n.scale(geo.outputs['Position'],(1/U,)*3); at,(scr,mid,fine),big=worn(n)
    rnd=n('ShaderNodeObjectInfo').outputs['Random']; a=n.noise(pos,.012*scale,5,.6); b=n.noise(pos,.05*scale,5,.65); c2=n.noise(pos,.30,4,.65); nz=n('ShaderNodeSeparateXYZ',i0=geo.outputs['Normal']).outputs[2]
    dk=lambda k:tuple(v*k for v in col[:3])+(1,)
    c=n.mix(n.mul(n.ramp(b,.35,.7),.75),col,dk(.42)); c=n.mix(n.mul(rnd,.5),c,dk(.62)); c=n.mix(n.mul(scr,.35),c,(.36,.37,.38,1))
    ru=n.mul(n.ramp(n.add(n.mul(b,.6),n.mul(c2,.5)),.60,.72),rust); c=n.mix(ru,c,(.115,.042,.016,1)); oil=n.ramp(n.noise(pos,.017,4,.5,.8),.62,.70); c=n.mix(n.mul(oil,.8),c,(.006,.006,.007,1))
    fk=n.mul(n.ramp(n.add(n.mul(a,.80),n.mul(c2,.30)),.585,.70),frost); fk=n.mul(fk,n.ramp(nz,.25,.8,.25,1.0)); c=n.mix(fk,c,(.30,.36,.43,1)); wet=n.mul(n.ramp(a,.54,.42),n.math('SUBTRACT',1.0,fk))
    r=n.add(n.mix(fk,(rough,)*3+(1,),(.72,)*3+(1,)),n.mul(mid,.18)); r=n.math('SUBTRACT',r,n.mul(wet,.34)); r=n.math('MAXIMUM',n.math('SUBTRACT',r,n.mul(oil,.35)),.12)
    h=n.add(n.mul(fine,.5),n.add(n.mul(c2,.6),n.mul(fk,.8)))
    if tread:
        x,y=[n('ShaderNodeSeparateXYZ',i0=pos).outputs[i] for i in (0,1)]; q=lambda u,v:n.math('MAXIMUM',n.math('SUBTRACT',1.0,n.math('SQRT',n.add(n.math('POWER',n.mul(u,.42),2),n.math('POWER',n.mul(v,1.25),2)))),0)
        w=lambda t:n.math('SUBTRACT',n.mul(n.math('FRACT',t),7.0),3.5); u1=n.mul(n.add(x,y),1/7*.7071); v1=n.mul(n.math('SUBTRACT',x,y),1/7*.7071); d=n.math('MAXIMUM',q(w(u1),w(v1)),q(w(n.add(v1,.5)),w(n.add(u1,.5)))); h=n.add(h,n.mul(n.math('MINIMUM',n.mul(d,3),1),2.2))
    bp=n('ShaderNodeBump',Strength=.7,Distance=.02,Height=h).outputs[0]
    n.put(o,'Surface',n('ShaderNodeBsdfPrincipled',Base_Color=c,Metallic=n.mul(n.math('SUBTRACT',1.0,n.math('MAXIMUM',fk,ru)),metallic),Roughness=r,Normal=bp).outputs[0]); return m
def snowmat(name='snow',col=(.30,.35,.41,1)):
    m,n,o=material(name); pos=n.scale(n('ShaderNodeNewGeometry').outputs['Position'],(1/U,)*3); a=n.noise(pos,.10,5,.6); g=n.noise(pos,1.2,3,.7); c=n.mix(n.mul(n.ramp(a,.45,.75),.55),col,(.18,.205,.24,1))
    n.put(o,'Surface',n('ShaderNodeBsdfPrincipled',Base_Color=c,Roughness=.62,Specular_IOR_Level=.4,Normal=n('ShaderNodeBump',Strength=.6,Distance=.025,Height=n.add(n.mul(a,1.4),n.mul(g,.35))).outputs[0],Subsurface_Weight=.0,Sheen_Weight=.2).outputs[0]); return m
def ice():
    m,n,o=material('ice'); n.put(o,'Surface',n('ShaderNodeBsdfPrincipled',Base_Color=(.62,.78,.90,1),Roughness=.12,Transmission_Weight=.55,IOR=1.31,Coat_Weight=.6).outputs[0]); return m
def hazard(name,k=.09,ang=1.0):
    m,n,o=material(name); tc=n.scale(n('ShaderNodeNewGeometry').outputs['Position'],(1/U,)*3); x,y,z=[n('ShaderNodeSeparateXYZ',i0=tc).outputs[i] for i in (0,1,2)]; t=n.math('FRACT',n.mul(n.add(x,n.add(n.mul(y,ang),n.mul(z,ang))),1/22)); st=n.math('GREATER_THAN',t,.5)
    b=n.noise(tc,.13,5,.7); f=n.noise(tc,.5,4,.7); chip=n.ramp(n.add(n.mul(b,.6),n.mul(f,.45)),.54,.60); c=n.mix(st,(.012,.012,.013,1),(.52,.29,.035,1)); c=n.mix(n.mul(n.ramp(b,.4,.7),.6),c,(.05,.035,.02,1)); c=n.mix(chip,c,(.10,.10,.105,1))
    n.put(o,'Surface',n('ShaderNodeBsdfPrincipled',Base_Color=c,Roughness=n.add(.42,n.mul(f,.25)),Metallic=n.mul(chip,.8),Normal=n('ShaderNodeBump',Strength=.5,Distance=.012,Height=n.mul(chip,-1.0)).outputs[0]).outputs[0]); return m
enamel=lambda nm,c,**k: paint(nm,c,metallic=.15,rough=.42,wet=0,wearc=(.20,.105,.055,1),grime=k.pop('grime',.8),chips=k.pop('chips',1.1),coat=.25)
M=dict(floor=steel('floor',(.062,.070,.082,1),.46,.75,.30),tread=steel('tread',(.070,.077,.088,1),.42,.55,.35,tread=True),wall=steel('wall',(.075,.088,.104,1),.55,.45,.35),wall2=steel('wall2',(.055,.064,.078,1),.5,.35,.30),dark=steel('dark',(.030,.034,.040,1),.55,.25,.2),
 body=steel('body',(.115,.135,.140,1),.48,.40,.40),body2=steel('body2',(.070,.082,.088,1),.5,.35,.45),rail=steel('rail',(.20,.215,.23,1),.38,.35,.30,metallic=.9),pipe=steel('pipe',(.16,.085,.055,1),.5,.5,.5),slat=steel('slat',(.048,.050,.054,1),.62,.35,.2,metallic=.2),
 snow=snowmat(),ice=ice(),haz=hazard('haz'),hazf=hazard('hazf',ang=.9),black=plain('black',(.004,.004,.005,1),.7),rub=plain('rub',(.012,.012,.013,1),.55),
 bone=enamel('bone',lin('#e6e2d6',.95),grime=.45,chips=.9),enam=enamel('enam',lin('#c0b9a6',.85),grime=.5,chips=.95),slate=enamel('slate',lin('#5d696e',1.0),grime=.5),slated=enamel('slated',lin('#30383b',.8)),legm=metal('legm',lin('#8b959a',.8),.30,0,.8),pist=metal('pist',lin('#c9d2d4'),.16,0,.35),rust=steel('rust',(.17,.065,.028,1),.6,.0,.6,metallic=.3),oil=plain('oil',(.010,.009,.009,1),.22,.3),brass=metal('brass',(.62,.36,.12,1),.26,0,.6),yel=enamel('yel',lin('#c08f2a')),cable=plain('cable',(.020,.017,.015,1),.5),
 hot=glow('hot',(1,.20,.022,1),5),hotw=glow('hotw',(1,.42,.11,1),9),lampw=glow('lampw',(.80,.92,1,1),22),lampc=glow('lampc',(1,.80,.52,1),30),red=glow('red',(1,.035,.09,1),2.6),teal=glow('teal',(.08,1,.62,1),9),vio=glow('vio',(.36,.13,1,1),9),viow=glow('viow',(.62,.46,1,1),16),gold=glow('gold',(1,.62,.14,1),12),cyan=glow('cyan',(.35,.95,1,1),7))
# ---------------------------------------------------------------- shapes (all in game pixels)
def E(name='e',parent=None,loc=(0,0,0),rot=0.0,sc=1.0): e=bpy.data.objects.new(name,None); s.collection.objects.link(e); e.parent=parent or ROOT; e.location=loc; e.rotation_euler=(0,0,rot); e.scale=(sc,)*3; return e
_n=[0]
def mk(bm,mat,parent=None,bevel=.6,seg=2,loc=None,rot=None,smooth=True,name=None):
    _n[0]+=1; bmesh.ops.recalc_face_normals(bm,faces=bm.faces); lay=bm.faces.layers.float.new('wear')
    if bevel:
        es=[e for e in bm.edges if len(e.link_faces)==2 and e.calc_face_angle(0)>.5]
        for f in bmesh.ops.bevel(bm,geom=es,offset=bevel,offset_type='OFFSET',segments=seg,profile=.5,affect='EDGES',clamp_overlap=True,material=-1)['faces']: f[lay]=1.0
    nm=name or f'm{_n[0]}'; me=bpy.data.meshes.new(nm); bm.to_mesh(me); bm.free(); me.materials.append(mat); me.polygons.foreach_set('use_smooth',np.ones(len(me.polygons),bool)); project_uv(me); o=bpy.data.objects.new(nm,me); s.collection.objects.link(o); o.parent=parent or ROOT
    w=o.modifiers.new('wn','WEIGHTED_NORMAL'); w.weight=100
    if loc is not None: o.location=loc
    if rot is not None: o.rotation_euler=rot
    return o
def inst(o,loc,rot=(0,0,0),parent=None,sc=1.0): c=bpy.data.objects.new('i',o.data); s.collection.objects.link(c); c.parent=parent or ROOT; c.location=loc; c.rotation_euler=rot; c.scale=(sc,)*3 if not hasattr(sc,'__len__') else sc; return c
def box(a,b,mat,parent=None,bevel=.8,**k):                          # from corner a to corner b
    bm=bmesh.new(); v=[bm.verts.new((x,y,z)) for x in (a[0],b[0]) for y in (a[1],b[1]) for z in (a[2],b[2])]
    for f in ((0,1,3,2),(4,6,7,5),(0,4,5,1),(2,3,7,6),(0,2,6,4),(1,5,7,3)): bm.faces.new([v[i] for i in f])
    return mk(bm,mat,parent,bevel,**k)
def lathe(prof,mat,parent=None,n=32,a=(0,0,0),d=(0,0,1),bevel=0.0,flat=1.0,smooth=True,**k):      # prof: (along, radius); runs from a along d
    bm=bmesh.new(); q=V(d).normalized().to_track_quat('Z','Y').to_matrix(); a=V(a); rings=[]
    for t,r in prof: rings.append([bm.verts.new(a+q@V((math.cos(i/n*TAU)*r,math.sin(i/n*TAU)*r*flat,t))) for i in range(n)] if r>1e-6 else [bm.verts.new(a+q@V((0,0,t)))])
    for p,r in zip(rings,rings[1:]):
        for i in range(n):
            f=[p[i%len(p)],p[(i+1)%len(p)],r[(i+1)%len(r)],r[i%len(r)]]; f=list(dict.fromkeys(f))
            if len(f)>2: bm.faces.new(f)
    for r in (rings[0],rings[-1]):
        if len(r)>2: bm.faces.new(r)
    return mk(bm,mat,parent,bevel,**k)
def rod(a,b,r0,mat,parent=None,r1=None,n=20,bevel=.25): a,b=V(a),V(b); L=(b-a).length; return lathe([(0,r0),(L,r1 if r1 is not None else r0)],mat,parent,n,a,b-a,bevel)
def pill(a,b,r0,r1,mat,parent=None,n=22):                          # a limb with rounded ends
    a,b=V(a),V(b); L=(b-a).length; f=[(-math.sin(t)*r0,math.cos(t)*r0) for t in np.linspace(1.5,0,6)]+[(L+math.sin(t)*r1,math.cos(t)*r1) for t in np.linspace(0,1.5,6)]; return lathe(f,mat,parent,n,a,b-a)
def ball(c,r,mat,parent=None,n=24): return lathe([(-math.cos(t)*r,math.sin(t)*r) for t in np.linspace(0.0001,math.pi-.0001,n//2+1)],mat,parent,n,c)
def cable(pts,r,mat,parent=None,sag=0): 
    c=bpy.data.curves.new('c','CURVE'); c.dimensions='3D'; c.bevel_depth=r; c.bevel_resolution=4; sp=c.splines.new('NURBS'); sp.points.add(len(pts)-1)
    for p,q in zip(sp.points,pts): p.co=(*q,1)
    sp.use_endpoint_u=True; sp.order_u=min(4,len(pts)); sp.resolution_u=10; c.materials.append(mat); o=bpy.data.objects.new('c',c); s.collection.objects.link(o); o.parent=parent or ROOT; return o
def light(p,col,power,r=3.0,parent=None): l=bpy.data.lights.new('l','POINT'); l.energy=power; l.color=col; l.shadow_soft_size=r*U; o=bpy.data.objects.new('l',l); s.collection.objects.link(o); o.parent=parent or ROOT; o.location=p; return o
HEX=lathe([(0,1.15),(.35,1.15),(.35,1.0),(1.1,1.0),(1.3,.82)],M['rail'],n=6,bevel=.12); HEX.location=(0,0,-900)
def hexb(p,r=1.6,parent=None,d=None,mat=None):
    o=inst(HEX,p,(0,0,R(0,3)),parent,r)
    if d is not None: o.rotation_mode='QUATERNION'; o.rotation_quaternion=V(d).to_track_quat('Z','Y')@Euler((0,0,R(0,3))).to_quaternion()
    if mat: o.data=HEX.data.copy(); o.data.materials[0]=mat
    return o
def fb(x,y,f,o=4,sd=0):
    v=0;a=1;t=0
    for i in range(o): v+=a*mno.noise(V((x*f+sd*13.7+i*5.1,y*f-sd*7.3,sd*3.1+i*9.7))); t+=a; a*=.5; f*=2.03
    return v/t
def drift(x0,x1,y0,y1,hf,nx=160,ny=40,mat=None,name='drift'):         # a snow bank over a rectangle (game coordinates); hf(u,v,x,y)->height
    vs=[];fs=[]
    for i in range(nx):
        for j in range(ny): u,v=i/(nx-1),j/(ny-1); x,y=x0+(x1-x0)*u,y0+(y1-y0)*v; vs.append((*P(x,y).xy,hf(u,v,x,y)))
    for i in range(nx-1):
        for j in range(ny-1): fs.append((i*ny+j,(i+1)*ny+j,(i+1)*ny+j+1,i*ny+j+1))
    o=new_obj(name,vs,np.array(fs),None,[mat or M['snow']],ROOT); return o
sst=lambda a,b,v:(lambda q:q*q*(3-2*q))(min(max((v-a)/(b-a),0),1))
exec(open(HERE+'/room.py').read()); exec(open(HERE+'/foes.py').read()); exec(open(HERE+'/act.py').read())
# ---------------------------------------------------------------- the game's camera
el=math.asin(KY); c=bpy.data.cameras.new('cam'); c.type='ORTHO'; c.ortho_scale=VW*U; c.clip_end=500; cam=bpy.data.objects.new('cam',c); s.collection.objects.link(cam); s.camera=cam
d=V((0,-math.cos(el),math.sin(el))); cam.location=d*120; cam.rotation_mode='QUATERNION'; cam.rotation_quaternion=(-d).to_track_quat('-Z','Y')
s.render.image_settings.file_format='OPEN_EXR'; s.render.image_settings.color_depth='16'; s.render.filepath=out; print('objects',len(bpy.data.objects),flush=True); bpy.ops.render.render(write_still=True)
