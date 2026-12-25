/** Dragging a card of the 보드 to another column with a mouse (DESIGN.md 「프로젝트 보드」). */
import { type PointerEvent as ReactPointerEvent, useCallback, useEffect, useRef, useState } from "react";
import type { Id } from "../../../convex/_generated/dataModel.js";
import { STATUSES, type Status } from "../../../convex/taskStatus.ts";
import type { ShownTask } from "../drafts/use-task-edits.ts";
import { startMouseDrag } from "../ui/mouse-drag.ts";

interface Dragged {
  taskId: Id<"tasks">;
  /** The column it would go to. Null over its own, or none. */
  over: Status | null;
}

/** @param onDrop  Has to stay the same, or a drag would go on with an old one. */
export function useCardDrag<T extends ShownTask>(onDrop: (task: T, to: Status) => void) {
  const [dragged, setDragged] = useState<Dragged | null>(null);
  const cancel = useRef<(() => void) | null>(null);
  useEffect(() => () => cancel.current?.(), []);

  const onPointerDown = useCallback(
    (event: ReactPointerEvent, task: T) => {
      cancel.current?.();
      const item = event.currentTarget.closest("li");
      const scroller = event.currentTarget.closest<HTMLElement>("[data-board]");
      if (!(item && scroller)) {
        return;
      }
      let over: Status | null | undefined;
      cancel.current = startMouseDrag(event, {
        item,
        scroller,
        axis: "x",
        edge: 48,
        ghostClassName: "",
        onOver({ x, y }) {
          const column = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-column]");
          const status = STATUSES.find((status) => status === column?.dataset.column) ?? null;
          const next = status === task.status ? null : status;
          if (next !== over) {
            setDragged({ taskId: task._id, over: next });
          }
          over = next;
        },
        onEnd(isDrop) {
          setDragged(null);
          if (isDrop && over) {
            onDrop(task, over);
          }
        },
      });
    },
    [onDrop],
  );

  return { dragged, onPointerDown };
}
