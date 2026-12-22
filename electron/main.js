const { app, BrowserWindow, ipcMain, dialog, protocol, net, Menu, shell, session, clipboard, nativeImage, ClipboardItem } = require('electron');
const path = require('path');
const fs = require('fs/promises');
const { pathToFileURL } = require('url');

// every IPC call must come from our own page (main frame, loaded from the app's files)
const ownPage = (e) => (e.senderFrame?.url || '').startsWith('file://') && e.senderFrame === e.sender.mainFrame;
const _handle = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (ch, fn) => _handle(ch, (e, ...a) => { if (!ownPage(e)) throw new Error('Blocked'); return fn(e, ...a); });

// vault://v/<relative path> serves files (images) from inside the vault only
protocol.registerSchemesAsPrivileged([{ scheme: 'vault', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

const configFile = () => path.join(app.getPath('userData'), 'config.json');

// The app was called "simpl" before. On the first start as wrayt, bring the old
// app data along (vault location, fullscreen, zoom, spell check, font catalogue).
// The app ID stays app.simpl.writer so the update installs over the old app.
(function migrateFromSimpl() {
  const fss = require('fs');
  const now = app.getPath('userData');
  const old = path.join(app.getPath('appData'), 'simpl');
  if (fss.existsSync(path.join(now, 'config.json')) || !fss.existsSync(path.join(old, 'config.json'))) return;
  const skip = new Set(['Cache', 'Code Cache', 'GPUCache', 'DawnCache', 'DawnGraphiteCache', 'DawnWebGPUCache', 'Crashpad', 'blob_storage', 'Shared Dictionary']);
  try { fss.mkdirSync(now, { recursive: true }); fss.copyFileSync(path.join(old, 'config.json'), path.join(now, 'config.json')); } catch { return; }
  for (const f of fss.readdirSync(old)) {
    if (skip.has(f) || f.startsWith('Singleton') || f === 'lockfile') continue;
    try { fss.cpSync(path.join(old, f), path.join(now, f), { recursive: true, force: false, errorOnExist: false }); } catch {}
  }
})();
let vault = null;

async function readJSON(file, fallback) {
  try { return JSON.parse(await fs.readFile(file, 'utf8')); } catch { return fallback; }
}
// Safe saving: one write at a time per file, and each one goes to a temporary file first that then
// replaces the real one. Two saves at once (or a crash in the middle) can never leave a file half-written.
// pending = writes still running, so quitting waits for them.
const queues = new Map(), pending = new Set();
function writeSafe(file, data) {
  const next = (queues.get(file) || Promise.resolve()).catch(() => {}).then(async () => {
    const tmp = `${file}.${process.pid}.tmp`;
    await fs.writeFile(tmp, data);
    try { await fs.rename(tmp, file); }
    catch { await fs.writeFile(file, data); await fs.unlink(tmp).catch(() => {}); } // file locked (sync tools, antivirus): write in place
  });
  queues.set(file, next); pending.add(next);
  next.catch(() => {}).finally(() => { pending.delete(next); if (queues.get(file) === next) queues.delete(file); });
  return next;
}
const writeJSON = (file, data) => writeSafe(file, JSON.stringify(data, null, 2));

// keep every path inside the vault
function inVault(name) {
  const p = path.resolve(vault, name);
  if (!vault || !p.startsWith(path.resolve(vault) + path.sep)) throw new Error('Path outside vault');
  return p;
}
// characters Windows doesn't allow in file names become look-alikes (same list as src/names.js),
// so a note called "ws26/27" keeps reading that way and its [[link]] still finds it
const LOOKALIKE = { '/': '∕', '\\': '⧵', ':': '꞉', '*': '∗', '?': '？', '"': '″', '<': '‹', '>': '›', '|': 'ǀ' };
const safeName = (n) => String(n || 'Untitled').replace(/[\\/:*?"<>|]/g, (c) => LOOKALIKE[c]).replace(/[\u0000-\u001f]/g, '')
  .replace(/^\.+/, '').trim().slice(0, 150) || 'Untitled';
// a note name the page sends must already be a clean name (no paths, no ':' streams, no '..')
function noteName(n) {
  if (typeof n !== 'string' || !n || n !== safeName(n)) throw new Error('Bad note name');
  return n;
}
const MAX_NOTE = 20 * 1024 * 1024, MAX_CANVAS = 80 * 1024 * 1024, MAX_IMG = 50 * 1024 * 1024;
const settingsFile = () => path.join(vault, '.simpl', 'settings.json');

async function setVault(dir) {
  vault = dir;
  await fs.mkdir(path.join(dir, '.simpl'), { recursive: true });
  const cfg = await readJSON(configFile(), {});
  // vaults you've opened, newest first, so you can switch between them from the sidebar
  const vaults = [dir, ...(cfg.vaults || []).filter((v) => v !== dir)].slice(0, 10);
  await writeJSON(configFile(), { ...cfg, vault: dir, vaults });
  return dir;
}

ipcMain.handle('vault:recent', async () => {
  const cfg = await readJSON(configFile(), {});
  const list = cfg.vaults || (cfg.vault ? [cfg.vault] : []);
  const out = [];
  for (const v of list) { try { await fs.access(v); out.push(v); } catch {} }
  return out;
});
// only a vault you've opened before (picked yourself in the folder dialog) can be switched to
ipcMain.handle('vault:switch', async (_, dir) => {
  const cfg = await readJSON(configFile(), {});
  if (typeof dir !== 'string' || !(cfg.vaults || []).includes(dir)) throw new Error('Unknown vault');
  await fs.access(dir);
  return setVault(dir);
});

ipcMain.handle('vault:current', async () => {
  const cfg = await readJSON(configFile(), {});
  if (cfg.vault) { try { await fs.access(cfg.vault); return setVault(cfg.vault); } catch {} }
  return null;
});

ipcMain.handle('vault:pick', async (e) => {
  const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), {
    title: 'Choose or create your vault folder', properties: ['openDirectory', 'createDirectory'],
  });
  return r.canceled ? null : setVault(r.filePaths[0]);
});

ipcMain.handle('notes:list', async () => {
  const files = await fs.readdir(vault, { withFileTypes: true });
  const notes = [];
  for (const f of files) {
    if (!f.isFile() || !f.name.endsWith('.md')) continue;
    const full = path.join(vault, f.name);
    const [stat, text] = await Promise.all([fs.stat(full), fs.readFile(full, 'utf8')]);
    notes.push({ name: f.name.slice(0, -3), mtime: stat.mtimeMs, text });
  }
  return notes.sort((a, b) => b.mtime - a.mtime);
});

ipcMain.handle('notes:read', (_, name) => fs.readFile(inVault(noteName(name) + '.md'), 'utf8'));
ipcMain.handle('notes:write', (_, name, text) => {
  if (typeof text !== 'string' || text.length > MAX_NOTE) throw new Error('Bad note text');
  return writeSafe(inVault(noteName(name) + '.md'), text);
});

ipcMain.handle('notes:create', async (_, wanted) => {
  const base = safeName(wanted);
  let name = base, i = 2;
  while (true) {
    try { await fs.access(inVault(name + '.md')); name = `${base} ${i++}`; } catch { break; }
  }
  await fs.writeFile(inVault(name + '.md'), '');
  return name;
});

ipcMain.handle('notes:rename', async (_, from, to) => {
  noteName(from); to = safeName(to);
  if (to === from) return from;
  try { await fs.access(inVault(to + '.md')); return from; } catch {} // name taken → keep old
  await fs.rename(inVault(from + '.md'), inVault(to + '.md'));
  try { await fs.rename(drawingPath(from), drawingPath(to)); } catch {}
  return to;
});

ipcMain.handle('notes:trash', async (_, name) => {
  await shell.trashItem(inVault(noteName(name) + '.md')); // goes to Recycle Bin, recoverable
  try { await shell.trashItem(drawingPath(name)); } catch {}
});

// before 0.5.9 a note's drawings lay on one layer, saved in vault/drawings/<note>.svg
const drawingPath = (name) => inVault(path.join('drawings', noteName(name) + '.svg'));
ipcMain.handle('drawing:read', async (_, name) => { try { return await fs.readFile(drawingPath(name), 'utf8'); } catch { return null; } });
ipcMain.handle('drawing:write', async (_, name, svg) => {
  if (!svg) { try { await fs.unlink(drawingPath(name)); } catch {} return; }
  if (typeof svg !== 'string' || svg.length > MAX_NOTE || !svg.startsWith('<svg')) throw new Error('Bad drawing');
  await fs.mkdir(path.join(vault, 'drawings'), { recursive: true });
  await writeSafe(drawingPath(name), svg);
});

// before a note's old drawing layer is turned into pictures: keep a copy of the drawing and of the note as it was
ipcMain.handle('drawing:backup', async (_, name) => {
  const dir = path.join('drawings', 'backup');
  await fs.mkdir(inVault(dir), { recursive: true });
  let base = noteName(name), i = 2;
  while (await fs.access(inVault(path.join(dir, base + '.svg'))).then(() => true, () => false)) base = `${name} (${i++})`;
  await fs.copyFile(drawingPath(name), inVault(path.join(dir, base + '.svg')));
  await fs.copyFile(inVault(name + '.md'), inVault(path.join(dir, base + '.md')));
});

// a drawing in a note is its own file: attachments/drawing-<time>-<random>.svg
function sketchPath(rel) {
  if (typeof rel !== 'string' || !/^attachments\/drawing-[\w-]{1,60}\.svg$/.test(rel)) throw new Error('Bad drawing name');
  return inVault(rel);
}
ipcMain.handle('sketch:read', async (_, rel) => { try { return await fs.readFile(sketchPath(rel), 'utf8'); } catch { return null; } });
ipcMain.handle('sketch:write', async (_, rel, svg) => {
  if (typeof svg !== 'string' || svg.length > MAX_NOTE || !svg.startsWith('<svg')) throw new Error('Bad drawing');
  await fs.mkdir(path.join(vault, 'attachments'), { recursive: true });
  await writeSafe(sketchPath(rel), svg);
});
ipcMain.handle('sketch:drop', async (_, rel) => { try { await fs.unlink(sketchPath(rel)); } catch {} });

/* ---------- canvases: vault/canvases/<name>.canvas (the open JSON Canvas format) ---------- */
const canvasPath = (name) => inVault(path.join('canvases', noteName(name) + '.canvas'));
const canvasDir = async () => { const d = path.join(vault, 'canvases'); await fs.mkdir(d, { recursive: true }); return d; };
ipcMain.handle('canvas:list', async () => {
  const out = [];
  for (const f of await fs.readdir(path.join(vault, 'canvases'), { withFileTypes: true }).catch(() => [])) {
    if (!f.isFile() || !f.name.endsWith('.canvas')) continue;
    const full = path.join(vault, 'canvases', f.name);
    const [stat, text] = await Promise.all([fs.stat(full), fs.readFile(full, 'utf8')]);
    out.push({ name: f.name.slice(0, -7), mtime: stat.mtimeMs, text });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
});
ipcMain.handle('canvas:read', (_, name) => fs.readFile(canvasPath(name), 'utf8'));
ipcMain.handle('canvas:write', async (_, name, text) => {
  if (typeof text !== 'string' || text.length > MAX_CANVAS) throw new Error('Bad canvas');
  await canvasDir();
  return writeSafe(canvasPath(name), text);
});
ipcMain.handle('canvas:create', async (_, wanted) => {
  await canvasDir();
  const base = safeName(wanted || 'Canvas');
  for (let name = base, i = 2; ; name = `${base} ${i++}`) {
    try { await fs.writeFile(canvasPath(name), '', { flag: 'wx' }); return name; } catch (e) { if (e.code !== 'EEXIST') throw e; }
  }
});
ipcMain.handle('canvas:rename', async (_, from, to) => {
  to = safeName(to);
  if (to === from) return from;
  if (await fs.access(canvasPath(to)).then(() => true, () => false)) return from; // name taken → keep the old one
  await fs.rename(canvasPath(from), canvasPath(to));
  return to;
});
ipcMain.handle('canvas:trash', (_, name) => shell.trashItem(canvasPath(name)));

require('./fonts')(() => vault);

const IMG_EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/svg+xml': 'svg', 'image/bmp': 'bmp' };
const EXT_IMG = Object.fromEntries(Object.entries(IMG_EXT).map(([m, e]) => [e, m]));
EXT_IMG.jpeg = 'image/jpeg';
async function saveImage(bytes, mime) {
  if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > MAX_IMG) throw new Error('Bad image');
  const ext = IMG_EXT[mime] || 'png';
  await fs.mkdir(path.join(vault, 'attachments'), { recursive: true });
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  let rel, i = 0;
  do { rel = `attachments/image-${stamp}${i ? '-' + i : ''}.${ext}`; i++; }
  while (await fs.access(inVault(rel)).then(() => true, () => false));
  await fs.writeFile(inVault(rel), Buffer.from(bytes));
  return rel;
}
ipcMain.handle('image:save', (_, bytes, mime) => saveImage(bytes, mime));

// Paste: an image that Windows has on the clipboard but the page can't see as a file
// (screenshots from some tools, images copied in other apps, an image file copied in Explorer)
// (Electron 45+ has the async, browser-style clipboard: read() gives ClipboardItems by MIME type)
const blobBytes = async (item, type) => new Uint8Array(await (await item.getType(type)).arrayBuffer());
ipcMain.handle('clip:readImage', async () => {
  const items = await clipboard.read().catch(() => []);
  for (const item of items) {
    const type = item.types.find((t) => IMG_EXT[t]);
    if (type) {
      const bytes = await blobBytes(item, type).catch(() => null);
      if (bytes && bytes.length) return saveImage(bytes, type);
    }
  }
  for (const item of items) {
    const type = item.types.find((t) => /format="FileNameW"/i.test(t));
    if (!type) continue;
    const raw = Buffer.from(await blobBytes(item, type).catch(() => new Uint8Array()));
    const file = raw.toString('ucs2').replace(/\0[\s\S]*$/, '');
    const mime = EXT_IMG[path.extname(file).slice(1).toLowerCase()];
    if (mime) {
      const st = await fs.stat(file).catch(() => null);
      if (st && st.isFile() && st.size <= MAX_IMG) return saveImage(new Uint8Array(await fs.readFile(file)), mime);
    }
  }
  return null;
});

// Paste from a web page: download the picture into the vault (http/https images only, size-limited)
ipcMain.handle('image:fetch', async (_, url) => {
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url) || url.length > 4000) throw new Error('Bad url');
  const res = await net.fetch(url, { redirect: 'follow' });
  const mime = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (!res.ok || !IMG_EXT[mime]) throw new Error('Not an image');
  if (Number(res.headers.get('content-length') || 0) > MAX_IMG) throw new Error('Too big');
  const buf = new Uint8Array(await res.arrayBuffer());
  return saveImage(buf, mime);
});

// Copy: put a vault image on the clipboard as a real picture, so it pastes anywhere
ipcMain.handle('clip:copyImage', async (_, rel) => {
  if (typeof rel !== 'string' || !rel.startsWith('attachments/')) throw new Error('Bad image');
  const img = nativeImage.createFromPath(inVault(rel));
  if (img.isEmpty()) return false;
  const png = img.toPNG();
  await clipboard.write([new ClipboardItem({ 'image/png': new Blob([png], { type: 'image/png' }) })]);
  return true;
});

// a drawing, copied as a picture (the page paints it, white on black)
ipcMain.handle('clip:copyPng', async (_, png) => {
  if (!(png instanceof Uint8Array) || !png.length || png.length > MAX_IMG) throw new Error('Bad image');
  await clipboard.write([new ClipboardItem({ 'image/png': new Blob([png], { type: 'image/png' }) })]);
  return true;
});

ipcMain.handle('settings:get', () => readJSON(settingsFile(), {}));
ipcMain.handle('settings:set', (_, s) => {
  if (!s || typeof s !== 'object' || Array.isArray(s)) throw new Error('Bad settings');
  return writeJSON(settingsFile(), s);
});

function createWindow() {
  const win = new BrowserWindow({
    width: 1280, height: 820, minWidth: 700, minHeight: 500,
    backgroundColor: '#000000',
    icon: path.join(__dirname, '..', 'build', process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#000000', symbolColor: '#8a8a8a', height: 36 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, sandbox: true, nodeIntegration: false, webviewTag: false,
      spellcheck: true, navigateOnDragDrop: false,
    },
  });
  win.setMenuBarVisibility(false);
  // the page may never leave the app: no navigation, no popups, no embedded webviews
  const appUrl = pathToFileURL(path.join(__dirname, '..', 'dist', 'index.html')).toString();
  win.webContents.on('will-navigate', (e, url) => { if (url !== appUrl) e.preventDefault(); });
  win.webContents.on('will-redirect', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url); // real web links open in the normal browser
    return { action: 'deny' };
  });
  win.webContents.on('will-attach-webview', (e) => e.preventDefault());
  // F11 = real fullscreen (covers the taskbar); remembered for next start
  readJSON(configFile(), {}).then((c) => { if (c.fullscreen) win.setFullScreen(true); });
  const setFull = async (on) => {
    win.setFullScreen(on);
    const c = await readJSON(configFile(), {}); c.fullscreen = on; await writeJSON(configFile(), c);
  };
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && input.key === 'F11') { e.preventDefault(); setFull(!win.isFullScreen()); }
  });
  ipcMain.removeHandler('win:fullscreen');
  ipcMain.handle('win:fullscreen', (_, on) => setFull(on ?? !win.isFullScreen()));
  win.on('enter-full-screen', () => win.webContents.send('win:full', true));
  win.on('leave-full-screen', () => win.webContents.send('win:full', false));
  win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  if (app.isPackaged) setupUpdates(win);
}

// Auto-update: checks GitHub Releases on start (and every 4 hours), downloads quietly,
// then asks the page to show "Update ready — restart".
function setupUpdates(win) {
  const { autoUpdater } = require('electron-updater');
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('update-downloaded', (info) => win.webContents.send('update:ready', info.version));
  autoUpdater.on('error', () => {}); // offline etc. → just try again later
  const check = () => autoUpdater.checkForUpdates().catch(() => {});
  win.webContents.once('did-finish-load', check);
  setInterval(check, 4 * 60 * 60 * 1000);
  ipcMain.handle('update:install', () => autoUpdater.quitAndInstall());
}
ipcMain.handle('app:version', () => app.getVersion());

// Export as PDF: one continuous black page, exactly as the note looks in wrayt
let lastPdf = null, exportDir = null;
// exporting several notes: pick the folder once, then each note is saved there as <name>.pdf
ipcMain.handle('pdf:pickDir', async (e) => {
  const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), {
    title: 'Save the PDFs in…', defaultPath: app.getPath('documents'), properties: ['openDirectory', 'createDirectory'],
  });
  exportDir = r.canceled ? null : r.filePaths[0];
  return exportDir;
});
ipcMain.handle('pdf:openDir', () => (exportDir ? shell.openPath(exportDir) : null));
ipcMain.handle('pdf:export', async (e, name, widthPx, heightPx, toDir) => {
  name = safeName(name);
  const w = Math.max(300, Math.min(4000, Number(widthPx) || 900));
  const h = Math.max(300, Math.min(19000, Number(heightPx) || 1200)); // PDF pages max out at 200 inches
  const win = BrowserWindow.fromWebContents(e.sender);
  const r = process.env.SIMPL_PDF_OUT && !app.isPackaged ? { filePath: process.env.SIMPL_PDF_OUT } // dev-only test hook
    : toDir && exportDir ? { filePath: path.join(exportDir, name + '.pdf') }
    : await dialog.showSaveDialog(win, {
    title: 'Export as PDF',
    defaultPath: path.join(app.getPath('documents'), name + '.pdf'),
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
  });
  if (r.canceled || !r.filePath) return null;
  const data = await e.sender.printToPDF({
    printBackground: true,
    pageSize: { width: w / 96, height: h / 96 },
    margins: { marginType: 'none' },
    preferCSSPageSize: false,
  });
  await fs.writeFile(r.filePath, data);
  lastPdf = r.filePath;
  return r.filePath;
});
ipcMain.handle('pdf:open', () => (lastPdf ? shell.openPath(lastPdf) : null));

app.setAppUserModelId('app.simpl.writer'); // own taskbar group + icon instead of Electron's
// only one wrayt at a time (two windows writing the same notes could overwrite each other)
if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => { const w = BrowserWindow.getAllWindows()[0]; if (w) { if (w.isMinimized()) w.restore(); w.focus(); } });

app.whenReady().then(() => {
  Menu.setApplicationMenu(null); // our own shortcuts only (zoom etc.)
  // no camera, microphone, location, notifications, etc.
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  session.defaultSession.setPermissionCheckHandler(() => false);

  protocol.handle('vault', (req) => {
    try {
      const rel = decodeURIComponent(new URL(req.url).pathname).replace(/^\/+/, '');
      return net.fetch(pathToFileURL(inVault(rel)).toString());
    } catch { return new Response('Not found', { status: 404 }); }
  });
  createWindow();
});
app.on('window-all-closed', () => app.quit());
// a save still being written when you quit: finish it first (at most 3 s)
let quitting = false;
app.on('before-quit', (e) => {
  if (quitting || !pending.size) return;
  e.preventDefault(); quitting = true;
  Promise.race([Promise.allSettled([...pending]), new Promise((r) => setTimeout(r, 3000))]).then(() => app.quit());
});
