// convex/tasks.ts
//
// Every function here is declared with the 소유자 wrapper (ADR-0002), so the
// owner is already resolved when a handler body starts. Tasks are reached
// through `getOwned`, which also covers the 노트 a task points at.
//
// Task model per REQUIREMENTS §6.4:
//   title, status (todo|in_progress|done), detail (JSON blocks, ADR-0014), dueDate,
//   tags, linkedNoteId, linkedDate (Daily Note date), sortOrder.

import { v } from "convex/values";
import type { FilterBuilder, NamedTableInfo } from "convex/server";
import type { DataModel, Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import {
  findOwned,
  getOwned,
  getOwnedIfPresent,
  ownerMutation,
  ownerQuery,
} from "./owner";
import { LIST_LIMIT } from "./limits";
import { docTaskIds, parseDoc } from "./noteDoc";

type TaskTable = NamedTableInfo<DataModel, "tasks">;

/** How long a 태스크 stays in the 휴지통 before it is purged (ADR-0016). */
export const TRASH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

const taskStatus = v.union(
  v.literal("todo"),
  v.literal("in_progress"),
  v.literal("done"),
);

/**
 * List the 소유자's 태스크, leaving out the 휴지통 (ADR-0016). Supports optional filter by status
 * and/or linkedDate (Daily Note date, YYYY-MM-DD). Falls back to a full
 * owner scan when no specific index can be used.
 *
 * Sort contract: results are NOT sorted by `sortOrder` server-side — there is
 * no `by_sort_order` index. The client is responsible for sorting by sortOrder
 * after receiving results. TODO: add index if server-side ordering is needed.
 */
export const list = ownerQuery({
  args: {
    status: v.optional(taskStatus),
    linkedDate: v.optional(v.string()), // YYYY-MM-DD
    dueDate: v.optional(v.string()), // YYYY-MM-DD
  },
  handler: async (ctx, args) => {
    const ownerId = ctx.owner._id;
    const live = (q: FilterBuilder<TaskTable>) => q.eq(q.field("deletedAt"), undefined);

    if (args.status !== undefined) {
      const status = args.status;
      return await ctx.db
        .query("tasks")
        .withIndex("by_status", (q) =>
          q.eq("userId", ownerId).eq("status", status),
        )
        .filter(live)
        .take(LIST_LIMIT);
    }
    if (args.linkedDate !== undefined) {
      return await ctx.db
        .query("tasks")
        .withIndex("by_linked_date", (q) =>
          q.eq("userId", ownerId).eq("linkedDate", args.linkedDate),
        )
        .filter(live)
        .take(LIST_LIMIT);
    }
    if (args.dueDate !== undefined) {
      return await ctx.db
        .query("tasks")
        .withIndex("by_due_date", (q) =>
          q.eq("userId", ownerId).eq("dueDate", args.dueDate),
        )
        .filter(live)
        .take(LIST_LIMIT);
    }
    return await ctx.db
      .query("tasks")
      .withIndex("by_deleted", (q) => q.eq("userId", ownerId).eq("deletedAt", undefined))
      .order("desc")
      .take(LIST_LIMIT);
  },
});

/**
 * The 태스크 behind each id a 노트's checkboxes carry, or `null` for an id
 * that is not one of the 소유자's 태스크. Ids arrive as plain strings: they
 * are read out of a 노트's body, which is whatever the client saved.
 */
export const lookup = ownerQuery({
  args: { taskIds: v.array(v.string()) },
  handler: async (ctx, args) => {
    const ids = [...new Set(args.taskIds)].slice(0, LIST_LIMIT);
    return await Promise.all(
      ids.map(async (taskId) => {
        const task = await findOwned(ctx, "tasks", taskId);
        return {
          taskId,
          task: task && {
            _id: task._id,
            title: task.title,
            status: task.status,
            detail: task.detail,
            detailFolded: task.detailFolded === true,
            deleted: task.deletedAt !== undefined,
          },
        };
      }),
    );
  },
});

/**
 * The 태스크 behind a 노트's checkboxes for the 노트 screen's right panel
 * (issue #45, #63), in the order they stand in the body, whichever 노트 made
 * them: every checkbox is a view of the same 태스크 (ADR-0012). `null` when
 * the id is not one of the 소유자's 노트: the panel sits outside the 노트
 * screen's error handling, so a bad id is answered rather than thrown.
 */
export const forNote = ownerQuery({
  args: { noteId: v.string() },
  handler: async (ctx, args) => {
    const note = await findOwned(ctx, "notes", args.noteId);
    if (note === null) return null;

    const body = await ctx.db
      .query("noteBodies")
      .withIndex("by_note", (q) => q.eq("noteId", note._id))
      .unique();
    const ids = body ? docTaskIds(parseDoc(body.doc)).slice(0, LIST_LIMIT) : [];
    const tasks = await Promise.all(ids.map((id) => findOwned(ctx, "tasks", id)));

    return tasks
      .flatMap((task) =>
        task === null || task.deletedAt !== undefined
          ? []
          : [{ _id: task._id, title: task.title, status: task.status }],
      );
  },
});

/**
 * Create a new 태스크. One made from a 데일리 노트's checkbox takes that
 * 노트's date as its `linkedDate`.
 */
export const create = ownerMutation({
  args: {
    title: v.string(),
    status: v.optional(taskStatus),
    detail: v.optional(v.string()),
    dueDate: v.optional(v.string()),
    tags: v.optional(v.array(v.string())),
    linkedNoteId: v.optional(v.id("notes")),
    linkedDate: v.optional(v.string()),
    sortOrder: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const note = await getOwnedIfPresent(ctx, "notes", args.linkedNoteId);

    const now = Date.now();
    return await ctx.db.insert("tasks", {
      userId: ctx.owner._id,
      title: args.title,
      status: args.status ?? "todo",
      detail: args.detail,
      dueDate: args.dueDate,
      tags: args.tags ?? [],
      linkedNoteId: args.linkedNoteId,
      linkedDate: args.linkedDate ?? note?.dailyNoteDate,
      sortOrder: args.sortOrder ?? now, // use timestamp as default sort
      updatedAt: now,
    });
  },
});

/** Update 태스크 status only (checkbox toggle path). */
export const updateStatus = ownerMutation({
  args: {
    taskId: v.id("tasks"),
    status: taskStatus,
  },
  handler: async (ctx, args) => {
    const task = await getOwned(ctx, "tasks", args.taskId);
    await ctx.db.patch(task._id, {
      status: args.status,
      updatedAt: Date.now(),
    });
  },
});

/** Update 태스크 detail fields (title, detail, folding, dueDate, tags). */
export const update = ownerMutation({
  args: {
    taskId: v.id("tasks"),
    title: v.optional(v.string()),
    detail: v.optional(v.string()),
    detailFolded: v.optional(v.boolean()),
    dueDate: v.optional(v.string()),
    tags: v.optional(v.array(v.string())),
    sortOrder: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const task = await getOwned(ctx, "tasks", args.taskId);

    const patch: Partial<Doc<"tasks">> = { updatedAt: Date.now() };
    if (args.title !== undefined) patch.title = args.title;
    if (args.detail !== undefined) patch.detail = args.detail;
    if (args.detailFolded !== undefined) patch.detailFolded = args.detailFolded;
    if (args.dueDate !== undefined) patch.dueDate = args.dueDate;
    if (args.tags !== undefined) patch.tags = args.tags;
    if (args.sortOrder !== undefined) patch.sortOrder = args.sortOrder;
    await ctx.db.patch(task._id, patch);
  },
});

/** Delete a 태스크 by ID, for good. The 태스크 탭 moves one to the 휴지통 instead (`trash`). */
export const remove = ownerMutation({
  args: { taskId: v.id("tasks") },
  handler: async (ctx, args) => {
    const task = await getOwned(ctx, "tasks", args.taskId);
    await deleteTask(ctx, task._id);
  },
});

/** Delete a 태스크 and the rows saying which 노트 bodies refer to it. Bodies are left as they are (ADR-0016). */
export async function deleteTask(ctx: Pick<MutationCtx, "db">, taskId: Id<"tasks">): Promise<void> {
  for await (const ref of ctx.db.query("noteTaskRefs").withIndex("by_task", (q) => q.eq("taskId", taskId))) {
    await ctx.db.delete(ref._id);
  }
  await ctx.db.delete(taskId);
}

/** Move a 태스크 to the 휴지통 (ADR-0016). Every reader but `lookup` and `trashed` stops showing it. */
export const trash = ownerMutation({
  args: { taskId: v.id("tasks") },
  handler: async (ctx, args) => {
    const task = await getOwned(ctx, "tasks", args.taskId);
    await ctx.db.patch(task._id, { deletedAt: Date.now() });
  },
});

/** Bring a 태스크 back from the 휴지통. Its checkboxes in 노트 come back with it. */
export const restore = ownerMutation({
  args: { taskId: v.id("tasks") },
  handler: async (ctx, args) => {
    const task = await getOwned(ctx, "tasks", args.taskId);
    await ctx.db.patch(task._id, { deletedAt: undefined });
  },
});

/**
 * The 휴지통: the 소유자's deleted 태스크, most recently deleted first, each
 * with when it will be purged.
 */
export const trashed = ownerQuery({
  args: {},
  handler: async (ctx) => {
    const tasks = await ctx.db
      .query("tasks")
      // A live 태스크 has no `deletedAt`, which sorts before every number.
      .withIndex("by_deleted", (q) => q.eq("userId", ctx.owner._id).gt("deletedAt", 0))
      .order("desc")
      .take(LIST_LIMIT);
    return tasks.flatMap((task) =>
      task.deletedAt === undefined
        ? []
        : [
            {
              _id: task._id,
              title: task.title,
              status: task.status,
              deletedAt: task.deletedAt,
              purgeAt: task.deletedAt + TRASH_RETENTION_MS,
            },
          ],
    );
  },
});

/**
 * How many 노트 bodies have a checkbox for this 태스크, from `noteTaskRefs`.
 * The 태스크 탭 asks before moving such a 태스크 to the 휴지통. Counts up
 * to `LIST_LIMIT`.
 */
export const references = ownerQuery({
  args: { taskId: v.id("tasks") },
  handler: async (ctx, args): Promise<number> => {
    const task = await getOwned(ctx, "tasks", args.taskId);
    const refs = await ctx.db
      .query("noteTaskRefs")
      .withIndex("by_task", (q) => q.eq("taskId", task._id))
      .take(LIST_LIMIT);
    return refs.length;
  },
});
