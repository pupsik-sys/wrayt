import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sketchSvg, parseSketch, boundsOf, trim, scaleInk, touches, pathD } from '../src/ink.js';
import { parseOld, planOld } from '../src/oldink.js';

const stroke = (pts, w = 2) => ({ w, pts });

test('a drawing survives saving and loading', () => {
  const ink = { w: 200, h: 90, strokes: [stroke([[1, 2], [30.5, 40], [60, 12]]), stroke([[5, 5]])], texts: [{ x: 10, y: 20, text: 'a < b & "c"\nsecond line' }] };
  const back = parseSketch(sketchSvg(ink));
  assert.deepEqual(back, ink);
});

test('something that is not a drawing loads as nothing instead of crashing', () => {
  assert.equal(parseSketch(null), null);
  assert.equal(parseSketch('<svg></svg>'), null);
  assert.equal(parseSketch('hello'), null);
});

test('trimming moves the ink to the corner and keeps its shape', () => {
  const t = trim({ strokes: [stroke([[100, 50], [160, 90]])], texts: [] }, 6);
  assert.equal(t.x, 93); assert.equal(t.y, 43);          // 100 - 6 - half the pen
  assert.equal(t.w, 74); assert.equal(t.h, 54);
  assert.deepEqual(t.strokes[0].pts, [[7, 7], [67, 47]]);
  assert.equal(trim({ strokes: [], texts: [] }), null);
});

test('scaling scales the pen too', () => {
  assert.deepEqual(scaleInk({ strokes: [stroke([[10, 20]], 2)], texts: [{ x: 4, y: 6, text: 'x', size: 15 }] }, 2, 1, 1),
    { strokes: [stroke([[21, 41]], 4)], texts: [{ x: 9, y: 13, text: 'x', size: 30 }] });
});

test('the eraser hits a fast stroke between its points', () => {
  assert.equal(touches(stroke([[0, 0], [100, 0]]), 50, 5), true);
  assert.equal(touches(stroke([[0, 0], [100, 0]]), 50, 40), false);
});

test('bounds and paths of a single dot', () => {
  assert.deepEqual(boundsOf([stroke([[5, 6]], 2)], []), [4, 5, 6, 7]);
  assert.match(pathD([[5, 6]]), /^M5 6/);
});

/* ---- old drawings (before 0.5.9) ---- */
const oldPath = (o) => `<path stroke-width="2" d="M0 0"${o.dy ? ` transform="translate(0 ${o.dy})"` : ''} data-pts="${o.pts}"`
  + (o.a !== undefined ? ` data-a="${o.a}" data-top="${o.top}" data-k="${o.k}"` : '') + (o.g !== undefined ? ` data-g="${o.g}"` : '')
  + (o.gap !== undefined ? ` data-gap="${o.gap}"` : '') + (o.cov ? ` data-cov="${o.cov}"` : '') + '/>';
const oldSvg = (...p) => `<svg xmlns="x"><g>\n${p.map(oldPath).join('\n')}\n</g></svg>`;
// lines of a note: [key, top, bottom, empty?]
const note = (...l) => l.map(([key, top, bottom, empty], i) => ({ key: 'paragraph:' + key, top, bottom, empty: !!empty, pos: i * 10, end: i * 10 + 10, leaf: true }));

test('a drawing in empty space lands after its line and takes the blank lines it covered', () => {
  const lines = note(['one', 100, 130], ['', 140, 170, 1], ['', 180, 210, 1], ['two', 220, 250]);
  const plan = planOld(parseOld(oldSvg({ pts: '-100,145 -20,205', a: 1, top: 140, k: 'paragraph:', g: 0, gap: 16, cov: 2 })), lines);
  assert.equal(plan.length, 1);
  assert.equal(plan[0].after, 2);
  assert.deepEqual(plan[0].blanks, [1, 2]);
  assert.equal(Math.round(plan[0].x), 33);               // still where it was drawn: (322 - 100 - 7) / 644
});

test('a drawing over words lands below the last line it covers, and no words are removed', () => {
  const lines = note(['one', 100, 130], ['two', 140, 170], ['three', 180, 210]);
  const [p] = planOld(parseOld(oldSvg({ pts: '-100,110 -20,160', a: 0, top: 100, k: 'paragraph:one', g: 0, gap: 0, cov: 2 })), lines);
  assert.equal(p.after, 1);
  assert.deepEqual(p.blanks, []);
});

test('its line moved since it was drawn: the drawing follows the line, not the old place', () => {
  const lines = note(['new', 100, 130], ['new2', 140, 170], ['one', 180, 210], ['two', 220, 250]);
  const [p] = planOld(parseOld(oldSvg({ pts: '-100,125 -20,138', a: 0, top: 100, k: 'paragraph:one', g: 0, gap: 0, cov: 1 })), lines);
  assert.equal(p.after, 2);
});

test('parts drawn at the same height stay one drawing; separate ones stay separate, in order', () => {
  const lines = note(['one', 100, 130], ['two', 400, 430]);
  const plan = planOld(parseOld(oldSvg(
    { pts: '-200,140 -150,200', a: 0, top: 100, k: 'paragraph:one', g: 0, gap: 0, cov: 1 },
    { pts: '50,150 90,190', a: 0, top: 100, k: 'paragraph:one', g: 1, gap: 0, cov: 1 },
    { pts: '0,300 50,340', a: 0, top: 100, k: 'paragraph:one', g: 2, gap: 0, cov: 1 })), lines);
  assert.equal(plan.length, 2);
  assert.equal(plan[0].ink.strokes.length, 2);
  assert.equal(plan[1].ink.strokes.length, 1);
  assert.deepEqual(plan.map((p) => p.after), [0, 0]);
});

test('the oldest drawings have no line at all: they go by where they are on the page', () => {
  const lines = note(['one', 100, 130], ['two', 140, 170], ['three', 400, 430]);
  const [p] = planOld(parseOld(oldSvg({ pts: '-100,200 -20,260' })), lines);
  assert.equal(p.after, 1);
});

test('a drawing wider than the page shrinks to fit', () => {
  const [p] = planOld(parseOld(oldSvg({ pts: '-600,120 600,180', a: 0, top: 100, k: 'paragraph:one', g: 0, gap: 0, cov: 1 })), note(['one', 100, 130]));
  assert.equal(p.width, 644); assert.equal(p.x, 0);
  assert.ok(p.ink.w > 1200);
});

test('nothing is lost: every stroke and text field ends up in exactly one drawing', () => {
  const svg = `<svg xmlns="x"><g>${oldPath({ pts: '0,0 5,5', a: 9, top: 0, k: 'paragraph:gone', g: 3, cov: 1, gap: 2 })}${oldPath({ pts: '0,900 5,950' })}</g>`
    + '<text x="1" data-x="-50" data-y="300" data-text="hi&#10;you &amp; me" data-a="0" data-top="100" data-k="paragraph:one" data-cov="1"><tspan>hi</tspan></text></svg>';
  const plan = planOld(parseOld(svg), note(['one', 100, 130], ['two', 140, 170]));
  assert.equal(plan.reduce((n, p) => n + p.ink.strokes.length, 0), 2);
  assert.deepEqual(plan.flatMap((p) => p.ink.texts.map((t) => t.text)), ['hi\nyou & me']);
});

test('a line with > or quotes in it does not break its drawing', () => {
  const old = parseOld(oldSvg({ pts: '1,2 3,4', a: 0, top: 5, k: 'paragraph:a -> b &quot;c&quot;', g: 7, gap: 3, cov: 2 }));
  assert.equal(old.strokes[0].g, 7); assert.equal(old.strokes[0].k, 'paragraph:a -> b "c"'); assert.equal(old.strokes[0].cov, 2);
});

test('a blank line between two paragraphs under a drawing is yours and stays', () => {
  const lines = note(['one', 100, 130], ['', 140, 170, 1], ['two', 180, 210]);
  const [p] = planOld(parseOld(oldSvg({ pts: '-100,110 -20,200', a: 0, top: 100, k: 'paragraph:one', g: 0, gap: 0, cov: 3 })), lines);
  assert.equal(p.after, 2); assert.deepEqual(p.blanks, []);
});
