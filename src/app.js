import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import './style.css';
import { Editor, Extension } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import Placeholder from '@tiptap/extension-placeholder';
import { Markdown } from 'tiptap-markdown';
import { Plugin } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { createUniverse } from './universe.js';
import { mockApi } from './mock.js';
import { createDraw } from './draw.js';
import { createFonts } from './fonts.js';
import { isolateLine } from './lines.js';
import { createImageExtension, insertImageFiles } from './image.js';
import TextStyle from '@tiptap/extension-text-style';
import FontFamily from '@tiptap/extension-font-family';

const api = window.simpl || mockApi(); // mock only when previewed outside the desktop app
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let notes = [];          // [{name, mtime, text}]
let current = null;      // open note name
let settings = {};
let saveTimer = null, loading = false;

const noteExists = (n) => notes.some((x) => x.name.toLowerCase() === n.trim().toLowerCase());

/* ---------- editor ---------- */
const LINK_RE = /\[\[([^\]\n]+)\]\]/g;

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
              // brackets hide unless the cursor is inside the link
              const br = 'wl-br' + (sFrom <= b && sTo >= a ? ' editing' : '');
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
    StarterKit,
    Placeholder.configure({ placeholder: 'Start writing…' }),
    Markdown.configure({ html: true, linkify: false, breaks: false }),
    TextStyle, FontFamily, createImageExtension(api),
    WikiLinks, Shortcuts,
  ],
  editorProps: {
    handleKeyDown: (_, e) => linkPopKey(e),
    handlePaste: (_, e) => {
      const files = e.clipboardData?.files;
      if (!files?.length || ![...files].some((f) => f.type.startsWith('image/'))) return false;
      insertImageFiles(editor, api, files);
      return true;
    },
    handleDrop: (view, e) => {
      const files = e.dataTransfer?.files;
      if (!files?.length || ![...files].some((f) => f.type.startsWith('image/'))) return false;
      e.preventDefault();
      const at = view.posAtCoords({ left: e.clientX, top: e.clientY });
      insertImageFiles(editor, api, files, at ? at.pos : null);
      return true;
    },
  },
  onUpdate: () => { if (!loading) { scheduleSave(); linkClosed(); } checkLinkPop(); fonts?.updateLabel(); },
  onSelectionUpdate: () => { checkLinkPop(); fonts?.updateLabel(); },
});

const getMarkdown = () =>
  editor.storage.markdown.getMarkdown().replace(/\\\[\\\[/g, '[[').replace(/\\\]\\\]/g, ']]').replace(/\\\[/g, '[').replace(/\\\]/g, ']');

/* ---------- fonts ---------- */
var fonts = createFonts({
  api, editor, flash: (m) => flash(m), page: document.querySelector('.page'),
  getNote: () => current, getSettings: () => settings, saveSettings: () => api.setSettings(settings),
});

/* ---------- drawing ---------- */
const draw = createDraw({ scroll: $('scroll'), page: document.querySelector('.page'), api, flash: (m) => flash(m) });
$('drawBtn').addEventListener('click', () => draw.toggle());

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
  await api.write(current, text);
  if (n) { n.text = text; n.mtime = Date.now(); }
  flash('Saved');
}
let flashT;
function flash(msg) {
  const s = $('status'); s.textContent = msg; s.style.opacity = 1;
  clearTimeout(flashT); flashT = setTimeout(() => (s.style.opacity = 0), 1200);
}

/* ---------- notes ---------- */
async function refresh() {
  notes = await api.list();
  renderList();
}

/* ---------- note tree (subnotes) ---------- */
// parents live in .simpl/settings.json as { child: parent }; files stay flat so [[links]] keep working
const parents = () => (settings.parents ||= {});
const exists = (n) => notes.some((x) => x.name === n);
const parentOf = (n) => { const p = parents()[n]; return p && exists(p) ? p : null; };
const childrenOf = (p) => notes.filter((n) => parentOf(n.name) === p);
const isAncestor = (a, n) => { for (let p = parentOf(n); p; p = parentOf(p)) if (p === a) return true; return false; };
const collapsed = () => (settings.collapsed ||= {});

function renderList() {
  const q = $('search').value.trim().toLowerCase();
  const row = (n, depth) => {
    const kids = childrenOf(n.name), closed = collapsed()[n.name];
    return `<div class="item${n.name === current ? ' active' : ''}" draggable="true" data-name="${esc(n.name)}" style="padding-left:${10 + depth * 16}px">`
      + (kids.length ? `<i class="twist${closed ? '' : ' open'}" data-twist="${esc(n.name)}">▸</i>` : '<i class="dot"></i>')
      + `<span class="nm">${esc(n.name)}</span></div>`
      + (kids.length && !closed ? kids.map((k) => row(k, depth + 1)).join('') : '');
  };
  $('notes').innerHTML = q
    ? notes.filter((n) => n.name.toLowerCase().includes(q) || n.text.toLowerCase().includes(q)).map((n) => row(n, 0)).join('')
    : notes.filter((n) => !parentOf(n.name)).map((n) => row(n, 0)).join('');
}

function setParent(child, parent) {
  if (parent && (parent === child || isAncestor(child, parent))) return flash("Can't put a note inside its own subnote");
  dragName = null; $('dropTop').classList.remove('show', 'over');
  if (parent) { parents()[child] = parent; delete collapsed()[parent]; } else delete parents()[child];
  api.setSettings(settings);
  renderList();
  flash(parent ? `${child} → under ${parent}` : `${child} moved to top`);
}

// drag a note onto another note → subnote. Drag onto empty space / the NOTES label → top level.
let dragName = null;
$('notes').addEventListener('dragstart', (e) => {
  const d = e.target.closest('[data-name]'); if (!d) return;
  dragName = d.dataset.name;
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', dragName);
  d.classList.add('dragging');
  $('dropTop').classList.toggle('show', !!parentOf(dragName));
});
addEventListener('dragend', () => { dragName = null; $('dropTop').classList.remove('show', 'over'); document.querySelectorAll('.drop-in,.dragging').forEach((x) => x.classList.remove('drop-in', 'dragging')); $('notes').classList.remove('drop-top'); });
$('notes').addEventListener('dragover', (e) => {
  if (!dragName) return;
  e.preventDefault();
  const d = e.target.closest('[data-name]');
  document.querySelectorAll('.drop-in').forEach((x) => x !== d && x.classList.remove('drop-in'));
  if (d && d.dataset.name !== dragName) d.classList.add('drop-in');
  $('notes').classList.toggle('drop-top', !d && !!parentOf(dragName));
});
$('notes').addEventListener('drop', (e) => {
  if (!dragName) return;
  e.preventDefault();
  const d = e.target.closest('[data-name]');
  if (d && d.dataset.name !== dragName) setParent(dragName, d.dataset.name);
  else if (!d && parentOf(dragName)) setParent(dragName, null);
});
// drag out: the drop zone at the top, or anywhere outside the sidebar
$('dropTop').addEventListener('dragover', (e) => { if (dragName) { e.preventDefault(); $('dropTop').classList.add('over'); } });
$('dropTop').addEventListener('dragleave', () => $('dropTop').classList.remove('over'));
$('dropTop').addEventListener('drop', (e) => { if (!dragName) return; e.preventDefault(); e.stopPropagation(); setParent(dragName, null); });
addEventListener('dragover', (e) => { if (dragName && !e.target.closest('#side')) e.preventDefault(); }, true);
addEventListener('drop', (e) => {
  if (!dragName || e.target.closest('#side')) return;
  e.preventDefault(); e.stopPropagation(); // don't drop the note name into the text
  if (parentOf(dragName)) setParent(dragName, null);
}, true);
// keep the sidebar open while dragging
$('side').addEventListener('dragenter', () => $('side').classList.add('open'));

async function openNote(name) {
  if (saveTimer) await save();
  let n = notes.find((x) => x.name.toLowerCase() === name.toLowerCase());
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
  $('scroll').scrollTop = 0;
  if (!n.text) $('title').focus(); else editor.commands.focus('start');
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
  const re = new RegExp(`\\[\\[${old.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=[\\]|#])`, 'gi');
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
  const typed = m[1].trim(), q = typed.toLowerCase();
  const others = notes.filter((n) => n.name !== current);
  // best matches first: starts-with, then contains
  const starts = others.filter((n) => n.name.toLowerCase().startsWith(q));
  const contains = others.filter((n) => !n.name.toLowerCase().startsWith(q) && n.name.toLowerCase().includes(q));
  const items = [...starts, ...contains].slice(0, 7).map((n) => n.name);
  const exact = items.some((n) => n.toLowerCase() === q);
  // a brand-new name goes first, unless an existing note starts with what you typed
  if (typed && !exact) starts.length ? items.push({ create: typed }) : items.unshift({ create: typed });
  pop.items = items; pop.sel = Math.min(pop.sel, items.length - 1); pop.open = items.length > 0;
  if (!pop.open) return hidePop();
  const c = editor.view.coordsAtPos($from.pos);
  const el = $('linkPop');
  el.innerHTML = items.map((it, i) => typeof it === 'string'
    ? `<div data-i="${i}" class="${i === pop.sel ? 'sel' : ''}"><span>${esc(it)}</span></div>`
    : `<div data-i="${i}" class="create${i === pop.sel ? ' sel' : ''}"><span>＋ ${esc(it.create)}</span><em>new note</em></div>`).join('')
    + `<p class="pop-hint">Enter link · Ctrl+Enter link &amp; open · Esc</p>`;
  el.style.left = c.left + 'px'; el.style.top = c.bottom + 8 + 'px';
  el.classList.remove('hidden');
}
// one note per new link, however it was made (popup or typing ]] yourself)
const making = new Map();
function ensureNote(name) {
  const key = name.trim().toLowerCase();
  if (!key || notes.some((n) => n.name.toLowerCase() === key)) return Promise.resolve(null);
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
function hidePop() { pop.open = false; pop.sel = 0; pop.query = ''; $('linkPop').classList.add('hidden'); }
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
const hideMenu = () => $('ctx').classList.add('hidden');
addEventListener('mousedown', (e) => { if (!e.target.closest('#ctx')) hideMenu(); });

/* ---------- sidebar ---------- */
const side = $('side');
const openSide = () => side.classList.add('open');
$('edge').addEventListener('mouseenter', openSide);
$('grip').addEventListener('mouseenter', openSide);
side.addEventListener('mouseleave', () => { if (document.activeElement !== $('search')) side.classList.remove('open'); });
$('search').addEventListener('input', renderList);
$('search').addEventListener('blur', () => { if (!side.matches(':hover')) side.classList.remove('open'); });
$('notes').addEventListener('click', (e) => {
  const t = e.target.closest('[data-twist]');
  if (t) { const n = t.dataset.twist; collapsed()[n] ? delete collapsed()[n] : (collapsed()[n] = true); api.setSettings(settings); renderList(); return; }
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
      api.setSettings(settings);
      await refresh();
      if (name === current) { current = null; notes.length ? openNote(notes[0].name) : newNote(); }
    },
  }]);
});
$('newNote').addEventListener('click', newNote);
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
});
async function openUniverse() {
  if (saveTimer) await save();
  await Promise.all(making.values()); await refresh(); // always draw what's really on disk
  side.classList.remove('open'); hidePop(); draw.off();
  uni.setData(notes, settings.sizes || {}, parents());
  uni.start();
  $('uni').classList.add('on');
  // show the hint briefly, then fade it out
  const tip = document.querySelector('.uni-tip');
  tip.classList.remove('gone'); clearTimeout(tipT);
  tipT = setTimeout(() => tip.classList.add('gone'), 3000);
}
let tipT;
function closeUniverse() { $('uni').classList.remove('on'); uni.stop(); }
$('openUni').addEventListener('click', openUniverse);
$('backBtn').addEventListener('click', closeUniverse);
$('fitBtn').addEventListener('click', () => uni.center());

/* ---------- global keys ---------- */
addEventListener('keydown', (e) => {
  if (e.ctrlKey && e.key.toLowerCase() === 'n') { e.preventDefault(); newNote(); }
  if (e.ctrlKey && e.key.toLowerCase() === 'k') { e.preventDefault(); openSide(); $('search').focus(); }
  if (e.ctrlKey && e.key.toLowerCase() === 'd') { e.preventDefault(); if (!$('uni').classList.contains('on')) draw.toggle(); }
  if (e.ctrlKey && e.key.toLowerCase() === 'g') { e.preventDefault(); $('uni').classList.contains('on') ? closeUniverse() : openUniverse(); }
  if (e.key === 'Escape' && $('uni').classList.contains('on')) closeUniverse();
});
addEventListener('beforeunload', () => { if (saveTimer) save(); draw.flush(); });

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
    await api.write('Welcome', '## Hi.\n\nThis is **wrayt**. Just write.\n\n- Ctrl+Shift+1 / 2 / 3 → headings\n- Ctrl+B → bold, Ctrl+I → italic\n- Type [[ to link another note\n- Ctrl+N → new note, Ctrl+K → search, Ctrl+G → universe\n\nMove your mouse to the left edge to see your notes.\n');
    await refresh();
  }
  const last = notes.find((n) => n.name === settings.last);
  openNote((last || notes[0]).name);
}
$('pickVault').addEventListener('click', async () => { if (await api.pickVault()) start(); });
start();

$('openFonts').addEventListener('click', () => { side.classList.remove('open'); fonts.open('mine'); });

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
async function openSettings() {
  side.classList.remove('open');
  $('setVault').textContent = (await api.currentVault()) || '';
  $('setVersion').textContent = api.version ? 'wrayt ' + (await api.version()) : 'wrayt (preview)';
  $('settings').classList.remove('hidden');
}
$('openSettings').addEventListener('click', openSettings);
$('setBtn').addEventListener('click', openSettings);
addEventListener('keydown', (e) => { if (e.ctrlKey && e.key === ',') { e.preventDefault(); openSettings(); } });
document.querySelector('.set-tabs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-tab]'); if (!b) return;
  document.querySelectorAll('.set-tabs button').forEach((x) => x.classList.toggle('on', x === b));
  document.querySelectorAll('[data-pane]').forEach((p) => p.classList.toggle('hidden', p.dataset.pane !== b.dataset.tab));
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
async function exportPdf() {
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
    const ink = document.getElementById('ink');
    const inkBottom = ink ? Math.max(0, ...[...ink.querySelectorAll('path')].map((p) => p.getBBox().y + p.getBBox().height)) : 0;
    const height = Math.ceil(Math.max(page.offsetHeight - innerHeight * 0.4 + 80, inkBottom + 60)); // drop the empty writing space at the bottom
    document.documentElement.style.setProperty('--pdf-h', height + 'px'); // clip so nothing spills onto a 2nd page
    editor.commands.blur(); window.getSelection()?.removeAllRanges(); // no caret in the PDF
    let file;
    try { file = await api.exportPdf(current, $('scroll').clientWidth, height); }
    finally { document.documentElement.style.removeProperty('--pdf-h'); if (z !== 1) api.setZoom(z); }
    if (!file) return;
    const t = document.createElement('div');
    t.className = 'update-toast glass';
    t.innerHTML = `<span>PDF saved</span><button>Open</button>`;
    t.querySelector('button').onclick = () => { api.openPdf(); t.remove(); };
    document.body.append(t);
    requestAnimationFrame(() => t.classList.add('show'));
    setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 600); }, 6000);
  } catch (err) {
    flash('PDF export failed');
  } finally { exporting = false; }
}
$('exportPdf').addEventListener('click', exportPdf);
addEventListener('keydown', (e) => { if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'p') { e.preventDefault(); exportPdf(); } });
