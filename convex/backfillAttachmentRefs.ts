// convex/backfillAttachmentRefs.ts
//
// One-off: fill `attachmentRefs` for bodies saved before 첨부 were counted,
// then mark the 첨부 no body shows as orphaned (ADR-0019). Every later save
// keeps the rows matched, so this file goes once it has run on every
// deployment. It walks 노트 bodies, then 태스크 details, then 첨부, and
// can run again from the start.
//
//   npx convex run backfillAttachmentRefs:run

import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalMutation } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { type AttachmentHolder, indexAttachmentRefs } from "./attachments";
import { type DocNode, parseDetail, parseDoc } from "./noteDoc";

const PAGE_SIZE = 50;

const STEPS = ["notes", "tasks", "orphans"] as const;
type Step = (typeof STEPS)[number];

export const run = internalMutation({
  args: {
    step: v.optional(v.union(v.literal("notes"), v.literal("tasks"), v.literal("orphans"))),
    cursor: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, args) => {
    const step: Step = args.step ?? "notes";
    const page = { cursor: args.cursor ?? null, numItems: PAGE_SIZE };
    const { done, continueCursor } = await RUN_STEP[step](ctx, page);
    const next = STEPS[STEPS.indexOf(step) + 1];
    if (!done) {
      await ctx.scheduler.runAfter(0, internal.backfillAttachmentRefs.run, { step, cursor: continueCursor });
    } else if (next !== undefined) {
      await ctx.scheduler.runAfter(0, internal.backfillAttachmentRefs.run, { step: next });
    }
    return { step, done };
  },
});

type Page = { cursor: string | null; numItems: number };
type PageDone = { done: boolean; continueCursor: string };

const RUN_STEP: Record<Step, (ctx: MutationCtx, page: Page) => Promise<PageDone>> = {
  notes: async (ctx, page) => {
    const bodies = await ctx.db.query("noteBodies").paginate(page);
    for (const body of bodies.page) {
      await indexAs(ctx, body.userId, body.noteId, parseDoc(body.doc));
    }
    return { done: bodies.isDone, continueCursor: bodies.continueCursor };
  },
  tasks: async (ctx, page) => {
    const tasks = await ctx.db.query("tasks").paginate(page);
    for (const task of tasks.page) {
      if (task.detail !== undefined) await indexAs(ctx, task.userId, task._id, parseDetail(task.detail));
    }
    return { done: tasks.isDone, continueCursor: tasks.continueCursor };
  },
  orphans: async (ctx, page) => {
    const attachments = await ctx.db.query("attachments").paginate(page);
    for (const attachment of attachments.page) {
      if (attachment.orphanedAt !== undefined) continue;
      const ref = await ctx.db
        .query("attachmentRefs")
        .withIndex("by_attachment", (q) => q.eq("attachmentId", attachment._id))
        .first();
      if (ref === null) await ctx.db.patch(attachment._id, { orphanedAt: Date.now() });
    }
    return { done: attachments.isDone, continueCursor: attachments.continueCursor };
  },
};

async function indexAs(
  ctx: MutationCtx,
  userId: Id<"users">,
  holderId: AttachmentHolder,
  doc: DocNode,
): Promise<void> {
  const owner = await ctx.db.get(userId);
  if (owner !== null) await indexAttachmentRefs({ db: ctx.db, owner }, holderId, doc);
}
