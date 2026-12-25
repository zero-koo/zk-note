/// <reference types="vite/client" />
/** Several 태스크 put in a 프로젝트 or given 태그 at once, and back (zk-note#167). */
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api.js";
import type { Id } from "./_generated/dataModel.js";
import { identityOf, seedNote, twoOwners } from "./fixtures.test.ts";
import { TOGETHER_LIMIT } from "./limits.ts";
import type { TogetherChange } from "./tasksTogether.ts";

async function setup() {
  const owners = await twoOwners();
  const { t, asMe, them } = owners;
  const asThem = t.withIdentity(identityOf(them));
  const [from, to] = await Promise.all(["가", "나"].map((name) => asMe.mutation(api.projects.create, { name })));
  const taskIds: Id<"tasks">[] = [];
  for (const title of ["하나", "둘", "셋"]) {
    taskIds.push(await asMe.mutation(api.tasks.create, { title, projectId: from, tags: ["급함"] }));
  }
  const apply = (change: TogetherChange, ids = taskIds) =>
    asMe.mutation(api.tasksTogether.apply, { changes: ids.map((taskId) => ({ taskId, change })) });
  const read = () =>
    t.run(async (ctx) => {
      const tasks = await Promise.all(taskIds.map((id) => ctx.db.get(id)));
      return tasks.map((task) => ({ projectId: task?.projectId, number: task?.number, tags: task?.tags }));
    });
  const places = async () => (await read()).map(({ projectId, number }) => [projectId, number]);
  return { ...owners, asThem, from, to, taskIds, apply, read, places };
}

describe("a 프로젝트", () => {
  it("numbers them in the order given, and gives each its old 번호 back", async () => {
    const { asMe, from, to, apply, places } = await setup();
    await asMe.mutation(api.tasks.create, { title: "먼저 있던 것", projectId: to });

    const { undo, left } = await apply({ kind: "project", to });
    expect(left).toEqual([]);
    expect(await places()).toEqual([
      [to, 2],
      [to, 3],
      [to, 4],
    ]);

    // A 번호 given out since is another 태스크's.
    await asMe.mutation(api.tasks.create, { title: "그사이 만든 것", projectId: from });
    expect((await asMe.mutation(api.tasksTogether.apply, { changes: undo })).left).toEqual([]);
    expect(await places()).toEqual([
      [from, 1],
      [from, 2],
      [from, 3],
    ]);
  });

  it("takes them out of any, and puts them back", async () => {
    const { asMe, from, apply, places } = await setup();
    const { undo } = await apply({ kind: "project", to: null });
    expect(await places()).toEqual([
      [undefined, undefined],
      [undefined, undefined],
      [undefined, undefined],
    ]);
    await asMe.mutation(api.tasksTogether.apply, { changes: undo });
    expect(await places()).toEqual([
      [from, 1],
      [from, 2],
      [from, 3],
    ]);
  });

  it("leaves one there already as it is, with its 번호, and says nothing of it", async () => {
    const { asMe, from, to, taskIds, apply, places } = await setup();
    await asMe.mutation(api.tasks.setProject, { taskId: taskIds[1], projectId: to });
    const { undo, left } = await apply({ kind: "project", to: from });
    expect({ undone: undo.map(({ taskId }) => taskId), left }).toEqual({ undone: [taskIds[1]], left: [] });
    expect(await places()).toEqual([
      [from, 1],
      [from, 4],
      [from, 3],
    ]);
  });

  it("leaves one moved elsewhere since when the others are put back, and names it", async () => {
    const { asMe, from, to, taskIds, apply, places } = await setup();
    const { undo } = await apply({ kind: "project", to });
    await asMe.mutation(api.tasks.setProject, { taskId: taskIds[0], projectId: null });
    expect((await asMe.mutation(api.tasksTogether.apply, { changes: undo })).left).toEqual([taskIds[0]]);
    expect(await places()).toEqual([
      [undefined, undefined],
      [from, 2],
      [from, 3],
    ]);
  });

  it("gives a new 번호 where the old one is taken or was never given out", async () => {
    const { from, taskIds, apply, places, t } = await setup();
    await apply({ kind: "project", to: null });
    await apply({ kind: "project", to: from, back: { from: null, number: 2 } }, [taskIds[0]]);
    await apply({ kind: "project", to: from, back: { from: null, number: 2 } }, [taskIds[1]]);
    await apply({ kind: "project", to: from, back: { from: null, number: 99 } }, [taskIds[2]]);
    expect(await places()).toEqual([
      [from, 2],
      [from, 4],
      [from, 5],
    ]);
    expect((await t.run((ctx) => ctx.db.get(from)))?.nextNumber).toBe(6);
  });

  it("puts none in one in 보관, one deleted, or another 사용자's", async () => {
    const { asMe, asThem, to, taskIds, apply, places } = await setup();
    const before = await places();
    const theirs = await asThem.mutation(api.projects.create, { name: "남의 것" });
    await asMe.mutation(api.projects.setArchived, { projectId: to, archived: true });
    for (const projectId of [to, theirs]) {
      expect(await apply({ kind: "project", to: projectId })).toEqual({ undo: [], left: taskIds });
    }
    expect(await places()).toEqual(before);
  });
});

describe("태그", () => {
  it("are added and taken away beside those there, and back", async () => {
    const { asMe, taskIds, apply, read } = await setup();
    await asMe.mutation(api.tasks.update, { taskId: taskIds[2], tags: ["급함", "집"] });
    const tags = async () => (await read()).map((task) => task.tags);

    const { undo } = await apply({ kind: "tags", add: [" 집 ", ""], remove: ["급함", "없는 것"] });
    expect(await tags()).toEqual([["집"], ["집"], ["집"]]);
    await asMe.mutation(api.tasksTogether.apply, { changes: undo });
    expect(await tags()).toEqual([["급함"], ["급함"], ["급함", "집"]]);
  });

  it("say nothing of one that had them", async () => {
    const { apply } = await setup();
    expect(await apply({ kind: "tags", add: ["급함"], remove: [] })).toEqual({ undo: [], left: [] });
  });
});

it("leaves out one gone for good and another 사용자's, and changes the rest", async () => {
  const { asMe, asThem, taskIds, apply, read } = await setup();
  const theirs = await asThem.mutation(api.tasks.create, { title: "남의 것" });
  await asMe.mutation(api.tasks.remove, { taskId: taskIds[0] });
  const { left } = await apply({ kind: "tags", add: ["집"], remove: [] }, [...taskIds, theirs]);
  expect(left).toEqual([taskIds[0], theirs]);
  expect((await read()).slice(1).map(({ tags }) => tags)).toEqual([
    ["급함", "집"],
    ["급함", "집"],
  ]);
});

it("says which of them a 노트 outside the 휴지통 shows", async () => {
  const { t, asMe, me, taskIds } = await setup();
  const [live, trashed] = [await seedNote(t, me), await seedNote(t, me)];
  await t.run(async (ctx) => {
    await ctx.db.insert("noteTaskRefs", { userId: me, noteId: live, taskId: taskIds[0] });
    await ctx.db.insert("noteTaskRefs", { userId: me, noteId: trashed, taskId: taskIds[1] });
    await ctx.db.patch(trashed, { deletedAt: 1 });
  });
  expect(await asMe.query(api.tasksTogether.inNotes, { taskIds })).toEqual([taskIds[0]]);
});

it("takes as many as may be picked in one transaction, and no more", async () => {
  const { t, asMe, me, to } = await setup();
  const ids = await t.run(async (ctx) => {
    const made: Id<"tasks">[] = [];
    for (let i = 0; i <= TOGETHER_LIMIT; i++) {
      made.push(
        await ctx.db.insert("tasks", {
          userId: me,
          title: `${i}`,
          status: "todo",
          tags: [],
          sortOrder: i,
          updatedAt: 0,
        }),
      );
    }
    return made;
  });
  const changes = ids.map((taskId) => ({ taskId, change: { kind: "project" as const, to } }));
  await expect(asMe.mutation(api.tasksTogether.apply, { changes })).rejects.toThrow("At most");
  const { undo } = await asMe.mutation(api.tasksTogether.apply, { changes: changes.slice(1) });
  expect(undo).toHaveLength(TOGETHER_LIMIT);
});
