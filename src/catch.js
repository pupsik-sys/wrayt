import qrcode from 'qrcode-generator';
import { drawSky } from './sky.js';
import * as T from './thoughts.js';
import './catch.css';
// Catch: the thoughts caught on the phone (catch/page), floating as small windows in the same sky as the Universe.
// New ones appear in the middle, softly glowing, and stay wherever you drag them. Click one to write in it.
const ZOOM = [0.25, 2.5], SAVE = 500, clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const svg = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;

// app: { showMenu, menuOpen, hideMenu, say, toast, busy, settings, saveSettings, makeNote, openNote, canvases, putOnCanvas, openCanvas, changed, onOpen, onClose, tip }
export function createCatch({ root, api, app }) {
  root.innerHTML = `<canvas class="ct-sky"></canvas><div class="ct-map"></div><div class="ct-none"><p></p><button class="btn"></button></div>
    <div class="uni-ui glass"><button class="ct-back" title="Back to writing (Esc)" aria-label="Back to writing">${svg('<path d="M4 20l4.2-1 10.3-10.3a2.1 2.1 0 0 0-3-3L5.2 16 4 20z"/><path d="M13.8 7.2l3 3"/>')}</button><button class="ct-fit" title="See all thoughts" aria-label="See all thoughts">${svg('<path d="M4 9V5h4M20 9V5h-4M4 15v4h4M20 15v4h-4"/>')}</button><button class="ct-phone" title="Connect a phone" aria-label="Connect a phone">${svg('<rect x="7" y="3" width="10" height="18" rx="2.4"/><path d="M11 18h2"/>')}</button></div>
    <div class="uni-tip glass gone">Click a thought to write in it · Drag it where you want it · Scroll to zoom</div>`;
  const q = (s) => root.querySelector(s), sky = q('.ct-sky'), map = q('.ct-map'), none = q('.ct-none'), g = sky.getContext('2d');
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  let all = new Map(), on = false, mine = null; // all: id → { id, text, saved, el, box, w, h, fresh } · mine: null, or { paired } where Catch is set up
  let cam = { x: 0, y: 0, z: 1 }, trip = null, t = 0, last = 0, drag = null, top = 1, typing = null, saveT = null;
  const W = () => root.clientWidth, H = () => root.clientHeight, spots = () => (app.settings().catchSpots ||= {});
  const boxOf = (th) => { const [x, y] = spots()[th.id]; return [x, y, x + th.w, y + th.h]; };
  const toMap = (x, y) => [(x - W() / 2) / cam.z + cam.x, (y - H() / 2) / cam.z + cam.y];

  /* ---------- drawing ---------- */
  function resize() { const d = devicePixelRatio; sky.width = W() * d; sky.height = H() * d; g.setTransform(d, 0, 0, d, 0, 0); look(); }
  addEventListener('resize', () => on && resize());
  function look() { map.style.transform = `translate(${W() / 2 - cam.x * cam.z}px,${H() / 2 - cam.y * cam.z}px) scale(${cam.z})`; }
  function frame(now) {
    if (!on) return; const dt = Math.min(50, now - last || 0); last = now; t += dt / 1000;
    if (trip) { const u = clamp((now - trip.at) / 420, 0, 1), e = 1 - (1 - u) ** 3, { from: a, to: b } = trip; cam = { x: a.x + (b.x - a.x) * e, y: a.y + (b.y - a.y) * e, z: a.z * (b.z / a.z) ** e }; if (u === 1) trip = null; look(); }
    drawSky(g, W(), H(), cam, t); requestAnimationFrame(frame);
  }
  function goTo(to, jump) { if (jump || calm.matches) { cam = to; trip = null; look(); } else trip = { from: cam, to, at: performance.now() }; }
  function framed(list) {
    const b = T.around(list.map(boxOf)); if (!b) return { x: 0, y: 0, z: 1 };
    return { x: (b[0] + b[2]) / 2, y: (b[1] + b[3]) / 2, z: clamp(Math.min((W() - 160) / (b[2] - b[0]), (H() - 240) / (b[3] - b[1])), ZOOM[0], 1) };
  }

  /* ---------- the thoughts ---------- */
  function build(th) {
    const el = document.createElement('div'); el.className = 'ct-t'; el.dataset.id = th.id;
    el.innerHTML = '<div class="ct-float"><div class="ct-win"><div class="ct-text"></div></div><div class="ct-acts"><time></time><button data-do="note">Make a note</button><button data-do="canvas">Put on a canvas</button><button data-do="bin">Delete</button></div></div>';
    const seed = [...th.id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7); el.style.setProperty('--long', 9 + (seed % 50) / 10 + 's'); el.style.setProperty('--at', -(seed % 90) / 10 + 's');
    el.querySelector('time').textContent = T.when(th.id); th.el = el; words(th); map.append(el);
  }
  const words = (th) => { th.el.querySelector('.ct-text').textContent = th.text; };
  function measure(th) { th.w = th.el.offsetWidth; th.h = th.el.offsetHeight; th.el.classList.toggle('long', th.el.querySelector('.ct-text').scrollHeight > 300); }
  const put = (th) => { const [x, y] = spots()[th.id]; th.el.style.transform = `translate(${x}px,${y}px)`; };
  // (measuring needs the view on screen: until then the new ones just wait in the list)
  function settle() {
    const known = [...all.values()].filter((th) => spots()[th.id]), fresh = [...all.values()].filter((th) => !spots()[th.id]).sort((a, b) => (a.id < b.id ? 1 : -1));
    for (const th of all.values()) if (!th.w) measure(th);
    known.forEach((th) => drag?.th !== th && put(th)); if (!fresh.length) return;
    const boxes = known.map(boxOf);
    for (const th of fresh) { const at = T.freeSpot(boxes, [th.w, th.h], [cam.x, cam.y]); spots()[th.id] = at; boxes.push(boxOf(th)); put(th); if (!th.quiet) { th.fresh = true; th.el.classList.add('fresh'); } }
    app.saveSettings();
    const b = T.around(fresh.map(boxOf)), [x0, y0] = toMap(40, 90), [x1, y1] = toMap(W() - 40, H() - 60);
    if (b[0] < x0 || b[1] < y0 || b[2] > x1 || b[3] > y1) goTo(framed(known.filter((k) => { const c = boxOf(k); return c[2] > x0 && c[0] < x1 && c[3] > y0 && c[1] < y1; }).concat(fresh)));
  }
  let loading = null, once = false;
  const load = () => (loading ||= read().finally(() => { loading = null; if (once) { once = false; load(); } }));
  async function read() {
    const [state, list] = await Promise.all([api.catchState?.() ?? null, api.catchList?.() ?? []]).catch(() => []); if (!list) return;
    mine = state; const now = new Map(list.filter((x) => !x.unread).map((x) => [x.id, x]));
    for (const [id, th] of all) if (!now.has(id) && typing !== th && !list.some((x) => x.id === id)) { th.el.remove(); all.delete(id); }
    for (const [id, x] of now) {
      const th = all.get(id); if (!th) { const made = { id, text: x.text, saved: x.text, w: 0, h: 0 }; all.set(id, made); build(made); continue; }
      if (th !== typing && th.text === th.saved && x.text !== th.text) { th.text = th.saved = x.text; words(th); th.w = 0; } // (changed on another computer)
    }
    root.classList.toggle('mine', !!mine); if (on) settle(); empty(); app.changed();
  }
  const reload = () => { if (loading) once = true; else load(); };
  function empty() {
    none.classList.toggle('on', !all.size); if (all.size) return;
    none.querySelector('p').textContent = mine?.paired ? 'Nothing caught yet. Write a thought on your phone and it appears here.' : 'Catch a thought on your phone, and it floats here when you’re back.';
    const b = none.querySelector('button'); b.textContent = mine?.paired ? 'Show the code' : 'Connect phone'; b.style.display = mine ? '' : 'none';
  }

  /* ---------- writing in one ---------- */
  function write(th, x, y) {
    if (typing === th) return; stop(); typing = th; const el = th.el.querySelector('.ct-text');
    th.el.classList.add('on'); th.el.classList.remove('fresh'); th.fresh = false; th.el.style.zIndex = ++top;
    el.contentEditable = 'plaintext-only'; el.spellcheck = app.spell(); el.focus({ preventScroll: true });
    const at = x === undefined ? null : document.caretPositionFromPoint?.(x, y), s = getSelection();
    if (at && el.contains(at.offsetNode)) s.collapse(at.offsetNode, at.offset); else { s.selectAllChildren(el); s.collapseToEnd(); }
  }
  // (a line break at the very end is only there so the cursor can stand on the empty line)
  const written = (th) => th.el.querySelector('.ct-text').textContent.replace(/\s+$/, '');
  function save(th) {
    clearTimeout(saveT); saveT = null; const text = written(th); if (!text.trim() || text === th.text) return; // (emptied: see stop)
    const was = th.saved; th.text = th.saved = text;
    api.catchWrite(th.id, text, was).catch(() => { if (th.saved === text) th.saved = was; app.say('This thought can’t be saved right now. It’s still here.'); });
  }
  function stop() {
    const th = typing; if (!th) return; save(th); typing = null; const el = th.el.querySelector('.ct-text');
    el.removeAttribute('contenteditable'); el.blur(); getSelection().removeAllRanges(); th.el.classList.remove('on');
    if (!written(th)) return bin(th); words(th); measure(th);
  }
  map.addEventListener('input', () => { clearTimeout(saveT); const th = typing; if (th) saveT = setTimeout(() => save(th), SAVE); });

  /* ---------- what becomes of it ---------- */
  // the thought leaves only once its words are safe in the other place
  async function gone(th, { undo } = {}) {
    if (typing === th) { typing = null; clearTimeout(saveT); saveT = null; }
    let r; try { r = await api.catchTrash(th.id); } catch { app.say('That didn’t work right now. The thought is still here.'); th.el.classList.remove('on'); return false; }
    const spot = spots()[th.id]; delete spots()[th.id]; app.saveSettings(); all.delete(th.id); th.el.classList.add('away'); setTimeout(() => th.el.remove(), 260); empty(); app.changed();
    if (undo) app.toast(r?.folder ? 'Thought moved to the vault’s .trash folder' : 'Thought deleted', 'Undo', async () => { try { await api.catchAdd(th.id, th.text); if (spot) spots()[th.id] = spot; app.saveSettings(); reload(); } catch { app.say('It couldn’t be brought back. It’s in the Recycle Bin.'); } });
    return true;
  }
  const bin = (th) => gone(th, { undo: true });
  const now = async (th) => { if (typing === th && written(th)) save(th); return th.text; };
  async function toNote(th) {
    const { name, md } = T.asNote(await now(th)); const made = await app.makeNote(name, md).catch(() => null);
    if (!made) return app.say('A new note isn’t possible right now. The thought is still here.');
    if (await gone(th)) app.toast(`Now a note: ${made}`, 'Open', () => app.openNote(made));
  }
  async function toCanvas(th, name) {
    const at = await app.putOnCanvas(name, await now(th)).catch(() => null);
    if (!at) return app.say('This canvas can’t be changed right now. The thought is still here.');
    if (await gone(th)) app.toast(`On the canvas “${at}”`, 'Open', () => app.openCanvas(at));
  }
  const pickCanvas = (th, x, y) => app.showMenu(x, y, 'Put it on', [...app.canvases().map((n) => ({ label: n, run: () => toCanvas(th, n) })), { label: 'A new canvas', run: () => toCanvas(th, null) }]);
  const DO = { note: toNote, bin, canvas: (th, e) => pickCanvas(th, e.clientX, e.clientY) };

  /* ---------- the mouse ---------- */
  root.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('.uni-ui,.ct-none,.ct-acts')) return; trip = null;
    const el = e.target.closest('.ct-t'), th = el && all.get(el.dataset.id); if (th && th === typing) return;
    stop();
    drag = { th, x: e.clientX, y: e.clientY, from: th ? spots()[th.id] : [cam.x, cam.y], moved: false }; root.setPointerCapture(e.pointerId); if (th) { th.el.style.zIndex = ++top; e.preventDefault(); }
  });
  root.addEventListener('pointermove', (e) => {
    if (!drag) return; const dx = e.clientX - drag.x, dy = e.clientY - drag.y; if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    if (!drag.moved) { drag.moved = true; root.classList.add(drag.th ? 'dragging' : 'panning'); drag.th?.el.classList.add('held'); }
    if (drag.th) { spots()[drag.th.id] = [Math.round(drag.from[0] + dx / cam.z), Math.round(drag.from[1] + dy / cam.z)]; put(drag.th); }
    else { cam = { ...cam, x: drag.from[0] - dx / cam.z, y: drag.from[1] - dy / cam.z }; look(); }
  });
  const drop = (e) => {
    const d = drag; drag = null; if (!d) return; root.classList.remove('dragging', 'panning'); d.th?.el.classList.remove('held');
    if (d.th && d.moved) app.saveSettings(); else if (d.th && e.type === 'pointerup') write(d.th, e.clientX, e.clientY);
  };
  root.addEventListener('pointerup', drop); root.addEventListener('pointercancel', drop);
  root.addEventListener('wheel', (e) => {
    e.preventDefault(); trip = null; const [x, y] = toMap(e.clientX, e.clientY), z = clamp(cam.z * Math.exp(-e.deltaY * 0.0012), ...ZOOM);
    cam = { z, x: x - (e.clientX - W() / 2) / z, y: y - (e.clientY - H() / 2) / z }; look();
  }, { passive: false });
  root.addEventListener('contextmenu', (e) => {
    const th = all.get(e.target.closest('.ct-t')?.dataset.id); if (!th || th === typing) return; e.preventDefault(); const { clientX: x, clientY: y } = e;
    app.showMenu(x, y, T.when(th.id) || 'Thought', [{ label: 'Make a note', run: () => toNote(th) }, { label: 'Put on a canvas…', run: () => setTimeout(() => pickCanvas(th, x, y)) }, { label: 'Delete', run: () => bin(th) }]);
  });
  map.addEventListener('click', (e) => { const b = e.target.closest('[data-do]'), th = b && all.get(b.closest('.ct-t').dataset.id); if (th) DO[b.dataset.do](th, e); });
  map.addEventListener('pointerover', (e) => { const el = e.target.closest('.ct-t.fresh'); if (el) { el.classList.remove('fresh'); const th = all.get(el.dataset.id); if (th) th.fresh = false; } });
  q('.ct-back').addEventListener('click', () => close(true)); q('.ct-fit').addEventListener('click', () => goTo(framed([...all.values()])));
  q('.ct-phone').addEventListener('click', () => pairing.open()); none.querySelector('button').addEventListener('click', () => pairing.open());

  /* ---------- open and close ---------- */
  let lookT = null, tipT, tipShown = false, cursorWas = null;
  const soon = () => { clearTimeout(lookT); if (on || pairing.isOpen()) lookT = setTimeout(async () => { if (document.hasFocus() && !document.hidden) await api.catchLook?.().catch(() => {}); soon(); }, pairing.isOpen() ? 4000 : 15000); };
  async function open() {
    if (on) return; on = true; cursorWas = document.activeElement; root.classList.add('on'); app.onOpen(); resize(); last = 0; const back = app.settings().catchCam, first = !all.size;
    if (first) await load(); if (!on) return;
    const placed = [...all.values()].filter((th) => spots()[th.id]); for (const th of placed) if (!th.w) measure(th);
    goTo(back && placed.length ? { x: back.x, y: back.y, z: clamp(back.z || 1, ...ZOOM) } : framed(placed), true);
    settle(); empty(); requestAnimationFrame(frame); if (!first) load(); api.catchLook?.().catch(() => {}); soon();
    const tip = q('.uni-tip'); tip.classList.toggle('gone', tipShown || !all.size); if (all.size) tipShown = true; clearTimeout(tipT); tipT = setTimeout(() => tip.classList.add('gone'), 3000);
  }
  function hide() { on = false; drag = null; clearTimeout(lookT); root.classList.remove('on', 'dragging', 'panning'); }
  function close(back) {
    if (!on) return; stop(); hide();
    for (const th of all.values()) if (th.fresh) { th.fresh = false; th.el.classList.remove('fresh'); }
    if (all.size) app.settings().catchCam = { x: Math.round(cam.x), y: Math.round(cam.y), z: Math.round(cam.z * 1000) / 1000 }; app.saveSettings(); app.changed(); if (back === true) app.onClose(cursorWas);
  }
  // → true if the key was for Catch
  function key(e) {
    if (pairing.isOpen()) { if (e.key === 'Escape') { pairing.close(); return true; } return false; }
    if (!on || app.busy()) return false;
    if (e.key === 'Escape') { e.preventDefault(); app.menuOpen() ? app.hideMenu() : typing ? stop() : close(true); return true; }
    if (typing && typing.el.contains(document.activeElement)) return !(e.ctrlKey && ['n', 'k', 'g', ',', 'e', 'p'].includes(e.key.toLowerCase()));
    return !e.ctrlKey && e.key !== 'F11'; // nothing behind it reacts while it's open
  }

  /* ---------- connecting a phone ---------- */
  const pairing = createPairing({ api, onShow: soon, onDone: () => { load(); }, toCatch: open, say: app.say });
  api.onCatch?.((ids) => { pairing.arrived(); reload(); if (!on && !pairing.isOpen()) app.say(ids.length === 1 ? 'A thought from your phone is in Catch (Ctrl+T).' : `${ids.length} thoughts from your phone are in Catch (Ctrl+T).`, 6000); });

  return {
    open, close, key, load: reload, pair: () => pairing.open(), flush: () => { if (typing && written(typing)) save(typing); }, isOpen: () => on, toggle: () => (on ? close(true) : open()),
    reset() { typing = null; clearTimeout(saveT); saveT = null; hide(); for (const th of all.values()) th.el.remove(); all = new Map(); mine = null; }, // (another vault)
    get here() { return !!mine || all.size > 0; }, get mine() { return mine; }, get count() { return all.size; }, get fresh() { return [...all.values()].filter((th) => !spots()[th.id]).length; },
  };
}

function createPairing({ api, onShow, onDone, toCatch, say }) {
  const el = document.createElement('div'); el.className = 'library-wrap hidden'; el.id = 'pair';
  el.innerHTML = `<div class="settings glass pair" role="dialog" aria-label="Connect your phone"><div class="lib-head"><div class="lib-title">Connect your phone</div><button class="lib-close" aria-label="Close">✕</button></div>
    <div class="pair-body"><div class="pair-qr"></div><ol><li>Point your phone’s camera at the code and open the page.</li><li>On an iPhone tap Share, then “Add to Home Screen”. On Android it’s in the browser’s menu.</li><li>Write a thought and tap Capture.</li></ol></div>
    <p class="pair-say" role="status"></p><div class="pair-foot"><button class="set-btn" data-do="new">New code</button><button class="set-btn" data-do="copy">Copy link</button></div></div>`;
  document.body.append(el); const q = (s) => el.querySelector(s); let link = null, sure = null, shown = false, came = false;
  const fresh = q('[data-do=new]'), tell = (s) => { q('.pair-say').textContent = s; };
  function draw() {
    q('.pair-foot').style.visibility = link ? '' : 'hidden'; if (!link) { q('.pair-qr').innerHTML = ''; return; }
    const c = qrcode(0, 'M'); c.addData(link, 'Byte'); c.make(); const n = c.getModuleCount(); let d = '';
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (c.isDark(y, x)) d += `M${x + 4} ${y + 4}h1v1h-1z`;
    q('.pair-qr').innerHTML = `<svg viewBox="0 0 ${n + 8} ${n + 8}" shape-rendering="crispEdges" role="img" aria-label="Code for your phone"><path fill="#fff" d="M0 0h${n + 8}v${n + 8}H0z"/><path d="${d}"/></svg>`;
  }
  const WHY = { away: 'The website can’t be reached right now. Try again when you’re online.', refused: 'The website doesn’t accept this wrayt. Catch has to be set up for this PC first.' };
  async function get(again) {
    const r = (await api.catchPair(again).catch(() => null)) || { error: 'away' }; link = r.link || null; draw();
    tell(r.error ? WHY[r.error] : again ? 'This is the new code. Phones that used the old one can’t send any more.' : 'Your next thought shows up here.'); if (!r.error) onDone();
  }
  function open() { if (shown) return; shown = true; came = false; link = null; draw(); tell(''); el.classList.remove('hidden', 'came'); calmDown(); get(false); onShow(); }
  function close() { shown = false; el.classList.add('hidden'); onShow(); }
  function calmDown() { clearTimeout(sure); sure = null; fresh.textContent = 'New code'; }
  el.addEventListener('mousedown', (e) => { if (e.target === el) close(); }); q('.lib-close').addEventListener('click', close);
  fresh.addEventListener('click', () => { if (!sure) { fresh.textContent = 'Cut off the old phone?'; sure = setTimeout(calmDown, 4000); return; } calmDown(); get(true); });
  q('[data-do=copy]').addEventListener('click', () => { api.catchCopy(link); tell('Copied. Only send it to your own phone: whoever has it can send you thoughts.'); });
  return { open, close, isOpen: () => shown, arrived() { if (!shown || came) return; came = true; close(); toCatch(); } };
}
