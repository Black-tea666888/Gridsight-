// GridSight service worker: caches the app shell so it opens offline and installs as an app.
// Satellite data, map tiles and catalogue searches always go to the network.
const VERSION = 'gridsight-v40';
const SHELL = [
  './', './index.html', './methods.html', './css/style.css', './manifest.webmanifest',
  './js/app.js', './js/presets.js', './js/worker.js',
  './js/core/analysis.js', './js/core/exporters.js', './js/core/geo.js', './js/core/i18n.js',
  './js/core/pipeline.js', './js/core/report.js', './js/core/fleet.js', './js/core/scenes.js', './js/core/fuzzy.js', './js/core/raster.js', './js/core/stac.js', './js/core/store.js', './js/core/importer.js', './js/core/portfolio.js', './js/core/build.js', './js/frames.js',
  './vendor/leaflet/leaflet.css', './vendor/leaflet/leaflet.js', './vendor/proj4.js', './vendor/geotiff.js', './vendor/chart.umd.js',
  './icons/icon-192.png', './icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

// Same-origin GETs: network first (so updates show at once), cache as fallback.
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  e.respondWith(
    fetch(e.request).then((res) => {
      if (res.ok && res.status === 200) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match(e.request).then((m) => m || caches.match('./index.html'))),
  );
});
