import { renderHook } from "@testing-library/react";
import { type FunctionReference, getFunctionName } from "convex/server";
import { beforeEach, expect, it, vi } from "vitest";
import { useConnection } from "~/lib/connection.tsx";
import { useKeptResults, useQuery, useQueryResult } from "~/lib/query-cache.tsx";
import type { Doc, Id } from "../../../../convex/_generated/dataModel.js";
import { OPEN_TASK_LIMIT } from "../../../../convex/limits.ts";
import { useOutsiders } from "../use-outsiders.ts";

vi.mock("~/lib/query-cache", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...{ useKeptResults: vi.fn(), useQuery: vi.fn(), useQueryResult: vi.fn() },
}));
vi.mock("~/lib/connection", () => ({ useConnection: vi.fn() }));

const id = (name: string) => name as Id<"tasks">;
const rows = [
  { task: { _id: id("a"), blockedBy: ["open", "old", "trashed", "purged"].map(id) } as Doc<"tasks"> },
  { task: { _id: id("b"), blockedBy: [id("a")] } as Doc<"tasks"> },
];
const LIST = [{ _id: "open", title: "다른 프로젝트의 일", status: "todo" }];

let answers: Record<string, unknown>;
/** `tasks.list` without the unsent edits, where there are any. */
let served: unknown;
const NOTHING_KEPT: never[] = [];
const asked: unknown[] = [];
const setOffline = (isOffline: boolean) =>
  vi.mocked(useConnection).mockReturnValue({ isOffline } as ReturnType<typeof useConnection>);

beforeEach(() => {
  asked.length = 0;
  served = undefined;
  vi.mocked(useKeptResults).mockReturnValue(NOTHING_KEPT);
  setOffline(false);
  vi.mocked(useQuery).mockImplementation(((query: FunctionReference<"query">, args: unknown) => {
    if (args === "skip") {
      return;
    }
    asked.push(args);
    return answers[getFunctionName(query)];
  }) as typeof useQuery);
  vi.mocked(useQueryResult).mockImplementation(((query: FunctionReference<"query">) => {
    const value = answers[getFunctionName(query)];
    return { value, served: served ?? value };
  }) as typeof useQueryResult);
});

it("finds an open one in the list, and asks only for those it lacks", () => {
  answers = {
    "tasks:list": LIST,
    "tasks:lookup": [
      { taskId: "old", task: { title: "오래전에 끝낸 일", status: "done", deleted: false } },
      { taskId: "trashed", task: { title: "지운 일", status: "todo", deleted: true } },
      { taskId: "purged", task: null },
    ],
  };
  const { find, isWaiting } = renderHook(() => useOutsiders(rows)).result.current;
  expect(isWaiting).toBe(false);
  expect(asked).toContainEqual({ taskIds: ["old", "purged", "trashed"] });
  expect(find(id("open"))).toMatchObject({ title: "다른 프로젝트의 일", status: "todo" });
  expect(find(id("old"))).toEqual({ title: "오래전에 끝낸 일", status: "done", task: null });
  expect(find(id("trashed"))).toBe("gone");
  expect(find(id("purged"))).toBe("gone");
});

it("waits for what is on its way, but not while the server is out of reach", () => {
  answers = { "tasks:list": LIST };
  expect(renderHook(() => useOutsiders(rows)).result.current.isWaiting).toBe(true);
  setOffline(true);
  const { find, isWaiting } = renderHook(() => useOutsiders(rows)).result.current;
  expect(isWaiting).toBe(false);
  expect(find(id("old"))).toBeUndefined();
});

it("knows one the server listed and the screen does not to be in the 휴지통 by now, and does not ask for it", () => {
  served = LIST;
  answers = { "tasks:list": [], "tasks:lookup": [] };
  const { find } = renderHook(() => useOutsiders(rows)).result.current;
  expect(find(id("open"))).toBe("gone");
  expect(asked).toContainEqual({ taskIds: ["old", "purged", "trashed"] });
});

it("goes by what the server listed to tell whether it stopped short", () => {
  const list = Array.from({ length: OPEN_TASK_LIMIT }, (_, n) => ({ _id: `t${n}`, status: "todo" }));
  served = list;
  answers = { "tasks:list": [{ ...list[0], status: "done" }, ...list.slice(1)] };
  expect(renderHook(() => useOutsiders(rows)).result.current.hasAllOpen).toBe(false);
  served = list.slice(1);
  expect(renderHook(() => useOutsiders(rows)).result.current.hasAllOpen).toBe(true);
});

it("goes by what this device kept of each when it never asked for just these", () => {
  setOffline(true);
  answers = { "tasks:list": LIST };
  const answer = (status: string) => [
    { taskId: "old", task: { title: "오래전에 끝낸 일", status, deleted: false } },
    { taskId: "another", task: null },
  ];
  vi.mocked(useKeptResults).mockReturnValue([answer("todo"), answer("done")] as never);
  const { find } = renderHook(() => useOutsiders(rows)).result.current;
  expect(find(id("old"))).toMatchObject({ status: "todo" });
  expect(find(id("purged"))).toBeUndefined();
});
