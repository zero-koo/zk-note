/**
 * The sidebar's 주요 화면: 오늘 · 태스크 (남은 개수) · 캘린더 (issue #43).
 */
import type { ReactElement } from "react";
import { useQuery } from "convex/react";
import { Link, useParams } from "@tanstack/react-router";
import { api } from "../../../convex/_generated/api";
import { localDate } from "~/lib/local-date";
import { Icon } from "~/components/layout/icons";
import { COUNT, ROW, ROW_SELECTED } from "~/components/layout/ui";

export function PrimaryNav(): ReactElement {
  const todo = useQuery(api.tasks.list, { status: "todo" });
  const inProgress = useQuery(api.tasks.list, { status: "in_progress" });
  const days = useQuery(api.dailyNotes.list);
  const { noteId } = useParams({ strict: false }) as { noteId?: string };

  const today = localDate(new Date());
  const onToday =
    noteId !== undefined && days?.some((d) => d._id === noteId && d.date === today) === true;
  const remaining =
    todo !== undefined && inProgress !== undefined ? todo.length + inProgress.length : undefined;

  return (
    <nav aria-label="주요 화면" className="flex flex-col px-[8px] pb-[4px] font-medium">
      <Link
        to="/daily"
        aria-current={onToday ? "page" : undefined}
        className={`${ROW} ${onToday ? ROW_SELECTED : ""}`}
      >
        <Icon name="home" className="text-subtle" />
        <span className="min-w-0 flex-1 truncate">오늘</span>
      </Link>
      <Link to="/tasks" className={ROW} activeProps={{ className: ROW_SELECTED }}>
        <Icon name="checks" className="text-subtle" />
        <span className="min-w-0 flex-1 truncate">태스크</span>
        {remaining !== undefined && remaining > 0 && (
          <span className={COUNT} aria-label={`남은 태스크 ${remaining}개`}>
            {remaining}
          </span>
        )}
      </Link>
      <Link to="/calendar" className={ROW} activeProps={{ className: ROW_SELECTED }}>
        <Icon name="calendar" className="text-subtle" />
        <span className="min-w-0 flex-1 truncate">캘린더</span>
        <span className="text-[11px] text-subtle">준비 중</span>
      </Link>
    </nav>
  );
}
