/**
 * Keeps the app shell, the page and the files in /assets but the fonts to choose from (ADR-0033), so that the app opens with no network (ADR-0031).
 * Everything else goes to the network as if this were not here: Convex, 첨부, and the way back from Google.
 * It also shows the 마감 알림 the server pushes, and opens the app on what they tell of (ADR-0048).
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
/** In the cache of a version, when the whole of it was last here to be moved to. The latest is the one the app opens. */
const CAME_AT = "/__came-at";
const NETWORK_MS = 3000;
/** This must match that of the same name in src/lib/platform/service-worker.ts. */
const WHICH_VERSION = "which-version";
const FILE_PATH = /\.[^/]+$/u;
/** These must match those of the same names in src/lib/platform/web-notices.ts. */
const ARE_YOU_THERE = "are-you-there";
const OPEN_DUE = "open-due";
const DUE_PAGE = "/tasks?due=byToday";
/** A page put to sleep does not answer. A press lets the worker open a window for a second in Firefox. */
const PAGE_MS = 400;

self.addEventListener("install", (event) => event.waitUntil(keepShell()));
self.addEventListener("activate", (event) => event.waitUntil(takeOver()));
self.addEventListener("message", (event) => {
  if (event.data === "take-over") {
    event.waitUntil(self.skipWaiting());
  } else if (event.data === WHICH_VERSION) {
    event.ports[0].postMessage(__SHELL__.version);
  }
});

self.addEventListener("push", (event) => event.waitUntil(showDue(event.data)));
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(openDue());
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const { origin, pathname } = new URL(request.url);
  if (request.method !== "GET" || origin !== self.location.origin) {
    return;
  }
  if (request.mode === "navigate") {
    const isFile = FILE_PATH.test(pathname);
    if (!(isFile || pathname.startsWith("/auth/"))) {
      event.respondWith(openPage(request));
    }
  } else if (pathname.startsWith("/assets/")) {
    event.respondWith(kept(pathname, request));
  }
});

/**
 * The page of the version that came last, though this worker may be of one before: the browser lets the new worker in
 * only once every window is closed, and one left open would keep the app on the old version for good.
 *
 * What the app kept of the server's answers may not suit a new version, which then drops it and asks again
 * (src/lib/device.ts). With no network that would leave nothing to show, so the version before opens.
 */
async function openPage(request: Request): Promise<Response> {
  const [newest] = await shells("cameAt");
  // The browser may have thrown away all it had of the app.
  if (newest === undefined) {
    return fetch(request);
  }
  if (newest.since === 0) {
    const [before] = await shells("since");
    if (before.since > 0 && !(await hasNetwork())) {
      const page = await pageOf(before.name);
      if (page) {
        return page;
      }
    }
    await mark(newest.name, USED_SINCE);
  }
  return (await pageOf(newest.name)) ?? fetch(request);
}

const pageOf = (cacheName: string) => caches.match(PAGE, { cacheName });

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
    const [last] = await shells("since");
    if (last.name !== CACHE) {
      await cache.delete(USED_SINCE);
    }
    await mark(CACHE, CAME_AT);
    return;
  }
  try {
    const page = await download(PAGE);
    const named = (await page.clone().text()).match(/\/assets\/[^"'\s)]+/gu) ?? [];
    if (!named.every((asset) => __SHELL__.assets.includes(asset))) {
      throw new Error("The page is of another version.");
    }
    await Promise.all(
      __SHELL__.assets.map(async (asset) => {
        // The name has the content's hash, so the last version's copy will do.
        const copy = await caches.match(asset, { ignoreVary: true });
        await cache.put(asset, copy ?? (await download(asset)));
      }),
    );
    // Last: a cache with a page has everything.
    await cache.put(PAGE, page);
    await mark(CACHE, CAME_AT);
  } catch (error) {
    await caches.delete(CACHE);
    throw error;
  }
}

async function download(path: string): Promise<Response> {
  const response = await fetch(path, { cache: "no-cache" });
  const isPage = response.headers.get("Content-Type")?.includes("text/html") ?? false;
  if (!response.ok || response.redirected || isPage !== (path === PAGE)) {
    throw new Error(`${path} is not to be had.`);
  }
  return response;
}

async function takeOver(): Promise<void> {
  const others = (await shells("since")).filter(({ name }) => name !== CACHE);
  if (others.length === 0) {
    await mark(CACHE, USED_SINCE);
  }
  // Keeps the version in use until now. One of the others may be the next, on its way in.
  else if (!(self.registration.installing || self.registration.waiting)) {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    // The one window there may be is about to reload. More of them may run any version ever opened.
    const unused = others.slice(1).filter(({ since }) => windows.length <= 1 || since === 0);
    await Promise.all(unused.map(({ name }) => caches.delete(name)));
  }
  await self.clients.claim();
}

interface Shell {
  name: string;
  /** 0 for a version not opened yet. */
  since: number;
  /** 0 for a version not all here. */
  cameAt: number;
}

/** The versions on this device, the latest `by` first. */
async function shells(by: "since" | "cameAt"): Promise<Shell[]> {
  const names = (await caches.keys()).filter((name) => name.startsWith(PREFIX));
  const all = await Promise.all(
    names.map(async (name) => ({ name, since: await timeOf(name, USED_SINCE), cameAt: await timeOf(name, CAME_AT) })),
  );
  return all.sort((a, b) => b[by] - a[by]);
}

async function timeOf(cacheName: string, what: string): Promise<number> {
  const time = await caches.match(what, { cacheName });
  return Number((await time?.text()) ?? 0);
}

async function mark(cacheName: string, what: string): Promise<void> {
  await (await caches.open(cacheName)).put(what, new Response(String(Date.now())));
}

/** The browser takes away the right to push from one that shows nothing, so what cannot be read is shown too. */
async function showDue(data: PushMessageData | null): Promise<void> {
  let notice: { title?: string; body?: string } = {};
  try {
    notice = data?.json() ?? {};
  } catch (error) {
    console.error("마감 알림의 내용을 읽지 못했습니다:", error);
  }
  await self.registration.showNotification(notice.title ?? "마감이 온 태스크가 있습니다", {
    body: notice.body ?? "",
    icon: "/icon-192.png",
    // Takes the place of yesterday's, and is told of like a new one. Not in the DOM types.
    ...{ tag: "due", renotify: true },
  });
}

/** In the window last used of those that answer. Only one may be brought forward or opened for a press, so they are asked first. */
async function openDue(): Promise<void> {
  const pages = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  const areThere = await Promise.all(pages.map(isThere));
  const page = pages.find((_, i) => areThere[i]);
  if (page === undefined) {
    return void (await self.clients.openWindow(DUE_PAGE));
  }
  page.postMessage(OPEN_DUE);
  await page.focus().catch(() => {
    // The browser may keep it where it is. It has been told to open the page by then.
  });
}

function isThere(page: WindowClient): Promise<boolean> {
  const { port1, port2 } = new MessageChannel();
  return new Promise((resolve) => {
    port1.onmessage = () => resolve(true);
    setTimeout(() => resolve(false), PAGE_MS);
    page.postMessage(ARE_YOU_THERE, [port2]);
  });
}
