// Tab, Shift+Tab and Backspace that behave like Word / Google Docs.
import { Extension, getHTMLFromFragment } from '@tiptap/core';
import Paragraph from '@tiptap/extension-paragraph';
import { Fragment } from '@tiptap/pm/model';
import { TextSelection } from '@tiptap/pm/state';
import { defaultMarkdownSerializer } from '@tiptap/pm/markdown';

const MAX_INDENT = 8;

// A paragraph can be indented (Tab at the start of a line). Saved as <p data-indent="n"> so it
// survives the markdown file; a normal paragraph stays plain markdown.
export const IndentParagraph = Paragraph.extend({
  addAttributes() {
    return {
      indent: {
        default: 0,
        parseHTML: (el) => Math.min(MAX_INDENT, Math.max(0, parseInt(el.getAttribute('data-indent'), 10) || 0)),
        renderHTML: (a) => (a.indent ? { 'data-indent': a.indent } : {}),
      },
    };
  },
  addStorage() {
    return {
      markdown: {
        serialize(state, node, parent, index) {
          // an empty line between other lines is kept as <p></p> (plain markdown would merge the blank
          // lines away, and drawings made in that space would end up on top of the text below)
          if (!node.childCount && !node.attrs.indent && parent?.type.name === 'doc') {
            let later = false;
            for (let i = index + 1; i < parent.childCount; i++) if (parent.child(i).childCount || parent.child(i).isAtom) { later = true; break; }
            if (later) { state.write('<p></p>'); state.closeBlock(node); }
            return;
          }
          if (!node.attrs.indent) return defaultMarkdownSerializer.nodes.paragraph(state, node, parent, index);
          state.write(getHTMLFromFragment(Fragment.from(node), node.type.schema).replace(/\n/g, ' '));
          state.closeBlock(node);
        },
        parse: {},
      },
    };
  },
});

const inList = (editor) => editor.isActive('listItem') || editor.isActive('taskItem');
const itemType = (editor) => (editor.isActive('taskItem') ? 'taskItem' : 'listItem');

// change the indent of every paragraph the selection touches
function shiftIndent(editor, by) {
  const { state, view } = editor;
  const { from, to } = state.selection;
  let tr = state.tr, changed = false;
  state.doc.nodesBetween(from, to, (node, pos, parent) => {
    if (node.type.name !== 'paragraph' || parent.type.name === 'listItem' || parent.type.name === 'taskItem') return;
    const next = Math.min(MAX_INDENT, Math.max(0, (node.attrs.indent || 0) + by));
    if (next !== node.attrs.indent) { tr = tr.setNodeMarkup(pos, null, { ...node.attrs, indent: next }); changed = true; }
  });
  if (changed) view.dispatch(tr);
  return true;
}

export const WordKeys = Extension.create({
  name: 'wordKeys',
  // after the list/table handlers: they get Tab first (nest a bullet, next cell); whatever they
  // leave lands here instead of the browser moving focus to the next button on the page
  priority: 50,
  addKeyboardShortcuts() {
    const ed = this.editor;
    return {
      Tab: () => {
        if (ed.isActive('table')) return ed.commands.goToNextCell() || ed.commands.addRowAfter() || true;
        if (ed.isActive('codeBlock')) { ed.view.dispatch(ed.state.tr.insertText('  ')); return true; }
        if (inList(ed)) { ed.commands.sinkListItem(itemType(ed)); return true; } // first bullet can't nest: stay put
        const { selection } = ed.state;
        const atStart = selection.empty && selection.$from.parentOffset === 0;
        if (!selection.empty || atStart) return shiftIndent(ed, 1);
        ed.view.dispatch(ed.state.tr.insertText('\t'));
        return true;
      },
      'Shift-Tab': () => {
        if (ed.isActive('table')) return ed.commands.goToPreviousCell() || true;
        if (inList(ed)) { ed.commands.liftListItem(itemType(ed)); return true; }
        return shiftIndent(ed, -1);
      },
    };
  },
});

export const WordBackspace = Extension.create({
  name: 'wordBackspace',
  priority: 1000, // before the built-in Backspace, which would merge a sub-point into the line above
  addKeyboardShortcuts() {
    const ed = this.editor;
    return {
      // Backspace at the very start of a line, step by step like Google Docs:
      // a sub-point moves out one level, a top bullet loses its bullet, an indented line un-indents,
      // and only then does the line join the one above
      Backspace: () => {
        const { selection } = ed.state;
        if (!selection.empty || selection.$from.parentOffset !== 0) return false;
        const $f = selection.$from;
        const parent = $f.node($f.depth - 1);
        if (parent && (parent.type.name === 'listItem' || parent.type.name === 'taskItem') && $f.index($f.depth - 1) === 0) {
          return ed.commands.liftListItem(parent.type.name);
        }
        if ($f.parent.type.name === 'paragraph' && $f.parent.attrs.indent) return shiftIndent(ed, -1);
        // a plain line right under a list joins the end of the last bullet (instead of becoming a bullet again)
        const prev = $f.depth >= 1 ? ed.state.doc.resolve($f.before()).nodeBefore : null;
        if (prev && /^(bulletList|orderedList|taskList)$/.test(prev.type.name)) {
          const end = TextSelection.findFrom(ed.state.doc.resolve($f.before()), -1, true);
          if (end) {
            const tr = ed.state.tr.delete(end.from, $f.pos);
            ed.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, end.from)).scrollIntoView());
            return true;
          }
        }
        return false;
      },
    };
  },
});
