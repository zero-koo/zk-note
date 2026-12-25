/** A 태스크 left and opened again before the server has answered for its real id shows at once, and no edit of it is lost (zk-note#180). */

import { expect, type Page } from "@playwright/test";
import { allSent, drafts } from "./device-cache.ts";
import { test } from "./fixtures.ts";
import type { Network } from "./network.ts";
import { ask, body, openNewNote, untilWritable, withTask } from "./notes.ts";
import { signIn } from "./sign-in.ts";

const LOCAL_URL = /\/tasks\/local-/u;
const REAL_URL = /\/tasks\/(?!local-)[^/]+$/u;
const DUE = "2099-01-05";
const taskTitle = (page: Page) => page.getByLabel("태스크 제목");
const detail = (page: Page) => page.getByLabel(/ 상세$/u);
const listed = (page: Page, name: string) => page.getByRole("main").getByRole("link", { name });
const taskId = (page: Page) => page.url().split("/").at(-1)!;
const served = async (page: Page, id = taskId(page)) =>
  ((await ask(page, "query", "tasks:get", { taskId: id })) as { task: { _id: string; title: string } }).task;

const toTasks = (page: Page) =>
  page
    .getByRole("link", { name: /^태스크/u })
    .first()
    .click();

async function leaveAndReturn(page: Page): Promise<void> {
  await page.getByRole("link", { name: "캘린더", exact: true }).click();
  await expect(taskTitle(page)).toBeHidden();
  await page.goBack();
}

/** Makes a 태스크 in the list and opens it. The first answer by its real id is held. */
async function openMade(
  page: Page,
  network: Network,
  name: string,
  { from = toTasks, meanwhile }: { from?: (page: Page) => Promise<unknown>; meanwhile?: () => Promise<unknown> } = {},
): Promise<void> {
  await from(page);
  const field = page.getByRole("textbox", { name: "새 태스크" });
  await expect(field).toBeEnabled();
  network.holdMutations();
  await field.fill(name);
  await field.press("Enter");
  await listed(page, name).click();
  await expect(page).toHaveURL(LOCAL_URL);
  await meanwhile?.();
  network.holdAnswersOnceAsked("tasks:get");
  network.releaseMutations();
  await expect(page).toHaveURL(REAL_URL);
  await expect.poll(() => network.isHoldingAnswers).toBe(true);
}

async function rename(page: Page, title: string): Promise<void> {
  await taskTitle(page).fill(title);
  await taskTitle(page).press("Enter");
}

async function writeDetail(page: Page, text: string): Promise<void> {
  await untilWritable(page, detail(page));
  await detail(page).click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type(text);
  // Kept here a moment after the last letter.
  await expect.poll(async () => JSON.stringify(await drafts(page))).toContain(text);
}

// `network` first: it must be there before the browser opens the app.
test.beforeEach(({ network: _, page, user }) => signIn(page, user));

test("떠나기 전과 돌아온 뒤에 고친 것이 바로 보이고 모두 서버에 남는다", async ({ network, page }) => {
  await openMade(page, network, "장보기");
  await rename(page, "주말 장보기");
  await writeDetail(page, "우유");

  await leaveAndReturn(page);
  await expect(taskTitle(page)).toHaveValue("주말 장보기");
  await expect(detail(page)).toHaveText("우유");
  await expect(page.getByRole("heading", { name: "타임라인" })).toBeVisible();
  expect(network.isHoldingAnswers).toBe(true);
  await page.getByLabel("기한", { exact: true }).fill(DUE);
  await writeDetail(page, " 두 개");

  network.releaseAnswers();
  await allSent(page);
  expect(await served(page)).toMatchObject({
    ...{ title: "주말 장보기", dueDate: DUE },
    detail: expect.stringContaining("우유 두 개"),
  });
  await expect(detail(page)).toHaveText("우유 두 개");
  await expect(page.getByText("충돌 사본")).toBeHidden();
  await expect(page.getByRole("button", { name: /^확인할 것/u })).toBeHidden();
});

test("그사이 다른 기기가 고친 제목과 상세는 그대로고, 돌아와 고친 것도 남는다", async ({ network, page }) => {
  await openMade(page, network, "장보기");
  const id = taskId(page);
  await ask(page, "mutation", "tasks:update", { taskId: id, title: "다른 기기의 제목" });
  const theirs = JSON.stringify([{ type: "paragraph", content: [{ type: "text", text: "다른 기기의 상세" }] }]);
  await ask(page, "mutation", "tasks:saveDetail", { taskId: id, baseVersion: 0, detail: theirs, saveKey: "theirs" });
  await leaveAndReturn(page);
  await expect(taskTitle(page)).toHaveValue("장보기");
  await rename(page, "내 제목");
  await writeDetail(page, "내 상세");

  network.releaseAnswers();
  await expect(taskTitle(page)).toHaveValue("다른 기기의 제목");
  await expect(detail(page)).toHaveText("다른 기기의 상세");
  await page.getByRole("button", { name: /^확인할 것/u }).click();
  await expect(page.getByRole("list", { name: "확인할 것" })).toContainText("내 제목");
  await page.keyboard.press("Escape");
  expect(await served(page, id)).toMatchObject({
    title: "다른 기기의 제목",
    detail: expect.stringContaining("다른 기기의 상세"),
  });
  await page.getByRole("alert").getByRole("link").click();
  await expect(body(page)).toContainText("내 상세");
});

test("그사이 다른 기기가 반복을 정했으면, 돌아와 완료해도 다음 태스크가 하나 생긴다", async ({ network, page }) => {
  await openMade(page, network, "물 주기");
  const id = taskId(page);
  await ask(page, "mutation", "tasks:update", { taskId: id, dueDate: DUE });
  const repeat = { rule: { every: "week", on: [1] }, timeZone: "Asia/Seoul" };
  await ask(page, "mutation", "tasks:setRepeat", { taskId: id, repeat });
  await leaveAndReturn(page);
  await page.getByRole("checkbox", { name: "물 주기" }).click();
  await expect(page.getByLabel("상태 바꾸기")).toContainText("완료");

  network.releaseAnswers();
  await allSent(page);
  const all = (await ask(page, "query", "tasks:list", {})) as { status: string; dueDate?: string; repeat?: object }[];
  expect(all.map(({ status, dueDate }) => `${status} ${dueDate}`).sort()).toEqual([`done ${DUE}`, "todo 2099-01-12"]);
  expect(all.find(({ status }) => status === "todo")).toMatchObject({ repeat });
  await page.getByRole("link", { name: "다음 태스크 열기" }).click();
  await expect(page.getByLabel("기한", { exact: true })).toHaveValue("2099-01-12");
});

test("새 하위 태스크도 상위와 함께 바로 보이고, 고친 제목이 노트에도 남는다", async ({ network, page }) => {
  await openNewNote(page);
  await body(page).click();
  await page.keyboard.type("[ ] 여행 준비");
  await expect(withTask(body(page))).toHaveCount(1);
  await allSent(page);
  network.holdAnswersOnceAsked("tasks:get");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await page.keyboard.type("여권 찾기");
  await expect(withTask(body(page))).toHaveCount(2);
  await expect.poll(() => network.isHoldingAnswers).toBe(true);
  await toTasks(page);
  await listed(page, "여행 준비").click();
  await listed(page, "여권 찾기").click();
  await expect(taskTitle(page)).toHaveValue("여권 찾기");
  await leaveAndReturn(page);
  await expect(taskTitle(page)).toHaveValue("여권 찾기");
  await expect(listed(page, "여행 준비")).toBeVisible();
  expect(network.isHoldingAnswers).toBe(true);
  await rename(page, "여권과 비자 찾기");

  network.releaseAnswers();
  await allSent(page);
  const { _id: parentId } = ((await ask(page, "query", "tasks:list", {})) as { _id: string; title: string }[]).find(
    ({ title }) => title === "여행 준비",
  )!;
  expect(await served(page)).toMatchObject({ title: "여권과 비자 찾기", parentId });
  await listed(page, "여행 준비").click();
  await expect(page.getByRole("list", { name: "하위 태스크" })).toHaveText("여권과 비자 찾기");
});

test("새 상위 태스크로 돌아와도 하위 태스크가 바로 보인다", async ({ network, page }) => {
  await openNewNote(page);
  await body(page).click();
  network.holdAnswersOnceAsked("tasks:get");
  await page.keyboard.type("[ ] 여행 준비");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await page.keyboard.type("여권 찾기");
  await expect(withTask(body(page))).toHaveCount(1);
  await expect(body(page).locator("li[data-task-id]")).toHaveCount(2);
  await expect.poll(() => network.isHoldingAnswers).toBe(true);
  await toTasks(page);
  await listed(page, "여행 준비").click();
  await leaveAndReturn(page);
  await expect(taskTitle(page)).toHaveValue("여행 준비");
  const children = page.getByRole("list", { name: "하위 태스크" });
  await expect(children).toHaveText("여권 찾기");
  expect(network.isHoldingAnswers).toBe(true);

  network.releaseAnswers();
  await allSent(page);
  await expect(children).toHaveText("여권 찾기");
  const parentId = taskId(page);
  await children.getByRole("link").click();
  await expect(page).toHaveURL(REAL_URL);
  expect(await served(page)).toMatchObject({ title: "여권 찾기", parentId });
});

test("만들기가 닿기 전에 보관된 프로젝트의 태스크는 돌아오면 프로젝트 없이 보인다", async ({ network, page }) => {
  await allSent(page);
  const projectId = await ask(page, "mutation", "projects:create", { name: "이사" });
  await openMade(page, network, "짐 싸기", {
    from: () => page.goto(`/projects/${projectId}`),
    meanwhile: () => ask(page, "mutation", "projects:setArchived", { projectId, archived: true }),
  });
  await leaveAndReturn(page);
  await expect(taskTitle(page)).toHaveValue("짐 싸기");
  await expect(page.getByText("프로젝트 없음")).toBeVisible();
  expect(network.isHoldingAnswers).toBe(true);
  network.releaseAnswers();
  // It says so, and stays until read.
  await expect(page.getByRole("button", { name: /^확인할 것/u })).toBeVisible();
  expect(await served(page)).not.toHaveProperty("projectId");
});

test("프로젝트에 든 태스크의 새 하위 태스크는 답이 늦어도 상위의 프로젝트를 바로 보인다 (zk-note#184)", async ({
  network,
  page,
}) => {
  await allSent(page);
  const projectId = await ask(page, "mutation", "projects:create", { name: "이사" });
  const parentId = await ask(page, "mutation", "tasks:create", { title: "짐 싸기", projectId });
  await page.goto(`/tasks/${parentId}`);
  await untilWritable(page, detail(page));
  network.holdMutations();
  await detail(page).click();
  await page.keyboard.type("[ ] 책 싸기");
  await page.getByRole("list", { name: "하위 태스크" }).getByRole("link", { name: "책 싸기" }).click();
  await expect(page).toHaveURL(LOCAL_URL);
  await expect(taskTitle(page)).toHaveValue("책 싸기");
  const project = page.getByRole("button", { name: "프로젝트 바꾸기" });
  const inProject = async () => {
    await expect(project).toHaveText("이사");
    await expect(page.getByText("상위 태스크의 프로젝트를 따릅니다")).toBeVisible();
    await expect(page.getByText("프로젝트 없음")).toBeHidden();
  };
  await inProject();

  network.holdAnswersOnceAsked("tasks:get");
  network.releaseMutations();
  await expect(page).toHaveURL(REAL_URL);
  await expect.poll(() => network.isHoldingAnswers).toBe(true);
  await inProject();
  await leaveAndReturn(page);
  await expect(taskTitle(page)).toHaveValue("책 싸기");
  await inProject();
  expect(network.isHoldingAnswers).toBe(true);

  network.releaseAnswers();
  await allSent(page);
  await inProject();
});
