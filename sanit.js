// A szlájd szerkesztő HTML-jének tisztítása: csak engedélyezett címkék és stílusok maradnak.
const CIMKE = new Set(['div', 'p', 'br', 'b', 'strong', 'i', 'em', 'u', 's', 'strike', 'span', 'h1', 'h2', 'h3', 'ul', 'ol', 'li', 'a']);
const ATIR = { strike: 's' };
const STILUS = {
  'font-size': v => /^\d{1,3}(\.\d+)?px$/.test(v) && parseFloat(v) >= 8 && parseFloat(v) <= 200,
  'color': v => /^(#[0-9a-f]{3,8}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(,\s*[\d.]+\s*)?\)|[a-z]{3,20})$/i.test(v),
  'text-align': v => /^(left|center|right|justify)$/.test(v),
  'margin-top': v => /^-?\d{1,3}(\.\d+)?(px)?$/.test(v) && Math.abs(parseFloat(v)) <= 300,
  'margin-bottom': v => /^-?\d{1,3}(\.\d+)?(px)?$/.test(v) && Math.abs(parseFloat(v)) <= 300,
  'line-height': v => /^\d(\.\d+)?$/.test(v) || /^\d{1,3}px$/.test(v),
  'letter-spacing': v => /^-?\d(\.\d+)?px$/.test(v),
  'font-weight': v => /^(normal|bold|[1-9]00)$/.test(v),
  'font-style': v => /^(normal|italic)$/.test(v),
  'text-decoration': v => /^(none|underline|line-through|underline line-through|line-through underline)$/.test(v),
  'text-decoration-line': v => /^(none|underline|line-through|underline line-through|line-through underline)$/.test(v),
};
const he = s => String(s).replace(/&(?!(?:[a-z]+|#\d+|#x[0-9a-f]+);)/gi, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function stilus(s) {
  const ki = [];
  for (const d of String(s || '').split(';')) {
    const i = d.indexOf(':'); if (i < 0) continue;
    const p = d.slice(0, i).trim().toLowerCase(), v = d.slice(i + 1).trim().replace(/\s+/g, ' ');
    if (STILUS[p] && STILUS[p](v)) ki.push(`${p}:${v}`);
  }
  return ki.join(';');
}
function tiszta(h, max = 8000) {
  h = String(h ?? '').slice(0, max * 3).replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|iframe|object|embed|template|svg)\b[\s\S]*?<\/\1\s*>/gi, '');
  const nyitott = [];
  let ki = '';
  for (const resz of h.split(/(<\/?[a-z][^>]*>)/i)) {
    if (!resz) continue;
    const m = resz.match(/^<(\/)?([a-z0-9]+)\b([^>]*?)(\/)?\s*>$/i);
    if (!m) { ki += he(resz.replace(/</g, '&lt;')); continue; }
    let [, zar, cimke, attr] = m; cimke = cimke.toLowerCase(); cimke = ATIR[cimke] || cimke;
    if (!CIMKE.has(cimke)) continue;
    if (zar) { const i = nyitott.lastIndexOf(cimke); if (i >= 0) { while (nyitott.length > i) ki += `</${nyitott.pop()}>` } continue; }
    if (cimke === 'br') { ki += '<br>'; continue; }
    let a = '';
    const st = stilus((attr.match(/\sstyle\s*=\s*("([^"]*)"|'([^']*)')/i) || [])[2] ?? (attr.match(/\sstyle\s*=\s*'([^']*)'/i) || [])[1]);
    if (st) a += ` style="${st}"`;
    if (cimke === 'a') {
      const hr = ((attr.match(/\shref\s*=\s*(?:"([^"]*)"|'([^']*)')/i) || []).slice(1).find(Boolean) || '').trim();
      if (/^(#|\/(?!\/)|https?:\/\/|mailto:)/i.test(hr) && !/["'<>\s]/.test(hr)) a += ` href="${hr}"`;
    }
    ki += `<${cimke}${a}>`; nyitott.push(cimke);
  }
  while (nyitott.length) ki += `</${nyitott.pop()}>`;
  return ki.slice(0, max);
}
const szovegbol = h => String(h || '').replace(/<br\s*\/?>|<\/(p|div|h\d|li)>/gi, ' ').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
module.exports = { tiszta, szovegbol };
