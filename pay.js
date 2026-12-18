// Online fizetés: Barion és SimplePay (v2). Mindkettő csak akkor aktív, ha a kulcsok a .env-ben szerepelnek.
//   Barion:    BARION_POSKEY, BARION_PAYEE (a Barion-tárcád e-mail címe), BARION_ENV=prod (alapból teszt)
//   SimplePay: SIMPLEPAY_MERCHANT, SIMPLEPAY_SECRET, SIMPLEPAY_ENV=live (alapból sandbox)
const crypto = require('crypto');
const env = k => (process.env[k] || '').trim();

async function kerj(url, opt) {
  const r = await fetch(url, { ...opt, signal: AbortSignal.timeout(20000) });
  const szoveg = await r.text(); return { r, szoveg };
}

// ================= Barion =================
const barionBe = () => !!(env('BARION_POSKEY') && env('BARION_PAYEE'));
const barionProd = () => env('BARION_ENV') === 'prod';
const barionBase = () => (env('BARION_BASE') || (barionProd() ? 'https://api.barion.com' : 'https://api.test.barion.com')).replace(/\/$/, '');
const barionKapu = () => env('BARION_GATEWAY') || (barionProd() ? 'https://secure.barion.com/Pay' : 'https://secure.test.barion.com/Pay');
async function barionStart(r, alap) {
  const osszeg = r.osszeg, ref = 'KS-' + r.id + '-' + Date.now().toString(36);
  const body = {
    POSKey: env('BARION_POSKEY'), PaymentType: 'Immediate', PaymentWindow: '00:45:00', GuestCheckout: true, FundingSources: ['All'],
    PaymentRequestId: ref, PayerHint: r.email, Locale: 'hu-HU', OrderNumber: String(r.id), Currency: 'HUF',
    RedirectUrl: `${alap}/fizetes/barion/vissza?rendeles=${r.id}&t=${r.token}`, CallbackUrl: `${alap}/fizetes/barion/callback`,
    Transactions: [{ POSTransactionId: ref + '-1', Payee: env('BARION_PAYEE'), Total: osszeg, Comment: 'KockaStudio rendelés #' + r.id,
      Items: [{ Name: 'KockaStudio rendelés #' + r.id, Description: r.tetelek.map(t => t.nev + ' x' + t.db).join(', ').slice(0, 480), Quantity: 1, Unit: 'db', UnitPrice: osszeg, ItemTotal: osszeg }] }],
  };
  const { r: v, szoveg } = await kerj(barionBase() + '/v2/Payment/Start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  let j; try { j = JSON.parse(szoveg) } catch { throw new Error('A Barion hibás választ adott (HTTP ' + v.status + ')') }
  if (!v.ok || !j.PaymentId || (j.Errors && j.Errors.length)) throw new Error('Barion hiba: ' + ((j.Errors || [])[0]?.Description || (j.Errors || [])[0]?.Title || 'HTTP ' + v.status));
  return { azon: j.PaymentId, url: j.GatewayUrl || `${barionKapu()}?id=${j.PaymentId}` };
}
// a státuszt mindig a Barion API-tól kérdezzük le, a callback tartalmának nem hiszünk
async function barionAllapot(paymentId) {
  const u = `${barionBase()}/v2/Payment/GetPaymentState?POSKey=${encodeURIComponent(env('BARION_POSKEY'))}&PaymentId=${encodeURIComponent(paymentId)}`;
  const { r: v, szoveg } = await kerj(u, { method: 'GET' }); let j; try { j = JSON.parse(szoveg) } catch { throw new Error('A Barion hibás választ adott') }
  if (!v.ok) throw new Error('Barion hiba: HTTP ' + v.status);
  const s = j.Status, ok = s === 'Succeeded';
  return { ok, vege: ok || ['Canceled', 'Failed', 'Expired'].includes(s), status: s, total: j.Total ?? j.Transactions?.[0]?.Total, fizetve: j.Transactions?.[0]?.Total };
}

// ================= SimplePay v2 =================
const spBe = () => !!(env('SIMPLEPAY_MERCHANT') && env('SIMPLEPAY_SECRET'));
const spBase = () => (env('SIMPLEPAY_BASE') || (env('SIMPLEPAY_ENV') === 'live' ? 'https://secure.simplepay.hu/payment/v2' : 'https://sandbox.simplepay.hu/payment/v2')).replace(/\/$/, '');
const alair = szoveg => crypto.createHmac('sha384', env('SIMPLEPAY_SECRET')).update(szoveg).digest('base64');
const alairOk = (szoveg, s) => { const a = Buffer.from(alair(szoveg)), b = Buffer.from(String(s || '')); return a.length === b.length && crypto.timingSafeEqual(a, b) };
const iso = ms => new Date(ms).toISOString().slice(0, 19) + '+00:00';
async function spHivas(ut, obj) {
  const body = JSON.stringify(obj);
  const { r: v, szoveg } = await kerj(spBase() + ut, { method: 'POST', headers: { 'Content-Type': 'application/json', Signature: alair(body) }, body });
  const s = v.headers.get('signature'); if (!alairOk(szoveg, s)) throw new Error('A SimplePay válasz aláírása érvénytelen (HTTP ' + v.status + ')');
  return JSON.parse(szoveg);
}
async function spStart(r, alap, orderRef) {
  const j = await spHivas('/start', { salt: crypto.randomBytes(16).toString('hex'), merchant: env('SIMPLEPAY_MERCHANT'), orderRef, currency: 'HUF', customerEmail: r.email, language: 'HU',
    sdkVersion: 'KockaStudio-node/1.0', methods: ['CARD'], total: String(r.osszeg), timeout: iso(Date.now() + 30 * 60000), url: `${alap}/fizetes/simplepay/vissza` });
  if (j.errorCodes?.length || !j.paymentUrl) throw new Error('SimplePay hiba: ' + (j.errorCodes || []).join(', '));
  return { azon: orderRef, url: j.paymentUrl };
}
async function spAllapot(orderRef) {
  const j = await spHivas('/query', { salt: crypto.randomBytes(16).toString('hex'), merchant: env('SIMPLEPAY_MERCHANT'), orderRefs: [orderRef], detailed: false, refunds: false });
  const t = (j.transactions || [])[0]; if (!t) return { ok: false, vege: false, status: 'ISMERETLEN' };
  return { ok: t.status === 'FINISHED', vege: ['FINISHED', 'CANCELLED', 'TIMEOUT', 'NOTAUTHORIZED'].includes(t.status), status: t.status };
}
// a böngésző visszatérési címén kapott r és s paraméterek ellenőrzése
function spVissza(r, s) {
  let szoveg; try { szoveg = Buffer.from(String(r || ''), 'base64').toString('utf8') } catch { return null }
  if (!alairOk(szoveg, s)) return null; try { return JSON.parse(szoveg) } catch { return null }
}
// IPN: a nyers törzs aláírását ellenőrizzük, a válasz is aláírt
function spIpn(nyers, sig) {
  if (!alairOk(nyers, sig)) return null; let o; try { o = JSON.parse(nyers) } catch { return null }
  const valasz = JSON.stringify({ ...o, receiveDate: iso(Date.now()) }); return { o, valasz, alairas: alair(valasz) };
}

module.exports = { barionBe, barionStart, barionAllapot, spBe, spStart, spAllapot, spVissza, spIpn, alair };
