import { test } from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import fsp from 'node:fs/promises'; import os from 'node:os'; import path from 'node:path'; import { createRequire } from 'node:module';
const { createFiles, sameText, torn, versionName, merge3 } = createRequire(import.meta.url)('../electron/files.js');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, ms = 4000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await f()) return true; await wait(15); } return false; };
function setup(t, { synced = true, files = {}, ...o } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wrayt-files-')), vault = path.join(root, 'notes'), events = [];
  fs.mkdirSync(path.join(vault, '.simpl'), { recursive: true }); fs.mkdirSync(path.join(vault, 'canvases'));
  for (const [f, x] of Object.entries(files)) fs.writeFileSync(path.join(vault, f), x);
  const make = () => { const x = createFiles({ rescueDir: () => path.join(root, 'rescue'), synced: () => synced, tell: (e) => events.push(e), trashItem: async (f) => fsp.unlink(f), retryMs: 40, ...o }); x.use(vault); open.push(x); return x; };
  const open = []; t.after(async () => { for (const x of open) { x.unwatch(); await x.settled(); } fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); });
  return { root, vault, events, make, f: make(), p: (n) => path.join(vault, n), has: (n) => fs.readFileSync(path.join(vault, n), 'utf8'), put: (n, x) => fs.writeFileSync(path.join(vault, n), x),
    ls: () => fs.readdirSync(vault).filter((x) => x.endsWith('.md')).sort(), rescue: () => (fs.existsSync(path.join(root, 'rescue')) ? fs.readdirSync(path.join(root, 'rescue')) : []) };
}

test('line endings are no difference', () => { assert.ok(sameText('a\r\nb', 'a\nb')); assert.ok(!sameText('a\nb', 'a\n\nb')); assert.ok(!sameText('a', undefined)); });
test('versionName', () => {
  assert.equal(versionName('Plan', 'other version', 1), 'Plan (other version)'); assert.equal(versionName('Plan (other version)', 'other version', 2), 'Plan (other version 2)');
  assert.equal(versionName('Plan (other version 2)', 'other version', 1), 'Plan (other version)'); assert.equal(versionName('x'.repeat(150), 'other version', 1).length, 150);
});
test('torn: a crash at any byte is recognised, another text isn’t', () => {
  const base = 'Die alte Fassung, lang genug.', text = 'Die neue Fassung ist kürzer.';
  const b = Buffer.from(base), n = Buffer.from(text);
  for (let i = 0; i <= n.length; i++) assert.ok(torn(Buffer.concat([n.subarray(0, i), b.subarray(i)]), text, base), 'at ' + i);
  assert.ok(torn(Buffer.concat([Buffer.from('longer than it was'), Buffer.from('')]), 'longer than it was', 'long')); assert.ok(!torn('something else', text, base));
});
test('merge3: both computers keep what they changed', () => {
  const base = { order: ['a', 'b'], parents: { b: 'a' }, sizes: { a: 1 }, last: 'a', old: 1 };
  assert.deepEqual(merge3(base, { ...base, parents: { b: 'a', c: 'a' }, last: 'c' }, { order: ['b', 'a'], parents: { d: 'a' }, sizes: { a: 1, d: 2 }, last: 'b' }),
    { order: ['b', 'a'], parents: { d: 'a', c: 'a' }, sizes: { a: 1, d: 2 }, last: 'c' });
  assert.deepEqual(merge3({}, { spots: { a: 1 } }, base), { ...base, spots: { a: 1 } }); // settings that couldn't be read at the start aren't lost
});

for (const synced of [true, false]) test(`fast saving makes no copies and leaves nothing behind (${synced ? 'synced' : 'normal'} folder)`, async (t) => {
  const { f, p, has, ls, rescue, events, vault } = setup(t, { synced, files: { 'A.md': 'x' } }); await f.list(vault, '.md');
  let base = 'x'; const all = [];
  for (let i = 0; i < 60; i++) { const text = 'x' + 'y'.repeat(i % 7) + i; all.push(f.saveText(p('A.md'), text, base)); base = text; if (i % 9 === 0) await wait(3); }
  assert.ok((await Promise.all(all)).every((r) => !r.other && !r.later)); assert.equal(has('A.md'), base); assert.deepEqual(ls(), ['A.md']);
  await wait(500); assert.deepEqual(events, []); assert.deepEqual(rescue(), []); assert.deepEqual(fs.readdirSync(vault).sort(), ['.simpl', 'A.md', 'canvases']);
});

test('changed on another computer: their version is kept first, once', async (t) => {
  const { f, p, has, put, ls, events } = setup(t, { files: { 'A.md': 'one' } });
  put('A.md', 'theirs'); assert.deepEqual(await f.saveText(p('A.md'), 'ours', 'one'), { other: 'A (other version)' });
  assert.equal(has('A.md'), 'ours'); assert.equal(has('A (other version).md'), 'theirs'); assert.deepEqual(events, [{ type: 'other', name: 'A', as: 'A (other version)', canvas: false }]);
  assert.deepEqual(await f.saveText(p('A.md'), 'ours 2', 'ours'), {});
  put('A.md', 'theirs'); assert.equal((await f.saveText(p('A.md'), 'ours 3', 'ours 2')).other, 'A (other version)'); // the same words again
  put('A.md', 'theirs 2'); assert.equal((await f.saveText(p('A.md'), 'ours 4', 'ours 3')).other, 'A (other version 2)');
  assert.deepEqual(ls(), ['A (other version 2).md', 'A (other version).md', 'A.md']);
});

test('no conflict: same words, other line endings, an emptied note, a deleted one', async (t) => {
  const { f, p, has, put, ls } = setup(t, { files: { 'A.md': 'a\r\nb', 'B.md': 'b', 'C.md': 'c', 'D.md': 'd' } });
  assert.deepEqual(await f.saveText(p('A.md'), 'a\nb\nc', 'a\nb'), {}); put('B.md', 'same'); assert.deepEqual(await f.saveText(p('B.md'), 'same', 'b'), {});
  put('C.md', ''); assert.deepEqual(await f.saveText(p('C.md'), 'mine', 'c'), {}); fs.unlinkSync(p('D.md')); assert.deepEqual(await f.saveText(p('D.md'), 'still here', 'd'), {});
  assert.deepEqual(ls(), ['A.md', 'B.md', 'C.md', 'D.md']); assert.equal(has('D.md'), 'still here'); assert.equal(has('C.md'), 'mine');
});

test('without a base: only a file that changed since wrayt saw it is kept', async (t) => {
  const { f, p, put, vault } = setup(t, { files: { 'A.md': 'a', 'B.md': 'b' } }); await f.list(vault, '.md');
  assert.deepEqual(await f.saveText(p('A.md'), 'a2'), {}); assert.deepEqual(await f.saveText(p('A.md'), 'a3'), {});
  put('B.md', 'theirs'); assert.equal((await f.saveText(p('B.md'), 'b2')).other, 'B (other version)');
});

test('canvases get their other version beside them', async (t) => {
  const { f, p, has, put } = setup(t); put('canvases/C.canvas', '{"nodes":[1]}');
  assert.equal((await f.saveText(p('canvases/C.canvas'), '{"nodes":[2]}', '{}')).other, 'C (other version)'); assert.equal(has('canvases/C (other version).canvas'), '{"nodes":[1]}');
});

test('the vault goes away while writing: kept, tried again, saved when it’s back', async (t) => {
  const { f, p, has, ls, events, vault, rescue } = setup(t, { files: { 'A.md': 'one' } }); await f.list(vault, '.md');
  f.unwatch(); fs.renameSync(vault, vault + '-away');
  assert.deepEqual(await f.saveText(p('A.md'), 'two', 'one'), { later: true }); assert.deepEqual(await f.saveText(p('A.md'), 'three', 'two'), { later: true });
  assert.equal(await f.read(p('A.md')), 'three'); assert.equal(rescue().length, 1); assert.ok(!fs.existsSync(vault)); // (and no new folder was made)
  fs.renameSync(vault + '-away', vault); assert.ok(await until(() => !f.waiting && has('A.md') === 'three'));
  assert.ok(await until(() => events.some((e) => e.type === 'back'))); assert.deepEqual(ls(), ['A.md']); assert.deepEqual(rescue(), []);
  assert.deepEqual(events.filter((e) => e.type !== 'outside').map((e) => e.type), ['gone', 'later', 'saved', 'back']);
});

test('… and somebody else wrote the note meanwhile', async (t) => {
  const { f, p, has, put, vault } = setup(t, { files: { 'A.md': 'one' } }); f.unwatch(); fs.renameSync(vault, vault + '-away');
  await f.saveText(p('A.md'), 'two', 'one'); await f.saveText(p('A.md'), 'three', 'two'); fs.writeFileSync(path.join(vault + '-away', 'A.md'), 'theirs'); fs.renameSync(vault + '-away', vault);
  assert.ok(await until(() => has('A.md') === 'three')); assert.equal(has('A (other version).md'), 'theirs'); put('x.md', '');
});

test('read-only file: the text waits, and is written as soon as it can be', async (t) => {
  const { f, p, has, vault, rescue } = setup(t, { files: { 'A.md': 'one' } }); fs.chmodSync(p('A.md'), 0o444);
  assert.deepEqual(await f.saveText(p('A.md'), 'two', 'one'), { later: true }); assert.equal(has('A.md'), 'one'); assert.equal(rescue().length, 1);
  assert.equal((await f.list(vault, '.md'))[0].text, 'two');
  fs.chmodSync(p('A.md'), 0o666); assert.ok(await until(() => has('A.md') === 'two')); assert.ok(await until(() => !rescue().length));
});

test('quit or crash before it was saved: the next start brings it back', async (t) => {
  const { f, p, has, put, make, vault, rescue } = setup(t, { retryMs: 60000, files: { 'A.md': 'one', 'B.md': 'one', 'C.md': 'one' } });
  f.unwatch(); fs.renameSync(vault, vault + '-away'); await f.saveText(p('A.md'), 'two', 'one'); await f.saveText(p('B.md'), 'two', 'one'); await f.saveText(p('New.md'), 'fresh', ''); await f.saveText(p('C.md'), 'zwei!', 'one');
  fs.renameSync(vault + '-away', vault); put('B.md', 'theirs'); put('C.md', 'zwe'); assert.equal(rescue().length, 4); // C: a crash after 3 letters
  const g = make(); assert.equal(await g.rescued(vault), 4);
  assert.deepEqual((await g.restore()).sort((a, b) => a.name.localeCompare(b.name)), [{ name: 'A', canvas: false }, { name: 'B', canvas: false, as: 'B (rescued)' }, { name: 'C', canvas: false }, { name: 'New', canvas: false }]);
  assert.deepEqual([has('A.md'), has('B.md'), has('B (rescued).md'), has('C.md'), has('New.md')], ['two', 'theirs', 'two', 'zwei!', 'fresh']); assert.deepEqual(rescue(), []);
});

test('a drive that hangs: saving answers, and everything is written down', async (t) => {
  const { f, p, has, rescue } = setup(t, { slowMs: 60, files: { 'A.md': 'one' } }), real = fsp.readFile; let go; const gate = new Promise((r) => (go = r));
  fsp.readFile = async (x, ...a) => { if (String(x).endsWith('A.md')) await gate; return real(x, ...a); };
  try {
    assert.deepEqual(await f.saveText(p('A.md'), 'two', 'one'), { later: true }); assert.deepEqual(await f.saveText(p('A.md'), 'three', 'two'), { later: true });
    const s = JSON.parse(fs.readFileSync(path.join(path.dirname(p('')), 'rescue', rescue().find((x) => x.endsWith('.json'))), 'utf8')); assert.equal(s.text, 'three');
  } finally { go(); fsp.readFile = real; }
  assert.ok(await until(() => has('A.md') === 'three' && !rescue().length));
});

test('a new name while a save is on its way', async (t) => {
  const { f, p, has, ls } = setup(t, { files: { 'A.md': 'one' } });
  const r = f.rename(p('A.md'), p('B.md')), s = f.saveText(p('A.md'), 'one more', 'one'); await r; assert.deepEqual(await s, {});
  assert.deepEqual(ls(), ['B.md']); assert.equal(has('B.md'), 'one more');
  await f.make(p('A.md')); await f.saveText(p('A.md'), 'another', ''); assert.equal(has('A.md'), 'another'); assert.equal(has('B.md'), 'one more');
});

test('the page hears about changes from outside, not about its own', async (t) => {
  const { f, p, put, events, vault } = setup(t, { files: { 'A.md': 'a', 'B.md': 'b', 'canvases/C.canvas': '{}' } }); await f.list(vault, '.md'); await f.list(path.join(vault, 'canvases'), '.canvas');
  await f.saveText(p('A.md'), 'mine', 'a'); await f.make(p('Made.md')); await f.trash(p('Made.md')); await f.saveSettings(p('.simpl/settings.json'), { a: 1 }, {}); await wait(450); assert.deepEqual(events, []);
  put('A.md', 'theirs!'); put('New.md', 'n'); fs.unlinkSync(p('B.md')); put('canvases/C.canvas', '{"nodes":[]}'); put('.simpl/settings.json', '{"a":2}');
  const all = () => events.reduce((o, e) => ({ notes: [...o.notes, ...(e.notes || [])], gone: [...o.gone, ...(e.gone || [])], canvases: [...o.canvases, ...(e.canvases || [])], settings: o.settings || !!e.settings }), { notes: [], gone: [], canvases: [], settings: false });
  assert.ok(await until(() => all().settings && all().canvases.length && all().gone.length && all().notes.length > 1)); const o = all(); assert.deepEqual([new Set(o.notes), o.gone, o.canvases], [new Set(['A', 'New']), ['B'], ['C']]);
});

test('without any news from the drive, looking again finds it', async (t) => {
  const { f, put, events, vault } = setup(t, { files: { 'A.md': 'a' } }); await f.list(vault, '.md'); f.unwatch(); put('A.md', 'theirs'); await wait(400); assert.deepEqual(events, []);
  await f.check(); assert.deepEqual(events, [{ type: 'outside', notes: ['A'], gone: [], canvases: [], settings: false }]); await f.check(); assert.equal(events.length, 1);
});

test('a note that can’t be read is listed as unread, not as empty, and comes later', async (t) => {
  const { f, vault, events } = setup(t, { files: { 'A.md': 'a', 'B.md': 'b' } }), real = fsp.readFile; let off = true;
  fsp.readFile = async (x, ...a) => { if (off && String(x).endsWith('B.md')) throw Object.assign(new Error(), { code: 'EIO' }); return real(x, ...a); };
  try {
    const l = (await f.list(vault, '.md')).sort((a, b) => a.name.localeCompare(b.name)); assert.deepEqual(l.map((n) => [n.name, n.text, !!n.unread]), [['A', 'a', false], ['B', '', true]]);
    assert.deepEqual(await f.saveText(path.join(vault, 'B.md'), 'x', ''), { later: true }); // not written over
    assert.equal(fs.readFileSync(path.join(vault, 'B.md'), 'utf8'), 'b'); off = false; assert.ok(await until(() => events.some((e) => e.notes?.includes('B'))));
    assert.ok(await until(() => fs.existsSync(path.join(vault, 'B (other version).md')))); assert.equal(fs.readFileSync(path.join(vault, 'B (other version).md'), 'utf8'), 'b');
  } finally { fsp.readFile = real; }
});

test('slow files don’t hold up the list', async (t) => {
  const { f, vault, events } = setup(t, { listMs: 80, files: { 'A.md': 'a', 'B.md': 'b' } }), real = fsp.readFile;
  fsp.readFile = async (x, ...a) => { if (String(x).endsWith('B.md')) await wait(300); return real(x, ...a); };
  try {
    const t0 = Date.now(), l = await f.list(vault, '.md'); assert.ok(Date.now() - t0 < 200); assert.deepEqual(l.map((n) => [n.name, !!n.unread]).sort(), [['A', false], ['B', true]]);
    assert.ok(await until(() => events.some((e) => e.notes?.includes('B')))); assert.equal((await f.list(vault, '.md')).find((n) => n.name === 'B').text, 'b');
  } finally { fsp.readFile = real; }
});

test('no Recycle Bin: into .trash, never gone', async (t) => {
  const { f, p, ls, vault } = setup(t, { trashItem: async () => { throw new Error('no bin'); }, files: { 'A.md': '1' } });
  assert.deepEqual(await f.trash(p('A.md')), { folder: '.trash' }); fs.writeFileSync(p('A.md'), '2'); await f.trash(p('A.md'));
  assert.deepEqual(ls(), []); assert.deepEqual(fs.readdirSync(p('.trash')).sort(), ['A (2).md', 'A.md']); assert.equal(fs.readFileSync(p('.trash/A.md'), 'utf8'), '1');
  fs.writeFileSync(p('B.md'), 'b'); fs.renameSync(vault, vault + '-away'); await assert.rejects(f.trash(p('B.md'))); fs.renameSync(vault + '-away', vault);
});

test('settings: two computers, a damaged file, a vault that is away', async (t) => {
  const { f, p, put, has, events, vault } = setup(t), s = p('.simpl/settings.json');
  await f.saveSettings(s, { order: ['a'], spots: { a: 1 } }, {}); put('.simpl/settings.json', JSON.stringify({ order: ['a'], spots: { a: 1, b: 5 }, parents: { b: 'a' } }));
  await f.saveSettings(s, { order: ['a'], spots: { a: 2 } }, { order: ['a'], spots: { a: 1 } }); assert.deepEqual(await f.getSettings(s), { order: ['a'], spots: { a: 2, b: 5 }, parents: { b: 'a' } }); assert.ok(events.some((e) => e.settings));
  f.unwatch(); fs.renameSync(vault, vault + '-away'); const now = await f.getSettings(s).catch(() => null); assert.deepEqual(now, {});
  const base = { order: ['a'], spots: { a: 2, b: 5 }, parents: { b: 'a' } }; await f.saveSettings(s, { ...base, order: ['b', 'a'] }, base); await f.saveSettings(s, { ...base, order: ['b', 'a'], last: 'b' }, { ...base, order: ['b', 'a'] });
  fs.renameSync(vault + '-away', vault); assert.ok(await until(() => JSON.parse(has('.simpl/settings.json')).last === 'b')); assert.deepEqual(JSON.parse(has('.simpl/settings.json')), { ...base, order: ['b', 'a'], last: 'b' });
  put('.simpl/settings.json', '{"order":["a"'); assert.deepEqual(await f.getSettings(s), {}); assert.equal(has('.simpl/settings.broken.json'), '{"order":["a"');
});

test('only other capitals in a name, and a name that is taken', async (t) => {
  const { f, p, ls, has, events, vault } = setup(t, { synced: false, files: { 'ideas.md': 'x', 'Other.md': 'o' } }); await f.list(vault, '.md');
  assert.equal(await f.rename(p('ideas.md'), p('Ideas.md')), true); assert.deepEqual(ls(), ['Ideas.md', 'Other.md']);
  await f.saveText(p('ideas.md'), 'x2', 'x'); assert.deepEqual(ls(), ['Ideas.md', 'Other.md']); assert.equal(has('Ideas.md'), 'x2'); // a late save under the old name
  assert.equal(await f.rename(p('Ideas.md'), p('other.md')), false); assert.equal(await f.rename(p('Ideas.md'), p('Other.md')), false); assert.equal(has('Other.md'), 'o');
  await wait(400); await f.check(); assert.deepEqual(events, []);
});

test('a file that disappears while listing doesn’t spoil the list', async (t) => {
  const { f, vault, p } = setup(t, { files: { 'A.md': 'a', 'B.md': 'b', 'canvases/C.canvas': '{}', 'canvases/D.canvas': '{}' } }), real = fsp.stat;
  fsp.stat = async (x, ...a) => { if (/[BD]\.(md|canvas)$/.test(String(x))) fs.rmSync(x, { force: true }); return real(x, ...a); };
  try { assert.deepEqual((await f.list(vault, '.md')).map((n) => n.name), ['A']); assert.deepEqual((await f.list(p('canvases'), '.canvas')).map((n) => n.name), ['C']); } finally { fsp.stat = real; }
});

test('settings that are gone or damaged are written whole, not only what changed', async (t) => {
  const { f, p, has } = setup(t, {}), s = p('.simpl/settings.json'), all = { parents: { B: 'A' }, last: 'A' };
  await f.saveSettings(s, { ...all, last: 'B' }, all); assert.deepEqual(JSON.parse(has('.simpl/settings.json')), { parents: { B: 'A' }, last: 'B' });
  fs.writeFileSync(s, '{"par'); await f.saveSettings(s, { ...all, last: 'C' }, all); assert.deepEqual(JSON.parse(has('.simpl/settings.json')), { parents: { B: 'A' }, last: 'C' });
  assert.equal(has('.simpl/settings.broken.json'), '{"par');
});
test('settings: the hidden folder was deleted: it is made again, but never the vault itself', async (t) => {
  const { f, p, has, vault } = setup(t), s = p('.simpl/settings.json');
  fs.rmSync(p('.simpl'), { recursive: true }); await f.saveSettings(s, { last: 'A' }, {}); assert.deepEqual(JSON.parse(has('.simpl/settings.json')), { last: 'A' });
  fs.renameSync(vault, vault + '-away'); await f.saveSettings(s, { last: 'B' }, { last: 'A' }); assert.ok(!fs.existsSync(vault)); fs.renameSync(vault + '-away', vault);
  assert.ok(await until(() => JSON.parse(has('.simpl/settings.json')).last === 'B'));
});
