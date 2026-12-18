// Üzleti beállítások (bolt adatai, szállítási és fizetési módok, e-mail kapcsolók) – az adatbázisban, az adminból szerkeszthetők.
const db = require('./db');

// FIGYELEM: az árak itt csak minta értékek, és a szállítási módok alapból KI vannak kapcsolva.
// Az adminban (Beállítások) kell átírni a valós árakra és bekapcsolni őket.
const ALAP = {
  bolt: { nev: 'KockaStudio', email: 'info@kockastudio.com', telefon: '', cim: '', cegadat: 'Töttös Dániel Zoltán EV. 57936095-1-42 · Nyilvántartási szám: 56606355',
    bank_nev: '', bank_szamla: '', bank_kedvezmenyezett: '' },
  szallitas: [
    { kulcs: 'szemelyes', nev: 'Személyes átvétel (előzetes egyeztetéssel)', tipus: 'szemelyes', szolgaltato: '', dij: 0, ingyenes_felett: 0, aktiv: true },
    { kulcs: 'foxpost', nev: 'Foxpost csomagautomata', tipus: 'pont', szolgaltato: 'foxpost', dij: 1290, ingyenes_felett: 0, aktiv: false },
    { kulcs: 'gls_pont', nev: 'GLS CsomagPont', tipus: 'pont', szolgaltato: 'gls', dij: 1490, ingyenes_felett: 0, aktiv: false },
    { kulcs: 'packeta', nev: 'Packeta csomagpont / automata', tipus: 'pont', szolgaltato: 'packeta', dij: 1190, ingyenes_felett: 0, aktiv: false },
    { kulcs: 'gls_haz', nev: 'GLS házhozszállítás', tipus: 'haz', szolgaltato: '', dij: 1990, ingyenes_felett: 0, aktiv: false },
  ],
  fizetes: {
    atvetelkor: { nev: 'Fizetés személyes átvételkor', dij: 0, aktiv: true },
    utanvet: { nev: 'Utánvét (fizetés a futárnál / automatánál)', dij: 500, aktiv: false },
    atutalas: { nev: 'Előre utalás', dij: 0, aktiv: false },
    barion: { nev: 'Bankkártya (Barion)', dij: 0, aktiv: false },
    simplepay: { nev: 'Bankkártya (SimplePay)', dij: 0, aktiv: false },
  },
  email: { vevo_visszaigazolas: true, admin_ertesito: true, statusz: true },
  rendeles: { fizetetlen_lemondas_perc: 120 },
};
// Melyik fizetési mód melyik szállítással adható meg
const FIZ_SZALL = { atvetelkor: ['szemelyes'], utanvet: ['pont', 'haz'], atutalas: ['szemelyes', 'pont', 'haz'], barion: ['szemelyes', 'pont', 'haz'], simplepay: ['szemelyes', 'pont', 'haz'] };

const nyers = k => { const x = db.prepare('SELECT ertek FROM beallitasok WHERE kulcs=?').get(k)?.ertek; try { return x ? JSON.parse(x) : null } catch { return null } };
const ment = (k, v) => db.prepare('INSERT INTO beallitasok(kulcs,ertek) VALUES(?,?) ON CONFLICT(kulcs) DO UPDATE SET ertek=excluded.ertek').run(k, JSON.stringify(v));
const sz = (v, n) => String(v ?? '').trim().slice(0, n);
const egesz = (v, mx = 1e7) => Math.min(mx, Math.max(0, Math.round(+v) || 0));

function bolt() { return { ...ALAP.bolt, ...(nyers('bolt') || {}) } }
function szallitasok() {
  const mentett = nyers('szallitas');
  if (!Array.isArray(mentett)) return structuredClone(ALAP.szallitas);
  return ALAP.szallitas.map(a => ({ ...a, ...(mentett.find(m => m.kulcs === a.kulcs) || {}) }));
}
function fizetesek() {
  const m = nyers('fizetes') || {}, ki = {};
  for (const k of Object.keys(ALAP.fizetes)) ki[k] = { ...ALAP.fizetes[k], ...(m[k] || {}) };
  return ki;
}
const email = () => ({ ...ALAP.email, ...(nyers('email') || {}) });
const rendeles = () => ({ ...ALAP.rendeles, ...(nyers('rendeles_be') || {}) });

// ---- mentés (validálva)
function mentBolt(b) {
  const o = {}; for (const k of Object.keys(ALAP.bolt)) o[k] = sz(b?.[k], k === 'cegadat' ? 300 : 200);
  if (o.email && !/^\S+@\S+\.\S+$/.test(o.email)) throw new Error('Érvénytelen bolt e-mail cím');
  ment('bolt', o);
}
function mentSzallitas(l) {
  if (!Array.isArray(l)) throw new Error('Hibás szállítási adatok');
  ment('szallitas', ALAP.szallitas.map(a => { const x = l.find(m => m?.kulcs === a.kulcs) || {};
    return { kulcs: a.kulcs, nev: sz(x.nev, 80) || a.nev, dij: egesz(x.dij, 100000), ingyenes_felett: egesz(x.ingyenes_felett), aktiv: !!x.aktiv } }));
}
function mentFizetes(o) {
  const ki = {}; for (const k of Object.keys(ALAP.fizetes)) { const x = o?.[k] || {}; ki[k] = { nev: sz(x.nev, 80) || ALAP.fizetes[k].nev, dij: egesz(x.dij, 100000), aktiv: !!x.aktiv } }
  ment('fizetes', ki);
}
function mentEmail(o) { const k = {}; for (const x of Object.keys(ALAP.email)) k[x] = o?.[x] !== false && o?.[x] !== 'false' && o?.[x] !== 0; ment('email', k) }
function mentRendeles(o) { ment('rendeles_be', { fizetetlen_lemondas_perc: Math.max(15, Math.min(10080, Math.round(+o?.fizetetlen_lemondas_perc) || 120)) }) }

module.exports = { bolt, szallitasok, fizetesek, email, rendeles, FIZ_SZALL, mentBolt, mentSzallitas, mentFizetes, mentEmail, mentRendeles, ment, nyers };
