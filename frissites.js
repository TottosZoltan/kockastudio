// Frissítés: az új verzió zip-jét a frissites mappába téve csak a KÓDOT cseréli le.
// A te adataid érintetlenek maradnak: data (adatbázis), public/kepek (képtár), .env, backups, tools, node_modules.
const fs = require('fs'), path = require('path'), crypto = require('crypto'), { spawnSync } = require('child_process');
const D = __dirname, FR = path.join(D, 'frissites'), KESZ = path.join(FR, 'kesz'), BK = path.join(D, 'backups');
const VEDETT_ELSO = new Set(['data', 'backups', 'tools', 'node_modules', 'frissites', '.env', '.git', '.pw-ok']);
const vedett = rel => { const r = rel.split(path.sep).join('/'); return !!r && (VEDETT_ELSO.has(r.split('/')[0]) || r === 'public/kepek' || r.startsWith('public/kepek/')) };
const log = (...a) => console.log('[frissítés]', ...a);
const vege = (kod, ...a) => { if (a.length) console.log(...a); process.exit(kod) };
const bajt = f => { try { return crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex') } catch { return '' } };
const ver = d => { try { return fs.readFileSync(path.join(d, 'verzio.txt'), 'utf8').trim() || 'ismeretlen' } catch { return 'ismeretlen' } };
// saját bejárás (a cpSync nem másol egy mappát a saját almappájába, a mentés pedig a backups-ba kerül)
function masol(forras, cel, gyoker = forras) {
  fs.mkdirSync(cel, { recursive: true });
  for (const e of fs.readdirSync(forras, { withFileTypes: true })) {
    const s = path.join(forras, e.name);
    if (vedett(path.relative(gyoker, s))) continue;
    const c = path.join(cel, e.name);
    if (e.isDirectory()) masol(s, c, gyoker); else fs.copyFileSync(s, c);
  }
}

fs.mkdirSync(FR, { recursive: true });
const zipek = fs.readdirSync(FR).filter(f => /\.zip$/i.test(f)).map(f => ({ f, t: fs.statSync(path.join(FR, f)).mtimeMs })).sort((a, b) => b.t - a.t);
if (!zipek.length) vege(1, `\nNincs új verzió. Másold az új kockastudio-szerver-v….zip fájlt ebbe a mappába:\n  ${FR}\nmajd indítsd újra a frissítést.\n`);
const zip = path.join(FR, zipek[0].f), ki = path.join(FR, '_ki');
log('Új verzió:', zipek[0].f);

// kicsomagolás
fs.rmSync(ki, { recursive: true, force: true }); fs.mkdirSync(ki, { recursive: true });
const k = process.platform === 'win32'
  ? spawnSync('powershell', ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${zip.replace(/'/g, "''")}' -DestinationPath '${ki.replace(/'/g, "''")}' -Force`], { stdio: 'inherit' })
  : spawnSync('unzip', ['-q', '-o', zip, '-d', ki], { stdio: 'inherit' });
if (k.status !== 0) { fs.rmSync(ki, { recursive: true, force: true }); vege(1, 'A zip kicsomagolása nem sikerült.') }
const gyoker = [ki, ...fs.readdirSync(ki).map(n => path.join(ki, n))].find(p => { try { return fs.statSync(p).isDirectory() && fs.existsSync(path.join(p, 'server.js')) } catch { return false } });
let pj; try { pj = JSON.parse(fs.readFileSync(path.join(gyoker || ki, 'package.json'), 'utf8')) } catch {}
if (!gyoker || pj?.name !== 'kockastudio') { fs.rmSync(ki, { recursive: true, force: true }); vege(1, 'Ez a zip nem KockaStudio szerver csomag, nem nyúltam semmihez.') }
const ujVer = ver(gyoker);
log('Verzió:', ver(D), '→', ujVer);

// biztonsági mentés: adatbázis + a jelenlegi kód (visszaállítható)
try { require('./mentes').mentes() } catch (e) { log('Az adatmentés nem sikerült:', e.message); vege(1, 'Biztonsági mentés nélkül nem frissítek. Semmi nem változott.') }
const most = new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');
const kodMent = path.join(BK, 'kod-' + most); masol(D, kodMent);
fs.readdirSync(BK).filter(f => /^kod-/.test(f)).sort().slice(0, -3).forEach(f => fs.rmSync(path.join(BK, f), { recursive: true, force: true }));
log('Az eddigi kód mentve:', path.relative(D, kodMent));

// csere (a védett mappák kimaradnak)
const pjElobb = bajt(path.join(D, 'package.json')) + bajt(path.join(D, 'package-lock.json'));
masol(gyoker, D);
const pjUtan = bajt(path.join(D, 'package.json')) + bajt(path.join(D, 'package-lock.json'));
if (pjElobb !== pjUtan || !fs.existsSync(path.join(D, 'node_modules', 'express'))) { log('Függőségek telepítése…'); spawnSync('npm', ['install'], { cwd: D, stdio: 'inherit', shell: true }) }

// ellenőrzés: ha a kód hibás, automatikusan visszaáll az előző
const hibas = ['server.js', 'db.js', 'shop.js', 'online.js'].filter(f => fs.existsSync(path.join(D, f)) && spawnSync(process.execPath, ['--check', path.join(D, f)]).status !== 0);
if (hibas.length) { masol(kodMent, D); fs.rmSync(ki, { recursive: true, force: true }); vege(1, `Hiba az új kódban (${hibas.join(', ')}), visszaállítottam az előző verziót. Az adataid érintetlenek.`) }

fs.mkdirSync(KESZ, { recursive: true }); fs.renameSync(zip, path.join(KESZ, zipek[0].f)); fs.rmSync(ki, { recursive: true, force: true });
vege(0, `\nKész: ${ujVer} verzió van telepítve. Az adatbázisod, a képtárad és a .env fájlod érintetlen maradt.\nIndítsd újra a boltot (online.bat vagy start.bat), az adatbázis magától kiegészül az újdonságokhoz.\n`);
