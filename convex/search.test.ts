/// <reference types="vite/client" />
/**
 * The ⌘K palette's read (issue #48): 노트 by title and body, 태스크 by title,
 * only ever the 소유자's.
 */
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api.js";
import { seedFolder, seedNote, seedTask, twoOwners } from "./fixtures.test.ts";
import { excerpt, matchRuns, searchTerms } from "./searchTerms.ts";

describe("search.palette", () => {
  it("finds a 노트 by part of its title and says which 폴더 it is in", async () => {
    const { t, asMe, me, them } = await twoOwners();
    const folder = await seedFolder(t, me, "프로젝트");
    await seedNote(t, them, { title: "주간 회의록" });
    const mine = await seedNote(t, me, { title: "주간 회의록", text: "안건 없음" });
    await t.run(async (ctx) => ctx.db.patch(mine, { folderId: folder }));
    await seedNote(t, me, { title: "장보기" });

    const { notes } = await asMe.query(api.search.palette, { query: "회의" });

    expect(notes).toEqual([{ _id: mine, title: "주간 회의록", place: "프로젝트", excerpt: null }]);
  });

  it("finds a 노트 by a word only its body has, with the stretch around it", async () => {
    const { t, asMe, me } = await twoOwners();
    const mine = await seedNote(t, me, { title: "잡동사니", text: "오늘은 바다코끼리 를 보았다" });

    const { notes } = await asMe.query(api.search.palette, { query: "바다코끼리" });

    expect(notes).toEqual([{ _id: mine, title: "잡동사니", place: null, excerpt: "오늘은 바다코끼리 를 보았다" }]);
  });

  it("lists a 노트 matched by title and body once, as a title match", async () => {
    const { t, asMe, me } = await twoOwners();
    await seedNote(t, me, { title: "고래", text: "고래 이야기" });

    const { notes } = await asMe.query(api.search.palette, { query: "고래" });

    expect(notes.map((n) => [n.title, n.excerpt])).toEqual([["고래", null]]);
  });

  it("finds the 소유자's 태스크 by title, with the 노트 it sits in", async () => {
    const { t, asMe, me, them } = await twoOwners();
    await seedTask(t, them, "보고서 쓰기");
    const noteId = await seedNote(t, me, { title: "할 일" });
    const task = await asMe.mutation(api.tasks.create, {
      title: "보고서 쓰기",
      linkedNoteId: noteId,
      dueDate: "2026-12-20",
    });

    const { tasks } = await asMe.query(api.search.palette, { query: "보고서" });

    expect(tasks).toEqual([{ _id: task, title: "보고서 쓰기", status: "todo", noteId, dueDate: "2026-12-20" }]);
  });

  it("offers the most recently edited 노트, and no 태스크, for an empty query", async () => {
    const { t, asMe, me } = await twoOwners();
    await t.run(async (ctx) => {
      for (const [title, updatedAt] of [
        ["옛것", 1],
        ["새것", 2],
      ] as const) {
        await ctx.db.insert("notes", {
          userId: me,
          title,
          tags: [],
          linkedNoteIds: [],
          isDailyNote: false,
          updatedAt,
        });
      }
    });
    await seedTask(t, me, "아무 태스크");

    const result = await asMe.query(api.search.palette, { query: "  " });

    expect(result.notes.map((n) => n.title)).toEqual(["새것", "옛것"]);
    expect(result.tasks).toEqual([]);
  });
});

describe("searchTerms", () => {
  it("cuts an excerpt shortly before the first term", () => {
    const text = `${"가".repeat(50)} 목표 문장 ${"나".repeat(100)}`;

    const cut = excerpt(text, searchTerms("목표"));

    expect(cut.startsWith("…")).toBe(true);
    expect(cut.endsWith("…")).toBe(true);
    expect(cut).toContain("목표 문장");
  });

  it("marks every case-insensitive occurrence of a term", () => {
    expect(matchRuns("Plan the plan", searchTerms("PLAN"))).toEqual([
      { text: "Plan", hit: true },
      { text: " the ", hit: false },
      { text: "plan", hit: true },
    ]);
  });
});
