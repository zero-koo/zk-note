// convex/reminders.ts
//
// The 마감 알림 (ADR-0048). A browser that wants one has a row here, with
// where it is reached and when. What sends them is in reminderJobs.ts. The
// desktop app tells itself, and only asks what there is to tell.

import { v } from "convex/values";
import { internal } from "./_generated/api.js";
import type { Doc } from "./_generated/dataModel.js";
import { assertCalendarDate } from "./dailyNotes.ts";
import { checkClock, dueOf, type Notice, noticeOf, setAlarm } from "./dueReminder.ts";
import { checkTime } from "./dueTime.ts";
import { OPEN_TASK_LIMIT, REMINDER_DEVICE_LIMIT } from "./limits.ts";
import { currentSession, ownerMutation, ownerQuery, type Reader } from "./owner.ts";
import { takeOpen } from "./tasks.ts";
import { timeNoticeFor, watchTimes } from "./timeNotices.ts";
import { checkTarget, vapidKey } from "./webPush.ts";

/** The key a browser subscribes with. Null where the deployment has none, and pushes nothing. */
export const pushKey = ownerQuery({
  args: {},
  handler: async () => vapidKey()?.publicKey ?? null,
});

/** What to tell the 소유자 on `day`. Null when nothing is due. */
export const due = ownerQuery({
  args: { day: v.string(), showsTitles: v.boolean() },
  handler: async (ctx, { day, showsTitles }) => {
    assertCalendarDate(day);
    return await noticeFor(ctx, day, showsTitles);
  },
});

/** What to tell the 소유자 at `wall`, `YYYY-MM-DDTHH:MM` where they are, of what is due then (ADR-0055). */
export const dueAt = ownerQuery({
  args: { wall: v.string(), showsTitles: v.boolean() },
  handler: async (ctx, { wall, showsTitles }) => {
    const { dueDate, dueTime } = dueOf(wall);
    assertCalendarDate(dueDate);
    checkTime(dueTime);
    return await timeNoticeFor(ctx, wall, showsTitles);
  },
});

/** Of the open 태스크 due on `day` or before, as many as the 태스크 list shows. */
export async function noticeFor(ctx: Reader, day: string, showsTitles: boolean): Promise<Notice | null> {
  const tasks = await takeOpen(OPEN_TASK_LIMIT, (status) =>
    ctx.db
      .query("tasks")
      .withIndex("by_status_and_due", (q) =>
        // Above "" is any 기한: a 태스크 without one sorts below every string.
        q.eq("userId", ctx.owner._id).eq("deletedAt", undefined).eq("status", status).gt("dueDate", "").lte("dueDate", day),
      )
      .order("desc"),
  );
  return noticeOf(tasks, day, showsTitles);
}

/**
 * Tell the browser at `endpoint` at `time` every day. The app asks again each
 * time it opens: the 사용자 may be in another time zone, or have logged in
 * anew, and only a browser that is logged in is told. Answers when it is told next.
 */
export const turnOn = ownerMutation({
  args: {
    endpoint: v.string(),
    p256dh: v.string(),
    auth: v.string(),
    time: v.string(),
    timeZone: v.string(),
    showsTitles: v.boolean(),
  },
  handler: async (ctx, { endpoint, p256dh, auth, time, timeZone, showsTitles }): Promise<number> => {
    checkTarget({ endpoint, p256dh, auth });
    checkClock({ time, timeZone });
    const session = await currentSession(ctx);
    if (session === null) {
      throw new Error("No session for the authenticated identity");
    }
    const userId = ctx.owner._id;

    const row = await rowAt(ctx, endpoint);
    // A browser has one address. What another 사용자 left there is theirs no more.
    const before = row?.userId === userId ? row : undefined;
    const { toldOn, nextAt } = setAlarm({ time, timeZone }, Date.now(), before);
    const nextTime = before?.timeZone === timeZone ? before.nextTime : undefined;
    const next = {
      ...{ userId, sessionId: session._id, endpoint, p256dh, auth },
      ...{ time, timeZone, showsTitles, toldOn, nextAt, nextTime },
    };

    if (row) {
      await ctx.db.replace(row._id, next);
    }
    const reminderId = row?._id ?? (await ctx.db.insert("dueReminders", next));
    if (before?.nextAt !== nextAt) {
      await ctx.scheduler.runAt(nextAt, internal.reminderJobs.tell, { reminderId });
    }
    await watchTimes(ctx, { _id: reminderId, ...next }, Date.now());

    const mine = await ctx.db
      .query("dueReminders")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .order("desc")
      .take(REMINDER_DEVICE_LIMIT + 1);
    for (const old of mine.slice(REMINDER_DEVICE_LIMIT)) {
      await ctx.db.delete(old._id);
    }
    return nextAt;
  },
});

export const turnOff = ownerMutation({
  args: { endpoint: v.string() },
  handler: async (ctx, { endpoint }) => {
    const row = await rowAt(ctx, endpoint);
    if (row?.userId === ctx.owner._id) {
      await ctx.db.delete(row._id);
    }
  },
});

async function rowAt(ctx: Reader, endpoint: string): Promise<Doc<"dueReminders"> | null> {
  return await ctx.db
    .query("dueReminders")
    .withIndex("by_endpoint", (q) => q.eq("endpoint", endpoint))
    .unique();
}
