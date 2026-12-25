/** How far down a screen is when it opens: every screen shares the shell's one scroller. */

import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { untilKept } from "./device-cache.ts";
import { test } from "./fixtures.ts";
import { body, onAnotherDevice, openNewNote, untilWritable, write } from "./notes.ts";
import { signIn } from "./sign-in.ts";

const title = (page: Page) => page.getByLabel("노트 제목");
const inTree = (page: Page, name: string) =>
  page.getByRole("list", { name: "노트 목록" }).getByRole("link", { name, exact: true });
const scroller = (page: Page) => page.locator('[data-scroll-restoration-id="screen"]');
const scrolled = (page: Page) => scroller(page).evaluate((el) => el.scrollTop);

async function writeLongNote(page: Page, name: string): Promise<void> {
  await openNewNote(page);
  await title(page).fill(name);
  await page.keyboard.press("Enter");
  for (let i = 1; i <= 60; i++) {
    await page.keyboard.insertText(`${i}번째 줄`);
    await page.keyboard.press("Enter");
  }
  await expect(page.getByRole("status").filter({ hasText: "저장됨" })).toBeVisible();
  await expect(inTree(page, name)).toBeVisible();
}

test("내려 보던 노트에서 다른 노트를 열면 맨 위가 보이고, 뒤로 가면 보던 자리다", async ({ page, user }) => {
  await signIn(page, user);
  await writeLongNote(page, "첫 노트");
  await writeLongNote(page, "둘째 노트");
  await scroller(page).evaluate((el) => el.scrollTo(0, 500));
  await expect.poll(() => scrolled(page)).toBe(500);

  await inTree(page, "첫 노트").click();
  await expect(title(page)).toHaveValue("첫 노트");
  await expect(body(page)).toBeFocused();
  expect(await scrolled(page)).toBe(0);

  await page.goBack();
  await expect(title(page)).toHaveValue("둘째 노트");
  await expect.poll(() => scrolled(page)).toBe(500);
});

test("태스크의 줄로 노트를 열면 그 줄이 보인다", async ({ page, user }) => {
  await signIn(page, user);
  await writeLongNote(page, "긴 노트");
  await page.keyboard.type("[ ] 두부");
  await expect(body(page).locator("li[data-task-id]")).toHaveCount(1);
  await expect(page.getByRole("status").filter({ hasText: "저장됨" })).toBeVisible();
  await page.getByRole("link", { name: "오늘", exact: true }).click();
  await expect(title(page)).not.toHaveValue("긴 노트");

  await page.keyboard.press("ControlOrMeta+k");
  await page.getByPlaceholder("노트·태스크·태그 검색").fill("두부");
  await page.getByRole("option", { name: "두부" }).last().click();
  await expect(page).toHaveURL(/#task-/u);
  await expect(body(page).locator("li[data-task-id]")).toBeInViewport();
  await untilWritable(page);
  await expect(body(page).locator("li[data-task-id]")).toBeInViewport();
});

test("기기에 남은 노트를 내려 보는 동안 서버의 글이 오고 풀려도 그 자리다", async ({ browser, page, user, network }) => {
  await signIn(page, user);
  await writeLongNote(page, "긴 노트");
  await untilKept(page, "notes:getBody", "60번째 줄");
  const other = await onAnotherDevice(browser, user, page);
  await write(other, "다른 기기의 글");
  await expect(other.getByRole("status").filter({ hasText: "저장됨" })).toBeVisible();
  await page.goto("/projects");

  network.holdAnswersOnceAsked("notes:getBody");
  await inTree(page, "긴 노트").click();
  await expect.poll(() => network.isHoldingAnswers).toBe(true);
  await expect(body(page)).toHaveAttribute("contenteditable", "false");
  await scroller(page).evaluate((el) => el.scrollTo(0, 500));
  await expect.poll(() => scrolled(page)).toBe(500);
  network.releaseAnswers();
  await untilWritable(page);
  await expect(body(page)).toContainText("다른 기기의 글");
  await expect(body(page)).toBeFocused();
  expect(await scrolled(page)).toBe(500);
});

test("캘린더를 내린 채 날짜를 골라도 그 자리다", async ({ page, user }) => {
  await signIn(page, user);
  await page.setViewportSize({ width: 1300, height: 350 });
  await page.goto("/calendar");
  const day = page.locator("[data-date]").nth(17);
  await day.scrollIntoViewIfNeeded();
  const before = await scrolled(page);
  expect(before).toBeGreaterThan(0);
  const date = await day.getAttribute("data-date");
  await day.click();
  await expect(page).toHaveURL(new RegExp(`d=${date}`, "u"));
  await expect(page.getByLabel("선택한 날")).toBeVisible();
  expect(await scrolled(page)).toBe(before);
});
