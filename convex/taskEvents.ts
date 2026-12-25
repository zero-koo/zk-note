// convex/taskEvents.ts
//
// A 태스크's timeline (issue #71): comments and status changes, one row each,
// read in creation order.

import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel.js";
import { LIST_LIMIT } from "./limits.ts";
import { type Actor, getOwned, type OwnerMutationCtx, ownerMutation, ownerQuery, type Reader } from "./owner.ts";
import type { ClosedReason, Status } from "./taskStatus.ts";

/** A status change this soon after the last one by the same author amends it. */
export const STATUS_COALESCE_MS = 60_000;

/**
 * Record that a 태스크 went from `from` to `to`. A checkbox toggled back and
 * forth amends the latest status event instead of adding one each time, and
 * drops it when the status is back where that event started. Back at
 * `canceled` it is amended instead, since the closed reason may have changed.
 */
export async function recordStatusChange(
  ctx: Pick<OwnerMutationCtx, "db" | "owner">,
  taskId: Id<"tasks">,
  change: { from: Status; to: Status; closedReason?: ClosedReason; author?: string },
): Promise<void> {
  const latest = await ctx.db
    .query("taskEvents")
    .withIndex("by_task", (q) => q.eq("taskId", taskId))
    .order("desc")
    .first();
  if (
    latest?.kind === "status" &&
    latest.author === change.author &&
    Date.now() - latest._creationTime < STATUS_COALESCE_MS
  ) {
    if (latest.from === change.to && change.to !== "canceled") {
      await ctx.db.delete(latest._id);
    } else {
      await ctx.db.patch(latest._id, { to: change.to, closedReason: change.closedReason });
    }
    return;
  }
  await ctx.db.insert("taskEvents", { userId: ctx.owner._id, taskId, kind: "status", ...change });
}

export const list = ownerQuery({
  args: { taskId: v.id("tasks") },
  handler: async (ctx, args) => await timeline(ctx, await getOwned(ctx, "tasks", args.taskId)),
});

/** The newest `LIST_LIMIT` events of a 태스크, oldest first. */
export async function timeline(ctx: Reader, task: Doc<"tasks">): Promise<Doc<"taskEvents">[]> {
  const newest = await ctx.db
    .query("taskEvents")
    .withIndex("by_task", (q) => q.eq("taskId", task._id))
    .order("desc")
    .take(LIST_LIMIT);
  return newest.reverse();
}

export const addComment = ownerMutation({
  args: { taskId: v.id("tasks"), body: v.string() },
  handler: async (ctx, args) => await comment(ctx, await getOwned(ctx, "tasks", args.taskId), args.body),
});

export async function comment(ctx: Actor, task: Doc<"tasks">, text: string): Promise<Id<"taskEvents">> {
  const body = text.trim();
  if (body === "") {
    throw new Error("Comment is empty");
  }
  await ctx.db.patch(task._id, { updatedAt: Date.now() });
  return await ctx.db.insert("taskEvents", {
    userId: ctx.owner._id,
    taskId: task._id,
    author: ctx.author,
    kind: "comment",
    body,
  });
}

/** Remove a comment. Status events are the record of what happened and stay. */
export const removeComment = ownerMutation({
  args: { eventId: v.id("taskEvents") },
  handler: async (ctx, args) => {
    const event = await getOwned(ctx, "taskEvents", args.eventId);
    if (event.kind !== "comment") {
      throw new Error("Only a comment can be removed");
    }
    await ctx.db.delete(event._id);
  },
});
