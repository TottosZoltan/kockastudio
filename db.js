const{DatabaseSync}=require('node:sqlite'),fs=require('fs'),path=require('path');
const ADAT=process.env.KS_ADAT||path.join(__dirname,'data');
fs.mkdirSync(ADAT,{recursive:true});
const db=new DatabaseSync(path.join(ADAT,'kockastudio.db'));
db.ADAT=ADAT;
db.exec('PRAGMA journal_mode = WAL');
db.transaction=f=>()=>{db.exec('BEGIN IMMEDIATE');try{const r=f();db.exec('COMMIT');return r}catch(e){db.exec('ROLLBACK');throw e}};
db.exec(`
CREATE TABLE IF NOT EXISTS termekek(id INTEGER PRIMARY KEY AUTOINCREMENT,nev TEXT NOT NULL,tema TEXT NOT NULL,ar INTEGER NOT NULL,regi_ar INTEGER NOT NULL DEFAULT 0,csoport TEXT NOT NULL DEFAULT '',kep TEXT NOT NULL DEFAULT '',elfogyott INTEGER NOT NULL DEFAULT 0,keszlet INTEGER);
CREATE TABLE IF NOT EXISTS temak(nev TEXT PRIMARY KEY,sorrend INTEGER NOT NULL DEFAULT 999);
CREATE TABLE IF NOT EXISTS slide(id INTEGER PRIMARY KEY AUTOINCREMENT,szoveg TEXT NOT NULL,link TEXT NOT NULL,sorrend INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS rendelesek(id INTEGER PRIMARY KEY AUTOINCREMENT,letrehozva TEXT NOT NULL DEFAULT (datetime('now','localtime')),nev TEXT NOT NULL,email TEXT NOT NULL,telefon TEXT NOT NULL DEFAULT '',megjegyzes TEXT NOT NULL DEFAULT '',osszeg INTEGER NOT NULL,allapot TEXT NOT NULL DEFAULT 'új');
CREATE TABLE IF NOT EXISTS rendeles_tetelek(id INTEGER PRIMARY KEY AUTOINCREMENT,rendeles_id INTEGER NOT NULL,termek_id INTEGER,nev TEXT NOT NULL,ar INTEGER NOT NULL,db INTEGER NOT NULL);
`);
// ---- migráció: új oszlopok és a képtár
const oszlop=(t,c,def)=>{if(!db.prepare(`PRAGMA table_info(${t})`).all().some(x=>x.name===c))db.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${def}`)};
[['kepek',"TEXT NOT NULL DEFAULT '[]'"],['leiras',"TEXT NOT NULL DEFAULT ''"],['seo_cim',"TEXT NOT NULL DEFAULT ''"],['seo_leiras',"TEXT NOT NULL DEFAULT ''"],['slug',"TEXT NOT NULL DEFAULT ''"],['kulcsszo',"TEXT NOT NULL DEFAULT ''"],['media',"TEXT NOT NULL DEFAULT '[]'"],['elemszam',"INTEGER NOT NULL DEFAULT 0"],['kor',"TEXT NOT NULL DEFAULT ''"],['forras',"TEXT NOT NULL DEFAULT ''"]].forEach(([c,d])=>oszlop('termekek',c,d));
[['alcim',"TEXT NOT NULL DEFAULT ''"],['gomb',"TEXT NOT NULL DEFAULT 'Megnézem'"],['hatter',"TEXT NOT NULL DEFAULT '#ffd500'"],['szin',"TEXT NOT NULL DEFAULT '#1c1c1c'"],['kep',"TEXT NOT NULL DEFAULT ''"],['sotet',"INTEGER NOT NULL DEFAULT 35"],['html',"TEXT NOT NULL DEFAULT ''"],['magassag',"INTEGER NOT NULL DEFAULT 360"],['pad',"INTEGER NOT NULL DEFAULT 32"]].forEach(([c,d])=>oszlop('slide',c,d));
db.exec(`CREATE TABLE IF NOT EXISTS kepek(id INTEGER PRIMARY KEY AUTOINCREMENT,url TEXT NOT NULL UNIQUE,nev TEXT NOT NULL DEFAULT '',alt TEXT NOT NULL DEFAULT '',meret INTEGER NOT NULL DEFAULT 0,letrehozva TEXT NOT NULL DEFAULT (datetime('now','localtime')))`);
oszlop('kepek','tipus',"TEXT NOT NULL DEFAULT 'kep'");oszlop('temak','banner',"TEXT NOT NULL DEFAULT ''");
if(!db.prepare('SELECT COUNT(*) c FROM termekek').get().c){
  const seed=JSON.parse(fs.readFileSync(path.join(__dirname,'seed.json'),'utf8'));
  db.transaction(()=>{
    const p=db.prepare('INSERT INTO termekek(nev,tema,ar,regi_ar,csoport,kep,elfogyott) VALUES(?,?,?,?,?,?,?)');
    seed.T.forEach(t=>p.run(t[0],t[1],t[2],t[3]||0,t[4]||'',t[5]||'',t[6]?1:0));
    const m=db.prepare('INSERT OR IGNORE INTO temak(nev,sorrend) VALUES(?,?)');seed.TEMAK.forEach((t,i)=>m.run(t,i));
    const s=db.prepare('INSERT INTO slide(szoveg,link,sorrend) VALUES(?,?,?)');if(!db.prepare('SELECT COUNT(*) c FROM slide').get().c)seed.SLIDE.forEach((x,i)=>s.run(x[0],x[1],i));
  })();
  console.log('Adatbázis feltöltve az alap adatokkal.');
}
db.exec(`CREATE TABLE IF NOT EXISTS vevok(id INTEGER PRIMARY KEY AUTOINCREMENT,email TEXT NOT NULL UNIQUE,nev TEXT NOT NULL,telefon TEXT NOT NULL DEFAULT '',iranyitoszam TEXT NOT NULL DEFAULT '',varos TEXT NOT NULL DEFAULT '',cim TEXT NOT NULL DEFAULT '',jelszo TEXT NOT NULL,letrehozva TEXT NOT NULL DEFAULT (datetime('now','localtime')));
CREATE TABLE IF NOT EXISTS vevo_munkamenet(token TEXT PRIMARY KEY,vevo_id INTEGER NOT NULL,lejar INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS beallitasok(kulcs TEXT PRIMARY KEY,ertek TEXT NOT NULL)`);
oszlop('rendelesek','vevo_id','INTEGER');oszlop('rendelesek','cim',"TEXT NOT NULL DEFAULT ''");

// ---- v2: fizetés, szállítás, kupon, e-mail sor, értesítő, vélemények, hírlevél, téma SEO
[['fizetes',"TEXT NOT NULL DEFAULT ''"],['fizetes_allapot',"TEXT NOT NULL DEFAULT ''"],['fizetes_azon',"TEXT NOT NULL DEFAULT ''"],['fizetve_ekkor',"TEXT NOT NULL DEFAULT ''"],
 ['szallitas',"TEXT NOT NULL DEFAULT ''"],['szallitas_nev',"TEXT NOT NULL DEFAULT ''"],['csomagpont',"TEXT NOT NULL DEFAULT ''"],
 ['reszosszeg','INTEGER NOT NULL DEFAULT 0'],['kedvezmeny','INTEGER NOT NULL DEFAULT 0'],['szallitas_dij','INTEGER NOT NULL DEFAULT 0'],['fizetes_dij','INTEGER NOT NULL DEFAULT 0'],
 ['kupon_kod',"TEXT NOT NULL DEFAULT ''"],['token',"TEXT NOT NULL DEFAULT ''"],['alap_url',"TEXT NOT NULL DEFAULT ''"]].forEach(([c,d])=>oszlop('rendelesek',c,d));
[['seo_cim',"TEXT NOT NULL DEFAULT ''"],['seo_leiras',"TEXT NOT NULL DEFAULT ''"],['leiras',"TEXT NOT NULL DEFAULT ''"]].forEach(([c,d])=>oszlop('temak',c,d));
db.exec(`
CREATE TABLE IF NOT EXISTS kuponok(id INTEGER PRIMARY KEY AUTOINCREMENT,kod TEXT NOT NULL UNIQUE COLLATE NOCASE,tipus TEXT NOT NULL DEFAULT 'szazalek',ertek INTEGER NOT NULL,min_osszeg INTEGER NOT NULL DEFAULT 0,lejar TEXT NOT NULL DEFAULT '',max_db INTEGER NOT NULL DEFAULT 0,felhasznalva INTEGER NOT NULL DEFAULT 0,akcios_is INTEGER NOT NULL DEFAULT 1,aktiv INTEGER NOT NULL DEFAULT 1,megjegyzes TEXT NOT NULL DEFAULT '',letrehozva TEXT NOT NULL DEFAULT (datetime('now','localtime')));
CREATE TABLE IF NOT EXISTS email_sor(id INTEGER PRIMARY KEY AUTOINCREMENT,tipus TEXT NOT NULL DEFAULT '',cimzett TEXT NOT NULL,targy TEXT NOT NULL,html TEXT NOT NULL,szoveg TEXT NOT NULL DEFAULT '',allapot TEXT NOT NULL DEFAULT 'varakozik',probalkozas INTEGER NOT NULL DEFAULT 0,hiba TEXT NOT NULL DEFAULT '',kovetkezo INTEGER NOT NULL DEFAULT 0,letrehozva TEXT NOT NULL DEFAULT (datetime('now','localtime')),elkuldve TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS email_sor_allapot ON email_sor(allapot,kovetkezo);
CREATE TABLE IF NOT EXISTS ertesitok(id INTEGER PRIMARY KEY AUTOINCREMENT,termek_id INTEGER NOT NULL,email TEXT NOT NULL,letrehozva TEXT NOT NULL DEFAULT (datetime('now','localtime')),UNIQUE(termek_id,email));
CREATE TABLE IF NOT EXISTS velemenyek(id INTEGER PRIMARY KEY AUTOINCREMENT,termek_id INTEGER NOT NULL,nev TEXT NOT NULL,csillag INTEGER NOT NULL,szoveg TEXT NOT NULL DEFAULT '',allapot TEXT NOT NULL DEFAULT 'uj',igazolt INTEGER NOT NULL DEFAULT 0,letrehozva TEXT NOT NULL DEFAULT (datetime('now','localtime')));
CREATE INDEX IF NOT EXISTS velemenyek_termek ON velemenyek(termek_id,allapot);
CREATE TABLE IF NOT EXISTS hirlevel(id INTEGER PRIMARY KEY AUTOINCREMENT,email TEXT NOT NULL UNIQUE,token TEXT NOT NULL,allapot TEXT NOT NULL DEFAULT 'aktiv',hozzajarulas TEXT NOT NULL DEFAULT '',leiratkozva TEXT NOT NULL DEFAULT '',letrehozva TEXT NOT NULL DEFAULT (datetime('now','localtime')));
`);
// ha a készlet elfogy (0), a termék magától „Elfogyott” lesz, bárhonnan módosul
db.exec(`UPDATE termekek SET elfogyott=1 WHERE keszlet<=0;
CREATE TRIGGER IF NOT EXISTS keszlet_uj AFTER INSERT ON termekek WHEN NEW.keszlet<=0 BEGIN UPDATE termekek SET elfogyott=1 WHERE id=NEW.id; END;
CREATE TRIGGER IF NOT EXISTS keszlet_mod AFTER UPDATE ON termekek WHEN NEW.keszlet<=0 AND NEW.elfogyott=0 BEGIN UPDATE termekek SET elfogyott=1 WHERE id=NEW.id; END;`);
db.exec(`CREATE TABLE IF NOT EXISTS vevo_kedvencek(vevo_id INTEGER NOT NULL,termek_id INTEGER NOT NULL,letrehozva TEXT NOT NULL DEFAULT (datetime('now','localtime')),PRIMARY KEY(vevo_id,termek_id))`);
oszlop('slide','mozgas',"TEXT NOT NULL DEFAULT 'kozelit'");
// téma-részletek
if(!db.prepare('PRAGMA table_info(temak)').all().some(x=>x.name==='fooldal')){oszlop('temak','fooldal','INTEGER NOT NULL DEFAULT 0');
  db.exec("UPDATE temak SET fooldal=1 WHERE nev IN ('Star Wars','Speed Champions','City','Botanicals','Minecraft')")}
oszlop('temak','rejtett','INTEGER NOT NULL DEFAULT 0');
['borito','cim','rovid','also_szoveg','gyik','szin'].forEach(c=>oszlop('temak',c,"TEXT NOT NULL DEFAULT ''"));
oszlop('slide','magassag_m','INTEGER NOT NULL DEFAULT 220');
// ---- v28: piszkozat állapot + gyakori lekérdezések indexei
oszlop('termekek','allapot',"TEXT NOT NULL DEFAULT 'publikus'");
db.exec('CREATE INDEX IF NOT EXISTS termekek_tema ON termekek(tema);CREATE INDEX IF NOT EXISTS tetel_rendeles ON rendeles_tetelek(rendeles_id);CREATE INDEX IF NOT EXISTS tetel_termek ON rendeles_tetelek(termek_id);CREATE INDEX IF NOT EXISTS rendeles_vevo ON rendelesek(vevo_id)');
module.exports=db;
