const fs = require('fs');
const path = require('path');
const http = require('http');
const v8 = require('v8');
const os = require('os');
const crypto = require('crypto');
const express = require('express');
const { WebSocketServer } = require('ws');
const { fork } = require('child_process');

const SERVER_HOST = process.env.SOYA_TEST_HOST || 'play.soyanetwork.com';
const SERVER_PORT = Number(process.env.SOYA_TEST_PORT) || 25565;
const MAX_ACCOUNTS = 10;
const PER_IP = 5;
function parseProxy(str) {
  const t = String(str || '').trim();
  if (!t) return null;
  const m = t.match(/^(?:(socks5|socks4|socks|http|https):\/\/)?(?:([^:@\s]+)(?::([^@\s]*))?@)?([A-Za-z0-9.\-]+|\[[0-9a-fA-F:]+\]):(\d{1,5})$/i);
  if (!m) {
    const c = t.split(':');
    if (c.length === 4 && /^\d+$/.test(c[1])) return { type: 'socks5', user: c[2], pass: c[3], host: c[0], port: Number(c[1]) };
    return undefined;
  }
  const port = Number(m[5]);
  if (port < 1 || port > 65535) return undefined;
  const type = (m[1] || 'socks5').toLowerCase().replace(/^socks$/, 'socks5').replace(/^https$/, 'http');
  return { type, user: m[2] ? decodeURIComponent(m[2]) : '', pass: m[3] ? decodeURIComponent(m[3]) : '', host: m[4].replace(/^\[|\]$/g, ''), port };
}
const ipKey = (acc) => { const p = parseProxy(acc.proxy); return p ? p.host.toLowerCase() : 'direct'; };
const proxyLabel = (acc) => { const p = parseProxy(acc.proxy); return p ? `${p.host}:${p.port}` : ''; };
function ipCheck(acc, ignoreId) {
  const k = ipKey(acc);
  const n = data.accounts.filter(a => a.id !== ignoreId && ipKey(a) === k).length;
  if (n < PER_IP) return null;
  return k === 'direct' ? `Kendi IP'nden en fazla ${PER_IP} hesap girebilir. Bu hesap için Gelişmiş'ten bir proxy ekle.` : `Bu proxy'de zaten ${PER_IP} hesap var. Başka bir proxy kullan.`;
}
const DATA_DIR = process.env.SOYA_DATA_DIR || __dirname;
fs.mkdirSync(DATA_DIR, { recursive: true });
const DATA_FILE = path.join(DATA_DIR, 'data.json');
const AUTH_DIR = path.join(DATA_DIR, 'auth-cache');
const TOKEN = process.env.SOYA_TOKEN || crypto.randomBytes(16).toString('hex');
const APP_VERSION = process.env.SOYA_VERSION || require('./package.json').version;

try { os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL); } catch {}
const parent = process.parentPort || null;
function toParent(msg) { if (parent) parent.postMessage(msg); }

const VERSIONS = ['1.21.4','1.21.11','1.21.8','1.21.1','1.20.6','1.20.4','1.20.1','1.19.4','1.18.2','1.17.1','1.16.5','1.12.2','1.8.9'];
const DEFAULT_SETTINGS = {
  version: '1.21.4',
  preventSleep: true,
  launchOnStartup: false,
  resumeBots: true
};

function loadData() {
  try {
    const d = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    return { settings: { ...DEFAULT_SETTINGS, ...d.settings }, accounts: d.accounts || [] };
  } catch {
    return { settings: { ...DEFAULT_SETTINGS }, accounts: [] };
  }
}
let data = loadData();
if (!VERSIONS.includes(data.settings.version)) data.settings.version = '1.21.4';
function saveData() {
  try {
    const tmp = DATA_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fs.renameSync(tmp, DATA_FILE);
  } catch (e) { console.error('Kaydedilemedi:', e.message); }
}

const runtime = new Map();
function rt(id) {
  if (!runtime.has(id)) runtime.set(id, { proc: null, status: 'offline', logs: [], msaCode: null, reconnectTimer: null, wantOnline: false, stats: {}, since: null });
  return runtime.get(id);
}
function log(id, text, kind = 'info') {
  const r = rt(id);
  const entry = { t: Date.now(), text: String(text), kind };
  r.logs.push(entry);
  if (r.logs.length > 300) r.logs.shift();
  broadcast({ type: 'log', id, entry });
}
function sess(id) {
  const acc = data.accounts.find(a => a.id === id);
  if (!acc) return null;
  if (!acc.session) acc.session = { startedAt: Date.now(), onlineMs: 0, moneyStart: null, money: null };
  return acc.session;
}
function newSession(id) {
  const acc = data.accounts.find(a => a.id === id);
  if (!acc) return;
  const r = rt(id);
  if (r.wantOnline && acc.session) return;
  if (r.onlineAt) r.onlineAt = Date.now();
  acc.session = { startedAt: Date.now(), onlineMs: 0, moneyStart: null, money: acc.session ? acc.session.money : null };
  dirty = true;
}
function closeOnline(id) {
  const r = rt(id), se = sess(id);
  if (r.onlineAt && se) { se.onlineMs += Date.now() - r.onlineAt; dirty = true; }
  r.onlineAt = null;
}
let dirty = false;
setInterval(() => {
  for (const [id, r] of runtime) if (r.onlineAt) { const se = sess(id); if (se) { se.onlineMs += Date.now() - r.onlineAt; r.onlineAt = Date.now(); dirty = true; } }
  if (dirty) { dirty = false; saveData(); }
}, 30000);
function setStatus(id, status) {
  const r = rt(id);
  if (status === 'online') { r.fails = 0; if (!r.onlineAt) { sess(id); r.onlineAt = Date.now(); } }
  else closeOnline(id);
  r.status = status;
  r.since = status === 'online' ? Date.now() : (status === 'offline' ? r.since : null);
  pushState();
}
function setWanted(id, on) {
  rt(id).wantOnline = on;
  const acc = data.accounts.find(a => a.id === id);
  if (acc && acc.wasOnline !== on) { acc.wasOnline = on; saveData(); }
}

function system() {
  let used = process.memoryUsage().heapUsed;
  for (const [, r] of runtime) if (r.proc && r.stats.heapUsed) used += r.stats.heapUsed;
  const p = profile();
  return { heapUsed: used, ramMb: p.perBotMb * Math.max(1, data.accounts.length), profile: p, version: APP_VERSION };
}

function publicState() {
  return {
    server: { host: SERVER_HOST, port: SERVER_PORT },
    max: MAX_ACCOUNTS,
    settings: data.settings,
    versions: VERSIONS,
    serverInfo,
    system: system(),
    accounts: data.accounts.map(a => {
      const r = rt(a.id);
      const { loginPassword, proxy, ...rest } = a;
      const se = a.session || {};
      const onlineMs = (se.onlineMs || 0) + (r.onlineAt ? Date.now() - r.onlineAt : 0);
      return { ...rest, hasLoginPassword: !!loginPassword, hasProxy: !!proxy, proxyLabel: proxyLabel(a), hasMap: !!(r.map || r.book), status: r.status, msaCode: r.msaCode, stats: r.stats, since: r.since, afk: { onlineMs, startedAt: se.startedAt || null, money: se.money ?? null, gain: se.money != null && se.moneyStart != null ? se.money - se.moneyStart : null } };
    })
  };
}

function profile() {
  const totalMb = Math.round(os.totalmem() / 1048576);
  const cpus = os.cpus();
  const cores = cpus.length;
  const cpu = (cpus[0] && cpus[0].model || 'İşlemci').replace(/\s+/g, ' ').trim();
  const tier = totalMb < 6000 || cores <= 2 ? 'low' : totalMb < 12000 || cores <= 4 ? 'mid' : 'high';
  const share = { low: 0.2, mid: 0.25, high: 0.3 }[tier];
  const n = Math.max(1, data.accounts.length);
  const perBotMb = Math.max(512, Math.min(2048, Math.floor(totalMb * share / n / 64) * 64));
  return {
    tier, totalMb, cores, cpu, perBotMb,
    viewDistance: 'tiny',
    joinGapMs: { low: 8000, mid: 5000, high: 3000 }[tier]
  };
}
const perBotMb = () => profile().perBotMb;

function connect(id) {
  const acc = data.accounts.find(a => a.id === id);
  if (!acc) return;
  const r = rt(id);
  setWanted(id, true);
  if (r.reconnectTimer) { clearTimeout(r.reconnectTimer); r.reconnectTimer = null; }
  if (r.proc) return;

  const s = data.settings;
  setStatus(id, 'connecting');
  log(id, `${SERVER_HOST} adresine bağlanılıyor (${acc.auth === 'microsoft' ? 'Microsoft' : 'Crack'})...`);

  let proc;
  try {
    proc = fork(path.join(__dirname, 'botworker.js'), [], {
      execArgv: [`--max-old-space-size=${Math.min(4096, Math.round(perBotMb() * (r.memBoost || 1)))}`, '--expose-gc'],
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      stdio: ['ignore', 'ignore', 'pipe', 'ipc']
    });
  } catch (e) { log(id, 'Bot başlatılamadı: ' + e.message, 'error'); setStatus(id, 'offline'); scheduleReconnect(id); return; }
  r.proc = proc;
  let errTail = '';
  proc.stderr && proc.stderr.on('data', d => { errTail = (errTail + d).slice(-400); });
  let ended = false;

  proc.on('message', (m) => {
    if (r.proc !== proc) return;
    switch (m.type) {
      case 'log': log(id, m.text, m.kind); break;
      case 'login': r.msaCode = null; pushState(); break;
      case 'status': setStatus(id, m.status); break;
      case 'msa': r.msaCode = m.code; setStatus(id, 'auth'); log(id, `Microsoft girişi gerekli: ${m.code.uri} adresine git ve ${m.code.code} kodunu gir.`, 'warn'); break;
      case 'stats': r.stats = { ...r.stats, ...m.stats }; pushStateThrottled(); break;
      case 'map': r.map = m.map ? { data: m.map, at: Date.now() } : null; broadcast({ type: 'map', id, at: r.map ? r.map.at : 0 }); pushStateThrottled(); break;
      case 'book': r.book = m.book || null; broadcast({ type: 'map', id, at: Date.now() }); pushStateThrottled(); break;
      case 'money': { const se = sess(id); if (se && typeof m.value === 'number' && isFinite(m.value)) { if (se.moneyStart == null) se.moneyStart = m.value; se.money = m.value; dirty = true; pushStateThrottled(); } break; }
      case 'end': ended = true; log(id, 'Bağlantı kesildi' + (m.reason ? ` (${m.reason})` : ''), 'warn'); break;
    }
  });
  proc.on('exit', (code, signal) => {
    if (r.proc !== proc) return;
    r.proc = null;
    r.stats = {};
    r.map = null; r.book = null;
    if (!ended) {
      const oom = /heap out of memory|Allocation failed/i.test(errTail);
      if (oom) r.memBoost = Math.min(4, (r.memBoost || 1) * 1.5);
      log(id, oom ? 'RAM yetmedi, hesap otomatik olarak yeniden başlatılıyor.' : 'Bağlantı beklenmedik şekilde kesildi, yeniden bağlanılıyor.', 'warn');
    }
    setStatus(id, 'offline');
    scheduleReconnect(id);
  });
    try { os.setPriority(proc.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch {}
  const px = parseProxy(acc.proxy);
  if (px) log(id, `Proxy üzerinden bağlanılıyor: ${px.host}:${px.port}`);
  proc.send({ type: 'start', acc, proxy: px || null, host: SERVER_HOST, port: SERVER_PORT, version: VERSIONS.includes(s.version) ? s.version : '1.21.4', viewDistance: profile().viewDistance, authDir: AUTH_DIR });
}

function scheduleReconnect(id) {
  const acc = data.accounts.find(a => a.id === id);
  const r = rt(id);
  if (!acc || !r.wantOnline || !acc.autoReconnect) return;
  r.fails = (r.since && Date.now() - r.since > 120000) ? 0 : (r.fails || 0) + 1;
  const delay = Math.min(120, Math.max(5, Number(acc.reconnectDelay) || 15) * Math.min(4, Math.ceil(r.fails / 3) || 1));
  log(id, `${delay} sn sonra yeniden bağlanılacak...`);
  setStatus(id, 'waiting');
  r.reconnectTimer = setTimeout(() => { r.reconnectTimer = null; connect(id); }, delay * 1000);
}

function disconnect(id, remember = true) {
  const r = rt(id);
  if (remember) setWanted(id, false); else r.wantOnline = false;
  r.msaCode = null;
  if (r.reconnectTimer) { clearTimeout(r.reconnectTimer); r.reconnectTimer = null; }
  if (r.proc) { try { r.proc.send({ type: 'quit' }); } catch { r.proc.kill(); } }
  else setStatus(id, 'offline');
}

function restartOne(id) {
  const r = rt(id);
  log(id, 'Proxy değişti, yeniden bağlanılıyor...');
  if (r.proc) { const p = r.proc; r.proc = null; r.stats = {}; try { p.send({ type: 'quit' }); } catch { p.kill(); } }
  setTimeout(() => connect(id), 1500);
}
function restartRunning() {
  const running = data.accounts.filter(a => rt(a.id).proc);
  running.forEach((a, i) => setTimeout(() => {
    const r = rt(a.id);
    log(a.id, 'Yeni ayarlarla yeniden başlatılıyor...');
    if (r.proc) {
      const p = r.proc;
      r.proc = null; r.stats = {};
      try { p.send({ type: 'quit' }); } catch { p.kill(); }
    }
    setTimeout(() => connect(a.id), 1500);
  }, i * 3000));
}

setInterval(() => pushState(), 3000);

let serverInfo = { online: null };
function pingServer() {
  const t = Date.now();
  if (require('./guard').nameBlocked(SERVER_HOST)) { serverInfo = { online: false }; return; }
  try {
    require('minecraft-protocol').ping({ host: SERVER_HOST, port: SERVER_PORT, closeTimeout: 8000 }, (err, r) => {
      serverInfo = err || !r ? { online: false } : { online: true, players: r.players ? r.players.online : null, max: r.players ? r.players.max : null, ping: r.latency != null ? r.latency : Date.now() - t };
      pushState();
    });
  } catch { serverInfo = { online: false }; }
}
setTimeout(pingServer, 500);
setInterval(pingServer, 30000);

const app = express();
app.use(express.json());

app.use((req, res, next) => {
  const cookie = (req.headers.cookie || '').split(';').map(c => c.trim()).find(c => c.startsWith('soya='));
  if (cookie && cookie.slice(5) === TOKEN) return next();
  if (req.path === '/' && req.query.t === TOKEN) {
    res.setHeader('Set-Cookie', `soya=${TOKEN}; HttpOnly; SameSite=Strict; Path=/`);
    return res.redirect('/');
  }
  if (req.path === '/logo.png') return next();
  res.status(403).type('html').send('<body style="background:#08080a;color:#f6f6f7;font-family:Segoe UI;display:grid;place-items:center;height:100vh;margin:0"><div style="text-align:center"><img src="/logo.png" width="120"><h2>Bu panel sadece Soya AFK Client uygulamasında açılır.</h2></div></body>');
});
app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/state', (req, res) => res.json(publicState()));

app.put('/api/settings', (req, res) => {
  const b = req.body || {};
  const old = data.settings;
  data.settings = {
    version: VERSIONS.includes(b.version) ? b.version : old.version,
    preventSleep: b.preventSleep ?? old.preventSleep,
    launchOnStartup: b.launchOnStartup ?? old.launchOnStartup,
    resumeBots: b.resumeBots ?? old.resumeBots
  };
  saveData();
  toParent({ type: 'settings', settings: data.settings });
  const restarted = data.settings.version !== old.version;
  if (restarted) restartRunning();
  pushState();
  res.json({ ok: true, restarted });
});

function cleanAccount(body, existing = {}) {
  const acc = {
    id: existing.id || crypto.randomBytes(4).toString('hex'),
    username: String(body.username ?? existing.username ?? '').trim(),
    auth: body.auth === 'microsoft' ? 'microsoft' : 'offline',
    loginPassword: existing.loginPassword || '',
    joinCommands: String(body.joinCommands ?? existing.joinCommands ?? ''),
    antiAfk: ['mix', 'jump', 'rotate', 'sneak', 'walk', 'none'].includes(body.antiAfk) ? body.antiAfk : (existing.antiAfk || 'mix'),
    afkInterval: Number(body.afkInterval ?? existing.afkInterval ?? 30) || 30,
    autoReconnect: body.autoReconnect ?? existing.autoReconnect ?? true,
    reconnectDelay: Number(body.reconnectDelay ?? existing.reconnectDelay ?? 15) || 15,
    proxy: existing.proxy || '',
    wasOnline: existing.wasOnline || false,
    session: existing.session || undefined
  };
  if (typeof body.loginPassword === 'string' && body.loginPassword !== '••••') acc.loginPassword = body.loginPassword;
  if (typeof body.proxy === 'string' && body.proxy !== '••••') acc.proxy = body.proxy.trim();
  return acc;
}

app.post('/api/accounts', (req, res) => {
  if (data.accounts.length >= MAX_ACCOUNTS) return res.status(400).json({ error: `En fazla ${MAX_ACCOUNTS} hesap eklenebilir.` });
  const acc = cleanAccount(req.body || {});
  if (!acc.username) return res.status(400).json({ error: 'Kullanıcı adı / e-posta gerekli.' });
  if (acc.auth === 'offline' && !/^[A-Za-z0-9_]{3,16}$/.test(acc.username)) return res.status(400).json({ error: 'Kullanıcı adı 3-16 karakter olmalı (harf, rakam, _).' });
  if (acc.proxy && parseProxy(acc.proxy) === undefined) return res.status(400).json({ error: 'Proxy biçimi hatalı. Örnek: socks5://kullanici:sifre@1.2.3.4:1080' });
  const ipErr = ipCheck(acc); if (ipErr) return res.status(400).json({ error: ipErr });
  data.accounts.push(acc);
  saveData(); pushState(); res.json({ ok: true, id: acc.id });
});
app.put('/api/accounts/:id', (req, res) => {
  const i = data.accounts.findIndex(a => a.id === req.params.id);
  if (i < 0) return res.status(404).json({ error: 'Hesap bulunamadı.' });
  const next = cleanAccount(req.body || {}, data.accounts[i]);
  if (next.proxy && parseProxy(next.proxy) === undefined) return res.status(400).json({ error: 'Proxy biçimi hatalı. Örnek: socks5://kullanici:sifre@1.2.3.4:1080' });
  const ipErr = ipCheck(next, next.id); if (ipErr) return res.status(400).json({ error: ipErr });
  const proxyChanged = (next.proxy || '') !== (data.accounts[i].proxy || '');
  data.accounts[i] = next;
  if (proxyChanged && rt(next.id).proc) restartOne(next.id);
  saveData(); pushState(); res.json({ ok: true });
});
app.delete('/api/accounts/:id', (req, res) => {
  const id = req.params.id;
  disconnect(id);
  runtime.delete(id);
  data.accounts = data.accounts.filter(a => a.id !== id);
  saveData(); pushState(); res.json({ ok: true });
});
app.post('/api/accounts/:id/start', (req, res) => { newSession(req.params.id); connect(req.params.id); res.json({ ok: true }); });
app.post('/api/accounts/:id/stop', (req, res) => { disconnect(req.params.id); res.json({ ok: true }); });
app.post('/api/start-all', (req, res) => { const gap = profile().joinGapMs; data.accounts.forEach((a, i) => { newSession(a.id); setTimeout(() => connect(a.id), i * gap); }); res.json({ ok: true }); });
app.post('/api/stop-all', (req, res) => { data.accounts.forEach(a => disconnect(a.id)); res.json({ ok: true }); });
app.post('/api/accounts/:id/chat', (req, res) => {
  const r = rt(req.params.id);
  const msg = String((req.body || {}).message || '').trim();
  if (!r.proc || r.status !== 'online') return res.status(400).json({ error: 'Bot çevrimiçi değil.' });
  if (msg) { r.proc.send({ type: 'chat', message: msg }); log(req.params.id, '> ' + msg, 'self'); }
  res.json({ ok: true });
});
app.get('/api/accounts/:id/map', (req, res) => { const r = rt(req.params.id); res.json({ map: r.map ? r.map.data : null, book: r.book || null }); });
app.get('/api/accounts/:id/logs', (req, res) => res.json(rt(req.params.id).logs));

const server = http.createServer(app);
const wss = new WebSocketServer({
  server,
  verifyClient: ({ req }) => (req.headers.cookie || '').includes(`soya=${TOKEN}`)
});
function broadcast(obj) { const s = JSON.stringify(obj); wss.clients.forEach(c => { if (c.readyState === 1) c.send(s); }); }
function pushState() { broadcast({ type: 'state', state: publicState() }); }
let throttle = null;
function pushStateThrottled() { if (throttle) return; throttle = setTimeout(() => { throttle = null; pushState(); }, 500); }
wss.on('connection', ws => ws.send(JSON.stringify({ type: 'state', state: publicState() })));

if (parent) parent.on('message', (e) => {
  const m = e.data || e;
  if (m && m.type === 'ping') { toParent({ type: 'pong' }); return; }
  if (m && m.type === 'shutdown') {
    try { for (const [id] of runtime) closeOnline(id); saveData(); } catch {}
    for (const [, r] of runtime) { try { r.proc && r.proc.send({ type: 'quit' }); } catch {} }
    setTimeout(() => process.exit(0), 500);
  }
});

server.listen(0, '127.0.0.1', () => {
  const url = `http://127.0.0.1:${server.address().port}`;
  console.log(`Soya AFK engine: ${url}/?t=${TOKEN}`);
  toParent({ type: 'ready', url, settings: data.settings });
  if (data.settings.resumeBots) {
    const gap = profile().joinGapMs;
    data.accounts.filter(a => a.wasOnline).forEach((a, i) => setTimeout(() => connect(a.id), 1500 + i * gap));
  }
});

process.on('uncaughtException', e => console.error('Beklenmeyen hata:', e));
process.on('unhandledRejection', e => console.error('Beklenmeyen hata:', e));
