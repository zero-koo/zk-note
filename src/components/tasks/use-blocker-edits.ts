/**
 * Adds and takes away a 선행 작업, shown at once on every screen that tells
 * 막힘 by it. The outbox does not hold these (ADR-0026): with the connection
 * lost Convex sends them once it is back, and shows them until then.
 */
import { useMutation } from "convex/react";
import type { OptimisticLocalStore } from "convex/browser";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../../convex/_generated/api";
import type { Doc, Id } from "../../../convex/_generated/dataModel";

type TaskId = Id<"tasks">;

export function useBlockerEdits() {
  return {
    addBlocker: useMutation(api.tasks.addBlocker).withOptimisticUpdate(showAdded),
    removeBlocker: useMutation(api.tasks.removeBlocker).withOptimisticUpdate(showRemoved),
  };
}

function showAdded(store: OptimisticLocalStore, { taskId, blockerId }: { taskId: TaskId; blockerId: TaskId }): void {
  const blocker = store.getQuery(api.tasks.list, {})?.find(({ _id }) => _id === blockerId);
  const added = blocker && summaryOf(blocker);
  show(store, taskId, {
    blockedBy: (ids) => [...ids.filter((id) => id !== blockerId), blockerId],
    blockers: (shown) => (added ? [...shown.filter(({ _id }) => _id !== blockerId), added] : shown),
  });
}

function showRemoved(store: OptimisticLocalStore, { taskId, blockerId }: { taskId: TaskId; blockerId: TaskId }): void {
  show(store, taskId, {
    blockedBy: (ids) => ids.filter((id) => id !== blockerId),
    blockers: (shown) => shown.filter(({ _id }) => _id !== blockerId),
  });
}

const summaryOf = ({ _id, title, number, status }: Doc<"tasks">) => ({ _id, title, number, status, deleted: false });

type Blockers = NonNullable<FunctionReturnType<typeof api.tasks.get>>["blockers"];

/** Changes the 선행 작업 of `taskId` in every answer that has them. `blockers` are what its own page says of them. */
function show(
  store: OptimisticLocalStore,
  taskId: TaskId,
  change: { blockedBy: (ids: TaskId[]) => TaskId[]; blockers: (shown: Blockers) => Blockers },
): void {
  const changed = <T extends Doc<"tasks">>(task: T): T =>
    task._id === taskId ? { ...task, blockedBy: change.blockedBy(task.blockedBy ?? []) } : task;
  for (const { args, value } of store.getAllQueries(api.tasks.list)) {
    if (value) store.setQuery(api.tasks.list, args, value.map(changed));
  }
  for (const { args, value } of store.getAllQueries(api.projects.get)) {
    if (!value) continue;
    const rows = value.rows.map((row) => ({ ...row, task: changed(row.task) }));
    store.setQuery(api.projects.get, args, { ...value, rows });
  }
  const page = store.getQuery(api.tasks.get, { taskId });
  if (page) {
    const blockers = change.blockers(page.blockers);
    store.setQuery(api.tasks.get, { taskId }, { ...page, task: changed(page.task), blockers });
  }
}
