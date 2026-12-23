import { test } from 'node:test';
import assert from 'node:assert/strict';
import { asNote, freeSpot, markdown, onCanvas, when } from '../src/thoughts.js';
import { boxOf, parse, serialize } from '../src/canvas-model.js';

test('new thoughts float near the middle and never over another', () => {
  const boxes = []; for (let i = 0; i < 150; i++) { const s = [80 + (i * 37) % 200, 44 + (i * 53) % 160], [x, y] = freeSpot(boxes, s, [100, 50]); for (const b of boxes) assert.ok(x >= b[2] + 28 || x + s[0] <= b[0] - 28 || y >= b[3] + 28 || y + s[1] <= b[1] - 28); boxes.push([x, y, x + s[0], y + s[1]]); }
  assert.deepEqual(freeSpot([], [100, 40], [0, 0]), [-50, -20]);
  const wall = [[-90000, -90000, 90000, 90000]]; assert.ok(freeSpot(wall, [10, 10], [0, 0])[1] > 90000);
});
test('when it was caught', () => {
  const now = new Date(2026, 11, 23, 15, 0);
  assert.equal(when('2026-12-23-090533-0123456789abcdef', now), '9:05'); assert.equal(when('2026-12-22-235959-0123456789abcdef', now), 'Yesterday 23:59');
  assert.equal(when('2026-03-01-120000-x', now), '1 Mar'); assert.equal(when('2025-12-31-120000-x', now), '31 Dec 2025'); assert.equal(when('my own file', now), '');
});
test('plain words stay what they are', () => {
  assert.equal(markdown('5 * 3 * 2 and a_b _this_ `x` <b>hi</b> ~5'), '5 \\* 3 \\* 2 and a_b \\_this\\_ \\`x\\` \\<b>hi\\</b> \\~5');
  assert.equal(markdown('one\ntwo\n\n\nthree'), 'one\n\ntwo\n\nthree');
  assert.equal(markdown('buy\n- milk\n- eggs *big*\nthen home'), 'buy\n\n- milk\n- eggs \\*big\\*\n\nthen home');
  assert.equal(markdown('see [[my _odd_ note]] &amp; more'), 'see [[my _odd_ note]] \\&amp; more');
  assert.equal(markdown('# Plan\n#tag\n---\n> said'), '# Plan\n\n\\#tag\n\n\\---\n\n\\> said');
  assert.equal(markdown('    far in'), 'far in'); assert.equal(markdown('2026 was good'), '2026 was good');
});
test('a thought as a note', () => {
  assert.deepEqual(asNote('call grandma'), { name: 'call grandma', md: '' });
  assert.deepEqual(asNote('Film idea\nstart with the ending'), { name: 'Film idea', md: 'start with the ending' });
  const long = 'I keep thinking about how the best part of a film is often the one nobody talks about afterwards, and why that is';
  const n = asNote(long); assert.equal(n.name, 'I keep thinking about how the best part of a film is often'); assert.equal(n.md, long);
  assert.equal(asNote('- [[milk]]').name, 'milk'); assert.equal(asNote('[[]]').name, 'Thought'); assert.equal(asNote('x'.repeat(100)).name.length, 60);
});
test('a thought on a canvas: beside what’s there, everything else untouched', () => {
  const doc = parse(JSON.stringify({ nodes: [{ id: 'a', type: 'text', x: 0, y: 0, width: 200, height: 60, text: 'here' }], edges: [] }));
  const { doc: next, id } = onCanvas(doc, 'a new\n*thought*', [100, 30]), it = next.items.find((i) => i.id === id), a = boxOf(doc.items[0]), b = boxOf(it);
  assert.equal(next.items[0], doc.items[0]); assert.equal(it.md, 'a new\n\n\\*thought\\*'); assert.ok(b[0] >= a[2] || b[2] <= a[0] || b[1] >= a[3] || b[3] <= a[1]);
  assert.equal(parse(serialize(next)).items.length, 2); assert.equal(onCanvas(parse(''), 'x').doc.items.length, 1);
});
