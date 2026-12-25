/**
 * The first lines of a 노트, for a look at it without opening it (zk-note#42).
 * An 첨부 is left out, which would be fetched for a glance, and so are empty
 * lines and the checkboxes of 태스크 that are gone.
 */

import type { DocNode } from "../../../convex/noteDoc.ts";
import { fillTasks, type TaskContent } from "./task-refs.ts";

const PREVIEW_LINES = 8;

const LINES = new Set(["paragraph", "heading", "codeBlock"]);
const ITEMS = new Set(["listItem", "taskItem"]);
const ATTACHMENTS = new Set(["attachment", "image"]);

/**
 * Null when there is nothing to show.
 *
 * @param doc  A body as it is stored, all of it known to this app.
 */
export function previewDoc(doc: DocNode, tasks: ReadonlyMap<string, TaskContent>): DocNode | null {
  let left = PREVIEW_LINES;

  const cut = (node: DocNode): DocNode[] => {
    if (left <= 0) {
      return [];
    }
    if (LINES.has(node.type)) {
      if (!node.content?.length) {
        return [];
      }
      left -= 1;
      return [node];
    }
    if (ITEMS.has(node.type)) {
      const taskId = node.attrs?.taskId;
      if (typeof taskId === "string" && !tasks.has(taskId)) {
        return [];
      }
      // An item starts with its own line, empty or not.
      const [own, ...under] = node.content ?? [];
      const attrs = taskId ? { ...node.attrs, filled: true } : node.attrs;
      if (!own) {
        return [];
      }
      left -= 1;
      return [{ ...node, ...(attrs && { attrs }), content: [own, ...under.flatMap(cut)] }];
    }
    // A table's row goes whole: without some of its cells it would be another table.
    if (node.type === "tableRow" || !node.content) {
      left -= 1;
      return [node];
    }
    const content = node.content.flatMap(cut);
    return content.length > 0 ? [{ ...node, content }] : [];
  };

  return cut(withoutAttachments(fillTasks(doc, tasks)))[0] ?? null;
}

/** What held nothing else gets an empty line in its place, as a table's cell has to have one. */
function withoutAttachments(node: DocNode): DocNode {
  if (!node.content) {
    return node;
  }
  const content = node.content.filter(({ type }) => !ATTACHMENTS.has(type)).map(withoutAttachments);
  const isEmptied = content.length === 0 && node.content.length > 0 && !LINES.has(node.type);
  return { ...node, content: isEmptied ? [{ type: "paragraph" }] : content };
}
