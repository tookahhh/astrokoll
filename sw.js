// Hämtar alltid ny version först och använder den sparade bara utan uppkoppling.
const LAGER = "astrokoll-1";
self.addEventListener("install", e => e.waitUntil(caches.open(LAGER)
  .then(c => c.addAll(["./", "logik.js", "manifest.webmanifest", "ikon-192.png"])).then(() => self.skipWaiting())));
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", e => {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(fetch(e.request).then(r => {
    if (r.ok) { const k = r.clone(); e.waitUntil(caches.open(LAGER).then(c => c.put(e.request, k))); }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
