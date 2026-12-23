// Your canvases in groups: [{ name, items: [canvas names], closed? }], kept in the vault's settings as canvasGroups.
// Plain data in, new data out, nothing here touches the page. A canvas is in one group at most.
// Names of canvases that aren't there (yet: a vault can still be syncing) are skipped when showing the groups,
// and only dropped for good by tidy(), the next time you change something yourself.
const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
const newest = (a, b) => b.mtime - a.mtime || a.name.localeCompare(b.name);

// whatever is in the settings file → something the rest can rely on
export function read(saved) {
  const seen = new Set(), out = [];
  for (const g of Array.isArray(saved) ? saved : []) {
    if (!g || typeof g.name !== 'string' || !g.name.trim()) continue;
    const items = (Array.isArray(g.items) ? g.items : []).filter((n) => typeof n === 'string' && !seen.has(n) && seen.add(n));
    out.push({ name: freeName(out, g.name), items, ...(g.closed ? { closed: true } : {}) });
  }
  return out;
}

// two groups never share a name: the second "Film" becomes "Film 2"
export function freeName(groups, wanted, not) {
  const base = wanted.replace(/\s+/g, ' ').trim().slice(0, 80), taken = (n) => groups.some((g) => g !== not && same(g.name, n));
  let name = base; for (let i = 2; taken(name); i++) name = `${base} ${i}`;
  return name;
}

// what the page shows: each group with its canvases, the last changed first, and the rest
export function arrange(groups, canvases) {
  const by = new Map(canvases.map((c) => [c.name, c])), used = new Set();
  const out = groups.map((g) => ({ ...g, items: g.items.map((n) => by.get(n)).filter((c) => c && used.add(c.name)).sort(newest) }));
  return { groups: out, rest: canvases.filter((c) => !used.has(c.name)).sort(newest) };
}

const at = (groups, name) => groups.find((g) => g.name === name);
export function add(groups, wanted) { const name = freeName(groups, wanted); return { name, groups: [...groups, { name, items: [] }] }; }
export function rename(groups, from, to) {
  const g = at(groups, from); if (!g || !to.trim()) return { name: from, groups };
  const name = freeName(groups, to, g); return { name, groups: groups.map((x) => (x === g ? { ...g, name } : x)) };
}
export const remove = (groups, name) => groups.filter((g) => g.name !== name); // (its canvases are in no group then)
export function shift(groups, name, by) {
  const i = groups.findIndex((g) => g.name === name), j = i + by; if (i < 0 || j < 0 || j >= groups.length) return groups;
  const out = [...groups]; [out[i], out[j]] = [out[j], out[i]]; return out;
}
export const fold = (groups, name, closed) => groups.map((g) => { if (g.name !== name) return g; const { closed: was, ...open } = g; return closed ? { ...open, closed: true } : open; });

/* ---------- the canvases in them ---------- */
export const groupOf = (groups, canvas) => groups.find((g) => g.items.includes(canvas))?.name ?? null;
export const drop = (groups, canvas) => groups.map((g) => (g.items.includes(canvas) ? { ...g, items: g.items.filter((n) => n !== canvas) } : g));
export const put = (groups, canvas, name) => drop(groups, canvas).map((g) => (g.name === name ? { ...g, items: [...g.items, canvas] } : g)); // name null: in no group
export const renamed = (groups, from, to) => drop(groups, to).map((g) => (g.items.includes(from) ? { ...g, items: g.items.map((n) => (n === from ? to : n)) } : g));
// forget canvases that are gone. An empty list means the folder couldn't be read, so then nothing is forgotten
export function tidy(groups, canvases) {
  const there = new Set(canvases.map((c) => c.name)); if (!there.size) return groups;
  return groups.map((g) => ({ ...g, items: g.items.filter((n) => there.has(n)) }));
}

/* ---------- the short list in the sidebar ---------- */
const KEEP = 12;
export const used = (recent, name) => [name, ...(recent || []).filter((n) => n !== name)].slice(0, KEEP);
// the ones you opened last; if that isn't enough, the last changed
export function lately(recent, canvases, n = 5) {
  const by = new Map(canvases.map((c) => [c.name, c])), a = [...new Set(recent || [])].map((x) => by.get(x)).filter(Boolean), has = new Set(a);
  return [...a, ...canvases.filter((c) => !has.has(c)).sort(newest)].slice(0, n);
}
