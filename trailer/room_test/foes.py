# ------------------------------------------------------------------ the Cold Shift machines, built from the game's own measurements (one body radius = q)
def yaw(a): return math.atan2(-math.sin(a)/KY,math.cos(a))
def hull(S,mat,parent,n=40,bevel=0.0,pw=2.6,thick=0):               # S: (x, half width, z low, z high) from front to back; rounded-square sections
    bm=bmesh.new(); rs=[]
    for x,w,z0,z1 in S:
        r=[]
        for i in range(n): t=i/n*TAU; c_,s_=math.cos(t),math.sin(t); r.append(bm.verts.new((x,w*math.copysign(abs(c_)**(2/pw),c_),(z0+z1)/2+(z1-z0)/2*math.copysign(abs(s_)**(2/pw),s_))))
        rs.append(r)
    for a,b in zip(rs,rs[1:]):
        for i in range(n): bm.faces.new((a[i],a[(i+1)%n],b[(i+1)%n],b[i]))
    bm.faces.new(rs[0]); bm.faces.new(rs[-1]); return mk(bm,mat,parent,bevel)
def shell(fn,mat,parent,nu=26,nv=18,th=1.0):                          # a curved plate with thickness
    vs=[];fs=[]
    for i in range(nu):
        for j in range(nv): vs.append(fn(i/(nu-1),j/(nv-1)))
    for i in range(nu-1):
        for j in range(nv-1): fs.append((i*nv+j,(i+1)*nv+j,(i+1)*nv+j+1,i*nv+j+1))
    o=new_obj('shell',vs,np.array(fs),None,[mat],parent); m=o.modifiers.new('so','SOLIDIFY'); m.thickness=th; m.offset=0; b=o.modifiers.new('b','BEVEL'); b.width=th*.3; b.segments=2; b.limit_method='ANGLE'; b.angle_limit=.8; return o
def leg(hip,knee,foot,q,parent,r=(.15,.105,.06),pad=True):
    hip,knee,foot=V(hip)*q,V(knee)*q,V(foot)*q; mid=hip.lerp(knee,.18); pill(hip,knee,r[0]*q*.72,r[1]*q*.72,M['legm'],parent); u=(knee-hip); sd=u.cross(V((0,0,1))).normalized()
    pill(hip.lerp(knee,.16)+V((0,0,r[0]*q*.35)),hip.lerp(knee,.80)+V((0,0,r[1]*q*.35)),r[0]*q,r[1]*q*.95,M['enam'],parent)                     # armor over the bone
    rod(knee-sd*r[1]*q*1.5,knee+sd*r[1]*q*1.5,r[1]*q*1.25,M['rust'],parent,bevel=.3); hexb(knee+sd*r[1]*q*1.5,r[1]*q*.75,parent,sd); hexb(knee-sd*r[1]*q*1.5,r[1]*q*.75,parent,-sd)
    pill(knee,foot,r[1]*q*.8,r[2]*q,M['legm'],parent); a=hip.lerp(knee,.55)-V((0,0,r[0]*q*.9)); rod(a,knee.lerp(foot,.55),r[2]*q*.55,M['pist'],parent,bevel=0); rod(a,a.lerp(knee.lerp(foot,.55),.5),r[2]*q*.9,M['slated'],parent,bevel=.2)
    if pad: lathe([(0,.15*q),(.03*q,.16*q),(.08*q,.10*q),(.13*q,.06*q)],M['slated'],parent,16,foot)
def rivetback(x,y,face,open_=1.0,sc=1.0,hot=True,step=0.0):
    q=15*1.25*1.2*sc; e=E('rivetback',loc=P(x,y),rot=yaw(face)); bz=(.62-.18*open_)*q
    for sd in (-1,1):
        for i,(hx,fx) in enumerate(((.45,1.0),(0,.08),(-.45,-.9))):
            sw=step*math.sin(i*2.1+(sd>0)*3.1)*.3; sp=1+.25*open_; hip=(hx,sd*.55,bz/q*.95); ft=((fx+sw)*sp,sd*1.25*sp,max(0,sw*.4)); kn=((hx+ft[0])/2*1.02,sd*(.55+ft[1]*sd)/2*1.12,bz/q+.52); leg(hip,kn,ft,q,e)
    hull([(1.02*q,.30*q,bz-.10*q,bz+.12*q),(.88*q,.52*q,bz-.20*q,bz+.22*q),(.45*q,.72*q,bz-.26*q,bz+.32*q),(-.2*q,.78*q,bz-.26*q,bz+.34*q),(-.75*q,.62*q,bz-.22*q,bz+.26*q),(-1.05*q,.30*q,bz-.12*q,bz+.14*q)],M['slated'],e)
    # overlapping plates along the nose and flanks
    for k,(xa,xb,w0,w1) in enumerate(((.98,.62,.40,.66),(.66,.28,.62,.80))): shell(lambda u,v,xa=xa,xb=xb,w0=w0,w1=w1,k=k:((xa+(xb-xa)*u)*q,(v*2-1)*(w0+(w1-w0)*u)*q,bz+(.36+.05*k-.16*(1-u)-.30*abs(v*2-1)**2.6)*q),M['enam'],e,th=1.1)
    shell(lambda u,v:((.80-.10*u)*q,(v*2-1)*(.50+.05*u)*q,bz+(.31+.07*u-.26*abs(v*2-1)**2.6)*q),M['haz'],e,nu=6,th=1.2)
    for sd in (-1,1):
        for k in range(5): hexb((q*(.50-.26*k),sd*q*(.77-.02*abs(k-1.5)),bz-.02*q),1.15,e,(0,sd,.25))
        for k in range(4): box((q*(-.05-.16*k),sd*q*.74-.8,bz-.16*q),(q*(.02-.16*k),sd*q*.74+.8,bz+.10*q),M['oil'],e,bevel=.3)
    # the rivet drum in its cradle, red hot when it is spun up
    D=V((-.28*q,0,bz+.36*q)); lathe([(-.40*q,.20*q),(-.40*q,.36*q),(-.34*q,.40*q),(-.12*q,.40*q),(-.11*q,.35*q),(.11*q,.35*q),(.12*q,.40*q),(.34*q,.40*q),(.40*q,.36*q),(.40*q,.20*q)],M['brass'],e,36,D,(0,1,0),.4)
    for k in range(12):
        a=k/12*TAU+.2
        for yy in (-.24,.24): o=lathe([(0,.055*q),(.05*q,.055*q),(.09*q,.03*q)],M['hotw'] if hot and k%2 else M['pist'],e,10,D+V((math.cos(a)*.39*q,yy*q,math.sin(a)*.39*q)),(math.cos(a),0,math.sin(a)))
    if hot: lathe([(-.105*q,.358*q),(.105*q,.358*q)],M['hot'],e,36,D,(0,1,0)); light(D+V((0,0,.75*q)),(1,.42,.10),34*open_,4,e)
    for sd in (-1,1): box((-.40*q,sd*.44*q-1,bz+.1*q),(-.14*q,sd*.44*q+1,bz+.48*q),M['slate'],e,bevel=.6); hexb((-.27*q,sd*.44*q+sd*1.2,bz+.36*q),2.0,e,(0,sd,0))
    # wing plates
    th_=math.radians(8+62*open_)
    for sd in (-1,1):
        def wing(u,v,sd=sd,lift=0.0,m=0.0):
            uu=m+u*(1-2*m); vv=m+v*(1-2*m); w=.80*math.sin(math.pi*(.20+.66*uu))**.8; r=vv*w; z=.17*math.sin(vv*math.pi*.62)+lift; yy=r*math.cos(th_)-z*math.sin(th_); zz=r*math.sin(th_)+z*math.cos(th_); return ((.40-1.50*uu)*q,sd*(.10+yy)*q,bz+(.40-.06*uu+zz)*q)
        shell(wing,M['bone'],e,34,20,1.0); shell(lambda u,v,w=wing:w(u,v,lift=.030,m=.10),M['enam'],e,28,16,.8)
        for k in range(7): p=V(wing(.10+.80*k/6,.93,lift=.03)); hexb(p,.95,e,(0,-sd*math.sin(th_),math.cos(th_)))
        for k in range(3): cable([wing(.25+.22*k,t,lift=-.035) for t in (.05,.35,.65,.92)],.7,M['slate'],e)                                                          # ribs on the inside
        rod((-.15*q,sd*.30*q,bz+.28*q),wing(.40,.55,lift=-.03),.9,M['pist'],e,bevel=0); rod((.40*q,sd*.10*q,bz+.41*q),(-1.02*q,sd*.10*q,bz+.35*q),1.3,M['rust'],e)
    # the riveting nozzle and its feed hose, two lamps on stalks
    nz=bz+.14*q; a,b=V((.80*q,0,nz)),V((1.42*q,0,nz+.04*q)); rod(a,a.lerp(b,.45),.27*q,M['slate'],e,.22*q,bevel=.4); rod(a.lerp(b,.4),a.lerp(b,.55),.25*q,M['rust'],e,bevel=.4); rod(a.lerp(b,.5),b,.165*q,M['pist'],e,.14*q,bevel=.4); rod(b,b+V((1.2,0,0)),.105*q,M['hotw'] if hot else M['oil'],e,bevel=0)
    cable([(.1*q,.25*q,bz+.42*q),(.45*q,.42*q,bz+.60*q),(.80*q,.34*q,bz+.46*q),(1.0*q,.15*q,nz+.18*q)],1.1,M['rub'],e); cable([(.1*q,-.25*q,bz+.42*q),(.45*q,-.40*q,bz+.56*q),(.80*q,-.32*q,bz+.42*q),(1.0*q,-.15*q,nz+.18*q)],1.1,M['rub'],e)
    for sd in (-1,1): p=V((1.02*q,sd*.52*q,bz+.80*q)); cable([(.62*q,sd*.30*q,bz+.25*q),(.78*q,sd*.46*q,bz+.55*q),p],1.0,M['slate'],e); lathe([(-.06*q,.05*q),(0,.11*q),(.10*q,.13*q)],M['slate'],e,18,p,(1,sd*.3,.1)); lathe([(.09*q,.105*q),(.13*q,.06*q),(.14*q,.001)],M['hotw'] if hot else M['lampw'],e,18,p,(1,sd*.3,.1))
    return e
def stamper(x,y,face,sq=1.0,sc=1.0):
    q=17*1.25*1.2*sc; e=E('stamper',loc=P(x,y),rot=yaw(face)); b=.78-.30*sq; bz=b*q
    for sd in (-1,1):
        leg((-.5,sd*.62,b+.15),(-.62,sd*1.22,b+.82),(-.10,sd*1.42,0),q,e,(.25,.17,.10)); leg((.45,sd*.5,b+.05),(.92,sd*.98,b+.28),(1.02,sd*1.10,0),q,e,(.14,.10,.07))
        for k in range(4): rod((-.10*q+(k-1.5)*.05*q-.09*q,sd*1.42*q,.02*q),(.16*q+(k-1.5)*.02*q,sd*(1.42+(k-1.5)*.13)*q,.02*q),.055*q,M['slated'],e,.03*q)
    hz=max(.20*q,bz-.35*q); box((-.74*q,-.76*q,hz-.20*q),(.76*q,.76*q,hz+.20*q),M['slate'],e,bevel=2.4,seg=3); box((.66*q,-.70*q,hz-.17*q),(.80*q,.70*q,hz+.03*q),M['haz'],e,bevel=.8); box((-.66*q,-.68*q,hz-.27*q),(.68*q,.68*q,hz-.19*q),M['pist'],e,bevel=.8)
    for sx in (-.58,.60):
        for sy in (-.60,.60): rod((sx*q,sy*q,hz+.15*q),(sx*q,sy*q,bz+.52*q),.085*q,M['pist'],e); rod((sx*q,sy*q,hz+.18*q),(sx*q,sy*q,hz+.30*q),.13*q,M['rust'],e); cable([V((sx*q+math.cos(t)*.13*q,sy*q+math.sin(t)*.13*q,hz+.30*q+t/40*.36*q)) for t in np.linspace(0,40,90)],.030*q,M['slated'],e)
    # housing: enamel, stepped, with a louvre, a filler cap and a welded patch
    box((-.70*q,-.58*q,bz+.02*q),(.56*q,.58*q,bz+.52*q),M['bone'],e,bevel=2.6,seg=3); box((-.60*q,-.48*q,bz+.50*q),(.34*q,.48*q,bz+.70*q),M['enam'],e,bevel=1.8,seg=3); box((.54*q,-.40*q,bz+.10*q),(.60*q,.40*q,bz+.42*q),M['oil'],e,bevel=.6)
    for k in range(6): o=box((-.7,-.36*q,-1.3),(.7,.36*q,1.3),M['slate'],e,bevel=.3); o.location=(.61*q,0,bz+(.14+.048*k)*q); o.rotation_euler=(0,.6,0)
    for sd in (-1,1): 
        box((-.52*q,sd*.585*q-.6,bz+.10*q),(.10*q,sd*.585*q+.6,bz+.42*q),M['enam'],e,bevel=.5); [hexb((qx*q,sd*.60*q,bz+qz*q),1.2,e,(0,sd,0)) for qx in (-.47,.05) for qz in (.15,.37)]; cable([(.35*q,sd*.58*q,bz+.35*q),(.55*q,sd*.80*q,bz+.20*q),(.45*q,sd*.80*q,hz+.10*q),(.30*q,sd*.70*q,hz)],1.3,M['rub'],e)
    ph=(.25+.75*sq)*q; C=V((-.12*q,0,bz+.68*q)); lathe([(0,.42*q),(.10*q,.42*q),(.12*q,.36*q),(.20*q,.36*q)],M['slate'],e,36,C,(0,0,1),.5); rod(C,C+V((0,0,ph)),.255*q,M['pist'],e,n=36); lathe([(0,.27*q),(.05*q,.31*q),(.17*q,.31*q),(.22*q,.24*q)],M['rust'],e,36,C+V((0,0,ph)),(0,0,1),.4)
    for k in range(3): lathe([(-.022*q,.262*q),(.022*q,.262*q)],M['hot'],e,36,C+V((0,0,ph*(.34+.22*k)))) if sq>.3 else None
    if sq>.3: light(C+V((.55*q,0,ph*.7)),(1,.40,.10),70*sq,4,e)
    [hexb(C+V((math.cos(a)*.34*q,math.sin(a)*.34*q,.10*q)),1.3,e) for a in np.linspace(0,TAU,9)[:-1]]
    # pressure gauge, needle in the red; work lamp
    g=V((.42*q,-.20*q,bz+.80*q)); dr=V((.86,0,.5)).normalized(); rod(g-dr*3,V((.25*q,-.20*q,bz+.66*q)),.07*q,M['rust'],e); lathe([(-.06*q,.20*q),(.05*q,.215*q),(.07*q,.19*q)],M['brass'],e,28,g,dr,.3); lathe([(.045*q,.185*q),(.047*q,.001)],glow('dial',(1,.86,.62,1),1.6),e,28,g,dr); up=dr.cross(V((0,1,0))); rod(g+dr*.056*q,g+dr*.058*q+(V((0,1,0))*.10-up*.12).normalized()*.15*q,.022*q,M['red'],e,n=8,bevel=0)
    p=V((.55*q,.36*q,bz+.62*q)); lathe([(-.10*q,.08*q),(0,.15*q),(.12*q,.17*q)],M['slate'],e,22,p,(1,.15,-.1)); lathe([(.10*q,.14*q),(.15*q,.08*q),(.16*q,.001)],M['lampc'],e,22,p,(1,.15,-.1)); return e
def spooler(x,y,face,lean=0.0,sc=1.0,roll=.4):
    q=15*1.25*1.2*sc; e=E('spooler',loc=P(x,y),rot=yaw(face)); W_=1.05*q; h=E('hub',e,(0,0,W_)); h.rotation_euler=(lean,0,0)
    for sd in (-1,1):
        yb=sd*.50*q; lathe([(-.055*q,W_*.84),(-.055*q,W_*.97),(-.03*q,W_),(.03*q,W_),(.055*q,W_*.97),(.055*q,W_*.84)],M['bone'],h,64,(0,yb,0),(0,1,0),0); lathe([(-.03*q,W_*.86),(.03*q,W_*.86)],M['enam'],h,48,(0,yb,0),(0,1,0)); lathe([(-.065*q,.18*q),(-.065*q,.40*q),(.065*q,.40*q),(.065*q,.18*q)],M['enam'],h,36,(0,yb,0),(0,1,0),.4)
        for k in range(6):
            a=roll+k/6*TAU; o=box((.34*q,-.05*q,-.115*q),(W_*.88,.05*q,.115*q),M['bone'] if k%3 else M['yel'],h,bevel=.7); o.location=(0,yb,0); o.rotation_euler=(0,a,0)
        for k in range(12): a=roll+.26+k/12*TAU; hexb((math.cos(a)*W_*.915,yb+sd*.055*q,math.sin(a)*W_*.915),1.05,h,(0,sd,0))
        for k in range(24): a=k/24*TAU; o=box((-.05*q,-.075*q,-.02*q),(.05*q,.075*q,.025*q),M['rub'],h,bevel=.25); o.location=(math.cos(a)*W_*1.005,yb,math.sin(a)*W_*1.005); o.rotation_euler=(0,-a+math.pi/2,0)
        lathe([(0,.21*q),(.12*q,.21*q),(.16*q,.15*q)],M['rust'],h,28,(0,yb+sd*.05*q,0),(0,sd,0),.4); hexb((0,yb+sd*.21*q,0),3.0,h,(0,sd,0))
    r0=.045*q; prof=[]                                                       # the wound cable: every turn is there
    for k in range(10): yk=(-.43+.86*k/9)*q; prof+= [(yk+math.sin(t)*.046*q,(.74+.03*math.sin(k*2.3))*q*.98+math.cos(t)*.046*q) for t in np.linspace(-1.35,1.35,6)]
    lathe(prof,M['cable'],h,64,(0,0,0),(0,1,0)); lathe([(p[0]*.96,p[1]+.055*q+.02*q*math.sin(i)) for i,p in enumerate(prof[12:44])],M['cable'],h,64,(0,0,0),(0,1,0))
    # axle fork, boom with a counterweight, wire guide with its lamp
    for sd in (-1,1): cable([(0,sd*.74*q,W_),(-.55*q,sd*.70*q,W_+.10*q),(-1.18*q,sd*.34*q,W_-.02*q),(-1.32*q,0,W_-.02*q)],.085*q,M['legm'],e); cable([(0,sd*.74*q,W_),(.60*q,sd*.70*q,W_+.42*q),(.98*q,sd*.30*q,W_+.55*q)],.07*q,M['legm'],e)
    T=[(-1.30*q,0,W_-.02*q),(-1.75*q,.05*q,W_-.25*q),(-2.15*q,.12*q,W_-.62*q),(-2.45*q,.2*q,W_-.72*q)]; cable(T,.085*q,M['legm'],e); lathe([(-.20*q,.12*q),(-.18*q,.25*q),(.18*q,.25*q),(.20*q,.12*q)],M['yel'],e,28,T[-1],(-1,.25,-.1),.6); cable([V(t)+V((0,0,.12*q)) for t in T],.8,M['rub'],e)
    rod((.98*q,-.36*q,W_+.55*q),(.98*q,.36*q,W_+.55*q),.10*q,M['rust'],e); box((.86*q,-.20*q,W_+.46*q),(1.12*q,.20*q,W_+.72*q),M['slate'],e,bevel=1.2); lathe([(0,.10*q),(.14*q,.12*q)],M['slate'],e,18,(1.08*q,.0,W_+.63*q),(1,0,-.05)); lathe([(.12*q,.10*q),(.16*q,.05*q),(.165*q,.001)],M['lampw'],e,18,(1.08*q,0,W_+.63*q),(1,0,-.05)); return e
