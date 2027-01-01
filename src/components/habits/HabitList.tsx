/** Every 습관 with this week's 체크 and its 이어진 기록 (DESIGN.md 「습관」), and where one is added or 다시 시작. */
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { type ReactElement, useRef, useState } from "react";
import { useOutboxLock } from "~/lib/connection.tsx";
import { localDate } from "~/lib/local-date.ts";
import { countInWeek, goalOf, isOn, ruleNow, stoppedOn, weekDays } from "../../../convex/habit.ts";
import type { Habit } from "../../../convex/habits.ts";
import { HABIT_LIMIT } from "../../../convex/limits.ts";
import { WEEKDAYS } from "../calendar/month.ts";
import { useDrafts } from "../drafts/drafts-context.ts";
import { useNewIds } from "../drafts/new-ids.ts";
import { Icon } from "../layout/icons.tsx";
import { Loading, RowsShape } from "../layout/loading.tsx";
import { BUTTON, FOCUS_RING } from "../layout/ui.ts";
import { dayLabel } from "../sidebar/day-label.ts";
import { HabitDialog } from "./HabitDialog.tsx";
import { ruleText, STREAK_UNIT } from "./habit-words.ts";
import { StreakCount } from "./StreakCount.tsx";
import { useHabits, useToday, useWeek } from "./use-habits.ts";

const BOX = "overflow-hidden rounded-xl border";
const LINE =
  "flex min-h-[52px] items-center gap-[16px] px-[14px] py-[6px] mobile:min-h-[60px] mobile:gap-[10px] mobile:px-[12px]";
const MARKS = "grid shrink-0 grid-cols-[repeat(7,20px)] place-items-center mobile:grid-cols-[repeat(7,16px)]";

export function HabitList(): ReactElement {
  const habits = useHabits();
  const title = useRef<HTMLHeadingElement>(null);
  const [isAdding, setIsAdding] = useState(false);
  const [showsStopped, setShowsStopped] = useState(false);
  const kept = habits?.filter((habit) => stoppedOn(habit) === undefined) ?? [];
  const stopped = habits?.filter((habit) => stoppedOn(habit) !== undefined) ?? [];
  const isFull = habits !== undefined && habits.length >= HABIT_LIMIT;
  return (
    <>
      <header className="mb-[24px]">
        <h1
          ref={title}
          tabIndex={-1}
          className="text-[32px] leading-[1.25] font-bold tracking-[-0.025em] outline-none mobile:text-[26px]"
        >
          습관
        </h1>
        <p className="mt-[6px] text-[13px] leading-[1.5] text-muted">
          {kept.length > 0
            ? `${kept.length}개 · 누르면 기록이 열립니다`
            : "날마다, 또는 일주일에 몇 번 할 일을 오늘 화면에서 체크합니다."}
        </p>
      </header>
      {habits === undefined && (
        <Loading>
          <RowsShape />
        </Loading>
      )}
      {habits !== undefined && kept.length === 0 && (
        <p className="mb-[16px] text-[14px] text-muted">
          아직 습관이 없습니다. 하나 더하면 오늘 화면의 제목 아래에 나옵니다.
        </p>
      )}
      {kept.length > 0 && <Kept habits={kept} />}
      {habits !== undefined && !isFull && (
        <button
          type="button"
          onClick={() => setIsAdding(true)}
          className={`mt-[12px] flex h-[40px] w-full items-center gap-[8px] rounded-lg border px-[14px] text-[14px] text-muted hover:border-border-strong hover:text-foreground pointer-coarse:h-[44px] ${FOCUS_RING}`}
        >
          <Icon name="plus" size={14} />새 습관
        </button>
      )}
      {isFull ? <p className="mt-[12px] text-[13px] text-muted">습관은 그만둔 것까지 {HABIT_LIMIT}개를 둡니다.</p> : null}
      {stopped.length > 0 && (
        <>
          <button
            type="button"
            aria-expanded={showsStopped}
            onClick={() => setShowsStopped(!showsStopped)}
            className={`mt-[24px] mb-[8px] flex h-[28px] items-center gap-[6px] rounded-md text-[12px] font-semibold text-subtle pointer-coarse:h-[44px] ${FOCUS_RING}`}
          >
            <Icon name={showsStopped ? "chevronDown" : "chevronRight"} size={14} />
            그만둔 습관
            <span className="text-[11px] font-medium">{stopped.length}</span>
          </button>
          {showsStopped ? (
            // The button pressed goes with its line.
            <Stopped habits={stopped} onResumed={() => title.current?.focus()} />
          ) : null}
        </>
      )}
      <HabitDialog open={isAdding} onOpenChange={setIsAdding} />
    </>
  );
}

function Kept({ habits }: { habits: Habit[] }): ReactElement {
  const today = useToday();
  const { keyOf } = useNewIds();
  const week = useWeek(today);
  const days = weekDays(today);
  return (
    <div className={BOX}>
      <div aria-hidden="true" className={cn(LINE, "min-h-[30px] bg-sidebar py-0 mobile:min-h-[30px]")}>
        <span className="flex-1" />
        <span className={MARKS}>
          {days.map((day, i) => (
            <span
              key={day}
              className={cn("text-[11px] font-medium text-subtle", day === today && "font-bold text-foreground")}
            >
              {WEEKDAYS[i]}
            </span>
          ))}
        </span>
        <span className="w-[84px] mobile:w-[44px]" />
        <span className="w-[14px]" />
      </div>
      <ul aria-label="습관">
        {habits.map((habit) => (
          <li key={keyOf(habit._id)} className="border-t">
            <Line habit={habit} today={today} checked={week?.(habit)} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function Line({
  habit,
  today,
  checked,
}: {
  habit: Habit;
  today: string;
  checked: ReadonlySet<string> | undefined;
}): ReactElement {
  return (
    <Link
      to="/habits/$habitId"
      params={{ habitId: habit._id }}
      className={cn(LINE, "hover:bg-hover", FOCUS_RING, "focus-visible:-outline-offset-2")}
    >
      <Named habit={habit} />
      <span className={MARKS} aria-hidden="true">
        {weekDays(today).map((day) => (
          <Mark key={day} isDone={checked?.has(day) ?? false} isToCome={day > today || !isOn(habit, day)} />
        ))}
      </span>
      {checked ? (
        <span className="sr-only">
          이번 주 {goalOf(habit, today)}번 중 {countInWeek(habit, checked, today)}번
        </span>
      ) : null}
      <span className="w-[84px] text-right text-[13px] leading-[1.45] whitespace-nowrap tabular-nums mobile:flex mobile:w-[44px] mobile:flex-col">
        <span className="mr-[6px] text-[12px] text-muted mobile:mr-0">이어짐</span>
        <StreakCount habit={habit} today={today}>
          {({ count, unit }) => <span>{count === 0 ? "–" : `${count}${STREAK_UNIT[unit]}`}</span>}
        </StreakCount>
      </span>
      <Icon name="chevronRight" size={14} className="text-subtle" />
    </Link>
  );
}

function Mark({ isDone, isToCome }: { isDone: boolean; isToCome: boolean }): ReactElement {
  if (isDone) {
    return (
      <span className="grid size-[12px] place-items-center rounded-full bg-accent text-on-accent">
        <Icon name="check" size={8} strokeWidth={4} />
      </span>
    );
  }
  return (
    <span
      className={
        isToCome ? "size-[4px] rounded-full bg-border-strong" : "size-[12px] rounded-full border-[1.5px] border-border-strong"
      }
    />
  );
}

function Named({ habit }: { habit: Habit }): ReactElement {
  const until = stoppedOn(habit);
  return (
    <span className="flex min-w-0 flex-1 flex-col text-[14px] leading-[1.45]">
      <span className="truncate" title={habit.name}>
        {habit.name}
      </span>
      <span className="text-[12px] text-muted">
        {ruleText(ruleNow(habit))}
        {until !== undefined && ` · ${dayLabel(until, "none")}에 그만둠`}
      </span>
    </span>
  );
}

function Stopped({ habits, onResumed }: { habits: Habit[]; onResumed: () => void }): ReactElement {
  const { keyOf } = useNewIds();
  const { outbox } = useDrafts();
  const lock = useOutboxLock();
  return (
    <ul aria-label="그만둔 습관" className={BOX}>
      {habits.map((habit) => (
        <li key={keyOf(habit._id)} className={cn(LINE, "border-t first:border-t-0")}>
          <Link
            to="/habits/$habitId"
            params={{ habitId: habit._id }}
            className={`touch-target flex min-w-0 flex-1 rounded-sm hover:underline ${FOCUS_RING}`}
          >
            <Named habit={habit} />
          </Link>
          <button
            type="button"
            onClick={() => {
              outbox.changeHabit(habit, { isStopped: false }, localDate(new Date()));
              onResumed();
            }}
            {...lock}
            className={BUTTON}
          >
            다시 시작
          </button>
        </li>
      ))}
    </ul>
  );
}
