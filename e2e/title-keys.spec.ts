/** Moving between a 노트's title and its body with the keyboard, where lines wrap and an IME composes for real. */

import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { allSent, forgetKept, untilKept } from "./device-cache.ts";
import { test } from "./fixtures.ts";
import { compose } from "./ime.ts";
import { body, openNewNote, untilWritable, withTask, write } from "./notes.ts";
import { signIn } from "./sign-in.ts";

const title = (page: Page) => page.getByLabel("노트 제목");

test("제목에서 Enter 와 ↓ 로 본문 맨 앞에, 본문 맨 윗줄에서 ↑ 로 제목에 간다", async ({ page, user }) => {
  await signIn(page, user);
  await openNewNote(page);
  await title(page).fill("장보기");
  await page.keyboard.press("Enter");
  await expect(body(page)).toBeFocused();
  // Long enough to wrap onto a second line of the same block.
  await page.keyboard.type("가나다라 ".repeat(40));
  const lines = await body(page)
    .locator("p")
    .first()
    .evaluate((p) => {
      const text = document.createRange();
      text.selectNodeContents(p);
      return new Set([...text.getClientRects()].map((rect) => rect.top)).size;
    });
  expect(lines).toBeGreaterThan(2);
  for (let i = 1; i < lines; i++) {
    await page.keyboard.press("ArrowUp");
    await expect(body(page)).toBeFocused();
  }
  await page.keyboard.press("ArrowUp");
  await expect(title(page)).toBeFocused();
  await page.keyboard.type(" 목록");
  await expect(title(page)).toHaveValue("장보기 목록");

  await page.keyboard.press("ArrowDown");
  await page.keyboard.type("맨앞 ");
  await expect(body(page)).toHaveText(/^맨앞 가나다라/u);
});

test("한글을 조합하는 중의 Enter 는 글자만 확정한다", async ({ page, user }) => {
  await signIn(page, user);
  await openNewNote(page);
  await title(page).fill("");
  const ime = await page.context().newCDPSession(page);
  for (const text of ["ㅎ", "하", "한"]) {
    await compose(ime, text);
  }
  await page.keyboard.press("Enter");
  await expect(title(page)).toBeFocused();
  await ime.send("Input.insertText", { text: "한" });
  await expect(title(page)).toHaveValue("한");

  await page.keyboard.press("Enter");
  await expect(body(page)).toBeFocused();
  await expect(body(page)).toHaveText("");
  await expect(title(page)).toHaveValue("한");
  await expect(page.getByText("저장됨")).toBeVisible();
  await page.reload();
  await expect(title(page)).toHaveValue("한");
  await expect(body(page)).toHaveText("");
});

test("오늘의 데일리 노트에서도 오간다", async ({ page, user }) => {
  await signIn(page, user);
  await title(page).click();
  await page.keyboard.press("ArrowDown");
  await expect(body(page)).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(title(page)).toBeFocused();
});

test("연결 없이 켜진 노트에서도 오가고, 아직 잠겨 있을 때 눌러도 오류가 없다", async ({ page, user, network }) => {
  await signIn(page, user);
  await openNewNote(page);
  await title(page).fill("보던 노트");
  await page.keyboard.press("Enter");
  await page.keyboard.type("보던 글");
  await untilKept(page, "notes:get", "보던 노트");
  await untilKept(page, "notes:getBody", "보던 글");

  const errors: Error[] = [];
  page.on("pageerror", (error) => errors.push(error));
  await network.cutBackend();
  await page.reload();
  await expect(body(page)).toHaveAttribute("contenteditable", "false");
  await title(page).click();
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowDown");
  await body(page).click();
  await page.keyboard.press("ArrowUp");
  await expect(body(page)).toHaveText("보던 글");

  await expect(body(page)).toHaveAttribute("contenteditable", "true");
  await title(page).click();
  await page.keyboard.press("Enter");
  await expect(body(page)).toBeFocused();
  expect(errors).toEqual([]);
});

test.describe("답이 오기 전이라 아직 잠긴 노트", () => {
  test.beforeEach(async ({ page, user, network }) => {
    await signIn(page, user);
    await openNewNote(page);
    await title(page).fill("보던 노트");
    await write(page, "보던 글");
    await untilKept(page, "notes:get", "보던 노트");
    await untilKept(page, "notes:getBody", "보던 글");
    network.holdAnswersOnceAsked("notes:getBody");
    await page.reload();
    await expect(body(page)).toHaveText("보던 글");
    await expect.poll(() => network.isHoldingAnswers).toBe(true);
    await title(page).click();
  });

  for (const key of ["ArrowDown", "Enter"]) {
    test(`제목에서 누른 ${key} 는 풀리면 본문 맨 앞으로 간다`, async ({ page, network }) => {
      await page.keyboard.press(key);
      await expect(body(page)).toHaveAttribute("contenteditable", "false");
      network.releaseAnswers();
      await expect(body(page)).toBeFocused();
      await page.keyboard.type("맨앞 ");
      await expect(body(page)).toHaveText("맨앞 보던 글");
    });
  }

  test("누른 뒤 제목을 다시 클릭했으면 본문으로 가지 않는다", async ({ page, network }) => {
    await page.keyboard.press("ArrowDown");
    await title(page).click();
    await expect(body(page)).toHaveAttribute("contenteditable", "false");
    network.releaseAnswers();
    await untilWritable(page);
    await expect(title(page)).toBeFocused();
  });

  test("누른 뒤 제목을 떠났다 돌아왔으면 본문으로 가지 않는다", async ({ page, network }) => {
    await page.keyboard.press("ArrowDown");
    await title(page).blur();
    await title(page).focus();
    await expect(body(page)).toHaveAttribute("contenteditable", "false");
    network.releaseAnswers();
    await untilWritable(page);
    await expect(title(page)).toBeFocused();
  });
});

test("태스크를 아직 받지 못해 본문이 보이지 않을 때 누른 ↓ 도 본문으로 간다", async ({ page, user, network }) => {
  await signIn(page, user);
  await openNewNote(page);
  await title(page).fill("장보기");
  await write(page, "[ ] 우유");
  await expect(withTask(body(page))).toHaveCount(1);
  await allSent(page);
  await forgetKept(page);
  network.holdAnswersOnceAsked("tasks:lookup");
  await page.reload();
  await expect(title(page)).toHaveValue("장보기");
  await expect.poll(() => network.isHoldingAnswers).toBe(true);
  await title(page).click();
  await page.keyboard.press("ArrowDown");
  network.releaseAnswers();
  await expect(body(page)).toBeFocused();
  await page.keyboard.type("귀리 ");
  await expect(body(page)).toContainText("귀리 우유");
});

test("본문이 구분선으로 시작해도 이어 쓴 글이 구분선을 지우지 않는다", async ({ page, user }) => {
  await signIn(page, user);
  await openNewNote(page);
  await body(page).click();
  await page.keyboard.type("---");
  await expect(body(page).locator("hr")).toHaveCount(1);
  await title(page).click();
  await page.keyboard.press("Enter");
  await page.keyboard.type("앞글");
  await expect(body(page).locator("hr")).toHaveCount(1);
  await expect(body(page).locator("p").first()).toHaveText("앞글");
  await expect(body(page).locator(":scope > *").first()).toHaveText("앞글");
});
