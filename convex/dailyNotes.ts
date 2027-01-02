// convex/dailyNotes.ts
//
// 데일리 노트 are reached by date, never created by hand: `dayNote` is the only
// way one comes into being, for the app (`open`) and for an agent
// (`open_daily_note`), which is what keeps one 노트 per date per 소유자.
//
// That guarantee rests on Convex mutations being serializable. `dayNote` reads
// the `by_daily_date` range for the date before inserting, so two devices
// opening the same day at once conflict on that read; Convex retries the
// loser, which then finds the winner's 노트 and returns it.

import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel.js";
import { LIST_LIMIT } from "./limits.ts";
import { insertEmptyBody, restoreNote } from "./notes.ts";
import { startFromTemplate } from "./noteTemplates.ts";
import { getOwned, type OwnerMutationCtx, ownerMutation, ownerQuery } from "./owner.ts";

const DATE = /^(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})$/u;

/** Refuse anything that is not a real calendar day written `YYYY-MM-DD`. */
export function assertCalendarDate(value: string): void {
  const match = DATE.exec(value);
  if (match === null) {
    throw new Error(`Not a YYYY-MM-DD date: ${value}`);
  }
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new Error(`Not a calendar date: ${value}`);
  }
}

/**
 * The 데일리 노트 for `date`, in the 휴지통 or not, made first if there is none:
 * with an empty body, or from the 템플릿 for them (ADR-0046). The caller has
 * checked the date.
 */
export async function dayNote(
  ctx: OwnerMutationCtx,
  date: string,
  { withTemplate }: { withTemplate: boolean },
): Promise<{ note: Doc<"notes">; isNew: boolean }> {
  const existing = await ctx.db
    .query("notes")
    .withIndex("by_daily_date", (q) => q.eq("userId", ctx.owner._id).eq("isDailyNote", true).eq("dailyNoteDate", date))
    .unique();
  if (existing !== null) {
    return { note: existing, isNew: false };
  }
  const noteId = await ctx.db.insert("notes", {
    userId: ctx.owner._id,
    title: date,
    tags: [],
    linkedNoteIds: [],
    isDailyNote: true,
    dailyNoteDate: date,
    updatedAt: Date.now(),
  });
  await insertEmptyBody(ctx, noteId);
  if (withTemplate) {
    await startFromTemplate(ctx, noteId, date);
  }
  return { note: await getOwned(ctx, "notes", noteId), isNew: true };
}

/**
 * `dayNote` for the app. The date comes from the client because only the
 * client knows the 사용자's time zone.
 *
 * One in the 휴지통 is still that date's, so no second is made. `leaveInTrash`
 * says the app can show it as such and offer to restore it. For an app from
 * before the 휴지통 had 노트, which could only fail to open it, it is restored.
 *
 * `withTemplate` starts one made now from the 템플릿 for 데일리 노트 (ADR-0046).
 * What the app has written in the day already takes its place as it is saved
 * (`saveOver`). An app from before there were 템플릿 does not say so.
 */
export const open = ownerMutation({
  args: { date: v.string(), leaveInTrash: v.optional(v.boolean()), withTemplate: v.optional(v.boolean()) },
  handler: async (ctx, args): Promise<Id<"notes">> => {
    const { date, leaveInTrash, withTemplate = false } = args;
    assertCalendarDate(date);
    const { note } = await dayNote(ctx, date, { withTemplate });
    if (note.deletedAt !== undefined && !leaveInTrash) {
      await restoreNote(ctx, note);
    }
    return note._id;
  },
});

/** The 소유자's 데일리 노트 outside the 휴지통, newest date first. */
export const list = ownerQuery({
  args: {},
  handler: async (ctx) => {
    const notes = await ctx.db
      .query("notes")
      .withIndex("by_deleted_and_daily_date", (q) =>
        q.eq("userId", ctx.owner._id).eq("deletedAt", undefined).eq("isDailyNote", true),
      )
      .order("desc")
      .take(LIST_LIMIT);
    return notes.flatMap((n) => (n.dailyNoteDate === undefined ? [] : [{ _id: n._id, date: n.dailyNoteDate }]));
  },
});
