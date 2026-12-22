import numpy as np,wave
S=44100;D=18.5;n=int(S*D);m=np.zeros(n+S*2);rng=np.random.default_rng(4)
def put(t,x,g):
    i=int(t*S);m[i:i+len(x)]+=x[:len(m)-i]*g
T=lambda d:np.arange(int(d*S))/S
def kick():t=T(.35);return np.sin(2*np.pi*(48*t+ 9*(1-np.exp(-t*28))))*np.exp(-t*11)
def hat(d=.05):t=T(d);x=np.diff(rng.normal(size=len(t)+1));return x*np.exp(-t*80)
def clap():t=T(.2);x=np.diff(rng.normal(size=len(t)+1));return x*np.exp(-t*24)
def pluck(f,d=.45):t=T(d);return sum(np.sin(2*np.pi*f*k*t)/k**1.6*np.exp(-t*(7+3*k)) for k in range(1,6))
def bass(f,d=.24):t=T(d);return np.tanh(2*np.sin(2*np.pi*f*t))*np.minimum(1,t*200)*np.exp(-t*5)
def slap(big=0):
    t=T(.3);x=np.convolve(rng.normal(size=len(t)),np.ones(6)/6,'same')*np.exp(-t*(22 if big else 45));return x*1.6+np.sin(2*np.pi*(70 if big else 140)*t)*np.exp(-t*(10 if big else 30))
def whoosh(d=.5):t=T(d);x=np.convolve(rng.normal(size=len(t)),np.ones(14)/14,'same');return x*np.sin(np.pi*t/d)**2*2
def tear():t=T(.6);x=np.diff(rng.normal(size=len(t)+1));return x*(np.sin(2*np.pi*38*t)>-.2)*np.sin(np.pi*t/.6)
f=lambda k:440*2**((k-69)/12)
ch=[(45,[69,72,76]),(41,[69,72,77]),(48,[67,72,76]),(43,[67,71,74])]
for b in range(int(D*2)):
    t=b*.5;full=t>=3;bar=(b//4)%4;ro,c=ch[bar]
    if 17.5<=t: continue
    if full:
        put(t,kick(),.8)
        if b%2: put(t,clap(),.13)
        put(t+.25,hat(),.10)
        for q in(0,.25):put(t+q,bass(f(ro-12 if q==0 else ro)),.2)
        for q,k in((0,0),(.125,1),(.25,2),(.375,1)):put(t+q,pluck(f(c[k]+(12 if b%4==3 else 0))),.10)
    else:
        put(t,hat(),.10);put(t+.25,hat(),.06);put(t,pluck(f(c[b%3]-12)),.16)
for t in(.5,1,1.5,2,7,8.25,10,10.5,11,12.8,13.05,13.3,13.65,15.1,15.5):put(t+.1,slap(),.35)
put(.0,slap(),.3);put(3.1,slap(1),.95);put(5.1,slap(),.4);put(7.8,slap(1),.45)
put(2.5,whoosh(.55),.5)
for t in(6.5,9.5,12.4,14.9):put(t,whoosh(),.4)
for i in range(15):
    u=(i+1)/15;t=3.15+1.35*(1-(1-min(u,.985))**.25);put(t,pluck(f(76+i%2*0+i//3),.12),.10)
put(4.5,pluck(f(88),.7),.22);put(16.5,tear(),.3)
for k in(57,69,72,76):put(17.5,pluck(f(k),1),.2)
put(17.5,kick(),.8)
m=m[:n];m=np.tanh(m*1.15);m[-int(.4*S):]*=np.linspace(1,0,int(.4*S));m*=.89/abs(m).max()
w=wave.open('a.wav','wb');w.setparams((1,2,S,0,'NONE',''));w.writeframes((m*32767).astype('<i2').tobytes())
