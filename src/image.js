// Images: pasted/dropped files go to vault/attachments/, shown with resize handles.
// Saved in the .md as <img src="attachments/x.png" width="420" height="300" data-float="left">.
// float: null = centred on its own line, 'left' / 'right' = text flows beside it.
// Several images floated the same way sit next to each other in a row.
import Image from '@tiptap/extension-image';
import { NodeSelection } from '@tiptap/pm/state';

const MIN = 60;
const isLocal = (src) => !/^(https?:|data:|blob:)/.test(src || '');

export function createImageExtension(api, { flash } = {}) {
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
      return {
        ...this.parent?.(), width: num('width'), height: num('height'),
        float: {
          default: null,
          parseHTML: (el) => (['left', 'right'].includes(el.getAttribute('data-float')) ? el.getAttribute('data-float') : null),
          renderHTML: (a) => (a.float ? { 'data-float': a.float } : {}),
        },
      };
    },

    addStorage() {
      return {
        markdown: {
          serialize(state, node) {
            const { src, alt, width, height, float } = node.attrs;
            const q = (s) => String(s).replace(/"/g, '&quot;');
            state.write(`<img src="${q(src)}"${alt ? ` alt="${q(alt)}"` : ''}${width ? ` width="${width}"` : ''}${height ? ` height="${height}"` : ''}${float ? ` data-float="${float}"` : ''}>`);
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
        // small glass toolbar: place left / centre / right, copy
        const tools = document.createElement('div');
        tools.className = 'img-tools glass';
        tools.innerHTML = `<button data-place="left" title="Left, text beside">⇤</button><button data-place="" title="Centre">▣</button><button data-place="right" title="Right, text beside">⇥</button><span></span><button data-copy title="Copy image">⧉</button>`;
        box.append(tools);
        wrap.append(box);

        const set = (patch) => {
          const pos = getPos();
          if (typeof pos === 'number') editor.view.dispatch(editor.view.state.tr.setNodeMarkup(pos, undefined, { ...attrs, ...patch }));
        };
        function paint() {
          img.src = isLocal(attrs.src) ? api.imageUrl(attrs.src) : attrs.src;
          img.alt = attrs.alt || '';
          box.style.width = attrs.width ? attrs.width + 'px' : '';
          img.style.height = attrs.height ? attrs.height + 'px' : '';
          wrap.classList.toggle('float-left', attrs.float === 'left');
          wrap.classList.toggle('float-right', attrs.float === 'right');
          tools.querySelectorAll('[data-place]').forEach((b) => b.classList.toggle('on', (b.dataset.place || null) === attrs.float));
        }
        paint();

        tools.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); });
        tools.addEventListener('click', async (e) => {
          const b = e.target.closest('button'); if (!b) return;
          if ('copy' in b.dataset) {
            const ok = isLocal(attrs.src) && (await api.copyImage(attrs.src).catch(() => false));
            flash?.(ok ? 'Image copied' : 'Couldn’t copy this image');
            return;
          }
          const place = b.dataset.place || null;
          // a floated image starts at half the page so text has room beside it
          const half = Math.round(editor.view.dom.clientWidth * 0.48);
          set({ float: place, width: place && !attrs.width ? half : attrs.width });
        });

        box.addEventListener('pointerdown', (e) => {
          const h = e.target.dataset?.h;
          if (!h || !editor.isEditable) return;
          e.preventDefault(); e.stopPropagation();
          const startX = e.clientX, startY = e.clientY;
          const w0 = img.offsetWidth, h0 = img.offsetHeight, ratio = h0 / w0;
          const maxW = editor.view.dom.clientWidth;
          const k = attrs.float ? 1 : 2; // centred → both sides grow
          let w = w0, hh = attrs.height ? h0 : null;
          box.classList.add('resizing');
          const move = (ev) => {
            const dx = (ev.clientX - startX) * (h === 'sw' || h === 'w' ? -1 : 1) * k;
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
            set({ width: Math.round(w), height: hh ? Math.round(hh) : null });
          };
          addEventListener('pointermove', move); addEventListener('pointerup', up);
        });

        // double-click resets to natural size
        img.addEventListener('dblclick', () => set({ width: null, height: null }));

        return {
          dom: wrap,
          update(n) {
            if (n.type !== node.type) return false;
            attrs = n.attrs; paint(); return true;
          },
          selectNode() { wrap.classList.add('selected'); },
          deselectNode() { wrap.classList.remove('selected'); },
          stopEvent: (e) => !!e.target.dataset?.h || !!e.target.closest?.('.img-tools'),
          ignoreMutation: () => true,
        };
      };
    },
  });
}

// files (pasted or dropped) → saved in the vault → inserted
export async function insertImageFiles(editor, api, files, pos) {
  const imgs = [...files].filter((f) => f.type.startsWith('image/'));
  if (!imgs.length) return false;
  for (const f of imgs) insertSaved(editor, await api.saveImage(new Uint8Array(await f.arrayBuffer()), f.type), pos);
  return true;
}
function insertSaved(editor, rel, pos) {
  if (!rel) return;
  const node = editor.schema.nodes.image.create({ src: rel });
  const tr = pos != null ? editor.state.tr.insert(pos, node) : editor.state.tr.replaceSelectionWith(node);
  editor.view.dispatch(tr.scrollIntoView());
}

// Paste. Returns true when it took care of the paste.
export function handleImagePaste(editor, api, e, flash) {
  const dt = e.clipboardData; if (!dt) return false;
  const files = [...dt.files].filter((f) => f.type.startsWith('image/'));
  if (files.length) { insertImageFiles(editor, api, files).catch(() => flash('Couldn’t paste that image')); return true; }
  const text = dt.getData('text/plain'), html = dt.getData('text/html');
  const src = (html.match(/<img[^>]+src=["']([^"']+)["']/i) || [])[1];
  // nothing to paste as text → the image lives on the Windows clipboard (or it's a picture from a web page)
  if (!text.trim() && (src || !html.trim())) {
    (async () => {
      let rel = await api.readClipImage().catch(() => null);
      if (!rel && src) rel = await imageFromSrc(api, src).catch(() => null);
      if (rel) insertSaved(editor, rel); else flash('Nothing to paste');
    })();
    return true;
  }
  return false; // normal paste; any web images in it get saved into the vault right after
}

async function imageFromSrc(api, src) {
  if (/^data:image\//i.test(src)) {
    const [head, b64] = src.split(',');
    const mime = head.slice(5).split(';')[0];
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    return api.saveImage(bytes, mime);
  }
  if (/^https?:/i.test(src)) return api.fetchImage(src);
  return null;
}

// images pasted from the web point at the internet (and are blocked here) → keep a copy in the vault instead
const fetching = new Set();
export function localizeImages(editor, api) {
  editor.state.doc.descendants((node) => {
    if (node.type.name !== 'image') return;
    const src = node.attrs.src;
    if (!src || isLocal(src) || /^blob:/.test(src) || fetching.has(src)) return;
    fetching.add(src);
    imageFromSrc(api, src).then((rel) => {
      if (!rel) return;
      const tr = editor.state.tr;
      editor.state.doc.descendants((n, pos) => { if (n.type.name === 'image' && n.attrs.src === src) tr.setNodeMarkup(pos, undefined, { ...n.attrs, src: rel }); });
      if (tr.docChanged) editor.view.dispatch(tr);
    }).catch(() => {}).finally(() => fetching.delete(src));
  });
}

// Copy a selected image → a real picture on the clipboard
export function handleImageCopy(editor, api, e) {
  const sel = editor.state.selection;
  if (!(sel instanceof NodeSelection) || sel.node.type.name !== 'image' || !isLocal(sel.node.attrs.src) || !api.copyImage) return false;
  e.preventDefault();
  api.copyImage(sel.node.attrs.src);
  return true;
}

// Drag an image onto the left/right half of another image → they sit side by side in a row
export function handleImageDrop(view, e, slice, moved) {
  if (!moved || slice.content.childCount !== 1 || slice.content.firstChild.type.name !== 'image') return false;
  const target = e.target.closest?.('.img-wrap');
  const sel = view.state.selection;
  if (!target || !(sel instanceof NodeSelection) || view.nodeDOM(sel.from) === target) return false;
  let tpos = -1;
  view.state.doc.descendants((n, pos) => { if (tpos < 0 && n.type.name === 'image' && view.nodeDOM(pos) === target) tpos = pos; });
  const tnode = tpos >= 0 ? view.state.doc.nodeAt(tpos) : null;
  if (!tnode) return false;
  const r = target.getBoundingClientRect();
  const before = e.clientX < r.left + r.width / 2;
  const half = Math.round(view.dom.clientWidth * 0.48);
  const dragged = sel.node;
  let tr = view.state.tr.delete(sel.from, sel.to);
  const at = tr.mapping.map(tpos);
  const fl = tnode.attrs.float || 'left';
  tr = tr.setNodeMarkup(at, undefined, { ...tnode.attrs, float: fl, width: tnode.attrs.width || half });
  const ins = before ? at : at + tnode.nodeSize;
  tr = tr.insert(ins, dragged.type.create({ ...dragged.attrs, float: fl, width: dragged.attrs.width || half }));
  view.dispatch(tr);
  e.preventDefault();
  return true;
}
