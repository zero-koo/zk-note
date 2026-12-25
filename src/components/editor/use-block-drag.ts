/**
 * Moving blocks by dragging their handle (DESIGN.md 「블록 손잡이」). A line
 * shows where they would go. Esc, or the window losing the mouse, leaves them.
 *
 * The blocks are the editor's target (block-menu.ts) from the first move on,
 * so what another device changes meanwhile is moved as it is by the drop.
 */

import type { Editor } from "@tiptap/core";
import { type PointerEvent as ReactPointerEvent, useCallback, useEffect, useRef, useState } from "react";
import { follow, moveBlocksTo, setTarget, targetRows } from "~/lib/editor/block-menu.ts";
import { type Drop, dropAt } from "~/lib/editor/block-place.ts";
import { type Row, rangeOf } from "~/lib/editor/blocks.ts";
import { noop } from "~/lib/noop.ts";
import { scrollerOf } from "../layout/scroller.ts";

/** Less than this is a press, which opens the menu. */
const SLOP_PX = 4;
/** This near an edge of what scrolls, it does, by a part of how near each frame. */
const EDGE_PX = 48;
const PER_FRAME = 1 / 4;

export interface BlockDrag {
  isDragging: boolean;
  /** Where the line goes, on screen. Null where the blocks cannot go. */
  line: DOMRect | null;
  onPointerDown: (event: ReactPointerEvent, rows: readonly Row[]) => void;
  /** Whether the click that has just come is the end of a drag. Asked once a click. */
  isDrop: () => boolean;
}

export function useBlockDrag(editor: Editor): BlockDrag {
  const [state, setState] = useState<Pick<BlockDrag, "isDragging" | "line">>(IDLE);
  const cancel = useRef(noop);
  const wasDragged = useRef(false);
  useEffect(() => () => cancel.current(), []);

  const onPointerDown = useCallback(
    (event: ReactPointerEvent, pressed: readonly Row[]) => {
      cancel.current();
      wasDragged.current = false;
      if (event.button !== 0 || event.pointerType === "touch") {
        return;
      }
      const handle = event.currentTarget;
      const followed = follow(editor, pressed);
      const start = { x: event.clientX, y: event.clientY };
      let mouse = start;
      let drop: Drop | null = null;
      let frame = 0;

      const listeners = new AbortController();
      const { signal } = listeners;

      const look = () => {
        const rows = editor.isDestroyed || !editor.isEditable ? null : targetRows(editor.state);
        if (!rows) {
          return end();
        }
        drop = dropAt(editor.view, rows, mouse);
        setState({ isDragging: true, line: drop?.line ?? null });
      };
      const scrollAtEdges = () => {
        const scroller = scrollerOf(editor.view.dom);
        const box = scroller?.getBoundingClientRect();
        const past = box ? Math.min(0, mouse.y - box.top - EDGE_PX) + Math.max(0, mouse.y - box.bottom + EDGE_PX) : 0;
        if (scroller && past !== 0) {
          scroller.scrollTop += past * PER_FRAME;
        }
        frame = requestAnimationFrame(scrollAtEdges);
      };
      const onMove = ({ clientX: x, clientY: y, buttons }: PointerEvent) => {
        // A menu of the system's took the release for itself.
        // biome-ignore lint/suspicious/noBitwiseOperators: `buttons` has a bit for each button.
        if ((buttons & 1) === 0) {
          return end();
        }
        mouse = { x, y };
        if (wasDragged.current) {
          return look();
        }
        if (Math.hypot(x - start.x, y - start.y) < SLOP_PX) {
          return;
        }
        const rows = followed.rows();
        if (!rows || rows.length === 0 || !editor.isEditable) {
          return end();
        }
        wasDragged.current = true;
        // The cursor stays the handle's, over whatever it goes.
        handle.setPointerCapture(event.pointerId);
        setTarget(editor, rangeOf(rows));
        editor.on("transaction", look);
        look();
        window.addEventListener("scroll", look, { signal, capture: true });
        frame = requestAnimationFrame(scrollAtEdges);
      };
      const onUp = () => {
        const rows = wasDragged.current && drop ? targetRows(editor.state) : null;
        const gap = drop?.gap;
        end();
        if (rows && gap !== undefined) {
          moveBlocksTo(editor, rows, gap);
        }
        if (wasDragged.current) {
          editor.view.focus();
        }
      };
      const onKeyDown = (press: KeyboardEvent) => {
        if (press.key !== "Escape") {
          return;
        }
        press.preventDefault();
        press.stopPropagation();
        end();
      };
      const end = () => {
        cancel.current = noop;
        listeners.abort();
        cancelAnimationFrame(frame);
        followed.stop();
        editor.off("transaction", look);
        setTarget(editor, null);
        setState(IDLE);
      };
      cancel.current = end;
      globalThis.addEventListener("pointermove", onMove, { signal });
      globalThis.addEventListener("pointerup", onUp, { signal });
      globalThis.addEventListener("pointercancel", end, { signal });
      window.addEventListener("blur", end, { signal });
      globalThis.addEventListener("keydown", onKeyDown, { signal, capture: true });
    },
    [editor],
  );

  const isDrop = () => {
    const was = wasDragged.current;
    wasDragged.current = false;
    return was;
  };
  return { ...state, onPointerDown, isDrop };
}

const IDLE = { isDragging: false, line: null };
