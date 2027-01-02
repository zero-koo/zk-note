// convex/noteLines.ts
//
// A 노트's body as the lines an agent names one by one (ADR-0030). A line is
// what a reader sees as one: a paragraph, a list item without what is nested
// under it, a table cell's paragraph, a 첨부. Lines are numbered from 1 in
// document order, so a number stands for one block of one body version.
//
// Pure functions only. An edit swaps the blocks of the lines it names and
// hands every other block on as it was parsed, attributes and marks included.

import { cellAttrs, markdownToBlocks, markdownToInline, withInline } from "./markdownRead.ts";
import { looksSame, paragraphToMarkdown } from "./markdownWrite.ts";
import { type DocNode, type HolderNode, plainCheck } from "./noteDoc.ts";

export type LineKind =
  | "paragraph"
  | "heading"
  | "bullet"
  | "numbered"
  | "checkbox"
  | "plainCheckbox"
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
  /** `cell` counts from 1, the tables of the document in order. A merged cell counts once. */
  inTable?: { node: DocNode; cell: { table: number; row: number; column: number; header?: true } };
}

/**
 * What takes a line's place: a 태스크's checkbox, another line of the same
 * kind with the attributes it changes, or a block of its own.
 */
export type NewLine =
  { taskId: string } | { inline: DocNode[]; attrs?: { checked: boolean | null } | { level: unknown } } | { block: DocNode };

export interface NewTable {
  header: string[];
  rows: string[][];
}

/** What goes in at the end or the top: a checkbox, or blocks. */
export type NewBlock = { taskId: string } | { blocks: DocNode[] };

/** Past this a table is not read side by side on any screen. */
export const TABLE_COLUMNS_MAX = 20;
/** Rows a table takes at a time. It grows past this by more requests, up to what a body holds. */
export const TABLE_ROWS_MAX = 100;
/** A cell holds a value or a sentence; longer text belongs in a paragraph. */
export const CELL_TEXT_MAX = 1000;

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
  let tables = 0;
  const walk = (blocks: DocNode[], at: Pick<Line, "depth" | "inQuote" | "inTable">) => {
    for (const node of blocks) {
      const itemKind = LIST_ITEMS[node.type];
      if (itemKind !== undefined) {
        for (const item of node.content ?? []) {
          const kind = plainCheck(item) === null ? itemKind : "plainCheckbox";
          lines.push({ kind, node: item, textNode: item.content?.[0] ?? item, ...at });
          walk(nested(item), { ...at, depth: at.depth + 1 });
        }
      } else if (node.type === "table") {
        tables += 1;
        const table = tables;
        node.content?.forEach((row, r) => {
          row.content?.forEach((cell, c) => {
            const place = {
              table,
              row: r + 1,
              column: c + 1,
              ...(cell.type === "tableHeader" ? { header: true as const } : {}),
            };
            walk(cell.content ?? [], { ...at, inTable: { node, cell: place } });
          });
        });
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

const isItem = (line: Line) => line.node !== line.textNode;

/** A line's text in Markdown. Given back to `readLine`, it leaves the line as it is. Code is as it is stored. */
export function lineText(line: Line): string {
  const { kind, textNode } = line;
  if (kind === "code") {
    return (textNode.content ?? []).map(({ text }) => text ?? "").join("");
  }
  if ((textNode.content ?? []).length === 0) {
    return "";
  }
  return paragraphToMarkdown({ type: "paragraph", content: textNode.content }, (markdown) => {
    const read = readLine(line, markdown);
    return "inline" in read && read.attrs === undefined ? [withInline({ type: "paragraph" }, read.inline)] : [];
  });
}

/**
 * What an agent's Markdown makes of a line. A line stays the kind it is
 * unless the Markdown is a block of another: a paragraph becomes any block
 * of one line, a heading changes its level, a list item takes or loses a
 * tick. More lines than one are refused, so that numbers stay.
 */
export function readLine(line: Line, markdown: string): NewLine | { problem: string } {
  const { kind, inTable } = line;
  if (kind === "code") {
    return { inline: markdown === "" ? [] : [{ type: "text", text: markdown }] };
  }
  if (inTable !== undefined) {
    return { inline: markdownToInline(markdown) };
  }

  const blocks = markdownToBlocks(markdown);
  if (blocks.every(({ type }) => type === "paragraph")) {
    const breaks = [{ type: "hardBreak" }, { type: "hardBreak" }];
    return { inline: blocks.flatMap(({ content = [] }, i) => (i === 0 ? content : [...breaks, ...content])) };
  }
  const [block] = blocks;
  const isOne = blocks.length === 1 && docLines({ type: "doc", content: blocks }).length === 1;
  if (!isOne) {
    return { problem: "would become several lines: give each its own edit, or add them with append_note" };
  }
  if (kind === "heading") {
    if (block.type === "heading") {
      return { inline: block.content ?? [], attrs: { level: block.attrs?.level } };
    }
    return { inline: markdownToInline(markdown) };
  }
  if (!isItem(line)) {
    return { block };
  }
  const item = block.type === "bulletList" || block.type === "orderedList" ? block.content?.[0] : undefined;
  if (item === undefined || kind === "checkbox") {
    return { problem: "is a list item, which holds only text: put a \\ before a mark that is to be shown" };
  }
  return { inline: item.content?.[0].content ?? [], attrs: { checked: plainCheck(item) } };
}

/** Why a line cannot be replaced so, or `null` when it can. */
export function replaceProblem(line: Line, to: NewLine): string | null {
  if (line.kind === "attachment" || line.kind === "divider" || line.kind === "other") {
    return "holds no text of its own: only the app can change it";
  }
  if (taskIdOf(line.node) !== null) {
    return "is a task's checkbox: change the task itself with update_task, or the line in the app";
  }
  if ("taskId" in to && holdsImage(line)) {
    return HOLDS_IMAGE;
  }
  if (!("taskId" in to || isWhole(line))) {
    return "holds what Markdown cannot write, which replacing it would drop: only the app can change it";
  }
  if ("taskId" in to && isItem(line) && nested(line.node).length > 0) {
    return "has lines nested under it, which a task's checkbox cannot hold";
  }
  return null;
}

const HOLDS_IMAGE = "holds an image, which replacing it would drop";
const holdsImage = (line: Line) => line.textNode.content?.some((inline) => inline.type === "image") === true;

/** Whether a line's text shows all it holds, so an agent that changes it knows what it changes. */
function isWhole(line: Line): boolean {
  const read = readLine(line, lineText(line));
  const paragraph = (inline: DocNode[] = []) => [withInline({ type: "paragraph" }, inline)];
  return "inline" in read && looksSame(paragraph(read.inline), paragraph(line.textNode.content));
}

/** `doc` with each line in `edits` replaced, keyed by its `node`. Consecutive new checkboxes share one list. */
export function replaceLines(doc: DocNode, edits: ReadonlyMap<DocNode, NewLine>): DocNode {
  const rebuild = (blocks: DocNode[]): DocNode[] => {
    const out: DocNode[] = [];
    const made = new Set<DocNode>();
    /** Puts in a block made here, a list going on with one made just before it. */
    const add = (block: DocNode) => {
      const last = out.at(-1);
      if (isSameList(last, block) && made.has(last)) {
        last.content.push(...(block.content ?? []));
      } else {
        made.add(block);
        out.push(block);
      }
    };
    const addCheckbox = (taskId: string) => add({ type: "taskList", content: [checkbox(taskId)] });
    const rebuildItem = (item: DocNode): DocNode => {
      const edit = edits.get(item);
      const [line, ...under] = item.content ?? [];
      if (edit !== undefined && "taskId" in edit) {
        return checkbox(edit.taskId);
      }
      if (taskIdOf(item) !== null || line === undefined) {
        return item;
      }
      if (edit === undefined || !("inline" in edit)) {
        return { ...item, content: [line, ...rebuild(under)] };
      }
      const attrs = edit.attrs && { attrs: { ...item.attrs, ...edit.attrs } };
      return { ...item, ...attrs, content: [withInline(line, edit.inline), ...rebuild(under)] };
    };
    /** A list whose items become checkboxes is split around them, its numbers going on where they stood. */
    const addList = (list: DocNode) => {
      let kept: DocNode[] = [];
      const start = typeof list.attrs?.start === "number" ? list.attrs.start : 1;
      const close = (end: number) => {
        if (kept.length === 0) {
          return;
        }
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
        if (list.type === "taskList" || edit === undefined || !("taskId" in edit)) {
          kept.push(rebuildItem(item));
          return;
        }
        close(i);
        addCheckbox(edit.taskId);
      });
      close(items.length);
    };

    for (const block of blocks) {
      const edit = edits.get(block);
      if (block.type in LIST_ITEMS) {
        addList(block);
      } else if (CONTAINERS.has(block.type)) {
        out.push({ ...block, content: rebuild(block.content ?? []) });
      } else if (edit === undefined) {
        out.push(block);
      } else if ("taskId" in edit) {
        addCheckbox(edit.taskId);
      } else if ("block" in edit) {
        add(edit.block);
      } else {
        out.push(withInline(edit.attrs ? { ...block, attrs: { ...block.attrs, ...edit.attrs } } : block, edit.inline));
      }
    }
    return out;
  };
  return { ...doc, content: rebuild(doc.content ?? []) };
}

const isSameList = (a: DocNode | undefined, b: DocNode | undefined): a is HolderNode =>
  a?.content !== undefined && a.type === b?.type && a.type in LIST_ITEMS;

/** Why a line cannot be one of those a table takes the place of, or `null` when it can. */
export function intoTableProblem(doc: DocNode, line: Line): string | null {
  if (line.kind !== "paragraph" || !doc.content?.includes(line.node)) {
    return "is not a paragraph on its own, outside lists, quotes and tables";
  }
  return holdsImage(line) ? HOLDS_IMAGE : null;
}

/** `doc` with a table where the paragraphs in `replaced` stood, one after the other. */
export function replaceWithTable(doc: DocNode, replaced: DocNode[], table: DocNode): DocNode {
  const [first, ...rest] = replaced;
  const gone = new Set(rest);
  const blocks = (doc.content ?? []).filter((block) => !gone.has(block));
  return { ...doc, content: blocks.map((block) => (block === first ? table : block)) };
}

/** Why `table` cannot be made, or `null` when it can. */
export function tableProblem({ header, rows }: NewTable): string | null {
  if (header.length === 0) {
    return "the header is empty";
  }
  if (header.length > TABLE_COLUMNS_MAX) {
    return `the header has ${header.length} cells, more than ${TABLE_COLUMNS_MAX}`;
  }
  if (header.some(isTooLong)) {
    return `a header cell is longer than ${CELL_TEXT_MAX} characters`;
  }
  return rowsProblem(rows, header.length);
}

/** Why `rows` cannot go at the end of `table`, or `null` when they can. */
export function addRowsProblem(table: DocNode, rows: string[][]): string | null {
  const widths = (table.content ?? []).map((row) => row.content?.length ?? 0);
  const isMerged = table.content?.some((row) =>
    row.content?.some(({ attrs }) => (attrs?.colspan ?? 1) !== 1 || (attrs?.rowspan ?? 1) !== 1),
  );
  if (isMerged || widths.some((width) => width !== widths[0])) {
    return "the table has merged cells, so which column a cell belongs to is not clear: only the app can add to it";
  }
  return rowsProblem(rows, widths[0]);
}

const isTooLong = (cell: string) => cell.length > CELL_TEXT_MAX;

function rowsProblem(rows: string[][], columns: number): string | null {
  if (rows.length > TABLE_ROWS_MAX) {
    return `${rows.length} rows are more than the ${TABLE_ROWS_MAX} a table takes at a time`;
  }
  for (const [i, row] of rows.entries()) {
    if (row.length !== columns) {
      return `rows[${i}] has ${row.length} cells and the table ${columns} columns`;
    }
    if (row.some(isTooLong)) {
      return `rows[${i}] has a cell longer than ${CELL_TEXT_MAX} characters`;
    }
  }
  return null;
}

/** `rows` as they go at the end of `table`: a column of headers goes on, a row of them does not, as when the app adds one. */
export function rowsFor(table: DocNode, rows: string[][]): DocNode[] {
  const last = table.content?.at(-1)?.content ?? [];
  const types = last.every(({ type }) => type === "tableHeader") ? last.map(() => "tableCell") : last.map(({ type }) => type);
  return rows.map((row) => rowNode(row, types));
}

/** `doc` with rows at the end of `table`, which is one of its nodes. */
export function addRows(doc: DocNode, table: DocNode, rows: DocNode[]): DocNode {
  const longer = { ...table, content: [...(table.content ?? []), ...rows] };
  const rebuild = (node: DocNode): DocNode => {
    if (node === table) {
      return longer;
    }
    return node.content === undefined ? node : { ...node, content: node.content.map(rebuild) };
  };
  return rebuild(doc);
}

/** A table as the app makes one with 「표」 (`insertTable`): a row of headers, no width or alignment of its own. */
export const tableNode = ({ header, rows }: NewTable): DocNode => ({
  type: "table",
  content: [
    rowNode(
      header,
      header.map(() => "tableHeader"),
    ),
    ...rows.map((row) =>
      rowNode(
        row,
        row.map(() => "tableCell"),
      ),
    ),
  ],
});

const rowNode = (cells: string[], types: string[]): DocNode => ({
  type: "tableRow",
  content: cells.map((cell, i) => ({
    type: types[i],
    attrs: cellAttrs(null),
    content: [withInline({ type: "paragraph" }, markdownToInline(cell))],
  })),
});

/** `blocks` without the empty line the editor keeps at the end, and that line if it is there. */
export function withoutEmptyLine(blocks: DocNode[]): [blocks: DocNode[], emptyLine: DocNode[]] {
  const last = blocks.at(-1);
  const isEmptyLine = last?.type === "paragraph" && (last.content ?? []).length === 0;
  const end = isEmptyLine ? blocks.length - 1 : blocks.length;
  return [blocks.slice(0, end), blocks.slice(end)];
}

/** What `change` makes of `blocks`, with the empty line at their end still there. */
export function beforeEmptyLine(blocks: DocNode[], change: (blocks: DocNode[]) => DocNode[]): DocNode[] {
  const [rest, emptyLine] = withoutEmptyLine(blocks);
  return [...change(rest), ...emptyLine];
}

const blocksOf = (added: NewBlock): DocNode[] =>
  "blocks" in added ? added.blocks : [{ type: "taskList", content: [checkbox(added.taskId)] }];

/** `doc` with blocks added at its end, before the empty line the editor keeps there. */
export const appendBlocks = (doc: DocNode, added: NewBlock[]): DocNode => ({
  ...doc,
  content: beforeEmptyLine(doc.content ?? [], (blocks) => added.map(blocksOf).reduce(joinBlocks, blocks)),
});

/** `doc` with blocks added above all it has. A list among them does not take in the one the 노트 starts with. */
export const prependBlocks = (doc: DocNode, added: NewBlock[]): DocNode => ({
  ...doc,
  content: [...added.map(blocksOf).reduce(joinBlocks, []), ...(doc.content ?? [])],
});

/** Why a block cannot go after a line, or `null` when it can. */
export const insertProblem = (line: Line): string | null =>
  line.kind === "checkbox" ? "is a checkbox for a task, which holds no file: name another line" : null;

/** `doc` with `block` after a line, ahead of what is nested under it. An empty paragraph gives it its place, as in the app. */
export function insertAfter(doc: DocNode, line: Line, block: DocNode): DocNode {
  const isEmpty = line.kind === "paragraph" && !line.textNode.content?.length;
  const rebuild = (node: DocNode): DocNode =>
    node.content === undefined
      ? node
      : {
          ...node,
          content: node.content.flatMap((child) => {
            if (child !== line.textNode) {
              return [rebuild(child)];
            }
            return isEmpty ? [block] : [child, block];
          }),
        };
  return rebuild(doc);
}

/** `below` under `above`. A list goes on with a list of its kind, as one Markdown text of both would. */
export function joinBlocks(above: DocNode[], below: DocNode[]): DocNode[] {
  const last = above.at(-1);
  const [first, ...rest] = below;
  if (!isSameList(last, first)) {
    return [...above, ...below];
  }
  return [...above.slice(0, -1), { ...last, content: [...last.content, ...(first.content ?? [])] }, ...rest];
}

/** A 태스크's checkbox as the app stores one: its id and its place (`stripTasks`, ADR-0014). */
export const checkbox = (taskId: string): DocNode => ({
  type: "taskItem",
  attrs: { taskId },
  content: [{ type: "paragraph" }],
});
