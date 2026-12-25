/** What is made while the server is slow to answer: what is typed next goes into it, and not into the 노트 that was open (zk-note#124). */

import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { test } from "./fixtures.ts";
import { ask, body, noteId, openNewNote, untilWritable } from "./notes.ts";
import { signIn } from "./sign-in.ts";

const title = (page: Page) => page.getByLabel("노트 제목");
const REAL_NOTE = /\/notes\/(?!local-)/u;
const savedText = async (page: Page, id: string) =>
  JSON.stringify(((await ask(page, "query", "notes:getBody", { noteId: id })) as { doc?: unknown } | null) ?? "");

// `network` first: it must be there before the browser opens the app.
test.beforeEach(async ({ network: _, page, user }) => {
  await signIn(page, user);
  await openNewNote(page);
  await title(page).fill("쓰던 노트");
  await body(page).click();
  await page.keyboard.type("쓰던 글");
  await expect.poll(() => savedText(page, noteId(page))).toContain("쓰던 글");
});

test("「새 노트」를 누르고 바로 친 글은 새 노트에 남고, 쓰던 노트는 그대로다", async ({ page, network }) => {
  const old = noteId(page);
  network.holdAnswers();
  await page.getByRole("button", { name: "새 노트", exact: true }).click();
  // At once, as the 사용자 does: nothing here waits for the new 노트.
  await page.keyboard.type("장보기");
  await page.keyboard.press("Enter");
  await page.keyboard.type("우유");
  await expect(title(page)).toHaveValue("장보기");
  await expect(body(page)).toHaveText("우유");
  await expect(page).toHaveURL(/\/notes\/local-/u);

  network.releaseAnswers();
  await expect(page).toHaveURL(REAL_NOTE);
  await expect(title(page)).toHaveValue("장보기");
  await page.keyboard.type(" 두 개");
  await expect(body(page)).toHaveText("우유 두 개");
  await expect.poll(() => savedText(page, noteId(page))).toContain("우유 두 개");
  expect(noteId(page)).not.toBe(old);

  await page.goBack();
  await expect(title(page)).toHaveValue("쓰던 노트");
  await expect(body(page)).toHaveText("쓰던 글");
  expect(await savedText(page, old)).not.toContain("우유");
});

test("캘린더에서 만든 데일리 노트는 답이 오면 진짜 주소로 바뀌고, 그때부터 쓴다", async ({ page, network }) => {
  await page.getByRole("link", { name: "캘린더", exact: true }).click();
  // Today has one since signing in.
  const day = new Date().getDate() === 15 ? "16" : "15";
  await page.locator(`[data-date$="-${day}"]`).first().click();
  const make = page.getByRole("button", { name: "데일리 노트 만들기" });
  await expect(make).toBeEnabled();
  network.holdAnswers();
  await make.click();
  await expect(page).toHaveURL(/\/notes\/local-/u);

  network.releaseAnswers();
  await expect(page).toHaveURL(REAL_NOTE);
  await untilWritable(page);
  await body(page).click();
  await page.keyboard.type("오늘 한 일");
  await expect(body(page)).toHaveText("오늘 한 일");
  await expect.poll(() => savedText(page, noteId(page))).toContain("오늘 한 일");
});

test("슬래시 메뉴로 만든 데일리 노트의 링크는, 답을 기다리며 친 글의 앞에 남는다", async ({ page, network }) => {
  // Signing in made today's.
  const [{ _id: today }] = (await ask(page, "query", "dailyNotes:list", {})) as { _id: string }[];
  await ask(page, "mutation", "notes:trash", { noteId: today });
  await ask(page, "mutation", "notes:remove", { noteId: today });
  await expect(page.locator(`a[href="/notes/${today}"]`)).toHaveCount(0);
  await page.keyboard.press("Enter");
  await page.keyboard.type("/데일리");
  await expect(page.getByRole("option", { name: /데일리/u })).toBeVisible();
  network.holdAnswers();
  await page.keyboard.press("Enter");
  await page.keyboard.type("에 적는다");
  await expect(body(page).locator(".wiki-link")).toBeVisible();
  await expect(body(page).locator("p").last()).toHaveText(/^\S.*에 적는다$/u);

  network.releaseAnswers();
  await expect(body(page).locator(".wiki-link")).toHaveAttribute("data-link-state", "linked");
  await expect(title(page)).toHaveValue("쓰던 노트");
  await expect.poll(() => savedText(page, noteId(page))).toContain("에 적는다");
  expect(((await ask(page, "query", "dailyNotes:list", {})) as unknown[]).length).toBe(1);
});

test("막 만든 태스크를 블록 메뉴로 열고 바로 친 글이 쓰던 노트에 들어가지 않는다", async ({ page, network }) => {
  const old = noteId(page);
  await page.keyboard.press("Enter");
  network.holdAnswers();
  await page.keyboard.type("[ ] 짐 싸기");
  await expect(body(page).locator('li[data-task-id^="local-"]')).toBeVisible();
  await page.keyboard.press("ControlOrMeta+/");
  await page.getByRole("menuitem", { name: "태스크 열기" }).click();
  // Sooner than the second that waiting for an answer took.
  await expect(title(page)).toBeHidden({ timeout: 900 });
  await expect(page).toHaveURL(/\/tasks\/local-/u);
  await page.keyboard.type("여권");

  network.releaseAnswers();
  await expect(page).toHaveURL(/\/tasks\/(?!local-)/u);
  await page.goBack();
  await expect(body(page)).toContainText("짐 싸기");
  await expect(body(page)).not.toContainText("여권");
  await expect.poll(() => savedText(page, old)).toContain("taskItem");
  expect(await savedText(page, old)).not.toContain("여권");
});
