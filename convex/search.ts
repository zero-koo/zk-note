// convex/search.ts
//
// The ⌘K palette's one read (issue #48): 노트 by title and by body, and 태스크
// by title, scoped to the 소유자. 태스크 text is not part of any 노트 body
// (ADR-0014), which is why 태스크 have their own search index.

import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { ownerQuery, type OwnerQueryCtx } from "./owner";
import { PALETTE_LIMIT } from "./limits";
import { findLiveNote } from "./notes";
import { excerpt, searchTerms } from "./searchTerms";

export type PaletteNote = {
  _id: Id<"notes">;
  title: string;
  /** The 폴더 it is in, or a 데일리 노트's date. */
  place: string | null;
  /** Set when the body matched and the title did not. */
  excerpt: string | null;
};

export type PaletteTask = {
  _id: Id<"tasks">;
  title: string;
  status: Doc<"tasks">["status"];
  /** The 노트 its checkbox is in, if any outside the 휴지통. */
  noteId: Id<"notes"> | null;
  dueDate: string | null;
};

/**
 * Empty query: the most recently edited 노트. Otherwise title matches come
 * first, then 노트 matched by body only, each group in relevance order.
 */
export const palette = ownerQuery({
  args: { query: v.string() },
  handler: async (ctx, args): Promise<{ notes: PaletteNote[]; tasks: PaletteTask[] }> => {
    const query = args.query.trim();
    const userId = ctx.owner._id;

    if (query === "") {
      const recent = await ctx.db
        .query("notes")
        .withIndex("by_updated", (q) => q.eq("userId", userId).eq("deletedAt", undefined))
        .order("desc")
        .take(PALETTE_LIMIT);
      return { notes: await Promise.all(recent.map((n) => paletteNote(ctx, n, null))), tasks: [] };
    }

    const [byTitle, byBody, tasks] = await Promise.all([
      ctx.db
        .query("notes")
        .withSearchIndex("search_titles", (q) => q.search("title", query).eq("userId", userId).eq("deletedAt", undefined))
        .take(PALETTE_LIMIT),
      ctx.db
        .query("noteBodies")
        .withSearchIndex("search_text", (q) => q.search("text", query).eq("userId", userId).eq("deletedAt", undefined))
        .take(PALETTE_LIMIT),
      ctx.db
        .query("tasks")
        .withSearchIndex("search_title", (q) =>
          q.search("title", query).eq("userId", userId).eq("deletedAt", undefined),
        )
        .take(PALETTE_LIMIT),
    ]);

    const terms = searchTerms(query);
    const titled = new Set<Id<"notes">>(byTitle.map((n) => n._id));
    const bodyOnly = byBody.filter((b) => !titled.has(b.noteId));
    const bodyNotes = await Promise.all(bodyOnly.map((b) => ctx.db.get(b.noteId)));
    const notes = [
      ...byTitle.map((n) => paletteNote(ctx, n, null)),
      ...bodyOnly.flatMap((b, i) => {
        const note = bodyNotes[i];
        return note ? [paletteNote(ctx, note, excerpt(b.text, terms))] : [];
      }),
    ].slice(0, PALETTE_LIMIT);

    return {
      notes: await Promise.all(notes),
      tasks: await Promise.all(
        tasks.map(async (t) => ({
          _id: t._id,
          title: t.title,
          status: t.status,
          noteId: (t.linkedNoteId && (await findLiveNote(ctx, t.linkedNoteId))?._id) ?? null,
          dueDate: t.dueDate ?? null,
        })),
      ),
    };
  },
});

async function paletteNote(
  ctx: OwnerQueryCtx,
  note: Doc<"notes">,
  bodyExcerpt: string | null,
): Promise<PaletteNote> {
  const folder = note.folderId ? await ctx.db.get(note.folderId) : null;
  return {
    _id: note._id,
    title: note.title,
    place: folder?.name ?? note.dailyNoteDate ?? null,
    excerpt: bodyExcerpt,
  };
}
