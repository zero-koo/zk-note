/**
 * Turning blocks into another kind. A 태스크 turned into anything else goes to
 * the 휴지통 (ADR-0032): what it shows stays, and when there is more to it, or
 * another checkbox of it, the 사용자 is asked first.
 */

import type { Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { useConvex } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { type ReactElement, useState } from "react";
import { SLOW_MS, useConnection, useEditLock } from "~/lib/connection.tsx";
import { isLocalId } from "~/lib/drafts/names.ts";
import { convertBlocks, follow, tasksLost } from "~/lib/editor/block-menu.ts";
import { isTask, type Row } from "~/lib/editor/blocks.ts";
import type { BlockKind } from "~/lib/editor/kinds.ts";
import { api } from "../../../convex/_generated/api.js";
import type { Doc, Id } from "../../../convex/_generated/dataModel.js";
import { docTaskIds, parseDetail } from "../../../convex/noteDoc.ts";
import { useDrafts } from "../drafts/drafts-context.ts";
import { useNewIds, whenNamed } from "../drafts/new-ids.ts";
import { BUTTON } from "../layout/ui.ts";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "../ui/alert-dialog.tsx";
import { intoKind } from "./block-kinds.ts";

/** What becomes of 태스크 whose checkboxes are changed, beyond what stays in their lines. */
interface Outcome {
  /** A 상세 stays, in the lines or under them. */
  hasDetail: boolean;
  /** What goes to the 휴지통 with them, and how many where it is counted. */
  goes: ReadonlyMap<string, number | null>;
  /** 하위 태스크, in the lines or not. They stay 태스크. */
  children: number;
  /** One has other checkboxes, which will show a 삭제된 태스크. */
  isElsewhere: boolean;
}

const losesNothing = ({ hasDetail, goes, children, isElsewhere }: Outcome) =>
  !hasDetail && goes.size === 0 && children === 0 && !isElsewhere;

/** What the server knows of a 태스크 that is to go. */
interface Found {
  view: NonNullable<FunctionReturnType<typeof api.tasks.get>>;
  events: FunctionReturnType<typeof api.taskEvents.list>;
  /** How many 노트 have a checkbox of it. */
  notes: number;
  /** Another 노트 has one in a body not yet saved, which the server cannot tell. */
  isUnsavedElsewhere: boolean;
  parent?: Doc<"tasks">;
}

type State =
  | { kind: "idle" }
  | { kind: "asking"; into: BlockKind; count: number; outcome: Outcome; answer: (isSure: boolean) => void }
  | { kind: "failed"; into: BlockKind };

/** What an editor holds: the body of a 노트, the 상세 of a 태스크, or a 템플릿, which has no 태스크. */
export type EditorSubject = { noteId: Id<"notes"> } | { detailOf: Id<"tasks"> } | { templateId: Id<"noteTemplates"> };

export function useConvert(
  editor: Editor | null,
  shows: EditorSubject,
): { convert: (rows: readonly Row[], into: BlockKind) => void; dialog: ReactElement } {
  const convex = useConvex();
  const { outbox } = useDrafts();
  const { isReachable } = useConnection();
  const [state, setState] = useState<State>({ kind: "idle" });
  const close = () => (state.kind === "asking" ? state.answer(false) : setState({ kind: "idle" }));

  const isTaskOf = ({ attrs }: ProseMirrorNode, taskId: Id<"tasks">) =>
    attrs.taskId !== null && outbox.idOf(attrs.taskId as Id<"tasks">) === taskId;

  const look = async (id: Id<"tasks">): Promise<Found> => {
    // Convex would hold the questions until there is a connection.
    if (!isReachable) {
      throw new Error("The server is out of reach");
    }
    // One made a moment ago is still on its way to the server.
    const taskId = await whenNamed(outbox, id, SLOW_MS);
    const ownNote = "noteId" in shows ? outbox.idOf(shows.noteId) : null;
    // Read before the server is asked: it may take them in meanwhile.
    const isUnsavedElsewhere = outbox.notesShowing(taskId).some((noteId) => noteId !== ownNote);
    const [view, events, notes] = await Promise.all([
      convex.query(api.tasks.get, { taskId }),
      convex.query(api.taskEvents.list, { taskId }),
      convex.query(api.tasks.references, { taskId }),
    ]);
    if (!view) {
      throw new Error("There is no such task");
    }
    const parent = view.parent ? await convex.query(api.tasks.get, { taskId: view.parent._id }) : null;
    return { view, events, notes, isUnsavedElsewhere, parent: parent?.task };
  };

  const convert = async (rows: readonly Row[], into: BlockKind) => {
    if (!editor) {
      return;
    }
    const idsIn = (those: readonly Row[]) =>
      tasksLost(those, into).map(({ node }) => outbox.idOf(node.attrs.taskId as Id<"tasks">));
    const ids = idsIn(rows);
    if (ids.length === 0) {
      convertBlocks(editor, rows, into, []);
      return;
    }
    const taskIds = [...new Set(ids)];
    const followed = follow(editor, rows);
    // The editor may have closed or locked since, or the blocks may be others.
    const now = () => {
      const current = editor.isEditable ? followed.rows() : null;
      return current && idsIn(current).join() === ids.map(outbox.idOf).join() ? current : null;
    };
    try {
      const found = await inTime(Promise.all(taskIds.map(look))).catch(() => null);
      if (!found) {
        return setState({ kind: "failed", into });
      }
      const shown = now();
      if (!shown) {
        return;
      }
      const outcome = together(found.map((one) => outcomeOf(one, editor.state.doc, shown, idsIn(shown))));
      if (!losesNothing(outcome)) {
        const isSure = await new Promise<boolean>((answer) =>
          setState({ kind: "asking", into, count: taskIds.length, outcome, answer }),
        );
        setState({ kind: "idle" });
        if (!isSure) {
          return;
        }
      }
      const still = now();
      if (!still) {
        return;
      }
      convertBlocks(
        editor,
        still,
        into,
        found.map(({ view }) => view.task),
      );
      editor.view.focus();
    } finally {
      followed.stop();
    }
  };

  /** @param ids  Of the 태스크 among the blocks, one for each checkbox. */
  const outcomeOf = (
    { view, events, notes, isUnsavedElsewhere, parent }: Found,
    doc: ProseMirrorNode,
    rows: readonly Row[],
    ids: readonly Id<"tasks">[],
  ): Outcome => {
    const taskId = view.task._id;
    // Where this editor shows it: under which 태스크, or null for the 노트 itself.
    const shown = holdersOf(doc, (node) => isTaskOf(node, taskId), "detailOf" in shows ? shows.detailOf : null);
    const isInParent =
      parent !== undefined && !shown.includes(parent._id) && docTaskIds(parseDetail(parent.detail ?? "")).includes(taskId);
    return {
      hasDetail: rows.some(({ node }) => isTaskOf(node, taskId) && holdsDetail(node)),
      goes: goesOf(view, events.filter(({ kind }) => kind === "comment").length),
      children: view.children.length,
      isElsewhere:
        shown.length > ids.filter((id) => id === taskId).length ||
        notes > (shown.includes(null) ? 1 : 0) ||
        isUnsavedElsewhere ||
        isInParent,
    };
  };

  return {
    convert: (rows, into) => void convert(rows, into),
    dialog: (
      <AlertDialog open={state.kind !== "idle"} onOpenChange={(open) => !open && close()}>
        <AlertDialogContent>
          {state.kind === "asking" && (
            <>
              <AlertDialogTitle>{intoKind(state.into)} 바꿀까요?</AlertDialogTitle>
              <AlertDialogDescription render={<div />} className="flex flex-col gap-[8px]">
                <p>
                  태스크{state.count > 1 && ` ${state.count}개`}는 휴지통으로 가고 30일 뒤 완전히 지워집니다. 그 전에 복원하면
                  태스크 목록으로 돌아옵니다.
                </p>
                <p>
                  {state.count > 1 ? "이 자리" : "이 줄"}에 남는 것: 제목{state.into === "plainCheckbox" && ", 체크"}
                  {state.outcome.hasDetail ? ", 상세" : null}
                </p>
                {state.outcome.goes.size > 0 && (
                  <p>
                    휴지통으로 가는 것:{" "}
                    {[...state.outcome.goes]
                      .map(([name, count]) => (count === null ? name : `${name} ${count}개`))
                      .join(", ")}
                  </p>
                )}
                {state.outcome.children > 0 && <p>하위 태스크 {state.outcome.children}개는 태스크로 남습니다.</p>}
                {state.outcome.isElsewhere ? <p>다른 곳에서는 이 태스크가 삭제된 태스크로 흐리게 보입니다.</p> : null}
              </AlertDialogDescription>
              <div className="mt-[20px] flex justify-end gap-[8px]">
                <AlertDialogClose className={BUTTON}>취소</AlertDialogClose>
                <button type="button" onClick={() => state.answer(true)} className={`${BUTTON} font-semibold`}>
                  바꾸기
                </button>
              </div>
            </>
          )}
          {state.kind === "failed" && (
            <>
              <AlertDialogTitle>{intoKind(state.into)} 바꾸지 못했습니다</AlertDialogTitle>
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

function goesOf({ task, blockers }: Found["view"], comments: number): Outcome["goes"] {
  const all: [string, number | null, boolean?][] = [
    [`번호 #${task.number}`, null, task.number !== undefined],
    ["기한", null, Boolean(task.dueDate)],
    ["종류", null, Boolean(task.kind)],
    ["태그", task.tags.length],
    ["댓글", comments],
    ["완료 조건", task.criteria?.length ?? 0],
    ["선행 작업", blockers.length],
    ["링크", task.links?.length ?? 0],
  ];
  return new Map(all.flatMap(([name, count, isThere = count !== 0]) => (isThere ? [[name, count]] : [])));
}

/** What becomes of all of them. */
function together(outcomes: readonly Outcome[]): Outcome {
  const goes = new Map<string, number | null>();
  for (const [name, count] of outcomes.flatMap((outcome) => [...outcome.goes])) {
    goes.set(name, count === null ? null : count + (goes.get(name) ?? 0));
  }
  return {
    hasDetail: outcomes.some(({ hasDetail }) => hasDetail),
    goes,
    children: outcomes.reduce((sum, { children }) => sum + children, 0),
    isElsewhere: outcomes.some(({ isElsewhere }) => isElsewhere),
  };
}

const holdsDetail = (item: ProseMirrorNode) =>
  item.children.slice(1).some((block) => !block.isTextblock || block.content.size > 0);

/** Of each checkbox in `node` that `is` one of the 태스크, the 태스크 whose 상세 it is in, or `holder` for one in none. */
function holdersOf(node: ProseMirrorNode, is: (item: ProseMirrorNode) => boolean, holder: string | null): (string | null)[] {
  if (!isTask(node)) {
    return node.children.flatMap((child) => holdersOf(child, is, holder));
  }
  const inside = node.children.flatMap((child) => holdersOf(child, is, node.attrs.taskId as string | null));
  return is(node) ? [holder, ...inside] : inside;
}

/** Only the server knows all a 태스크 has to lose, and nothing of one it has not made. */
export function useLoseLock(taskIds: readonly string[]): ReturnType<typeof useEditLock> {
  const { isOffline } = useConnection();
  const { idOf } = useNewIds();
  return useEditLock(isOffline || taskIds.some((id) => isLocalId(idOf(id as Id<"tasks">))));
}

/** Convex holds a question until it is connected. Answered much later, the change would be a surprise. */
function inTime<T>(answer: Promise<T>): Promise<T> {
  return Promise.race([
    answer,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error("The server did not answer")), SLOW_MS)),
  ]);
}
