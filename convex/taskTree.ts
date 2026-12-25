// convex/taskTree.ts
//
// A 태스크 with those under it, for `tasks.ts` and for `notes.ts`, which
// `tasks.ts` imports: it imports neither.

import type { Doc, Id } from "./_generated/dataModel.js";
import { LIST_LIMIT } from "./limits.ts";
import { type Actor, findOwned, getOwned, type Reader } from "./owner.ts";

/** The 하위 태스크 directly under a 태스크, outside the 휴지통. */
export async function liveChildren(ctx: Reader, taskId: Id<"tasks">): Promise<Doc<"tasks">[]> {
  return await ctx.db
    .query("tasks")
    .withIndex("by_parent", (q) => q.eq("parentId", taskId).eq("deletedAt", undefined))
    .take(LIST_LIMIT);
}

/** Move a 태스크 to the 휴지통 (ADR-0017). Every reader but `lookup` and `trashed` stops showing it. */
export async function trashTask(ctx: Actor, task: Doc<"tasks">): Promise<void> {
  await ctx.db.patch(task._id, { deletedAt: Date.now() });
}

/**
 * The `updatedAt` of a 태스크 the app made at `now` and nobody has touched. A
 * change made in the very same millisecond has another: a clock gives no halves.
 */
export const untouchedSince = (now: number): number => now - 0.5;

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
