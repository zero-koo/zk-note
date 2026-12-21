/**
 * Every 태스크 of the 소유자, in due groups (issue #46, DESIGN.md
 * 「태스크 목록 줄」). Changing a 태스크 here changes the 태스크; a 노트
 * showing its checkbox follows (ADR-0012). A 태스크 opens here to edit its
 * detail (issue #12). Which rows are open is this screen's own: a 노트's
 * folding is the 태스크's, but here every row starts closed (ADR-0013).
 */
import { useState, type ReactElement, type ReactNode } from "react";
import { useConvex, useMutation, useQuery } from "convex/react";
import { Link, useNavigate } from "@tanstack/react-router";
import { api } from "../../../convex/_generated/api";
import type { Doc, Id } from "../../../convex/_generated/dataModel";
import { localDate } from "~/lib/local-date";
import { TaskDetailEditor } from "./TaskDetailEditor";
import { useSendTask } from "../drafts/DraftsProvider";
import { Icon, type IconName } from "../layout/icons";
import { FOCUS_RING, FOCUS_WITHIN_RING, ROW_MENU_TRIGGER } from "../layout/ui";
import { NEW_NOTE_TITLE } from "../sidebar/Sidebar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "../ui/context-menu";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { StatusBox, StatusRadioItems, useSetTaskStatus } from "./StatusMenu";
import { useTrashTask } from "./trash";
import {
  DUE_GROUPS,
  dueGroup,
  dueLabel,
  groupTasks,
  newTask,
  relationsOf,
  segmentsFor,
  type Filters,
  type Progress,
  type Segment,
  type Status,
} from "./task-groups";
import { CANCELED_REASON_LABEL, KIND_LABEL, KIND_OPTIONS, STATUS_LABEL } from "./labels";
import { isClosed } from "../../../convex/taskStatus";

type Task = Doc<"tasks">;

/** Where a 태스크's 노트 chip points, and how it is drawn. */
interface Source {
  noteId: Id<"notes">;
  title: string;
  daily: boolean;
}

export function TaskList(): ReactElement {
  const tasks = useQuery(api.tasks.list, {});
  const trashed = useQuery(api.tasks.trashed, {});
  const projects = useQuery(api.projects.list, {});
  const createTask = useMutation(api.tasks.create);
  const noteIds = [...new Set((tasks ?? []).flatMap((t) => t.linkedNoteId ?? []))];
  const notes = useQuery(api.notes.linkTargets, noteIds.length > 0 ? { noteIds } : "skip");
  const noteTitles = new Map((notes ?? []).map((n) => [n.noteId, n.title]));
  const [segment, setSegment] = useState<Segment>("all");
  const [filters, setFilters] = useState<Filters>({});
  const [open, setOpen] = useState<ReadonlySet<Id<"tasks">>>(new Set());
  const [closedOpen, setClosedOpen] = useState(false);
  const toggle = (taskId: Id<"tasks">) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (!next.delete(taskId)) next.add(taskId);
      return next;
    });

  /** Undefined while the 노트 titles are on their way. */
  const source = (task: Task): Source | null | undefined => {
    if (!task.linkedNoteId) return null;
    if (notes === undefined) return undefined;
    const title = noteTitles.get(task.linkedNoteId);
    if (title == null) return null;
    // `linkedDate` is the date of the 데일리 노트 a 태스크 was made in.
    return { noteId: task.linkedNoteId, title: title || NEW_NOTE_TITLE, daily: task.linkedDate !== undefined };
  };

  const remaining = (tasks ?? []).filter((t) => !isClosed(t.status)).length;
  const header = (
    <header className="mb-[24px]">
      <div className="flex items-center justify-between gap-[12px]">
        <h1 className="text-[32px] leading-[1.25] font-bold tracking-[-0.025em] mobile:text-[26px]">태스크</h1>
        <Link
          to="/tasks/trash"
          className={`flex h-[28px] shrink-0 items-center gap-[6px] rounded-md px-[8px] text-[13px] text-muted hover:bg-hover hover:text-foreground ${FOCUS_RING}`}
        >
          <Icon name="trash" size={14} className="text-subtle" />
          휴지통
          {trashed !== undefined && trashed.length > 0 && <Count n={trashed.length} />}
        </Link>
      </div>
      {tasks !== undefined && (
        <p className="mt-[6px] text-[13px] text-muted">{remaining}개 남음 · 노트의 체크박스가 모두 여기 모인다</p>
      )}
    </header>
  );

  if (tasks === undefined) {
    return (
      <>
        {header}
        <p className="text-muted">불러오는 중…</p>
      </>
    );
  }

  const today = localDate(new Date());
  const create = (title: string) => {
    const made = newTask(segment, filters, today);
    void createTask({ title, ...made.task }).catch(() => {});
    setFilters(made.filters);
  };
  const { open: groups, closed } = groupTasks(tasks, segment, filters, today);
  const relations = relationsOf(tasks);
  const closedLabel = segment === "all" ? "닫힘" : STATUS_LABEL[segment];
  const showClosed = segment !== "all" || closedOpen;
  const row = (task: Task) => (
    <TaskRow
      key={task._id}
      task={task}
      source={source(task)}
      today={today}
      blocked={relations.blocked.has(task._id)}
      progress={relations.progress.get(task._id)}
      isOpen={open.has(task._id)}
      onToggleOpen={() => toggle(task._id)}
    />
  );
  const projectOptions = [...(projects ?? [])]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((p) => ({ value: p._id, label: p.name }));

  const noteOptions = noteIds.flatMap((noteId) => {
    const title = noteTitles.get(noteId);
    return title == null ? [] : [{ value: noteId, label: title || NEW_NOTE_TITLE }];
  });

  return (
    <>
      {header}
      {tasks.length > 0 && (
        <div className="mb-[16px] flex flex-wrap items-center justify-between gap-[8px] mobile:flex-col mobile:items-stretch">
          <div role="group" aria-label="상태" className="flex rounded-lg bg-sidebar p-[3px] mobile:overflow-x-auto">
            {segmentsFor(tasks, segment).map(({ key, label }) => (
              <button
                key={key}
                type="button"
                aria-pressed={segment === key}
                onClick={() => setSegment(key)}
                className={`flex h-[28px] items-center justify-center gap-[6px] whitespace-nowrap rounded-md px-[12px] text-[13px] mobile:flex-auto mobile:px-[8px] ${FOCUS_RING} ${
                  segment === key
                    ? "bg-surface font-semibold text-foreground shadow-[var(--shadow-segment),0_0_0_1px_var(--color-border)]"
                    : "text-muted hover:text-foreground"
                }`}
              >
                {label}
                {key === "all" && <span className="text-[12px] font-normal tabular-nums text-subtle">{tasks.length}</span>}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-[8px]">
            <FilterChip
              icon="calendar"
              name="기한"
              value={filters.due}
              options={DUE_GROUPS.map(({ key, label }) => ({ value: key, label }))}
              onChange={(due) => setFilters((f) => ({ ...f, due }))}
            />
            <FilterChip
              icon="file"
              name="노트"
              value={filters.note}
              options={[...noteOptions, { value: "none" as const, label: "노트 없음" }]}
              onChange={(note) => setFilters((f) => ({ ...f, note }))}
            />
            <FilterChip
              icon="hash"
              name="프로젝트"
              value={filters.project}
              options={[...projectOptions, { value: "none" as const, label: "프로젝트 없음" }]}
              onChange={(project) => setFilters((f) => ({ ...f, project }))}
            />
            <FilterChip
              icon="tag"
              name="종류"
              value={filters.kind}
              options={[
                ...KIND_OPTIONS.map(({ key, label }) => ({ value: key, label })),
                { value: "none" as const, label: "종류 없음" },
              ]}
              onChange={(kind) => setFilters((f) => ({ ...f, kind }))}
            />
          </div>
        </div>
      )}
      <NewTaskInput onCreate={create} />

      {tasks.length === 0 ? (
        <p className="text-[14px] text-muted">아직 태스크가 없습니다. 여기 적거나 노트에 체크박스를 쓰면 모입니다.</p>
      ) : (
        groups.length === 0 &&
        (closed === null || closed.length === 0) && <p className="text-[14px] text-muted">조건에 맞는 태스크가 없습니다.</p>
      )}

      {groups.map((group) => (
        <Group
          key={group.key}
          title={
            <>
              <span className={group.key === "overdue" ? "text-warning" : ""}>{group.label}</span>
              <Count n={group.tasks.length} />
            </>
          }
        >
          <ul aria-label={group.label} className="overflow-hidden rounded-xl border">
            {group.tasks.map(row)}
          </ul>
        </Group>
      ))}

      {closed !== null && closed.length > 0 && (
        <Group
          title={
            segment === "all" ? (
              <button
                type="button"
                aria-expanded={showClosed}
                onClick={() => setClosedOpen((v) => !v)}
                className={`-ml-[4px] flex items-center gap-[4px] rounded-sm px-[4px] hover:text-foreground ${FOCUS_RING}`}
              >
                <Icon name={showClosed ? "chevronDown" : "chevronRight"} size={14} />
                {closedLabel}
                <Count n={closed.length} />
              </button>
            ) : (
              <>
                {closedLabel}
                <Count n={closed.length} />
              </>
            )
          }
          muted
        >
          {showClosed && (
            <ul aria-label={closedLabel} className="overflow-hidden rounded-xl border">
              {closed.map(row)}
            </ul>
          )}
        </Group>
      )}
    </>
  );
}

const Count = ({ n }: { n: number }) => <span className="font-normal tabular-nums text-subtle">{n}</span>;

function Group({
  title,
  muted = false,
  children,
}: {
  title: ReactNode;
  muted?: boolean;
  children: ReactNode;
}): ReactElement {
  return (
    <section className="mb-[28px]">
      <h2
        className={`mb-[8px] flex items-center gap-[8px] text-[12px] font-semibold ${muted ? "text-subtle" : "text-muted"}`}
      >
        {title}
      </h2>
      {children}
    </section>
  );
}

function FilterChip<V extends string>({
  icon,
  name,
  value,
  options,
  onChange,
}: {
  icon: IconName;
  name: string;
  value: V | undefined;
  options: { value: V; label: string }[];
  onChange: (value: V | undefined) => void;
}): ReactElement {
  const chosen = options.find((o) => o.value === value);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={chosen ? `${name}: ${chosen.label}` : name}
        className={`flex h-[30px] max-w-[220px] items-center gap-[6px] rounded-md border px-[10px] text-[13px] hover:bg-hover ${FOCUS_RING} ${
          chosen ? "border-solid border-border-strong text-foreground" : "border-dashed border-border-strong text-muted"
        }`}
      >
        <Icon name={icon} size={14} className="text-subtle" />
        <span className="truncate">{chosen ? chosen.label : name}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuRadioGroup value={value ?? null} onValueChange={(v: V) => onChange(v)}>
          {options.map((o) => (
            <DropdownMenuRadioItem key={o.value} value={o.value}>
              <span className="truncate">{o.label}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        {chosen && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => onChange(undefined)}>{name} 필터 해제</DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The line at the top of the list that makes a 태스크 on Enter, then clears for the next one. */
function NewTaskInput({ onCreate }: { onCreate: (title: string) => void }): ReactElement {
  return (
    <label
      className={`mb-[28px] grid h-[40px] grid-cols-[20px_18px_minmax(0,1fr)] items-center gap-[10px] rounded-lg border px-[10px] mobile:px-[12px] ${FOCUS_WITHIN_RING}`}
    >
      <Icon name="plus" size={14} className="col-start-2 justify-self-center text-subtle" />
      <input
        aria-label="새 태스크"
        placeholder="새 태스크"
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
          const title = e.currentTarget.value.trim();
          if (title === "") return;
          onCreate(title);
          e.currentTarget.value = "";
        }}
        className="min-w-0 bg-transparent text-[14px] text-foreground outline-hidden placeholder:text-subtle"
      />
    </label>
  );
}

function TaskRow({
  task,
  source,
  today,
  blocked,
  progress,
  isOpen,
  onToggleOpen,
}: {
  task: Task;
  source: Source | null | undefined;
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
      <DropdownMenuItem onClick={() => setEditing(true)}>
        <Icon name="pencil" size={14} className="text-muted" />
        제목 고치기
      </DropdownMenuItem>
      <DropdownMenuItem onClick={() => void askToTrash().catch(() => {})} className="text-danger">
        <Icon name="trash" size={14} />
        휴지통으로 옮기기
      </DropdownMenuItem>
    </>
  );

  const group = dueGroup(task.dueDate, today);
  return (
    <li data-task-id={task._id} data-status={task.status} className="border-t first:border-t-0">
      <ContextMenu>
        <ContextMenuTrigger className="group grid h-[40px] grid-cols-[20px_18px_minmax(0,1fr)_auto_64px_22px_22px] items-center gap-[10px] px-[10px] hover:bg-hover/40 mobile:h-auto mobile:grid-cols-[20px_18px_minmax(0,1fr)_auto_22px_22px] mobile:gap-x-[8px] mobile:gap-y-[2px] mobile:px-[12px] mobile:py-[8px]">
          <button
            type="button"
            aria-label={`${task.title} 상세`}
            aria-expanded={isOpen}
            onClick={onToggleOpen}
            className={`grid size-[20px] place-items-center rounded-sm hover:text-foreground mobile:row-start-1 ${FOCUS_RING} ${
              task.detail || isOpen
                ? "text-subtle"
                : "text-subtle opacity-0 group-hover:opacity-100 focus-visible:opacity-100 mobile:opacity-100"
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
            className={`group/box grid size-[18px] place-items-center rounded-sm mobile:row-start-1 ${FOCUS_RING}`}
          >
            <StatusBox status={task.status} />
          </button>
          <div className="flex min-w-0 items-center gap-[8px] mobile:row-start-1 mobile:flex-wrap mobile:gap-y-[2px]">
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
                title="눌러서 제목 고치기"
                onClick={() => setEditing(true)}
                className={`min-w-0 shrink cursor-text truncate rounded-sm text-left text-[14px] mobile:whitespace-normal ${FOCUS_RING} ${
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
              className={`flex h-[22px] max-w-[200px] min-w-0 items-center gap-[4px] rounded-sm bg-code-bg px-[6px] text-[12px] text-muted hover:text-foreground mobile:col-start-3 mobile:col-end-7 mobile:row-start-2 mobile:justify-self-start ${FOCUS_RING}`}
            >
              <Icon name={source.daily ? "calendar" : "file"} size={14} className="text-subtle" />
              <span className="truncate">{source.title}</span>
            </Link>
          ) : (
            <span className="px-[6px] text-[12px] text-subtle mobile:col-start-3 mobile:col-end-7 mobile:row-start-2 mobile:px-0">{source === null && "노트 없음"}</span>
          )}
          <span className="justify-self-end text-[12px] tabular-nums mobile:col-start-4 mobile:row-start-1">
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
            className={`${ROW_MENU_TRIGGER} mobile:row-start-1`}
          >
            <Icon name="arrowUpRight" size={14} />
          </Link>
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label={`${task.title} 메뉴`}
              className={`${ROW_MENU_TRIGGER} mobile:row-start-1`}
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
        <div className="mr-[10px] mb-[10px] ml-[68px] rounded-lg border bg-sidebar px-[14px] py-[12px] mobile:mr-[4px] mobile:ml-[66px]">
          <TaskDetailEditor task={task} />
        </div>
      )}
    </li>
  );
}

/** What a row says beyond its title (DESIGN.md 「태스크 목록 줄」): 종류, 막힘, 하위 진행, why it was not done. */
function RowMarkers({
  task,
  blocked,
  progress,
}: {
  task: Task;
  blocked: boolean;
  progress: Progress | undefined;
}): ReactElement {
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
