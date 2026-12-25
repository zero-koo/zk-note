/** The 프로젝트 listed in the sidebar, folded and unfolded (zk-note#62). */

import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { untilKept } from "./device-cache.ts";
import { test } from "./fixtures.ts";
import { ask } from "./notes.ts";
import { signIn } from "./sign-in.ts";

const sidebar = (page: Page) => page.getByRole("navigation", { name: "주요 화면" });
const list = (page: Page) => sidebar(page).getByRole("list", { name: "프로젝트 바로가기" });
const fold = (page: Page) => sidebar(page).getByRole("button", { name: "프로젝트 목록" });
const all = (page: Page) => sidebar(page).getByRole("link", { name: "프로젝트", exact: true });
const title = (page: Page, name: string) => page.getByRole("main").getByRole("heading", { name, level: 1 });
const makeProject = (page: Page, name: string) => ask(page, "mutation", "projects:create", { name }) as Promise<string>;

test.beforeEach(async ({ page, user }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page, user);
});

test("프로젝트를 이름 순으로 남은 태스크 수와 함께 보이고, 누르면 그 프로젝트로 간다", async ({ page }) => {
  await expect(all(page)).toBeVisible();
  await expect(fold(page)).toHaveCount(0);
  // No empty list is left between the rows.
  const bottom = (box: { y: number; height: number } | null) => box!.y + box!.height;
  const calendar = sidebar(page).getByRole("link", { name: "캘린더" });
  expect((await calendar.boundingBox())!.y).toBe(bottom(await all(page).boundingBox()));

  const moving = await makeProject(page, "이사");
  await makeProject(page, "결제 이전");
  const old = await makeProject(page, "끝난 일");
  await ask(page, "mutation", "projects:setArchived", { projectId: old, archived: true });
  const parentId = await ask(page, "mutation", "tasks:create", { title: "짐 싸기", projectId: moving });
  await ask(page, "mutation", "tasks:create", { title: "상자 사기", parentId });
  await ask(page, "mutation", "tasks:create", { title: "집 구하기", projectId: moving, status: "done" });
  await expect(list(page).getByRole("link")).toHaveText(["결제 이전", /^이사/u]);

  await list(page).getByRole("link", { name: "이사 남은 태스크 2개" }).click();
  await expect(title(page, "이사")).toBeVisible();
  await expect(page.getByText("열린 태스크 2개")).toBeVisible();
  await expect(list(page).locator("[aria-current=page]")).toHaveText(/^이사/u);
  await expect(sidebar(page).locator("[aria-current=page]")).toHaveCount(1);

  await fold(page).click();
  await expect(sidebar(page).locator("[aria-current=page]")).toHaveText("프로젝트");
  await all(page).click();
  await expect(title(page, "프로젝트")).toBeVisible();
  const row = page.getByRole("main").getByRole("listitem").filter({ hasText: "이사" });
  await expect(row).toContainText("2개 열림");

  await page.goto(`/projects/${old}`);
  await fold(page).click();
  await expect(list(page).getByRole("link")).toHaveCount(2);
  await expect(sidebar(page).locator("[aria-current=page]")).toHaveText("프로젝트");
});

test("키보드로 접고 펴며, 접은 것은 다시 열어도 그대로다", async ({ page }) => {
  await makeProject(page, "이사");
  await expect(list(page)).toBeVisible();
  await all(page).focus();
  await page.keyboard.press("Tab");
  await expect(fold(page)).toBeFocused();
  await expect(fold(page)).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Tab");
  await expect(list(page).getByRole("link", { name: "이사" })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Enter");
  await expect(fold(page)).toBeFocused();
  await expect(fold(page)).toHaveAttribute("aria-expanded", "false");
  await expect(list(page)).toHaveCount(0);

  await page.reload();
  await expect(fold(page)).toHaveAttribute("aria-expanded", "false");
  await expect(list(page)).toHaveCount(0);
  await fold(page).press("Space");
  await expect(list(page)).toBeVisible();
  await page.reload();
  await expect(list(page).getByRole("link", { name: "이사" })).toBeVisible();
});

test("서버에 닿지 않아도 목록과 남은 태스크 수가 보이고 접을 수 있다", async ({ page, network }) => {
  const projectId = await makeProject(page, "이사");
  await ask(page, "mutation", "tasks:create", { title: "짐 싸기", projectId });
  await list(page).getByRole("link", { name: "이사 남은 태스크 1개" }).click();
  await expect(title(page, "이사")).toBeVisible();
  await untilKept(page, "projects:list", "이사");
  await untilKept(page, "tasks:list", "짐 싸기");
  await untilKept(page, "projects:get", "짐 싸기");

  await network.cutBackend();
  await page.goto("/tasks");
  await list(page).getByRole("link", { name: "이사 남은 태스크 1개" }).click();
  await expect(title(page, "이사")).toBeVisible();
  await fold(page).click();
  await expect(list(page)).toHaveCount(0);
});

test("프로젝트가 많아도 노트 목록의 자리가 남고, 보고 있는 프로젝트의 줄이 보인다", async ({ page }) => {
  let last = "";
  for (let i = 10; i < 40; i++) {
    last = await makeProject(page, `프로젝트 ${i}`);
  }
  for (let i = 0; i < 6; i++) {
    await ask(page, "mutation", "dailyNotes:open", { date: `2026-01-0${i + 1}` });
  }
  await ask(page, "mutation", "notes:create", { title: "계획" });
  await page.goto(`/projects/${last}`);
  await expect(list(page).getByRole("link")).toHaveCount(30);
  await expect(list(page).getByRole("link", { name: "프로젝트 39" })).toBeInViewport({ ratio: 1 });

  const tree = page.getByRole("navigation", { name: "노트", exact: true });
  for (const height of [1000, 800, 600]) {
    await page.setViewportSize({ width: 1280, height });
    expect((await sidebar(page).boundingBox())!.height).toBeLessThan(330);
    expect((await tree.boundingBox())!.height).toBeGreaterThanOrEqual(180);
    await tree.getByRole("link", { name: "휴지통" }).scrollIntoViewIfNeeded();
    await expect(tree.getByRole("link", { name: "계획" })).toBeInViewport({ ratio: 1 });
  }
});
