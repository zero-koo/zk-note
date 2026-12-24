/**
 * What follows from a change of one value of a 태스크 (convex/taskChange.ts)
 * when another is made on it, or the server keeps another value (ADR-0026).
 */

import type { TaskResult } from "../../../convex/appliedEdits";
import type { Criterion } from "../../../convex/criterion";
import {
  changeCriterion,
  criterionAfter,
  isSameCriterion,
  reorderCriteria,
  type CriterionValue,
  type TaskChange,
} from "../../../convex/taskChange";
import { isClosed, type Status } from "../../../convex/taskStatus";

/** The value the server kept instead. */
export type KeptValue = Extract<TaskResult, { status: "kept" }>["value"];

const isSame = (a: KeptValue, b: KeptValue) =>
  a === b || (typeof a === "object" && typeof b === "object" && isSameCriterion(a, b));

/** Whether `change` leaves the value as it was. */
export const isNoChange = (change: TaskChange): boolean =>
  change.kind !== "criterionMove" && isSame(change.from, change.to);

/** Whether `next` was made on what `change`, of the same value, made. */
export const isMadeOn = (next: TaskChange, change: TaskChange): boolean =>
  next.kind !== "criterionMove" && change.kind !== "criterionMove" && isSame(next.from, change.to);

/** `next`, made while a view showed what `before` made of the same value, as a change of that. */
export function onTopOf(before: TaskChange, next: TaskChange): TaskChange {
  if (before.kind === "criterion" && next.kind === "criterion") {
    return { ...next, from: before.to, to: criterionAfter(before.to, next) };
  }
  return before.kind === "criterionMove" ? next : ({ ...next, from: before.to } as TaskChange);
}

/** `before` and then `next`, which was made on it, as one change. */
export const joined = (before: TaskChange, next: TaskChange): TaskChange =>
  before.kind === "criterionMove" ? next : ({ ...next, from: before.from } as TaskChange);

/** What `change` changes, made on the value the server kept instead. */
export function madeOver(value: KeptValue, change: TaskChange): TaskChange {
  if (change.kind === "criterionMove") return change;
  if (change.kind !== "criterion") return { ...change, from: value } as TaskChange;
  const from = value as CriterionValue | null;
  return { ...change, from, to: criterionAfter(from, change) };
}

/** A 태스크 as a query answers it, some with all of the values a change can be of and some with these two. */
export interface TaskValues {
  title: string;
  status: Status;
  closedReason?: unknown;
  closedAt?: number;
  dueDate?: string;
  criteria?: Criterion[];
}

/** `task` with `change` in it. */
export function withChange<T extends TaskValues>(task: T, change: TaskChange): T {
  switch (change.kind) {
    case "title":
      return { ...task, title: change.to };
    case "status": {
      const { status } = task;
      if (status === change.to) return task;
      // An app from before knew no more than closed or not.
      if (change.from === null && isClosed(status) === isClosed(change.to)) return task;
      // When and why it was closed is the server's to say.
      const { closedAt: _at, closedReason: _reason, ...rest } = task;
      return { ...(rest as T), status: change.to };
    }
    case "dueDate":
      return { ...task, dueDate: change.to ?? undefined };
    case "criterion":
      return { ...task, criteria: changeCriterion(task.criteria ?? [], change) };
    case "criterionMove":
      return { ...task, criteria: reorderCriteria(task.criteria ?? [], change) };
  }
}
