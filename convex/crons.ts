// convex/crons.ts
//
// Scheduled jobs. They run with no caller, so like the one-off backfills they
// are internal functions outside the 소유자 wrapper (ADR-0002).

import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";
import { internalMutation } from "./_generated/server";
import { TRASH_RETENTION_MS, deleteTask } from "./tasks";

const PURGE_BATCH = 100;

/**
 * Delete for good the 태스크 that have sat in the 휴지통 past
 * `TRASH_RETENTION_MS`, every 소유자's, a batch at a time (ADR-0016).
 */
export const purgeTrash = internalMutation({
  args: {},
  handler: async (ctx) => {
    const cutoff = Date.now() - TRASH_RETENTION_MS;
    const expired = await ctx.db
      .query("tasks")
      .withIndex("by_deleted_at", (q) => q.gt("deletedAt", 0).lt("deletedAt", cutoff))
      .take(PURGE_BATCH);
    for (const task of expired) await deleteTask(ctx, task._id);
    if (expired.length === PURGE_BATCH) {
      await ctx.scheduler.runAfter(0, internal.crons.purgeTrash, {});
    }
    return { purged: expired.length };
  },
});

const crons = cronJobs();

crons.interval("purge trash", { hours: 24 }, internal.crons.purgeTrash, {});

export default crons;
