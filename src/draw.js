// Full-page white-ink drawing layer that scrolls with the text.
// x is stored relative to the page centre, y relative to the top of the page.
// Every stroke is also pinned to the line of text it was drawn at (which line, its first words,
// and where that line was): when zooming or resizing re-wraps the text, the stroke moves with
// its line instead of ending up on top of other words.
const NS = 'http://www.w3.org/2000/svg';
const SIZES = [1.6, 2.8, 5];
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

export function createDraw({ scroll, page, api, flash, blocks = () => [], ready = () => true, makeRoom = () => {} }) {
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

  /* ---- pinning drawings to the text ---- */
  // Strokes drawn close together are one drawing (same g) and always move together. A drawing is
  // pinned to the line it starts at (which line, its first words, where that line was): when zooming
  // or resizing re-wraps the text, the drawing moves with that line. A drawing made in empty space
  // (no text beside it) also keeps the text below from sliding under it: that text is pushed down
  // (gap = the room to keep between the drawing and that text).
  const NEAR = 36;
  const boxOf = (ss, useDy = true) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const s of ss) { const dy = useDy ? s.dy || 0 : 0; for (const [x, y] of s.pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y + dy); y1 = Math.max(y1, y + dy); } }
    return [x0, y0, x1, y1];
  };
  const near = (a, b) => a[0] - NEAR <= b[2] && b[0] - NEAR <= a[2] && a[1] - NEAR <= b[3] && b[1] - NEAR <= a[3];
  const newId = () => Math.max(-1, ...strokes.map((s) => (s.g === undefined ? -1 : s.g))) + 1;
  // the line a point belongs to: the last one that starts above it
  const lineAt = (y, list) => { let i = 0; list.forEach((b, k) => { if (b.top <= y + 2) i = k; }); return i; };

  // pin a whole drawing (its points are where it is on the page right now) to the current layout
  function pin(group, list, g) {
    const [, y0, , y1] = boxOf(group, false);
    const i = lineAt(y0, list), b = list[i];
    const beside = list.some((o) => !o.empty && o.top < y1 - 2 && o.bottom > y0 + 2);
    let gap = null;
    if (!beside) { const nb = list.find((o, k) => k > i && !o.empty); if (nb) gap = Math.round(Math.max(0, Math.min(24, nb.top + nb.room - y1))); }
    for (const s of group) Object.assign(s, { a: i, k: b.key, top: +b.top.toFixed(1), dy: 0, g, gap });
  }
  // find the drawing's line again (same first words, nearest to where it was), or fall back to its index
  function find(s, list) {
    let best = -1, dist = Infinity;
    list.forEach((b, k) => { if (b.key === s.k && Math.abs(k - s.a) < dist) { best = k; dist = Math.abs(k - s.a); } });
    return best >= 0 ? best : Math.min(s.a, list.length - 1);
  }
  // drawings saved before 0.5.2 were pinned stroke by stroke (so a drawing could fall apart):
  // join the strokes that were drawn close together, as they were drawn, under the topmost one's line
  function migrate(list) {
    const loose = strokes.filter((s) => s.g === undefined);
    if (!loose.length) return;
    for (const s of loose) if (s.a === undefined) { s.dy = 0; const i = lineAt(boxOf([s], false)[1], list); Object.assign(s, { a: i, k: list[i].key, top: +list[i].top.toFixed(1) }); }
    const boxes = loose.map((s) => boxOf([s], false)), parent = loose.map((_, i) => i);
    const root = (i) => (parent[i] === i ? i : (parent[i] = root(parent[i])));
    for (let i = 0; i < loose.length; i++) for (let j = i + 1; j < loose.length; j++) if (near(boxes[i], boxes[j])) parent[root(i)] = root(j);
    const groups = new Map();
    loose.forEach((s, i) => { const r = root(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(s); });
    let g = newId();
    for (const ss of groups.values()) {
      const s0 = ss.reduce((a, b) => (boxOf([b], false)[1] < boxOf([a], false)[1] ? b : a));
      const b = list[find(s0, list)], [, y0, , y1] = boxOf(ss, false);
      // drawn below the text of its line → it was drawn in empty space
      const gap = b && (b.empty || y0 - s0.top >= b.bottom - b.top - 4) ? 16 : null;
      for (const s of ss) Object.assign(s, { a: s0.a, k: s0.k, top: s0.top, g, gap, fresh: true });
      g++;
    }
  }
  let laidOut = false, lastRoom = '';
  function relayout() {
    const list = blocks();
    if (!list.length || !note) return;
    if (ready()) migrate(list);
    const groups = new Map(), room = new Map();
    for (const s of strokes) if (s.g !== undefined) { if (!groups.has(s.g)) groups.set(s.g, []); groups.get(s.g).push(s); }
    for (const ss of groups.values()) {
      const s0 = ss[0], ai = find(s0, list), b = list[ai];
      const dy = b ? b.top - s0.top : 0;
      for (const s of ss) if (Math.abs(dy - (s.dy || 0)) > 0.4) { s.dy = dy; s.el?.setAttribute('transform', `translate(0 ${dy.toFixed(1)})`); }
      if (s0.gap == null || !b) continue;
      const k = list.findIndex((o, j) => j > ai && !o.empty);
      if (k < 0) continue;
      const need = Math.ceil(boxOf(ss)[3] + s0.gap - list[k].top);
      if (need > 0) room.set(list[k].i ?? k, Math.max(room.get(list[k].i ?? k) || 0, need));
    }
    const key = [...room].join(';');
    if (key !== lastRoom) { lastRoom = key; makeRoom(room); }
    if (!laidOut && ready()) { laidOut = true; if (strokes.some((s) => s.fresh)) scheduleSave(); }
  }


  // file format: plain SVG, readable in any viewer
  function serialize() {
    if (!strokes.length) return '';
    const h = Math.ceil(Math.max(...strokes.flatMap((s) => s.pts.map((p) => p[1] + (s.dy || 0))))) + 40;
    return `<svg xmlns="${NS}" width="1600" height="${h}" style="background:#000">\n` +
      `<g transform="translate(800,0)" fill="none" stroke="#fff" stroke-linecap="round" stroke-linejoin="round">\n` +
      strokes.map((s) => `<path stroke-width="${s.w}" d="${pathD(s.pts)}"${s.dy ? ` transform="translate(0 ${s.dy.toFixed(1)})"` : ''} data-pts="${s.pts.map((p) => p.join(',')).join(' ')}"`
        + (s.a !== undefined ? ` data-a="${s.a}" data-top="${s.top}" data-k="${esc(s.k)}"` : '') + (s.g !== undefined ? ` data-g="${s.g}"${s.gap != null ? ` data-gap="${s.gap}"` : ''}` : '') + '/>').join('\n') +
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
      if (p.hasAttribute('data-g')) { s.g = +p.getAttribute('data-g'); s.gap = p.hasAttribute('data-gap') ? +p.getAttribute('data-gap') : null; }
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
    if (keep.length !== strokes.length) { strokes = keep; render(); relayout(); scheduleSave(); return true; }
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
    if (!cur.erasing) {
      // a stroke close to a drawing becomes part of it (drawings it bridges join into one)
      const s = { w: cur.w, pts: cur.pts }, bs = boxOf([s], false);
      const gs = new Set(strokes.filter((o) => o.g !== undefined && near(boxOf([o]), bs)).map((o) => o.g));
      const g = gs.size ? [...gs][0] : newId();
      // fresh copies (undo keeps the old ones), moved to where they are on the page right now
      const group = strokes.filter((o) => gs.has(o.g)).map((o) => ({ ...o, el: null, pts: o.pts.map(([x, y]) => [x, +(y + (o.dy || 0)).toFixed(1)]) }));
      group.push(s);
      const list = blocks();
      if (list.length) pin(group, list, g); else for (const o of group) Object.assign(o, { g, dy: 0 });
      strokes = strokes.filter((o) => !gs.has(o.g)).concat(group);
      render(); relayout(); scheduleSave();
    }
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
    strokes = history.pop(); render(); relayout(); scheduleSave();
  }
  function clear() {
    if (!strokes.length) return;
    snapshot(); strokes = []; render(); relayout(); scheduleSave();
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
      note = name; history = []; laidOut = false; lastRoom = '';
      strokes = parse(await api.readDrawing(name));
      render(); // pinned to the text once the note's text is on the page (relayout)
    },
    flush: () => { if (saveT) save(); },
    relayout: () => fit(),
    bottom: () => (strokes.length ? Math.max(...strokes.flatMap((s) => s.pts.map((p) => p[1] + (s.dy || 0)))) : 0),
    rename(name) { note = name; },
  };
}
