// Catch from end to end without a phone, a website or a window: the page's lock, the place where thoughts wait, wrayt's key.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire, registerHooks } from 'node:module';
import { newId, readCode, seal } from '../catch/page/seal.js';
registerHooks({ resolve: (s, c, next) => (s === '@netlify/blobs' ? { url: 'data:text/javascript,export const getStore=()=>null', shortCircuit: true } : next(s, c)) }); // (only there on the website)
const { handle } = await import('../catch/server/catch.mjs');
const { createCatch } = createRequire(import.meta.url)('../electron/catch.js');
const { createFiles } = createRequire(import.meta.url)('../electron/files.js');

const sha = (s) => createHash('sha256').update(s).digest('hex'), OWNER = 'o'.repeat(43);
function memory() {
  const m = new Map();
  return { m, get: async (k) => m.get(k) ?? null, set: async (k, v, o) => { if (!(o?.onlyIfNew && m.has(k))) m.set(k, v); }, delete: async (k) => void m.delete(k), list: async ({ prefix }) => ({ blobs: [...m.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })) }) };
}
async function setup(t, { owner = OWNER, known = OWNER } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'catch-')); t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const store = memory(), net = { down: false, calls: [], drop: null }, saved = new Map(), file = path.join(dir, 'catch.json'), vault = { down: false };
  await fs.writeFile(file, JSON.stringify({ owner }));
  const fetch = async (url, o) => {
    net.calls.push(o.method); if (net.down) throw new Error('offline');
    const r = await handle(new Request(url, { method: o.method, headers: o.headers, body: o.body }), { store, owner: sha(known) });
    if (net.drop === o.method) { net.drop = null; throw new Error('the answer got lost'); } return r;
  };
  const make = () => createCatch({ file, url: 'https://x.test', fetch, lock: (s) => Buffer.from(s).toString('base64'), unlock: (s) => Buffer.from(s, 'base64').toString(), save: async (id, text) => { if (vault.down) throw new Error('away'); if (!saved.has(id)) saved.set(id, text); } });
  const phone = async (link, thought, id = newId()) => {
    const c = readCode(link), r = await fetch('https://x.test/api/catch', { method: 'POST', headers: { authorization: 'Bearer ' + c.write }, body: JSON.stringify({ id, data: await seal(c.pub, id, { t: thought }) }) });
    return { status: r.status, id };
  };
  return { dir, file, store, net, saved, vault, wrayt: make(), make, phone, fetch };
}

test('a thought goes from the phone into the vault, and nothing stays online', async (t) => {
  const s = await setup(t), { link } = await s.wrayt.pair();
  assert.match(link, /^https:\/\/x\.test\/catch\/#[\w-]{87}\.[\w-]{32}$/);
  const words = 'Film idea: “start with the ending” 🌙\n\nçay, ğüş, <b>5 * 3</b>';
  const { status, id } = await s.phone(link, words); assert.equal(status, 200);
  assert.match(id, /^\d{4}-\d\d-\d\d-\d{6}-[0-9a-f]{16}$/);
  assert.ok(![...s.store.m.values()].some((v) => Buffer.from(v, 'base64url').includes('Film')), 'locked while it waits');
  assert.deepEqual(await s.wrayt.look(), { got: [id] });
  assert.equal(s.saved.get(id), words);
  assert.deepEqual([...s.store.m.keys()], ['pair']);
});
test('the key is locked on the PC, and still there after a restart', async (t) => {
  const s = await setup(t), { link } = await s.wrayt.pair();
  assert.ok(!(await fs.readFile(s.file, 'utf8')).includes(OWNER));
  const again = s.make(); assert.deepEqual(await again.state(), { paired: true }); assert.deepEqual(await again.pair(), { link });
  const { id } = await s.phone(link, 'later'); assert.deepEqual((await again.look()).got, [id]);
});
test('without the setup there is no Catch', async (t) => {
  const s = await setup(t); await fs.unlink(s.file); const friend = s.make();
  assert.equal(await friend.state(), null); assert.deepEqual(await friend.look(), { got: [] }); assert.deepEqual(await friend.pair(), { error: 'refused' }); assert.equal(s.net.calls.length, 0);
});
test('the website takes thoughts for one wrayt only', async (t) => {
  const s = await setup(t, { owner: 'x'.repeat(43) }); assert.deepEqual(await s.wrayt.pair(), { error: 'refused' }); assert.equal(s.store.m.size, 0);
  const ask = async (method, token, body) => (await handle(new Request('https://x.test/api/catch', { method, headers: token ? { authorization: 'Bearer ' + token } : {}, body }), { store: s.store, owner: sha(OWNER) })).status;
  assert.equal(await ask('GET'), 401); assert.equal(await ask('GET', 'y'.repeat(43)), 401); assert.equal(await ask('POST', 'y'.repeat(32), '{}'), 401); assert.equal(await ask('GET', OWNER), 200);
  assert.equal((await handle(new Request('https://x.test/api/catch', { headers: { authorization: 'Bearer ' + OWNER } }), { store: s.store, owner: undefined })).status, 401, 'not set up: closed');
});
test('the phone can only send: it can’t read, delete or pair', async (t) => {
  const s = await setup(t), { link } = await s.wrayt.pair(), { write } = readCode(link); await s.phone(link, 'mine');
  for (const [method, body] of [['GET'], ['DELETE', '{"ids":[]}'], ['PUT', JSON.stringify({ write: 'a'.repeat(64) })]]) assert.equal((await handle(new Request('https://x.test/api/catch', { method, headers: { authorization: 'Bearer ' + write }, body }), { store: s.store, owner: sha(OWNER) })).status, 401);
});
test('a new code cuts off the old one, and what was already sent still arrives', async (t) => {
  const s = await setup(t), a = await s.wrayt.pair(), one = await s.phone(a.link, 'sent before'), b = await s.wrayt.pair(true);
  assert.notEqual(a.link, b.link); assert.equal((await s.phone(a.link, 'too late')).status, 401);
  const two = await s.phone(b.link, 'new phone'); assert.deepEqual((await s.wrayt.look()).got.sort(), [one.id, two.id].sort());
});
test('no connection while making a new code: the old one goes on working', async (t) => {
  const s = await setup(t), a = await s.wrayt.pair(); s.net.down = true;
  assert.deepEqual(await s.wrayt.pair(true), { error: 'away', link: a.link }); s.net.down = false;
  assert.equal((await s.phone(a.link, 'still here')).status, 200);
});
test('sent twice, or delivered twice: one thought', async (t) => {
  const s = await setup(t), { link } = await s.wrayt.pair(), { id } = await s.phone(link, 'once'); await s.phone(link, 'once', id);
  s.net.drop = 'DELETE'; // it was deleted, but wrayt never heard
  assert.equal((await s.wrayt.look()).error, 'away'); assert.equal(s.saved.size, 1);
  s.saved.clear(); await s.phone(link, 'once', id); // (deleted in the vault meanwhile, and the phone sends it again because its answer got lost)
  assert.deepEqual(await s.wrayt.look(), { got: [] }); assert.equal(s.saved.size, 0); assert.deepEqual([...s.store.m.keys()], ['pair']);
});
test('the vault is away: the thought waits online', async (t) => {
  const s = await setup(t), { link } = await s.wrayt.pair(), { id } = await s.phone(link, 'wait'); s.vault.down = true;
  assert.equal((await s.wrayt.look()).error, 'away'); assert.equal(s.store.m.size, 2);
  s.vault.down = false; assert.deepEqual(await s.wrayt.look(), { got: [id] }); assert.equal(s.saved.get(id), 'wait');
});
test('something nobody can open is kept aside and doesn’t block the rest', async (t) => {
  const s = await setup(t), { link } = await s.wrayt.pair(), c = readCode(link), id = newId();
  await s.store.set('t/' + id, 'A'.repeat(400)); const { id: good } = await s.phone(link, 'good');
  assert.deepEqual((await s.wrayt.look()).got, [good]); assert.equal(await fs.readFile(path.join(s.dir, 'catch-unread', id + '.txt'), 'utf8'), 'A'.repeat(400)); assert.equal(s.store.m.size, 1);
  const other = newId(), data = await seal(c.pub, other, { t: 'moved' }); await assert.rejects(s.wrayt.open('x', 'x', id, data));
});
test('many at once, and limits', async (t) => {
  const s = await setup(t), { link } = await s.wrayt.pair(), c = readCode(link);
  for (let i = 0; i < 120; i++) await s.phone(link, 'thought ' + i);
  assert.equal((await s.wrayt.look()).got.length, 120); assert.equal(s.saved.size, 120); assert.equal(s.store.m.size, 1);
  assert.equal((await s.phone(link, '漢'.repeat(12000))).status, 200, 'the longest the page takes'); assert.equal((await s.phone(link, 'x'.repeat(60000))).status, 413);
  for (let i = 0; i < 500; i++) s.store.m.set('t/x' + i, 'x'); assert.equal((await s.phone(link, 'full')).status, 507);
  assert.equal((await s.fetch('https://x.test/api/catch', { method: 'POST', headers: { authorization: 'Bearer ' + c.write }, body: '{"id":"../pair","data":"' + 'A'.repeat(200) + '"}' })).status, 400);
});
test('the length online says little about the text', async (t) => {
  const s = await setup(t), { pub } = readCode((await s.wrayt.pair()).link), id = newId();
  assert.equal((await seal(pub, id, { t: 'yes' })).length, (await seal(pub, id, { t: 'a much longer thought than that' })).length);
});
test('codes: only complete ones', () => {
  const pub = Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 7)]).toString('base64url'), w = 'w'.repeat(32);
  assert.equal(readCode(`https://wrayt.netlify.app/catch/#${pub}.${w}`).write, w); assert.equal(readCode(`${pub}.${w}`).code, `${pub}.${w}`);
  for (const bad of ['', null, '#', pub, `${pub}.${w.slice(1)}`, `${'A'.repeat(87)}.${w}`]) assert.equal(readCode(bad), null);
});
test('files.add: never over a thought that’s there, but it repairs half a one', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'catch-v-')); t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const files = createFiles({ rescueDir: () => path.join(dir, 'r') }), f = path.join(dir, 'a.md');
  assert.equal(await files.add(f, 'the whole thought'), true); await fs.writeFile(f, 'changed by hand'); assert.equal(await files.add(f, 'the whole thought'), false); assert.equal(await fs.readFile(f, 'utf8'), 'changed by hand');
  await fs.writeFile(f, 'the wh'); await files.add(f, 'the whole thought'); assert.equal(await fs.readFile(f, 'utf8'), 'the whole thought');
});
