/**
 * Dragging a card of the 보드 to another column with a mouse (DESIGN.md
 * 「프로젝트 보드」), by pointer events, since a desktop WebView may keep the
 * browser's own drags to itself. A finger or a pen scrolls instead, and has the
 * card's menu. Esc, or the window losing the mouse, leaves the card.
 */
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { Id } from "../../../convex/_generated/dataModel";
import { STATUSES, type Status } from "../../../convex/taskStatus";
import type { ShownTask } from "../drafts/use-task-edits";

/** Less than this is a press, which opens the 태스크. */
const SLOP_PX = 4;
/** This near a side of the 보드 it scrolls, by a part of how near each frame. */
const EDGE_PX = 48;
const PER_FRAME = 1 / 4;

interface Dragged {
  taskId: Id<"tasks">;
  /** The column it would go to. Null over its own, or none. */
  over: Status | null;
}

/** @param onDrop  Has to stay the same, or a drag would go on with an old one. */
export function useCardDrag<T extends ShownTask>(onDrop: (task: T, to: Status) => void) {
  const [dragged, setDragged] = useState<Dragged | null>(null);
  const cancel = useRef(() => {});
  useEffect(() => () => cancel.current(), []);

  const onPointerDown = useCallback(
    (event: ReactPointerEvent, task: T) => {
      cancel.current();
      const card = event.currentTarget.closest("li");
      const board = event.currentTarget.closest<HTMLElement>("[data-board]");
      const target = event.target as Element;
      // React also tells the card of a press in its open menu, which is elsewhere on the page.
      const isOnCard = event.currentTarget.contains(target) && !target.closest("button");
      if (event.button !== 0 || event.pointerType !== "mouse" || !isOnCard || !card || !board) return;
      const start = { x: event.clientX, y: event.clientY };
      let mouse = start;
      let over: Status | null = null;
      let ghost: HTMLElement | null = null;
      let frame = 0;
      const listeners = new AbortController();
      const { signal } = listeners;

      const look = () => {
        ghost!.style.translate = `${mouse.x - start.x}px ${mouse.y - start.y}px`;
        const column = document.elementFromPoint(mouse.x, mouse.y)?.closest<HTMLElement>("[data-column]");
        const status = STATUSES.find((status) => status === column?.dataset.column) ?? null;
        const next = status === task.status ? null : status;
        if (next !== over) setDragged({ taskId: task._id, over: next });
        over = next;
      };
      const scrollAtSides = () => {
        const { left, right } = board.getBoundingClientRect();
        const past = Math.min(0, mouse.x - left - EDGE_PX) + Math.max(0, mouse.x - right + EDGE_PX);
        if (past !== 0) {
          board.scrollLeft += past * PER_FRAME;
          look();
        }
        frame = requestAnimationFrame(scrollAtSides);
      };
      const onMove = ({ clientX: x, clientY: y, buttons }: PointerEvent) => {
        // A menu of the system's took the release for itself.
        if ((buttons & 1) === 0) return end();
        mouse = { x, y };
        if (!ghost) {
          if (Math.hypot(x - start.x, y - start.y) < SLOP_PX) return;
          ghost = ghostOf(card);
          setDragged({ taskId: task._id, over });
          frame = requestAnimationFrame(scrollAtSides);
          ignoreClickOfRelease();
        }
        look();
      };
      const onUp = () => {
        const to = over;
        end();
        if (to !== null) onDrop(task, to);
      };
      const onKeyDown = (event: KeyboardEvent) => {
        if (event.key !== "Escape" || !ghost) return;
        event.preventDefault();
        event.stopPropagation();
        end();
      };
      const end = () => {
        cancel.current = () => {};
        listeners.abort();
        cancelAnimationFrame(frame);
        ghost?.remove();
        setDragged(null);
      };
      cancel.current = end;
      window.addEventListener("pointermove", onMove, { signal });
      window.addEventListener("pointerup", onUp, { signal });
      window.addEventListener("pointercancel", end, { signal });
      window.addEventListener("blur", end, { signal });
      window.addEventListener("keydown", onKeyDown, { signal, capture: true });
    },
    [onDrop],
  );

  return { dragged, onPointerDown };
}

/** The look of the card under the mouse. The card itself stays where it is. */
function ghostOf(card: HTMLElement): HTMLElement {
  const { left, top, width } = card.getBoundingClientRect();
  const ghost = card.cloneNode(true) as HTMLElement;
  delete ghost.dataset.taskId;
  ghost.inert = true;
  ghost.ariaHidden = "true";
  ghost.classList.add("shadow-popover");
  Object.assign(ghost.style, {
    ...{ position: "fixed", zIndex: "50", pointerEvents: "none", listStyle: "none" },
    ...{ left: `${left}px`, top: `${top}px`, width: `${width}px` },
  });
  document.body.append(ghost);
  return ghost;
}

/** However a drag ends, letting go of the mouse is no press on the card. The next press is one again. */
function ignoreClickOfRelease(): void {
  const release = new AbortController();
  const { signal } = release;
  const ignore = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
  };
  window.addEventListener("click", ignore, { signal, capture: true });
  window.addEventListener("pointerdown", () => release.abort(), { signal, capture: true });
  // The click comes right after the release, if at all.
  window.addEventListener("pointerup", () => setTimeout(() => release.abort()), { signal });
}
