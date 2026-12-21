// Prosty service worker: działa offline dla interfejsu aplikacji (dane map pobierane są online i cache'owane w IndexedDB)
const CACHE = 'ga-shell-v1';
self.addEventListener('install', (e) => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // strona: najpierw sieć, potem kopia; pliki z hashem: najpierw kopia
  const isAsset = url.pathname.includes('/assets/');
  e.respondWith(
    (isAsset
      ? caches.match(e.request).then((hit) => hit || fetch(e.request).then((r) => put(e.request, r)))
      : fetch(e.request).then((r) => put(e.request, r)).catch(() => caches.match(e.request).then((hit) => hit || caches.match('./')))
    ),
  );
});
function put(req, res) {
  if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
  return res;
}
