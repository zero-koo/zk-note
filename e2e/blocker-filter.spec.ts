/** Narrowing 태스크 by 선행 작업 on both screens that list them, with a real backend. */

import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { test } from "./fixtures.ts";
import { ask, noteId, onAnotherDevice } from "./notes.ts";
import { signIn } from "./sign-in.ts";

const chip = (page: Page) => page.getByRole("button", { name: /^선행 작업/u });
const rows = (page: Page) => page.getByRole("main").getByRole("checkbox");
const box = (page: Page, title: string) => page.getByRole("checkbox", { name: title, exact: true });

async function add(page: Page, title: string): Promise<void> {
  await page.getByLabel("새 태스크").fill(title);
  await page.keyboard.press("Enter");
  await expect(box(page, title)).toBeVisible();
}

async function expectShown(page: Page, expected: string[]): Promise<void> {
  await expect.poll(() => rows(page).evaluateAll((all) => all.map((el) => el.getAttribute("aria-label")))).toEqual(expected);
}

async function choose(page: Page, option: string): Promise<void> {
  await chip(page).click();
  await page.getByRole("menuitemradio", { name: option }).click();
}

/** A 프로젝트 with 「벽 칠하기」 waiting on 「가구 빼기」, open at its page. */
async function makeProject(page: Page): Promise<void> {
  await page.goto("/projects");
  await page.getByLabel("새 프로젝트 이름").fill("이사");
  await page.getByRole("button", { name: "만들기", exact: true }).click();
  await page.getByRole("main").getByRole("link", { name: "이사" }).click();
  await add(page, "가구 빼기");
  await add(page, "벽 칠하기");
  const project = page.url();
  await page.getByRole("link", { name: "벽 칠하기 열기" }).click();
  await page.getByRole("button", { name: "선행 작업 추가" }).click();
  await page.getByRole("option", { name: /가구 빼기/u }).click();
  await expect(page.getByRole("list", { name: "선행 작업" })).toContainText("가구 빼기");
  // Shown at once, it is not in the outbox: the page going now may take it along.
  await expect
    .poll(async () => ((await ask(page, "query", "tasks:get", { taskId: noteId(page) })) as { blockers: unknown[] }).blockers)
    .toHaveLength(1);
  await page.goto(project);
  await expect(page.getByText("막힘", { exact: true })).toBeVisible();
}

for (const screen of ["프로젝트", "태스크"] as const) {
  test(`${screen} 화면에서 막힘과 시작 가능으로 거르고, 선행 작업을 닫으면 시작 가능에 나타난다`, async ({
    page,
    user,
    browser,
  }) => {
    await signIn(page, user);
    await makeProject(page);
    if (screen === "태스크") {
      await page.goto("/tasks");
    }
    await expectShown(page, ["가구 빼기", "벽 칠하기"]);

    await choose(page, "막힘");
    await expectShown(page, ["벽 칠하기"]);
    await add(page, "새 할 일");
    await expect(chip(page)).toHaveAccessibleName("선행 작업");
    await expectShown(page, ["가구 빼기", "벽 칠하기", "새 할 일"]);

    await choose(page, "시작 가능");
    await expectShown(page, ["가구 빼기", "새 할 일"]);
    await add(page, "또 할 일");
    await expect(chip(page)).toHaveAccessibleName("선행 작업: 시작 가능");

    const other = await onAnotherDevice(browser, user, page);
    await box(other, "가구 빼기").click();
    await expectShown(page, ["벽 칠하기", "새 할 일", "또 할 일"]);
  });
}

test("휴대폰 너비에서 키보드만으로 고르고 푼다", async ({ page, user }) => {
  await signIn(page, user);
  await makeProject(page);
  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of [page.url(), "/tasks"]) {
    await page.goto(path);
    await expectShown(page, ["가구 빼기", "벽 칠하기"]);
    await page.getByRole("button", { name: "종류", exact: true }).focus();
    await page.keyboard.press("Tab");
    await expect(chip(page)).toBeFocused();
    await expect(chip(page)).toBeInViewport({ ratio: 1 });

    await page.keyboard.press("Enter");
    await expect(page.getByRole("menuitemradio", { name: "막힘" })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("menuitemradio", { name: "시작 가능" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expectShown(page, ["가구 빼기"]);
    await expect(chip(page)).toBeFocused();

    await page.keyboard.press("Enter");
    await expect(page.getByRole("menuitemradio", { name: "막힘" })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("menuitem", { name: "선행 작업 필터 해제" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expectShown(page, ["가구 빼기", "벽 칠하기"]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  }
});
