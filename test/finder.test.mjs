import test from 'node:test'; import assert from 'node:assert/strict';
import { lastEdited } from '../src/finder.js'; import { inWords } from '../src/when.js';
const now = new Date(2026, 11, 26, 15, 30), at = (...a) => new Date(2026, ...a).getTime();
const all = [{ name: 'Old', mtime: at(2, 4, 9, 5) }, { name: 'Now', mtime: at(11, 26, 15, 29) }, { name: 'Board', canvas: true, mtime: at(11, 26, 9, 5) }, { name: 'Yesterday', mtime: at(11, 25, 23, 59) }, { name: 'Not here yet', mtime: 0 }];

test('Ctrl+K with nothing typed: what you edited last, newest first, notes and canvases together', () => {
  const { items, sel } = lastEdited(all, () => false, now);
  assert.deepEqual(items.map((i) => [i.name, i.at]), [['Now', '15:29'], ['Board', '9:05'], ['Yesterday', 'Yesterday 23:59'], ['Old', '4 Mar'], ['Not here yet', '']]);
  assert.equal(items[1].canvas, true); assert.equal(sel, 0); assert.equal(all[0].name, 'Old'); // (the list itself isn't touched)
});
test('the one that is open is never the one Enter goes to, unless it is the only one', () => {
  assert.equal(lastEdited(all, (i) => i.name === 'Now', now).sel, 1);
  assert.equal(lastEdited(all, (i) => i.name === 'Board', now).sel, 0);
  assert.equal(lastEdited(all.slice(0, 1), () => true, now).sel, 0);
  assert.deepEqual(lastEdited([], () => false, now), { items: [], sel: 0 });
});
test('no more than fit, and moments in words', () => {
  assert.equal(lastEdited(Array.from({ length: 40 }, (_, i) => ({ name: 'n' + i, mtime: i + 1 })), () => false, now).items.length, 7);
  assert.equal(inWords(new Date(2025, 11, 26, 8, 0), now), '26 Dec 2025'); assert.equal(inWords(new Date(2026, 11, 26, 0, 0), now), '0:00');
  assert.equal(inWords(new Date(2026, 0, 1, 0, 1), new Date(2026, 0, 2, 0, 0)), 'Yesterday 0:01');
});
