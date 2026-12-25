/** The outline in the right panel, of the headings written in the body (zk-note#81). */

import { expect } from "@playwright/test";
import { SCREEN_SCROLLER } from "../src/components/layout/screen.ts";
import { test } from "./fixtures.ts";
import { body, openNewNote, write } from "./notes.ts";
import { signIn } from "./sign-in.ts";

test("본문에 쓴 큰 제목이 아웃라인에 나오고, 누르면 그 자리로 가 표시된다", async ({ page, user }) => {
  await page.setViewportSize({ width: 1440, height: 800 });
  await signIn(page, user);
  await openNewNote(page);
  const panel = page.getByRole("complementary").filter({ hasText: "아웃라인" });
  await expect(panel.getByText("본문에 제목이 없습니다")).toBeVisible();

  await write(page, "# 여행");
  const lines = async (count: number) => {
    for (let i = 0; i < count; i++) {
      await page.keyboard.press("Enter");
    }
  };
  await lines(20);
  await page.keyboard.type("## 짐");
  await lines(20);
  await page.keyboard.type("# 예산");
  await lines(20);

  const outline = panel.getByRole("list", { name: "아웃라인" });
  await expect(outline.getByRole("button")).toHaveText(["여행", "짐", "예산"]);
  const current = outline.locator("[aria-current=location]");
  for (const name of ["여행", "예산", "짐"]) {
    await outline.getByRole("button", { name }).click();
    await expect(body(page).getByRole("heading", { name })).toBeInViewport({ ratio: 1 });
    await expect(current).toHaveText(name);
  }
});

test("끝까지 내려 화면 위로 못 올라오는 제목도 누르면 표시되고, 끝까지 내리면 마지막 제목이 표시된다", async ({
  page,
  user,
}) => {
  await page.setViewportSize({ width: 1440, height: 800 });
  await signIn(page, user);
  await openNewNote(page);
  await write(page, "# 여행");
  for (let i = 0; i < 30; i++) {
    await page.keyboard.press("Enter");
  }
  await page.keyboard.type("## 짐");
  await page.keyboard.press("Enter");
  await page.keyboard.type("## 표");
  await page.keyboard.press("Enter");
  await page.keyboard.type("## 예산");

  const outline = page.getByRole("list", { name: "아웃라인" });
  const current = outline.locator("[aria-current=location]");
  const screen = page.locator(SCREEN_SCROLLER);
  const fromEnd = () => screen.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop);
  const wheel = async (by: number) => {
    await body(page).hover();
    await page.mouse.wheel(0, by);
  };

  await wheel(-5000);
  await expect(current).toHaveText("여행");

  await outline.getByRole("button", { name: "표" }).click();
  await expect.poll(fromEnd).toBeLessThan(1);
  await expect(current).toHaveText("표");
  // Already as far down as it goes: nothing scrolls.
  await outline.getByRole("button", { name: "짐" }).click();
  await expect(current).toHaveText("짐");

  await wheel(-5000);
  await expect(current).toHaveText("여행");
  await wheel(5000);
  await expect.poll(fromEnd).toBeLessThan(1);
  await expect(current).toHaveText("예산");
});
