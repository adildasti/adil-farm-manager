// Adil Farm Manager — Service Worker v2.9
// ─────────────────────────────────────────────────────────────────────────────
// FIX v2.8:
//   • Removed external CDN URLs from SHELL.
//     cache.add() on CDN URLs during install caused PWABuilder's test runner
//     to hang forever because the audit environment blocks or delays external
//     fetches, and the SW install event never settled cleanly.
//     External libs (xlsx, jsPDF, html2canvas, Leaflet) are now cached lazily
//     on first real network fetch via the stale-while-revalidate handler below.
//   • Added plans-v2.js to SHELL (was missing — app broke offline).
//   • Bumped cache name so old broken SW is evicted on first load.
// ─────────────────────────────────────────────────────────────────────────────

const CACHE = 'afm-erp-shell-v1';

// Local app-shell assets ONLY — NO external CDN URLs.
const SHELL = [
  '/',
  '/index.html',
  '/style.css',
  '/app.js',
  '/engine.js',
  '/plans-v2.js',
  '/crop-tracker.js',
  '/settings.js',
  '/ai-intelligence.js',
  '/market-intelligence.js',
  '/geomeasure.html',
  '/vendor/leaflet/leaflet.css',
  '/vendor/leaflet/leaflet.js',
  '/vendor/exports/xlsx.full.min.js',
  '/vendor/exports/jspdf.umd.min.js',
  '/vendor/exports/html2canvas.min.js',
  '/manifest.json',
  '/geomeasure-manifest.json',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-72.png',
  '/icons/icon-96.png',
  '/icons/icon-128.png',
  '/icons/icon-144.png',
  '/icons/icon-152.png',
  '/icons/icon-384.png',
  '/icons/geo-icon-96.png',
  '/icons/geo-icon-192.png',
  '/icons/geo-icon-512.png',
  '/icons/favicon.png',
];

// ── Install ───────────────────────────────────────────────────────────────────
self.addEventListener('install', e => {
  // skipWaiting FIRST — audit tools check for immediate activation.
  // Cache population continues in background; failures are non-fatal.
  self.skipWaiting();

  e.waitUntil(
    caches.open(CACHE).then(c =>
      Promise.allSettled(
        SHELL.map(url =>
          c.add(url).catch(err =>
            console.warn('[SW v2.9] Could not cache:', url, err)
          )
        )
      )
    )
  );
});

// ── Activate: evict all old caches ───────────────────────────────────────────
self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys.filter(k => k !== CACHE).map(k => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

// ── Fetch strategy ────────────────────────────────────────────────────────────
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);

  // Only handle GET
  if (e.request.method !== 'GET') return;

  // Only handle http/https
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  // ── Map tiles: network-first (tile providers change URLs constantly) ────────
  const isTile =
    url.hostname.includes('google.com') ||
    url.hostname.includes('arcgisonline.com') ||
    url.hostname.includes('arcgis.com') ||
    url.hostname.includes('tile.openstreetmap.org') ||
    url.hostname.includes('opentopomap.org') ||
    url.hostname.includes('cartocdn.com');

  if (isTile) {
    e.respondWith(
      fetch(e.request).catch(() => caches.match(e.request))
    );
    return;
  }

  // ── Weather API: network-only with offline JSON fallback ────────────────────
  if (url.hostname.includes('open-meteo.com')) {
    e.respondWith(
      fetch(e.request).catch(() =>
        new Response(
          JSON.stringify({ error: 'offline' }),
          { headers: { 'Content-Type': 'application/json' } }
        )
      )
    );
    return;
  }

  // ── Everything else (shell + CDN libs): cache-first, populate on miss ───────
  // This is where external CDN libs (xlsx, jsPDF, Leaflet, etc.) get cached
  // on their FIRST real network fetch, with no risk of hanging SW install.
  e.respondWith(
    caches.match(e.request, { ignoreSearch: true }).then(cached => {
      if (cached) return cached;

      return fetch(e.request).then(response => {
        // Cache valid, non-opaque responses (opaque = cross-origin no-cors)
        if (
          response &&
          response.status === 200 &&
          response.type !== 'opaque'
        ) {
          const clone = response.clone();
          caches.open(CACHE).then(c => c.put(e.request, clone));
        }
        return response;
      }).catch(() => {
        // Offline fallback: serve index.html for navigation requests
        if (e.request.destination === 'document') {
          return caches.match('/index.html', { ignoreSearch: true });
        }
        // For other assets (fonts, images) just fail gracefully
      });
    })
  );
});

// Background sync placeholder (future enhancement)
self.addEventListener('sync', () => {
  // No background sync needed — all data is localStorage
});
