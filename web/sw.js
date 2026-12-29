// Keeps the app opening without signal, and shows notifications.
// The server writes a fingerprint of all app files here, so a new release fetches everything afresh, as one set.
const V = '__VERSION__', SHELL = 'shell-' + V, MAP = 'map-1';
const FILES = ['./', 'app.css', 'app.js', 'engine.js', 'guide.js', 'ops.js', 'map.js', 'views.js', 'manifest.webmanifest', 'fonts/figtree-l.woff2', 'fonts/figtree-x.woff2', 'icons/icon.svg', 'icons/icon-192.png', 'icons/badge-96.png', 'vendor/maplibre-gl.css', 'vendor/maplibre-gl.mjs', 'vendor/maplibre-gl-worker.mjs'];

self.addEventListener('install', e => e.waitUntil((async () => {
  const c = await caches.open(SHELL);
  await Promise.all(FILES.map(async f => { const r = await fetch(f, { cache: 'no-cache' }); if (r.ok && !r.redirected) await c.put(f, r); else if (f !== './') throw new Error(f + ' ' + r.status); }));
  await self.skipWaiting();
})()));
self.addEventListener('activate', e => e.waitUntil((async () => {
  let update = false;
  for (const k of await caches.keys()) if (k.startsWith('shell-') && k !== SHELL) update = await caches.delete(k) || update;
  await self.clients.claim();
  if (!update) return;
  // An open page still runs the old code, which may not understand the plan any more. One that answers looks after
  // itself (see app.js), one that does not is opened again. Not awaited: a page waits for this worker to be ready.
  await Promise.all((await self.clients.matchAll({ type: 'window' })).map(async w => { if (!(await answers(w))) w.navigate(w.url).catch(() => {}); }));
})()));
const answers = w => new Promise(yes => { const c = new MessageChannel(), end = v => { c.port1.close(); yes(v); }; c.port1.onmessage = () => end(true); setTimeout(() => end(false), 1500); w.postMessage('new version', [c.port2]); });

const soon = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('slow')), ms))]);
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (u.hostname === 'tiles.openfreemap.org') return e.respondWith(tile(e.request, u));
  if (u.origin !== location.origin || u.pathname.startsWith('/api/')) return;
  if (e.request.mode === 'navigate') {
    if (u.pathname !== '/' && u.pathname !== '/index.html') return;
    return e.respondWith((async () => {
      const c = await caches.open(SHELL);
      try { const r = await soon(fetch(e.request), 4000); if (r.ok && !r.redirected) c.put('./', r.clone()); return r; } catch { return (await c.match('./')) || Response.error(); }
    })());
  }
  e.respondWith((async () => (await (await caches.open(SHELL)).match(e.request, { ignoreSearch: true })) || fetch(e.request))());
});
/* Street tiles never change under one address, so the kept copy wins. The list of addresses is asked for first. */
async function tile(req, u) {
  const c = await caches.open(MAP);
  if (u.pathname === '/planet') {
    try { const r = await soon(fetch(req), 5000); if (r.ok) c.put(req, r.clone()); return r; } catch { return (await c.match(req)) || Response.error(); }
  }
  const hit = await c.match(req);
  if (hit) return hit;
  const r = await fetch(req);
  if (r.ok) { c.put(req, r.clone()).then(() => tidy(c)); }
  return r;
}
let last = 0;
async function tidy(c) {
  if (Date.now() - last < 60000) return;
  last = Date.now();
  const keys = await c.keys();
  if (keys.length > 900) for (const k of keys.slice(0, keys.length - 700)) if (!/planet$|fonts/.test(k.url)) await c.delete(k);
}

self.addEventListener('push', e => e.waitUntil((async () => {
  let a = {};
  try { a = await (await soon(fetch('api/alert', { credentials: 'same-origin' }), 12000)).json(); } catch { /* no signal: say the least */ }
  await self.registration.showNotification(a.title || 'Your plan changed', { body: a.body || 'Open it to see what is new.', tag: a.tag || 'plan', renotify: true, icon: 'icons/icon-192.png', badge: 'icons/badge-96.png', data: { url: a.url || './' }, vibrate: [120, 60, 120] });
  for (const w of await self.clients.matchAll({ type: 'window' })) w.postMessage('refresh');
})()));
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window' });
    if (all[0]) { all[0].postMessage('alerts'); return all[0].focus(); }
    return self.clients.openWindow(e.notification.data.url + (e.notification.data.url.includes('?') ? '&' : '?') + 'tab=delays');
  })());
});
