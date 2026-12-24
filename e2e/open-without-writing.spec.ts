/** Opening a 노트 saves nothing: only what the 사용자 does in it may (ADR-0014). */

import type { Page } from "@playwright/test";
import { forgetKept, untilKept } from "./device-cache";
import { expect, test } from "./fixtures";
import { ask, body, openNewNote, saveElsewhere } from "./notes";
import { signIn } from "./sign-in";

const paragraph = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });
const EMPTY = { type: "paragraph" };

/** The blocks each body ends in. An agent's body may end in what the editor puts an empty line under. */
const ENDINGS: Record<string, (page: Page, noteId: string) => Promise<object[]>> = {
  "글": async () => [paragraph("끝")],
  "빈 줄 하나": async () => [EMPTY],
  "빈 줄 셋": async () => [EMPTY, EMPTY, EMPTY],
  "체크박스": async (page) => {
    const taskId = await ask(page, "mutation", "tasks:create", { title: "할 일" });
    return [{ type: "taskList", content: [{ type: "taskItem", attrs: { taskId }, content: [EMPTY] }] }];
  },
  "표": async () => [
    { type: "table", content: [{ type: "tableRow", content: [{ type: "tableCell", content: [paragraph("칸")] }] }] },
  ],
  "첨부": async (page, noteId) => {
    const file = { fileName: "메모.txt", mimeType: "text/plain", size: 2 };
    const url = (await ask(page, "mutation", "attachments:generateUploadUrl", {})) as string;
    const sent = await fetch(url, { method: "POST", headers: { "Content-Type": file.mimeType }, body: "메모" });
    const { storageId } = (await sent.json()) as { storageId: string };
    const attachmentId = await ask(page, "mutation", "attachments:create", { noteId, storageId, ...file });
    return [{ type: "attachment", attrs: { attachmentId } }];
  },
};

const docOf = (...blocks: object[]) => ({ type: "doc", content: blocks });

for (const [name, endingOf] of Object.entries(ENDINGS)) {
  test(`끝이 ${name}인 데일리 노트를 열기만 하면 저장하지 않는다`, async ({ page, user, network }) => {
    await signIn(page, user);
    const noteId = (await ask(page, "query", "dailyNotes:list", {}) as { _id: string }[])[0]._id;
    const ending = await endingOf(page, noteId);
    const stored = () =>
      Promise.all(["notes:get", "notes:getBody"].map((query) => ask(page, "query", query, { noteId })));
    const cursorIn = async (text: string) => {
      await expect(body(page)).toContainText(text);
      await expect(body(page)).toBeFocused();
    };
    await expect(body(page)).toBeFocused();

    // Taken into the open editor, then opened anew from the server's answer alone.
    await saveElsewhere(page, noteId, docOf(paragraph("처음"), ...ending));
    await cursorIn("처음");
    await untilKept(page, "notes:getBody", "처음");
    await forgetKept(page);
    await page.reload();
    await cursorIn("처음");
    await untilKept(page, "notes:getBody", "처음");

    // Shown from this device first. The server's has changed meanwhile, down to its last line.
    await saveElsewhere(page, noteId, docOf(paragraph("다음"), ...ending, EMPTY));
    await untilKept(page, "notes:getBody", "다음");
    await page.goto("/projects");
    await saveElsewhere(page, noteId, docOf(paragraph("나중"), ...ending));
    network.holdAnswersOnceAsked("notes:getBody");
    await page.goto("/");
    await expect(body(page)).toContainText("다음");
    await expect(body(page)).toHaveAttribute("contenteditable", "false");
    await expect.poll(() => network.isHoldingAnswers).toBe(true);
    network.releaseAnswers();
    await cursorIn("나중");
    await untilKept(page, "notes:getBody", "나중");

    // Opened with no server, which then comes back with another body.
    await network.cutBackend();
    await page.reload();
    await cursorIn("나중");
    await saveElsewhere(page, noteId, docOf(paragraph("마지막"), ...ending, EMPTY));
    const before = await stored();
    await network.restoreBackend();
    await cursorIn("마지막");
    expect(new Set(network.mutations)).toEqual(new Set(["dailyNotes:open"]));

    // Another 노트's title goes out after any save this one would have made.
    await openNewNote(page);
    await page.keyboard.type("다른 노트");
    await expect.poll(() => network.mutations).toContain("notes:applyTitle");
    expect(new Set(network.mutations)).toEqual(new Set(["dailyNotes:open", "notes:applyCreate", "notes:applyTitle"]));
    expect(await stored()).toEqual(before);
  });
}
