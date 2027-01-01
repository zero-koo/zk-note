// convex/habits.ts
//
// 습관 and their 체크 (ADR-0061). What day it is, the device says: each function
// takes the days it is about.
//
// A 체크 is told as a value, not as a turn, so the same day told twice leaves
// one row. `change` and `setCheck` are applied once by key all the same: one
// sent again days later would undo what was done since (ADR-0026). `setCheck` reads the range of the 습관 and the day before it inserts,
// so of two devices at once Convex has one wait for the other (ADR-0002).

import { v } from "convex/values";
import type { Id } from "./_generated/dataModel.js";
import { applyOnce, type TaskResult } from "./appliedEdits.ts";
import { assertCalendarDate } from "./dailyNotes.ts";
import { changedHabit, type HabitRule, type HabitValues, habitChange, habitRule, newHabit, startOf } from "./habit.ts";
import { HABIT_HISTORY_LIMIT, HABIT_LIMIT, HABIT_NAME_MAX, HABIT_RECORD_DAYS } from "./limits.ts";
import { getOwned, ownerMutation, ownerQuery, type Reader } from "./owner.ts";
import { addDays } from "./taskRepeat.ts";

export type Habit = HabitValues & { _id: Id<"habits"> };

/** All of them, those 그만둔 too, in the order they were made. */
export const list = ownerQuery({
  args: {},
  handler: async (ctx): Promise<Habit[]> => {
    const habits = await rowsOf(ctx);
    return habits.map(({ _id, name, icon, rules, spans }) => ({ _id, name, icon, rules, spans }));
  },
});

/** The 체크 of every 습관 in the week that `from`, its Sunday, starts. */
export const week = ownerQuery({
  args: { from: v.string() },
  handler: async (ctx, { from }): Promise<{ habitId: Id<"habits">; date: string }[]> => {
    assertCalendarDate(from);
    const checks = await ctx.db
      .query("habitChecks")
      .withIndex("by_user_and_date", (q) => q.eq("userId", ctx.owner._id).gte("date", from).lt("date", addDays(from, 7)))
      .take(HABIT_LIMIT * 7);
    return checks.map(({ habitId, date }) => ({ habitId, date }));
  },
});

/** The days from `from` to `to` one 습관 was done on. */
export const checksOf = ownerQuery({
  args: { habitId: v.id("habits"), from: v.string(), to: v.string() },
  handler: async (ctx, { habitId, from, to }): Promise<string[]> => {
    assertCalendarDate(from);
    assertCalendarDate(to);
    if (to >= addDays(from, HABIT_RECORD_DAYS)) {
      throw new Error(`At most ${HABIT_RECORD_DAYS} days can be read at once`);
    }
    await getOwned(ctx, "habits", habitId);
    const checks = await ctx.db
      .query("habitChecks")
      .withIndex("by_habit_and_date", (q) => q.eq("habitId", habitId).gte("date", from).lte("date", to))
      .take(HABIT_RECORD_DAYS);
    return checks.map(({ date }) => date);
  },
});

/** Make one that starts on `today`. The same `key` is answered with the same 습관. */
export const create = ownerMutation({
  args: { key: v.string(), name: v.string(), icon: v.string(), rule: habitRule, today: v.string() },
  handler: async (ctx, { key, name, icon, rule, today }): Promise<Id<"habits">> => {
    const habits = await rowsOf(ctx);
    const made = habits.find((habit) => habit.key === key);
    if (made !== undefined) {
      return made._id;
    }
    if (habits.length >= HABIT_LIMIT) {
      throw new Error(`At most ${HABIT_LIMIT} habits can be kept`);
    }
    assertBegun(today);
    const values = newHabit({ name: name.trim(), icon, rule }, today);
    assertValues(values);
    return await ctx.db.insert("habits", { userId: ctx.owner._id, key, ...values });
  },
});

/** An answer `appliedEdits` has had all along, so that the schema from before 습관 still fits what is kept there. */
const APPLIED: TaskResult = { status: "applied", isInTrash: false };

/** A new 횟수 counts from the week of `today` on. 그만두기 and 다시 시작 are from `today` itself. */
export const change = ownerMutation({
  args: { key: v.string(), habitId: v.id("habits"), today: v.string(), ...habitChange },
  handler: async (ctx, { key, habitId, today, name, ...rest }): Promise<TaskResult> =>
    await applyOnce(ctx, key, async () => {
      const habit = await getOwned(ctx, "habits", habitId);
      assertBegun(today);
      const next = changedHabit(habit, { ...rest, name: name?.trim() }, today);
      assertValues(next);
      await ctx.db.patch(habitId, next);
      return APPLIED;
    }),
});

export const setCheck = ownerMutation({
  args: { key: v.string(), habitId: v.id("habits"), date: v.string(), isDone: v.boolean() },
  handler: async (ctx, { key, habitId, date, isDone }): Promise<TaskResult> =>
    await applyOnce(ctx, key, async () => {
      const habit = await getOwned(ctx, "habits", habitId);
      assertBegun(date);
      if (date < startOf(habit)) {
        throw new Error(`The habit had not started on ${date}`);
      }
      const check = await ctx.db
        .query("habitChecks")
        .withIndex("by_habit_and_date", (q) => q.eq("habitId", habitId).eq("date", date))
        .unique();
      if (isDone && check === null) {
        await ctx.db.insert("habitChecks", { userId: ctx.owner._id, habitId, date });
      }
      if (!isDone && check !== null) {
        await ctx.db.delete(check._id);
      }
      return APPLIED;
    }),
});

const rowsOf = async (ctx: Reader) =>
  await ctx.db
    .query("habits")
    .withIndex("by_user", (q) => q.eq("userId", ctx.owner._id))
    .take(HABIT_LIMIT);

/** As far ahead of UTC as a clock goes. */
const EARLIEST_ZONE_MS = 14 * 60 * 60 * 1000;

/** Refuse a day that has begun nowhere yet. */
function assertBegun(date: string): void {
  assertCalendarDate(date);
  if (date > new Date(Date.now() + EARLIEST_ZONE_MS).toISOString().slice(0, 10)) {
    throw new Error(`Not a day yet: ${date}`);
  }
}

const ICON = /^[A-Za-z]{1,40}$/u;

function assertValues({ name, icon, rules, spans }: HabitValues): void {
  if (name === "" || name.length > HABIT_NAME_MAX) {
    throw new Error(`A habit needs a name of at most ${HABIT_NAME_MAX} characters`);
  }
  // Not one the app is known to have: it may be newer than this.
  if (!ICON.test(icon)) {
    throw new Error("Not the name of an icon");
  }
  if (!rules.every(({ rule }) => isRule(rule))) {
    throw new Error("Not a rule a habit can have");
  }
  if (rules.length > HABIT_HISTORY_LIMIT || spans.length > HABIT_HISTORY_LIMIT) {
    throw new Error(`A habit can be changed this way at most ${HABIT_HISTORY_LIMIT} times`);
  }
}

const isWhole = (n: number, min: number, max: number) => Number.isInteger(n) && n >= min && n <= max;

function isRule(rule: HabitRule): boolean {
  switch (rule.kind) {
    case "daily":
      return true;
    case "days":
      return rule.days.length > 0 && rule.days.every((day, i) => isWhole(day, 0, 6) && (i === 0 || day > rule.days[i - 1]));
    case "weekly":
      return isWhole(rule.times, 1, 7);
  }
}
