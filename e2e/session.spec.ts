import type { Browser, Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { test } from "./fixtures.ts";
import { localStack } from "./local-stack.ts";
import { Network } from "./network.ts";
import { body, onAnotherDevice, openNewNote, write } from "./notes.ts";
import { accountRow, chooseLogout, unsentDialog as dialog, loginButton, logOut, signIn, type User } from "./sign-in.ts";

test.describe("앱을 껐다 켜도 로그인이 남는다", () => {
  /** What this device kept shows without the server, but takes edits only once the server has accepted the session. */
  async function expectSignedIn(page: Page, user: User): Promise<void> {
    await expect(accountRow(page)).toContainText(user.name);
    await expect(body(page)).toHaveAttribute("contenteditable", "true");
  }

  // biome-ignore lint/suspicious/useExpect: `expectSignedIn` does the expecting.
  test("새로고침해도 남는다", async ({ page, user }) => {
    await signIn(page, user);
    await page.reload();
    await expectSignedIn(page, user);
  });

  test("브라우저를 끄고 토큰이 만료된 뒤 다시 열어도 남는다", async ({ playwright, user }, testInfo) => {
    const profile = testInfo.outputPath("profile");
    const options = { baseURL: localStack().appUrl };
    const first = await playwright.chromium.launchPersistentContext(profile, options);
    const page = await first.newPage();
    await signIn(page, user);
    await first.close();

    const second = await playwright.chromium.launchPersistentContext(profile, options);
    const network = await Network.of(second);
    network.expireNextTokens(1);
    const reopened = await second.newPage();
    await reopened.goto("/");
    await expectSignedIn(reopened, user);
    expect(network.refusedTokens).toBe(1);
    await second.close();
  });
});

test.describe("오래 끊겼다 돌아와도 로그인과 쓰던 글이 남는다", () => {
  /** Opens a 노트, loses the network, and goes on writing. */
  async function writeOffline({ page, user, network }: { page: Page; user: User; network: Network }) {
    await signIn(page, user);
    await openNewNote(page);
    await network.goOffline();
    await write(page, "끊긴 동안 쓴 글");
  }

  async function expectSaved(browser: Browser, user: User, page: Page): Promise<void> {
    await expect(body(page)).toHaveText("끊긴 동안 쓴 글");
    const other = await onAnotherDevice(browser, user, page);
    await expect(body(other)).toHaveText("끊긴 동안 쓴 글");
    // The socket carries what is written from here on, too.
    await write(page, ", 이어 쓴 글");
    await expect(body(other)).toHaveText("끊긴 동안 쓴 글, 이어 쓴 글");
  }

  test("돌아왔을 때 토큰이 만료돼 있으면 새로 받는다", async ({ browser, page, user, network }) => {
    await writeOffline({ page, user, network });
    network.expireNextTokens(1);
    await network.goOnline();
    await expect.poll(() => network.refusedTokens).toBe(1);
    await expectSaved(browser, user, page);
  });

  // The Convex client gives up after the token it held and three new ones (zk-note#15, PR #104).
  test("새로 받은 토큰이 세 번 거절돼도 다시 연결한다", async ({ browser, page, user, network }) => {
    await writeOffline({ page, user, network });
    network.expireNextTokens(4);
    await network.goOnline();
    await expect.poll(() => network.refusedTokens).toBe(4);
    await expectSaved(browser, user, page);
  });

  test("거절이 전해지지 않은 채 연결이 끊겨도 다시 연결한다", async ({ browser, page, user, network }) => {
    await writeOffline({ page, user, network });
    network.expireNextTokens(2);
    network.loseNextRefusal();
    await network.goOnline();
    await expect.poll(() => network.refusedTokens).toBe(2);
    await expectSaved(browser, user, page);
  });

  test("토큰을 새로 받는 요청이 실패해도 다시 연결한다", async ({ browser, page, user, network }) => {
    await writeOffline({ page, user, network });
    await network.failRefreshes();
    network.expireNextTokens(1);
    await network.goOnline();
    // The auth library itself tries a request twice.
    await expect.poll(() => network.failedRefreshes).toBeGreaterThan(2);
    await network.allowRefreshes();
    await expectSaved(browser, user, page);
  });
});

test.describe("오프라인에서 로그아웃한다", () => {
  test("못 보낸 글이 없으면 서버의 답 없이 끝난다", async ({ page, user, network }) => {
    await signIn(page, user);
    await network.goOffline();
    await logOut(page);
    await expect(accountRow(page)).toBeHidden();

    await network.goOnline();
    await page.goto("/");
    await expect(loginButton(page)).toBeVisible();
  });

  test.describe("못 보낸 글이 있으면 묻는다", () => {
    test.beforeEach(async ({ browser, page, user, network }) => {
      await signIn(page, user);
      await openNewNote(page);
      await write(page, "저장한 글");
      const other = await onAnotherDevice(browser, user, page);
      await expect(body(other)).toHaveText("저장한 글");

      await network.goOffline();
      await write(page, ", 못 보낸 글");
      await chooseLogout(page);
      await expect(dialog(page)).toBeVisible();
    });

    test("취소하면 로그인한 채로 남고, 다시 이어지면 글을 저장한다", async ({ browser, page, user, network }) => {
      await dialog(page).getByRole("button", { name: "취소" }).click();
      await expect(dialog(page)).toBeHidden();
      await expect(accountRow(page)).toBeVisible();

      await network.goOnline();
      const other = await onAnotherDevice(browser, user, page);
      await expect(body(other)).toHaveText("저장한 글, 못 보낸 글");
    });

    /** Ends the logout with `answer`, then signs in again and opens the same 노트. */
    async function signOutAndBackIn(page: Page, user: User, network: Network, answer: string): Promise<void> {
      const note = page.url();
      await logOut(page, () => dialog(page).getByRole("button", { name: answer }).click());
      await expect(accountRow(page)).toBeHidden();
      await network.goOnline();
      await signIn(page, user);
      await page.goto(note);
    }

    test("남겨 두면 다시 로그인할 때 저장한다", async ({ browser, page, user, network }) => {
      await signOutAndBackIn(page, user, network, "남겨 두고 로그아웃");
      const other = await onAnotherDevice(browser, user, page);
      await expect(body(other)).toHaveText("저장한 글, 못 보낸 글");
    });

    test("버리면 다시 로그인해도 저장하지 않는다", async ({ browser, page, user, network }) => {
      await signOutAndBackIn(page, user, network, "버리고 로그아웃");
      await expect(body(page)).toHaveText("저장한 글");
      // Drafts are sent in order at sign-in, so one left over would arrive before this.
      await write(page, ", 새로 쓴 글");
      const other = await onAnotherDevice(browser, user, page);
      await expect(body(other)).toHaveText("저장한 글, 새로 쓴 글");
      await expect(page.getByText("충돌 사본")).toHaveCount(0);
    });
  });
});

test("시험용 로그인은 배포의 관리자 키 없이는 거절된다", async ({ request }) => {
  const response = await request.post(`${localStack().convexUrl}/api/mutation`, {
    data: { path: "auth:store", args: { args: { type: "verifier" } }, format: "json" },
  });
  expect(await response.json()).toMatchObject({
    status: "error",
    errorMessage: expect.stringContaining("Could not find public function"),
  });
});
