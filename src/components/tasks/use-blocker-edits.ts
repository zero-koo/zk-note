/**
 * Adds and takes away a 선행 작업, shown at once on every screen that tells
 * 막힘 by it. The outbox does not hold these (ADR-0026): with the connection
 * lost Convex sends them once it is back, and shows them until then.
 */

import type { OptimisticLocalStore } from "convex/browser";
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useQueryResult } from "~/lib/query-cache.tsx";
import { api } from "../../../convex/_generated/api.js";
import type { Doc, Id } from "../../../convex/_generated/dataModel.js";

type TaskId = Id<"tasks">;
interface Edit {
  taskId: TaskId;
  blockerId: TaskId;
}

export function useBlockerEdits() {
  const add = useMutation(api.tasks.addBlocker);
  const remove = useMutation(api.tasks.removeBlocker);
  const { served: tasks = [] } = useQueryResult(api.tasks.list, {});
  // Convex shows an edit again on each answer that comes before its own: the time is that of the edit.
  return {
    addBlocker: (edit: Edit) => {
      const at = Date.now();
      return add.withOptimisticUpdate((store) => showAdded(store, { ...edit, tasks, at }))(edit);
    },
    removeBlocker: (edit: Edit) => {
      const at = Date.now();
      return remove.withOptimisticUpdate((store) => showRemoved(store, { ...edit, tasks, at }))(edit);
    },
  };
}

interface Made extends Edit {
  at: number;
  /** The whole list when the edit was made. What it is made of holds only what changed since (`synced-tasks.ts`). */
  tasks: FunctionReturnType<typeof api.tasks.list>;
}

function showAdded(store: OptimisticLocalStore, { blockerId, ...made }: Made): void {
  const blocker = made.tasks.find(({ _id }) => _id === blockerId);
  const added = blocker && summaryOf(blocker);
  show(store, made, {
    blockedBy: (ids) => [...ids.filter((id) => id !== blockerId), blockerId],
    blockers: (shown) => (added ? [...shown.filter(({ _id }) => _id !== blockerId), added] : shown),
  });
}

function showRemoved(store: OptimisticLocalStore, { blockerId, ...made }: Made): void {
  show(store, made, {
    blockedBy: (ids) => ids.filter((id) => id !== blockerId),
    blockers: (shown) => shown.filter(({ _id }) => _id !== blockerId),
  });
}

const summaryOf = ({ _id, title, number, status }: Doc<"tasks">) => ({ _id, title, number, status, deleted: false });

type Blockers = NonNullable<FunctionReturnType<typeof api.tasks.get>>["blockers"];

/** Changes the 선행 작업 of `taskId`, at `at`, in every answer that has them. `blockers` are what its own page says of them. */
function show(
  store: OptimisticLocalStore,
  { taskId, at, tasks }: Omit<Made, "blockerId">,
  change: { blockedBy: (ids: TaskId[]) => TaskId[]; blockers: (shown: Blockers) => Blockers },
): void {
  const changed = <T extends Doc<"tasks">>(task: T): T =>
    task._id === taskId
      ? { ...task, blockedBy: change.blockedBy(task.blockedBy ?? []), updatedAt: Math.max(at, task.updatedAt) }
      : task;
  for (const { args, value } of store.getAllQueries(api.tasks.list)) {
    if (value) {
      store.setQuery(api.tasks.list, args, value.map(changed));
    }
  }
  for (const { args, value } of store.getAllQueries(api.taskChanges.since)) {
    const task = value?.changes.find((told) => told.taskId === taskId)?.task ?? tasks.find(({ _id }) => _id === taskId);
    if (value && task) {
      const others = value.changes.filter((told) => told.taskId !== taskId);
      store.setQuery(api.taskChanges.since, args, { ...value, changes: [...others, { taskId, task: changed(task) }] });
    }
  }
  for (const { args, value } of store.getAllQueries(api.projects.get)) {
    if (!value) {
      continue;
    }
    const rows = value.rows.map((row) => ({ ...row, task: changed(row.task) }));
    store.setQuery(api.projects.get, args, { ...value, rows });
  }
  const page = store.getQuery(api.tasks.get, { taskId });
  if (page) {
    const blockers = change.blockers(page.blockers);
    store.setQuery(api.tasks.get, { taskId }, { ...page, task: changed(page.task), blockers });
  }
}
