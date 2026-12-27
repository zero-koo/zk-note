/**
 * Texts shared from other apps (ADR-0056), as the service worker or api/share.ts left them on this device: whoever's
 * they are, for there may be no one logged in. They wait there until 적기 has them.
 */

/** These must match those in service-worker/worker.ts, and the first that in api/share.ts. */
export const SHARED_CACHE = "zk-note-shared";
export const SHARE_PATH = "/api/share";

const LOCK = "zk-note.shared";

/** What another app gave. Android's put a link in `text` as a rule, and the name of its page in `title`. */
export interface Shared {
  title: string;
  text: string;
  url: string;
}

/** The name first, for it is the title of a 태스크. What another part has already is not said twice. */
export function textOf({ title, text, url }: Shared): string {
  const parts = [title, text, url].map((part) => part.replace(/\r\n?/gu, "\n").trim());
  const isSaid = (part: string, at: number) =>
    parts.some((other, i) => i !== at && other.includes(part) && (other !== part || i < at));
  return parts.filter((part, at) => part !== "" && !isSaid(part, at)).join("\n");
}

/** `text` after what is in the field already, which was not saved yet. */
export const addedTo = (written: string, text: string): string =>
  [written.trimEnd(), text].filter((part) => part !== "").join("\n\n");

function parsed(json: string): Shared {
  const { title, text, url } = JSON.parse(json) as Partial<Record<keyof Shared, unknown>>;
  const said = (value: unknown) => (typeof value === "string" ? value : "");
  return { title: said(title), text: said(text), url: said(url) };
}

/** Undefined where the browser has none, as on an address that is not secure. */
const store = () => (globalThis as { caches?: CacheStorage }).caches;

export async function hasShared(): Promise<boolean> {
  const cache = (await store()?.has(SHARED_CACHE)) ? await caches.open(SHARED_CACHE) : null;
  return cache !== null && (await cache.keys()).length > 0;
}

/**
 * Hands what was shared to `keep`, oldest first, and lets go of each it says is kept. One tab at a time.
 *
 * @returns whether there was any.
 */
export async function takeShared(keep: (text: string) => boolean): Promise<boolean> {
  if (!(await hasShared())) {
    return false;
  }
  return await navigator.locks.request(LOCK, async () => {
    const cache = await caches.open(SHARED_CACHE);
    const waiting = await cache.keys();
    for (const request of waiting) {
      const json = await (await cache.match(request))?.text();
      if (json === undefined || keep(textOf(parsed(json)))) {
        await cache.delete(request);
      }
    }
    return waiting.length > 0;
  });
}
