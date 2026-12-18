# Mi változott (v2)

Telepítés: `npm install` (új függőség: nodemailer), majd `.env` kiegészítése a `.env.example` szerint. Az adatbázis magától bővül, a meglévő adatok megmaradnak.

## Első lépések
1. **Admin → Beállítások**: add meg a bolt adatait és a bankszámlaszámot, írd át a szállítási díjakat a saját szerződéses áraidra, és csak utána kapcsold be a szállítási és fizetési módokat. A díjak minta értékek, és minden szállítási mód alapból **ki van kapcsolva** (csak a személyes átvétel és az „átvételkor fizetés” aktív, ez a korábbi működés).
2. **E-mail** (`.env`: `SMTP_HOST`, `MAIL_FROM`, …). Utána a Beállításoknál a „Teszt levél” gombbal próbáld ki.
3. **Online fizetés**: Barion/SimplePay kulcsok a `.env`-ben, a nyilvános HTTPS cím a `SITE_URL`-ben. Előbb teszt/sandbox környezetben próbáld ki.

## Ami új
- **E-mailek**: rendelés-visszaigazolás, értesítő az új rendelésről, levél státuszváltáskor (feldolgozás alatt, teljesítve, lemondva), fizetés-visszaigazolás, „újra kapható”. Tartós sor, 6 újrapróbálkozással, a hibás levelek az adminban újraküldhetők.
- **Témaoldalak**: `/tema/star-wars` szerveroldali címmel, leírással, strukturált adattal, a sitemapban. Az adminban (Főoldal → Témák → 🔎 SEO) témánként saját cím, leírás és bevezető szöveg adható. Termékoldalak is valódi linkekkel, működő vissza gombbal.
- **Pénztár**: szállítási mód, átvételi pont, fizetési mód, kupon, ÁSZF-elfogadás, élő végösszeg. Barion, SimplePay, utánvét, átutalás, átvételkor fizetés. Kifizetetlen online rendelést 120 perc után lemond a rendszer (állítható).
- **Csomagpont-választó**: Packeta (API-kulccsal), Foxpost, GLS. A kézi megadás mindig működik tartalékként.
- **Kuponok** (adminban), **készletjelző** (≤3 db), **ajándékkereső**, **szűrők a témaoldalon**, **vélemények** (jóváhagyással, Google-csillagokhoz szükséges strukturált adattal), **hírlevél** (kettős megerősítéssel, ha az e-mail működik).
- **Admin**: CSV-export (rendelések / tételek, dátumszűrővel), szállítólevél és címke nyomtatása, statisztika, kuponok, vélemények, hírlevél, beállítások.

## Módosult meglévő fájlok
`server.js`, `db.js`, `public/index.html`, `public/js/app.js`, `public/js/admin.js`, `public/admin.html`, `public/css/*.css`, `package.json`.
Új fájlok: `mail.js`, `shop.js`, `pay.js`, `beall.js`, `routes-public.js`, `routes-admin.js`, `public/js/shop.js`, `public/js/admin2.js`.

## v5: fiókhoz mentett kedvencek
- Bejelentkezve a szívecskével jelölt termékek a fiókba mentődnek (tábla: `vevo_kedvencek`, az adatbázis magától bővül), így telefonon és gépen is ugyanazok.
- Belépéskor a vendégként már megjelölt kedvencek beolvadnak a fiók kedvenceibe.
- Kilépéskor a böngészőből törlődnek a kedvencek, hogy közös gépen ne maradjon ott a fiók listája.
- Új végpontok: `PUT /api/vevo/kedvenc`, `POST /api/vevo/kedvencek/egyesit`; a `GET /api/vevo` a `kedvencek` listát is adja.

## v6: futtatás otthoni gépről (nyilvános cím)
- Új: `online.bat` / `online.js` (ingyenes Cloudflare-alagút, automatikus SITE_URL és proxy-beállítás, újraindítás kiesés után), `mentes.js` (napi mentés), `ONLINE.md` (leírás).
- Szerver: admin és vevői belépés korlátozása, regisztráció korlátja, `Secure` sütik, alap biztonsági fejlécek.
- `.env`: `TUNNEL_TOKEN` + `SITE_URL` állandó címhez (lásd `ONLINE.md`).

## v7: frissítés az adatok megőrzésével
- Új: `frissites.bat` / `frissites.js` (csak a kódot cseréli; az adatbázis, a képtár, a `.env`, a `backups` és a `tools` érintetlen marad), `FRISSITES.md`, `verzio.txt`.
- Csere előtt automatikus mentés (adatbázis + kód), hibás új kód esetén automatikus visszaállás.

## Témák fül (v8)
- Új admin fül: borítókép, banner, leírások, GYIK, SEO, sorrend, rejtés, főoldal, szín.

## v21: képválasztó és képtár
- Javítva: a képválasztóban a képek csíkokká nyomódtak össze.
- Képválasztó: szűrés (használat) és rendezés, Shift+kattintás több képnél.
- Képtár: húzással és Shift-tel kijelölés, Mind kijelölése, Ctrl+A, Del, Esc.

## v22: simább oldalváltás
- Váz (skeleton) az első betöltéskor és a még töltődő képek helyén.
- Mobilon kikapcsolva az oldalváltási áttűnés és a kártyák egyenkénti beúszása (ezek akadozhattak).

## v23: témacsúszka és simább lapozás
- Témaborítók négyzetesek (1:1).
- Főoldal: a 10 legtöbb termékes téma egysoros csúszkán, csökkenő sorrendben (a „főoldalon” pipa megszűnt).
- Főoldali diák, témacsúszka, termékgaléria: ujjal/egérrel húzható, lágy gördülés.
- Javítva (v22 hibája): a betöltött képek láthatatlanok maradtak.

## v24: képek betöltése
- A képek soha nincsenek elrejtve betöltés közben; a böngésző nem használhat régi JS/CSS fájlt (?v=24).

## v25: automatikus megnyitás
- Az online.bat indulás után magától megnyitja a bolt és az admin ideiglenes linkjét a böngészőben.

## v26: index kép igazítása
- Az újonnan beállított index kép automatikusan négyzetes lesz, fehér háttérrel és kis margóval; az eredeti megmarad a képtárban.

## v27: index képek igazítása (javítás)
- A négyzet a hosszabbik oldal alapján készül; törtfehér/szürke háttér és tömörítési zaj is kezelve.
- Termékek: „Index képek igazítása” gomb a meglévő termékekhez. A kártyákon a teljes kép látszik (nincs levágás).

## v28: gyorsítás, piszkozat állapot, tesztek
- Gyorsabb katalógus: tömörítés + előre tömörített gyorsítótár az `/api/adatok`-nál (3000 terméknél 4,3 MB → 100 KB, a kiszolgálás ~57 ms helyett 1–3 ms), a `?v=` verziózott fájlok egy évre gyorsítótárazhatók.
- Piszkozat állapot: minden termékhez, a Termékek listában szűrővel, jelvénnyel, tömeges „Közzététel / Piszkozatba” művelettel és a termékszerkesztőben pipával. A piszkozat nem látszik a boltban, a sitemapban, nem rendelhető; a bejelentkezett admin a boltban jelöléssel látja (előnézet). A tömeges (LEGO-link és szöveges) importok mindig piszkozatot hoznak létre.
- Új „Katalógus” fül az adminban (egyelőre üres).
- `/health` végpont (monitorozáshoz), kuponpróba-korlát (IP-nként 15 perc alatt 12 hibás próba), több adatbázis-index.
- Mentés: a napi mentés mostantól konzisztens pillanatkép (VACUUM INTO), és `MENTES_MASOLAT` megadásával külső mappába (pl. felhős szinkronmappa) is lekerül az adatbázis és az új képek.
- `npm test`: 12 automata füsttesztet futtat külön ideiglenes adatbázison (túladás, árhamisítás, piszkozat, gyorsítótár, mentés, korlátok).
