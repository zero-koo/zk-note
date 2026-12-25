/** A 데일리 노트 reads as a day wherever it is named, and stays its date underneath (DESIGN.md 「에디터 본문」). */

import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { untilKept } from "./device-cache.ts";
import { test } from "./fixtures.ts";
import { ask, body, noteId, openNewNote, untilWritable } from "./notes.ts";
import { signIn } from "./sign-in.ts";

const title = (page: Page) => page.getByLabel("노트 제목");
const saved = (page: Page) => expect(page.getByRole("status").filter({ hasText: "저장됨" })).toBeVisible();

/** Today where the browser is: its date, and how that reads. */
const today = (page: Page) =>
  page.evaluate(() => {
    const now = new Date();
    const date = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
    return { date, day: new Intl.DateTimeFormat("ko-KR", { month: "long", day: "numeric", weekday: "long" }).format(now) };
  });

test("데일리 노트의 제목은 날짜와 요일로 보이고, 저장된 이름은 날짜 그대로다", async ({ page, user, network }) => {
  await signIn(page, user);
  const { date, day } = await today(page);
  await expect(title(page)).toHaveValue(day);
  const daily = page.url();
  await title(page).click();
  await page.keyboard.type("고침");
  await expect(title(page)).toHaveValue(day);
  await untilWritable(page);
  await body(page).click();
  await page.keyboard.type("[ ] 장보기");
  await expect(body(page).locator("li[data-task-id]")).toHaveCount(1);
  await saved(page);
  expect(await ask(page, "query", "notes:get")).toMatchObject({ title: date });

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "노트 메뉴" }).click();
  await page.getByRole("menuitem", { name: "마크다운으로 내보내기" }).click();
  expect((await download).suggestedFilename()).toBe(`${date}.md`);

  await openNewNote(page);
  await body(page).click();
  await page.keyboard.type(`[[${date}`);
  await page.getByRole("option", { name: date, exact: true }).click();
  await expect(body(page).locator(".wiki-link")).toHaveText(date);
  await saved(page);

  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("combobox", { name: "검색어" }).fill(date);
  await page.getByRole("option", { name: `${day} ${date}` }).click();
  await expect(page).toHaveURL(daily);

  await page.goto("/tasks");
  await expect(page.getByRole("link", { name: day }).and(page.getByRole("main").getByRole("link"))).toBeVisible();

  await page.goto(daily);
  await untilKept(page, "notes:get", date);
  await untilKept(page, "notes:getBody", "taskItem");
  await network.cutBackend();
  await page.reload();
  await expect(title(page)).toHaveValue(day);
  // Unlocked for writing offline, all but the title.
  await expect(body(page)).toHaveAttribute("contenteditable", "true");
  await expect(title(page)).toHaveJSProperty("readOnly", true);
});

test("올해가 아닌 데일리 노트의 제목에는 연도가 있다", async ({ page, user }) => {
  await signIn(page, user);
  await expect(title(page)).toBeVisible();
  const id = (await ask(page, "mutation", "dailyNotes:open", { date: "2024-02-29" })) as string;
  await page.goto(`/notes/${id}`);
  const day = "2024년 2월 29일 목요일";
  await expect(title(page)).toHaveValue(day);
  await expect(page.getByRole("navigation", { name: "위치" })).toContainText(day);

  await ask(page, "mutation", "notes:trash", { noteId: noteId(page) });
  await page.goto("/notes/trash");
  await expect(page.getByRole("list", { name: "휴지통" }).getByRole("link", { name: day })).toBeVisible();
});
