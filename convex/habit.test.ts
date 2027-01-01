/** Which days a 습관 is on and how its 체크 are counted. 2026-12-23 is a Wednesday, and its week starts on the 20th. */
import { describe, expect, it } from "vitest";
import {
  changedHabit,
  countInWeek,
  goalOf,
  type HabitRule,
  type HabitValues,
  isFilled,
  isOn,
  newHabit,
  quarterOf,
  stoppedOn,
  streakOf,
  weekDays,
} from "./habit.ts";
import { addDays } from "./taskRepeat.ts";

const TODAY = "2026-12-23";
const DAILY: HabitRule = { kind: "daily" };
const MON_WED_FRI: HabitRule = { kind: "days", days: [1, 3, 5] };
const thrice: HabitRule = { kind: "weekly", times: 3 };

const made = (rule: HabitRule, start = "2026-10-05") => newHabit({ name: "달리기", icon: "heart", rule }, start);
/** Each of the `days` days up to `last`, oldest first. */
const upTo = (last: string, days: number) => Array.from({ length: days }, (_, i) => addDays(last, i + 1 - days));
const streak = (habit: HabitValues, days: string[], { today = TODAY, knownFrom = "2000-01-01" } = {}) =>
  streakOf(habit, new Set(days), today, knownFrom);

describe("the days a 습관 is on", () => {
  it("has a week start on Sunday, over the end of a year too", () => {
    expect(weekDays("2027-01-01")).toEqual(weekDays("2026-12-27"));
    expect(weekDays("2026-12-27")[6]).toBe("2027-01-02");
    expect(weekDays("2026-12-26")[0]).toBe("2026-12-20");
  });

  it("is every day from the one it started", () => {
    const habit = made(DAILY, TODAY);
    expect(["2026-12-22", TODAY, "2026-12-24"].map((day) => isOn(habit, day))).toEqual([false, true, true]);
  });

  it("is only the chosen days of the week, and any for so many times a week", () => {
    const week = weekDays(TODAY);
    expect(week.filter((day) => isOn(made(MON_WED_FRI), day))).toEqual(["2026-12-21", "2026-12-23", "2026-12-25"]);
    expect(week.filter((day) => isOn(made(thrice), day))).toEqual(week);
  });

  it("ends with the day it was 그만둔, and goes on from the day it was taken up again", () => {
    const stopped = changedHabit(made(DAILY), { isStopped: true }, "2026-12-14");
    expect(stoppedOn(stopped)).toBe("2026-12-14");
    const again = changedHabit(stopped, { isStopped: false }, "2026-12-20");
    expect(stoppedOn(again)).toBeUndefined();
    const days = ["2026-12-13", "2026-12-14", "2026-12-19", "2026-12-20"];
    expect(days.map((day) => isOn(stopped, day))).toEqual([true, false, false, false]);
    expect(days.map((day) => isOn(again, day))).toEqual([true, false, false, true]);
  });

  it("was never 그만둔 when taken up again on the same day, and is the same when told twice", () => {
    const habit = made(DAILY);
    const stopped = changedHabit(habit, { isStopped: true }, TODAY);
    expect(changedHabit(stopped, { isStopped: true }, "2026-12-30")).toEqual(stopped);
    expect(changedHabit(stopped, { isStopped: false }, TODAY)).toEqual(habit);
    expect(changedHabit(habit, { isStopped: false }, TODAY)).toEqual(habit);
  });
});

describe("a week", () => {
  it("counts only the days of the rule, unless any day will do", () => {
    const habit = made({ kind: "days", days: [1, 3, 5] });
    const offDays = new Set(["2026-12-14", "2026-12-15", "2026-12-17"]);
    expect(countInWeek(habit, offDays, "2026-12-14")).toBe(1);
    expect(isFilled(habit, offDays, "2026-12-14")).toBe(false);
    expect(countInWeek(made(thrice), offDays, "2026-12-14")).toBe(3);
  });

  it("does not count past what it asks for, when 그만둔 in the middle of it", () => {
    const stopped = changedHabit(made(DAILY), { isStopped: true }, TODAY);
    const checked = new Set(["2026-12-20", "2026-12-21", "2026-12-22", TODAY]);
    expect([countInWeek(stopped, checked, TODAY), goalOf(stopped, TODAY)]).toEqual([3, 3]);
  });
});

describe("a 횟수 that changes", () => {
  it("counts from this week's Sunday on, and leaves the weeks before as they were", () => {
    const habit = changedHabit(made(thrice), { rule: { kind: "weekly", times: 5 } }, TODAY);
    expect([TODAY, "2026-12-20", "2026-12-19"].map((day) => goalOf(habit, day))).toEqual([5, 5, 3]);
    const lastWeek = new Set(["2026-12-14", "2026-12-15", "2026-12-16"]);
    expect(isFilled(habit, lastWeek, "2026-12-14")).toBe(true);
  });

  it("keeps one rule for a week it changed in twice, and none for one changed back", () => {
    const habit = made(thrice);
    const more = changedHabit(habit, { rule: { kind: "weekly", times: 5 } }, "2026-12-21");
    expect(changedHabit(more, { rule: DAILY }, TODAY).rules).toHaveLength(2);
    expect(changedHabit(more, { rule: thrice }, TODAY)).toEqual(habit);
  });

  it("does not take the 이어진 기록 away", () => {
    const weeks = ["2026-12-13", "2026-12-06", "2026-11-29"].flatMap((sunday) => weekDays(sunday).slice(0, 3));
    const habit = changedHabit(made(thrice), { rule: { kind: "weekly", times: 5 } }, TODAY);
    expect(streak(habit, weeks).count).toBe(3);
  });
});

describe("what a week asks for", () => {
  it("is the days it was kept and on, or the times", () => {
    expect(goalOf(made(DAILY), TODAY)).toBe(7);
    expect(goalOf(made(MON_WED_FRI), TODAY)).toBe(3);
    expect(goalOf(made(thrice, TODAY), TODAY)).toBe(3);
    expect(goalOf(made(DAILY, TODAY), TODAY)).toBe(4);
    expect(goalOf(made(DAILY, TODAY), "2026-12-10")).toBe(0);
  });
});

describe("the 이어진 기록", () => {
  it("counts days, which today does not break until it is over", () => {
    const habit = made(DAILY);
    expect(streak(habit, upTo(TODAY, 13))).toMatchObject({ count: 13, unit: "daily" });
    expect(streak(habit, upTo("2026-12-22", 12)).count).toBe(12);
    expect(streak(habit, upTo("2026-12-22", 12), { today: "2026-12-24" }).count).toBe(0);
  });

  it("is broken by the first day missed, and ends where the 습관 started", () => {
    const days = upTo(TODAY, 10).filter((day) => day !== "2026-12-20");
    expect(streak(made(DAILY), days).count).toBe(3);
    expect(streak(made(DAILY, "2026-12-22"), upTo(TODAY, 10)).count).toBe(2);
  });

  it("skips the days that are not of the rule, done or not", () => {
    const days = ["2026-12-16", "2026-12-18", "2026-12-19", "2026-12-21"];
    expect(streak(made(MON_WED_FRI), days)).toMatchObject({ count: 3, unit: "days" });
  });

  it("counts weeks filled, which this week does not break", () => {
    const filled = ["2026-12-13", "2026-12-06"].flatMap((sunday) => weekDays(sunday).slice(2, 5));
    expect(streak(made(thrice), [...filled, "2026-12-21"])).toMatchObject({ count: 2, unit: "weekly" });
    expect(streak(made(thrice), [...filled, ...weekDays(TODAY).slice(0, 3)]).count).toBe(3);
  });

  it("starts anew from when it was taken up again, and is none while 그만둔", () => {
    const stopped = changedHabit(made(DAILY), { isStopped: true }, "2026-12-14");
    expect(streak(stopped, upTo("2026-12-13", 20)).count).toBe(0);
    const again = changedHabit(stopped, { isStopped: false }, "2026-12-22");
    expect(streak(again, [...upTo("2026-12-13", 20), "2026-12-22", TODAY]).count).toBe(2);
  });

  it("says when it goes back past what was read", () => {
    const [habit, weekly] = [made(DAILY), made(thrice)];
    const { from } = quarterOf(TODAY);
    expect(from).toBe("2026-10-01");
    expect(streak(habit, upTo(TODAY, 90), { knownFrom: from })).toMatchObject({ count: 80, isOpen: false });
    const older = made(DAILY, "2026-08-01");
    expect(streak(older, upTo(TODAY, 90), { knownFrom: from })).toMatchObject({ count: 84, isOpen: true });
    expect(streak(older, upTo(TODAY, 20), { knownFrom: from })).toMatchObject({ count: 20, isOpen: false });
    expect(streak(weekly, upTo(TODAY, 90), { knownFrom: from }).isOpen).toBe(false);
    // The week of October 1st starts in September.
    expect(streak(made(thrice, "2026-08-01"), upTo(TODAY, 90), { knownFrom: from })).toMatchObject({
      count: 12,
      isOpen: true,
    });
  });
});

describe("the quarters a 기록 is read in", () => {
  it("are of a year, and none is missed between two", () => {
    expect(["2027-01-01", "2027-06-30", "2027-07-01", "2026-12-31"].map(quarterOf)).toEqual([
      { from: "2027-01-01", to: "2027-03-31" },
      { from: "2027-04-01", to: "2027-06-30" },
      { from: "2027-07-01", to: "2027-09-30" },
      { from: "2026-10-01", to: "2026-12-31" },
    ]);
  });
});
