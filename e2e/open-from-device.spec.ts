/**
 * Opening on what this device kept (ADR-0026). A browser cannot load the page
 * itself offline, so only the backend is cut here. The desktop app carries its
 * own files and opens this way with no network at all.
 */

import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { body, onAnotherDevice, openNewNote, write } from "./notes";
import { accountRow, chooseLogout, loginButton, signIn, unsentDialog } from "./sign-in";

const LOCKED = "연결되면 할 수 있습니다";
const notice = (page: Page) => page.getByText("서버에 연결되지 않아 마지막으로 본 내용을 보여 줍니다");
const shown = (page: Page) => page.getByRole("main").or(page.locator("article")).first();

/** The queries this browser keeps results of, whoever's they are. Read past the app, which may not be open. */
const kept = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<string[]>((resolve, reject) => {
        const request = indexedDB.open("zk-note-cache");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const rows = request.result.transaction("results").objectStore("results").getAll();
          rows.onsuccess = () => {
            request.result.close();
            resolve(rows.result.map(({ key, json }) => `${key} ${json}`));
          };
        };
      }),
  );

/** Results are written a moment after they are shown. */
const untilKept = (page: Page, query: string, text: string) =>
  expect.poll(async () => (await kept(page)).some((row) => row.includes(query) && row.includes(text))).toBe(true);

test.describe("서버에 닿지 않아도 열어 본 것이 바로 보인다", () => {
  test("노트·프로젝트·태스크·캘린더를 보고, 연결되면 최신이 되고 고칠 수 있다", async ({ browser, page, user, network }) => {
    await signIn(page, user);
    await openNewNote(page);
    await write(page, "보던 글");
    await untilKept(page, "notes:getBody", "보던 글");
    const note = new URL(page.url()).pathname;

    await page.goto("/projects");
    await page.getByLabel("새 프로젝트 이름").fill("이사");
    await page.getByRole("button", { name: "만들기", exact: true }).click();
    await page.getByRole("link", { name: "이사" }).click();
    await page.getByLabel("새 태스크").fill("짐 싸기");
    await page.keyboard.press("Enter");
    await untilKept(page, "projects:get", "짐 싸기");
    const project = new URL(page.url()).pathname;
    await page.getByRole("link", { name: "짐 싸기 열기" }).click();
    await expect(page.getByLabel("태스크 제목")).toHaveValue("짐 싸기");
    await untilKept(page, "tasks:get", "짐 싸기");
    const task = new URL(page.url()).pathname;
    await page.goto("/calendar");
    await page.getByLabel("새 태스크 ·").fill("오늘까지");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("checkbox", { name: "오늘까지" })).toBeVisible();
    await untilKept(page, "calendar:range", "오늘까지");

    await network.cutBackend();
    await page.goto(note);
    await expect(body(page)).toHaveText("보던 글");
    await expect(notice(page)).toBeVisible();
    await expect(body(page)).toHaveAttribute("contenteditable", "false");
    await expect(page.getByLabel("노트 제목")).toHaveAttribute("readonly");
    await expect(page.getByText("읽기 전용 — 연결되면 고칠 수 있습니다")).toBeVisible();
    await expect(page.getByTitle(LOCKED).and(page.getByLabel("새 노트", { exact: true }))).toBeDisabled();
    await page.getByLabel("노트 메뉴").click();
    await expect(page.getByRole("menuitem", { name: "마크다운으로 내보내기" })).toBeDisabled();

    await page.goto(project);
    await expect(page.getByRole("checkbox", { name: "짐 싸기" })).toBeDisabled();
    await expect(page.getByLabel("새 태스크")).toBeDisabled();
    await page.goto(task);
    await expect(page.getByLabel("태스크 제목")).toHaveValue("짐 싸기");
    await expect(page.getByLabel("상태 바꾸기")).toBeDisabled();
    await page.goto("/calendar");
    await expect(page.getByRole("checkbox", { name: "오늘까지" })).toBeDisabled();
    // Today's 노트 was opened, so the app starts on it as ever.
    await page.goto("/");
    await expect(body(page)).toBeVisible();

    // Meanwhile another device goes on writing.
    await page.goto(note);
    await expect(body(page)).toHaveText("보던 글");
    const other = await onAnotherDevice(browser, user, page);
    await write(other, ", 다른 기기가 더 쓴 글");
    await expect(other.getByRole("status").filter({ hasText: "저장됨" })).toBeVisible();

    await network.restoreBackend();
    await expect(body(page)).toHaveText("보던 글, 다른 기기가 더 쓴 글");
    await expect(body(page)).toHaveAttribute("contenteditable", "true");
    await expect(notice(page)).toBeHidden();
    await write(page, ", 이어 쓴 글");
    await expect(body(other)).toHaveText("보던 글, 다른 기기가 더 쓴 글, 이어 쓴 글");
    await expect(page.getByText("충돌 사본")).toHaveCount(0);
  });

  test("서버에 가지 못한 변경을 서버에 있는 것처럼 보이지 않는다", async ({ page, user, network }) => {
    await signIn(page, user);
    await page.goto("/projects");
    await page.getByLabel("새 프로젝트 이름").fill("이사");
    await page.getByRole("button", { name: "만들기", exact: true }).click();
    await page.getByRole("link", { name: "이사" }).click();
    await page.getByLabel("새 태스크").fill("짐 싸기");
    await page.keyboard.press("Enter");
    await page.getByRole("link", { name: "짐 싸기 열기" }).click();
    const status = page.getByLabel("상태 바꾸기");
    await expect(status).toContainText("할 일");
    await untilKept(page, "tasks:get", "짐 싸기");

    await network.cutBackend();
    await status.click();
    await page.getByRole("menuitemradio", { name: "진행 중" }).click();
    await expect(status).toContainText("진행 중");
    // Longer than results are gathered before they are written.
    await page.waitForTimeout(500);

    const again = await page.context().newPage();
    await again.goto(page.url());
    await page.close();
    await expect(notice(again)).toBeVisible();
    await expect(again.getByLabel("상태 바꾸기")).toContainText("할 일");
  });

  test("열어 본 적 없는 화면은 연결되면 보인다고 알린다", async ({ page, user, network }) => {
    await signIn(page, user);
    await untilKept(page, "auth:currentUser", user.name);
    await network.cutBackend();
    await page.goto("/projects");
    await expect(shown(page).getByText("연결되면 보입니다")).toBeVisible();
    await network.restoreBackend();
    await expect(page.getByText("아직 프로젝트가 없습니다")).toBeVisible();
  });
});

test.describe("이 기기에 남은 것은 그 사용자의 것이다", () => {
  test.beforeEach(async ({ page, user }) => {
    await signIn(page, user);
    await untilKept(page, "auth:currentUser", user.name);
  });

  test("오프라인에서 로그아웃하면 지워진다", async ({ page, network }) => {
    await network.cutBackend();
    await page.reload();
    await expect(notice(page)).toBeVisible();
    await chooseLogout(page);
    await expect(loginButton(page)).toBeVisible();
    expect(await kept(page)).toEqual([]);
  });

  test("로그아웃하는 도중에 꺼지면 다음에 켤 때 지워진다", async ({ page, network }) => {
    await network.cutBackend();
    // As far as logout gets when the app closes right after it is asked for.
    await page.evaluate(() => localStorage.setItem("zk-note.signing-out", "1"));
    await page.reload();
    await expect(loginButton(page)).toBeVisible();
    await expect.poll(() => kept(page)).toEqual([]);
  });

  test("다른 사용자로 로그인하면 이전 사용자의 것이 보이지 않는다", async ({ page, network }) => {
    await openNewNote(page);
    await write(page, "앨리스의 글");
    await expect(page.getByRole("status").filter({ hasText: "저장됨" })).toBeVisible();
    const note = new URL(page.url()).pathname;
    await chooseLogout(page);
    await expect(loginButton(page)).toBeVisible();
    await signIn(page, { id: crypto.randomUUID(), name: "밥" });
    await untilKept(page, "auth:currentUser", "밥");
    expect((await kept(page)).join()).not.toContain("앨리스");

    await network.cutBackend();
    await page.goto(note);
    await expect(accountRow(page)).toContainText("밥");
    await expect(page.getByText("연결되면 보입니다").first()).toBeVisible();
    await expect(page.getByText("앨리스")).toHaveCount(0);
  });
});

test("앱을 켜다 연결이 끊겨도 쓴 글이 없으면 로그아웃할 때 묻지 않는다", async ({ page, user, network }) => {
  await signIn(page, user);
  await network.cutBackend();
  // The app asks for today's 노트 to be made, and is not answered.
  await page.getByRole("link", { name: "프로젝트", exact: true }).click();
  await page.evaluate(() => {
    const otherDay = new Date().getDate() === 1 ? 2 : 1;
    Date.prototype.getDate = () => otherDay;
  });
  await page.getByRole("link", { name: "오늘", exact: true }).click();
  await expect(page.getByText("오늘의 데일리 노트")).toBeVisible();
  await chooseLogout(page);
  await expect(loginButton(page)).toBeVisible();
});

test("끊긴 동안 만든 태스크가 있으면 로그아웃할 때 묻는다", async ({ page, user, network }) => {
  await signIn(page, user);
  await page.goto("/tasks");
  // It takes an edit once the list is the server's, not what this device kept.
  await expect(page.getByLabel("새 태스크")).toBeEnabled();
  await network.cutBackend();
  await page.getByLabel("새 태스크").fill("장보기");
  await page.keyboard.press("Enter");
  await chooseLogout(page);
  await expect(unsentDialog(page)).toBeVisible();
});
