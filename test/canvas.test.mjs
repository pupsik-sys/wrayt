import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../src/canvas-model.js';

const box = (id, x, y, w = 100, h = 50, more = {}) => ({ id, kind: 'shape', shape: 'rect', fill: 'none', line: 1.5, md: '', x, y, w, h, ...more });
const text = (id, x, y, md = 'hi', more = {}) => ({ id, kind: 'text', x, y, w: 80, h: 30, size: 1, md, ...more });
const S = (...ids) => new Set(ids);

test('everything on a canvas survives saving and loading', () => {
  const doc = {
    items: [
      { id: 'f', kind: 'frame', x: -10, y: -10, w: 500, h: 400, label: 'Ideas' }, text('t', 0, 0, '# Hello\n\n[[World]]', { size: 1.5, font: 'Georgia', shade: 0.6 }), text('w', 0, 50, 'some words', { wrap: 212.5 }),
      box('s', 200, 0, 90, 90, { shape: 'ellipse', fill: 'white', line: 3, dash: true, md: 'in it' }), { id: 'n', kind: 'note', x: 0, y: 100, w: 420, h: 340, note: 'My note' }, { id: 'n2', kind: 'note', x: 0, y: 500, w: 840, h: 190, note: 'My note', size: 2, fit: true },
      { id: 'i', kind: 'image', x: 5, y: 6, w: 70, h: 80, src: 'attachments/a.png' }, M.inkItem([{ w: 2, pts: [[10, 10], [40, 60]] }], 'k'),
    ],
    edges: [
      { id: 'e1', from: { id: 't' }, to: { id: 's' }, curve: true, line: 1.5, head: 'end', label: 'why' },
      { id: 'e2', from: { id: 'n' }, to: { x: 700, y: 20.5 }, line: 3, dash: true, head: 'none' }, { id: 'e3', from: { x: 1, y: 2 }, to: { x: 3, y: 4 }, curve: true, line: 1.5, head: 'both' },
      { id: 'e4', from: { id: 's' }, to: { id: 'n' }, line: 1.5, head: 'start' },
    ],
  };
  const back = M.parse(M.serialize(doc));
  assert.deepEqual(back.items, doc.items);
  assert.deepEqual(back.edges.map((e) => ({ ...e, curve: !!e.curve })).sort((a, b) => a.id.localeCompare(b.id)), doc.edges.map((e) => ({ ...e, curve: !!e.curve })));
});

test('a canvas from another app opens, and what wrayt does not know is kept', () => {
  const other = JSON.stringify({ nodes: [{ id: 'a', type: 'text', x: 0, y: 0, width: 250, height: 60, text: 'x', color: '4' }, { id: 'b', type: 'file', file: 'Folder/Deep note.md', x: 0, y: 100, width: 400, height: 400 }], edges: [{ id: 'e', fromNode: 'a', fromSide: 'bottom', toNode: 'b', toSide: 'top' }, { id: 'broken', fromNode: 'a', toNode: 'gone' }] });
  const d = M.parse(other);
  assert.equal(d.items[1].note, 'Deep note'); assert.equal(d.edges.length, 1); assert.equal(d.edges[0].head, 'end');
  assert.equal(JSON.parse(M.serialize(d)).nodes[0].color, '4');
});

test('a text saves where its lines break; one without a wrap is written so that 0.5.9 opens it well', () => {
  const nodes = JSON.parse(M.serialize({ items: [text('a', 0, 0), text('b', 0, 0, 'hi', { wrap: 300, size: 2 }), { id: 'n', kind: 'note', note: 'N', x: 0, y: 0, w: 1, h: 1 }], edges: [] })).nodes;
  assert.deepEqual(nodes.map((n) => n.wrayt), [{ auto: true }, { size: 2, wrap: 300 }, undefined]);
});

test('a text from before 0.5.10 with a fixed width goes on breaking its lines there, however big it is', () => {
  const old = (width, wrayt) => M.parse(JSON.stringify({ nodes: [{ id: 'a', type: 'text', text: 'Hey', x: 7, y: 8, width, height: 60, wrayt }], edges: [] })).items[0];
  const wide = old(56391, { size: 21.91 }); assert.deepEqual([wide.x, wide.y, wide.size, wide.wrap], [7, 8, 21.91, undefined]); assert(wide.w < 56391 / 5); // nothing breaks there, and the pictures of all canvases get a sensible width too
  assert.equal(old(250).wrap, 250); assert.equal(old(250, { auto: true }).wrap, undefined); assert.equal(old(90, { wrap: 300 }).wrap, 300);
  assert.equal(old(250, { size: 'x', wrap: -4, auto: true }).size, 1);
});

test('several things made bigger together: words and note windows scale with their text, where lines break stays', () => {
  const its = [text('a', 0, 0, 'hi', { wrap: 300 }), { id: 'n', kind: 'note', note: 'N', x: 100, y: 0, w: 100, h: 100, fit: true }, box('s', 0, 100)], m = M.fitInto(its, [0, 0, 200, 200], [0, 0, 500, 500]);
  assert.deepEqual(m.get('a'), { x: 0, y: 0, w: 200, h: 75, size: 2.5 }); assert.deepEqual(m.get('n'), { x: 250, y: 0, w: 250, h: 250, size: 2.5 }); assert.equal(m.get('s').size, undefined);
});

test('a box is as big as its words, a note window as high as its note, a shape at least', () => {
  const t = text('a', 10, 20, 'hi', { w: 56391, h: 30, size: 20 });
  assert.deepEqual(M.hug(t, [50, 29]), { w: 1000, h: 580 }); assert.equal(M.hug({ ...t, w: 1000, h: 580 }, [50, 29]), null);
  assert.deepEqual(M.hug(t, [50, 29], { x: 2000, y: 1000 }), { w: 1000, h: 580, x: 1000, y: 420 }); // (pulled at the top left corner)
  const n = { id: 'n', kind: 'note', note: 'N', x: 0, y: 0, w: 840, h: 200, size: 2 };
  assert.equal(M.hug(n, [0, 300]), null); assert.deepEqual(M.hug({ ...n, fit: true }, [0, 300]), { h: 600 }); assert.deepEqual(M.hug({ ...n, fit: true }, [0, 3000]), { h: 1440 });
  const s = box('s', 0, 0); assert.equal(M.hug(s, [0, 40]), null); assert.deepEqual(M.hug(s, [0, 70], { y: 50 }), { w: s.w, h: 70, y: -20 });
  assert.deepEqual(M.hug(s, [s.w + 30, 10]), { w: s.w + 30, h: s.h }); // a long word makes a shape wider, never smaller
});

test('an empty file is an empty canvas; a broken one throws instead of looking empty', () => {
  assert.deepEqual(M.parse(''), M.empty());
  assert.throws(() => M.parse('{"nodes": ['));
});

test('renaming a note renames its windows and the links to it, and leaves other canvases alone', () => {
  const t = M.serialize({ items: [{ id: 'n', kind: 'note', x: 0, y: 0, w: 1, h: 1, note: 'Old' }, text('t', 0, 0, 'see [[Old]] and [[Older]]')], edges: [] });
  const d = M.parse(M.renameNote(t, 'Old', 'New', /\[\[Old(?=[\]|#])/gi));
  assert.equal(d.items[0].note, 'New'); assert.equal(d.items[1].md, 'see [[New]] and [[Older]]');
  assert.equal(M.renameNote(t, 'Nope', 'X', /\[\[Nope(?=[\]|#])/gi), t);
});

test('a frame carries what is in it, also frames in frames, but not what only touches it', () => {
  const doc = { items: [{ ...box('f', 0, 0, 400, 400), kind: 'frame' }, { ...box('g', 50, 50, 200, 200), kind: 'frame' }, text('in', 60, 60), text('edge', 380, 10), text('out', 900, 0)], edges: [{ id: 'l', from: { x: 10, y: 10 }, to: { x: 20, y: 20 } }, { id: 'm', from: { x: 10, y: 10 }, to: { x: 999, y: 20 } }] };
  assert.deepEqual([...M.withContents(doc, S('f'))].sort(), ['f', 'g', 'in', 'l']);
  assert.deepEqual([...M.withContents(doc, S('g'))].sort(), ['g', 'in']);
  const moved = M.move(doc, M.withContents(doc, S('f')), 10, 5);
  assert.deepEqual([moved.items[2].x, moved.items[4].x, moved.edges[0].from.x, moved.edges[1].from.x], [70, 900, 20, 10]);
});

test('clicking picks the top item; ink only near its lines, frames only at their border', () => {
  const ring = { ...M.inkItem([{ w: 2, pts: [[0, 0], [200, 0], [200, 200], [0, 200], [0, 0]] }], 'ring') };
  const doc = { items: [{ ...box('f', -50, -50, 400, 400), kind: 'frame' }, box('a', 80, 80), box('b', 100, 90), ring], edges: [] };
  assert.equal(M.itemAt(doc, 120, 100), 'b'); assert.equal(M.itemAt(doc, 85, 85), 'a'); assert.equal(M.itemAt(doc, 20, 20), null);
  assert.equal(M.itemAt(doc, 3, 100), 'ring'); assert.equal(M.itemAt(doc, 20, 20, { sel: S('ring') }), 'ring');
  assert.equal(M.frameEdgeAt(doc, -48, 100), 'f'); assert.equal(M.frameEdgeAt(doc, 20, 20), null);
});

test('deleting an item takes its arrows along; copies get their own ids and arrows', () => {
  const doc = { items: [box('a', 0, 0), box('b', 200, 0), box('c', 400, 0)], edges: [{ id: 'e', from: { id: 'a' }, to: { id: 'b' } }, { id: 'g', from: { id: 'b' }, to: { id: 'c' } }] };
  assert.deepEqual(M.remove(doc, S('c')).edges.map((e) => e.id), ['e']);
  const part = M.clone(M.pick(doc, S('a', 'b')), 10, 10);
  assert.equal(part.edges.length, 1); assert.equal(part.edges[0].from.id, part.items[0].id); assert.notEqual(part.items[0].id, 'a'); assert.equal(part.items[1].x, 210);
});

test('resizing: free, keeping its shape, and never inside out', () => {
  assert.deepEqual(M.resize([0, 0, 100, 50], 'se', 20, 10), [0, 0, 120, 60]);
  assert.deepEqual(M.resize([0, 0, 100, 50], 'nw', -100, 0, { ratio: true }), [-100, -50, 100, 50]);
  assert.deepEqual(M.resize([0, 0, 100, 50], 'w', 500, 0), [80, 0, 100, 50]);
  const [x0, y0, x1, y1] = M.resize([0, 0, 100, 50], 'se', -900, -900, { ratio: true, minW: 20, minH: 20 });
  assert.ok(x1 - x0 >= 20 && y1 - y0 >= 20 && Math.abs((x1 - x0) / (y1 - y0) - 2) < 1e-9);
  assert.deepEqual(M.resize([0, 0, 100, 50], 'nw', -900, 0, { ratio: true, most: 3 }), [-200, -100, 100, 50]);
});

test('snapping pulls to the nearest edge or middle, and only when close', () => {
  const s = M.snapMove([103, 200, 153, 250], [[100, 0, 200, 50]], 6);
  assert.equal(s.dx, -3); assert.equal(s.dy, 0); assert.ok(s.guides.some((g) => g.axis === 'x' && g.at === 100 && g.from === 0 && g.to === 250));
  assert.deepEqual(M.snapMove([120, 200, 137, 250], [[100, 0, 200, 50]], 2), { dx: 0, dy: 0, guides: [] });
});

test('align and spread', () => {
  const a = [box('a', 0, 0, 100, 50), box('b', 130, 30, 50, 50), box('c', 400, 90, 100, 50)];
  assert.deepEqual([...M.align(a, 'right').values()].map((v) => v.x), [400, 450, 400]);
  assert.deepEqual([...M.spread(a, 'x')].map(([, v]) => v.x), [0, 225, 400]);
});

test('an arrow leaves from the sides that face each other and stops short of both', () => {
  const a = box('a', 0, 0), b = box('b', 300, 10), r = M.route({ curve: true, head: 'end', line: 1.5 }, a, b);
  assert.deepEqual([r.a[0], r.b[0]], [107, 293]); assert.ok(r.heads[1] && !r.heads[0]);
  assert.deepEqual(M.sidesOf(a, box('c', 0, 400)), ['bottom', 'top']);
  const round = M.route({ head: 'end' }, a, box('c', 300, 0, 100, 50, { shape: 'ellipse' }));
  assert.deepEqual([round.a, round.b], [[107, 25], [293, 25]]);
  for (const c of [true, false]) assert.ok(!/NaN|Infinity/.test(M.route({ curve: c, head: 'both' }, a, { ...a, id: 'same' }).d));
  assert.deepEqual(M.route({ head: 'none' }, { x: 0, y: 0 }, { x: 10, y: 0 }).b, [10, 0]);
});

test('the eraser takes whole strokes and removes a drawing with none left', () => {
  const doc = { items: [M.inkItem([{ w: 2, pts: [[0, 0], [50, 0]] }, { w: 2, pts: [[0, 40], [50, 40]] }], 'k')], edges: [] };
  const one = M.eraseAt(doc, 25, 1, 5);
  assert.equal(one.items[0].strokes.length, 1);
  assert.deepEqual(M.inkStrokes(one.items[0])[0].pts.map((p) => p.map(Math.round)), [[0, 40], [50, 40]]);
  assert.equal(M.eraseAt(one, 25, 40, 5).items.length, 0);
  assert.equal(M.eraseAt(doc, 25, 20, 5), doc);
});
