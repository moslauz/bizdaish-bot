import wave,numpy as np,json,subprocess as sp,os
os.makedirs('ep2/f',exist_ok=True)
P=lambda r:f"asetrate=44100*{r},aresample=44100,atempo={1/r:.4f}"
L=[('j','j1','j1_cur','',2.95,['Bu... mening izim-ku!']),('p','p1','p1_frnd','',6.9,['Ishonmaysanmi?','Hozir chiroq o‘chadi.']),('p','p2','p2_frnd','atempo=.92',10.5,['Endi mushukdan','qo‘rqasan.']),('j','j2','j2_hur5','atempo=.9',12.05,['Voy, qo‘rqib ketdim!']),('p','p3','p3_calm5','',13.7,['Ertalab to‘qqizda','eshigingni taqillatishadi.']),('p','p4','p4_calm5','atempo=.92',16.75,['Kim bo‘lsa ham, ochma.']),('n','n1','n1_news','',19.0,['Jasur tuni bilan','uxlamadi.']),
('e','e1','e1_frnd',P(.93),24.9,['Jasur, bolam, och.','Bu men.']),('j','j3','j3_frnd5','',27.45,['Oyi, sizmisiz?']),('j','j4','j4_x5','atempo=.8',29.35,['Hozir ochaman, oyijon!']),('m','m1','m1_frnd',P(.93),33.6,['Bolam, yaxshimisan?']),('m','m2','m2_frnd',P(.93),35.5,['Men uydaman,','dorimni ichdim.']),('e','e2','e2_x8',P(.86)+',atempo=.88',39.5,['Jasur.','Eshikni och.']),('n','n4','../../v/n4_news','',44.35,['Davomi bor.'])]
out=[]
for w,k,src,af,t,tx in L:
    f=f'ep2/f/{k}.wav';sp.run(['ffmpeg','-y','-loglevel','error','-i',f'ep2/v/{src}.wav']+(['-af',af] if af else [])+['-ar','44100','-ac','1',f],check=True)
    g=wave.open(f);x=np.frombuffer(g.readframes(-1),'<i2')/32768;sr=44100;d=len(x)/sr
    n=int(d*30);e=np.array([np.sqrt((x[int(i*sr/30):int((i+1)*sr/30)]**2).mean()) for i in range(n)]);m=np.quantile(e,.92)
    v=np.where(e>m*.08,np.minimum(1,(e/m)**.7),0);c=[len(q) for q in tx];s=[0]
    for i in range(1,len(tx)):
        G=int(n*sum(c[:i])/sum(c));a,b=max(1,G-int(n*.2)),min(n-1,G+int(n*.2));q=np.convolve(e,np.ones(3)/3,'same');s.append((a+int(np.argmin(q[a:b])))/30)
    out.append(dict(w=w,k=k,t=t,d=round(d,2),x=[[round(t+u,2),y] for u,y in zip(s,tx)],e=[round(float(z),2) for z in v]));print(k,t,round(t+d,2),[round(u,2) for u in s])
json.dump(out,open('ep2/lines.json','w'));open('ep2/lines.js','w').write('window.LN='+json.dumps(out))
