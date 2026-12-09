import { isolateLine } from './lines.js';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
// Font toolbar, picker and library.
// Selected text → that text gets the font. Nothing selected → the whole note gets it.
const BUILTIN = ['Inter', 'Georgia', 'Times New Roman', 'Segoe UI', 'Arial', 'Courier New'];
const CATS = [['mine', 'Your fonts'], ['all', 'All'], ['sans-serif', 'Sans'], ['serif', 'Serif'], ['display', 'Display'], ['handwriting', 'Handwriting'], ['monospace', 'Mono']];
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// CSS value for a family name; quoted only if it needs it
export const cssFamily = (f) => (/^[a-z][a-z ]*$/i.test(f) ? f : `"${f.replace(/"/g, '')}"`);
const stack = (f) => `${cssFamily(f)}, Inter, system-ui, sans-serif`;

export function createFonts({ api, editor, getNote, getSettings, saveSettings, flash, page, openSettings }) {
  let installed = [];          // family names from the vault
  let catalog = null, cat = 'all', shown = 60;
  let removable = new Set();
  const previewed = new Set();

  async function loadInstalled() {
    const list = await api.installedFonts();
    for (const f of list) {
      for (const file of f.files) {
        try {
          const face = new FontFace(f.family, file.data, {
            weight: file.weight || '400', style: file.style || 'normal', ...(file.unicodeRange ? { unicodeRange: file.unicodeRange } : {}),
          });
          document.fonts.add(await face.load());
        } catch {}
      }
    }
    installed = list.map((f) => f.family).sort((a, b) => a.localeCompare(b));
    removable = new Set(installed);
  }

  /* ---- note font ---- */
  const noteFont = () => getSettings().noteFonts?.[getNote()] || 'Inter';
  function applyNoteFont() { page.style.fontFamily = stack(noteFont()); updateLabel(); }

  function selectionFont() {
    const { empty } = editor.state.selection;
    const f = editor.getAttributes('textStyle').fontFamily;
    return f ? f.replace(/^"|"$/g, '').split(',')[0].trim() : null;
  }
  function updateLabel() {} // the font name used to show in the sidebar; Ctrl+F shows it in the picker now

  // The font you picked last keeps going: an empty line you click into writes in it too
  // (a font on an empty line only lives in the cursor and was lost on every click before).
  const writeFonts = () => (getSettings().writeFont ||= {});
  function remember(family) {
    if (family && family !== noteFont()) writeFonts()[getNote()] = family; else delete writeFonts()[getNote()];
    saveSettings();
  }
  function stick() {
    const { selection, storedMarks } = editor.state;
    const f = writeFonts()[getNote()];
    if (!f || !selection.empty) return;
    const { $from } = selection;
    if (!$from.parent.isTextblock || $from.parent.content.size || $from.parent.type.spec.code) return;
    if (storedMarks?.some((m) => m.type.name === 'textStyle' && m.attrs.fontFamily)) return;
    editor.commands.setFontFamily(cssFamily(f));
    updateLabel();
  }

  let scope = 'line';
  function useFont(family) {
    const sel = editor.state.selection;
    if (scope === 'note' && sel.empty) delete writeFonts()[getNote()];
    else remember(family);
    if (!sel.empty) {
      if (family === noteFont()) editor.chain().focus().unsetFontFamily().run();
      else editor.chain().focus().setFontFamily(cssFamily(family)).run();
    } else if (scope === 'line') {
      // no selection → only the current line
      isolateLine(editor);
      const { $from, from } = editor.state.selection;
      const a = $from.start(), b = $from.end();
      const unset = family === noteFont();
      let c = editor.chain().focus();
      if (b > a) c = c.setTextSelection({ from: a, to: b });
      c = unset ? c.unsetFontFamily() : c.setFontFamily(cssFamily(family));
      if (b > a) c = c.setTextSelection(from);
      c.run();
      if (!unset) editor.chain().setFontFamily(cssFamily(family)).run(); // keep typing in this font
    } else {
      const s = getSettings();
      s.noteFonts = s.noteFonts || {};
      if (family === 'Inter') delete s.noteFonts[getNote()]; else s.noteFonts[getNote()] = family;
      saveSettings();
      applyNoteFont();
    }
    hidePicker();
    updateLabel();
  }

  /* ---- live preview: while you move through the list, the text shows the font before you pick it ---- */
  // (a decoration, so nothing in the note changes until you press Enter / click; Esc puts it all back)
  const pvKey = new PluginKey('fontPreview');
  editor.registerPlugin(new Plugin({
    key: pvKey,
    state: { init: () => DecorationSet.empty, apply: (tr, set) => (tr.getMeta(pvKey) !== undefined ? tr.getMeta(pvKey) : set.map(tr.mapping, tr.doc)) },
    props: { decorations: (st) => pvKey.getState(st) },
  }));
  let previewing = false;
  function preview(family) {
    const { state, view } = editor;
    if (!family) {
      if (!previewing) return;
      previewing = false;
      view.dispatch(state.tr.setMeta(pvKey, DecorationSet.empty).setMeta('addToHistory', false));
      applyNoteFont();
      return;
    }
    previewing = true;
    document.documentElement.style.setProperty('--fp-font', stack(family));
    const sel = state.selection, decos = [];
    page.style.fontFamily = stack(noteFont());
    if (!sel.empty) decos.push(Decoration.inline(sel.from, sel.to, { class: 'fp-preview' }));
    else if (scope === 'line' && sel.$from.depth >= 1) decos.push(Decoration.node(sel.$from.before(), sel.$from.after(), { class: 'fp-preview' }));
    else page.style.fontFamily = stack(family); // whole note
    view.dispatch(state.tr.setMeta(pvKey, DecorationSet.create(state.doc, decos)).setMeta('addToHistory', false));
  }

  /* ---- Ctrl+F: the picker opens right at your cursor ---- */
  const refreshBar = () => { if ($('fontPick').classList.contains('hidden')) preview(null); };
  let pick = -1; // highlighted font (keyboard)
  const rows = () => [...$('fpList').querySelectorAll('[data-font]')];
  const paintPick = () => rows().forEach((d, i) => {
    d.classList.toggle('sel', i === pick);
    if (i === pick) { d.scrollIntoView({ block: 'nearest' }); preview(d.dataset.font); }
  });
  $('fpList').addEventListener('mouseover', (e) => {
    const d = e.target.closest('[data-font]'); if (!d) return;
    const i = rows().indexOf(d); if (i !== pick) { pick = i; paintPick(); }
  });

  /* ---- picker ---- */
  function showPicker() {
    const p = $('fontPick');
    $('fpHint').innerHTML = editor.state.selection.empty
      ? `<span class="scope${scope === 'line' ? ' on' : ''}" data-scope="line">This line</span><span class="scope${scope === 'note' ? ' on' : ''}" data-scope="note">Whole note</span>`
      : 'Font for the selected text';
    const cur = selectionFont() || noteFont();
    const row = (f, removable) => `<div data-font="${esc(f)}" ${removable ? 'data-removable="1"' : ''} style="font-family:${esc(stack(f))}">${esc(f)}<span>${f === cur ? '✓' : ''}</span></div>`;
    $('fpList').innerHTML = (installed.length ? `<div class="lbl">Your fonts</div>` + installed.map((f) => row(f, true)).join('') : '')
      + `<div class="lbl">Built in</div>` + BUILTIN.map((f) => row(f)).join('');
    const wasOpen = !p.classList.contains('hidden');
    p.classList.remove('hidden');
    pick = Math.max(0, rows().findIndex((d) => d.dataset.font === cur)); paintPick();
    if (wasOpen) return; // switching line ⇄ note: it stays where it is
    // below the cursor (above it near the bottom of the window); the picker is CSS-zoomed, so left/top count in zoomed pixels
    const c = editor.view.coordsAtPos(editor.state.selection.head);
    const z = parseFloat(getComputedStyle(p).zoom) || 1;
    const { width: w, height: h } = p.getBoundingClientRect();
    const top = c.bottom + 10 + h > innerHeight - 12 ? Math.max(12, c.top - h - 10) : c.bottom + 10;
    p.style.left = Math.max(12, Math.min(innerWidth - w - 12, c.left - 12)) / z + 'px';
    p.style.top = top / z + 'px';
  }
  function hidePicker() { $('fontPick').classList.add('hidden'); refreshBar(); }
  const isOpen = () => !$('fontPick').classList.contains('hidden');
  // while it's open: ↑ ↓ pick, Enter use, Tab this line ⇄ whole note, Esc close (the text keeps its cursor)
  addEventListener('keydown', (e) => {
    if (!isOpen()) return;
    const n = rows().length, stop = () => { e.preventDefault(); e.stopPropagation(); };
    if (e.key === 'ArrowDown') { stop(); pick = (pick + 1) % n; paintPick(); }
    else if (e.key === 'ArrowUp') { stop(); pick = (pick - 1 + n) % n; paintPick(); }
    else if (e.key === 'Enter') { stop(); const d = rows()[pick]; if (d) useFont(d.dataset.font); }
    else if (e.key === 'Tab') { stop(); if (editor.state.selection.empty) { scope = scope === 'line' ? 'note' : 'line'; showPicker(); } }
    else if (e.key === 'Escape') { stop(); hidePicker(); editor.view.focus(); }
    else if (!(e.ctrlKey && e.key.toLowerCase() === 'f')) hidePicker(); // any other key: back to typing
  }, true);
  addEventListener('keydown', (e) => {
    if (!e.ctrlKey || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'f') return;
    e.preventDefault();
    if (isOpen()) return hidePicker();
    if (!editor.isFocused) editor.view.focus();
    showPicker();
  });
  $('fontPick').addEventListener('mousedown', (e) => e.preventDefault());
  $('fpHint').addEventListener('click', (e) => { const s = e.target.closest('[data-scope]'); if (s) { scope = s.dataset.scope; showPicker(); } });
  $('fpList').addEventListener('click', (e) => { const d = e.target.closest('[data-font]'); if (d) useFont(d.dataset.font); });
  $('fpList').addEventListener('contextmenu', async (e) => {
    const d = e.target.closest('[data-removable]'); if (!d) return;
    e.preventDefault();
    const f = d.dataset.font;
    if (!confirm(`Remove “${f}” from this vault? Text using it falls back to Inter.`)) return;
    await api.removeFont(f);
    installed = installed.filter((x) => x !== f);
    flash(`Removed ${f}`); showPicker();
  });
  addEventListener('mousedown', (e) => {
    if (!e.target.closest('#fontPick')) hidePicker();
  });
  $('uploadFonts').addEventListener('click', async () => {
    hidePicker();
    const added = await api.uploadFonts();
    if (!added.length) return;
    await loadInstalled();
    flash(`Added ${added.join(', ')}`);
    showPicker();
  });

  /* ---- library (lives in Settings → Fonts) ---- */
  $('getFonts').addEventListener('click', () => openLibrary('all'));
  $('libCats').innerHTML = CATS.map(([k, l]) => `<button data-cat="${k}" class="${k === cat ? 'on' : ''}">${l}</button>`).join('');
  $('libCats').addEventListener('click', (e) => {
    const b = e.target.closest('[data-cat]'); if (!b) return;
    cat = b.dataset.cat; shown = 60;
    $('libCats').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
    renderLib();
  });
  $('libSearch').addEventListener('input', () => { shown = 60; renderLib(); });
  $('libList').addEventListener('scroll', (e) => {
    const l = e.target;
    if (l.scrollTop + l.clientHeight > l.scrollHeight - 300) { shown += 60; renderLib(true); }
  });

  // open Settings on the Fonts tab
  function openLibrary(tab) {
    hidePicker();
    if (typeof tab === 'string') { cat = tab; shown = 60; $('libCats').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x.dataset.cat === cat)); }
    openSettings('fonts');
  }
  // called when the Fonts tab shows
  async function showPane() {
    if (catalog || cat === 'mine') { renderLib(); if (catalog) return; }
    else $('libList').innerHTML = `<div class="lib-msg">Loading fonts…</div>`;
    try { catalog = await api.fontCatalog(); renderLib(); }
    catch { if (cat !== 'mine') $('libList').innerHTML = `<div class="lib-msg">Couldn’t reach the font library. Check your internet connection.</div>`; }
  }

  // previews load straight from the CDN, only for rows on screen
  const io = new IntersectionObserver((entries) => entries.forEach((en) => {
    if (!en.isIntersecting) return;
    const { id, family } = en.target.dataset;
    io.unobserve(en.target);
    if (previewed.has(id) || installed.includes(family)) return;
    previewed.add(id);
    new FontFace(`preview-${id}`, `url(https://cdn.jsdelivr.net/fontsource/fonts/${id}@latest/latin-400-normal.woff2)`)
      .load().then((f) => document.fonts.add(f)).catch(() => {});
  }), { root: $('libList'), rootMargin: '200px' });

  function renderLib(keepScroll) {
    const q = $('libSearch').value.trim().toLowerCase();
    if (cat === 'mine') {
      const mine = [...installed.map((f) => [f, true]), ...BUILTIN.map((f) => [f, false])].filter(([f]) => !q || f.toLowerCase().includes(q));
      $('libList').innerHTML = mine.map(([f, own]) => `<div class="lib-row" data-family="${esc(f)}">
        <div style="min-width:0"><div class="lib-name" style='font-family:${esc(stack(f))}'>${esc(f)}</div><div class="lib-cat">${own ? 'In your vault' : 'Built in'}</div></div>
        ${own ? '<button class="remove">Remove</button>' : ''}</div>`).join('')
        + `<div class="lib-msg">${installed.length ? '' : 'No fonts added yet. '}Browse “All” to add fonts, or <a href="#" id="libUpload">upload a font file</a>.</div>`;
      return;
    }
    if (!catalog) return;
    const list = catalog.filter((f) => (cat === 'all' || f.category === cat) && (!q || f.family.toLowerCase().includes(q)));
    const el = $('libList'), top = el.scrollTop;
    el.innerHTML = list.slice(0, shown).map((f) => {
      const has = installed.includes(f.family);
      const face = has ? stack(f.family) : `"preview-${f.id}", Inter`;
      return `<div class="lib-row" data-id="${esc(f.id)}" data-family="${esc(f.family)}">
        <div style="min-width:0"><div class="lib-name" style='font-family:${esc(face)}'>${esc(f.family)}</div><div class="lib-cat">${esc(f.category.replace('-', ' '))}</div></div>
        <button class="${has ? 'added' : ''}">${has ? 'Added ✓' : 'Add'}</button></div>`;
    }).join('') || `<div class="lib-msg">No fonts match.</div>`;
    if (keepScroll) el.scrollTop = top;
    el.querySelectorAll('.lib-row').forEach((r) => io.observe(r));
  }
  $('libList').addEventListener('click', async (e) => {
    if (e.target.id === 'libUpload') { e.preventDefault(); $('uploadFonts').click(); return; }
    const b = e.target.closest('.lib-row button'); if (!b || b.classList.contains('added')) return;
    const row = b.closest('.lib-row');
    if (b.classList.contains('remove')) {
      const f = row.dataset.family;
      if (!confirm(`Remove “${f}” from this vault? Text using it falls back to Inter.`)) return;
      await api.removeFont(f); installed = installed.filter((x) => x !== f); flash(`Removed ${f}`); renderLib(); return;
    }
    b.textContent = 'Adding…'; b.disabled = true;
    try {
      const fam = await api.downloadFont(row.dataset.id);
      await loadInstalled();
      b.textContent = 'Added ✓'; b.classList.add('added');
      row.querySelector('.lib-name').style.fontFamily = stack(fam);
      flash(`${fam} added`);
    } catch {
      b.textContent = 'Failed — retry'; b.disabled = false;
    }
  });

  return {
    open: openLibrary,
    showPane,
    load: loadInstalled,
    applyNoteFont,
    stick,
    updateLabel: () => { updateLabel(); refreshBar(); },
  };
}
