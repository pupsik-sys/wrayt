import { test } from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import fsp from 'node:fs/promises'; import os from 'node:os'; import path from 'node:path'; import { createRequire } from 'node:module';
const { createFinder, mountsOf, networkLetters, within, copyVault, freeName, isPart } = createRequire(import.meta.url)('../electron/cloud.js');

const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'wrayt-cloud-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const put = (root, files) => { for (const [f, x] of Object.entries(files)) { const p = path.join(root, f); fs.mkdirSync(x === null ? p : path.dirname(p), { recursive: true }); if (x !== null) fs.writeFileSync(p, x); } };
// a pretend computer: home, drives and registry in one folder
function pc(t, files, { reg = {}, env = {}, drives = ['G'], ...more } = {}) {
  const root = tmp(t); put(root, { home: null, local: null, ...files });
  const find = createFinder({ fs: fsp, home: path.join(root, 'home'), drives: drives.map((x) => path.join(root, 'drives', x)), reg: async (k) => reg[k] || '', env: { LOCALAPPDATA: path.join(root, 'local'), ...Object.fromEntries(Object.entries(env).map(([k, v]) => [k, path.join(root, v)])) }, ...more });
  return { root, find: async (ms) => (await find(ms)).map((f) => ({ ...f, dir: path.relative(root, f.dir).replaceAll('\\', '/'), root: path.relative(root, f.root).replaceAll('\\', '/') })) };
}
const APP = { 'local/Google/DriveFS': null };

test('streamed Google Drive, in any language', async (t) => {
  for (const name of ['My Drive', 'Meine Ablage', 'Mon Drive', 'マイドライブ']) {
    const { find } = pc(t, { ...APP, 'drives/G/.shortcut-targets-by-id': null, [`drives/G/${name}/a.txt`]: 'x', 'drives/G/Shared drives': null });
    assert.deepEqual(await find(), [{ kind: 'google', dir: 'drives/G/' + name, root: 'drives/G', id: 'google', label: 'Google Drive' }]);
  }
  // a language wrayt doesn't know: the only folder beside the hidden one
  const { find } = pc(t, { ...APP, 'drives/G/.shortcut-targets-by-id': null, 'drives/G/Qurilmam': null });
  assert.equal((await find())[0].dir, 'drives/G/Qurilmam');
});

test('one sign alone is not Google Drive', async (t) => {
  assert.deepEqual(await pc(t, { 'drives/G/My Drive': null }).find(), []);                       // a stick with a folder like that
  assert.deepEqual(await pc(t, { 'home/My Drive': null }).find(), []);                           // a normal folder like that
  assert.deepEqual(await pc(t, { ...APP, 'drives/G/Photos': null, 'home/Documents': null }).find(), []); // installed, not signed in
  assert.equal((await pc(t, { 'drives/G/My Drive': null, 'drives/G/.shortcut-targets-by-id': null }).find()).length, 1);
});

test('mirrored Google Drive: in the home folder, somewhere else, or behind a shortcut', async (t) => {
  assert.equal((await pc(t, { ...APP, 'home/Meine Ablage/a.txt': 'x' }).find())[0].dir, 'home/Meine Ablage');
  assert.equal((await pc(t, { 'home/My Drive/.tmp.driveupload': null }).find())[0].dir, 'home/My Drive');
  let root; const far = pc(t, { ...APP, 'drives/D/Cloud/a.txt': 'x' }, { mirrors: async () => [path.join(root, 'drives/D/Cloud')] }); root = far.root;
  assert.equal((await far.find())[0].dir, 'drives/D/Cloud');
  let r2; const link = pc(t, { ...APP, 'drives/G/.shortcut-targets-by-id': null, 'drives/G/My Drive.lnk': '', 'drives/D/Mine/a.txt': 'x' }, { readLink: () => path.join(r2, 'drives/D/Mine') }); r2 = link.root;
  assert.equal((await link.find())[0].dir, 'drives/D/Mine');
});

test('a folder left over from mirroring loses against the drive that is there now', async (t) => {
  const { find } = pc(t, { ...APP, 'home/My Drive/old.txt': 'x', 'drives/G/.shortcut-targets-by-id': null, 'drives/G/My Drive': null });
  assert.deepEqual((await find()).map((f) => f.dir), ['drives/G/My Drive']);
});

test('OneDrive, Dropbox and iCloud', async (t) => {
  const { find, root } = pc(t, { 'home/OneDrive': null, 'home/OneDrive - Uni': null, 'home/Dropbox': null, 'home/iCloudDrive': null, 'local/Dropbox/info.json': '{}' },
    { env: { OneDrive: 'home/OneDrive', OneDriveConsumer: 'home/OneDrive', OneDriveCommercial: 'home/OneDrive - Uni' } });
  fs.writeFileSync(path.join(root, 'local/Dropbox/info.json'), JSON.stringify({ personal: { path: path.join(root, 'home/Dropbox') } }));
  assert.deepEqual((await find()).map((f) => [f.id, f.label]), [['onedrive', 'OneDrive'], ['onedrive2', 'OneDrive - Uni'], ['dropbox', 'Dropbox'], ['icloud', 'iCloud Drive']]);
});

test('a drive that never answers doesn’t hold anything up, and is asked only once', async (t) => {
  let asked = 0; const slow = { ...fsp, readdir: (p, o) => (/drives.Z$/.test(p) ? (asked++, new Promise(() => {})) : fsp.readdir(p, o)) };
  const { find } = pc(t, { ...APP, 'drives/G/.shortcut-targets-by-id': null, 'drives/G/My Drive': null, 'home/OneDrive': null }, { drives: ['Z', 'G'], fs: slow, env: { OneDrive: 'home/OneDrive' } });
  const t0 = Date.now(); assert.deepEqual((await find(300)).map((f) => f.kind), ['google', 'onedrive']); await find(200);
  assert.ok(Date.now() - t0 < 900, Date.now() - t0 + ' ms'); assert.equal(asked, 1);
});

test('registry: mount points and network drives', () => {
  const reg = `\r\nHKEY_CURRENT_USER\\Software\\Google\\DriveFS\r\n    PerAccountPreferences    REG_SZ    {"per_account_preferences":[{"key":"1","value":{"mount_point_path":"G"}},{"key":"2","value":{"mount_point_path":"C:\\\\Users\\\\x\\\\GDrive"}}]}\r\n    DefaultMountPoint    REG_SZ    %HOME_DIR%\\Drive\r\n`;
  assert.deepEqual(mountsOf(reg, { HOME_DIR: 'C:\\Users\\x' }), ['G:\\', 'C:\\Users\\x\\GDrive', 'C:\\Users\\x\\Drive']);
  assert.deepEqual(mountsOf(''), []);
  assert.deepEqual([...networkLetters('HKEY_CURRENT_USER\\Network\\Z\r\nHKEY_CURRENT_USER\\Network\\n\r\n')], ['Z', 'N']);
});

test('within', () => {
  assert.ok(within('G:\\', 'g:\\my drive\\wrayt')); assert.ok(within('C:\\a', 'C:\\A')); assert.ok(!within('C:\\a', 'C:\\ab')); assert.ok(!within('C:\\a', 'D:\\a')); assert.ok(within('C:\\a', 'C:\\a\\..b'));
});

/* ---------- the copy ---------- */
const VAULT = { 'One.md': 'first', 'Two.md': 'zwei ü 日本', 'attachments/p.png': 'x'.repeat(700000), 'canvases/C.canvas': '{}', '.simpl/settings.json': '{"order":["One"]}', 'drawings/empty': null, 'One.md.123.tmp': 'half', '.trash/Old.md': 'old' };
function setup(t) { const root = tmp(t); put(root, { 'Google Drive': null }); put(path.join(root, 'notes'), VAULT); return { fs: fsp, vault: path.join(root, 'notes'), into: path.join(root, 'Google Drive'), name: 'notes' }; }
const tree = (d) => fs.readdirSync(d, { recursive: true }).map(String).sort().map((p) => p.replaceAll('\\', '/'));

test('copies everything but temporary files, keeps the times, leaves the old folder alone', async (t) => {
  const o = setup(t); fs.utimesSync(path.join(o.vault, 'One.md'), 1e9, 1e9); const before = tree(o.vault), seen = [], parts = [];
  const to = await copyVault({ ...o, progress: (a, b) => seen.push([a, b]), part: async (p) => void parts.push(p) });
  assert.equal(to, path.join(o.into, 'wrayt', 'notes'));
  assert.deepEqual(tree(to), before.filter((f) => !f.endsWith('.tmp'))); assert.deepEqual(tree(o.vault), before);
  for (const f of ['One.md', 'Two.md', 'attachments/p.png', '.trash/Old.md']) assert.equal(fs.readFileSync(path.join(to, f), 'utf8'), VAULT[f]);
  assert.equal(fs.statSync(path.join(to, 'One.md')).mtimeMs, 1e12);
  assert.deepEqual(seen.at(-1), [12, 12]); assert.ok(isPart(parts[0])); assert.deepEqual(fs.readdirSync(path.join(o.into, 'wrayt')), ['notes']);
});

test('a file that changes while it is copied arrives in its newest version', async (t) => {
  const o = setup(t); // (all copied, not compared yet)
  const to = await copyVault({ ...o, progress: (n) => { if (n === 6) { fs.writeFileSync(path.join(o.vault, 'Two.md'), 'changed'); fs.writeFileSync(path.join(o.vault, 'New.md'), 'new'); } } });
  assert.equal(fs.readFileSync(path.join(to, 'Two.md'), 'utf8'), 'changed'); assert.equal(fs.readFileSync(path.join(to, 'New.md'), 'utf8'), 'new');
});

test('a copy with a wrong byte is noticed and made again', async (t) => {
  const o = setup(t); let bad = 0;
  const flaky = { ...fsp, copyFile: async (a, b) => { await fsp.copyFile(a, b); if (/Two\.md$/.test(a) && !bad++) fs.writeFileSync(b, 'zwei ü 日x本'.slice(0, 9)); } };
  const to = await copyVault({ ...o, fs: flaky }); assert.equal(bad, 2); assert.equal(fs.readFileSync(path.join(to, 'Two.md'), 'utf8'), VAULT['Two.md']);
});

test('stopped, unreadable, no space, already there: nothing half stays behind', async (t) => {
  const o = setup(t), left = () => tree(o.into), code = (c) => (e) => e.code === c;
  let n = 0; await assert.rejects(copyVault({ ...o, stopped: () => ++n > 6 }), code('stopped')); assert.deepEqual(left(), []);
  const locked = { ...fsp, copyFile: async (a, b) => { if (/Two/.test(a)) throw Object.assign(new Error(), { code: 'EBUSY' }); return fsp.copyFile(a, b); }, access: async (p, m) => { if (/Two/.test(p)) throw new Error(); return fsp.access(p, m); } };
  await assert.rejects(copyVault({ ...o, fs: locked }), (e) => e.code === 'unreadable' && e.file === 'Two.md'); assert.deepEqual(left(), []);
  await assert.rejects(copyVault({ ...o, fs: { ...fsp, statfs: async () => ({ bavail: 10, bsize: 1000 }) } }), (e) => e.code === 'space' && e.room === 10000); assert.deepEqual(left(), []);
  put(o.into, { 'wrayt/notes/Theirs.md': 'theirs' });
  await assert.rejects(copyVault(o), code('exists')); assert.deepEqual(left(), ['wrayt', 'wrayt/notes', 'wrayt/notes/Theirs.md']);
  assert.equal(await freeName(fsp, o.into, 'notes'), 'notes 2');
  assert.deepEqual(tree(await copyVault({ ...o, name: 'notes 2' })).length, tree(o.vault).length - 1); assert.equal(fs.readFileSync(path.join(o.into, 'wrayt/notes/Theirs.md'), 'utf8'), 'theirs');
});

test('the folder can get its name late (the sync app still holds a file)', async (t) => {
  const o = setup(t); let n = 0;
  const to = await copyVault({ ...o, fs: { ...fsp, rename: async (a, b) => { if (n++ < 3) throw Object.assign(new Error(), { code: 'EPERM' }); return fsp.rename(a, b); } } });
  assert.equal(n, 4); assert.ok(fs.existsSync(path.join(to, 'One.md')));
});

test('never into itself', async (t) => {
  const o = setup(t); await assert.rejects(copyVault({ ...o, into: o.vault }), (e) => e.code === 'inside'); assert.ok(!fs.existsSync(path.join(o.vault, 'wrayt')));
  await assert.rejects(copyVault({ ...o, into: path.dirname(o.into), vault: path.join(path.dirname(o.into), 'wrayt', 'notes', 'deep') }), (e) => e.code === 'inside');
});
