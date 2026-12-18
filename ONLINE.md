# A bolt futtatása az otthoni gépről (ingyen)

## Indítás
Dupla kattintás az **`online.bat`**-ra. Első alkalommal letölti a `cloudflared`-et (egyszeri, kb. 40 MB), majd kiírja a bolt nyilvános címét:

```
A bolt elérhető:  https://valami-veletlen.trycloudflare.com
Admin:            https://valami-veletlen.trycloudflare.com/admin
```

Nem kell router-beállítás vagy port-átirányítás, és a szerver csak a saját gépeden figyel, kívülről kizárólag az alagúton át érhető el. Ha az alagút vagy a szerver leáll, a program magától újraindítja az egészet.

Az admin jelszót erősre állítja: ha a `.env`-ben nincs vagy 12 karakternél rövidebb, generál egyet, kiírja, és beírja az `ADMIN_JELSZO` sorba.

## Amit tudnod kell az ideiglenes címről
- A cím **minden újraindításkor új lesz** (a gép újraindításakor, vagy ha a program leáll és újraindul). A régi cím onnantól halott.
- A Cloudflare a gyors alagutakra nem vállal rendelkezésre állást, és egyszerre kb. 200 kérést enged. Tesztelésre, bemutatásra jó, éles vásárlókhoz nem.
- Az e-mailekben és az online fizetés visszatérési címeiben a bolt aktuális címe szerepel, ezért a régi rendelések linkjei az újraindítás után nem működnek. Ezért éles forgalom előtt állandó cím kell.
- Ha korábban használtál már Cloudflare-t ezen a gépen, és van `~/.cloudflared/config.yml` fájlod, a gyors alagút nem indul el. Nevezd át ideiglenesen.

## Hogy a gép végig elérhető legyen
- A gép legyen bekapcsolva, és ne altassa el magát: `powercfg /change standby-timeout-ac 0` (parancssorban).
- Automatikus indítás bejelentkezéskor: `Win+R` → `shell:startup`, és ide egy parancsikon az `online.bat`-ra.

## Mentés
Az `online.js` indításkor, majd 6 óránként készít mentést a `backups` mappába: az adatbázis napi mentését (az utolsó 14 napot tartja meg) és a feltöltött képek másolatát. Ha a gép meghibásodik, ez is vele együtt elveszik, ezért időnként másold a `backups` mappát másik meghajtóra vagy felhőbe.

## Állandó cím (később)
A hosztolás ingyenes marad, csak egy saját domain kell, annak az éves díja az egyetlen költség.
1. Vegyél domaint, és add hozzá ingyenes Cloudflare-fiókhoz (a domain névszerverei a Cloudflare-re mutassanak).
2. Cloudflare Zero Trust → Networks → Tunnels → új tunnel, a hostname a boltod címe, a szolgáltatás `http://localhost:3000`.
3. A kapott tokent és a címet írd a `.env`-be:
   ```
   TUNNEL_TOKEN=...
   SITE_URL=https://a-te-domained.hu
   ```
4. Ugyanúgy az `online.bat`-tal indul, de innentől a cím nem változik.

## Biztonság
- Admin belépés: 15 percen belül 8 hibás próbálkozás után az adott IP-t tiltja. Vevői belépésnél 15, regisztrációnál óránként 20 a korlát.
- A sütik HTTPS-en `Secure` jelölést kapnak, és bekerültek az alap biztonsági fejlécek.
- Az admin felület a nyilvános címen is elérhető. Ne add ki a jelszót, és ne használd máshol.

## Külső mentés és figyelés (v28)
- A `.env`-ben a `MENTES_MASOLAT=` sorral megadhatsz egy mappát (pl. OneDrive/Google Drive szinkronmappa vagy másik meghajtó): a napi adatbázis-mentés és az új képek ide is lekerülnek, így a gép meghibásodása sem viszi el az adatot.
- A bolt `/health` címe `{"ok":1}`-et ad, ha minden rendben. Ingyenes üzemidő-figyelőt (pl. UptimeRobot) állíts rá az állandó címeddel: e-mailt kapsz, ha a bolt elérhetetlen.
