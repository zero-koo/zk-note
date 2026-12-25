/** A 노트 left as the server gives it its real id does not pull the 사용자 back (zk-note#127). */

import { expect, type Page } from "@playwright/test";
import { allSent } from "./device-cache.ts";
import { card, pasteFile } from "./files.ts";
import { test } from "./fixtures.ts";
import { untilSeen } from "./layout-shift.ts";
import type { Network } from "./network.ts";
import { ask, body, makeNote, noteId, openNewNote, saveElsewhere, untilWritable, withTask } from "./notes.ts";
import { letPass } from "./pause.ts";
import { holdFiles } from "./screen-files.ts";
import { signIn } from "./sign-in.ts";

// The service worker would answer for the screens' files before `page.route` sees them.
test.use({ serviceWorkers: "block" });

test("새 노트가 서버의 id 를 받는 순간에 다른 화면으로 가도 그 화면에 머문다", async ({ network, page, user }) => {
  await signIn(page, user);
  await openNewNote(page);
  network.holdAnswers();
  await makeNote(page);
  await expect(page).toHaveURL(/\/notes\/local-/u);

  const letFilesThrough = await holdFiles(page);
  // The address changes at once, and the 노트 stays on screen until the files are there.
  await page.getByRole("link", { name: "캘린더", exact: true }).click();
  await expect(page).toHaveURL(/\/calendar/u);
  await expect(page.getByLabel("노트 제목")).toBeVisible();
  await expect(page.locator('a[href^="/notes/local-"]')).not.toHaveCount(0);
  network.releaseAnswers();
  await expect(page.locator('a[href^="/notes/local-"]')).toHaveCount(0);
  // Nothing is to happen.
  await letPass(page, 500);
  await expect(page).toHaveURL(/\/calendar/u);

  letFilesThrough();
  await expect(page.getByLabel("노트 제목")).toBeHidden();
  await expect(page).toHaveURL(/\/calendar/u);
});

test("떠나려다 새 노트로 돌아오면 주소가 서버의 id 로 바뀐다", async ({ network, page, user }) => {
  await signIn(page, user);
  await openNewNote(page);
  network.holdAnswers();
  await makeNote(page);
  const letFilesThrough = await holdFiles(page);
  await page.getByRole("link", { name: "캘린더", exact: true }).click();
  await expect(page).toHaveURL(/\/calendar/u);
  network.releaseAnswers();
  await expect(page.locator('a[href^="/notes/local-"]')).toHaveCount(0);
  // Nothing is to happen.
  await letPass(page, 500);
  await expect(page).toHaveURL(/\/calendar/u);

  await page.goBack();
  await expect(page).toHaveURL(/\/notes\/(?!local-)/u);
  letFilesThrough();
  await expect(page.getByLabel("노트 제목")).toBeVisible();
});

const LINES = Array.from({ length: 60 }, (_, i) => `${i + 1}번째 줄`);
const scroller = (page: Page) => page.locator('[data-scroll-restoration-id="screen"]');
const scrolled = (page: Page) => scroller(page).evaluate((el) => el.scrollTop);
const savedBody = async (page: Page) => ((await ask(page, "query", "notes:getBody")) as { doc: string }).doc;

/** Makes a 노트, whose first answer by its real id is held, writes in it, scrolls down and leaves it. */
async function leaveEarly(page: Page, network: Network): Promise<void> {
  network.holdAnswersOnceAsked("notes:getBody");
  await makeNote(page);
  await expect(page).toHaveURL(/\/notes\/(?!local-)/u);
  expect(network.isHoldingAnswers).toBe(true);
  await page.getByLabel("노트 제목").fill("장보기");
  await body(page).click();
  for (const line of LINES) {
    await page.keyboard.insertText(line);
    await page.keyboard.press("Enter");
  }
  await scroller(page).evaluate((el) => el.scrollTo(0, 500));
  await expect.poll(() => scrolled(page)).toBe(500);
  await page.getByRole("link", { name: "캘린더", exact: true }).click();
  await expect(page.getByLabel("노트 제목")).toBeHidden();
}

test("새 노트를 떠났다가 서버의 첫 답보다 먼저 돌아와도 글과 자리가 그대로고, 이어서 쓴 글도 남는다 (zk-note#179)", async ({
  network,
  page,
  user,
}) => {
  await signIn(page, user);
  await openNewNote(page);
  await leaveEarly(page, network);

  await page.goBack();
  await expect(body(page)).toContainText("60번째 줄");
  await expect(page.getByLabel("노트 제목")).toHaveValue("장보기");
  await expect.poll(() => scrolled(page)).toBe(500);
  expect(network.isHoldingAnswers).toBe(true);
  await body(page).getByText("30번째 줄").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" 이어서 쓴 글");

  network.releaseAnswers();
  await expect.poll(() => savedBody(page)).toContain("30번째 줄 이어서 쓴 글");
  await allSent(page);
  await expect(body(page)).toContainText("30번째 줄 이어서 쓴 글");
  for (const line of LINES) {
    expect(await body(page).getByText(line).count()).toBeGreaterThan(0);
  }
  const saved = await savedBody(page);
  expect(LINES.filter((line) => !saved.includes(line))).toEqual([]);
  // No 충돌 사본: the two were never at odds.
  const { notes } = (await ask(page, "query", "tree:get", {})) as { notes: { title: string }[] };
  expect(notes.map(({ title }) => title).sort()).toEqual(["장보기", "제목 없음"]);
  expect(await ask(page, "query", "notes:get")).toMatchObject({ _id: noteId(page), title: "장보기" });
});

test("그사이 다른 기기가 새 노트에 적었으면 그 글도, 돌아와 적은 글도 남는다 (zk-note#179)", async ({
  network,
  page,
  user,
}) => {
  await signIn(page, user);
  await openNewNote(page);
  network.holdAnswersOnceAsked("notes:getBody");
  await makeNote(page);
  await expect(page).toHaveURL(/\/notes\/(?!local-)/u);
  await saveElsewhere(page, noteId(page), {
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text: "다른 기기의 글" }] }],
  });
  await page.getByRole("link", { name: "캘린더", exact: true }).click();
  await expect(page.getByLabel("노트 제목")).toBeHidden();
  await page.goBack();
  await body(page).click();
  await page.keyboard.type("돌아와 적은 글");
  await expect(body(page)).toHaveText("돌아와 적은 글");

  network.releaseAnswers();
  await expect(body(page)).toHaveText("다른 기기의 글");
  await page.getByRole("button", { name: "충돌 사본 열기" }).click();
  await expect(body(page)).toHaveText("돌아와 적은 글");
});

test("새 노트에 막 만든 체크박스도 떠났다가 바로 돌아오면 보이고, 답이 오면 이어서 쓴다 (zk-note#179)", async ({
  network,
  page,
  user,
}) => {
  await signIn(page, user);
  await openNewNote(page);
  await openNewNote(page);
  network.holdAnswersOnceAsked("tasks:lookup");
  await body(page).click();
  await page.keyboard.type("[ ] 우유 사기");
  await expect(withTask(body(page))).toHaveCount(1);
  await expect.poll(() => network.isHoldingAnswers).toBe(true);
  await page.getByRole("link", { name: "캘린더", exact: true }).click();
  await expect(page.getByLabel("노트 제목")).toBeHidden();

  await page.goBack();
  await untilSeen(body(page));
  await expect(body(page)).toHaveText("우유 사기");
  expect(network.isHoldingAnswers).toBe(true);

  network.releaseAnswers();
  await untilWritable(page);
  await body(page).getByText("우유 사기").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" 두 개");
  await expect.poll(() => ask(page, "query", "tasks:list", {})).toMatchObject([{ title: "우유 사기 두 개" }]);
});

test("새 노트에 막 넣은 첨부도 떠났다가 바로 돌아오면 보인다 (zk-note#179)", async ({ network, page, user }) => {
  await signIn(page, user);
  await openNewNote(page);
  await openNewNote(page);
  network.holdAnswersOnceAsked("attachments:get");
  await body(page).click();
  await pasteFile(page, { name: "계약서.pdf", type: "application/pdf", content: "계약" });
  await expect(body(page).locator('[data-attachment-id]:not([data-attachment-id^="local-"])')).toHaveCount(1);
  await expect.poll(() => network.isHoldingAnswers).toBe(true);
  await page.getByRole("link", { name: "캘린더", exact: true }).click();
  await expect(page.getByLabel("노트 제목")).toBeHidden();

  await page.goBack();
  await untilSeen(body(page));
  await expect(card(page, /^계약서/u)).toBeVisible();
  expect(network.isHoldingAnswers).toBe(true);
});
