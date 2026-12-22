"""Bake the Khalas world assets. Inputs (made by the fetch scripts, see README): dem_core/dem_outer.npy (Copernicus GLO-30),
sr_B0*.npy (48 fused Sentinel-2 scenes, 4 m), ps.npz (slopes from seasonal shading), roads/markers/outer json."""
import numpy as np, cv2, json, sys, os, rasterio
from PIL import Image
from rasterio.windows import from_bounds
from scipy import ndimage as nd
OUT=sys.argv[1]; X0,Y1,SZ=530800,2642184,16384
G=lambda a,s:cv2.GaussianBlur(a,(0,0),s) if s else a
ss=lambda a,b,x:(lambda t:t*t*(3-2*t))(np.clip((x-a)/(b-a),0,1))
r,g,b,n=[np.load(f'sr_{k}.npy') for k in('B04','B03','B02','B08')]
dem=np.load('dem_core.npy')
dem=cv2.warpAffine(dem,np.float32([[1,0,.8],[0,1,.8]]),dem.shape,flags=cv2.INTER_CUBIC,borderMode=cv2.BORDER_REPLICATE)  # DEM<->imagery lag ~7 m
# ---- real fine relief: integrate the shading slopes (<~60 m) into height
z=np.load('ps.npz'); c=lambda x:np.clip(np.nan_to_num(x),-.9,.9)
p,q=[G(cv2.medianBlur(c(z[k]),3),.6) for k in 'pq']; p,q=p-G(p,2.6),q-G(q,2.6)
sl=np.hypot(z['P'],z['Q']); m=G(ss(.07,.22,G(sl,1.5)).astype(np.float32),1.5); p,q=np.clip(p,-.45,.45)*m,np.clip(q,-.45,.45)*m
H,W=p.shape; fy=np.fft.fftfreq(H)*2*np.pi; fx=np.fft.fftfreq(W)*2*np.pi; FX,FY=np.meshgrid(np.sin(fx),-np.sin(fy))
den=(FX**2+FY**2)+2e-3; hd=np.real(np.fft.ifft2((-1j*FX*np.fft.fft2(p)-1j*FY*np.fft.fft2(q))/den))*10
hd=(hd-G(hd.astype(np.float32),4)).astype(np.float32)
hd8=cv2.warpAffine(hd,np.float32([[.8,0,4-.1],[0,.8,4-.1]]),(2048,2048),flags=cv2.INTER_CUBIC|cv2.WARP_INVERSE_MAP)
gy,gx=np.gradient(dem,8.); slope=np.hypot(gx,gy)
core=dem+np.clip(hd8,-9,9); print('relief detail std on slopes (m):',hd8[slope>.25].std().round(2),'max',np.abs(hd8).max().round(1))
flatw=1-ss(.05,.14,G(slope.astype(np.float32),3)); core=core*(1-flatw)+G(core.astype(np.float32),2.2)*flatw   # DEM speckle on the valley floor
# ---- roads
R=[]; rr=b/np.maximum(r,1)
def res(P,d):
    P=np.asarray(P,float); L=np.r_[0,np.cumsum(np.hypot(*np.diff(P,axis=0).T))]; t=np.linspace(0,L[-1],max(2,int(L[-1]/d)+1)); return np.stack([np.interp(t,L,P[:,i]) for i in(0,1)],1)
smp=lambda A,P,s:nd.map_coordinates(A,[(Y1-P[:,1])/s-.5,(P[:,0]-X0)/s-.5],order=1,mode='nearest')
for s in json.load(open('roads.json')):
    if s['subtype']!='road' or s['geom']['type']!='LineString': continue
    P=res([c[:2] for c in s['geom']['coordinates']],8); ins=(P[:,0]>X0+40)&(P[:,0]<X0+SZ-40)&(P[:,1]>Y1-SZ+40)&(P[:,1]<Y1-40)
    lab,k=nd.label(ins)
    for i in range(1,k+1):
        Q=P[lab==i]
        if len(Q)<4: continue
        for _ in range(3): Q[1:-1]=(Q[:-2]+2*Q[1:-1]+Q[2:])/4
        T=np.gradient(Q,axis=0); T/=np.linalg.norm(T,axis=1)[:,None]+1e-9; Nn=np.stack([-T[:,1],T[:,0]],1)
        con=np.median(smp(rr,Q,4)-.5*(smp(rr,Q+Nn*22,4)+smp(rr,Q-Nn*22,4)))
        R.append(dict(c=s['class'],pts=Q,con=float(con)))
for a in sorted(R,key=lambda a:-len(a['pts']))[:24]: print(a['c'],len(a['pts'])*8,'m contrast',round(a['con'],3))
num=np.zeros_like(core);wt=np.zeros_like(core)
for a in R:
    a['paved']=bool(a['c'] in('secondary','tertiary') or a['con']>.05); a['w']=7.4 if a['paved'] else 4.4
    Q=a['pts']; hh=smp(core,Q,8); k=9 if a['paved'] else 4; hh=nd.gaussian_filter1d(hh,k,mode='nearest'); a['h']=hh
    F=res(np.c_[Q],3); hf=np.interp(np.linspace(0,1,len(F)),np.linspace(0,1,len(Q)),hh); rad=3
    ix=((F[:,0]-X0)/8-.5); iy=((Y1-F[:,1])/8-.5)
    for x,y,h in zip(ix,iy,hf):
        x0,y0=int(x)-rad,int(y)-rad
        if x0<0 or y0<0 or x0+2*rad+2>2048 or y0+2*rad+2>2048: continue
        yy,xx=np.mgrid[y0:y0+2*rad+2,x0:x0+2*rad+2]; d2=((xx-x)**2+(yy-y)**2); w=np.exp(-d2*(1.1 if a['paved'] else 2.2))
        s_=(slice(y0,y0+2*rad+2),slice(x0,x0+2*rad+2)); num[s_]+=w*h; wt[s_]+=w
mx=np.clip(wt/1.1,0,1); core=np.where(wt>1e-6,core*(1-mx)+num/np.maximum(wt,1e-6)*mx,core)
# ---- buildings (white roofs), trees
med=lambda a:cv2.resize(cv2.medianBlur(cv2.resize(np.clip(a,0,65535).astype(np.uint16),(1024,1024),interpolation=cv2.INTER_AREA),5).astype(np.float32),(4096,4096),interpolation=cv2.INTER_CUBIC)
bb,bg,br,bn=map(med,(b,g,r,n)); sl4=cv2.resize(slope.astype(np.float32),(4096,4096)); nv=(n-r)/np.maximum(n+r,500); nb=(bn-br)/(bn+br)
db=b-bb; rx=b/np.maximum(r,500)-bb/br
hot=(G(db,.7)>520)&(sl4<.3)&(rx>.045); lab,k=nd.label(hot,np.ones((3,3))); B=[]
for i,o in enumerate(nd.find_objects(lab),1):
    mm=lab[o]==i; w=np.clip(db[o],0,None)*mm; 
    if mm.sum()<5 or mm.sum()>700 or w.max()<900: continue
    S=w.sum(); yy,xx=np.mgrid[:mm.shape[0],:mm.shape[1]]; cx,cy=(xx*w).sum()/S,(yy*w).sum()/S
    a_,b_,c_=((xx-cx)**2*w).sum()/S,((yy-cy)**2*w).sum()/S,((xx-cx)*(yy-cy)*w).sum()/S
    an=.5*np.arctan2(2*c_,a_-b_); t=np.sqrt(((a_-b_)/2)**2+c_**2); l1,l2=np.sqrt(max((a_+b_)/2+t-1.6,.4)),np.sqrt(max((a_+b_)/2-t-1.6,.4))
    area=np.clip(S/3300*16,60,900); asp=np.clip(l1/l2,1,2.6); L=np.sqrt(area*asp)
    B.append([X0+(o[1].start+cx+.5)*4,Y1-(o[0].start+cy+.5)*4,-an,L,area/L])
dr=(br-r)/br; dn=nv-nb; sc=G(dr,.7); sv=G(dn,.8)
pk=(nd.maximum_filter(sc,5)==sc)&(sc>.15)&(sv>.024)&(sl4<.5); farm=G(nv,1.5)>.2; fl,fk=nd.label(farm); fa=nd.sum(farm,fl,np.arange(1,fk+1)); farm=np.isin(fl,np.nonzero(fa>50)[0]+1)
pk&=~farm|(sc>.4); ty,tx=np.nonzero(pk); d=np.clip(1.6+sc[pk]*9,2,8.5)
T=np.stack([(tx+.5)*4,(ty+.5)*4,d*16],1).round().astype(np.uint16); print('buildings',len(B),'trees',len(T),'big',(d>4.5).sum(),'farm ha',farm.sum()*16/1e4)
# ---- albedo
A=np.clip(np.stack([r,g,b],-1)/1e4,.01,.75); Bk=np.stack([br,bg,bb],-1)/1e4
bm=np.zeros((4096,4096),np.float32)
for x,y,an,L,Wd in B: cv2.ellipse(bm,(int((x-X0)/4),int((Y1-y)/4)),(int(L/8+2.6),int(Wd/8+2.6)),-np.degrees(an),0,360,1,-1)
tm=np.zeros((4096,4096),np.float32); tm[ty,tx]=1; tm=np.clip(cv2.dilate(tm,cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(5,5))),0,1)*.62
w=np.maximum(G(bm,1.),G(tm,.8))[...,None]; A=A*(1-w)+Bk*w
def uncap(A,k):   # Sentinel L2A over-brightens steep slopes: pull highlights back to the local colour
    n_=A.shape[0]//k; q=cv2.resize(A.astype(np.float32),(n_,n_),interpolation=cv2.INTER_AREA); loc=np.stack([cv2.medianBlur((np.clip(q[...,i],0,.8)*300).astype(np.uint8),31) for i in range(3)],-1).astype(np.float32)/300
    loc=cv2.resize(cv2.GaussianBlur(loc,(0,0),4),A.shape[1::-1],interpolation=cv2.INTER_CUBIC); lr=(A.mean(-1)/np.maximum(loc.mean(-1),.02)); t=ss(1.22,1.6,lr)[...,None]; return A*(1-t)+loc*np.minimum(lr,1.22)[...,None]*t
A=uncap(A,8)
enc=lambda L:np.where(L<.0031308,12.92*L,1.055*np.power(np.maximum(L,1e-6),1/2.4)-.055)
Image.fromarray((np.clip(enc(np.clip(A*1.8,0,1)),0,1)*255+.5).astype(np.uint8)).save(f'{OUT}/albedo.webp',quality=93,method=4)
# ---- masks: R sky visibility, G vegetation/farm, B paved+building pads
def skyvis(h,res,dirs=16,mxd=2600):
    vis=np.zeros_like(h,np.float32); H_=h.astype(np.float32)
    for k in range(dirs):
        a=2*np.pi*k/dirs; best=np.zeros_like(H_); d=res*1.5
        while d<mxd:
            M=np.float32([[1,0,np.cos(a)*d/res],[0,1,np.sin(a)*d/res]]); s=cv2.warpAffine(H_,M,H_.shape,flags=cv2.INTER_LINEAR|cv2.WARP_INVERSE_MAP,borderMode=cv2.BORDER_REPLICATE)
            best=np.maximum(best,(s-H_)/d); d*=1.55
        vis+=1/(1+best**2)
    return vis/dirs
sv8=skyvis(core,8); mk=np.stack([sv8,cv2.resize(farm.astype(np.float32),(2048,2048),interpolation=cv2.INTER_AREA),cv2.resize(G(np.clip(nv-.06,0,.3)/.3,.6).astype(np.float32),(2048,2048),interpolation=cv2.INTER_AREA)],-1)
Image.fromarray((np.clip(mk,0,1)*255).astype(np.uint8)).save(f'{OUT}/masks.webp',quality=88,method=4)
# ---- heights: 2-D delta, zigzag, byte planes in an 8-bit PNG (lossless, small, decodes in any browser)
def pack(h,step,name):
    v=np.round((h-h.min())/step).astype(np.int32); d=v.copy(); d[:,1:]-=v[:,:-1]; e=d.copy(); e[1:]-=d[:-1]; zz=np.where(e>=0,2*e,-2*e-1); assert zz.max()<65536
    Image.fromarray(np.vstack([zz>>8,zz&255]).astype(np.uint8),'L').save(f'{OUT}/{name}.png',optimize=True); return dict(n=h.shape[0],min=float(h.min()),step=step)
o=np.load('dem_outer.npy'); o=o.reshape(1024,2,1024,2).mean((1,3))
meta=dict(x0=X0,y1=Y1,size=SZ,core=pack(core,.1,'h_core'),outer=dict(x0=538992-32768,y1=2633992+32768,size=65536,**pack(o,.5,'h_outer')))
# ---- far imagery, matched to the core colours
use=json.load(open('use.json'))[0]; ch=[]
for k in('B04','B03','B02'):
    with rasterio.open(f"/vsicurl/https://sentinel-cogs.s3.us-west-2.amazonaws.com/{use['p']}{k}.tif") as f_: ch.append(f_.read(1,window=from_bounds(506224,2601224,571760,2666760,f_.transform),out_shape=(2048,2048),resampling=rasterio.enums.Resampling.average).astype(np.float32))
F=np.stack(ch,-1); cs=cv2.resize(np.stack([r,g,b],-1),(512,512),interpolation=cv2.INTER_AREA); iy=int((2666760-Y1)/32); ix=int((X0-506224)/32); sub=F[iy:iy+512,ix:ix+512]
for k in range(3):
    kk,cc=np.polyfit(sub[...,k].ravel(),cs[...,k].ravel(),1); F[...,k]=F[...,k]*kk+cc
F[F<=0]=np.median(F); F=uncap(F/1e4,4)*1e4; Image.fromarray((np.clip(enc(np.clip(F/1e4*1.8,0,1)),0,1)*255+.5).astype(np.uint8)).save(f'{OUT}/far.webp',quality=82,method=4)
M=json.load(open('markers.json')); L=lambda P:[round(P[0]-X0,1),round(Y1-P[1],1)]
meta.update(roads=[dict(w=a['w'],p=int(a['paved']),pts=[[round(x-X0,1),round(Y1-y,1),round(float(h),2)] for (x,y),h in zip(a['pts'],a['h'])]) for a in R],
 buildings=[[round(x-X0,1),round(Y1-y,1),round(an,3),round(l,1),round(w_,1)] for x,y,an,l,w_ in B], border=[L(P) for P in M['poly']],
 places=[dict(n=n_,t=t_,p=L(M[k_])) for n_,t_,k_ in(('مسجد أم عايد','mosque','mosque'),('خلص','village','khalas'),('إطلالة خلص','view','viewpoint'),('خلص، المعلم التاريخي','site','fort'),('بير العيزره','well','bir'),('رجا بن براك','site','raja'),('مزرعة أبناء محمد مرشد الترجمي','farm','farm'),('منتزه السحاب','park','sahab'),('مدسوس','village','madsus'))]
 +[dict(n='فم لبيد',t='village',p=L((538430,2634370))),dict(n='الدوارة',t='village',p=L((536070,2634131)))])
open(f'{OUT}/trees.json','w').write('[\n'+',\n'.join('[%d,%d,%d]'%tuple(t) for t in T)+'\n]\n');   # x m, z m, crown*16
json.dump(meta,open(f'{OUT}/world.json','w'),ensure_ascii=False,separators=(',',':'))
Image.fromarray((np.clip(enc(np.clip(cv2.resize(A,(1024,1024),interpolation=cv2.INTER_AREA)*1.8,0,1)),0,1)*255).astype(np.uint8)).save(f'{OUT}/map.webp',quality=80)
np.save('core_final.npy',core)
gy,gx=np.gradient(core,8.); nz=1/np.sqrt(1+gx**2+gy**2); hs=np.clip((-gx*-.6+-gy*-.45*1+.66)*nz,0,1); cv2.imwrite('hs.jpg',(hs[500:1300,500:1700]*255).astype(np.uint8))
