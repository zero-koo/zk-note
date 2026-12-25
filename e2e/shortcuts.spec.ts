/** The shortcuts that make a 태스크 and a 체크박스, and the window that lists them all (zk-note#84). */

import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { test } from "./fixtures.ts";
import { compose } from "./ime.ts";
import { ask, body, openNewNote, untilWritable, withTask } from "./notes.ts";
import { letPass } from "./pause.ts";
import { signIn } from "./sign-in.ts";

/** The app and the editor tell a Mac by this, so both sorts of keyboard are seen on any machine. */
const onPlatform = (page: Page, platform: "MacIntel" | "Win32") =>
  page.addInitScript((name) => Object.defineProperty(navigator, "platform", { get: () => name }), platform);

const tasks = (page: Page) => body(page).locator("li[data-checked]");
const plain = (page: Page) => body(page).locator("li[data-check]");
const titles = async (page: Page) =>
  ((await ask(page, "query", "tasks:list", {})) as { title: string }[]).map(({ title }) => title).sort();
const sure = (page: Page) => page.getByRole("alertdialog");

async function openNote(page: Page, user: Parameters<typeof signIn>[1], platform: "MacIntel" | "Win32" = "MacIntel") {
  await onPlatform(page, platform);
  await signIn(page, user);
  await openNewNote(page);
  await body(page).click();
}

for (const [platform, task, checkbox] of [
  ["MacIntel", "Control+t", "Control+c"],
  ["MacIntel", "Meta+Shift+Digit9", "Meta+Shift+Digit0"],
  ["Win32", "Control+Shift+Digit9", "Control+Shift+Digit0"],
] as const) {
  test(`${platform} 의 ${task} 와 ${checkbox} 가 쓰던 줄을 바꾸고 다시 누르면 본문이 된다`, async ({
    network: _,
    page,
    user,
  }) => {
    await openNote(page, user, platform);
    await page.keyboard.type("장보기");
    await page.keyboard.press(task);
    await expect(tasks(page)).toHaveText("장보기");
    // Pressed again at once, before the server has made the 태스크.
    await page.keyboard.press(task);
    await expect(tasks(page)).toHaveCount(0);
    await expect(body(page)).toHaveText("장보기");
    await expect(sure(page)).toHaveCount(0);
    await expect.poll(() => titles(page)).toEqual([]);

    await page.keyboard.press(checkbox);
    await expect(plain(page)).toHaveText("장보기");
    await page.keyboard.press(task);
    await expect(tasks(page)).toHaveText("장보기");
    await expect(plain(page)).toHaveCount(0);
    await expect(withTask(body(page))).toHaveCount(1);
    await page.keyboard.press(checkbox);
    await expect(plain(page)).toHaveText("장보기");
    await page.keyboard.press(checkbox);
    await expect(plain(page)).toHaveCount(0);
    // The cursor stayed where it was.
    await page.keyboard.type("!");
    await expect(body(page)).toHaveText("장보기!");
    await expect.poll(() => titles(page)).toEqual([]);
  });
}

test("빈 줄에서 누르면 바로 쓸 수 있고, 되돌리면 태스크도 사라진다", async ({ network: _, page, user }) => {
  await openNote(page, user);
  await page.keyboard.press("Control+t");
  await page.keyboard.type("우유");
  await expect(withTask(body(page))).toHaveText("우유");
  await expect.poll(() => titles(page)).toEqual(["우유"]);

  await page.keyboard.press("Enter");
  await page.keyboard.press("Control+c");
  await page.keyboard.type("컵");
  await expect(plain(page)).toHaveText("컵");
  await expect(tasks(page)).toHaveText("우유");

  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("빵");
  await page.keyboard.press("Control+t");
  await expect.poll(() => titles(page)).toEqual(["빵", "우유"]);
  await page.keyboard.press("Meta+z");
  await expect.poll(() => titles(page)).toEqual(["우유"]);
  await expect(tasks(page)).toHaveText(["우유"]);
  await page.keyboard.press("Meta+Shift+z");
  await expect.poll(() => titles(page)).toEqual(["빵", "우유"]);
});

test("여러 줄을 골라 한 번에 바꾸고 한 번에 되돌린다", async ({ network: _, page, user }) => {
  await openNote(page, user);
  await page.keyboard.type("하나\n둘\n셋");
  await page.keyboard.press("Meta+a");
  await page.keyboard.press("Control+t");
  await expect(tasks(page)).toHaveText(["하나", "둘", "셋"]);
  await expect(withTask(body(page))).toHaveCount(3);
  // Still picked, so the next press is for all of them.
  await page.keyboard.press("Control+c");
  await expect(plain(page)).toHaveText(["하나", "둘", "셋"]);
  await page.keyboard.press("Control+c");
  await expect(body(page).locator("li")).toHaveCount(0);
  for (const kind of [plain, tasks]) {
    await page.keyboard.press("Meta+z");
    await expect(kind(page)).toHaveText(["하나", "둘", "셋"]);
  }
  await expect.poll(() => titles(page)).toEqual(["둘", "셋", "하나"]);
});

test("내용이 든 태스크를 본문으로 되돌리면 전환처럼 묻는다", async ({ network: _, page, user }) => {
  await openNote(page, user);
  await page.keyboard.type("장보기");
  await page.keyboard.press("Control+t");
  await expect(withTask(body(page))).toHaveCount(1);
  const taskId = await withTask(body(page)).getAttribute("data-task-id");
  await ask(page, "mutation", "taskEvents:addComment", { taskId, body: "우유도" });
  await page.keyboard.press("Control+t");
  await expect(sure(page)).toContainText("본문으로 바꿀까요?");
  await expect(sure(page)).toContainText("댓글 1개");
  await page.getByRole("button", { name: "취소" }).click();
  await expect(tasks(page)).toHaveText("장보기");
  await expect(body(page)).toBeFocused();
  await page.keyboard.press("Control+t");
  await page.getByRole("button", { name: "바꾸기" }).click();
  await expect(tasks(page)).toHaveCount(0);
});

test("메뉴에 없는 제목 4~6 의 키를 태스크 줄에서 눌러도 태스크가 그대로다", async ({ network: _, page, user }) => {
  await openNote(page, user);
  await page.keyboard.type("[ ] 장보기");
  await expect(withTask(body(page))).toHaveCount(1);
  for (const level of [4, 5, 6]) {
    await page.keyboard.press(`Meta+Alt+${level}`);
  }
  // Comes after them, so what they did would be there by now.
  await page.keyboard.type(" 목록");
  await expect(withTask(body(page))).toHaveText("장보기 목록");
});

test("한글을 조합하는 중에 눌러도 글자를 잃지 않고 한 번만 바뀐다", async ({ network: _, page, user }) => {
  await openNote(page, user);
  await page.keyboard.type("장보");
  const ime = await page.context().newCDPSession(page);
  await compose(ime, "ㄱ");
  await compose(ime, "기");
  const at = Date.now() / 1000;
  const press = { type: "rawKeyDown", code: "KeyT", modifiers: 2, timestamp: at } as const;
  await ime.send("Input.dispatchKeyEvent", { ...press, key: "Process", windowsVirtualKeyCode: 229 });
  // Chrome on macOS sends the same press again once the syllable is in.
  await ime.send("Input.dispatchKeyEvent", { ...press, key: "ㅅ", windowsVirtualKeyCode: 84 });
  await expect(tasks(page)).toHaveText("장보기");
  await letPass(page, 300);
  await expect(tasks(page)).toHaveText("장보기");
  // The next press, with no syllable under way, comes as a letter of 한글.
  await ime.send("Input.dispatchKeyEvent", { ...press, timestamp: at + 1, key: "ㅅ", windowsVirtualKeyCode: 84 });
  await expect(tasks(page)).toHaveCount(0);
  await expect(body(page)).toHaveText("장보기");
});

test("태스크 상세에서도 되고, 연결이 없어도 새로 만든다", async ({ network, page, user }) => {
  await onPlatform(page, "MacIntel");
  await signIn(page, user);
  await page.goto(`/tasks/${await ask(page, "mutation", "tasks:create", { title: "장보기" })}`);
  const detail = page.getByLabel("장보기 상세");
  await untilWritable(page, detail);
  await detail.click();
  await page.keyboard.type("컵");
  await page.keyboard.press("Control+c");
  await expect(detail.locator("li[data-check]")).toHaveText("컵");
  await network.goOffline();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Control+t");
  await page.keyboard.type("우유");
  await expect(detail.locator("li[data-checked]")).toHaveText("우유");
  await network.goOnline();
  await expect.poll(() => titles(page)).toEqual(["우유", "장보기"]);
});

test("메뉴에 단축키가 보이고, 슬래시 메뉴를 연 채 눌러도 그 줄에 만들어진다", async ({ network: _, page, user }) => {
  await openNote(page, user);
  await page.keyboard.type("/");
  const option = page.getByRole("option", { name: "태스크", exact: false }).first();
  await expect(option).toContainText("[ ]");
  await expect(option).toContainText("⌃T");
  await expect(page.getByRole("option", { name: "체크박스" })).toContainText("⌃C");
  await page.keyboard.press("Control+t");
  await expect(page.getByRole("option")).toHaveCount(0);
  await page.keyboard.type("우유");
  await expect(tasks(page)).toHaveText("우유");

  await page.keyboard.press("Meta+/");
  await page.getByRole("menuitem", { name: "전환" }).click();
  await expect(page.getByRole("menuitemradio", { name: "태스크", exact: true })).toContainText("⌃T");
  await expect(page.getByRole("menuitemradio", { name: "체크박스", exact: true })).toContainText("⌃C");
});

test("전환 메뉴에 적힌 키는 어느 줄에서든 메뉴처럼 바꾼다", async ({ network: _, page, user }) => {
  await openNote(page, user);
  for (const start of ["", "( ) "]) {
    for (const [key, selector] of [
      ["Meta+Alt+Digit1", "h1"],
      ["Meta+Alt+Digit2", "h2"],
      ["Meta+Alt+Digit3", "h3"],
      ["Meta+Shift+Digit8", "ul:not([data-type]) > li:not([data-check])"],
      ["Meta+Shift+Digit7", "ol > li:not([data-check])"],
      ["Meta+Shift+KeyB", "blockquote"],
      ["Meta+Alt+KeyC", "pre"],
    ]) {
      await page.keyboard.type(`${start}글`);
      await page.keyboard.press(key);
      await expect(body(page).locator(selector)).toHaveText("글");
      await page.keyboard.press("Meta+Alt+Digit0");
      await expect(body(page).locator(":scope > p").first()).toHaveText("글");
      await page.keyboard.press("Backspace");
    }
  }
  await page.keyboard.type("[ ] 장보기");
  await expect.poll(() => titles(page)).toEqual(["장보기"]);
  await page.keyboard.press("Meta+Shift+Digit8");
  await expect(body(page).locator("ul:not([data-type]) > li")).toHaveText("장보기");
  await expect.poll(() => titles(page)).toEqual([]);
});

test("표의 칸에서도 만들고, 태스크는 잃지 않는다", async ({ network: _, page, user }) => {
  await openNote(page, user);
  await page.keyboard.type("/표");
  await expect(page.getByRole("option").first()).toBeVisible();
  await page.keyboard.press("Enter");
  const cell = body(page).locator("th").first();
  // The slash menu names these keys here too.
  await page.keyboard.type("/체크");
  await expect(page.getByRole("option", { name: "체크박스" })).toBeVisible();
  await page.keyboard.press("Control+KeyC");
  await page.keyboard.type("컵");
  await expect(cell.locator("li[data-check]")).toHaveText("컵");
  await page.keyboard.press("Control+KeyC");
  await expect(cell.locator(":scope > p")).toHaveText("컵");
  await page.keyboard.press("Meta+Alt+Digit1");
  await expect(cell.locator("h1")).toHaveText("컵");
  await page.keyboard.press("Meta+Alt+Digit1");
  await page.keyboard.press("Meta+Shift+Digit9");
  await expect.poll(() => titles(page)).toEqual(["컵"]);
  await expect(withTask(cell)).toHaveCount(1);
  await page.keyboard.press("Control+KeyT");
  await page.keyboard.press("Control+KeyC");
  await page.keyboard.type("!");
  await expect(withTask(cell)).toHaveText("컵!");
});

test("여러 줄에 걸쳐 고른 글은 바꾼 뒤에도 그대로 골라져 있다", async ({ network: _, page, user }) => {
  await openNote(page, user);
  await page.keyboard.type("하나 둘");
  await page.keyboard.press("Enter");
  await page.keyboard.type("셋 넷");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Shift+ArrowUp");
  const picked = () => page.evaluate(() => getSelection()!.toString().replace(/\s+/gu, " ").trim());
  const before = await picked();
  expect(before).toMatch(/^.*둘 셋$/u);
  for (const [key, selector] of [
    ["Control+KeyC", "li[data-check]"],
    ["Meta+Shift+Digit8", "li:not([data-check])"],
    ["Meta+Alt+Digit0", ":scope > p"],
  ]) {
    await page.keyboard.press(key);
    await expect(body(page).locator(selector).first()).toHaveText("하나 둘");
    expect(await picked()).toBe(before);
  }
});

test("모든 단축키를 ⌘K 와 설정에서 연다", async ({ network, page, user }) => {
  await openNote(page, user);
  await page.keyboard.type("쓰던 글");
  const list = page.getByRole("dialog", { name: "단축키" });
  await page.keyboard.press("Meta+k");
  await page.keyboard.type("단축키");
  await expect(page.getByRole("option", { name: "단축키 보기" })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(list).toBeVisible();
  await expect(list.getByRole("region", { name: "블록의 종류" })).toContainText("태스크⌃T⌘⇧9");
  await expect(list.getByRole("region", { name: "블록의 종류" })).toContainText("체크박스⌃C⌘⇧0");
  // Longer than the window, it scrolls to its end.
  await list.getByRole("group", { name: "단축키 목록" }).hover();
  await page.mouse.wheel(0, 5000);
  await expect(list.getByRole("region").last()).toBeInViewport({ ratio: 1 });
  // Who may not chat hears nothing of it.
  await expect(list.getByRole("region", { name: "대화" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(list).toHaveCount(0);
  await expect(body(page)).toBeFocused();
  await page.keyboard.type("!");
  await expect(body(page)).toHaveText("쓰던 글!");

  // It needs no server.
  await network.goOffline();
  await page.keyboard.press("Meta+k");
  await page.keyboard.type("단축키");
  await page.keyboard.press("Enter");
  await expect(list).toBeVisible();
  await page.keyboard.press("Escape");
  await network.goOnline();

  await page.goto("/settings");
  await page.getByRole("button", { name: "단축키 보기" }).click();
  await expect(list).toBeVisible();
  await list.getByRole("button", { name: "닫기" }).click();
  await expect(list).toHaveCount(0);
});
