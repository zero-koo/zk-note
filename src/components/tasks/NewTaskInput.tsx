/** The line that makes a 태스크 on Enter, then clears for the next one (DESIGN.md 「새 태스크 줄」). */
import type { ReactElement } from "react";
import { useOutboxLock } from "~/lib/connection";
import { FINDS_EMOJI } from "../emoji/FieldEmojis";
import { LOST_ON_RELOAD } from "~/lib/reload";
import { Icon } from "../layout/icons";
import { FOCUS_WITHIN_RING } from "../layout/ui";

export function NewTaskInput({
  onCreate,
  label = "새 태스크",
  className,
}: {
  onCreate: (title: string) => void;
  label?: string;
  /** The row's height, spacing and text size, which differ by where it sits. */
  className: string;
}): ReactElement {
  const lock = useOutboxLock();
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
        {...LOST_ON_RELOAD}
        {...FINDS_EMOJI}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
          const title = e.currentTarget.value.trim();
          if (title === "") return;
          onCreate(title);
          e.currentTarget.value = "";
        }}
        className="min-w-0 flex-1 bg-transparent text-foreground outline-hidden placeholder:text-subtle"
      />
    </label>
  );
}
