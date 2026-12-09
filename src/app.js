import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import './style.css';
import { Editor, Extension } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import Placeholder from '@tiptap/extension-placeholder';
import { Markdown } from 'tiptap-markdown';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { createUniverse } from './universe.js';
import { mockApi } from './mock.js';
import { createDraw } from './draw.js';
import { createFonts } from './fonts.js';
import { isolateLine } from './lines.js';
import { createImageExtension, insertImageFiles, handleImagePaste, handleImageCopy, handleImageDrop, localizeImages } from './image.js';
import { Highlight, Fold, insertFold, tableExtensions, TableInk, openTablePicker, BlockSelectAll } from './blocks.js';
import { createSlash, heading } from './slash.js';
import { IndentParagraph, WordKeys, WordBackspace } from './keys.js';
import { ClickToWrite } from './clicks.js';
import { createFinder } from './finder.js';
import { nameKey, LOOKALIKE } from './names.js';
import { createKeyScroll, smoothReveal } from './scrollkeys.js';
import { createDotCursor } from './cursor.js';
import { createCosmos } from './cosmos.js';
import TextStyle from '@tiptap/extension-text-style';
import FontFamily from '@tiptap/extension-font-family';

const api = window.simpl || mockApi(); // mock only when previewed outside the desktop app
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let notes = [];          // [{name, mtime, text}]
let current = null;      // open note name
let settings = {};
let saveTimer = null, loading = false;

const noteExists = (n) => notes.some((x) => nameKey(x.name) === nameKey(n));

/* ---------- editor ---------- */
const LINK_RE = /\[\[([^\]\n]+)\]\]/g;
// [[ ]] only show when you move into a link with the keyboard; clicking one keeps the clean glowing look
let viaKeys = false;
addEventListener('keydown', (e) => { if (!['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) viaKeys = true; }, true);
addEventListener('mousedown', () => { viaKeys = false; }, true);

const WikiLinks = Extension.create({
  name: 'wikiLinks',
  addProseMirrorPlugins() {
    return [new Plugin({
      props: {
        decorations(state) {
          const decos = [];
          const { from: sFrom, to: sTo } = state.selection;
          state.doc.descendants((node, pos) => {
            if (!node.isText) return;
            for (const m of node.text.matchAll(LINK_RE)) {
              const name = m[1].split(/[|#]/)[0].trim();
              const a = pos + m.index, b = a + m[0].length;
              // brackets hide unless the cursor was moved into the link with the keyboard
              const br = 'wl-br' + (viaKeys && sFrom <= b && sTo >= a ? ' editing' : '');
              decos.push(Decoration.inline(a, a + 2, { class: br }));
              decos.push(Decoration.inline(a + 2, b - 2, {
                class: 'wikilink' + (noteExists(name) ? '' : ' missing'), 'data-name': name,
              }));
              decos.push(Decoration.inline(b - 2, b, { class: br }));
            }
          });
          return DecorationSet.create(state.doc, decos);
        },
      },
    })];
  },
});

// room under drawings (see makeRoom)
const inkRoomKey = new PluginKey('inkRoom');
const InkRoom = Extension.create({
  name: 'inkRoom',
  addProseMirrorPlugins() {
    return [new Plugin({
      key: inkRoomKey,
      state: {
        init: () => DecorationSet.empty,
        apply: (tr, set) => tr.getMeta(inkRoomKey) || set.map(tr.mapping, tr.doc),
      },
      props: { decorations: (state) => inkRoomKey.getState(state) },
    })];
  },
});

const Shortcuts = Extension.create({
  name: 'simplShortcuts',
  addKeyboardShortcuts() {
    const h = (level) => () => { isolateLine(this.editor); return this.editor.chain().focus().toggleHeading({ level }).run(); };
    return {
      'Mod-Shift-1': h(1), 'Mod-Shift-2': h(2), 'Mod-Shift-3': h(3),
      'Mod-Shift-0': () => { isolateLine(this.editor); return this.editor.chain().focus().setParagraph().run(); },
      // Shift+Enter in a heading starts a new normal line instead of a line break inside the heading
      'Shift-Enter': () => (this.editor.isActive('heading') ? this.editor.commands.splitBlock() || true : false),
    };
  },
});

const editor = new Editor({
  element: $('editor'),
  extensions: [
    StarterKit.configure({ paragraph: false }), IndentParagraph,
    Placeholder.configure({ placeholder: 'Start writing…' }),
    Markdown.configure({ html: true, linkify: false, breaks: false }),
    TextStyle, FontFamily, createImageExtension(api, { flash: (m) => flash(m) }),
    Highlight, Fold, BlockSelectAll, ...tableExtensions, TableInk,
    WikiLinks, InkRoom, Shortcuts, WordKeys, WordBackspace, ClickToWrite,
  ],
  editorProps: {
    handleKeyDown: (_, e) => slash.key(e) || linkPopKey(e) || keyScroll.escape(e),
    handleScrollToSelection: smoothReveal($('scroll')),
    handlePaste: (_, e) => handleImagePaste(editor, api, e, flash),
    handleDrop: (view, e, slice, moved) => {
      if (handleImageDrop(view, e, slice, moved)) return true;
      const files = e.dataTransfer?.files;
      if (!files?.length || ![...files].some((f) => f.type.startsWith('image/'))) return false;
      e.preventDefault();
      const at = view.posAtCoords({ left: e.clientX, top: e.clientY });
      insertImageFiles(editor, api, files, at ? at.pos : null).catch(() => flash('Couldn’t add that image'));
      return true;
    },
    handleDOMEvents: {
      copy: (_, e) => handleImageCopy(editor, api, e),
    },
  },
  onUpdate: () => {
    if (!loading) { scheduleSave(); linkClosed(); localizeImages(editor, api); }
    checkLinkPop(); slash?.check(); fonts?.updateLabel(); relayoutInk();
  },
  onSelectionUpdate: () => { checkLinkPop(); slash?.check(); fonts?.stick(); fonts?.updateLabel(); if (!loading) rememberSpot(); },
});

/* ---------- / commands ---------- */
var slash = createSlash({
  editor, el: $('slashPop'),
  commands: [
    { key: 'table', label: 'Table', hint: 'hand-drawn', run: (ed, at) => openTablePicker(ed, at) },
    { key: 'block', label: 'Block', hint: 'text or code, folds', run: (ed) => insertFold(ed) },
    { key: 'h1', label: 'Heading 1', hint: 'Ctrl Shift 1', run: heading(1) },
    { key: 'h2', label: 'Heading 2', hint: 'Ctrl Shift 2', run: heading(2) },
    { key: 'h3', label: 'Heading 3', hint: 'Ctrl Shift 3', run: heading(3) },
    { key: 'highlight', label: 'Highlight', hint: 'Ctrl H', run: (ed) => ed.chain().focus().toggleHighlight().run() },
    { key: 'divider', label: 'Divider', hint: 'a thin line', run: (ed) => ed.chain().focus().setHorizontalRule().run() },
  ],
});

const getMarkdown = () =>
  editor.storage.markdown.getMarkdown().replace(/\\\[\\\[/g, '[[').replace(/\\\]\\\]/g, ']]').replace(/\\\[/g, '[').replace(/\\\]/g, ']');

/* ---------- fonts ---------- */
var fonts = createFonts({
  api, editor, flash: (m) => flash(m), page: document.querySelector('.page'),
  getNote: () => current, getSettings: () => settings, saveSettings: () => api.setSettings(settings),
  openSettings: (tab) => openSettings(tab),
});

/* ---------- drawing (Ctrl+D) ---------- */
// every line/picture/table with where it starts on the page, so drawings can stay pinned to it.
// Lines inside blocks and lists count one by one (leaf), so a drawing pins to the exact line, not the
// whole block; the blocks and lists themselves are listed too (not leaf), for drawings pinned to them before.
// (empty = a blank line; room = space added above it so a drawing doesn't sit on it; pos = where it is in the note)
const INTO = new Set(['fold', 'bulletList', 'orderedList', 'listItem', 'blockquote']);
function blockTops() {
  const sr = $('scroll').getBoundingClientRect(), st = $('scroll').scrollTop, out = [];
  editor.state.doc.descendants((node, pos) => {
    if (!node.isBlock) return false;
    const into = INTO.has(node.type.name);
    const dom = editor.view.nodeDOM(pos);
    if (dom?.getBoundingClientRect) {
      const r = dom.getBoundingClientRect();
      if (r.height || !into) out.push({ key: node.type.name + ':' + node.textContent.slice(0, 60), top: r.top - sr.top + st, bottom: r.bottom - sr.top + st,
        empty: node.type.name === 'paragraph' && !node.childCount, room: parseFloat(dom.style?.paddingTop) || 0, pos, leaf: !into, i: out.length });
    }
    // a folded-shut block hides its lines: only the block itself counts then
    return into && !(node.type.name === 'fold' && !node.attrs.open);
  });
  return out;
}
// push the lines at these positions down by px (node decorations, so they never touch the saved text)
function makeRoom(room) {
  const decos = [];
  for (const [pos, px] of room) {
    const node = editor.state.doc.nodeAt(pos);
    if (node && px > 0) decos.push(Decoration.node(pos, pos + node.nodeSize, { style: `padding-top:${px}px` }));
  }
  editor.view.dispatch(editor.state.tr.setMeta(inkRoomKey, DecorationSet.create(editor.state.doc, decos)).setMeta('addToHistory', false));
}
const draw = createDraw({ scroll: $('scroll'), page: document.querySelector('.page'), api, flash: (m) => flash(m), blocks: blockTops, makeRoom,
  ready: () => [...editor.view.dom.querySelectorAll('img')].every((i) => i.complete) });
let inkRaf = 0;
const relayoutInk = () => { if (!inkRaf) inkRaf = requestAnimationFrame(() => { inkRaf = 0; draw.relayout(); }); };

/* ---------- saving ---------- */
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, 600);
}
async function save() {
  clearTimeout(saveTimer); saveTimer = null;
  if (!current) return;
  const text = getMarkdown();
  const n = notes.find((x) => x.name === current);
  if (n && n.text === text) return;
  try { await api.write(current, text); }
  catch { flash('Couldn’t save, trying again…'); saveTimer = setTimeout(save, 3000); return; } // disk full, file locked…: keep it and retry
  if (n) { n.text = text; n.mtime = Date.now(); }
  flash('Saved');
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
  const imgs = [...editor.view.dom.querySelectorAll('img')].filter((i) => !i.complete);
  Promise.all(imgs.map((i) => new Promise((r) => { i.addEventListener('load', r, { once: true }); i.addEventListener('error', r, { once: true }); setTimeout(r, 1500); })))
    .then(() => { if (current === n.name) put(); restoring = false; });
  if (!imgs.length) setTimeout(() => { restoring = false; }, 150);
}
$('scroll').addEventListener('scroll', rememberSpot, { passive: true });

/* ---------- notes ---------- */
async function refresh() {
  notes = await api.list();
  renderList();
}

/* ---------- note tree (subnotes + your own order) ---------- */
// parents live in .simpl/settings.json as { child: parent }; files stay flat so [[links]] keep working.
// order: the names in the order you placed them. Notes not placed yet (new ones) come first, newest first.
const parents = () => (settings.parents ||= {});
const order = () => (settings.order ||= []);
const exists = (n) => notes.some((x) => x.name === n);
const parentOf = (n) => { const p = parents()[n]; return p && exists(p) ? p : null; };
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

function renderList() {
  // (searching is Ctrl+K now, so the sidebar always shows the tree)
  const row = (n, depth) => {
    const kids = childrenOf(n.name), closed = collapsed()[n.name];
    return `<div class="item${n.name === current ? ' active' : ''}" data-name="${esc(n.name)}" data-depth="${depth}" style="padding-left:${10 + depth * 16}px">`
      + (kids.length ? `<i class="twist${closed ? '' : ' open'}" data-twist="${esc(n.name)}">▸</i>` : '<i class="dot"></i>')
      + `<span class="nm">${esc(n.name)}</span></div>`
      + (kids.length && !closed ? kids.map((k) => row(k, depth + 1)).join('') : '');
  };
  $('notes').innerHTML = topLevel().map((n) => row(n, 0)).join('');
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
  if (parent) { parents()[name] = parent; delete collapsed()[parent]; } else delete parents()[name];
  api.setSettings(settings);
  renderList();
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
  if (t.kind === 'in') { placeNote(d.name, t.ref, null, 'end'); flash(`${d.name} → under ${t.ref}`); }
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
  if (saveTimer) await save();
  if (spotT) spotNow();
  let n = notes.find((x) => nameKey(x.name) === nameKey(name));
  if (!n) { name = await api.create(name); await refresh(); n = notes.find((x) => x.name === name); }
  current = n.name;
  draw.off();
  await draw.load(current);
  fonts.applyNoteFont();
  loading = true;
  editor.commands.setContent(await api.read(current));
  loading = false;
  $('title').value = current;
  settings.last = current; api.setSettings(settings);
  renderList();
  closeUniverse();
  draw.relayout();
  restoreSpot(n);
}

async function newNote() {
  if (saveTimer) await save();
  const name = await api.create('Untitled');
  await refresh();
  await openNote(name);
  $('title').select();
}

async function renameCurrent() {
  const wanted = $('title').value.trim();
  if (!current || !wanted || wanted === current) { $('title').value = current || ''; return; }
  if (saveTimer) await save();
  draw.flush();
  const old = current;
  const name = await api.rename(old, wanted);
  if (name === old) { $('title').value = old; flash('A note with that name already exists'); return; }
  current = name; draw.rename(name); settings.last = name; api.setSettings(settings);
  // keep links pointing at the renamed note
  // (a link may be typed with the real character, e.g. [[ws26/27]] for the note "ws26∕27")
  const back = Object.fromEntries(Object.entries(LOOKALIKE).map(([a, b]) => [b, a]));
  const pat = [...old].map((c) => (back[c] ? `[${c}\\${back[c]}]` : c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('');
  const re = new RegExp(`\\[\\[${pat}(?=[\\]|#])`, 'gi');
  for (const n of notes) {
    if (n.name === old || !re.test(n.text)) continue;
    re.lastIndex = 0;
    await api.write(n.name, n.text.replace(re, `[[${name}`));
  }
  await refresh();
  if (settings.noteFonts?.[old]) { settings.noteFonts[name] = settings.noteFonts[old]; delete settings.noteFonts[old]; api.setSettings(settings); }
  for (const [c, p] of Object.entries(parents())) { if (p === old) parents()[c] = name; if (c === old) { parents()[name] = p; delete parents()[c]; } }
  api.setSettings(settings);
  if (settings.sizes?.[old]) { settings.sizes[name] = settings.sizes[old]; delete settings.sizes[old]; api.setSettings(settings); }
  if (settings.order) { settings.order = settings.order.map((n) => (n === old ? name : n)); api.setSettings(settings); }
  if (settings.spots?.[old]) { settings.spots[name] = settings.spots[old]; delete settings.spots[old]; api.setSettings(settings); }
  if (settings.writeFont?.[old]) { settings.writeFont[name] = settings.writeFont[old]; delete settings.writeFont[old]; api.setSettings(settings); }
  loading = true; editor.commands.setContent(await api.read(current)); loading = false;
  $('title').value = name;
}

$('title').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); editor.commands.focus('start'); }
});
$('title').addEventListener('blur', renameCurrent);

/* ---------- [[ link popup ---------- */
let pop = { open: false, items: [], sel: 0, query: '' };

function checkLinkPop() {
  const { $from, empty } = editor.state.selection;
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
  const c = editor.view.coordsAtPos(editor.state.selection.from);
  const h = el.offsetHeight || 260;
  el.style.left = Math.min(c.left, innerWidth - el.offsetWidth - 12) + 'px';
  el.style.top = (c.bottom + 8 + h > innerHeight - 8 ? Math.max(8, c.top - h - 8) : c.bottom + 8) + 'px';
}
$('scroll').addEventListener('scroll', placePop, { passive: true });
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
      editor.view.dispatch(editor.state.tr); // link turns from dashed to glowing
      flash(`Created “${made}”`);
      return made;
    } finally { making.delete(key); }
  })());
  return making.get(key);
}
// typed the closing ]] yourself → the note exists right away, so the Universe can connect it
function linkClosed() {
  const { $from, empty } = editor.state.selection;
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
  const { from, $from } = editor.state.selection;
  const after = $from.parent.textBetween($from.parentOffset, Math.min($from.parent.content.size, $from.parentOffset + 2), '\n', '\0');
  editor.chain().focus().insertContentAt({ from: from - pop.query.length, to: from }, name + (after === ']]' ? '' : ']]')).run();
  if (after === ']]') editor.commands.setTextSelection(editor.state.selection.from + 2);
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
$('editor').addEventListener('contextmenu', (e) => {
  const cell = e.target.closest('td, th'), pic = e.target.closest('.img-wrap');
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
});

// click a [[link]] → open (or create) that note
$('editor').addEventListener('click', (e) => {
  const l = e.target.closest('.wikilink');
  if (l && getSelection().isCollapsed) openNote(l.dataset.name);
});

/* ---------- context menu ---------- */
function showMenu(x, y, title, items) {
  const el = $('ctx');
  el.innerHTML = `<div class="t">${esc(title)}</div>` +
    items.map((it, i) => `<div data-i="${i}">${esc(it.label)}<span>${it.check ? '✓' : ''}</span></div>`).join('');
  el.style.left = x + 'px'; el.style.top = y + 'px';
  el.classList.remove('hidden');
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
    ...(parentOf(name) ? [{ label: 'Move to top level', run: () => setParent(name, null) }] : []), {
    label: 'Move to Recycle Bin',
    run: async () => {
      if (name === current) { clearTimeout(saveTimer); saveTimer = null; }
      await api.trash(name);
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
async function leaveVault() { if (saveTimer) await save(); if (spotT) spotNow(); draw.flush(); }
$('vaultBtn').addEventListener('click', async (e) => {
  e.stopPropagation();
  const r = $('vaultBtn').getBoundingClientRect(), now = await api.currentVault();
  const recent = (await api.recentVaults?.()) || [now];
  side.classList.add('keep'); // the menu sits outside the sidebar; don't let it slide away under it
  showMenu(Math.max(12, r.left), r.bottom + 6, 'Vaults', [
    ...recent.map((v) => ({
      label: v.split(/[\\/]/).pop(), check: v === now,
      run: async () => { if (v === now) return; await leaveVault(); await api.switchVault(v); start(); },
    })),
    { label: '＋ Open another folder…', run: async () => { await leaveVault(); if (await api.pickVault()) start(); } },
  ]);
});
$('changeVault').addEventListener('click', async () => {
  if (saveTimer) await save();
  $('settings').classList.add('hidden');
  if (await api.pickVault()) start();
});

/* ---------- universe ---------- */
const uni = createUniverse($('sky'), {
  onOpen: (name) => openNote(name),
  onConnect: async (from, to) => {
    if (saveTimer) await save();
    const text = await api.read(from);
    const next = text.replace(/\s*$/, '') + (text.trim() ? '\n\n' : '') + `[[${to}]]\n`;
    await api.write(from, next);
    const n = notes.find((x) => x.name === from); if (n) n.text = next;
    if (from === current) { loading = true; editor.commands.setContent(next); loading = false; }
    flash(`Linked ${from} → ${to}`);
  },
  onSize: (sizes) => { settings.sizes = sizes; api.setSettings(settings); },
  showMenu,
  elastic: () => prefs.elastic !== false,
});
async function openUniverse() {
  if (saveTimer) await save();
  await Promise.all(making.values()); await refresh(); // always draw what's really on disk
  side.classList.remove('open'); hidePop(); draw.off();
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
  getNotes: () => notes, getCurrent: () => current,
  open: (name) => openNote(name),
  onClose: () => { if (!$('uni').classList.contains('on')) editor.view.focus(); },
});

/* ---------- reading with the keyboard: Esc leaves the text, ↑ ↓ glide, Enter goes back in ---------- */
const keyScroll = createKeyScroll({
  scroll: $('scroll'), editor,
  busy: () => $('uni').classList.contains('on') || !$('settings').classList.contains('hidden') || finder.isOpen()
    || !$('ctx').classList.contains('hidden') || !$('fontPick').classList.contains('hidden'),
});

/* ---------- global keys ---------- */
addEventListener('keydown', (e) => {
  if (e.ctrlKey && e.key.toLowerCase() === 'n') { e.preventDefault(); newNote(); }
  if (e.ctrlKey && e.key.toLowerCase() === 'k') { e.preventDefault(); side.classList.remove('open'); hidePop(); finder.show(); }
  if (e.ctrlKey && e.key.toLowerCase() === 'd') { e.preventDefault(); if (!$('uni').classList.contains('on')) draw.toggle(); }
  if (e.ctrlKey && e.key.toLowerCase() === 'g') { e.preventDefault(); $('uni').classList.contains('on') ? closeUniverse() : openUniverse(); }
  if (e.key === 'Escape' && $('uni').classList.contains('on')) closeUniverse();
});
addEventListener('beforeunload', () => { if (saveTimer) save(); if (spotT) spotNow(); draw.flush(); });

/* ---------- start ---------- */
async function start() {
  const v = await api.currentVault();
  if (!v) { $('welcome').classList.remove('hidden'); return; }
  $('welcome').classList.add('hidden');
  $('vaultName').textContent = v.split(/[\\/]/).pop();
  settings = await api.getSettings();
  await fonts.load();
  current = null;
  await refresh();
  if (!notes.length) {
    await api.create('Welcome');
    await api.write('Welcome', '## Hi.\n\nThis is **wrayt**. Just write.\n\n- Ctrl+Shift+1 / 2 / 3 → headings\n- Ctrl+B → bold, Ctrl+I → italic, Ctrl+H → highlight\n- Tab / Shift+Tab → indent, sub-points\n- Type [[ to link another note\n- Type / for tables, blocks and more\n- Ctrl+N → new note, Ctrl+K → search, Ctrl+G → universe\n\nMove your mouse to the left edge to see your notes.\n');
    await refresh();
  }
  const last = notes.find((n) => n.name === settings.last);
  openNote((last || notes[0]).name);
}
$('pickVault').addEventListener('click', async () => { if (await api.pickVault()) start(); });
start();


/* ---------- updates ---------- */
api.onUpdateReady?.((v) => {
  const t = document.createElement('div');
  t.className = 'update-toast glass';
  t.innerHTML = `<span>wrayt ${v} is ready</span><button>Restart</button>`;
  t.querySelector('button').onclick = async () => { if (saveTimer) await save(); draw.flush(); api.installUpdate(); };
  document.body.append(t);
  requestAnimationFrame(() => t.classList.add('show'));
});

/* ---------- settings ---------- */
// app-wide preferences (not per vault) live in localStorage
const prefs = JSON.parse(localStorage.getItem('simpl.prefs') || '{}');
const savePrefs = () => localStorage.setItem('simpl.prefs', JSON.stringify(prefs));
function applySpell() {
  const on = !!prefs.spellcheck;
  editor.view.dom.setAttribute('spellcheck', on);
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
  if (!e.ctrlKey || $('uni').classList.contains('on')) return;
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
  const t = document.createElement('div');
  t.className = 'update-toast glass';
  t.innerHTML = `<span>${esc(text)}</span><button>${esc(button)}</button>`;
  t.querySelector('button').onclick = () => { onClick(); t.remove(); };
  document.body.append(t);
  requestAnimationFrame(() => t.classList.add('show'));
  setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 600); }, 6000);
}
// toDir: part of a batch (saved into the folder picked once, no dialog, no toast); returns the file
async function exportPdf(toDir) {
  toDir = toDir === true;
  if (exporting || !current) return;
  exporting = true;
  try {
    if (saveTimer) await save();
    draw.flush(); draw.off(); hidePop(); hideMenu();
    side.classList.remove('open');
    if (!api.exportPdf) { window.print(); return; } // browser preview
    // measure the note at 100% zoom so the PDF matches the real size
    const z = prefs.zoom || 1;
    if (z !== 1) api.setZoom(1);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const page = document.querySelector('.page');
    const inkBottom = draw.bottom();
    const height = Math.ceil(Math.max(page.offsetHeight - innerHeight * 0.4 + 80, inkBottom + 60)); // drop the empty writing space at the bottom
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
  const back = current; let done = 0;
  for (const name of list) {
    flash(`Exporting ${done + 1} / ${list.length}…`);
    await openNote(name);
    // let the pictures load so they're in the PDF
    const imgs = [...editor.view.dom.querySelectorAll('img')].filter((i) => !i.complete);
    await Promise.all(imgs.map((i) => new Promise((r) => { i.onload = i.onerror = r; setTimeout(r, 3000); })));
    if (await exportPdf(true)) done++;
  }
  if (back && back !== current) await openNote(back);
  toast(`${done} PDF${done === 1 ? '' : 's'} saved`, 'Open folder', () => api.openPdfDir());
});
