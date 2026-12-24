/**
 * Edits as they lie on this device (ADR-0015, ADR-0026): what this version
 * writes, and the drafts of apps from before. One it cannot read stays there.
 */

import type { Id } from "../../../convex/_generated/dataModel";
import type { TaskChange } from "../../../convex/taskChange";
import { STATUSES } from "../../../convex/taskStatus";
import { NEW_NOTE_TITLE } from "../note-title";
import type { Answered, Base, Edit, SeenTask, Trouble } from "./outbox";

export interface StoredEdit {
  kind: "edit";
  key: string;
  seq: number;
  list: string;
  edit: Edit;
  trouble: Answered | null;
}

type Raw = Record<string, unknown>;

const isText = (value: unknown): value is string => typeof value === "string";
const isTextOrNull = (value: unknown) => value === null || isText(value);
const isStatusOrNull = (value: unknown) => value === null || (STATUSES as readonly unknown[]).includes(value);
const asObject = (value: unknown): Raw => (typeof value === "object" && value !== null ? (value as Raw) : {});

function parseObject(value: string): Raw {
  try {
    return asObject(JSON.parse(value));
  } catch {
    return {};
  }
}

const isBase = ({ version, saveKey }: Raw) => typeof version === "number" && isText(saveKey);

export function parseEdit(value: string): StoredEdit | null {
  const raw = parseObject(value);
  if (raw.kind !== "edit" || !isText(raw.key) || typeof raw.seq !== "number" || !isText(raw.list)) return null;
  if (!isEdit(asObject(raw.edit)) || (raw.trouble !== null && !isStoredAnswer(asObject(raw.trouble)))) return null;
  return raw as unknown as StoredEdit;
}

export function isAnswered(trouble: Trouble | null): trouble is Answered {
  return trouble !== null && trouble.kind !== "tooLarge" && trouble.kind !== "failed";
}

function isStoredAnswer({ kind, title, value }: Raw): boolean {
  if (kind === "titleKept") return isText(title);
  if (kind === "taskKept") return isTextOrNull(value) || isCriterion(value);
  return kind === "noteGone" || kind === "taskGone" || kind === "inTrash";
}

function isEdit(edit: Raw): boolean {
  switch (edit.kind) {
    case "title":
      return isText(edit.noteId) && isTextOrNull(edit.from) && isText(edit.to);
    case "body":
      return isText(edit.noteId) && isText(edit.title) && isText(edit.doc) && isBase(asObject(edit.base));
    case "task":
      return isText(edit.taskId) && isSeen(asObject(edit.seen)) && isChange(asObject(edit.change));
    case "detail":
      return isText(edit.taskId) && isSeen(asObject(edit.seen)) && isText(edit.doc) && isBase(asObject(edit.base));
    default:
      return false;
  }
}

const isSeen = ({ title, status, isInTrash }: Raw) =>
  isText(title) && isStatusOrNull(status) && typeof isInTrash === "boolean";

const isCriterion = (value: unknown) => isText(asObject(value).text) && typeof asObject(value).done === "boolean";

function isChange({ kind, from, to, id, beforeId }: Raw): boolean {
  switch (kind as TaskChange["kind"]) {
    case "title":
      return isTextOrNull(from) && isText(to);
    case "status":
      return isStatusOrNull(from) && to !== null && isStatusOrNull(to);
    case "dueDate":
      return isTextOrNull(from) && isTextOrNull(to);
    case "criterion":
      return isText(id) && (from === null || isCriterion(from)) && (to === null || isCriterion(to));
    case "criterionMove":
      return isText(id) && isTextOrNull(beforeId);
    default:
      return false;
  }
}

/** A short name for `text`, the same each time. */
export async function digest(text: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(bytes).slice(0, 8)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * The edits in a draft of an app from before the outbox, each with its key.
 * Null for anything else.
 *
 * @param id  The name of the draft and what it holds, which the keys are made from.
 */
export function parseLegacyDraft(value: string, id: string): [key: string, edit: Edit][] | null {
  const raw = parseObject(value);
  if (raw.kind === "note") return noteEdits(raw, id);
  if (raw.kind === "task") return taskEdits(raw, id);
  return null;
}

/** A 노트's unsent edits as apps before zk-note#18 kept them: one run on one version. */
function noteEdits({ noteId, baseVersion, saveKey, doc, title }: Raw, id: string): [string, Edit][] | null {
  if (!isText(noteId) || typeof baseVersion !== "number" || !isText(saveKey)) return null;
  if ((doc !== undefined && !isText(doc)) || (title !== undefined && !isText(title))) return null;
  const note = noteId as Id<"notes">;
  const base: Base = { version: baseVersion, saveKey };
  const key = `${saveKey}-${id}`;
  return [
    ...(title === undefined ? [] : [[`${key}-title`, { kind: "title", noteId: note, from: null, to: title }]]),
    ...(doc === undefined ? [] : [[key, { kind: "body", noteId: note, title: title ?? NEW_NOTE_TITLE, base, doc }]]),
  ] as [string, Edit][];
}

/** What a 태스크 is called where its title was not kept. */
const UNKNOWN_TASK = "제목을 모르는 태스크";

/** The changed fields of a 태스크 as apps before zk-note#19 kept them. */
function taskEdits({ taskId, title, done, detail }: Raw, id: string): [string, Edit][] | null {
  if (!isText(taskId) || (title !== undefined && !isText(title))) return null;
  if (done !== undefined && typeof done !== "boolean") return null;
  const text = detail === undefined ? undefined : legacyDetail(detail, id);
  if (text === null) return null;
  const seen: SeenTask = { title: title ?? UNKNOWN_TASK, status: null, isInTrash: false };
  const task = { taskId: taskId as Id<"tasks">, seen };
  const value = (change: TaskChange): [string, Edit] => [`${id}-${change.kind}`, { kind: "task", ...task, change }];
  return [
    ...(title === undefined ? [] : [value({ kind: "title", from: null, to: title })]),
    ...(done === undefined ? [] : [value({ kind: "status", from: null, to: done ? "done" : "todo" })]),
    ...(text === undefined ? [] : [[`${id}-detail`, { kind: "detail", ...task, ...text }] as [string, Edit]]),
  ];
}

/** A bare string was kept before details had versions. */
function legacyDetail(raw: unknown, id: string): { doc: string; base: Base } | null {
  if (isText(raw)) return { doc: raw, base: { version: 0, saveKey: id } };
  const { detail, baseVersion, saveKey } = asObject(raw);
  if (!isText(detail) || typeof baseVersion !== "number" || !isText(saveKey)) return null;
  return { doc: detail, base: { version: baseVersion, saveKey } };
}
