/**
 * The sidebar's 주요 화면: 오늘 · 습관 · 태스크 (남은 개수) · 프로젝트 · 캘린더 (issue #43).
 */

import { Link } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { Icon } from "~/components/layout/icons.tsx";
import { ROW, ROW_SELECTED } from "~/components/layout/ui.ts";
import { useQuery } from "~/lib/query-cache.tsx";
import { api } from "../../../convex/_generated/api.js";
import { countTasks, cutShort } from "../tasks/task-groups.ts";
import { RemainingCount } from "./RemainingCount.tsx";
import { SidebarProjects } from "./SidebarProjects.tsx";
import { useOnToday } from "./use-on-today.ts";

export function PrimaryNav(): ReactElement {
  const tasks = useQuery(api.tasks.list, {});
  const onToday = useOnToday();
  const remaining = tasks && countTasks(tasks).remaining;
  const hasMore = tasks !== undefined && cutShort(tasks).open;

  return (
    <nav aria-label="주요 화면" className="flex flex-col px-[8px] pb-[4px] font-medium">
      <Link to="/daily" aria-current={onToday ? "page" : undefined} className={`${ROW} ${onToday ? ROW_SELECTED : ""}`}>
        <Icon name="home" className="text-subtle" />
        <span className="min-w-0 flex-1 truncate">오늘</span>
      </Link>
      <Link to="/habits" className={ROW} activeProps={{ className: ROW_SELECTED }}>
        <Icon name="heart" className="text-subtle" />
        <span className="min-w-0 flex-1 truncate">습관</span>
      </Link>
      <Link to="/tasks" className={ROW} activeProps={{ className: ROW_SELECTED }}>
        <Icon name="checks" className="text-subtle" />
        <span className="min-w-0 flex-1 truncate">태스크</span>
        {remaining !== undefined && <RemainingCount count={remaining} hasMore={hasMore} />}
      </Link>
      <SidebarProjects />
      <Link to="/calendar" className={ROW} activeProps={{ className: ROW_SELECTED }}>
        <Icon name="calendar" className="text-subtle" />
        <span className="min-w-0 flex-1 truncate">캘린더</span>
      </Link>
    </nav>
  );
}
