// convex/tasks.ts
//
// Every function here is declared with the 소유자 wrapper (ADR-0002), so the
// owner is already resolved when a handler body starts. Tasks are reached
// through `getOwned`, which also covers the 노트 a task points at.
//
// Task model per REQUIREMENTS §6.4:
//   title, status (`taskStatus.ts`), detail (JSON blocks, ADR-0014), dueDate,
//   dueTime (ADR-0054), tags, linkedNoteId, linkedDate (Daily Note date), sortOrder.
// Issue #71 adds what managing a project's issues takes: 프로젝트 and 번호,
// six statuses with a closed reason and time, 종류, 상위 태스크, 선행 작업,
// links, and a timeline (`taskEvents.ts`).
//
// Each change is an exported helper taking an `Actor` and, where there is
// one, the already-owned 태스크; the app's functions below and the agent's
// tools (`agentTools.ts`, ADR-0020) are thin calls into them, so both follow
// the same rules. An agent's `author` lands in `createdBy` and the timeline.

import { type ObjectType, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel.js";
import type { MutationCtx } from "./_generated/server.js";
import { dropAttachmentRefs, indexAttachmentRefs } from "./attachments.ts";
import { changeCriteria } from "./criteria.ts";
import { checkTime } from "./dueTime.ts";
import { LIST_LIMIT, OPEN_TASK_LIMIT, TASK_DEPTH_LIMIT, TASK_REF_LIMIT, TRASH_RETENTION_MS } from "./limits.ts";
import { type DocNode, docTaskIds, parseDetail, parseDoc, withDropped } from "./noteDoc.ts";
import { findLiveNote, saveConflictCopy } from "./notes.ts";
import {
  type Actor,
  findOwned,
  getOwned,
  getOwnedIfPresent,
  type Owner,
  type OwnerMutationCtx,
  ownerMutation,
  ownerQuery,
  type Reader,
} from "./owner.ts";
import { recordStatusChange } from "./taskEvents.ts";
import { isWebUrl } from "./taskLinks.ts";
import { checkRepeat, childDueNext, dayIn, nextDue, type Repeat, repeatValidator } from "./taskRepeat.ts";
import {
  CLOSED_STATUSES,
  type ClosedReason,
  closedReasonValidator,
  isClosed,
  OPEN_STATUSES,
  type Status,
  statusValidator,
  taskKindValidator,
} from "./taskStatus.ts";
import { dropTaskText, indexTaskText, setTextDeletedAt } from "./taskTexts.ts";
import { asMade, liveChildren, madeStamp, trashTask } from "./taskTree.ts";
import { tellInTime } from "./timeNotices.ts";

export const linkValidator = v.object({ url: v.string(), title: v.optional(v.string()) });

/**
 * List the 소유자's 태스크, leaving out the 휴지통 (ADR-0017). Supports optional filter by status
 * and/or linkedDate (Daily Note date, YYYY-MM-DD). Without one it is every
 * open 태스크 and the closed ones closed last (`openAndRecentlyClosed`).
 * `followedProjectId` is the 프로젝트 a 하위 태스크 without its own follows (ADR-0018).
 *
 * Sort contract: results are NOT sorted by `sortOrder` server-side — there is
 * no `by_sort_order` index. The client is responsible for sorting by sortOrder
 * after receiving results. TODO: add index if server-side ordering is needed.
 */
export const list = ownerQuery({
  args: {
    status: v.optional(statusValidator),
    linkedDate: v.optional(v.string()), // YYYY-MM-DD
    dueDate: v.optional(v.string()), // YYYY-MM-DD
  },
  handler: async (ctx, args) => await withFollowedProjects(ctx, await listed(ctx, args)),
});

/** Each as an app's list of 태스크 has it. */
export async function withFollowedProjects(ctx: Reader, tasks: Doc<"tasks">[]) {
  const followed = projectFollower(ctx, tasks);
  return await Promise.all(tasks.map(async (task) => ({ ...task, followedProjectId: await followed(task) })));
}

async function listed(
  ctx: Reader,
  args: { status?: Status; linkedDate?: string; dueDate?: string },
): Promise<Doc<"tasks">[]> {
  const ownerId = ctx.owner._id;

  const { status } = args;
  if (status !== undefined) {
    return await ctx.db
      .query("tasks")
      .withIndex("by_status", (q) => q.eq("userId", ownerId).eq("deletedAt", undefined).eq("status", status))
      .take(LIST_LIMIT);
  }
  if (args.linkedDate !== undefined) {
    return await ctx.db
      .query("tasks")
      .withIndex("by_linked_date", (q) =>
        q.eq("userId", ownerId).eq("deletedAt", undefined).eq("linkedDate", args.linkedDate),
      )
      .take(LIST_LIMIT);
  }
  if (args.dueDate !== undefined) {
    return await ctx.db
      .query("tasks")
      .withIndex("by_due_date", (q) => q.eq("userId", ownerId).eq("deletedAt", undefined).eq("dueDate", args.dueDate))
      .take(LIST_LIMIT);
  }
  return await openAndRecentlyClosed(ctx);
}

/**
 * Up to `OPEN_TASK_LIMIT` open 태스크 and, of each closed status, the
 * `LIST_LIMIT` closed last, newest made first. Below that first cap a
 * 선행 작업 missing from it is not open.
 */
async function openAndRecentlyClosed(ctx: Reader): Promise<Doc<"tasks">[]> {
  const ownerId = ctx.owner._id;
  const open = await openTasks(ctx);
  const closed = await Promise.all(
    CLOSED_STATUSES.map((status) =>
      ctx.db
        .query("tasks")
        .withIndex("by_closed", (q) => q.eq("userId", ownerId).eq("deletedAt", undefined).eq("status", status))
        .order("desc")
        .take(LIST_LIMIT),
    ),
  );
  return [...open, ...closed.flat()].sort((a, b) => b._creationTime - a._creationTime);
}

/** The 소유자's open 태스크, `OPEN_TASK_LIMIT` at most. Every count of them reads this, so the counts agree. */
export async function openTasks(ctx: Reader): Promise<Doc<"tasks">[]> {
  return await takeOpen(OPEN_TASK_LIMIT, (status) =>
    ctx.db
      .query("tasks")
      .withIndex("by_status", (q) => q.eq("userId", ctx.owner._id).eq("deletedAt", undefined).eq("status", status))
      .order("desc"),
  );
}

/** Up to `limit` open 태스크 from what `read` finds of each status, those furthest along first and 초안 last. */
export async function takeOpen(
  limit: number,
  read: (status: Status) => { take: (n: number) => Promise<Doc<"tasks">[]> },
): Promise<Doc<"tasks">[]> {
  const open: Doc<"tasks">[] = [];
  for (const status of [...OPEN_STATUSES].reverse()) {
    if (open.length < limit) {
      open.push(...(await read(status).take(limit - open.length)));
    }
  }
  return open;
}

/**
 * Tells the 프로젝트 a 하위 태스크 without one of its own follows: that of the
 * nearest 태스크 above it that has one, in the 휴지통 or not (ADR-0018).
 * Undefined for a 태스크 with its own 프로젝트 or none above. 태스크 read on
 * the way up are kept for the next call, and those in `known` are not read again.
 */
export function projectFollower(
  ctx: Reader,
  known: Doc<"tasks">[] = [],
): (task: Doc<"tasks">) => Promise<Id<"projects"> | undefined> {
  const read = new Map<Id<"tasks">, Promise<Doc<"tasks"> | null>>(known.map((task) => [task._id, Promise.resolve(task)]));
  const above = (id: Id<"tasks">) => {
    const found = read.get(id) ?? findOwned(ctx, "tasks", id);
    read.set(id, found);
    return found;
  };
  return async (task) => {
    if (task.projectId !== undefined) {
      return;
    }
    let id = task.parentId;
    for (let depth = 0; id !== undefined && depth < TASK_DEPTH_LIMIT; depth++) {
      const parent = await above(id);
      if (parent?.projectId !== undefined) {
        return parent.projectId;
      }
      id = parent?.parentId;
    }
  };
}

/**
 * The 태스크 behind each id a 노트's checkboxes carry, or `null` for an id
 * that is not one of the 소유자's 태스크. Ids arrive as plain strings: they
 * are read out of a 노트's body, which is whatever the client saved.
 */
export const lookup = ownerQuery({
  args: { taskIds: v.array(v.string()) },
  handler: async (ctx, args) => {
    const ids = [...new Set(args.taskIds)].slice(0, LIST_LIMIT);
    return await Promise.all(
      ids.map(async (taskId) => {
        const task = await findOwned(ctx, "tasks", taskId);
        return {
          taskId,
          task: task && {
            _id: task._id,
            title: task.title,
            status: task.status,
            detail: task.detail,
            detailVersion: task.detailVersion,
            detailFolded: task.detailFolded === true,
            deleted: task.deletedAt !== undefined,
          },
        };
      }),
    );
  },
});

/**
 * The 태스크 behind a 노트's checkboxes for the 노트 screen's right panel
 * (issue #45, #63), in the order they stand in the body, whichever 노트 made
 * them: every checkbox is a view of the same 태스크 (ADR-0012). `null` when
 * the id is not one of the 소유자's 노트, or is in the 휴지통: the panel sits outside the 노트
 * screen's error handling, so a bad id is answered rather than thrown.
 */
export const forNote = ownerQuery({
  args: { noteId: v.string() },
  handler: async (ctx, args) => {
    const note = await findLiveNote(ctx, args.noteId);
    if (note === null) {
      return null;
    }

    const body = await ctx.db
      .query("noteBodies")
      .withIndex("by_note", (q) => q.eq("noteId", note._id))
      .unique();
    const ids = body ? docTaskIds(parseDoc(body.doc)).slice(0, LIST_LIMIT) : [];
    const tasks = await Promise.all(ids.map((id) => findOwned(ctx, "tasks", id)));

    return tasks.flatMap((task) =>
      task === null || task.deletedAt !== undefined ? [] : [{ _id: task._id, title: task.title, status: task.status }],
    );
  },
});

export const createArgs = {
  title: v.string(),
  status: v.optional(statusValidator),
  detail: v.optional(v.string()),
  dueDate: v.optional(v.string()),
  dueTime: v.optional(v.string()),
  tags: v.optional(v.array(v.string())),
  linkedNoteId: v.optional(v.id("notes")),
  linkedDate: v.optional(v.string()),
  sortOrder: v.optional(v.number()),
  parentId: v.optional(v.id("tasks")),
  projectId: v.optional(v.id("projects")),
  kind: v.optional(taskKindValidator),
};

const TIME_NEEDS_A_DAY = "Only a task with a due date has a due time";

export const create = ownerMutation({ args: createArgs, handler: createTask });

/**
 * Create a new 태스크. One made from a 데일리 노트's checkbox takes that
 * 노트's date as its `linkedDate`.
 */
export async function createTask(
  ctx: Actor,
  args: ObjectType<typeof createArgs>,
  detailSaveKey?: string,
): Promise<Id<"tasks">> {
  if (args.dueTime !== undefined && args.dueDate === undefined) {
    throw new Error(TIME_NEEDS_A_DAY);
  }
  const note = await getOwnedIfPresent(ctx, "notes", args.linkedNoteId);
  const parent = await getOwnedIfPresent(ctx, "tasks", args.parentId);
  const numbered = args.projectId === undefined ? {} : await takeNumber(ctx, args.projectId);

  const now = Date.now();
  const status = args.status ?? "todo";
  const taskId = await ctx.db.insert("tasks", {
    ...closedFields(null, status, undefined, now),
    userId: ctx.owner._id,
    title: args.title,
    status,
    detail: args.detail,
    detailSaveKey,
    dueDate: args.dueDate,
    dueTime: args.dueTime === undefined ? undefined : checkTime(args.dueTime),
    tags: args.tags ?? [],
    linkedNoteId: args.linkedNoteId,
    linkedDate: args.linkedDate ?? note?.dailyNoteDate,
    sortOrder: args.sortOrder ?? now, // use timestamp as default sort
    updatedAt: now,
    parentId: parent?._id,
    kind: args.kind,
    createdBy: ctx.author,
    ...numbered,
  });
  if (args.detail !== undefined) {
    await indexAttachmentRefs(ctx, taskId, readDetail(args.detail));
    await indexTaskText(ctx, taskId);
  }
  await tellInTime(ctx, taskId);
  return taskId;
}

export const updateStatus = ownerMutation({
  args: {
    taskId: v.id("tasks"),
    status: statusValidator,
    closedReason: v.optional(closedReasonValidator),
    duplicateOf: v.optional(v.id("tasks")),
  },
  handler: async (ctx, { taskId, ...args }) => await setStatus(ctx, await getOwned(ctx, "tasks", taskId), args),
});

/**
 * Set a 태스크's status, the checkbox toggle path among others. `closedAt`
 * is set on entering done/canceled from an open status and cleared on
 * leaving them. A `canceled` 태스크 always has a `closedReason`
 * (`not_planned` unless told), and `duplicateOf` only with `duplicate`.
 * The change goes on the timeline, and a 태스크 that repeats is given its next
 * one as it closes (`keepNext`).
 *
 * @param at  When the 사용자 made the change, if that was before now.
 */
export async function setStatus(
  ctx: Actor,
  task: Doc<"tasks">,
  args: { status: Status; closedReason?: ClosedReason; duplicateOf?: Id<"tasks"> },
  at?: number,
): Promise<void> {
  if (args.closedReason !== undefined && args.status !== "canceled") {
    throw new Error("Only a canceled task has a closed reason");
  }
  if (args.duplicateOf !== undefined && args.closedReason !== "duplicate") {
    throw new Error("Only a duplicate names the task it duplicates");
  }
  const original = await getOwnedIfPresent(ctx, "tasks", args.duplicateOf);
  if (original?._id === task._id) {
    throw new Error("A task cannot duplicate itself");
  }

  const now = Date.now();
  const closed = closedFields(task, args.status, args.closedReason, now);
  if (args.status === task.status && closed.closedReason === task.closedReason && original?._id === task.duplicateOf) {
    return;
  }
  await ctx.db.patch(task._id, {
    status: args.status,
    ...closed,
    duplicateOf: original?._id,
    updatedAt: now,
  });
  await recordStatusChange(ctx, task._id, {
    from: task.status,
    to: args.status,
    closedReason: closed.closedReason,
    author: ctx.author,
  });
  await keepNext(ctx, task, at ?? now);
  await tellInTime(ctx, task._id);
}

const updateFields = {
  title: v.optional(v.string()),
  detail: v.optional(v.string()),
  detailFolded: v.optional(v.boolean()),
  dueDate: v.optional(v.union(v.string(), v.null())),
  dueTime: v.optional(v.union(v.string(), v.null())),
  tags: v.optional(v.array(v.string())),
  sortOrder: v.optional(v.number()),
  kind: v.optional(v.union(taskKindValidator, v.null())),
  parentId: v.optional(v.union(v.id("tasks"), v.null())),
  links: v.optional(v.array(linkValidator)),
};

export const update = ownerMutation({
  args: { taskId: v.id("tasks"), ...updateFields },
  handler: async (ctx, { taskId, ...args }) =>
    await updateTask(ctx, await getOwned(ctx, "tasks", taskId), args, OLD_APP_SAVE_KEY),
});

const NO_REPEAT = { repeat: undefined, movedFrom: undefined };

/** `detailSaveKey` of a detail from an app that does not send one, to tell it from an agent's. */
const OLD_APP_SAVE_KEY = "app";

/**
 * Update 태스크 detail fields. `null` clears `dueDate`, and the 시각 and the
 * 반복 with it, `dueTime`, `kind` and `parentId`. A new `dueDate` alone leaves
 * `dueTime` as it is. `links` replaces the whole list. A new `detail` replaces
 * what is there, whatever that is: `saveDetail` is what looks first.
 */
export async function updateTask(
  ctx: Actor,
  task: Doc<"tasks">,
  args: ObjectType<typeof updateFields>,
  detailSaveKey?: string,
): Promise<void> {
  const patch: Partial<Doc<"tasks">> = { updatedAt: Date.now() };
  if (args.title !== undefined) {
    patch.title = args.title;
  }
  if (args.detail !== undefined) {
    patch.detail = args.detail;
    patch.detailVersion = (task.detailVersion ?? 0) + 1;
    patch.detailSaveKey = detailSaveKey;
  }
  if (args.detailFolded !== undefined) {
    patch.detailFolded = args.detailFolded;
  }
  if (args.dueDate !== undefined) {
    patch.dueDate = args.dueDate ?? undefined;
    if (task.repeat !== undefined) {
      const from = task.movedFrom ?? task.dueDate;
      patch.movedFrom = from === args.dueDate ? undefined : from;
    }
  }
  if (args.dueTime !== undefined) {
    patch.dueTime = args.dueTime === null ? undefined : checkTime(args.dueTime);
    const day = args.dueDate === undefined ? task.dueDate : (args.dueDate ?? undefined);
    if (args.dueTime !== null && day === undefined) {
      throw new Error(TIME_NEEDS_A_DAY);
    }
  }
  if (args.dueDate === null) {
    Object.assign(patch, NO_REPEAT, { dueTime: undefined });
  }
  if (args.tags !== undefined) {
    patch.tags = args.tags;
  }
  if (args.sortOrder !== undefined) {
    patch.sortOrder = args.sortOrder;
  }
  if (args.kind !== undefined) {
    patch.kind = args.kind ?? undefined;
  }
  if (args.parentId !== undefined) {
    patch.parentId = args.parentId === null ? undefined : await checkParent(ctx, task._id, args.parentId);
  }
  if (args.links !== undefined) {
    patch.links = checkLinks(args.links);
  }
  await ctx.db.patch(task._id, patch);
  if ("dueDate" in patch || "dueTime" in patch) {
    await tellInTime(ctx, task._id);
  }
  if (args.detail !== undefined) {
    await adoptDetailChildren(ctx, task, args.detail);
    await indexAttachmentRefs(ctx, task._id, readDetail(args.detail));
    await indexTaskText(ctx, task._id);
  }
}

/**
 * Save a 태스크's detail, if nobody else has since `baseVersion`, the
 * `detailVersion` the edits started from. Otherwise the 태스크 keeps what was
 * saved first and this detail goes into a 충돌 사본, as in `notes.saveBody`.
 *
 * Later saves of one run of edits (`saveKey`) name the same base, since the
 * app does not wait for one to be answered before sending the next. They are
 * taken as long as the detail is still that run's.
 */
export const saveDetail = ownerMutation({
  args: { taskId: v.id("tasks"), baseVersion: v.number(), detail: v.string(), saveKey: v.string() },
  handler: async (ctx, { taskId, ...save }) => await saveDetailOver(ctx, await getOwned(ctx, "tasks", taskId), save),
});

/** `saveDetail` on a 태스크 already read. */
export async function saveDetailOver(
  ctx: OwnerMutationCtx,
  task: Doc<"tasks">,
  { baseVersion, detail: sent, saveKey }: { baseVersion: number; detail: string; saveKey: string },
): Promise<{ status: "saved" } | { status: "conflict"; copyId: Id<"notes"> }> {
  const detail = sent && JSON.stringify(withDropped(parseDetail(sent), readDetail(task.detail ?? "")).content);
  if (baseVersion === (task.detailVersion ?? 0) || saveKey === task.detailSaveKey) {
    await updateTask(ctx, task, { detail }, saveKey);
    return { status: "saved" };
  }
  if (detail === (task.detail ?? "")) {
    return { status: "saved" };
  }
  return { status: "conflict", copyId: await saveConflictCopy(ctx, detailCopy(task, { detail, saveKey })) };
}

/** The 충돌 사본 a detail refused by `task` goes into. */
export function detailCopy({ title }: { title: string }, { detail, saveKey }: { detail: string; saveKey: string }) {
  return { title: `${title} 상세`, doc: JSON.stringify(parseDetail(detail)), saveKey };
}

/** Have a 태스크 with a 기한 repeat (ADR-0042), or (`null`) no more. */
export const setRepeat = ownerMutation({
  args: { taskId: v.id("tasks"), repeat: v.union(repeatValidator, v.null()) },
  handler: async (ctx, { taskId, repeat }) => {
    const task = await getOwned(ctx, "tasks", taskId);
    if (repeat !== null && task.dueDate === undefined) {
      throw new Error("Only a task with a due date repeats");
    }
    await repeatTask(ctx, task, repeat);
  },
});

/** The 태스크 has a 기한, unless `repeat` is null. */
export async function repeatTask(ctx: Actor, task: Doc<"tasks">, repeat: Repeat | null): Promise<void> {
  await ctx.db.patch(task._id, { ...(repeat ? { repeat: checkRepeat(repeat) } : NO_REPEAT), updatedAt: Date.now() });
}

export const setProject = ownerMutation({
  args: { taskId: v.id("tasks"), projectId: v.union(v.id("projects"), v.null()) },
  handler: async (ctx, args) => await putInProject(ctx, await getOwned(ctx, "tasks", args.taskId), args.projectId),
});

/** Put a 태스크 in a 프로젝트, taking its next 번호, or (`null`) in none. */
export async function putInProject(ctx: Actor, task: Doc<"tasks">, projectId: Id<"projects"> | null): Promise<void> {
  if (projectId === (task.projectId ?? null)) {
    return;
  }
  const numbered = projectId === null ? { projectId: undefined, number: undefined } : await takeNumber(ctx, projectId);
  await ctx.db.patch(task._id, { ...numbered, updatedAt: Date.now() });
}

export const addBlocker = ownerMutation({
  args: { taskId: v.id("tasks"), blockerId: v.id("tasks") },
  handler: async (ctx, args) => await blockOn(ctx, await getOwned(ctx, "tasks", args.taskId), args.blockerId),
});

/** Say a 태스크 waits on another (선행 작업). */
export async function blockOn(ctx: Actor, task: Doc<"tasks">, blockerId: Id<"tasks">): Promise<void> {
  const blocker = await getOwned(ctx, "tasks", blockerId);
  const blockedBy = task.blockedBy ?? [];
  if (blocker._id === task._id) {
    throw new Error("A task cannot block itself");
  }
  if (blockedBy.includes(blocker._id)) {
    throw new Error("Already a blocker");
  }
  if (blockedBy.length >= TASK_REF_LIMIT) {
    throw new Error(`At most ${TASK_REF_LIMIT} blockers`);
  }
  await ctx.db.patch(task._id, { blockedBy: [...blockedBy, blocker._id], updatedAt: Date.now() });
}

export const removeBlocker = ownerMutation({
  args: { taskId: v.id("tasks"), blockerId: v.id("tasks") },
  handler: async (ctx, args) => await unblock(ctx, await getOwned(ctx, "tasks", args.taskId), args.blockerId),
});

/** The blocker is not looked up: it may be gone for good. */
export async function unblock(ctx: Actor, task: Doc<"tasks">, blockerId: Id<"tasks">): Promise<void> {
  const blockedBy = task.blockedBy ?? [];
  if (!blockedBy.includes(blockerId)) {
    return;
  }
  await ctx.db.patch(task._id, {
    blockedBy: blockedBy.filter((id) => id !== blockerId),
    updatedAt: Date.now(),
  });
}

/**
 * One 태스크 for its page. `null` for an id that is not one of the 소유자's
 * 태스크.
 */
export const get = ownerQuery({
  args: { taskId: v.string() },
  handler: async (ctx, args) => {
    const task = await findOwned(ctx, "tasks", args.taskId);
    if (task === null) {
      return null;
    }

    const view = await taskView(ctx, task);
    const followedId = await projectFollower(ctx)(task);
    const followed = followedId ? await findOwned(ctx, "projects", followedId) : null;
    return {
      task,
      project: view.project ? { _id: view.project._id, name: view.project.name } : null,
      /** The 프로젝트 of a 상위, for a 하위 태스크 without its own (ADR-0018). */
      followedProject: followed ? { _id: followed._id, name: followed.name } : null,
      parent: view.parent && summary(view.parent),
      duplicateOf: view.duplicateOf && summary(view.duplicateOf),
      blockers: view.blockers.map(summary),
      children: view.children.map(summary),
    };
  },
});

/**
 * What a 태스크 points at, resolved. A 선행 작업 or 상위 태스크 in the
 * 휴지통 is kept, for the reader to mark; one purged is left out. 하위 태스크
 * in the 휴지통 are left out.
 */
export async function taskView(ctx: Reader, task: Doc<"tasks">) {
  const find = async (id: Id<"tasks"> | undefined) => (id === undefined ? null : await findOwned(ctx, "tasks", id));
  const project = task.projectId ? await findOwned(ctx, "projects", task.projectId) : null;
  const parent = await find(task.parentId);
  const duplicateOf = await find(task.duplicateOf);
  const blockers = await Promise.all((task.blockedBy ?? []).map(find));
  const children = await liveChildren(ctx, task._id);
  return {
    project,
    parent,
    duplicateOf,
    blockers: blockers.flatMap((blocker) => (blocker ? [blocker] : [])),
    children,
  };
}

/**
 * `closedAt` and `closedReason` for a 태스크 going to `status` from `previous`
 * (`null` for a new one). `closedAt` keeps its time between closed statuses.
 */
function closedFields(
  previous: { status: Status; closedAt?: number } | null,
  status: Status,
  reason: ClosedReason | undefined,
  now: number,
): { closedAt: number | undefined; closedReason: ClosedReason | undefined } {
  if (!isClosed(status)) {
    return { closedAt: undefined, closedReason: undefined };
  }
  return {
    closedAt: previous !== null && isClosed(previous.status) ? previous.closedAt : now,
    closedReason: status === "canceled" ? (reason ?? "not_planned") : undefined,
  };
}

function summary(task: Doc<"tasks">) {
  return {
    _id: task._id,
    title: task.title,
    number: task.number,
    status: task.status,
    deleted: task.deletedAt !== undefined,
  };
}

/**
 * The next 번호 in an owned 프로젝트, it and the `count - 1` after it
 * counted as taken. A 보관 one takes no 태스크 (ADR-0022).
 */
export async function takeNumber(
  ctx: Actor,
  projectId: Id<"projects">,
  count = 1,
): Promise<{ projectId: Id<"projects">; number: number }> {
  const project = await getOwned(ctx, "projects", projectId);
  if (project.archivedAt !== undefined) {
    throw new Error(`Project ${project.name} is archived and takes no tasks. Unarchive it first.`);
  }
  await ctx.db.patch(project._id, { nextNumber: project.nextNumber + count });
  return { projectId: project._id, number: project.nextNumber };
}

/** `parentId`, once it is an owned 태스크 that is neither `taskId` nor below it. */
export async function checkParent(
  ctx: { db: MutationCtx["db"]; owner: Owner },
  taskId: Id<"tasks">,
  parentId: Id<"tasks">,
): Promise<Id<"tasks">> {
  const parent = await getOwned(ctx, "tasks", parentId);
  if (await isAncestorOrSelf(ctx.db, taskId, parent._id)) {
    throw new Error("A task cannot be its own ancestor");
  }
  return parent._id;
}

/** Whether `taskId` is `parentId` or above it, walking up at most `TASK_DEPTH_LIMIT` steps. */
async function isAncestorOrSelf(db: MutationCtx["db"], taskId: Id<"tasks">, parentId: Id<"tasks">): Promise<boolean> {
  let id: Id<"tasks"> | undefined = parentId;
  for (let depth = 0; id !== undefined && depth < TASK_DEPTH_LIMIT; depth++) {
    if (id === taskId) {
      return true;
    }
    id = (await db.get(id))?.parentId;
  }
  return false;
}

/**
 * Give each 태스크 whose checkbox sits in `detail` this 태스크 as its
 * 상위, when it has none (ADR-0018). A checkbox is a 하위 태스크 wherever its
 * detail is edited, in a 노트 or on the 태스크 탭, so this runs on the save.
 * One that would make a loop, or a 태스크 in the 휴지통 on either side, is
 * skipped.
 */
export async function adoptDetailChildren(
  ctx: { db: MutationCtx["db"]; owner: Owner },
  parent: Doc<"tasks">,
  detail: string,
): Promise<number> {
  if (parent.deletedAt !== undefined) {
    return 0;
  }
  let adopted = 0;
  for (const id of docTaskIds(readDetail(detail))) {
    const childId = ctx.db.normalizeId("tasks", id);
    const child = childId && (await ctx.db.get(childId));
    if (
      !child ||
      child.userId !== ctx.owner._id ||
      child.parentId !== undefined ||
      child.deletedAt !== undefined ||
      (await isAncestorOrSelf(ctx.db, child._id, parent._id))
    ) {
      continue;
    }
    await ctx.db.patch(child._id, { parentId: parent._id });
    adopted += 1;
  }
  return adopted;
}

/**
 * A stored detail as one document, for what reads a 노트 body. A detail
 * still in markdown (ADR-0012) reads as empty.
 */
export function readDetail(detail: string): DocNode {
  try {
    return parseDetail(detail);
  } catch {
    return { type: "doc", content: [] };
  }
}

interface Link {
  url: string;
  title?: string;
}

function checkLinks(links: Link[]): Link[] {
  if (links.length > TASK_REF_LIMIT) {
    throw new Error(`At most ${TASK_REF_LIMIT} links`);
  }
  return links.map(({ url, title }) => {
    const trimmed = url.trim();
    if (!isWebUrl(trimmed)) {
      throw new Error("A link needs an http or https URL");
    }
    return title?.trim() ? { url: trimmed, title: title.trim() } : { url: trimmed };
  });
}

/** Delete a 태스크 by ID, for good. The 태스크 탭 moves one to the 휴지통 instead (`trash`). */
export const remove = ownerMutation({
  args: { taskId: v.id("tasks") },
  handler: async (ctx, args) => {
    const task = await getOwned(ctx, "tasks", args.taskId);
    await deleteTask(ctx, task._id);
  },
});

/**
 * Delete a 태스크, the rows saying which 노트 bodies refer to it, its
 * timeline and its search text. Its 하위 태스크 stay, with no parent. Bodies are left as they
 * are (ADR-0017), and so are other 태스크's `blockedBy` and `duplicateOf`:
 * readers skip an id that is gone. The 첨부 its detail showed are
 * forgotten (ADR-0019).
 *
 * @returns how many 하위 태스크 it had.
 */
export async function deleteTask(ctx: Pick<MutationCtx, "db">, taskId: Id<"tasks">): Promise<number> {
  for await (const ref of ctx.db.query("noteTaskRefs").withIndex("by_task", (q) => q.eq("taskId", taskId))) {
    await ctx.db.delete(ref._id);
  }
  for await (const event of ctx.db.query("taskEvents").withIndex("by_task", (q) => q.eq("taskId", taskId))) {
    await ctx.db.delete(event._id);
  }
  let children = 0;
  for await (const child of ctx.db.query("tasks").withIndex("by_parent", (q) => q.eq("parentId", taskId))) {
    await ctx.db.patch(child._id, { parentId: undefined });
    children += 1;
  }
  await dropAttachmentRefs(ctx, taskId);
  await dropTaskText(ctx, taskId);
  await ctx.db.delete(taskId);
  return children;
}

export const trash = ownerMutation({
  args: { taskId: v.id("tasks") },
  handler: async (ctx, args) => await trashTask(ctx, await getOwned(ctx, "tasks", args.taskId)),
});

/** Bring a 태스크 back from the 휴지통. Its checkboxes in 노트 come back with it. */
export const restore = ownerMutation({
  args: { taskId: v.id("tasks") },
  handler: async (ctx, args) => await restoreTask(ctx, await getOwned(ctx, "tasks", args.taskId)),
});

export async function restoreTask(ctx: Actor, task: Doc<"tasks">): Promise<void> {
  await ctx.db.patch(task._id, { deletedAt: undefined });
  await setTextDeletedAt(ctx, task._id, undefined);
  await tellInTime(ctx, task._id);
}

/**
 * The 휴지통: the 소유자's deleted 태스크, most recently deleted first, each
 * with when it will be purged. They are whole, for the lists to show one
 * restored on a device before the server knows (ADR-0026).
 */
export const trashed = ownerQuery({
  args: {},
  handler: async (ctx) => {
    const tasks = await ctx.db
      .query("tasks")
      // A live 태스크 has no `deletedAt`, which sorts before every number.
      .withIndex("by_deleted", (q) => q.eq("userId", ctx.owner._id).gt("deletedAt", 0))
      .order("desc")
      .take(LIST_LIMIT);
    return tasks.flatMap(({ deletedAt, ...task }) =>
      deletedAt === undefined ? [] : [{ ...task, deletedAt, purgeAt: deletedAt + TRASH_RETENTION_MS }],
    );
  },
});

/**
 * How many 노트 outside the 휴지통 have a checkbox for this 태스크, from `noteTaskRefs`.
 * The 태스크 탭 asks before moving such a 태스크 to the 휴지통. Counts up
 * to `LIST_LIMIT`.
 */
export const references = ownerQuery({
  args: { taskId: v.id("tasks") },
  handler: async (ctx, args): Promise<number> => {
    const task = await getOwned(ctx, "tasks", args.taskId);
    const refs = await ctx.db
      .query("noteTaskRefs")
      .withIndex("by_task", (q) => q.eq("taskId", task._id))
      .take(LIST_LIMIT);
    const notes = await Promise.all(refs.map((ref) => findLiveNote(ctx, ref.noteId)));
    return notes.filter((note) => note !== null).length;
  },
});

// --- 반복 (ADR-0042) ---
//
// Closing a 태스크 that repeats makes the next one, and opening it again takes
// that back. `setStatus` calls `keepNext` for every change of a status, so a
// checkbox, the 보드, an agent and an edit from offline all do the same.
//
// The closed 태스크 remembers its next one, and has at most one: it is made
// only as the 태스크 goes from open to closed, in the same transaction, and not
// while the last one made is still there. So the same press from two devices,
// or late, makes one.
//
// It is here and not in a file of its own, which would import this one back.

/** Closed, with its 반복 going on. A 중복 is another 태스크's to repeat. */
const isPassed = ({ status, closedReason }: { status: Status; closedReason?: ClosedReason }) =>
  isClosed(status) && closedReason !== "duplicate";

/**
 * Give or take the next of a 태스크 whose status has changed.
 *
 * @param before  The 태스크 before the change.
 * @param at  When the 사용자 made it, which for one made offline is before now.
 */
async function keepNext(ctx: Actor, before: Doc<"tasks">, at: number): Promise<void> {
  const task = await getOwned(ctx, "tasks", before._id);
  if (isPassed(before) === isPassed(task)) {
    return;
  }
  if (isPassed(task)) {
    await makeNext(ctx, task, at);
  } else {
    await takeNextBack(ctx, task);
  }
}

async function makeNext(ctx: Actor, task: Doc<"tasks">, at: number): Promise<void> {
  const { repeat, next, dueDate: due, movedFrom } = task;
  if (repeat === undefined || due === undefined || task.deletedAt !== undefined) {
    return;
  }
  const last = next && (await findOwned(ctx, "tasks", next.taskId));
  // One in the 휴지통 that was closed before has passed the 반복 on.
  if (last && (last.deletedAt === undefined || last.next !== undefined)) {
    return;
  }

  const now = Date.now();
  const today = dayIn(repeat.timeZone, now);
  const dueDate = nextDue(repeat.rule, { due, closedOn: dayIn(repeat.timeZone, Math.min(at, now)), today });
  if (dueDate === undefined) {
    return;
  }
  const copying = {
    madeAt: madeStamp(now),
    dueOfCopy: (childDue: string) => childDueNext(childDue, { due, movedFrom, next: dueDate, today }),
    room: LIST_LIMIT,
  };
  const taskId = await copyAnew(ctx, task, { parentId: task.parentId, dueDate }, copying);
  await ctx.db.patch(taskId, { repeat });
  await ctx.db.patch(task._id, { next: { taskId, madeAt: copying.madeAt } });
}

/** One that was changed since holds what the 사용자 wrote, and stays. `makeNext` then makes no other. */
async function takeNextBack(ctx: Actor, task: Doc<"tasks">): Promise<void> {
  if (task.next === undefined) {
    return;
  }
  const { taskId, madeAt } = task.next;
  const made = await findOwned(ctx, "tasks", taskId);
  if (made !== null) {
    // A 상세 its checkbox was put in is its 상위 now.
    if (made.parentId !== task.parentId) {
      return;
    }
    const tree = await asMade(ctx, made, madeAt);
    if (tree === null) {
      return;
    }
    for (const id of tree) {
      await deleteTask(ctx, id);
    }
  }
  await ctx.db.patch(task._id, { next: undefined });
}

interface Copying {
  /** The `updatedAt` of every copy, to tell later whether one was touched. */
  madeAt: number;
  /** The 기한 for the copy of a 하위 태스크 due `childDue`. */
  dueOfCopy: (childDue: string) => string;
  /** How many more may be made. */
  room: number;
}

/**
 * A 태스크 to do again: `task` as it was before anything of it was done, with
 * its 하위 태스크. One of those that repeats goes on by itself where it is.
 */
async function copyAnew(
  ctx: Actor,
  task: Doc<"tasks">,
  { parentId, dueDate }: { parentId?: Id<"tasks">; dueDate?: string },
  copying: Copying,
): Promise<Id<"tasks">> {
  copying.room -= 1;
  const parent = parentId && (await findOwned(ctx, "tasks", parentId));
  const project = task.projectId && (await findOwned(ctx, "projects", task.projectId));
  const taskId = await createTask(ctx, {
    title: task.title,
    tags: task.tags,
    kind: task.kind,
    parentId: parent?._id,
    // As one made offline: a 프로젝트 in 보관 takes none (ADR-0022).
    projectId: project && project.archivedAt === undefined ? project._id : undefined,
    dueDate,
    dueTime: dueDate && task.dueTime,
  });
  const copies = new Map<string, Id<"tasks">>();
  for (const child of await liveChildren(ctx, task._id)) {
    if (child.repeat !== undefined || copying.room <= 0) {
      continue;
    }
    const due = child.dueDate && copying.dueOfCopy(child.dueDate);
    copies.set(child._id, await copyAnew(ctx, child, { parentId: taskId, dueDate: due }, copying));
  }
  const { criteria = [], detail } = task;
  if (criteria.length > 0) {
    await changeCriteria(ctx, taskId, () => criteria.map((item) => ({ ...item, done: false })));
  }
  if (detail) {
    // Not by `updateTask`: a 태스크 its checkbox shows that is no 하위 태스크 of `task` must not become one of the copy.
    const anew = detailAnew(detail, copies);
    await ctx.db.patch(taskId, { detail: anew, detailVersion: 1 });
    await indexAttachmentRefs(ctx, taskId, readDetail(anew));
    await indexTaskText(ctx, taskId);
  }
  await ctx.db.patch(taskId, { updatedAt: copying.madeAt });
  return taskId;
}

/** `detail` with every 체크박스 cleared, and those of 태스크 copied showing the copies. One from before ADR-0014 stays as it is. */
function detailAnew(detail: string, copies: ReadonlyMap<string, Id<"tasks">>): string {
  const anew = (node: DocNode): DocNode => {
    const { attrs } = node;
    const copy = node.type === "taskItem" ? copies.get(String(attrs?.taskId)) : undefined;
    return {
      ...node,
      ...(copy && { attrs: { ...attrs, taskId: copy } }),
      ...(node.type === "listItem" && attrs?.checked === true && { attrs: { ...attrs, checked: false } }),
      ...(node.content && { content: node.content.map(anew) }),
    };
  };
  let doc: DocNode;
  try {
    doc = parseDetail(detail);
  } catch {
    return detail;
  }
  return JSON.stringify(doc.content?.map(anew));
}
