/**
 * The 지난 기록 of a 노트 (ADR-0052): what was cut is found again and put back,
 * that is taken back too, and neither the 태스크 nor what another device
 * writes meanwhile comes to harm.
 */

import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { untilKept } from "./device-cache.ts";
import { picture, store } from "./files.ts";
import { test } from "./fixtures.ts";
import { expectNoFaults } from "./layout.ts";
import { ask, body, noteId, onAnotherDevice, openNewNote, saveElsewhere, untilNoteKept, write } from "./notes.ts";
import { signIn } from "./sign-in.ts";

const LONG = "여러 날 모은 회의 내용입니다. ".repeat(20).trim();
const p = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });
const doc = (...content: object[]) => ({ type: "doc", content });

const history = (page: Page) => page.getByRole("dialog", { name: "지난 기록" });
const versions = (page: Page) => history(page).getByRole("list", { name: "지난 기록" }).getByRole("button");
const preview = (page: Page) => page.getByLabel("지난 모습");
const putBack = (page: Page) => history(page).getByRole("button", { name: "이 모습으로 되돌리기" });
const saved = (page: Page) => expect(page.getByRole("status").filter({ hasText: "저장됨" })).toBeVisible();
const copies = (page: Page) => page.getByRole("link", { name: /충돌 사본/u });

async function openHistory(page: Page): Promise<void> {
  await page.getByRole("button", { name: "노트 메뉴" }).click();
  await page.getByRole("menuitem", { name: "지난 기록" }).click();
  await expect(history(page)).toBeVisible();
}

/** A big cut is kept at once, where typing is only every ten minutes. */
async function cutElsewhere(page: Page, ...before: object[]): Promise<void> {
  await saveElsewhere(page, noteId(page), doc(p(LONG), ...before));
  await expect(body(page)).toContainText(LONG);
  await saveElsewhere(page, noteId(page), doc(p("남은 글")));
  await expect(body(page)).toHaveText("남은 글");
}

test.describe("넓은 화면", () => {
  // `network` first: it must be there before the browser opens the app.
  test.beforeEach(async ({ network: _, page, user }) => {
    await signIn(page, user);
    await openNewNote(page);
  });

  test("모두 지운 글을 찾아 되돌리고, 그것을 다시 되돌린다. 태스크는 그대로 하나다", async ({ page }) => {
    await write(page, LONG);
    await page.keyboard.press("Enter");
    await page.keyboard.type("[ ] 장보기");
    const box = body(page).locator('li[data-task-id]:not([data-task-id^="local-"])');
    await expect(box).toHaveCount(1);
    const taskId = await box.getAttribute("data-task-id");
    await saved(page);
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("Backspace");
    await page.keyboard.type("실수로 지움");
    await saved(page);
    await ask(page, "mutation", "tasks:updateStatus", { taskId, status: "done" });

    await openHistory(page);
    await expect(versions(page)).toHaveCount(1);
    await expect(preview(page)).toContainText(LONG);
    await expect(preview(page).getByRole("checkbox", { name: /장보기/u })).toBeChecked();
    await putBack(page).click();

    await expect(history(page)).toHaveCount(0);
    await expect(page.getByText("모습으로 되돌렸습니다")).toBeVisible();
    await expect(body(page)).toContainText(LONG);
    await expect(body(page).getByRole("checkbox", { name: /장보기/u })).toBeChecked();
    const tasks = (await ask(page, "query", "tasks:forNote")) as object[];
    expect(tasks).toMatchObject([{ _id: taskId, title: "장보기", status: "done" }]);

    await page.getByRole("button", { name: "지난 기록 열기" }).click();
    await expect(versions(page)).toHaveCount(2);
    await expect(preview(page)).toHaveText("실수로 지움");
    await putBack(page).click();
    await expect(body(page)).toHaveText("실수로 지움");
    await write(page, ", 이어서 쓴다");
    await saved(page);
    await expect(copies(page)).toHaveCount(0);
  });

  test("끊긴 채 고치던 기기의 글은 충돌 사본에, 먼저 저장한 글은 지난 기록에 남는다", async ({
    browser,
    page,
    user,
    network,
  }) => {
    await cutElsewhere(page);
    const other = await onAnotherDevice(browser, user, page);
    await expect(body(other)).toHaveText("남은 글");
    await network.cutBackend();
    await write(page, ", 끊긴 기기에서");
    await write(other, ", 다른 기기에서");
    await saved(other);

    await openHistory(other);
    await expect(preview(other)).toHaveText(LONG);
    await putBack(other).click();
    await expect(body(other)).toHaveText(LONG);
    await openHistory(other);
    await expect(preview(other)).toHaveText("남은 글, 다른 기기에서");
    await network.restoreBackend();

    await expect(body(page)).toHaveText(LONG);
    await copies(page).first().click();
    await expect(body(page)).toHaveText("남은 글, 끊긴 기기에서");
  });

  test("지난 기록에만 있는 첨부를 보고, 되돌리면 노트에 다시 보인다", async ({ page }) => {
    const file = { name: "사진.png", type: "image/png", body: await picture(page) };
    await cutElsewhere(page, { type: "attachment", attrs: { attachmentId: await store(page, file) } });

    await openHistory(page);
    await expect(preview(page).getByRole("img", { name: "사진.png" })).toBeVisible();
    await putBack(page).click();
    await expect(body(page).getByRole("img", { name: "사진.png" })).toBeVisible();
  });

  test("본 기록은 끊겨도 보이고, 되돌리기는 연결을 기다린다", async ({ page, network }) => {
    await cutElsewhere(page);
    await openHistory(page);
    await expect(preview(page)).toHaveText(LONG);
    await untilKept(page, "noteVersions:get", LONG);
    await untilKept(page, "noteVersions:list", "savedAt");
    await untilNoteKept(page, "남은 글");
    await network.cutBackend();
    await page.reload();

    await openHistory(page);
    await expect(preview(page)).toHaveText(LONG);
    await expect(putBack(page)).toBeDisabled();
    await network.restoreBackend();
    await expect(putBack(page)).toBeEnabled();
    // Nor while it is only lost for now, with the app still open.
    await network.cutBackend();
    await expect(putBack(page)).toBeDisabled();
  });

  test("못 보낸 글이 있으면 그 글을 저장할 때까지 되돌리지 않고, 그 글도 지난 기록에 남는다", async ({ page, network }) => {
    await cutElsewhere(page);
    network.holdMutations();
    await write(page, ", 방금 쓴 글");
    await openHistory(page);
    await expect(preview(page)).toHaveText(LONG);
    await expect(putBack(page)).toBeDisabled();
    await expect(history(page)).toContainText("방금 고친 글을 저장하면 되돌릴 수 있습니다.");
    network.releaseMutations();
    await putBack(page).click();

    await expect(body(page)).toHaveText(LONG);
    await openHistory(page);
    await expect(preview(page)).toHaveText("남은 글, 방금 쓴 글");
    await expect(copies(page)).toHaveCount(0);
  });

  test("보는 동안 새 기록이 생겨도 보던 것이 그대로다", async ({ page }) => {
    await cutElsewhere(page);
    await openHistory(page);
    await expect(preview(page)).toHaveText(LONG);
    await saveElsewhere(page, noteId(page), doc(p("다른 글로 ".repeat(30).trim())));
    await saveElsewhere(page, noteId(page), doc(p("또 지움")));
    await expect(versions(page)).toHaveCount(2);
    await expect(preview(page)).toHaveText(LONG);
  });

  test("고친 적이 없는 노트에는 없다고 알린다", async ({ page }) => {
    await openHistory(page);
    await expect(history(page)).toContainText("아직 지난 기록이 없습니다");
    await page.keyboard.press("Escape");
    await expect(history(page)).toHaveCount(0);
  });
});

test.describe("휴대폰", () => {
  test.use({ hasTouch: true, isMobile: true });

  test("목록에서 하나를 골라 보고 돌아가고 되돌린다", async ({ page, user }) => {
    await signIn(page, user);
    await openNewNote(page);
    await cutElsewhere(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await openHistory(page);
    await expect(preview(page)).toHaveCount(0);
    await expectNoFaults(page, "지난 기록의 목록");
    await page.setViewportSize({ width: 390, height: 844 });
    // On the wide screens of that check the newest was chosen.
    await history(page).getByRole("button", { name: "목록" }).click();
    await versions(page).click();
    await expect(preview(page)).toHaveText(LONG);
    await expectNoFaults(page, "지난 모습");
    await page.setViewportSize({ width: 390, height: 844 });
    await history(page).getByRole("button", { name: "목록" }).click();
    await versions(page).click();
    await putBack(page).click();
    await expect(body(page)).toHaveText(LONG);
  });
});
