/**
 * Out of the server's reach, a 태스크 goes by the newest title this device has
 * of it, whichever screen that came with and whichever is opened first
 * (zk-note#134).
 */

import type { Page } from "@playwright/test";
import { untilKept } from "./device-cache";
import { expect, test } from "./fixtures";
import type { Network } from "./network";
import { ask, body, openNewNote, untilWritable, withTask } from "./notes";
import { signIn } from "./sign-in";

/** Leaves the server's reach with a 태스크 whose own page and 노트 were last open before 「장보기」 became 「장보기 목록」. */
async function renamedSinceSeen(page: Page, network: Network): Promise<{ note: string; task: string }> {
  await openNewNote(page);
  await body(page).click();
  await page.keyboard.type("[ ] 장보기");
  const taskId = (await withTask(body(page)).getAttribute("data-task-id"))!;
  await untilKept(page, "tasks:lookup", "장보기");
  await expect(page.getByText("저장됨", { exact: true })).toBeVisible();
  const [note, task] = [page.url(), `/tasks/${taskId}`];
  await page.goto(task);
  await untilKept(page, "tasks:get", "장보기");

  await page.goto("/tasks");
  await expect(page.getByRole("main").getByText("장보기")).toBeVisible();
  await ask(page, "mutation", "tasks:update", { taskId, title: "장보기 목록" });
  await untilKept(page, "tasks:list", "장보기 목록");
  await network.cutBackend();
  return { note, task };
}

// `network` first: it must be there before the browser opens the app.
test.beforeEach(({ network: _, page, user }) => signIn(page, user));

test("끊긴 채 태스크 화면과 노트를 차례로 열어도 가장 새 제목이 보인다", async ({ page, network }) => {
  const { note, task } = await renamedSinceSeen(page, network);
  await page.goto(task);
  await expect(page.getByLabel("태스크 제목")).toHaveValue("장보기 목록");
  await page.goto(note);
  await expect(body(page)).toHaveText("장보기 목록");
});

test("끊긴 채 가장 새 제목에 이어 쓰면 묻지 않고 저장된다", async ({ page, network }) => {
  const { note, task } = await renamedSinceSeen(page, network);
  await page.goto(note);
  await untilWritable(page);
  await body(page).getByRole("listitem").getByText("장보기").click();
  await page.keyboard.press("End");
  await page.keyboard.type(", 우유");
  await network.restoreBackend();
  const title = async () =>
    ((await ask(page, "query", "tasks:get", { taskId: task.split("/").at(-1) })) as { task: { title: string } }).task.title;
  await expect.poll(title).toBe("장보기 목록, 우유");
  await expect(page.getByRole("button", { name: /^확인할 것/ })).toHaveCount(0);
});
