// convex/trackedDb.ts
//
// Every write to `tasks` leaves a row in `taskChanges` in the same
// transaction (ADR-0058), so that an app that keeps the 태스크 reads only
// those changed since. It is done here, in the `db` that every mutation is
// given, and not where each write is: one that forgot would leave an app
// showing an old 태스크 for good. Mutations are declared with the wrappers of
// owner.ts or the `internalMutation` below; owner.test.ts fails on others.

import type { DataModel, Doc, Id } from "./_generated/dataModel.js";
import { type MutationCtx, internalMutation as untrackedInternalMutation } from "./_generated/server.js";
import { TASK_CHANGE_LIMIT, TASK_DEPTH_LIMIT } from "./limits.ts";

type Db = MutationCtx["db"];
type TaskId = Id<"tasks">;
type UserId = Id<"users">;

/**
 * `ctx` with a `db` that tells of the 태스크 it writes. One per transaction:
 * it remembers what it wrote.
 */
export function tracked<Ctx extends { db: Db }>(ctx: Ctx): Ctx {
  return { ...ctx, db: trackedDb(ctx.db) };
}

/** As Convex's own, with a `ctx.db` that tells of the 태스크 it writes. */
export const internalMutation = ((fn: { handler: (ctx: MutationCtx, args: never) => unknown }) =>
  untrackedInternalMutation({
    ...fn,
    handler: (ctx: MutationCtx, args: never) => fn.handler(tracked(ctx), args),
  } as never)) as typeof untrackedInternalMutation;

function trackedDb(db: Db): Db {
  const told = new Map<TaskId, UserId>();
  /** Those with too many changes to tell of one by one: every app of theirs reads all of them again. */
  const renewed = new Set<UserId>();

  async function tell(taskId: TaskId, owner?: UserId): Promise<void> {
    // All changes of a transaction are committed at one time.
    if (told.has(taskId)) {
      return;
    }
    const row = await db
      .query("taskChanges")
      .withIndex("by_task", (q) => q.eq("taskId", taskId))
      .unique();
    const userId = row?.userId ?? owner ?? (await db.get(taskId))?.userId;
    if (userId === undefined || renewed.has(userId)) {
      return;
    }
    told.set(taskId, userId);
    if ([...told.values()].filter((each) => each === userId).length > TASK_CHANGE_LIMIT) {
      renewed.add(userId);
      await renewEpoch(db, userId);
    } else if (row) {
      await db.patch(row._id, { at: db.vars.commitTs });
    } else {
      await db.insert("taskChanges", { userId, taskId, at: db.vars.commitTs });
    }
  }

  /** The 하위 태스크 with no 프로젝트 of their own follow the one above them (ADR-0018), and are told with it. */
  async function tellFollowers(taskId: TaskId, depth = 0): Promise<void> {
    if (depth === TASK_DEPTH_LIMIT || renewed.size > 0) {
      return;
    }
    for await (const child of db.query("tasks").withIndex("by_parent", (q) => q.eq("parentId", taskId))) {
      if (child.projectId === undefined) {
        await tell(child._id, child.userId);
        await tellFollowers(child._id, depth + 1);
      }
    }
  }

  const taskIn = (id: string) => db.normalizeId("tasks", id);
  async function tellWritten(id: string, value: object | null): Promise<void> {
    const taskId = taskIn(id);
    if (taskId === null) {
      return;
    }
    await tell(taskId);
    if (value === null || "projectId" in value || "parentId" in value) {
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
      await tellWritten(args.at(-2) as string, args.at(-1) as object);
    },
    async replace(...args: Writing) {
      await replace(...args);
      await tellWritten(args.at(-2) as string, null);
    },
    async delete(...args: Deleting) {
      await tellWritten(args.at(-1) as string, null);
      await remove(...args);
    },
  };
  return { ...db, ...telling } as Db;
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
