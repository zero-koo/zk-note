// convex/timeNotices.ts
//
// The 시각 알림 (ADR-0055): a browser with the 마감 알림 on is told of a 태스크
// at its 시각 too. Of those to come before its next 마감 알림, only the first
// has a run scheduled, `reminderJobs.tellAtTime`, which schedules the one
// after. A run for a time that is no longer the first finds nothing to do.

import { internal } from "./_generated/api.js";
import type { Doc, Id } from "./_generated/dataModel.js";
import type { MutationCtx, QueryCtx } from "./_generated/server.js";
import { momentOfWall, type Notice, timeNoticeOf, wallAt, wallOf } from "./dueReminder.ts";
import { LIST_LIMIT, REMINDER_DEVICE_LIMIT } from "./limits.ts";
import type { Actor, Reader } from "./owner.ts";
import { addDays, dayIn } from "./taskRepeat.ts";
import { isClosed } from "./taskStatus.ts";

/** What of a row of `dueReminders` says when it is told. */
type Browser = Pick<Doc<"dueReminders">, "_id" | "userId" | "timeZone" | "nextAt" | "nextTime">;

const DAY_MS = 24 * 60 * 60 * 1000;

/** The 태스크 of the 소유자 due on `day` at a 시각, by it: the closed ones too. */
const timed = ({ db }: Pick<QueryCtx, "db">, userId: Id<"users">, day: string, after = "") =>
  // Above "" is any 시각: a 태스크 without one sorts below every string.
  db
    .query("tasks")
    .withIndex("by_due_time", (q) =>
      q.eq("userId", userId).eq("deletedAt", undefined).eq("dueDate", day).gt("dueTime", after),
    );

/** What to tell the 소유자 at `wall`. Null when nothing is due then. */
export async function timeNoticeFor({ db, owner }: Reader, wall: string, showsTitles: boolean): Promise<Notice | null> {
  const [dueDate, dueTime] = wall.split("T");
  const due = await db
    .query("tasks")
    .withIndex("by_due_time", (q) =>
      q.eq("userId", owner._id).eq("deletedAt", undefined).eq("dueDate", dueDate).eq("dueTime", dueTime),
    )
    .take(LIST_LIMIT);
  return timeNoticeOf(
    due.filter(({ status }) => !isClosed(status)),
    wall,
    showsTitles,
  );
}

/** The first time after `wall` an open 태스크 is due at, before the browser's next 마감 알림. */
async function firstAfter(
  ctx: Pick<QueryCtx, "db">,
  { userId, timeZone, nextAt }: Browser,
  wall: string,
): Promise<string | undefined> {
  const [from, time] = wall.split("T");
  for (let day = from; day <= dayIn(timeZone, nextAt); day = addDays(day, 1)) {
    for await (const task of timed(ctx, userId, day, day === from ? time : "")) {
      const found = isClosed(task.status) ? null : wallOf(task);
      if (found !== null) {
        return momentOfWall(timeZone, found) <= nextAt ? found : undefined;
      }
    }
  }
  return undefined;
}

type Scheduling = Pick<MutationCtx, "db" | "scheduler">;

async function setNext(ctx: Scheduling, { _id, timeZone }: Browser, nextTime?: string): Promise<void> {
  await ctx.db.patch(_id, { nextTime });
  if (nextTime !== undefined) {
    const run = { reminderId: _id, wall: nextTime };
    await ctx.scheduler.runAt(momentOfWall(timeZone, nextTime), internal.reminderJobs.tellAtTime, run);
  }
}

/** Once told of `wall`, on to the next. */
export const goOn = async (ctx: Scheduling, row: Browser, wall: string): Promise<void> =>
  await setNext(ctx, row, await firstAfter(ctx, row, wall));

/**
 * Has `row` told of what is due at a time after `since`, unless it is waiting
 * for one already. One whose run is late may have lost it, as in a restore,
 * and is given another: of two only the first finds it.
 */
export async function watchTimes(ctx: Scheduling, row: Browser, since: number): Promise<void> {
  const { timeZone, nextTime } = row;
  if (nextTime === undefined) {
    await goOn(ctx, row, wallAt(timeZone, Math.max(since, Date.now() - DAY_MS)));
  } else if (momentOfWall(timeZone, nextTime) <= Date.now()) {
    await setNext(ctx, row, nextTime);
  }
}

/**
 * Has every browser of the 소유자 told of the 태스크 at its 시각, where that is
 * the first to come. Called when one is given a 시각, opened or restored. For
 * the rest nothing need be done: the run looks at what is due by then.
 */
export async function tellInTime(ctx: Actor, taskId: Id<"tasks">): Promise<void> {
  const task = await ctx.db.get(taskId);
  const wall = task && wallOf(task);
  if (!(task && wall) || task.deletedAt !== undefined || isClosed(task.status)) {
    return;
  }
  const rows = await ctx.db
    .query("dueReminders")
    .withIndex("by_user", (q) => q.eq("userId", ctx.owner._id))
    .take(REMINDER_DEVICE_LIMIT);
  for (const row of rows) {
    const { timeZone, nextAt, nextTime } = row;
    const isToCome = wall > wallAt(timeZone, Date.now()) && momentOfWall(timeZone, wall) <= nextAt;
    if (isToCome && (nextTime === undefined || wall < nextTime)) {
      await setNext(ctx, row, wall);
    }
  }
}
