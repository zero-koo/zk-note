// convex/appliedEdits.ts
//
// An edit made offline may be sent twice: the app can close after the edit
// landed and before its answer came. Each edit carries a key of its own, kept
// here with what it was answered, so the same key is applied once and
// answered the same again (ADR-0026).

import { type Infer, v } from "convex/values";
import type { OwnerMutationCtx } from "./owner.ts";
import { criterionValue, dueValue } from "./taskChange.ts";

export const bodyResult = v.union(
  v.object({ status: v.literal("saved"), version: v.number() }),
  /** Into a 충돌 사본: the 노트 was saved elsewhere first, or is in the 휴지통 or gone. */
  v.object({ status: v.literal("copied"), copyId: v.id("notes"), isNoteGone: v.boolean() }),
);
export type BodyResult = Infer<typeof bodyResult>;

export const titleResult = v.union(
  v.object({ status: v.literal("renamed") }),
  /** The 노트 has a title given elsewhere and keeps it; `null` when it is gone. */
  v.object({ status: v.literal("kept"), title: v.union(v.string(), v.null()) }),
);
export type TitleResult = Infer<typeof titleResult>;

export const taskResult = v.union(
  /** `isInTrash`: the 태스크 has it, and is in the 휴지통. */
  v.object({ status: v.literal("applied"), isInTrash: v.boolean() }),
  /** The 태스크 was given `value` elsewhere and keeps it: `null` is no 기한, or a 완료 조건 deleted. */
  v.object({ status: v.literal("kept"), value: v.union(v.string(), criterionValue, dueValue, v.null()) }),
  v.object({ status: v.literal("gone") }),
);
export type TaskResult = Infer<typeof taskResult>;

export const detailResult = v.union(
  v.object({ status: v.literal("saved"), isInTrash: v.boolean() }),
  /** Into a 충돌 사본: the detail was saved elsewhere first, or the 태스크 is gone. */
  v.object({ status: v.literal("copied"), copyId: v.id("notes"), isTaskGone: v.boolean() }),
);
export type DetailResult = Infer<typeof detailResult>;

export const noteMade = v.object({
  status: v.literal("made"),
  noteId: v.id("notes"),
  /** What it was made in, and is without: the 폴더 is gone, so it is at root. */
  without: v.array(v.literal("folder")),
});
export type NoteMade = Infer<typeof noteMade>;

export const taskMade = v.object({
  status: v.literal("made"),
  taskId: v.id("tasks"),
  /** What it was made in or under, and is without: the 프로젝트 is gone or 보관, the 상위 태스크 gone. */
  without: v.array(v.union(v.literal("project"), v.literal("parent"))),
});
export type TaskMade = Infer<typeof taskMade>;

export const attachmentMade = v.object({ status: v.literal("made"), attachmentId: v.id("attachments") });
export type AttachmentMade = Infer<typeof attachmentMade>;

export const moveResult = v.union(
  v.object({ status: v.literal("moved") }),
  /** The 노트 was moved elsewhere first and stays there: `null` is root. */
  v.object({
    status: v.literal("kept"),
    folder: v.union(v.object({ _id: v.id("folders"), name: v.string() }), v.null()),
  }),
  v.object({ status: v.literal("folderGone") }),
  v.object({ status: v.literal("gone") }),
);
export type MoveResult = Infer<typeof moveResult>;

export const noteProjectResult = v.union(
  v.object({ status: v.literal("put") }),
  /** The 노트 was put in another 프로젝트 elsewhere first, or taken out (`null`), and stays so. */
  v.object({
    status: v.literal("kept"),
    project: v.union(v.object({ _id: v.id("projects"), name: v.string() }), v.null()),
  }),
  /** Deleted, or in 보관. */
  v.object({ status: v.literal("projectGone") }),
  v.object({ status: v.literal("gone") }),
);
export type NoteProjectResult = Infer<typeof noteProjectResult>;

/** `gone`: deleted for good, so there is nothing to move to the 휴지통 or back. */
export const trashResult = v.object({ status: v.union(v.literal("moved"), v.literal("gone")) });
export type TrashResult = Infer<typeof trashResult>;

export const editResult = v.union(
  bodyResult,
  titleResult,
  taskResult,
  detailResult,
  noteMade,
  taskMade,
  attachmentMade,
  moveResult,
  noteProjectResult,
  trashResult,
);

/** How long a key is remembered. An edit sent again later than this is taken for a new one. */
export const APPLIED_EDIT_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;

/** `apply`'s answer, or what the edit named `key` was answered the first time. */
export async function applyOnce<R extends Infer<typeof editResult>>(
  ctx: Pick<OwnerMutationCtx, "db" | "owner">,
  key: string,
  apply: () => Promise<R>,
): Promise<R> {
  const applied = await ctx.db
    .query("appliedEdits")
    .withIndex("by_key", (q) => q.eq("userId", ctx.owner._id).eq("key", key))
    .unique();
  // A key names one edit, so what is kept is an answer to the same function.
  if (applied !== null) {
    return applied.result as R;
  }
  const result = await apply();
  await ctx.db.insert("appliedEdits", { userId: ctx.owner._id, key, result });
  return result;
}
