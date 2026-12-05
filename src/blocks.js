// Highlight, foldable blocks (/block) and hand-drawn tables (/table).
import { Mark, Node, Extension } from '@tiptap/core';
import { Plugin } from '@tiptap/pm/state';
import Table from '@tiptap/extension-table';
import TableRow from '@tiptap/extension-table-row';
import TableCell from '@tiptap/extension-table-cell';
import TableHeader from '@tiptap/extension-table-header';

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
    return { 'Mod-Shift-h': () => this.editor.commands.toggleHighlight() };
  },
});

/* ---------- fold: a block with a title that opens and shuts ---------- */
// Saved as <details open><summary>Title</summary> … </details>, which any Markdown viewer understands.
export const Fold = Node.create({
  name: 'fold',
  group: 'block',
  content: 'block+',
  defining: true,
  isolating: true,

  addAttributes() {
    return {
      open: { default: true, parseHTML: (el) => el.hasAttribute('open'), renderHTML: (a) => (a.open ? { open: '' } : {}) },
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
          state.write(`<details${node.attrs.open ? ' open' : ''}>\n<summary>${escHtml(node.attrs.title)}</summary>`);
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
      let cur = node;
      const dom = document.createElement('div'); dom.className = 'fold';
      const head = document.createElement('div'); head.className = 'fold-head'; head.contentEditable = 'false';
      const arrow = document.createElement('button'); arrow.className = 'fold-arrow'; arrow.textContent = '▸'; arrow.title = 'Open / close';
      const input = document.createElement('input'); input.className = 'fold-title'; input.placeholder = 'Block title'; input.spellcheck = false;
      head.append(arrow, input);
      const body = document.createElement('div'); body.className = 'fold-body';
      dom.append(head, body);

      const set = (patch) => {
        const p = getPos();
        if (typeof p === 'number') editor.view.dispatch(editor.view.state.tr.setNodeMarkup(p, undefined, { ...cur.attrs, ...patch }));
      };
      const paint = () => {
        dom.classList.toggle('open', !!cur.attrs.open);
        if (document.activeElement !== input) input.value = cur.attrs.title || '';
      };
      arrow.addEventListener('mousedown', (e) => { e.preventDefault(); set({ open: !cur.attrs.open }); });
      head.addEventListener('dblclick', (e) => { if (e.target !== input) set({ open: !cur.attrs.open }); });
      input.addEventListener('input', () => set({ title: input.value }));
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === 'ArrowDown') {
          e.preventDefault();
          if (!cur.attrs.open) set({ open: true });
          const p = getPos();
          if (typeof p === 'number') editor.chain().focus().setTextSelection(p + 2).run();
        }
      });
      paint();
      return {
        dom, contentDOM: body,
        update(n) { if (n.type !== node.type) return false; cur = n; paint(); return true; },
        stopEvent: (e) => head.contains(e.target),
        ignoreMutation: (m) => m.type !== 'selection' && !body.contains(m.target),
      };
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
    this.svg.id = 'tableInk';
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
    const X = (v) => v - sr.left, Y = (v) => v - sr.top;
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
    <div class="tp-title">New table</div>
    <div class="tp-grid">${Array.from({ length: MAX * MAX }, (_, i) => `<i data-c="${(i % MAX) + 1}" data-r="${Math.floor(i / MAX) + 1}"></i>`).join('')}</div>
    <div class="tp-row"><span>Columns</span><span class="tp-step"><button data-d="c-">−</button><b id="tpC"></b><button data-d="c+">+</button></span></div>
    <div class="tp-row"><span>Rows</span><span class="tp-step"><button data-d="r-">−</button><b id="tpR"></b><button data-d="r+">+</button></span></div>
    <div class="tp-row"><span>Header row</span><button class="toggle on" id="tpH" role="switch"><i></i></button></div>
    <div class="tp-foot"><button class="tp-cancel">Cancel</button><button class="tp-make">Create</button></div>`;
  document.body.append(el);
  const paint = () => {
    el.querySelector('#tpC').textContent = cols; el.querySelector('#tpR').textContent = rows;
    el.querySelectorAll('.tp-grid i').forEach((c) => c.classList.toggle('on', +c.dataset.c <= cols && +c.dataset.r <= rows));
    el.querySelector('#tpH').classList.toggle('on', header);
  };
  paint();
  const x = Math.min(at.left, innerWidth - 250), y = at.bottom + 220 + 10 > innerHeight ? at.top - 230 : at.bottom + 10;
  el.style.left = Math.max(12, x) + 'px'; el.style.top = Math.max(12, y) + 'px';

  const close = () => { el.remove(); removeEventListener('keydown', key, true); removeEventListener('mousedown', outside, true); };
  const make = () => { close(); editor.chain().focus().insertTable({ rows, cols, withHeaderRow: header }).run(); };
  const key = (e) => {
    const k = e.key;
    if (k === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); editor.commands.focus(); }
    else if (k === 'Enter') { e.preventDefault(); e.stopPropagation(); make(); }
    else if (k === 'ArrowRight') { e.preventDefault(); cols = Math.min(12, cols + 1); paint(); }
    else if (k === 'ArrowLeft') { e.preventDefault(); cols = Math.max(1, cols - 1); paint(); }
    else if (k === 'ArrowDown') { e.preventDefault(); rows = Math.min(30, rows + 1); paint(); }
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
    const d = e.target.closest('[data-d]')?.dataset.d;
    if (d === 'c+') cols = Math.min(12, cols + 1); if (d === 'c-') cols = Math.max(1, cols - 1);
    if (d === 'r+') rows = Math.min(30, rows + 1); if (d === 'r-') rows = Math.max(1, rows - 1);
    if (e.target.closest('#tpH')) header = !header;
    if (e.target.closest('.tp-make')) return make();
    if (e.target.closest('.tp-cancel')) { close(); return editor.commands.focus(); }
    paint();
  });
}
