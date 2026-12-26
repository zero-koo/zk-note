/**
 * What the server has now of the values 「확인할 것」 asks about, which may
 * change again after it refused the edit (ADR-0026).
 */

import { type ReactElement, useEffect } from "react";
import type { Issue } from "~/lib/drafts/outbox.ts";
import { type ValueChange, valueIn } from "~/lib/drafts/task-change.ts";
import { useQueryResult } from "~/lib/query-cache.tsx";
import { api } from "../../../convex/_generated/api.js";
import type { Doc } from "../../../convex/_generated/dataModel.js";
import { useDrafts, useOutbox } from "./drafts-context.ts";

/** Keeps each up for as long as it is asked about, opened or not, so out of the server's reach it is the last that came here. */
export function KeepUpKept(): ReactElement {
  const issues = useOutbox((outbox) => outbox.issues());
  return (
    <>
      {issues.map((issue) => (
        <KeepUp key={issue.key} issue={issue} />
      ))}
    </>
  );
}

function KeepUp({ issue }: { issue: Issue }): null {
  const { outbox } = useDrafts();
  const { change, task } = useTaskNow(issue);
  useEffect(() => {
    if (task && change) {
      outbox.keptNow(issue.key, valueIn(task, change));
    }
  }, [outbox, issue.key, task, change]);
  return null;
}

/** Whether the server has yet to say what the 태스크 of `issue` has now. */
export const useIsKeptOld = (issue: Issue): boolean => {
  const { change, isNow } = useTaskNow(issue);
  return change !== null && !isNow;
};

/** `task` is with the edits made since, which go out before the 사용자's answer does unless they have failed. What this device kept of it may be older than the refusal. */
function useTaskNow({ edit, trouble }: Issue): { change: ValueChange | null; task?: Doc<"tasks">; isNow: boolean } {
  const isAsked = edit.kind === "task" && trouble.kind === "taskKept";
  const page = useQueryResult(api.tasks.get, isAsked ? { taskId: edit.taskId } : "skip");
  const isNow = page.value !== undefined && !page.isFromDevice;
  const change = isAsked && edit.change.kind !== "criterionMove" ? edit.change : null;
  return { change, task: isNow ? page.value?.task : undefined, isNow };
}
