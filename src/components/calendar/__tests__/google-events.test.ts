import { describe, expect, it } from "vitest";
import type { GoogleEvent } from "../../../../convex/googleEvent.ts";
import { daysSpanned, eventsByDay, startTime, whenLabel } from "../google-events.ts";
import { monthGrid } from "../month.ts";

// The tests run in Asia/Seoul (vitest.config.ts).
const at = (utc: string) => Date.parse(utc);
const times = (from: string, to: string): GoogleEvent["when"] => ({ kind: "times", from: at(from), to: at(to) });
const days = (from: string, to: string): GoogleEvent["when"] => ({ kind: "days", from, to });
const named = (title: string, when: GoogleEvent["when"]) => ({ title, when }) as GoogleEvent;

describe("daysSpanned", () => {
  it.each([
    ["the local day, not the UTC one", times("2026-12-13T16:00Z", "2026-12-13T17:00Z"), "2026-12-14", "2026-12-14"],
    ["both days of one past midnight", times("2026-12-14T14:00Z", "2026-12-14T16:00Z"), "2026-12-14", "2026-12-15"],
    ["not the day it ends as begins", times("2026-12-14T13:00Z", "2026-12-14T15:00Z"), "2026-12-14", "2026-12-14"],
    ["the day of one without length", times("2026-12-13T15:00Z", "2026-12-13T15:00Z"), "2026-12-14", "2026-12-14"],
    ["the dates of an all-day one", days("2026-12-30", "2027-01-02"), "2026-12-30", "2027-01-02"],
  ])("is %s", (_, when, first, last) => {
    expect(daysSpanned(when)).toEqual({ first, last });
  });
});

describe("eventsByDay", () => {
  it("puts one on each of its days in the grid, the all-day ones first", () => {
    const byDay = eventsByDay(
      [
        named("저녁", times("2026-12-14T10:00Z", "2026-12-14T11:00Z")),
        named("아침", times("2026-12-14T00:00Z", "2026-12-14T01:00Z")),
        named("여행", days("2026-12-14", "2026-12-16")),
        named("지난달부터", days("2026-11-01", "2026-11-30")),
      ],
      monthGrid("2026-12-14"),
    );

    expect(Object.fromEntries([...byDay].map(([day, events]) => [day, events.map(({ title }) => title).join()]))).toEqual({
      "2026-11-29": "지난달부터",
      "2026-11-30": "지난달부터",
      "2026-12-14": "여행,아침,저녁",
      "2026-12-15": "여행",
      "2026-12-16": "여행",
    });
  });
});

describe("how they say when they are", () => {
  it.each([
    [days("2026-12-14", "2026-12-14"), "종일"],
    [days("2026-12-14", "2026-12-16"), "12월 14일 – 12월 16일"],
    [times("2026-12-14T01:00Z", "2026-12-14T02:30Z"), "10:00 – 11:30"],
    [times("2026-12-14T01:00Z", "2026-12-14T01:00Z"), "10:00"],
    [times("2026-12-14T13:00Z", "2026-12-14T15:00Z"), "22:00 – 00:00"],
    [times("2026-12-14T13:00Z", "2026-12-14T17:00Z"), "12월 14일 22:00 – 12월 15일 02:00"],
  ])("%o is %s", (when, label) => {
    expect(whenLabel(named("", when))).toBe(label);
  });

  it("says the time in a cell only on the day it starts", () => {
    const overnight = named("", times("2026-12-14T13:00Z", "2026-12-14T17:00Z"));
    expect(startTime(overnight, "2026-12-14")).toBe("22:00");
    expect(startTime(overnight, "2026-12-15")).toBeNull();
    expect(startTime(named("", days("2026-12-14", "2026-12-14")), "2026-12-14")).toBeNull();
  });
});
