// Highlight, foldable blocks (/block) and hand-drawn tables (/table).
import { Mark, Node, Extension } from '@tiptap/core';
import { Plugin, TextSelection } from '@tiptap/pm/state';
import Table from '@tiptap/extension-table';
import TableRow from '@tiptap/extension-table-row';
import TableCell from '@tiptap/extension-table-cell';
import TableHeader from '@tiptap/extension-table-header';
import { scaleOf } from './sketch.js';

const escHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/* ---------- highlight: soft nebula violet behind the text ---------- */
export const Highlight = Mark.create({
  name: 'highlight',
  parseHTML: () => [{ tag: 'mark' }],
  renderHTML: ({ HTMLAttributes }) => ['mark', HTMLAttributes, 0],
  addCommands() {
    return { toggleHighlight: () => ({ commands }) => commands.toggleMark(this.name) };
  },
  addKeyboardShortcuts() {
    return { 'Mod-h': () => this.editor.commands.toggleHighlight(), 'Mod-Shift-h': () => this.editor.commands.toggleHighlight() };
  },
});

/* ---------- block (/block): one block for text or code that folds, and that you can pick up and move ---------- */
// Saved as <details open><summary>Title</summary> … </details>, which any Markdown viewer understands.
// A code block adds data-code; its body is one fenced code block.
const EASE = 'cubic-bezier(.2,.9,.2,1)';
export const Fold = Node.create({
  name: 'fold',
  group: 'block',
  content: 'block+',
  defining: true,
  isolating: true,
  draggable: true,

  addAttributes() {
    return {
      open: { default: true, parseHTML: (el) => el.hasAttribute('open'), renderHTML: (a) => (a.open ? { open: '' } : {}) },
      code: { default: false, parseHTML: (el) => el.hasAttribute('data-code'), renderHTML: (a) => (a.code ? { 'data-code': '1' } : {}) },
      title: { default: '', parseHTML: (el) => el.querySelector(':scope > summary')?.textContent || '', renderHTML: () => ({}) },
    };
  },
  parseHTML() {
    return [{
      tag: 'details',
      contentElement: (dom) => {
        const d = document.createElement('div');
        for (const c of [...dom.childNodes]) if (c.nodeName !== 'SUMMARY') d.append(c.cloneNode(true));
        if (!d.childNodes.length) d.append(document.createElement('p'));
        return d;
      },
    }];
  },
  renderHTML({ node, HTMLAttributes }) {
    return ['details', HTMLAttributes, ['summary', node.attrs.title], ['div', 0]];
  },
  addStorage() {
    return {
      markdown: {
        serialize(state, node) {
          state.write(`<details${node.attrs.open ? ' open' : ''}${node.attrs.code ? ' data-code="1"' : ''}>\n<summary>${escHtml(node.attrs.title)}</summary>`);
          state.closeBlock(node);
          state.renderContent(node);
          state.write('</details>');
          state.closeBlock(node);
        },
        parse: {},
      },
    };
  },
  addNodeView() {
    return ({ node, getPos, editor }) => {
      let cur = node, shown = !!node.attrs.open, anim = null;
      const el = (tag, cls, props = {}) => Object.assign(document.createElement(tag), { className: cls, ...props });
      const dom = el('div', 'fold');
      const head = el('div', 'fold-head', { contentEditable: 'false' });
      const grip = el('span', 'fold-grip', { title: 'Drag to move the block', draggable: true });
      grip.innerHTML = '<i></i><i></i><i></i><i></i><i></i><i></i>';
      const arrow = el('button', 'fold-arrow', { textContent: '▸', title: 'Open / close' });
      const input = el('input', 'fold-title', { placeholder: 'Block title', spellcheck: false });
      const kind = el('button', 'fold-kind', { textContent: '</>', title: 'Switch between text and code' });
      head.append(grip, arrow, input, kind);
      const body = el('div', 'fold-body');
      dom.append(head, body);

      const pos = () => { const p = getPos(); return typeof p === 'number' ? p : null; };
      const set = (patch) => {
        const p = pos();
        if (p !== null) editor.view.dispatch(editor.view.state.tr.setNodeMarkup(p, undefined, { ...cur.attrs, ...patch }));
      };

      // open / close glides instead of jumping
      function slide(open) {
        anim?.cancel();
        body.style.display = 'flow-root';
        const full = body.scrollHeight;
        const from = open ? 0 : body.offsetHeight, to = open ? full : 0;
        body.style.overflow = 'hidden';
        const duration = Math.min(420, 220 + full * 0.25);
        // padding goes too, so nothing is left to snap shut at the end
        const cs = getComputedStyle(body), pt = cs.paddingTop, pb = cs.paddingBottom;
        const shut = { height: '0px', paddingTop: '0px', paddingBottom: '0px', opacity: 0 };
        const full_ = { height: (open ? full : from) + 'px', paddingTop: pt, paddingBottom: pb, opacity: 1 };
        const a = body.animate(open ? [shut, full_] : [full_, shut], { duration, easing: EASE });
        anim = a;
        // tidy up when it ends (with a timer too, in case the window was hidden and the animation never ran)
        const done = () => { if (anim !== a) return; anim = null; a.cancel(); body.style.overflow = ''; body.style.display = ''; };
        a.onfinish = done; setTimeout(done, duration + 60);
      }

      // text ⇄ code: the whole body turns into one code block, or the code lines back into lines of text
      function toggleKind() {
        const p = pos(); if (p === null) return;
        const { state } = editor.view;
        const { schema } = state;
        const n = state.doc.nodeAt(p);
        let content;
        if (!n.attrs.code) {
          const text = n.textBetween(0, n.content.size, '\n', '\n');
          content = schema.nodes.codeBlock.create(null, text ? schema.text(text) : null);
        } else {
          const only = n.childCount === 1 && n.firstChild.type.name === 'codeBlock' ? n.firstChild.textContent : null;
          if (only === null) content = n.content;
          else content = only.split('\n').map((line) => schema.nodes.paragraph.create(null, line ? schema.text(line) : null));
        }
        let tr = state.tr.setNodeMarkup(p, undefined, { ...n.attrs, code: !n.attrs.code, open: true });
        tr = tr.replaceWith(p + 1, p + 1 + n.content.size, content);
        editor.view.dispatch(tr);
        editor.chain().focus().setTextSelection(p + 2).run();
      }

      const paint = () => {
        const open = !!cur.attrs.open;
        if (open !== shown) { shown = open; slide(open); }
        dom.classList.toggle('open', open);
        dom.classList.toggle('code', !!cur.attrs.code);
        kind.classList.toggle('on', !!cur.attrs.code);
        if (document.activeElement !== input) input.value = cur.attrs.title || '';
      };
      arrow.addEventListener('mousedown', (e) => { e.preventDefault(); set({ open: !cur.attrs.open }); });
      kind.addEventListener('mousedown', (e) => { e.preventDefault(); toggleKind(); });
      head.addEventListener('dblclick', (e) => { if (e.target === head) set({ open: !cur.attrs.open }); });
      // grab the grip: the block becomes the selection, and the editor's own drag & drop moves it
      grip.addEventListener('mousedown', () => { const p = pos(); if (p !== null) editor.commands.setNodeSelection(p); });
      input.addEventListener('input', () => set({ title: input.value }));
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === 'ArrowDown') {
          e.preventDefault();
          if (!cur.attrs.open) set({ open: true });
          const p = pos();
          if (p !== null) editor.chain().focus().setTextSelection(p + 2).run();
        }
      });
      paint();
      return {
        dom, contentDOM: body,
        update(n) { if (n.type !== node.type) return false; cur = n; paint(); return true; },
        // drag and drop must reach the editor (that is how the block moves); clicks in the header stay ours
        stopEvent: (e) => (/^drag|^drop/.test(e.type) ? false : head.contains(e.target)),
        ignoreMutation: (m) => m.type !== 'selection' && !body.contains(m.target),
      };
    };
  },
});

// Ctrl+A inside a block (text or code) selects only that block's contents.
// Press it again (or press it outside a block) and the whole note is selected as usual.
export const BlockSelectAll = Extension.create({
  name: 'blockSelectAll',
  priority: 1000, // before the editor's own select-all
  addKeyboardShortcuts() {
    return {
      'Mod-a': () => {
        const { state, view } = this.editor;
        const { $from, $to, from, to } = state.selection;
        // innermost block or code block the cursor is in
        for (let d = $from.depth; d > 0; d--) {
          const n = $from.node(d);
          if (n.type.name !== 'fold' && n.type.name !== 'codeBlock') continue;
          const start = $from.start(d), end = $from.end(d);
          if ($to.pos > end) break; // selection already reaches out of this block
          const sel = TextSelection.between(state.doc.resolve(start), state.doc.resolve(end));
          if (sel.from === from && sel.to === to) continue; // already all selected → widen to the next level up
          view.dispatch(state.tr.setSelection(sel));
          return true;
        }
        return false;
      },
    };
  },
});

// /block → a fresh open block in place of the current empty line, cursor in its title
export function insertFold(editor) {
  const { $from } = editor.state.selection;
  const json = { type: 'fold', attrs: { open: true, title: '' }, content: [{ type: 'paragraph' }] };
  const emptyLine = $from.parent.isTextblock && !$from.parent.content.size && $from.depth >= 1;
  const at = emptyLine ? $from.before() : $from.after();
  editor.chain().focus().insertContentAt(emptyLine ? { from: $from.before(), to: $from.after() } : at, json).run();
  requestAnimationFrame(() => editor.view.nodeDOM(at)?.querySelector?.('.fold-title')?.focus());
}

/* ---------- tables ---------- */
export const tableExtensions = [
  Table.configure({ resizable: false, HTMLAttributes: { class: 'hand-table' } }),
  TableRow, TableHeader, TableCell,
];

// hand-drawn lines: an SVG layer over the page, redrawn whenever the tables change size.
// Every line gets its own gentle wobble and overshoot, seeded so it never jumps while you type.
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t ^= t + Math.imul(t ^ (t >>> 7), 61 | t); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function handLine(x1, y1, x2, y2, seed) {
  const r = rng(seed);
  const len = Math.hypot(x2 - x1, y2 - y1) || 1;
  const ux = (x2 - x1) / len, uy = (y2 - y1) / len, nx = -uy, ny = ux;
  const o1 = 2 + r() * 6, o2 = 2 + r() * 6;               // pen overshoots a little at both ends
  const tilt = (r() - 0.5) * Math.min(3, len * 0.006);    // the whole line sits slightly crooked
  const waves = [0, 1, 2].map((k) => ({ a: (0.35 + r() * 0.75) / (k + 1), f: 1 + k * 1.7 + r(), p: r() * 6.28 }));
  const steps = Math.max(4, Math.round(len / 28));
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const along = -o1 + t * (len + o1 + o2);
    let off = (t - 0.5) * tilt;
    for (const w of waves) off += w.a * Math.sin(w.f * t * 6.283 + w.p);
    pts.push([x1 + ux * along + nx * off, y1 + uy * along + ny * off]);
  }
  let d = `M${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i][0] + pts[i + 1][0]) / 2, my = (pts[i][1] + pts[i + 1][1]) / 2;
    d += ` Q${pts[i][0].toFixed(1)} ${pts[i][1].toFixed(1)} ${mx.toFixed(1)} ${my.toFixed(1)}`;
  }
  const last = pts[pts.length - 1];
  return d + ` L${last[0].toFixed(1)} ${last[1].toFixed(1)}`;
}

class TableInkView {
  constructor(view) {
    this.view = view;
    this.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.svg.setAttribute('class', 'table-ink');
    this.queue = () => { if (!this.raf) this.raf = requestAnimationFrame(() => { this.raf = 0; this.draw(); }); };
    this.ro = new ResizeObserver(this.queue);
    this.ro.observe(view.dom);
    addEventListener('resize', this.queue);
    document.addEventListener('visibilitychange', this.queue);
    document.fonts?.ready.then(this.queue);
    this.queue();
  }
  update() { this.queue(); }
  draw() {
    // the ink lives next to the editor (not inside it) and is measured from it, so anything
    // above the note moving (title, page padding in the PDF) moves the lines with the table
    const host = this.view.dom.parentElement;
    if (!host) return;
    if (this.svg.parentNode !== host) {
      if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
      host.append(this.svg);
    }
    const sr = host.getBoundingClientRect();
    const k = scaleOf(host), X = (v) => (v - sr.left) / k, Y = (v) => (v - sr.top) / k; // (a canvas can be zoomed)
    let html = '';
    this.view.dom.querySelectorAll('table').forEach((table, ti) => {
      const rows = [...table.rows];
      if (!rows.length) return;
      const tr = table.getBoundingClientRect();
      const xs = [tr.left, ...[...rows[0].cells].map((c) => c.getBoundingClientRect().right)];
      const ys = [tr.top, ...rows.map((row) => row.getBoundingClientRect().bottom)];
      const base = (ti + 1) * 7919;
      ys.forEach((y, j) => { html += `<path d="${handLine(X(tr.left), Y(y), X(tr.right), Y(y), base + j * 131)}"/>`; });
      xs.forEach((x, j) => { html += `<path d="${handLine(X(x), Y(tr.top), X(x), Y(tr.bottom), base + 50000 + j * 173)}"/>`; });
    });
    this.svg.innerHTML = html;
  }
  destroy() { this.ro.disconnect(); removeEventListener('resize', this.queue); document.removeEventListener('visibilitychange', this.queue); cancelAnimationFrame(this.raf); this.svg.remove(); }
}
export const TableInk = Extension.create({
  name: 'tableInk',
  addProseMirrorPlugins() { return [new Plugin({ view: (view) => new TableInkView(view) })]; },
});

/* ---------- /table: pick the size first ---------- */
export function openTablePicker(editor, at) {
  document.getElementById('tablePick')?.remove();
  let cols = 3, rows = 3, header = true;
  const el = document.createElement('div');
  el.id = 'tablePick'; el.className = 'table-pick glass';
  const MAX = 8;
  el.innerHTML = `
    <div class="tp-title">New table <span id="tpSize"></span></div>
    <div class="tp-grid">${Array.from({ length: MAX * MAX }, (_, i) => `<i data-c="${(i % MAX) + 1}" data-r="${Math.floor(i / MAX) + 1}"></i>`).join('')}</div>
    <div class="tp-row"><span>Header row</span><button class="toggle on" id="tpH" role="switch"><i></i></button></div>
    <div class="tp-foot"><button class="tp-cancel">Cancel</button><button class="tp-make">Create</button></div>`;
  document.body.append(el);
  const paint = () => {
    el.querySelector('#tpSize').textContent = `${cols} × ${rows}`;
    el.querySelectorAll('.tp-grid i').forEach((c) => c.classList.toggle('on', +c.dataset.c <= cols && +c.dataset.r <= rows));
    el.querySelector('#tpH').classList.toggle('on', header);
  };
  paint();
  const x = Math.min(at.left, innerWidth - 250), y = at.bottom + 330 > innerHeight ? at.top - 330 : at.bottom + 10;
  el.style.left = Math.max(12, x) + 'px'; el.style.top = Math.max(12, y) + 'px';

  const close = () => { el.remove(); removeEventListener('keydown', key, true); removeEventListener('mousedown', outside, true); };
  const make = () => { close(); editor.chain().focus().insertTable({ rows, cols, withHeaderRow: header }).run(); };
  const key = (e) => {
    const k = e.key;
    if (k === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); editor.commands.focus(); }
    else if (k === 'Enter') { e.preventDefault(); e.stopPropagation(); make(); }
    else if (k === 'ArrowRight') { e.preventDefault(); cols = Math.min(MAX, cols + 1); paint(); }
    else if (k === 'ArrowLeft') { e.preventDefault(); cols = Math.max(1, cols - 1); paint(); }
    else if (k === 'ArrowDown') { e.preventDefault(); rows = Math.min(MAX, rows + 1); paint(); }
    else if (k === 'ArrowUp') { e.preventDefault(); rows = Math.max(1, rows - 1); paint(); }
    else return;
  };
  const outside = (e) => { if (!el.contains(e.target)) close(); };
  addEventListener('keydown', key, true);
  addEventListener('mousedown', outside, true);
  el.addEventListener('mousedown', (e) => e.preventDefault());
  // the grid follows the mouse only once it really moves (it may open right under the pointer)
  let armed = false;
  el.addEventListener('mousemove', (e) => { if (Math.abs(e.movementX) + Math.abs(e.movementY) > 0) armed = true; });
  el.querySelector('.tp-grid').addEventListener('mouseover', (e) => { const c = e.target.dataset; if (armed && c?.c) { cols = +c.c; rows = +c.r; paint(); } });
  el.querySelector('.tp-grid').addEventListener('click', make);
  el.addEventListener('click', (e) => {
    if (e.target.closest('#tpH')) header = !header;
    if (e.target.closest('.tp-make')) return make();
    if (e.target.closest('.tp-cancel')) { close(); return editor.commands.focus(); }
    paint();
  });
}
