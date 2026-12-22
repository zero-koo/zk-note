import { describe, it, expect } from "vitest";
import type { Id } from "../../../../convex/_generated/dataModel";
import type { Status } from "../../../../convex/taskStatus";
import { dueGroup, dueLabel, groupTasks, newTask, projectRows, relationsOf, segmentsFor, weekEnd } from "../task-groups";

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
    status: Status,
    sortOrder: number,
    more: { dueDate?: string; linkedNoteId?: string; parentId?: number; projectId?: string; followedProjectId?: string; kind?: "bug" | "docs" } = {},
  ) => ({
    _id: `t${sortOrder}` as Id<"tasks">,
    status,
    sortOrder,
    dueDate: more.dueDate,
    linkedNoteId: more.linkedNoteId as Id<"notes"> | undefined,
    parentId: more.parentId === undefined ? undefined : (`t${more.parentId}` as Id<"tasks">),
    projectId: more.projectId as Id<"projects"> | undefined,
    followedProjectId: more.followedProjectId as Id<"projects"> | undefined,
    kind: more.kind,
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
    expect(byDue.closed).toEqual([doneLate]);

    const noNote = groupTasks([late, doneLate, free], "all", { note: "none" }, MONDAY);
    expect(noNote.open.flatMap((g) => g.tasks)).toEqual([free]);
    expect(noNote.closed).toEqual([doneLate]);
  });

  it("hides closed 태스크 in an open status's segment, and open ones in 완료", () => {
    const tasks = [t("todo", 1), t("in_progress", 2), t("done", 3)];
    expect(groupTasks(tasks, "in_progress", {}, MONDAY)).toEqual({
      open: [{ key: "none", label: "날짜 없음", tasks: [tasks[1]] }],
      closed: null,
      criteria: [],
    });
    expect(groupTasks(tasks, "done", {}, MONDAY)).toEqual({ open: [], closed: [tasks[2]], criteria: [] });
  });

  it("sets 완료 조건 whose 티켓 is out of view apart, and puts none of them under 프로젝트 없음", () => {
    const ticket = t("in_review", 1, { projectId: "p1" });
    const open = t("todo", 2, { parentId: 1, followedProjectId: "p1" });
    const done = t("done", 3, { parentId: 1, followedProjectId: "p1" });
    const loose = t("todo", 4);
    const tasks = [ticket, open, done, loose];
    const rows = (segment: Parameters<typeof groupTasks>[1], filters = {}) => {
      const grouped = groupTasks(tasks, segment, filters, MONDAY);
      return {
        rows: [...grouped.open.flatMap((g) => g.tasks), ...(grouped.closed ?? [])],
        criteria: grouped.criteria,
      };
    };

    expect(rows("all")).toEqual({ rows: [ticket, loose], criteria: [] });
    expect(rows("all", { project: "p1" })).toEqual({ rows: [ticket], criteria: [] });
    expect(rows("all", { project: "none" })).toEqual({ rows: [loose], criteria: [] });
    expect(rows("todo")).toEqual({ rows: [loose], criteria: [open] });
    expect(rows("done")).toEqual({ rows: [], criteria: [done] });
  });

  it("keeps a row for a 하위 태스크 with a 기한, a 노트, or no 프로젝트 to follow", () => {
    const tasks = [
      t("in_progress", 1, { projectId: "p1" }),
      t("todo", 2, { parentId: 1, followedProjectId: "p1", dueDate: MONDAY }),
      t("todo", 3, { parentId: 1, followedProjectId: "p1", linkedNoteId: "n1" }),
      t("in_progress", 4),
      t("todo", 5, { parentId: 4 }),
    ];
    const { open, criteria } = groupTasks(tasks, "todo", {}, MONDAY);
    expect(open.flatMap((g) => g.tasks)).toEqual([tasks[1], tasks[2], tasks[4]]);
    expect(criteria).toEqual([]);
  });

  it("takes a checkbox from the 티켓's own detail for a 완료 조건, though it carries the 티켓's 노트", () => {
    const tasks = [
      t("in_progress", 1, { projectId: "p1", linkedNoteId: "n1" }),
      t("todo", 2, { parentId: 1, followedProjectId: "p1", linkedNoteId: "n1" }),
    ];
    expect(groupTasks(tasks, "todo", {}, MONDAY)).toMatchObject({ open: [], criteria: [tasks[1]] });
  });

  it("narrows a 프로젝트's rows by status, 종류 and 막힘, in the order given, a 티켓 under another too", () => {
    const row = (task: ReturnType<typeof t>, blocked = false) => ({ task, blocked });
    const rows = [
      row(t("todo", 9, { kind: "bug" }), true),
      row(t("done", 2)),
      row(t("todo", 1, { kind: "docs" })),
      row(t("todo", 3, { parentId: 1 })),
    ];
    expect(projectRows(rows, "all", {})).toEqual({ open: [rows[0], rows[2], rows[3]], closed: [rows[1]] });
    expect(projectRows(rows, "todo", { kind: "bug" })).toEqual({ open: [rows[0]], closed: [] });
    expect(projectRows(rows, "all", { blocked: true })).toEqual({ open: [rows[0]], closed: [] });
    expect(projectRows(rows, "done", {})).toEqual({ open: [], closed: [rows[1]] });
  });

  it("closes 완료 and 안 하기로 함 together under 전체, and gives each status its own segment", () => {
    const tasks = [t("draft", 1), t("in_review", 2), t("done", 3), t("canceled", 4)];
    expect(groupTasks(tasks, "all", {}, MONDAY).closed).toEqual([tasks[2], tasks[3]]);
    expect(groupTasks(tasks, "done", {}, MONDAY).closed).toEqual([tasks[2]]);
    expect(groupTasks(tasks, "canceled", {}, MONDAY).closed).toEqual([tasks[3]]);
    expect(groupTasks(tasks, "draft", {}, MONDAY).open.flatMap((g) => g.tasks)).toEqual([tasks[0]]);
    expect(groupTasks(tasks, "in_review", {}, MONDAY).open.flatMap((g) => g.tasks)).toEqual([tasks[1]]);
  });

  it("narrows by 프로젝트 and by 종류, or to those with none", () => {
    const zk = t("todo", 1, { projectId: "p1", kind: "bug" });
    const other = t("todo", 2, { projectId: "p2", kind: "docs" });
    const loose = t("todo", 3);
    const rows = (filters: Parameters<typeof groupTasks>[2]) =>
      groupTasks([zk, other, loose], "all", filters, MONDAY).open.flatMap((g) => g.tasks);
    expect(rows({ project: "p1" as Id<"projects"> })).toEqual([zk]);
    expect(rows({ project: "none" })).toEqual([loose]);
    expect(rows({ kind: "docs" })).toEqual([other]);
    expect(rows({ kind: "none" })).toEqual([loose]);
  });

  it("folds a 하위 태스크 under a 상위 in view, all the way down", () => {
    const parent = t("todo", 1);
    const child = t("todo", 2, { parentId: 1 });
    const grandchild = t("done", 3, { parentId: 2 });
    const closedParent = t("done", 4);
    const openChild = t("todo", 5, { parentId: 4 });
    const grouped = groupTasks([parent, child, grandchild, closedParent, openChild], "all", {}, MONDAY);
    expect(grouped.open.flatMap((g) => g.tasks)).toEqual([parent]);
    expect(grouped.closed).toEqual([closedParent]);
  });

  it("gives a 하위 태스크 its own row when its 상위 is filtered out", () => {
    const parent = t("done", 1);
    const child = t("todo", 2, { parentId: 1, kind: "bug" });
    expect(groupTasks([parent, child], "todo", {}, MONDAY).open.flatMap((g) => g.tasks)).toEqual([child]);
    expect(groupTasks([parent, child], "all", { kind: "bug" }, MONDAY).open.flatMap((g) => g.tasks)).toEqual([child]);
  });
});

describe("segmentsFor", () => {
  const labels = (statuses: Status[], chosen: Parameters<typeof segmentsFor>[1] = "all") =>
    segmentsFor(statuses.map((status) => ({ status })), chosen).map((s) => s.label);

  it("shows 초안, 리뷰 중 and 안 하기로 함 only while some 태스크 has that status", () => {
    expect(labels(["todo", "done"])).toEqual(["전체", "할 일", "진행 중", "완료"]);
    expect(labels(["draft", "in_review", "canceled"])).toEqual([
      "전체",
      "초안",
      "할 일",
      "진행 중",
      "리뷰 중",
      "완료",
      "안 하기로 함",
    ]);
  });

  it("keeps the chosen segment after its last 태스크 leaves it", () => {
    expect(labels(["todo"], "in_review")).toEqual(["전체", "할 일", "진행 중", "리뷰 중", "완료"]);
  });
});

describe("relationsOf", () => {
  const id = (n: number) => `t${n}` as Id<"tasks">;
  const r = (n: number, status: Status, more: { blockedBy?: number[]; parentId?: number } = {}) => ({
    _id: id(n),
    status,
    blockedBy: more.blockedBy?.map(id),
    parentId: more.parentId === undefined ? undefined : id(more.parentId),
  });

  it("is 막힘 while a 선행 작업 is open, not once it is closed or out of the list", () => {
    const { blocked } = relationsOf([
      r(1, "in_review"),
      r(2, "canceled"),
      r(3, "todo", { blockedBy: [1] }),
      r(4, "todo", { blockedBy: [2] }),
      r(5, "todo", { blockedBy: [9] }),
      r(6, "todo", { blockedBy: [2, 1] }),
    ]);
    expect([...blocked].sort()).toEqual([id(3), id(6)]);
  });

  it("counts a 상위's 하위 태스크 and how many are closed", () => {
    const { progress } = relationsOf([
      r(1, "todo"),
      r(2, "done", { parentId: 1 }),
      r(3, "canceled", { parentId: 1 }),
      r(4, "in_progress", { parentId: 1 }),
      r(5, "todo"),
    ]);
    expect(progress.get(id(1))).toEqual({ closed: 2, total: 3 });
    expect(progress.has(id(5))).toBe(false);
  });
});

describe("newTask", () => {
  const note = "n1" as Id<"notes">;

  it("takes the segment's status, 할 일 for 전체", () => {
    expect(newTask("all", {}, MONDAY)).toEqual({ task: { status: "todo" }, filters: {} });
    expect(newTask("in_progress", {}, MONDAY).task).toEqual({ status: "in_progress" });
    expect(newTask("done", {}, MONDAY).task).toEqual({ status: "done" });
  });

  it("is due today under the 오늘 filter and undated under 날짜 없음, keeping the filter", () => {
    expect(newTask("all", { due: "today" }, MONDAY)).toEqual({
      task: { status: "todo", dueDate: MONDAY },
      filters: { due: "today" },
    });
    expect(newTask("all", { due: "none" }, MONDAY)).toEqual({
      task: { status: "todo" },
      filters: { due: "none" },
    });
  });

  it("drops a filter the new 태스크 cannot meet, so it shows", () => {
    for (const due of ["overdue", "week", "later"] as const) {
      expect(newTask("todo", { due }, MONDAY)).toEqual({ task: { status: "todo" }, filters: {} });
    }
    expect(newTask("all", { due: "today", note }, MONDAY)).toEqual({
      task: { status: "todo", dueDate: MONDAY },
      filters: { due: "today" },
    });
    expect(newTask("all", { note: "none" }, MONDAY).filters).toEqual({ note: "none" });
  });

  it("goes into the 프로젝트 and takes the 종류 the filters name, keeping them", () => {
    const project = "p1" as Id<"projects">;
    expect(newTask("all", { project, kind: "bug" }, MONDAY)).toEqual({
      task: { status: "todo", projectId: project, kind: "bug" },
      filters: { project, kind: "bug" },
    });
    expect(newTask("in_review", { project: "none", kind: "none" }, MONDAY)).toEqual({
      task: { status: "in_review" },
      filters: { project: "none", kind: "none" },
    });
  });
});
