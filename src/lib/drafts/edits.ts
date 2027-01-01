/**
 * What an edit on its way to the server is (ADR-0026), what became of it, and
 * how two of them stand to each other. outbox.ts keeps and sends them.
 */

import type { Doc, Id } from "../../../convex/_generated/dataModel.js";
import type { MoveResult, NoteMade, TaskMade } from "../../../convex/appliedEdits.ts";
import type { HabitChange, NewHabitValues } from "../../../convex/habit.ts";
import type { ImageSize } from "../../../convex/imageSize.ts";
import { isNoChange, type TaskChange } from "../../../convex/taskChange.ts";
import type { Status, TaskKind } from "../../../convex/taskStatus.ts";
import { localIdsIn, type MadeTable, withIds } from "./names.ts";
import { isMadeOn, joined, type KeptValue } from "./task-change.ts";

/** The body version an edit was made on, and the key of the run of edits made on it. */
export interface Base {
  version: number;
  saveKey: string;
}
export const baseAt = (version: number): Base => ({ version, saveKey: crypto.randomUUID() });

/** `title` names the copy, should the 노트 be gone. */
export interface BodyEdit {
  kind: "body";
  noteId: Id<"notes">;
  title: string;
  base: Base;
  doc: string;
}
/** `from` is null in one kept by an app that did not note it. */
export interface TitleEdit {
  kind: "title";
  noteId: Id<"notes">;
  from: string | null;
  to: string;
}

/** The 태스크 as it was shown when it was edited, to show and tell of the edit by. */
export interface SeenTask {
  title: string;
  /** Null in one kept by an app that did not note it. */
  status: Status | null;
  isInTrash: boolean;
}
/** What a 태스크 closed as a 중복 is one of. Null where that was never said. */
export interface Duplicate {
  of: Id<"tasks"> | null;
}
/** `at` is when the 사용자 made it. An app from before did not keep that. */
export interface ValueEdit {
  kind: "task";
  taskId: Id<"tasks">;
  seen: SeenTask;
  change: TaskChange;
  at?: number;
  /** With a change to `canceled` that closes the 태스크 as the 중복 it was. */
  duplicate?: Duplicate;
}
export interface DetailEdit {
  kind: "detail";
  taskId: Id<"tasks">;
  seen: SeenTask;
  base: Base;
  doc: string;
}

/** These make what their id, a local one, stands for. One that was made without something has the real one. `at` is when the 사용자 did. */
export interface NewNote {
  kind: "newNote";
  noteId: Id<"notes">;
  title: string;
  folderId: Id<"folders"> | null;
  at: number;
}
/** The 데일리 노트 of `date`. The server may have one already, and then gives that. */
export interface NewDay {
  kind: "newDay";
  noteId: Id<"notes">;
  date: string;
  at: number;
}
export interface NewTask {
  kind: "newTask";
  taskId: Id<"tasks">;
  task: NewTaskValues;
  at: number;
}
export interface NewTaskValues {
  title: string;
  status?: Status;
  detail?: string;
  dueDate?: string;
  /** Only with a `dueDate`. */
  dueTime?: string;
  kind?: TaskKind;
  project?: { id: Id<"projects">; name: string };
  /** The 상위 태스크, as it was shown. */
  parent?: { id: Id<"tasks">; title: string; status: Status };
  linkedNoteId?: Id<"notes">;
  /** Of the 데일리 노트 it is made in. The server goes by the 노트. */
  linkedDate?: string;
}
/** An 첨부 whose file is on this device, to be uploaded. `attachmentId` is a local id until then. */
export interface NewAttachment {
  kind: "newAttachment";
  attachmentId: Id<"attachments">;
  /** The 노트 it was put into. Null once that was given up. */
  noteId: Id<"notes"> | null;
  fileName: string;
  mimeType: string;
  size: number;
  /** Of an image this browser could draw. */
  imageSize?: ImageSize;
  /** The uploaded file, which the server has yet to make an 첨부 of. */
  storageId: Id<"_storage"> | null;
  at: number;
}
/** A 습관 that starts on `today`, the day it was made. */
export interface NewHabit {
  kind: "newHabit";
  habitId: Id<"habits">;
  habit: NewHabitValues;
  today: string;
}
export type NewEdit = NewNote | NewDay | NewTask | NewAttachment | NewHabit;

/** `name` is what the 습관 was called when it was changed, on the day `today`. The last to arrive stays, whoever's it is. */
export interface HabitEdit {
  kind: "habit";
  habitId: Id<"habits">;
  name: string;
  change: HabitChange;
  today: string;
}
/** The 체크 of one 습관 on one day. Here too the last to arrive stays. */
export interface HabitCheck {
  kind: "habitCheck";
  habitId: Id<"habits">;
  name: string;
  date: string;
  isDone: boolean;
}

/** Where a 노트 is filed. Null is root. */
export type Place = { id: Id<"folders">; name: string } | null;
export interface MoveEdit {
  kind: "move";
  noteId: Id<"notes">;
  title: string;
  from: Place;
  to: Place;
}

/** The 프로젝트 a 노트 is in. Null is none. */
export type InProject = { id: Id<"projects">; name: string } | null;
/** `updatedAt` is the 노트's: this is no edit of it. */
export interface NoteProjectEdit {
  kind: "noteProject";
  noteId: Id<"notes">;
  title: string;
  from: InProject;
  to: InProject;
  updatedAt: number;
}

/** A 노트 and a 태스크 as the lists they leave and join show them. */
export type TrashedNote = Pick<Doc<"notes">, "_id" | "title" | "isDailyNote" | "dailyNoteDate" | "folderId" | "projectId">;
export type TrashedTask = Doc<"tasks">;
/** To the 휴지통, at the time `at`, or (`to` is false) back from it. */
export interface NoteTrash {
  kind: "noteTrash";
  noteId: Id<"notes">;
  note: TrashedNote;
  to: boolean;
  at: number;
  /** Of a 데일리 노트 the server had not answered for: it may have had that day's in the 휴지통 all along. */
  isPlaceUnknown?: boolean;
}
export interface TaskTrash {
  kind: "taskTrash";
  taskId: Id<"tasks">;
  task: TrashedTask;
  to: boolean;
  at: number;
}
export type TrashEdit = NoteTrash | TaskTrash;

export type NoteEdit = BodyEdit | TitleEdit | NewNote | NewDay | MoveEdit | NoteProjectEdit | NoteTrash;
export type TaskEdit = ValueEdit | DetailEdit | NewTask | TaskTrash;
export type OfHabit = NewHabit | HabitEdit | HabitCheck;
export type Edit = NoteEdit | TaskEdit | OfHabit | NewAttachment;

/** Why an edit needs the 사용자: until then it stays here. */
export type Trouble =
  | { kind: "tooLarge" }
  /** The server failed on it, and on every retry. */
  | { kind: "failed" }
  /** The file to upload is no longer on this device. */
  | { kind: "fileLost" }
  /** The 노트 was given `title` elsewhere first. */
  | { kind: "titleKept"; title: string }
  /** The 노트 it is of was deleted for good elsewhere. */
  | { kind: "noteGone" }
  /** The 노트 was moved to `folder` elsewhere first. */
  | { kind: "moveKept"; folder: Place }
  /** The 폴더 the 노트 was to go to was deleted elsewhere. */
  | { kind: "folderGone" }
  /** The 노트 was put in `project` elsewhere first. */
  | { kind: "projectKept"; project: InProject }
  /** The 프로젝트 the 노트 was to go in was deleted, or put in 보관, elsewhere. */
  | { kind: "projectGone" }
  /** The 태스크 was given `value` elsewhere first. */
  | { kind: "taskKept"; value: KeptValue }
  /** The 태스크 was deleted for good elsewhere. */
  | { kind: "taskGone" }
  /** The 태스크 has the edit, but was moved to the 휴지통 elsewhere. */
  | { kind: "inTrash" }
  /** It was made, without what is no longer there to make it in or under. */
  | { kind: "madeWithout"; without: Without[] };
export type Without = (NoteMade | TaskMade)["without"][number];
const TRIED_AGAIN = ["tooLarge", "failed", "fileLost"] as const satisfies readonly Trouble["kind"][];
/** The server's word on an edit, which lasts across restarts. The other troubles are tried again. */
export type Answered = Exclude<Trouble, { kind: (typeof TRIED_AGAIN)[number] }>;
export const isAnswered = (trouble: Trouble | null): trouble is Answered =>
  trouble !== null && !(TRIED_AGAIN as readonly Trouble["kind"][]).includes(trouble.kind);

export const placeOf = (folder: Extract<MoveResult, { status: "kept" }>["folder"]): Place =>
  folder && { id: folder._id, name: folder.name };

/** What each kind of edit that makes something makes, and where it has the local id of that. */
export const MAKES = {
  newNote: { id: "noteId", table: "notes" },
  newDay: { id: "noteId", table: "notes" },
  newTask: { id: "taskId", table: "tasks" },
  newAttachment: { id: "attachmentId", table: "attachments" },
  newHabit: { id: "habitId", table: "habits" },
} as const satisfies Record<NewEdit["kind"], { id: string; table: MadeTable }>;
export const isMaking = (edit: Edit): edit is NewEdit => edit.kind in MAKES;
const isPlacing = (edit: Edit): edit is MoveEdit | NoteProjectEdit => edit.kind === "move" || edit.kind === "noteProject";
const isTrashing = (edit: Edit): edit is TrashEdit => edit.kind === "noteTrash" || edit.kind === "taskTrash";
export const isOfNote = (edit: Edit): edit is NoteEdit => "noteId" in edit && edit.kind !== "newAttachment";
export const isOfTask = (edit: Edit): edit is TaskEdit => "taskId" in edit;
export const isOfHabit = (edit: Edit): edit is OfHabit => "habitId" in edit;
/** The 노트, 태스크, 첨부 or 습관 an edit is of. */
export function subjectOf(edit: Edit): string {
  if (edit.kind === "newAttachment") {
    return edit.attachmentId;
  }
  if (isOfHabit(edit)) {
    return edit.habitId;
  }
  return isOfNote(edit) ? edit.noteId : edit.taskId;
}

/** What an edit is of: the one text or value it changes. */
export function slotOf(edit: Edit): string {
  if (edit.kind === "habitCheck") {
    return `${edit.kind} ${edit.habitId} ${edit.date}`;
  }
  if (edit.kind !== "task") {
    return `${edit.kind} ${subjectOf(edit)}`;
  }
  const { change } = edit;
  return `task ${edit.taskId} ${change.kind}${"id" in change ? ` ${change.id}` : ""}`;
}

/** What the edits sent in the order made share. The order of a list depends on what is in it. */
const laneOf = (edit: Edit) => (edit.kind === "task" && "id" in edit.change ? `criteria ${edit.taskId}` : slotOf(edit));

/**
 * Whether `next` must wait until `edit`, made before it, is answered. What was
 * written before a 노트 went to the 휴지통 goes with it: arriving after, it
 * would go into a 충돌 사본.
 */
export const mustFollow = (next: Edit, edit: Edit): boolean =>
  laneOf(next) === laneOf(edit) || ((isTrashing(next) || isTrashing(edit)) && subjectOf(next) === subjectOf(edit));

/** Whether `next` goes on from `edit`, so that it can stand for both. */
export function isSameRun(next: Edit, edit: Edit): boolean {
  if (slotOf(next) !== slotOf(edit)) {
    return false;
  }
  if (next.kind === "task" && edit.kind === "task") {
    return isMadeOn(next.change, edit.change);
  }
  if (isPlacing(next) && isPlacing(edit)) {
    return next.from?.id === edit.to?.id;
  }
  // What a 습관 is from now on depends on the day it was changed.
  if (next.kind === "habit" && edit.kind === "habit") {
    return next.today === edit.today;
  }
  return !("base" in next && "base" in edit) || next.base.saveKey === edit.base.saveKey;
}

/** `next`, which goes on from `edit`, made to stand for both. Null when the two together change nothing. */
export function mergedInto<E extends Edit>(next: E, edit: Edit): E | null {
  if (next.kind === "title" && edit.kind === "title") {
    return { ...next, from: edit.from };
  }
  if (isPlacing(next) && isPlacing(edit)) {
    return edit.from?.id === next.to?.id ? null : { ...next, from: edit.from };
  }
  if (next.kind === "task" && edit.kind === "task") {
    const change = joined(edit.change, next.change);
    return isNoChange(change) ? null : { ...next, change };
  }
  if (edit.kind === "noteTrash" && edit.isPlaceUnknown) {
    return { ...next, isPlaceUnknown: true };
  }
  if (next.kind === "habit" && edit.kind === "habit") {
    return { ...next, name: edit.name, change: { ...edit.change, ...next.change } };
  }
  // There and back again.
  if (next.kind === "habitCheck" && edit.kind === "habitCheck") {
    return next.isDone === edit.isDone ? next : null;
  }
  if (isTrashing(next) && isTrashing(edit)) {
    return next.to === edit.to ? next : null;
  }
  return next;
}

const localIds = new WeakMap<Edit, string[]>();
/** The local ids an edit points at. Not the one it makes. */
export function pointsAt(edit: Edit): string[] {
  const known = localIds.get(edit);
  if (known) {
    return known;
  }
  const own = isMaking(edit) ? subjectOf(edit) : null;
  const found = localIdsIn(JSON.stringify(edit)).filter((id) => id !== own);
  localIds.set(edit, found);
  return found;
}

/**
 * `edit` with each local id it points at replaced by what `idOf` says it goes
 * by. Where that is nothing, a link or a checkbox stands alone, an 첨부 is
 * said to be missing, and a new 태스크 is made without.
 */
export function renamed<E extends Edit>(edit: E, idOf: (localId: string) => string | null): E {
  if (pointsAt(edit).length === 0) {
    return edit;
  }
  // A document is kept as text, inside which ids are quoted anew.
  const text = (value: unknown) => (typeof value === "string" ? withIds(value, idOf) : value);
  const own = isMaking(edit) ? subjectOf(edit) : null;
  const next = JSON.parse(withIds(JSON.stringify(edit), (id) => (id === own ? id : idOf(id)))) as E;
  if ("doc" in next) {
    return { ...next, doc: text(next.doc) };
  }
  if (next.kind !== "newTask") {
    return next;
  }
  const parent = next.task.parent?.id ? next.task.parent : undefined;
  const values = Object.entries({ ...next.task, parent, detail: text(next.task.detail) });
  return { ...next, task: Object.fromEntries(values.filter(([, value]) => value !== null && value !== undefined)) };
}
