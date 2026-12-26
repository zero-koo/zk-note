/**
 * Changing several 태스크 at once, and all of them back at once (zk-note#166,
 * #167). Their 상태 and 기한 and the 휴지통 go through the outbox, an edit for
 * each, so each is saved, sent late and asked about exactly as one changed by
 * hand (ADR-0026). Their 프로젝트 and 태그 go to the server in one
 * transaction: all are changed or none, but for those it names.
 */

import { useMutation } from "convex/react";
import type { FunctionArgs } from "convex/server";
import { useState } from "react";
import { localDate } from "~/lib/local-date.ts";
import { api } from "../../../convex/_generated/api.js";
import type { Doc, Id } from "../../../convex/_generated/dataModel.js";
import type { Status } from "../../../convex/taskStatus.ts";
import { useNewIds } from "../drafts/new-ids.ts";
import { useTaskEdits } from "../drafts/use-task-edits.ts";
import { STATUS_LABEL } from "./labels.ts";
import { dayInList } from "./task-groups.ts";
import { withRo } from "./timeline.ts";
import { useTaskTrash } from "./trash.ts";
import { type Notice, newNotice } from "./UndoNotice.tsx";

type Task = Doc<"tasks">;
type ServerChanges = FunctionArgs<typeof api.tasksTogether.apply>["changes"];

/** Takes the last change back, given how each 태스크 of it is by then. */
type Undo = (now: (task: Task) => Task | undefined) => void;

export interface Together {
  notice: Notice | null;
  dismiss: () => void;
  /** Whether the server is yet to answer the last change. */
  isSaving: boolean;
  setStatus: (tasks: readonly Task[], to: Status) => void;
  /** `to` null takes the 기한 away, and the 반복 with it. */
  setDueDate: (tasks: readonly Task[], to: string | null) => void;
  trash: (tasks: readonly Task[]) => void;
  setProject: (tasks: readonly Task[], to: Pick<Doc<"projects">, "_id" | "name"> | null) => void;
  setTag: (tasks: readonly Task[], tag: string, isOn: boolean) => void;
}

const sentences = (...all: (string | false)[]) => all.filter(Boolean).join(" ");
const SAME = "바뀐 것이 없습니다. 이미 모두 그렇습니다.";
const alreadySo = (n: number) => n > 0 && `${n}개는 이미 그렇습니다.`;
const undone = (back: number, left: number) =>
  sentences(back > 0 && `${back}개를 되돌렸습니다.`, left > 0 && `${left}개는 그사이 바뀌어 그대로 두었습니다.`);

/** @param shown  Every 태스크 outside the 휴지통, as the screen has it now. */
export function useTogether(shown: readonly Task[]): Together {
  const taskEdits = useTaskEdits();
  const { trash, restore } = useTaskTrash();
  const applyOnServer = useMutation(api.tasksTogether.apply);
  const { idOf } = useNewIds();
  const [isSaving, setIsSaving] = useState(false);
  /** What was done last, and what takes it back unless it was. */
  const [last, setLast] = useState<{ notice: Omit<Notice, "undo">; undo?: Undo } | null>(null);
  const say = (text: string, undo?: Undo) => setLast({ notice: newNotice(text), undo });
  const sayOfServer = (text: string, undo?: Undo) => setLast({ notice: { ...newNotice(text), needsServer: true }, undo });

  /** `putBack` answers false for one changed again since, or put in the 휴지통: that is the later wish. */
  const saidOf = (
    picked: readonly Task[],
    changed: readonly Task[],
    said: string,
    putBack: (was: Task, now: Task | undefined) => boolean,
  ) => {
    if (changed.length === 0) {
      say(SAME);
      return;
    }
    say(sentences(said, alreadySo(picked.length - changed.length)), (find) => {
      const back = changed.filter((was) => putBack(was, find(was))).length;
      say(undone(back, changed.length - back));
    });
  };

  /** @param undo  What the changes themselves take back, to be tried again if they fail. */
  const onServer = async (
    changes: ServerChanges,
    tell: (result: { undo: ServerChanges; left: Id<"tasks">[] }) => void,
    undo?: Undo,
  ) => {
    setIsSaving(true);
    try {
      tell(await applyOnServer({ changes }));
    } catch {
      sayOfServer("바꾸지 못했습니다. 바뀐 것은 없습니다.", undo);
    } finally {
      setIsSaving(false);
    }
  };
  const changeOnServer = (
    tasks: readonly Task[],
    change: ServerChanges[number]["change"],
    said: (count: number) => string,
  ) => {
    const changes = tasks.map((task) => ({ taskId: idOf(task._id), change }));
    void onServer(changes, ({ undo, left }) => {
      const same = tasks.length - undo.length - left.length;
      if (same === tasks.length) {
        say(SAME);
        return;
      }
      const text = sentences(
        undo.length > 0 && said(undo.length),
        alreadySo(same),
        left.length > 0 && `${left.length}개는 바꾸지 못했습니다.`,
      );
      const takeBack = () =>
        void onServer(undo, (result) => say(undone(undo.length - result.left.length, result.left.length)), takeBack);
      sayOfServer(text, undo.length === 0 ? undefined : takeBack);
    });
  };

  const undoLast = last?.undo;
  const now = (task: Task) => shown.find(({ _id }) => _id === idOf(task._id));
  return {
    notice: last && { ...last.notice, ...(undoLast && !isSaving && { undo: () => undoLast(now) }) },
    dismiss: () => setLast(null),
    isSaving,
    setStatus(tasks, to) {
      const changed = tasks.filter(({ status }) => status !== to);
      for (const task of changed) {
        taskEdits.setStatus(task, to);
      }
      saidOf(tasks, changed, `${changed.length}개를 ${withRo(STATUS_LABEL[to])} 바꿨습니다.`, (was, task) => {
        if (task?.status !== to) {
          return false;
        }
        taskEdits.setStatus(task, was.status, was.closedReason === "duplicate" ? { of: was.duplicateOf ?? null } : undefined);
        return true;
      });
    },
    setDueDate(tasks, to) {
      const changed = tasks.filter(({ dueDate = null }) => dueDate !== to);
      for (const task of changed) {
        taskEdits.setDueDate(task, to);
      }
      const today = localDate(new Date());
      const day = to !== null && (to === today ? "오늘로" : `${dayInList(to, today)}요일로`);
      const said = day ? `${changed.length}개를 ${day} 옮겼습니다.` : `${changed.length}개의 기한을 없앴습니다.`;
      saidOf(tasks, changed, said, (was, task) => {
        if (!task || (task.dueDate ?? null) !== to || task.dueTime !== (to === null ? undefined : was.dueTime)) {
          return false;
        }
        taskEdits.setDueDate(task, was.dueDate ?? null, to === null ? was : undefined);
        return true;
      });
    },
    trash(tasks) {
      for (const task of tasks) {
        trash(task);
      }
      saidOf(tasks, tasks, `${tasks.length}개를 휴지통으로 옮겼습니다.`, (was, task) => {
        if (task) {
          return false;
        }
        restore({ ...was, _id: idOf(was._id) });
        return true;
      });
    },
    setProject: (tasks, to) =>
      changeOnServer(tasks, { kind: "project", to: to?._id ?? null }, (count) =>
        to ? `${count}개를 ${to.name} 프로젝트로 옮겼습니다.` : `${count}개를 프로젝트에서 뺐습니다.`,
      ),
    setTag: (tasks, tag, isOn) =>
      changeOnServer(tasks, { kind: "tags", add: isOn ? [tag] : [], remove: isOn ? [] : [tag] }, (count) =>
        isOn ? `${count}개에 #${tag} 태그를 달았습니다.` : `${count}개에서 #${tag} 태그를 뗐습니다.`,
      ),
  };
}
