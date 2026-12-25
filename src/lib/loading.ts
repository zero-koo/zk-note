/**
 * One wait as the 사용자 sees it, however many places on the screen wait and
 * however many steps it takes. The app opens through several of them (the
 * session, the 사용자, the drafts, the screen), each with a placeholder of its
 * own; counted apart, every one would start hidden again and blink.
 *
 * What the 사용자 asks for next is a wait of its own. A place it brings joining
 * one that has long gone on, as for an image, would show at once.
 */

/** A wait shorter than this shows nothing. */
export const SHOWN_AFTER_MS = 200;
/** One place may be gone this long before the next, and the wait goes on. */
const GAP_MS = 100;

/** Since when, on the clock of `document.timeline`. The page opening is the first wait. */
let startedAt = 0;
/** When the 사용자 last pressed something or went back. */
let actedAt = 0;
/** Null until the first wait has ended. */
let endedAt: number | null = null;
let places = 0;
let isShown = false;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

if (typeof globalThis.window !== "undefined") {
  for (const type of ["pointerdown", "click", "keydown", "popstate"]) {
    globalThis.addEventListener(
      type,
      () => {
        actedAt = performance.now();
      },
      { capture: true, passive: true },
    );
  }
}

function showIn(ms: number, next: boolean): void {
  clearTimeout(timer);
  timer = setTimeout(() => {
    if (isShown === next) {
      return;
    }
    isShown = next;
    for (const listener of listeners) {
      listener();
    }
  }, ms);
}

/** Puts one more place in the wait, which has gone on since the returned time. */
export function joinWait(): { startedAt: number; leave: () => void } {
  const now = performance.now();
  if (places === 0 && endedAt !== null && now - endedAt > GAP_MS) {
    startedAt = now;
  }
  startedAt = Math.max(startedAt, actedAt);
  places += 1;
  showIn(Math.max(0, startedAt + SHOWN_AFTER_MS - now), true);
  return {
    startedAt,
    leave: () => {
      places -= 1;
      if (places > 0) {
        return;
      }
      endedAt = performance.now();
      showIn(GAP_MS, false);
    },
  };
}

export const isWaitShown = (): boolean => isShown;

export function subscribeToWait(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
