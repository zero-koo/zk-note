/**
 * 첨부 put in out of the server's reach (ADR-0026, zk-note#20): the file waits
 * on this device, survives a restart, and goes up once. As in
 * `offline-notes.spec.ts`, only the backend is cut.
 */

import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { drafts } from "./device-cache";
import { card, drawnWidth, filesToUpload, holdUploads, pasteFile, shown, untilUploaded } from "./files";
import { expect, test } from "./fixtures";
import type { Network } from "./network";
import { ask, body, makeNote, noteId, onAnotherDevice, openNewNote, write } from "./notes";
import { chooseLogout, logOut, loginButton, signIn, unsentDialog } from "./sign-in";

const MB = 1024 * 1024;
const PHOTO = { name: "사진.png", type: "image/png" };
const MINUTES = { name: "회의록.txt", type: "text/plain", content: "회의 내용" };
const count = (network: Network, name: string) => network.mutations.filter((sent) => sent === name).length;
const cut = async (page: Page, network: Network) => {
  await network.cutBackend();
  await expect(page.getByText("서버와 연결이 끊겼습니다.")).toBeVisible();
};
const LOCAL_ID = /"local-/;
const servedBody = async (page: Page) => ((await ask(page, "query", "notes:getBody")) as { doc: string }).doc;
const attachmentIds = (doc: string) =>
  (JSON.parse(doc).content as { type: string; attrs?: { attachmentId: string } }[]).flatMap(({ type, attrs }) =>
    type === "attachment" ? [attrs!.attachmentId] : [],
  );

// `network` first: it must be there before the browser opens the app.
test.beforeEach(({ network: _, page, user }) => signIn(page, user));

test("새 노트에 넣은 이미지와 파일이 껐다 켜도 보이고, 연결되면 한 번만 올라간다", async ({
  browser,
  page,
  user,
  network,
}) => {
  await cut(page, network);
  await makeNote(page);
  await pasteFile(page, PHOTO);
  await expect(page.getByAltText(PHOTO.name)).toBeVisible();
  await pasteFile(page, MINUTES);
  await expect(card(page, /^회의록/)).toBeVisible();

  await page.reload();
  await expect(page.getByAltText(PHOTO.name)).toBeVisible();
  expect(await drawnWidth(page, PHOTO.name)).toBe(40);
  const saving = page.waitForEvent("download");
  await card(page, /^회의록/).click();
  expect(await readFile(await (await saving).path(), "utf8")).toBe(MINUTES.content);
  expect(await filesToUpload(page)).toHaveLength(2);

  let downloads = 0;
  page.on("request", (request) => {
    if (request.method() === "GET" && request.url().includes("/api/storage/")) downloads++;
  });
  await network.restoreBackend();
  await expect.poll(() => drafts(page)).toEqual([]);
  await untilUploaded(page);
  const doc = await servedBody(page);
  expect(doc).not.toMatch(LOCAL_ID);
  expect(attachmentIds(doc)).toHaveLength(2);
  expect(count(network, "attachments:applyCreate")).toBe(2);
  // What was here is kept, not fetched back.
  await page.reload();
  expect(await drawnWidth(page, PHOTO.name)).toBe(40);
  expect(downloads).toBe(0);

  const other = await onAnotherDevice(browser, user, page);
  await expect(other.getByAltText(PHOTO.name)).toBeVisible();
  expect(await drawnWidth(other, PHOTO.name)).toBe(40);
  await expect(card(other, /^회의록/)).toBeVisible();
});

test("올라가는 동안 이미지가 깜박이지 않고 커서가 그대로다", async ({ page, network }) => {
  await openNewNote(page);
  await write(page, "사진 위의 글");
  await cut(page, network);
  await pasteFile(page, PHOTO);
  await expect(page.getByAltText(PHOTO.name)).toBeVisible();
  await pasteFile(page, MINUTES);
  await expect(card(page, /^회의록/)).toBeEnabled();
  await body(page).locator("p").first().click();
  await page.keyboard.press("End");
  await page.keyboard.press("ArrowLeft");
  await page.evaluate(() => {
    const seen: string[] = [];
    const shown = document.querySelector(".note-body img");
    const look = () => {
      const img = document.querySelector<HTMLImageElement>(".note-body img");
      const caret = getSelection()?.getRangeAt(0);
      const now = JSON.stringify({
        isSameImage: img === shown,
        width: img?.naturalWidth,
        text: document.querySelector(".note-body")?.textContent,
        height: document.querySelector(".note-body")?.getBoundingClientRect().height,
        focused: document.activeElement?.getAttribute("aria-label"),
        caret: [caret?.startContainer.textContent, caret?.startOffset],
      });
      if (seen.at(-1) !== now) seen.push(now);
      requestAnimationFrame(look);
    };
    look();
    Object.assign(window, { seenFrames: seen });
  });

  await network.restoreBackend();
  await expect.poll(() => drafts(page)).toEqual([]);
  await expect(body(page).locator("[data-attachment-id]").first()).not.toHaveAttribute("data-attachment-id", /^local-/);
  await expect(card(page, /^회의록/)).toHaveAttribute("title", "원본 열기");
  const seen = await page.evaluate(() => (window as unknown as { seenFrames: string[] }).seenFrames);
  expect(seen).toHaveLength(1);
});

test("답을 받기 전에 꺼져도 첨부는 하나다", async ({ page, network }) => {
  await openNewNote(page);
  await expect.poll(() => drafts(page)).toEqual([]);
  await cut(page, network);
  await pasteFile(page, PHOTO);
  await expect(page.getByAltText(PHOTO.name)).toBeVisible();
  await network.restoreBackend();
  // The file gets through, the answer to what makes it an 첨부 does not.
  await page.route("**/api/storage/upload**", async (route) => {
    const answer = await route.fetch();
    network.holdAnswers();
    await route.fulfill({ response: answer });
  });
  await expect.poll(() => count(network, "attachments:applyCreate")).toBe(1);
  await page.reload();
  network.releaseAnswers();
  await expect.poll(() => drafts(page)).toEqual([]);
  expect(count(network, "attachments:applyCreate")).toBe(2);
  const [id, ...others] = attachmentIds(await servedBody(page));
  expect(others).toEqual([]);
  expect(await ask(page, "query", "attachments:get", { attachmentId: id })).toMatchObject({ fileName: PHOTO.name });
});

test("20MB 를 넘는 파일은 연결 없이 넣으면 바로 이유를 말하고, 연결되면 들어간다", async ({ page, network }) => {
  await openNewNote(page);
  await cut(page, network);
  await pasteFile(page, { name: "큰 영상.mov", type: "video/quicktime", bytes: 20 * MB + 1 });
  await expect(page.getByRole("alert").filter({ hasText: "큰 영상.mov" })).toContainText(
    "20MB 를 넘는 파일은 연결돼 있을 때만",
  );
  await expect(body(page).locator("[data-attachment-id], .attachment-uploading")).toHaveCount(0);
  await pasteFile(page, { name: "꼭 맞는 영상.mov", type: "video/quicktime", bytes: 20 * MB });
  await expect(card(page, /^꼭 맞는 영상/)).toContainText("20.0 MB");
  await expect(page.getByRole("alert").filter({ hasText: "큰 영상.mov" })).toHaveCount(0);

  await network.restoreBackend();
  await untilUploaded(page);
  await pasteFile(page, { name: "큰 영상.mov", type: "video/quicktime", bytes: 20 * MB + 1 });
  await expect(card(page, /^큰 영상/)).toBeVisible();
  expect(count(network, "attachments:create")).toBe(1);
});

test("올리지 못한 첨부가 있으면 로그아웃 전에 묻고, 버리면 파일도 지운다", async ({ page, network }) => {
  await openNewNote(page);
  await expect.poll(() => drafts(page)).toEqual([]);
  await cut(page, network);
  await pasteFile(page, PHOTO);
  await expect(page.getByAltText(PHOTO.name)).toBeVisible();
  await expect(page.getByText("보내지 못한 편집 2개가 이 기기에 있습니다.")).toBeVisible();
  await chooseLogout(page);
  await expect(unsentDialog(page)).toBeVisible();
  expect(await filesToUpload(page)).toHaveLength(1);
  await logOut(page, () => unsentDialog(page).getByRole("button", { name: "버리고 로그아웃" }).click());
  await expect(loginButton(page)).toBeVisible();
  expect(await filesToUpload(page)).toEqual([]);
});

test("남겨 두고 로그아웃하면 다시 로그인했을 때 올라간다", async ({ page, user, network }) => {
  await openNewNote(page);
  const id = noteId(page);
  await cut(page, network);
  await pasteFile(page, PHOTO);
  await expect(page.getByAltText(PHOTO.name)).toBeVisible();
  await chooseLogout(page);
  await logOut(page, () => unsentDialog(page).getByRole("button", { name: "남겨 두고 로그아웃" }).click());
  await expect(loginButton(page)).toBeVisible();
  await network.restoreBackend();
  await signIn(page, user);
  await page.goto(`/notes/${id}`);
  await expect(shown(page, PHOTO.name)).toBeVisible();
  await expect.poll(() => drafts(page)).toEqual([]);
  expect(attachmentIds(await servedBody(page))).toHaveLength(1);
});

test("기기에 두지 않는 큰 첨부를 올리는 중이면 로그아웃 전에 묻고, 취소하면 마저 올라간다", async ({ page }) => {
  await openNewNote(page);
  const letUp = await holdUploads(page);
  const uploading = page.waitForRequest("**/api/storage/upload**");
  await pasteFile(page, { name: "큰 영상.mov", type: "video/quicktime", bytes: 20 * MB + 1 });
  await uploading;
  await expect.poll(() => drafts(page)).toEqual([]);

  await chooseLogout(page);
  await expect(unsentDialog(page)).toContainText("이 기기에 두지 못하고 올리는 중인 첨부는 남지 않습니다");
  await unsentDialog(page).getByRole("button", { name: "취소" }).click();
  letUp();
  await expect(card(page, /^큰 영상/)).toBeVisible();
  await expect.poll(() => drafts(page)).toEqual([]);

  await logOut(page);
  await expect(loginButton(page)).toBeVisible();
});
