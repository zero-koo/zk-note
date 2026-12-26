/**
 * What follows from a change of one value of a 태스크 (convex/taskChange.ts)
 * when another is made on it, or the server keeps another value (ADR-0026).
 */

import type { TaskResult } from "../../../convex/appliedEdits.ts";
import type { Criterion } from "../../../convex/criterion.ts";
import {
  type CriterionValue,
  changeCriterion,
  criterionAfter,
  type Due,
  type DueChange,
  dueAfter,
  dueOf,
  isSameCriterion,
  reorderCriteria,
  type TaskChange,
} from "../../../convex/taskChange.ts";
import type { Repeat } from "../../../convex/taskRepeat.ts";
import { isClosed, type Status } from "../../../convex/taskStatus.ts";
import type { Duplicate } from "./edits.ts";

/** The value the server kept instead. */
export type KeptValue = Extract<TaskResult, { status: "kept" }>["value"];

/** Whether `next` was made on what `change`, of the same value, made. */
export function isMadeOn(next: TaskChange, change: TaskChange): boolean {
  if (next.kind === "criterionMove" || change.kind === "criterionMove") {
    return false;
  }
  if (next.kind === "criterion" && change.kind === "criterion") {
    return isSameCriterion(next.from, change.to);
  }
  // One that says nothing of the 시각 was made on whatever there was.
  const isTimeSame =
    next.kind !== "dueDate" || change.kind !== "dueDate" || !(next.time && change.time) || next.time.from === change.time.to;
  return isTimeSame && next.from === change.to;
}

/** `next`, made while a view showed what `before` made of the same value, as a change of that. */
export function onTopOf(before: TaskChange, next: TaskChange): TaskChange {
  if (before.kind === "criterion" && next.kind === "criterion") {
    const from = seenAt("to", before, next);
    return { ...next, from, to: criterionAfter(from, next) };
  }
  if (before.kind === "dueDate" && next.kind === "dueDate") {
    const time = next.time && { from: before.time ? before.time.to : next.time.from, to: next.time.to };
    return { ...next, from: before.to, ...(time && { time }) };
  }
  return before.kind === "criterionMove" ? next : ({ ...next, from: before.to } as TaskChange);
}

/** `before` and then `next`, which was made on it, as one change. */
export function joined(before: TaskChange, next: TaskChange): TaskChange {
  if (before.kind === "criterion" && next.kind === "criterion") {
    return { ...next, from: seenAt("from", before, next) };
  }
  if (before.kind === "dueDate" && next.kind === "dueDate") {
    // The 반복 `before` gives back has not come back yet, and `next` was made on a 태스크 that shows it.
    const repeat = next.repeat ?? before.repeat;
    const time = before.time && next.time ? { from: before.time.from, to: next.time.to } : (next.time ?? before.time);
    return { ...next, from: before.from, ...(time && { time }), ...(next.to !== null && repeat && { repeat }) };
  }
  return before.kind === "criterionMove" ? next : ({ ...next, from: before.from } as TaskChange);
}

/** Whether `next` types on in the text `before` made, in a field that has kept it whatever the server said. */
export function typesOn(before: TaskChange, next: TaskChange): boolean {
  if (before.kind === "title" && next.kind === "title") {
    return next.from === before.to;
  }
  if (before.kind !== "criterion" || next.kind !== "criterion") {
    return false;
  }
  const wasTyped = before.from?.text !== before.to?.text;
  return wasTyped && next.from !== null && next.to !== null && next.from.text === before.to?.text;
}

type CriterionChange = Extract<TaskChange, { kind: "criterion" }>;

/**
 * The 완료 조건 at one end of `before`. What `before` left alone, its text or
 * its check, may have changed elsewhere since, and is as `next` saw it.
 */
function seenAt(end: "from" | "to", before: CriterionChange, next: CriterionChange): CriterionValue | null {
  const { from, to } = before;
  if (from === null || to === null || next.from === null) {
    return before[end];
  }
  const own = end === "from" ? from : to;
  return {
    text: from.text === to.text ? next.from.text : own.text,
    done: from.done === to.done ? next.from.done : own.done,
  };
}

/** What `change` changes, made on the value the server kept instead. */
export function madeOver(value: KeptValue, change: TaskChange): TaskChange {
  if (change.kind === "criterionMove") {
    return change;
  }
  if (change.kind === "dueDate") {
    return dueMadeOver(value as string | Due | null, change);
  }
  if (change.kind !== "criterion") {
    return { ...change, from: value } as TaskChange;
  }
  const from = value as CriterionValue | null;
  return { ...change, from, to: criterionAfter(from, change) };
}

/** `value` is the day alone where `change` says nothing of the 시각. What was not changed stays as it was kept. */
function dueMadeOver(value: string | Due | null, change: DueChange): DueChange {
  const kept = typeof value === "string" ? { date: value, time: null } : value;
  const { date: to = null, time = null } = dueAfter(kept, change) ?? {};
  return { ...change, from: kept?.date ?? null, to, ...(change.time && { time: { from: kept?.time ?? null, to: time } }) };
}

/** A 태스크 as a query answers it, some with all of the values a change can be of and some with these two. */
export interface TaskValues {
  title: string;
  status: Status;
  closedReason?: unknown;
  duplicateOf?: unknown;
  closedAt?: number;
  dueDate?: string;
  dueTime?: string;
  repeat?: Repeat;
  criteria?: Criterion[];
}

/** `task` with `change` in it, which closes it as a 중복 where there is a `duplicate`. */
export function withChange<T extends TaskValues>(task: T, change: TaskChange, duplicate?: Duplicate): T {
  switch (change.kind) {
    case "title":
      return { ...task, title: change.to };
    case "status": {
      const { status } = task;
      const reason = duplicate && { closedReason: "duplicate", duplicateOf: duplicate.of ?? undefined };
      if (status === change.to) {
        return reason ? { ...task, ...reason } : task;
      }
      // An app from before knew no more than closed or not.
      if (change.from === null && isClosed(status) === isClosed(change.to)) {
        return task;
      }
      // When it was closed is the server's to say, and so is why where the change does not.
      const { closedAt: _at, closedReason: _reason, duplicateOf: _of, ...rest } = task;
      return { ...(rest as T), status: change.to, ...reason };
    }
    case "dueDate": {
      const due = dueAfter(dueOf(task), change);
      // Without a 기한 it repeats no more.
      const repeat = due === null ? undefined : (task.repeat ?? change.repeat);
      return { ...task, dueDate: due?.date, dueTime: due?.time ?? undefined, repeat };
    }
    case "criterion":
      return { ...task, criteria: changeCriterion(task.criteria ?? [], change) };
    case "criterionMove":
      return { ...task, criteria: reorderCriteria(task.criteria ?? [], change) };
  }
}
