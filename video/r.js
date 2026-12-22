const{chromium}=require('playwright'),fs=require('fs');const D=18.5,F=30,NP=4;
(async()=>{const only=process.argv.slice(2).map(Number);const b=await chromium.launch();
const mk=async()=>{const p=await b.newPage({viewport:{width:1080,height:1920}});p.on('pageerror',e=>console.log('ERR',e.message));await p.goto('file://'+__dirname+'/v.html');await p.evaluate(()=>Promise.all([600,700,800,900].map(w=>document.fonts.load(w+' 40px Barlow',"ab‘’–")).concat(document.fonts.ready)));return p};
if(only.length){const p=await mk();for(const t of only){await p.evaluate(t=>seek(t),t);await p.screenshot({path:`s_${t}.jpg`,type:'jpeg',quality:80})}}
else{fs.rmSync('fr',{recursive:true,force:true});fs.mkdirSync('fr');const T=Math.round(D*F);await Promise.all([...Array(NP).keys()].map(async k=>{const p=await mk();for(let i=k;i<T;i+=NP){await p.evaluate(t=>seek(t),i/F);await p.screenshot({path:`fr/${String(i).padStart(4,'0')}.jpg`,type:'jpeg',quality:95})}}))}
await b.close()})()
