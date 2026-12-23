// Catch as plain data: where a new thought floats, and what becomes of it as a note or on a canvas. Nothing here touches the page.
import * as M from './canvas-model.js';

/* ---------- the map ---------- */
// the free spot nearest to (cx, cy) for something of this size. taken: boxes [x0, y0, x1, y1]
export function freeSpot(taken, [w, h], [cx, cy], gap = 28) {
  const free = (x, y) => !taken.some((b) => x < b[2] + gap && x + w > b[0] - gap && y < b[3] + gap && y + h > b[1] - gap);
  for (let i = 0; i < 6000; i++) { // outwards in a sunflower's order, a little wider than high, like the window
    const r = 13 * Math.sqrt(i), a = i * 2.399963, x = Math.round(cx + r * 1.35 * Math.cos(a) - w / 2), y = Math.round(cy + r * Math.sin(a) - h / 2);
    if (free(x, y)) return [x, y];
  }
  return [Math.round(cx - w / 2), Math.round(Math.max(...taken.map((b) => b[3])) + gap)];
}
export const around = (boxes) => (boxes.length ? [Math.min(...boxes.map((b) => b[0])), Math.min(...boxes.map((b) => b[1])), Math.max(...boxes.map((b) => b[2])), Math.max(...boxes.map((b) => b[3]))] : null);

/* ---------- when it was caught: in its name, 2026-12-23-140533-… ---------- */
export function when(id, now = new Date()) {
  const m = /^(\d{4})-(\d\d)-(\d\d)-(\d\d)(\d\d)/.exec(id); if (!m) return '';
  const [y, mo, d, h, mi] = m.slice(1).map(Number), days = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()) - new Date(y, mo - 1, d)) / 864e5), time = `${h}:${String(mi).padStart(2, '0')}`;
  if (days === 0) return time; if (days === 1) return 'Yesterday ' + time;
  return `${d} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][mo - 1]}${y === now.getFullYear() ? '' : ' ' + y}`;
}

/* ---------- plain words → Markdown ---------- */
// A thought is plain text. As a note it must read the same: a * stays a *, and every line stays a line of its own.
// Lists, headings and [[links]] typed on the phone do become what they look like.
const LIST = /^\s*([-*+]|\d{1,3}[.)])\s+\S/;
const quiet = (s) => s.split(/(\[\[[^\][]+\]\])/).map((p, i) => (i % 2 ? p : p.replace(/[\\`*~<]|&(?=#?\w+;)|(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, '\\$&'))).join('');
export function markdown(text) {
  const out = []; let list = false;
  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trimEnd(); if (!line.trim()) { list = false; continue; }
    if (LIST.test(line)) { const [, pre, rest] = /^(\s*(?:[-*+]|\d{1,3}[.)])\s+)(.*)$/.exec(line); out.push((list ? '\n' : out.length ? '\n\n' : '') + pre + quiet(rest)); list = true; continue; }
    const head = /^(#{1,3}\s+)(.*)$/.exec(line.trimStart()), t = line.trimStart();
    out.push((out.length ? '\n\n' : '') + (head ? head[1] + quiet(head[2]) : quiet(t).replace(/^([-=+]{2,}|#|>|\d+[.)])/, '\\$1').replace(/^\\(\d+)([.)])/, '$1\\$2'))); list = false;
  }
  return out.join('');
}

// a thought as a note: a short first line is its name, otherwise the first words are
export function asNote(text) {
  const lines = text.trim().split(/\n/), first = lines[0].replace(LIST.test(lines[0]) ? /^\s*([-*+]|\d{1,3}[.)])\s+/ : /^#{1,6}\s+/, '').replace(/\[\[|\]\]/g, '').trim();
  if (first.length <= 70) return { name: first || 'Thought', md: markdown(lines.slice(1).join('\n')) };
  return { name: first.slice(0, 60).replace(/\s+\S*$/, '').replace(/[\s,;:.–-]+$/, '') || first.slice(0, 60), md: markdown(text) };
}

// a thought as a text on a canvas, beside what's there. at: the middle of the view → { doc, id }
export function onCanvas(doc, text, at) {
  const md = markdown(text), lines = text.split('\n'), w = Math.min(620, Math.max(40, ...lines.map((l) => l.length * 9))), h = lines.reduce((n, l) => n + Math.max(1, Math.ceil((l.length * 9) / 620)) * 28, 0);
  const all = M.bounds(doc.items, doc.edges), [x, y] = freeSpot(doc.items.map(M.boxOf), [w, h], at || (all ? [(all[0] + all[2]) / 2, (all[1] + all[3]) / 2] : [0, 0])), id = M.newId();
  return { id, doc: M.add(doc, { items: [{ id, kind: 'text', x, y, w, h, size: 1, md }] }) };
}
