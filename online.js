// A bolt nyilvános üzemmódja az otthoni gépről: ingyenes Cloudflare-alagút + a szerver + napi mentés.
// Nem kell port-átirányítás vagy router-beállítás, és a szerver csak a saját gépen figyel (127.0.0.1),
// kívülről kizárólag az alagúton át érhető el.
const { spawn } = require('child_process'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const D = __dirname, ENV = path.join(D, '.env'), PORT = +process.env.PORT || 3000;
const log = (...a) => console.log('[online]', ...a), alszik = ms => new Promise(r => setTimeout(r, ms));

// ---- .env: létrehozás és erős admin jelszó (nyilvános címen a gyenge jelszó nem megengedett)
function envOlvas() { const o = {}; try { for (const l of fs.readFileSync(ENV, 'utf8').split(/\r?\n/)) { const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/); if (m) o[m[1]] = m[2] } } catch {} return o }
function envBeallit(kulcs, ertek) {
  let t = fs.existsSync(ENV) ? fs.readFileSync(ENV, 'utf8') : '';
  const re = new RegExp(`^\\s*${kulcs}\\s*=.*$`, 'm');
  t = re.test(t) ? t.replace(re, `${kulcs}=${ertek}`) : t + (t && !t.endsWith('\n') ? '\n' : '') + `${kulcs}=${ertek}\n`;
  fs.writeFileSync(ENV, t);
}
function jelszoEll() {
  if (!fs.existsSync(ENV) && fs.existsSync(path.join(D, '.env.example'))) fs.copyFileSync(path.join(D, '.env.example'), ENV);
  const j = envOlvas().ADMIN_JELSZO || '';
  if (j.length >= 12 && j !== 'valami-eros-jelszo') return;
  const uj = crypto.randomBytes(10).toString('hex');
  envBeallit('ADMIN_JELSZO', uj);
  console.log('\n==================================================================');
  console.log(' Az admin jelszó gyenge volt vagy hiányzott, ezt az újat állítottam be:');
  console.log('   ' + uj);
  console.log(' Írd fel, a .env fájlban is megtalálod (ADMIN_JELSZO).');
  console.log('==================================================================\n');
}

// ---- cloudflared (egyetlen fájl, a hivatalos GitHub-kiadásból töltjük le egyszer)
async function cloudflaredFajl() {
  if (process.env.CLOUDFLARED) return process.env.CLOUDFLARED;
  const win = process.platform === 'win32', nev = win ? 'cloudflared.exe' : 'cloudflared', cel = path.join(D, 'tools', nev);
  if (fs.existsSync(cel)) return cel;
  const kiadas = win && process.arch === 'x64' ? 'cloudflared-windows-amd64.exe' : process.platform === 'linux' && process.arch === 'x64' ? 'cloudflared-linux-amd64'
    : process.platform === 'linux' && process.arch === 'arm64' ? 'cloudflared-linux-arm64' : null;
  if (!kiadas) { console.log('Ezen a rendszeren telepítsd a cloudflared-et (macOS: brew install cloudflared), majd futtasd újra.'); process.exit(1) }
  log('A cloudflared letöltése (egyszeri, kb. 40 MB)…');
  const r = await fetch(`https://github.com/cloudflare/cloudflared/releases/latest/download/${kiadas}`);
  if (!r.ok) throw new Error('Nem sikerült letölteni a cloudflared-et: HTTP ' + r.status);
  fs.mkdirSync(path.dirname(cel), { recursive: true });
  fs.writeFileSync(cel, Buffer.from(await r.arrayBuffer())); if (!win) fs.chmodSync(cel, 0o755);
  return cel;
}

// ---- alagút: állandó (TUNNEL_TOKEN + SITE_URL a .env-ben) vagy ideiglenes trycloudflare-cím
function alagut(bin, env) {
  return new Promise((ok, nem) => {
    const allando = !!env.TUNNEL_TOKEN;
    if (allando && !/^https:\/\//.test(env.SITE_URL || '')) return nem(new Error('Állandó alagúthoz a .env-ben a SITE_URL is kell (https://…)'));
    const args = allando ? ['tunnel', '--no-autoupdate', 'run', '--token', env.TUNNEL_TOKEN] : ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${PORT}`];
    const p = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let kesz = false, puf = '';
    const vege = new Promise(r => p.on('exit', c => { r(c); if (!kesz) { kesz = true; nem(new Error('A cloudflared leállt indulás közben (kód: ' + c + ')')) } }));
    const hiv = setTimeout(() => { if (!kesz) { kesz = true; p.kill(); nem(new Error('Az alagút 60 másodperc alatt sem indult el')) } }, 60000);
    const feldolgoz = d => {
      puf = (puf + d).slice(-4000);
      if (kesz) return;
      const m = allando ? (/Registered tunnel connection/.test(puf) && [env.SITE_URL.replace(/\/$/, '')]) : puf.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
      if (m) { kesz = true; clearTimeout(hiv); ok({ url: m[0], proc: p, vege }) }
    };
    p.stdout.on('data', feldolgoz); p.stderr.on('data', feldolgoz);
  });
}

function szerver(url, env) {
  const p = spawn(process.execPath, ['server.js'], { cwd: D, stdio: 'inherit',
    env: { ...process.env, ...env, SITE_URL: url, TRUST_PROXY: '1', HOST: '127.0.0.1', PORT: String(PORT) } });
  return { proc: p, vege: new Promise(r => p.on('exit', r)) };
}

// a bolt és az admin megnyitása az alapértelmezett böngészőben, amint a nyilvános cím már válaszol
async function megnyit(url) {
  await alszik(8000); // az új címnek pár másodperc, mire él
  for (let i = 0; i < 30; i++) {
    try { if ((await fetch(url, { signal: AbortSignal.timeout(5000) })).ok) break } catch {}
    await alszik(2000);
  }
  for (const u of [url, url + '/admin']) {
    const [p, a] = process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', u]] : [process.platform === 'darwin' ? 'open' : 'xdg-open', [u]];
    spawn(p, a, { stdio: 'ignore', detached: true }).on('error', () => log('Nem tudtam megnyitni:', u)).unref();
    await alszik(1000);
  }
}

(async () => {
  let megnyitva = false;
  jelszoEll();
  const { mentes } = require('./mentes'); mentes(); setTimeout(mentes, 60000).unref(); setInterval(mentes, 6 * 36e5).unref();
  const bin = await cloudflaredFajl();
  let leall = false;
  const le = () => { leall = true; process.exit(0) };
  process.on('SIGINT', le); process.on('SIGTERM', le);
  while (!leall) {
    const env = envOlvas();
    let t, s;
    try {
      log('Alagút indítása…'); t = await alagut(bin, env);
      console.log('\n==================================================================');
      console.log(' A bolt elérhető:  ' + t.url);
      console.log(' Admin:            ' + t.url + '/admin');
      if (!env.TUNNEL_TOKEN) console.log(' (Ideiglenes cím: a gép vagy a program újraindításakor új cím lesz.)');
      console.log('==================================================================\n');
      s = szerver(t.url, env);
      if (!megnyitva) { megnyitva = true; megnyit(t.url) }
      await Promise.race([t.vege, s.vege]);
      log('Valami leállt, újraindítom az egészet…');
    } catch (e) { log('Hiba:', e.message) }
    try { t?.proc.kill() } catch {} try { s?.proc.kill() } catch {}
    await alszik(5000);
  }
})();
