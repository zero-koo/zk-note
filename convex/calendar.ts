// convex/calendar.ts
//
// The 캘린더 월간 뷰 (issue #51) reads one date range at a time: the 6-week grid
// the client shows, so the leading and trailing days of the neighbouring
// months carry their own data too. Dates are the client's `YYYY-MM-DD`, for
// the same reason `dailyNotes.open` takes them from the client.

import { v } from "convex/values";
import { assertCalendarDate } from "./dailyNotes.ts";
import { CALENDAR_TASK_LIMIT, LIST_LIMIT } from "./limits.ts";
import { ownerQuery } from "./owner.ts";
import { projectFollower } from "./tasks.ts";

/**
 * The 데일리 노트 and the 태스크 due on each day from `from` to `to`, both
 * inclusive. A 태스크's `projectId` is its own or the one it follows (ADR-0018).
 */
export const range = ownerQuery({
  args: { from: v.string(), to: v.string() },
  handler: async (ctx, { from, to }) => {
    assertCalendarDate(from);
    assertCalendarDate(to);
    const ownerId = ctx.owner._id;
    const notes = await ctx.db
      .query("notes")
      .withIndex("by_deleted_and_daily_date", (q) =>
        q
          .eq("userId", ownerId)
          .eq("deletedAt", undefined)
          .eq("isDailyNote", true)
          .gte("dailyNoteDate", from)
          .lte("dailyNoteDate", to),
      )
      .take(LIST_LIMIT);
    const tasks = await ctx.db
      .query("tasks")
      .withIndex("by_due_date", (q) =>
        q.eq("userId", ownerId).eq("deletedAt", undefined).gte("dueDate", from).lte("dueDate", to),
      )
      .take(CALENDAR_TASK_LIMIT);
    const followed = projectFollower(ctx, tasks);
    const due = await Promise.all(
      tasks.map(async (t) => {
        if (t.dueDate === undefined) {
          return [];
        }
        const projectId = t.projectId ?? (await followed(t));
        return [{ _id: t._id, title: t.title, status: t.status, dueDate: t.dueDate, dueTime: t.dueTime, projectId }];
      }),
    );
    return {
      dailyNotes: notes.flatMap((n) => (n.dailyNoteDate === undefined ? [] : [{ _id: n._id, date: n.dailyNoteDate }])),
      tasks: due.flat(),
    };
  },
});
