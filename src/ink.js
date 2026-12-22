// White ink as plain data: { w, h, strokes: [{ w, pts: [[x, y], …] }], texts: [{ x, y, text, size? }] }.
// Used by the drawings in notes and by the pen on a canvas. Nothing here touches the page.
export const NS = 'http://www.w3.org/2000/svg';
export const SIZES = [1.6, 2.8, 5];
export const TEXT = 15, LEAD = 1.45; // text in a drawing: size in px, line height

export const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export const unesc = (s) => s.replace(/&#10;/g, '\n').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const r1 = (n) => Math.round(n * 10) / 10;

export function pathD(pts) {
  if (pts.length === 1) { const [x, y] = pts[0]; return `M${x} ${y}l0.01 0`; }
  let d = `M${pts[0][0]} ${pts[0][1]}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const [x, y] = pts[i], [nx, ny] = pts[i + 1];
    d += `Q${x} ${y} ${r1((x + nx) / 2)} ${r1((y + ny) / 2)}`;
  }
  const l = pts[pts.length - 1];
  return d + `L${l[0]} ${l[1]}`;
}

// how wide a line of text is; a rough guess unless the page is there to measure it
let ctx = null;
function textWidth(s, size) {
  if (typeof document === 'undefined') return s.length * size * 0.55;
  ctx ||= document.createElement('canvas').getContext('2d');
  ctx.font = `${size}px Inter, system-ui, sans-serif`;
  return ctx.measureText(s).width;
}
export function textBox(t) {
  const size = t.size || TEXT, lines = t.text.split('\n');
  return [t.x, t.y, t.x + Math.max(...lines.map((l) => textWidth(l, size))), t.y + lines.length * size * LEAD];
}
// break long lines so a text is never wider than max
export function wrapText(text, max, size = TEXT) {
  return text.split('\n').map((line) => {
    const out = []; let cur = '';
    for (const word of line.split(' ')) {
      const next = cur ? cur + ' ' + word : word;
      if (cur && textWidth(next, size) > max) { out.push(cur); cur = word; } else cur = next;
    }
    return [...out, cur].join('\n');
  }).join('\n');
}

export function boundsOf(strokes, texts = []) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const put = (a, b, c, d) => { x0 = Math.min(x0, a); y0 = Math.min(y0, b); x1 = Math.max(x1, c); y1 = Math.max(y1, d); };
  for (const s of strokes) { const k = s.w / 2; for (const [x, y] of s.pts) put(x - k, y - k, x + k, y + k); }
  for (const t of texts) put(...textBox(t));
  return [x0, y0, x1, y1];
}

export const shift = ({ strokes, texts }, dx, dy) => ({
  strokes: strokes.map((s) => ({ ...s, pts: s.pts.map(([x, y]) => [r1(x + dx), r1(y + dy)]) })),
  texts: texts.map((t) => ({ ...t, x: r1(t.x + dx), y: r1(t.y + dy) })),
});
// scale by k, then move by dx, dy
export const scaleInk = ({ strokes, texts }, k, dx = 0, dy = 0) => ({
  strokes: strokes.map((s) => ({ ...s, w: r1(s.w * k), pts: s.pts.map(([x, y]) => [r1(x * k + dx), r1(y * k + dy)]) })),
  texts: texts.map((t) => ({ ...t, x: r1(t.x * k + dx), y: r1(t.y * k + dy), ...(k === 1 ? {} : { size: r1((t.size || TEXT) * k) }) })),
});

// cut the empty space around the ink. x, y = where the ink's corner was; null when there is no ink
export function trim(ink, pad = 6) {
  if (!ink.strokes.length && !ink.texts.length) return null;
  const [x0, y0, x1, y1] = boundsOf(ink.strokes, ink.texts);
  const x = Math.floor(x0 - pad), y = Math.floor(y0 - pad);
  return { x, y, w: Math.ceil(x1 + pad) - x, h: Math.ceil(y1 + pad) - y, ...shift(ink, -x, -y) };
}

// distance from a point to a segment, so fast strokes with few points still get erased
function segDist(x, y, [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l)) : 0;
  return Math.hypot(x - ax - t * dx, y - ay - t * dy);
}
export const touches = (s, x, y, r = 10) => s.pts.some((p, i) => segDist(x, y, p, s.pts[i + 1] || p) < r + s.w);
export const near = (a, b, d = 36) => a[0] - d <= b[2] && b[0] - d <= a[2] && a[1] - d <= b[3] && b[1] - d <= a[3];

/* ---------- the file: a plain SVG any viewer shows, with the exact pen points in data- ---------- */
const textSvg = (t) => {
  const size = t.size || TEXT;
  const spans = t.text.split('\n').map((l, i) => `<tspan x="${t.x}" y="${r1(t.y + size * (1.08 + i * LEAD))}">${esc(l)}</tspan>`).join('');
  return `<text fill="#fff" font-family="Inter, system-ui, sans-serif" font-size="${size}" data-x="${t.x}" data-y="${t.y}"${t.size ? ` data-size="${t.size}"` : ''} data-text="${esc(t.text).replace(/\n/g, '&#10;')}">${spans}</text>`;
};
export const inkBody = ({ strokes, texts }) =>
  `<g fill="none" stroke="#fff" stroke-linecap="round" stroke-linejoin="round">${strokes.map((s) => `\n<path stroke-width="${s.w}" d="${pathD(s.pts)}" data-pts="${s.pts.map((p) => p.join(',')).join(' ')}"/>`).join('')}\n</g>`
  + texts.map((t) => '\n' + textSvg(t)).join('');
export const sketchSvg = (ink) =>
  `<svg xmlns="${NS}" width="${ink.w}" height="${ink.h}" viewBox="0 0 ${ink.w} ${ink.h}" data-wrayt="ink" style="background:#000">\n${inkBody(ink)}\n</svg>\n`;

// a whole tag; > may appear inside a quoted value
export const tagRe = (name) => new RegExp(`<${name}\\b(?:[^>"]|"[^"]*")*>`, 'g');
export const attrsOf = (tag) => Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
export const pointsOf = (s) => s.trim().split(/\s+/).map((xy) => xy.split(',').map(Number)).filter((p) => p.length === 2 && p.every(Number.isFinite));
export function parseSketch(svg) {
  const head = /<svg\b[^>]*data-wrayt="ink"[^>]*>/.exec(svg || '');
  if (!head) return null;
  const a = attrsOf(head[0]);
  const strokes = [...svg.matchAll(tagRe('path'))].map((m) => attrsOf(m[0])).filter((p) => p['data-pts'])
    .map((p) => ({ w: +p['stroke-width'] || SIZES[1], pts: pointsOf(p['data-pts']) })).filter((s) => s.pts.length);
  const texts = [...svg.matchAll(tagRe('text'))].map((m) => attrsOf(m[0])).filter((t) => t['data-text'] !== undefined)
    .map((t) => ({ x: +t['data-x'] || 0, y: +t['data-y'] || 0, text: unesc(t['data-text']), ...(+t['data-size'] ? { size: +t['data-size'] } : {}) }));
  return { w: +a.width || 1, h: +a.height || 1, strokes, texts };
}
