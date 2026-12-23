// Where Google Drive, OneDrive, Dropbox and iCloud keep their folders on this computer, and how a vault gets into one.
// No login, no internet: their own apps do the syncing, wrayt just works in their folder. Nothing in here knows
// Electron, and everything it looks at is passed in (fs, env, registry …), so it can be tested on its own.
const path = require('path'), crypto = require('crypto');
const { soon, each } = require('./files');

/* ---------- finding the folders ---------- */
// "My Drive" is called differently in every language, and there's no English name beside it
const MY_DRIVE = ['My Drive', 'Meine Ablage', 'Mon Drive', 'Mon disque', 'Mi unidad', 'La meva unitat', 'Il mio Drive', 'Meu Drive', 'O meu disco', 'A minha unidade', 'Mijn Drive', 'Mój dysk', 'Můj disk', 'Môj disk',
  'Saját meghajtó', 'Contul meu Drive', 'Drive-ul meu', 'Моят диск', 'Мой диск', 'Мій диск', 'Мој диск', 'Мојот диск', 'Moj disk', 'Moj pogon', 'Drive\'ım', 'Drive’ım', 'Το Drive μου', 'Min enhet', 'Mit drev', 'Min disk', 'Oma Drive',
  'Minu ketas', 'Mans disks', 'Mano diskas', 'マイドライブ', '내 드라이브', '我的云端硬盘', '我的雲端硬碟', 'האחסון שלי', 'ملفاتي', 'मेरी ड्राइव', 'Drive Saya', 'ไดรฟ์ของฉัน', 'Drive của tôi'];
// what else can lie beside it: shared drives and other computers
const NOT_MINE = ['Shared drives', 'Geteilte Ablagen', 'Drive partagés', 'Disques partagés', 'Unidades compartidas', 'Drive condivisi', 'Drives compartilhados', 'Discos partilhados', 'Gedeelde Drives', 'Dyski współdzielone', 'Общие диски', 'Спільні диски',
  'Computers', 'Other computers', 'Computer', 'Weitere Computer', 'Andere Computer', 'Ordinateurs', 'Autres ordinateurs', 'Ordenadores', 'Otros ordenadores', 'Altri computer', 'Outros computadores', 'Andere computers', 'Komputery', 'Inne komputery', 'Компьютеры', 'Другие компьютеры'];
const key = (s) => s.normalize('NFC').toLowerCase(), mineKeys = new Set(MY_DRIVE.map(key)), otherKeys = new Set(NOT_MINE.map(key));
const isMine = (name) => mineKeys.has(key(name));
const SIGN = '.shortcut-targets-by-id'; // a hidden folder Drive for desktop makes, in every language
const MARKS = [SIGN, '.tmp.drivedownload', '.tmp.driveupload'];

// the drive letters and folders Google's registry entries name
function mountsOf(reg, env = {}) {
  const out = [], add = (v) => { v = v.trim().replace(/%([^%]+)%/g, (all, n) => env[n] ?? all); if (/^[a-z]:?[\\/]?$/i.test(v)) v = v[0].toUpperCase() + ':\\'; if (path.isAbsolute(v) && !out.includes(v)) out.push(v); };
  for (const m of String(reg).matchAll(/"mount_point_path"\s*:\s*("(?:[^"\\]|\\.)*")/g)) try { add(JSON.parse(m[1])); } catch {}
  for (const m of String(reg).matchAll(/^\s*DefaultMountPoint\s+REG_\w+\s+(.+?)\s*$/gm)) add(m[1]);
  return out;
}
// letters that are folders of other computers in the network: those can sleep, and Google Drive is never one of them
const networkLetters = (reg) => new Set([...String(reg).matchAll(/\\Network\\([A-Z])\s*$/gim)].map((m) => m[1].toUpperCase()));

// is `child` the folder `parent` or somewhere in it? (Windows doesn't care about capitals)
function within(parent, child) {
  const rel = path.relative(path.resolve(parent).toLowerCase(), path.resolve(child).toLowerCase());
  return !rel || (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel));
}

// d: { fs, env, home, drives: ['D:\\', …], reg(key) → text, readLink(.lnk) → target, mirrors() → folders Google's own list names }
// find() → [{ id, label, dir: where a vault goes, root: everything in here is synced }]
function createFinder(d) {
  const { fs, env = {}, home } = d;
  const asking = new Map(); // a drive that doesn't answer is asked only once at a time
  const ls = (dir) => {
    if (!asking.has(dir)) asking.set(dir, fs.readdir(dir, { withFileTypes: true }).catch(() => null).finally(() => asking.delete(dir)));
    return asking.get(dir);
  };
  const isDir = (p) => fs.stat(p).then((s) => s.isDirectory(), () => false);

  async function google(found) {
    const reg = Promise.all([d.reg('HKCU\\Software\\Google\\DriveFS'), d.reg('HKLM\\Software\\Google\\DriveFS')]).then((r) => r.join('\n')).catch(() => ''), net = d.reg('HKCU\\Network').catch(() => '');
    const app = Promise.all([env.LOCALAPPDATA && isDir(path.join(env.LOCALAPPDATA, 'Google', 'DriveFS')), env.ProgramFiles && isDir(path.join(env.ProgramFiles, 'Google', 'Drive File Stream'))]).then((x) => x.some(Boolean));
    const mounts = mountsOf(await reg, env), away = networkLetters(await net);
    const drives = [...new Set([...mounts, ...(d.drives || []).filter((x) => !away.has(x[0].toUpperCase()))])];
    // one sign alone can be anything (a USB stick with a folder "My Drive"), two are enough
    const mirrors = new Map(), sign = (dir, n) => mirrors.set(dir, (mirrors.get(dir) || 0) + n);
    // streamed: a drive of its own (or a folder it's mounted in) with "My Drive" in it
    await Promise.all([...drives.map(async (root) => {
      const all = await ls(root); if (!all) return;
      const marked = all.some((f) => f.name === SIGN), named = mounts.includes(root);
      const dirs = all.filter((f) => f.isDirectory() && !/^[.$]|^System Volume Information$/i.test(f.name) && !otherKeys.has(key(f.name)));
      const main = dirs.find((f) => isMine(f.name)) || (marked && dirs.length === 1 ? dirs[0] : null);
      if (main && marked + named + isMine(main.name) + (await app) >= 2) return void found.push({ kind: 'google', dir: path.join(root, main.name), root });
      // mirrored: then there's only a shortcut on that drive, to the real folder
      if (marked || named) for (const f of all.filter((f) => /\.lnk$/i.test(f.name) && !otherKeys.has(key(f.name.slice(0, -4))))) { const to = await d.readLink?.(path.join(root, f.name)); if (to && await isDir(to)) sign(to, isMine(f.name.slice(0, -4)) ? 2 : 1); }
    }), (async () => { // mirrored: a normal folder, usually in the home folder
      const list = await d.mirrors?.().catch(() => []) || [], inHome = (await ls(home) || []).filter((f) => f.isDirectory() && isMine(f.name)).map((f) => path.join(home, f.name));
      for (const dir of new Set([...list, ...inHome])) {
        const all = await ls(dir); if (!all) continue;
        sign(dir, list.includes(dir) + inHome.includes(dir) + all.some((f) => MARKS.includes(f.name)) + (await app));
      }
    })()]);
    // (a folder left over from mirroring doesn't count while Drive shows its own drive)
    if (!found.some((f) => f.kind === 'google')) for (const [dir, n] of mirrors) if (n >= 2) { found.push({ kind: 'google', dir, root: dir }); break; }
  }
  async function others(found) {
    const one = new Set();
    for (const k of ['OneDriveConsumer', 'OneDrive', 'OneDriveCommercial']) {
      const dir = env[k]; if (!dir || one.has(path.resolve(dir).toLowerCase())) continue; one.add(path.resolve(dir).toLowerCase());
      if (await isDir(dir)) found.push({ kind: 'onedrive', dir, root: dir, label: /^OneDrive - /.test(path.basename(dir)) ? path.basename(dir) : 'OneDrive' });
    }
    for (const base of [env.LOCALAPPDATA, env.APPDATA]) {
      const info = base && await fs.readFile(path.join(base, 'Dropbox', 'info.json'), 'utf8').then(JSON.parse).catch(() => null); if (!info) continue;
      for (const a of Object.values(info)) if (typeof a?.path === 'string' && await isDir(a.path)) found.push({ kind: 'dropbox', dir: a.path, root: a.path });
      break;
    }
    const icloud = path.join(home, 'iCloudDrive'); if (await isDir(icloud)) found.push({ kind: 'icloud', dir: icloud, root: icloud });
  }
  const NAMES = { google: 'Google Drive', onedrive: 'OneDrive', dropbox: 'Dropbox', icloud: 'iCloud Drive' }, ORDER = Object.keys(NAMES);
  // never takes longer than ms: what hasn't answered by then isn't there (yet)
  return async function find(ms = 300) {
    const found = []; await soon(Promise.allSettled([google(found), others(found)]), ms);
    const n = {}, twice = (k) => found.filter((f) => f.kind === k).length > 1;
    return found.slice().sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind)).map((f) => {
      const i = n[f.kind] = (n[f.kind] || 0) + 1, letter = path.parse(f.root).root.slice(0, 2);
      return { ...f, id: f.kind + (i > 1 ? i : ''), label: f.label || NAMES[f.kind] + (f.kind === 'google' && twice('google') ? ` (${letter})` : '') };
    });
  };
}

/* ---------- moving a vault in there (a copy: the old folder is never touched) ---------- */
const PART = '.copying-'; // the name of a copy that isn't complete yet; wrayt never opens a folder called like this
const isPart = (dir) => path.basename(dir).startsWith(PART);
const oops = (code, more) => Object.assign(new Error(code), { code, ...more });
const exists = (fs, p) => fs.lstat(p).then(() => true, (e) => { if (e.code === 'ENOENT') return false; throw e; });

// everything in the vault: { dirs: [rel], files: [{ rel, size }] }, without the temporary files of a save
async function walk(fs, root) {
  const dirs = [], files = [], been = new Set();
  const go = async (rel) => {
    const real = await fs.realpath(path.join(root, rel)); if (been.has(real)) return; been.add(real); // (folders that link to each other)
    for (const f of await fs.readdir(path.join(root, rel), { withFileTypes: true })) {
      const p = path.join(rel, f.name); let dir = f.isDirectory();
      if (!dir && /\.tmp$/i.test(f.name)) continue;
      if (!dir) { const s = await fs.stat(path.join(root, p)); if (!(dir = s.isDirectory())) { files.push({ rel: p, size: s.size }); continue; } }
      dirs.push(p); await go(p);
    }
  };
  await go(''); return { dirs, files };
}
async function sameFile(fs, a, b) {
  const [x, y] = await Promise.all([fs.open(a, 'r'), fs.open(b, 'r').catch(() => null)]);
  try {
    if (!y || (await x.stat()).size !== (await y.stat()).size) return false;
    const p = Buffer.allocUnsafe(1 << 18), q = Buffer.allocUnsafe(1 << 18);
    for (let at = 0; ;) {
      const [m, n] = await Promise.all([x.read(p, 0, p.length, at), y.read(q, 0, q.length, at)]);
      const k = Math.min(m.bytesRead, n.bytesRead); if (!k) return m.bytesRead === n.bytesRead;
      if (p.compare(q, 0, k, 0, k)) return false;
      at += k;
    }
  } finally { await x.close(); await y?.close(); }
}

// copies `vault` to <into>/wrayt/<name>. Until every file is there and compared it has another name, so nothing half
// can be taken for a vault. progress(done, total) · stopped() → true stops it · part(folder) is told before the first
// file, to clean up after a crash. Throws { code: 'exists' | 'inside' | 'space' | 'unreadable' | 'stopped' | … }.
async function copyVault({ fs, vault, into, name, progress = () => {}, stopped = () => false, part = async () => {} }) {
  const home = path.join(into, 'wrayt'), target = path.join(home, name), tmp = path.join(home, PART + name + '-' + crypto.randomBytes(4).toString('hex'));
  if (within(vault, target) || within(target, vault)) throw oops('inside');
  await fs.rmdir(target).catch(() => {}); // (only goes if it's empty)
  if (await exists(fs, target)) throw oops('exists');
  const check = () => { if (stopped()) throw oops('stopped'); };
  let all = await walk(fs, vault).catch((e) => { throw oops('unreadable', { file: path.basename(e.path || '') }); });
  const need = all.files.reduce((n, f) => n + f.size, 0), room = await soon(fs.statfs(into).then((s) => s.bavail * s.bsize), 3000).catch(() => undefined);
  if (room !== undefined && room < need * 1.02 + 5e6) throw oops('space', { need, room });
  const madeHome = !(await exists(fs, home)); if (madeHome) await fs.mkdir(home);
  await part(tmp); await fs.mkdir(tmp);
  try {
    let done = 0;
    const copy = async (f) => {
      check();
      const from = path.join(vault, f.rel), to = path.join(tmp, f.rel);
      await fs.copyFile(from, to).catch(async (e) => { throw await fs.access(from, 4).then(() => e, () => oops('unreadable', { file: path.basename(f.rel) })); });
      const s = await fs.stat(from); await fs.utimes(to, s.atime, s.mtime).catch(() => {}); // (the newest note stays the newest)
    };
    for (const d of all.dirs) { check(); await fs.mkdir(path.join(tmp, d), { recursive: true }); }
    await each(all.files, 6, async (f) => { await copy(f); progress(++done, all.files.length * 2); });
    // compare everything with the original, byte by byte; what changed meanwhile is copied again
    for (let round = 0; ; round++) {
      const wrong = [];
      if (round) all = await walk(fs, vault);
      await each(all.files, 6, async (f) => { check(); if (!(await sameFile(fs, path.join(vault, f.rel), path.join(tmp, f.rel)))) wrong.push(f); if (!round) progress(++done, all.files.length * 2); });
      if (!wrong.length && round) break;
      if (round === 5) throw oops('failed');
      for (const f of wrong) { await fs.mkdir(path.dirname(path.join(tmp, f.rel)), { recursive: true }); await copy(f); }
    }
    // the sync app may still hold a file it's uploading, then Windows doesn't let the folder have its name yet
    for (let i = 0; ; i++) {
      check(); if (await exists(fs, target)) throw oops('exists');
      try { await fs.rename(tmp, target); break; } catch (e) { if (i > 24 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e; await new Promise((r) => setTimeout(r, Math.min(1000, 100 * (i + 1)))); }
    }
    return target;
  } catch (e) { await dropPart(fs, tmp); if (madeHome) await fs.rmdir(home).catch(() => {}); throw e; }
}
// throws away an unfinished copy: only ever a folder with the name of one
async function dropPart(fs, dir) { if (isPart(dir) && path.basename(path.dirname(dir)) === 'wrayt') await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {}); }

// "notes" → "notes 2", the first one that's free in there
async function freeName(fs, into, name) { for (let i = 2; ; i++) if (!(await exists(fs, path.join(into, 'wrayt', `${name} ${i}`)))) return `${name} ${i}`; }

module.exports = { createFinder, mountsOf, networkLetters, within, copyVault, dropPart, isPart, freeName, exists };
