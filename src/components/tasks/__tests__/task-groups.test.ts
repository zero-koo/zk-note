import { describe, it, expect } from "vitest";
import type { Id } from "../../../../convex/_generated/dataModel";
import { dueGroup, dueLabel, groupTasks, weekEnd } from "../task-groups";

const MONDAY = "2026-12-14";

describe("dueGroup", () => {
  it("runs this week from tomorrow to Sunday", () => {
    expect(weekEnd(MONDAY)).toBe("2026-12-20");
    expect(weekEnd("2026-12-20")).toBe("2026-12-20");
    expect(weekEnd("2026-12-31")).toBe("2027-01-03");
  });

  it("sorts a due date into the group it falls in", () => {
    expect(
      [undefined, "2026-12-13", MONDAY, "2026-12-15", "2026-12-20", "2026-12-21"].map((d) => dueGroup(d, MONDAY)),
    ).toEqual(["none", "overdue", "today", "week", "week", "later"]);
    expect(dueGroup("2026-12-20", "2026-12-20")).toBe("today");
  });
});

describe("dueLabel", () => {
  it("names today, and any other day by month, day and weekday", () => {
    expect(dueLabel(MONDAY, MONDAY)).toBe("오늘");
    expect(dueLabel("2026-12-12", MONDAY)).toBe("12.12 토");
    expect(dueLabel("2027-01-03", MONDAY)).toBe("1.3 일");
  });
});

describe("groupTasks", () => {
  const t = (
    status: "todo" | "in_progress" | "done",
    sortOrder: number,
    more: { dueDate?: string; linkedNoteId?: string } = {},
  ) => ({
    status,
    sortOrder,
    dueDate: more.dueDate,
    linkedNoteId: more.linkedNoteId as Id<"notes"> | undefined,
  });

  it("orders a group by due date, then by sortOrder", () => {
    const a = t("todo", 3, { dueDate: "2026-12-16" });
    const b = t("todo", 1, { dueDate: "2026-12-18" });
    const c = t("todo", 2, { dueDate: "2026-12-16" });
    expect(groupTasks([a, b, c], "all", {}, MONDAY).open).toEqual([
      { key: "week", label: "이번 주", tasks: [c, a, b] },
    ]);
  });

  it("narrows by due group and by 노트, done ones included", () => {
    const late = t("todo", 1, { dueDate: "2026-12-01", linkedNoteId: "n1" });
    const doneLate = t("done", 2, { dueDate: "2026-12-02" });
    const free = t("todo", 3);
    const byDue = groupTasks([late, doneLate, free], "all", { due: "overdue" }, MONDAY);
    expect(byDue.open.flatMap((g) => g.tasks)).toEqual([late]);
    expect(byDue.done).toEqual([doneLate]);

    const noNote = groupTasks([late, doneLate, free], "all", { note: "none" }, MONDAY);
    expect(noNote.open.flatMap((g) => g.tasks)).toEqual([free]);
    expect(noNote.done).toEqual([doneLate]);
  });

  it("hides done 태스크 outside the 전체 and 완료 segments, and open ones in 완료", () => {
    const tasks = [t("todo", 1), t("in_progress", 2), t("done", 3)];
    expect(groupTasks(tasks, "in_progress", {}, MONDAY)).toEqual({
      open: [{ key: "none", label: "날짜 없음", tasks: [tasks[1]] }],
      done: null,
    });
    expect(groupTasks(tasks, "done", {}, MONDAY)).toEqual({ open: [], done: [tasks[2]] });
  });
});
