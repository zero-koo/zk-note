/**
 * Keeps the app shell, the page and the files in /assets, so that the app opens with no network (ADR-0031).
 * Everything else goes to the network as if this were not here: Convex, 첨부, and the way back from Google.
 *
 * `plugin.ts` turns this into /sw.js, with the files of that build written into it.
 */

declare const self: ServiceWorkerGlobalScope;
declare const __SHELL__: { version: string; assets: string[] };

const PREFIX = "zk-note-shell-";
const CACHE = PREFIX + __SHELL__.version;
const PAGE = "/";
/** In a cache whose version has been in use, when that began. */
const USED_SINCE = "/__used-since";

self.addEventListener("install", (event) => event.waitUntil(keepShell()));
self.addEventListener("activate", (event) => event.waitUntil(takeOver()));
self.addEventListener("message", (event) => {
  if (event.data === "take-over") event.waitUntil(self.skipWaiting());
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const { origin, pathname } = new URL(request.url);
  if (request.method !== "GET" || origin !== self.location.origin) return;
  if (request.mode === "navigate") {
    const isFile = /\.[^/]+$/.test(pathname);
    if (!isFile && !pathname.startsWith("/auth/")) event.respondWith(kept(PAGE, request));
  } else if (pathname.startsWith("/assets/")) {
    event.respondWith(kept(pathname, request));
  }
});

async function kept(path: string, request: Request): Promise<Response> {
  const own = await caches.match(path, { cacheName: CACHE, ignoreVary: true });
  if (own) return own;
  // A tab that has not reloaded since the last version still asks for that version's files.
  const older = path === PAGE ? undefined : await caches.match(path, { ignoreVary: true });
  return older ?? fetch(request);
}

async function keepShell(): Promise<void> {
  const cache = await caches.open(CACHE);
  try {
    const page = await download(PAGE);
    const named = (await page.clone().text()).match(/\/assets\/[^"'\s)]+/g) ?? [];
    if (!named.every((asset) => __SHELL__.assets.includes(asset))) throw new Error("The page is of another version.");
    await Promise.all(
      __SHELL__.assets.map(async (asset) => {
        // The name has the content's hash, so the last version's copy will do.
        const copy = await caches.match(asset, { ignoreVary: true });
        await cache.put(asset, copy ?? (await download(asset)));
      }),
    );
    await cache.put(PAGE, page);
  } catch (error) {
    await caches.delete(CACHE);
    throw error;
  }
}

async function download(path: string): Promise<Response> {
  const response = await fetch(path, { cache: "no-cache" });
  const isPage = response.headers.get("Content-Type")?.includes("text/html") ?? false;
  if (!response.ok || response.redirected || isPage !== (path === PAGE)) throw new Error(`${path} is not to be had.`);
  return response;
}

async function takeOver(): Promise<void> {
  await dropOldShells();
  await (await caches.open(CACHE)).put(USED_SINCE, new Response(String(Date.now())));
  await self.clients.claim();
}

/** All but the version in use until now, which open tabs still run. */
async function dropOldShells(): Promise<void> {
  // One of them may be the next version, on its way in.
  if (self.registration.installing || self.registration.waiting) return;
  const others = (await caches.keys()).filter((name) => name.startsWith(PREFIX) && name !== CACHE);
  const shells = await Promise.all(
    others.map(async (name) => {
      const since = await caches.match(USED_SINCE, { cacheName: name });
      return { name, since: Number((await since?.text()) ?? 0) };
    }),
  );
  shells.sort((a, b) => b.since - a.since);
  await Promise.all(shells.slice(1).map(({ name }) => caches.delete(name)));
}

export {};
