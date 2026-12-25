// convex/noteProjects.ts
//
// Which 프로젝트 a 노트 is in (zk-note#147): one or none, and never for a
// 데일리 노트, which holds what is of many. The 노트 outlives its 프로젝트:
// deleting that only takes the 노트 out of it, or along with its 태스크 to
// another (`projects.remove`).

import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel.js";
import { applyOnce, type NoteProjectResult } from "./appliedEdits.ts";
import { NOTE_LIST_LIMIT } from "./limits.ts";
import { findOwned, type OwnerMutationCtx, ownerMutation, ownerQuery } from "./owner.ts";

/** A 노트 as the list of its 프로젝트 shows it. */
export interface ProjectNote {
  _id: Id<"notes">;
  title: string;
  updatedAt: number;
}

/** The 노트 in a 프로젝트 outside the 휴지통, latest edit first. Null as `projects.get` is. Past `NOTE_LIST_LIMIT` they are `cut`. */
export const list = ownerQuery({
  args: { projectId: v.string() },
  handler: async (ctx, args): Promise<{ notes: ProjectNote[]; cut: boolean } | null> => {
    const project = await findOwned(ctx, "projects", args.projectId);
    if (project === null) {
      return null;
    }
    const notes = await ctx.db
      .query("notes")
      .withIndex("by_project_and_updated", (q) => q.eq("projectId", project._id).eq("deletedAt", undefined))
      .order("desc")
      .take(NOTE_LIST_LIMIT);
    return {
      notes: notes.map(({ _id, title, updatedAt }) => ({ _id, title, updatedAt })),
      cut: notes.length === NOTE_LIST_LIMIT,
    };
  },
});

/** Put a 노트 in a 프로젝트, or (`null`) in none. That is no edit of it, so `updatedAt` stays. The caller has checked `projectId`. */
export async function putNoteInProject(
  ctx: OwnerMutationCtx,
  note: Doc<"notes">,
  projectId: Id<"projects"> | null,
): Promise<void> {
  if (note.isDailyNote && projectId !== null) {
    throw new Error("A daily note is in no project");
  }
  await ctx.db.patch(note._id, { projectId: projectId ?? undefined });
}

/**
 * Put a 노트 in the 프로젝트 `to`, once per `key`, from the one the device saw
 * it in; `null` is none. Put in another elsewhere meanwhile it stays, and that
 * is answered for the 사용자 to choose (ADR-0026). In none because its 프로젝트
 * was deleted is no choice anyone made for this 노트, so that is not asked about.
 * One in 보관 takes no 노트, as it takes no 태스크 (ADR-0022).
 */
export const apply = ownerMutation({
  args: {
    key: v.string(),
    noteId: v.id("notes"),
    from: v.union(v.id("projects"), v.null()),
    to: v.union(v.id("projects"), v.null()),
  },
  handler: async (ctx, { key, noteId, from, to }): Promise<NoteProjectResult> =>
    await applyOnce(ctx, key, async (): Promise<NoteProjectResult> => {
      const note = await findOwned(ctx, "notes", noteId);
      if (note === null) {
        return { status: "gone" };
      }
      const now = note.projectId ?? null;
      if (now === to) {
        return { status: "put" };
      }
      const target = to && (await findOwned(ctx, "projects", to));
      if (to !== null && (target === null || target.archivedAt !== undefined)) {
        return { status: "projectGone" };
      }
      const wasLetGo = now === null && from !== null && (await findOwned(ctx, "projects", from)) === null;
      if (now !== from && !wasLetGo) {
        const project = now && (await findOwned(ctx, "projects", now));
        return { status: "kept", project: project && { _id: project._id, name: project.name } };
      }
      await putNoteInProject(ctx, note, to);
      return { status: "put" };
    }),
});
