import asyncio,subprocess,sys,os,json
sys.path.insert(0,'.');import edge_tts
L=[(0.15,2.75,"Yana besh millionmi?"),(3.25,6.6,"Bu e’londa oyiga yigirma million so‘mgacha!"),(6.85,9.6,"Tajribali hanter sotuvchi kerak."),(9.85,12.6,"Har o‘n kunda to‘lov, tushlik bepul, metro yonida."),(12.75,15.0,"Yoshi o‘n sakkizdan o‘ttizgacha."),(15.2,18.4,"Telefon raqami Telegram kanalimizda. Bizda ish uz!")]
P=os.environ.get('HTTPS_PROXY')
def dur(f):return float(subprocess.check_output(['ffprobe','-v','error','-show_entries','format=duration','-of','csv=p=0',f]))
async def one(v,i,t):
    f=f'vo_{v}_{i}.mp3';await edge_tts.Communicate(t,f'uz-UZ-{v}Neural',rate='+8%',proxy=P).save(f)
    w=f[:-3]+'wav';subprocess.run(['ffmpeg','-y','-loglevel','error','-i',f,'-af','silenceremove=start_periods=1:start_threshold=-45dB,areverse,silenceremove=start_periods=1:start_threshold=-45dB,areverse','-ar','44100',w],check=True)
async def main():
    await asyncio.gather(*[one(v,i,l[2]) for v in('Sardor','Madina') for i,l in enumerate(L)])
    for v in('Sardor','Madina'):
        inp=[];fc=[]
        for i,(a,b,_) in enumerate(L):
            w=f'vo_{v}_{i}.wav';d=dur(w);k=max(1,d/(b-a));print(v,i,round(d,2),'oyna',round(b-a,2),'tezlik',round(k,2))
            inp+=['-i',w];fc.append(f'[{i+2}]atempo={k:.4f},adelay={int(a*1000)}:all=1[v{i}]')
        fc.append(''.join(f'[v{i}]' for i in range(len(L)))+f'amix={len(L)}:normalize=0,apad,atrim=0:18.5,loudnorm=I=-15:TP=-2,aresample=44100,asplit[vo][sc]')
        fc.append('[1]volume=0.55[m];[m][sc]sidechaincompress=threshold=0.03:ratio=6:attack=15:release=250[d];[vo][d]amix=2:normalize=0,alimiter=limit=0.89[a]')
        subprocess.run(['ffmpeg','-y','-loglevel','error','-i','vakansiya_20mln.mp4','-i','a.wav',*inp,'-filter_complex',';'.join(fc),'-map','0:v','-map','[a]','-c:v','copy','-c:a','aac','-b:a','192k','-t','18.5','-movflags','+faststart',f'vakansiya_{v}.mp4'],check=True)
asyncio.run(main())
