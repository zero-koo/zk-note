/**
 * Edits of 노트 and 태스크 on their way to the server (ADR-0026). A view puts
 * its edits here and never sends one itself. Each is written to this device at
 * once, sent when typing pauses, and kept until the server has answered it,
 * across restarts. The server applies an edit's key once, so one whose answer
 * was lost is simply sent again.
 *
 * What makes that safe is that an edit handed to the server is never changed:
 * later typing goes into a new edit behind it. After a restart every edit
 * found may have been sent, so none of them is changed either.
 *
 * Edits of one body that follow from each other share a `saveKey`. When one
 * is saved, those behind it move on to the version it made. An edit from
 * another tab or an earlier app shares no key and never moves: on a changed
 * 노트 it goes into a 충돌 사본 rather than over what it never saw. Details of
 * a 태스크 do the same, but need not move: the server takes a run it knows.
 * A 태스크's other values each name the value they were changed from.
 * Each tab sends only the edits of the lists it holds (lists.ts).
 */

import type { Id } from "../../../convex/_generated/dataModel";
import type { BodyResult, DetailResult, TaskResult, TitleResult } from "../../../convex/appliedEdits";
import { BODY_MAX_BYTES, docBytes } from "../../../convex/noteDoc";
import { isNoChange, type TaskChange } from "../../../convex/taskChange";
import type { Status } from "../../../convex/taskStatus";
import { claimLists, LEGACY } from "./lists";
import { digest, isAnswered, parseEdit, parseLegacyDraft, type StoredEdit } from "./stored";
import type { DraftStorage } from "./storage";
import { isMadeOn, joined, madeOver, onTopOf, type KeptValue } from "./task-change";
import { createDraftWriter } from "./writer";

/** The body version an edit was made on, and the key of the run of edits made on it. */
export interface Base {
  version: number;
  saveKey: string;
}
export const baseAt = (version: number): Base => ({ version, saveKey: crypto.randomUUID() });

export type NoteEdit =
  /** `title` names the copy, should the 노트 be gone. */
  | { kind: "body"; noteId: Id<"notes">; title: string; base: Base; doc: string }
  /** `from` is null in one kept by an app that did not note it. */
  | { kind: "title"; noteId: Id<"notes">; from: string | null; to: string };
type BodyEdit = Extract<NoteEdit, { kind: "body" }>;
type TitleEdit = Extract<NoteEdit, { kind: "title" }>;

/** The 태스크 as it was shown when it was edited, to show and tell of the edit by. */
export interface SeenTask {
  title: string;
  /** Null in one kept by an app that did not note it. */
  status: Status | null;
  isInTrash: boolean;
}
export type TaskEdit =
  | { kind: "task"; taskId: Id<"tasks">; seen: SeenTask; change: TaskChange }
  | { kind: "detail"; taskId: Id<"tasks">; seen: SeenTask; base: Base; doc: string };
export type ValueEdit = Extract<TaskEdit, { kind: "task" }>;
export type DetailEdit = Extract<TaskEdit, { kind: "detail" }>;

export type Edit = NoteEdit | TaskEdit;

/** Why an edit went into a 충돌 사본. */
export type CopyReason = "savedElsewhere" | "noteGone" | "taskGone";

export interface SendEdit {
  body(edit: BodyEdit & { key: string }): Promise<BodyResult>;
  title(edit: TitleEdit & { key: string }): Promise<TitleResult>;
  task(edit: ValueEdit & { key: string }): Promise<TaskResult>;
  detail(edit: DetailEdit & { key: string }): Promise<DetailResult>;
  /** Tell of a 충돌 사본 no open editor has told of. */
  onCopied(copyId: Id<"notes">, reason: CopyReason): void;
}

/** Why an edit needs the 사용자: until then it stays here. */
export type Trouble =
  | { kind: "tooLarge" }
  /** The server failed on it, and on every retry. */
  | { kind: "failed" }
  /** The 노트 was given `title` elsewhere first. */
  | { kind: "titleKept"; title: string }
  /** The 노트 whose title it is was deleted elsewhere. */
  | { kind: "noteGone" }
  /** The 태스크 was given `value` elsewhere first. */
  | { kind: "taskKept"; value: KeptValue }
  /** The 태스크 was deleted for good elsewhere. */
  | { kind: "taskGone" }
  /** The 태스크 has the edit, but was moved to the 휴지통 elsewhere. */
  | { kind: "inTrash" };
/** The server's word on an edit, which lasts across restarts. The other troubles are tried again. */
export type Answered = Exclude<Trouble, { kind: "tooLarge" | "failed" }>;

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
  onSaved(saveKey: string, base: Base): void;
  onCopied(copyId: Id<"notes">): void;
  /** The 사용자 gave the run `saveKey` up. */
  onDropped(saveKey: string): void;
}

export interface Outbox {
  changeBody(noteId: Id<"notes">, title: string, doc: string, base: Base): void;
  /** `from` is the title the 사용자 changed, as the server last had it. */
  changeTitle(noteId: Id<"notes">, from: string, to: string): void;
  /** `change.from` is the value the 사용자 changed, as it was shown. */
  changeTask(taskId: Id<"tasks">, seen: SeenTask, change: TaskChange): void;
  changeDetail(taskId: Id<"tasks">, seen: SeenTask, doc: string, base: Base): void;
  /** Send what waits for typing to pause now, of every 노트 when none is given. */
  flush(noteId?: Id<"notes">): void;
  status(noteId: Id<"notes">): SaveStatus;
  /** The newest body not yet answered for. The same object until it changes. */
  body(noteId: Id<"notes">): BodyEdit | undefined;
  /** Whether a body of the 노트 may still turn out to be saved or copied. */
  isBodyOnItsWay(noteId: Id<"notes">): boolean;
  /** The titles not yet answered for, by 노트. The same map until one changes. */
  titles(): ReadonlyMap<string, string>;
  /** The changes to values of 태스크 not yet answered for, oldest first. The same array until one changes. */
  taskChanges(): readonly ValueEdit[];
  /** The newest detail not yet answered for, by 태스크. The same map until one changes. */
  details(): ReadonlyMap<string, DetailEdit>;
  /** Oldest first. The same array until one comes or goes. */
  issues(): readonly Issue[];
  /** Give the 노트 or 태스크 the 사용자's value after all. */
  insist(key: string): void;
  /** Give the edit up. */
  drop(key: string): void;
  /** For the editor that has the 노트 open. Returns what says it closed. */
  watchBody(noteId: Id<"notes">, watcher: BodyWatcher): () => void;
  subscribe(listener: () => void): () => void;
  /** Start sending. Returns what stops it. */
  connect(send: SendEdit): () => void;
  /** Whether the server does not have an edit here: unanswered, or waiting for the 사용자. */
  hasUnsent(): boolean;
  /** How many texts and values those are of. */
  count(): number;
  /** Whether an edit is on its way, not one waiting for the 사용자. */
  isSending(): boolean;
  /** Whether closing the app now would lose an edit. */
  isAtRisk(): boolean;
  /** Whether this device refuses to keep an edit. */
  hasFailedToKeep(): boolean;
  idle(): Promise<void>;
  /** Edits are neither written nor sent from here on. `resume` takes it back. */
  stop(): void;
  resume(): void;
  /** Let go of the lists held. */
  close(): void;
}

export const SEND_DELAY_MS = 500;
/** The waits before each retry of an edit the server failed on. */
export const RETRY_MS = [1_000, 5_000, 30_000];
/**
 * An answered edit stays on disk this long. The app may close before what the
 * screens show has been written too, and must not open on the body from before.
 */
export const FORGET_MS = 1_000;

const EDIT_PREFIX = "edit-";

export async function openOutbox(storage: DraftStorage, userId: string): Promise<Outbox> {
  const list = crypto.randomUUID();
  const entries: Entry[] = [];
  const forgetting = new Map<string, ReturnType<typeof setTimeout>>();
  const replacedBy = new Map<string, string>();
  const listeners = new Set<() => void>();
  const watchers = new Map<string, Set<BodyWatcher>>();
  const closing = new AbortController();
  let send: SendEdit | null = null;
  let sending: Entry | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastSeq = 0;
  let titles: ReadonlyMap<string, string> = new Map();
  let details: ReadonlyMap<string, DetailEdit> = new Map();
  let taskChanges: readonly ValueEdit[] = [];
  let issues: readonly Issue[] = [];
  let isStopped = false;

  const tell = () => {
    const nextTitles = new Map<string, string>();
    const nextDetails = new Map<string, DetailEdit>();
    const nextChanges: ValueEdit[] = [];
    const nextIssues: Issue[] = [];
    for (const { key, edit, trouble } of entries) {
      if (trouble) nextIssues.push({ key, trouble, edit });
      if (isAnswered(trouble)) continue;
      if (edit.kind === "title") nextTitles.set(edit.noteId, edit.to);
      if (edit.kind === "detail") nextDetails.set(edit.taskId, edit);
      if (edit.kind === "task") nextChanges.push(edit);
    }
    if (!isSameMap(nextTitles, titles)) titles = nextTitles;
    if (!isSameMap(nextDetails, details)) details = nextDetails;
    if (nextChanges.length !== taskChanges.length || nextChanges.some((edit, i) => edit !== taskChanges[i])) {
      taskChanges = nextChanges;
    }
    if (nextIssues.length !== issues.length || nextIssues.some((issue, i) => !isSameIssue(issue, issues[i]))) {
      issues = nextIssues;
    }
    for (const listener of listeners) listener();
  };

  const writer = createDraftWriter(storage, userId, () => tell());
  const keep = ({ key, seq, list, edit, trouble }: Entry) => {
    clearTimeout(forgetting.get(key));
    forgetting.delete(key);
    writer.write(
      EDIT_PREFIX + key,
      JSON.stringify({
        kind: "edit",
        key,
        seq,
        list,
        edit,
        trouble: isAnswered(trouble) ? trouble : null,
      } satisfies StoredEdit),
    );
  };
  const remove = (entry: Entry) => {
    takeOut(entry);
    forgetLater(entry.key);
  };
  const takeOut = (entry: Entry) => {
    const at = entries.indexOf(entry);
    if (at !== -1) entries.splice(at, 1);
  };
  /** `entry` is no longer wanted, nor what it went in place of: none of it may come back when the app opens again. */
  const cancel = (entry: Entry) => {
    takeOut(entry);
    const forgetAll = (key: string) => {
      for (const [old, next] of [...replacedBy]) if (next === key) forgetAll(old);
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
    if (next !== undefined && !writer.isKept(EDIT_PREFIX + next)) return void forgetLater(key);
    forgetting.delete(key);
    replacedBy.delete(key);
    writer.write(EDIT_PREFIX + key, null);
  };
  /** `next` holds all that `entry` did, and goes in its place. */
  const replace = (entry: Entry, next: Entry) => {
    replacedBy.set(entry.key, next.key);
    remove(entry);
  };

  const last = (slot: string) => [...entries].reverse().find(({ edit }) => slotOf(edit) === slot);
  /** The edit made on top of `entry`'s, if there is one. */
  const follower = (entry: Entry) =>
    entries.find((other) => other !== entry && other.seq > entry.seq && isSameRun(other.edit, entry.edit));
  const isUnsent = ({ trouble }: Entry) => trouble?.kind !== "inTrash";

  const add = (edit: Edit): Entry => {
    lastSeq = Math.max(Date.now(), lastSeq + 1);
    const entry: Entry = {
      ...{ key: crypto.randomUUID(), seq: lastSeq, list, edit },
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
    const delay = isOfNote(entry.edit) ? SEND_DELAY_MS : 0;
    Object.assign(entry, { trouble: null, failures: 0, due: Date.now() + delay });
    keep(entry);
    pump();
    tell();
  };

  function pump(): void {
    clearTimeout(timer);
    if (send === null || sending !== null || isStopped) return;
    const waiting = entries.filter(
      (entry) =>
        entry.trouble === null &&
        !entries.some(
          (other) => other.seq < entry.seq && other.trouble === null && laneOf(other.edit) === laneOf(entry.edit),
        ),
    );
    const next = waiting.find((entry) => entry.due <= Date.now());
    if (next) void sendOne(send, next);
    else if (waiting.length > 0) {
      timer = setTimeout(pump, Math.min(...waiting.map((entry) => entry.due)) - Date.now());
    }
  }

  async function sendOne(send: SendEdit, entry: Entry): Promise<void> {
    const { edit } = entry;
    if ((edit.kind === "body" || edit.kind === "detail") && docBytes(edit.doc) > BODY_MAX_BYTES) {
      refuse(entry, { kind: "tooLarge" });
      return pump();
    }
    sending = entry;
    entry.isSent = true;
    tell();
    try {
      const answered = await ask(send, entry, edit);
      if (!isStopped) answered();
    } catch (error) {
      if (isStopped) return;
      console.error("편집을 보내지 못했습니다:", error);
      const wait = RETRY_MS[entry.failures++];
      entry.due = Date.now() + (wait ?? 0);
      if (wait === undefined) refuse(entry, { kind: "failed" });
      else if (!entry.isFound) yieldToFollower(entry);
    } finally {
      sending = null;
    }
    tell();
    pump();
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
    }
  }

  function bodyAnswered(entry: Entry, { noteId, base }: BodyEdit, result: BodyResult, send: SendEdit): void {
    const open = [...(watchers.get(noteId) ?? [])];
    if (result.status === "saved") {
      const next = baseAt(result.version);
      for (const other of entries) {
        if (other === entry || !isSameRun(other.edit, entry.edit)) continue;
        other.edit = { ...(other.edit as BodyEdit), base: next };
        keep(other);
      }
      for (const watcher of open) watcher.onSaved(base.saveKey, next);
    } else if (open.length > 0 && !result.isNoteGone) {
      for (const watcher of open) watcher.onCopied(result.copyId);
    } else {
      send.onCopied(result.copyId, result.isNoteGone ? "noteGone" : "savedElsewhere");
    }
    remove(entry);
  }

  function titleAnswered(entry: Entry, result: TitleResult): void {
    // A title typed since is what the 사용자 is asked about, when that is refused too.
    if (result.status === "renamed" || follower(entry)) return remove(entry);
    settled(entry, result.title === null ? { kind: "noteGone" } : { kind: "titleKept", title: result.title });
  }

  function taskAnswered(entry: Entry, edit: ValueEdit, result: TaskResult): void {
    if (result.status === "applied") return landed(entry, edit, result.isInTrash);
    // An order has nothing to lose.
    if (edit.change.kind === "criterionMove") return remove(entry);
    // What was changed since is asked about together with this.
    if (yieldToFollower(entry)) return;
    settled(entry, result.status === "gone" ? { kind: "taskGone" } : { kind: "taskKept", value: result.value });
  }

  function detailAnswered(entry: Entry, edit: DetailEdit, result: DetailResult, send: SendEdit): void {
    if (result.status === "saved") return landed(entry, edit, result.isInTrash);
    send.onCopied(result.copyId, result.isTaskGone ? "taskGone" : "savedElsewhere");
    remove(entry);
  }

  /** The 태스크 has the edit. The 사용자 is told, once for each 태스크, when that was in a 휴지통 they had not seen it in. */
  function landed(entry: Entry, { taskId, seen }: TaskEdit, isInTrash: boolean): void {
    const isTold = entries.some(
      ({ edit, trouble }) => trouble?.kind === "inTrash" && !isOfNote(edit) && edit.taskId === taskId,
    );
    if (!isInTrash || seen.isInTrash || isTold || follower(entry)) return remove(entry);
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
    if (!next) return false;
    if (entry.edit.kind === "title") next.edit = { ...(next.edit as TitleEdit), from: entry.edit.from };
    if (entry.edit.kind === "task") {
      const later = next.edit as ValueEdit;
      const change = joined(entry.edit.change, later.change);
      if (isNoChange(change)) {
        cancel(entry);
        cancel(next);
        return true;
      }
      next.edit = { ...later, change };
    }
    Object.assign(next, { failures: entry.failures, due: Math.max(next.due, entry.due) });
    keep(next);
    replace(entry, next);
    return true;
  }
  function refuse(entry: Entry, trouble: Trouble): void {
    if (yieldToFollower(entry)) return;
    entry.trouble = trouble;
    tell();
  }

  /** Take over the edits of `lists`, which no living tab holds. */
  const adopt = async (lists: ReadonlySet<string>) => {
    const rows = await storage.list(userId);
    if (closing.signal.aborted) return;
    for (const [storedKey, value] of rows) {
      const stored = parseEdit(value);
      if (stored) {
        if (!lists.has(stored.list) || entries.some(({ key }) => key === stored.key) || forgetting.has(stored.key)) continue;
        const { key, seq, list, edit, trouble } = stored;
        entries.push({ key, seq, list, edit, trouble, isSent: true, isFound: true, failures: 0, due: 0 });
        lastSeq = Math.max(lastSeq, seq);
      } else if (lists.has(LEGACY)) {
        await adoptLegacy(storedKey, value);
      }
    }
    entries.sort((a, b) => a.seq - b.seq);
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
    if (!edits) return;
    const puts = edits.flatMap(([key, edit]) => {
      if (entries.some((entry) => entry.key === key)) return [];
      const entry = add(edit);
      Object.assign(entry, { key, isSent: true, isFound: true });
      const stored = { kind: "edit", key, seq: entry.seq, list, edit, trouble: null } satisfies StoredEdit;
      return [storage.put(userId, EDIT_PREFIX + key, JSON.stringify(stored))];
    });
    Promise.all(puts)
      .then(() => writer.write(storedKey, null))
      .catch((error: unknown) => console.error("지난 임시 저장을 옮기지 못했습니다:", error));
  };

  const found = new Set([LEGACY]);
  for (const [, value] of await storage.list(userId)) {
    const stored = parseEdit(value);
    if (stored) found.add(stored.list);
  }
  await claimLists({ userId, own: list, found, signal: closing.signal }, adopt);

  function changeText(edit: BodyEdit | DetailEdit): void {
    const waiting = last(slotOf(edit));
    const isMore = waiting !== undefined && isSameRun(waiting.edit, edit);
    if (isMore && !waiting.isSent) {
      waiting.edit = { ...edit, base: (waiting.edit as BodyEdit | DetailEdit).base };
      return changed(waiting);
    }
    if (isMore && waiting.trouble) addFor(waiting, edit);
    else changed(add(edit));
  }

  return {
    changeBody: (noteId, title, doc, base) => changeText({ kind: "body", noteId, title, base, doc }),
    changeDetail: (taskId, seen, doc, base) => changeText({ kind: "detail", taskId, seen, base, doc }),
    changeTask(taskId, seen, change) {
      const edit: ValueEdit = { kind: "task", taskId, seen, change };
      const waiting = last(slotOf(edit));
      // One the server has answered is the 사용자's to decide, and this another
      // edit. A move is one too: where it goes depends on the moves before it.
      if (!waiting || isAnswered(waiting.trouble) || change.kind === "criterionMove") {
        if (!isNoChange(change)) changed(add(edit));
        return;
      }
      const before = (waiting.edit as ValueEdit).change;
      edit.change = onTopOf(before, change);
      if (waiting.isSent && !waiting.trouble) {
        if (!isNoChange(edit.change)) changed(add(edit));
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
    changeTitle(noteId, from, to) {
      const waiting = last(`title ${noteId}`);
      if (!waiting) {
        if (from !== to) changed(add({ kind: "title", noteId, from, to }));
        return;
      }
      const { trouble } = waiting;
      const edit = waiting.edit as TitleEdit;
      if (isAnswered(trouble)) {
        // Still their answer to give, now about this title.
        waiting.edit = { ...edit, to };
        keep(waiting);
        if (trouble.kind === "titleKept" && trouble.title === to) cancel(waiting);
        tell();
      } else if (!waiting.isSent) {
        waiting.edit = { ...edit, to };
        if (edit.from !== to) return changed(waiting);
        cancel(waiting);
        tell();
      } else if (trouble) {
        addFor(waiting, { ...edit, to });
      } else {
        changed(add({ kind: "title", noteId, from: edit.to, to }));
      }
    },
    flush(noteId) {
      for (const entry of entries) {
        if ((noteId === undefined || isOf(noteId, entry.edit)) && entry.failures === 0) entry.due = 0;
      }
      pump();
    },
    status(noteId) {
      const own = entries.filter(({ edit, trouble }) => isOf(noteId, edit) && !isAnswered(trouble));
      if (own.length === 0) return "saved";
      if (own.some(({ trouble }) => trouble?.kind === "tooLarge")) return "tooLarge";
      if (own.some(({ trouble, failures }) => trouble !== null || failures > 0)) return "error";
      return own.some((entry) => entry === sending) ? "saving" : "pending";
    },
    body: (noteId) => last(`body ${noteId}`)?.edit as BodyEdit | undefined,
    isBodyOnItsWay: (noteId) =>
      entries.some(({ edit, trouble }) => edit.kind === "body" && edit.noteId === noteId && trouble === null),
    titles: () => titles,
    taskChanges: () => taskChanges,
    details: () => details,
    issues: () => issues,
    insist(key) {
      const entry = entries.find((other) => other.key === key);
      if (!entry) return;
      const { edit, trouble } = entry;
      if (edit.kind === "title" && trouble?.kind === "titleKept") {
        addFor(entry, { ...edit, from: trouble.title }).due = 0;
        pump();
      } else if (edit.kind === "task" && trouble?.kind === "taskKept") {
        addFor(entry, { ...edit, change: madeOver(trouble.value, edit.change) });
      }
    },
    drop(key) {
      const entry = entries.find((other) => other.key === key);
      if (!entry) return;
      cancel(entry);
      if (entry.edit.kind === "body") {
        for (const watcher of watchers.get(entry.edit.noteId) ?? []) watcher.onDropped(entry.edit.base.saveKey);
      }
      pump();
      tell();
    },
    watchBody(noteId, watcher) {
      const own = watchers.get(noteId) ?? new Set();
      watchers.set(noteId, own.add(watcher));
      tell();
      return () => {
        own.delete(watcher);
        tell();
      };
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    connect(next) {
      send = next;
      pump();
      return () => {
        send = null;
        clearTimeout(timer);
      };
    },
    hasUnsent: () => entries.some(isUnsent),
    count: () => new Set(entries.filter(isUnsent).map(({ edit }) => slotOf(edit))).size,
    isSending: () => entries.some(({ trouble }) => trouble === null),
    isAtRisk: () => entries.some(isUnsent) && (!writer.isIdle() || writer.hasFailed()),
    hasFailedToKeep: writer.hasFailed,
    async idle() {
      for (const [key, timer] of [...forgetting]) {
        clearTimeout(timer);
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
      for (const entry of entries) keep(entry);
      pump();
    },
    close() {
      closing.abort();
      listeners.clear();
      send = null;
      clearTimeout(timer);
    },
  };
}

const isOfNote = (edit: Edit): edit is NoteEdit => edit.kind === "body" || edit.kind === "title";
const isOf = (noteId: Id<"notes">, edit: Edit) => isOfNote(edit) && edit.noteId === noteId;

/** What an edit is of: the one text or value it changes. */
function slotOf(edit: Edit): string {
  if (edit.kind !== "task") return `${edit.kind} ${isOfNote(edit) ? edit.noteId : edit.taskId}`;
  const { change } = edit;
  return `task ${edit.taskId} ${change.kind}${"id" in change ? ` ${change.id}` : ""}`;
}
/** What the edits sent in the order made share. The order of a list depends on what is in it. */
const laneOf = (edit: Edit) => (edit.kind === "task" && "id" in edit.change ? `criteria ${edit.taskId}` : slotOf(edit));

/** Whether `next` goes on from `edit`, so that it can stand for both. */
function isSameRun(next: Edit, edit: Edit): boolean {
  if (slotOf(next) !== slotOf(edit)) return false;
  if (next.kind === "task" && edit.kind === "task") return isMadeOn(next.change, edit.change);
  return !("base" in next && "base" in edit) || next.base.saveKey === edit.base.saveKey;
}

const isSameMap = <T>(a: ReadonlyMap<string, T>, b: ReadonlyMap<string, T>) =>
  a.size === b.size && [...a].every(([id, value]) => b.get(id) === value);
const isSameIssue = (a: Issue, b: Issue) => a.key === b.key && a.trouble === b.trouble && a.edit === b.edit;
