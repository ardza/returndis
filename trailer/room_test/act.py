# ------------------------------------------------------------------ light: one cold source through the broken roof windows, front left; the rest are lamps and heat
w=s.world.node_tree; w.nodes.clear(); n=N(w); n.put(n('ShaderNodeOutputWorld'),'Surface',n('ShaderNodeBackground',Color=(.13,.20,.32,1),Strength=.13).outputs[0])
def sun(name,d,e,col,ang): L=bpy.data.lights.new(name,'SUN'); L.energy=e; L.angle=math.radians(ang); L.color=col; k=bpy.data.objects.new(name,L); s.collection.objects.link(k); k.rotation_mode='QUATERNION'; k.rotation_quaternion=V(d).normalized().to_track_quat('-Z','Y'); return k
KEYD=V((.62,.42,-.66)).normalized(); sun('key',KEYD,8.0,(.70,.85,1),1.1); sun('rim',(-.45,-.72,-.42),.9,(.45,.62,1),6)
# the window frames up in the roof: what the light has to get past
ZT=420; off=V((KEYD.x,KEYD.y,0))*(-ZT/ -KEYD.z)*-1
def blk(x0,y0,x1,y1): a=P(x0,y1)-V((KEYD.x,KEYD.y,0))/(-KEYD.z)*ZT; b=P(x1,y0)-V((KEYD.x,KEYD.y,0))/(-KEYD.z)*ZT; o=box((a.x,a.y,ZT),(b.x,b.y,ZT+4),M['black'],bevel=0); o.visible_camera=False; return o
wx=[(448,556),(580,738),(764,884),(908,1052),(1076,1200),(1226,1362)]; Y0,Y1=58,505
blk(100,-400,wx[0][0],900); blk(wx[-1][1],-400,2000,900); blk(wx[0][0],-400,wx[-1][1],Y0); blk(wx[0][0],Y1,wx[-1][1],900)
for (a,b),(c_,d_) in zip(wx,wx[1:]): blk(b,Y0,c_,Y1)
for (a,b) in wx:
    for y in (186,346): blk(a,y,b,y+7)
    blk((a+b)/2-2.5,Y0,(a+b)/2+2.5,Y1)
for a,b,c_,d_ in ((1076,186,1200,346),(448,186,502,346),(1294,58,1362,186),(764,58,824,186),(1138,346,1200,505),(448,346,556,505)): blk(a,b,c_,d_)        # panes boarded over
exec(open(HERE+'/heroes.py').read())
stamper(806,276,.12,.62); rivetback(918,455,-1.0,1.0); rivetback(640,302,.25,0.0,hot=False,step=1.0); spooler(690,112,.12,.12); spooler(1292,300,2.5,-.16,roll=1.1)
p0=P(505,128); lathe([(0,7),(2,7),(3,3.2),(13,2.6),(15,4),(17,4),(18,2)],M['yel'],None,20,p0,(0,0,1),.4); cable([p0+V((0,0,14)),p0.lerp(P(650,112),.4)+V((0,0,3)),p0.lerp(P(650,112),.8)+V((0,0,8)),P(672,112,26)],1.0,M['cable'])
# ------------------------------------------------------------------ the fight
r2=np.random.default_rng(9); rr=lambda a,b:float(r2.uniform(a,b))
def orb(gx,gy,mat,col,r=6.2,z=17): p=P(gx,gy,z); ball(p,r,mat,None,20); light(p,col,46,5)

def orbmat(name,edge,core):
    m,n,o=material(name); f=n('ShaderNodeLayerWeight',Blend=.5).outputs['Facing']; k=n.ramp(f,.42,.10); n.put(o,'Surface',n('ShaderNodeEmission',Color=n.mix(k,edge,core),Strength=n.add(n.mul(k,5.5),n.ramp(f,1.0,.4,.8,2.2))).outputs[0]); return m
M['orbo']=orbmat('orbo',(1,.16,.015,1),(1,.62,.28,1)); M['orbg']=orbmat('orbg',(1,.42,.03,1),(1,.84,.45,1))
for k in range(4):                                                      # the Stamper's two rings, with the same wide gaps
    for i in range(3):
        for rad in (74,128): a=.62+k*TAU/4+(i-1)*.21; x,y=806+math.cos(a)*rad,276+math.sin(a)*rad; (y>95 and not (717<x<883 and 326<y<400)) and orb(x,y,M['orbo'],(1,.33,.06))
for x,y in ((1190,196),(1238,250),(1172,302),(1395,262),(1120,420),(1262,440)): orb(x,y,M['orbg'],(1,.60,.12))
sa=-1.0                                                                   # the Rivetback's seam: hot rivets standing in the floor
for k in range(17):
    d_=46+k*20; x,y=918+math.cos(sa)*d_+rr(-1.2,1.2),455+math.sin(sa)*d_; p=P(x,y,0); h_=k/16; lathe([(0,1.3),(3.6,1.3),(3.8,2.9),(5,2.7),(5.9,1.3)],M['hotw'] if h_<.35 else M['hot'],None,14,p,(rr(-.12,.12),rr(-.12,.12),1)); k%2==0 and light(p+V((0,0,9)),(1,.30,.05),34,3)
def streak(p,d,L,r,mat): d=V(d).normalized(); return rod(V(p)-d*L/2,V(p)+d*L/2,r,mat,None,r*.35,n=8,bevel=0)
def burst(p,n_,mat,rng_=(8,34),up=1.0,r=.55):
    for k in range(n_): d=V((rr(-1,1),rr(-1,1),rr(-.1,1)*up)).normalized(); D=rr(*rng_); streak(V(p)+d*D,d,rr(3,11)*(1.2-D/rng_[1]*.6),rr(.3,1)*r,mat)
# Courier's carbine
mz=MUZ['courier']; tg=P(918,455,30); dr=(tg-mz).normalized(); D=(tg-mz).length
for t in (.16,.36,.56,.76): p=mz+dr*D*t; streak(p,dr,15,1.5,M['teal']); light(p,(.12,1,.72),42,3)
ball(mz+dr*2,3.4,M['teal']); light(mz+dr*8,(.15,1,.75),170,4)
for k in range(7): a=k/7*TAU; sd=dr.orthogonal().normalized(); d=(Matrix.Rotation(a,3,dr)@sd+dr*1.3).normalized(); streak(mz+d*7,d,rr(5,11),1.2,M['teal'])
burst(tg+V((4,6,12)),26,M['teal'],(6,30)); burst(tg+V((4,6,12)),20,M['hotw'],(8,40))
# Duelist's storm coil: lightning into the Stamper
def bolt_(a,b,r,mat,amp,depth=6,sd=1):
    g=np.random.default_rng(sd); pts=[V(a),V(b)]
    for i in range(depth):
        q=[pts[0]]
        for u,v in zip(pts,pts[1:]): m_=(u+v)/2; m_+=V(g.normal(0,1,3))*amp*(v-u).length; q+=[m_,v]
        pts=q
    c=bpy.data.curves.new('z','CURVE'); c.dimensions='3D'; c.bevel_depth=r; c.bevel_resolution=2; sp=c.splines.new('POLY'); sp.points.add(len(pts)-1)
    for i,(p,q) in enumerate(zip(sp.points,pts)): p.co=(*q,1); p.radius=1-.45*i/len(pts)
    c.materials.append(mat); o=bpy.data.objects.new('z',c); s.collection.objects.link(o); o.parent=ROOT; return pts
mz=MUZ['duelist']; tg=P(822,276,44); main=bolt_(mz,tg,.85,M['viow'],.040,6,3); bolt_(mz,tg+V((4,0,-14)),.42,M['vio'],.062,6,8); bolt_(mz,tg+V((-8,-6,10)),.38,M['vio'],.055,6,12)
for i,sd in ((14,5),(26,6),(40,7),(50,8)): a=main[i]; bolt_(a,a+V((rr(-30,4),rr(-26,26),rr(-20,8))),.34,M['vio'],.10,4,sd)
for i in (4,20,36,52): light(main[i]+V((0,0,4)),(.50,.34,1),120,6)
light(mz,(.55,.4,1),190,4); ball(mz,3.0,M['viow']); light(tg+V((8,-8,6)),(.55,.4,1),230,5); burst(tg,34,M['viow'],(6,38)); burst(tg,18,M['hotw'],(10,46))
for k in range(5): a=rr(0,TAU); q=tg+V((math.cos(a)*18,math.sin(a)*18-6,-18)); bolt_(q,q+V((rr(-16,16),rr(-12,12),rr(-20,4))),.4,M['vio'],.22,4,20+k)
# a soft front light that touches only the figures, so they stand out from the floor the way they do in the game
figs=bpy.data.collections.new('figs'); s.collection.children.link(figs)
def tree(o):
    for c_ in o.children: yield c_; yield from tree(c_)
for r_ in [o for o in ROOT.children if o.name.split('.')[0] in ('stamper','rivetback','spooler','courier','duelist')]:
    for o in tree(r_):
        if o.type in ('MESH','CURVE'): figs.objects.link(o)
fl=sun('figs',(-.25,.62,-.62),2.6,(.95,.96,1),8); fl.light_linking.receiver_collection=figs
rl=sun('figrim',(.55,-.80,-.25),2.2,(.60,.78,1),5); rl.light_linking.receiver_collection=figs
