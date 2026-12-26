/** How a 태스크 kept in several answers is shown in each (zk-note#134, zk-note#136, zk-note#137). */
import type { FunctionReturnType } from "convex/server";
import type { Value } from "convex/values";
import { describe, expect, it } from "vitest";
import { memoryCacheStorage } from "~/test-cache-storage.ts";
import { api } from "../../../convex/_generated/api.js";
import type { Doc, Id } from "../../../convex/_generated/dataModel.js";
import { LIST_LIMIT, TRASH_RETENTION_MS } from "../../../convex/limits.ts";
import { cacheKey } from "../cache-key.ts";
import { createDeviceCache } from "../device-cache.ts";
import { newestAnswers } from "../newest-tasks.ts";

type Task = Doc<"tasks">;
type Page = NonNullable<FunctionReturnType<typeof api.tasks.get>>;

const T1 = "t1" as Id<"tasks">;
const T2 = "t2" as Id<"tasks">;
const T3 = "t3" as Id<"tasks">;
const P1 = "p1" as Id<"projects">;
const P2 = "p2" as Id<"projects">;
const HOME = { _id: P1, _creationTime: 1, userId: "u1" as Id<"users">, name: "집", nextNumber: 9 };
const WORK = { ...HOME, _id: P2, name: "일" };

const task = (_id: Id<"tasks">, values: Partial<Task> = {}): Task => ({
  ...{ _id, _creationTime: 1, userId: "u1" as Id<"users">, title: "장보기", status: "todo" },
  ...{ tags: [], sortOrder: 1, updatedAt: 1 },
  ...values,
});
const summary = ({ _id, title, number, status, deletedAt }: Task) => ({
  ...{ _id, title, number, status, deleted: deletedAt !== undefined },
});
const looked = ({ _id, title, status, detail, detailVersion }: Task, deleted = false) => ({
  taskId: _id as string,
  task: { _id, title, status, detail, detailVersion, detailFolded: false, deleted },
});

const LIST = cacheKey(api.tasks.list, {});
const PROJECTS = cacheKey(api.projects.list, {});
const TRASH = cacheKey(api.tasks.trashed, {});
const LOOKUP = cacheKey(api.tasks.lookup, { taskIds: [T1] });
const NOTE = cacheKey(api.tasks.forNote, { noteId: "n1" });
const MARCH = cacheKey(api.calendar.range, { from: "2027-03-01", to: "2027-03-31" });
const APRIL = cacheKey(api.calendar.range, { from: "2027-04-01", to: "2027-04-30" });
const pageOf = (taskId: string) => cacheKey(api.tasks.get, { taskId });
const boardOf = (projectId: string) => cacheKey(api.projects.get, { projectId });

const page = (of: Task, ties: Partial<Page> = {}): Page => ({
  ...{ task: of, project: null, followedProject: null, parent: null, duplicateOf: null, blockers: [], children: [] },
  ...ties,
});
// biome-ignore lint/style/useConsistentTypeDefinitions: a `Value` is never taken for an interface.
type Row = { task: Task; blocked: boolean; progress: { closed: number; total: number } | null };
const row = (of: Task, progress: Row["progress"] = null): Row => ({ task: of, blocked: false, progress });
const board = (project: Doc<"projects">, ...rows: Row[]) => ({ project, rows, cut: false });
const range = (...tasks: object[]) => ({ dailyNotes: [], tasks });
const due = ({ _id, title, status, dueDate }: Task, projectId?: Id<"projects">) => ({
  ...{ _id, title, status, dueDate, projectId },
});

/** Reads a device that got `rows` in that order. */
function keeping(...rows: [key: string, answer: unknown][]) {
  const device = createDeviceCache("alice", memoryCacheStorage());
  for (const [key, answer] of rows) {
    device.put(key, answer as Value);
  }
  return newestAnswers(device);
}

describe("a value of a 태스크", () => {
  it("is that of the newest answer with it, wherever in an answer the 태스크 is", () => {
    const [old, now] = [task(T1, { dueDate: "2027-03-03" }), task(T1, { dueDate: "2027-03-03", title: "새 제목" })];
    const read = keeping(
      [pageOf(T1), page(old)],
      [pageOf(T2), page(task(T2, { parentId: T1 }), { parent: summary(old) })],
      [LOOKUP, [looked(old)]],
      [NOTE, [{ _id: T1, title: old.title, status: old.status }]],
      [boardOf(P1), board(HOME, row({ ...old, projectId: P1 }))],
      [MARCH, range(due(old, P1))],
      [LIST, [{ ...now, projectId: P1 }, task(T2, { parentId: T1 })]],
    );
    expect(read(pageOf(T1))).toMatchObject({ task: { title: "새 제목" } });
    expect(read(pageOf(T2))).toMatchObject({ parent: { title: "새 제목" } });
    expect(read(LOOKUP)).toEqual([looked(now)]);
    expect(read(NOTE)).toEqual([{ _id: T1, title: "새 제목", status: "todo" }]);
    expect(read(boardOf(P1))).toMatchObject({ rows: [{ task: { title: "새 제목" } }] });
    expect(read(MARCH)).toEqual(range(due(now, P1)));
  });

  it("is none where it was taken away since", () => {
    const now = task(T1, { status: "done", closedAt: 5, detail: "새 상세", detailVersion: 2 });
    const read = keeping(
      [pageOf(T1), page(task(T1, { dueDate: "2027-03-03", kind: "bug", detail: "옛 상세", detailVersion: 1 }))],
      [MARCH, range(due(task(T1, { dueDate: "2027-03-03" })))],
      [LIST, [now]],
    );
    expect(read(pageOf(T1))).toEqual(page(now));
    expect(read(MARCH)).toEqual(range());
  });

  it("goes by an answer with a few of them for those, and by the newest whole one for the rest", () => {
    const closed = task(T1, { status: "canceled", closedAt: 5, closedReason: "duplicate", duplicateOf: T2, number: 3 });
    const read = keeping(
      [pageOf(T1), page(task(T1))],
      [LIST, [closed, task(T2)]],
      [LOOKUP, [looked(task(T1, { status: "done" }))]],
    );
    // When and why it was closed is of the status it had then.
    expect(read(pageOf(T1))).toEqual(page(task(T1, { status: "done", number: 3 })));
  });

  it("is not that of an older answer read back since", () => {
    const now = [task(T1, { title: "새 제목" })];
    expect(keeping([pageOf(T1), page(task(T1))], [LIST, now])(LIST)).toEqual(now);
  });
});

describe("a tie of a 태스크", () => {
  it("is the newest on its own page: 프로젝트, 상위, 선행 작업 and 하위", () => {
    const old = task(T1, { projectId: P1, number: 3, parentId: T2, blockedBy: [T2] });
    const now = task(T1, { projectId: P2, number: 8, parentId: T3, blockedBy: [T3], updatedAt: 2 });
    const [above, other] = [task(T2, { parentId: T1 }), task(T3, { title: "이사" })];
    const read = keeping(
      [pageOf(T1), page(old, { project: { _id: P1, name: "집" }, parent: summary(above), blockers: [summary(above)] })],
      [PROJECTS, [HOME, WORK]],
      [LIST, [now, above, other]],
    );
    expect(read(pageOf(T1))).toEqual(
      page(now, {
        project: { _id: P2, name: "일" },
        parent: summary(other),
        blockers: [summary(other)],
        children: [summary(above)],
      }),
    );
  });

  it("puts it on the 보드 of its 프로젝트 alone, with what follows it there", () => {
    const [old, child] = [task(T1, { projectId: P1, number: 3 }), task(T2, { parentId: T1 })];
    const now = task(T1, { projectId: P2, number: 8 });
    const read = keeping(
      [boardOf(P1), board(HOME, row(old, { closed: 0, total: 1 }), row(child))],
      [boardOf(P2), board(WORK)],
      [pageOf(T2), page(child, { parent: summary(old), followedProject: { _id: P1, name: "집" } })],
      [PROJECTS, [HOME, WORK]],
      [LIST, [now, { ...child, followedProjectId: P2 }]],
    );
    expect(read(boardOf(P1))).toEqual(board(HOME));
    expect(read(boardOf(P2))).toEqual(board(WORK, row(now, { closed: 0, total: 1 }), row(child)));
    expect(read(pageOf(T2))).toEqual(page(child, { parent: summary(now), followedProject: { _id: P2, name: "일" } }));
  });

  it("is followed from however far above, and by none in a circle", () => {
    const [top, middle, low] = [task(T1, { projectId: P1 }), task(T2, { parentId: T1 }), task(T3, { parentId: T2 })];
    const kept: [string, unknown] = [boardOf(P1), board(HOME, row(top), row(middle), row(low))];
    const rows = (...later: [string, unknown][]) =>
      (keeping(kept, ...later)(boardOf(P1)) as { rows: Row[] }).rows.map((each) => each.task._id);
    expect(rows([pageOf(T1), page({ ...top, projectId: P2 })])).toEqual([]);
    expect(rows([pageOf(T2), page(task(T2, { parentId: T3 }))])).toEqual([T1]);
    // The one between has moved by itself, and says so nowhere but here.
    const since = page(low, { parent: summary(middle), followedProject: { _id: P2, name: "일" } });
    expect(rows([pageOf(T3), since], [pageOf(T1), page(top)])).toEqual([T1, T2]);
  });

  it("does not bring what follows it to a 보드 that came without that", () => {
    const [top, child] = [task(T1, { projectId: P2, number: 3 }), task(T2, { parentId: T1, status: "done", closedAt: 1 })];
    const full = Array.from({ length: LIST_LIMIT }, (_, i) => task(`c${i}` as typeof T1, { status: "done", closedAt: 9 }));
    const own = page(child, { followedProject: { _id: P2, name: "일" } });
    const read = keeping([pageOf(T2), own], [boardOf(P2), board(WORK, row(top))], [LIST, [top, ...full]]);
    expect(read(boardOf(P2))).toEqual(board(WORK, row(top)));
  });

  it("brings one to a day's list by its 기한, and to a 보드 in the order of its 번호", () => {
    const DAY = cacheKey(api.tasks.list, { dueDate: "2027-04-04" });
    const [first, third] = [task(T1, { projectId: P1, number: 1, dueDate: "2027-04-04" }), task(T3, { parentId: T1 })];
    const second = task(T2, { projectId: P1, number: 2 });
    const read = keeping(
      [DAY, []],
      [boardOf(P1), board(HOME, row(first), row(third))],
      [LIST, [second, first, { ...third, followedProjectId: P1 }]],
    );
    expect(read(DAY)).toEqual([first]);
    expect((read(boardOf(P1)) as { rows: Row[] }).rows.map((each) => each.task._id)).toEqual([T1, T2, T3]);
  });

  it("is not brought back to an answer that came after it had gone", () => {
    const read = keeping([LIST, [task(T1, { projectId: P1, number: 3 })]], [boardOf(P1), board(HOME)]);
    expect(read(boardOf(P1))).toEqual(board(HOME));
  });

  it("counts for its 상위 as it is now", () => {
    const [parent, child] = [task(T1, { projectId: P1, number: 1 }), task(T2, { parentId: T1 })];
    const kept: [string, unknown] = [boardOf(P1), board(HOME, row(parent, { closed: 0, total: 1 }), row(child))];
    const progress = (list: Task[]) => (keeping(kept, [LIST, list])(boardOf(P1)) as { rows: Row[] }).rows[0].progress;
    expect(progress([parent, { ...child, status: "done", closedAt: 5 }])).toEqual({ closed: 1, total: 1 });
    expect(progress([parent, child, task(T3, { parentId: T1 })])).toEqual({ closed: 0, total: 2 });
    expect(progress([parent])).toBeNull();
  });

  it("counts anew without the list, but not where it cannot know of them all", () => {
    const [parent, child] = [task(T1, { projectId: P1, number: 1 }), task(T2, { parentId: T1 })];
    const done = page({ ...child, status: "done", closedAt: 5 });
    const progress = (...rows: [string, unknown][]) => (keeping(...rows)(boardOf(P1)) as { rows: Row[] }).rows[0].progress;
    const kept: [string, unknown] = [boardOf(P1), board(HOME, row(parent, { closed: 0, total: 1 }), row(child))];
    expect(progress(kept, [pageOf(T2), done])).toEqual({ closed: 1, total: 1 });
    // The list has no room for those closed long ago.
    const full = Array.from({ length: LIST_LIMIT }, (_, i) => task(`c${i}` as typeof T1, { status: "done", closedAt: 9 }));
    const list: [string, unknown] = [LIST, [parent, ...full]];
    expect(progress([pageOf(T2), done], [boardOf(P1), board(HOME, row(parent))], list)).toBeNull();
    expect(progress([boardOf(P1), board(HOME, row(parent, { closed: 1, total: 1 }))], list)).toEqual({ closed: 1, total: 1 });
  });

  it("is to none the server has purged, though an older answer has it", () => {
    const now = page(task(T1, { parentId: T3, blockedBy: [T2] }));
    const old: [string, unknown][] = [
      [pageOf(T2), page(task(T2))],
      [pageOf(T3), page(task(T3))],
    ];
    expect(keeping(...old, [pageOf(T1), now], [LIST, [now.task]])(pageOf(T1))).toEqual(now);
  });
});

describe("a 태스크 the whole list has no more", () => {
  const seen = task(T1, { projectId: P1, number: 3, parentId: T2, dueDate: "2027-03-03", updatedAt: 7 });
  const rest = task(T2, { blockedBy: [T1] });
  const kept: [string, unknown][] = [
    [pageOf(T1), page(seen, { parent: summary(rest) })],
    [pageOf(T2), page(rest, { blockers: [summary(seen)], children: [summary(seen)] })],
    [boardOf(P1), board(HOME, row(seen))],
    [MARCH, range(due(seen, P1))],
    [LOOKUP, [looked(seen)]],
    [NOTE, [{ _id: T1, title: seen.title, status: seen.status }]],
  ];
  const isTrashed = (read: ReturnType<typeof keeping>) => (read(pageOf(T1)) as unknown as Page).task.deletedAt !== undefined;

  it("is in the 휴지통", () => {
    const read = keeping(...kept, [LIST, [rest]]);
    expect(isTrashed(read)).toBe(true);
    expect(read(pageOf(T2))).toEqual(page(rest, { blockers: [{ ...summary(seen), deleted: true }] }));
    expect(read(boardOf(P1))).toEqual(board(HOME));
    expect(read(MARCH)).toEqual(range());
    expect(read(LOOKUP)).toEqual([looked(seen, true)]);
    expect(read(NOTE)).toEqual([]);
  });

  it("is not when an answer had it since", () => {
    expect(isTrashed(keeping(...kept, [LIST, [rest]], [LOOKUP, [looked(seen)]]))).toBe(false);
  });

  it("is not when it may be one closed too long ago for the list", () => {
    const closedAt = (from: number) =>
      Array.from({ length: LIST_LIMIT }, (_, i) => task(`c${i}` as typeof T1, { status: "done", closedAt: from + i }));
    expect(isTrashed(keeping(...kept, [LIST, closedAt(8)]))).toBe(false);
    expect(isTrashed(keeping(...kept, [LIST, closedAt(6)]))).toBe(true);
  });

  it("is not when it was made here and the server has yet to say so", () => {
    const device = createDeviceCache("alice", memoryCacheStorage());
    device.put(LIST, []);
    device.expect(pageOf(T1), page(seen) as unknown as Value);
    expect(isTrashed(newestAnswers(device))).toBe(false);
  });
});

it("the 휴지통 has what has gone there since, and not what came back", () => {
  const [gone, back, old] = [task(T1, { deletedAt: 5 }), task(T2, { deletedAt: 3 }), task(T3, { deletedAt: 2 })];
  const purging = (trashed: Task) => ({ ...trashed, purgeAt: trashed.deletedAt! + TRASH_RETENTION_MS });
  const read = keeping([TRASH, [purging(back), purging(old)]], [pageOf(T1), page(gone)], [LIST, [task(T2)]]);
  expect(read(TRASH)).toEqual([purging(gone), purging(old)]);
});

describe("a month", () => {
  const moved = task(T1, { dueDate: "2027-04-04" });

  it("has a 태스크 whose newest 기한 is in it, with its 프로젝트, and no longer one whose 기한 is not", () => {
    const read = keeping(
      [APRIL, range()],
      [MARCH, range(due(task(T1, { dueDate: "2027-03-03" })))],
      [LIST, [{ ...moved, followedProjectId: P1 }]],
    );
    expect(read(MARCH)).toEqual(range());
    expect(read(APRIL)).toEqual(range(due(moved, P1)));
  });

  it("has the newest 시각 of a 태스크, or none once that was taken away", () => {
    const timed = { ...moved, dueTime: "15:00" };
    expect(keeping([APRIL, range(due(moved))], [LIST, [timed]])(APRIL)).toMatchObject({ tasks: [{ dueTime: "15:00" }] });
    expect(keeping([LIST, [timed]], [APRIL, range(due(moved))])(LIST)).toMatchObject([{ dueTime: undefined }]);
  });

  it("takes in one from its own page too, with the 프로젝트 it follows", () => {
    const own = page(moved, { followedProject: { _id: P1, name: "집" } });
    expect(keeping([APRIL, range()], [pageOf(T1), own])(APRIL)).toEqual(range(due(moved, P1)));
  });

  it("stays without a 태스크 that had left it when it came", () => {
    expect(keeping([LIST, [moved]], [APRIL, range()])(APRIL)).toEqual(range());
  });

  it("takes in none in the 휴지통", () => {
    expect(keeping([APRIL, range()], [LIST, [moved]], [LOOKUP, [looked(moved, true)]])(APRIL)).toEqual(range());
    expect(keeping([APRIL, range()], [pageOf(T1), page(moved)], [LIST, []])(APRIL)).toEqual(range());
  });
});
