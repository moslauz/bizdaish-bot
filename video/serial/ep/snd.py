# 1-qism tovushi: ovozlar, yomg'ir, effektlar, musiqa (hammasi shu yerda yasalgan)
import numpy as np,wave,json,subprocess
sr=44100;WP=json.load(open('warp.json'));D=WP[-1][0];N=int(D*sr);rng=np.random.default_rng(4)
bus=lambda:np.zeros((N+sr*6,2))
fx,mu,vo=bus(),bus(),bus()
def inv(t):
    if t>=100: return t-100   # 100+: chiqish vaqti
    i=max(k for k in range(len(WP)-1) if WP[k][1]<=t+1e-6);o=WP[i][0]+(t-WP[i][1])/WP[i][2];return min(o,WP[i+1][0]) if i<len(WP)-2 else o
def put(b,t,x,g=1,p=0):
    t=inv(t)
    i=int(t*sr);n=min(len(x),len(b)-i)
    if n>0:b[i:i+n,0]+=x[:n]*g*min(1,1-p);b[i:i+n,1]+=x[:n]*g*min(1,1+p)
T=lambda d:np.arange(int(d*sr))/sr
def filt(x,lo,hi,s=.15):
    X=np.fft.rfft(x);f=np.fft.rfftfreq(len(x),1/sr)+1e-6
    return np.fft.irfft(X/(1+(lo/f)**4)**.5/(1+(f/hi)**4)**.5,len(x))
nz=lambda d:rng.normal(0,1,int(d*sr))
nrm=lambda x:x/(abs(x).max()+1e-9)
ramp=lambda t,pts:np.interp(t,[inv(p[0]) for p in pts],[p[1] for p in pts])
# yomg'ir
t=np.arange(N)/sr
for c in(0,1):
    r=nrm(filt(nz(D),500,7000))[:N];lo=nrm(filt(nz(D),90,420))[:N]
    fx[:N,c]+=(r*.5+lo*.5)*ramp(t,[(0,.10),(3,.10),(3.3,.24),(12.6,.2),(33,.17),(34.6,.11),(48.7,.12),(53.1,.12),(54.2,.1),(54.3,0)])
for _ in range(420):
    f=rng.uniform(1500,4200);d=T(.03);put(fx,rng.uniform(3,54),np.sin(2*np.pi*f*d*(1+2*d))*np.exp(-d*180),rng.uniform(.01,.045),rng.uniform(-.8,.8))
def thunder(g,d=4):
    q=T(d);x=filt(nz(d),28,170)*np.exp(-q*1.1)*(1+.6*np.sin(q*9)*np.exp(-q));c=filt(nz(d),300,3000)*np.exp(-q*9);return nrm(nrm(x)+.5*nrm(c))*g
put(fx,3.1,thunder(.75));put(fx,32.7,thunder(.6));put(fx,53.95,thunder(.5,3))
# vibratsiya + rington (o'zimizning oddiy ohang)
def buzz(d):
    q=T(d);x=np.sin(2*np.pi*155*q)+.6*np.sin(2*np.pi*310*q)+.3*np.sin(2*np.pi*465*q);return x*np.minimum(1,q/.02)*np.minimum(1,(d-q)/.03)*(.8+.2*np.sin(2*np.pi*28*q))
def ring(m,d=.32):
    f=440*2**((m-69)/12);q=T(d);return (np.sin(2*np.pi*f*q)+.35*np.sin(4*np.pi*f*q)+.12*np.sin(8*np.pi*f*q))*np.exp(-q*8)*np.minimum(1,q/.003)
for a,g in[(0,1),(1.15,1),(2.3,.9),(36.95,.65),(37.95,.9)]:
    put(fx,a,buzz(.72),.13*g)
    for k,m in enumerate([76,81,79,84]): put(fx,a+k*.17,ring(m),.2*g,.1)
put(fx,39.1,ring(72,.1),.12)
# qadamlar
def step(g=1):
    q=T(.16);return nrm(np.sin(2*np.pi*(90-120*q)*q)*np.exp(-q*42)+.5*nrm(filt(nz(.16),700,5000))*np.exp(-q*45))*g
for k in range(-1,9):
    ts=5.2+(k*.5+.42)/.95
    if 5.2<ts<9.5: put(fx,ts,step(),.24,.12*(-1)**k)
for ts in(9.55,): put(fx,ts,step(),.2)
def rustle(d,g):
    x=nz(d);e=np.repeat(rng.uniform(0,1,int(d*60)+2)**3,sr//60)[:len(x)];return nrm(filt(x,1800,9000)*e)*g
put(fx,20.0,rustle(1.2,.07));put(fx,30.6,rustle(1.7,.14));put(fx,34.65,rustle(.7,.16))
q=T(.42);tear=nrm(filt(nz(.42),900,9500)*np.repeat(rng.uniform(.2,1,200),94)[:len(q)][:len(q)] if False else filt(nz(.42),900,9500))*np.interp(q,[0,.04,.3,.42],[0,1,.7,0])*(.6+.4*np.sign(np.sin(2*np.pi*85*q)))
put(fx,32.5,tear,.6)
def clunk():
    q=T(.35);return nrm(np.sin(2*np.pi*62*q)*np.exp(-q*16)+.4*nrm(filt(nz(.35),1200,4000))*np.exp(-q*60)+.25*np.sin(2*np.pi*870*q)*np.exp(-q*35))
for i in range(8): put(fx,33.12+(i*6)/6*.13,clunk(),.2+.035*i,(-1)**i*.5)
def elec(d):
    q=T(d);return nrm(np.sign(np.sin(2*np.pi*100*q))*(.5+.5*nz(d)))*np.repeat((rng.uniform(0,1,int(d*30)+2)>.45).astype(float),sr//30)[:len(q)]
put(fx,49.1,elec(.55),.09,-.5);put(fx,49.6,clunk(),.3,-.5)
# yurak urishi
def heart():
    q=T(.5);a=np.sin(2*np.pi*(58-30*q)*q)*np.exp(-q*17);b=np.zeros_like(a);k=int(.17*sr);b[k:]=a[:-k]*.75;return a+b
ts=42.3;gap=.98
while ts<53.6: put(fx,ts,heart(),.42 if ts<48 else .6);ts+=gap;gap=max(.52,gap-.045)
# musiqa
def pl(m,d=1.2,b=1):
    f=440*2**((m-69)/12);q=T(d*2);return sum(np.sin(2*np.pi*f*k*q*(1+.0004*k*k))*np.exp(-q*(3+1.7*k)/d)/k**1.4 for k in range(1,8))*np.minimum(1,q/.004)*b
def pad(ms,d,a=1.2):
    d*=.82
    q=T(d);x=0
    for m in ms:
        f=440*2**((m-69)/12)
        for dt in(-.15,.11): x=x+np.sin(2*np.pi*f*(1+dt/100)*q+rng.uniform(0,6))+.3*np.sin(4*np.pi*f*q)
    return nrm(x)*np.minimum(1,q/a)*np.minimum(1,(d-q)/a)
put(mu,0,pad([38,45],3.4,.5),.13)
q=T(2.2);put(mu,3.05,nrm(sum(np.sin(2*np.pi*f*q) for f in(36.7,73.4,110,146.8)))*np.exp(-q*1.5),.4)
for t0,ms,d in[(3.1,[50,57,62,65],3),(5.4,[50,57,62,65],2.6),(7.5,[46,53,62,65],2.6),(9.6,[43,55,58,62],2.4),(11.5,[45,52,57,61],2.2)]: put(mu,t0,pad(ms,d,.6),.085)
mel=[(3.3,74),(3.7,77),(4.1,81),(4.7,79),(5.6,74),(6.1,77),(6.6,76),(7.1,74),(7.7,70),(8.2,74),(8.7,72),(9.2,70),(9.8,67),(10.6,70),(11.4,69)]
for a,m in mel: put(mu,a,pl(m),.12,.25)
# sehrli qog'oz: qo'ng'iroqchalar
for t0,ms,d in[(13.2,[50,57,64,69],5.4),(18,[50,56,62,65],7.2),(25,[49,56,61,64],4)]: put(mu,t0,pad(ms,d,1),.07)
for i,a in enumerate(np.arange(13.9,25,.42)): put(mu,a,pl([86,81,88,84,93,89][i%6],.7),.05,.5*(-1)**i)
put(mu,25.05,pl(61,2),.2);put(mu,25.05,pl(68,2),.17);put(mu,26.1,pl(49,2.4),.3)
def riser(d):
    q=T(d);x=filt(nz(d),300,5000)*(q/d)**3;y=np.sin(2*np.pi*(80*q+90*q**3/d**2/3*1.6))*(q/d)**2;return nrm(nrm(x)*.6+nrm(y))
put(mu,100+inv(32.5)-2.3,riser(2.3),.24)
for t0,ms,d in[(29,[38,45,50,53],3.6),(34.2,[37,44],3),(36.6,[38,45,51],6),(42.2,[38,45,50,56],6.6)]: put(mu,t0,pad(ms,d,1),.1)
for i in range(13): put(mu,42.4+i*.5,pl([50,51][(i//4)%2],.4),.12)
put(mu,48.6,pad([33,40,46],5.6,1.2),.17);put(mu,49.12,nrm(pad([74,75,80],2.6,.05)),.1);put(mu,100+inv(53.2)-1.4,riser(1.4),.16)
q=T(1.1);st=nrm(sum(np.sin(2*np.pi*440*2**((m-69)/12)*(1+.004*np.sin(35*q))*q) for m in(50,62,63,69,74,75,81)))*np.exp(-q*1.6)*np.minimum(1,q/.006)
put(mu,53.62,st,.42)
q=T(2.5);put(mu,54.25,nrm(np.sin(2*np.pi*44*q)+.4*np.sin(2*np.pi*88*q))*np.exp(-q*1.6),.55)
for a,m in[(54.9,74),(55.3,77),(55.7,81),(56.4,80),(57.0,74)]: put(mu,a,pl(m,1.8),.13)
put(mu,54.5,pad([38,50,57],4.1,.8),.08)
# reverb
def rev(b,g,d=1.6):
    n=int(d*sr);h=nz(d)*np.exp(-np.arange(n)/sr*5);h/=np.sqrt((h**2).sum());L=len(b)+n;o=np.empty_like(b)
    for c in(0,1): o[:,c]=np.fft.irfft(np.fft.rfft(b[:,c],L)*np.fft.rfft(np.roll(h,c*331),L),L)[:len(b)]
    return b+o*g
mu=rev(mu,.45);fx=fx+0
# ovozlar
def load(k):
    f=wave.open(f"v/{k}.wav");return np.frombuffer(f.readframes(-1),'<i2')/32768
for l in json.load(open('lines.json')):
    x=load(l['k']);x=x/np.sqrt((x[abs(x)>.02]**2).mean())*.15
    if l['w']=='p':
        y=nrm(filt(np.pad(x,(0,sr//2)),420,3100));y=np.tanh(y*2.2);y=y/np.sqrt((y[abs(y)>.05]**2).mean())*.15
        z=y+.28*np.roll(y,int(.11*sr))+.12*np.roll(y,int(.23*sr));x=z
    else: x=filt(np.pad(x,(0,2000)),80,16000)
    m=int(.008*sr);x[:m]*=np.linspace(0,1,m);put(vo,100+l['t'],x,1.0)
j=vo.copy();vo=vo+.07*(rev(j,1,.9)-j)
e=np.abs(vo).max(1);w=int(.12*sr);e=np.convolve(e,np.ones(w)/w,'same');du=1/(1+np.minimum(1,e/.05)*1.1)
mix=(mu*.95+fx)*du[:,None]+vo*1.75;mix=mix[:N];mix*=np.minimum(1,(D-t)/.7)[:,None]
print('peak',abs(mix).max());mix=np.tanh(mix*.9)/1.0
w=wave.open('ep/snd.wav','w');w.setparams((2,2,sr,0,'NONE',''));w.writeframes((np.clip(mix,-1,1)*32000).astype('<i2').tobytes())
