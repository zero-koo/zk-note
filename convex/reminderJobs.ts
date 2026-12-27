// convex/reminderJobs.ts
//
// What the scheduler does for the 마감 알림 (ADR-0048). These run with no
// caller, so they are internal functions outside the 소유자 wrapper (ADR-0002).

import { v } from "convex/values";
import { internal } from "./_generated/api.js";
import type { Doc, Id } from "./_generated/dataModel.js";
import { internalAction, internalQuery, type MutationCtx } from "./_generated/server.js";
import { dayToTell, lastMomentOf, type Notice, wentOff } from "./dueReminder.ts";
import type { Owner } from "./owner.ts";
import { noticeFor } from "./reminders.ts";
import { goOn, timeNoticeFor, watchTimes } from "./timeNotices.ts";
import { internalMutation } from "./trackedDb.ts";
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
    const owner = await loggedIn(ctx, row);
    if (owner === null) {
      return;
    }

    const turn = dayToTell(row, now);
    const notice = turn && (await noticeFor({ ...ctx, owner }, turn.day, row.showsTitles));
    const { nextAt, toldOn } = wentOff(row, now, notice ? turn?.day : undefined);
    await ctx.db.patch(reminderId, { nextAt, toldOn });
    await ctx.scheduler.runAt(nextAt, internal.reminderJobs.tell, { reminderId });
    if (turn && notice) {
      await sendSoon(ctx, reminderId, { notice, until: turn.until });
    }
    await watchTimes(ctx, { ...row, nextAt }, row.nextAt);
  },
});

/**
 * Tell one browser of what is due at `wall` (ADR-0055), if that is what it
 * waits for, and have it wait for the next. As in `tell`, what is told is
 * marked so in the same transaction.
 */
export const tellAtTime = internalMutation({
  args: { reminderId: v.id("dueReminders"), wall: v.string() },
  handler: async (ctx, { reminderId, wall }) => {
    const row = await ctx.db.get(reminderId);
    if (row === null || row.nextTime !== wall) {
      return;
    }
    const owner = await loggedIn(ctx, row);
    if (owner === null) {
      return;
    }
    const until = lastMomentOf(row.timeZone, wall);
    // Without a key it still goes on, to be there for the next time once there is one again.
    const isWorthIt = Date.now() <= until && vapidKey() !== null;
    const notice = isWorthIt ? await timeNoticeFor({ ...ctx, owner }, wall, row.showsTitles) : null;
    if (notice) {
      await sendSoon(ctx, reminderId, { notice, until, wall });
    }
    await goOn(ctx, row, wall);
  },
});

/** Whose the browser is. Null once it is logged out, and its row is gone. One whose session has only run out has it back on the next login. */
async function loggedIn(ctx: MutationCtx, row: Doc<"dueReminders">): Promise<Owner | null> {
  const [owner, session] = [await ctx.db.get(row.userId), await ctx.db.get(row.sessionId)];
  if (owner === null || session === null || session.expirationTime < Date.now()) {
    await ctx.db.delete(row._id);
    return null;
  }
  return owner;
}

async function sendSoon(
  ctx: MutationCtx,
  reminderId: Id<"dueReminders">,
  { notice, ...message }: { notice: Notice; until: number; wall?: string },
): Promise<void> {
  const said = { text: JSON.stringify(notice), topic: notice.tag };
  await ctx.scheduler.runAfter(0, internal.reminderJobs.send, { reminderId, ...said, ...message, tries: 0 });
}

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
  args: {
    reminderId: v.id("dueReminders"),
    text: v.string(),
    topic: v.optional(v.string()),
    /** The 시각 it tells of (ADR-0055). */
    wall: v.optional(v.string()),
    until: v.number(),
    tries: v.number(),
  },
  handler: async (ctx, { reminderId, text, topic, wall, until, tries }): Promise<void> => {
    const key = vapidKey();
    // Read now: it may have been turned off, or logged out, or the 태스크 closed, since.
    const target = await ctx.runQuery(internal.reminderJobs.target, { reminderId, wall });
    if (key === null || target === null || Date.now() > until) {
      return;
    }
    const result = await push(key, target, { text: target.text ?? text, topic, until });
    if (result === "gone") {
      await ctx.runMutation(internal.reminderJobs.forget, { reminderId, endpoint: target.endpoint });
    } else if (result === "later" && tries < TRY_AGAIN_MS.length) {
      const again = { reminderId, text, topic, wall, until, tries: tries + 1 };
      await ctx.scheduler.runAfter(TRY_AGAIN_MS[tries], internal.reminderJobs.send, again);
    }
  },
});

/** Where to push, and of a 시각 what there is to say by now. Null when there is no longer anywhere or anything. */
export const target = internalQuery({
  args: { reminderId: v.id("dueReminders"), wall: v.optional(v.string()) },
  handler: async (ctx, { reminderId, wall }) => {
    const row = await ctx.db.get(reminderId);
    const owner = row && (await ctx.db.get(row.userId));
    if (row === null || owner === null || (await ctx.db.get(row.sessionId)) === null) {
      return null;
    }
    const { endpoint, p256dh, auth } = row;
    if (wall === undefined) {
      return { endpoint, p256dh, auth };
    }
    const notice = await timeNoticeFor({ ...ctx, owner }, wall, row.showsTitles);
    return notice && { endpoint, p256dh, auth, text: JSON.stringify(notice) };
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
