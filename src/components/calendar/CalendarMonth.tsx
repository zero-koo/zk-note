// biome-ignore-all lint/a11y/useSemanticElements: a grid of days laid out with CSS, whose weeks share out the height, is no <table>.
/**
 * The 캘린더 (issues #51, #81, zk-note#168, DESIGN.md 「Components › 캘린더」):
 * the six weeks of a month, or one week with more room for each day. Days name
 * the 태스크 due on them, which can be dragged to another day. Clicking a day
 * selects it, which the right panel shows, or a sheet while the panel is not
 * on screen; double-click and Enter open its 데일리 노트.
 */

import { Link } from "@tanstack/react-router";
import {
  type KeyboardEvent,
  type MouseEvent,
  type PointerEventHandler,
  type ReactElement,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { Icon } from "~/components/layout/icons.tsx";
import { Spinner } from "~/components/layout/loading.tsx";
import { useCalendarPanel, useRightPanelShown } from "~/components/layout/right-panel.ts";
import { SegmentSwitch } from "~/components/layout/SegmentSwitch.tsx";
import { FOCUS_RING, ICON_BUTTON } from "~/components/layout/ui.ts";
import { useIsMobile } from "~/components/layout/use-mobile.ts";
import { ProjectIcon, ProjectName } from "~/components/projects/ProjectIcon.tsx";
import { useProjectOf } from "~/components/projects/use-project-of.ts";
import { dayLabel } from "~/components/sidebar/day-label.ts";
import { StatusBox } from "~/components/tasks/status-menu.tsx";
import { UndoNotice } from "~/components/tasks/UndoNotice.tsx";
import { Tooltip, TooltipContent, TooltipTrigger } from "~/components/ui/tooltip.tsx";
import { useConnection } from "~/lib/connection.tsx";
import { localDate } from "~/lib/local-date.ts";
import type { GoogleEvent } from "../../../convex/googleEvent.ts";
import { isClosed } from "../../../convex/taskStatus.ts";
import { useNewIds } from "../drafts/new-ids.ts";
import { eachPlace } from "../ui/each-place.tsx";
import { DayDetail } from "./DayDetail.tsx";
import { DaySheet } from "./DaySheet.tsx";
import { GoogleMark } from "./GoogleMark.tsx";
import { startTime } from "./google-events.ts";
import {
  addDays,
  addMonths,
  type CalendarView,
  cellLines,
  isOverdue,
  monthOf,
  share,
  titleOf,
  WEEKDAYS,
  weekOf,
} from "./month.ts";
import {
  type CalendarDay,
  type CalendarTask,
  useCalendarView,
  useMonthData,
  useOpenDay,
  useSelectedDay,
  VIEWS,
} from "./use-calendar.ts";
import { type TaskDrag, useDayMoves } from "./use-day-moves.ts";
import { useGoogleEvents, useLookAtGoogle } from "./use-google-events.ts";

/** To the month or the week before (-1) or after (1). */
const TURN: Record<CalendarView, { name: string; by: (date: string, step: -1 | 1) => string }> = {
  month: { name: "달", by: addMonths },
  week: { name: "주", by: (date, step) => addDays(date, 7 * step) },
};

const ARROWS: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
const PAGES: Record<string, -1 | 1> = { PageUp: -1, PageDown: 1 };

/** The most 상태 표시 a narrow cell has room for. */
const MARKS = 4;

const NO_DAY: CalendarDay = { open: [], closed: [] };
const NO_EVENTS: GoogleEvent[] = [];

export function CalendarMonth(): ReactElement {
  const [selected, select] = useSelectedDay();
  const [view, chooseView] = useCalendarView();
  const isWeek = view === "week";
  const week = weekOf(selected);
  // A week in two months stays as it is when a day of the other one is selected.
  const monthDay = isWeek ? week[0] : selected;
  const { grid, days, tasks, isFromDevice } = useMonthData(monthDay);
  const shown = isWeek ? week : grid;
  const google = useGoogleEvents(grid);
  useLookAtGoogle(grid[0]);
  const projectOf = useProjectOf();
  const { isOffline } = useConnection();
  const open = useOpenDay();
  const openDay = (date: string) => open(date, days?.get(date)?.note?._id);
  const mobile = useIsMobile();
  const panelShown = useRightPanelShown();
  const panel = useCalendarPanel();
  /** What opened the sheet, while it is open. A key goes on in it. */
  const [openedBy, setOpenedBy] = useState<"pointer" | "key" | null>(null);
  const sheetOpen = openedBy !== null;
  const closeSheet = () => setOpenedBy(null);
  // The sheet would cover the 되돌리기.
  const moves = useDayMoves(tasks, isFromDevice, (date) => grid.includes(date), closeSheet);
  const { drag } = moves;
  if (panelShown && sheetOpen) {
    closeSheet();
  }
  const today = localDate(new Date());
  const month = monthOf(selected);
  const title = titleOf(view, selected);
  const turn = TURN[view];

  const gridRef = useRef<HTMLDivElement>(null);
  const selectedCell = useCallback(
    () => gridRef.current?.querySelector<HTMLElement>(`[data-date="${selected}"]`) ?? null,
    [selected],
  );
  const focusSelected = useRef(false);
  useEffect(() => {
    if (!focusSelected.current) {
      return;
    }
    focusSelected.current = false;
    selectedCell()?.focus();
  }, [selectedCell]);
  useEffect(() => {
    if (sheetOpen) {
      selectedCell()?.scrollIntoView({ block: "nearest" });
    }
  }, [selectedCell, sheetOpen]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Enter") {
      e.preventDefault();
      openDay(selected);
      return;
    }
    let to: string;
    if (e.key in ARROWS) {
      to = addDays(selected, ARROWS[e.key]);
    } else if (e.key in PAGES) {
      to = turn.by(selected, PAGES[e.key]);
    } else {
      return;
    }
    e.preventDefault();
    focusSelected.current = true;
    select(to);
  };

  const onPressDay = (e: MouseEvent<HTMLElement>, date: string) => {
    // A double-click's second click may land elsewhere: the first can turn the month, scroll the grid or raise the sheet.
    const onNextClick = (next: globalThis.MouseEvent) => {
      if (next.detail !== 2) {
        return;
      }
      next.preventDefault();
      next.stopPropagation();
      openDay(date);
    };
    globalThis.addEventListener("click", onNextClick, { capture: true, once: true });
    if (!panelShown) {
      const by = e.detail === 0 ? "key" : "pointer";
      setOpenedBy(date === selected && sheetOpen ? null : by);
    }
    if (!mobile) {
      // WebKit does not focus a clicked button, and the arrows start from the focused day.
      e.currentTarget.focus();
      focusSelected.current = date !== selected;
    }
    select(date);
  };

  return (
    <section
      aria-label={isWeek ? "주간 캘린더" : "월간 캘린더"}
      className={`relative flex flex-1 flex-col gap-[16px] mobile:gap-[12px] ${
        sheetOpen ? "[&_[data-date]]:scroll-mb-(--sheet-max-height)" : ""
      }`}
    >
      <header className="flex flex-wrap items-center gap-[8px] pointer-coarse:gap-x-[16px]">
        <h1 className="flex-1 text-[20px] leading-[1.4] whitespace-nowrap font-bold tracking-[-0.015em] tabular-nums">
          {title}
        </h1>
        {days === undefined && !isOffline && <Spinner />}
        {/* A line of its own on a phone, as the title of a week leaves too little room for all of it. */}
        <div className="flex items-center gap-[8px] pointer-coarse:gap-x-[16px] mobile:w-full">
          <SegmentSwitch label="보기" options={VIEWS} chosen={view} onChoose={chooseView} />
          <button
            type="button"
            onClick={() => select(today)}
            className={`touch-target h-[28px] rounded-md border border-border-strong mobile:ml-auto px-[10px] text-[13px] font-medium text-foreground hover:bg-hover ${FOCUS_RING}`}
          >
            오늘
          </button>
          <button
            type="button"
            aria-label={`이전 ${turn.name}`}
            title={`이전 ${turn.name}`}
            onClick={() => select(turn.by(selected, -1))}
            className={ICON_BUTTON}
          >
            <Icon name="chevronRight" className="rotate-180" />
          </button>
          <button
            type="button"
            aria-label={`다음 ${turn.name}`}
            title={`다음 ${turn.name}`}
            onClick={() => select(turn.by(selected, 1))}
            className={ICON_BUTTON}
          >
            <Icon name="chevronRight" />
          </button>
        </div>
      </header>
      {google.trouble === "lost" && (
        <p role="status" className="-mt-[4px] text-[13px] text-warning">
          구글 캘린더의 연결이 풀렸습니다. 마지막으로 받은 일정을 보입니다.{" "}
          <Link
            to="/settings"
            hash="google-calendar"
            className={`touch-target whitespace-nowrap rounded-sm font-semibold underline ${FOCUS_RING}`}
          >
            다시 연결
          </Link>
        </p>
      )}
      {google.isCut ? <p className="-mt-[4px] text-[13px] text-muted">구글 일정이 많아 일부만 보입니다.</p> : null}
      <div
        ref={gridRef}
        role="grid"
        aria-label={title}
        aria-busy={days === undefined}
        onKeyDown={onKeyDown}
        className={`flex flex-col overflow-hidden rounded-xl border titles:flex-1 ${
          // What is under the pointer is then the day, and no tooltip opens.
          drag.dragged ? "**:cursor-grabbing **:data-line:pointer-events-none" : ""
        }`}
      >
        {/* biome-ignore lint/a11y/useFocusableInteractive: a day's button takes the focus, as ARIA lets what is in a grid's cell do. */}
        <div role="row" className={`grid-cols-7 border-b bg-sidebar ${isWeek ? "hidden titles:grid" : "grid"}`}>
          {WEEKDAYS.map((w) => (
            // biome-ignore lint/a11y/useFocusableInteractive: there is nothing to do on a weekday's name.
            <div key={w} role="columnheader" className="py-[6px] text-center text-[12px] font-semibold text-muted">
              {w}
            </div>
          ))}
        </div>
        {eachPlace({ length: shown.length / 7 }, (_, row) => (
          // biome-ignore lint/a11y/useFocusableInteractive: a day's button takes the focus.
          <div
            role="row"
            className={
              isWeek
                ? "grid titles:min-h-[360px] titles:flex-1 titles:grid-cols-7"
                : "grid h-[52px] grid-cols-7 border-b last:border-b-0 titles:h-auto titles:min-h-[104px] titles:flex-1"
            }
          >
            {shown.slice(row * 7, row * 7 + 7).map((date) => (
              <DayCell
                key={date}
                date={date}
                day={days?.get(date) ?? NO_DAY}
                events={google.events.get(date) ?? NO_EVENTS}
                view={view}
                inMonth={isWeek || monthOf(date) === month}
                today={today}
                projectOf={projectOf}
                selected={date === selected}
                drag={drag}
                onPress={(e) => onPressDay(e, date)}
              />
            ))}
          </div>
        ))}
      </div>
      {/* Room to scroll the last weeks clear of the sheet. */}
      {sheetOpen ? <div aria-hidden="true" className="absolute top-full h-(--sheet-max-height) w-px" /> : null}
      {/* No taller for having something to say. */}
      <div className="pointer-events-none sticky bottom-[16px] z-10 mt-auto flex h-0 items-end justify-center titles:-mt-[16px]">
        <UndoNotice notice={moves.notice} onDismiss={moves.dismiss} />
      </div>
      {!panelShown && (
        <DaySheet
          open={sheetOpen}
          onClose={closeSheet}
          takeFocus={mobile || openedBy === "key"}
          returnFocus={selectedCell}
          monthDay={monthDay}
          moves={moves}
        />
      )}
      {panelShown && panel ? createPortal(<DayDetail monthDay={monthDay} moves={moves} />, panel) : null}
    </section>
  );
}

function DayCell({
  date,
  day,
  events,
  view,
  inMonth,
  today,
  projectOf,
  selected,
  drag,
  onPress,
}: {
  date: string;
  day: CalendarDay;
  events: GoogleEvent[];
  view: CalendarView;
  inMonth: boolean;
  today: string;
  projectOf: ReturnType<typeof useProjectOf>;
  selected: boolean;
  drag: TaskDrag;
  onPress: (e: MouseEvent<HTMLElement>) => void;
}): ReactElement {
  const { keyOf } = useNewIds();
  const isToday = date === today;
  const overdue = isOverdue(date, day, today);
  const tasks = [...day.open, ...day.closed];
  const isWeek = view === "week";
  const lines = cellLines(day, events, view);
  const marks = share(tasks.length, events.length, MARKS);
  const label = [
    dayLabel(date, "long"),
    isToday && "오늘",
    day.note && "데일리 노트 있음",
    tasks.length > 0 && `태스크 ${tasks.length}개 중 ${day.open.length}개 남음`,
    overdue && "기한 지남",
    events.length > 0 && `구글 일정 ${events.length}개`,
  ]
    .filter(Boolean)
    .join(", ");
  const plainColor = inMonth ? "text-foreground" : "text-subtle";
  const plainLook = `${inMonth ? "font-medium" : ""} ${plainColor}`;
  const pastLook = overdue ? "font-bold text-warning" : plainLook;
  const numberLook = isToday
    ? "-my-[2px] grid size-[22px] place-items-center rounded-full bg-accent font-bold text-on-accent titles:-ml-[4px]"
    : pastLook;

  return (
    // biome-ignore lint/a11y/useFocusableInteractive: its button takes the focus.
    <div
      role="gridcell"
      aria-selected={selected}
      className={`grid min-w-0 ${
        isWeek
          ? "border-b last:border-b-0 titles:border-r titles:border-b-0 titles:last:border-r-0"
          : "border-r last:border-r-0"
      }`}
    >
      <button
        type="button"
        data-date={date}
        tabIndex={selected ? 0 : -1}
        aria-label={label}
        aria-current={isToday ? "date" : undefined}
        onClick={onPress}
        className={`flex min-w-0 overflow-hidden text-left titles:flex-col titles:items-stretch titles:gap-[4px] titles:px-[8px] titles:pt-[6px] titles:pb-[8px] ${
          isWeek
            ? "min-h-[52px] items-start gap-[8px] px-[12px] py-[10px]"
            : "flex-col items-center gap-[4px] px-[2px] py-[5px]"
        } ${selected ? "bg-selected" : "hover:bg-hover"} ${
          drag.dragged?.over === date ? "shadow-[inset_0_0_0_1px_var(--color-accent)]" : ""
        } outline-hidden focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent`}
      >
        <span className={`relative flex items-center gap-[3px] ${isWeek ? "w-[64px] shrink-0 titles:w-auto" : ""}`}>
          {isWeek ? (
            <span className="w-[16px] text-[12px] text-muted titles:hidden">{WEEKDAYS[weekOf(date).indexOf(date)]}</span>
          ) : null}
          <span className={`text-[13px] leading-[20px] tabular-nums ${numberLook}`}>{Number(date.slice(8))}</span>
          {day.note ? (
            <Icon
              name="file"
              className={`text-subtle titles:static titles:ml-auto titles:size-[13px] ${
                isWeek ? "size-[13px]" : "absolute left-full ml-[1px] size-[11px]"
              }`}
            />
          ) : null}
        </span>
        {isWeek ? null : (
          <span className="flex flex-wrap justify-center gap-[3px] mobile:gap-[2px] titles:hidden">
            {tasks.slice(0, marks.tasks).map((task) => (
              <StatusBox key={keyOf(task._id)} status={task.status} size="mark" />
            ))}
            {eachPlace(events.slice(0, marks.events), () => (
              <GoogleMark size="mark" />
            ))}
          </span>
        )}
        <span
          className={
            isWeek ? "flex min-w-0 flex-1 flex-col gap-[4px] titles:flex-none" : "hidden flex-col gap-[2px] titles:flex"
          }
        >
          {lines.tasks.map((task) => (
            <TaskLine
              key={keyOf(task._id)}
              task={task}
              project={projectOf(task.projectId)}
              isWeek={isWeek}
              color={plainColor}
              drag={drag}
            />
          ))}
          {eachPlace(lines.events, (event) => {
            const time = startTime(event, date);
            return (
              <Line
                isWeek={isWeek}
                className={inMonth ? "text-muted" : "text-subtle"}
                mark={<GoogleMark size="sm" />}
                hint={event.title}
              >
                {time !== null && `${time} `}
                {event.title}
              </Line>
            );
          })}
          {isWeek && lines.footer !== "" && <span className="text-[12px] text-subtle">{lines.footer}</span>}
        </span>
        {!isWeek && lines.footer !== "" && (
          <span
            className={`mt-auto hidden items-center gap-[4px] text-[11px] leading-[15px] font-medium tabular-nums titles:flex ${selected ? "text-muted" : "text-subtle"}`}
          >
            {lines.isAllClosed ? <Icon name="check" size={12} strokeWidth={3} /> : null}
            <span className="truncate">{lines.footer}</span>
          </span>
        )}
      </button>
    </div>
  );
}

function TaskLine({
  task,
  project,
  isWeek,
  color,
  drag: { dragged, onPointerDown },
}: {
  task: CalendarTask;
  project: ReturnType<ReturnType<typeof useProjectOf>>;
  isWeek: boolean;
  color: string;
  drag: TaskDrag;
}): ReactElement {
  const look = isClosed(task.status) ? "text-subtle line-through" : color;
  return (
    <Line
      isWeek={isWeek}
      className={`select-none [-webkit-touch-callout:none] ${look} ${dragged?.taskId === task._id ? "opacity-40" : ""}`}
      onPointerDown={onPointerDown && ((event) => onPointerDown(event, task))}
      mark={
        <>
          <StatusBox status={task.status} size="sm" />
          {/* Its place is kept until the 프로젝트 is known, or the title would move. */}
          {task.projectId ? (
            <span className="-mr-[2px] hidden w-[12px] shrink-0 @min-[840px]/month:block">
              {project ? <ProjectIcon color={project.color} size={12} /> : null}
            </span>
          ) : null}
        </>
      }
      hint={
        <>
          {task.title}
          {project ? <ProjectName project={project} /> : null}
        </>
      }
    >
      {task.dueTime !== undefined && `${task.dueTime} `}
      {task.title}
    </Line>
  );
}

/** A line of a day: a mark, and a title that is cut short sooner in a month than in a week. */
function Line({
  isWeek,
  className,
  mark,
  hint,
  onPointerDown,
  children,
}: {
  isWeek: boolean;
  className: string;
  mark: ReactNode;
  hint: ReactNode;
  onPointerDown?: PointerEventHandler<HTMLElement>;
  children: ReactNode;
}): ReactElement {
  return (
    <Tooltip>
      <TooltipTrigger
        render={<span />}
        data-line=""
        onPointerDown={onPointerDown}
        className={`flex gap-[5px] text-[12px] leading-[18px] ${
          isWeek
            ? "items-start *:first:mt-[3px] mobile:text-[14px] mobile:leading-[20px] mobile:*:first:mt-[4px] pointer-coarse:py-[6px]"
            : "items-center"
        } ${className}`}
      >
        {mark}
        <span className={`min-w-0 tabular-nums ${isWeek ? "line-clamp-2 break-words" : "truncate"}`}>{children}</span>
      </TooltipTrigger>
      <TooltipContent>{hint}</TooltipContent>
    </Tooltip>
  );
}
