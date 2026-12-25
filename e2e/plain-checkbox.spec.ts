/** 체크박스 (ADR-0032): ticked in the 노트 alone, never a 태스크, offline as well, and turned into one and back. */

import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { drafts, untilKept } from "./device-cache.ts";
import { test } from "./fixtures.ts";
import { ask, body, onAnotherDevice, openNewNote, untilWritable } from "./notes.ts";
import { signIn } from "./sign-in.ts";

const box = (page: Page, text: string) => body(page).getByRole("checkbox", { name: `체크박스 ${text}`, exact: true });
const taskBox = (page: Page, text: string) => body(page).getByRole("checkbox", { name: `태스크 ${text}`, exact: true });
const saved = (page: Page) => expect(page.getByRole("status").and(page.getByText("저장됨", { exact: true }))).toBeVisible();
const titles = async (page: Page) =>
  ((await ask(page, "query", "tasks:list", {})) as { title: string }[]).map(({ title }) => title);

// `network` first: it must be there before the browser opens the app.
test.beforeEach(async ({ network: _, page, user }) => {
  await signIn(page, user);
  await openNewNote(page);
  await body(page).click();
});

test("( ) 로 쓰고 체크해도 태스크가 되지 않고, 다른 기기에도 체크가 보인다", async ({ browser, page, user, network }) => {
  await page.keyboard.type("( ) 여권\n충전기\n\n[ ] 환전하기");
  await box(page, "여권").click();
  await expect(box(page, "여권")).toBeChecked();
  await expect.poll(() => titles(page)).toEqual(["환전하기"]);
  await saved(page);

  await expect(page.getByText("태스크 0/1 완료")).toBeVisible();
  expect(network.mutations.filter((name) => name === "taskEdits:applyCreate")).toHaveLength(1);
  const other = await onAnotherDevice(browser, user, page);
  await expect(box(other, "여권")).toBeChecked();
  await expect(box(other, "충전기")).not.toBeChecked();
});

test("슬래시 메뉴로 넣는다", async ({ page }) => {
  await page.keyboard.type("/체크");
  await expect(page.getByRole("option", { name: /체크박스/u })).toBeVisible();
  await page.keyboard.press("Enter");
  await page.keyboard.type("여권");
  await expect(box(page, "여권")).toBeVisible();
});

test("연결 없이 쓰고 체크한 것이 껐다 켜도 남고, 연결되면 올라간다", async ({ browser, page, user, network }) => {
  await page.keyboard.type("( ) 여권");
  await saved(page);
  await untilKept(page, "notes:getBody", "여권");
  await network.cutBackend();
  await page.reload();
  await untilWritable(page);
  await box(page, "여권").click();
  await body(page).getByText("여권").click();
  await page.keyboard.press("End");
  await page.keyboard.type("\n충전기");
  await expect.poll(async () => (await drafts(page)).some(({ value }) => value.includes("충전기"))).toBe(true);

  await page.reload();
  await expect(box(page, "여권")).toBeChecked();
  await expect(box(page, "충전기")).not.toBeChecked();
  await network.restoreBackend();
  await saved(page);
  const other = await onAnotherDevice(browser, user, page);
  await expect(box(other, "여권")).toBeChecked();
  await expect(box(other, "충전기")).toBeVisible();
  expect(await titles(page)).toEqual([]);
});

test("연결이 없으면 태스크로는 바꿀 수 있고, 체크박스로는 바꿀 수 없다", async ({ page, network }) => {
  await page.keyboard.type("[ ] 환전하기\n\n( ) 여권");
  await expect.poll(() => titles(page)).toEqual(["환전하기"]);
  await saved(page);
  await network.cutBackend();
  await expect(page.getByText("서버와 연결이 끊겼습니다")).toBeVisible();

  await taskBox(page, "환전하기").click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: /^체크박스로 바꾸기/u })).toBeDisabled();
  await page.keyboard.press("Escape");
  await box(page, "여권").click({ button: "right" });
  await page.getByRole("menuitem", { name: "태스크로 바꾸기" }).click();
  await expect(taskBox(page, "여권")).toBeVisible();

  await network.restoreBackend();
  await expect.poll(async () => (await titles(page)).sort()).toEqual(["여권", "환전하기"]);
});

test("태스크로 바꿨다가 되돌리면 태스크는 휴지통에 있다", async ({ page }) => {
  await page.keyboard.type("( ) 여권\n충전기");
  await box(page, "여권").click({ button: "right" });
  await page.getByRole("menuitem", { name: "태스크로 바꾸기" }).click();
  await expect.poll(() => titles(page)).toEqual(["여권"]);
  await expect(box(page, "충전기")).toBeVisible();
  const [{ _id: taskId }] = (await ask(page, "query", "tasks:list", {})) as { _id: string }[];
  await ask(page, "mutation", "taskEvents:addComment", { taskId, body: "유효 기간 확인" });
  await saved(page);

  await taskBox(page, "여권").click({ button: "right" });
  await page.getByRole("menuitem", { name: /^체크박스로 바꾸기/u }).click();
  await expect(page.getByRole("alertdialog")).toContainText("휴지통으로 가는 것: 댓글 1개");
  await page.getByRole("button", { name: "바꾸기", exact: true }).click();

  await expect(box(page, "여권")).toBeVisible();
  await expect.poll(() => titles(page)).toEqual([]);
  expect(await ask(page, "query", "tasks:trashed", {})).toEqual([expect.objectContaining({ title: "여권" })]);
  await saved(page);
  await page.reload();
  await expect(box(page, "여권")).toBeVisible();
  await expect(taskBox(page, "여권")).toHaveCount(0);
});

test("태스크 상세에서도 쓴다", async ({ page }) => {
  const taskId = await ask(page, "mutation", "tasks:create", { title: "여행" });
  await page.goto(`/tasks/${taskId}`);
  const detail = page.getByLabel("여행 상세");
  await untilWritable(page, detail);
  await detail.click();
  await page.keyboard.type("( ) 여권");
  await detail.getByRole("checkbox", { name: "체크박스 여권" }).click();
  await expect
    .poll(async () => ((await ask(page, "query", "tasks:get", { taskId })) as { task: { detail?: string } }).task.detail)
    .toContain('"checked":true');
  expect(await titles(page)).toEqual(["여행"]);
});
