// convex/taskRepeat.ts
//
// The 반복 of a 태스크 (ADR-0042): the days it falls on, and which of them is
// next. Pure functions only, shared with `src/`. What closing a 태스크 that
// repeats does is in tasks.ts.
//
// Dates are the 사용자's `YYYY-MM-DD`. The arithmetic runs in UTC only so that
// every day has 24 hours.

import { type Infer, v } from "convex/values";

export const repeatRule = v.union(
  v.object({ every: v.literal("day") }),
  /** On these days of the week, 0 for Sunday, in order. 평일 is 1 to 5. */
  v.object({ every: v.literal("week"), on: v.array(v.number()) }),
  /** A month without the day takes its last, so 31 is the last day of every month. */
  v.object({ every: v.literal("month"), day: v.number() }),
  v.object({ every: v.literal("year"), month: v.number(), day: v.number() }),
);
export type RepeatRule = Infer<typeof repeatRule>;

export const repeatValidator = v.object({
  rule: repeatRule,
  /** Whose days they are: only here can the backend tell what day it is, whoever closes the 태스크. */
  timeZone: v.string(),
});
export type Repeat = Infer<typeof repeatValidator>;

export const MONDAY_TO_FRIDAY = [1, 2, 3, 4, 5];

const DAY_MS = 24 * 60 * 60 * 1000;
/** The longest a rule goes without a day, and then some. */
const LONGEST_WAIT = 400;

/** Undefined for text that is no day of the calendar, such as 2027-02-30. */
function timeOf(date: string): number | undefined {
  const time = Date.parse(`${date}T00:00:00Z`);
  return Number.isNaN(time) || dateOf(time) !== date ? undefined : time;
}
const dateOf = (time: number) => new Date(time).toISOString().slice(0, 10);

export function addDays(date: string, days: number): string {
  const time = timeOf(date);
  return time === undefined ? date : dateOf(time + days * DAY_MS);
}

const daysBetween = (from: string, to: string): number => Math.round(((timeOf(to) ?? 0) - (timeOf(from) ?? 0)) / DAY_MS);

/** `date` as a rule sees it. Months count from 1. */
export function partsOf(date: string) {
  const day = new Date(timeOf(date) ?? 0);
  const [year, month] = [day.getUTCFullYear(), day.getUTCMonth() + 1];
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return { month, day: day.getUTCDate(), weekday: day.getUTCDay(), last };
}

function fallsOn(rule: RepeatRule, date: string): boolean {
  const { month, day, weekday, last } = partsOf(date);
  switch (rule.every) {
    case "day":
      return true;
    case "week":
      return rule.on.includes(weekday);
    case "month":
      return day === Math.min(rule.day, last);
    case "year":
      return month === rule.month && day === Math.min(rule.day, last);
  }
}

/**
 * The first day of `rule` after both the 기한 and the day the 태스크 was
 * closed, and not before `today`. Days gone by are skipped. `today` is later
 * than `closedOn` for a 태스크 closed offline, whose edit came days after.
 */
export function nextDue(
  rule: RepeatRule,
  { due, closedOn, today }: { due: string; closedOn: string; today: string },
): string | undefined {
  const after = addDays(timeOf(due) !== undefined && due > closedOn ? due : closedOn, 1);
  const first = after > today ? after : today;
  for (let i = 0; i < LONGEST_WAIT; i++) {
    const date = addDays(first, i);
    if (fallsOn(rule, date)) {
      return date;
    }
  }
  return undefined;
}

/**
 * The 기한 of the copy of a 하위 태스크 under the next of its 태스크: as many days
 * from `next` as `child` is from the 태스크. For a 태스크 moved since `child` was
 * given its 기한, those are the days there were before the move, and the copy is
 * never overdue from the start.
 *
 * @param due  The 기한 the 태스크 was closed with.
 */
export function childDueNext(
  child: { dueDate: string; setAt: number; from?: string },
  { due, firstMove, next, today }: { due: string; firstMove?: { at: number; from: string }; next: string; today: string },
): string {
  if (firstMove === undefined || firstMove.from === due) {
    return addDays(child.dueDate, daysBetween(due, next));
  }
  // One moved past the old day of the 태스크 first, which then followed, was moved along with it.
  const isAlong = child.from !== undefined && child.dueDate > firstMove.from && child.dueDate <= due;
  const isFromBefore = child.setAt < firstMove.at && !isAlong;
  const kept = addDays(child.dueDate, daysBetween(isFromBefore ? firstMove.from : due, next));
  return kept < today ? today : kept;
}

/** The day it is at `time` in `timeZone`. Throws for a zone that is none. */
export function dayIn(timeZone: string, time: number): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    ...{ timeZone, year: "numeric", month: "2-digit", day: "2-digit" },
  }).formatToParts(time);
  const part = (type: string) => parts.find((found) => found.type === type)?.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/** `repeat` once it is one that has days, those of a week in order. */
export function checkRepeat({ rule, timeZone }: Repeat): Repeat {
  dayIn(timeZone, 0);
  const isIn = (value: number, from: number, to: number) => Number.isInteger(value) && value >= from && value <= to;
  if (rule.every === "week") {
    const on = [...new Set(rule.on)].sort((a, b) => a - b);
    if (on.length === 0 || !on.every((day) => isIn(day, 0, 6))) {
      throw new Error("A weekly repeat needs days of the week, 0 to 6");
    }
    return { rule: { every: "week", on }, timeZone };
  }
  if (rule.every !== "day" && !isIn(rule.day, 1, 31)) {
    throw new Error("A day of the month is 1 to 31");
  }
  if (rule.every === "year" && !isIn(rule.month, 1, 12)) {
    throw new Error("A month is 1 to 12");
  }
  return { rule, timeZone };
}
