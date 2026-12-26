// GridSight service worker: caches the app shell so it opens offline and installs as an app.
// Satellite data, map tiles and catalogue searches always go to the network.
const VERSION = 'gridsight-v84';
const SHELL = [
  './', './index.html', './watch.html', './css/energy.css', './js/energy/app.js', './js/energy/data.js', './js/energy/glow.js', './js/energy/globe.js', './js/energy/quiz.js', './data/world.png', './data/lands.png', './data/lands.json', './js/energy/text.js', './data/meta.json', './data/solar.bin', './data/offshore.bin', './methods.html', './css/style.css', './manifest.webmanifest',
  './js/app.js', './js/presets.js', './js/stories.js', './js/worker.js',
  './js/core/analysis.js', './js/core/exporters.js', './js/core/geo.js', './js/core/i18n.js',
  './js/core/pipeline.js', './js/core/report.js', './js/core/fleet.js', './js/core/scenes.js', './js/core/fuzzy.js', './js/core/raster.js', './js/core/stac.js', './js/core/store.js', './js/core/importer.js', './js/core/portfolio.js', './js/core/build.js', './js/core/clip.js', './js/frames.js',
  './vendor/leaflet/leaflet.css', './vendor/leaflet/leaflet.js', './vendor/proj4.js', './vendor/geotiff.js', './vendor/chart.umd.js',
  './icons/icon-192.png', './icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

// Same-origin GETs: the network first, so updates show at once; the saved copy when the network fails or
// takes more than 2.5 seconds. A late answer still refreshes the saved copy.
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  let copy = null;
  const net = fetch(e.request).then((res) => { if (res.ok && res.status === 200) copy = res.clone(); return res; });
  // Registered now, not later: a worker may not extend an event that has already been answered.
  e.waitUntil(net.then(() => copy && caches.open(VERSION).then((c) => c.put(e.request, copy))).catch(() => {}));
  const saved = () => caches.match(e.request, { ignoreSearch: e.request.mode === 'navigate' });
  const slow = new Promise((resolve) => setTimeout(async () => { const m = await saved(); if (m) resolve(m); }, 2500));
  e.respondWith(Promise.race([net, slow]).catch(async () => (await saved()) || (e.request.mode === 'navigate' ? caches.match('./index.html') : Response.error())));
});

// Pressing a notification brings back the open page, or opens the list of places.
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((all) => (all[0] ? all[0].focus() : self.clients.openWindow('./watch.html#sites'))));
});
