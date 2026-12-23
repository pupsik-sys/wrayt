// Ctrl+J: all your canvases on one page, as small pictures in groups you make. Click one to open it, drag it onto a group,
// type to find it by name. The pictures come from thumb.js, the groups from groups.js; opening, renaming and deleting are the app's.
import './boards.css';
import { parse } from './canvas-model.js';
import { draw, NOTE } from './thumb.js';
import * as G from './groups.js';

const MIN = 240, GAP = 22, WIDEST = 1480, TALL = 0.62; // a card is at least MIN wide and TALL as high
const PASS = new Set(['n', 'k', 'g', ',', '=', '+', '-', '0']); // Ctrl + these still work here: new note, search, Universe, settings, zoom
const PIC = 480, KEEP = 160; // pictures are kept this small, and this many of them
const short = (s) => (s.length > 38 ? s.slice(0, 37).trim() + '…' : s);
const make = (tag, cls, more = {}) => Object.assign(document.createElement(tag), { className: cls, ...more });

// list() → [{ name, text, mtime }] · current() → the open canvas's name · saved(), save(groups): the groups in the settings
export function createBoards({ root, list, current, noteText, imageUrl, fontStack, flash, saved, save, open: openCanvas, create, rename, trash, exportPdf, showMenu, hideMenu, menuOpen, busy, onOpen, onClose }) {
  root.innerHTML = '<div class="bd-find"></div><div class="bd-scroll" tabindex="-1"><div class="bd-page"><div class="bd-bar"><button class="bd-new" tabindex="-1" title="Make a new group (or drop a canvas here)">+ group</button></div><div class="bd-list"></div></div></div>';
  const q = (s) => root.querySelector(s), scroll = q('.bd-scroll'), listEl = q('.bd-list'), findEl = q('.bd-find'), newGroup = q('.bd-new');
  const cards = new Map(), near = new Set(); // name → its card · the cards on screen, or almost
  let shown = false, query = '', sel = null, editing = null, drag = null, press = null, late = false, before = null, naming = null;
  let look = '', cw = MIN, ch = 150, raf = 0, dragged = false;
  const calm = matchMedia('(prefers-reduced-motion:reduce)');
  const groups = () => G.read(saved());

  /* ---------- the cards ---------- */
  function cardOf(c) {
    let k = cards.get(c.name);
    if (!k) {
      const el = make('div', 'bd-card'), pic = make('button', 'bd-pic', { tabIndex: -1 }), can = make('canvas', ''), label = make('span', 'bd-label');
      pic.append(can); el.append(pic, label); k = { el, pic, can, label }; el.card = k; name(k, c.name); cards.set(c.name, k); watch.observe(el);
    }
    k.c = c; return k;
  }
  function name(k, n) { k.name = n; k.label.textContent = n; k.label.title = n.length > 28 ? n : ''; k.pic.setAttribute('aria-label', n); }
  const newCard = make('div', 'bd-card bd-plus'); newCard.innerHTML = '<button class="bd-pic" tabindex="-1" aria-label="New canvas"><i></i></button><span class="bd-label">New canvas</span>';

  function section(g, first) { // g.name null: the canvases in no group
    const el = make('section', 'bd-group' + (g.closed ? ' closed' : '')), head = make('div', 'bd-head'), box = make('div', 'bd-cards'); el.group = g.name;
    if (g.name !== null) {
      const shown = make('span', 'bd-gname', { textContent: g.name, title: 'Click to rename' });
      head.append(make('button', 'bd-twist', { textContent: '▸', tabIndex: -1, title: g.closed ? 'Open this group' : 'Close this group' }), shown, make('em', '', { textContent: g.closed ? g.items.length : '' }), make('button', 'bd-add', { textContent: '+', tabIndex: -1, title: 'New canvas in this group' }));
    } else if (!first) head.append(make('span', 'bd-gname none', { textContent: 'No group' }));
    if (!g.closed) box.append(...g.items.map((c) => cardOf(c).el), ...(query ? [] : g.name === null ? [newCard] : g.items.length ? [] : [make('div', 'bd-empty', { textContent: 'Drag canvases here' })]));
    el.append(head, box); return el;
  }
  function render(glide) {
    if (!shown) return; if (editing || drag) { late = true; return; } late = false;
    const words = query.toLowerCase().split(/\s+/).filter(Boolean), hit = (c) => { const n = c.name.toLowerCase(); return words.every((w) => n.includes(w)); };
    const all = list(), a = G.arrange(groups(), all), show = [...a.groups, { name: null, items: a.rest }].map((g) => (query ? { ...g, closed: false, items: g.items.filter(hit) } : g)).filter((g) => !query || g.items.length);
    for (const c of all) cardOf(c); // (the text may have changed)
    const now = JSON.stringify([query, show.map((g) => [g.name, !!g.closed, g.items.map((c) => c.name)])]);
    if (now !== look) {
      look = now; const was = glide && places();
      listEl.replaceChildren(...show.map((g) => section(g, !a.groups.length)), ...(query && !show.length ? [make('p', 'bd-none', { textContent: 'No canvas with that name' })] : []));
      const there = new Set(all.map((c) => c.name)); for (const [n, k] of cards) if (!there.has(n)) { watch.unobserve(k.el); near.delete(k); cards.delete(n); }
      if (sel && !listEl.contains(sel)) pick(null);
      if (was) settle(was);
    }
    const open = current(); for (const [n, k] of cards) k.el.classList.toggle('cur', n === open);
    findEl.textContent = query; findEl.classList.toggle('on', !!query); pump();
  }
  // after a change the cards glide to their new places
  const places = () => new Map([...listEl.querySelectorAll('.bd-card')].map((el) => [el, el.getBoundingClientRect()]));
  function settle(was) {
    if (calm.matches) return;
    for (const [el, b] of places()) {
      const a = was.get(el), H = innerHeight; if (!a || (Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1) || ((a.bottom < 0 || a.top > H) && (b.bottom < 0 || b.top > H))) continue;
      el.animate([{ transform: `translate(${a.x - b.x}px,${a.y - b.y}px) scale(${a.width / b.width})` }, { transform: 'none' }], { duration: 220, easing: 'cubic-bezier(.2,.9,.2,1)' });
    }
  }
  function measure() { // whole pixels, so the pictures stay sharp
    const W = root.clientWidth, pad = Math.round(Math.max(30, Math.min(72, W * 0.05))), room = Math.min(WIDEST, W - pad * 2), n = Math.max(1, Math.floor((room + GAP) / (MIN + GAP)));
    cw = Math.floor((room - GAP * (n - 1)) / n); ch = Math.round(cw * TALL);
    for (const [k, v] of [['--cw', cw], ['--ch', ch], ['--gap', GAP], ['--bw', cw * n + GAP * (n - 1)]]) root.style.setProperty(k, v + 'px');
  }

  /* ---------- their pictures: only what's on screen, a few per frame ---------- */
  const watch = new IntersectionObserver((seen) => {
    for (const s of seen) {
      const k = s.target.card; if (s.isIntersecting) { near.add(k); continue; } near.delete(k);
      if (cards.size > KEEP && k.text !== undefined) { k.can.width = 0; k.text = undefined; k.el.classList.remove('done'); }
    }
    pump();
  }, { root: scroll, rootMargin: '300px 0px' });
  const pump = () => { if (shown && !raf) raf = requestAnimationFrame(work); };
  function work() {
    raf = 0; const t0 = performance.now();
    for (const k of near) { if (!old(k)) continue; if (performance.now() - t0 > 8) return pump(); paint(k); }
  }
  const noteStart = (n) => noteText(n)?.slice(0, NOTE) ?? null;
  const old = (k) => { if (k.again || k.w !== cw || k.dpr !== devicePixelRatio || k.text !== k.c.text) return true; k.text = k.c.text; for (const [n, t] of k.notes) if (noteStart(n) !== t) return true; return false; };
  function paint(k) {
    const dpr = devicePixelRatio; Object.assign(k, { text: k.c.text, w: cw, dpr, again: false, notes: new Map() });
    k.can.width = Math.round(cw * dpr); k.can.height = Math.round(ch * dpr);
    let doc = null; try { doc = parse(k.text); } catch {}
    k.el.classList.toggle('bad', !doc); k.el.classList.add('done');
    try { if (doc) draw(k.can.getContext('2d'), doc, { w: cw, h: ch, dpr, picture: (src) => picture(src, k), noteText: (n) => { const t = noteStart(n); k.notes.set(n, t); return t; }, family: fontStack }); } catch {} // (something odd in the file: what could be drawn is there)
  }
  const pics = new Map(), queue = []; let loading = 0;
  function picture(src, k) { // null: still loading, the card is drawn again once it's there
    let p = pics.get(src);
    if (!p) { pics.set(src, (p = { img: null, for: new Set() })); queue.push([src, p]); if (pics.size > KEEP) { const [s, o] = pics.entries().next().value; if (o.img !== null) { o.img?.close?.(); pics.delete(s); } } load(); }
    if (p.img === null) p.for.add(k); return p.img;
  }
  async function load() {
    if (loading >= 2 || !queue.length) return; loading++; const [src, p] = queue.shift();
    try {
      if (!/^attachments\//.test(src)) throw 0; const img = new Image(); img.src = imageUrl(src); await img.decode();
      const w = img.naturalWidth, h = img.naturalHeight, s = Math.min(1, PIC / Math.max(w, h)); p.img = await createImageBitmap(img, { resizeWidth: Math.max(1, Math.round(w * s)), resizeHeight: Math.max(1, Math.round(h * s)), resizeQuality: 'medium' });
    } catch { p.img = false; }
    for (const k of p.for) k.again = true; p.for.clear(); loading--; pump(); load();
  }
  const redraw = () => { for (const k of cards.values()) k.again = true; pump(); };
  document.fonts?.addEventListener('loadingdone', redraw); // words drawn before their font was there

  /* ---------- open and close ---------- */
  function open() {
    if (shown) return; shown = true; before = document.activeElement; query = ''; look = ''; pick(null); root.classList.remove('going');
    for (const w of [400, 500, 600, 700]) document.fonts?.load(`${w} 16px Inter`).catch(() => {});
    measure(); render(); root.classList.add('on'); document.body.classList.add('boards-on'); focus(); onOpen();
  }
  // back: to what was open before (Esc, Ctrl+J), so what you were writing in gets the cursor back
  function close({ back = false } = {}) {
    if (!shown) return; drop(false); editing?.end(true); shown = false; root.classList.remove('on'); document.body.classList.remove('boards-on');
    if (menuOpen()) hideMenu(); if (root.contains(document.activeElement)) document.activeElement.blur();
    onClose(back && before); before = null;
  }
  const focus = () => scroll.focus({ preventScroll: true });
  async function enter(el) { // open a card: the page fades away towards it
    if (!el) return; const r = el.firstChild.getBoundingClientRect(), k = el.card, zoom = () => { root.style.transformOrigin = `${r.x + r.width / 2}px ${r.y + r.height / 2}px`; root.classList.add('going'); };
    if (!k) { zoom(); return create(null); }
    await naming; zoom(); if (!(await openCanvas(k.name)) && shown) root.classList.remove('going');
  }

  /* ---------- names, typed in place ---------- */
  function edit(label, value, done) { // done(new name, or null when nothing changed or Esc, which gives esc = true)
    const input = make('input', 'bd-in ' + label.className, { value, spellcheck: false, maxLength: 140 }); let over = false;
    const end = (keep) => {
      if (over) return; over = true; editing = null; const to = input.value.trim(); input.replaceWith(label); if (shown) focus();
      done(keep && to && to !== value ? to : null, !keep); if (late) render(true);
    };
    editing = { input, end }; label.replaceWith(input); input.focus({ preventScroll: true }); input.select();
    input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.isComposing || !['Enter', 'Escape'].includes(e.key)) return; e.preventDefault(); end(e.key === 'Enter'); });
    input.addEventListener('blur', () => end(true));
  }
  function renameCard(el) {
    const k = el?.card; if (!k) return; const from = k.name; pick(el);
    edit(k.label, from, (to) => {
      if (!to) return; k.label.textContent = to; // (at once; back to the old one if it can't have it)
      naming = rename(from, to).then((now) => { if (now === from) { name(k, from); flash('A canvas with that name already exists'); } }, () => { name(k, from); flash('Couldn’t rename it'); }).then(() => { naming = null; });
    });
  }
  const sectionOf = (g) => [...listEl.children].find((s) => s.group === g);
  function change(next) { save(G.tidy(next, list())); render(true); }
  function renameGroup(g, fresh) {
    const label = sectionOf(g)?.querySelector('.bd-gname'); if (!label) return;
    edit(label, g, (to, esc) => { if (to) change(G.rename(groups(), g, to).groups); else if (esc && fresh) change(G.remove(groups(), g)); }); // Esc right after "+ group": never mind
  }
  function addGroup(canvas) {
    if (query) find(''); const a = G.add(groups(), 'New group'); change(canvas ? G.put(a.groups, canvas, a.name) : a.groups);
    sectionOf(a.name).scrollIntoView({ block: 'nearest', behavior: calm.matches ? 'auto' : 'smooth' }); renameGroup(a.name, !canvas);
  }

  /* ---------- the mouse ---------- */
  root.addEventListener('mousedown', (e) => { if (e.target.closest('.bd-in')) return; e.preventDefault(); editing?.end(true); }); // (keeps the focus where it is)
  root.addEventListener('click', (e) => {
    if (dragged || e.target.closest('.bd-in')) return; const s = e.target.closest('.bd-group'), card = e.target.closest('.bd-card');
    if (card) enter(card); else if (e.target === newGroup) addGroup();
    else if (e.target.closest('.bd-add')) create(s.group);
    else if (e.target.closest('.bd-twist') || (s?.classList.contains('closed') && e.target.closest('em'))) change(G.fold(groups(), s.group, !s.classList.contains('closed')));
    else if (e.target.closest('.bd-gname') && s.group !== null) renameGroup(s.group);
  });
  root.addEventListener('contextmenu', (e) => {
    if (e.target.closest('.bd-in')) return; e.preventDefault(); const k = e.target.closest('.bd-card')?.card, g = e.target.closest('.bd-head')?.parentNode.group;
    if (k) return cardMenu(e, k); if (g === null || g === undefined) return;
    const all = groups(), i = all.findIndex((x) => x.name === g), to = (label, run) => ({ label, run });
    showMenu(e.clientX, e.clientY, short(g), [to('Rename', () => renameGroup(g)), ...(i > 0 ? [to('Move up', () => change(G.shift(groups(), g, -1)))] : []), ...(i < all.length - 1 ? [to('Move down', () => change(G.shift(groups(), g, 1)))] : []), to('Remove group', () => change(G.remove(groups(), g)))]);
  });
  function cardMenu(e, k) {
    const all = groups(), g = G.groupOf(all, k.name), to = (label, run) => ({ label, run }), move = (x) => change(G.put(groups(), k.name, x));
    showMenu(e.clientX, e.clientY, short(k.name), [to('Open', () => enter(k.el)), to('Rename', () => renameCard(k.el)), to('Export as PDF', () => exportPdf(k.name)),
      ...all.filter((x) => x.name !== g).map((x) => to('Move to ' + short(x.name), () => move(x.name))), ...(g ? [to('Move out of ' + short(g), () => move(null))] : []), to('Move to Recycle Bin', () => bin(k.el))]);
  }
  async function bin(el) {
    if (!el?.card) return; const all = shownCards(), i = all.indexOf(el), was = sel === el; await trash(el.card.name);
    if (was && shown && !sel) { const left = shownCards(); pick(left[Math.min(i, left.length - 1)]); }
  }

  /* drag a card onto a group, onto "No group", or onto "+ group" */
  root.addEventListener('pointerdown', (e) => { const el = e.target.closest('.bd-card'); dragged = false; if (e.button === 0 && el?.card && !e.target.closest('.bd-in')) press = { el, id: e.pointerId, sx: e.clientX, sy: e.clientY }; });
  addEventListener('pointermove', (e) => {
    if (!press || e.pointerId !== press.id) return; press.x = e.clientX; press.y = e.clientY;
    if (!drag) { if (Math.hypot(press.x - press.sx, press.y - press.sy) < 6 || !shown) return; lift(); }
    drag.ghost.style.transform = `translate(${press.x + 10}px,${press.y + 10}px)`;
  });
  function lift() {
    editing?.end(true); const { el } = press, k = el.card, ghost = make('div', 'bd-ghost'), pic = make('canvas', '', { width: k.can.width, height: k.can.height });
    if (k.can.width && k.can.height) pic.getContext('2d').drawImage(k.can, 0, 0); ghost.append(pic, make('span', '', { textContent: k.name })); root.append(ghost);
    drag = { ...press, name: k.name, from: G.groupOf(groups(), k.name), ghost, to: undefined }; dragged = true; el.classList.add('lifted'); root.classList.add('dragging'); document.body.classList.add('note-dragging'); requestAnimationFrame(follow);
  }
  function follow() { // where it would go; near the top and bottom the page scrolls
    if (!drag) return; const { x, y } = press, edge = 70, H = innerHeight;
    if (y < edge) scroll.scrollTop -= Math.ceil((edge - y) / 4); else if (y > H - edge) scroll.scrollTop += Math.ceil((y - H + edge) / 4);
    const t = document.elementFromPoint(x, y), s = t?.closest('.bd-group'), on = t?.closest('.bd-new') ? newGroup : s && listEl.children.length > 1 && s.group !== drag.from ? s : null;
    if (on !== drag.on) { drag.on?.classList.remove('over'); on?.classList.add('over'); drag.on = on; }
    requestAnimationFrame(follow);
  }
  function drop(apply) {
    press = null; if (!drag) return; const { on, el, ghost, name: n } = drag, at = ghost.getBoundingClientRect(); drag = null; setTimeout(() => (dragged = false));
    on?.classList.remove('over'); ghost.remove(); el.classList.remove('lifted'); root.classList.remove('dragging'); document.body.classList.remove('note-dragging');
    if (apply && on === newGroup) addGroup(n); else if (apply && on) change(G.put(groups(), n, on.group)); else if (late) render();
    if (!calm.matches && listEl.contains(el)) { const b = el.getBoundingClientRect(); el.getAnimations().forEach((a) => a.cancel()); el.animate([{ transform: `translate(${at.x - b.x}px,${at.y - b.y}px) scale(${at.width / b.width})` }, { transform: 'none' }], { duration: 200, easing: 'cubic-bezier(.2,.9,.2,1)' }); }
  }
  addEventListener('pointerup', (e) => { if (press?.id === e.pointerId) drop(true); }); addEventListener('pointercancel', () => drop(false)); addEventListener('blur', () => drop(false));

  /* ---------- the keyboard ---------- */
  const shownCards = () => [...listEl.querySelectorAll('.bd-card')];
  function pick(el) { sel?.classList.remove('sel'); sel = el || null; if (!sel) return; sel.classList.add('sel'); sel.scrollIntoView({ block: 'nearest' }); }
  function find(text) { query = text.slice(0, 60); render(); if (query) { scroll.scrollTop = 0; pick(shownCards()[0]); } }
  function step(by, row) {
    const all = shownCards(); if (!sel) return pick(all.find((el) => el.classList.contains('cur')) || all[0]);
    if (!row) return pick(all[all.indexOf(sel) + by] || sel);
    const spot = new Map(all.map((el) => [el, el.getBoundingClientRect()])), { x, y } = spot.get(sel), rest = all.filter((el) => (spot.get(el).y - y) * by > 4), tops = rest.map((el) => spot.get(el).y * by), next = Math.min(...tops);
    pick(rest.filter((_, i) => tops[i] - next < 4).sort((a, b) => Math.abs(spot.get(a).x - x) - Math.abs(spot.get(b).x - x))[0] || sel); // the nearest one in the row above or below
  }
  // true = it was for this page, nothing under it may see it (defaultPrevented: the search bar just took it)
  function key(e) {
    if (!shown || e.defaultPrevented || busy()) return false; const k = e.key, done = (f) => { e.preventDefault(); f?.(); return true; };
    if (menuOpen()) return done(k === 'Escape' ? hideMenu : null);
    if (drag) return done(k === 'Escape' ? () => drop(false) : null);
    if (e.altKey && !e.getModifierState('AltGraph')) return true;
    if ((e.ctrlKey && !e.altKey) || e.metaKey) return PASS.has(k.toLowerCase()) ? false : done(k === 'Backspace' ? () => find('') : null);
    if (k === 'Escape') return done(() => (query ? find('') : close({ back: true })));
    if (k === 'Enter') return done(() => !e.repeat && enter(sel)); if (k === 'F2') return done(() => renameCard(sel)); if (k === 'Delete') return done(() => !e.repeat && bin(sel));
    if (k === 'Backspace') return done(() => query && find([...query].slice(0, -1).join('')));
    if (k === 'Tab') return done(() => step(e.shiftKey ? -1 : 1)); if (k === 'Home') return done(() => pick(shownCards()[0])); if (k === 'End') return done(() => pick(shownCards().pop()));
    const way = { ArrowLeft: [-1, false], ArrowRight: [1, false], ArrowUp: [-1, true], ArrowDown: [1, true] }[k]; if (way) return done(() => step(...way));
    if (k.length === 1 && (k !== ' ' || query)) return done(() => find(query + k));
    return true; // (Page Up and Page Down scroll the page)
  }
  addEventListener('resize', () => { if (!shown) return; measure(); pump(); });

  return {
    open, close, key, focus, toggle: () => (shown ? close({ back: true }) : open()), isOpen: () => shown, refresh: () => render(true),
    renamed(from, to) { const k = cards.get(from); if (!k) return; cards.delete(from); cards.set(to, k); name(k, to); },
  };
}
