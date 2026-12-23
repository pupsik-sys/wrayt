// Locks a thought so that only the PC it's meant for can open it. The phone knows the PC's public key (from the QR code)
// and nothing else: it can lock, but not even open what it locked itself. The other half is electron/catch.js.
//   a new key for every thought (ECDH P-256) → HKDF-SHA-256 → AES-256-GCM, tied to the thought's id
const text = new TextEncoder();
export const b64 = (bytes) => { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
export const unb64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const join = (...parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };

// what the QR code holds: the PC's public key and the permission to send, nothing secret about any thought
export function readCode(s) {
  const m = /([\w-]{87})\.([\w-]{32})$/.exec(String(s || '').trim()); if (!m) return null;
  const pub = unb64(m[1]); return pub.length === 65 && pub[0] === 4 ? { pub, write: m[2], code: m[0] } : null;
}
// 2026-12-23-140533-…: when it was caught, by the phone's own clock. It's the name of its file in the vault too
const two = (n) => String(n).padStart(2, '0');
export const newId = (d = new Date()) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}-` + [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, '0')).join('');

export async function seal(pub, id, thought) {
  const s = crypto.subtle, ec = { name: 'ECDH', namedCurve: 'P-256' };
  const mine = await s.generateKey(ec, false, ['deriveBits']), my = new Uint8Array(await s.exportKey('raw', mine.publicKey));
  const shared = await s.deriveBits({ name: 'ECDH', public: await s.importKey('raw', pub, ec, false, []) }, mine.privateKey, 256);
  const key = await s.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: join(my, pub), info: text.encode('wrayt catch 1') }, await s.importKey('raw', shared, 'HKDF', false, ['deriveKey']), { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  let plain = text.encode(JSON.stringify(thought)); plain = join(plain, new Uint8Array(255 - ((plain.length + 255) % 256)).fill(32)); // (spaces at the end: the length says little about the text)
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return b64(join([1], my, iv, new Uint8Array(await s.encrypt({ name: 'AES-GCM', iv, additionalData: text.encode(id) }, key, plain))));
}
