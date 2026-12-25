/** The right panel takes room only where it has something to show (zk-note#76). */

import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { test } from "./fixtures.ts";
import { ask, body } from "./notes.ts";
import { signIn } from "./sign-in.ts";

const WIDTH = 1440;
const panel = (page: Page) => page.getByRole("complementary", { name: "우측 패널" });
const toggle = (page: Page) => page.getByRole("button", { name: "우측 패널" });

test("보일 것이 없는 화면에는 우측 패널이 없고, 화면을 옮겨도 위쪽 줄의 버튼은 제자리에 있다", async ({ page, user }) => {
  await page.setViewportSize({ width: WIDTH, height: 800 });
  await signIn(page, user);
  const taskId = await ask(page, "mutation", "tasks:create", { title: "짐 싸기" });
  await expect(body(page)).toBeVisible();
  await expect(panel(page)).toBeVisible();
  const search = page.getByRole("button", { name: "검색 열기" });
  const place = await search.boundingBox();
  const togglePlace = await toggle(page).boundingBox();

  for (const path of [
    "/settings",
    "/notes",
    "/notes/trash",
    "/tasks",
    `/tasks/${taskId}`,
    "/tasks/trash",
    "/projects",
    "/nowhere",
  ]) {
    await page.goto(path);
    await expect(search).toBeVisible();
    await expect(page.getByRole("main").or(page.getByText("Not Found")).first(), path).toBeVisible();
    await expect(panel(page), path).toHaveCount(0);
    await expect(toggle(page), path).toHaveCount(0);
    expect(await search.boundingBox(), path).toEqual(place);
  }
  await page.goto("/calendar");
  await expect(panel(page)).toBeVisible();
  expect(await search.boundingBox()).toEqual(place);
  expect(await toggle(page).boundingBox()).toEqual(togglePlace);
});
