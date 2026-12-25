/** The line that makes a 태스크 on Enter, then clears for the next one (DESIGN.md 「새 태스크 줄」). */
import type { ReactElement } from "react";
import { useOutboxLock } from "~/lib/connection.tsx";
import { type UnsentField, useUnsentText } from "../drafts/use-unsent-text.ts";
import { FINDS_EMOJI } from "../emoji/FieldEmojis.tsx";
import { Icon } from "../layout/icons.tsx";
import { FOCUS_WITHIN_RING } from "../layout/ui.ts";

export function NewTaskInput({
  onCreate,
  field,
  of,
  label = "새 태스크",
  className,
}: {
  onCreate: (title: string) => void;
  /** These two as in `useUnsentText`. */
  field: UnsentField;
  of?: string;
  label?: string;
  /** The row's height, spacing and text size, which differ by where it sits. */
  className: string;
}): ReactElement {
  const lock = useOutboxLock();
  const unsent = useUnsentText(field, of);
  return (
    <label
      data-locked={lock["data-locked"]}
      title={lock.title}
      className={`flex items-center rounded-lg border pointer-coarse:min-h-[44px] ${FOCUS_WITHIN_RING} ${className}`}
    >
      <Icon name="plus" size={14} className="text-subtle" />
      <input
        aria-label={label}
        placeholder={label}
        disabled={lock.disabled}
        value={unsent.text}
        onChange={(e) => unsent.write(e.target.value)}
        {...FINDS_EMOJI}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.nativeEvent.isComposing) {
            return;
          }
          const title = e.currentTarget.value.trim();
          if (title === "") {
            return;
          }
          onCreate(title);
          unsent.sent(unsent.text);
        }}
        className="min-w-0 flex-1 bg-transparent text-foreground outline-hidden placeholder:text-subtle"
      />
    </label>
  );
}
