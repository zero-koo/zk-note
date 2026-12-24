// convex/taskEdits.ts
//
// Edits of a 태스크 kept on a device until they are answered (ADR-0026): each
// `key` is applied once, however often it arrives, and a value given elsewhere
// in the meantime stays, answered for the 사용자 to choose. An app from before
// goes on through `tasks.update`, `updateStatus`, `saveDetail` and `criteria.*`.
//
// A 태스크 in the 휴지통 takes an edit like any other, and says so: restored,
// it has it (ADR-0017). One gone for good takes none. Its detail goes into a
// 충돌 사본, and the rest is answered as gone.

import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import { applyOnce, type DetailResult, type TaskResult } from "./appliedEdits";
import { changeCriteria } from "./criteria";
import { criterionText } from "./criterion";
import { saveConflictCopy } from "./notes";
import { findOwned, ownerMutation, type OwnerMutationCtx } from "./owner";
import {
  changeCriterion,
  clashes,
  criterionClashes,
  criterionOf,
  reorderCriteria,
  statusClashes,
  taskChange,
  type TaskChange,
} from "./taskChange";
import { detailCopy, saveDetailOver, setStatus, updateTask } from "./tasks";

export const apply = ownerMutation({
  args: { key: v.string(), taskId: v.id("tasks"), change: taskChange },
  handler: async (ctx, { key, taskId, change }): Promise<TaskResult> =>
    await applyOnce(ctx, key, async (): Promise<TaskResult> => {
      const task = await findOwned(ctx, "tasks", taskId);
      if (task === null) return { status: "gone" };
      return (await changeTask(ctx, task, change)) ?? { status: "applied", isInTrash: task.deletedAt !== undefined };
    }),
});

type Kept = Extract<TaskResult, { status: "kept" }>;

/** Carry `change` out, or answer with the value it would be put over. */
async function changeTask(ctx: OwnerMutationCtx, task: Doc<"tasks">, change: TaskChange): Promise<Kept | null> {
  switch (change.kind) {
    case "title": {
      const { from, to } = change;
      if (task.title === to) return null;
      if (task.title !== from) return { status: "kept", value: task.title };
      await updateTask(ctx, task, { title: to });
      return null;
    }
    case "status": {
      const { from, to } = change;
      if (statusClashes(task.status, change)) return { status: "kept", value: task.status };
      if (from !== null && task.status !== to) await setStatus(ctx, task, { status: to });
      return null;
    }
    case "dueDate": {
      const { from, to } = change;
      const current = task.dueDate ?? null;
      if (current === to) return null;
      if (clashes(current, from, to)) return { status: "kept", value: current };
      await updateTask(ctx, task, { dueDate: to });
      return null;
    }
    case "criterion": {
      const to = change.to && { ...change.to, text: criterionText(change.to.text) };
      const current = criterionOf(task.criteria ?? [], change.id);
      if (criterionClashes(current, { from: change.from, to })) return { status: "kept", value: current };
      await changeCriteria(ctx, task._id, (list) => changeCriterion(list, { ...change, to }));
      return null;
    }
    case "criterionMove":
      await changeCriteria(ctx, task._id, (list) => reorderCriteria(list, change));
      return null;
  }
}

/**
 * `tasks.saveDetail` by key. The detail of a 태스크 gone for good is put in a
 * 충돌 사본 named after `title`, the last title the device saw.
 */
export const applyDetail = ownerMutation({
  args: {
    key: v.string(),
    taskId: v.id("tasks"),
    title: v.string(),
    baseVersion: v.number(),
    detail: v.string(),
    saveKey: v.string(),
  },
  handler: async (ctx, { key, taskId, title, ...save }): Promise<DetailResult> =>
    await applyOnce(ctx, key, async (): Promise<DetailResult> => {
      const task = await findOwned(ctx, "tasks", taskId);
      if (task === null) {
        const copyId = await saveConflictCopy(ctx, detailCopy({ title, tags: [] }, save));
        return { status: "copied", copyId, isTaskGone: true };
      }
      const saved = await saveDetailOver(ctx, task, save);
      if (saved.status === "saved") return { status: "saved", isInTrash: task.deletedAt !== undefined };
      return { status: "copied", copyId: saved.copyId, isTaskGone: false };
    }),
});
