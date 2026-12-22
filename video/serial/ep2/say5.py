import sys
sys.path.insert(0,'../video')
from gapiring import Gapiring
from vo import ff,dur,TRIM
T={"j1":"Bu... mening izim-ku!","p1":"Ishonmaysanmi? Hozir chiroq o'chadi.","p2":"Endi mushukdan qo'rqasan.","j2":"Voy, qo'rqib ketdim!","p3":"Ertalab to'qqizda eshigingni taqillatishadi.","p4":"Kim bo'lsa ham, ochma.","n1":"Jasur tuni bilan uxlamadi.",
"e1":"Jasur, bolam, och. Bu men.","j3":"Oyi, sizmisiz?","j4":"Hozir, oyijon!","m1":"Bolam, yaxshimisan?","m2":"Men uydaman, dorimni ichdim.","e2":"Jasur. Eshikni och."}
C={'n':[("news","narrator","news",{})],
'j':[("cur","emotional","curious",{}),("hur","emotional","hurried",{}),("frnd","emotional","friendly",{})],
'p':[("frnd","emotional","friendly",{}),("oper","operator","persuasive",{}),("calm","emotional","calm",{})],
'm':[("frnd","emotional","friendly",{}),("calm","emotional","calm",{})],
'e':[("frnd","emotional","friendly",{}),("calm","emotional","calm",{})]}
g=Gapiring();w=int(sys.argv[1])
jobs=[(k,*c) for k in T for c in C[k[0]]]
for k,tag,r,m,o in jobs[w::2]:
    if not(tag=='calm' or k in('j2','j3','j4','p2','p3')) : continue
    try:
        raw=f"ep2/v/raw{w}.wav";g.save(raw,T[k],voice="m1" if k[0] in 'jp' else "f1",role=r,manner=m,seed=5,**o)
        f=f"ep2/v/{k}_{tag}5.wav";ff("-i",raw,"-af",f"{TRIM},areverse,{TRIM},areverse","-ar","44100","-ac","1",f)
        d=dur(f);n=len(T[k].replace(' ',''));print(k,tag,round(d,2),round(n/d,1),flush=True)
    except Exception as e: print(k,tag,'ERR',str(e)[:200],flush=True)
