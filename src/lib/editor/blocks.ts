/**
 * What the block menu and handle do to blocks (zk-note#44): find them, move,
 * turn into another kind, duplicate and delete them.
 *
 * What is acted on is a run of rows. A row is a block that stands by itself or
 * one item of a list, with all that is under it. The rows of a body, and those
 * under one item, are counted through its lists: a paragraph and the items of
 * the list after it are neighbors. A quote and a table are one row each.
 *
 * Each edit is a change to a transaction, which says where the rows are then.
 * Nothing here knows of 태스크 beyond their checkboxes (block-menu.ts).
 */

import {
  type Attrs,
  Fragment,
  type NodeType,
  type Node as ProseMirrorNode,
  type ResolvedPos,
  type Schema,
} from "@tiptap/pm/model";
import { type Selection, TextSelection, type Transaction } from "@tiptap/pm/state";
import { canJoin } from "@tiptap/pm/transform";
import { known } from "../known.ts";
import { BLOCK_KINDS, type BlockKind } from "./kinds.ts";
import { MoveStep } from "./move-step.ts";
import { ReshapeStep } from "./reshape-step.ts";
import { taskIds } from "./task-sync.ts";

export interface Row {
  pos: number;
  node: ProseMirrorNode;
}

export interface BlockRange {
  from: number;
  to: number;
}

const LISTS: ReadonlySet<string> = new Set(["bulletList", "orderedList", "taskList"]);
export const isList = (node: ProseMirrorNode): boolean => LISTS.has(node.type.name);
export const isItem = (node: ProseMirrorNode) => node.type.name === "listItem" || node.type.name === "taskItem";
export const isPlainCheckbox = (node: ProseMirrorNode): boolean =>
  node.type.name === "listItem" && typeof node.attrs.checked === "boolean";
export const isTask = (node: ProseMirrorNode): boolean => node.type.name === "taskItem";
const endOf = ({ pos, node }: Row) => pos + node.nodeSize;
export const lastOf = (rows: readonly Row[]): Row => known(rows.at(-1), "the last row");
export const rangeOf = (rows: readonly Row[]): BlockRange => ({ from: rows[0].pos, to: endOf(lastOf(rows)) });

/** The rows of a body (`pos` null), or those under the line of an item. */
export function rowsIn(holder: ProseMirrorNode, pos: number | null): Row[] {
  const rows: Row[] = [];
  holder.forEach((child, offset, index) => {
    if (pos !== null && index === 0) {
      return;
    }
    const at = (pos === null ? 0 : pos + 1) + offset;
    if (isList(child)) {
      child.forEach((node, inner) => {
        rows.push({ pos: at + 1 + inner, node });
      });
    } else {
      rows.push({ pos: at, node: child });
    }
  });
  return rows;
}

/** The innermost rows that hold all from `from` to `to`. */
export function rowsBetween(doc: ProseMirrorNode, from: number, to: number): Row[] {
  let rows = rowsIn(doc, null);
  while (true) {
    const first = rows.findIndex((row) => endOf(row) > from);
    if (first === -1) {
      return rows.slice(-1);
    }
    const last = Math.max(first, rows.filter((row) => row.pos < to).length - 1);
    const { pos, node } = rows[first];
    const isUnderLine =
      first === last &&
      isItem(node) &&
      from > pos + known(node.firstChild, "an item's line").nodeSize &&
      to < endOf(rows[first]);
    if (!isUnderLine) {
      return rows.slice(first, last + 1);
    }
    rows = rowsIn(node, pos);
  }
}

/** The row whose own line `$pos` is in, in a quote and a table's cell too. */
export function rowOfLine($pos: ResolvedPos): Row {
  const holder = $pos.node(-1);
  return isItem(holder) && $pos.index(-1) === 0
    ? { pos: $pos.before(-1), node: holder }
    : { pos: $pos.before(), node: $pos.parent };
}

/** The items of a list that what is picked goes over, or else the row its first line is, in a quote and a table's cell too. */
export function rowsOfLines({ $from, $to }: Selection): Row[] {
  const range = $from.blockRange($to);
  if (!(range && isList(range.parent))) {
    return [rowOfLine($from)];
  }
  const rows: Row[] = [];
  $from.doc.nodesBetween(range.start, range.end, (node, pos) => {
    if (pos < range.start) {
      return true;
    }
    rows.push({ pos, node });
    return false;
  });
  return rows;
}

/** The item that a row is under, or null for one of the body's own. */
export function holderOf(doc: ProseMirrorNode, row: Row): Row | null {
  const $pos = doc.resolve(row.pos);
  const depth = isList($pos.parent) ? $pos.depth - 1 : $pos.depth;
  return depth === 0 ? null : { pos: $pos.before(depth), node: $pos.node(depth) };
}

/** The empty last line, which the editor puts back when something goes under it. */
export const isTrailingLine = (doc: ProseMirrorNode, row: Row) =>
  endOf(row) === doc.content.size && row.node.type.name === "paragraph" && row.node.content.size === 0;

/** Where something goes to be right before a row: in the middle of its list, or beside the list. */
export function gapBefore(doc: ProseMirrorNode, row: Row): number {
  const $pos = doc.resolve(row.pos);
  return isList($pos.parent) && $pos.index() === 0 ? row.pos - 1 : row.pos;
}

export function gapAfter(doc: ProseMirrorNode, row: Row): number {
  if (isTrailingLine(doc, row)) {
    return gapBefore(doc, row);
  }
  return outerEnd(doc, row);
}

/**
 * Where the rows go to be one up or down, or null at the end of the body. Past
 * the first or last under an item, they go before or after that item.
 */
export function gapNext(doc: ProseMirrorNode, rows: readonly Row[], direction: "up" | "down"): number | null {
  const holder = holderOf(doc, rows[0]);
  const all = holder ? rowsIn(holder.node, holder.pos) : rowsIn(doc, null);
  const first = all.findIndex(({ pos }) => pos === rows[0].pos);
  const next = direction === "up" ? all[first - 1] : all[first + rows.length];
  const past = next ?? holder;
  if (!past || (next && direction === "down" && isTrailingLine(doc, next))) {
    return null;
  }
  return direction === "up" ? gapBefore(doc, past) : gapAfter(doc, past);
}

/** Whether moving the rows to `gap` changes anything, and leaves no 태스크 inside its own 상세. */
export function canMove(doc: ProseMirrorNode, rows: readonly Row[], gap: number): boolean {
  if (gap >= gapBefore(doc, rows[0]) && gap <= outerEnd(doc, lastOf(rows))) {
    return false;
  }
  const ids = new Set(rows.flatMap(({ node }) => taskIdsIn(node)));
  const $gap = doc.resolve(gap);
  for (let { depth } = $gap; depth > 0; depth--) {
    if (isTask($gap.node(depth)) && ids.has($gap.node(depth).attrs.taskId)) {
      return false;
    }
  }
  return true;
}

function outerEnd(doc: ProseMirrorNode, row: Row): number {
  const $end = doc.resolve(endOf(row));
  return isList($end.parent) && $end.index() === $end.parent.childCount ? $end.pos + 1 : $end.pos;
}

function taskIdsIn(node: ProseMirrorNode): string[] {
  const own = isTask(node) && node.attrs.taskId ? [node.attrs.taskId as string] : [];
  return [...own, ...taskIds(node)];
}

/** Joins the lists of one type that meet at each of `edges`, which go from last to first. */
export function joinLists(tr: Transaction, edges: readonly number[]): void {
  for (const edge of edges) {
    if (edge < 0 || edge > tr.doc.content.size) {
      continue;
    }
    const { nodeBefore, nodeAfter } = tr.doc.resolve(edge);
    // Only list to list: `canJoin` also allows an empty paragraph, which `join` then refuses.
    if (nodeBefore && isList(nodeBefore) && nodeBefore.type === nodeAfter?.type && canJoin(tr.doc, edge)) {
      tr.join(edge);
    }
  }
}

/** The attributes of the part of a list from `index` on, which goes on counting. */
const attrsFrom = (list: ProseMirrorNode, index: number): Attrs =>
  list.type.name === "orderedList" ? { ...list.attrs, start: list.attrs.start + index } : list.attrs;

/** Splits the list that `at` is in the middle of. Returns the place between the two parts, or `at` when it is in none. */
function openAt(tr: Transaction, at: number, attrs?: Attrs): number {
  const $at = tr.doc.resolve(at);
  const list = $at.parent;
  if (!isList(list)) {
    return at;
  }
  tr.split(at, 1, [{ type: list.type, attrs: attrs ?? attrsFrom(list, $at.index()) }]);
  return at + 1;
}

/** Joins the blocks just put from `from` to `to` with the lists around them, and says where their rows are. */
function settle(tr: Transaction, from: number, to: number): BlockRange {
  const first = known(tr.doc.resolve(from).nodeAfter, "the first block put");
  const { nodeBefore: last, nodeAfter: below } = tr.doc.resolve(to);
  const steps = tr.steps.length;
  // The list that was there keeps its numbers.
  if (last && last.type === below?.type && below.type.name === "orderedList") {
    tr.setNodeMarkup(to - last.nodeSize, undefined, below.attrs);
  }
  joinLists(tr, [to, from]);
  const joined = tr.mapping.slice(steps);
  return { from: joined.map(from + (isList(first) ? 1 : 0)), to: joined.map(to - (last && isList(last) ? 1 : 0)) };
}

/** Moves the rows to `gap`. Each stays what it is: an item among other blocks is in a list of its own. */
export function moveRows(tr: Transaction, rows: readonly Row[], gap: number): BlockRange | null {
  if (!canMove(tr.doc, rows, gap)) {
    return null;
  }
  const [first, last] = [rows[0], lastOf(rows)];
  let from = gapBefore(tr.doc, first);
  let end = outerEnd(tr.doc, last);
  let to = gap;

  // Each split puts two tokens in, before all that comes after it.
  const $end = tr.doc.resolve(end);
  if (isList($end.parent)) {
    // A list that loses its first items still begins with the number it did.
    openAt(tr, end, $end.start() >= first.pos ? $end.parent.attrs : undefined);
    if (to > end) {
      to += 2;
    }
    end += 1;
  }
  const $from = tr.doc.resolve(from);
  if (isList($from.parent)) {
    openAt(tr, from, $from.parent.type.name === "orderedList" ? { ...$from.parent.attrs, start: 1 } : undefined);
    if (to > from) {
      to += 2;
    }
    end += 2;
    from += 1;
  }
  if (isList(tr.doc.resolve(to).parent)) {
    openAt(tr, to);
    if (from > to) {
      from += 2;
      end += 2;
    }
    to += 1;
  }

  const step = new MoveStep(from, end, to);
  tr.step(step);
  const steps = tr.steps.length;
  joinLists(tr, [step.invert().to]);
  const landed = tr.mapping.slice(steps).map(step.landed);
  return settle(tr, landed, landed + end - from);
}

/** Puts blocks in at `gap`. */
export function insertAt(tr: Transaction, gap: number, blocks: readonly ProseMirrorNode[]): BlockRange {
  const at = openAt(tr, gap);
  const content = Fragment.from(blocks);
  tr.insert(at, content);
  return settle(tr, at, at + content.size);
}

/** Takes the rows out. A list left empty goes too. The cursor ends where they were. */
export function deleteRows(tr: Transaction, rows: readonly Row[]): void {
  const { doc } = tr;
  const { from } = rangeOf(rows);
  if (gapBefore(doc, rows[0]) === 0 && outerEnd(doc, lastOf(rows)) === doc.content.size) {
    tr.replaceWith(0, doc.content.size, doc.type.schema.nodes.paragraph.create());
  } else {
    const steps = tr.steps.length;
    for (const piece of piecesOf(doc, rows).reverse()) {
      tr.delete(piece.from, piece.to);
    }
    const hole = tr.mapping.slice(steps).map(gapBefore(doc, rows[0]));
    joinLists(tr, [hole + 1, hole]);
  }
  tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(tr.mapping.map(from), tr.doc.content.size)), -1));
}

/** The rows by the list they are in. A list all of whose items are among them is there whole. */
function piecesOf(doc: ProseMirrorNode, rows: readonly Row[]): (BlockRange & { blocks: ProseMirrorNode })[] {
  const pieces: (BlockRange & { blocks: ProseMirrorNode })[] = [];
  for (let at = 0; at < rows.length; ) {
    const row = rows[at];
    const $row = doc.resolve(row.pos);
    const list = $row.parent;
    if (!isList(list)) {
      pieces.push({ from: row.pos, to: endOf(row), blocks: row.node });
      at += 1;
      continue;
    }
    const count = Math.min(rows.length - at, list.childCount - $row.index());
    const items = rows.slice(at, at + count);
    const { from, to } = rangeOf(items);
    pieces.push(
      count === list.childCount
        ? { from: from - 1, to: to + 1, blocks: list }
        : { from, to, blocks: list.type.create(null, Fragment.from(items.map(({ node }) => node))) },
    );
    at += count;
  }
  return pieces;
}

/** The rows as blocks of their own, to be put elsewhere. */
export const blocksOf = (doc: ProseMirrorNode, rows: readonly Row[]): ProseMirrorNode[] =>
  piecesOf(doc, rows).map(({ blocks }) => blocks);

/**
 * Puts a copy of the rows right after them. A checkbox in it has no 태스크
 * yet, is not ticked, and comes without the 하위 태스크 under it.
 */
export const duplicateRows = (tr: Transaction, rows: readonly Row[]): BlockRange =>
  insertAt(tr, gapAfter(tr.doc, lastOf(rows)), blocksOf(tr.doc, rows).map(copyOf));

function copyOf(node: ProseMirrorNode): ProseMirrorNode {
  if (!isTask(node)) {
    return node.copy(Fragment.from(node.children.map(copyOf)));
  }
  return node.type.create(null, node.children.flatMap(withoutTasks));
}

function withoutTasks(node: ProseMirrorNode): ProseMirrorNode[] {
  if (node.type.name === "taskList") {
    return [];
  }
  if (node.childCount === 0 || node.isTextblock) {
    return [node];
  }
  const kept = node.children.flatMap(withoutTasks);
  return kept.length === 0 ? [] : [node.copy(Fragment.from(kept))];
}

/** Where the text of a block's first line begins. */
export function lineStart(doc: ProseMirrorNode, pos: number): number {
  let at = pos;
  for (let node = doc.nodeAt(at); node && !node.isTextblock && !node.isLeaf; node = doc.nodeAt(at)) {
    at += 1;
  }
  return at + 1;
}

/** Puts the cursor in the first line of the block at `pos`: `offset` into it, or at its end when that is not in it. */
export function putCursor(tr: Transaction, pos: number, offset = -1): void {
  const start = lineStart(tr.doc, pos);
  const line = tr.doc.nodeAt(start - 1);
  const size = line?.isTextblock ? line.content.size : 0;
  const at = Math.min(start + (offset >= 0 && offset <= size ? offset : size), tr.doc.content.size);
  tr.setSelection(TextSelection.near(tr.doc.resolve(at), -1));
}

// ─── Kinds ───────────────────────────────────────────────────────────────

/** What a row would be called as a kind: a heading by its level, an item by its list. */
function kindName(doc: ProseMirrorNode, { pos, node }: Row): string {
  if (node.type.name === "heading") {
    return `heading${node.attrs.level}`;
  }
  return node.type.name === "listItem" ? doc.resolve(pos).parent.type.name : node.type.name;
}

/** What a row is, or null for what is turned into nothing else. */
function kindOf(doc: ProseMirrorNode, row: Row): BlockKind | null {
  const { node } = row;
  if (isTask(node)) {
    return "task";
  }
  if (isPlainCheckbox(node)) {
    return "plainCheckbox";
  }
  if (node.type.name === "paragraph" && node.childCount > 0 && node.children.every(({ type }) => type.name === "image")) {
    return null;
  }
  const name = kindName(doc, row);
  return BLOCK_KINDS.find((kind) => kind === name) ?? null;
}

/** The kind all the rows are, or null. */
export function sharedKind(doc: ProseMirrorNode, rows: readonly Row[]): BlockKind | null {
  const kinds = new Set(rows.map((row) => kindOf(doc, row)));
  return kinds.size === 1 ? [...kinds][0] : null;
}

/** A line and what is under it, for a block of another kind to be made of, or a block that stays as it is. */
type Part = { line: Fragment; checked: boolean | null; under: readonly ProseMirrorNode[] } | { kept: ProseMirrorNode };

function partsOf(doc: ProseMirrorNode, row: Row, kind: BlockKind): Part[] {
  const { node } = row;
  if (kindOf(doc, row) === kind) {
    return [{ kept: node }];
  }
  if (isItem(node)) {
    const line = known(node.firstChild, "an item's line").content;
    return [{ line, checked: node.attrs.checked ?? null, under: node.children.slice(1) }];
  }
  if (node.type.name === "blockquote") {
    return node.children.flatMap((child) =>
      isList(child) ? [{ kept: child }] : partsOf(doc, { pos: 0, node: child }, kind),
    );
  }
  if (node.type.name === "codeBlock") {
    return [{ line: linesOf(node), checked: null, under: [] }];
  }
  if (node.isTextblock) {
    return [{ line: node.content, checked: null, under: [] }];
  }
  return [{ kept: node }];
}

function linesOf(code: ProseMirrorNode): Fragment {
  const { schema } = code.type;
  const lines = code.textContent.split("\n");
  return Fragment.from(
    lines.flatMap((line, index) => [
      ...(index > 0 ? [schema.nodes.hardBreak.create()] : []),
      ...(line === "" ? [] : [schema.text(line)]),
    ]),
  );
}

/** The kinds the rows can be turned into with no text, picture or address of a link lost. */
export function kindsFor(doc: ProseMirrorNode, rows: readonly Row[]): ReadonlySet<BlockKind> {
  const isChanged = rows.some((row) => kindOf(doc, row) !== null);
  if (!isChanged) {
    return new Set();
  }
  const parts = (kind: BlockKind) => rows.flatMap((row) => partsOf(doc, row, kind));
  const lost = new Set<BlockKind>();
  if (!parts("codeBlock").every(isPlainText)) {
    lost.add("codeBlock");
  }
  // A title is plain text.
  if (parts("task").some((part) => "line" in part && part.line.content.some(hasHiddenAddress))) {
    lost.add("task");
  }
  return new Set(BLOCK_KINDS.filter((kind) => !lost.has(kind)));
}

/** Whether a part is all text, which is all that code holds. */
function isPlainText(part: Part): boolean {
  if ("kept" in part) {
    return part.kept.type.name === "codeBlock";
  }
  return [part.line, ...part.under.map((block) => (block.isTextblock ? block.content : null))].every((content) =>
    content?.content.every((node) => ["text", "hardBreak", "wikiLink"].includes(node.type.name) && !hasHiddenAddress(node)),
  );
}

/** Whether it is a link that does not say where it goes. */
const hasHiddenAddress = ({ marks, text }: ProseMirrorNode) =>
  marks.some(({ type, attrs }) => type.name === "link" && attrs.href !== text);

const textIn = (content: Fragment) =>
  content.textBetween(0, content.size, "", ({ type, attrs }) => {
    if (type.name === "hardBreak") {
      return "\n";
    }
    return type.name === "wikiLink" ? `[[${attrs.target}]]` : "";
  });

/** Turns the rows into blocks of `kind`. The numbers of a list they were in the middle of go on after them. */
export function convertRows(tr: Transaction, rows: readonly Row[], kind: BlockKind): BlockRange {
  const { doc } = tr;
  const blocks = blocksFrom(
    rows.flatMap((row) => partsOf(doc, row, kind)),
    kind,
    doc.type.schema,
  );
  let from = gapBefore(doc, rows[0]);
  let to = outerEnd(doc, lastOf(rows));
  to = openAt(tr, to);
  if (isList(tr.doc.resolve(from).parent)) {
    from = openAt(tr, from);
    to += 2;
  }
  const content = Fragment.from(blocks);
  tr.step(ReshapeStep.between(tr.doc, from, to, content));
  return settle(tr, from, from + content.size);
}

/** How much is written from `from` to `pos`, a line's end counting as one. It stays the same when the blocks change kind. */
function writtenBefore(doc: ProseMirrorNode, from: number, pos: number): number {
  let count = 0;
  if (pos > from) {
    doc.nodesBetween(from, pos, (node, at) => {
      if (!node.isTextblock) {
        return true;
      }
      const { size } = node.content;
      count += pos > at + 1 + size ? size + 1 : Math.max(0, pos - at - 1);
      return false;
    });
  }
  return count;
}

/** The place in `range` that has `count` written before it, or the end of its last line. */
function placeAfter(doc: ProseMirrorNode, { from, to }: BlockRange, count: number): number {
  let place = from;
  let left = count;
  doc.nodesBetween(from, to, (node, at) => {
    if (!node.isTextblock) {
      return true;
    }
    if (left >= 0) {
      place = at + 1 + Math.min(left, node.content.size);
    }
    left -= node.content.size + 1;
    return false;
  });
  return place;
}

/** Turns the rows into `kind`, with the cursor, or what was picked, where it was in the text. */
export function convertKeepingPlace(tr: Transaction, rows: readonly Row[], kind: BlockKind): BlockRange {
  const { from, to, anchor, head } = tr.selection;
  const offset = head - lineStart(tr.doc, rows[0].pos);
  const isPicked = from < rows[0].pos + rows[0].node.nodeSize && to > lastOf(rows).pos;
  const picked = [anchor, head].map((pos) => writtenBefore(tr.doc, rows[0].pos, pos));
  const range = convertRows(tr, rows, kind);
  // What was picked over several lines stays picked, for the next change to be to them all as well.
  if (rows.length > 1 && isPicked) {
    const [$anchor, $head] = picked.map((count) => tr.doc.resolve(placeAfter(tr.doc, range, count)));
    tr.setSelection(TextSelection.between($anchor, $head));
  } else {
    putCursor(tr, range.from, offset);
  }
  return range;
}

/** Parts the quote a row stands in, around it. Returns the quote of that row alone, or null when it stands in none itself. */
export function partQuote(tr: Transaction, row: Row): Row | null {
  if (holderOf(tr.doc, row)?.node.type.name !== "blockquote") {
    return null;
  }
  const end = openAt(tr, outerEnd(tr.doc, row));
  if (tr.doc.resolve(end).nodeAfter) {
    tr.split(end);
  }
  const start = openAt(tr, gapBefore(tr.doc, row));
  const isFirst = !tr.doc.resolve(start).nodeBefore;
  if (!isFirst) {
    tr.split(start);
  }
  const pos = isFirst ? start - 1 : start + 1;
  return { pos, node: known(tr.doc.nodeAt(pos), "the quote of the row") };
}

/** Turns the line the cursor is on into `kind`, or the items when several are picked. */
export function turnLines(tr: Transaction, kind: BlockKind): true {
  convertKeepingPlace(tr, rowsOfLines(tr.selection), kind);
  return true;
}

function blocksFrom(parts: readonly Part[], kind: BlockKind, schema: Schema): ProseMirrorNode[] {
  const { paragraph, heading, blockquote, codeBlock, bulletList, orderedList, taskList, listItem, taskItem } = schema.nodes;
  const inLine = (part: Part) => ("kept" in part ? [part.kept] : [paragraph.create(null, part.line), ...part.under]);
  switch (kind) {
    case "paragraph":
      return parts.flatMap(inLine);
    case "heading1":
    case "heading2":
    case "heading3": {
      const level = Number(kind.at(-1));
      return parts.flatMap((part) => ("kept" in part ? [part.kept] : [heading.create({ level }, part.line), ...part.under]));
    }
    case "blockquote":
      return [
        blockquote.create(
          null,
          parts.flatMap((part) => ("kept" in part && part.kept.type === blockquote ? part.kept.children : inLine(part))),
        ),
      ];
    case "codeBlock": {
      const code = parts
        .flatMap((part) => ("kept" in part ? [part.kept.content] : [part.line, ...part.under.map(({ content }) => content)]))
        .map(textIn)
        .join("\n");
      const kept = parts.find((part) => "kept" in part);
      return [codeBlock.create(kept?.kept.attrs, code === "" ? null : schema.text(code))];
    }
    case "task":
      return inLists(parts, taskList, ({ line, checked, under }) =>
        taskItem.create({ checked: checked === true }, asTask(line, under, paragraph)),
      );
    default: {
      const isPlain = kind === "plainCheckbox";
      return inLists(parts, kind === "orderedList" ? orderedList : bulletList, ({ line, checked, under }) =>
        listItem.create({ checked: isPlain ? checked === true : null }, [paragraph.create(null, line), ...under]),
      );
    }
  }
}

/** A title is plain text on one line: images on it, and what is after a line break, go under it. */
function asTask(line: Fragment, under: readonly ProseMirrorNode[], paragraph: NodeType): ProseMirrorNode[] {
  const isImage = (node: ProseMirrorNode) => node.type.name === "image";
  const end = line.content.findIndex(({ type }) => type.name === "hardBreak");
  const first = end === -1 ? line.content : line.content.slice(0, end);
  const moved = [first.filter(isImage), end === -1 ? [] : line.content.slice(end + 1)].filter(({ length }) => length > 0);
  const title = first.filter((node) => !isImage(node));
  return [paragraph.create(null, title), ...moved.map((content) => paragraph.create(null, content)), ...under];
}

function inLists(
  parts: readonly Part[],
  type: NodeType,
  itemOf: (part: Extract<Part, { line: Fragment }>) => ProseMirrorNode,
): ProseMirrorNode[] {
  const blocks: ProseMirrorNode[] = [];
  let items: ProseMirrorNode[] = [];
  const close = () => {
    if (items.length > 0) {
      blocks.push(type.create(null, items));
    }
    items = [];
  };
  for (const part of parts) {
    if (!("kept" in part)) {
      items.push(itemOf(part));
    } else if (isItem(part.kept)) {
      items.push(part.kept);
    } else if (part.kept.type === type) {
      items.push(...part.kept.children);
    } else {
      close();
      blocks.push(part.kept);
    }
  }
  close();
  return blocks;
}
