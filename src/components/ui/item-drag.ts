/**
 * Dragging an item of a list, by pointer events, since a desktop WebView may
 * keep the browser's own drags to itself. The item stays where it is and a copy
 * of it follows the pointer. A finger scrolls instead, and has the item's menu,
 * unless the list lets it hold the item to lift it (`useHeldItems`). Esc, or the
 * window losing the pointer, leaves the item.
 */

import { type PointerEvent as ReactPointerEvent, useEffect } from "react";
import { known } from "~/lib/known.ts";

/** Less than this is a press on the item. */
const SLOP_PX = 4;
/** A finger held this long lifts the item. Sooner than the 500ms at which a phone calls it a long press. */
const HOLD_MS = 400;
/** A finger that goes further before that scrolls. */
const FINGER_SLOP_PX = 10;
/** Each frame it scrolls by this part of how far into the edge the mouse is. */
const PER_FRAME = 1 / 4;

interface Point {
  x: number;
  y: number;
}

interface ItemDrag {
  item: HTMLElement;
  /** What the copy looks like away from its list. */
  ghostClassName: string;
  /** Scrolls along `axis` while the pointer is near its edge. */
  scroller: HTMLElement;
  axis: "x" | "y";
  /** How near its edge, in px. */
  edge: number;
  /** Whether a finger lifts the item by holding it. The list then needs `useHeldItems`. */
  liftsOnHold?: boolean;
  /** Called as the drag starts, and each time something else may be under the pointer. */
  onOver: (at: Point) => void;
  /** @param isDrop  The pointer let go of the item, which was dragged. */
  onEnd: (isDrop: boolean) => void;
}

/** Returns what ends the drag without a drop. Null where the press starts none. */
export function startItemDrag(
  event: ReactPointerEvent,
  { item, ghostClassName, scroller, axis, edge, liftsOnHold = false, onOver, onEnd }: ItemDrag,
): (() => void) | null {
  const target = event.target as Element;
  // React also tells the item of a press in its open menu, which is elsewhere on the page.
  const button = target.closest("button");
  const isOnItem = event.currentTarget.contains(target) && !(button && item.contains(button));
  const isFinger = liftsOnHold && event.pointerType === "touch";
  if (event.button !== 0 || !(isFinger || event.pointerType === "mouse") || !isOnItem) {
    return null;
  }
  const start = { x: event.clientX, y: event.clientY };
  let at = start;
  let ghost: HTMLElement | null = null;
  let frame = 0;
  let isFree = false;
  const listeners = new AbortController();
  const { signal } = listeners;

  const look = () => {
    known(ghost, "the copy that follows the pointer").style.translate = `${at.x - start.x}px ${at.y - start.y}px`;
    onOver(at);
  };
  const scrollAtEdges = () => {
    const box = scroller.getBoundingClientRect();
    const [from, to] = axis === "x" ? [box.left, box.right] : [box.top, box.bottom];
    const past = Math.min(0, at[axis] - from - edge) + Math.max(0, at[axis] - to + edge);
    // One lifted near the edge is not on its way there until it goes further.
    isFree ||= past === 0 || past * (at[axis] - start[axis]) > 0;
    if (isFree && past !== 0) {
      scroller[axis === "x" ? "scrollLeft" : "scrollTop"] += past * PER_FRAME;
      look();
    }
    frame = requestAnimationFrame(scrollAtEdges);
  };
  const lift = () => {
    isHolding = isFinger;
    ghost = ghostOf(item, ghostClassName);
    frame = requestAnimationFrame(scrollAtEdges);
    ignoreClickOfRelease();
    look();
  };
  const hold = isFinger ? setTimeout(lift, HOLD_MS) : undefined;
  const isOther = ({ pointerId }: PointerEvent) => pointerId !== event.pointerId;
  const onMove = (move: PointerEvent) => {
    const { clientX: x, clientY: y, buttons } = move;
    if (isOther(move)) {
      return;
    }
    // A menu of the system's took the release for itself.
    // biome-ignore lint/suspicious/noBitwiseOperators: `buttons` has a bit for each button that is down.
    if ((buttons & 1) === 0) {
      return end(false);
    }
    at = { x, y };
    if (ghost) {
      look();
    } else if (Math.hypot(x - start.x, y - start.y) >= (isFinger ? FINGER_SLOP_PX : SLOP_PX)) {
      if (isFinger) {
        end(false);
      } else {
        lift();
      }
    }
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
    clearTimeout(hold);
    cancelAnimationFrame(frame);
    ghost?.remove();
    onEnd(isDrop && ghost !== null);
  };
  const leave = () => end(false);
  globalThis.addEventListener("pointermove", onMove, { signal });
  globalThis.addEventListener("pointerup", (up) => !isOther(up) && end(true), { signal });
  globalThis.addEventListener("pointercancel", leave, { signal });
  // A second finger zooms.
  globalThis.addEventListener("pointerdown", (down) => isOther(down) && leave(), { signal, capture: true });
  window.addEventListener("blur", leave, { signal });
  globalThis.addEventListener("keydown", onKeyDown, { signal, capture: true });
  return leave;
}

/** Whether the finger on the screen has lifted an item, until it leaves the screen. */
let isHolding = false;

/**
 * For a screen whose items a finger lifts: keeps it from doing what it does
 * otherwise, which is to scroll, swipe a sheet away, open the system's menu, or
 * press what it is let go over. Heard from the time the screen is there: iOS
 * asks no listener added after the finger came down whether it may scroll.
 */
export function useHeldItems(): void {
  useEffect(() => {
    const keep = (event: Event) => {
      if (!isHolding) {
        return;
      }
      if (event.cancelable) {
        event.preventDefault();
      }
      if (event.type === "touchend") {
        isHolding = false;
      } else {
        event.stopPropagation();
      }
    };
    const letGo = () => {
      isHolding = false;
    };
    const listeners = new AbortController();
    const options = { signal: listeners.signal, capture: true, passive: false };
    for (const type of ["touchmove", "touchend", "contextmenu"]) {
      globalThis.addEventListener(type, keep, options);
    }
    for (const type of ["touchstart", "touchcancel"]) {
      globalThis.addEventListener(type, letGo, options);
    }
    return () => listeners.abort();
  }, []);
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

/** However a drag ends, letting go is no press on the item. The next press is one again. */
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
