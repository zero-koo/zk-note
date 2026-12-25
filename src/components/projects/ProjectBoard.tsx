/**
 * A 프로젝트's 태스크 as cards in a column for each status (DESIGN.md
 * 「프로젝트 보드」). A card changes its status by a drag or by its menu, both
 * through `useTaskEdits`, so it moves at once and out of the server's reach too.
 */

import { Link, useNavigate } from "@tanstack/react-router";
import type { FunctionReturnType } from "convex/server";
import {
  memo,
  type ReactElement,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useOutboxLock } from "~/lib/connection.tsx";
import { useQuery } from "~/lib/query-cache.tsx";
import { api } from "../../../convex/_generated/api.js";
import type { Doc, Id } from "../../../convex/_generated/dataModel.js";
import { byCodeUnit } from "../../../convex/codeUnitOrder.ts";
import { isClosed, type Status } from "../../../convex/taskStatus.ts";
import { useNewIds } from "../drafts/new-ids.ts";
import { useTaskEdits } from "../drafts/use-task-edits.ts";
import { Icon } from "../layout/icons.tsx";
import { Bar, barWidth } from "../layout/loading.tsx";
import { FOCUS_RING, ROW_MENU_TRIGGER } from "../layout/ui.ts";
import { useIsMobile } from "../layout/use-mobile.ts";
import { STATUS_LABEL, taskNumber } from "../tasks/labels.ts";
import { Count } from "../tasks/list-controls.tsx";
import { StatusBox, StatusRadioItems } from "../tasks/status-menu.tsx";
import { DueDate, RowMarkers } from "../tasks/TaskRow.tsx";
import type { BoardColumn, Progress } from "../tasks/task-groups.ts";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "../ui/context-menu.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu.tsx";
import { eachPlace } from "../ui/each-place.tsx";
import { useCardDrag } from "./use-card-drag.ts";

type Task = Doc<"tasks">;
type Row = NonNullable<FunctionReturnType<typeof api.projects.get>>["rows"][number];

/** How many cards a column shows at first, and how many more each press adds. */
const FIRST_OPEN = 50;
const FIRST_CLOSED = 10;
const MORE = 50;

/** The card that has just been moved here, to be brought into view, and focused when its menu had the focus. */
interface Arrival {
  key: string;
  byMenu: boolean;
}

/** As many columns side by side as fit. On a phone one, with the edge of the next. */
const BOARD =
  "-mx-[32px] grid min-h-[360px] flex-1 grid-flow-col grid-rows-[minmax(0,1fr)] auto-cols-[minmax(208px,360px)] gap-[12px] overflow-x-auto scroll-px-[32px] px-[32px] pb-[24px] pointer-coarse:snap-x pointer-coarse:snap-mandatory mobile:-mx-[20px] mobile:auto-cols-[calc(100%-24px)] mobile:scroll-px-[20px] mobile:px-[20px] mobile:pb-[16px]";
const COLUMN = "@container flex min-w-0 snap-start flex-col rounded-xl bg-sidebar";

export function ProjectBoard({
  projectId,
  allRows,
  columns,
  today,
}: {
  projectId: Id<"projects">;
  /** Those the filters hide too, to name a 상위 from. */
  allRows: readonly Row[];
  columns: BoardColumn<Row>[];
  today: string;
}): ReactElement {
  const { idOf, keyOf } = useNewIds();
  const taskEdits = useTaskEdits();
  const lock = useOutboxLock();
  const isMobile = useIsMobile();
  const parentTitle = useParentTitles(allRows);
  const board = useRef<HTMLDivElement>(null);
  const [said, setSaid] = useState("");
  const arrival = useRef<Arrival | null>(null);
  /** The card whose menu has the focus is about to go where it is not shown. */
  const isFocusLeaving = useRef(false);

  const move = useCallback(
    (task: Task, to: Status, byMenu: boolean) => {
      if (task.status === to) {
        return;
      }
      // A filter may leave no column for it to arrive in.
      const isShown = Boolean(board.current?.querySelector(`[data-column=${to}]`));
      arrival.current = isShown ? { key: keyOf(task._id), byMenu } : null;
      isFocusLeaving.current = byMenu && !isShown;
      taskEdits.setStatus(task, to);
      setSaid(`${task.title}: ${STATUS_LABEL[to]}`);
    },
    [keyOf, taskEdits],
  );
  const onDrop = useCallback((task: Task, to: Status) => move(task, to, false), [move]);
  const onChoose = useCallback((task: Task, to: Status) => move(task, to, true), [move]);
  const { dragged, onPointerDown } = useCardDrag(onDrop);

  useLayoutEffect(() => {
    if (!isFocusLeaving.current || document.activeElement !== document.body) {
      return;
    }
    isFocusLeaving.current = false;
    board.current?.focus({ preventScroll: true });
  });

  // A phone shows one column, which had better not be an empty 초안.
  const first = columns.findIndex(({ rows }) => rows.length > 0);
  // biome-ignore lint/correctness/useExhaustiveDependencies(first): it stays at the column it shows when cards move.
  useLayoutEffect(() => {
    if (isMobile && first > 0) {
      board.current?.children[first].scrollIntoView({ block: "nearest", inline: "start" });
    }
  }, [isMobile, columns.length]);

  return (
    <>
      {/* biome-ignore lint/a11y/useSemanticElements: A fieldset scrolls by a box of its own inside, and the drag scrolls this one. */}
      <div
        ref={board}
        role="group"
        aria-label="보드"
        tabIndex={-1}
        data-board={true}
        // The router carries the place of one over to another of the same name.
        data-scroll-restoration-id={`board-${projectId}`}
        className={`outline-hidden ${BOARD} ${dragged ? "**:cursor-grabbing" : ""}`}
      >
        {columns.map(({ status, rows }) => (
          <Column
            key={status}
            status={status}
            rows={rows}
            scrollId={`board-${projectId}-${status}`}
            isOver={dragged?.over === status}
            renderCard={({ task, blocked, progress }) => (
              <Card
                key={keyOf(task._id)}
                cardKey={keyOf(task._id)}
                task={task}
                parent={parentTitle(task)}
                blocked={blocked}
                progress={progress ?? undefined}
                today={today}
                isDragged={dragged !== null && idOf(dragged.taskId) === task._id}
                arrival={arrival}
                onPointerDown={lock.disabled ? undefined : onPointerDown}
                onChoose={onChoose}
              />
            )}
          />
        ))}
      </div>
      <p role="status" className="sr-only">
        {said}
      </p>
    </>
  );
}

/** The title of a 태스크's 상위. One not among `rows` is asked for. */
function useParentTitles(rows: readonly Row[]): (task: Task) => string | undefined {
  const titles = new Map<string, string>(rows.map(({ task }) => [task._id, task.title]));
  const elsewhere = [
    ...new Set(rows.flatMap(({ task: { parentId } }) => (parentId && !titles.has(parentId) ? parentId : []))),
  ];
  const found = useQuery(api.tasks.lookup, elsewhere.length > 0 ? { taskIds: elsewhere.sort(byCodeUnit) } : "skip");
  for (const { taskId, task } of found ?? []) {
    if (task) {
      titles.set(taskId, task.title);
    }
  }
  return ({ parentId }) => parentId && titles.get(parentId);
}

function Column({
  status,
  rows,
  scrollId,
  isOver,
  renderCard,
}: {
  status: Status;
  rows: readonly Row[];
  scrollId: string;
  /** A card is held over it, and would come here. */
  isOver: boolean;
  renderCard: (row: Row) => ReactElement;
}): ReactElement {
  const [limit, setLimit] = useState(isClosed(status) ? FIRST_CLOSED : FIRST_OPEN);
  const label = STATUS_LABEL[status];
  return (
    <section aria-label={label} data-column={status} className={`${COLUMN} ${isOver ? "ring-1 ring-accent ring-inset" : ""}`}>
      <h2 className="flex h-[34px] shrink-0 items-center gap-[8px] px-[12px] text-[12px] font-semibold text-muted">
        <StatusBox status={status} size="sm" />
        {label}
        <Count n={rows.length} />
      </h2>
      <div
        data-scroll-restoration-id={scrollId}
        className="flex min-h-0 flex-1 flex-col gap-[8px] overflow-y-auto rounded-b-xl px-[8px] pt-[4px] pb-[8px]"
      >
        {rows.length === 0 ? (
          <p className="px-[4px] text-[12px] text-subtle">태스크 없음</p>
        ) : (
          <ul aria-label={label} className="flex flex-col gap-[8px]">
            {rows.slice(0, limit).map(renderCard)}
          </ul>
        )}
        {rows.length > limit && (
          <button
            type="button"
            onClick={() => setLimit(limit + MORE)}
            className={`h-[28px] shrink-0 rounded-md text-[12px] text-muted hover:bg-hover hover:text-foreground pointer-coarse:h-[44px] ${FOCUS_RING}`}
          >
            {rows.length - limit}개 더 있음 · 더 보기
          </button>
        )}
      </div>
    </section>
  );
}

const Card = memo(function BoardCard({
  cardKey,
  task,
  parent,
  blocked,
  progress,
  today,
  isDragged,
  arrival,
  onPointerDown,
  onChoose,
}: {
  cardKey: string;
  task: Task;
  parent: string | undefined;
  blocked: boolean;
  progress: Progress | undefined;
  today: string;
  isDragged: boolean;
  arrival: RefObject<Arrival | null>;
  /** None while the 태스크 may not be changed. */
  onPointerDown: ((event: ReactPointerEvent, task: Task) => void) | undefined;
  onChoose: (task: Task, to: Status) => void;
}): ReactElement {
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const card = useRef<HTMLLIElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (arrival.current?.key !== cardKey) {
      return;
    }
    const { byMenu } = arrival.current;
    arrival.current = null;
    // A phone stays at the column it shows.
    if (!isMobile) {
      card.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
    if (byMenu) {
      trigger.current?.focus({ preventScroll: true });
    }
  }, [arrival, cardKey, isMobile]);

  const menu = (
    <>
      <StatusRadioItems status={task.status} onChange={(status) => onChoose(task, status)} />
      <DropdownMenuSeparator />
      <DropdownMenuItem onClick={() => void navigate({ to: "/tasks/$taskId", params: { taskId: task._id } })}>
        <Icon name="arrowUpRight" size={14} className="text-muted" />
        열기
      </DropdownMenuItem>
    </>
  );
  return (
    <li
      ref={card}
      data-task-id={task._id}
      className={`group relative rounded-lg border bg-canvas select-none hover:border-border-strong ${isDragged ? "opacity-40" : ""}`}
    >
      <ContextMenu>
        <ContextMenuTrigger
          onPointerDown={(event) => onPointerDown?.(event, task)}
          className="flex flex-col gap-[4px] px-[10px] pt-[6px] pb-[10px]"
        >
          <div className="flex h-[22px] items-center gap-[6px] text-[12px] text-subtle">
            {(task.number !== undefined || task.projectId !== undefined) && (
              <span className="shrink-0 tabular-nums">{taskNumber(task)}</span>
            )}
            {parent !== undefined && (
              <span title={`상위 태스크: ${parent}`} className="min-w-0 truncate">
                <span className="sr-only">상위 태스크: </span>
                {parent}
              </span>
            )}
            <DropdownMenu>
              {/* The margin brings all of its column into view with it, or the 보드 would snap back to the one before. */}
              <DropdownMenuTrigger
                ref={trigger}
                aria-label={`${task.title} 메뉴`}
                className={`${ROW_MENU_TRIGGER} z-1 -mr-[4px] ml-auto scroll-ml-[80cqw]`}
              >
                <Icon name="more" size={14} />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">{menu}</DropdownMenuContent>
            </DropdownMenu>
          </div>
          {/* All of the card presses it. */}
          <Link
            to="/tasks/$taskId"
            params={{ taskId: task._id }}
            draggable={false}
            className={`line-clamp-3 text-[14px] leading-[1.45] break-keep wrap-anywhere outline-hidden after:absolute after:inset-0 after:rounded-lg focus-visible:after:outline-2 focus-visible:after:outline-accent focus-visible:after:outline-solid ${
              isClosed(task.status) ? "text-subtle" : "text-foreground"
            }`}
          >
            {task.title}
          </Link>
          <div className="flex flex-wrap items-center gap-x-[8px] gap-y-[4px] text-[12px] tabular-nums empty:hidden">
            <RowMarkers task={task} blocked={blocked} progress={progress} />
            {task.tags.map((tag) => (
              <span key={tag} className="max-w-full truncate rounded-sm bg-code-bg px-[6px] text-muted">
                {tag}
              </span>
            ))}
            <DueDate task={task} today={today} />
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent>{menu}</ContextMenuContent>
      </ContextMenu>
    </li>
  );
});

export function ProjectBoardShape(): ReactElement {
  return (
    <div className={BOARD}>
      {eachPlace([3, 4, 2, 2, 3], (cards, i) => (
        <div className={COLUMN}>
          <div className="flex h-[34px] items-center px-[12px]">
            <Bar className="w-[64px]" />
          </div>
          <div className="flex flex-col gap-[8px] px-[8px] pt-[4px]">
            {eachPlace({ length: cards }, (_, j) => (
              <div className="flex h-[84px] flex-col justify-center gap-[12px] rounded-lg border bg-canvas px-[10px]">
                <Bar className="w-[32px]" />
                <Bar className={barWidth(i + j)} />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
