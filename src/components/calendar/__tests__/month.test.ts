import { describe, expect, it } from "vitest";
import type { Status } from "../../../../convex/taskStatus.ts";
import { addDays, addMonths, cellLines, daysOf, isDate, isOverdue, monthGrid, share, titleOf, weekOf } from "../month.ts";

describe("monthGrid", () => {
  it("starts on the Sunday on or before the 1st and runs six weeks", () => {
    const grid = monthGrid("2026-12-14");
    expect(grid).toHaveLength(42);
    expect(grid[0]).toBe("2026-11-29");
    expect(grid[2]).toBe("2026-12-01");
    expect(grid[41]).toBe("2027-01-09");
  });

  it("starts on the 1st itself when the month begins on a Sunday", () => {
    expect(monthGrid("2026-11-30")[0]).toBe("2026-11-01");
  });
});

describe("addMonths", () => {
  it("keeps the day, crossing a year", () => {
    expect(addMonths("2026-12-14", 1)).toBe("2027-01-14");
    expect(addMonths("2027-01-14", -1)).toBe("2026-12-14");
  });

  it("pulls a day the target month lacks back to its last day", () => {
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
  });
});

describe("isDate", () => {
  it("accepts only real calendar days", () => {
    expect(isDate("2026-12-14")).toBe(true);
    expect(isDate("2026-02-30")).toBe(false);
    expect(isDate("2026-12-1")).toBe(false);
    expect(isDate(undefined)).toBe(false);
  });
});

describe("daysOf", () => {
  const task = (status: Status, dueDate = "2026-12-14") => ({ status, dueDate });

  it("gathers each day's 데일리 노트 and 태스크, nearest to closing first", () => {
    const days = daysOf(
      [{ date: "2026-12-14" }],
      [
        task("canceled"),
        task("draft"),
        task("done"),
        task("todo"),
        task("in_review"),
        task("in_progress"),
        task("todo", "2026-12-15"),
      ],
    );
    const day = days.get("2026-12-14");
    expect(day?.note).toEqual({ date: "2026-12-14" });
    expect(day?.open.map((t) => t.status)).toEqual(["in_review", "in_progress", "todo", "draft"]);
    expect(day?.closed.map((t) => t.status)).toEqual(["done", "canceled"]);
    expect(days.get("2026-12-15")?.note).toBeUndefined();
    expect(days.has("2026-12-16")).toBe(false);
  });

  it("orders a day by 시각 after those without one, the closed still last", () => {
    const at = (name: string, status: Status, dueTime?: string) => ({ name, status, dueDate: "2026-12-14", dueTime });
    const tasks = [
      ...[at("오후", "in_review", "15:00"), at("끝남", "done", "08:00"), at("초안", "draft"), at("아침", "todo", "09:30")],
      at("하는 중", "in_progress"),
    ];
    const day = daysOf([], tasks).get("2026-12-14");
    expect(day?.open.map(({ name }) => name)).toEqual(["하는 중", "초안", "아침", "오후"]);
    expect(day?.closed.map(({ name }) => name)).toEqual(["끝남"]);
  });

  it("calls a past day overdue only while 태스크 are left on it", () => {
    const today = "2026-12-14";
    expect(isOverdue("2026-12-13", { open: [1] }, today)).toBe(true);
    expect(isOverdue("2026-12-13", { open: [] }, today)).toBe(false);
    expect(isOverdue(today, { open: [1] }, today)).toBe(false);
  });
});

describe("weekOf", () => {
  it("runs from Sunday, past the end of a year", () => {
    expect(weekOf("2027-01-01")).toEqual(
      [27, 28, 29, 30, 31].map((day) => `2026-12-${day}`).concat("2027-01-01", "2027-01-02"),
    );
    expect(weekOf("2026-12-13")[0]).toBe("2026-12-13");
  });

  it("is among the six weeks of the month its first day is in, whatever the day", () => {
    for (let date = "2026-01-01"; date < "2029-01-01"; date = addDays(date, 1)) {
      const week = weekOf(date);
      const grid = monthGrid(week[0]);
      expect(week.filter((day) => !grid.includes(day))).toEqual([]);
    }
  });
});

describe("titleOf", () => {
  it.each([
    ["month", "2026-12-14", "2026년 12월"],
    ["week", "2026-12-14", "2026년 12월 13일 – 19일"],
    ["week", "2026-12-01", "2026년 11월 29일 – 12월 5일"],
    ["week", "2027-01-01", "2026년 12월 27일 – 2027년 1월 2일"],
  ] as const)("%s of %s: %s", (view, date, title) => {
    expect(titleOf(view, date)).toBe(title);
  });
});

describe("cellLines of a week", () => {
  it("names the closed too, and counts only what is past twenty lines", () => {
    const few = cellLines({ open: ["a"], closed: ["x"] }, ["1"], "week");
    expect(few).toMatchObject({ tasks: ["a", "x"], events: ["1"], footer: "" });
    const many = cellLines({ open: Array.from({ length: 25 }, (_, i) => i), closed: [] }, ["1", "2"], "week");
    expect([many.tasks.length, many.events.length, many.footer]).toEqual([18, 1, "+8개 더"]);
  });
});

describe("cellLines", () => {
  it.each([
    { open: "", closed: "", events: "", shown: "", footer: "" },
    { open: "abc", closed: "", events: "", shown: "abc", footer: "" },
    { open: "abcd", closed: "", events: "", shown: "ab", footer: "+2개 더" },
    { open: "abcd", closed: "x", events: "", shown: "ab", footer: "+2개 더 · 닫힘 1" },
    { open: "a", closed: "x", events: "", shown: "a", footer: "닫힘 1" },
    { open: "", closed: "xyz", events: "", shown: "", footer: "모두 닫음 3" },
    { open: "a", closed: "", events: "12", shown: "a12", footer: "" },
    { open: "abc", closed: "", events: "12", shown: "a1", footer: "+3개 더" },
    { open: "", closed: "", events: "1234", shown: "12", footer: "+2개 더" },
    { open: "", closed: "x", events: "1", shown: "1", footer: "모두 닫음 1" },
  ])("open $open, closed $closed, 구글 일정 $events → $shown $footer", ({ open, closed, events, shown, footer }) => {
    const lines = cellLines({ open: [...open], closed: [...closed] }, [...events], "month");
    expect([...lines.tasks, ...lines.events].join("")).toBe(shown);
    expect(lines.footer).toBe(footer);
  });

  it("ticks off only a day with nothing left to name", () => {
    expect(cellLines({ open: [], closed: ["x"] }, [], "month").isAllClosed).toBe(true);
    expect(cellLines({ open: [], closed: ["x"] }, ["1", "2", "3"], "month").isAllClosed).toBe(false);
  });
});

describe("share", () => {
  it.each([
    [6, 0, { tasks: 4, events: 0 }],
    [6, 3, { tasks: 3, events: 1 }],
    [1, 6, { tasks: 1, events: 3 }],
  ])("%i 태스크 and %i 일정 in four marks", (tasks, events, shown) => {
    expect(share(tasks, events, 4)).toEqual(shown);
  });
});
