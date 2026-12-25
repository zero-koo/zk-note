/** A 노트 goes to the 휴지통 and comes back whole, and nothing written to it on the way is lost (ADR-0029). */

import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { test } from "./fixtures.ts";
import { ask, body, noteId, onAnotherDevice, openNewNote, write } from "./notes.ts";
import { signIn } from "./sign-in.ts";

const title = (page: Page) => page.getByLabel("노트 제목");
const saved = (page: Page) => expect(page.getByRole("status").filter({ hasText: "저장됨" })).toBeVisible();
const tree = (page: Page) => page.getByRole("list", { name: "노트 목록" });
const notice = (page: Page, kind = "노트") => page.getByText(`휴지통에 있는 ${kind}입니다. 30일 뒤 완전히 지워집니다.`);
const trashList = (page: Page) => page.getByRole("list", { name: "휴지통" });

/** Opens a new 노트 called `name` that says `text`. */
async function begin(page: Page, name: string, text: string): Promise<void> {
  await openNewNote(page);
  await title(page).fill(name);
  await write(page, text);
  await saved(page);
  await expect(tree(page).getByRole("link", { name })).toBeVisible();
}

async function trashOpenNote(page: Page): Promise<void> {
  await page.getByRole("button", { name: "노트 메뉴" }).click();
  await page.getByRole("menuitem", { name: "휴지통으로 옮기기" }).click();
}

// `network` first: it must be there before the browser opens the app.
test.beforeEach(({ network: _, page, user }) => signIn(page, user));

test("사이드바에서 보내면 링크가 깨지고 태스크는 남으며, 복원하면 모두 돌아온다", async ({ page }) => {
  await begin(page, "회의록", "안건");
  await page.keyboard.press("Enter");
  await page.keyboard.type("[ ] 장보기");
  await expect(body(page).locator("li[data-task-id]")).toHaveCount(1);
  await saved(page);
  const url = page.url();
  await begin(page, "모음", "");
  await body(page).click();
  await page.keyboard.type("[[회의");
  await expect(page.getByRole("option", { name: "회의록" })).toBeVisible();
  await page.keyboard.press("Enter");
  const link = body(page).locator(".wiki-link");
  await expect(link).toHaveAttribute("data-link-state", "linked");
  await saved(page);

  const row = tree(page).getByRole("listitem").filter({ hasText: "회의록" });
  await row.hover();
  await row.getByRole("button", { name: "회의록 메뉴" }).click();
  await page.getByRole("menuitem", { name: "휴지통으로 옮기기" }).click();
  await expect(row).toHaveCount(0);
  await expect(link).toHaveAttribute("data-link-state", "broken");

  await page.goto("/tasks");
  const task = page.getByRole("listitem").filter({ has: page.getByRole("checkbox", { name: "장보기" }) });
  await expect(task).toContainText("노트 없음");
  await page.goto("/notes/trash");
  await trashList(page).getByRole("button", { name: "회의록 복원" }).click();
  await expect(page.getByText("휴지통이 비어 있습니다.")).toBeVisible();

  await tree(page).getByRole("link", { name: "모음" }).click();
  await expect(link).toHaveAttribute("data-link-state", "linked");
  await link.click();
  await expect(page).toHaveURL(url);
  await expect(body(page)).toContainText("안건");
  await expect(body(page).locator("li[data-task-id]")).toContainText("장보기");
});

test("쓰자마자 키보드로 보내도 글이 함께 가고, 그 자리에서 복원해 이어 쓴다", async ({ browser, page, user }) => {
  await begin(page, "초안", "처음");
  const other = await onAnotherDevice(browser, user, page);
  await expect(body(other)).toHaveText("처음");
  await write(page, ", 방금");
  await page.getByRole("button", { name: "노트 메뉴" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem", { name: "휴지통으로 옮기기" })).toBeVisible();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");

  for (const device of [page, other]) {
    await expect(notice(device)).toBeVisible();
    await expect(body(device)).toHaveText("처음, 방금");
    await expect(body(device)).toHaveAttribute("contenteditable", "false");
    await expect(tree(device).getByRole("link")).toHaveCount(0);
  }
  await page.getByRole("button", { name: "복원" }).click();
  await expect(notice(page)).toHaveCount(0);
  await write(page, ", 다시");
  await saved(page);
  await expect(body(other)).toHaveText("처음, 방금, 다시");
  await expect(tree(page).getByRole("link")).toHaveCount(1);
});

test("휴대폰 너비에서 노트 메뉴로 보내고 휴지통에서 복원한다", async ({ page }) => {
  await begin(page, "초안", "글");
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto("/notes");
  const menu = page.getByRole("button", { name: "초안 메뉴" });
  await expect(menu).toHaveCSS("opacity", "1");
  await menu.click();
  await page.getByRole("menuitem", { name: "휴지통으로 옮기기" }).click();
  await expect(menu).toHaveCount(0);
  await page.getByRole("link", { name: /^휴지통/u }).click();
  await trashList(page).getByRole("link", { name: "초안" }).click();
  await expect(notice(page)).toBeVisible();
  await page.getByRole("button", { name: "복원" }).click();
  await expect(notice(page)).toHaveCount(0);
  await expect(body(page)).toHaveText("글");
});

test("사이드바 메뉴의 이름 변경은 메뉴가 닫힌 뒤에도 입력을 받는다", async ({ page }) => {
  await begin(page, "초안", "글");
  const row = tree(page).getByRole("listitem").filter({ hasText: "초안" });
  await row.hover();
  await row.getByRole("button", { name: "초안 메뉴" }).click();
  await page.getByRole("menuitem", { name: "이름 변경" }).click();
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "새 이름" })).toBeFocused();
  await page.keyboard.type("완성본");
  await page.keyboard.press("Enter");
  await expect(tree(page).getByRole("link", { name: "완성본" })).toBeVisible();
});

test("오늘의 데일리 노트를 보내도 그날의 노트는 하나다", async ({ page }) => {
  await page.goto("/daily");
  await expect(page).toHaveURL(/\/notes\/(?!local-)./u);
  const url = page.url();
  await write(page, "오늘 한 일");
  await saved(page);
  await trashOpenNote(page);
  await expect(notice(page, "데일리 노트")).toBeVisible();

  await page.goto("/daily");
  await expect(page).toHaveURL(url);
  await expect(notice(page, "데일리 노트")).toBeVisible();
  await page.goto("/calendar");
  await page.getByRole("button", { name: /데일리 노트 만들기/u }).click();
  await expect(page).toHaveURL(url);
  await page.getByRole("button", { name: "복원" }).click();
  await expect(notice(page, "데일리 노트")).toHaveCount(0);
  await expect(body(page)).toHaveText("오늘 한 일");
  await expect.poll(() => ask(page, "query", "dailyNotes:list", {})).toHaveLength(1);
});

test("끊긴 기기에서 쓴 글은 그 사이 휴지통에 간 노트의 사본으로 남는다", async ({ browser, page, user, network }) => {
  await begin(page, "회의", "처음");
  const other = await onAnotherDevice(browser, user, page);
  await expect(body(other)).toHaveText("처음");
  await network.cutBackend();
  await write(page, ", 끊긴 동안의 글");
  await trashOpenNote(other);
  await expect(notice(other)).toBeVisible();

  await network.restoreBackend();
  await expect(page.getByText("다른 곳에서 지운 노트에 쓴 글이 있습니다")).toBeVisible();
  await expect(body(page)).toHaveText("처음");
  await page.getByRole("button", { name: "복원" }).click();
  await expect(notice(other)).toHaveCount(0);
  await expect(body(other)).toHaveText("처음");
  await other.getByRole("link", { name: "회의 (충돌 사본)" }).click();
  await expect(body(other)).toHaveText("처음, 끊긴 동안의 글");
});

test("끊긴 기기에서 바꾼 제목은 휴지통에 갔다 온 뒤에도 묻고, 이어 쓴 제목도 올라간다", async ({
  browser,
  page,
  user,
  network,
}) => {
  await begin(page, "회의", "글");
  const other = await onAnotherDevice(browser, user, page);
  await expect(title(other)).toHaveValue("회의");
  await network.cutBackend();
  await title(page).fill("내 회의");
  await title(other).fill("다른 회의");
  await expect(tree(other).getByRole("link", { name: "다른 회의" })).toBeVisible();
  await trashOpenNote(other);
  await expect(notice(other)).toBeVisible();

  await network.restoreBackend();
  await expect(notice(page)).toBeVisible();
  await page.getByRole("button", { name: "복원" }).click();
  await expect(notice(page)).toHaveCount(0);
  await title(page).fill("내 새 회의");
  await page.getByRole("button", { name: "내 제목으로 바꾸기" }).click();
  await expect(title(other)).toHaveValue("내 새 회의");
});

test("연결이 없어도 보내고 복원한다", async ({ page, network }) => {
  await begin(page, "지운 것", "글");
  await trashOpenNote(page);
  await expect(notice(page)).toBeVisible();
  const url = page.url();
  await begin(page, "남은 것", "글");
  expect(noteId(page)).not.toBe(url.split("/").at(-1));
  await network.cutBackend();
  await expect(page.getByText("서버와 연결이 끊겼습니다.")).toBeVisible();

  await trashOpenNote(page);
  await expect(notice(page)).toBeVisible();
  await page
    .getByRole("link", { name: /^휴지통/u })
    .first()
    .click();
  await expect(trashList(page).getByRole("link")).toHaveText(["남은 것", "지운 것"]);
  await trashList(page).getByRole("button", { name: "지운 것 복원" }).click();
  await expect(trashList(page).getByRole("link")).toHaveText(["남은 것"]);
  await expect(tree(page).getByRole("link", { name: "지운 것" })).toBeVisible();
});
