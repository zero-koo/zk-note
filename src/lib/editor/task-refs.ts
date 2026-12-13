/**
 * A 노트 holds its 태스크 checkboxes as references (ADR-0014): a checkbox
 * with an id is stored as that id and its place, and the 태스크's title,
 * done-ness and detail live on the 태스크 only. `stripTasks` makes a
 * document into that stored form; `fillTasks` puts the 태스크 back in,
 * for whatever reads a stored document without an editor (export, #13).
 *
 * A 태스크's detail (`tasks.detail`) is stored the same way: the JSON of
 * its blocks, a checkbox under it a reference too.
 */

import type { DocNode } from "../../../convex/noteDoc";

/** Attributes the editor sets while it works and never stores. */
const WORKING_ATTRS = ["pendingKey", "filled"];

/**
 * `node` as it is stored: every checkbox with an id reduced to its id.
 *
 * With `keepUnfilled`, a checkbox that has not shown its 태스크 yet keeps
 * what it holds. What it holds may be a 노트's only copy of a detail its
 * 태스크 has yet to take (ADR-0012: a 태스크 whose detail was never set
 * takes the 노트's), and nothing has been sent to the 태스크 before it fills.
 */
export function stripTasks(node: DocNode, { keepUnfilled = false } = {}): DocNode {
  const strip = (node: DocNode): DocNode => {
    const unfilled = node.attrs?.filled === false;
    if (node.type === "taskItem" && node.attrs?.taskId && !(keepUnfilled && unfilled)) {
      return { type: "taskItem", attrs: { taskId: node.attrs.taskId }, content: [{ type: "paragraph" }] };
    }
    const out: DocNode = { ...node };
    if (node.attrs) {
      out.attrs = { ...node.attrs };
      for (const key of WORKING_ATTRS) delete out.attrs[key];
    }
    if (node.content) out.content = node.content.map(strip);
    return out;
  };
  return strip(node);
}

/** A 태스크 as `fillTasks` shows it. `detail` is `tasks.detail` as stored. */
export interface TaskContent {
  title: string;
  done: boolean;
  detail?: string;
}

/**
 * The blocks a stored detail holds, or null for a detail still in markdown
 * (written before ADR-0014, moved to JSON the first time an editor shows
 * it). The empty detail holds no blocks.
 */
export function parseDetail(detail: string): DocNode[] | null {
  if (detail === "") return [];
  let blocks: unknown;
  try {
    blocks = JSON.parse(detail);
  } catch {
    return null;
  }
  const isNode = (b: unknown) =>
    typeof b === "object" && b !== null && typeof (b as DocNode).type === "string";
  return Array.isArray(blocks) && blocks.every(isNode) ? (blocks as DocNode[]) : null;
}

/**
 * `doc` with every referenced 태스크 shown: its title on the checkbox's
 * line, its done-ness on the box, its detail under it, filled the same way.
 * A reference to a 태스크 `tasks` does not have stays an empty checkbox. A
 * 태스크 inside its own detail is not opened again.
 */
export function fillTasks(doc: DocNode, tasks: ReadonlyMap<string, TaskContent>): DocNode {
  const fill = (node: DocNode, open: ReadonlySet<string>): DocNode => {
    const taskId = node.type === "taskItem" ? node.attrs?.taskId : undefined;
    const task = typeof taskId === "string" ? tasks.get(taskId) : undefined;
    if (typeof taskId === "string" && task && !open.has(taskId)) {
      const inside = new Set(open).add(taskId);
      return {
        type: "taskItem",
        attrs: { ...node.attrs, checked: task.done },
        content: [
          { type: "paragraph", ...(task.title ? { content: [{ type: "text", text: task.title }] } : {}) },
          // A detail still in markdown needs an editor to read; it shows none here.
          ...(parseDetail(task.detail ?? "") ?? []).map((block) => fill(block, inside)),
        ],
      };
    }
    return node.content ? { ...node, content: node.content.map((child) => fill(child, open)) } : node;
  };
  return fill(doc, new Set());
}

/**
 * `doc`, a stored body, with each checkbox `shown` already shows a 태스크
 * for put back as `shown` has it. Taking a body saved elsewhere into an open
 * editor then changes only what that save changed.
 */
export function withShownTasks(doc: DocNode, shown: DocNode): DocNode {
  const views = new Map<string, DocNode>();
  const collect = (node: DocNode) => {
    const taskId = node.type === "taskItem" ? node.attrs?.taskId : undefined;
    if (typeof taskId === "string" && node.attrs?.filled === true) {
      if (!views.has(taskId)) views.set(taskId, node);
      return;
    }
    node.content?.forEach(collect);
  };
  collect(shown);
  const put = (node: DocNode): DocNode => {
    const taskId = node.type === "taskItem" ? node.attrs?.taskId : undefined;
    const view = typeof taskId === "string" ? views.get(taskId) : undefined;
    if (view) return view;
    return node.content ? { ...node, content: node.content.map(put) } : node;
  };
  return put(doc);
}
