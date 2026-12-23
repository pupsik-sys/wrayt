import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blocks, layout, frame } from '../src/thumb.js';

const kinds = (md) => blocks(md).map((b) => [b.k, ...b.lines]);
const text = (id, x, y, w = 200, h = 40) => ({ id, kind: 'text', x, y, w, h, size: 1, md: 'hi' });
const wide = (t, s) => t.length * s.fs * 0.5;
const on = (v, i, w = 260, h = 160) => { const x = v.x + i.x * v.k, y = v.y + i.y * v.k; return x >= 0 && y >= 0 && x + i.w * v.k <= w && y + i.h * v.k <= h; };

test('Markdown becomes plain words in simple blocks', () => {
  assert.deepEqual(kinds('# Big **idea**\n\none\ntwo [[Link]] and [web](https://x.y)\n\n> said *she*\n\n---\n\n```\ncode **x**\n```'),
    [['h1', 'Big idea'], ['p', 'one two Link and web'], ['quote', 'said she'], ['hr'], ['code', 'code **x**']]);
  assert.deepEqual(kinds('first\\\nsecond'), [['p', 'first', 'second']]); // Shift+Enter
  assert.deepEqual(kinds('snake_case_name 2 * 3 * 4 &lt;b&gt; \\*'), [['p', 'snake_case_name 2 * 3 * 4 <b> *']]);
  assert.deepEqual(kinds(''), []); assert.deepEqual(kinds(undefined), []);
});
test('lists know how deep they are, with bullets or numbers', () => {
  const l = blocks('* a\n  * b\n    more b\n* c\n\n1. x\n   1. y'); assert.deepEqual(l.map((b) => [b.depth, b.mark, ...b.lines]), [[1, '', 'a'], [2, '', 'b more b'], [1, '', 'c'], [1, '1.', 'x'], [2, '1.', 'y']]);
});
test('pictures, tables and blocks; a closed block shows only its title', () => {
  const b = blocks('<img src="attachments/a.png" width="300" data-crop="0 0 0.5 1">\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n<details open>\n<summary>Open</summary>\n\nin it\n\n</details>\n\n<details>\n<summary>Shut</summary>\n\nhidden\n\n</details>\n\nafter');
  assert.deepEqual(b.map((x) => x.k), ['pic', 'row', 'row', 'fold', 'p', 'fold', 'p']); assert.deepEqual([b[0].src, b[0].w, b[0].crop], ['attachments/a.png', 300, [0, 0, 0.5, 1]]);
  assert.deepEqual([b[1].cells, b[4].lines, b[6].lines], [['a', 'b'], ['in it'], ['after']]);
});
test('long lines wrap at words, and stop where the box ends', () => {
  const l = layout('one two three four five six', 100, { wide }); assert.ok(l.lines.length > 1); assert.ok(l.lines.every((o) => o.w <= 104)); assert.equal(l.lines.map((o) => o.text).join(' '), 'one two three four five six');
  assert.ok(layout('word '.repeat(5000), 100, { wide, max: 200 }).lines.length < 12);
});
test('everything fits on the picture, with a margin, and one short text is not blown up', () => {
  const doc = { items: [text('a', 0, 0), text('b', 900, 700)], edges: [] }, v = frame(doc, 260, 160); assert.ok(v.items.every((i) => on(v, i)));
  assert.ok(frame({ items: [text('a', 5, 5, 30, 28)], edges: [] }, 260, 160).k <= 0.8);
  assert.equal(frame({ items: [], edges: [] }, 260, 160), null);
  assert.ok(frame({ items: [], edges: [{ id: 'e', from: { x: 0, y: 0 }, to: { x: 300, y: 0 } }] }, 260, 160).k > 0.3);
});
test('a huge empty distance shrinks, so what is there stays big', () => {
  const doc = { items: [text('a', 0, 0), text('b', 60000, 40000), text('c', 60100, 40100)], edges: [{ id: 'e', from: { id: 'a' }, to: { x: 60300, y: 40000 } }] }, v = frame(doc, 260, 160);
  assert.ok(v.k > 0.15, 'scale ' + v.k); assert.ok(v.items.every((i) => on(v, i))); assert.equal(v.items[2].x - v.items[1].x, 100);
});
test('one enormous thing, or very many, do not turn the rest into specks', () => {
  const big = { id: 'f', kind: 'frame', x: 0, y: 0, w: 90000, h: 70000, label: 'x' }, v = frame({ items: [big, text('a', 40000, 30000), text('b', 40300, 30000), text('c', 100, 100)], edges: [] }, 260, 160);
  assert.ok(200 * v.k > 8); assert.ok(on(v, v.items[1]) && on(v, v.items[2]));
  const many = { items: Array.from({ length: 900 }, (_, i) => text('t' + i, (i % 30) * 700, Math.floor(i / 30) * 300)), edges: [] }; assert.ok(200 * frame(many, 260, 160).k > 7);
  assert.equal(frame({ items: [text('a', 0, 0), { ...text('b', 0, 0), x: 1e300 }], edges: [] }, 260, 160).items.length, 1);
});
