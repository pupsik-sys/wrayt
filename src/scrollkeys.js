// Reading with the keyboard only (made for a 60% keyboard).
// While you're not typing in the note (Esc leaves the text), ↑ ↓ glide the page smoothly for as long as
// you hold them, PageUp/PageDown/Space move a screen, Home/End jump to the top/bottom.
// Enter puts you back into the text where your cursor was.
export function createKeyScroll({ scroll, editor, busy }) {
  let dir = 0, v = 0, raf = 0;
  const MAX = 15, ACCEL = 1.6, BRAKE = 0.82;

  const typing = () => {
    const a = document.activeElement;
    return a && a !== document.body && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(a.tagName));
  };

  function tick() {
    raf = 0;
    if (dir) v = Math.max(-MAX, Math.min(MAX, v + dir * ACCEL));
    else v *= BRAKE;
    if (Math.abs(v) < 0.3 && !dir) { v = 0; return; }
    scroll.scrollTop += v;
    raf = requestAnimationFrame(tick);
  }
  const go = () => { if (!raf) raf = requestAnimationFrame(tick); };

  addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey || typing() || busy()) return;
    const page = scroll.clientHeight * 0.85;
    switch (e.key) {
      case 'ArrowDown': case 'ArrowUp':
        e.preventDefault(); dir = e.key === 'ArrowDown' ? 1 : -1; go(); break;
      case 'PageDown': case 'PageUp': case ' ':
        e.preventDefault(); scroll.scrollBy({ top: (e.key === 'PageUp' || (e.key === ' ' && e.shiftKey)) ? -page : page, behavior: 'smooth' }); break;
      case 'Home': e.preventDefault(); scroll.scrollTo({ top: 0, behavior: 'smooth' }); break;
      case 'End': e.preventDefault(); scroll.scrollTo({ top: scroll.scrollHeight, behavior: 'smooth' }); break;
      case 'Enter': e.preventDefault(); editor.view.focus(); break;
    }
  });
  addEventListener('keyup', (e) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') dir = 0; });
  addEventListener('blur', () => { dir = 0; });

  // Esc in the text = stop writing and just read
  return {
    escape(e) {
      if (e.key !== 'Escape' || e.defaultPrevented) return false;
      editor.commands.blur(); getSelection()?.removeAllRanges();
      return true;
    },
  };
}
