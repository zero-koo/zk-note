/// <reference types="vite/client" />
/**
 * The 사이드바 트리 read model: only the 소유자's 폴더 and 노트, 노트 as
 * summaries without their body, and no 데일리 노트.
 */
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api.js";
import type { Id } from "./_generated/dataModel.js";
import { seedFolder, seedNote, twoOwners } from "./fixtures.test.ts";
import { LIST_LIMIT, NOTE_LIST_LIMIT } from "./limits.ts";

describe("tree.get", () => {
  it("returns only the 소유자's 폴더 and 노트", async () => {
    const { t, asMe, them } = await twoOwners();
    await seedFolder(t, them);
    await seedNote(t, them);
    const folder = (await asMe.mutation(api.folders.create, {
      name: "내 폴더",
    })) as Id<"folders">;
    await asMe.mutation(api.notes.create, {
      title: "내 노트",
      folderId: folder,
    });

    const tree = await asMe.query(api.tree.get, {});

    expect(tree.folders.map((f) => f.name)).toEqual(["내 폴더"]);
    expect(tree.notes).toEqual([{ _id: expect.any(String), title: "내 노트", folderId: folder }]);
  });

  it("leaves 데일리 노트 out of the tree", async () => {
    const { asMe } = await twoOwners();
    await asMe.mutation(api.dailyNotes.open, { date: "2026-12-13" });

    const tree = await asMe.query(api.tree.get, {});

    expect(tree.notes).toEqual([]);
  });

  it("has every 노트 past LIST_LIMIT, and past NOTE_LIST_LIMIT the last made, the rest found by search", async () => {
    const { t, asMe, me } = await twoOwners();
    const make = (from: number, to: number) =>
      t.run(async (ctx) => {
        for (let i = from; i < to; i++) {
          await ctx.db.insert("notes", {
            ...{ userId: me, title: `노트 ${i}`, tags: [], linkedNoteIds: [] },
            // The first made is the last edited, which does not bring it back.
            ...{ isDailyNote: false, updatedAt: -i },
          });
        }
      });
    const titles = async () => (await asMe.query(api.tree.get, {})).notes.map(({ title }) => title);
    const lastMade = (made: number, count: number) => Array.from({ length: count }, (_, i) => `노트 ${made - 1 - i}`);

    await make(0, LIST_LIMIT + 5);
    expect(await titles()).toEqual(lastMade(LIST_LIMIT + 5, LIST_LIMIT + 5));

    await make(LIST_LIMIT + 5, NOTE_LIST_LIMIT + 5);
    expect(await titles()).toEqual(lastMade(NOTE_LIST_LIMIT + 5, NOTE_LIST_LIMIT));
    const { notes } = await asMe.query(api.search.palette, { query: "노트 0" });
    expect(notes.map(({ title }) => title)).toContain("노트 0");
  });

  it("has a 노트 made before as many as it lists went to the 휴지통", async () => {
    const { t, asMe, me } = await twoOwners();
    const live = await seedNote(t, me);
    await t.run(async (ctx) => {
      for (let i = 0; i < NOTE_LIST_LIMIT; i++) {
        await ctx.db.insert("notes", {
          ...{ userId: me, title: "지운 노트", tags: [], linkedNoteIds: [] },
          ...{ isDailyNote: false, updatedAt: i, deletedAt: 1 },
        });
      }
    });

    expect((await asMe.query(api.tree.get, {})).notes.map(({ _id }) => _id)).toEqual([live]);
  });

  it("refuses a caller with no identity", async () => {
    const { t } = await twoOwners();

    await expect(t.query(api.tree.get, {})).rejects.toThrow(/not authenticated/iu);
  });
});
