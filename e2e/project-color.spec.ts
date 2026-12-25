/** A 프로젝트's color (DESIGN.md 「프로젝트 색」): the same wherever the 프로젝트 is named, and there before the server answers. */

import type { Locator } from "@playwright/test";
import { expect } from "@playwright/test";
import { untilKept } from "./device-cache.ts";
import { test } from "./fixtures.ts";
import { ask } from "./notes.ts";
import { signIn } from "./sign-in.ts";

const GRAY = "rgb(111, 113, 122)";
const GREEN = "rgb(4, 123, 48)";
const PINK = "rgb(220, 39, 148)";

test("고른 색이 프로젝트가 보이는 곳마다 나오고, 서버에 닿지 않아도 바로 보이고, 없앨 수 있다", async ({
  page,
  user,
  network,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page, user);
  const projectId = await ask(page, "mutation", "projects:create", { name: "이사" });
  const today = await page.evaluate(() => new Date().toLocaleDateString("sv"));
  const taskId = await ask(page, "mutation", "tasks:create", { title: "짐 싸기", dueDate: today, projectId });

  const main = page.getByRole("main");
  const places: [string, () => Locator][] = [
    ["/projects", () => main.getByRole("link", { name: "이사" })],
    [`/projects/${projectId}`, () => main.getByRole("heading", { name: "이사" })],
    ["/tasks", () => main.getByRole("listitem").getByTitle("이사")],
    [`/tasks/${taskId}`, () => main.getByLabel("프로젝트 바꾸기")],
    [`/tasks/${taskId}`, () => main.getByRole("link", { name: "이사" })],
    ["/tasks", () => page.getByRole("list", { name: "프로젝트 바로가기" }).getByRole("link", { name: "이사" })],
    [`/projects/${projectId}`, () => page.getByRole("navigation", { name: "위치" })],
    ["/calendar", () => main.getByRole("button", { name: /오늘.*태스크 1개/u })],
    ["/calendar", () => page.getByRole("list", { name: "이날이 기한인 태스크" }).getByTitle("이사")],
  ];
  const expectEverywhere = async (color: string) => {
    for (const [path, place] of places) {
      if (new URL(page.url()).pathname !== path) {
        await page.goto(path);
      }
      await expect(place().locator("svg[fill=currentColor]"), path).toHaveCSS("fill", color);
    }
  };
  const choose = async (color: string, saved?: string) => {
    await main.getByRole("button", { name: "이사 메뉴" }).click();
    await page.getByRole("menuitem", { name: "색" }).click();
    await page.getByRole("menuitemradio", { name: color }).click();
    await expect(page.getByRole("menu")).toHaveCount(0);
    // It shows before the server has it, and opening another page would drop it on its way.
    const colorOnServer = async () => ((await ask(page, "query", "projects:list", {})) as { color?: string }[])[0].color;
    await expect.poll(colorOnServer).toBe(saved);
  };

  await expectEverywhere(GRAY);

  await page.goto("/projects");
  await choose("초록", "green");
  await expectEverywhere(GREEN);

  await page.goto(`/projects/${projectId}`);
  await choose("분홍", "pink");
  await expectEverywhere(PINK);
  // Results are written a moment after they are shown, and the walk above does not wait for that.
  for (const [path, query, text] of [
    ["/projects", "projects:overview", "이사"],
    [`/projects/${projectId}`, "projects:get", "이사"],
    ["/tasks", "tasks:list", "짐 싸기"],
    [`/tasks/${taskId}`, "tasks:get", "짐 싸기"],
    ["/calendar", "calendar:range", "짐 싸기"],
  ]) {
    await page.goto(path);
    await untilKept(page, query, text);
  }
  await untilKept(page, "projects:list", "pink");

  await network.cutBackend();
  await expectEverywhere(PINK);
  await page.goto("/projects");
  await expect(main.getByRole("button", { name: "이사 메뉴" })).toBeDisabled();
  await network.restoreBackend();

  await choose("색 없음");
  await expectEverywhere(GRAY);
});
