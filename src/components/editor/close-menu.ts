import type { MenuRoot } from "@base-ui/react/menu";
import type { Editor } from "@tiptap/core";
import { checkboxAt } from "~/lib/editor/task-status.ts";

/**
 * Closes a menu of the editor with `close`, which gives the editor its focus
 * back. A press outside closes the menu as it begins, and what is left of the
 * press must not take the focus away or move the cursor.
 */
export function closeMenu(editor: Editor, { reason, event }: MenuRoot.ChangeEventDetails, close: () => void): void {
  if (reason !== "outside-press") {
    close();
    return;
  }
  const isRightClick = event instanceof MouseEvent && (event.button === 2 || event.ctrlKey);
  // The menu stays to take the rest of the press.
  if (!isRightClick) {
    return void setTimeout(close);
  }
  // Gone at once, so that a right click on another checkbox opens its menu. That one gives back the focus it finds.
  close();
  if (event.type !== "pointerdown") {
    return;
  }
  const keepFocus = (rest: MouseEvent) => {
    const under = document.elementFromPoint(rest.clientX, rest.clientY);
    if (checkboxAt(editor.view, under)) {
      rest.preventDefault();
    }
  };
  globalThis.addEventListener("mousedown", keepFocus, { capture: true, once: true });
}
