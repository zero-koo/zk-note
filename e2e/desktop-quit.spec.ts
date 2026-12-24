/** The desktop app has what was typed last on disk before it quits (ADR-0026, zk-note#88). */

import { Desktop } from "./desktop";
import { expect, test as base } from "./fixtures";
import { ask, body, openNewNote, untilWritable, write } from "./notes";
import { signIn } from "./sign-in";

const test = base.extend<{ desktop: Desktop }>({
  desktop: async ({ context }, use) => use(await Desktop.of(context)),
});

// `network` and `desktop` first: they must be there before the browser opens the app.
test.beforeEach(({ network: _, desktop: __, page, user }) => signIn(page, user));

test("칸을 벗어나지 않고 친 태스크 제목이 끈 뒤에도 남는다", async ({ context, desktop, network, page }) => {
  const taskId = (await ask(page, "mutation", "tasks:create", { title: "장보기" })) as string;
  await page.goto(`/tasks/${taskId}`);
  await untilWritable(page, page.getByLabel(/ 상세$/));
  await network.cutBackend();
  const title = page.getByLabel("태스크 제목");
  await title.fill("장보기 목록");
  await desktop.quit(page);
  expect(desktop.drafts.join()).toContain("장보기 목록");

  await network.restoreBackend();
  const reopened = await context.newPage();
  await reopened.goto(`/tasks/${taskId}`);
  await expect(reopened.getByLabel("태스크 제목")).toHaveValue("장보기 목록");
});

test("체크박스에 친 글이 쓰기를 멈추기 전에 꺼도 남는다", async ({ desktop, network, page }) => {
  await openNewNote(page);
  await write(page, "[ ] 장보기");
  await expect(page.getByRole("status").filter({ hasText: "저장됨" })).toBeVisible();
  await network.cutBackend();
  await body(page).pressSequentially(", 우유");
  await desktop.quit(page);
  expect(desktop.drafts.join()).toContain("장보기, 우유");
});
