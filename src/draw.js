// Full-page white-ink drawing layer that scrolls with the text.
// x is stored relative to the page centre, y relative to the top of the page.
// Every stroke is also pinned to the line of text it was drawn at (which line, its first words,
// and where that line was): when zooming or resizing re-wraps the text, the stroke moves with
// its line instead of ending up on top of other words.
const NS = 'http://www.w3.org/2000/svg';
const SIZES = [1.6, 2.8, 5];
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

export function createDraw({ scroll, page, api, flash, blocks = () => [], ready = () => true }) {
  const svg = document.createElementNS(NS, 'svg');
  svg.id = 'ink';
  const g = document.createElementNS(NS, 'g');
  svg.appendChild(g);
  scroll.appendChild(svg);

  const bar = document.getElementById('drawBar');
  let strokes = [], history = [], note = null, active = false, tool = 'pen', size = 1, cur = null, saveT = null;

  const center = () => scroll.clientWidth / 2;
  function fit() {
    svg.setAttribute('width', scroll.clientWidth);
    svg.setAttribute('height', Math.max(scroll.scrollHeight, page.offsetHeight));
    g.setAttribute('transform', `translate(${center()},0)`);
    relayout();
  }
  new ResizeObserver(fit).observe(page);
  addEventListener('resize', fit);

  function pathD(pts) {
    if (pts.length === 1) { const [x, y] = pts[0]; return `M${x} ${y}l0.01 0`; }
    let d = `M${pts[0][0]} ${pts[0][1]}`;
    for (let i = 1; i < pts.length - 1; i++) {
      const [x, y] = pts[i], [nx, ny] = pts[i + 1];
      d += `Q${x} ${y} ${((x + nx) / 2).toFixed(1)} ${((y + ny) / 2).toFixed(1)}`;
    }
    const l = pts[pts.length - 1];
    return d + `L${l[0]} ${l[1]}`;
  }
  function makePath(s) {
    const p = document.createElementNS(NS, 'path');
    p.setAttribute('d', pathD(s.pts));
    p.setAttribute('stroke-width', s.w);
    if (s.dy) p.setAttribute('transform', `translate(0 ${s.dy.toFixed(1)})`);
    s.el = p;
    return p;
  }
  function render() { g.replaceChildren(...strokes.map(makePath)); }

  /* ---- pinning strokes to the text ---- */
  // the block a stroke belongs to: the last line that starts above the stroke's top
  function anchor(s, list = blocks()) {
    if (!list.length) return;
    const minY = Math.min(...s.pts.map((p) => p[1]));
    let i = 0;
    list.forEach((b, k) => { if (b.top <= minY + 2) i = k; });
    s.a = i; s.k = list[i].key; s.top = +list[i].top.toFixed(1); s.dy = 0;
  }
  // find the stroke's line again (same first words, nearest to where it was), or fall back to its index
  function find(s, list) {
    let best = -1, dist = Infinity;
    list.forEach((b, k) => { if (b.key === s.k && Math.abs(k - s.a) < dist) { best = k; dist = Math.abs(k - s.a); } });
    return best >= 0 ? best : Math.min(s.a, list.length - 1);
  }
  let laidOut = false;
  function relayout() {
    const list = blocks();
    if (!list.length || !note) return;
    for (const s of strokes) {
      if (s.a === undefined) { if (ready()) anchor(s, list); continue; } // drawn before 0.5: pin it where it is now (once pictures are in)
      const b = list[find(s, list)];
      const dy = b ? b.top - s.top : 0;
      if (Math.abs(dy - (s.dy || 0)) > 0.4) {
        s.dy = dy;
        s.el?.setAttribute('transform', `translate(0 ${dy.toFixed(1)})`);
      }
    }
    if (!laidOut && ready()) { laidOut = true; if (strokes.some((s) => s.fresh)) scheduleSave(); }
  }

  // file format: plain SVG, readable in any viewer
  function serialize() {
    if (!strokes.length) return '';
    const h = Math.ceil(Math.max(...strokes.flatMap((s) => s.pts.map((p) => p[1] + (s.dy || 0))))) + 40;
    return `<svg xmlns="${NS}" width="1600" height="${h}" style="background:#000">\n` +
      `<g transform="translate(800,0)" fill="none" stroke="#fff" stroke-linecap="round" stroke-linejoin="round">\n` +
      strokes.map((s) => `<path stroke-width="${s.w}" d="${pathD(s.pts)}"${s.dy ? ` transform="translate(0 ${s.dy.toFixed(1)})"` : ''} data-pts="${s.pts.map((p) => p.join(',')).join(' ')}"`
        + (s.a !== undefined ? ` data-a="${s.a}" data-top="${s.top}" data-k="${esc(s.k)}"` : '') + '/>').join('\n') +
      `\n</g>\n</svg>\n`;
  }
  function parse(text) {
    if (!text) return [];
    const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
    return [...doc.querySelectorAll('path[data-pts]')].map((p) => {
      const s = {
        w: +p.getAttribute('stroke-width') || SIZES[1],
        pts: p.getAttribute('data-pts').trim().split(/\s+/).map((xy) => xy.split(',').map(Number)),
      };
      if (p.hasAttribute('data-a')) { s.a = +p.getAttribute('data-a'); s.top = +p.getAttribute('data-top'); s.k = p.getAttribute('data-k') || ''; }
      else s.fresh = true;
      return s;
    });
  }

  function save() {
    clearTimeout(saveT); saveT = null;
    if (note) api.writeDrawing(note, serialize());
  }
  const scheduleSave = () => { clearTimeout(saveT); saveT = setTimeout(save, 500); };
  const snapshot = () => { history.push(strokes.slice()); if (history.length > 100) history.shift(); };

  function point(e) {
    const r = scroll.getBoundingClientRect();
    return [+(e.clientX - r.left - center()).toFixed(1), +(e.clientY - r.top + scroll.scrollTop).toFixed(1)];
  }
  // distance from point to segment, so fast strokes with few points still get erased
  function segDist(x, y, [ax, ay], [bx, by]) {
    const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
    const t = l ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l)) : 0;
    return Math.hypot(x - ax - t * dx, y - ay - t * dy);
  }
  const touches = (s, x, y) => s.pts.some((p, i) => segDist(x, y - (s.dy || 0), p, s.pts[i + 1] || p) < 10 + s.w);
  function eraseAt([x, y]) {
    const keep = strokes.filter((s) => !touches(s, x, y));
    if (keep.length !== strokes.length) { strokes = keep; render(); scheduleSave(); return true; }
    return false;
  }

  svg.addEventListener('pointerdown', (e) => {
    if (!active || e.button !== 0) return;
    svg.setPointerCapture(e.pointerId);
    snapshot();
    if (tool === 'eraser') { cur = { erasing: true, changed: eraseAt(point(e)) }; return; }
    cur = { w: SIZES[size], pts: [point(e)] };
    cur.el = makePath(cur); g.appendChild(cur.el);
  });
  svg.addEventListener('pointermove', (e) => {
    if (!cur) return;
    if (cur.erasing) { cur.changed = eraseAt(point(e)) || cur.changed; return; }
    const p = point(e), l = cur.pts[cur.pts.length - 1];
    if (Math.hypot(p[0] - l[0], p[1] - l[1]) < 1.5) return;
    cur.pts.push(p); cur.el.setAttribute('d', pathD(cur.pts));
  });
  const end = () => {
    if (!cur) return;
    if (!cur.erasing) { const s = { w: cur.w, pts: cur.pts, el: cur.el }; anchor(s); strokes.push(s); scheduleSave(); }
    else if (!cur.changed) history.pop(); // nothing erased → no undo step
    cur = null;
  };
  svg.addEventListener('pointerup', end);
  svg.addEventListener('pointercancel', end);

  function setTool(t) {
    tool = t;
    bar.querySelectorAll('[data-tool]').forEach((b) => b.classList.toggle('on', b.dataset.tool === t));
    svg.dataset.tool = t;
  }
  function setSize(i) {
    size = i; setTool('pen');
    bar.querySelectorAll('[data-size]').forEach((b) => b.classList.toggle('on', +b.dataset.size === i));
  }
  function undo() {
    if (!history.length) return;
    strokes = history.pop(); render(); scheduleSave();
  }
  function clear() {
    if (!strokes.length) return;
    snapshot(); strokes = []; render(); scheduleSave();
    flash('Cleared — Ctrl+Z to undo');
  }
  function setActive(on) {
    active = on;
    document.body.classList.toggle('drawing', on);
    bar.classList.toggle('show', on);
    if (on) { fit(); document.activeElement?.blur(); }
  }

  bar.addEventListener('mousedown', (e) => e.preventDefault());
  bar.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.tool) setTool(b.dataset.tool);
    if (b.dataset.size) setSize(+b.dataset.size);
    if (b.dataset.act === 'undo') undo();
    if (b.dataset.act === 'clear') clear();
    if (b.dataset.act === 'done') setActive(false);
  });
  addEventListener('keydown', (e) => {
    if (!active) return;
    if (e.key === 'Escape') { e.preventDefault(); setActive(false); }
    else if (e.ctrlKey && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); }
    else if (e.key.toLowerCase() === 'e') setTool('eraser');
    else if (e.key.toLowerCase() === 'p') setTool('pen');
    else if (['1', '2', '3'].includes(e.key)) setSize(+e.key - 1);
  }, true);

  setTool('pen'); setSize(1);

  return {
    get active() { return active; },
    toggle: () => setActive(!active),
    off: () => setActive(false),
    async load(name) {
      if (saveT) save();
      note = name; history = []; laidOut = false;
      strokes = parse(await api.readDrawing(name));
      render(); // pinned to the text once the note's text is on the page (relayout)
    },
    flush: () => { if (saveT) save(); },
    relayout: () => fit(),
    bottom: () => (strokes.length ? Math.max(...strokes.flatMap((s) => s.pts.map((p) => p[1] + (s.dy || 0)))) : 0),
    rename(name) { note = name; },
  };
}
