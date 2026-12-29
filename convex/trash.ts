// convex/trash.ts
//
// Deleting for good what is in the 휴지통 when the 소유자 says so, and not
// only once its 30 days are over (`crons.ts`, ADR-0060).
//
// Nothing here is told to "empty the 휴지통": the app names each 노트 or 태스크
// the 소유자 was asked about, with the `deletedAt` it had. One restored since
// has none, and one that went there again has another, so both stay, however
// late its turn comes. No agent reaches this (ADR-0020).

import { type Infer, v } from "convex/values";
import { internal } from "./_generated/api.js";
import type { Doc, Id } from "./_generated/dataModel.js";
import type { MutationCtx } from "./_generated/server.js";
import { NOTE_TASK_LIMIT, PURGE_LIMIT, TASK_CHANGE_LIMIT } from "./limits.ts";
import { deleteNote } from "./notes.ts";
import { type Owner, ownerMutation, ownerQuery } from "./owner.ts";
import { deleteTask } from "./tasks.ts";

/** One 노트 or 태스크 as the 소유자 saw it in the 휴지통. */
export const seenValidator = v.object({ id: v.union(v.id("notes"), v.id("tasks")), deletedAt: v.number() });
export type Seen = Infer<typeof seenValidator>;

/**
 * All that is in the 휴지통 of 노트 or of 태스크, to be asked about, the last
 * deleted first: `notes.trashed` and `tasks.trashed` stop at `LIST_LIMIT`. The
 * app asks once, and only when that many are listed, as whole 태스크 are read
 * for it. `isCut` when there are more than `PURGE_LIMIT`.
 */
export const contents = ownerQuery({
  args: { of: v.union(v.literal("notes"), v.literal("tasks")) },
  handler: async (ctx, { of }): Promise<{ seen: Seen[]; isCut: boolean }> => {
    const userId = ctx.owner._id;
    const docs: (Doc<"notes"> | Doc<"tasks">)[] =
      of === "notes"
        ? await ctx.db
            .query("notes")
            .withIndex("by_updated", (q) => q.eq("userId", userId).gt("deletedAt", 0))
            .order("desc")
            .take(PURGE_LIMIT + 1)
        : await ctx.db
            .query("tasks")
            .withIndex("by_deleted", (q) => q.eq("userId", userId).gt("deletedAt", 0))
            .order("desc")
            .take(PURGE_LIMIT + 1);
    const seen = docs.flatMap(({ _id, deletedAt }) => (deletedAt === undefined ? [] : [{ id: _id, deletedAt }]));
    return { seen: seen.slice(0, PURGE_LIMIT), isCut: seen.length > PURGE_LIMIT };
  },
});

/**
 * Delete for good what is still in the 휴지통 as it was `seen`, the last
 * deleted first. Answers how many are gone, and how many are `left` for the
 * transactions after this one, which run with the app closed too.
 */
export const purge = ownerMutation({
  args: { seen: v.array(seenValidator) },
  handler: async (ctx, { seen }) => {
    if (seen.length > PURGE_LIMIT) {
      throw new Error(`At most ${PURGE_LIMIT} at once`);
    }
    return await purgeSeen(ctx, ctx.owner._id, seen);
  },
});

/**
 * Past this many changed 태스크 no other is begun: more than
 * `TASK_CHANGE_LIMIT` in one transaction has every app read all of its 태스크
 * again (ADR-0059). What is between is for the 하위 태스크 of the last one.
 */
const TASK_CHANGES_BEFORE_NEXT = TASK_CHANGE_LIMIT - 20;

/** As much of `purge` as one transaction has room for. The rest is scheduled (`crons.purgeSeen`). */
export async function purgeSeen(
  ctx: Pick<MutationCtx, "db" | "scheduler" | "meta">,
  userId: Owner["_id"],
  seen: Seen[],
): Promise<{ purged: number; left: number }> {
  const rest = [...seen];
  let purged = 0;
  let changedTasks = 0;
  // From the end, the longest deleted: the screen lists the newest, and reads
  // that list again only once those go.
  for (let last = rest.at(-1); last !== undefined; last = rest.at(-1)) {
    if (changedTasks >= TASK_CHANGES_BEFORE_NEXT || (await isHalfFull(ctx))) {
      break;
    }
    const doc = await ctx.db.get(last.id);
    if (doc?.userId === userId && doc.deletedAt === last.deletedAt) {
      const { isGone, changed } = await deleteForGood(ctx, last.id);
      changedTasks += changed;
      if (!isGone) {
        break;
      }
      purged += 1;
    }
    rest.pop();
  }
  if (rest.length > 0) {
    await ctx.scheduler.runAfter(0, internal.crons.purgeSeen, { userId, seen: rest });
  }
  return { purged, left: rest.length };
}

/** `changed` is how many 태스크 were written. */
async function deleteForGood(
  ctx: Pick<MutationCtx, "db" | "scheduler">,
  id: Id<"notes"> | Id<"tasks">,
): Promise<{ isGone: boolean; changed: number }> {
  const taskId = ctx.db.normalizeId("tasks", id);
  if (taskId !== null) {
    return { isGone: true, changed: 1 + (await deleteTask(ctx, taskId)) };
  }
  const { isGone, unlinked } = await deleteNote(ctx, id as Id<"notes">, NOTE_TASK_LIMIT);
  return { isGone, changed: unlinked };
}

/** Whether half of what a transaction may do is done. The largest 노트 fits in the other half. */
async function isHalfFull(ctx: Pick<MutationCtx, "meta">): Promise<boolean> {
  const metrics = await ctx.meta.getTransactionMetrics();
  return Object.values(metrics).some(({ used, remaining }) => used >= remaining);
}
