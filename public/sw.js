// Service Worker: App-Hülle offline verfügbar; Daten immer frisch vom Server (kein Zwischenspeichern von /api).
const CACHE = 'wd-shell-v11';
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

// Push-Benachrichtigungen (auch bei geschlossener App). Inhalt kommt verschlüsselt vom eigenen Server.
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data ? e.data.text() : '' }; }
  const urgent = d.level === 'red' || d.level === 'orange';
  e.waitUntil(self.registration.showNotification(d.title || 'Winterdienst', {
    body: d.body || 'Neue Meldung – bitte die App öffnen.',
    icon: '/icons/icon-192.png', badge: '/icons/icon-192.png',
    tag: d.tag || 'wd', renotify: true, requireInteraction: urgent, timestamp: d.ts || Date.now(),
    data: { url: d.url || '/' },
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const target = new URL((e.notification.data && e.notification.data.url) || '/', self.location.origin).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    for (const c of list) { if (new URL(c.url).origin === self.location.origin && 'focus' in c) { c.navigate(target).catch(() => {}); return c.focus(); } }
    return self.clients.openWindow(target);
  }));
});
// Browser hat das Abonnement erneuert: neu anmelden geht nur mit Admin-Token (in der App), daher Hinweis beim nächsten Öffnen
self.addEventListener('pushsubscriptionchange', () => {});
