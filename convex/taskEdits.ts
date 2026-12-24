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
  clashWith,
  isNoChange,
  reorderCriteria,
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

/** Carry `change` out, or answer with the value it would be put over. */
async function changeTask(
  ctx: OwnerMutationCtx,
  task: Doc<"tasks">,
  asked: TaskChange,
): Promise<Extract<TaskResult, { status: "kept" }> | null> {
  const change =
    asked.kind === "criterion" && asked.to !== null
      ? { ...asked, to: { ...asked.to, text: criterionText(asked.to.text) } }
      : asked;
  if (isNoChange(change)) return null;
  const clash = clashWith(task, change);
  if (clash !== null) return { status: "kept", value: clash.value };
  switch (change.kind) {
    case "title":
      if (task.title !== change.to) await updateTask(ctx, task, { title: change.to });
      return null;
    case "status":
      // An app that did not note `from` knew no more than closed or not, which is as it wanted.
      if (change.from !== null && task.status !== change.to) await setStatus(ctx, task, { status: change.to });
      return null;
    case "dueDate":
      if ((task.dueDate ?? null) !== change.to) await updateTask(ctx, task, { dueDate: change.to });
      return null;
    case "criterion":
      await changeCriteria(ctx, task._id, (list) => changeCriterion(list, change));
      return null;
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
