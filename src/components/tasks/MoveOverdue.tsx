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

export function MoveOverdue({ count, onMove }: { count: number; onMove: (to: string) => void }): ReactElement {
  const lock = useOutboxLock();
  const anchor = useRef<HTMLButtonElement>(null);
  const [isPicking, setIsPicking] = useState(false);
  const pick = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    setIsPicking(false);
    onMove(String(new FormData(event.currentTarget).get("day")));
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
          <form onSubmit={pick} className="flex items-center gap-[8px]">
            <input
              type="date"
              name="day"
              aria-label="옮길 날"
              required={true}
              min={today()}
              max={LAST_DUE_DATE}
              defaultValue={addDays(today(), 1)}
              {...lock}
              className={`h-[30px] rounded-md border border-border-strong bg-canvas px-[8px] text-[13px] tabular-nums pointer-coarse:h-[44px] ${FOCUS_RING}`}
            />
            <button type="submit" {...lock} className={`font-semibold ${BUTTON}`}>
              {count}개 옮기기
            </button>
          </form>
        </PopoverContent>
      </Popover>
    </div>
  );
}
