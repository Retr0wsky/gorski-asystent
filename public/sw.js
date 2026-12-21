// Service worker: interfejs aplikacji działa offline (dane map są cache'owane w IndexedDB).
const CACHE = 'ga-shell-v2';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) =>
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  ),
);
self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  const offline = () => new Response('Brak połączenia z internetem.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  if (url.pathname.includes('/assets/')) {
    // pliki z hashem w nazwie się nie zmieniają – najpierw kopia
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then(save(req)).catch(offline)));
    return;
  }
  // strona i pozostałe pliki – najpierw sieć, w razie braku kopia
  e.respondWith(
    fetch(req)
      .then(save(req))
      .catch(() =>
        caches
          .match(req)
          .then((hit) => hit || (req.mode === 'navigate' ? caches.match(new URL('./', self.registration.scope).href) : undefined))
          .then((hit) => hit || offline()),
      ),
  );
});
const save = (req) => (res) => {
  if (res && res.ok) {
    const copy = res.clone();
    caches.open(CACHE).then((c) => c.put(req, copy));
  }
  return res;
};
