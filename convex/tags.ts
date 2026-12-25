// convex/tags.ts
//
// The 태그 of the 소유자's 노트 (ADR-0038). A 태그 is text in a body, so there
// is none to make or keep here: `noteTags` is what the bodies say, and to
// rename one is to change every body that has it.

import { v } from "convex/values";
import { internal } from "./_generated/api.js";
import type { Doc, Id } from "./_generated/dataModel.js";
import { TAG_PAIR_LIMIT } from "./limits.ts";
import { findLiveNote, retagNote } from "./notes.ts";
import { type OwnerMutationCtx, ownerMutation, ownerQuery, type Reader } from "./owner.ts";
import { isTag, isWithin, type Retag, retagFields, retaggedName } from "./tagText.ts";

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
  handler: async (ctx): Promise<{ notes: TaggedNote[]; cut: boolean }> => {
    const { noteIds, cut } = await taggedNoteIds(ctx);
    return { notes: (await liveNotes(ctx, noteIds)).map(summary), cut };
  },
});

/** Every 노트 with a 태그, in the 휴지통 or not. */
export async function taggedNoteIds(ctx: Reader): Promise<{ noteIds: Id<"notes">[]; cut: boolean }> {
  const pairs = await ctx.db
    .query("noteTags")
    .withIndex("by_tag", (q) => q.eq("userId", ctx.owner._id))
    .take(TAG_PAIR_LIMIT);
  return { noteIds: notesOf(pairs), cut: pairs.length === TAG_PAIR_LIMIT };
}

const notesOf = (pairs: Doc<"noteTags">[]) => [...new Set(pairs.map(({ noteId }) => noteId))];

const summary = ({ _id, title, isDailyNote, updatedAt, tags }: Doc<"notes">): TaggedNote => ({
  _id,
  title,
  isDailyNote,
  updatedAt,
  tags,
});

async function liveNotes(ctx: Reader, ids: Id<"notes">[]): Promise<Doc<"notes">[]> {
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

/** The 노트 with `tag` or one under it, in the 휴지통 or not. */
export const noteIdsWithin = async (ctx: Reader, tag: string): Promise<Id<"notes">[]> => notesOf(await pairsWithin(ctx, tag));

/** How many 노트 a rename of `tag` changes, and how many of them are in the 휴지통. */
export const usage = ownerQuery({
  args: { tag: v.string() },
  handler: async (ctx, args): Promise<{ notes: number; inTrash: number }> => {
    const noteIds = await noteIdsWithin(ctx, args.tag.normalize("NFC"));
    const live = await liveNotes(ctx, noteIds);
    return { notes: noteIds.length, inTrash: noteIds.length - live.length };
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
  args: retagFields,
  handler: async (ctx, args): Promise<{ notes: number }> => {
    const retag: Retag = { from: args.from.normalize("NFC"), to: args.to?.normalize("NFC") ?? null };
    if (retag.to !== null && !isTag(retag.to)) {
      throw new Error("Not a tag name");
    }
    if (retag.from === retag.to) {
      return { notes: 0 };
    }
    const noteIds = await notesToRename(ctx, retag);
    await renameIn(ctx, noteIds, retag);
    return { notes: noteIds.length };
  },
});

/** The 노트 `retag` changes, in the 휴지통 or not. Throws when it cannot be done. */
export async function notesToRename(ctx: Reader, retag: Retag): Promise<Id<"notes">[]> {
  const pairs = await pairsWithin(ctx, retag.from);
  if (pairs.length === TAG_PAIR_LIMIT) {
    throw new Error("Tag is in too many notes to rename at once");
  }
  for (const { tag } of pairs) {
    const next = retaggedName(tag, retag);
    if (next !== null && !isTag(next)) {
      throw new Error("A tag under it would be too long");
    }
  }
  return notesOf(pairs);
}

/** The renames the scheduler has yet to finish. */
export const runningRenames = async (ctx: Reader): Promise<Doc<"tagRenames">[]> =>
  await ctx.db
    .query("tagRenames")
    .withIndex("by_user", (q) => q.eq("userId", ctx.owner._id))
    .collect();

/** Do `retag` in `noteIds`, those `notesToRename` gave for it. */
export async function renameIn(ctx: OwnerMutationCtx, noteIds: Id<"notes">[], retag: Retag): Promise<void> {
  // The 노트 an earlier rename has yet to reach are not among them by the name they will have.
  const running = await runningRenames(ctx);
  for (const { _id, retags } of running) {
    await ctx.db.patch(_id, { retags: [...retags, retag] });
  }
  const waiting = new Set(running.flatMap((earlier) => earlier.noteIds));
  // Named once and for all: with `여행` renamed `여행/국내`, asking which
  // 노트 still have it would never end.
  const renameId = await ctx.db.insert("tagRenames", {
    userId: ctx.owner._id,
    noteIds: noteIds.filter((id) => !waiting.has(id)),
    retags: [retag],
  });
  await continueRename(ctx, renameId);
}

/**
 * Whether renaming back undoes a rename, and asking for it again changes
 * nothing more. Not when a 태그 within `to` is there already, as the two would
 * become one, nor when one is still within `from` after it.
 */
export async function isReversible(ctx: Reader, { from, to }: { from: string; to: string }): Promise<boolean> {
  const there = (await pairsWithin(ctx, to)).map(({ tag }) => tag);
  // `여행` to `여행/국내`: what has the new name has the old one above it.
  if (isWithin(to, from)) {
    return there.length === 0;
  }
  if (there.some((tag) => !isWithin(tag, from))) {
    return false;
  }
  // `여행/국내` to `여행`: `여행/국내/국내` would become `여행/국내`.
  return !(await pairsWithin(ctx, from)).some(({ tag }) => isWithin(to + tag.slice(from.length), from));
}

/** How much text one transaction renames in: each body is read and written back with its search text, of 16 MiB each way. */
const BATCH_BYTES = 2_000_000;
/** How many 노트: each takes a handful of reads. */
const BATCH_NOTES = 100;
/** And how many 태그 those have, whose rows are read and may all be written anew. */
const BATCH_TAGS = 4000;

/** Rename in as many of the 노트 left as fit, and leave the rest to the next transaction. */
export async function continueRename(ctx: OwnerMutationCtx, renameId: Id<"tagRenames">): Promise<void> {
  const unfinished = await ctx.db.get(renameId);
  if (unfinished === null || unfinished.userId !== ctx.owner._id) {
    return;
  }
  const { noteIds, retags } = unfinished;
  let [done, bytes, tags] = [0, 0, 0];
  while (done < noteIds.length && done < BATCH_NOTES && bytes < BATCH_BYTES && tags < BATCH_TAGS) {
    const note = await ctx.db.get(noteIds[done]);
    done += 1;
    // Deleted for good since the rename was asked for.
    if (note === null || note.userId !== ctx.owner._id) {
      continue;
    }
    for (const retag of retags) {
      bytes += await retagNote(ctx, note._id, retag);
      tags += note.tags.length;
    }
  }
  const rest = noteIds.slice(done);
  if (rest.length === 0) {
    return await ctx.db.delete(renameId);
  }
  await ctx.db.patch(renameId, { noteIds: rest });
  await ctx.scheduler.runAfter(0, internal.crons.renameTag, { renameId });
}
