/** Telling 프로젝트 apart by name where there is little room for it (zk-note#122). */

import type { Locator, Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { test } from "./fixtures.ts";
import { ask } from "./notes.ts";
import { signIn } from "./sign-in.ts";

const NAMES = ["freewheelin/mathflat-web", "freewheelin/mathflat-app"];

/** The letters of it that are not cut off. */
const seen = (name: Locator) =>
  name.evaluate((root) => {
    const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let letters = "";
    while (texts.nextNode()) {
      const text = texts.currentNode as Text;
      let edge = Number.POSITIVE_INFINITY;
      for (let box = text.parentElement; box !== null && root.contains(box); box = box.parentElement) {
        if (getComputedStyle(box).overflowX !== "visible") {
          edge = Math.min(edge, box.getBoundingClientRect().right);
        }
      }
      for (let i = 0; i < text.length; i++) {
        const range = document.createRange();
        range.setStart(text, i);
        range.setEnd(text, i + 1);
        if (range.getBoundingClientRect().right <= edge + 0.5) {
          letters += text.data[i];
        }
      }
    }
    return letters;
  });

const makeProject = (page: Page, name: string) => ask(page, "mutation", "projects:create", { name }) as Promise<string>;

for (const [screen, width] of [
  ["넓은 화면", 1280],
  ["휴대폰", 390],
] as const) {
  test(`${screen}에서 앞이 같은 긴 이름의 두 프로젝트를 태스크 줄과 고르는 창에서 구별한다`, async ({ page, user }) => {
    await signIn(page, user);
    await page.setViewportSize({ width, height: 844 });
    for (const name of NAMES) {
      const projectId = await makeProject(page, name);
      await ask(page, "mutation", "tasks:create", { title: "배포", projectId });
    }
    const other = await ask(page, "mutation", "tasks:create", { title: "정리" });

    await page.goto("/tasks");
    const rows = page.getByRole("main").getByRole("listitem");
    for (const name of NAMES) {
      await expect(rows.filter({ hasText: name })).toHaveCount(1);
      expect.soft(await seen(rows.getByTitle(name, { exact: true }))).toContain(name.split("/")[1]);
    }

    await page.goto(`/tasks/${other}`);
    await page.getByRole("button", { name: "선행 작업 추가" }).click();
    for (const name of NAMES) {
      const option = page.getByRole("option").getByTitle(name, { exact: true });
      await expect(option).toBeVisible();
      expect.soft(await seen(option)).toContain(name.split("/")[1]);
      await expect(page.getByRole("option", { name: `#1 배포 ${name}`, exact: true })).toBeVisible();
    }
  });
}

test("그래프의 카드에 있는 다른 프로젝트의 긴 이름도 끝이 보인다", async ({ page, user }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page, user);
  const [web, app] = [await makeProject(page, NAMES[0]), await makeProject(page, NAMES[1])];
  const blocker = await ask(page, "mutation", "tasks:create", { title: "서버 배포", projectId: app });
  const taskId = await ask(page, "mutation", "tasks:create", { title: "화면 배포", projectId: web });
  await ask(page, "mutation", "tasks:addBlocker", { taskId, blockerId: blocker });
  await page.goto(`/projects/${web}`);
  await page.getByRole("group", { name: "보기" }).getByRole("button", { name: "그래프" }).click();
  const card = page
    .getByRole("group", { name: "그래프" })
    .getByRole("listitem")
    .filter({ has: page.getByTitle("서버 배포", { exact: true }) });
  await expect(card).toContainText(NAMES[1]);
  expect(await seen(card)).toContain("mathflat-app");
});

test("/ 옆을 띄어 쓴 이름도 한 묶음에 들고, 띄어쓰기만 다른 둘은 모두 보인다", async ({ page, user }) => {
  await signIn(page, user);
  const ids = new Map<string, string>();
  for (const name of ["zk / note", "zk/community", "zk / community"]) {
    ids.set(name, await makeProject(page, name));
  }
  await page.goto("/projects");
  const sidebar = page.getByRole("list", { name: "프로젝트 바로가기" });
  for (const list of [sidebar, page.getByRole("main").getByRole("list", { name: "프로젝트", exact: true })]) {
    await expect(list.getByRole("button", { name: "zk", exact: true })).toHaveCount(1);
    await expect(list.getByRole("listitem")).toHaveCount(4);
    for (const [name, id] of ids) {
      await expect(list.getByRole("link", { name, exact: true })).toHaveAttribute("href", `/projects/${id}`);
    }
  }
});
