// Ctrl+K: one quiet search bar in the middle of the window, with what you edited last under it. Matching notes appear
// as you type (by name first, then by what's written inside). ↑ ↓ to pick, Enter to open, Esc to close.
import { inWords } from './when.js';
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// where the letters of q appear in s, in order (fuzzy), or null
function fuzzy(s, q) {
  const at = []; let i = 0;
  for (const ch of q) { i = s.indexOf(ch, i); if (i < 0) return null; at.push(i++); }
  return at;
}

function score(note, q) {
  const name = note.name.toLowerCase(), words = q.split(/\s+/).filter(Boolean);
  let s = 0, hit = null;
  const i = name.indexOf(q);
  if (name === q) s = 1000;
  else if (i === 0) s = 800;
  else if (i > 0 && /[\s\-_.]/.test(name[i - 1])) s = 650;
  else if (i > 0) s = 500;
  else if (words.length > 1 && words.every((w) => name.includes(w))) s = 450;
  if (i >= 0) hit = [...q].map((_, k) => i + k);
  else if (!s) {
    const f = fuzzy(name, q.replace(/\s+/g, ''));
    if (f) { s = 200 + Math.max(0, 100 - (f[f.length - 1] - f[0]) * 4); hit = f; } // tighter = better
  }
  // what's written inside the note
  const text = note.text.toLowerCase();
  let snip = '';
  if (words.every((w) => text.includes(w))) {
    s += s ? 40 : 120;
    const at = text.indexOf(words[0]);
    const from = Math.max(0, at - 30);
    snip = (from ? '…' : '') + note.text.slice(from, at + 70).replace(/[#*_>`\[\]]/g, '').replace(/\s+/g, ' ').trim();
  }
  if (!s) return null;
  return { name: note.name, canvas: note.canvas, s: s - name.length * 0.1, hit, snip, q: words[0] };
}

const mark = (name, hit) => {
  if (!hit) return esc(name);
  const set = new Set(hit);
  return [...name].map((c, i) => (set.has(i) ? `<b>${esc(c)}</b>` : esc(c))).join('');
};
const markSnip = (snip, w) => {
  if (!w) return esc(snip);
  const i = snip.toLowerCase().indexOf(w);
  return i < 0 ? esc(snip) : esc(snip.slice(0, i)) + `<b>${esc(snip.slice(i, i + w.length))}</b>` + esc(snip.slice(i + w.length));
};

// nothing typed yet: what you edited last, the newest first. The first one that isn't open already is picked, so
// Ctrl+K, Enter goes back to it
export function lastEdited(all, isOpen, now = new Date(), n = 7) {
  const items = [...all].sort((a, b) => b.mtime - a.mtime).slice(0, n).map((it) => ({ name: it.name, canvas: it.canvas, at: it.mtime > 0 ? inWords(new Date(it.mtime), now) : '' }));
  return { items, sel: Math.max(0, items.findIndex((it) => !isOpen(it))) };
}

// show({ hint, then }): the same bar to pick a note for something (a canvas), or make a new one
export function createFinder({ el, input, list, getNotes, getCanvases = () => [], isOpen, open, onClose }) {
  let items = [], sel = 0, shown = false, ask = null;

  function render() {
    const q = input.value.trim().toLowerCase(), from = ask ? getNotes() : [...getNotes(), ...getCanvases()];
    if (q) items = from.map((n) => score(n, q)).filter(Boolean).sort((a, b) => b.s - a.s).slice(0, 7);
    else ({ items, sel } = lastEdited(from, ask ? () => false : isOpen));
    if (!q && !items.length) { list.innerHTML = ''; list.classList.remove('on'); return; }
    const typed = input.value.trim();
    if (ask && q && !items.some((it) => it.name.toLowerCase() === q)) items.push({ name: typed, isNew: true });
    sel = Math.min(sel, Math.max(0, items.length - 1));
    list.innerHTML = items.length
      ? items.map((it, i) => `<div data-i="${i}" class="${i === sel ? 'sel' : ''}${!ask && isOpen(it) ? ' cur' : ''}${it.at ? ' late' : ''}">`
        + `<span class="fn">${it.isNew ? '＋ ' : ''}${mark(it.name, it.hit)}${it.canvas ? '<em>canvas</em>' : it.isNew ? '<em>new note</em>' : ''}</span>${it.snip ? `<span class="fs">${markSnip(it.snip, it.q)}</span>` : ''}${it.at ? `<span class="fa">${it.at}</span>` : ''}</div>`).join('')
      : '<p class="none">No notes match</p>';
    list.classList.add('on');
  }
  const paintSel = () => list.querySelectorAll('[data-i]').forEach((d) => d.classList.toggle('sel', +d.dataset.i === sel));

  const HINT = input.placeholder;
  function show(o = null) {
    if (shown) { input.select(); return; }
    shown = true; sel = 0; ask = o; input.placeholder = o?.hint || HINT;
    el.classList.remove('hidden');
    requestAnimationFrame(() => el.classList.add('on'));
    input.value = ''; render();
    input.focus();
  }
  function hide(back = true) {
    if (!shown) return;
    shown = false;
    el.classList.remove('on');
    setTimeout(() => { if (!shown) el.classList.add('hidden'); }, 260);
    input.blur();
    if (back) onClose?.();
  }
  function pick(i) {
    const it = items[i]; if (!it) return;
    const then = ask?.then; hide(false); then ? then(it) : open(it);
  }

  input.addEventListener('input', () => { sel = 0; render(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); hide(); }
    else if (e.key === 'ArrowDown' && items.length) { e.preventDefault(); sel = (sel + 1) % items.length; paintSel(); }
    else if (e.key === 'ArrowUp' && items.length) { e.preventDefault(); sel = (sel - 1 + items.length) % items.length; paintSel(); }
    else if (e.key === 'Enter') { e.preventDefault(); pick(sel); }
  });
  list.addEventListener('mousedown', (e) => { const d = e.target.closest('[data-i]'); if (d) { e.preventDefault(); pick(+d.dataset.i); } });
  list.addEventListener('mousemove', (e) => { if (!e.movementX && !e.movementY) return; /* (the list came up under a mouse that lies still) */ const d = e.target.closest('[data-i]'); if (d && +d.dataset.i !== sel) { sel = +d.dataset.i; paintSel(); } });
  // clicking anywhere else closes it
  addEventListener('mousedown', (e) => { if (shown && !el.contains(e.target)) hide(); });

  return { show, hide, isOpen: () => shown };
}
