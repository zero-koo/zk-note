/**
 * 「확인할 것」: edits the server did not take as they were, kept until the 사용자
 * says what becomes of each (ADR-0026). One row of the sidebar opens the list;
 * where the sidebar is not on screen, a line across the top does.
 */

import { useState, type ReactElement, type ReactNode } from "react";
import { useMutation } from "convex/react";
import { Link } from "@tanstack/react-router";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { docText, parseDetail, parseDoc, type DocNode } from "../../../convex/noteDoc";
import type { TaskChange } from "../../../convex/taskChange";
import type { Status } from "../../../convex/taskStatus";
import { useConnection, useEditLock } from "~/lib/connection";
import { useQuery } from "~/lib/query-cache";
import type { Edit, Issue, Trouble } from "~/lib/drafts/outbox";
import type { KeptValue } from "~/lib/drafts/task-change";
import { NoticeLine } from "../layout/ConnectionNotice";
import { Icon } from "../layout/icons";
import { BUTTON, COUNT, FOCUS_RING, ROW } from "../layout/ui";
import { noteName } from "../notes/note-name";
import { STATUS_LABEL } from "../tasks/labels";
import { Dialog, DialogContent, DialogTitle } from "../ui/dialog";
import { useDrafts, useOutbox } from "./DraftsProvider";

export function ToCheckRow(): ReactElement {
  return (
    <ToCheck>
      {(count, open) => (
        <div className="px-[8px] pb-[8px]">
          <button type="button" onClick={open} className={`w-full text-left ${ROW}`}>
            <Icon name="info" className="text-subtle" />
            <span className="min-w-0 flex-1 truncate">확인할 것</span>
            <span className={COUNT}>{count}</span>
          </button>
        </div>
      )}
    </ToCheck>
  );
}

export function ToCheckNotice(): ReactElement {
  return (
    <ToCheck>
      {(count, open) => (
        <NoticeLine>
          확인할 편집이 {count}개 있습니다.{" "}
          <button
            type="button"
            onClick={open}
            className={`rounded-sm underline hover:text-foreground pointer-coarse:-my-[6px] pointer-coarse:min-h-[44px] ${FOCUS_RING}`}
          >
            확인할 것 열기
          </button>
        </NoticeLine>
      )}
    </ToCheck>
  );
}

/** `children` is what opens the list, there only while there is something in it. */
function ToCheck({ children }: { children: (count: number, open: () => void) => ReactNode }): ReactElement | null {
  const issues = useOutbox((outbox) => outbox.issues());
  const [isOpen, setIsOpen] = useState(false);
  if (issues.length === 0) return null;
  return (
    <>
      {children(issues.length, () => setIsOpen(true))}
      <Dialog open={isOpen} onOpenChange={setIsOpen}>
        <DialogContent
          className="flex max-h-[min(640px,calc(100%-64px))] max-w-[min(520px,calc(100%-32px))] flex-col"
          // A link in it leads to another screen.
          onClick={(event) => (event.target as Element).closest("a") !== null && setIsOpen(false)}
        >
          <DialogTitle className="border-b px-[20px] py-[16px]">확인할 것</DialogTitle>
          <Issues issues={issues} />
        </DialogContent>
      </Dialog>
    </>
  );
}

function Issues({ issues }: { issues: readonly Issue[] }): ReactElement {
  const taskIds = [...new Set(issues.flatMap(({ edit }) => ("taskId" in edit ? edit.taskId : [])))];
  const found = useQuery(api.tasks.lookup, { taskIds });
  /** What each 태스크 is called now. An edit only knows what it was called then. */
  const taskTitles = new Map(found?.flatMap(({ taskId, task }) => (task ? [[taskId, task.title] as const] : [])));
  // An edit keeps the title its 노트 had, not whether that is a day's.
  const days = new Map(useQuery(api.dailyNotes.list)?.map(({ _id, date }) => [_id, date]));
  const nameOf = (issue: Issue) => {
    const title = targetTitle(issue, taskTitles);
    return "noteId" in issue.edit ? noteName(title, days.get(issue.edit.noteId) === title) : title;
  };
  return (
    <ul aria-label="확인할 것" className="overflow-y-auto px-[20px]">
      {issues.map((issue) => (
        <IssueItem key={issue.key} issue={issue} title={nameOf(issue)} />
      ))}
    </ul>
  );
}

function IssueItem({ issue: { key, edit, trouble }, title }: { issue: Issue; title: string }): ReactElement {
  const { outbox } = useDrafts();
  const { subject, mine } = describe(edit);
  const drop = () => outbox.drop(key);
  return (
    <li className="flex flex-col gap-[8px] border-t py-[16px] first:border-t-0">
      <p className="font-semibold">
        <TargetLink edit={edit}>{title}</TargetLink>
        <span className="ml-[8px] text-[13px] font-normal text-muted">{subject}</span>
      </p>
      <p className="text-[13px] leading-[1.6] text-muted">{REASON[trouble.kind]}</p>
      {trouble.kind !== "inTrash" && (
        <dl className="grid grid-cols-[64px_minmax(0,1fr)] gap-x-[12px] gap-y-[4px] text-[13px]">
          <dt className="text-muted">내 값</dt>
          <dd className="line-clamp-3 break-words">{mine}</dd>
          {(trouble.kind === "taskKept" || trouble.kind === "titleKept") && (
            <>
              <dt className="text-muted">지금 값</dt>
              <dd className="line-clamp-3 break-words">{keptText(edit, trouble)}</dd>
            </>
          )}
        </dl>
      )}
      <div className="flex flex-wrap gap-[8px]">
        {trouble.kind === "inTrash" ? (
          <>
            {edit.kind === "task" || edit.kind === "detail" ? <Restore taskId={edit.taskId} onRestored={drop} /> : null}
            <button type="button" className={BUTTON} onClick={drop}>
              닫기
            </button>
          </>
        ) : (
          <>
            {trouble.kind === "taskKept" || trouble.kind === "titleKept" ? (
              <button type="button" className={`${BUTTON} font-semibold`} onClick={() => outbox.insist(key)}>
                내 값으로 바꾸기
              </button>
            ) : (
              <Copy text={mine} />
            )}
            <button type="button" className={BUTTON} onClick={drop}>
              버리기
            </button>
          </>
        )}
      </div>
    </li>
  );
}

const REASON: Record<Trouble["kind"], string> = {
  titleKept: "다른 곳에서 먼저 바꿨습니다. 먼저 저장된 값을 그대로 두었습니다.",
  taskKept: "다른 곳에서 먼저 바꿨습니다. 먼저 저장된 값을 그대로 두었습니다.",
  noteGone: "노트가 다른 곳에서 지워져 저장하지 못했습니다.",
  taskGone: "태스크가 다른 곳에서 완전히 지워져 저장하지 못했습니다.",
  inTrash: "고친 내용은 저장했지만, 태스크는 다른 곳에서 휴지통으로 옮겨졌습니다.",
  tooLarge: "너무 커서 저장하지 못했습니다. 이 기기에는 남아 있습니다. 내용을 줄이면 다시 저장합니다.",
  failed: "저장하지 못했습니다. 이 기기에는 남아 있습니다. 다시 고치거나 앱을 다시 켜면 다시 보냅니다.",
};

const TARGET_LINK = `touch-target rounded-sm hover:underline ${FOCUS_RING}`;

function TargetLink({ edit, children }: { edit: Edit; children: ReactNode }): ReactElement {
  return edit.kind === "body" || edit.kind === "title" ? (
    <Link to="/notes/$noteId" params={{ noteId: edit.noteId }} className={TARGET_LINK}>
      {children}
    </Link>
  ) : (
    <Link to="/tasks/$taskId" params={{ taskId: edit.taskId }} className={TARGET_LINK}>
      {children}
    </Link>
  );
}

function targetTitle({ edit, trouble }: Issue, taskTitles: ReadonlyMap<string, string>): string {
  if (edit.kind === "body") return edit.title;
  if (edit.kind === "title") return trouble.kind === "titleKept" ? trouble.title : (edit.from ?? edit.to);
  return taskTitles.get(edit.taskId) ?? edit.seen.title;
}

/** What `edit` is of, and what the 사용자 made it, in words. */
function describe(edit: Edit): { subject: string; mine: string } {
  switch (edit.kind) {
    case "body":
      return { subject: "노트의 글", mine: textOf(edit.doc, parseDoc) };
    case "title":
      return { subject: "노트의 제목", mine: edit.to };
    case "detail":
      return { subject: "태스크의 상세", mine: textOf(edit.doc, parseDetail) };
    case "task":
      return { subject: SUBJECT[edit.change.kind], mine: changeText(edit.change) };
  }
}

/** One kept on the device that cannot be read is shown as it is, to be copied. */
function textOf(stored: string, parse: (stored: string) => DocNode): string {
  try {
    return docText(parse(stored));
  } catch {
    return stored;
  }
}

const SUBJECT: Record<TaskChange["kind"], string> = {
  title: "태스크의 제목",
  status: "태스크의 상태",
  dueDate: "태스크의 기한",
  criterion: "태스크의 완료 조건",
  criterionMove: "완료 조건의 순서",
};

const changeText = (change: TaskChange) =>
  change.kind === "criterionMove" ? "완료 조건을 옮겼습니다" : valueText(change.kind, change.to);

const keptText = (edit: Edit, trouble: Extract<Trouble, { kind: "taskKept" | "titleKept" }>) =>
  trouble.kind === "titleKept" ? trouble.title : valueText(edit.kind === "task" ? edit.change.kind : "title", trouble.value);

function valueText(kind: TaskChange["kind"], value: KeptValue): string {
  if (typeof value === "object" && value !== null) return `${value.text} (${value.done ? "체크함" : "체크 안 함"})`;
  if (value === null) return kind === "dueDate" ? "기한 없음" : "지움";
  return kind === "status" ? STATUS_LABEL[value as Status] : value;
}

function Copy({ text }: { text: string }): ReactElement {
  const [isCopied, setIsCopied] = useState(false);
  const copy = () =>
    navigator.clipboard.writeText(text).then(
      () => setIsCopied(true),
      () => setIsCopied(false),
    );
  return (
    <button type="button" className={BUTTON} onClick={() => void copy()}>
      {isCopied ? "복사했습니다" : "복사"}
    </button>
  );
}

function Restore({ taskId, onRestored }: { taskId: Id<"tasks">; onRestored: () => void }): ReactElement {
  const { isOffline } = useConnection();
  const lock = useEditLock(isOffline);
  const restore = useMutation(api.tasks.restore);
  const [hasFailed, setHasFailed] = useState(false);
  return (
    <>
      <button
        type="button"
        className={`${BUTTON} font-semibold`}
        onClick={() => void restore({ taskId }).then(onRestored, () => setHasFailed(true))}
        {...lock}
      >
        복원하기
      </button>
      {hasFailed && (
        <p role="alert" className="order-last w-full text-[13px] text-danger">
          복원하지 못했습니다. 태스크가 완전히 지워졌을 수 있습니다.
        </p>
      )}
    </>
  );
}
