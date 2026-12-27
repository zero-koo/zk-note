/** Only what is inside the frame scrolls: the line above and the bottom tabs stay where they are (zk-note#207). */

import type { Locator, Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { test } from "./fixtures.ts";
import { ask } from "./notes.ts";
import { letPass } from "./pause.ts";
import { signIn } from "./sign-in.ts";
import { tabs } from "./tabs.ts";

const DAY = "2030-01-05";
/** A phone, and 갤럭시 Z Fold8 folded, opened, and opened on its side. In CSS px. */
const SIZES = [
  [390, 844],
  [416, 657],
  [704, 933],
  [933, 704],
] as const;

const makeTask = (page: Page, task: object) => ask(page, "mutation", "tasks:create", task) as Promise<string>;

/** A 프로젝트 whose 태스크 has more 하위 태스크 than fit any of `SIZES`, all due on `DAY`. */
async function makeFamily(page: Page): Promise<{ projectId: string; parentId: string }> {
  const projectId = (await ask(page, "mutation", "projects:create", { name: "이사" })) as string;
  const parentId = await makeTask(page, { title: "짐 싸기", dueDate: DAY, projectId });
  // One at a time: they take the next number of one 프로젝트, and at once some are refused.
  for (let i = 1; i <= 16; i++) {
    await makeTask(page, { title: `상자 ${i}`, dueDate: DAY, projectId, parentId });
  }
  return { projectId, parentId };
}

const boxOf = async (part: Locator) => ((await part.count()) === 0 ? null : await part.boundingBox());
/** Where the line above and the bottom tabs are. A wide screen has no tabs. */
const frameOf = async (page: Page) => ({ above: await boxOf(page.getByRole("banner")), tabs: await boxOf(tabs(page)) });

test.describe("손가락으로", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 1280, height: 800 } });

  /** Drags up from the middle of the screen, far past the end of what is there. */
  async function dragPastEnd(page: Page): Promise<void> {
    const { width, height } = page.viewportSize()!;
    const cdp = await page.context().newCDPSession(page);
    // The first ends where the content does, and the next is what could move the rest.
    for (let i = 0; i < 2; i++) {
      await cdp.send("Input.synthesizeScrollGesture", {
        x: width / 2,
        y: height / 2,
        yDistance: -4000,
        speed: 20_000,
        gestureSourceType: "touch",
      });
    }
    await cdp.detach();
  }

  test("하위 태스크가 많은 화면을 끝까지 내려도 화면 틀은 제자리고 끝이 다 보인다", async ({ page, user }) => {
    await signIn(page, user);
    const { projectId, parentId } = await makeFamily(page);

    for (const path of ["/tasks", `/projects/${projectId}`, `/tasks/${parentId}`]) {
      for (const [width, height] of SIZES) {
        await test.step(`${path} ${width}x${height}`, async () => {
          await page.setViewportSize({ width, height });
          await page.goto(path);
          await expect(page.getByRole("main").getByText("상자 16")).toBeAttached();
          const frame = await frameOf(page);
          expect(frame.above?.y).toBe(0);
          expect(frame.tabs !== null).toBe(width <= 760);

          await dragPastEnd(page);
          await expect.poll(() => frameOf(page)).toEqual(frame);
          const main = (await page.getByRole("main").boundingBox())!;
          expect(main.y).toBeLessThan(0);
          expect(main.y + main.height).toBeLessThanOrEqual((frame.tabs?.y ?? height) + 1);
        });
      }
    }
  });
});

test("캘린더의 우측 패널을 끝까지 내려도 화면 틀은 제자리다", async ({ page, user }) => {
  await signIn(page, user);
  await makeFamily(page);
  await page.setViewportSize({ width: 1300, height: 500 });
  await page.goto(`/calendar?d=${DAY}`);
  const panel = page.getByRole("complementary", { name: "우측 패널" });
  await expect(panel.getByText("상자 16")).toBeAttached();
  const frame = await frameOf(page);

  await panel.hover();
  for (let i = 0; i < 4; i++) {
    await page.mouse.wheel(0, 1500);
    // Until the browser takes the next as another turn of the wheel, which may scroll what is around the panel.
    await letPass(page, 300);
  }
  await expect.poll(() => frameOf(page)).toEqual(frame);
  await expect(panel.getByRole("textbox")).toBeInViewport({ ratio: 1 });
});
