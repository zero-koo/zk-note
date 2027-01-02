/** An agent that puts something at the top of each day's 노트, while the app is open on it or out of reach (zk-note#221, ADR-0030). */

import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { callTool, issueToken } from "./bot.ts";
import { drafts } from "./device-cache.ts";
import { test } from "./fixtures.ts";
import { compose } from "./ime.ts";
import { ask, body, openNewNote, untilWritable, withTask, write } from "./notes.ts";
import { signIn } from "./sign-in.ts";

const TODAY = new Date("2026-12-25T10:00:00+09:00");
const TOMORROW = new Date("2026-12-26T10:00:00+09:00");
const NEXT_DAY = "2026-12-26";
test.use({ timezoneId: "Asia/Seoul" });

interface Opened {
  note: string;
  version: number;
  created: boolean;
}
interface Read {
  version: number;
  lines: { kind: string; text: string }[];
}

const saved = (page: Page) => expect(page.getByRole("status").and(page.getByText("저장됨", { exact: true }))).toBeVisible();
const blocks = (page: Page) => body(page).locator(":scope > *");
const copies = async (page: Page) =>
  ((await ask(page, "query", "tree:get", {})) as { notes: { title: string }[] }).notes.filter(({ title }) =>
    title.includes("충돌 사본"),
  );
const openDay = (token: string, date: string) => callTool<Opened>(token, "open_daily_note", { date });
const putOnTop = (token: string, { note, version }: { note: string; version: number }, lines: object[]) =>
  callTool<Read>(token, "prepend_note", { note, version, lines });
const line = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });

async function makeDailyTemplate(page: Page): Promise<void> {
  const templateId = await ask(page, "mutation", "noteTemplates:create", { name: "하루" });
  const box = { type: "taskItem", attrs: { checked: false, taskId: null }, content: [line("물 마시기")] };
  const doc = JSON.stringify({ type: "doc", content: [line("{{날짜}} {{요일}}"), { type: "taskList", content: [box] }] });
  await ask(page, "mutation", "noteTemplates:save", { templateId, doc });
  await ask(page, "mutation", "noteTemplates:setForDaily", { templateId });
}

test.beforeEach(async ({ network: _, page, user }) => {
  await page.clock.setSystemTime(TODAY);
  await signIn(page, user);
});

test("봇이 그날의 데일리 노트를 만들어 맨 위에 넣으면 앱이 같은 노트를 연다", async ({ page }) => {
  await makeDailyTemplate(page);
  const token = await issueToken(page, "듀엣", true);
  const { id: task } = await callTool<{ id: string }>(token, "create_task", { title: "한자 외우기" });
  // Today's has to be open first: pressed on its way there, the link goes on to today's.
  await untilWritable(page);

  const day = await openDay(token, NEXT_DAY);
  expect(day.created).toBe(true);
  const table = { header: ["음", "뜻"], rows: [["학", "배우다"]] };
  const made = await putOnTop(token, day, [{ text: "## 오늘의 한자: 學" }, { task }, { table }]);

  await page.clock.setSystemTime(TOMORROW);
  await page.getByRole("link", { name: "오늘의 데일리 노트 열기" }).click();
  await expect(page).toHaveURL(new RegExp(`/notes/${day.note}$`, "u"));
  await expect(blocks(page).first()).toHaveText("오늘의 한자: 學");
  await expect(withTask(body(page))).toHaveText(["한자 외우기", "물 마시기"]);
  await expect(body(page).locator("td")).toHaveText(["학", "배우다"]);
  await expect(body(page)).toContainText("2026-12-26 토요일");

  await untilWritable(page);
  expect(await openDay(token, NEXT_DAY)).toEqual({ ...day, version: made.version, created: false });
  await callTool(token, "undo_note_edit", { note: day.note, version: made.version, edit: made.version });
  await expect(blocks(page).first()).toHaveText("2026-12-26 토요일");
});

test("쓰고 있는 노트의 맨 위에 봇이 넣어도 글과 커서가 그대로다", async ({ page }) => {
  const token = await issueToken(page, "듀엣", true);
  await openNewNote(page);
  await write(page, "- 첫째");
  await page.keyboard.press("Enter");
  await page.keyboard.type("둘째 줄");
  await saved(page);
  const note = page.url().split("/").at(-1)!;
  const read = () => callTool<Read>(token, "read_note", { note });
  await expect.poll(async () => (await read()).lines.map(({ text }) => text)).toContain("둘째 줄");
  // In the middle of the line, so that a cursor that moves shows.
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");

  await putOnTop(token, { note, version: (await read()).version }, [{ text: "- 봇의 항목" }]);
  await expect(body(page)).toContainText("봇의 항목");
  await page.keyboard.type("(끼움)");

  await expect(body(page).locator("li")).toHaveText(["봇의 항목", "첫째", "둘째(끼움) 줄"]);
  await expect(body(page).locator(":scope > ul")).toHaveCount(2);

  const ime = await page.context().newCDPSession(page);
  await saved(page);
  await expect.poll(async () => (await read()).lines.map(({ text }) => text)).toContain("둘째(끼움) 줄");
  await compose(ime, "ㅎ");
  await compose(ime, "하");
  await putOnTop(token, { note, version: (await read()).version }, [{ text: "조합하는 동안 넣은 줄" }]);
  await compose(ime, "한");
  await ime.send("Input.insertText", { text: "한" });

  await expect(body(page)).toContainText("조합하는 동안 넣은 줄");
  await expect(body(page).locator("li")).toHaveText(["봇의 항목", "첫째", "둘째(끼움)한 줄"]);
  await expect(blocks(page).first()).toHaveText("조합하는 동안 넣은 줄");
  expect(await copies(page)).toEqual([]);
});

for (const withTemplate of [false, true]) {
  test(`끊긴 채 쓴 날에 봇이 먼저 넣었어도 한 노트에 모인다${withTemplate ? " (템플릿이 있을 때)" : ""}`, async ({
    page,
    network,
  }) => {
    if (withTemplate) {
      await makeDailyTemplate(page);
    }
    const token = await issueToken(page, "듀엣", true);
    await untilWritable(page);
    await network.cutBackend();
    await expect(page.getByText("서버와 연결이 끊겼습니다.")).toBeVisible();
    await page.clock.setSystemTime(TOMORROW);
    await page.getByRole("link", { name: "오늘의 데일리 노트 열기" }).click();
    await write(page, "밖에서 쓴 글");
    await expect.poll(async () => JSON.stringify(await drafts(page))).toContain("밖에서 쓴 글");
    const day = await openDay(token, NEXT_DAY);
    expect(day.created).toBe(true);
    await putOnTop(token, day, [{ text: "오늘의 한자: 學" }]);

    await network.restoreBackend();
    // Typing goes on as it comes back.
    for (const word of [" 이어서", " 계속", " 쓴다"]) {
      await page.keyboard.type(word, { delay: 120 });
    }
    await expect.poll(() => drafts(page), { timeout: 45_000 }).toEqual([]);

    await expect(blocks(page).filter({ hasText: /\S/u })).toHaveText(["오늘의 한자: 學", "밖에서 쓴 글 이어서 계속 쓴다"]);
    const { lines } = await callTool<Read>(token, "read_note", { note: day.note });
    expect(lines.map(({ text }) => text).filter(Boolean)).toEqual(["오늘의 한자: 學", "밖에서 쓴 글 이어서 계속 쓴다"]);
    expect(await copies(page)).toEqual([]);
    expect(await ask(page, "query", "tasks:list", {})).toEqual([]);
  });
}
