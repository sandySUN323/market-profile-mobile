const CACHE = 'sidu-mobile-0.5.1-r1';
const APP_SHELL = [
  './', './index.html', './app.css', './app.css?v=051',
  './js/app.js', './js/app.js?v=051', './js/data.js', './js/engine.js',
  './data/xiaoming.json',
  './manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png',
  './icons/apple-touch-icon.png', './icons/icon-maskable-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // Explicit reload avoids a conditional 304 from the browser HTTP cache,
    // which would make cache.addAll reject a partially filled shell.
    for (const path of APP_SHELL) {
      const response = await fetch(new Request(path, { cache: 'reload' }));
      if (!response.ok) throw new Error(`Shell asset failed: ${path} (${response.status})`);
      await cache.put(path, response);
    }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    const upgraded = keys.some((key) => key.startsWith('sidu-mobile-') && key !== CACHE);
    await Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)));
    await self.clients.claim();
    if (upgraded) {
      // Installed v0.4/v0.5 home-screen pages cache their old HTML and do not
      // listen for a worker change. Reload them once after activation so the
      // newly deployed fourth section appears without reinstalling the app.
      const pages = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const page of pages.filter((item) => item.url.startsWith(self.registration.scope))) {
        // Do not await navigate() here: its new document needs this worker to
        // finish activating before its fetch events can run.
        page.navigate(page.url).catch(() => null);
      }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  // Quote requests go directly to the network and are never served from cache.
  if (url.origin !== self.location.origin) return;
  // 小明盘后 changes after publication: always ask the network first, but
  // keep the last known static snapshot so the installed app can still be read
  // offline and can show its original publish time.
  if (url.pathname.endsWith('/data/xiaoming.json')) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) caches.open(CACHE).then((cache) => cache.put(request, response.clone()));
          return response;
        })
        .catch(() => caches.match(request).then((cached) => cached || new Response(
          JSON.stringify({ items: [] }),
          { status: 503, headers: { 'Content-Type': 'application/json; charset=utf-8' } },
        ))),
    );
    return;
  }
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => caches.match('./index.html')),
    );
    return;
  }
  event.respondWith(
    caches.match(request).then((cached) => cached || fetch(request).then((response) => {
      if (response.ok) {
        const copy = response.clone();
        caches.open(CACHE).then((cache) => cache.put(request, copy));
      }
      return response;
    })),
  );
});
