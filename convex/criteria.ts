// convex/criteria.ts
//
// Changing a 태스크's 완료 조건 (ADR-0023), one item at a time. Each change
// reads the list and writes it back in one mutation, so two made at once both
// land. Checking every item does not touch the 태스크's status.

import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel.js";
import { type Criterion, criterionText, dropCriterion, editCriterion, moveCriterion } from "./criterion.ts";
import { CRITERIA_LIMIT } from "./limits.ts";
import { type Actor, getOwned, ownerMutation } from "./owner.ts";
import { indexTaskText } from "./taskTexts.ts";

export const add = ownerMutation({
  args: { taskId: v.id("tasks"), text: v.string() },
  handler: async (ctx, args) => await changeCriteria(ctx, args.taskId, (list) => appendCriteria(list, [args.text])),
});

export const update = ownerMutation({
  args: { taskId: v.id("tasks"), id: v.string(), text: v.optional(v.string()), done: v.optional(v.boolean()) },
  handler: async (ctx, { taskId, id, ...patch }) =>
    await changeCriteria(ctx, taskId, (list) => editCriterion(list, id, patch)),
});

export const remove = ownerMutation({
  args: { taskId: v.id("tasks"), id: v.string() },
  handler: async (ctx, args) => await changeCriteria(ctx, args.taskId, (list) => dropCriterion(list, args.id)),
});

/** Put an item right before `beforeId`, or last (`null`). */
export const move = ownerMutation({
  args: { taskId: v.id("tasks"), id: v.string(), beforeId: v.union(v.string(), v.null()) },
  handler: async (ctx, args) => await changeCriteria(ctx, args.taskId, (list) => moveCriterion(list, args.id, args.beforeId)),
});

/** Run `change` on an owned 태스크's list as it now is, and store what it gives. */
export async function changeCriteria(
  ctx: Actor,
  taskId: Id<"tasks">,
  change: (list: readonly Criterion[]) => Criterion[],
): Promise<void> {
  const task: Doc<"tasks"> = await getOwned(ctx, "tasks", taskId);
  const criteria = change(task.criteria ?? []);
  if (criteria.length > CRITERIA_LIMIT) {
    throw new Error(`At most ${CRITERIA_LIMIT} criteria`);
  }
  await ctx.db.patch(task._id, { criteria, updatedAt: Date.now() });
  await indexTaskText(ctx, task._id);
}

export function appendCriteria(list: readonly Criterion[], texts: readonly string[]): Criterion[] {
  return [...list, ...texts.map((text) => ({ id: crypto.randomUUID(), text: criterionText(text), done: false }))];
}
