/** Watching a screen load: what jumps when the content comes, and what shows meanwhile (DESIGN.md 「불러오는 자리」). */

import { expect, type Locator, type Page } from "@playwright/test";

type Watched = Window & { shifts: string[]; noteShifts: () => void; announced: string[] };

/** Call before the page opens. From then on, every document it opens notes what moves and what a screen reader hears. */
export async function watchLoading(page: Page): Promise<void> {
  // A font that comes late changes how wide the words are, which is no content moving. So none comes.
  const browser = await page.context().newCDPSession(page);
  await browser.send("Network.enable");
  await browser.send("Network.setBlockedURLs", { urls: ["*.woff2"] });
  await page.addInitScript(() => {
    const watched = globalThis.window as unknown as Watched;
    watched.shifts = [];
    watched.announced = [];
    type Shift = PerformanceEntry & {
      hadRecentInput: boolean;
      sources: { node: Node | null; previousRect: DOMRectReadOnly; currentRect: DOMRectReadOnly }[];
    };
    const note = (entries: PerformanceEntryList) => {
      for (const { hadRecentInput, sources } of entries as Shift[]) {
        if (hadRecentInput) {
          continue;
        }
        for (const { node, previousRect: from, currentRect: to } of sources) {
          const el = node instanceof Element ? node : node?.parentElement;
          const name = `${el?.closest("aside[aria-label=사이드바]") ? "sidebar " : ""}${el?.tagName.toLowerCase()} "${(el?.getAttribute("aria-label") ?? el?.textContent ?? "").trim().slice(0, 40)}"`;
          watched.shifts.push(
            `${name} from ${from.x},${from.y} ${from.width}x${from.height} to ${to.x},${to.y} ${to.width}x${to.height}`,
          );
        }
      }
    };
    const observer = new PerformanceObserver((list) => note(list.getEntries()));
    observer.observe({ type: "layout-shift", buffered: true });
    watched.noteShifts = () => note(observer.takeRecords());
    new MutationObserver((changes) => {
      const regions = new Set(
        changes.map(({ target }) => (target instanceof Element ? target : target.parentElement)?.closest("[role=status]")),
      );
      for (const region of regions) {
        if (region?.textContent) {
          watched.announced.push(region.textContent);
        }
      }
    }).observe(document, { childList: true, characterData: true, subtree: true });
  });
}

export const shifts = (page: Page) =>
  page.evaluate(() => {
    const watched = globalThis.window as unknown as Watched;
    watched.noteShifts();
    return watched.shifts;
  });
export const announced = (page: Page) => page.evaluate(() => (globalThis.window as unknown as Watched).announced);

/** The placeholders on screen, each with how much of it is to be seen. */
export const opacities = (page: Page) =>
  page.locator("[data-loading]").evaluateAll((all) => all.map((el) => Number(getComputedStyle(el).opacity)));

/** Waits until the screen has placeholders and they can be seen. `what` names the screen if they never can. */
export const untilWaitShows = (page: Page, what?: string) =>
  expect
    .poll(async () => {
      const all = await opacities(page);
      return all.length > 0 && all.every((opacity) => opacity > 0.4);
    }, what)
    .toBe(true);

/** Waits until the content has come and is drawn, which is when the browser counts what moved. */
export async function untilLoaded(page: Page): Promise<void> {
  await expect(page.locator("[data-loading]")).toHaveCount(0);
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

/**
 * Waits until `content` can be seen. A body still filling is there with no opacity behind its placeholder, not yet as
 * tall as it will be, and Playwright calls that visible.
 */
export const untilSeen = (content: Locator) =>
  expect.poll(() => content.evaluate((el) => el.checkVisibility({ opacityProperty: true }))).toBe(true);
