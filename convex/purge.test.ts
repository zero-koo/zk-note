/// <reference types="vite/client" />
/**
 * Emptying the 휴지통 (ADR-0060): what the 소유자 was asked about goes for
 * good, however much it is, and nothing else does.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api.js";
import type { Id } from "./_generated/dataModel.js";
import { agent, paragraph, seedAttachment, seedNote, seedTask, twoOwners } from "./fixtures.test.ts";
import { LIST_LIMIT, NOTE_TASK_LIMIT, PURGE_LIMIT } from "./limits.ts";
import type { DocNode } from "./noteDoc.ts";

const checkbox = (taskId: string): DocNode => ({
  type: "taskList",
  content: [{ type: "taskItem", attrs: { checked: false, taskId }, content: [{ type: "paragraph" }] }],
});
const linkTo = (noteId: string): DocNode => ({
  type: "paragraph",
  content: [{ type: "wikiLink", attrs: { noteId, target: "이름" } }],
});
const shown = (attachmentId: string): DocNode => ({ type: "attachment", attrs: { attachmentId } });

type World = Awaited<ReturnType<typeof twoOwners>>;

function helpers({ t, asMe, me }: World) {
  const inTrash = async (of: "notes" | "tasks") => (await asMe.query(api.trash.contents, { of })).seen;
  return {
    inTrash,
    /** As the screen does: asks about what is there, then has that deleted. */
    empty: async (of: "notes" | "tasks") => await asMe.mutation(api.trash.purge, { seen: await inTrash(of) }),
    settle: async () => await t.finishAllScheduledFunctions(vi.runAllTimers),
    exists: async (id: Id<"notes"> | Id<"tasks"> | Id<"attachments">) =>
      (await t.run(async (ctx) => await ctx.db.get(id))) !== null,
    trashedNote: async (title = "지울 노트") => {
      const noteId = await asMe.mutation(api.notes.create, { title });
      await asMe.mutation(api.notes.trash, { noteId });
      return noteId;
    },
    trashedTask: async (title = "지울 일") => {
      const taskId = await asMe.mutation(api.tasks.create, { title });
      await asMe.mutation(api.tasks.trash, { taskId });
      return taskId;
    },
    fillTasks: async (count: number, more: object = {}) =>
      await t.run(async (ctx) => {
        const task = { userId: me, status: "todo" as const, tags: [], sortOrder: 0, updatedAt: 0 };
        for (let i = 0; i < count; i++) {
          await ctx.db.insert("tasks", { ...task, title: `${i}`, deletedAt: i + 1, ...more });
        }
      }),
    epoch: async () => (await asMe.query(api.taskChanges.page, { status: "todo" })).epoch,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("trash.purge", () => {
  it("deletes what was seen, and leaves what went to the 휴지통 after that", async () => {
    const world = await twoOwners();
    const { inTrash, exists, trashedNote, trashedTask } = helpers(world);
    const [note, task] = [await trashedNote(), await trashedTask()];
    const seen = [...(await inTrash("notes")), ...(await inTrash("tasks"))];
    vi.setSystemTime(1_000_001);
    const [laterNote, laterTask] = [await trashedNote(), await trashedTask()];

    expect(await world.asMe.mutation(api.trash.purge, { seen })).toEqual({ purged: 2, left: 0 });

    expect([await exists(note), await exists(task)]).toEqual([false, false]);
    expect([await exists(laterNote), await exists(laterTask)]).toEqual([true, true]);
  });

  it("does not touch one restored since, nor one that went there again", async () => {
    const world = await twoOwners();
    const { asMe } = world;
    const { inTrash, exists, trashedNote, trashedTask } = helpers(world);
    const notes = [await trashedNote(), await trashedNote()];
    const tasks = [await trashedTask(), await trashedTask()];
    const seen = [...(await inTrash("notes")), ...(await inTrash("tasks"))];
    vi.setSystemTime(1_000_001);
    for (const noteId of notes) {
      await asMe.mutation(api.notes.restore, { noteId });
    }
    for (const taskId of tasks) {
      await asMe.mutation(api.tasks.restore, { taskId });
    }
    await asMe.mutation(api.notes.trash, { noteId: notes[1] });
    await asMe.mutation(api.tasks.trash, { taskId: tasks[1] });

    expect(await asMe.mutation(api.trash.purge, { seen })).toEqual({ purged: 0, left: 0 });

    for (const id of [...notes, ...tasks]) {
      expect(await exists(id)).toBe(true);
    }
  });

  it("never deletes what is not in the 휴지통, whatever time it is told", async () => {
    const world = await twoOwners();
    const { t, me, asMe } = world;
    const { exists } = helpers(world);
    const ids = [await seedNote(t, me), await seedTask(t, me)];
    for (const deletedAt of [0, 1_000_000]) {
      const seen = ids.map((id) => ({ id, deletedAt }));
      expect(await asMe.mutation(api.trash.purge, { seen })).toEqual({ purged: 0, left: 0 });
    }
    expect([await exists(ids[0]), await exists(ids[1])]).toEqual([true, true]);
  });

  it("leaves another 소유자's, and tells nothing of it", async () => {
    const world = await twoOwners();
    const { t, them, asMe } = world;
    const { inTrash, exists } = helpers(world);
    const ids = [await seedNote(t, them), await seedTask(t, them)];
    await t.run(async (ctx) => {
      for (const id of ids) {
        await ctx.db.patch(id, { deletedAt: 5 });
      }
    });

    expect([await inTrash("notes"), await inTrash("tasks")]).toEqual([[], []]);
    const seen = ids.map((id) => ({ id, deletedAt: 5 }));
    expect(await asMe.mutation(api.trash.purge, { seen })).toEqual({ purged: 0, left: 0 });
    await t.mutation(internal.crons.purgeSeen, { userId: world.me, seen });
    expect([await exists(ids[0]), await exists(ids[1])]).toEqual([true, true]);
  });

  it("is refused without a login", async () => {
    const world = await twoOwners();
    const { inTrash, trashedNote, exists } = helpers(world);
    const noteId = await trashedNote();
    const seen = await inTrash("notes");
    await expect(world.t.mutation(api.trash.purge, { seen })).rejects.toThrow(/not authenticated/iu);
    expect(await exists(noteId)).toBe(true);
  });

  it("does nothing the second time", async () => {
    const world = await twoOwners();
    const { inTrash, trashedTask } = helpers(world);
    await trashedTask();
    const seen = await inTrash("tasks");
    await world.asMe.mutation(api.trash.purge, { seen });
    expect(await world.asMe.mutation(api.trash.purge, { seen })).toEqual({ purged: 0, left: 0 });
  });
});

describe("what goes with it", () => {
  it("of a 노트: its text, 지난 기록, links and 첨부, but not its 태스크 nor the 노트 that link to it", async () => {
    const world = await agent({ scopes: ["notes"] });
    const { t, me, asMe, noteOf, save, blocksOf } = world;
    const { empty, exists, settle } = helpers(world);
    const noteId = await noteOf([paragraph("처음")], "회의");
    const linking = await noteOf([linkTo(noteId)], "모음");
    const taskId = await asMe.mutation(api.tasks.create, { title: "할 일", linkedNoteId: noteId });
    const [own, shared] = [await seedAttachment(t, me, noteId), await seedAttachment(t, me, noteId)];
    await save(linking, 2, [linkTo(noteId), shown(shared.attachment)]);
    vi.setSystemTime(1_000_000 + 60 * 60 * 1000);
    await save(noteId, 2, [
      paragraph("다음"),
      checkbox(taskId),
      linkTo(linking),
      shown(own.attachment),
      shown(shared.attachment),
    ]);
    await t.run(async (ctx) => await ctx.db.insert("noteTags", { userId: me, noteId, tag: "여행" }));
    await asMe.mutation(api.notes.trash, { noteId });
    expect(await t.run(async (ctx) => (await ctx.db.query("noteVersions").collect()).length)).toBeGreaterThan(0);

    expect(await empty("notes")).toEqual({ purged: 1, left: 0 });
    await settle();

    expect(await exists(noteId)).toBe(false);
    const rows = await t.run(async (ctx) => {
      const of = { noteBodies: "noteId", noteVersions: "noteId", noteTaskRefs: "noteId", noteTags: "noteId" } as const;
      const left = await Promise.all(
        Object.entries(of).map(async ([table, field]) =>
          (await ctx.db.query(table as keyof typeof of).collect()).filter((row) => row[field] === noteId),
        ),
      );
      return [
        ...left.flat(),
        ...(await ctx.db.query("noteLinks").collect()).filter((row) => row.sourceId === noteId),
        ...(await ctx.db.query("attachmentRefs").collect()).filter((row) => row.holderId === noteId),
      ];
    });
    expect(rows).toEqual([]);
    const [task] = await asMe.query(api.tasks.list, {});
    expect(task).toMatchObject({ _id: taskId, title: "할 일" });
    expect(task.linkedNoteId).toBeUndefined();
    expect(await blocksOf(linking)).toEqual([linkTo(noteId), shown(shared.attachment)]);
    expect(await asMe.query(api.notes.backlinks, { noteId: linking })).toMatchObject({ links: [] });
    const orphanedAt = async (id: Id<"attachments">) =>
      await t.run(async (ctx) => (await ctx.db.get(id))?.orphanedAt ?? null);
    expect(await orphanedAt(own.attachment)).not.toBeNull();
    expect(await orphanedAt(shared.attachment)).toBeNull();
  });

  it("of a 태스크: its comments, search text and 노트 references, but not its 하위 태스크", async () => {
    const world = await agent({ scopes: [] });
    const { t, asMe, noteOf } = world;
    const { empty, exists, settle } = helpers(world);
    const taskId = await asMe.mutation(api.tasks.create, { title: "상위" });
    const child = await asMe.mutation(api.tasks.create, { title: "하위", parentId: taskId });
    await asMe.mutation(api.taskEvents.addComment, { taskId, body: "말" });
    await asMe.mutation(api.criteria.add, { taskId, text: "조건" });
    const noteId = await noteOf([checkbox(taskId)]);
    await asMe.mutation(api.tasks.trash, { taskId });

    expect(await empty("tasks")).toEqual({ purged: 1, left: 0 });
    await settle();

    expect(await exists(taskId)).toBe(false);
    const rows = await t.run(async (ctx) => [
      ...(await ctx.db.query("taskEvents").collect()),
      ...(await ctx.db.query("taskTexts").collect()),
      ...(await ctx.db.query("noteTaskRefs").collect()),
    ]);
    expect(rows).toEqual([]);
    const [left] = await asMe.query(api.tasks.list, {});
    expect(left._id).toBe(child);
    expect(left.parentId).toBeUndefined();
    expect(await exists(noteId)).toBe(true);
    expect(await asMe.query(api.tasks.lookup, { taskIds: [taskId] })).toEqual([{ taskId, task: null }]);
  });
});

describe("a 휴지통 with much in it", () => {
  it("lists all of it to be asked about, past what the screen shows", async () => {
    const world = await twoOwners();
    const { fillTasks } = helpers(world);
    await fillTasks(LIST_LIMIT + 5);
    const { seen, isCut } = await world.asMe.query(api.trash.contents, { of: "tasks" });
    expect(seen).toHaveLength(LIST_LIMIT + 5);
    expect(seen[0].deletedAt).toBe(LIST_LIMIT + 5);
    expect(isCut).toBe(false);
  });

  it("goes on by itself until all 태스크 are gone, within what one transaction may do, and has no app read its list anew", async () => {
    const world = await twoOwners({ transactionLimits: true });
    const { empty, inTrash, fillTasks, settle, epoch } = helpers(world);
    await fillTasks(LIST_LIMIT + 50);
    const before = await epoch();

    const { purged, left } = await empty("tasks");
    expect(purged).toBeGreaterThan(0);
    expect(purged + left).toBe(LIST_LIMIT + 50);
    await settle();

    expect(await inTrash("tasks")).toEqual([]);
    expect(await epoch()).toBe(before);
  });

  it("spares one restored while the others go", async () => {
    const world = await twoOwners();
    const { empty, inTrash, fillTasks, settle, exists } = helpers(world);
    await fillTasks(LIST_LIMIT);
    const [{ id }] = await inTrash("tasks");
    expect((await empty("tasks")).left).toBeGreaterThan(0);
    await world.asMe.mutation(api.tasks.restore, { taskId: id as Id<"tasks"> });
    await settle();
    expect(await inTrash("tasks")).toEqual([]);
    expect(await exists(id)).toBe(true);
  });

  it("gets through 노트 whose bodies do not fit in one transaction", async () => {
    const world = await twoOwners({ transactionLimits: true });
    const { t, me } = world;
    const { empty, inTrash, settle } = helpers(world);
    for (let i = 0; i < 30; i++) {
      const noteId = await seedNote(t, me, { text: "가".repeat(150_000) });
      await t.run(async (ctx) => await ctx.db.patch(noteId, { deletedAt: i + 1 }));
    }
    expect((await empty("notes")).left).toBeGreaterThan(0);
    await settle();
    expect(await inTrash("notes")).toEqual([]);
    expect(await t.run(async (ctx) => await ctx.db.query("noteBodies").collect())).toEqual([]);
  });

  it("gets through a 노트 with more 태스크 than one transaction unlinks, and keeps them", async () => {
    const world = await twoOwners();
    const { t } = world;
    const { empty, exists, trashedNote, fillTasks, settle, epoch } = helpers(world);
    const noteId = await trashedNote();
    await fillTasks(NOTE_TASK_LIMIT + 1, { linkedNoteId: noteId, deletedAt: undefined });
    const before = await epoch();
    expect(await empty("notes")).toEqual({ purged: 0, left: 1 });
    await settle();
    expect(await exists(noteId)).toBe(false);
    const tasks = await t.run(async (ctx) => await ctx.db.query("tasks").collect());
    expect(tasks).toHaveLength(NOTE_TASK_LIMIT + 1);
    expect(tasks.filter(({ linkedNoteId }) => linkedNoteId !== undefined)).toEqual([]);
    expect(await epoch()).toBe(before);
  });

  it("counts the 하위 태스크 at any depth that are told with those deleted", async () => {
    const world = await twoOwners();
    const { t, me } = world;
    const { empty, inTrash, settle, epoch } = helpers(world);
    await t.run(async (ctx) => {
      const task = { userId: me, title: "일", status: "todo" as const, tags: [], sortOrder: 0, updatedAt: 0 };
      for (let i = 0; i < 45; i++) {
        const top = await ctx.db.insert("tasks", { ...task, deletedAt: i + 1 });
        const child = await ctx.db.insert("tasks", { ...task, parentId: top });
        for (let j = 0; j < 3; j++) {
          await ctx.db.insert("tasks", { ...task, parentId: child });
        }
      }
    });
    const before = await epoch();
    await empty("tasks");
    await settle();
    expect(await inTrash("tasks")).toEqual([]);
    expect(await epoch()).toBe(before);
  });

  it("says when there is more than is asked about at once", async () => {
    const world = await twoOwners();
    const { fillTasks, inTrash, empty, settle } = helpers(world);
    await fillTasks(PURGE_LIMIT + 1);
    const { seen, isCut } = await world.asMe.query(api.trash.contents, { of: "tasks" });
    expect([seen.length, isCut]).toEqual([PURGE_LIMIT, true]);
    await empty("tasks");
    await settle();
    expect(await inTrash("tasks")).toHaveLength(1);
  });
});

describe("an agent", () => {
  it("has no tool that deletes for good", async () => {
    const world = await agent({ scopes: ["notes"] });
    const { rpc, tool, asMe } = world;
    const { exists } = helpers(world);
    const { tools } = (await rpc("tools/list")) as { tools: { name: string }[] };
    expect(tools.filter(({ name }) => /purge|empty|remove/u.test(name))).toEqual([]);

    const taskId = await asMe.mutation(api.tasks.create, { title: "일" });
    await tool("delete_task", { task: taskId });
    await tool("delete_task", { task: taskId }).catch(() => null);
    expect(await exists(taskId)).toBe(true);
  });
});
