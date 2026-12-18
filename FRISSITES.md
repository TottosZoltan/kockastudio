# Frissítés úgy, hogy az adataid megmaradnak

Mi marad mindig a helyén: az **adatbázis** (`data`: termékek, témák, diák, rendelések, vevők, beállítások), a **képtár** (`public/kepek`), a **`.env`** (jelszavak, kulcsok), a `backups` és a `tools`. A frissítés csak a programkódot cseréli.

## Minden további frissítésnél
1. Állítsd le a boltot (zárd be az `online.bat` / `start.bat` ablakát).
2. Másold az új `kockastudio-szerver-v….zip` fájlt a bolt mappájában lévő **`frissites`** mappába (az első futtatáskor létrejön).
3. Dupla kattintás a **`frissites.bat`**-ra.
4. Indítsd újra a boltot. Az adatbázis magától kiegészül az új funkciókhoz.

A program a csere előtt mentést készít az adatbázisról és a jelenlegi kódról (`backups/kod-…`, az utolsó 3-at tartja meg). Ha az új kód hibás, magától visszaáll az előzőre. A feldolgozott zip a `frissites/kesz` mappába kerül.

## Visszalépés egy régebbi állapotra
- **Kód:** másold vissza a `backups/kod-…` mappa tartalmát a bolt mappájába.
- **Adatbázis:** állítsd le a boltot, a `backups/kockastudio-DÁTUM.db` fájlt másold a `data` mappába `kockastudio.db` néven, és töröld mellőle a `kockastudio.db-wal` és `kockastudio.db-shm` fájlt, ha van.

## Az első alkalom (a régi csomagból váltasz)
A frissítő még csak ebben a verzióban van benne, ezért egyszer kézzel kell átállni:
- Csomagold ki az új zip-et **a meglévő bolt mappájába**, és a „fájlok cseréje” kérdésre mondj igent. A zip nem tartalmaz adatot, `.env`-et vagy képeket, így semmit nem ír felül.
- Ha mégis új mappába csomagolnád ki, előbb másold át a régi mappából az új mappába a `data` mappát, a `.env` fájlt és a `public\kepek` mappát.
- Csináld meg előtte a mentést: másold le egyben a régi bolt mappáját máshova.
