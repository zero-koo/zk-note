/**
 * Moving the 기한 of several 태스크 at once, and all of them back at once
 * (zk-note#166). Each goes through the outbox as an edit of its own, so it is
 * saved, sent late and asked about exactly as one moved by hand (ADR-0026).
 */

import { useState } from "react";
import { localDate } from "~/lib/local-date.ts";
import type { Doc } from "../../../convex/_generated/dataModel.js";
import { useNewIds } from "../drafts/new-ids.ts";
import { useTaskEdits } from "../drafts/use-task-edits.ts";
import { dueLabel } from "./task-groups.ts";
import { type Notice, newNotice } from "./UndoNotice.tsx";

type Task = Doc<"tasks">;

interface DueMoves {
  notice: Notice | null;
  move: (tasks: readonly Task[], to: string) => void;
  dismiss: () => void;
}

/** @param shown  Every 태스크 outside the 휴지통, as the screen has it now. */
export function useDueMoves(shown: readonly Task[]): DueMoves {
  const taskEdits = useTaskEdits();
  const { idOf } = useNewIds();
  /** The last move, or that it was taken back (`moved` null). */
  const [last, setLast] = useState<{ notice: Notice; moved: { tasks: readonly Task[]; to: string } | null } | null>(null);

  const undo = ({ tasks, to }: { tasks: readonly Task[]; to: string }) => {
    const now = new Map(shown.map((task) => [task._id, task]));
    let back = 0;
    for (const { _id, dueDate = null } of tasks) {
      const task = now.get(idOf(_id));
      // Changed again since, or put in the 휴지통: that is the later wish.
      if (task?.dueDate === to) {
        taskEdits.setDueDate(task, dueDate);
        back += 1;
      }
    }
    const left = tasks.length - back;
    const text = [
      back > 0 && `${back}개를 원래 기한으로 되돌렸습니다.`,
      left > 0 && `${left}개는 그사이 바뀌어 그대로 두었습니다.`,
    ];
    setLast({ notice: newNotice(text.filter(Boolean).join(" ")), moved: null });
  };

  const moved = last?.moved;
  return {
    notice: last && { ...last.notice, ...(moved && { undo: () => undo(moved) }) },
    move(tasks, to) {
      for (const task of tasks) {
        taskEdits.setDueDate(task, to);
      }
      const today = localDate(new Date());
      const day = to === today ? "오늘로" : `${dueLabel(to, today)}요일로`;
      setLast({ notice: newNotice(`${tasks.length}개를 ${day} 옮겼습니다.`), moved: { tasks, to } });
    },
    dismiss: () => setLast(null),
  };
}
