// The map of the Universe: where every star stands, worked out in full before the first frame, so nothing has to
// fly into place on screen. Same notes and links → same picture: every bit of chance is seeded by the notes' names.
//  1. each group of connected stars gets its own shape: first the stars with several links (the core), spread so that
//     their distances match the way between them; then the stars with a single link, evenly around their main star
//  2. the groups go next to each other, the biggest in the middle; single stars are strewn in the free space

// the room a star takes: its ring as it looks from far away, plus a little air. Two stars never stand closer than their rooms.
export const ROOM = { small: 46, medium: 73, big: 108 };
// how long a strand is at rest: the bigger the two stars, the longer
const strand = (a, b) => ROOM[a] + ROOM[b] + 46;
const APART = 92; // more air than that between stars of different groups
const WIDE = 1.55; // the map is a bit wider than high, like the window

export const hash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };
export function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t ^= t + Math.imul(t ^ (t >>> 7), 61 | t); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const TAU = Math.PI * 2;

// a star to work with. The name under it takes room too: { w, h } half its size, y how far below (names of bigger stars
// are always shown, also from far away, where they take more of the map)
function star({ name, size }) {
  const room = ROOM[size], small = size === 'small', n = Math.min(name.length, 40);
  return { name, size, room, x: 0, y: 0, next: [], tag: { w: n * (small ? 2.9 : 6.4), h: small ? 8 : 15, y: small ? 46 : room * 0.46 + 51 } };
}

// every two stars that may be near each other (cell: how near), once
function pairs(list, cell, f) {
  if (list.length < 48) { for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) f(list[i], list[j]); return; }
  const grid = new Map();
  for (const s of list) {
    const cx = Math.floor(s.x / cell), cy = Math.floor(s.y / cell);
    for (let x = cx - 1; x <= cx + 1; x++) for (let y = cy - 1; y <= cy + 1; y++) { const c = grid.get(x * 1e5 + y); if (c) for (const o of c) f(o, s); }
    const k = cx * 1e5 + cy, c = grid.get(k); if (c) c.push(s); else grid.set(k, [s]);
  }
}

/* ---------- the shape of one group ---------- */
// how far out the single-link stars of s stand: a ring, or a few rings in turn when there are many
function fanOf(s) {
  const m = s.fan.length, arms = s.next.length;
  s.inner = Math.max(...s.fan.map((l) => strand(s.size, l.size)), Math.min(420, (arms * 38) / TAU), 0);
  s.outer = m > 1 ? s.inner + (Math.ceil((arms * 98) / (TAU * s.inner)) - 1) * 84 : 0;
}

// spread the core so that how far two stars are apart matches the way along the strands between them.
// (stress by stochastic gradient descent: Zheng, Pawar, Goodman 2018.)
function spread(core, r, size) {
  const n = core.length; if (n < 2) return;
  core.forEach((s, i) => { s.i = i; });
  const order = core.map((_, i) => i); for (let i = n - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  // in a very big group not every pair counts, only the ways from some of the stars (and every strand)
  const from = order.slice(0, Math.ceil(300000 / n)), done = new Uint8Array(n), A = [], B = [], D = [];
  const way = new Float64Array(n), seen = new Int32Array(n).fill(-1), queue = new Int32Array(n);
  for (const s of from) {
    let q = 0, e = 0; queue[e++] = s; seen[s] = s; way[s] = 0; done[s] = 1;
    while (q < e) {
      const c = queue[q++];
      if (!done[c]) { A.push(s); B.push(c); D.push(way[c]); }
      for (const o of core[c].arms) if (seen[o.to.i] !== s) { seen[o.to.i] = s; way[o.to.i] = way[c] + o.len; queue[e++] = o.to.i; }
    }
  }
  for (const s of core) if (!done[s.i]) for (const o of s.arms) if (!done[o.to.i] && s.i < o.to.i) { A.push(s.i); B.push(o.to.i); D.push(o.len); }

  // very long ways are shortened to about the size a round group of so many stars has: a chain winds instead of running off
  const long = Math.max(620, 135 * Math.sqrt(size)), most = D.reduce((p, d) => Math.max(p, d), 0), bend = most > 1.9 * long ? Math.log(1.9) / Math.log(most / long) : 1;
  if (bend < 1) for (let q = 0; q < D.length; q++) if (D[q] > long) D[q] = long * Math.pow(D[q] / long, bend);

  const T = A.length, mix = Uint32Array.from({ length: T }, (_, i) => i);
  for (let i = T - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)), k = mix[i]; mix[i] = mix[j]; mix[j] = k; }
  let lo = Infinity, hi = 0; for (const d of D) { lo = Math.min(lo, d); hi = Math.max(hi, d); }
  const rounds = clamp(Math.floor(2e6 / T), 7, 45), cool = Math.log((hi * hi) / (0.06 * lo * lo)) / (rounds - 1);
  const X = new Float64Array(n), Y = new Float64Array(n);
  // small groups: a few tries, keep the one where the strands cross least
  const tries = n < 4 ? 1 : n < 40 ? 8 : n < 90 ? 3 : 1; let best = Infinity;
  for (let t = 0; t < tries; t++) {
    for (let i = 0; i < n; i++) { X[i] = (r() - 0.5) * hi; Y[i] = (r() - 0.5) * hi; }
    for (let k = 0; k < rounds; k++) {
      const eta = hi * hi * Math.exp(-cool * k);
      for (let m = 0; m < T; m++) {
        const q = mix[m], a = A[q], b = B[q], d = D[q], dx = X[b] - X[a], dy = Y[b] - Y[a], now = Math.sqrt(dx * dx + dy * dy) || 1e-6;
        const move = (Math.min(1, eta / (d * d)) * (now - d)) / now / 2;
        X[a] += dx * move; Y[a] += dy * move; X[b] -= dx * move; Y[b] -= dy * move;
      }
    }
    let off = 0; for (let q = 0; q < T; q++) off += (Math.hypot(X[B[q]] - X[A[q]], Y[B[q]] - Y[A[q]]) / D[q] - 1) ** 2;
    const bad = tries > 1 ? off / T + crossings(core, X, Y) : 0;
    if (bad < best) { best = bad; core.forEach((s, i) => { s.x = X[i]; s.y = Y[i]; }); }
  }
}
function crossings(core, X, Y) {
  const L = []; for (const s of core) for (const o of s.arms) if (s.i < o.to.i) L.push([s.i, o.to.i]);
  const side = (a, b, c) => (X[b] - X[a]) * (Y[c] - Y[a]) - (Y[b] - Y[a]) * (X[c] - X[a]);
  let n = 0;
  for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) {
    const [a, b] = L[i], [c, d] = L[j]; if (a === c || a === d || b === c || b === d) continue;
    if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) n++;
  }
  return n;
}

// the single-link stars of s, as even as the core strands leave room for; small seeded differences keep it from looking drawn with a compass
function fanOut(s, turn) {
  const at = s.arms.map((o) => Math.atan2(o.to.y - s.y, o.to.x - s.x)).sort((a, b) => a - b);
  const gaps = at.length ? at.map((a, i) => ({ a, size: (i + 1 < at.length ? at[i + 1] : at[0] + TAU) - a, n: 0 })) : [{ a: turn, size: TAU, n: 0, round: true }];
  for (let k = 0; k < s.fan.length; k++) gaps.reduce((p, g) => (g.size / (g.n + 2) > p.size / (p.n + 2) + 1e-9 ? g : p)).n++;
  let k = 0;
  for (const g of gaps) {
    const d = g.size / (g.n + (g.round ? 0 : 1)), rings = Math.ceil(98 / (s.inner * Math.min(d, 1.05))); // too close side by side: on more rings, in a mixed order
    for (let j = 0; j < g.n; j++) {
      const l = s.fan[k++], r = rng(hash(l.name)), a = g.a + d * (j + 1) + (r() - 0.5) * 0.28 * d;
      const far = Math.max(s.inner, strand(s.size, l.size)) * (0.96 + r() * 0.14) + (((j * 2) % (rings | 1)) % rings) * 84;
      l.x = s.x + Math.cos(a) * far; l.y = s.y + Math.sin(a) * far;
    }
  }
}

const turned = (list, a) => { const c = Math.cos(a), s = Math.sin(a); for (const p of list) { const x = p.x; p.x = x * c - p.y * s; p.y = x * s + p.y * c; } };
const disc = (s) => s.room * 0.7; // the ring you see, and a little
const under = (a, b) => Math.min(a.tag.w + disc(b) - Math.abs(b.x - a.x), a.tag.h + disc(b) - Math.abs(b.y - a.y - a.tag.y)); // a's name on b: how deep
const tags = (a, b) => Math.min(a.tag.w + b.tag.w + 8 - Math.abs(b.x - a.x), a.tag.h + b.tag.h - Math.abs(b.y + b.tag.y - a.y - a.tag.y)); // one name on the other
function clutter(list) { // how much names lie on stars or on each other
  let n = 0;
  pairs(list, 340, (a, b) => { n += Math.max(0, under(a, b)) + Math.max(0, under(b, a)) + Math.max(0, tags(a, b)); });
  return n;
}

function shape(group) {
  const main = group.reduce((p, s) => (s.next.length > p.next.length ? s : p)), r = rng(hash(main.name));
  let core = group.filter((s) => s.next.length > 1); if (!core.length) core = [main];
  const inCore = new Set(core);
  for (const s of core) { s.fan = s.next.filter((o) => !inCore.has(o)); fanOf(s); }
  for (const s of core) s.arms = s.next.filter((o) => inCore.has(o)).map((to) => ({ to, len: strand(s.size, to.size) + 0.36 * (s.outer + to.outer) }));
  spread(core, r, group.length);
  // lie down: the long side goes across, a bit tilted; of a few tilts the one where the names get the best places
  let xx = 0, yy = 0, xy = 0, mx = 0, my = 0; for (const s of core) { mx += s.x / core.length; my += s.y / core.length; }
  for (const s of core) { s.x -= mx; s.y -= my; xx += s.x * s.x; yy += s.y * s.y; xy += s.x * s.y; }
  if (core.length > 1) turned(core, -Math.atan2(2 * xy, xx - yy) / 2);
  const flat = core.map((s) => [s.x, s.y]), lean = (r() < 0.5 ? -1 : 1) * (0.12 + r() * 0.2), first = r() * TAU;
  const put = (k) => { core.forEach((s, i) => { [s.x, s.y] = flat[i]; }); turned(core, lean + k * 0.09 * (lean < 0 ? 1 : -1)); for (const s of core) fanOut(s, first + k * 0.4); ease(group, group.length < 80 ? 60 : 24); };
  let best = 0, least = Infinity;
  const tilts = group.length < 40 ? 8 : 1;
  for (let k = 0; k < tilts && least > 0; k++) { put(k); const c = clutter(group); if (c < least - 1) { least = c; best = k; } }
  if (best < tilts - 1) put(best);
}

// small moves until every star has its room: apart from each other, off the strands of others, names in free space
function ease(list, rounds, length = (a, b) => Math.hypot(b.x - a.x, b.y - a.y)) {
  const give = (a, b) => (1 + b.next.length) / (2 + a.next.length + b.next.length); // main stars hold their place, small ones move over
  const push = (a, b, dx, dy) => { const w = give(a, b); a.x -= dx * w; a.y -= dy * w; b.x += dx * (1 - w); b.y += dy * (1 - w); };
  const apart = (a, b) => {
    const need = a.room + b.room; let dx = b.x - a.x, dy = b.y - a.y; const d2 = dx * dx + dy * dy; if (d2 >= need * need - 0.5) return 0;
    let d = Math.sqrt(d2); if (d < 1e-3) { const t = hash(a.name + b.name); dx = Math.cos(t); dy = Math.sin(t); d = 1; }
    const f = (need - d + 0.5) / d; push(a, b, dx * f, dy * f); return 1;
  };
  const strands = []; for (const s of list) for (const o of s.next) if (s.name < o.name) strands.push({ a: s, b: o, len: length(s, o) });
  const clear = strands.length < 450; // beyond that it's a thicket anyway
  for (let k = 0; k < rounds; k++) {
    const soft = 0.5 * (1 - k / rounds);
    for (const { a, b, len } of strands) { const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1, f = ((len - d) / d) * soft * 0.3; push(a, b, dx * f, dy * f); }
    if (clear) {
      const row = [...list].sort((p, q) => p.x - q.x); // left to right, so each strand only looks at the stars above and below it
      for (const { a, b } of strands) {
        const dx = b.x - a.x, dy = b.y - a.y, d2 = dx * dx + dy * dy || 1, from = Math.min(a.x, b.x) - 80, to = Math.max(a.x, b.x) + 80;
        let i = 0; for (let hi = row.length; i < hi;) { const m = (i + hi) >> 1; if (row[m].x < from) i = m + 1; else hi = m; }
        for (; i < row.length && row[i].x < to; i++) {
          const s = row[i]; if (s === a || s === b) continue;
          const u = ((s.x - a.x) * dx + (s.y - a.y) * dy) / d2; if (u < 0.02 || u > 0.98) continue;
          const px = s.x - a.x - dx * u, py = s.y - a.y - dy * u, p = Math.hypot(px, py) || 1, need = disc(s) + 12; if (p >= need) continue;
          const f = ((need - p) / p) * soft, w = 1 / (1 + s.next.length); s.x += px * f * (0.4 + w); s.y += py * f * (0.4 + w);
          a.x -= px * f * 0.3; a.y -= py * f * 0.3; b.x -= px * f * 0.3; b.y -= py * f * 0.3;
        }
      }
      pairs(list, 340, (a, b) => {
        for (const [p, q] of [[a, b], [b, a]]) { // p's name on q's ring: q goes the short way out
          const deep = under(p, q); if (deep <= 0) continue;
          const side = deep === p.tag.w + disc(q) - Math.abs(q.x - p.x), f = deep * soft;
          side ? push(p, q, f * (q.x < p.x ? -1 : 1), 0) : push(p, q, 0, f * (q.y < p.y + p.tag.y ? -1 : 1));
        }
        const deep = tags(a, b); if (deep > 0) push(a, b, 0, deep * soft * 0.5 * (b.y + b.tag.y < a.y + a.tag.y ? -1 : 1));
      });
    }
    pairs(list, 210, apart);
  }
  // the last word: nobody stands in anybody's room
  for (let k = 1, on = 1; on && k < 400; k++) { on = 0; pairs(list, 210, (a, b) => { on += apart(a, b); }); if (k % 12 === 0) { const m = bounds(list); for (const s of list) { s.x += (s.x - m.x) * 0.04; s.y += (s.y - m.y) * 0.04; } } }
}

/* ---------- where the groups and single stars go ---------- */
// what's already on the map, as points with a size: stars, strands and names. gap: how far a point is from everything there (up to `most`)
function sky() {
  const CELL = 260, grid = new Map(), key = (x, y) => Math.floor(x / CELL) * 1e5 + Math.floor(y / CELL);
  return {
    add(x, y, r) { const k = key(x, y), c = grid.get(k); if (c) c.push(x, y, r); else grid.set(k, [x, y, r]); },
    gap(x, y, r, most = 200, enough = -Infinity) {
      let g = most; const cx = Math.floor(x / CELL), cy = Math.floor(y / CELL);
      for (let i = cx - 1; i <= cx + 1; i++) for (let j = cy - 1; j <= cy + 1; j++) {
        const c = grid.get(i * 1e5 + j); if (!c) continue;
        for (let k = 0; k < c.length; k += 3) { const d = Math.hypot(c[k] - x, c[k + 1] - y) - c[k + 2] - r; if (d < g) { g = d; if (g < enough) return g; } }
      }
      return g;
    },
  };
}
function outline(group) {
  const pts = [], been = new Set();
  for (const s of group) {
    pts.push([s.x, s.y, s.room]);
    if (s.tag.w > s.room) for (const k of [-1, 1]) pts.push([s.x + k * (s.tag.w - 10), s.y + s.tag.y, 12]);
    for (const o of s.next) if (s.name < o.name) { const n = Math.floor(Math.hypot(o.x - s.x, o.y - s.y) / 70); for (let i = 1; i < n; i++) {
      const x = s.x + ((o.x - s.x) * i) / n, y = s.y + ((o.y - s.y) * i) / n, k = Math.floor(x / 60) * 1e5 + Math.floor(y / 60);
      if (!been.has(k)) { been.add(k); pts.push([x, y, 12]); }
    } }
  }
  return pts;
}
const bounds = (list) => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const s of list) { x0 = Math.min(x0, s.x - s.room); x1 = Math.max(x1, s.x + s.room); y0 = Math.min(y0, s.y - s.room); y1 = Math.max(y1, s.y + s.room); } return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, w: (x1 - x0) / 2, h: (y1 - y0) / 2 }; };
const shift = (list, dx, dy) => { for (const s of list) { s.x += dx; s.y += dy; } };

// the groups, biggest first, each at the free place nearest to the middle
function gather(groups, map) {
  let start = 0, was = Infinity;
  for (const g of groups) {
    const b = bounds(g); shift(g, -b.x, -b.y);
    const pts = outline(g), r = rng(hash(g[0].name)), first = r() * TAU;
    if (g.length < was) { was = g.length; start *= 0.5; } // smaller ones may still fit further in
    search: for (let far = start; ; far += 44) {
      const n = Math.max(1, Math.ceil((far * TAU) / 70));
      for (let k = 0; k < n; k++) {
        const a = first + (k / n) * TAU, x = Math.cos(a) * far * Math.sqrt(WIDE), y = (Math.sin(a) * far) / Math.sqrt(WIDE);
        if (pts.every((p) => map.gap(p[0] + x, p[1] + y, p[2], 200, APART) >= APART)) { shift(g, x, y); start = far; break search; }
      }
    }
    for (const p of outline(g)) map.add(...p);
  }
}

// single stars: loosely strewn over the free space (of some seeded places, the emptiest one), the space grows when it's full
function strew(singles, map, area) {
  let { w, h } = area; const need = singles.length * 240 * 210;
  w = Math.max(w + 60, h * WIDE * 0.9); h = Math.max(h + 40, w / WIDE / 1.1);
  const grow = Math.sqrt(Math.max(1, need / (w * h * 3.4))); w *= grow; h *= grow;
  for (const s of singles) {
    const r = rng(hash(s.name));
    for (;;) {
      let best = null, most = 60;
      for (let k = 0; k < 26; k++) {
        const x = r() * 2 - 1, y = r() * 2 - 1; if (x ** 4 + y ** 4 > 1) continue; // no stars in the corners
        const g = map.gap(area.x + x * w, area.y + y * h, s.room, 190); if (g > most) { most = g; best = [area.x + x * w, area.y + y * h]; }
      }
      if (best) { [s.x, s.y] = best; map.add(s.x, s.y, s.room); break; }
      w *= 1.04; h *= 1.04;
    }
  }
}

function build(stars, links) {
  const all = stars.map(star), sorted = [...all].sort((a, b) => (a.name < b.name ? -1 : 1)); // the order the notes come in must not matter
  for (const { a, b } of links) { all[a].next.push(all[b]); all[b].next.push(all[a]); }
  const rank = new Map(sorted.map((s, i) => [s, i])); for (const s of all) s.next.sort((a, b) => rank.get(a) - rank.get(b));
  const seen = new Set(), groups = [];
  for (const s of sorted) {
    if (seen.has(s)) continue;
    const g = [s]; seen.add(s); for (const c of g) for (const o of c.next) if (!seen.has(o)) { seen.add(o); g.push(o); }
    groups.push(g.sort((a, b) => rank.get(a) - rank.get(b)));
  }
  return { all, groups: groups.sort((a, b) => b.length - a.length) }; // same size: stays in the order of names
}

// stars: [{ name, size }], links: [{ a, b }] by index → [{ x, y }] in the same order, the middle of the map at 0,0
export function starMap(stars, links) {
  const { all, groups } = build(stars, links), map = sky(), linked = groups.filter((g) => g.length > 1), singles = groups.filter((g) => g.length === 1).flat();
  for (const g of linked) shape(g);
  gather(linked, map);
  strew(singles, map, linked.length ? bounds(linked.flat()) : { x: 0, y: 0, w: 0, h: 0 });
  const b = all.length ? bounds(all) : null;
  return all.map((s) => ({ x: s.x - b.x, y: s.y - b.y }));
}

// The map after something changed. Stars that have a place ({ x, y }) keep it: a new one comes in next to the star it's linked to
// or into the free space; when two groups got connected (link.fresh) the smaller one comes over to the other.
export function growMap(stars, links) {
  const { all, groups } = build(stars, links);
  all.forEach((s, i) => { s.on = stars[i].x !== undefined; s.with = []; if (s.on) { s.x = stars[i].x; s.y = stars[i].y; } });
  const join = (a, b) => { a.with.push(b); b.with.push(a); };
  const fresh = []; for (const l of links) if (l.fresh) fresh.push([all[l.a], all[l.b]]); else join(all[l.a], all[l.b]);
  const pieceOf = (s) => { const g = [s], seen = new Set(g); for (const c of g) for (const o of c.with) if (!seen.has(o)) { seen.add(o); g.push(o); } return g; };
  const around = (piece) => { const map = sky(), no = new Set(piece); for (const p of outline(all.filter((s) => s.on && !no.has(s)))) map.add(...p); return map; };

  // the best free place for `piece` with its star b next to a; near: the stars b is linked to
  const dock = (piece, b, a, map, near = [a]) => {
    const len = strand(a.size, b.size), turns = b.on && piece.length > 1 && piece.length < 40 ? 8 : 1; let best = null, least = Infinity;
    const cost = (x, y, c, s) => {
      let n = 0; const bx = b.x, by = b.y;
      for (const p of piece) {
        const dx = p === b ? 0 : p.x - bx, dy = p === b ? 0 : p.y - by, gap = map.gap(x + dx * c - dy * s, y + dx * s + dy * c, p.room, 46);
        n += (46 - gap) * 0.4 + Math.max(0, 10 - gap) * 15; if (n > least) return n;
      }
      for (const o of near) n += Math.abs(Math.hypot(x - o.x, y - o.y) - len) * 0.5;
      return n + Math.max(0, -map.gap((x + a.x) / 2, (y + a.y) / 2, 12, 0)) + (b.on ? Math.hypot(x - bx, y - by) * 0.03 : 0);
    };
    const look = (x, y, turn = 0) => { const n = cost(x, y, Math.cos(turn), Math.sin(turn)) + (turn ? 6 : 0); if (n < least) { least = n; best = [x, y, turn]; } };
    if (near.length > 1) look(near.reduce((m, o) => m + o.x / near.length, 0), near.reduce((m, o) => m + o.y / near.length, 0));
    const first = (hash(b.name) % 628) / 100;
    for (const far of [1, 1.25, 1.6, 2.1, 2.8, 3.8, 5]) {
      if (least < (far - 1) * len * 0.5) break; // further out can't be better any more
      for (let k = 0; k < 24; k++) for (let t = 0; t < turns; t++) { const w = first + (k / 24) * TAU; look(a.x + Math.cos(w) * len * far, a.y + Math.sin(w) * len * far, (t / turns) * TAU); }
    }
    const [x, y, turn] = best, bx = b.on ? b.x : 0, by = b.on ? b.y : 0;
    shift(piece, -bx, -by); if (turn) turned(piece, turn); if (!b.on) b.x = b.y = 0;
    shift(piece, x, y);
  };

  const map = around([]), queue = all.filter((s) => s.on);
  for (const a of queue) for (const s of a.next) if (!s.on) {
    const near = s.next.filter((o) => o.on); dock([s], s, a, map, near); s.on = true; queue.push(s); join(s, a); map.add(s.x, s.y, s.room);
  }
  const pull = new Set();
  for (const [a, b] of fresh) {
    if (!a.on || a.with.includes(b)) continue; // an all new group, see below
    const A = pieceOf(a), far = Math.hypot(a.x - b.x, a.y - b.y) / strand(a.size, b.size), fine = far > 0.7 && far < 1.8;
    if (!fine && A.includes(b)) pull.add(a);
    else if (!fine) { const B = pieceOf(b); if (A.length < B.length) dock(A, a, b, around(A)); else dock(B, b, a, around(B)); }
    join(a, b);
  }
  // a new strand within a group: it eases into a shape where that strand isn't long
  const isFresh = (a, b) => fresh.some(([p, q]) => (p === a && q === b) || (p === b && q === a));
  for (const g of groups) if (g.some((s) => pull.has(s))) ease(g, 60, (a, b) => (isFresh(a, b) ? strand(a.size, b.size) : Math.hypot(b.x - a.x, b.y - a.y)));
  const newer = groups.filter((g) => !g[0].on), now = around([]), old = all.filter((s) => s.on);
  const linked = newer.filter((g) => g.length > 1); for (const g of linked) shape(g);
  gather(linked, now);
  strew(newer.filter((g) => g.length === 1).flat(), now, bounds(old));
  return all.map((s) => ({ x: s.x, y: s.y }));
}
