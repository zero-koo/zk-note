/** 템플릿 (zk-note#140, ADR-0046): written apart from the 노트, put in an empty one, and what a new 데일리 노트 starts from. */

import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { drafts, untilKept } from "./device-cache.ts";
import { test } from "./fixtures.ts";
import { expectNoFaults } from "./layout.ts";
import type { Network } from "./network.ts";
import { ask, body, makeNote, onAnotherDevice, openNewNote, untilWritable, withTask, write } from "./notes.ts";
import { signIn } from "./sign-in.ts";

const TODAY = new Date("2026-12-25T10:00:00+09:00");
const TOMORROW = new Date("2026-12-26T10:00:00+09:00");
test.use({ timezoneId: "Asia/Seoul" });

const templateBody = (page: Page) => page.getByLabel("템플릿 본문");
const putIn = (page: Page) => page.getByRole("button", { name: "템플릿 넣기" });
const forDaily = (page: Page) => page.getByRole("checkbox", { name: "새 데일리 노트를 이 템플릿으로 시작하기" });
const saved = (page: Page) => expect(page.getByRole("status").and(page.getByText("저장됨", { exact: true }))).toBeVisible();
const choose = async (page: Page, name: string) => {
  await putIn(page).click();
  await page.getByRole("menuitem", { name, exact: true }).click();
};
const toToday = (page: Page) => page.getByRole("link", { name: "오늘의 데일리 노트 열기" }).click();
const cut = async (page: Page, network: Network) => {
  await network.cutBackend();
  await expect(page.getByText("서버와 연결이 끊겼습니다.")).toBeVisible();
};

interface Task {
  _id: string;
  title: string;
  linkedNoteId?: string;
  linkedDate?: string;
}
const tasks = async (page: Page) => (await ask(page, "query", "tasks:list", {})) as Task[];
const taskTitles = async (page: Page) => (await tasks(page)).map(({ title }) => title).sort();
const copies = async (page: Page) =>
  ((await ask(page, "query", "tree:get", {})) as { notes: { title: string }[] }).notes.filter(({ title }) =>
    title.includes("충돌 사본"),
  );

const line = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });
async function makeTemplate(page: Page, name: string, { isForDaily = false } = {}): Promise<string> {
  const templateId = (await ask(page, "mutation", "noteTemplates:create", { name })) as string;
  const box = { type: "taskItem", attrs: { checked: false, taskId: null }, content: [line("물 마시기")] };
  const content = [line("{{날짜}} {{요일}}"), { type: "taskList", content: [box] }, line("끝")];
  await ask(page, "mutation", "noteTemplates:save", { templateId, doc: JSON.stringify({ type: "doc", content }) });
  if (isForDaily) {
    await ask(page, "mutation", "noteTemplates:setForDaily", { templateId });
    await untilKept(page, "noteTemplates:list", '"isForDaily":true');
  }
  return templateId;
}

test.beforeEach(async ({ network: _, page, user }) => {
  await page.clock.setSystemTime(TODAY);
  await signIn(page, user);
});

test("템플릿을 설정에서 만들고 고치고 지우며, 체크박스를 적어도 태스크가 생기지 않는다", async ({ page, browser, user }) => {
  await page.goto("/settings");
  await page.getByRole("link", { name: "템플릿 관리" }).click();
  await page.getByRole("textbox", { name: "새 템플릿 이름" }).fill("회의록");
  await page.keyboard.press("Enter");
  await untilWritable(page, templateBody(page));
  await page.getByRole("button", { name: "날짜 넣기" }).click();
  await expect(templateBody(page)).toBeFocused();
  await page.keyboard.type(" 회의\n[ ] 안건 모으기\n\n/태스크");
  await expect(page.getByRole("option", { name: /^태스크/u })).toBeVisible();
  await page.keyboard.press("Enter");
  await page.keyboard.type("회의실 잡기");
  await expect(templateBody(page).getByRole("checkbox")).toHaveCount(2);
  await saved(page);

  const other = await onAnotherDevice(browser, user, page, TODAY);
  await expect(templateBody(other)).toContainText("{{날짜}} 회의");
  await expect(templateBody(other).getByRole("listitem")).toHaveText(["안건 모으기", "회의실 잡기"]);
  await templateBody(other).getByText("안건 모으기").click();
  await other.keyboard.press("End");
  await other.keyboard.type(" (이틀 전)");
  await expect(templateBody(page)).toContainText("안건 모으기 (이틀 전)");
  await other.context().close();

  await page.getByRole("textbox", { name: "템플릿 이름" }).fill("주간 회의");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("navigation", { name: "위치" })).toHaveText("템플릿/주간 회의");
  await expect.poll(async () => JSON.stringify(await ask(page, "query", "noteTemplates:list", {}))).toContain("주간 회의");
  expect(await taskTitles(page)).toEqual([]);

  await page.reload();
  await expect(templateBody(page)).toContainText("안건 모으기 (이틀 전)");
  await page.getByRole("main").getByRole("button", { name: "주간 회의 메뉴" }).click();
  await page.getByRole("menuitem", { name: "지우기" }).click();
  await page.getByRole("button", { name: "템플릿 지우기" }).click();
  await expect(page).toHaveURL("/templates");
  await expect(page.getByText("아직 템플릿이 없습니다.")).toBeVisible();
  expect(await ask(page, "query", "noteTemplates:list", {})).toEqual([]);
});

test("저장하지 못한 템플릿은 이유를 보이고, 다른 화면에 다녀와도 쓴 글이 남아 다시 저장된다", async ({ page, network }) => {
  const templateId = await makeTemplate(page, "하루");
  const kept = async () => JSON.stringify(await ask(page, "query", "noteTemplates:list", {}));
  await page.goto("/templates");
  await page.getByRole("link", { name: "하루", exact: true }).click();
  await untilWritable(page, templateBody(page));
  const release = network.refuse("noteTemplates:save");
  await templateBody(page).getByText("끝").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" 거절된 글");
  await expect(page.getByRole("alert")).toContainText("템플릿을 저장하지 못했습니다.");
  await expect(templateBody(page)).toContainText("끝 거절된 글");

  release();
  await page.getByRole("link", { name: "템플릿", exact: true }).first().click();
  await page.getByRole("link", { name: "하루", exact: true }).click();
  await expect(templateBody(page)).toContainText("끝 거절된 글");
  await expect.poll(kept).toContain("끝 거절된 글");
  await expect(page.getByRole("alert")).toHaveCount(0);

  const box = { type: "taskItem", attrs: { checked: false, taskId: null }, content: [line("칸")] };
  const full = JSON.stringify({
    type: "doc",
    content: [{ type: "taskList", content: new Array(100).fill(box) }, line("끝")],
  });
  await ask(page, "mutation", "noteTemplates:save", { templateId, doc: full });
  await expect(templateBody(page).getByRole("checkbox")).toHaveCount(100);
  await templateBody(page).getByText("끝", { exact: true }).click();
  await page.keyboard.press("End");
  await page.keyboard.type("\n[ ] 하나 더");
  await expect(page.getByRole("alert")).toContainText("태스크 체크박스는 100개까지");
  expect(await kept()).not.toContain("하나 더");
  await page.keyboard.press("ControlOrMeta+z");
});

test("빈 노트에만 넣을 수 있고, 넣을 때마다 다른 태스크가 되며 그날의 날짜가 들어간다", async ({ page }) => {
  await makeTemplate(page, "하루");
  for (let count = 1; count <= 2; count++) {
    await openNewNote(page);
    await choose(page, "하루");
    await expect(body(page)).toContainText("2026-12-25 금요일");
    await expect(withTask(body(page))).toHaveText(["물 마시기"]);
    await expect(putIn(page)).toHaveCount(0);
    await saved(page);
    await expect.poll(() => tasks(page)).toHaveLength(count);
  }
  const made = await tasks(page);
  expect(new Set(made.map(({ linkedNoteId }) => linkedNoteId)).size).toBe(2);
  // The cursor is after what was put in.
  await page.keyboard.type(" 이어 쓴 글");
  await expect(body(page)).toContainText("끝 이어 쓴 글");

  await openNewNote(page);
  await expect(putIn(page)).toBeVisible();
  await write(page, "내 글");
  await expect(putIn(page)).toHaveCount(0);
});

test("정해 둔 템플릿으로 새 데일리 노트가 시작하고, 이미 있는 날은 그대로다", async ({ page }) => {
  await write(page, "오늘 쓴 글");
  await saved(page);
  await page.goto(`/templates/${await makeTemplate(page, "하루")}`);
  await forDaily(page).check();
  await expect
    .poll(async () => JSON.stringify(await ask(page, "query", "noteTemplates:list", {})))
    .toContain('"isForDaily":true');
  await toToday(page);
  await expect(body(page)).toHaveText("오늘 쓴 글");
  expect(await tasks(page)).toEqual([]);

  await page.clock.setSystemTime(TOMORROW);
  await page.goto("/daily");
  await expect(body(page)).toContainText("2026-12-26 토요일");
  await expect(withTask(body(page))).toHaveText(["물 마시기"]);
  await write(page, "");
  await body(page).getByText("끝").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" 이어 쓴 글");
  await saved(page);
  await page.reload();
  await expect(body(page)).toContainText("끝 이어 쓴 글");
  expect(await tasks(page)).toMatchObject([{ title: "물 마시기", linkedDate: "2026-12-26" }]);
  expect(await copies(page)).toEqual([]);
});

test("두 기기에서 함께 처음 열어도 템플릿과 태스크가 한 번만 들어간다", async ({ page, browser, user }) => {
  await makeTemplate(page, "하루", { isForDaily: true });
  const other = await onAnotherDevice(browser, user, page, TODAY);
  await expect(body(other)).toBeVisible();
  const devices = [page, other];
  for (const device of devices) {
    await device.goto("/projects");
    await expect(device.getByRole("textbox", { name: "새 프로젝트 이름" })).toBeEnabled();
    await device.clock.setSystemTime(TOMORROW);
  }

  await Promise.all(devices.map(toToday));

  for (const device of devices) {
    await expect(withTask(body(device))).toHaveText(["물 마시기"]);
    await expect(body(device).getByText("2026-12-26 토요일")).toHaveCount(1);
  }
  await write(page, "");
  await untilWritable(other);
  expect(await taskTitles(page)).toEqual(["물 마시기"]);
  expect(await copies(page)).toEqual([]);
  await other.context().close();
});

test("끊긴 채 빈 노트에 넣은 템플릿의 태스크가 연결되면 한 번씩 올라간다", async ({ page, network }) => {
  await makeTemplate(page, "하루");
  // Its name is kept before its body is: the 템플릿 is made empty, and then saved.
  await untilKept(page, "noteTemplates:list", "물 마시기");
  await cut(page, network);
  await makeNote(page);
  await choose(page, "하루");
  await expect(body(page)).toContainText("2026-12-25 금요일");
  await expect.poll(async () => JSON.stringify(await drafts(page))).toContain("물 마시기");

  await network.restoreBackend();
  await expect.poll(() => drafts(page), { timeout: 45_000 }).toEqual([]);
  await expect(withTask(body(page))).toHaveText(["물 마시기"]);
  expect(await taskTitles(page)).toEqual(["물 마시기"]);
});

test("끊긴 채 처음 연 데일리 노트는 비어 있다가, 쓰지 않았으면 연결된 뒤 템플릿으로 시작한다", async ({ page, network }) => {
  await makeTemplate(page, "하루", { isForDaily: true });
  await cut(page, network);
  await page.clock.setSystemTime(TOMORROW);
  await toToday(page);
  await untilWritable(page);
  await expect(putIn(page)).toBeVisible();

  await network.restoreBackend();
  await expect(body(page)).toContainText("2026-12-26 토요일", { timeout: 45_000 });
  await expect(withTask(body(page))).toHaveText(["물 마시기"]);
  expect(await taskTitles(page)).toEqual(["물 마시기"]);
});

test("끊긴 채 쓴 날을 다른 기기가 먼저 열어 템플릿이 들어갔어도, 쓴 글이 본문이 된다", async ({
  page,
  network,
  browser,
  user,
}) => {
  await makeTemplate(page, "하루", { isForDaily: true });
  const other = await onAnotherDevice(browser, user, page, TODAY);
  await cut(page, network);
  await page.clock.setSystemTime(TOMORROW);
  await toToday(page);
  await write(page, "밖에서 쓴 글");
  await expect.poll(async () => JSON.stringify(await drafts(page))).toContain("밖에서 쓴 글");
  await other.clock.setSystemTime(TOMORROW);
  await toToday(other);
  await expect(withTask(body(other))).toHaveText(["물 마시기"]);

  await network.restoreBackend();
  await expect.poll(() => drafts(page), { timeout: 45_000 }).toEqual([]);
  for (const device of [page, other]) {
    await expect(body(device)).toHaveText("밖에서 쓴 글");
  }
  expect(await tasks(page)).toEqual([]);
  expect(await copies(page)).toEqual([]);
  await other.context().close();
});

test("다른 날의 빈 데일리 노트에 넣은 템플릿에는 그 노트의 날짜가 들어간다", async ({ page }) => {
  await makeTemplate(page, "하루");
  const noteId = await ask(page, "mutation", "dailyNotes:open", { date: "2026-12-28" });
  await page.goto(`/notes/${noteId}`);
  await untilWritable(page);
  await choose(page, "하루");
  await expect(body(page)).toContainText("2026-12-28 월요일");
});

test("끊긴 채 쓴 데일리 노트에는 연결된 뒤에도 템플릿이 끼어들지 않는다", async ({ page, network }) => {
  await makeTemplate(page, "하루", { isForDaily: true });
  await cut(page, network);
  await page.clock.setSystemTime(TOMORROW);
  await toToday(page);
  await write(page, "밖에서 쓴 글");
  await expect.poll(async () => JSON.stringify(await drafts(page))).toContain("밖에서 쓴 글");

  await network.restoreBackend();
  await expect.poll(() => drafts(page), { timeout: 45_000 }).toEqual([]);
  await expect(body(page)).toHaveText("밖에서 쓴 글");
  expect(await tasks(page)).toEqual([]);
  expect(await copies(page)).toEqual([]);
});

test.describe("손가락으로 쓰는 화면", () => {
  test.use({ hasTouch: true });

  test("템플릿 화면이 어느 폭에서도 넘치지 않고, 누를 것은 44px 이상이다", async ({ page }) => {
    const templateId = await makeTemplate(page, "아주 긴 이름의 템플릿 ".repeat(6), { isForDaily: true });
    await page.goto("/templates");
    await expect(page.getByRole("list", { name: "템플릿" }).getByRole("listitem")).toHaveCount(1);
    await expectNoFaults(page, "템플릿 목록");
    await page.goto(`/templates/${templateId}`);
    await expect(templateBody(page)).toBeVisible();
    await expectNoFaults(page, "템플릿");
    await page.setViewportSize({ width: 1194, height: 834 });
    await openNewNote(page);
    await expect(putIn(page)).toBeVisible();
    await expectNoFaults(page, "빈 노트");
  });
});
