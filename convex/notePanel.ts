// convex/notePanel.ts
//
// What the 노트 screen's right panel shows beside the editor (issue #45): the
// 노트's 태스크 and its outline, read in one subscription so collapsing the
// panel stops all of it.

import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import { findOwned, ownerQuery } from "./owner";
import { LIST_LIMIT } from "./limits";
import { parseDoc, type DocNode } from "./noteDoc";

export interface Heading {
  level: 2 | 3;
  text: string;
  /** Its place among the body's h2 and h3, empty ones included: how the editor finds it. */
  index: number;
}

/** The body's h2 and h3, in order. Headings with no text are left out but keep their place. */
export function docOutline(doc: DocNode): Heading[] {
  const headings: Heading[] = [];
  let index = 0;
  const walk = (node: DocNode) => {
    const level = node.type === "heading" ? node.attrs?.level : undefined;
    if (level === 2 || level === 3) {
      const text = inlineText(node).trim();
      if (text !== "") headings.push({ level, text, index });
      index += 1;
      return;
    }
    for (const child of node.content ?? []) walk(child);
  };
  walk(doc);
  return headings;
}

function inlineText(node: DocNode): string {
  if (node.type === "text") return node.text ?? "";
  if (node.type === "wikiLink") return String(node.attrs?.target ?? "");
  return (node.content ?? []).map(inlineText).join("");
}

/** The 태스크 ids the body's checkboxes carry, in document order. */
export function docTaskIds(doc: DocNode): string[] {
  const ids = new Set<string>();
  const walk = (node: DocNode) => {
    const taskId = node.type === "taskItem" ? node.attrs?.taskId : undefined;
    if (typeof taskId === "string" && taskId !== "") ids.add(taskId);
    for (const child of node.content ?? []) walk(child);
  };
  walk(doc);
  return [...ids];
}

/**
 * The 노트's 태스크 in the order their checkboxes stand in the body, then
 * any whose checkbox is not in it, oldest first; and the body's outline.
 * `null` when the id is not one of the 소유자's 노트: the panel sits outside
 * the 노트 screen's error handling, so it is answered rather than thrown.
 */
export const get = ownerQuery({
  args: { noteId: v.string() },
  handler: async (ctx, args) => {
    const note = await findOwned(ctx, "notes", args.noteId);
    if (note === null) return null;

    const body = await ctx.db
      .query("noteBodies")
      .withIndex("by_note", (q) => q.eq("noteId", note._id))
      .unique();
    const doc = body === null ? null : parseDoc(body.doc);

    // `by_linked_note` is not keyed by 소유자, so each 태스크 is checked too (ADR-0002).
    const tasks = (
      await ctx.db
        .query("tasks")
        .withIndex("by_linked_note", (q) => q.eq("linkedNoteId", note._id))
        .take(LIST_LIMIT)
    ).filter((task) => task.userId === ctx.owner._id);
    const place = new Map((doc === null ? [] : docTaskIds(doc)).map((id, i) => [id, i]));
    const rank = (task: Doc<"tasks">) => place.get(task._id) ?? Number.MAX_SAFE_INTEGER;
    tasks.sort((a, b) => rank(a) - rank(b) || a.sortOrder - b.sortOrder);

    return {
      tasks: tasks.map((task) => ({ _id: task._id, title: task.title, status: task.status })),
      outline: doc === null ? [] : docOutline(doc),
    };
  },
});
