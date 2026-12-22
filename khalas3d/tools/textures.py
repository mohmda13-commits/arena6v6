"""Tileable close-range ground textures (R = brightness, GB = normal) and the acacia twig card."""
import numpy as np, cv2, sys
from PIL import Image, ImageDraw
from multiprocessing import Process
OUT=sys.argv[1]; N=1024
def fb(rng,beta,lo=1,hi=512):
    f=np.fft.fftfreq(N)*N; r=np.hypot(*np.meshgrid(f,f)); a=np.where((r>=lo)&(r<=hi),1/np.maximum(r,1)**beta,0)
    x=np.real(np.fft.ifft2(a*np.exp(2j*np.pi*rng.random((N,N))))); return (x-x.mean())/x.std()
def worley(rng,n,k=2):
    P=rng.random((n,2))*N; Q=np.concatenate([P+np.array([i,j])*N for i in(-1,0,1) for j in(-1,0,1)])
    from scipy.spatial import cKDTree
    yy,xx=np.mgrid[:N,:N]; w=fb(rng,1.6,2,60)*7; w2=fb(rng,1.6,2,60)*7
    d,i=cKDTree(Q).query(np.stack([xx+w,yy+w2],-1).reshape(-1,2),k=k); return d.reshape(N,N,k),(i%n).reshape(N,N,k),P
def save(h,a,name,mpp,gain=1.):
    gx=(np.roll(h,-1,1)-np.roll(h,1,1))/(2*mpp)*gain; gy=(np.roll(h,-1,0)-np.roll(h,1,0))/(2*mpp)*gain; l=1/np.sqrt(1+gx**2+gy**2)
    ao=np.clip(1+(h-cv2.GaussianBlur(np.pad(h,64,mode='wrap').astype(np.float32),(0,0),9)[64:-64,64:-64])/(mpp*10)*.35,.55,1.25)
    a=a*ao; a=a/a.mean()*.5
    Image.fromarray((np.clip(np.stack([a,-gx*l*.5+.5,-gy*l*.5+.5],-1),0,1)*255+.5).astype(np.uint8)).save(f'{OUT}/{name}.webp',quality=90,method=5)
def gravel():
    rng=np.random.default_rng(3); mpp=5./N; h=fb(rng,1.5)*.012+fb(rng,.7,60)*.0012; a=np.ones((N,N))*.5+fb(rng,1.3)*.03+fb(rng,.2,150)*.03
    yy,xx=np.mgrid[-60:61,-60:61]
    r=np.sort(np.clip(1.7*(rng.pareto(2.1,5200)+1),1.7,26)); 
    for q in r:
        cx,cy=rng.integers(0,N,2); s=int(q*1.5)+2; Y,X=yy[60-s:61+s,60-s:61+s],xx[60-s:61+s,60-s:61+s]; t=rng.random()*np.pi; e=rng.uniform(.6,.95)
        u=X*np.cos(t)+Y*np.sin(t); v=(-X*np.sin(t)+Y*np.cos(t))/e; k=(abs(u/q)**2.6+abs(v/q)**2.6); m=k<1; dome=np.sqrt(np.clip(1-k,0,1))*q*mpp*.75
        dome=np.minimum(dome,q*mpp*rng.uniform(.4,.7)+(u*rng.uniform(-.12,.12)+v*rng.uniform(-.12,.12))*mpp)
        iy=(cy+np.arange(-s,s+1))%N; ix=(cx+np.arange(-s,s+1))%N; g=np.ix_(iy,ix); base=h[cy,cx]-q*mpp*.12; nh=base+dome
        w=m&(nh>h[g]); H=h[g]; H[w]=nh[w]; h[g]=H; A=a[g]; A[w]=rng.normal(.52,.13)+rng.normal(0,.02,w.sum()); a[g]=A
    save(h,a,'gravel',mpp)
def rock():
    # weathered granite: broad exfoliation relief, chipped facets, a few open joints, grain and dark varnish streaks
    rng=np.random.default_rng(11); mpp=9./N; yy,xx=np.mgrid[:N,:N]
    ridg=lambda b,lo,hi:1-np.abs(fb(rng,b,lo,hi))
    h=fb(rng,2.0,1,40)*.20+ridg(1.7,3,60)*.10+ridg(1.5,14,200)*.035
    d,i,P=worley(rng,150); t=rng.normal(0,.30,(150,2)); c=P[i[...,0]]; dx=(xx-c[...,0]+N/2)%N-N/2; dy=(yy-c[...,1]+N/2)%N-N/2
    fac=(dx*t[i[...,0],0]+dy*t[i[...,0],1])*mpp; k=1/(1+np.exp(-fb(rng,1.8,1,12)*3)); h+=cv2.GaussianBlur(np.pad(fac,16,mode='wrap'),(0,0),1.6)[16:-16,16:-16]*k*.75
    w1,w2=fb(rng,1.8,1,30)*20,fb(rng,1.8,1,30)*20; joint=0
    for ax,n,w in((xx,3,w1),(yy,4,w2)):
        ph=(ax+w)/N*n; e=np.abs((ph%1)-.5)*N/n; on=1/(1+np.exp(-(fb(rng,1.9,1,8)-.15)*6)); joint=np.maximum(joint,np.exp(-(e/3.2)**2)*on)
    h-=joint*.10; h+=fb(rng,1.0,40,400)*.007
    v=1/(1+np.exp(-(fb(rng,1.7,1,40)-.7)*4)); a=.52+fb(rng,1.4,2,200)*.045+fb(rng,.1,220)*.055-joint*.14-v*.13; save(h,a,'rock',mpp)
def leaf():
    rng=np.random.default_rng(5); S=1024; im=Image.new('RGBA',(S,S),(74,84,46,0)); d=ImageDraw.Draw(im)
    def twig(x,y,an,L,w,lv):
        px,py=x,y; n=int(L/9)
        for k in range(n):
            an+=rng.normal(0,.07); nx,ny=px+np.cos(an)*9,py+np.sin(an)*9; d.line([px,py,nx,ny],fill=(92,72,54,255),width=max(2,int(w*(1-.6*k/n)))); 
            if lv<2 and k>2 and rng.random()<.24: twig(nx,ny,an+rng.choice([-1,1])*rng.uniform(.45,1.0),L*(1-k/n)*.75+36,w*.6,lv+1)
            if lv>0 or k>n*.35:
                for s in(-1,1):
                    if rng.random()<.5:
                        a2=an+s*rng.uniform(.7,1.5); l=rng.uniform(18,30); base=np.array([rng.normal(92,12),rng.normal(106,12),rng.normal(58,9)])*rng.uniform(.7,1.22)
                        for j in range(3,int(l),4):
                            qx,qy=nx+np.cos(a2)*j,ny+np.sin(a2)*j
                            for t in(-1,1):
                                b=a2+t*1.25; q=5.2*(1-.45*j/l); ex,ey=qx+np.cos(b)*q,qy+np.sin(b)*q; d.line([qx,qy,ex,ey],fill=tuple(int(v) for v in base)+(255,),width=3)
            px,py=nx,ny
    for a0 in np.linspace(0,2*np.pi,9)[:-1]: twig(S/2,S/2,a0+rng.normal(0,.2),rng.uniform(300,440),8,0)
    im=im.resize((512,512),Image.LANCZOS); A=np.array(im); m=A[...,3]>8; bg=A[m][:,:3].mean(0); rgb=A[...,:3].astype(float); al=A[...,3:]/255.; rgb=np.where(A[...,3:]>0,rgb,bg); A[...,:3]=np.clip(rgb,0,255); Image.fromarray(A).save(f'{OUT}/leaf.png',optimize=True)
    print('leaf coverage',m.mean().round(2))
def crag():
    # 256 m tile of granite relief at 0.5 m: jointed blocks with rounded tops, ledges, gullies. Height only, 8 bit.
    global N; N=512; rng=np.random.default_rng(21); yy,xx=np.mgrid[:N,:N]
    ridg=lambda b,lo,hi:1-np.abs(fb(rng,b,lo,hi)); from scipy.spatial import cKDTree
    def blocks(n,w,rd):
        P=rng.random((n,2))*N; Q=np.concatenate([P+np.array([i,j])*N for i in(-1,0,1) for j in(-1,0,1)]); a,b=fb(rng,1.7,1,40)*w,fb(rng,1.7,1,40)*w
        d,i=cKDTree(Q).query(np.stack([xx+a,yy+b],-1).reshape(-1,2),k=2); d=d.reshape(N,N,2); i=i.reshape(N,N,2)[...,0]%n; e=d[...,1]-d[...,0]
        return rng.normal(0,1,n)[i]*.55+np.sqrt(np.clip(e/rd,0,1))-.6
    big=blocks(70,9,26); small=blocks(620,4,8); k=1/(1+np.exp(-fb(rng,1.7,1,10)*3))
    h=big*1.0+small*.42*k+fb(rng,2.0,1,30)*.55+ridg(1.7,3,70)*.4+ridg(1.4,20,160)*.13
    h=(h-h.mean())/h.std(); h=np.clip(h/5+.5,0,1); Image.fromarray((h*255+.5).astype(np.uint8),'L').save(f'{OUT}/crag.png',optimize=True)
ps=[Process(target=f) for f in(gravel,rock,leaf,crag)]; [p.start() for p in ps]; [p.join() for p in ps]
