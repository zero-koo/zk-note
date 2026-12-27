/**
 * One 태스크 as a row of a list (DESIGN.md 「태스크 목록 줄」): the 태스크 목록
 * and a 프로젝트's page draw the same one.
 */

import { Link, useNavigate } from "@tanstack/react-router";
import { useConvex } from "convex/react";
import { type CSSProperties, type KeyboardEvent, type MouseEvent, type ReactElement, useId, useRef, useState } from "react";
import { useConnection, useOutboxLock } from "~/lib/connection.tsx";
import { isLocalId } from "~/lib/drafts/names.ts";
import { IS_APPLE, isTextField } from "~/lib/keyboard.ts";
import { noop } from "~/lib/noop.ts";
import { useQuery } from "~/lib/query-cache.tsx";
import { ariaShortcut, isPressed } from "~/lib/shortcuts.ts";
import { api } from "../../../convex/_generated/api.js";
import type { Doc, Id } from "../../../convex/_generated/dataModel.js";
import { byCodeUnit } from "../../../convex/codeUnitOrder.ts";
import { isClosed } from "../../../convex/taskStatus.ts";
import { useDrafts } from "../drafts/drafts-context.ts";
import { useTaskEdits } from "../drafts/use-task-edits.ts";
import { FINDS_EMOJI } from "../emoji/FieldEmojis.tsx";
import { Icon } from "../layout/icons.tsx";
import { SaidAs } from "../layout/SaidAs.tsx";
import { FOCUS_RING, ROW_MENU_TRIGGER } from "../layout/ui.ts";
import { noteName } from "../notes/note-name.ts";
import { ProjectName } from "../projects/ProjectIcon.tsx";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "../ui/context-menu.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu.tsx";
import { ShortcutHint } from "../ui/shortcut-hint.tsx";
import { useTextInPlace } from "../ui/use-text-in-place.ts";
import { CANCELED_REASON_LABEL, KIND_LABEL, STATUS_LABEL, taskNumber } from "./labels.ts";
import { repeatLabel } from "./repeat-label.ts";
import { CheckButton, checkedOf, StatusBox, StatusRadioItems } from "./status-menu.tsx";
import { TaskDetailEditor } from "./TaskDetailEditor.tsx";
import { TrashDialog } from "./TrashDialog.tsx";
import { dueGroup, dueLabel, type Progress } from "./task-groups.ts";
import { useTaskTrash } from "./trash.ts";
import type { Picks } from "./use-picks.ts";

type Task = Doc<"tasks">;

/** A 44px title in a row of 44px takes the 6px above and below it too. */
const TITLE_ROOM = "pointer-coarse:-my-[6px] pointer-coarse:narrow:my-0";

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
  const notes = useQuery(api.notes.linkTargets, noteIds.length > 0 ? { noteIds: [...noteIds].sort(byCodeUnit) } : "skip");
  const noteTitles = new Map((notes ?? []).map((n) => [n.noteId, n.title]));

  /** Undefined while the 노트 titles are on their way. */
  const source = (task: Task): Source | null | undefined => {
    if (!task.linkedNoteId) {
      return null;
    }
    if (notes === undefined) {
      return undefined;
    }
    const title = noteTitles.get(task.linkedNoteId);
    if (title === undefined || title === null) {
      return null;
    }
    // `linkedDate` is the date of the 데일리 노트 a 태스크 was made in.
    const daily = task.linkedDate !== undefined;
    return { noteId: task.linkedNoteId, title: noteName(title, daily), daily };
  };
  const noteOptions = noteIds.flatMap((noteId) => {
    const title = noteTitles.get(noteId);
    const daily = tasks.some((t) => t.linkedNoteId === noteId && t.linkedDate !== undefined);
    return title === undefined || title === null ? [] : [{ value: noteId, label: noteName(title, daily) }];
  });
  return { source, noteOptions };
}

/** Which rows of a list show their detail, by the key of each. Each screen keeps its own, all closed at first (ADR-0013). */
export function useOpenRows() {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const toggle = (key: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) {
        next.add(key);
      }
      return next;
    });
  return { isOpen: (key: string) => open.has(key), toggle };
}

export function TaskRow({
  task,
  source,
  project,
  depth,
  today,
  blocked,
  progress,
  picks,
  isOpen,
  onToggleOpen,
}: {
  task: Task;
  source: Source | null | undefined;
  /** The 프로젝트 it is in, to name on the row. A 프로젝트's own page leaves it out. */
  project?: Doc<"projects">;
  /** How many steps in the row sits, under that of its 상위. */
  depth: number;
  today: string;
  blocked: boolean;
  progress: Progress | undefined;
  picks: Picks;
  isOpen: boolean;
  onToggleOpen: () => void;
}): ReactElement {
  const taskEdits = useTaskEdits();
  const { trash } = useTaskTrash();
  const { outbox } = useDrafts();
  const navigate = useNavigate();
  const convex = useConvex();
  const { isReachable } = useConnection();
  const lock = useOutboxLock();
  const [editing, setEditing] = useState(false);
  /** What there is to ask before it goes to the 휴지통: how many 노트 have a checkbox for it, if that can be known. */
  const [confirming, setConfirming] = useState<{ notes: number | null } | null>(null);
  const done = isClosed(task.status);
  /** A finger's row has no room to spare for the button of a detail not begun, which its ⋯ menu begins instead. */
  const hasFold = Boolean(task.detail) || isOpen;
  const { isPicking } = picks;
  const isPicked = picks.isPicked(task);
  /** A finger held on the row has picked it, and its lift is no press. */
  const isHeldRef = useRef(false);
  const pickHandlers = {
    onPointerDownCapture: () => {
      isHeldRef.current = false;
    },
    onMouseDown: (event: MouseEvent) => {
      // Shift and a press would choose the text in between.
      if (event.shiftKey && picksRow(event, isPicking)) {
        event.preventDefault();
      }
    },
    onClickCapture: (event: MouseEvent) => {
      if (isHeldRef.current) {
        event.preventDefault();
        event.stopPropagation();
      } else if (picksRow(event, isPicking)) {
        event.preventDefault();
        event.stopPropagation();
        (event.shiftKey ? picks.pickTo : picks.toggle)(task);
      }
    },
    onKeyDown: (event: KeyboardEvent) => {
      const { nativeEvent, currentTarget, target } = event;
      if (!currentTarget.contains(target as Node) || isTextField(target)) {
        return;
      }
      if (isPressed(nativeEvent, "pick")) {
        picks.toggle(task);
      } else if (isPressed(nativeEvent, "pickUp")) {
        picks.pickNext(task, -1);
      } else if (isPressed(nativeEvent, "pickDown")) {
        picks.pickNext(task, 1);
      } else {
        return;
      }
      event.preventDefault();
    },
  };
  // A 태스크 no 노트 shows goes without asking: the 휴지통 gives it back
  // anyway. One that 노트 show is asked about, since those checkboxes change.
  const askToTrash = async () => {
    const count = async () => await convex.query(api.tasks.references, { taskId: task._id });
    // Read before the server is asked: it may take them in meanwhile.
    const unsaved = outbox.notesShowing(task._id).length;
    // Only the server knows of the rest.
    const saved = isReachable && !isLocalId(task._id) ? await count().catch(() => null) : null;
    if (saved === null ? task.linkedNoteId || unsaved > 0 : saved + unsaved > 0) {
      // Some may be in both counts.
      setConfirming({ notes: saved === null || (saved > 0 && unsaved > 0) ? null : saved + unsaved });
    } else {
      trash(task);
    }
  };

  const menu = (
    <>
      <StatusRadioItems status={task.status} onChange={(status) => taskEdits.setStatus(task, status)} />
      <DropdownMenuSeparator />
      <DropdownMenuItem onClick={() => void navigate({ to: "/tasks/$taskId", params: { taskId: task._id } })}>
        <Icon name="arrowUpRight" size={14} className="text-muted" />
        열기
      </DropdownMenuItem>
      <DropdownMenuItem onClick={() => setEditing(true)} {...lock}>
        <Icon name="pencil" size={14} className="text-muted" />
        제목 고치기
      </DropdownMenuItem>
      {hasFold ? null : (
        <DropdownMenuItem onClick={onToggleOpen} className="not-pointer-coarse:hidden">
          <Icon name="chevronDown" size={14} className="text-muted" />
          상세 쓰기
        </DropdownMenuItem>
      )}
      <DropdownMenuItem onClick={() => picks.toggle(task)} aria-keyshortcuts={ariaShortcut("pick")}>
        <Icon name="checks" size={14} className="text-muted" />
        고르기
        <ShortcutHint id="pick" />
      </DropdownMenuItem>
      <DropdownMenuItem onClick={() => void askToTrash()} {...lock} className="text-danger">
        <Icon name="trash" size={14} />
        휴지통으로 옮기기
      </DropdownMenuItem>
    </>
  );

  return (
    <li
      data-task-id={task._id}
      data-status={task.status}
      style={{ "--indent": `${Math.min(depth, MAX_INDENT) * 24}px` } as CSSProperties}
      className={`@container/row border-t first:border-t-0 ${isPicked ? "bg-accent-subtle" : ""}`}
    >
      <ContextMenu
        disabled={isPicking}
        onOpenChange={(open, details) => {
          if (open && isTouch(details.event)) {
            details.cancel();
            // Android says of one long press twice.
            if (!isHeldRef.current) {
              isHeldRef.current = true;
              picks.toggle(task);
            }
          }
        }}
      >
        <ContextMenuTrigger
          {...pickHandlers}
          // An iPhone sends a click only to what listens for one itself.
          onClick={noop}
          className={`group grid min-h-[40px] grid-cols-[var(--fold)_var(--box)_minmax(0,1fr)_auto_minmax(64px,auto)_var(--end)_var(--end)] [grid-template-areas:'fold_box_title_source_due_open_menu'] items-center gap-x-[var(--gap)] gap-y-[2px] py-[6px] pr-[var(--edge)] pl-[calc(var(--edge)+var(--indent))] [--box:18px] [--edge:10px] [--end:22px] [--fold:20px] [--gap:10px] hover:bg-hover/40 pointer-coarse:min-h-[44px] pointer-coarse:[--box:36px] pointer-coarse:[--edge:4px] pointer-coarse:[--end:36px] narrow:grid-cols-[var(--fold)_var(--box)_minmax(0,1fr)_auto_var(--end)_var(--end)] narrow:[grid-template-areas:'fold_box_title_due_open_menu'_'._._source_source_source_source'] narrow:py-[8px] narrow:[--gap:8px] narrow:not-pointer-coarse:[--edge:12px] pointer-coarse:[--gap:8px] pointer-coarse:grid-cols-[var(--box)_minmax(0,1fr)_auto_minmax(64px,auto)_var(--fold)_var(--end)_var(--end)] pointer-coarse:[grid-template-areas:'box_title_source_due_fold_open_menu'] pointer-coarse:narrow:grid-cols-[var(--box)_minmax(0,1fr)_var(--fold)_var(--end)_var(--end)] pointer-coarse:narrow:[grid-template-areas:'box_title_fold_open_menu'_'._source_source_due_due'] pointer-coarse:narrow:py-[6px] pointer-coarse:select-none ${
            hasFold ? "pointer-coarse:[--fold:36px]" : "pointer-coarse:[--fold:36px] pointer-coarse:narrow:[--fold:0px]"
          }`}
        >
          {isPicking ? (
            <PickBox task={task} isPicked={isPicked} today={today} />
          ) : (
            <button
              data-lead=""
              type="button"
              aria-label={`${task.title} 상세`}
              aria-expanded={isOpen}
              onClick={onToggleOpen}
              className={`touch-target grid size-[20px] place-items-center justify-self-center rounded-sm text-subtle hover:text-foreground [grid-area:fold] ${FOCUS_RING} ${
                hasFold
                  ? ""
                  : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100 mobile:opacity-100 pointer-coarse:hidden"
              }`}
            >
              <Icon name={isOpen ? "chevronDown" : "chevronRight"} size={14} />
            </button>
          )}
          {/* While any is picked, a press on any of these is one on the row. */}
          <div inert={isPicking} className="contents">
            <CheckButton
              checked={checkedOf(task.status)}
              label={task.title}
              onPress={() => taskEdits.toggle(task)}
              lock={lock}
              className="size-[18px] justify-self-center [grid-area:box]"
            >
              <StatusBox status={task.status} />
            </CheckButton>
            <div
              className={`flex min-w-0 flex-wrap items-center gap-x-[8px] gap-y-[2px] [grid-area:title] pointer-coarse:gap-y-[6px] pointer-coarse:narrow:gap-y-[2px] ${
                hasFold ? "" : "pointer-coarse:narrow:[grid-column-end:fold-end]"
              }`}
            >
              {depth > 0 && <span className="sr-only">하위 태스크</span>}
              {(task.number !== undefined || task.projectId !== undefined) && (
                <Link
                  to="/tasks/$taskId"
                  params={{ taskId: task._id }}
                  title="태스크 화면 열기"
                  className={`shrink-0 rounded-sm text-[13px] tabular-nums text-subtle hover:text-foreground hover:underline pointer-coarse:pointer-events-none ${FOCUS_RING}`}
                >
                  {taskNumber(task)}
                </Link>
              )}
              {editing ? (
                <TitleInput
                  title={task.title}
                  onSave={({ from, to }) => taskEdits.rename({ ...task, title: from }, to)}
                  onDone={() => setEditing(false)}
                />
              ) : (
                <button
                  type="button"
                  title={lock.title ?? "눌러서 제목 고치기"}
                  onClick={() => setEditing(true)}
                  disabled={lock.disabled}
                  className={`min-w-0 max-w-max grow basis-[44px] ${TITLE_ROOM} cursor-text truncate narrow:grow-0 narrow:basis-auto pointer-coarse:min-h-[44px] pointer-coarse:min-w-[44px] rounded-sm text-left text-[14px] narrow:whitespace-normal ${FOCUS_RING} ${
                    done ? "text-subtle line-through" : "text-foreground"
                  }`}
                >
                  {task.title}
                </button>
              )}
              {project ? <ProjectName project={project} className="max-w-[120px] min-w-0" /> : null}
              <RowMarkers task={task} blocked={blocked} progress={progress} />
            </div>
            {source ? (
              <Link
                to="/notes/$noteId"
                params={{ noteId: source.noteId }}
                className={`touch-target flex h-[22px] max-w-[200px] pointer-coarse:max-w-[120px] narrow:max-w-[min(200px,100%)] min-w-0 items-center gap-[4px] rounded-sm bg-code-bg px-[6px] text-[12px] text-muted hover:text-foreground [grid-area:source] narrow:justify-self-start pointer-coarse:narrow:my-[11px] ${FOCUS_RING}`}
              >
                <Icon name={source.daily ? "calendar" : "file"} size={14} className="text-subtle" />
                <span className="truncate">{source.title}</span>
              </Link>
            ) : (
              <span
                className={`px-[6px] text-[12px] text-subtle [grid-area:source] narrow:px-0 ${
                  // As tall as the chip on its way.
                  source === undefined ? "h-[22px] pointer-coarse:narrow:my-[11px]" : ""
                }`}
              >
                {source === null && "노트 없음"}
              </span>
            )}
            <span className="justify-self-end text-[12px] tabular-nums [grid-area:due] pointer-coarse:narrow:pr-[8px]">
              <DueDate task={task} today={today} />
            </span>
            <Link
              // Where a finger's row has no button for the detail.
              data-lead=""
              to="/tasks/$taskId"
              params={{ taskId: task._id }}
              aria-label={`${task.title} 열기`}
              title="태스크 화면 열기"
              className={`${ROW_MENU_TRIGGER} justify-self-center [grid-area:open] in-[[inert]]:invisible`}
            >
              <Icon name="arrowUpRight" size={14} />
            </Link>
            <DropdownMenu>
              <DropdownMenuTrigger
                aria-label={`${task.title} 메뉴`}
                className={`${ROW_MENU_TRIGGER} justify-self-center [grid-area:menu] in-[[inert]]:invisible`}
              >
                <Icon name="more" size={14} />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">{menu}</DropdownMenuContent>
            </DropdownMenu>
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent>{menu}</ContextMenuContent>
      </ContextMenu>
      <TrashDialog
        open={confirming !== null}
        title="이 태스크를 휴지통으로 옮길까요?"
        where={`이 태스크가 ${confirming?.notes ? `노트 ${confirming.notes}곳에` : "노트에"} 있습니다.`}
        onClose={() => setConfirming(null)}
        onTrash={() => trash(task)}
      />
      {isOpen ? (
        <div className="mr-[10px] mb-[10px] ml-[calc(68px+var(--indent))] rounded-lg border bg-sidebar px-[14px] py-[12px] mobile:mr-[4px] mobile:not-pointer-coarse:ml-[calc(66px+var(--indent))] pointer-coarse:ml-[calc(48px+var(--indent))]">
          <TaskDetailEditor task={task} />
        </div>
      ) : null}
    </li>
  );
}

const isTouch = (event: Event): boolean =>
  event.type.startsWith("touch") || ("pointerType" in event && event.pointerType === "touch");

/** Whether a press picks the row it is on, and does nothing else there. A link opens elsewhere with the same keys. */
function picksRow({ target, currentTarget, metaKey, ctrlKey, shiftKey }: MouseEvent, isPicking: boolean): boolean {
  if (!(target instanceof Element && currentTarget.contains(target))) {
    return false;
  }
  return isPicking || (((IS_APPLE ? metaKey : ctrlKey) || shiftKey) && !isTextField(target) && !target.closest("a"));
}

/** Round, to be told from the box of the 상태 beside it. For a finger it takes the place of the ⋯, so that no text moves. */
function PickBox({ task, isPicked, today }: { task: Task; isPicked: boolean; today: string }): ReactElement {
  const aboutId = useId();
  // The rest of the row, which would say it, is inert.
  const about = [
    task.number !== undefined && taskNumber(task),
    STATUS_LABEL[task.status],
    task.dueDate && dueLabel({ ...task, dueDate: task.dueDate }, today),
  ];
  return (
    <>
      {/* The press is the row's to hear. */}
      {/* biome-ignore lint/a11y/useSemanticElements: An input holds no box of our own. */}
      <button
        type="button"
        role="checkbox"
        data-lead=""
        aria-checked={isPicked}
        aria-label={`${task.title} 고르기`}
        aria-describedby={aboutId}
        className={`touch-target grid size-[20px] scroll-mb-[120px] place-items-center justify-self-center rounded-full [grid-area:fold] pointer-coarse:[grid-area:menu] ${FOCUS_RING}`}
      >
        <span
          className={`grid size-[18px] place-items-center rounded-full border-[1.5px] ${
            isPicked ? "border-accent bg-accent text-on-accent" : "border-border-strong bg-canvas"
          }`}
        >
          {isPicked ? <Icon name="check" size={12} strokeWidth={3} /> : null}
        </span>
      </button>
      <span id={aboutId} hidden={true}>
        {about.filter(Boolean).join(", ")}
      </span>
    </>
  );
}

/** 오늘 stands out, and so does a day an open 태스크 is past. */
export function DueDate({ task, today }: { task: Task; today: string }): ReactElement | null {
  const { dueDate, dueTime } = task;
  if (dueDate === undefined) {
    return null;
  }
  const group = dueGroup(dueDate, today);
  const label = dueLabel({ dueDate, dueTime }, today);
  if (group === "today") {
    return (
      <span className="whitespace-nowrap rounded-sm bg-accent-subtle px-[6px] py-[1px] font-semibold text-accent-fg">
        {label}
      </span>
    );
  }
  return (
    <span
      className={`whitespace-nowrap ${
        group === "overdue" && !isClosed(task.status) ? "font-semibold text-warning" : "text-muted"
      }`}
    >
      {label}
    </span>
  );
}

function TitleInput({
  title,
  onSave,
  onDone,
}: {
  title: string;
  onSave: (change: { from: string; to: string }) => void;
  onDone: () => void;
}): ReactElement {
  const field = useTextInPlace<HTMLInputElement>({ text: title, onSave });
  return (
    <input
      {...field}
      {...FINDS_EMOJI}
      aria-label="태스크 제목"
      // biome-ignore lint/a11y/noAutofocus: The 사용자 has just asked to reword it.
      autoFocus={true}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={() => {
        field.onBlur();
        onDone();
      }}
      className={`-mx-[6px] h-[28px] pointer-coarse:h-[44px] min-w-[44px] grow basis-[56px] ${TITLE_ROOM} rounded-md border border-border-strong bg-canvas px-[6px] text-[14px] outline-hidden focus:border-accent`}
    />
  );
}

/** What a row says beyond its title (DESIGN.md 「태스크 목록 줄」): 종류, 막힘, 반복, how far its 완료 조건 and 하위 태스크 are, why it was not done. */
export function RowMarkers({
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
      {task.kind ? (
        <span className="shrink-0 rounded-sm border border-border-strong px-[5px] text-[12px] text-muted">
          {KIND_LABEL[task.kind]}
        </span>
      ) : null}
      {blocked ? (
        <span
          title="닫히지 않은 선행 작업이 있습니다"
          className="flex shrink-0 items-center gap-[3px] text-[12px] font-semibold text-warning"
        >
          <Icon name="ban" size={14} />
          막힘
        </span>
      ) : null}
      {/* One that is closed has passed it on. */}
      {task.repeat && !isClosed(task.status) && (
        <span
          title="닫으면 다음 기한의 태스크가 생깁니다"
          className="flex shrink-0 items-center gap-[3px] text-[12px] text-subtle"
        >
          <Icon name="repeat" size={14} />
          <span className="sr-only">반복</span>
          {repeatLabel(task.repeat.rule)}
        </span>
      )}
      {criteria.length > 0 && (
        <SaidAs label={`완료 조건 ${criteria.length}개 중 ${met}개 체크`} className="text-[12px] tabular-nums text-subtle">
          완료 조건 {met}/{criteria.length}
        </SaidAs>
      )}
      {progress ? (
        <SaidAs
          label={`하위 태스크 ${progress.total}개 중 ${progress.closed}개 닫힘`}
          className="text-[12px] tabular-nums text-subtle"
        >
          하위 {progress.closed}/{progress.total}
        </SaidAs>
      ) : null}
      {task.status === "canceled" && (
        <span className="shrink-0 rounded-sm bg-code-bg px-[6px] text-[12px] text-muted">
          {CANCELED_REASON_LABEL[task.closedReason ?? "not_planned"]}
        </span>
      )}
    </>
  );
}
