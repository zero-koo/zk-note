// convex/taskChanges.ts
//
// How an app keeps the answer of `tasks.list` without reading it whole each
// time a 태스크 changes (ADR-0058): it reads the 태스크 once, a `page` at a
// time, and from then on what changed `since` (`src/lib/synced-tasks.ts`).
// What changed is told by `trackedDb.ts`.

import { type Infer, v } from "convex/values";
import type { Doc } from "./_generated/dataModel.js";
import { LIST_LIMIT, TASK_CHANGE_LIMIT } from "./limits.ts";
import { ownerQuery, type Reader } from "./owner.ts";
import { isClosed, type Status, statusValidator } from "./taskStatus.ts";
import { projectFollower } from "./tasks.ts";

/** How far an app has read. */
interface Clock {
  epoch: number;
  seq: number;
}

async function clockOf(ctx: Reader): Promise<Clock> {
  const clock = await ctx.db
    .query("taskClocks")
    .withIndex("by_user", (q) => q.eq("userId", ctx.owner._id))
    .unique();
  return { epoch: clock?.epoch ?? 0, seq: clock?.seq ?? 0 };
}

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
 * `tasks.list` reads them, and how far the changes were when it was read.
 */
export const page = ownerQuery({
  args: { status: statusValidator, after: v.optional(placeValidator), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const limit = Math.min(Math.max(Math.floor(args.limit ?? LIST_LIMIT), 1), LIST_LIMIT);
    const tasks = await placed(ctx, args.status, args.after, limit);
    return { ...(await clockOf(ctx)), tasks: await listed(ctx, tasks), isLast: tasks.length < limit };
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
 * The 태스크 changed after `seq`, as they are now, the longest unchanged
 * first; `null` for one in the 휴지통 or gone. `null` as a whole when what
 * the app has read cannot be told from what is here, and it has to read all of them again.
 */
export const since = ownerQuery({
  args: { epoch: v.number(), seq: v.number() },
  handler: async (ctx, { epoch, seq }) => {
    const clock = await clockOf(ctx);
    if (epoch !== clock.epoch || seq > clock.seq) {
      return null;
    }
    const rows = await ctx.db
      .query("taskChanges")
      .withIndex("by_seq", (q) => q.eq("userId", ctx.owner._id).gt("seq", seq))
      .take(TASK_CHANGE_LIMIT);
    const found = await Promise.all(rows.map(async ({ taskId }) => await ctx.db.get(taskId)));
    const live = await listed(ctx, found.filter((task) => task !== null && task.deletedAt === undefined) as Doc<"tasks">[]);
    const byId = new Map(live.map((task) => [task._id, task]));
    const isCut = rows.length === TASK_CHANGE_LIMIT;
    return {
      changes: rows.map(({ taskId }) => ({ taskId, task: byId.get(taskId) ?? null })),
      /** How far these go. */
      seq: isCut ? (rows.at(-1)?.seq ?? seq) : clock.seq,
      isCut,
    };
  },
});
