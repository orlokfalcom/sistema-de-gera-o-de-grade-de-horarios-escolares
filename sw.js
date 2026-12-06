const CACHE_NAME = 'hei-escolar-v5';
const APP_SHELL = [
  './',
  './index.html',
  './manifest.json',
  './static/logo.svg',
  './static/style.css',
  './static/auth.js',
  './static/engine.js',
  './static/storage.js',
  './static/excel.js',
  './static/tools.js',
  './static/app.js',
  './static/help.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.pathname.startsWith('/api/')) return;

  // Network-first para HTML e ativos locais (evita servir scripts antigos de login em cache)
  if (url.origin === self.location.origin) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, clone)).catch(() => {});
          }
          return res;
        })
        .catch(() =>
          caches.match(req).then((r) => {
            if (r) return r;
            if (req.mode === 'navigate' || req.destination === 'document') {
              return caches.match('./index.html');
            }
            return undefined;
          })
        )
    );
    return;
  }

  event.respondWith(
    caches.match(req).then((cached) => cached || fetch(req))
  );
});
