/**
 * What is known of the 선행 작업 that are not among a 프로젝트's own 태스크: in
 * another 프로젝트, in none, or in the 휴지통. `tasks.list` has every open one
 * and the ones closed last, and the sidebar holds it anyway, so it is there
 * offline too. Only what it lacks is asked for.
 */

import { useMemo, useRef } from "react";
import { useConnection } from "~/lib/connection.tsx";
import { newestById, useKeptResults, useQuery, useQueryResult } from "~/lib/query-cache.tsx";
import { api } from "../../../convex/_generated/api.js";
import type { Doc, Id } from "../../../convex/_generated/dataModel.js";
import { byCodeUnit } from "../../../convex/codeUnitOrder.ts";
import { cutShort } from "../tasks/task-groups.ts";
import type { FindOutsider } from "./graph/task-graph.ts";

export interface Outsiders {
  find: FindOutsider;
  /** One `find` knows nothing of is not open. */
  hasAllOpen: boolean;
  isWaiting: boolean;
}

export function useOutsiders(rows: readonly { task: Doc<"tasks"> }[]): Outsiders {
  const { isOffline } = useConnection();
  const here = new Set(rows.map(({ task }) => task._id));
  const wanted = new Set(rows.flatMap(({ task }) => (task.blockedBy ?? []).filter((id) => !here.has(id))));
  const { value: list, served } = useQueryResult(api.tasks.list, {});
  const listed = useMemo(() => new Map(list?.map((task) => [task._id, task])), [list]);
  const servedIds = useMemo(() => new Set(served?.map(({ _id }) => _id)), [served]);
  // One closed here since still counts: the server stopped at it.
  const hasAllOpen = useMemo(() => served !== undefined && !cutShort(served).open, [served]);
  const isMissing = (id: Id<"tasks">) => !(listed.has(id) || servedIds.has(id));
  const missing = list === undefined ? [] : [...wanted].filter(isMissing).sort(byCodeUnit);
  const looked = useQuery(api.tasks.lookup, missing.length > 0 ? { taskIds: missing } : "skip");
  // This device may never have asked for just these, but for each among others.
  const kept = useKeptResults(api.tasks.lookup, missing.length > 0 && looked === undefined);
  // Asking for others leaves no answer for a while. Until it comes, what was said before holds.
  const answered = useRef(new Map<string, NonNullable<typeof looked>[number]["task"]>());
  for (const { taskId, task } of looked ?? newestById(kept, (each) => each.taskId).values()) {
    answered.current.set(taskId, task);
  }
  const isWaiting = !isOffline && wanted.size > 0 && (list === undefined || (missing.length > 0 && looked === undefined));
  const hasWaited = useRef(false);
  if (!isWaiting) {
    hasWaited.current = true;
  }
  // `answered` changes with `looked` and `kept`.
  const find = useMemo<FindOutsider>(
    () => (id) => {
      const task = listed.get(id);
      if (task) {
        return { title: task.title, status: task.status, task };
      }
      // It went to the 휴지통 here, before the server knows.
      if (servedIds.has(id)) {
        return "gone";
      }
      const old = answered.current.get(id);
      if (old === undefined) {
        return;
      }
      return old === null || old.deleted ? "gone" : { title: old.title, status: old.status, task: null };
    },
    [listed, servedIds, looked, kept],
  );
  return {
    find,
    hasAllOpen,
    /** Only before the first 그래프: one that is shown stays while more is asked for. */
    isWaiting: isWaiting && !hasWaited.current,
  };
}
