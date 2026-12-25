// convex/tree.ts
//
// The read model behind the 폴더 트리 사이드바 (issue #7): every 폴더 and the
// 노트 that sit in the tree, in one subscription, so the client can build the
// hierarchy without one query per 폴더.
//
// 노트 come back as summaries — id, title, folder, 프로젝트 — because the tree never
// shows a body, and shipping every 노트's body on each change would make
// the sidebar's cost grow with how much the 소유자 writes.
//
// 데일리 노트 are left out: they are reached by date (/daily), not filed in
// 폴더, and listing one per day would bury everything else at root.

import type { Id } from "./_generated/dataModel.js";
import { LIST_LIMIT, NOTE_LIST_LIMIT } from "./limits.ts";
import { ownerQuery } from "./owner.ts";

export interface TreeFolder {
  _id: Id<"folders">;
  name: string;
  parentId?: Id<"folders">;
  sortOrder: number;
}

export interface TreeNote {
  _id: Id<"notes">;
  title: string;
  folderId?: Id<"folders">;
  projectId?: Id<"projects">;
}

export const get = ownerQuery({
  args: {},
  handler: async (ctx): Promise<{ folders: TreeFolder[]; notes: TreeNote[] }> => {
    const folders = await ctx.db
      .query("folders")
      .withIndex("by_user", (q) => q.eq("userId", ctx.owner._id))
      .take(LIST_LIMIT);
    const notes = await ctx.db
      .query("notes")
      .withIndex("by_deleted_and_daily_date", (q) =>
        q.eq("userId", ctx.owner._id).eq("deletedAt", undefined).eq("isDailyNote", false),
      )
      .order("desc")
      .take(NOTE_LIST_LIMIT);

    return {
      folders: folders.map(({ _id, name, parentId, sortOrder }) => ({
        _id,
        name,
        parentId,
        sortOrder,
      })),
      notes: notes.map(({ _id, title, folderId, projectId }) => ({ _id, title, folderId, projectId })),
    };
  },
});
