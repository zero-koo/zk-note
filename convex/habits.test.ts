/** 습관 and their 체크 on the server (ADR-0061): whose they are, what is refused, and that one day has one 체크. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api.js";
import { identityOf, twoOwners } from "./fixtures.test.ts";
import type { HabitChange, HabitRule } from "./habit.ts";
import { HABIT_LIMIT, HABIT_NAME_MAX } from "./limits.ts";

const TODAY = "2026-12-23";
const WEEK = { from: "2026-12-20" };
const DECEMBER = { from: "2026-12-01", to: "2026-12-31" };

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-23T03:00:00Z") });
});
afterEach(() => {
  vi.useRealTimers();
});

async function withHabit() {
  const setup = await twoOwners();
  const { t, asMe, them } = setup;
  const make = async (values: { key?: string; name?: string; icon?: string; rule?: HabitRule; today?: string } = {}) =>
    await asMe.mutation(api.habits.create, {
      ...{ key: "k1", name: "달리기", icon: "activity", rule: { kind: "daily" }, today: TODAY },
      ...values,
    });
  const habitId = await make({ today: "2026-12-01" });
  const key = () => crypto.randomUUID();
  const check = async (date: string, isDone = true) =>
    await asMe.mutation(api.habits.setCheck, { key: key(), habitId, date, isDone });
  const change = async (values: HabitChange, today = TODAY) =>
    await asMe.mutation(api.habits.change, { key: key(), habitId, today, ...values });
  const rows = async () => await t.run(async (ctx) => await ctx.db.query("habitChecks").collect());
  const habits = async () => await asMe.query(api.habits.list, {});
  return { ...setup, asThem: t.withIdentity(identityOf(them)), habitId, make, check, change, rows, habits };
}

describe("the 체크 of a 습관", () => {
  it("is one for a day however often it is told", async () => {
    const { check, rows } = await withHabit();
    await Promise.all([check(TODAY), check(TODAY), check(TODAY)]);
    expect(await rows()).toHaveLength(1);
    await check(TODAY, false);
    await check(TODAY, false);
    expect(await rows()).toEqual([]);
  });

  it("sent again with its key undoes nothing done since", async () => {
    const { asMe, habitId, check, change, rows, habits } = await withHabit();
    const done = { key: "again", habitId, date: TODAY, isDone: true };
    const stop = { key: "stop again", habitId, today: TODAY, isStopped: true };
    await asMe.mutation(api.habits.setCheck, done);
    await asMe.mutation(api.habits.change, stop);
    await check(TODAY, false);
    await change({ isStopped: false });
    await asMe.mutation(api.habits.setCheck, done);
    await asMe.mutation(api.habits.change, stop);
    expect(await rows()).toEqual([]);
    expect((await habits())[0].spans).toEqual([{ from: "2026-12-01" }]);
  });

  it("is read by the week for all, and by the days asked for one", async () => {
    const { asMe, habitId, check, make } = await withHabit();
    const other = await make({ key: "k2", today: "2026-12-01" });
    for (const date of ["2026-12-19", "2026-12-20", TODAY]) {
      await check(date);
    }
    await asMe.mutation(api.habits.setCheck, { key: "other", habitId: other, date: TODAY, isDone: true });
    expect(await asMe.query(api.habits.week, WEEK)).toEqual([
      { habitId, date: "2026-12-20" },
      { habitId, date: TODAY },
      { habitId: other, date: TODAY },
    ]);
    expect(await asMe.query(api.habits.checksOf, { habitId, ...DECEMBER })).toEqual(["2026-12-19", "2026-12-20", TODAY]);
  });

  it("is refused for a day before the 습관 started, one not begun anywhere, and one that is none", async () => {
    const { check, rows } = await withHabit();
    await expect(check("2026-11-30")).rejects.toThrow(/had not started/u);
    await expect(check("2026-12-24")).rejects.toThrow(/Not a day yet/u);
    await expect(check("2026-02-30")).rejects.toThrow(/Not a calendar date/u);
    await expect(check("23/12/2026")).rejects.toThrow(/YYYY-MM-DD/u);
    expect(await rows()).toEqual([]);
  });

  it("is taken for the day it is where the 사용자 is, ahead of UTC or behind it", async () => {
    const { check, rows } = await withHabit();
    // Past midnight in Seoul already, and still the day before in Los Angeles.
    vi.setSystemTime(new Date("2026-12-23T15:30:00Z"));
    await check("2026-12-24");
    await check("2026-12-22");
    expect(await rows()).toHaveLength(2);
  });
});

describe("a 습관", () => {
  it("is made once for its key, and starts on the day it was made", async () => {
    const { make, habits } = await withHabit();
    const again = await make({ key: "k2", name: "  책  ", icon: "book" });
    expect(await make({ key: "k2" })).toBe(again);
    expect(await habits()).toMatchObject([
      { name: "달리기" },
      { _id: again, name: "책", icon: "book", spans: [{ from: TODAY }] },
    ]);
  });

  it("is changed in what was given alone, and is stopped and taken up again", async () => {
    const { change, habits } = await withHabit();
    await change({ rule: { kind: "weekly", times: 3 } });
    await change({ name: "뛰기" });
    await change({ isStopped: true });
    expect(await habits()).toMatchObject([
      {
        ...{ name: "뛰기", icon: "activity", spans: [{ from: "2026-12-01", until: TODAY }] },
        rules: [
          { from: "2026-11-29", rule: { kind: "daily" } },
          { from: "2026-12-20", rule: { kind: "weekly", times: 3 } },
        ],
      },
    ]);
    await change({ isStopped: false });
    expect((await habits())[0].spans).toEqual([{ from: "2026-12-01" }]);
  });

  it("is refused without a name, with one too long, or with a rule or an icon there is none of", async () => {
    const { change, make } = await withHabit();
    await expect(change({ name: "  " })).rejects.toThrow(/needs a name/u);
    await expect(make({ key: "k2", name: "가".repeat(HABIT_NAME_MAX + 1) })).rejects.toThrow(/needs a name/u);
    await expect(change({ icon: "<svg>" })).rejects.toThrow(/icon/u);
    const rules: HabitRule[] = [
      { kind: "days", days: [] },
      { kind: "days", days: [3, 1] },
      { kind: "days", days: [7] },
      { kind: "weekly", times: 0 },
      { kind: "weekly", times: 2.5 },
    ];
    for (const rule of rules) {
      await expect(change({ rule })).rejects.toThrow(/rule/u);
    }
    await expect(change({ rule: { kind: "daily" } }, "2027-01-30")).rejects.toThrow(/Not a day yet/u);
  });

  it("is one of at most so many", async () => {
    const { make, habits } = await withHabit();
    for (let i = 1; i < HABIT_LIMIT; i++) {
      await make({ key: `more-${i}` });
    }
    await expect(make({ key: "one too many" })).rejects.toThrow(/At most/u);
    expect(await habits()).toHaveLength(HABIT_LIMIT);
  });
});

describe("another 사용자's 습관", () => {
  it("is neither read nor changed", async () => {
    const { asThem, habitId, check, rows, habits } = await withHabit();
    await check(TODAY);
    const before = await habits();
    expect(await asThem.query(api.habits.list, {})).toEqual([]);
    expect(await asThem.query(api.habits.week, WEEK)).toEqual([]);
    const tries = [
      asThem.query(api.habits.checksOf, { habitId, ...DECEMBER }),
      asThem.mutation(api.habits.setCheck, { key: "theirs", habitId, date: TODAY, isDone: false }),
      asThem.mutation(api.habits.change, { key: "theirs too", habitId, today: TODAY, name: "남의 것" }),
    ];
    for (const attempt of tries) {
      await expect(attempt).rejects.toThrow(/not owned/u);
    }
    expect(await rows()).toHaveLength(1);
    expect(await habits()).toEqual(before);
  });
});

describe("what one query reads", () => {
  it("is a quarter of a year at most", async () => {
    const { asMe, habitId } = await withHabit();
    const ask = async (from: string, to: string) => await asMe.query(api.habits.checksOf, { habitId, from, to });
    expect(await ask("2026-10-01", "2026-12-31")).toEqual([]);
    await expect(ask("2026-09-30", "2026-12-31")).rejects.toThrow(/At most/u);
  });
});
