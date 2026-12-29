/** Emptying the 휴지통 deletes for good what the 사용자 was asked about, and nothing else (ADR-0060). */

import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { allSent } from "./device-cache.ts";
import { test } from "./fixtures.ts";
import { expectNoFaults } from "./layout.ts";
import { ask, body, noteId, onAnotherDevice, openNewNote, untilWritable, withTask, write } from "./notes.ts";
import { signIn } from "./sign-in.ts";

const trashList = (page: Page) => page.getByRole("list", { name: "휴지통" });
const row = (page: Page, name: string) => trashList(page).getByRole("listitem").filter({ hasText: name });
const emptyButton = (page: Page) => page.getByRole("button", { name: "휴지통 비우기" });
const question = (page: Page) => page.getByRole("alertdialog");
const yes = (page: Page) => question(page).getByRole("button", { name: "완전히 지우기" });
const isEmpty = (page: Page) => expect(page.getByText("휴지통이 비어 있습니다.")).toBeVisible();
const askOf = async (page: Page, name: string) => {
  await page.getByRole("button", { name: `${name} 메뉴` }).click();
  await page.getByRole("menuitem", { name: "완전히 지우기" }).click();
};

async function trashedNote(page: Page, title: string): Promise<string> {
  const id = (await ask(page, "mutation", "notes:create", { title })) as string;
  await ask(page, "mutation", "notes:trash", { noteId: id });
  return id;
}
async function trashedTask(page: Page, title: string): Promise<string> {
  const id = (await ask(page, "mutation", "tasks:create", { title })) as string;
  await ask(page, "mutation", "tasks:trash", { taskId: id });
  return id;
}
const titlesOf = async (page: Page) =>
  ((await ask(page, "query", "tasks:list", {})) as { title: string }[]).map(({ title }) => title);

// `network` first: it must be there before the browser opens the app.
test.beforeEach(async ({ network: _, page, user }) => await signIn(page, user));

test("노트 하나를 완전히 지우고, 나머지를 비운다. 그 태스크는 남는다", async ({ page }) => {
  const note = await trashedNote(page, "회의록");
  await ask(page, "mutation", "tasks:create", { title: "장보기", linkedNoteId: note });
  await trashedNote(page, "초안");
  await trashedNote(page, "메모");
  await page.goto("/notes/trash");
  await expect(trashList(page).getByRole("listitem")).toHaveCount(3);

  await askOf(page, "회의록");
  await expect(question(page)).toContainText("「회의록」 노트를 완전히 지울까요?");
  await expect(question(page)).toContainText("되돌릴 수 없습니다");
  await expect(question(page)).toContainText("태스크는 지워지지 않고");
  await expect(question(page).getByRole("button", { name: "취소" })).toBeFocused();
  // A key pressed too soon deletes nothing.
  await page.keyboard.press("Enter");
  await expect(question(page)).toHaveCount(0);
  await expect(row(page, "회의록")).toBeVisible();
  await expect(page.getByRole("button", { name: "회의록 메뉴" })).toBeFocused();

  await askOf(page, "회의록");
  await yes(page).click();
  await expect(row(page, "회의록")).toHaveCount(0);
  await expect(question(page)).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: "1개를 완전히 지웠습니다." })).toBeVisible();
  await expect(page.getByRole("heading", { name: "휴지통" })).toBeFocused();
  await expect(trashList(page).getByRole("listitem")).toHaveCount(2);

  await emptyButton(page).click();
  await expect(question(page)).toContainText("노트 2개를 완전히 지웁니다.");
  await yes(page).click();
  await isEmpty(page);
  await expect(emptyButton(page)).toHaveCount(0);
  expect(await titlesOf(page)).toEqual(["장보기"]);
  await page.goto(`/notes/${note}`);
  await expect(page.getByText("이 노트를 열 수 없습니다.", { exact: false })).toBeVisible();
  await expect(body(page)).toHaveCount(0);
});

test("묻는 사이에 복원한 것과 새로 들어온 것은 남는다", async ({ page }) => {
  const restored = await trashedTask(page, "복원할 일");
  const again = await trashedTask(page, "다시 넣을 일");
  await trashedTask(page, "지울 일");
  await page.goto("/tasks/trash");
  await expect(trashList(page).getByRole("listitem")).toHaveCount(3);
  await emptyButton(page).click();
  await expect(question(page)).toContainText("태스크 3개를 완전히 지웁니다.");

  await ask(page, "mutation", "tasks:restore", { taskId: restored });
  await ask(page, "mutation", "tasks:restore", { taskId: again });
  await ask(page, "mutation", "tasks:trash", { taskId: again });
  await trashedTask(page, "새로 넣은 일");
  // Behind an open question nothing has a role, so it is found by its text.
  await expect(page.getByText("새로 넣은 일")).toBeVisible();
  await expect(question(page)).toContainText("태스크 3개를 완전히 지웁니다.");
  await yes(page).click();

  await expect(page.getByText("1개를 완전히 지웠습니다. 2개는 그사이 바뀌어 지우지 않았습니다.")).toBeVisible();
  await expect(trashList(page).getByRole("listitem")).toHaveCount(2);
  await expect(row(page, "다시 넣을 일")).toBeVisible();
  await expect(row(page, "새로 넣은 일")).toBeVisible();
  expect(await titlesOf(page)).toEqual(["복원할 일"]);
});

test("다른 기기에 열린 노트가 지운 태스크를 되살리지 않는다", async ({ browser, page, user }) => {
  await openNewNote(page);
  await write(page, "[ ] 장보기");
  await expect(withTask(body(page))).toHaveCount(1);
  const id = (await withTask(body(page)).getAttribute("data-task-id"))!;
  await allSent(page);
  const other = await onAnotherDevice(browser, user, page);
  await expect(body(other)).toContainText("장보기");
  await ask(page, "mutation", "tasks:trash", { taskId: id });
  await expect(body(other).locator("li[data-task-deleted]")).toHaveCount(1);

  await page.goto("/tasks/trash");
  await askOf(page, "장보기");
  await yes(page).click();
  await isEmpty(page);

  await expect(body(other)).not.toContainText("장보기");
  // What would make a new one waits for typing to pause.
  await untilWritable(other);
  await body(other).getByRole("listitem").click();
  await other.keyboard.type("새 일");
  await expect.poll(() => titlesOf(page)).toEqual(["새 일"]);
});

test("끊긴 채 노트를 열어 둔 기기도 지운 태스크를 되살리지 않는다", async ({ browser, page, user, network }) => {
  await openNewNote(page);
  await write(page, "[ ] 장보기");
  await expect(withTask(body(page))).toHaveCount(1);
  const id = (await withTask(body(page)).getAttribute("data-task-id"))!;
  await allSent(page);
  const other = await onAnotherDevice(browser, user, page);
  await expect(body(other)).toContainText("장보기");
  await network.cutBackend();
  await expect(page.getByText("서버와 연결이 끊겼습니다.")).toBeVisible();

  await ask(other, "mutation", "tasks:trash", { taskId: id });
  await other.goto("/tasks/trash");
  await emptyButton(other).click();
  await yes(other).click();
  await isEmpty(other);

  await network.restoreBackend();
  await expect(body(page)).not.toContainText("장보기");
  await allSent(page);
  expect(await titlesOf(other)).toEqual([]);
});

test("끊긴 기기에서 쓴 글은 사본으로 남고, 복원은 지운 노트를 되살리지 않는다", async ({ browser, page, user, network }) => {
  await openNewNote(page);
  await page.getByLabel("노트 제목").fill("회의");
  await write(page, "처음");
  await allSent(page);
  const other = await onAnotherDevice(browser, user, page);
  const id = noteId(page);
  await trashedNote(other, "초안");
  await network.cutBackend();
  await write(page, ", 끊긴 동안의 글");
  await ask(other, "mutation", "notes:trash", { noteId: id });
  await other.goto("/notes/trash");
  await expect(trashList(other).getByRole("listitem")).toHaveCount(2);
  await emptyButton(other).click();
  await yes(other).click();
  await isEmpty(other);

  await network.restoreBackend();
  await expect(other.getByRole("link", { name: /회의.*충돌 사본/u })).toBeVisible();
  await allSent(page);
  const { notes } = (await ask(other, "query", "tree:get", {})) as { notes: { _id: string }[] };
  expect(notes.map(({ _id }) => _id)).not.toContain(id);
  await isEmpty(other);
});

test("연결이 없으면 까닭을 알리고 지우지 못한다. 묻는 중에 끊겨도 그렇다", async ({ page, network }) => {
  await trashedNote(page, "초안");
  await page.goto("/notes/trash");
  await emptyButton(page).click();
  await expect(yes(page)).toBeEnabled();

  await network.cutBackend();
  await expect(yes(page)).toBeDisabled();
  await expect(question(page)).toContainText("서버와 연결되면 지울 수 있습니다.");
  await question(page).getByRole("button", { name: "취소" }).click();
  await expect(emptyButton(page)).toBeDisabled();
  await expect(page.getByText("바로 완전히 지우는 것은 서버와 연결되면 할 수 있습니다.", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "초안 메뉴" }).click();
  await expect(page.getByRole("menuitem", { name: "완전히 지우기" })).toBeDisabled();
  await page.keyboard.press("Escape");

  await network.restoreBackend();
  await emptyButton(page).click();
  await yes(page).click();
  await isEmpty(page);
  expect(network.mutations.filter((sent) => sent === "trash:purge")).toHaveLength(1);
});

test("화면에 다 보이지 않을 만큼 많아도 세어 묻고, 화면을 떠나도 끝까지 지운다", async ({ page }) => {
  test.setTimeout(120_000);
  const parts = await Promise.all(
    Array.from({ length: 10 }, async (_, i) => {
      const projectId = await ask(page, "mutation", "projects:create", { name: `나눈 것 ${i}` });
      for (let j = 0; j < 30; j++) {
        await ask(page, "mutation", "tasks:create", { title: `할 일 ${i * 30 + j}`, projectId });
      }
      return projectId;
    }),
  );
  for (const projectId of parts) {
    await ask(page, "mutation", "projects:remove", { projectId, placement: { to: "trash" } });
  }
  await page.goto("/tasks/trash");
  await expect(trashList(page).getByRole("listitem")).toHaveCount(200);
  await emptyButton(page).click();
  await expect(question(page)).toContainText("태스크 300개를 완전히 지웁니다.");
  await yes(page).click();
  await expect(question(page)).toHaveCount(0);
  await page.goto("about:blank");

  await page.goto("/tasks/trash");
  await isEmpty(page);
});

test.describe("손가락으로", () => {
  test.use({ hasTouch: true, isMobile: true });

  test("복원 옆의 메뉴와 묻는 창이 44px 이상이고 옆으로 넘치지 않는다", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await trashedNote(page, "아주 긴 제목을 가진 노트라서 휴대폰에서는 두 줄로 접히는 노트");
    await trashedNote(page, "초안");
    await page.goto("/notes/trash");
    await expect(row(page, "초안")).toBeVisible();
    await expectNoFaults(page, "휴지통");
    await page.getByRole("button", { name: "초안 메뉴" }).tap();
    await page.getByRole("menuitem", { name: "완전히 지우기" }).tap();
    await expect(question(page)).toBeVisible();
    await expectNoFaults(page, "묻는 창");
    await yes(page).tap();
    await expect(row(page, "초안")).toHaveCount(0);
  });
});
