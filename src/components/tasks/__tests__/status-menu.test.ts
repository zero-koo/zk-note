import { describe, expect, it } from "vitest";
import { getFunctionName, type FunctionReference } from "convex/server";
import type { OptimisticLocalStore } from "convex/browser";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { patchStatus } from "../StatusMenu";

type Entry = { args: Record<string, unknown>; value: unknown };

/** The cached queries, by function name, as Convex's local store holds them. */
function fakeStore(cached: Record<string, Entry[]>) {
  const queries = new Map(Object.entries(cached));
  const name = (query: FunctionReference<"query">) => getFunctionName(query);
  const store = {
    getAllQueries: (query: FunctionReference<"query">) => queries.get(name(query)) ?? [],
    setQuery: (query: FunctionReference<"query">, args: Record<string, unknown>, value: unknown) => {
      const entries = queries.get(name(query)) ?? [];
      const at = entries.findIndex((e) => JSON.stringify(e.args) === JSON.stringify(args));
      if (at === -1) entries.push({ args, value });
      else entries[at] = { args, value };
      queries.set(name(query), entries);
    },
  };
  return { store: store as unknown as OptimisticLocalStore, queries };
}

const A = "a" as Id<"tasks">;
const B = "b" as Id<"tasks">;
const task = (_id: Id<"tasks">, status: string) => ({ _id, title: _id, status });

describe("patchStatus", () => {
  it("shows the new status in every cached task query", () => {
    const { store, queries } = fakeStore({
      "tasks:lookup": [
        { args: { taskIds: [A, "gone"] }, value: [{ taskId: A, task: task(A, "todo") }, { taskId: "gone", task: null }] },
      ],
      "tasks:forNote": [{ args: { noteId: "n1" }, value: [task(A, "todo"), task(B, "todo")] }],
      "tasks:list": [{ args: {}, value: [task(A, "todo"), task(B, "done")] }],
    });

    patchStatus(store, A, "in_progress");

    expect(queries.get("tasks:lookup")![0].value).toEqual([
      { taskId: A, task: task(A, "in_progress") },
      { taskId: "gone", task: null },
    ]);
    expect(queries.get("tasks:forNote")![0].value).toEqual([task(A, "in_progress"), task(B, "todo")]);
    expect(queries.get("tasks:list")![0].value).toEqual([task(A, "in_progress"), task(B, "done")]);
  });

  it("drops the 태스크 from a list filtered by the status it left", () => {
    const { store, queries } = fakeStore({
      "tasks:list": [{ args: { status: "todo" }, value: [task(A, "todo"), task(B, "todo")] }],
    });

    patchStatus(store, A, "in_progress");

    expect(queries.get("tasks:list")![0].value).toEqual([task(B, "todo")]);
  });

  it("leaves the cache alone when the query has not answered yet", () => {
    const { store, queries } = fakeStore({ "tasks:forNote": [{ args: { noteId: "n1" }, value: undefined }] });

    patchStatus(store, A, "done");

    expect(queries.get("tasks:forNote")![0].value).toBeUndefined();
  });
});
