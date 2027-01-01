/**
 * Edits as they lie on this device (ADR-0015, ADR-0026): what this version
 * writes, and the drafts of apps from before. One it cannot read stays there.
 */

import type { Id } from "../../../convex/_generated/dataModel.js";
import type { TaskChange } from "../../../convex/taskChange.ts";
import { STATUSES } from "../../../convex/taskStatus.ts";
import { NEW_NOTE_TITLE } from "../note-title.ts";
import { type Answered, type Base, type Edit, isMaking, pointsAt, type SeenTask } from "./edits.ts";
import { isLocalId } from "./names.ts";

const KINDS = ["edit", "localEdit", "attachmentEdit"] as const;

interface StoredEdit {
  /**
   * An app from before there were local ids would send one as it is, so it
   * must not take an edit that has one for its own. One from before 첨부 had
   * them would save a body without the 첨부, so an edit with one of those is
   * told apart again.
   */
  kind: (typeof KINDS)[number];
  key: string;
  seq: number;
  list: string;
  edit: Edit;
  trouble: Answered | null;
}

export const storedEdit = (stored: Omit<StoredEdit, "kind">): string =>
  JSON.stringify({ kind: kindOf(stored.edit), ...stored } satisfies StoredEdit);

/** Whether the text of an edit has the local id of an 첨부 in it, inside a document kept as text or not. */
const HAS_NEW_ATTACHMENT = /attachmentId\W+local-/u;
function kindOf(edit: Edit): StoredEdit["kind"] {
  if (!isMaking(edit) && pointsAt(edit).length === 0) {
    return "edit";
  }
  return HAS_NEW_ATTACHMENT.test(JSON.stringify(edit)) ? "attachmentEdit" : "localEdit";
}

/** The real id the server gave to what was made on this device, and when. */
interface StoredMade {
  localId: string;
  realId: string;
  at: number;
}
export const MADE_PREFIX = "made-";
export const storedMade = (made: StoredMade): string => JSON.stringify({ kind: "made", ...made });

export function parseMade(value: string): StoredMade | null {
  const { kind, localId, realId, at } = parseObject(value);
  if (kind !== "made" || !isText(localId) || !isLocalId(localId) || !isText(realId) || typeof at !== "number") {
    return null;
  }
  return { localId, realId, at };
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
  if (
    !((KINDS as readonly unknown[]).includes(raw.kind) && isText(raw.key)) ||
    typeof raw.seq !== "number" ||
    !isText(raw.list)
  ) {
    return null;
  }
  if (!isEdit(asObject(raw.edit)) || (raw.trouble !== null && !isStoredAnswer(asObject(raw.trouble)))) {
    return null;
  }
  return raw as unknown as StoredEdit;
}

function isStoredAnswer({ kind, title, value, folder, project, without }: Raw): boolean {
  if (kind === "titleKept") {
    return isText(title);
  }
  if (kind === "taskKept") {
    return isTextOrNull(value) || isCriterion(value) || isDue(value);
  }
  if (kind === "moveKept") {
    return isPlace(folder);
  }
  if (kind === "projectKept") {
    return isPlace(project);
  }
  if (kind === "madeWithout") {
    return Array.isArray(without) && without.every(isText);
  }
  return ["noteGone", "folderGone", "projectGone", "taskGone", "inTrash"].includes(String(kind));
}

const isImageSize = ({ width, height }: Raw) => typeof width === "number" && typeof height === "number";

function isEdit(edit: Raw): boolean {
  switch (edit.kind) {
    case "title":
      return isText(edit.noteId) && isTextOrNull(edit.from) && isText(edit.to);
    case "body":
      return isText(edit.noteId) && isText(edit.title) && isText(edit.doc) && isBase(asObject(edit.base));
    case "task":
      return (
        isText(edit.taskId) &&
        isSeen(asObject(edit.seen)) &&
        isChange(asObject(edit.change)) &&
        (edit.duplicate === undefined || isTextOrNull(asObject(edit.duplicate).of))
      );
    case "detail":
      return isText(edit.taskId) && isSeen(asObject(edit.seen)) && isText(edit.doc) && isBase(asObject(edit.base));
    case "newNote":
      return isText(edit.noteId) && isText(edit.title) && isTextOrNull(edit.folderId) && typeof edit.at === "number";
    case "newDay":
      return isText(edit.noteId) && isText(edit.date) && typeof edit.at === "number";
    case "newTask":
      return isText(edit.taskId) && isText(asObject(edit.task).title) && typeof edit.at === "number";
    case "newAttachment":
      return (
        isText(edit.attachmentId) &&
        isTextOrNull(edit.noteId) &&
        isText(edit.fileName) &&
        isText(edit.mimeType) &&
        typeof edit.size === "number" &&
        (edit.imageSize === undefined || isImageSize(asObject(edit.imageSize))) &&
        isTextOrNull(edit.storageId) &&
        typeof edit.at === "number"
      );
    case "move":
      return isText(edit.noteId) && isText(edit.title) && isPlace(edit.from) && isPlace(edit.to);
    case "noteProject":
      return (
        isText(edit.noteId) &&
        isText(edit.title) &&
        isPlace(edit.from) &&
        isPlace(edit.to) &&
        typeof edit.updatedAt === "number"
      );
    case "noteTrash":
      return isText(edit.noteId) && isText(asObject(edit.note)._id) && isText(asObject(edit.note).title) && isTrashing(edit);
    case "newHabit":
      return isText(edit.habitId) && isHabit(asObject(edit.habit)) && isText(edit.today);
    case "habit":
      return (
        isText(edit.habitId) &&
        isText(edit.name) &&
        typeof edit.change === "object" &&
        edit.change !== null &&
        isText(edit.today)
      );
    case "habitCheck":
      return isText(edit.habitId) && isText(edit.name) && isText(edit.date) && typeof edit.isDone === "boolean";
    case "taskTrash":
      return isText(edit.taskId) && isTask(asObject(edit.task)) && isTrashing(edit);
    default:
      return false;
  }
}

const isHabit = ({ name, icon, rule }: Raw) => isText(name) && isText(icon) && isText(asObject(rule).kind);

const isTrashing = ({ to, at }: Raw) => typeof to === "boolean" && typeof at === "number";

const isTask = ({ _id, title, status }: Raw) => isText(_id) && isText(title) && status !== null && isStatusOrNull(status);

const isPlace = (value: unknown) => value === null || (isText(asObject(value).id) && isText(asObject(value).name));

const isSeen = ({ title, status, isInTrash }: Raw) =>
  isText(title) && isStatusOrNull(status) && typeof isInTrash === "boolean";

const isDue = (value: unknown) => isText(asObject(value).date) && isTextOrNull(asObject(value).time);

const isCriterion = (value: unknown) => isText(asObject(value).text) && typeof asObject(value).done === "boolean";

const isFromTo = ({ from, to }: Raw) => isTextOrNull(from) && isTextOrNull(to);

function isChange({ kind, from, to, time, id, beforeId }: Raw): boolean {
  switch (kind as TaskChange["kind"]) {
    case "title":
      return isTextOrNull(from) && isText(to);
    case "status":
      return isStatusOrNull(from) && to !== null && isStatusOrNull(to);
    case "dueDate":
      return isFromTo({ from, to }) && (time === undefined || isFromTo(asObject(time)));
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
  if (raw.kind === "note") {
    return noteEdits(raw, id);
  }
  if (raw.kind === "task") {
    return taskEdits(raw, id);
  }
  return null;
}

/** A 노트's unsent edits as apps before zk-note#18 kept them: one run on one version. */
function noteEdits({ noteId, baseVersion, saveKey, doc, title }: Raw, id: string): [string, Edit][] | null {
  if (!isText(noteId) || typeof baseVersion !== "number" || !isText(saveKey)) {
    return null;
  }
  if ((doc !== undefined && !isText(doc)) || (title !== undefined && !isText(title))) {
    return null;
  }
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
  if (!isText(taskId) || (title !== undefined && !isText(title))) {
    return null;
  }
  if (done !== undefined && typeof done !== "boolean") {
    return null;
  }
  const text = detail === undefined ? undefined : legacyDetail(detail, id);
  if (text === null) {
    return null;
  }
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
  if (isText(raw)) {
    return { doc: raw, base: { version: 0, saveKey: id } };
  }
  const { detail, baseVersion, saveKey } = asObject(raw);
  if (!isText(detail) || typeof baseVersion !== "number" || !isText(saveKey)) {
    return null;
  }
  return { doc: detail, base: { version: baseVersion, saveKey } };
}
