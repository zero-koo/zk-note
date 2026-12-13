/**
 * Sending what drafts hold. A 태스크 change is recorded before it is sent
 * and forgotten once the send is over, landed or refused: a refused change
 * is one the backend will not take, so keeping it would only refuse again.
 * A 노트 draft found on opening is sent with the base version it was made
 * on, so a 노트 saved elsewhere in the meantime keeps that save and the
 * draft goes into a 충돌 사본 (ADR-0014). A 노트 draft whose send fails is
 * kept for the next start.
 */

import type { DraftBook, NoteDraft, TaskFields } from "./book";

export interface TaskMutations {
  update(args: { taskId: string; title?: string; detail?: string }): Promise<unknown>;
  updateStatus(args: { taskId: string; status: "todo" | "done" }): Promise<unknown>;
}

export interface NoteMutations {
  update(args: { noteId: string; title: string }): Promise<unknown>;
  saveBody(args: {
    noteId: string;
    baseVersion: number;
    doc: string;
    saveKey: string;
  }): Promise<{ status: "saved" } | { status: "conflict"; copyId: string }>;
}

export async function sendTaskFields(
  book: DraftBook,
  mutations: TaskMutations,
  taskId: string,
  fields: TaskFields,
): Promise<void> {
  book.changeTask(taskId, fields);
  const { done, title, detail } = fields;
  try {
    await Promise.all([
      title !== undefined || detail !== undefined
        ? mutations.update({ taskId, title, detail })
        : null,
      done !== undefined
        ? mutations.updateStatus({ taskId, status: done ? "done" : "todo" })
        : null,
    ]);
  } finally {
    book.settleTask(taskId, fields);
  }
}

/** Returns the 충돌 사본 the body went into, if it went into one. */
export async function sendNoteDraft(
  book: DraftBook,
  mutations: NoteMutations,
  draft: NoteDraft,
): Promise<string | null> {
  const { noteId, baseVersion, saveKey, doc, title } = draft;
  if (title !== undefined) await mutations.update({ noteId, title });
  let copyId: string | null = null;
  if (doc !== undefined) {
    const result = await mutations.saveBody({ noteId, baseVersion, doc, saveKey });
    if (result.status === "conflict") copyId = result.copyId;
  }
  book.dropNote(saveKey);
  return copyId;
}
