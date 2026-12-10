/* MNS Tours — driver app service worker: makes it installable and opens the last version without internet.
   Pages are fetched fresh when online (network first). Calls to the worker are never cached. */
const CACHE = 'mns-driver-v2';
const FILES = ['./', './index.html', './manifest.json', '../engine.js', '../logo-192.png', '../logo.png', '../favicon.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x.startsWith('mns-driver-') && x !== CACHE).map(x => caches.delete(x)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(fetch(e.request).then(res => { const c = res.clone(); caches.open(CACHE).then(x => x.put(e.request, c)); return res; })
    .catch(() => caches.match(e.request, { ignoreSearch: true })));
});
