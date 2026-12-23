// A small picture of a canvas, drawn straight from its data: no editors, so sixty of them take no time.
// Big enough words are written out, the rest become soft lines of the right length. The sizes are the ones in style.css.
import { route } from './canvas-model.js';
import { pathD } from './ink.js';

/* ---------- the words: Markdown → simple blocks ---------- */
const plain = (s) => s.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/<[^<>]*>/g, '').replace(/\[\[([^\]\n]+)\]\]/g, '$1').replace(/\[([^\][]*)\]\([^()\s]*\)/g, '$1')
  .replace(/\*\*|__|~~|`/g, '').replace(/(^|[^\\\w])[*_](?=\S)([^*_]*)[*_](?!\w)/g, '$1$2').replace(/\\([^\w\s])/g, '$1').replace(/\\$/, '')
  .replace(/&(lt|gt|quot|amp|nbsp);/g, (_, c) => ({ lt: '<', gt: '>', quot: '"', amp: '&', nbsp: ' ' }[c])).replace(/\s+/g, ' ').trim();
const attr = (tag, name) => (tag.match(new RegExp(`\\s${name}="([^"]*)"`)) || [])[1];

// → [{ k: h1…h3 | p | li | quote | code | hr | row | pic | fold, lines, depth, … }]
export function blocks(md) {
  const out = [], lists = [], folds = []; let para = null, code = null, join = true;
  const put = (b) => { if (folds.every(Boolean)) out.push(b); return b; }, inList = () => lists.length;
  for (const raw of String(md || '').split(/\r?\n/)) {
    const line = raw.trim(), fence = /^(```|~~~)/.test(line); let m;
    if (code) { if (fence) code = null; else code.lines.push(raw); continue; }
    if (fence) { para = null; code = put({ k: 'code', lines: [], depth: inList() }); continue; }
    if (!line) { para = null; continue; }
    if (/^<details/i.test(line)) { para = null; folds.push(/\sopen\b/i.test(line)); continue; }
    if (/^<\/details/i.test(line)) { para = null; folds.pop(); continue; }
    if ((m = line.match(/^<summary>(.*)<\/summary>$/i))) { const open = folds.pop(); put({ k: 'fold', lines: [plain(m[1])], depth: 0, open }); folds.push(open); continue; }
    if (/^<img\s/i.test(line)) { para = null; put({ k: 'pic', src: attr(line, 'src') || '', w: +attr(line, 'width') || 0, crop: attr(line, 'data-crop')?.split(' ').map(Number), depth: inList(), lines: [] }); continue; }
    if ((m = line.match(/^!\[[^\]]*\]\(([^)\s]+)\)$/))) { para = null; put({ k: 'pic', src: m[1], w: 0, depth: inList(), lines: [] }); continue; }
    if ((m = line.match(/^(#{1,6})\s+(.*)/))) { para = null; lists.length = 0; put({ k: 'h' + Math.min(4, m[1].length), lines: [plain(m[2])], depth: 0 }); continue; }
    if (/^([-*_])(\s*\1){2,}$/.test(line)) { para = null; lists.length = 0; put({ k: 'hr', lines: [], depth: 0 }); continue; }
    if (/^\|.*\|$/.test(line)) { para = null; if (!/^[|\s:-]+$/.test(line)) put({ k: 'row', cells: line.slice(1, -1).split(/(?<!\\)\|/).map(plain), depth: 0, lines: [] }); continue; }
    if ((m = raw.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)/))) {
      const at = m[1].replace(/\t/g, '    ').length; while (lists.length && lists[lists.length - 1] >= at) lists.pop(); lists.push(at);
      para = put({ k: 'li', mark: /\d/.test(m[2]) ? m[2] : '', lines: [plain(m[3])], depth: lists.length }); join = !/\\$/.test(line); continue;
    }
    if (!/^\s/.test(raw) && !para) lists.length = 0;
    const quote = line.match(/^>\s?(.*)/), kind = quote ? 'quote' : 'p', text = plain(quote ? quote[1] : line), indent = +(line.match(/^<p data-indent="(\d)"/) || [])[1] || 0;
    if (para && (para.k === kind || (para.k === 'li' && !quote)) && !indent) { if (join) para.lines[para.lines.length - 1] += ' ' + text; else para.lines.push(text); }
    else para = put({ k: kind, lines: [text], depth: inList(), indent });
    join = !/\\$/.test(line);
  }
  return out;
}

/* ---------- blocks → lines with a place ---------- */
const LOOK = { h1: { fs: 34, bold: 700, lh: 1.25, mt: 40, mb: 14, ls: -0.8 }, h2: { fs: 27, bold: 600, lh: 1.3, mt: 34, mb: 12, ls: -0.5 }, h3: { fs: 20, bold: 600, mt: 26, mb: 8 }, h4: { bold: 700, mt: 22, mb: 14 }, li: { mb: 4 }, quote: { alpha: 0.75 }, code: { fs: 13.5, lh: 1.6, mono: true, alpha: 0.85 }, fold: { fs: 15.5, bold: 600, mt: 18 } };
// wide(text, line): how wide it is · max: stop below this height · ratio(src): height / width of a picture
export function layout(md, width, { fs = 16.5, lh = 1.75, max = Infinity, wide, ratio = () => 0.6 }) {
  const out = []; let y = 0, below = 0;
  for (const b of blocks(md)) {
    if (y > max) break;
    const s = { fs, lh, mt: 0, mb: 14, bold: 400, ls: 0, alpha: 1, ...LOOK[b.k] }, x = b.depth * 22 + (b.indent || 0) * 2 * fs + (b.k === 'quote' ? 18 : b.k === 'code' ? 16 : 0), room = Math.max(8, width - x - (b.k === 'code' ? 16 : 0)), step = s.fs * s.lh;
    if (b.k !== 'li' && below === 4) below = 14; // the end of a list
    if (out.length) y += Math.max(below, s.mt); below = s.mb;
    if (b.k === 'hr') { y += 14; out.push({ k: 'rule', x, y, w: room }); y += 14; continue; }
    if (b.k === 'pic') { const w = Math.min(room, b.w || room), h = w * ratio(b.src, b.crop); y += out.length ? 8 : 0; out.push({ k: 'pic', x: x + (room - w) / 2, y, w, h, src: b.src, crop: b.crop }); y += h; below = 22; continue; }
    if (b.k === 'row') { const h = fs * lh + 20, w = room / b.cells.length; b.cells.forEach((t, i) => { out.push({ k: 'cell', x: x + i * w, y, w, h }); out.push({ k: 'text', ...s, text: t, x: x + i * w + 14, y: y + h / 2, w: Math.min(w - 20, wide(t, s)) }); }); y += h; below = 0; continue; }
    const top = y; if (b.k === 'code') y += 14;
    if (b.k === 'li') out.push(b.mark ? { k: 'text', ...s, text: b.mark, x: x - 20, y: y + step / 2, w: 14 } : { k: 'dot', x: x - 12, y: y + step / 2 });
    for (const l of b.lines) for (const text of wrap(l, room, (t) => wide(t, s))) { if (y > max) break; if (text) out.push({ k: 'text', ...s, text, x, y: y + step / 2, w: Math.min(room, wide(text, s)) }); y += step; }
    if (b.k === 'code') { y += 14; out.push({ k: 'box', x: x - 16, y: top, w: room + 32, h: y - top }); }
    if (b.k === 'quote') out.push({ k: 'bar', x: x - 18, y: top, h: y - top });
  }
  return { lines: out, h: y };
}
function wrap(text, room, wide) {
  if (wide(text) <= room * 1.01 + 2) return [text]; // (the box of a text fits its words exactly: a hair of rounding mustn't break the line)
  const out = [], gap = wide(' '); let cur = '', w = 0;
  for (const word of text.split(' ')) { const n = wide(word); if (cur && w + gap + n > room * 1.01 + 2) { out.push(cur); cur = word; w = n; } else { cur = cur ? cur + ' ' + word : word; w += (w ? gap : 0) + n; } }
  return [...out, cur];
}

/* ---------- what part of the canvas the picture shows ---------- */
const ok = (...n) => n.every((v) => Math.abs(v) < 1e8);
// a huge gap where nothing is (along one axis) shrinks → how far something that starts at v moves back
function closeGaps(spans) {
  const s = [...spans].sort((a, b) => a[0] - b[0]), cuts = []; if (!s.length) return () => 0;
  let full = 0, to = s[0][0]; for (const [a, b] of s) { full += Math.max(0, b - Math.max(a, to)); to = Math.max(to, b); }
  const most = Math.max(300, full * 0.5); let moved = 0; to = s[0][0];
  for (const [a, b] of s) { if (a - to > most) { moved += a - to - most; cuts.push([a, moved]); } to = Math.max(to, b); }
  return (v) => { let d = 0; for (const [a, m] of cuts) if (v >= a) d = m; return d; };
}
// → { k: scale, x, y: where canvas 0,0 is on the picture, items, edges }. Everything fits; when things would be only specks
// (one of them is enormous, or there are very many), it shows the fullest part instead
export function frame(doc, w, h, pad = 14, small = 3.5) {
  let items = doc.items.filter((i) => ok(i.x, i.y, i.w, i.h)), edges = doc.edges.filter((e) => [e.from, e.to].every((p) => p.id || ok(p.x, p.y)));
  const loose = edges.flatMap((e) => [e.from, e.to]).filter((p) => !p.id); if (!items.length && !loose.length) return null;
  const dx = closeGaps([...items.map((i) => [i.x, i.x + i.w]), ...loose.map((p) => [p.x, p.x])]), dy = closeGaps([...items.map((i) => [i.y, i.y + i.h]), ...loose.map((p) => [p.y, p.y])]);
  const go = (p) => (p.id ? p : { x: p.x - dx(p.x), y: p.y - dy(p.y) });
  items = items.map((i) => ({ ...i, x: i.x - dx(i.x), y: i.y - dy(i.y) })); edges = edges.map((e) => ({ ...e, from: go(e.from), to: go(e.to) }));
  const all = [...items.map((i) => [i.x, i.y, i.x + i.w, i.y + i.h]), ...loose.map(go).map((p) => [p.x, p.y, p.x, p.y])];
  const b = [0, 1, 2, 3].map((n) => all.reduce((v, a) => (n < 2 ? Math.min(v, a[n]) : Math.max(v, a[n])), all[0][n])), W = w - pad * 2, H = h - pad * 2;
  let k = Math.min(0.8, W / Math.max(1, b[2] - b[0]), H / Math.max(1, b[3] - b[1])), cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2;
  const real = items.filter((i) => i.kind !== 'frame'), sizes = real.map((i) => Math.sqrt(i.w * i.h)).sort((m, n) => m - n), usual = sizes[sizes.length >> 1];
  if (usual * k < small) {
    k = Math.min(0.8, small / usual); const vw = W / k / 2, vh = H / k / 2; let best = -1;
    const seen = (x, y) => real.reduce((n, i) => n + Math.max(0, Math.min(i.x + i.w, x + vw) - Math.max(i.x, x - vw)) * Math.max(0, Math.min(i.y + i.h, y + vh) - Math.max(i.y, y - vh)) / (i.w * i.h), 0);
    for (const i of real.length > 200 ? real.filter((_, n) => n % Math.ceil(real.length / 200) === 0) : real) { const x = i.x + i.w / 2, y = i.y + i.h / 2, n = seen(x, y); if (n > best + 0.01) { best = n; cx = x; cy = y; } }
    // …and closer still, if what's there leaves room
    const there = real.filter((i) => i.x < cx + vw && i.x + i.w > cx - vw && i.y < cy + vh && i.y + i.h > cy - vh), box = there.reduce((b, i) => [Math.min(b[0], i.x), Math.min(b[1], i.y), Math.max(b[2], i.x + i.w), Math.max(b[3], i.y + i.h)], [Infinity, Infinity, -Infinity, -Infinity]);
    const near = Math.min(0.8, W / (box[2] - box[0]), H / (box[3] - box[1])); if (near > k) { k = near; cx = (box[0] + box[2]) / 2; cy = (box[1] + box[3]) / 2; }
  }
  return { k, x: w / 2 - cx * k, y: h / 2 - cy * k, items, edges };
}

/* ---------- drawing ---------- */
const widths = new Map(); // (words come back a lot)
const LS = 'letterSpacing';
function font(g, s, family) { const f = `${s.bold} ${s.fs}px ${s.mono ? "'Cascadia Code',Consolas,monospace" : family}`; if (g.font !== f) g.font = f; const l = (s.ls || 0) + 'px'; if (g[LS] !== l) g[LS] = l; return f; }
function measure(g, text, s, family) {
  if (text.length > 40) return font(g, s, family) && g.measureText(text).width;
  const key = `${s.bold} ${s.fs} ${s.mono ? 1 : family} ${text}`; let w = widths.get(key);
  if (w === undefined) { font(g, s, family); w = g.measureText(text).width; if (widths.size > 20000) widths.clear(); widths.set(key, w); }
  return w;
}
export const NOTE = 3000; // so much of a note is enough for its window

// g: the 2D context of a canvas of w × h (at dpr) · picture(src) → something to draw, or null while it loads, or false when it's gone
// noteText(name) → its text, or null · family(font) → a CSS font-family. Returns false when there's nothing on it
export function draw(g, doc, { w, h, dpr = 1, picture, noteText, family }) {
  const v = frame(doc, w, h), read = dpr > 1.25 ? 4 : 5.5; if (!v) return false;
  const { k } = v, by = new Map(v.items.map((i) => [i.id, i])), white = (a) => `rgba(255,255,255,${a})`;
  const base = (x = 0, y = 0, s = 1) => g.setTransform(dpr * s, 0, 0, dpr * s, dpr * x, dpr * y), sx = (x) => v.x + x * k, sy = (y) => v.y + y * k;
  const round = (x, y, bw, bh, r) => { g.beginPath(); g.roundRect(x, y, bw, bh, Math.min(r, bw / 2, bh / 2)); };
  const out = (i) => sx(i.x) > w || sy(i.y) > h || sx(i.x + i.w) < 0 || sy(i.y + i.h) < 0;
  g.lineCap = g.lineJoin = 'round'; g.textBaseline = 'middle';

  function pic(src, crop, x, y, pw, ph, r) { // on the picture's own scale
    const img = picture(src); round(x, y, pw, ph, r);
    if (!img) { g.fillStyle = white(0.05); g.fill(); if (img === false) { g.strokeStyle = white(0.18); g.lineWidth = 1; g.stroke(); } return; }
    const [cx, cy, cw, ch] = crop || [0, 0, 1, 1];
    g.save(); g.clip(); g.drawImage(img, cx * img.width, cy * img.height, cw * img.width, ch * img.height, x, y, pw, ph); g.restore();
  }
  // words in a box, in the canvas's own measures: at (x, y) on the picture, z = scale
  function words(md, x, y, z, width, max, { fs, lh, center, color = '255,255,255', shade = 1, ff }) {
    const wide = (t, s) => (s.fs * z < read ? t.length * s.fs * 0.5 : measure(g, t, s, ff)), l = layout(md, width, { fs, lh, max, wide, ratio: (src, c) => { const i = picture(src); return i ? (i.height * (c?.[3] || 1)) / (i.width * (c?.[2] || 1)) : 0.6; } });
    base(x, center ? y - (Math.min(l.h, max) * z) / 2 : y, z);
    const thin = 0.9 / z, ink = (a) => { g.fillStyle = g.strokeStyle = `rgba(${color},${a * shade})`; };
    for (const o of l.lines) {
      if (o.k === 'text') {
        const ox = center ? (width - o.w) / 2 : o.x;
        if (o.fs * z >= read) { font(g, o, ff); ink(o.alpha * 0.92); g.fillText(o.text, ox, o.y, center ? undefined : width - o.x + 4 / z + 4); }
        else { const t = Math.max(thin, o.fs * 0.4); ink(o.bold > 400 ? 0.8 : 0.4 * o.alpha); g.fillRect(ox, o.y - t / 2, o.w, t); }
      } else if (o.k === 'pic') pic(o.src, o.crop, o.x, o.y, o.w, o.h, 12);
      else if (o.k === 'dot') { ink(0.7); g.beginPath(); g.arc(o.x, o.y, Math.max(2.6, thin), 0, 7); g.fill(); }
      else if (o.k === 'box') { ink(0.06); round(o.x, o.y, o.w, o.h, 12); g.fill(); }
      else if (o.k === 'cell') { ink(0.35); g.lineWidth = Math.max(1.35, thin * 0.7); g.strokeRect(o.x, o.y, o.w, o.h); }
      else { ink(0.3); if (o.k === 'bar') g.fillRect(o.x, o.y, Math.max(2, thin), o.h); else g.fillRect(o.x, o.y, o.w, Math.max(1, thin * 0.7)); }
    }
  }
  const label = (text, x, y, px, bold, alpha, room) => { // a name at its own size, cut off with … when there's no room
    if (room < px * 1.6) return; base(); g.font = `${bold} ${px}px Inter, system-ui, sans-serif`; g[LS] = '0px'; let t = text;
    if (g.measureText(t).width > room) { t = t.slice(0, Math.ceil(room / px * 2.4)); while (t && g.measureText(t + '…').width > room) t = t.slice(0, -1); t += '…'; }
    g.fillStyle = white(alpha); g.fillText(t, x, y);
  };

  for (const i of v.items) if (i.kind === 'frame' && !out(i)) {
    base(); round(sx(i.x), sy(i.y), i.w * k, i.h * k, Math.max(3, 16 * k)); g.fillStyle = white(0.022); g.fill(); g.strokeStyle = white(0.24); g.lineWidth = 1; g.stroke();
    if (i.label) label(i.label, sx(i.x) + 1, Math.max(6, sy(i.y) - 6), 8.5, 500, 0.55, i.w * k);
  }
  for (const e of v.edges) {
    const a = e.from.id ? by.get(e.from.id) : e.from, b = e.to.id ? by.get(e.to.id) : e.to; if (!a || !b) continue;
    const line = +e.line || 1.5, px = Math.max(line * k, line > 2 ? 1.3 : 0.8), r = route({ ...e, line: Math.max(line, (Math.min(5, 1 + 30 * k) / k - 8) / 1.6) }, a, b); // (heads you can still see)
    base(v.x, v.y, k); g.strokeStyle = white((+e.shade || 1) * 0.75); g.lineWidth = px / k; g.setLineDash(e.dash ? [3 / k, 2.6 / k] : []); g.stroke(new Path2D(r.d)); g.setLineDash([]); g.stroke(new Path2D(r.heads.join('')));
    if (e.label) {
      const s = { fs: 13, bold: 500 }, big = 13 * k >= read, tw = big ? measure(g, e.label, s, 'Inter') : e.label.length * 6.5, [mx, my] = r.mid;
      g.fillStyle = '#000'; g.fillRect(mx - tw / 2 - 6, my - 10, tw + 12, 20); g.fillStyle = white(big ? 0.8 : 0.45);
      if (big) { font(g, s, 'Inter'); g.fillText(e.label, mx - tw / 2, my); } else g.fillRect(mx - tw / 2, my - 0.45 / k, tw, 0.9 / k);
    }
  }
  for (const i of v.items) {
    if (i.kind === 'frame' || out(i)) continue;
    const x = sx(i.x), y = sy(i.y), iw = i.w * k, ih = i.h * k, size = +i.size || 1, shade = +i.shade || 1, ff = family(i.font || 'Inter');
    if (i.kind === 'text') words(i.md, x, y, k * size, i.w / size, i.h / size, { shade, ff });
    else if (i.kind === 'image') { base(); pic(i.src, null, x, y, iw, ih, 10 * k); }
    else if (i.kind === 'ink') { base(x, y, (k * i.w) / i.iw); g.strokeStyle = white(0.95); for (const s of i.strokes) { g.lineWidth = Math.max(s.w, 0.8 / ((k * i.w) / i.iw)); g.stroke(new Path2D(pathD(s.pts))); } }
    else if (i.kind === 'shape') {
      const oval = i.shape === 'ellipse', line = +i.line || 0, full = i.fill === 'white', px = Math.max(line * k, line > 2 ? 1.4 : 0.9); base(); g.beginPath();
      if (oval) g.ellipse(x + iw / 2, y + ih / 2, iw / 2, ih / 2, 0, 0, 7); else g.roundRect(x, y, iw, ih, Math.min(14 * k + 1, iw / 2, ih / 2));
      if (full || i.fill === 'soft') { g.fillStyle = full ? white(shade) : '#1a1a1b'; g.fill(); }
      if (line) { g.strokeStyle = white(shade * 0.85); g.lineWidth = px; g.setLineDash(i.dash ? [3, 2.6] : []); g.stroke(); g.setLineDash([]); }
      if (i.md) { const room = oval ? i.w * 0.74 : i.w - 24; g.save(); g.clip(); words(i.md, x + (iw - room * k * 1) / 2, y + ih / 2, k * size, room / size, i.h / size, { lh: 1.45, center: true, color: full ? '0,0,0' : undefined, ff }); g.restore(); }
    } else if (i.kind === 'note') {
      const z = k * size, head = Math.max(38 * z, Math.min(13, ih)), text = noteText(i.note), px = Math.max(7.5, 13 * z), side = Math.max(4, 16 * z); base(); round(x, y, iw, ih, Math.max(3, 14 * k));
      g.fillStyle = '#0a0a0b'; g.fill(); g.strokeStyle = white(0.24); g.lineWidth = 1; g.stroke(); g.save(); g.clip();
      if (ih > 9) label(i.note, x + side, y + head / 2 + 0.5, px, 600, 0.65, iw - side * 2);
      if (ih > head + 4) { base(); g.fillStyle = white(0.09); g.fillRect(x, y + head, iw, 1); if (text) words(text.slice(0, NOTE), x + 18 * z, y + head + 14 * z, z, i.w / size - 36, (ih - head) / z, { fs: 15, lh: 1.65, ff: family('Inter') }); }
      g.restore();
    }
  }
  return true;
}
