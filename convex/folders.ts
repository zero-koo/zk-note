// convex/folders.ts
//
// Every function here is declared with the 소유자 wrapper (ADR-0002), so the
// owner is already resolved when a handler body starts. Folders are reached
// through `getOwned`, which refuses another 소유자's folder — including the
// `parentId` handed in as an argument, so a folder cannot be filed under
// someone else's.

import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import {
  getOwned,
  getOwnedIfPresent,
  ownerMutation,
  ownerQuery,
} from "./owner";
import type { OwnerMutationCtx } from "./owner";
import {
  FOLDER_CHILD_LIMIT,
  FOLDER_DEPTH_LIMIT,
  LIST_LIMIT,
} from "./limits";

/**
 * List all 폴더 for the 소유자.
 * Returns a flat list; the client builds the tree from parentId relationships.
 */
export const list = ownerQuery({
  args: {},
  handler: async (ctx) => {
    return await ctx.db
      .query("folders")
      .withIndex("by_user", (q) => q.eq("userId", ctx.owner._id))
      .take(LIST_LIMIT);
  },
});

/** Create a new 폴더. */
export const create = ownerMutation({
  args: {
    name: v.string(),
    parentId: v.optional(v.id("folders")),
    sortOrder: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await getOwnedIfPresent(ctx, "folders", args.parentId);

    return await ctx.db.insert("folders", {
      userId: ctx.owner._id,
      name: args.name,
      parentId: args.parentId,
      sortOrder: args.sortOrder ?? Date.now(),
    });
  },
});

/** Rename a 폴더. */
export const rename = ownerMutation({
  args: {
    folderId: v.id("folders"),
    name: v.string(),
  },
  handler: async (ctx, args) => {
    const folder = await getOwned(ctx, "folders", args.folderId);
    await ctx.db.patch(folder._id, { name: args.name });
  },
});

/**
 * Move a 폴더 to a new parent (or to root when parentId is undefined).
 *
 * The target is reached through `getOwned` — once directly, and again for
 * every ancestor while walking up — so a 폴더 cannot be filed under another
 * 소유자's (ADR-0002). The walk also refuses a move under the 폴더 itself or
 * one of its descendants, which would cut the subtree off from the root.
 */
export const move = ownerMutation({
  args: {
    folderId: v.id("folders"),
    parentId: v.optional(v.id("folders")),
    sortOrder: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const folder = await getOwned(ctx, "folders", args.folderId);
    await assertNotInsideItself(ctx, folder._id, args.parentId);

    const patch: Partial<Doc<"folders">> = { parentId: args.parentId };
    if (args.sortOrder !== undefined) patch.sortOrder = args.sortOrder;
    await ctx.db.patch(folder._id, patch);
  },
});

async function assertNotInsideItself(
  ctx: OwnerMutationCtx,
  folderId: Id<"folders">,
  targetId: Id<"folders"> | undefined,
): Promise<void> {
  let cursor = targetId;
  for (let depth = 0; cursor !== undefined; depth++) {
    if (cursor === folderId) {
      throw new Error("Cannot move a folder into itself or its descendant");
    }
    if (depth >= FOLDER_DEPTH_LIMIT) throw new Error("Folder tree too deep");
    cursor = (await getOwned(ctx, "folders", cursor)).parentId;
  }
}

/**
 * Delete a 폴더 by ID. Its children are NOT deleted: direct 하위 폴더 and 노트
 * move up to the deleted 폴더's parent (root when it had none), keeping their
 * own subtrees intact (ADR-0010). Deleting a 폴더 never deletes a 노트. One
 * in the 휴지통 is left as it is, and comes back to root (`notes.restore`).
 */
export const remove = ownerMutation({
  args: { folderId: v.id("folders") },
  handler: async (ctx, args) => {
    const folder = await getOwned(ctx, "folders", args.folderId);

    const childFolders = await ctx.db
      .query("folders")
      .withIndex("by_parent", (q) =>
        q.eq("userId", ctx.owner._id).eq("parentId", folder._id),
      )
      .take(FOLDER_CHILD_LIMIT + 1);
    const childNotes = await ctx.db
      .query("notes")
      .withIndex("by_folder", (q) =>
        q.eq("userId", ctx.owner._id).eq("deletedAt", undefined).eq("folderId", folder._id),
      )
      .take(FOLDER_CHILD_LIMIT + 1);
    if (
      childFolders.length > FOLDER_CHILD_LIMIT ||
      childNotes.length > FOLDER_CHILD_LIMIT
    ) {
      throw new Error("Folder has too many children to delete at once");
    }

    for (const child of childFolders) {
      await ctx.db.patch(child._id, { parentId: folder.parentId });
    }
    for (const note of childNotes) {
      await ctx.db.patch(note._id, { folderId: folder.parentId });
    }
    await ctx.db.delete(folder._id);
  },
});
