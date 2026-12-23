# title_pack.py <layer dir> <out.js>: turns the layers from title_shot.py into src/title-art.js (needs opencv and numpy)
import sys,cv2,numpy as np,base64,json
d,out=sys.argv[1]+'/',sys.argv[2]; OW=1920
rd=lambda n:cv2.imread(d+n+'.png',-1)[...,:3].astype(np.float32)/65535
A,B,R,E,M=[rd(n) for n in 'A B R E mask'.split()]; h0,w0=M.shape[:2]; k=min(1,OW/w0); W,H=round(w0*k),round(h0*k); rs=lambda i:cv2.resize(i,(W,H),interpolation=cv2.INTER_AREA)
A,B,R,E,M=map(rs,(A,B,R,E,M)); m=M[...,0]
ys,xs=np.where(m>.02); x0,x1,y0,y1=xs.min()-2,xs.max()+3,ys.min()-2,ys.max()+3; x0,y0=max(x0,0),max(y0,0); y1=min(y1,H); x1=min(x1,W)
enc=lambda im,q=90:'data:image/webp;base64,'+base64.b64encode(cv2.imencode('.webp',np.clip(im*255+.5,0,255).astype(np.uint8),[cv2.IMWRITE_WEBP_QUALITY,q])[1]).decode()
e=lambda n:np.load(d+n+'.npy'); P,Q=e('pos'),e('refl'); valid=np.abs(Q).sum(2)>1e-6
P=P-.5; Q=Q*2-1; Q/=np.maximum(np.linalg.norm(Q,axis=2,keepdims=True),1e-6)
D=1.35; s=(-D-P[...,1])/np.minimum(Q[...,1],-1e-3); far=(Q[...,1]>-.06)|(s>14); u=P[...,0]+Q[...,0]*s; v=P[...,2]+Q[...,2]*s
u=np.where(far|~valid,np.nan,u); v=np.where(far|~valid,np.nan,v)
BW=288; BH=round(BW*(y1-y0)/(x1-x0)); gx=(x0+(np.arange(BW)+.5)*(x1-x0)/BW)/k; gy=(y0+(np.arange(BH)+.5)*(y1-y0)/BH)/k; XX,YY=np.meshgrid(gx.astype(int).clip(0,w0-1),gy.astype(int).clip(0,h0-1)); mu,mv=u[YY,XX],v[YY,XX]
# the eyes sit on the glass: take them out of the map (it is filled in from around them) and let only a little of the fire cross them
eye=np.clip(E.sum(2)/.06,0,1); eye[int(H*.75):]=0; big=cv2.dilate(eye,np.ones((9,9)))[(gy*k).astype(int).clip(0,H-1)][:,(gx*k).astype(int).clip(0,W-1)]>.05; mu[big]=mv[big]=np.nan; hole=big
# spread the values a little past the rim of the glass, so its soft edge has something to show
for _ in range(60):
    for a in (mu,mv):
        n=np.isnan(a) & (hole | ~(far[YY,XX]&valid[YY,XX])); b=np.stack([np.roll(a,q,ax) for q,ax in ((1,0),(-1,0),(1,1),(-1,1))]); c=np.nanmean(np.where(np.isnan(b),np.nan,b),0); a[n]=c[n]
print('u',np.nanpercentile(mu,[0,5,25,50,75,95,100]).round(2),'v',np.nanpercentile(mv,[0,5,25,50,75,95,100]).round(2))
q=lambda a:np.clip(np.nan_to_num(a,nan=7.9)*4096,-32700,32700).astype('<i2').tobytes()
g=E.sum(2)>.25; g[int(H*.75):]=0; n,_,st,ce=cv2.connectedComponentsWithStats(g.astype(np.uint8)); st=sorted([list(map(int,s_)) for s_ in st[1:] if s_[4]>150*k*k],key=lambda s_:-s_[4])[:2]; pad=int(14*k)+4
eyes=[[a+w/2,b+h/2,w/2+pad,h/2+pad] for a,b,w,h,_ in st]; ex0=int(min(a-r for a,b,r,_ in eyes))-2; ey0=int(min(b-r for a,b,_,r in eyes))-2; ex1=int(max(a+r for a,b,r,_ in eyes))+2; ey1=int(max(b+r for a,b,_,r in eyes))+2
al=np.dstack([np.ones_like(m)]*3+[m*(1-.80*eye)])[y0:y1,x0:x1]
lx=max(0,int(np.where((A+B+R).max((0,2))>.012)[0].min())-4)      # the left of the picture is black: leave it out
o=dict(w=W,h=H,lx=lx,box=[int(x0),int(y0),int(x1-x0),int(y1-y0)],eb=[ex0,ey0],eyes=eyes,A=enc(A[:,lx:]),B=enc(B[:,lx:]),R=enc(R[:,lx:],86),E=enc(E[ey0:ey1,ex0:ex1]),mask=enc(al),map=dict(w=BW,h=BH,d=base64.b64encode(q(mu)+q(mv)).decode()))
open(out,'w').write("// The still parts of the home screen picture (see title.js). Made by trailer/title_shot.py and trailer/title_pack.py; don't edit by hand.\nwindow.G = window.G || {};\nG.titleArt = "+json.dumps(o,separators=(',',':'))+';\n')
print(W,H,lx,o['box'],eyes,{a:len(b)//1024 for a,b in o.items() if isinstance(b,str)},len(o['map']['d'])//1024)
