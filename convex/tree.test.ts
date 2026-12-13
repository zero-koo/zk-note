/// <reference types="vite/client" />
/**
 * The 사이드바 트리 read model: only the 소유자's 폴더 and 노트, 노트 as
 * summaries without their body, and no 데일리 노트.
 */
import { describe, it, expect } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { seedFolder, seedNote, twoOwners } from "./fixtures.test";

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
      content: "본문",
      folderId: folder,
    });

    const tree = await asMe.query(api.tree.get, {});

    expect(tree.folders.map((f) => f.name)).toEqual(["내 폴더"]);
    expect(tree.notes).toEqual([
      { _id: expect.any(String), title: "내 노트", folderId: folder },
    ]);
  });

  it("leaves 데일리 노트 out of the tree", async () => {
    const { asMe } = await twoOwners();
    await asMe.mutation(api.notes.create, {
      title: "2026-12-13",
      content: "",
      isDailyNote: true,
      dailyNoteDate: "2026-12-13",
    });

    const tree = await asMe.query(api.tree.get, {});

    expect(tree.notes).toEqual([]);
  });

  it("refuses a caller with no identity", async () => {
    const { t } = await twoOwners();

    await expect(t.query(api.tree.get, {})).rejects.toThrow(
      /not authenticated/i,
    );
  });
});
