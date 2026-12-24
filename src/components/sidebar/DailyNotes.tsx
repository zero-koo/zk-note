/**
 * The 데일리 노트 section of the sidebar (issues #8, #43): the most recent
 * days with how many of their 태스크 are done, and the rest one click away.
 * 데일리 노트 stay out of the list of 노트 (convex/tree.ts), so this list is
 * where a past day is found again.
 */
import { useState, type ReactElement } from "react";
import { Link, useParams } from "@tanstack/react-router";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { useNewIds } from "~/components/drafts/new-ids";
import { Icon } from "~/components/layout/icons";
import { SaidAs } from "~/components/layout/SaidAs";
import { COUNT, ICON_BUTTON_SM, ROW, ROW_SELECTED } from "~/components/layout/ui";
import { useQuery, useUncachedQuery } from "~/lib/query-cache";
import { dayLabel } from "./day-label";
import { Loading } from "../layout/loading";
import { SidebarRowsShape } from "./SidebarRowsShape";
import { SectionHeader } from "./SectionHeader";
import { isClosed } from "../../../convex/taskStatus";

export const RECENT_DAYS = 5;

export function DailyNotes(): ReactElement {
  const days = useQuery(api.dailyNotes.list);
  const { noteId: activeNoteId } = useParams({ strict: false }) as {
    noteId?: string;
  };
  const { idOf, keyOf } = useNewIds();
  const [showAll, setShowAll] = useState(false);

  const shown = days === undefined || showAll ? days : days.slice(0, RECENT_DAYS);

  return (
    <nav aria-label="데일리 노트" className="flex flex-col px-[8px] pt-[8px]">
      <SectionHeader title="데일리 노트">
        <Link to="/daily" aria-label="오늘의 데일리 노트 열기" title="오늘의 데일리 노트 열기" className={ICON_BUTTON_SM}>
          <Icon name="plus" size={14} />
        </Link>
      </SectionHeader>
      {shown === undefined ? (
        <Loading className="px-[8px] py-[4px] text-subtle">
          {/* The days, and 「지난 날 모두 보기」 under them. */}
          <SidebarRowsShape count={RECENT_DAYS + 1} />
        </Loading>
      ) : (
        <ul aria-label="날짜별 데일리 노트">
          {shown.map((day, i) => (
            <DayRow
              key={keyOf(day._id)}
              id={day._id}
              date={day.date}
              active={activeNoteId !== undefined && day._id === idOf(activeNoteId)}
              recent={i < RECENT_DAYS}
            />
          ))}
        </ul>
      )}
      {days !== undefined && days.length > RECENT_DAYS && (
        <button type="button" onClick={() => setShowAll((v) => !v)} className={`${ROW} text-[12px] text-subtle`}>
          {showAll ? "최근 것만 보기" : `지난 날 모두 보기 (${days.length})`}
        </button>
      )}
    </nav>
  );
}

function DayRow({
  id,
  date,
  active,
  recent,
}: {
  id: Id<"notes">;
  date: string;
  active: boolean;
  /** Among the days shown before 「지난 날 모두 보기」. */
  recent: boolean;
}): ReactElement {
  const cached = useQuery(api.tasks.list, recent ? { linkedDate: date } : "skip");
  // biome-ignore lint/plugin/no-uncached-query: 「지난 날 모두 보기」 opens one per day ever written; held, a year of them would push every screen out of the cache.
  const past = useUncachedQuery(api.tasks.list, recent ? "skip" : { linkedDate: date });
  const tasks = recent ? cached : past;
  const done = tasks?.filter((t) => isClosed(t.status)).length ?? 0;

  return (
    <li>
      <Link
        to="/notes/$noteId"
        params={{ noteId: id }}
        aria-current={active ? "page" : undefined}
        className={`${ROW} ${active ? ROW_SELECTED : ""}`}
      >
        <Icon name="calendar" className="text-subtle" />
        <span className="min-w-0 flex-1 truncate">{dayLabel(date, "short")}</span>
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
