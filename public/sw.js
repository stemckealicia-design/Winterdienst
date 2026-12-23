// Service Worker: App-Hülle offline verfügbar; Daten immer frisch vom Server (kein Zwischenspeichern von /api).
const CACHE = 'wd-shell-v3';
const SHELL = ['/', '/index.html', '/app.css', '/app.js', '/js/theme.js', '/js/util.js', '/js/wx.js', '/js/timeline.js', '/js/models.js', '/js/map.js', '/js/radar.js', '/js/tech.js', '/fonts/inter-tight-latin.woff2', '/manifest.webmanifest', '/icons/icon.svg', '/icons/icon-192.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  // Keine API-Daten und keine Kartendaten (Byte-Bereiche) zwischenspeichern
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/') || url.pathname === '/map/region.pmtiles') return;
  // Netzwerk zuerst, Cache nur als Rückfall (veraltete Anzeige wird in der App gekennzeichnet)
  e.respondWith(fetch(e.request).then((r) => { if (!r.ok || r.status === 206) return r; const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return r; }).catch(() => caches.match(e.request)));
});
