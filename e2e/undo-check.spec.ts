/** Undoing a tick in a 노트 brings back the status its 태스크 had (zk-note#159). */

import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { drafts } from "./device-cache.ts";
import { test } from "./fixtures.ts";
import { ask, body, openNewNote, withTask, write } from "./notes.ts";
import { letPass } from "./pause.ts";
import { signIn } from "./sign-in.ts";

const checkbox = (page: Page) => body(page).getByRole("checkbox");
const undo = (page: Page) => page.keyboard.press("ControlOrMeta+z");
const redo = (page: Page) => page.keyboard.press("ControlOrMeta+Shift+z");

/** Writes a 태스크 in a new 노트 and gives it `status`. Returns what tells its status on the server. */
async function makeTask(page: Page, status: string): Promise<() => Promise<string>> {
  await openNewNote(page);
  await write(page, "[ ] 장보기");
  await expect(withTask(body(page))).toHaveCount(1);
  const taskId = await withTask(body(page)).getAttribute("data-task-id");
  await ask(page, "mutation", "tasks:updateStatus", { taskId, status });
  await expect(body(page).locator(`li[data-status="${status}"]`)).toHaveCount(status === "todo" ? 0 : 1);
  return serverStatus(page);
}

/** Tells the status the server holds of the 태스크 in the 노트. */
async function serverStatus(page: Page): Promise<() => Promise<string>> {
  const taskId = await withTask(body(page)).getAttribute("data-task-id");
  return async () => {
    const answer = await ask(page, "query", "tasks:lookup", { taskIds: [taskId] });
    return (answer as { task: { status: string } }[])[0].task.status;
  };
}

test.beforeEach(({ network: _, page, user }) => signIn(page, user));

for (const [status, name] of [
  ["draft", "초안"],
  ["todo", "할 일"],
  ["in_progress", "진행 중"],
  ["in_review", "리뷰 중"],
]) {
  test(`${name}인 태스크를 체크했다 되돌리면 ${name}으로 돌아가고, 다시 실행하면 완료된다`, async ({ page }) => {
    const statusOf = await makeTask(page, status);
    await checkbox(page).click();
    await expect.poll(statusOf).toBe("done");

    await undo(page);
    await expect(checkbox(page)).not.toBeChecked();
    await expect.poll(statusOf).toBe(status);

    await redo(page);
    await expect(checkbox(page)).toBeChecked();
    await expect.poll(statusOf).toBe("done");

    await undo(page);
    await expect.poll(statusOf).toBe(status);
  });
}

test("손으로 체크를 풀면 할 일이 되고, 되돌리면 하나씩 거꾸로 돌아간다", async ({ page }) => {
  const statusOf = await makeTask(page, "in_progress");
  await checkbox(page).click();
  await expect.poll(statusOf).toBe("done");
  // Ticks right after one another are undone as one.
  await letPass(page, 600);
  await checkbox(page).click();
  await expect.poll(statusOf).toBe("todo");

  await undo(page);
  await expect.poll(statusOf).toBe("done");
  await undo(page);
  await expect.poll(statusOf).toBe("in_progress");
});

test("안 하기로 한 태스크의 체크를 풀었다 되돌리면 안 하기로 한 것으로 돌아간다", async ({ page }) => {
  const statusOf = await makeTask(page, "canceled");
  await checkbox(page).click();
  await expect.poll(statusOf).toBe("todo");
  await undo(page);
  await expect.poll(statusOf).toBe("canceled");
});

test("되돌리자마자 다시 체크했다 되돌려도 체크하기 전의 상태다", async ({ page }) => {
  const statusOf = await makeTask(page, "in_progress");
  await checkbox(page).click();
  await expect.poll(statusOf).toBe("done");
  await undo(page);
  await checkbox(page).click();
  await undo(page);
  await expect.poll(statusOf).toBe("in_progress");
});

test("끊긴 채 만들어 체크한 태스크도, 연결되어 서버에 생긴 뒤에 되돌리면 진행 중이다", async ({ page, network }) => {
  await openNewNote(page);
  await network.cutBackend();
  await write(page, "[ ] 장보기");
  await expect(body(page).locator('li[data-task-id^="local-"]')).toHaveCount(1);
  await page.keyboard.press("ControlOrMeta+Shift+Enter");
  await expect(body(page).locator('li[data-status="in_progress"]')).toHaveCount(1);
  await checkbox(page).click();
  await expect.poll(async () => (await drafts(page)).map(({ value }) => String(value)).join("")).toContain("done");
  await network.restoreBackend();
  await expect(withTask(body(page))).toHaveCount(1);
  await undo(page);
  await expect(body(page).locator('li[data-status="in_progress"]')).toHaveCount(1);
  await expect.poll(await serverStatus(page)).toBe("in_progress");
});

test("끊긴 채 체크했다 되돌려도 연결되면 체크하기 전의 상태다", async ({ page, network }) => {
  const statusOf = await makeTask(page, "in_progress");
  await network.cutBackend();
  await checkbox(page).click();
  await expect.poll(async () => (await drafts(page)).map(({ value }) => String(value)).join("")).toContain('"to":"done"');
  await undo(page);
  await expect(body(page).locator('li[data-status="in_progress"]')).toHaveCount(1);
  await network.restoreBackend();
  await expect.poll(statusOf).toBe("in_progress");
});
