import { expect, type Locator, type Page } from "@playwright/test";
import { known } from "../src/lib/known.ts";
import { finger } from "./finger.ts";
import { letPass } from "./pause.ts";

/** Has the next sheet take four seconds to come up, for a test to press what is in it on the way. */
export const slowSheet = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const onRise = ({ target }: Event) => {
      if (target instanceof HTMLElement && target.dataset.slot === "drawer-content") {
        document.removeEventListener("transitionrun", onRise);
        for (const rise of target.getAnimations()) {
          rise.updatePlaybackRate(0.05);
        }
      }
    };
    document.addEventListener("transitionrun", onRise);
  });

/** The middle of `target` once it has come up far enough to be pressed there. */
export async function whenUp(target: Locator): Promise<{ x: number; y: number }> {
  const middle = () =>
    target.evaluate((el) => {
      const { x, y, width, height } = el.getBoundingClientRect();
      const at = { x: x + width / 2, y: y + height / 2 };
      return el.contains(document.elementFromPoint(at.x, at.y)) ? at : null;
    });
  await expect.poll(middle).not.toBeNull();
  return known(await middle(), "what came up");
}

/** Taps `target` in a sheet on its way up, as a finger does: it stays down for a moment. */
export async function pressRising(page: Page, target: Locator): Promise<void> {
  const touch = await finger(page, await whenUp(target));
  await letPass(page, 100);
  await touch.lift();
}
