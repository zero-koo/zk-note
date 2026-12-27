/** The 태스크 list reads only what changed, also after the app was closed (ADR-0059). */

import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { tasksKept, untilTasksKept } from "./device-cache.ts";
import { test } from "./fixtures.ts";
import type { Network } from "./network.ts";
import { ask } from "./notes.ts";
import { signIn } from "./sign-in.ts";

const row = (page: Page, title: string) => page.getByRole("main").getByRole("checkbox", { name: title, exact: true });
const create = (page: Page, title: string) => ask(page, "mutation", "tasks:create", { title }) as Promise<string>;
/** The reads of the list itself, whole or by the page. */
const readsOfAll = (network: Network) =>
  network.queries.filter(({ name, args }) =>
    name === "tasks:list" ? Object.keys(args as object).length === 0 : name === "taskChanges:page",
  );
/** Closes the app. Returns a page of it with nothing of the 태스크 on it, to change them from meanwhile. */
async function closeApp(page: Page): Promise<Page> {
  const elsewhere = await page.context().newPage();
  await elsewhere.goto("/manifest.webmanifest");
  await page.close();
  return elsewhere;
}

test("앱을 닫은 사이에 바뀐 태스크가 다시 열면 보이고, 목록을 모두 다시 읽지 않는다", async ({ page, user, network }) => {
  await signIn(page, user);
  // Made before the others, it is sure to be among those kept.
  await create(page, "그대로인 일");
  const [renamed, closed, thrownAway] = await Promise.all(
    ["옛 제목", "닫을 일", "버릴 일"].map((title) => create(page, title)),
  );
  await page.goto("/tasks");
  for (const title of ["옛 제목", "닫을 일", "버릴 일", "그대로인 일"]) {
    await expect(row(page, title)).toBeVisible();
  }
  await untilTasksKept(page, "그대로인 일");

  const elsewhere = await closeApp(page);
  await ask(elsewhere, "mutation", "tasks:update", { taskId: renamed, title: "새 제목" });
  await ask(elsewhere, "mutation", "tasks:updateStatus", { taskId: closed, status: "done" });
  await ask(elsewhere, "mutation", "tasks:trash", { taskId: thrownAway });
  await create(elsewhere, "사이에 만든 일");
  network.queries.length = 0;

  await elsewhere.goto("/tasks");
  for (const title of ["새 제목", "사이에 만든 일", "그대로인 일"]) {
    await expect(row(elsewhere, title)).toBeVisible();
  }
  for (const title of ["옛 제목", "닫을 일", "버릴 일"]) {
    await expect(row(elsewhere, title)).toHaveCount(0);
  }
  // Also what changes while it is open.
  await ask(elsewhere, "mutation", "tasks:update", { taskId: renamed, title: "더 새 제목" });
  await expect(row(elsewhere, "더 새 제목")).toBeVisible();
  expect(network.queries.map(({ name }) => name)).toContain("taskChanges:since");
  expect(readsOfAll(network)).toEqual([]);
});

test("닫기 전의 변경이 기기의 바탕에 담기지 않았어도 다시 열면 보인다", async ({ page, user, network }) => {
  await signIn(page, user);
  await create(page, "먼저 만든 일");
  await page.goto("/tasks");
  await expect(row(page, "먼저 만든 일")).toBeVisible();
  await untilTasksKept(page);
  // Two changes since the base at most, which are too few for it to take in.
  await create(page, "담기지 않은 일");
  await expect(row(page, "담기지 않은 일")).toBeVisible();

  const elsewhere = await closeApp(page);
  // Else this is no test of such a change.
  expect((await tasksKept(elsewhere)).join()).not.toContain("담기지 않은 일");
  await create(elsewhere, "사이에 만든 일");
  network.queries.length = 0;

  await elsewhere.goto("/tasks");
  // Until this one is there, it may be the list as it was last shown.
  await expect(row(elsewhere, "사이에 만든 일")).toBeVisible();
  await expect(row(elsewhere, "담기지 않은 일")).toBeVisible();
  await expect(row(elsewhere, "먼저 만든 일")).toBeVisible();
  expect(readsOfAll(network)).toEqual([]);
});

test("한꺼번에 만든 태스크가 모두 목록에 온다", async ({ page, user }) => {
  await signIn(page, user);
  await page.goto("/tasks");
  await create(page, "먼저 만든 일");
  await expect(row(page, "먼저 만든 일")).toBeVisible();
  const titles = Array.from({ length: 40 }, (_, i) => `함께 만든 일 ${i}`);
  await Promise.all(titles.map((title) => create(page, title)));
  await expect(page.getByRole("main").getByRole("checkbox", { name: /^함께 만든 일/u })).toHaveCount(titles.length);
});
