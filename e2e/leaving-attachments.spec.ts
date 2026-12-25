/** A file still on its way into a 노트 when the page or the app goes (ADR-0026, zk-note#101). */

import type { BrowserContext, Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { Desktop } from "./desktop.ts";
import { drafts, holdNextWrite } from "./device-cache.ts";
import { card, pasteFile } from "./files.ts";
import { test } from "./fixtures.ts";
import type { Network } from "./network.ts";
import { ask, body, makeNote, noteId, openNewNote, saveElsewhere, write } from "./notes.ts";
import { letPass } from "./pause.ts";
import { chooseLogout, logOut, signIn, unsentDialog } from "./sign-in.ts";

const TOO_LARGE_TO_KEEP = 20 * 1024 * 1024 + 1;
const REPORT = { name: "보고서.pdf", type: "application/pdf" };
const lost = (page: Page) => page.getByRole("alert").filter({ hasText: "들어가지 못한 파일" });
/** No upload gets through until the returned function is called, or ends there when it is told to fail them. */
async function holdUploads(context: BrowserContext): Promise<(how?: "fail") => void> {
  let release: (how?: "fail") => void = () => {};
  const released = new Promise<"fail" | undefined>((resolve) => {
    release = resolve;
  });
  await context.route("**/api/storage/upload**", async (route) => {
    const how = await released;
    await (how === "fail" ? route.abort() : route.continue()).catch(() => {});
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
    asked += 1;
    void dialog.accept();
  });
  // While it asks, the page may still finish keeping the file, which then goes into the 노트 after all.
  await holdNextWrite(page, "files");
  await Promise.all([
    page.waitForEvent("load"),
    body(page).evaluate((root, { name, type }) => {
      const clipboardData = new DataTransfer();
      clipboardData.items.add(new File([new Uint8Array(200_000)], name, { type }));
      root.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
      globalThis.location.reload();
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
  await expect(card(other, /^보고서/u)).toBeVisible();
  await expect.poll(() => drafts(other)).toEqual([]);
  await other.reload();
  await expect(card(other, /^보고서/u)).toBeVisible();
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
  await letPass(page, 500).catch(() => {});
  expect(page.isClosed()).toBe(false);
  arrive();
  await quitting;
  expect(desktop.files).toHaveLength(1);

  const reopened = await context.newPage();
  await reopened.goto(url);
  await expect(card(reopened, /^보고서/u)).toBeVisible();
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
  await expect(card(page, /^보고서/u)).toBeVisible();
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

const uploading = (page: Page) => body(page).getByText("올리는 중…");
const notPutIn = (page: Page) => page.getByRole("alert").filter({ hasText: "다른 화면으로 간 뒤에" });
/** The 노트's blocks as the server has them. */
const savedBlocks = async (page: Page, note: string): Promise<string[]> => {
  const { doc } = (await ask(page, "query", "notes:getBody", { noteId: note })) as { doc: string };
  return (JSON.parse(doc) as { content: { type: string }[] }).content.map(({ type }) => type);
};

/** A 노트 left for another screen while a file goes up. */
async function leaveWhileUploading(
  context: BrowserContext,
  page: Page,
): Promise<{ note: string; release: (how?: "fail") => void }> {
  await openNewNote(page);
  await write(page, "글");
  await expect.poll(() => drafts(page)).toEqual([]);
  const note = noteId(page);
  const release = await holdUploads(context);
  await pasteFile(page, { ...REPORT, bytes: TOO_LARGE_TO_KEEP });
  await expect(uploading(page)).toBeVisible();
  await toTasks(page);
  return { note, release };
}
async function toTasks(page: Page): Promise<void> {
  await page.getByRole("link", { name: "태스크", exact: true }).first().click();
  await expect(body(page)).toHaveCount(0);
}

test("올리는 중에 다른 화면으로 가도 파일이 노트에 들어간다", async ({ context, network: _, page, user }) => {
  await signIn(page, user);
  const { note, release } = await leaveWhileUploading(context, page);
  release();
  await expect.poll(() => savedBlocks(page, note)).toEqual(["paragraph", "attachment"]);
  await expect.poll(() => drafts(page)).toEqual([]);
  await page.goto(`/notes/${note}`);
  await expect(card(page, /^보고서/u)).toBeVisible();
  await expect(body(page)).toContainText("글");
  await expect(lost(page)).toHaveCount(0);
});

test("올리는 중에 나갔다 돌아오면 올리는 중인 것이 보이고, 그동안 쓴 글과 함께 남는다", async ({
  context,
  network: _,
  page,
  user,
}) => {
  await signIn(page, user);
  const { note, release } = await leaveWhileUploading(context, page);
  await page.goBack();
  await expect(uploading(page)).toBeVisible();
  await body(page).locator("p").first().click();
  await page.keyboard.press("End");
  await page.keyboard.type(" 더 쓴 글");
  release();
  await expect(card(page, /^보고서/u)).toHaveCount(1);
  await expect.poll(async () => (await savedBlocks(page, note)).filter((type) => type === "attachment")).toHaveLength(1);
  await expect.poll(() => drafts(page)).toEqual([]);
  await page.reload();
  await expect(body(page)).toContainText("글 더 쓴 글");
  await expect(card(page, /^보고서/u)).toHaveCount(1);
});

test("나간 사이 다른 기기가 고친 글에도 충돌 사본 없이 들어간다", async ({ context, network: _, page, user }) => {
  await signIn(page, user);
  const { note, release } = await leaveWhileUploading(context, page);
  const line = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });
  await saveElsewhere(page, note, { type: "doc", content: [line("글"), line("다른 기기의 글")] });
  release();
  await expect.poll(() => savedBlocks(page, note)).toEqual(["paragraph", "attachment", "paragraph"]);
  await expect(page.getByText("충돌 사본")).toHaveCount(0);
});

test("나간 뒤에 올리지 못하면 어디서든 말한다", async ({ context, network: _, page, user }) => {
  await signIn(page, user);
  const { note, release } = await leaveWhileUploading(context, page);
  release("fail");
  await expect(notPutIn(page)).toContainText("보고서.pdf 을(를) 올리지 못했습니다");
  await notPutIn(page).getByRole("link", { name: "노트 열기" }).click();
  await expect(page).toHaveURL(new RegExp(note, "u"));
  await notPutIn(page).getByRole("button", { name: "닫기" }).click();
  await expect(notPutIn(page)).toHaveCount(0);
});

for (const gone of ["휴지통에 간", "완전히 지워진"]) {
  test(`${gone} 노트에는 넣지 못했다고 말한다`, async ({ context, network: _, page, user }) => {
    await signIn(page, user);
    const { note, release } = await leaveWhileUploading(context, page);
    await ask(page, "mutation", gone === "휴지통에 간" ? "notes:trash" : "notes:remove", { noteId: note });
    release();
    await expect(notPutIn(page)).toContainText(REPORT.name);
    await expect(notPutIn(page)).toContainText(gone === "휴지통에 간" ? "휴지통에 있습니다" : "지워졌을 수 있습니다");
    await expect(page.getByRole("link", { name: "태스크", exact: true }).first()).toBeVisible();
    await page.reload();
    await expect(lost(page)).toContainText(REPORT.name);
  });
}

test("끊긴 채 넣은 파일도 바로 나가도 들어간다", async ({ context, network, page, user }) => {
  const desktop = await Desktop.of(context);
  await signIn(page, user);
  await openNewNote(page);
  await write(page, "글");
  await expect.poll(() => desktop.drafts).toEqual([]);
  const note = noteId(page);
  await network.cutBackend();
  const arrive = desktop.slowFiles();
  await pasteFile(page, { ...REPORT, bytes: 1000 });
  await expect(uploading(page)).toBeVisible();
  await toTasks(page);
  arrive();
  await expect.poll(() => desktop.drafts.length).toBe(2);
  await page.goBack();
  await expect(card(page, /^보고서/u)).toBeVisible();
  await network.restoreBackend();
  await expect.poll(() => savedBlocks(page, note)).toContain("attachment");
});

test("올리던 파일 둘을 두고 나가도 둘 다 들어간다", async ({ context, network: _, page, user }) => {
  await signIn(page, user);
  await openNewNote(page);
  await write(page, "글");
  await expect.poll(() => drafts(page)).toEqual([]);
  const note = noteId(page);
  const release = await holdUploads(context);
  await pasteFile(page, { ...REPORT, bytes: TOO_LARGE_TO_KEEP });
  await pasteFile(page, { ...REPORT, name: "부록.pdf", bytes: TOO_LARGE_TO_KEEP });
  await expect(uploading(page)).toHaveCount(2);
  await toTasks(page);
  release();
  await expect.poll(() => savedBlocks(page, note)).toEqual(["paragraph", "attachment", "attachment"]);
  await page.goBack();
  await expect(card(page, /^(?:보고서|부록)/u)).toHaveCount(2);
});

test("다른 탭이 큰 파일을 올리는 중이면 로그아웃하기 전에 묻고, 그래도 나가면 다시 로그인했을 때 말한다", async ({
  context,
  network: _,
  page,
  user,
}) => {
  await signIn(page, user);
  await openNewNote(page);
  await write(page, "글");
  await expect.poll(() => drafts(page)).toEqual([]);
  const other = await context.newPage();
  await other.goto("/tasks");
  await expect(other.getByRole("textbox", { name: "새 태스크" })).toBeEnabled();
  let release = await holdUploads(context);
  const attach = async () => {
    await pasteFile(page, { ...REPORT, bytes: TOO_LARGE_TO_KEEP });
    await expect(body(page).getByText("올리는 중…")).toBeVisible();
  };

  await attach();
  await chooseLogout(other);
  await expect(unsentDialog(other)).toBeVisible();
  await unsentDialog(other).getByRole("button", { name: "취소" }).click();
  release();
  await expect(card(page, /^보고서/u)).toBeVisible();

  release = await holdUploads(context);
  await attach();
  await chooseLogout(other);
  await logOut(other, () => unsentDialog(other).getByRole("button", { name: "남겨 두고 로그아웃" }).click());
  release();
  await signIn(other, user);
  await expect(lost(other)).toContainText(REPORT.name);
});

/** Opens a 노트 the server refuses to make. */
async function makeRefusedNote(page: Page, network: Network): Promise<void> {
  await page.clock.install();
  network.refuse("notes:applyCreate");
  await makeNote(page);
}

/** Gives it up in 「확인할 것」. `before` is called once it is there. */
async function giveUpRefusedNote(page: Page, network: Network, before = () => {}): Promise<void> {
  const toCheck = page.getByRole("button", { name: /^확인할 것/u });
  await expect(async () => {
    // Past the wait before the next retry, which starts at the answer. Hurried on without one, the upload runs out of time.
    await expect.poll(() => network.unanswered).toBe(0);
    await page.clock.fastForward(30_000);
    await expect(toCheck).toBeVisible({ timeout: 1000 });
  }).toPass();
  await toCheck.click();
  before();
  await page.getByRole("list", { name: "확인할 것" }).getByRole("button", { name: "버리기" }).click();
  await expect(toCheck).toHaveCount(0);
}

/** Loads the page anew, which must not ask, and finds nothing told of the file. */
async function reloadsWithoutAsking(page: Page): Promise<void> {
  let asked = 0;
  page.on("dialog", (dialog) => {
    asked += 1;
    void dialog.accept();
  });
  await expect.poll(() => drafts(page)).toEqual([]);
  await expect(notPutIn(page)).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("button", { name: "새 노트", exact: true })).toBeVisible();
  expect(asked).toBe(0);
  await expect(lost(page)).toHaveCount(0);
}

test("만들지 못한 노트를 버리면 다 올린 큰 파일도 버려져, 새로 고쳐도 묻지 않는다", async ({ network, page, user }) => {
  await signIn(page, user);
  await makeRefusedNote(page, network);
  const uploaded = page.waitForResponse("**/api/storage/upload**");
  await pasteFile(page, { ...REPORT, bytes: TOO_LARGE_TO_KEEP });
  await uploaded;
  await expect(uploading(page)).toBeVisible();
  await giveUpRefusedNote(page, network);
  await reloadsWithoutAsking(page);
});

test("만들지 못한 노트를 나간 뒤에 버리면 올리던 큰 파일이 멈추고, 새로 고쳐도 묻지 않는다", async ({
  context,
  network,
  page,
  user,
}) => {
  await signIn(page, user);
  await holdUploads(context);
  await makeRefusedNote(page, network);
  const started = page.waitForRequest("**/api/storage/upload**");
  await pasteFile(page, { ...REPORT, bytes: TOO_LARGE_TO_KEEP });
  const upload = await started;
  await toTasks(page);
  await giveUpRefusedNote(page, network, () => expect(upload.failure()).toBeNull());
  await expect.poll(() => upload.failure()).not.toBeNull();
  await reloadsWithoutAsking(page);
});
