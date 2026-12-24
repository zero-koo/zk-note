/**
 * Turning a 태스크's checkbox into a 단순 체크박스 (ADR-0032). What the checkbox
 * shows stays on the line; the 태스크 goes to the 휴지통 with the rest. When
 * there is a rest, or another checkbox of the 태스크, the 사용자 is asked first.
 */
import { useState, type ReactElement } from "react";
import { useConvex } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import type { Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { SLOW_MS, useConnection } from "~/lib/connection";
import { taskToPlain } from "~/lib/editor/plain-checkbox";
import { checkboxAt } from "~/lib/editor/task-status";
import { BUTTON } from "../layout/ui";
import { useTrashTask } from "../tasks/trash";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "../ui/alert-dialog";

/** What becomes of a 태스크 whose checkbox is changed, beyond its title and tick. */
interface Outcome {
  /** Stays in the 노트. */
  stays: string[];
  /** Goes to the 휴지통. */
  goes: string[];
  /** 하위 태스크, in the line or not. They stay 태스크. */
  children: number;
  /** Its other checkboxes, which will show a 삭제된 태스크. */
  elsewhere: number;
}

interface Asked {
  taskId: Id<"tasks">;
  anchor: HTMLElement;
}

type State =
  | { kind: "idle" }
  | { kind: "asking"; asked: Asked; outcome: Outcome }
  /** `isChanged`: the line is, and the 태스크 is still in the lists. */
  | { kind: "failed"; isChanged: boolean };

/** @param isInDetail  The editor holds a 태스크 상세, whose checkboxes the count of 노트 leaves out. */
export function useToPlain(
  editor: Editor | null,
  isInDetail: boolean,
): { toPlain: (asked: Asked) => void; dialog: ReactElement } {
  const convex = useConvex();
  const trashTask = useTrashTask();
  const { isReachable } = useConnection();
  const [state, setState] = useState<State>({ kind: "idle" });
  const close = () => setState({ kind: "idle" });
  const find = ({ anchor }: Asked) => (editor && !editor.isDestroyed ? checkboxAt(editor.view, anchor) : null);

  const change = async (asked: Asked) => {
    close();
    const box = find(asked);
    if (!editor || !box) return;
    // The line first: a checkbox of a 태스크 in the 휴지통 takes no edit.
    taskToPlain(editor, box.pos);
    if (!(await trashTask(asked.taskId))) setState({ kind: "failed", isChanged: true });
  };

  const toPlain = async (asked: Asked) => {
    const { taskId } = asked;
    try {
      if (!isReachable) throw new Error("The server is out of reach");
      const [view, events, notes] = await inTime(
        Promise.all([
          convex.query(api.tasks.get, { taskId }),
          convex.query(api.taskEvents.list, { taskId }),
          convex.query(api.tasks.references, { taskId }),
        ]),
      );
      const box = find(asked);
      if (!editor || !box || !view) return;
      const comments = events.filter(({ kind }) => kind === "comment").length;
      const otherNotes = isInDetail ? notes : Math.max(0, notes - 1);
      const elsewhere = otherNotes + countOf(editor.state.doc, taskId) - 1;
      const outcome = outcomeOf(view, { hasDetail: hasDetail(box.item), comments, elsewhere });
      if (outcome.stays.length + outcome.goes.length + outcome.children + outcome.elsewhere === 0) await change(asked);
      else setState({ kind: "asking", asked, outcome });
    } catch {
      setState({ kind: "failed", isChanged: false });
    }
  };

  return {
    toPlain: (asked) => void toPlain(asked),
    dialog: (
      <AlertDialog open={state.kind !== "idle"} onOpenChange={(open) => !open && close()}>
        <AlertDialogContent>
          {state.kind === "asking" && (
            <>
              <AlertDialogTitle>단순 체크박스로 바꿀까요?</AlertDialogTitle>
              <AlertDialogDescription render={<div />} className="flex flex-col gap-[8px]">
                <p>태스크는 휴지통으로 가고 30일 뒤 완전히 지워집니다. 그 전에 복원하면 태스크 목록으로 돌아옵니다.</p>
                <p>이 줄에 남는 것: {["제목", "체크", ...state.outcome.stays].join(", ")}</p>
                {state.outcome.goes.length > 0 && <p>휴지통으로 가는 것: {state.outcome.goes.join(", ")}</p>}
                {state.outcome.children > 0 && <p>하위 태스크 {state.outcome.children}개는 태스크로 남습니다.</p>}
                {state.outcome.elsewhere > 0 && (
                  <p>다른 곳에 있는 이 태스크의 체크박스 {state.outcome.elsewhere}개는 삭제된 태스크로 흐리게 보입니다.</p>
                )}
              </AlertDialogDescription>
              <div className="mt-[20px] flex justify-end gap-[8px]">
                <AlertDialogClose className={BUTTON}>취소</AlertDialogClose>
                <button type="button" onClick={() => void change(state.asked)} className={`${BUTTON} font-semibold`}>
                  바꾸기
                </button>
              </div>
            </>
          )}
          {state.kind === "failed" && (
            <>
              <AlertDialogTitle>
                {state.isChanged ? "태스크를 휴지통으로 옮기지 못했습니다" : "단순 체크박스로 바꾸지 못했습니다"}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {state.isChanged
                  ? "이 줄은 단순 체크박스가 됐고 태스크는 태스크 목록에 남아 있습니다. 필요 없으면 거기서 휴지통으로 옮겨 주세요."
                  : "바뀐 것은 없습니다. 연결을 확인한 뒤 다시 해 주세요."}
              </AlertDialogDescription>
              <div className="mt-[20px] flex justify-end">
                <AlertDialogClose className={BUTTON}>닫기</AlertDialogClose>
              </div>
            </>
          )}
        </AlertDialogContent>
      </AlertDialog>
    ),
  };
}

function outcomeOf(
  { task, children }: NonNullable<FunctionReturnType<typeof api.tasks.get>>,
  { hasDetail, comments, elsewhere }: { hasDetail: boolean; comments: number; elsewhere: number },
): Outcome {
  const counted = (name: string, count: number) => (count > 0 ? [`${name} ${count}개`] : []);
  return {
    stays: hasDetail ? ["상세"] : [],
    children: children.length,
    goes: [
      ...(task.number === undefined ? [] : [`번호 #${task.number}`]),
      ...(task.dueDate ? ["기한"] : []),
      ...counted("댓글", comments),
      ...counted("완료 조건", task.criteria?.length ?? 0),
      ...counted("링크", task.links?.length ?? 0),
    ],
    elsewhere,
  };
}

const hasDetail = (item: ProseMirrorNode) =>
  item.children.slice(1).some((block) => !block.isTextblock || block.content.size > 0);

function countOf(doc: ProseMirrorNode, taskId: Id<"tasks">): number {
  let count = 0;
  doc.descendants((node) => {
    if (node.type.name === "taskItem" && node.attrs.taskId === taskId) count++;
  });
  return count;
}

/** Convex holds a question until it is connected. Answered much later, the change would be a surprise. */
function inTime<T>(answer: Promise<T>): Promise<T> {
  return Promise.race([
    answer,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error("The server did not answer")), SLOW_MS)),
  ]);
}
