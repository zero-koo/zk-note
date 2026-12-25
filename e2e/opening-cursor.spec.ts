/** Where the cursor is when a 노트 opens, so that writing goes on without a click (zk-note#43). */

import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { untilKept } from "./device-cache.ts";
import { test } from "./fixtures.ts";
import { compose } from "./ime.ts";
import { ask, body, makeNote, noteId, openNewNote, untilWritable, write } from "./notes.ts";
import { signIn } from "./sign-in.ts";
import { toNotes } from "./tabs.ts";

const title = (page: Page) => page.getByLabel("노트 제목");
const saved = (page: Page) => expect(page.getByRole("status").filter({ hasText: "저장됨" })).toBeVisible();
const inTree = (page: Page, name: string) =>
  page.getByRole("list", { name: "노트 목록" }).getByRole("link", { name, exact: true });
const today = (page: Page) => page.getByRole("link", { name: "오늘", exact: true });
/** How far down the 노트 is scrolled. */
const scrolled = (page: Page) =>
  body(page).evaluate((el) => {
    let top = 0;
    for (let at: Element | null = el; at; at = at.parentElement) {
      top += at.scrollTop;
    }
    return top;
  });

/** Makes a 노트 called `name` that says `text`, and goes to today's. */
async function leaveNote(page: Page, name: string, text: string): Promise<void> {
  await openNewNote(page);
  await title(page).fill(name);
  await write(page, text);
  await saved(page);
  await expect(inTree(page, name)).toBeVisible();
  await today(page).click();
  await expect(title(page)).not.toHaveValue(name);
  await untilWritable(page);
}

/** A decision not to place the cursor leaves nothing to wait for but the unlocking it follows. */
async function expectNoCursor(page: Page): Promise<void> {
  await untilWritable(page);
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await expect(title(page)).not.toBeFocused();
  await expect(body(page)).not.toBeFocused();
}

test("새 노트를 만들면 바로 제목을, 한글로도 쓴다", async ({ page, user }) => {
  await signIn(page, user);
  await openNewNote(page);
  await expect(title(page)).toBeFocused();
  const ime = await page.context().newCDPSession(page);
  for (const text of ["ㅎ", "하", "한"]) {
    await compose(ime, text);
  }
  await ime.send("Input.insertText", { text: "한" });
  await page.keyboard.type(" 일");
  await expect(title(page)).toHaveValue("한 일");
  await expect(inTree(page, "한 일")).toBeVisible();
});

test("긴 노트를 열면 맨 위가 보이고, 치면 본문 끝에 써지며 화면이 따라간다", async ({ page, user }) => {
  await signIn(page, user);
  await openNewNote(page);
  await title(page).fill("긴 노트");
  await page.keyboard.press("Enter");
  for (let i = 1; i <= 60; i++) {
    await page.keyboard.insertText(`${i}번째 줄`);
    await page.keyboard.press("Enter");
  }
  await page.keyboard.insertText("끝");
  await saved(page);
  const note = noteId(page);
  const before = await ask(page, "query", "notes:get", { noteId: note });
  const bodyBefore = await ask(page, "query", "notes:getBody", { noteId: note });
  await today(page).click();
  await expect(title(page)).not.toHaveValue("긴 노트");

  await inTree(page, "긴 노트").click();
  await expect(title(page)).toHaveValue("긴 노트");
  await expect(body(page)).toBeFocused();
  expect(await scrolled(page)).toBe(0);
  await page.goto(`/notes/${note}`);
  await expect(body(page)).toBeFocused();
  expect(await scrolled(page)).toBe(0);
  // Another 노트's save goes out after any this one would have made.
  await openNewNote(page);
  await page.keyboard.type("다른 노트");
  await saved(page);
  await expect(inTree(page, "다른 노트")).toBeVisible();
  expect(await ask(page, "query", "notes:get", { noteId: note })).toEqual(before);
  expect(await ask(page, "query", "notes:getBody", { noteId: note })).toEqual(bodyBefore);
  await inTree(page, "긴 노트").click();
  await expect(body(page)).toBeFocused();

  await page.keyboard.type("에 이어서");
  await expect(body(page).locator("p").last()).toHaveText("끝에 이어서");
  await expect(body(page).locator("p").last()).toBeInViewport();
});

test("데일리 노트를 열면 본문 끝에 이어 쓴다", async ({ page, user }) => {
  await signIn(page, user);
  await expect(body(page)).toBeFocused();
  await page.keyboard.type("아침");
  await saved(page);
  await openNewNote(page);
  await today(page).click();
  await expect(body(page)).toHaveText("아침");
  await expect(body(page)).toBeFocused();
  await page.keyboard.type(" 회의");
  await expect(body(page)).toHaveText("아침 회의");
});

test("검색으로 노트를 열면 본문 끝에, 태스크의 줄로 열면 두지 않는다", async ({ page, user }) => {
  await signIn(page, user);
  await leaveNote(page, "장보기", "[ ] 두부");
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByPlaceholder("노트·태스크·태그 검색").fill("장보기");
  await page.getByRole("option", { name: "장보기" }).click();
  await expect(title(page)).toHaveValue("장보기");
  await expect(body(page)).toBeFocused();

  await today(page).click();
  await expect(title(page)).not.toHaveValue("장보기");
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByPlaceholder("노트·태스크·태그 검색").fill("두부");
  await page.getByRole("option", { name: "두부" }).last().click();
  await expect(page).toHaveURL(/#task-/u);
  await expect(title(page)).toHaveValue("장보기");
  await expectNoCursor(page);
});

test("뒤로, 앞으로 가서 돌아온 노트에는 두지 않는다", async ({ page, user }) => {
  await signIn(page, user);
  await leaveNote(page, "보던 노트", "보던 글");
  await inTree(page, "보던 노트").click();
  await expect(body(page)).toHaveText("보던 글");
  await expect(body(page)).toBeFocused();
  await page.goBack();
  await expect(title(page)).not.toHaveValue("보던 노트");
  await expectNoCursor(page);
  await page.goForward();
  await expect(title(page)).toHaveValue("보던 노트");
  await expectNoCursor(page);
  await page.goto("about:blank");
  await page.goBack();
  await expect(title(page)).toHaveValue("보던 노트");
  await expectNoCursor(page);
  await today(page).click();
  await expect(title(page)).not.toHaveValue("보던 노트");
  await expect(body(page)).toBeFocused();
});

test("만든 노트를 서버의 답이 오기 전에 떠났다가 뒤로 돌아오면 두지 않는다", async ({ network, page, user }) => {
  await signIn(page, user);
  await leaveNote(page, "보던 노트", "보던 글");
  network.holdAnswers();
  await makeNote(page);
  await expect(page).toHaveURL(/\/notes\/local-/u);
  await inTree(page, "보던 노트").click();
  await expect(title(page)).toHaveValue("보던 노트");
  network.releaseAnswers();
  await expect(page.locator('a[href^="/notes/local-"]')).toHaveCount(0);

  await page.goBack();
  await expect(page).toHaveURL(/\/notes\/(?!local-)/u);
  await expect(title(page)).toHaveValue("제목 없음");
  await expectNoCursor(page);
});

test("노트가 풀리기 전에 다른 칸을 쓰거나 창을 열면 그대로 둔다", async ({ page, user, network }) => {
  await signIn(page, user);
  await leaveNote(page, "보던 노트", "보던 글");
  await inTree(page, "보던 노트").click();
  await untilKept(page, "notes:getBody", "보던 글");

  await network.cutBackend();
  await page.reload();
  await expect(body(page)).toHaveAttribute("contenteditable", "false");
  await page.keyboard.press("ControlOrMeta+k");
  const search = page.getByPlaceholder("노트·태스크·태그 검색");
  await expect(search).toBeFocused();
  await page.keyboard.type("찾는 말");
  await untilWritable(page);
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("찾는 말");

  await page.reload();
  await expect(body(page)).toHaveAttribute("contenteditable", "false");
  await page.getByRole("button", { name: "노트 메뉴", exact: true }).click();
  await expect(page.getByRole("menu")).toBeVisible();
  await untilWritable(page);
  await expect(page.getByRole("menu")).toBeVisible();
  await expect(body(page)).not.toBeFocused();
});

test("노트가 풀리기 전에 키보드로 고른 버튼은 포커스를 잃지 않고, 키보드로 연 노트에는 전처럼 둔다", async ({
  page,
  user,
  network,
}) => {
  await signIn(page, user);
  await leaveNote(page, "보던 노트", "보던 글");
  // Closing, the search gives the focus back to the control it was opened from.
  await today(page).focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByPlaceholder("노트·태스크·태그 검색").fill("보던 노트");
  await expect(page.getByRole("option", { name: "보던 노트" })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(title(page)).toHaveValue("보던 노트");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(body(page)).toBeFocused();
  await today(page).click();
  await expect(title(page)).not.toHaveValue("보던 노트");
  await inTree(page, "보던 노트").focus();
  await page.keyboard.press("Enter");
  await expect(title(page)).toHaveValue("보던 노트");
  await expect(body(page)).toBeFocused();
  await untilKept(page, "notes:getBody", "보던 글");

  await network.cutBackend();
  await page.reload();
  await expect(body(page)).toHaveAttribute("contenteditable", "false");
  const fold = page.getByRole("button", { name: "태그", exact: true });
  const isChosen = () => fold.evaluate((button) => button === document.activeElement);
  while (!(await isChosen())) {
    await page.keyboard.press("Tab");
  }
  await expect(body(page)).toHaveAttribute("contenteditable", "false");
  await untilWritable(page);
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await expect(fold).toBeFocused();
  await page.keyboard.press("Space");
  await expect(fold).toHaveAttribute("aria-expanded", "false");
});

test("연결 없이 연 노트에는 풀린 뒤에 둔다", async ({ page, user, network }) => {
  await signIn(page, user);
  await leaveNote(page, "보던 노트", "보던 글");
  await inTree(page, "보던 노트").click();
  await untilKept(page, "notes:getBody", "보던 글");

  await network.cutBackend();
  await page.reload();
  await expect(body(page)).toHaveAttribute("contenteditable", "false");
  await expect(body(page)).not.toBeFocused();
  await expect(body(page)).toBeFocused();
  await page.keyboard.type(", 이어 쓴 글");
  await expect(body(page)).toHaveText("보던 글, 이어 쓴 글");
});

test("휴지통의 노트에는 두지 않는다", async ({ page, user }) => {
  await signIn(page, user);
  await openNewNote(page);
  await write(page, "지울 글");
  await saved(page);
  await page.getByRole("button", { name: "노트 메뉴", exact: true }).click();
  await page.getByRole("menuitem", { name: "휴지통으로 옮기기" }).click();
  await expect(page.getByText("휴지통에 있는 노트입니다")).toBeVisible();
  await page.reload();
  await expect(page.getByText("휴지통에 있는 노트입니다")).toBeVisible();
  await expect(body(page)).toHaveAttribute("contenteditable", "false");
  await expect(title(page)).not.toBeFocused();
  await expect(body(page)).not.toBeFocused();
});

test.describe("터치 기기", () => {
  test.use({ hasTouch: true, isMobile: true });

  for (const [device, width] of [
    ["휴대폰", 390],
    ["태블릿", 1024],
  ] as const) {
    test(`${device}에서는 새로 만든 노트에만 둔다`, async ({ page, user }) => {
      const showTree = async () => {
        if (device === "휴대폰") {
          await toNotes(page);
        }
      };
      await signIn(page, user);
      await page.setViewportSize({ width, height: 844 });
      expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);
      await expectNoCursor(page);

      await showTree();
      await page.getByRole("button", { name: "새 노트", exact: true }).tap();
      await expect(title(page)).toHaveValue("제목 없음");
      await expect(title(page)).toBeFocused();
      await page.keyboard.type("장보기");
      await saved(page);

      await showTree();
      await page.getByRole("link", { name: "오늘의 데일리 노트 열기" }).tap();
      await expect(title(page)).not.toHaveValue("장보기");
      await expectNoCursor(page);
      await showTree();
      await inTree(page, "장보기").tap();
      await expect(title(page)).toHaveValue("장보기");
      await expectNoCursor(page);
    });
  }

  test("캘린더에서 만든 데일리 노트에도 두고, 다시 열 때는 두지 않는다", async ({ page, user }) => {
    await signIn(page, user);
    const day = new Date().getDate() === 15 ? "16" : "15";
    for (const [card, expectCursor] of [
      ["데일리 노트 만들기", (opened: Page) => expect(body(opened)).toBeFocused()],
      ["데일리 노트", expectNoCursor],
    ] as const) {
      await page.goto("/calendar");
      await page.locator(`[data-date$="-${day}"]`).first().tap();
      await page.getByRole("button", { name: card, exact: true }).tap();
      await expect(page).toHaveURL(/\/notes\//u);
      await expectCursor(page);
    }
  });
});
