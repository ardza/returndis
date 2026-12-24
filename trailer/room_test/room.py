# ------------------------------------------------------------------ the room: Press Row
X0,X1=410,1590; WY=40; WH=200
box((*P(X0-40,640).xy,-12),(*P(X1+40,30).xy,-6),M['black'],bevel=0)                 # what is under the gaps
# floor plates, each a little different: height, tilt, tone, some with tread
gw,gh=94,62; HOLES={(5,6),(9,3),(2,3)}; iy=0; y=WY-4
def plate_(x,y,w,h,mat):
    a,b=P(x+1.0,y+h-.6),P(x+w-1.0,y+.6); o=box((a.x,a.y,-5),(b.x,b.y,0),mat,bevel=1.3,seg=2); o.location.z=R(-.5,.35); o.rotation_euler=(R(-.0035,.0035),R(-.0035,.0035),0)
    for qx in (a.x+6,b.x-6):
        for qy in (a.y+6,b.y-6): hexb((qx,qy,o.location.z-.2),1.5)
while y<620:
    ix=0; x=X0-30
    while x<X1:
        t=(ix*7+iy*11)%9; mt=M['tread'] if (ix//2*5+iy//2*3)%7 in (1,4) else M['floor']
        if (ix,iy) in HOLES:                                                          # a grate over the warm pipes below
            a,b=P(x+1,y+gh-.6),P(x+gw-1,y+.6)
            for k in range(13): q=a.x+4+k*(b.x-a.x-8)/12; box((q-1.1,a.y,-4),(q+1.1,b.y,0),M['rail'],bevel=.3)
            for q in (a.y,(a.y+b.y)/2-2,b.y-4): box((a.x,q,-3.4),(b.x,q+4,-.5),M['rail'],bevel=.4)
            rod((a.x,(a.y+b.y)/2-20,-26),(b.x,(a.y+b.y)/2-20,-26),9,M['pipe']); light(((a.x+b.x)/2,(a.y+b.y)/2+8,-14),(1,.33,.07),260,10)
        else: plate_(x,y,gw,gh,mt)
        x+=gw; ix+=1
    y+=gh; iy+=1
# painted lines worn into the floor
for (a,b,w) in (((430,300),(700,300),4),((1210,300),(1580,300),4)):
    p,q=P(*a),P(*b); h=w/2; o=box((min(p.x,q.x)-h,min(p.y,q.y)-h,.2),(max(p.x,q.x)+h,max(p.y,q.y)+h,.45),M['yel'],bevel=0)
# ------------------------------------------------------------------ the back wall
wy=P(0,WY).y; DX0,DX1=P(904,0).x,P(1014,0).x
def wall(xa,xb):
    x=xa
    while x<xb-1:
        w=min(R(52,78),xb-x); w=xb-x if xb-x-w<30 else w; dz=R(0,5); mt=M['wall'] if rng.random()<.6 else M['wall2']
        box((x+.8,wy-dz,26),(x+w-.8,wy+14,92),mt,bevel=1.4); box((x+.8,wy-dz*.4-1,94),(x+w-.8,wy+14,WH),M['wall2'] if mt is M['wall'] else M['wall'],bevel=1.4)
        for zz in (31,87,99): 
            for qx in (x+6,x+w-6): hexb((qx,wy-dz-.2,zz),1.7,d=(0,-1,0))
        if rng.random()<.45:                                                          # a louvre
            for k in range(7): o=box((x+12,-1.0,0),(x+w-12,1.0,5),M['dark'],bevel=.4); o.location=(0,wy-dz-1.5,42+k*5.6); o.rotation_euler=(.5,0,0)
        x+=w
    box((xa,wy-9,0),(xb,wy+14,20),M['body2'],bevel=2); box((xa,wy-10.5,20),(xb,wy+14,25.5),M['haz'],bevel=1.2)
for a,b in ((P(X0-30,0).x,DX0-12),(DX1+12,P(X1+30,0).x)): wall(a,b)
# ribs, pipes and cable trays, so the light has something to climb over
for gx in (470,612,760,872,1046,1190,1335,1478):
    x=P(gx,0).x; box((x-7,wy-15,0),(x+7,wy+4,WH),M['body'],bevel=2.0); box((x-10,wy-18,0),(x+10,wy+2,14),M['body2'],bevel=2)
    for zz in range(24,190,18): hexb((x,wy-15.2,zz),1.9,d=(0,-1,0))
for zz,r,mt,off in ((106,5.5,'pipe',20),(119,3.6,'rail',19),(152,8.5,'pipe',24)):
    for xa,xb in ((P(X0-30,0).x,DX0-16),(DX1+16,P(X1+30,0).x)):
        rod((xa,wy-off,zz),(xb,wy-off,zz),r,M[mt]); q=xa+30
        while q<xb: rod((q-3,wy-off,zz),(q+3,wy-off,zz),r*1.28,M['body2'],bevel=.6); q+=R(70,130)
for k in range(5): a=R(430,840) if k<3 else R(1060,1400); b=a+R(70,140); cable([P(a,WY)+V((0,-22,100)),P(a+(b-a)*.3,WY)+V((0,-25,70-R(0,16))),P(a+(b-a)*.7,WY)+V((0,-25,66-R(0,16))),P(b,WY)+V((0,-22,100))],1.5,M['rub'])
# the shut door: a heavy frame with the red field the game locks a room with
for sx,x in ((-1,DX0),(1,DX1)): box((x-9 if sx<0 else x-3,wy-20,0),(x+3 if sx<0 else x+9,wy+20,150),M['body'],bevel=2.2); box((x-4 if sx<0 else x-1,wy-21.5,4),(x+1 if sx<0 else x+4,wy-19,140),M['red'],bevel=.5); [hexb((x+sx*5,wy-20.2,z_),2,d=(0,-1,0)) for z_ in range(16,146,16)]
box((DX0-12,wy-24,140),(DX1+12,wy+10,176),M['body2'],bevel=3); box((DX0+8,wy-26,150),(DX1-8,wy-23,160),M['haz'],bevel=.6)
for k in range(9): z0=k*16+1; box((DX0+3,wy+18+ (k%2)*1.5,z0),(DX1-3,wy+24,z0+14.6),M['dark'],bevel=1.4)                                  # roller shutter behind the field
def field():
    m,n,o=material('field'); p=n.scale(n('ShaderNodeNewGeometry').outputs['Position'],(1/U,)*3); z=n('ShaderNodeSeparateXYZ',i0=p).outputs[2]; a=n.noise(n.scale(p,(.05,.05,.02)),1,3); l=n.math('ABSOLUTE',n.math('SUBTRACT',n.math('FRACT',n.add(n.mul(z,1/17),n.mul(a,.5))),.5)); k=n.add(n.ramp(l,.07,.0),n.ramp(z,60,0,.02,.30))
    n.put(o,'Surface',n('ShaderNodeAddShader',i0=n('ShaderNodeBsdfTransparent').outputs[0],i1=n('ShaderNodeEmission',Color=(1,.035,.12,1),Strength=n.mul(k,.55)).outputs[0]).outputs[0]); return m
box((DX0+3,wy-6,0),(DX1-3,wy-5.6,140),field(),bevel=0); light(((DX0+DX1)/2,wy-26,24),(1,.05,.13),130,20)
# caged work lamps over the floor
LAMPS=[]
def worklamp(gx,col,mat,pw):
    x=P(gx,0).x; e=E('lamp',loc=(x,wy-20,96)); box((-3,-2,-4),(3,16,4),M['body2'],e,bevel=1); o=lathe([(0,3.2),(3,3.6),(10,9.5),(12,10),(12.6,9.2)],M['body'],e,28,(0,-6,3),(0,-.62,-.78),.3); lathe([(9.2,8.6),(9.6,8.6),(10.6,5),(11,.01)],mat,e,24,(0,-6,3),(0,-.62,-.78))
    l=bpy.data.lights.new('spot','SPOT'); l.energy=pw; l.color=col; l.spot_size=math.radians(112); l.spot_blend=.8; l.shadow_soft_size=8*U; q=bpy.data.objects.new('spot',l); s.collection.objects.link(q); q.parent=e; q.location=(0,-16,-9); q.rotation_mode='QUATERNION'; q.rotation_quaternion=V((0,-.72,-.70)).to_track_quat('-Z','Y'); LAMPS.append(q)
worklamp(541,(1,.70,.38),M['lampc'],2600); worklamp(816,(.62,.82,1),M['lampw'],1500); worklamp(1118,(.62,.82,1),M['lampw'],1700); worklamp(1406,(1,.70,.38),M['lampc'],2800)
# ------------------------------------------------------------------ conveyor belts
def belt(xa,xb,ya,yb,d):
    a,b=P(xa,yb),P(xb,ya); box((a.x,a.y,-1),(b.x,b.y,3),M['black'],bevel=0); n=int((b.x-a.x)/17); w=(b.x-a.x)/n
    for k in range(n):
        x=a.x+k*w; o=box((x+.7,a.y+9,3),(x+w-.7,b.y-9,7),M['slat'],bevel=.9)
        if k%5==2:                                                                    # worn chevrons
            for q in (1,-1): m_=(a.y+b.y)/2; t=bmesh.new(); v=[t.verts.new(p) for p in ((x+w/2+d*13,m_,7.15),(x+w/2+d*4,m_,7.15),(x+w/2-d*15,m_+q*26,7.15),(x+w/2-d*6,m_+q*26,7.15))]; t.faces.new(v); mk(t,M['yel'],bevel=0)
    for y0,y1 in ((a.y,a.y+9),(b.y-9,b.y)):
        x=a.x
        while x<b.x-1: q=min(x+94,b.x); box((x+.5,y0,0),(q-.5,y1,11),M['rail'],bevel=1.4); hexb((x+7,(y0+y1)/2,10.6),1.7); hexb((q-7,(y0+y1)/2,10.6),1.7); x=q
    for x in (a.x,b.x): 
        rod((x,a.y+5,5),(x,b.y-5,5),6.5,M['pist']); [box((x-6,yy-4,0),(x+6,yy+4,14),M['body2'],bevel=1.6) for yy in (a.y+3,b.y-3)]
belt(210,770,164,240,1); belt(1150,1710,164,240,-1)
# ------------------------------------------------------------------ the machines used as cover
def bench(x,y,w,h,lv,sd,sign=None):
    global rng; keep,rng=rng,np.random.default_rng(sd); a,b=P(x,y+h),P(x+w,y); H=(26,54,82)[lv-1]; mt=M['body']
    box((a.x+2,a.y+2,3),(b.x-2,b.y-2,H-3),M['body2'],bevel=1.5); box((a.x-1,a.y-1,0),(b.x+1,b.y+1,6),M['haz'],bevel=1.4); box((a.x-1.5,a.y-1.5,H-6),(b.x+1.5,b.y+1.5,H),mt,bevel=2.2); n=round(w/64); sw=(b.x-a.x)/n
    rows=[(8,H-8)] if lv==1 else [(8,H/2-1),(H/2+1,H-8)]
    for z0,z1 in rows:
        for k in range(n):
            xa,xb=a.x+k*sw+2,a.x+(k+1)*sw-2; box((xa,a.y-1.6,z0),(xb,a.y+3,z1),mt if rng.random()<.6 else M['wall'],bevel=1.2); t=rng.random() if not (sign and z0>20) else .95; m_=(z0+z1)/2
            for qx in (xa+4,xb-4):
                for qz in (z0+3.5,z1-3.5): hexb((qx,a.y-1.8,qz),1.3,d=(0,-1,0))
            if t<.35:
                for j in range(5): o=box((xa+12,-.8,-1.2),(xb-12,.8,1.2),M['dark'],bevel=.3); o.location=(0,a.y-2.2,m_-8+j*4); o.rotation_euler=(.6,0,0)
            elif t<.55: lathe([(0,7.5),(1.6,7.5),(2.2,6.2),(1.6,6.0),(1.4,.01)],M['rail'],None,28,((xa+xb)/2,a.y-1.4,m_),(0,-1,0),.2); box(((xa+xb)/2-.5,a.y-4,m_-1),((xa+xb)/2+.5,a.y-3,m_+5),M['red'],bevel=.1)
            elif t<.7: rod((xa+14,a.y-6,m_),(xb-14,a.y-6,m_),1.4,M['rail']); [rod((q,a.y-6,m_),(q,a.y,m_),1.2,M['rail']) for q in (xa+15,xb-15)]
            elif t<.8: ball((xb-10,a.y-2,z1-5),1.6,M['lampc'] if rng.random()<.6 else M['red'])
    if sign:
        t=bpy.data.curves.new('t','FONT'); t.body=sign; t.size=9; t.align_x='CENTER'; t.space_character=1.15; t.materials.append(M['bone']); o=bpy.data.objects.new('t',t); s.collection.objects.link(o); o.parent=ROOT; o.location=((a.x+b.x)/2,a.y-1.95,H-18); o.rotation_euler=(math.pi/2,0,0)
    # on top: a hatch, pipes, whatever the last shift left
    cx=(a.x+b.x)/2; box((a.x+16,a.y+18,H),(a.x+62,b.y-22,H+2.4),M['wall'],bevel=.8); [hexb((qx,qy,H+2.2),1.4) for qx in (a.x+20,a.x+58) for qy in (a.y+22,b.y-26)]
    if lv>1: rod((cx+8,b.y-14,H+4),(b.x-12,b.y-14,H+4),5,M['pipe']); rod((b.x-12,b.y-14,H+4),(b.x-12,b.y-14,H-6),5,M['pipe']); ball((b.x-12,b.y-14,H+4),6,M['pipe'])
    if lv==3: lathe([(0,17),(3,17),(4,14),(22,14),(24,11),(25,.01)],M['wall'],None,40,(cx-6,(a.y+b.y)/2+4,H),(0,0,1),.5); [hexb((cx-6+math.cos(q)*15.5,(a.y+b.y)/2+4+math.sin(q)*15.5,H+3),1.3) for q in np.linspace(0,TAU,10)[:-1]]
    # snow lying on it, thick at the back, slumping over the front lip; icicles under the lip
    dn=np.random.default_rng(sd); fr=lambda u:.30+.26*fb(u*w,3,.021,3,sd%97)
    def hf(u,v,xx,yy):
        k=sst(fr(u)+.62,fr(u)+.30,v)*sst(-.01,.035,u)*sst(1.01,.965,u); return H-1.6+k*(7+5*fb(xx,yy,.035,3,sd%31))
    drift(x+1,x+w-1,y+1,y+h-1,hf,150,60)
    q=a.x+4
    while q<b.x-4:
        if dn.random()<.72: L=dn.uniform(3,15)*(1.3 if dn.random()<.2 else .7); lathe([(0,1.5),(L*.4,.95),(L,.05)],M['ice'],None,8,(q,a.y-1.6,H-5.6),(0,0,-1))
        q+=dn.uniform(2.5,7.5)
    # snow blown against its foot
    drift(x-14,x+w+12,y+h-6,y+h+18,lambda u,v,xx,yy:-4+ (15+9*fb(xx,1,.03,3,sd%53))*sst(1.0,.12,v+.25*fb(xx,yy,.05,3,5))*sst(0,.12,u)*sst(1,.88,u)*max(0,.35+1.5*fb(xx,2,.013,2,sd%71)),130,30); rng=keep
for o in G['room']['ob']:
    if 250<o['x']<1600 and o['y']==336: bench(o['x'],o['y'],o['w'],o['h'],o['level'],o['seed']%100000,'DO NOT LICK' if o['x']==1037 else None)
# the drift along the wall
drift(X0-30,900,WY-3,WY+46,lambda u,v,x,y:-4+33*sst(.95,.0,v+.30*fb(x,1,.012,4,3)+.10*fb(x,y,.06,3,4))*(.75+.5*fb(x,4,.02,3,6)),420,50); drift(1018,X1+30,WY-3,WY+46,lambda u,v,x,y:-4+33*sst(.95,.0,v+.30*fb(x,1,.012,4,13)+.10*fb(x,y,.06,3,14))*(.75+.5*fb(x,4,.02,3,16)),420,50)
# ------------------------------------------------------------------ the presses at the bottom of the picture: framed plates in the floor, two about to come down
for hz_ in G['room']['hz']:
    if hz_['type']!='press' or not 400<hz_['x']<1600: continue
    a,b=P(hz_['x']-65,605),P(hz_['x']+65,475); hot=hz_['s']=='warn' or hz_['x']==435
    for q in ((a.x,b.y-9,b.x,b.y),(a.x,a.y,a.x+9,b.y-9),(b.x-9,a.y,b.x,b.y-9)): box((q[0],q[1],0),(q[2],q[3],8),M['hazf'],bevel=1.2)
    box((a.x+9,a.y,-2),(b.x-9,b.y-9,1.4),M['dark'],bevel=0)
    for k in range(4): xa=a.x+13+k*(b.x-a.x-26)/4; box((xa+1.5,a.y,1),(xa+(b.x-a.x-26)/4-1.5,b.y-14,5),M['wall'] if not hot else M['body2'],bevel=1.2)
    if hot:
        for k in range(5): xa=a.x+13+k*(b.x-a.x-26)/4; box((xa-1.0,a.y,1.2),(xa+1.0,b.y-13,2.6),M['hot'],bevel=0)
        box((a.x+12,b.y-13.5,1.2),(b.x-12,b.y-11,2.6),M['hot'],bevel=0); light(((a.x+b.x)/2,b.y-40,14),(1,.27,.04),330,24)
    for q in (a.x+4.5,b.x-4.5): hexb((q,b.y-4.5,8),2.2)
# ------------------------------------------------------------------ litter: the things nobody swept up
for k in range(150):
    x,y=R(440,1560),R(60,540); t=rng.random(); p=P(x,y,.6)
    if any(o['x']-6<x<o['x']+o['w']+6 and o['y']-30<y<o['y']+o['h']+6 for o in G['room']['ob']) or 160<y<244 and (x<780 or x>1140): continue
    if t<.5: hexb(p,R(1.3,2.6))
    elif t<.75: a=R(0,TAU); L=R(3,9); rod(p+V((0,0,.8)),p+V((math.cos(a)*L,math.sin(a)*L,1.0)),R(.6,1.2),M['rail'] if t<.62 else M['pipe'],n=8,bevel=0)
    else: a=R(0,TAU); o=box((-R(2,5),-R(1.5,4),0),(R(2,5),R(1.5,4),.8),M['body2'],bevel=.2); o.location=p; o.rotation_euler=(R(-.2,.2),R(-.2,.2),a)
# a red tool box on the bench, a mug somebody meant to come back for
b_=P(1086,352,54); box(b_+V((-12,-7,0)),b_+V((12,7,10)),enamel('tb',(.40,.03,.02,1)),bevel=1.2); cable([b_+V((-6,0,10)),b_+V((-6,0,16)),b_+V((6,0,16)),b_+V((6,0,10))],.9,M['rail'])
