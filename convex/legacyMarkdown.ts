// convex/legacyMarkdown.ts
//
// What is left of 노트 bodies and 태스크 details from before ADR-0014.
// #38 removes `notes.content` once this counts nothing.

import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { internalMutation, internalQuery } from "./_generated/server";
import { docBytes, docLinkIds, parseDoc, searchText } from "./noteDoc";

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

/** Give a markdown 노트 its body, the document the editor reads it as. */
export const moveNote = internalMutation({
  args: { noteId: v.id("notes"), doc: v.string() },
  handler: async (ctx, args) => {
    const note = await ctx.db.get(args.noteId);
    if (note === null) throw new Error("no such note");
    const existing = await ctx.db
      .query("noteBodies")
      .withIndex("by_note", (q) => q.eq("noteId", note._id))
      .unique();
    if (existing !== null) throw new Error("note already has a body");
    const parsed = parseDoc(args.doc);
    const linked: Id<"notes">[] = [];
    for (const id of docLinkIds(parsed)) {
      const target = ctx.db.normalizeId("notes", id);
      const doc = target && (await ctx.db.get(target));
      if (doc && doc.userId === note.userId) linked.push(doc._id);
    }
    await ctx.db.insert("noteBodies", {
      userId: note.userId,
      noteId: note._id,
      doc: args.doc,
      version: 1,
      text: searchText(parsed, docBytes(args.doc)),
    });
    await ctx.db.patch(note._id, { linkedNoteIds: linked });
  },
});

/** Store a markdown 태스크 detail as the JSON the editor reads it as. */
export const moveDetail = internalMutation({
  args: { taskId: v.id("tasks"), detail: v.string() },
  handler: async (ctx, args) => {
    const task = await ctx.db.get(args.taskId);
    if (task === null || task.detail === undefined || isJsonDetail(task.detail)) {
      throw new Error("not a markdown detail");
    }
    if (!isJsonDetail(args.detail)) throw new Error("not JSON");
    await ctx.db.patch(task._id, { detail: args.detail });
  },
});
