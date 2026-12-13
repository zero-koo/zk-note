/**
 * The 캘린더 월간 뷰 (issue #51, DESIGN.md 「Components › 캘린더」): a six-week
 * grid marking each day's 데일리 노트 and counting the 태스크 due on it.
 * Clicking a day opens its 데일리 노트; arrows move the selected day, which the
 * right panel lists.
 */
import { useEffect, useRef, type KeyboardEvent, type ReactElement } from "react";
import { Icon } from "~/components/layout/icons";
import { FOCUS_RING, ICON_BUTTON } from "~/components/layout/ui";
import { dayLabel } from "~/components/sidebar/day-label";
import { localDate } from "~/lib/local-date";
import { addDays, addMonths, isOverdue, monthOf, summarize, WEEKDAYS, type DaySummary } from "./month";
import { useMonthData, useOpenDay, useSelectedDay } from "./use-calendar";

const KEY_MOVES: Record<string, (date: string) => string> = {
  ArrowLeft: (d) => addDays(d, -1),
  ArrowRight: (d) => addDays(d, 1),
  ArrowUp: (d) => addDays(d, -7),
  ArrowDown: (d) => addDays(d, 7),
  PageUp: (d) => addMonths(d, -1),
  PageDown: (d) => addMonths(d, 1),
};

export function CalendarMonth(): ReactElement {
  const [selected, select] = useSelectedDay();
  const { grid, data } = useMonthData(selected);
  const openDay = useOpenDay();
  const today = localDate(new Date());
  const days = data && summarize(data.dailyNotes, data.tasks);
  const month = monthOf(selected);
  const [year, monthNumber] = month.split("-").map(Number);

  const gridRef = useRef<HTMLDivElement>(null);
  const movedByKey = useRef(false);
  useEffect(() => {
    if (!movedByKey.current) return;
    movedByKey.current = false;
    gridRef.current?.querySelector<HTMLElement>(`[data-date="${selected}"]`)?.focus();
  }, [selected]);

  const onKeyDown = (e: KeyboardEvent) => {
    const move = KEY_MOVES[e.key];
    if (move === undefined) return;
    e.preventDefault();
    movedByKey.current = true;
    select(move(selected));
  };

  return (
    <section aria-label="월간 캘린더" className="flex flex-col gap-[16px]">
      <header className="flex items-center gap-[8px]">
        <h1 className="flex-1 text-[20px] leading-[1.4] font-bold tracking-[-0.015em] tabular-nums">
          {year}년 {monthNumber}월
        </h1>
        <button
          type="button"
          onClick={() => select(today)}
          className={`h-[28px] rounded-md border border-border-strong px-[10px] text-[13px] font-medium text-foreground hover:bg-hover ${FOCUS_RING}`}
        >
          오늘
        </button>
        <button type="button" aria-label="이전 달" title="이전 달" onClick={() => select(addMonths(selected, -1))} className={ICON_BUTTON}>
          <Icon name="chevronRight" className="rotate-180" />
        </button>
        <button type="button" aria-label="다음 달" title="다음 달" onClick={() => select(addMonths(selected, 1))} className={ICON_BUTTON}>
          <Icon name="chevronRight" />
        </button>
      </header>
      <div
        ref={gridRef}
        role="grid"
        aria-label={`${year}년 ${monthNumber}월`}
        aria-busy={data === undefined}
        onKeyDown={onKeyDown}
        className="overflow-hidden rounded-xl border"
      >
        <div role="row" className="grid grid-cols-7 border-b bg-sidebar">
          {WEEKDAYS.map((w) => (
            <div key={w} role="columnheader" className="py-[6px] text-center text-[12px] font-semibold text-muted">
              {w}
            </div>
          ))}
        </div>
        {Array.from({ length: grid.length / 7 }, (_, week) => (
          <div key={week} role="row" className="grid grid-cols-7 border-b last:border-b-0">
            {grid.slice(week * 7, week * 7 + 7).map((date) => (
              <DayCell
                key={date}
                date={date}
                day={days?.get(date)}
                inMonth={monthOf(date) === month}
                today={today}
                selected={date === selected}
                onOpen={() => openDay(date)}
              />
            ))}
          </div>
        ))}
      </div>
      <p className="text-[12px] text-subtle mobile:hidden">
        날짜를 누르면 그날의 데일리 노트가 열립니다. 화살표로 날짜를, PageUp·PageDown 으로 달을 옮깁니다.
      </p>
    </section>
  );
}

function DayCell({
  date,
  day,
  inMonth,
  today,
  selected,
  onOpen,
}: {
  date: string;
  day: DaySummary | undefined;
  inMonth: boolean;
  today: string;
  selected: boolean;
  onOpen: () => void;
}): ReactElement {
  const isToday = date === today;
  const overdue = day !== undefined && isOverdue(date, day, today);
  const label = [
    dayLabel(date, "long"),
    isToday && "오늘",
    day?.hasNote && "데일리 노트 있음",
    day !== undefined && day.total > 0 && `태스크 ${day.total}개 중 ${day.left}개 남음`,
    overdue && "기한 지남",
  ]
    .filter(Boolean)
    .join(", ");

  return (
    <div role="gridcell" aria-selected={selected} className="border-r last:border-r-0">
      <button
        type="button"
        data-date={date}
        tabIndex={selected ? 0 : -1}
        aria-label={label}
        aria-current={isToday ? "date" : undefined}
        onClick={onOpen}
        className={`flex h-[96px] w-full flex-col items-start gap-[6px] p-[8px] text-left mobile:h-[64px] mobile:gap-[4px] mobile:p-[6px] ${
          selected ? "bg-selected" : "hover:bg-hover"
        } ${isToday ? "ring-[1.5px] ring-accent ring-inset" : ""} outline-hidden focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent`}
      >
        <span className="flex w-full items-center gap-[6px]">
          <span
            className={`text-[13px] tabular-nums ${isToday ? "font-bold text-accent-fg" : inMonth ? "font-medium text-foreground" : "text-subtle"}`}
          >
            {Number(date.slice(8))}
          </span>
          {day?.hasNote && <span aria-hidden="true" className="size-[6px] rounded-full bg-muted" />}
        </span>
        {day !== undefined && day.total > 0 && (
          <span
            aria-hidden="true"
            className={`mt-auto text-[12px] tabular-nums mobile:text-[11px] ${
              overdue ? "font-semibold text-warning" : day.left === 0 ? "text-subtle" : "text-muted"
            }`}
          >
            <span className="mobile:hidden">남음 </span>
            {day.left}/{day.total}
          </span>
        )}
      </button>
    </div>
  );
}
