/** Android's back, which the browser gives a page as a `CloseWatcher`. */

import type { Page } from "@playwright/test";

/** The `userAgent` of a test that is to run as on Android. */
export const ANDROID =
  "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36";

/** Lets `pressBack` find what back would close. Must be called before the page opens the app. */
export async function watchBack(page: Page): Promise<void> {
  await page.addInitScript(() => {
    // biome-ignore lint/style/useConsistentMethodSignatures: `Watched` could not override a property with its method.
    const Real = (globalThis.window as unknown as { CloseWatcher: new () => EventTarget & { destroy(): void } }).CloseWatcher;
    const watchers = new Set<EventTarget>();
    class Watched extends Real {
      constructor() {
        super();
        watchers.add(this);
        this.addEventListener("close", () => watchers.delete(this));
      }
      destroy() {
        watchers.delete(this);
        super.destroy();
      }
    }
    Object.assign(globalThis.window, { CloseWatcher: Watched, watchers });
  });
}

/** Presses back as Chrome does there. False when nothing takes it: it would leave the screen. */
export const pressBack = (page: Page) =>
  page.evaluate(() => {
    const open = (globalThis.window as unknown as { watchers: Set<{ requestClose: () => void }> }).watchers;
    const last = [...open].at(-1);
    if (last === undefined) {
      return false;
    }
    last.requestClose();
    return true;
  });
