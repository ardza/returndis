# finish.py <in.exr> <hud.png|-> <out.png>: glow, cold mist lit by the scene, snow in the air, film color
import sys,cv2,numpy as np; from view import load
x=np.nan_to_num(load(sys.argv[1]))[...,::-1].copy(); x=np.clip(x,0,60); H,W=x.shape[:2]; k=W/2560; rng=np.random.default_rng(3); g=lambda im,s: cv2.GaussianBlur(im,(0,0),s*k)
def fb(n,sx,sy,seed):
    r=np.random.default_rng(seed); v=np.zeros((H,W),np.float32); a=1;t=0
    for i in range(n): q=r.random((max(2,int(sy*2**i))+2,max(2,int(sx*2**i))+2)).astype(np.float32); v+=a*cv2.resize(q,(W,H),interpolation=cv2.INTER_CUBIC); t+=a; a*=.55
    return v/t
yy,xx=np.mgrid[0:H,0:W].astype(np.float32); u,v=xx/W,yy/H
br=x*np.clip((x.max(-1,keepdims=True)-1.1)/1.6,0,1); br=np.minimum(br,9); bl=.26*g(br,4)+.13*g(br,13)+.065*g(br,40)+.03*g(br,110)
sm=cv2.resize(x,(W//4,H//4),interpolation=cv2.INTER_AREA); sm=np.minimum(sm,3); wide=cv2.resize(cv2.GaussianBlur(sm,(0,0),150*k/4),(W,H)); 
m=fb(5,5,3,2); mist=np.clip((m-.42)/.35,0,1)*(.55+.45*np.clip((.95-v)/.6,0,1))
beam=np.zeros((H,W),np.float32); q=v*H-(u*W)*.42                                      # the window light hanging in the cold air
for c,w_,a in ((.02,.045,.8),(.20,.055,1),(.36,.04,.7),(-.16,.05,.8),(-.34,.05,.7),(.52,.04,.5)): beam+=a*np.exp(-((q/H-c)/w_)**2)
beam*=fb(4,7,3,8)*np.clip(1.15-abs(u-.5)*1.1,0,1)*np.clip((v-.10)*4,0,1)*np.clip((1.05-v)*1.6,0,1)
y=x*(1-.10*mist[...,None])+bl+wide*(.17*mist[...,None]+.02)+beam[...,None]*np.array([.030,.044,.062],np.float32)+mist[...,None]*np.array([.006,.010,.016],np.float32)
fl=np.zeros((H,W),np.float32)
for n,r0,r1,a in ((420,.8,1.7,.8),(90,2.2,4.0,.40),(16,8,16,.10)):
    for i in range(n):
        cx,cy=rng.random()*W,rng.random()*H; r=rng.uniform(r0,r1)*k; L=r*rng.uniform(1.0,2.4); cv2.ellipse(fl,(int(cx*16),int(cy*16)),(int(L*16),int(r*16)),rng.uniform(10,40),0,360,float(a*rng.uniform(.4,1)),-1,cv2.LINE_AA,4)
fl=g(fl,.8); lit=cv2.resize(cv2.GaussianBlur(sm,(0,0),40*k/4),(W,H)); y+=fl[...,None]*(lit*1.3+np.array([.10,.13,.17],np.float32))
y*=.86*(1-.55*np.clip(np.hypot((u-.5)*1.15,(v-.53)*1.0)-.34,0,1)[...,None]*1.6)
c=lambda t:(t*(2.51*t+.03))/(t*(2.43*t+.59)+.14); n=np.maximum(y.max(-1,keepdims=True),1e-5); keep=y/n*np.clip(c(n),0,1); over=np.clip((n-1.6)/7,0,1); keep=keep*(1-over*.75)+over*.75; y=np.clip(.62*keep+.38*np.clip(c(y),0,1),0,1)
lum=(y@np.array([.2126,.7152,.0722],np.float32))[...,None]; y=y*(1+(1-lum)*np.array([-.10,-.01,.11],np.float32)*(1-lum)); y=np.clip(lum+(y-lum)*1.10,0,1); y=y**(1/2.2); y=np.clip(y+(y-.5)*.16*(1-np.abs(2*y-1)),0,1); y=np.clip(y-.012,0,1); y+=rng.normal(0,.006,(H,W,1)).astype(np.float32)
o=(np.clip(y,0,1)*255)[...,::-1]
if sys.argv[2]!='-': h=cv2.resize(cv2.imread(sys.argv[2],-1),(W,H),interpolation=cv2.INTER_AREA).astype(np.float32); a=h[...,3:]/255; o=o*(1-a)+h[...,:3]*a
cv2.imwrite(sys.argv[3],o.astype(np.uint8))
