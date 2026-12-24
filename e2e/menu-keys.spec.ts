/** A menu takes the keys from the moment it is on screen, however late the next frame comes (menu-focus.ts). */

import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { body, openNewNote, write } from "./notes";
import { signIn } from "./sign-in";

test.beforeEach(async ({ page, user }) => {
  await signIn(page, user);
  await openNewNote(page);
});

/** Does `act` while the page gets no animation frame, as when the machine is busy. */
async function withoutFrames(page: Page, act: () => Promise<void>): Promise<void> {
  await page.evaluate(() => {
    const { requestAnimationFrame: request, cancelAnimationFrame: cancel } = window;
    const held = new Map<number, FrameRequestCallback>();
    let lastId = 0;
    window.requestAnimationFrame = (callback) => {
      held.set(--lastId, callback);
      return lastId;
    };
    window.cancelAnimationFrame = (id) => void (held.delete(id) || cancel(id));
    Object.assign(window, {
      releaseFrames() {
        Object.assign(window, { requestAnimationFrame: request, cancelAnimationFrame: cancel });
        for (const callback of held.values()) request(callback);
      },
    });
  });
  await act();
  await page.evaluate(() => (window as unknown as { releaseFrames(): void }).releaseFrames());
}

for (const key of ["End", "ArrowDown"]) {
  test(`키보드로 연 메뉴는 바로 누른 ${key} 를 놓치지 않는다`, async ({ page }) => {
    await write(page, "글");
    await page.getByRole("button", { name: "노트 메뉴" }).focus();
    await withoutFrames(page, async () => {
      await page.keyboard.press("Enter");
      await expect(page.getByRole("menuitem", { name: "휴지통으로 옮기기" })).toBeVisible();
      await page.keyboard.press(key);
      await page.keyboard.press("Enter");
    });
    await expect(page.getByText("휴지통에 있는 노트입니다.")).toBeVisible();
  });
}

test("체크박스에서 연 상태 메뉴는 바로 누른 키를 본문에 흘리지 않는다", async ({ page }) => {
  await body(page).click();
  await page.keyboard.type("[ ] 장보기");
  const task = body(page).locator("li[data-task-id]");
  await expect(task).toHaveCount(1);
  await withoutFrames(page, async () => {
    await task.locator("input").click({ button: "right" });
    await expect(page.getByRole("menuitem", { name: "단순 체크박스로 바꾸기" })).toBeVisible();
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
  });
  await expect(task).toHaveCount(0);
  await expect(body(page).locator("li")).toHaveCount(1);
});

test("목록에서 오른쪽 클릭으로 연 메뉴도 바로 누른 키를 받는다", async ({ page }) => {
  await body(page).click();
  await page.keyboard.type("[ ] 장보기");
  await expect(body(page).locator("li[data-task-id]")).toHaveCount(1);
  await page.goto("/tasks");
  const row = page.getByRole("listitem").filter({ has: page.getByRole("checkbox", { name: "장보기" }) });
  await withoutFrames(page, async () => {
    await row.click({ button: "right" });
    await expect(page.getByRole("menuitem", { name: "휴지통으로 옮기기" })).toBeVisible();
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
  });
  await expect(page.getByRole("alertdialog", { name: "이 태스크를 휴지통으로 옮길까요?" })).toBeVisible();
});
