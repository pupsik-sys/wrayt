// Catch: one thought at a time, from the phone to wrayt. A thought is kept on the phone until the website has said it's
// there, so nothing is lost without a connection, or when the page is closed right after "Capture".
import { newId, readCode, seal } from './seal.js';
const $ = (id) => document.getElementById(id), text = $('text'), go = $('go');
const keep = { get: (k) => { try { return localStorage.getItem('catch.' + k); } catch { return null; } }, set: (k, v) => { if (v === null) localStorage.removeItem('catch.' + k); else localStorage.setItem('catch.' + k, v); } };
const tryKeep = (k, v) => { try { keep.set(k, v); return true; } catch { return false; } }; // (no room left, or a private window)
const list = (k) => { try { const v = JSON.parse(keep.get(k)); return Array.isArray(v) ? v : []; } catch { return []; } };

/* ---------- which wrayt it belongs to ---------- */
// The page on the home screen has a memory of its own, separate from Safari's. The pairing gets there with the address
// (#…), and with a cookie, which iOS copies once when the page is put on the home screen.
const cookie = () => /(?:^|; )catch=([^;]+)/.exec(document.cookie)?.[1];
let pair = null;
function take(found) {
  pair = found; tryKeep('code', found.code); tryKeep('used', JSON.stringify([...new Set([...list('used'), found.code])].slice(-20)));
  document.cookie = `catch=${found.code}; Path=/catch; Max-Age=34560000; SameSite=Strict${location.protocol === 'https:' ? '; Secure' : ''}`;
}
function findPair() {
  const kept = readCode(keep.get('code')), here = readCode(location.hash);
  // (an old icon still has the old address: a newer pairing isn't undone by it)
  const found = here && !(kept && list('used').includes(here.code)) ? here : kept || here || readCode(cookie());
  if (found) take(found); return !!found;
}

/* ---------- on their way ---------- */
let out = list('out').filter((t) => t?.id && typeof t.t === 'string'), sending = false, again = null, wait = 4000, trouble = '';
const store = () => tryKeep('out', out.length ? JSON.stringify(out) : null);
async function send() {
  if (sending || !out.length || !pair) return note(); sending = true; clearTimeout(again); trouble = '';
  try {
    while (out.length) {
      const it = out[0], data = await seal(pair.pub, it.id, { t: it.t, at: it.at });
      const r = await fetch('/api/catch', { method: 'POST', keepalive: data.length < 60000, headers: { authorization: 'Bearer ' + pair.write, 'content-type': 'application/json' }, body: JSON.stringify({ id: it.id, data }), signal: AbortSignal.timeout?.(20000) });
      if (r.ok) { out = out.filter((x) => x.id !== it.id); store(); wait = 4000; note(); continue; }
      trouble = r.status === 401 ? 'This phone isn’t connected any more. Scan the code in wrayt again.' : r.status === 507 ? 'A lot is waiting already. Open wrayt on your PC first.' : r.status === 413 ? 'This thought is too long to send.' : '';
      break;
    }
  } catch {} // no connection
  sending = false; note();
  if (out.length) { again = setTimeout(send, wait); wait = Math.min(wait * 2, 120000); }
}
function note() {
  const n = out.length, kept = `${n} ${n === 1 ? 'thought' : 'thoughts'} kept here`;
  $('note').textContent = !n || (sending && !trouble) ? (n > 1 ? kept : '') : trouble ? `${trouble} ${kept}.` : `${kept} until you’re online`;
}
const retry = () => { wait = 4000; send(); };
addEventListener('online', retry); document.addEventListener('visibilitychange', () => { if (!document.hidden) retry(); });

/* ---------- writing and capturing ---------- */
let shown = null;
function capture() {
  text.focus(); // (in the same touch, so the keyboard stays)
  const t = text.value.replace(/\s+$/, ''); if (!t.trim()) return;
  const it = { id: newId(), t, at: Date.now() }; out.push(it);
  if (!store()) { out.pop(); $('note').textContent = 'This phone has no room to keep it. The text stays here.'; return; }
  const g = $('ghost'); g.textContent = t; g.scrollTop = text.scrollTop; g.classList.remove('go'); void g.offsetWidth; g.classList.add('go');
  text.value = ''; tryKeep('draft', null); hint(false);
  go.classList.add('done'); $('said').textContent = 'Captured'; clearTimeout(shown); shown = setTimeout(() => { go.classList.remove('done'); $('said').textContent = ''; }, 950);
  send();
}
go.addEventListener('pointerdown', (e) => e.preventDefault()); go.addEventListener('mousedown', (e) => e.preventDefault()); // the text keeps the cursor
go.addEventListener('click', capture);
text.addEventListener('input', () => tryKeep('draft', text.value || null));
text.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); capture(); } });
$('page').addEventListener('click', (e) => { if (!e.target.closest('button,textarea')) text.focus(); });

// iOS lays the keyboard over the page instead of making it smaller: stay in the free part. The website's free plan puts
// Netlify's badge in the bottom corner of every page: "Capture" stays above it (behind an iPhone's keyboard it isn't in the way)
const vv = window.visualViewport, BADGE = 74;
function fitPage() {
  if (!vv) return; const s = document.documentElement.style; s.setProperty('--h', vv.height + 'px'); s.setProperty('--y', vv.offsetTop + 'px'); s.setProperty('--badge', Math.max(0, vv.offsetTop + vv.height - (innerHeight - BADGE)) + 'px');
  $('page').classList.toggle('typing', innerHeight - vv.height > 120);
}
vv?.addEventListener('resize', fitPage); vv?.addEventListener('scroll', fitPage); text.addEventListener('focus', fitPage); text.addEventListener('blur', fitPage);

const atHome = () => navigator.standalone || matchMedia('(display-mode: standalone)').matches;
function hint(on) { if (!on && !$('hint').hidden) tryKeep('hint', '1'); $('hint').hidden = !on; }
$('hintOk').addEventListener('click', () => { hint(false); text.focus(); });

function start() {
  const ready = findPair(); $('page').hidden = !ready; $('lonely').hidden = ready; if (!ready) return;
  text.value = keep.get('draft') || ''; hint(/iPhone|iPad/.test(navigator.userAgent) && !atHome() && !keep.get('hint'));
  fitPage(); note(); send(); text.focus();
}
$('paste').addEventListener('input', () => { const c = readCode($('paste').value); if (c) { take(c); start(); } });
addEventListener('hashchange', start);
start();
if ('serviceWorker' in navigator && isSecureContext) navigator.serviceWorker.register('/catch/sw.js').catch(() => {}); // opens without a connection too
