// convex/taskTexts.ts
//
// What the ⌘K palette finds a 태스크 by besides its title: the text of its
// 상세 and its 완료 조건, in `taskTexts`. One row per 태스크 with any, matched
// to it on every change, whoever makes it. `tasks.ts`, `criteria.ts` and
// `taskTree.ts` import this: it imports none of them.

import type { Id } from "./_generated/dataModel.js";
import type { MutationCtx } from "./_generated/server.js";
import { docText, parseDetail } from "./noteDoc.ts";

type Db = Pick<MutationCtx, "db">;

/** Match the row of a 태스크 to its 상세 and 완료 조건 as stored. */
export async function indexTaskText(ctx: Db, taskId: Id<"tasks">): Promise<void> {
  const task = await ctx.db.get(taskId);
  if (task === null) {
    return;
  }
  const { userId, detail = "", criteria = [], deletedAt } = task;
  const text = [detailText(detail), ...criteria.map((item) => item.text)].filter((part) => part !== "").join("\n");
  const row = await findRow(ctx, taskId);
  if (text === "") {
    if (row !== null) {
      await ctx.db.delete(row._id);
    }
  } else if (row === null) {
    await ctx.db.insert("taskTexts", { userId, taskId, text, deletedAt });
  } else if (row.text !== text || row.deletedAt !== deletedAt) {
    await ctx.db.patch(row._id, { text, deletedAt });
  }
}

/** Say of the row of a 태스크 that it went to the 휴지통, or (`undefined`) came back. */
export async function setTextDeletedAt(ctx: Db, taskId: Id<"tasks">, deletedAt: number | undefined): Promise<void> {
  const row = await findRow(ctx, taskId);
  if (row !== null) {
    await ctx.db.patch(row._id, { deletedAt });
  }
}

export async function dropTaskText(ctx: Db, taskId: Id<"tasks">): Promise<void> {
  const row = await findRow(ctx, taskId);
  if (row !== null) {
    await ctx.db.delete(row._id);
  }
}

const findRow = async (ctx: Db, taskId: Id<"tasks">) =>
  await ctx.db
    .query("taskTexts")
    .withIndex("by_task", (q) => q.eq("taskId", taskId))
    .unique();

/** One still in markdown (ADR-0012) is its own text. */
function detailText(detail: string): string {
  try {
    return docText(parseDetail(detail));
  } catch {
    return detail.trim();
  }
}
