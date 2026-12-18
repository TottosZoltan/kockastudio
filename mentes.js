// Napi biztonsági mentés: az adatbázis (menet közben is biztonságosan) és a feltöltött képek.
// Helye: backups/ mappa. Az utolsó 14 napi adatbázis-mentést tartja meg.
const fs = require('fs'), path = require('path');
const ADAT = path.join(__dirname, 'data', 'kockastudio.db'), KEPEK = path.join(__dirname, 'public', 'kepek'), CEL = path.join(__dirname, 'backups');

function mentes() {
  if (!fs.existsSync(ADAT)) return;
  fs.mkdirSync(CEL, { recursive: true });
  const nap = new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
  const veg = path.join(CEL, `kockastudio-${nap}.db`), tmp = veg + '.tmp';
  try {
    fs.rmSync(tmp, { force: true });
    const { DatabaseSync } = require('node:sqlite');
    const d = new DatabaseSync(ADAT);
    try { d.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`) } finally { d.close() }
    fs.renameSync(tmp, veg);
    // a régi mentések közül csak a legutóbbi 14 marad
    const lista = fs.readdirSync(CEL).filter(f => /^kockastudio-\d{4}-\d\d-\d\d\.db$/.test(f)).sort();
    lista.slice(0, Math.max(0, lista.length - 14)).forEach(f => fs.rmSync(path.join(CEL, f), { force: true }));
    // képek: csak azt másoljuk, ami még nincs meg (a képek nem módosulnak, csak újak jönnek)
    const kc = path.join(CEL, 'kepek'); fs.mkdirSync(kc, { recursive: true });
    if (fs.existsSync(KEPEK)) for (const f of fs.readdirSync(KEPEK)) if (!fs.existsSync(path.join(kc, f))) fs.copyFileSync(path.join(KEPEK, f), path.join(kc, f));
    console.log('[mentés] kész:', path.relative(__dirname, veg));
  } catch (e) { console.log('[mentés] hiba:', e.message); fs.rmSync(tmp, { force: true }) }
}
module.exports = { mentes };
if (require.main === module) mentes();
