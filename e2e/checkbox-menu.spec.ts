/** The menu of a checkbox under a finger, and where the cursor is once a menu closes (zk-note#109). */

import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { body, openNewNote, withTask } from "./notes";
import { signIn } from "./sign-in";

const menu = (page: Page) => page.getByRole("menu");
const checkbox = (page: Page) => body(page).getByRole("checkbox");

/** A 노트 with a 태스크, and the cursor in 「쓰던 글」 before its last letter. */
async function openWriting(page: Page): Promise<void> {
  await openNewNote(page);
  await body(page).click();
  await page.keyboard.type("쓰던 글");
  await page.keyboard.press("Enter");
  await page.keyboard.type("[ ] 장보기");
  await expect(withTask(body(page))).toHaveCount(1);
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("End");
  await page.keyboard.press("ArrowLeft");
}

/** What is typed next goes where the cursor was. */
async function expectCursorBack(page: Page): Promise<void> {
  await expect(body(page)).toBeFocused();
  await page.keyboard.type("큰 ");
  await expect(body(page).locator("p").first()).toHaveText("쓰던 큰 글");
}

test.describe("손가락으로", () => {
  test.use({ hasTouch: true });

  /** Rests a finger on the checkbox until its menu is there, and lets go. */
  async function hold(page: Page): Promise<void> {
    const touch = await page.context().newCDPSession(page);
    const box = (await checkbox(page).boundingBox())!;
    const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
    await expect(menu(page)).toBeVisible();
    await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    // Nothing is to come of it.
    await page.waitForTimeout(500);
  }

  test.beforeEach(async ({ page, user }) => {
    await signIn(page, user);
    await openWriting(page);
    await page.setViewportSize({ width: 390, height: 844 });
  });

  test("길게 눌러 연 상태 메뉴는 손을 떼도 열려 있고 고를 수 있다", async ({ page }) => {
    await hold(page);
    await expect(menu(page)).toBeVisible();
    await expect(checkbox(page)).not.toBeChecked();
    await page.getByRole("menuitemradio", { name: "진행 중" }).tap();
    await expect(body(page).locator('li[data-status="in_progress"]')).toHaveCount(1);
    await expect(menu(page)).toHaveCount(0);
    await expectCursorBack(page);
  });

  test("길게 눌러 연 상태 메뉴를 바깥을 눌러 닫으면 커서가 있던 곳으로 돌아온다", async ({ page }) => {
    await hold(page);
    await expect(menu(page)).toBeVisible();
    await page.touchscreen.tap(195, 700);
    await expect(menu(page)).toHaveCount(0);
    await expectCursorBack(page);
  });
});

test("오른쪽 클릭으로 연 상태 메뉴를 바깥을 눌러 닫으면 커서가 있던 곳으로 돌아온다", async ({ page, user }) => {
  await signIn(page, user);
  await openWriting(page);
  await checkbox(page).click({ button: "right" });
  await expect(menu(page)).toBeVisible();
  await page.mouse.click(900, 600);
  await expect(menu(page)).toHaveCount(0);
  await expectCursorBack(page);
});

test("상태 메뉴를 연 채 제목을 누르면 커서는 제목에 남는다", async ({ page, user }) => {
  await signIn(page, user);
  await openWriting(page);
  await checkbox(page).click({ button: "right" });
  await expect(menu(page)).toBeVisible();
  const title = page.getByLabel("노트 제목");
  const box = (await title.boundingBox())!;
  await page.mouse.click(box.x + 20, box.y + box.height / 2);
  await expect(menu(page)).toHaveCount(0);
  await page.waitForTimeout(200);
  await expect(title).toBeFocused();
});
