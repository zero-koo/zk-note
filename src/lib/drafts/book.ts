/**
 * Edits not yet saved to the backend, kept on this device so that closing the
 * app offline does not lose them (issue #31, ADR-0015).
 *
 * A 노트's draft is one run of edits on one base version, keyed by the run's
 * `saveKey`: what `notes.saveBody` would be sent, plus a new title if there is
 * one. A 태스크's draft holds the fields changed and not yet sent, each sent
 * on its own. The last write wins, except for a detail, which names the run of
 * edits it is from as a 노트's body does (zk-note#15). A draft is dropped once
 * what it holds has reached the backend.
 *
 * Every change is written through at once. Writes to one draft are
 * coalesced: while one is in flight, only the newest value waits behind it.
 */

/** Where drafts live on this device, per 사용자. Values are opaque text. */
export interface DraftStorage {
  list(userId: string): Promise<Array<[key: string, value: string]>>;
  put(userId: string, key: string, value: string): Promise<void>;
  remove(userId: string, key: string): Promise<void>;
}

export interface NoteDraft {
  kind: "note";
  noteId: string;
  baseVersion: number;
  saveKey: string;
  /** The body as stored (ProseMirror JSON), when it has unsaved edits. */
  doc?: string;
  /** The title, when it has an unsaved edit. */
  title?: string;
}

/** A run of edits of a 태스크's detail on one base version. */
export interface DetailRun {
  baseVersion: number;
  saveKey: string;
}

/** A detail edited in a run, as `tasks.saveDetail` is sent it. */
export interface DetailEdit extends DetailRun {
  detail: string;
}

export interface TaskFields {
  title?: string;
  done?: boolean;
  detail?: DetailEdit;
}

export interface TaskDraft extends TaskFields {
  kind: "task";
  taskId: string;
}

export type Draft = NoteDraft | TaskDraft;

export interface DraftBook {
  /** The drafts this device held when the book was opened. */
  readonly found: readonly Draft[];
  putNote(draft: NoteDraft): void;
  dropNote(saveKey: string): void;
  /** Record task fields about to be sent. */
  changeTask(taskId: string, fields: TaskFields): void;
  /** The send of `fields` is over: forget each field still holding the value sent. */
  settleTask(taskId: string, fields: TaskFields): void;
  /** The 태스크's detail while its send is not over. */
  unsentDetail(taskId: string): DetailEdit | undefined;
  /** Call `listener` whenever some `unsentDetail` changes. Returns a function that stops it. */
  onDetailChange(listener: () => void): () => void;
  /** Whether any edit here has not reached the backend. */
  hasUnsent(): boolean;
  /** Resolves once every write made so far is on disk. */
  idle(): Promise<void>;
  /**
   * Delete every draft of this 사용자 on this device. The book keeps nothing
   * written after, unless deleting fails, which rejects.
   */
  discard(): Promise<void>;
}

const noteKey = (saveKey: string) => `note-${saveKey}`;
const taskKey = (taskId: string) => `task-${taskId}`;
const TASK_FIELDS = ["title", "done", "detail"] as const;

export async function openDraftBook(storage: DraftStorage, userId: string): Promise<DraftBook> {
  const found: Draft[] = [];
  for (const [, value] of await storage.list(userId)) {
    const draft = parseDraft(value);
    if (draft) found.push(draft);
  }
  return createDraftBook(storage, userId, found);
}

/** A book over drafts already read from `storage`. */
export function createDraftBook(
  storage: DraftStorage,
  userId: string,
  found: readonly Draft[] = [],
): DraftBook {
  const tasks = new Map<string, TaskDraft>();
  const notes = new Set<string>();
  for (const draft of found) {
    if (draft.kind === "task") tasks.set(draft.taskId, { ...draft });
    else notes.add(draft.saveKey);
  }

  const hasUnsent = () => notes.size > 0 || tasks.size > 0;
  const detailListeners = new Set<() => void>();
  const tellDetailChanged = () => detailListeners.forEach((listener) => listener());
  let discarded = false;

  /** Per key: the newest value not yet written (null deletes), and the write in flight. */
  const slots = new Map<string, { next: string | null | undefined; running: Promise<void> | null }>();
  const write = (key: string, value: string | null) => {
    if (discarded) return;
    const slot = slots.get(key) ?? { next: undefined, running: null };
    slots.set(key, slot);
    slot.next = value;
    if (slot.running) return;
    const drain = async () => {
      while (slot.next !== undefined) {
        const value = slot.next;
        slot.next = undefined;
        try {
          if (value === null) await storage.remove(userId, key);
          else await storage.put(userId, key, value);
        } catch (error) {
          console.error("임시 저장 실패:", error);
        }
      }
      slot.running = null;
    };
    slot.running = drain();
  };

  const writeTask = (taskId: string) => {
    const draft = tasks.get(taskId)!;
    if (TASK_FIELDS.some((f) => draft[f] !== undefined)) {
      write(taskKey(taskId), JSON.stringify(draft));
    } else {
      tasks.delete(taskId);
      write(taskKey(taskId), null);
    }
  };

  const idle = async () => {
    while ([...slots.values()].some((s) => s.running)) {
      await Promise.all([...slots.values()].map((s) => s.running));
    }
  };

  return {
    found,
    putNote(draft) {
      notes.add(draft.saveKey);
      write(noteKey(draft.saveKey), JSON.stringify(draft));
    },
    dropNote(saveKey) {
      notes.delete(saveKey);
      write(noteKey(saveKey), null);
    },
    changeTask(taskId, fields) {
      tasks.set(taskId, { ...tasks.get(taskId), kind: "task", taskId, ...defined(fields) });
      writeTask(taskId);
      if (fields.detail !== undefined) tellDetailChanged();
    },
    settleTask(taskId, fields) {
      const draft = tasks.get(taskId);
      if (!draft) return;
      for (const f of TASK_FIELDS) {
        if (fields[f] !== undefined && draft[f] === fields[f]) delete draft[f];
      }
      writeTask(taskId);
      if (fields.detail !== undefined) tellDetailChanged();
    },
    unsentDetail: (taskId) => tasks.get(taskId)?.detail,
    onDetailChange(listener) {
      detailListeners.add(listener);
      return () => detailListeners.delete(listener);
    },
    hasUnsent,
    idle,
    async discard() {
      discarded = true;
      try {
        await idle();
        for (const [key] of await storage.list(userId)) await storage.remove(userId, key);
      } catch (error) {
        discarded = false;
        throw error;
      }
    },
  };
}

function defined(fields: TaskFields): TaskFields {
  return Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
}

/** A run of edits starting now on `version` of a detail. */
export function newRun(version = 0): DetailRun {
  return { baseVersion: version, saveKey: crypto.randomUUID() };
}

const isOptional = (value: unknown, type: "string" | "boolean") =>
  value === undefined || typeof value === type;

/** A stored draft, or null for anything this version cannot read. */
/** Drafts kept in memory only: for tests, and when this device's storage cannot be opened. */
export function memoryDraftStorage(): DraftStorage & { rows: Map<string, string> } {
  const rows = new Map<string, string>();
  return {
    rows,
    list: async (userId) =>
      [...rows].flatMap(([id, value]) => {
        const [owner, key] = JSON.parse(id) as [string, string];
        return owner === userId ? [[key, value] as [string, string]] : [];
      }),
    put: async (userId, key, value) => void rows.set(JSON.stringify([userId, key]), value),
    remove: async (userId, key) => void rows.delete(JSON.stringify([userId, key])),
  };
}

export function parseDraft(value: string): Draft | null {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(value) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null) return null;
  if (
    raw.kind === "note" &&
    typeof raw.noteId === "string" &&
    typeof raw.baseVersion === "number" &&
    typeof raw.saveKey === "string" &&
    isOptional(raw.doc, "string") &&
    isOptional(raw.title, "string")
  ) {
    return raw as unknown as NoteDraft;
  }
  if (
    raw.kind === "task" &&
    typeof raw.taskId === "string" &&
    isOptional(raw.title, "string") &&
    isOptional(raw.done, "boolean")
  ) {
    const detail = parseDetailEdit(raw.detail);
    if (detail !== null) return { ...(raw as unknown as TaskDraft), detail };
  }
  return null;
}

/** Null for what cannot be read. A bare string was kept before details had versions. */
function parseDetailEdit(raw: unknown): DetailEdit | undefined | null {
  if (raw === undefined) return undefined;
  if (typeof raw === "string") return { detail: raw, ...newRun() };
  const edit = raw as Partial<DetailEdit> | null;
  const isEdit =
    typeof edit?.detail === "string" && typeof edit.baseVersion === "number" && typeof edit.saveKey === "string";
  return isEdit ? (edit as DetailEdit) : null;
}
