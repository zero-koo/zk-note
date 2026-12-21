/**
 * The 캘린더 screen's right panel (issue #51): the selected day's 데일리 노트
 * and the 태스크 due on it. Checking one here changes the 태스크, as in the
 * 태스크 목록 (ADR-0012).
 */
import type { ReactElement } from "react";
import { useSendTask } from "~/components/drafts/DraftsProvider";
import { COUNT, FOCUS_RING, ROW } from "~/components/layout/ui";
import { Icon } from "~/components/layout/icons";
import { dayLabel } from "~/components/sidebar/day-label";
import { StatusBox } from "~/components/tasks/StatusMenu";
import { useMonthData, useOpenDay, useSelectedDay } from "./use-calendar";
import { isClosed } from "../../../convex/taskStatus";

export function CalendarPanel(): ReactElement {
  const [selected] = useSelectedDay();
  const { data } = useMonthData(selected);
  const openDay = useOpenDay();
  const sendTask = useSendTask();
  const hasNote = data?.dailyNotes.some((d) => d.date === selected);
  const tasks = data?.tasks.filter((t) => t.dueDate === selected);
  const left = tasks?.filter((t) => !isClosed(t.status)).length;

  return (
    <section aria-label="선택한 날" className="flex flex-col gap-[28px] text-[13px] leading-normal">
      <div className="flex flex-col gap-[6px]">
        <h2 className="text-[16px] font-semibold text-foreground">{dayLabel(selected, "long")}</h2>
        <button type="button" onClick={() => openDay(selected)} className={`${ROW} -mx-[8px] text-left text-[13px]`}>
          <Icon name="calendar" size={14} className="text-subtle" />
          <span className="min-w-0 flex-1 truncate">
            {hasNote === false ? "데일리 노트 만들기" : "데일리 노트 열기"}
          </span>
        </button>
      </div>
      <section aria-label="이날이 기한인 태스크" className="flex flex-col">
        <h3 className="mb-[10px] flex items-baseline gap-[6px] text-[12px] font-semibold text-subtle">
          이날이 기한인 태스크
          {tasks !== undefined && tasks.length > 0 && (
            <span className={`${COUNT} font-medium`}>
              {left}/{tasks.length}
            </span>
          )}
        </h3>
        {tasks === undefined ? null : tasks.length === 0 ? (
          <p className="text-subtle">이날이 기한인 태스크가 없습니다</p>
        ) : (
          <ul aria-label="이날이 기한인 태스크">
            {tasks.map((task) => {
              const done = isClosed(task.status);
              return (
                <li key={task._id} className="flex items-center gap-[8px] py-[3px]">
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={done ? true : task.status === "in_progress" ? "mixed" : false}
                    aria-label={task.title}
                    onClick={() => void sendTask(task._id, { done: !done }).catch(() => {})}
                    className={`group/box grid size-[18px] shrink-0 place-items-center rounded-sm ${FOCUS_RING}`}
                  >
                    <StatusBox status={task.status} />
                  </button>
                  <span className={`min-w-0 flex-1 truncate ${done ? "text-subtle line-through" : "text-foreground"}`}>
                    {task.title}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </section>
  );
}
