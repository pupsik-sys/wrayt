// A canvas as plain data, and the maths on it. Nothing here touches the page.
// { items: [{ id, kind, x, y, w, h, … }], edges: [{ id, from, to, … }] }, back to front. Never changed in place:
// every edit makes new objects, so undo only has to keep the old ones.
//   text   md, size (1 = normal), wrap (the width, at size 1, where its lines break; none = the usual 620), font, shade.
//          Its w and h are always just the room its words take
//   shape  shape: rect | ellipse, fill: none | soft | white, line: 0 | 1.5 | 3, dash, shade, md
//   note   note (its name), size, fit (as high as what's written in it)     image  src     ink  strokes, iw, ih (their own size)     frame  label
//   edge   from/to: { id } on an item, or { x, y } loose · curve, line, dash, shade, head: none | end | both, label
// The file is JSON Canvas (jsoncanvas.org), an open format other apps read too; what it has no word for goes under "wrayt".
import { boundsOf, touches } from './ink.js';

export const empty = () => ({ items: [], edges: [] });
const r1 = (n) => Math.round(n * 10) / 10, r4 = (n) => Math.round(n * 1e4) / 1e4;
export const newId = () => Math.random().toString(16).slice(2, 10) + Math.random().toString(16).slice(2, 10);

/* ---------- the file ---------- */
const KNOWN = new Set(['id', 'type', 'x', 'y', 'width', 'height', 'text', 'file', 'label', 'url', 'wrayt']);
const num = (v, d) => (Number.isFinite(+v) ? +v : d);
const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== false));

const sizeIn = (x) => (num(x.size, 0) > 0 ? +x.size : undefined), sizeOut = (it) => (r4(it.size || 1) === 1 ? undefined : r4(it.size));
const extra = (o) => { const x = clean(o); return Object.keys(x).length ? { wrayt: x } : {}; };
// pen strokes from a file: numbers only
const penOnly = (a) => (Array.isArray(a) ? a : []).map((s) => ({ w: num(s?.w, 2.8), pts: (Array.isArray(s?.pts) ? s.pts : []).filter((p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)) })).filter((s) => s.pts.length);

export function parse(text) {
  if (!text?.trim()) return empty();
  const j = JSON.parse(text); // (a broken file throws: better than showing it empty and saving over it)
  const items = [], ids = new Set();
  for (const n of j.nodes || []) {
    if (!n || n.id === undefined || ids.has(String(n.id))) continue;
    const more = Object.fromEntries(Object.entries(n).filter(([k]) => !KNOWN.has(k))), x = n.wrayt || {};
    const it = { id: String(n.id), x: num(n.x, 0), y: num(n.y, 0), w: Math.max(1, num(n.width, 200)), h: Math.max(1, num(n.height, 60)), ...(Object.keys(more).length ? { more } : {}) };
    ids.add(it.id);
    if (n.type === 'group') items.push({ ...it, kind: 'frame', label: n.label || '' });
    else if (n.type === 'file' && /\.md$/i.test(n.file || '')) items.push(clean({ ...it, kind: 'note', note: n.file.split('/').pop().slice(0, -3), size: sizeIn(x), fit: x.fit }));
    else if (n.type === 'file') items.push({ ...it, kind: 'image', src: n.file || '' });
    else if (x.kind === 'ink') items.push({ ...it, kind: 'ink', strokes: penOnly(x.strokes), iw: num(x.iw, it.w) || it.w, ih: num(x.ih, it.h) || it.h });
    else if (x.kind === 'shape') items.push(clean({ ...it, ...x, md: n.text || '' }));
    else { // (before 0.5.10, and in other apps, a text that isn't "auto" is a box of that width: its lines go on breaking there)
      const md = n.type === 'link' ? n.url || '' : n.text || '', size = sizeIn(x) || 1, room = Math.ceil((it.w / size) * 10) / 10;
      let wrap = num(x.wrap, 0) > 0 ? +x.wrap : x.auto ? undefined : room;
      if (!x.wrap && !x.auto && !/[<|`]|!\[/.test(md)) { // …unless that box is far too wide for these words: then it only got so wide by making them bigger
        const long = Math.max(0, ...md.split('\n').map((l) => l.length)), most = Math.max(60, long * 21); // (the widest letters there are, in the biggest heading)
        if (room > 620 && long <= 29) wrap = undefined;
        if (room > most) it.w = most * size;
      }
      items.push(clean({ ...it, size, wrap, font: x.font, shade: x.shade, kind: 'text', md }));
    }
  }
  const end = (v) => (v && ids.has(String(v.id)) ? { id: String(v.id) } : v && Number.isFinite(v.x) ? { x: v.x, y: v.y } : null);
  const edges = [];
  for (const e of [...(j.edges || []), ...(j.wrayt?.lines || [])]) {
    const from = end(e.from || { id: e.fromNode }), to = end(e.to || { id: e.toNode });
    if (!from || !to || e.id === undefined || ids.has(String(e.id))) continue;
    ids.add(String(e.id));
    const a = e.fromEnd === 'arrow', b = (e.toEnd || 'arrow') === 'arrow', x = e.wrayt || {};
    edges.push(clean({ id: String(e.id), from, to, label: e.label || undefined, curve: x.curve ?? true, line: x.line || 1.5, dash: x.dash, shade: x.shade, head: a && b ? 'both' : b ? 'end' : a ? 'start' : 'none' }));
  }
  return { items, edges };
}

export function serialize({ items, edges }) {
  const nodes = items.map((it) => {
    const o = { ...it.more, id: it.id, type: 'text', x: r1(it.x), y: r1(it.y), width: r1(it.w), height: r1(it.h) };
    if (it.kind === 'frame') return { ...o, type: 'group', label: it.label || '' };
    if (it.kind === 'note') return { ...o, type: 'file', file: it.note + '.md', ...extra({ size: sizeOut(it), fit: it.fit }) };
    if (it.kind === 'image') return { ...o, type: 'file', file: it.src };
    if (it.kind === 'ink') return { ...o, text: '', wrayt: { kind: 'ink', iw: it.iw, ih: it.ih, strokes: it.strokes } };
    if (it.kind === 'shape') return { ...o, text: it.md || '', wrayt: clean({ kind: 'shape', shape: it.shape, fill: it.fill, line: it.line, dash: it.dash, shade: it.shade }) };
    return { ...o, text: it.md || '', ...extra({ size: sizeOut(it), auto: !it.wrap, wrap: it.wrap, font: it.font, shade: it.shade }) }; // (auto: so 0.5.9 opens it well too)
  });
  const out = { nodes, edges: [] }, lines = [], byId = new Map(items.map((i) => [i.id, i]));
  for (const e of edges) {
    const o = clean({ id: e.id, label: e.label, fromEnd: ['start', 'both'].includes(e.head) ? 'arrow' : 'none', toEnd: ['end', 'both'].includes(e.head) ? 'arrow' : 'none',
      wrayt: { curve: !!e.curve, ...clean({ line: e.line, dash: e.dash, shade: e.shade }) } });
    if (e.curve === undefined || e.curve === false) o.wrayt.curve = false;
    if (e.from.id && e.to.id) { const s = sidesOf(byId.get(e.from.id), byId.get(e.to.id)); out.edges.push({ ...o, fromNode: e.from.id, fromSide: s[0], toNode: e.to.id, toSide: s[1] }); }
    else lines.push({ ...o, from: e.from.id ? e.from : { x: r1(e.from.x), y: r1(e.from.y) }, to: e.to.id ? e.to : { x: r1(e.to.x), y: r1(e.to.y) } });
  }
  if (lines.length) out.wrayt = { lines };
  return JSON.stringify(out, null, 1);
}

// what's written on it, for the search
export const plainText = (text) => {
  try { const d = parse(text); return [...d.items.map((i) => i.md || i.label || i.note || ''), ...d.edges.map((e) => e.label || '')].filter(Boolean).join('\n'); } catch { return ''; }
};
// a note was renamed: its windows and the [[links]] to it follow
export function renameNote(text, old, name, linkRe) {
  let hit = false;
  const d = parse(text), items = d.items.map((it) => {
    if (it.kind === 'note' && it.note === old) { hit = true; return { ...it, note: name }; }
    if (!it.md) return it;
    const md = it.md.replace(linkRe, `[[${name}`);
    if (md === it.md) return it;
    hit = true; return { ...it, md };
  });
  return hit ? serialize({ ...d, items }) : text;
}

/* ---------- boxes: [left, top, right, bottom] ---------- */
export const boxOf = (it) => [it.x, it.y, it.x + it.w, it.y + it.h];
export function bounds(items, edges = []) {
  let b = null;
  const put = (x0, y0, x1, y1) => { b = b ? [Math.min(b[0], x0), Math.min(b[1], y0), Math.max(b[2], x1), Math.max(b[3], y1)] : [x0, y0, x1, y1]; };
  for (const it of items) put(...boxOf(it));
  for (const e of edges) for (const p of [e.from, e.to]) if (!p.id) put(p.x, p.y, p.x, p.y);
  return b;
}
const meets = (a, b) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];
const within = (a, b) => a[0] >= b[0] && a[1] >= b[1] && a[2] <= b[2] && a[3] <= b[3];

/* ---------- what is where ---------- */
// ink counts only near its lines, so a circle drawn around something doesn't lie on top of it
export const nearInk = (it, x, y, r) => { const k = it.w / it.iw; return it.strokes.some((s) => touches(s, (x - it.x) / k, (y - it.y) / k, r / k)); };
export function itemAt({ items }, x, y, { r = 8, sel, not } = {}) {
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (it.kind === 'frame' || not?.has(it.id)) continue;
    const pad = it.kind === 'ink' ? r : 0;
    if (x < it.x - pad || y < it.y - pad || x > it.x + it.w + pad || y > it.y + it.h + pad) continue;
    if (it.kind === 'ink' && !sel?.has(it.id) && !nearInk(it, x, y, r)) continue;
    return it.id;
  }
  return null;
}
export function frameEdgeAt({ items }, x, y, r = 6) {
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i]; if (it.kind !== 'frame') continue;
    const [a, b, c, d] = boxOf(it);
    if (x < a - r || x > c + r || y < b - r || y > d + r) continue;
    if (x < a + r || x > c - r || y < b + r || y > d - r) return it.id;
  }
  return null;
}
// everything a selection rectangle catches: whatever it touches, frames only when they're all the way in
export function inside(doc, box) {
  const ids = doc.items.filter((it) => (it.kind === 'frame' ? within(boxOf(it), box) : meets(boxOf(it), box))).map((it) => it.id), got = new Set(ids);
  const byId = new Map(doc.items.map((i) => [i.id, i])), at = (p) => (p.id ? got.has(p.id) || (byId.has(p.id) && within(boxOf(byId.get(p.id)), box)) : within([p.x, p.y, p.x, p.y], box));
  return [...ids, ...doc.edges.filter((e) => at(e.from) && at(e.to)).map((e) => e.id)];
}
// a frame carries what's in it (in = its middle is), frames in frames too
export function withContents(doc, ids) {
  const out = new Set(ids);
  for (const f of doc.items) {
    if (f.kind !== 'frame' || !ids.has(f.id)) continue;
    for (const it of doc.items) if (it.id !== f.id && it.x + it.w / 2 > f.x && it.x + it.w / 2 < f.x + f.w && it.y + it.h / 2 > f.y && it.y + it.h / 2 < f.y + f.h && (it.kind !== 'frame' || it.w * it.h < f.w * f.h)) out.add(it.id);
    for (const e of doc.edges) if ([e.from, e.to].some((p) => !p.id) && [e.from, e.to].every((p) => p.id || (p.x > f.x && p.x < f.x + f.w && p.y > f.y && p.y < f.y + f.h))) out.add(e.id);
  }
  return out;
}

/* ---------- edits ---------- */
export const patch = (doc, id, more) => ({ items: doc.items.map((i) => (i.id === id ? { ...i, ...more } : i)), edges: doc.edges.map((e) => (e.id === id ? { ...e, ...more } : e)) });
export const move = (doc, ids, dx, dy) => ({
  items: doc.items.map((i) => (ids.has(i.id) ? { ...i, x: i.x + dx, y: i.y + dy } : i)),
  edges: doc.edges.map((e) => {
    if (!ids.has(e.id) || (e.from.id && e.to.id)) return e;
    const go = (p) => (p.id ? p : { x: p.x + dx, y: p.y + dy });
    return { ...e, from: go(e.from), to: go(e.to) };
  }),
});
export const remove = (doc, ids) => ({ items: doc.items.filter((i) => !ids.has(i.id)), edges: doc.edges.filter((e) => !ids.has(e.id) && !ids.has(e.from.id) && !ids.has(e.to.id)) });
export function toEnd(doc, ids, front) {
  const a = doc.items.filter((i) => !ids.has(i.id)), b = doc.items.filter((i) => ids.has(i.id));
  return { ...doc, items: front ? [...a, ...b] : [...b, ...a] };
}
// the picked things on their own (arrows only when both of their ends come along)
export function pick(doc, ids) {
  const has = (p) => !p.id || ids.has(p.id);
  return { items: doc.items.filter((i) => ids.has(i.id)), edges: doc.edges.filter((e) => has(e.from) && has(e.to) && (ids.has(e.id) || (e.from.id && e.to.id))) };
}
export function clone(part, dx, dy) {
  const now = new Map([...part.items, ...part.edges].map((o) => [o.id, newId()])), go = (p) => (p.id ? { id: now.get(p.id) } : { x: p.x + dx, y: p.y + dy });
  return { items: part.items.map((i) => ({ ...i, id: now.get(i.id), x: i.x + dx, y: i.y + dy })), edges: part.edges.map((e) => ({ ...e, id: now.get(e.id), from: go(e.from), to: go(e.to) })) };
}
export const add = (doc, part) => ({ items: [...doc.items, ...(part.items || [])], edges: [...doc.edges, ...(part.edges || [])] });

/* ---------- resizing ---------- */
// drag handle h ('n', 'se'…) by dx, dy → the new box. ratio: keep the shape, at most `most` times as big · snap(axis, value) may pull an edge to a line
export function resize([x0, y0, x1, y1], h, dx, dy, { ratio = false, most = Infinity, minW = 20, minH = 20, snap = (_, v) => v } = {}) {
  const w = x1 - x0, hh = y1 - y0;
  if (ratio && h.length === 2) {
    const kx = (w + (h.includes('w') ? -dx : dx)) / w, ky = (hh + (h.includes('n') ? -dy : dy)) / hh;
    const k = Math.min(most, Math.max(minW / w, minH / hh, Math.abs(kx - 1) > Math.abs(ky - 1) ? kx : ky));
    return [h.includes('w') ? x1 - w * k : x0, h.includes('n') ? y1 - hh * k : y0, h.includes('w') ? x1 : x0 + w * k, h.includes('n') ? y1 : y0 + hh * k];
  }
  if (h.includes('e')) x1 = Math.max(x0 + minW, snap('x', x1 + dx)); if (h.includes('w')) x0 = Math.min(x1 - minW, snap('x', x0 + dx));
  if (h.includes('s')) y1 = Math.max(y0 + minH, snap('y', y1 + dy)); if (h.includes('n')) y0 = Math.min(y1 - minH, snap('y', y0 + dy));
  return [x0, y0, x1, y1];
}
// k times as big; a text and a note window with everything in them: the same lines, larger
export const scaled = (i, k) => ({ w: i.w * k, h: i.h * k, ...(i.kind === 'text' || i.kind === 'note' ? { size: (i.size || 1) * k } : {}) });
// the box of something with words in it, now that these take w × h (at size 1, and all of the window for a note) → what
// changes, or null. hold: { x, y } the right and the bottom edge, when these have to stay where they are
export const NOTE_MAX = 720; // a window that fits its note stops growing here (at size 1) and scrolls
export function hug(it, [w, h], hold) {
  const s = it.size || 1, up = (n) => Math.ceil(n * 10 - 0.01) / 10;
  const box = it.kind === 'text' ? { w: up(w * s), h: up(h * s) } : it.kind === 'note' ? (it.fit ? { h: Math.min(NOTE_MAX, h) * s } : {}) : { h: Math.max(it.h, h) };
  if (hold?.x !== undefined) box.x = hold.x - (box.w ?? it.w); if (hold?.y !== undefined) box.y = hold.y - (box.h ?? it.h);
  return Object.keys(box).some((k) => Math.abs(box[k] - it[k]) > 0.01) ? box : null;
}
// one box becomes another: put everything in it at the same place, scaled along
export function fitInto(items, a, b) {
  const k = (b[2] - b[0]) / (a[2] - a[0]);
  return new Map(items.map((i) => [i.id, { x: b[0] + (i.x - a[0]) * k, y: b[1] + (i.y - a[1]) * k, ...scaled(i, k) }]));
}

/* ---------- snapping ---------- */
const lines = (b, axis) => (axis === 'x' ? [b[0], (b[0] + b[2]) / 2, b[2]] : [b[1], (b[1] + b[3]) / 2, b[3]]);
// the nearest line to any of `at` (within t) → { d: how far to move, guides: [{ axis, at, from, to }] }
export function snapTo(box, at, axis, others, t) {
  let d = null;
  for (const o of others) for (const l of lines(o, axis)) for (const a of at) if (Math.abs(l - a) <= t && (d === null || Math.abs(l - a) < Math.abs(d))) d = l - a;
  if (d === null) return { d: 0, guides: [] };
  const [p, q] = axis === 'x' ? [1, 3] : [0, 2], guides = new Map();
  for (const o of others) for (const l of lines(o, axis)) for (const a of at) if (Math.abs(l - a - d) < 0.01) {
    const g = guides.get(l) || { axis, at: l, from: box[p], to: box[q] };
    guides.set(l, { ...g, from: Math.min(g.from, o[p]), to: Math.max(g.to, o[q]) });
  }
  return { d, guides: [...guides.values()] };
}
export function snapMove(box, others, t) {
  const x = snapTo(box, lines(box, 'x'), 'x', others, t), y = snapTo(box, lines(box, 'y'), 'y', others, t);
  const long = (g) => (g.axis === 'x' ? { ...g, from: Math.min(g.from, box[1] + y.d), to: Math.max(g.to, box[3] + y.d) } : { ...g, from: Math.min(g.from, box[0] + x.d), to: Math.max(g.to, box[2] + x.d) });
  return { dx: x.d, dy: y.d, guides: [...x.guides, ...y.guides].map(long) };
}

/* ---------- align and spread ---------- */
export function align(items, how) {
  const [x0, y0, x1, y1] = bounds(items);
  return new Map(items.map((i) => [i.id, how === 'left' ? { x: x0 } : how === 'right' ? { x: x1 - i.w } : how === 'center' ? { x: (x0 + x1 - i.w) / 2 }
    : how === 'top' ? { y: y0 } : how === 'bottom' ? { y: y1 - i.h } : { y: (y0 + y1 - i.h) / 2 }]));
}
export function spread(items, axis) { // the same gap between all of them; the first and last stay
  const [p, s] = axis === 'x' ? ['x', 'w'] : ['y', 'h'], a = [...items].sort((m, n) => m[p] + m[s] / 2 - n[p] - n[s] / 2);
  const last = a[a.length - 1], gap = (last[p] + last[s] - a[0][p] - a.reduce((k, i) => k + i[s], 0)) / (a.length - 1);
  let at = a[0][p];
  return new Map(a.map((i) => { const o = [i.id, { [p]: at }]; at += i[s] + gap; return o; }));
}
export const place = (doc, spots) => ({ ...doc, items: doc.items.map((i) => (spots.has(i.id) ? { ...i, ...spots.get(i.id) } : i)) });

/* ---------- arrows ---------- */
const N = { left: [-1, 0], right: [1, 0], top: [0, -1], bottom: [0, 1] };
const asBox = (p) => (p.w === undefined ? { x: p.x, y: p.y, w: 0, h: 0 } : p);
// which sides of the two face each other
export function sidesOf(a, b) {
  a = asBox(a); b = asBox(b);
  const gx = Math.max(b.x - a.x - a.w, a.x - b.x - b.w), gy = Math.max(b.y - a.y - a.h, a.y - b.y - b.h);
  if (gx >= gy) return b.x + b.w / 2 >= a.x + a.w / 2 ? ['right', 'left'] : ['left', 'right'];
  return b.y + b.h / 2 >= a.y + a.h / 2 ? ['bottom', 'top'] : ['top', 'bottom'];
}
const middle = (o, side, gap) => { const [nx, ny] = N[side]; return [o.x + o.w / 2 + nx * (o.w / 2 + gap), o.y + o.h / 2 + ny * (o.h / 2 + gap)]; };
// from the middle of o towards (x, y): where the line leaves it
function edgeOf(o, x, y, gap) {
  const cx = o.x + o.w / 2, cy = o.y + o.h / 2, dx = x - cx, dy = y - cy, l = Math.hypot(dx, dy);
  if (!l || !o.w || !o.h) return [cx, cy];
  const k = o.kind === 'shape' && o.shape === 'ellipse' ? 1 / Math.hypot(dx / (o.w / 2), dy / (o.h / 2)) : Math.min(dx ? o.w / 2 / Math.abs(dx) : Infinity, dy ? o.h / 2 / Math.abs(dy) : Infinity);
  const t = Math.min(1, k + gap / l);
  return [cx + dx * t, cy + dy * t];
}
// a, b: items or loose points → { d, a: [x, y], b: [x, y], mid, heads: [path at the start, path at the end] }
export function route(e, a, b, gap = 7) {
  const A = asBox(a), B = asBox(b), ga = a.w === undefined ? 0 : gap, gb = b.w === undefined ? 0 : gap;
  let p, q, d, mid, da, db; // da, db: the way the line runs into each end
  if (e.curve) {
    const [sa, sb] = sidesOf(a, b); p = middle(A, sa, ga); q = middle(B, sb, gb);
    const c = Math.max(12, Math.min(180, Math.hypot(q[0] - p[0], q[1] - p[1]) * 0.42)), n = N[sa], m = N[sb];
    const p1 = [p[0] + n[0] * c, p[1] + n[1] * c], q1 = [q[0] + m[0] * c, q[1] + m[1] * c];
    d = `M${r1(p[0])} ${r1(p[1])}C${r1(p1[0])} ${r1(p1[1])} ${r1(q1[0])} ${r1(q1[1])} ${r1(q[0])} ${r1(q[1])}`;
    mid = [0, 1].map((i) => (p[i] + 3 * p1[i] + 3 * q1[i] + q[i]) / 8); da = [-n[0], -n[1]]; db = [-m[0], -m[1]];
  } else {
    p = edgeOf({ ...A, kind: a.kind, shape: a.shape }, B.x + B.w / 2, B.y + B.h / 2, ga); q = edgeOf({ ...B, kind: b.kind, shape: b.shape }, A.x + A.w / 2, A.y + A.h / 2, gb);
    d = `M${r1(p[0])} ${r1(p[1])}L${r1(q[0])} ${r1(q[1])}`; mid = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1; db = [(q[0] - p[0]) / l, (q[1] - p[1]) / l]; da = [-db[0], -db[1]];
  }
  const s = 8 + (e.line || 1.5) * 1.6, head = ([x, y], [ux, uy]) => { const w = s * 0.55; return `M${r1(x - ux * s - uy * w)} ${r1(y - uy * s + ux * w)}L${r1(x)} ${r1(y)}L${r1(x - ux * s + uy * w)} ${r1(y - uy * s - ux * w)}`; };
  return { d, a: p, b: q, mid, heads: [['start', 'both'].includes(e.head) ? head(p, da) : '', ['end', 'both'].includes(e.head) ? head(q, db) : ''] };
}

/* ---------- ink ---------- */
const deep = (n) => Math.round(n * 100) / 100;
// strokes in canvas coordinates → an ink item (and back)
export function inkItem(strokes, id = newId()) {
  const [x0, y0, x1, y1] = boundsOf(strokes), x = r1(x0 - 4), y = r1(y0 - 4), w = Math.ceil(x1 + 4 - x), h = Math.ceil(y1 + 4 - y);
  return { id, kind: 'ink', x, y, w, h, iw: w, ih: h, strokes: strokes.map((s) => ({ w: deep(s.w), pts: s.pts.map(([a, b]) => [deep(a - x), deep(b - y)]) })) };
}
export const inkStrokes = (it) => { const k = it.w / it.iw; return it.strokes.map((s) => ({ w: s.w * k, pts: s.pts.map(([a, b]) => [a * k + it.x, b * k + it.y]) })); };
export function eraseAt(doc, x, y, r) {
  let hit = false; const gone = new Set();
  const items = doc.items.map((it) => {
    if (it.kind !== 'ink' || x < it.x - r || y < it.y - r || x > it.x + it.w + r || y > it.y + it.h + r) return it;
    const k = it.w / it.iw, left = it.strokes.filter((s) => !touches(s, (x - it.x) / k, (y - it.y) / k, r / k));
    if (left.length === it.strokes.length) return it;
    hit = true; if (!left.length) { gone.add(it.id); return it; }
    return inkItem(inkStrokes({ ...it, strokes: left }), it.id);
  });
  return hit ? remove({ ...doc, items }, gone) : doc;
}
