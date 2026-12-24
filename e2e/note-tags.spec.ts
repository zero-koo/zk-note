/** 태그 of 노트 (ADR-0036, zk-note#29): text in the body, renamed in every 노트 at once. */

import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { ask, body, onAnotherDevice, openNewNote, write } from "./notes";
import { signIn } from "./sign-in";

const status = (page: Page, text: string) => page.getByRole("status").and(page.getByText(text, { exact: true }));
const saved = (page: Page) => expect(status(page, "저장됨")).toBeVisible();
const rename = (page: Page, from: string, to: string) => ask(page, "mutation", "tags:rename", { from, to });
const titles = async (page: Page) =>
  ((await ask(page, "query", "notes:list", {})) as { title: string }[]).map(({ title }) => title);

// `network` first: it must be there before the browser opens the app.
test.beforeEach(({ network: _, page, user }) => signIn(page, user));

test("다른 기기가 태그의 이름을 바꿔도 끊긴 동안 쓴 글이 충돌 사본 없이 새 이름으로 들어간다", async ({
  browser,
  page,
  user,
  network,
}) => {
  await openNewNote(page);
  await write(page, "#여행 가자");
  await saved(page);
  const other = await onAnotherDevice(browser, user, page);
  await expect(body(other)).toHaveText("#여행 가자");

  await network.cutBackend();
  await write(page, ", 끊긴 동안 쓴 글");
  await expect(status(page, "이 기기에 저장됨 — 연결되면 보냅니다")).toBeVisible();
  await rename(other, "여행", "휴가");
  await expect(body(other)).toHaveText("#휴가 가자");

  await network.restoreBackend();
  await expect(body(page)).toHaveText("#휴가 가자, 끊긴 동안 쓴 글");
  await expect(body(other)).toHaveText("#휴가 가자, 끊긴 동안 쓴 글");
  await write(page, ", 이어서");
  await expect(body(other)).toHaveText("#휴가 가자, 끊긴 동안 쓴 글, 이어서");
  expect((await titles(page)).filter((title) => title.includes("충돌 사본"))).toEqual([]);
});

test("쓰는 도중에 태그의 이름이 바뀌어도 쓰던 글이 남는다", async ({ page }) => {
  await openNewNote(page);
  await write(page, "#여행 ");
  await saved(page);

  await Promise.all([page.keyboard.type("하나 둘 셋 넷 다섯 여섯", { delay: 40 }), rename(page, "여행", "휴가")]);

  await expect(body(page)).toHaveText("#휴가 하나 둘 셋 넷 다섯 여섯");
  await saved(page);
  expect((await titles(page)).filter((title) => title.includes("충돌 사본"))).toEqual([]);
});
