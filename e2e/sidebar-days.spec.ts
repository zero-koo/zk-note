/** The 데일리 노트 before the last five, folded by month in the sidebar (zk-note#78). */

import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { untilKept } from "./device-cache.ts";
import { test } from "./fixtures.ts";
import { expectNoFaults } from "./layout.ts";
import { ask } from "./notes.ts";
import { signIn } from "./sign-in.ts";
import { toNotes } from "./tabs.ts";

const NOW = new Date("2026-12-14T10:00:00+09:00");
test.use({ timezoneId: "Asia/Seoul" });

const section = (page: Page) => page.getByRole("navigation", { name: "데일리 노트" });
const days = (page: Page) => section(page).getByRole("list", { name: "날짜별 데일리 노트" }).getByRole("link");
const fold = (page: Page, name: string) => section(page).getByRole("button", { name: new RegExp(`^${name}(,|$)`, "u") });
const marked = (page: Page) => section(page).locator("[aria-current]");

/** Today's is made by signing in; with four more of 12월 it fills the recent ones. */
async function makeDays(page: Page) {
  const dates = ["12-13", "12-12", "12-11", "12-10", "12-09", "12-08"].map((day) => `2026-${day}`);
  for (let day = 1; day <= 30; day++) {
    dates.push(`2026-11-${String(day).padStart(2, "0")}`);
  }
  dates.push("2025-12-31", "2025-11-30");
  await Promise.all(dates.map((date) => ask(page, "mutation", "dailyNotes:open", { date })));
  await expect(fold(page, "2025년")).toBeVisible();
  await expect(fold(page, "11월")).toHaveAccessibleName("11월, 노트 30개");
}

test.beforeEach(async ({ page, user }) => {
  await page.clock.setFixedTime(NOW);
  await signIn(page, user);
});

test("지난 날은 달과 해로 접혀 있고, 키보드로 펼치면 그 달의 날만 보이며 다시 열어도 그대로다", async ({ page }) => {
  await makeDays(page);
  await expect(days(page)).toHaveCount(5);
  await expect(section(page).getByRole("button")).toHaveText(["12월2", "11월30", "2025년2"]);

  await days(page).last().focus();
  await page.keyboard.press("Tab");
  await expect(fold(page, "12월")).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(fold(page, "11월")).toBeFocused();
  await expect(fold(page, "11월")).toHaveAttribute("aria-expanded", "true");
  await expect(days(page)).toHaveCount(35);
  await page.keyboard.press("Tab");
  await expect(days(page).filter({ hasText: "11월 30일" })).toBeFocused();
  await fold(page, "2025년").press("Space");
  await expect(section(page).getByRole("button")).toHaveText(["12월2", "11월", "2025년", "12월1", "11월1"]);

  await page.reload();
  await expect(fold(page, "2025년")).toHaveAttribute("aria-expanded", "true");
  await expect(fold(page, "12월")).toHaveAttribute("aria-expanded", "false");
  await expect(days(page)).toHaveCount(35);
  await fold(page, "11월").press("Enter");
  await expect(days(page)).toHaveCount(5);
});

test("열린 데일리 노트가 접힌 달에 있으면 그 달에, 펼치면 그 날에 표시가 있다", async ({ page }) => {
  // Lower than this, all of the sidebar scrolls. Each of the 30 days with a row of its own would not fit here either.
  await page.setViewportSize({ width: 1280, height: 800 });
  await makeDays(page);
  const noteId = await ask(page, "mutation", "dailyNotes:open", { date: "2026-11-02" });
  await page.goto(`/notes/${noteId}`);
  await expect(marked(page)).toHaveText(["11월30"]);
  await fold(page, "11월").click();
  await expect(marked(page)).toHaveText(["11월 2일 월"]);
  // The month scrolls within itself, to the day on screen.
  await expect(marked(page)).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("navigation", { name: "노트", exact: true })).toBeInViewport();

  const lastYears = await ask(page, "mutation", "dailyNotes:open", { date: "2025-12-31" });
  await page.goto(`/notes/${lastYears}`);
  await expect(marked(page)).toHaveText(["2025년2"]);
  await fold(page, "2025년").click();
  await expect(marked(page)).toHaveText(["12월1"]);
});

test("서버에 닿지 않아도 달을 펼치고, 전에 펼친 달은 태스크 수까지 보인다", async ({ page, network }) => {
  await makeDays(page);
  await ask(page, "mutation", "tasks:create", { title: "짐 싸기", linkedDate: "2026-11-30" });
  await fold(page, "11월").click();
  const day = days(page).filter({ hasText: "11월 30일" });
  await expect(day).toHaveAccessibleName(/태스크 1개 중 0개 완료/u);
  // Made after all the others: a list with it has them too.
  await ask(page, "mutation", "dailyNotes:open", { date: "2025-10-31" });
  await untilKept(page, "dailyNotes:list", "2025-10-31");
  // The list of all the 태스크 has it too, and is kept on its own.
  await untilKept(page, 'tasks:list",{"linkedDate":"2026-11-30"}', "짐 싸기");

  await network.cutBackend();
  await page.reload();
  await expect(day).toHaveAccessibleName(/태스크 1개 중 0개 완료/u);
  await fold(page, "11월").click();
  await expect(days(page)).toHaveCount(5);
  await fold(page, "12월").click();
  await expect(days(page)).toHaveCount(7);
});

test.describe("휴대폰", () => {
  test.use({ hasTouch: true, isMobile: true });

  test("노트 탭에서도 달을 펼치고, 줄이 손가락에 충분하다", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await toNotes(page);
    await makeDays(page);
    await fold(page, "11월").tap();
    await expect(days(page)).toHaveCount(35);
    await fold(page, "2025년").tap();
    await expectNoFaults(page, "펼친 달", [[390, 844]]);
  });
});
