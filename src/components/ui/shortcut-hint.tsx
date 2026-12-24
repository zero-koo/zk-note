import type { ReactElement } from "react";
import { shortcutLabel, type ShortcutId } from "~/lib/shortcuts";

/**
 * The shortcut of a menu's item, at its end. A finger has no keys. It is no
 * part of the item's name: the item says it with `aria-keyshortcuts`.
 */
export function ShortcutHint({ id }: { id: ShortcutId }): ReactElement {
  return (
    <span aria-hidden="true" className="ml-auto pl-[16px] pointer-coarse:hidden font-sans text-[12px] text-subtle">
      {shortcutLabel(id)}
    </span>
  );
}
