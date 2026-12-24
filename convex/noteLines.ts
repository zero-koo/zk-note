// convex/noteLines.ts
//
// A 노트's body as the lines an agent names one by one (ADR-0030). A line is
// what a reader sees as one: a paragraph, a list item without what is nested
// under it, a table cell's paragraph, a 첨부. Lines are numbered from 1 in
// document order, so a number stands for one block of one body version.
//
// Pure functions only. An edit swaps the blocks of the lines it names and
// hands every other block on as it was parsed, attributes and marks included.

import { plainCheck, type DocNode } from "./noteDoc";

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

/** What takes a line's place. */
export type NewLine = { text: string } | { taskId: string };

export interface NewTable {
  header: string[];
  rows: string[][];
}

export type NewBlock = NewLine | { table: NewTable };

/** Past this a table is not read side by side on any screen. */
export const TABLE_COLUMNS_MAX = 20;
/** Rows a table takes at a time. It grows past this by more requests, up to what a body holds. */
export const TABLE_ROWS_MAX = 100;
/** A cell holds a value or a sentence; longer text belongs in a paragraph. */
export const CELL_TEXT_MAX = 1_000;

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
        const table = ++tables;
        node.content?.forEach((row, r) =>
          row.content?.forEach((cell, c) => {
            const place = {
              table,
              row: r + 1,
              column: c + 1,
              ...(cell.type === "tableHeader" ? { header: true as const } : {}),
            };
            walk(cell.content ?? [], { ...at, inTable: { node, cell: place } });
          }),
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

const HOLDS_IMAGE = "holds an image, which replacing it would drop";
const holdsImage = (line: Line) => line.textNode.content?.some((inline) => inline.type === "image") === true;

/** Why a line cannot be replaced so, or `null` when it can. */
export function replaceProblem(line: Line, to: NewLine): string | null {
  if (line.kind === "attachment" || line.kind === "divider" || line.kind === "other") {
    return "holds no text of its own: only the app can change it";
  }
  if (taskIdOf(line.node) !== null)
    return "is a task's checkbox: change the task itself with update_task, or the line in the app";
  if (holdsImage(line)) return HOLDS_IMAGE;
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

/** Why a line cannot be one of those a table takes the place of, or `null` when it can. */
export function intoTableProblem(doc: DocNode, line: Line): string | null {
  if (line.kind !== "paragraph" || !doc.content?.includes(line.node)) {
    return "is not a paragraph on its own, outside lists, quotes and tables";
  }
  return holdsImage(line) ? HOLDS_IMAGE : null;
}

/** `doc` with a table where the paragraphs in `replaced` stood, one after the other. */
export function replaceWithTable(doc: DocNode, replaced: DocNode[], table: NewTable): DocNode {
  const [first, ...rest] = replaced;
  const gone = new Set(rest);
  const blocks = (doc.content ?? []).filter((block) => !gone.has(block));
  return { ...doc, content: blocks.map((block) => (block === first ? tableNode(table) : block)) };
}

/** Why `table` cannot be made, or `null` when it can. */
export function tableProblem({ header, rows }: NewTable): string | null {
  if (header.length === 0) return "the header is empty";
  if (header.length > TABLE_COLUMNS_MAX) return `the header has ${header.length} cells, more than ${TABLE_COLUMNS_MAX}`;
  if (header.some(isTooLong)) return `a header cell is longer than ${CELL_TEXT_MAX} characters`;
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
  if (rows.length > TABLE_ROWS_MAX) return `${rows.length} rows are more than the ${TABLE_ROWS_MAX} a table takes at a time`;
  for (const [i, row] of rows.entries()) {
    if (row.length !== columns) return `rows[${i}] has ${row.length} cells and the table ${columns} columns`;
    if (row.some(isTooLong)) return `rows[${i}] has a cell longer than ${CELL_TEXT_MAX} characters`;
  }
  return null;
}

/** `doc` with rows at the end of `table`, which is one of its nodes. */
export function addRows(doc: DocNode, table: DocNode, rows: string[][]): DocNode {
  const last = table.content?.at(-1)?.content ?? [];
  // As the app adds a row: a column of headers goes on, a row of them does not.
  const types = last.every(({ type }) => type === "tableHeader") ? last.map(() => "tableCell") : last.map(({ type }) => type);
  const longer = { ...table, content: [...(table.content ?? []), ...rows.map((row) => rowNode(row, types))] };
  const rebuild = (node: DocNode): DocNode => {
    if (node === table) return longer;
    return node.content === undefined ? node : { ...node, content: node.content.map(rebuild) };
  };
  return rebuild(doc);
}

/** A table as the app makes one with 「표」 (`insertTable`): a row of headers, no width or alignment of its own. */
const tableNode = ({ header, rows }: NewTable): DocNode => ({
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
    attrs: { colspan: 1, rowspan: 1, colwidth: null, align: null },
    content: [withText({ type: "paragraph" }, cell)],
  })),
});

/** `doc` with lines and tables added at its end, before the empty line the editor keeps there. */
export function appendLines(doc: DocNode, lines: NewBlock[]): DocNode {
  const blocks = [...(doc.content ?? [])];
  const last = blocks[blocks.length - 1];
  const isEmptyLine = last?.type === "paragraph" && (last.content ?? []).length === 0;
  const tail = isEmptyLine ? [blocks.pop()!] : [];
  const edits = new Map<DocNode, NewLine>();
  const drafts = lines.map((line): DocNode => {
    if ("table" in line) return tableNode(line.table);
    const draft: DocNode = { type: "paragraph" };
    edits.set(draft, line);
    return draft;
  });
  const added = replaceLines({ type: "doc", content: drafts }, edits);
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
