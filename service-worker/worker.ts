/**
 * Keeps the app shell, the page and the files in /assets but the fonts to choose from (ADR-0033), so that the app opens with no network (ADR-0031).
 * Everything else goes to the network as if this were not here: Convex, 첨부, and the way back from Google.
 * It keeps a text shared from another app on this device, and opens 적기 (ADR-0056).
 * It also shows the 마감 알림 the server pushes, and opens the app on what they tell of (ADR-0048).
 *
 * `plugin.ts` turns this into /sw.js, with the files of that build written into it.
 */

declare const self: ServiceWorkerGlobalScope;
declare const __SHELL__: { version: string; assets: string[] };

const PREFIX = "zk-note-shell-";
const CACHE = PREFIX + __SHELL__.version;
const PAGE = "/";
/** Times kept in the cache of a version. */
const TIMES = {
  /** When it first opened with the network there. */
  usedSince: "/__used-since",
  /** When the whole of it was last here to be moved to. The latest is the one the app opens. */
  cameAt: "/__came-at",
};
const NETWORK_MS = 3000;
/** This must match that of the same name in src/lib/platform/service-worker.ts. */
const WHICH_VERSION = "which-version";
const FILE_PATH = /\.[^/]+$/u;
/** These must match those of the same names in src/lib/platform/web-notices.ts. */
const ARE_YOU_THERE = "are-you-there";
const OPEN_DUE = "open-due";
/** What a page that can open one 태스크 answers with. One from before says `true`, and opens all that is due. */
const OPENS_TASKS = "opens-tasks";
const DUE_PAGE = "/tasks?due=byToday";
/** This must match that of the same name in src/lib/shared.ts. */
const SHARED_CACHE = "zk-note-shared";
/** Where public/manifest.webmanifest has the text sent. */
const SHARE_PATH = "/api/share";
/** A page put to sleep does not answer. A press lets the worker open a window for a second in Firefox. */
const PAGE_MS = 400;

self.addEventListener("install", (event) => event.waitUntil(keepShell()));
self.addEventListener("activate", (event) => event.waitUntil(takeOver()));
self.addEventListener("message", (event) => {
  if (event.data === "take-over") {
    event.waitUntil(self.skipWaiting());
  } else if (event.data === "claim") {
    event.waitUntil(self.clients.claim());
  } else if (event.data === WHICH_VERSION) {
    event.ports[0].postMessage(__SHELL__.version);
  }
});

self.addEventListener("push", (event) => event.waitUntil(showDue(event.data)));
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(openDue((event.notification.data as Notice | null)?.taskId));
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const { origin, pathname } = new URL(request.url);
  if (request.method === "POST" && origin === self.location.origin && pathname === SHARE_PATH) {
    event.respondWith(keepShared(request));
    return;
  }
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

/** The text stays on this device: 적기 takes it from there, once someone is logged in (src/lib/shared.ts). */
async function keepShared(request: Request): Promise<Response> {
  const unsent = request.clone();
  const form = await request.formData();
  const [title, text, url] = ["title", "text", "url"].map((name) => form.get(name) ?? "");
  try {
    const cache = await caches.open(SHARED_CACHE);
    await cache.put(`/shared/${crypto.randomUUID()}`, Response.json({ title, text, url }));
    return Response.redirect("/write", 303);
  } catch (error) {
    console.error("공유한 글을 이 기기에 두지 못했습니다:", error);
    // Its page tries once more, and else shows the text to be copied (api/share.ts).
    return fetch(unsent).catch(
      () => new Response([title, text, url].join("\n"), { headers: { "Content-Type": "text/plain; charset=utf-8" } }),
    );
  }
}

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
  if (newest.usedSince === 0) {
    const [before] = await shells("usedSince");
    if (before.usedSince > 0 && !(await hasNetwork())) {
      const page = await pageOf(before.name);
      if (page) {
        return page;
      }
    }
    await markTime(newest.name, "usedSince");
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
  // A page may be of a newer version than this worker, or of one before.
  return own ?? (await caches.match(path, { ignoreVary: true })) ?? fetch(request);
}

async function keepShell(): Promise<void> {
  const cache = await caches.open(CACHE);
  if (await cache.match(PAGE)) {
    // A version gone back to, still here. It may be the one in use. If not, its first opening is yet to come.
    const [last] = await shells("usedSince");
    if (last.name !== CACHE) {
      await cache.delete(TIMES.usedSince);
    }
    await markTime(CACHE, "cameAt");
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
    await markTime(CACHE, "cameAt");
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
  const others = (await shells("usedSince")).filter(({ name }) => name !== CACHE);
  if (others.length === 0) {
    await markTime(CACHE, "usedSince");
  }
  // Keeps the version in use until now. One of the others may be the next, on its way in.
  else if (!(self.registration.installing || self.registration.waiting)) {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    // The one window there may be is about to reload. More of them may run any of the versions.
    if (windows.length <= 1) {
      await Promise.all(others.slice(1).map(({ name }) => caches.delete(name)));
    }
  }
  await self.clients.claim();
}

interface Shell {
  name: string;
  /** 0 for a version not opened yet. */
  usedSince: number;
  /** 0 for a version not all here. */
  cameAt: number;
}

/** The versions on this device, the latest `by` first. */
async function shells(by: keyof typeof TIMES): Promise<Shell[]> {
  const names = (await caches.keys()).filter((name) => name.startsWith(PREFIX));
  const all = await Promise.all(
    names.map(async (name) => ({
      name,
      usedSince: await timeOf(name, "usedSince"),
      cameAt: await timeOf(name, "cameAt"),
    })),
  );
  return all.sort((a, b) => b[by] - a[by]);
}

async function timeOf(cacheName: string, what: keyof typeof TIMES): Promise<number> {
  const time = await caches.match(TIMES[what], { cacheName });
  return Number((await time?.text()) ?? 0);
}

/** Later than any other, though the clock was set back since. */
async function markTime(cacheName: string, what: keyof typeof TIMES): Promise<void> {
  const [last] = await shells(what);
  const time = Math.max(Date.now(), last[what] + 1);
  await (await caches.open(cacheName)).put(TIMES[what], new Response(String(time)));
}

/** As the server sends it (convex/dueReminder.ts). One before ADR-0055 has neither `tag` nor `taskId`. */
interface Notice {
  title?: string;
  body?: string;
  tag?: string;
  taskId?: string;
}

/** The browser takes away the right to push from one that shows nothing, so what cannot be read is shown too. */
async function showDue(data: PushMessageData | null): Promise<void> {
  let notice: Notice = {};
  try {
    notice = data?.json() ?? {};
  } catch (error) {
    console.error("마감 알림의 내용을 읽지 못했습니다:", error);
  }
  await self.registration.showNotification(notice.title ?? "마감이 온 태스크가 있습니다", {
    body: notice.body ?? "",
    icon: "/icon-192.png",
    data: { taskId: notice.taskId },
    // Takes the place of the one before with the same tag, as of yesterday's, and is told of like a new one. Not in the DOM types.
    ...{ tag: notice.tag ?? "due", renotify: true },
  });
}

/** In the window last used of those that answer. Only one may be brought forward or opened for a press, so they are asked first. */
async function openDue(taskId?: string): Promise<void> {
  const pages = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  const answers = await Promise.all(pages.map(answerOf));
  const at = answers.findIndex((answer) => answer !== undefined);
  if (at === -1) {
    return void (await self.clients.openWindow(taskId === undefined ? DUE_PAGE : `/tasks/${taskId}`));
  }
  const page = pages[at];
  page.postMessage(taskId !== undefined && answers[at] === OPENS_TASKS ? { openTask: taskId } : OPEN_DUE);
  await page.focus().catch(() => {
    // The browser may keep it where it is. It has been told to open the page by then.
  });
}

/** Undefined when it is asleep. */
function answerOf(page: WindowClient): Promise<unknown> {
  const { port1, port2 } = new MessageChannel();
  return new Promise((resolve) => {
    port1.onmessage = ({ data }) => resolve(data);
    setTimeout(() => resolve(undefined), PAGE_MS);
    page.postMessage(ARE_YOU_THERE, [port2]);
  });
}
