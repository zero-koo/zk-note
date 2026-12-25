/** The desktop app moves to a new version (ADR-0006) and loses nothing: the login, the edits, the 첨부 on their way up. */

import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { Desktop } from "./desktop.ts";
import { card, drawnWidth, pasteFile } from "./files.ts";
import { test as base } from "./fixtures.ts";
import { ask, body, makeNote, onAnotherDevice, openNewNote, untilWritable, write } from "./notes.ts";
import { accountRow, signIn } from "./sign-in.ts";

const test = base.extend<{ desktop: Desktop }>({
  desktop: async ({ context }, use) => use(await Desktop.of(context)),
});

const PHOTO = { name: "사진.png", type: "image/png" };
const prompt = (page: Page) => page.getByTestId("update-prompt");
const install = (page: Page) => prompt(page).getByRole("button", { name: "지금 설치" });

/** A version comes out, and the 사용자 comes back to the app some time later. */
async function release(page: Page, desktop: Desktop, version = "0.2.160"): Promise<void> {
  desktop.released = version;
  await page.evaluate(() => {
    const now = Date.now() + 20 * 60 * 1000;
    const { now: real } = Date;
    Date.now = () => now;
    globalThis.dispatchEvent(new Event("focus"));
    Date.now = real;
  });
  await expect(prompt(page)).toContainText(`새 버전 ${version}이 있습니다`);
}

/** Lets the app go, and opens it as the new version, which is the last there is. */
async function relaunched(page: Page, desktop: Desktop): Promise<Page> {
  await expect.poll(() => desktop.steps.at(-1)).toBe("relaunched");
  expect(page.isClosed()).toBe(true);
  desktop.released = null;
  return page.context().newPage();
}

// `network` and `desktop` first: they must be there before the browser opens the app.
test.beforeEach(({ network: _, desktop: __, page, user }) => signIn(page, user));

test("켜 둔 앱이 새 버전을 알리고, 받는 동안 쓴 글과 로그인이 그대로 남는다", async ({ browser, desktop, page, user }) => {
  await openNewNote(page);
  await write(page, "받기 전에 쓴 글");
  await release(page, desktop);
  expect(desktop.steps).toEqual([]);

  const arrive = desktop.slowDownload();
  await install(page).click();
  await expect(prompt(page)).toContainText("잠시 후 앱이 다시 시작됩니다");
  await write(page, ", 받는 동안 쓴 글");
  const url = page.url();
  arrive();

  const reopened = await relaunched(page, desktop);
  expect(desktop.steps).toEqual(["downloaded", "installed", "relaunched"]);
  await reopened.goto(url);
  await expect(accountRow(reopened)).toContainText(user.name);
  await expect(body(reopened)).toHaveText("받기 전에 쓴 글, 받는 동안 쓴 글");
  await expect(prompt(reopened)).toHaveCount(0);
  await expect.poll(() => desktop.drafts).toEqual([]);
  const other = await onAnotherDevice(browser, user, reopened);
  await expect(body(other)).toHaveText("받기 전에 쓴 글, 받는 동안 쓴 글");
});

test("다 받은 순간에 쓰던 태스크 상세도 남는다", async ({ desktop, page }) => {
  const taskId = await ask(page, "mutation", "tasks:create", { title: "장보기" });
  await page.goto(`/tasks/${taskId as string}`);
  const detail = page.getByLabel(/ 상세$/u);
  await untilWritable(page, detail);
  await release(page, desktop);
  const arrive = desktop.slowDownload();
  await install(page).click();
  await detail.click();
  await page.keyboard.type("우유와 달걀");
  arrive();

  const reopened = await relaunched(page, desktop);
  await reopened.goto(`/tasks/${taskId as string}`);
  await expect(reopened.getByLabel(/ 상세$/u)).toHaveText("우유와 달걀");
});

test("연결이 끊겨 보내지 못한 글과 첨부도 다시 시작한 뒤에 한 번만 올라간다", async ({ desktop, network, page }) => {
  await release(page, desktop);
  await network.cutBackend();
  await expect(page.getByText("서버와 연결이 끊겼습니다.")).toBeVisible();
  await makeNote(page);
  await write(page, "끊긴 동안 쓴 글");
  await pasteFile(page, PHOTO);
  await expect(page.getByAltText(PHOTO.name)).toBeVisible();
  const url = page.url();
  await install(page).click();

  const reopened = await relaunched(page, desktop);
  expect(desktop.files).toHaveLength(1);
  expect(JSON.stringify(desktop.drafts)).toContain("끊긴 동안 쓴 글");
  await reopened.goto(url);
  await expect(body(reopened)).toContainText("끊긴 동안 쓴 글");
  expect(await drawnWidth(reopened, PHOTO.name)).toBe(40);

  await network.restoreBackend();
  await expect.poll(() => desktop.drafts).toEqual([]);
  await expect.poll(() => desktop.files).toEqual([]);
  expect(network.mutations.filter((name) => name === "attachments:applyCreate")).toHaveLength(1);
  await expect(reopened).toHaveURL(/\/notes\/(?!local-)/u);
  const { doc } = (await ask(reopened, "query", "notes:getBody")) as { doc: string };
  expect(doc).toContain("끊긴 동안 쓴 글");
  expect(doc).toMatch(/"attachmentId":"(?!local-)/u);
});

test("이 기기에 두지 않는 편집에 서버가 아직 답하지 않았으면 먼저 묻는다", async ({ desktop, network, page }) => {
  const projectId = await ask(page, "mutation", "projects:create", { name: "이사" });
  await page.goto(`/projects/${projectId as string}`);
  await release(page, desktop);
  await page.getByRole("main").getByRole("button", { name: "이사 메뉴" }).click();
  await page.getByRole("menuitem", { name: "색" }).click();
  network.holdAnswers();
  await page.getByRole("menuitemradio", { name: "초록" }).click();
  await expect.poll(() => network.mutations).toContain("projects:setColor");
  await install(page).click();
  await expect(prompt(page)).toContainText("지금 다시 시작하면 사라집니다");
  expect(desktop.steps).toEqual(["downloaded"]);

  network.releaseAnswers();
  await prompt(page).getByRole("button", { name: "나중에" }).click();
  await expect(prompt(page)).toHaveCount(0);
});

/** Uploads from `page` wait until the returned function is called. */
async function holdUploads(page: Page): Promise<() => void> {
  let letUp = () => {};
  const held = new Promise<void>((resolve) => {
    letUp = resolve;
  });
  await page.route("**/api/storage/upload**", (route) => held.then(() => route.continue()));
  return letUp;
}

test("첨부를 올리는 중에 다시 시작해도 다시 켜면 올라간다", async ({ desktop, network, page }) => {
  await openNewNote(page);
  await holdUploads(page);
  const uploading = page.waitForRequest("**/api/storage/upload**");
  await pasteFile(page, PHOTO);
  await uploading;
  await release(page, desktop);
  const url = page.url();
  await install(page).click();

  const reopened = await relaunched(page, desktop);
  expect(desktop.files).toHaveLength(1);
  await reopened.goto(url);
  expect(await drawnWidth(reopened, PHOTO.name)).toBe(40);
  await expect.poll(() => desktop.drafts).toEqual([]);
  await expect.poll(() => desktop.files).toEqual([]);
  expect(network.mutations.filter((name) => name === "attachments:applyCreate")).toHaveLength(1);
});

test("기기에 두지 않는 큰 첨부를 올리는 중이면 먼저 묻고, 다 올라간 뒤 설정에서 바꿀 수 있다", async ({ desktop, page }) => {
  await openNewNote(page);
  const letUp = await holdUploads(page);
  const uploading = page.waitForRequest("**/api/storage/upload**");
  await pasteFile(page, { name: "큰 영상.mov", type: "video/quicktime", bytes: 20 * 1024 * 1024 + 1 });
  await uploading;
  await release(page, desktop);
  await install(page).click();
  await expect(prompt(page)).toContainText("지금 다시 시작하면 사라집니다");
  expect(desktop.steps).toEqual(["downloaded"]);
  await prompt(page).getByRole("button", { name: "나중에" }).click();
  await expect(prompt(page)).toHaveCount(0);

  letUp();
  await expect(card(page, /^큰 영상/u)).toBeVisible();
  const url = page.url();
  await page.getByRole("button", { name: "계정 메뉴" }).click();
  await page.getByRole("menuitem", { name: "설정" }).click();
  await page.getByRole("button", { name: "지금 설치" }).click();
  const reopened = await relaunched(page, desktop);
  await reopened.goto(url);
  await expect(card(reopened, /^큰 영상/u)).toBeVisible();
});

test("미루면 앱을 다시 켜도 하루 동안 알리지 않는다", async ({ context, desktop, page }) => {
  await release(page, desktop);
  await prompt(page).getByRole("button", { name: "나중에" }).click();
  await page.close();
  desktop.released = "0.2.161";
  const reopened = await context.newPage();
  await reopened.goto("/settings");
  await expect(reopened.getByText("0.2.161")).toBeVisible();
  await expect(prompt(reopened)).toHaveCount(0);
  expect(desktop.steps).toEqual([]);
});
