import { describe, expect, it } from "vitest";
import type { Id } from "../../../../convex/_generated/dataModel";
import type { TaskChange } from "../../../../convex/taskChange";
import { overlayOf } from "../overlay";

describe("an unsent title of a 노트", () => {
  const overlay = overlayOf({ titles: new Map([["n1", "새 제목"]]), taskChanges: [] });
  const show = (query: string, value: unknown) => overlay(query, value, {});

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

describe("an unsent change of a 태스크", () => {
  const seen = { title: "장보기", status: "todo", isInTrash: false } as const;
  const show = (query: string, value: unknown, changes: TaskChange[], args = {}) =>
    overlayOf({
      titles: new Map(),
      taskChanges: changes.map((change) => ({ kind: "task", taskId: "t1" as Id<"tasks">, seen, change })),
    })(query, value, args);
  const task = (more = {}) => ({ _id: "t1", title: "장보기", status: "todo", ...more });
  const other = { _id: "t2", title: "빨래", status: "todo" };
  const DONE: TaskChange = { kind: "status", from: "todo", to: "done" };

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
      tasks: [{ ...done, dueDate: null }],
    });
    expect(show("projects:get", { rows: [{ task: task(), blocked: false }] }, [DONE])).toEqual({
      rows: [{ task: done, blocked: false }],
    });
    const page = { task: other, parent: task(), duplicateOf: null, blockers: [task()], children: [task()] };
    expect(show("tasks:get", page, [DONE])).toEqual({
      ...{ task: other, parent: done, duplicateOf: null, blockers: [done], children: [done] },
    });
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
    expect(overlayOf({ titles: new Map(), taskChanges: [edit] })("calendar:range", month, range)).toEqual(month);
  });

  it("of an app that only knew closed or not leaves a status that says the same", () => {
    const canceled = [task({ status: "canceled" })];
    expect(show("tasks:list", canceled, [{ kind: "status", from: null, to: "done" }])).toEqual(canceled);
  });
});
