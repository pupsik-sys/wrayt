// The vault can live in the folder of Google Drive, OneDrive … (found by electron/cloud.js), and other computers write
// in it too. This is the page's side of that:
//  · which text every open note, note window and canvas is based on, so the main process notices when the file holds
//    something else by now (electron/files.js keeps that version, nothing is overwritten)
//  · taking in what changed on another computer, without moving the cursor
//  · the page that waits for the drive, the row in the settings, and moving the vault there
import { createDocument } from '@tiptap/core';
import { parse, serialize } from './canvas-model.js';
import './cloud.css';

const $ = (id) => document.getElementById(id);
const lf = (s) => s.replace(/\r\n?/g, '\n');
const same = (a, b) => a === b || (typeof a === 'string' && typeof b === 'string' && lf(a) === lf(b));
const DRIVE = 'https://www.google.com/drive/download/';

// where two lists of paragraphs differ: [[from, to, from there, to there], …]
function changes(a, b) {
  let s = 0, x = a.length, y = b.length;
  while (s < x && s < y && a[s].eq(b[s])) s++;
  while (x > s && y > s && a[x - 1].eq(b[y - 1])) { x--; y--; }
  const n = x - s, m = y - s, w = m + 1, out = []; if (!n && !m) return out;
  if (n * m > 1e6) return [[s, x, s, y]]; // (two very different long notes: exchange it all)
  const same = (i, j) => a[s + i].eq(b[s + j]), len = new Uint16Array((n + 1) * w); // len: how many paragraphs stay from here on
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) len[i * w + j] = same(i, j) ? len[(i + 1) * w + j + 1] + 1 : Math.max(len[(i + 1) * w + j], len[i * w + j + 1]);
  for (let i = 0, j = 0; i < n || j < m;) {
    const i0 = i, j0 = j;
    while ((i < n || j < m) && !(i < n && j < m && same(i, j))) if (j >= m || (i < n && len[(i + 1) * w + j] >= len[i * w + j + 1])) i++; else j++;
    if (i > i0 || j > j0) out.push([s + i0, s + i, s + j0, s + j]); else { i++; j++; }
  }
  return out;
}
// put a newer text of the same note into its editor: only what differs is exchanged, so the cursor, undo and what you're
// looking at stay where they are
export function takeText(editor, text, scroll) {
  const { view, state } = editor, tr = state.tr, old = state.doc, next = createDocument(editor.storage.markdown.parser.parse(text), editor.schema);
  const list = changes(old.content.content, next.content.content), pos = (doc, i) => { let p = 0; while (i) p += doc.child(--i).nodeSize; return p; };
  if (!list.length) return;
  for (const [a0, a1, b0, b1] of list.reverse()) {
    const p = pos(old, a0), q = pos(next, b0), was = old.slice(p, pos(old, a1)).content, now = next.slice(q, pos(next, b1)).content, from = was.findDiffStart(now);
    let { a, b } = was.findDiffEnd(now); const over = from - Math.min(a, b); if (over > 0) { a += over; b += over; }
    tr.replace(p + from, p + a, next.slice(q + from, q + b));
  }
  if (!tr.doc.eq(next)) tr.replaceWith(0, tr.doc.content.size, next.content); // (a difference that doesn't fit in such cuts)
  const r = scroll?.getBoundingClientRect(), at = r && view.posAtCoords({ left: r.left + r.width / 2, top: r.top + 60 })?.pos, y = at !== undefined && view.coordsAtPos(at).top;
  view.dispatch(tr.setMeta('addToHistory', false));
  if (y) scroll.scrollTop += view.coordsAtPos(tr.mapping.map(at)).top - y;
}

// app: { editor, flash, notes(), canvases(), current(), canvas(), busy(), refresh(), leaveAll(), leave(), start(), menu(x, y),
//        load(fn), follow(name), settings(s), open(name), openCanvas(name) }
export function createCloud(api, app) {
  /* ---------- what every open text is based on ---------- */
  let page = '';            // the note on the writing page, as its file was last read or saved
  let board = '', plain;    // the open canvas · plain: how wrayt itself would write that same file
  const wins = new Map();   // the notes in windows on the canvas
  const dark = new Set();   // notes that couldn't be read when that canvas wanted to show them
  // sends a text to its file, together with what it's based on. → was it saved (false: not yet, the main process keeps trying)
  async function send(write, name, text, was, back) { try { return !(await write(name, text, was))?.later; } catch (e) { back(); throw e; } }
  const savePage = (name, text) => { const was = page; page = text; return send(api.write, name, text, was, () => { if (page === text) page = was; }); };
  const saveWindow = (name, text) => { const was = wins.get(name); wins.set(name, text); return send(api.write, name, text, was, () => { if (wins.get(name) === text) wins.set(name, was); }); };
  async function saveCanvas(name, text) { // (null: nothing was changed on it)
    if (text === board) return null;
    if (plain === undefined) try { plain = serialize(parse(board)); } catch { plain = null; }
    if (text === plain) return null;
    const was = board; board = text; plain = null;
    return send(api.writeCanvas, name, text, was, () => { if (board === text) board = was; });
  }
  function canvasOpened(text) { board = text; plain = undefined; dark.clear(); for (const n of app.notes()) if (n.unread) dark.add(n.name); hazy(); }
  const hazy = () => document.body.classList.toggle('cloud-unread', app.notes().some((n) => n.unread)); // (an empty window says why, see cloud.css)

  /* ---------- one quiet line ---------- */
  const line = document.createElement('div'); line.className = 'cloud-say'; line.setAttribute('role', 'status'); document.body.append(line);
  let lineT;
  function say(text, ms = 9000) { line.textContent = text; line.classList.add('show'); clearTimeout(lineT); lineT = setTimeout(() => line.classList.remove('show'), ms); }

  /* ---------- news from the main process ---------- */
  let away = false, todo = {}, soonT = null, where = '';
  const soon = (ms) => { if (!soonT) soonT = setTimeout(take, ms); };
  api.onVault?.((e) => {
    if (e.type === 'back' || e.thoughts || e.thought) app.thoughts?.();
    if (e.type === 'other' && e.thought) return say('A thought was also changed on another computer. Both are in Catch.');
    if (e.type === 'later' && /^\d{4}(-\d\d){2}-\d{6}-/.test(e.name)) e.name = 'Catch';
    if (e.type === 'outside') { todo = { files: todo.files || !!(e.notes?.length || e.gone?.length || e.canvases?.length), settings: todo.settings || e.settings, pictures: todo.pictures || e.pictures }; soon(120); }
    if (e.type === 'other') { say(`“${e.name}” was also changed on another computer. That version is kept as “${e.as}”.`); todo.files = true; soon(120); }
    if (e.type === 'gone') { away = true; say(`${where || 'Your vault folder'} isn’t there right now. Just keep writing: your text is safe, and gets saved as soon as it’s back.`, 14000); }
    if (e.type === 'later' && !away) say(`“${e.name}” can’t be saved right now. Your text is safe, wrayt keeps trying.`);
    if (e.type === 'saved') { line.classList.remove('show'); app.flash('Saved'); todo.pictures = true; soon(120); }
    if (e.type === 'back') { away = false; line.classList.remove('show'); todo = { files: true, settings: true, pictures: true }; soon(120); }
  });
  // another computer changed something: show it, but never in the middle of what you're doing here
  async function take() {
    soonT = null; if (away) return; // ('back' starts it again)
    if (app.busy()) return soon(500);
    const t = todo; todo = {};
    const later = () => { todo = { ...t, ...todo }; soon(1000); };
    if (t.settings) try { app.settings(await api.getSettings()); } catch { return later(); }
    if (t.pictures) for (const i of document.images) if (i.complete && !i.naturalWidth && i.src.startsWith('vault:')) i.src = i.getAttribute('src'); // pictures that arrived after their note
    if (!t.files) return;
    const was = { page, board, wins: new Map(wins), names: new Set(app.notes().map((n) => n.name)) };
    try { await app.refresh(); hazy(); } catch { return later(); }
    if (app.busy()) return later(); // (you started typing meanwhile)
    const notes = app.notes(), current = app.current(), canvas = app.canvas();
    if (current && page === was.page) {
      const n = notes.find((x) => x.name === current);
      if (n) { if (!n.unread && !same(n.text, page)) { page = n.text; app.load(() => takeText(app.editor, n.text, $('scroll'))); } }
      else {
        const now = page.trim() && notes.find((x) => !was.names.has(x.name) && same(x.text, page));
        if (now) app.follow(now.name); // it got a new name there
        else if (was.names.has(current)) say(`“${current}” was deleted on another computer. If you go on writing, it comes back.`);
      }
    }
    if (!canvas.isOpen) return;
    const c = app.canvases().find((x) => x.name === canvas.name);
    const again = async (text) => { try { await canvas.open(canvas.name, text); canvasOpened(text); } catch {} }; // (a damaged or half-arrived file: what's open stays)
    if (c && !c.unread && board === was.board && !same(c.text, board)) return again(c.text);
    // notes that can be read now, or are new: does a window wait for one?
    for (const n of notes) if (!was.names.has(n.name)) dark.add(n.name);
    const lit = notes.filter((n) => dark.has(n.name) && !n.unread).map((n) => n.name);
    if (lit.length && canvas.isTyping()) { todo.files = true; soon(3000); }
    else if (lit.length) { for (const n of lit) dark.delete(n); if (parse(board).items.some((it) => lit.includes(it.note))) return again(board); }
    for (const [name, text] of was.wins) {
      const n = notes.find((x) => x.name === name);
      if (n && !n.unread && wins.get(name) === text && !same(n.text, text)) { wins.set(name, n.text); canvas.noteChanged(name, n.text); }
    }
  }

  /* ---------- the vault's folder isn't there (yet) ---------- */
  let waitT = null;
  const wait = async (slow) => {
    clearTimeout(waitT);
    const m = await api.missingVault?.(); if (!m) return false;
    $('waitText').textContent = slow ? `Your vault “${m.name}” is opening. This can take a moment.`
      : m.cloud && !m.running ? `Your vault is in ${m.cloud}, and ${m.cloud} isn’t running yet. It opens by itself as soon as it’s there.`
      : m.cloud ? `${m.cloud} is running, but your vault “${m.name}” isn’t in it right now. It may still be loading.`
      : `The folder of your vault “${m.name}” isn’t there right now. If it’s on another drive, connect it and your vault opens by itself.`;
    $('waitPath').textContent = m.cloud ? '' : m.path;
    $('waitKept').textContent = m.kept ? 'What you wrote last is kept safe on this computer until then.' : '';
    $('waiting').classList.remove('hidden');
    waitT = setTimeout(async () => { if (slow || (await api.currentVault().catch(() => null))) app.start(); else wait(); }, 2000);
    return true;
  };
  $('waitOther').addEventListener('click', (e) => { e.stopPropagation(); const r = $('waitOther').getBoundingClientRect(); app.menu(r.left, r.bottom + 8); });
  async function arrived(vault) {
    clearTimeout(waitT); away = false; todo = {}; if (!$('waiting').classList.contains('hidden')) { $('waiting').classList.add('hidden'); $('ctx').classList.add('hidden'); }
    where = (await api.vaultClouds?.())?.[vault] || '';
  }
  // notes that were here before and aren't now: the drive is there, but still busy finding its files (for 10 s at most)
  let looks = 0;
  const stillEmpty = async (vault) => !!(await api.vaultClouds?.())?.[vault] && looks++ < 5;
  // what couldn't be saved last time is put back into the vault, and said where it is
  let kept = [];
  const restore = async () => { kept.push(...(await api.restoreVault?.()) || []); };
  function restored() {
    const list = kept; kept = []; if (!list.length) return;
    const said = (x) => (x.thought ? 'Catch' : `“${x.as || x.name}”`), one = list[0], name = one.as || one.name, t = document.createElement('div'); t.className = 'update-toast glass cloud-back';
    const text = document.createElement('span'); text.textContent = `What you wrote last couldn’t be saved at the time. It’s back, in ${[...new Set(list.map(said))].join(', ')}.`;
    const button = (label, run) => { const b = document.createElement('button'); b.textContent = label; b.onclick = () => { t.remove(); run?.(); }; return b; };
    t.append(text, button('Open', () => (one.thought ? app.openThoughts() : one.canvas ? app.openCanvas(name) : app.open(name))), button('OK'));
    document.body.append(t); requestAnimationFrame(() => t.classList.add('show'));
  }

  // something goes to the Recycle Bin, or into the vault's own bin on a drive that has none. → did it work
  async function bin(going) {
    try { if ((await going)?.folder) say('There’s no Recycle Bin on this drive. It’s in the folder “.trash” in your vault now.'); return true; }
    catch { say('That can’t be deleted right now. Try again in a moment.'); return false; }
  }

  /* ---------- Settings → General ---------- */
  let now = null;
  let asking = null; // the dialog, while it asks where to
  async function showRow() {
    now = await api.cloudState?.(); if (!now) return $('cloudRow').classList.add('hidden');
    const names = now.found.map((f) => f.label), google = now.found.some((f) => f.kind === 'google');
    $('cloudName').textContent = now.here || (names.length > google ? 'Cloud' : 'Google Drive');
    $('cloudSub').textContent = now.here ? `This vault is in ${now.here}` : !names.length ? 'Install Google’s free Drive for desktop, then your vault can live there'
      : names.length > google ? `Keep your vault in ${[...new Set(['Google Drive', ...names])].join(' or ')}` : 'A backup, on all your computers';
    $('cloudGo').textContent = now.here ? 'Show folder' : names.length ? 'Move my vault there' : 'Get it';
  }
  // back from installing Google Drive: it's in the list now
  addEventListener('focus', async () => { if (!$('settings').classList.contains('hidden')) { await showRow(); asking?.(); } });
  $('cloudGo').addEventListener('click', () => (now?.here ? api.showVault() : now?.found.length ? ask() : window.open(DRIVE)));

  /* ---------- moving it there ---------- */
  let onProgress = null; api.onCloudProgress?.((done, total) => onProgress?.(done, total));
  function ask() {
    const box = document.createElement('div'); box.className = 'cloud-ask'; box.innerHTML = '<div class="glass" role="dialog" aria-modal="true"><h2></h2><p></p><div class="cloud-pick"></div><div class="cloud-bar"><i></i></div><div class="cloud-act"></div></div>';
    const q = (s) => box.querySelector(s);
    let to = now.found[0], state = 'ask', back = document.activeElement;
    const show = (title, text, buttons) => {
      q('h2').textContent = title; q('p').textContent = text; box.dataset.state = state;
      q('.cloud-act').replaceChildren(...buttons.map(([label, run, main]) => { const b = document.createElement('button'); b.className = 'set-btn' + (main ? ' main' : ''); b.textContent = label; b.onclick = run; return b; }));
      q('.cloud-act').lastElementChild?.focus({ preventScroll: true });
    };
    const close = () => { onProgress = asking = null; removeEventListener('keydown', keys, true); box.classList.remove('show'); setTimeout(() => box.remove(), 200); back?.focus?.(); };
    // only this dialog gets the keys: nothing may be written into the vault while it's being copied
    function keys(e) {
      e.stopImmediatePropagation();
      if (e.key === 'Escape') { e.preventDefault(); if (state !== 'copy') close(); return; }
      if (e.key === 'Tab') { e.preventDefault(); const all = [...box.querySelectorAll('button')], i = all.indexOf(document.activeElement); all[(i + (e.shiftKey ? all.length - 1 : 1)) % all.length]?.focus(); return; }
      if (e.key !== 'Enter' && e.key !== ' ') e.preventDefault();
    }
    function first() {
      state = 'ask'; asking = first; to = now.found.find((f) => f.id === to.id) || now.found[0]; if (!to || now.here) return close();
      const google = now.found.some((f) => f.kind === 'google');
      const rows = now.found.map((f) => { const b = document.createElement('button'); b.textContent = f.label; b.setAttribute('aria-pressed', f === to); b.onclick = () => { to = f; first(); q('[aria-pressed="true"]')?.focus(); }; return b; });
      if (!google) { const b = document.createElement('button'); b.innerHTML = 'Google Drive<span>Get the free app</span>'; b.onclick = () => window.open(DRIVE); rows.unshift(b); }
      q('.cloud-pick').replaceChildren(...(rows.length > 1 ? rows : []));
      show(`Move your vault to ${to.label}`, `wrayt copies your notes into your ${to.label} folder and works from there. The old folder stays as it is, as a backup. On another computer, install ${to.label} and wrayt, then open the same folder.`,
        [['Cancel', close], ['Move', () => go('copy'), true]]);
    }
    async function go(how) {
      const opening = how === 'open'; state = 'copy'; asking = null; q('.cloud-pick').replaceChildren();
      show(opening ? 'Opening your vault' : 'Copying your vault', opening ? '' : 'Starting…', opening ? [] : [['Cancel', () => { api.stopCloud(); q('.cloud-act').replaceChildren(); }]]);
      const bar = q('.cloud-bar i'); bar.style.transform = '';
      onProgress = (done, total) => { bar.style.transform = `scaleX(${done / total})`; q('p').textContent = done * 2 <= total ? `Copying ${done} of ${total / 2}` : 'Making sure everything arrived'; };
      let r;
      try { await (opening ? app.leave() : app.leaveAll()); r = await api.moveToCloud(to.id, how); } catch { r = { error: 'failed' }; }
      if (r.ok) { if (!opening) await app.leave(); $('settings').classList.add('hidden'); back = null; close(); await app.start(); return say(opening ? `This is your vault in ${to.label}.` : `Your vault is in ${to.label} now. The old folder is still where it was.`); }
      state = 'ask';
      if (r.error === 'stopped') return close();
      if (r.exists) return show(`There’s already a vault “${now.name}”`, `It’s in your ${to.label}, maybe from another computer. You can open that one, or put yours beside it as “${r.free}”. Nothing was changed.`,
        [['Cancel', close], [`Copy as “${r.free}”`, () => go('beside')], ['Open that one', () => go('open'), true]]);
      const mb = (n, round) => (n < 1e9 ? round(n / 1e6) + ' MB' : (round(n / 1e8) / 10).toFixed(1) + ' GB');
      const why = { space: () => `There isn’t enough space in ${to.label}: your vault needs ${mb(r.need, Math.ceil)}, and ${mb(r.room, Math.floor)} are free.`, unreadable: () => `“${r.file}” can’t be read right now.`,
        unsaved: () => 'A note still waits to be saved. Try again in a moment.', inside: () => `Your ${to.label} folder is inside this vault, so the vault can’t go in there.`, there: () => 'It already is in a synced folder.' }[r.error];
      show('Your vault didn’t move', (why?.() || 'Something didn’t work.') + ' Nothing was changed, your notes are where they were.', [['OK', close, true]]);
    }
    box.addEventListener('mousedown', (e) => { e.stopPropagation(); if (e.target === box && state !== 'copy') close(); });
    addEventListener('keydown', keys, true); document.body.append(box); first(); requestAnimationFrame(() => box.classList.add('show'));
  }

  return {
    opened: (text) => { page = text; }, unchanged: (text) => text === page, savePage,             // the writing page
    canvasOpened, saveCanvas,                                                                     // the open canvas
    windowOpened: (name, text) => { wins.set(name, text); return text; }, windowIs: (name, text) => wins.get(name) === text, saveWindow, // the note windows on it
    wait, stillEmpty, arrived, restore, restored, bin, showRow, say,
  };
}
