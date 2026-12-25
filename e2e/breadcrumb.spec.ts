/** Going up to a list from the breadcrumb line, with the real router. */

import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { test } from "./fixtures.ts";
import { signIn } from "./sign-in.ts";

const crumbs = (page: Page) => page.getByRole("navigation", { name: "위치" });

test("태스크·휴지통·프로젝트 화면의 경로에서 목록으로 돌아간다", async ({ page, user }) => {
  await signIn(page, user);
  await page.goto("/projects");
  await page.getByLabel("새 프로젝트 이름").fill("이사");
  await page.getByRole("button", { name: "만들기", exact: true }).click();
  await page.getByRole("main").getByRole("link", { name: "이사" }).click();
  await page.getByLabel("새 태스크").fill("짐 싸기");
  await page.keyboard.press("Enter");
  await expect(crumbs(page)).toHaveText("프로젝트/이사");
  const project = page.url();
  await page.getByRole("link", { name: "짐 싸기 열기" }).click();
  await expect(crumbs(page)).toContainText("짐 싸기");

  const toTasks = crumbs(page).getByRole("link", { name: "태스크" });
  await expect(toTasks).not.toHaveAttribute("aria-current");
  await toTasks.hover();
  await expect(toTasks).toHaveCSS("text-decoration-line", "underline");
  await toTasks.click();
  await expect(page).toHaveURL(/\/tasks$/u);
  await expect(crumbs(page)).toHaveText("태스크/전체 목록");
  await expect(crumbs(page).getByRole("link")).toHaveCount(0);

  await page.goto("/tasks/trash");
  await toTasks.click();
  await expect(page).toHaveURL(/\/tasks$/u);

  await page.goto(project);
  const toProjects = crumbs(page).getByRole("link", { name: "프로젝트" });
  await expect(toProjects).toBeVisible();
  await page.getByRole("button", { name: "사이드바 접기" }).click();
  await page.getByRole("button", { name: "사이드바 펼치기" }).focus();
  await page.keyboard.press("Tab");
  await expect(toProjects).toBeFocused();
  await expect(toProjects).toHaveCSS("outline-style", "solid");
  // The ring is drawn outside the link, so the line must not cut it off.
  await expect(crumbs(page)).toHaveCSS("overflow", "visible");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/projects$/u);
});
