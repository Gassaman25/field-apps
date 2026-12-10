/* Counter service worker. The build replaces __CACHE_VERSION__. */
const CACHE = "macadamia-counter-__CACHE_VERSION__";
const SHELL = ["./index.html", "./model.js"];
const RUNTIME = [
  "https://cdn.tailwindcss.com/3.4.17",
  "https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js",
  "https://unpkg.com/lucide@0.460.0/dist/umd/lucide.min.js",
  "https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap",
];

async function putShell(cache) {
  const index = await fetch("./index.html");
  if (!index.ok) throw new Error("counter page failed to cache");
  await cache.put("./index.html", index.clone());
  await cache.put("./", index.clone());
  await cache.add("./model.js");
}

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await putShell(cache);
    await Promise.all(RUNTIME.map(async (url) => {
      try {
        const response = await fetch(url, { mode: "cors" });
        if (response && response.ok) await cache.put(url, response);
      } catch (error) {
        // A missing font or chart must not block the shell.
      }
    }));
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter((key) => key.startsWith("macadamia-counter-") && key !== CACHE)
      .map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  if (new URL(request.url).pathname.endsWith("/sw.js")) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const url = new URL(request.url);
    const sameOrigin = url.origin === self.location.origin;
    if (request.mode === "navigate" || (sameOrigin && (url.pathname.endsWith("/index.html") || url.pathname.endsWith("/model.js") || url.pathname.endsWith("/macadamia-counter") || url.pathname.endsWith("/macadamia-counter/")))) {
      try {
        const fresh = await fetch(request);
        if (fresh && fresh.ok) {
          if (request.mode === "navigate") {
            await cache.put("./index.html", fresh.clone());
            await cache.put("./", fresh.clone());
          } else {
            await cache.put(request, fresh.clone());
          }
        }
        return fresh;
      } catch (error) {
        return (await cache.match(request, { ignoreSearch: true }))
          || (await cache.match("./index.html"))
          || (await cache.match("./"))
          || Promise.reject(error);
      }
    }
    const cached = await cache.match(request, { ignoreSearch: true });
    if (cached) return cached;
    try {
      const fresh = await fetch(request);
      if (fresh && fresh.ok) {
        try { await cache.put(request, fresh.clone()); } catch (error) { /* ignore */ }
      }
      return fresh;
    } catch (error) {
      if (cached) return cached;
      throw error;
    }
  })());
});
