// Nyilvános végpontok: pénztár, árazás, rendelés, online fizetés visszatérés, vélemények, hírlevél, „újra kapható” értesítő.
const crypto = require('crypto'), express = require('express');
const db = require('./db'), B = require('./beall'), M = require('./mail'), P = require('./pay'), S = require('./shop');
const he = M.he;
const egyezik = (a, b) => { const h = x => crypto.createHash('sha256').update(String(x)).digest(); return crypto.timingSafeEqual(h(a), h(b)) };
const korlat = (n, ablak = 3600e3) => { const m = new Map(); return (q, r, nx) => { const k = q.ip, t = Date.now(); const a = (m.get(k) || []).filter(x => t - x < ablak);
  if (a.length >= n) return r.status(429).json({ hiba: 'Túl sok kérés, próbáld meg később.' }); a.push(t); m.set(k, a); if (m.size > 5000) m.clear(); nx() } };
// hibás kuponpróbák korlátja (IP-nként 15 perc alatt 12), a kuponkód-találgatás ellen
const kupHiba = new Map();
const kupTilt = ip => { const t = Date.now(), l = (kupHiba.get(ip) || []).filter(x => t - x < 15 * 60e3); kupHiba.set(ip, l); return l.length >= 12 };
const kupRossz = ip => { const l = kupHiba.get(ip) || []; l.push(Date.now()); kupHiba.set(ip, l); if (kupHiba.size > 5000) kupHiba.clear() };
const KUPTOBB = 'Túl sok hibás kuponpróba, próbáld meg később.';
const ak = f => (q, r) => { try { r.json(f(q, r)) } catch (e) { r.status(400).json({ hiba: e.message }) } };
const emailOk = e => /^\S+@\S+\.\S+$/.test(e || '') && e.length <= 200;
const oldal = (cim, szoveg, gomb = '') => `<!doctype html><html lang="hu"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${he(cim)} – KockaStudio</title></head>
<body style="font-family:system-ui,sans-serif;background:#f3f4f6;margin:0;display:grid;place-items:center;min-height:100vh"><div style="background:#fff;border-radius:12px;padding:32px;max-width:460px;margin:16px;text-align:center;box-shadow:0 2px 12px #0002"><h1 style="margin-top:0">${he(cim)}</h1><p>${szoveg}</p>${gomb}<p><a href="/" style="color:#d01012;font-weight:600">← Vissza a webshopba</a></p></div></body></html>`;

module.exports = function (app, { vevoSzam }) {
  // ---- pénztár: elérhető szállítási és fizetési módok, árak
  app.get('/api/penztar', (q, r) => r.json(S.penztar()));
  app.post('/api/arazas', korlat(300), ak(q => { const b = q.body || {}, blokk = String(b.kupon || '').trim() && kupTilt(q.ip);
    const x = S.arazasKi(S.arazas({ tetelek: b.tetelek, kupon: blokk ? '' : b.kupon, szallitas: b.szallitas, fizetes: b.fizetes }));
    if (blokk) x.kuponHiba = KUPTOBB; else if (x.kuponHiba) kupRossz(q.ip);
    return x }));

  // ---- rendelés
  app.post('/api/rendelesek', korlat(30), async (q, r) => {
    let x; const alap = S.alapUrl(q);
    if (String(q.body?.kupon || '').trim() && kupTilt(q.ip)) return r.status(400).json({ hiba: KUPTOBB });
    try { x = S.rendelesFelvesz(q.body || {}, vevoSzam(q), alap) } catch (e) { if (q.body?.kupon && /kupon/i.test(e.message)) kupRossz(q.ip); return r.status(400).json({ hiba: e.message }) }
    const ki = { id: x.id, token: x.token };
    if (x.online) { try { ki.atiranyit = await S.fizetesIndit(x.id, alap) } catch (e) { console.log('Fizetés-indítási hiba (#' + x.id + '):', e.message); ki.fizeteshiba = 'Az online fizetés indítása nem sikerült. A rendelésed megvan, a fizetést a következő oldalon újra megpróbálhatod.' } }
    r.json(ki);
  });
  const rendelesToken = (q, r) => { const o = S.betolt(+q.params.id); if (!o || !o.token || !egyezik(o.token, q.query.t || '')) { r.status(404).json({ hiba: 'Nincs ilyen rendelés' }); return null } return o };
  app.get('/api/rendeles/:id', (q, r) => { const o = rendelesToken(q, r); if (!o) return;
    const f = B.fizetesek()[o.fizetes], b = B.bolt();
    r.json({ id: o.id, letrehozva: o.letrehozva, allapot: o.allapot, osszeg: o.osszeg, reszosszeg: o.reszosszeg, kedvezmeny: o.kedvezmeny, kupon_kod: o.kupon_kod, szallitas_nev: o.szallitas_nev, szallitas_dij: o.szallitas_dij, fizetes_dij: o.fizetes_dij,
      csomagpont: o.csomagpont, cim: o.cim, tetelek: o.tetelek, fizetes: o.fizetes, fizetes_nev: f?.nev || '', fizetes_allapot: o.fizetes_allapot, online: S.ONLINE.includes(o.fizetes),
      bank: o.fizetes === 'atutalas' && o.fizetes_allapot !== 'fizetve' ? { nev: b.bank_nev, szamla: b.bank_szamla, kedvezmenyezett: b.bank_kedvezmenyezett } : null, email: M.bekapcsolva() }) });
  app.post('/api/rendeles/:id/fizetes', korlat(30), async (q, r) => { const o = rendelesToken(q, r); if (!o) return;
    try { r.json({ url: await S.fizetesIndit(o.id, S.alapUrl(q)) }) } catch (e) { r.status(400).json({ hiba: e.message }) } });

  // ---- online fizetés: böngésző-visszatérés és szerver-értesítés
  const visszaOldal = (r, id, t) => r.redirect(`/#koszonjuk/${id}/${t}`);
  app.get('/fizetes/barion/vissza', async (q, r) => {
    const o = S.betolt(+q.query.rendeles); if (!o || !egyezik(o.token, q.query.t || '')) return r.redirect('/');
    try { if (o.fizetes === 'barion' && o.fizetes_azon) { const s = await P.barionAllapot(o.fizetes_azon); if (s.ok && (s.total == null || Number(s.total) === o.osszeg)) S.fizetveJelol(o.id, S.alapUrl(q)) } } catch (e) { console.log('Barion állapot-lekérdezési hiba:', e.message) }
    visszaOldal(r, o.id, o.token) });
  app.all('/fizetes/barion/callback', express.urlencoded({ extended: false }), async (q, r) => {
    const pid = String(q.query.paymentId || q.query.PaymentId || q.body?.paymentId || q.body?.PaymentId || '').trim();
    const o = pid && db.prepare("SELECT id FROM rendelesek WHERE fizetes='barion' AND fizetes_azon=?").get(pid);
    if (o) { try { const s = await P.barionAllapot(pid), rend = S.betolt(o.id); if (s.ok && (s.total == null || Number(s.total) === rend.osszeg)) S.fizetveJelol(o.id, S.alapUrl()) } catch (e) { console.log('Barion callback hiba:', e.message); return r.sendStatus(500) } }
    r.sendStatus(200) });
  const spRend = ref => { const m = String(ref || '').match(/^KS(\d+)X/); return m ? S.betolt(+m[1]) : null };
  app.get('/fizetes/simplepay/vissza', (q, r) => {
    const x = P.spBe() && P.spVissza(q.query.r, q.query.s); const o = x && spRend(x.o); if (!o) return r.redirect('/');
    if (x.e === 'SUCCESS') S.fizetveJelol(o.id, S.alapUrl(q)); visszaOldal(r, o.id, o.token) });
  app.post('/fizetes/simplepay/ipn', express.text({ type: () => true, limit: '100kb' }), (q, r) => {
    const i = P.spBe() && P.spIpn(typeof q.body === 'string' ? q.body : '', q.headers.signature); if (!i) return r.sendStatus(400);
    const o = spRend(i.o.orderRef); if (o && i.o.status === 'FINISHED') S.fizetveJelol(o.id, S.alapUrl());
    r.set('Signature', i.alairas).type('json').send(i.valasz) });

  // ---- „újra kapható” értesítő
  app.post('/api/ertesito', korlat(15), ak(q => { const b = q.body || {}, email = String(b.email || '').trim().toLowerCase();
    if (!M.bekapcsolva()) throw new Error('Az értesítés jelenleg nem érhető el');
    if (!emailOk(email)) throw new Error('Érvénytelen e-mail cím');
    const t = db.prepare('SELECT elfogyott,keszlet,allapot FROM termekek WHERE id=?').get(+b.termek_id); if (!t || t.allapot === 'piszkozat') throw new Error('Nincs ilyen termék');
    if (!t.elfogyott && (t.keszlet === null || t.keszlet > 0)) throw new Error('A termék jelenleg is rendelhető');
    db.prepare('INSERT OR IGNORE INTO ertesitok(termek_id,email) VALUES(?,?)').run(+b.termek_id, email); return { ok: 1 } }));

  // ---- vélemények
  const osszegzes = id => db.prepare("SELECT COUNT(*) db,ROUND(AVG(csillag),1) atlag FROM velemenyek WHERE termek_id=? AND allapot='jovahagyva'").get(id);
  app.get('/api/velemenyek/:id', ak(q => { const id = +q.params.id; return { ...osszegzes(id),
    lista: db.prepare("SELECT nev,csillag,szoveg,igazolt,substr(letrehozva,1,10) datum FROM velemenyek WHERE termek_id=? AND allapot='jovahagyva' ORDER BY id DESC LIMIT 100").all(id) } }));
  app.post('/api/velemenyek', korlat(6), ak(q => { const b = q.body || {};
    if (b.web) return { ok: 1 }; // rejtett „méz” mező: botoknak tettetjük a sikert
    const nev = String(b.nev || '').trim().slice(0, 60), szoveg = String(b.szoveg || '').trim().slice(0, 1500), cs = Math.round(+b.csillag), tid = +b.termek_id;
    if (!nev) throw new Error('Add meg a neved'); if (!(cs >= 1 && cs <= 5)) throw new Error('Válassz 1 és 5 közötti értékelést'); if (szoveg.length < 5) throw new Error('Írj pár szót a véleményedhez');
    const t = db.prepare('SELECT nev,allapot FROM termekek WHERE id=?').get(tid); if (!t || t.allapot === 'piszkozat') throw new Error('Nincs ilyen termék');
    const vv = vevoSzam(q), igazolt = vv && db.prepare("SELECT 1 x FROM rendelesek r JOIN rendeles_tetelek i ON i.rendeles_id=r.id WHERE r.vevo_id=? AND i.termek_id=? AND r.allapot!='törölve'").get(vv.id, tid) ? 1 : 0;
    db.prepare('INSERT INTO velemenyek(termek_id,nev,csillag,szoveg,igazolt) VALUES(?,?,?,?,?)').run(tid, nev, cs, szoveg, igazolt);
    if (M.bekapcsolva() && M.adminCim()) M.sorba('admin_velemeny', M.adminCim(), M.sablon.adminRiasztas('⭐ Új vélemény jóváhagyásra vár', `${nev} ${cs}/5 csillagot adott erre: ${t.nev}\n„${szoveg.slice(0, 300)}”`, S.alapUrl(q)));
    return { ok: 1 } }));

  // ---- hírlevél (kettős megerősítés, ha az e-mail küldés működik)
  app.post('/api/hirlevel', korlat(10), ak(q => { const b = q.body || {}, email = String(b.email || '').trim().toLowerCase();
    if (b.web) return { uzenet: 'Köszönjük!' };
    if (!emailOk(email)) throw new Error('Érvénytelen e-mail cím'); if (!b.hozzajarulas) throw new Error('A feliratkozáshoz el kell fogadnod az adatkezelési tájékoztatót');
    const van = db.prepare('SELECT * FROM hirlevel WHERE email=?').get(email), dupla = M.bekapcsolva(), token = van?.token || crypto.randomBytes(16).toString('hex');
    if (van?.allapot === 'aktiv') return { uzenet: 'Ezzel a címmel már fel vagy iratkozva. Köszönjük!' };
    if (van) db.prepare("UPDATE hirlevel SET allapot=?,hozzajarulas=?,leiratkozva='' WHERE id=?").run(dupla ? 'megerosites' : 'aktiv', dupla ? '' : new Date().toISOString(), van.id);
    else db.prepare('INSERT INTO hirlevel(email,token,allapot,hozzajarulas) VALUES(?,?,?,?)').run(email, token, dupla ? 'megerosites' : 'aktiv', dupla ? '' : new Date().toISOString());
    if (dupla) { M.sorba('hirlevel', email, M.sablon.hirlevelMegerosites(`${S.alapUrl(q)}/hirlevel/megerosit?t=${token}`)); return { uzenet: 'Küldtünk egy megerősítő levelet. Kattints a benne lévő linkre, és kész a feliratkozás.' } }
    return { uzenet: 'Köszönjük, feliratkoztál!' } }));
  app.get('/hirlevel/megerosit', (q, r) => { const h = db.prepare('SELECT id FROM hirlevel WHERE token=?').get(String(q.query.t || ''));
    if (!h) return r.status(404).send(oldal('Érvénytelen link', 'Ez a megerősítő link nem érvényes vagy lejárt.'));
    db.prepare("UPDATE hirlevel SET allapot='aktiv',hozzajarulas=CASE WHEN hozzajarulas='' THEN ? ELSE hozzajarulas END WHERE id=?").run(new Date().toISOString(), h.id);
    r.send(oldal('Feliratkozás megerősítve ✔', 'Köszönjük! Mostantól értesítünk az új termékekről és akciókról.')) });
  app.get('/hirlevel/leiratkozas', (q, r) => { const t = String(q.query.t || '');
    if (!db.prepare('SELECT 1 x FROM hirlevel WHERE token=?').get(t)) return r.status(404).send(oldal('Érvénytelen link', 'Ez a leiratkozó link nem érvényes.'));
    r.send(oldal('Leiratkozás', 'Biztosan leiratkozol a hírlevélről?', `<form method="post" action="/hirlevel/leiratkozas"><input type="hidden" name="t" value="${he(t)}"><button style="background:#d01012;color:#fff;border:0;border-radius:6px;padding:11px 20px;font:600 15px system-ui;cursor:pointer">Leiratkozom</button></form>`)) });
  app.post('/hirlevel/leiratkozas', express.urlencoded({ extended: false }), (q, r) => {
    const n = db.prepare("UPDATE hirlevel SET allapot='leiratkozott',leiratkozva=datetime('now','localtime') WHERE token=?").run(String(q.body?.t || '')).changes;
    r.send(n ? oldal('Leiratkoztál', 'Töröltünk a hírlevél-listáról, több levelet nem küldünk.') : oldal('Érvénytelen link', 'Ez a leiratkozó link nem érvényes.')) });
};
module.exports.osszegzes = id => db.prepare("SELECT COUNT(*) db,ROUND(AVG(csillag),1) atlag FROM velemenyek WHERE termek_id=? AND allapot='jovahagyva'").get(id);
