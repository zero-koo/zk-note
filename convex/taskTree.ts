// convex/taskTree.ts
//
// A 태스크 with those under it, for `tasks.ts` and for `notes.ts`, which
// `tasks.ts` imports: it imports neither.

import { internal } from "./_generated/api.js";
import type { Doc, Id } from "./_generated/dataModel.js";
import type { MutationCtx } from "./_generated/server.js";
import { LIST_LIMIT } from "./limits.ts";
import { type Actor, findOwned, getOwned, type Reader } from "./owner.ts";
import { setTextDeletedAt } from "./taskTexts.ts";

/** The 하위 태스크 directly under a 태스크, outside the 휴지통. */
export async function liveChildren(ctx: Reader, taskId: Id<"tasks">): Promise<Doc<"tasks">[]> {
  return await ctx.db
    .query("tasks")
    .withIndex("by_parent", (q) => q.eq("parentId", taskId).eq("deletedAt", undefined))
    .take(LIST_LIMIT);
}

/** Move a 태스크 to the 휴지통 (ADR-0017). Every reader but `lookup` and `trashed` stops showing it. */
export async function trashTask(ctx: Actor, task: Doc<"tasks">): Promise<void> {
  const deletedAt = Date.now();
  await ctx.db.patch(task._id, { deletedAt });
  await setTextDeletedAt(ctx, task._id, deletedAt);
}

/**
 * `trashTask` for as many as a 프로젝트 may hold, whose search text would not
 * fit in one transaction with them: it follows a batch at a time.
 */
export async function trashTasks(ctx: Actor & Pick<MutationCtx, "scheduler">, tasks: Doc<"tasks">[]): Promise<void> {
  const deletedAt = Date.now();
  for (const task of tasks) {
    await ctx.db.patch(task._id, { deletedAt });
  }
  if (tasks.length > 0) {
    await ctx.scheduler.runAfter(0, internal.crons.indexTaskTexts, { taskIds: tasks.map(({ _id }) => _id) });
  }
}

/**
 * The `updatedAt` of a 태스크 the app made at `now` and nobody has touched. A
 * change made in the very same millisecond has another: a clock gives no halves.
 */
export const madeStamp = (now: number): number => now - 0.5;

/** The 태스크 and those under it, if nobody has touched any since `madeAt`, nor shown one in a 노트. */
export async function asMade(ctx: Actor, task: Doc<"tasks">, madeAt: number): Promise<Id<"tasks">[] | null> {
  if (task.updatedAt !== madeAt || task.deletedAt !== undefined) {
    return null;
  }
  const shown = await ctx.db
    .query("noteTaskRefs")
    .withIndex("by_task", (q) => q.eq("taskId", task._id))
    .first();
  if (shown !== null) {
    return null;
  }
  const tree = [task._id];
  for (const child of await liveChildren(ctx, task._id)) {
    const below = await asMade(ctx, child, madeAt);
    if (below === null) {
      return null;
    }
    tree.push(...below);
  }
  return tree;
}

/**
 * Move each of `taskIds` and those under it to the 휴지통, but for one touched
 * since `madeAt` or shown in a 노트. Not deleted: an app with a checkbox of one
 * open would make it anew.
 */
export async function trashAsMade(ctx: Actor, taskIds: string[], madeAt: number): Promise<void> {
  for (const taskId of taskIds) {
    const made = await findOwned(ctx, "tasks", taskId);
    for (const id of (made && (await asMade(ctx, made, madeAt))) ?? []) {
      await trashTask(ctx, await getOwned(ctx, "tasks", id));
    }
  }
}
