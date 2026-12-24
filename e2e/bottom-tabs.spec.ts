/** Getting everywhere on a phone, which has the bottom tabs and no sidebar (zk-note#30, DESIGN.md 「모바일 하단 탭」). */

import type { Page } from "@playwright/test";
import { untilKept } from "./device-cache";
import { expect, test } from "./fixtures";
import { ask, body, openNewNote, saveElsewhere, untilWritable, write } from "./notes";
import { loginButton, logOut, signIn } from "./sign-in";
import { accountButton, accountMenu, tabs, toNotes } from "./tabs";

test.use({ hasTouch: true, isMobile: true });

const PHONE = { width: 390, height: 844 };
const UNFOLDED = { width: 933, height: 704 };

/** Scrolled to the end of what is on screen, the search is still there to press. */
async function expectSearch(page: Page): Promise<void> {
  await page.locator("[data-scroll-restoration-id=screen]").evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await page.getByRole("button", { name: "검색 열기" }).tap();
  await expect(page.getByRole("dialog", { name: "검색" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

test("휴대폰에는 사이드바와 메뉴 버튼이 없고, 하단 메뉴로 모든 화면에 간다", async ({ page, user }) => {
  await signIn(page, user);
  await page.setViewportSize(PHONE);
  await expect(page.getByLabel("사이드바")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "메뉴", exact: true })).toHaveCount(0);

  for (const [name, path] of [
    ["노트", "/notes"],
    ["태스크", "/tasks"],
    ["캘린더", /\/calendar/],
    ["프로젝트", "/projects"],
    ["오늘", /\/notes\/.+/],
  ] as const) {
    await tabs(page).getByRole("link", { name }).tap();
    await expect(page).toHaveURL(path);
    await expect(tabs(page).locator("[aria-current]")).toHaveText([name]);
    await expectSearch(page);
  }
  for (const [name, path, tab] of [
    ["노트 휴지통", "/notes/trash", ["노트"]],
    ["태스크 휴지통", "/tasks/trash", ["태스크"]],
    ["설정", "/settings", []],
  ] as const) {
    await accountButton(page).tap();
    await accountMenu(page).getByRole("link", { name }).tap();
    await expect(page).toHaveURL(path);
    await expect(accountMenu(page)).toHaveCount(0);
    await expect(tabs(page).locator("[aria-current]")).toHaveText([...tab]);
    await expect(page.getByRole("banner")).toContainText(name.replace(/^.* /, ""));
    await expectSearch(page);
  }

  await accountButton(page).tap();
  await expect(accountMenu(page)).toBeVisible();
  await accountButton(page).tap();
  await expect(accountMenu(page)).toHaveCount(0);
  await accountButton(page).tap();
  await tabs(page).getByRole("link", { name: "태스크" }).tap();
  await expect(page).toHaveURL("/tasks");
  await expect(accountMenu(page)).toHaveCount(0);

  await accountButton(page).tap();
  await logOut(page, () => accountMenu(page).getByRole("button", { name: "로그아웃" }).tap());
  await expect(loginButton(page)).toBeVisible();
});

test("노트 탭에서 노트를 만들고 이름을 바꾸고 지우며, 지난 데일리 노트를 연다", async ({ page, user }) => {
  await signIn(page, user);
  await ask(page, "mutation", "dailyNotes:open", { date: "2026-01-05" });
  await page.setViewportSize(PHONE);
  await toNotes(page);
  const main = page.getByRole("main");

  await openNewNote(page);
  await expect(page.getByLabel("노트 제목")).toBeFocused();
  await toNotes(page);
  await page.getByRole("button", { name: "제목 없음 메뉴" }).tap();
  await page.getByRole("menuitem", { name: "이름 변경" }).tap();
  await expect(page.getByLabel("새 이름")).toBeFocused();
  await page.keyboard.type("장보기");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "장보기 메뉴" }).tap();
  await page.getByRole("menuitem", { name: /휴지통으로 옮기기/ }).tap();
  await expect(main.getByRole("link", { name: "장보기" })).toHaveCount(0);

  await main.getByRole("link", { name: "1월 5일" }).tap();
  await expect(page.getByLabel("노트 제목")).toHaveValue(/1월 5일/);
});

test("노트 탭의 긴 태그 목록은 잘리지 않고 화면 전체가 스크롤되고, 넓은 화면에서는 안에서 스크롤된다", async ({
  page,
  user,
}) => {
  await signIn(page, user);
  await page.setViewportSize(PHONE);
  const names = Array.from({ length: 30 }, (_, i) => `#태그${i}`).join(" ");
  const id = (await ask(page, "mutation", "notes:create", { title: "많은 태그" })) as string;
  await saveElsewhere(page, id, {
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text: names }] }],
  });
  await toNotes(page);
  const list = page.getByRole("list", { name: "태그 바로가기" });
  await expect(list.getByRole("link")).toHaveCount(30);
  /** How much of the list its own box hides, and how much the screen does. */
  const hidden = () =>
    list.evaluate((el) => {
      const over = (box: Element) => box.scrollHeight - box.clientHeight;
      return [over(el.parentElement!), over(document.querySelector("[data-scroll-restoration-id=screen]")!)];
    });
  const [inList, inScreen] = await hidden();
  expect(inList).toBe(0);
  expect(inScreen).toBeGreaterThan(500);
  await page.setViewportSize(UNFOLDED);
  await expect.poll(async () => (await hidden())[0]).toBeGreaterThan(500);
});

/** Android's back, sent to the browser's `CloseWatcher` as Chrome does there. Without one open it would leave the screen. */
const pressBack = (page: Page) =>
  page.evaluate(() => {
    const open = (window as unknown as { watchers: Set<{ requestClose(): void }> }).watchers;
    const last = [...open].at(-1);
    if (last === undefined) return false;
    last.requestClose();
    return true;
  });

test.describe("Android", () => {
  test.use({
    userAgent:
      "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36",
  });

  test("뒤로 가기는 열린 판을 하나씩 닫고, 화면은 그대로 둔다", async ({ page, user }) => {
    await page.addInitScript(() => {
      const Real = (window as unknown as { CloseWatcher: new () => EventTarget & { destroy(): void } }).CloseWatcher;
      const watchers = new Set<EventTarget>();
      class Watched extends Real {
        constructor() {
          super();
          watchers.add(this);
          this.addEventListener("close", () => watchers.delete(this));
        }
        destroy() {
          watchers.delete(this);
          super.destroy();
        }
      }
      Object.assign(window, { CloseWatcher: Watched, watchers });
    });
    await signIn(page, user);
    await ask(page, "mutation", "projects:create", { name: "이사" });
    await page.setViewportSize(PHONE);
    await tabs(page).getByRole("link", { name: "태스크" }).tap();
    await expect(page).toHaveURL("/tasks");
    expect(await pressBack(page)).toBe(false);

    await accountButton(page).tap();
    await expect(accountMenu(page)).toBeVisible();
    expect(await pressBack(page)).toBe(true);
    await expect(accountMenu(page)).toHaveCount(0);

    const search = page.getByRole("dialog", { name: "검색" });
    await page.getByRole("button", { name: "검색 열기" }).tap();
    await expect(search).toBeVisible();
    expect(await pressBack(page)).toBe(true);
    await expect(search).toHaveCount(0);

    await accountButton(page).tap();
    await accountMenu(page).getByRole("button", { name: "앱 설치" }).tap();
    const guide = page.getByRole("dialog", { name: "홈 화면에 설치하기" });
    await expect(guide).toBeVisible();
    expect(await pressBack(page)).toBe(true);
    await expect(guide).toHaveCount(0);
    await expect(accountMenu(page)).toBeVisible();
    expect(await pressBack(page)).toBe(true);
    await expect(accountMenu(page)).toHaveCount(0);
    expect(await pressBack(page)).toBe(false);

    await tabs(page).getByRole("link", { name: "프로젝트" }).tap();
    const menu = page.getByRole("menu");
    const question = page.getByRole("alertdialog");
    await page.getByRole("button", { name: "이사 메뉴" }).tap();
    await expect(menu).toBeVisible();
    expect(await pressBack(page)).toBe(true);
    await expect(menu).toHaveCount(0);
    await page.getByRole("button", { name: "이사 메뉴" }).tap();
    await page.getByRole("menuitem", { name: "지우기" }).tap();
    await expect(question).toBeVisible();
    await expect(menu).toHaveCount(0);
    expect(await pressBack(page)).toBe(true);
    await expect(question).toHaveCount(0);
    expect(await pressBack(page)).toBe(false);
    await expect(page).toHaveURL("/projects");
  });
});

test("계정 메뉴를 연 채 화면을 떠나면 닫히고, 돌아와도 닫혀 있다", async ({ page, user }) => {
  await signIn(page, user);
  await page.setViewportSize(PHONE);
  await tabs(page).getByRole("link", { name: "태스크" }).tap();
  await tabs(page).getByRole("link", { name: "프로젝트" }).tap();
  await expect(page).toHaveURL("/projects");
  await accountButton(page).tap();
  await expect(accountMenu(page)).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL("/tasks");
  await expect(accountMenu(page)).toHaveCount(0);
  await page.goForward();
  await expect(page.getByRole("heading", { name: "프로젝트", level: 1 })).toBeVisible();
  await expect(accountMenu(page)).toHaveCount(0);
});

test("계정 메뉴를 연 채 펼쳤다 접어도 보던 노트와 쓰던 글이 그대로다", async ({ page, user }) => {
  await signIn(page, user);
  await page.setViewportSize(PHONE);
  await toNotes(page);
  await openNewNote(page);
  const url = page.url();
  await write(page, "접기 전");
  await accountButton(page).tap();
  await expect(accountMenu(page)).toBeVisible();

  await page.setViewportSize(UNFOLDED);
  await expect(page.getByRole("complementary", { name: "사이드바" })).toBeVisible();
  await expect(accountMenu(page)).toHaveCount(0);
  await write(page, " 펼친 뒤");
  await page.setViewportSize(PHONE);
  await expect(page.getByLabel("사이드바")).toHaveCount(0);
  await expect(accountMenu(page)).toHaveCount(0);
  await expect(body(page)).toHaveText("접기 전 펼친 뒤");
  expect(page.url()).toBe(url);
});

test("연결 없이 열어도 하단 메뉴와 계정 메뉴로 다닌다", async ({ page, user, network }) => {
  await signIn(page, user);
  await page.setViewportSize(PHONE);
  await toNotes(page);
  await openNewNote(page);
  await page.getByLabel("노트 제목").fill("장보기");
  await write(page, "우유");
  await untilKept(page, "notes:getBody", "우유");
  await toNotes(page);
  await untilKept(page, "tree:get", "장보기");

  await network.cutBackend();
  await page.reload();
  await page.getByRole("main").getByRole("link", { name: "장보기" }).tap();
  await untilWritable(page);
  await expect(body(page)).toHaveText("우유");
  await accountButton(page).tap();
  await expect(accountMenu(page)).toContainText(user.name);
  await accountMenu(page).getByRole("link", { name: "설정" }).tap();
  await expect(page).toHaveURL("/settings");
  await tabs(page).getByRole("link", { name: "프로젝트" }).tap();
  await expect(page).toHaveURL("/projects");
});
