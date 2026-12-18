// Automatikus e-mailek: SMTP-n keresztül, tartós sorral (ha a levelezőszerver pillanatnyilag nem elérhető, később újrapróbálja).
// Beállítás a .env fájlban: SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASS, MAIL_FROM, ADMIN_EMAIL
const db = require('./db'), B = require('./beall');
let nm = null; try { nm = require('nodemailer') } catch { }
const env = k => (process.env[k] || '').trim();
const he = x => String(x ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ft = n => Number(n || 0).toLocaleString('hu-HU') + ' Ft';
const bekapcsolva = () => !!(nm && env('SMTP_HOST') && env('MAIL_FROM'));
const cimBol = s => (String(s).match(/<([^>]+)>/) || [, String(s)])[1].trim();
const adminCim = () => env('ADMIN_EMAIL') || (env('MAIL_FROM') && cimBol(env('MAIL_FROM'))) || '';

let _t = null, _kulcs = '';
function szallito() {
  const kulcs = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_SECURE', 'SMTP_USER', 'SMTP_PASS'].map(env).join('|');
  if (_t && _kulcs === kulcs) return _t; _kulcs = kulcs;
  const port = +env('SMTP_PORT') || 587, secure = /^(1|true|igen|yes)$/i.test(env('SMTP_SECURE')) || port === 465;
  _t = nm.createTransport({ host: env('SMTP_HOST'), port, secure, auth: env('SMTP_USER') ? { user: env('SMTP_USER'), pass: env('SMTP_PASS') } : undefined,
    connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 30000 });
  return _t;
}
async function kuldMost(m) {
  return szallito().sendMail({ from: env('MAIL_FROM'), to: m.cimzett, replyTo: env('MAIL_REPLY_TO') || B.bolt().email || undefined, subject: m.targy, html: m.html, text: m.szoveg || undefined });
}

// ---- sor
const PERC = [1, 5, 30, 120, 720]; // újrapróbálás: 1 p, 5 p, 30 p, 2 óra, 12 óra
function sorba(tipus, cimzett, l) {
  if (!bekapcsolva() || !cimzett || !l) return false;
  db.prepare('INSERT INTO email_sor(tipus,cimzett,targy,html,szoveg,kovetkezo) VALUES(?,?,?,?,?,0)').run(tipus, String(cimzett).slice(0, 200), l.targy.slice(0, 250), l.html, l.szoveg || '');
  setImmediate(feldolgoz); return true;
}
let fut = false, megegyszer = false;
async function feldolgoz() {
  if (!bekapcsolva()) return; if (fut) { megegyszer = true; return } fut = true;
  try {
    const l = db.prepare("SELECT * FROM email_sor WHERE allapot='varakozik' AND kovetkezo<=? ORDER BY id LIMIT 10").all(Date.now());
    for (const m of l) {
      try { await kuldMost(m); db.prepare("UPDATE email_sor SET allapot='elkuldve',elkuldve=datetime('now','localtime'),hiba='' WHERE id=?").run(m.id) }
      catch (e) {
        const n = m.probalkozas + 1, vege = n > PERC.length;
        db.prepare('UPDATE email_sor SET probalkozas=?,hiba=?,allapot=?,kovetkezo=? WHERE id=?').run(n, String(e.message || e).slice(0, 300), vege ? 'hiba' : 'varakozik', Date.now() + (PERC[n - 1] || 720) * 60000, m.id);
        console.log('E-mail küldési hiba (#' + m.id + '):', e.message);
      }
    }
    db.prepare("DELETE FROM email_sor WHERE allapot='elkuldve' AND elkuldve<datetime('now','localtime','-60 days')").run();
  } finally { fut = false; if (megegyszer) { megegyszer = false; setImmediate(feldolgoz) } }
}
function inditas() { if (!bekapcsolva()) { console.log('E-mail: nincs beállítva (SMTP_HOST / MAIL_FROM a .env-ben), a levelek küldése ki van kapcsolva.'); return }
  console.log('E-mail: bekapcsolva (' + env('SMTP_HOST') + ')'); setInterval(feldolgoz, 20000).unref(); setTimeout(feldolgoz, 3000) }
async function teszt(cimzett) {
  if (!bekapcsolva()) throw new Error(nm ? 'Az SMTP nincs beállítva (.env: SMTP_HOST, MAIL_FROM)' : 'A nodemailer nincs telepítve (npm install)');
  if (!/^\S+@\S+\.\S+$/.test(cimzett || '')) throw new Error('Érvénytelen címzett');
  await szallito().verify();
  await kuldMost({ cimzett, targy: 'KockaStudio – teszt levél', html: keret('Teszt levél', '<p>Ha ezt olvasod, az e-mail küldés működik. ✔</p>'), szoveg: 'Ha ezt olvasod, az e-mail küldés működik.' });
}
const allapot = () => ({ be: bekapcsolva(), nodemailer: !!nm, host: env('SMTP_HOST'), from: env('MAIL_FROM'), admin: adminCim(),
  varakozik: db.prepare("SELECT COUNT(*) c FROM email_sor WHERE allapot='varakozik'").get().c, hiba: db.prepare("SELECT COUNT(*) c FROM email_sor WHERE allapot='hiba'").get().c });

// ---- sablonok
function keret(cim, tartalom) {
  const b = B.bolt();
  return `<!doctype html><html lang="hu"><body style="margin:0;background:#f3f4f6;font-family:Arial,Helvetica,sans-serif;color:#1c1c1c"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6"><tr><td align="center" style="padding:20px 10px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#fff;border-radius:10px;overflow:hidden">
<tr><td style="background:#ffd500;padding:18px 24px;font-size:22px;font-weight:700">🧱 ${he(b.nev)}</td></tr>
<tr><td style="padding:24px;font-size:15px;line-height:1.55"><h1 style="font-size:20px;margin:0 0 14px">${he(cim)}</h1>${tartalom}</td></tr>
<tr><td style="padding:16px 24px;background:#f9fafb;font-size:12px;color:#666;line-height:1.5">${he(b.nev)}${b.email ? ' · <a href="mailto:' + he(b.email) + '" style="color:#666">' + he(b.email) + '</a>' : ''}${b.telefon ? ' · ' + he(b.telefon) : ''}<br>${he(b.cegadat)}</td></tr>
</table></td></tr></table></body></html>`;
}
const gomb = (url, felirat) => `<p style="margin:20px 0"><a href="${he(url)}" style="background:#d01012;color:#fff;text-decoration:none;padding:11px 20px;border-radius:6px;font-weight:700;display:inline-block">${he(felirat)}</a></p>`;
const tabla = r => {
  const sor = (a, b, k) => `<tr><td style="padding:6px 0;${k ? 'font-weight:700;border-top:2px solid #1c1c1c;' : 'border-top:1px solid #eee;'}">${a}</td><td align="right" style="padding:6px 0;white-space:nowrap;${k ? 'font-weight:700;border-top:2px solid #1c1c1c;' : 'border-top:1px solid #eee;'}">${b}</td></tr>`;
  let h = '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:14px 0;font-size:14px">' + r.tetelek.map(t => sor(he(t.nev) + ' × ' + t.db, ft(t.ar * t.db))).join('');
  if (r.kedvezmeny) h += sor('Kedvezmény' + (r.kupon_kod ? ' (' + he(r.kupon_kod) + ')' : ''), '−' + ft(r.kedvezmeny));
  if (r.szallitas_nev) h += sor('Szállítás: ' + he(r.szallitas_nev), r.szallitas_dij ? ft(r.szallitas_dij) : 'ingyenes');
  if (r.fizetes_dij) h += sor('Utánvétdíj', ft(r.fizetes_dij));
  return h + sor('Fizetendő összesen', ft(r.osszeg), 1) + '</table>';
};
const tabSzoveg = r => r.tetelek.map(t => `- ${t.nev} × ${t.db}: ${ft(t.ar * t.db)}`).join('\n') + (r.kedvezmeny ? `\nKedvezmény: -${ft(r.kedvezmeny)}` : '') + (r.szallitas_nev ? `\nSzállítás (${r.szallitas_nev}): ${r.szallitas_dij ? ft(r.szallitas_dij) : 'ingyenes'}` : '') + (r.fizetes_dij ? `\nUtánvétdíj: ${ft(r.fizetes_dij)}` : '') + `\nFizetendő összesen: ${ft(r.osszeg)}`;
const FIZ_NEV = () => { const f = B.fizetesek(); return Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v.nev])) };
function fizetesInfo(r) {
  const b = B.bolt(), nev = FIZ_NEV()[r.fizetes] || r.fizetes;
  let h = nev ? `<p><b>Fizetési mód:</b> ${he(nev)}`+(r.fizetes_allapot === 'fizetve' ? ' – <b style="color:#166534">kifizetve ✔</b>' : '') + '</p>' : '', t = nev ? `Fizetési mód: ${nev}${r.fizetes_allapot === 'fizetve' ? ' (kifizetve)' : ''}\n` : '';
  if (r.fizetes === 'atutalas' && r.fizetes_allapot !== 'fizetve') {
    h += `<div style="background:#fffbe0;border-radius:8px;padding:12px 14px;margin:10px 0"><b>Átutalási adatok</b><br>${b.bank_kedvezmenyezett ? 'Kedvezményezett: ' + he(b.bank_kedvezmenyezett) + '<br>' : ''}${b.bank_nev ? 'Bank: ' + he(b.bank_nev) + '<br>' : ''}Számlaszám: <b>${he(b.bank_szamla)}</b><br>Összeg: <b>${ft(r.osszeg)}</b><br>Közlemény: <b>Rendelés #${r.id}</b></div>`;
    t += `Átutalási adatok: ${b.bank_kedvezmenyezett ? b.bank_kedvezmenyezett + ', ' : ''}${b.bank_nev ? b.bank_nev + ', ' : ''}számlaszám: ${b.bank_szamla}, összeg: ${ft(r.osszeg)}, közlemény: Rendelés #${r.id}\n`;
  }
  return { h, t };
}
const szallInfo = r => r.szallitas_nev ? { h: `<p><b>Átvétel / szállítás:</b> ${he(r.szallitas_nev)}${r.csomagpont ? '<br>' + he(r.csomagpont) : ''}${r.cim && !r.csomagpont ? '<br>' + he(r.cim) : ''}</p>`, t: `Átvétel / szállítás: ${r.szallitas_nev}${r.csomagpont ? ' – ' + r.csomagpont : ''}${r.cim && !r.csomagpont ? ' – ' + r.cim : ''}\n` } : { h: '', t: '' };
const rLink = (r, alap) => `${alap}/#koszonjuk/${r.id}/${r.token}`;

function rendelesVevo(r, alap) {
  const f = fizetesInfo(r), s = szallInfo(r);
  return { targy: `Rendelésed megérkezett – #${r.id}`,
    html: keret(`Köszönjük a rendelésed, ${r.nev.split(' ')[0]}!`, `<p>A(z) <b>#${r.id}</b> számú rendelésedet megkaptuk. Hamarosan jelentkezünk a részletekkel, a rendelés állapotáról pedig további levélben értesítünk.</p>${tabla(r)}${s.h}${f.h}${gomb(rLink(r, alap), 'Rendelésed megtekintése')}<p style="color:#666;font-size:13px">Kérdésed van? Válaszolj erre a levélre.</p>`),
    szoveg: `Köszönjük a rendelésed!\nRendelés száma: #${r.id}\n\n${tabSzoveg(r)}\n\n${s.t}${f.t}\nRendelésed állapota: ${rLink(r, alap)}` };
}
function rendelesAdmin(r, alap) {
  const f = fizetesInfo(r), s = szallInfo(r);
  return { targy: `🛒 Új rendelés #${r.id} – ${ft(r.osszeg)} (${r.nev})`,
    html: keret(`Új rendelés érkezett: #${r.id}`, `<p><b>${he(r.nev)}</b><br><a href="mailto:${he(r.email)}">${he(r.email)}</a>${r.telefon ? '<br>' + he(r.telefon) : ''}${r.cim ? '<br>📍 ' + he(r.cim) : ''}</p>${tabla(r)}${s.h}${f.h}${r.megjegyzes ? `<p style="background:#fffbe0;padding:10px;border-radius:8px">💬 ${he(r.megjegyzes)}</p>` : ''}${gomb(alap + '/admin', 'Megnyitás az adminban')}`),
    szoveg: `Új rendelés: #${r.id}\n${r.nev} <${r.email}> ${r.telefon}\n${r.cim}\n\n${tabSzoveg(r)}\n\n${s.t}${f.t}${r.megjegyzes ? 'Megjegyzés: ' + r.megjegyzes + '\n' : ''}\nAdmin: ${alap}/admin` };
}
const STATUSZ = {
  'feldolgozás alatt': { targy: 'Rendelésed feldolgozás alatt van', cim: 'Elkezdtük összekészíteni a rendelésed', szoveg: 'A rendelésedet átvettük, és most állítjuk össze. Ha elkészült, újra jelentkezünk.' },
  'teljesítve': { targy: 'Rendelésed teljesítettük', cim: 'A rendelésed teljesítve', szoveg: 'A rendelésed teljesítettük (feladtuk / átvehető). Köszönjük, hogy nálunk vásároltál!' },
  'törölve': { targy: 'Rendelésed lemondva', cim: 'A rendelésed le lett mondva', szoveg: 'A rendelésedet lemondtuk. Ha ezt nem vártad, vagy kérdésed van, válaszolj erre a levélre.' },
};
function statusz(r, uj, alap, ok) {
  const x = STATUSZ[uj]; if (!x) return null;
  const szoveg = ok || x.szoveg;
  return { targy: `${x.targy} – #${r.id}`, html: keret(x.cim, `<p>${he(szoveg)}</p><p>Rendelés száma: <b>#${r.id}</b></p>${tabla(r)}${gomb(rLink(r, alap), 'Rendelésed megtekintése')}`),
    szoveg: `${x.cim}\n\n${szoveg}\nRendelés száma: #${r.id}\n\n${tabSzoveg(r)}\n\n${rLink(r, alap)}` };
}
function fizetesMegjott(r, alap) {
  return { targy: `Megkaptuk a fizetésed – #${r.id}`, html: keret('Fizetés megérkezett ✔', `<p>A(z) <b>#${r.id}</b> számú rendelésed ellenértéke (<b>${ft(r.osszeg)}</b>) megérkezett hozzánk. Köszönjük!</p>${gomb(rLink(r, alap), 'Rendelésed megtekintése')}`),
    szoveg: `A(z) #${r.id} rendelés ellenértéke (${ft(r.osszeg)}) megérkezett. Köszönjük!\n${rLink(r, alap)}` };
}
function adminRiasztas(targy, szoveg, alap) { return { targy, html: keret(targy, `<p>${he(szoveg)}</p>${gomb(alap + '/admin', 'Megnyitás az adminban')}`), szoveg: szoveg + '\n' + alap + '/admin' } }
function ujraKaphato(t, link) {
  return { targy: `Újra kapható: ${t.nev}`, html: keret('Újra kapható termék', `<p>Jó hír! A keresett termék újra rendelhető:</p><p><b>${he(t.nev)}</b><br>${ft(t.ar)}</p>${gomb(link, 'Megnézem a termékoldalon')}<p style="color:#666;font-size:13px">Ezt a levelet azért kaptad, mert értesítést kértél erről a termékről. Több levelet nem küldünk róla. A készlet véges, ezért érdemes sietni.</p>`),
    szoveg: `Újra kapható: ${t.nev} (${ft(t.ar)})\n${link}\n\nEzt a levelet azért kaptad, mert értesítést kértél erről a termékről.` };
}
function hirlevelMegerosites(link) {
  return { targy: 'Erősítsd meg a hírlevél feliratkozásod', html: keret('Erősítsd meg a feliratkozásod', `<p>Hírlevél-feliratkozást kértek erre a címre. Az új termékekről és akciókról akkor küldünk levelet, ha megerősíted:</p>${gomb(link, 'Feliratkozás megerősítése')}<p style="color:#666;font-size:13px">Ha nem te kérted, hagyd figyelmen kívül ezt a levelet, és nem küldünk többet.</p>`),
    szoveg: `Erősítsd meg a hírlevél-feliratkozásodat: ${link}\nHa nem te kérted, hagyd figyelmen kívül.` };
}

module.exports = { bekapcsolva, adminCim, sorba, inditas, feldolgoz, teszt, allapot, he, ft,
  sablon: { rendelesVevo, rendelesAdmin, statusz, fizetesMegjott, adminRiasztas, ujraKaphato, hirlevelMegerosites } };
