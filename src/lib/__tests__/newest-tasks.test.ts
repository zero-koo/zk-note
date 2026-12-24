/** Which values a 태스크 kept in several answers is shown with (zk-note#134, zk-note#136). */
import { api } from "../../../convex/_generated/api";
import { describe, expect, it } from "vitest";
import type { Value } from "convex/values";
import { memoryCacheStorage } from "~/test-cache-storage";
import { cacheKey } from "../cache-key";
import { createDeviceCache } from "../device-cache";
import { newestAnswers } from "../newest-tasks";

const task = (title: string) => ({ _id: "t1", title, status: "todo" });
const list = cacheKey(api.tasks.list, {});
const page = cacheKey(api.tasks.get, { taskId: "t1" });
const lookup = cacheKey(api.tasks.lookup, { taskIds: ["t1"] });
const board = cacheKey(api.projects.get, { projectId: "p1" } as never);
const month = cacheKey(api.calendar.range, { from: "2026-12-01", to: "2026-12-31" });

function keeping(...rows: [key: string, value: Value][]) {
  const device = createDeviceCache("alice", memoryCacheStorage());
  for (const [key, value] of rows) device.put(key, value);
  return newestAnswers(device);
}

describe("a kept answer", () => {
  it("has the title of the newest answer with that 태스크, wherever in it the 태스크 is", () => {
    const read = keeping(
      [page, { task: task("옛 제목"), children: [], parent: null }],
      [lookup, [{ taskId: "t1", task: task("옛 제목") }]],
      [board, { rows: [{ task: task("옛 제목") }] }],
      [month, { tasks: [{ ...task("옛 제목"), dueDate: "2026-12-24" }], dailyNotes: [] }],
      [list, [task("새 제목")]],
    );
    expect(read(page)).toEqual({ task: task("새 제목"), children: [], parent: null });
    expect(read(lookup)).toEqual([{ taskId: "t1", task: task("새 제목") }]);
    expect(read(board)).toEqual({ rows: [{ task: task("새 제목") }] });
    expect(read(month)).toEqual({ tasks: [{ ...task("새 제목"), dueDate: "2026-12-24" }], dailyNotes: [] });
  });

  it("is the same object where it is the newest", () => {
    const newest = [task("새 제목")];
    expect(keeping([page, { task: task("옛 제목") }], [list, newest])(list)).toBe(newest);
  });

  const whole = (values: object) => ({ ...task("장보기"), userId: "u1", updatedAt: 1, ...values });

  it("has the newest status, 기한, 완료 조건 and 상세, and none of a value that was taken away", () => {
    const old = { status: "todo", dueDate: "2026-12-24", criteria: [], kind: "bug", detail: "옛 상세", detailVersion: 1 };
    const now = {
      status: "done",
      closedAt: 5,
      criteria: [{ id: "c1", text: "우유", done: true }],
      detail: "새 상세",
      detailVersion: 2,
    };
    const seen = { _id: "t1", title: "장보기", status: "todo", detail: "옛 상세", detailVersion: 1, detailFolded: false };
    const read = keeping(
      [page, { task: whole(old), children: [] }],
      [lookup, [{ taskId: "t1", task: seen }]],
      [month, { tasks: [{ ...task("장보기"), dueDate: "2026-12-24" }] }],
      [list, [whole(now)]],
    );
    expect(read(page)).toEqual({ task: whole(now), children: [] });
    expect(read(lookup)).toEqual([{ taskId: "t1", task: { ...seen, status: "done", detail: "새 상세", detailVersion: 2 } }]);
    expect(read(month)).toEqual({ tasks: [] });
  });

  it("goes by an answer with a few of the values for those, and by the newest whole one for the rest", () => {
    const read = keeping(
      [page, { task: whole({ status: "todo", dueDate: "2026-12-24" }) }],
      [list, [whole({ status: "canceled", closedAt: 5, closedReason: "duplicate", dueDate: "2026-12-25" })]],
      [lookup, [{ taskId: "t1", task: { ...task("장보기"), status: "done", detailFolded: false } }]],
    );
    // When and why it was closed is of the status it had then.
    expect(read(page)).toEqual({ task: whole({ status: "done", dueDate: "2026-12-25" }) });
  });

  it("stays in the 프로젝트 the rest of the answer is of", () => {
    const read = keeping(
      [page, { task: whole({ projectId: "p1", number: 3 }), project: { _id: "p1", name: "집" } }],
      [list, [whole({ projectId: "p2", number: 8 })]],
    );
    expect(read(page)).toEqual({ task: whole({ projectId: "p1", number: 3 }), project: { _id: "p1", name: "집" } });
  });

  describe("of a month", () => {
    const march = cacheKey(api.calendar.range, { from: "2027-03-01", to: "2027-03-31" });
    const april = cacheKey(api.calendar.range, { from: "2027-04-01", to: "2027-04-30" });
    const due = (dueDate: string, more: object = {}) => ({ ...task("장보기"), dueDate, ...more });
    const range = (...tasks: Value[]) => ({ tasks, dailyNotes: [] });

    it("has a 태스크 whose newest 기한 is in it, with the 프로젝트 it is in, and no longer one whose 기한 is not", () => {
      const read = keeping(
        [april, range()],
        [march, range(due("2027-03-03"))],
        [list, [whole({ dueDate: "2027-04-04", followedProjectId: "p1" })]],
      );
      expect(read(march)).toEqual(range());
      expect(read(april)).toEqual(range(due("2027-04-04", { projectId: "p1" })));
    });

    it("gives a 하위 태스크 that comes in from its own page the 프로젝트 it follows", () => {
      const own = { task: whole({ dueDate: "2027-04-04" }), project: null, followedProject: { _id: "p1", name: "집" } };
      expect(keeping([april, range()], [page, own])(april)).toEqual(range(due("2027-04-04", { projectId: "p1" })));
    });

    it("stays without a 태스크 that had left it when it came", () => {
      const read = keeping([list, [whole({ dueDate: "2027-04-04" })]], [april, range()]);
      expect(read(april)).toEqual(range());
    });

    it("takes in none that is in the 휴지통, or that the whole list has lost since", () => {
      const trashed = whole({ dueDate: "2027-04-04", deletedAt: 5 });
      expect(keeping([april, range()], [page, { task: trashed }])(april)).toEqual(range());
      const moved = whole({ dueDate: "2027-04-04" });
      const inTrash = [{ taskId: "t1", task: { ...task("장보기"), detailFolded: false, deleted: true } }];
      expect(keeping([april, range()], [list, [moved]], [lookup, inTrash])(april)).toEqual(range());
      expect(keeping([april, range()], [page, { task: moved }])(april)).toEqual(range(due("2027-04-04")));
      expect(keeping([april, range()], [page, { task: moved }], [list, []])(april)).toEqual(range());
    });
  });
});
