/**
 * Out of the server's reach, a 태스크 has the newest values and ties this
 * device has of it, whichever screen they came with and whichever is opened
 * first (zk-note#134, zk-note#136, zk-note#137).
 */

import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { drafts, untilKept } from "./device-cache.ts";
import { test } from "./fixtures.ts";
import type { Network } from "./network.ts";
import { ask, body, openNewNote, untilNoteKept, untilWritable, withTask } from "./notes.ts";
import { signIn } from "./sign-in.ts";

/**
 * Leaves the server's reach with a 태스크 whose own page and 노트 were last open before 「장보기」 became 「장보기 목록」,
 * `status`, due on 2026-12-31 and with 「우유」 for its 상세.
 */
async function changedSinceSeen(
  page: Page,
  network: Network,
  status = "todo",
): Promise<{ note: string; task: string; taskId: string }> {
  await openNewNote(page);
  await body(page).click();
  await page.keyboard.type("[ ] 장보기");
  const taskId = (await withTask(body(page)).getAttribute("data-task-id"))!;
  await untilKept(page, "tasks:lookup", "장보기");
  await untilNoteKept(page, taskId);
  await expect(page.getByText("저장됨", { exact: true })).toBeVisible();
  const [note, task] = [page.url(), `/tasks/${taskId}`];
  await page.goto(task);
  await untilKept(page, "tasks:get", "장보기");

  await page.goto("/tasks");
  await expect(page.getByRole("main").getByText("장보기")).toBeVisible();
  const detail = JSON.stringify([{ type: "paragraph", content: [{ type: "text", text: "우유" }] }]);
  await ask(page, "mutation", "tasks:updateStatus", { taskId, status });
  await ask(page, "mutation", "tasks:update", { taskId, title: "장보기 목록", dueDate: "2026-12-31", detail });
  await untilKept(page, "tasks:list", "장보기 목록");
  await network.cutBackend();
  return { note, task, taskId };
}

const served = async (page: Page, taskId: string) =>
  ((await ask(page, "query", "tasks:get", { taskId })) as { task: { title: string; status: string } }).task;

// `network` first: it must be there before the browser opens the app.
test.beforeEach(({ network: _, page, user }) => signIn(page, user));

test("끊긴 채 태스크 화면과 노트를 차례로 열어도 가장 새 제목이 보인다", async ({ page, network }) => {
  const { note, task } = await changedSinceSeen(page, network);
  await page.goto(task);
  await expect(page.getByLabel("태스크 제목")).toHaveValue("장보기 목록");
  await page.goto(note);
  await expect(body(page)).toContainText("장보기 목록");
});

test("끊긴 채 가장 새 제목에 이어 쓰면 묻지 않고 저장된다", async ({ page, network }) => {
  const { note, taskId } = await changedSinceSeen(page, network);
  await page.goto(note);
  await untilWritable(page);
  await body(page).getByRole("listitem").getByText("장보기").click();
  await page.keyboard.press("End");
  await page.keyboard.type(", 우유");
  await network.restoreBackend();
  await expect.poll(async () => (await served(page, taskId)).title).toBe("장보기 목록, 우유");
  await expect(page.getByRole("button", { name: /^확인할 것/u })).toHaveCount(0);
});

test("끊긴 채 태스크 화면과 노트를 차례로 열어도 가장 새 상태, 기한, 상세가 보인다", async ({ page, network }) => {
  const { note, task } = await changedSinceSeen(page, network, "done");
  await page.goto(task);
  await expect(page.getByLabel("상태 바꾸기")).toHaveText("완료");
  await expect(page.getByLabel("기한", { exact: true })).toHaveValue("2026-12-31");
  await expect(page.getByLabel(/ 상세$/u)).toHaveText("우유");
  await page.goto(note);
  await expect(body(page).getByRole("checkbox")).toBeChecked();
});

test("끊긴 채 가장 새 상태에서 바꾼 상태가 그대로 보이고, 묻지 않고 저장된다", async ({ page, network }) => {
  const { note, task, taskId } = await changedSinceSeen(page, network, "done");
  await page.goto(task);
  await page.getByLabel("상태 바꾸기").click();
  await page.getByRole("menuitemradio", { name: "진행 중" }).click();
  await expect(page.getByLabel("상태 바꾸기")).toHaveText("진행 중");
  await expect.poll(async () => JSON.stringify(await drafts(page))).toContain("in_progress");
  await page.goto(note);
  await expect(body(page)).toContainText("장보기 목록");
  await expect(body(page).getByRole("checkbox")).not.toBeChecked();
  await page.goto("/tasks");
  await page.goto(task);
  await expect(page.getByLabel("상태 바꾸기")).toHaveText("진행 중");
  await network.restoreBackend();
  await expect.poll(async () => (await served(page, taskId)).status).toBe("in_progress");
  await expect(page.getByRole("button", { name: /^확인할 것/u })).toHaveCount(0);
});

test("끊긴 채 캘린더를 열면 다른 달로 옮긴 기한이 가장 새 날짜에 보인다", async ({ page, network }) => {
  const day = (date: string) => page.locator(`[data-date="${date}"]`);
  const taskId = await ask(page, "mutation", "tasks:create", { title: "장보기", dueDate: "2031-03-12" });
  await page.goto("/calendar?d=2031-05-14");
  await untilKept(page, "calendar:range", '"from":"2031-04-');
  await page.goto("/calendar?d=2031-03-12");
  await untilKept(page, "calendar:range", "장보기");
  await page.goto("/tasks");
  await expect(page.getByRole("main").getByText("장보기")).toBeVisible();
  await ask(page, "mutation", "tasks:update", { taskId, dueDate: "2031-05-14" });
  await untilKept(page, 'tasks:list",{}', "2031-05-14");
  await network.cutBackend();

  await page.goto("/calendar?d=2031-03-12");
  await expect(day("2031-03-12")).toHaveAccessibleName(/12일/u);
  await expect(day("2031-03-12")).not.toHaveAccessibleName(/태스크/u);
  await page.goto("/calendar?d=2031-05-14");
  await expect(day("2031-05-14")).toHaveAccessibleName(/태스크 1개 중 1개 남음/u);
  await expect(page.getByRole("region", { name: "이날이 기한인 태스크" })).toContainText("장보기");
});

const listed = (page: Page, text: string) => untilKept(page, 'tasks:list",{}', text);

/** A 태스크 「장보기」 in the 프로젝트 「집」 with a 하위 태스크, its page and the boards of 「집」 and 「일」 seen, and `/tasks` open. */
async function seenEverywhere(page: Page) {
  const create = (name: string, args: object) => ask(page, "mutation", name, args) as Promise<string>;
  const home = await create("projects:create", { name: "집" });
  const work = await create("projects:create", { name: "일" });
  const taskId = await create("tasks:create", { title: "장보기", projectId: home });
  const childId = await create("tasks:create", { title: "우유", parentId: taskId });
  const blockerId = await create("tasks:create", { title: "지갑 찾기" });
  for (const [path, query, text] of [
    [`/tasks/${taskId}`, "tasks:get", "우유"],
    [`/projects/${home}`, "projects:get", "장보기"],
    [`/projects/${work}`, "projects:get", work],
  ]) {
    await page.goto(path);
    await untilKept(page, query, text);
  }
  await untilKept(page, "projects:list", work);
  await page.goto("/tasks");
  await expect(page.getByRole("main").getByText("장보기")).toBeVisible();
  return { home, work, taskId, childId, blockerId };
}

test("끊긴 채 열어도 옮긴 프로젝트와 새 선행 작업이 보이고, 옛 프로젝트에는 없다", async ({ page, network }) => {
  const { home, work, taskId, blockerId } = await seenEverywhere(page);
  await ask(page, "mutation", "tasks:addBlocker", { taskId, blockerId });
  await ask(page, "mutation", "tasks:setProject", { taskId, projectId: work });
  await listed(page, `"followedProjectId":"${work}"`);
  await network.cutBackend();

  await page.goto(`/tasks/${taskId}`);
  await expect(page.getByLabel("프로젝트 바꾸기")).toHaveText("일");
  await expect(page.getByRole("main").getByRole("link", { name: /지갑 찾기/u })).toBeVisible();
  await page.goto(`/projects/${work}`);
  await expect(page.getByRole("main").getByText("장보기")).toBeVisible();
  await expect(page.getByRole("main").getByText("우유")).toBeVisible();
  await page.goto(`/projects/${home}`);
  await expect(page.getByRole("heading", { name: "집" })).toBeVisible();
  await expect(page.getByRole("main").getByText("장보기")).toHaveCount(0);
});

test("끊긴 채 열어도 휴지통에 간 태스크는 그렇다고 알리고, 프로젝트에는 없다", async ({ page, network }) => {
  const { home, taskId, childId } = await seenEverywhere(page);
  await ask(page, "mutation", "tasks:trash", { taskId });
  // The list says nothing of what has gone: the 하위 태스크 changes after it.
  await ask(page, "mutation", "tasks:update", { taskId: childId, title: "두유" });
  await listed(page, "두유");
  await network.cutBackend();

  await page.goto(`/tasks/${taskId}`);
  await expect(page.getByText("휴지통에 있는 태스크입니다.")).toBeVisible();
  await page.goto(`/projects/${home}`);
  await expect(page.getByRole("main").getByText("두유")).toBeVisible();
  await expect(page.getByRole("main").getByText("장보기")).toHaveCount(0);
});

test("끊긴 채 열어도 닫힌 하위 태스크가 상위의 수에 든다", async ({ page, network }) => {
  const { home, childId } = await seenEverywhere(page);
  await ask(page, "mutation", "tasks:updateStatus", { taskId: childId, status: "done" });
  await listed(page, '"status":"done"');
  await network.cutBackend();
  await page.goto(`/projects/${home}`);
  await expect(page.getByText("하위 태스크 1개 중 1개 닫힘")).toBeVisible();
});
