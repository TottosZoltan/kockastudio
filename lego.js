// LEGO.com termékoldal -> termékadatok (név, ár, leírás, elemszám, kor, képek)
const fs = require('fs'), path = require('path');

const LEGO_HOST = h => h === 'lego.com' || h.endsWith('.lego.com');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

function ellenoriz(u) {
  let x;
  try { x = new URL(String(u).trim()); } catch { throw new Error('Ez nem érvényes link'); }
  if (x.protocol !== 'https:' && x.protocol !== 'http:') throw new Error('Csak http(s) link adható meg');
  if (!LEGO_HOST(x.hostname)) throw new Error('Csak lego.com linket lehet megadni');
  x.protocol = 'https:';
  return x;
}

// redirectet kézzel követjük, hogy mindig lego.com-on maradjunk
async function lehoz(u, fejlec = {}, max = 5) {
  let x = ellenoriz(u);
  for (let i = 0; i < max; i++) {
    const r = await fetch(x, { redirect: 'manual', signal: AbortSignal.timeout(20000), headers: { 'User-Agent': UA, 'Accept-Language': 'hu-HU,hu;q=0.9,en;q=0.5', ...fejlec } });
    if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { x = ellenoriz(new URL(r.headers.get('location'), x)); continue; }
    return { r, url: x };
  }
  throw new Error('Túl sok átirányítás');
}

// ---- opcionális: valódi (fej nélküli) böngésző, ha a LEGO.com a sima lekérést blokkolja. Telepítés: npm i playwright && npx playwright install chromium
let PW = null; try { PW = require('playwright'); } catch { /* nincs telepítve */ }
const bongeszoVan = () => !!PW;
async function bongeszo(u, host = LEGO_HOST) {
  if (!PW) throw new Error('nincs böngésző');
  const x = ellenoriz(u), b = await PW.chromium.launch();
  try {
    const c = await b.newContext({ userAgent: UA, locale: 'hu-HU' }), p = await c.newPage();
    await p.goto(x.href, { waitUntil: 'domcontentloaded', timeout: 45000 });
    try { await p.waitForSelector('script#__NEXT_DATA__, script[type="application/ld+json"]', { state: 'attached', timeout: 15000 }); } catch { /* tovább */ }
    await p.waitForTimeout(2000);
    for (const g of await p.locator('button[aria-expanded="false"]').all().catch(() => [])) { await g.click({ timeout: 500 }).catch(() => {}); } // lenyíló részek (Termékadatok)
    await p.waitForTimeout(500);
    const vegso = new URL(p.url());
    if (!host(vegso.hostname)) throw new Error('Átirányítás idegen oldalra');
    return { html: await p.content(), url: vegso };
  } finally { await b.close(); }
}

const ent = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', reg: '®', trade: '™', copy: '©', ndash: '–', mdash: '—', hellip: '…', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”' };
const dekod = s => String(s ?? '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
  if (e[0] === '#') { const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1); try { return String.fromCodePoint(n); } catch { return m; } }
  return ent[e.toLowerCase()] ?? m;
});
const szoveg = h => dekod(String(h ?? '').replace(/<\s*br\s*\/?>/gi, '\n').replace(/<\/(p|li|div|h\d|dt|dd|tr|td|th|section|ul|ol)>/gi, '\n').replace(/<[^>]+>/g, ''))
  .replace(/[ \t\u00a0]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
const tisztit = s => String(s ?? '').replace(/[®™©]/g, '').replace(/\s+/g, ' ').trim();

function jsonBlokkok(html) {
  const o = [];
  for (const m of html.matchAll(/<script\b[^>]*type=["']application\/(?:ld\+)?json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try { o.push(JSON.parse(m[1])); } catch { /* hibás blokk, kihagyjuk */ }
  }
  const nd = html.match(/<script\b[^>]*id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i);
  if (nd) { try { o.push(JSON.parse(nd[1])); } catch { /* ignore */ } }
  return o;
}
// bejárás: a visszahívás megkapja az objektumot és a szülei listáját (legközelebbi elöl)
function bejar(v, f, szulok = [], mely = 0) {
  if (mely > 40 || v == null) return;
  if (Array.isArray(v)) { for (const x of v) bejar(x, f, szulok, mely + 1); return; }
  if (typeof v === 'object') { f(v, szulok); const sz = [v, ...szulok].slice(0, 6); for (const k in v) bejar(v[k], f, sz, mely + 1); }
}
const meta = (html, n) => {
  const re = new RegExp(`<meta\\b[^>]*(?:property|name)=["']${n}["'][^>]*>`, 'i'), m = html.match(re);
  return m ? dekod((m[0].match(/content=["']([^"']*)["']/i) || [])[1] || '') : '';
};

// Melyik készlethez (cikkszámhoz) tartozik egy JSON objektum? Csak a legközelebbi azonosítóval rendelkező objektum számít,
// így a "hasonló termékek" adatai nem keverednek a fő termékébe.
const AZON_KULCS = ['productCode', 'sku', 'mpn', 'itemNumber', 'legoItemNumber', 'productId', 'id', 'slug', 'url', 'path', 'canonicalUrl'];
function azonosito(o) {
  const ki = new Set();
  for (const k of AZON_KULCS) {
    const v = o[k]; if (typeof v !== 'string' && typeof v !== 'number') continue;
    const m = String(v).match(/(?:^|[-/])(\d{4,6})\/?(?:[?#].*)?$/); if (m) ki.add(m[1]);
  }
  return ki;
}
function tulaj(o, szulok, kod) {
  if (!kod) return null;
  for (const x of [o, ...szulok]) { const a = azonosito(x); if (a.size) return a.has(kod); }
  return null; // ismeretlen
}
// a jelöltek közül: biztosan a termék > ismeretlen; a másik termékhez tartozót eldobjuk
const elsoJo = l => (l.find(x => x.t === true) || l.find(x => x.t === null) || {}).v;

// ---- látható szöveg és a "Termékadatok" rész
const lathato = h => szoveg(String(h ?? '').replace(/<(script|style|noscript|svg|template|head)\b[\s\S]*?<\/\1>/gi, ' '));
const CIM_SZINONIMA = 'Termékadatok|Termék adatok|Termékinformációk?|Termékleírás|Specifikáció|Product details|Product information|Specifications';
const KOMMERSZ = /(LEGO,? (a )?LEGO logo|©\s*\d{4}|Minden jog fenntartva|all rights reserved|cookie|süti|hírlevél)/i;

function termekadatSzekcio(html) {
  const re = new RegExp('>\\s*(?:' + CIM_SZINONIMA + ')\\s*<', 'gi'), eredmeny = [];
  for (const m of html.matchAll(re)) {
    const rest = html.slice(m.index + m[0].length - 1, m.index + m[0].length + 40000);
    // a szakasz végét az első következő h1/h2 jelzi
    const v = rest.search(/<h[12]\b/i);
    eredmeny.push(rest.slice(0, v > 0 ? Math.min(v, 30000) : 30000));
  }
  return eredmeny;
}
const CIMKE_SOR = /^(Elemszám|Elemek száma|Darabszám|Életkor|Korosztály|Ajánlott kor|Téma|Cikkszám|Termékszám|Pieces|Ages?|Theme|Item( number)?)\b\s*[:\-–]?\s*(.{0,30})?$/i;
const SZEKCIO_VEGE = /^(Értékelések|Vélemények|Hasonló termékek|Ajánlott termékek|Kosárba|Szállítás|Customer reviews|You may also like|Add to bag)\b/i;
// a "Termékadatok" rész TELJES szövege (minden bekezdés és felsorolás), a címke-érték sorok és a jogi szöveg nélkül
function szekcioLeiras(chunk) {
  const sorok = lathato(chunk).split('\n').map(x => x.trim()).filter(Boolean), ki = [];
  for (let i = 0; i < sorok.length; i++) {
    const t = sorok[i];
    if (SZEKCIO_VEGE.test(t)) break;
    if (KOMMERSZ.test(t)) continue;
    if (CIMKE_SOR.test(t)) { const m = t.match(CIMKE_SOR); if (!m[3] && sorok[i + 1] && sorok[i + 1].length <= 30) i++; continue; }
    if (/^[\d.,\s]+$/.test(t)) continue;
    ki.push(t);
  }
  return [...new Set(ki)].join('\n\n').trim();
}
// "Címke: érték" keresés látható szövegben (az érték akár a következő sorban is lehet)
function cimkeErtek(szov, cimke, ertek) {
  const m = szov.match(new RegExp('(?:^|\\n)\\s*(?:' + cimke + ')\\s*[:\\-–]?[ \\t]*\\n?[ \\t]*(' + ertek + ')', 'i'));
  return m ? m[1].trim() : '';
}
const szamPlauzibilis = n => n >= 1 && n <= 30000;

function parseLego(html, url) {
  const blokkok = jsonBlokkok(html);
  const x = new URL(url);
  let prod = null;
  for (const b of blokkok) bejar(b, o => { const t = o['@type']; if (!prod && (t === 'Product' || (Array.isArray(t) && t.includes('Product')))) prod = o; });

  const kod = (x.pathname.match(/(\d{4,6})\/?$/) || x.pathname.match(/-(\d{4,6})(?:[/?#]|$)/) || [])[1]
    || (prod && String(prod.sku || prod.mpn || '').match(/\d{4,6}/)?.[0]) || '';

  // JSON jelöltek (tulajdonos szerint szűrve)
  const J = { elem: [], kor: [], tema: [], leiras: [], brc: [] };
  for (const b of blokkok) bejar(b, (o, sz) => {
    const t = tulaj(o, sz, kod);
    if (o['@type'] === 'BreadcrumbList' && Array.isArray(o.itemListElement)) J.brc.push(o.itemListElement.map(e => tisztit(e.name || e.item?.name)));
    for (const k of ['pieceCount', 'numberOfPieces', 'pieces']) if (o[k] != null && typeof o[k] !== 'object') { const n = parseInt(String(o[k]).replace(/\D/g, '')); if (szamPlauzibilis(n)) J.elem.push({ v: n, t }); }
    for (const k of ['ageRange', 'ageRangeLabel', 'ages']) if (typeof o[k] === 'string' && o[k].trim()) J.kor.push({ v: o[k], t });
    for (const k of ['themeName', 'theme', 'themeTitle']) { const v = typeof o[k] === 'string' ? o[k] : (o[k] && typeof o[k] === 'object' ? o[k].name : ''); if (v && String(v).length < 50) J.tema.push({ v: String(v), t }); }
    for (const k of ['description', 'longDescription', 'productDescription', 'introText'])
      if (typeof o[k] === 'string' && o[k].length >= 40 && !/[{}]/.test(o[k])) J.leiras.push({ v: o[k], t });
    if (Array.isArray(o.additionalProperty)) for (const p of o.additionalProperty) {
      const nev = String(p?.name || ''), v = p?.value;
      if (/piece|elem|darab/i.test(nev)) { const n = parseInt(String(v).replace(/\D/g, '')); if (szamPlauzibilis(n)) J.elem.push({ v: n, t }); }
      if (/age|kor/i.test(nev) && v) J.kor.push({ v: String(v), t });
    }
  });

  const lat = lathato(html), szekciok = termekadatSzekcio(html), diag = {};
  const szekSzov = szekciok.map(lathato).join('\n');

  const cim = dekod((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '') || meta(html, 'og:title');
  const szegm = (meta(html, 'og:title') || cim).split('|').map(s => s.trim()).filter(Boolean);
  let nev = tisztit(prod?.name || szegm[0] || '');
  if (kod) nev = nev.replace(new RegExp('\\s*\\(?' + kod + '\\)?\\s*$'), '').trim();

  // ---- ár
  let ar = null;
  const off = prod && (Array.isArray(prod.offers) ? prod.offers[0] : prod.offers);
  const p0 = off && (off.price ?? off.lowPrice);
  if (p0 != null && !isNaN(parseFloat(String(p0).replace(/\s/g, '').replace(',', '.')))) ar = Math.round(parseFloat(String(p0).replace(/\s/g, '').replace(',', '.')));
  if (ar == null) { const m = html.match(/"(?:formattedAmount|price|amount|centAmount)"\s*:\s*"?(\d[\d\s.,]*)"?/); if (m) ar = Math.round(parseFloat(m[1].replace(/\s/g, '').replace(',', '.'))) || null; }

  // ---- leírás: elsődlegesen a "Termékadatok" részből
  let leiras = '';
  for (const c of szekciok) { const l = szekcioLeiras(c); if (l.length > leiras.length) leiras = l; }
  if (leiras) diag.leiras = 'Termékadatok rész';
  if (!leiras) { const l = J.leiras.filter(c => c.t === true).map(c => szoveg(c.v)).sort((a, b) => b.length - a.length)[0]; if (l) { leiras = l; diag.leiras = 'termék JSON-adat'; } }
  if (!leiras && prod?.description) { leiras = szoveg(prod.description); if (leiras) diag.leiras = 'JSON-LD'; }
  if (!leiras) { leiras = szoveg(meta(html, 'og:description') || meta(html, 'description')); if (leiras) diag.leiras = 'meta leírás'; }

  // ---- elemszám: saját termék JSON-ja > "Elemszám" címke a Termékadatoknál > címke az oldalon; nincs találgatás
  const ELEM_C = 'Elemszám|Elemek száma|Darabszám|Pieces';
  let elemszam = elsoJo(J.elem) || 0; if (elemszam) diag.elemszam = 'JSON';
  if (!elemszam) { const v = cimkeErtek(szekSzov, ELEM_C, '\\d[\\d.\\s\\u00a0]*\\d|\\d'); const n = parseInt(v.replace(/\D/g, '')); if (szamPlauzibilis(n)) { elemszam = n; diag.elemszam = 'Termékadatok'; } }
  if (!elemszam) { const v = cimkeErtek(lat, ELEM_C, '\\d[\\d.\\s\\u00a0]*\\d|\\d'); const n = parseInt(v.replace(/\D/g, '')); if (szamPlauzibilis(n)) { elemszam = n; diag.elemszam = 'oldal szövege'; } }

  // ---- kor
  let kor = String(elsoJo(J.kor) || '').trim(); if (kor) diag.kor = 'JSON';
  if (!kor) { kor = cimkeErtek(szekSzov, 'Életkor|Korosztály|Ajánlott kor|Ages?', '\\d{1,2}\\s*\\+|\\d{1,2}\\s*[-–]\\s*\\d{1,2}') || cimkeErtek(lat, 'Életkor|Korosztály|Ajánlott kor|Ages?', '\\d{1,2}\\s*\\+|\\d{1,2}\\s*[-–]\\s*\\d{1,2}'); if (kor) diag.kor = 'oldal szövege'; }
  kor = kor.replace(/\s+/g, '').slice(0, 20);

  // ---- téma / kategória
  const NEM_TEMA = /^(lego|shop|webáruház|főoldal|kezdőlap|home|termékek|összes termék|products|összes)$/i;
  const jo = t => { t = tisztit(t); return t && t.length < 50 && !NEM_TEMA.test(t) ? t : ''; };
  let tema = jo(elsoJo(J.tema) || ''); if (tema) diag.tema = 'JSON';
  if (!tema) { tema = jo(cimkeErtek(szekSzov, 'Téma|Theme|Kategória', '[^\\n]{2,40}')); if (tema) diag.tema = 'Termékadatok'; }
  if (!tema) {
    let sor = J.brc.sort((a, b) => b.length - a.length)[0] || [];
    if (!sor.length) { const nav = html.match(/<(?:nav|ol|ul)\b[^>]*(?:breadcrumb|brodcrumb)[^>]*>([\s\S]*?)<\/(?:nav|ol|ul)>/i); if (nav) sor = [...nav[1].matchAll(/<(?:a|li|span)\b[^>]*>([\s\S]*?)<\/(?:a|li|span)>/gi)].map(m => tisztit(szoveg(m[1]))).filter(Boolean); }
    sor = sor.filter(t => !NEM_TEMA.test(t)); // az utolsó maga a termék, az első a téma
    if (sor.length >= 2) { tema = jo(sor[0]); if (tema) diag.tema = 'morzsamenü'; }
  }
  if (!tema && szegm.length >= 3) { tema = jo(szegm[1]); if (tema) diag.tema = 'oldalcím'; }

  // ---- képek – csak a termék saját képei (a fájlnévben szerepel a készletszám), így a "hasonló termékek" nem szivárognak be
  const talalt = new Map();
  const lista = [];
  for (const k of [].concat(prod?.image || [])) lista.push(typeof k === 'string' ? k : k?.url || k?.contentUrl);
  lista.push(meta(html, 'og:image'));
  const mind = [...html.matchAll(/https?:\\?\/\\?\/[^"'\s<>\\]*?lego\.com[^"'\s<>]*?\.(?:png|jpe?g|webp)(?:\?[^"'\s<>]*)?/gi)].map(m => m[0]);
  const sajat = u => { if (!kod) return true; try { return new URL(u.replace(/\\\//g, '/')).pathname.split('/').pop().includes(kod); } catch { return false; } };
  const sor = [];
  const add = u => { if (!u) return; u = u.replace(/\\u0026/g, '&').replace(/&amp;/g, '&').replace(/\\\//g, '/'); let y; try { y = new URL(u); } catch { return; }
    if (!LEGO_HOST(y.hostname) || !/\.(png|jpe?g|webp)$/i.test(y.pathname)) return;
    const k = y.hostname + y.pathname; if (!talalt.has(k)) { talalt.set(k, u); sor.push(u) } };
  lista.filter(Boolean).forEach(add);           // JSON-LD / og:image: biztosan ehhez a termékhez tartoznak
  mind.filter(sajat).forEach(add);
  const kepUrlek = sor.filter(u => !/(?:logo|icon|sprite|badge|flag)/i.test(u));
  // a fő termékkép (Prod) kerüljön előre
  kepUrlek.sort((a, b) => (/prod/i.test(b) ? 1 : 0) - (/prod/i.test(a) ? 1 : 0));

  const videok = [...new Set([...html.matchAll(/https?:\\?\/\\?\/[^"'\s<>\\]*?\.mp4/gi)].map(m => m[0].replace(/\\\//g, '/')))].filter(u => { try { return LEGO_HOST(new URL(u).hostname) } catch { return false } }).slice(0, 3);

  if (!nev && !kod) throw new Error('Ezen az oldalon nem találtam LEGO termékadatot. Biztos termékoldal a link?');
  return { kod, nev, tema, ar, leiras, elemszam, kor, kepUrlek, videok, diag };
}

// teljes név a webshop szokásos formátumában: LEGO® Téma – Név (kód)
function teljesNev(d) {
  let n = d.nev;
  if (d.tema && !n.toLowerCase().includes(d.tema.toLowerCase())) n = `${d.tema} – ${n}`;
  return `LEGO® ${n}${d.kod ? ` (${d.kod})` : ''}`;
}

async function kepLetolt(u, mappa, alap, alt, i) {
  const y = new URL(u);
  if (!LEGO_HOST(y.hostname)) throw new Error('nem lego.com');
  y.searchParams.set('format', 'webply'); y.searchParams.set('fit', 'bounds'); y.searchParams.set('quality', '82');
  y.searchParams.set('width', '1200'); y.searchParams.set('height', '1200'); y.searchParams.set('dpr', '1');
  const { r } = await lehoz(y.href, { Accept: 'image/webp,image/png,image/jpeg,*/*', Referer: 'https://www.lego.com/' });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const ct = (r.headers.get('content-type') || '').toLowerCase();
  const ext = ct.includes('webp') ? 'webp' : ct.includes('png') ? 'png' : ct.includes('jpeg') || ct.includes('jpg') ? 'jpg' : null;
  if (!ext) throw new Error('nem kép');
  const buf = Buffer.from(await r.arrayBuffer());
  if (!buf.length || buf.length > 8e6) throw new Error('méret');
  const fn = `${Date.now()}-${Math.random().toString(36).slice(2, 5)}-${alap}_${i + 1}.${ext}`;
  fs.writeFileSync(path.join(mappa, fn), buf);
  return { url: '/kepek/' + fn, nev: `${alap}_${i + 1}.${ext}`, meret: buf.length, alt };
}

async function mind(l, n, f) { const ki = new Array(l.length); let i = 0; await Promise.all(Array.from({ length: Math.min(n, l.length) }, async () => { while (i < l.length) { const j = i++; try { ki[j] = await f(l[j], j) } catch { ki[j] = null } } })); return ki; }

module.exports = { bongeszo, bongeszoVan, ellenoriz, lehoz, parseLego, teljesNev, kepLetolt, mind, tisztit };
