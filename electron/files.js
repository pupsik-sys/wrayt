// Safe saving. No note is ever lost or half-written, also when the vault lives in a folder that Google Drive or OneDrive
// keeps in step with other computers, on a drive that comes and goes. The rules:
//  · one write at a time per file, and a crash in the middle of one can always be repaired
//  · the page says which text it started from ("base"). If the file holds something else by now, somebody else wrote it
//    (another computer): that version is kept as its own note first, then ours is written
//  · a file that can't be read is never written over
//  · what can't be saved right now is held here, tried again, and written down in the app's own folder ("rescue") meanwhile
// Nothing in here knows Electron, so it can be tested on its own.
const fs = require('fs/promises'), fss = require('fs'), path = require('path'), crypto = require('crypto');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// p, but no longer than ms (a drive that sleeps or hangs answers minutes later, or never)
const soon = (p, ms, late) => { let t; return Promise.race([p, new Promise((r) => { t = setTimeout(r, ms); }).then(() => (typeof late === 'function' ? late() : late))]).finally(() => clearTimeout(t)); };
const slowErr = () => { throw Object.assign(new Error('The drive doesn’t answer'), { code: 'ESLOW' }); };
const there = (p, ms = 1500) => soon(fs.access(p).then(() => true, () => false), ms, false);
// n at a time; the first one that fails stops the rest (and is thrown once nothing is running any more)
async function each(list, n, job) {
  let i = 0, bad = null;
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => { while (i < list.length && !bad) try { await job(list[i++]); } catch (e) { bad ||= e; } }));
  if (bad) throw bad;
}
// (some drives can't flush: that alone is no reason to say a note wasn't saved)
const flush = (fh) => fh.sync().catch((e) => { if (!['EINVAL', 'ENOTSUP', 'ENOSYS', 'EPERM', 'EISDIR'].includes(e.code)) throw e; });

const lf = (s) => s.replace(/\r\n?/g, '\n');
// the same words? (Windows and Unix line endings are not a difference)
const sameText = (a, b) => a === b || (typeof a === 'string' && typeof b === 'string' && lf(a) === lf(b));
const sameDir = (a, b) => typeof a === 'string' && typeof b === 'string' && path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

// was `disk` left behind by a crash halfway through writing `text` over `base`? Then it starts like the one and goes on like the other
function torn(disk, text, base) {
  const d = Buffer.from(disk), t = Buffer.from(text), b = Buffer.from(base || '');
  let p = 0; while (p < d.length && p < t.length && d[p] === t[p]) p++;
  return d.subarray(p).equals(b.subarray(p));
}

// "Plan" → "Plan (other version)", "Plan (other version 2)" … (never longer than a note's name may be)
function versionName(name, word, i) {
  const tail = ` (${word}${i > 1 ? ' ' + i : ''})`;
  return name.replace(new RegExp(` \\(${word}( \\d+)?\\)$`), '').slice(0, 150 - tail.length).trim() + tail;
}

// settings.json is one file for the whole vault. Changed on two computers: keep what this one changed since `base`, take the rest from theirs
const J = JSON.stringify, isMap = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
function merge3(base, mine, theirs, deep = true) {
  const out = {};
  for (const k of new Set([...Object.keys(theirs), ...Object.keys(mine)])) {
    const b = base?.[k], m = mine[k], t = theirs[k];
    const v = deep && isMap(m) && isMap(t) ? merge3(isMap(b) ? b : {}, m, t, false) : J(m) !== J(b) ? m : t;
    if (v !== undefined) out[k] = v;
  }
  return out;
}

const nameOf = (file) => path.basename(file, path.extname(file));
const isPage = (file) => /\.(md|canvas)$/i.test(file); // a note or a canvas
const isThought = (file) => path.basename(path.dirname(file)) === 'catch'; // (see catch.js)
const sigOf = (st) => st.mtimeMs + ':' + st.size;
const LOCKED = new Set(['EPERM', 'EBUSY', 'EACCES']);

// tell(event): what the page should know · synced(file): is it in a folder of Google Drive, OneDrive …
function createFiles({ rescueDir, tell = () => {}, synced = () => false, trashItem, retryMs = 2500, listMs = 4000, slowMs = 5000 }) {
  let vault = null;
  const seen = new Map(); // file → what it looked like when wrayt last wrote it or told the page about it
  const settingsOf = () => path.join(vault, '.simpl', 'settings.json');

  /* ---------- one write at a time per file ---------- */
  const queues = new Map(), pending = new Set(), active = new Map(); // active: the newest text on its way to each file
  function order(file, job) {
    const next = (queues.get(file) || Promise.resolve()).catch(() => {}).then(job);
    queues.set(file, next); pending.add(next);
    next.catch(() => {}).finally(() => { pending.delete(next); if (queues.get(file) === next) queues.delete(file); });
    return next;
  }
  const settled = (ms = 3000) => soon(Promise.allSettled([...pending]), ms);

  /* ---------- the rescue folder: a copy of every text that isn't safely in the vault yet ---------- */
  // (every run of wrayt has its own slips, so one from last time that isn't back in the vault yet is never replaced)
  const run = Date.now().toString(36) + process.pid.toString(36), roots = new Set();
  const slip = (file) => path.join(rescueDir(), crypto.createHash('sha1').update(file.toLowerCase()).digest('hex') + '-' + run + '.json');
  const rootOf = (file) => [...roots].filter((v) => file.startsWith(v + path.sep)).sort((a, b) => b.length - a.length)[0];
  const jots = new Map(); let jotNo = 0;
  async function jot(file, text, base) {
    const no = ++jotNo, to = slip(file), tmp = `${to}.${no}.tmp`; jots.set(file, no);
    await fs.mkdir(rescueDir(), { recursive: true });
    const fh = await fs.open(tmp, 'w');
    try { await fh.writeFile(J({ file, vault: rootOf(file), text, base, at: Date.now() })); await flush(fh); } finally { await fh.close(); }
    if (jots.get(file) === no) await fs.rename(tmp, to); else await fs.unlink(tmp); // (a newer text was written down meanwhile, or this one arrived)
    return no;
  }
  async function unjot(file, no) { if (!no || jots.get(file) !== no) return; jots.delete(file); await fs.unlink(slip(file)).catch(() => {}); }

  /* ---------- writing ---------- */
  // In a normal folder: a temporary file beside it that then takes its place. In a synced folder that would upload the
  // temporary file and make a new file out of the note every time (its history in Drive would be gone), so there the
  // note is written in place, with the whole text safe in the rescue folder until that's done.
  async function put(file, data, base) {
    if (!synced(file)) {
      const tmp = `${file}.${process.pid}.tmp`;
      try { await fs.writeFile(tmp, data); await fs.rename(tmp, file); return await mark(file); }
      catch (e) { await fs.unlink(tmp).catch(() => {}); if (!LOCKED.has(e.code)) throw e; } // locked by another program: write in place
    }
    const no = rootOf(file) ? await jot(file, data, base).catch(() => null) : null;
    await over(file, Buffer.from(data));
    await mark(file);
    if (no) await unjot(file, no);
  }
  async function over(file, buf) {
    let fh;
    try { fh = await fs.open(file, 'r+'); } catch (e) { if (e.code !== 'ENOENT') throw e; fh = await fs.open(file, 'wx'); }
    try {
      for (let at = 0; at < buf.length;) at += (await fh.write(buf, at, buf.length - at, at)).bytesWritten;
      await fh.truncate(buf.length); await flush(fh);
    } finally { await fh.close(); }
    if ((await fs.stat(file)).size !== buf.length) throw Object.assign(new Error('Not written completely'), { code: 'EIO' });
  }
  // a new file, all of it or nothing
  async function create(file, data) {
    const fh = await fs.open(file, 'wx');
    try { await fh.writeFile(data); await flush(fh); await fh.close(); }
    catch (e) { await fh.close().catch(() => {}); await fs.unlink(file).catch(() => {}); throw e; }
    await mark(file);
  }
  // keep a text as a note of its own beside `file` (once: the same words again don't make a second one)
  async function keepAs(file, word, data) {
    const ext = path.extname(file);
    for (let i = 1; ; i++) {
      const as = versionName(nameOf(file), word, i), to = path.join(path.dirname(file), as + ext);
      try { await create(to, data); return as; } catch (e) { if (e.code !== 'EEXIST') throw e; }
      if (sameText(await fs.readFile(to, 'utf8'), data.toString('utf8'))) return as;
    }
  }
  async function store(file, text, base) {
    let raw = null;
    try { raw = await fs.readFile(file); } catch (e) { if (e.code !== 'ENOENT') throw e; } // can't be read: don't write over it, try again later
    const disk = raw && raw.toString('utf8'); let other;
    if (disk === text) { await mark(file); return {}; }
    if (disk?.trim() && isPage(file) && !sameText(disk, text)) {
      // (no base given: at least notice a file that changed since wrayt last saw it)
      const strange = typeof base === 'string' ? !sameText(disk, base) : seen.has(file) && seen.get(file) !== sigOf(await fs.stat(file));
      if (strange) other = await keepAs(file, 'other version', raw);
    }
    await put(file, text, disk ?? '');
    if (!other) return {};
    tell({ type: 'other', name: nameOf(file), as: other, canvas: /\.canvas$/i.test(file), ...(isThought(file) ? { thought: true } : {}) });
    return { other };
  }

  const held = new Map(), slow = new Set(); // held: file → { text, base }, not in the vault yet, tried again and again
  // → {} saved · { other: name } saved, and the version found in the file was kept under that name · { later: true } not yet
  function saveText(file, text, base) {
    const mine = { text, base }, waiting = queues.has(file); active.set(file, mine);
    if (waiting) jot(file, text, base).catch(() => {}); // an earlier save of this file is still on its way: write this one down right now
    const job = order(file, async () => {
      if (moved.has(file) && (sameDir(file, moved.get(file)) || !(await there(file)))) return saveText(moved.get(file), text, base); // it got a new name a moment ago
      const h = held.get(file);
      if (h && (base === undefined || sameText(h.text, base))) base = h.base; // what this one is based on never reached the disk
      for (let i = 1; ; i++) {
        try {
          const done = await store(file, text, base);
          held.delete(file); if (active.get(file) === mine) await unjot(file, jots.get(file));
          return done;
        } catch (e) {
          if (LOCKED.has(e.code) && i < 4) { await wait(120 * i); continue; } // sync tools and antivirus hold files for a moment
          await hold(file, text, base);
          return { later: true };
        }
      }
    }).finally(() => { if (active.get(file) === mine) active.delete(file); });
    return soon(job, slowMs, async () => {
      slow.add(file); job.catch(() => {}).then(() => { slow.delete(file); calm(); });
      await jot(file, text, base).catch(() => {}); trouble(file); return { later: true };
    });
  }
  async function hold(file, text, base) {
    held.set(file, { text, base });
    await jot(file, text, base).catch(() => {}); // (its own folder is full too? then it's at least still in memory)
    if (vault && !(await there(vault))) lost();
    trouble(file); retryLater();
  }
  let upset = false;
  function trouble(file) { if (upset) return; upset = true; tell({ type: 'later', name: nameOf(file) }); }
  function calm() { if (upset && !held.size && !slow.size) { upset = false; tell({ type: 'saved' }); } }
  let retryT = null;
  function retryLater() { if (!retryT) { retryT = setTimeout(retry, retryMs); retryT.unref?.(); } }
  async function retry() {
    clearTimeout(retryT); retryT = null;
    await Promise.all([...held.keys()].map((file) => soon(order(file, async () => {
      const h = held.get(file); if (!h) return;
      try { await store(file, h.text, h.base); if (held.get(file) === h) { held.delete(file); await unjot(file, jots.get(file)); } } catch {}
    }), slowMs)));
    const s = heldSettings; if (s) await soon(order(s.file, () => heldSettings === s && storeSettings(s.file, s.mine, s.base)), slowMs);
    calm(); if (held.size || heldSettings) retryLater();
  }

  /* ---------- settings.json ---------- */
  let heldSettings = null;
  async function readSettings(file) {
    let text; try { text = await fs.readFile(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return { text: '', data: null }; throw e; }
    try { const data = JSON.parse(text); if (isMap(data)) return { text, data }; } catch {}
    if (text.trim()) await fs.copyFile(file, file.replace(/\.json$/, '.broken.json')).catch(() => {}); // damaged: keep it aside, start over
    return { text, data: null };
  }
  const saveSettings = (file, mine, base) => order(file, () => storeSettings(file, mine, base));
  async function storeSettings(file, mine, base) {
    if (heldSettings?.file === file) base = heldSettings.base;
    try {
      const { text, data } = await readSettings(file), out = !data || J(data) === J(base) ? mine : merge3(base, mine, data); // (no file, or a damaged one: then ours is all there is)
      if (await there(path.dirname(path.dirname(file)))) await fs.mkdir(path.dirname(file)).catch((e) => { if (e.code !== 'EEXIST') throw e; }); // (its folder was deleted; the vault itself is never made here)
      await put(file, J(out, null, 2), text);
      heldSettings = null;
      if (J(out) !== J(mine)) tell({ type: 'outside', settings: true });
    } catch { heldSettings = { file, mine, base }; if (vault && !(await there(vault))) lost(); retryLater(); }
  }
  const getSettings = async (file) => { await queues.get(file)?.catch(() => {}); return heldSettings?.file === file ? heldSettings.mine : (await readSettings(file)).data || {}; };

  /* ---------- reading ---------- */
  async function read(file) {
    if (queues.has(file)) await soon(queues.get(file).catch(() => {}), slowMs);
    return held.get(file)?.text ?? active.get(file)?.text ?? soon(fs.readFile(file, 'utf8'), 10000, slowErr);
  }
  // Every note with its text. One that can't be read (kept online only, or locked) is listed as `unread`, never as an
  // empty one, and loaded later. Files that didn't change since the last time aren't read again (unless they were brand
  // new then: some drives only tell the time of a change to the nearest 2 seconds).
  const cache = new Map(), reading = new Map(), unread = new Set(), listed = new Set();
  function load(file, st) {
    const sig = sigOf(st), c = cache.get(file); if (c?.sig === sig && (Math.abs(c.at - st.mtimeMs) > 4000 || Date.now() - c.at < 1500)) return c.text;
    if (reading.get(file)?.sig === sig) return reading.get(file).p;
    const r = { sig, p: fs.readFile(file, 'utf8').then((text) => { if (reading.get(file) === r) cache.set(file, { sig, text, at: Date.now() }); return text; }) };
    r.p.catch(() => {}).then(() => { if (reading.get(file) === r) reading.delete(file); });
    reading.set(file, r); return r.p;
  }
  async function pages(dir, ext) { // the files with this ending, also the ones a cloud app shows as a kind of link
    const out = [];
    for (const f of await soon(fs.readdir(dir, { withFileTypes: true }), 8000, slowErr)) {
      if (!f.name.endsWith(ext) || f.isDirectory()) continue;
      const file = path.join(dir, f.name);
      if (f.isFile() || (await fs.lstat(file).catch(() => null))?.isFile()) out.push(file);
    }
    return out;
  }
  async function list(dir, ext) {
    await settled();
    const files = await pages(dir, ext), out = new Map(), first = !listed.has(dir); let late = false;
    listed.add(dir);
    const all = each(files, 12, async (file) => {
      const it = { name: path.basename(file, ext), mtime: 0, text: cache.get(file)?.text ?? '', unread: true };
      try {
        const st = await fs.stat(file); it.mtime = st.mtimeMs; out.set(file, it);
        if (first && !seen.has(file)) seen.set(file, sigOf(st));
        const h = held.get(file) || active.get(file);
        it.text = h ? h.text : await load(file, st); delete it.unread;
        if (unread.delete(file) && late) tell({ type: 'outside', notes: [it.name] });
      } catch (e) { if (e.code === 'ENOENT') out.delete(file); else { out.set(file, it); unreadLater(file); } }
    });
    await soon(all, listMs, () => { late = true; });
    if (late) for (const file of files) if (!out.has(file) || out.get(file).unread) { unread.add(file); if (!out.has(file)) out.set(file, { name: path.basename(file, ext), mtime: 0, text: '', unread: true }); }
    for (const [file, h] of held) if (path.dirname(file) === dir && file.endsWith(ext) && !out.has(file)) out.set(file, { name: path.basename(file, ext), mtime: Date.now(), text: h.text });
    return [...out.values()].map((x) => ({ ...x }));
  }
  let unreadT = null;
  function unreadLater(file) { unread.add(file); if (!unreadT) { unreadT = setTimeout(loadUnread, retryMs * 2); unreadT.unref?.(); } }
  async function loadUnread() {
    unreadT = null; const got = [];
    await each([...unread], 2, async (file) => {
      try { await soon(load(file, await fs.stat(file)), 15000, slowErr); unread.delete(file); got.push(nameOf(file)); }
      catch (e) { if (e.code === 'ENOENT') unread.delete(file); }
    });
    if (got.length) tell({ type: 'outside', notes: got, thoughts: true });
    if (unread.size) unreadLater([...unread][0]);
  }

  /* ---------- what other computers (or other apps) change ---------- */
  async function mark(file) { cache.delete(file); reading.delete(file); try { seen.set(file, sigOf(await fs.stat(file))); } catch { seen.delete(file); } }
  let checking = null, again = false;
  function check(only) { // only: just these files (what the watcher named)
    if (!vault || isLost) return Promise.resolve();
    if (checking) { again = true; return checking; }
    checking = look(only).catch(() => {}).finally(() => { checking = null; if (again) { again = false; check(); } });
    return checking;
  }
  async function look(only) {
    const root = vault, dir = path.join(root, 'canvases'), now = new Map();
    await settled();
    let files = only && [...only];
    if (!files) {
      try { files = [...await pages(root, '.md'), ...await pages(dir, '.canvas').catch((e) => { if (e.code === 'ENOENT') return []; throw e; }), settingsOf()]; }
      catch { if (!(await there(root))) lost(); return; }
    }
    await soon(each(files, 12, async (file) => { try { now.set(file, sigOf(await fs.stat(file))); } catch (e) { if (e.code === 'ENOENT') now.set(file, null); } }), 8000); // (no answer: not deleted, just unknown)
    if (root !== vault) return;
    if (!only) for (const file of seen.keys()) if (!files.includes(file) && isPage(file) && path.dirname(file) === (/\.md$/i.test(file) ? root : dir)) now.set(file, null);
    if ([...now.values()].every((s) => s === null) && !(await there(root))) return lost(); // nothing was deleted: the whole drive is away
    const out = { notes: [], gone: [], canvases: [], settings: false };
    for (const [file, sig] of now) {
      if (queues.has(file) || held.has(file) || sameDir(file, moved.get(file))) continue; // wrayt itself is writing it (or it's the old spelling of its name)
      if ((seen.get(file) ?? null) === sig) continue;
      const isNote = /\.md$/i.test(file); if (isPage(file) && !listed.has(isNote ? root : dir)) continue; // the page hasn't asked for any yet
      if (sig === null) seen.delete(file); else seen.set(file, sig);
      if (!isPage(file)) out.settings = true;
      else if (!isNote) out.canvases.push(nameOf(file));
      else (sig === null ? out.gone : out.notes).push(nameOf(file));
    }
    if (out.settings || out.notes.length || out.gone.length || out.canvases.length) tell({ type: 'outside', ...out });
  }
  let watcher = null, watchT = null, named = new Set(), pictures = false, thoughts = false;
  function watch() {
    unwatch();
    try {
      watcher = fss.watch(vault, { recursive: true }, (_, rel) => {
        if (rel && /\.tmp$|^\.trash|^\.simpl[\\/]fonts|^\.tmp\./i.test(rel)) return;
        if (rel && /^attachments[\\/]/i.test(rel)) pictures = true;
        else if (rel && /^catch([\\/]|$)/i.test(rel)) thoughts = true;
        else if (rel && /^([^\\/]+\.md|canvases[\\/][^\\/]+\.canvas|\.simpl[\\/]settings\.json)$/i.test(rel)) named?.add(path.join(vault, rel));
        else if (rel && !/^canvases$/i.test(rel)) return;
        else named = null; // something changed, but Windows doesn't say what: look at everything
        clearTimeout(watchT); watchT = setTimeout(() => {
          const only = named; named = new Set();
          if (pictures) { pictures = false; tell({ type: 'outside', pictures: true }); }
          if (thoughts) { thoughts = false; tell({ type: 'outside', thoughts: true }); }
          if (!only || only.size) check(only);
        }, 300);
      });
      watcher.on('error', () => { unwatch(); check(); });
    } catch {} // (some virtual drives can't be watched: coming back to the window looks too)
  }
  function unwatch() { clearTimeout(watchT); named = new Set(); try { watcher?.close(); } catch {} watcher = null; }

  /* ---------- the drive goes away and comes back ---------- */
  let isLost = false, backT = null;
  function lost() {
    if (isLost) return; isLost = true; unwatch(); tell({ type: 'gone' });
    const root = vault;
    const ask = async () => {
      if (vault !== root) return;
      if (!(await there(root))) { backT = setTimeout(ask, retryMs); backT.unref?.(); return; }
      isLost = false; watch(); await retry(); tell({ type: 'back' }); check();
    };
    backT = setTimeout(ask, retryMs); backT.unref?.();
  }

  // the vault that's open now
  function use(dir) {
    vault = dir; roots.add(dir); isLost = false; clearTimeout(backT); seen.clear(); listed.clear(); cache.clear(); unread.clear();
    const s = settingsOf(); fs.stat(s).then((st) => { if (vault === dir && !seen.has(s)) seen.set(s, sigOf(st)); }, () => {});
    watch();
  }

  /* ---------- a new note, a new name, the bin ---------- */
  const moved = new Map(); // old name → new one, for a save that was already on its way when the note got its new name
  // Windows takes "ideas" and "Ideas" for the same name: a file that only gets other capitals isn't in its own way
  async function taken(from, to) {
    if (!(await fs.lstat(to).then(() => true, (e) => { if (e.code === 'ENOENT') return false; throw e; }))) return false;
    return from.toLowerCase() !== to.toLowerCase() || (await fs.readdir(path.dirname(to))).includes(path.basename(to));
  }
  // → false if there is a file with that name already
  const rename = (from, to) => order(from, async () => {
    if (held.has(from)) throw new Error('Not saved yet');
    if (await taken(from, to)) return false;
    await fs.rename(from, to);
    moved.set(from, to); moved.delete(to); setTimeout(() => { if (moved.get(from) === to) moved.delete(from); }, 30000).unref?.();
    seen.delete(from); cache.delete(from); await mark(to);
    return true;
  });
  async function make(file) { await create(file, ''); moved.delete(file); }
  // → {} it's in the Recycle Bin · { folder: '.trash' } this drive has none, so it lies in the vault's own bin
  const trash = (file) => order(file, async () => {
    if (held.has(file) || !(await there(vault))) throw new Error('Can’t be deleted right now');
    try { await trashItem(file); } catch {}
    if (!(await there(file))) { await mark(file); return {}; }
    return away(file);
  });
  async function away(file) {
    const bin = path.join(vault, '.trash'), ext = path.extname(file), name = nameOf(file);
    await fs.mkdir(bin).catch((e) => { if (e.code !== 'EEXIST') throw e; });
    let to = path.join(bin, name + ext); for (let i = 2; await there(to); i++) to = path.join(bin, `${name} (${i})${ext}`);
    await fs.rename(file, to); await mark(file);
    return { folder: '.trash' };
  }
  const putAway = (file) => order(file, () => away(file)); // straight into the vault's own bin

  // a file that arrives from elsewhere: what's there already stays as it is, unless a crash left only the beginning of it
  const add = (file, data) => order(file, async () => {
    try { await create(file, data); return true; } catch (e) { if (e.code !== 'EEXIST') throw e; }
    const was = await fs.readFile(file, 'utf8'); if (was.length < data.length && data.startsWith(was)) { await over(file, Buffer.from(data)); await mark(file); }
    return false;
  });

  /* ---------- the next start ---------- */
  // what couldn't be saved last time goes into the vault now. → [{ name, as, canvas }]: `as` if the note is a different
  // one by now, so the rescued text got its own. from: where this vault was before (its drive got another letter)
  async function restore(from) {
    const out = [], root = vault;
    for (const { at, s } of await slips()) {
      if (typeof s.text !== 'string' || !s.file || !(sameDir(root, s.vault) || sameDir(from, s.vault)) || held.has(s.file) || active.has(s.file)) continue;
      const file = path.resolve(root, path.relative(s.vault, s.file));
      if (!file.startsWith(path.resolve(root) + path.sep)) continue;
      await order(file, async () => {
        let disk = null; try { disk = await fs.readFile(file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
        const told = { name: nameOf(file), canvas: /\.canvas$/i.test(file), ...(isThought(file) ? { thought: true } : {}) };
        if (disk !== null && sameText(disk, s.text)) {} // it did arrive
        else if (disk === null || !disk.trim() || sameText(disk, s.base) || torn(disk, s.text, s.base)) {
          await fs.mkdir(path.dirname(file), { recursive: true }); await over(file, Buffer.from(s.text)); await mark(file);
          if (isPage(file)) out.push(told);
        } else if (isPage(file)) out.push({ ...told, as: await keepAs(file, 'rescued', Buffer.from(s.text)) });
        await fs.unlink(at);
      }).catch(() => {}); // not now: it stays in the rescue folder for the next time
    }
    return out;
  }
  async function slips() { // oldest first
    const out = [];
    for (const f of await fs.readdir(rescueDir()).catch(() => [])) try { const at = path.join(rescueDir(), f); if (f.endsWith('.json')) out.push({ at, s: JSON.parse(await fs.readFile(at, 'utf8')) }); } catch {}
    return out.sort((a, b) => a.s.at - b.s.at);
  }
  // how many texts of this vault wait to get back into it
  const rescued = async (dir) => (await slips()).filter(({ s }) => sameDir(s.vault, dir) && isPage(s.file)).length;

  // quitting: let the last saves finish, and write down what doesn't get there
  async function finish(ms = 3000) {
    await settled(ms);
    for (const [file, { text, base }] of active) await jot(file, text, base).catch(() => {});
  }

  return {
    saveText, saveSettings, getSettings, read, list, rename, make, add, trash, putAway, use, check, retry, restore, rescued, finish, settled, unwatch,
    write: (file, data) => order(file, () => put(file, data)), // the app's own files
    get busy() { return pending.size > 0; }, get waiting() { return held.size > 0 || slow.size > 0; }, get lost() { return isLost; },
  };
}

module.exports = { createFiles, sameText, sameDir, torn, versionName, merge3, soon, there, each };
