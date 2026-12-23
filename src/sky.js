import { rng } from './starmap.js';
// The sky behind the Universe and behind Catch: a dim galaxy, two layers of distant stars, and a few that twinkle.

/* ---------- tiny seeded noise ---------- */
function makeNoise(seed) {
  const r = rng(seed), P = 256, g = new Float32Array(P * P);
  for (let i = 0; i < g.length; i++) g[i] = r();
  const at = (x, y) => g[((y & 255) << 8) | (x & 255)];
  const s = (t) => t * t * (3 - 2 * t);
  const v = (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y), xf = s(x - xi), yf = s(y - yi);
    const a = at(xi, yi), b = at(xi + 1, yi), c = at(xi, yi + 1), d = at(xi + 1, yi + 1);
    return a + (b - a) * xf + (c - a) * yf + (a - b - c + d) * xf * yf;
  };
  return (x, y, oct = 5) => { let f = 0, amp = 0.5, fr = 1; for (let o = 0; o < oct; o++) { f += amp * v(x * fr, y * fr); fr *= 2.03; amp *= 0.5; } return f / (1 - Math.pow(0.5, oct)); };
}
export const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// star colours: blue-white, warm white, pale violet, pale cyan
const TINTS = [[205, 222, 255], [255, 236, 214], [214, 198, 255], [196, 232, 255]];

// worked out once per window size; both views share it
let made = null;
function background(w, h, d) {
  if (made?.w !== w || made.h !== h || made.d !== d) made = { w, h, d, bg: build(w, h, d) };
  return made.bg;
}
function build(w, h, d) {
  // nebula: soft value noise at low resolution, scaled up, kept dim so note stars stay the brightest thing
  const M = 1.35, lw = Math.ceil((w * M) / 5), lh = Math.ceil((h * M) / 5);
  const neb = document.createElement('canvas'); neb.width = lw; neb.height = lh;
  const nc = neb.getContext('2d'), img = nc.createImageData(lw, lh), px = img.data;
  const n1 = makeNoise(11), n2 = makeNoise(29), n3 = makeNoise(47);
  const ang = -0.42, ca = Math.cos(ang), sa = Math.sin(ang);
  for (let y = 0; y < lh; y++) for (let x = 0; x < lw; x++) {
    const u = x / lw - 0.5, v = y / lh - 0.5;
    const across = (-u * sa + v * ca) * 2.2 + (n3(x / 60 + 3, y / 60, 3) - 0.5) * 0.9; // a tilted, wavy galactic band
    const band = Math.exp(-across * across * 2.6);
    const dens = n1(x / 38, y / 38, 5), mix = n2(x / 55, y / 55, 4), lane = n3(x / 22, y / 22, 4);
    let a = smooth(0.38, 0.78, dens) * (0.25 + 0.75 * band) * (0.45 + 0.55 * smooth(0.3, 0.62, lane));
    a *= 0.6 + 0.4 * band;
    // deep blue → violet → a breath of rose, warm dust where it's densest
    const vi = smooth(0.35, 0.7, mix), ro = smooth(0.62, 0.85, mix), wa = smooth(0.7, 0.9, dens) * band;
    let r = 34 + 70 * vi + 70 * ro + 80 * wa, gg = 48 + 18 * vi - 10 * ro + 55 * wa, b = 118 + 60 * vi - 30 * ro + 10 * wa;
    const i = (y * lw + x) * 4;
    px[i] = r; px[i + 1] = gg; px[i + 2] = b; px[i + 3] = Math.min(255, a * 150);
  }
  nc.putImageData(img, 0, 0);

  const layer = (count, seed, bright) => {
    const c = document.createElement('canvas'); c.width = w * d; c.height = h * d;
    const x = c.getContext('2d'); x.scale(d, d);
    const r = rng(seed);
    for (let k = 0; k < count; k++) {
      const sx = r() * w, sy = r() * h, tint = TINTS[Math.floor(r() * TINTS.length)];
      const red = r() < 0.06, size = Math.pow(r(), 3) * (bright ? 1.6 : 0.9) + 0.25;
      const al = (bright ? 0.35 : 0.18) + r() * (bright ? 0.5 : 0.35);
      const col = red ? [255, 170, 150] : tint;
      if (size > 0.9) {
        const gr = x.createRadialGradient(sx, sy, 0, sx, sy, size * 3.2);
        gr.addColorStop(0, `rgba(${col},${al})`); gr.addColorStop(1, `rgba(${col},0)`);
        x.fillStyle = gr; x.beginPath(); x.arc(sx, sy, size * 3.2, 0, 7); x.fill();
      }
      x.fillStyle = `rgba(${col},${al})`; x.beginPath(); x.arc(sx, sy, size * 0.55, 0, 7); x.fill();
    }
    return c;
  };
  const area = (w * h) / 1e6;
  const bg = { neb, far: layer(Math.round(900 * area), 3, false), near: layer(Math.round(160 * area), 5, true) };
  // a few stars that softly twinkle on top
  const r = rng(77);
  bg.twinklers = Array.from({ length: Math.round(60 * area) }, () => ({ x: r() * w, y: r() * h, s: 0.4 + r() * 0.9, p: r() * 6.28, f: 0.6 + r() * 1.4, c: TINTS[Math.floor(r() * 4)] }));
  return bg;
}

// g: what it's drawn on (already scaled for the screen). Leaves it on 'lighter', so what comes next shines on top
export function drawSky(g, w, h, cam, t) {
  const bg = background(w, h, devicePixelRatio);
  // draw a layer that wraps around, moving a little with the camera (parallax)
  function tiled(c, f, drift) {
    let ox = (-(cam.x * f) - drift) % w, oy = (-(cam.y * f)) % h;
    if (ox > 0) ox -= w; if (oy > 0) oy -= h;
    for (let x = ox; x < w; x += w) for (let y = oy; y < h; y += h) g.drawImage(c, x, y, w, h);
  }
  g.globalCompositeOperation = 'source-over';
  g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
  // galaxy: slow drift + a touch of parallax
  const M = 1.35, nw = w * M, nh = h * M;
  const nx = Math.max(-(nw - w), Math.min(0, -(nw - w) / 2 - cam.x * 0.015 + Math.sin(t * 0.02) * 10));
  const ny = Math.max(-(nh - h), Math.min(0, -(nh - h) / 2 - cam.y * 0.015));
  g.imageSmoothingQuality = 'high';
  g.globalAlpha = 0.95; g.drawImage(bg.neb, nx, ny, nw, nh); g.globalAlpha = 1;
  g.globalCompositeOperation = 'lighter';
  tiled(bg.far, 0.02, t * 0.6);
  tiled(bg.near, 0.05, t * 1.4);
  bg.twinklers.forEach((s) => {
    const a = 0.25 + 0.35 * (0.5 + 0.5 * Math.sin(t * s.f + s.p));
    g.fillStyle = `rgba(${s.c},${a})`; g.fillRect(s.x, s.y, s.s, s.s);
  });
}
