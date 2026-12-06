const dns = require('dns').promises;

const OFFICIAL = 'play.soyanetwork.com';
const LIST = ['bW9jLmNtdGluZXo=', 'dGVuLnN1dGlsdGZhcmM=', 'bW9jLnN1dGlsdGZhcmM=']
  .map(s => Buffer.from(s, 'base64').toString().split('').reverse().join(''));

const norm = h => String(h || '').trim().toLowerCase().replace(/\.$/, '');
const nameBlocked = h => { h = norm(h); return LIST.some(d => h === d || h.endsWith('.' + d)); };

async function resolveAll(host) {
  const out = new Set();
  if (require('net').isIP(host)) { out.add(host); return out; }
  const names = [host];
  try { (await dns.resolveSrv('_minecraft._tcp.' + host)).forEach(r => names.push(r.name)); } catch {}
  for (const n of names) {
    if (nameBlocked(n)) out.add('blocked');
    try { (await dns.resolve4(n)).forEach(ip => out.add(ip)); } catch {}
  }
  return out;
}

let blockedIps = null;
async function getBlockedIps() {
  if (blockedIps) return blockedIps;
  const set = new Set();
  for (const d of LIST) for (const h of [d, 'play.' + d, 'mc.' + d]) (await resolveAll(h)).forEach(ip => set.add(ip));
  set.delete('blocked');
  return (blockedIps = set);
}

async function isBlocked(host) {
  host = norm(host);
  if (host === OFFICIAL) return false;
  if (nameBlocked(host)) return true;
  try {
    const target = await resolveAll(host);
    if (target.has('blocked')) return true;
    const bad = await getBlockedIps();
    for (const ip of target) if (bad.has(ip)) return true;
  } catch {}
  return false;
}

module.exports = { isBlocked, nameBlocked };
