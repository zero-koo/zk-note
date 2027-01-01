import { describe, expect, it } from "vitest";
import type { Id } from "../../../../convex/_generated/dataModel.js";
import type { TaskChange } from "../../../../convex/taskChange.ts";
import type { NewTask } from "../edits.ts";
import { newLocalId } from "../names.ts";
import { overlayOf, type Unsent, withDaysInTrash } from "../overlay.ts";

const NOTHING: Unsent = {
  ...{ titles: new Map(), taskChanges: [], arriving: [], names: new Map() },
  ...{ made: new Map(), moves: new Map(), noteProjects: new Map(), trashes: new Map() },
  ...{ habits: new Map(), habitChecks: new Map() },
};
/** With no `value`, what is asked for is made here, and the server was not asked. */
const laid = (unsent: Partial<Unsent>, query: string, value: unknown, args = {}) =>
  overlayOf({ ...NOTHING, ...unsent }).shown(query, value, args, value === undefined);

describe("an unsent title of a 노트", () => {
  const show = (query: string, value: unknown, args = {}) =>
    laid({ titles: new Map([["n1", "새 제목"]]) }, query, value, { query: "", noteIds: ["n1"], ...args });

  it("is shown wherever titles are", () => {
    const notes = [
      { _id: "n1", title: "옛 제목" },
      { _id: "n2", title: "다른 노트" },
    ];
    const shown = [
      { _id: "n1", title: "새 제목" },
      { _id: "n2", title: "다른 노트" },
    ];
    expect(show("tree:get", { folders: [], notes })).toEqual({ folders: [], notes: shown });
    expect(show("search:palette", { tasks: [], notes })).toEqual({ tasks: [], notes: shown });
    expect(show("notes:searchTitles", notes)).toEqual(shown);
    expect(show("notes:trashed", notes)).toEqual(shown);
    expect(show("tags:list", { notes, cut: false })).toEqual({ notes: shown, cut: false });
    expect(show("notes:linkTargets", [{ noteId: "n1", title: "옛 제목" }])).toEqual([{ noteId: "n1", title: "새 제목" }]);
    expect(show("notes:backlinks", { links: [{ noteId: "n1", title: "옛 제목" }] })).toEqual({
      links: [{ noteId: "n1", title: "새 제목" }],
    });
  });

  it("leaves a deleted 노트 deleted, and the server's own word on a title alone", () => {
    const gone = [{ noteId: "n1", title: null }];
    expect(show("notes:linkTargets", gone)).toEqual(gone);
    const note = { _id: "n1", title: "옛 제목" };
    expect(show("notes:get", note)).toBe(note);
  });
});

describe("an unsent 프로젝트 of a 노트", () => {
  const put = (noteId: string, to: string | null, title = "계획") =>
    [noteId, { noteId, title, from: null, to: to && { id: to, name: to }, updatedAt: 5 } as never] as const;
  const unsent = { noteProjects: new Map([put("n1", "p1"), put("n2", null)]) };
  const note = (_id: string, projectId?: string) => ({ _id, title: _id, projectId });

  it("is shown wherever the 노트 is", () => {
    const notes = [note("n1"), note("n2", "p1"), note("n3", "p1")];
    const shown = [note("n1", "p1"), note("n2"), note("n3", "p1")];
    expect(laid(unsent, "tree:get", { folders: [], notes })).toEqual({ folders: [], notes: shown });
    expect(laid(unsent, "notes:trashed", notes)).toEqual(shown);
    expect(laid(unsent, "notes:get", notes[0])).toEqual(shown[0]);
  });

  it("puts it in the list of its 프로젝트 and takes it out of the one before, by the latest edit", () => {
    const listed = (_id: string, updatedAt: number) => ({ _id, title: _id, updatedAt });
    const show = (more: Partial<Unsent>, projectId = "p1") =>
      laid(
        { ...unsent, ...more },
        "noteProjects:list",
        { notes: [listed("n3", 9), listed("n2", 3)], cut: false },
        { projectId },
      );
    expect(show({})).toEqual({ notes: [listed("n3", 9), { _id: "n1", title: "계획", updatedAt: 5 }], cut: false });
    const made = new Map([
      ["local-1", { kind: "newNote", noteId: "local-1", title: "새 노트", folderId: null, at: 7 } as never],
    ]);
    const noteProjects = new Map([put("local-1", "p1")]);
    expect(show({ made, noteProjects })).toMatchObject({ notes: [{ _id: "n3" }, { title: "새 노트" }, { _id: "n2" }] });
    expect(show({ trashes: new Map([["n1", { to: true } as never]]) })).toEqual({ notes: [listed("n3", 9)], cut: false });
  });
});

describe("the 즐겨찾기", () => {
  const note = { kind: "note", id: "n1", title: "계획", isDailyNote: false, isHidden: false };
  const project = { kind: "project", id: "p1", name: "이사", isHidden: false };
  const trashed = (to: boolean) => ({ trashes: new Map([["n1", { to } as never]]) });

  it("show a 노트 by its unsent title, and without one on its way to the 휴지통", () => {
    const show = (unsent: Partial<Unsent>, value = note) => laid(unsent, "favorites:list", [value, project]);
    expect(show({ titles: new Map([["n1", "새 계획"]]) })).toEqual([{ ...note, title: "새 계획" }, project]);
    expect(show(trashed(true))).toEqual([{ ...note, isHidden: true }, project]);
    expect(show(trashed(false), { ...note, isHidden: true })).toEqual([note, project]);
  });
});

describe("an unsent change of a 태스크", () => {
  const seen = { title: "장보기", status: "todo", isInTrash: false } as const;
  const show = (query: string, value: unknown, changes: TaskChange[], args = {}) =>
    laid(
      { taskChanges: changes.map((change) => ({ kind: "task", taskId: "t1" as Id<"tasks">, seen, change })) },
      query,
      value,
      { query: "", ...args },
    );
  const task = (more = {}) => ({ _id: "t1", title: "장보기", status: "todo", ...more });
  const other = { _id: "t2", title: "빨래", status: "todo" };
  const DONE: TaskChange = { kind: "status", from: "todo", to: "done" };

  it("shows a 태스크 closed as a 중복 again as one, before and after the server has the status", () => {
    const change: TaskChange = { kind: "status", from: "todo", to: "canceled" };
    const edit = { kind: "task", taskId: "t1" as Id<"tasks">, seen, change, duplicate: { of: "t2" as Id<"tasks"> } } as const;
    const duplicate = task({ status: "canceled", closedReason: "duplicate", duplicateOf: "t2" });
    for (const served of [task(), task({ status: "canceled", closedReason: "not_planned" })]) {
      expect(laid({ taskChanges: [edit] }, "tasks:list", [served], { query: "" })).toEqual([duplicate]);
    }
  });

  it("is shown wherever the 태스크 is", () => {
    const done = task({ status: "done" });
    expect(show("tasks:list", [task(), other], [DONE])).toEqual([done, other]);
    expect(show("tasks:forNote", [other, task()], [DONE])).toEqual([other, done]);
    expect(show("tasks:trashed", [task()], [DONE])).toEqual([done]);
    expect(
      show(
        "tasks:lookup",
        [
          { taskId: "t1", task: task() },
          { taskId: "x", task: null },
        ],
        [DONE],
      ),
    ).toEqual([
      { taskId: "t1", task: done },
      { taskId: "x", task: null },
    ]);
    expect(show("search:palette", { notes: [], tasks: [task({ dueDate: null })] }, [DONE])).toEqual({
      notes: [],
      tasks: [{ ...done, dueDate: null, dueTime: null }],
    });
    expect(show("projects:get", { rows: [{ task: task(), blocked: false }] }, [DONE])).toEqual({
      rows: [{ task: done, blocked: false }],
    });
    const page = { task: other, parent: task(), duplicateOf: null, blockers: [task()], children: [task()] };
    expect(show("tasks:get", page, [DONE])).toEqual({
      ...{ task: other, parent: done, duplicateOf: null, blockers: [done], children: [done] },
    });
  });

  it("counts as the latest change of the 태스크 in its 프로젝트, where an app noted when it was made", () => {
    const page = {
      project: { _id: "p1" },
      rows: [{ task: { ...task(), updatedAt: 5 } }, { task: { ...other, updatedAt: 7 } }],
    };
    const shownWith = (...times: (number | undefined)[]) => {
      const taskChanges = times.map((at) => ({ kind: "task", taskId: "t1" as Id<"tasks">, seen, change: DONE, at }) as const);
      const { rows } = laid({ taskChanges }, "projects:get", page) as typeof page;
      return rows.map((row) => row.task.updatedAt);
    };
    expect(shownWith(9)).toEqual([9, 7]);
    // One waiting is replaced in its place, so the last in line need not be the latest.
    expect(shownWith(9, 8)).toEqual([9, 7]);
    expect(shownWith(undefined)).toEqual([5, 7]);
    // Its 선행 작업 were changed after.
    expect(shownWith(4)).toEqual([5, 7]);

    const id = `${LOCAL}5` as Id<"tasks">;
    const made = {
      kind: "newTask",
      taskId: id,
      at: 6,
      task: { title: "양말", project: { id: "p1" as Id<"projects">, name: "여행" } },
    } as const;
    const change = { kind: "task", taskId: id, seen, change: DONE, at: 8 } as const;
    const both = laid({ made: new Map([[id, made]]), taskChanges: [change] }, "projects:get", page) as typeof page;
    expect(both.rows.map((row) => row.task.updatedAt)).toEqual([5, 7, 8]);
  });

  it("changes each value, in the order they were made", () => {
    const criteria = [{ id: "c1", text: "우유", done: false }];
    const shown = show(
      "tasks:list",
      [task({ criteria, closedAt: 5 })],
      [
        { kind: "title", from: "장보기", to: "마트" },
        { kind: "dueDate", from: null, to: "2026-12-24" },
        { kind: "criterion", id: "c2", from: null, to: { text: "빵", done: false } },
        { kind: "criterionMove", id: "c2", beforeId: "c1" },
        { kind: "criterion", id: "c1", from: { text: "우유", done: false }, to: null },
        DONE,
      ],
    );
    // When it was closed is the server's to say.
    expect(shown).toEqual([
      task({ title: "마트", status: "done", dueDate: "2026-12-24", criteria: [{ id: "c2", text: "빵", done: false }] }),
    ]);
  });

  it("takes the 태스크 out of a list it no longer belongs in", () => {
    expect(show("tasks:list", [task(), other], [DONE], { status: "todo" })).toEqual([other]);
  });

  it("keeps the 시각 on another day, shows a new one, and drops it with the 기한", () => {
    const timed = task({ dueDate: "2026-12-24", dueTime: "15:00" });
    const dueWith = (change: Omit<Extract<TaskChange, { kind: "dueDate" }>, "kind">, served = timed) => {
      const [{ dueDate, dueTime }] = show("tasks:list", [served], [{ kind: "dueDate", ...change }]) as Record<
        string,
        unknown
      >[];
      return [dueDate, dueTime];
    };
    const [from, to] = ["2026-12-24", "2026-12-25"];
    expect(dueWith({ from, to })).toEqual([to, "15:00"]);
    expect(dueWith({ from, to: from, time: { from: "15:00", to: "16:30" } })).toEqual([from, "16:30"]);
    expect(dueWith({ from, to: null, time: { from: "15:00", to: null } })).toEqual([undefined, undefined]);
    // Moved elsewhere since: the 시각 alone was changed here.
    const moved = task({ dueDate: "2026-12-31", dueTime: "15:00" });
    expect(dueWith({ from, to: from, time: { from: "15:00", to: "16:30" } }, moved)).toEqual(["2026-12-31", "16:30"]);
  });

  it("takes its 시각 along to a day of the 캘린더 the server did not have it on, but goes nowhere for a 시각 alone", () => {
    const range = { from: "2026-12-01", to: "2026-12-31" };
    const nothing = { dailyNotes: [], tasks: [] };
    const time = { from: "15:00", to: "15:00" };
    const moved: TaskChange = { kind: "dueDate", from: "2027-02-01", to: "2026-12-24", time };
    expect(show("calendar:range", nothing, [moved], range)).toMatchObject({
      tasks: [{ _id: "t1", dueDate: "2026-12-24", dueTime: "15:00" }],
    });
    const later: TaskChange = { ...moved, from: "2026-12-24", time: { from: "15:00", to: "16:00" } };
    expect(show("calendar:range", nothing, [later], range)).toEqual(nothing);
  });

  it("moves it to its new day in the 캘린더, into the range and out of it", () => {
    const range = { from: "2026-12-01", to: "2026-12-31" };
    const month = (tasks: object[]) => ({ dailyNotes: [], tasks });
    const due = (from: string | null, to: string | null): TaskChange => ({ kind: "dueDate", from, to });
    const on = (dueDate: string) => task({ dueDate });
    expect(show("calendar:range", month([on("2026-12-03")]), [due("2026-12-03", "2026-12-24")], range)).toEqual(
      month([on("2026-12-24")]),
    );
    expect(show("calendar:range", month([]), [due(null, "2026-12-24"), DONE], range)).toEqual(
      month([{ ...on("2026-12-24"), status: "done" }]),
    );
    for (const to of [null, "2027-01-01"]) {
      expect(show("calendar:range", month([on("2026-12-03")]), [due("2026-12-03", to)], range)).toEqual(month([]));
    }
  });

  it("of one in the 휴지통 puts it in no 캘린더", () => {
    const range = { from: "2026-12-01", to: "2026-12-31" };
    const edit = {
      ...({ kind: "task", taskId: "t1" as Id<"tasks">, seen: { ...seen, isInTrash: true } } as const),
      change: { kind: "dueDate", from: null, to: "2026-12-24" } as const,
    };
    const month = { dailyNotes: [], tasks: [] };
    expect(laid({ taskChanges: [edit] }, "calendar:range", month, range)).toEqual(month);
  });

  it("of an app that only knew closed or not leaves a status that says the same", () => {
    const canceled = [task({ status: "canceled" })];
    expect(show("tasks:list", canceled, [{ kind: "status", from: null, to: "done" }])).toEqual(canceled);
  });
});

const LOCAL = "local-00000000-0000-4000-8000-00000000000";
const AT = Date.UTC(2026, 11, 24);
const FOLDER = "f1" as Id<"folders">;

describe("what the server has not made yet", () => {
  const noteId = `${LOCAL}1` as Id<"notes">;
  const dayId = `${LOCAL}2` as Id<"notes">;
  const parentId = `${LOCAL}3` as Id<"tasks">;
  const childId = `${LOCAL}4` as Id<"tasks">;
  const project = { id: "p1" as Id<"projects">, name: "여행" };
  const parent: NewTask = {
    ...({ kind: "newTask", taskId: parentId, at: AT } as const),
    task: { title: "짐 싸기", project, linkedNoteId: noteId, dueDate: "2026-12-25" },
  };
  const child: NewTask = {
    ...({ kind: "newTask", taskId: childId, at: AT + 1 } as const),
    task: { title: "양말", parent: { id: parentId, title: "짐", status: "todo" } },
  };
  const made: Unsent["made"] = new Map([
    [noteId, { kind: "newNote", noteId, title: "제목 없음", folderId: FOLDER, at: AT }],
    [dayId, { kind: "newDay", noteId: dayId, date: "2026-12-24", at: AT }],
    [parentId, parent],
    [childId, child],
  ] as unknown as [string, never][]);
  const titles = new Map([[noteId as string, "여행 준비"]]);
  const show = <Answer = unknown>(query: string, value: unknown, args = {}) =>
    laid({ made, titles }, query, value, args) as Answer;

  it("is in every list it belongs in", () => {
    expect(show<{ notes: unknown[] }>("tree:get", { folders: [], notes: [] }).notes).toEqual([
      { _id: noteId, title: "여행 준비", folderId: "f1" },
    ]);
    const days = [
      { _id: "n9", date: "2026-12-25" },
      { _id: "n8", date: "2026-12-01" },
    ];
    expect(show<{ date: string }[]>("dailyNotes:list", days).map(({ date }) => date)).toEqual([
      "2026-12-25",
      "2026-12-24",
      "2026-12-01",
    ]);
    expect(
      show<{ _id: string; followedProjectId?: string }[]>("tasks:list", []).map((task) => [task._id, task.followedProjectId]),
    ).toEqual([
      [childId, "p1"],
      [parentId, undefined],
    ]);
    expect(show("tasks:list", [], { dueDate: "2026-12-25" })).toHaveLength(1);
    const board = show<{ rows: { task: { _id: string } }[] }>("projects:get", { project: { _id: "p1" }, rows: [] });
    expect(board.rows.map(({ task }) => task._id)).toEqual([parentId, childId]);
    const month = show("calendar:range", { dailyNotes: [], tasks: [] }, { from: "2026-12-01", to: "2026-12-31" });
    expect(month).toEqual({
      dailyNotes: [{ _id: dayId, date: "2026-12-24" }],
      tasks: [{ _id: parentId, title: "짐 싸기", status: "todo", dueDate: "2026-12-25", projectId: "p1" }],
    });
    expect(show("notes:searchTitles", [], { query: "준비" })).toEqual([{ _id: noteId, title: "여행 준비" }]);
    expect(show<{ notes: unknown[] }>("noteGraph:get", { notes: [], cut: false }).notes).toMatchObject([
      { _id: noteId, title: "여행 준비", isDailyNote: false, links: [] },
      { _id: dayId, isDailyNote: true, links: [] },
    ]);
    expect(show<{ tasks: unknown[] }>("search:palette", { notes: [], tasks: [] }, { query: "짐" }).tasks).toMatchObject([
      { _id: parentId },
    ]);
  });

  it("opens, and what points at it finds it", () => {
    expect(show("notes:get", undefined, { noteId })).toMatchObject({ _id: noteId, title: "제목 없음", isDailyNote: false });
    expect(show<{ version: number }>("notes:getBody", undefined, { noteId }).version).toBe(1);
    expect(show("tasks:forNote", undefined, { noteId })).toEqual([{ _id: parentId, title: "짐 싸기", status: "todo" }]);
    expect(show("notes:linkTargets", undefined, { noteIds: [noteId] })).toEqual([{ noteId, title: "여행 준비" }]);
    expect(show("tasks:lookup", [{ taskId: "t1", task: null }], { taskIds: ["t1", childId] })).toMatchObject([
      { taskId: "t1" },
      { taskId: childId, task: { title: "양말", deleted: false } },
    ]);
    const page = show("tasks:get", undefined, { taskId: parentId });
    expect(page).toMatchObject({ project: { _id: "p1", name: "여행" }, children: [{ _id: childId }] });
    expect(show<{ parent: unknown }>("tasks:get", undefined, { taskId: childId }).parent).toMatchObject({
      _id: parentId,
      title: "짐 싸기",
    });
  });

  it("is no 노트 or 태스크 when it is not known here", () => {
    const gone = `${LOCAL}9`;
    expect(show("tasks:get", undefined, { taskId: gone })).toBeNull();
    expect(show("tasks:forNote", undefined, { noteId: gone })).toBeNull();
    expect(show("tasks:lookup", undefined, { taskIds: [gone] })).toEqual([{ taskId: gone, task: null }]);
    expect(() => show("notes:get", undefined, { noteId: gone })).toThrow();
  });

  it("answers to its local id once it has a real one", () => {
    const names = new Map([
      [childId as string, "t7"],
      [noteId as string, "n7"],
    ]);
    const task = { _id: "t7", title: "양말", status: "todo" };
    expect(laid({ names }, "tasks:lookup", [{ taskId: "t7", task }], { taskIds: [childId] })).toEqual([
      { taskId: "t7", task },
      { taskId: childId, task },
    ]);
    expect(laid({ names }, "notes:linkTargets", [{ noteId: "n7", title: "여행" }], { noteIds: [noteId] })).toEqual([
      { noteId: "n7", title: "여행" },
      { noteId, title: "여행" },
    ]);
  });
});

describe("what was moved offline", () => {
  const note = { _id: "n1" as Id<"notes">, title: "회의", isDailyNote: false };
  const day = { _id: "n2" as Id<"notes">, title: "2026-12-24", isDailyNote: true, dailyNoteDate: "2026-12-24" };
  const task = { _id: "t1", title: "장보기", status: "todo", dueDate: "2026-12-24" };
  const trashes = (to: boolean): Partial<Unsent> => ({
    trashes: new Map([
      ["n1", { kind: "noteTrash", noteId: note._id, note, to, at: AT }],
      ["n2", { kind: "noteTrash", noteId: day._id, note: day, to, at: AT }],
      ["t1", { kind: "taskTrash", taskId: "t1", task, to, at: AT }],
    ] as [string, never][]),
  });
  const range = { from: "2026-12-01", to: "2026-12-31" };

  it("is in its new 폴더", () => {
    const to = { id: FOLDER, name: "일" };
    const moves = new Map([["n1", { kind: "move", noteId: note._id, title: "회의", from: null, to } as const]]);
    expect(laid({ moves }, "tree:get", { folders: [], notes: [{ _id: "n1", title: "회의" }] })).toMatchObject({
      notes: [{ folderId: "f1" }],
    });
  });

  it("to the 휴지통 is there and nowhere else", () => {
    const show = <Answer = unknown>(query: string, value: unknown, args = {}) =>
      laid(trashes(true), query, value, args) as Answer;
    expect(show<{ notes: unknown[] }>("tree:get", { folders: [], notes: [note] }).notes).toEqual([]);
    expect(show("dailyNotes:list", [{ _id: "n2", date: "2026-12-24" }])).toEqual([]);
    expect(show<{ notes: unknown[] }>("noteGraph:get", { notes: [note, day], cut: false }).notes).toEqual([]);
    expect(show("tasks:list", [task])).toEqual([]);
    expect(show("calendar:range", { dailyNotes: [{ _id: "n2", date: "2026-12-24" }], tasks: [task] }, range)).toEqual({
      dailyNotes: [],
      tasks: [],
    });
    expect(
      show<{ title: string | null }[]>("notes:linkTargets", [{ noteId: "n1", title: "회의" }], { noteIds: ["n1"] })[0].title,
    ).toBeNull();
    expect(
      show<{ task: { deleted: boolean } }[]>("tasks:lookup", [{ taskId: "t1", task }], { taskIds: ["t1"] })[0].task.deleted,
    ).toBe(true);
    expect(show<{ deletedAt?: number }>("notes:get", note).deletedAt).toBe(AT);
    expect(show<{ _id: string }[]>("notes:trashed", []).map(byId)).toEqual(["n2", "n1"]);
    expect(show("tasks:trashed", [])).toMatchObject([{ _id: "t1", deletedAt: AT, purgeAt: AT + 30 * 86_400_000 }]);
  });

  it("of a day made here is of the day the server has, by whatever id (zk-note#182)", () => {
    const _id = newLocalId<"notes">();
    const own = { ...day, _id };
    const show = (to: boolean, query: string, value: unknown) =>
      laid(
        {
          made: new Map([[_id, { kind: "newDay", noteId: _id, date: "2026-12-24", at: AT } as const]]),
          trashes: new Map([[_id, { kind: "noteTrash", noteId: _id, note: own, to, at: AT } as const]]),
        },
        query,
        value,
      );
    const row = { ...day, deletedAt: 1, purgeAt: 2 };
    expect(show(true, "notes:trashed", [row])).toMatchObject([{ _id: "n2" }]);
    expect(show(false, "notes:trashed", [row])).toEqual([]);
    expect(show(false, "dailyNotes:list", [])).toEqual([{ _id, date: "2026-12-24" }]);
    expect(show(false, "noteGraph:get", { notes: [], cut: false })).toMatchObject({ notes: [{ _id }] });
  });

  it("leaves a day made here out of the lists where the 휴지통 has it, until it is brought back (zk-note#183)", () => {
    const _id = newLocalId<"notes">();
    const made = new Map([[_id, { kind: "newDay", noteId: _id, date: "2026-12-24", at: AT } as const]]);
    const row = { ...day, folderId: undefined, projectId: undefined, deletedAt: 1, purgeAt: 2 };
    const show = (unsent: Partial<Unsent>, query: string, value: unknown, args = {}) =>
      laid(withDaysInTrash({ ...NOTHING, made, ...unsent }, [row]), query, value, args);
    expect(show({}, "dailyNotes:list", [])).toEqual([]);
    expect(show({}, "calendar:range", { dailyNotes: [], tasks: [] }, range)).toMatchObject({ dailyNotes: [] });
    expect(show({}, "notes:get", undefined, { noteId: _id })).toMatchObject({ deletedAt: 1 });
    expect(show({}, "notes:trashed", [row])).toEqual([row]);

    const back = { kind: "noteTrash", noteId: _id, note: { ...day, _id }, to: false, at: AT } as const;
    const restored = { trashes: new Map([[_id, back]]) };
    expect(show(restored, "dailyNotes:list", [])).toEqual([{ _id, date: "2026-12-24" }]);
    expect(show(restored, "notes:get", undefined, { noteId: _id })).not.toHaveProperty("deletedAt");

    // Moved by the id the server has it by.
    expect(laid(withDaysInTrash({ ...NOTHING, made, ...trashes(true) }, []), "dailyNotes:list", [])).toEqual([]);
    expect(show(trashes(false), "notes:get", undefined, { noteId: _id })).not.toHaveProperty("deletedAt");
  });

  it("back from the 휴지통 is where it was", () => {
    const show = <Answer = unknown>(query: string, value: unknown, args = {}) =>
      laid(trashes(false), query, value, args) as Answer;
    expect(
      show(
        "notes:trashed",
        [note, day].map((item) => ({ ...item, deletedAt: 1 })),
      ),
    ).toEqual([]);
    expect(show("tasks:trashed", [{ ...task, deletedAt: 1 }])).toEqual([]);
    expect(show<{ notes: { _id: string }[] }>("tree:get", { folders: [], notes: [] }).notes.map(byId)).toEqual(["n1"]);
    expect(show("dailyNotes:list", [])).toEqual([{ _id: "n2", date: "2026-12-24" }]);
    expect(show<{ notes: { _id: string }[] }>("noteGraph:get", { notes: [], cut: false }).notes.map(byId)).toEqual([
      "n1",
      "n2",
    ]);
    expect(show("tasks:list", [])).toMatchObject([task]);
    expect(show<{ tasks: unknown[] }>("calendar:range", { dailyNotes: [], tasks: [] }, range).tasks).toMatchObject([task]);
    expect(show<{ deletedAt?: number }>("notes:get", { ...note, deletedAt: 1 }).deletedAt).toBeUndefined();
    expect(
      show<{ title: string | null }[]>("notes:linkTargets", [{ noteId: "n1", title: null }], { noteIds: ["n1"] })[0].title,
    ).toBe("회의");
  });

  it("back from the 휴지통 is among the 선행 작업 it was added to, in their order", () => {
    const later = { _id: "t9", title: "나중", status: "todo", deleted: false };
    const page = (blockedBy: string[]) => ({
      ...{ task: { _id: "t5", blockedBy }, parent: null, duplicateOf: null, blockers: [later], children: [] },
    });
    const blockersOf = (blockedBy: string[]) =>
      (laid(trashes(false), "tasks:get", page(blockedBy)) as { blockers: { _id: string }[] }).blockers.map(byId);
    expect(blockersOf(["t1", "t9"])).toEqual(["t1", "t9"]);
    expect(blockersOf(["t9"])).toEqual(["t9"]);
  });
});
const byId = ({ _id }: { _id: string }) => _id;
