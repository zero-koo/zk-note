/** Opening a 노트 saves nothing: only what the 사용자 does in it may (ADR-0014). */

import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { forgetKept, untilKept } from "./device-cache.ts";
import { store } from "./files.ts";
import { test } from "./fixtures.ts";
import { ask, body, openNewNote, saveElsewhere, untilNoteKept } from "./notes.ts";
import { signIn } from "./sign-in.ts";

const paragraph = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });
const EMPTY = { type: "paragraph" };

/** The blocks each body ends in. An agent's body may end in what the editor puts an empty line under. */
const ENDINGS: Record<string, (page: Page, noteId: string) => Promise<object[]>> = {
  글: async () => [paragraph("끝")],
  "빈 줄 하나": async () => [EMPTY],
  "빈 줄 셋": async () => [EMPTY, EMPTY, EMPTY],
  체크박스: async (page) => {
    const taskId = await ask(page, "mutation", "tasks:create", { title: "할 일" });
    return [{ type: "taskList", content: [{ type: "taskItem", attrs: { taskId }, content: [EMPTY] }] }];
  },
  표: async () => [
    { type: "table", content: [{ type: "tableRow", content: [{ type: "tableCell", content: [paragraph("칸")] }] }] },
  ],
  첨부: async (page, noteId) => {
    const attachmentId = await store(page, { name: "메모.txt", type: "text/plain", body: Buffer.from("메모") }, noteId);
    return [{ type: "attachment", attrs: { attachmentId } }];
  },
};

const docOf = (...blocks: object[]) => ({ type: "doc", content: blocks });

for (const [name, endingOf] of Object.entries(ENDINGS)) {
  test(`끝이 ${name}인 데일리 노트를 열기만 하면 저장하지 않는다`, async ({ page, user, network }) => {
    await signIn(page, user);
    // It shows before the server has made it.
    await expect(page).toHaveURL(/\/notes\/(?!local-)/u);
    const noteId = ((await ask(page, "query", "dailyNotes:list", {})) as { _id: string }[])[0]._id;
    const ending = await endingOf(page, noteId);
    const stored = () => Promise.all(["notes:get", "notes:getBody"].map((query) => ask(page, "query", query, { noteId })));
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
    await untilNoteKept(page, "다음");
    await page.goto("/projects");
    await saveElsewhere(page, noteId, docOf(paragraph("나중"), ...ending));
    network.holdAnswersOnceAsked("notes:getBody");
    await page.goto("/");
    await expect(body(page)).toContainText("다음");
    await expect(body(page)).toHaveAttribute("contenteditable", "false");
    await expect.poll(() => network.isHoldingAnswers).toBe(true);
    network.releaseAnswers();
    await cursorIn("나중");
    await untilNoteKept(page, "나중");
    await untilKept(page, "auth:currentUser", user.name);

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
