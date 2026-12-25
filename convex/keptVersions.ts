// convex/keptVersions.ts
//
// What of a 노트 goes into its 지난 기록 (ADR-0052), and when it leaves. A save
// keeps the body it replaces, in the same transaction. Not each one: the app
// saves twice a second while typing.

import { type Infer, v } from "convex/values";
import type { Doc } from "./_generated/dataModel.js";
import type { MutationCtx } from "./_generated/server.js";
import { EMPTY_DOC } from "./noteDoc.ts";

/** Who wrote a body, where that is not the 소유자 in the app. `savedAt` is of the 지난 모습 that was put back. */
export const bodyAuthorValidator = v.union(
  v.object({ kind: v.literal("agent"), name: v.string() }),
  v.object({ kind: v.literal("restored"), savedAt: v.number() }),
);
export type BodyAuthor = Infer<typeof bodyAuthorValidator>;

/** While a 노트 is being written, one is kept this often. */
export const KEEP_EVERY_MS = 10 * 60 * 1000;

/**
 * What takes this much away keeps what was there, however soon. A checkbox or
 * an 첨부 alone is more of the stored document, and so is a paragraph of a line.
 */
export const CUT_CHARS = 80;

/**
 * Keep `body`, about to be replaced by `next`, if it is due. An empty one only
 * when a 지난 모습 takes its place, which can then be taken back. Returns the
 * `longest` that goes with `next`.
 */
export async function keepReplaced(
  ctx: Pick<MutationCtx, "db">,
  body: Doc<"noteBodies">,
  next: { doc: string; text: string; by: BodyAuthor | undefined },
): Promise<number> {
  const longest = Math.max(body.longest ?? body.doc.length, next.doc.length);
  if ((body.doc === EMPTY_DOC && next.by?.kind !== "restored") || body.doc === next.doc) {
    return longest;
  }
  const last = await ctx.db
    .query("noteVersions")
    .withIndex("by_note", (q) => q.eq("noteId", body.noteId))
    .order("desc")
    .first();
  const isDue =
    Date.now() - (last?._creationTime ?? body._creationTime) >= KEEP_EVERY_MS ||
    longest - next.doc.length >= CUT_CHARS ||
    replacedChars(body.text, next.text) >= CUT_CHARS ||
    !isSameHand(body.by, next.by);
  if (!isDue) {
    return longest;
  }
  const { userId, noteId, version, by } = body;
  // One saved before the time was kept goes by its 노트's.
  const savedAt = body.savedAt ?? (await ctx.db.get(noteId))?.updatedAt ?? Date.now();
  const bodyId = await ctx.db.insert("noteVersionBodies", { doc: body.doc });
  await ctx.db.insert("noteVersions", { userId, noteId, bodyId, version, savedAt, length: body.text.length, by });
  return next.doc.length;
}

/** How much of `last` is between what it begins and what it ends with in common with `next`. */
function replacedChars(last: string, next: string): number {
  const shorter = Math.min(last.length, next.length);
  let start = 0;
  while (start < shorter && last[start] === next[start]) {
    start += 1;
  }
  let end = 0;
  while (end < shorter - start && last.at(-1 - end) === next.at(-1 - end)) {
    end += 1;
  }
  return last.length - start - end;
}

/** Whether `next` goes on with what `last` wrote. Putting back a 지난 모습 goes on with nothing. */
function isSameHand(last: BodyAuthor | undefined, next: BodyAuthor | undefined): boolean {
  if (last?.kind === "agent" && next?.kind === "agent") {
    return last.name === next.name;
  }
  return last === undefined && next === undefined;
}
