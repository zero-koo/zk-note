/**
 * The 데일리 노트 section of the sidebar (issues #8, #43): the most recent
 * days with how many of their 태스크 are done, and the older ones folded by
 * month (zk-note#78). 데일리 노트 stay out of the list of 노트
 * (convex/tree.ts), so this list is where a past day is found again.
 */

import { Link, useParams } from "@tanstack/react-router";
import type { ReactElement, ReactNode } from "react";
import { useNewIds } from "~/components/drafts/new-ids.ts";
import { Icon } from "~/components/layout/icons.tsx";
import { Loading } from "~/components/layout/loading.tsx";
import { SaidAs } from "~/components/layout/SaidAs.tsx";
import { COUNT, ICON_BUTTON_SM, indent, ROW, ROW_SELECTED } from "~/components/layout/ui.ts";
import { useStoredOpen } from "~/components/layout/use-stored-open.ts";
import { useDayOf } from "~/components/notes/use-day-of.ts";
import { useQuery } from "~/lib/query-cache.tsx";
import { api } from "../../../convex/_generated/api.js";
import { LIST_LIMIT } from "../../../convex/limits.ts";
import { isClosed } from "../../../convex/taskStatus.ts";
import { dayLabel } from "./day-label.ts";
import { type Day, foldDays, type Month } from "./past-days.ts";
import { SectionHeader } from "./SectionHeader.tsx";
import { ShortList, useShownRow } from "./ShortList.tsx";
import { SidebarRowsShape } from "./SidebarRowsShape.tsx";

export const RECENT_DAYS = 5;

export function DailyNotes(): ReactElement {
  const days = useQuery(api.dailyNotes.list);
  const { noteId } = useParams({ strict: false }) as { noteId?: string };
  const openDay = useDayOf(noteId);
  const { keyOf } = useNewIds();
  const past = foldDays(days?.slice(RECENT_DAYS) ?? [], new Date().getFullYear());
  const ctx: RowContext = {
    openDay,
    keyOf,
    lastListed: days !== undefined && days.length >= LIST_LIMIT ? days.at(-1) : undefined,
  };

  return (
    <nav aria-label="데일리 노트" className="flex flex-col px-[8px] pt-[8px]">
      <SectionHeader title="데일리 노트">
        <Link to="/daily" aria-label="오늘의 데일리 노트 열기" title="오늘의 데일리 노트 열기" className={ICON_BUTTON_SM}>
          <Icon name="plus" size={14} />
        </Link>
      </SectionHeader>
      {days === undefined ? (
        <Loading className="px-[8px] py-[4px] text-subtle">
          {/* The days, and a 달 under them. */}
          <SidebarRowsShape count={RECENT_DAYS + 1} />
        </Loading>
      ) : (
        <ul aria-label="날짜별 데일리 노트">
          <DayRows ctx={ctx} days={days.slice(0, RECENT_DAYS)} depth={0} />
          <MonthRows ctx={ctx} months={past.months} depth={0} />
          {past.years.map(({ year, months }) => (
            <PeriodRow key={year} ctx={ctx} id={year} name={`${year}년`} days={months.flatMap((m) => m.days)} depth={0}>
              <ul>
                <MonthRows ctx={ctx} months={months} depth={1} />
              </ul>
            </PeriodRow>
          ))}
        </ul>
      )}
      {ctx.lastListed !== undefined && (
        <Link to="/calendar" className={`${ROW} text-[12px] text-subtle`}>
          더 오래된 날은 캘린더에서 보기
        </Link>
      )}
    </nav>
  );
}

interface RowContext {
  /** The day whose 노트 is on screen. */
  openDay: string | undefined;
  keyOf: (id: string) => string;
  /** The oldest day the list reached, when there may be older ones. */
  lastListed: Day | undefined;
}

function MonthRows({ ctx, months, depth }: { ctx: RowContext; months: Month[]; depth: number }): ReactElement {
  return (
    <>
      {months.map(({ month, days }) => {
        const name = `${Number(month.slice(5))}월`;
        const said = depth > 0 ? `${month.slice(0, 4)}년 ${name}` : name;
        return (
          <PeriodRow key={month} ctx={ctx} id={month} name={name} said={said} days={days} depth={depth}>
            <ShortList>
              <ul>
                <DayRows ctx={ctx} days={days} depth={depth + 1} />
              </ul>
            </ShortList>
          </PeriodRow>
        );
      })}
    </>
  );
}

function DayRows({ ctx, days, depth }: { ctx: RowContext; days: Day[]; depth: number }): ReactElement {
  return (
    <>
      {days.map((day) => (
        <DayRow key={ctx.keyOf(day._id)} day={day} depth={depth} isActive={day.date === ctx.openDay} />
      ))}
    </>
  );
}

/** A 달 or a 해, folded until this device opens it. While folded it is marked for the 노트 on screen that it holds. */
function PeriodRow({
  ctx,
  id,
  name,
  said = name,
  days,
  depth,
  children,
}: {
  ctx: RowContext;
  id: string;
  name: string;
  /** What a screen reader calls it, when `name` is not enough. */
  said?: string;
  days: Day[];
  depth: number;
  children: ReactNode;
}): ReactElement {
  const [isOpen, toggle] = useStoredOpen(`zk-note.shell.daily.${id}`, false);
  const isMarked = !isOpen && days.some(({ date }) => date === ctx.openDay);
  const hasMore = ctx.lastListed !== undefined && days.includes(ctx.lastListed);

  return (
    <li>
      <button
        type="button"
        aria-label={isOpen ? said : `${said}, 노트 ${days.length}개${hasMore ? " 이상" : ""}`}
        aria-expanded={isOpen}
        aria-current={isMarked ? "true" : undefined}
        onClick={toggle}
        className={`w-full text-left ${ROW} ${isMarked ? ROW_SELECTED : ""}`}
        style={{ paddingLeft: indent(depth) }}
      >
        <Icon name={isOpen ? "chevronDown" : "chevronRight"} size={14} className="text-subtle" />
        <span className="min-w-0 flex-1 truncate">{name}</span>
        {!isOpen && (
          <span className={COUNT}>
            {days.length}
            {hasMore ? "+" : null}
          </span>
        )}
      </button>
      {isOpen ? children : null}
    </li>
  );
}

function DayRow({ day, depth, isActive }: { day: Day; depth: number; isActive: boolean }): ReactElement {
  const tasks = useQuery(api.tasks.list, { linkedDate: day.date });
  const done = tasks?.filter((t) => isClosed(t.status)).length ?? 0;
  // The recent days are in no <ShortList>, and would scroll the whole sidebar.
  const row = useShownRow(isActive && depth > 0);

  return (
    <li ref={row}>
      <Link
        to="/notes/$noteId"
        params={{ noteId: day._id }}
        aria-current={isActive ? "page" : undefined}
        className={`${ROW} ${isActive ? ROW_SELECTED : ""}`}
        style={{ paddingLeft: indent(depth) }}
      >
        <Icon name="calendar" className="text-subtle" />
        <span className="min-w-0 flex-1 truncate">{dayLabel(day.date, "short")}</span>
        {tasks !== undefined && tasks.length > 0 && (
          <SaidAs
            className={COUNT}
            title={`태스크 ${done}/${tasks.length} 완료`}
            label={`태스크 ${tasks.length}개 중 ${done}개 완료`}
          >
            {done}/{tasks.length}
          </SaidAs>
        )}
      </Link>
    </li>
  );
}
