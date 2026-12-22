// Images: pasted/dropped files go to vault/attachments/, shown with resize handles.
// Saved in the .md as <img src="attachments/x.png" width="420" height="300" data-float="left">.
// float: null = centred on its own line, 'left' / 'right' = text flows beside it.
// Several images floated the same way sit next to each other in a row.
// A drawing (Ctrl+D) is the same thing with data-ink: an SVG in attachments/ shown as live ink, that you can go on
// drawing on (double-click). data-x = how far from the left it stands (in %), where you drew it.
import Image from '@tiptap/extension-image';
import { NodeSelection } from '@tiptap/pm/state';
import { NS, inkBody, scaleInk } from './ink.js';
import { scaleOf } from './sketch.js';

const MIN = 60;
const isLocal = (src) => !/^(https?:|data:|blob:)/.test(src || '');

export function createImageExtension(api, { flash, sketcher } = {}) {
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
        // crop: "x y w h" as fractions of the picture (what's left after cropping)
        crop: {
          default: null,
          parseHTML: (el) => { const c = (el.getAttribute('data-crop') || '').trim().split(/\s+/).map(Number); return c.length === 4 && c.every((n) => n >= 0 && n <= 1) && c[2] > 0 && c[3] > 0 ? c.join(' ') : null; },
          renderHTML: (a) => (a.crop ? { 'data-crop': a.crop } : {}),
        },
        float: {
          default: null,
          parseHTML: (el) => (['left', 'right'].includes(el.getAttribute('data-float')) ? el.getAttribute('data-float') : null),
          renderHTML: (a) => (a.float ? { 'data-float': a.float } : {}),
        },
        ink: { default: false, parseHTML: (el) => el.hasAttribute('data-ink'), renderHTML: (a) => (a.ink ? { 'data-ink': '' } : {}) },
        x: {
          default: null,
          parseHTML: (el) => { const x = parseFloat(el.getAttribute('data-x')); return x >= 0 && x <= 100 ? x : null; },
          renderHTML: (a) => (a.x !== null ? { 'data-x': a.x } : {}),
        },
      };
    },

    addStorage() {
      return {
        markdown: {
          serialize(state, node) {
            const { src, alt, width, height, float, crop, ink, x } = node.attrs;
            if (ink && !src) return; // a drawing that's still being drawn
            const q = (s) => String(s).replace(/"/g, '&quot;');
            state.write(`<img src="${q(src)}"${alt ? ` alt="${q(alt)}"` : ''}${width ? ` width="${width}"` : ''}${height ? ` height="${height}"` : ''}${float ? ` data-float="${float}"` : ''}${crop ? ` data-crop="${crop}"` : ''}${ink ? ' data-ink=""' : ''}${x !== null && x !== undefined ? ` data-x="${x}"` : ''}>`);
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
        // the frame clips the picture (rounded corners, and cropping)
        const frame = document.createElement('div');
        frame.className = 'img-frame';
        const img = document.createElement('img');
        img.draggable = false;
        const isInk = !!node.attrs.ink;
        const pen = isInk ? document.createElementNS(NS, 'svg') : null;
        let art = null, shown = null; // the drawing on show, and the file it came from
        frame.append(pen || img);
        if (isInk) wrap.classList.add('ink');
        box.append(frame);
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
        tools.innerHTML = `<button data-place="left" title="Left, text beside">⇤</button><button data-place="" title="Centre">▣</button><button data-place="right" title="Right, text beside">⇥</button><span></span><button data-copy title="Copy as a picture">⧉</button>${isInk ? '<button data-draw title="Draw more (double-click)">✎</button>' : ''}`;
        box.append(tools);
        wrap.append(box);

        const set = (patch) => {
          const pos = getPos();
          if (typeof pos === 'number') editor.view.dispatch(editor.view.state.tr.setNodeMarkup(pos, undefined, { ...attrs, ...patch }));
        };
        const cropOf = (a) => (a.crop ? a.crop.split(' ').map(Number) : null);
        let cropping = null;

        const paintPlace = () => {
          wrap.classList.toggle('float-left', attrs.float === 'left');
          wrap.classList.toggle('float-right', attrs.float === 'right');
          const x = attrs.float ? null : attrs.x;
          wrap.classList.toggle('placed', x !== null);
          box.style.marginLeft = x !== null ? x + '%' : '';
          box.style.maxWidth = x !== null ? 100 - x + '%' : '';
          tools.querySelectorAll('[data-place]').forEach((b) => b.classList.toggle('on', (b.dataset.place || null) === attrs.float && x === null));
        };
        function paintInk() {
          const src = attrs.src;
          if (src && src !== shown) {
            const now = sketcher?.peek(src);
            if (now === undefined) { sketcher?.get(src).then(() => { if (attrs.src === src) paintInk(); }); return paintPlace(); }
            shown = src; art = now;
            wrap.classList.toggle('lost', !art);
            if (art) { pen.setAttribute('viewBox', `0 0 ${art.w} ${art.h}`); pen.innerHTML = inkBody(art); }
          }
          box.style.width = (attrs.width || art?.w || 200) + 'px';
          frame.style.aspectRatio = art ? `${art.w} / ${art.h}` : '3 / 1';
          paintPlace();
        }
        function paint() {
          if (isInk) return paintInk();
          if (cropping) return;
          const src = isLocal(attrs.src) ? api.imageUrl(attrs.src) : attrs.src;
          if (img.getAttribute('src') !== src) img.src = src;
          img.alt = attrs.alt || '';
          box.style.width = attrs.width ? attrs.width + 'px' : '';
          const c = cropOf(attrs), nw = img.naturalWidth, nh = img.naturalHeight;
          box.classList.toggle('cropped', !!c);
          if (c && nw && nh) {
            // show only the cropped part: the picture is scaled up and shifted inside the frame
            const [x, y, w, h] = c;
            frame.style.aspectRatio = `${w * nw} / ${h * nh}`;
            Object.assign(img.style, { width: 100 / w + '%', maxWidth: 'none', height: 'auto', marginLeft: -(x / w) * 100 + '%', marginTop: -((y * nh) / (w * nw)) * 100 + '%' });
          } else {
            // stretched pictures keep their shape when the window gets narrower (aspect ratio, not a fixed height)
            frame.style.aspectRatio = attrs.width && attrs.height ? `${attrs.width} / ${attrs.height}` : '';
            Object.assign(img.style, { width: '', maxWidth: '', height: attrs.width && attrs.height ? '100%' : '', marginLeft: '', marginTop: '' });
          }
          paintPlace();
        }

        /* ---- a drawing: open its space to draw on it ---- */
        // more: { fresh(attrs, pos) } when it's a new drawing that isn't part of the note yet
        function drawOn(more = {}) {
          if (!editor.isEditable || !sketcher || !isInk) return;
          const old = { ...attrs }, was = art ? box.getBoundingClientRect() : null;
          wrap.classList.add('sketching');
          const k0 = scaleOf(wrap), col = wrap.clientWidth, room = wrap.getBoundingClientRect(), top = art ? 40 : 0;
          const k = art ? was.width / k0 / art.w : 1;
          const ink = art ? scaleInk(art, k, Math.max(0, (was.left - room.left) / k0), top) : null;
          const pane = wrap.closest('.scroll, .cv-note-body');
          if (ink && pane) pane.scrollTop += top; // room above the ink opens upwards: the ink stays where it is
          sketcher.open({
            wrap, ink, height: Math.max(260, art ? art.h * k + top + 110 : 0),
            onDone(t) {
              wrap.classList.remove('sketching');
              const pos = getPos();
              if (typeof pos !== 'number') return;
              const width = t && Math.min(col, t.w);
              const next = t && { ...old, ink: true, width, height: null, crop: null, src: sketcher.save({ w: t.w, h: t.h, strokes: t.strokes, texts: t.texts }).src,
                x: old.float ? null : Math.round(Math.max(0, Math.min(100 - (width / col) * 100, (t.x / col) * 100)) * 10) / 10 };
              const before = pane?.scrollTop || 0;
              let dom = wrap;
              if (more.fresh) dom = more.fresh(next, pos);
              else if (!t) editor.view.dispatch(editor.view.state.tr.delete(pos, pos + 1));
              else { sketcher.retire(old.src); set(next); }
              if (!t || !dom) return;
              // the space closes around the ink: glide the last bit instead of jumping
              if (pane) pane.scrollTop = Math.max(0, before - t.y);
              const moved = t.y - (before - (pane?.scrollTop || 0));
              if (Math.abs(moved) > 1) dom.firstChild?.animate?.([{ transform: `translateY(${moved}px)` }, { transform: 'none' }], { duration: 300, easing: 'cubic-bezier(.2,.9,.2,1)' });
            },
          });
        }
        wrap._draw = drawOn;
        if (isInk) frame.addEventListener('dblclick', (e) => { e.preventDefault(); e.stopPropagation(); drawOn(); });
        img.addEventListener('load', paint); // a crop needs the picture's real size
        paint();

        tools.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); });
        tools.addEventListener('click', async (e) => {
          const b = e.target.closest('button'); if (!b) return;
          if ('draw' in b.dataset) return drawOn();
          if ('copy' in b.dataset && isInk) {
            const ok = art && api.copyPng && (await sketcher.png(art).then((p) => api.copyPng(p)).catch(() => false));
            flash?.(ok ? 'Drawing copied as a picture' : 'Couldn’t copy this drawing');
            return;
          }
          if ('copy' in b.dataset) {
            const ok = isLocal(attrs.src) && (await api.copyImage(attrs.src).catch(() => false));
            flash?.(ok ? 'Image copied' : 'Couldn’t copy this image');
            return;
          }
          const place = b.dataset.place || null;
          // a floated image starts at half the page so text has room beside it
          const half = Math.round(editor.view.dom.clientWidth * 0.48);
          set({ float: place, x: null, width: place && !attrs.width ? half : attrs.width });
        });

        box.addEventListener('pointerdown', (e) => {
          const h = e.target.dataset?.h;
          if (!h || !editor.isEditable || cropping) return;
          e.preventDefault(); e.stopPropagation();
          const startX = e.clientX, startY = e.clientY, zoom = scaleOf(box);
          const w0 = frame.offsetWidth, h0 = frame.offsetHeight, ratio = h0 / w0;
          const placed = !attrs.float && attrs.x !== null, col = wrap.clientWidth, left0 = placed ? (attrs.x / 100) * col : 0;
          const fromLeft = placed && (h === 'w' || h === 'sw'); // its right side stays put
          const maxW = placed ? (fromLeft ? left0 + w0 : col - left0) : editor.view.dom.clientWidth;
          const k = attrs.float || placed ? 1 : 2; // centred → both sides grow
          let w = w0, hh = attrs.height ? h0 : null;
          box.classList.add('resizing');
          const move = (ev) => {
            const dx = ((ev.clientX - startX) / zoom) * (h === 'sw' || h === 'w' ? -1 : 1) * k;
            const dy = (ev.clientY - startY) / zoom;
            if (h === 'e' || h === 'w') { w = Math.max(MIN, Math.min(maxW, w0 + dx)); }
            else if (h === 's') { hh = Math.max(MIN, h0 + dy); w = w0; }
            else { w = Math.max(MIN, Math.min(maxW, w0 + dx)); hh = attrs.height ? Math.round(w * ratio) : null; }
            box.style.width = w + 'px';
            if (fromLeft) { box.style.marginLeft = left0 + w0 - w + 'px'; box.style.maxWidth = 'none'; }
            if (hh) { frame.style.aspectRatio = `${w} / ${hh}`; img.style.height = '100%'; }
            size.textContent = `${Math.round(w)} × ${Math.round(hh || frame.offsetHeight)}`;
          };
          const up = () => {
            removeEventListener('pointermove', move); removeEventListener('pointerup', up);
            box.classList.remove('resizing');
            set({ width: Math.round(w), height: hh ? Math.round(hh) : null, ...(fromLeft ? { x: Math.round(((left0 + w0 - w) / col) * 1000) / 10 } : {}) });
          };
          addEventListener('pointermove', move); addEventListener('pointerup', up);
        });

        /* ---- crop: double-click the picture, drag the edges, Enter (or click elsewhere) to keep it ---- */
        function startCrop() {
          if (cropping || isInk || !editor.isEditable || !img.naturalWidth) return;
          const [x, y, w, h] = cropOf(attrs) || [0, 0, 1, 1];
          const shown = frame.offsetWidth, colW = editor.view.dom.clientWidth;
          // the whole picture at the same scale (or as wide as the page allows) while you crop
          box.style.width = Math.min(colW, shown / w) + 'px';
          frame.style.aspectRatio = `${img.naturalWidth} / ${img.naturalHeight}`;
          Object.assign(img.style, { width: '100%', maxWidth: '', height: 'auto', marginLeft: '', marginTop: '' });
          const rect = document.createElement('div');
          rect.className = 'crop-rect';
          for (const d of ['n', 'e', 's', 'w', 'ne', 'nw', 'se', 'sw']) { const i = document.createElement('i'); i.dataset.c = d; i.className = 'crop-h crop-' + d; rect.append(i); }
          // the dimming sits inside the (clipped) frame; the outline and handles sit above it, unclipped
          const dim = document.createElement('div');
          dim.className = 'crop-dim';
          frame.append(dim); box.append(rect);
          box.classList.add('cropping');
          size.textContent = 'Enter to crop · Esc to cancel · R to reset';
          cropping = { r: [x, y, w, h], scale: shown / w, rect, dim };
          draw();
          addEventListener('keydown', onKey, true);
          addEventListener('pointerdown', onOutside, true);
        }
        function draw() {
          const [x, y, w, h] = cropping.r;
          for (const el of [cropping.rect, cropping.dim]) Object.assign(el.style, { left: x * 100 + '%', top: y * 100 + '%', width: w * 100 + '%', height: h * 100 + '%' });
        }
        function endCrop(keep) {
          if (!cropping) return;
          const { r, scale, rect, dim } = cropping;
          removeEventListener('keydown', onKey, true);
          removeEventListener('pointerdown', onOutside, true);
          rect.remove(); dim.remove(); box.classList.remove('cropping'); size.textContent = '';
          cropping = null;
          if (!keep) return paint();
          const full = r[0] < 0.002 && r[1] < 0.002 && r[2] > 0.996 && r[3] > 0.996;
          if (full && !attrs.crop) return paint(); // nothing cropped: leave the picture as it was
          // the picture keeps its scale, so cropping makes it smaller
          const width = Math.max(MIN, Math.min(editor.view.dom.clientWidth, Math.round(scale * (full ? 1 : r[2]))));
          set({ crop: full ? null : r.map((n) => +n.toFixed(4)).join(' '), width, height: null });
        }
        function onKey(e) {
          if (!cropping) return;
          e.preventDefault(); e.stopPropagation(); // nothing reaches the text while cropping
          if (e.key === 'Enter') endCrop(true);
          else if (e.key === 'Escape') endCrop(false);
          else if (e.key.toLowerCase() === 'r') { cropping.r = [0, 0, 1, 1]; draw(); }
        }
        function onOutside(e) { if (cropping && !box.contains(e.target)) endCrop(true); }
        box.addEventListener('pointerdown', (e) => {
          if (!cropping) return;
          e.preventDefault(); e.stopPropagation();
          const c = e.target.dataset?.c || (e.target === cropping.rect ? 'move' : null);
          if (!c) return;
          const W = frame.offsetWidth, H = frame.offsetHeight, sx = e.clientX, sy = e.clientY, r0 = cropping.r.slice(), M = 0.04, zoom = scaleOf(box);
          const move = (ev) => {
            const dx = (ev.clientX - sx) / zoom / W, dy = (ev.clientY - sy) / zoom / H;
            let [x, y, w, h] = r0;
            if (c === 'move') { x = Math.min(1 - w, Math.max(0, x + dx)); y = Math.min(1 - h, Math.max(0, y + dy)); }
            else {
              if (c.includes('w')) { const nx = Math.min(x + w - M, Math.max(0, x + dx)); w += x - nx; x = nx; }
              if (c.includes('e')) w = Math.min(1 - x, Math.max(M, w + dx));
              if (c.includes('n')) { const ny = Math.min(y + h - M, Math.max(0, y + dy)); h += y - ny; y = ny; }
              if (c.includes('s')) h = Math.min(1 - y, Math.max(M, h + dy));
            }
            cropping.r = [x, y, w, h]; draw();
          };
          const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); };
          addEventListener('pointermove', move); addEventListener('pointerup', up);
        });
        img.addEventListener('dblclick', (e) => { e.preventDefault(); startCrop(); });

        return {
          dom: wrap,
          update(n) {
            if (n.type !== node.type || !!n.attrs.ink !== isInk) return false;
            attrs = n.attrs; paint(); return true;
          },
          selectNode() { wrap.classList.add('selected'); },
          deselectNode() { wrap.classList.remove('selected'); },
          stopEvent: (e) => !!cropping || !!e.target.dataset?.h || !!e.target.closest?.('.img-tools, .sk-space'),
          ignoreMutation: () => true,
          destroy() { endCrop(false); },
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
  if (/<img[^>]+data-ink/i.test(html)) return false; // a drawing copied in wrayt: paste it as a drawing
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
  if (!(sel instanceof NodeSelection) || sel.node.type.name !== 'image' || sel.node.attrs.ink || !isLocal(sel.node.attrs.src) || !api.copyImage) return false;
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
  tr = tr.setNodeMarkup(at, undefined, { ...tnode.attrs, float: fl, x: null, width: tnode.attrs.width || half });
  const ins = before ? at : at + tnode.nodeSize;
  tr = tr.insert(ins, dragged.type.create({ ...dragged.attrs, float: fl, x: null, width: dragged.attrs.width || half }));
  view.dispatch(tr);
  e.preventDefault();
  return true;
}
