// convex/backfillTaskParents.ts
//
// One-off: give each 태스크 whose checkbox sits in another 태스크's detail
// that 태스크 as its parent, when it has none yet (issue #71). Later 하위
// 태스크 get theirs when the detail is saved (`adoptDetailChildren`). Running it again changes nothing,
// and this file goes once it has run on every deployment.
//
//   npx convex run backfillTaskParents:run

import { v } from "convex/values";
import { internal } from "./_generated/api.js";
import { internalMutation } from "./_generated/server.js";
import { adoptDetailChildren } from "./tasks.ts";

const PAGE_SIZE = 50;

export const run = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, args) => {
    const page = await ctx.db.query("tasks").paginate({ cursor: args.cursor ?? null, numItems: PAGE_SIZE });
    let adopted = 0;
    for (const parent of page.page) {
      const owner = await ctx.db.get(parent.userId);
      if (owner === null || !parent.detail) {
        continue;
      }
      adopted += await adoptDetailChildren({ db: ctx.db, owner }, parent, parent.detail);
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.backfillTaskParents.run, { cursor: page.continueCursor });
    }
    return { adopted, done: page.isDone };
  },
});
