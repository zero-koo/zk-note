// convex/trackedDb.ts
//
// Every write to `tasks` leaves a row in `taskChanges` in the same
// transaction (ADR-0059), so that an app that keeps the 태스크 reads only
// those changed since. It is done here, in the `db` that every mutation is
// given, and not where each write is: one that forgot would leave an app
// showing an old 태스크 for good. Mutations are declared with the wrappers of
// owner.ts or the `internalMutation` below; owner.test.ts fails on others.

import type { DataModel, Doc, Id } from "./_generated/dataModel.js";
import { type MutationCtx, internalMutation as untrackedInternalMutation } from "./_generated/server.js";
import { keepCounts } from "./changedTasks.ts";
import { TASK_CHANGE_LIMIT, TASK_DEPTH_LIMIT } from "./limits.ts";

type Db = MutationCtx["db"];
type TaskId = Id<"tasks">;
type UserId = Id<"users">;

/**
 * `ctx` with a `db` that tells of the 태스크 it writes. One per transaction:
 * it remembers what it wrote. All of them are `owner`'s, where one is given.
 */
export function tracked<Ctx extends { db: Db }>(ctx: Ctx, owner?: UserId): Ctx {
  return { ...ctx, db: trackedDb(ctx.db, owner) };
}

/** As Convex's own, with a `ctx.db` that tells of the 태스크 it writes. */
export const internalMutation = ((fn: { handler: (ctx: MutationCtx, args: never) => unknown }) =>
  untrackedInternalMutation({
    ...fn,
    handler: (ctx: MutationCtx, args: never) => fn.handler(tracked(ctx), args),
  } as never)) as typeof untrackedInternalMutation;

function trackedDb(db: Db, onlyOwner?: UserId): Db {
  /** Whose each 태스크 written is. */
  const owners = new Map<TaskId, UserId | undefined>();
  /** How many were told of one by one. */
  const told = new Map<UserId, number>();
  /**
   * Those with too many changes to tell of one by one: every app of theirs
   * reads all of them again. Nothing more is read for them here, so that a
   * transaction as large as was allowed without this file still is.
   */
  const renewed = new Set<UserId>();

  /** Whether the change is told, now or before, and not left to the new epoch. */
  async function tell(taskId: TaskId, ownerId = onlyOwner): Promise<boolean> {
    if (ownerId !== undefined && renewed.has(ownerId)) {
      return false;
    }
    // All changes of a transaction are committed at one time.
    if (owners.has(taskId)) {
      const known = owners.get(taskId);
      return known !== undefined && !renewed.has(known);
    }
    const row = await db
      .query("taskChanges")
      .withIndex("by_task", (q) => q.eq("taskId", taskId))
      .unique();
    const userId = row?.userId ?? ownerId ?? (await db.get(taskId))?.userId;
    owners.set(taskId, userId);
    if (userId === undefined || renewed.has(userId)) {
      return false;
    }
    const count = (told.get(userId) ?? 0) + 1;
    told.set(userId, count);
    if (count > TASK_CHANGE_LIMIT) {
      renewed.add(userId);
      await renewEpoch(db, userId);
      return false;
    }
    await (row
      ? db.patch(row._id, { at: db.vars.commitTs })
      : db.insert("taskChanges", { userId, taskId, at: db.vars.commitTs }));
    return true;
  }

  /** The 하위 태스크 with no 프로젝트 of their own follow the one above them (ADR-0018), and are told with it. */
  async function tellFollowers(taskId: TaskId, depth = 0): Promise<void> {
    if (depth === TASK_DEPTH_LIMIT) {
      return;
    }
    for await (const child of db.query("tasks").withIndex("by_parent", (q) => q.eq("parentId", taskId))) {
      if (child.projectId === undefined && (await tell(child._id, child.userId))) {
        await tellFollowers(child._id, depth + 1);
      }
    }
  }

  const taskIn = (id: string) => db.normalizeId("tasks", id);
  async function tellWritten(id: string, mayMoveFollowers: boolean): Promise<void> {
    const taskId = taskIn(id);
    if (taskId === null) {
      return;
    }
    if ((await tell(taskId)) && mayMoveFollowers) {
      await tellFollowers(taskId);
    }
  }

  // Each may be given the table before the id.
  type Writing = [id: string, value: object] | [table: string, id: string, value: object];
  type Deleting = [id: string] | [table: string, id: string];
  const patch = db.patch as (...args: Writing) => Promise<void>;
  const replace = db.replace as (...args: Writing) => Promise<void>;
  const remove = db.delete as (...args: Deleting) => Promise<void>;
  const telling = {
    async insert(table: keyof DataModel, value: never) {
      const id = await db.insert(table, value);
      if (table === "tasks") {
        await tell(id as TaskId, (value as Doc<"tasks">).userId);
      }
      return id;
    },
    async patch(...args: Writing) {
      await patch(...args);
      const value = args.at(-1) as object;
      await tellWritten(args.at(-2) as string, "projectId" in value || "parentId" in value);
    },
    async replace(...args: Writing) {
      await replace(...args);
      await tellWritten(args.at(-2) as string, true);
    },
    async delete(...args: Deleting) {
      await tellWritten(args.at(-1) as string, true);
      await remove(...args);
    },
  };
  const trackedBy = { ...db, ...telling } as Db;
  keepCounts(trackedBy, told);
  return trackedBy;
}

async function renewEpoch(db: Db, userId: UserId): Promise<void> {
  const row = await db
    .query("taskEpochs")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .unique();
  // One no app has seen, also where a backup brought an old one back.
  const epoch = Math.max((row?.epoch ?? 0) + 1, Date.now());
  await (row ? db.patch(row._id, { epoch }) : db.insert("taskEpochs", { userId, epoch }));
}

/**
 * Has every app read all its 태스크 again, once. For when `tasks` was written
 * past the functions here: after a backup is brought back, a table is
 * imported, or functions from before this file ran for a while.
 * `npx convex run trackedDb:renew`
 */
export const renew = untrackedInternalMutation({
  args: {},
  handler: async (ctx) => {
    for await (const { _id } of ctx.db.query("users")) {
      await renewEpoch(ctx.db, _id);
    }
  },
});
