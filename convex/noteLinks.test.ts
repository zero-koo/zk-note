/// <reference types="vite/client" />
/**
 * The two reads behind 노트 links (ADR-0011): the picker's title search and
 * the title lookup that shows each link by its target's current name. Both
 * see only the 소유자's 노트.
 */
import { describe, it, expect } from "vitest";
import { api } from "./_generated/api";
import { seedNote, twoOwners } from "./fixtures.test";

describe("notes.searchTitles", () => {
  it("finds the 소유자's 노트 by title, never someone else's", async () => {
    const { t, asMe, them } = await twoOwners();
    await seedNote(t, them, { title: "회의록" });
    await asMe.mutation(api.notes.create, { title: "회의록", content: "" });
    await asMe.mutation(api.notes.create, { title: "장보기", content: "회의록" });

    const hits = await asMe.query(api.notes.searchTitles, { query: "회의록" });

    expect(hits.map((h) => h.title)).toEqual(["회의록"]);
  });

  it("offers the most recently edited 노트 for an empty query", async () => {
    const { t, asMe, me } = await twoOwners();
    await t.run(async (ctx) => {
      for (const [title, updatedAt] of [["가장 옛것", 1], ["새것", 3], ["옛것", 2]] as const) {
        await ctx.db.insert("notes", {
          userId: me,
          title,
          content: "",
          tags: [],
          linkedNoteIds: [],
          isDailyNote: false,
          updatedAt,
        });
      }
    });

    const hits = await asMe.query(api.notes.searchTitles, { query: "  " });

    expect(hits.map((h) => h.title)).toEqual(["새것", "옛것", "가장 옛것"]);
  });
});

describe("notes.linkTargets", () => {
  it("answers each link with its target's current title", async () => {
    const { asMe } = await twoOwners();
    const a = await asMe.mutation(api.notes.create, { title: "처음 이름", content: "" });
    await asMe.mutation(api.notes.update, { noteId: a, title: "바뀐 이름" });

    const targets = await asMe.query(api.notes.linkTargets, { noteIds: [a] });

    expect(targets).toEqual([{ noteId: a, title: "바뀐 이름" }]);
  });

  it("answers null for a deleted target, someone else's 노트, and a malformed id", async () => {
    const { t, asMe, them } = await twoOwners();
    const gone = await asMe.mutation(api.notes.create, { title: "지울 것", content: "" });
    await asMe.mutation(api.notes.remove, { noteId: gone });
    const theirs = await seedNote(t, them);

    const targets = await asMe.query(api.notes.linkTargets, {
      noteIds: [gone, theirs, "not-an-id"],
    });

    expect(targets).toEqual([
      { noteId: gone, title: null },
      { noteId: theirs, title: null },
      { noteId: "not-an-id", title: null },
    ]);
  });
});

describe("notes.resolveTitles", () => {
  it("ties a name to the one 노트 with exactly that title", async () => {
    const { t, asMe, them } = await twoOwners();
    await seedNote(t, them, { title: "안녕하세요" });
    const mine = await asMe.mutation(api.notes.create, { title: "안녕하세요", content: "" });
    await asMe.mutation(api.notes.create, { title: "안녕하세요 2", content: "" });

    const resolved = await asMe.query(api.notes.resolveTitles, { titles: ["안녕하세요"] });

    expect(resolved).toEqual([{ title: "안녕하세요", noteId: mine }]);
  });

  it("answers null for a name with no 노트 or with two", async () => {
    const { asMe } = await twoOwners();
    await asMe.mutation(api.notes.create, { title: "겹침", content: "" });
    await asMe.mutation(api.notes.create, { title: "겹침", content: "" });

    const resolved = await asMe.query(api.notes.resolveTitles, { titles: ["겹침", "없는 노트"] });

    expect(resolved).toEqual([
      { title: "겹침", noteId: null },
      { title: "없는 노트", noteId: null },
    ]);
  });
});
