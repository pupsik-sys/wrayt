// The place where locked thoughts wait until the PC picks them up. It can't read them: everything arrives locked on the
// phone (catch/page/seal.js), and the key never leaves the PC. Nothing is kept once the PC says it has it.
//   POST   { id, data }   from the phone, with the permission from the QR code
//   GET                   → { thoughts: [{ id, data }], more }      ┐
//   DELETE { ids }        the PC has them                           ├ only the one wrayt whose fingerprint is in CATCH_OWNER
//   PUT    { write }      a new QR code: the old one stops working  ┘
import { getStore } from '@netlify/blobs';

const MAX = 60000, FULL = 500, PAGE = 50; // letters in one locked thought · how many may wait · how many go in one answer
const ID = /^\d{4}-\d\d-\d\d-\d{6}-[0-9a-f]{16}$/, HASH = /^[0-9a-f]{64}$/;
const hash = async (s) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('');
const say = (status, body = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export async function handle(req, { store, owner }) {
  const token = /^Bearer ([\w-]{32,64})$/.exec(req.headers.get('authorization') || '')?.[1], who = token && await hash(token);
  if (!who || !HASH.test(owner || '')) return say(401);
  let body = null;
  if (req.method !== 'GET') { const raw = await req.text(); if (raw.length > MAX + 200) return say(413); try { body = JSON.parse(raw); } catch { return say(400); } if (!body || typeof body !== 'object') return say(400); }

  if (req.method === 'POST') {
    if (who !== await store.get('pair')) return say(401);
    const { id, data } = body; if (!ID.test(id) || typeof data !== 'string' || !/^[\w-]{100,}$/.test(data)) return say(400);
    if (data.length > MAX) return say(413);
    if ((await store.list({ prefix: 't/' })).blobs.length >= FULL) return say(507);
    await store.set('t/' + id, data, { onlyIfNew: true }); // (sent twice because the answer got lost: still one thought)
    return say(200);
  }
  if (who !== owner) return say(401);
  if (req.method === 'GET') {
    const keys = (await store.list({ prefix: 't/' })).blobs.map((b) => b.key).sort(), now = keys.slice(0, PAGE);
    const all = await Promise.all(now.map(async (k) => ({ id: k.slice(2), data: await store.get(k) })));
    return say(200, { thoughts: all.filter((t) => t.data), more: keys.length > now.length });
  }
  if (req.method === 'DELETE') {
    const ids = Array.isArray(body.ids) ? body.ids.filter((id) => ID.test(id)).slice(0, PAGE) : [];
    await Promise.all(ids.map((id) => store.delete('t/' + id))); return say(200);
  }
  if (req.method === 'PUT') { if (!HASH.test(body.write)) return say(400); await store.set('pair', body.write); return say(200); }
  return say(405);
}

// (a preview of the website has its own store, so trying something there never touches real thoughts)
export default (req, context) => handle(req, {
  store: getStore({ name: context.deploy?.context === 'production' ? 'catch' : 'catch-preview', consistency: 'strong' }),
  owner: Netlify.env.get('CATCH_OWNER'),
});
export const config = { path: '/api/catch', method: ['GET', 'POST', 'PUT', 'DELETE'], rateLimit: { windowSize: 60, windowLimit: 90, aggregateBy: ['ip', 'domain'] } };
