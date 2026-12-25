import type { Page } from "@playwright/test";

/** Does `act` while the page gets no animation frame, as when the machine is busy. */
export async function withoutFrames(page: Page, act: () => Promise<void>): Promise<void> {
  await page.evaluate(() => {
    const { requestAnimationFrame: request, cancelAnimationFrame: cancel } = globalThis.window;
    const held = new Map<number, FrameRequestCallback>();
    // Far from the browser's own, and never -1, which floating-ui cancels when it has no frame waiting.
    let lastId = 1e9;
    globalThis.requestAnimationFrame = (callback) => {
      lastId += 1;
      held.set(lastId, callback);
      return lastId;
    };
    globalThis.cancelAnimationFrame = (id) => void (held.delete(id) || cancel(id));
    Object.assign(globalThis.window, {
      releaseFrames() {
        Object.assign(globalThis.window, { requestAnimationFrame: request, cancelAnimationFrame: cancel });
        for (const callback of held.values()) {
          request(callback);
        }
      },
    });
  });
  await act();
  await page.evaluate(() => (globalThis.window as unknown as { releaseFrames: () => void }).releaseFrames());
}
