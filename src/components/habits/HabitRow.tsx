/** The 습관 of a 데일리 노트's day, under its title (DESIGN.md 「습관」). */
import { Link, useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import type { ReactElement } from "react";
import { useOutboxLock } from "~/lib/connection.tsx";
import { countInWeek, isOn, ruleOn, startOf, stoppedOn, weekStart } from "../../../convex/habit.ts";
import type { Habit } from "../../../convex/habits.ts";
import { useDrafts } from "../drafts/drafts-context.ts";
import { useNewIds } from "../drafts/new-ids.ts";
import { Icon } from "../layout/icons.tsx";
import { FOCUS_RING } from "../layout/ui.ts";
import { eachPlace } from "../ui/each-place.tsx";
import { HabitDialog } from "./HabitDialog.tsx";
import { habitIcon } from "./habit-icons.ts";
import { useHabits, useToday, useWeek } from "./use-habits.ts";

export function HabitRow({
  date,
  isAdding,
  onAdding,
}: {
  date: string;
  isAdding: boolean;
  onAdding: (isAdding: boolean) => void;
}): ReactElement {
  const today = useToday();
  const navigate = useNavigate();
  return (
    <>
      {date <= today && <Discs date={date} today={today} />}
      <HabitDialog
        open={isAdding}
        onOpenChange={onAdding}
        // It starts today, so an earlier day would show nothing of it.
        onMade={() => date !== today && void navigate({ to: "/habits" })}
      />
    </>
  );
}

function Discs({ date, today }: { date: string; today: string }): ReactElement | null {
  const habits = useHabits() ?? [];
  const week = useWeek(date);
  const { keyOf } = useNewIds();
  const shown = habits.filter((habit) => isOn(habit, date));
  const isToday = date === today;
  // A day that no 습관 is of stays as it was before there were any.
  const isOfSome = habits.some((habit) => stoppedOn(habit) === undefined && startOf(habit) <= date);
  if (shown.length === 0 && !isOfSome) {
    return null;
  }
  const count = shown.filter((habit) => week?.(habit).has(date)).length;
  return (
    <section aria-label="습관" className="mt-[20px] border-b pb-[20px] mobile:mt-[12px] mobile:pb-[16px]">
      <div className="mb-[6px] flex h-[28px] items-center gap-[6px] text-[12px] text-subtle tabular-nums mobile:mb-0 mobile:h-[44px] mobile:text-[13px]">
        <h2 className="font-semibold">습관</h2>
        <span className="mr-auto">
          {shown.length === 0
            ? `${isToday ? "오늘은" : "이날은"} 없음`
            : week !== undefined && `${isToday ? "" : "이날 "}${count}개 함`}
        </span>
        <Link
          to="/habits"
          className={`touch-target -mr-[6px] flex h-[28px] items-center gap-[2px] rounded-md px-[6px] text-muted hover:bg-hover hover:text-foreground ${FOCUS_RING}`}
        >
          기록
          <Icon name="chevronRight" size={14} />
        </Link>
      </div>
      {shown.length > 0 && (
        <ul className="-mx-[12px] flex flex-wrap gap-y-[12px] mobile:-mx-[6px] mobile:grid mobile:grid-cols-5">
          {shown.map((habit) => (
            <li key={keyOf(habit._id)} className="w-[76px] mobile:w-auto">
              <Disc habit={habit} date={date} today={today} checked={week?.(habit)} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Disc({
  habit,
  date,
  today,
  checked,
}: {
  habit: Habit;
  date: string;
  today: string;
  /** The days of the week it was done on, once known. */
  checked: ReadonlySet<string> | undefined;
}): ReactElement {
  const { outbox } = useDrafts();
  const lock = useOutboxLock();
  const isDone = checked?.has(date) ?? false;
  const rule = ruleOn(habit, date);
  const times = rule.kind === "weekly" ? rule.times : null;
  const count = checked ? countInWeek(habit, checked, date) : 0;
  const week = weekStart(date) === weekStart(today) ? "이번 주" : "그 주";
  return (
    <button
      type="button"
      aria-pressed={isDone}
      aria-label={times === null || checked === undefined ? habit.name : `${habit.name}, ${week} ${times}번 중 ${count}번`}
      title={habit.name}
      disabled={checked === undefined}
      onClick={() => outbox.checkHabit(habit, date, !isDone)}
      {...lock}
      className={`group flex w-full flex-col items-center gap-[6px] rounded-md ${FOCUS_RING}`}
    >
      <span
        className={cn(
          "relative grid size-[48px] place-items-center rounded-full border-2 border-border-strong text-muted group-hover:bg-hover",
          isDone && "border-accent bg-accent text-on-accent group-hover:bg-accent",
          times !== null && "border-transparent p-[3px]",
          // Inside the ring, and not under it.
          times !== null && isDone && "bg-clip-content",
        )}
      >
        {times !== null && <Ring times={times} count={count} />}
        <Icon name={habitIcon(habit.icon)} size={20} />
        {isDone ? (
          <span className="absolute -right-[4px] -bottom-[4px] grid size-[20px] place-items-center rounded-full border-[1.5px] border-accent bg-canvas text-accent">
            <Icon name="check" size={12} strokeWidth={3} />
          </span>
        ) : null}
      </span>
      <span className="line-clamp-2 w-full px-[3px] text-center text-[12px] leading-[1.35] break-keep wrap-anywhere">
        {habit.name}
      </span>
    </button>
  );
}

const RADIUS = 23;
const GAP = 5;

/** The border of one done so many times a week, in as many parts, filled as far as it was. */
function Ring({ times, count }: { times: number; count: number }): ReactElement {
  const round = 2 * Math.PI * RADIUS;
  const part = round / times - GAP;
  return (
    <svg
      width="48"
      height="48"
      viewBox="0 0 48 48"
      fill="none"
      strokeWidth="2"
      aria-hidden="true"
      className="absolute -inset-[2px]"
    >
      {eachPlace({ length: times }, (_, i) => (
        <circle
          cx="24"
          cy="24"
          r={RADIUS}
          className={i < count ? "stroke-accent" : "stroke-border-strong"}
          strokeDasharray={`${part} ${round - part}`}
          transform={`rotate(${-90 + (360 / times) * i} 24 24)`}
        />
      ))}
    </svg>
  );
}
