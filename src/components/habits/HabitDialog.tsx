/** Where a 습관 is added, and changed: a dialog, or a sheet on a phone. The 횟수 and the icon have been chosen, so that a name is enough. */
import { type ReactElement, type SubmitEvent, useId, useState } from "react";
import { useOutboxLock } from "~/lib/connection.tsx";
import { localDate } from "~/lib/local-date.ts";
import { lostOnReload } from "~/lib/reload.ts";
import { type HabitRule, ruleKey, ruleNow } from "../../../convex/habit.ts";
import type { Habit } from "../../../convex/habits.ts";
import { HABIT_NAME_MAX } from "../../../convex/limits.ts";
import { WEEKDAYS } from "../calendar/month.ts";
import { useDrafts } from "../drafts/drafts-context.ts";
import { Icon } from "../layout/icons.tsx";
import { SegmentSwitch } from "../layout/SegmentSwitch.tsx";
import { BUTTON, FOCUS_RING } from "../layout/ui.ts";
import { useIsMobile } from "../layout/use-mobile.ts";
import { Dialog, DialogContent } from "../ui/dialog.tsx";
import { Drawer, DrawerContent } from "../ui/drawer.tsx";
import { DEFAULT_ICON, HABIT_ICON_NAMES, HABIT_ICONS, habitIcon } from "./habit-icons.ts";

interface HabitDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The one to change. Without it, a new one is made. */
  habit?: Habit;
  onMade?: () => void;
}

export function HabitDialog({ open, onOpenChange, ...form }: HabitDialogProps): ReactElement {
  const title = form.habit ? "습관 고치기" : "새 습관";
  const fields = <HabitForm title={title} {...form} onClose={() => onOpenChange(false)} />;
  return useIsMobile() ? (
    <Drawer open={open} onOpenChange={onOpenChange}>
      {/* Changing one seldom starts with its name, and the keyboard would cover the rest. */}
      <DrawerContent
        aria-label={title}
        initialFocus={form.habit ? false : undefined}
        // All of it, down to the button that saves, rather than half the screen.
        className="max-h-[calc(100%-48px)]"
      >
        {fields}
      </DrawerContent>
    </Drawer>
  ) : (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent aria-label={title} className="max-h-[calc(100%-32px)] max-w-[400px] overflow-y-auto p-[20px]">
        {fields}
      </DialogContent>
    </Dialog>
  );
}

const KINDS = [
  { key: "daily", label: "매일" },
  { key: "days", label: "정한 요일" },
  { key: "weekly", label: "일주일에 몇 번" },
] as const satisfies { key: HabitRule["kind"]; label: string }[];

const HELP: Record<HabitRule["kind"], string> = {
  daily: "이어진 날을 셉니다.",
  days: "고른 요일에만 오늘 화면에 나옵니다.",
  weekly: "아무 날에나 합니다. 횟수를 채운 주가 이어진 것을 셉니다.",
};

const LABEL = "mb-[6px] block text-[12px] font-semibold text-muted";
const pickLook = (isPicked: boolean) =>
  `grid h-[32px] flex-1 place-items-center rounded-md border text-[13px] pointer-coarse:h-[44px] ${FOCUS_RING} ${
    isPicked ? "border-muted bg-selected font-semibold text-foreground" : "border-border-strong text-muted hover:bg-hover"
  }`;

function HabitForm({
  title,
  habit,
  onMade,
  onClose,
}: Pick<HabitDialogProps, "habit" | "onMade"> & { title: string; onClose: () => void }): ReactElement {
  const { outbox } = useDrafts();
  const lock = useOutboxLock();
  const nameId = useId();
  const [name, setName] = useState(habit?.name ?? "");
  const [icon, setIcon] = useState(habitIcon(habit?.icon ?? DEFAULT_ICON));
  // As it was when this opened: what changes elsewhere meanwhile is not changed here.
  const [opened] = useState(habit);
  const was = opened && ruleNow(opened);
  const [kind, setKind] = useState<HabitRule["kind"]>(was?.kind ?? "daily");
  // Each stays as chosen while the others are looked at.
  const [days, setDays] = useState(was?.kind === "days" ? was.days : [1, 3, 5]);
  const [times, setTimes] = useState(was?.kind === "weekly" ? was.times : 3);
  const rules: Record<HabitRule["kind"], HabitRule> = {
    daily: { kind: "daily" },
    days: { kind: "days", days },
    weekly: { kind: "weekly", times },
  };
  const rule = rules[kind];
  const isReady = name.trim() !== "" && (kind !== "days" || days.length > 0);

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    // A form inside a 노트's screen is not the 노트's.
    event.stopPropagation();
    if (!isReady) {
      return;
    }
    const values = { name: name.trim(), icon, rule };
    const today = localDate(new Date());
    if (opened === undefined) {
      outbox.makeHabit(values, today);
      onMade?.();
    } else {
      // Only what was changed: the rest may have been, elsewhere.
      const change = {
        ...(values.name !== opened.name && { name: values.name }),
        ...(icon !== habitIcon(opened.icon) && { icon }),
        ...(was && ruleKey(rule) !== ruleKey(was) && { rule }),
      };
      if (Object.keys(change).length > 0) {
        outbox.changeHabit(opened, change, today);
      }
    }
    onClose();
  };
  const stop = (stopped: Habit) => {
    outbox.changeHabit(stopped, { isStopped: true }, localDate(new Date()));
    onClose();
  };

  return (
    <form onSubmit={submit} className="text-[14px]">
      <h2 className="text-[15px] leading-[1.5] font-semibold">{title}</h2>
      <label htmlFor={nameId} className={`mt-[16px] ${LABEL}`}>
        이름
      </label>
      <input
        id={nameId}
        value={name}
        onChange={(event) => setName(event.target.value)}
        maxLength={HABIT_NAME_MAX}
        placeholder="예: 스트레칭"
        autoComplete="off"
        {...lostOnReload(habit?.name ?? "")}
        className={`h-[30px] w-full rounded-md border border-border-strong bg-transparent px-[10px] placeholder:text-subtle pointer-coarse:h-[44px] ${FOCUS_RING}`}
      />
      <fieldset className="mt-[16px]">
        <legend className={LABEL}>아이콘</legend>
        <div className="grid grid-cols-6 gap-[6px] mobile:gap-[4px]">
          {HABIT_ICON_NAMES.map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={icon === option}
              aria-label={HABIT_ICONS[option]}
              title={HABIT_ICONS[option]}
              onClick={() => setIcon(option)}
              className={pickLook(icon === option)}
            >
              <Icon name={option} />
            </button>
          ))}
        </div>
      </fieldset>
      <span className={`mt-[16px] ${LABEL}`}>횟수</span>
      <SegmentSwitch label="횟수" options={KINDS} chosen={kind} onChoose={setKind} />
      {kind === "days" && (
        <fieldset aria-label="요일" className="mt-[10px] flex gap-[6px] mobile:gap-[4px]">
          {WEEKDAYS.map((weekday, day) => (
            <button
              key={weekday}
              type="button"
              aria-pressed={days.includes(day)}
              onClick={() =>
                setDays(days.includes(day) ? days.filter((other) => other !== day) : [...days, day].sort((a, b) => a - b))
              }
              className={pickLook(days.includes(day))}
            >
              {weekday}
            </button>
          ))}
        </fieldset>
      )}
      {kind === "weekly" && (
        <fieldset aria-label="일주일에 몇 번" className="mt-[10px] flex gap-[6px] mobile:gap-[4px]">
          {[1, 2, 3, 4, 5, 6].map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={times === option}
              onClick={() => setTimes(option)}
              className={pickLook(times === option)}
            >
              {option}번
            </button>
          ))}
        </fieldset>
      )}
      <p className="mt-[10px] text-[13px] leading-[1.5] break-keep text-muted">
        {HELP[kind]}
        {habit ? " 횟수를 바꾸면 이번 주부터 적용되고, 지난 주는 그때의 횟수로 셉니다." : ""}
      </p>
      {habit ? (
        <div className="mt-[16px] flex items-center gap-[12px] border-t pt-[16px]">
          <p className="flex-1 text-[13px] leading-[1.5] break-keep text-muted">
            그만두면 오늘 화면에서 사라집니다. 기록은 남고, 다시 시작할 수 있습니다.
          </p>
          <button type="button" onClick={() => stop(habit)} {...lock} className={BUTTON}>
            그만두기
          </button>
        </div>
      ) : null}
      <div className="mt-[20px] flex justify-end gap-[8px] mobile:*:flex-1">
        <button type="button" onClick={onClose} className={BUTTON}>
          취소
        </button>
        <button type="submit" disabled={!isReady} {...lock} className={`${BUTTON} font-semibold`}>
          {habit ? "저장" : "더하기"}
        </button>
      </div>
    </form>
  );
}
