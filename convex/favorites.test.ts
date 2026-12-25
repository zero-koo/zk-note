/** The 즐겨찾기 (zk-note#139): what goes in, in what order, and what hides or drops one. */
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api.js";
import type { Id } from "./_generated/dataModel.js";
import { seedNote, twoOwners } from "./fixtures.test.ts";
import { FAVORITE_LIMIT } from "./limits.ts";

type Target = Id<"notes"> | Id<"projects">;

/** 노트 「가」 and 「다」 with 프로젝트 「나」 between them. */
async function withThree() {
  const setup = await twoOwners();
  const { t, asMe } = setup;
  const a = await asMe.mutation(api.notes.create, { title: "가" });
  const b = await asMe.mutation(api.projects.create, { name: "나" });
  const c = await asMe.mutation(api.notes.create, { title: "다" });
  const add = async (targetId: Target) => await asMe.mutation(api.favorites.add, { targetId });
  const move = async (targetId: Target, beforeId: Target | null) =>
    await asMe.mutation(api.favorites.move, { targetId, beforeId });
  const all = async () => await asMe.query(api.favorites.list, {});
  const shown = async () =>
    (await all()).flatMap((row) => (row.isHidden ? [] : [row.kind === "note" ? row.title : row.name])).join("");
  const rows = async () => await t.run(async (ctx) => await ctx.db.query("favorites").collect());
  for (const id of [a, b, c]) {
    await add(id);
  }
  return { ...setup, a, b, c, add, move, all, shown, rows };
}

describe("favorites", () => {
  it("lists 노트 and 프로젝트 together, in the order they were put in", async () => {
    const { all, a, b, c } = await withThree();
    expect(await all()).toEqual([
      { kind: "note", id: a, title: "가", isDailyNote: false, isHidden: false },
      { kind: "project", id: b, name: "나", isHidden: false },
      { kind: "note", id: c, title: "다", isDailyNote: false, isHidden: false },
    ]);
  });

  it("keeps one put in again where it is, and takes one out however often it is asked", async () => {
    const { asMe, add, shown, a, b } = await withThree();
    await add(a);
    expect(await shown()).toBe("가나다");
    await asMe.mutation(api.favorites.remove, { targetId: b });
    await asMe.mutation(api.favorites.remove, { targetId: b });
    expect(await shown()).toBe("가다");
    await add(b);
    expect(await shown()).toBe("가다나");
  });

  it("moves one to before another or to the end", async () => {
    const { asMe, move, shown, a, b, c } = await withThree();
    await move(c, a);
    expect(await shown()).toBe("다가나");
    await move(c, null);
    expect(await shown()).toBe("가나다");
    await move(b, b);
    expect(await shown()).toBe("가나다");

    await asMe.mutation(api.favorites.remove, { targetId: b });
    await move(b, a);
    expect(await shown()).toBe("가다");
    await move(c, b);
    expect(await shown()).toBe("가다");
  });

  it("hides a 노트 in the 휴지통 and brings it back to its place", async () => {
    const { asMe, shown, a } = await withThree();
    await asMe.mutation(api.notes.trash, { noteId: a });
    expect(await shown()).toBe("나다");
    await asMe.mutation(api.notes.restore, { noteId: a });
    expect(await shown()).toBe("가나다");
  });

  it("hides a 프로젝트 in 보관 and brings it back to its place", async () => {
    const { asMe, shown, b } = await withThree();
    await asMe.mutation(api.projects.setArchived, { projectId: b, archived: true });
    expect(await shown()).toBe("가다");
    await asMe.mutation(api.projects.setArchived, { projectId: b, archived: false });
    expect(await shown()).toBe("가나다");
  });

  it("drops one deleted for good, with its row", async () => {
    const { asMe, all, rows, a, b, c } = await withThree();
    await asMe.mutation(api.notes.remove, { noteId: a });
    await asMe.mutation(api.projects.remove, { projectId: b });
    expect((await all()).map(({ id }) => id)).toEqual([c]);
    expect((await rows()).map(({ targetId }) => targetId)).toEqual([c]);
  });

  it("refuses another 소유자's 노트, and leaves theirs alone", async () => {
    const { t, them, asMe, add, move, all, rows, a } = await withThree();
    const theirs = await seedNote(t, them);
    await expect(add(theirs)).rejects.toThrow("Not found or not owned");
    await t.run(async (ctx) => await ctx.db.insert("favorites", { userId: them, targetId: theirs, sortOrder: 0 }));
    const before = await rows();
    await asMe.mutation(api.favorites.remove, { targetId: theirs });
    await move(theirs, null);
    await move(a, theirs);
    expect(await rows()).toEqual(before);
    expect(await all()).toHaveLength(3);
  });

  it(`takes ${FAVORITE_LIMIT} at most`, async () => {
    const { t, me, add, all } = await withThree();
    for (let i = 3; i < FAVORITE_LIMIT; i++) {
      await add(await seedNote(t, me));
    }
    await expect(add(await seedNote(t, me))).rejects.toThrow("At most");
    expect(await all()).toHaveLength(FAVORITE_LIMIT);
  });
});
