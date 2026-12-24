// convex/appliedEdits.ts
//
// An edit made offline may be sent twice: the app can close after the edit
// landed and before its answer came. Each edit carries a key of its own, kept
// here with what it was answered, so the same key is applied once and
// answered the same again (ADR-0026).

import { v, type Infer } from "convex/values";
import type { OwnerMutationCtx } from "./owner";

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

export const editResult = v.union(bodyResult, titleResult);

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
  if (applied !== null) return applied.result as R;
  const result = await apply();
  await ctx.db.insert("appliedEdits", { userId: ctx.owner._id, key, result });
  return result;
}
