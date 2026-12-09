// Reading with the keyboard only (made for a 60% keyboard).
// While you're not typing in the note (Esc leaves the text), ↑ ↓ glide the page smoothly for as long as
// you hold them, PageUp/PageDown/Space move a screen, Home/End jump to the top/bottom.
// Enter puts you back into the text where your cursor was.
// When the cursor moves somewhere off screen (↑ ↓ onto or past a picture, Enter at the bottom…),
// the page glides there instead of jumping a whole picture's height in one frame.
// Used as the editor's handleScrollToSelection.
export function smoothReveal(scroll) {
  let target = null, raf = 0;
  function tick() {
    raf = 0;
    const d = target - scroll.scrollTop;
    if (Math.abs(d) < 0.6) { scroll.scrollTop = target; target = null; return; }
    const before = scroll.scrollTop;
    scroll.scrollTop += d * 0.075;
    if (scroll.scrollTop === before) { target = null; return; } // hit the top/bottom
    raf = requestAnimationFrame(tick);
  }
  addEventListener('wheel', () => { target = null; }, { passive: true }); // your own scrolling wins
  return (view) => {
    const sel = view.state.selection, box = scroll.getBoundingClientRect();
    let r;
    if (sel.node) r = view.nodeDOM(sel.from)?.getBoundingClientRect?.();
    if (!r) { const c = view.coordsAtPos(sel.head); r = { top: c.top, bottom: c.bottom }; }
    const m = Math.min(90, box.height * 0.15);
    let delta = 0;
    if (r.bottom - r.top > box.height - 2 * m) delta = r.top - (box.top + m); // taller than the window: show its top
    else if (r.bottom > box.bottom - m) delta = r.bottom - (box.bottom - m);
    else if (r.top < box.top + m) delta = r.top - (box.top + m);
    if (!delta) return true;
    // a small step (the next line while typing) happens at once, so the cursor never slips under the edge
    if (Math.abs(delta) < 40 && target === null) { scroll.scrollTop += delta; return true; }
    target = Math.max(0, Math.min(scroll.scrollHeight - scroll.clientHeight, scroll.scrollTop + delta)); // measured from where the page is right now
    if (!raf) raf = requestAnimationFrame(tick);
    return true;
  };
}

export function createKeyScroll({ scroll, editor, busy }) {
  let dir = 0, v = 0, raf = 0;
  const MAX = 8, ACCEL = 0.3, BRAKE = 0.94; // eases in while held, glides out after, like a slow wheel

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

  // a screen at a time (PgUp/PgDn/Space/Home/End): eases out slowly instead of the browser's quick jump
  let to = null, graf = 0;
  function glide() {
    graf = 0;
    if (to === null) return;
    const d = to - scroll.scrollTop, before = scroll.scrollTop;
    if (Math.abs(d) < 0.6) { scroll.scrollTop = to; to = null; return; }
    scroll.scrollTop += Math.sign(d) * Math.min(Math.abs(d) * 0.06, 22);
    if (scroll.scrollTop === before) { to = null; return; }
    graf = requestAnimationFrame(glide);
  }
  const glideBy = (dy) => {
    to = Math.max(0, Math.min(scroll.scrollHeight - scroll.clientHeight, (to ?? scroll.scrollTop) + dy));
    if (!graf) graf = requestAnimationFrame(glide);
  };
  addEventListener('wheel', () => { to = null; }, { passive: true });

  addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey || typing() || busy()) return;
    const page = scroll.clientHeight * 0.85;
    switch (e.key) {
      case 'ArrowDown': case 'ArrowUp':
        e.preventDefault(); dir = e.key === 'ArrowDown' ? 1 : -1;
        if (!e.repeat && Math.sign(v) !== dir) v = dir * 3; // a single tap still glides about two lines
        go(); break;
      case 'PageDown': case 'PageUp': case ' ':
        e.preventDefault(); glideBy((e.key === 'PageUp' || (e.key === ' ' && e.shiftKey)) ? -page : page); break;
      case 'Home': e.preventDefault(); to = null; glideBy(-scroll.scrollTop); break;
      case 'End': e.preventDefault(); to = null; glideBy(scroll.scrollHeight); break;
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
