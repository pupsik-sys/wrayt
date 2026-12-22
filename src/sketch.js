// Drawings in a note (Ctrl+D). A drawing is a picture in the text: while you draw it is a wide space that grows
// under your pen, and when you're done it closes around the ink and moves, resizes and floats like any picture.
// Each one is its own SVG in attachments/. Drawing more on it writes a new file, so undo always has the old one.
import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import { NS, SIZES, TEXT, LEAD, inkBody, sketchSvg, parseSketch, pathD, trim, shift, touches, textBox } from './ink.js';

// screen pixels per layout pixel (a note window on a zoomed canvas is drawn bigger or smaller than it is laid out)
export const scaleOf = (el) => (el.offsetWidth ? el.getBoundingClientRect().width / el.offsetWidth : 1) || 1;

export function createSketcher({ api, flash, bar }) {
  const known = new Map();   // file → ink, so a drawing shows at once
  const mine = new Set();    // files written or replaced since the app started: swept up once nothing uses them
  let s = null, tool = 'pen', size = 1;

  /* ---------- files ---------- */
  const peek = (src) => known.get(src);
  async function get(src) {
    if (!known.has(src)) known.set(src, parseSketch(await api.readSketch(src).catch(() => null)));
    return known.get(src);
  }
  const newName = () => `attachments/drawing-${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}-${Math.random().toString(36).slice(2, 6)}.svg`;
  async function write(src, svg, tries = 0) {
    try { await api.writeSketch(src, svg); return true; }
    catch { flash('Couldn’t save the drawing, trying again…'); if (tries < 20) setTimeout(() => write(src, svg, tries + 1), 3000); return false; }
  }
  function save(ink) {
    const src = newName();
    known.set(src, ink); mine.add(src);
    return { src, done: write(src, sketchSvg(ink)) };
  }
  // drawings that were redrawn or thrown away while a note was open: delete the files no note uses any more
  function sweep(used) {
    for (const src of mine) if (!used(src)) { mine.delete(src); known.delete(src); api.dropSketch?.(src)?.catch?.(() => {}); }
  }

  // white ink on black, as a normal picture for other apps
  async function png(ink) {
    const k = 2, c = document.createElement('canvas'); c.width = (ink.w + 24) * k; c.height = (ink.h + 24) * k;
    const x = c.getContext('2d'); x.fillStyle = '#000'; x.fillRect(0, 0, c.width, c.height);
    x.scale(k, k); x.translate(12, 12); x.strokeStyle = x.fillStyle = '#fff'; x.lineCap = x.lineJoin = 'round';
    for (const st of ink.strokes) { x.lineWidth = st.w; x.stroke(new Path2D(pathD(st.pts))); }
    for (const t of ink.texts) { const f = t.size || TEXT; x.font = `${f}px Inter, system-ui`; t.text.split('\n').forEach((l, i) => x.fillText(l, t.x, t.y + f * (1.08 + i * LEAD))); }
    const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
    return new Uint8Array(await blob.arrayBuffer());
  }

  /* ---------- drawing ---------- */
  // o: { wrap: where the space goes, ink (already in the space's own coordinates) or null, height, onDone(trimmed ink or null) }
  function open(o) {
    finish();
    const space = document.createElement('div');
    space.className = 'sk-space'; space.contentEditable = 'false';
    const svg = document.createElementNS(NS, 'svg');
    space.append(svg); o.wrap.append(space);
    s = { ...o, space, svg, ink: o.ink || { strokes: [], texts: [] }, hist: [], cur: null, typing: null };
    setHeight(o.height); redraw();
    svg.addEventListener('pointerdown', down); svg.addEventListener('pointermove', move);
    svg.addEventListener('pointerup', up); svg.addEventListener('pointercancel', up);
    space.addEventListener('mousedown', (e) => { e.stopPropagation(); if (!e.target.closest('.sk-type')) e.preventDefault(); });
    space.addEventListener('dblclick', (e) => e.stopPropagation());
    document.activeElement?.blur?.();
    document.body.classList.add('drawing'); bar.classList.add('show');
    setTool('pen');
    addEventListener('keydown', key, true); addEventListener('pointerdown', outside, true);
  }
  function finish() {
    if (!s) return;
    if (s.cur) up();
    stopTyping();
    const { ink, space, onDone } = s; s = null;
    removeEventListener('keydown', key, true); removeEventListener('pointerdown', outside, true);
    document.body.classList.remove('drawing'); bar.classList.remove('show');
    space.remove();
    onDone(trim(ink));
  }
  const setHeight = (h) => { s.h = Math.round(h); s.space.style.height = s.h + 'px'; };
  function redraw() {
    s.svg.innerHTML = inkBody(s.ink);
    s.space.classList.toggle('empty', !s.ink.strokes.length && !s.ink.texts.length);
  }
  const snap = () => { s.hist.push(s.ink); if (s.hist.length > 200) s.hist.shift(); };
  function point(e) {
    const r = s.space.getBoundingClientRect(), k = scaleOf(s.space), w = s.space.clientWidth;
    return [Math.round(Math.max(2, Math.min(w - 2, (e.clientX - r.left) / k)) * 10) / 10, Math.round(Math.max(2, (e.clientY - r.top) / k) * 10) / 10];
  }
  // the space gets longer as you come near its end; the text below just moves on
  const grow = (y) => { if (y > s.h - 70) setHeight(y + 190); };

  function down(e) {
    if (e.button !== 0) return;
    e.preventDefault();
    const [x, y] = point(e);
    if (tool === 'text') return downText(e, x, y);
    stopTyping(); s.svg.setPointerCapture(e.pointerId);
    if (tool === 'eraser') { s.cur = { erase: true, before: s.ink }; return erase(x, y); }
    const el = document.createElementNS(NS, 'path'), st = { w: SIZES[size], pts: [[x, y]] };
    el.setAttribute('stroke-width', st.w); el.setAttribute('d', pathD(st.pts));
    s.svg.querySelector('g').append(el); s.space.classList.remove('empty');
    s.cur = { st, el };
  }
  function move(e) {
    const c = s?.cur; if (!c) return;
    const [x, y] = point(e);
    if (c.text) return moveText(c, e, x, y);
    if (c.erase) return erase(x, y);
    const l = c.st.pts[c.st.pts.length - 1];
    if (Math.hypot(x - l[0], y - l[1]) < 1.5) return;
    c.st.pts.push([x, y]); c.el.setAttribute('d', pathD(c.st.pts)); grow(y);
  }
  function up() {
    const c = s?.cur; if (!c) return;
    s.cur = null;
    if (c.text) return upText(c);
    if (c.erase) { if (c.before !== s.ink) s.hist.push(c.before); return; }
    snap(); s.ink = { ...s.ink, strokes: [...s.ink.strokes, c.st] };
  }
  function erase(x, y) {
    const strokes = s.ink.strokes.filter((st) => !touches(st, x, y));
    const texts = s.ink.texts.filter((t) => { const b = textBox(t); return x < b[0] || x > b[2] || y < b[1] || y > b[3]; });
    if (strokes.length !== s.ink.strokes.length || texts.length !== s.ink.texts.length) { s.ink = { strokes, texts }; redraw(); }
  }

  /* text in a drawing: click to write, drag to move, click it again to change it */
  const textAt = (x, y) => s.ink.texts.findLast((t) => { const b = textBox(t); return x >= b[0] - 6 && x <= b[2] + 6 && y >= b[1] - 4 && y <= b[3] + 4; });
  function downText(e, x, y) {
    if (s.typing) { stopTyping(); if (!textAt(x, y)) return; }
    const t = textAt(x, y);
    if (!t) return type({ x, y: y - TEXT * 0.7, text: '' });
    s.svg.setPointerCapture(e.pointerId);
    s.cur = { text: t, sx: x, sy: y, before: s.ink, moved: false };
  }
  function moveText(c, e, x, y) {
    if (!c.moved && Math.hypot(x - c.sx, y - c.sy) < 4) return;
    c.moved = true;
    const t = { ...c.text, x: Math.max(2, Math.round(c.text.x + x - c.sx)), y: Math.max(2, Math.round(c.text.y + y - c.sy)) };
    s.ink = { ...c.before, texts: c.before.texts.map((o) => (o === c.text ? t : o)) }; redraw(); grow(t.y);
  }
  const upText = (c) => { if (c.moved) s.hist.push(c.before); else type(c.text); };
  function type(t) {
    const el = document.createElement('div');
    el.className = 'sk-type'; el.contentEditable = 'plaintext-only'; el.spellcheck = false; el.textContent = t.text;
    Object.assign(el.style, { left: t.x + 'px', top: t.y + 'px', fontSize: (t.size || TEXT) + 'px' });
    s.typing = { t, el };
    s.svg.innerHTML = inkBody({ ...s.ink, texts: s.ink.texts.filter((o) => o !== t) }); s.space.classList.remove('empty');
    s.space.append(el); el.focus();
    const r = document.createRange(); r.selectNodeContents(el); r.collapse(false);
    getSelection().removeAllRanges(); getSelection().addRange(r);
    el.addEventListener('input', () => grow(t.y + el.offsetHeight));
  }
  function stopTyping() {
    if (!s?.typing) return;
    const { t, el } = s.typing; s.typing = null;
    const text = el.innerText.replace(/\n+$/, ''); el.remove();
    if (text !== t.text) {
      snap();
      const rest = s.ink.texts.filter((o) => o !== t);
      s.ink = { ...s.ink, texts: text.trim() ? [...rest, { ...t, text }] : rest };
    }
    redraw();
  }

  /* ---------- keys and the bar ---------- */
  function setTool(t) {
    if (s && t !== 'text') stopTyping();
    tool = t;
    bar.querySelectorAll('[data-tool]').forEach((b) => b.classList.toggle('on', b.dataset.tool === t));
    if (s) s.space.dataset.tool = t;
  }
  function setSize(i) { size = i; setTool('pen'); bar.querySelectorAll('[data-size]').forEach((b) => b.classList.toggle('on', +b.dataset.size === i)); }
  function undo() { stopTyping(); if (s.hist.length) { s.ink = s.hist.pop(); redraw(); } }
  function clear() { stopTyping(); if (s.ink.strokes.length || s.ink.texts.length) { snap(); s.ink = { strokes: [], texts: [] }; redraw(); flash('Cleared · Ctrl+Z to undo'); } }
  function key(e) {
    const k = e.key.toLowerCase(), stop = () => { e.preventDefault(); e.stopPropagation(); };
    if (s.typing) { // typing in the drawing stays there; Esc leaves the text, a second Esc the drawing
      if (e.key === 'Escape') { stop(); stopTyping(); } else if (!e.ctrlKey || 'acvxz'.includes(k)) e.stopPropagation(); else stop();
      return;
    }
    if (e.key === 'Escape' || e.key === 'Enter' || (e.ctrlKey && k === 'd')) { stop(); finish(); }
    else if (e.ctrlKey && k === 'z') { stop(); undo(); }
    else if (e.ctrlKey || e.altKey || e.metaKey) { if (!['+', '=', '-', '0', 'control'].includes(k)) finish(); } // Ctrl+N, Ctrl+K…: done here, then do that
    else if (k === 'e') { stop(); setTool('eraser'); } else if (k === 'p') { stop(); setTool('pen'); } else if (k === 't') { stop(); setTool('text'); }
    else if ('123'.includes(k)) { stop(); setSize(+k - 1); }
  }
  // a click anywhere else means you're done
  function outside(e) { if (!s.space.contains(e.target) && !bar.contains(e.target)) finish(); }
  bar.addEventListener('mousedown', (e) => e.preventDefault());
  bar.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b || !s) return;
    if (b.dataset.tool) setTool(b.dataset.tool);
    if (b.dataset.size) setSize(+b.dataset.size);
    if (b.dataset.act === 'undo') undo();
    if (b.dataset.act === 'clear') clear();
    if (b.dataset.act === 'done') finish();
  });
  setSize(1);

  return { get active() { return !!s; }, peek, get, save, sweep, png, open, finish, retire: (src) => src && mine.add(src) };
}

/* ---------- where a drawing goes ---------- */
// A drawing stands between the lines of the note (or of the block you're in): below the line at $pos, and in a
// list right below that bullet, with the rest of the list going on under it. Returns the position in tr.
export function belowLine(tr, $pos) {
  const holds = (d) => ['doc', 'fold'].includes($pos.node(d).type.name);
  let d = $pos.depth;
  while (d > 1 && !holds(d - 1)) d--;
  if (d < 1) return $pos.pos;
  const list = $pos.node(d);
  if (!/List$/.test(list.type.name) || $pos.depth <= d || $pos.index(d) >= list.childCount - 1) return $pos.after(d);
  const cut = $pos.after(d + 1), n = $pos.index(d) + 1;
  tr.split(cut, 1, [{ type: list.type, attrs: list.type.name === 'orderedList' ? { ...list.attrs, start: (list.attrs.start || 1) + n } : list.attrs }]);
  return cut + 1;
}

/* ---------- Ctrl+D: a new drawing at the cursor (or the drawing you picked, to go on with it) ---------- */
export function drawAtCursor(editor) {
  const { view } = editor, sel = view.state.selection;
  if (sel instanceof NodeSelection && sel.node.type.name === 'image' && sel.node.attrs.ink) { view.nodeDOM(sel.from)?._draw?.(); return; }
  const { image, paragraph } = view.state.schema.nodes;
  const put = (tr, attrs) => {
    const { $from } = tr.selection, line = $from.parent;
    const empty = line.type.name === 'paragraph' && !line.childCount && ['doc', 'fold'].includes($from.node($from.depth - 1)?.type.name);
    const pos = empty ? $from.before() : belowLine(tr, sel instanceof NodeSelection ? sel.$to : $from);
    if (empty) tr.replaceWith(pos, pos + line.nodeSize, image.create(attrs)); else tr.insert(pos, image.create(attrs));
    return pos;
  };
  // the open space itself is nothing to undo, so it comes and goes without a trace; only the finished drawing counts
  const quiet = (tr) => view.dispatch(tr.setMeta('addToHistory', false));
  const open = view.state.tr, at = put(open, { ink: true, src: '' }), opened = open.doc;
  quiet(open);
  view.nodeDOM(at)?._draw?.({
    fresh(attrs, pos) {
      const back = view.state.tr;
      if (view.state.doc.eq(opened)) for (let i = open.steps.length - 1; i >= 0; i--) back.step(open.steps[i].invert(open.docs[i]));
      else back.delete(pos, pos + 1);
      try { back.setSelection(sel.constructor.fromJSON(back.doc, sel.toJSON())); } catch {}
      quiet(back);
      if (!attrs) { view.focus(); return null; }
      const tr = view.state.tr, p = put(tr, attrs), next = tr.doc.resolve(p + 1).nodeAfter;
      if (!next || !next.isTextblock) tr.insert(p + 1, paragraph.create()); // you go on writing right below it
      tr.setSelection(TextSelection.create(tr.doc, p + 2));
      view.dispatch(tr); view.focus();
      return view.nodeDOM(p);
    },
  });
}
