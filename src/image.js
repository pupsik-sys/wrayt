// Images: pasted/dropped files go to vault/attachments/, shown with resize handles.
// Saved in the .md as <img src="attachments/x.png" width="420" height="300">.
import Image from '@tiptap/extension-image';

const MIN = 60;

export function createImageExtension(api) {
  return Image.extend({
    inline: false,
    group: 'block',
    draggable: true,

    addAttributes() {
      const num = (name) => ({
        default: null,
        parseHTML: (el) => (el.getAttribute(name) ? parseInt(el.getAttribute(name), 10) || null : null),
        renderHTML: (a) => (a[name] ? { [name]: a[name] } : {}),
      });
      return { ...this.parent?.(), width: num('width'), height: num('height') };
    },

    addStorage() {
      return {
        markdown: {
          serialize(state, node) {
            const { src, alt, width, height } = node.attrs;
            const q = (s) => String(s).replace(/"/g, '&quot;');
            state.write(`<img src="${q(src)}"${alt ? ` alt="${q(alt)}"` : ''}${width ? ` width="${width}"` : ''}${height ? ` height="${height}"` : ''}>`);
            state.closeBlock(node);
          },
          parse: {},
        },
      };
    },

    addNodeView() {
      return ({ node, getPos, editor }) => {
        let attrs = node.attrs;
        const wrap = document.createElement('div');
        wrap.className = 'img-wrap';
        const box = document.createElement('div');
        box.className = 'img-box';
        const img = document.createElement('img');
        img.draggable = false;
        box.append(img);
        for (const h of ['e', 's', 'se', 'sw', 'w']) {
          const d = document.createElement('i');
          d.className = 'img-h img-h-' + h; d.dataset.h = h;
          box.append(d);
        }
        const size = document.createElement('span');
        size.className = 'img-size';
        box.append(size);
        wrap.append(box);

        function paint() {
          img.src = /^(https?:|data:|blob:)/.test(attrs.src) ? attrs.src : api.imageUrl(attrs.src);
          img.alt = attrs.alt || '';
          box.style.width = attrs.width ? attrs.width + 'px' : '';
          img.style.height = attrs.height ? attrs.height + 'px' : '';
        }
        paint();

        box.addEventListener('pointerdown', (e) => {
          const h = e.target.dataset?.h;
          if (!h || !editor.isEditable) return;
          e.preventDefault(); e.stopPropagation();
          const startX = e.clientX, startY = e.clientY;
          const w0 = img.offsetWidth, h0 = img.offsetHeight, ratio = h0 / w0;
          const maxW = wrap.clientWidth;
          let w = w0, hh = attrs.height ? h0 : null;
          box.classList.add('resizing');
          const move = (ev) => {
            const dx = (ev.clientX - startX) * (h === 'sw' || h === 'w' ? -1 : 1) * 2; // centred → both sides grow
            const dy = ev.clientY - startY;
            if (h === 'e' || h === 'w') { w = Math.max(MIN, Math.min(maxW, w0 + dx)); }
            else if (h === 's') { hh = Math.max(MIN, h0 + dy); w = w0; }
            else { w = Math.max(MIN, Math.min(maxW, w0 + dx)); hh = attrs.height ? Math.round(w * ratio) : null; }
            box.style.width = w + 'px';
            if (hh) img.style.height = hh + 'px';
            size.textContent = `${Math.round(w)} × ${Math.round(hh || img.offsetHeight)}`;
          };
          const up = () => {
            removeEventListener('pointermove', move); removeEventListener('pointerup', up);
            box.classList.remove('resizing');
            const pos = getPos();
            if (typeof pos === 'number') {
              editor.view.dispatch(editor.view.state.tr.setNodeMarkup(pos, undefined, {
                ...attrs, width: Math.round(w), height: hh ? Math.round(hh) : null,
              }));
            }
          };
          addEventListener('pointermove', move); addEventListener('pointerup', up);
        });

        // double-click resets to natural size
        img.addEventListener('dblclick', () => {
          const pos = getPos();
          if (typeof pos === 'number') editor.view.dispatch(editor.view.state.tr.setNodeMarkup(pos, undefined, { ...attrs, width: null, height: null }));
        });

        return {
          dom: wrap,
          update(n) {
            if (n.type !== node.type) return false;
            attrs = n.attrs; paint(); return true;
          },
          selectNode() { wrap.classList.add('selected'); },
          deselectNode() { wrap.classList.remove('selected'); },
          stopEvent: (e) => !!e.target.dataset?.h,
          ignoreMutation: () => true,
        };
      };
    },
  });
}

// pasted or dropped image files → saved in the vault → inserted
export async function insertImageFiles(editor, api, files, pos) {
  const imgs = [...files].filter((f) => f.type.startsWith('image/'));
  if (!imgs.length) return false;
  for (const f of imgs) {
    const rel = await api.saveImage(new Uint8Array(await f.arrayBuffer()), f.type);
    const node = editor.schema.nodes.image.create({ src: rel });
    const tr = pos != null ? editor.state.tr.insert(pos, node) : editor.state.tr.replaceSelectionWith(node);
    editor.view.dispatch(tr);
  }
  return true;
}
