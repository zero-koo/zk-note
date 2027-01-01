/** The 기록 of one 습관: this week, the 이어진 기록, and a month whose days can be put right (DESIGN.md 「습관」). */
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { type ReactElement, type ReactNode, useState } from "react";
import { useConnection, useOutboxLock } from "~/lib/connection.tsx";
import { countInWeek, goalOf, type HabitRule, isFilled, isKept, ruleNow, startOf, stoppedOn } from "../../../convex/habit.ts";
import type { Habit } from "../../../convex/habits.ts";
import { addDays } from "../../../convex/taskRepeat.ts";
import { addMonths, monthGrid, monthOf, titleOf, WEEKDAYS } from "../calendar/month.ts";
import { useDrafts } from "../drafts/drafts-context.ts";
import { useNewIds } from "../drafts/new-ids.ts";
import { Icon } from "../layout/icons.tsx";
import { Loading, RowsShape } from "../layout/loading.tsx";
import { SaidAs } from "../layout/SaidAs.tsx";
import { BACK_LINK, BUTTON, FOCUS_RING, ICON_BUTTON } from "../layout/ui.ts";
import { dayLabel, dayTitle } from "../sidebar/day-label.ts";
import { HabitDialog } from "./HabitDialog.tsx";
import { ruleText, STREAK_UNIT } from "./habit-words.ts";
import { StreakCount } from "./StreakCount.tsx";
import { useChecksOf, useHabits, useToday, useWeek } from "./use-habits.ts";

export function HabitPage({ habitId }: { habitId: string }): ReactElement {
  const habits = useHabits();
  const { idOf } = useNewIds();
  const habit = habits?.find(({ _id }) => _id === idOf(habitId));
  return (
    <>
      <Link to="/habits" className={`mb-[4px] ${BACK_LINK}`}>
        <Icon name="chevronLeft" size={14} />
        습관
      </Link>
      {habit ? <Record habit={habit} /> : null}
      {habits !== undefined && !habit && <p className="text-muted">이 습관을 찾을 수 없습니다.</p>}
      {habits === undefined && (
        <Loading>
          <RowsShape />
        </Loading>
      )}
    </>
  );
}

function Record({ habit }: { habit: Habit }): ReactElement {
  const { outbox } = useDrafts();
  const lock = useOutboxLock();
  const today = useToday();
  const [isEditing, setIsEditing] = useState(false);
  /** A day of the month on screen. */
  const [shown, setShown] = useState(today);
  const until = stoppedOn(habit);
  const weeks = weeksOf(shown);
  const checked = useChecksOf(habit, today, { from: weeks[0][0], to: addDays(weeks[0][0], weeks.length * 7 - 1) });
  const thisWeek = useWeek(today)?.(habit);
  const inMonth = [...(checked ?? [])].filter((day) => monthOf(day) === monthOf(shown)).length;
  return (
    <>
      <header className="mb-[24px]">
        <div className="flex items-center gap-[12px]">
          <h1 className="min-w-0 flex-1 text-[32px] leading-[1.25] font-bold tracking-[-0.025em] break-keep wrap-anywhere mobile:text-[26px]">
            {habit.name}
          </h1>
          {/* One button for both, so that it keeps the focus as the 습관 is 그만둔 and 다시 시작. */}
          {until === undefined ? (
            <button key="act" type="button" onClick={() => setIsEditing(true)} className={BUTTON}>
              고치기
            </button>
          ) : (
            <button
              key="act"
              type="button"
              onClick={() => outbox.changeHabit(habit, { isStopped: false }, today)}
              {...lock}
              className={BUTTON}
            >
              다시 시작
            </button>
          )}
        </div>
        <p className="mt-[6px] text-[13px] leading-[1.5] text-muted">
          {ruleText(ruleNow(habit))} · {dayLabel(startOf(habit), "none")}부터
          {until !== undefined && ` · ${dayLabel(until, "none")}에 그만둠`}
        </p>
      </header>
      <dl className="mb-[28px] grid grid-cols-3 divide-x border-y">
        <Stat name="이번 주">
          {thisWeek ? (
            <SaidAs label={`${goalOf(habit, today)}번 중 ${countInWeek(habit, thisWeek, today)}번`}>
              {countInWeek(habit, thisWeek, today)}
              <Small>/{goalOf(habit, today)}번</Small>
            </SaidAs>
          ) : null}
        </Stat>
        <Stat name="이어짐" about={aboutStreak(ruleNow(habit))}>
          <StreakCount habit={habit} today={today}>
            {({ count, unit }) => (
              <>
                {count === 0 ? "–" : String(count)}
                {count > 0 && <Small>{STREAK_UNIT[unit]}</Small>}
              </>
            )}
          </StreakCount>
        </Stat>
        <Stat name={`${Number(shown.slice(5, 7))}월`}>
          {checked ? inMonth : ""}
          <Small>번</Small>
        </Stat>
      </dl>
      <Month habit={habit} today={today} shown={shown} onShow={setShown} checked={checked} />
      <HabitDialog open={isEditing} onOpenChange={setIsEditing} habit={habit} />
    </>
  );
}

function aboutStreak(rule: HabitRule): string {
  if (rule.kind === "weekly") {
    return `${rule.times}번을 채운 주`;
  }
  return rule.kind === "daily" ? "날마다 이어 한 날" : "정한 요일에 이어 한 횟수";
}

const Small = ({ children }: { children: ReactNode }): ReactElement => (
  <span className="ml-[2px] text-[13px] font-normal tracking-normal text-muted">{children}</span>
);

function Stat({ name, about, children }: { name: string; about?: string; children: ReactNode }): ReactElement {
  return (
    <div className="px-[16px] py-[12px] first:pl-0 mobile:px-[12px] mobile:py-[10px]">
      <dt className="text-[12px] font-semibold text-subtle">{name}</dt>
      <dd className="text-[20px] leading-[1.5] font-bold tracking-[-0.015em] tabular-nums">{children}</dd>
      {about !== undefined && <dd className="text-[12px] leading-[1.4] break-keep text-muted">{about}</dd>}
    </div>
  );
}

/** The weeks that have a day of the month of `date`, Sunday first. */
function weeksOf(date: string): string[][] {
  const days = monthGrid(date);
  return [0, 7, 14, 21, 28, 35]
    .map((from) => days.slice(from, from + 7))
    .filter((week) => week.some((day) => monthOf(day) === monthOf(date)));
}

const WEEK = "grid grid-cols-[repeat(7,1fr)_56px] mobile:grid-cols-[repeat(7,1fr)_32px]";

function Month({
  habit,
  today,
  shown,
  onShow,
  checked,
}: {
  habit: Habit;
  today: string;
  shown: string;
  onShow: (date: string) => void;
  checked: ReadonlySet<string> | undefined;
}): ReactElement {
  const { outbox } = useDrafts();
  const { isOffline } = useConnection();
  const lock = useOutboxLock();
  const month = monthOf(shown);
  return (
    <section aria-label="달마다의 기록">
      <div className="mb-[10px] flex items-center gap-[4px] pointer-coarse:gap-[16px]">
        <h2 className="flex-1 text-[16px] font-semibold tabular-nums">{titleOf("month", shown)}</h2>
        <button
          type="button"
          aria-label="이전 달"
          disabled={month <= monthOf(startOf(habit))}
          onClick={() => onShow(addMonths(shown, -1))}
          className={cn(ICON_BUTTON, "disabled:opacity-50")}
        >
          <Icon name="chevronLeft" />
        </button>
        <button
          type="button"
          aria-label="다음 달"
          disabled={month >= monthOf(today)}
          onClick={() => onShow(addMonths(shown, 1))}
          className={cn(ICON_BUTTON, "disabled:opacity-50")}
        >
          <Icon name="chevronRight" />
        </button>
      </div>
      {/* Into the margin on a phone, for days wide enough to press. */}
      <div className="divide-y overflow-hidden rounded-xl border mobile:-mx-[12px]">
        <div
          aria-hidden="true"
          className={`${WEEK} bg-sidebar text-center text-[12px] leading-[30px] font-semibold text-muted`}
        >
          {[...WEEKDAYS, "주"].map((name) => (
            <span key={name}>{name}</span>
          ))}
        </div>
        {weeksOf(shown).map((week) => (
          <div key={week[0]} className={WEEK}>
            {week.map((day) => {
              const isDone = checked?.has(day) ?? false;
              return (
                <button
                  key={day}
                  type="button"
                  aria-pressed={isDone}
                  aria-label={dayTitle(day)}
                  aria-current={day === today ? "date" : undefined}
                  onClick={() => outbox.checkHabit(habit, day, !isDone)}
                  disabled={checked === undefined || day > today || !isKept(habit, day)}
                  {...lock}
                  className={cn(
                    "flex h-[56px] flex-col items-center gap-[2px] pt-[6px] text-[13px] leading-[20px] font-medium tabular-nums enabled:hover:bg-hover not-data-locked:disabled:font-normal not-data-locked:disabled:text-subtle not-data-locked:disabled:opacity-70 mobile:h-[52px]",
                    FOCUS_RING,
                    "focus-visible:-outline-offset-2",
                    monthOf(day) !== month && "font-normal text-subtle",
                  )}
                >
                  <span
                    className={cn(
                      day === today && "min-w-[22px] rounded-full bg-accent text-center font-bold text-on-accent",
                    )}
                  >
                    {Number(day.slice(8))}
                  </span>
                  <span
                    className={cn(
                      "grid h-[20px] w-[36px] place-items-center rounded-full text-accent-fg",
                      isDone && "bg-accent-subtle",
                    )}
                  >
                    {isDone ? <Icon name="check" size={14} strokeWidth={2.5} /> : null}
                  </span>
                </button>
              );
            })}
            <WeekCount habit={habit} week={week} today={today} checked={checked} />
          </div>
        ))}
      </div>
      <p className="mt-[10px] text-[12px] text-muted">
        {checked === undefined && isOffline
          ? "이 달은 이 기기에서 연 적이 없어 연결되면 보입니다."
          : "지난 날을 누르면 한 날로 적거나 지웁니다."}
      </p>
    </section>
  );
}

function WeekCount({
  habit,
  week,
  today,
  checked,
}: {
  habit: Habit;
  week: string[];
  today: string;
  checked: ReadonlySet<string> | undefined;
}): ReactElement {
  const goal = goalOf(habit, week[0]);
  const isShown = checked !== undefined && goal > 0 && week[0] <= today && week.some((day) => isKept(habit, day));
  const count = checked ? countInWeek(habit, checked, week[0]) : 0;
  return (
    <span
      className={cn(
        "grid place-items-center border-l bg-sidebar text-[12px] text-subtle tabular-nums",
        isShown && isFilled(habit, checked, week[0]) && "font-bold text-foreground",
      )}
    >
      {isShown ? (
        <SaidAs label={`이 주 ${goal}번 중 ${count}번`}>
          {count}/{goal}
        </SaidAs>
      ) : null}
    </span>
  );
}
