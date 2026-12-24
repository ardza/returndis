# ------------------------------------------------------------------ the brothers: the game's own models in the game's own pose, with edges, seams and real paint
import re
def srgb(t): v=[int(a)/255 for a in re.findall(r'\d+',t)]; return tuple((c/12.92 if c<=.04045 else ((c+.055)/1.055)**2.4) for c in v)+(1,)
MUZ={}
def hero(key,x,y,sc,shell_c,shell2_c,gun):
    p=G['poses'][key]; e=E(key,loc=P(x,y),sc=sc); pal=p['pal']; k='h_'+key; c=lambda m:srgb(pal[m*6+3])
    seam=M['black']; slots=[paint(k+'s',shell_c,metallic=.30,rough=.34,wet=0,grime=.55,chips=.85,coat=.6),paint(k+'s2',shell2_c,metallic=.3,rough=.40,wet=0,grime=.6,chips=.8,coat=.5),metal(k+'f',(.040,.050,.075,1),.36,0,.5),metal(k+'m',(.42,.47,.55,1),.26,0,.5),metal(k+'g',(.10,.12,.16,1),.32,0,.5),M['cyan'],plain(k+'face',(.003,.005,.010,1),.08,0,1),paint(k+'c',tuple(v*.8 for v in c(7)[:3])+(1,),metallic=.05,rough=.6,wet=0,grime=.6,chips=.4,coat=.1),plain(k+'gl',(.02,.05,.08,1),.05,0,1),metal(k+'go',srgb(pal[9*6+3]),.25,0,.4),seam]
    gm={}
    for m,(rgb_,kind) in gun.items(): gm[m]=glow(f'{k}gun{m}',rgb_,kind) if isinstance(kind,(int,float)) else paint(f'{k}gun{m}',rgb_,metallic=.4,rough=.32,wet=0,grime=.5,chips=.9,coat=.5) if kind=='p' else metal(f'{k}gun{m}',rgb_,.26,0,.4)
    gs=[gm.get(m,seam) for m in range(10)]+[seam]; head=None
    for i,it in enumerate(p['items']):
        v=np.array(it['V']).reshape(-1,3); m=np.array(it['m']).reshape(3,3); o=np.array(it['o']); w=v@m.T+o; w[:,1]*=-1; bm=bmesh.new(); vs=[bm.verts.new(a) for a in w]
        for f,mt in zip(it['F'],it['M']):
            try: bm.faces.new([vs[j] for j in f]).material_index=mt
            except ValueError: pass
        ex=w.max(0)-w.min(0)
        if min(ex)<.05: 
            finish(f'{k}{i}',bm,gs if it['gp'] else slots,e,groove=0,bevel=0); continue
        ob=finish(f'{k}{i}',bm,gs if it['gp'] else slots,e,groove=.11,deep=.16,bevel=.16,seg=2)
    aim=V((math.cos(yw:=yaw(gun_aim[key])),math.sin(yw),0)); pts=np.vstack([(np.array(q['V']).reshape(-1,3)@np.array(q['m']).reshape(3,3).T+np.array(q['o']))*[1,-1,1] for q in p['items'] if q['gp']]); pr=pts@np.array(aim); tip=pts[pr>pr.max()-1.2].mean(0); MUZ[key]=P(x,y)+V(tip)*sc+aim*2
    return e
gun_aim=dict(courier=2.05,duelist=2.57)
hero('courier',1000,262,1.16,(.62,.31,.030,1),(.17,.105,.045,1),{0:((.09,.11,.15,1),'m'),1:((.02,.026,.04,1),'m'),2:((.45,.5,.58,1),'m'),3:((.006,.24,.19,1),'p'),4:((.10,1,.70,1),9),5:((.05,.8,.6,1),1.2)})
hero('duelist',1105,112,1.16,(.018,.135,.60,1),(.018,.055,.19,1),{0:((.10,.028,.36,1),'p'),1:((.022,.012,.07,1),'m'),2:((.60,.22,.07,1),'m'),3:((.30,.09,.03,1),'m'),4:((.50,.26,1,1),9),5:((.4,.2,1,1),1.5)})
