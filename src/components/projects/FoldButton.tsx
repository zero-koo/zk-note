import type { ReactElement } from "react";
import { Icon } from "../layout/icons.tsx";
import { ICON_BUTTON_SM } from "../layout/ui.ts";

/** The chevron beside a link that folds what is listed under it. */
export function FoldButton({
  label,
  isOpen,
  onToggle,
  controls,
  className = "",
}: {
  label: string;
  isOpen: boolean;
  onToggle: () => void;
  /** The id of what it folds, there only while open. */
  controls?: string;
  className?: string;
}): ReactElement {
  return (
    <button
      type="button"
      aria-label={label}
      title={isOpen ? `${label} 접기` : `${label} 펼치기`}
      aria-expanded={isOpen}
      aria-controls={isOpen ? controls : undefined}
      onClick={onToggle}
      className={`${ICON_BUTTON_SM} ${className}`}
    >
      <Icon name={isOpen ? "chevronDown" : "chevronRight"} size={14} />
    </button>
  );
}
