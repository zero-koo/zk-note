/**
 * A 노트 holds its 태스크 checkboxes as references (ADR-0014): a checkbox
 * with an id is stored as that id and its place, and the 태스크's title,
 * done-ness and detail live on the 태스크 only. `stripTasks` makes a
 * document into that stored form; `fillTasks` puts the 태스크 back in,
 * for whatever reads a stored document without an editor (export).
 *
 * A 태스크's detail (`tasks.detail`) is stored the same way: the JSON of
 * its blocks, a checkbox under it a reference too.
 */

import { type DocNode, parseDetail } from "../../../convex/noteDoc.ts";

/** Attributes the editor sets while it works and never stores. */
const WORKING_ATTRS = ["waits", "filled"];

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
      for (const key of WORKING_ATTRS) {
        delete out.attrs[key];
      }
    }
    if (node.content) {
      out.content = node.content.map(strip);
    }
    return out;
  };
  return strip(node);
}

/** `node`, as it was stored, for an editor to open: its checkboxes with no 태스크 wait. */
export function withWaiting(node: DocNode): DocNode {
  const attrs = node.type === "taskItem" && !node.attrs?.taskId ? { ...node.attrs, waits: true } : node.attrs;
  return { ...node, ...(attrs && { attrs }), ...(node.content && { content: node.content.map(withWaiting) }) };
}

/** A checkbox no open editor has shown its 태스크 on yet. */
const isUnfilled = (node: DocNode) => node.type === "taskItem" && node.attrs?.filled !== true;

/** A 태스크 as `fillTasks` shows it. `detail` is `tasks.detail` as stored. */
export interface TaskContent {
  title: string;
  done: boolean;
  detail?: string;
}

/**
 * `doc` with every referenced 태스크 shown: its title on the checkbox's
 * line, its done-ness on the box, its detail under it, filled the same way.
 * A reference to a 태스크 `tasks` does not have stays an empty checkbox. A
 * 태스크 inside its own detail is not opened again. A checkbox an open editor
 * already filled keeps what it shows, which may be an edit not sent yet.
 *
 * A 태스크 whose detail was never set shows what is under its checkbox, the
 * only copy of it (`stripTasks`).
 */
export function fillTasks(doc: DocNode, tasks: ReadonlyMap<string, TaskContent>): DocNode {
  const fill = (node: DocNode, open: ReadonlySet<string>): DocNode => {
    const taskId = node.type === "taskItem" ? node.attrs?.taskId : undefined;
    const inside = typeof taskId === "string" ? new Set(open).add(taskId) : open;
    const task = typeof taskId === "string" && !open.has(taskId) ? tasks.get(taskId) : undefined;
    if (task && isUnfilled(node)) {
      const detail = task.detail === undefined ? node.content?.slice(1) : parseDetail(task.detail).content;
      return {
        type: "taskItem",
        attrs: { ...node.attrs, checked: task.done },
        content: [
          { type: "paragraph", ...(task.title ? { content: [{ type: "text", text: task.title }] } : {}) },
          ...(detail ?? []).map((block) => fill(block, inside)),
        ],
      };
    }
    return node.content ? { ...node, content: node.content.map((child) => fill(child, inside)) } : node;
  };
  return fill(doc, new Set());
}

/** The 태스크 ids of the checkboxes in `doc` that do not show their 태스크 yet, without repeats. */
export function unfilledTaskIds(doc: DocNode): string[] {
  const ids = new Set<string>();
  const walk = (node: DocNode) => {
    const taskId = isUnfilled(node) ? node.attrs?.taskId : undefined;
    if (typeof taskId === "string") {
      ids.add(taskId);
    }
    node.content?.forEach(walk);
  };
  walk(doc);
  return [...ids];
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
      if (!views.has(taskId)) {
        views.set(taskId, node);
      }
      return;
    }
    node.content?.forEach(collect);
  };
  collect(shown);
  const put = (node: DocNode): DocNode => {
    const taskId = node.type === "taskItem" ? node.attrs?.taskId : undefined;
    const view = typeof taskId === "string" ? views.get(taskId) : undefined;
    if (view) {
      return view;
    }
    return node.content ? { ...node, content: node.content.map(put) } : node;
  };
  return put(doc);
}
