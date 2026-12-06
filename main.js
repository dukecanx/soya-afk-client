const { app, BrowserWindow, Tray, Menu, nativeImage, shell, utilityProcess, powerSaveBlocker, ipcMain, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

if (process.env.SOYA_DEV_DATA) app.setPath('userData', process.env.SOYA_DEV_DATA);
if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }
app.setAppUserModelId('com.soyanetwork.afkclient');

const DATA_DIR = app.getPath('userData');
const ICON = path.join(__dirname, 'public', 'logo.png');

let win = null, tray = null, quitting = false;
let engine = null, engineUrl = null, intentionalRestart = false;
let sleepBlocker = null;
let crashTimes = [];
let lastPong = Date.now(), engineReady = false;

const mainLog = (t) => { try { fs.appendFileSync(path.join(DATA_DIR, 'engine.log'), `
[${new Date().toISOString()}] main: ${t}
`); } catch {} };
process.on('uncaughtException', e => mainLog('uncaught ' + (e && e.stack || e)));
process.on('unhandledRejection', e => mainLog('rejection ' + (e && e.stack || e)));
let updateState = { status: 'idle' };

function readSettings() {
  try { return JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'data.json'), 'utf8')).settings || {}; }
  catch { return {}; }
}

function applySettings(s) {
  if (s.preventSleep !== false) {
    if (sleepBlocker === null || !powerSaveBlocker.isStarted(sleepBlocker)) sleepBlocker = powerSaveBlocker.start('prevent-app-suspension');
  } else if (sleepBlocker !== null && powerSaveBlocker.isStarted(sleepBlocker)) {
    powerSaveBlocker.stop(sleepBlocker); sleepBlocker = null;
  }
  if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: !!s.launchOnStartup, args: ['--hidden'] });
}

function startEngine() {
  const token = crypto.randomBytes(16).toString('hex');
  const env = { ...process.env, SOYA_DATA_DIR: DATA_DIR, SOYA_TOKEN: token, SOYA_VERSION: app.getVersion() };
  if (app.isPackaged) { delete env.SOYA_TEST_HOST; delete env.SOYA_TEST_PORT; }
  try {
    engine = utilityProcess.fork(path.join(__dirname, 'server.js'), [], { serviceName: 'Soya AFK Engine', env, stdio: 'pipe' });
  } catch (e) { mainLog('engine fork failed ' + e.message); engine = null; setTimeout(startEngine, 5000); return; }
  engineReady = false; lastPong = Date.now();
  const logFile = path.join(DATA_DIR, 'engine.log');
  const append = d => { try { fs.appendFileSync(logFile, d); } catch {} };
  engine.stdout?.on('data', append);
  engine.stderr?.on('data', append);

  engine.on('message', (m) => {
    if (m.type === 'pong') { lastPong = Date.now(); return; }
    if (m.type === 'ready') {
      engineReady = true; lastPong = Date.now();
      engineUrl = `${m.url}/?t=${token}`;
      applySettings(m.settings || {});
      if (win) win.loadURL(engineUrl);
      else createWindow();
    } else if (m.type === 'settings') {
      applySettings(m.settings);
    } else if (m.type === 'restart') {
      restartEngine();
    }
  });

  engine.on('exit', (code) => {
    engine = null;
    if (quitting) return;
    if (intentionalRestart) { intentionalRestart = false; startEngine(); return; }
    append(`\n[${new Date().toISOString()}] engine exited with code ${code}, restarting\n`);
    crashTimes = crashTimes.filter(t => Date.now() - t < 120000).concat(Date.now());
    setTimeout(startEngine, Math.min(30000, 2000 * crashTimes.length));
  });
}

setInterval(() => {
  if (!engine || !engineReady || quitting) return;
  try { engine.postMessage({ type: 'ping' }); } catch {}
  if (Date.now() - lastPong > 60000) {
    mainLog('engine not responding, restarting');
    engineReady = false;
    try { engine.kill(); } catch {}
  }
}, 15000);

function restartEngine() {
  if (!engine) return startEngine();
  intentionalRestart = true;
  const old = engine;
  old.postMessage({ type: 'shutdown' });
  setTimeout(() => { try { old.kill(); } catch {} }, 3000);
}

function createWindow() {
  const hidden = process.argv.includes('--hidden');
  win = new BrowserWindow({
    width: 1320, height: 860, minWidth: 960, minHeight: 620,
    title: 'Soya AFK Client',
    icon: ICON,
    backgroundColor: '#08080a',
    autoHideMenuBar: true,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#08080a', symbolColor: '#ff3b3b', height: 42 },
    show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  win.setMenu(null);
  win.loadURL(engineUrl);
  win.once('ready-to-show', () => { if (!hidden) win.show(); });
  if (process.env.SOYA_CAPTURE) setTimeout(async () => {
    if (process.env.SOYA_CAPTURE_JS) { await win.webContents.executeJavaScript(process.env.SOYA_CAPTURE_JS); await new Promise(r => setTimeout(r, 1500)); }
    fs.writeFileSync(process.env.SOYA_CAPTURE, (await win.webContents.capturePage()).toPNG());
  }, 9000);
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(engineUrl.split('/?')[0])) { e.preventDefault(); shell.openExternal(url); } });
  win.webContents.on('did-finish-load', () => sendUpdate());
  win.webContents.on('render-process-gone', (e, d) => { mainLog('renderer gone ' + d.reason); setTimeout(() => { try { if (engineUrl) win.loadURL(engineUrl); } catch {} }, 1000); });
  let frozen = false;
  win.on('responsive', () => { frozen = false; });
  win.on('unresponsive', () => { frozen = true; mainLog('window unresponsive'); setTimeout(() => { if (frozen) try { win.webContents.forcefullyCrashRenderer(); } catch {} }, 15000); });
  win.webContents.on('did-fail-load', (e, code) => { if (code !== -3) setTimeout(() => { try { if (engineUrl) win.loadURL(engineUrl); } catch {} }, 2000); });
  win.on('close', (e) => {
    if (quitting) return;
    e.preventDefault();
    win.hide();
    if (tray && !tray._told) {
      tray._told = true;
      tray.displayBalloon({ title: 'Soya AFK Client', content: 'Hesapların arka planda AFK beklemeye devam ediyor. Kapatmak için tepsideki logoya sağ tıkla → Çıkış.', iconType: 'info' });
    }
  });
}
function show() { if (win) { win.show(); win.focus(); } }

function sendUpdate() { if (win && !win.isDestroyed()) win.webContents.send('update', updateState); }
function setupUpdater() {
  if (!app.isPackaged) return;
  const { autoUpdater } = require('electron-updater');
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('checking-for-update', () => { updateState = { status: 'checking' }; sendUpdate(); });
  autoUpdater.on('update-not-available', () => { updateState = { status: 'latest' }; sendUpdate(); });
  let pending = null, installing = false;
  const install = () => {
    if (installing) return;
    installing = true; quitting = true;
    if (engine) engine.postMessage({ type: 'shutdown' });
    setTimeout(() => { try { autoUpdater.quitAndInstall(true, true); } catch (e) { mainLog('install failed ' + e.message); installing = false; quitting = false; } }, 1500);
  };
  autoUpdater.on('update-available', (i) => {
    pending = i.version;
    updateState = { status: 'downloading', version: i.version, percent: 0, forced: true }; sendUpdate();
    if (win && !win.isDestroyed() && !win.isVisible()) win.show();
  });
  autoUpdater.on('download-progress', (p) => { updateState = { ...updateState, status: 'downloading', percent: Math.round(p.percent), forced: true }; sendUpdate(); });
  autoUpdater.on('update-downloaded', (i) => {
    updateState = { status: 'ready', version: i.version, forced: true }; sendUpdate();
    setTimeout(install, 4000);
  });
  autoUpdater.on('error', (e) => {
    updateState = { status: 'error', version: pending, forced: !!pending, message: String(e && e.message || e).slice(0, 200) }; sendUpdate();
    if (pending) setTimeout(check, 30000);
  });
  const check = () => { if (!installing) autoUpdater.checkForUpdates().catch(() => {}); };
  setTimeout(check, 3000);
  setInterval(check, 15 * 60 * 1000);
  ipcMain.on('update:check', check);
  ipcMain.on('update:install', install);
}
ipcMain.handle('app:version', () => app.getVersion());

app.on('second-instance', show);
app.whenReady().then(() => {
  startEngine();
  tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 16, height: 16 }));
  tray.setToolTip('Soya AFK Client');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Soya AFK Client\'ı aç', click: show },
    { type: 'separator' },
    { label: 'Çıkış', click: () => app.quit() }
  ]));
  tray.on('click', show);
  setupUpdater();
});

app.on('before-quit', () => {
  quitting = true;
  if (engine) { engine.postMessage({ type: 'shutdown' }); }
});
app.on('window-all-closed', () => {});
