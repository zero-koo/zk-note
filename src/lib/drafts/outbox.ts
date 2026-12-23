/**
 * Edits of 노트 on their way to the server (ADR-0026). An editor puts its
 * edits here and never sends one itself. Each is written to this device at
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
 * 노트 it goes into a 충돌 사본 rather than over what it never saw.
 * Each tab sends only the edits of the lists it holds (lists.ts).
 */

import type { Id } from "../../../convex/_generated/dataModel";
import type { BodyResult, TitleResult } from "../../../convex/appliedEdits";
import { BODY_MAX_BYTES, docBytes } from "../../../convex/noteDoc";
import { NEW_NOTE_TITLE } from "../note-title";
import type { DraftStorage } from "./book";
import { claimLists, LEGACY } from "./lists";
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

export interface SendEdit {
  body(edit: BodyEdit & { key: string }): Promise<BodyResult>;
  title(edit: TitleEdit & { key: string }): Promise<TitleResult>;
  /** Tell of a 충돌 사본 no open editor has told of. */
  onCopied(copyId: Id<"notes">, isNoteGone: boolean): void;
}

/** Why an edit needs the 사용자: until then it stays here. */
export type Trouble =
  | { kind: "tooLarge" }
  /** The server failed on it, and on every retry. */
  | { kind: "failed" }
  /** The 노트 was given `title` elsewhere first. */
  | { kind: "titleKept"; title: string }
  /** The 노트 whose title it is was deleted elsewhere. */
  | { kind: "noteGone" };
/** The server's word on a title, which lasts across restarts. The other troubles are tried again. */
type Answered = Extract<Trouble, { kind: "titleKept" | "noteGone" }>;
const isAnswered = (trouble: Trouble | null): trouble is Answered =>
  trouble?.kind === "titleKept" || trouble?.kind === "noteGone";

interface Entry {
  key: string;
  seq: number;
  /** The tab whose it is. */
  list: string;
  edit: NoteEdit;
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
  noteId: Id<"notes">;
  trouble: Trouble;
  edit: NoteEdit;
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
  /** Send what waits for typing to pause now, of every 노트 when none is given. */
  flush(noteId?: Id<"notes">): void;
  status(noteId: Id<"notes">): SaveStatus;
  /** The newest body not yet answered for. The same object until it changes. */
  body(noteId: Id<"notes">): BodyEdit | undefined;
  /** Whether a body of the 노트 may still turn out to be saved or copied. */
  isBodyOnItsWay(noteId: Id<"notes">): boolean;
  /** The titles not yet answered for, by 노트. The same map until one changes. */
  titles(): ReadonlyMap<string, string>;
  /** Oldest first. The same array until one comes or goes. */
  issues(): readonly Issue[];
  /** Give the 노트 the 사용자's title after all. */
  insistTitle(key: string): void;
  /** Give the edit up. */
  drop(key: string): void;
  /** For the editor that has the 노트 open. Returns what says it closed. */
  watchBody(noteId: Id<"notes">, watcher: BodyWatcher): () => void;
  isOpen(noteId: Id<"notes">): boolean;
  subscribe(listener: () => void): () => void;
  /** Start sending. Returns what stops it. */
  connect(send: SendEdit): () => void;
  /** Whether an edit here has not been answered, or is waiting for the 사용자. */
  hasUnsent(): boolean;
  /** How many bodies and titles those are of. */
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
  let issues: readonly Issue[] = [];
  let isStopped = false;

  const tell = () => {
    const nextTitles = new Map<string, string>();
    const nextIssues: Issue[] = [];
    for (const { key, edit, trouble } of entries) {
      if (trouble) nextIssues.push({ key, noteId: edit.noteId, trouble, edit });
      if (edit.kind === "title" && !isAnswered(trouble)) nextTitles.set(edit.noteId, edit.to);
    }
    if (nextTitles.size !== titles.size || [...nextTitles].some(([id, title]) => titles.get(id) !== title)) {
      titles = nextTitles;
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
    writer.write(EDIT_PREFIX + key, JSON.stringify({ kind: "edit", key, seq, list, edit, trouble: isAnswered(trouble) ? trouble : null } satisfies StoredEdit));
  };
  const remove = ({ key }: Entry) => {
    const at = entries.findIndex((entry) => entry.key === key);
    if (at === -1) return;
    entries.splice(at, 1);
    forgetLater(key);
  };
  const forgetLater = (key: string) => forgetting.set(key, setTimeout(() => forget(key), FORGET_MS));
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

  const last = (noteId: Id<"notes">, kind: NoteEdit["kind"]) =>
    [...entries].reverse().find(({ edit }) => edit.noteId === noteId && edit.kind === kind);
  /** The edit made on top of `entry`'s, if there is one. */
  const follower = (entry: Entry) =>
    entries.find((other) => other !== entry && other.seq > entry.seq && isSameRun(other.edit, entry.edit));

  const add = (edit: NoteEdit): Entry => {
    lastSeq = Math.max(Date.now(), lastSeq + 1);
    const entry: Entry = {
      ...{ key: crypto.randomUUID(), seq: lastSeq, list, edit },
      ...{ trouble: null, isSent: false, isFound: false, failures: 0, due: 0 },
    };
    entries.push(entry);
    return entry;
  };
  /** `entry` changed: it goes out once typing pauses. */
  const changed = (entry: Entry) => {
    Object.assign(entry, { trouble: null, failures: 0, due: Date.now() + SEND_DELAY_MS });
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
          (other) =>
            other.seq < entry.seq &&
            other.trouble === null &&
            other.edit.kind === entry.edit.kind &&
            other.edit.noteId === entry.edit.noteId,
        ),
    );
    const next = waiting.find((entry) => entry.due <= Date.now());
    if (next) void sendOne(send, next);
    else if (waiting.length > 0) {
      timer = setTimeout(pump, Math.min(...waiting.map((entry) => entry.due)) - Date.now());
    }
  }

  async function sendOne(send: SendEdit, entry: Entry): Promise<void> {
    const { key, edit } = entry;
    if (edit.kind === "body" && docBytes(edit.doc) > BODY_MAX_BYTES) {
      refuse(entry, { kind: "tooLarge" });
      return pump();
    }
    sending = entry;
    entry.isSent = true;
    tell();
    try {
      if (edit.kind === "body") {
        const result = await send.body({ key, ...edit });
        if (!isStopped) bodyAnswered(entry, edit, result, send);
      } else {
        const result = await send.title({ key, ...edit });
        if (!isStopped) titleAnswered(entry, result);
      }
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
      send.onCopied(result.copyId, result.isNoteGone);
    }
    remove(entry);
  }

  function titleAnswered(entry: Entry, result: TitleResult): void {
    // A title typed since is what the 사용자 is asked about, when that is refused too.
    if (result.status === "renamed" || follower(entry)) return remove(entry);
    entry.trouble = result.title === null ? { kind: "noteGone" } : { kind: "titleKept", title: result.title };
    keep(entry);
  }

  /**
   * The server did not take `entry`, so what was typed since goes in its
   * place. Had the server taken it in an earlier run after all, that would
   * make a 충돌 사본, so one found is retried first.
   */
  function yieldToFollower(entry: Entry): boolean {
    const next = follower(entry);
    if (!next) return false;
    if (entry.edit.kind === "title") next.edit = { ...(next.edit as TitleEdit), from: entry.edit.from };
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
   * An unsent 노트 as kept by an app from before this list. Its edits get keys
   * made from what it holds, so moving it twice, after the app closed midway,
   * sends nothing twice. One an old tab still open has written over since is
   * another edit. It is deleted once the new ones are on disk.
   */
  const adoptLegacy = async (storedKey: string, value: string) => {
    const draft = parseLegacyDraft(value);
    if (!draft) return;
    const { noteId, baseVersion, saveKey, doc, title } = draft;
    const base = { version: baseVersion, saveKey };
    const edits: [string, NoteEdit][] = [];
    const id = `${saveKey}-${await digest(value)}`;
    if (title !== undefined) edits.push([`${id}-title`, { kind: "title", noteId, from: null, to: title }]);
    if (doc !== undefined) edits.push([id, { kind: "body", noteId, title: title ?? NEW_NOTE_TITLE, base, doc }]);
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

  return {
    changeBody(noteId, title, doc, base) {
      const edit: BodyEdit = { kind: "body", noteId, title, base, doc };
      const waiting = last(noteId, "body");
      const isMore = waiting !== undefined && isSameRun(waiting.edit, edit);
      if (isMore && !waiting.isSent) {
        waiting.edit = { ...edit, base: (waiting.edit as BodyEdit).base };
        return changed(waiting);
      }
      const next = add(edit);
      changed(next);
      if (isMore && waiting.trouble) replace(waiting, next);
    },
    changeTitle(noteId, from, to) {
      const waiting = last(noteId, "title");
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
        if (trouble.kind === "titleKept" && trouble.title === to) remove(waiting);
        tell();
      } else if (!waiting.isSent) {
        waiting.edit = { ...edit, to };
        if (edit.from !== to) return changed(waiting);
        remove(waiting);
        tell();
      } else if (trouble) {
        const next = add({ ...edit, to });
        changed(next);
        replace(waiting, next);
      } else {
        changed(add({ kind: "title", noteId, from: edit.to, to }));
      }
    },
    flush(noteId) {
      for (const entry of entries) {
        if ((noteId === undefined || entry.edit.noteId === noteId) && entry.failures === 0) entry.due = 0;
      }
      pump();
    },
    status(noteId) {
      const own = entries.filter(({ edit, trouble }) => edit.noteId === noteId && !isAnswered(trouble));
      if (own.length === 0) return "saved";
      if (own.some(({ trouble }) => trouble?.kind === "tooLarge")) return "tooLarge";
      if (own.some(({ trouble, failures }) => trouble !== null || failures > 0)) return "error";
      return own.some((entry) => entry === sending) ? "saving" : "pending";
    },
    body: (noteId) => last(noteId, "body")?.edit as BodyEdit | undefined,
    isBodyOnItsWay: (noteId) =>
      entries.some(({ edit, trouble }) => edit.kind === "body" && edit.noteId === noteId && trouble === null),
    titles: () => titles,
    issues: () => issues,
    insistTitle(key) {
      const entry = entries.find((other) => other.key === key);
      if (entry?.trouble?.kind !== "titleKept") return;
      const { noteId, to } = entry.edit as TitleEdit;
      const from = entry.trouble.title;
      remove(entry);
      const next = add({ kind: "title", noteId, from, to });
      changed(next);
      next.due = 0;
      pump();
    },
    drop(key) {
      const entry = entries.find((other) => other.key === key);
      if (!entry) return;
      remove(entry);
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
    isOpen: (noteId) => (watchers.get(noteId)?.size ?? 0) > 0,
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
    hasUnsent: () => entries.length > 0,
    count: () => new Set(entries.map(({ edit }) => `${edit.kind} ${edit.noteId}`)).size,
    isSending: () => entries.some(({ trouble }) => trouble === null),
    isAtRisk: () => entries.length > 0 && (!writer.isIdle() || writer.hasFailed()),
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

interface StoredEdit {
  kind: "edit";
  key: string;
  seq: number;
  list: string;
  edit: NoteEdit;
  trouble: Answered | null;
}

async function digest(text: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(bytes).slice(0, 8)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

const isSameRun = (a: NoteEdit, b: NoteEdit) =>
  a.noteId === b.noteId &&
  (a.kind === "body" && b.kind === "body" ? a.base.saveKey === b.base.saveKey : a.kind === "title" && b.kind === "title");

const isSameIssue = (a: Issue, b: Issue) => a.key === b.key && a.trouble === b.trouble && a.edit === b.edit;

function parseObject(value: string): Record<string, unknown> | null {
  try {
    const raw: unknown = JSON.parse(value);
    return typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Null for what this version cannot read, which stays on disk. */
function parseEdit(value: string): StoredEdit | null {
  const raw = parseObject(value);
  if (raw?.kind !== "edit" || typeof raw.key !== "string" || typeof raw.seq !== "number") return null;
  if (typeof raw.list !== "string" || !isNoteEdit(raw.edit)) return null;
  if (raw.trouble !== null && !isStoredAnswer(raw.trouble)) return null;
  return raw as unknown as StoredEdit;
}

function isStoredAnswer(value: unknown): value is Answered {
  const trouble = value as Record<string, unknown> | undefined;
  return trouble?.kind === "noteGone" || (trouble?.kind === "titleKept" && typeof trouble.title === "string");
}

function isNoteEdit(value: unknown): value is NoteEdit {
  const edit = value as Record<string, unknown> | null | undefined;
  if (typeof edit?.noteId !== "string") return false;
  if (edit.kind === "title") return typeof edit.to === "string" && (edit.from === null || typeof edit.from === "string");
  const base = edit.base as Partial<Base> | undefined;
  return (
    edit.kind === "body" &&
    typeof edit.doc === "string" &&
    typeof edit.title === "string" &&
    typeof base?.version === "number" &&
    typeof base.saveKey === "string"
  );
}

/** A 노트's unsent edits as apps before zk-note#18 kept them: one run on one version (ADR-0015). */
interface LegacyDraft {
  noteId: Id<"notes">;
  baseVersion: number;
  saveKey: string;
  doc?: string;
  title?: string;
}

function parseLegacyDraft(value: string): LegacyDraft | null {
  const raw = parseObject(value);
  const isText = (field: unknown) => field === undefined || typeof field === "string";
  const isDraft =
    raw?.kind === "note" &&
    typeof raw.noteId === "string" &&
    typeof raw.baseVersion === "number" &&
    typeof raw.saveKey === "string" &&
    isText(raw.doc) &&
    isText(raw.title);
  return isDraft ? (raw as unknown as LegacyDraft) : null;
}
