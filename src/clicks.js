// Click under a picture (or a table, a block, a divider) and you get a line to write on.
// Before, a click in the gap after a picture had nowhere to go, so you had to fiddle around to start typing.
import { Extension } from '@tiptap/core';
import { Plugin, TextSelection } from '@tiptap/pm/state';

const isFloat = (n) => n?.type.name === 'image' && n.attrs.float;

function topBlocks(view) {
  const out = [];
  view.state.doc.forEach((node, offset) => {
    const dom = view.nodeDOM(offset);
    if (dom?.getBoundingClientRect) out.push({ node, offset, rect: dom.getBoundingClientRect() });
  });
  return out;
}

// put the cursor on the line after block i, making an empty line there if needed
function lineAfter(view, blocks, i) {
  let j = i;
  while (isFloat(blocks[j]?.node) && isFloat(blocks[j + 1]?.node)) j++; // a row of pictures counts as one
  const { node, offset } = blocks[j];
  const at = offset + node.nodeSize;
  const next = view.state.doc.childAfter(at).node;
  let tr = view.state.tr;
  if (next && next.isTextblock) {
    tr = tr.setSelection(TextSelection.create(tr.doc, at + 1));
  } else {
    tr = tr.insert(at, view.state.schema.nodes.paragraph.create());
    tr = tr.setSelection(TextSelection.create(tr.doc, at + 1));
  }
  view.dispatch(tr.scrollIntoView());
  view.focus();
  return true;
}

function clickInGap(view, e) {
  const blocks = topBlocks(view);
  if (!blocks.length) return false;
  const y = e.clientY;
  let i = -1;
  blocks.forEach((b, k) => { if (b.rect.top <= y) i = k; });
  if (i < 0) return false;
  const b = blocks[i];
  if (b.node.isTextblock) return false; // ordinary text: the editor places the cursor itself
  // under the thing, or beside a picture floated to one side with nothing written next to it
  const beside = isFloat(b.node) && y <= b.rect.bottom && (b.node.attrs.float === 'left' ? e.clientX > b.rect.right : e.clientX < b.rect.left);
  if (y > b.rect.bottom || beside) return lineAfter(view, blocks, i);
  return false;
}

export const ClickToWrite = Extension.create({
  name: 'clickToWrite',
  addProseMirrorPlugins() {
    return [new Plugin({
      props: {
        handleDOMEvents: {
          mousedown(view, e) {
            if (e.button !== 0 || e.target !== view.dom) return false; // only clicks on empty editor space
            if (clickInGap(view, e)) { e.preventDefault(); return true; }
            return false;
          },
        },
      },
      view(view) {
        // below the end of the note (the empty page under the last line)
        const scroll = view.dom.closest('.scroll');
        const onDown = (e) => {
          if (e.button !== 0 || view.dom.contains(e.target) || !scroll.contains(e.target)) return;
          if (e.target.closest('textarea,input,button,.img-wrap,.fold-head,#tableInk,svg')) return;
          const r = view.dom.getBoundingClientRect();
          if (e.clientY < r.bottom) return; // only the empty page under the last line
          const blocks = topBlocks(view);
          const last = blocks[blocks.length - 1];
          e.preventDefault();
          if (last && !last.node.isTextblock) { lineAfter(view, blocks, blocks.length - 1); return; }
          const end = view.state.doc.content.size - 1;
          view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, Math.max(1, end))).scrollIntoView());
          view.focus();
        };
        scroll?.addEventListener('mousedown', onDown);
        return { destroy: () => scroll?.removeEventListener('mousedown', onDown) };
      },
    })];
  },
});
