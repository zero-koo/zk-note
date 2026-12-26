import { describe, expect, it } from "vitest";
import type { Doc, Id } from "../../../../convex/_generated/dataModel.js";
import { LIST_LIMIT, OPEN_TASK_LIMIT } from "../../../../convex/limits.ts";
import type { Status } from "../../../../convex/taskStatus.ts";
import {
  boardColumns,
  countTasks,
  cutShort,
  dueGroup,
  dueLabel,
  groupTasks,
  newTask,
  openByProject,
  projectRows,
  relationsOf,
  segmentsFor,
  weekEnd,
  withBlocked,
  withLatestBlockers,
} from "../task-groups.ts";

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
    expect(dueLabel({ dueDate: MONDAY }, MONDAY)).toBe("오늘");
    expect(dueLabel({ dueDate: "2026-12-12" }, MONDAY)).toBe("12.12 토");
    expect(dueLabel({ dueDate: "2027-01-03" }, MONDAY)).toBe("1.3 일");
  });

  it("says the 시각 after the day where there is one", () => {
    expect(dueLabel({ dueDate: MONDAY, dueTime: "15:00" }, MONDAY)).toBe("오늘 15:00");
    expect(dueLabel({ dueDate: "2026-12-12", dueTime: "09:30" }, MONDAY)).toBe("12.12 토 09:30");
  });
});

describe("groupTasks", () => {
  const t = (
    status: Status,
    sortOrder: number,
    more: {
      dueDate?: string;
      linkedNoteId?: string;
      parentId?: number;
      projectId?: string;
      followedProjectId?: string;
      kind?: "bug" | "docs";
      blockedBy?: number[];
    } = {},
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
    blockedBy: more.blockedBy?.map((n) => `t${n}` as Id<"tasks">),
  });

  it("orders a group by due date, then by sortOrder", () => {
    const a = t("todo", 3, { dueDate: "2026-12-16" });
    const b = t("todo", 1, { dueDate: "2026-12-18" });
    const c = t("todo", 2, { dueDate: "2026-12-16" });
    expect(groupTasks([a, b, c], "all", {}, MONDAY).open).toEqual([
      { key: "week", label: "이번 주", rows: [c, a, b].map((task) => ({ task, depth: 0 })) },
    ]);
  });

  it("orders a day by 시각, those without one first as they were", () => {
    const at = (sortOrder: number, dueTime?: string) => ({ ...t("todo", sortOrder, { dueDate: MONDAY }), dueTime });
    const [late, plain, early, alsoPlain] = [at(1, "15:00"), at(4), at(3, "09:30"), at(2)];
    const { open } = groupTasks([late, plain, early, alsoPlain], "all", {}, MONDAY);
    expect(open).toMatchObject([{ key: "today", rows: [alsoPlain, plain, early, late].map((task) => ({ task })) }]);
  });

  it("narrows by due group and by 노트, done ones included", () => {
    const late = t("todo", 1, { dueDate: "2026-12-01", linkedNoteId: "n1" });
    const doneLate = t("done", 2, { dueDate: "2026-12-02" });
    const free = t("todo", 3);
    const byDue = groupTasks([late, doneLate, free], "all", { due: "overdue" }, MONDAY);
    expect(byDue.open.flatMap((g) => g.rows.map((r) => r.task))).toEqual([late]);
    expect(byDue.closed?.map((r) => r.task)).toEqual([doneLate]);

    const noNote = groupTasks([late, doneLate, free], "all", { note: "none" }, MONDAY);
    expect(noNote.open.flatMap((g) => g.rows.map((r) => r.task))).toEqual([free]);
    expect(noNote.closed?.map((r) => r.task)).toEqual([doneLate]);
  });

  it("shows today's and the overdue under 오늘까지, with a 하위 태스크 that has no 기한 of its own", () => {
    const late = t("todo", 1, { dueDate: "2026-12-01" });
    const now = t("todo", 2, { dueDate: MONDAY });
    const under = t("todo", 3, { parentId: 2, projectId: "p1" });
    const next = t("todo", 4, { dueDate: "2026-12-15" });
    const { open } = groupTasks([late, now, under, next, t("todo", 5)], "all", { due: "byToday" }, MONDAY);
    expect(open.map((g) => [g.key, g.rows.map((r) => r.task)])).toEqual([
      ["overdue", [late]],
      ["today", [now, under]],
    ]);
  });

  it("hides closed 태스크 in an open status's segment, and open ones in 완료", () => {
    const tasks = [t("todo", 1), t("in_progress", 2), t("done", 3)];
    expect(groupTasks(tasks, "in_progress", {}, MONDAY)).toEqual({
      open: [{ key: "none", label: "날짜 없음", rows: [{ task: tasks[1], depth: 0 }] }],
      closed: null,
    });
    expect(groupTasks(tasks, "done", {}, MONDAY)).toEqual({ open: [], closed: [{ task: tasks[2], depth: 0 }] });
  });

  /** Each group's rows, "> " for each step in. */
  const drawn = (tasks: ReturnType<typeof t>[], segment: Parameters<typeof groupTasks>[1] = "all", filters = {}) => {
    const line = (row: { task: { _id: string }; depth: number }) => "> ".repeat(row.depth) + row.task._id;
    const { open, closed } = groupTasks(tasks, segment, filters, MONDAY);
    return { ...Object.fromEntries(open.map((g) => [g.key, g.rows.map(line)])), closed: (closed ?? []).map(line) };
  };

  it("sets the 하위 태스크 of a 티켓 under it, with a 번호 or not, and counts them", () => {
    const tasks = [
      t("in_progress", 1, { projectId: "p1" }),
      t("todo", 2),
      t("todo", 3, { parentId: 1, followedProjectId: "p1" }),
      t("todo", 4, { parentId: 3, followedProjectId: "p1" }),
      t("todo", 5, { parentId: 1, projectId: "p1" }),
      t("done", 6, { parentId: 1, followedProjectId: "p1" }),
    ];
    expect(drawn(tasks)).toEqual({ none: ["t1", "> t3", "> > t4", "> t5", "t2"], closed: ["t6"] });
    expect(countTasks(tasks)).toEqual({ total: 6, remaining: 5 });
  });

  it("puts a 하위 태스크 with no 기한 in its 상위's due group, and one with a 기한 in its own", () => {
    const tasks = [
      t("todo", 1, { projectId: "p1", dueDate: MONDAY }),
      t("todo", 2, { parentId: 1, followedProjectId: "p1" }),
      t("todo", 3, { parentId: 1, followedProjectId: "p1", dueDate: "2026-12-16" }),
    ];
    expect(drawn(tasks)).toEqual({ today: ["t1", "> t2"], week: ["t3"], closed: [] });

    const under = (due: "today" | "none") =>
      groupTasks(tasks, "all", { due }, MONDAY).open.flatMap((g) => g.rows.map(({ task }) => task._id));
    expect(under("today")).toEqual(["t1", "t2"]);
    expect(under("none")).toEqual([]);
  });

  it("gives a 하위 태스크 of a 티켓 its own row where the 티켓 is not in view, under the 티켓's 프로젝트", () => {
    const tasks = [
      t("in_review", 1, { projectId: "p1" }),
      t("todo", 2, { parentId: 1, followedProjectId: "p1" }),
      t("todo", 3),
    ];
    expect(drawn(tasks, "todo")).toEqual({ none: ["t2", "t3"], closed: [] });
    expect(drawn(tasks, "all", { project: "p1" })).toEqual({ none: ["t1", "> t2"], closed: [] });
    expect(drawn(tasks, "all", { project: "none" })).toEqual({ none: ["t3"], closed: [] });
  });

  it("folds a 하위 태스크 in no 프로젝트 under an open 상위, and gives an open one its row once the 상위 closes", () => {
    const tasks = [
      t("todo", 1),
      t("done", 2),
      t("todo", 3, { parentId: 1 }),
      t("done", 4, { parentId: 3 }),
      t("todo", 5, { parentId: 2 }),
      t("canceled", 6, { parentId: 2 }),
    ];
    expect(drawn(tasks)).toEqual({ none: ["t1", "t5"], closed: ["t2"] });
    expect(countTasks(tasks)).toEqual({ total: 3, remaining: 2 });
  });

  it("gives one in no 프로젝트 a row all the same when it has a 기한, a 노트 or a 번호 of its own", () => {
    const tasks = [
      t("todo", 1, { linkedNoteId: "n1" }),
      t("todo", 2, { parentId: 1, linkedNoteId: "n1" }),
      t("todo", 3, { parentId: 1, linkedNoteId: "n2" }),
      t("todo", 4, { parentId: 1, projectId: "p1" }),
      t("todo", 5, { parentId: 1, dueDate: MONDAY }),
    ];
    expect(drawn(tasks)).toEqual({ today: ["t5"], none: ["t1", "> t3", "> t4"], closed: [] });
    expect(countTasks(tasks)).toEqual({ total: 4, remaining: 4 });
  });

  it("narrows a 프로젝트's rows by status, 종류 and 선행 작업, a 하위 태스크 under its 상위", () => {
    const row = (task: ReturnType<typeof t>, blocked = false) => ({ task, blocked });
    const at = (r: ReturnType<typeof row>, depth = 0) => ({ ...r, depth });
    const rows = [
      row(t("todo", 9, { kind: "bug" }), true),
      row(t("done", 2)),
      row(t("todo", 1, { kind: "docs" })),
      row(t("todo", 3)),
      row(t("todo", 4, { parentId: 9 })),
    ];
    expect(projectRows(rows, "all", {})).toEqual({
      open: [at(rows[0]), at(rows[4], 1), at(rows[2]), at(rows[3])],
      closed: [at(rows[1])],
    });
    expect(projectRows(rows, "todo", { kind: "bug" })).toEqual({ open: [at(rows[0])], closed: [] });
    expect(projectRows(rows, "all", { blockers: "blocked" })).toEqual({ open: [at(rows[0])], closed: [] });
    expect(projectRows(rows, "all", { blockers: "ready" })).toEqual({
      open: [at(rows[2]), at(rows[3]), at(rows[4])],
      closed: [],
    });
    expect(projectRows(rows, "all", { blockers: "ready", kind: "docs" })).toEqual({ open: [at(rows[2])], closed: [] });
    expect(projectRows(rows, "done", {})).toEqual({ open: [], closed: [at(rows[1])] });
  });

  it("narrows to 막힘 of any open status, or to 할 일 with no open 선행 작업", () => {
    const tasks = [
      t("in_progress", 1),
      t("done", 2),
      t("todo", 3, { blockedBy: [1] }),
      t("todo", 4, { blockedBy: [2] }),
      t("todo", 5),
      t("draft", 6),
      t("draft", 7, { blockedBy: [1] }),
      t("in_review", 8),
      t("done", 9, { blockedBy: [1] }),
    ];
    expect(drawn(tasks, "all", { blockers: "blocked" })).toEqual({ none: ["t3", "t7"], closed: [] });
    expect(drawn(tasks, "all", { blockers: "ready" })).toEqual({ none: ["t4", "t5"], closed: [] });
  });

  it("narrows by 선행 작업 together with the segment and the other filters, which do not hide what blocks", () => {
    const tasks = [
      t("in_progress", 1),
      t("todo", 2, { blockedBy: [1], dueDate: MONDAY, linkedNoteId: "n1", projectId: "p1", kind: "bug" }),
      t("draft", 3, { blockedBy: [1] }),
      t("todo", 4, { dueDate: MONDAY, linkedNoteId: "n1", projectId: "p1", kind: "bug" }),
      t("todo", 5),
    ];
    expect(drawn(tasks, "todo", { blockers: "blocked" })).toEqual({ today: ["t2"], closed: [] });
    expect(drawn(tasks, "in_progress", { blockers: "ready" })).toEqual({ closed: [] });
    for (const other of [{ due: "today" }, { note: "n1" }, { project: "p1" }, { kind: "bug" }]) {
      expect(drawn(tasks, "all", { blockers: "blocked", ...other })).toEqual({ today: ["t2"], closed: [] });
      expect(drawn(tasks, "all", { blockers: "ready", ...other })).toEqual({ today: ["t4"], closed: [] });
    }
  });

  it("sets a 하위 태스크 under its 상위 when both are 시작 가능, and on its own when only it is", () => {
    const tasks = [
      t("todo", 1, { projectId: "p1" }),
      t("todo", 2, { parentId: 1, followedProjectId: "p1" }),
      t("in_progress", 3, { projectId: "p1" }),
      t("todo", 4, { parentId: 3, followedProjectId: "p1" }),
    ];
    expect(drawn(tasks, "all", { blockers: "ready" })).toEqual({ none: ["t1", "> t2", "t4"], closed: [] });
  });

  it("closes 완료 and 안 하기로 함 together under 전체, and gives each status its own segment", () => {
    const tasks = [t("draft", 1), t("in_review", 2), t("done", 3), t("canceled", 4)];
    expect(groupTasks(tasks, "all", {}, MONDAY).closed?.map((r) => r.task)).toEqual([tasks[2], tasks[3]]);
    expect(groupTasks(tasks, "done", {}, MONDAY).closed?.map((r) => r.task)).toEqual([tasks[2]]);
    expect(groupTasks(tasks, "canceled", {}, MONDAY).closed?.map((r) => r.task)).toEqual([tasks[3]]);
    expect(groupTasks(tasks, "draft", {}, MONDAY).open.flatMap((g) => g.rows.map((r) => r.task))).toEqual([tasks[0]]);
    expect(groupTasks(tasks, "in_review", {}, MONDAY).open.flatMap((g) => g.rows.map((r) => r.task))).toEqual([tasks[1]]);
  });

  it("narrows by 프로젝트 and by 종류, or to those with none", () => {
    const zk = t("todo", 1, { projectId: "p1", kind: "bug" });
    const other = t("todo", 2, { projectId: "p2", kind: "docs" });
    const loose = t("todo", 3);
    const rows = (filters: Parameters<typeof groupTasks>[2]) =>
      groupTasks([zk, other, loose], "all", filters, MONDAY).open.flatMap((g) => g.rows.map((r) => r.task));
    expect(rows({ project: "p1" as Id<"projects"> })).toEqual([zk]);
    expect(rows({ project: "none" })).toEqual([loose]);
    expect(rows({ kind: "docs" })).toEqual([other]);
    expect(rows({ kind: "none" })).toEqual([loose]);
  });

  it("gives a 하위 태스크 its own row when its 상위 is filtered out", () => {
    const parent = t("done", 1);
    const child = t("todo", 2, { parentId: 1, kind: "bug" });
    expect(groupTasks([parent, child], "todo", {}, MONDAY).open.flatMap((g) => g.rows.map((r) => r.task))).toEqual([child]);
    expect(
      groupTasks([parent, child], "all", { kind: "bug" }, MONDAY).open.flatMap((g) => g.rows.map((r) => r.task)),
    ).toEqual([child]);
  });
});

describe("cutShort", () => {
  const many = (count: number, status: Status) => Array.from({ length: count }, () => ({ status }));

  it("counts open 태스크 together, and each closed status by itself", () => {
    expect(
      cutShort([...many(OPEN_TASK_LIMIT - 1, "todo"), ...many(LIST_LIMIT - 1, "done"), ...many(LIST_LIMIT - 1, "canceled")]),
    ).toEqual({
      open: false,
      closed: false,
    });
    expect(cutShort([...many(OPEN_TASK_LIMIT - 1, "todo"), ...many(1, "draft")])).toEqual({ open: true, closed: false });
    expect(cutShort(many(LIST_LIMIT, "canceled"))).toEqual({ open: false, closed: true });
  });
});

describe("segmentsFor", () => {
  const labels = (statuses: Status[], chosen: Parameters<typeof segmentsFor>[1] = "all") =>
    segmentsFor(
      statuses.map((status) => ({ status })),
      chosen,
    ).map((s) => s.label);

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

  it("is 막힘 while a 선행 작업 is open, not once that is closed or out of the list, nor when closed itself", () => {
    const { blocked } = relationsOf([
      r(1, "in_review"),
      r(2, "canceled"),
      r(3, "todo", { blockedBy: [1] }),
      r(4, "todo", { blockedBy: [2] }),
      r(5, "todo", { blockedBy: [9] }),
      r(6, "todo", { blockedBy: [2, 1] }),
      r(7, "done", { blockedBy: [1] }),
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

describe("the 선행 작업 of the rows of a 프로젝트", () => {
  const id = (n: number) => `t${n}` as Id<"tasks">;
  const made = (n: number, status: Status, ...blockedBy: number[]) =>
    ({ _id: id(n), status, blockedBy: blockedBy.map(id), updatedAt: n }) as Doc<"tasks">;
  const blockedOf = (
    counted: boolean,
    rows: Doc<"tasks">[],
    elsewhere: Record<number, Status | "gone"> = {},
    hasAllOpen = true,
  ) =>
    withBlocked(
      rows.map((task) => ({ task, blocked: counted })),
      {
        find: (of) => {
          const status = elsewhere[Number(of.slice(1))];
          return status === undefined || status === "gone" ? status : { title: "", status, task: null };
        },
        hasAllOpen,
      },
    ).map(({ blocked }) => blocked);

  it("block by how they are shown, not by what the server counted", () => {
    expect(blockedOf(true, [made(1, "done"), made(2, "todo", 1)])).toEqual([false, false]);
    expect(blockedOf(false, [made(1, "todo"), made(2, "todo", 1)])).toEqual([false, true]);
    // The row is what the 사용자 sees and edits.
    expect(blockedOf(true, [made(1, "done"), made(2, "todo", 1)], { 1: "todo" })).toEqual([false, false]);
  });

  it("block from elsewhere too, unless closed or gone", () => {
    const rows = [made(1, "done"), made(2, "todo", 1, 9)];
    expect(blockedOf(false, rows, { 9: "todo" })).toEqual([false, true]);
    expect(blockedOf(true, rows, { 9: "done" })).toEqual([false, false]);
    expect(blockedOf(true, rows, { 9: "gone" })).toEqual([false, false]);
    expect(blockedOf(true, rows)).toEqual([false, false]);
  });

  it("leave the server's count while one may be open unknown to this device", () => {
    const rows = [made(2, "todo", 9), made(3, "done", 9)];
    expect(blockedOf(true, rows, {}, false)).toEqual([true, false]);
    expect(blockedOf(false, rows, {}, false)).toEqual([false, false]);
    expect(blockedOf(false, [made(2, "todo", 8, 9)], { 8: "todo" }, false)).toEqual([true]);
  });

  it("are those the list knows of for rows this device kept, and so is when they changed", () => {
    const kept = [{ task: made(1, "todo") }, { task: made(2, "todo", 1) }];
    const list = [{ ...made(1, "done", 2), updatedAt: 9 }];
    expect(withLatestBlockers(kept, list)).toEqual([{ task: { ...made(1, "todo", 2), updatedAt: 9 } }, kept[1]]);
    expect(withLatestBlockers(kept, undefined)).toEqual(kept);
  });
});

describe("newTask", () => {
  const note = "n1" as Id<"notes">;

  it("takes the segment's status, 할 일 for 전체", () => {
    expect(newTask("all", {}, MONDAY)).toEqual({ task: { status: "todo" }, filters: {} });
    expect(newTask("in_progress", {}, MONDAY).task).toEqual({ status: "in_progress" });
    expect(newTask("done", {}, MONDAY).task).toEqual({ status: "done" });
  });

  it("is due today under the 오늘 and 오늘까지 filters and undated under 날짜 없음, keeping the filter", () => {
    for (const due of ["today", "byToday"] as const) {
      expect(newTask("all", { due }, MONDAY)).toEqual({ task: { status: "todo", dueDate: MONDAY }, filters: { due } });
    }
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

  it("is due on a day of its own whatever the filter, which stays only if it has that day", () => {
    const made = (due?: Parameters<typeof newTask>[1]["due"]) => newTask("todo", { due }, MONDAY, { dueDate: "2026-12-15" });
    const task = { status: "todo", dueDate: "2026-12-15" };
    expect(made()).toEqual({ task, filters: {} });
    expect(made("week")).toEqual({ task, filters: { due: "week" } });
    for (const due of ["today", "byToday", "later", "none"] as const) {
      expect(made(due)).toEqual({ task, filters: {} });
    }
  });

  it("lets go of 막힘, and keeps 시작 가능 only when it is made 할 일", () => {
    expect(newTask("all", { blockers: "blocked", kind: "bug" }, MONDAY).filters).toEqual({ kind: "bug" });
    expect(newTask("all", { blockers: "ready" }, MONDAY).filters).toEqual({ blockers: "ready" });
    expect(newTask("todo", { blockers: "ready" }, MONDAY).filters).toEqual({ blockers: "ready" });
    expect(newTask("in_progress", { blockers: "ready" }, MONDAY).filters).toEqual({});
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

describe("openByProject", () => {
  it("counts open 태스크 by 프로젝트, with those that follow it and without those in none", () => {
    const [home, pay] = ["p-home", "p-pay"] as Id<"projects">[];
    const counts = openByProject([
      { status: "draft", projectId: home },
      { status: "in_review", projectId: home },
      { status: "todo", followedProjectId: home },
      { status: "done", projectId: home },
      { status: "canceled", projectId: pay },
      { status: "todo" },
    ]);
    expect([...counts]).toEqual([[home, 3]]);
  });
});

describe("boardColumns", () => {
  const row = (id: string, status: Status, updatedAt: number, more: { closedAt?: number; kind?: "bug" } = {}) => ({
    task: { _id: id as Id<"tasks">, status, sortOrder: 0, updatedAt, ...more },
    blocked: false,
  });
  const drawnOn = (...args: Parameters<typeof boardColumns>) =>
    boardColumns(...args).map(({ status, rows: cards }) => [status, ...cards.map(({ task }) => task._id)]);
  const rows = [
    row("a", "todo", 1),
    row("b", "todo", 3, { kind: "bug" }),
    // Closed long ago and renamed since.
    row("c", "done", 9, { closedAt: 2 }),
    row("d", "done", 4, { closedAt: 4 }),
    // Closed here just now, or before `closedAt` was kept.
    row("e", "done", 5),
    row("f", "canceled", 8, { closedAt: 8 }),
  ];

  it("has a column for each status but 안 하기로 함, the latest changed or closed first", () => {
    expect(drawnOn(rows, "all", {})).toEqual([
      ["draft"],
      ["todo", "b", "a"],
      ["in_progress"],
      ["in_review"],
      ["done", "e", "d", "c"],
    ]);
  });

  it("has the one column of a chosen status, and only what the filters let through", () => {
    expect(drawnOn(rows, "canceled", {})).toEqual([["canceled", "f"]]);
    expect(drawnOn(rows, "todo", { kind: "bug" })).toEqual([["todo", "b"]]);
  });
});
