/// <reference types="vite/client" />
/**
 * The 휴지통 (ADR-0016): a deleted 태스크 leaves every reader but `lookup`
 * and the 휴지통 itself, comes back on restore, and is purged for good once
 * it has sat there past the retention. The 태스크 탭 counts the 노트 whose
 * bodies refer to a 태스크 before it deletes it.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { seedTask, twoOwners } from "./fixtures.test";
import { TRASH_RETENTION_MS } from "./tasks";
import { LIST_LIMIT, PALETTE_LIMIT } from "./limits";

type Setup = Awaited<ReturnType<typeof twoOwners>>;
type Me = Setup["asMe"];

const checkboxes = (...taskIds: string[]) =>
  JSON.stringify({
    type: "doc",
    content: taskIds.map((taskId) => ({
      type: "taskList",
      content: [{ type: "taskItem", attrs: { checked: false, taskId }, content: [{ type: "paragraph" }] }],
    })),
  });

async function save(asMe: Me, noteId: Id<"notes">, doc: string) {
  const { version } = await asMe.query(api.notes.getBody, { noteId });
  await asMe.mutation(api.notes.saveBody, { noteId, baseVersion: version, doc, saveKey: "k" });
}

afterEach(() => {
  vi.useRealTimers();
});

describe("tasks.trash", () => {
  it("leaves the 태스크 out of every list, panel, calendar and search", async () => {
    const { asMe } = await twoOwners();
    const daily = await asMe.mutation(api.dailyNotes.open, { date: "2026-12-21" });
    const gone = await asMe.mutation(api.tasks.create, {
      title: "보고서 쓰기",
      linkedNoteId: daily,
      dueDate: "2026-12-21",
    });
    const kept = await asMe.mutation(api.tasks.create, {
      title: "보고서 고치기",
      linkedNoteId: daily,
      dueDate: "2026-12-21",
    });
    await save(asMe, daily, checkboxes(gone, kept));

    await asMe.mutation(api.tasks.trash, { taskId: gone });

    const ids = (tasks: { _id: Id<"tasks"> }[] | null) => tasks?.map((t) => t._id);
    expect(ids(await asMe.query(api.tasks.list, {}))).toEqual([kept]);
    expect(ids(await asMe.query(api.tasks.list, { status: "todo" }))).toEqual([kept]);
    expect(ids(await asMe.query(api.tasks.list, { linkedDate: "2026-12-21" }))).toEqual([kept]);
    expect(ids(await asMe.query(api.tasks.list, { dueDate: "2026-12-21" }))).toEqual([kept]);
    expect(ids(await asMe.query(api.tasks.forNote, { noteId: daily }))).toEqual([kept]);
    expect(
      ids((await asMe.query(api.calendar.range, { from: "2026-12-01", to: "2026-12-31" })).tasks),
    ).toEqual([kept]);
    expect(ids((await asMe.query(api.search.palette, { query: "보고서" })).tasks)).toEqual([kept]);
  });

  it("fills every list with live 태스크 when the 휴지통 holds more", async () => {
    const { t, me, asMe } = await twoOwners();
    await t.run(async (ctx) => {
      for (let i = 0; i < LIST_LIMIT + PALETTE_LIMIT; i++) {
        await ctx.db.insert("tasks", {
          userId: me,
          title: `보고서 ${i}`,
          status: "todo",
          tags: [],
          sortOrder: i,
          updatedAt: 0,
          dueDate: "2026-12-21",
          linkedDate: "2026-12-21",
          deletedAt: 1,
        });
      }
      for (let i = 0; i < LIST_LIMIT; i++) {
        await ctx.db.insert("tasks", {
          userId: me,
          title: `보고서 ${i}`,
          status: "todo",
          tags: [],
          sortOrder: i,
          updatedAt: 0,
          dueDate: "2026-12-21",
          linkedDate: "2026-12-21",
        });
      }
    });

    const liveCount = (tasks: { _id: Id<"tasks"> }[]) =>
      t.run(async (ctx) => {
        const docs = await Promise.all(tasks.map((task) => ctx.db.get(task._id)));
        return docs.filter((doc) => doc !== null && doc.deletedAt === undefined).length;
      });
    for (const args of [{}, { status: "todo" as const }, { linkedDate: "2026-12-21" }, { dueDate: "2026-12-21" }]) {
      expect(await liveCount(await asMe.query(api.tasks.list, args))).toBe(LIST_LIMIT);
    }
    const { tasks } = await asMe.query(api.calendar.range, { from: "2026-12-01", to: "2026-12-31" });
    expect(await liveCount(tasks)).toBe(LIST_LIMIT);
    const palette = await asMe.query(api.search.palette, { query: "보고서" });
    expect(await liveCount(palette.tasks)).toBe(PALETTE_LIMIT);
  });

  it("still answers the 노트's checkbox, marked deleted", async () => {
    const { asMe } = await twoOwners();
    const taskId = await asMe.mutation(api.tasks.create, { title: "보고서 쓰기" });

    await asMe.mutation(api.tasks.trash, { taskId });

    expect(await asMe.query(api.tasks.lookup, { taskIds: [taskId] })).toEqual([
      {
        taskId,
        task: { _id: taskId, title: "보고서 쓰기", status: "todo", detailFolded: false, deleted: true },
      },
    ]);
  });

  it("brings the 태스크 back on restore, as it was", async () => {
    const { asMe } = await twoOwners();
    const taskId = await asMe.mutation(api.tasks.create, { title: "보고서 쓰기", status: "in_progress" });
    await asMe.mutation(api.tasks.trash, { taskId });

    await asMe.mutation(api.tasks.restore, { taskId });

    expect((await asMe.query(api.tasks.list, {})).map((t) => [t.title, t.status])).toEqual([
      ["보고서 쓰기", "in_progress"],
    ]);
    expect(await asMe.query(api.tasks.trashed, {})).toEqual([]);
    expect((await asMe.query(api.tasks.lookup, { taskIds: [taskId] }))[0].task?.deleted).toBe(false);
  });

  it("lists the 휴지통 most recently deleted first, with when each is purged", async () => {
    vi.useFakeTimers();
    const { asMe } = await twoOwners();
    const first = await asMe.mutation(api.tasks.create, { title: "먼저 지운" });
    const second = await asMe.mutation(api.tasks.create, { title: "나중에 지운" });
    await asMe.mutation(api.tasks.create, { title: "남은" });

    vi.setSystemTime(1_000_000);
    await asMe.mutation(api.tasks.trash, { taskId: first });
    vi.setSystemTime(2_000_000);
    await asMe.mutation(api.tasks.trash, { taskId: second });

    expect(await asMe.query(api.tasks.trashed, {})).toEqual([
      {
        _id: second,
        title: "나중에 지운",
        status: "todo",
        deletedAt: 2_000_000,
        purgeAt: 2_000_000 + TRASH_RETENTION_MS,
      },
      {
        _id: first,
        title: "먼저 지운",
        status: "todo",
        deletedAt: 1_000_000,
        purgeAt: 1_000_000 + TRASH_RETENTION_MS,
      },
    ]);
  });

  it("refuses another 소유자's 태스크, and never shows their 휴지통", async () => {
    const { t, asMe, them } = await twoOwners();
    const theirs = await seedTask(t, them);
    await t.run(async (ctx) => ctx.db.patch(theirs, { deletedAt: Date.now() }));

    for (const fn of [api.tasks.trash, api.tasks.restore]) {
      await expect(asMe.mutation(fn, { taskId: theirs })).rejects.toThrow(/not found or not owned/i);
    }
    await expect(asMe.query(api.tasks.references, { taskId: theirs })).rejects.toThrow(
      /not found or not owned/i,
    );
    expect(await asMe.query(api.tasks.trashed, {})).toEqual([]);
    expect((await t.run(async (ctx) => ctx.db.get(theirs)))?.deletedAt).toBeDefined();
  });
});

describe("tasks.references", () => {
  it("counts the 노트 whose saved bodies have a checkbox for the 태스크", async () => {
    const { asMe } = await twoOwners();
    const taskId = await asMe.mutation(api.tasks.create, { title: "보고서 쓰기" });
    const a = await asMe.mutation(api.notes.create, { title: "A" });
    const b = await asMe.mutation(api.notes.create, { title: "B" });
    const count = () => asMe.query(api.tasks.references, { taskId });

    expect(await count()).toBe(0);
    await save(asMe, a, checkboxes(taskId, taskId));
    await save(asMe, b, checkboxes(taskId));
    expect(await count()).toBe(2);

    await save(asMe, a, checkboxes());
    expect(await count()).toBe(1);

    await asMe.mutation(api.notes.remove, { noteId: b });
    expect(await count()).toBe(0);
  });

  it("keeps counting a 태스크 while it is in the 휴지통", async () => {
    const { asMe } = await twoOwners();
    const taskId = await asMe.mutation(api.tasks.create, { title: "보고서 쓰기" });
    const a = await asMe.mutation(api.notes.create, { title: "A" });
    await asMe.mutation(api.tasks.trash, { taskId });

    await save(asMe, a, checkboxes(taskId));

    expect(await asMe.query(api.tasks.references, { taskId })).toBe(1);
  });

  it("leaves out checkboxes for another 소유자's 태스크", async () => {
    const { t, asMe, them } = await twoOwners();
    const theirs = await seedTask(t, them);
    const a = await asMe.mutation(api.notes.create, { title: "A" });

    await save(asMe, a, checkboxes(theirs));

    expect(await t.run(async (ctx) => ctx.db.query("noteTaskRefs").collect())).toEqual([]);
  });

  it("is filled for bodies saved before it existed by the one-off backfill", async () => {
    const { t, asMe, me } = await twoOwners();
    const taskId = await asMe.mutation(api.tasks.create, { title: "보고서 쓰기" });
    await t.run(async (ctx) => {
      const noteId = await ctx.db.insert("notes", {
        userId: me,
        title: "옛 노트",
        tags: [],
        linkedNoteIds: [],
        isDailyNote: false,
        updatedAt: 0,
      });
      await ctx.db.insert("noteBodies", { userId: me, noteId, doc: checkboxes(taskId), version: 3, text: "" });
    });

    await t.mutation(internal.backfillNoteTaskRefs.run, {});

    expect(await asMe.query(api.tasks.references, { taskId })).toBe(1);
  });
});

describe("crons.purgeTrash", () => {
  it("deletes only the 태스크 past the retention, with their references", async () => {
    vi.useFakeTimers();
    const { t, asMe } = await twoOwners();
    const old = await asMe.mutation(api.tasks.create, { title: "오래된" });
    const recent = await asMe.mutation(api.tasks.create, { title: "최근" });
    const live = await asMe.mutation(api.tasks.create, { title: "남은" });
    const note = await asMe.mutation(api.notes.create, { title: "A" });
    await save(asMe, note, checkboxes(old, recent, live));

    vi.setSystemTime(1_000_000);
    await asMe.mutation(api.tasks.trash, { taskId: old });
    vi.setSystemTime(1_000_000 + TRASH_RETENTION_MS / 2);
    await asMe.mutation(api.tasks.trash, { taskId: recent });

    vi.setSystemTime(1_000_000 + TRASH_RETENTION_MS + 1);
    await t.mutation(internal.crons.purgeTrash, {});

    expect((await asMe.query(api.tasks.trashed, {})).map((task) => task._id)).toEqual([recent]);
    expect((await asMe.query(api.tasks.list, {})).map((task) => task._id)).toEqual([live]);
    expect(await asMe.query(api.tasks.lookup, { taskIds: [old] })).toEqual([{ taskId: old, task: null }]);
    const refs = await t.run(async (ctx) => ctx.db.query("noteTaskRefs").collect());
    expect(refs.map((ref) => ref.taskId).sort()).toEqual([recent, live].sort());
  });

  it("carries on in a new batch until the expired 태스크 are gone", async () => {
    vi.useFakeTimers();
    const { t, me } = await twoOwners();
    await t.run(async (ctx) => {
      for (let i = 0; i < 150; i++) {
        await ctx.db.insert("tasks", {
          userId: me,
          title: `${i}`,
          status: "todo",
          tags: [],
          sortOrder: i,
          updatedAt: 0,
          deletedAt: 1,
        });
      }
    });

    await t.mutation(internal.crons.purgeTrash, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(await t.run(async (ctx) => ctx.db.query("tasks").collect())).toEqual([]);
  });
});
