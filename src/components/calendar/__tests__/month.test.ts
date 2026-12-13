import { describe, it, expect } from "vitest";
import { addMonths, isDate, isOverdue, monthGrid, summarize } from "../month";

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

describe("summarize", () => {
  it("marks 데일리 노트 days and counts left of all 태스크 due each day", () => {
    const days = summarize(
      [{ date: "2026-12-14" }],
      [
        { dueDate: "2026-12-14", status: "done" },
        { dueDate: "2026-12-14", status: "in_progress" },
        { dueDate: "2026-12-15", status: "todo" },
      ],
    );
    expect(days.get("2026-12-14")).toEqual({ hasNote: true, total: 2, left: 1 });
    expect(days.get("2026-12-15")).toEqual({ hasNote: false, total: 1, left: 1 });
    expect(days.has("2026-12-16")).toBe(false);
  });

  it("calls a past day overdue only while 태스크 are left on it", () => {
    const today = "2026-12-14";
    expect(isOverdue("2026-12-13", { hasNote: false, total: 2, left: 1 }, today)).toBe(true);
    expect(isOverdue("2026-12-13", { hasNote: false, total: 2, left: 0 }, today)).toBe(false);
    expect(isOverdue(today, { hasNote: false, total: 2, left: 1 }, today)).toBe(false);
  });
});
