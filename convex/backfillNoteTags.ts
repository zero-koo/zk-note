// convex/backfillNoteTags.ts
//
// One-off: index the 태그 in 노트 saved before them (ADR-0038). No body is
// changed. `count` says first how many there are, and writes nothing. Every
// later save keeps the rows matched, so this file goes once it has run on
// every deployment.
//
//   npx convex run backfillNoteTags:count
//   npx convex run backfillNoteTags:run

import { v } from "convex/values";
import { internal } from "./_generated/api.js";
import { internalAction, internalQuery } from "./_generated/server.js";
import { parseDoc } from "./noteDoc.ts";
import { indexTags } from "./notes.ts";
import { docTags } from "./tagText.ts";
import { internalMutation } from "./trackedDb.ts";

/** A body may be 1 MB, and as much again in its search text: these fit in the 16 MiB one transaction reads. */
const PAGE_SIZE = 7;

const cursor = v.union(v.string(), v.null());

export const countPage = internalQuery({
  args: { cursor },
  handler: async (ctx, args) => {
    const page = await ctx.db.query("noteBodies").paginate({ cursor: args.cursor, numItems: PAGE_SIZE });
    const tags = page.page.map((body) => docTags(parseDoc(body.doc)));
    return {
      notes: tags.length,
      tags: tags.filter((found) => found.length > 0),
      next: page.isDone ? null : page.continueCursor,
    };
  },
});

/** Numbers only: what the 태그 are is the 소유자's to see. */
export const count = internalAction({
  args: {},
  handler: async (ctx): Promise<{ notes: number; notesWithTags: number; tags: number }> => {
    const names = new Set<string>();
    let notes = 0;
    let notesWithTags = 0;
    let next: string | null = null;
    do {
      const page: { notes: number; tags: string[][]; next: string | null } = await ctx.runQuery(
        internal.backfillNoteTags.countPage,
        { cursor: next },
      );
      notes += page.notes;
      notesWithTags += page.tags.length;
      for (const tag of page.tags.flat()) {
        names.add(tag);
      }
      ({ next } = page);
    } while (next !== null);
    return { notes, notesWithTags, tags: names.size };
  },
});

export const run = internalMutation({
  args: { cursor: v.optional(cursor) },
  handler: async (ctx, args) => {
    const page = await ctx.db.query("noteBodies").paginate({ cursor: args.cursor ?? null, numItems: PAGE_SIZE });
    for (const body of page.page) {
      const owner = await ctx.db.get(body.userId);
      if (owner === null) {
        continue;
      }
      await indexTags({ db: ctx.db, owner }, body.noteId, parseDoc(body.doc));
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.backfillNoteTags.run, { cursor: page.continueCursor });
    }
    return { indexed: page.page.length, done: page.isDone };
  },
});
