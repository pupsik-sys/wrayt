// Drawings from before 0.5.9 lived on one layer over the whole note (drawings/<note>.svg), pinned to lines of text.
// Now a drawing is a picture inside the note. This works out, for one old layer, which drawings it holds and
// after which line each of them belongs. (The note itself is changed in app.js; the old file is kept in drawings/backup.)
import { tagRe, attrsOf, pointsOf, unesc, boundsOf, near, trim, wrapText } from './ink.js';

const COL = 644; // the width of the writing column those drawings were made on, with x counted from its middle

export function parseOld(svg) {
  const num = (a, k) => (a[k] === undefined ? undefined : +a[k]);
  const pin = (a) => (a['data-a'] === undefined ? {} : {
    a: +a['data-a'], top: +a['data-top'] || 0, k: unesc(a['data-k'] || ''), cov: num(a, 'data-cov') || 0,
  });
  const strokes = [...(svg || '').matchAll(tagRe('path'))].map((m) => attrsOf(m[0])).filter((p) => p['data-pts']).map((p) => ({
    w: +p['stroke-width'] || 2.8, pts: pointsOf(p['data-pts']), dy: +(/translate\(0 (-?[\d.]+)\)/.exec(p.transform || '')?.[1] || 0),
    ...pin(p), g: num(p, 'data-g'), gap: num(p, 'data-gap'),
  })).filter((s) => s.pts.length);
  const texts = [...(svg || '').matchAll(tagRe('text'))].map((m) => attrsOf(m[0])).filter((t) => t['data-text'] !== undefined)
    .map((t) => ({ x: +t['data-x'], y: +t['data-y'], text: unesc(t['data-text']), ...pin(t) }));
  return { strokes, texts };
}
export const hasPins = (old) => [...old.strokes, ...old.texts].every((o) => o.a !== undefined);

// lines: every line of the note, top to bottom: { key, top, bottom, empty, leaf } (leaf: false = a whole list or block)
// → [{ after: index of the line it goes below, blanks: [blank lines it was drawn in], ink, width, x (% from the left) }]
export function planOld(old, lines) {
  if (!lines.length) return [];
  const leaves = lines.map((l, i) => ({ ...l, i })).filter((l) => l.leaf !== false);
  const find = (s) => { // its line again: the same first words nearest to where it was, or else the same place in the note
    let best = -1, dist = Infinity;
    lines.forEach((l, i) => { if (l.key === s.k && Math.abs(i - s.a) < dist) { best = i; dist = Math.abs(i - s.a); } });
    return best >= 0 ? best : Math.max(0, Math.min(s.a, lines.length - 1));
  };
  const leafFrom = (i) => { const j = leaves.findIndex((l) => l.i >= i); return j < 0 ? leaves.length - 1 : j; };

  // 1. the parts: strokes that belong together, and text fields (all in page coordinates)
  const parts = [], byG = new Map();
  for (const s of old.strokes) {
    const st = { w: s.w, pts: s.pts.map(([x, y]) => [x, y + s.dy]) }, box = boundsOf([st]);
    const part = s.g !== undefined ? byG.get(s.g) : parts.find((p) => p.loose && near(p.box, box));
    if (part) { part.strokes.push(st); part.box = boundsOf(part.strokes); continue; }
    const p = { strokes: [st], texts: [], box, loose: s.g === undefined, pin: s.a === undefined ? null : { ...s, top: s.top + s.dy } };
    parts.push(p); if (s.g !== undefined) byG.set(s.g, p);
  }
  for (const t of old.texts) {
    const tx = { x: t.x + 12, y: t.y + 8, text: wrapText(t.text, 356) };
    parts.push({ strokes: [], texts: [tx], box: boundsOf([], [tx]), pin: t.a === undefined ? null : t });
  }

  // 2. for each part: the lines it lay over (from … to, as indexes into leaves)
  for (const p of parts) {
    const [, y0, , y1] = p.box;
    if (p.pin) {
      const i = find(p.pin); p.from = leafFrom(i);
      if (p.pin.cov) p.to = p.from + p.pin.cov - 1;
      else if (p.pin.gap != null) p.to = p.from;
      else { p.to = p.from; while (leaves[p.to + 1] && leaves[p.to + 1].top - lines[i].top < y1 - p.pin.top - 2) p.to++; }
    } else {
      p.from = 0; leaves.forEach((l, j) => { if (l.top <= y0 + 2) p.from = j; });
      p.to = p.from; while (leaves[p.to + 1] && leaves[p.to + 1].top < y1 - 2) p.to++;
    }
    p.to = Math.min(p.to, leaves.length - 1);
  }

  // 3. parts at the same height were one picture to you (boxes with labels beside them…): keep them together
  parts.sort((a, b) => a.box[1] - b.box[1]);
  const groups = [];
  for (const p of parts) {
    const g = groups[groups.length - 1];
    if (g && p.box[1] <= g.y1 + 8) { g.parts.push(p); g.y1 = Math.max(g.y1, p.box[3]); } else groups.push({ parts: [p], y1: p.box[3] });
  }

  return groups.map(({ parts: ps }) => {
    const t = trim({ strokes: ps.flatMap((p) => p.strokes), texts: ps.flatMap((p) => p.texts) });
    const from = Math.min(...ps.map((p) => p.from)), to = Math.max(...ps.map((p) => p.to));
    const { x: left, y, ...ink } = t, width = Math.min(COL, ink.w);
    // blank lines at the end of what it covered were only there to make room for it; blank lines between words stay
    const blanks = [];
    for (let j = to; j >= from && leaves[j].empty; j--) blanks.unshift(leaves[j].i);
    return {
      after: leaves[to].i, blanks,
      ink, width, x: Math.round(Math.max(0, Math.min(100 - (width / COL) * 100, ((left + COL / 2) / COL) * 100)) * 10) / 10, y,
    };
  }).sort((a, b) => a.after - b.after || a.y - b.y);
}
