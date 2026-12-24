/**
 * The menu of a checkbox in a 노트, opened by a right click or a long press on
 * the box (task-status.ts): the status of a 태스크 (issue #69), and turning
 * one kind of checkbox into the other (ADR-0032). It also carries out the
 * editor's 진행 중 shortcut. A status changes the 태스크, and the checkbox
 * shows it as it shows any change to its 태스크 (ADR-0012).
 */
import { useEffect, useState, type ReactElement } from "react";
import type { Editor } from "@tiptap/core";
import type { Id } from "../../../convex/_generated/dataModel";
import { useConnection, useEditLock } from "~/lib/connection";
import { isLocalId } from "~/lib/drafts/names";
import { plainToTask } from "~/lib/editor/plain-checkbox";
import { checkboxAt, setCheckboxStatus, type CheckboxMenuTarget } from "~/lib/editor/task-status";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator } from "../ui/dropdown-menu";
import { useNewIds } from "../drafts/new-ids";
import { useTaskEdits } from "../drafts/use-task-edits";
import { Icon } from "../layout/icons";
import { StatusRadioItems } from "../tasks/StatusMenu";
import { useToPlain } from "./use-to-plain";

const SHORTCUT =
  typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)
    ? "⌘⇧↵"
    : "Ctrl+Shift+Enter";

export function CheckboxStatusMenu({
  editor,
  detailOf,
}: {
  editor: Editor | null;
  /** The 태스크 whose 상세 the editor holds, if not a 노트. */
  detailOf?: Id<"tasks">;
}): ReactElement | null {
  const { setStatus } = useTaskEdits();
  const { toPlain, dialog } = useToPlain(editor, detailOf);
  // `refocus`: the editor had focus when the menu opened, so it gets it back.
  const [target, setTarget] = useState<(CheckboxMenuTarget & { refocus: boolean }) | null>(null);
  const { isOffline } = useConnection();
  const { idOf } = useNewIds();
  // Only the server knows all the 태스크 has to lose, and nothing of one it has not made.
  const toPlainLock = useEditLock(isOffline || (target?.kind === "task" && isLocalId(idOf(target.taskId))));

  useEffect(() => {
    if (!editor) return;
    editor.storage.taskStatus.onStatus = setStatus;
    editor.storage.taskStatus.onMenu = (next) => {
      if (editor.isEditable) setTarget({ ...next, refocus: editor.isFocused });
    };
  }, [editor, setStatus]);

  if (!editor || !target) return dialog;
  const toTask = () => {
    const box = checkboxAt(editor.view, target.anchor);
    if (box) plainToTask(editor, box.pos);
  };
  return (
    <>
      <DropdownMenu
        open
        onOpenChange={(open) => {
          if (open) return;
          setTarget(null);
          if (target.refocus && !editor.isDestroyed) editor.view.focus();
        }}
      >
        <DropdownMenuContent anchor={target.anchor} finalFocus={false}>
          {target.kind === "plain" ? (
            <DropdownMenuItem onClick={toTask}>
              <Icon name="square" className="text-muted" />
              태스크로 바꾸기
            </DropdownMenuItem>
          ) : (
            <>
              <StatusRadioItems
                status={target.status}
                onChange={(status) => setCheckboxStatus(editor, target.taskId, status)}
                shortcut={SHORTCUT}
              />
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => toPlain(target)} {...toPlainLock}>
                <Icon name="circle" className="text-muted" />
                단순 체크박스로 바꾸기
                {toPlainLock["data-locked"] === "offline" && <span className="ml-auto text-[12px]">연결되면</span>}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {dialog}
    </>
  );
}
