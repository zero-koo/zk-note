// convex/reminderJobs.ts
//
// What the scheduler does for the 마감 알림 (ADR-0048). These run with no
// caller, so they are internal functions outside the 소유자 wrapper (ADR-0002).

import { v } from "convex/values";
import { internal } from "./_generated/api.js";
import { internalAction, internalMutation, internalQuery } from "./_generated/server.js";
import { dayToTell, wentOff } from "./dueReminder.ts";
import { noticeFor } from "./reminders.ts";
import { push, vapidKey } from "./webPush.ts";

const LATE_BATCH = 100;
/** The waits before trying a push service again. */
const TRY_AGAIN_MS = [60_000, 5 * 60_000, 30 * 60_000];

/**
 * Tell one browser what is due, if it is time. Each time it runs it has the
 * next run scheduled, so any other run before that finds nothing to do.
 * The day is marked told in the same transaction, whatever becomes of the
 * push: twice is worse than not at all.
 */
export const tell = internalMutation({
  args: { reminderId: v.id("dueReminders") },
  handler: async (ctx, { reminderId }) => {
    const row = await ctx.db.get(reminderId);
    const now = Date.now();
    if (row === null || row.nextAt > now || vapidKey() === null) {
      return;
    }
    const [owner, session] = [await ctx.db.get(row.userId), await ctx.db.get(row.sessionId)];
    // Logged out. One whose session has only run out has its row back on the next login.
    if (owner === null || session === null || session.expirationTime < now) {
      return await ctx.db.delete(reminderId);
    }

    const turn = dayToTell(row, now);
    const notice = turn && (await noticeFor({ ...ctx, owner }, turn.day, row.showsTitles));
    const told = turn && notice && { ...turn, text: JSON.stringify(notice) };
    const { nextAt, toldOn } = wentOff(row, now, told?.day);
    await ctx.db.patch(reminderId, { nextAt, toldOn });
    await ctx.scheduler.runAt(nextAt, internal.reminderJobs.tell, { reminderId });
    if (told) {
      const { text, until } = told;
      await ctx.scheduler.runAfter(0, internal.reminderJobs.send, { reminderId, text, until, tries: 0 });
    }
  },
});

/** Tell those whose own run never came, as after a restore, which brings back rows and not what was scheduled. */
export const tellLate = internalMutation({
  args: {},
  handler: async (ctx) => {
    if (vapidKey() === null) {
      return;
    }
    const late = await ctx.db
      .query("dueReminders")
      .withIndex("by_next_at", (q) => q.lte("nextAt", Date.now()))
      .take(LATE_BATCH);
    for (const { _id } of late) {
      await ctx.scheduler.runAfter(0, internal.reminderJobs.tell, { reminderId: _id });
    }
  },
});

export const send = internalAction({
  args: { reminderId: v.id("dueReminders"), text: v.string(), until: v.number(), tries: v.number() },
  handler: async (ctx, { reminderId, text, until, tries }): Promise<void> => {
    const key = vapidKey();
    // Read now: it may have been turned off, or logged out, since.
    const target = await ctx.runQuery(internal.reminderJobs.target, { reminderId });
    if (key === null || target === null || Date.now() > until) {
      return;
    }
    const result = await push(key, target, text, until);
    if (result === "gone") {
      await ctx.runMutation(internal.reminderJobs.forget, { reminderId, endpoint: target.endpoint });
    } else if (result === "later" && tries < TRY_AGAIN_MS.length) {
      const again = { reminderId, text, until, tries: tries + 1 };
      await ctx.scheduler.runAfter(TRY_AGAIN_MS[tries], internal.reminderJobs.send, again);
    }
  },
});

export const target = internalQuery({
  args: { reminderId: v.id("dueReminders") },
  handler: async (ctx, { reminderId }) => {
    const row = await ctx.db.get(reminderId);
    if (row === null || (await ctx.db.get(row.sessionId)) === null) {
      return null;
    }
    const { endpoint, p256dh, auth } = row;
    return { endpoint, p256dh, auth };
  },
});

/** The browser at `endpoint` takes no more, unless it has another address by now. */
export const forget = internalMutation({
  args: { reminderId: v.id("dueReminders"), endpoint: v.string() },
  handler: async (ctx, { reminderId, endpoint }) => {
    const row = await ctx.db.get(reminderId);
    if (row?.endpoint === endpoint) {
      await ctx.db.delete(reminderId);
    }
  },
});
