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
import type { Doc } from "./_generated/dataModel";
import {
  findOwned,
  getOwned,
  getOwnedIfPresent,
  ownerMutation,
  ownerQuery,
} from "./owner";
import { LIST_LIMIT } from "./limits";
import { docTaskIds, parseDoc } from "./noteDoc";

const taskStatus = v.union(
  v.literal("todo"),
  v.literal("in_progress"),
  v.literal("done"),
);

/**
 * List 태스크 for the 소유자. Supports optional filter by status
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

    if (args.status !== undefined) {
      const status = args.status;
      return await ctx.db
        .query("tasks")
        .withIndex("by_status", (q) =>
          q.eq("userId", ownerId).eq("status", status),
        )
        .take(LIST_LIMIT);
    }
    if (args.linkedDate !== undefined) {
      return await ctx.db
        .query("tasks")
        .withIndex("by_linked_date", (q) =>
          q.eq("userId", ownerId).eq("linkedDate", args.linkedDate),
        )
        .take(LIST_LIMIT);
    }
    if (args.dueDate !== undefined) {
      return await ctx.db
        .query("tasks")
        .withIndex("by_due_date", (q) =>
          q.eq("userId", ownerId).eq("dueDate", args.dueDate),
        )
        .take(LIST_LIMIT);
    }
    return await ctx.db
      .query("tasks")
      .withIndex("by_user", (q) => q.eq("userId", ownerId))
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
          },
        };
      }),
    );
  },
});

/**
 * A 노트's 태스크 for the 노트 screen's right panel (issue #45): first in
 * the order their checkboxes stand in the body, then any whose checkbox is
 * not in it, by `sortOrder`. `null` when the id is not one of the 소유자's
 * 노트: the panel sits outside the 노트 screen's error handling, so a bad id
 * is answered rather than thrown.
 */
export const forNote = ownerQuery({
  args: { noteId: v.string() },
  handler: async (ctx, args) => {
    const note = await findOwned(ctx, "notes", args.noteId);
    if (note === null) return null;

    // `by_linked_note` is not keyed by 소유자, so each 태스크 is checked too (ADR-0002).
    const tasks = (
      await ctx.db
        .query("tasks")
        .withIndex("by_linked_note", (q) => q.eq("linkedNoteId", note._id))
        .take(LIST_LIMIT)
    ).filter((task) => task.userId === ctx.owner._id);

    const body = await ctx.db
      .query("noteBodies")
      .withIndex("by_note", (q) => q.eq("noteId", note._id))
      .unique();
    const place = new Map((body ? docTaskIds(parseDoc(body.doc)) : []).map((id, i) => [id, i]));
    const rank = (task: Doc<"tasks">) => place.get(task._id) ?? Number.MAX_SAFE_INTEGER;
    tasks.sort((a, b) => rank(a) - rank(b) || a.sortOrder - b.sortOrder);

    return tasks.map((task) => ({ _id: task._id, title: task.title, status: task.status }));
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

/** Delete a 태스크 by ID. */
export const remove = ownerMutation({
  args: { taskId: v.id("tasks") },
  handler: async (ctx, args) => {
    const task = await getOwned(ctx, "tasks", args.taskId);
    await ctx.db.delete(task._id);
  },
});
