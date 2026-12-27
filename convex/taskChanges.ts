// convex/taskChanges.ts
//
// How an app keeps the answer of `tasks.list` without reading it whole each
// time a 태스크 changes (ADR-0059): it reads the 태스크 once, a `page` at a
// time, and from then on what changed `since` (`src/lib/synced-tasks.ts`).
// What changed is told by `trackedDb.ts`.

import { type Infer, v } from "convex/values";
import type { Doc } from "./_generated/dataModel.js";
import { LIST_LIMIT, TASK_CHANGE_LIMIT } from "./limits.ts";
import { ownerQuery, type Reader } from "./owner.ts";
import { isClosed, type Status, statusValidator } from "./taskStatus.ts";
import { projectFollower } from "./tasks.ts";

async function epochOf(ctx: Reader): Promise<number> {
  const row = await ctx.db
    .query("taskEpochs")
    .withIndex("by_user", (q) => q.eq("userId", ctx.owner._id))
    .unique();
  return row?.epoch ?? 0;
}

/** When the last change was, 0 before the first. */
async function lastChange(ctx: Reader): Promise<bigint> {
  const row = await ctx.db
    .query("taskChanges")
    .withIndex("by_at", (q) => q.eq("userId", ctx.owner._id))
    .order("desc")
    .first();
  return row ? committed(row) : 0n;
}

/** A query sees nothing that is not committed. */
const committed = ({ at }: Doc<"taskChanges">): bigint => at as bigint;

/** Each as `tasks.list` gives it. */
async function listed(ctx: Reader, tasks: Doc<"tasks">[]) {
  const followed = projectFollower(ctx, tasks);
  return await Promise.all(tasks.map(async (task) => ({ ...task, followedProjectId: await followed(task) })));
}

/** The last 태스크 of a page: when it was closed, if it was and that is known, and when it was made. */
const placeValidator = v.object({ closedAt: v.optional(v.number()), madeAt: v.number() });
export type Place = Infer<typeof placeValidator>;

/**
 * The 소유자's 태스크 of a status outside the 휴지통 that come after `after`,
 * open ones the last made first and closed ones the last closed first, as
 * `tasks.list` reads them, and when the last change in them was.
 */
export const page = ownerQuery({
  args: { status: statusValidator, after: v.optional(placeValidator), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const limit = Math.min(Math.max(Math.floor(args.limit ?? LIST_LIMIT), 1), LIST_LIMIT);
    const tasks = await placed(ctx, args.status, args.after, limit);
    return {
      epoch: await epochOf(ctx),
      at: await lastChange(ctx),
      tasks: await listed(ctx, tasks),
      isLast: tasks.length < limit,
    };
  },
});

async function placed(ctx: Reader, status: Status, after: Place | undefined, limit: number): Promise<Doc<"tasks">[]> {
  const all = () => ctx.db.query("tasks");
  const userId = ctx.owner._id;
  if (!isClosed(status)) {
    return await all()
      .withIndex("by_status", (q) => {
        const ours = q.eq("userId", userId).eq("deletedAt", undefined).eq("status", status);
        return after ? ours.lt("_creationTime", after.madeAt) : ours;
      })
      .order("desc")
      .take(limit);
  }
  // Many may have closed at the same time, or at one not known.
  const together = after
    ? await all()
        .withIndex("by_closed", (q) =>
          q
            .eq("userId", userId)
            .eq("deletedAt", undefined)
            .eq("status", status)
            .eq("closedAt", after.closedAt)
            .lt("_creationTime", after.madeAt),
        )
        .order("desc")
        .take(limit)
    : [];
  // Those closed at a time not known come after all others.
  if (together.length === limit || (after && after.closedAt === undefined)) {
    return together;
  }
  const before = await all()
    .withIndex("by_closed", (q) => {
      const ours = q.eq("userId", userId).eq("deletedAt", undefined).eq("status", status);
      return after ? ours.lt("closedAt", after.closedAt) : ours;
    })
    .order("desc")
    .take(limit - together.length);
  return [...together, ...before];
}

/**
 * The 태스크 changed after `at`, as they are now, the longest unchanged
 * first; `null` for one in the 휴지통 or gone. `null` as a whole when what
 * the app has read cannot be told from what is here, and it has to read all of them again.
 */
export const since = ownerQuery({
  args: { epoch: v.number(), at: v.int64() },
  handler: async (ctx, { epoch, at }) => {
    if (epoch !== (await epochOf(ctx))) {
      return null;
    }
    // Those of one transaction have one time, and are no more than the limit:
    // one past it, there are two times at least, and the last may have more.
    let rows = await ctx.db
      .query("taskChanges")
      .withIndex("by_at", (q) => q.eq("userId", ctx.owner._id).gt("at", at))
      .take(TASK_CHANGE_LIMIT + 1);
    const isCut = rows.length > TASK_CHANGE_LIMIT;
    if (isCut) {
      const last = rows[TASK_CHANGE_LIMIT].at;
      rows = rows.filter((row) => row.at !== last);
    }
    const lastRow = rows.at(-1);
    // The last change the app knows of was here, or has a later one since.
    if (lastRow === undefined && at !== (await lastChange(ctx))) {
      return null;
    }
    const found = await Promise.all(rows.map(async ({ taskId }) => await ctx.db.get(taskId)));
    const live = await listed(ctx, found.filter((task) => task !== null && task.deletedAt === undefined) as Doc<"tasks">[]);
    const byId = new Map(live.map((task) => [task._id, task]));
    return {
      changes: rows.map(({ taskId }) => ({ taskId, task: byId.get(taskId) ?? null })),
      /** When the last of these was. */
      at: lastRow ? committed(lastRow) : at,
      isCut,
    };
  },
});
