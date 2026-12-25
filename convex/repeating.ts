// convex/repeating.ts
//
// Closing a 태스크 that repeats makes the next one, and opening it again takes
// that back (ADR-0042). `tasks.setStatus` calls `keepNext` for every change of
// a status, so a checkbox, the 보드, an agent and an edit from offline all do
// the same.
//
// The closed 태스크 remembers its next one, and has at most one: it is made
// only as the 태스크 goes from open to closed, in the same transaction, and not
// while the last one made is still there. So the same press from two devices,
// or late, makes one.

import type { Doc, Id } from "./_generated/dataModel";
import { indexAttachmentRefs } from "./attachments";
import { changeCriteria } from "./criteria";
import { LIST_LIMIT } from "./limits";
import { parseDetail, type DocNode } from "./noteDoc";
import { findOwned, getOwned, type Actor } from "./owner";
import { createTask, deleteTask, liveChildren, readDetail } from "./tasks";
import { addDays, dayIn, daysBetween, nextDue } from "./taskRepeat";
import { isClosed, type ClosedReason, type Status } from "./taskStatus";

/** Closed, with its 반복 going on. A 중복 is another 태스크's to repeat. */
const isPassed = ({ status, closedReason }: { status: Status; closedReason?: ClosedReason }) =>
  isClosed(status) && closedReason !== "duplicate";

/**
 * Give or take the next of a 태스크 whose status has changed.
 *
 * @param before  The 태스크 before the change.
 * @param at  When the 사용자 made it, which for one made offline is before now.
 */
export async function keepNext(ctx: Actor, before: Doc<"tasks">, at: number): Promise<void> {
  const task = await getOwned(ctx, "tasks", before._id);
  if (isPassed(before) === isPassed(task)) return;
  if (isPassed(task)) await makeNext(ctx, task, at);
  else await takeNextBack(ctx, task);
}

async function makeNext(ctx: Actor, task: Doc<"tasks">, at: number): Promise<void> {
  const { repeat, next } = task;
  if (repeat === undefined || task.dueDate === undefined || task.deletedAt !== undefined) return;
  const last = next && (await findOwned(ctx, "tasks", next.taskId));
  // One in the 휴지통 that was closed before has passed the 반복 on.
  if (last && (last.deletedAt === undefined || last.next !== undefined)) return;

  const now = Date.now();
  const dueDate = nextDue(repeat.rule, {
    due: task.dueDate,
    closedOn: dayIn(repeat.timeZone, Math.min(at, now)),
    today: dayIn(repeat.timeZone, now),
  });
  if (dueDate === undefined) return;
  const copying = {
    madeAt: now,
    days: daysBetween(task.dueDate, dueDate),
    room: LIST_LIMIT,
  };
  const taskId = await copyAnew(ctx, task, { parentId: task.parentId, dueDate }, copying);
  await ctx.db.patch(taskId, { repeat });
  await ctx.db.patch(task._id, { next: { taskId, madeAt: now } });
}

/** One that was changed since holds what the 사용자 wrote, and stays. `makeNext` then makes no other. */
async function takeNextBack(ctx: Actor, task: Doc<"tasks">): Promise<void> {
  if (task.next === undefined) return;
  const { taskId, madeAt } = task.next;
  const made = await findOwned(ctx, "tasks", taskId);
  if (made !== null) {
    // A 상세 its checkbox was put in is its 상위 now.
    if (made.parentId !== task.parentId) return;
    const tree = await asMade(ctx, made, madeAt);
    if (tree === null) return;
    for (const id of tree) await deleteTask(ctx, id);
  }
  await ctx.db.patch(task._id, { next: undefined });
}

/** The 태스크 and those under it, if nobody has touched any since `madeAt`, nor shown one in a 노트. */
async function asMade(ctx: Actor, task: Doc<"tasks">, madeAt: number): Promise<Id<"tasks">[] | null> {
  if (task.updatedAt !== madeAt || task.deletedAt !== undefined) return null;
  const shown = await ctx.db
    .query("noteTaskRefs")
    .withIndex("by_task", (q) => q.eq("taskId", task._id))
    .first();
  if (shown !== null) return null;
  const tree = [task._id];
  for (const child of await liveChildren(ctx, task._id)) {
    const below = await asMade(ctx, child, madeAt);
    if (below === null) return null;
    tree.push(...below);
  }
  return tree;
}

interface Copying {
  /** The `updatedAt` of every copy, to tell later whether one was touched. */
  madeAt: number;
  /** How far the 기한 of the 하위 태스크 move. */
  days: number;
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
  copying.room--;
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
  });
  const copies = new Map<string, Id<"tasks">>();
  for (const child of await liveChildren(ctx, task._id)) {
    if (child.repeat !== undefined || copying.room <= 0) continue;
    const due = child.dueDate && addDays(child.dueDate, copying.days);
    copies.set(child._id, await copyAnew(ctx, child, { parentId: taskId, dueDate: due }, copying));
  }
  const { criteria = [], detail } = task;
  if (criteria.length > 0) await changeCriteria(ctx, taskId, () => criteria.map((item) => ({ ...item, done: false })));
  if (detail) {
    // Not by `updateTask`: a 태스크 its checkbox shows that is no 하위 태스크 of `task` must not become one of the copy.
    const anew = detailAnew(detail, copies);
    await ctx.db.patch(taskId, { detail: anew, detailVersion: 1 });
    await indexAttachmentRefs(ctx, taskId, readDetail(anew));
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
