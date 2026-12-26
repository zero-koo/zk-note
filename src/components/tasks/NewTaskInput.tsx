/** The line that makes a 태스크 on Enter, then clears for the next one (DESIGN.md 「새 태스크 줄」). */
import { type ReactElement, useRef } from "react";
import { useOutboxLock } from "~/lib/connection.tsx";
import { type NewDue, stillAsTyped } from "~/lib/due-in-title.ts";
import { isComposing } from "~/lib/keyboard.ts";
import { localDate } from "~/lib/local-date.ts";
import { type UnsentField, useUnsentText } from "../drafts/use-unsent-text.ts";
import { FINDS_EMOJI } from "../emoji/FieldEmojis.tsx";
import { Icon } from "../layout/icons.tsx";
import { FOCUS_WITHIN_RING } from "../layout/ui.ts";
import { DueChip, useDueInTitle } from "./use-due-in-title.tsx";

export function NewTaskInput({
  onCreate,
  readsDue = false,
  field,
  of,
  label = "새 태스크",
  className,
}: {
  /** `due` is what the title said, which it is without. */
  onCreate: (title: string, due?: NewDue) => void;
  /** Whether a day in the title, and a time after it, is the 기한. */
  readsDue?: boolean;
  /** These two as in `useUnsentText`. */
  field: UnsentField;
  of?: string;
  label?: string;
  /** The row's height, spacing and text size, which differ by where it sits. */
  className: string;
}): ReactElement {
  const lock = useOutboxLock();
  const input = useRef<HTMLInputElement>(null);
  const unsent = useUnsentText(field, of);
  // Kept with the text: coming back to it, Enter makes what it would have.
  const asTyped = useUnsentText("asTyped", `${field}.${of ?? ""}`);
  const words = asTyped.text === "" ? [] : asTyped.text.split("\n");
  const keepWords = (next: readonly string[]) => asTyped.write(next.join("\n"));
  const { due, cancel, onKeyDown } = useDueInTitle(readsDue ? unsent.text : null, words, keepWords);
  return (
    <label
      data-locked={lock["data-locked"]}
      title={lock.title}
      className={`@container/new-task flex items-center rounded-lg border pointer-coarse:min-h-[44px] ${FOCUS_WITHIN_RING} ${className}`}
    >
      <Icon name="plus" size={14} className="text-subtle" />
      <input
        ref={input}
        aria-label={label}
        placeholder={label}
        disabled={lock.disabled}
        value={unsent.text}
        onChange={(e) => {
          unsent.write(e.target.value);
          keepWords(stillAsTyped(words, e.target.value, localDate(new Date())));
        }}
        {...FINDS_EMOJI}
        onKeyDown={(e) => {
          if (onKeyDown(e) || e.key !== "Enter" || isComposing(e.nativeEvent)) {
            return;
          }
          const title = e.currentTarget.value.trim();
          if (title === "") {
            return;
          }
          onCreate(due?.title ?? title, due && { dueDate: due.dueDate, dueTime: due.dueTime });
          unsent.sent(unsent.text);
          asTyped.write("");
        }}
        className="min-w-0 flex-1 bg-transparent text-foreground outline-hidden placeholder:text-subtle"
      />
      <DueChip
        due={due}
        onCancel={() => {
          cancel();
          input.current?.focus();
        }}
      />
    </label>
  );
}
