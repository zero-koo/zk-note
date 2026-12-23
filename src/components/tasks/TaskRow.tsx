/**
 * One 태스크 as a row of a list (DESIGN.md 「태스크 목록 줄」): the 태스크 목록
 * and a 프로젝트's page draw the same one.
 */
import { useState, type CSSProperties, type ReactElement } from "react";
import { useConvex } from "convex/react";
import { Link, useNavigate } from "@tanstack/react-router";
import { api } from "../../../convex/_generated/api";
import type { Doc, Id } from "../../../convex/_generated/dataModel";
import { isClosed } from "../../../convex/taskStatus";
import { useEditLock } from "~/lib/connection";
import { useQuery } from "~/lib/query-cache";
import { useSendTask } from "../drafts/DraftsProvider";
import { Icon } from "../layout/icons";
import { FOCUS_RING, ROW_MENU_TRIGGER } from "../layout/ui";
import { NEW_NOTE_TITLE } from "../sidebar/Sidebar";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "../ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import { CANCELED_REASON_LABEL, KIND_LABEL } from "./labels";
import { StatusBox, StatusRadioItems, useSetTaskStatus } from "./StatusMenu";
import { TaskDetailEditor } from "./TaskDetailEditor";
import { dueGroup, dueLabel, type Progress, type Status } from "./task-groups";
import { useTrashTask } from "./trash";

type Task = Doc<"tasks">;

/** Deeper rows stop moving in, so a phone keeps room for the title. */
const MAX_INDENT = 3;

/** Where a 태스크's 노트 chip points, and how it is drawn. */
interface Source {
  noteId: Id<"notes">;
  title: string;
  daily: boolean;
}

/** The 노트 these 태스크 came from: their titles, and what each row's chip shows. */
export function useTaskSources(tasks: readonly Task[]) {
  const noteIds = [...new Set(tasks.flatMap((t) => t.linkedNoteId ?? []))];
  // Sorted, so that 태스크 changing places ask the same query and the cache answers.
  const notes = useQuery(api.notes.linkTargets, noteIds.length > 0 ? { noteIds: [...noteIds].sort() } : "skip");
  const noteTitles = new Map((notes ?? []).map((n) => [n.noteId, n.title]));

  /** Undefined while the 노트 titles are on their way. */
  const source = (task: Task): Source | null | undefined => {
    if (!task.linkedNoteId) return null;
    if (notes === undefined) return undefined;
    const title = noteTitles.get(task.linkedNoteId);
    if (title == null) return null;
    // `linkedDate` is the date of the 데일리 노트 a 태스크 was made in.
    return { noteId: task.linkedNoteId, title: title || NEW_NOTE_TITLE, daily: task.linkedDate !== undefined };
  };
  const noteOptions = noteIds.flatMap((noteId) => {
    const title = noteTitles.get(noteId);
    return title == null ? [] : [{ value: noteId, label: title || NEW_NOTE_TITLE }];
  });
  return { source, noteOptions };
}

/** Which rows of a list show their detail. Each screen keeps its own, all closed at first (ADR-0013). */
export function useOpenRows() {
  const [open, setOpen] = useState<ReadonlySet<Id<"tasks">>>(new Set());
  const toggle = (taskId: Id<"tasks">) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (!next.delete(taskId)) next.add(taskId);
      return next;
    });
  return { isOpen: (taskId: Id<"tasks">) => open.has(taskId), toggle };
}

export function TaskRow({
  task,
  source,
  depth,
  today,
  blocked,
  progress,
  isOpen,
  onToggleOpen,
}: {
  task: Task;
  source: Source | null | undefined;
  /** How many steps in the row sits, under that of its 상위. */
  depth: number;
  today: string;
  blocked: boolean;
  progress: Progress | undefined;
  isOpen: boolean;
  onToggleOpen: () => void;
}): ReactElement {
  const sendTask = useSendTask();
  const setTaskStatus = useSetTaskStatus();
  const trashTask = useTrashTask();
  const navigate = useNavigate();
  const convex = useConvex();
  const lock = useEditLock();
  const [editing, setEditing] = useState(false);
  /** How many 노트 have a checkbox for this 태스크, while asking before it goes to the 휴지통. */
  const [confirming, setConfirming] = useState<number | null>(null);
  const done = isClosed(task.status);
  const setStatus = (status: Status) => {
    if (status !== task.status) setTaskStatus(task._id, status);
  };
  const rename = (title: string) => {
    setEditing(false);
    const next = title.trim();
    if (next !== "" && next !== task.title) void sendTask(task._id, { title: next }).catch(() => {});
  };
  // A 태스크 no 노트 shows goes without asking: the 휴지통 gives it back
  // anyway. One that 노트 show is asked about, since those checkboxes change.
  const askToTrash = async () => {
    const notes = await convex.query(api.tasks.references, { taskId: task._id });
    if (notes > 0) setConfirming(notes);
    else trashTask(task._id);
  };

  const menu = (
    <>
      <StatusRadioItems status={task.status} onChange={setStatus} />
      <DropdownMenuSeparator />
      <DropdownMenuItem onClick={() => void navigate({ to: "/tasks/$taskId", params: { taskId: task._id } })}>
        <Icon name="arrowUpRight" size={14} className="text-muted" />
        열기
      </DropdownMenuItem>
      <DropdownMenuItem onClick={() => setEditing(true)} {...lock}>
        <Icon name="pencil" size={14} className="text-muted" />
        제목 고치기
      </DropdownMenuItem>
      <DropdownMenuItem onClick={() => void askToTrash().catch(() => {})} {...lock} className="text-danger">
        <Icon name="trash" size={14} />
        휴지통으로 옮기기
      </DropdownMenuItem>
    </>
  );

  const group = dueGroup(task.dueDate, today);
  return (
    <li
      data-task-id={task._id}
      data-status={task.status}
      style={{ "--indent": `${Math.min(depth, MAX_INDENT) * 24}px` } as CSSProperties}
      className="@container/row border-t first:border-t-0"
    >
      <ContextMenu>
        <ContextMenuTrigger className="group grid h-[40px] grid-cols-[20px_18px_minmax(0,1fr)_auto_64px_22px_22px] items-center gap-[10px] pr-[10px] pl-[calc(10px+var(--indent))] hover:bg-hover/40 narrow:h-auto narrow:grid-cols-[20px_18px_minmax(0,1fr)_auto_22px_22px] narrow:gap-x-[8px] narrow:gap-y-[2px] narrow:pr-[12px] narrow:pl-[calc(12px+var(--indent))] narrow:py-[8px]">
          <button
            type="button"
            aria-label={`${task.title} 상세`}
            aria-expanded={isOpen}
            onClick={onToggleOpen}
            className={`grid size-[20px] place-items-center rounded-sm hover:text-foreground narrow:row-start-1 ${FOCUS_RING} ${
              task.detail || isOpen
                ? "text-subtle"
                : "text-subtle opacity-0 group-hover:opacity-100 focus-visible:opacity-100 mobile:opacity-100 pointer-coarse:opacity-100"
            }`}
          >
            <Icon name={isOpen ? "chevronDown" : "chevronRight"} size={14} />
          </button>
          <button
            type="button"
            role="checkbox"
            aria-checked={done ? true : task.status === "in_progress" ? "mixed" : false}
            aria-label={task.title}
            onClick={() => void sendTask(task._id, { done: !done }).catch(() => {})}
            {...lock}
            className={`group/box grid size-[18px] place-items-center rounded-sm narrow:row-start-1 ${FOCUS_RING}`}
          >
            <StatusBox status={task.status} />
          </button>
          <div className="flex min-w-0 items-center gap-[8px] narrow:row-start-1 narrow:flex-wrap narrow:gap-y-[2px]">
            {depth > 0 && <span className="sr-only">하위 태스크</span>}
            {task.number !== undefined && (
              <Link
                to="/tasks/$taskId"
                params={{ taskId: task._id }}
                title="태스크 화면 열기"
                className={`shrink-0 rounded-sm text-[13px] tabular-nums text-subtle hover:text-foreground hover:underline ${FOCUS_RING}`}
              >
                #{task.number}
              </Link>
            )}
            {editing ? (
              <input
                aria-label="태스크 제목"
                defaultValue={task.title}
                autoFocus
                onFocus={(e) => e.currentTarget.select()}
                onBlur={(e) => rename(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return;
                  if (e.key === "Enter") e.currentTarget.blur();
                  if (e.key === "Escape") {
                    e.currentTarget.value = task.title;
                    e.currentTarget.blur();
                  }
                }}
                className="-mx-[6px] h-[28px] min-w-0 flex-1 rounded-md border border-border-strong bg-canvas px-[6px] text-[14px] outline-hidden focus:border-accent"
              />
            ) : (
              <button
                type="button"
                title={lock.title ?? "눌러서 제목 고치기"}
                onClick={() => setEditing(true)}
                disabled={lock.disabled}
                className={`min-w-0 shrink cursor-text truncate rounded-sm text-left text-[14px] narrow:whitespace-normal ${FOCUS_RING} ${
                  done ? "text-subtle line-through" : "text-foreground"
                }`}
              >
                {task.title}
              </button>
            )}
            <RowMarkers task={task} blocked={blocked} progress={progress} />
          </div>
          {source ? (
            <Link
              to="/notes/$noteId"
              params={{ noteId: source.noteId }}
              className={`flex h-[22px] max-w-[200px] min-w-0 items-center gap-[4px] rounded-sm bg-code-bg px-[6px] text-[12px] text-muted hover:text-foreground narrow:col-start-3 narrow:col-end-7 narrow:row-start-2 narrow:justify-self-start ${FOCUS_RING}`}
            >
              <Icon name={source.daily ? "calendar" : "file"} size={14} className="text-subtle" />
              <span className="truncate">{source.title}</span>
            </Link>
          ) : (
            <span className="px-[6px] text-[12px] text-subtle narrow:col-start-3 narrow:col-end-7 narrow:row-start-2 narrow:px-0">{source === null && "노트 없음"}</span>
          )}
          <span className="justify-self-end text-[12px] tabular-nums narrow:col-start-4 narrow:row-start-1">
            {task.dueDate &&
              (group === "today" ? (
                <span className="rounded-sm bg-accent-subtle px-[6px] py-[1px] font-semibold text-accent-fg">오늘</span>
              ) : (
                <span className={group === "overdue" && !done ? "font-semibold text-warning" : "text-muted"}>
                  {dueLabel(task.dueDate, today)}
                </span>
              ))}
          </span>
          <Link
            to="/tasks/$taskId"
            params={{ taskId: task._id }}
            aria-label={`${task.title} 열기`}
            title="태스크 화면 열기"
            className={`${ROW_MENU_TRIGGER} narrow:row-start-1`}
          >
            <Icon name="arrowUpRight" size={14} />
          </Link>
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label={`${task.title} 메뉴`}
              className={`${ROW_MENU_TRIGGER} narrow:row-start-1`}
            >
              <Icon name="more" size={14} />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">{menu}</DropdownMenuContent>
          </DropdownMenu>
        </ContextMenuTrigger>
        <ContextMenuContent>{menu}</ContextMenuContent>
      </ContextMenu>
      <AlertDialog open={confirming !== null} onOpenChange={(next) => !next && setConfirming(null)}>
        <AlertDialogContent>
          <AlertDialogTitle>이 태스크를 휴지통으로 옮길까요?</AlertDialogTitle>
          <AlertDialogDescription>
            노트 {confirming}곳에 이 태스크의 체크박스가 있습니다. 그 체크박스는 삭제된 태스크로 흐리게 보이고, 휴지통에서
            복원하면 돌아옵니다. 30일 뒤에는 완전히 지워집니다.
          </AlertDialogDescription>
          <div className="mt-[20px] flex justify-end gap-[8px]">
            <AlertDialogClose
              className={`h-[30px] rounded-md border border-border-strong px-[12px] text-[13px] hover:bg-hover ${FOCUS_RING}`}
            >
              취소
            </AlertDialogClose>
            <button
              type="button"
              onClick={() => {
                setConfirming(null);
                trashTask(task._id);
              }}
              className={`h-[30px] rounded-md border border-danger px-[12px] text-[13px] font-semibold text-danger hover:bg-hover ${FOCUS_RING}`}
            >
              휴지통으로 옮기기
            </button>
          </div>
        </AlertDialogContent>
      </AlertDialog>
      {isOpen && (
        <div className="mr-[10px] mb-[10px] ml-[calc(68px+var(--indent))] rounded-lg border bg-sidebar px-[14px] py-[12px] mobile:mr-[4px] mobile:ml-[calc(66px+var(--indent))]">
          <TaskDetailEditor task={task} />
        </div>
      )}
    </li>
  );
}

/** What a row says beyond its title (DESIGN.md 「태스크 목록 줄」): 종류, 막힘, how far its 완료 조건 and 하위 태스크 are, why it was not done. */
function RowMarkers({
  task,
  blocked,
  progress,
}: {
  task: Task;
  blocked: boolean;
  progress: Progress | undefined;
}): ReactElement {
  const criteria = task.criteria ?? [];
  const met = criteria.filter(({ done }) => done).length;
  return (
    <>
      {task.kind && (
        <span className="shrink-0 rounded-sm border border-border-strong px-[5px] text-[12px] text-muted">
          {KIND_LABEL[task.kind]}
        </span>
      )}
      {blocked && !isClosed(task.status) && (
        <span title="닫히지 않은 선행 작업이 있습니다" className="flex shrink-0 items-center gap-[3px] text-[12px] font-semibold text-warning">
          <Icon name="ban" size={14} />
          막힘
        </span>
      )}
      {criteria.length > 0 && (
        <span
          aria-label={`완료 조건 ${criteria.length}개 중 ${met}개 체크`}
          className="shrink-0 text-[12px] tabular-nums text-subtle"
        >
          완료 조건 {met}/{criteria.length}
        </span>
      )}
      {progress && (
        <span
          aria-label={`하위 태스크 ${progress.total}개 중 ${progress.closed}개 닫힘`}
          className="shrink-0 text-[12px] tabular-nums text-subtle"
        >
          하위 {progress.closed}/{progress.total}
        </span>
      )}
      {task.status === "canceled" && (
        <span className="shrink-0 rounded-sm bg-code-bg px-[6px] text-[12px] text-muted">
          {CANCELED_REASON_LABEL[task.closedReason ?? "not_planned"]}
        </span>
      )}
    </>
  );
}
