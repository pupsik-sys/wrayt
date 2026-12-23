// How notes hang together: the links between them, and which one is the main note.
// The Universe (star sizes) and the sidebar (subnotes) both read it from here, so they always agree.
import { nameKey } from './names.js';

const LINK = /\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g;
const read = new Map(); // text → the names it links to, so unchanged notes aren't searched again
function linksIn(text) {
  let l = read.get(text);
  if (!l) {
    l = [...new Set([...text.matchAll(LINK)].map((m) => nameKey(m[1])))];
    if (read.size > 5000) read.clear();
    read.set(text, l);
  }
  return l;
}

// notes: [{ name, text }] · placed: { child: parent } set by hand (a subnote is always connected to its parent)
// → { links: [{ a, b, ab, ba }], deg: [] } by index; ab: a's text links to b, ba: the other way round
export function linkGraph(notes, placed = {}) {
  const idx = new Map(notes.map((n, i) => [nameKey(n.name), i])), at = new Map(), links = [], deg = notes.map(() => 0);
  const add = (a, b) => {
    if (a === undefined || b === undefined || a === b) return null;
    const key = a < b ? a + ':' + b : b + ':' + a;
    let l = at.get(key);
    if (!l) { l = { a, b, ab: false, ba: false }; at.set(key, l); links.push(l); deg[a]++; deg[b]++; }
    return l;
  };
  notes.forEach((n, a) => { for (const to of linksIn(n.text || '')) { const l = add(a, idx.get(to) ?? idx.get(to.split('#')[0].trim())); if (l) l[l.a === a ? 'ab' : 'ba'] = true; } });
  for (const [child, parent] of Object.entries(placed)) if (parent) add(idx.get(nameKey(child)), idx.get(nameKey(String(parent))));
  return { links, deg };
}

// how big a star is: by its connections, unless a size was picked by hand
export const autoSize = (deg) => (deg >= 6 ? 'big' : deg >= 3 ? 'medium' : 'small');
const RANK = { small: 0, medium: 1, big: 2 };

// Which note each note belongs under → Map name → parent name (no entry = top level).
//  · placed by hand wins: { child: parent }, or '' for "top level, and stay there"
//  · else under the biggest star it's connected to, if that one is bigger than itself (equally big ones stay side by side)
//  · else, between small ones: under the note it's written in
export function noteTree(notes, placed = {}, sizes = {}) {
  const { links, deg } = linkGraph(notes, placed), names = notes.map((n) => n.name), has = new Set(names), out = new Map();
  const rank = names.map((n, i) => RANK[sizes[n] || autoSize(deg[i])] ?? 0);
  for (const [c, p] of Object.entries(placed)) if (p && p !== c && has.has(c) && has.has(p) && !under(out, p, c)) out.set(c, p);
  const next = names.map(() => []);
  for (const l of links) { next[l.a].push({ i: l.b, from: l.ba }); next[l.b].push({ i: l.a, from: l.ab }); } // from: that note links here
  const better = (x, y) => rank[y.i] - rank[x.i] || deg[y.i] - deg[x.i] || y.from - x.from || names[x.i].localeCompare(names[y.i]);
  const todo = names.map((_, i) => i).filter((i) => !(names[i] in placed && (placed[names[i]] === '' || out.has(names[i]))));
  todo.sort((x, y) => rank[y] - rank[x] || deg[y] - deg[x] || names[x].localeCompare(names[y]));
  for (const i of todo) {
    const up = next[i].filter((n) => rank[n.i] > rank[i]).sort(better);
    const side = up.length || rank[i] ? [] : next[i].filter((n) => n.from && !links.some((l) => l.ab && l.ba && ((l.a === i && l.b === n.i) || (l.b === i && l.a === n.i)))).sort(better);
    const p = [...up, ...side].find((n) => !under(out, names[n.i], names[i]));
    if (p) out.set(names[i], names[p.i]);
  }
  return out;
}
// is n somewhere under a?
function under(tree, n, a) { for (let p = n, k = 0; p !== undefined && k < 10000; p = tree.get(p), k++) if (p === a) return true; return false; }
