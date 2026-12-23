import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import './style.css';
import { createUniverse } from './universe.js';
import { mockApi } from './mock.js';
import { buildEditor, loadText, markdownOf } from './editor.js';
import { createSketcher, drawAtCursor, belowLine } from './sketch.js';
import { parseOld, planOld } from './oldink.js';
import { createFonts, fontStack } from './fonts.js';
import { localizeImages } from './image.js';
import { insertFold, openTablePicker } from './blocks.js';
import { createSlash, heading } from './slash.js';
import { createFinder } from './finder.js';
import { nameKey, LOOKALIKE } from './names.js';
import { noteTree } from './graph.js';
import { createKeyScroll, smoothReveal } from './scrollkeys.js';
import { createDotCursor } from './cursor.js';
import { createCosmos } from './cosmos.js';
import { createCanvas } from './canvas.js';
import { plainText, renameNote as renameOnCanvas, parse as parseCanvas, serialize as canvasText } from './canvas-model.js';
import { createBoards } from './boards.js';
import * as Groups from './groups.js';
import { createCloud } from './cloud.js';
import { createCatch } from './catch.js';
import { onCanvas } from './thoughts.js';

const api = window.simpl || mockApi(); // mock only when previewed outside the desktop app
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let notes = [];          // [{name, mtime, text}]
let canvases = [];       // [{name, mtime, text}]
let current = null;      // open note name (none while a canvas is open)
let settings = {};
let saveTimer = null, loading = false;

const noteExists = (n) => notes.some((x) => nameKey(x.name) === nameKey(n));

// Ctrl+J: all canvases, from anywhere (before any editor or field sees it, but not over the settings)
addEventListener('keydown', (e) => {
  if (!e.ctrlKey || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'j') return;
  e.preventDefault(); e.stopImmediatePropagation();
  if (!e.repeat && $('settings').classList.contains('hidden') && $('welcome').classList.contains('hidden')) { finder.hide(false); boards.toggle(); }
}, true);
// Ctrl+T: the thoughts from your phone, the same way (only where Catch is set up)
addEventListener('keydown', (e) => {
  if (!e.ctrlKey || e.altKey || e.shiftKey || e.key.toLowerCase() !== 't' || !thoughts?.here) return;
  e.preventDefault(); e.stopImmediatePropagation();
  if (!e.repeat && $('settings').classList.contains('hidden') && $('welcome').classList.contains('hidden')) { finder.hide(false); thoughts.toggle(); }
}, true);
// Catch, the page with all canvases, then an open canvas, get the first look at every key (V, T, Delete, Ctrl+Z…)
addEventListener('keydown', (e) => { if (thoughts?.key(e) || boards?.key(e) || canvas?.key(e)) e.stopImmediatePropagation(); });

/* ---------- editor ---------- */
// drawings (Ctrl+D): each one is a picture inside the text
const sketcher = createSketcher({ api, flash: (m) => flash(m), bar: $('drawBar') });

// what the editor you're typing in tells the popups (the note, and every text on a canvas, use the same ones)
const popups = {
  key: (e) => slash.key(e) || linkPopKey(e),
  update: () => { linkClosed(); checkLinkPop(); slash?.check(); fonts?.updateLabel(); },
  select: () => { checkLinkPop(); slash?.check(); fonts?.stick(); fonts?.updateLabel(); },
  hide: () => { hidePop(); slash?.hide(); fonts?.hide(); },
};
const editor = buildEditor({
  element: $('editor'), api, flash: (m) => flash(m), noteExists, sketcher,
  key: (e) => popups.key(e) || keyScroll.escape(e),
  reveal: smoothReveal($('scroll')),
  onUpdate: () => {
    if (!loading) { scheduleSave(); localizeImages(editor, api); }
    if (!loading) popups.update(); else checkLinkPop();
  },
  onSelection: () => { popups.select(); if (!loading) rememberSpot(); },
});
let typing = editor;          // the editor you're typing in right now
const ed = () => typing;

// which text everything open is based on, and what other computers change in the vault meanwhile
const cloud = createCloud(api, {
  editor, flash: (m) => flash(m), notes: () => notes, canvases: () => canvases, current: () => current, canvas: () => canvas, thoughts: () => thoughts.load(), openThoughts: () => thoughts.open(),
  busy: () => !!saveTimer || naming || exporting || !!drag?.started || sketcher.active || editor.view.composing || canvas.pending,
  refresh: () => refresh(), leaveAll: () => leaveAll(), leave: () => leaveVault(), start: () => start(), menu: (x, y) => vaultMenu(x, y),
  load: (fn) => { loading = true; try { fn(); } finally { loading = false; } },
  follow: (name) => { current = name; $('title').value = name; settings.last = name; api.setSettings(settings); renderList(); },
  settings: (s) => { settings = s; renderList(); if (current) fonts.applyNoteFont(); },
  open: (name) => openNote(name), openCanvas: (name) => openCanvas(name),
});

/* ---------- / commands ---------- */
var slash = createSlash({
  getEditor: ed, el: $('slashPop'),
  commands: [
    { key: 'table', label: 'Table', hint: 'hand-drawn', run: (ed, at) => openTablePicker(ed, at) },
    { key: 'block', label: 'Block', hint: 'text or code, folds', run: (ed) => insertFold(ed) },
    { key: 'draw', label: 'Drawing', hint: 'Ctrl D', run: (ed) => drawAtCursor(ed) },
    { key: 'h1', label: 'Heading 1', hint: 'Ctrl Shift 1', run: heading(1) },
    { key: 'h2', label: 'Heading 2', hint: 'Ctrl Shift 2', run: heading(2) },
    { key: 'h3', label: 'Heading 3', hint: 'Ctrl Shift 3', run: heading(3) },
    { key: 'highlight', label: 'Highlight', hint: 'Ctrl H', run: (ed) => ed.chain().focus().toggleHighlight().run() },
    { key: 'divider', label: 'Divider', hint: 'a thin line', run: (ed) => ed.chain().focus().setHorizontalRule().run() },
  ],
});

/* ---------- fonts ---------- */
// what "the whole note" is: the open note (or the text you're in on a canvas, see canvas.js)
const noteTarget = (id, el) => ({
  id, el,
  get: () => settings.noteFonts?.[id],
  set: (f) => { settings.noteFonts ||= {}; if (f) settings.noteFonts[id] = f; else delete settings.noteFonts[id]; },
});
let fontTarget = null;        // set while you type on a canvas
var fonts = createFonts({
  api, getEditor: ed, flash: (m) => flash(m),
  canOpen: () => !canvasOn() || canvas.isTyping() || flash('Double-click a text first, then Ctrl+F'),
  target: () => fontTarget || noteTarget(current, document.querySelector('.page')),
  getSettings: () => settings, saveSettings: () => api.setSettings(settings),
  openSettings: (tab) => openSettings(tab),
});

/* ---------- drawings from before 0.5.9 ---------- */
// They lay on a layer over the note. When a note that has one is opened, its drawings become pictures in the text,
// each below the line it belongs to. The old drawing and the note as it was are kept in drawings/backup.
const INTO = new Set(['fold', 'bulletList', 'orderedList', 'listItem', 'blockquote']);
function linesOf(ed) {
  const top = document.querySelector('.page').getBoundingClientRect().top, out = [];
  ed.state.doc.descendants((node, pos) => {
    if (!node.isBlock) return false;
    const into = INTO.has(node.type.name), r = ed.view.nodeDOM(pos)?.getBoundingClientRect?.();
    if (r && (r.height || !into)) out.push({ key: node.type.name + ':' + node.textContent.slice(0, 60), top: r.top - top, bottom: r.bottom - top,
      empty: node.type.name === 'paragraph' && !node.childCount, pos, leaf: !into });
    return into && !(node.type.name === 'fold' && !node.attrs.open);
  });
  return out;
}
const picturesLoaded = (ed, max = 1500) => Promise.all([...ed.view.dom.querySelectorAll('img')].filter((i) => !i.complete)
  .map((i) => new Promise((r) => { i.addEventListener('load', r, { once: true }); i.addEventListener('error', r, { once: true }); setTimeout(r, max); })));
let turn = 0; // goes up whenever something else is opened, so slow work for the page before it can tell and stop
async function convertOld(ed, name, base) { // base: the note's text as it was read
  const svg = await api.readDrawing(name), mine = turn;
  if (!svg) return;
  const old = parseOld(svg);
  if (old.strokes.length || old.texts.length) {
    await picturesLoaded(ed);
    // from here on the page must stay this note, untouched: otherwise stop, and do it the next time it's opened
    const { doc } = ed.state, same = () => mine === turn && ed.state.doc === doc && (!current || current === name);
    if (mine !== turn) return;
    const lines = linesOf(ed), plan = planOld(old, lines).map((p) => ({ ...p, ...sketcher.save(p.ink) }));
    if (!(await Promise.all(plan.map((p) => p.done))).every(Boolean)) return; // couldn't save them: the old layer stays, next time then
    await api.backupNote(name);
    if (!same()) return;
    const tr = ed.state.tr, { image } = ed.state.schema.nodes;
    for (const p of [...plan].reverse()) {
      const at = belowLine(tr, tr.doc.resolve(tr.mapping.map(lines[p.after].pos) + 1));
      tr.insert(at, image.create({ src: p.src, ink: true, width: p.width, x: p.x }));
    }
    for (const i of [...new Set(plan.flatMap((p) => p.blanks))].sort((a, b) => b - a)) {
      const at = tr.mapping.map(lines[i].pos, 1), $at = tr.doc.resolve(at), n = $at.nodeAfter;
      if (n?.type.name === 'paragraph' && !n.childCount && ['doc', 'fold'].includes($at.parent.type.name)) tr.delete(at, at + n.nodeSize);
    }
    ed.view.dispatch(tr.setMeta('addToHistory', false));
    const text = markdownOf(ed), n = notes.find((x) => x.name === name);
    await (name === current ? cloud.savePage(name, text) : api.write(name, text, base));
    if (n) n.text = text;
  }
  await api.writeDrawing(name, ''); // (its copy is in drawings/backup)
}

/* ---------- saving ---------- */
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, 600);
}
async function save() {
  clearTimeout(saveTimer); saveTimer = null;
  if (canvasOn()) return canvas.flush(); // the note under a canvas isn't what you're writing in
  if (!current) return;
  const text = markdownOf(editor);
  const n = notes.find((x) => x.name === current);
  if (cloud.unchanged(text)) return;
  let saved; // (false: disk full, file locked, drive away … the main process keeps the text and tries until it's there)
  try { saved = await cloud.savePage(current, text); }
  catch { flash('Couldn’t save, trying again…'); saveTimer = setTimeout(save, 3000); return; }
  if (n) { n.text = text; n.mtime = Date.now(); resort(); }
  if (saved) flash('Saved');
}
let flashT;
function flash(msg) {
  const s = $('status'); s.textContent = msg; s.style.opacity = 1;
  clearTimeout(flashT); flashT = setTimeout(() => (s.style.opacity = 0), 1200);
}

/* ---------- your spot in every note (scroll + cursor), so you land where you left ---------- */
const spots = () => (settings.spots ||= {});
let spotT = null, restoring = false;
function spotNow() {
  clearTimeout(spotT); spotT = null;
  if (!current || restoring) return;
  const { anchor, head } = editor.state.selection;
  spots()[current] = { top: Math.round($('scroll').scrollTop), a: anchor, h: head };
  api.setSettings(settings);
}
function rememberSpot() { if (!restoring && current) { clearTimeout(spotT); spotT = setTimeout(spotNow, 700); } }
function restoreSpot(n) {
  const sp = spots()[n.name];
  if (!sp) { $('scroll').scrollTop = 0; if (!n.text) $('title').focus(); else editor.commands.focus('start'); return; }
  restoring = true;
  const max = editor.state.doc.content.size;
  const a = Math.min(Math.max(1, sp.a | 0), max), h = Math.min(Math.max(1, sp.h | 0), max);
  try { editor.chain().setTextSelection({ from: a, to: h }).run(); } catch {}
  editor.view.focus();
  // pictures load a moment later and change the height, so set the scroll again once they have
  const put = () => { $('scroll').scrollTop = sp.top || 0; };
  put(); requestAnimationFrame(put); setTimeout(put, 120);
  Promise.all([picturesLoaded(editor), new Promise((r) => setTimeout(r, 150))])
    .then(() => { if (current === n.name && Math.abs($('scroll').scrollTop - (sp.top || 0)) > 1 && restoring) put(); restoring = false; });
}
$('scroll').addEventListener('scroll', rememberSpot, { passive: true });

/* ---------- notes ---------- */
async function refresh() {
  [notes, canvases] = await Promise.all([api.list(), api.listCanvases()]);
  renderList();
  canvas?.notesChanged();
}

/* ---------- note tree (subnotes + your own order) ---------- */
// Notes sort themselves the way the Universe does: the main note (the big star) with its linked notes under it.
// Where you put one by hand it stays: .simpl/settings.json, { child: parent }, '' = at the top. Files stay flat so [[links]] keep working.
// order: the names in the order you placed them. Notes not placed yet (new ones) come first, newest first.
const parents = () => (settings.parents ||= {});
const order = () => (settings.order ||= []);
let tree = new Map(); // note → the note it's under
const parentOf = (n) => tree.get(n) || null;
// after a link or a star size changed: does anything belong somewhere else now?
function resort() {
  const now = noteTree(notes, parents(), settings.sizes);
  if (!drag && (now.size !== tree.size || [...now].some(([c, p]) => tree.get(c) !== p))) renderList();
}
const sorted = (list) => {
  const o = order();
  return [...list].sort((a, b) => {
    const ra = o.indexOf(a.name), rb = o.indexOf(b.name);
    if (ra < 0 || rb < 0) return (ra >= 0) - (rb >= 0); // unplaced first, keeping newest-first
    return ra - rb;
  });
};
const childrenOf = (p) => sorted(notes.filter((n) => parentOf(n.name) === p));
const topLevel = () => sorted(notes.filter((n) => !parentOf(n.name)));
const isAncestor = (a, n) => { for (let p = parentOf(n); p; p = parentOf(p)) if (p === a) return true; return false; };
const collapsed = () => (settings.collapsed ||= {});
const placed = () => notes.map((n) => n.name).filter((n) => n in parents()); // by hand

function renderList() {
  // (searching is Ctrl+K now, so the sidebar always shows the tree)
  tree = noteTree(notes, parents(), settings.sizes);
  const row = (n, depth) => {
    const kids = childrenOf(n.name), closed = collapsed()[n.name];
    return `<div class="item${n.name === current ? ' active' : ''}" data-name="${esc(n.name)}" data-depth="${depth}" style="padding-left:${10 + depth * 16}px">`
      + (kids.length ? `<i class="twist${closed ? '' : ' open'}" data-twist="${esc(n.name)}">▸</i>` : '<i class="dot"></i>')
      + `<span class="nm">${esc(n.name)}</span></div>`
      + (kids.length && !closed ? kids.map((k) => row(k, depth + 1)).join('') : '');
  };
  $('notes').innerHTML = topLevel().map((n) => row(n, 0)).join('');
  $('canvasLabel').classList.toggle('hidden', !canvases.length);
  $('canvases').innerHTML = Groups.lately(settings.recentCanvases, canvases).map((c) => `<div class="item${canvas?.name === c.name ? ' active' : ''}" data-canvas="${esc(c.name)}"><i class="grid"></i><span class="nm">${esc(c.name)}</span></div>`).join('');
  $('allCanvases').classList.toggle('hidden', !canvases.length); $('canvasCount').textContent = canvases.length;
  boards?.refresh();
  catchRow();
}
// Catch in the sidebar, with how many thoughts you haven't seen yet
function catchRow() {
  const n = thoughts?.fresh || 0, row = $('openCatch'); row.classList.toggle('hidden', !thoughts?.here); row.classList.toggle('new', n > 0);
  $('catchCount').textContent = n ? `${n} new` : thoughts?.count || '';
}

// every note in the order you see it (collapsed ones included)
function treeOrder() {
  const out = [];
  const walk = (n) => { out.push(n.name); childrenOf(n.name).forEach(walk); };
  topLevel().forEach(walk);
  return out;
}

// put a note somewhere: under `parent` (null = top level), before/after `ref`, or at the start/end
function placeNote(name, parent, ref, where) {
  if (parent && (parent === name || isAncestor(name, parent))) return flash("Can't put a note inside its own subnote");
  const o = treeOrder().filter((n) => n !== name);
  let i;
  if (ref && o.includes(ref)) i = o.indexOf(ref) + (where === 'after' ? 1 : 0);
  else i = where === 'start' ? 0 : o.length;
  o.splice(i, 0, name);
  settings.order = o;
  if ((parent || null) !== parentOf(name)) parents()[name] = parent || ''; // moved by hand: from now on it stays there
  if (parent) delete collapsed()[parent];
  api.setSettings(settings);
  renderList();
}
// let go of notes placed by hand: they go where their links say
function sortSelf(names) {
  const was = { ...parents() };
  for (const n of names) delete parents()[n];
  api.setSettings(settings); renderList();
  const p = parentOf(names[0]);
  toast(names.length > 1 ? 'All notes sort themselves now' : p ? `${names[0]} → under ${p}` : `${names[0]} stands on its own`, 'Undo', () => {
    for (const n of names) if (!(n in parents())) parents()[n] = was[n];
    api.setSettings(settings); renderList();
  });
}
const setParent = (child, parent) => {
  placeNote(child, parent, parent ? null : parentOf(child), parent ? 'end' : 'after');
  flash(parent ? `${child} → under ${parent}` : `${child} moved to top`);
};

/* drag notes in the sidebar (mouse/pen/touch):
   onto the middle of a note → becomes its subnote
   onto the top/bottom edge of a note → goes right above/below it, at that note's level
   below the list or onto "↑ Drop here" → top level · anywhere outside the sidebar → out of its parent
   near the top/bottom of the list it scrolls by itself */
let drag = null, suppressClick = false;
const dropLine = document.createElement('div'); dropLine.className = 'drop-line';
$('notes').addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || e.target.closest('[data-twist]')) return;
  const d = e.target.closest('[data-name]'); if (!d) return;
  drag = { name: d.dataset.name, el: d, sx: e.clientX, sy: e.clientY, x: e.clientX, y: e.clientY, started: false, target: null };
});
function startDrag() {
  drag.started = true;
  drag.el.classList.add('dragging');
  document.body.classList.add('note-dragging');
  drag.ghost = document.createElement('div');
  drag.ghost.className = 'drag-ghost glass';
  drag.ghost.textContent = drag.name;
  document.body.append(drag.ghost);
  // the "move out" zone floats over the "Notes" label, so the list never jumps under the cursor
  const s = $('notesLabel'), z = $('dropTop');
  Object.assign(z.style, { top: s.offsetTop + 'px', left: s.offsetLeft + 'px', width: s.offsetWidth + 'px', height: s.offsetHeight + 'px' });
  z.classList.toggle('show', !!parentOf(drag.name));
  getSelection()?.removeAllRanges();
  requestAnimationFrame(autoScroll);
}
function clearDrop() {
  document.querySelectorAll('.drop-in').forEach((x) => x.classList.remove('drop-in'));
  $('dropTop').classList.remove('over');
  dropLine.remove();
  if (drag?.ghost) drag.ghost.classList.remove('out');
}
function showLine(y, indent) {
  const box = $('notes').getBoundingClientRect();
  dropLine.style.top = (y - box.top + $('notes').scrollTop - 1) + 'px';
  dropLine.style.left = indent + 'px';
  $('notes').append(dropLine);
}
function findDrop(x, y) {
  const name = drag.name;
  const t = document.elementFromPoint(x, y);
  if (!t) return null;
  if (canvasOn() && t.closest('#cv')) return { kind: 'canvas' }; // drop a note on the canvas: a window of it
  if (t.closest('#dropTop')) return parentOf(name) ? { kind: 'top' } : null;
  if (!t.closest('#side')) return parentOf(name) ? { kind: 'out' } : null;
  const row = t.closest('#notes [data-name]');
  if (!row) return t.closest('#notes') ? { kind: 'end' } : null;
  const ref = row.dataset.name;
  if (ref === name || isAncestor(name, ref)) return null;
  const r = row.getBoundingClientRect(), rel = (y - r.top) / r.height;
  if (rel > 0.28 && rel < 0.72) return { kind: 'in', ref, row };
  const after = rel >= 0.72;
  // bottom edge of an open parent = first place among its subnotes
  if (after && childrenOf(ref).length && !collapsed()[ref]) {
    const first = childrenOf(ref).find((k) => k.name !== name);
    return first ? { kind: 'before', ref: first.name, parent: ref, row, y: r.bottom, depth: +row.dataset.depth + 1 } : { kind: 'in', ref, row };
  }
  return { kind: after ? 'after' : 'before', ref, parent: parentOf(ref), row, y: after ? r.bottom : r.top, depth: +row.dataset.depth };
}
function showDrop(d) {
  clearDrop();
  if (!d) return;
  if (d.kind === 'in') d.row.classList.add('drop-in');
  else if (d.kind === 'before' || d.kind === 'after') showLine(d.y, 10 + d.depth * 16);
  else if (d.kind === 'end') { const last = $('notes').lastElementChild; showLine(last ? last.getBoundingClientRect().bottom : $('notes').getBoundingClientRect().top + 4, 10); }
  else if (d.kind === 'top') $('dropTop').classList.add('over');
  else if (d.kind === 'out') drag.ghost.classList.add('out');
}
function autoScroll() {
  if (!drag?.started) return;
  const n = $('notes'), r = n.getBoundingClientRect(), edge = 36;
  if (drag.x > r.left - 40 && drag.x < r.right + 40) {
    if (drag.y < r.top + edge) n.scrollTop -= Math.ceil((r.top + edge - drag.y) / 4);
    else if (drag.y > r.bottom - edge) n.scrollTop += Math.ceil((drag.y - (r.bottom - edge)) / 4);
  }
  drag.target = findDrop(drag.x, drag.y); showDrop(drag.target);
  requestAnimationFrame(autoScroll);
}
addEventListener('pointermove', (e) => {
  if (!drag) return;
  drag.x = e.clientX; drag.y = e.clientY;
  if (!drag.started) { if (Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 6) return; startDrag(); }
  e.preventDefault();
  drag.ghost.style.transform = `translate(${e.clientX + 14}px, ${e.clientY - 12}px)`;
  drag.target = findDrop(drag.x, drag.y); showDrop(drag.target);
});
function endDrag(apply) {
  const d = drag; drag = null;
  if (!d) return;
  clearDrop();
  d.ghost?.remove();
  d.el.classList.remove('dragging');
  document.body.classList.remove('note-dragging');
  $('dropTop').classList.remove('show');
  if (!d.started) return;
  suppressClick = true; setTimeout(() => (suppressClick = false), 0);
  const t = apply && d.target;
  if (!t) return;
  if (t.kind === 'canvas') bringOld(d.name).then(() => canvasOn() && canvas.dropNote(d.name, d.x, d.y));
  else if (t.kind === 'in') { placeNote(d.name, t.ref, null, 'end'); flash(`${d.name} → under ${t.ref}`); }
  else if (t.kind === 'before' || t.kind === 'after') placeNote(d.name, t.parent || null, t.ref, t.kind);
  else if (t.kind === 'top') placeNote(d.name, null, null, 'start');
  else if (t.kind === 'end') placeNote(d.name, null, null, 'end');
  else if (t.kind === 'out') setParent(d.name, null);
  if (!$('side').matches(':hover')) $('side').classList.remove('open');
}
addEventListener('pointerup', () => endDrag(true));
addEventListener('pointercancel', () => endDrag(false));
addEventListener('keydown', (e) => { if (e.key === 'Escape' && drag?.started) { e.stopPropagation(); endDrag(false); } }, true);

async function openNote(name) {
  const mine = ++turn;
  sketcher.finish();
  await renaming;
  if (canvasOn()) await canvas.flush();
  if (saveTimer) await save();
  if (spotT) spotNow();
  let n = notes.find((x) => nameKey(x.name) === nameKey(name));
  if (!n) { name = await api.create(name); await refresh(); n = notes.find((x) => x.name === name); }
  sweepDrawings();
  const read = () => api.read(n.name).catch(() => null);
  let text = await read();
  if (mine !== turn) return; // something else was opened meanwhile
  if (text === null) return cloud.say(`“${n.name}” can’t be read right now. Try again in a moment.`); // its drive is away, or it isn't downloaded yet: stay where you are
  if (canvasOn()) { await leaveCanvas(); text = (await read()) ?? text; if (mine !== turn) return; }
  if (saveTimer) save(); // letters typed while this one was loading
  current = n.name; n.text = text; cloud.opened(text);
  fonts.applyNoteFont();
  loading = true;
  loadText(editor, text);
  loading = false;
  await convertOld(editor, current, text).catch(() => flash('Couldn’t bring the old drawings along'));
  if (mine !== turn) return;
  $('title').value = current;
  settings.last = current; delete settings.lastCanvas; api.setSettings(settings);
  renderList();
  closeUniverse(); boards.close(); thoughts.close();
  restoreSpot(n);
}

// drawings that were redrawn or deleted leave their file behind: gone once no note or canvas uses it
// (while a note can't be read nobody knows what it uses: then nothing goes)
function sweepDrawings() { if (![...notes, ...canvases].some((n) => n.unread)) sketcher.sweep((src) => [...notes, ...canvases].some((n) => n.text.includes(src))); }

async function newNote() {
  await leaveAll();
  const name = await api.create('Untitled').catch(() => null);
  if (!name) return cloud.say('A new note isn’t possible right now, the vault can’t be reached.');
  await refresh();
  await openNote(name);
  $('title').select();
}

async function renameCurrent() {
  const wanted = $('title').value.trim();
  if (!current || !wanted || wanted === current) { $('title').value = current || ''; return; }
  sketcher.finish();
  if (saveTimer) await save();
  const old = current;
  const name = await api.rename(old, wanted);
  if (name === old) { $('title').value = old; flash('A note with that name already exists'); return; }
  current = name; settings.last = name; api.setSettings(settings);
  // keep links pointing at the renamed note
  // (a link may be typed with the real character, e.g. [[ws26/27]] for the note "ws26∕27")
  const back = Object.fromEntries(Object.entries(LOOKALIKE).map(([a, b]) => [b, a]));
  const pat = [...old].map((c) => (back[c] ? `[${c}\\${back[c]}]` : c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('');
  const re = new RegExp(`\\[\\[${pat}(?=[\\]|#])`, 'gi');
  for (const n of notes) {
    if (n.name === old || !re.test(n.text)) continue;
    re.lastIndex = 0;
    await api.write(n.name, n.text.replace(re, `[[${name}`), n.text);
  }
  for (const c of canvases) {
    let text; try { text = renameOnCanvas(c.text, old, name, re); } catch { continue; }
    if (text !== c.text) await api.writeCanvas(c.name, text, c.text);
  }
  await refresh();
  if (settings.noteFonts?.[old]) { settings.noteFonts[name] = settings.noteFonts[old]; delete settings.noteFonts[old]; api.setSettings(settings); }
  for (const [c, p] of Object.entries(parents())) { if (p === old) parents()[c] = name; if (c === old) { parents()[name] = p; delete parents()[c]; } }
  api.setSettings(settings);
  if (settings.sizes?.[old]) { settings.sizes[name] = settings.sizes[old]; delete settings.sizes[old]; api.setSettings(settings); }
  if (settings.order) { settings.order = settings.order.map((n) => (n === old ? name : n)); api.setSettings(settings); }
  if (settings.spots?.[old]) { settings.spots[name] = settings.spots[old]; delete settings.spots[old]; api.setSettings(settings); }
  if (settings.writeFont?.[old]) { settings.writeFont[name] = settings.writeFont[old]; delete settings.writeFont[old]; api.setSettings(settings); }
  renderList();
  editor.view.dispatch(editor.state.tr); // links look right again (loading the note anew here would drop what you typed since)
  $('title').value = name;
}

$('title').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); editor.commands.focus('start'); }
});
let renaming = null, naming = false;
$('title').addEventListener('blur', () => {
  naming = true;
  renaming = renameCurrent().catch(() => { $('title').value = current || ''; cloud.say('The new name couldn’t be saved right now. Try again in a moment.'); }).finally(() => { naming = false; });
});

/* ---------- [[ link popup ---------- */
let pop = { open: false, items: [], sel: 0, query: '' };

function checkLinkPop() {
  const { $from, empty } = ed().state.selection;
  const before = empty ? $from.parent.textBetween(0, $from.parentOffset, '\n', '\0') : '';
  const m = before.match(/\[\[([^\]\n]*)$/);
  if (!m) return hidePop();
  if (pop.query !== m[1]) pop.sel = 0;
  pop.query = m[1];
  const typed = m[1].trim(), q = nameKey(typed);
  const others = notes.filter((n) => n.name !== current);
  // best matches first: starts-with, then contains
  const starts = others.filter((n) => nameKey(n.name).startsWith(q));
  const contains = others.filter((n) => !nameKey(n.name).startsWith(q) && nameKey(n.name).includes(q));
  const items = [...starts, ...contains].slice(0, 80).map((n) => n.name);
  const exact = items.some((n) => nameKey(n) === q);
  // a brand-new name goes first, unless an existing note starts with what you typed
  if (typed && !exact) starts.length ? items.push({ create: typed }) : items.unshift({ create: typed });
  pop.items = items; pop.sel = Math.min(pop.sel, items.length - 1); pop.open = items.length > 0;
  if (!pop.open) return hidePop();
  const el = $('linkPop');
  // only rebuild when the list changed, so scrolling inside it isn't reset
  const key = JSON.stringify(items);
  if (el.dataset.key !== key) {
    el.dataset.key = key;
    el.innerHTML = `<div class="pop-list">` + items.map((it, i) => typeof it === 'string'
      ? `<div data-i="${i}"><span>${esc(it)}</span></div>`
      : `<div data-i="${i}" class="create"><span>＋ ${esc(it.create)}</span><em>new note</em></div>`).join('')
      + `</div><p class="pop-hint">Enter link · Ctrl+Enter link &amp; open · Esc</p>`;
  }
  el.querySelectorAll('[data-i]').forEach((d) => d.classList.toggle('sel', +d.dataset.i === pop.sel));
  el.classList.remove('hidden');
  placePop();
  el.querySelector('.sel')?.scrollIntoView({ block: 'nearest' });
}
// keep the list under the cursor (above it near the bottom of the window), also while the page scrolls
function placePop() {
  if (!pop.open) return;
  const el = $('linkPop');
  const c = ed().view.coordsAtPos(ed().state.selection.from);
  const h = el.offsetHeight || 260;
  el.style.left = Math.min(c.left, innerWidth - el.offsetWidth - 12) + 'px';
  el.style.top = (c.bottom + 8 + h > innerHeight - 8 ? Math.max(8, c.top - h - 8) : c.bottom + 8) + 'px';
}
$('scroll').addEventListener('scroll', placePop, { passive: true });
$('cv').addEventListener('scroll', placePop, { passive: true, capture: true }); // a note window scrolling
// the mouse wheel scrolls the list, never the note behind it
$('linkPop').addEventListener('wheel', (e) => e.stopPropagation(), { passive: true });
// one note per new link, however it was made (popup or typing ]] yourself)
const making = new Map();
function ensureNote(name) {
  const key = nameKey(name);
  if (!key || notes.some((n) => nameKey(n.name) === key)) return Promise.resolve(null);
  if (!making.has(key)) making.set(key, (async () => {
    try {
      await save();
      const made = await api.create(name.trim());
      await refresh();
      ed().view.dispatch(ed().state.tr); // link turns from dashed to glowing
      flash(`Created “${made}”`);
      return made;
    } finally { making.delete(key); }
  })());
  return making.get(key);
}
// typed the closing ]] yourself → the note exists right away, so the Universe can connect it
function linkClosed() {
  const { $from, empty } = ed().state.selection;
  if (!empty) return;
  const before = $from.parent.textBetween(Math.max(0, $from.parentOffset - 200), $from.parentOffset, '\n', '\0');
  const m = before.match(/\[\[([^\[\]\n|#]+)(?:[|#][^\]\n]*)?\]\]$/);
  if (m) ensureNote(m[1]);
}
function hidePop() { pop.open = false; pop.sel = 0; pop.query = ''; $('linkPop').classList.add('hidden'); delete $('linkPop').dataset.key; }
async function pickLink(i, openIt) {
  const it = pop.items[i]; if (!it) return;
  const isNew = typeof it !== 'string';
  const name = isNew ? it.create : it;
  const { from, $from } = ed().state.selection;
  const after = $from.parent.textBetween($from.parentOffset, Math.min($from.parent.content.size, $from.parentOffset + 2), '\n', '\0');
  ed().chain().focus().insertContentAt({ from: from - pop.query.length, to: from }, name + (after === ']]' ? '' : ']]')).run();
  if (after === ']]') ed().commands.setTextSelection(ed().state.selection.from + 2);
  hidePop();
  if (isNew) await ensureNote(name); // create the note right away, but stay where you are writing
  if (openIt) openNote(name);
}
function linkPopKey(e) {
  if (!pop.open) return false;
  if (e.key === 'ArrowDown') { pop.sel = (pop.sel + 1) % pop.items.length; checkLinkPop(); return true; }
  if (e.key === 'ArrowUp') { pop.sel = (pop.sel - 1 + pop.items.length) % pop.items.length; checkLinkPop(); return true; }
  if (e.key === 'Enter' || e.key === 'Tab') { pickLink(pop.sel, e.ctrlKey); return true; }
  if (e.key === 'Escape') { hidePop(); return true; }
  return false;
}
$('linkPop').addEventListener('mousedown', (e) => {
  const d = e.target.closest('[data-i]'); if (!d) return;
  e.preventDefault(); pickLink(+d.dataset.i, e.ctrlKey);
});

// right-click a table cell or an image → what you can do with it
function editorMenu(e) {
  const editor = ed(), cell = e.target.closest('td, th'), pic = e.target.closest('.img-wrap');
  if (!cell && !pic) return;
  e.preventDefault();
  if (pic) {
    const b = pic.querySelector('[data-copy]');
    return showMenu(e.clientX, e.clientY, 'Image', [
      { label: 'Copy image', run: () => b?.click() },
      { label: 'Left, text beside', run: () => pic.querySelector('[data-place="left"]')?.click() },
      { label: 'Centre', run: () => pic.querySelector('[data-place=""]')?.click() },
      { label: 'Right, text beside', run: () => pic.querySelector('[data-place="right"]')?.click() },
    ]);
  }
  const p = editor.view.posAtCoords({ left: e.clientX, top: e.clientY });
  if (p) editor.commands.setTextSelection(p.pos);
  const run = (cmd) => () => editor.chain().focus()[cmd]().run();
  showMenu(e.clientX, e.clientY, 'Table', [
    { label: 'Add row above', run: run('addRowBefore') },
    { label: 'Add row below', run: run('addRowAfter') },
    { label: 'Add column left', run: run('addColumnBefore') },
    { label: 'Add column right', run: run('addColumnAfter') },
    { label: 'Delete row', run: run('deleteRow') },
    { label: 'Delete column', run: run('deleteColumn') },
    { label: 'Delete table', run: run('deleteTable') },
  ]);
}
$('editor').addEventListener('contextmenu', editorMenu);

// click a [[link]] → open (or create) that note
const clickLink = (e) => {
  const l = e.target.closest('.wikilink');
  if (l && getSelection().isCollapsed) openNote(l.dataset.name);
};
$('editor').addEventListener('click', clickLink);
$('cv').addEventListener('click', (e) => { if (canvas.holds(e.target)) clickLink(e); });

/* ---------- context menu ---------- */
function showMenu(x, y, title, items) {
  const el = $('ctx');
  el.innerHTML = `<div class="t">${esc(title)}</div>` +
    items.map((it, i) => `<div data-i="${i}">${esc(it.label)}<span>${it.check ? '✓' : ''}</span></div>`).join('');
  el.classList.remove('hidden');
  el.style.left = Math.max(8, Math.min(x, innerWidth - el.offsetWidth - 8)) + 'px'; el.style.top = Math.max(8, Math.min(y, innerHeight - el.offsetHeight - 8)) + 'px';
  el.onclick = (e) => { const d = e.target.closest('[data-i]'); if (d) { items[+d.dataset.i].run(); hideMenu(); } };
}
const hideMenu = () => {
  $('ctx').classList.add('hidden');
  if (side.classList.contains('keep')) { side.classList.remove('keep'); if (!side.matches(':hover')) side.classList.remove('open'); }
};
addEventListener('mousedown', (e) => { if (!e.target.closest('#ctx')) hideMenu(); });

/* ---------- sidebar ---------- */
const side = $('side');
const openSide = () => side.classList.add('open');
$('edge').addEventListener('mouseenter', openSide);
$('grip').addEventListener('mouseenter', openSide);
side.addEventListener('mouseleave', () => { if (!drag?.started && !side.classList.contains('keep')) side.classList.remove('open'); });
$('notes').addEventListener('click', (e) => {
  const t = e.target.closest('[data-twist]');
  if (t) { const n = t.dataset.twist; collapsed()[n] ? delete collapsed()[n] : (collapsed()[n] = true); api.setSettings(settings); renderList(); return; }
  if (suppressClick) return; // that was the end of a drag
  const d = e.target.closest('[data-name]'); if (d) openNote(d.dataset.name);
});
$('notes').addEventListener('contextmenu', (e) => {
  const d = e.target.closest('[data-name]'); if (!d) return;
  e.preventDefault();
  const name = d.dataset.name;
  showMenu(e.clientX, e.clientY, name, [{ label: 'Export as PDF', run: async () => { if (name !== current) await openNote(name); exportPdf(); } },
    ...(parentOf(name) ? [{ label: 'Move to top level', run: () => setParent(name, null) }] : []),
    ...(placed().includes(name) ? [{ label: 'Sort automatically', run: () => sortSelf([name]) },
      ...(placed().length > 1 ? [{ label: `Sort all ${placed().length} I moved automatically`, run: () => sortSelf(placed()) }] : [])] : []), {
    label: 'Move to Recycle Bin',
    run: async () => {
      if (name === current) { clearTimeout(saveTimer); saveTimer = null; }
      if (!(await cloud.bin(api.trash(name)))) { if (name === current) scheduleSave(); return; }
      binned.add(name);
      for (const [c, p] of Object.entries(parents())) if (p === name || c === name) delete parents()[c];
      if (settings.order) settings.order = settings.order.filter((n) => n !== name);
      if (settings.spots) delete settings.spots[name];
      api.setSettings(settings);
      await refresh();
      if (name === current) { current = null; notes.length ? openNote(notes[0].name) : newNote(); }
    },
  }]);
});
$('newNote').addEventListener('click', newNote);

// the vault name in the sidebar: switch between vaults you've opened, or open another folder
async function leaveAll() { sketcher.finish(); thoughts.flush(); await renaming; if (canvasOn()) await canvas.flush(); if (saveTimer) await save(); if (spotT) spotNow(); }
async function leaveVault() { thoughts.close(); await leaveAll(); if (canvasOn()) await leaveCanvas(); }
// (nothing picked, but the canvas that was open is closed by now: then the vault starts again as it was)
async function pickVault() { await leaveVault(); if ((await api.pickVault().catch(() => null)) || !current) start(); }
async function vaultMenu(x, y) {
  const now = await api.currentVault(), recent = (await api.recentVaults?.()) || [now], clouds = (await api.vaultClouds?.()) || {};
  showMenu(x, y, 'Vaults', [
    ...recent.map((v) => ({
      label: v.split(/[\\/]/).pop() + (clouds[v] ? ' · ' + clouds[v] : ''), check: v === now,
      run: async () => { if (v === now) return; await leaveVault(); await api.switchVault(v).catch(() => cloud.say('That vault isn’t there right now.')); start(); },
    })),
    { label: '＋ Open another folder…', run: pickVault },
  ]);
}
$('vaultBtn').addEventListener('click', async (e) => {
  e.stopPropagation();
  const r = $('vaultBtn').getBoundingClientRect();
  side.classList.add('keep'); // the menu sits outside the sidebar; don't let it slide away under it
  vaultMenu(Math.max(12, r.left), r.bottom + 6);
});
$('changeVault').addEventListener('click', () => { $('settings').classList.add('hidden'); pickVault(); });

/* ---------- universe ---------- */
const uni = createUniverse($('sky'), {
  onOpen: (name) => openNote(name),
  onConnect: async (from, to) => {
    if (canvasOn()) await canvas.flush(); else if (saveTimer) await save();
    const text = await api.read(from);
    const next = text.replace(/\s*$/, '') + (text.trim() ? '\n\n' : '') + `[[${to}]]\n`;
    await api.write(from, next, text);
    const n = notes.find((x) => x.name === from); if (n) n.text = next;
    if (from === current) { loading = true; editor.commands.setContent(next); loading = false; cloud.opened(next); }
    cloud.windowOpened(from, next); canvas.noteChanged(from, next); resort();
    flash(`Linked ${from} → ${to}`);
  },
  onSize: (sizes) => { settings.sizes = sizes; api.setSettings(settings); resort(); },
  showMenu,
  elastic: () => prefs.elastic !== false,
});
async function openUniverse() {
  boards.close(); thoughts.close();
  await leaveAll();
  await Promise.all(making.values()); await refresh(); // always draw what's really on disk
  side.classList.remove('open'); popups.hide();
  uni.setData(notes, settings.sizes || {}, parents());
  uni.start();
  $('uni').classList.add('on');
  // the hint shows for 3 seconds on the first visit after the app starts, not every time
  const tip = document.querySelector('.uni-tip');
  if (tipShown) { tip.classList.add('gone'); return; }
  tipShown = true;
  tip.classList.remove('gone'); clearTimeout(tipT);
  tipT = setTimeout(() => tip.classList.add('gone'), 3000);
}
let tipT, tipShown = false;
function closeUniverse() { $('uni').classList.remove('on'); uni.stop(); }
$('backBtn').addEventListener('click', closeUniverse);
$('fitBtn').addEventListener('click', () => uni.center());

/* ---------- Ctrl+K: search bar ---------- */
const finder = createFinder({
  el: $('finder'), input: $('findIn'), list: $('findList'),
  getNotes: () => notes, getCanvases: () => canvases.map((c) => ({ name: c.name, canvas: true, text: (c.plain = c.of === c.text ? c.plain : plainText(c.of = c.text)) })),
  isOpen: (it) => (it.canvas ? canvas.name === it.name : current === it.name),
  open: (it) => (it.canvas ? openCanvas(it.name) : openNote(it.name)),
  onClose: () => { if (boards.isOpen()) boards.focus(); else if (!$('uni').classList.contains('on') && !canvasOn()) editor.view.focus(); },
});

/* ---------- canvases ---------- */
const binned = new Set(); // notes deleted here since the start
const canvas = createCanvas({
  root: $('cv'), api, sketcher, popups, noteExists: (n) => notes.some((x) => !x.unread && nameKey(x.name) === nameKey(n)), openNote, showMenu, editorMenu, fontStack, exportPdf: () => exportPdf(), flash: (m) => flash(m),
  noteText: (n) => { const x = notes.find((x) => nameKey(x.name) === nameKey(n)); return x ? cloud.windowOpened(x.name, x.text) : ''; },
  noteFont: (n, el) => noteTarget(notes.find((x) => nameKey(x.name) === nameKey(n))?.name || n, el),
  // a note written in its window on the canvas (one that was deleted meanwhile stays deleted)
  saveNote: async (name, text) => {
    const n = notes.find((x) => nameKey(x.name) === nameKey(name)); if (!n && binned.has(name)) return;
    if (n) name = n.name; if (cloud.windowIs(name, text)) return;
    const saved = await cloud.saveWindow(name, text); if (n) { n.text = text; n.mtime = Date.now(); resort(); } else refresh(); // (deleted on another computer while you wrote in it: it's back)
    if (saved) flash('Saved');
  },
  pickNote: (then) => finder.show({ hint: 'Which note?', then: async (n) => { const name = n.isNew ? await makeNote(n.name) : n.name; await bringOld(name); if (canvasOn()) then(name); } }),
  setTyping: (e, target) => { typing = e || editor; fontTarget = target || null; },
  busy: () => boards.isOpen() || thoughts.isOpen() || $('uni').classList.contains('on') || !$('settings').classList.contains('hidden') || finder.isOpen() || !$('ctx').classList.contains('hidden') || fonts.isOpen(),
  spell: () => String(!!prefs.spellcheck),
  onSave: async (name, text) => {
    const saved = await cloud.saveCanvas(name, text); if (saved === null) return false; // nothing changed
    const c = canvases.find((x) => x.name === name); if (c) { c.text = text; c.mtime = Date.now(); } return saved;
  },
  onRename: (from, to) => renameCanvas(from, to),
  getCam: (n) => settings.canvasCams?.[n],
  setCam: (n, c) => { (settings.canvasCams ||= {})[n] = c; api.setSettings(settings); },
});
const canvasOn = () => canvas.isOpen;
async function makeNote(name) { const made = await api.create(name); await refresh(); return made; }
async function openCanvas(name, how) { // → true once it's open
  closeUniverse();
  if (canvas.name === name) { boards.close(); thoughts.close(); return true; }
  const mine = ++turn;
  await leaveAll(); await canvasNaming;
  let text; // the note windows show what's really on disk
  try { await Promise.all(making.values()); await refresh(); text = await api.readCanvas(name); } catch { return cloud.say(`“${name}” can’t be read right now. Try again in a moment.`); }
  if (mine !== turn) return;
  try { await canvas.open(name, text, how); cloud.canvasOpened(text); }
  catch { flash('This canvas can’t be opened, its file is damaged'); return; }
  current = null; popups.hide(); editor.view.dom.blur();
  document.body.classList.add('canvas-on');
  settings.lastCanvas = name; settings.recentCanvases = Groups.used(settings.recentCanvases, name); api.setSettings(settings);
  boards.close(); thoughts.close(); renderList();
  return true;
}
// everything that goes by a canvas's name follows when it gets another one
let canvasNaming = null; // (still being renamed: don't list the files in the middle of it)
const renameCanvas = (from, to) => (canvasNaming = renameFile(from, to).finally(() => { canvasNaming = null; }));
async function renameFile(from, to) { // → the name it has now
  const now = await api.renameCanvas(from, to); if (now === from) return from;
  const cams = settings.canvasCams || {}, wf = settings.writeFont || {};
  if (cams[from]) { cams[now] = cams[from]; delete cams[from]; }
  if (wf['canvas:' + from]) { wf['canvas:' + now] = wf['canvas:' + from]; delete wf['canvas:' + from]; }
  if (settings.lastCanvas === from) settings.lastCanvas = now;
  if (settings.recentCanvases) settings.recentCanvases = [...new Set(settings.recentCanvases.map((n) => (n === from ? now : n)))];
  if (settings.canvasGroups) settings.canvasGroups = Groups.renamed(Groups.read(settings.canvasGroups), from, now);
  api.setSettings(settings); boards.renamed(from, now); canvases = await api.listCanvases(); setTimeout(renderList);
  return now;
}
async function trashCanvas(name) {
  const open = canvas.name === name; if (open) await leaveCanvas();
  const going = api.trashCanvas(name);
  if (!(await cloud.bin(going))) { if (open) openCanvas(name); return; }
  if (settings.canvasCams) delete settings.canvasCams[name];
  if (settings.writeFont) delete settings.writeFont['canvas:' + name];
  if (settings.lastCanvas === name) delete settings.lastCanvas;
  if (settings.recentCanvases) settings.recentCanvases = settings.recentCanvases.filter((n) => n !== name);
  if (settings.canvasGroups) settings.canvasGroups = Groups.drop(Groups.read(settings.canvasGroups), name);
  api.setSettings(settings); await refresh(); if (!(await going)?.folder) flash('Moved to the Recycle Bin');
  if (open && !boards.isOpen()) openLast();
}
const openLast = () => (notes.length ? openNote((notes.find((n) => n.name === settings.last) || notes[0]).name) : newNote());
const exportCanvas = async (name) => { if (await openCanvas(name)) exportPdf(); };
// a note from before 0.5.9 may still have its drawings on the old layer: turn them into pictures before it's shown in a window
// (the page under the canvas isn't in use, so it can do that)
async function bringOld(name) {
  if (!canvasOn() || !(await api.readDrawing(name).catch(() => ''))) return;
  const text = await api.read(name); if (!canvasOn()) return;
  loading = true; loadText(editor, text); loading = false;
  await convertOld(editor, name, text).catch(() => {});
}
async function leaveCanvas() { await canvas.close(); document.body.classList.remove('canvas-on'); }
async function newCanvas(group = null) { // (in one of your groups, or in none, also when an older one of that name was in one)
  const name = await api.createCanvas('Canvas').catch(() => null); if (!name) return cloud.say('A new canvas isn’t possible right now, the vault can’t be reached.');
  if (settings.canvasGroups) { settings.canvasGroups = Groups.put(Groups.read(settings.canvasGroups), name, group); api.setSettings(settings); }
  await refresh();
  side.classList.remove('open'); openCanvas(name, { rename: true });
}
$('newCanvas').addEventListener('click', () => newCanvas());
$('allCanvases').addEventListener('click', () => boards.open());
$('canvases').addEventListener('click', (e) => { const d = e.target.closest('[data-canvas]'); if (d) openCanvas(d.dataset.canvas); });
$('canvases').addEventListener('contextmenu', (e) => {
  const d = e.target.closest('[data-canvas]'); if (!d) return;
  e.preventDefault(); const name = d.dataset.canvas;
  showMenu(e.clientX, e.clientY, name, [{ label: 'Export as PDF', run: () => exportCanvas(name) }, { label: 'Move to Recycle Bin', run: () => trashCanvas(name) }]);
});

/* ---------- Ctrl+J: all canvases on one page ---------- */
const boards = createBoards({
  root: $('boards'), list: () => canvases, current: () => canvas.name, showMenu, hideMenu, fontStack, flash: (m) => flash(m),
  noteText: (n) => notes.find((x) => nameKey(x.name) === nameKey(n))?.text, imageUrl: (rel) => api.imageUrl(rel),
  saved: () => settings.canvasGroups, save: (groups) => { settings.canvasGroups = groups; api.setSettings(settings); },
  open: openCanvas, create: newCanvas, trash: trashCanvas, exportPdf: exportCanvas,
  rename: async (from, to) => {
    const open = canvas.name === from; if (open) await canvas.flush();
    const now = await renameCanvas(from, to); if (open && canvas.name === from) canvas.renamed(now); return now;
  },
  menuOpen: () => !$('ctx').classList.contains('hidden'), busy: () => !$('settings').classList.contains('hidden') || finder.isOpen(),
  onOpen: async () => { // it shows at once; what you were writing is saved, and what's on disk read again, behind it
    const c = canvas.pending && canvases.find((x) => x.name === canvas.name); if (c) c.mtime = Date.now();
    side.classList.remove('open'); popups.hide(); hideMenu(); thoughts.close();
    await leaveAll(); await canvasNaming; await refresh();
  },
  onClose: (back) => { // back: where the cursor was, when you return to what was open before
    if (!back || $('uni').classList.contains('on') || canvasOn()) return;
    if (!current) openLast(); else if (editor.view.dom.contains(back)) editor.view.focus(); else if (back === $('title')) back.focus();
  },
});

/* ---------- Ctrl+T: Catch, the thoughts from your phone ---------- */
const thoughts = createCatch({
  root: $('catch'), api,
  app: {
    showMenu, hideMenu, menuOpen: () => !$('ctx').classList.contains('hidden'), say: (m, ms) => cloud.say(m, ms), toast, settings: () => settings, saveSettings: () => api.setSettings(settings), changed: catchRow, spell: () => !!prefs.spellcheck,
    busy: () => boards.isOpen() || $('uni').classList.contains('on') || !$('settings').classList.contains('hidden') || finder.isOpen(),
    makeNote: async (name, md) => { const made = await api.create(name); if (md) await api.write(made, md, ''); await refresh(); return made; },
    openNote, openCanvas, canvases: () => Groups.lately(settings.recentCanvases, canvases, 8).map((c) => c.name),
    putOnCanvas: async (name, text) => { // → the canvas it's on now (null: a new one)
      if (name && canvas.name === name) { canvas.addText(text); await canvas.flush(); return name; }
      const isNew = !name; if (isNew) name = await api.createCanvas('Canvas');
      const was = await api.readCanvas(name), cam = settings.canvasCams?.[name];
      await api.writeCanvas(name, canvasText(onCanvas(parseCanvas(was), text, cam && [cam.cx, cam.cy]).doc), was);
      settings.recentCanvases = Groups.used(settings.recentCanvases, name); if (isNew && settings.canvasGroups) settings.canvasGroups = Groups.put(Groups.read(settings.canvasGroups), name, null);
      api.setSettings(settings); await refresh(); return name;
    },
    onOpen: () => { side.classList.remove('open'); popups.hide(); hideMenu(); closeUniverse(); boards.close(); leaveAll(); },
    onClose: (was) => { if (canvasOn()) return; if (!current) openLast(); else if (editor.view.dom.contains(was)) editor.view.focus(); },
  },
});
$('openCatch').addEventListener('click', () => thoughts.open());
$('catchGo').addEventListener('click', () => { $('settings').classList.add('hidden'); thoughts.pair(); });

/* ---------- reading with the keyboard: Esc leaves the text, ↑ ↓ glide, Enter goes back in ---------- */
const keyScroll = createKeyScroll({
  scroll: $('scroll'), editor,
  busy: () => $('uni').classList.contains('on') || !$('settings').classList.contains('hidden') || finder.isOpen()
    || !$('ctx').classList.contains('hidden') || !$('fontPick').classList.contains('hidden') || canvasOn() || boards.isOpen() || thoughts.isOpen(),
});

/* ---------- global keys ---------- */
addEventListener('keydown', (e) => {
  if (e.ctrlKey && e.key.toLowerCase() === 'n') { e.preventDefault(); newNote(); }
  if (e.ctrlKey && e.key.toLowerCase() === 'k') { e.preventDefault(); side.classList.remove('open'); hidePop(); finder.show(); }
  if (e.ctrlKey && e.key.toLowerCase() === 'd') { e.preventDefault(); if (!$('uni').classList.contains('on') && !thoughts.isOpen() && $('settings').classList.contains('hidden') && (!canvasOn() || canvas.isTyping())) drawAtCursor(ed()); }
  if (e.ctrlKey && e.key.toLowerCase() === 'g') { e.preventDefault(); $('uni').classList.contains('on') && !boards.isOpen() ? closeUniverse() : openUniverse(); }
  if (e.key === 'Escape' && $('uni').classList.contains('on')) closeUniverse();
});
addEventListener('beforeunload', () => { sketcher.finish(); thoughts.close(); if (canvasOn()) canvas.flush(); if (saveTimer) save(); if (spotT) spotNow(); });

/* ---------- start ---------- */
async function start() {
  const v = await api.currentVault();
  if (!v) { if (!(await cloud.wait())) $('welcome').classList.remove('hidden'); return; } // (its folder isn't there yet: wait for it)
  $('welcome').classList.add('hidden');
  $('vaultName').textContent = v.split(/[\\/]/).pop();
  current = null; thoughts.reset();
  try { settings = await api.getSettings(); await cloud.restore(); await fonts.load(); await refresh(); } catch { return cloud.wait(true); }
  if (!notes.length && settings.last && await cloud.stillEmpty(v)) return cloud.wait(true);
  thoughts.load(); setTimeout(() => api.catchLook?.().catch(() => {}), 3000);
  await cloud.arrived(v);
  if (!notes.length) {
    await api.create('Welcome');
    await api.write('Welcome', '## Hi.\n\nThis is **wrayt**. Just write.\n\n- Ctrl+Shift+1 / 2 / 3 → headings\n- Ctrl+B → bold, Ctrl+I → italic, Ctrl+H → highlight\n- Tab / Shift+Tab → indent, sub-points\n- Type [[ to link another note\n- Type / for tables, blocks and more\n- Ctrl+N → new note, Ctrl+K → search, Ctrl+G → universe\n\nMove your mouse to the left edge to see your notes.\n', '');
    await refresh();
  }
  cloud.restored();
  if (settings.lastCanvas && canvases.some((c) => c.name === settings.lastCanvas)) { await openCanvas(settings.lastCanvas); if (canvasOn()) return; }
  const can = notes.filter((n) => !n.unread), last = can.find((n) => n.name === settings.last), mine = turn + 1;
  await openNote((last || can[0] || notes[0]).name);
  if (mine === turn && !current) cloud.wait(true); // not one note can be read yet
}
$('pickVault').addEventListener('click', async () => { if (await api.pickVault()) start(); });
start();


/* ---------- updates ---------- */
api.onUpdateReady?.((v) => {
  const t = document.createElement('div');
  t.className = 'update-toast glass';
  t.innerHTML = `<span>wrayt ${v} is ready</span><button>Restart</button>`;
  t.querySelector('button').onclick = async () => { await leaveAll(); api.installUpdate(); };
  document.body.append(t);
  requestAnimationFrame(() => t.classList.add('show'));
});

/* ---------- settings ---------- */
// app-wide preferences (not per vault) live in localStorage
const prefs = JSON.parse(localStorage.getItem('simpl.prefs') || '{}');
const savePrefs = () => localStorage.setItem('simpl.prefs', JSON.stringify(prefs));
function applySpell() {
  const on = !!prefs.spellcheck;
  [editor.view.dom, ...$('cv').querySelectorAll('.ProseMirror')].forEach((x) => x.setAttribute('spellcheck', on));
  $('title').spellcheck = on;
  $('tglSpell').classList.toggle('on', on);
  $('tglSpell').setAttribute('aria-checked', on);
  // re-render so existing underlines disappear/appear right away
  const el = editor.view.dom; el.blur(); el.style.display = 'none'; el.offsetHeight; el.style.display = '';
}
applySpell();
$('tglSpell').addEventListener('click', () => { prefs.spellcheck = !prefs.spellcheck; savePrefs(); applySpell(); });
const toggleUI = (id, on) => { $(id).classList.toggle('on', on); $(id).setAttribute('aria-checked', on); };
// dot cursor (off unless you turn it on)
const dotCursor = createDotCursor();
const applyDot = () => { dotCursor.set(!!prefs.dotCursor); toggleUI('tglDot', !!prefs.dotCursor); };
applyDot();
$('tglDot').addEventListener('click', () => { prefs.dotCursor = !prefs.dotCursor; savePrefs(); applyDot(); });
// galaxy background (off unless you turn it on)
const cosmos = createCosmos($('scroll'));
const applyCosmos = () => { cosmos.set(!!prefs.cosmos); toggleUI('tglCosmos', !!prefs.cosmos); };
applyCosmos();
$('tglCosmos').addEventListener('click', () => { prefs.cosmos = !prefs.cosmos; savePrefs(); applyCosmos(); });
// elastic stars in the Universe (on unless you turn it off)
const applyElastic = () => toggleUI('tglElastic', prefs.elastic !== false);
applyElastic();
$('tglElastic').addEventListener('click', () => { prefs.elastic = prefs.elastic === false; savePrefs(); applyElastic(); });
function showTab(tab) {
  document.querySelectorAll('.set-tabs button').forEach((x) => x.classList.toggle('on', x.dataset.tab === tab));
  document.querySelectorAll('[data-pane]').forEach((p) => p.classList.toggle('hidden', p.dataset.pane !== tab));
  document.querySelector('.settings').classList.toggle('wide', tab === 'fonts');
  if (tab === 'fonts') fonts.showPane();
  if (tab === 'export') { if (!picked.size && current) picked.add(current); renderExport(); }
}
async function openSettings(tab) {
  side.classList.remove('open');
  $('settings').classList.remove('hidden');
  showTab(typeof tab === 'string' ? tab : document.querySelector('.set-tabs button.on')?.dataset.tab || 'general');
  $('setVault').textContent = (await api.currentVault()) || '';
  cloud.showRow();
  $('catchRow').classList.toggle('hidden', !thoughts.mine); $('catchGo').textContent = thoughts.mine?.paired ? 'Show the code' : 'Connect phone';
  $('setVersion').textContent = api.version ? 'wrayt ' + (await api.version()) : 'wrayt (preview)';
}
$('openSettings').addEventListener('click', () => openSettings());
addEventListener('keydown', (e) => { if (e.ctrlKey && e.key === ',') { e.preventDefault(); openSettings(); } });
document.querySelector('.set-tabs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-tab]'); if (b) showTab(b.dataset.tab);
});
$('setClose').addEventListener('click', () => $('settings').classList.add('hidden'));
$('settings').addEventListener('mousedown', (e) => { if (e.target.id === 'settings') $('settings').classList.add('hidden'); });
addEventListener('keydown', (e) => { if (e.key === 'Escape') $('settings').classList.add('hidden'); });

// fullscreen toggle (desktop app only; F11 works anywhere in the app)
const setFullUI = (on) => { $('tglFull').classList.toggle('on', !!on); document.body.classList.toggle('full', !!on); };
api.onFullscreen?.(setFullUI);
$('tglFull').addEventListener('click', () => api.fullscreen?.(!$('tglFull').classList.contains('on')));

/* ---------- zoom ---------- */
const ZMIN = 0.7, ZMAX = 2, ZSTEP = 0.1;
function setZoom(z, quiet) {
  z = Math.round(Math.min(ZMAX, Math.max(ZMIN, z)) * 10) / 10;
  prefs.zoom = z; savePrefs();
  if (api.setZoom) api.setZoom(z); else document.body.style.zoom = z; // browser preview fallback
  // the sidebar and the Universe buttons go the other way: smaller as the text zooms in, bigger as it zooms out
  // (on screen they end up at z^-0.4 of their normal size: 76% at 200% zoom, 115% at 70%)
  document.documentElement.style.setProperty('--ui-zoom', (Math.pow(z, -0.4) / z).toFixed(3));
  document.documentElement.style.setProperty('--app-zoom', z); // the window-drag strip keeps its real size
  if (!quiet) flash('Zoom ' + Math.round(z * 100) + '%');
}
setZoom(prefs.zoom || 1, true);
addEventListener('keydown', (e) => {
  if (!e.ctrlKey || e.shiftKey) return;
  if (e.key === '=' || e.key === '+') { e.preventDefault(); setZoom((prefs.zoom || 1) + ZSTEP); }
  else if (e.key === '-') { e.preventDefault(); setZoom((prefs.zoom || 1) - ZSTEP); }
  else if (e.key === '0') { e.preventDefault(); setZoom(1); }
});
addEventListener('wheel', (e) => {
  if (!e.ctrlKey || $('uni').classList.contains('on') || thoughts.isOpen()) return;
  e.preventDefault();
  setZoom((prefs.zoom || 1) + (e.deltaY < 0 ? ZSTEP : -ZSTEP));
}, { passive: false });

/* ---------- title wraps onto as many lines as it needs ---------- */
const title = $('title');
function fitTitle() { title.style.height = 'auto'; title.style.height = title.scrollHeight + 'px'; }
title.addEventListener('input', () => {
  if (/[\r\n]/.test(title.value)) title.value = title.value.replace(/[\r\n]+/g, ' '); // a title is one line of text
  fitTitle();
});
// setting .value from code (opening/renaming a note) doesn't fire input: watch for it
const titleDesc = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value');
Object.defineProperty(title, 'value', {
  get() { return titleDesc.get.call(this); },
  set(v) { titleDesc.set.call(this, v); requestAnimationFrame(fitTitle); },
});
addEventListener('resize', fitTitle);
document.fonts?.ready.then(fitTitle);
fitTitle();

/* ---------- export as PDF ---------- */
let exporting = false;
function toast(text, button, onClick) {
  document.querySelectorAll('.update-toast.passing').forEach((x) => x.remove()); // (only the newest one)
  const t = document.createElement('div');
  t.className = 'update-toast glass passing';
  t.innerHTML = `<span>${esc(text)}</span><button>${esc(button)}</button>`;
  t.querySelector('button').onclick = () => { onClick(); t.remove(); };
  document.body.append(t);
  requestAnimationFrame(() => t.classList.add('show'));
  setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 600); }, 6000);
}
// toDir: part of a batch (saved into the folder picked once, no dialog, no toast); returns the file
async function exportPdf(toDir) {
  toDir = toDir === true;
  if (exporting || (!current && !canvasOn())) return;
  exporting = true;
  try {
    await leaveAll();
    popups.hide(); hideMenu();
    side.classList.remove('open');
    if (!api.exportPdf) { window.print(); return; } // browser preview
    // measure the note at 100% zoom so the PDF matches the real size
    const z = prefs.zoom || 1;
    if (z !== 1) api.setZoom(1);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    if (canvasOn()) {
      const css = document.documentElement.style; let file;
      try { file = await canvas.print((w, h) => { css.setProperty('--pdf-w', w + 'px'); css.setProperty('--pdf-h', h + 'px'); return api.exportPdf(canvas.name, w, h, false); }); }
      finally { css.removeProperty('--pdf-w'); css.removeProperty('--pdf-h'); if (z !== 1) api.setZoom(z); }
      if (file) toast('PDF saved', 'Open', () => api.openPdf());
      return file;
    }
    const page = document.querySelector('.page');
    const height = Math.ceil(page.offsetHeight - innerHeight * 0.4 + 80); // drop the empty writing space at the bottom
    document.documentElement.style.setProperty('--pdf-h', height + 'px'); // clip so nothing spills onto a 2nd page
    editor.commands.blur(); window.getSelection()?.removeAllRanges(); // no caret in the PDF
    let file;
    try { file = await api.exportPdf(current, $('scroll').clientWidth, height, toDir); }
    finally { document.documentElement.style.removeProperty('--pdf-h'); if (z !== 1) api.setZoom(z); }
    if (file && !toDir) toast('PDF saved', 'Open', () => api.openPdf());
    return file;
  } catch (err) {
    flash('PDF export failed');
  } finally { exporting = false; }
}
// Ctrl+E exports the open note (Ctrl+P still works too)
addEventListener('keydown', (e) => {
  if (e.ctrlKey && !e.shiftKey && !e.altKey && ['e', 'p'].includes(e.key.toLowerCase())) { e.preventDefault(); exportPdf(); }
});

/* Settings → Export: tick notes, export them all at once into one folder */
const picked = new Set();
function renderExport() {
  const names = treeOrder(), depth = (n) => { let d = 0; for (let p = parentOf(n); p; p = parentOf(p)) d++; return d; };
  $('exList').innerHTML = names.map((n) => `<label class="ex-row" style="padding-left:${8 + depth(n) * 16}px">`
    + `<input type="checkbox" data-n="${esc(n)}"${picked.has(n) ? ' checked' : ''}><i></i><span>${esc(n)}</span></label>`).join('');
  const k = names.filter((n) => picked.has(n)).length;
  $('exGo').textContent = k ? `Export ${k} as PDF` : 'Export as PDF';
  $('exGo').disabled = !k;
  $('exAll').textContent = k === names.length ? 'Select none' : 'Select all';
}
$('exList').addEventListener('change', (e) => {
  const c = e.target.closest('[data-n]'); if (!c) return;
  c.checked ? picked.add(c.dataset.n) : picked.delete(c.dataset.n); renderExport();
});
$('exAll').addEventListener('click', () => {
  const names = treeOrder(), all = names.every((n) => picked.has(n));
  picked.clear(); if (!all) names.forEach((n) => picked.add(n)); renderExport();
});
$('exGo').addEventListener('click', async () => {
  const list = treeOrder().filter((n) => picked.has(n));
  if (!list.length || !api.pickPdfDir) return;
  if (!(await api.pickPdfDir())) return;
  $('settings').classList.add('hidden');
  const back = current, backTo = canvas.name; let done = 0;
  for (const name of list) {
    flash(`Exporting ${done + 1} / ${list.length}…`);
    await openNote(name);
    // let the pictures load so they're in the PDF
    await picturesLoaded(editor, 3000);
    if (await exportPdf(true)) done++;
  }
  if (backTo) await openCanvas(backTo); else if (back && back !== current) await openNote(back);
  toast(`${done} PDF${done === 1 ? '' : 's'} saved`, 'Open folder', () => api.openPdfDir());
});
