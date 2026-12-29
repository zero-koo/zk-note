/** Exporting a 노트 as .md out of the server's reach (ADR-0024), and on an iPad, where it goes to the share sheet. */

import { readFile } from "node:fs/promises";
import type { Download, Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { untilKept } from "./device-cache.ts";
import { test } from "./fixtures.ts";
import { ask, body, makeNote, noteId, openNewNote, saveElsewhere, untilNoteKept, untilWritable, write } from "./notes.ts";
import { signIn } from "./sign-in.ts";

const OFFLINE = "연결이 없어 이 노트를 내보내지 못했습니다";
const lost = (page: Page) =>
  page.getByText(/서버와 연결이 끊겼습니다|서버에 연결되지 않아 마지막으로 본 내용을 보여 줍니다/u);

async function chooseExport(page: Page, menu = "노트 메뉴"): Promise<void> {
  await page.getByLabel(menu, { exact: true }).click();
  await page.getByRole("menuitem", { name: "마크다운으로 내보내기" }).click();
}

function downloadsOf(page: Page): Download[] {
  const downloads: Download[] = [];
  page.on("download", (download) => downloads.push(download));
  return downloads;
}
const textOf = async (download: Download) => readFile(await download.path(), "utf8");

const checkbox = (taskId: unknown) => ({
  type: "taskList",
  content: [{ type: "taskItem", attrs: { taskId }, content: [{ type: "paragraph" }] }],
});

/** Opens a new 노트 that shows the 태스크 "짐 싸기". */
async function openWithTask(page: Page): Promise<void> {
  await openNewNote(page);
  const taskId = await ask(page, "mutation", "tasks:create", { title: "짐 싸기" });
  await saveElsewhere(page, noteId(page), {
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text: "이사 준비" }] }, checkbox(taskId)],
  });
  await expect(body(page)).toContainText("짐 싸기");
  await untilKept(page, "tasks:lookup", "짐 싸기");
  await untilNoteKept(page, "이사 준비");
}

test.describe("연결이 없을 때 내보내기", () => {
  // `network` first: it must be there before the browser opens the app.
  test.beforeEach(({ network: _, page, user }) => signIn(page, user));

  test("이 기기에 다 있는 노트는 못 보낸 편집까지 담아 저장한다", async ({ page, network }) => {
    await openWithTask(page);
    await network.cutBackend();
    await expect(lost(page)).toBeVisible();
    await page.getByLabel("노트 제목").fill("이사");

    const fromNote = page.waitForEvent("download");
    await chooseExport(page);
    expect((await fromNote).suggestedFilename()).toBe("이사.md");
    expect(await textOf(await fromNote)).toBe("이사 준비\n\n- [ ] 짐 싸기\n");

    // The same after opening the app anew, from the sidebar.
    await page.reload();
    await expect(lost(page)).toBeVisible();
    const fromSidebar = page.waitForEvent("download");
    await chooseExport(page, "이사 메뉴");
    expect((await fromSidebar).suggestedFilename()).toBe("이사.md");
    expect(await textOf(await fromSidebar)).toBe("이사 준비\n\n- [ ] 짐 싸기\n");
  });

  test("연결 없이 만든 노트와 태스크도 저장한다", async ({ page, network }) => {
    await network.cutBackend();
    await expect(lost(page)).toBeVisible();
    await makeNote(page);
    await page.getByLabel("노트 제목").fill("이사");
    await write(page, "[] 짐 싸기");
    await expect(body(page).locator("li[data-task-id^='local-']")).toHaveCount(1);

    const fromNote = page.waitForEvent("download");
    await chooseExport(page);
    expect((await fromNote).suggestedFilename()).toBe("이사.md");
    expect(await textOf(await fromNote)).toBe("- [ ] 짐 싸기\n");

    await page.goto("/calendar");
    const fromSidebar = page.waitForEvent("download");
    await chooseExport(page, "이사 메뉴");
    expect(await textOf(await fromSidebar)).toBe("- [ ] 짐 싸기\n");
  });

  test("연 적 없는 노트는 내보낼 수 없다고 알리고, 연결된 뒤에도 저장하지 않는다", async ({ page, network }) => {
    const downloads = downloadsOf(page);
    await ask(page, "mutation", "notes:create", { title: "안 열어 본 노트" });
    await expect(page.getByRole("link", { name: "안 열어 본 노트" })).toBeVisible();

    await network.cutBackend();
    await expect(lost(page)).toBeVisible();
    await chooseExport(page, "안 열어 본 노트 메뉴");
    await expect(page.getByRole("alert")).toContainText(OFFLINE);

    await network.restoreBackend();
    await expect(lost(page)).toBeHidden();
    // Answers of the server arrive again, and one to the export would by now.
    await openNewNote(page);
    await write(page, "이어진 뒤");
    await expect(page.getByRole("status").filter({ hasText: "저장됨" })).toBeVisible();
    expect(downloads).toEqual([]);

    const download = page.waitForEvent("download");
    await chooseExport(page, "안 열어 본 노트 메뉴");
    expect((await download).suggestedFilename()).toBe("안 열어 본 노트.md");
    await expect(page.getByRole("alert")).toHaveCount(0);
  });

  test("내보내는 도중에 끊겨도 이 기기에 다 있으면 저장한다", async ({ page, network }) => {
    await openWithTask(page);
    network.holdAnswersOnceAsked("notes:get");
    const download = page.waitForEvent("download");
    await chooseExport(page, "제목 없음 메뉴");
    await expect.poll(() => network.isHoldingAnswers).toBe(true);
    await network.cutBackend();
    network.releaseAnswers();
    expect(await textOf(await download)).toBe("이사 준비\n\n- [ ] 짐 싸기\n");
  });

  test("내보내는 도중에 끊기면 알리고, 연결된 뒤에도 저장하지 않는다", async ({ page, network }) => {
    const downloads = downloadsOf(page);
    await ask(page, "mutation", "notes:create", { title: "안 열어 본 노트" });
    await expect(page.getByRole("link", { name: "안 열어 본 노트" })).toBeVisible();

    network.holdAnswersOnceAsked("notes:getBody");
    await chooseExport(page, "안 열어 본 노트 메뉴");
    await expect.poll(() => network.isHoldingAnswers).toBe(true);
    await network.cutBackend();
    network.releaseAnswers();
    await expect(page.getByRole("alert")).toContainText(OFFLINE);

    await network.restoreBackend();
    await expect(lost(page)).toBeHidden();
    await openNewNote(page);
    await write(page, "이어진 뒤");
    await expect(page.getByRole("status").filter({ hasText: "저장됨" })).toBeVisible();
    expect(downloads).toEqual([]);
  });
});

test.describe("iPad 에서 내보내기", () => {
  // An iPad says it is a Mac with a touch screen.
  test.use({
    userAgent:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.5 Safari/605.1.15",
    hasTouch: true,
    viewport: { width: 834, height: 1194 },
  });

  /** Stands in for the share sheet, which answers `outcomes` one by one. */
  const shareSheet = (page: Page, outcomes: ("saved" | "AbortError" | "NotAllowedError")[]) =>
    page.addInitScript((answers) => {
      const shared: string[] = [];
      Object.assign(globalThis.window, { shared });
      // Chromium says 1 of any touch screen it stands in for.
      Object.defineProperty(navigator, "maxTouchPoints", { value: 5 });
      Object.assign(navigator, {
        canShare: () => true,
        share: async ({ files }: { files: File[] }) => {
          shared.push(`${files[0].name}: ${await files[0].text()}`);
          const outcome = answers.shift();
          if (outcome !== "saved") {
            throw new DOMException("", outcome);
          }
        },
      });
    }, outcomes);
  const shared = (page: Page) => page.evaluate(() => (globalThis.window as unknown as { shared: string[] }).shared);

  test("공유 창으로 보내고, 닫아도 화면이 그대로다", async ({ page, user }) => {
    await shareSheet(page, ["AbortError"]);
    const downloads = downloadsOf(page);
    await signIn(page, user);
    await openNewNote(page);
    await write(page, "공유할 글");
    const url = page.url();

    await chooseExport(page);
    await expect.poll(() => shared(page)).toEqual(["제목 없음.md: 공유할 글\n"]);
    await expect(body(page)).toHaveText("공유할 글");
    await untilWritable(page);
    expect(page.url()).toBe(url);
    await expect(page.getByRole("alert")).toHaveCount(0);
    expect(downloads).toEqual([]);
  });

  test("파일을 만드는 사이 누른 지 오래됐으면 한 번 더 눌러 저장한다", async ({ page, user }) => {
    await shareSheet(page, ["NotAllowedError", "saved"]);
    await signIn(page, user);
    await openNewNote(page);
    await write(page, "공유할 글");

    await chooseExport(page);
    const save = page.getByRole("button", { name: "저장하기" });
    await save.click();
    await expect(save).toBeHidden();
    await expect.poll(() => shared(page)).toEqual(new Array(2).fill("제목 없음.md: 공유할 글\n"));
    await expect(page.getByRole("alert")).toHaveCount(0);
  });
});
