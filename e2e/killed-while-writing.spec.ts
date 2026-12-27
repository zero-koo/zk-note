/** What was typed or shared and not saved yet, when Chrome is killed before it writes localStorage to disk (zk-note#203). */

import { expect, type Page, type TestInfo } from "@playwright/test";
import { type OwnBrowser, openBrowser, reopenKilled } from "./browser.ts";
import { test } from "./fixtures.ts";
import { ask } from "./notes.ts";
import { letPass } from "./pause.ts";
import { signIn } from "./sign-in.ts";

/** What the app is allowed to lose of what was typed last. */
const KEPT_WITHIN_MS = 1000;
/** Longer than Chrome takes to write what a page put in localStorage first, which nothing on the page tells. */
const ON_DISK_MS = 8000;

const field = (page: Page) => page.getByLabel("적을 글");
const comment = (page: Page) => page.getByRole("textbox", { name: "댓글" });
const profileOf = (testInfo: TestInfo) => testInfo.outputPath("profile");

let own: OwnBrowser;
test.beforeEach(async ({ baseURL, user }, testInfo) => {
  own = await openBrowser(profileOf(testInfo), baseURL);
  await signIn(own.page, user);
});
test.afterEach(() => own.context.close());

test("공유한 글은 칸에 채워진 뒤에 크롬이 죽어도 남는다", async ({ baseURL, user }, testInfo) => {
  await own.page.evaluate(async () => {
    const cache = await caches.open("zk-note-shared");
    await cache.put("/shared/1", Response.json({ title: "", text: "공유한 글", url: "" }));
  });
  await own.page.goto("/tasks");
  await expect(field(own.page)).toHaveValue("공유한 글");
  const left = () => own.page.evaluate(async () => (await (await caches.open("zk-note-shared")).keys()).length);
  await expect.poll(left).toBe(0);
  own = await reopenKilled(own, profileOf(testInfo), baseURL, user);
  await own.page.goto("/write");
  await expect(field(own.page)).toHaveValue("공유한 글");
});

test("적기와 댓글에 치던 글은 멈추고 1초 뒤에 크롬이 죽어도 남는다", async ({ baseURL, user }, testInfo) => {
  const taskId = (await ask(own.page, "mutation", "tasks:create", { title: "우유" })) as string;
  await own.page.goto("/write");
  await expect(field(own.page)).toBeEnabled();
  await field(own.page).pressSequentially("치던 글");
  await own.page.goto(`/tasks/${taskId}`);
  await expect(comment(own.page)).toBeEnabled();
  await comment(own.page).pressSequentially("치던 댓글");
  await letPass(own.page, KEPT_WITHIN_MS);

  own = await reopenKilled(own, profileOf(testInfo), baseURL, user);
  await own.page.goto("/write");
  await expect(field(own.page)).toHaveValue("치던 글");
  await own.page.goto(`/tasks/${taskId}`);
  await expect(comment(own.page)).toHaveValue("치던 댓글");
});

test("두 탭에서 쓰던 글을 저장하거나 비우고 크롬이 죽어도 되살아나지 않는다", async ({ baseURL, user }, testInfo) => {
  const taskId = (await ask(own.page, "mutation", "tasks:create", { title: "우유" })) as string;
  const other = await own.context.newPage();
  await other.goto("/write");
  await field(other).fill("저장할 글");
  await own.page.goto(`/tasks/${taskId}`);
  await comment(own.page).fill("비울 댓글");
  await letPass(own.page, ON_DISK_MS);
  await comment(own.page).fill("");
  await own.page.goto("/write");
  await expect(field(own.page)).toHaveValue("저장할 글");
  await own.page.getByRole("button", { name: "저장", exact: true }).click();
  await expect(field(other)).toHaveValue("");
  await letPass(other, KEPT_WITHIN_MS);

  own = await reopenKilled(own, profileOf(testInfo), baseURL, user);
  await own.page.goto("/write");
  await expect(field(own.page)).toHaveValue("");
  await own.page.goto(`/tasks/${taskId}`);
  await expect(comment(own.page)).toHaveValue("");
});
