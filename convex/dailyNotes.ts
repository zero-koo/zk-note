// convex/dailyNotes.ts
//
// 데일리 노트 are reached by date, never created by hand: `open` is the only
// way one comes into being, which is what keeps one 노트 per date per 소유자.
//
// That guarantee rests on Convex mutations being serializable. `open` reads
// the `by_daily_date` range for the date before inserting, so two devices
// opening the same day at once conflict on that read; Convex retries the
// loser, which then finds the winner's 노트 and returns it.

import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import type { OwnerQueryCtx } from "./owner";
import { ownerMutation, ownerQuery } from "./owner";
import { LIST_LIMIT } from "./limits";

/** A calendar date as `YYYY-MM-DD`, the 데일리 노트's identity. */
export type DailyNoteDate = string & { readonly __brand: "DailyNoteDate" };

/** Parse `YYYY-MM-DD`, refusing anything that is not a real calendar day. */
export function parseDailyNoteDate(value: string): DailyNoteDate {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (match === null) throw new Error(`Not a YYYY-MM-DD date: ${value}`);
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new Error(`Not a calendar date: ${value}`);
  }
  return value as DailyNoteDate;
}

async function findDailyNote(ctx: OwnerQueryCtx, date: DailyNoteDate) {
  return await ctx.db
    .query("notes")
    .withIndex("by_daily_date", (q) =>
      q
        .eq("userId", ctx.owner._id)
        .eq("isDailyNote", true)
        .eq("dailyNoteDate", date),
    )
    .first();
}

/**
 * The 데일리 노트 for `date`, created first if there is none. The date comes
 * from the client because only the client knows the 사용자's time zone.
 */
export const open = ownerMutation({
  args: { date: v.string() },
  handler: async (ctx, args): Promise<Id<"notes">> => {
    const date = parseDailyNoteDate(args.date);
    const existing = await findDailyNote(ctx, date);
    if (existing !== null) return existing._id;

    return await ctx.db.insert("notes", {
      userId: ctx.owner._id,
      title: date,
      content: "",
      tags: [],
      linkedNoteIds: [],
      isDailyNote: true,
      dailyNoteDate: date,
      updatedAt: Date.now(),
    });
  },
});

/** The 소유자's 데일리 노트, newest date first. */
export const list = ownerQuery({
  args: {},
  handler: async (ctx) => {
    const notes = await ctx.db
      .query("notes")
      .withIndex("by_daily_date", (q) =>
        q.eq("userId", ctx.owner._id).eq("isDailyNote", true),
      )
      .order("desc")
      .take(LIST_LIMIT);
    return notes.map((n) => ({ _id: n._id, date: n.dailyNoteDate as string }));
  },
});
