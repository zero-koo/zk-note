// convex/noteVersions.ts
//
// The 지난 기록 of a 노트 (ADR-0052): how it was at some times of the last 30
// days, and putting one of those back. keptVersions.ts says which are kept.

import { v } from "convex/values";
import type { BodyAuthor } from "./keptVersions.ts";
import { NOTE_VERSION_LIMIT } from "./limits.ts";
import type { DocNode } from "./noteDoc.ts";
import { bodyOf, renamed, saveOver } from "./notes.ts";
import { findOwned, getOwned, ownerMutation, ownerQuery } from "./owner.ts";

/** Newest first, without their bodies. */
export const list = ownerQuery({
  args: { noteId: v.id("notes") },
  handler: async (ctx, args) => {
    const note = await getOwned(ctx, "notes", args.noteId);
    const versions = await ctx.db
      .query("noteVersions")
      .withIndex("by_note", (q) => q.eq("noteId", note._id))
      .order("desc")
      .take(NOTE_VERSION_LIMIT);
    return versions.map(({ _id, savedAt, length, by }) => ({ _id, savedAt, length, by }));
  },
});

/** The document of one, or `null` once it is gone: a list on screen may still have it. */
export const get = ownerQuery({
  args: { versionId: v.id("noteVersions") },
  handler: async (ctx, { versionId }): Promise<{ doc: string } | null> => {
    const version = await findOwned(ctx, "noteVersions", versionId);
    const body = version && (await ctx.db.get(version.bodyId));
    return body && { doc: body.doc };
  },
});

/**
 * Put one back, as a save of its own on whatever the 노트 has now, which goes
 * into the 지난 기록. An edit another device made on that is refused when it
 * arrives, and goes into a 충돌 사본 like any late one (ADR-0014).
 *
 * The 태그 renamed since are renamed in it too, as in a late save (ADR-0038).
 */
export const restore = ownerMutation({
  args: { versionId: v.id("noteVersions") },
  handler: async (ctx, { versionId }): Promise<{ status: "restored" | "same" }> => {
    const version = await getOwned(ctx, "noteVersions", versionId);
    const note = await getOwned(ctx, "notes", version.noteId);
    if (note.deletedAt !== undefined) {
      throw new Error("Note is in the trash");
    }
    const kept = await ctx.db.get(version.bodyId);
    if (kept === null) {
      throw new Error("Version has no body");
    }
    const body = await bodyOf(ctx, note._id);
    const retags = (body.retags ?? []).filter(({ made }) => made > version.version);
    const doc = JSON.stringify(await withoutNewTasks(ctx, renamed(kept.doc, retags)));
    if (doc === body.doc) {
      return { status: "same" };
    }
    const by: BodyAuthor = { kind: "restored", savedAt: version.savedAt };
    const saved = await saveOver(ctx, note, { baseVersion: body.version, doc, saveKey: `restore-${version._id}`, by });
    if (saved.status !== "saved") {
      throw new Error("The note changed while it was being restored");
    }
    return { status: "restored" };
  },
});

/**
 * `doc` with nothing the app would make a new 태스크 of: a checkbox that says
 * something, but whose 태스크 is gone, or was yet to be made when this was
 * saved. That one was made right after, and would be made again. Such a
 * checkbox becomes a 체크박스 (ADR-0032), which keeps what it says.
 */
async function withoutNewTasks(ctx: Parameters<typeof findOwned>[0], doc: DocNode): Promise<DocNode> {
  const hasTask = async ({ attrs }: DocNode) =>
    typeof attrs?.taskId === "string" && (await findOwned(ctx, "tasks", attrs.taskId)) !== null;
  const put = async (node: DocNode): Promise<DocNode[]> => {
    if (node.content === undefined) {
      return [node];
    }
    const content: DocNode[] = [];
    for (const child of node.content) {
      content.push(...(await put(child)));
    }
    if (node.type === "taskItem" && content[0]?.content?.length && !(await hasTask(node))) {
      return [{ type: "listItem", attrs: { checked: node.attrs?.checked === true }, content }];
    }
    return node.type === "taskList" ? listsOf(node, content) : [{ ...node, content }];
  };
  const [made] = await put(doc);
  return made;
}

/** `items` of what was the 태스크 list `node`, in as many lists as their kinds take. */
function listsOf(node: DocNode, items: DocNode[]): DocNode[] {
  const lists: (DocNode & { content: DocNode[] })[] = [];
  for (const item of items) {
    const type = item.type === "listItem" ? "bulletList" : "taskList";
    const last = lists.at(-1);
    if (last?.type === type) {
      last.content.push(item);
    } else {
      lists.push(type === node.type ? { ...node, content: [item] } : { type, content: [item] });
    }
  }
  return lists;
}
