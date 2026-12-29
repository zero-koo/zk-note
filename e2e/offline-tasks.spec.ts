/**
 * A 태스크 edited out of the server's reach (ADR-0026, zk-note#19): each value
 * is sent once, one given elsewhere first is not written over unasked, and
 * every screen shows the same. As in `open-from-device.spec.ts`, only the
 * backend is cut.
 */

import type { Browser, Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { allSent, drafts, untilKept } from "./device-cache.ts";
import { test } from "./fixtures.ts";
import type { Network } from "./network.ts";
import { ask, body, openNewNote, untilNoteKept, untilWritable, withTask } from "./notes.ts";
import { signIn, type User } from "./sign-in.ts";

const taskTitle = (page: Page) => page.getByLabel("태스크 제목");
const dueDate = (page: Page) => page.getByLabel("기한", { exact: true });
const detail = (page: Page) => page.getByLabel(/ 상세$/u);
const criteria = (page: Page) => page.getByRole("list", { name: "완료 조건" });
const toCheck = (page: Page) => page.getByRole("list", { name: "확인할 것" });
const openToCheck = (page: Page) => page.getByRole("button", { name: /^확인할 것/u }).click();
const count = (network: Network, name: string) => network.mutations.filter((sent) => sent === name).length;

interface Task {
  title: string;
  status: string;
  dueDate?: string;
  dueTime?: string;
  detail?: string;
  criteria?: { id: string; text: string; done: boolean }[];
}
const served = async (page: Page, id: string) =>
  ((await ask(page, "query", "tasks:get", { taskId: id })) as { task: Task } | null)?.task;

/** Opens the page of a new 태스크, 「장보기」 with 완료 조건 「우유」 and 「빵」, kept on this device. */
async function begin(page: Page): Promise<string> {
  // The 데일리 노트 that signing in opens is made first.
  await allSent(page);
  const id = (await ask(page, "mutation", "tasks:create", { title: "장보기" })) as string;
  for (const text of ["우유", "빵"]) {
    await ask(page, "mutation", "criteria:add", { taskId: id, text });
  }
  await page.goto(`/tasks/${id}`);
  await expect(criteria(page).getByRole("listitem")).toHaveCount(2);
  await untilKept(page, "tasks:get", "빵");
  return id;
}

/** The app opened anew with no server. */
async function reopenCut(page: Page, network: Network): Promise<void> {
  await network.cutBackend();
  await page.reload();
  await untilWritable(page, detail(page));
}

async function rename(page: Page, title: string): Promise<void> {
  await taskTitle(page).fill(title);
  await taskTitle(page).press("Enter");
}

async function setStatus(page: Page, name: string): Promise<void> {
  await page.getByLabel("상태 바꾸기").click();
  await page.getByRole("menuitemradio", { name }).click();
}

async function writeDetail(page: Page, text: string): Promise<void> {
  await detail(page).click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type(text);
  // Kept here a moment after the last letter.
  await expect.poll(async () => JSON.stringify(await drafts(page))).toContain(text);
}

async function sameTaskElsewhere(browser: Browser, user: User, page: Page): Promise<Page> {
  const other = await (await browser.newContext()).newPage();
  await signIn(other, user);
  await other.goto(page.url());
  await untilWritable(other, detail(other));
  return other;
}

// `network` first: it must be there before the browser opens the app.
test.beforeEach(({ network: _, page, user }) => signIn(page, user));

test.describe("네트워크 없이 태스크를 고친다", () => {
  test("다섯 가지가 모두 껐다 켜도 남고, 연결되면 한 번만 올라간다", async ({ page, network }) => {
    const id = await begin(page);
    await reopenCut(page, network);
    await rename(page, "장보기 목록");
    await setStatus(page, "진행 중");
    await dueDate(page).fill("2026-12-24");
    await writeDetail(page, "마트에서");
    await criteria(page).getByRole("checkbox", { name: "우유" }).click();
    await page.getByLabel("완료 조건 추가").fill("잼");
    await page.keyboard.press("Enter");
    await expect(page.getByText("보내지 못한 편집 6개가 이 기기에 있습니다")).toBeVisible();

    const shows = async () => {
      await expect(taskTitle(page)).toHaveValue("장보기 목록");
      await expect(page.getByLabel("상태 바꾸기")).toContainText("진행 중");
      await expect(dueDate(page)).toHaveValue("2026-12-24");
      await expect(detail(page)).toHaveText("마트에서");
      await expect(criteria(page).getByRole("listitem")).toHaveCount(3);
      await expect(criteria(page).getByRole("checkbox", { name: "우유" })).toBeChecked();
    };
    await expect.poll(async () => (await drafts(page)).length).toBe(6);
    await page.reload();
    await shows();
    expect((await served(page, id))?.title).toBe("장보기");

    await network.restoreBackend();
    await allSent(page);
    await shows();
    expect(await served(page, id)).toMatchObject({
      ...{ title: "장보기 목록", status: "in_progress", dueDate: "2026-12-24" },
      detail: expect.stringContaining("마트에서"),
      criteria: [
        { text: "우유", done: true },
        { text: "빵", done: false },
        { text: "잼", done: false },
      ],
    });
    expect(count(network, "taskEdits:apply")).toBe(5);
    expect(count(network, "taskEdits:applyDetail")).toBe(1);
    await expect(page.getByRole("button", { name: /^확인할 것/u })).toHaveCount(0);
  });

  test("답을 받기 전에 꺼져도 다시 보낸 제목이 나중 제목을 덮지 않는다", async ({ page, network }) => {
    const id = await begin(page);
    await untilWritable(page, detail(page));
    network.holdAnswers();
    await rename(page, "내 제목");
    await expect.poll(async () => (await served(page, id))?.title).toBe("내 제목");
    await network.cutBackend();
    await page.reload();
    network.releaseAnswers();
    await untilWritable(page, detail(page));
    await expect(taskTitle(page)).toHaveValue("내 제목");
    await ask(page, "mutation", "tasks:update", { taskId: id, title: "나중 제목" });

    await network.restoreBackend();
    await allSent(page);
    await expect(taskTitle(page)).toHaveValue("나중 제목");
    expect(count(network, "taskEdits:apply")).toBe(2);
    await expect(page.getByRole("button", { name: /^확인할 것/u })).toHaveCount(0);
  });

  test("답을 받기 전에 꺼진 뒤 이어 쓴 상세가 사본을 만들지 않는다", async ({ page, network }) => {
    const id = await begin(page);
    await untilWritable(page, detail(page));
    network.holdAnswers();
    await writeDetail(page, "하나");
    await expect.poll(async () => (await served(page, id))?.detail).toContain("하나");
    await network.cutBackend();
    await page.reload();
    network.releaseAnswers();
    await untilWritable(page, detail(page));
    await writeDetail(page, " 둘");

    await network.restoreBackend();
    await allSent(page);
    await expect(detail(page)).toHaveText("하나 둘");
    expect((await served(page, id))?.detail).toContain("하나 둘");
    await expect(page.getByRole("link", { name: /충돌 사본/u })).toHaveCount(0);
  });

  test("노트의 체크박스, 목록, 캘린더, 태스크 화면이 같게 보인다", async ({ page, network }) => {
    await openNewNote(page);
    await body(page).click();
    await page.keyboard.type("[ ] 빨래");
    const item = withTask(body(page));
    await expect(item).toHaveCount(1);
    const id = (await item.getAttribute("data-task-id"))!;
    await untilNoteKept(page, id);
    await untilKept(page, "tasks:lookup", "빨래");
    const note = page.url();
    for (const [path, query] of [
      ["/tasks", "tasks:list"],
      ["/calendar", "calendar:range"],
      [`/tasks/${id}`, "tasks:get"],
    ]) {
      await page.goto(path);
      await untilKept(page, query, query === "calendar:range" ? "" : "빨래");
    }

    await allSent(page);
    await reopenCut(page, network);
    const today = await page.evaluate(() => new Date().toLocaleDateString("sv-SE"));
    await dueDate(page).fill(today);
    await rename(page, "이불 빨래");
    await expect.poll(async () => (await drafts(page)).length).toBe(2);
    await page.goto(note);
    await untilWritable(page);
    await expect(item).toContainText("이불 빨래");
    await item.getByRole("checkbox").click({ force: true });
    await expect(item.getByRole("checkbox")).toBeChecked();
    await expect.poll(async () => (await drafts(page)).length).toBe(3);

    await page.goto("/calendar");
    await expect(page.getByRole("checkbox", { name: "이불 빨래" })).toBeChecked();
    await page.goto(`/tasks/${id}`);
    await expect(page.getByLabel("상태 바꾸기")).toContainText("완료");
    await page.goto("/tasks");
    // The list opens on what is left to do.
    await expect(page.getByRole("checkbox", { name: "이불 빨래" })).toHaveCount(0);

    await network.restoreBackend();
    await allSent(page);
    expect(await served(page, id)).toMatchObject({ title: "이불 빨래", status: "done", dueDate: today });
  });
});

test.describe("다른 기기에서도 고친 태스크", () => {
  test("제목·상태·기한은 먼저 저장된 값을 두고 묻고, 답할 때까지 남는다", async ({ page, network }) => {
    const id = await begin(page);
    await reopenCut(page, network);
    await rename(page, "내 제목");
    await setStatus(page, "완료");
    await dueDate(page).fill("2026-12-24");
    await expect.poll(async () => (await drafts(page)).length).toBe(3);
    await ask(page, "mutation", "tasks:update", { taskId: id, title: "먼저 저장된 제목", dueDate: "2026-12-31" });
    await ask(page, "mutation", "tasks:updateStatus", { taskId: id, status: "in_progress" });

    await network.restoreBackend();
    await expect(taskTitle(page)).toHaveValue("먼저 저장된 제목");
    await expect(dueDate(page)).toHaveValue("2026-12-31");
    await page.reload();
    await openToCheck(page);
    await expect(toCheck(page).getByRole("listitem")).toHaveCount(3);
    const about = (subject: string) => toCheck(page).getByRole("listitem").filter({ hasText: subject });
    await expect(about("태스크의 기한")).toContainText("2026-12-31");
    await about("태스크의 제목").getByRole("button", { name: "내 값으로 바꾸기" }).click();
    await about("태스크의 상태").getByRole("button", { name: "내 값으로 바꾸기" }).click();
    await about("태스크의 기한").getByRole("button", { name: "버리기" }).click();
    await expect(toCheck(page)).toHaveCount(0);
    await allSent(page);
    expect(await served(page, id)).toMatchObject({ title: "내 제목", status: "done", dueDate: "2026-12-31" });
  });

  test("완료 조건은 항목별로 합친다", async ({ browser, page, user, network }) => {
    const id = await begin(page);
    const other = await sameTaskElsewhere(browser, user, page);
    await reopenCut(page, network);
    await criteria(page).getByRole("checkbox", { name: "우유" }).click();
    await page.getByLabel("완료 조건 추가").fill("잼");
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await drafts(page)).length).toBe(2);
    await other.getByLabel("완료 조건 고치기: 우유").fill("우유 두 통");
    await other.keyboard.press("Enter");
    await other.getByLabel("완료 조건 추가").fill("치즈");
    await other.keyboard.press("Enter");
    await allSent(other);

    await network.restoreBackend();
    await allSent(page);
    for (const device of [page, other]) {
      await expect(criteria(device).getByRole("listitem")).toHaveCount(4);
      await expect(criteria(device).getByRole("checkbox", { name: "우유 두 통" })).toBeChecked();
    }
    expect((await served(page, id))?.criteria?.map(({ text }) => text)).toEqual(["우유 두 통", "빵", "치즈", "잼"]);
  });

  test("글이 겹친 완료 조건은 다른 곳에서 바꾼 체크를 「내 값」에 보이고 그대로 저장한다", async ({
    browser,
    page,
    user,
    network,
  }) => {
    const id = await begin(page);
    const other = await sameTaskElsewhere(browser, user, page);
    await reopenCut(page, network);
    await page.getByLabel("완료 조건 고치기: 우유").fill("귀리 우유");
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await drafts(page)).length).toBe(1);
    await other.getByLabel("완료 조건 고치기: 우유").fill("우유 두 통");
    await other.keyboard.press("Enter");
    const checked = criteria(other).getByRole("checkbox", { name: "우유 두 통" });
    await checked.click();
    await expect(checked).toBeChecked();
    await allSent(other);

    await network.restoreBackend();
    await openToCheck(page);
    await expect(toCheck(page).getByRole("definition")).toHaveText(["귀리 우유 (체크함)", "우유 두 통 (체크함)"]);
    await toCheck(page).getByRole("button", { name: "내 값으로 바꾸기" }).click();
    await allSent(page);
    expect((await served(page, id))?.criteria?.[0]).toMatchObject({ text: "귀리 우유", done: true });
  });

  test("「확인할 것」이 뜬 뒤 다른 곳에서 또 바꾼 체크가 「내 값」에 보이고 그대로 저장된다", async ({ page, network }) => {
    const id = await begin(page);
    const [milk] = (await served(page, id))!.criteria!;
    await reopenCut(page, network);
    await page.getByLabel("완료 조건 고치기: 우유").fill("귀리 우유");
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await drafts(page)).length).toBe(1);
    const elsewhere = (key: string, from: object, to: object) =>
      ask(page, "mutation", "taskEdits:apply", { taskId: id, key, change: { kind: "criterion", id: milk.id, from, to } });
    const [plain, checked] = [false, true].map((done) => ({ text: "우유 두 통", done }));
    await elsewhere("elsewhere-1", { text: "우유", done: false }, checked);

    await network.restoreBackend();
    await openToCheck(page);
    const values = toCheck(page).getByRole("definition");
    await expect(values).toHaveText(["귀리 우유 (체크함)", "우유 두 통 (체크함)"]);
    await elsewhere("elsewhere-2", checked, plain);
    await expect(values).toHaveText(["귀리 우유 (체크 안 함)", "우유 두 통 (체크 안 함)"]);

    // Out of reach, it is asked about as it last was.
    await network.cutBackend();
    await page.reload();
    await openToCheck(page);
    await expect(values).toHaveText(["귀리 우유 (체크 안 함)", "우유 두 통 (체크 안 함)"]);
    await toCheck(page).getByRole("button", { name: "내 값으로 바꾸기" }).click();
    await network.restoreBackend();
    await allSent(page);
    expect((await served(page, id))?.criteria?.[0]).toMatchObject({ text: "귀리 우유", done: false });
  });

  test("시각이 없던 기한에 다른 곳에서 넣은 시각이 「내 값」에 보이고 그대로 저장된다", async ({ page, network }) => {
    const id = await begin(page);
    await ask(page, "mutation", "tasks:update", { taskId: id, dueDate: "2031-05-14" });
    await untilKept(page, "tasks:get", "2031-05-14");
    await reopenCut(page, network);
    await dueDate(page).fill("2031-05-15");
    await expect.poll(async () => (await drafts(page)).length).toBe(1);
    await ask(page, "mutation", "tasks:update", { taskId: id, dueDate: "2031-05-16", dueTime: "15:00" });

    await network.restoreBackend();
    // The refusal says only the day. The 시각 comes after it, with 「확인할 것」 not opened yet.
    await expect.poll(async () => JSON.stringify(await drafts(page))).toContain("15:00");
    await network.cutBackend();
    await page.reload();
    await openToCheck(page);
    await expect(toCheck(page).getByRole("definition")).toHaveText(["2031-05-15 15:00", "2031-05-16 15:00"]);
    await toCheck(page).getByRole("button", { name: "내 값으로 바꾸기" }).click();
    await network.restoreBackend();
    await allSent(page);
    expect(await served(page, id)).toMatchObject({ dueDate: "2031-05-15", dueTime: "15:00" });
  });

  test("상세가 겹치면 둘 다 남는다", async ({ browser, page, user, network }) => {
    await begin(page);
    const other = await sameTaskElsewhere(browser, user, page);
    await reopenCut(page, network);
    await writeDetail(page, "끊긴 기기의 상세");
    await writeDetail(other, "이어진 기기의 상세");
    await allSent(other);

    await network.restoreBackend();
    await expect(page.getByText("이 기기에서 고친 내용은 충돌 사본으로 저장했습니다")).toBeVisible();
    await expect(detail(page)).toHaveText("이어진 기기의 상세");
    await page.getByRole("alert").getByRole("link").click();
    await expect(body(page)).toContainText("끊긴 기기의 상세");
  });
});

test.describe("다른 곳에서 지운 태스크에 늦게 도착한 편집", () => {
  test("휴지통에 있으면 저장하고, 알려서 되돌릴 수 있게 한다", async ({ page, network }) => {
    const id = await begin(page);
    await reopenCut(page, network);
    await rename(page, "늦은 제목");
    await writeDetail(page, "늦은 상세");
    await ask(page, "mutation", "tasks:trash", { taskId: id });

    await network.restoreBackend();
    await openToCheck(page);
    await expect(toCheck(page).getByRole("listitem")).toHaveCount(1);
    await expect(toCheck(page)).toContainText("휴지통으로 옮겨졌습니다");
    await toCheck(page).getByRole("button", { name: "복원하기" }).click();
    await allSent(page);
    const task = await served(page, id);
    expect(task).toMatchObject({ title: "늦은 제목", detail: expect.stringContaining("늦은 상세") });
    expect(task).not.toHaveProperty("deletedAt");
  });

  test("완전히 지워졌으면 상세는 사본 노트로, 나머지는 확인할 것에 남는다", async ({ page, network }) => {
    const id = await begin(page);
    await reopenCut(page, network);
    await rename(page, "늦은 제목");
    await writeDetail(page, "늦은 상세");
    await ask(page, "mutation", "tasks:remove", { taskId: id });

    await network.restoreBackend();
    await expect(page.getByText("다른 곳에서 완전히 지운 태스크에 쓴 상세가 있습니다")).toBeVisible();
    await openToCheck(page);
    await expect(toCheck(page).getByRole("listitem")).toHaveCount(1);
    await expect(toCheck(page)).toContainText("늦은 제목");
    await toCheck(page).getByRole("button", { name: "버리기" }).click();
    await allSent(page);
    await page.getByRole("alert").getByRole("link").click();
    await expect(body(page)).toContainText("늦은 상세");
  });
});

test("옛 앱이 남긴 태스크의 임시 저장을 옮겨 보낸다", async ({ page, network }) => {
  const id = await begin(page);
  await network.cutBackend();
  const paragraph = { type: "paragraph", content: [{ type: "text", text: "옛 앱의 상세" }] };
  const old = {
    ...{ kind: "task", taskId: id, title: "옛 앱의 제목", done: true },
    detail: { detail: JSON.stringify([paragraph]), baseVersion: 0, saveKey: "old-run" },
  };
  await drafts(page, [{ key: `task-${id}`, value: old }]);
  await page.reload();
  await untilWritable(page, detail(page));
  await expect(detail(page)).toHaveText("옛 앱의 상세");
  await expect.poll(async () => (await drafts(page)).some(({ key }) => key.startsWith("task-"))).toBe(false);

  await network.restoreBackend();
  await expect.poll(async () => (await served(page, id))?.detail).toContain("옛 앱의 상세");
  // The old app kept no word of what it wrote over, so the 사용자 is asked.
  await openToCheck(page);
  await expect(toCheck(page).getByRole("listitem")).toHaveCount(2);
  for (const _ of [1, 2]) {
    await toCheck(page).getByRole("button", { name: "내 값으로 바꾸기" }).first().click();
  }
  await allSent(page);
  expect(await served(page, id)).toMatchObject({ title: "옛 앱의 제목", status: "done" });
});

test("아직 저장되지 않은 노트에 넣은 태스크를 휴지통으로 옮길 때도 묻는다", async ({ page, network }) => {
  await allSent(page);
  await ask(page, "mutation", "tasks:create", { title: "장보기" });
  await openNewNote(page);
  await body(page).click();
  await page.keyboard.type("/태스크");
  await expect(page.getByRole("listbox", { name: "블록 삽입" })).toBeVisible();
  await page.keyboard.press("Enter");
  const option = page.getByRole("option", { name: "장보기" });
  await expect(option).toBeVisible();
  await network.cutBackend();
  await expect(page.getByText("서버와 연결이 끊겼습니다.")).toBeVisible();
  await option.click();
  await expect(withTask(body(page))).toHaveCount(1);

  await page.getByRole("link", { name: /^태스크/u }).click();
  await page.getByRole("button", { name: "장보기 메뉴" }).click();
  await page.getByRole("menuitem", { name: "휴지통으로 옮기기" }).click();
  await expect(page.getByRole("alertdialog")).toContainText("이 태스크가 노트에 있습니다");
});
