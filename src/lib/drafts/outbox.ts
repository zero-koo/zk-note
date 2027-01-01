/**
 * Edits of 노트 and 태스크 on their way to the server (ADR-0026). A view puts
 * its edits here and never sends one itself. Each is written to this device at
 * once, sent when typing pauses, and kept until the server has answered it,
 * across restarts. The server applies an edit's key once, so one whose answer
 * was lost is simply sent again.
 *
 * What makes that safe is that an edit handed to the server is never changed:
 * later typing goes into a new edit behind it, and none is sent while the disk
 * may hold it as it was before: a restart would then go on from that. After a restart every edit
 * found may have been sent, so none of them is changed either.
 *
 * Edits of one body that follow from each other share a `saveKey`. When one
 * is saved, those behind it move on to the version it made. An edit from
 * another tab or an earlier app shares no key and never moves: on a changed
 * 노트 it goes into a 충돌 사본 rather than over what it never saw. Details of
 * a 태스크 do the same, but need not move: the server takes a run it knows.
 * A 태스크's other values each name the value they were changed from.
 * Each tab sends only the edits of the lists it holds (lists.ts).
 *
 * What is made here goes by a local id until the server answers with its own
 * (names.ts). The pair is written down before the edit that made it is let go,
 * and every edit still here is given the real id. Whoever still has the local
 * one, a screen or an open editor, may go on using it here.
 *
 * The file of a new 첨부 is on this device before its edit is, and until that
 * is let go. Files go up one at a time, beside the other edits rather than in
 * line with them: only what shows the 첨부 waits for it.
 */

import type { Doc, Id } from "../../../convex/_generated/dataModel.js";
import type {
  AttachmentMade,
  BodyResult,
  DetailResult,
  MoveResult,
  NoteMade,
  NoteProjectResult,
  TaskMade,
  TaskResult,
  TitleResult,
  TrashResult,
} from "../../../convex/appliedEdits.ts";
import type { HabitChange, NewHabitValues } from "../../../convex/habit.ts";
import type { ImageSize } from "../../../convex/imageSize.ts";
import { BODY_MAX_BYTES, docBytes, docTaskIds, parseDoc } from "../../../convex/noteDoc.ts";
import { isNoChange, type TaskChange } from "../../../convex/taskChange.ts";
import { mimeTypeOf, UnreachedError } from "../upload-file.ts";
import {
  type Answered,
  type Base,
  type BodyEdit,
  baseAt,
  type DetailEdit,
  type Duplicate,
  type Edit,
  type HabitCheck,
  type HabitEdit,
  type InProject,
  isAnswered,
  isMaking,
  isOfTask,
  isSameRun,
  MAKES,
  type MoveEdit,
  mergedInto,
  mustFollow,
  type NewAttachment,
  type NewDay,
  type NewEdit,
  type NewHabit,
  type NewNote,
  type NewTask,
  type NewTaskValues,
  type NoteProjectEdit,
  type Place,
  placeOf,
  pointsAt,
  renamed,
  type SeenTask,
  slotOf,
  subjectOf,
  type TitleEdit,
  type TrashEdit,
  type TrashedNote,
  type TrashedTask,
  type Trouble,
  type ValueEdit,
  type Without,
} from "./edits.ts";
import { claimLists, LEGACY } from "./lists.ts";
import { isLocalId, type MadeTable, type Names, nameOf, newLocalId } from "./names.ts";
import type { Unsent } from "./overlay.ts";
import type { DraftStorage } from "./storage.ts";
import { digest, MADE_PREFIX, parseEdit, parseLegacyDraft, parseMade, storedEdit, storedMade } from "./stored.ts";
import { isSameValue, joined, type KeptValue, madeOver, onTopOf, typesOn } from "./task-change.ts";
import { type UnsentTags, unsentTags } from "./unsent-tags.ts";
import { createDraftWriter } from "./writer.ts";

/** Why an edit went into a 충돌 사본. */
export type CopyReason = "savedElsewhere" | "noteGone" | "taskGone";

export interface SendEdit {
  body: (edit: BodyEdit & { key: string }) => Promise<BodyResult>;
  title: (edit: TitleEdit & { key: string }) => Promise<TitleResult>;
  task: (edit: ValueEdit & { key: string }) => Promise<TaskResult>;
  detail: (edit: DetailEdit & { key: string }) => Promise<DetailResult>;
  newNote: (edit: NewNote & { key: string }) => Promise<NoteMade>;
  /** Asked twice it answers with the same 노트, so it needs no key. */
  newDay: (edit: NewDay) => Promise<Id<"notes">>;
  newTask: (edit: NewTask & { key: string }) => Promise<TaskMade>;
  /** Uploads a file, for `newAttachment` to make an 첨부 of. */
  upload: (file: Blob) => Promise<Id<"_storage">>;
  newAttachment: (edit: NewAttachment & { key: string; storageId: Id<"_storage"> }) => Promise<AttachmentMade>;
  /** Handed the file of an 첨부 just made, which is let go of here. */
  onUploaded: (attachmentId: Id<"attachments">, file: Blob) => void;
  move: (edit: MoveEdit & { key: string }) => Promise<MoveResult>;
  noteProject: (edit: NoteProjectEdit & { key: string }) => Promise<NoteProjectResult>;
  trash: (edit: TrashEdit & { key: string }) => Promise<TrashResult>;
  newHabit: (edit: NewHabit & { key: string }) => Promise<Id<"habits">>;
  habit: (edit: HabitEdit & { key: string }) => Promise<unknown>;
  habitCheck: (edit: HabitCheck & { key: string }) => Promise<unknown>;
  /** Tell of a 충돌 사본 no open editor has told of. */
  onCopied: (copyId: Id<"notes">, reason: CopyReason) => void;
}

interface Entry {
  key: string;
  seq: number;
  /** The tab whose it is. */
  list: string;
  edit: Edit;
  trouble: Trouble | null;
  /** May be with the server, so it must not change: a key always stands for one edit. */
  isSent: boolean;
  /** Found on disk. Whether an earlier run sent it, and the server applied it, is not known. */
  isFound: boolean;
  failures: number;
  /** Not sent before this time. */
  due: number;
}

/** An edit the 사용자 has to decide on. */
export interface Issue {
  key: string;
  trouble: Trouble;
  edit: Edit;
}

export type SaveStatus = "saved" | "pending" | "saving" | "error" | "tooLarge";

/** What became of an edited body, for the editor that has the 노트 open. */
export interface BodyWatcher {
  /** The run `saveKey` is saved, and goes on from `base`. */
  onSaved: (saveKey: string, base: Base) => void;
  onCopied: (copyId: Id<"notes">) => void;
  /** The 사용자 gave the run `saveKey` up. */
  onDropped: (saveKey: string) => void;
}

export interface Outbox {
  changeBody: (noteId: Id<"notes">, title: string, doc: string, base: Base) => void;
  /** `from` is the title the 사용자 changed, as the server last had it. */
  changeTitle: (noteId: Id<"notes">, from: string, to: string) => void;
  /** `change.from` is the value the 사용자 changed, as it was shown. */
  changeTask: (taskId: Id<"tasks">, seen: SeenTask, change: TaskChange, duplicate?: Duplicate) => void;
  changeDetail: (taskId: Id<"tasks">, seen: SeenTask, doc: string, base: Base) => void;
  /** These three answer with the local id of what they make. */
  makeNote: (title: string, folder: Id<"folders"> | null, project?: InProject) => Id<"notes">;
  /** One made here for the same day and not yet answered for is given again. */
  makeDay: (date: string) => Id<"notes">;
  makeTask: (task: NewTaskValues) => Id<"tasks">;
  /** Rejects when this device cannot keep the file. */
  makeAttachment: (noteId: Id<"notes">, file: File, imageSize?: ImageSize) => Promise<Id<"attachments">>;
  /** The file of an 첨부 made here, by its local id, until the server has it. */
  file: (attachmentId: string) => Promise<Blob | undefined>;
  /** No screen moves a 노트 any more (ADR-0038). It stays with the moves devices still hold, which it lets the tests make. */
  moveNote: (noteId: Id<"notes">, title: string, from: Place, to: Place) => void;
  /** `from` is the 프로젝트 the 노트 was shown in. */
  putInProject: (note: Pick<Doc<"notes">, "_id" | "title" | "updatedAt">, from: InProject, to: InProject) => void;
  /** To the 휴지통, or (`to` is false) back from it. */
  trashNote: (note: TrashedNote, to: boolean) => void;
  trashTask: (task: TrashedTask, to: boolean) => void;
  /** One that starts `today`. Answers with its local id. */
  makeHabit: (habit: NewHabitValues, today: string) => Id<"habits">;
  changeHabit: (habit: { _id: Id<"habits">; name: string }, change: HabitChange, today: string) => void;
  checkHabit: (habit: { _id: Id<"habits">; name: string }, date: string, isDone: boolean) => void;
  /** The real id of what `id` stands for, or `id` itself: what it is, as far as is known here. */
  idOf: <T extends string>(id: T) => T;
  /** Whether the 사용자 gave up what `id` stands for before the server had made it. It never will be. */
  isGivenUp: (id: string) => boolean;
  /** For overlay.ts to lay over the results of the queries. The same object until something in it changes. */
  unsent: () => Unsent;
  /** The real ids of what the server has made since the app opened. The same map until it makes one. */
  landed: () => ReadonlyMap<string, MadeTable>;
  /** Send what waits for typing to pause now, of every 노트 when none is given. */
  flush: (noteId?: Id<"notes">) => void;
  /** Of the 노트 and of what its body shows of `taskIds`, which only the 태스크 have. */
  status: (noteId: Id<"notes">, taskIds: readonly string[]) => SaveStatus;
  /** The newest body not yet answered for. The same object until it changes. */
  body: (noteId: Id<"notes">) => BodyEdit | undefined;
  /** The 노트 that show the 태스크 in a body of this tab not yet answered for, which the server may not know of. */
  notesShowing: (taskId: Id<"tasks">) => Id<"notes">[];
  /** Whether a body of the 노트 may still turn out to be saved or copied. */
  isBodyOnItsWay: (noteId: Id<"notes">) => boolean;
  /** The newest detail not yet answered for, by 태스크. The same map until one changes. */
  details: () => ReadonlyMap<string, DetailEdit>;
  /** The 태그 of the bodies not yet answered for, by 노트. The same map until one changes. */
  tags: () => ReadonlyMap<string, UnsentTags>;
  /** Oldest first. The same array until one comes, goes or changes. */
  issues: () => readonly Issue[];
  /** The 태스크 has `value` by now, not the one the server kept when it refused the edit: the 사용자 is asked about this one. */
  keptNow: (key: string, value: KeptValue) => void;
  /** Give the 노트 or 태스크 the 사용자's value after all. */
  insist: (key: string) => void;
  /** Give the edit up. */
  drop: (key: string) => void;
  /** For the editor that has the 노트 open. Returns what says it closed. */
  watchBody: (noteId: Id<"notes">, watcher: BodyWatcher) => () => void;
  subscribe: (listener: () => void) => () => void;
  /** Start sending. Returns what stops it. */
  connect: (send: SendEdit) => () => void;
  /** Whether the server does not have an edit here: unanswered, or waiting for the 사용자. */
  hasUnsent: () => boolean;
  /** How many texts and values those are of. */
  count: () => number;
  /** How much room they take on this device, in bytes, without the files. */
  size: () => number;
  /** How much room the files not uploaded yet take. */
  filesSize: () => number;
  /** Whether an edit is on its way, not one waiting for the 사용자. */
  isSending: () => boolean;
  /** Have every edit on this device before this returns, as far as there is room: the page may be about to close. */
  keepNow: () => void;
  /** Whether closing the app now would lose an edit. */
  isAtRisk: () => boolean;
  /** Whether this device refuses to keep an edit. */
  hasFailedToKeep: () => boolean;
  /** Resolves once every edit made so far is on this device, or could not be. */
  untilKept: () => Promise<void>;
  /** Resolves once every edit made so far is on this device, however long it had no room. Never if they are given up by `stop`. */
  untilSafe: () => Promise<void>;
  /** As `untilKept`, and lets go of what the server has answered. */
  idle: () => Promise<void>;
  /** Edits are neither written nor sent from here on. `resume` takes it back. */
  stop: () => void;
  resume: () => void;
  /** Let go of the lists held. */
  close: () => void;
}

export const SEND_DELAY_MS = 500;
/** The waits before each retry of an edit the server failed on. */
export const RETRY_MS = [1000, 5000, 30_000];
/**
 * An answered edit stays on disk this long. The app may close before what the
 * screens show has been written too, and must not open on the body from before.
 */
export const FORGET_MS = 1000;
/** The wait before looking again whether another tab has made what an edit points at. */
const ELSEWHERE_MS = 1000;
/** A local id is remembered this long. The server forgets the keys of edits as late. */
const NAME_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;

const EDIT_PREFIX = "edit-";

export async function openOutbox(storage: DraftStorage, userId: string): Promise<Outbox> {
  const ownList = crypto.randomUUID();
  const entries: Entry[] = [];
  const forgetting = new Map<string, ReturnType<typeof setTimeout>>();
  /** What is on disk in place of an edit let go, by its key. */
  const replacedBy = new Map<string, string>();
  /** The 첨부 whose file goes with an edit, by its key. */
  const fileOf = new Map<string, string>();
  const sizes = new Map<string, number>();
  const listeners = new Set<() => void>();
  const watchers = new Map<string, Set<BodyWatcher>>();
  const closing = new AbortController();
  let sender: SendEdit | null = null;
  /** At most one file and one other edit. */
  const sending = new Set<Entry>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastSeq = 0;
  let details: ReadonlyMap<string, DetailEdit> = new Map();
  let tags: ReadonlyMap<string, UnsentTags> = new Map();
  let issues: readonly Issue[] = [];
  let names: Names = new Map();
  let landed: ReadonlyMap<string, MadeTable> = new Map();
  /** The 태스크 among them, which the 노트 that shows them may still be on its way without. */
  const landedTasks: NewTask[] = [];
  let unsent: Unsent = {
    ...{ titles: new Map(), taskChanges: [], names, arriving: [] },
    ...{ made: new Map(), moves: new Map(), noteProjects: new Map(), trashes: new Map() },
    ...{ habits: new Map(), habitChecks: new Map() },
  };
  const givenUp = new Set<string>();
  let isStopped = false;

  const idOf = <T extends string>(id: T): T => nameOf(names, id);

  const tell = () => {
    const titles = new Map<string, string>();
    const nextDetails = new Map<string, DetailEdit>();
    const taskChanges: ValueEdit[] = [];
    const nextIssues: Issue[] = [];
    const made = new Map<string, NewEdit>();
    const moves = new Map<string, MoveEdit>();
    const noteProjects = new Map<string, NoteProjectEdit>();
    const trashes = new Map<string, TrashEdit>();
    const habits = new Map<string, HabitEdit>();
    const habitChecks = new Map<string, HabitCheck>();
    const written = new Set<string>();
    const bodies: BodyEdit[] = [];
    for (const { key, edit, trouble } of entries) {
      if (trouble) {
        nextIssues.push({ key, trouble, edit });
      }
      if (isAnswered(trouble)) {
        continue;
      }
      if (edit.kind === "title") {
        titles.set(edit.noteId, edit.to);
      }
      if (edit.kind === "detail") {
        nextDetails.set(edit.taskId, edit);
      }
      if (edit.kind === "task") {
        taskChanges.push(edit);
      }
      if (edit.kind === "body") {
        written.add(edit.noteId);
        bodies.push(edit);
      }
      if (edit.kind === "move") {
        moves.set(edit.noteId, edit);
      }
      if (edit.kind === "noteProject") {
        noteProjects.set(edit.noteId, edit);
      }
      if (isMaking(edit)) {
        made.set(subjectOf(edit), edit);
      }
      if (edit.kind === "noteTrash" || edit.kind === "taskTrash") {
        trashes.set(subjectOf(edit), edit);
      }
      if (edit.kind === "habit") {
        habits.set(key, edit);
      }
      if (edit.kind === "habitCheck") {
        habitChecks.set(slotOf(edit), edit);
      }
    }
    if (!isSameMap(nextDetails, details)) {
      details = nextDetails;
    }
    tags = unsentTags(bodies, { titles, trashes }, tags);
    const arriving = landedTasks.filter(({ task }) => written.has(task.linkedNoteId ?? ""));
    const next: Unsent = {
      names,
      titles: isSameMap(titles, unsent.titles) ? unsent.titles : titles,
      taskChanges: isSameList(taskChanges, unsent.taskChanges) ? unsent.taskChanges : taskChanges,
      made: isSameMap(made, unsent.made) ? unsent.made : made,
      moves: isSameMap(moves, unsent.moves) ? unsent.moves : moves,
      noteProjects: isSameMap(noteProjects, unsent.noteProjects) ? unsent.noteProjects : noteProjects,
      trashes: isSameMap(trashes, unsent.trashes) ? unsent.trashes : trashes,
      habits: isSameMap(habits, unsent.habits) ? unsent.habits : habits,
      habitChecks: isSameMap(habitChecks, unsent.habitChecks) ? unsent.habitChecks : habitChecks,
      arriving: isSameList(arriving, unsent.arriving) ? unsent.arriving : arriving,
    };
    if (Object.entries(next).some(([part, value]) => unsent[part as keyof Unsent] !== value)) {
      unsent = next;
    }
    if (nextIssues.length !== issues.length || nextIssues.some((issue, i) => !isSameIssue(issue, issues[i]))) {
      issues = nextIssues;
    }
    for (const listener of listeners) {
      listener();
    }
  };

  const writer = createDraftWriter(storage, userId, { onHealth: () => tell(), onWritten: () => pump() });
  const keep = ({ key, seq, list, edit, trouble }: Entry) => {
    clearTimeout(forgetting.get(key));
    forgetting.delete(key);
    const stored = storedEdit({ key, seq, list, edit, trouble: isAnswered(trouble) ? trouble : null });
    sizes.set(key, docBytes(stored));
    if (edit.kind === "newAttachment") {
      fileOf.set(key, edit.attachmentId);
    }
    writer.write(EDIT_PREFIX + key, stored);
  };
  const remove = (entry: Entry) => {
    takeOut(entry);
    forgetLater(entry.key);
  };
  const takeOut = (entry: Entry) => {
    const at = entries.indexOf(entry);
    if (at !== -1) {
      entries.splice(at, 1);
    }
    sizes.delete(entry.key);
  };
  /** `entry` is no longer wanted, nor what it went in place of: none of it may come back when the app opens again. */
  const cancel = (entry: Entry) => {
    takeOut(entry);
    const forgetAll = (key: string) => {
      for (const [old, next] of [...replacedBy]) {
        if (next === EDIT_PREFIX + key) {
          forgetAll(old);
        }
      }
      clearTimeout(forgetting.get(key));
      replacedBy.delete(key);
      forget(key);
    };
    forgetAll(entry.key);
  };
  const forgetLater = (key: string) =>
    forgetting.set(
      key,
      setTimeout(() => forget(key), FORGET_MS),
    );
  const forget = (key: string) => {
    // On a full disk this may be the last there is of what `next` goes on from.
    const next = replacedBy.get(key);
    if (next !== undefined && !writer.isKept(next)) {
      return void forgetLater(key);
    }
    forgetting.delete(key);
    replacedBy.delete(key);
    writer.write(EDIT_PREFIX + key, null);
    const attachmentId = fileOf.get(key);
    fileOf.delete(key);
    if (attachmentId !== undefined) {
      forgetFile(attachmentId);
    }
  };
  /** One left behind is swept up when the app opens again. */
  const forgetFile = (attachmentId: string) =>
    void storage.files.remove(userId, attachmentId).catch((error: unknown) => {
      console.error("올린 첨부의 파일을 이 기기에서 지우지 못했습니다:", error);
    });
  /** `next` holds all that `entry` did, and goes in its place. */
  const replace = (entry: Entry, next: Entry) => {
    replacedBy.set(entry.key, EDIT_PREFIX + next.key);
    remove(entry);
  };

  const last = (slot: string) => [...entries].reverse().find(({ edit }) => slotOf(edit) === slot);
  /** The edit made on top of `entry`'s, if there is one. */
  const follower = (entry: Entry) =>
    entries.find((other) => other !== entry && other.seq > entry.seq && isSameRun(other.edit, entry.edit));
  /** An empty 데일리 노트 holds nothing the 사용자 wrote. The next visit makes it as well. */
  const isUnsent = ({ edit, trouble }: Entry) =>
    trouble?.kind !== "inTrash" && trouble?.kind !== "madeWithout" && edit.kind !== "newDay";
  /** Whether what `edit` points at is still to be made. */
  const isHeld = (edit: Edit) => {
    const ids = pointsAt(edit);
    return ids.length > 0 && entries.some((other) => isMaking(other.edit) && ids.includes(subjectOf(other.edit)));
  };

  const add = (edit: Edit): Entry => {
    lastSeq = Math.max(Date.now(), lastSeq + 1);
    const entry: Entry = {
      ...{ key: crypto.randomUUID(), seq: lastSeq, list: ownList, edit },
      ...{ trouble: null, isSent: false, isFound: false, failures: 0, due: 0 },
    };
    entries.push(entry);
    return entry;
  };
  /** Put `edit` in the place of `entry`, which had its last word. */
  const addFor = (entry: Entry, edit: Edit): Entry => {
    const next = add(edit);
    replace(entry, next);
    changed(next);
    return next;
  };
  /** `entry` changed: it goes out once typing pauses. A 태스크's views have waited for that already. */
  const changed = (entry: Entry) => {
    const delay = entry.edit.kind === "body" || entry.edit.kind === "title" ? SEND_DELAY_MS : 0;
    Object.assign(entry, { trouble: null, failures: 0, due: Date.now() + delay });
    keep(entry);
    retryMaking(pointsAt(entry.edit));
    pump();
    tell();
  };

  /** Try again to make those of `ids` that the server failed on: what is of them waits for that. */
  function retryMaking(ids: string[]): void {
    for (const entry of entries) {
      if (entry.trouble?.kind !== "failed" || !isMaking(entry.edit) || !ids.includes(subjectOf(entry.edit))) {
        continue;
      }
      Object.assign(entry, { trouble: null, failures: 0, due: 0 });
      retryMaking(pointsAt(entry.edit));
    }
  }

  function pump(): void {
    clearTimeout(timer);
    if (sender === null || isStopped) {
      return;
    }
    const busy = new Set([...sending].map(lineOf));
    const waiting = entries.filter(
      (entry) =>
        entry.trouble === null &&
        !writer.isOutdated(EDIT_PREFIX + entry.key) &&
        !busy.has(lineOf(entry)) &&
        !isHeld(entry.edit) &&
        !entries.some((other) => other.seq < entry.seq && other.trouble === null && mustFollow(entry.edit, other.edit)),
    );
    const next = waiting.find((entry) => entry.due <= Date.now());
    if (next) {
      void sendOne(sender, next);
      pump();
    } else if (waiting.length > 0) {
      timer = setTimeout(pump, Math.min(...waiting.map((entry) => entry.due)) - Date.now());
    }
  }

  async function sendOne(send: SendEdit, entry: Entry): Promise<void> {
    if (pointsAt(entry.edit).length > 0) {
      sending.add(entry);
      const isElsewhere = await isMadeElsewhere(entry).catch(() => true);
      sending.delete(entry);
      if (isStopped) {
        return;
      }
      if (!entries.includes(entry)) {
        return pump();
      }
      if (isElsewhere) {
        entry.due = Date.now() + ELSEWHERE_MS;
        return pump();
      }
      // Written meanwhile, it may point at what is still to be made, or not be on disk yet.
      if (isHeld(entry.edit) || writer.isOutdated(EDIT_PREFIX + entry.key)) {
        return pump();
      }
      // What still has a local id by now stands for something given up.
      renameAll(nameOrSelf);
      entry.edit = renamed(entry.edit, () => null);
    }
    const { edit } = entry;
    if ((edit.kind === "body" || edit.kind === "detail") && docBytes(edit.doc) > BODY_MAX_BYTES) {
      refuse(entry, { kind: "tooLarge" });
      return pump();
    }
    sending.add(entry);
    entry.isSent = true;
    tell();
    try {
      const answered = await ask(send, entry, edit);
      if (!isStopped) {
        answered();
      }
    } catch (error) {
      if (isStopped) {
        return;
      }
      if (error instanceof FileLostError) {
        return refuse(entry, { kind: "fileLost" });
      }
      console.error("편집을 보내지 못했습니다:", error);
      // A connection lost midway is no answer, so it is tried for as long as it takes.
      const lastWait = error instanceof UnreachedError ? RETRY_MS.at(-1) : undefined;
      const wait = RETRY_MS[entry.failures] ?? lastWait;
      entry.failures += 1;
      entry.due = Date.now() + (wait ?? 0);
      if (wait === undefined) {
        refuse(entry, { kind: "failed" });
      } else if (!entry.isFound) {
        yieldToFollower(entry);
      }
    } finally {
      sending.delete(entry);
      if (!isStopped) {
        tell();
        pump();
      }
    }
  }

  /** Whether another tab has yet to make what `entry` points at. What one has made since is known by its real id after this. */
  async function isMadeElsewhere(entry: Entry): Promise<boolean> {
    const rows = await storage.list(userId);
    learnNames(rows);
    const ids = pointsAt(entry.edit).filter((id) => !names.has(id));
    return rows.some(([, value]) => {
      const edit = parseEdit(value)?.edit;
      return edit !== undefined && isMaking(edit) && ids.includes(subjectOf(edit));
    });
  }

  /** Send `edit`, and return what to do with the answer. */
  async function ask(send: SendEdit, entry: Entry, edit: Edit): Promise<() => void> {
    const { key } = entry;
    switch (edit.kind) {
      case "body": {
        const result = await send.body({ key, ...edit });
        return () => bodyAnswered(entry, edit, result, send);
      }
      case "title": {
        const result = await send.title({ key, ...edit });
        return () => titleAnswered(entry, result);
      }
      case "task": {
        const result = await send.task({ key, ...edit });
        return () => taskAnswered(entry, edit, result);
      }
      case "detail": {
        const result = await send.detail({ key, ...edit });
        return () => detailAnswered(entry, edit, result, send);
      }
      case "newNote": {
        const { noteId, without } = await send.newNote({ key, ...edit });
        return () => madeAnswered(entry, edit, noteId, without);
      }
      case "newDay": {
        const noteId = await send.newDay(edit);
        return () => madeAnswered(entry, edit, noteId, []);
      }
      case "newTask": {
        const { taskId, without } = await send.newTask({ key, ...edit });
        return () => madeAnswered(entry, edit, taskId, without);
      }
      case "newAttachment": {
        const file = await fileFor(edit);
        let { storageId } = edit;
        if (storageId === null) {
          if (!file) {
            throw new FileLostError();
          }
          storageId = await send.upload(file);
          // Written down, so that it is not uploaded again should the answer be lost.
          if (!isStopped && entries.includes(entry)) {
            entry.edit = { ...(entry.edit as NewAttachment), storageId };
            keep(entry);
          }
        }
        const { attachmentId } = await send.newAttachment({ key, ...edit, storageId });
        return () => {
          if (file) {
            send.onUploaded(attachmentId, file);
          }
          madeAnswered(entry, edit, attachmentId, []);
        };
      }
      case "move": {
        const result = await send.move({ key, ...edit });
        return () => moveAnswered(entry, result);
      }
      case "noteProject": {
        const result = await send.noteProject({ key, ...edit });
        return () => projectAnswered(entry, result);
      }
      case "newHabit": {
        const habitId = await send.newHabit({ key, ...edit });
        return () => madeAnswered(entry, edit, habitId, []);
      }
      case "habit":
        await send.habit({ key, ...edit });
        return () => remove(entry);
      case "habitCheck":
        await send.habitCheck({ key, ...edit });
        return () => remove(entry);
      case "noteTrash":
      case "taskTrash": {
        const { status } = await send.trash({ key, ...edit });
        return () => {
          if (status === "moved" || edit.to) {
            return remove(entry);
          }
          settled(entry, { kind: edit.kind === "noteTrash" ? "noteGone" : "taskGone" });
        };
      }
    }
  }

  /** The server made it, and `realId` takes the place of its local id. */
  function madeAnswered(entry: Entry, edit: NewEdit, realId: string, without: Without[]): void {
    const localId = subjectOf(edit);
    const stored = MADE_PREFIX + localId;
    writer.write(stored, storedMade({ localId, realId, at: Date.now() }));
    names = new Map(names).set(localId, realId);
    const { id, table } = MAKES[edit.kind];
    const made = { ...renamed(edit, nameOrSelf), [id]: realId } as NewEdit;
    landed = new Map(landed).set(realId, table);
    if (made.kind === "newTask") {
      landedTasks.push(made);
    }
    renameAll(nameOrSelf);
    const watching = watchers.get(localId);
    if (watching) {
      watchers.delete(localId);
      watchers.set(realId, new Set([...(watchers.get(realId) ?? []), ...watching]));
    }
    replacedBy.set(entry.key, stored);
    if (without.length === 0) {
      remove(entry);
      return;
    }
    entry.edit = made;
    settled(entry, { kind: "madeWithout", without });
  }
  const nameOrSelf = (localId: string) => names.get(localId) ?? localId;
  const renameAll = (newNameOf: (localId: string) => string | null) => {
    for (const other of entries) {
      const next = renamed(other.edit, newNameOf);
      if (next === other.edit) {
        continue;
      }
      other.edit = next;
      keep(other);
    }
  };

  function moveAnswered(entry: Entry, result: MoveResult): void {
    if (result.status === "moved" || follower(entry)) {
      remove(entry);
      return;
    }
    if (result.status === "kept") {
      settled(entry, { kind: "moveKept", folder: placeOf(result.folder) });
      return;
    }
    settled(entry, { kind: result.status === "gone" ? "noteGone" : "folderGone" });
  }

  function projectAnswered(entry: Entry, result: NoteProjectResult): void {
    if (result.status === "put") {
      remove(entry);
      return;
    }
    // The one after it was made from where this would have put the 노트, which is not there.
    if (yieldToFollower(entry)) {
      return;
    }
    if (result.status === "kept") {
      const { project } = result;
      settled(entry, { kind: "projectKept", project: project && { id: project._id, name: project.name } });
      return;
    }
    settled(entry, { kind: result.status === "gone" ? "noteGone" : "projectGone" });
  }

  function bodyAnswered(entry: Entry, { noteId, base }: BodyEdit, result: BodyResult, send: SendEdit): void {
    const open = [...(watchers.get(noteId) ?? [])];
    if (result.status === "saved") {
      const next = baseAt(result.version);
      for (const other of entries) {
        if (other === entry || !isSameRun(other.edit, entry.edit)) {
          continue;
        }
        other.edit = { ...(other.edit as BodyEdit), base: next };
        keep(other);
      }
      for (const watcher of open) {
        watcher.onSaved(base.saveKey, next);
      }
    } else if (open.length > 0 && !result.isNoteGone) {
      for (const watcher of open) {
        watcher.onCopied(result.copyId);
      }
    } else {
      send.onCopied(result.copyId, result.isNoteGone ? "noteGone" : "savedElsewhere");
    }
    remove(entry);
  }

  function titleAnswered(entry: Entry, result: TitleResult): void {
    // A title typed since is what the 사용자 is asked about, when that is refused too.
    if (result.status === "renamed" || follower(entry)) {
      remove(entry);
      return;
    }
    settled(entry, result.title === null ? { kind: "noteGone" } : { kind: "titleKept", title: result.title });
  }

  function taskAnswered(entry: Entry, edit: ValueEdit, result: TaskResult): void {
    if (result.status === "applied") {
      tookEffect(entry, edit, result.isInTrash);
      return;
    }
    // An order has nothing to lose.
    if (edit.change.kind === "criterionMove") {
      remove(entry);
      return;
    }
    // What was changed since is asked about together with this.
    if (yieldToFollower(entry)) {
      return;
    }
    settled(entry, result.status === "gone" ? { kind: "taskGone" } : { kind: "taskKept", value: result.value });
  }

  function detailAnswered(entry: Entry, edit: DetailEdit, result: DetailResult, send: SendEdit): void {
    if (result.status === "saved") {
      tookEffect(entry, edit, result.isInTrash);
      return;
    }
    send.onCopied(result.copyId, result.isTaskGone ? "taskGone" : "savedElsewhere");
    remove(entry);
  }

  /** The 태스크 has the edit. The 사용자 is told, once for each 태스크, when that was in a 휴지통 they had not seen it in. */
  function tookEffect(entry: Entry, { taskId, seen }: ValueEdit | DetailEdit, isInTrash: boolean): void {
    const isTold = entries.some(
      ({ edit, trouble }) => trouble?.kind === "inTrash" && isOfTask(edit) && edit.taskId === taskId,
    );
    if (!isInTrash || seen.isInTrash || isTold || follower(entry)) {
      remove(entry);
      return;
    }
    settled(entry, { kind: "inTrash" });
  }

  /** The server's last word on `entry`: the rest is the 사용자's to say. */
  function settled(entry: Entry, trouble: Answered): void {
    entry.trouble = trouble;
    keep(entry);
  }

  /**
   * The server did not take `entry`, so what was typed since goes in its
   * place. Had the server taken it in an earlier run after all, that would
   * make a 충돌 사본, so one found is retried first. Nothing goes where the
   * two together change nothing.
   */
  function yieldToFollower(entry: Entry): boolean {
    const next = follower(entry);
    if (!next) {
      return false;
    }
    const both = mergedInto(next.edit, entry.edit);
    if (both === null) {
      cancel(entry);
      cancel(next);
      return true;
    }
    next.edit = both;
    Object.assign(next, { failures: entry.failures, due: Math.max(next.due, entry.due) });
    keep(next);
    replace(entry, next);
    return true;
  }
  function refuse(entry: Entry, trouble: Trouble): void {
    if (yieldToFollower(entry)) {
      return;
    }
    entry.trouble = trouble;
    tell();
  }

  const learnNames = (rows: [key: string, value: string][]) => {
    const known = new Map(names);
    for (const [storedKey, value] of rows) {
      const made = parseMade(value);
      if (!made) {
        continue;
      }
      if (made.at < Date.now() - NAME_RETENTION_MS) {
        writer.write(storedKey, null);
      } else {
        known.set(made.localId, made.realId);
      }
    }
    if (known.size > names.size) {
      names = known;
    }
  };

  /** Take over the edits of `lists`, which no living tab holds. */
  const adopt = async (lists: ReadonlySet<string>) => {
    const rows = await storage.list(userId);
    if (closing.signal.aborted) {
      return;
    }
    learnNames(rows);
    for (const [storedKey, value] of rows) {
      const stored = parseEdit(value);
      if (stored) {
        if (!lists.has(stored.list) || entries.some((entry) => entry.key === stored.key) || forgetting.has(stored.key)) {
          continue;
        }
        const { key, seq, list, edit, trouble } = stored;
        // Made, and the app closed before this was let go of.
        if (isMaking(edit) && names.has(subjectOf(edit))) {
          writer.write(storedKey, null);
          continue;
        }
        if (edit.kind === "newAttachment") {
          fileOf.set(key, edit.attachmentId);
        }
        entries.push({ key, seq, list, edit, trouble, isSent: true, isFound: true, failures: 0, due: 0 });
        sizes.set(key, docBytes(value));
        lastSeq = Math.max(lastSeq, seq);
        storage.haste
          ?.settle(userId, storedKey)
          .catch((error: unknown) => console.error("임시 저장을 옮기지 못했습니다:", error));
      } else if (lists.has(LEGACY)) {
        await adoptLegacy(storedKey, value);
      }
    }
    entries.sort((a, b) => a.seq - b.seq);
    // The app may have closed between writing a real id down and giving it to these.
    renameAll(nameOrSelf);
    pump();
    tell();
  };

  /**
   * A draft kept by an app from before this list. Its edits get keys made from
   * what it holds, so moving it twice, after the app closed midway, sends
   * nothing twice. One an old tab still open has written over since is another
   * edit. It is deleted once the new ones are on disk.
   */
  const adoptLegacy = async (storedKey: string, value: string) => {
    const edits = parseLegacyDraft(value, await digest(value));
    if (!edits) {
      return;
    }
    const puts = edits.flatMap(([key, edit]) => {
      if (entries.some((other) => other.key === key)) {
        return [];
      }
      const entry = add(edit);
      Object.assign(entry, { key, isSent: true, isFound: true });
      return [
        storage.put(userId, EDIT_PREFIX + key, storedEdit({ key, seq: entry.seq, list: ownList, edit, trouble: null })),
      ];
    });
    Promise.all(puts)
      .then(() => writer.write(storedKey, null))
      .catch((error: unknown) => console.error("지난 임시 저장을 옮기지 못했습니다:", error));
  };

  const fileFor = async ({ attachmentId, mimeType }: NewAttachment): Promise<Blob | undefined> => {
    const file = await storage.files.read(userId, attachmentId);
    return file && new Blob([file], { type: mimeType });
  };

  /** Deletes the files no edit of any tab is of: the app closed between keeping or letting go of one and the other. */
  const sweepFiles = () =>
    navigator.locks.request(fileLock(userId), { ifAvailable: true }, async (lock) => {
      const ids = lock ? await storage.files.ids(userId) : [];
      if (ids.length === 0) {
        return;
      }
      const kept = (await storage.list(userId)).map(([, value]) => value);
      const lost = ids.filter((id) => !kept.some((value) => value.includes(id) && parseMade(value) === null));
      for (const id of lost) {
        await storage.files.remove(userId, id);
      }
    });

  const found = new Set([LEGACY]);
  for (const [, value] of await storage.list(userId)) {
    const stored = parseEdit(value);
    if (stored) {
      found.add(stored.list);
    }
  }
  await claimLists({ userId, own: ownList, found, signal: closing.signal }, adopt);
  sweepFiles().catch((error: unknown) => console.error("남은 첨부 파일을 지우지 못했습니다:", error));

  function changeText(shown: BodyEdit | DetailEdit): void {
    // An editor open since before the server's answer writes local ids still.
    const edit = renamed(shown, nameOrSelf);
    const waiting = last(slotOf(edit));
    const isMore = waiting !== undefined && isSameRun(waiting.edit, edit);
    if (isMore && !waiting.isSent) {
      waiting.edit = { ...edit, base: (waiting.edit as BodyEdit | DetailEdit).base };
      changed(waiting);
      return;
    }
    if (isMore && waiting.trouble) {
      addFor(waiting, edit);
    } else {
      changed(add(edit));
    }
  }

  /**
   * Put `edit` behind the last one of the same value, or in its place where
   * that one has not been sent. One the server has answered gives way to it.
   */
  function changeOnto(edit: MoveEdit | NoteProjectEdit | TrashEdit | HabitEdit | HabitCheck): void {
    const waiting = last(slotOf(edit));
    if (!waiting || (waiting.isSent && !waiting.trouble)) {
      changed(add(edit));
      return;
    }
    const both = isAnswered(waiting.trouble) ? edit : mergedInto(edit, waiting.edit);
    if (both !== null && !isAnswered(waiting.trouble) && waiting.isSent) {
      return void addFor(waiting, both);
    }
    cancel(waiting);
    if (both !== null) {
      changed(add(both));
      return;
    }
    pump();
    tell();
  }

  function make(edit: NewEdit): string {
    changed(add(renamed(edit, nameOrSelf)));
    return subjectOf(edit);
  }

  /** Give up what `edit` was to make, with all that was changed of it, and take it out of the texts that show it. */
  function giveUp(edit: NewEdit): void {
    const id = subjectOf(edit);
    givenUp.add(id);
    for (const entry of entries.filter((other) => subjectOf(other.edit) === id)) {
      cancel(entry);
    }
    // The files put into it go too, unless something else shows them.
    for (const entry of [...entries]) {
      if (entry.edit.kind !== "newAttachment" || entry.edit.noteId !== id) {
        continue;
      }
      const { attachmentId } = entry.edit;
      if (!entries.some((other) => pointsAt(other.edit).includes(attachmentId))) {
        cancel(entry);
      }
    }
    renameAll((localId) => (localId === id ? null : localId));
  }

  const putInProject: Outbox["putInProject"] = ({ _id, title, updatedAt }, from, to) => {
    if (from?.id !== to?.id) {
      changeOnto({ kind: "noteProject", noteId: idOf(_id), title, from, to, updatedAt });
    }
  };

  return {
    makeNote(title, folderId, project = null) {
      const at = Date.now();
      const noteId = make({ kind: "newNote", noteId: newLocalId(), title, folderId, at }) as Id<"notes">;
      // An edit of its own: one more value in the edit above would be dropped by an app from before there was one.
      putInProject({ _id: noteId, title, updatedAt: at }, null, project);
      return noteId;
    },
    makeDay(date) {
      const known = entries.find(({ edit }) => edit.kind === "newDay" && edit.date === date);
      if (!known) {
        return make({ kind: "newDay", noteId: newLocalId(), date, at: Date.now() }) as Id<"notes">;
      }
      const noteId = subjectOf(known.edit) as Id<"notes">;
      retryMaking([noteId]);
      pump();
      tell();
      return noteId;
    },
    makeTask: (task) => make({ kind: "newTask", taskId: newLocalId(), task, at: Date.now() }) as Id<"tasks">,
    async makeAttachment(noteId, file, imageSize) {
      const attachmentId = newLocalId<"attachments">();
      await navigator.locks.request(fileLock(userId), { mode: "shared" }, async () => {
        await storage.files.put(userId, attachmentId, file);
        // Discarded meanwhile, with what was here by then.
        if (isStopped) {
          await storage.files.remove(userId, attachmentId);
          throw new Error("edits are discarded");
        }
        const about = { fileName: file.name, mimeType: mimeTypeOf(file), size: file.size, imageSize };
        make({ kind: "newAttachment", attachmentId, noteId, ...about, storageId: null, at: Date.now() });
        await writer.idle();
        const entry = entries.find(({ edit }) => subjectOf(edit) === attachmentId);
        if (entry && !entry.isSent && !writer.isKept(EDIT_PREFIX + entry.key)) {
          cancel(entry);
          tell();
          throw new Error("the edit could not be kept");
        }
      });
      return attachmentId;
    },
    file: async (attachmentId) => {
      const edit = entries.find((entry) => subjectOf(entry.edit) === attachmentId)?.edit;
      return edit?.kind === "newAttachment" ? await fileFor(edit) : undefined;
    },
    moveNote(noteId, title, from, to) {
      if (from?.id !== to?.id) {
        changeOnto({ kind: "move", noteId: idOf(noteId), title, from, to });
      }
    },
    putInProject,
    trashNote(note, to) {
      const noteId = idOf(note._id);
      // What was just typed goes ahead of it.
      for (const entry of entries) {
        if (isOf(noteId, entry.edit) && entry.failures === 0) {
          entry.due = 0;
        }
      }
      const isPlaceUnknown = note.isDailyNote && isLocalId(noteId);
      changeOnto({ kind: "noteTrash", noteId, note, to, at: Date.now(), ...(isPlaceUnknown && { isPlaceUnknown }) });
    },
    trashTask: (task, to) => changeOnto({ kind: "taskTrash", taskId: idOf(task._id), task, to, at: Date.now() }),
    makeHabit: (habit, today) => make({ kind: "newHabit", habitId: newLocalId(), habit, today }) as Id<"habits">,
    changeHabit({ _id, name }, change, today) {
      const edit: HabitEdit = { kind: "habit", habitId: idOf(_id), name, change, today };
      const waiting = last(slotOf(edit));
      if (waiting && !isSameRun(edit, waiting.edit)) {
        changed(add(edit));
      } else {
        changeOnto(edit);
      }
    },
    checkHabit: ({ _id, name }, date, isDone) => changeOnto({ kind: "habitCheck", habitId: idOf(_id), name, date, isDone }),
    idOf,
    isGivenUp: (id) => givenUp.has(id),
    unsent: () => unsent,
    landed: () => landed,
    changeBody: (noteId, title, doc, base) => changeText({ kind: "body", noteId: idOf(noteId), title, base, doc }),
    changeDetail: (taskId, seen, doc, base) => changeText({ kind: "detail", taskId: idOf(taskId), seen, base, doc }),
    changeTask(taskId, seen, change, duplicate) {
      const edit: ValueEdit = { kind: "task", taskId: idOf(taskId), seen, change, at: Date.now(), duplicate };
      const waiting = last(slotOf(edit));
      if (waiting?.trouble?.kind === "taskKept") {
        const kept = (waiting.edit as ValueEdit).change;
        if (typesOn(kept, change)) {
          // Still the one question, now about this text, and none once it is as it was.
          edit.change = joined(kept, change);
          waiting.edit = edit;
          if (isNoChange(edit.change)) {
            cancel(waiting);
          } else {
            keep(waiting);
          }
          return tell();
        }
      }
      // One the server has answered is the 사용자's to decide, and this another
      // edit. A move is one too: where it goes depends on the moves before it.
      if (!waiting || isAnswered(waiting.trouble) || change.kind === "criterionMove") {
        if (!isNoChange(change)) {
          changed(add(edit));
        }
        return;
      }
      const before = (waiting.edit as ValueEdit).change;
      edit.change = onTopOf(before, change);
      if (waiting.isSent && !waiting.trouble) {
        if (!isNoChange(edit.change)) {
          changed(add(edit));
        }
        return;
      }
      edit.change = joined(before, edit.change);
      if (isNoChange(edit.change)) {
        cancel(waiting);
        tell();
      } else if (waiting.isSent) {
        addFor(waiting, edit);
      } else {
        waiting.edit = edit;
        changed(waiting);
      }
    },
    changeTitle(shownId, from, to) {
      const noteId = idOf(shownId);
      const waiting = last(`title ${noteId}`);
      if (!waiting) {
        if (from !== to) {
          changed(add({ kind: "title", noteId, from, to }));
        }
        return;
      }
      const { trouble } = waiting;
      const edit = waiting.edit as TitleEdit;
      if (isAnswered(trouble)) {
        // Still their answer to give, now about this title.
        waiting.edit = { ...edit, to };
        keep(waiting);
        if (trouble.kind === "titleKept" && trouble.title === to) {
          cancel(waiting);
        }
        tell();
      } else if (!waiting.isSent) {
        waiting.edit = { ...edit, to };
        if (edit.from !== to) {
          return changed(waiting);
        }
        cancel(waiting);
        tell();
      } else if (trouble) {
        addFor(waiting, { ...edit, to });
      } else {
        changed(add({ kind: "title", noteId, from: edit.to, to }));
      }
    },
    flush(shownId) {
      const noteId = shownId && idOf(shownId);
      for (const entry of entries) {
        if ((noteId === undefined || isOf(noteId, entry.edit)) && entry.failures === 0) {
          entry.due = 0;
        }
      }
      pump();
    },
    status(shownId, taskIds) {
      const noteId = idOf(shownId);
      const tasks = new Set(taskIds.map(idOf));
      const own = entries.filter(
        ({ edit, trouble }) => (isOf(noteId, edit) || isShownOf(tasks, edit)) && !isAnswered(trouble),
      );
      if (own.length === 0) {
        return "saved";
      }
      if (own.some(({ trouble }) => trouble?.kind === "tooLarge")) {
        return "tooLarge";
      }
      if (own.some(({ trouble, failures }) => trouble !== null || failures > 0)) {
        return "error";
      }
      return own.some((entry) => sending.has(entry)) ? "saving" : "pending";
    },
    body: (noteId) => last(`body ${idOf(noteId)}`)?.edit as BodyEdit | undefined,
    notesShowing(shownId) {
      const taskId = idOf(shownId);
      const newest = new Map<Id<"notes">, string>();
      for (const { edit } of entries) {
        if (edit.kind === "body") {
          newest.set(edit.noteId, edit.doc);
        }
      }
      const isShowing = (noteId: Id<"notes">, doc: string) =>
        unsent.trashes.get(noteId)?.to !== true && docTaskIds(parseDoc(doc)).includes(taskId);
      return [...newest].flatMap(([noteId, doc]) => (isShowing(noteId, doc) ? [noteId] : []));
    },
    isBodyOnItsWay: (noteId) =>
      entries.some(({ edit, trouble }) => edit.kind === "body" && edit.noteId === idOf(noteId) && trouble === null),
    details: () => details,
    tags: () => tags,
    issues: () => issues,
    keptNow(key, value) {
      const entry = entries.find((other) => other.key === key);
      if (entry?.trouble?.kind === "taskKept" && !isSameValue(entry.trouble.value, value)) {
        settled(entry, { kind: "taskKept", value });
        tell();
      }
    },
    insist(key) {
      const entry = entries.find((other) => other.key === key);
      if (!entry) {
        return;
      }
      const { edit, trouble } = entry;
      if (edit.kind === "title" && trouble?.kind === "titleKept") {
        addFor(entry, { ...edit, from: trouble.title }).due = 0;
        pump();
      } else if (edit.kind === "task" && trouble?.kind === "taskKept") {
        addFor(entry, { ...edit, change: madeOver(trouble.value, edit.change) });
      } else if (edit.kind === "move" && trouble?.kind === "moveKept") {
        addFor(entry, { ...edit, from: trouble.folder });
      } else if (edit.kind === "noteProject" && trouble?.kind === "projectKept") {
        addFor(entry, { ...edit, from: trouble.project });
      }
    },
    drop(key) {
      const entry = entries.find((other) => other.key === key);
      if (!entry) {
        return;
      }
      if (isMaking(entry.edit) && !isAnswered(entry.trouble)) {
        giveUp(entry.edit);
      } else {
        cancel(entry);
      }
      if (entry.edit.kind === "body") {
        for (const watcher of watchers.get(entry.edit.noteId) ?? []) {
          watcher.onDropped(entry.edit.base.saveKey);
        }
      }
      pump();
      tell();
    },
    watchBody(shownId, watcher) {
      const noteId = idOf(shownId);
      const own = watchers.get(noteId) ?? new Set();
      watchers.set(noteId, own.add(watcher));
      tell();
      return () => {
        // The 노트 may go by its real id by now.
        for (const watching of watchers.values()) {
          watching.delete(watcher);
        }
        tell();
      };
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    connect(next) {
      sender = next;
      pump();
      return () => {
        sender = null;
        clearTimeout(timer);
      };
    },
    hasUnsent: () => entries.some(isUnsent),
    count: () => new Set(entries.filter(isUnsent).map(({ edit }) => slotOf(edit))).size,
    size: () => [...sizes.values()].reduce((total, size) => total + size, 0),
    filesSize: () => entries.reduce((total, { edit }) => total + (edit.kind === "newAttachment" ? edit.size : 0), 0),
    isSending: () => entries.some(({ trouble }) => trouble === null),
    isAtRisk: () => entries.some(isUnsent) && (writer.isWriting() || writer.hasFailed()),
    keepNow: writer.keepNow,
    hasFailedToKeep: writer.hasFailed,
    untilKept: () => writer.idle(),
    async untilSafe() {
      const isSafe = () => !(isStopped || writer.hasFailed());
      await writer.idle();
      while (!isSafe()) {
        await new Promise<void>((resolve) => {
          const listener = () => {
            if (!isSafe()) {
              return;
            }
            listeners.delete(listener);
            resolve();
          };
          listeners.add(listener);
        });
        await writer.idle();
      }
    },
    async idle() {
      for (const [key, forgetTimer] of [...forgetting]) {
        clearTimeout(forgetTimer);
        forget(key);
      }
      await writer.idle();
    },
    stop() {
      isStopped = true;
      writer.stop();
      clearTimeout(timer);
    },
    resume() {
      isStopped = false;
      writer.resume();
      for (const entry of entries) {
        keep(entry);
      }
      pump();
    },
    close() {
      closing.abort();
      listeners.clear();
      sender = null;
      clearTimeout(timer);
    },
  };
}

/** Whether `edit` makes the 노트 or changes what it says or shows. */
const isOf = (noteId: Id<"notes">, edit: Edit) =>
  "noteId" in edit && edit.noteId === noteId && edit.kind !== "move" && edit.kind !== "noteTrash";

/** Whether `edit` makes one of `tasks` or changes what a checkbox shows of it. */
const isShownOf = (tasks: ReadonlySet<string>, edit: Edit) =>
  isOfTask(edit) &&
  tasks.has(edit.taskId) &&
  edit.kind !== "taskTrash" &&
  (edit.kind !== "task" || edit.change.kind === "title" || edit.change.kind === "status");

/** Files are slow to send, so they go beside the rest. */
const lineOf = ({ edit }: Entry) => (edit.kind === "newAttachment" ? "files" : "edits");

class FileLostError extends Error {}

/** Shared by the tabs keeping a file, whose edit is not on disk yet. */
const fileLock = (userId: string) => `zk-note.files.${userId}`;

const isSameMap = <T>(a: ReadonlyMap<string, T>, b: ReadonlyMap<string, T>) =>
  a.size === b.size && [...a].every(([id, value]) => b.get(id) === value);
const isSameList = <T>(a: readonly T[], b: readonly T[]) => a.length === b.length && a.every((item, i) => item === b[i]);
const isSameIssue = (a: Issue, b: Issue) => a.key === b.key && a.trouble === b.trouble && a.edit === b.edit;
