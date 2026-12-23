import test from 'node:test';
import assert from 'node:assert/strict';
import { autoSize, linkGraph, noteTree } from '../src/graph.js';

const notes = (o) => Object.entries(o).map(([name, text]) => ({ name, text }));
const tree = (o, placed, sizes) => Object.fromEntries(noteTree(notes(o), placed, sizes));

test('links count once, whichever way they go, and a subnote placed by hand is connected', () => {
  const g = linkGraph(notes({ A: '[[B]] and [[b]] and [[C|see]]', B: '[[A]]', C: '', D: '[[nowhere]] [[D]]' }), { D: 'A', C: '' });
  assert.deepEqual(g.deg, [3, 1, 1, 1]);
  assert.equal(g.links.length, 3);
  assert.deepEqual(g.links[0], { a: 0, b: 1, ab: true, ba: true });
});

test('a # in a link: part of the name when there is such a note, else a place in the note', () => {
  const g = linkGraph(notes({ A: '[[C# notes]] [[B#part|see]]', B: '', 'C# notes': '', C: '' }));
  assert.deepEqual(g.deg, [2, 1, 1, 0]);
});

test('star sizes', () => assert.deepEqual([0, 2, 3, 5, 6, 40].map(autoSize), ['small', 'small', 'medium', 'medium', 'big', 'big']));

test('a main note with its notes under it', () => {
  assert.deepEqual(tree({ Main: '[[a]] [[b]] [[c]]', a: '', b: '', c: '', alone: '' }), { a: 'Main', b: 'Main', c: 'Main' });
  // the same when the small ones do the linking
  assert.deepEqual(tree({ Main: '', a: '[[Main]]', b: '[[Main]]', c: '[[Main]]' }), { a: 'Main', b: 'Main', c: 'Main' });
});

test('a note between two main notes goes to the bigger one', () => {
  const t = tree({ Big: '[[a]] [[b]] [[c]] [[d]] [[e]] [[both]]', Mid: '[[x]] [[y]] [[both]]', a: '', b: '', c: '', d: '', e: '', x: '', y: '', both: '' });
  assert.equal(t.both, 'Big'); assert.equal(t.x, 'Mid'); assert.equal(t.Mid, undefined);
});

test('equally big ones stay side by side, a smaller main note goes under a bigger one', () => {
  const two = tree({ P: '[[a]] [[b]] [[Q]]', Q: '[[c]] [[d]]', a: '', b: '', c: '', d: '' });
  assert.equal(two.P, undefined); assert.equal(two.Q, undefined); assert.equal(two.c, 'Q');
  const deep = tree({ P: '[[a]] [[b]] [[c]] [[d]] [[e]] [[Q]]', Q: '[[f]] [[g]]', a: '', b: '', c: '', d: '', e: '', f: '', g: '' });
  assert.equal(deep.Q, 'P'); assert.equal(deep.f, 'Q');
});

test('small ones: under the note they are written in, never in a circle', () => {
  assert.deepEqual(tree({ A: '[[B]]', B: '[[C]]', C: '' }), { B: 'A', C: 'B' });
  assert.deepEqual(tree({ A: '[[B]]', B: '[[A]]' }), {});
  const ring = noteTree(notes({ A: '[[B]]', B: '[[C]]', C: '[[A]]' }));
  assert.equal(ring.size, 2);
});

test('placed by hand wins, also at the top level', () => {
  const o = { Main: '[[a]] [[b]] [[c]]', Other: '', a: '', b: '', c: '' };
  assert.deepEqual(tree(o, { a: 'Other', b: '' }), { a: 'Other', c: 'Main' });
  assert.deepEqual(tree(o, { a: 'gone' }), { a: 'Main', b: 'Main', c: 'Main' }); // its parent no longer exists
  // a main note placed under one of its own notes doesn't make a loop
  const t = noteTree(notes(o), { Main: 'a' });
  assert.equal(t.get('Main'), 'a'); assert.equal(t.get('a'), undefined); assert.equal(t.get('b'), 'Main');
  assert.equal(noteTree(notes(o), { a: 'b', b: 'a' }).size, 3);
});

test('a size picked by hand makes the main note', () => {
  const t = tree({ A: '[[B]]', B: '' }, {}, { B: 'big' });
  assert.deepEqual(t, { A: 'B' });
});

test('any mess of links ends in a proper tree, and fast', () => {
  let s = 7; const rnd = (n) => (s = (s * 48271) % 2147483647) % n;
  for (let k = 0; k < 200; k++) {
    const n = 2 + rnd(30), all = Array.from({ length: n }, (_, i) => 'n' + i), placed = {};
    const list = all.map((name) => ({ name, text: Array.from({ length: rnd(6) }, () => `[[n${rnd(n)}]]`).join(' ') }));
    for (let i = 0; i < rnd(8); i++) placed['n' + rnd(n)] = rnd(4) ? 'n' + rnd(n) : '';
    const t = noteTree(list, placed);
    for (const name of all) { const seen = new Set(); for (let p = name; p !== undefined; p = t.get(p)) { assert(!seen.has(p)); seen.add(p); } }
  }
  const many = Array.from({ length: 2000 }, (_, i) => ({ name: 'n' + i, text: `[[n${rnd(2000)}]] [[n${rnd(40)}]]` })), t0 = performance.now();
  noteTree(many); assert(performance.now() - t0 < 1500);
});
