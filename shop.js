// Rendelés-logika: árazás (kupon, szállítás, fizetési díj), rendelés felvétele, állapotváltás, fizetés visszaigazolása, karbantartás.
const crypto = require('crypto'), db = require('./db'), B = require('./beall'), M = require('./mail'), P = require('./pay');
const ALLAPOTOK = ['új', 'feldolgozás alatt', 'teljesítve', 'törölve'];
const ONLINE = ['barion', 'simplepay'];
const slugol = n => String(n || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[®™©]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 70) || 'termek';
const tUrl = t => `/termek/${t.id}-${slugol(t.slug || t.nev)}`;
const ma = () => new Date().toLocaleDateString('sv', { timeZone: 'Europe/Budapest' });

// ---- az oldal alap-URL-je (levelekben a linkekhez, a böngésző nélkül futó folyamatokhoz is)
function alapUrl(q) {
  if (process.env.SITE_URL) return process.env.SITE_URL.replace(/\/$/, '');
  if (q?.get) { const u = `${q.protocol}://${q.get('host')}`; if (B.nyers('alap_url') !== u) B.ment('alap_url', u); return u }
  return B.nyers('alap_url') || 'http://localhost:' + (process.env.PORT || 3000);
}

// ---- elérhető módok
const fizetesLista = () => {
  const f = B.fizetesek(), b = B.bolt();
  return Object.entries(f).filter(([k, v]) => v.aktiv && (k !== 'barion' || P.barionBe()) && (k !== 'simplepay' || P.spBe()) && (k !== 'atutalas' || b.bank_szamla))
    .map(([k, v]) => ({ kulcs: k, nev: v.nev, dij: v.dij, szallitas: B.FIZ_SZALL[k] }));
};
const szallitasLista = () => B.szallitasok().filter(x => x.aktiv);
function penztar() {
  return { szallitas: szallitasLista().map(({ kulcs, nev, tipus, szolgaltato, dij, ingyenes_felett }) => ({ kulcs, nev, tipus, szolgaltato, dij, ingyenes_felett })), fizetes: fizetesLista(),
    packeta_kulcs: (process.env.PACKETA_API_KEY || '').trim(), email: M.bekapcsolva() };
}

// ---- kupon
function kuponEll(kod, sorok, resz) {
  const k = db.prepare('SELECT * FROM kuponok WHERE kod=? AND aktiv=1').get(String(kod).trim());
  if (!k) throw new Error('Ismeretlen vagy inaktív kuponkód');
  if (k.lejar && ma() > k.lejar) throw new Error('Ez a kupon lejárt');
  if (k.max_db && k.felhasznalva >= k.max_db) throw new Error('Ez a kupon már elfogyott');
  const alap = sorok.filter(s => k.akcios_is || !(s.p.regi_ar > s.p.ar)).reduce((a, s) => a + s.p.ar * s.n, 0);
  if (!alap) throw new Error('A kupon a kosárban lévő termékekre nem érvényes');
  if (k.min_osszeg && resz < k.min_osszeg) throw new Error(`A kupon ${k.min_osszeg.toLocaleString('hu-HU')} Ft feletti kosárértéknél használható`);
  const kedv = k.tipus === 'fix' ? Math.min(k.ertek, alap) : Math.min(alap, Math.round(alap * k.ertek / 100));
  return [kedv, k];
}

// ---- árazás: ugyanezt használja a kosár előnézete és a rendelés is, így a kettő nem térhet el
function arazas({ tetelek, kupon, szallitas, fizetes, szigoru }) {
  if (!Array.isArray(tetelek) || !tetelek.length || tetelek.length > 50) throw new Error('A kosár üres');
  const m = new Map(); for (const t of tetelek) { const n = Math.floor(+t.db); if (!(n > 0 && n <= 99)) throw new Error('Hibás mennyiség'); m.set(+t.id, (m.get(+t.id) || 0) + n) }
  let resz = 0; const sorok = [];
  for (const [tid, n] of m) {
    const p = db.prepare('SELECT * FROM termekek WHERE id=?').get(tid);
    if (!p || p.allapot === 'piszkozat' || p.elfogyott || (p.keszlet !== null && p.keszlet < n)) throw new Error('Nem rendelhető: ' + (p ? p.nev : 'ismeretlen termék') + (p && !p.elfogyott && p.keszlet !== null && p.keszlet > 0 ? ` (legfeljebb ${p.keszlet} db érhető el)` : ''));
    resz += p.ar * n; sorok.push({ p, n });
  }
  let kedv = 0, kuponRow = null, kuponHiba = '';
  if (String(kupon || '').trim()) { try { [kedv, kuponRow] = kuponEll(kupon, sorok, resz) } catch (e) { if (szigoru) throw e; kuponHiba = e.message } }
  let sz = null, szDij = 0;
  if (szallitas) { sz = szallitasLista().find(x => x.kulcs === szallitas); if (!sz) throw new Error('A választott szállítási mód nem érhető el');
    szDij = sz.ingyenes_felett > 0 && resz - kedv >= sz.ingyenes_felett ? 0 : sz.dij }
  else if (szigoru) throw new Error('Válassz szállítási módot');
  let fz = null, fzDij = 0;
  if (fizetes) { fz = fizetesLista().find(x => x.kulcs === fizetes); if (!fz) throw new Error('A választott fizetési mód nem érhető el');
    if (sz && !fz.szallitas.includes(sz.tipus)) throw new Error('A választott fizetési mód ehhez a szállítási módhoz nem érhető el'); fzDij = fz.dij }
  else if (szigoru) throw new Error('Válassz fizetési módot');
  return { sorok, reszosszeg: resz, kedvezmeny: kedv, kuponRow, kuponHiba, sz, szallitas_dij: szDij, fz, fizetes_dij: fzDij, vegosszeg: resz - kedv + szDij + fzDij };
}
const arazasKi = a => ({ reszosszeg: a.reszosszeg, kedvezmeny: a.kedvezmeny, kuponHiba: a.kuponHiba, kupon: a.kuponRow?.kod || '', szallitas_dij: a.szallitas_dij, fizetes_dij: a.fizetes_dij, vegosszeg: a.vegosszeg,
  ingyenes_szallitas: !!(a.sz && a.sz.dij > 0 && a.szallitas_dij === 0) });

// ---- betöltés
const betolt = id => { const r = db.prepare('SELECT * FROM rendelesek WHERE id=?').get(id); if (!r) return null;
  r.tetelek = db.prepare('SELECT nev,ar,db FROM rendeles_tetelek WHERE rendeles_id=?').all(id); return r };
const mailRendelesHez = (r, alap) => { const m = M.sablon; if (!M.bekapcsolva()) return;
  if (B.email().admin_ertesito) M.sorba('admin_rendeles', M.adminCim(), m.rendelesAdmin(r, alap));
  if (B.email().vevo_visszaigazolas && !ONLINE.includes(r.fizetes)) M.sorba('rendeles_vevo', r.email, m.rendelesVevo(r, alap)) };

// ---- rendelés felvétele
function rendelesFelvesz(b, vevo, alap) {
  const nev = String(b.nev || '').trim(), email = String(b.email || '').trim();
  if (!nev || !/^\S+@\S+\.\S+$/.test(email) || email.length > 200) throw new Error('Hiányzó vagy hibás adatok (név, e-mail)');
  if (!b.aszf) throw new Error('A rendeléshez el kell fogadnod az ÁSZF-et és az adatkezelési tájékoztatót');
  const token = crypto.randomBytes(16).toString('hex');
  const id = db.transaction(() => {
    const a = arazas({ tetelek: b.tetelek, kupon: b.kupon, szallitas: b.szallitas, fizetes: b.fizetes, szigoru: true });
    const cim = String(b.cim || '').trim().slice(0, 300), pont = String(b.csomagpont || '').trim().slice(0, 300);
    if (a.sz.tipus === 'pont' && pont.length < 3) throw new Error('Válaszd ki az átvételi pontot (vagy írd be kézzel a nevét és címét)');
    if (a.sz.tipus === 'haz' && cim.length < 8) throw new Error('Házhozszállításhoz add meg a teljes szállítási címet');
    const fizAll = ONLINE.includes(a.fz.kulcs) || a.fz.kulcs === 'atutalas' ? 'fizetetlen' : '';
    const o = db.prepare(`INSERT INTO rendelesek(nev,email,telefon,megjegyzes,osszeg,vevo_id,cim,fizetes,fizetes_allapot,szallitas,szallitas_nev,csomagpont,reszosszeg,kedvezmeny,szallitas_dij,fizetes_dij,kupon_kod,token,alap_url)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(nev.slice(0, 200), email, String(b.telefon || '').slice(0, 50), String(b.megjegyzes || '').slice(0, 1000), a.vegosszeg, vevo ? vevo.id : null, cim,
      a.fz.kulcs, fizAll, a.sz.kulcs, a.sz.nev, a.sz.tipus === 'pont' ? pont : '', a.reszosszeg, a.kedvezmeny, a.szallitas_dij, a.fizetes_dij, a.kuponRow?.kod || '', token, alap);
    for (const { p, n } of a.sorok) {
      db.prepare('INSERT INTO rendeles_tetelek(rendeles_id,termek_id,nev,ar,db) VALUES(?,?,?,?,?)').run(o.lastInsertRowid, p.id, p.nev, p.ar, n);
      if (p.keszlet !== null) db.prepare('UPDATE termekek SET keszlet=keszlet-?,elfogyott=(keszlet-?<=0) WHERE id=?').run(n, n, p.id);
    }
    if (a.kuponRow && !db.prepare('UPDATE kuponok SET felhasznalva=felhasznalva+1 WHERE id=? AND (max_db=0 OR felhasznalva<max_db)').run(a.kuponRow.id).changes) throw new Error('Ez a kupon már elfogyott');
    return o.lastInsertRowid;
  })();
  const r = betolt(id); mailRendelesHez(r, alap); return { id, token, online: ONLINE.includes(r.fizetes) };
}

// ---- online fizetés indítása / újraindítása
async function fizetesIndit(id, alap) {
  const r = betolt(id); if (!r) throw new Error('Nincs ilyen rendelés');
  if (!ONLINE.includes(r.fizetes)) throw new Error('Ehhez a rendeléshez nem online fizetés tartozik');
  if (r.fizetes_allapot === 'fizetve') throw new Error('Ez a rendelés már ki van fizetve');
  if (r.allapot === 'törölve') throw new Error('A rendelés le lett mondva');
  const x = r.fizetes === 'barion' ? await P.barionStart(r, alap) : await P.spStart(r, alap, `KS${id}X${Date.now().toString(36)}`);
  db.prepare('UPDATE rendelesek SET fizetes_azon=? WHERE id=?').run(x.azon, id); return x.url;
}
// a fizetés beérkezett: egyszer fut le, akárhányszor is hívja a callback / visszatérés / IPN
function fizetveJelol(id, alap, ertesit = true) {
  const r = betolt(id); if (!r || r.fizetes_allapot === 'fizetve') return false;
  db.prepare("UPDATE rendelesek SET fizetes_allapot='fizetve',fizetve_ekkor=datetime('now','localtime') WHERE id=?").run(id);
  const u = betolt(id), m = M.sablon;
  if (M.bekapcsolva()) {
    if (u.allapot === 'törölve') M.sorba('admin_riasztas', M.adminCim(), m.adminRiasztas(`⚠️ Fizetés érkezett LEMONDOTT rendelésre: #${id}`, `A(z) #${id} rendelés (${u.nev}, ${u.osszeg} Ft) már le volt mondva, mégis megérkezett rá a fizetés. Vissza kell utalni, vagy újra kell indítani a rendelést.`, alap));
    else {
      if (ONLINE.includes(u.fizetes)) { if (B.email().vevo_visszaigazolas) M.sorba('rendeles_vevo', u.email, m.rendelesVevo(u, alap)); if (B.email().admin_ertesito) M.sorba('admin_riasztas', M.adminCim(), m.adminRiasztas(`💳 Kifizetve: #${id} (${u.osszeg} Ft)`, `A(z) #${id} rendelést (${u.nev}) kifizették online.`, alap)) }
      else if (ertesit && B.email().statusz) M.sorba('fizetes_vevo', u.email, m.fizetesMegjott(u, alap));
    }
  }
  return true;
}
function kezzelFizetve(id, alap) { const r = betolt(id); if (!r) throw new Error('Nincs ilyen rendelés'); if (r.fizetes_allapot === 'fizetve') return; fizetveJelol(id, alap, true) }

// ---- állapotváltás (készlet és kupon visszaírása, értesítő levél)
function statuszValtas(id, uj, alap, ok) {
  if (!ALLAPOTOK.includes(uj)) throw new Error('Ismeretlen állapot');
  const o = db.prepare('SELECT allapot,kupon_kod FROM rendelesek WHERE id=?').get(id); if (!o) throw new Error('Nincs ilyen rendelés');
  if (o.allapot === 'törölve' && uj !== 'törölve') throw new Error('Törölt rendelést nem lehet visszaállítani');
  if (o.allapot === uj) return;
  db.transaction(() => {
    if (uj === 'törölve') {
      for (const t of db.prepare('SELECT termek_id,db FROM rendeles_tetelek WHERE rendeles_id=?').all(id))
        db.prepare('UPDATE termekek SET keszlet=keszlet+?,elfogyott=0 WHERE id=? AND keszlet IS NOT NULL').run(t.db, t.termek_id);
      if (o.kupon_kod) db.prepare('UPDATE kuponok SET felhasznalva=MAX(0,felhasznalva-1) WHERE kod=?').run(o.kupon_kod);
    }
    db.prepare('UPDATE rendelesek SET allapot=? WHERE id=?').run(uj, id);
  })();
  if (B.email().statusz && M.bekapcsolva()) { const r = betolt(id), l = M.sablon.statusz(r, uj, alap, ok); if (l) M.sorba('statusz', r.email, l) }
}

// ---- karbantartás: lejárt, kifizetetlen online rendelések lemondása; „újra kapható” értesítők kiküldése
async function karbantartas() {
  const alap = alapUrl();
  try {
    const perc = B.rendeles().fizetetlen_lemondas_perc;
    const l = db.prepare(`SELECT id,fizetes,fizetes_azon FROM rendelesek WHERE fizetes IN ('barion','simplepay') AND fizetes_allapot='fizetetlen' AND allapot='új' AND letrehozva<datetime('now','localtime',?)`).all(`-${perc} minutes`);
    for (const r of l) {
      let kifizetve = false;
      try { if (r.fizetes_azon) kifizetve = r.fizetes === 'barion' ? (P.barionBe() && (await P.barionAllapot(r.fizetes_azon)).ok) : (P.spBe() && (await P.spAllapot(r.fizetes_azon)).ok) }
      catch (e) { console.log('Fizetés-ellenőrzési hiba (#' + r.id + '), a lemondás kimarad:', e.message); continue }
      if (kifizetve) fizetveJelol(r.id, alap); else statuszValtas(r.id, 'törölve', alap, 'A rendelésedre nem érkezett meg az online fizetés a megadott időn belül, ezért lemondtuk. Ha még szeretnéd megvenni, add le újra a rendelést.');
    }
  } catch (e) { console.log('Karbantartási hiba:', e.message) }
  try { ujraKaphatoKikuldes(alap) } catch (e) { console.log('Értesítő hiba:', e.message) }
}
function ujraKaphatoKikuldes(alap) {
  db.prepare('DELETE FROM ertesitok WHERE termek_id NOT IN (SELECT id FROM termekek)').run();
  if (!M.bekapcsolva()) return;
  const l = db.prepare('SELECT e.id eid,e.email,t.* FROM ertesitok e JOIN termekek t ON t.id=e.termek_id WHERE t.elfogyott=0 AND t.allapot=\'publikus\' AND (t.keszlet IS NULL OR t.keszlet>0)').all();
  for (const x of l) { M.sorba('ujra_kaphato', x.email, M.sablon.ujraKaphato(x, alap + tUrl(x))); db.prepare('DELETE FROM ertesitok WHERE id=?').run(x.eid) }
}
function inditas() { setTimeout(karbantartas, 5000).unref(); setInterval(karbantartas, 60000).unref() }

module.exports = { ALLAPOTOK, ONLINE, slugol, tUrl, ma, alapUrl, penztar, arazas, arazasKi, betolt, rendelesFelvesz, fizetesIndit, fizetveJelol, kezzelFizetve, statuszValtas, karbantartas, ujraKaphatoKikuldes, inditas, kuponEll, fizetesLista, szallitasLista };
