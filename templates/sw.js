// Production Service Worker (Network-First with Offline Fallback)
const CACHE_NAME = 'algocare-v1';
const PRECACHE = ['/offline.html', '/assets/style.css'];

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(caches.open(CACHE_NAME).then((c) => c.addAll(PRECACHE).catch(() => {})));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  
  // Never cache API requests or external links
  if (url.origin !== self.location.origin || url.pathname.includes("/rest/v1/") || url.pathname.includes("/auth/v1/")) return;

  // Network-First with Cache Fallback
  event.respondWith(
    fetch(req).then((res) => {
      // Only cache successful, same-origin, static assets
      if (res.ok && (req.url.includes('/assets/') || req.url.endsWith('.png') || req.url.endsWith('.json'))) {
        const copy = res.clone();
        caches.open(CACHE_NAME).then((c) => c.put(req, copy));
      }
      return res;
    }).catch(() => {
      // If network fails, try cache, then fallback to offline page
      return caches.match(req).then((cached) => {
        if (cached) return cached;
        if (req.mode === 'navigate') return caches.match('/offline.html');
      });
    })
  );
});
