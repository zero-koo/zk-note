/// <reference types="vite/client" />
/**
 * The 노트 screen's right panel (issue #45): the 노트's 태스크 in body order
 * and the body's outline, only for the 소유자's own 노트.
 */
import { describe, it, expect } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { DocNode } from "./noteDoc";
import { seedNote, twoOwners } from "./fixtures.test";

const text = (value: string): DocNode => ({ type: "text", text: value });
const heading = (level: number, ...content: DocNode[]): DocNode => ({
  type: "heading",
  attrs: { level },
  content,
});
const checkbox = (taskId: string): DocNode => ({
  type: "taskList",
  content: [
    {
      type: "taskItem",
      attrs: { checked: false, taskId },
      content: [{ type: "paragraph" }],
    },
  ],
});

async function noteWith(asMe: Awaited<ReturnType<typeof twoOwners>>["asMe"], title: string) {
  return (await asMe.mutation(api.notes.create, { title })) as Id<"notes">;
}

async function save(
  asMe: Awaited<ReturnType<typeof twoOwners>>["asMe"],
  noteId: Id<"notes">,
  ...content: DocNode[]
) {
  await asMe.mutation(api.notes.saveBody, {
    noteId,
    baseVersion: 1,
    saveKey: "k",
    doc: JSON.stringify({ type: "doc", content }),
  });
}

describe("notePanel.get", () => {
  it("lists the 노트's 태스크 in the order their checkboxes stand in the body", async () => {
    const { asMe } = await twoOwners();
    const noteId = await noteWith(asMe, "계획");
    const first = await asMe.mutation(api.tasks.create, { title: "먼저 만든", linkedNoteId: noteId });
    const second = await asMe.mutation(api.tasks.create, { title: "나중에 만든", linkedNoteId: noteId });
    const loose = await asMe.mutation(api.tasks.create, { title: "본문에 없는", linkedNoteId: noteId });
    await asMe.mutation(api.tasks.create, { title: "다른 노트 것" });
    await asMe.mutation(api.tasks.updateStatus, { taskId: first, status: "done" });
    await save(asMe, noteId, checkbox(second), checkbox(first));

    const panel = await asMe.query(api.notePanel.get, { noteId });

    expect(panel?.tasks).toEqual([
      { _id: second, title: "나중에 만든", status: "todo" },
      { _id: first, title: "먼저 만든", status: "done" },
      { _id: loose, title: "본문에 없는", status: "todo" },
    ]);
  });

  it("outlines the body's h2 and h3, keeping each one's place among them", async () => {
    const { asMe } = await twoOwners();
    const noteId = await noteWith(asMe, "계획");
    await save(
      asMe,
      noteId,
      heading(1, text("제목")),
      heading(2, text("배경")),
      heading(3),
      heading(3, text("링크 "), { type: "wikiLink", attrs: { target: "다른 노트" } }),
      heading(4, text("너무 깊음")),
    );

    const panel = await asMe.query(api.notePanel.get, { noteId });

    expect(panel?.outline).toEqual([
      { level: 2, text: "배경", index: 0 },
      { level: 3, text: "링크 다른 노트", index: 2 },
    ]);
  });

  it("answers null for another 소유자's 노트 or an id that is not one", async () => {
    const { t, asMe, them } = await twoOwners();
    const theirs = await seedNote(t, them);

    expect(await asMe.query(api.notePanel.get, { noteId: theirs })).toBeNull();
    expect(await asMe.query(api.notePanel.get, { noteId: "not-an-id" })).toBeNull();
  });
});
