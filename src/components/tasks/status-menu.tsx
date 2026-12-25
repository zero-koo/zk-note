/**
 * Setting a 태스크's status from a menu (issue #69): the box of each of the
 * six statuses (ADR-0018), and the choices every status menu shows. They reach
 * the 태스크 through `useTaskEdits`. 안 하기로 함 from a menu closes it as
 * not_planned; the 태스크 page alone also closes one as a 중복. Each checkbox is a view of its 태스크 (ADR-0012), so
 * a status set here shows in every 노트, the 태스크 목록 and the right panel.
 */
import type { ReactElement, ReactNode } from "react";
import { type EditLockProps, useOutboxLock } from "~/lib/connection.tsx";
import { ariaShortcut, type ShortcutId } from "~/lib/shortcuts.ts";
import { isClosed, type Status } from "../../../convex/taskStatus.ts";
import { Icon } from "../layout/icons.tsx";
import { FOCUS_RING } from "../layout/ui.ts";
import { DropdownMenuRadioGroup, DropdownMenuRadioItem } from "../ui/dropdown-menu.tsx";
import { ShortcutHint } from "../ui/shortcut-hint.tsx";
import { STATUS_OPTIONS } from "./labels.ts";

/** How each status's box is drawn (DESIGN.md 「태스크의 체크박스」): the box itself, then what sits in it. */
const BOX: Record<Status, { box: string; mark?: "check" | "x" | "dot" | "hole" }> = {
  draft: { box: "border-dashed bg-canvas" },
  todo: { box: "bg-canvas" },
  in_progress: { box: "border-accent bg-canvas", mark: "dot" },
  in_review: { box: "border-accent bg-accent", mark: "hole" },
  done: { box: "border-accent bg-accent text-on-accent", mark: "check" },
  canceled: { box: "border-subtle bg-subtle text-canvas", mark: "x" },
};

/** A mark's empty box takes a darker line, or it could not be seen at that size. */
const BOX_SIZE = {
  md: {
    box: "size-[18px] rounded-sm",
    emptyLine: "border-border-strong",
    icon: 12,
    dot: "size-[50%] rounded-2xs",
    hole: "size-[40%] rounded-2xs",
  },
  sm: {
    box: "size-[12px] rounded-xs",
    emptyLine: "border-border-strong",
    icon: 8,
    dot: "size-[50%] rounded-2xs",
    hole: "size-[40%] rounded-2xs",
  },
  mark: {
    box: "size-[9px] rounded-2xs mobile:size-[7px] mobile:border-[1.25px]",
    emptyLine: "border-subtle",
    icon: null,
    dot: "size-[3px] rounded-[1px] mobile:hidden",
    hole: "size-[2px] mobile:hidden",
  },
} as const;

/**
 * The box of DESIGN.md 「태스크의 체크박스」, one look per status. `sm` is the 12px box
 * of the right panel and the 캘린더's cells; `mark` is the 캘린더's 상태 표시,
 * too small for a check.
 */
export function StatusBox({ status, size = "md" }: { status: Status; size?: keyof typeof BOX_SIZE }): ReactElement {
  const { box, mark } = BOX[status];
  const shape = BOX_SIZE[size];
  return (
    <span
      aria-hidden="true"
      data-status={status}
      className={`grid shrink-0 place-items-center border-[1.5px] group-hover/box:border-accent ${shape.box} ${box} ${mark === undefined ? shape.emptyLine : ""}`}
    >
      {(mark === "check" || mark === "x") && shape.icon !== null && <Icon name={mark} size={shape.icon} strokeWidth={3} />}
      {mark === "dot" && <span className={`bg-accent ${shape.dot}`} />}
      {mark === "hole" && <span className={`bg-canvas ${shape.hole}`} />}
    </span>
  );
}

/** How a checkbox tells of a status: one under way is half checked. */
export const checkedOf = (status: Status): boolean | "mixed" => isClosed(status) || (status === "in_progress" && "mixed");

/** What is pressed to check something off, around its `<StatusBox>`. `className` gives its size and its place. */
export function CheckButton({
  checked,
  label,
  title,
  onPress,
  lock,
  className,
  children,
}: {
  checked: boolean | "mixed";
  label: string;
  title?: string;
  onPress: () => void;
  lock: EditLockProps;
  className: string;
  children: ReactNode;
}): ReactElement {
  return (
    // biome-ignore lint/a11y/useSemanticElements: An input holds no box of our own, and only a script can half check one.
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      title={title}
      onClick={onPress}
      {...lock}
      className={`group/box touch-target grid place-items-center rounded-sm ${className} ${FOCUS_RING}`}
    >
      {children}
    </button>
  );
}

/**
 * The status choices, for a dropdown or a context menu alike. `shortcut`
 * is the key that toggles 진행 중 where there is one.
 */
export function StatusRadioItems({
  status,
  onChange,
  shortcut,
}: {
  /** Null for several 태스크 that differ. */
  status: Status | null;
  onChange: (status: Status) => void;
  shortcut?: ShortcutId;
}): ReactElement {
  const lock = useOutboxLock();
  return (
    <DropdownMenuRadioGroup value={status} onValueChange={(s: Status) => onChange(s)}>
      {STATUS_OPTIONS.map(({ key, label }) => (
        <DropdownMenuRadioItem
          key={key}
          value={key}
          aria-keyshortcuts={shortcut && key === "in_progress" ? ariaShortcut(shortcut) : undefined}
          {...lock}
        >
          <StatusBox status={key} />
          {label}
          {shortcut && key === "in_progress" && <ShortcutHint id={shortcut} />}
        </DropdownMenuRadioItem>
      ))}
    </DropdownMenuRadioGroup>
  );
}
