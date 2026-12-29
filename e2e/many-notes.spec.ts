/** More 노트 than the lists of them once read (zk-note#94), with a real backend. */

import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { untilKept } from "./device-cache.ts";
import { test } from "./fixtures.ts";
import { ask, body, untilNoteKept, untilWritable } from "./notes.ts";
import { signIn } from "./sign-in.ts";

const create = async (page: Page, title: string) => (await ask(page, "mutation", "notes:create", { title })) as string;
const listed = (page: Page, title: string) =>
  page.getByRole("list", { name: "노트 목록" }).getByRole("link", { name: title, exact: true });

test("노트가 200개를 넘어도 방금 만든 노트와 오래된 노트가 사이드바에 있고, 끊겨도 있다", async ({ page, user, network }) => {
  await signIn(page, user);
  const oldId = await create(page, "가장 오래된 노트");
  for (let i = 0; i < 210; i += 10) {
    await Promise.all(Array.from({ length: 10 }, (_, j) => create(page, `노트 ${i + j}`)));
  }
  await create(page, "방금 만든 노트");

  await page.goto(`/notes/${oldId}`);
  await expect(listed(page, "가장 오래된 노트")).toBeVisible();
  await expect(listed(page, "방금 만든 노트")).toBeVisible();

  await untilKept(page, "tree:get", "방금 만든 노트");
  await untilNoteKept(page);
  await network.cutBackend();
  await page.reload();
  await expect(listed(page, "가장 오래된 노트")).toBeVisible();
  await expect(listed(page, "방금 만든 노트")).toBeVisible();

  await untilWritable(page);
  await body(page).click();
  await page.keyboard.type("[[방금 만든");
  await expect(page.getByRole("option", { name: "방금 만든 노트", exact: true })).toBeVisible();
});
