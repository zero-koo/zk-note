/// <reference types="vite/client" />
/**
 * List queries stay bounded (Convex guidelines: never return an unbounded
 * collection). Each case seeds past the cap and asserts the query stops there.
 */
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api.js";
import { twoOwners } from "./fixtures.test.ts";
import { LIST_LIMIT, SEARCH_LIMIT } from "./limits.ts";

describe("list caps", () => {
  it("노트 목록은 LIST_LIMIT 에서 멈춘다", async () => {
    const { t, asMe } = await twoOwners();
    const me = await asMe.query(api.auth.currentUser, {});
    await t.run(async (ctx) => {
      for (let i = 0; i < LIST_LIMIT + 5; i++) {
        await ctx.db.insert("notes", {
          userId: me!._id,
          title: `노트 ${i}`,
          tags: [],
          linkedNoteIds: [],
          isDailyNote: false,
          updatedAt: i,
        });
      }
    });

    const notes = await asMe.query(api.notes.list, {});
    expect(notes).toHaveLength(LIST_LIMIT);
  });

  it("노트 검색은 SEARCH_LIMIT 에서 멈춘다", async () => {
    const { t, asMe } = await twoOwners();
    const me = await asMe.query(api.auth.currentUser, {});
    await t.run(async (ctx) => {
      for (let i = 0; i < SEARCH_LIMIT + 5; i++) {
        const noteId = await ctx.db.insert("notes", {
          userId: me!._id,
          title: `노트 ${i}`,
          tags: [],
          linkedNoteIds: [],
          isDailyNote: false,
          updatedAt: i,
        });
        await ctx.db.insert("noteBodies", {
          userId: me!._id,
          noteId,
          doc: "{}",
          version: 1,
          text: "회의록",
        });
      }
    });

    const found = await asMe.query(api.notes.search, { query: "회의록" });
    expect(found).toHaveLength(SEARCH_LIMIT);
  });

  it("상태로 거른 태스크 목록은 LIST_LIMIT 에서 멈춘다", async () => {
    const { t, asMe } = await twoOwners();
    const me = await asMe.query(api.auth.currentUser, {});
    await t.run(async (ctx) => {
      for (let i = 0; i < LIST_LIMIT + 5; i++) {
        await ctx.db.insert("tasks", {
          userId: me!._id,
          title: `태스크 ${i}`,
          status: "todo",
          tags: [],
          sortOrder: i,
          updatedAt: i,
        });
      }
    });

    const tasks = await asMe.query(api.tasks.list, { status: "todo" });
    expect(tasks).toHaveLength(LIST_LIMIT);
  });

  it("폴더 목록은 LIST_LIMIT 에서 멈춘다", async () => {
    const { t, asMe } = await twoOwners();
    const me = await asMe.query(api.auth.currentUser, {});
    await t.run(async (ctx) => {
      for (let i = 0; i < LIST_LIMIT + 5; i++) {
        await ctx.db.insert("folders", {
          userId: me!._id,
          name: `폴더 ${i}`,
          sortOrder: i,
        });
      }
    });

    const folders = await asMe.query(api.folders.list, {});
    expect(folders).toHaveLength(LIST_LIMIT);
  });
});
