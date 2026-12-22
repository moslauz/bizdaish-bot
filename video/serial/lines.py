import wave,numpy as np,json
L=[('n', 'n1_news', 4.85, ['Jasur uch oydan beri', 'ish qidirardi.']), ('j', 'j1_2', 8.0, ['Yana hammasi', 'yulib olingan.']), ('n', 'n2_news', 10.5, ['O‘sha kecha ustunda', 'bitta e’lon qolgan edi.']), ('j', 'j2_3', 13.75, ['Shoshma. Bu nima?']), ('j', 'j3_cur', 15.1, ['Ish bor.', 'Oyiga ellik million.', 'Faqat bitta odam uchun.']), ('j', 'j4_hur', 20.3, ['Jasur?', 'Bu mening ismim-ku!']), ('n', 'n3_news', 22.25, ['Va Jasur o‘sha oxirgi', 'qog‘ozni yulib oldi.']), ('j', 'j5_2', 26.7, ['To‘xta.', 'Bu mening raqamim!']), ('j', 'j6_4', 30.95, ['Allo?', 'Kim bu gapirayotgan?']), ('p', 'p1_2', 33.1, ['Qog‘ozni yulmasliging', 'kerak edi.']), ('j', 'j7_cur', 35.4, ['Siz kimsiz?']), ('p', 'p2_frnd', 36.35, ['Men sensan.', 'Faqat ertangi.']), ('p', 'p3_frnd', 39.6, ['Endi esa,', 'orqangga qarama.']), ('n', 'n4_news', 43.35, ['Davomi bor.'])]
out=[]
for w,k,t,tx in L:
    f=wave.open(f"v/{k}.wav");x=np.frombuffer(f.readframes(-1),'<i2')/32768;sr=f.getframerate();d=len(x)/sr
    n=int(d*30);e=np.array([np.sqrt((x[int(i*sr/30):int((i+1)*sr/30)]**2).mean()) for i in range(n)]);m=np.quantile(e,.92)
    v=np.where(e>m*.08,np.minimum(1,(e/m)**.7),0);c=[len(q) for q in tx];s=[0]
    # bo'laklar chegarasi: kutilgan joyga yaqin eng jim nuqta
    for i in range(1,len(tx)):
        g=int(n*sum(c[:i])/sum(c));a,b=max(1,g-int(n*.2)),min(n-1,g+int(n*.2));q=np.convolve(e,np.ones(3)/3,'same');s.append((a+int(np.argmin(q[a:b])))/30)
    out.append(dict(w=w,k=k,t=t,d=round(d,2),x=[[round(t+u,2),y] for u,y in zip(s,tx)],e=[round(float(z),2) for z in v]))
    print(k,round(t+d,2),[round(u,2) for u in s])
json.dump(out,open('lines.json','w'));open('ep/lines.js','w').write('window.LN='+json.dumps(out))
