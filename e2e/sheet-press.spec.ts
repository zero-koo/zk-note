/** Pressing what is in a sheet while it still comes up (zk-note#224). The 대화 is in `chat.spec.ts`. */

import { expect, type Page } from "@playwright/test";
import { finger } from "./finger.ts";
import { test } from "./fixtures.ts";
import { ask } from "./notes.ts";
import { letPass } from "./pause.ts";
import { pressRising, slowSheet, whenUp } from "./rising-sheet.ts";
import { signIn } from "./sign-in.ts";
import { accountButton, accountMenu, tabs } from "./tabs.ts";

test.use({ hasTouch: true, isMobile: true });
test.beforeEach(async ({ page, user }) => {
  await signIn(page, user);
  await page.setViewportSize({ width: 390, height: 844 });
});

const bottomOf = (page: Page) =>
  page.locator("[data-slot=drawer-content]").evaluate((sheet) => Math.round(sheet.getBoundingClientRect().bottom));
const tabsTop = (page: Page) => tabs(page).evaluate((bar) => Math.round(bar.getBoundingClientRect().top));

test("올라오는 계정 메뉴의 줄을 누르면 그 화면으로 간다", async ({ page }) => {
  await slowSheet(page);
  await accountButton(page).tap();
  await pressRising(page, accountMenu(page).getByRole("link", { name: "설정" }));
  await expect(page).toHaveURL("/settings");
});

test("올라오는 그날의 시트에서 태스크를 체크하면 끝난다", async ({ page }) => {
  await ask(page, "mutation", "tasks:create", { title: "보고", dueDate: "2031-05-14" });
  await page.goto("/calendar?d=2031-05-14");
  const day = page.locator('[data-date="2031-05-14"]');
  await expect(day).toContainText("보고");
  await slowSheet(page);
  await day.tap();
  const done = page.getByRole("dialog", { name: "선택한 날" }).getByRole("checkbox", { name: "보고" });
  await expect(done).toBeEnabled();
  await pressRising(page, done);
  await expect(done).toBeChecked();
});

test("올라오는 습관 폼에서 횟수를 누르면 골라진다", async ({ page }) => {
  await page.getByRole("button", { name: "노트 메뉴" }).tap();
  await slowSheet(page);
  await page.getByRole("menuitem", { name: "습관 더하기" }).tap();
  const weekly = page.getByRole("dialog", { name: "새 습관" }).getByRole("button", { name: "일주일에 몇 번" });
  await pressRising(page, weekly);
  await expect(weekly).toHaveAttribute("aria-pressed", "true");
});

test("올라오는 시트는 누르고 있으면 멈추고, 끌면 끝까지 올라온 뒤 끌어서 닫을 수 있다", async ({ page }) => {
  await slowSheet(page);
  await accountButton(page).tap();
  const name = accountMenu(page).getByText("앨리스", { exact: true });
  const from = await whenUp(name);
  const early = await finger(page, from);
  const held = await bottomOf(page);
  expect(held).toBeGreaterThan(await tabsTop(page));
  await letPass(page, 500);
  expect(await bottomOf(page)).toBe(held);
  await early.moveTo({ x: from.x, y: from.y + 60 });
  await early.lift();
  await expect.poll(() => bottomOf(page)).toBe(await tabsTop(page));

  const up = await whenUp(name);
  const late = await finger(page, up);
  await late.moveTo({ x: up.x, y: up.y + 400 });
  await late.lift();
  await expect(accountMenu(page)).toHaveCount(0);
});
