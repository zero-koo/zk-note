/** A 태스크 that repeats (ADR-0042, zk-note#141): set on its page, told of in the lists, and followed by one next 태스크 wherever it is closed. */

import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { callTool, issueToken } from "./bot.ts";
import { allSent, untilKept } from "./device-cache.ts";
import { test } from "./fixtures.ts";
import { expectNoFaults } from "./layout.ts";
import { ask, body, openNewNote } from "./notes.ts";
import { signIn } from "./sign-in.ts";

/** A Monday, far enough off that the day the test runs does not matter. */
const MONDAY = "2099-01-05";
const EVERY_MONDAY = { rule: { every: "week", on: [1] }, timeZone: "Asia/Seoul" };

interface Task {
  _id: string;
  title: string;
  status: string;
  dueDate?: string;
}
const tasks = async (page: Page) =>
  ((await ask(page, "query", "tasks:list", {})) as Task[])
    .map(({ title, status, dueDate }) => `${title} ${status} ${dueDate}`)
    .sort();
const repeat = (page: Page) => page.getByLabel("반복 바꾸기");
const row = (page: Page, title: string) => page.getByRole("main").getByRole("listitem").filter({ hasText: title });

async function make(page: Page, more: object = {}): Promise<string> {
  await allSent(page);
  const taskId = (await ask(page, "mutation", "tasks:create", { title: "물 주기", dueDate: MONDAY, ...more })) as string;
  await ask(page, "mutation", "tasks:setRepeat", { taskId, repeat: EVERY_MONDAY });
  return taskId;
}
const CLOSED = "물 주기 done 2099-01-05";
const NEXT = "물 주기 todo 2099-01-12";

// `network` first: it must be there before the browser opens the app.
test.beforeEach(({ network: _, page, user }) => signIn(page, user));

test("태스크 화면에서 반복을 정하고, 바꾸고, 끝낸다", async ({ page }) => {
  await allSent(page);
  const taskId = (await ask(page, "mutation", "tasks:create", { title: "물 주기", dueDate: MONDAY })) as string;
  await page.goto(`/tasks/${taskId}`);
  await repeat(page).click();
  await page.getByRole("menuitemradio", { name: "매주 월요일" }).click();
  await expect(repeat(page)).toHaveText("매주 월요일");
  await page.getByRole("button", { name: "수요일" }).click();
  await page.getByRole("button", { name: "금요일" }).click();
  await expect(repeat(page)).toHaveText("매주 월·수·금");
  // The page shows a choice before the server has it, and a reload drops one still on its way.
  const kept = async () => ((await ask(page, "query", "tasks:get", { taskId })) as { task: { repeat?: object } }).task;
  await expect.poll(kept).toMatchObject({ repeat: { rule: { every: "week", on: [1, 3, 5] } } });
  await page.reload();
  await expect(repeat(page)).toHaveText("매주 월·수·금");

  await page.getByRole("checkbox", { name: "물 주기" }).click();
  await page.getByRole("link", { name: "다음 태스크 열기" }).click();
  await expect(page.getByLabel("기한", { exact: true })).toHaveValue("2099-01-07");
  await repeat(page).click();
  await page.getByRole("menuitem", { name: "반복 끝내기" }).click();
  await expect(repeat(page)).toHaveText("없음");
  await page.getByRole("checkbox", { name: "물 주기" }).click();
  await expect.poll(() => tasks(page)).toEqual([CLOSED, "물 주기 done 2099-01-07"]);
});

test("목록에서 반복이 보이고, 완료하면 다음 것이 생기고, 바로 되돌리면 하나만 남는다", async ({ page }) => {
  await make(page);
  await page.goto("/tasks");
  await expect(row(page, "물 주기")).toContainText("매주 월요일");
  await page.getByRole("checkbox", { name: "물 주기" }).click();
  await expect.poll(() => tasks(page)).toEqual([CLOSED, NEXT]);
  await expect(row(page, "물 주기")).toContainText("1.12");

  await page.getByRole("button", { name: "완료", exact: true }).click();
  await page.getByRole("checkbox", { name: "물 주기" }).click();
  await expect.poll(() => tasks(page)).toEqual(["물 주기 todo 2099-01-05"]);
  await page.getByRole("button", { name: /^전체/u }).click();
  await expect(row(page, "물 주기")).toHaveCount(1);
});

test("끊긴 채 누른 완료가 다른 기기의 완료 뒤에 닿아도 다음 것은 하나다", async ({ page, network, browser, user }) => {
  const taskId = await make(page);
  await page.goto(`/tasks/${taskId}`);
  await untilKept(page, "tasks:get", "물 주기");
  await network.cutBackend();
  await page.reload();
  await page.getByRole("checkbox", { name: "물 주기" }).click();
  await expect(page.getByText("보내지 못한 편집 1개가 이 기기에 있습니다")).toBeVisible();

  const other = await (await browser.newContext()).newPage();
  await signIn(other, user);
  await other.goto(`/tasks/${taskId}`);
  await other.getByRole("checkbox", { name: "물 주기" }).click();
  await expect.poll(() => tasks(other)).toEqual([CLOSED, NEXT]);

  await network.restoreBackend();
  await allSent(page);
  expect(await tasks(other)).toEqual([CLOSED, NEXT]);
  await expect(page.getByRole("button", { name: /^확인할 것/u })).toHaveCount(0);
});

test("끊긴 채 눌렀다 되돌리면 아무것도 생기지 않는다", async ({ page, network }) => {
  const taskId = await make(page);
  await page.goto(`/tasks/${taskId}`);
  await untilKept(page, "tasks:get", "물 주기");
  await network.cutBackend();
  await page.reload();
  const box = page.getByRole("checkbox", { name: "물 주기" });
  await box.click();
  await box.click();
  await network.restoreBackend();
  await allSent(page);
  expect(await tasks(page)).toEqual(["물 주기 todo 2099-01-05"]);
});

test("노트의 체크박스, 보드, MCP 에서 닫아도 다음 것이 하나 생긴다", async ({ page }) => {
  const taskId = await make(page);
  await openNewNote(page);
  const noteId = page.url().split("/").at(-1);
  const { version } = (await ask(page, "query", "notes:getBody", { noteId })) as { version: number };
  const box = { type: "taskItem", attrs: { taskId }, content: [{ type: "paragraph" }] };
  const doc = JSON.stringify({ type: "doc", content: [{ type: "taskList", content: [box] }] });
  await ask(page, "mutation", "notes:saveBody", { noteId, baseVersion: version, doc, saveKey: "e2e" });
  // It takes no tick until it shows its 태스크.
  await expect(body(page)).toContainText("물 주기");
  await body(page).getByRole("checkbox").click();
  await expect.poll(() => tasks(page)).toEqual([CLOSED, NEXT]);
  // The line stays the 태스크 that was closed.
  await expect(body(page).getByRole("checkbox")).toHaveCount(1);
  await expect(body(page).getByRole("checkbox")).toBeChecked();

  const projectId = (await ask(page, "mutation", "projects:create", { name: "집" })) as string;
  await make(page, { title: "창 닦기", projectId });
  await page.goto(`/projects/${projectId}`);
  await page.getByRole("group", { name: "보기" }).getByRole("button", { name: "보드" }).click();
  const card = page.getByRole("group", { name: "보드" }).getByRole("listitem").filter({ hasText: "창 닦기" });
  await expect(card).toContainText("매주 월요일");
  await card.click({ button: "right" });
  await page.getByRole("menuitemradio", { name: "안 하기로 함" }).click();
  await expect(card).toContainText("#2");

  const token = await issueToken(page, "제로", false);
  const args = { task: "집#2", status: "done" };
  await callTool(token, "update_task", args);
  await callTool(token, "update_task", args);
  expect((await tasks(page)).filter((task) => task.startsWith("창 닦기"))).toEqual([
    ...["창 닦기 canceled 2099-01-05", "창 닦기 done 2099-01-12", "창 닦기 todo 2099-01-19"],
  ]);
});

test.describe("터치", () => {
  test.use({ hasTouch: true, isMobile: true });
  test("반복하는 요일이 좁은 화면에서도 넘치지 않고 누를 만하다", async ({ page }) => {
    const taskId = await make(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/tasks/${taskId}`);
    await expect(repeat(page)).toHaveText("매주 월요일");
    await expectNoFaults(page, "반복하는 태스크의 화면");
    await page.goto("/tasks");
    await expect(row(page, "물 주기")).toContainText("매주 월요일");
    await expectNoFaults(page, "반복하는 태스크가 있는 목록");
  });
});
