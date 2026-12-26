/** The 기한 read out of the title of a 태스크 being made (zk-note#165), shown before it is made. Pressed, the words stay as typed. */

import type { KeyboardEvent, ReactElement } from "react";
import { type DueInTitle, dueIn, dueWords } from "~/lib/due-in-title.ts";
import { isComposing } from "~/lib/keyboard.ts";
import { localDate } from "~/lib/local-date.ts";
import { isPressed } from "~/lib/shortcuts.ts";
import { Icon } from "../layout/icons.tsx";
import { FOCUS_RING } from "../layout/ui.ts";
import { dayTitle } from "../sidebar/day-label.ts";
import { dueLabel } from "./task-groups.ts";

export interface TitleDue {
  due: DueInTitle | undefined;
  cancel: () => void;
  /** Whether the press took the day back: the one that would eat into its word from the end. `from` is where the title begins in the field. */
  onKeyDown: (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>, from?: number) => boolean;
}

/**
 * @param title  What is typed, or null in a field that makes nothing with a 기한.
 * @param asTyped  The words the 사용자 took back. The field keeps them with its text, less those no longer `stillAsTyped`.
 */
export function useDueInTitle(
  title: string | null,
  asTyped: readonly string[],
  onAsTyped: (words: readonly string[]) => void,
): TitleDue {
  const today = localDate(new Date());
  const due = title === null ? undefined : dueIn(title, today, asTyped);
  const cancel = () => onAsTyped(dueWords(title ?? "", today));
  return {
    due,
    cancel,
    onKeyDown: (event, from = 0) => {
      const { selectionStart, selectionEnd } = event.currentTarget;
      const isAtEnd = due !== undefined && selectionStart === from + due.end && selectionEnd === selectionStart;
      const { nativeEvent } = event;
      if (!isAtEnd || event.repeat || isComposing(nativeEvent) || !isPressed(nativeEvent, "dueAsTyped")) {
        return false;
      }
      event.preventDefault();
      cancel();
      return true;
    },
  };
}

/** `onCancel` is to leave the cursor in the field. */
export function DueChip({
  due,
  onCancel,
  className = "",
}: {
  due: DueInTitle | undefined;
  onCancel: () => void;
  className?: string;
}): ReactElement {
  const today = localDate(new Date());
  const isThisYear = due?.dueDate.slice(0, 4) === today.slice(0, 4);
  return (
    <>
      <span role="status" className="sr-only">
        {due ? ["기한", dayTitle(due.dueDate), due.dueTime].filter(Boolean).join(" ") : null}
      </span>
      {due ? (
        <button
          type="button"
          // The field keeps the cursor, and what is being composed in it.
          onPointerDown={(event) => event.preventDefault()}
          onMouseDown={(event) => event.preventDefault()}
          onClick={onCancel}
          aria-label={`「${due.word}」 기한으로 쓰지 않기`}
          title="기한으로 쓰지 않고 글자 그대로 두기"
          className={`touch-target flex h-[24px] min-w-0 max-w-[60%] shrink-0 items-center gap-[4px] rounded-sm bg-accent-subtle px-[6px] text-[12px] text-accent-fg ${FOCUS_RING} ${className}`}
        >
          <Icon name="calendar" size={12} className="shrink-0" />
          {/* Where the row is narrow the word is left to the title, which needs the room. */}
          <span className="@max-[480px]/new-task:hidden min-w-0 truncate">{due.word}</span>
          <span className="shrink-0 font-semibold tabular-nums">
            {isThisYear ? null : `${due.dueDate.slice(0, 4)}.`}
            {dueLabel(due, today)}
          </span>
          <Icon name="x" size={12} className="shrink-0" />
        </button>
      ) : null}
    </>
  );
}
