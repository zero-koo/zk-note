/**
 * Moving a 태스크 of the 캘린더 to another day, by a drag or by the button of
 * its row, and back (zk-note#168). It goes through the outbox as any change of
 * a 기한 does (ADR-0026), so it shows at once and works out of the server's reach.
 */

import { type PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from "react";
import { useOutboxLock } from "~/lib/connection.tsx";
import { known } from "~/lib/known.ts";
import { localDate } from "~/lib/local-date.ts";
import type { Id } from "../../../convex/_generated/dataModel.js";
import { useNewIds } from "../drafts/new-ids.ts";
import { useTaskEdits } from "../drafts/use-task-edits.ts";
import { SCREEN_SCROLLER } from "../layout/screen.ts";
import { dayInList } from "../tasks/task-groups.ts";
import { type Notice, newNotice } from "../tasks/UndoNotice.tsx";
import { startItemDrag, useHeldItems } from "../ui/item-drag.ts";
import type { CalendarTask } from "./use-calendar.ts";

/** A finger held still wavers less than this. */
const LEAVES_PX = 10;

interface Move {
  task: CalendarTask;
  to: string;
}

export interface DayMoves {
  notice: Notice | null;
  dismiss: () => void;
  move: (task: CalendarTask, to: string) => void;
  drag: TaskDrag;
}

/** What a 태스크 drawn on the 캘린더 needs to be dragged from there. */
export interface TaskDrag {
  /** The 태스크 being dragged, and the day it would go to. Null over its own, or none. */
  dragged: { taskId: Id<"tasks">; over: string | null } | null;
  /** Undefined while a 기한 cannot be changed. */
  onPointerDown: ((event: ReactPointerEvent<HTMLElement>, task: CalendarTask) => void) | undefined;
}

const toDay = (to: string, today: string) => (to === today ? "오늘로" : `${dayInList(to, today)}요일로`);

/**
 * @param tasks  Those of the days that are loaded, or undefined until they are.
 * @param isOld  Whether they are what this device kept, not told by the server yet.
 * @param isLoaded  Whether a day is one of them.
 * @param onMoved  Called after each move that is not one back.
 */
export function useDayMoves(
  tasks: readonly CalendarTask[] | undefined,
  isOld: boolean,
  isLoaded: (date: string) => boolean,
  onMoved: () => void,
): DayMoves {
  const taskEdits = useTaskEdits();
  const { idOf } = useNewIds();
  const lock = useOutboxLock(isOld);
  /** The last move, or that it was taken back (`moved` null). */
  const [last, setLast] = useState<{ notice: Notice; moved: Move | null } | null>(null);

  const move = (task: CalendarTask, to: string) => {
    if (task.dueDate === to) {
      return;
    }
    taskEdits.setDueDate(task, to);
    const day = toDay(to, localDate(new Date()));
    setLast({ notice: newNotice(`기한을 ${day} 옮겼습니다.`), moved: { task, to } });
    onMoved();
  };
  const undo = ({ task, to }: Move) => {
    const _id = idOf(task._id);
    const now = tasks?.find((each) => each._id === _id);
    // Changed again since, or put in the 휴지통: that is the later wish. Of a day not loaded the server tells, and asks.
    const isChanged = now ? now.dueDate !== to || now.dueTime !== task.dueTime : tasks !== undefined && isLoaded(to);
    if (!isChanged) {
      taskEdits.setDueDate({ ...(now ?? task), _id, dueDate: to }, task.dueDate);
    }
    const text = isChanged ? "그사이 바뀌어 그대로 두었습니다." : "원래 기한으로 되돌렸습니다.";
    setLast({ notice: newNotice(text), moved: null });
  };

  const moved = last?.moved;
  return {
    notice: last && { ...last.notice, ...(moved && { undo: () => undo(moved) }) },
    dismiss: () => setLast(null),
    move,
    drag: useTaskDrag(move, lock.disabled === true),
  };
}

function useTaskDrag(onDrop: (task: CalendarTask, to: string) => void, isLocked: boolean): TaskDrag {
  const [dragged, setDragged] = useState<TaskDrag["dragged"]>(null);
  const cancel = useRef<(() => void) | null>(null);
  useEffect(() => () => cancel.current?.(), []);
  useHeldItems();

  const onPointerDown = (event: ReactPointerEvent<HTMLElement>, task: CalendarTask) => {
    cancel.current?.();
    const start = { x: event.clientX, y: event.clientY };
    /** Let go where it was lifted it stays, though the day under the sheet it is from is there now. */
    let hasLeft = false;
    let over: string | null | undefined;
    cancel.current = startItemDrag(event, {
      item: event.currentTarget,
      scroller: known(document.querySelector<HTMLElement>(SCREEN_SCROLLER), "the screen's scroller"),
      axis: "y",
      edge: 48,
      liftsOnHold: true,
      ghostClassName: "max-w-[280px] rounded-md bg-surface px-[8px] py-[4px]",
      onOver({ x, y }) {
        hasLeft ||= Math.hypot(x - start.x, y - start.y) > LEAVES_PX;
        const date = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-date]")?.dataset.date ?? null;
        const next = hasLeft && date !== task.dueDate ? date : null;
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
  };
  return { dragged, onPointerDown: isLocked ? undefined : onPointerDown };
}
