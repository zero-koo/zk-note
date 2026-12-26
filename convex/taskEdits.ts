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
import type { Doc } from "./_generated/dataModel.js";
import { applyOnce, type DetailResult, type TaskMade, type TaskResult, type TrashResult } from "./appliedEdits.ts";
import { changeCriteria } from "./criteria.ts";
import { criterionText } from "./criterion.ts";
import { saveConflictCopy } from "./notes.ts";
import { findOwned, type OwnerMutationCtx, ownerMutation } from "./owner.ts";
import {
  changeCriterion,
  clashWith,
  dueAfter,
  dueOf,
  isNoChange,
  reorderCriteria,
  type TaskChange,
  taskChange,
} from "./taskChange.ts";
import {
  createArgs,
  createTask,
  detailCopy,
  repeatTask,
  restoreTask,
  saveDetailOver,
  setStatus,
  updateTask,
} from "./tasks.ts";
import { trashTask } from "./taskTree.ts";

/**
 * `tasks.create` once per `key`. What it was made in or under may be gone by
 * now, or a 프로젝트 in 보관: the 태스크 is made without. Of a 노트 that is
 * gone nothing is said, since what was written there has a 충돌 사본 to tell of it.
 */
export const applyCreate = ownerMutation({
  args: { key: v.string(), ...createArgs },
  handler: async (ctx, { key, linkedNoteId, parentId, projectId, ...task }): Promise<TaskMade> =>
    await applyOnce(ctx, key, async (): Promise<TaskMade> => {
      const note = linkedNoteId && (await findOwned(ctx, "notes", linkedNoteId));
      const parent = parentId && (await findOwned(ctx, "tasks", parentId));
      const project = projectId && (await findOwned(ctx, "projects", projectId));
      const isProjectOpen = project?.archivedAt === undefined;
      const taskId = await createTask(ctx, {
        ...task,
        linkedNoteId: note?._id,
        parentId: parent?._id,
        projectId: isProjectOpen ? project?._id : undefined,
      });
      const without: TaskMade["without"] = [];
      if (project === null || !isProjectOpen) {
        without.push("project");
      }
      if (parent === null) {
        without.push("parent");
      }
      return { status: "made", taskId, without };
    }),
});

/** `tasks.trash`, or `tasks.restore` when `to` is false, once per `key`. */
export const applyTrash = ownerMutation({
  args: { key: v.string(), taskId: v.id("tasks"), to: v.boolean() },
  handler: async (ctx, { key, taskId, to }): Promise<TrashResult> =>
    await applyOnce(ctx, key, async (): Promise<TrashResult> => {
      const task = await findOwned(ctx, "tasks", taskId);
      if (task === null) {
        return { status: "gone" };
      }
      if (to !== (task.deletedAt !== undefined)) {
        await (to ? trashTask : restoreTask)(ctx, task);
      }
      return { status: "moved" };
    }),
});

/** `at` is when the 사용자 made the change. Apps from before ADR-0042 leave it out. */
export const apply = ownerMutation({
  args: { key: v.string(), taskId: v.id("tasks"), change: taskChange, at: v.optional(v.number()) },
  handler: async (ctx, { key, taskId, change, at }): Promise<TaskResult> =>
    await applyOnce(ctx, key, async (): Promise<TaskResult> => {
      const task = await findOwned(ctx, "tasks", taskId);
      if (task === null) {
        return { status: "gone" };
      }
      return (await changeTask(ctx, task, change, at)) ?? { status: "applied", isInTrash: task.deletedAt !== undefined };
    }),
});

/** Carry `change` out, or answer with the value it would be put over. */
async function changeTask(
  ctx: OwnerMutationCtx,
  task: Doc<"tasks">,
  asked: TaskChange,
  at?: number,
): Promise<Extract<TaskResult, { status: "kept" }> | null> {
  const change =
    asked.kind === "criterion" && asked.to !== null
      ? { ...asked, to: { ...asked.to, text: criterionText(asked.to.text) } }
      : asked;
  if (isNoChange(change)) {
    return null;
  }
  const clash = clashWith(task, change);
  if (clash !== null) {
    return { status: "kept", value: clash.value };
  }
  switch (change.kind) {
    case "title":
      if (task.title !== change.to) {
        await updateTask(ctx, task, { title: change.to });
      }
      return null;
    case "status":
      // An app that did not note `from` knew no more than closed or not, which is as it wanted.
      if (change.from !== null && task.status !== change.to) {
        await setStatus(ctx, task, { status: change.to }, at);
      }
      return null;
    case "dueDate": {
      const [due, next] = [dueOf(task), dueAfter(dueOf(task), change)];
      if (due?.date !== next?.date || due?.time !== next?.time) {
        await updateTask(ctx, task, next === null ? { dueDate: null } : { dueDate: next.date, dueTime: next.time });
      }
      if (change.repeat !== undefined && change.to !== null && task.repeat === undefined) {
        await repeatTask(ctx, task, change.repeat);
      }
      return null;
    }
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
        const copyId = await saveConflictCopy(ctx, detailCopy({ title }, save));
        return { status: "copied", copyId, isTaskGone: true };
      }
      const saved = await saveDetailOver(ctx, task, save);
      if (saved.status === "saved") {
        return { status: "saved", isInTrash: task.deletedAt !== undefined };
      }
      return { status: "copied", copyId: saved.copyId, isTaskGone: false };
    }),
});
