// Canvas: an endless black board with dots. Text (each one a full wrayt editor), your notes as live windows,
// pictures, shapes, frames, arrows that stick to things, and a pen. The keys are the ones Figma uses.
// What's on it is plain data (canvas-model.js); this file shows it and turns the mouse and keys into edits.
import { buildEditor, loadText, markdownOf } from './editor.js';
import { localizeImages } from './image.js';
import { NS, SIZES, pathD } from './ink.js';
import * as M from './canvas-model.js';
import { onCanvas } from './thoughts.js';

const ZMIN = 0.08, ZMAX = 4, GRID = 26, SMALLEST = 0.2, BIGGEST = 40, WORD = 420; // (text sizes a corner can reach; how wide a word can make a shape)
const SHADES = [1, 0.62, 0.36], TEXT_SIZES = [['S', 0.8], ['M', 1], ['L', 1.6], ['XL', 2.6]];
const PIC = 'application/x-wrayt-canvas';

const svg = (d, more = '') => `<svg viewBox="0 0 24 24" aria-hidden="true"${more}>${d}</svg>`;
const ICON = {
  select: '<path d="M6 4l12 7.2-5.3 1.3L9.6 18z"/>', frame: '<path d="M8 3v18M16 3v18M3 8h18M3 16h18"/>', rect: '<rect x="4" y="5.5" width="16" height="13" rx="2.5"/>',
  ellipse: '<circle cx="12" cy="12" r="8"/>', arrow: '<path d="M5 19L19 5M10.5 5H19v8.5"/>', text: '<path d="M5.5 6.5V5h13v1.5M12 5v14M9.5 19h5"/>',
  pen: '<path d="M4 20l4.2-1 10.3-10.3a2.1 2.1 0 0 0-3-3L5.2 16 4 20zM13.8 7.2l3 3"/>', eraser: '<path d="M9 19h11M4.6 14.4l8.8-8.8a1.6 1.6 0 0 1 2.3 0l3.7 3.7a1.6 1.6 0 0 1 0 2.3L12 19H9z"/>',
  image: '<rect x="4" y="5" width="16" height="14" rx="2.5"/><circle cx="9" cy="10" r="1.5"/><path d="M5 17l4.5-4 3 2.5L16 12l4 4"/>', note: '<path d="M7 3.5h7l4 4v13H7zM14 3.5v4h4M10 12h5M10 15.5h5"/>',
  none: '<path d="M6 18L18 6"/><rect x="5" y="5" width="14" height="14" rx="3" opacity=".45"/>', soft: '<rect x="5" y="5" width="14" height="14" rx="3" fill="currentColor" fill-opacity=".3"/>', white: '<rect x="5" y="5" width="14" height="14" rx="3" fill="currentColor"/>',
  line0: '<circle cx="12" cy="12" r="6.5" stroke-dasharray="1.5 3.6"/>', thin: '<path d="M4 12h16" stroke-width="1.4"/>', thick: '<path d="M4 12h16" stroke-width="3.4"/>', dash: '<path d="M4 12h3.4M10.3 12h3.4M16.6 12H20"/>',
  curve: '<path d="M4 18C13 18 11 6 20 6"/>', straight: '<path d="M4 18L20 6"/>', heads: '<path d="M4 12h15M14 7l5 5-5 5"/>', both: '<path d="M5 12h14M15 8l4 4-4 4M9 8l-4 4 4 4"/>', nohead: '<path d="M4 12h16"/>',
  front: '<rect x="4" y="4" width="11" height="11" rx="2" fill="currentColor" fill-opacity=".5"/><path d="M18 9h.5A1.5 1.5 0 0 1 20 10.500V18.500A1.5 1.5 0 0 1 18.5 20H10.500A1.5 1.5 0 0 1 9 18.500V18"/>',
  back: '<path d="M9 15H5.500A1.5 1.5 0 0 1 4 13.500V5.500A1.5 1.5 0 0 1 5.5 4H13.500A1.5 1.5 0 0 1 15 5.500V6"/><rect x="9" y="9" width="11" height="11" rx="2" fill="currentColor" fill-opacity=".12"/>',
  left: '<path d="M4 4v16M8 8h11M8 15h6"/>', center: '<path d="M12 4v16M6 8h12M8.5 15h7"/>', right: '<path d="M20 4v16M5 8h11M10 15h6"/>', top: '<path d="M4 4h16M8 8v11M15 8v6"/>', middle: '<path d="M4 12h16M8 6v12M15 8.500v7"/>', bottom: '<path d="M4 20h16M8 5v11M15 10v6"/>',
  spreadx: '<path d="M4 4v16M20 4v16M12 8v8"/>', spready: '<path d="M4 4h16M4 20h16M8 12h8"/>', open: '<path d="M8 16L17 7M9.5 7H17v7.5"/>',
};
const icon = (k) => svg(ICON[k]);
const TOOLS = [['select', 'Select (V)'], ['text', 'Text (T)'], ['rect', 'Box (R)'], ['ellipse', 'Circle (O)'], ['arrow', 'Arrow (A) · line (L)'], ['pen', 'Pen (P) · eraser (E)'], ['frame', 'Frame (F)'], ['image', 'Picture (I)'], ['note', 'One of your notes (N)']];
const KEYS = { v: 'select', h: 'hand', t: 'text', r: 'rect', o: 'ellipse', l: 'line', a: 'arrow', p: 'pen', e: 'eraser', f: 'frame', i: 'image', n: 'note' };

export function createCanvas({ root, api, sketcher, flash, popups, noteExists, noteText, saveNote, noteFont, fontStack, openNote, pickNote, showMenu, setTyping, busy, spell, onSave, onRename, getCam, setCam, exportPdf, editorMenu }) {
  root.innerHTML = `<div class="cv-world"><div class="cv-frames"></div><svg class="cv-edges"></svg><div class="cv-items"></div><div class="cv-labels"></div><svg class="cv-pen"></svg></div>
    <div class="cv-over"></div><div class="cv-hint">Double-click to write · drop pictures in · N for one of your notes</div>
    <input class="cv-title cv-ui" spellcheck="false" aria-label="Name of this canvas"><div class="cv-opts cv-ui glass"></div>
    <div class="cv-bar cv-ui glass">${TOOLS.map(([t, title]) => `<button data-t="${t}" title="${title}" aria-label="${title}">${icon(t)}</button>`).join('')}<span class="cv-pens"><span class="sep"></span>${SIZES.map((_, i) => `<button data-pen="${i}" title="${['Thin', 'Medium', 'Thick'][i]} (${i + 1})"><i style="width:${4 + i * 3}px;height:${4 + i * 3}px"></i></button>`).join('')}<button data-t="eraser" title="Eraser (E)">${icon('eraser')}</button></span></div>
    <input class="cv-file" type="file" accept="image/*" multiple hidden>`;
  const q = (s) => root.querySelector(s);
  const world = q('.cv-world'), framesEl = q('.cv-frames'), edgesEl = q('.cv-edges'), itemsEl = q('.cv-items'), labelsEl = q('.cv-labels'), penEl = q('.cv-pen');
  const over = q('.cv-over'), opts = q('.cv-opts'), bar = q('.cv-bar'), title = q('.cv-title'), file = q('.cv-file'), hint = q('.cv-hint');

  let name = null, doc = M.empty(), hist = [], future = [], sel = new Set(), cam = { x: 0, y: 0, z: 1 };
  let tool = 'select', penSize = 1, penInto = null, space = false, act = null, typing = null, guides = [], target = null;
  let hold = null, chase = false, faces = 0; // hold: the edges that stay put while a box follows its words · chase: bring the caret into sight
  let mouse = { x: 0, y: 0 }, saveT = null, saving = null, raf = 0, linkT = 0, camT = 0, moveT = 0;
  const views = new Map(), wires = new Map(); // what's on the page for each item / arrow

  const item = (id) => doc.items.find((i) => i.id === id), edge = (id) => doc.edges.find((e) => e.id === id);
  const at = (x, y) => [(x - cam.x) / cam.z, (y - cam.y) / cam.z]; // screen → canvas
  const mid = () => at(root.clientWidth / 2, root.clientHeight / 2);
  const picked = () => doc.items.filter((i) => sel.has(i.id)), pickedEdges = () => doc.edges.filter((e) => sel.has(e.id));
  const end = (p) => (p.id ? item(p.id) : p);

  /* ---------- edits, undo, saving ---------- */
  function commit(before) { // call after changing doc: `before` is what Ctrl+Z goes back to
    if (before === doc) return;
    hist.push(before); if (hist.length > 300) hist.shift();
    future = []; changed();
  }
  const edit = (next, pickNow) => { const before = doc; doc = next; if (pickNow) sel = new Set(pickNow); commit(before); };
  function changed() { clearTimeout(saveT); saveT = setTimeout(save, 500); draw(); }
  function step(from, to) {
    if (!from.length) return;
    to.push(doc); doc = from.pop();
    sel = new Set([...sel].filter((id) => item(id) || edge(id)));
    changed();
  }
  async function save() {
    clearTimeout(saveT); saveT = null;
    if (!name) return;
    pull(); if (raf) paint(); // (the boxes as they are now)
    const n = name, text = M.serialize(doc), mine = saving = Promise.all([ // (starts right now, closing the app doesn't wait; the main process keeps writes to one file in order)
      onSave(n, text).then((wrote) => wrote && flash('Saved'), () => { flash('Couldn’t save, trying again…'); if (name === n && !saveT) saveT = setTimeout(save, 3000); }), saveNotes(), saving]).finally(() => { if (saving === mine) saving = null; });
    return mine;
  }
  // the words in the editors → the data (a text), or → the note's own file (a note window)
  function pull() {
    for (const v of views.values()) {
      if (!v.dirty || !v.editor) continue;
      const it = item(v.id); if (!it) continue;
      if (it.kind === 'note') { v.unsaved = markdownOf(v.editor); v.dirty = false; continue; }
      v.dirty = false; v.md = markdownOf(v.editor);
      if (v.md !== (it.md || '')) doc = M.patch(doc, v.id, { md: v.md });
    }
  }
  const saveNotes = () => Promise.all([...views.values()].map(async (v) => {
      if (v.unsaved === undefined) return;
      const text = v.unsaved; v.unsaved = undefined;
      try { await saveNote(v.note, text); v.md = text; noteChanged(v.note, text, v); }
      catch { if (v.unsaved === undefined) v.unsaved = text; flash('Couldn’t save, trying again…'); if (!saveT) saveT = setTimeout(save, 3000); }
  }));

  /* ---------- the camera ---------- */
  let glide = null, glideRaf = 0;
  function look(x, y, z = cam.z) {
    cam = { x, y, z }; draw();
    // one flat layer while it moves, sharp again when it stops
    world.classList.add('moving'); clearTimeout(moveT); moveT = setTimeout(() => world.classList.remove('moving'), 160);
    clearTimeout(camT); camT = setTimeout(rememberCam, 500);
  }
  function rememberCam() { clearTimeout(camT); if (name) { const [cx, cy] = mid(); setCam(name, { cx: Math.round(cx), cy: Math.round(cy), z: Math.round(cam.z * 1000) / 1000 }); } }
  const clampZ = (z) => Math.max(ZMIN, Math.min(ZMAX, z));
  function zoomAt(z, x = root.clientWidth / 2, y = root.clientHeight / 2) { z = clampZ(z); const [wx, wy] = at(x, y); look(x - wx * z, y - wy * z, z); }
  function tick() { // eases what's left of a scroll or zoom, so a mouse wheel doesn't jump
    glideRaf = 0; if (!glide) return;
    const g = glide, dx = g.dx * 0.28, dy = g.dy * 0.28;
    if (g.z) { const z = Math.abs(g.z / cam.z - 1) < 0.004 ? g.z : cam.z * Math.pow(g.z / cam.z, 0.3); zoomAt(z, g.x, g.y); if (z === g.z) g.z = 0; }
    if (dx || dy) { look(cam.x + dx, cam.y + dy); g.dx -= dx; g.dy -= dy; if (Math.hypot(g.dx, g.dy) < 0.5) g.dx = g.dy = 0; }
    if (g.z || g.dx || g.dy) glideRaf = requestAnimationFrame(tick); else glide = null;
  }
  const go = () => { if (!glideRaf) glideRaf = requestAnimationFrame(tick); };
  function fly(z, x, y) { // glide to a view
    glide = null; const from = { ...cam }, t0 = performance.now(), n = name;
    if (matchMedia('(prefers-reduced-motion:reduce)').matches) return look(x, y, z);
    (function f(now) { if (name !== n || glide || act) return; const k = Math.min(1, Math.max(0, (now - t0) / 320)), e = 1 - Math.pow(1 - k, 3); look(from.x + (x - from.x) * e, from.y + (y - from.y) * e, from.z + (z - from.z) * e); if (k < 1) requestAnimationFrame(f); })(t0);
  }
  function fit(ids, jump) {
    // (a text from an older version can still have a box far wider than its words: that would show mostly nothing)
    const wide = doc.items.filter((i) => i.kind === 'text' && i.w > Math.min(640 * i.size, 1500) && !views.get(i.id)?.editor); if (wide.length) { paint(); for (const i of wide) wake(views.get(i.id)); paint(); }
    const b = ids ? M.bounds(doc.items.filter((i) => ids.has(i.id)), doc.edges.filter((e) => ids.has(e.id))) : M.bounds(doc.items, doc.edges);
    const W = root.clientWidth, H = root.clientHeight; if (!b) return look(W / 2, H / 2, 1);
    const z = clampZ(Math.min(1, (W - 160) / Math.max(1, b[2] - b[0]), (H - 200) / Math.max(1, b[3] - b[1])));
    (jump ? (a, x, y) => look(x, y, a) : fly)(z, W / 2 - ((b[0] + b[2]) / 2) * z, H / 2 - ((b[1] + b[3]) / 2) * z);
  }

  /* ---------- drawing it ---------- */
  const draw = () => { if (!raf) raf = requestAnimationFrame(paint); };
  function paint() {
    if (raf) cancelAnimationFrame(raf); raf = 0; if (!name) return;
    const { x, y, z } = cam;
    world.style.transform = `translate(${x}px,${y}px) scale(${z})`; world.style.setProperty('--inv', 1 / z);
    let g = GRID * z; while (g < 18) g *= 2; while (g > 44) g /= 2; // the dots stay about as far apart at every zoom
    root.style.backgroundSize = `${g}px ${g}px`; root.style.backgroundPosition = `${x % g}px ${y % g}px`;
    if (faces !== document.fonts.size) { faces = document.fonts.size; loosenAll(); } // (your own fonts are added ready to use, without an event)
    let byId = showItems(); if (settle()) byId = showItems();
    for (const [id, v] of views) if (!byId.has(id)) v.drop();
    const live = new Set();
    for (const e of doc.edges) {
      const a = e.from.id ? byId.get(e.from.id) : e.from, b = e.to.id ? byId.get(e.to.id) : e.to; if (!a || !b) continue;
      live.add(e.id); showEdge(e, a, b);
    }
    for (const [id, w] of wires) if (!live.has(id)) { w.g.remove(); w.label?.remove(); wires.delete(id); }
    paintOver(); hint.classList.toggle('on', !doc.items.length && !doc.edges.length && !act && !typing);
    if (chase) { chase = false; follow(); }
    wakeEditors();
  }
  function showItems() {
    const byId = new Map();
    doc.items.forEach((it, i) => {
      byId.set(it.id, it);
      let v = views.get(it.id); if (!v || v.kind !== it.kind) { v?.drop(); v = makeView(it); }
      if (v.item !== it) showItem(v, it);
      if (v.z !== i) { v.z = i; v.el.style.zIndex = i; }
      const on = sel.has(it.id); if (v.on !== on) { v.on = on; v.el.classList.toggle('picked', on); }
      const aim = target === it.id; if (v.aim !== aim) { v.aim = aim; v.el.classList.toggle('aim', aim); }
    });
    return byId;
  }

  function makeView(it) {
    const el = document.createElement('div'), v = { id: it.id, kind: it.kind, el, item: null, md: null };
    el.className = `cv-item cv-${it.kind}`; el.dataset.id = it.id;
    if (it.kind === 'frame') el.innerHTML = '<div class="cv-frame-name"></div>';
    else if (it.kind === 'image') { v.img = document.createElement('img'); v.img.draggable = false; v.img.alt = ''; v.img.onerror = () => el.classList.add('lost'); el.append(v.img); }
    else if (it.kind === 'ink') { v.svg = document.createElementNS(NS, 'svg'); v.svg.setAttribute('preserveAspectRatio', 'none'); el.append(v.svg); }
    else {
      el.innerHTML = it.kind === 'note' ? `<div class="cv-note-head"><span></span><button class="cv-note-open" title="Open this note">${icon('open')}</button></div><div class="cv-note-body"><div class="cv-in"></div></div>` : '<div class="cv-in"></div>';
      v.in = el.querySelector('.cv-in');
      grown.observe(v.in);
    }
    v.drop = () => { if (v.in) grown.unobserve(v.in); v.editor?.destroy(); el.remove(); views.delete(v.id); };
    (it.kind === 'frame' ? framesEl : itemsEl).append(el); views.set(it.id, v);
    return v;
  }
  function showItem(v, it) {
    const { el } = v, old = v.item, s = it.kind === 'note' ? it.size || 1 : 1, other = (...ks) => !old || ks.some((k) => old[k] !== it[k]); v.item = it; // (s: a note window is laid out at size 1 and scaled as a whole)
    el.style.transform = `translate(${it.x}px,${it.y}px)` + (s === 1 ? '' : ` scale(${s})`);
    if (other('w', 'h', 'size')) { el.style.width = px(it.w / s); el.style.height = px(it.h / s); if (it.kind === 'note') el.style.setProperty('--k', 1 / s); }
    if (other('w', 'h', 'size', 'wrap', 'font', 'fit')) v.loose = true;
    if (it.kind === 'text' ? other('wrap', 'font') : other('w', 'size')) v.room = null;
    if (it.kind === 'frame') { const n = el.firstChild; if (n.textContent !== (it.label || 'Frame') && !n.isContentEditable) n.textContent = it.label || 'Frame'; }
    if (it.kind === 'image' && old?.src !== it.src) v.img.src = /^attachments\//.test(it.src) ? api.imageUrl(it.src) : '';
    if (it.kind === 'ink' && old?.strokes !== it.strokes) { v.svg.setAttribute('viewBox', `0 0 ${it.iw} ${it.ih}`); v.svg.innerHTML = it.strokes.map((s) => `<path stroke-width="${s.w}" d="${pathD(s.pts)}"/>`).join(''); }
    if (it.kind === 'shape') {
      el.classList.toggle('round', it.shape === 'ellipse'); el.classList.toggle('soft', it.fill === 'soft'); el.classList.toggle('white', it.fill === 'white');
      el.style.borderWidth = (+it.line || 0) + 'px'; el.style.borderStyle = it.dash ? 'dashed' : 'solid'; el.style.setProperty('--shade', +it.shade || 1);
    }
    if (it.kind === 'text') {
      const size = +it.size || 1;
      v.in.style.transform = size === 1 ? '' : `scale(${size})`; v.in.style.opacity = +it.shade || 1;
      if (it.wrap) v.in.style.setProperty('--wrap', it.wrap + 'px'); else v.in.style.removeProperty('--wrap');
    }
    if (it.kind === 'note') {
      if (v.note !== it.note) { v.note = it.note; el.querySelector('.cv-note-head span').textContent = it.note; v.editor?.destroy(); v.editor = null; }
      el.classList.toggle('gone', !noteExists(it.note)); v.in.style.fontFamily = fontStack(noteFont(it.note).get() || 'Inter');
    } else if (v.in) {
      v.in.style.fontFamily = fontStack(it.font || 'Inter');
      if (v.editor && !v.dirty && v.md !== (it.md || '')) { v.md = it.md || ''; v.loading = true; loadText(v.editor, v.md); v.loading = false; }
    }
  }
  /* A text is always just as big as its words, a note window can be as high as its note, a shape grows if its words don't
     fit. The words are laid out first, in a room that's wide enough (.cv-in), then measured, and the box goes around them:
     so the box can never make a line break. Measured once after a change, at size 1: scaling needs no measuring. */
  const px = (n) => Math.round(n * 100) / 100 + 'px';
  const loosen = (v) => { v.room = null; v.loose = true; draw(); };
  function settle() { // true: some boxes changed
    const boxes = new Map();
    for (const it of doc.items) {
      const v = views.get(it.id); if (!v.loose || !v.editor) continue;
      v.loose = false; v.room ||= roomOf(v, it);
      const box = v.room[1] && M.hug(it, v.room, [hold, typing?.hold].find((o) => o?.id === it.id)); if (box) boxes.set(it.id, box);
    }
    if (boxes.size) doc = M.place(doc, boxes);
    return !!boxes.size;
  }
  // what the words take up at size 1, the way their lines break right now → [width, height]
  const ruler = document.createRange();
  function roomOf(v, it) {
    const k = cam.z * (it.kind === 'shape' ? 1 : it.size || 1), box = v.in.getBoundingClientRect(), h = box.height / k; v.seen = [box.width / k, h];
    if (it.kind === 'note') return [0, h && Math.ceil(h - 0.05) + v.el.firstChild.offsetHeight];
    if (it.kind === 'shape') {
      if (!it.md && !v.dirty) return [0, 0]; if (typing?.v !== v) return [0, h + 20];
      // while you write: a small shape gets wide enough for its longest word (up to WORD), and is as high as the words are then
      const css = v.in.style, size = () => v.in.getBoundingClientRect(); css.width = 'min-content'; const need = Math.min(WORD, size().width / k);
      if (need <= box.width / k + 0.5) { css.width = ''; return [0, h + 20]; }
      css.width = need + 'px'; const high = size().height / k, edge = 2 * (+it.line || 0); css.width = '';
      return [Math.ceil((it.shape === 'ellipse' ? need / 0.74 : need + 24) + edge + 0.5), high + 20];
    }
    let right = v.editor.isEmpty ? box.left + Math.max(24 * k, box.width) : box.left; const put = (r) => { if (r.right > right) right = r.right; };
    for (const e of v.in.querySelectorAll('br,code,mark,pre,hr,table,.fold,.img-wrap:not(.placed),.placed .img-box')) for (const r of e.getClientRects()) put(r);
    const words = document.createTreeWalker(v.in, NodeFilter.SHOW_TEXT);
    while (words.nextNode()) {
      const n = words.currentNode; if (!n.data.trim()) continue;
      ruler.setStart(n, n.length - n.data.trimStart().length); ruler.setEnd(n, n.data.trimEnd().length); let last = null;
      // (spaces don't count, also not the one a line breaks at: that hangs over the end of the line, as a piece of its own)
      for (const r of ruler.getClientRects()) { if (!last || r.top !== last.top || r.left < last.right - 0.1 * k || /[\u0590-\u08ff]/.test(n.data)) put(r); last = r; }
    }
    return [(right - box.left) / k, h];
  }
  // pictures and fonts that come late, blocks that open: the words take another room than they did
  const grown = new ResizeObserver((all) => {
    for (const { target: el, borderBoxSize: [b] } of all) {
      const v = views.get(el.closest('.cv-item')?.dataset.id); if (!v?.editor) continue;
      if (!v.seen || Math.abs(v.seen[0] - b.inlineSize) > 0.1 || Math.abs(v.seen[1] - b.blockSize) > 0.1) loosen(v);
    }
  });
  const loosenAll = () => { for (const v of views.values()) if (v.in) loosen(v); };
  document.fonts.addEventListener('loadingdone', loosenAll);
  // typing past the edge: the note window scrolls, or the canvas moves along
  function follow() {
    if (!typing) return;
    const { v } = typing, { view } = v.editor, body = v.kind === 'note' && v.in.parentNode, off = (a, b, lo, hi) => (b - a > hi - lo ? (b < lo || a > hi ? a - lo : 0) : a < lo ? a - lo : b > hi ? b - hi : 0);
    let c = view.coordsAtPos(view.state.selection.head);
    if (body) {
      const r = body.getBoundingClientRect(), k = cam.z * (item(typing.id).size || 1), d = off(c.top, c.bottom, r.top + 10 * k, r.bottom - 14 * k);
      if (d) { body.scrollTop += d / k; c = view.coordsAtPos(view.state.selection.head); }
    }
    const dx = off(c.left, c.right, 40, root.clientWidth - 40), dy = off(c.top, c.bottom, 60, root.clientHeight - 90);
    if (dx || dy) look(cam.x - dx, cam.y - dy);
  }

  /* editors: made when an item comes near the window, a few per frame, so a big canvas opens at once */
  let wakeT = 0;
  function wakeEditors(max = 7) {
    const t0 = performance.now(), W = root.clientWidth, H = root.clientHeight, [x0, y0] = at(-200, -200), [x1, y1] = at(W + 200, H + 200);
    for (const it of doc.items) {
      const v = views.get(it.id); if (!v?.in || v.editor) continue;
      if (it.kind === 'shape' && !it.md) continue;
      if (max !== Infinity && (it.x > x1 || it.y > y1 || it.x + it.w < x0 || it.y + it.h < y0)) continue;
      if (performance.now() - t0 > max) { cancelAnimationFrame(wakeT); wakeT = requestAnimationFrame(() => name && wakeEditors()); return; }
      wake(v);
    }
  }
  function wake(v) {
    if (v.editor) return v.editor;
    const it = item(v.id), note = it.kind === 'note';
    if (note && !noteExists(it.note)) return null;
    v.md = note ? noteText(it.note) : it.md || ''; v.loading = true;
    v.editor = buildEditor({
      element: v.in, api, flash, noteExists, sketcher, editable: false, placeholder: it.kind === 'text' || note ? 'Write…' : '',
      key: (e) => popups.key(e) || (e.key === 'Escape' && (e.stopPropagation(), stopTyping(), true)) || bareKey(e),
      reveal: () => { chase = true; draw(); return true; },
      onUpdate: () => {
        if (v.loading) return;
        v.dirty = true; clearTimeout(saveT); saveT = setTimeout(save, 600);
        localizeImages(v.editor, api);
        if (typing?.v === v) popups.update();
      },
      onSelection: () => { if (typing?.v === v) popups.select(); },
    });
    v.editor.view.dom.setAttribute('spellcheck', spell());
    loadText(v.editor, v.md); v.loading = false;
    v.editor.on('transaction', () => loosen(v)); loosen(v); // (before the next picture on the screen, so a box never lags behind its words)
    return v.editor;
  }

  function showEdge(e, a, b) {
    let w = wires.get(e.id);
    if (!w) {
      const g = document.createElementNS(NS, 'g'); g.dataset.edge = e.id; g.innerHTML = '<path class="hit"/><path class="wire"/><path class="head"/>';
      edgesEl.append(g); w = { g, p: [...g.children] }; wires.set(e.id, w);
    }
    const on = sel.has(e.id); if (w.on !== on) { w.on = on; w.g.classList.toggle('picked', on); }
    if (w.e === e && w.a === a && w.b === b) return;
    const r = M.route(e, a, b); Object.assign(w, { e, a, b, r });
    const line = +e.line || 1.5;
    w.p[0].setAttribute('d', r.d); w.p[1].setAttribute('d', r.d); w.p[2].setAttribute('d', r.heads.join(''));
    w.g.style.opacity = +e.shade || 1; w.p[1].style.strokeWidth = w.p[2].style.strokeWidth = line; w.p[1].style.strokeDasharray = e.dash ? `${line * 3 + 2} ${line * 2.4 + 3}` : '';
    if (e.label && !w.label) { w.label = document.createElement('div'); w.label.className = 'cv-label'; w.label.dataset.edge = e.id; labelsEl.append(w.label); }
    if (w.label && !w.label.isContentEditable) { if (!e.label) { w.label.remove(); w.label = null; } else if (w.label.textContent !== e.label) w.label.textContent = e.label; }
    if (w.label) w.label.style.transform = `translate(${r.mid[0]}px,${r.mid[1]}px) translate(-50%,-50%)`;
  }

  /* what lies over the canvas at screen size: the selection, its handles, guides, the selection rectangle */
  const scr = (b) => [b[0] * cam.z + cam.x, b[1] * cam.z + cam.y, b[2] * cam.z + cam.x, b[3] * cam.z + cam.y];
  const div = (cls, x0, y0, x1, y1, more = '') => `<div class="${cls}" style="left:${x0.toFixed(1)}px;top:${y0.toFixed(1)}px;width:${(x1 - x0).toFixed(1)}px;height:${(y1 - y0).toFixed(1)}px"${more}></div>`;
  let overHtml = '';
  const selBox = () => M.bounds(picked(), pickedEdges());
  function paintOver() {
    const its = picked(), eds = pickedEdges(), one = its.length === 1 && !eds.length ? its[0] : null, busyNow = act && act.kind !== 'press', writing = typing && !bare(); let h = '';
    if (its.length) {
      const b = scr(M.bounds(its)), [x0, y0, x1, y1] = b;
      if (its.length > 1) for (const i of its) h += div('cv-one', ...scr(M.boxOf(i)));
      h += div('cv-sel' + (writing ? ' soft' : ''), ...b);
      if (!writing && (!busyNow || act.kind === 'resize')) {
        const hs = one && one.kind === 'text' ? ['e', 'w'] : one && ['image', 'ink'].includes(one.kind) || !one ? [] : ['n', 'e', 's', 'w'];
        const out = x1 - x0 < 30 ? 5 : 0; // (a single letter: beside it, so you can still grab the letter)
        for (const s of hs) h += s === 'n' || s === 's' ? div('cv-h ns', x0 + 6, (s === 'n' ? y0 : y1) - 5, x1 - 6, (s === 'n' ? y0 : y1) + 5, ` data-h="${s}"`) : div('cv-h ew', (s === 'w' ? x0 - out : x1 + out) - 5, y0 + 6, (s === 'w' ? x0 - out : x1 + out) + 5, y1 - 6, ` data-h="${s}"`);
        for (const s of ['nw', 'ne', 'se', 'sw']) { const x = s.includes('w') ? x0 : x1, y = s.includes('n') ? y0 : y1; h += div('cv-h dot ' + (s === 'nw' || s === 'se' ? 'nwse' : 'nesw'), x - 4, y - 4, x + 4, y + 4, ` data-h="${s}"`); }
      }
      if (one && !writing && !act && one.kind !== 'frame' && tool === 'select') for (const [s, x, y] of [['top', (x0 + x1) / 2, y0 - 20], ['right', x1 + 20, (y0 + y1) / 2], ['bottom', (x0 + x1) / 2, y1 + 20], ['left', x0 - 20, (y0 + y1) / 2]]) h += div('cv-link', x - 9, y - 9, x + 9, y + 9, ` data-link="${s}" title="Drag for an arrow · click for the next thought"`);
    }
    if (eds.length === 1 && !its.length) { const r = wires.get(eds[0].id)?.r; if (r) for (const [k, p] of [['from', r.a], ['to', r.b]]) { const [x, y] = scr([...p, ...p]); h += div('cv-h dot end', x - 5, y - 5, x + 5, y + 5, ` data-end="${k}"`); } }
    for (const g of guides) h += g.axis === 'x' ? div('cv-guide', g.at * cam.z + cam.x, g.from * cam.z + cam.y, g.at * cam.z + cam.x + 1, g.to * cam.z + cam.y) : div('cv-guide', g.from * cam.z + cam.x, g.at * cam.z + cam.y, g.to * cam.z + cam.x, g.at * cam.z + cam.y + 1);
    if (act?.rect) h += div('cv-marquee', ...scr(act.rect));
    if (h !== overHtml) { overHtml = h; over.innerHTML = h; }
    paintOpts(its, eds, writing);
  }

  /* ---------- the options next to what you picked ---------- */
  let optsHtml = '';
  function paintOpts(its, eds, writing) {
    const none = (!its.length && !eds.length) || writing || act || tool !== 'select';
    opts.classList.toggle('on', !none); if (none) return;
    const b = (o, k, title, on) => `<button data-o="${o}" title="${title}" class="${on ? 'on' : ''}">${ICON[k] ? icon(k) : k}</button>`, sep = '<span class="sep"></span>', parts = [];
    const all = [...its, ...eds], is = (k) => all.every((i) => i.kind === k), same = (f) => (new Set(all.map(f)).size === 1 ? f(all[0]) : undefined);
    const shades = () => { const s = same((i) => +i.shade || 1); return SHADES.map((v, i) => b(`shade:${v}`, `<i class="shade" style="opacity:${v}"></i>`, ['White', 'Grey', 'Dark grey'][i], s === v)).join(''); };
    if (its.length && !eds.length && its.every((i) => i.kind === 'text' || i.kind === 'note')) { const s = same((i) => Math.round((i.size || 1) * 1000) / 1000); parts.push(TEXT_SIZES.map(([n, v]) => b(`size:${v}`, n, `Text size ${n}`, s === v)).join('')); if (is('text')) parts.push(shades()); }
    if (its.length && !eds.length && is('shape')) {
      const f = same((i) => i.fill), l = same((i) => +i.line || 0), d = same((i) => !!i.dash);
      parts.push(['none', 'soft', 'white'].map((v, i) => b(`fill:${v}`, v, ['No fill', 'Soft fill', 'White'][i], f === v)).join(''), b('line:0', 'line0', 'No outline', l === 0) + b('line:1.5', 'thin', 'Thin outline', l === 1.5) + b('line:3', 'thick', 'Thick outline', l === 3) + b(`dash:${d ? '' : 1}`, 'dash', 'Dashed', d), shades());
    }
    if (eds.length && !its.length) {
      const c = same((e) => !!e.curve), l = same((e) => +e.line || 1.5), d = same((e) => !!e.dash), hd = same((e) => e.head);
      parts.push(b(`curve:${c ? '' : 1}`, c ? 'curve' : 'straight', c ? 'Curved (click: straight)' : 'Straight (click: curved)') + b(`head:${{ none: 'end', end: 'both', both: 'none' }[hd] || 'end'}`, { none: 'nohead', both: 'both' }[hd] || 'heads', 'Arrowheads: one, two, none'), b('line:1.5', 'thin', 'Thin', l === 1.5) + b('line:3', 'thick', 'Thick', l === 3) + b(`dash:${d ? '' : 1}`, 'dash', 'Dashed', d), shades());
    }
    if (its.length > 1) {
      parts.push(['left', 'center', 'right', 'top', 'middle', 'bottom'].map((a, i) => b(`align:${a}`, a, `Align ${['left (Alt+A)', 'centres (Alt+H)', 'right (Alt+D)', 'top (Alt+W)', 'middles (Alt+V)', 'bottom (Alt+S)'][i]}`)).join('') + (its.length > 2 ? b('spread:x', 'spreadx', 'Same gaps, side by side') + b('spread:y', 'spready', 'Same gaps, top to bottom') : ''), b('frame', 'frame', 'Put a frame around them'));
    }
    if (its.length) parts.push(b('back', 'back', 'To the back ([)') + b('front', 'front', 'To the front (])'));
    const html = parts.join(sep); if (html !== optsHtml) { optsHtml = html; opts.innerHTML = html; }
    const [x0, y0, x1, y1] = scr(eds.length && !its.length ? edgeBox(eds) : selBox()), w = opts.offsetWidth, hh = opts.offsetHeight, up = y0 - hh - 34, name = its.some((i) => i.kind === 'frame') ? 18 : 0;
    const top = up - name > 44 ? up - name : y1 + 34 + hh < root.clientHeight - 80 ? y1 + 34 : Math.max(50, Math.min(root.clientHeight - hh - 90, y0 + 14));
    opts.style.transform = `translate(${Math.round(Math.max(12, Math.min(root.clientWidth - w - 12, (x0 + x1) / 2 - w / 2)))}px,${Math.round(top)}px)`;
  }
  const edgeBox = (eds) => { const p = eds.flatMap((e) => { const r = wires.get(e.id)?.r; return r ? [r.a, r.b, r.mid] : []; }); return p.length ? [Math.min(...p.map((a) => a[0])), Math.min(...p.map((a) => a[1])), Math.max(...p.map((a) => a[0])), Math.max(...p.map((a) => a[1]))] : [0, 0, 0, 0]; };
  function option(o) {
    const [k, v] = o.split(':'), its = picked();
    if (k === 'align') return edit(M.place(doc, M.align(its, v)));
    if (k === 'spread') return edit(M.place(doc, M.spread(its, v)));
    if (k === 'size') return edit(M.place(doc, new Map(its.map((i) => [i.id, M.scaled(i, +v / (i.size || 1))]))));
    if (k === 'front' || k === 'back') return edit(M.toEnd(doc, sel, k === 'front'));
    if (k === 'frame') return frameAround();
    const val = k === 'dash' || k === 'curve' ? !!v : k === 'fill' || k === 'head' ? v : +v; let next = doc;
    for (const id of sel) next = M.patch(next, id, { [k]: val });
    edit(next);
  }
  function frameAround() {
    const b = M.bounds(picked()); if (!b) return;
    const f = { id: M.newId(), kind: 'frame', x: b[0] - 32, y: b[1] - 32, w: b[2] - b[0] + 64, h: b[3] - b[1] + 64, label: frameName() };
    edit({ ...doc, items: [f, ...doc.items] }, [f.id]); nameFrame(f.id);
  }
  const frameName = () => `Frame ${doc.items.filter((i) => i.kind === 'frame').length + 1}`;

  /* ---------- writing ---------- */
  function type(id, { x, y, all, before = doc, isNew = false, made = false } = {}) {
    stopTyping();
    const v = views.get(id) || (paint(), views.get(id)), it = item(id); if (!v?.in || !wake(v)) return;
    setTool('select'); sel = new Set([id]);
    typing = { id, v, before, isNew, made };
    v.el.classList.add('typing'); v.editor.setEditable(true, false);
    setTyping(v.editor, it.kind === 'note' ? noteFont(it.note, v.in) : { id: 'canvas:' + name, el: v.in, label: 'Whole text', get: () => item(id)?.font, set: (f) => { doc = M.patch(doc, id, { font: f || undefined }); changed(); } });
    const { view } = v.editor, p = x !== undefined && view.posAtCoords({ left: x, top: y });
    if (all) v.editor.commands.selectAll(); else if (p) v.editor.commands.setTextSelection(p.pos); else v.editor.commands.setTextSelection(v.editor.state.doc.content.size - 1);
    view.dom.focus({ preventScroll: true }); view.focus(); v.editor.view.dispatch(v.editor.state.tr);
    draw();
  }
  // a shape you just drew has the cursor in it. Until you write something it's still a shape like any other: with its
  // handles and options around it, and these keys mean the shape, not the words that aren't there
  const bare = () => !!typing?.made && !typing.v.dirty && typing.v.editor.isEmpty && !typing.v.editor.can().undo();
  function bareKey(e) {
    const k = e.key.toLowerCase(), ctrl = e.ctrlKey && !e.altKey && !e.shiftKey; if (!bare()) return false;
    if (k === 'enter') return true; // (you are writing in it already)
    if (ctrl && 'cx'.includes(k)) { stopTyping(); return false; } // (the copying itself comes right after)
    const run = ctrl ? { z: () => step(hist, future), d: duplicate }[k] : k === 'delete' || k === 'backspace' ? del : null; if (!run) return false;
    e.stopPropagation(); stopTyping(); run(); return true;
  }
  function stopTyping() {
    if (!typing) return;
    sketcher.finish();
    const { id, v, before, isNew } = typing; typing = null;
    popups.hide(); pull(); setTyping(null);
    v.el.classList.remove('typing'); v.editor.setEditable(false, false); v.editor.view.dom.blur(); getSelection()?.removeAllRanges();
    const it = item(id); if (!it) return draw();
    if (it.kind === 'text' && !(it.md || '').trim()) { // nothing written: as if it never was, or deleted if it had words before
      if (isNew) { doc = before; sel.delete(id); return changed(); }
      doc = M.remove(doc, new Set([id])); sel.delete(id); return commit(before);
    }
    const was = before.items.find((i) => i.id === id);
    if (it.kind !== 'note' && (isNew || was?.md !== it.md || was?.font !== it.font)) commit(before); else changed();
  }
  function newText(x, y, { w, before = doc, link, side } = {}) {
    const it = { id: M.newId(), kind: 'text', x, y, w: 60, h: 30, size: 1, md: '', ...(w ? { wrap: Math.round(w) } : {}) };
    if (!w && !link) it.y -= 15; // the line you write sits where you clicked
    if (side === 'left') it.x -= 60; if (side === 'left' || side === 'right') it.y -= 15; if (side === 'top') it.y -= 30; if (side === 'top' || side === 'bottom') it.x -= 30;
    doc = M.add(doc, { items: [it], edges: link ? [{ id: M.newId(), from: { id: link }, to: { id: it.id }, curve: true, line: 1.5, head: 'end' }] : [] });
    type(it.id, { before, isNew: true });
    if (side === 'left' || side === 'top') typing.hold = holdOf(it, side === 'left' ? 'w' : 'n'); // it grows away from its arrow
  }
  // a name (frame) or a label (arrow), typed in place
  function typeLabel(el, value, done) {
    el.contentEditable = 'plaintext-only'; el.textContent = value; el.focus(); getSelection().selectAllChildren(el);
    const stop = (keep) => { el.onblur = el.onkeydown = null; const t = el.textContent.replace(/\s+/g, ' ').trim(); el.contentEditable = 'false'; el.removeAttribute('contenteditable'); getSelection().removeAllRanges(); el.blur(); done(keep ? t : value); };
    el.onblur = () => stop(true); el.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); stop(e.key === 'Enter'); } };
  }
  function nameFrame(id) { paint(); const el = views.get(id)?.el.firstChild; if (el) typeLabel(el, item(id).label || '', (t) => { el.textContent = t || 'Frame'; if (item(id) && t !== item(id).label) edit(M.patch(doc, id, { label: t })); }); }
  function nameEdge(id) {
    const w = wires.get(id); if (!w) return;
    if (!w.label) { w.label = document.createElement('div'); w.label.className = 'cv-label'; w.label.dataset.edge = id; labelsEl.append(w.label); w.label.style.transform = `translate(${w.r.mid[0]}px,${w.r.mid[1]}px) translate(-50%,-50%)`; }
    const el = w.label; typeLabel(el, edge(id).label || '', (t) => { if (!edge(id)) return; if (t !== (edge(id).label || '')) edit(M.patch(doc, id, { label: t || undefined })); else if (!t) { el.remove(); w.label = null; } });
  }

  /* ---------- the mouse ---------- */
  const SNAP = 6, near = () => 9 / cam.z;
  const others = (ids) => { const [x0, y0] = at(0, 0), [x1, y1] = at(root.clientWidth, root.clientHeight); return doc.items.filter((i) => !ids.has(i.id) && i.x < x1 && i.y < y1 && i.x + i.w > x0 && i.y + i.h > y0).map(M.boxOf); };
  const cursor = () => { root.dataset.tool = act?.kind === 'pan' ? 'grabbing' : space ? 'hand' : tool; };
  function setTool(t) {
    if (t === 'image') { file.value = ''; file.click(); return; }
    if (t === 'note') { stopTyping(); pickNote((n) => addNote(n)); return; }
    if (tool === 'pen' && t !== 'pen' && t !== 'eraser') penInto = null;
    if (t !== 'select') { stopTyping(); if (t !== 'hand') sel = new Set(); }
    tool = t; cursor(); draw();
    bar.querySelectorAll('[data-t]').forEach((b) => b.classList.toggle('on', b.dataset.t === (t === 'line' ? 'arrow' : t)));
    bar.classList.toggle('pens', t === 'pen' || t === 'eraser');
  }
  function setPen(i) { penSize = i; bar.querySelectorAll('[data-pen]').forEach((b) => b.classList.toggle('on', +b.dataset.pen === i)); if (tool !== 'pen') setTool('pen'); }

  root.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.cv-ui') || sketcher.active) return;
    if (e.target.closest('[contenteditable="plaintext-only"]')) return; // a name you're typing
    const mine = typing && e.button !== 1 && typing.v.el.contains(e.target) && !e.target.closest('.cv-note-head'), again = mine && e.button === 0 && bare() && typing.id;
    if (mine && !again) return; // you're in that text
    if (document.activeElement !== document.body && root.contains(document.activeElement)) document.activeElement.blur();
    stopTyping(); glide = null; clearTimeout(linkT);
    const [x, y] = at(e.clientX, e.clientY), base = doc, p = { sx: e.clientX, sy: e.clientY, x, y, base };
    if (e.button === 1 || (e.button === 0 && (space || tool === 'hand'))) act = { ...p, kind: 'pan', cam: { ...cam }, move: (ev) => look(cam.x + ev.clientX - act.sx, cam.y + ev.clientY - act.sy) || Object.assign(act, { sx: ev.clientX, sy: ev.clientY }) };
    else if (e.button !== 0) return;
    else if (tool === 'pen') penDown(p);
    else if (tool === 'eraser') act = { ...p, kind: 'erase', move: (ev) => { const [a, b] = at(ev.clientX, ev.clientY); doc = M.eraseAt(doc, a, b, 9 / cam.z); }, up: () => commit(base) };
    else if (tool === 'arrow' || tool === 'line') { const from = M.itemAt(doc, x, y, { r: near() }); arrowFrom(p, from ? { id: from } : { x, y }, tool === 'arrow' ? 'end' : 'none', tool === 'arrow'); }
    else if (['rect', 'ellipse', 'frame', 'text'].includes(tool)) boxDown(p, tool);
    else selectDown(e, p);
    if (again && act?.kind === 'press') { const { up } = act; act.up = (ev) => { up(ev); if (!ev.shiftKey) type(again, { made: true }); }; } // a new shape: drag it like any other, or click and write
    if (!act) return;
    root.setPointerCapture(e.pointerId); act.pointer = e.pointerId; if (act.kind === 'erase') act.move(e); cursor(); draw();
  });
  // (PointerEvents don't stop the browser from moving the focus or selecting text; this does)
  root.addEventListener('mousedown', (e) => { if (!e.target.closest('.cv-ui, [contenteditable="plaintext-only"], .sk-space') && !(typing && typing.v.el.contains(e.target))) e.preventDefault(); });
  root.addEventListener('pointermove', (e) => { mouse = { x: e.clientX, y: e.clientY }; if (act && e.pointerId === act.pointer) { act.move?.(e); draw(); } });
  const lift = (e, cancel) => { if (!act || e.pointerId !== act.pointer) return; if (hold && raf) paint(); const a = act; act = hold = null; guides = []; target = null; if (cancel) doc = a.base; else a.up?.(e); cursor(); draw(); };
  root.addEventListener('pointerup', (e) => lift(e)); root.addEventListener('pointercancel', (e) => lift(e, true));
  function drop() { if (act) { try { root.releasePointerCapture(act.pointer); } catch {} lift({ pointerId: act.pointer }, true); penEl.innerHTML = ''; } } // Esc in the middle of something: back to how it was

  function selectDown(e, p) {
    const h = e.target.dataset;
    if (h.h) return resizeDown(p, h.h);
    if (h.link) return linkDown(p, h.link);
    if (h.end) return endDown(p, h.end);
    if (e.target.closest('.cv-note-open')) { const n = item(e.target.closest('.cv-item').dataset.id)?.note; if (n) openNote(n); return; }
    const id = e.target.closest('.cv-frame-name')?.parentNode.dataset.id || M.itemAt(doc, p.x, p.y, { r: near(), sel }) || e.target.closest('[data-edge]')?.dataset.edge || M.frameEdgeAt(doc, p.x, p.y, 6 / cam.z);
    if (!id) { // empty space: a selection rectangle
      const was = e.shiftKey ? new Set(sel) : new Set(); sel = was;
      act = { ...p, kind: 'marquee', move: (ev) => { const [a, b] = at(ev.clientX, ev.clientY), r = [Math.min(p.x, a), Math.min(p.y, b), Math.max(p.x, a), Math.max(p.y, b)]; act.rect = r; sel = new Set([...was, ...M.inside(doc, r)]); } };
      return;
    }
    const had = sel.has(id);
    if (e.shiftKey) { sel = new Set(sel); had ? sel.delete(id) : sel.add(id); if (had) return draw(); } else if (!had) sel = new Set([id]);
    const link = e.target.closest('.wikilink')?.dataset.name;
    act = { ...p, kind: 'press', move: (ev) => { if (Math.hypot(ev.clientX - p.sx, ev.clientY - p.sy) < 3) return; dragItems(p, ev.altKey); act.move(ev); },
      up: () => { if (e.shiftKey) return; if (had && sel.size > 1) sel = new Set([id]); if (link && (had || e.ctrlKey)) linkT = setTimeout(() => openNote(link), 260); } }; // (a double-click means: write)
  }
  function dragItems(p, copy) {
    let base = doc;
    if (copy) { const part = M.clone(M.pick(doc, M.withContents(doc, sel)), 0, 0); sel = new Set([...part.items, ...part.edges].map((o) => o.id)); base = M.add(doc, part); }
    const ids = M.withContents(base, sel), mine = base.items.filter((i) => sel.has(i.id)), b = M.bounds(mine, base.edges.filter((e) => sel.has(e.id))), rest = others(ids), pointer = act.pointer;
    act = { ...p, base: p.base, from: base, kind: 'move', pointer, move: (ev) => {
      let dx = (ev.clientX - p.sx) / cam.z, dy = (ev.clientY - p.sy) / cam.z; guides = [];
      if (ev.shiftKey) Math.abs(dx) > Math.abs(dy) ? dy = 0 : dx = 0;
      if (b && !ev.ctrlKey) { const s = M.snapMove([b[0] + dx, b[1] + dy, b[2] + dx, b[3] + dy], rest, SNAP / cam.z); if (!ev.shiftKey || dx) dx += s.dx; if (!ev.shiftKey || dy) dy += s.dy; guides = ev.shiftKey ? [] : s.guides; }
      doc = M.move(base, ids, dx, dy);
    }, up: () => commit(p.base) };
  }
  function resizeDown(p, h) {
    const its = picked(), b0 = M.bounds(its), one = its.length === 1 ? its[0] : null, rest = others(sel), text = one?.kind === 'text', words = text || one?.kind === 'note', s = one?.size || 1;
    const side = h.length === 1, keep = !one || words || ['image', 'ink'].includes(one.kind), small = Math.min(1, SMALLEST / s), min = words && !side ? [one.w * small, one.h * small] : text ? [12 * s, 1] : words ? [180 * s, 90 * s] : [12, 12];
    let pulled = false; if (one) hold = holdOf(one, h);
    act = { ...p, kind: 'resize', move: (ev) => {
      if (!pulled && Math.hypot(ev.clientX - p.sx, ev.clientY - p.sy) < 3) return; pulled = true; // (a double-click isn't a pull)
      const dx = (ev.clientX - p.sx) / cam.z, dy = (ev.clientY - p.sy) / cam.z; guides = [];
      const snap = ev.ctrlKey || (keep && !side) || ev.shiftKey || text ? undefined : (axis, v) => { const s = M.snapTo(b0, [v], axis, rest, SNAP / cam.z); guides.push(...s.guides); return v + s.d; };
      const b = M.resize(b0, h, dx, dy, { ratio: (keep || ev.shiftKey) && !side, minW: min[0], minH: min[1], ...(words ? { most: Math.max(1, BIGGEST / s) } : {}), ...(snap ? { snap } : {}) }), box = { x: b[0], y: b[1], w: b[2] - b[0], h: b[3] - b[1] };
      if (text && side) doc = M.patch(p.base, one.id, { wrap: Math.round((box.w / s) * 10) / 10 }); // where its lines break; the box goes around them
      else if (one && (side || !words)) doc = M.place(p.base, new Map([[one.id, { ...box, ...('ns'.includes(h) && words ? { fit: undefined } : {}) }]]));
      else doc = M.place(p.base, M.fitInto(its, b0, b));
    }, up: () => {
      if (text && side && pulled) { dropWrap(one.id); const now = item(one.id); if (now.wrap === one.wrap && now.w === one.w) doc = p.base; } // (pulled, but no line breaks any differently: nothing to undo)
      if (pulled) commit(p.base);
    } };
  }
  const holdOf = (it, h) => ({ id: it.id, ...(h.includes('w') ? { x: it.x + it.w } : {}), ...(h.includes('n') ? { y: it.y + it.h } : {}) }); // the opposite side stays where it is
  // a wrap that breaks no line has nothing to say: without it, what you write next has the usual room again
  function dropWrap(id) {
    const v = views.get(id), it = item(id), was = v?.room; if (!was || !it.wrap) return;
    v.in.style.removeProperty('--wrap'); const free = roomOf(v, it);
    if (was.every((n, i) => Math.abs(n - free[i]) < 0.05)) doc = M.patch(doc, id, { wrap: undefined }); else v.in.style.setProperty('--wrap', it.wrap + 'px');
  }
  // double-click on a side of a text: as wide as its words again · on the top or bottom of a note window: as high as the note
  function letGo(it, h) {
    const before = doc; hold = holdOf(it, h);
    doc = M.patch(doc, it.id, it.kind === 'text' ? { wrap: undefined } : { fit: true }); paint(); hold = null;
    commit(before);
  }
  function boxDown(p, kind) {
    const id = M.newId(), make = (x, y, w, h) => (kind === 'frame' ? { id, kind, x, y, w, h, label: frameName() } : { id, kind: 'shape', shape: kind, fill: 'none', line: 1.5, md: '', x, y, w, h });
    const box = (ev) => { let [a, b] = at(ev.clientX, ev.clientY); if (ev.shiftKey) { const s = Math.max(Math.abs(a - p.x), Math.abs(b - p.y)); a = p.x + Math.sign(a - p.x || 1) * s; b = p.y + Math.sign(b - p.y || 1) * s; } return [Math.min(p.x, a), Math.min(p.y, b), Math.abs(a - p.x), Math.abs(b - p.y)]; };
    const put = (it) => (kind === 'frame' ? { ...p.base, items: [it, ...p.base.items] } : M.add(p.base, { items: [it] })), far = (ev) => Math.hypot(ev.clientX - p.sx, ev.clientY - p.sy) > 5;
    act = { ...p, kind: 'make', move: (ev) => { const [x, y, w, h] = box(ev); if (!far(ev)) return; if (kind === 'text') act.rect = [x, y, x + w, y + h]; else doc = put(make(x, y, w, h)); },
      up: (ev) => {
        const [x, y, w, h] = box(ev), big = far(ev); setTool('select');
        if (kind === 'text') { doc = p.base; return newText(big ? x : p.x, big ? y : p.y, { w: big ? Math.max(40, w) : 0, before: p.base }); }
        const [dw, dh] = kind === 'frame' ? [560, 380] : kind === 'ellipse' ? [130, 130] : [170, 110];
        doc = big ? put(make(x, y, Math.max(12, w), Math.max(12, h))) : put(make(p.x - dw / 2, p.y - dh / 2, dw, dh)); sel = new Set([id]); commit(p.base);
        if (kind === 'frame') nameFrame(id); else type(id, { made: true });
      } };
  }
  /* arrows */
  const landing = (ev, not) => { const [x, y] = at(ev.clientX, ev.clientY), id = M.itemAt(doc, x, y, { r: near(), not: new Set(not ? [not] : []) }); target = id; return id ? { id } : { x, y }; };
  function arrowFrom(p, from, head, curve, onEmpty) {
    const id = M.newId(), e = { id, from, head, line: 1.5, ...(curve ? { curve } : {}) };
    act = { ...p, kind: 'arrow', move: (ev) => {
      if (Math.hypot(ev.clientX - p.sx, ev.clientY - p.sy) < 5) { doc = p.base; return; }
      let to = landing(ev, from.id); if (ev.shiftKey && !to.id && !from.id) { const a = Math.round(Math.atan2(to.y - from.y, to.x - from.x) / (Math.PI / 12)) * (Math.PI / 12), l = Math.hypot(to.x - from.x, to.y - from.y); to = { x: from.x + Math.cos(a) * l, y: from.y + Math.sin(a) * l }; }
      doc = M.add(p.base, { edges: [{ ...e, to }] });
    }, up: (ev) => {
      const made = edge(id); if (!made) return onEmpty?.(null);
      if (!made.to.id && onEmpty) { doc = p.base; return onEmpty(made.to); }
      setTool('select'); sel = new Set([id]); commit(p.base);
    } };
  }
  // the dots around what you picked: drag one to something for an arrow; drop it on empty space (or just click it) and write what comes next
  function linkDown(p, side) {
    const id = [...sel][0], it = item(id);
    arrowFrom(p, { id }, 'end', true, (to) => {
      if (to) { const [a] = M.sidesOf(it, to); return newText(to.x, to.y, { before: p.base, link: id, side: a }); }
      const gap = 90, [x, y] = { right: [it.x + it.w + gap, it.y + it.h / 2], left: [it.x - gap, it.y + it.h / 2], top: [it.x + it.w / 2, it.y - gap], bottom: [it.x + it.w / 2, it.y + it.h + gap] }[side];
      newText(x, y, { before: p.base, link: id, side });
    });
  }
  function endDown(p, which) {
    const e = pickedEdges()[0], rest = e[which === 'to' ? 'from' : 'to'];
    act = { ...p, kind: 'arrow', move: (ev) => { doc = M.patch(p.base, e.id, { [which]: landing(ev, rest.id) }); }, up: () => commit(p.base) };
  }
  /* the pen: strokes near each other, drawn in one go, become one drawing */
  function penDown(p) {
    const w = SIZES[penSize] / cam.z, pts = [[p.x, p.y]], el = document.createElementNS(NS, 'path');
    el.setAttribute('stroke-width', w); el.setAttribute('d', pathD(pts)); penEl.append(el);
    act = { ...p, kind: 'pen', move: (ev) => {
      for (const c of ev.getCoalescedEvents?.().length ? ev.getCoalescedEvents() : [ev]) { const [x, y] = at(c.clientX, c.clientY), l = pts[pts.length - 1]; if (Math.hypot(x - l[0], y - l[1]) * cam.z >= 1.5) pts.push([Math.round(x * 100) / 100, Math.round(y * 100) / 100]); }
      el.setAttribute('d', pathD(pts));
    }, up: () => {
      const into = penInto && item(penInto), s = { w, pts }, one = M.inkItem([s]), far = into && (one.x > into.x + into.w + 60 / cam.z || one.y > into.y + into.h + 60 / cam.z || one.x + one.w < into.x - 60 / cam.z || one.y + one.h < into.y - 60 / cam.z);
      if (into && !far) doc = { ...doc, items: doc.items.map((i) => (i === into ? M.inkItem([...M.inkStrokes(i), s], i.id) : i)) };
      else { doc = M.add(doc, { items: [one] }); penInto = one.id; }
      commit(p.base); paint(); el.remove();
    } };
  }

  root.addEventListener('dblclick', (e) => {
    const t = document.elementFromPoint(e.clientX, e.clientY) || e.target; // (the event itself goes to whoever held the pointer)
    if (t.closest('.cv-ui, .sk-space, [contenteditable="plaintext-only"]') || typing?.v.el.contains(t) || tool !== 'select' || e.shiftKey) return;
    if (t.dataset.link || t.dataset.end) return;
    clearTimeout(linkT);
    const h = t.dataset.h, one = h && sel.size === 1 && item([...sel][0]);
    if (one) return h.length === 1 && (one.kind === 'text' ? one.wrap : one.kind === 'note' && 'ns'.includes(h) && !one.fit) ? letGo(one, h) : enter(one.id, e.clientX, e.clientY);
    const [x, y] = at(e.clientX, e.clientY), label = t.closest('.cv-frame-name'); if (label) return nameFrame(label.parentNode.dataset.id);
    const id = M.itemAt(doc, x, y, { r: near(), sel }); if (id) return enter(id, e.clientX, e.clientY);
    const eg = t.closest('[data-edge]'); if (eg) return nameEdge(eg.dataset.edge);
    newText(x, y);
  });
  function enter(id, x, y) { // double-click or Enter: write in it, or go on drawing
    const it = item(id); if (!it) return edge(id) && nameEdge(id);
    if (it.kind === 'ink') { setTool('pen'); penInto = id; } else if (it.kind === 'frame') nameFrame(id); else if (it.kind !== 'image') type(id, { x, y });
  }

  root.addEventListener('wheel', (e) => {
    e.stopPropagation(); if (e.target.closest('.cv-bar')) return;
    const unit = e.deltaMode === 1 ? 32 : 1, dy = e.deltaY * unit, dx = e.deltaX * unit;
    if (e.ctrlKey) { e.preventDefault(); const z = clampZ((glide?.z || cam.z) * Math.exp(-Math.max(-160, Math.min(160, dy)) * (Math.abs(dy) < 40 ? 0.01 : 0.0022))); glide = { dx: 0, dy: 0, ...glide, z, x: e.clientX, y: e.clientY }; return go(); }
    const body = e.target.closest('.cv-note-body'), own = body && (body.closest('.picked') || body.closest('.typing')); // a picked note window scrolls itself
    if (own && !e.shiftKey && body.scrollHeight > body.clientHeight + 1) { const k = cam.z * (item(body.closest('.cv-item').dataset.id).size || 1); if (!typing || k > 1) { e.preventDefault(); body.scrollTop += dy / Math.max(1, k); } return; } // (a big one doesn't rush past)
    e.preventDefault();
    const [mx, my] = e.shiftKey && !dx ? [dy, 0] : [dx, dy];
    if (Math.abs(mx) + Math.abs(my) < 40 && !glide) return look(cam.x - mx, cam.y - my);
    glide = { dx: 0, dy: 0, z: 0, ...glide }; glide.dx -= mx; glide.dy -= my; go();
  }, { passive: false });

  bar.addEventListener('mousedown', (e) => e.preventDefault()); opts.addEventListener('mousedown', (e) => e.preventDefault());
  bar.addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.pen) setPen(+b.dataset.pen); else setTool(b.dataset.t === tool ? 'select' : b.dataset.t); });
  opts.addEventListener('click', (e) => { const b = e.target.closest('[data-o]'); if (!b) return; const id = bare() && typing.id; stopTyping(); option(b.dataset.o); if (id && item(id)) type(id, { made: true }); });

  root.addEventListener('contextmenu', (e) => {
    if (e.target.closest('.cv-ui')) return; if (typing && typing.v.el.contains(e.target)) return editorMenu(e);
    e.preventDefault(); stopTyping(); if (tool !== 'select') setTool('select');
    const [x, y] = at(e.clientX, e.clientY), id = e.target.closest('.cv-frame-name')?.parentNode.dataset.id || M.itemAt(doc, x, y, { r: near(), sel }) || e.target.closest('[data-edge]')?.dataset.edge || M.frameEdgeAt(doc, x, y, 6 / cam.z);
    if (id && !sel.has(id)) sel = new Set([id]); if (!id) sel = new Set(); draw();
    const it = id && sel.size === 1 ? item(id) : null, all = (label, run) => ({ label, run });
    if (!id) return showMenu(e.clientX, e.clientY, 'Canvas', [all('Write here', () => newText(x, y)), all('One of your notes…', () => pickNote((n) => addNote(n, x, y))), all('Picture…', () => setTool('image')), all('Paste', () => pasteMenu(x, y)), all('Show everything', () => fit()), all('Export as PDF', () => exportPdf())]);
    showMenu(e.clientX, e.clientY, it ? { text: 'Text', shape: 'Shape', note: it.note, image: 'Picture', ink: 'Drawing', frame: it.label || 'Frame' }[it.kind] : sel.size > 1 ? `${sel.size} things` : 'Arrow', [
      ...(it?.kind === 'note' ? [all('Open this note', () => openNote(it.note))] : []), ...(it && it.kind !== 'image' ? [all({ ink: 'Draw more', frame: 'Rename' }[it.kind] || 'Write in it', () => enter(id))] : []),
      ...(!it && sel.size === 1 ? [all('Write on it', () => nameEdge(id))] : []), ...(it && ['image', 'ink'].includes(it.kind) ? [all('Copy as a picture', () => copyPicture(it))] : []),
      all('Duplicate', () => duplicate()), ...(picked().length > 1 ? [all('Put a frame around them', frameAround)] : []), ...(picked().length ? [all('To the front', () => option('front')), all('To the back', () => option('back'))] : []), all('Delete', del)]);
  });

  /* ---------- bringing things in ---------- */
  function addNote(n, x, y) {
    if (x === undefined) [x, y] = mid(); const w = 420, id = M.newId(), before = doc;
    doc = M.add(doc, { items: [{ id, kind: 'note', note: n, x: x - w / 2, y, w, h: 120, fit: true }] }); sel = new Set([id]); paint(); wake(views.get(id)); paint(); // (now it's as high as the note)
    doc = M.patch(doc, id, { y: y - item(id).h / 2 }); commit(before); setTool('select');
  }
  // a thought from Catch, beside what you were looking at
  function addText(text) { const { doc: next, id } = onCanvas(doc, text, mid()); drop(); edit(next, [id]); paint(); }
  async function addImages(files, x, y) {
    if (x === undefined) [x, y] = mid(); const n = name, made = [];
    for (const f of [...files].filter((f) => f.type.startsWith('image/'))) made.push(await imageItem(await api.saveImage(new Uint8Array(await f.arrayBuffer()), f.type), x + made.length * 28, y + made.length * 28));
    const items = made.filter(Boolean); if (items.length && name === n) { edit(M.add(doc, { items }), items.map((i) => i.id)); setTool('select'); } return items.length;
  }
  async function imageItem(src, x, y) {
    if (!src) return null; const img = new Image(); img.src = api.imageUrl(src); await img.decode().catch(() => {});
    const nw = img.naturalWidth || 320, nh = img.naturalHeight || 240, k = Math.min(1, 460 / nw, 460 / nh), w = nw * k, h = nh * k;
    return { id: M.newId(), kind: 'image', src, x: x - w / 2, y: y - h / 2, w, h };
  }
  file.addEventListener('change', () => addImages(file.files).catch(() => flash('Couldn’t add that picture')));
  root.addEventListener('dragover', (e) => { if (!(typing && typing.v.el.contains(e.target))) { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'; } });
  root.addEventListener('drop', (e) => {
    if (typing && typing.v.el.contains(e.target)) return;
    e.preventDefault(); const [x, y] = at(e.clientX, e.clientY);
    if (e.dataTransfer?.files.length) addImages(e.dataTransfer.files, x, y).then((n) => { if (!n) flash('Only pictures can be dropped here'); }).catch(() => flash('Couldn’t add that picture'));
  });

  /* ---------- copy, paste, delete ---------- */
  const mineToHandle = () => name && !typing && !busy() && !isInput();
  const isInput = () => { const a = document.activeElement; return !!a && a !== document.body && (a.isContentEditable || /^(INPUT|TEXTAREA)$/.test(a.tagName)); };
  let held = null; // what was copied last, for "Paste" in the menu
  function copy(e) {
    if (!mineToHandle() || !sel.size) return false;
    e.preventDefault(); const part = M.pick(doc, M.withContents(doc, sel)); held = JSON.stringify(part);
    e.clipboardData.setData(PIC, held); e.clipboardData.setData('text/plain', part.items.map((i) => i.md || (i.note && `[[${i.note}]]`) || i.label || '').filter(Boolean).join('\n\n') || 'wrayt canvas'); return true;
  }
  addEventListener('copy', copy); addEventListener('cut', (e) => { if (copy(e)) del(); });
  function pastePart(json, x, y) {
    let part; try { part = JSON.parse(json); } catch { return; } const b = M.bounds(part.items || [], part.edges || []); if (!b) return;
    const now = M.clone(part, x - (b[0] + b[2]) / 2, y - (b[1] + b[3]) / 2); edit(M.add(doc, now), [...now.items, ...now.edges].map((o) => o.id)); setTool('select');
  }
  const here = () => (mouse.x > 0 && mouse.y > 0 && mouse.x < root.clientWidth && mouse.y < root.clientHeight ? at(mouse.x, mouse.y) : mid());
  addEventListener('paste', (e) => {
    if (!mineToHandle()) return; e.preventDefault(); const dt = e.clipboardData, [x, y] = here();
    if (dt.getData(PIC)) return pastePart(dt.getData(PIC), x, y);
    if ([...dt.files].some((f) => f.type.startsWith('image/'))) return addImages(dt.files, x, y).catch(() => flash('Couldn’t paste that picture'));
    const text = dt.getData('text/plain'), html = dt.getData('text/html'), src = (html.match(/<img[^>]+src=["'](https?:[^"']+)["']/i) || [])[1];
    if (!text.trim()) return void (async () => { const rel = (await api.readClipImage().catch(() => null)) || (src && (await api.fetchImage(src).catch(() => null))), it = await imageItem(rel, x, y); if (it) edit(M.add(doc, { items: [it] }), [it.id]); else flash('Nothing to paste'); })();
    // words: a new text, pasted the way the editor pastes (headings, lists and links stay)
    const long = text.length > 60 || /\n/.test(text.trim()); newText(x - (long ? 220 : 0), y, { w: long ? 440 : 0 });
    if (typing) { const { view } = typing.v.editor; if (html) view.pasteHTML(html); else view.pasteText(text); stopTyping(); }
  });
  const pasteMenu = (x, y) => (held ? pastePart(held, x, y) : flash('Use Ctrl+V to paste'));
  async function copyPicture(it) {
    const ok = it.kind === 'image' ? await api.copyImage(it.src).catch(() => false) : await sketcher.png({ w: it.iw, h: it.ih, strokes: it.strokes, texts: [] }).then((p) => api.copyPng(p)).catch(() => false);
    flash(ok ? 'Copied as a picture' : 'Couldn’t copy that');
  }
  function duplicate() { if (!sel.size) return; const now = M.clone(M.pick(doc, M.withContents(doc, sel)), 24, 24); edit(M.add(doc, now), [...now.items, ...now.edges].map((o) => o.id)); }
  function del() { if (sel.size) edit(M.remove(doc, sel), []); }

  /* ---------- keys ---------- */
  function key(e) { // true = handled
    if (!name || e.defaultPrevented || busy() || sketcher.active) return false;
    const k = e.key.toLowerCase(), ctrl = e.ctrlKey && !e.altKey, done = (f) => { e.preventDefault(); f?.(); return true; };
    if (ctrl && !e.shiftKey && (k === '=' || k === '+')) return done(() => zoomTo(cam.z * 1.25)); if (ctrl && k === '-') return done(() => zoomTo(cam.z / 1.25)); if (ctrl && !e.shiftKey && k === '0') return done(() => zoomTo(1));
    if (typing || isInput()) return false;
    if (ctrl) {
      if (k === 'z') return done(() => (e.shiftKey ? step(future, hist) : step(hist, future))); if (k === 'y') return done(() => step(future, hist));
      if (k === 'd') return done(duplicate); if (k === 'a') return done(() => { sel = new Set([...doc.items, ...doc.edges].map((o) => o.id)); setTool('select'); });
      return false;
    }
    if (e.metaKey) return false;
    if (k === '[' || k === ']') return done(() => sel.size && option(k === ']' ? 'front' : 'back'));
    if (e.altKey) { const how = { a: 'left', d: 'right', w: 'top', s: 'bottom', h: 'center', v: 'middle' }[k]; return how && picked().length > 1 ? done(() => option('align:' + how)) : false; }
    if (e.shiftKey && e.code === 'Digit1') return done(() => fit()); if (e.shiftKey && e.code === 'Digit2') return done(() => sel.size && fit(sel));
    if (k === 'escape') return done(() => (act ? drop() : tool !== 'select' ? setTool('select') : ((sel = new Set()), draw())));
    if (k === 'enter') return done(() => sel.size === 1 && enter([...sel][0]));
    if (k === 'delete' || k === 'backspace') return done(del);
    if (k === ' ') return done(() => { if (!space) { space = true; cursor(); } });
    const arrow = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[k];
    if (arrow) return done(() => { const s = e.shiftKey ? 10 : 1; if (sel.size) edit(M.move(doc, M.withContents(doc, sel), arrow[0] * s, arrow[1] * s)); else { glide = { dx: 0, dy: 0, z: 0, ...glide }; glide.dx -= arrow[0] * 60; glide.dy -= arrow[1] * 60; go(); } });
    if ((tool === 'pen' || tool === 'eraser') && '123'.includes(k)) return done(() => setPen(+k - 1));
    if (KEYS[k]) return done(() => setTool(k === 'l' && e.shiftKey ? 'arrow' : KEYS[k]));
    return false;
  }
  addEventListener('keyup', (e) => { if (e.key === ' ' && space) { space = false; cursor(); } }); addEventListener('blur', () => { space = false; });
  const zoomTo = (z) => { z = clampZ(z); const x = root.clientWidth / 2, y = root.clientHeight / 2; glide = { dx: 0, dy: 0, z, x, y }; go(); flash('Zoom ' + Math.round(z * 100) + '%'); };
  addEventListener('resize', () => name && draw());

  /* ---------- its name ---------- */
  title.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter' || e.key === 'Escape') { if (e.key === 'Escape') title.value = name; title.blur(); } });
  title.addEventListener('blur', async () => {
    const to = title.value.trim(), from = name; if (!from || !to || to === from) { title.value = from || ''; return; }
    await flush(); const now = await onRename(from, to); if (name !== from) return;
    if (now === from) flash('A canvas with that name already exists'); name = now; title.value = now; rememberCam();
  });

  /* ---------- open and close ---------- */
  async function open(n, text, { rename } = {}) {
    const next = M.parse(text); // (throws if the file is broken: then nothing opens, and nothing is saved over it)
    await close(); doc = next; name = n; hist = []; future = []; sel = new Set(); penInto = null; title.value = n; root.classList.add('on'); overHtml = optsHtml = ''; over.innerHTML = opts.innerHTML = '';
    setTool('select'); setPen(penSize); setTool('select');
    const c = getCam(n); if (c) { const z = clampZ(c.z || 1); look(root.clientWidth / 2 - c.cx * z, root.clientHeight / 2 - c.cy * z, z); } else fit(null, true);
    paint();
    if (rename) { title.focus(); title.select(); }
  }
  async function flush() { stopTyping(); sketcher.finish(); if (saveT || [...views.values()].some((v) => v.dirty || v.unsaved !== undefined)) await save(); else await saving; }
  async function close() {
    if (!name) return; drop(); title.blur(); await flush(); rememberCam(); clearTimeout(saveT); saveT = null; glide = null;
    name = null; for (const v of [...views.values()]) v.drop(); for (const w of wires.values()) { w.g.remove(); w.label?.remove(); } wires.clear();
    doc = M.empty(); root.classList.remove('on');
  }
  // a note changed somewhere else (another window of it, the Universe): show it here too
  function noteChanged(n, text, not) {
    for (const v of views.values()) if (v.kind === 'note' && v !== not && v.note === n && v.editor && !v.dirty && v.unsaved === undefined && v.md !== text) { v.md = text; v.loading = true; loadText(v.editor, text); v.loading = false; }
  }
  function notesChanged() { for (const v of views.values()) { if (v.kind === 'note') v.el.classList.toggle('gone', !noteExists(v.note)); v.editor?.view.dispatch(v.editor.state.tr); } }

  /* ---------- on paper: everything on it, on one page ---------- */
  async function print(run) {
    await flush(); wakeEditors(Infinity); paint(); const b = M.bounds(doc.items, doc.edges); if (!b) { flash('Nothing on this canvas yet'); return null; }
    const pad = 48, z = Math.min(1, 3900 / (b[2] - b[0] + pad * 2), 18900 / (b[3] - b[1] + pad * 2)), was = cam, w = Math.max(300, Math.ceil((b[2] - b[0] + pad * 2) * z)), h = Math.max(300, Math.ceil((b[3] - b[1] + pad * 2) * z));
    sel = new Set(); cam = { x: (pad - b[0]) * z, y: (pad - b[1]) * z, z }; paint();
    await Promise.all([...root.querySelectorAll('img')].map((i) => i.decode().catch(() => {}))); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    try { return await run(w, h); } finally { cam = was; draw(); }
  }

  return {
    get isOpen() { return !!name; }, get name() { return name; }, open, close, flush, save, key, addText, noteChanged, notesChanged, print, fit, stopTyping,
    isTyping: () => !!typing, holds: (el) => !!typing?.v.el.contains(el), dropNote(n, x, y) { if (x === undefined) return addNote(n); const [a, b] = at(x, y); addNote(n, a, b); },
    get pending() { return !!saveT; },
    renamed(n) { if (!name) return; name = title.value = n; rememberCam(); }, // (from the page with all canvases)
  };
}
