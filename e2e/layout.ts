/** Measuring what a finger meets: layouts wider than the screen, and controls too small to press (DESIGN.md 「Layout › 터치」). */

import { expect, type Page } from "@playwright/test";

/** 갤럭시 Z Fold8 and iPad 11" at each way they are held, a phone, and an iPad window at its narrowest. In CSS px. */
export const SCREEN_SIZES = [
  [360, 780],
  [390, 844],
  [844, 390],
  [476, 751],
  [416, 657],
  [704, 933],
  [822, 1088],
  [933, 704],
  [1088, 822],
  [834, 1194],
  [1194, 834],
  [375, 812],
] as const;

/**
 * What is wrong with the layout on screen, one line each. A control counts as
 * large as the area that presses it, which may reach past its box.
 */
const layoutFaults = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    // A pixel short is a control that starts between two.
    const TARGET = 43;
    const faults: string[] = [];
    const nameOf = (el: Element) =>
      `${el.tagName.toLowerCase()} "${(el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 40)}"`;
    const scrollsSideways = (el: Element) => /auto|scroll/u.test(getComputedStyle(el).overflowX);

    if (document.documentElement.scrollWidth > innerWidth) {
      faults.push(`the page is ${document.documentElement.scrollWidth} wide on a screen of ${innerWidth}`);
    }
    for (const el of document.querySelectorAll("*")) {
      // Code, wide tables and the status segments scroll in a box of their own.
      const isMeantTo = el.matches("pre code, .tableWrapper, fieldset, [role=group]");
      if (!isMeantTo && scrollsSideways(el) && el.scrollWidth > el.clientWidth + 1 && el.checkVisibility()) {
        faults.push(`${nameOf(el)} scrolls sideways: ${el.scrollWidth} in ${el.clientWidth}`);
      }
    }

    // What is open over the screen covers parts of the controls under it.
    const open = [...document.querySelectorAll("[data-slot$=-content][data-open], [data-slot=command]")].at(-1) ?? document;
    const controls = open.querySelectorAll<HTMLElement>(
      "a[href], button, input, textarea, select, summary, [role=menuitem], [role=menuitemradio], [role=option], [data-date]",
    );
    for (const el of controls) {
      if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) {
        continue;
      }
      // Not to be pressed now, such as those of a row while 태스크 are picked.
      if (el.closest("[inert]")) {
        continue;
      }
      // A link within a sentence is as tall as its line (WCAG 2.5.8 leaves those out).
      if (el.matches("p a, .note-body a, .note-body .wiki-link")) {
        continue;
      }
      // As large as it is zoomed, and cut off where the 그래프 ends.
      if (el.matches("[aria-label=그래프] a, [data-note]")) {
        continue;
      }
      el.scrollIntoView({ block: "center", inline: "nearest" });
      const box = el.getBoundingClientRect();
      if (box.width < 2 || box.height < 2) {
        continue;
      }
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      const presses = (px: number, py: number) => {
        const hit = document.elementFromPoint(px, py);
        return hit !== null && (el.contains(hit) || (hit.closest("label") as HTMLLabelElement | null)?.control === el);
      };
      if (!presses(x, y)) {
        // Not a control for a finger: another beside it does the same.
        if (getComputedStyle(el).pointerEvents !== "none") {
          faults.push(`${nameOf(el)} is covered by ${nameOf(document.elementFromPoint(x, y) ?? document.body)}`);
        }
        continue;
      }
      if (box.left < -1 || box.right > innerWidth + 1) {
        faults.push(`${nameOf(el)} is cut off: ${Math.round(box.left)} to ${Math.round(box.right)}`);
      }
      const reach = (dx: number, dy: number) => {
        let n = 0;
        while (n < TARGET && presses(x + dx * (n + 1), y + dy * (n + 1))) {
          n += 1;
        }
        return n;
      };
      const width = Math.round(reach(-1, 0) + reach(1, 0) + 1);
      const up = reach(0, -1);
      const down = reach(0, 1);
      // The checkboxes of a 노트 and their fold buttons stand closer. Each takes half of the way to the lines beside it,
      // 8px apart, and a line that starts between two pixels gives one of them away.
      const line = el.matches(".note-body li > label > input, .note-body .task-fold") ? el.closest("li") : null;
      const height = Math.round(line ? 2 * Math.min(up, down) + 1 : up + down + 1);
      if (width < TARGET || height < (line ? Number.parseFloat(getComputedStyle(line).lineHeight) + 5 : TARGET)) {
        faults.push(`${nameOf(el)} takes a press on ${Math.min(width, 99)}x${Math.min(height, 99)}`);
      }
    }
    return [...new Set(faults)];
  });

/** Checks what is on screen, called `what` when it fails, at each of `sizes`. */
export async function expectNoFaults(
  page: Page,
  what: string,
  sizes: readonly (readonly [number, number])[] = SCREEN_SIZES,
): Promise<void> {
  const isSignedOut = await page.getByRole("heading", { name: "ZK-Note" }).isVisible();
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await expect(page.getByLabel("하단 탭")).toHaveCount(!isSignedOut && width <= 760 ? 1 : 0);
    await expect.poll(() => layoutFaults(page), `${what} ${width}x${height}`).toEqual([]);
  }
}
