/* eslint-disable no-restricted-globals */
/**
 * ECP Shivamogga — Security-Safe Offline Application Shell Service Worker (Phase 21)
 *
 * Caches ONLY non-sensitive static assets:
 *   - App shell (`/`, `/index.html`, `/favicon.svg`)
 *   - Self-hosted fonts & hashed JS/CSS bundles (`/assets/*`)
 *   - Verified local Shivamogga GeoJSON boundaries (`/geo/*.geojson`)
 *   - Self-hosted Tesseract.js OCR assets (`/ocr/*`)
 *   - Local branding asset (`/branding/*`)
 *
 * STRICT PRIVACY RULE:
 *   NEVER caches `/api/*`, mutations (POST/PUT/PATCH/DELETE), authentication calls,
 *   evidence URLs, or cross-origin dynamic operational data.
 */
const CACHE_NAME = 'ecpms-shell-v21';
const PRECACHE_URLS = [
  '/',
  '/index.html',
  '/favicon.svg',
  '/branding/ksp-emblem.jpg',
  '/geo/manifest.json',
  '/geo/shivamogga-district.geojson',
  '/geo/shivamogga-taluks.geojson',
  '/geo/neighbouring-districts.geojson',
  '/geo/shivamogga-roads.geojson',
  '/geo/shivamogga-water.geojson',
  '/geo/shivamogga-places.geojson',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS).catch(() => undefined))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

function isCacheableStaticPath(pathname) {
  return (
    pathname === '/' ||
    pathname === '/index.html' ||
    pathname === '/favicon.svg' ||
    pathname.startsWith('/assets/') ||
    pathname.startsWith('/geo/') ||
    pathname.startsWith('/ocr/') ||
    pathname.startsWith('/branding/')
  );
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  // Same-origin only; never cache API responses or auth endpoints
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  // SPA navigation requests: network-first with cached shell fallback
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put('/index.html', copy)).catch(() => undefined);
          }
          return res;
        })
        .catch(() => caches.match('/index.html'))
    );
    return;
  }

  if (!isCacheableStaticPath(url.pathname)) return;

  // Static shell, fonts, GeoJSON, OCR assets: cache-first with background refresh
  event.respondWith(
    caches.match(req).then((cached) => {
      const networkFetch = fetch(req)
        .then((res) => {
          if (res.ok && res.type === 'basic') {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => undefined);
          }
          return res;
        })
        .catch(() => cached);
      return cached || networkFetch;
    })
  );
});
