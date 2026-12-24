// convex/noteLines.ts
//
// A 노트's body as the lines an agent names one by one (ADR-0030). A line is
// what a reader sees as one: a paragraph, a list item without what is nested
// under it, a table cell's paragraph, a 첨부. Lines are numbered from 1 in
// document order, so a number stands for one block of one body version.
//
// Pure functions only. An edit swaps the blocks of the lines it names and
// hands every other block on as it was parsed, attributes and marks included.

import type { DocNode } from "./noteDoc";

export type LineKind =
  | "paragraph"
  | "heading"
  | "bullet"
  | "numbered"
  | "checkbox"
  | "code"
  | "attachment"
  | "divider"
  | "other";

export interface Line {
  kind: LineKind;
  /** The block itself: a list's item, or a block that stands on its own. */
  node: DocNode;
  /** The block that holds the line's own text. */
  textNode: DocNode;
  /** How many list items the line is nested in. */
  depth: number;
  inQuote: boolean;
  /** Where in a table it stands, from 1. */
  cell?: { row: number; column: number };
}

/** What takes a line's place. */
export type NewLine = { text: string } | { taskId: string };

const LIST_ITEMS: Record<string, LineKind> = { bulletList: "bullet", orderedList: "numbered", taskList: "checkbox" };
const BLOCKS: Record<string, LineKind> = {
  paragraph: "paragraph",
  heading: "heading",
  codeBlock: "code",
  attachment: "attachment",
  horizontalRule: "divider",
};
/** Blocks that hold lines and are none themselves. */
const CONTAINERS = new Set(["blockquote", "table", "tableRow", "tableCell", "tableHeader"]);

/** The 태스크 a checkbox refers to. One without is not a 태스크 yet (ADR-0012). */
export function taskIdOf(node: DocNode): string | null {
  const id = node.type === "taskItem" ? node.attrs?.taskId : undefined;
  return typeof id === "string" && id !== "" ? id : null;
}

/** What is under an item's first line. Under a 태스크's checkbox that is the 태스크's detail, not the 노트's. */
const nested = (item: DocNode): DocNode[] => (taskIdOf(item) === null ? (item.content ?? []).slice(1) : []);

export function docLines(doc: DocNode): Line[] {
  const lines: Line[] = [];
  const walk = (blocks: DocNode[], at: Pick<Line, "depth" | "inQuote" | "cell">) => {
    for (const node of blocks) {
      const itemKind = LIST_ITEMS[node.type];
      if (itemKind !== undefined) {
        for (const item of node.content ?? []) {
          lines.push({ kind: itemKind, node: item, textNode: item.content?.[0] ?? item, ...at });
          walk(nested(item), { ...at, depth: at.depth + 1 });
        }
      } else if (node.type === "table") {
        node.content?.forEach((row, r) =>
          row.content?.forEach((cell, c) => walk(cell.content ?? [], { ...at, cell: { row: r + 1, column: c + 1 } })),
        );
      } else if (CONTAINERS.has(node.type)) {
        walk(node.content ?? [], { ...at, inQuote: at.inQuote || node.type === "blockquote" });
      } else {
        lines.push({ kind: BLOCKS[node.type] ?? "other", node, textNode: node, ...at });
      }
    }
  };
  walk(doc.content ?? [], { depth: 0, inQuote: false });
  return lines;
}

/** Why a line cannot be replaced so, or `null` when it can. */
export function replaceProblem(line: Line, to: NewLine): string | null {
  if (line.kind === "attachment" || line.kind === "divider" || line.kind === "other") {
    return "holds no text of its own: only the app can change it";
  }
  if (taskIdOf(line.node) !== null) return "is a task's checkbox: change the task itself with update_task, or the line in the app";
  if (line.textNode.content?.some((inline) => inline.type === "image")) {
    return "holds an image, which replacing it would drop";
  }
  const isItem = line.node !== line.textNode;
  if ("taskId" in to && isItem && nested(line.node).length > 0) {
    return "has lines nested under it, which a task's checkbox cannot hold";
  }
  return null;
}

/** `doc` with each line in `edits` replaced, keyed by its `node`. Consecutive new checkboxes share one list. */
export function replaceLines(doc: DocNode, edits: ReadonlyMap<DocNode, NewLine>): DocNode {
  const rebuild = (blocks: DocNode[]): DocNode[] => {
    const out: DocNode[] = [];
    const made = new Set<DocNode>();
    const addCheckbox = (taskId: string) => {
      const last = out[out.length - 1];
      if (last !== undefined && made.has(last)) last.content!.push(checkbox(taskId));
      else {
        const list: DocNode = { type: "taskList", content: [checkbox(taskId)] };
        made.add(list);
        out.push(list);
      }
    };
    const rebuildItem = (item: DocNode): DocNode => {
      const edit = edits.get(item);
      const [line, ...under] = item.content ?? [];
      if (edit !== undefined && "taskId" in edit) return checkbox(edit.taskId);
      if (taskIdOf(item) !== null || line === undefined) return item;
      return { ...item, content: [edit === undefined ? line : withText(line, edit.text), ...rebuild(under)] };
    };
    /** A list whose items become checkboxes is split around them, its numbers going on where they stood. */
    const addList = (list: DocNode) => {
      let kept: DocNode[] = [];
      const start = typeof list.attrs?.start === "number" ? list.attrs.start : 1;
      const close = (end: number) => {
        if (kept.length === 0) return;
        const from = end - kept.length;
        out.push(
          list.type === "orderedList" && from > 0
            ? { ...list, attrs: { ...list.attrs, start: start + from }, content: kept }
            : { ...list, content: kept },
        );
        kept = [];
      };
      const items = list.content ?? [];
      items.forEach((item, i) => {
        const edit = edits.get(item);
        if (list.type === "taskList" || edit === undefined || !("taskId" in edit)) return void kept.push(rebuildItem(item));
        close(i);
        addCheckbox(edit.taskId);
      });
      close(items.length);
    };

    for (const block of blocks) {
      const edit = edits.get(block);
      if (block.type in LIST_ITEMS) addList(block);
      else if (CONTAINERS.has(block.type)) out.push({ ...block, content: rebuild(block.content ?? []) });
      else if (edit === undefined) out.push(block);
      else if ("taskId" in edit) addCheckbox(edit.taskId);
      else out.push(withText(block, edit.text));
    }
    return out;
  };
  return { ...doc, content: rebuild(doc.content ?? []) };
}

/** `doc` with lines added at its end, before the empty line the editor keeps there. */
export function appendLines(doc: DocNode, lines: NewLine[]): DocNode {
  const blocks = [...(doc.content ?? [])];
  const last = blocks[blocks.length - 1];
  const isEmptyLine = last?.type === "paragraph" && (last.content ?? []).length === 0;
  const tail = isEmptyLine ? [blocks.pop()!] : [];
  const drafts = lines.map((): DocNode => ({ type: "paragraph" }));
  const added = replaceLines({ type: "doc", content: drafts }, new Map(drafts.map((draft, i) => [draft, lines[i]])));
  return { ...doc, content: [...blocks, ...added.content!, ...tail] };
}

/** A 태스크's checkbox as the app stores one: its id and its place (`stripTasks`, ADR-0014). */
const checkbox = (taskId: string): DocNode => ({ type: "taskItem", attrs: { taskId }, content: [{ type: "paragraph" }] });

/** `block` holding plain `text`. Only code keeps its line breaks as characters. */
function withText(block: DocNode, text: string): DocNode {
  const parts = block.type === "codeBlock" ? [text] : text.split(/\r?\n/);
  const content = parts.flatMap((part, i): DocNode[] => [
    ...(i > 0 ? [{ type: "hardBreak" }] : []),
    ...(part === "" ? [] : [{ type: "text", text: part }]),
  ]);
  const { content: _old, ...rest } = block;
  return content.length > 0 ? { ...rest, content } : rest;
}
