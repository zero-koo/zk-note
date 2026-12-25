/** The buttons of the 「지난 기한」 group: every 태스크 in it to today, or to a day picked (zk-note#166). */

import { type ReactElement, type SubmitEvent, useRef, useState } from "react";
import { useOutboxLock } from "~/lib/connection.tsx";
import { localDate } from "~/lib/local-date.ts";
import { addDays } from "../../../convex/taskRepeat.ts";
import { BUTTON, FOCUS_RING } from "../layout/ui.ts";
import { Popover, PopoverContent } from "../ui/popover.tsx";
import { LAST_DUE_DATE } from "./task-groups.ts";

const HEAD_BUTTON = `flex h-[22px] items-center rounded-md px-[8px] text-[12px] font-normal whitespace-nowrap text-muted not-disabled:hover:bg-hover not-disabled:hover:text-foreground not-data-locked:disabled:opacity-50 pointer-coarse:h-[44px] ${FOCUS_RING}`;

/** Asked as it is pressed: the list may be open since yesterday. */
const today = () => localDate(new Date());

export function MoveOverdue({
  count,
  isSaving,
  onMove,
}: {
  count: number;
  /** Whether another change is yet to be answered, whose 되돌리기 this would take away. */
  isSaving: boolean;
  onMove: (to: string) => void;
}): ReactElement {
  const outboxLock = useOutboxLock();
  const lock = isSaving ? { ...outboxLock, disabled: true } : outboxLock;
  const anchor = useRef<HTMLButtonElement>(null);
  const [isPicking, setIsPicking] = useState(false);
  const pick = (day: string) => {
    setIsPicking(false);
    onMove(day);
  };
  return (
    <div className="flex">
      <button type="button" onClick={() => onMove(today())} {...lock} className={HEAD_BUTTON}>
        모두 오늘로
      </button>
      <button
        ref={anchor}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={isPicking}
        onClick={() => setIsPicking(true)}
        {...lock}
        className={HEAD_BUTTON}
      >
        다른 날로
      </button>
      <Popover open={isPicking} onOpenChange={setIsPicking}>
        <PopoverContent anchor={anchor} align="end" aria-label="다른 날로 옮기기" className="w-auto p-[12px]">
          <DayForm label="옮길 날" button={`${count}개 옮기기`} onPick={pick} />
        </PopoverContent>
      </Popover>
    </div>
  );
}

/** Picks one day, from today on and tomorrow at first unless told otherwise. */
export function DayForm({
  label,
  button,
  min = today(),
  initial = addDays(today(), 1),
  onPick,
}: {
  label: string;
  button: string;
  min?: string;
  initial?: string;
  onPick: (day: string) => void;
}): ReactElement {
  const lock = useOutboxLock();
  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    onPick(String(new FormData(event.currentTarget).get("day")));
  };
  return (
    <form onSubmit={submit} className="flex items-center gap-[8px]">
      <input
        type="date"
        name="day"
        aria-label={label}
        required={true}
        min={min}
        max={LAST_DUE_DATE}
        defaultValue={initial}
        {...lock}
        className={`h-[30px] rounded-md border border-border-strong bg-canvas px-[8px] text-[13px] tabular-nums pointer-coarse:h-[44px] ${FOCUS_RING}`}
      />
      <button type="submit" {...lock} className={`font-semibold ${BUTTON}`}>
        {button}
      </button>
    </form>
  );
}
