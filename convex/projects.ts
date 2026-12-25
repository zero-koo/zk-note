// convex/projects.ts
//
// 프로젝트 (issue #71): a name, and the counter that numbers its 태스크. One
// can be renamed, put in 보관 and deleted (ADR-0022). Its 태스크 keep their
// 번호 through the first two; deleting it says where they go.

import { type Infer, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel.js";
import { dropFavorite } from "./favorites.ts";
import { LIST_LIMIT, PROJECT_NOTE_LIMIT, PROJECT_TASK_LIMIT } from "./limits.ts";
import { type Actor, findOwned, getOwned, ownerMutation, ownerQuery, type Reader } from "./owner.ts";
import { type ProjectColor, projectColorValidator } from "./projectColors.ts";
import { isClosed, OPEN_STATUSES } from "./taskStatus.ts";
import { openTasks, projectFollower, takeNumber, takeOpen } from "./tasks.ts";
import { trashTask } from "./taskTree.ts";

/** The 소유자's 프로젝트, by name, 보관 ones among them. */
export const list = ownerQuery({
  args: {},
  handler: async (ctx) =>
    await ctx.db
      .query("projects")
      .withIndex("by_name", (q) => q.eq("userId", ctx.owner._id))
      .take(LIST_LIMIT),
});

/**
 * Every 프로젝트 with its open 태스크, those that only follow it too
 * (ADR-0018), counted by status, and when it was last active, most recent
 * first. Active is the latest change or comment on a 태스크 it holds, or its
 * own making when it holds none.
 */
export const overview = ownerQuery({
  args: {},
  handler: async (ctx) => {
    const projects = await ctx.db
      .query("projects")
      .withIndex("by_name", (q) => q.eq("userId", ctx.owner._id))
      .take(LIST_LIMIT);
    const tasks = await openTasks(ctx);
    const followed = projectFollower(ctx, tasks);
    const held = await Promise.all(
      tasks.map(async (task) => ({ status: task.status, projectId: task.projectId ?? (await followed(task)) })),
    );
    const rows = await Promise.all(
      projects.map(async (project) => {
        const mine = held.filter(({ projectId }) => projectId === project._id);
        const latest = await ctx.db
          .query("tasks")
          .withIndex("by_project_and_updated", (q) => q.eq("projectId", project._id).eq("deletedAt", undefined))
          .order("desc")
          .first();
        return {
          _id: project._id,
          name: project.name,
          archived: project.archivedAt !== undefined,
          open: OPEN_STATUSES.map((status) => ({ status, count: mine.filter((task) => task.status === status).length })),
          activeAt: latest?.updatedAt ?? project._creationTime,
        };
      }),
    );
    return rows.sort((a, b) => b.activeAt - a.activeAt);
  },
});

/**
 * One 프로젝트 for its page: its 태스크 outside the 휴지통 in 번호 order, then
 * the 하위 태스크 that follow them here with no 번호, below one in the 휴지통
 * too (ADR-0018), each with what its row says of its ties. Those are read
 * here because a 선행 작업 need not be one of them. Past `PROJECT_TASK_LIMIT`
 * it is `cut`, open 태스크 kept before the rest. `null` for an id that is not
 * one of the 소유자's 프로젝트.
 */
export const get = ownerQuery({
  args: { projectId: v.string() },
  handler: async (ctx, args) => {
    const project = await findOwned(ctx, "projects", args.projectId);
    if (project === null) {
      return null;
    }
    const newest = await ctx.db
      .query("tasks")
      .withIndex("by_number", (q) => q.eq("projectId", project._id))
      .order("desc")
      .take(PROJECT_TASK_LIMIT);
    const open =
      newest.length === PROJECT_TASK_LIMIT
        ? await takeOpen(PROJECT_TASK_LIMIT, (status) =>
            ctx.db
              .query("tasks")
              .withIndex("by_project_and_status", (q) =>
                q.eq("projectId", project._id).eq("deletedAt", undefined).eq("status", status),
              )
              .order("desc"),
          )
        : [];
    const numbered = [...new Map([...open, ...newest].map((task) => [task._id, task])).values()];
    const rows: { task: Doc<"tasks">; blocked: boolean; progress: { closed: number; total: number } | null }[] = [];
    let seen = 0;
    let level: Doc<"tasks">[] = numbered.slice(0, PROJECT_TASK_LIMIT).sort((a, b) => (a.number ?? 0) - (b.number ?? 0));
    while (level.length > 0) {
      const read = await Promise.all(
        level.slice(0, PROJECT_TASK_LIMIT - seen).map(async (task) => ({
          task,
          blocked: await isBlocked(ctx, task),
          // Those outside the 휴지통 come first in the index.
          children: await ctx.db
            .query("tasks")
            .withIndex("by_parent", (q) => q.eq("parentId", task._id))
            .take(LIST_LIMIT),
        })),
      );
      seen += read.length;
      for (const { task, blocked, children } of read) {
        if (!isLive(task)) {
          continue;
        }
        const live = children.filter(isLive);
        const closed = live.filter((child) => isClosed(child.status)).length;
        rows.push({ task, blocked, progress: live.length === 0 ? null : { closed, total: live.length } });
      }
      level = read.flatMap(({ children }) => children.filter((child) => child.projectId === undefined));
    }
    return { project, rows, cut: seen === PROJECT_TASK_LIMIT };
  },
});

export const create = ownerMutation({
  args: { name: v.string() },
  handler: async (ctx, args) => await createProject(ctx, args.name),
});

export async function createProject(ctx: Actor, raw: string, color?: ProjectColor): Promise<Id<"projects">> {
  const name = await freeName(ctx, raw);
  return await ctx.db.insert("projects", { userId: ctx.owner._id, name, nextNumber: 1, color });
}

export const rename = ownerMutation({
  args: { projectId: v.id("projects"), name: v.string() },
  handler: async (ctx, args) => await renameProject(ctx, await getOwned(ctx, "projects", args.projectId), args.name),
});

/** The 태스크 keep their 번호, but an agent finds them only by the new name (ADR-0020). */
export async function renameProject(ctx: Actor, project: Doc<"projects">, name: string): Promise<void> {
  if (name.trim() === project.name) {
    return;
  }
  await ctx.db.patch(project._id, { name: await freeName(ctx, name) });
}

export const setArchived = ownerMutation({
  args: { projectId: v.id("projects"), archived: v.boolean() },
  handler: async (ctx, args) => await setProjectArchived(ctx, await getOwned(ctx, "projects", args.projectId), args.archived),
});

/** Put a 프로젝트 in 보관, or bring it back. */
export async function setProjectArchived(ctx: Actor, project: Doc<"projects">, archived: boolean): Promise<void> {
  if (archived === (project.archivedAt !== undefined)) {
    return;
  }
  await ctx.db.patch(project._id, { archivedAt: archived ? Date.now() : undefined });
}

export const setColor = ownerMutation({
  args: { projectId: v.id("projects"), color: v.union(projectColorValidator, v.null()) },
  handler: async (ctx, args) => await setProjectColor(ctx, await getOwned(ctx, "projects", args.projectId), args.color),
});

/** `null` takes the color away. */
export async function setProjectColor(ctx: Actor, project: Doc<"projects">, color: ProjectColor | null): Promise<void> {
  await ctx.db.patch(project._id, { color: color ?? undefined });
}

/**
 * What deleting a 프로젝트 has to settle: the 태스크 to place, the 하위
 * 태스크 that follow them (ADR-0018), and those left following one already
 * in the 휴지통. Its 노트 only leave it. `tooMany` when either is past what `remove` takes on.
 */
export const contents = ownerQuery({
  args: { projectId: v.id("projects") },
  handler: async (ctx, args) => {
    const project = await findOwned(ctx, "projects", args.projectId);
    if (project === null) {
      return null;
    }
    const { live, followers, stranded, notes, tooMany } = await holdings(ctx, project._id);
    return {
      tasks: live.length,
      followers: followers.length,
      stranded: stranded.length,
      notes: notes.filter(isLive).length,
      tooMany,
    };
  },
});

/** Where a deleted 프로젝트's 태스크 go. */
const placementValidator = v.union(
  v.object({ to: v.literal("project"), projectId: v.id("projects") }),
  v.object({ to: v.literal("none") }),
  v.object({ to: v.literal("trash") }),
);
export type Placement = Infer<typeof placementValidator>;

/**
 * Delete a 프로젝트. While it holds 태스크 outside the 휴지통 it goes only
 * with a `placement` for them (ADR-0022): in another 프로젝트, numbered anew
 * in their old order, in none, or in the 휴지통 with the 하위 태스크 that
 * follow them. Those already in the 휴지통 lose the 프로젝트 and their 번호,
 * and the 하위 태스크 still following them join them there.
 *
 * Its 노트 always stay (zk-note#147): they go along with 태스크 put in another
 * 프로젝트, and are else in none.
 */
export const remove = ownerMutation({
  args: { projectId: v.id("projects"), placement: v.optional(placementValidator) },
  handler: async (ctx, { projectId, placement }) => {
    const project = await getOwned(ctx, "projects", projectId);
    const { live, trashed, followers, stranded, notes, tooMany } = await holdings(ctx, project._id);
    if (tooMany) {
      throw new Error(`At most ${PROJECT_TASK_LIMIT} tasks and ${PROJECT_NOTE_LIMIT} notes can be placed at once`);
    }
    if (live.length > 0 && placement === undefined) {
      throw new Error("The project still has tasks");
    }
    if (placement?.to === "project" && placement.projectId === project._id) {
      throw new Error("Tasks cannot move to the project being deleted");
    }

    const updatedAt = Date.now();
    const none = { projectId: undefined, number: undefined, updatedAt };
    if (placement?.to === "project") {
      const { number: first, ...target } = await takeNumber(ctx, placement.projectId, live.length);
      for (const [i, task] of live.entries()) {
        await ctx.db.patch(task._id, { ...target, number: first + i, updatedAt });
      }
      for (const note of notes) {
        await ctx.db.patch(note._id, target);
      }
    } else {
      for (const task of live) {
        await ctx.db.patch(task._id, none);
      }
      for (const note of notes) {
        await ctx.db.patch(note._id, { projectId: undefined });
      }
    }
    for (const task of trashed) {
      await ctx.db.patch(task._id, none);
    }
    const going = placement?.to === "trash" ? [...live, ...followers, ...stranded] : stranded;
    for (const task of going) {
      await trashTask(ctx, task);
    }
    await dropFavorite(ctx, project._id);
    await ctx.db.delete(project._id);
  },
});

/**
 * Every 태스크 a 프로젝트 holds, in 번호 order, the live 하위 태스크
 * following them, and its 노트. When `tooMany`, the lists are cut short.
 */
async function holdings(ctx: Reader, projectId: Id<"projects">) {
  const all = await ctx.db
    .query("tasks")
    .withIndex("by_number", (q) => q.eq("projectId", projectId))
    .take(PROJECT_TASK_LIMIT + 1);
  const live = all.filter(isLive);
  const trashed = all.filter((task) => !isLive(task));
  const below = await followersOf(ctx, live);
  const belowTrashed = await followersOf(ctx, trashed);
  const notes = await ctx.db
    .query("notes")
    .withIndex("by_project_and_updated", (q) => q.eq("projectId", projectId))
    .take(PROJECT_NOTE_LIMIT + 1);
  return {
    live,
    trashed,
    followers: below.filter(isLive),
    stranded: belowTrashed.filter(isLive),
    notes,
    tooMany: all.length + below.length + belowTrashed.length > PROJECT_TASK_LIMIT || notes.length > PROJECT_NOTE_LIMIT,
  };
}

const isLive = ({ deletedAt }: Doc<"tasks"> | Doc<"notes">) => deletedAt === undefined;

/**
 * The 하위 태스크 that follow these into their 프로젝트, at any depth
 * (ADR-0018). Ones in the 휴지통 are among them: what is below still follows.
 */
async function followersOf(ctx: Reader, tasks: Doc<"tasks">[]): Promise<Doc<"tasks">[]> {
  const found = new Map<Id<"tasks">, Doc<"tasks">>();
  let above = tasks;
  while (above.length > 0 && found.size <= PROJECT_TASK_LIMIT) {
    const children = await Promise.all(
      above.map((task) =>
        ctx.db
          .query("tasks")
          .withIndex("by_parent", (q) => q.eq("parentId", task._id))
          .take(PROJECT_TASK_LIMIT + 1),
      ),
    );
    above = children.flat().filter((child) => child.projectId === undefined && !found.has(child._id));
    for (const child of above) {
      found.set(child._id, child);
    }
  }
  return [...found.values()];
}

/** Whether an open 태스크 waits on a 선행 작업 neither closed nor in the 휴지통 (ADR-0018). */
async function isBlocked(ctx: Reader, task: Doc<"tasks">): Promise<boolean> {
  if (isClosed(task.status)) {
    return false;
  }
  const blockers = await Promise.all((task.blockedBy ?? []).map((id) => findOwned(ctx, "tasks", id)));
  return blockers.some((blocker) => blocker !== null && blocker.deletedAt === undefined && !isClosed(blocker.status));
}

async function freeName(ctx: Reader, raw: string): Promise<string> {
  const name = raw.trim();
  if (name === "") {
    throw new Error("Project name is empty");
  }
  const taken = await ctx.db
    .query("projects")
    .withIndex("by_name", (q) => q.eq("userId", ctx.owner._id).eq("name", name))
    .first();
  if (taken !== null) {
    throw new Error(`A project named ${name} already exists`);
  }
  return name;
}
