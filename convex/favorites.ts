// convex/favorites.ts
//
// 즐겨찾기 (zk-note#139): the 노트 and 프로젝트 the 소유자 keeps at the top of
// the sidebar, in the order they put them. One in the 휴지통 or in 보관 keeps
// its place and is hidden, so it is back there once restored. One deleted for
// good takes its row along (`dropFavorite`).

import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel.js";
import type { MutationCtx } from "./_generated/server.js";
import { FAVORITE_LIMIT } from "./limits.ts";
import { findOwned, ownerMutation, ownerQuery, type Reader } from "./owner.ts";
import { reordered } from "./reorder.ts";

const targetValidator = v.union(v.id("notes"), v.id("projects"));

/** `isHidden` while it is in the 휴지통 or in 보관. */
export type Favorite =
  | { kind: "note"; id: Id<"notes">; title: string; isDailyNote: boolean; isHidden: boolean }
  | { kind: "project"; id: Id<"projects">; name: string; isHidden: boolean };

/** All of them in order, the hidden ones too. */
export const list = ownerQuery({
  args: {},
  handler: async (ctx): Promise<Favorite[]> => {
    const rows = await rowsOf(ctx);
    const favorites = await Promise.all(rows.map(({ targetId }) => findTarget(ctx, targetId)));
    return favorites.filter((favorite) => favorite !== null);
  },
});

/** Put one last. One that is there already stays where it is. */
export const add = ownerMutation({
  args: { targetId: targetValidator },
  handler: async (ctx, { targetId }) => {
    if ((await findTarget(ctx, targetId)) === null) {
      throw new Error("Not found or not owned: favorite");
    }
    const rows = await rowsOf(ctx);
    if (rows.some((row) => row.targetId === targetId)) {
      return;
    }
    if (rows.length >= FAVORITE_LIMIT) {
      throw new Error(`At most ${FAVORITE_LIMIT} favorites can be kept`);
    }
    await ctx.db.insert("favorites", {
      userId: ctx.owner._id,
      targetId,
      sortOrder: (rows.at(-1)?.sortOrder ?? -1) + 1,
    });
  },
});

export const remove = ownerMutation({
  args: { targetId: targetValidator },
  handler: async (ctx, { targetId }) => {
    const row = (await rowsOf(ctx)).find((favorite) => favorite.targetId === targetId);
    if (row !== undefined) {
      await ctx.db.delete(row._id);
    }
  },
});

/** Move one to before another, or last. Nothing happens when either was taken out meanwhile. */
export const move = ownerMutation({
  args: { targetId: targetValidator, beforeId: v.union(targetValidator, v.null()) },
  handler: async (ctx, { targetId, beforeId }) => {
    const rows = reordered(await rowsOf(ctx), (row) => row.targetId, targetId, beforeId);
    for (const [sortOrder, row] of rows.entries()) {
      if (row.sortOrder !== sortOrder) {
        await ctx.db.patch(row._id, { sortOrder });
      }
    }
  },
});

/** For a 노트 or 프로젝트 being deleted for good. */
export async function dropFavorite(ctx: Pick<MutationCtx, "db">, targetId: Doc<"favorites">["targetId"]): Promise<void> {
  const row = await ctx.db
    .query("favorites")
    .withIndex("by_target", (q) => q.eq("targetId", targetId))
    .unique();
  if (row !== null) {
    await ctx.db.delete(row._id);
  }
}

async function rowsOf(ctx: Reader): Promise<Doc<"favorites">[]> {
  return await ctx.db
    .query("favorites")
    .withIndex("by_user_and_order", (q) => q.eq("userId", ctx.owner._id))
    .take(FAVORITE_LIMIT);
}

async function findTarget(ctx: Reader, targetId: string): Promise<Favorite | null> {
  const note = await findOwned(ctx, "notes", targetId);
  if (note !== null) {
    const { _id: id, title, isDailyNote, deletedAt } = note;
    return { kind: "note", id, title, isDailyNote, isHidden: deletedAt !== undefined };
  }
  const project = await findOwned(ctx, "projects", targetId);
  return project && { kind: "project", id: project._id, name: project.name, isHidden: project.archivedAt !== undefined };
}
