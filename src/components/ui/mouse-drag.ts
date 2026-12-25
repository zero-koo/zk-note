/**
 * Dragging an item of a list with a mouse, by pointer events, since a desktop
 * WebView may keep the browser's own drags to itself. The item stays where it
 * is and a copy of it follows the mouse. A finger or a pen scrolls instead, and
 * has the item's menu. Esc, or the window losing the mouse, leaves the item.
 */

import type { PointerEvent as ReactPointerEvent } from "react";
import { known } from "~/lib/known.ts";

/** Less than this is a press on the item. */
const SLOP_PX = 4;
/** Each frame it scrolls by this part of how far into the edge the mouse is. */
const PER_FRAME = 1 / 4;

interface Point {
  x: number;
  y: number;
}

interface MouseDrag {
  item: HTMLElement;
  /** What the copy looks like away from its list. */
  ghostClassName: string;
  /** Scrolls along `axis` while the mouse is near its edge. */
  scroller: HTMLElement;
  axis: "x" | "y";
  /** How near its edge, in px. */
  edge: number;
  /** Called as the drag starts, and each time something else may be under the mouse. */
  onOver: (mouse: Point) => void;
  /** @param isDrop  The mouse let go of the item, which was dragged. */
  onEnd: (isDrop: boolean) => void;
}

/** Returns what ends the drag without a drop. Null where the press starts none. */
export function startMouseDrag(
  event: ReactPointerEvent,
  { item, ghostClassName, scroller, axis, edge, onOver, onEnd }: MouseDrag,
): (() => void) | null {
  const target = event.target as Element;
  // React also tells the item of a press in its open menu, which is elsewhere on the page.
  const isOnItem = event.currentTarget.contains(target) && !target.closest("button");
  if (event.button !== 0 || event.pointerType !== "mouse" || !isOnItem) {
    return null;
  }
  const start = { x: event.clientX, y: event.clientY };
  let mouse = start;
  let ghost: HTMLElement | null = null;
  let frame = 0;
  const listeners = new AbortController();
  const { signal } = listeners;

  const look = () => {
    known(ghost, "the copy that follows the mouse").style.translate = `${mouse.x - start.x}px ${mouse.y - start.y}px`;
    onOver(mouse);
  };
  const scrollAtEdges = () => {
    const box = scroller.getBoundingClientRect();
    const [from, to] = axis === "x" ? [box.left, box.right] : [box.top, box.bottom];
    const past = Math.min(0, mouse[axis] - from - edge) + Math.max(0, mouse[axis] - to + edge);
    if (past !== 0) {
      scroller[axis === "x" ? "scrollLeft" : "scrollTop"] += past * PER_FRAME;
      look();
    }
    frame = requestAnimationFrame(scrollAtEdges);
  };
  const onMove = ({ clientX: x, clientY: y, buttons }: PointerEvent) => {
    // A menu of the system's took the release for itself.
    // biome-ignore lint/suspicious/noBitwiseOperators: `buttons` has a bit for each button that is down.
    if ((buttons & 1) === 0) {
      return end(false);
    }
    mouse = { x, y };
    if (!ghost) {
      if (Math.hypot(x - start.x, y - start.y) < SLOP_PX) {
        return;
      }
      ghost = ghostOf(item, ghostClassName);
      frame = requestAnimationFrame(scrollAtEdges);
      ignoreClickOfRelease();
    }
    look();
  };
  const onKeyDown = (press: KeyboardEvent) => {
    if (press.key !== "Escape" || !ghost) {
      return;
    }
    press.preventDefault();
    press.stopPropagation();
    end(false);
  };
  const end = (isDrop: boolean) => {
    if (signal.aborted) {
      return;
    }
    listeners.abort();
    cancelAnimationFrame(frame);
    ghost?.remove();
    onEnd(isDrop && ghost !== null);
  };
  const leave = () => end(false);
  globalThis.addEventListener("pointermove", onMove, { signal });
  globalThis.addEventListener("pointerup", () => end(true), { signal });
  globalThis.addEventListener("pointercancel", leave, { signal });
  window.addEventListener("blur", leave, { signal });
  globalThis.addEventListener("keydown", onKeyDown, { signal, capture: true });
  return leave;
}

function ghostOf(item: HTMLElement, className: string): HTMLElement {
  const { left, top, width } = item.getBoundingClientRect();
  const ghost = item.cloneNode(true) as HTMLElement;
  // Nothing finds the item by its copy.
  for (const name of Object.keys(ghost.dataset)) {
    delete ghost.dataset[name];
  }
  ghost.inert = true;
  ghost.ariaHidden = "true";
  ghost.className += ` shadow-popover ${className}`;
  Object.assign(ghost.style, {
    ...{ position: "fixed", zIndex: "50", pointerEvents: "none", listStyle: "none" },
    ...{ left: `${left}px`, top: `${top}px`, width: `${width}px` },
  });
  document.body.append(ghost);
  return ghost;
}

/** However a drag ends, letting go of the mouse is no press on the item. The next press is one again. */
function ignoreClickOfRelease(): void {
  const release = new AbortController();
  const { signal } = release;
  const ignore = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
  };
  globalThis.addEventListener("click", ignore, { signal, capture: true });
  globalThis.addEventListener("pointerdown", () => release.abort(), { signal, capture: true });
  // The click comes right after the release, if at all.
  globalThis.addEventListener("pointerup", () => setTimeout(() => release.abort()), { signal });
}
