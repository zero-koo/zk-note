/// <reference types="vite/client" />
/**
 * 노트 ownership. Reads are scoped to the 소유자, and every function
 * that touches a note by id — or that is handed a 폴더 / 노트 reference as an
 * argument — refuses documents belonging to someone else (ADR-0002).
 */
import { describe, it, expect } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { seedFolder, seedNote, twoOwners } from "./fixtures.test";

async function setup() {
  const { t, asMe, them } = await twoOwners();
  return {
    t,
    asMe,
    theirs: {
      folder: await seedFolder(t, them),
      note: await seedNote(t, them),
    },
  };
}

describe("notes", () => {
  it("creates a 노트 owned by the 소유자, with no userId argument", async () => {
    const { asMe } = await setup();

    await asMe.mutation(api.notes.create, { title: "내 노트" });

    const mine = await asMe.query(api.notes.list, {});
    expect(mine.map((n) => n.title)).toEqual(["내 노트"]);
  });

  it("lists only the 소유자's 노트", async () => {
    const { asMe } = await setup();

    const mine = await asMe.query(api.notes.list, {});

    expect(mine).toEqual([]);
  });

  it("refuses to get another 소유자's 노트", async () => {
    const { asMe, theirs } = await setup();

    await expect(
      asMe.query(api.notes.get, { noteId: theirs.note }),
    ).rejects.toThrow(/not found or not owned/i);
  });

  it("refuses to update another 소유자's 노트", async () => {
    const { asMe, theirs } = await setup();

    await expect(
      asMe.mutation(api.notes.update, {
        noteId: theirs.note,
        title: "가로챈 제목",
      }),
    ).rejects.toThrow(/not found or not owned/i);
  });

  it("refuses to remove another 소유자's 노트", async () => {
    const { asMe, theirs } = await setup();

    await expect(
      asMe.mutation(api.notes.remove, { noteId: theirs.note }),
    ).rejects.toThrow(/not found or not owned/i);
  });

  it("refuses to create a 노트 inside another 소유자's 폴더", async () => {
    const { asMe, theirs } = await setup();

    await expect(
      asMe.mutation(api.notes.create, {
        title: "내 노트",
        folderId: theirs.folder,
      }),
    ).rejects.toThrow(/not found or not owned/i);
  });

  it("refuses to move my 노트 into another 소유자's 폴더", async () => {
    const { asMe, theirs } = await setup();
    const mine = (await asMe.mutation(api.notes.create, {
      title: "내 노트",
    })) as Id<"notes">;

    await expect(
      asMe.mutation(api.notes.update, {
        noteId: mine,
        folderId: theirs.folder,
      }),
    ).rejects.toThrow(/not found or not owned/i);
  });

  it("refuses to list 노트 in another 소유자's 폴더", async () => {
    const { asMe, theirs } = await setup();

    await expect(
      asMe.query(api.notes.list, { folderId: theirs.folder }),
    ).rejects.toThrow(/not found or not owned/i);
  });
});

describe("notes.move", () => {
  it("moves my 노트 into my 폴더 and back to root, without bumping updatedAt", async () => {
    const { t, asMe } = await setup();
    const folder = (await asMe.mutation(api.folders.create, {
      name: "내 폴더",
    })) as Id<"folders">;
    const note = (await asMe.mutation(api.notes.create, {
      title: "내 노트",
    })) as Id<"notes">;
    const before = await t.run(async (ctx) => ctx.db.get(note));

    await asMe.mutation(api.notes.move, { noteId: note, folderId: folder });
    expect((await t.run(async (ctx) => ctx.db.get(note)))?.folderId).toBe(
      folder,
    );

    await asMe.mutation(api.notes.move, { noteId: note });
    const after = await t.run(async (ctx) => ctx.db.get(note));
    expect(after?.folderId).toBeUndefined();
    expect(after?.updatedAt).toBe(before?.updatedAt);
  });

  it("refuses to move my 노트 into another 소유자's 폴더", async () => {
    const { t, asMe, theirs } = await setup();
    const note = (await asMe.mutation(api.notes.create, {
      title: "내 노트",
    })) as Id<"notes">;

    await expect(
      asMe.mutation(api.notes.move, { noteId: note, folderId: theirs.folder }),
    ).rejects.toThrow(/not found or not owned/i);
    expect(
      (await t.run(async (ctx) => ctx.db.get(note)))?.folderId,
    ).toBeUndefined();
  });

  it("refuses to move another 소유자's 노트", async () => {
    const { asMe, theirs } = await setup();

    await expect(
      asMe.mutation(api.notes.move, { noteId: theirs.note }),
    ).rejects.toThrow(/not found or not owned/i);
  });
});
