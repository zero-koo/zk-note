/** Where blocks are on screen: which one is at a height, and where its handle goes (DESIGN.md 「블록 손잡이」). */

import type { EditorView } from "@tiptap/pm/view";
import { isItem, rowsIn, type Row } from "./blocks";

/** What a line is taken to be high where it has no line height, and where the first line of code is. */
const LINE_PX = 32;
const CODE_LINE_AT_PX = 24;
export const HANDLE = { width: 18, height: 24 };
/** Left of the text, of a list's marker, or of a 태스크's fold button. */
const BESIDE_PX = 4;
/** What a bullet or a number takes of the room left of its text. */
const MARKER_PX = 22;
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
      const middle = (low + high) >> 1;
      const box = elementOf(view, rows[middle])?.getBoundingClientRect();
      if (box && box.bottom > y) high = middle;
      else low = middle + 1;
    }
    const row = rows[low];
    if (!row) return null;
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

/** Where the handle of a row goes on screen: left of all there is in front of the first line, in the middle of it. */
export function handleRect(view: EditorView, row: Row): DOMRect | null {
  const element = elementOf(view, row);
  if (!element) return null;
  const isItem = element.tagName === "LI";
  const line = (isItem && view.nodeDOM(row.pos + 1)) || element;
  if (!(line instanceof HTMLElement)) return null;
  const inFront = (selector: string) => (isItem ? element.querySelector<HTMLElement>(`:scope > ${selector}`) : null);
  const front = inFront("div > .task-fold") ?? inFront("label");
  const left = front ? front.getBoundingClientRect().left : element.getBoundingClientRect().left - (isItem ? MARKER_PX : 0);
  const { top, height } = line.getBoundingClientRect();
  const lineHeight = row.node.type.isTextblock || isItem ? parseFloat(getComputedStyle(line).lineHeight) : NaN;
  const middle =
    top + (line.tagName === "PRE" ? CODE_LINE_AT_PX : Math.min(height, Number.isNaN(lineHeight) ? LINE_PX : lineHeight) / 2);
  return new DOMRect(left - BESIDE_PX - HANDLE.width, middle - HANDLE.height / 2, HANDLE.width, HANDLE.height);
}
