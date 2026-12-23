// The wrayt editor, in one place: the writing page uses one, and every text block and note window on a
// canvas is another one with exactly the same features.
import { Editor, Extension } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import Placeholder from '@tiptap/extension-placeholder';
import TextStyle from '@tiptap/extension-text-style';
import FontFamily from '@tiptap/extension-font-family';
import { Markdown } from 'tiptap-markdown';
import { safeSerializer } from './markdown.js';
import { Plugin, PluginKey, EditorState } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { isolateLine } from './lines.js';
import { createImageExtension, insertImageFiles, handleImagePaste, handleImageCopy, handleImageDrop } from './image.js';
import { Highlight, Fold, tableExtensions, TableInk, BlockSelectAll } from './blocks.js';
import { IndentParagraph, WordKeys, WordBackspace } from './keys.js';
import { ClickToWrite } from './clicks.js';

/* ---------- [[links]] ---------- */
const LINK_RE = /\[\[([^\]\n]+)\]\]/g;
// [[ ]] only show when you move into a link with the keyboard; clicking one keeps the clean glowing look
let viaKeys = false;
addEventListener('keydown', (e) => { if (!['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) viaKeys = true; }, true);
addEventListener('mousedown', () => { viaKeys = false; }, true);

const WikiLinks = Extension.create({
  name: 'wikiLinks',
  addOptions: () => ({ noteExists: () => true }),
  addProseMirrorPlugins() {
    const { noteExists } = this.options, editor = this.editor;
    return [new Plugin({
      props: {
        decorations(state) {
          const decos = [];
          const { from: sFrom, to: sTo } = state.selection;
          state.doc.descendants((node, pos) => {
            if (!node.isText) return;
            for (const m of node.text.matchAll(LINK_RE)) {
              const full = m[1].split('|')[0].trim(), name = noteExists(full) ? full : full.split('#')[0].trim();
              const a = pos + m.index, b = a + m[0].length;
              // brackets hide unless the cursor was moved into the link with the keyboard
              const br = 'wl-br' + (viaKeys && editor.isEditable && sFrom <= b && sTo >= a ? ' editing' : '');
              decos.push(Decoration.inline(a, a + 2, { class: br }));
              decos.push(Decoration.inline(a + 2, b - 2, {
                class: 'wikilink' + (noteExists(name) ? '' : ' missing'), 'data-name': name,
              }));
              decos.push(Decoration.inline(b - 2, b, { class: br }));
            }
          });
          return DecorationSet.create(state.doc, decos);
        },
      },
    })];
  },
});

/* ---------- the font you're writing in ---------- */
// A font on an empty line lives only in the cursor, and turning that line into a heading (Ctrl+Shift+1, /h1, "# ")
// threw it away, so the heading came out in the default font. Whenever an edit leaves the cursor on an
// empty line, it keeps the font it had just before.
const fontMark = (state) => (state.storedMarks || state.selection.$from.marks())
  .find((m) => m.type.name === 'textStyle' && m.attrs.fontFamily);
const KeepFont = Extension.create({
  name: 'keepFont',
  addProseMirrorPlugins() {
    return [new Plugin({
      appendTransaction(trs, before, now) {
        if (!trs.some((t) => t.docChanged)) return null;
        // a font picked on purpose, or a different note being loaded: leave it
        if (trs.some((t) => t.storedMarksSet || t.getMeta('preventUpdate') !== undefined)) return null;
        const { selection, storedMarks } = now, { $from } = selection;
        if (!selection.empty || storedMarks || !$from.parent.isTextblock || $from.parent.content.size || $from.parent.type.spec.code) return null;
        const mark = fontMark(before);
        return mark ? now.tr.addStoredMark(mark) : null;
      },
    })];
  },
});

// Ctrl+F live preview (see fonts.js): shows a font without touching the note
export const fontPreviewKey = new PluginKey('fontPreview');
const FontPreview = Extension.create({
  name: 'fontPreview',
  addProseMirrorPlugins() {
    return [new Plugin({
      key: fontPreviewKey,
      state: {
        init: () => DecorationSet.empty,
        apply: (tr, set) => (tr.getMeta(fontPreviewKey) !== undefined ? tr.getMeta(fontPreviewKey) : set.map(tr.mapping, tr.doc)),
      },
      props: { decorations: (st) => fontPreviewKey.getState(st) },
    })];
  },
});

const Shortcuts = Extension.create({
  name: 'simplShortcuts',
  addKeyboardShortcuts() {
    const h = (level) => () => { isolateLine(this.editor); return this.editor.chain().focus().toggleHeading({ level }).run(); };
    return {
      'Mod-Shift-1': h(1), 'Mod-Shift-2': h(2), 'Mod-Shift-3': h(3),
      'Mod-Shift-0': () => { isolateLine(this.editor); return this.editor.chain().focus().setParagraph().run(); },
      // Shift+Enter in a heading starts a new normal line instead of a line break inside the heading
      'Shift-Enter': () => (this.editor.isActive('heading') ? this.editor.commands.splitBlock() || true : false),
    };
  },
});

// key(e): popups get the first look at a key · reveal(view): scroll the cursor into view your own way
export function buildEditor({ element, api, flash, noteExists, placeholder = 'Start writing…', editable = true, sketcher, key, reveal, onUpdate, onSelection }) {
  const editor = new Editor({
    element,
    editable,
    extensions: [
      StarterKit.configure({ paragraph: false }), IndentParagraph,
      Placeholder.configure({ placeholder }),
      Markdown.configure({ html: true, linkify: false, breaks: false }),
      TextStyle, FontFamily, createImageExtension(api, { flash, sketcher }),
      Highlight, Fold, BlockSelectAll, ...tableExtensions, TableInk,
      WikiLinks.configure({ noteExists }), KeepFont, FontPreview, Shortcuts, WordKeys, WordBackspace, ClickToWrite,
    ],
    editorProps: {
      handleKeyDown: (_, e) => !!key?.(e),
      ...(reveal ? { handleScrollToSelection: reveal } : {}),
      handlePaste: (_, e) => handleImagePaste(editor, api, e, flash),
      handleDrop: (view, e, slice, moved) => {
        if (handleImageDrop(view, e, slice, moved)) return true;
        const files = e.dataTransfer?.files;
        if (!files?.length || ![...files].some((f) => f.type.startsWith('image/'))) return false;
        e.preventDefault();
        const at = view.posAtCoords({ left: e.clientX, top: e.clientY });
        insertImageFiles(editor, api, files, at ? at.pos : null).catch(() => flash('Couldn’t add that image'));
        return true;
      },
      handleDOMEvents: { copy: (_, e) => handleImageCopy(editor, api, e) },
    },
    onUpdate: () => onUpdate?.(editor),
    onSelectionUpdate: () => onSelection?.(editor),
  });
  safeSerializer(editor);
  return editor;
}

export const markdownOf = (editor) =>
  editor.storage.markdown.getMarkdown().replace(/\\\[\\\[/g, '[[').replace(/\\\]\\\]/g, ']]').replace(/\\\[/g, '[').replace(/\\\]/g, ']');

// put a note's text into an editor, as a fresh start (without this, Ctrl+Z right after opening a note
// brought the previous note's text back into it)
export function loadText(editor, text) {
  editor.commands.setContent(text);
  const { state, view } = editor;
  view.updateState(EditorState.create({ doc: state.doc, plugins: state.plugins }));
}
