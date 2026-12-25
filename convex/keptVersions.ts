// convex/keptVersions.ts
//
// What of a 노트 goes into its 지난 기록 (ADR-0052), and when it leaves. A save
// keeps the body it replaces, in the same transaction. Not each one: the app
// saves twice a second while typing.

import { type Infer, v } from "convex/values";
import { internal } from "./_generated/api.js";
import type { Doc, Id } from "./_generated/dataModel.js";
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
 * A save that takes this much off the stored document keeps what was there,
 * however soon. A checkbox or an 첨부 alone is over 80 characters of it.
 */
export const BIG_CUT_CHARS = 300;

/** Keep `body`, about to be replaced by `next`, if it is due. An empty one only when a 지난 모습 takes its place, which can then be taken back. */
export async function keepReplaced(
  ctx: Pick<MutationCtx, "db">,
  body: Doc<"noteBodies">,
  next: { doc: string; by?: BodyAuthor },
): Promise<void> {
  if ((body.doc === EMPTY_DOC && next.by?.kind !== "restored") || body.doc === next.doc) {
    return;
  }
  const last = await ctx.db
    .query("noteVersions")
    .withIndex("by_note", (q) => q.eq("noteId", body.noteId))
    .order("desc")
    .first();
  const isDue =
    Date.now() - (last?._creationTime ?? body._creationTime) >= KEEP_EVERY_MS ||
    body.doc.length - next.doc.length >= BIG_CUT_CHARS ||
    !isSameHand(body.by, next.by);
  if (!isDue) {
    return;
  }
  const { userId, noteId, version, by } = body;
  // One saved before the time was kept goes by its 노트's.
  const savedAt = body.savedAt ?? (await ctx.db.get(noteId))?.updatedAt ?? Date.now();
  const bodyId = await ctx.db.insert("noteVersionBodies", { doc: body.doc });
  await ctx.db.insert("noteVersions", { userId, noteId, bodyId, version, savedAt, length: body.text.length, by });
}

/** Whether `next` goes on with what `last` wrote. Putting back a 지난 모습 goes on with nothing. */
function isSameHand(last: BodyAuthor | undefined, next: BodyAuthor | undefined): boolean {
  if (last?.kind === "agent" && next?.kind === "agent") {
    return last.name === next.name;
  }
  return last === undefined && next === undefined;
}

/** A body is up to 1 MB: this many fit in what one mutation may read. */
const DROP_BATCH = 10;

/** Delete some of `versions`, bodies and all. Returns whether there may be more. */
export async function dropSome(
  ctx: Pick<MutationCtx, "db">,
  versions: { take: (n: number) => Promise<Doc<"noteVersions">[]> },
): Promise<boolean> {
  const some = await versions.take(DROP_BATCH);
  for (const { _id, bodyId } of some) {
    await ctx.db.delete(bodyId);
    await ctx.db.delete(_id);
  }
  return some.length === DROP_BATCH;
}

/** Have the 지난 기록 of a 노트 deleted for good go too. */
export const dropVersions = async (ctx: Pick<MutationCtx, "scheduler">, noteId: Id<"notes">): Promise<void> =>
  void (await ctx.scheduler.runAfter(0, internal.crons.dropNoteVersions, { noteId }));
