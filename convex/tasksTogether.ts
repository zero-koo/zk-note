// convex/tasksTogether.ts
//
// Several 태스크 changed at once, by the rules one is (zk-note#167): their
// 프로젝트 and 태그, which need the server there. Their 상태 and 기한 and the
// 휴지통 go through `taskEdits.ts`, an edit for each, from offline too.
//
// All of it is one transaction. A change that no longer fits its 태스크 is left
// out and named in the answer, and the others are made. Each that is made is
// answered with the change that takes it back, for `apply` to be given again.

import { type Infer, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel.js";
import { LIST_LIMIT, TOGETHER_LIMIT } from "./limits.ts";
import { findLiveNote } from "./notes.ts";
import { type Actor, findOwned, ownerMutation, ownerQuery } from "./owner.ts";
import { putInProject, updateTask } from "./tasks.ts";

const projectOrNone = v.union(v.id("projects"), v.null());

const togetherChange = v.union(
  v.object({
    kind: v.literal("project"),
    to: projectOrNone,
    /** Of one that takes another back: where that put it, or it is left as it is, and the 번호 it had before. */
    back: v.optional(v.object({ from: projectOrNone, number: v.optional(v.number()) })),
  }),
  v.object({
    kind: v.literal("tags"),
    add: v.array(v.string()),
    remove: v.array(v.string()),
    /** Of one that takes another back: how they were ordered. */
    order: v.optional(v.array(v.string())),
  }),
);
export type TogetherChange = Infer<typeof togetherChange>;

const oneChange = v.object({ taskId: v.id("tasks"), change: togetherChange });
type OneChange = Infer<typeof oneChange>;

export const apply = ownerMutation({
  args: { changes: v.array(oneChange) },
  handler: async (ctx, { changes }): Promise<{ undo: OneChange[]; left: Id<"tasks">[] }> => {
    if (changes.length > TOGETHER_LIMIT) {
      throw new Error(`At most ${TOGETHER_LIMIT} tasks at once`);
    }
    const undo: OneChange[] = [];
    const left: Id<"tasks">[] = [];
    for (const { taskId, change: asked } of changes) {
      const task = await findOwned(ctx, "tasks", taskId);
      const back = task && (await changeOne(ctx, task, asked));
      if (back === null) {
        left.push(taskId);
      } else if (back !== "same") {
        undo.push({ taskId, change: back });
      }
    }
    return { undo, left };
  },
});

/** Those of `taskIds` that a 노트 has a checkbox for, to ask of before they go to the 휴지통. */
export const inNotes = ownerQuery({
  args: { taskIds: v.array(v.id("tasks")) },
  handler: async (ctx, { taskIds }): Promise<Id<"tasks">[]> => {
    const shown = await Promise.all(
      taskIds.slice(0, TOGETHER_LIMIT).map(async (taskId) => {
        const task = await findOwned(ctx, "tasks", taskId);
        const refs = task
          ? await ctx.db
              .query("noteTaskRefs")
              .withIndex("by_task", (q) => q.eq("taskId", task._id))
              .take(LIST_LIMIT)
          : [];
        for (const { noteId } of refs) {
          if (await findLiveNote(ctx, noteId)) {
            return [taskId];
          }
        }
        return [];
      }),
    );
    return shown.flat();
  },
});

/** What takes it back, "same" where there was nothing to change, or null when it does not fit. */
const changeOne = (ctx: Actor, task: Doc<"tasks">, asked: TogetherChange): Promise<TogetherChange | "same" | null> =>
  asked.kind === "tags" ? changeTags(ctx, task, asked) : changeProject(ctx, task, asked);

async function changeProject(
  ctx: Actor,
  task: Doc<"tasks">,
  { to, back }: Extract<TogetherChange, { kind: "project" }>,
): Promise<TogetherChange | "same" | null> {
  const current = task.projectId ?? null;
  if (current === to) {
    return "same";
  }
  if (back && back.from !== current) {
    return null;
  }
  const project = to === null ? null : await findOwned(ctx, "projects", to);
  // One in 보관 takes no 태스크 (ADR-0022).
  if (to !== null && (project === null || project.archivedAt !== undefined)) {
    return null;
  }
  if (project && back?.number !== undefined && (await isFree(ctx, project, back.number))) {
    const { number } = back;
    await ctx.db.patch(task._id, { projectId: project._id, number, updatedAt: Date.now() });
  } else {
    await putInProject(ctx, task, to);
  }
  return { kind: "project", to: current, back: { from: to, number: task.number } };
}

/** Whether `number` was given out in the 프로젝트 and nothing has it now. One not given out yet is for the next 태스크. */
async function isFree(ctx: Actor, project: Doc<"projects">, number: number): Promise<boolean> {
  if (!Number.isInteger(number) || number < 1 || number >= project.nextNumber) {
    return false;
  }
  const holder = await ctx.db
    .query("tasks")
    .withIndex("by_number", (q) => q.eq("projectId", project._id).eq("number", number))
    .first();
  return holder === null;
}

async function changeTags(
  ctx: Actor,
  task: Doc<"tasks">,
  asked: Extract<TogetherChange, { kind: "tags" }>,
): Promise<TogetherChange | "same"> {
  const add = [...new Set(asked.add.map((tag) => tag.trim()))].filter((tag) => tag !== "" && !task.tags.includes(tag));
  const remove = task.tags.filter((tag) => asked.remove.includes(tag));
  if (add.length === 0 && remove.length === 0) {
    return "same";
  }
  const tags = [...task.tags.filter((tag) => !remove.includes(tag)), ...add];
  const { order } = asked;
  if (order) {
    const placeOf = (tag: string) => (order.includes(tag) ? order.indexOf(tag) : order.length);
    tags.sort((a, b) => placeOf(a) - placeOf(b));
  }
  await updateTask(ctx, task, { tags });
  return { kind: "tags", add: remove, remove: add, order: task.tags };
}
