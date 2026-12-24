/**
 * 노트 edited out of the server's reach (ADR-0026, zk-note#18): nothing
 * written is lost or sent twice, and nothing saved elsewhere is written over.
 * As in `open-from-device.spec.ts`, only the backend is cut.
 */

import type { Browser, Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { compose } from "./ime";
import { localStack } from "./local-stack";
import type { Network } from "./network";
import { body, onAnotherDevice, openNewNote, write } from "./notes";
import { accountRow, chooseLogout, loginButton, signIn, unsentDialog, type User } from "./sign-in";

const KEPT = "이 기기에 저장됨 — 연결되면 보냅니다";
const title = (page: Page) => page.getByLabel("노트 제목");
const status = (page: Page, text: string) => page.getByRole("status").and(page.getByText(text, { exact: true }));
const saved = (page: Page) => expect(status(page, "저장됨")).toBeVisible();
const copies = (page: Page) => page.getByRole("link", { name: /충돌 사본/ });
const count = (network: Network, name: string) => network.mutations.filter((sent) => sent === name).length;

/** Opens a new 노트 that says `text`, on the server and kept on this device. */
async function begin(page: Page, text: string): Promise<void> {
  await openNewNote(page);
  await write(page, text);
  await saved(page);
  // An edit stays on disk a moment after it is answered.
  await expect.poll(async () => (await drafts(page)).filter(({ value }) => value.includes(noteId(page)))).toEqual([]);
}

/** The 노트 can be written in, though the server is out of reach. */
async function untilWritable(page: Page): Promise<void> {
  await expect(body(page)).toHaveAttribute("contenteditable", "true", { timeout: 10_000 });
}

/** What this browser keeps of unsent edits, read past the app. */
const drafts = (page: Page, more: { key: string; value: object }[] = []) =>
  page.evaluate(
    (more) =>
      new Promise<{ userId: string; key: string; value: string }[]>((resolve, reject) => {
        const request = indexedDB.open("zk-note");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const tx = request.result.transaction("drafts", "readwrite");
          const store = tx.objectStore("drafts");
          const rows = store.getAll();
          const claims = Object.entries(localStorage).find(([key]) => key.startsWith("__convexAuthJWT_"))![1];
          const [userId] = JSON.parse(atob(claims.split(".")[1])).sub.split("|");
          for (const { key, value } of more) store.put({ userId, key, value: JSON.stringify(value) });
          tx.oncomplete = () => {
            request.result.close();
            resolve(rows.result);
          };
        };
      }),
    more,
  );

/** Calls the backend on the open 노트 past the app, as an agent would. */
async function ask(page: Page, kind: "query" | "mutation", path: string): Promise<unknown> {
  const token = await page.evaluate(
    () => Object.entries(localStorage).find(([key]) => key.startsWith("__convexAuthJWT_"))![1],
  );
  const response = await fetch(`${localStack().convexUrl}/api/${kind}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ path, args: { noteId: noteId(page) }, format: "json" }),
  });
  const answer = (await response.json()) as { status: string; value: unknown };
  expect(answer.status).toBe("success");
  return answer.value;
}
const noteId = (page: Page) => page.url().split("/").at(-1)!;

// `network` first: it must be there before the browser opens the app.
test.beforeEach(({ network: _, page, user }) => signIn(page, user));

test.describe("네트워크 없이 노트를 고친다", () => {
  test("본문과 제목이 껐다 켜도 남고, 연결되면 한 번만 올라간다", async ({ browser, page, user, network }) => {
    await begin(page, "저장한 글");
    await network.cutBackend();
    await page.reload();
    await untilWritable(page);
    await write(page, ", 끊긴 동안 쓴 글");
    await title(page).fill("끊긴 동안 쓴 제목");
    await expect(status(page, KEPT)).toBeVisible();

    await page.reload();
    await untilWritable(page);
    await expect(body(page)).toHaveText("저장한 글, 끊긴 동안 쓴 글");
    await expect(title(page)).toHaveValue("끊긴 동안 쓴 제목");
    // The tree on the side names it as it is now, too.
    await expect(page.getByRole("link", { name: "끊긴 동안 쓴 제목" }).first()).toBeVisible();
    const before = count(network, "notes:applyBody");

    await network.restoreBackend();
    await saved(page);
    const other = await onAnotherDevice(browser, user, page);
    await expect(body(other)).toHaveText("저장한 글, 끊긴 동안 쓴 글");
    await expect(title(other)).toHaveValue("끊긴 동안 쓴 제목");
    await expect(copies(other)).toHaveCount(0);
    expect(count(network, "notes:applyBody")).toBe(before + 1);
    expect(count(network, "notes:applyTitle")).toBe(1);
    await expect.poll(() => drafts(page)).toEqual([]);
  });

  test("답을 받기 전에 꺼져도 다시 보낸 편집이 사본을 만들지 않는다", async ({ browser, page, user, network }) => {
    await begin(page, "하나");
    const other = await onAnotherDevice(browser, user, page);
    network.holdAnswers();
    await write(page, " 둘");
    await expect(body(other)).toHaveText("하나 둘");
    await network.cutBackend();
    await page.reload();
    network.releaseAnswers();
    await untilWritable(page);
    await expect(body(page)).toHaveText("하나 둘");
    await write(page, " 셋");

    await network.restoreBackend();
    await expect(body(other)).toHaveText("하나 둘 셋");
    await saved(page);
    await expect(copies(other)).toHaveCount(0);
  });

  test("두 기기에서 같은 본문을 고치면 둘 다 남는다", async ({ browser, page, user, network }) => {
    await begin(page, "처음");
    const other = await onAnotherDevice(browser, user, page);
    await network.cutBackend();
    await page.reload();
    await untilWritable(page);
    await write(page, ", 끊긴 기기");
    await write(other, ", 이어진 기기");
    await saved(other);

    await network.restoreBackend();
    await expect(page.getByText("이 기기에서 고친 내용은 충돌 사본으로 저장했습니다")).toBeVisible();
    await expect(body(page)).toHaveText("처음, 이어진 기기");
    await expect(copies(page)).toHaveCount(1);
    await page.getByRole("button", { name: "충돌 사본 열기" }).click();
    await expect(body(page)).toHaveText("처음, 끊긴 기기");
  });

  test("제목이 겹치면 먼저 저장된 것을 두고 묻는다", async ({ browser, page, user, network }) => {
    await begin(page, "글");
    const other = await onAnotherDevice(browser, user, page);
    await network.cutBackend();
    await page.reload();
    await untilWritable(page);
    await title(page).fill("내 제목");
    await title(other).fill("먼저 저장된 제목");
    await saved(other);

    await network.restoreBackend();
    await expect(page.getByText("내가 쓴 「내 제목」(으)로 바꿀까요?")).toBeVisible();
    // The field keeps what was typed. The 노트 is called by the first everywhere else.
    await expect(title(page)).toHaveValue("내 제목");
    await expect(page.getByRole("link", { name: "먼저 저장된 제목" }).first()).toBeVisible();
    // Asked again after a restart, until it is answered.
    await page.reload();
    await page.getByRole("button", { name: "내 제목으로 바꾸기" }).click();
    // The field holds still while the 사용자 is in it.
    await body(other).click();
    await expect(title(other)).toHaveValue("내 제목");
    await expect(title(page)).toHaveValue("내 제목");
  });

  test("노트가 다른 곳에서 지워졌으면 쓴 글이 사본으로 남는다", async ({ browser, page, user, network }) => {
    await begin(page, "처음");
    const other = await onAnotherDevice(browser, user, page);
    await network.cutBackend();
    await page.reload();
    await untilWritable(page);
    await write(page, ", 지워진 뒤의 글");
    await ask(other, "mutation", "notes:remove");

    await network.restoreBackend();
    await expect(page.getByText("다른 곳에서 지운 노트에 쓴 글이 있습니다")).toBeVisible();
    await copies(page).first().click();
    await expect(body(page)).toHaveText("처음, 지워진 뒤의 글");
  });

  test("한글을 조합하는 동안 저장하고 보내도 글자가 깨지지 않는다", async ({ browser, page, user, network }) => {
    await begin(page, "글 ");
    const ime = await page.context().newCDPSession(page);
    await network.cutBackend();
    await body(page).click();
    await page.keyboard.press("End");
    await compose(ime, "ㅎ");
    await compose(ime, "하");
    await expect(status(page, KEPT)).toBeVisible({ timeout: 10_000 });
    const before = count(network, "notes:applyBody");
    await network.restoreBackend();
    // Sent and answered while the syllable is still being composed.
    await expect.poll(() => count(network, "notes:applyBody"), { timeout: 20_000 }).toBeGreaterThan(before);
    await saved(page);
    await compose(ime, "한");
    await ime.send("Input.insertText", { text: "한" });
    await compose(ime, "그");
    await compose(ime, "글");
    await ime.send("Input.insertText", { text: "글" });
    await expect(body(page)).toHaveText("글 한글");
    await saved(page);
    const other = await onAnotherDevice(browser, user, page);
    await expect(body(other)).toHaveText("글 한글");
    await expect(copies(other)).toHaveCount(0);
  });
});

test.describe("네트워크 없이 태스크가 있는 노트를 고친다", () => {
  test("있던 태스크는 그대로 두고 이유를 알리며, 새 체크박스는 연결되면 태스크가 된다", async ({ page, network }) => {
    await begin(page, "글");
    await page.keyboard.press("Enter");
    await page.keyboard.type("[ ] 장보기");
    await expect(body(page).locator("li[data-task-id]")).toHaveCount(1);
    await expect
      .poll(async () => JSON.stringify(await ask(page, "query", "notes:getBody")))
      .toMatch(/taskId\\+":\\*"[a-z0-9]+/);

    await network.cutBackend();
    await page.reload();
    await untilWritable(page);
    const old = body(page).locator("li").first();
    await expect(old).toContainText("장보기");
    await old.getByRole("checkbox").click({ force: true });
    await expect(old.getByRole("checkbox")).not.toBeChecked();
    await expect(page.getByText("태스크의 글과 체크는 연결되면 고칠 수 있습니다")).toBeVisible();
    await old.getByText("장보기").click({ force: true });
    await page.keyboard.type("몰래");
    await expect(old).not.toContainText("몰래");

    await body(page).locator(":scope > p").first().click();
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await page.keyboard.type("[ ] 새 일");
    await expect(status(page, KEPT)).toBeVisible();
    // The status has said so since the first letter. A reload cuts off the write of the last.
    await expect.poll(async () => JSON.stringify(await drafts(page))).toContain("새 일");
    await page.reload();
    await untilWritable(page);
    await expect(body(page).locator("li")).toHaveCount(2);

    await network.restoreBackend();
    await expect(body(page).locator("li[data-task-id]")).toHaveCount(2);
    await saved(page);
    await page.goto("/tasks");
    for (const name of ["장보기", "새 일"]) {
      await expect(page.getByRole("checkbox", { name, exact: true })).toHaveCount(1);
    }
  });
});

test.describe("새 체크박스를 쓰고 화면을 바로 떠나도 마지막 글자가 남는다", () => {
  /** On a 노트 opened with no server, writes 「새 」 on a new checkbox. */
  async function writeCheckbox(page: Page, network: Network): Promise<void> {
    await begin(page, "글");
    await network.cutBackend();
    await page.reload();
    await untilWritable(page);
    await write(page, "");
    await page.keyboard.press("Enter");
    await page.keyboard.type("[ ] 새 ");
  }
  async function composeAndLeave(page: Page): Promise<void> {
    const ime = await page.context().newCDPSession(page);
    for (const text of ["ㅇ", "아", "안"]) await compose(ime, text);
    await expect(body(page).locator("li").last()).toHaveText(/새 안$/);
    await page.getByRole("link", { name: /^태스크/ }).click();
    await expect(body(page)).toHaveCount(0);
  }
  /** The 노트 and the 태스크 list on another device both have it, once. */
  async function expectOne(browser: Browser, user: User, page: Page, note: string): Promise<void> {
    const other = await onAnotherDevice(browser, user, page);
    await other.goto(note);
    await expect(body(other).locator("li[data-task-id] p")).toHaveText(["새 안"]);
    await expect(copies(other)).toHaveCount(0);
    await other.goto("/tasks");
    await expect(other.getByRole("checkbox", { name: /^새/ })).toHaveCount(1);
    await expect(other.getByRole("checkbox", { name: "새 안", exact: true })).toHaveCount(1);
  }

  test("연결이 없을 때 떠나고 앱을 껐다 켜도 그렇다", async ({ browser, page, user, network }) => {
    await writeCheckbox(page, network);
    const note = page.url();
    await composeAndLeave(page);
    await page.reload();
    await network.restoreBackend();
    await expect.poll(() => drafts(page)).toEqual([]);
    await page.goto(note);
    await expect(body(page).locator("li[data-task-id]")).toHaveCount(1);
    await saved(page);
    await expectOne(browser, user, page, note);
  });

  test("다시 연결되어 태스크가 막 생긴 때 떠나도 그렇다", async ({ browser, page, user, network }) => {
    await writeCheckbox(page, network);
    const note = page.url();
    network.holdAnswersOnceAsked("tasks:lookup");
    await network.restoreBackend();
    await expect(body(page).locator("li[data-task-id]")).toHaveCount(1);
    await expect.poll(() => network.isHoldingAnswers).toBe(true);
    await composeAndLeave(page);
    network.releaseAnswers();
    await expect.poll(() => drafts(page)).toEqual([]);
    await expectOne(browser, user, page, note);
  });
});

test.describe("보내지 못한 편집은 잃거나 섞이지 않는다", () => {
  test("새로 쓴 체크박스가 충돌 사본으로 가도 태스크는 하나만 생긴다", async ({ browser, page, user, network }) => {
    await begin(page, "처음");
    const other = await onAnotherDevice(browser, user, page);
    await network.cutBackend();
    await page.reload();
    await untilWritable(page);
    await write(page, "");
    await page.keyboard.press("Enter");
    await page.keyboard.type("[ ] 새 일");
    await write(other, ", 이어진 기기");
    await saved(other);

    await network.restoreBackend();
    await page.getByRole("button", { name: "충돌 사본 열기" }).click();
    await expect(body(page).locator("li[data-task-id]")).toHaveText([/새 일$/]);
    await page.goto("/tasks");
    await expect(page.getByRole("checkbox", { name: "새 일", exact: true })).toHaveCount(1);
  });

  test("다른 탭이 닫히면 남은 탭이 이어받아 보낸다", async ({ browser, page, user, network }) => {
    await begin(page, "처음");
    await network.cutBackend();
    await page.reload();
    await untilWritable(page);
    const second = await page.context().newPage();
    await second.goto("/projects");
    await expect(accountRow(second)).toBeVisible();
    await write(page, ", 닫힌 탭의 글");
    await expect.poll(async () => (await drafts(page)).length).toBe(1);
    const url = page.url();
    await page.close();
    await network.restoreBackend();
    await expect.poll(() => count(network, "notes:applyBody"), { timeout: 20_000 }).toBeGreaterThan(1);
    await second.goto(url);
    const other = await onAnotherDevice(browser, user, second);
    await expect(body(other)).toHaveText("처음, 닫힌 탭의 글");
    await expect(copies(other)).toHaveCount(0);
  });

  test("옛 버전이 남긴 임시 저장을 옮기는 도중에 꺼져도 보낸다", async ({ browser, page, user, network }) => {
    await begin(page, "처음");
    const other = await onAnotherDevice(browser, user, page);
    await network.cutBackend();
    const doc = JSON.stringify({
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: "옛 버전에서 쓴 글" }] }],
    });
    const { version: baseVersion } = (await ask(other, "query", "notes:getBody")) as { version: number };
    const old = { kind: "note", noteId: noteId(page), baseVersion, saveKey: "old-run", doc, title: "옛 제목" };
    await drafts(page, [{ key: "note-old-run", value: old }]);
    await page.reload();
    await untilWritable(page);
    await expect(body(page)).toHaveText("옛 버전에서 쓴 글");
    await expect.poll(async () => (await drafts(page)).map(({ key }) => key).sort()).toEqual([
      expect.stringMatching(/^edit-old-run-[0-9a-f]+$/),
      expect.stringMatching(/^edit-old-run-[0-9a-f]+-title$/),
    ]);
    // As if the app had closed after writing the new rows and before deleting the old one.
    await drafts(page, [{ key: "note-old-run", value: old }]);
    await page.reload();
    await untilWritable(page);

    await network.restoreBackend();
    await expect(body(other)).toHaveText("옛 버전에서 쓴 글");
    await expect(page.getByRole("button", { name: "내 제목으로 바꾸기" })).toBeVisible();
    await page.getByRole("button", { name: "내 제목으로 바꾸기" }).click();
    await expect(title(other)).toHaveValue("옛 제목");
    await expect(copies(other)).toHaveCount(0);
    await expect.poll(() => drafts(page)).toEqual([]);
  });

  test("다른 사용자로 로그인하면 보내지 않고, 돌아오면 보낸다", async ({ browser, page, user, network }) => {
    await begin(page, "앨리스");
    const other = await onAnotherDevice(browser, user, page);
    await network.cutBackend();
    await page.reload();
    await untilWritable(page);
    await write(page, "의 글");
    await chooseLogout(page);
    await unsentDialog(page).getByRole("button", { name: "남겨 두고 로그아웃" }).click();
    await expect(loginButton(page)).toBeVisible();
    await network.restoreBackend();

    const before = count(network, "notes:applyBody");
    await signIn(page, { id: crypto.randomUUID(), name: "밥" });
    await begin(page, "밥의 글");
    await expect(page.getByText("앨리스")).toHaveCount(0);
    await expect(body(other)).toHaveText("앨리스");
    expect(count(network, "notes:applyBody")).toBe(before + 1);
    await chooseLogout(page);
    await expect(loginButton(page)).toBeVisible();

    await signIn(page, user);
    await expect(body(other)).toHaveText("앨리스의 글");
  });
});
