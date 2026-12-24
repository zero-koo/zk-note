/**
 * The sidebar's 주요 화면: 오늘 · 태스크 (남은 개수) · 프로젝트 · 캘린더 (issue #43),
 * and 대화 for who may have any (ADR-0027).
 */
import type { ReactElement } from "react";
import { Link } from "@tanstack/react-router";
import { api } from "../../../convex/_generated/api";
import { Icon } from "~/components/layout/icons";
import { SaidAs } from "~/components/layout/SaidAs";
import { COUNT, ROW, ROW_SELECTED } from "~/components/layout/ui";
import { useConnection } from "~/lib/connection";
import { useQuery } from "~/lib/query-cache";
import { useOnToday } from "./use-on-today";
import { countTasks, cutShort } from "../tasks/task-groups";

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
      <Link to="/tasks" className={ROW} activeProps={{ className: ROW_SELECTED }}>
        <Icon name="checks" className="text-subtle" />
        <span className="min-w-0 flex-1 truncate">태스크</span>
        {remaining !== undefined && remaining > 0 && (
          <SaidAs className={COUNT} label={`남은 태스크 ${remaining}개${hasMore ? " 이상" : ""}`}>
            {remaining}
            {hasMore && "+"}
          </SaidAs>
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
      <ChatLink />
    </nav>
  );
}

/** Nothing for who may not have any 대화. */
export function ChatLink(): ReactElement | null {
  const mayChat = useQuery(api.chats.isAllowed, {});
  const { isOffline } = useConnection();
  // Its place is kept until the answer, or what is below would jump down for who may chat.
  if (mayChat === undefined && !isOffline) return <div className="h-[28px] pointer-coarse:h-[44px]" />;
  if (mayChat !== true) return null;
  return (
    <Link to="/chat" className={ROW} activeProps={{ className: ROW_SELECTED }}>
      <Icon name="messageCircle" className="text-subtle" />
      <span className="min-w-0 flex-1 truncate">대화</span>
    </Link>
  );
}
