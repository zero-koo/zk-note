// convex/backfillTaskTexts.ts
//
// One-off: fill `taskTexts` for 태스크 from before zk-note#169, those in the
// 휴지통 too. Every later change keeps the rows matched, so this file goes once
// it has run on every deployment. Running it again changes nothing.
//
//   npx convex run backfillTaskTexts:run

import { v } from "convex/values";
import { internal } from "./_generated/api.js";
import { internalMutation } from "./_generated/server.js";
import { indexTaskText } from "./taskTexts.ts";

const PAGE_SIZE = 50;

export const run = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, args) => {
    const page = await ctx.db.query("tasks").paginate({ cursor: args.cursor ?? null, numItems: PAGE_SIZE });
    for (const task of page.page) {
      await indexTaskText(ctx, task._id);
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.backfillTaskTexts.run, { cursor: page.continueCursor });
    }
    return { indexed: page.page.length, done: page.isDone };
  },
});
