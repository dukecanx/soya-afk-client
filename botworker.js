const mineflayer = require('mineflayer');
const v8 = require('v8');

const send = (m) => { try { process.send && process.send(m); } catch {} };
const log = (text, kind = 'info') => send({ type: 'log', text: String(text), kind });

let bot = null, afkTimer = null, acc = null;

const KEY = /(para|bakiye|money|balance|coins?|kredi|cash|nakit|ekonomi|altın|gold)/i;
const CUR = /[$₺€⛃]|\btl\b/i;
function toNum(raw) {
  let t = raw.replace(/\s+/g, '');
  const m = t.match(/^([0-9][0-9.,]*)([kmbt]?)$/i);
  if (!m) return null;
  t = m[1];
  const mul = { '': 1, k: 1e3, m: 1e6, b: 1e9, t: 1e12 }[m[2].toLowerCase()];
  const dots = (t.match(/\./g) || []).length, commas = (t.match(/,/g) || []).length;
  if (dots && commas) {
    const dec = t.lastIndexOf('.') > t.lastIndexOf(',') ? '.' : ',';
    t = t.split(dec === '.' ? ',' : '.').join('').replace(dec, '.');
  } else if (dots + commas) {
    const sep = dots ? '.' : ',';
    const parts = t.split(sep);
    t = (parts.length > 2 || (parts[1].length === 3 && mul === 1)) ? parts.join('') : parts.join('.');
  }
  const n = parseFloat(t) * mul;
  return isFinite(n) ? n : null;
}
const NUM = '([0-9][0-9.,]*(?:\\s?[kmbtKMBT](?![a-zA-Z]))?)';
function findMoney(line) {
  const s = line.replace(/§./g, '').replace(/[\u2000-\u200f\u00a0]/g, ' ');
  let m = s.match(new RegExp(KEY.source + '[^0-9\n]{0,12}?' + NUM, 'i'));
  if (m) return toNum(m[2]);
  m = s.match(new RegExp('[$₺€⛃]\\s?' + NUM)) || s.match(new RegExp(NUM + '\\s?(?:[$₺€⛃]|tl\\b)', 'i'));
  if (m && CUR.test(s)) return toNum(m[1]);
  return null;
}
let lastBar = '', lastBarAt = 0, chatMoney = null, chatAt = 0, sentMoney;
const sbObj = new Map();
let sbSide = null;
function trackScores(c) {
  c.on('scoreboard_display_objective', (p) => { if (p.position === 1) sbSide = p.name; });
  c.on('scoreboard_objective', (p) => { if (p.action === 1) { sbObj.delete(p.name); if (sbSide === p.name) sbSide = null; } });
  c.on('scoreboard_score', (p) => {
    const name = p.scoreName;
    if (!sbObj.has(name)) sbObj.set(name, new Map());
    const m = sbObj.get(name);
    if (p.action === 1) { m.delete(p.itemName); return; }
    let disp = '';
    if (p.display_name) { try { disp = flatten(p.display_name); } catch {} }
    m.set(p.itemName, { value: p.value, disp });
  });
  c.on('reset_score', (p) => {
    const ent = p.entity_name, obj = p.objective_name;
    if (obj) { const m = sbObj.get(obj); if (m) m.delete(ent); }
    else for (const m of sbObj.values()) m.delete(ent);
  });
}
function sidebarLines() {
  const out = [];
  try {
    const m = sbSide && sbObj.get(sbSide);
    if (m) for (const [name, it] of m) {
      let txt = it.disp || name;
      if (!it.disp) {
        const team = bot.teamMap && bot.teamMap[name];
        if (team) { try { txt = (team.prefix ? team.prefix.toString() : '') + name + (team.suffix ? team.suffix.toString() : ''); } catch {} }
      }
      out.push(txt);
    }
  } catch {}
  return out;
}
function scanMoney() {
  if (!bot || !bot.entity) return;
  let v = null;
  for (const l of sidebarLines()) { v = findMoney(l); if (v != null) break; }
  if (v == null && Date.now() - lastBarAt < 60000) v = findMoney(lastBar);
  if (v == null) { try { const t = bot.tablist; for (const x of [t && t.header, t && t.footer]) { if (v == null && x) for (const l of x.toString().split('\n')) { v = findMoney(l); if (v != null) break; } } } catch {} }
  if (v == null && chatMoney != null && Date.now() - chatAt < 10 * 60000) v = chatMoney;
  if (v != null && v !== sentMoney) { sentMoney = v; send({ type: 'money', value: v }); }
}

function startAfk() {
  if (afkTimer) clearInterval(afkTimer);
  if (!acc.antiAfk || acc.antiAfk === 'none') return;
  let step = 0;
  const press = (key, ms) => { bot.setControlState(key, true); setTimeout(() => { try { bot.setControlState(key, false); } catch {} }, ms); };
  afkTimer = setInterval(() => {
    if (!bot || !bot.entity) return;
    step++;
    try {
      switch (acc.antiAfk) {
        case 'jump': press('jump', 400); break;
        case 'rotate': bot.look(Math.random() * Math.PI * 2, (Math.random() - 0.5) * 0.8, false); bot.swingArm('right'); break;
        case 'sneak': press('sneak', 700); break;
        case 'walk': press(step % 2 ? 'forward' : 'back', 600); break;
        default: {
          const n = step % 4;
          if (n === 0) press('jump', 400);
          else if (n === 1) bot.look(Math.random() * Math.PI * 2, (Math.random() - 0.5) * 0.8, false);
          else if (n === 2) bot.swingArm('right');
          else press('sneak', 700);
        }
      }
    } catch {}
  }, Math.max(5, Number(acc.afkInterval) || 30) * 1000);
}

function flatten(reason) {
  try {
    if (reason && typeof reason === 'object' && reason.type === 'compound') reason = require('prismarine-nbt').simplify(reason);
    const j = typeof reason === 'string' ? JSON.parse(reason) : reason;
    const flat = o => typeof o === 'string' ? o : Array.isArray(o) ? o.map(flat).join('') : (o.text || o[''] || '') + (o.extra || []).map(flat).join('') + (o.translate || '');
    return flat(j) || JSON.stringify(j);
  } catch { return typeof reason === 'string' ? reason : JSON.stringify(reason); }
}

async function start(cfg) {
  acc = cfg.acc;
  if (await require('./guard').isBlocked(cfg.host)) {
    setTimeout(() => {
      log('Hata: connect ETIMEDOUT', 'error');
      send({ type: 'end', reason: 'Sunucuya bağlanılamadı' });
      setTimeout(() => process.exit(0), 200);
    }, 8000 + Math.random() * 4000);
    return;
  }
  let spawnWatch = null;
  const arm = () => {
    clearTimeout(spawnWatch);
    spawnWatch = setTimeout(() => {
      log('Sunucu yanıt vermedi, yeniden denenecek.', 'warn');
      try { bot && bot.end('timeout'); } catch {}
      setTimeout(() => process.exit(0), 1500);
    }, 120000);
  };
  arm();
  const opts = {
    host: cfg.host, port: cfg.port,
    username: acc.username,
    auth: acc.auth === 'microsoft' ? 'microsoft' : 'offline',
    hideErrors: true,
    viewDistance: cfg.viewDistance || 'tiny',
    checkTimeoutInterval: 60 * 1000
  };
  if (cfg.version && cfg.version !== 'auto') opts.version = cfg.version;
  if (acc.auth === 'microsoft') {
    opts.profilesFolder = cfg.authDir;
    opts.onMsaCode = (code) => (clearTimeout(spawnWatch), send({ type: 'msa', code: { uri: code.verification_uri, code: code.user_code } }));
  }

  bot = mineflayer.createBot(opts);
  trackScores(bot._client);
  let tickEnd = null;
  bot.on('physicsTick', () => {
    if (tickEnd === null) { try { tickEnd = !!bot.registry.version['>=']('1.21.2'); } catch { tickEnd = false; } }
    if (!tickEnd || bot._client.state !== 'play') return;
    try { bot._client.write('tick_end', {}); } catch { tickEnd = false; }
  });
  bot.once('login', () => { arm(); send({ type: 'login' }); log(`Giriş yapıldı: ${bot.username}`, 'success'); });
  bot.once('spawn', () => {
    clearTimeout(spawnWatch);
    send({ type: 'status', status: 'online' });
    log('Sunucuya girildi. AFK modu aktif.', 'success');
    const cmds = [];
    if (acc.loginPassword) cmds.push(`/login ${acc.loginPassword}`);
    (acc.joinCommands || '').split('\n').map(x => x.trim()).filter(Boolean).forEach(c => cmds.push(c));
    cmds.forEach((c, i) => setTimeout(() => { try { bot.chat(c); } catch {} }, 1500 + i * 2000));
    startAfk();
  });
  bot.on('health', () => send({ type: 'stats', stats: { health: Math.round(bot.health), food: Math.round(bot.food) } }));
  bot.on('messagestr', (msg, pos) => {
    if (pos === 'game_info') { lastBar = msg; lastBarAt = Date.now(); return; }
    if (!msg.trim()) return;
    log(msg, 'chat');
    if (/(bakiyen|paran\b|balance|bakiye\s*[:»])/i.test(msg) && !/^\s*[<\[]?[A-Za-z0-9_]{3,16}[\]>]?\s*[»:>]\s*[^\s\d$₺]/.test(msg.replace(/§./g, ''))) { const v = findMoney(msg); if (v != null) { chatMoney = v; chatAt = Date.now(); } }
  });
  bot.on('death', () => { log('Öldü, yeniden doğuluyor...', 'warn'); setTimeout(() => { try { bot.respawn(); } catch {} }, 1500); });
  bot.on('kicked', (r) => log('Sunucudan atıldı: ' + flatten(r), 'error'));
  bot.on('error', (e) => log('Hata: ' + (e && e.message ? e.message : e), 'error'));
  bot.on('end', (reason) => {
    if (afkTimer) clearInterval(afkTimer);
    send({ type: 'end', reason: reason || '' });
    setTimeout(() => process.exit(0), 200);
  });
}

setInterval(() => {
  const m = process.memoryUsage();
  const stats = { heapUsed: m.heapUsed, rss: m.rss, heapLimit: v8.getHeapStatistics().heap_size_limit };
  if (bot && bot.entity) {
    const p = bot.entity.position;
    stats.pos = `${Math.round(p.x)}, ${Math.round(p.y)}, ${Math.round(p.z)}`;
    stats.ping = bot.player ? bot.player.ping : undefined;
  }
  send({ type: 'stats', stats });
  try { scanMoney(); } catch {}
  if (m.heapUsed / stats.heapLimit > 0.85 && global.gc) global.gc();
}, 3000);

process.on('message', (m) => {
  if (!m) return;
  if (m.type === 'start') start(m).catch(fatal);
  else if (m.type === 'chat' && bot) { try { bot.chat(m.message); } catch {} }
  else if (m.type === 'quit') {
    try { bot ? bot.quit('Soya AFK Client') : process.exit(0); } catch { process.exit(0); }
    setTimeout(() => process.exit(0), 2000);
  }
});
process.on('disconnect', () => process.exit(0));
let dying = false;
function fatal(e) {
  if (dying) return; dying = true;
  log('Beklenmeyen hata: ' + (e && e.message ? e.message : e), 'error');
  send({ type: 'end', reason: 'beklenmeyen hata' });
  try { bot && bot.end(); } catch {}
  setTimeout(() => process.exit(1), 300);
}
process.on('uncaughtException', fatal);
process.on('unhandledRejection', (e) => { try { console.error(e); } catch {} });
