/**
 * Lays unsent edits over the results of the queries that show 노트 titles,
 * 태스크 and 첨부, so what was made or changed offline looks the same everywhere
 * (ADR-0026). What the server has not made yet has no result to lay over, and
 * is answered for here.
 *
 * `notes:get` keeps the title the server has: only the 노트's own editor reads
 * it, and compares the two. So is a 태스크's detail, which its editors do too.
 * An export from this device adds both itself (`deviceSource`).
 */

import { type FunctionReference, type FunctionReturnType, getFunctionName } from "convex/server";
import { api } from "../../../convex/_generated/api.js";
import type { Doc, Id } from "../../../convex/_generated/dataModel.js";
import { changedHabit, newHabit, weekStart } from "../../../convex/habit.ts";
import type { Habit } from "../../../convex/habits.ts";
import { TRASH_RETENTION_MS } from "../../../convex/limits.ts";
import { EMPTY_DOC, FIRST_VERSION } from "../../../convex/noteDoc.ts";
import { isClosed } from "../../../convex/taskStatus.ts";
import { NO_URL } from "../attachment-files.ts";
import type { Overlay } from "../query-cache.tsx";
import type {
  HabitCheck,
  HabitEdit,
  MoveEdit,
  NewAttachment,
  NewDay,
  NewEdit,
  NewNote,
  NewTask,
  NoteProjectEdit,
  NoteTrash,
  TaskTrash,
  TrashEdit,
  TrashedNote,
  ValueEdit,
} from "./edits.ts";
import { isLocalId, type Names, nameOf } from "./names.ts";
import { type TaskValues, withChange } from "./task-change.ts";

/** What the queries do not know of yet. The outbox keeps it. */
export interface Unsent {
  /** The titles not yet answered for, by 노트. */
  titles: ReadonlyMap<string, string>;
  /** The changes to values of 태스크 not yet answered for, oldest first. */
  taskChanges: readonly ValueEdit[];
  /** What was made, by local id, oldest first. */
  made: ReadonlyMap<string, NewEdit>;
  moves: ReadonlyMap<string, MoveEdit>;
  /** The 프로젝트 노트 were put in, by 노트. */
  noteProjects: ReadonlyMap<string, NoteProjectEdit>;
  /** By 노트 or 태스크. */
  trashes: ReadonlyMap<string, TrashEdit>;
  /** The changes to 습관 not yet answered for, by key, oldest first. */
  habits: ReadonlyMap<string, HabitEdit>;
  /** The last 체크 not yet answered for of each 습관 and day. */
  habitChecks: ReadonlyMap<string, HabitCheck>;
  /** The 태스크 made since the app opened whose checkbox is in a 노트 body the server does not have yet. */
  arriving: readonly NewTask[];
  /** The real ids of what was made here, by local id. */
  names: Names;
}

type Note = Doc<"notes">;
type Task = Doc<"tasks">;

const withTitles = <T extends { title: string | null }>(items: T[], { titles }: Unsent, idOf: (item: T) => string): T[] =>
  titles.size === 0
    ? items
    : items.map((item) => {
        const title = titles.get(idOf(item));
        return title === undefined ? item : { ...item, title };
      });

const byId = (item: { _id: string }) => item._id;
const byNote = (item: { noteId: string }) => item.noteId;

const changed = <T extends TaskValues & { _id: string }>(task: T, { taskChanges }: Unsent): T =>
  taskChanges.reduce(
    (sofar, { taskId, change, duplicate }) => (taskId === sofar._id ? withChange(sofar, change, duplicate) : sofar),
    task,
  );

const changedAll = <T extends TaskValues & { _id: string }>(tasks: T[], unsent: Unsent): T[] =>
  unsent.taskChanges.length === 0 ? tasks : tasks.map((task) => changed(task, unsent));

/** Each in the 프로젝트 it was put in since. */
const inProjects = <T extends { _id: string; projectId?: Id<"projects"> }>(notes: T[], { noteProjects }: Unsent): T[] =>
  noteProjects.size === 0
    ? notes
    : notes.map((note) => {
        const edit = noteProjects.get(note._id);
        return edit === undefined ? note : { ...note, projectId: edit.to?.id };
      });

/** The server fills in whose it is. No screen reads it. */
const NOBODY = "" as Id<"users">;

/** A 노트 made here, as the server will have it. */
export function noteOf(edit: NewNote | NewDay): Note {
  const { noteId: _id, at } = edit;
  const base = { _id, _creationTime: at, userId: NOBODY, tags: [], linkedNoteIds: [], updatedAt: at };
  return edit.kind === "newDay"
    ? { ...base, title: edit.date, isDailyNote: true, dailyNoteDate: edit.date }
    : { ...base, title: edit.title, isDailyNote: false, folderId: edit.folderId ?? undefined };
}
/** An 첨부 made here, whose file is on this device. */
export function attachmentOf({ attachmentId: _id, fileName, mimeType, size, imageSize }: NewAttachment) {
  return { _id, fileName, mimeType, size, url: NO_URL, imageSize };
}
/** The body of a 노트 made here. */
export const NEW_BODY = { doc: EMPTY_DOC, version: FIRST_VERSION };

const madeNotes = ({ made }: Unsent): Note[] =>
  [...made.values()].flatMap((edit) => (edit.kind === "newNote" || edit.kind === "newDay" ? [noteOf(edit)] : []));

/** A 태스크 made here, as the lists show it. */
export function taskOf({ taskId: _id, at, task: { project, parent, status = "todo", ...values } }: NewTask): Task {
  return {
    ...{ _id, _creationTime: at, userId: NOBODY, tags: [], sortOrder: at, updatedAt: at, status },
    ...values,
    ...(project && { projectId: project.id }),
    ...(parent && { parentId: parent.id }),
    ...(isClosed(status) && { closedAt: at }),
  };
}
/** The same, as a checkbox looks it up. */
export function lookedUp(edit: NewTask) {
  const { _id, title, status, detail, detailVersion } = taskOf(edit);
  return { taskId: edit.taskId, task: { _id, title, status, detail, detailVersion, detailFolded: false, deleted: false } };
}
const madeTasks = ({ made }: Unsent): NewTask[] =>
  [...made.values()].filter((edit): edit is NewTask => edit.kind === "newTask");

const isTrashed = (id: string, { trashes }: Unsent) => trashes.get(id)?.to === true;
/** Without what was moved to the 휴지통 since. */
const live = <T>(items: T[], unsent: Unsent, idOf: (item: T) => string): T[] =>
  unsent.trashes.size === 0 ? items : items.filter((item) => !isTrashed(idOf(item), unsent));

const notesOf = ({ trashes }: Unsent, to: boolean) =>
  [...trashes.values()].filter((edit): edit is NoteTrash => edit.kind === "noteTrash" && edit.to === to);
const tasksOf = ({ trashes }: Unsent, to: boolean) =>
  [...trashes.values()].filter((edit): edit is TaskTrash => edit.kind === "taskTrash" && edit.to === to);
const restoredTasks = (unsent: Unsent): Task[] => tasksOf(unsent, false).map(({ task: { deletedAt: _, ...task } }) => task);

/** The 노트 the answers may be without: made here, or back from the 휴지통. A 데일리 노트 may be both. */
const joiningNotes = (unsent: Unsent): TrashedNote[] =>
  joinedBy<TrashedNote, TrashedNote>(
    madeNotes(unsent),
    notesOf(unsent, false).map(({ note }) => note),
    byId,
  );

/** `items`, and those of `more` that are not among them. */
function joinedBy<T, M extends T>(items: T[], more: M[], idOf: (item: T) => string): T[] {
  if (more.length === 0) {
    return items;
  }
  const known = new Set(items.map(idOf));
  return [...items, ...more.filter((item) => !known.has(idOf(item)))];
}

/** What the 휴지통 lists, with what went there and without what came `back` since. */
function inTrash<T extends { _id: string; deletedAt: number }, G extends { _id: string }>(
  items: T[],
  gone: { item: G; at: number }[],
  back: string[],
  idOf: (item: T | G) => string = byId,
): (T | (G & { deletedAt: number; purgeAt: number }))[] {
  const known = new Set(items.map(idOf));
  const added = gone.flatMap(({ item, at }) =>
    known.has(idOf(item)) ? [] : [{ ...item, deletedAt: at, purgeAt: at + TRASH_RETENTION_MS }],
  );
  const returned = new Set(back);
  return [...added.reverse(), ...items.filter((item) => !returned.has(idOf(item)))];
}

/** One made here for a day goes by another id than the server's of that day, which it becomes. */
const byDay = ({ _id, dailyNoteDate }: Pick<TrashedNote, "_id" | "dailyNoteDate">) => dailyNoteDate ?? _id;

const madeHabits = ({ made }: Unsent): Habit[] =>
  [...made.values()].flatMap((edit) =>
    edit.kind === "newHabit" ? [{ _id: edit.habitId, ...newHabit(edit.habit, edit.today) }] : [],
  );

/** `checks` as the 체크 not sent yet leave them, of those `isAsked`. */
function checked<T extends { habitId: string; date: string }>(
  checks: T[],
  { habitChecks }: Pick<Unsent, "habitChecks">,
  isAsked: (edit: HabitCheck) => boolean,
): (T | HabitCheck)[] {
  const mine = [...habitChecks.values()].filter(isAsked);
  if (mine.length === 0) {
    return checks;
  }
  const isOf = (edit: HabitCheck, { habitId, date }: T) => edit.habitId === habitId && edit.date === date;
  return [...checks.filter((check) => !mine.some((edit) => isOf(edit, check))), ...mine.filter(({ isDone }) => isDone)];
}

type WeekChecks = FunctionReturnType<typeof api.habits.week>;
/** What `habits:week` answers for the week that starts on `from`, with the 체크 not sent yet. */
export const withUnsentChecks = (checks: WeekChecks, unsent: Pick<Unsent, "habitChecks">, from: string): WeekChecks =>
  checked(checks, unsent, ({ date }) => weekStart(date) === from).map(({ habitId, date }) => ({ habitId, date }));

type TrashedNotes = FunctionReturnType<typeof api.notes.trashed>;
function notesInTrash(notes: TrashedNotes, unsent: Unsent): TrashedNotes {
  const gone = notesOf(unsent, true).map(({ note: { _id, title, isDailyNote, ...note }, at }) => ({
    item: {
      _id,
      title,
      isDailyNote,
      dailyNoteDate: note.dailyNoteDate,
      folderId: note.folderId,
      projectId: note.projectId,
    },
    at,
  }));
  const back = notesOf(unsent, false).map(({ note }) => byDay(note));
  return inProjects(withTitles(inTrash(notes, gone, back, byDay), unsent, byId), unsent);
}

/** The days with a 데일리 노트. One made here for a day that has one becomes that one. */
function withDays(days: { _id: Id<"notes">; date: string }[], unsent: Unsent): typeof days {
  const mine = joiningNotes(unsent).flatMap(({ _id, dailyNoteDate: date }) => (date === undefined ? [] : [{ _id, date }]));
  const all = joinedBy(live(days, unsent, byId), live(mine, unsent, byId), ({ date }) => date);
  return mine.length === 0 ? all : all.sort((a, b) => b.date.localeCompare(a.date));
}

const matches = (title: string, query: string) => title.toLowerCase().includes(query.trim().toLowerCase());
const summaryOf = ({ _id, title, number, status, deletedAt }: Task) => ({
  _id,
  title,
  number,
  status,
  deleted: deletedAt !== undefined,
});

function parentSummary(parent: NonNullable<NewTask["task"]["parent"]>, made: Unsent["made"]) {
  const own = made.get(parent.id);
  const { title, status } = own?.kind === "newTask" ? taskOf(own) : parent;
  return { _id: parent.id, title, number: undefined, status, deleted: false };
}

/** The page of a 태스크 made here, whose 상위 may be one of `made`. */
export function taskPageOf(edit: NewTask, made: Unsent["made"] = new Map()) {
  const { project, parent } = edit.task;
  return {
    task: taskOf(edit),
    project: project ? { _id: project.id, name: project.name } : null,
    followedProject: null,
    parent: parent ? parentSummary(parent, made) : null,
    ...{ duplicateOf: null, blockers: [], children: [] },
  };
}

/** What to do with the results of each query that shows titles or 태스크, by its name. */
const OVERLAYS = new Map([
  lay(api.tree.get, (tree, unsent) => {
    const { moves } = unsent;
    const mine = joiningNotes(unsent).flatMap(({ _id, title, folderId, projectId, isDailyNote }) =>
      isDailyNote ? [] : [{ _id, title, folderId, projectId }],
    );
    const notes = withTitles(live(joinedBy(tree.notes, mine, byId), unsent, byId), unsent, byId).map((note) => {
      const move = moves.get(note._id);
      return move ? { ...note, folderId: move.to?.id } : note;
    });
    return { ...tree, notes: inProjects(notes, unsent) };
  }),
  lay(api.noteProjects.list, (list, unsent, { projectId }) => {
    // Of a 노트 in more than one of these, the last tells the most.
    const mine = [
      ...[...unsent.noteProjects.values()].map(({ noteId: _id, title, updatedAt }) => ({ _id, title, updatedAt })),
      ...notesOf(unsent, false).map(({ note, at }) => ({ ...note, updatedAt: at })),
      ...madeNotes(unsent),
    ];
    const isHere = (note: { _id: string; projectId?: string }) =>
      (unsent.noteProjects.has(note._id) ? unsent.noteProjects.get(note._id)?.to?.id : note.projectId) === projectId;
    const joining = mine.filter(isHere).map(({ _id, title, updatedAt }) => ({ _id, title, updatedAt }));
    const staying = list.notes.filter(({ _id }) => isHere({ _id, projectId }));
    const all = joinedBy(staying, [...new Map(joining.map((note) => [note._id, note])).values()], byId);
    const notes = withTitles(live(all, unsent, byId), unsent, byId);
    return { ...list, notes: joining.length === 0 ? notes : notes.sort((a, b) => b.updatedAt - a.updatedAt) };
  }),
  // The 태그 of a body not sent yet are laid over it by `useTaggedNotes`.
  lay(api.tags.list, (tagged, unsent) => ({
    ...tagged,
    notes: withTitles(live(tagged.notes, unsent, byId), unsent, byId),
  })),
  // The links of a body not sent yet are not there, as they are not among the 백링크, nor those of one on its way
  // back from the 휴지통. The 태그 written here are laid over by the screen.
  lay(api.noteGraph.get, (graph, unsent) => {
    const mine = joiningNotes(unsent).map(({ _id, title, isDailyNote, projectId }) => ({
      _id,
      title,
      isDailyNote,
      projectId,
      tags: [],
      links: [],
    }));
    const notes = withTitles(live(joinedBy(graph.notes, mine, byId), unsent, byId), unsent, byId);
    return { ...graph, notes: inProjects(notes, unsent) };
  }),
  lay(api.dailyNotes.list, withDays),
  lay(api.favorites.list, (favorites, unsent) =>
    favorites.map((favorite) => {
      if (favorite.kind === "project") {
        return favorite;
      }
      const { id, title, isHidden } = favorite;
      return { ...favorite, title: unsent.titles.get(id) ?? title, isHidden: unsent.trashes.get(id)?.to ?? isHidden };
    }),
  ),
  lay(api.search.palette, ({ notes, tasks }, unsent, { query }) => {
    const text = query.trim();
    const place = (note: Note) => note.dailyNoteDate ?? null;
    const mine = withTitles(madeNotes(unsent), unsent, byId)
      .filter(({ title }) => matches(title, text))
      .map((note) => ({ _id: note._id, title: note.title, place: place(note), excerpt: null }))
      .reverse();
    const mineToDo = text === "" ? [] : changedAll(madeTasks(unsent).map(taskOf), unsent);
    return {
      notes: live([...mine, ...withTitles(notes, unsent, byId)], unsent, byId),
      tasks: live(
        [
          ...mineToDo
            .filter(({ title }) => matches(title, text))
            .map(({ _id, title, status, linkedNoteId, dueDate, dueTime }) => ({
              ...{ _id, title, status, noteId: linkedNoteId ?? null, dueDate, dueTime, excerpt: null },
            })),
          ...changedAll(
            tasks.map((task) => ({ ...task, dueDate: task.dueDate ?? undefined, dueTime: task.dueTime ?? undefined })),
            unsent,
          ),
        ],
        unsent,
        byId,
      ).map((task) => ({ ...task, dueDate: task.dueDate ?? null, dueTime: task.dueTime ?? null })),
    };
  }),
  lay(api.notes.searchTitles, (notes, unsent, { query }) => {
    const mine = withTitles(madeNotes(unsent), unsent, byId).filter(({ title }) => matches(title, query));
    return live(
      [...mine.reverse().map(({ _id, title }) => ({ _id, title })), ...withTitles(notes, unsent, byId)],
      unsent,
      byId,
    );
  }),
  lay(api.notes.trashed, notesInTrash),
  lay(
    api.notes.linkTargets,
    (targets, unsent, { noteIds }) => {
      const mine = new Map(madeNotes(unsent).map(({ _id, title }) => [_id as string, title]));
      const back = new Map(notesOf(unsent, false).map(({ noteId, note }) => [noteId as string, note.title]));
      const own = (noteId: string) => ({ noteId, title: mine.get(noteId) ?? null });
      const found = new Map(targets.map((target) => [target.noteId, target]));
      const asked = localsOf(noteIds ?? [...mine.keys()], unsent, own, (id, noteId) => {
        const target = found.get(id);
        return target && { ...target, noteId };
      });
      return [...targets, ...asked].map((target) => {
        const id = nameOf(unsent.names, target.noteId);
        const title = isTrashed(id, unsent) ? null : (target.title ?? back.get(id) ?? null);
        if (title === null) {
          return title === target.title ? target : { ...target, title };
        }
        return withTitles([{ ...target, title }], unsent, () => id)[0];
      });
    },
    () => [],
  ),
  lay(
    api.notes.backlinks,
    (found, unsent) => ({ ...found, links: withTitles(live(found.links, unsent, byNote), unsent, byNote) }),
    ({ noteId }, unsent) => {
      const note = madeNotes(unsent).find(({ _id }) => _id === noteId);
      return note ? { title: unsent.titles.get(noteId) ?? note.title, links: [] } : null;
    },
  ),
  lay(
    api.notes.get,
    (served, unsent) => {
      const [note] = inProjects([served], unsent);
      const trash = unsent.trashes.get(note._id);
      if (trash === undefined || trash.to === (note.deletedAt !== undefined)) {
        return note;
      }
      return { ...note, deletedAt: trash.to ? trash.at : undefined };
    },
    ({ noteId }, unsent) => {
      const note = madeNotes(unsent).find(({ _id }) => _id === noteId);
      // As the server says of an id that is no 노트.
      if (!note) {
        throw new Error("Note not found");
      }
      return note;
    },
  ),
  lay(
    api.notes.getBody,
    (body) => body,
    () => NEW_BODY,
  ),
  lay(
    api.attachments.get,
    (attachment) => attachment,
    ({ attachmentId }, { made }) => {
      const edit = made.get(attachmentId);
      if (edit?.kind !== "newAttachment") {
        return null;
      }
      return attachmentOf(edit);
    },
  ),

  lay(api.habits.list, (habits, unsent) =>
    joinedBy(habits, madeHabits(unsent), byId).map((habit) =>
      [...unsent.habits.values()]
        .filter(({ habitId }) => habitId === habit._id)
        .reduce((sofar, { change, today }) => ({ _id: habit._id, ...changedHabit(sofar, change, today) }), habit),
    ),
  ),
  lay(api.habits.week, (checks, unsent, { from }) => withUnsentChecks(checks, unsent, from)),
  lay(
    api.habits.checksOf,
    (dates, unsent, { habitId, from, to }) =>
      checked(
        dates.map((date) => ({ habitId, date })),
        unsent,
        (edit) => edit.habitId === habitId && edit.date >= from && edit.date <= to,
      ).map(({ date }) => date),
    () => [],
  ),

  // One that joins a list by an edit of its value is not in the answer to add from.
  lay(api.tasks.list, (tasks, unsent, { status, dueDate, linkedDate }) => {
    const mine = [...madeTasks(unsent).map(taskOf).reverse(), ...restoredTasks(unsent)];
    if (mine.length === 0 && unsent.taskChanges.length === 0 && unsent.trashes.size === 0) {
      return tasks;
    }
    const known = new Map<string, { projectId?: Id<"projects">; followedProjectId?: Id<"projects"> }>();
    for (const task of tasks) {
      known.set(task._id, task);
    }
    // The 상위 of one made here was made before it.
    for (const task of [...mine].reverse()) {
      const above = task.projectId ? undefined : known.get(task.parentId ?? "");
      if (!known.has(task._id)) {
        known.set(task._id, { ...task, followedProjectId: above?.projectId ?? above?.followedProjectId });
      }
    }
    const added = mine
      .filter((task) => linkedDate === undefined || task.linkedDate === linkedDate)
      .map((task) => ({ ...task, followedProjectId: known.get(task._id)?.followedProjectId }));
    const listed = new Set(tasks.map(byId));
    const all = [...added.filter(({ _id }) => !listed.has(_id)), ...tasks];
    return changedAll(live(all, unsent, byId), unsent).filter(
      (task) => (status === undefined || task.status === status) && (dueDate === undefined || task.dueDate === dueDate),
    );
  }),
  lay(
    api.tasks.forNote,
    (tasks, unsent, { noteId }) => {
      const mine = [...madeTasks(unsent), ...unsent.arriving].filter(({ task }) => task.linkedNoteId === noteId);
      const added = mine.map(taskOf).map(({ _id, title, status }) => ({ _id, title, status }));
      return changedAll(live(joinedBy(tasks, added, byId), unsent, byId), unsent);
    },
    ({ noteId }, { made }) => (made.has(noteId) ? [] : null),
  ),
  lay(api.tasks.trashed, (tasks, unsent) => {
    const gone = tasksOf(unsent, true).map(({ task, at }) => ({ item: task, at }));
    return changedAll(inTrash(tasks, gone, restoredTasks(unsent).map(byId)), unsent);
  }),
  lay(
    api.tasks.lookup,
    (found, unsent, { taskIds }) => {
      const mine = new Map(madeTasks(unsent).map((edit) => [edit.taskId as string, lookedUp(edit)]));
      const { trashes } = unsent;
      const own = (taskId: string) => mine.get(taskId) ?? { taskId, task: null };
      const answers = new Map(found.map((item) => [item.taskId, item]));
      const asked = localsOf(taskIds ?? [...mine.keys()], unsent, own, (id, taskId) => {
        const item = answers.get(id);
        return item && { ...item, taskId };
      });
      return [...found, ...asked].map((item) => {
        if (!item.task) {
          return item;
        }
        const trash = trashes.get(item.task._id);
        const task = trash ? { ...item.task, deleted: trash.to } : item.task;
        return { ...item, task: changed(task, unsent) };
      });
    },
    () => [],
  ),
  lay(
    api.tasks.get,
    (page, unsent) => {
      const { trashes } = unsent;
      const marked = <T extends { _id: string; deleted: boolean }>(summary: T): T => {
        const trash = trashes.get(summary._id);
        return trash ? { ...summary, deleted: trash.to } : summary;
      };
      const mine = [...madeTasks(unsent).map(taskOf), ...restoredTasks(unsent)];
      const below = mine.filter(({ parentId }) => parentId === page.task._id).map(summaryOf);
      const trash = trashes.get(page.task._id);
      const task = trash ? { ...page.task, deletedAt: trash.to ? (page.task.deletedAt ?? trash.at) : undefined } : page.task;
      const waitsOn = page.task.blockedBy ?? [];
      // One restored here is in no answer the page could have taken it from when it became a 선행 작업.
      const back = restoredTasks(unsent).filter(({ _id }) => waitsOn.includes(_id));
      const blockers = joinedBy(page.blockers, back.map(summaryOf), byId);
      if (blockers !== page.blockers) {
        blockers.sort((a, b) => waitsOn.indexOf(a._id) - waitsOn.indexOf(b._id));
      }
      return {
        ...page,
        task: changed(task, unsent),
        parent: page.parent && changed(marked(page.parent), unsent),
        duplicateOf: page.duplicateOf && changed(marked(page.duplicateOf), unsent),
        blockers: changedAll(blockers.map(marked), unsent),
        children: changedAll(live(joinedBy(page.children, below, byId), unsent, byId), unsent),
      };
    },
    ({ taskId }, unsent) => {
      const edit = unsent.made.get(taskId);
      return edit?.kind === "newTask" ? taskPageOf(edit, unsent.made) : null;
    },
  ),
  lay(
    api.taskEvents.list,
    (events) => events,
    () => [],
  ),
  lay(api.projects.get, (page, unsent) => {
    // The 보드 puts what was changed last first, and so must know of a change before the server does.
    const changedAt = new Map<string, number>();
    for (const { taskId, at = 0 } of unsent.taskChanges) {
      changedAt.set(taskId, Math.max(at, changedAt.get(taskId) ?? 0));
    }
    const latest = (served: Task) => {
      const at = changedAt.get(served._id);
      const task = changed(served, unsent);
      // Its 선행 작업, which no edit here is of, may have changed since.
      return at ? { ...task, updatedAt: Math.max(at, task.updatedAt) } : task;
    };
    const rows = page.rows.map((row) => ({ ...row, task: latest(row.task) }));
    const shown = new Set<string>(rows.map(({ task }) => task._id));
    for (const task of [...restoredTasks(unsent), ...madeTasks(unsent).map(taskOf)]) {
      const isHere = task.projectId ? task.projectId === page.project._id : shown.has(task.parentId ?? "");
      if (!isHere || shown.has(task._id)) {
        continue;
      }
      shown.add(task._id);
      rows.push({ task: latest(task), blocked: false, progress: null });
    }
    return { ...page, rows: live(rows, unsent, ({ task }) => task._id) };
  }),
  lay(api.calendar.range, ({ dailyNotes, tasks }, unsent, { from, to }) => {
    const isIn = (date: string | undefined): date is string => date !== undefined && date >= from && date <= to;
    const mine = [...madeTasks(unsent).map(taskOf), ...restoredTasks(unsent)].map(
      ({ _id, title, status, dueDate, dueTime, projectId }) => ({
        ...{ _id, title, status, dueDate, dueTime, projectId },
      }),
    );
    const joining = unsent.taskChanges.flatMap(({ taskId, seen: { title, status, isInTrash }, change }) => {
      // One whose 시각 alone was changed is among the answer's, or was moved elsewhere since.
      if (change.kind !== "dueDate" || change.to === null || change.to === change.from || status === null || isInTrash) {
        return [];
      }
      // The edit does not say which 프로젝트 it is in: the server's answer will.
      return [
        { _id: taskId, title, status, dueDate: change.to, dueTime: change.time?.to ?? undefined, projectId: undefined },
      ];
    });
    const all = [...new Map([...joining, ...mine, ...tasks].map((task) => [task._id, task])).values()];
    return {
      dailyNotes: withDays(dailyNotes, unsent).filter(({ date }) => isIn(date)),
      tasks: changedAll(live(all, unsent, byId), unsent).flatMap((task) =>
        isIn(task.dueDate) ? [{ ...task, dueDate: task.dueDate }] : [],
      ),
    };
  }),
]);

/**
 * The answers for the local ones among `ids`: the server was asked for the
 * real id of one that has it by now (`named`), and not for one it has not
 * made, which `own` answers for.
 */
function localsOf<T>(
  ids: readonly string[],
  { names }: Unsent,
  own: (id: string) => T,
  named: (realId: string, id: string) => T | undefined,
): T[] {
  return ids.filter(isLocalId).flatMap((id) => {
    const realId = names.get(id);
    return (realId === undefined ? own(id) : named(realId, id)) ?? [];
  });
}

type Lay<Q extends FunctionReference<"query">> = (
  value: NonNullable<FunctionReturnType<Q>>,
  unsent: Unsent,
  args: Q["_args"],
) => FunctionReturnType<Q>;
/** What the server would say of what it has not made yet. Null where it is nothing known here either. */
type Local<Q extends FunctionReference<"query">> = (args: Q["_args"], unsent: Unsent) => FunctionReturnType<Q>;

interface Laying {
  lay: (value: unknown, unsent: Unsent, args: unknown) => unknown;
  local?: (args: unknown, unsent: Unsent) => unknown;
}

function lay<Q extends FunctionReference<"query">>(query: Q, how: Lay<Q>, local?: Local<Q>): [string, Laying] {
  return [getFunctionName(query), { lay: how, local } as Laying];
}

/** `unsent`, where a day made here is in the 휴지통 if the server's of that day is: that is in `trashed`, or was moved there since. */
export function withDaysInTrash(unsent: Unsent, trashed: TrashedNotes): Unsent {
  const rows = notesInTrash(trashed, unsent);
  const found = [...unsent.made.values()].flatMap((edit): NoteTrash[] => {
    const row = edit.kind === "newDay" && rows.find(({ dailyNoteDate }) => dailyNoteDate === edit.date);
    return row ? [{ kind: "noteTrash", noteId: edit.noteId, note: noteOf(edit), to: true, at: row.deletedAt }] : [];
  });
  const trashes = new Map([...found.map((edit) => [edit.noteId, edit] as const), ...unsent.trashes]);
  return found.length === 0 ? unsent : { ...unsent, trashes };
}

export function overlayOf(unsent: Unsent): Overlay {
  const { names, taskChanges, arriving, ...rest } = unsent;
  const isNothing =
    taskChanges.length === 0 && arriving.length === 0 && [names, ...Object.values(rest)].every(({ size }) => size === 0);
  return {
    names,
    shown(name, value, asked, isLocal) {
      const overlay = OVERLAYS.get(name);
      if (!overlay) {
        return value;
      }
      const args = Object.fromEntries(
        Object.entries(asked).map(([arg, given]) => [arg, typeof given === "string" ? nameOf(names, given) : given]),
      );
      const base = isLocal ? overlay.local?.(args, unsent) : value;
      if ((isNothing && !isLocal) || base === undefined || base === null) {
        return base as typeof value;
      }
      return overlay.lay(base, unsent, args) as typeof value;
    },
  };
}
