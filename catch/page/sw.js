// So the page opens at once, and without a connection: the files are kept on the phone and renewed quietly behind it.
const NAME = 'catch-1', FILES = ['./', 'page.css', 'page.js', 'seal.js', 'icon.png', 'inter-400.woff2', 'inter-500.woff2'];
self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(caches.open(NAME).then((c) => c.addAll(FILES))); });
self.addEventListener('activate', (e) => e.waitUntil(Promise.all([clients.claim(), caches.keys().then((all) => Promise.all(all.filter((n) => n.startsWith('catch-') && n !== NAME).map((n) => caches.delete(n))))])));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET' || u.origin !== location.origin || !u.pathname.startsWith('/catch/')) return; // never the thoughts themselves
  e.respondWith(caches.open(NAME).then(async (c) => {
    const page = e.request.mode === 'navigate' ? './' : e.request, kept = await c.match(page);
    const fresh = fetch(e.request).then((r) => { if (r.ok && !r.redirected) return c.put(page, r.clone()).then(() => r); return r; });
    if (kept) { e.waitUntil(fresh.catch(() => {})); return kept; } return fresh;
  }));
});
