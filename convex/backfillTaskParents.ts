// convex/backfillTaskParents.ts
//
// One-off: give each 태스크 whose checkbox sits in another 태스크's detail
// that 태스크 as its parent, when it has none yet (issue #71). Later 하위
// 태스크 get theirs when they are made. Running it again changes nothing,
// and this file goes once it has run on every deployment.
//
//   npx convex run backfillTaskParents:run

import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { internalMutation } from "./_generated/server";
import { docTaskIds, type DocNode } from "./noteDoc";
import { checkParent } from "./tasks";

const PAGE_SIZE = 50;

export const run = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, args) => {
    const page = await ctx.db.query("tasks").paginate({ cursor: args.cursor ?? null, numItems: PAGE_SIZE });
    let adopted = 0;
    for (const parent of page.page) {
      const owner = await ctx.db.get(parent.userId);
      if (owner === null) continue;
      for (const id of detailTaskIds(parent)) {
        const childId = ctx.db.normalizeId("tasks", id);
        const child = childId && (await ctx.db.get(childId));
        if (!child || child.userId !== parent.userId || child.parentId !== undefined) continue;
        try {
          await checkParent({ db: ctx.db, owner }, child._id, parent._id);
        } catch {
          continue; // A 태스크 pasted into its own detail, or a loop through details.
        }
        await ctx.db.patch(child._id, { parentId: parent._id });
        adopted++;
      }
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.backfillTaskParents.run, { cursor: page.continueCursor });
    }
    return { adopted, done: page.isDone };
  },
});

/** The 태스크 a stored detail's checkboxes carry. A detail still in markdown (ADR-0012) has none to read. */
function detailTaskIds(task: Doc<"tasks">): string[] {
  if (!task.detail) return [];
  let blocks: unknown;
  try {
    blocks = JSON.parse(task.detail);
  } catch {
    return [];
  }
  return Array.isArray(blocks) ? docTaskIds({ type: "doc", content: blocks as DocNode[] }) : [];
}
