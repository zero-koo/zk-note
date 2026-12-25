// convex/backfillAttachmentRefs.ts
//
// One-off: fill `attachmentRefs` for bodies saved before 첨부 were counted,
// then mark the 첨부 no body shows as orphaned (ADR-0019). Every later save
// keeps the rows matched, so this file goes once it has run on every
// deployment. It walks 노트 bodies, then 태스크 details, then 첨부, and
// can run again from the start. A 노트 body that does not parse is skipped
// and counted, so one bad row cannot stop the run; its 첨부 end up orphaned.
// A detail still in markdown shows none.
//
//   npx convex run backfillAttachmentRefs:run

import { v } from "convex/values";
import { internal } from "./_generated/api.js";
import type { Id } from "./_generated/dataModel.js";
import type { MutationCtx } from "./_generated/server.js";
import { internalMutation } from "./_generated/server.js";
import { type AttachmentHolder, indexAttachmentRefs, orphanIfUnshown } from "./attachments.ts";
import { type DocNode, parseDoc } from "./noteDoc.ts";
import { readDetail } from "./tasks.ts";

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
    const { done, continueCursor, skipped } = await RUN_STEP[step](ctx, page);
    const next = STEPS[STEPS.indexOf(step) + 1];
    if (!done) {
      await ctx.scheduler.runAfter(0, internal.backfillAttachmentRefs.run, { step, cursor: continueCursor });
    } else if (next !== undefined) {
      await ctx.scheduler.runAfter(0, internal.backfillAttachmentRefs.run, { step: next });
    }
    return { step, done, skipped };
  },
});

interface Page {
  cursor: string | null;
  numItems: number;
}
interface PageDone {
  done: boolean;
  continueCursor: string;
  skipped: number;
}

const RUN_STEP: Record<Step, (ctx: MutationCtx, page: Page) => Promise<PageDone>> = {
  notes: async (ctx, page) => {
    const bodies = await ctx.db.query("noteBodies").paginate(page);
    let skipped = 0;
    for (const body of bodies.page) {
      if (!(await indexAs(ctx, body.userId, body.noteId, () => parseDoc(body.doc)))) {
        skipped += 1;
      }
    }
    return { done: bodies.isDone, continueCursor: bodies.continueCursor, skipped };
  },
  tasks: async (ctx, page) => {
    const tasks = await ctx.db.query("tasks").paginate(page);
    for (const { detail, userId, _id } of tasks.page) {
      if (detail !== undefined) {
        await indexAs(ctx, userId, _id, () => readDetail(detail));
      }
    }
    return { done: tasks.isDone, continueCursor: tasks.continueCursor, skipped: 0 };
  },
  orphans: async (ctx, page) => {
    const attachments = await ctx.db.query("attachments").paginate(page);
    for (const attachment of attachments.page) {
      await orphanIfUnshown(ctx.db, attachment._id);
    }
    return { done: attachments.isDone, continueCursor: attachments.continueCursor, skipped: 0 };
  },
};

async function indexAs(
  ctx: MutationCtx,
  userId: Id<"users">,
  holderId: AttachmentHolder,
  parse: () => DocNode,
): Promise<boolean> {
  let doc: DocNode;
  try {
    doc = parse();
  } catch {
    return false;
  }
  const owner = await ctx.db.get(userId);
  if (owner !== null) {
    await indexAttachmentRefs({ db: ctx.db, owner }, holderId, doc);
  }
  return true;
}
