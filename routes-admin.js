// Admin végpontok (e-mail, kuponok, vélemények, hírlevél, beállítások, exportok, nyomtatás, statisztika)
const db = require('./db'), B = require('./beall'), M = require('./mail'), S = require('./shop');
const he = M.he, ft = M.ft;
const kezel = f => (q, r) => { try { r.json(f(q)) } catch (e) { r.status(400).json({ hiba: e.message }) } };
const datum = v => /^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v : '';
// CSV: pontosvessző + BOM (a magyar Excel így nyitja jól), a képletnek látszó szöveg elé aposztróf kerül (CSV-injection ellen)
const cella = v => { if (v == null) return '""'; if (typeof v === 'number') return String(v); let s = String(v); if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+([.,]\d+)?$/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"' };
const csv = (r, nev, fejlec, sorok) => { r.setHeader('Content-Type', 'text/csv; charset=utf-8'); r.setHeader('Content-Disposition', `attachment; filename="${nev}"`); r.send('﻿' + [fejlec, ...sorok].map(x => x.map(cella).join(';')).join('\r\n')) };
const FIZALL = { '': '', fizetetlen: 'fizetésre vár', fizetve: 'fizetve' };

module.exports = function (A) {
  // ---- beállítások
  A.get('/beallitasok', kezel(() => ({ bolt: B.bolt(), szallitas: B.szallitasok(), fizetes: B.fizetesek(), email: B.email(), rendeles: B.rendeles(), fiz_szall: B.FIZ_SZALL,
    kornyezet: { barion: { be: !!(process.env.BARION_POSKEY && process.env.BARION_PAYEE), prod: process.env.BARION_ENV === 'prod' }, simplepay: { be: !!(process.env.SIMPLEPAY_MERCHANT && process.env.SIMPLEPAY_SECRET), live: process.env.SIMPLEPAY_ENV === 'live' },
      packeta: !!(process.env.PACKETA_API_KEY || '').trim(), site_url: process.env.SITE_URL || '', alap_url: B.nyers('alap_url') || '' } })));
  A.put('/beallitasok', kezel(q => { const b = q.body || {};
    if (b.bolt) B.mentBolt(b.bolt); if (b.szallitas) B.mentSzallitas(b.szallitas); if (b.fizetes) B.mentFizetes(b.fizetes); if (b.email) B.mentEmail(b.email); if (b.rendeles) B.mentRendeles(b.rendeles); return { ok: 1 } }));

  // ---- e-mail állapot, sor, teszt
  A.get('/email', kezel(() => ({ allapot: M.allapot(), sor: db.prepare('SELECT id,tipus,cimzett,targy,allapot,probalkozas,hiba,letrehozva,elkuldve FROM email_sor ORDER BY id DESC LIMIT 60').all() })));
  A.post('/email/teszt', async (q, r) => { try { await M.teszt(String(q.body?.cimzett || '').trim()); r.json({ ok: 1 }) } catch (e) { r.status(400).json({ hiba: e.message }) } });
  A.post('/email/:id/ujra', kezel(q => { db.prepare("UPDATE email_sor SET allapot='varakozik',probalkozas=0,kovetkezo=0,hiba='' WHERE id=?").run(+q.params.id); setImmediate(M.feldolgoz); return { ok: 1 } }));
  A.delete('/email/:id', kezel(q => { db.prepare('DELETE FROM email_sor WHERE id=?').run(+q.params.id); return { ok: 1 } }));

  // ---- rendelések: állapot, fizetés, export, nyomtatás
  A.put('/rendelesek/:id', kezel(q => { S.statuszValtas(+q.params.id, String(q.body?.allapot || ''), S.alapUrl(q)); return { ok: 1 } }));
  A.put('/rendelesek/:id/fizetve', kezel(q => { S.kezzelFizetve(+q.params.id, S.alapUrl(q)); return { ok: 1 } }));
  const rendelesekSzurve = q => { const tol = datum(q.query.tol), ig = datum(q.query.ig), torolt = q.query.torolt === '1';
    const l = db.prepare('SELECT * FROM rendelesek ORDER BY id').all().filter(r => (!tol || r.letrehozva.slice(0, 10) >= tol) && (!ig || r.letrehozva.slice(0, 10) <= ig) && (torolt || r.allapot !== 'törölve'));
    const t = db.prepare('SELECT nev,ar,db FROM rendeles_tetelek WHERE rendeles_id=?'); l.forEach(r => r.tetelek = t.all(r.id)); return l };
  A.get('/rendelesek.csv', (q, r) => { try { const l = rendelesekSzurve(q), nev = `${q.query.tipus === 'tetel' ? 'tetelek' : 'rendelesek'}-${S.ma()}.csv`;
    if (q.query.tipus === 'tetel') return csv(r, nev, ['Rendelés', 'Dátum', 'Név', 'Termék', 'Egységár (Ft)', 'Db', 'Sor összege (Ft)', 'Állapot'], l.flatMap(o => o.tetelek.map(t => [o.id, o.letrehozva, o.nev, t.nev, t.ar, t.db, t.ar * t.db, o.allapot])));
    csv(r, nev, ['Rendelés', 'Dátum', 'Név', 'E-mail', 'Telefon', 'Szállítási mód', 'Átvételi pont', 'Cím', 'Fizetési mód', 'Fizetés állapota', 'Fizetve', 'Termékek', 'Részösszeg (Ft)', 'Kedvezmény (Ft)', 'Kupon', 'Szállítási díj (Ft)', 'Utánvétdíj (Ft)', 'Végösszeg (Ft)', 'Állapot', 'Megjegyzés'],
      l.map(o => [o.id, o.letrehozva, o.nev, o.email, o.telefon, o.szallitas_nev, o.csomagpont, o.cim, B.fizetesek()[o.fizetes]?.nev || o.fizetes, FIZALL[o.fizetes_allapot] ?? o.fizetes_allapot, o.fizetve_ekkor, o.tetelek.map(t => t.nev + ' x' + t.db).join(' | '), o.reszosszeg || o.osszeg, o.kedvezmeny, o.kupon_kod, o.szallitas_dij, o.fizetes_dij, o.osszeg, o.allapot, o.megjegyzes])) } catch (e) { r.status(400).json({ hiba: e.message }) } });

  A.get('/nyomtat', (q, r) => {
    const ids = String(q.query.ids || '').split(',').map(Number).filter(Boolean).slice(0, 100), cimke = q.query.tip === 'cimke', b = B.bolt();
    const lista = ids.map(S.betolt).filter(Boolean); if (!lista.length) return r.status(404).send('Nincs ilyen rendelés');
    const kuldo = [b.nev, b.cim, b.telefon].filter(Boolean).map(he).join(' · ');
    const fizNev = o => B.fizetesek()[o.fizetes]?.nev || '';
    const utanvet = o => o.fizetes === 'utanvet' || o.fizetes === 'atvetelkor' ? o.osszeg : 0;
    const lap = o => cimke
      ? `<section class="cimke"><div class="kuldo">Feladó: ${kuldo}</div><div class="cimzett"><small>Címzett</small><b>${he(o.nev)}</b>${o.telefon ? `<div>📞 ${he(o.telefon)}</div>` : ''}${o.csomagpont ? `<div class="pont"><small>${he(o.szallitas_nev)}</small>${he(o.csomagpont)}</div>` : ''}${o.cim ? `<div>${he(o.cim)}</div>` : ''}${!o.csomagpont && !o.cim ? `<div>${he(o.szallitas_nev || 'Személyes átvétel')}</div>` : ''}</div>
          <div class="also"><span>Rendelés #${o.id}</span>${o.fizetes === 'utanvet' ? `<span class="uv">UTÁNVÉT: ${ft(o.osszeg)}</span>` : ''}</div>${o.megjegyzes ? `<div class="jegyz">${he(o.megjegyzes)}</div>` : ''}</section>`
      : `<section class="level"><header><div><h1>Szállítólevél</h1><div>Rendelés #${o.id} · ${he(o.letrehozva.slice(0, 16))}</div></div><div class="k">${kuldo}</div></header>
          <div class="ketto"><div><small>Címzett</small><b>${he(o.nev)}</b><br>${he(o.email)}${o.telefon ? '<br>' + he(o.telefon) : ''}</div><div><small>Átvétel / szállítás</small><b>${he(o.szallitas_nev || '–')}</b>${o.csomagpont ? '<br>' + he(o.csomagpont) : ''}${o.cim ? '<br>' + he(o.cim) : ''}</div></div>
          <table><thead><tr><th>Termék</th><th class="j">Egységár</th><th class="j">Db</th><th class="j">Összesen</th></tr></thead><tbody>${o.tetelek.map(t => `<tr><td>${he(t.nev)}</td><td class="j">${ft(t.ar)}</td><td class="j">${t.db}</td><td class="j">${ft(t.ar * t.db)}</td></tr>`).join('')}</tbody>
          <tfoot>${o.kedvezmeny ? `<tr><td colspan="3" class="j">Kedvezmény${o.kupon_kod ? ' (' + he(o.kupon_kod) + ')' : ''}</td><td class="j">−${ft(o.kedvezmeny)}</td></tr>` : ''}${o.szallitas_dij ? `<tr><td colspan="3" class="j">Szállítási díj</td><td class="j">${ft(o.szallitas_dij)}</td></tr>` : ''}${o.fizetes_dij ? `<tr><td colspan="3" class="j">Utánvétdíj</td><td class="j">${ft(o.fizetes_dij)}</td></tr>` : ''}<tr class="v"><td colspan="3" class="j">Fizetendő</td><td class="j">${ft(o.osszeg)}</td></tr></tfoot></table>
          <p>Fizetési mód: <b>${he(fizNev(o))}</b>${o.fizetes_allapot === 'fizetve' ? ' – <b>kifizetve</b>' : utanvet(o) ? ` – átvételkor fizetendő: <b>${ft(utanvet(o))}</b>` : ''}</p>${o.megjegyzes ? `<p class="jegyz">Megjegyzés: ${he(o.megjegyzes)}</p>` : ''}<footer>Köszönjük a vásárlást! ${he(b.cegadat)}</footer></section>`;
    r.type('html').send(`<!doctype html><html lang="hu"><head><meta charset="utf-8"><title>${cimke ? 'Címke' : 'Szállítólevél'}</title><style>
body{font:14px/1.45 system-ui,Arial,sans-serif;margin:0;color:#000}small{display:block;color:#555;font-size:11px;text-transform:uppercase;letter-spacing:.04em}
.bar{position:sticky;top:0;background:#222;color:#fff;padding:8px 14px;display:flex;gap:12px;align-items:center}.bar button{padding:6px 14px;font:inherit;cursor:pointer}
.level{padding:14mm 12mm;page-break-after:always;max-width:190mm;margin:auto}.level header{display:flex;justify-content:space-between;gap:20px;border-bottom:3px solid #000;padding-bottom:8px;margin-bottom:14px}.level h1{margin:0;font-size:24px}.k{text-align:right;font-size:12px}
.ketto{display:grid;grid-template-columns:1fr 1fr;gap:20px;margin-bottom:14px}table{width:100%;border-collapse:collapse}th{text-align:left;border-bottom:2px solid #000;padding:6px 4px;font-size:12px}td{border-bottom:1px solid #ccc;padding:6px 4px}.j{text-align:right;white-space:nowrap}tfoot td{border:0}tfoot .v td{border-top:2px solid #000;font-weight:700;font-size:16px}.jegyz{background:#eee;padding:6px 10px}footer{margin-top:20px;font-size:11px;color:#555}
.cimke{width:100mm;height:148mm;box-sizing:border-box;padding:6mm;page-break-after:always;border:1px dashed #999;margin:6px auto;display:flex;flex-direction:column;overflow:hidden}.kuldo{font-size:11px;border-bottom:1px solid #000;padding-bottom:4px}
.cimzett{flex:1;padding-top:6mm;font-size:17px;line-height:1.35}.cimzett b{display:block;font-size:24px;margin-bottom:4px}.pont{border:2px solid #000;padding:6px 8px;margin:6px 0;font-weight:700}.also{display:flex;justify-content:space-between;align-items:center;font-size:18px;font-weight:700;border-top:2px solid #000;padding-top:6px}.uv{background:#000;color:#fff;padding:4px 8px}
@page{size:${cimke ? '100mm 150mm' : 'A4'};margin:${cimke ? '0' : '0'}}@media print{.bar{display:none}.cimke{border:0;margin:0}}</style></head><body>
<div class="bar"><b>${lista.length} ${cimke ? 'címke' : 'szállítólevél'}</b><button onclick="print()">🖨 Nyomtatás</button></div>${lista.map(lap).join('')}<script>addEventListener('load',()=>setTimeout(()=>print(),400))</script></body></html>`) });

  // ---- kuponok
  const kupon = b => { const kod = String(b.kod || '').trim().toUpperCase(), tipus = b.tipus === 'fix' ? 'fix' : 'szazalek', ertek = Math.round(+b.ertek);
    if (!/^[A-Z0-9_-]{3,30}$/.test(kod)) throw new Error('A kód 3–30 karakter: betű, szám, kötőjel vagy aláhúzás');
    if (tipus === 'szazalek' && !(ertek >= 1 && ertek <= 100)) throw new Error('A százalék 1 és 100 között lehet'); if (tipus === 'fix' && !(ertek >= 1)) throw new Error('A kedvezmény összege legalább 1 Ft');
    const lejar = String(b.lejar || '').trim(); if (lejar && !datum(lejar)) throw new Error('A lejárati dátum formátuma: ÉÉÉÉ-HH-NN');
    return [kod, tipus, ertek, Math.max(0, Math.round(+b.min_osszeg) || 0), lejar, Math.max(0, Math.round(+b.max_db) || 0), b.akcios_is === false || b.akcios_is === 0 ? 0 : 1, b.aktiv === false || b.aktiv === 0 ? 0 : 1, String(b.megjegyzes || '').slice(0, 200)] };
  const KOSZL = 'kod,tipus,ertek,min_osszeg,lejar,max_db,akcios_is,aktiv,megjegyzes';
  A.get('/kuponok', kezel(() => db.prepare('SELECT * FROM kuponok ORDER BY id DESC').all()));
  A.post('/kuponok', kezel(q => { try { return { id: db.prepare(`INSERT INTO kuponok(${KOSZL}) VALUES(?,?,?,?,?,?,?,?,?)`).run(...kupon(q.body || {})).lastInsertRowid } } catch (e) { throw new Error(/UNIQUE/.test(e.message) ? 'Ilyen kuponkód már van' : e.message) } }));
  A.put('/kuponok/:id', kezel(q => { try { db.prepare(`UPDATE kuponok SET ${KOSZL.split(',').map(c => c + '=?')} WHERE id=?`).run(...kupon(q.body || {}), +q.params.id); return { ok: 1 } } catch (e) { throw new Error(/UNIQUE/.test(e.message) ? 'Ilyen kuponkód már van' : e.message) } }));
  A.delete('/kuponok/:id', kezel(q => { db.prepare('DELETE FROM kuponok WHERE id=?').run(+q.params.id); return { ok: 1 } }));

  // ---- vélemények
  A.get('/velemenyek', kezel(() => db.prepare('SELECT v.*,t.nev termek FROM velemenyek v LEFT JOIN termekek t ON t.id=v.termek_id ORDER BY (v.allapot=\'uj\') DESC,v.id DESC LIMIT 500').all()));
  A.patch('/velemenyek/:id', kezel(q => { const a = String(q.body?.allapot || ''); if (!['uj', 'jovahagyva', 'elutasitva'].includes(a)) throw new Error('Hibás állapot'); db.prepare('UPDATE velemenyek SET allapot=? WHERE id=?').run(a, +q.params.id); return { ok: 1 } }));
  A.delete('/velemenyek/:id', kezel(q => { db.prepare('DELETE FROM velemenyek WHERE id=?').run(+q.params.id); return { ok: 1 } }));

  // ---- hírlevél
  A.get('/hirlevel', kezel(() => db.prepare('SELECT id,email,allapot,hozzajarulas,leiratkozva,letrehozva FROM hirlevel ORDER BY id DESC').all()));
  A.delete('/hirlevel/:id', kezel(q => { db.prepare('DELETE FROM hirlevel WHERE id=?').run(+q.params.id); return { ok: 1 } }));
  A.get('/hirlevel.csv', (q, r) => { const l = db.prepare("SELECT email,allapot,hozzajarulas,letrehozva FROM hirlevel WHERE (?='' OR allapot=?) ORDER BY id").all(q.query.allapot === 'aktiv' ? 'aktiv' : '', 'aktiv');
    csv(r, `hirlevel-${S.ma()}.csv`, ['E-mail', 'Állapot', 'Hozzájárulás ideje', 'Feliratkozás'], l.map(x => [x.email, x.allapot, x.hozzajarulas, x.letrehozva])) });

  // ---- statisztika
  A.get('/stat', kezel(q => { const nap = [7, 30, 90, 365, 0].includes(+q.query.nap) ? +q.query.nap : 30, tol = nap ? `datetime('now','localtime','-${nap} days')` : "'0000'";
    const top = db.prepare(`SELECT i.nev,SUM(i.db) db,SUM(i.ar*i.db) bevetel FROM rendeles_tetelek i JOIN rendelesek r ON r.id=i.rendeles_id WHERE r.allapot!='törölve' AND r.letrehozva>=${tol} GROUP BY COALESCE(i.termek_id,i.nev) ORDER BY db DESC,bevetel DESC LIMIT 15`).all();
    const osszes = db.prepare(`SELECT COUNT(*) db,COALESCE(SUM(osszeg),0) bevetel,COALESCE(SUM(kedvezmeny),0) kedvezmeny FROM rendelesek WHERE allapot!='törölve' AND letrehozva>=${tol}`).get();
    const havi = db.prepare("SELECT substr(letrehozva,1,7) ho,COUNT(*) db,SUM(osszeg) bevetel FROM rendelesek WHERE allapot!='törölve' AND letrehozva>=datetime('now','localtime','start of month','-11 months') GROUP BY ho ORDER BY ho").all();
    const hok = []; const d = new Date(); d.setDate(1); for (let i = 11; i >= 0; i--) { const x = new Date(d.getFullYear(), d.getMonth() - i, 1), k = `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}`; const m = havi.find(h => h.ho === k); hok.push({ ho: k, db: m?.db || 0, bevetel: m?.bevetel || 0 }) }
    return { nap, top, osszes: { ...osszes, atlag: osszes.db ? Math.round(osszes.bevetel / osszes.db) : 0 }, havi: hok,
      fizetes: db.prepare(`SELECT fizetes,COUNT(*) db FROM rendelesek WHERE allapot!='törölve' AND letrehozva>=${tol} GROUP BY fizetes ORDER BY db DESC`).all().map(x => ({ nev: B.fizetesek()[x.fizetes]?.nev || x.fizetes || 'egyeztetés (régi rendelés)', db: x.db })) } }));
};
