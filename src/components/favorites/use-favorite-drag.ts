/** Dragging a 즐겨찾기 to another place in its list with a mouse. */

import { type PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from "react";
import { known } from "~/lib/known.ts";
import { startMouseDrag } from "../ui/mouse-drag.ts";
import type { FavoriteId } from "./use-favorites.ts";

/** `beforeId` is the one it would go before, or null for last. */
interface Drop {
  beforeId: FavoriteId | null;
}
interface Dragged {
  id: FavoriteId;
  /** Null where it would stay. */
  drop: Drop | null;
}

/** @param ids  What the rows, the `<li>` of one `<ul>`, are of, in order. */
export function useFavoriteDrag(ids: FavoriteId[], onDrop: (id: FavoriteId, beforeId: FavoriteId | null) => void) {
  const [dragged, setDragged] = useState<Dragged | null>(null);
  const cancel = useRef<(() => void) | null>(null);
  useEffect(() => () => cancel.current?.(), []);
  // The list may change under a drag, by another device.
  const latest = useRef({ ids, onDrop });
  useEffect(() => {
    latest.current = { ids, onDrop };
  });

  const onPointerDown = (event: ReactPointerEvent<HTMLLIElement>, id: FavoriteId) => {
    cancel.current?.();
    const item = event.currentTarget;
    const list = known(item.parentElement, "the list of the 즐겨찾기");
    const scroller = known(list.parentElement, "what scrolls the 즐겨찾기");
    let drop: Drop | null = null;
    cancel.current = startMouseDrag(event, {
      item,
      scroller,
      axis: "y",
      // The list shows five rows and a half: the middle of the outer ones holds still to drop at.
      edge: 14,
      ghostClassName: "bg-surface text-[14px] leading-normal",
      onOver(mouse) {
        drop = dropAt(mouse, { id, ids: latest.current.ids, list, scroller });
        setDragged({ id, drop });
      },
      onEnd(isDrop) {
        setDragged(null);
        if (isDrop && drop) {
          latest.current.onDrop(id, drop.beforeId);
        }
      },
    });
  };
  return { dragged, onPointerDown };
}

/** How far above and below the list still counts as its ends. */
const REACH_PX = 28;

function dropAt(
  { x, y }: { x: number; y: number },
  { id, ids, list, scroller }: { id: FavoriteId; ids: FavoriteId[]; list: Element; scroller: Element },
): Drop | null {
  const box = scroller.getBoundingClientRect();
  if (x < box.left || x > box.right || y < box.top - REACH_PX || y > box.bottom + REACH_PX) {
    return null;
  }
  const middles = [...list.children].map((row) => row.getBoundingClientRect()).map(({ top, height }) => top + height / 2);
  const under = middles.findIndex((middle) => y < middle);
  const at = under === -1 ? ids.length : under;
  const own = ids.indexOf(id);
  return at === own || at === own + 1 ? null : { beforeId: ids[at] ?? null };
}
