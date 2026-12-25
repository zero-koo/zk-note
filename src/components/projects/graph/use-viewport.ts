/**
 * Moving about the 그래프 and zooming it: a drag, a wheel, a pinch of two
 * fingers or of a trackpad. d3-zoom reads the gestures; here is what the app
 * decides of them (ADR-0039). What moves is a style on `layer`, not React's.
 * The 노트 그래프 moves the same way (ADR-0047).
 */

import { select } from "d3-selection";
import { type D3ZoomEvent, zoom as d3Zoom, type ZoomTransform, zoomIdentity } from "d3-zoom";
import { type RefObject, useCallback, useLayoutEffect, useMemo, useRef } from "react";
import { known } from "~/lib/known.ts";
import type { Point } from "./layout.ts";

const MAX_SCALE = 2;
const MIN_SCALE = 0.1;
/** The most one turn of a wheel zooms by, as a power of two. */
const MAX_TURN = 0.4;
/** A mouse that moves less while it presses has clicked. */
const CLICK_PX = 4;
const STEP = 1.4;
/** What stays free around what is brought into view, and around the whole. */
const MARGIN = 24;
/** What a wheel that counts in lines moves by for each. */
const LINE = 16;
/** How long after the last move the 그래프 is drawn sharp again. */
const REST_MS = 150;

interface Box extends Point {
  width: number;
  height: number;
}

/** What is moved about: how large it is, and the top left corner of each thing in it, all of one size. */
export interface Drawing {
  width: number;
  height: number;
  places: ReadonlyMap<string, Point>;
}
export interface Size {
  width: number;
  height: number;
}

interface Looking {
  /** What to look at first when all of it does not fit. */
  first: Point;
  /** How large each thing is. */
  node: Size;
  /** The first look goes no smaller. */
  least?: number;
  /** Told how large it is drawn, a moment after that last changed. */
  onRest?: (scale: number) => void;
}

/** Where each 그래프 was left, until the app closes: going to a 태스크 and back finds the place again. */
const left = new Map<string, ZoomTransform>();

export interface View {
  zoomBy: (steps: 1 | -1) => void;
  /** All of it, as far as `MIN_SCALE` goes. */
  fit: () => void;
  /** Moves as little as brings it in. */
  reveal: (box: Box) => void;
  /** What of the 그래프 is at a point of the window, and how large it is drawn. */
  at: (clientX: number, clientY: number) => Point & { scale: number };
}

/** How far to move what is `length` long for `seen` of it, or all where it is shorter, to be in a side of the frame. */
function shortOf(start: number, length: number, room: number, seen: number): number {
  const least = Math.min(length, seen);
  return Math.min(room - least, Math.max(least - length, start)) - start;
}

/** What brings the nearest thing in, with room around it, where none can be seen. */
function toNearest(t: ZoomTransform, { places }: Drawing, node: Size, frame: Size): Point | undefined {
  const [width, height] = [node.width * t.k, node.height * t.k];
  let least = Number.POSITIVE_INFINITY;
  let nearest: Point | undefined;
  for (const place of places.values()) {
    const [x, y] = t.apply([place.x, place.y]);
    const isSeen = shortOf(x, width, frame.width, MARGIN) === 0 && shortOf(y, height, frame.height, MARGIN) === 0;
    if (isSeen) {
      return undefined;
    }
    const by = {
      x: shortOf(x - MARGIN, width + 2 * MARGIN, frame.width, frame.width / 2),
      y: shortOf(y - MARGIN, height + 2 * MARGIN, frame.height, frame.height / 2),
    };
    const far = Math.hypot(by.x, by.y);
    if (far < least) {
      [least, nearest] = [far, by];
    }
  }
  return nearest;
}

export function useViewport(
  key: string,
  { frame, layer }: { frame: RefObject<HTMLElement | null>; layer: RefObject<HTMLElement | null> },
  size: Drawing,
  { first, node, least = MIN_SCALE, onRest }: Looking,
): View {
  const isMoved = useRef(left.has(key));
  const latest = useRef({ size, first, node, least, onRest });
  latest.current = { size, first, node, least, onRest };
  const behavior = useMemo(
    () =>
      d3Zoom<HTMLElement, unknown>()
        .scaleExtent([MIN_SCALE, MAX_SCALE])
        .clickDistance(CLICK_PX)
        // d3's own way keeps to a margin around the whole, so that one smaller than the frame hardly moves.
        .constrain((t, [, [w, h]]) => {
          // While it is hidden there is no frame to keep it in.
          if (w === 0) {
            return t;
          }
          const { width, height } = latest.current.size;
          const x = shortOf(t.x, width * t.k, w, w / 2);
          const y = shortOf(t.y, height * t.k, h, h / 2);
          return zoomIdentity.translate(t.x + x, t.y + y).scale(t.k);
        })
        // A trackpad's pinch comes in small turns and a mouse wheel's notch in a large one.
        .wheelDelta(({ deltaY, deltaMode }) => {
          const turn = -deltaY * (deltaMode === WheelEvent.DOM_DELTA_LINE ? LINE : 1) * 0.02;
          return Math.max(-MAX_TURN, Math.min(MAX_TURN, turn));
        })
        // A wheel moves; with ⌘ or Ctrl, which is also how a browser tells of a trackpad's pinch, it zooms.
        .filter((event) => (event.type === "wheel" ? event.ctrlKey || event.metaKey : !(event.ctrlKey || event.button))),
    [],
  );
  const inFrame = useCallback(() => known(frame.current, "the frame of the 그래프"), [frame]);
  const selected = useCallback(() => select(inFrame()), [inFrame]);
  const current = useCallback(() => (frame.current as HTMLElement & { __zoom: ZoomTransform }).__zoom, [frame]);

  const fit = useCallback(
    (smallest: number) => {
      const { clientWidth: w, clientHeight: h } = inFrame();
      const { size: drawing, first: start } = latest.current;
      if (w === 0) {
        return;
      }
      const wholeScale = Math.min((w - 2 * MARGIN) / drawing.width, (h - 2 * MARGIN) / drawing.height, 1);
      const k = Math.max(wholeScale, smallest);
      const place = (room: number, length: number, look: number) =>
        length * k <= room - 2 * MARGIN
          ? (room - length * k) / 2
          : Math.min(MARGIN, Math.max(room - MARGIN - length * k, room / 3 - look * k));
      const to = zoomIdentity.translate(place(w, drawing.width, start.x), place(h, drawing.height, start.y)).scale(k);
      behavior.transform(selected(), to);
    },
    [behavior, inFrame, selected],
  );

  useLayoutEffect(() => {
    const element = inFrame();
    const selection = select(element);
    // A layer of its own moves without being drawn again, but keeps the size its letters were drawn at.
    let rest: ReturnType<typeof setTimeout>;
    behavior.on("zoom", ({ transform, sourceEvent }: D3ZoomEvent<HTMLElement, unknown>) => {
      if (sourceEvent) {
        isMoved.current = true;
      }
      const { style } = known(layer.current, "what moves in the 그래프");
      style.transform = `translate(${transform.x}px,${transform.y}px) scale(${transform.k})`;
      style.willChange = "transform";
      clearTimeout(rest);
      rest = setTimeout(() => {
        style.willChange = "";
        latest.current.onRest?.(transform.k);
      }, REST_MS);
      if (isMoved.current) {
        left.set(key, transform);
      }
    });
    // Only once it has come to rest: before that it may be on its way across a gap to the next one.
    let settling: ReturnType<typeof setTimeout>;
    behavior.on("start.settle zoom.settle end.settle", () => {
      clearTimeout(settling);
      settling = setTimeout(() => {
        // Still held: letting go of it ends in here again.
        if ("__zooming" in element) {
          return;
        }
        const { clientWidth: width, clientHeight: height } = element;
        const by = width > 0 && toNearest(current(), latest.current.size, latest.current.node, { width, height });
        // In a frame too small to show any there is no end to bringing it in.
        if (by && Math.hypot(by.x, by.y) >= 1) {
          behavior.translateBy(selection, by.x / current().k, by.y / current().k);
        }
      }, REST_MS);
    });
    selection.call(behavior).on("dblclick.zoom", null);

    const onWheel = (event: WheelEvent) => {
      // Also where d3 would leave it to the page, which at the largest and the smallest zooms itself.
      event.preventDefault();
      if (event.ctrlKey || event.metaKey) {
        return;
      }
      const unit = (event.deltaMode === WheelEvent.DOM_DELTA_LINE ? LINE : 1) / current().k;
      isMoved.current = true;
      behavior.translateBy(selection, -event.deltaX * unit, -event.deltaY * unit);
    };
    element.addEventListener("wheel", onWheel, { passive: false });

    // Safari and the desktop app on a Mac tell of a trackpad's pinch in events of their own. An iPhone sends these
    // for fingers on the screen too, which d3 has read already.
    let fingers = 0;
    const onTouch = (event: TouchEvent) => {
      fingers = event.touches.length;
    };
    const touches = ["touchstart", "touchend", "touchcancel"] as const;
    for (const type of touches) {
      element.addEventListener(type, onTouch, { capture: true, passive: true });
    }
    let scale = 1;
    const onGesture = (event: Event) => {
      const gesture = event as Event & { scale: number; clientX: number; clientY: number };
      event.preventDefault();
      if (fingers > 0) {
        return;
      }
      if (event.type === "gesturestart") {
        scale = current().k;
      }
      const { left: x, top: y } = element.getBoundingClientRect();
      isMoved.current = true;
      behavior.scaleTo(selection, scale * gesture.scale, [gesture.clientX - x, gesture.clientY - y]);
    };
    const gestures = ["gesturestart", "gesturechange"];
    for (const type of gestures) {
      element.addEventListener(type, onGesture, { passive: false });
    }

    const before = left.get(key);
    if (before) {
      behavior.transform(selection, before);
    }
    // Until it is moved by hand it is placed anew for each size, the first among them.
    const resized = new ResizeObserver(() => {
      if (isMoved.current) {
        behavior.translateBy(selection, 0, 0);
      } else {
        fit(latest.current.least);
      }
    });
    resized.observe(element);
    return () => {
      resized.disconnect();
      clearTimeout(rest);
      clearTimeout(settling);
      element.removeEventListener("wheel", onWheel);
      for (const type of gestures) {
        element.removeEventListener(type, onGesture);
      }
      for (const type of touches) {
        element.removeEventListener(type, onTouch, { capture: true });
      }
      selection.on(".zoom", null);
    };
  }, [behavior, current, fit, inFrame, key, layer]);

  // When the ties change and all is laid out anew, what is in the middle stays there.
  const last = useRef(size);
  useLayoutEffect(() => {
    const before = last.current;
    if (before === size) {
      return;
    }
    last.current = size;
    const { node: nodeSize, least: smallest } = latest.current;
    const { clientWidth, clientHeight } = inFrame();
    const [x, y] = current().invert([clientWidth / 2, clientHeight / 2]);
    const far = (place: Point) => Math.hypot(place.x + nodeSize.width / 2 - x, place.y + nodeSize.height / 2 - y);
    const kept = [...before.places].filter(([one]) => size.places.has(one));
    if (kept.length === 0) {
      isMoved.current = true;
      return fit(MIN_SCALE);
    }
    if (!isMoved.current) {
      return fit(smallest);
    }
    const [id, from] = kept.reduce((nearest, one) => (far(one[1]) < far(nearest[1]) ? one : nearest));
    const to = known(size.places.get(id), "the new place of a thing kept");
    behavior.translateBy(selected(), from.x - to.x, from.y - to.y);
  }, [behavior, current, fit, inFrame, selected, size]);

  return useMemo(
    () => ({
      zoomBy(steps) {
        isMoved.current = true;
        behavior.scaleBy(selected(), STEP ** steps);
      },
      fit() {
        isMoved.current = true;
        fit(MIN_SCALE);
      },
      reveal({ x, y, width, height }) {
        const { clientWidth, clientHeight } = inFrame();
        const t = current();
        const short = (from: number, to: number, room: number) => {
          if (from < MARGIN) {
            return MARGIN - from;
          }
          return to > room - MARGIN ? Math.max(room - MARGIN - to, MARGIN - from) : 0;
        };
        const dx = short(t.applyX(x), t.applyX(x + width), clientWidth);
        const dy = short(t.applyY(y), t.applyY(y + height), clientHeight);
        if (dx === 0 && dy === 0) {
          return;
        }
        isMoved.current = true;
        behavior.translateBy(selected(), dx / t.k, dy / t.k);
      },
      at(clientX, clientY) {
        const box = inFrame().getBoundingClientRect();
        const t = current();
        const [x, y] = t.invert([clientX - box.left, clientY - box.top]);
        return { x, y, scale: t.k };
      },
    }),
    [behavior, current, fit, inFrame, selected],
  );
}
