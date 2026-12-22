import json,re
# [hikoya boshlanishi, chiqish davomiyligi, tezlik]
S=[(0,2.6,1.15),(3,1.9,1.15),(5.2,3.0,1.1),(9.6,2.6,1.15),(12.6,3.4,1.58),(18,1.4,1.14),(19.6,5.2,1.26),(26.2,2.0,1.35),(29,2.9,1.375),(33,1.5,1.06),(34.6,1.95,1.17),(36.9,1.0,1.1),(38,1.3,1.15),(39.5,2.2,1.2),(42.2,2.25,1.06),(44.6,1.0,1.5),(46.2,2.05,1.2),(48.7,3.7,1.215),(53.2,1.05,1.0),(54.25,3.9,1.115)]
W=[];o=0
for s,d,r in S: W.append([round(o,3),s,r]);o+=d
W.append([round(o,3),0,0]);json.dump(W,open('warp.json','w'))
at=lambda i,x:round(W[i][0]+x,3)
L=[("n","n1_news",at(2,.35)),("j","j1_2",at(3,.5)),("n","n2_news",at(4,.4)),("j","j2_3",at(5,.25)),("j","j3_cur",at(6,.2)),("j","j4_hur",at(7,.2)),("n","n3_news",at(8,.15)),("j","j5_2",at(10,.2)),("j","j6_4",at(13,.2)),("p","p1_2",at(14,.15)),("j","j7_cur",at(15,.2)),("p","p2_frnd",at(16,.15)),("p","p3_frnd",at(17,1.35)),("n","n4_news",at(19,.35))]
s=open('lines.py').read();b=re.search(r'^L=\[.*?\)\]\n',s,re.S|re.M)
old=eval(b.group(0)[2:]) if '"n1_3"' in b.group(0) else None
if old: json.dump([x[3] for x in old],open('txt.json','w'))
tx=json.load(open('txt.json'))
s=s.replace(b.group(0),"L="+repr([(a,k,t,x) for (a,k,t),x in zip(L,tx)])+"\n");open('lines.py','w').write(s)
print('jami',o)
