// convex/noteGraph.ts
//
// The read model behind the 노트 그래프 (zk-note#144, ADR-0047): the 노트 and
// what each links to. All of it comes from `notes`, whose `linkedNoteIds` and
// `tags` are derived from the body on every save.

import type { Id } from "./_generated/dataModel.js";
import { GRAPH_NOTE_LIMIT } from "./limits.ts";
import { ownerQuery } from "./owner.ts";

export interface GraphNote {
  _id: Id<"notes">;
  title: string;
  isDailyNote: boolean;
  projectId?: Id<"projects">;
  tags: string[];
  /** The others in the answer its body links to, each once. */
  links: Id<"notes">[];
}

/**
 * The 노트 outside the 휴지통, the latest edited `GRAPH_NOTE_LIMIT` of them.
 * With more than that it is `cut`. They come in the order they were made, so that
 * an edit which changes nothing here leaves the answer as it was.
 */
export const get = ownerQuery({
  args: {},
  handler: async (ctx): Promise<{ notes: GraphNote[]; cut: boolean }> => {
    const newest = await ctx.db
      .query("notes")
      .withIndex("by_updated", (q) => q.eq("userId", ctx.owner._id).eq("deletedAt", undefined))
      .order("desc")
      .take(GRAPH_NOTE_LIMIT + 1);
    const notes = newest.slice(0, GRAPH_NOTE_LIMIT);
    const shown = new Set(notes.map(({ _id }) => _id));
    return {
      notes: notes
        .sort((a, b) => a._creationTime - b._creationTime)
        .map(({ _id, title, isDailyNote, projectId, tags, linkedNoteIds }) => ({
          ...{ _id, title, isDailyNote, projectId, tags },
          links: [...new Set(linkedNoteIds)].filter((id) => id !== _id && shown.has(id)),
        })),
      cut: newest.length > GRAPH_NOTE_LIMIT,
    };
  },
});
