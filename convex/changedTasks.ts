// convex/changedTasks.ts
//
// How many 태스크 a transaction has changed so far, for work that is split
// before `TASK_CHANGE_LIMIT` (ADR-0059, ADR-0060). Apart from trackedDb.ts,
// which counts them: a module that imports that one may declare functions with
// no 소유자, and owner.test.ts lets few do so.

import type { Id } from "./_generated/dataModel.js";
import type { MutationCtx } from "./_generated/server.js";

type Db = MutationCtx["db"];
type Counts = ReadonlyMap<Id<"users">, number>;

const countsOf = new WeakMap<Db, Counts>();

/** `counts` goes on being that of `db`: trackedDb.ts adds to it. */
export function keepCounts(db: Db, counts: Counts): void {
  countsOf.set(db, counts);
}

/** How many 태스크 of `userId` were changed through `db`, those told with one above them too. */
export function changedTasks(db: Db, userId: Id<"users">): number {
  return countsOf.get(db)?.get(userId) ?? 0;
}
