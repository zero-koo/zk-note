// convex/agentNoteChange.ts
//
// What agents did to a 노트 other than to its body, which `agentEdits` keeps:
// its title, its 프로젝트, the 휴지통, and a 태그 renamed in every 노트 (ADR-0040). Each says
// what was there before, so it can be put back. Kept for
// `AGENT_EDIT_RETENTION_MS`.

import { type Infer, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel.js";
import type { MutationCtx } from "./_generated/server.js";
import type { AgentMutationCtx, Reader } from "./owner.ts";

const fromTo = { from: v.string(), to: v.string() };

export const agentNoteChangeValidator = v.union(
  v.object({ kind: v.literal("title"), ...fromTo }),
  v.object({ kind: v.literal("tag"), ...fromTo }),
  /** By name. Null is none. */
  v.object({
    kind: v.literal("project"),
    from: v.union(v.string(), v.null()),
    to: v.union(v.string(), v.null()),
  }),
  v.object({ kind: v.literal("trashed") }),
  v.object({ kind: v.literal("restored") }),
);
export type AgentNoteChange = Infer<typeof agentNoteChangeValidator>;

const RECENT_CHANGES = 5;

export async function recordChange(ctx: AgentMutationCtx, noteId: Id<"notes">, change: AgentNoteChange): Promise<void> {
  await ctx.db.insert("agentNoteChanges", { userId: ctx.owner._id, noteId, author: ctx.author, change });
}

/** The latest changes of a 노트, newest first. */
export async function recentChanges(ctx: Reader, noteId: Id<"notes">): Promise<Doc<"agentNoteChanges">[]> {
  return await ctx.db
    .query("agentNoteChanges")
    .withIndex("by_note", (q) => q.eq("noteId", noteId))
    .order("desc")
    .take(RECENT_CHANGES);
}

/** Whether an agent took `title` from a 노트, as far back as its changes are kept. */
export async function wasTitled(ctx: Reader, noteId: Id<"notes">, title: string): Promise<boolean> {
  const rows = ctx.db.query("agentNoteChanges").withIndex("by_note", (q) => q.eq("noteId", noteId));
  for await (const { change } of rows) {
    if (change.kind === "title" && change.from === title) {
      return true;
    }
  }
  return false;
}

/** Forget the changes of a 노트 that is going away. */
export async function dropChanges(ctx: Pick<MutationCtx, "db">, noteId: Id<"notes">): Promise<void> {
  for await (const row of ctx.db.query("agentNoteChanges").withIndex("by_note", (q) => q.eq("noteId", noteId))) {
    await ctx.db.delete(row._id);
  }
}
