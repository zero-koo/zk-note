/**
 * What is known of the 선행 작업 that are not among a 프로젝트's own 태스크: in
 * another 프로젝트, in none, or in the 휴지통. `tasks.list` has every open one
 * and the ones closed last, and the sidebar holds it anyway, so it is there
 * offline too. Only what it lacks is asked for.
 */
import { useRef } from "react";
import { api } from "../../../../convex/_generated/api";
import type { Doc, Id } from "../../../../convex/_generated/dataModel";
import { useConnection } from "~/lib/connection";
import { useQuery } from "~/lib/query-cache";
import type { FindOutsider } from "./task-graph";

export function useOutsiders(rows: readonly { task: Doc<"tasks"> }[]): { find: FindOutsider; isWaiting: boolean } {
  const { isOffline } = useConnection();
  const here = new Set(rows.map(({ task }) => task._id));
  const wanted = new Set(rows.flatMap(({ task }) => (task.blockedBy ?? []).filter((id) => !here.has(id))));
  const list = useQuery(api.tasks.list, {});
  const listed = new Map(list?.map((task) => [task._id, task]));
  const missing = list === undefined ? [] : [...wanted].filter((id) => !listed.has(id)).sort();
  const looked = useQuery(api.tasks.lookup, missing.length > 0 ? { taskIds: missing } : "skip");
  // Asking for others leaves no answer for a while. Until it comes, what was said before holds.
  const answered = useRef(new Map<string, NonNullable<typeof looked>[number]["task"]>());
  for (const { taskId, task } of looked ?? []) answered.current.set(taskId, task);
  const isWaiting = !isOffline && wanted.size > 0 && (list === undefined || (missing.length > 0 && looked === undefined));
  const hasWaited = useRef(false);
  if (!isWaiting) hasWaited.current = true;
  return {
    find: (id: Id<"tasks">) => {
      const task = listed.get(id);
      if (task) return { title: task.title, status: task.status, task };
      const old = answered.current.get(id);
      if (old === undefined) return undefined;
      return old === null || old.deleted ? "gone" : { title: old.title, status: old.status, task: null };
    },
    /** Only before the first 그래프: one that is shown stays while more is asked for. */
    isWaiting: isWaiting && !hasWaited.current,
  };
}
