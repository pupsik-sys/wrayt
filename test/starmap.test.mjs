import test from 'node:test';
import assert from 'node:assert/strict';
import { autoSize, linkGraph } from '../src/graph.js';
import { ROOM, growMap, starMap } from '../src/starmap.js';

// a vault as { name: text } → stars and links, the way the Universe asks for them
function sky(o) {
  const notes = Object.entries(o).map(([name, text]) => ({ name, text })), { links, deg } = linkGraph(notes);
  return { stars: notes.map((n, i) => ({ name: n.name, size: autoSize(deg[i]) })), links, at: (name) => notes.findIndex((n) => n.name === name) };
}
const to = (...names) => names.map((n) => `[[${n}]]`).join(' ');
const many = (n, f) => Object.fromEntries(Array.from({ length: n }, (_, i) => f(i)));
const seeded = (a) => () => { a = (a * 1103515245 + 12345) % 2147483648; return a / 2147483648; };
function random(n, m, seed = 7) { const r = seeded(seed), t = Array.from({ length: n }, () => ''); for (let k = 0; k < m; k++) t[Math.floor(r() * n)] += ` [[Note ${Math.floor(r() * r() * n)}]]`; return Object.fromEntries(t.map((x, i) => [`Note ${i}`, x])); }

const VAULT = { // like a real one: 31 notes, 19 links
  'University Semester Plan': to('Math', 'Linear Algebra Exercises', 'Physics', 'Programming Lab', 'Exam dates', 'Timetable winter'), Math: '', 'Linear Algebra Exercises': '', Physics: '', 'Programming Lab': '', 'Exam dates': '', 'Timetable winter': '',
  Novel: to('Characters', 'The old lighthouse keeper', 'Plot', 'Chapter 1', 'Places and maps'), Characters: '', 'The old lighthouse keeper': '', Plot: '', 'Chapter 1': '', 'Places and maps': '',
  'Ideas for the summer trip': to('Packing', 'Train tickets', 'Money'), Packing: '', 'Train tickets': '', Money: to('Rent and other monthly costs'), 'Rent and other monthly costs': to('Phone', 'Insurance'), Phone: '', Insurance: '',
  Recipes: to('Bread'), Bread: '', 'Guitar songs to learn': to('Chords'), Chords: '',
  Diary: '', 'Quotes that I really liked': '', Films: '', Gifts: '', 'Dream of the glass city': '', 'To do': '', Books: '',
};
const SHAPES = {
  nothing: {}, one: { A: '' }, pair: { A: to('B'), B: '' }, three: { A: to('B'), B: '', C: '' }, singles: many(12, (i) => [`S${i}`, '']), vault: VAULT,
  hub: { Hub: to(...Array.from({ length: 25 }, (_, i) => `L${i}`)), ...many(25, (i) => [`L${i}`, '']) }, 'huge hub': { Hub: to(...Array.from({ length: 300 }, (_, i) => `L${i}`)), ...many(300, (i) => [`L${i}`, '']) },
  chain: many(40, (i) => [`Step ${i}`, to(`Step ${i + 1}`)]), ring: many(9, (i) => [`R${i}`, to(`R${(i + 1) % 9}`)]), 'all with all': many(9, (i) => [`K${i}`, to(...Array.from({ length: 9 }, (_, j) => `K${j}`))]),
  random: random(200, 190), thicket: random(120, 400), pairs: many(80, (i) => [`P${i}`, i % 2 ? '' : to(`P${i + 1}`)]),
};
const far = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
// the least air between two stars' rooms (below 0: one stands in the other's)
function air(stars, map, sel = () => true) { let least = Infinity; for (let i = 0; i < map.length; i++) for (let j = i + 1; j < map.length; j++) if (sel(i, j)) least = Math.min(least, far(map[i], map[j]) - ROOM[stars[i].size] - ROOM[stars[j].size]); return least; }
function groupsOf(n, links) { const g = Array.from({ length: n }, (_, i) => i), top = (i) => (g[i] === i ? i : (g[i] = top(g[i]))); for (const l of links) g[top(l.a)] = top(l.b); return g.map((_, i) => top(i)); }
const cross = (p, links) => {
  const side = (a, b, c) => (p[b].x - p[a].x) * (p[c].y - p[a].y) - (p[b].y - p[a].y) * (p[c].x - p[a].x); let n = 0;
  links.forEach((l, i) => links.slice(i + 1).forEach((m) => { if (new Set([l.a, l.b, m.a, m.b]).size === 4 && side(l.a, l.b, m.a) * side(l.a, l.b, m.b) < 0 && side(m.a, m.b, l.a) * side(m.a, m.b, l.b) < 0) n++; }));
  return n;
};

for (const [name, o] of Object.entries(SHAPES)) test(`${name}: every star has a place of its own, groups are apart`, () => {
  const { stars, links } = sky(o), map = starMap(stars, links), g = groupsOf(stars.length, links);
  assert.equal(map.length, stars.length);
  assert.ok(map.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)));
  assert.ok(air(stars, map) > -1, `in each other's room: ${air(stars, map)}`);
  assert.ok(air(stars, map, (i, j) => g[i] !== g[j]) > 45, `groups too close: ${air(stars, map, (i, j) => g[i] !== g[j])}`);
});

test('same notes, same picture, whatever order they come in', () => {
  for (const o of [VAULT, SHAPES.random]) {
    const a = sky(o), map = starMap(a.stars, a.links); assert.deepEqual(starMap(a.stars, a.links), map);
    const b = sky(Object.fromEntries(Object.entries(o).reverse())), other = starMap(b.stars, b.links);
    a.stars.forEach((s, i) => { const p = other[b.at(s.name)]; assert.ok(far(p, map[i]) < 1e-6, s.name); });
  }
});

test('the stars of a main star stand evenly around it, at a distance that fits both sizes', () => {
  const { stars, links, at } = sky(VAULT), map = starMap(stars, links);
  for (const [hub, n] of [['University Semester Plan', 6], ['Novel', 5]]) {
    const h = at(hub), its = links.filter((l) => l.a === h || l.b === h).map((l) => map[l.a === h ? l.b : l.a]), rest = ROOM[stars[h].size] + ROOM.small;
    assert.equal(its.length, n);
    for (const p of its) assert.ok(far(p, map[h]) > rest + 20 && far(p, map[h]) < rest + 90, `${hub}: ${far(p, map[h])}`);
    const turn = its.map((p) => Math.atan2(p.y - map[h].y, p.x - map[h].x)).sort((a, b) => a - b), gaps = turn.map((a, i) => (i + 1 < n ? turn[i + 1] : turn[0] + 2 * Math.PI) - a);
    assert.ok(Math.max(...gaps) < (2 * Math.PI / n) * 1.6 && Math.min(...gaps) > (2 * Math.PI / n) * 0.5, `${hub}: ${gaps.map((x) => Math.round(x * 57.3))}`);
  }
});

test('two main stars that share a star: it stands between them', () => {
  const { stars, links, at } = sky(VAULT), map = starMap(stars, links), a = map[at('Ideas for the summer trip')], b = map[at('Rent and other monthly costs')], s = map[at('Money')];
  assert.ok(far(a, b) > Math.max(far(a, s), far(b, s)) * 1.4);
  const angle = Math.acos(((a.x - s.x) * (b.x - s.x) + (a.y - s.y) * (b.y - s.y)) / far(a, s) / far(b, s)); assert.ok(angle > 2, `${angle * 57.3}°`);
});

test('strands that could go without crossing do', () => {
  for (const o of [VAULT, SHAPES.hub, SHAPES.chain, SHAPES.ring]) { const { stars, links } = sky(o); assert.equal(cross(starMap(stars, links), links), 0); }
});

test('it fits a window: wider than high, and not scattered over miles', () => {
  const { stars, links } = sky(VAULT), map = starMap(stars, links), w = Math.max(...map.map((p) => p.x)) * 2, h = Math.max(...map.map((p) => p.y)) * 2;
  assert.ok(w / h > 1.1 && w / h < 2.1, `${w} × ${h}`); assert.ok(1080 / w > 0.5 && 580 / h > 0.5, `${w} × ${h}`);
});

test('quick, also in a big vault', () => {
  for (const [n, m, most] of [[300, 300, 100], [1500, 1500, 400]]) {
    const { stars, links } = sky(random(n, m)); let best = Infinity;
    for (let i = 0; i < 4; i++) { const t = performance.now(); starMap(stars, links); best = Math.min(best, performance.now() - t); }
    assert.ok(best < most, `${n} notes: ${best} ms`);
  }
});

/* ---------- when something changed ---------- */
// the map of `before`, then the notes of `after`: → { map, stars, at, stay: how far known stars went }
function grown(before, after) {
  const a = sky(before), old = starMap(a.stars, a.links), had = new Set(a.links.map((l) => [a.stars[l.a].name, a.stars[l.b].name].sort().join())), b = sky(after);
  const stars = b.stars.map((s) => (a.at(s.name) < 0 ? s : { ...s, ...old[a.at(s.name)] })), links = b.links.map((l) => ({ ...l, fresh: !had.has([b.stars[l.a].name, b.stars[l.b].name].sort().join()) }));
  const map = growMap(stars, links); assert.ok(map.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)));
  return { map, stars, at: b.at, moved: stars.filter((s, i) => s.x !== undefined && far(s, map[i]) > 0.01).map((s) => s.name) };
}

test('a new note comes in next to the star it is linked to, the others stay', () => {
  const g = grown(VAULT, { ...VAULT, 'Chapter 2': to('Novel'), Alone: '' });
  assert.deepEqual(g.moved, []);
  assert.ok(far(g.map[g.at('Chapter 2')], g.map[g.at('Novel')]) < 330); assert.ok(air(g.stars, g.map) > -1);
  assert.ok(air(g.stars, g.map, (i, j) => i === g.at('Alone') || j === g.at('Alone')) > 45);
});

test('several new notes at once, also a new group', () => {
  const g = grown(VAULT, { ...VAULT, n1: to('Novel'), n2: to('Novel', 'n1'), n3: to('n2'), Club: to('c1', 'c2', 'c3'), c1: '', c2: '', c3: '' });
  assert.deepEqual(g.moved, []); assert.ok(air(g.stars, g.map) > -1, String(air(g.stars, g.map)));
  assert.ok(far(g.map[g.at('Club')], g.map[g.at('c1')]) < 260);
});

test('a main note with a new name stands where the old one stood', () => {
  const after = Object.fromEntries(Object.entries(VAULT).map(([k, v]) => [k === 'Novel' ? 'The Novel' : k, v])), g = grown(VAULT, after), b = sky(VAULT), old = starMap(b.stars, b.links)[b.at('Novel')];
  assert.deepEqual(g.moved, []); assert.ok(far(g.map[g.at('The Novel')], old) < 60, String(far(g.map[g.at('The Novel')], old)));
});

test('two groups got connected: the smaller one comes over, whole', () => {
  const g = grown(VAULT, { ...VAULT, Bread: to('Novel') });
  assert.deepEqual(g.moved.sort(), ['Bread', 'Recipes']); assert.ok(far(g.map[g.at('Bread')], g.map[g.at('Novel')]) < 420); assert.ok(air(g.stars, g.map) > -1);
  const s = g.stars; assert.ok(Math.abs(far(g.map[g.at('Bread')], g.map[g.at('Recipes')]) - far(s[g.at('Bread')], s[g.at('Recipes')])) < 0.01);
});

test('two big main stars got connected: their stars don\'t end up in each other', () => {
  for (const n of [4, 8, 14, 20]) {
    const o = { Big: to(...Array.from({ length: n }, (_, i) => `b${i}`)), Other: to(...Array.from({ length: n - 1 }, (_, i) => `o${i}`)), ...many(n, (i) => [`b${i}`, '']), ...many(n - 1, (i) => [`o${i}`, '']), ...VAULT };
    const g = grown(o, { ...o, Other: o.Other + to('Big') }); assert.equal(g.moved.length, n); assert.ok(air(g.stars, g.map) > -1, `${n}: ${air(g.stars, g.map)}`);
  }
});

test('a link gone or nothing new: nobody moves', () => {
  assert.deepEqual(grown(VAULT, VAULT).moved, []);
  assert.deepEqual(grown(VAULT, { ...VAULT, Recipes: '' }).moved, []);
});

test('the two ends of a chain got connected: it closes, without anybody in anybody\'s way', () => {
  const g = grown(SHAPES.chain, { ...SHAPES.chain, 'Step 39': to('Step 0') });
  const end = far(g.map[g.at('Step 39')], g.map[g.at('Step 0')]); assert.ok(end < 420, String(end)); assert.ok(air(g.stars, g.map) > -1);
});
