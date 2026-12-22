import sys
sys.path.insert(0,'../video')
from gapiring import Gapiring
from vo import ff,dur,TRIM
g=Gapiring()
for s in(2,5,8):
  for k,t,m in[("j4","Hozir ochaman, oyijon!","hurried"),("j4b","Hozir ochaman, oyijon!","friendly"),("e2","Jasur. Eshikni och.","calm")]:
    if k=="e2" and s==5: continue
    g.save("ep2/v/raw.wav",t,voice="f1" if k=="e2" else "m1",role="emotional",manner=m,seed=s);f=f"ep2/v/{k}_x{s}.wav";ff("-i","ep2/v/raw.wav","-af",f"{TRIM},areverse,{TRIM},areverse","-ar","44100","-ac","1",f)
