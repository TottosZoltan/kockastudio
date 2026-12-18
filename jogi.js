// A jogi oldalak átmásolása a régi (WordPress) oldalról, szó szerint, a data/jogi mappába.
const fs=require('fs'),path=require('path');
const DIR=path.join(__dirname,'data','jogi'),FORRAS=process.env.JOGI_FORRAS||'https://kockastudio.com';
const LAPOK={impresszum:'Impresszum','adatkezelesi-tajekoztato':'Adatkezelési tájékoztató',aszf:'ÁSZF','cookie-nyilatkozat':'Cookie nyilatkozat','szallitasi-es-fizetesi-tajekoztato':'Szállítási és fizetési tájékoztató'};
const tisztit=h=>h.replace(/<(script|style|iframe|form|noscript|svg)\b[\s\S]*?<\/\1\s*>/gi,'').replace(/<!--[\s\S]*?-->/g,'')
  .replace(/\[\/?[a-z_]+[^\]]*\]/gi,'').replace(/\s(on\w+|style|class|id|data-[\w-]+)=("[^"]*"|'[^']*')/gi,'').replace(/(href|src)=(["'])\s*javascript:[^"']*\2/gi,'')
  .replace(new RegExp(`href="https://kockastudio\\.com/(${Object.keys(LAPOK).join('|')})/?"`,'g'),'href="/jogi/$1"');
async function importal(){fs.mkdirSync(DIR,{recursive:true});
  for(const s of Object.keys(LAPOK)){const f=path.join(DIR,s+'.html');if(fs.existsSync(f))continue;
    try{const r=await fetch(`${FORRAS}/wp-json/wp/v2/pages?slug=${s}`,{signal:AbortSignal.timeout(20000)});
      const h=tisztit((await r.json())[0]?.content?.rendered||'');
      if(h.replace(/<[^>]+>|\s/g,'').length<100)throw new Error('üres tartalom');
      fs.writeFileSync(f,h);console.log('Jogi oldal átmásolva:',s)}
    catch(e){console.log(`Jogi oldal NEM másolódott át (${s}): ${e.message}`)}}}
function utvonal(app){app.get('/jogi/:s',(q,r)=>{const s=q.params.s;if(!Object.hasOwn(LAPOK,s))return r.sendStatus(404);
  const f=path.join(DIR,s+'.html');if(!fs.existsSync(f))return r.redirect(302,`https://kockastudio.com/${s}/`);
  r.send(`<!doctype html><html lang="hu"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${LAPOK[s]} – KockaStudio</title><link rel="stylesheet" href="/css/style.css"><script>try{if(localStorage.getItem("ks_tema")=="sotet")document.documentElement.dataset.tema="sotet"}catch(e){}</script></head><body><main class="w jogi"><p><a href="/"><u>← Vissza a boltba</u></a></p><h1>${LAPOK[s]}</h1>${fs.readFileSync(f,'utf8')}</main></body></html>`)})}
module.exports={utvonal,importal};
