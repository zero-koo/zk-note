import type { Page } from "@playwright/test";

/** The files of a screen not yet opened wait on their way, until what this returns is called. */
export async function holdFiles(page: Page): Promise<() => void> {
  let letThrough = () => {};
  const mayCome = new Promise<void>((resolve) => {
    letThrough = resolve;
  });
  await page.route(/\/assets\/.*\.js/u, async (route) => {
    await mayCome;
    await route.continue();
  });
  return letThrough;
}
