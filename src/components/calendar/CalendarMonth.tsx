// biome-ignore-all lint/a11y/useSemanticElements: a grid of days laid out with CSS, whose weeks share out the height, is no <table>.
/**
 * The 캘린더 월간 뷰 (issues #51, #81, DESIGN.md 「Components › 캘린더」): a
 * six-week grid naming the open 태스크 due each day. Clicking a day selects
 * it, which the right panel shows, or a sheet while the panel is not on
 * screen; double-click and Enter open its 데일리 노트.
 */

import { Link } from "@tanstack/react-router";
import { type KeyboardEvent, type MouseEvent, type ReactElement, useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "~/components/layout/icons.tsx";
import { Spinner } from "~/components/layout/loading.tsx";
import { useRightPanelShown } from "~/components/layout/right-panel.ts";
import { FOCUS_RING, ICON_BUTTON } from "~/components/layout/ui.ts";
import { useIsMobile } from "~/components/layout/use-mobile.ts";
import { ProjectIcon, ProjectName } from "~/components/projects/ProjectIcon.tsx";
import { useProjectOf } from "~/components/projects/use-project-of.ts";
import { dayLabel } from "~/components/sidebar/day-label.ts";
import { StatusBox } from "~/components/tasks/status-menu.tsx";
import { Tooltip, TooltipContent, TooltipTrigger } from "~/components/ui/tooltip.tsx";
import { useConnection } from "~/lib/connection.tsx";
import { localDate } from "~/lib/local-date.ts";
import type { GoogleEvent } from "../../../convex/googleEvent.ts";
import { useNewIds } from "../drafts/new-ids.ts";
import { eachPlace } from "../ui/each-place.tsx";
import { DaySheet } from "./DaySheet.tsx";
import { GoogleMark } from "./GoogleMark.tsx";
import { startTime } from "./google-events.ts";
import { addDays, addMonths, cellLines, isOverdue, monthOf, share, WEEKDAYS } from "./month.ts";
import { type CalendarDay, useMonthData, useOpenDay, useSelectedDay } from "./use-calendar.ts";
import { useGoogleEvents, useLookAtGoogle } from "./use-google-events.ts";

const KEY_MOVES: Record<string, (date: string) => string> = {
  ArrowLeft: (d) => addDays(d, -1),
  ArrowRight: (d) => addDays(d, 1),
  ArrowUp: (d) => addDays(d, -7),
  ArrowDown: (d) => addDays(d, 7),
  PageUp: (d) => addMonths(d, -1),
  PageDown: (d) => addMonths(d, 1),
};

/** The most 상태 표시 a narrow cell has room for. */
const MARKS = 4;

const NO_DAY: CalendarDay = { open: [], closed: [] };
const NO_EVENTS: GoogleEvent[] = [];

export function CalendarMonth(): ReactElement {
  const [selected, select] = useSelectedDay();
  const { grid, days } = useMonthData(selected);
  const google = useGoogleEvents(grid);
  useLookAtGoogle(grid[0]);
  const projectOf = useProjectOf();
  const { isOffline } = useConnection();
  const open = useOpenDay();
  const openDay = (date: string) => open(date, days?.get(date)?.note?._id);
  const mobile = useIsMobile();
  const panelShown = useRightPanelShown();
  const [sheetOpen, setSheetOpen] = useState(false);
  if (panelShown && sheetOpen) {
    setSheetOpen(false);
  }
  const today = localDate(new Date());
  const month = monthOf(selected);
  const [year, monthNumber] = month.split("-").map(Number);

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
    const move = KEY_MOVES[e.key];
    if (move === undefined) {
      return;
    }
    e.preventDefault();
    focusSelected.current = true;
    select(move(selected));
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
      setSheetOpen(date !== selected || !sheetOpen);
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
      aria-label="월간 캘린더"
      className={`relative flex flex-1 flex-col gap-[16px] mobile:gap-[12px] ${
        sheetOpen ? "[&_[data-date]]:scroll-mb-(--sheet-max-height)" : ""
      }`}
    >
      <header className="flex flex-wrap items-center gap-[8px] pointer-coarse:gap-x-[16px]">
        <h1 className="flex-1 text-[20px] leading-[1.4] whitespace-nowrap font-bold tracking-[-0.015em] tabular-nums">
          {year}년 {monthNumber}월
        </h1>
        {days === undefined && !isOffline && <Spinner />}
        <button
          type="button"
          onClick={() => select(today)}
          className={`touch-target h-[28px] rounded-md border border-border-strong px-[10px] text-[13px] font-medium text-foreground hover:bg-hover ${FOCUS_RING}`}
        >
          오늘
        </button>
        <button
          type="button"
          aria-label="이전 달"
          title="이전 달"
          onClick={() => select(addMonths(selected, -1))}
          className={ICON_BUTTON}
        >
          <Icon name="chevronRight" className="rotate-180" />
        </button>
        <button
          type="button"
          aria-label="다음 달"
          title="다음 달"
          onClick={() => select(addMonths(selected, 1))}
          className={ICON_BUTTON}
        >
          <Icon name="chevronRight" />
        </button>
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
        aria-label={`${year}년 ${monthNumber}월`}
        aria-busy={days === undefined}
        onKeyDown={onKeyDown}
        className="flex flex-col overflow-hidden rounded-xl border titles:flex-1"
      >
        {/* biome-ignore lint/a11y/useFocusableInteractive: a day's button takes the focus, as ARIA lets what is in a grid's cell do. */}
        <div role="row" className="grid grid-cols-7 border-b bg-sidebar">
          {WEEKDAYS.map((w) => (
            // biome-ignore lint/a11y/useFocusableInteractive: there is nothing to do on a weekday's name.
            <div key={w} role="columnheader" className="py-[6px] text-center text-[12px] font-semibold text-muted">
              {w}
            </div>
          ))}
        </div>
        {eachPlace({ length: grid.length / 7 }, (_, week) => (
          // biome-ignore lint/a11y/useFocusableInteractive: a day's button takes the focus.
          <div
            role="row"
            className="grid h-[52px] grid-cols-7 border-b last:border-b-0 titles:h-auto titles:min-h-[104px] titles:flex-1"
          >
            {grid.slice(week * 7, week * 7 + 7).map((date) => (
              <DayCell
                key={date}
                date={date}
                day={days?.get(date) ?? NO_DAY}
                events={google.events.get(date) ?? NO_EVENTS}
                inMonth={monthOf(date) === month}
                today={today}
                projectOf={projectOf}
                selected={date === selected}
                onPress={(e) => onPressDay(e, date)}
              />
            ))}
          </div>
        ))}
      </div>
      {/* Room to scroll the last weeks clear of the sheet. */}
      {sheetOpen ? <div aria-hidden="true" className="absolute top-full h-(--sheet-max-height) w-px" /> : null}
      {!panelShown && <DaySheet open={sheetOpen} onOpenChange={setSheetOpen} takeFocus={mobile} returnFocus={selectedCell} />}
    </section>
  );
}

function DayCell({
  date,
  day,
  events,
  inMonth,
  today,
  projectOf,
  selected,
  onPress,
}: {
  date: string;
  day: CalendarDay;
  events: GoogleEvent[];
  inMonth: boolean;
  today: string;
  projectOf: ReturnType<typeof useProjectOf>;
  selected: boolean;
  onPress: (e: MouseEvent<HTMLElement>) => void;
}): ReactElement {
  const { keyOf } = useNewIds();
  const isToday = date === today;
  const overdue = isOverdue(date, day, today);
  const tasks = [...day.open, ...day.closed];
  const lines = cellLines(day, events);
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
  const plainLook = inMonth ? "font-medium text-foreground" : "text-subtle";
  const pastLook = overdue ? "font-bold text-warning" : plainLook;
  const numberLook = isToday
    ? "-my-[2px] grid size-[22px] place-items-center rounded-full bg-accent font-bold text-on-accent titles:-ml-[4px]"
    : pastLook;

  return (
    // biome-ignore lint/a11y/useFocusableInteractive: its button takes the focus.
    <div role="gridcell" aria-selected={selected} className="grid min-w-0 border-r last:border-r-0">
      <button
        type="button"
        data-date={date}
        tabIndex={selected ? 0 : -1}
        aria-label={label}
        aria-current={isToday ? "date" : undefined}
        onClick={onPress}
        className={`flex min-w-0 flex-col items-center overflow-hidden gap-[4px] px-[2px] py-[5px] text-left titles:items-stretch titles:px-[8px] titles:pt-[6px] titles:pb-[8px] ${
          selected ? "bg-selected" : "hover:bg-hover"
        } outline-hidden focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent`}
      >
        <span className="relative flex items-center gap-[3px]">
          <span className={`text-[13px] leading-[20px] tabular-nums ${numberLook}`}>{Number(date.slice(8))}</span>
          {day.note ? (
            <Icon
              name="file"
              className="absolute left-full ml-[1px] size-[11px] text-subtle titles:static titles:ml-auto titles:size-[13px]"
            />
          ) : null}
        </span>
        <span className="flex flex-wrap justify-center gap-[3px] mobile:gap-[2px] titles:hidden">
          {tasks.slice(0, marks.tasks).map((task) => (
            <StatusBox key={keyOf(task._id)} status={task.status} size="mark" />
          ))}
          {eachPlace(events.slice(0, marks.events), () => (
            <GoogleMark size="mark" />
          ))}
        </span>
        <span className="hidden flex-col gap-[2px] titles:flex">
          {lines.tasks.map((task) => {
            const project = projectOf(task.projectId);
            return (
              <Tooltip key={keyOf(task._id)}>
                <TooltipTrigger
                  render={<span />}
                  className={`flex items-center gap-[5px] text-[12px] leading-[18px] ${inMonth ? "text-foreground" : "text-subtle"}`}
                >
                  <StatusBox status={task.status} size="sm" />
                  {/* Its place is kept until the 프로젝트 is known, or the title would move. */}
                  {task.projectId ? (
                    <span className="-mr-[2px] hidden w-[12px] shrink-0 @min-[840px]/month:block">
                      {project && <ProjectIcon color={project.color} size={12} />}
                    </span>
                  ) : null}
                  <span className="min-w-0 truncate">{task.title}</span>
                </TooltipTrigger>
                <TooltipContent>
                  {task.title}
                  {project && <ProjectName project={project} />}
                </TooltipContent>
              </Tooltip>
            );
          })}
          {eachPlace(lines.events, (event) => {
            const time = startTime(event, date);
            return (
              <Tooltip>
                <TooltipTrigger
                  render={<span />}
                  className={`flex items-center gap-[5px] text-[12px] leading-[18px] ${inMonth ? "text-muted" : "text-subtle"}`}
                >
                  <GoogleMark size="sm" />
                  <span className="min-w-0 truncate tabular-nums">
                    {time !== null && `${time} `}
                    {event.title}
                  </span>
                </TooltipTrigger>
                <TooltipContent>{event.title}</TooltipContent>
              </Tooltip>
            );
          })}
        </span>
        {lines.footer !== "" && (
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
