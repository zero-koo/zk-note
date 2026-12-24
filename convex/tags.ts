// convex/tags.ts
//
// The 태그 of the 소유자's 노트 (ADR-0036). A 태그 is text in a body, so there
// is none to make or keep here: `noteTags` is what the bodies say, and to
// rename one is to change every body that has it.

import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { TAG_PAIR_LIMIT } from "./limits";
import { findLiveNote, retagNote } from "./notes";
import { ownerMutation, ownerQuery, type OwnerMutationCtx, type Reader } from "./owner";
import { isTag, retaggedName, type Retag } from "./tagText";

/** A 노트 with 태그, as a list of them shows it. */
export interface TaggedNote {
  _id: Id<"notes">;
  title: string;
  isDailyNote: boolean;
  updatedAt: number;
  tags: string[];
}

/**
 * Every 노트 with a 태그 outside the 휴지통, most recently edited first. The app
 * makes the list of 태그 and the 노트 of each from this one answer, so all of
 * them are there offline once any has been. Past `TAG_PAIR_LIMIT` it is `cut`.
 */
export const list = ownerQuery({
  args: {},
  handler: async (ctx) => await taggedNotes(ctx),
});

export async function taggedNotes(ctx: Reader): Promise<{ notes: TaggedNote[]; cut: boolean }> {
  const pairs = await ctx.db
    .query("noteTags")
    .withIndex("by_tag", (q) => q.eq("userId", ctx.owner._id))
    .take(TAG_PAIR_LIMIT);
  return { notes: (await liveNotes(ctx, pairs)).map(summary), cut: pairs.length === TAG_PAIR_LIMIT };
}

const summary = ({ _id, title, isDailyNote, updatedAt, tags }: Doc<"notes">): TaggedNote => ({
  _id,
  title,
  isDailyNote,
  updatedAt,
  tags,
});

async function liveNotes(ctx: Reader, pairs: Doc<"noteTags">[]): Promise<Doc<"notes">[]> {
  const ids = [...new Set(pairs.map(({ noteId }) => noteId))];
  const notes = await Promise.all(ids.map((id) => findLiveNote(ctx, id)));
  return notes.filter((note) => note !== null).sort((a, b) => b.updatedAt - a.updatedAt);
}

/** The pairs of `tag` and of every 태그 under it, `TAG_PAIR_LIMIT` at most. */
async function pairsWithin(ctx: Reader, tag: string): Promise<Doc<"noteTags">[]> {
  const own = await ctx.db
    .query("noteTags")
    .withIndex("by_tag", (q) => q.eq("userId", ctx.owner._id).eq("tag", tag))
    .take(TAG_PAIR_LIMIT);
  const under = await ctx.db
    .query("noteTags")
    // `0` is the character after `/`.
    .withIndex("by_tag", (q) => q.eq("userId", ctx.owner._id).gt("tag", `${tag}/`).lt("tag", `${tag}0`))
    .take(TAG_PAIR_LIMIT - own.length);
  return [...own, ...under];
}

/** The 노트 with `tag` or one under it, outside the 휴지통, most recently edited first. */
export const notesWithin = async (ctx: Reader, tag: string): Promise<Doc<"notes">[]> =>
  await liveNotes(ctx, await pairsWithin(ctx, tag));

/** How many 노트 a rename of `tag` changes, and how many of them are in the 휴지통. */
export const usage = ownerQuery({
  args: { tag: v.string() },
  handler: async (ctx, args): Promise<{ notes: number; inTrash: number }> => {
    const pairs = await pairsWithin(ctx, args.tag.normalize("NFC"));
    const notes = new Set(pairs.map(({ noteId }) => noteId)).size;
    const live = (await liveNotes(ctx, pairs)).length;
    return { notes, inTrash: notes - live };
  },
});

/**
 * Rename `from`, and those under it with it, in the text of every 노트 that has
 * it, in the 휴지통 or not. `to` may be a 태그 there is: the two become one. With
 * `to` null the 태그 is deleted: the word stays and its `#` goes.
 *
 * What does not fit in one transaction is left to the scheduler, which goes on
 * when the app closes. Asked again it changes what still has `from`.
 */
export const rename = ownerMutation({
  args: { from: v.string(), to: v.union(v.string(), v.null()) },
  handler: async (ctx, args): Promise<{ notes: number }> => {
    const retag: Retag = { from: args.from.normalize("NFC"), to: args.to?.normalize("NFC") ?? null };
    if (retag.to !== null && !isTag(retag.to)) throw new Error("Not a tag name");
    if (retag.from === retag.to) return { notes: 0 };
    const pairs = await pairsWithin(ctx, retag.from);
    if (pairs.length === TAG_PAIR_LIMIT) throw new Error("Tag is in too many notes to rename at once");
    for (const { tag } of pairs) {
      const next = retaggedName(tag, retag);
      if (next !== null && !isTag(next)) throw new Error("A tag under it would be too long");
    }
    // Named once and for all: with `여행` renamed `여행/국내`, asking which
    // 노트 still have it would never end.
    const noteIds = [...new Set(pairs.map(({ noteId }) => noteId))];
    await retagNotes(ctx, noteIds, retag);
    return { notes: noteIds.length };
  },
});

/** How much text one transaction renames in: each body is read and written back with its search text, of 16 MiB each way. */
const BATCH_BYTES = 2_000_000;
/** And how many 노트: each takes a handful of reads. */
const BATCH_NOTES = 100;

/** `rename` in each of `noteIds`, as many as fit, and the rest in the next transaction. */
export async function retagNotes(ctx: OwnerMutationCtx, noteIds: Id<"notes">[], retag: Retag): Promise<void> {
  let bytes = 0;
  let done = 0;
  while (done < noteIds.length && done < BATCH_NOTES && bytes < BATCH_BYTES) {
    const note = await ctx.db.get(noteIds[done]);
    done += 1;
    // Deleted for good since the rename was asked for.
    if (note === null || note.userId !== ctx.owner._id) continue;
    bytes += await retagNote(ctx, note._id, retag);
  }
  const rest = noteIds.slice(done);
  if (rest.length > 0) {
    await ctx.scheduler.runAfter(0, internal.crons.retagNotes, { userId: ctx.owner._id, noteIds: rest, ...retag });
  }
}
