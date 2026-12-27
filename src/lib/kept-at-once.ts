/** Small texts in localStorage, which has them before the write returns: a page that goes needs to do nothing more. */

import { known } from "./known.ts";

/**
 * WebKit puts them on disk up to half a second later, and drops them when the app quits before that.
 * Chrome takes from 5 seconds to a minute, and forgets them when it is killed (ADR-0056).
 */
const ON_DISK_MS = 700;
let changedAt = -ON_DISK_MS;

/** Resolves once the desktop app can quit without losing a change made here. */
export const untilOnDisk = (): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, Math.max(0, changedAt + ON_DISK_MS - performance.now())));

/** Throws where there is no room. */
export function keepAtOnce(key: string, text: string): void {
  changedAt = performance.now();
  localStorage.setItem(key, text);
}

export function forgetAtOnce(key: string): void {
  changedAt = performance.now();
  localStorage.removeItem(key);
}

export const keysUnder = (prefix: string): string[] =>
  Array.from({ length: localStorage.length }, (_, i) => known(localStorage.key(i), "a key of localStorage")).filter((key) =>
    key.startsWith(prefix),
  );
