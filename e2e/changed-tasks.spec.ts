/** The 태스크 list reads only what changed, also after the app was closed (ADR-0059). */

import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { untilTasksKept } from "./device-cache.ts";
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

test("앱을 닫은 사이에 바뀐 태스크가 다시 열면 보이고, 목록을 모두 다시 읽지 않는다", async ({ page, user, network }) => {
  await signIn(page, user);
  const [renamed, closed, thrownAway] = await Promise.all(
    ["옛 제목", "닫을 일", "버릴 일"].map((title) => create(page, title)),
  );
  await create(page, "그대로인 일");
  await page.goto("/tasks");
  for (const title of ["옛 제목", "닫을 일", "버릴 일", "그대로인 일"]) {
    await expect(row(page, title)).toBeVisible();
    await untilTasksKept(page, title);
  }

  // A page of the app with nothing of the 태스크 on it, to change them from while the list is closed.
  const elsewhere = await page.context().newPage();
  await elsewhere.goto("/manifest.webmanifest");
  await page.close();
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

test("한꺼번에 만든 태스크가 모두 목록에 온다", async ({ page, user }) => {
  await signIn(page, user);
  await page.goto("/tasks");
  await create(page, "먼저 만든 일");
  await expect(row(page, "먼저 만든 일")).toBeVisible();
  const titles = Array.from({ length: 40 }, (_, i) => `함께 만든 일 ${i}`);
  await Promise.all(titles.map((title) => create(page, title)));
  await expect(page.getByRole("main").getByRole("checkbox", { name: /^함께 만든 일/u })).toHaveCount(titles.length);
});
