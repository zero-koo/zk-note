// convex/agentTools.ts
//
// The tools an agent calls through the MCP route (`mcp.ts`, ADR-0020). Each
// is an `agentQuery`/`agentMutation`, so it runs as the API 토큰's 소유자 with
// the token's name as `author`, and each composes the same helpers the app's
// functions call (`tasks.ts`, `projects.ts`, `taskEvents.ts`): an agent follows the app's
// rules because it runs the app's code.
//
// What changes is the vocabulary at the edge. An agent names a 태스크 by id
// or as `프로젝트#번호`, a 프로젝트 by name, and reads and writes a detail as
// plain text; what plain text cannot carry it can add to but not overwrite
// (ADR-0021). The args objects are exported so `mcp.ts` can describe each
// tool from the validators that check it.

import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { agentMutation, agentQuery, findOwned, getOwned, type Reader } from "./owner";
import { LIST_LIMIT } from "./limits";
import { docAttachmentIds, docText, parseDetail, plainCheck, type DocNode } from "./noteDoc";
import { appendCriteria, changeCriteria } from "./criteria";
import { dropCriterion, editCriterion } from "./criterion";
import { projectColorValidator } from "./projectColors";
import { createProject, renameProject, setProjectArchived, setProjectColor } from "./projects";
import { comment, timeline } from "./taskEvents";
import {
  blockOn,
  createTask,
  linkValidator,
  putInProject,
  readDetail,
  setStatus,
  taskView,
  trashTask,
  unblock,
  updateTask,
} from "./tasks";
import { closedReasonValidator, isClosed, STATUSES, statusValidator, taskKindValidator, type Status } from "./taskStatus";

const DEFAULT_FIND_LIMIT = 50;

/** Lets `mcp.ts` refuse a revoked or unknown token before it reads a request. */
export const whoami = agentQuery({
  args: {},
  handler: async (ctx) => ({ name: ctx.author, scopes: ctx.scopes }),
});

export const createTaskArgs = {
  title: v.string(),
  status: v.optional(statusValidator),
  detail: v.optional(v.string()),
  dueDate: v.optional(v.string()),
  tags: v.optional(v.array(v.string())),
  project: v.optional(v.string()),
  kind: v.optional(taskKindValidator),
  parent: v.optional(v.string()),
  blockedBy: v.optional(v.array(v.string())),
  links: v.optional(v.array(linkValidator)),
  criteria: v.optional(v.array(v.string())),
};

export const create_task = agentMutation({
  args: createTaskArgs,
  handler: async (ctx, args) => {
    const taskId = await createTask(ctx, {
      title: args.title,
      status: args.status,
      detail: args.detail === undefined ? undefined : textToDetail(args.detail),
      dueDate: args.dueDate === undefined ? undefined : checkDate(args.dueDate),
      tags: args.tags,
      projectId: args.project === undefined ? undefined : (await projectNamed(ctx, args.project))._id,
      kind: args.kind,
      parentId: args.parent === undefined ? undefined : (await taskAt(ctx, args.parent))._id,
    });
    for (const ref of args.blockedBy ?? []) {
      await blockOn(ctx, await getOwned(ctx, "tasks", taskId), (await taskAt(ctx, ref))._id);
    }
    if (args.links !== undefined) await updateTask(ctx, await getOwned(ctx, "tasks", taskId), { links: args.links });
    const { criteria } = args;
    if (criteria !== undefined) await changeCriteria(ctx, taskId, (list) => appendCriteria(list, criteria));
    return await describer(ctx).withCriteria(await getOwned(ctx, "tasks", taskId));
  },
});

export const findTasksArgs = {
  query: v.optional(v.string()),
  status: v.optional(v.union(statusValidator, v.array(statusValidator))),
  project: v.optional(v.string()),
  kind: v.optional(taskKindValidator),
  includeClosed: v.optional(v.boolean()),
  limit: v.optional(v.number()),
};

/**
 * The 소유자's 태스크 outside the 휴지통: by relevance when there is a query,
 * by 번호 (newest first) within a 프로젝트, else newest first.
 */
export const find_tasks = agentQuery({
  args: findTasksArgs,
  handler: async (ctx, args) => {
    const statuses: readonly Status[] =
      args.status === undefined
        ? STATUSES.filter((status) => args.includeClosed === true || !isClosed(status))
        : [args.status].flat();
    const project = args.project === undefined ? undefined : await projectNamed(ctx, args.project);
    const query = args.query?.trim() ?? "";
    const limit = Math.min(Math.max(Math.floor(args.limit ?? DEFAULT_FIND_LIMIT), 1), LIST_LIMIT);

    let candidates: Doc<"tasks">[];
    if (query !== "") {
      candidates = await ctx.db
        .query("tasks")
        .withSearchIndex("search_title", (q) =>
          q.search("title", query).eq("userId", ctx.owner._id).eq("deletedAt", undefined),
        )
        .take(LIST_LIMIT);
    } else if (project !== undefined) {
      candidates = await ctx.db
        .query("tasks")
        .withIndex("by_number", (q) => q.eq("projectId", project._id))
        .order("desc")
        .take(LIST_LIMIT);
    } else {
      const byStatus = await Promise.all(
        statuses.map((status) =>
          ctx.db
            .query("tasks")
            .withIndex("by_status", (q) => q.eq("userId", ctx.owner._id).eq("deletedAt", undefined).eq("status", status))
            .take(LIST_LIMIT),
        ),
      );
      candidates = byStatus.flat().sort((a, b) => b._creationTime - a._creationTime);
    }

    const found = candidates
      .filter(
        (task) =>
          task.userId === ctx.owner._id &&
          task.deletedAt === undefined &&
          statuses.includes(task.status) &&
          (project === undefined || task.projectId === project._id) &&
          (args.kind === undefined || task.kind === args.kind),
      )
      .slice(0, limit);
    const describe = describer(ctx);
    return { tasks: await Promise.all(found.map(describe.summary)) };
  },
});

export const getTaskArgs = { task: v.string() };

export const get_task = agentQuery({
  args: getTaskArgs,
  handler: async (ctx, args) => {
    const task = await taskAt(ctx, args.task);
    const describe = describer(ctx);
    const view = await taskView(ctx, task);
    const blockers = await Promise.all(view.blockers.map(describe.link));
    return {
      ...(await describe.withCriteria(task)),
      detail: task.detail === undefined ? null : detailToText(task.detail),
      attachments: await shownAttachments(ctx, task.detail ?? ""),
      closedReason: task.closedReason ?? null,
      duplicateOf: view.duplicateOf && (await describe.link(view.duplicateOf)),
      parent: view.parent && (await describe.link(view.parent)),
      children: await Promise.all(view.children.map(describe.link)),
      blockers,
      blocked: blockers.some((blocker) => !blocker.closed && !blocker.deleted),
      links: task.links ?? [],
      createdBy: task.createdBy ?? null,
      deleted: task.deletedAt !== undefined,
      createdAt: iso(task._creationTime),
      updatedAt: iso(task.updatedAt),
      closedAt: task.closedAt === undefined ? null : iso(task.closedAt),
      timeline: (await timeline(ctx, task)).map((event) =>
        event.kind === "comment"
          ? { kind: event.kind, id: event._id, author: event.author ?? null, at: iso(event._creationTime), body: event.body }
          : {
              kind: event.kind,
              author: event.author ?? null,
              at: iso(event._creationTime),
              from: event.from,
              to: event.to,
              closedReason: event.closedReason ?? null,
            },
      ),
    };
  },
});

export const updateTaskArgs = {
  task: v.string(),
  title: v.optional(v.string()),
  status: v.optional(statusValidator),
  closedReason: v.optional(closedReasonValidator),
  duplicateOf: v.optional(v.string()),
  detail: v.optional(v.string()),
  appendDetail: v.optional(v.string()),
  dueDate: v.optional(v.union(v.string(), v.null())),
  tags: v.optional(v.array(v.string())),
  project: v.optional(v.union(v.string(), v.null())),
  kind: v.optional(v.union(taskKindValidator, v.null())),
  parent: v.optional(v.union(v.string(), v.null())),
  addBlockers: v.optional(v.array(v.string())),
  removeBlockers: v.optional(v.array(v.string())),
  links: v.optional(v.array(linkValidator)),
  addCriteria: v.optional(v.array(v.string())),
  updateCriteria: v.optional(
    v.array(v.object({ id: v.string(), text: v.optional(v.string()), done: v.optional(v.boolean()) })),
  ),
  removeCriteria: v.optional(v.array(v.string())),
};

/** One mutation, so a refused change leaves the 태스크 as it was. Status goes last, after what it may depend on. */
export const update_task = agentMutation({
  args: updateTaskArgs,
  handler: async (ctx, args) => {
    const before = await taskAt(ctx, args.task);
    const taskId = before._id;
    const current = () => getOwned(ctx, "tasks", taskId);

    const fields = {
      title: args.title,
      detail: newDetail(before.detail ?? "", args),
      dueDate: typeof args.dueDate === "string" ? checkDate(args.dueDate) : args.dueDate,
      tags: args.tags,
      kind: args.kind,
      parentId: typeof args.parent === "string" ? (await taskAt(ctx, args.parent))._id : args.parent,
      links: args.links,
    };
    if (Object.values(fields).some((value) => value !== undefined)) await updateTask(ctx, await current(), fields);

    if (args.project !== undefined) {
      const projectId = args.project === null ? null : (await projectNamed(ctx, args.project))._id;
      await putInProject(ctx, await current(), projectId);
    }
    for (const ref of args.removeBlockers ?? []) await unblock(ctx, await current(), (await taskAt(ctx, ref))._id);
    for (const ref of args.addBlockers ?? []) await blockOn(ctx, await current(), (await taskAt(ctx, ref))._id);

    const { addCriteria = [], updateCriteria = [], removeCriteria = [] } = args;
    if (addCriteria.length + updateCriteria.length + removeCriteria.length > 0) {
      await changeCriteria(ctx, taskId, (list) => {
        const edited = updateCriteria.reduce((items, { id, ...patch }) => editCriterion(items, id, patch), [...list]);
        return appendCriteria(removeCriteria.reduce(dropCriterion, edited), addCriteria);
      });
    }

    if (args.status !== undefined || args.closedReason !== undefined || args.duplicateOf !== undefined) {
      const task = await current();
      await setStatus(ctx, task, {
        status: args.status ?? task.status,
        closedReason: args.closedReason,
        duplicateOf: args.duplicateOf === undefined ? undefined : (await taskAt(ctx, args.duplicateOf))._id,
      });
    }
    return await describer(ctx).withCriteria(await current());
  },
});

export const deleteTaskArgs = { task: v.string() };

export const delete_task = agentMutation({
  args: deleteTaskArgs,
  handler: async (ctx, args) => {
    const task = await taskAt(ctx, args.task);
    await trashTask(ctx, task);
    return { trashed: await describer(ctx).ref(task) };
  },
});

export const commentTaskArgs = { task: v.string(), body: v.string() };

export const comment_task = agentMutation({
  args: commentTaskArgs,
  handler: async (ctx, args) => ({ id: await comment(ctx, await taskAt(ctx, args.task), args.body) }),
});

export const listProjectsArgs = { includeArchived: v.optional(v.boolean()) };

export const list_projects = agentQuery({
  args: listProjectsArgs,
  handler: async (ctx, args) => ({
    projects: args.includeArchived
      ? (await allProjects(ctx)).map(projectView)
      : (await projectsOnOffer(ctx)).map(({ name, nextNumber, color }) => ({ name, nextNumber, color: color ?? null })),
  }),
});

export const createProjectArgs = { name: v.string(), color: v.optional(projectColorValidator) };

export const create_project = agentMutation({
  args: createProjectArgs,
  handler: async (ctx, args) => projectView(await getOwned(ctx, "projects", await createProject(ctx, args.name, args.color))),
});

export const updateProjectArgs = {
  project: v.string(),
  name: v.optional(v.string()),
  archived: v.optional(v.boolean()),
  color: v.optional(v.union(projectColorValidator, v.null())),
};

export const update_project = agentMutation({
  args: updateProjectArgs,
  handler: async (ctx, args) => {
    const project = await projectNamed(ctx, args.project);
    if (args.name !== undefined) await renameProject(ctx, project, args.name);
    if (args.archived !== undefined) await setProjectArchived(ctx, project, args.archived);
    if (args.color !== undefined) await setProjectColor(ctx, project, args.color);
    return projectView(await getOwned(ctx, "projects", project._id));
  },
});

const projectView = ({ name, nextNumber, color, archivedAt }: Doc<"projects">) => ({
  name,
  nextNumber,
  color: color ?? null,
  archived: archivedAt !== undefined,
});

/**
 * The 태스크 a reference names: its id, or `프로젝트#번호`. A 프로젝트 name
 * may hold a `#` of its own, so the 번호 is what follows the last one.
 */
export async function findTask(ctx: Reader, ref: string): Promise<Doc<"tasks"> | null> {
  const hash = ref.lastIndexOf("#");
  return hash < 0 ? await findOwned(ctx, "tasks", ref) : await numbered(ctx, ref.slice(0, hash), ref.slice(hash + 1));
}

async function taskAt(ctx: Reader, ref: string): Promise<Doc<"tasks">> {
  const task = await findTask(ctx, ref);
  if (task === null) throw new Error(`Task not found: ${ref}`);
  return task;
}

async function numbered(ctx: Reader, projectName: string, digits: string): Promise<Doc<"tasks"> | null> {
  if (!/^\d+$/.test(digits)) return null;
  const project = await projectByName(ctx, projectName);
  if (project === null) return null;
  const task = await ctx.db
    .query("tasks")
    .withIndex("by_number", (q) => q.eq("projectId", project._id).eq("number", Number(digits)))
    .first();
  return task && (await findOwned(ctx, "tasks", task._id));
}

async function projectByName(ctx: Reader, name: string): Promise<Doc<"projects"> | null> {
  return await ctx.db
    .query("projects")
    .withIndex("by_name", (q) => q.eq("userId", ctx.owner._id).eq("name", name.trim()))
    .first();
}

/** An unknown name is refused with the names there are, so the agent can correct itself. */
async function projectNamed(ctx: Reader, name: string): Promise<Doc<"projects">> {
  const project = await projectByName(ctx, name);
  if (project !== null) return project;
  const names = (await allProjects(ctx)).map((p) => (p.archivedAt === undefined ? p.name : `${p.name} (archived)`));
  throw new Error(`Unknown project: ${name}. Projects: ${names.length > 0 ? names.join(", ") : "(none)"}`);
}

/** A 보관 프로젝트 is left out, though its 태스크 are still found by its name (ADR-0022). */
async function projectsOnOffer(ctx: Reader): Promise<Doc<"projects">[]> {
  return (await allProjects(ctx)).filter((project) => project.archivedAt === undefined);
}

async function allProjects(ctx: Reader): Promise<Doc<"projects">[]> {
  return await ctx.db
    .query("projects")
    .withIndex("by_name", (q) => q.eq("userId", ctx.owner._id))
    .take(LIST_LIMIT);
}

/** How a 태스크 reads to an agent, each 프로젝트 name looked up once per call. */
export function describer(ctx: Reader) {
  const names = new Map<Id<"projects">, Promise<string | null>>();
  const projectName = (projectId: Id<"projects"> | undefined): Promise<string | null> => {
    if (projectId === undefined) return Promise.resolve(null);
    if (!names.has(projectId)) {
      names.set(
        projectId,
        findOwned(ctx, "projects", projectId).then((project) => project?.name ?? null),
      );
    }
    return names.get(projectId)!;
  };
  const ref = async (task: Doc<"tasks">): Promise<string> => {
    const name = await projectName(task.projectId);
    return name !== null && task.number !== undefined ? `${name}#${task.number}` : task._id;
  };
  const summary = async (task: Doc<"tasks">) => {
    const parent = task.parentId === undefined ? null : await findOwned(ctx, "tasks", task.parentId);
    return {
      ref: await ref(task),
      id: task._id,
      title: task.title,
      status: task.status,
      kind: task.kind ?? null,
      project: await projectName(task.projectId),
      number: task.number ?? null,
      dueDate: task.dueDate ?? null,
      tags: task.tags,
      parent: parent && (await ref(parent)),
    };
  };
  return {
    ref,
    summary,
    withCriteria: async (task: Doc<"tasks">) => ({ ...(await summary(task)), criteria: task.criteria ?? [] }),
    link: async (task: Doc<"tasks">) => ({
      ref: await ref(task),
      id: task._id,
      title: task.title,
      status: task.status,
      closed: isClosed(task.status),
      deleted: task.deletedAt !== undefined,
    }),
  };
}

/** Plain text as a stored detail (ADR-0014): one paragraph a line. */
export function textToDetail(text: string): string {
  return text === "" ? "" : JSON.stringify(textBlocks(text));
}

function textBlocks(text: string): DocNode[] {
  return text
    .split(/\r?\n/)
    .map((line) => (line === "" ? { type: "paragraph" } : { type: "paragraph", content: [{ type: "text", text: line }] }));
}

/**
 * A stored detail as plain text, a line a block so empty lines survive the
 * round trip. One still in markdown (ADR-0012) is already text.
 */
export function detailToText(detail: string): string {
  const blocks = detailBlocks(detail);
  if (blocks === null) return detail;
  return blocks.map((block) => docText({ type: "doc", content: [block] })).join("\n");
}

/** A stored detail's blocks, or `null` for one still in markdown (ADR-0012). */
function detailBlocks(detail: string): DocNode[] | null {
  try {
    return parseDetail(detail).content ?? [];
  } catch {
    return null;
  }
}

/** Node types that point at something the text an agent reads does not show. */
const NOT_TEXT: Record<string, string> = {
  attachment: "attachments",
  image: "images embedded by URL",
  taskItem: "subtask checkboxes",
};

/**
 * What a detail holds that an agent reading it cannot see, so could not know
 * it overwrites. An 첨부 no body shows any longer is purged with its file
 * (ADR-0019). Formatting is not counted: the words are there to read.
 */
function hiddenFromText(detail: DocNode): string[] {
  const found = new Set<string>();
  const walk = (node: DocNode) => {
    if (node.type in NOT_TEXT) found.add(NOT_TEXT[node.type]);
    if (plainCheck(node) !== null) found.add("plain checkboxes");
    if (node.marks?.some((mark) => mark.type === "link" && mark.attrs?.href !== node.text)) {
      found.add("links whose text is not their URL");
    }
    for (const child of node.content ?? []) walk(child);
  };
  walk(detail);
  return [...found];
}

/** The detail an update leaves, or `undefined` for no change (ADR-0021). */
function newDetail(old: string, args: { detail?: string; appendDetail?: string }): string | undefined {
  if (args.detail !== undefined && args.appendDetail !== undefined) {
    throw new Error("Give detail or appendDetail, not both");
  }
  if (args.detail !== undefined) {
    // One still in markdown reads as empty here: its text is all it holds.
    const hidden = hiddenFromText(readDetail(old));
    if (hidden.length > 0) {
      throw new Error(
        `This task's detail holds ${hidden.join(", ")}, which overwriting it would drop. ` +
          "Nothing was changed. Use appendDetail to add to it, or ask the owner to edit it in the app.",
      );
    }
    return textToDetail(args.detail);
  }
  return args.appendDetail ? appendText(old, args.appendDetail) : undefined;
}

/** A stored detail with plain text added below it, every block it holds kept as it is. */
function appendText(detail: string, text: string): string {
  const blocks = detailBlocks(detail);
  if (blocks === null) return `${detail}\n\n${text}`;
  return JSON.stringify([...blocks, ...textBlocks(text)]);
}

/** The 첨부 a detail shows, which its plain text leaves out. */
async function shownAttachments(ctx: Reader, detail: string) {
  const ids = docAttachmentIds(readDetail(detail));
  const attachments = await Promise.all(ids.map((id) => findOwned(ctx, "attachments", id)));
  return attachments.flatMap((attachment) =>
    attachment === null ? [] : [{ fileName: attachment.fileName, mimeType: attachment.mimeType, size: attachment.size }],
  );
}

function checkDate(date: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`Not a YYYY-MM-DD date: ${date}`);
  return date;
}

export const iso = (time: number): string => new Date(time).toISOString();
