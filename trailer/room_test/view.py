import cv2,sys,numpy as np,OpenEXR
def load(p):
    ch=OpenEXR.File(p,separate_channels=True).channels(); return np.stack([np.asarray(ch[k].pixels,np.float32) for k in 'BGR'],-1)
if __name__=='__main__':
    x=load(sys.argv[1]); e=float(sys.argv[3]) if len(sys.argv)>3 else 1; x=np.maximum(np.nan_to_num(x),0)*e; y=x*(2.51*x+.03)/(x*(2.43*x+.59)+.14); cv2.imwrite(sys.argv[2],(np.clip(y,0,1)**(1/2.2)*255).astype(np.uint8))
