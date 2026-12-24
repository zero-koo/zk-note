/** A file still on its way into a 노트 when the page or the app goes (ADR-0026, zk-note#101). */

import type { BrowserContext, Page } from "@playwright/test";
import { Desktop } from "./desktop";
import { drafts } from "./device-cache";
import { card, pasteFile } from "./files";
import { expect, test } from "./fixtures";
import { body, noteId, openNewNote, write } from "./notes";
import { chooseLogout, signIn, unsentDialog } from "./sign-in";

const TOO_LARGE_TO_KEEP = 20 * 1024 * 1024 + 1;
const REPORT = { name: "보고서.pdf", type: "application/pdf" };
const lost = (page: Page) => page.getByRole("alert").filter({ hasText: "들어가지 못한 파일" });
/** No upload gets through until the returned function is called. */
async function holdUploads(context: BrowserContext): Promise<() => void> {
  let release = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  await context.route("**/api/storage/upload**", async (route) => {
    await released;
    await route.continue().catch(() => {});
  });
  return release;
}

test("파일을 넣자마자 새로 고치면 묻고, 그래도 떠나면 들어가지 못했다고 말한다", async ({ network: _, page, user }) => {
  await signIn(page, user);
  await openNewNote(page);
  await write(page, "글");
  await expect.poll(() => drafts(page)).toEqual([]);
  let asked = 0;
  page.on("dialog", (dialog) => {
    asked++;
    void dialog.accept();
  });
  // The page does both itself: a round trip of the test would leave it time to keep the file.
  await Promise.all([
    page.waitForEvent("load"),
    body(page).evaluate((root, { name, type }) => {
      const clipboardData = new DataTransfer();
      clipboardData.items.add(new File([new Uint8Array(200_000)], name, { type }));
      root.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
      window.location.reload();
    }, REPORT),
  ]);
  expect(asked).toBe(1);
  await expect(lost(page)).toContainText(REPORT.name);
  await expect(body(page)).toContainText("글");
  await expect(body(page).locator("[data-attachment-id]")).toHaveCount(0);

  await lost(page).getByRole("button", { name: "닫기" }).click();
  await page.reload();
  await expect(body(page)).toContainText("글");
  await expect(lost(page)).toHaveCount(0);
});

test("큰 파일을 올리던 탭이 닫히면 남은 탭이 말하고, 다 올라간 파일은 말하지 않는다", async ({
  context,
  network: _,
  page,
  user,
}) => {
  await signIn(page, user);
  await openNewNote(page);
  await write(page, "글");
  const release = await holdUploads(context);
  await pasteFile(page, { ...REPORT, bytes: TOO_LARGE_TO_KEEP });
  await expect(body(page).getByText("올리는 중…")).toBeVisible();

  const other = await context.newPage();
  await other.goto(`/notes/${noteId(page)}`);
  await expect(body(other)).toContainText("글");
  await expect(lost(other)).toHaveCount(0);
  page.on("dialog", (dialog) => void dialog.accept());
  await page.close({ runBeforeUnload: true });
  await expect(lost(other)).toContainText(REPORT.name);
  await lost(other).getByRole("button", { name: "닫기" }).click();

  release();
  await pasteFile(other, { ...REPORT, bytes: TOO_LARGE_TO_KEEP });
  await expect(card(other, /^보고서/)).toBeVisible();
  await expect.poll(() => drafts(other)).toEqual([]);
  await other.reload();
  await expect(card(other, /^보고서/)).toBeVisible();
  await expect(lost(other)).toHaveCount(0);
});

test("데스크톱 앱은 넣던 파일을 다 적고 꺼진다", async ({ context, network, page, user }) => {
  const desktop = await Desktop.of(context);
  await signIn(page, user);
  await openNewNote(page);
  await write(page, "글");
  await expect.poll(() => desktop.drafts).toEqual([]);
  const url = page.url();
  await network.cutBackend();
  const arrive = desktop.slowFiles();
  await pasteFile(page, { ...REPORT, bytes: 1000 });
  await expect(body(page).getByText("올리는 중…")).toBeVisible();
  const quitting = desktop.quit(page);
  await page.waitForTimeout(500).catch(() => {});
  expect(page.isClosed()).toBe(false);
  arrive();
  await quitting;
  expect(desktop.files).toHaveLength(1);

  const reopened = await context.newPage();
  await reopened.goto(url);
  await expect(card(reopened, /^보고서/)).toBeVisible();
  await expect(lost(reopened)).toHaveCount(0);
});

test("큰 파일을 올리던 중에 로그아웃하면 먼저 묻고, 취소하면 마저 올라간다", async ({ context, network: _, page, user }) => {
  await signIn(page, user);
  await openNewNote(page);
  await write(page, "글");
  await expect.poll(() => drafts(page)).toEqual([]);
  const release = await holdUploads(context);
  await pasteFile(page, { ...REPORT, bytes: TOO_LARGE_TO_KEEP });
  await expect(body(page).getByText("올리는 중…")).toBeVisible();
  await chooseLogout(page);
  await expect(unsentDialog(page)).toContainText("이 기기에 두지 못하고 올리는 중인 첨부는 남지 않습니다");
  await unsentDialog(page).getByRole("button", { name: "취소" }).click();
  release();
  await expect(card(page, /^보고서/)).toBeVisible();
});

test("넣지 못한 까닭을 말하자마자 새로 고치면 다시 말한다", async ({ context, network: _, page, user }) => {
  await signIn(page, user);
  await openNewNote(page);
  await write(page, "글");
  await expect.poll(() => drafts(page)).toEqual([]);
  await context.route("**/api/storage/upload**", (route) => route.abort());
  await pasteFile(page, { ...REPORT, bytes: TOO_LARGE_TO_KEEP });
  await expect(page.getByRole("alert").filter({ hasText: "올리지 못했습니다" })).toBeVisible();
  await page.reload();
  await expect(lost(page)).toContainText(REPORT.name);
});
