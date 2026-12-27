/** Where blocks are on screen: which one is at a height, where its handle goes, and where one is dropped (DESIGN.md 「블록 손잡이」). */

import type { EditorView } from "@tiptap/pm/view";
import { canAddBlock, canMoveTo } from "./block-menu.ts";
import { gapAfter, gapBefore, holderOf, isItem, isTrailingLine, lastOf, type Row, rowsIn } from "./blocks.ts";

/** What a line is taken to be high where it has no line height, and where the first line of code is. */
const LINE_PX = 32;
const CODE_LINE_AT_PX = 24;
const HANDLE = { width: 18, height: 24 };
/** How wide the handle and the + are where there is no room for two whole ones. */
const NARROW_PX = 12;
/** What the mark of a fold button takes to each side of its middle. The rest of the button may be covered. */
const FOLD_MARK_PX = 5;
/** Left of the text, of a list's marker, or of a 태스크's fold button. */
const BESIDE_PX = 4;
/** What a bullet or a number takes of the room left of its text. */
const MARKER_PX = 22;
/** Between a block and the line that shows a drop beside it. */
const LINE_GAP_PX = 1;
const DROP_LINE_PX = 2;
/** How far from the text the mouse may be for the handle to show. */
const REACH_PX = 56;

/** The element of a row. Null while it is not drawn, as under a folded 태스크. */
function elementOf(view: EditorView, { pos }: Row): HTMLElement | null {
  const dom = view.nodeDOM(pos);
  return dom instanceof HTMLElement && dom.getClientRects().length > 0 ? dom : null;
}

/** The innermost row at the height `y`, or the next one when it is between two. */
function rowAtHeight(view: EditorView, y: number): Row | null {
  const at = (rows: readonly Row[]): Row | null => {
    let [low, high] = [0, rows.length];
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      const box = elementOf(view, rows[middle])?.getBoundingClientRect();
      if (box && box.bottom > y) {
        high = middle;
      } else {
        low = middle + 1;
      }
    }
    const row = rows[low];
    if (!row) {
      return null;
    }
    const line = row.node.isTextblock ? null : view.nodeDOM(row.pos + 1);
    const isBelowLine = isItem(row.node) && line instanceof HTMLElement && line.getBoundingClientRect().bottom < y;
    const under = isBelowLine ? rowsIn(row.node, row.pos) : [];
    return (under.length > 0 && elementOf(view, under[0]) && at(under)) || row;
  };
  return at(rowsIn(view.state.doc, null));
}

/** The row whose handle shows with the mouse at a point: any beside the text. */
export function rowAtPoint(view: EditorView, { x, y }: { x: number; y: number }): Row | null {
  const body = view.dom.getBoundingClientRect();
  const isNear = x > body.left - REACH_PX && x < body.right && y >= body.top && y < body.bottom;
  return isNear ? rowAtHeight(view, y) : null;
}

const foldOf = (element: HTMLElement | null) => element?.querySelector("li:scope > div > .task-fold") ?? null;

export interface Beside {
  left: number;
  top: number;
  /** Of each button. */
  width: number;
  height: number;
  hasPlus: boolean;
}

/** Where the handle of a row and the + left of it go on screen, no further left than `edge`. */
export function besideRow(view: EditorView, row: Row, edge: number): Beside | null {
  const canAdd = canAddBlock(view.state, row);
  const rect = handleRect(view, row);
  if (!rect) {
    return null;
  }
  const { left, top, width, height } = rect;
  if (canAdd && left - width >= edge) {
    return { left: left - width, top, width, height, hasPlus: true };
  }
  const fold = foldOf(elementOf(view, row))?.getBoundingClientRect();
  // As in `handleRect`, it may be at the other end.
  const isInFront = fold && fold.left < rect.right + HANDLE.width;
  const end = isInFront ? fold.left + fold.width / 2 - FOLD_MARK_PX : rect.right;
  return canAdd && edge + 2 * NARROW_PX <= end
    ? { left: edge, top, width: NARROW_PX, height, hasPlus: true }
    : { left: Math.max(left, edge), top, width, height, hasPlus: false };
}

/** Where the handle of a row goes on screen: left of all there is in front of the first line, in the middle of it. */
export function handleRect(view: EditorView, row: Row): DOMRect | null {
  const element = elementOf(view, row);
  if (!element) {
    return null;
  }
  const isListItem = element.tagName === "LI";
  const line = (isListItem && view.nodeDOM(row.pos + 1)) || element;
  if (!(line instanceof HTMLElement)) {
    return null;
  }
  const label = isListItem ? element.querySelector(":scope > label") : null;
  // A finger's fold button is at the other end of the line.
  const front = [foldOf(element), label].flatMap((part) => part?.getBoundingClientRect().left ?? []);
  const left = front.length > 0 ? Math.min(...front) : element.getBoundingClientRect().left - (isListItem ? MARKER_PX : 0);
  const { top, height } = line.getBoundingClientRect();
  const lineHeight =
    row.node.type.isTextblock || isListItem ? Number.parseFloat(getComputedStyle(line).lineHeight) : Number.NaN;
  const middle =
    top + (line.tagName === "PRE" ? CODE_LINE_AT_PX : Math.min(height, Number.isNaN(lineHeight) ? LINE_PX : lineHeight) / 2);
  return new DOMRect(left - BESIDE_PX - HANDLE.width, middle - HANDLE.height / 2, HANDLE.width, HANDLE.height);
}

export interface Drop {
  gap: number;
  /** The line that shows it, on screen. */
  line: DOMRect;
}

interface Place {
  row: Row;
  side: "before" | "after";
}

/** Where blocks dropped at a point go. Null where they cannot go, or already are. */
export function dropAt(view: EditorView, rows: readonly Row[], point: { x: number; y: number }): Drop | null {
  const { state } = view;
  const { row, side } = placeAt(view, point);
  const box = elementOf(view, row)?.getBoundingClientRect();
  // Nothing goes below the empty last line.
  const isAbove = side === "before" || isTrailingLine(state.doc, row);
  const gap = isAbove ? gapBefore(state.doc, row) : gapAfter(state.doc, row);
  if (!(box && canMoveTo(state, rows, gap))) {
    return null;
  }
  const top = isAbove ? box.top - LINE_GAP_PX - DROP_LINE_PX : box.bottom + LINE_GAP_PX;
  return { gap, line: new DOMRect(box.left, top, view.dom.getBoundingClientRect().right - box.left, DROP_LINE_PX) };
}

/**
 * Before or after the row at the point, whichever half of it that is in. In
 * the lower half of the line of an item with something under it, that is
 * before the first under it. Lower still, past all of them, it is after the
 * last.
 */
function placeAt(view: EditorView, { x, y }: { x: number; y: number }): Place {
  const { doc } = view.state;
  const row = rowAtHeight(view, y) ?? lastOf(rowsIn(doc, null));
  const under = isItem(row.node) ? rowsIn(row.node, row.pos).filter((one) => elementOf(view, one)) : [];
  const line = under.length > 0 ? view.nodeDOM(row.pos + 1) : elementOf(view, row);
  if (!(line instanceof HTMLElement)) {
    return { row, side: "before" };
  }
  const { top, bottom } = line.getBoundingClientRect();
  if (y < (top + bottom) / 2) {
    return { row, side: "before" };
  }
  if (under.length === 0) {
    return { row: outerAt(view, row, x), side: "after" };
  }
  if (y <= bottom) {
    return { row: under[0], side: "before" };
  }
  return { row: outerAt(view, lastOf(under), x), side: "after" };
}

/** After the last row under an item, how far left the point is tells after which of the items it is under. */
function outerAt(view: EditorView, row: Row, x: number): Row {
  const left = elementOf(view, row)?.getBoundingClientRect().left ?? 0;
  const holder = holderOf(view.state.doc, row);
  const isLast = holder && rowsIn(holder.node, holder.pos).at(-1)?.pos === row.pos;
  return isLast && x < left - MARKER_PX ? outerAt(view, holder, x) : row;
}
