/**
 * Turning a 태스크 in a body into a 체크박스 (ADR-0032). What the 태스크
 * shows stays on the line; the 태스크 goes to the 휴지통 with the rest. When
 * there is a rest, or another checkbox of the 태스크, the 사용자 is asked first.
 */
import { useState, type ReactElement } from "react";
import { useConvex } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import type { Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { api } from "../../../convex/_generated/api";
import type { Doc, Id } from "../../../convex/_generated/dataModel";
import { docTaskIds, parseDetail } from "../../../convex/noteDoc";
import { SLOW_MS, useConnection } from "~/lib/connection";
import { taskToPlain } from "~/lib/editor/plain-checkbox";
import { checkboxAt } from "~/lib/editor/task-status";
import { BUTTON } from "../layout/ui";
import { useDrafts } from "../drafts/DraftsProvider";
import { useTaskTrash } from "../tasks/trash";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "../ui/alert-dialog";

/** What becomes of a 태스크 whose checkbox is changed, beyond its title and tick. */
interface Outcome {
  /** Its 상세 stays in the line. */
  hasDetail: boolean;
  /** What goes to the 휴지통 with it. */
  goes: string[];
  /** 하위 태스크, in the line or not. They stay 태스크. */
  children: number;
  /** It has other checkboxes, which will show a 삭제된 태스크. */
  isElsewhere: boolean;
}

const losesNothing = ({ hasDetail, goes, children, isElsewhere }: Outcome) =>
  !hasDetail && goes.length === 0 && children === 0 && !isElsewhere;

/** What the editor holds: the body of a 노트, or the 상세 of a 태스크. */
export type EditorSubject = { noteId: Id<"notes"> } | { detailOf: Id<"tasks"> };

interface Asked {
  taskId: Id<"tasks">;
  anchor: HTMLElement;
}

type State = { kind: "idle" } | { kind: "asking"; asked: Asked; task: Doc<"tasks">; outcome: Outcome } | { kind: "failed" };

export function useToPlain(
  editor: Editor | null,
  shows: EditorSubject,
): { toPlain: (asked: Asked) => void; dialog: ReactElement } {
  const convex = useConvex();
  const { trash } = useTaskTrash();
  const { outbox } = useDrafts();
  const { isReachable } = useConnection();
  const [state, setState] = useState<State>({ kind: "idle" });
  const close = () => setState({ kind: "idle" });
  // The editor may have closed or locked since it was asked.
  const find = ({ anchor }: Asked) => (editor?.isEditable && !editor.isDestroyed ? checkboxAt(editor.view, anchor) : null);

  const change = (asked: Asked, task: Doc<"tasks">) => {
    close();
    const box = find(asked);
    if (!editor || !box) return;
    // The line first: a checkbox of a 태스크 in the 휴지통 takes no edit.
    taskToPlain(editor, box.pos);
    trash(task);
  };

  const look = async (taskId: Id<"tasks">) => {
    // Convex would hold the questions until there is a connection.
    if (!isReachable) throw new Error("The server is out of reach");
    const [view, events, notes] = await Promise.all([
      convex.query(api.tasks.get, { taskId }),
      convex.query(api.taskEvents.list, { taskId }),
      convex.query(api.tasks.references, { taskId }),
    ]);
    const parent = view?.parent ? await convex.query(api.tasks.get, { taskId: view.parent._id }) : null;
    return { view, events, notes, parent: parent?.task };
  };

  const toPlain = async (asked: Asked) => {
    const taskId = outbox.idOf(asked.taskId);
    const ownNote = "noteId" in shows ? outbox.idOf(shows.noteId) : null;
    // Read before the server is asked: it may take them in meanwhile.
    const isUnsavedElsewhere = outbox.notesShowing(taskId).some((noteId) => noteId !== ownNote);
    const found = await inTime(look(taskId)).catch(() => null);
    if (!found) return setState({ kind: "failed" });
    const box = find(asked);
    if (!editor || !box || !found.view) return;

    // Where this editor shows it: under which 태스크, or null for the 노트 itself.
    const shown = holdersOf(editor.state.doc, taskId, "detailOf" in shows ? shows.detailOf : null);
    const { parent } = found;
    const isInParent =
      parent !== undefined && !shown.includes(parent._id) && docTaskIds(parseDetail(parent.detail ?? "")).includes(taskId);
    const outcome: Outcome = {
      hasDetail: hasDetail(box.item),
      goes: goesOf(found.view, found.events.filter(({ kind }) => kind === "comment").length),
      children: found.view.children.length,
      isElsewhere: shown.length > 1 || isUnsavedElsewhere || found.notes > (shown.includes(null) ? 1 : 0) || isInParent,
    };
    const { task } = found.view;
    if (losesNothing(outcome)) change(asked, task);
    else setState({ kind: "asking", asked, task, outcome });
  };

  return {
    toPlain: (asked) => void toPlain(asked),
    dialog: (
      <AlertDialog open={state.kind !== "idle"} onOpenChange={(open) => !open && close()}>
        <AlertDialogContent>
          {state.kind === "asking" && (
            <>
              <AlertDialogTitle>체크박스로 바꿀까요?</AlertDialogTitle>
              <AlertDialogDescription render={<div />} className="flex flex-col gap-[8px]">
                <p>태스크는 휴지통으로 가고 30일 뒤 완전히 지워집니다. 그 전에 복원하면 태스크 목록으로 돌아옵니다.</p>
                <p>이 줄에 남는 것: 제목, 체크{state.outcome.hasDetail && ", 상세"}</p>
                {state.outcome.goes.length > 0 && <p>휴지통으로 가는 것: {state.outcome.goes.join(", ")}</p>}
                {state.outcome.children > 0 && <p>하위 태스크 {state.outcome.children}개는 태스크로 남습니다.</p>}
                {state.outcome.isElsewhere && <p>다른 곳에서는 이 태스크가 삭제된 태스크로 흐리게 보입니다.</p>}
              </AlertDialogDescription>
              <div className="mt-[20px] flex justify-end gap-[8px]">
                <AlertDialogClose className={BUTTON}>취소</AlertDialogClose>
                <button type="button" onClick={() => change(state.asked, state.task)} className={`${BUTTON} font-semibold`}>
                  바꾸기
                </button>
              </div>
            </>
          )}
          {state.kind === "failed" && (
            <>
              <AlertDialogTitle>체크박스로 바꾸지 못했습니다</AlertDialogTitle>
              <AlertDialogDescription>바뀐 것은 없습니다. 연결을 확인한 뒤 다시 해 주세요.</AlertDialogDescription>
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

function goesOf({ task, blockers }: NonNullable<FunctionReturnType<typeof api.tasks.get>>, comments: number): string[] {
  const counted = (name: string, count: number) => (count > 0 ? [`${name} ${count}개`] : []);
  return [
    ...(task.number === undefined ? [] : [`번호 #${task.number}`]),
    ...(task.dueDate ? ["기한"] : []),
    ...(task.kind ? ["종류"] : []),
    ...counted("태그", task.tags.length),
    ...counted("댓글", comments),
    ...counted("완료 조건", task.criteria?.length ?? 0),
    ...counted("선행 작업", blockers.length),
    ...counted("링크", task.links?.length ?? 0),
  ];
}

const hasDetail = (item: ProseMirrorNode) =>
  item.children.slice(1).some((block) => !block.isTextblock || block.content.size > 0);

/** Of each checkbox of the 태스크 in `node`, the 태스크 whose 상세 it is in, or `holder` for one in none. */
function holdersOf(node: ProseMirrorNode, taskId: Id<"tasks">, holder: string | null): (string | null)[] {
  if (node.type.name !== "taskItem") return node.children.flatMap((child) => holdersOf(child, taskId, holder));
  const id = node.attrs.taskId as string | null;
  const inside = node.children.flatMap((child) => holdersOf(child, taskId, id));
  return id === taskId ? [holder, ...inside] : inside;
}

/** Convex holds a question until it is connected. Answered much later, the change would be a surprise. */
function inTime<T>(answer: Promise<T>): Promise<T> {
  return Promise.race([
    answer,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error("The server did not answer")), SLOW_MS)),
  ]);
}
