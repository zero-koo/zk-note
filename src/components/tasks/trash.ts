/**
 * Moving a 태스크 to the 휴지통 and back (ADR-0017). Every view on screen
 * shows the move before the backend answers; a refused one rolls back with
 * Convex's optimistic update.
 */
import { useCallback, useMemo } from "react";
import { useMutation } from "convex/react";
import type { OptimisticLocalStore } from "convex/browser";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";

const DAY_MS = 24 * 60 * 60 * 1000;

export function useTrashTask(): (taskId: Id<"tasks">) => void {
  const mutation = useMutation(api.tasks.trash);
  const trash = useMemo(
    () =>
      mutation.withOptimisticUpdate((store, { taskId }) => {
        const other = (task: { _id: Id<"tasks"> }) => task._id !== taskId;
        for (const { args, value } of store.getAllQueries(api.tasks.list)) {
          if (value) store.setQuery(api.tasks.list, args, value.filter(other));
        }
        for (const { args, value } of store.getAllQueries(api.tasks.forNote)) {
          if (value) store.setQuery(api.tasks.forNote, args, value.filter(other));
        }
        markDeleted(store, taskId, true);
      }),
    [mutation],
  );
  return useCallback((taskId) => void trash({ taskId }).catch(() => {}), [trash]);
}

export function useRestoreTask(): (taskId: Id<"tasks">) => void {
  const mutation = useMutation(api.tasks.restore);
  const restore = useMemo(
    () =>
      mutation.withOptimisticUpdate((store, { taskId }) => {
        const value = store.getQuery(api.tasks.trashed, {});
        if (value) store.setQuery(api.tasks.trashed, {}, value.filter((task) => task._id !== taskId));
        markDeleted(store, taskId, false);
      }),
    [mutation],
  );
  return useCallback((taskId) => void restore({ taskId }).catch(() => {}), [restore]);
}

/** What a 노트's checkboxes show for the 태스크, before the backend answers. */
function markDeleted(store: OptimisticLocalStore, taskId: Id<"tasks">, deleted: boolean): void {
  for (const { args, value } of store.getAllQueries(api.tasks.lookup)) {
    if (!value) continue;
    store.setQuery(
      api.tasks.lookup,
      args,
      value.map((item) => (item.task?._id === taskId ? { ...item, task: { ...item.task, deleted } } : item)),
    );
  }
}

/** Whole days until `purgeAt`, rounded up: what the 휴지통 says is left. */
export function daysLeft(purgeAt: number, now: number): number {
  return Math.max(0, Math.ceil((purgeAt - now) / DAY_MS));
}
