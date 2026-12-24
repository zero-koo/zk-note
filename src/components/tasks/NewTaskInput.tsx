/** The line that makes a 태스크 on Enter, then clears for the next one (DESIGN.md 「새 태스크 줄」). */
import type { ReactElement } from "react";
import { useEditLock } from "~/lib/connection";
import { LOST_ON_RELOAD } from "~/lib/reload";
import { Icon } from "../layout/icons";
import { FOCUS_WITHIN_RING } from "../layout/ui";

export function NewTaskInput({
  onCreate,
  label = "새 태스크",
  className,
  lock: ownLock,
}: {
  onCreate: (title: string) => void;
  label?: string;
  /** The row's height, spacing and text size, which differ by where it sits. */
  className: string;
  /** `useEditLock` unless told otherwise: a new 태스크 is not made offline. */
  lock?: ReturnType<typeof useEditLock>;
}): ReactElement {
  const editLock = useEditLock();
  const lock = ownLock ?? editLock;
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
