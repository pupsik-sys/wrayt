const { app, BrowserWindow, ipcMain, dialog, protocol, net, Menu, shell, session, clipboard, nativeImage, ClipboardItem, safeStorage } = require('electron');
const path = require('path');
const fs = require('fs/promises');
const os = require('os');
const { pathToFileURL } = require('url');
const { createFiles, there, sameDir } = require('./files');
const cloud = require('./cloud');
const { createCatch } = require('./catch');
process.env.UV_THREADPOOL_SIZE ||= '16'; // a drive that hangs keeps a few of these busy: the rest must still be able to save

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
// Safe saving, and everything about a vault that other computers change too: see files.js
const files = createFiles({
  rescueDir: () => path.join(app.getPath('userData'), 'rescue'),
  synced: (file) => !!vaultCloud && !!vault && cloud.within(vault, file),
  tell: (e) => BrowserWindow.getAllWindows()[0]?.webContents.send('vault:event', e),
  trashItem: (file) => shell.trashItem(file),
});
const writeJSON = (file, data) => files.write(file, JSON.stringify(data, null, 2));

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

// a folder in the vault. Never makes the vault itself: if that isn't there, its drive is away, and an empty new one
// in its place would look like all notes are gone
async function subdir(...names) {
  let dir = vault;
  for (const n of names) { dir = path.join(dir, n); await fs.mkdir(dir).catch((e) => { if (e.code !== 'EEXIST') throw e; }); }
  return dir;
}

/* ---------- Google Drive, OneDrive … ---------- */
let vaultCloud = null; // { kind, label, rel: where in the synced folder } while the open vault lies in one
let found = [];        // the synced folders on this computer, as last seen
const findClouds = async (ms) => (found = await finder(ms));
const cloudOf = (dir) => { const c = found.find((f) => cloud.within(f.root, dir)); return c ? { kind: c.kind, label: c.label, rel: path.relative(c.dir, dir) } : null; };

// a value from the registry, read-only
const reg = (key) => new Promise((done) => {
  if (process.platform !== 'win32') return done('');
  require('child_process').execFile(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'reg.exe'), ['query', key], { windowsHide: true, timeout: 2000 }, (_, out) => done(out || ''));
});
// the folder Google Drive mirrors to, from its own list. Only a copy of that list is opened, never the real one
async function driveMirrors(local) {
  const from = path.join(local || '', 'Google', 'DriveFS'), db = 'root_preference_sqlite.db';
  if (!local || !(await there(path.join(from, db)))) return [];
  const tmp = await fs.mkdtemp(path.join(app.getPath('temp'), 'wrayt-'));
  try {
    for (const f of [db, db + '-wal']) await fs.copyFile(path.join(from, f), path.join(tmp, f)).catch(() => {});
    const { DatabaseSync } = require('node:sqlite'), d = new DatabaseSync(path.join(tmp, db));
    try { return d.prepare('SELECT last_seen_absolute_path AS p FROM roots WHERE is_my_drive = 1').all().map((r) => r.p.replace(/^\\\\\?\\/, '')).filter((p) => path.isAbsolute(p)); } finally { d.close(); }
  } catch { return []; } finally { fs.rm(tmp, { recursive: true, force: true }).catch(() => {}); }
}
const readLink = (p) => { try { return shell.readShortcutLink(p).target; } catch { return null; } };
const finder = cloud.createFinder(!app.isPackaged && process.env.SIMPL_CLOUD ? pretendComputer(process.env.SIMPL_CLOUD) : {
  fs, env: process.env, home: os.homedir(), reg, mirrors: () => driveMirrors(process.env.LOCALAPPDATA),
  drives: process.platform === 'win32' ? [...'DEFGHIJKLMNOPQRSTUVWXYZ'].map((l) => l + ':\\') : [], readLink,
});
// dev-only test hook: a folder that plays this computer (home/, drives/G/, local/ = %LOCALAPPDATA%)
function pretendComputer(root) {
  const sub = (p) => path.join(root, p), drives = () => { try { return require('fs').readdirSync(sub('drives')).map((d) => path.join(sub('drives'), d)); } catch { return []; } };
  return { fs, readLink, home: sub('home'), reg: async () => '', mirrors: () => driveMirrors(sub('local')), env: { LOCALAPPDATA: sub('local'), OneDrive: sub('home/OneDrive') }, get drives() { return drives(); } };
}

async function setVault(dir, from) {
  if (cloud.isPart(dir)) throw new Error('Not a complete vault');
  await fs.mkdir(path.join(dir, '.simpl')).catch((e) => { if (e.code !== 'EEXIST') throw e; });
  const cfg = await readJSON(configFile(), {});
  // is it in a synced folder? (a vault we know: the answer from last time)
  const known = cfg.clouds?.[dir], look = findClouds(known ? 300 : 2000);
  if (!known) await look;
  const c = known || cloudOf(dir);
  vault = dir; vaultCloud = c; files.use(dir); movedFrom = from || null;
  // vaults you've opened, newest first, so you can switch between them from the sidebar
  const vaults = [dir, ...(cfg.vaults || []).filter((v) => v !== dir && v !== from)].slice(0, 10);
  const clouds = Object.fromEntries(Object.entries({ ...cfg.clouds, ...(c ? { [dir]: c } : {}) }).filter(([v]) => vaults.includes(v)));
  await writeJSON(configFile(), { ...cfg, vault: dir, vaults, clouds });
  return dir;
}
let movedFrom = null; // where this vault was before its drive got another letter

ipcMain.handle('vault:recent', async () => {
  const cfg = await readJSON(configFile(), {});
  const list = cfg.vaults || (cfg.vault ? [cfg.vault] : []), here = await Promise.all(list.map((v) => there(v)));
  return list.filter((_, i) => here[i]);
});
// which of them are in Google Drive, OneDrive …: { path: 'Google Drive' }
ipcMain.handle('vault:clouds', async () => Object.fromEntries(Object.entries((await readJSON(configFile(), {})).clouds || {}).map(([v, c]) => [v, c.label])));
// only a vault you've opened before (picked yourself in the folder dialog) can be switched to
ipcMain.handle('vault:switch', async (_, dir) => {
  const cfg = await readJSON(configFile(), {});
  if (typeof dir !== 'string' || !(cfg.vaults || []).includes(dir)) throw new Error('Unknown vault');
  await fs.access(dir);
  return setVault(dir);
});

// the open vault, or null while its folder can't be found
ipcMain.handle('vault:current', async () => {
  const cfg = await readJSON(configFile(), {}), dir = cfg.vault;
  if (!dir) return null;
  if (await there(dir)) return dir === vault ? dir : setVault(dir).catch(() => null);
  // Google Drive has another letter today, or keeps its files in another place now: the same vault is there
  const was = cfg.clouds?.[dir];
  if (was?.rel) for (const c of await findClouds()) {
    const now = path.join(c.dir, was.rel);
    if (c.kind === was.kind && !sameDir(now, dir) && await there(path.join(now, '.simpl'))) return setVault(now, dir).catch(() => null);
  }
  return null;
});
// why there's no vault: { name, path, cloud: 'Google Drive', running: it's there, but not the vault, kept: texts waiting to be saved }
ipcMain.handle('vault:missing', async () => {
  const cfg = await readJSON(configFile(), {}), dir = cfg.vault; if (!dir) return null;
  const c = cfg.clouds?.[dir];
  return { name: path.basename(dir) || dir, path: dir, cloud: c?.label || null, running: !!c && (await findClouds()).some((f) => f.kind === c.kind), kept: await files.rescued(dir) };
});
// what couldn't be saved last time is put back now
ipcMain.handle('vault:restore', () => (vault ? files.restore(movedFrom) : []));

/* moving the vault into a synced folder. The page only says into which of the found ones, never a path */
let moving = null; // { stop } while it runs
ipcMain.handle('cloud:state', async () => {
  const list = await findClouds();
  if (vault && !vaultCloud && (vaultCloud = cloudOf(vault))) { const cfg = await readJSON(configFile(), {}); await writeJSON(configFile(), { ...cfg, clouds: { ...cfg.clouds, [vault]: vaultCloud } }); }
  return { found: list.map((f) => ({ id: f.id, kind: f.kind, label: f.label })), here: vaultCloud?.label || null, name: vault ? path.basename(vault) || 'notes' : '' };
});
// how: 'copy' · 'beside' (under a free name) · 'open' (the one that's already there). → { ok } · { exists, free } · { error, … }
ipcMain.handle('cloud:move', async (e, id, how) => {
  const c = found.find((f) => f.id === id);
  if (!c || !vault || moving || !['copy', 'beside', 'open'].includes(how)) throw new Error('Bad request');
  const name = path.basename(vault) || 'notes', target = path.join(c.dir, 'wrayt', name);
  if (how === 'open') { if (!(await there(target))) return { error: 'failed' }; await setVault(target); return { ok: true }; }
  if (vaultCloud || cloudOf(vault)) return { error: 'there' };
  await files.settled();
  if (files.waiting || files.lost) return { error: 'unsaved' };
  await dropOld();
  const job = moving = { stop: false }; let last = 0;
  try {
    const real = await fs.realpath(vault), as = how === 'beside' ? await cloud.freeName(fs, c.dir, name) : name, from = vault;
    const to = await cloud.copyVault({
      fs, vault: real, into: c.dir, name: as, stopped: () => job.stop,
      progress: (done, total) => { if (done === total || Date.now() - last > 60) { last = Date.now(); e.sender.send('cloud:progress', done, total); } },
      part: async (dir) => writeJSON(configFile(), { ...await readJSON(configFile(), {}), copying: dir }),
    });
    await setVault(to, from); // (the old one leaves the list of vaults, so nobody writes in it by mistake)
    movedFrom = null;
    return { ok: true };
  } catch (err) {
    if (err.code === 'exists') return { exists: true, free: await cloud.freeName(fs, c.dir, name) };
    return { error: ['space', 'inside', 'unreadable', 'stopped'].includes(err.code) ? err.code : 'failed', file: err.file, need: err.need, room: err.room };
  } finally { moving = null; await dropOld(); }
});
ipcMain.handle('cloud:stop', () => { if (moving) moving.stop = true; });
ipcMain.handle('cloud:show', () => (vault ? shell.openPath(vault) : null));
// wrayt was closed in the middle of a copy: what it left there goes away (only ever its own unfinished folder, and as
// soon as that drive is there)
async function dropOld() {
  const { copying } = await readJSON(configFile(), {}); if (typeof copying !== 'string' || moving) return;
  await cloud.dropPart(fs, copying);
  if (!(await there(copying)) && await there(path.dirname(path.dirname(copying)))) { const { copying: _, ...cfg } = await readJSON(configFile(), {}); await writeJSON(configFile(), cfg); }
}

ipcMain.handle('vault:pick', async (e) => {
  const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), {
    title: 'Choose or create your vault folder', properties: ['openDirectory', 'createDirectory'],
  });
  return r.canceled ? null : setVault(r.filePaths[0]);
});

ipcMain.handle('notes:list', async () => (await files.list(vault, '.md')).sort((a, b) => b.mtime - a.mtime));
ipcMain.handle('notes:read', (_, name) => files.read(inVault(noteName(name) + '.md')));
// base: the text this one was made from, as the page read or saved it last. → see saveText in files.js
const baseOf = (b, max) => (typeof b === 'string' && b.length <= max ? b : undefined);
ipcMain.handle('notes:write', (_, name, text, base) => {
  if (typeof text !== 'string' || text.length > MAX_NOTE) throw new Error('Bad note text');
  return files.saveText(inVault(noteName(name) + '.md'), text, baseOf(base, MAX_NOTE));
});

// a new, empty file: the wanted name, or the first free one after it
async function makeFree(base, fileOf) {
  for (let name = base, i = 2; ; name = `${base} ${i++}`) try { await files.make(fileOf(name)); return name; } catch (e) { if (e.code !== 'EEXIST') throw e; }
}
ipcMain.handle('notes:create', (_, wanted) => makeFree(safeName(wanted), (n) => inVault(n + '.md')));

ipcMain.handle('notes:rename', async (_, from, to) => {
  noteName(from); to = safeName(to);
  if (to === from) return from;
  if (!(await files.rename(inVault(from + '.md'), inVault(to + '.md')))) return from; // name taken → keep old
  try { await fs.rename(drawingPath(from), drawingPath(to)); } catch {}
  return to;
});

ipcMain.handle('notes:trash', async (_, name) => {
  const done = await files.trash(inVault(noteName(name) + '.md')); // the Recycle Bin, or .trash in the vault
  if (await there(drawingPath(name))) await files.trash(drawingPath(name)).catch(() => {});
  return done;
});

// before 0.5.9 a note's drawings lay on one layer, saved in vault/drawings/<note>.svg
const drawingPath = (name) => inVault(path.join('drawings', noteName(name) + '.svg'));
ipcMain.handle('drawing:read', async (_, name) => { try { return await fs.readFile(drawingPath(name), 'utf8'); } catch { return null; } });
ipcMain.handle('drawing:write', async (_, name, svg) => {
  if (!svg) { try { await fs.unlink(drawingPath(name)); } catch {} return; }
  if (typeof svg !== 'string' || svg.length > MAX_NOTE || !svg.startsWith('<svg')) throw new Error('Bad drawing');
  await subdir('drawings');
  await files.write(drawingPath(name), svg);
});

// before a note's old drawing layer is turned into pictures: keep a copy of the drawing and of the note as it was
ipcMain.handle('drawing:backup', async (_, name) => {
  const dir = path.join('drawings', 'backup');
  await subdir('drawings', 'backup');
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
ipcMain.handle('sketch:read', async (_, rel) => { try { return await files.read(sketchPath(rel)); } catch { return null; } });
ipcMain.handle('sketch:write', async (_, rel, svg) => {
  if (typeof svg !== 'string' || svg.length > MAX_NOTE || !svg.startsWith('<svg')) throw new Error('Bad drawing');
  await subdir('attachments').catch(() => {}); // (the vault is away: files.js keeps the drawing until it's back)
  return files.saveText(sketchPath(rel), svg);
});
// (in a synced vault it's only put away: a note that comes from another computer in a moment may still show it)
ipcMain.handle('sketch:drop', async (_, rel) => { const file = sketchPath(rel); try { await (vaultCloud ? files.putAway(file) : fs.unlink(file)); } catch {} });

/* ---------- canvases: vault/canvases/<name>.canvas (the open JSON Canvas format) ---------- */
const canvasPath = (name) => inVault(path.join('canvases', noteName(name) + '.canvas'));
ipcMain.handle('canvas:list', async () => (await files.list(path.join(vault, 'canvases'), '.canvas').catch((e) => { if (e.code === 'ENOENT') return []; throw e; })).sort((a, b) => a.name.localeCompare(b.name)));
ipcMain.handle('canvas:read', (_, name) => files.read(canvasPath(name)));
ipcMain.handle('canvas:write', async (_, name, text, base) => {
  if (typeof text !== 'string' || text.length > MAX_CANVAS) throw new Error('Bad canvas');
  const file = canvasPath(name); await subdir('canvases').catch(() => {});
  return files.saveText(file, text, baseOf(base, MAX_CANVAS));
});
ipcMain.handle('canvas:create', async (_, wanted) => { await subdir('canvases'); return makeFree(safeName(wanted || 'Canvas'), canvasPath); });
ipcMain.handle('canvas:rename', async (_, from, to) => {
  to = safeName(to);
  if (to === from) return from;
  return (await files.rename(canvasPath(from), canvasPath(to))) ? to : from; // name taken → keep the old one
});
ipcMain.handle('canvas:trash', (_, name) => files.trash(canvasPath(name)));

require('./fonts')(() => vault);

const IMG_EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/svg+xml': 'svg', 'image/bmp': 'bmp' };
const EXT_IMG = Object.fromEntries(Object.entries(IMG_EXT).map(([m, e]) => [e, m]));
EXT_IMG.jpeg = 'image/jpeg';
async function saveImage(bytes, mime) {
  if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > MAX_IMG) throw new Error('Bad image');
  const ext = IMG_EXT[mime] || 'png';
  await subdir('attachments');
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  let rel, i = 0;
  do { rel = `attachments/image-${stamp}${i ? '-' + i : ''}.${ext}`; i++; }
  while (await fs.access(inVault(rel)).then(() => true, () => false));
  await fs.writeFile(inVault(rel), Buffer.from(bytes), { flag: 'wx' });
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

/* ---------- Catch: thoughts from the phone (catch.js). Only on a PC that was set up for it ---------- */
const CATCH_URL = process.env.SIMPL_CATCH && (!app.isPackaged || /^http:\/\/localhost:\d+$/.test(process.env.SIMPL_CATCH)) ? process.env.SIMPL_CATCH : 'https://wrayt.netlify.app';
const thoughtPath = (id) => inVault(path.join('catch', noteName(id) + '.md'));
const safe = () => { try { return safeStorage.isEncryptionAvailable(); } catch { return false; } };
const addThought = async (id, text) => { if (!vault || files.lost) throw new Error('No vault'); await subdir('catch'); return files.add(thoughtPath(id), text); };
const thoughts = createCatch({
  file: path.join(app.getPath('userData'), 'catch.json'), url: CATCH_URL, fetch: (u, o) => net.fetch(u, o), save: addThought,
  lock: (s) => (safe() ? 'os:' + safeStorage.encryptString(s).toString('base64') : 'no:' + s),
  unlock: (s) => (s.startsWith('os:') ? safeStorage.decryptString(Buffer.from(s.slice(3), 'base64')) : s.slice(3)),
});
async function lookForThoughts() {
  if (!vault || files.lost) return { got: [] };
  const r = await thoughts.look().catch(() => ({ got: [], error: 'away' }));
  if (r.got.length) BrowserWindow.getAllWindows()[0]?.webContents.send('catch:got', r.got);
  return r;
}
ipcMain.handle('catch:state', () => thoughts.state());
ipcMain.handle('catch:pair', (_, fresh) => thoughts.pair(fresh === true));
ipcMain.handle('catch:look', () => lookForThoughts());
ipcMain.handle('catch:list', async () => (await files.list(path.join(vault, 'catch'), '.md').catch((e) => { if (e.code === 'ENOENT') return []; throw e; })).map(({ name, text, unread }) => ({ id: name, text, unread })));
ipcMain.handle('catch:write', (_, id, text, base) => {
  if (typeof text !== 'string' || text.length > MAX_NOTE) throw new Error('Too large');
  return files.saveText(thoughtPath(id), text, baseOf(base, MAX_NOTE));
});
ipcMain.handle('catch:add', (_, id, text) => { if (typeof text !== 'string' || text.length > MAX_NOTE) throw new Error('Too large'); return addThought(id, text); });
ipcMain.handle('catch:trash', (_, id) => files.trash(thoughtPath(id)));
ipcMain.handle('catch:copy', (_, link) => { if (typeof link === 'string' && link.startsWith(CATCH_URL + '/catch/#')) clipboard.writeText(link); });

// base: the settings as the page last got or sent them (preload.js adds it), so what another computer changed isn't undone
const isSettings = (s) => !!s && typeof s === 'object' && !Array.isArray(s);
ipcMain.handle('settings:get', () => files.getSettings(settingsFile()));
ipcMain.handle('settings:set', (_, s, base) => {
  if (!isSettings(s)) throw new Error('Bad settings');
  return files.saveSettings(settingsFile(), s, isSettings(base) ? base : {});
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
  // what other computers changed: files.js watches the folder, but not every synced drive says when something changes.
  // So look when you come back to the window, and now and then while you're in it
  win.on('focus', () => { files.check(); if (Date.now() - thoughts.last > 30000) lookForThoughts(); });
  setInterval(() => { if (!win.isDestroyed()) lookForThoughts(); }, 5 * 60000);
  setInterval(() => { if (vaultCloud && !win.isDestroyed() && win.isFocused()) files.check(); }, 20000);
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
  dropOld().catch(() => {});
});
app.on('window-all-closed', () => app.quit());
// a save still being written when you quit: finish it first (at most 3 s, then it's written down for the next start)
// (asked twice: a window that closes because of the quit saves once more)
let done = false;
for (const when of ['before-quit', 'will-quit']) app.on(when, (e) => {
  if (done || !files.busy) return;
  e.preventDefault();
  files.finish(3000).then(() => { done = files.busy; app.quit(); });
});
