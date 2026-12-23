import { autoSize, linkGraph } from './graph.js';
import { ROOM, growMap, starMap } from './starmap.js';
// Universe: notes as stars in a dim galaxy, [[links]] as faint lines.
// Star size = glow magnitude. Auto from connection count, or manual override.
// Drag a star to move it (connected stars follow on elastic strings); drop it onto another star to connect them.
// Where the stars stand is worked out beforehand (starmap.js); the physics here keeps that shape: at rest nothing pulls,
// so nothing moves until you move it.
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
const ZOOM = [0.3, 4]; // how far out and in
const load = (f) => Object.assign(new Image(), { src: new URL(`./stars/${f}.png`, import.meta.url).href });
// every star is the same supernova ring, only smaller; each note gets its own image + turn
const STARS = [load('big-0'), load('big-1')];

export function createUniverse(sky, { onOpen, onConnect, onSize, showMenu, elastic = () => true }) {
  const g = sky.getContext('2d');
  let N = [], links = [], manual = {};
  const pos = new Map(); // keep star positions between openings: name → { x, y }
  let known = new Set(); // the links of last time, to see which ones are new
  let glide = 1, still = true; // 0…1: stars on their way to a new place · nothing moves, so there's nothing to work out
  let cam = { x: 0, y: 0, z: 1 }, trip = null, born = 0, t = 0, hover = -1, drag = null, mouse = { x: 0, y: 0 }, running = false;
  let bg = null, twinklers = [];

  const W = () => innerWidth, H = () => innerHeight;
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const sizeOf = (i) => manual[N[i].n] || autoSize(N[i].deg);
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

  const linkName = (l) => [N[l.a].n, N[l.b].n].sort().join('\n');
  function setData(notes, manualSizes, parentMap = {}) {
    manual = manualSizes || {}; hover = -1; drag = null;
    const graph = linkGraph(notes, parentMap);
    links = graph.links;
    N = notes.map((n, i) => { const v = hash(n.name); return { n: n.name, x: 0, y: 0, vx: 0, vy: 0, gx: 0, gy: 0, ph: (v % 628) / 100, deg: graph.deg[i], v }; });
    const stars = N.map((s, i) => ({ name: s.n, size: sizeOf(i), x: pos.get(s.n)?.x, y: pos.get(s.n)?.y })), here = stars.filter((s) => s.x !== undefined).length;
    if (here * 2 < N.length || !here) { // the first time, or another vault: a whole new map
      const map = starMap(stars, links);
      pos.clear(); settle(map, map); trip = null; cam = framed();
    } else {
      links.forEach((l) => { l.fresh = !known.has(linkName(l)); });
      const map = here < N.length || links.some((l) => l.fresh) ? growMap(stars, links) : stars;
      settle(stars.map((s, i) => (s.x === undefined ? map[i] : s)), map);
    }
    known = new Set(links.map(linkName));
  }

  // The stars stand at `now` and belong at `map`: they glide over. Every strand remembers how its two stars stand to each other
  // there (x, y, and how long it is), and pulls only when that's no longer so.
  function settle(now, map) {
    let far = 0;
    N.forEach((s, i) => {
      if (!pos.has(s.n)) { s.x = now[i].x; s.y = now[i].y; } else if (pos.get(s.n) !== s) { s.x = pos.get(s.n).x; s.y = pos.get(s.n).y; }
      s.gx = map[i].x - now[i].x; s.gy = map[i].y - now[i].y; far = Math.max(far, Math.abs(s.gx), Math.abs(s.gy)); pos.set(s.n, s);
    });
    links.forEach((l) => { l.x = map[l.b].x - map[l.a].x; l.y = map[l.b].y - map[l.a].y; l.len = Math.min(Math.hypot(l.x, l.y), 3 * (ROOM[sizeOf(l.a)] + ROOM[sizeOf(l.b)])); });
    glide = far > 0.5 ? 0 : 1; still = false;
  }
  // what's left of the way: 1 at the start, 0 when they've arrived (slow, faster, slow)
  const left = () => 1 - glide * glide * (3 - 2 * glide);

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

  function pullAndPush(h, rest) {
    // two stars that aren't connected ease apart when one is put into the other's room. The star in your hand can be dropped onto others.
    const room = N.map((_, i) => ROOM[sizeOf(i)] * 0.9);
    for (let i = 0; i < N.length; i++) for (let j = i + 1; j < N.length; j++) {
      const a = N[i], b = N[j], dx = b.x - a.x, near = room[i] + room[j]; if (dx > near || dx < -near) continue;
      const dy = b.y - a.y; if (dy > near || dy < -near || i === h || j === h) continue;
      const d = Math.hypot(dx, dy) || 1; if (d >= near || links.some((l) => (l.a === i && l.b === j) || (l.a === j && l.b === i))) continue;
      const f = ((near - d) * 0.008) / d; a.vx -= dx * f; a.vy -= dy * f; b.vx += dx * f; b.vy += dy * f;
    }
    links.forEach((l) => {
      const { a, b } = l, A = N[a], B = N[b], hand = a === h || b === h;
      const wx = (B.gx - A.gx) * rest, wy = (B.gy - A.gy) * rest; // still to go, so nothing pulls on the way
      // the star in your hand can go around the ones it's connected to; its own single-link stars keep their places around it
      if (hand && (N[a === h ? b : a].deg > 1 || N[h].deg === 1)) {
        const dx = B.x - A.x, dy = B.y - A.y, d = Math.hypot(dx, dy);
        if (d > 1) { l.x = (dx / d) * l.len + wx; l.y = (dy / d) * l.len + wy; }
      }
      const k = (hand ? 0.012 : 0.004) * (l.fresh ? 1 - rest : 1); // pulled along a bit harder by the star you're moving
      const fx = (B.x - A.x - l.x + wx) * k, fy = (B.y - A.y - l.y + wy) * k; A.vx += fx; A.vy += fy; B.vx -= fx; B.vy -= fy;
    });
  }

  function physics(dt) {
    const h = held(), el = elastic();
    if (h < 0 && still) return;
    // stars on their way to a new place
    const was = left(); glide = Math.min(1, glide + (calm.matches ? 1 : dt / 1300)); const rest = left();
    if (was > rest) N.forEach((s, i) => { if (i !== h) { s.x += s.gx * (was - rest); s.y += s.gy * (was - rest); } });
    if (el) pullAndPush(h, rest); // elastic off: the star in your hand moves alone and stays exactly where you drop it
    let fast = 0;
    N.forEach((s, i) => {
      if (i === h) {
        const p = toW(mouse.x, mouse.y);
        if (el) {
          // the star trails your hand a touch and carries its speed, so you can fling it when you let go
          const nx = s.x + (p.x - s.x) * 0.45, ny = s.y + (p.y - s.y) * 0.45;
          s.vx = nx - s.x; s.vy = ny - s.y; s.x = nx; s.y = ny;
        } else { s.x = p.x; s.y = p.y; s.vx = s.vy = 0; }
      } else { s.vx *= 0.86; s.vy *= 0.86; s.x += s.vx; s.y += s.vy; fast = Math.max(fast, Math.abs(s.vx), Math.abs(s.vy)); }
    });
    still = h < 0 && glide === 1 && fast < 0.005;
  }

  // the star i was dropped onto j: connected, they ease to a free place next to each other
  function connect(i, j) {
    const el = elastic(), rest = left(), l = { a: i, b: j, x: 0, y: 0, fresh: true };
    // where the stars will come to rest: i's group is still swinging after your hand
    const now = N.map((s) => ({ x: s.x, y: s.y }));
    if (el) {
      const group = [i], seen = new Set(group); let mx = 0, my = 0;
      for (const p of group) for (const k of links) if (k.a === p || k.b === p) {
        const o = k.a === p ? k.b : k.a, way = k.a === p ? 1 : -1; if (seen.has(o)) continue; seen.add(o); group.push(o);
        now[o] = { x: now[p].x + way * (k.x - (N[k.b].gx - N[k.a].gx) * rest), y: now[p].y + way * (k.y - (N[k.b].gy - N[k.a].gy) * rest) };
      }
      for (const p of group) { mx += (N[p].x - now[p].x) / group.length; my += (N[p].y - now[p].y) / group.length; }
      for (const p of group) { now[p].x += mx; now[p].y += my; }
    }
    links.forEach((k) => { k.fresh = false; }); links.push(l); N[i].deg++; N[j].deg++; known.add(linkName(l));
    const stars = N.map((s, p) => ({ name: s.n, size: sizeOf(p), ...(p === i && !el ? {} : now[p]) })); // not elastic: only the star you dropped moves over
    settle(now, growMap(stars, el ? links : links.filter((k) => k === l || (k.a !== i && k.b !== i))));
    N[i].vx = N[i].vy = 0;
  }

  /* ---------- links: a double helix of light between two stars ---------- */
  // two strands (rose and blue-violet, the colours of the rings) twist around the line between the stars,
  // each made of a few thin beams. The side of the twist that faces you is brighter, so it reads as 3D;
  // the helix pinches into each star, turns slowly, and a few sparks travel along it.
  const STRANDS = [{ ph: 0, c: '255,128,178' }, { ph: Math.PI, c: '150,165,255' }];
  const BEAMS = [-1.1, 0, 1.1];
  // a spark: white in the middle, the colour of its strand around it
  const SPARKS = STRANDS.map(({ c }) => {
    const el = document.createElement('canvas'); el.width = el.height = 32; const x = el.getContext('2d'), gl = x.createRadialGradient(16, 16, 0, 16, 16, 16);
    gl.addColorStop(0, '#fff'); gl.addColorStop(0.4, `rgba(${c},0.3)`); gl.addColorStop(1, `rgba(${c},0)`);
    x.fillStyle = gl; x.fillRect(0, 0, 32, 32); return el;
  });
  // thousands of short bits of line a frame: the ones that look the same are collected and drawn in one go
  const bits = new Map(); // look → { path, style, width }
  const bit = (key, style, width) => { let b = bits.get(key); if (!b) bits.set(key, (b = { path: new Path2D(), style: style(), width })); return b.path; };
  function drawBits() {
    g.lineCap = 'round';
    for (const { path, style, width } of bits.values()) { g.strokeStyle = style; g.lineWidth = width; g.stroke(path); }
    bits.clear();
  }
  function helix(A, B, amp, on, seed, seen) {
    const dx = B.x - A.x, dy = B.y - A.y, L = Math.hypot(dx, dy);
    if (!(L >= 4) || !Number.isFinite(L) || !Number.isFinite(amp)) return; // also skips positions not settled yet (NaN)
    const nx = -dy / L, ny = dx / L;
    const n = Math.max(16, Math.min(150, Math.round(L / 5))), CH = 4; // points along the link, drawn in chunks of CH
    const turns = Math.max(1, L / cam.z / 180), flow = t * 0.7 + seed, boost = on ? 1.9 : 1;
    const at = (u, th, off) => { const env = Math.pow(Math.sin(Math.PI * u), 0.75), o = Math.sin(th) * amp * env + off * env;
      return [A.x + dx * u + nx * o, A.y + dy * u + ny * o]; };
    // a very faint straight core keeps the link readable when the helix is thin
    const core = bit(`core${boost}`, () => `rgba(225,230,255,${0.05 * boost})`, 0.6); core.moveTo(A.x, A.y); core.lineTo(B.x, B.y);
    STRANDS.forEach((s, si) => {
      for (const beam of BEAMS) {
        const wide = beam === 0;
        for (let i0 = 0; i0 < n; i0 += CH) {
          const i1 = Math.min(n, i0 + CH), um = (i0 + i1) / 2 / n;
          const thm = um * turns * 6.283 + flow + s.ph;
          const depth = Math.round(4 * (0.5 + 0.5 * Math.cos(thm))) / 4; // 1 = in front, 0 = behind
          const fade = Math.round(4 * Math.pow(Math.sin(Math.PI * um), 0.4)) / 4; // softer right at the stars
          const p = bit(si + (wide ? 'w' : 'n') + depth + fade + boost, () => `rgba(${s.c},${(wide ? 0.34 : 0.16) * (0.25 + 0.75 * depth) * fade * boost})`, (wide ? 1.1 : 0.6) * (0.7 + 0.6 * depth));
          for (let i = i0; i <= i1; i++) {
            const u = i / n, [x, y] = at(u, u * turns * 6.283 + flow + s.ph + beam * 0.16, beam * 1.4);
            i === i0 ? p.moveTo(x, y) : p.lineTo(x, y);
          }
        }
      }
      // soft wide glow under the strand; from far away you wouldn't see it (and with hundreds of strands it costs a lot)
      const haze = 0.05 * smooth(0.32, 0.6, cam.z) * boost, glow = haze && bit(si + 'glow' + boost, () => `rgba(${s.c},${haze})`, 5);
      if (glow) for (let i = 0; i <= n; i += 2) { const u = i / n, [x, y] = at(u, u * turns * 6.283 + flow + s.ph, 0); i ? glow.lineTo(x, y) : glow.moveTo(x, y); }
      // sparks travelling along the strand
      for (let k = 0; k < 2; k++) {
        const u = (((t * 0.06 + k / 2 + seed * 0.37 + s.ph * 0.1) % 1) + 1) % 1, th = u * turns * 6.283 + flow + s.ph;
        const [x, y] = at(u, th, 0), d = 0.5 + 0.5 * Math.cos(th), r = (2.4 + 2 * d) * 2.2;
        g.globalAlpha = Math.min(1, (0.35 + 0.45 * d) * Math.sin(Math.PI * u) * boost) * seen;
        g.drawImage(SPARKS[si], x - r, y - r, r * 2, r * 2);
      }
    });
  }

  /* ---------- the camera ---------- */
  // where it has to be to show the whole map
  function framed() {
    const xs = N.map((s) => s.x + s.gx * left()), ys = N.map((s) => s.y + s.gy * left()); if (!N.length) return { x: 0, y: 0, z: 1 };
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, z: Math.min(1, Math.max(ZOOM[0], Math.min((W() - 200) / (x1 - x0), (H() - 220) / (y1 - y0)))) };
  }

  let last = 0;
  function frame() {
    if (!running) return;
    const now = performance.now(), dt = Math.min(50, now - last); last = now;
    t += 0.016; physics(dt);
    if (trip) {
      const u = Math.min(1, (now - trip.at) / 400), e = 1 - (1 - u) ** 3, { from: a, to: b } = trip;
      cam = { x: a.x + (b.x - a.x) * e, y: a.y + (b.y - a.y) * e, z: a.z * (b.z / a.z) ** e }; if (u === 1) trip = null;
    }
    const seen = calm.matches ? 1 : smooth(0, 450, now - born); // the stars come out quietly when you open the Universe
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
      helix(A, B, amp, on, (N[a].v ^ N[b].v) % 628 / 100, seen);
    });
    g.globalAlpha = seen; drawBits();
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
      g.globalAlpha = Math.min(1, tw * (hot ? 1.15 : 1)) * seen;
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
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = seen;
    N.forEach((s, i) => {
      const big = rad(i) >= R.medium, on = i === hover || i === hd; if (!(big || on || cam.z > 1.6)) return;
      const p = toS(s.x, s.y);
      g.font = `${on ? 500 : 400} ${big ? 13 : 11.5}px Inter`; g.textAlign = 'center';
      g.fillStyle = `rgba(255,255,255,${on ? 0.95 : big ? 0.55 : 0.4})`;
      // the name sits just below the ring of gas, not on top of it
      const sz = sizeOf(i), below = S[sz] * 0.74 * Math.max(ZMIN[sz], zbase) + 8;
      g.fillText(s.n, p.x, p.y + below + 16);
    });
    g.globalAlpha = 1;
    if (hd >= 0 && hover >= 0 && hover !== hd) {
      const p = toS(N[hover].x, N[hover].y);
      g.font = '500 11px Inter'; g.fillStyle = 'rgba(255,255,255,.6)';
      g.fillText('release to connect', p.x, p.y - (rad(hover) * 2.4 + 18) * zs);
    }
    requestAnimationFrame(frame);
  }

  sky.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    trip = null;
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
      if (drag.moved && !elastic()) { // this is how it stands to its connected stars from now on
        N[i].gx = N[i].gy = 0;
        for (const l of links) if (l.a === i || l.b === i) { const A = N[l.a], B = N[l.b]; l.x = B.x + B.gx * left() - A.x - A.gx * left(); l.y = B.y + B.gy * left() - A.y - A.gy * left(); }
      } else if (drag.moved) { N[i].vx *= 0.9; N[i].vy *= 0.9; } // fling: keeps most of its speed, then glides out
      if (!drag.moved) onOpen(N[i].n);
      else if (j >= 0 && !links.some((l) => (l.a === i && l.b === j) || (l.a === j && l.b === i))) {
        drag = null; connect(i, j);
        onConnect(N[i].n, N[j].n);
      }
    }
    drag = null; sky.style.cursor = 'grab';
  });
  sky.addEventListener('wheel', (e) => {
    e.preventDefault(); trip = null;
    const before = toW(e.clientX, e.clientY);
    cam.z = Math.min(ZOOM[1], Math.max(ZOOM[0], cam.z * Math.exp(-e.deltaY * 0.0012)));
    const after = toW(e.clientX, e.clientY); cam.x += before.x - after.x; cam.y += before.y - after.y;
  }, { passive: false });
  sky.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const i = hit(e.clientX, e.clientY); if (i < 0) return;
    const name = N[i].n, cur = manual[name] || 'auto';
    showMenu(e.clientX, e.clientY, name, ['auto', 'small', 'medium', 'big'].map((s) => ({
      label: s[0].toUpperCase() + s.slice(1) + (s === 'auto' ? ` (${autoSize(N[i].deg)})` : ''),
      check: cur === s,
      run: () => { if (s === 'auto') delete manual[name]; else manual[name] = s; still = false; onSize(manual); },
    })));
  });

  return {
    setData,
    start() { if (!running) { running = true; born = last = performance.now(); frame(); } },
    // whatever is still swinging or on its way comes to rest at once, so it isn't kept in the middle of a move
    stop() { running = false; drag = null; for (const end = performance.now() + 60; !still && performance.now() < end;) physics(50); },
    // back to the whole map; the wheel or a drag takes over at any moment
    center() { if (calm.matches) cam = framed(); else trip = { from: cam, to: framed(), at: performance.now() }; },
  };
}
