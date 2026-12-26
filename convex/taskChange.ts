// convex/taskChange.ts
//
// One change of one value of a 태스크, as the 소유자 made it on a device
// (ADR-0026). It carries the value it was made over (`from`), so one that
// arrives late is never put over a value given elsewhere in the meantime.
// `src/` runs the same functions to show a change before the backend has it.

import { type Infer, v } from "convex/values";
import { type Criterion, criterionValidator, dropCriterion, moveCriterion } from "./criterion.ts";
import { repeatValidator } from "./taskRepeat.ts";
import { isClosed, type Status, statusValidator } from "./taskStatus.ts";

/** What a 완료 조건 says. */
export const criterionValue = v.object({
  text: criterionValidator.fields.text,
  done: criterionValidator.fields.done,
});
export type CriterionValue = Infer<typeof criterionValue>;

/** A 기한, and its 시각 where it has one (ADR-0054). */
export const dueValue = v.object({ date: v.string(), time: v.union(v.string(), v.null()) });
export type Due = Infer<typeof dueValue>;

const textOrNull = v.union(v.string(), v.null());
const criterionOrNull = v.union(criterionValue, v.null());

export const taskChange = v.union(
  /** `from` is null in one kept by an app that did not note it. */
  v.object({ kind: v.literal("title"), from: textOrNull, to: v.string() }),
  /** `from` as in a title. That app only knew closed from not. */
  v.object({ kind: v.literal("status"), from: v.union(statusValidator, v.null()), to: statusValidator }),
  /**
   * `null` is no 기한, and takes the 시각 and the 반복 with it (ADR-0054,
   * ADR-0042). `time` is the 시각 before and after. Without one, as from an
   * app that knows of none, the 시각 stays. `repeat` is the one that comes
   * back with a 기한 given back.
   */
  v.object({
    kind: v.literal("dueDate"),
    from: textOrNull,
    to: textOrNull,
    time: v.optional(v.object({ from: textOrNull, to: textOrNull })),
    repeat: v.optional(repeatValidator),
  }),
  /** One 완료 조건 made (`from` null), changed, or deleted (`to` null). Its device names it by `id`. */
  v.object({ kind: v.literal("criterion"), id: v.string(), from: criterionOrNull, to: criterionOrNull }),
  /** One 완료 조건 put right before another, or last (`null`). */
  v.object({ kind: v.literal("criterionMove"), id: v.string(), beforeId: textOrNull }),
);
export type TaskChange = Infer<typeof taskChange>;
type CriterionChange = Pick<Extract<TaskChange, { kind: "criterion" }>, "from" | "to">;
export type DueChange = Extract<TaskChange, { kind: "dueDate" }>;
/** What a value a change is of may be. */
export type TaskValue = string | CriterionValue | Due | null;

/** Whether `change` leaves the value as it was. */
export function isNoChange(change: TaskChange): boolean {
  switch (change.kind) {
    case "criterion":
      return isSameCriterion(change.from, change.to);
    case "criterionMove":
      return false;
    case "dueDate":
      return change.from === change.to && change.time?.from === change.time?.to;
    default:
      return change.from === change.to;
  }
}

/** The value `change` would be put over unseen, given elsewhere since it was made. Null when there is none. */
export function clashWith(
  task: { title: string; status: Status; dueDate?: string; dueTime?: string; criteria?: readonly Criterion[] },
  change: TaskChange,
): { value: TaskValue } | null {
  switch (change.kind) {
    case "title":
      return clashes(task.title, change.from, change.to) ? { value: task.title } : null;
    case "status": {
      const { from, to } = change;
      const isClash = from === null ? isClosed(task.status) !== isClosed(to) : clashes(task.status, from, to);
      return isClash ? { value: task.status } : null;
    }
    case "dueDate": {
      const current = dueOf(task);
      // An app that says nothing of the 시각 knows no more than the day.
      return dueClashes(current, change) ? { value: change.time ? current : (current?.date ?? null) } : null;
    }
    case "criterion": {
      const current = criterionOf(task.criteria ?? [], change.id);
      return criterionClashes(current, change) ? { value: current } : null;
    }
    // The order has nothing to lose.
    case "criterionMove":
      return null;
  }
}

export const dueOf = ({ dueDate, dueTime }: { dueDate?: string; dueTime?: string }): Due | null =>
  dueDate === undefined ? null : { date: dueDate, time: dueTime ?? null };

/** The 기한 `current` once it was changed: its day or its 시각 stays as it is where that was not. */
export function dueAfter(current: Due | null, { from, to, time }: DueChange): Due | null {
  if (to === null) {
    return null;
  }
  return {
    date: to === from && current !== null ? current.date : to,
    time: current !== null && (time === undefined || time.to === time.from) ? current.time : (time?.to ?? null),
  };
}

/** Whether a 기한 was changed elsewhere in what the change changes, to something else. */
function dueClashes(current: Due | null, { from, to, time }: DueChange): boolean {
  // A 시각 has no day to be on any more.
  if (current === null && from !== null && to !== null) {
    return true;
  }
  const isTimeClash = current !== null && time !== undefined && clashes(current.time, time.from, time.to);
  return isTimeClash || clashes(current?.date ?? null, from, to);
}

/** The 완료 조건 `current` once `from` was changed to `to`: what was not changed stays as it is. */
export function criterionAfter(current: CriterionValue | null, { from, to }: CriterionChange): CriterionValue | null {
  if (from === null || to === null || current === null) {
    return to;
  }
  return {
    text: to.text === from.text ? current.text : to.text,
    done: to.done === from.done ? current.done : to.done,
  };
}

/** Whether a 완료 조건 was changed elsewhere in what `from` to `to` changes, to something else. */
function criterionClashes(current: CriterionValue | null, { from, to }: CriterionChange): boolean {
  if (current === null) {
    return from !== null && to !== null;
  }
  if (from === null) {
    return to !== null && !isSameCriterion(current, to);
  }
  if (to === null) {
    return !isSameCriterion(current, from);
  }
  return clashes(current.text, from.text, to.text) || clashes(current.done, from.done, to.done);
}

function clashes<T>(current: T, from: T, to: T): boolean {
  return to !== from && current !== from && current !== to;
}

export const isSameCriterion = (a: CriterionValue | null, b: CriterionValue | null): boolean =>
  a?.text === b?.text && a?.done === b?.done;

function criterionOf(list: readonly Criterion[], id: string): CriterionValue | null {
  const item = list.find((other) => other.id === id);
  return item ? { text: item.text, done: item.done } : null;
}

/** `list` with the change of a 완료 조건 in it, a new one last. */
export function changeCriterion(list: readonly Criterion[], change: CriterionChange & { id: string }): Criterion[] {
  const { id } = change;
  const current = criterionOf(list, id);
  const next = criterionAfter(current, change);
  if (next === null) {
    return current === null ? [...list] : dropCriterion(list, id);
  }
  if (current === null) {
    return [...list, { id, ...next }];
  }
  return list.map((item) => (item.id === id ? { id, ...next } : item));
}

/** `list` with an item moved. The order has nothing to lose: one that names an item now gone is left out. */
export function reorderCriteria(
  list: readonly Criterion[],
  { id, beforeId }: { id: string; beforeId: string | null },
): Criterion[] {
  const isThere = (wanted: string) => list.some((item) => item.id === wanted);
  return isThere(id) && (beforeId === null || isThere(beforeId)) ? moveCriterion(list, id, beforeId) : [...list];
}
