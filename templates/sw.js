// DEVELOPMENT SERVICE WORKER - NO CACHE
const CACHE_NAME = 'algocare-v2'; // Bump version to force clear

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  e.respondWith(fetch(e.request, { cache: "no-store" }));
});
