// convex/notes.ts
//
// Every function here is declared with the 소유자 wrapper (ADR-0002), so the
// owner is already resolved when a handler body starts. Notes are reached
// through `getOwned`, which also covers the references handed in as arguments
// — the 폴더 a note belongs to, and the 노트 it links to.
//
// NOTE — content field dependency: all read/write paths here treat
// notes.content as the markdown source of truth (§10.1 Option A, settled in
// ADR-0003).

import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import {
  findOwned,
  getOwned,
  getOwnedIfPresent,
  ownerMutation,
  ownerQuery,
} from "./owner";
import { LINK_PICKER_LIMIT, LIST_LIMIT, NOTE_TASK_LIMIT, SEARCH_LIMIT } from "./limits";

/** List 노트 for the 소유자, optionally filtered by 폴더. */
export const list = ownerQuery({
  args: {
    folderId: v.optional(v.id("folders")),
  },
  handler: async (ctx, args) => {
    if (args.folderId !== undefined) {
      await getOwned(ctx, "folders", args.folderId);
      return await ctx.db
        .query("notes")
        .withIndex("by_folder", (q) =>
          q.eq("userId", ctx.owner._id).eq("folderId", args.folderId),
        )
        .order("desc")
        .take(LIST_LIMIT);
    }
    return await ctx.db
      .query("notes")
      .withIndex("by_updated", (q) => q.eq("userId", ctx.owner._id))
      .order("desc")
      .take(LIST_LIMIT);
  },
});

/** Get a single 노트 by ID. */
export const get = ownerQuery({
  args: { noteId: v.id("notes") },
  handler: async (ctx, args) => {
    return await getOwned(ctx, "notes", args.noteId);
  },
});

/** Create a new 노트. 데일리 노트 come from `dailyNotes.open` instead. */
export const create = ownerMutation({
  args: {
    title: v.string(),
    content: v.string(),
    folderId: v.optional(v.id("folders")),
    tags: v.optional(v.array(v.string())),
  },
  handler: async (ctx, args) => {
    await getOwnedIfPresent(ctx, "folders", args.folderId);

    const now = Date.now();
    return await ctx.db.insert("notes", {
      userId: ctx.owner._id,
      title: args.title,
      content: args.content,
      folderId: args.folderId,
      tags: args.tags ?? [],
      linkedNoteIds: [],
      isDailyNote: false,
      updatedAt: now,
    });
  },
});

/** Update 노트 content and/or title. Bumps updatedAt. */
// `isDailyNote` and `dailyNoteDate` are intentionally NOT updatable here —
// daily-note identity is immutable after creation (CONTEXT.md).
export const update = ownerMutation({
  args: {
    noteId: v.id("notes"),
    title: v.optional(v.string()),
    content: v.optional(v.string()),
    folderId: v.optional(v.id("folders")),
    tags: v.optional(v.array(v.string())),
    linkedNoteIds: v.optional(v.array(v.id("notes"))),
  },
  handler: async (ctx, args) => {
    const note = await getOwned(ctx, "notes", args.noteId);
    await getOwnedIfPresent(ctx, "folders", args.folderId);
    for (const linkedNoteId of args.linkedNoteIds ?? []) {
      await getOwned(ctx, "notes", linkedNoteId);
    }

    const patch: Partial<Doc<"notes">> = { updatedAt: Date.now() };
    if (args.title !== undefined) patch.title = args.title;
    if (args.content !== undefined) patch.content = args.content;
    if (args.folderId !== undefined) patch.folderId = args.folderId;
    if (args.tags !== undefined) patch.tags = args.tags;
    if (args.linkedNoteIds !== undefined)
      patch.linkedNoteIds = args.linkedNoteIds;
    await ctx.db.patch(note._id, patch);
  },
});

/**
 * Delete a 노트 by ID. Its 태스크 outlive it (CONTEXT.md, ADR-0012): they
 * stay, and only stop pointing at the 노트.
 */
export const remove = ownerMutation({
  args: { noteId: v.id("notes") },
  handler: async (ctx, args) => {
    const note = await getOwned(ctx, "notes", args.noteId);
    const tasks = await ctx.db
      .query("tasks")
      .withIndex("by_linked_note", (q) => q.eq("linkedNoteId", note._id))
      .take(NOTE_TASK_LIMIT + 1);
    if (tasks.length > NOTE_TASK_LIMIT) {
      throw new Error("Note has too many tasks to delete at once");
    }
    for (const task of tasks) {
      await ctx.db.patch(task._id, { linkedNoteId: undefined });
    }
    await ctx.db.delete(note._id);
  },
});

/**
 * Move a 노트 into a 폴더, or to root when folderId is undefined.
 *
 * Separate from `update` because there an absent folderId means "leave it",
 * so `update` cannot file a 노트 back at root. A move is not an edit, so
 * updatedAt is left alone.
 */
export const move = ownerMutation({
  args: {
    noteId: v.id("notes"),
    folderId: v.optional(v.id("folders")),
  },
  handler: async (ctx, args) => {
    const note = await getOwned(ctx, "notes", args.noteId);
    await getOwnedIfPresent(ctx, "folders", args.folderId);
    await ctx.db.patch(note._id, { folderId: args.folderId });
  },
});

/**
 * Full-text search over 노트 content, scoped to the 소유자.
 * Optionally filter by a single tag (Convex search index supports one
 * filter field per query call).
 */
export const search = ownerQuery({
  args: {
    query: v.string(),
    tag: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const results = await ctx.db
      .query("notes")
      .withSearchIndex("search_notes", (q) =>
        q.search("content", args.query).eq("userId", ctx.owner._id),
      )
      // Bounded by relevance order: the tag filter below narrows this page,
      // it does not reach past it.
      .take(SEARCH_LIMIT);

    // If a tag filter was requested, apply it in memory (Convex search index
    // supports array field filter only as an existence check, not element match).
    // An empty string counts as "no filter", as it always has.
    const tag = args.tag;
    if (tag) {
      return results.filter((n) => n.tags.includes(tag));
    }
    return results;
  },
});

/**
 * 노트 link targets for the picker the editor opens on `[[`, matched by title.
 * An empty query offers the most recently edited 노트 instead (ADR-0011).
 */
export const searchTitles = ownerQuery({
  args: { query: v.string() },
  handler: async (ctx, args) => {
    const query = args.query.trim();
    const notes =
      query === ""
        ? await ctx.db
            .query("notes")
            .withIndex("by_updated", (q) => q.eq("userId", ctx.owner._id))
            .order("desc")
            .take(LINK_PICKER_LIMIT)
        : await ctx.db
            .query("notes")
            .withSearchIndex("search_titles", (q) =>
              q.search("title", query).eq("userId", ctx.owner._id),
            )
            .take(LINK_PICKER_LIMIT);
    return notes.map((n) => ({ _id: n._id, title: n.title }));
  },
});

/**
 * The current title of each linked 노트, or `null` for one that is gone (or
 * was never the 소유자's). The editor shows links by these titles, so a
 * renamed target is followed and a deleted one shows as broken (ADR-0011).
 *
 * Ids arrive as plain strings: they are read out of 노트 markdown, which a
 * 소유자 can edit by hand.
 */
export const linkTargets = ownerQuery({
  args: { noteIds: v.array(v.string()) },
  handler: async (ctx, args) => {
    const ids = [...new Set(args.noteIds)].slice(0, LIST_LIMIT);
    return await Promise.all(
      ids.map(async (noteId) => {
        const note = await findOwned(ctx, "notes", noteId);
        return { noteId, title: note?.title ?? null };
      }),
    );
  },
});

/**
 * For each name of an id-less 노트 link, the one 노트 with exactly that
 * title, or `null` when there is none or more than one — a name that fits two
 * 노트 says nothing about which was meant (ADR-0011).
 */
export const resolveTitles = ownerQuery({
  args: { titles: v.array(v.string()) },
  handler: async (ctx, args) => {
    const titles = [...new Set(args.titles)].slice(0, LIST_LIMIT);
    return await Promise.all(
      titles.map(async (title) => {
        const matches = await ctx.db
          .query("notes")
          .withIndex("by_title", (q) =>
            q.eq("userId", ctx.owner._id).eq("title", title),
          )
          .take(2);
        return { title, noteId: matches.length === 1 ? matches[0]._id : null };
      }),
    );
  },
});
