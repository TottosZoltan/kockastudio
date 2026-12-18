const fs=require('fs'),path=require('path'),crypto=require('crypto'),express=require('express');
try{for(const l of fs.readFileSync(path.join(__dirname,'.env'),'utf8').split(/\r?\n/)){const m=l.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);if(m&&!(m[1] in process.env))process.env[m[1]]=m[2]}}catch{}
const db=require('./db'),lego=require('./lego'),{tiszta,szovegbol}=require('./sanit'),M=require('./mail'),S=require('./shop');
const PORT=+process.env.PORT||3000,HOST=process.env.HOST||'0.0.0.0';
let JELSZO=process.env.ADMIN_JELSZO;
if(!JELSZO){JELSZO=crypto.randomBytes(6).toString('hex');console.log('Nincs ADMIN_JELSZO beállítva (.env), ideiglenes admin jelszó:',JELSZO)}
const jsonLista=v=>{try{const l=typeof v=='string'?JSON.parse(v):v;return Array.isArray(l)?l.filter(x=>typeof x=='string'&&x):[]}catch{return[]}};
const slugol=n=>String(n||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[®™©]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,70)||'termek';
const compression=require('compression'),zlib=require('zlib');
const app=express(),tokenek=new Set();
if(process.env.TRUST_PROXY)app.set('trust proxy',/^\d+$/.test(process.env.TRUST_PROXY)?+process.env.TRUST_PROXY:process.env.TRUST_PROXY=='true'?true:process.env.TRUST_PROXY);
// ---- nyilvános üzemhez: alap biztonsági fejlécek és próbálkozás-korlát (IP szerint)
app.disable('x-powered-by');
app.use((q,r,n)=>{r.setHeader('X-Content-Type-Options','nosniff');r.setHeader('X-Frame-Options','SAMEORIGIN');r.setHeader('Referrer-Policy','strict-origin-when-cross-origin');
  if(q.secure)r.setHeader('Strict-Transport-Security','max-age=15552000');n()});
const probak=new Map();
const tiltva=(k,max,ablak)=>{const t=Date.now(),l=(probak.get(k)||[]).filter(x=>t-x<ablak);probak.set(k,l);return l.length>=max};
const probaRogzit=k=>{const l=probak.get(k)||[];l.push(Date.now());probak.set(k,l)};
setInterval(()=>{const t=Date.now();for(const[k,l]of probak)if(!l.some(x=>t-x<36e5))probak.delete(k)},6e5).unref();
const TOBB='Túl sok próbálkozás, kérjük várj egy kicsit, és próbáld újra.';
const kisJson=express.json({limit:'2mb'});app.use((q,r,n)=>q.path=='/api/admin/lego-import'||q.path=='/fizetes/simplepay/ipn'?n():kisJson(q,r,n));
app.use(compression());
app.get('/health',(q,r)=>{try{db.prepare('SELECT 1').get();r.set('Cache-Control','no-store').json({ok:1})}catch{r.status(503).json({ok:0})}});
// verziózott (?v=…) statikus fájlok egy évre gyorsítótárazhatók, verzióváltáskor új a cím
app.use(['/js','/css'],(q,r,n)=>{if(q.query.v)r.setHeader('Cache-Control','public, max-age=31536000, immutable');n()});
// minden sikeres módosító kérés után nő: érvényteleníti a katalógus-gyorsítótárat
let KATVER=0;
app.use((q,r,n)=>{if(q.method!=='GET'&&q.method!=='HEAD'&&q.method!=='OPTIONS')r.on('finish',()=>{if(r.statusCode<400)KATVER++});n()});
const KEPEK=path.join(__dirname,'public','kepek');fs.mkdirSync(KEPEK,{recursive:true});
app.use('/kepek',express.static(KEPEK,{maxAge:'30d',immutable:true}));
app.use(express.static(path.join(__dirname,'public')));
app.get('/admin',(q,r)=>r.sendFile(path.join(__dirname,'public','admin.html')));

// ---- publikus API
const adminE=q=>tokenek.has(cookieErtek(q,'ks'));
const adatokEpit=admin=>({
  termekek:db.prepare(`SELECT id,nev,tema,ar,regi_ar,csoport,kep,kepek,media,elemszam,kor,leiras,seo_cim,seo_leiras,slug,elfogyott,keszlet,allapot,
    (SELECT ROUND(AVG(csillag),1) FROM velemenyek v WHERE v.termek_id=termekek.id AND v.allapot='jovahagyva') ertek,
    (SELECT COUNT(*) FROM velemenyek v WHERE v.termek_id=termekek.id AND v.allapot='jovahagyva') ertdb FROM termekek ${admin?'':"WHERE allapot='publikus'"} ORDER BY id`).all()
    // a pontos készletet csak akkor küldjük ki, ha kevés van belőle („Utolsó 2 darab!”)
    .map(({keszlet,allapot,...t})=>({...t,...(allapot=='piszkozat'?{piszkozat:1}:{}),kepek:jsonLista(t.kepek),media:jsonLista(t.media),slug:slugol(t.slug||t.nev),kesz:!t.elfogyott&&keszlet!==null&&keszlet>0&&keszlet<=3?keszlet:0})),
  temak:db.prepare(`SELECT nev FROM temak t ${admin?'':"WHERE NOT EXISTS(SELECT 1 FROM termekek p WHERE p.tema=t.nev) OR EXISTS(SELECT 1 FROM termekek p WHERE p.tema=t.nev AND p.allapot='publikus')"} ORDER BY sorrend,nev`).all().map(t=>t.nev),
  temaAdat:Object.fromEntries(db.prepare('SELECT nev,seo_cim,seo_leiras,leiras,borito,cim,rovid,also_szoveg,gyik,szin,fooldal,rejtett FROM temak').all().map(x=>[x.nev,x])),
  slide:db.prepare('SELECT szoveg,alcim,gomb,hatter,szin,kep,sotet,link,html,magassag,pad,mozgas,magassag_m FROM slide ORDER BY sorrend,id').all(),
  bannerek:Object.fromEntries(db.prepare("SELECT nev,banner FROM temak WHERE banner!=''").all().map(x=>[x.nev,x.banner])),
  alt:Object.fromEntries(db.prepare("SELECT url,alt FROM kepek WHERE alt!=''").all().map(x=>[x.url,x.alt])),effektek:aktivEffektek(),email:M.bekapcsolva()});
const adatCache={};
app.get('/api/adatok',(q,r)=>{
  const admin=adminE(q),k=admin?'a':'p';let c=adatCache[k];
  if(!c||c.ver!==KATVER||Date.now()-c.ido>30000){const body=JSON.stringify(adatokEpit(admin));
    c=adatCache[k]={ver:KATVER,ido:Date.now(),body,gz:zlib.gzipSync(body,{level:6}),etag:'W/"'+crypto.createHash('sha1').update(body).digest('base64url').slice(0,22)+'"'}}
  r.set({ETag:c.etag,'Cache-Control':'no-cache',Vary:'Cookie, Accept-Encoding'});
  if(q.headers['if-none-match']===c.etag)return r.status(304).end();
  r.type('json');
  if(q.acceptsEncodings('gzip')==='gzip'){r.set('Content-Encoding','gzip');return r.send(c.gz)} // előre tömörítve: a kiszolgálás szinte nem terheli a gépet
  r.send(c.body)});


// ---- szezonális effektek (hóesés stb.): automatikus a dátum szerint, vagy az adminban kézzel be/ki
const EFFEKT={ho:{nev:'❄️ Hóesés',tol:'12-01',ig:'01-06'},szivek:{nev:'💖 Szívek (Valentin-nap)',tol:'02-07',ig:'02-14'},konfetti:{nev:'🎉 Konfetti (szilveszter)',tol:'12-31',ig:'01-01'},levelek:{nev:'🍂 Őszi levelek',tol:'10-01',ig:'11-15'}};
const mod=k=>{const x=db.prepare('SELECT ertek FROM beallitasok WHERE kulcs=?').get('effekt_'+k)?.ertek;return['auto','be','ki'].includes(x)?x:'auto'};
const ma=()=>new Date().toLocaleDateString('sv',{timeZone:'Europe/Budapest'}).slice(5);
const idoszakban=(e,d)=>e.tol<=e.ig?d>=e.tol&&d<=e.ig:d>=e.tol||d<=e.ig;
function aktivEffektek(){const d=ma();return Object.entries(EFFEKT).filter(([k,e])=>{const m=mod(k);return m=='be'||(m=='auto'&&idoszakban(e,d))}).map(([k])=>k)}

// ---- vevői profilok
const VK='vk',VNAP=30;
const cookieErtek=(q,n)=>(q.headers.cookie||'').split(/;\s*/).find(x=>x.startsWith(n+'='))?.slice(n.length+1);
const hash=(p,so=crypto.randomBytes(16).toString('hex'))=>so+':'+crypto.scryptSync(String(p),so,64).toString('hex');
const hashOk=(p,h)=>{const[so,x]=String(h).split(':');if(!so||!x)return false;const a=Buffer.from(x,'hex'),b=crypto.scryptSync(String(p),so,64);return a.length==b.length&&crypto.timingSafeEqual(a,b)};
function vevoSzam(q){const t=cookieErtek(q,VK);if(!t)return null;
  return db.prepare('SELECT v.* FROM vevo_munkamenet m JOIN vevok v ON v.id=m.vevo_id WHERE m.token=? AND m.lejar>?').get(t,Date.now())||null}
function munkamenet(r,id){const t=crypto.randomBytes(24).toString('hex');
  db.prepare('DELETE FROM vevo_munkamenet WHERE lejar<?').run(Date.now());
  db.prepare('INSERT INTO vevo_munkamenet(token,vevo_id,lejar) VALUES(?,?,?)').run(t,id,Date.now()+VNAP*864e5);
  r.setHeader('Set-Cookie',`${VK}=${t}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${VNAP*86400}${r.req?.secure?'; Secure':''}`)}
const vevoAdat=v=>({id:v.id,email:v.email,nev:v.nev,telefon:v.telefon,iranyitoszam:v.iranyitoszam,varos:v.varos,cim:v.cim});
const vkezel=f=>(q,r)=>{try{r.json(f(q,r))}catch(e){r.status(400).json({hiba:e.message})}};
app.post('/api/vevo/regisztracio',vkezel((q,r)=>{if(tiltva('r:'+q.ip,20,36e5))throw new Error(TOBB);probaRogzit('r:'+q.ip);const b=q.body||{},email=String(b.email||'').trim().toLowerCase(),nev=String(b.nev||'').trim().slice(0,200);
  if(!nev)throw new Error('Add meg a neved');if(!/^\S+@\S+\.\S+$/.test(email)||email.length>200)throw new Error('Érvénytelen e-mail cím');
  if(String(b.jelszo||'').length<8)throw new Error('A jelszó legalább 8 karakter legyen');
  if(db.prepare('SELECT 1 x FROM vevok WHERE email=?').get(email))throw new Error('Ezzel az e-mail címmel már van fiók – jelentkezz be');
  const id=db.prepare('INSERT INTO vevok(email,nev,telefon,jelszo) VALUES(?,?,?,?)').run(email,nev,String(b.telefon||'').trim().slice(0,50),hash(b.jelszo)).lastInsertRowid;
  // a korábbi, azonos e-mail címmel leadott vendég rendelések a fiókhoz kerülnek
  db.prepare('UPDATE rendelesek SET vevo_id=? WHERE vevo_id IS NULL AND lower(email)=?').run(id,email);
  munkamenet(r,id);return{ok:1}}));
app.post('/api/vevo/belepes',(q,r)=>{const b=q.body||{},v=db.prepare('SELECT * FROM vevok WHERE email=?').get(String(b.email||'').trim().toLowerCase());
  if(tiltva('v:'+q.ip,15,9e5))return r.status(429).json({hiba:TOBB});
  if(!v||!hashOk(b.jelszo,v.jelszo)){probaRogzit('v:'+q.ip);return setTimeout(()=>r.status(401).json({hiba:'Hibás e-mail cím vagy jelszó'}),700)}
  munkamenet(r,v.id);r.json({ok:1})});
app.post('/api/vevo/kilepes',(q,r)=>{const t=cookieErtek(q,VK);if(t)db.prepare('DELETE FROM vevo_munkamenet WHERE token=?').run(t);r.setHeader('Set-Cookie',VK+'=; Max-Age=0; Path=/');r.json({ok:1})});
app.get('/api/vevo',(q,r)=>{const v=vevoSzam(q);if(!v)return r.json({vevo:null,rendelesek:[],kedvencek:[]});
  const t=db.prepare('SELECT nev,ar,db FROM rendeles_tetelek WHERE rendeles_id=?');
  r.json({vevo:vevoAdat(v),kedvencek:kedvencek(v.id),rendelesek:db.prepare('SELECT id,letrehozva,osszeg,allapot,fizetes_allapot,token FROM rendelesek WHERE vevo_id=? ORDER BY id DESC').all(v.id).map(x=>({...x,tetelek:t.all(x.id)}))})});

// ---- kedvencek a fiókhoz mentve (csak létező termékek)
const kedvencek=vid=>db.prepare('SELECT k.termek_id id FROM vevo_kedvencek k JOIN termekek t ON t.id=k.termek_id WHERE k.vevo_id=? ORDER BY k.letrehozva DESC,k.termek_id DESC').all(vid).map(x=>x.id);
app.put('/api/vevo/kedvenc',vkezel(q=>{const v=vevoSzam(q);if(!v)throw new Error('Nincs bejelentkezve');const b=q.body||{},id=+b.id;
  if(!Number.isInteger(id)||id<1)throw new Error('Hibás termék');
  if(b.be){if(!db.prepare('SELECT 1 x FROM termekek WHERE id=?').get(id))throw new Error('A termék nem található');db.prepare('INSERT OR IGNORE INTO vevo_kedvencek(vevo_id,termek_id) VALUES(?,?)').run(v.id,id)}
  else db.prepare('DELETE FROM vevo_kedvencek WHERE vevo_id=? AND termek_id=?').run(v.id,id);
  return{ok:1}}));
// belépéskor: a vendégként jelölt kedvencek beolvadnak a fiókéba
app.post('/api/vevo/kedvencek/egyesit',vkezel(q=>{const v=vevoSzam(q);if(!v)throw new Error('Nincs bejelentkezve');
  const ids=[...new Set((Array.isArray(q.body?.ids)?q.body.ids:[]).map(Number).filter(n=>Number.isInteger(n)&&n>0))].slice(0,500);
  const van=db.prepare('SELECT 1 x FROM termekek WHERE id=?'),ins=db.prepare('INSERT OR IGNORE INTO vevo_kedvencek(vevo_id,termek_id) VALUES(?,?)');
  db.transaction(()=>{ids.forEach(i=>{if(van.get(i))ins.run(v.id,i)})})();
  return{kedvencek:kedvencek(v.id)}}));
app.put('/api/vevo',vkezel(q=>{const v=vevoSzam(q);if(!v)throw new Error('Nincs bejelentkezve');const b=q.body||{},nev=String(b.nev||'').trim().slice(0,200);if(!nev)throw new Error('A név kötelező');
  const s=(x,n)=>String(x||'').trim().slice(0,n);
  db.prepare('UPDATE vevok SET nev=?,telefon=?,iranyitoszam=?,varos=?,cim=? WHERE id=?').run(nev,s(b.telefon,50),s(b.iranyitoszam,10),s(b.varos,80),s(b.cim,200),v.id);return{ok:1}}));
app.put('/api/vevo/jelszo',vkezel(q=>{const v=vevoSzam(q);if(!v)throw new Error('Nincs bejelentkezve');const b=q.body||{};
  if(!hashOk(b.regi,v.jelszo))throw new Error('A jelenlegi jelszó hibás');if(String(b.uj||'').length<8)throw new Error('Az új jelszó legalább 8 karakter legyen');
  db.prepare('UPDATE vevok SET jelszo=? WHERE id=?').run(hash(b.uj),v.id);return{ok:1}}));

// A rendelés, a fizetés, a vélemények, a hírlevél és az értesítők a routes-public.js-ben vannak.
require('./routes-public')(app,{vevoSzam});

// ---- admin
const eq=(a,b)=>{const h=x=>crypto.createHash('sha256').update(String(x)).digest();return crypto.timingSafeEqual(h(a),h(b))};
app.post('/api/admin/belepes',(q,r)=>{
  if(tiltva('a:'+q.ip,8,9e5))return r.status(429).json({hiba:TOBB});
  if(!eq(q.body?.jelszo,JELSZO)){probaRogzit('a:'+q.ip);console.log('Sikertelen admin belépés:',q.ip);return setTimeout(()=>r.status(401).json({hiba:'Hibás jelszó'}),700)}
  const t=crypto.randomBytes(24).toString('hex');tokenek.add(t);
  r.setHeader('Set-Cookie',`ks=${t}; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000${q.secure?'; Secure':''}`);r.json({ok:1})});
const A=express.Router();
A.use((q,r,n)=>{const c=(q.headers.cookie||'').split(/;\s*/).find(x=>x.startsWith('ks='));tokenek.has(c?.slice(3))?n():r.status(401).json({hiba:'Nincs bejelentkezve'})});
app.use('/api/admin',A);

const MAXMEDIA=10; // képből nincs korlát, videóból/GIF-ből igen
const term=b=>{const nev=String(b.nev||'').trim(),tema=String(b.tema||'').trim(),ar=Math.round(+b.ar);
  if(!nev||!tema||!(ar>=0))throw new Error('Hibás adatok (név, téma, ár kötelező)');
  const ks=b.keszlet==null||b.keszlet===''?null:Math.max(0,Math.round(+b.keszlet)),ri=Math.max(0,Math.round(+b.regi_ar)||0);
  let cs=String(b.csoport||'').replace(/[^uaf]/g,'');if(ri>ar&&!cs.includes('a'))cs+='a';
  const kep=String(b.kep||'').trim(),kepek=[...new Set(jsonLista(b.kepek).map(x=>x.trim()).filter(x=>x&&x!==kep))];
  const media=[...new Set(jsonLista(b.media).map(x=>x.trim()).filter(Boolean))];
  if(media.length>MAXMEDIA)throw new Error(`Egy termékhez legfeljebb ${MAXMEDIA} videó/GIF adható`);
  return[nev,tema,ar,ri,cs,kep,(b.elfogyott||ks===0)?1:0,ks,JSON.stringify(kepek),String(b.leiras||'').trim().slice(0,20000),String(b.seo_cim||'').trim().slice(0,120),String(b.seo_leiras||'').trim().slice(0,320),String(b.slug||'').trim()?slugol(b.slug):'',String(b.kulcsszo||'').trim().slice(0,80),JSON.stringify(media),Math.max(0,Math.round(+b.elemszam)||0),String(b.kor||'').trim().slice(0,20),String(b.forras||'').trim().slice(0,300),b.allapot==='piszkozat'?'piszkozat':'publikus']};
const OSZL='nev,tema,ar,regi_ar,csoport,kep,elfogyott,keszlet,kepek,leiras,seo_cim,seo_leiras,slug,kulcsszo,media,elemszam,kor,forras,allapot',INS=`INSERT INTO termekek(${OSZL}) VALUES(${OSZL.split(',').map(()=>'?')})`,UPD=`UPDATE termekek SET ${OSZL.split(',').map(c=>c+'=?')} WHERE id=?`;
const tema=t=>db.prepare('INSERT OR IGNORE INTO temak(nev,sorrend) VALUES(?,999)').run(t);
const kezel=f=>(q,r)=>{try{r.json(f(q))}catch(e){r.status(400).json({hiba:e.message})}};
A.get('/termekek',kezel(()=>db.prepare('SELECT * FROM termekek ORDER BY id').all()));
A.post('/termekek',kezel(q=>{const v=term(q.body);tema(v[1]);return{id:db.prepare(INS).run(...v).lastInsertRowid}}));
A.put('/termekek/:id',kezel(q=>{const v=term(q.body);tema(v[1]);db.prepare(UPD).run(...v,+q.params.id);return{ok:1}}));
A.delete('/termekek/:id',kezel(q=>{db.prepare('DELETE FROM termekek WHERE id=?').run(+q.params.id);return{ok:1}}));
A.get('/rendelesek',kezel(()=>{const t=db.prepare('SELECT nev,ar,db FROM rendeles_tetelek WHERE rendeles_id=?');
  return db.prepare('SELECT * FROM rendelesek ORDER BY id DESC').all().map(x=>({...x,tetelek:t.all(x.id)}))}));

// ---- kiegészítő admin funkciók
const tok=q=>(q.headers.cookie||'').split(/;\s*/).find(x=>x.startsWith('ks='))?.slice(3);
const syncTemak=()=>db.exec('INSERT OR IGNORE INTO temak(nev,sorrend) SELECT DISTINCT tema,999 FROM termekek');
syncTemak();
A.post('/kilepes',(q,r)=>{tokenek.delete(tok(q));r.setHeader('Set-Cookie','ks=; Max-Age=0; Path=/');r.json({ok:1})});
const rl=n=>{const t=db.prepare('SELECT nev,ar,db FROM rendeles_tetelek WHERE rendeles_id=?');return db.prepare('SELECT * FROM rendelesek ORDER BY id DESC LIMIT ?').all(n).map(x=>({...x,tetelek:t.all(x.id)}))};
A.get('/statisztika',kezel(()=>{const o=s=>db.prepare(s).get();return{
  uj:o("SELECT COUNT(*) c FROM rendelesek WHERE allapot='új'").c,velemeny_uj:o("SELECT COUNT(*) c FROM velemenyek WHERE allapot='uj'").c,
  bevetel:o("SELECT COALESCE(SUM(osszeg),0) s FROM rendelesek WHERE allapot!='törölve'").s,
  termekek:o('SELECT COUNT(*) c FROM termekek').c,
  elfogyott:o('SELECT COUNT(*) c FROM termekek WHERE elfogyott=1').c,
  alacsony:db.prepare('SELECT id,nev,keszlet FROM termekek WHERE keszlet IS NOT NULL AND keszlet<=2 AND elfogyott=0 ORDER BY keszlet').all(),
  utolso:rl(5)}}));
const mentTerm=(v,id)=>db.prepare(UPD).run(...v,id);
A.patch('/termekek/:id',kezel(q=>{const id=+q.params.id,o=db.prepare('SELECT * FROM termekek WHERE id=?').get(id),b=q.body||{};
  if(!o)throw new Error('Nincs ilyen termék');const m={...o,...b};
  if('keszlet'in b&&!('elfogyott'in b))m.elfogyott=0;
  const v=term(m);tema(v[1]);mentTerm(v,id);return{ok:1}}));
A.post('/termekek/tomeges',kezel(q=>{const{ids,muvelet,ertek}=q.body||{};
  if(!Array.isArray(ids)||!ids.length)throw new Error('Nincs kijelölt termék');
  db.transaction(()=>{for(const id of ids.map(Number)){
    const o=db.prepare('SELECT * FROM termekek WHERE id=?').get(id);if(!o)continue;
    if(muvelet=='torol'){db.prepare('DELETE FROM termekek WHERE id=?').run(id);continue}
    const m={...o};
    if(muvelet=='akcio'){const p=+ertek;if(!(p>0&&p<100))throw new Error('A százalék 1 és 99 között lehet');
      const alap=o.regi_ar>o.ar?o.regi_ar:o.ar;m.regi_ar=alap;m.ar=Math.max(10,Math.round(alap*(100-p)/100/10)*10)}
    else if(muvelet=='akcio_vege'){if(o.regi_ar>o.ar)m.ar=o.regi_ar;m.regi_ar=0;m.csoport=o.csoport.replace('a','')}
    else if(muvelet=='elfogyott')m.elfogyott=1;
    else if(muvelet=='raktaron'){m.elfogyott=0;if(o.keszlet===0)m.keszlet=null}
    else if(muvelet=='tema'){m.tema=String(ertek||'').trim();tema(m.tema)}
    else if(muvelet=='kozzetesz')m.allapot='publikus';
    else if(muvelet=='piszkozat')m.allapot='piszkozat';
    else throw new Error('Ismeretlen művelet');
    mentTerm(term(m),id)}})();
  return{ok:ids.length}}));
A.post('/termekek/import',kezel(q=>{const l=q.body?.sorok;
  if(!Array.isArray(l)||!l.length||l.length>500)throw new Error('Nincs importálandó sor');
  const vs=l.map(x=>term({...x,allapot:'piszkozat'})); // az importált termékek piszkozatként érkeznek
  db.transaction(()=>{const s=db.prepare(INS);for(const v of vs){tema(v[1]);s.run(...v)}})();
  return{db:vs.length}}));
// az állapotváltás (és a többi rendeléses admin végpont) a routes-admin.js-ben van
require('./routes-admin')(A);
const szin=(v,d)=>/^#[0-9a-f]{6}$/i.test(String(v))?String(v):d;
A.get('/slide',kezel(()=>db.prepare('SELECT szoveg,alcim,gomb,hatter,szin,kep,sotet,link,html,magassag,pad,mozgas,magassag_m FROM slide ORDER BY sorrend,id').all()));
A.put('/slide',kezel(q=>{const l=q.body;if(!Array.isArray(l)||l.length>30)throw new Error('Hibás adatok');
  db.transaction(()=>{db.exec('DELETE FROM slide');const s=db.prepare('INSERT INTO slide(szoveg,alcim,gomb,hatter,szin,kep,sotet,link,html,magassag,pad,sorrend,mozgas,magassag_m) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
    const sz=(v,mn,mx,d)=>{v=Math.round(+v);return Number.isFinite(v)?Math.min(mx,Math.max(mn,v)):d};
    l.forEach((x,i)=>{const h=tiszta(x.html,8000),t=szovegbol(h).slice(0,90);if(!t)return;
      s.run(t,'',String(x.gomb??'Megnézem').trim().slice(0,24),szin(x.hatter,'#ffd500'),szin(x.szin,'#1c1c1c'),String(x.kep||'').trim().slice(0,300),sz(x.sotet,0,80,35),String(x.link||'#temak').slice(0,200),h,sz(x.magassag,160,800,360),sz(x.pad,0,200,32),i,['nincs','kozelit','tavolit','balra','jobbra','fel'].includes(x.mozgas)?x.mozgas:'kozelit',sz(x.magassag_m,120,600,220))})})();
  return{ok:1}}));
A.get('/effektek',kezel(()=>({lista:Object.entries(EFFEKT).map(([k,e])=>({kulcs:k,nev:e.nev,tol:e.tol,ig:e.ig,mod:mod(k)})),aktiv:aktivEffektek()})));
A.put('/effektek',kezel(q=>{for(const[k,m]of Object.entries(q.body||{}))if(EFFEKT[k]&&['auto','be','ki'].includes(m))db.prepare('INSERT INTO beallitasok(kulcs,ertek) VALUES(?,?) ON CONFLICT(kulcs) DO UPDATE SET ertek=excluded.ertek').run('effekt_'+k,m);return{aktiv:aktivEffektek()}}));
A.patch('/temak/:nev',kezel(q=>{const b=q.body||{},n=String(q.params.nev).trim();
  db.prepare('INSERT OR IGNORE INTO temak(nev,sorrend) VALUES(?,999)').run(n);
  if('banner'in b)db.prepare('UPDATE temak SET banner=? WHERE nev=?').run(String(b.banner||'').trim().slice(0,300),n);
  if('seo_cim'in b)db.prepare('UPDATE temak SET seo_cim=? WHERE nev=?').run(String(b.seo_cim||'').trim().slice(0,120),n);
  if('seo_leiras'in b)db.prepare('UPDATE temak SET seo_leiras=? WHERE nev=?').run(String(b.seo_leiras||'').trim().slice(0,320),n);
  if('leiras'in b)db.prepare('UPDATE temak SET leiras=? WHERE nev=?').run(String(b.leiras||'').trim().slice(0,3000),n);
  for(const[k,m]of Object.entries({borito:300,cim:80,rovid:160,also_szoveg:8000,gyik:4000}))if(k in b)db.prepare(`UPDATE temak SET ${k}=? WHERE nev=?`).run(String(b[k]||'').trim().slice(0,m),n);
  if('szin'in b)db.prepare('UPDATE temak SET szin=? WHERE nev=?').run(szin(b.szin,''),n);
  for(const k of ['fooldal','rejtett'])if(k in b)db.prepare(`UPDATE temak SET ${k}=? WHERE nev=?`).run(b[k]?1:0,n);
  if(b.borito)db.prepare("UPDATE kepek SET tipus='borito' WHERE url=? AND tipus='kep' AND NOT EXISTS(SELECT 1 FROM termekek WHERE kep=? OR instr(kepek,?))").run(b.borito,b.borito,JSON.stringify(b.borito));
  return{ok:1}}));
A.put('/temasorrend',kezel(q=>{const s=db.prepare('UPDATE temak SET sorrend=? WHERE nev=?');(q.body?.nevek||[]).forEach((n,i)=>s.run(i,String(n)));return{ok:1}}));
A.get('/temak',kezel(()=>{syncTemak();return db.prepare('SELECT t.*,(SELECT COUNT(*) FROM termekek p WHERE p.tema=t.nev) db FROM temak t ORDER BY t.sorrend,t.nev').all()}));
A.put('/temak/:nev',kezel(q=>{const o=q.params.nev,n=String(q.body?.nev||'').trim().slice(0,60);if(!n)throw new Error('Üres név');
  db.transaction(()=>{db.prepare('UPDATE termekek SET tema=? WHERE tema=?').run(n,o);
    db.prepare('UPDATE slide SET link=? WHERE link IN (?,?)').run('/tema/'+slugol(n),'#tema/'+encodeURIComponent(o),'/tema/'+slugol(o));
    if(db.prepare('SELECT 1 x FROM temak WHERE nev=?').get(n))db.prepare('DELETE FROM temak WHERE nev=?').run(o);
    else db.prepare('UPDATE temak SET nev=? WHERE nev=?').run(n,o)})();
  return{ok:1}}));
A.delete('/temak/:nev',kezel(q=>{if(db.prepare('SELECT COUNT(*) c FROM termekek WHERE tema=?').get(q.params.nev).c)throw new Error('A témában még vannak termékek');
  db.prepare('DELETE FROM temak WHERE nev=?').run(q.params.nev);return{ok:1}}));
// ---- képtár
const kepFajl=url=>{const m=String(url).match(/^\/kepek\/([^/\\]+)$/);return m?path.join(KEPEK,path.basename(m[1])):null};
const kepSync=()=>{
  const van=new Set(db.prepare('SELECT url FROM kepek').all().map(x=>x.url)),ins=db.prepare('INSERT OR IGNORE INTO kepek(url,nev,meret) VALUES(?,?,?)');
  const insM=db.prepare('INSERT OR IGNORE INTO kepek(url,nev,meret,tipus) VALUES(?,?,?,?)');
  for(const f of fs.readdirSync(KEPEK)){if(!/\.(jpe?g|png|webp|gif|mp4|webm|mov|m4v)$/i.test(f)||van.has('/kepek/'+f))continue;
    insM.run('/kepek/'+f,f.replace(/^\d+-/,''),fs.statSync(path.join(KEPEK,f)).size,/\.(gif|mp4|webm|mov|m4v)$/i.test(f)?'media':'kep')}
  for(const t of db.prepare('SELECT kep,kepek FROM termekek').all())for(const u of [t.kep,...jsonLista(t.kepek)])if(/^https?:\/\//.test(u)&&!van.has(u))ins.run(u,u.split('/').pop().slice(0,80),0);
  for(const t of db.prepare('SELECT kep FROM slide').all())if(/^https?:\/\//.test(t.kep)&&!van.has(t.kep))ins.run(t.kep,t.kep.split('/').pop().slice(0,80),0)};
const kepHasznal=()=>{const m={},add=(u,x)=>{if(u)(m[u]=m[u]||[]).push(x)};
  for(const t of db.prepare('SELECT id,nev,kep,kepek,media FROM termekek').all()){add(t.kep,{id:t.id,nev:t.nev,fo:1});jsonLista(t.kepek).forEach(u=>add(u,{id:t.id,nev:t.nev}));jsonLista(t.media).forEach(u=>add(u,{id:t.id,nev:t.nev}))}
  db.prepare('SELECT szoveg,kep FROM slide').all().forEach(x=>add(x.kep,{nev:'Szlájd: '+x.szoveg.slice(0,30),slide:1}));
  db.prepare("SELECT nev,banner FROM temak WHERE banner!=''").all().forEach(x=>add(x.banner,{nev:'Téma banner: '+x.nev,tema:1}));
  db.prepare("SELECT nev,borito FROM temak WHERE borito!=''").all().forEach(x=>add(x.borito,{nev:'Téma borító: '+x.nev,tema:1}));return m};
A.get('/kepek',kezel(()=>{kepSync();const h=kepHasznal();return db.prepare('SELECT * FROM kepek ORDER BY id DESC').all().map(k=>({...k,kulso:!k.url.startsWith('/kepek/'),hasznalat:h[k.url]||[]}))}));
A.put('/feltoltes',express.raw({type:()=>true,limit:'150mb'}),kezel(q=>{
  const ext=((String(q.query.nev||'').match(/\.(jpe?g|png|webp|gif|mp4|webm|mov|m4v)$/i)||[])[1]||'').toLowerCase();
  if(!ext||!Buffer.isBuffer(q.body)||!q.body.length)throw new Error('Támogatott: jpg, png, webp, gif, mp4, webm, mov');
  const video=/^(mp4|webm|mov|m4v)$/.test(ext),media=video||ext=='gif';
  if(q.body.length>(video?120e6:12e6))throw new Error(video?'A videó legfeljebb 120 MB lehet':'A kép legfeljebb 12 MB lehet');
  const alap=String(q.query.nev).replace(/\.[^.]+$/,'').replace(/[^a-z0-9_-]/gi,'_').slice(0,40)||'fajl';
  const fn=`${Date.now()}-${Math.random().toString(36).slice(2,5)}-${alap}.${ext}`;fs.writeFileSync(path.join(KEPEK,fn),q.body);
  const url='/kepek/'+fn,nev=String(q.query.nev).slice(0,120),tipus=media?'media':(['banner','borito'].includes(q.query.tipus)?q.query.tipus:'kep');
  const id=db.prepare('INSERT INTO kepek(url,nev,meret,tipus) VALUES(?,?,?,?)').run(url,nev,q.body.length,tipus).lastInsertRowid;return{id,url,nev,tipus}}));
A.patch('/kepek/:id',kezel(q=>{const o=db.prepare('SELECT * FROM kepek WHERE id=?').get(+q.params.id);if(!o)throw new Error('Nincs ilyen kép');
  db.prepare('UPDATE kepek SET nev=?,alt=? WHERE id=?').run(String(q.body?.nev??o.nev).trim().slice(0,120),String(q.body?.alt??o.alt).trim().slice(0,200),o.id);return{ok:1}}));
A.delete('/kepek/:id',kezel(q=>{const o=db.prepare('SELECT * FROM kepek WHERE id=?').get(+q.params.id);if(!o)throw new Error('Nincs ilyen kép');
  db.transaction(()=>{
    for(const t of db.prepare('SELECT id,kep,kepek,media FROM termekek').all()){const l=jsonLista(t.kepek),m=jsonLista(t.media);
      if(t.kep===o.url||l.includes(o.url)||m.includes(o.url))db.prepare('UPDATE termekek SET kep=?,kepek=?,media=? WHERE id=?').run(t.kep===o.url?'':t.kep,JSON.stringify(l.filter(u=>u!==o.url)),JSON.stringify(m.filter(u=>u!==o.url)),t.id)}
    db.prepare("UPDATE slide SET kep='' WHERE kep=?").run(o.url);db.prepare("UPDATE temak SET banner='' WHERE banner=?").run(o.url);db.prepare("UPDATE temak SET borito='' WHERE borito=?").run(o.url);db.prepare('DELETE FROM kepek WHERE id=?').run(o.id)})();
  const f=kepFajl(o.url);if(f)try{fs.unlinkSync(f)}catch{}return{ok:1}}));

// ---- LEGO.com import: egy termékoldal linkjéből minden adat
A.post('/lego-import',express.json({limit:'6mb'}),async(q,r)=>{
  try{
    const{url,html}=q.body||{};let x=lego.ellenoriz(url),forras=html,d,volt='';
    if(!forras){
      let hiba='';
      try{const{r:v,url:vegso}=await lego.lehoz(x.href,{Accept:'text/html,application/xhtml+xml'});x=vegso;
        if(v.ok)forras=await v.text();else hiba='A LEGO.com válasza: HTTP '+v.status}catch(e){hiba=e.message}
      if(forras){try{d=lego.parseLego(String(forras),x.href)}catch{d=null}}
      // ha a sima lekérés blokkolt, vagy hiányos az eredmény: valódi böngészővel megnyitjuk az oldalt
      if((!d||!d.elemszam||d.diag.leiras!='Termékadatok rész')&&lego.bongeszoVan()){
        try{const b=await lego.bongeszo(x.href);const d2=lego.parseLego(b.html,b.url.href);
          const pont=z=>z?(z.elemszam?2:0)+(z.diag.leiras=='Termékadatok rész'?2:0)+(z.tema?1:0)+(z.leiras?1:0)+(z.ar?1:0):-1;
          if(pont(d2)>=pont(d)){d=d2;x=b.url;volt=' (böngészővel)'}}catch(e){if(!d)hiba=e.message}}
      if(!d){throw new Error(hiba||'Nem sikerült lekérni az oldalt')+(lego.bongeszoVan()?'':'. Telepítsd az automatikus böngészőt (npm i playwright && npx playwright install chromium), vagy illeszd be az oldal forráskódját a „Nem megy?” résznél.')}
    }else d=lego.parseLego(String(forras),x.href);
    const nev=lego.teljesNev(d);
    const alap=(d.kod||lego.tisztit(d.nev).toLowerCase().replace(/[^a-z0-9]+/g,'-')).slice(0,20)||'lego',alt=lego.tisztit(d.nev)+(d.kod?' '+d.kod:'');
    const fel=await lego.mind(d.kepUrlek,4,(u,i)=>lego.kepLetolt(u,KEPEK,alap,alt,i));
    const kepek=fel.filter(Boolean),ins=db.prepare('INSERT OR IGNORE INTO kepek(url,nev,alt,meret,tipus) VALUES(?,?,?,?,?)');
    kepek.forEach(k=>ins.run(k.url,k.nev,k.alt,k.meret,'kep'));
    const letezik=d.kod?db.prepare('SELECT id,nev FROM termekek WHERE nev LIKE ?').get('%('+d.kod+')%'):null;
    r.json({kod:d.kod,nev,nevRovid:lego.tisztit(d.nev),tema:d.tema,ar:d.ar,leiras:d.leiras,elemszam:d.elemszam,kor:d.kor,forras:x.href,
      diag:d.diag,kepek:kepek.map(k=>k.url),kepHiba:d.kepUrlek.length-kepek.length,talaltKep:d.kepUrlek.length,videoLink:d.videok,letezik});
  }catch(e){r.status(400).json({hiba:e.name=='TimeoutError'?'A LEGO.com nem válaszolt időben':e.message})}
});
kepSync();
const MENTES=path.join(db.ADAT,'mentes');
function mentes(){fs.mkdirSync(MENTES,{recursive:true});
  const fn=`kockastudio-${new Date().toISOString().slice(0,10)}.db`,veg=path.join(MENTES,fn),tmp=veg+'.tmp';
  fs.rmSync(tmp,{force:true});db.exec(`VACUUM INTO '${tmp.replace(/'/g,"''")}'`);fs.renameSync(tmp,veg); // konzisztens pillanatkép akkor is, ha épp írják az adatbázist
  fs.readdirSync(MENTES).filter(f=>f.endsWith('.db')).sort().slice(0,-14).forEach(f=>fs.unlinkSync(path.join(MENTES,f)));
  kulsoMasolat(veg,fn);return fn}
// MENTES_MASOLAT a .env-ben (pl. egy OneDrive/Google Drive mappa): ide is lekerül a napi mentés és az új képek
function kulsoMasolat(fajl,fn){const cel=String(process.env.MENTES_MASOLAT||'').trim();if(!cel)return;
  try{fs.mkdirSync(path.join(cel,'kepek'),{recursive:true});fs.copyFileSync(fajl,path.join(cel,fn));
    fs.readdirSync(cel).filter(f=>/^kockastudio-.*\.db$/.test(f)).sort().slice(0,-14).forEach(f=>fs.rmSync(path.join(cel,f),{force:true}));
    for(const f of fs.readdirSync(KEPEK)){const d=path.join(cel,'kepek',f);if(!fs.existsSync(d))fs.copyFileSync(path.join(KEPEK,f),d)}
  }catch(e){console.log('Külső mentés hiba:',e.message)}}
try{mentes()}catch(e){console.log('Automatikus mentés hiba:',e.message)}
setInterval(()=>{try{mentes()}catch{}},6*3600e3);
A.post('/mentes',kezel(()=>({fajl:mentes()})));

// ---- SEO: termék- és témaoldalak szerver oldali meta adatokkal, sitemap, robots
const he=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const alap=q=>(process.env.SITE_URL||`${q.protocol}://${q.get('host')}`).replace(/\/$/,'');
const tUrl=t=>`/termek/${t.id}-${slugol(t.slug||t.nev)}`;
const temaUrl=n=>`/tema/${slugol(n)}`;
const abs=(be,x)=>/^https?:/.test(x)?x:be+x;
const ldTag=o=>`<script type="application/ld+json">${JSON.stringify(o).replace(/</g,'\\u003c')}</script>`;
// a statikus index.html-be beírjuk az oldal saját címét, leírását és a keresőknek szánt tartalmat
function spa(r,fej,fo,status=200){
  let h=fs.readFileSync(path.join(__dirname,'public','index.html'),'utf8').replace(/<meta name="description"[^>]*>\n?/,'').replace(/<title>.*?<\/title>/,()=>fej);
  if(fo)h=h.replace('<main id="content"></main>',()=>`<main id="content">${fo}</main>`);
  r.status(status).type('html').send(h)}
app.get('/termek/:slug',(q,r,n)=>{
  const t=db.prepare('SELECT * FROM termekek WHERE id=?').get(parseInt(q.params.slug));if(!t)return n();
  const piszk=t.allapot==='piszkozat';if(piszk&&!adminE(q))return n();
  const be=alap(q),u=be+tUrl(t),cim=(t.seo_cim||t.nev)+' – KockaStudio',leir=(t.seo_leiras||t.leiras||`${t.nev} – ${t.tema} LEGO® készlet a KockaStudio webáruházban.`).replace(/\s+/g,' ').slice(0,160),
    kepek=[t.kep,...jsonLista(t.kepek)].filter(Boolean).map(x=>abs(be,x));
  const ld={'@context':'https://schema.org','@type':'Product',name:t.nev,description:(t.leiras||leir).slice(0,500),image:kepek,category:t.tema,brand:{'@type':'Brand',name:'LEGO'},
    offers:{'@type':'Offer',url:u,priceCurrency:'HUF',price:t.ar,availability:t.elfogyott?'https://schema.org/OutOfStock':'https://schema.org/InStock'}};
  // csak valódi, jóváhagyott vélemény kerülhet a strukturált adatba (a Google csillagos találathoz)
  const v=db.prepare("SELECT nev,csillag,szoveg,substr(letrehozva,1,10) datum FROM velemenyek WHERE termek_id=? AND allapot='jovahagyva' ORDER BY id DESC LIMIT 20").all(t.id);
  if(v.length){const atl=db.prepare("SELECT ROUND(AVG(csillag),1) a,COUNT(*) c FROM velemenyek WHERE termek_id=? AND allapot='jovahagyva'").get(t.id);
    ld.aggregateRating={'@type':'AggregateRating',ratingValue:atl.a,reviewCount:atl.c,bestRating:5,worstRating:1};
    ld.review=v.slice(0,10).map(x=>({'@type':'Review',author:{'@type':'Person',name:x.nev},datePublished:x.datum,reviewBody:x.szoveg,reviewRating:{'@type':'Rating',ratingValue:x.csillag,bestRating:5,worstRating:1}}))}
  const fej=`<title>${he(cim)}</title>
<meta name="description" content="${he(leir)}"><link rel="canonical" href="${he(u)}">
${piszk?'<meta name="robots" content="noindex,nofollow">':''}<meta property="og:type" content="product"><meta property="og:title" content="${he(cim)}"><meta property="og:description" content="${he(leir)}"><meta property="og:url" content="${he(u)}">${kepek[0]?`<meta property="og:image" content="${he(kepek[0])}">`:''}
${ldTag(ld)}`;
  spa(r,fej,`<noscript><h1>${he(t.cim||t.nev)}</h1>${t.also_szoveg?`<p>${he(t.also_szoveg)}</p>`:''}<p>${he(t.leiras||leir)}</p><p>${t.ar} Ft</p></noscript>`)});

// témaoldal: /tema/star-wars – saját cím, leírás, strukturált adat, termékek listája (JS nélkül is olvasható)
app.get('/tema/:slug',(q,r)=>{
  const be=alap(q),t=db.prepare('SELECT * FROM temak').all().find(x=>slugol(x.nev)==q.params.slug);
  if(!t)return spa(r,`<title>Az oldal nem található – KockaStudio</title><meta name="robots" content="noindex">`,'',404);
  const l=db.prepare('SELECT id,nev,ar,regi_ar,kep,elfogyott,slug FROM termekek WHERE tema=? AND allapot=\'publikus\' ORDER BY id DESC').all(t.nev),u=be+temaUrl(t.nev);
  const min=l.filter(x=>!x.elfogyott).reduce((a,x)=>Math.min(a,x.ar),Infinity);
  const cim=(t.seo_cim||`LEGO ${t.nev} webshop`)+' – KockaStudio';
  const leir=(t.seo_leiras||t.rovid||`Nézd meg a KockaStudio LEGO® ${t.nev} kínálatát: ${l.length} termék${isFinite(min)?`, ${min.toLocaleString('hu-HU')} Ft-tól`:''}.`).replace(/\s+/g,' ').slice(0,160);
  const kep=t.borito||t.banner||l.find(x=>x.kep)?.kep;
  const gyik=t.gyik.split('\n').map(x=>x.split('|')).filter(x=>x.length>1&&x[0].trim()).map(([k,...v])=>[k.trim(),v.join('|').trim()]);
  const ld=[{'@context':'https://schema.org','@type':'CollectionPage',name:t.seo_cim||`LEGO ${t.nev}`,description:leir,url:u,
      mainEntity:{'@type':'ItemList',numberOfItems:l.length,itemListElement:l.slice(0,50).map((x,i)=>({'@type':'ListItem',position:i+1,url:be+tUrl(x),name:x.nev}))}},
    {'@context':'https://schema.org','@type':'BreadcrumbList',itemListElement:[{'@type':'ListItem',position:1,name:'Főoldal',item:be+'/'},{'@type':'ListItem',position:2,name:t.nev,item:u}]}];
  if(gyik.length)ld.push({'@context':'https://schema.org','@type':'FAQPage',mainEntity:gyik.map(([k,v])=>({'@type':'Question',name:k,acceptedAnswer:{'@type':'Answer',text:v}}))});
  const fej=`<title>${he(cim)}</title>${t.rejtett?'<meta name="robots" content="noindex">':''}
<meta name="description" content="${he(leir)}"><link rel="canonical" href="${he(u)}">
<meta property="og:type" content="website"><meta property="og:title" content="${he(cim)}"><meta property="og:description" content="${he(leir)}"><meta property="og:url" content="${he(u)}">${kep?`<meta property="og:image" content="${he(abs(be,kep))}">`:''}
${ld.map(ldTag).join('\n')}`;
  spa(r,fej,`<noscript><h1>${he(t.nev)}</h1>${t.leiras?`<p>${he(t.leiras)}</p>`:''}<ul>${l.map(x=>`<li><a href="${he(tUrl(x))}">${he(x.nev)}</a> – ${x.ar} Ft</li>`).join('')}</ul></noscript>`)});

require('./jogi').utvonal(app);
app.get('/sitemap.xml',(q,r)=>{const be=alap(q);r.type('xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${he(be)}/</loc></url>${db.prepare('SELECT nev FROM temak t WHERE rejtett=0 AND EXISTS(SELECT 1 FROM termekek p WHERE p.tema=t.nev AND p.allapot=\'publikus\') ORDER BY sorrend,nev').all().map(t=>`<url><loc>${he(be+temaUrl(t.nev))}</loc></url>`).join('')}${db.prepare('SELECT id,nev,slug FROM termekek WHERE allapot=\'publikus\' ORDER BY id').all().map(t=>`<url><loc>${he(be+tUrl(t))}</loc></url>`).join('')}</urlset>`)});
app.get('/robots.txt',(q,r)=>r.type('text').send(`User-agent: *\nDisallow: /admin\nDisallow: /api/\nDisallow: /fizetes/\nDisallow: /hirlevel/\nSitemap: ${alap(q)}/sitemap.xml\n`));

if(!process.env.KS_TESZT)require('./jogi').importal();
M.inditas();S.inditas();
app.listen(PORT,HOST,()=>console.log(`KockaStudio fut: http://localhost:${PORT}  |  admin: http://localhost:${PORT}/admin`));
