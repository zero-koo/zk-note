import type { Page } from "@playwright/test";

/** Lets `ms` go by, to see that nothing happens in it, or where the time itself is what is done: a finger held down. What does happen is waited for by what it shows (docs/agents/e2e.md). */
export async function letPass(page: Page, ms: number): Promise<void> {
  // biome-ignore lint/suspicious/noPlaywrightWaitForTimeout: Nothing on the page tells that something did not happen, or how long a finger was held.
  await page.waitForTimeout(ms);
}
