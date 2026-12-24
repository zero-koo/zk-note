/**
 * Lays unsent edits over the results of the queries that show 노트 titles and
 * 태스크, so what was changed offline looks the same everywhere (ADR-0026).
 *
 * `notes:get` is left as the server has it: only the 노트's own editor reads
 * it, and compares the two. So is a 태스크's detail, which its editors do too.
 * An export from this device adds both itself (`deviceSource`).
 */

import { getFunctionName, type FunctionReference, type FunctionReturnType } from "convex/server";
import { api } from "../../../convex/_generated/api";
import type { Overlay } from "../query-cache";
import type { ValueEdit } from "./outbox";
import { withChange, type TaskValues } from "./task-change";

/** The edits laid over a result. */
interface Unsent {
  /** By 노트. */
  titles: ReadonlyMap<string, string>;
  /** Oldest first. */
  taskChanges: readonly ValueEdit[];
}

const withTitles = <T extends { title: string | null }>(items: T[], { titles }: Unsent, idOf: (item: T) => string): T[] =>
  titles.size === 0
    ? items
    : items.map((item) => {
        const title = titles.get(idOf(item));
        return title === undefined ? item : { ...item, title };
      });

const byId = (note: { _id: string }) => note._id;

const changed = <T extends TaskValues & { _id: string }>(task: T, { taskChanges }: Unsent): T =>
  taskChanges.reduce((task, { taskId, change }) => (taskId === task._id ? withChange(task, change) : task), task);

const changedAll = <T extends TaskValues & { _id: string }>(tasks: T[], unsent: Unsent): T[] =>
  unsent.taskChanges.length === 0 ? tasks : tasks.map((task) => changed(task, unsent));

/** What to do with the results of each query that shows titles or 태스크, by its name. */
const OVERLAYS = new Map([
  lay(api.tree.get, (tree, unsent) => ({ ...tree, notes: withTitles(tree.notes, unsent, byId) })),
  lay(api.search.palette, ({ notes, tasks }, unsent) => ({
    notes: withTitles(notes, unsent, byId),
    tasks: changedAll(
      tasks.map((task) => ({ ...task, dueDate: task.dueDate ?? undefined })),
      unsent,
    ).map((task) => ({ ...task, dueDate: task.dueDate ?? null })),
  })),
  lay(api.notes.searchTitles, (notes, unsent) => withTitles(notes, unsent, byId)),
  lay(api.notes.trashed, (notes, unsent) => withTitles(notes, unsent, byId)),
  lay(api.notes.linkTargets, (targets, unsent) =>
    targets.map((target) => {
      const isGone = target.title === null;
      return isGone ? target : withTitles([target], unsent, ({ noteId }) => noteId)[0];
    }),
  ),
  lay(api.notes.backlinks, (found, unsent) => ({
    ...found,
    links: withTitles(found.links, unsent, ({ noteId }) => noteId),
  })),

  // One that joins a list by its edit is not in the answer to add from.
  lay(api.tasks.list, (tasks, unsent, { status, dueDate }) =>
    changedAll(tasks, unsent).filter(
      (task) => (status === undefined || task.status === status) && (dueDate === undefined || task.dueDate === dueDate),
    ),
  ),
  lay(api.tasks.forNote, (tasks, unsent) => changedAll(tasks, unsent)),
  lay(api.tasks.trashed, (tasks, unsent) => changedAll(tasks, unsent)),
  lay(api.tasks.lookup, (found, unsent) =>
    found.map((item) => (item.task ? { ...item, task: changed(item.task, unsent) } : item)),
  ),
  lay(api.tasks.get, (page, unsent) => ({
    ...page,
    task: changed(page.task, unsent),
    parent: page.parent && changed(page.parent, unsent),
    duplicateOf: page.duplicateOf && changed(page.duplicateOf, unsent),
    blockers: changedAll(page.blockers, unsent),
    children: changedAll(page.children, unsent),
  })),
  lay(api.projects.get, (page, unsent) => ({
    ...page,
    rows: page.rows.map((row) => ({ ...row, task: changed(row.task, unsent) })),
  })),
  lay(api.calendar.range, ({ dailyNotes, tasks }, unsent, { from, to }) => {
    const known = new Set<string>(tasks.map(byId));
    const joining = unsent.taskChanges.flatMap(({ taskId, seen: { title, status, isInTrash }, change }) => {
      if (change.kind !== "dueDate" || change.to === null || status === null) return [];
      if (isInTrash || known.has(taskId)) return [];
      known.add(taskId);
      // The edit does not say which 프로젝트 it is in: the server's answer will.
      return [{ _id: taskId, title, status, dueDate: change.to, projectId: undefined }];
    });
    const isIn = (dueDate: string | undefined) => dueDate !== undefined && dueDate >= from && dueDate <= to;
    return { dailyNotes, tasks: changedAll([...tasks, ...joining], unsent).filter((task) => isIn(task.dueDate)) };
  }),
]);

type Lay<Q extends FunctionReference<"query">> = (
  value: NonNullable<FunctionReturnType<Q>>,
  unsent: Unsent,
  args: Q["_args"],
) => FunctionReturnType<Q>;

function lay<Q extends FunctionReference<"query">>(
  query: Q,
  overlay: Lay<Q>,
): [string, (value: unknown, unsent: Unsent, args: unknown) => unknown] {
  return [getFunctionName(query), overlay as (value: unknown, unsent: Unsent, args: unknown) => unknown];
}

export function overlayOf(unsent: Unsent): Overlay {
  const isNothing = unsent.titles.size === 0 && unsent.taskChanges.length === 0;
  return (name, value, args) => {
    const overlay = OVERLAYS.get(name);
    if (isNothing || !overlay || value === undefined || value === null) return value;
    return overlay(value, unsent, args) as typeof value;
  };
}
