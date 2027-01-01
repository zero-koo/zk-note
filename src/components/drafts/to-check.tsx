/**
 * 「확인할 것」: edits the server did not take as they were, kept until the 사용자
 * says what becomes of each (ADR-0026). One row of the sidebar opens the list,
 * or of the account menu on a narrow screen. While a wide screen has its sidebar
 * collapsed, a line across the top does.
 */

import { Link } from "@tanstack/react-router";
import { type ReactElement, type ReactNode, useState } from "react";
import { useOutboxLock } from "~/lib/connection.tsx";
import {
  type Edit,
  type InProject,
  isMaking,
  isOfHabit,
  isOfNote,
  isOfTask,
  type Place,
  type Trouble,
  type Without,
} from "~/lib/drafts/edits.ts";
import type { Issue } from "~/lib/drafts/outbox.ts";
import { type KeptValue, type ValueChange, valueOver } from "~/lib/drafts/task-change.ts";
import { useQuery } from "~/lib/query-cache.tsx";
import { api } from "../../../convex/_generated/api.js";
import type { Id } from "../../../convex/_generated/dataModel.js";
import type { HabitChange } from "../../../convex/habit.ts";
import { type DocNode, docText, parseDetail, parseDoc } from "../../../convex/noteDoc.ts";
import type { TaskChange } from "../../../convex/taskChange.ts";
import type { Status } from "../../../convex/taskStatus.ts";
import { ruleText } from "../habits/habit-words.ts";
import { NoticeLine } from "../layout/ConnectionNotice.tsx";
import { Icon } from "../layout/icons.tsx";
import { BUTTON, COUNT, FOCUS_RING, ROW } from "../layout/ui.ts";
import { noteName } from "../notes/note-name.ts";
import { dayLabel } from "../sidebar/day-label.ts";
import { STATUS_LABEL } from "../tasks/labels.ts";
import { Dialog, DialogContent, DialogTitle } from "../ui/dialog.tsx";
import { useDrafts, useOutbox } from "./drafts-context.ts";
import { useIsKeptOld } from "./kept-now.tsx";

export function ToCheckRow({ className }: { className?: string }): ReactElement {
  return (
    <ToCheck>
      {(count, open) => (
        <div className={className}>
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
  if (issues.length === 0) {
    return null;
  }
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
    const { edit } = issue;
    return isOfNote(edit) ? noteName(title, edit.kind === "newDay" || days.get(edit.noteId) === title) : title;
  };
  return (
    <ul aria-label="확인할 것" className="overflow-y-auto px-[20px]">
      {issues.map((issue) => (
        <IssueItem key={issue.key} issue={issue} title={nameOf(issue)} />
      ))}
    </ul>
  );
}

function IssueItem({ issue, title }: { issue: Issue; title: string }): ReactElement {
  const { key, edit, trouble } = issue;
  const { outbox } = useDrafts();
  const { subject, mine } = describe(edit, trouble);
  const insistLock = useOutboxLock(useIsKeptOld(issue));
  const drop = () => outbox.drop(key);
  const kept = keptText(edit, trouble);
  // The server has these edits, and only what came of them is told.
  const isDone = trouble.kind === "inTrash" || trouble.kind === "madeWithout";
  return (
    <li className="flex flex-col gap-[8px] border-t py-[16px] first:border-t-0">
      <p className="font-semibold">
        <TargetLink edit={edit}>{title}</TargetLink>
        <span className="ml-[8px] text-[13px] font-normal text-muted">{subject}</span>
      </p>
      <p className="text-[13px] leading-[1.6] text-muted">{reason(edit, trouble)}</p>
      {!isDone && (
        <dl className="grid grid-cols-[64px_minmax(0,1fr)] gap-x-[12px] gap-y-[4px] text-[13px]">
          <dt className="text-muted">내 값</dt>
          <dd className="line-clamp-3 break-words">{mine}</dd>
          {kept !== null && (
            <>
              <dt className="text-muted">지금 값</dt>
              <dd className="line-clamp-3 break-words">{kept}</dd>
            </>
          )}
        </dl>
      )}
      <div className="flex flex-wrap gap-[8px]">
        {isDone ? (
          <>
            {trouble.kind === "inTrash" && isOfTask(edit) ? <Restore taskId={edit.taskId} onRestored={drop} /> : null}
            <button type="button" className={BUTTON} onClick={drop}>
              닫기
            </button>
          </>
        ) : (
          <>
            {kept === null ? (
              isText(edit) && <Copy text={mine} />
            ) : (
              <button type="button" className={`${BUTTON} font-semibold`} onClick={() => outbox.insist(key)} {...insistLock}>
                내 값으로 바꾸기
              </button>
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

function reason(edit: Edit, trouble: Trouble): string {
  if (trouble.kind === "madeWithout") {
    const without = trouble.without.map((what) => WITHOUT[what]).join(", ");
    return `만들었지만, ${without} 없이 만들었습니다. 그사이 다른 곳에서 지우거나 보관했습니다.`;
  }
  // Giving it up gives up what was written in it too.
  if (trouble.kind === "failed" && isMaking(edit)) {
    return `${REASON.failed} 버리면 ${edit.kind === "newAttachment" ? "이 파일도" : "여기에 쓴 내용도"} 함께 버립니다.`;
  }
  return REASON[trouble.kind];
}

const WITHOUT: Record<Without, string> = { folder: "폴더", project: "프로젝트", parent: "상위 태스크" };

const REASON: Record<Exclude<Trouble["kind"], "madeWithout">, string> = {
  titleKept: "다른 곳에서 먼저 바꿨습니다. 먼저 저장된 값을 그대로 두었습니다.",
  taskKept: "다른 곳에서 먼저 바꿨습니다. 먼저 저장된 값을 그대로 두었습니다.",
  moveKept: "다른 곳에서 먼저 옮겼습니다. 먼저 옮긴 곳에 그대로 두었습니다.",
  projectKept: "다른 곳에서 프로젝트를 먼저 바꿨습니다. 먼저 고른 프로젝트에 그대로 두었습니다.",
  projectGone: "고른 프로젝트를 다른 곳에서 지우거나 보관해 넣지 못했습니다. 노트는 있던 곳에 있습니다.",
  folderGone: "옮길 폴더가 다른 곳에서 지워져 옮기지 못했습니다. 노트는 있던 곳에 있습니다.",
  noteGone: "노트가 다른 곳에서 지워져 저장하지 못했습니다.",
  taskGone: "태스크가 다른 곳에서 완전히 지워져 저장하지 못했습니다.",
  inTrash: "고친 내용은 저장했지만, 태스크는 다른 곳에서 휴지통으로 옮겨졌습니다.",
  tooLarge: "너무 커서 저장하지 못했습니다. 이 기기에는 남아 있습니다. 내용을 줄이면 다시 저장합니다.",
  fileLost: "올릴 파일을 이 기기에서 찾을 수 없습니다. 이 항목을 버리고 파일을 다시 넣어 주세요.",
  failed: "저장하지 못했습니다. 이 기기에는 남아 있습니다. 다시 고치거나 앱을 다시 켜면 다시 보냅니다.",
};

const TARGET_LINK = `touch-target rounded-sm hover:underline ${FOCUS_RING}`;

function TargetLink({ edit, children }: { edit: Edit; children: ReactNode }): ReactElement {
  if (isOfTask(edit)) {
    return (
      <Link to="/tasks/$taskId" params={{ taskId: edit.taskId }} className={TARGET_LINK}>
        {children}
      </Link>
    );
  }
  if (isOfHabit(edit)) {
    return (
      <Link to="/habits/$habitId" params={{ habitId: edit.habitId }} className={TARGET_LINK}>
        {children}
      </Link>
    );
  }
  // Where an 첨부 was put into is given up.
  if (edit.noteId === null) {
    return <>{children}</>;
  }
  return (
    <Link to="/notes/$noteId" params={{ noteId: edit.noteId }} className={TARGET_LINK}>
      {children}
    </Link>
  );
}

function targetTitle({ edit, trouble }: Issue, taskTitles: ReadonlyMap<string, string>): string {
  if (edit.kind === "title") {
    return trouble.kind === "titleKept" ? trouble.title : (edit.from ?? edit.to);
  }
  if (edit.kind === "newDay") {
    return edit.date;
  }
  if (edit.kind === "noteTrash") {
    return edit.note.title;
  }
  if (edit.kind === "newAttachment") {
    return edit.fileName;
  }
  if (isOfHabit(edit)) {
    return edit.kind === "newHabit" ? edit.habit.name : edit.name;
  }
  if (isOfNote(edit)) {
    return edit.title;
  }
  return taskTitles.get(edit.taskId) ?? ("seen" in edit ? edit.seen : edit.task).title;
}

/** Whether what the 사용자 made it is words they may want to keep. */
const isText = ({ kind }: Edit) => !WORDLESS.has(kind);
const WORDLESS: ReadonlySet<Edit["kind"]> = new Set([
  "move",
  "noteProject",
  "noteTrash",
  "taskTrash",
  "newDay",
  "newAttachment",
  "habit",
  "habitCheck",
]);

const projectName = (project: InProject) => project?.name ?? "프로젝트 없음";
const placeName = (place: Place) => place?.name ?? "최상위";

/** What `edit` is of, and what the 사용자 made it, in words. */
function describe(edit: Edit, trouble: Trouble): { subject: string; mine: string } {
  switch (edit.kind) {
    case "body":
      return { subject: "노트의 글", mine: textOf(edit.doc, parseDoc) };
    case "title":
      return { subject: "노트의 제목", mine: edit.to };
    case "detail":
      return { subject: "태스크의 상세", mine: textOf(edit.doc, parseDetail) };
    case "newNote":
      return { subject: "새 노트", mine: edit.title };
    case "newDay":
      return { subject: "새 데일리 노트", mine: edit.date };
    case "newTask":
      return { subject: "새 태스크", mine: edit.task.title };
    case "newAttachment":
      return { subject: "새 첨부", mine: edit.fileName };
    case "move":
      return { subject: "노트의 폴더", mine: placeName(edit.to) };
    case "noteProject":
      return { subject: "노트의 프로젝트", mine: projectName(edit.to) };
    case "noteTrash":
    case "taskTrash":
      return { subject: "휴지통", mine: edit.to ? "휴지통으로 옮기기" : "복원하기" };
    case "newHabit":
      return { subject: "새 습관", mine: edit.habit.name };
    case "habit":
      return { subject: "습관 고치기", mine: habitText(edit.change) };
    case "habitCheck":
      return { subject: "습관의 체크", mine: `${dayLabel(edit.date, "short")} ${edit.isDone ? "함" : "안 함"}` };
    case "task":
      return { subject: SUBJECT[edit.change.kind], mine: changeText(edit.change, trouble) };
  }
}

const habitText = ({ name, icon, rule, isStopped }: HabitChange): string =>
  [
    name,
    rule && ruleText(rule),
    icon !== undefined && "아이콘 바꾸기",
    isStopped !== undefined && (isStopped ? "그만두기" : "다시 시작"),
  ]
    .filter(Boolean)
    .join(" · ");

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

/** Where 「내 값으로 바꾸기」 is offered, it is what that saves (ADR-0026). */
function changeText(change: TaskChange, trouble: Trouble): string {
  if (change.kind === "criterionMove") {
    return "완료 조건을 옮겼습니다";
  }
  return valueText(change.kind, trouble.kind === "taskKept" ? valueOver(trouble.value, change) : toOf(change));
}

const toOf = (change: ValueChange): KeptValue =>
  change.kind === "dueDate" && change.to !== null ? { date: change.to, time: change.time?.to ?? null } : change.to;

/** The value given elsewhere first, which the 사용자 may still put theirs over. Null where there is none. */
function keptText(edit: Edit, trouble: Trouble): string | null {
  if (trouble.kind === "titleKept") {
    return trouble.title;
  }
  if (trouble.kind === "moveKept") {
    return placeName(trouble.folder);
  }
  if (trouble.kind === "projectKept") {
    return projectName(trouble.project);
  }
  if (trouble.kind === "taskKept") {
    return valueText(edit.kind === "task" ? edit.change.kind : "title", trouble.value);
  }
  return null;
}

function valueText(kind: TaskChange["kind"], value: KeptValue): string {
  if (typeof value === "object" && value !== null) {
    if ("date" in value) {
      return [value.date, value.time].filter(Boolean).join(" ");
    }
    return `${value.text} (${value.done ? "체크함" : "체크 안 함"})`;
  }
  if (value === null) {
    return kind === "dueDate" ? "기한 없음" : "지움";
  }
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

/** Gone where the 태스크 is no longer in the 휴지통 to bring back. */
function Restore({ taskId, onRestored }: { taskId: Id<"tasks">; onRestored: () => void }): ReactElement | null {
  const { outbox } = useDrafts();
  const task = useQuery(api.tasks.trashed, {})?.find(({ _id }) => _id === taskId);
  if (!task) {
    return null;
  }
  const restore = () => {
    outbox.trashTask(task, false);
    onRestored();
  };
  return (
    <button type="button" className={`${BUTTON} font-semibold`} onClick={restore}>
      복원하기
    </button>
  );
}
