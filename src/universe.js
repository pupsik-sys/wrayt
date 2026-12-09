import { nameKey } from './names.js';
// Universe: notes as stars in a dim galaxy, [[links]] as faint lines.
// Star size = glow magnitude. Auto from connection count, or manual override.
// Drag a star to move it (connected stars follow on elastic strings); drop it onto another star to connect them.
export const R = { small: 4, medium: 8, big: 15 };

/* ---------- tiny seeded noise ---------- */
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t ^= t + Math.imul(t ^ (t >>> 7), 61 | t); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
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
const hash = (s) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// star colours: blue-white, warm white, pale violet, pale cyan
const TINTS = [[205, 222, 255], [255, 236, 214], [214, 198, 255], [196, 232, 255]];

// note-star images (black background, drawn with 'lighter' so black = transparent)
const load = (f) => Object.assign(new Image(), { src: new URL(`./stars/${f}.png`, import.meta.url).href });
// every star is the same supernova ring, only smaller; each note gets its own image + turn
const STARS = [load('big-0'), load('big-1')];

export function createUniverse(sky, { onOpen, onConnect, onSize, showMenu, elastic = () => true }) {
  // elastic off: a star you drop stays exactly there (pinned), and dragging never tugs its neighbours
  const pinned = new Set();
  const g = sky.getContext('2d');
  let N = [], links = [], manual = {};
  const pos = new Map(); // keep star positions between refreshes
  let cam = { x: 0, y: 0, z: 1 }, t = 0, hover = -1, drag = null, mouse = { x: 0, y: 0 }, running = false;
  let bg = null, twinklers = [];

  const W = () => innerWidth, H = () => innerHeight;
  const deg = (i) => N[i].deg;
  const autoSize = (i) => (deg(i) >= 6 ? 'big' : deg(i) >= 3 ? 'medium' : 'small');
  const sizeOf = (i) => manual[N[i].n] || autoSize(i);
  const rad = (i) => R[sizeOf(i)];

  /* ---------- background: nebula + two layers of distant stars ---------- */
  function buildBackground() {
    const d = devicePixelRatio, w = W(), h = H();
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
    bg = { neb, far: layer(Math.round(900 * area), 3, false), near: layer(Math.round(160 * area), 5, true) };
    // a few stars that softly twinkle on top
    const r = rng(77);
    twinklers = Array.from({ length: Math.round(60 * area) }, () => ({ x: r() * w, y: r() * h, s: 0.4 + r() * 0.9, p: r() * 6.28, f: 0.6 + r() * 1.4, c: TINTS[Math.floor(r() * 4)] }));
  }

  function resize() {
    const d = devicePixelRatio;
    sky.width = W() * d; sky.height = H() * d; sky.style.width = W() + 'px'; sky.style.height = H() + 'px';
    g.setTransform(d, 0, 0, d, 0, 0);
    bg = null;
  }
  resize(); addEventListener('resize', resize);

  // draw a layer that wraps around, moving a little with the camera (parallax)
  function tiled(c, f, drift) {
    const w = W(), h = H();
    let ox = (-(cam.x * f) - drift) % w, oy = (-(cam.y * f)) % h;
    if (ox > 0) ox -= w; if (oy > 0) oy -= h;
    for (let x = ox; x < w; x += w) for (let y = oy; y < h; y += h) g.drawImage(c, x, y, w, h);
  }

  /* ---------- note stars: telescope-style sprites (generated images, drawn additively) ---------- */
  // every size is a star inside a supernova-like ring of gas; small and medium are just smaller.
  // Each note keeps its own image and rotation. S = half the drawn size at zoom 1, in CSS px.
  const S = { small: 34, medium: 50, big: 68 };
  const sprite = (size, v) => ({ img: STARS[v % STARS.length], S: S[size], rot: ((v >>> 3) % 360) * Math.PI / 180 });

  function setData(notes, manualSizes, parentMap = {}) {
    manual = manualSizes || {};
    const idx = new Map(notes.map((n, i) => [nameKey(n.name), i]));
    N = notes.map((n) => {
      const p = pos.get(n.name) || { x: (Math.random() - 0.5) * 500, y: (Math.random() - 0.5) * 500 };
      return { n: n.name, x: p.x, y: p.y, vx: 0, vy: 0, ph: Math.random() * 6.28, deg: 0, v: hash(n.name) };
    });
    const seen = new Set(); links = [];
    const add = (a, b) => {
      if (a === undefined || b === undefined || a === b) return;
      const key = a < b ? a + ':' + b : b + ':' + a;
      if (seen.has(key)) return;
      seen.add(key); links.push({ a, b }); N[a].deg++; N[b].deg++;
    };
    notes.forEach((n, a) => {
      for (const m of n.text.matchAll(/\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g)) add(a, idx.get(nameKey(m[1])));
    });
    // subnotes are always connected to their parent
    for (const [child, parent] of Object.entries(parentMap)) add(idx.get(nameKey(child)), idx.get(nameKey(String(parent))));
  }

  const toW = (x, y) => ({ x: (x - W() / 2) / cam.z + cam.x, y: (y - H() / 2) / cam.z + cam.y });
  const toS = (x, y) => ({ x: (x - cam.x) * cam.z + W() / 2, y: (y - cam.y) * cam.z + H() / 2 });
  function hit(sx, sy, except = -1) {
    const p = toW(sx, sy); let best = -1, bd = 1e9;
    N.forEach((s, i) => {
      if (i === except) return;
      const d = Math.hypot(s.x - p.x, s.y - p.y);
      if (d < Math.max(rad(i) * 2.2, 14) / Math.min(cam.z, 1) && d < bd) { bd = d; best = i; }
    });
    return best;
  }
  const held = () => (drag && drag.type === 'star' && drag.moved ? drag.i : -1);

  function physics() {
    const h = held(), el = elastic();
    if (el) pinned.clear();
    for (let i = 0; i < N.length; i++) for (let j = i + 1; j < N.length; j++) {
      if (i === h || j === h) continue; // the star in your hand can be dropped onto others
      const a = N[i], b = N[j]; const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1;
      const f = 2600 / (d * d); a.vx -= (dx / d) * f; a.vy -= (dy / d) * f; b.vx += (dx / d) * f; b.vy += (dy / d) * f;
    }
    links.forEach(({ a, b }) => {
      if (!el && (a === h || b === h)) return; // not elastic: the star in your hand moves alone
      const A = N[a], B = N[b]; const dx = B.x - A.x, dy = B.y - A.y, d = Math.hypot(dx, dy) || 1;
      const k = a === h || b === h ? 0.012 : 0.004; // pulled along a bit harder by the star you're moving
      const f = (d - 110) * k; A.vx += (dx / d) * f; A.vy += (dy / d) * f; B.vx -= (dx / d) * f; B.vy -= (dy / d) * f;
    });
    N.forEach((s, i) => {
      if (i === h) {
        const p = toW(mouse.x, mouse.y);
        if (el) {
          // the star trails your hand a touch and carries its speed, so you can fling it when you let go
          const nx = s.x + (p.x - s.x) * 0.45, ny = s.y + (p.y - s.y) * 0.45;
          s.vx = nx - s.x; s.vy = ny - s.y; s.x = nx; s.y = ny;
        } else { s.x = p.x; s.y = p.y; s.vx = s.vy = 0; }
      } else if (pinned.has(s.n)) { s.vx = s.vy = 0; }
      else { s.vx -= s.x * 0.0004; s.vy -= s.y * 0.0004; s.vx *= 0.86; s.vy *= 0.86; s.x += s.vx; s.y += s.vy; }
      pos.set(s.n, { x: s.x, y: s.y });
    });
  }

  /* ---------- links: a double helix of light between two stars ---------- */
  // two strands (rose and blue-violet, the colours of the rings) twist around the line between the stars,
  // each made of a few thin beams. The side of the twist that faces you is brighter, so it reads as 3D;
  // the helix pinches into each star, turns slowly, and a few sparks travel along it.
  const STRANDS = [{ ph: 0, c: '255,128,178' }, { ph: Math.PI, c: '150,165,255' }];
  const BEAMS = [-1.1, 0, 1.1];
  function helix(A, B, amp, on, seed) {
    const dx = B.x - A.x, dy = B.y - A.y, L = Math.hypot(dx, dy);
    if (!(L >= 4) || !Number.isFinite(L) || !Number.isFinite(amp)) return; // also skips positions not settled yet (NaN)
    const nx = -dy / L, ny = dx / L;
    const n = Math.max(16, Math.min(150, Math.round(L / 5))), CH = 4; // points along the link, drawn in chunks of CH
    const turns = Math.max(1, L / cam.z / 180), flow = t * 0.7 + seed, boost = on ? 1.9 : 1;
    const at = (u, th, off) => { const env = Math.pow(Math.sin(Math.PI * u), 0.75), o = Math.sin(th) * amp * env + off * env;
      return [A.x + dx * u + nx * o, A.y + dy * u + ny * o]; };
    g.lineCap = 'round';
    // a very faint straight core keeps the link readable when the helix is thin
    g.strokeStyle = `rgba(225,230,255,${0.05 * boost})`; g.lineWidth = 0.6;
    g.beginPath(); g.moveTo(A.x, A.y); g.lineTo(B.x, B.y); g.stroke();
    for (const s of STRANDS) {
      for (const beam of BEAMS) {
        const wide = beam === 0;
        for (let i0 = 0; i0 < n; i0 += CH) {
          const i1 = Math.min(n, i0 + CH), um = (i0 + i1) / 2 / n;
          const thm = um * turns * 6.283 + flow + s.ph;
          const depth = 0.5 + 0.5 * Math.cos(thm); // 1 = in front, 0 = behind
          const fade = Math.pow(Math.sin(Math.PI * um), 0.4); // softer right at the stars
          g.strokeStyle = `rgba(${s.c},${(wide ? 0.34 : 0.16) * (0.25 + 0.75 * depth) * fade * boost})`;
          g.lineWidth = (wide ? 1.1 : 0.6) * (0.7 + 0.6 * depth);
          g.beginPath();
          for (let i = i0; i <= i1; i++) {
            const u = i / n, [x, y] = at(u, u * turns * 6.283 + flow + s.ph + beam * 0.16, beam * 1.4);
            i === i0 ? g.moveTo(x, y) : g.lineTo(x, y);
          }
          g.stroke();
        }
      }
      // soft wide glow under the strand
      g.strokeStyle = `rgba(${s.c},${0.05 * boost})`; g.lineWidth = 5;
      g.beginPath();
      for (let i = 0; i <= n; i += 2) { const u = i / n, [x, y] = at(u, u * turns * 6.283 + flow + s.ph, 0); i ? g.lineTo(x, y) : g.moveTo(x, y); }
      g.stroke();
      // sparks travelling along the strand
      for (let k = 0; k < 2; k++) {
        const u = (((t * 0.06 + k / 2 + seed * 0.37 + s.ph * 0.1) % 1) + 1) % 1, th = u * turns * 6.283 + flow + s.ph;
        const [x, y] = at(u, th, 0), d = 0.5 + 0.5 * Math.cos(th), r = 2.4 + 2 * d;
        const gl = g.createRadialGradient(x, y, 0, x, y, r * 2.2);
        gl.addColorStop(0, `rgba(255,255,255,${(0.35 + 0.45 * d) * Math.sin(Math.PI * u) * boost})`);
        gl.addColorStop(0.4, `rgba(${s.c},${0.25 * d * Math.sin(Math.PI * u) * boost})`); gl.addColorStop(1, `rgba(${s.c},0)`);
        g.fillStyle = gl; g.beginPath(); g.arc(x, y, r * 2.2, 0, 6.283); g.fill();
      }
    }
  }

  function frame() {
    if (!running) return;
    t += 0.016; physics();
    if (!bg) buildBackground();
    const w = W(), h = H(), hd = held();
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
    twinklers.forEach((s) => {
      const a = 0.25 + 0.35 * (0.5 + 0.5 * Math.sin(t * s.f + s.p));
      g.fillStyle = `rgba(${s.c},${a})`; g.fillRect(s.x, s.y, s.s, s.s);
    });
    // links
    const zl = Math.min(1.8, Math.pow(cam.z, 0.7));
    links.forEach(({ a, b }) => {
      const A = toS(N[a].x, N[a].y), B = toS(N[b].x, N[b].y); const on = hover === a || hover === b || hd === a || hd === b;
      // how wide the helix opens: about a fifth of the smaller star's ring
      const amp = 0.2 * Math.min(S[sizeOf(a)], S[sizeOf(b)]) * Math.max(0.5, zl);
      helix(A, B, amp, on, (N[a].v ^ N[b].v) % 628 / 100);
    });
    // stars
    // zoomed far out, smaller stars shrink a little more than big ones, so you can still tell them apart
    const zbase = Math.min(1.8, Math.pow(cam.z, 0.7)), ZMIN = { small: 0.5, medium: 0.56, big: 0.62 };
    const zs = Math.max(0.5, zbase);
    N.forEach((s, i) => {
      const sz = sizeOf(i), p = toS(s.x, s.y), sp = sprite(sz, s.v);
      if (!sp.img.complete || !sp.img.naturalWidth) return;
      // a little life: slow shimmer, and the big ones breathe very gently
      const tw = 0.84 + 0.16 * Math.sin(t * 1.3 + s.ph), breath = 1 + 0.02 * Math.sin(t * 0.5 + s.ph);
      const hot = i === hover || i === hd, half = sp.S * breath * Math.max(ZMIN[sz], zbase) * (hot ? 1.12 : 1);
      g.globalAlpha = Math.min(1, tw * (hot ? 1.15 : 1));
      g.save(); g.translate(p.x, p.y); g.rotate(sp.rot);
      g.drawImage(sp.img, -half, -half, half * 2, half * 2);
      g.restore();
    });
    g.globalAlpha = 1;
    // dropping a star onto another: a ring shows they'll connect
    if (hd >= 0 && hover >= 0 && hover !== hd) {
      const p = toS(N[hover].x, N[hover].y), rr = (rad(hover) * 2.4 + 10) * zs;
      g.strokeStyle = `rgba(255,255,255,${0.45 + 0.25 * Math.sin(t * 6)})`; g.lineWidth = 1; g.setLineDash([3, 5]);
      g.beginPath(); g.arc(p.x, p.y, rr, 0, 7); g.stroke(); g.setLineDash([]);
    }
    g.globalCompositeOperation = 'source-over';
    N.forEach((s, i) => {
      const big = rad(i) >= R.medium, on = i === hover || i === hd; if (!(big || on || cam.z > 1.6)) return;
      const p = toS(s.x, s.y);
      g.font = `${on ? 500 : 400} ${big ? 13 : 11.5}px Inter`; g.textAlign = 'center';
      g.fillStyle = `rgba(255,255,255,${on ? 0.95 : big ? 0.55 : 0.4})`;
      // the name sits just below the ring of gas, not on top of it
      const sz = sizeOf(i), below = S[sz] * 0.74 * Math.max(ZMIN[sz], zbase) + 8;
      g.fillText(s.n, p.x, p.y + below + 16);
    });
    if (hd >= 0 && hover >= 0 && hover !== hd) {
      const p = toS(N[hover].x, N[hover].y);
      g.font = '500 11px Inter'; g.fillStyle = 'rgba(255,255,255,.6)';
      g.fillText('release to connect', p.x, p.y - (rad(hover) * 2.4 + 18) * zs);
    }
    requestAnimationFrame(frame);
  }

  sky.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    mouse = { x: e.clientX, y: e.clientY };
    const i = hit(e.clientX, e.clientY);
    drag = i >= 0 ? { type: 'star', i, sx: e.clientX, sy: e.clientY, moved: false } : { type: 'pan', sx: e.clientX, sy: e.clientY, cx: cam.x, cy: cam.y };
    sky.setPointerCapture(e.pointerId);
  });
  sky.addEventListener('pointermove', (e) => {
    mouse = { x: e.clientX, y: e.clientY };
    if (drag && drag.type === 'pan') {
      cam.x = drag.cx - (e.clientX - drag.sx) / cam.z; cam.y = drag.cy - (e.clientY - drag.sy) / cam.z; sky.style.cursor = 'grabbing';
      return;
    }
    if (drag) drag.moved ||= Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > 6;
    hover = hit(e.clientX, e.clientY, held());
    sky.style.cursor = held() >= 0 ? 'grabbing' : hover >= 0 ? 'pointer' : 'grab';
  });
  sky.addEventListener('pointerup', (e) => {
    if (drag && drag.type === 'star') {
      const i = drag.i, j = hit(e.clientX, e.clientY, i);
      if (drag.moved && !elastic()) pinned.add(N[i].n);
      else if (drag.moved) { N[i].vx *= 0.9; N[i].vy *= 0.9; } // fling: keeps most of its speed, then glides out
      if (!drag.moved) onOpen(N[i].n);
      else if (j >= 0 && !links.some((l) => (l.a === i && l.b === j) || (l.a === j && l.b === i))) {
        links.push({ a: i, b: j }); N[i].deg++; N[j].deg++;
        // let them spring apart a little after joining
        const dx = N[i].x - N[j].x || 1, dy = N[i].y - N[j].y || 1, d = Math.hypot(dx, dy);
        N[i].vx += (dx / d) * 6; N[i].vy += (dy / d) * 6;
        onConnect(N[i].n, N[j].n);
      }
    }
    drag = null; sky.style.cursor = 'grab';
  });
  sky.addEventListener('wheel', (e) => {
    e.preventDefault();
    const before = toW(e.clientX, e.clientY);
    cam.z = Math.min(4, Math.max(0.3, cam.z * Math.exp(-e.deltaY * 0.0012)));
    const after = toW(e.clientX, e.clientY); cam.x += before.x - after.x; cam.y += before.y - after.y;
  }, { passive: false });
  sky.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const i = hit(e.clientX, e.clientY); if (i < 0) return;
    const name = N[i].n, cur = manual[name] || 'auto';
    showMenu(e.clientX, e.clientY, name, ['auto', 'small', 'medium', 'big'].map((s) => ({
      label: s[0].toUpperCase() + s.slice(1) + (s === 'auto' ? ` (${autoSize(i)})` : ''),
      check: cur === s,
      run: () => { if (s === 'auto') delete manual[name]; else manual[name] = s; onSize(manual); },
    })));
  });

  return {
    setData,
    start() { if (!running) { running = true; frame(); } },
    stop() { running = false; },
    center() { cam = { x: 0, y: 0, z: 1 }; },
  };
}
