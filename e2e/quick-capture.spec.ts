/** 빠른 캡처: what is written over another app is in today's 노트 or a 태스크, whatever the app is doing (ADR-0045, zk-note#143). */

import type { BrowserContext, Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { OPENED_EVENT } from "../src/lib/platform/tauri-capture.ts";
import { Desktop } from "./desktop.ts";
import { untilKept } from "./device-cache.ts";
import { test as base } from "./fixtures.ts";
import { compose } from "./ime.ts";
import { ask, body, onAnotherDevice, openNewNote, untilNoteKept, untilWritable, write } from "./notes.ts";
import { letPass } from "./pause.ts";
import { loginButton, logOut, signIn } from "./sign-in.ts";

const test = base.extend<{ desktop: Desktop }>({
  desktop: async ({ context }, use) => use(await Desktop.of(context, { isMac: true })),
});

const field = (page: Page) => page.getByLabel("적을 글");
const saved = (page: Page) => expect(page.getByRole("status").filter({ hasText: "저장됨" })).toBeVisible();
const lines = (page: Page) => body(page).locator("p");
const notesCalled = async (page: Page) =>
  ((await ask(page, "query", "notes:list", {})) as { title: string }[]).map(({ title }) => title);

/** The page of the 빠른 캡처 window, as it is while the app runs. */
async function captureWindow(context: BrowserContext): Promise<Page> {
  const window = await context.newPage();
  await window.goto("/capture");
  await expect(field(window)).toBeFocused();
  return window;
}

async function capture(window: Page, text: string): Promise<void> {
  await field(window).fill(text);
  await field(window).press("Enter");
  await expect(field(window)).toHaveValue("");
}

// `network` and `desktop` first: they must be there before the browser opens the app.
test.describe("로그인한 앱에서", () => {
  test.beforeEach(({ network: _, desktop: __, page, user }) => signIn(page, user));

  test("적은 것이 열려 있지 않은 오늘 노트의 끝에 차례로 들어간다", async ({ context, desktop, page }) => {
    await write(page, "아침 회의");
    await saved(page);
    await page.getByRole("link", { name: "캘린더", exact: true }).click();
    await expect(body(page)).toHaveCount(0);
    const window = await captureWindow(context);
    await capture(window, "우유");
    await capture(window, "빵\n달걀");
    await expect.poll(() => desktop.captures).toEqual([]);
    expect(desktop.captureCloses).toBe(2);

    await page.getByRole("link", { name: "오늘", exact: true }).click();
    await expect(lines(page)).toHaveText(["아침 회의", "우유", "빵", "달걀"]);
    await saved(page);
    expect((await notesCalled(page)).filter((title) => title.includes("충돌"))).toEqual([]);
  });

  test("태스크로 고르면 첫 줄이 제목인 태스크가 되고, 고른 곳을 다음에도 쓴다", async ({ context, desktop, page }) => {
    let window = await captureWindow(context);
    await expect(window.getByRole("button", { name: "오늘 노트" })).toHaveAttribute("aria-pressed", "true");
    await field(window).press("Tab");
    await capture(window, "장보기\n우유와 빵");
    await expect.poll(() => desktop.captures).toEqual([]);
    await page.getByRole("link", { name: /^태스크/u }).click();
    await page
      .getByRole("link", { name: /장보기/u })
      .first()
      .click();
    await expect(page.getByLabel("태스크 제목")).toHaveValue("장보기");
    await expect(page.getByLabel(/ 상세$/u)).toHaveText("우유와 빵");

    await window.close();
    window = await captureWindow(context);
    await expect(window.getByRole("button", { name: "태스크" })).toHaveAttribute("aria-pressed", "true");
  });

  test("오늘 노트에 쓰는 중에 적어도 양쪽 글이 모두 남고 충돌 사본이 없다", async ({
    browser,
    context,
    desktop,
    network,
    page,
    user,
  }) => {
    await write(page, "쓰던 글");
    await saved(page);
    network.holdAnswers();
    await page.keyboard.type(", 이어서");
    const window = await captureWindow(context);
    await capture(window, "우유");
    await expect(lines(page).nth(1)).toHaveText("우유");
    // The cursor is where it was, and undo takes back only what was typed here.
    await page.bringToFront();
    await page.keyboard.type(" 더");
    await expect(lines(page).first()).toHaveText("쓰던 글, 이어서 더");
    network.releaseAnswers();
    await saved(page);
    await expect.poll(() => desktop.captures).toEqual([]);

    const other = await onAnotherDevice(browser, user, page);
    await expect(lines(other)).toHaveText(["쓰던 글, 이어서 더", "우유"]);
    expect((await notesCalled(page)).filter((title) => title.includes("충돌"))).toEqual([]);
    await other.context().close();
  });

  test("되돌리기는 적어 넣은 글을 지우지 않는다", async ({ context, page }) => {
    await write(page, "쓰던 글");
    await capture(await captureWindow(context), "우유");
    await expect(lines(page).nth(1)).toHaveText("우유");
    await page.bringToFront();
    await page.keyboard.press("Meta+z");
    await expect(lines(page).first()).toHaveText("");
    await expect(body(page)).toContainText("우유");
  });

  test("본 창에서 한글을 조합하는 동안에는 기다렸다가 들어간다", async ({ context, page }) => {
    await write(page, "오늘 ");
    const ime = await context.newCDPSession(page);
    await compose(ime, "할");
    await capture(await captureWindow(context), "우유");
    // Nothing is to happen until the syllable is done.
    await letPass(page, 500);
    await expect(body(page)).not.toContainText("우유");
    await ime.send("Input.insertText", { text: "할" });
    await expect(lines(page)).toHaveText(["오늘 할", "우유"]);
  });

  test("한글을 조합하는 중의 Enter 는 저장하지 않고, 다음 Enter 가 글자를 다 저장한다", async ({
    context,
    desktop,
    page,
  }) => {
    const window = await captureWindow(context);
    const ime = await context.newCDPSession(window);
    await field(window).pressSequentially("바나나 우");
    await compose(ime, "유");
    const enter = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 229 };
    await ime.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...enter });
    await ime.send("Input.insertText", { text: "유" });
    await ime.send("Input.dispatchKeyEvent", { type: "keyUp", ...enter });
    await expect(field(window)).toHaveValue("바나나 우유");
    expect(desktop.captureCloses).toBe(0);

    await letPass(window, 100);
    await field(window).press("Enter");
    await expect(field(window)).toHaveValue("");
    await expect(body(page)).toContainText("바나나 우유");
  });

  test("서버에 닿지 않아도 오늘 노트에 보이고, 연결되면 서버에 닿는다", async ({
    browser,
    context,
    desktop,
    network,
    page,
    user,
  }) => {
    await write(page, "아침 회의");
    await saved(page);
    await untilNoteKept(page, "아침 회의");
    await untilKept(page, "dailyNotes:list", "_id");
    await untilKept(page, "notes:trashed", "[]");
    await network.cutBackend();
    await page.reload();
    await untilWritable(page);
    const window = await captureWindow(context);
    await capture(window, "우유");
    await expect(body(page)).toContainText("우유");
    await expect.poll(() => desktop.captures).toEqual([]);
    expect(desktop.drafts.join()).toContain("우유");

    await network.restoreBackend();
    await saved(page);
    const other = await onAnotherDevice(browser, user, page);
    await expect(lines(other)).toHaveText(["아침 회의", "우유"]);
    await other.context().close();
  });

  test("로그아웃한 채 적은 글은 다시 로그인하면 들어간다", async ({ context, desktop, page, user }) => {
    await logOut(page);
    await expect(loginButton(page)).toBeVisible();
    await capture(await captureWindow(context), "우유");
    expect(desktop.captures).toHaveLength(1);
    await signIn(page, user);
    await expect(body(page)).toContainText("우유");
    await expect.poll(() => desktop.captures).toEqual([]);
  });

  test("다른 사용자가 로그인하면 앞 사용자가 적은 글이 보이지 않는다", async ({ context, desktop, page }) => {
    await logOut(page);
    const window = await captureWindow(context);
    await capture(window, "앨리스의 우유");
    await field(window).fill("앨리스가 쓰다 만 글");
    await signIn(page, { id: crypto.randomUUID(), name: "밥" });
    await untilWritable(page);
    await expect(body(page)).not.toContainText("우유");
    await expect(field(window)).toHaveValue("");
    expect(desktop.captures).toHaveLength(1);
  });

  test("오늘 노트가 휴지통에 있으면 알리고, 복원하면 들어간다", async ({ context, desktop, page }) => {
    const [{ _id: noteId }] = (await ask(page, "query", "dailyNotes:list", {})) as { _id: string }[];
    await openNewNote(page);
    await ask(page, "mutation", "notes:trash", { noteId });
    await expect.poll(async () => ask(page, "query", "dailyNotes:list", {})).toEqual([]);
    await expect(page.locator(`a[href$="${noteId}"]`)).toHaveCount(0);
    await capture(await captureWindow(context), "우유");
    const notice = page.getByText("그날의 노트가 휴지통에 있어 빠른 캡처 1개를 이 기기에 두었습니다.");
    await expect(notice).toBeVisible();
    expect(desktop.captures).toHaveLength(1);
    await page.getByRole("link", { name: "노트 열기", exact: true }).click();
    await page.getByRole("button", { name: "복원" }).click();
    await expect(notice).toHaveCount(0);
    await expect(body(page)).toContainText("우유");
    await expect.poll(() => desktop.captures).toEqual([]);
  });

  test("설정에서 단축키를 바꾸고 끄며, 이미 쓰이는 단축키면 알리고 전의 것을 지킨다", async ({ desktop, page }) => {
    desktop.takenShortcuts.set("Ctrl-Alt-Space", "system").set("Ctrl-Alt-KeyT", "otherApp");
    await page.goto("/settings");
    const settings = page.getByRole("region", { name: "빠른 캡처" });
    const press = async (keys: string) => {
      await settings.getByRole("button", { name: /바꾸기|정하기/u }).click();
      await expect(settings.getByRole("button", { name: "새 단축키를 누르세요" })).toBeFocused();
      await page.keyboard.press(keys);
    };
    await expect(settings.getByText("⌃⌥N")).toBeVisible();
    await press("Control+Alt+Space");
    await expect(settings.getByRole("alert")).toHaveText("⌃⌥Space: macOS 가 쓰는 단축키입니다.");
    await press("Control+Alt+KeyT");
    await expect(settings.getByRole("alert")).toHaveText("⌃⌥T: 다른 앱이 쓰는 단축키입니다.");
    await press("Control+KeyT");
    await expect(settings.getByRole("alert")).toHaveText("⌃T: ZK-Note 안에서 「태스크」 에 쓰는 단축키입니다.");
    await press("Meta+KeyC");
    await expect(settings.getByRole("alert")).toContainText("다른 앱의 단축키를 막습니다");
    expect(desktop.captureShortcut).toBe("Ctrl-Alt-KeyN");
    await press("Escape");
    await expect(settings.getByText("⌃⌥N")).toBeVisible();

    await press("Control+Alt+KeyM");
    await expect(settings.getByText("⌃⌥M")).toBeVisible();
    await expect(settings.getByRole("alert")).toHaveCount(0);
    expect(desktop.captureShortcut).toBe("Ctrl-Alt-KeyM");
    await settings.getByRole("button", { name: "끄기" }).click();
    await expect(settings.getByText("꺼짐")).toBeVisible();
    expect(desktop.captureShortcut).toBeNull();
  });
});

test("Esc 로 닫으면 쓰던 글이 남고, 저장하지 못하면 알리고 글을 지킨다", async ({ context, desktop }) => {
  let window = await captureWindow(context);
  await field(window).fill("우유");
  await field(window).press("Escape");
  await expect.poll(() => desktop.captureCloses).toBe(1);
  expect(desktop.captures).toEqual([]);
  await window.close();

  window = await captureWindow(context);
  await expect(field(window)).toHaveValue("우유");
  await window.getByRole("button", { name: "오늘 노트" }).focus();
  await desktop.emit(OPENED_EVENT);
  await expect(field(window)).toBeFocused();
  desktop.refusesCapture = true;
  await field(window).press("Enter");
  await expect(window.getByRole("alert")).toContainText("저장하지 못했습니다");
  await expect(field(window)).toHaveValue("우유");
  desktop.refusesCapture = false;
  await field(window).press("Enter");
  await expect(field(window)).toHaveValue("");
  expect(desktop.captures).toHaveLength(1);
});

test.describe("쓰다 만 글을 아직 읽는 중에", () => {
  const target = (window: Page, name: string) => window.getByRole("button", { name });
  const expectTask = (window: Page) => expect(target(window, "태스크")).toHaveAttribute("aria-pressed", "true");

  async function leaveUnsaved(context: BrowserContext, desktop: Desktop): Promise<void> {
    const window = await captureWindow(context);
    await field(window).fill("어제 쓰다 만 글");
    await expect.poll(() => desktop.unsavedCapture?.text).toBe("어제 쓰다 만 글");
    await window.close();
  }

  test("친 글과 고른 곳이 읽은 뒤에도 남는다", async ({ context, desktop }) => {
    const arrive = desktop.slowUnsaved();
    const window = await captureWindow(context);
    await field(window).press("Tab");
    await window.keyboard.type("우유");
    arrive();
    await expect.poll(() => desktop.unsavedCapture).toEqual({ text: "우유", to: "task", asTyped: [] });
    await expectTask(window);
    await expect(field(window)).toHaveValue("우유");
    await window.keyboard.type("와 빵");
    await expect(field(window)).toHaveValue("우유와 빵");
  });

  test("쓰다 만 글은 친 글의 앞에 남고, 읽기 전에 닫아도 디스크에서 지워지지 않는다", async ({ context, desktop }) => {
    await leaveUnsaved(context, desktop);
    const arrive = desktop.slowUnsaved();
    const window = await captureWindow(context);
    await field(window).press("Tab");
    await window.keyboard.type("우유");
    await field(window).press("Escape");
    await expect.poll(() => desktop.captureCloses).toBe(1);
    expect(desktop.unsavedCapture?.text).toBe("어제 쓰다 만 글");
    arrive();
    await expect(field(window)).toHaveValue("어제 쓰다 만 글\n\n우유");
    await expectTask(window);
    await expect.poll(() => desktop.unsavedCapture?.text).toBe("어제 쓰다 만 글\n\n우유");
  });

  test("한글을 조합하고 있으면 다 친 뒤에 쓰다 만 글을 앞에 붙인다", async ({ context, desktop }) => {
    await leaveUnsaved(context, desktop);
    const arrive = desktop.slowUnsaved();
    const window = await captureWindow(context);
    const ime = await context.newCDPSession(window);
    await compose(ime, "우");
    arrive();
    // Nothing is to happen until the syllable is done.
    await letPass(window, 300);
    await expect(field(window)).toHaveValue("우");
    await compose(ime, "웅");
    await ime.send("Input.insertText", { text: "우유" });
    await expect(field(window)).toHaveValue("어제 쓰다 만 글\n\n우유");
  });

  test("누른 Enter 는 읽은 뒤에 저장하고, 쓰다 만 글이 있으면 저장하지 않고 보인다", async ({ context, desktop }) => {
    let arrive = desktop.slowUnsaved();
    let window = await captureWindow(context);
    await field(window).press("Tab");
    await window.keyboard.type("우유");
    await field(window).press("Enter");
    arrive();
    await expect.poll(() => desktop.captures).toHaveLength(1);
    expect(desktop.captures[0]).toContain('"to":"task"');
    await expect(field(window)).toHaveValue("");

    await field(window).fill("빵");
    await expect.poll(() => desktop.unsavedCapture?.text).toBe("빵");
    await window.close();
    arrive = desktop.slowUnsaved();
    window = await captureWindow(context);
    await window.keyboard.type("달걀");
    await field(window).press("Enter");
    arrive();
    await expect(field(window)).toHaveValue("빵\n\n달걀");
    expect(desktop.captures).toHaveLength(1);
    await field(window).press("Enter");
    await expect.poll(() => desktop.captures).toHaveLength(2);
  });

  test("그사이 다른 사용자가 로그인하면 막 친 글은 남고, 앞 사용자가 쓰다 만 글은 보이지 않는다", async ({
    context,
    desktop,
    network: _,
    page,
    user,
  }) => {
    await signIn(page, user);
    await leaveUnsaved(context, desktop);
    await logOut(page);
    const arrive = desktop.slowUnsaved();
    const window = await captureWindow(context);
    await window.keyboard.type("우유");
    await signIn(page, { id: crypto.randomUUID(), name: "밥" });
    await untilWritable(page);
    arrive();
    await expect.poll(() => desktop.unsavedCapture?.text).toBe("우유");
    await expect(field(window)).toHaveValue("우유");
  });
});

test("글을 남기는 사이 다른 사용자가 로그인해도, 앞 사용자가 치던 글은 앞 사용자에게만 남는다", async ({
  context,
  desktop,
  network: _,
  page,
  user,
}) => {
  await signIn(page, user);
  const window = await captureWindow(context);
  const answer = desktop.slowKeeping();
  await field(window).fill("앞 사용자의");
  await expect.poll(() => desktop.unsavedCapture?.text).toBe("앞 사용자의");
  // Sent once the one before is answered, by when it is someone else who is logged in.
  await field(window).fill("앞 사용자의 글");
  await logOut(page);
  await signIn(page, { id: crypto.randomUUID(), name: "밥" });
  await untilWritable(page);
  answer();
  await expect(field(window)).toHaveValue("");
  await letPass(window, 300);
  expect(desktop.unsavedCapture).toBeUndefined();
  await window.close();
  await expect(field(await captureWindow(context))).toHaveValue("");

  await logOut(page);
  await signIn(page, user);
  await untilWritable(page);
  await expect.poll(() => desktop.unsavedCapture?.text).toBe("앞 사용자의 글");
});

test("저장하는 사이 다른 사용자가 로그인해도, 저장한 글은 앞 사용자의 것이고 다음 사용자가 치는 글은 그대로다", async ({
  context,
  desktop,
  network: _,
  page,
  user,
}) => {
  await signIn(page, user);
  const window = await captureWindow(context);
  const answer = desktop.slowKeeping();
  await field(window).fill("앞 사용자의 글");
  await expect.poll(() => desktop.unsavedCapture?.text).toBe("앞 사용자의 글");
  await field(window).press("Enter");
  await logOut(page);
  await signIn(page, { id: crypto.randomUUID(), name: "밥" });
  await untilWritable(page);
  await expect(field(window)).toHaveValue("");
  await field(window).fill("앞 사용자의 글이 아닌 글");
  answer();
  await expect.poll(() => desktop.unsavedCapture?.text).toBe("앞 사용자의 글이 아닌 글");
  await expect(field(window)).toHaveValue("앞 사용자의 글이 아닌 글");
  expect(desktop.captures).toHaveLength(1);

  await logOut(page);
  await signIn(page, user);
  await expect.poll(() => desktop.captures).toHaveLength(0);
  expect(desktop.unsavedCapture?.text).toBe("");
});

test("저장하지 못한 뒤나 저장하는 사이 다른 사용자가 로그인하면, 저장하지 못했다는 말은 앞 사용자에게만 보인다", async ({
  context,
  desktop,
  network: _,
  page,
  user,
}) => {
  await signIn(page, user);
  const window = await captureWindow(context);
  const alert = window.getByRole("alert");
  desktop.refusesCapture = true;
  await field(window).fill("앞 사용자의 글");
  await field(window).press("Enter");
  await expect(alert).toBeVisible();
  await logOut(page);
  await signIn(page, { id: crypto.randomUUID(), name: "밥" });
  await untilWritable(page);
  await expect(field(window)).toHaveValue("");
  await expect(alert).toHaveCount(0);

  const answer = desktop.slowKeeping();
  await field(window).fill("다음 사용자의 글");
  await expect.poll(() => desktop.unsavedCapture?.text).toBe("다음 사용자의 글");
  await field(window).press("Enter");
  await logOut(page);
  await signIn(page, user);
  await untilWritable(page);
  answer();
  await expect(field(window)).toHaveValue("앞 사용자의 글");
  await letPass(window, 300);
  await expect(alert).toHaveCount(0);
  expect(desktop.captures).toEqual([]);
});

base("웹에는 빠른 캡처의 화면도 설정도 없다", async ({ page, user }) => {
  await signIn(page, user);
  await page.goto("/settings");
  await expect(page.getByRole("heading", { name: "앱 정보" })).toBeVisible();
  await page.getByRole("button", { name: "단축키 보기" }).click();
  await expect(page.getByRole("heading", { name: "블록의 종류" })).toBeVisible();
  await expect(page.getByText("빠른 캡처")).toHaveCount(0);
  await page.goto("/capture");
  await expect(page).toHaveURL(/\/notes\//u);
  await expect(field(page)).toHaveCount(0);
});
