import type { Page } from "@playwright/test";

/** Headless Chromium never hides a page, so the page is told that it is. */
export async function show(page: Page, state: "hidden" | "visible"): Promise<void> {
  await page.evaluate((visibility) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
    document.dispatchEvent(new Event("visibilitychange"));
  }, state);
}

/** Whether the browser asks before the page goes. The page stays if it does. */
export async function asksToLeave(page: Page): Promise<boolean> {
  const asked = page.waitForEvent("dialog").then(async (dialog) => {
    await dialog.dismiss();
    return true;
  });
  const closed = page.waitForEvent("close").then(() => false);
  await page.close({ runBeforeUnload: true });
  return await Promise.race([asked, closed]);
}
