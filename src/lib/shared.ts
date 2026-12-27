/**
 * Texts shared from other apps (ADR-0056), as the service worker or api/share.ts left them on this device: whoever's
 * they are, for there may be no one logged in. They wait there until 적기 has them.
 */

/** This must match those of the same name in service-worker/worker.ts and api/share.ts. */
const SHARED_CACHE = "zk-note-shared";

const LOCK = "zk-note.shared";

/** What another app gave. Android's put a link in `text` as a rule, and the name of its page in `title`. */
export interface Shared {
  title: string;
  text: string;
  url: string;
}

const inOneLine = (text: string) => ` ${text.replace(/\s+/gu, " ")} `;
/** Whether `part` is in `text` between spaces: a link to a page is not one to its site. */
const says = (text: string, part: string) => inOneLine(text).includes(inOneLine(part));

/** The name first, for it is the title of a 태스크. What the text says already is not said twice. */
export function textOf(shared: Shared): string {
  const [title, text, url] = [shared.title, shared.text, shared.url].map((part) => part.replace(/\r\n?/gu, "\n").trim());
  const named = says(text, title) ? text : [title, text].join("\n").trim();
  return says(named, url) ? named : [named, url].join("\n").trim();
}

/** `text` after what is in the field already, which was not saved yet. */
export const addedTo = (written: string, text: string): string =>
  [written.trimEnd(), text].filter((part) => part !== "").join("\n\n");

/** `addedTo`, unless `text` was the last to be added: the app can end after that and before what was shared is let go of. */
export const addedOnce = (written: string, text: string): string =>
  `\n\n${written.trimEnd()}`.endsWith(`\n\n${text}`) ? written : addedTo(written, text);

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
export async function takeShared(keep: (text: string) => Promise<boolean>): Promise<boolean> {
  if (!(await hasShared())) {
    return false;
  }
  return await navigator.locks.request(LOCK, async () => {
    const cache = await caches.open(SHARED_CACHE);
    const waiting = await cache.keys();
    for (const request of waiting) {
      const json = await (await cache.match(request))?.text();
      if (json === undefined || (await keep(textOf(parsed(json))))) {
        await cache.delete(request);
      }
    }
    return waiting.length > 0;
  });
}
