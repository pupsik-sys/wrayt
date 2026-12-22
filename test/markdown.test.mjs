import { test } from 'node:test';
import assert from 'node:assert/strict';
import { schema, defaultMarkdownSerializer as d } from '@tiptap/pm/markdown';
import { toMarkdown } from '../src/markdown.js';

const n = (type, attrs, ...kids) => schema.node(type, attrs, kids);
const p = (...kids) => n('paragraph', null, ...kids);
const t = (text, ...marks) => schema.text(text, marks.map((m) => schema.mark(m)));
const md = (...blocks) => toMarkdown(d.nodes, d.marks, schema.node('doc', null, blocks), { hardBreakNodeName: 'hard_break' });

test('a line ending in bold or italic keeps all its letters', () => {
  assert.equal(md(n('bullet_list', { tight: true }, n('list_item', null, p(t('one'))), n('list_item', null, p(t('two '), t('bold', 'strong'))))), '* one\n* two **bold**');
  assert.equal(md(n('heading', { level: 2 }, t('some '), t('bold', 'strong'))), '## some **bold**');
  assert.equal(md(n('blockquote', null, p(t('some '), t('it', 'em')))), '> some *it*');
  assert.equal(md(p(t('first')), p(t('some '), t('bold', 'strong'))), 'first\n\nsome **bold**');
});
test('spaces go outside the stars', () => {
  assert.equal(md(n('blockquote', null, p(t('two'), t(' bold ', 'strong'), t('end')))), '> two **bold** end');
});
