// Universe: notes as foggy stars, [[links]] as faint lines.
// Star size = glow magnitude. Auto from connection count, or manual override.
export const R = { small: 4, medium: 8, big: 15 };

export function createUniverse(sky, { onOpen, onConnect, onSize, showMenu }) {
  const g = sky.getContext('2d');
  let N = [], links = [], manual = {};
  const pos = new Map(); // keep star positions between refreshes
  let cam = { x: 0, y: 0, z: 1 }, t = 0, hover = -1, drag = null, mouse = { x: 0, y: 0 }, running = false, dust = [];

  const W = () => innerWidth, H = () => innerHeight;
  const deg = (i) => N[i].deg;
  const autoSize = (i) => (deg(i) >= 6 ? 'big' : deg(i) >= 3 ? 'medium' : 'small');
  const sizeOf = (i) => manual[N[i].n] || autoSize(i);
  const rad = (i) => R[sizeOf(i)];

  function resize() {
    const d = devicePixelRatio;
    sky.width = W() * d; sky.height = H() * d; sky.style.width = W() + 'px'; sky.style.height = H() + 'px';
    g.setTransform(d, 0, 0, d, 0, 0);
    dust = Array.from({ length: Math.round((W() * H()) / 2200) }, () => ({
      x: Math.random() * W(), y: Math.random() * H(), r: Math.random() * 0.9 + 0.1, a: Math.random() * 0.35 + 0.05, p: Math.random() * 6,
    }));
  }
  resize(); addEventListener('resize', resize);

  function setData(notes, manualSizes, parentMap = {}) {
    manual = manualSizes || {};
    const idx = new Map(notes.map((n, i) => [n.name.toLowerCase(), i]));
    N = notes.map((n) => {
      const p = pos.get(n.name) || { x: (Math.random() - 0.5) * 500, y: (Math.random() - 0.5) * 500 };
      return { n: n.name, x: p.x, y: p.y, vx: 0, vy: 0, ph: Math.random() * 6.28, deg: 0 };
    });
    const seen = new Set(); links = [];
    notes.forEach((n, a) => {
      for (const m of n.text.matchAll(/\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g)) {
        const b = idx.get(m[1].trim().toLowerCase());
        if (b === undefined || b === a) continue;
        const key = a < b ? a + ':' + b : b + ':' + a;
        if (seen.has(key)) continue;
        seen.add(key); links.push({ a, b }); N[a].deg++; N[b].deg++;
      }
    });
    // subnotes are always connected to their parent
    for (const [child, parent] of Object.entries(parentMap)) {
      const a = idx.get(child.toLowerCase()), b = idx.get(String(parent).toLowerCase());
      if (a === undefined || b === undefined || a === b) continue;
      const key = a < b ? a + ':' + b : b + ':' + a;
      if (seen.has(key)) continue;
      seen.add(key); links.push({ a, b }); N[a].deg++; N[b].deg++;
    }
  }

  const toW = (x, y) => ({ x: (x - W() / 2) / cam.z + cam.x, y: (y - H() / 2) / cam.z + cam.y });
  const toS = (x, y) => ({ x: (x - cam.x) * cam.z + W() / 2, y: (y - cam.y) * cam.z + H() / 2 });
  function hit(sx, sy) {
    const p = toW(sx, sy); let best = -1, bd = 1e9;
    N.forEach((s, i) => {
      const d = Math.hypot(s.x - p.x, s.y - p.y);
      if (d < Math.max(rad(i) * 2.2, 14) / Math.min(cam.z, 1) && d < bd) { bd = d; best = i; }
    });
    return best;
  }

  function physics() {
    for (let i = 0; i < N.length; i++) for (let j = i + 1; j < N.length; j++) {
      const a = N[i], b = N[j]; const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1;
      const f = 2600 / (d * d); a.vx -= (dx / d) * f; a.vy -= (dy / d) * f; b.vx += (dx / d) * f; b.vy += (dy / d) * f;
    }
    links.forEach(({ a, b }) => {
      const A = N[a], B = N[b]; const dx = B.x - A.x, dy = B.y - A.y, d = Math.hypot(dx, dy) || 1;
      const f = (d - 110) * 0.004; A.vx += (dx / d) * f; A.vy += (dy / d) * f; B.vx -= (dx / d) * f; B.vy -= (dy / d) * f;
    });
    N.forEach((s) => {
      s.vx -= s.x * 0.0008; s.vy -= s.y * 0.0008; s.vx *= 0.86; s.vy *= 0.86; s.x += s.vx; s.y += s.vy;
      pos.set(s.n, { x: s.x, y: s.y });
    });
  }

  function star(x, y, r, tw, hot) {
    const m = r / R.small;
    const fog = (14 + m * m * 9) * (hot ? 1.15 : 1) * Math.min(cam.z, 1.6);
    const a = Math.min(0.12 + m * 0.07, 0.42) * tw;
    let gr = g.createRadialGradient(x, y, 0, x, y, fog);
    gr.addColorStop(0, `rgba(255,255,255,${a})`); gr.addColorStop(0.18, `rgba(230,235,255,${a * 0.45})`);
    gr.addColorStop(0.5, `rgba(215,222,255,${a * 0.12})`); gr.addColorStop(1, 'rgba(200,210,255,0)');
    g.fillStyle = gr; g.beginPath(); g.arc(x, y, fog, 0, 7); g.fill();
    const core = (2.2 + r * 0.25) * Math.sqrt(cam.z);
    gr = g.createRadialGradient(x, y, 0, x, y, core * 1.8);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.5, `rgba(255,255,255,${0.6 * tw})`); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.beginPath(); g.arc(x, y, core * 1.8, 0, 7); g.fill();
  }

  function frame() {
    if (!running) return;
    t += 0.016; physics();
    g.fillStyle = '#000'; g.fillRect(0, 0, W(), H());
    dust.forEach((d) => {
      g.fillStyle = `rgba(255,255,255,${d.a * (0.7 + 0.3 * Math.sin(t * 0.8 + d.p))})`;
      g.fillRect(d.x - cam.x * 0.03, d.y - cam.y * 0.03, d.r, d.r);
    });
    g.globalCompositeOperation = 'lighter';
    links.forEach(({ a, b }) => {
      const A = toS(N[a].x, N[a].y), B = toS(N[b].x, N[b].y); const on = hover === a || hover === b;
      const gr = g.createLinearGradient(A.x, A.y, B.x, B.y);
      gr.addColorStop(0, `rgba(255,255,255,${on ? 0.35 : 0.09})`); gr.addColorStop(0.5, `rgba(255,255,255,${on ? 0.18 : 0.035})`); gr.addColorStop(1, `rgba(255,255,255,${on ? 0.35 : 0.09})`);
      g.strokeStyle = gr; g.lineWidth = on ? 1 : 0.7; g.beginPath(); g.moveTo(A.x, A.y); g.lineTo(B.x, B.y); g.stroke();
    });
    if (drag && drag.type === 'link' && drag.moved) {
      const A = toS(N[drag.i].x, N[drag.i].y);
      g.strokeStyle = 'rgba(255,255,255,.5)'; g.setLineDash([4, 6]); g.beginPath(); g.moveTo(A.x, A.y); g.lineTo(mouse.x, mouse.y); g.stroke(); g.setLineDash([]);
    }
    N.forEach((s, i) => { const p = toS(s.x, s.y); star(p.x, p.y, rad(i), 0.82 + 0.18 * Math.sin(t * 1.3 + s.ph), i === hover); });
    g.globalCompositeOperation = 'source-over';
    N.forEach((s, i) => {
      const big = rad(i) >= R.medium; if (!(big || i === hover || cam.z > 1.6)) return;
      const p = toS(s.x, s.y);
      g.font = `${i === hover ? 500 : 400} ${big ? 13 : 11.5}px Inter`; g.textAlign = 'center';
      g.fillStyle = `rgba(255,255,255,${i === hover ? 0.95 : big ? 0.55 : 0.4})`;
      g.fillText(s.n, p.x, p.y + rad(i) * 2.2 * Math.sqrt(cam.z) + 16);
    });
    requestAnimationFrame(frame);
  }

  sky.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const i = hit(e.clientX, e.clientY);
    drag = i >= 0 ? { type: 'link', i, sx: e.clientX, sy: e.clientY, moved: false } : { type: 'pan', sx: e.clientX, sy: e.clientY, cx: cam.x, cy: cam.y };
    sky.setPointerCapture(e.pointerId);
  });
  sky.addEventListener('pointermove', (e) => {
    mouse = { x: e.clientX, y: e.clientY };
    if (drag && drag.type === 'pan') {
      cam.x = drag.cx - (e.clientX - drag.sx) / cam.z; cam.y = drag.cy - (e.clientY - drag.sy) / cam.z; sky.style.cursor = 'grabbing';
    } else {
      if (drag) drag.moved ||= Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > 6;
      hover = hit(e.clientX, e.clientY); sky.style.cursor = hover >= 0 ? 'pointer' : 'grab';
    }
  });
  sky.addEventListener('pointerup', (e) => {
    if (drag && drag.type === 'link') {
      const j = hit(e.clientX, e.clientY);
      if (!drag.moved) onOpen(N[drag.i].n);
      else if (j >= 0 && j !== drag.i && !links.some((l) => (l.a === drag.i && l.b === j) || (l.a === j && l.b === drag.i))) {
        links.push({ a: drag.i, b: j }); N[drag.i].deg++; N[j].deg++;
        onConnect(N[drag.i].n, N[j].n);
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
