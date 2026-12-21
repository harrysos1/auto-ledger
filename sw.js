const CACHE_NAME = 'auto-ledger-v34';
const STATIC_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './assets/css/styles.css',
  './assets/vendor/chart.umd.min.js',
  './assets/js/shared-core.js',
  './assets/js/config.js',
  './assets/js/parser-core.js',
  './assets/js/ocr.js',
  './assets/js/demo-data.js',
  './assets/js/api.js',
  './assets/js/charts.js',
  './assets/js/exporter.js',
  './assets/js/state.js',
  './assets/js/collapsible.js',
  './assets/js/components/modals.js',
  './assets/js/components/m3-modals.js',
  './assets/js/views/overview.js',
  './assets/js/views/ledger.js',
  './assets/js/views/analytics.js',
  './assets/js/views/settings.js',
  './assets/js/app.js',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './assets/icons/apple-touch-icon.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  // Network-first for Apps Script or external APIs
  if (url.hostname.includes('script.google.com') || url.hostname.includes('script.googleusercontent.com')) {
    event.respondWith(fetch(request).catch(() => caches.match(request)));
    return;
  }

  // Network-first with cache fallback for local static assets so updates apply immediately
  if (url.origin === self.location.origin) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.status === 200) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(async () => {
          const hit = await caches.match(request, { ignoreSearch: true });
          if (hit) return hit;
          if (request.mode === 'navigate') {
            return caches.match('./index.html', { ignoreSearch: true });
          }
          return undefined;
        })
    );
  }
});
