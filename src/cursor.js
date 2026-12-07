// Optional cursor: a soft white dot that glides after the mouse (Settings → Dot cursor).
// It grows a little over things you can click, turns into a thin text bar over writing,
// shrinks while pressed, and fades out when the mouse leaves the window.
export function createDotCursor() {
  const dot = document.createElement('div');
  dot.className = 'dot-cursor';
  document.body.append(dot);
  let on = false, x = -100, y = -100, tx = -100, ty = -100, raf = 0, seen = false;

  function tick() {
    raf = 0;
    if (!on) return;
    x += (tx - x) * 0.38; y += (ty - y) * 0.38;
    dot.style.transform = `translate(${x}px, ${y}px)`;
    if (Math.abs(tx - x) > 0.1 || Math.abs(ty - y) > 0.1) raf = requestAnimationFrame(tick);
  }
  const kick = () => { if (!raf) raf = requestAnimationFrame(tick); };

  const CLICK = 'a,button,[role="switch"],.item,.wikilink,.pop [data-i],.find-list [data-i],.fold-arrow,.fold-kind,.img-tools button,.grip';
  const TEXT = '.ProseMirror,textarea,input:not([type]),input[type="text"]';
  addEventListener('pointermove', (e) => {
    if (!on || e.pointerType === 'touch') return;
    tx = e.clientX; ty = e.clientY;
    if (!seen) { seen = true; x = tx; y = ty; }
    const t = e.target instanceof Element ? e.target : null;
    const drawing = document.body.classList.contains('drawing') || document.body.classList.contains('note-dragging');
    dot.classList.toggle('hide', drawing);
    dot.classList.toggle('link', !!t?.closest(CLICK));
    dot.classList.toggle('text', !t?.closest(CLICK) && !!t?.closest(TEXT) && !t?.closest('.img-wrap,.fold-head'));
    dot.classList.add('shown');
    kick();
  }, { passive: true });
  addEventListener('pointerdown', () => dot.classList.add('down'));
  addEventListener('pointerup', () => dot.classList.remove('down'));
  document.documentElement.addEventListener('mouseleave', () => dot.classList.remove('shown'));
  addEventListener('blur', () => dot.classList.remove('shown'));

  return {
    set(v) {
      on = !!v;
      document.body.classList.toggle('dot-cursor-on', on);
      dot.classList.toggle('shown', on && seen);
      if (on) kick();
    },
  };
}
