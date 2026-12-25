/**
 * How every view makes a 태스크 and changes its 제목, 상태, 기한, 상세 and 완료 조건 (ADR-0026):
 * through the outbox, connected or not. Each takes the 태스크 as the view
 * shows it, so that the edit names the value it was made over.
 */

import { useMemo } from "react";
import type { Base, Duplicate, NewTaskValues, SeenTask } from "~/lib/drafts/edits.ts";
import type { Id } from "../../../convex/_generated/dataModel.js";
import type { CriterionValue, TaskChange } from "../../../convex/taskChange.ts";
import type { Repeat } from "../../../convex/taskRepeat.ts";
import { isClosed, type Status } from "../../../convex/taskStatus.ts";
import { useDrafts } from "./drafts-context.ts";

export interface ShownTask {
  _id: Id<"tasks">;
  title: string;
  status: Status;
  deletedAt?: number;
}

const seenOf = ({ title, status, deletedAt }: ShownTask): SeenTask => ({
  title,
  status,
  isInTrash: deletedAt !== undefined,
});

export interface TaskEdits {
  /** Returns the id it goes by here, a local one at first. */
  make: (task: NewTaskValues) => Id<"tasks">;
  rename: (task: ShownTask, title: string) => void;
  /** @param duplicate  With `canceled`, to close it as that 중복. */
  setStatus: (task: ShownTask, status: Status, duplicate?: Duplicate) => void;
  /** What pressing its checkbox does. */
  toggle: (task: ShownTask) => void;
  /** @param repeat  The 반복 to come back with a 기한 given back. */
  setDueDate: (task: ShownTask & { dueDate?: string }, dueDate: string | null, repeat?: Repeat) => void;
  /** `from` null makes the 완료 조건 `id`, and `to` null deletes it. */
  changeCriterion: (task: ShownTask, id: string, from: CriterionValue | null, to: CriterionValue | null) => void;
  /** Put a 완료 조건 right before another, or last (`null`). */
  moveCriterion: (task: ShownTask, id: string, beforeId: string | null) => void;
  /** @param base  The run of edits `detail` belongs to. */
  saveDetail: (task: ShownTask, detail: string, base: Base) => void;
}

export function useTaskEdits(): TaskEdits {
  const { outbox } = useDrafts();
  return useMemo(() => {
    const change = (task: ShownTask, to: TaskChange, duplicate?: Duplicate) =>
      outbox.changeTask(task._id, seenOf(task), to, duplicate);
    const setStatus = (task: ShownTask, to: Status, duplicate?: Duplicate) =>
      change(task, { kind: "status", from: task.status, to }, duplicate);
    return {
      make: (task) => outbox.makeTask(task),
      rename: (task, to) => change(task, { kind: "title", from: task.title, to }),
      setStatus,
      toggle: (task) => setStatus(task, isClosed(task.status) ? "todo" : "done"),
      setDueDate: (task, to, repeat) =>
        change(task, { kind: "dueDate", from: task.dueDate ?? null, to, ...(repeat && { repeat }) }),
      changeCriterion: (task, id, from, to) => change(task, { kind: "criterion", id, from, to }),
      moveCriterion: (task, id, beforeId) => change(task, { kind: "criterionMove", id, beforeId }),
      saveDetail: (task, detail, base) => outbox.changeDetail(task._id, seenOf(task), detail, base),
    };
  }, [outbox]);
}
