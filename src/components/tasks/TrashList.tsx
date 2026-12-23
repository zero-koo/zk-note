/**
 * The 휴지통 (ADR-0017): 태스크 deleted from the 태스크 탭, most recently
 * deleted first, each with the days left before it is purged and a way back.
 */
import type { ReactElement } from "react";
import { api } from "../../../convex/_generated/api";
import { useEditLock } from "~/lib/connection";
import { useQueryResult } from "~/lib/query-cache";
import { LoadingText } from "../layout/LoadingText";
import { FOCUS_RING } from "../layout/ui";
import { StatusBox } from "./StatusMenu";
import { daysLeft, useRestoreTask } from "./trash";

export function TrashList(): ReactElement {
  const { value: tasks, isFromDevice } = useQueryResult(api.tasks.trashed, {});
  const restore = useRestoreTask();
  const lock = useEditLock(isFromDevice);
  const now = Date.now();

  return (
    <>
      <header className="mb-[24px]">
        <h1 className="text-[32px] leading-[1.25] font-bold tracking-[-0.025em] mobile:text-[26px]">휴지통</h1>
        <p className="mt-[6px] text-[13px] text-muted">지운 태스크는 30일 동안 여기 있다가 완전히 지워집니다.</p>
      </header>
      {tasks === undefined ? (
        <p className="text-muted"><LoadingText /></p>
      ) : tasks.length === 0 ? (
        <p className="text-[14px] text-muted">휴지통이 비어 있습니다.</p>
      ) : (
        <ul aria-label="휴지통" className="overflow-hidden rounded-xl border">
          {tasks.map((task) => {
            const days = daysLeft(task.purgeAt, now);
            return (
              <li
                key={task._id}
                className="grid min-h-[40px] grid-cols-[18px_minmax(0,1fr)_auto_auto] items-center gap-[10px] border-t px-[10px] first:border-t-0 mobile:grid-cols-[18px_minmax(0,1fr)_auto] mobile:gap-y-[2px] mobile:px-[12px] mobile:py-[8px]"
              >
                <StatusBox status={task.status} />
                <span className="min-w-0 truncate text-[14px] text-muted mobile:whitespace-normal">{task.title}</span>
                <span className="text-[12px] text-subtle tabular-nums mobile:col-start-2 mobile:row-start-2">
                  {days === 0 ? "곧 완전 삭제" : `${days}일 뒤 완전 삭제`}
                </span>
                <button
                  type="button"
                  aria-label={`${task.title} 복원`}
                  onClick={() => restore(task._id)}
                  {...lock}
                  className={`h-[28px] rounded-md border border-border-strong px-[10px] text-[13px] hover:bg-hover mobile:col-start-3 mobile:row-start-1 ${FOCUS_RING}`}
                >
                  복원
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
