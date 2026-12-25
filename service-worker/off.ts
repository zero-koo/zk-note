/** Served as /sw.js in place of `worker.ts` to be rid of it on every device: docs/pwa.md 「되돌리기」. */

declare const self: ServiceWorkerGlobalScope;

self.addEventListener("install", (event) => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", (event) =>
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        if (name.startsWith("zk-note-shell-")) {
          await caches.delete(name);
        }
      }
      await self.registration.unregister();
    })(),
  ),
);
