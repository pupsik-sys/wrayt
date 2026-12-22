// Notes as Markdown text.
// tiptap-markdown tidies the spaces around **bold**, *italic* and ~~strike~~ itself, but prosemirror-markdown (1.14+)
// already does, and writes a line only once it's complete. The older tidying then cut at the wrong place: in a list,
// heading, quote or table, a line ending in bold lost its first letters every time it was saved. So: only the newer one.
import { MarkdownSerializerState } from '@tiptap/pm/markdown';

export function toMarkdown(nodes, marks, doc, options = {}) {
  const state = new MarkdownSerializerState(nodes, marks, options);
  state.inTable = false; // (the table and line break extensions use this)
  state.renderContent(doc);
  return state.out;
}

export function safeSerializer(editor) {
  const s = editor.storage.markdown.serializer;
  s.serialize = (doc) => toMarkdown(s.nodes, s.marks, doc, { hardBreakNodeName: 'hardBreak' });
}
