/**
 * Keeps the app shell, the page and the files in /assets but the fonts to choose from (ADR-0033), so that the app opens with no network (ADR-0031).
 * Everything else goes to the network as if this were not here: Convex, 첨부, and the way back from Google.
 *
 * `plugin.ts` turns this into /sw.js, with the files of that build written into it.
 */

declare const self: ServiceWorkerGlobalScope;
declare const __SHELL__: { version: string; assets: string[] };

const PREFIX = "zk-note-shell-";
const CACHE = PREFIX + __SHELL__.version;
const PAGE = "/";
/** In the cache of a version that has opened with the network there, when it first did. */
const USED_SINCE = "/__used-since";
const NETWORK_MS = 3_000;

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
    if (!isFile && !pathname.startsWith("/auth/")) event.respondWith(openPage(request));
  } else if (pathname.startsWith("/assets/")) {
    event.respondWith(kept(pathname, request));
  }
});

/**
 * The page of this version. What the app kept of the server's answers may not suit a new version, which then drops it
 * and asks again (src/lib/device.ts). With no network that would leave nothing to show, so the version before opens.
 */
async function openPage(request: Request): Promise<Response> {
  if ((await usedSince(CACHE)) === 0) {
    const [before] = await otherShells();
    if (before !== undefined && before.since > 0 && !(await hasNetwork())) {
      const page = await caches.match(PAGE, { cacheName: before.name });
      if (page) return page;
    }
    await markUsed();
  }
  return (await caches.match(PAGE, { cacheName: CACHE })) ?? fetch(request);
}

async function hasNetwork(): Promise<boolean> {
  const answer = fetch("/sw.js", { method: "HEAD", cache: "no-store", signal: AbortSignal.timeout(NETWORK_MS) });
  return answer.then(
    ({ ok }) => ok,
    () => false,
  );
}

async function kept(path: string, request: Request): Promise<Response> {
  const own = await caches.match(path, { cacheName: CACHE, ignoreVary: true });
  // A page of the version before still asks for that version's files.
  return own ?? (await caches.match(path, { ignoreVary: true })) ?? fetch(request);
}

async function keepShell(): Promise<void> {
  const cache = await caches.open(CACHE);
  if (await cache.match(PAGE)) {
    // A version gone back to, still here. It may be the one in use. If not, its first opening is yet to come.
    const [last] = await otherShells();
    if (last !== undefined && last.since > (await usedSince(CACHE))) await cache.delete(USED_SINCE);
    return;
  }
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
    // Last: a cache with a page has everything.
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
  const others = await otherShells();
  if (others.length === 0) await markUsed();
  // Keeps the version in use until now, which open tabs still run. One of the others may be the next, on its way in.
  else if (!self.registration.installing && !self.registration.waiting) {
    await Promise.all(others.slice(1).map(({ name }) => caches.delete(name)));
  }
  await self.clients.claim();
}

/** The shells of other versions, the last used first. */
async function otherShells(): Promise<{ name: string; since: number }[]> {
  const names = (await caches.keys()).filter((name) => name.startsWith(PREFIX) && name !== CACHE);
  const shells = await Promise.all(names.map(async (name) => ({ name, since: await usedSince(name) })));
  return shells.sort((a, b) => b.since - a.since);
}

async function usedSince(cacheName: string): Promise<number> {
  const mark = await caches.match(USED_SINCE, { cacheName });
  return Number((await mark?.text()) ?? 0);
}

async function markUsed(): Promise<void> {
  await (await caches.open(CACHE)).put(USED_SINCE, new Response(String(Date.now())));
}
