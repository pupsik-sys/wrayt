// Settings → Galaxy background: a quiet black-and-white star field behind the page, instead of plain black.
// Drawn once into a seamless tile (no colour, no purple like the Universe), so it costs nothing while you write.
// It drifts a little slower than the text when you scroll (depth), and a few stars twinkle (a CSS animation).
const TILE = 1100;

function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t ^= t + Math.imul(t ^ (t >>> 7), 61 | t); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// draw something at (x, y) and again across the edges it touches, so the tile repeats without seams
function wrap(x, y, r, fn) {
  for (const dx of [-TILE, 0, TILE]) for (const dy of [-TILE, 0, TILE]) {
    const X = x + dx, Y = y + dy;
    if (X + r < 0 || Y + r < 0 || X - r > TILE || Y - r > TILE) continue;
    fn(X, Y);
  }
}

function tile(draw) {
  const c = document.createElement('canvas');
  c.width = c.height = TILE;
  draw(c.getContext('2d'));
  return c.toDataURL('image/png');
}

function star(g, x, y, r, a, glow) {
  if (glow) {
    const h = g.createRadialGradient(x, y, 0, x, y, r * 6);
    h.addColorStop(0, `rgba(255,255,255,${a * 0.35})`); h.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = h; g.beginPath(); g.arc(x, y, r * 6, 0, 6.283); g.fill();
  }
  g.fillStyle = `rgba(255,255,255,${a})`;
  g.beginPath(); g.arc(x, y, r, 0, 6.283); g.fill();
}

const base = () => tile((g) => {
  const r = rng(7);
  // soft grey haze, very faint
  for (let i = 0; i < 8; i++) {
    const x = r() * TILE, y = r() * TILE, R = 200 + r() * 340, a = 0.03 + r() * 0.035;
    wrap(x, y, R, (X, Y) => {
      const h = g.createRadialGradient(X, Y, 0, X, Y, R);
      h.addColorStop(0, `rgba(210,210,215,${a})`); h.addColorStop(1, 'rgba(210,210,215,0)');
      g.fillStyle = h; g.fillRect(X - R, Y - R, R * 2, R * 2);
    });
  }
  // dust: many tiny dim stars
  for (let i = 0; i < 1300; i++) { const x = r() * TILE, y = r() * TILE, s = 0.4 + r() * 0.5, a = 0.25 + r() * 0.45; wrap(x, y, 2, (X, Y) => star(g, X, Y, s, a)); }
  // a few clearer ones
  for (let i = 0; i < 90; i++) { const x = r() * TILE, y = r() * TILE, s = 0.8 + r() * 0.6, a = 0.6 + r() * 0.35; wrap(x, y, 8, (X, Y) => star(g, X, Y, s, a, true)); }
});

const twinkle = () => tile((g) => {
  const r = rng(91);
  for (let i = 0; i < 90; i++) { const x = r() * TILE, y = r() * TILE, s = 0.7 + r() * 0.7, a = 0.65 + r() * 0.35; wrap(x, y, 8, (X, Y) => star(g, X, Y, s, a, r() < 0.4)); }
});

export function createCosmos(scroll) {
  const el = document.createElement('div');
  el.id = 'cosmos';
  el.innerHTML = '<i></i><b></b>';
  document.body.prepend(el);
  let made = false, on = false;
  const move = () => { if (on) el.style.setProperty('--cy', `${-(scroll.scrollTop * 0.12) % TILE}px`); };
  scroll.addEventListener('scroll', move, { passive: true });
  return {
    set(v) {
      on = !!v;
      if (on && !made) {
        made = true;
        el.querySelector('i').style.backgroundImage = `url(${base()})`;
        el.querySelector('b').style.backgroundImage = `url(${twinkle()})`;
      }
      document.body.classList.toggle('cosmos-on', on);
      move();
    },
  };
}
