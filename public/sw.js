/* VNPunchFlix Lightweight Service Worker (iOS PWA Shell Cache — Never intercepts HLS streams) */
const CACHE_NAME = "vnpunchflix-shell-v42";
const SHELL_URLS = ["/", "/manifest.json", "/apple-touch-icon.png", "/ag-boost.css", "/ag-boost.js"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE_NAME).then((c) => c.addAll(SHELL_URLS)).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
  );
  self.clients.claim();
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = req.url;
  // Never intercept video streams, API calls, or cross-origin media
  if (/\.(m3u8|ts|mp4|mkv|webm)(\?|$)/i.test(url) || url.includes("/api/") || !url.startsWith(self.location.origin)) {
    return;
  }
  e.respondWith(
    fetch(req).then((res) => {
      if (res && res.status === 200) {
        const clone = res.clone();
        caches.open(CACHE_NAME).then((c) => c.put(req, clone)).catch(() => {});
      }
      return res;
    }).catch(() => caches.match(req))
  );
});
