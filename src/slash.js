// Type / at the start of a line (or after a space) → a small menu of things to insert.
import { isolateLine } from './lines.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function createSlash({ getEditor, el, commands }) {
  // commands: [{ key, label, hint, run(editor, caretRect) }]
  let st = { open: false, items: [], sel: 0, query: '', from: 0 };
  let dismissedAt = -1;

  function check() {
    const editor = getEditor();
    const { $from, empty } = editor.state.selection;
    if (!empty || !$from.parent.isTextblock || $from.parent.type.spec.code) return hide();
    const before = $from.parent.textBetween(Math.max(0, $from.parentOffset - 40), $from.parentOffset, '\n', '\0');
    const m = before.match(/(?:^|\s)\/([a-z0-9 ]{0,20})$/i);
    if (!m) { dismissedAt = -1; return hide(); }
    const from = $from.pos - m[1].length - 1;
    if (from === dismissedAt) return hide();
    const q = m[1].trim().toLowerCase();
    const items = commands.filter((c) => !q || c.label.toLowerCase().startsWith(q) || c.key.startsWith(q) || c.label.toLowerCase().includes(q));
    if (!items.length) return hide();
    if (st.query !== q) st.sel = 0;
    st = { ...st, open: true, items, query: q, from, sel: Math.min(st.sel, items.length - 1) };
    el.innerHTML = `<div class="t">Insert</div>` + items.map((c, i) => `<div data-i="${i}" class="${i === st.sel ? 'sel' : ''}"><span>${esc(c.label)}</span><em>${esc(c.hint || '')}</em></div>`).join('');
    const c = editor.view.coordsAtPos($from.pos);
    el.style.left = Math.min(c.left, innerWidth - 240) + 'px';
    el.style.top = (c.bottom + 260 > innerHeight ? c.top - Math.min(260, el.offsetHeight || 220) - 8 : c.bottom + 8) + 'px';
    el.classList.remove('hidden');
    el.querySelector('.sel')?.scrollIntoView({ block: 'nearest' });
  }
  function hide() { st.open = false; el.classList.add('hidden'); }

  function pick(i) {
    const editor = getEditor();
    const c = st.items[i]; if (!c) return;
    const to = editor.state.selection.from;
    editor.chain().focus().deleteRange({ from: st.from, to }).run();
    hide();
    c.run(editor, editor.view.coordsAtPos(editor.state.selection.from));
  }

  function key(e) {
    if (!st.open) return false;
    if (e.key === 'ArrowDown') { st.sel = (st.sel + 1) % st.items.length; check(); return true; }
    if (e.key === 'ArrowUp') { st.sel = (st.sel - 1 + st.items.length) % st.items.length; check(); return true; }
    if (e.key === 'Enter' || e.key === 'Tab') { pick(st.sel); return true; }
    if (e.key === 'Escape') { dismissedAt = st.from; hide(); return true; }
    return false;
  }

  el.addEventListener('mousedown', (e) => {
    const d = e.target.closest('[data-i]'); if (!d) return;
    e.preventDefault(); pick(+d.dataset.i);
  });
  el.addEventListener('wheel', (e) => e.stopPropagation(), { passive: true });

  return { check, key, hide, get open() { return st.open; } };
}

export const heading = (level) => (editor) => { isolateLine(editor); editor.chain().focus().setHeading({ level }).run(); };
