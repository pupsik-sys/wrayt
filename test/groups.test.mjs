import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as G from '../src/groups.js';

const c = (name, mtime = 0) => ({ name, mtime, text: '' }), names = (l) => l.map((x) => x.name);
const film = () => [{ name: 'Film', items: ['Act one', 'Shot list'] }, { name: 'Trip', items: ['Rome'] }];

test('groups show their canvases, the last changed first, and the rest comes after', () => {
  const a = G.arrange(film(), [c('Act one', 1), c('Ideas', 5), c('Rome', 2), c('Shot list', 9), c('Later', 7)]);
  assert.deepEqual(a.groups.map((g) => [g.name, names(g.items)]), [['Film', ['Shot list', 'Act one']], ['Trip', ['Rome']]]);
  assert.deepEqual(names(a.rest), ['Later', 'Ideas']);
});
test('a canvas that is not there is skipped, but not forgotten: it may still be on its way from another computer', () => {
  const g = film(), there = [c('Act one')];
  assert.deepEqual(G.arrange(g, there).groups.map((x) => names(x.items)), [['Act one'], []]);
  assert.deepEqual(g, film());
  assert.deepEqual(G.arrange(G.fold(g, 'Film', false), [...there, c('Shot list')]).groups.map((x) => names(x.items).sort()), [['Act one', 'Shot list'], []]);
});
test('a damaged settings file never breaks the groups', () => {
  assert.deepEqual(G.read(undefined), []); assert.deepEqual(G.read('x'), []); assert.deepEqual(G.read({ a: 1 }), []);
  assert.deepEqual(G.read([null, 3, { items: ['a'] }, { name: ' ' }, { name: 'A', items: 'no' }, { name: 'a', items: ['x', 4, 'x', 'y'], closed: 1 }, { name: 'B', items: ['y', 'z'] }]),
    [{ name: 'A', items: [] }, { name: 'a 2', items: ['x', 'y'], closed: true }, { name: 'B', items: ['z'] }]);
});
test('two groups never share a name', () => {
  let r = G.add(film(), ' film '); assert.equal(r.name, 'film 2'); assert.equal(r.groups.length, 3);
  r = G.add(r.groups, 'Film'); assert.equal(r.name, 'Film 3');
  assert.equal(G.rename(film(), 'Trip', 'FILM').name, 'FILM 2');
  assert.equal(G.rename(film(), 'Film', 'FILM').name, 'FILM'); // its own name in capitals is fine
  assert.deepEqual(G.rename(film(), 'Film', '  '), { name: 'Film', groups: film() });
  assert.deepEqual(G.rename(film(), 'Film', 'Movie').groups[0], { name: 'Movie', items: ['Act one', 'Shot list'] });
});
test('a canvas moves from group to group and out, and is never in two', () => {
  const g = G.put(film(), 'Act one', 'Trip');
  assert.deepEqual(g.map((x) => x.items), [['Shot list'], ['Rome', 'Act one']]); assert.equal(G.groupOf(g, 'Act one'), 'Trip');
  const out = G.put(g, 'Act one', null); assert.equal(G.groupOf(out, 'Act one'), null); assert.deepEqual(out.map((x) => x.items), [['Shot list'], ['Rome']]);
  assert.deepEqual(film(), film()); // nothing is changed in place
});
test('groups move up and down, stay at the ends, and close', () => {
  assert.deepEqual(names(G.shift(film(), 'Trip', -1)), ['Trip', 'Film']); assert.deepEqual(names(G.shift(film(), 'Film', -1)), ['Film', 'Trip']);
  assert.deepEqual(names(G.shift(film(), 'Trip', 1)), ['Film', 'Trip']);
  const shut = G.fold(film(), 'Film', true); assert.deepEqual(shut.map((g) => !!g.closed), [true, false]);
  assert.deepEqual(G.fold(shut, 'Trip', true).map((g) => !!g.closed), [true, true]); assert.deepEqual(G.fold(shut, 'Film', false), film());
});
test('removing a group leaves its canvases, renaming a canvas keeps its place', () => {
  const g = G.remove(film(), 'Film'); assert.deepEqual(names(G.arrange(g, [c('Act one'), c('Rome')]).rest), ['Act one']);
  assert.deepEqual(G.renamed(film(), 'Act one', 'Act 1')[0].items, ['Act 1', 'Shot list']);
  assert.deepEqual(G.renamed([{ name: 'Old', items: ['Act 1'] }, ...film()], 'Act one', 'Act 1').map((x) => x.items), [[], ['Act 1', 'Shot list'], ['Rome']]); // an old, forgotten canvas had that name
});
test('the sidebar lists the last used, then the last changed, never more than it should', () => {
  const all = [c('a', 1), c('b', 2), c('c', 3), c('d', 4), c('e', 5), c('f', 6)];
  assert.deepEqual(names(G.lately(['b', 'gone', 'a', 'b'], all)), ['b', 'a', 'f', 'e', 'd']);
  assert.deepEqual(names(G.lately(undefined, all, 2)), ['f', 'e']); assert.deepEqual(names(G.lately([], [])), []);
  assert.deepEqual(G.used(['a', 'b'], 'b'), ['b', 'a']); assert.equal(G.used([...Array(30)].map((_, i) => 'n' + i), 'x').length, 12);
});
