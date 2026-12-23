/**
 * Sending what drafts hold. A 태스크 change is recorded before it is sent
 * and forgotten once the send is over, landed or refused: a refused change
 * is one the backend will not take, so keeping it would only refuse again.
 * A detail saved elsewhere in the meantime is not a refusal: this one lands
 * in a 충돌 사본 instead.
 */

import type { Id } from "../../../convex/_generated/dataModel";
import type { DetailEdit, DraftBook, TaskFields } from "./book";

/** What a save made on a base version came to. */
type SaveResult = { status: "saved" } | { status: "conflict"; copyId: Id<"notes"> };

export interface TaskMutations {
  update(args: { taskId: string; title: string }): Promise<unknown>;
  saveDetail(args: { taskId: string } & DetailEdit): Promise<SaveResult>;
  updateStatus(args: { taskId: string; status: "todo" | "done" }): Promise<unknown>;
}

/** Returns the 충돌 사본 the detail went into, if it went into one. */
export async function sendTaskFields(
  book: DraftBook,
  mutations: TaskMutations,
  taskId: string,
  fields: TaskFields,
): Promise<Id<"notes"> | null> {
  book.changeTask(taskId, fields);
  const { done, title, detail } = fields;
  try {
    const [saved] = await Promise.all([
      detail !== undefined ? mutations.saveDetail({ taskId, ...detail }) : null,
      title !== undefined ? mutations.update({ taskId, title }) : null,
      done !== undefined
        ? mutations.updateStatus({ taskId, status: done ? "done" : "todo" })
        : null,
    ]);
    return saved?.status === "conflict" ? saved.copyId : null;
  } finally {
    book.settleTask(taskId, fields);
  }
}
