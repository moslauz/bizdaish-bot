# 2-qism tovushi (hammasi shu yerda yasalgan)
import numpy as np,wave,json
sr=44100;D=47.6;N=int(D*sr);rng=np.random.default_rng(7)
bus=lambda:np.zeros((N+sr*6,2))
fx,mu,vo=bus(),bus(),bus()
def put(b,t,x,g=1,p=0):
    i=int(t*sr);n=min(len(x),len(b)-i)
    if n>0:b[i:i+n,0]+=x[:n]*g*min(1,1-p);b[i:i+n,1]+=x[:n]*g*min(1,1+p)
T=lambda d:np.arange(int(d*sr))/sr
def filt(x,lo,hi,s=.15):
    X=np.fft.rfft(x);f=np.fft.rfftfreq(len(x),1/sr)+1e-6
    return np.fft.irfft(X/(1+(lo/f)**4)**.5/(1+(f/hi)**4)**.5,len(x))
nz=lambda d:rng.normal(0,1,int(d*sr))
nrm=lambda x:x/(abs(x).max()+1e-9)
def thunder(g,d=4):
    q=T(d);x=filt(nz(d),28,170)*np.exp(-q*1.1)*(1+.6*np.sin(q*9)*np.exp(-q));c=filt(nz(d),300,3000)*np.exp(-q*9);return nrm(nrm(x)+.5*nrm(c))*g
def buzz(d):
    q=T(d);x=np.sin(2*np.pi*155*q)+.6*np.sin(2*np.pi*310*q)+.3*np.sin(2*np.pi*465*q);return x*np.minimum(1,q/.02)*np.minimum(1,(d-q)/.03)*(.8+.2*np.sin(2*np.pi*28*q))
def ring(m,d=.32):
    f=440*2**((m-69)/12);q=T(d);return (np.sin(2*np.pi*f*q)+.35*np.sin(4*np.pi*f*q)+.12*np.sin(8*np.pi*f*q))*np.exp(-q*8)*np.minimum(1,q/.003)
def step(g=1):
    q=T(.16);return nrm(np.sin(2*np.pi*(90-120*q)*q)*np.exp(-q*42)+.5*nrm(filt(nz(.16),700,5000))*np.exp(-q*45))*g
def clunk():
    q=T(.35);return nrm(np.sin(2*np.pi*62*q)*np.exp(-q*16)+.4*nrm(filt(nz(.35),1200,4000))*np.exp(-q*60)+.25*np.sin(2*np.pi*870*q)*np.exp(-q*35))
def elec(d):
    q=T(d);return nrm(np.sign(np.sin(2*np.pi*100*q))*(.5+.5*nz(d)))*np.repeat((rng.uniform(0,1,int(d*30)+2)>.45).astype(float),sr//30)[:len(q)]
def heart():
    q=T(.5);a=np.sin(2*np.pi*(58-30*q)*q)*np.exp(-q*17);b=np.zeros_like(a);k=int(.17*sr);b[k:]=a[:-k]*.75;return a+b
def pl(m,d=1.2,b=1):
    f=440*2**((m-69)/12);q=T(d*2);return sum(np.sin(2*np.pi*f*k*q*(1+.0004*k*k))*np.exp(-q*(3+1.7*k)/d)/k**1.4 for k in range(1,8))*np.minimum(1,q/.004)*b
def pad(ms,d,a=1.2):
    d*=.82
    q=T(d);x=0
    for m in ms:
        f=440*2**((m-69)/12)
        for dt in(-.15,.11): x=x+np.sin(2*np.pi*f*(1+dt/100)*q+rng.uniform(0,6))+.3*np.sin(4*np.pi*f*q)
    return nrm(x)*np.minimum(1,q/a)*np.minimum(1,(d-q)/a)
def riser(d):
    q=T(d);x=filt(nz(d),300,5000)*(q/d)**3;y=np.sin(2*np.pi*(80*q+90*q**3/d**2/3*1.6))*(q/d)**2;return nrm(nrm(x)*.6+nrm(y))
def rev(b,g,d=1.6):
    n=int(d*sr);h=nz(d)*np.exp(-np.arange(n)/sr*5);h/=np.sqrt((h**2).sum());L=len(b)+n;o=np.empty_like(b)
    for c in(0,1): o[:,c]=np.fft.irfft(np.fft.rfft(b[:,c],L)*np.fft.rfft(np.roll(h,c*331),L),L)[:len(b)]
    return b+o*g

ramp=lambda t,p:np.interp(t,[a for a,_ in p],[b for _,b in p])
t=np.arange(N)/sr
# yomg'ir, keyin xona
for c in(0,1):
    r=nrm(filt(nz(D),500,7000))[:N];lo=nrm(filt(nz(D),90,420))[:N]
    fx[:N,c]+=(r*.5+lo*.5)*ramp(t,[(0,.2),(5,.24),(6.7,.15),(18.5,.15),(18.65,0)])+lo*.05*ramp(t,[(18.5,0),(18.8,1),(38,1),(38.8,1.8),(44,1.8),(44.05,0)])
for _ in range(170):
    d=T(.03);put(fx,rng.uniform(0,18.4),np.sin(2*np.pi*rng.uniform(1500,4200)*d*(1+2*d))*np.exp(-d*180),rng.uniform(.01,.045),rng.uniform(-.8,.8))
put(fx,.05,thunder(.55));put(fx,5.02,thunder(.8));put(fx,11.72,thunder(.35,2.5))
for a in(.35,.62,.9): put(fx,a,step(),.2)
put(fx,3.27,step(),.45);put(fx,3.27,nrm(filt(nz(.3),900,6000))*np.exp(-T(.3)*14),.22)
for a in(5.4,6.0): put(fx,a,step(),.2)
# chiroqlar o'chishi
put(fx,9.35,elec(.3),.1);put(fx,9.42,clunk(),.55)
for i in range(4): put(fx,9.6+i*.11,clunk(),.28-.05*i,(-1)**i*.5)
# mushuk
def meow(d=.5):
    q=T(d);f=np.interp(q,[0,.12,.3,d],[620,980,860,520]);p=2*np.pi*np.cumsum(f)/sr;x=sum(np.sin(k*p)*a for k,a in[(1,1),(2,.7),(3,.5),(4,.25),(5,.12)]);return nrm(filt(x+.15*nz(d),400,4500))*np.minimum(1,q/.03)*np.minimum(1,(d-q)/.14)
put(fx,11.7,meow(),.3,-.3);put(fx,11.7,nrm(filt(nz(.6),500,3500))*np.sin(np.pi*T(.6)/.6)**2,.16)
put(fx,12.1,step(),.3)
# aloqa uzildi
for i in range(2): q=T(.16);put(fx,18.02+i*.27,np.sin(2*np.pi*425*q)*np.minimum(1,q/.01)*np.minimum(1,(.16-q)/.01),.11)
# soat chiqillashi
def tick(h):
    q=T(.05);return nrm(np.sin(2*np.pi*h*q)*np.exp(-q*130)+.4*nrm(filt(nz(.05),2500,9000))*np.exp(-q*190))
for i in range(25):
    a=18.6+i;g=.09 if a<21.5 else .34 if a<23 else .1 if a<31 else .06
    if a<43.8: put(fx,a,tick(2100 if i%2 else 1700),g,-.2)
# taqillatish
def knock(g=1):
    q=T(.3);return nrm(np.sin(2*np.pi*(150-90*q)*q)*np.exp(-q*26)+.5*np.sin(2*np.pi*330*q)*np.exp(-q*48)+.35*nrm(filt(nz(.3),500,2600))*np.exp(-q*70))*g
for a,g in[(23,.85),(23.36,.8),(23.72,1)]: put(fx,a,knock(),g*1.7,.15)
for k in range(5): put(fx,24.72+k*.49,step(),.16,.1*(-1)**k)
put(fx,30.08,clunk(),.14)
# oyijon qo'ng'irog'i
for a in(31.2,32.35):
    put(fx,a,buzz(.7),.12)
    for k,m in enumerate([72,76,79,84,79]): put(fx,a+k*.15,ring(m),.2,.1)
put(fx,32.95,ring(76,.1),.12)
# tutqich
def creak(d):
    q=T(d);f=np.interp(q,[0,d*.4,d],[190,300,230])*(1+.05*np.sin(2*np.pi*7*q));p=np.cumsum(f)/sr;x=np.maximum(0,1-(p%1)*6);return nrm(filt(x*(.6+.4*nz(d)*.5),350,4200))*np.minimum(1,q/.1)*np.minimum(1,(d-q)/.12)
put(fx,42.0,creak(1.35),.32,-.15);put(fx,43.45,clunk(),.5)
for a in(38.9,40.85): put(fx,a,nrm(filt(nz(.35),200,1500))*np.sin(np.pi*T(.35)/.35),.12,.2)
# yurak
for a,b,g0,s0 in[(9.9,13.3,.4,.8),(14,18.4,.33,.95),(36.3,44,.55,.85)]:
    x=a;gap=s0
    while x<b: put(fx,x,heart(),g0);x+=gap;gap=max(.5,gap-.035)
# musiqa
q=T(2.2);boom=nrm(sum(np.sin(2*np.pi*f*q) for f in(36.7,73.4,110,146.8)))*np.exp(-q*1.5)
put(mu,0,pad([38,45,50],5.4,.5),.13);put(mu,2.3,pl(62,2),.12);put(mu,4.3,riser(.7),.14);put(mu,5.05,boom,.42)
for a,m in[(5.15,74),(5.5,77),(5.85,81),(6.3,79)]: put(mu,a,pl(m),.13,.25)
for t0,ms,d in[(6.6,[38,45,50,53],3.6),(9.4,[37,44,49],4.6),(13.3,[38,45,51],6.2)]: put(mu,t0,pad(ms,d,.8),.11)
for i in range(9): put(mu,13.6+i*.5,pl([50,51][(i//3)%2],.4),.1)
for t0,ms,d in[(18.6,[50,57,62,65],3.8),(21.6,[45,52,57],2)]: put(mu,t0,pad(ms,d,.8),.07)
for a,m in[(18.9,74),(19.6,69),(20.3,72),(21.0,67)]: put(mu,a,pl(m,1.6),.1,.2)
put(mu,24.5,pad([38,45,51],3.2,.8),.1)
for t0,ms,d in[(27.4,[53,57,60,65],4.4)]: put(mu,t0,pad(ms,d,.6),.09)
for a,m in[(28.9,77),(29.25,81),(29.6,84),(30.0,81),(30.4,84)]: put(mu,a,pl(m),.11,.2)
for t0,ms,d in[(33.1,[53,57,60,65],3.6)]: put(mu,t0,pad(ms,d,.4),.08)
for a,m in[(33.4,77),(33.9,81),(34.6,84),(35.2,81)]: put(mu,a,pl(m),.08,.2)
q=T(1.4);st=nrm(sum(np.sin(2*np.pi*440*2**((m-69)/12)*(1+.004*np.sin(35*q))*q) for m in(38,50,51,62,63,75)))*np.exp(-q*2)*np.minimum(1,q/.02)
put(mu,35.98,st,.3)
put(mu,36,pad([33,40,46],9.6,1.2),.17);put(mu,38.6,nrm(pad([74,75,80],3.6,.4)),.07);put(mu,42.1,riser(1.88),.22)
q=T(2.5);put(mu,44,nrm(np.sin(2*np.pi*44*q)+.4*np.sin(2*np.pi*88*q))*np.exp(-q*1.6),.6)
for a,m in[(44.6,74),(45.0,77),(45.4,81),(46.1,80),(46.7,74)]: put(mu,a,pl(m,1.6),.12)
put(mu,44.3,pad([38,50,57],3.6,.8),.08)
mu=rev(mu,.45)
R=lambda x:x/np.sqrt((x[abs(x)>.05*abs(x).max()]**2).mean())*.15
dr=bus()
for l in json.load(open('ep2/lines.json')):
    f=wave.open(f"ep2/f/{l['k']}.wav");x=R(np.frombuffer(f.readframes(-1),'<i2')/32768)
    if l['w'] in 'pm':
        y=R(np.tanh(nrm(filt(np.pad(x,(0,sr//2)),420 if l['w']=='p' else 330,3100 if l['w']=='p' else 3600))*2));x=y+.28*np.roll(y,int(.11*sr))+.12*np.roll(y,int(.23*sr)) if l['w']=='p' else y
    elif l['w']=='e': x=R(filt(np.pad(x,(0,sr//2)),140,1500 if l['k']=='e1' else 1250))*1.1
    else: x=filt(np.pad(x,(0,2000)),80,16000)
    m=int(.008*sr);x[:m]*=np.linspace(0,1,m);put(dr if l['w']=='e' else vo,l['t'],x)
j=vo.copy();vo=vo+.07*(rev(j,1,.9)-j)+rev(dr,.22,1.1)
e=np.abs(vo).max(1);w=int(.12*sr);e=np.convolve(e,np.ones(w)/w,'same');du=1/(1+np.minimum(1,e/.05)*1.1)
mix=(mu*.95+fx)*du[:,None]+vo*1.75;mix=mix[:N];mix*=np.minimum(1,(D-t)/.7)[:,None]
print('peak',abs(mix).max());mix=np.tanh(mix*.9)
w=wave.open('ep2/snd.wav','w');w.setparams((2,2,sr,0,'NONE',''));w.writeframes((np.clip(mix,-1,1)*32000).astype('<i2').tobytes())
