// convex/migrateCriteria.ts
//
// One-off (ADR-0023): turn the 하위 태스크 of the 티켓 named into those
// 티켓's 완료 조건, in order and checked where they were closed, and move the
// 하위 태스크 to the 휴지통. Only the 티켓 in `numbers` are touched: which
// 하위 태스크 are really 완료 조건 is the 소유자's to say, not guessed here.
// Without `apply` it changes nothing and answers what it would do.
//
//   npx convex run migrateCriteria:run '{"project":"zk-note","numbers":[2,3]}'
//   npx convex run migrateCriteria:run '{"project":"zk-note","numbers":[2,3],"apply":true}'
//
// A checklist item holds text and a check. `loses` in the answer names what
// else a 하위 태스크 has; while any is listed, `apply` is refused. Leave such
// a 하위 태스크 as it is with `keep`, or give `acceptLoss`: the 태스크 stays
// in the 휴지통 for 30 days either way.
//
// Running it again changes nothing: an item takes its 하위 태스크's id, and
// only 하위 태스크 outside the 휴지통 are read. This file goes once it has
// run on prod.

import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel.js";
import type { MutationCtx } from "./_generated/server.js";
import { criterionText } from "./criterion.ts";
import { CRITERIA_LIMIT } from "./limits.ts";
import { docTaskIds } from "./noteDoc.ts";
import { isClosed } from "./taskStatus.ts";
import { readDetail } from "./tasks.ts";
import { indexTaskText } from "./taskTexts.ts";
import { liveChildren, trashTask } from "./taskTree.ts";
import { internalMutation } from "./trackedDb.ts";

type Criterion = NonNullable<Doc<"tasks">["criteria"]>[number];
type Item = Criterion & { loses: string[] };

export const run = internalMutation({
  args: {
    project: v.string(),
    numbers: v.array(v.number()),
    keep: v.optional(v.array(v.id("tasks"))),
    acceptLoss: v.optional(v.boolean()),
    apply: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    // `unique` refuses a name two 소유자 use rather than pick one.
    const project = await ctx.db
      .query("projects")
      .filter((q) => q.eq(q.field("name"), args.project))
      .unique();
    const owner = project && (await ctx.db.get(project.userId));
    if (!(project && owner)) {
      throw new Error(`Unknown project: ${args.project}`);
    }

    const live = await ctx.db
      .query("tasks")
      .withIndex("by_deleted", (q) => q.eq("userId", owner._id).eq("deletedAt", undefined))
      .collect();
    const pointedAt = new Set(live.flatMap((task) => [...(task.blockedBy ?? []), task.duplicateOf]));

    const tickets: { ticket: Doc<"tasks">; moving: Doc<"tasks">[]; criteria: Criterion[]; items: Item[] }[] = [];
    for (const number of new Set(args.numbers)) {
      const ticket = await ctx.db
        .query("tasks")
        .withIndex("by_number", (q) => q.eq("projectId", project._id).eq("number", number))
        .unique();
      if (ticket === null || ticket.deletedAt !== undefined) {
        throw new Error(`Task not found: ${args.project}#${number}`);
      }

      const children = await liveChildren({ db: ctx.db, owner }, ticket._id);
      const moving = children.filter((child) => !args.keep?.includes(child._id));
      const criteria = [...(ticket.criteria ?? [])];
      const items: Item[] = [];
      for (const child of moving) {
        const text = criterionText(child.title.trim() || "(제목 없음)");
        const item = { id: child._id as string, text, done: isClosed(child.status) };
        const loses = await beyondText(ctx, ticket, child);
        if (pointedAt.has(child._id)) {
          loses.push("a blocker or original of another task");
        }
        items.push({ ...item, loses });
        if (!criteria.some(({ id }) => id === item.id)) {
          criteria.push(item);
        }
      }
      if (criteria.length > CRITERIA_LIMIT) {
        throw new Error(`${args.project}#${number}: at most ${CRITERIA_LIMIT} criteria`);
      }
      tickets.push({ ticket, moving, criteria, items });
    }

    const losing = tickets.flatMap(({ items }) => items).filter(({ loses }) => loses.length > 0);
    if (args.apply && losing.length > 0 && !args.acceptLoss) {
      throw new Error(
        "Nothing was changed. These hold more than a checklist item can: " +
          losing.map(({ id, text, loses }) => `${id} "${text}" (${loses.join(", ")})`).join("; "),
      );
    }
    if (args.apply) {
      for (const { ticket, moving, criteria } of tickets) {
        if (moving.length === 0) {
          continue;
        }
        await ctx.db.patch(ticket._id, { criteria });
        await indexTaskText(ctx, ticket._id);
        for (const child of moving) {
          await trashTask({ db: ctx.db, scheduler: ctx.scheduler, owner }, child);
        }
      }
    }
    return {
      applied: args.apply === true,
      tickets: tickets.map(({ ticket, items }) => ({
        ref: `${args.project}#${ticket.number}`,
        title: ticket.title,
        items,
      })),
    };
  },
});

/** What a 하위 태스크 has that its line in a checklist will not. */
async function beyondText(ctx: MutationCtx, ticket: Doc<"tasks">, child: Doc<"tasks">): Promise<string[]> {
  const comment = await ctx.db
    .query("taskEvents")
    .withIndex("by_task", (q) => q.eq("taskId", child._id))
    .filter((q) => q.eq(q.field("kind"), "comment"))
    .first();
  const below = await ctx.db
    .query("tasks")
    .withIndex("by_parent", (q) => q.eq("parentId", child._id).eq("deletedAt", undefined))
    .first();
  const inNote = await ctx.db
    .query("noteTaskRefs")
    .withIndex("by_task", (q) => q.eq("taskId", child._id))
    .first();
  const has: [string, boolean][] = [
    ["number", child.number !== undefined],
    ["due date", child.dueDate !== undefined],
    ["note of its own", child.linkedNoteId !== undefined && child.linkedNoteId !== ticket.linkedNoteId],
    ["date of its own", child.linkedDate !== undefined && child.linkedDate !== ticket.linkedDate],
    ["kind", child.kind !== undefined],
    ["tags", child.tags.length > 0],
    ["detail", (child.detail ?? "") !== ""],
    ["comments", comment !== null],
    ["subtasks", below !== null],
    ["criteria", (child.criteria ?? []).length > 0],
    ["links", (child.links ?? []).length > 0],
    ["blockers", (child.blockedBy ?? []).length > 0],
    ["status canceled", child.status === "canceled"],
    ["checkbox in a note", inNote !== null],
    ["checkbox in the parent's detail", docTaskIds(readDetail(ticket.detail ?? "")).includes(child._id)],
  ];
  return has.flatMap(([what, holds]) => (holds ? [what] : []));
}
