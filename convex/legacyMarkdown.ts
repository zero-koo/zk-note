// convex/legacyMarkdown.ts
//
// What is left of 노트 bodies and 태스크 details from before ADR-0014.
// #38 removes `notes.content` once this counts nothing.

import { internalMutation, internalQuery } from "./_generated/server";

function isJsonDetail(detail: string): boolean {
  if (detail === "") return true;
  try {
    const blocks: unknown = JSON.parse(detail);
    return Array.isArray(blocks) && blocks.every((b) => typeof b?.type === "string");
  } catch {
    return false;
  }
}

export const remaining = internalQuery({
  args: {},
  handler: async (ctx) => {
    const notes = await ctx.db.query("notes").collect();
    const markdownNotes = [];
    let contentSet = 0;
    for (const note of notes) {
      if (note.content !== undefined) contentSet += 1;
      const body = await ctx.db
        .query("noteBodies")
        .withIndex("by_note", (q) => q.eq("noteId", note._id))
        .unique();
      if (body === null) markdownNotes.push(note.title);
    }
    const tasks = await ctx.db.query("tasks").collect();
    const markdownDetails = tasks
      .filter((t) => t.detail !== undefined && !isJsonDetail(t.detail))
      .map((t) => t.title);
    return { notes: notes.length, markdownNotes, contentSet, tasks: tasks.length, markdownDetails };
  },
});

/** Unset `content` on 노트 that already have a body. */
export const clearContent = internalMutation({
  args: {},
  handler: async (ctx) => {
    let cleared = 0;
    for (const note of await ctx.db.query("notes").collect()) {
      if (note.content === undefined) continue;
      const body = await ctx.db
        .query("noteBodies")
        .withIndex("by_note", (q) => q.eq("noteId", note._id))
        .unique();
      if (body === null) continue;
      await ctx.db.patch(note._id, { content: undefined });
      cleared += 1;
    }
    return cleared;
  },
});
