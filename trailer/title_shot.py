# title_shot.py <outdir> <width> <samples> <threads> <layers...>
# The still parts of the game's home screen: a brother's torn-off head in the sand. One camera, one picture per light, so the game (src/title.js) can move them.
#   A dusk light | B low sun | P sparks at the neck | E what still has power (eyes, ear strip) | mask the cut-out of head and sword
#   M the other brother on the rise | ribbon:from:to:count the torn scarf on the sword, frame by frame
# Needs Blender's Python (bpy) and the textures (python trailer/textures.py /tmp/trailer_tex). SANDN = how fine the sand is (700 for a quick look). Then:
#   SANDN=2000 python trailer/title_shot.py out 1840 48 2 A B & SANDN=2000 python trailer/title_shot.py out 1840 40 2 E mask P M & SANDN=300 python trailer/title_shot.py out 1100 24 2 ribbon:0:32:32
#   python trailer/title_pack.py out src/title-art.js
import sys, os, math; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
import bpy, bmesh, numpy as np; from mathutils import Vector, Matrix, Euler, noise as mno
from robots import *; from robots import _slot; from look import *
import robots
AR=1.9; rng=np.random.default_rng(11)
SUN=Vector((-0.84,0.46,0.185)).normalized()           # low, behind him on the left
def fb(x,y,f,o=4,s=0):
    x=np.asarray(x,float); y=np.asarray(y,float); v=np.zeros_like(x); a=1.0; t=0
    for i in range(o):
        v+=a*vn(x*f+s*17.3+i*31.7,y*f-s*9.1+i*13.9); t+=a; a*=.5; f*=2.03
    return v/t
_T=np.random.default_rng(5).random((256,256))
def vn(x,y):
    xi=np.floor(x).astype(int); yi=np.floor(y).astype(int); fx=x-xi; fy=y-yi; fx=fx*fx*fx*(fx*(fx*6-15)+10); fy=fy*fy*fy*(fy*(fy*6-15)+10); g=lambda a,b:_T[a&255,b&255]
    return (g(xi,yi)*(1-fx)+g(xi+1,yi)*fx)*(1-fy)+(g(xi,yi+1)*(1-fx)+g(xi+1,yi+1)*fx)*fy
sst=lambda a,b,v:(lambda q:q*q*(3-2*q))(np.clip((v-a)/(b-a),0,1))
def height(x,y):
    r=np.hypot(x,y); big=(fb(x*.75+40,y*1.25,0.085,3,1)-.5)*3.4*sst(3,22,r)+(fb(x*.6,y*1.2,0.022,3,2)-.45)*13*sst(16,90,r)+(fb(x,y*1.3,0.45,3,3)-.5)*.20*sst(.3,2.5,r)
    w=fb(x,y,1.1,2,4); ph=(y*.93+x*.36)*2*np.pi/.066+w*9; rip=(np.sin(ph)*.5+.5)**1.6*.0082*sst(.26,.42,fb(x+9,y,.9,3,5)+.12)*(1-sst(3.5,7,r))
    # the head hit the ground at the back right, rolled this way and ploughed up a bank in front of it
    th=math.radians(38); u=(x*math.cos(th)+y*math.sin(th)); v=-x*math.sin(th)+y*math.cos(th); fur=np.exp(-(v/.085)**2)*sst(-.02,.25,u)*(1-sst(1.1,1.9,u)); lip=np.exp(-((np.abs(v)-.135)/.05)**2)*sst(0,.3,u)*(1-sst(1.0,1.8,u)); chop=(fb(x,y,14,3,6)-.5)
    e=np.hypot(x/.150,(y)/.140); bank=np.exp(-((e-1.0)/.42)**2)*(.030+.018*fb(x,y,7,2,7))*(1-.95*sst(.02,.13,x)*sst(.30,.0,y))
    k=sst(2.2,.9,e)
    return big+rip*(1-.85*k)*(1-.7*np.clip(fur+lip,0,1))-fur*.030+lip*.022+bank+chop*.012*np.clip(fur+lip+k*.7,0,1)+(fb(x,y,30,2,8)-.5)*.0022*(1-sst(3,8,r))
def sandmat():
    m,n,out=material('sand'); p=n('ShaderNodeTexCoord').outputs['Object']; a=n.noise(p,1.3,4); g=n.noise(p,260,2,.7); g2=n.noise(p,900,1,.5); c=n.mix(a,(0.30,0.135,0.062,1),(0.44,0.225,0.110,1)); c=n.mix(n.mul(n.ramp(g2,.60,.72),.6),c,(0.62,0.42,0.27,1)); c=n.mix(n.mul(n.ramp(g2,.40,.30),.7),c,(0.10,0.045,0.026,1))
    b=n('ShaderNodeBump',Strength=.55,Distance=.0016,Height=n.add(g,n.mul(g2,.5))).outputs[0]
    bs=n('ShaderNodeBsdfPrincipled',Base_Color=c,Roughness=.92,Specular_IOR_Level=.25,Normal=b,Sheen_Weight=.15); haze(n,out,bs); return m
HAZE=(0.42,0.185,0.115,1)
def haze(n,out,bs):
    d=n('ShaderNodeCameraData').outputs['View Distance']; f=n.math('SUBTRACT',1.0,n.math('POWER',2.718,n.mul(d,-1/85.0))); f=n.mul(f,.93); em=n('ShaderNodeEmission',Color=HAZE,Strength=.30).outputs[0]; n.put(out,'Surface',n('ShaderNodeMixShader',i0=f,i1=bs,i2=em).outputs[0])
PLANET=Vector((-.262,1,.118)).normalized(); PR=.088; PL_L=(SUN-PLANET*SUN.dot(PLANET)).normalized()*1.0
def world(s,k=.50):
    t=s.world.node_tree; t.nodes.clear(); n=N(t); d=n('ShaderNodeNewGeometry').outputs['Incoming']; d=n('ShaderNodeVectorMath',{'operation':'SCALE'},i0=d,Scale=-1.0).outputs[0]; z=n('ShaderNodeSeparateXYZ',i0=d).outputs[2]
    sd=n('ShaderNodeVectorMath',{'operation':'DOT_PRODUCT'},i0=d,i1=tuple(SUN)).outputs['Value']; e=n.ramp(z,0.0,.55); c=n.mix(n.ramp(z,-.02,.20),(0.62,0.27,0.15,1),(0.165,0.105,0.135,1)); c=n.mix(n.ramp(z,.12,.75),c,(0.030,0.050,0.092,1))
    c=n.mix(n.mul(n.ramp(sd,.55,1.0),.75),c,(1.5,.62,.24,1)); c=n.mix(n.mul(n.ramp(sd,.2,-.8),.72),c,(0.050,0.058,0.095,1)); pd=n('ShaderNodeVectorMath',{'operation':'DOT_PRODUCT'},i0=d,i1=tuple(PLANET)).outputs['Value']; ang=n.math('ARCCOSINE',pd); q=n.math('DIVIDE',ang,PR); mu=n.math('SQRT',n.math('MAXIMUM',n.math('SUBTRACT',1.0,n.mul(q,q)),0.0))
    lt=n('ShaderNodeVectorMath',{'operation':'DOT_PRODUCT'},i0=d,i1=tuple(PL_L)).outputs['Value']; lit=n.ramp(n.add(n.mul(n.math('DIVIDE',lt,PR),.9),n.mul(mu,.22)),-.10,.95); band=n.noise(n.scale(d,(3,3,26)),3.0,4); face=n.mix(n.mul(n.ramp(band,.35,.65),.35),(0.75,0.42,0.30,1),(0.42,0.22,0.19,1))
    hz=n.ramp(z,.01,.15,.38,.95); c=n.mix(n.mul(n.mul(n.ramp(q,1.004,.990),lit),hz),c,n('ShaderNodeVectorMath',{'operation':'SCALE'},i0=face,Scale=1.35).outputs[0]); bg=n('ShaderNodeBackground',Color=c,Strength=k); o=n('ShaderNodeOutputWorld'); n.put(o,'Surface',bg.outputs[0])
CAMG=(0.10,-1.18); CAMA=math.radians(-12.65); HALF=math.radians(27)
def sheet(name,X,Y,m,drop=0.0,skip=None):
    a,b=X.shape; P=np.stack([X,Y,height(X,Y)-drop],-1).reshape(-1,3); i,j=np.meshgrid(np.arange(a-1),np.arange(b-1),indexing='ij'); F=np.stack([i*b+j,i*b+j+1,(i+1)*b+j+1,(i+1)*b+j],-1).reshape(-1,4)
    if skip is not None: F=F[~skip.ravel()[F].all(1)]
    q=P[F[0]]; F=F[:,::-1] if np.cross(q[1]-q[0],q[2]-q[0])[2]<0 else F
    me=bpy.data.meshes.new(name); me.vertices.add(len(P)); me.vertices.foreach_set('co',P.astype(np.float32).ravel()); me.loops.add(F.size); me.loops.foreach_set('vertex_index',F.astype(np.int32).ravel()); me.polygons.add(len(F)); me.polygons.foreach_set('loop_start',np.arange(0,F.size,4,dtype=np.int32)); me.polygons.foreach_set('loop_total',np.full(len(F),4,np.int32)); me.update(); me.polygons.foreach_set('use_smooth',np.ones(len(F),bool)); me.materials.append(m)
    o=bpy.data.objects.new(name,me); bpy.context.scene.collection.objects.link(o); return o
def grid(m):
    q=np.linspace(-1,1,360); f=np.sinh(q*7)/np.sinh(7)*190; X,Y=np.meshgrid(f,f); dx,dy=X-CAMG[0],Y-CAMG[1]; a=np.arctan2(dx,dy)-CAMA; rr=np.hypot(dx,dy); sheet('sandfar',X,Y,m,.012,(np.abs(a)<HALF-.05)&(rr>.5))
    n=int(os.environ.get('SANDN','1500')); R=np.exp(np.linspace(np.log(.38),np.log(230),n)); A=np.linspace(-HALF,HALF,n*3//5)+CAMA; RR,AA=np.meshgrid(R,A,indexing='ij'); sheet('sand',CAMG[0]+np.sin(AA)*RR,CAMG[1]+np.cos(AA)*RR,m)
def under(o,p):
    while o:
        if o==p: return True
        o=o.parent
    return False
def head(roll=52,pitch=-10,yaw=-24,at=(0,0,.103),eopen=.34):
    b=Brother('duelist',wet=0.0); b.set(pose()); b.eye(eopen,1.0); bpy.context.view_layer.update(); hb=b.b['head']
    for o in list(bpy.data.objects):
        if o.type in('MESH','CURVE') and not under(o,hb): o.hide_render=True; o.hide_viewport=True
    rel=b.root.matrix_world.inverted()@hb.matrix_world
    C=Vector((0.1,0,3.1))*U
    R=Euler((0,0,math.radians(-90+yaw))).to_matrix().to_4x4()@Euler((0,math.radians(pitch),0)).to_matrix().to_4x4()@Euler((math.radians(roll),0,0)).to_matrix().to_4x4()
    W=Matrix.Translation(Vector(at))@R@Matrix.Translation(-C)@Matrix.Scale(U,4); b.root.matrix_world=W@rel.inverted(); bpy.context.view_layer.update(); return b,hb
def flip(name):
    me=bpy.data.objects[name].data; bm=bmesh.new(); bm.from_mesh(me); bm.normal_update(); d0=[f.normal.dot(f.calc_center_median()-Vector((0,0,4))) for f in bm.faces]; maj=sum(x>0 for x in d0)>len(d0)/2; bmesh.ops.reverse_faces(bm,faces=[f for f,x in zip(bm.faces,d0) if (x>0)!=maj]); bm.to_mesh(me); me.update()
# hits on the helmet, in head units: where, how wide, how deep, soot radius
HITS=[((3.2,-1.9,5.9),.62,.30,1.5),((1.2,3.0,5.6),.55,.26,1.3),((3.6,1.6,5.0),.34,.16,.8),((2.4,.2,6.6),.42,.20,1.0),((1.6,-3.3,3.0),.5,.24,1.2),((3.5,-.6,1.0),.34,.18,.8),((0.6,2.2,6.6),.4,.2,1.0),((2.2,3.2,2.2),.42,.2,1.0),((3.9,-2.6,4.6),.28,.14,.7)]
CUTS=[((3.95,-1.2,5.35),(2.6,2.4,6.05),.13,.17),((1.9,3.35,4.4),(3.3,2.9,3.9),.10,.13)]
def batter(hb):
    I=hb.matrix_world.inverted()
    for nm in ('skull','brow','crown','chin','chk1','chk-1'):
        o=bpy.data.objects.get('duelist_'+nm)
        if not o: continue
        if nm!='skull':
            m=o.modifiers.new('sub','SUBSURF'); m.subdivision_type='SIMPLE'; m.levels=m.render_levels=2; o.modifiers.move(len(o.modifiers)-1,0); dg=bpy.context.evaluated_depsgraph_get(); keep=[x for x in o.modifiers if x!=m]; vis=[x.show_viewport for x in keep]
            for x in keep: x.show_viewport=False
            dg.update(); me=bpy.data.meshes.new_from_object(o.evaluated_get(dg)); o.modifiers.remove(m); o.data=me
            for x,v in zip(o.modifiers,vis): x.show_viewport=v
        me=o.data; M=I@o.matrix_world; Mi=M.inverted(); n=len(me.vertices); co=np.empty(n*3,np.float32); me.vertices.foreach_get('co',co); co=co.reshape(-1,3); A=np.array(M); P=co@A[:3,:3].T+A[:3,3]; soot=np.zeros(n); dent=np.zeros((n,3)); chip=np.zeros(n)
        cen=np.array([0,0,3.4]); nr=P-cen; nr/=np.linalg.norm(nr,axis=1,keepdims=True)+1e-6; jit=np.array([mno.noise(Vector(p*1.9)) for p in P]); jf=np.array([mno.noise(Vector(p*5.5)) for p in P])
        for c,w,dp,sr in HITS:
            d=np.linalg.norm(P-np.array(c),axis=1)*(1+.35*jit); dent-=nr*(dp*np.exp(-(d/w)**2)-dp*.28*np.exp(-((d-w*1.35)/(w*.35))**2))[:,None]; soot=np.maximum(soot,np.clip(1.25*np.exp(-(d/sr)**2)*(1+.6*jf),0,1)); chip=np.maximum(chip,np.exp(-((d-w*.9)/(w*.45))**2)*(.8+.8*jf))
        for a,b_,w,dp in CUTS:
            a=np.array(a); b_=np.array(b_); ab=b_-a; t=np.clip(((P-a)@ab)/(ab@ab),0,1); d=np.linalg.norm(P-a-t[:,None]*ab,axis=1); en=np.sin(np.pi*np.clip(t,.04,.96))**.5; dent-=nr*(dp*en*np.exp(-(d/w)**2))[:,None]; chip=np.maximum(chip,1.5*np.exp(-(d/(w*1.25))**2)*en); soot=np.maximum(soot,.35*np.exp(-(d/(w*3))**2)*en)
        Q=P+dent; B=np.array(Mi); co=Q@B[:3,:3].T+B[:3,3]; me.vertices.foreach_set('co',co.astype(np.float32).ravel())
        for k,v in (('soot',soot),('chip',np.clip(chip,0,1.4))):
            at=me.attributes.get(k) or me.attributes.new(k,'FLOAT','POINT'); at.data.foreach_set('value',v.astype(np.float32))
        me.update()
def richer():                                         # the low orange sun eats blue paint: start from a stronger blue
    for m in bpy.data.materials:
        if m.name in('shell','shell2'):
            for q in m.node_tree.nodes:
                if q.bl_idname=='ShaderNodeMix':
                    for i_ in q.inputs:
                        if i_.enabled and i_.type=='RGBA' and not i_.links: v=i_.default_value; i_.default_value=(v[0]*.8,v[1]*1.15,min(1,v[2]*1.55),1) if v[2]>v[0]*1.5 else v
def cracks(hb,at=(1.0,2.55),seed=4):
    """A bullet star in the visor: rays that wander and fork, a few arcs between them, a crushed spot in the middle. at = (y, z) on the face."""
    r=np.random.default_rng(seed); o=bpy.data.objects['duelist_skull']; dg=bpy.context.evaluated_depsgraph_get(); dg.update(); I=o.matrix_world.inverted()@hb.matrix_world; R=I.to_3x3(); fi=[i for i,m in enumerate(o.data.materials) if m.name.startswith('faceglass')][0]; ev=o.evaluated_get(dg); me=ev.data
    def on(y,z):
        ok,p,nn,ix=ev.ray_cast(I@Vector((9,y,z)),(R@Vector((-1,0,0))).normalized())
        if not ok or me.polygons[ix].material_index!=fi: return None
        return o.matrix_world@p+(o.matrix_world.to_3x3()@nn).normalized()*.00012
    m,n,out=material('crack'); d=n('ShaderNodeBsdfDiffuse',Color=(.30,.28,.27,1)).outputs[0]; gl=n('ShaderNodeBsdfGlossy',Color=(.45,.45,.45,1),Roughness=.3).outputs[0]; n.put(out,'Surface',n('ShaderNodeMixShader',i0=.4,i1=d,i2=gl).outputs[0]); k=0; rays=[]
    def line(pts,w):
        nonlocal k
        q=[on(*p) for p in pts]; q=q[:q.index(None)] if None in q else q
        if len(q)<2: return
        cu=bpy.data.curves.new(f'crk{k}','CURVE'); cu.dimensions='3D'; cu.bevel_depth=w; cu.bevel_resolution=0; sp=cu.splines.new('POLY'); sp.points.add(len(q)-1)
        for i,(a,b) in enumerate(zip(sp.points,q)): a.co=(*b,1); a.radius=1-.75*i/len(q)
        cu.materials.append(m); ob=bpy.data.objects.new(f'crk{k}',cu); bpy.context.scene.collection.objects.link(ob); k+=1
    N_=11
    for i in range(N_):
        a=i/N_*TAU+r.normal(0,.13); L_=r.uniform(.8,3.3) if i%3 else r.uniform(2.4,4.6); y,z=at; pts=[]; st=.13; h=a
        for q in range(int(L_/st)):
            h+=r.normal(0,.13); h+=(a-h)*.25; pts.append((y,z)); y+=math.cos(h)*st; z+=math.sin(h)*st
            if q in(6,13) and r.random()<.6:
                yy,zz=y,z; hh=h+r.choice([-1,1])*r.uniform(.4,.8); f=[]
                for _ in range(r.integers(4,10)): f.append((yy,zz)); hh+=r.normal(0,.12); yy+=math.cos(hh)*st; zz+=math.sin(hh)*st
                line(f,.00017)
        rays.append((a,L_)); line(pts,.00030)
    for rad in (.28,.62,1.15):
        for i in range(N_):
            if r.random()<.35: continue
            a0=rays[i][0]; a1=rays[(i+1)%N_][0]+(TAU if i==N_-1 else 0); line([(at[0]+math.cos(a0+(a1-a0)*t)*rad*(1+.10*math.sin(t*3.1)),at[1]+math.sin(a0+(a1-a0)*t)*rad*(1+.10*math.sin(t*3.1))) for t in np.linspace(0,1,7)],.00018)
    c=on(*at); 
    for i in range(26): a=r.uniform(0,TAU); q=abs(r.normal(0,.11)); line([(at[0]+math.cos(a)*q,at[1]+math.sin(a)*q),(at[0]+math.cos(a+.8)*(q+.08),at[1]+math.sin(a+.8)*(q+.08))],.00030)
def dusty():                                          # the glass: a little sand baked on, more toward the ground
    for m in bpy.data.materials:
        if not m.name.startswith('faceglass'): continue
        n=N(m.node_tree); out=next(x for x in m.node_tree.nodes if x.bl_idname=='ShaderNodeOutputMaterial'); bs=out.inputs['Surface'].links[0].from_node; pos=n('ShaderNodeNewGeometry').outputs['Position']; pz=n('ShaderNodeSeparateXYZ',i0=pos).outputs[2]; f=n.noise(pos,150,4,.65); f2=n.noise(pos,28,4,.6)
        k=n.add(n.mul(n.ramp(f2,.42,.78),.20),n.add(n.mul(n.ramp(f,.60,.80),.10),n.mul(n.ramp(pz,.105,.015),n.ramp(n.add(f,n.mul(f2,.7)),.55,1.0,0,.55)))); sd=n('ShaderNodeBsdfDiffuse',Color=(.33,.165,.085,1),Roughness=1.0).outputs[0]; n.put(out,'Surface',n('ShaderNodeMixShader',i0=k,i1=bs.outputs[0],i2=sd).outputs[0])
def weather():
    """Every head material: bare steel in the hits, soot around them, and sand lying on whatever faces up."""
    for m in bpy.data.materials:
        if m.name.split('.')[0] not in('shell','shell2','frame','steel','gun','cloth','brass','seam','torn','rubber'): continue
        n=N(m.node_tree); out=next(x for x in m.node_tree.nodes if x.bl_idname=='ShaderNodeOutputMaterial'); lk=out.inputs['Surface'].links; bs=lk[0].from_node; att=lambda k:n('ShaderNodeAttribute',{'attribute_name':k}).outputs['Fac']; pos=n('ShaderNodeNewGeometry').outputs['Position']; f=n.noise(pos,95,4,.65); f2=n.noise(pos,24,3)
        def src(k): i=bs.inputs[k]; return i.links[0].from_socket if i.links else i.default_value
        if bs.bl_idname=='ShaderNodeBsdfPrincipled':
            ch=n.ramp(n.add(att('chip'),n.mul(f,.55)),.72,.86); so=n.mul(n.ramp(n.add(att('soot'),n.mul(f2,.5)),.42,1.05),.93); c=n.mix(ch,src('Base Color'),(.36,.33,.31,1)); c=n.mix(n.mul(so,n.math('SUBTRACT',1.0,n.mul(ch,.55))),c,(.006,.005,.005,1)); n.put(bs,'Base_Color',c); n.put(bs,'Metallic',n.math('MAXIMUM',src('Metallic'),ch)); r=src('Roughness'); n.put(bs,'Roughness',n.math('MAXIMUM',r,n.mul(so,.75)))
            cw=src('Coat Weight'); n.put(bs,'Coat_Weight',n.mul(cw,.10))
        nz=n('ShaderNodeSeparateXYZ',i0=n('ShaderNodeNewGeometry').outputs['Normal']).outputs[2]; pz=n('ShaderNodeSeparateXYZ',i0=pos).outputs[2]; low=n.ramp(pz,.085,.0); k=n.add(n.mul(nz,.70),n.add(n.mul(f2,.75),n.mul(f,.35))); dust=n.math('MAXIMUM',n.ramp(k,1.13,1.27),n.mul(low,n.ramp(n.add(f,n.mul(f2,.6)),.72,.90)),clamp=True); film=n.mul(n.ramp(n.add(n.mul(nz,.5),f2),.55,1.15),.16)
        sd=n('ShaderNodeBsdfDiffuse',Color=(.36,.175,.085,1),Roughness=1.0).outputs[0]; n.put(out,'Surface',n('ShaderNodeMixShader',i0=n.math('MAXIMUM',dust,film),i1=bs.outputs[0],i2=sd).outputs[0])
def stump(b,hb):
    """What is left of the neck: a torn collar, the broken strut, and wires pulled out of it."""
    g=empty('stump',hb); g.rotation_mode='QUATERNION'; tor=metal('torn',(.20,.19,.19,1),.42,0,.6); rub=plain('rubber',(.012,.012,.014,1),.55); cop=metal('copper',(.75,.33,.14,1),.35,0,.3); red=plain('rubber.r',(.20,.018,.012,1),.5); dk=plain('hole',(.004,.004,.005,1),.8)
    k=96; r0=2.05; V=[]; F=[]; J=[.9+.8*mno.noise(Vector((math.cos(i/k*TAU)*2.6,math.sin(i/k*TAU)*2.6,1)))+.35*rng.random() for i in range(k)]; zs=[1.0,.2,-.4]; lay=6
    for l in range(lay):
        for i in range(k):
            a=i/k*TAU; t=l/(lay-1); z=.9-(1.1+J[i])*t; rr=r0*(1+.05*math.sin(3*a))+.16*t*t*math.sin(a*7+1)+(.10 if l in(1,2) else 0); V.append((-.35+math.cos(a)*rr,math.sin(a)*rr*.95,z))
    for l in range(lay-1):
        for i in range(k): F.append((l*k+i,l*k+(i+1)%k,(l+1)*k+(i+1)%k,(l+1)*k+i))
    o=new_obj('collar',V,F,None,[tor],g); m=o.modifiers.new('t','SOLIDIFY'); m.thickness=.17
    disc=new_obj('plug',[(-.35+math.cos(i/40*TAU)*1.95,math.sin(i/40*TAU)*1.85,.12) for i in range(40)],[tuple(range(40))],None,[dk],g); disc.data.materials[0].use_backface_culling=False
    tube('strut',[(-.6,0,.6),(-.62,.05,-.7),(-.5,.12,-1.35)],.52,tor,g); tube('strut2',[(.55,.7,.6),(.6,.72,-.9)],.24,tor,g); tube('strut3',[(.5,-.8,.6),(.42,-.9,-.65)],.24,tor,g)
    I=hb.matrix_world.inverted(); specs=[]
    return g,(rub,red,cop,tor)
def wires(hb,mats,ends):
    rub,red,cop,tor=mats; M=hb.matrix_world
    for i,(st,mid,en,r,mt) in enumerate(ends):
        a=M@Vector(st); d=(M.to_3x3()@Vector((0,0,-1))).normalized(); e=Vector(en); e.z=float(height(np.array([e.x]),np.array([e.y]))[0])+r*.6; q=Vector(mid); q.z=max(q.z,float(height(np.array([q.x]),np.array([q.y]))[0])+r*.5) if q.z<900 else 0
        pts=[a,a+d*.035,q,e]; mm=rub if mt==0 else red; tube(f'w{i}',pts,r,mm,None); dd=(e-q).normalized()
        for j in range(5): w=Vector(rng.normal(0,.35,3)); tube(f'w{i}c{j}',[e,e+dd*.010+w*.002,e+dd*.022+w*.011],r*.17,cop,None)
def debris(blade=True):
    if blade:
        o=sword(None,'blade'); o.scale=(U,)*3; x,y=-1.17,4.4; o.location=(x,y,float(height(np.array([x]),np.array([y]))[0])+.80); o.rotation_mode='XYZ'; o.rotation_euler=(math.radians(180-10),math.radians(14),math.radians(215))
    r=np.random.default_rng(3); st=metal('scrap',(.17,.15,.14,1),.5,0,.8); rs=plain('rust',(.13,.05,.028,1),.85); P=[];F=[];mt=[]
    def slab(x,y,k,z=0.0,tl=.5,flat=.25):
        s=np.array([k*r.uniform(.5,1.3),k*r.uniform(.4,1.0),k*flat*r.uniform(.3,1)]); R=np.array(Euler((r.normal(0,tl),r.normal(0,tl),r.uniform(0,6.28))).to_matrix()); b0=len(P); h=float(height(np.array([x]),np.array([y]))[0])
        for q in ((-1,-1,-1),(1,-1,-1),(1,1,-1),(-1,1,-1),(-1,-1,1),(1,-1,1),(1,1,1),(-1,1,1)): P.append(tuple(R@(np.array(q)*s*(1+r.normal(0,.12,3))/2)+np.array([x,y,h+z*k])))
        for f in ((0,3,2,1),(4,5,6,7),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7)): F.append(tuple(b0+i for i in f)); mt.append(int(r.random()<.45))
    for i in range(46): a=r.uniform(-2.6,2.2); slab(a,r.uniform(.45,3.4),r.uniform(.012,.07),.12)
    for i in range(26): slab(r.uniform(-.75,.8),r.uniform(-.42,.6),r.uniform(.006,.017),.2)
    for i in range(60): slab(r.uniform(-22,24),r.uniform(6,34),r.uniform(.15,1.2)**1.4,.1,.6,.4)
    o=new_obj('scrap',P,F,mt,[st,rs],None,smooth=False); m=o.modifiers.new('b','BEVEL'); m.width=.0012; m.segments=2
def wreck(x,y,k,seed,turn=0.0,up=0.0):
    """The carcass of a war machine on the skyline: a cracked hull on its side, two legs in the air, ribs."""
    r=np.random.default_rng(seed); P=[];F=[]
    def beam(a,b,w):
        a=Vector(a);b=Vector(b);d=(b-a).normalized();u=d.cross(Vector((.3,.2,1))).normalized();v=d.cross(u);b0=len(P)
        for c,ww in((a,w),(b,w*.7)):
            for q in range(6): t=q/6*TAU; P.append(tuple(c+u*math.cos(t)*ww+v*math.sin(t)*ww))
        for q in range(6): F.append((b0+q,b0+(q+1)%6,b0+6+(q+1)%6,b0+6+q))
        F.append(tuple(b0+q for q in range(6))[::-1]); F.append(tuple(b0+6+q for q in range(6)))
    b0=len(P); nu,nv=22,12
    for j in range(nv+1):
        for i in range(nu):
            a=i/nu*TAU; p=j/nv*math.pi; rr=1+.10*mno.noise(Vector((math.cos(a)*2,math.sin(a)*2,p*2+seed))); bite=.72 if (.5<a<1.7 and .8<p<1.9) else 1; P.append((math.cos(p)*2.3*rr,math.cos(a)*math.sin(p)*1.15*rr*bite,math.sin(a)*math.sin(p)*1.0*rr*bite+.35))
    for j in range(nv):
        for i in range(nu): F.append((b0+j*nu+i,b0+j*nu+(i+1)%nu,b0+(j+1)*nu+(i+1)%nu,b0+(j+1)*nu+i))
    for (a,m_,c) in (((-1.2,0,.9),(-2.0,.2,2.5),(-3.1,.1,1.7)),((.9,0,1.0),(1.3,-.2,2.9),(2.5,-.1,3.7)),((1.8,.4,.5),(3.1,.3,1.2),(3.9,.4,.1))): beam(a,m_,.24); beam(m_,c,.17); beam(c,Vector(c)+(Vector(c)-Vector(m_)).normalized()*.7,.07)
    for i in range(5): beam((-.6+i*.35,-.3,1.0),(-.75+i*.38,-.2,1.75+.3*r.random()),.05)
    beam((.2,0,1.2),(.1,.1,2.6),.04)
    m,n,out=material('hulk'); bs=n('ShaderNodeBsdfPrincipled',Base_Color=(.035,.028,.028,1),Roughness=.7,Metallic=.3); haze(n,out,bs); o=new_obj(f'wreck{seed}',P,F,None,[m],None,smooth=False); o.scale=(k,)*3; o.location=(x,y,float(height(np.array([x]),np.array([y]))[0])-.12*k+up); o.rotation_euler=(.1,-.12,turn); return o
def build(W,spp,threads,cam=(0.10,-1.18,.205),tgt=(-.175,0,.170),lens=46.5,f=5.0,**kw):
    s=reset(W,round(W/AR/2)*2,spp,threads=threads,noise=.02,clamp=6); s.view_layers[0].use_pass_z=False; world(s); bpy.context.scene.render.film_transparent=True
    b,hb=head(**kw); bpy.context.scene['ok']=1; flip('duelist_brow'); batter(hb); richer(); g,mats=stump(b,hb)
    for q in ('10','11'): bpy.data.objects['duelist_ear'+q].hide_render=True
    wires(hb,mats,WIRES); debris(); weather(); dusty(); cracks(hb,(.1,2.0)); tune(); grid(sandmat()); wreck(-9.9,46,1.3,1,.5,1.1); wreck(13,70,1.5,2,2.7); wreck(-13,-17,1.3,5,.9)
    setrib(); ribbon(.30); L=bpy.data.lights.new('sun','SUN'); L.energy=5.0; L.angle=math.radians(1.6); L.color=(1,.52,.23); lo=bpy.data.objects.new('sun',L); s.collection.objects.link(lo); aim(lo,-SUN); lo.location=(0,0,5); aim(lo,lo.location-SUN)
    o=camera(s,Vector(cam),Vector(tgt),lens,f,focus=(Vector(cam)-Vector((-.05,-.10,.13))).length); fl=area('fill',Vector((-1.6,-2.4,2.2)),Vector((0,0,.1)),2.6,9,(.42,.62,1.0),glossy=False); return s,b,hb,o
WIRES=[((-.6,.9,-.3),(.235,-.10,.03),(.30,-.19,0),.0050,0),((.2,-.6,-.3),(.255,-.02,.05),(.345,-.10,0),.0040,0),((-.9,-.3,-.3),(.215,-.10,.02),(.205,-.235,0),.0034,1),((.3,.5,-.3),(.27,.03,.03),(.40,-.05,0),.0034,0),((-.2,.1,-.3),(.25,-.05,.07),(.37,.05,0),.0056,0)]

def tune():
    for m in bpy.data.materials:
        if m.name.startswith('bladeline'):
            for q in m.node_tree.nodes:
                if q.bl_idname=='ShaderNodeEmission': q.inputs[1].default_value=.25

def ribbon(phase,o=None):
    """A torn strip of his scarf knotted to the sword, streaming in the wind. phase 0..1 loops."""
    nu,nv=70,12; hx,hy=-1.17,4.4; h=float(height(np.array([hx]),np.array([hy]))[0]); st=RIB; L_=.62; w=.13; P=[]; x=y=z=0.0; r=np.random.default_rng(2); tears=[r.random() for _ in range(nv+1)]
    X,Y,Z=[],[],[]; du=L_/nu
    for i in range(nu+1):
        u=i/nu; a=2*np.pi; env=min(1,u*2.4); sl=env*(.55*math.sin(a*(phase*2-u*1.35))+.26*math.sin(a*(phase*3-u*2.6)+1.1)); dz=-.20-.22*(1-u)+.34*env*math.sin(a*(phase*2-u*1.1)+.7)
        X.append(x);Y.append(y);Z.append(z); q=math.hypot(1,sl,dz); x+=du/q; y+=du*sl/q; z+=du*dz/q
    for i in range(nu+1):
        u=i/nu; ww=w*(.35+.65*sst(0,.18,u))
        for j in range(nv+1):
            v=j/nv-.5; cur=.030*math.sin(2*np.pi*(phase*2-u*1.6+v*.55))*min(1,u*3); fold=.012*math.cos(v*15+u*5)*(1-u*.5); P.append((st[0]+X[i],st[1]+Y[i]+cur+fold,st[2]+Z[i]+v*ww*(1-.10*math.sin(9*u+v*4))+.035*v*math.sin(2*np.pi*(phase*2-u))*u))
    F=[]
    for i in range(nu):
        for j in range(nv):
            if i/nu>.80+.20*tears[j]-(.10 if j in(3,8) else 0): continue
            if abs(i/nu-.60)<.14 and j==int(7+1.5*math.sin(i*.35)): continue
            F.append((i*(nv+1)+j,i*(nv+1)+j+1,(i+1)*(nv+1)+j+1,(i+1)*(nv+1)+j))
    if o is None:
        m,n,out=material('scarfcloth'); d=n('ShaderNodeBsdfDiffuse',Color=(.17,.018,.013,1)).outputs[0]; tr=n('ShaderNodeBsdfTranslucent',Color=(.30,.040,.020,1)).outputs[0]; n.put(out,'Surface',n('ShaderNodeMixShader',i0=.45,i1=d,i2=tr).outputs[0]); return new_obj('ribbon',P,F,None,[m],None)
    o.data.vertices.foreach_set('co',np.array(P,np.float32).ravel()); o.data.update(); return o
RIB=(0,0,0)

def RIB_(): return RIB
def setrib():
    global RIB
    bl=bpy.data.objects['blade']; bpy.context.view_layer.update(); RIB=tuple(bl.matrix_world@Vector((0,0,.4)))

def brother(x=-.35,y=13.5):
    """The other one, standing on the rise behind, looking this way."""
    b=Brother('drifter',wet=0.0); h=float(height(np.array([x]),np.array([y]))[0]); p=pose(at=(0,0,22.0),turn=.12,look=(-.1,-.05),feet=((1.6,3.4,0,.3),(-1.4,-3.8,0,-.35)),hands=((1.0,7.2,11.5),(1.2,-7.4,11.0)))
    b.set(p); b.eye(.8,.5); b.root.rotation_euler=(0,0,-math.pi/2-.10); b.root.location=(x,y,h-.02); return b

# ---- the layers
import time
out,W,spp,th=sys.argv[1],int(sys.argv[2]),int(sys.argv[3]),int(sys.argv[4]); modes=sys.argv[5:]; os.makedirs(out,exist_ok=True); t0=time.time()
s,b,hb,cam=build(W,spp,th); O=bpy.data.objects; b.eye(.34,0.0); rib=O['ribbon']; sun=O['sun']; fill=next(o for o in O if o.name.startswith('fill')); bg=[n for n in s.world.node_tree.nodes if n.bl_idname=='ShaderNodeBackground'][0]; wk=bg.inputs['Strength'].default_value
hz=[n for m in bpy.data.materials if m.name.split('.')[0] in('sand','hulk') for n in m.node_tree.nodes if n.bl_idname=='ShaderNodeEmission']; hk=[n.inputs['Strength'].default_value for n in hz]
def dead(ms,keep=()):                     # no power: every lamp strip goes dark. Returns what it takes to switch them on again
    q=[]
    for m in ms:
        if not m.use_nodes or m.name.split('.')[0] in('sand','hulk') or 'eye' in m.name: continue
        for n in m.node_tree.nodes:
            i=n.inputs.get('Strength') if n.bl_idname=='ShaderNodeEmission' else n.inputs.get('Emission Strength') if n.bl_idname=='ShaderNodeBsdfPrincipled' else None
            if i is None or (not i.links and i.default_value==0): continue
            f=i.links[0].from_socket if i.links else None; q.append((m,i,f,i.default_value))
            if f: m.node_tree.links.remove(i.links[0])
            i.default_value=0
    return q
strips=dead(bpy.data.materials); print('STRIPS',[q[0].name for q in strips])
im=s.render.image_settings; H=s.render.resolution_y
isbig=lambda o:o.name.startswith(('sand','wreck','scrap'))
def lights(world,sunk,spark=None):
    bg.inputs['Strength'].default_value=wk*world; fill.hide_render=not world; sun.hide_render=not sunk
    for n,k in zip(hz,hk): n.inputs['Strength'].default_value=k*world
    if spark: L=bpy.data.lights.new('sp','POINT'); L.energy=.55; L.color=(.55,.75,1); L.shadow_soft_size=.004; o=O.new('sp',L); s.collection.objects.link(o); o.location=spark; return o
def go(name,alpha=False,border=None):
    s.render.film_transparent=alpha; im.file_format='OPEN_EXR'; im.color_mode='RGBA' if alpha else 'RGB'; im.color_depth='16'; r=s.render; r.use_border=bool(border); r.use_crop_to_border=bool(border)
    if border: r.border_min_x,r.border_max_x,r.border_min_y,r.border_max_y=border
    s.view_settings.view_transform='Standard'; r.filepath=f'{out}/{name}.exr'; bpy.ops.render.render(write_still=True); print('LAYER',name,round(time.time()-t0),flush=True)
from bpy_extras.object_utils import world_to_camera_view as w2c
bpy.context.view_layer.update(); tip=hb.matrix_world@Vector((-.2,.0,-.55)); print('TIP',tuple(w2c(s,cam,tip)),flush=True); rib.hide_render=True
rib.hide_render=True
for m in sorted(modes,key=lambda m:(m=='M')+2*m.startswith('ribbon')):      # these two change the scene, so they come last
    if m=='A': lights(1,0); go('A')
    elif m=='B': lights(0,1); go('B')
    elif m=='P': o=lights(0,0,tip+Vector((.03,-.03,.03))); s.cycles.samples=20; go('P'); O.remove(o); s.cycles.samples=spp
    elif m=='E':
        lights(0,0); b.eye(.34,1.0); [q[0].node_tree.links.new(q[2],q[1]) for q in strips if q[2] and q[0].name=='glow']; s.cycles.samples=12; go('E'); b.eye(.34,0.0); dead(bpy.data.materials); s.cycles.samples=spp
    elif m=='mask':
        lights(1,0)
        for o in O:
            if isbig(o): o.is_holdout=True
        s.cycles.samples=24; go('mask',True); s.cycles.samples=spp
        for o in O: o.is_holdout=False
    elif m=='M':
        x,y=-3.88,13.3; q=w2c(s,cam,Vector((x,y,float(height(np.array([x]),np.array([y]))[0])))); print('MATE',tuple(q),flush=True); bd=(q.x-.09,q.x+.17,q.y-.05,q.y+.36); lights(1,1); go('M0',False,bd); old=set(bpy.data.materials); mb=brother(x,y); dead([m for m in bpy.data.materials if m not in old]); mb.eye(.7,.25); go('M1',False,bd); open(out+'/M.txt','w').write(repr(bd))
    elif m.startswith('ribbon'):
        a,z,n=[int(v) for v in m.split(':')[1:]]; lights(1,1); rib.hide_render=False
        for o in list(O):
            if isbig(o): o.hide_render=True
            elif o!=rib and o.type in('MESH','CURVE'): o.is_holdout=True
        q=w2c(s,cam,Vector(RIB_()));  bd=(q.x-.03,q.x+.19,q.y-.13,q.y+.10); open(out+'/ribbon.txt','w').write(repr(bd)); s.cycles.samples=24
        for i in range(a,z): ribbon(i/n,rib); go(f'rib{i:02d}',True,bd)
print('END',round(time.time()-t0))
