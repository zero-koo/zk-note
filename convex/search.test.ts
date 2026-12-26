/// <reference types="vite/client" />
/**
 * The ⌘K palette's read (issue #48): 노트 by title and body, 태스크 by title,
 * 상세 and 완료 조건, only ever the 소유자's.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api.js";
import { agent, identityOf, paragraph, seedFolder, seedNote, seedTask, twoOwners } from "./fixtures.test.ts";
import { PALETTE_LIMIT } from "./limits.ts";
import { excerpt, matchRuns, searchTerms } from "./searchTerms.ts";

afterEach(() => {
  vi.useRealTimers();
});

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

    expect(tasks).toEqual([
      { _id: task, title: "보고서 쓰기", status: "todo", noteId, dueDate: "2026-12-20", dueTime: null, excerpt: null },
    ]);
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

describe("search.palette on the 상세 and 완료 조건 of a 태스크", () => {
  const blocks = (...lines: string[]) => JSON.stringify(lines.map((line) => paragraph(line)));
  /** The titles found, each with the words around what was found under it. */
  const found = async (asMe: Awaited<ReturnType<typeof twoOwners>>["asMe"], query: string) =>
    (await asMe.query(api.search.palette, { query })).tasks.map(({ title, excerpt: around }) => [title, around]);

  it("finds one by a word only its 상세 has, with the words around it, and never another's", async () => {
    const { t, asMe, them } = await twoOwners();
    const detail = blocks("준비할 것", "수족관에서 바다코끼리 를 본다");
    await asMe.mutation(api.tasks.create, { title: "나들이", detail });
    await t.withIdentity(identityOf(them)).mutation(api.tasks.create, { title: "남의 나들이", detail });

    expect(await found(asMe, "바다코끼리")).toEqual([["나들이", "준비할 것 수족관에서 바다코끼리 를 본다"]]);
  });

  it("follows the 상세 as it is saved", async () => {
    const { asMe } = await twoOwners();
    const taskId = await asMe.mutation(api.tasks.create, { title: "나들이", detail: blocks("수족관") });

    await asMe.mutation(api.taskEdits.applyDetail, {
      ...{ key: "k", saveKey: "s", title: "나들이", taskId, baseVersion: 0 },
      detail: blocks("동물원"),
    });
    expect(await found(asMe, "수족관")).toEqual([]);
    expect(await found(asMe, "동물원")).toEqual([["나들이", "동물원"]]);

    await asMe.mutation(api.tasks.update, { taskId, detail: "" });
    expect(await found(asMe, "동물원")).toEqual([]);
  });

  it("finds one by a 완료 조건, as it reads now", async () => {
    const { asMe } = await twoOwners();
    const taskId = await asMe.mutation(api.tasks.create, { title: "나들이", detail: blocks("수족관") });
    await asMe.mutation(api.criteria.add, { taskId, text: "표를 예매했다" });
    expect(await found(asMe, "예매했다")).toEqual([["나들이", "수족관 표를 예매했다"]]);

    const { task } = (await asMe.query(api.tasks.get, { taskId }))!;
    await asMe.mutation(api.criteria.remove, { taskId, id: task.criteria![0].id });
    expect(await found(asMe, "예매했다")).toEqual([]);
    expect(await found(asMe, "수족관")).toEqual([["나들이", "수족관"]]);
  });

  it("puts those whose title matches first, each 태스크 once", async () => {
    const { asMe } = await twoOwners();
    await asMe.mutation(api.tasks.create, { title: "나들이", detail: blocks("고래 보기") });
    await asMe.mutation(api.tasks.create, { title: "고래 그림", detail: blocks("고래 고래 고래") });

    expect(await found(asMe, "고래")).toEqual([
      ["고래 그림", null],
      ["나들이", "고래 보기"],
    ]);
  });

  it("finds what an agent wrote in the 상세 and 완료 조건 at once", async () => {
    const { asMe, tool } = await agent();
    const { id } = await tool("create_task", { title: "나들이", detail: "- 수족관", criteria: ["표를 예매했다"] });
    expect(await found(asMe, "수족관")).toHaveLength(1);
    expect(await found(asMe, "예매했다")).toHaveLength(1);

    await tool("update_task", { task: id, detail: "**동물원** 으로", addCriteria: ["도시락을 쌌다"] });

    expect(await found(asMe, "수족관")).toEqual([]);
    expect(await found(asMe, "동물원")).toEqual([["나들이", "동물원 으로 표를 예매했다 도시락을 쌌다"]]);
    expect(await found(asMe, "도시락을")).toHaveLength(1);
  });

  it("leaves out those in the 휴지통, however many, until they are restored", async () => {
    const { asMe } = await twoOwners();
    const make = (title: string) => asMe.mutation(api.tasks.create, { title, detail: blocks("수족관") });
    const gone = await Promise.all(Array.from({ length: PALETTE_LIMIT }, (_, i) => make(`지운 것 ${i}`)));
    await Promise.all(gone.map((taskId) => asMe.mutation(api.tasks.trash, { taskId })));
    await make("남은 것");
    expect(await found(asMe, "수족관")).toEqual([["남은 것", "수족관"]]);

    // Changed in the 휴지통, it stays there.
    await asMe.mutation(api.tasks.update, { taskId: gone[0], detail: blocks("수족관 가기") });
    expect(await found(asMe, "수족관")).toHaveLength(1);

    await asMe.mutation(api.tasks.restore, { taskId: gone[0] });
    expect(await found(asMe, "수족관")).toHaveLength(2);
  });

  it("leaves out those gone with their 프로젝트 at once, and those restored from there no more", async () => {
    vi.useFakeTimers();
    const { t, asMe } = await twoOwners();
    const projectId = await asMe.mutation(api.projects.create, { name: "여행" });
    // More than are matched in one go.
    const gone = await Promise.all(
      Array.from({ length: 150 }, (_, i) =>
        asMe.mutation(api.tasks.create, { title: `나들이 ${i}`, detail: blocks("수족관"), projectId }),
      ),
    );

    await asMe.mutation(api.projects.remove, { projectId, placement: { to: "trash" } });

    expect(await found(asMe, "수족관")).toEqual([]);
    await asMe.mutation(api.tasks.restore, { taskId: gone[149] });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    await asMe.mutation(api.tasks.create, { title: "남은 것", detail: blocks("수족관") });
    expect((await found(asMe, "수족관")).map(([title]) => title).sort()).toEqual(["나들이 149", "남은 것"]);
  });

  it("finds the next of one that repeats, and nothing of one deleted for good", async () => {
    const { t, asMe } = await twoOwners();
    const taskId = await asMe.mutation(api.tasks.create, {
      ...{ title: "나들이", dueDate: "2026-12-26" },
      detail: blocks("수족관"),
    });
    await asMe.mutation(api.tasks.setRepeat, { taskId, repeat: { rule: { every: "day" }, timeZone: "Asia/Seoul" } });
    await asMe.mutation(api.tasks.updateStatus, { taskId, status: "done" });
    expect(await found(asMe, "수족관")).toHaveLength(2);

    await asMe.mutation(api.tasks.remove, { taskId });
    expect(await found(asMe, "수족관")).toHaveLength(1);
    expect(await t.run(async (ctx) => (await ctx.db.query("taskTexts").collect()).length)).toBe(1);
  });

  it("finds those from before once they are filled in, and filling in again changes nothing", async () => {
    vi.useFakeTimers();
    const { t, me, asMe } = await twoOwners();
    const old = { userId: me, status: "todo" as const, tags: [], sortOrder: 0, updatedAt: 0 };
    await t.run(async (ctx) => {
      // More than one page.
      for (let i = 0; i < 60; i++) {
        await ctx.db.insert("tasks", { ...old, title: `빈 것 ${i}` });
      }
      await ctx.db.insert("tasks", { ...old, title: "나들이", detail: blocks("수족관") });
      await ctx.db.insert("tasks", { ...old, title: "마크다운", detail: "# 수족관" });
      await ctx.db.insert("tasks", {
        ...{ ...old, title: "조건만" },
        criteria: [{ id: "c", text: "수족관 표", done: false }],
      });
      await ctx.db.insert("tasks", { ...old, title: "지운 것", detail: blocks("수족관"), deletedAt: 1 });
    });
    const fillIn = async () => {
      await t.mutation(internal.backfillTaskTexts.run, {});
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      return await t.run(async (ctx) => await ctx.db.query("taskTexts").collect());
    };
    expect(await found(asMe, "수족관")).toEqual([]);

    const rows = await fillIn();

    expect((await found(asMe, "수족관")).map(([title]) => title).sort()).toEqual(["나들이", "마크다운", "조건만"]);
    expect(rows).toHaveLength(4);
    expect(await fillIn()).toEqual(rows);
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
