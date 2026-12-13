/// <reference types="vite/client" />
/**
 * 폴더 ownership. Every function that touches a folder by id must refuse a
 * folder belonging to another 소유자 (ADR-0002).
 */
import { describe, it, expect } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { seedFolder, twoOwners } from "./fixtures.test";

/** Both 소유자 seeded, plus a 폴더 belonging to the other one. */
async function setup() {
  const { t, asMe, me, them } = await twoOwners();
  return { t, asMe, me, theirFolder: await seedFolder(t, them) };
}

describe("folders", () => {
  it("creates a 폴더 owned by the 소유자, with no userId argument", async () => {
    const { asMe, me } = await setup();

    await asMe.mutation(api.folders.create, { name: "새 폴더" });

    const mine = await asMe.query(api.folders.list, {});
    expect(mine.map((f) => f.name)).toEqual(["새 폴더"]);

    // and it really is stored against the 소유자, not left unowned
    expect(mine[0].userId).toBe(me);
  });

  it("refuses to rename another 소유자's 폴더", async () => {
    const { asMe, theirFolder } = await setup();

    await expect(
      asMe.mutation(api.folders.rename, {
        folderId: theirFolder,
        name: "가로챈 이름",
      }),
    ).rejects.toThrow(/not found or not owned/i);
  });

  it("refuses to move another 소유자's 폴더", async () => {
    const { asMe, theirFolder } = await setup();

    await expect(
      asMe.mutation(api.folders.move, { folderId: theirFolder }),
    ).rejects.toThrow(/not found or not owned/i);
  });

  it("refuses to remove another 소유자's 폴더", async () => {
    const { asMe, theirFolder } = await setup();

    await expect(
      asMe.mutation(api.folders.remove, { folderId: theirFolder }),
    ).rejects.toThrow(/not found or not owned/i);
  });

  it("leaves another 소유자's 폴더 untouched after a refused remove", async () => {
    const { t, asMe, theirFolder } = await setup();

    await expect(
      asMe.mutation(api.folders.remove, { folderId: theirFolder }),
    ).rejects.toThrow();

    const still = await t.run(async (ctx) => ctx.db.get(theirFolder));
    expect(still).not.toBeNull();
  });

  it("refuses to file a new 폴더 under another 소유자's 폴더", async () => {
    const { asMe, theirFolder } = await setup();

    await expect(
      asMe.mutation(api.folders.create, {
        name: "내 폴더",
        parentId: theirFolder,
      }),
    ).rejects.toThrow(/not found or not owned/i);
  });

  it("refuses to move my 폴더 under another 소유자's 폴더", async () => {
    const { asMe, theirFolder } = await setup();
    const mine = (await asMe.mutation(api.folders.create, {
      name: "내 폴더",
    })) as Id<"folders">;

    await expect(
      asMe.mutation(api.folders.move, {
        folderId: mine,
        parentId: theirFolder,
      }),
    ).rejects.toThrow(/not found or not owned/i);
  });
});

/** Build 루트 → 가 → 나 for the 소유자 and return the ids. */
async function chain(asMe: Awaited<ReturnType<typeof twoOwners>>["asMe"]) {
  const a = (await asMe.mutation(api.folders.create, {
    name: "가",
  })) as Id<"folders">;
  const b = (await asMe.mutation(api.folders.create, {
    name: "나",
    parentId: a,
  })) as Id<"folders">;
  return { a, b };
}

describe("folders.move", () => {
  it("moves a 폴더 under another of my 폴더 and back to root", async () => {
    const { asMe } = await twoOwners();
    const { a } = await chain(asMe);
    const other = (await asMe.mutation(api.folders.create, {
      name: "다",
    })) as Id<"folders">;

    await asMe.mutation(api.folders.move, { folderId: other, parentId: a });
    let all = await asMe.query(api.folders.list, {});
    expect(all.find((f) => f._id === other)?.parentId).toBe(a);

    await asMe.mutation(api.folders.move, { folderId: other });
    all = await asMe.query(api.folders.list, {});
    expect(all.find((f) => f._id === other)?.parentId).toBeUndefined();
  });

  it("refuses to move a 폴더 into itself", async () => {
    const { asMe } = await twoOwners();
    const { a } = await chain(asMe);

    await expect(
      asMe.mutation(api.folders.move, { folderId: a, parentId: a }),
    ).rejects.toThrow(/itself or its descendant/);
  });

  it("refuses to move a 폴더 into its own descendant", async () => {
    const { asMe } = await twoOwners();
    const { a, b } = await chain(asMe);

    await expect(
      asMe.mutation(api.folders.move, { folderId: a, parentId: b }),
    ).rejects.toThrow(/itself or its descendant/);
  });
});

describe("folders.remove — children move up (ADR-0010)", () => {
  it("lifts child 폴더 and 노트 to the deleted 폴더's parent", async () => {
    const { t, asMe } = await twoOwners();
    const { a, b } = await chain(asMe);
    const grandchild = (await asMe.mutation(api.folders.create, {
      name: "라",
      parentId: b,
    })) as Id<"folders">;
    const note = (await asMe.mutation(api.notes.create, {
      title: "안의 노트",
      content: "본문",
      folderId: b,
    })) as Id<"notes">;

    await asMe.mutation(api.folders.remove, { folderId: b });

    const after = await t.run(async (ctx) => ({
      b: await ctx.db.get(b),
      grandchild: await ctx.db.get(grandchild),
      note: await ctx.db.get(note),
    }));
    expect(after.b).toBeNull();
    expect(after.grandchild?.parentId).toBe(a);
    expect(after.note?.folderId).toBe(a);
    // a 노트 is never deleted with its 폴더
    expect(after.note?.content).toBe("본문");
  });

  it("lifts children to root when the deleted 폴더 was at root", async () => {
    const { t, asMe } = await twoOwners();
    const { a, b } = await chain(asMe);
    const note = (await asMe.mutation(api.notes.create, {
      title: "노트",
      content: "",
      folderId: a,
    })) as Id<"notes">;

    await asMe.mutation(api.folders.remove, { folderId: a });

    const after = await t.run(async (ctx) => ({
      b: await ctx.db.get(b),
      note: await ctx.db.get(note),
    }));
    expect(after.b?.parentId).toBeUndefined();
    expect(after.note?.folderId).toBeUndefined();
  });
});
