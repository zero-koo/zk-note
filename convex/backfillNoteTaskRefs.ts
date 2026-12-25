// convex/backfillNoteTaskRefs.ts
//
// One-off: fill `noteTaskRefs` for 노트 saved before the 휴지통 (ADR-0017).
// Every later save keeps the rows matched, so this file goes once it has run
// on every deployment.
//
//   npx convex run backfillNoteTaskRefs:run

import { v } from "convex/values";
import { internal } from "./_generated/api.js";
import { internalMutation } from "./_generated/server.js";
import { parseDoc } from "./noteDoc.ts";
import { indexTaskRefs } from "./notes.ts";

const PAGE_SIZE = 50;

export const run = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, args) => {
    const page = await ctx.db.query("noteBodies").paginate({ cursor: args.cursor ?? null, numItems: PAGE_SIZE });
    for (const body of page.page) {
      const owner = await ctx.db.get(body.userId);
      if (owner === null) {
        continue;
      }
      await indexTaskRefs({ db: ctx.db, owner }, body.noteId, parseDoc(body.doc));
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.backfillNoteTaskRefs.run, {
        cursor: page.continueCursor,
      });
    }
    return { indexed: page.page.length, done: page.isDone };
  },
});
