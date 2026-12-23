// Catch, wrayt's half: thoughts written on the phone (catch/page) wait locked on the website until this PC picks them up.
// The key that opens them is made here and never leaves this PC. The order is what keeps a thought from getting lost:
// open it → write it into the vault → remember it → only then delete it online.
// Nothing in here knows Electron, so it can be tested on its own.
const fs = require('fs/promises'), path = require('path'), { webcrypto, randomBytes, createHash } = require('crypto');
const S = webcrypto.subtle, text = new TextEncoder(), b64 = (b) => Buffer.from(b).toString('base64url'), un = (s) => Buffer.from(s, 'base64url');
const EC = { name: 'ECDH', namedCurve: 'P-256' }, KEEP = 500; // how many thoughts it remembers having

// the other half of seal() in catch/page/seal.js
async function open(secret, pub, id, data) {
  const b = un(data); if (b[0] !== 1 || b.length < 94) throw new Error('Not a thought');
  const theirs = b.subarray(1, 66), iv = b.subarray(66, 78);
  const shared = await S.deriveBits({ name: 'ECDH', public: await S.importKey('raw', theirs, EC, false, []) }, await S.importKey('pkcs8', un(secret), EC, false, ['deriveBits']), 256);
  const key = await S.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: Buffer.concat([theirs, un(pub)]), info: text.encode('wrayt catch 1') }, await S.importKey('raw', shared, 'HKDF', false, ['deriveKey']), { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  const t = JSON.parse(Buffer.from(await S.decrypt({ name: 'AES-GCM', iv, additionalData: text.encode(id) }, key, b.subarray(78))).toString('utf8'));
  if (typeof t?.t !== 'string' || !t.t.trim()) throw new Error('Not a thought');
  return t.t.replace(/\r\n?/g, '\n');
}

// file: where this PC keeps its key (catch.json, in the app's own folder; without it there is no Catch here)
// lock/unlock: Windows' own protection for it · save(id, text): into the vault, throws if that isn't possible now
function createCatch({ file, url, fetch, save, lock = (s) => s, unlock = (s) => s }) {
  const ID = /^\d{4}-\d\d-\d\d-\d{6}-[0-9a-f]{16}$/, aside = path.join(path.dirname(file), 'catch-unread');
  let me; // { owner, secret, pub, write, done }
  async function load() {
    if (me !== undefined) return me;
    let j; try { j = JSON.parse(await fs.readFile(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return (me = null); throw e; }
    const got = j.locked ? JSON.parse(unlock(j.locked)) : j; got.done = Array.isArray(got.done) ? got.done : [];
    if (!/^[\w-]{32,64}$/.test(got.owner || '')) return (me = null);
    me = got; if (!j.locked) await store(); // (as it was put there by the setup: locked from now on)
    return me;
  }
  async function store() { const tmp = file + '.tmp'; await fs.writeFile(tmp, JSON.stringify({ locked: lock(JSON.stringify(me)) })); await fs.rename(tmp, file); }
  const ask = async (method, body) => {
    const r = await fetch(url + '/api/catch', { method, cache: 'no-store', credentials: 'omit', redirect: 'error', headers: { authorization: 'Bearer ' + me.owner, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw Object.assign(new Error('HTTP ' + r.status), { refused: r.status === 401 }); return r.json();
  };
  const trouble = (e) => (e.refused ? 'refused' : 'away');
  const link = () => `${url}/catch/#${me.pub}.${me.write}`;

  // the link for the QR code. fresh: a new one, the old one stops working (a lost phone)
  let pairing = null;
  const pair = (fresh) => (pairing ||= doPair(fresh).finally(() => { pairing = null; }));
  async function doPair(fresh) {
    if (!(await load())) return { error: 'refused' };
    if (!me.secret) { const k = await S.generateKey(EC, true, ['deriveBits']); me.secret = b64(await S.exportKey('pkcs8', k.privateKey)); me.pub = b64(await S.exportKey('raw', k.publicKey)); await store(); }
    if (me.write && !fresh) return { link: link() };
    const was = me.write, write = b64(randomBytes(24));
    try { await ask('PUT', { write: createHash('sha256').update(write).digest('hex') }); } catch (e) { return { error: trouble(e), ...(was ? { link: link() } : {}) }; }
    me.write = write; await store(); return { link: link() };
  }

  // is there something new? → { got: [ids], error }
  let looking = null, last = 0;
  const look = () => (looking ||= doLook().finally(() => { looking = null; last = Date.now(); }));
  async function doLook() {
    const got = []; if (!(await load()) || !me.write) return { got };
    try {
      for (let more = true, i = 0; more && i < 40; i++) {
        const r = await ask('GET'), here = []; more = !!r.more && r.thoughts.length > 0;
        for (const { id, data } of r.thoughts) {
          if (!ID.test(id)) continue;
          if (!me.done.includes(id)) { // (else: the phone sent it twice, or deleting it online didn't work last time)
            let t = null; try { t = await open(me.secret, me.pub, id, data); } catch {}
            if (t === null) { await fs.mkdir(aside, { recursive: true }); await fs.writeFile(path.join(aside, id + '.txt'), data); } // can't be opened: keep it as it came
            else { await save(id, t); got.push(id); }
          }
          here.push(id);
        }
        if (!here.length) break;
        me.done = [...new Set([...me.done, ...here])].slice(-KEEP); await store();
        await ask('DELETE', { ids: here });
      }
      return { got };
    } catch (e) { return { got, error: trouble(e) }; }
  }

  return { pair, look, open, state: async () => ((await load().catch(() => null)) ? { paired: !!me.write } : null), get last() { return last; } };
}
module.exports = { createCatch, open };
