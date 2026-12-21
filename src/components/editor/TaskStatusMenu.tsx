/**
 * The status menu of a checkbox in a 노트 (issue #69), opened by a right
 * click or a long press on the box (task-status.ts). It also carries out the
 * editor's 진행 중 shortcut. Either way the 태스크 changes, and the checkbox
 * shows it as it shows any change to its 태스크 (ADR-0012).
 */
import { useEffect, useState, type ReactElement } from "react";
import type { Editor } from "@tiptap/core";
import type { Id } from "../../../convex/_generated/dataModel";
import type { StatusMenuTarget } from "~/lib/editor/task-status";
import { DropdownMenu, DropdownMenuContent } from "../ui/dropdown-menu";
import { StatusRadioItems, useSetTaskStatus } from "../tasks/StatusMenu";

const SHORTCUT =
  typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)
    ? "⌘⇧↵"
    : "Ctrl+Shift+Enter";

export function TaskStatusMenu({ editor }: { editor: Editor | null }): ReactElement | null {
  const setTaskStatus = useSetTaskStatus();
  // `refocus`: the editor had focus when the menu opened, so it gets it back.
  const [target, setTarget] = useState<(StatusMenuTarget & { refocus: boolean }) | null>(null);

  useEffect(() => {
    if (!editor) return;
    editor.storage.taskStatus.onStatus = (taskId, status) => setTaskStatus(taskId as Id<"tasks">, status);
    editor.storage.taskStatus.onMenu = (next) => setTarget({ ...next, refocus: editor.isFocused });
  }, [editor, setTaskStatus]);

  if (!editor || !target) return null;
  return (
    <DropdownMenu
      open
      onOpenChange={(open) => {
        if (open) return;
        setTarget(null);
        if (target.refocus && !editor.isDestroyed) editor.view.focus();
      }}
    >
      <DropdownMenuContent anchor={target.anchor} finalFocus={false}>
        <StatusRadioItems
          status={target.status}
          onChange={(status) => setTaskStatus(target.taskId as Id<"tasks">, status)}
          shortcut={SHORTCUT}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
