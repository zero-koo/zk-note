/**
 * What the 태스크 closed as a 중복 in a 노트 are 중복 of. The server forgets it
 * as one is opened again, so an undo of that brings it back from here (ADR-0036).
 */

import { useRef } from "react";
import type { Duplicate } from "~/lib/drafts/edits.ts";
import type { KnownTask, TaskSyncStep } from "~/lib/editor/task-sync.ts";
import { useKept, useWarmed } from "~/lib/query-cache.tsx";
import { api } from "../../../convex/_generated/api.js";
import type { Id } from "../../../convex/_generated/dataModel.js";

type StatusChange = Pick<Extract<TaskSyncStep, { kind: "setStatus" }>, "taskId" | "from" | "to">;

/** @returns  The 중복 that a change closes its 태스크 as again. Asked of every change, before it is made. */
export function useDuplicates(shown: Iterable<KnownTask>): (change: StatusChange) => Duplicate | undefined {
  const canceled = [...shown].flatMap((task) => (task?.status === "canceled" ? [task.id] : []));
  // What a checkbox is drawn by does not say why its 태스크 was closed.
  useWarmed(canceled.map((taskId): [typeof api.tasks.get, { taskId: Id<"tasks"> }] => [api.tasks.get, { taskId }]));
  const kept = useKept();
  const opened = useRef(new Map<Id<"tasks">, Duplicate | undefined>());

  return ({ taskId, from, to }) => {
    if (from === "canceled") {
      const task = kept.get(api.tasks.get, { taskId })?.task;
      opened.current.set(taskId, task?.closedReason === "duplicate" ? { of: task.duplicateOf ?? null } : undefined);
    }
    // A tick by hand closes one as `done`: only an undo closes it as this.
    return to === "canceled" ? opened.current.get(taskId) : undefined;
  };
}
