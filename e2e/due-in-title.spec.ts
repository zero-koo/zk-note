/** A day typed in the title of a new 태스크 is its 기한 (zk-note#165). */

import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { addDays } from "../convex/taskRepeat.ts";
import { localDate } from "../src/lib/local-date.ts";
import { OPENED_EVENT } from "../src/lib/platform/tauri-capture.ts";
import { Desktop } from "./desktop.ts";
import { test } from "./fixtures.ts";
import { compose } from "./ime.ts";
import { ask } from "./notes.ts";
import { signIn } from "./sign-in.ts";

const line = (page: Page) => page.getByRole("textbox", { name: "새 태스크" });
const chip = (page: Page) => page.getByRole("button", { name: /기한으로 쓰지 않기$/u });
const made = async (page: Page) =>
  ((await ask(page, "query", "tasks:list", {})) as { title: string; dueDate?: string }[]).map(({ title, dueDate }) => [
    title,
    dueDate,
  ]);
const tomorrow = () => addDays(localDate(new Date()), 1);

test("한글을 조합하는 중에 날짜 말이 알아보여도 글자가 깨지지 않고, Enter 로 하나만 만들어진다", async ({ page, user }) => {
  await signIn(page, user);
  await page.goto("/tasks");
  await expect(line(page)).toBeEnabled();
  await line(page).pressSequentially("회의 내");
  const ime = await page.context().newCDPSession(page);
  for (const text of ["ㅇ", "이", "일"]) {
    await compose(ime, text);
  }
  await expect(chip(page)).toBeVisible();
  await expect(line(page)).toHaveValue("회의 내일");

  // The Enter that ends the syllable, then the plain one Chrome sends after it on macOS.
  const enter = { key: "Enter", code: "Enter" };
  await ime.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...enter, windowsVirtualKeyCode: 229 });
  await ime.send("Input.insertText", { text: "일" });
  await expect(line(page)).toHaveValue("회의 내일");
  await line(page).press("Enter");
  await expect(line(page)).toHaveValue("");
  await expect.poll(() => made(page)).toEqual([["회의", tomorrow()]]);
});

test("알아본 말을 눌러 취소하면 다른 화면에 다녀와도 글자 그대로 제목이 된다", async ({ page, user }) => {
  await signIn(page, user);
  await page.goto("/tasks");
  await line(page).fill("월요일 회의록 정리");
  await chip(page).click();
  await expect(chip(page)).toHaveCount(0);
  await expect(line(page)).toBeFocused();
  await page.getByRole("link", { name: "캘린더", exact: true }).first().click();
  await expect(page).toHaveURL(/calendar/u);
  await page.goBack();
  await expect(line(page)).toHaveValue("월요일 회의록 정리");
  await expect(chip(page)).toHaveCount(0);
  await line(page).press("Enter");
  await expect.poll(() => made(page)).toEqual([["월요일 회의록 정리", undefined]]);
});

test("끊긴 채 만들어도 기한이 잡히고, 이어지면 서버에 닿는다", async ({ network, page, user }) => {
  await signIn(page, user);
  await page.goto("/tasks");
  await expect(line(page)).toBeEnabled();
  await network.goOffline();
  await line(page).fill("내일 장보기");
  await line(page).press("Enter");
  await expect(page.getByRole("list", { name: /이번 주|나중/u })).toContainText("장보기");
  await network.goOnline();
  await expect.poll(() => made(page)).toEqual([["장보기", tomorrow()]]);
});

test("빠른 캡처는 태스크로 넣을 때만 첫 줄의 날짜 말을 기한으로 삼는다", async ({ context, page, user }) => {
  const desktop = await Desktop.of(context, { isMac: true });
  await signIn(page, user);
  const window = await context.newPage();
  await window.goto("/capture");
  const field = window.getByLabel("적을 글");
  await expect(field).toBeFocused();
  await field.fill("내일 장보기\n모레 먹을 빵");
  await expect(chip(window)).toHaveCount(0);
  await field.press("Tab");
  await expect(chip(window)).toContainText("내일");
  await field.press("Enter");
  await expect(field).toHaveValue("");
  await expect.poll(() => made(page)).toEqual([["장보기", tomorrow()]]);

  await field.fill("오늘 할 일 정리");
  await chip(window).click();
  await expect(field).toBeFocused();
  await expect.poll(() => desktop.unsavedCapture?.asTyped).toEqual(["오늘"]);
  // The window is there anew, as after a restart.
  await window.close();
  const again = await context.newPage();
  await again.goto("/capture");
  await expect(again.getByLabel("적을 글")).toHaveValue("오늘 할 일 정리");
  await expect(chip(again)).toHaveCount(0);
  await again.getByLabel("적을 글").press("Enter");
  await expect
    .poll(async () => (await made(page)).sort())
    .toEqual([
      ["오늘 할 일 정리", undefined],
      ["장보기", tomorrow()],
    ]);
});

test("빠른 캡처를 밤새 두었다 열면 날짜 말이 연 날부터 세어진다", async ({ context }) => {
  const desktop = await Desktop.of(context, { isMac: true });
  const window = await context.newPage();
  await window.clock.setSystemTime(new Date("2026-12-30T23:00:00+09:00"));
  await window.goto("/capture");
  const field = window.getByLabel("적을 글");
  await field.press("Tab");
  await field.fill("내일 장보기");
  await expect(chip(window)).toContainText("12.31");
  await window.clock.setSystemTime(new Date("2026-12-31T09:00:00+09:00"));
  await desktop.emit(OPENED_EVENT);
  await expect(chip(window)).toContainText("2027.1.1");
});
