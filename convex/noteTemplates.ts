// convex/noteTemplates.ts
//
// 템플릿 (ADR-0046): shapes a 노트 can start in. One is no 노트, so no list,
// search or 태스크 list has it. The app puts one in an empty 노트 itself. A
// new 데일리 노트 is started here, in the transaction that makes it: two
// devices opening a day at once would else each put it in, 태스크 and all.

import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel.js";
import { TEMPLATE_LIMIT } from "./limits.ts";
import { type DocNode, EMPTY_DOC, knowingTones, parseDoc } from "./noteDoc.ts";
import { checkbox } from "./noteLines.ts";
import { bodyOf, writeBody } from "./notes.ts";
import { getOwned, type OwnerMutationCtx, ownerMutation, ownerQuery, type Reader } from "./owner.ts";
import { createTask, updateTask } from "./tasks.ts";
import { untouchedSince } from "./taskTree.ts";
import { asTemplate, templateProblem, withDay } from "./templateDoc.ts";

/** All of them, oldest first, with their bodies: the app puts one in with no connection too. */
export const list = ownerQuery({ args: {}, handler: async (ctx) => await templatesOf(ctx) });

export const create = ownerMutation({
  args: { name: v.string() },
  handler: async (ctx, { name }): Promise<Id<"noteTemplates">> => {
    if ((await templatesOf(ctx)).length >= TEMPLATE_LIMIT) {
      throw new Error(`At most ${TEMPLATE_LIMIT} templates can be kept`);
    }
    return await ctx.db.insert("noteTemplates", { userId: ctx.owner._id, name: checkName(name), doc: EMPTY_DOC });
  },
});

export const rename = ownerMutation({
  args: { templateId: v.id("noteTemplates"), name: v.string() },
  handler: async (ctx, { templateId, name }) => {
    const template = await getOwned(ctx, "noteTemplates", templateId);
    await ctx.db.patch(template._id, { name: checkName(name) });
  },
});

/** The last save stands. */
export const save = ownerMutation({
  args: { templateId: v.id("noteTemplates"), doc: v.string() },
  handler: async (ctx, { templateId, doc: sent }) => {
    const template = await getOwned(ctx, "noteTemplates", templateId);
    const doc = asTemplate(parseDoc(sent));
    const problem = templateProblem(doc);
    if (problem !== null) {
      throw new Error(`Not a template: ${problem}`);
    }
    await ctx.db.patch(template._id, { doc: JSON.stringify(doc) });
  },
});

export const remove = ownerMutation({
  args: { templateId: v.id("noteTemplates") },
  handler: async (ctx, { templateId }) => {
    const template = await getOwned(ctx, "noteTemplates", templateId);
    await ctx.db.delete(template._id);
  },
});

/** Have new 데일리 노트 start from this one, or (`null`) empty. */
export const setForDaily = ownerMutation({
  args: { templateId: v.union(v.id("noteTemplates"), v.null()) },
  handler: async (ctx, { templateId }) => {
    const chosen = templateId && (await getOwned(ctx, "noteTemplates", templateId));
    for (const { _id, isForDaily } of await templatesOf(ctx)) {
      const isChosen = _id === chosen?._id;
      if (isChosen !== (isForDaily === true)) {
        await ctx.db.patch(_id, { isForDaily: isChosen || undefined });
      }
    }
  },
});

/**
 * Write the 템플릿 for 데일리 노트, if there is one, in one just made. Each of
 * its checkboxes that says something becomes a 태스크.
 */
export async function startFromTemplate(ctx: OwnerMutationCtx, noteId: Id<"notes">, date: string): Promise<void> {
  const template = (await templatesOf(ctx)).find(({ isForDaily }) => isForDaily);
  if (template === undefined) {
    return;
  }
  const doc = withDay(parseDoc(template.doc), date);
  const madeAt = untouchedSince(Date.now());
  const content = await withTasks(ctx, doc.content ?? [], { linkedNoteId: noteId, madeAt });
  const body = await bodyOf(ctx, noteId);
  await writeBody(ctx, noteId, body, { doc: JSON.stringify({ ...doc, content }), saveKey: "template", by: undefined });
  await ctx.db.patch(body._id, { templateAt: madeAt });
}

async function templatesOf(ctx: Reader): Promise<Doc<"noteTemplates">[]> {
  return await ctx.db
    .query("noteTemplates")
    .withIndex("by_user", (q) => q.eq("userId", ctx.owner._id))
    .take(TEMPLATE_LIMIT);
}

function checkName(raw: string): string {
  const name = raw.trim();
  if (name === "") {
    throw new Error("A template needs a name");
  }
  return name;
}

/** `blocks` as they are stored, each checkbox a reference to a 태스크 made for it, under that of the one it is in. */
async function withTasks(
  ctx: OwnerMutationCtx,
  blocks: DocNode[],
  { linkedNoteId, madeAt }: { linkedNoteId: Id<"notes">; madeAt: number },
  parentId?: Id<"tasks">,
): Promise<DocNode[]> {
  const made: DocNode[] = [];
  for (const block of blocks) {
    const { type, attrs, content } = block;
    const [line, ...under] = content ?? [];
    const title = type === "taskItem" ? titleOf(line) : "";
    if (title === "") {
      made.push(content ? { ...block, content: await withTasks(ctx, content, { linkedNoteId, madeAt }, parentId) } : block);
      continue;
    }
    const status = attrs?.checked === true ? "done" : "todo";
    const taskId = await createTask(ctx, { title, status, linkedNoteId, parentId });
    // Empty lines at its end are no part of a 상세 (`detailCodec`).
    while (under.at(-1)?.type === "paragraph" && !under.at(-1)?.content?.length) {
      under.pop();
    }
    const detail = knowingTones(await withTasks(ctx, under, { linkedNoteId, madeAt }, taskId));
    if (detail.length > 0) {
      await updateTask(ctx, await getOwned(ctx, "tasks", taskId), { detail: JSON.stringify(detail) });
    }
    await ctx.db.patch(taskId, { updatedAt: madeAt });
    made.push(checkbox(taskId));
  }
  return made;
}

/** As the app reads a 태스크's title off a checkbox's line (`task-sync.ts`). */
const titleOf = (line: DocNode | undefined): string =>
  (line?.content ?? [])
    .map(({ type, text, attrs }) => (type === "wikiLink" ? `[[${String(attrs?.target)}]]` : (text ?? "")))
    .join("")
    .trim();
