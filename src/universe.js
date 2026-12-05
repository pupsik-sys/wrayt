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

export function createUniverse(sky, { onOpen, onConnect, onSize, showMenu }) {
  const g = sky.getContext('2d');
  let N = [], links = [], manual = {};
  const pos = new Map(); // keep star positions between refreshes
  let cam = { x: 0, y: 0, z: 1 }, t = 0, hover = -1, drag = null, mouse = { x: 0, y: 0 }, running = false;
  let bg = null, sprites = new Map(), twinklers = [];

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
    bg = null; sprites.clear();
  }
  resize(); addEventListener('resize', resize);

  // draw a layer that wraps around, moving a little with the camera (parallax)
  function tiled(c, f, drift) {
    const w = W(), h = H();
    let ox = (-(cam.x * f) - drift) % w, oy = (-(cam.y * f)) % h;
    if (ox > 0) ox -= w; if (oy > 0) oy -= h;
    for (let x = ox; x < w; x += w) for (let y = oy; y < h; y += h) g.drawImage(c, x, y, w, h);
  }

  /* ---------- note stars: layered glow, grain, a coloured shell and light spikes ---------- */
  function sprite(size, tint) {
    const key = size + tint;
    if (sprites.has(key)) return sprites.get(key);
    const d = devicePixelRatio, r = R[size], m = r / R.small;
    const fog = 14 + m * m * 9, S = Math.ceil(fog * 2.4);
    const c = document.createElement('canvas'); c.width = c.height = S * 2 * d;
    const x = c.getContext('2d'); x.scale(d, d); x.translate(S, S);
    x.globalCompositeOperation = 'lighter';
    const [cr, cg, cb] = TINTS[tint];
    const rnd = rng(hash(key));
    // outer haze in the star's colour
    let gr = x.createRadialGradient(0, 0, 0, 0, 0, fog * 1.25);
    const a = Math.min(0.1 + m * 0.06, 0.36);
    gr.addColorStop(0, `rgba(${cr},${cg},${cb},${a})`); gr.addColorStop(0.25, `rgba(${cr},${cg},${cb},${a * 0.42})`);
    gr.addColorStop(0.6, `rgba(${cr - 40},${cg - 40},${cb},${a * 0.12})`); gr.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = gr; x.beginPath(); x.arc(0, 0, fog * 1.25, 0, 7); x.fill();
    // bigger stars: a faint glowing shell (violet/rose), like gas thrown off around a giant
    if (m > 1.5) {
      gr = x.createRadialGradient(0, 0, fog * 0.35, 0, 0, fog * 1.05);
      gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(0.55, `rgba(150,110,235,${0.05 + m * 0.012})`);
      gr.addColorStop(0.8, `rgba(220,90,140,${0.03 + m * 0.006})`); gr.addColorStop(1, 'rgba(0,0,0,0)');
      x.fillStyle = gr; x.beginPath(); x.arc(0, 0, fog * 1.05, 0, 7); x.fill();
    }
    // grain: tiny specks give the glow texture and depth
    const specks = Math.round(30 + m * 45);
    for (let k = 0; k < specks; k++) {
      const rr = Math.pow(rnd(), 0.7) * fog, th = rnd() * 6.283;
      x.fillStyle = `rgba(${cr},${cg},${cb},${(0.04 + rnd() * 0.1) * (1 - rr / fog)})`;
      x.fillRect(Math.cos(th) * rr, Math.sin(th) * rr, 0.8, 0.8);
    }
    // light spikes (horizontal + vertical, a fainter diagonal pair on the big ones)
    const core = 2.2 + r * 0.25, spike = core * (2.5 + m * 1.6);
    const ray = (ang, len, al, wdt) => {
      x.save(); x.rotate(ang);
      const lg = x.createLinearGradient(-len, 0, len, 0);
      lg.addColorStop(0, 'rgba(255,255,255,0)'); lg.addColorStop(0.5, `rgba(255,255,255,${al})`); lg.addColorStop(1, 'rgba(255,255,255,0)');
      x.fillStyle = lg; x.fillRect(-len, -wdt / 2, len * 2, wdt); x.restore();
    };
    ray(0, spike, 0.55, 0.9); ray(Math.PI / 2, spike, 0.55, 0.9);
    if (m > 1.5) { ray(Math.PI / 4, spike * 0.45, 0.18, 0.6); ray(-Math.PI / 4, spike * 0.45, 0.18, 0.6); }
    // inner glow + white-hot core
    gr = x.createRadialGradient(0, 0, 0, 0, 0, core * 3.2);
    gr.addColorStop(0, 'rgba(255,255,255,.9)'); gr.addColorStop(0.3, `rgba(${cr},${cg},${cb},.45)`); gr.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = gr; x.beginPath(); x.arc(0, 0, core * 3.2, 0, 7); x.fill();
    gr = x.createRadialGradient(0, 0, 0, 0, 0, core * 1.3);
    gr.addColorStop(0, '#fff'); gr.addColorStop(0.6, 'rgba(255,255,255,.85)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = gr; x.beginPath(); x.arc(0, 0, core * 1.3, 0, 7); x.fill();
    const out = { c, S };
    sprites.set(key, out);
    return out;
  }

  function setData(notes, manualSizes, parentMap = {}) {
    manual = manualSizes || {};
    const idx = new Map(notes.map((n, i) => [n.name.toLowerCase(), i]));
    N = notes.map((n) => {
      const p = pos.get(n.name) || { x: (Math.random() - 0.5) * 500, y: (Math.random() - 0.5) * 500 };
      return { n: n.name, x: p.x, y: p.y, vx: 0, vy: 0, ph: Math.random() * 6.28, deg: 0, tint: hash(n.name) % TINTS.length };
    });
    const seen = new Set(); links = [];
    const add = (a, b) => {
      if (a === undefined || b === undefined || a === b) return;
      const key = a < b ? a + ':' + b : b + ':' + a;
      if (seen.has(key)) return;
      seen.add(key); links.push({ a, b }); N[a].deg++; N[b].deg++;
    };
    notes.forEach((n, a) => {
      for (const m of n.text.matchAll(/\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g)) add(a, idx.get(m[1].trim().toLowerCase()));
    });
    // subnotes are always connected to their parent
    for (const [child, parent] of Object.entries(parentMap)) add(idx.get(child.toLowerCase()), idx.get(String(parent).toLowerCase()));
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
    const h = held();
    for (let i = 0; i < N.length; i++) for (let j = i + 1; j < N.length; j++) {
      if (i === h || j === h) continue; // the star in your hand can be dropped onto others
      const a = N[i], b = N[j]; const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1;
      const f = 2600 / (d * d); a.vx -= (dx / d) * f; a.vy -= (dy / d) * f; b.vx += (dx / d) * f; b.vy += (dy / d) * f;
    }
    links.forEach(({ a, b }) => {
      const A = N[a], B = N[b]; const dx = B.x - A.x, dy = B.y - A.y, d = Math.hypot(dx, dy) || 1;
      const k = a === h || b === h ? 0.012 : 0.004; // pulled along a bit harder by the star you're moving
      const f = (d - 110) * k; A.vx += (dx / d) * f; A.vy += (dy / d) * f; B.vx -= (dx / d) * f; B.vy -= (dy / d) * f;
    });
    N.forEach((s, i) => {
      if (i === h) { const p = toW(mouse.x, mouse.y); s.x = p.x; s.y = p.y; s.vx = s.vy = 0; }
      else { s.vx -= s.x * 0.0004; s.vy -= s.y * 0.0004; s.vx *= 0.86; s.vy *= 0.86; s.x += s.vx; s.y += s.vy; }
      pos.set(s.n, { x: s.x, y: s.y });
    });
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
    links.forEach(({ a, b }) => {
      const A = toS(N[a].x, N[a].y), B = toS(N[b].x, N[b].y); const on = hover === a || hover === b || hd === a || hd === b;
      const gr = g.createLinearGradient(A.x, A.y, B.x, B.y);
      gr.addColorStop(0, `rgba(225,230,255,${on ? 0.38 : 0.1})`); gr.addColorStop(0.5, `rgba(225,230,255,${on ? 0.18 : 0.04})`); gr.addColorStop(1, `rgba(225,230,255,${on ? 0.38 : 0.1})`);
      g.strokeStyle = gr; g.lineWidth = on ? 1 : 0.7; g.beginPath(); g.moveTo(A.x, A.y); g.lineTo(B.x, B.y); g.stroke();
    });
    // stars
    const zs = Math.min(1.8, Math.max(0.5, Math.pow(cam.z, 0.7)));
    N.forEach((s, i) => {
      const p = toS(s.x, s.y), sp = sprite(sizeOf(i), s.tint);
      const tw = 0.84 + 0.16 * Math.sin(t * 1.3 + s.ph);
      const hot = i === hover || i === hd, half = sp.S * zs * (hot ? 1.12 : 1);
      g.globalAlpha = Math.min(1, tw * (hot ? 1.15 : 1));
      g.drawImage(sp.c, p.x - half, p.y - half, half * 2, half * 2);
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
      g.fillText(s.n, p.x, p.y + rad(i) * 2.2 * Math.sqrt(cam.z) + 16);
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
