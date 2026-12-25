/** The days a 반복 falls on (ADR-0042). */
import { describe, expect, it } from "vitest";
import { dayIn, nextDue, WEEKDAYS, type RepeatRule } from "./taskRepeat";

const month = (day: number): RepeatRule => ({ every: "month", day });
const week = (...on: number[]): RepeatRule => ({ every: "week", on });
/** The next after one due on `due` and closed on that day. */
const after = (rule: RepeatRule, due: string) => nextDue(rule, { due, closedOn: due, today: due });

describe("the next 기한", () => {
  it.each<[string, RepeatRule, string, string]>([
    ["매일", { every: "day" }, "2026-12-31", "2027-01-01"],
    ["평일, over a weekend", week(...WEEKDAYS), "2026-12-25", "2026-12-28"],
    ["매주 금요일", week(5), "2026-12-25", "2027-01-01"],
    ["매주 월·금", week(1, 5), "2026-12-25", "2026-12-28"],
    ["매달 15일", month(15), "2026-12-15", "2027-01-15"],
    ["매달 31일, in February", month(31), "2027-01-31", "2027-02-28"],
    ["매달 31일, in February of a leap year", month(31), "2028-01-31", "2028-02-29"],
    ["매달 31일, back from February", month(31), "2027-02-28", "2027-03-31"],
    ["매달 31일, in a month of 30", month(31), "2027-03-31", "2027-04-30"],
    ["매달 30일, in February", month(30), "2027-01-30", "2027-02-28"],
    ["매달 30일, back from February", month(30), "2027-02-28", "2027-03-30"],
    ["매달 29일, in February of a leap year", month(29), "2028-01-29", "2028-02-29"],
    ["매년 12월 25일", { every: "year", month: 12, day: 25 }, "2026-12-25", "2027-12-25"],
    ["매년 2월 29일, in a year without", { every: "year", month: 2, day: 29 }, "2028-02-29", "2029-02-28"],
    ["매년 2월 29일, in the next leap year", { every: "year", month: 2, day: 29 }, "2031-02-28", "2032-02-29"],
  ])("of %s", (_, rule, due, next) => {
    expect(after(rule, due)).toBe(next);
  });

  it("skips the days gone by when closed late", () => {
    expect(nextDue(week(1), { due: "2026-12-07", closedOn: "2026-12-25", today: "2026-12-25" })).toBe("2026-12-28");
    expect(nextDue({ every: "day" }, { due: "2026-12-07", closedOn: "2026-12-25", today: "2026-12-25" })).toBe("2026-12-26");
  });

  it("comes after the 기한 when closed early", () => {
    expect(nextDue(week(5), { due: "2027-01-01", closedOn: "2026-12-25", today: "2026-12-25" })).toBe("2027-01-08");
  });

  it("may be the day the edit arrives, when it was closed on one before", () => {
    const daily = (closedOn: string, today: string) => nextDue({ every: "day" }, { due: "2026-12-21", closedOn, today });
    expect(daily("2026-12-21", "2026-12-24")).toBe("2026-12-24");
    expect(daily("2026-12-24", "2026-12-24")).toBe("2026-12-25");
  });

  it("goes by the day it was closed when the 기한 is no day", () => {
    const at = { closedOn: "2026-12-25", today: "2026-12-25" };
    expect(nextDue({ every: "day" }, { due: "2026-02-31", ...at })).toBe("2026-12-26");
    expect(nextDue({ every: "day" }, at)).toBe("2026-12-26");
  });
});

it("tells the day by the 사용자's time zone", () => {
  const time = Date.UTC(2026, 11, 24, 23, 30);
  expect(dayIn("Asia/Seoul", time)).toBe("2026-12-25");
  expect(dayIn("America/New_York", time)).toBe("2026-12-24");
  expect(() => dayIn("집", time)).toThrow();
});
