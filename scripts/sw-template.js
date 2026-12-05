const cacheName = "stich-shell-__BUILD__";
self.addEventListener("install", (event) =>
  event.waitUntil(
    (async () => {
      const cache = await caches.open(cacheName),
        response = await fetch("/"),
        html = await response.clone().text();
      if (!response.ok) throw Error("App shell unavailable");
      await cache.put("/", response);
      const assets = Array.from(
        html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g),
        (x) => x[1],
      );
      await cache.addAll(assets);
      await cache.addAll([
        "/stitchbill-logo.png",
        "/app.webmanifest",
        "/icon-192.png",
        "/icon-512.png",
      ]);
      await self.skipWaiting();
    })(),
  ),
);
self.addEventListener("activate", (event) =>
  event.waitUntil(
    (async () => {
      await Promise.all(
        (await caches.keys())
          .filter((key) => key.startsWith("stich-shell-") && key !== cacheName)
          .map((key) => caches.delete(key)),
      );
      await self.clients.claim();
    })(),
  ),
);
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== location.origin || event.request.method !== "GET") return;
  if (
    event.request.mode === "navigate" &&
    !url.pathname.startsWith("/api/") &&
    !url.pathname.startsWith("/i/")
  )
    event.respondWith(fetch(event.request).catch(() => caches.match("/")));
  else if (
    url.pathname.startsWith("/assets/") ||
    [
      "/stitchbill-logo.png",
      "/app.webmanifest",
      "/icon-192.png",
      "/icon-512.png",
    ].includes(url.pathname)
  )
    event.respondWith(
      caches.open(cacheName).then(async (c) => {
        const hit = await c.match(event.request);
        if (hit) return hit;
        const res = await fetch(event.request);
        if (res.ok) await c.put(event.request, res.clone());
        return res;
      }),
    );
});
