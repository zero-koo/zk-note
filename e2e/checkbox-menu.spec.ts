/** The menu of a checkbox under a finger, and where the cursor is once a menu closes (zk-note#109). */

import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { test } from "./fixtures.ts";
import { body, openNewNote, withTask } from "./notes.ts";
import { letPass } from "./pause.ts";
import { signIn } from "./sign-in.ts";
import { tabs } from "./tabs.ts";

const menu = (page: Page) => page.getByRole("menu");
const checkbox = (page: Page) => body(page).getByRole("checkbox");

/** Writes a 태스크 in the open 노트, and leaves the cursor in 「쓰던 글」 before its last letter. */
async function beWriting(page: Page): Promise<void> {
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
    // Waits until it has stopped scrolling.
    const label = body(page).locator("li > label");
    await label.click({ trial: true });
    const box = (await label.boundingBox())!;
    const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
    await expect(menu(page)).toBeVisible();
    await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    // Nothing is to come of it.
    await letPass(page, 500);
  }

  test.beforeEach(async ({ page, user }) => {
    await signIn(page, user);
    await openNewNote(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(tabs(page)).toBeVisible();
    await beWriting(page);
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

test("오른쪽 클릭으로 연 상태 메뉴는 어디를 눌러 닫아도 커서가 있던 곳으로 돌아온다", async ({ page, user }) => {
  await signIn(page, user);
  await openNewNote(page);
  await beWriting(page);
  // A slow machine once let the press through to what is under the menu.
  await (await page.context().newCDPSession(page)).send("Emulation.setCPUThrottlingRate", { rate: 10 });
  const title = (await page.getByLabel("노트 제목").boundingBox())!;
  const text = (await body(page).boundingBox())!;
  for (const [x, y] of [
    [title.x + 20, title.y + title.height / 2],
    [text.x + 20, text.y + text.height - 20],
    [text.x - 20, text.y + text.height + 40],
  ]) {
    await checkbox(page).click({ button: "right" });
    await expect(menu(page)).toBeVisible();
    await page.mouse.click(x, y);
    await expect(menu(page)).toHaveCount(0);
    await expect(body(page)).toBeFocused();
  }
  await expectCursorBack(page);
});

test("상태 메뉴가 열려 있을 때 다른 체크박스를 오른쪽 클릭하면 그 체크박스의 메뉴가 열린다", async ({ page, user }) => {
  await signIn(page, user);
  await openNewNote(page);
  await body(page).click();
  await page.keyboard.type("[ ] 장보기");
  await page.keyboard.press("Enter");
  await page.keyboard.type("우유");
  await expect(withTask(body(page))).toHaveCount(2);
  // Into a 체크박스, whose menu is unlike that of a 태스크.
  await checkbox(page).last().click({ button: "right" });
  await page.getByRole("menuitem", { name: "체크박스로 바꾸기" }).click();
  await expect(withTask(body(page))).toHaveCount(1);

  // The lower one first: its menu opens below it, clear of the other.
  await checkbox(page).last().click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: "태스크로 바꾸기" })).toBeVisible();
  const other = (await checkbox(page).first().boundingBox())!;
  await page.mouse.click(other.x + other.width / 2, other.y + other.height / 2, { button: "right" });
  await expect(page.getByRole("menuitemradio", { name: "진행 중" })).toBeVisible();
});

test("상태 메뉴를 다른 체크박스의 오른쪽 클릭으로 닫아도, 그 메뉴를 닫으면 커서가 있던 곳으로 돌아온다", async ({
  page,
  user,
}) => {
  await signIn(page, user);
  await openNewNote(page);
  await body(page).click();
  await page.keyboard.type("쓰던 글");
  await page.keyboard.press("Enter");
  await page.keyboard.type("[ ] 장보기");
  await page.keyboard.press("Enter");
  await page.keyboard.type("우유");
  await expect(withTask(body(page))).toHaveCount(2);
  for (const key of ["ArrowUp", "ArrowUp", "End", "ArrowLeft"]) {
    await page.keyboard.press(key);
  }
  // The lower one first: its menu opens below it, clear of the other.
  await checkbox(page).last().click({ button: "right" });
  await expect(menu(page)).toBeVisible();
  const other = (await checkbox(page).first().boundingBox())!;
  await page.mouse.click(other.x + other.width / 2, other.y + other.height / 2, { button: "right" });
  const isAtOther = async () => (await menu(page).boundingBox())!.y < other.y + 60;
  await expect.poll(isAtOther).toBe(true);
  await page.keyboard.press("Escape");
  await expect(menu(page)).toHaveCount(0);
  await expectCursorBack(page);
});
