/**
 * The sidebar's 주요 화면: 오늘 · 태스크 (남은 개수) · 프로젝트 · 캘린더 (issue #43).
 */
import type { ReactElement } from "react";
import { useQuery } from "convex/react";
import { Link } from "@tanstack/react-router";
import { api } from "../../../convex/_generated/api";
import { Icon } from "~/components/layout/icons";
import { COUNT, ROW, ROW_SELECTED } from "~/components/layout/ui";
import { useOnToday } from "./use-on-today";
import { isClosed } from "../../../convex/taskStatus";

export function PrimaryNav(): ReactElement {
  const tasks = useQuery(api.tasks.list, {});
  const onToday = useOnToday();
  const remaining = tasks?.filter((task) => !isClosed(task.status)).length;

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
      <Link to="/projects" className={ROW} activeProps={{ className: ROW_SELECTED }}>
        <Icon name="hash" className="text-subtle" />
        <span className="min-w-0 flex-1 truncate">프로젝트</span>
      </Link>
      <Link to="/calendar" className={ROW} activeProps={{ className: ROW_SELECTED }}>
        <Icon name="calendar" className="text-subtle" />
        <span className="min-w-0 flex-1 truncate">캘린더</span>
      </Link>
    </nav>
  );
}
