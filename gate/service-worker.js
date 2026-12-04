"use strict";
const CACHE = "mi-gate-shell-20261204-3";
const ASSETS = [
  "./offline.html",
  "./admissions.css?v=20261204-3",
  "./admissions.js?v=20261204-3",
  "./gate-icon.svg",
  "./gate-icon-192.png",
  "./gate-icon-512.png",
  "./manifest.webmanifest",
];
self.addEventListener("install", (event) =>
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(ASSETS))),
);
self.addEventListener("activate", (event) =>
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith("mi-gate-shell-") && key !== CACHE)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  ),
);
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (
    event.request.method !== "GET" ||
    url.origin !== self.location.origin ||
    !url.pathname.startsWith(new URL("./", self.location).pathname) ||
    url.pathname.includes("/api/")
  )
    return;
  if (event.request.mode === "navigate") {
    event.respondWith(
      fetch(event.request).catch(() => caches.match("./offline.html")),
    );
    return;
  }
  const allowed = ASSETS.some(
    (asset) => new URL(asset, self.location).href === url.href,
  );
  if (allowed)
    event.respondWith(
      caches
        .match(event.request)
        .then((cached) => cached || fetch(event.request)),
    );
});
