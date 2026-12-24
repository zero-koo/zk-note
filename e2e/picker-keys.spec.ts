/** A picker takes what is typed from the moment it is on screen, however late the next frame comes (focus-on-open.ts). */

import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { withoutFrames } from "./frames";
import { compose } from "./ime";
import { ask, body, openNewNote } from "./notes";
import { signIn } from "./sign-in";

test.beforeEach(async ({ page, user }) => {
  await signIn(page, user);
  await openNewNote(page);
});

/** Types the syllable 한 the way a Hangul keyboard does, with the frames coming back in the middle of it. */
async function typeHangul(page: Page, open: () => Promise<void>): Promise<void> {
  const ime = await page.context().newCDPSession(page);
  await withoutFrames(page, async () => {
    await open();
    for (const text of ["ㅎ", "하"]) await compose(ime, text);
  });
  await compose(ime, "한");
  await ime.send("Input.insertText", { text: "한" });
}

const openTaskPicker = async (page: Page) => {
  await page.keyboard.press("Enter");
  await expect(page.getByRole("combobox", { name: "태스크 넣기" })).toBeVisible();
};

test("「태스크 넣기」 창은 열리자마자 친 글자를 검색 칸에 받는다", async ({ page }) => {
  await body(page).click();
  await page.keyboard.type("/태스크");
  await expect(page.getByRole("listbox", { name: "블록 삽입" })).toBeVisible();
  await withoutFrames(page, async () => {
    await openTaskPicker(page);
    await page.keyboard.type("abc");
  });
  await expect(page.getByRole("combobox", { name: "태스크 넣기" })).toHaveValue("abc");
  await expect(body(page)).toHaveText("");
  await page.keyboard.press("Enter");
  await expect(body(page).locator("li[data-task-id]")).toHaveText("abc");
});

test("「태스크 넣기」 창은 열리자마자 조합한 한글을 깨뜨리지 않는다", async ({ page }) => {
  await body(page).click();
  await page.keyboard.type("/태스크");
  await expect(page.getByRole("listbox", { name: "블록 삽입" })).toBeVisible();
  await typeHangul(page, () => openTaskPicker(page));
  await expect(page.getByRole("combobox", { name: "태스크 넣기" })).toHaveValue("한");
  await expect(body(page)).toHaveText("");
});

for (const [button, label] of [
  ["프로젝트 바꾸기", "프로젝트 고르기"],
  ["상위 고르기", "상위 고르기"],
  ["선행 작업 추가", "선행 작업 추가"],
]) {
  test(`태스크 화면의 「${label}」 창은 열리자마자 친 글자를 검색 칸에 받는다`, async ({ page }) => {
    const taskId = await ask(page, "mutation", "tasks:create", { title: "장보기" });
    await page.goto(`/tasks/${taskId}`);
    const input = page.getByRole("combobox", { name: label });
    const open = async () => {
      await page.keyboard.press("Enter");
      await expect(input).toBeVisible();
    };
    await page.getByRole("button", { name: button }).focus();
    await withoutFrames(page, async () => {
      await open();
      await page.keyboard.type("abc");
    });
    await expect(input).toHaveValue("abc");
    await page.keyboard.press("Escape");
    await expect(input).toHaveCount(0);
    await expect(page.getByRole("button", { name: button })).toBeFocused();
    await typeHangul(page, open);
    await expect(input).toHaveValue("한");
  });
}

test("메뉴에서 연 「중복 원본 고르기」 창도 열리자마자 친 글자를 받는다", async ({ page }) => {
  const taskId = await ask(page, "mutation", "tasks:create", { title: "장보기" });
  await page.goto(`/tasks/${taskId}`);
  await page.getByRole("button", { name: "상태 바꾸기" }).click();
  await page.getByRole("menuitem", { name: "중복으로 닫기…" }).focus();
  const input = page.getByRole("combobox", { name: "중복 원본 고르기" });
  await withoutFrames(page, async () => {
    await page.keyboard.press("Enter");
    await expect(input).toBeVisible();
    await page.keyboard.type("abc");
  });
  await expect(input).toHaveValue("abc");
});
