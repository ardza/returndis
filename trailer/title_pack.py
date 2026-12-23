# title_pack.py <layer dir> <out.js>: turns the layers from title_shot.py into src/title-art.js. Run with Blender's Python (it reads the .exr files); needs opencv and numpy too.
import sys,os,ast,json,base64; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
import bpy,cv2,numpy as np
d,out=os.path.abspath(sys.argv[1])+'/',sys.argv[2]; OW=int(os.environ.get('OW','1760'))
def exr(n):
    i=bpy.data.images.load(d+n+'.exr'); i.colorspace_settings.name='Non-Color'; w,h=i.size; a=np.empty(w*h*4,np.float32); i.pixels.foreach_get(a); bpy.data.images.remove(i); return a.reshape(h,w,4)[::-1][...,[2,1,0,3]].copy()
sr=lambda x:np.where(x<=.0031308,12.92*x,1.055*np.maximum(x,1e-6)**(1/2.4)-.055)
def grade(l):                      # film curve: deep shadows, soft highlights
    x=np.clip(l,0,None)*1.42; y=x.mean(-1,keepdims=True); x=np.clip(y+(x-y)*1.0,0,None); v=sr(1-np.exp(-x*1.25)); c=v*v*(3-2*v); return np.clip(v*.50+c*.50,0,1)
A,B,P,E=[exr(n)[...,:3] for n in 'ABPE']; M=exr('mask')[...,3]; h0,w0=M.shape; k=OW/w0; W,H=OW,round(h0*k); rs=lambda i:cv2.resize(i,(W,H),interpolation=cv2.INTER_AREA)
yy,xx=np.mgrid[0:h0,0:w0].astype(np.float32); xx/=w0; yy/=h0; r=np.hypot((xx-.62)*1.05,(yy-.55)*.9); g=(1-.55*np.clip((r-.25)/.65,0,1)**1.6)*(1-.42*np.clip((.42-yy)/.42,0,1)**.8*(1-.25*xx)); g=g[...,None]
fA,fB=A*g*.86,B*g*1.18; gA=grade(fA); gB=np.clip(grade(fA+fB)-gA,0,1); gP=np.clip(grade(fA+fB+P*.9)-gA-gB,0,1); gE=np.clip(grade(fA*.6+E*1.1)-grade(fA*.6),0,1); A,B,P,E,M=map(rs,(gA,gB,gP,gE,np.clip(M,0,1)))
webp=lambda im,q:'data:image/webp;base64,'+base64.b64encode(cv2.imencode('.webp',np.clip(im*255+.5,0,255).astype(np.uint8),[cv2.IMWRITE_WEBP_QUALITY,q])[1]).decode()
def box(m,pad=3): ys,xs=np.where(m); return [max(0,int(xs.min())-pad),max(0,int(ys.min())-pad),min(W,int(xs.max())+pad+1),min(H,int(ys.max())+pad+1)]
def cut(im,m,q): x0,y0,x1,y1=box(m); return dict(x=x0,y=y0,w=x1-x0,h=y1-y0,d=webp(im[y0:y1,x0:x1],q))
o=dict(w=W,h=H)
# the cut-outs: the head with its wires, and the sword behind it
core=cv2.erode((M>.85).astype(np.uint8),np.ones((9,9))); n,lab,st,ce=cv2.connectedComponentsWithStats(core); hd=1+int(np.argmax(st[1:,4])); sw=[i for i in range(1,n) if i!=hd and ce[i][0]<W*.55 and ce[i][1]<H*.6]
far=lambda m:cv2.distanceTransform((~m).astype(np.uint8),cv2.DIST_L2,5); sword=(far(np.isin(lab,sw))<far(lab==hd))&(yy2:=np.mgrid[0:H,0:W][0]<H*.62); lab=(M>.004); L=[]
for nm,sel in (('sword',lab&sword),('head',lab&~sword)):
    m=np.where(sel,M,0); x0,y0,x1,y1=box(m>.01); al=m[y0:y1,x0:x1]; o[nm]=dict(x=x0,y=y0,w=x1-x0,h=y1-y0,d=webp(np.dstack([al*0]*3+[al]),90)); L.append(m)
# what they hide: filled in from around them, so they can move a little against the ground
hole=cv2.dilate((M>.01).astype(np.uint8),np.ones((7,7))); f=4
def fill(im,q):
    s=cv2.resize((np.clip(im,0,1)*255).astype(np.uint8),(W//f,H//f),interpolation=cv2.INTER_AREA); hs=cv2.resize(hole,(W//f,H//f),interpolation=cv2.INTER_NEAREST); hs=cv2.dilate(hs,np.ones((3,3))); t=cv2.resize(cv2.inpaint(s,hs,5,cv2.INPAINT_TELEA),(W,H),interpolation=cv2.INTER_CUBIC).astype(np.float32)/255
    a=cv2.GaussianBlur(hole.astype(np.float32),(0,0),1.2)[...,None]; return im*(1-a)+t*a
o['A']=webp(fill(A,0),86); o['B']=webp(fill(B,0),84)
hb=box(L[1]>.01); sb=box(L[0]>.01)
o['head'].update(A=webp(A[hb[1]:hb[3],hb[0]:hb[2]],89),B=webp(B[hb[1]:hb[3],hb[0]:hb[2]],87)); o['sword'].update(A=webp(A[sb[1]:sb[3],sb[0]:sb[2]],80),B=webp(B[sb[1]:sb[3],sb[0]:sb[2]],80))
o['P']=cut(P,P.max(2)>.03,82)
# the lights that still have power: two eyes and the strip in the ear
e=E.max(2); n,lab,st,ce=cv2.connectedComponentsWithStats((cv2.GaussianBlur(e,(0,0),3)>.10).astype(np.uint8)); parts=sorted(range(1,n),key=lambda i:-e[lab==i].sum())[:3]; parts.sort(key=lambda i:ce[i][1]); print('lights',[(ce[i].round(),st[i][:5]) for i in parts])
o['lights']=[]
for i in parts: near=cv2.dilate((lab==i).astype(np.uint8),np.ones((31,31))); near=cv2.GaussianBlur(near.astype(np.float32),(0,0),5)[...,None]; o['lights'].append(cut(E*near,near[...,0]>.03,88))
# his brother on the rise: only where he changes the picture
bd=ast.literal_eval(open(d+'M.txt').read()); m0,m1=exr('M0')[...,:3],exr('M1')[...,:3]; hh,ww=m0.shape[:2]; X0=round(bd[0]*w0); Y0=round((1-bd[3])*h0); gg=g[Y0:Y0+hh,X0:X0+ww]; a0,a1=grade(m0*gg*1.0),grade(m1*gg*1.0); sm=lambda q:cv2.GaussianBlur(q,(0,0),1.0); r1,r0=sm(a1),sm(a0)
al=np.clip((1-(r1/np.maximum(r0,.02)).min(2)-.05)/.80,0,1); al=np.maximum(al,np.clip((r1-r0).max(2)*3-.15,0,1))      # he is nearly black against a bright sky, so how much of the sky is left tells how much of him covers it
n,lab,st,_=cv2.connectedComponentsWithStats((al>.05).astype(np.uint8)); big=1+int(np.argmax(st[1:,4])); al=np.where(cv2.dilate((lab==big).astype(np.uint8),np.ones((5,5)))>0,al,0); a1=np.clip((a1-(1-al[...,None])*a0)/np.maximum(al[...,None],.08),0,1); im=np.dstack([a1*al[...,None],al]); s=lambda q:max(1,round(q*k)); im=cv2.resize(im,(s(ww),s(hh)),interpolation=cv2.INTER_AREA); im[...,:3]/=np.maximum(im[...,3:],.004); yx=np.where(im[...,3]>.02); x0,x1,y0,y1=yx[1].min(),yx[1].max()+1,yx[0].min(),yx[0].max()+1; o['mate']=dict(x=int(round(X0*k)+x0),y=int(round(Y0*k)+y0),w=int(x1-x0),h=int(y1-y0),d=webp(im[y0:y1,x0:x1],88)); print('mate',o['mate']['w'],o['mate']['h'])
# the torn scarf, frame by frame
bd=ast.literal_eval(open(d+'ribbon.txt').read()); fs=sorted(f_[:-4] for f_ in os.listdir(d) if f_.startswith('rib') and f_.endswith('.exr')); R=[]; q0=exr(fs[0]); kr=k*w0*(bd[1]-bd[0])/q0.shape[1]; CK=min(1,float(os.environ.get('CLOTH','.6'))/kr); 
for f_ in fs:
    q=exr(f_); a=np.clip(q[...,3:],0,1); c=grade(np.where(a>.004,q[...,:3]/np.maximum(a,.004),0)*.72); R.append(cv2.resize(np.dstack([c*a,a]),None,fx=CK,fy=CK,interpolation=cv2.INTER_AREA))
any_=np.max([q[...,3] for q in R],0)>.02; ys,xs=np.where(any_); x0,x1,y0,y1=xs.min(),xs.max()+1,ys.min(),ys.max()+1; fw,fh=int(x1-x0)+2,int(y1-y0)+2; cols=8; S=np.zeros((fh*((len(R)+cols-1)//cols),fw*cols,4),np.float32)
for i,q in enumerate(R): q=q[y0:y1,x0:x1]; cy,cx=i//cols*fh,i%cols*fw; S[cy:cy+q.shape[0],cx:cx+q.shape[1]]=q
S[...,:3]=np.where(S[...,3:]>.004,S[...,:3]/np.maximum(S[...,3:],.004),0); q=kr/CK; o['cloth']=dict(x=round(bd[0]*W+x0*q,1),y=round((1-bd[3])*H+y0*q,1),k=round(q,3),w=fw,h=fh,n=len(R),cols=cols,d=webp(S,82))
open(out,'w').write("// The still parts of the home screen picture (see title.js). Made by trailer/title_shot.py and trailer/title_pack.py; don't edit by hand.\nwindow.G = window.G || {};\nG.titleArt = "+json.dumps(o,separators=(',',':'))+';\n')
sz=lambda v:len(v)//1024 if isinstance(v,str) else {a:sz(b) for a,b in v.items() if isinstance(b,(str,dict))} if isinstance(v,dict) else [sz(q) for q in v]; print(W,H,{a:sz(v) for a,v in o.items() if not isinstance(v,int)},os.path.getsize(out)//1024,'KB'); print({n:[o[n][t] for t in 'xywh'] for n in('head','sword','P','mate','cloth')})
