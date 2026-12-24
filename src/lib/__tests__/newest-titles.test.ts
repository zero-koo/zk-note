/** Which title a 태스크 kept in several answers is shown by (zk-note#134). */
import { api } from "../../../convex/_generated/api";
import { describe, expect, it } from "vitest";
import type { Value } from "convex/values";
import { memoryCacheStorage } from "~/test-cache-storage";
import { createDeviceCache } from "../device-cache";
import { withNewestTitles } from "../newest-titles";
import { cacheKey } from "../query-cache";

const task = (title: string) => ({ _id: "t1", title, status: "todo" });
const list = cacheKey(api.tasks.list, {});
const page = cacheKey(api.tasks.get, { taskId: "t1" });
const lookup = cacheKey(api.tasks.lookup, { taskIds: ["t1"] });
const board = cacheKey(api.projects.get, { projectId: "p1" } as never);
const month = cacheKey(api.calendar.range, { from: "2026-12-01", to: "2026-12-31" });

function keeping(...rows: [key: string, value: Value][]) {
  const device = createDeviceCache("alice", memoryCacheStorage());
  for (const [key, value] of rows) device.put(key, value);
  return (key: string) => withNewestTitles(device, JSON.parse(key)[0], device.get(key)!);
}

describe("a kept answer", () => {
  it("has the title of the newest answer with that 태스크, wherever in it the 태스크 is", () => {
    const read = keeping(
      [page, { task: task("옛 제목"), children: [], parent: null }],
      [lookup, [{ taskId: "t1", task: task("옛 제목") }]],
      [board, { rows: [{ task: task("옛 제목") }] }],
      [month, { tasks: [task("옛 제목")], dailyNotes: [] }],
      [list, [task("새 제목")]],
    );
    expect(read(page)).toEqual({ task: task("새 제목"), children: [], parent: null });
    expect(read(lookup)).toEqual([{ taskId: "t1", task: task("새 제목") }]);
    expect(read(board)).toEqual({ rows: [{ task: task("새 제목") }] });
    expect(read(month)).toEqual({ tasks: [task("새 제목")], dailyNotes: [] });
  });

  it("is the same object where its titles are the newest", () => {
    const newest = [task("새 제목")];
    expect(keeping([page, { task: task("옛 제목") }], [list, newest])(list)).toBe(newest);
  });
});
