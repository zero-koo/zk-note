// convex/habit.ts
//
// A 습관 (ADR-0061): which days it is on, and how its 체크 are counted. Pure
// functions only, shared with `src/`.
//
// Dates are the 사용자's `YYYY-MM-DD`, and a week starts on Sunday as the
// 캘린더's does.

import { type Infer, v } from "convex/values";
import { addDays, partsOf } from "./taskRepeat.ts";

export const habitRule = v.union(
  v.object({ kind: v.literal("daily") }),
  /** On these days of the week, 0 for Sunday, in order. */
  v.object({ kind: v.literal("days"), days: v.array(v.number()) }),
  /** On any days, this many of a week. */
  v.object({ kind: v.literal("weekly"), times: v.number() }),
);
export type HabitRule = Infer<typeof habitRule>;

/** What a 습관 is, apart from whose. */
export const habitValues = {
  name: v.string(),
  /** Of `HABIT_ICONS` (src/components/habits/habit-icons.ts). An app that does not know it shows the default. */
  icon: v.string(),
  /** Its rules, each from a Sunday on, oldest first and never empty. */
  rules: v.array(v.object({ from: v.string(), rule: habitRule })),
  /** When it was kept, oldest first and never empty. From the day `until`, if any, it was 그만둔. */
  spans: v.array(v.object({ from: v.string(), until: v.optional(v.string()) })),
};
const habitObject = v.object(habitValues);
export type HabitValues = Infer<typeof habitObject>;

/** Neither list of a 습관 is ever empty. */
const last = <T>(items: readonly T[]): T => items.at(-1) as T;

/** What the 사용자 may change of one. */
export const habitChange = {
  name: v.optional(v.string()),
  icon: v.optional(v.string()),
  rule: v.optional(habitRule),
  isStopped: v.optional(v.boolean()),
};
const changeObject = v.object(habitChange);
export type HabitChange = Infer<typeof changeObject>;

export interface NewHabitValues {
  name: string;
  icon: string;
  rule: HabitRule;
}

export const weekStart = (date: string): string => addDays(date, -partsOf(date).weekday);
/** The seven days of the week of `date`. */
export const weekDays = (date: string): string[] => Array.from({ length: 7 }, (_, i) => addDays(weekStart(date), i));

export const newHabit = ({ name, icon, rule }: NewHabitValues, today: string): HabitValues => ({
  name,
  icon,
  rules: [{ from: weekStart(today), rule }],
  spans: [{ from: today }],
});

export const startOf = ({ spans }: HabitValues): string => spans[0].from;
/** The day it was 그만둔, or undefined while it is kept. */
export const stoppedOn = ({ spans }: HabitValues): string | undefined => last(spans).until;
export const ruleNow = ({ rules }: HabitValues): HabitRule => last(rules).rule;
export const ruleOn = ({ rules }: HabitValues, date: string): HabitRule =>
  (rules.filter(({ from }) => from <= date).at(-1) ?? rules[0]).rule;

/** The same text for the same rule. */
export function ruleKey(rule: HabitRule): string {
  switch (rule.kind) {
    case "daily":
      return rule.kind;
    case "days":
      return `${rule.kind} ${rule.days.join()}`;
    case "weekly":
      return `${rule.kind} ${rule.times}`;
  }
}

/** `habit` as `change`, made on the day `today`, leaves it. Done twice it is the same. */
export function changedHabit(habit: HabitValues, change: HabitChange, today: string): HabitValues {
  const { name = habit.name, icon = habit.icon, rule, isStopped } = change;
  return {
    name,
    icon,
    rules: rule === undefined ? habit.rules : withRule(habit.rules, rule, weekStart(today)),
    spans: isStopped === undefined ? habit.spans : withStop(habit.spans, isStopped, today),
  };
}

/** From this week on. The weeks before keep the rule they were counted by. */
function withRule(rules: HabitValues["rules"], rule: HabitRule, from: string): HabitValues["rules"] {
  const before = rules.filter((past) => past.from < from);
  return before.length > 0 && ruleKey(last(before).rule) === ruleKey(rule) ? before : [...before, { from, rule }];
}

function withStop(spans: HabitValues["spans"], isStopped: boolean, today: string): HabitValues["spans"] {
  const { from, until } = last(spans);
  if (isStopped === (until !== undefined)) {
    return spans;
  }
  const before = spans.slice(0, -1);
  if (isStopped) {
    return [...before, { from, until: today < from ? from : today }];
  }
  // Taken up again before a day went by, it was never stopped.
  return until !== undefined && today <= until ? [...before, { from }] : [...spans, { from: today }];
}

/** Whether `date` is among the days it was kept, whatever its rule says of that day. */
export const isKept = ({ spans }: HabitValues, date: string): boolean =>
  spans.some(({ from, until }) => from <= date && (until === undefined || date < until));

const isInRule = (rule: HabitRule, date: string) => rule.kind !== "days" || rule.days.includes(partsOf(date).weekday);

/** Whether the 데일리 노트 of `date` shows it. */
export const isOn = (habit: HabitValues, date: string): boolean => isKept(habit, date) && isInRule(ruleOn(habit, date), date);

/** How many 체크 fill the week of `date`. By 매일 and by 정한 요일, a week it was kept only part of asks for the days of that part. */
export function goalOf(habit: HabitValues, date: string): number {
  const rule = ruleOn(habit, date);
  return rule.kind === "weekly" ? rule.times : weekDays(date).filter((day) => isOn(habit, day)).length;
}

/** How many of the 체크 in the week of `date` count towards `goalOf` it: by 정한 요일, not those of other days. */
export function countInWeek(habit: HabitValues, checked: ReadonlySet<string>, date: string): number {
  const isAnyDay = ruleOn(habit, date).kind === "weekly";
  return weekDays(date).filter((day) => checked.has(day) && (isAnyDay || isOn(habit, day))).length;
}

/** Whether the week of `date` has all it asked for. */
export function isFilled(habit: HabitValues, checked: ReadonlySet<string>, date: string): boolean {
  const goal = goalOf(habit, date);
  return goal > 0 && countInWeek(habit, checked, date) >= goal;
}

export interface Streak {
  /** Days in a row, or days of the rule, or weeks filled: in what the 횟수 is given in. */
  count: number;
  unit: HabitRule["kind"];
  /** It goes back past what is known, so that it may be longer. */
  isOpen: boolean;
}

/**
 * How many times in a row it was done, up to `today`. What is not over yet,
 * today or this week, breaks nothing. 그만두기 does, and a day's count ends where
 * it was weeks that were counted.
 *
 * @param knownFrom  `checked` has nothing from before this day, whatever there is.
 */
export function streakOf(habit: HabitValues, checked: ReadonlySet<string>, today: string, knownFrom: string): Streak {
  const unit = ruleNow(habit).kind;
  const { from: start, until } = last(habit.spans);
  if (until !== undefined) {
    return { count: 0, unit, isOpen: false };
  }
  let count = 0;
  if (unit === "weekly") {
    for (let week = weekStart(today); addDays(week, 6) >= start; week = addDays(week, -7)) {
      if (week < knownFrom && start < knownFrom) {
        return { count, unit, isOpen: true };
      }
      if (isFilled(habit, checked, week)) {
        count += 1;
      } else if (week < weekStart(today)) {
        break;
      }
    }
    return { count, unit, isOpen: false };
  }
  for (let day = today; day >= start; day = addDays(day, -1)) {
    if (day < knownFrom) {
      return { count, unit, isOpen: true };
    }
    const rule = ruleOn(habit, day);
    if (rule.kind === "weekly") {
      break;
    }
    if (!isInRule(rule, day)) {
      continue;
    }
    if (checked.has(day)) {
      count += 1;
    } else if (day < today) {
      break;
    }
  }
  return { count, unit, isOpen: false };
}

/** The quarter of a year `date` is in: how much of a 습관's 기록 is read at a time. */
export function quarterOf(date: string): { from: string; to: string } {
  const year = date.slice(0, 4);
  const first = Math.floor((partsOf(date).month - 1) / 3) * 3 + 1;
  const pad = (n: number) => String(n).padStart(2, "0");
  return { from: `${year}-${pad(first)}-01`, to: `${year}-${pad(first + 2)}-${first === 1 || first === 10 ? 31 : 30}` };
}
