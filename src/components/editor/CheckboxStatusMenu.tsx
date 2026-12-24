/**
 * The menu of a checkbox in a 노트, opened by a right click or a long press on
 * the box (task-status.ts): the status of a 태스크 (issue #69), and turning
 * one kind of checkbox into the other (ADR-0032). It also carries out the
 * editor's 진행 중 shortcut. A status changes the 태스크, and the checkbox
 * shows it as it shows any change to its 태스크 (ADR-0012).
 */
import { useEffect, useState, type ReactElement } from "react";
import type { Editor } from "@tiptap/core";
import type { BlockKind } from "~/lib/editor/kinds";
import { checkboxAt, setCheckboxStatus, type CheckboxMenuTarget } from "~/lib/editor/task-status";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator } from "../ui/dropdown-menu";
import { ariaShortcut } from "~/lib/shortcuts";
import { useTaskEdits } from "../drafts/use-task-edits";
import { Icon } from "../layout/icons";
import { StatusRadioItems } from "../tasks/StatusMenu";
import { ShortcutHint } from "../ui/shortcut-hint";
import { useConvert, useLoseLock, type EditorSubject } from "./use-convert";

export function CheckboxStatusMenu({ editor, shows }: { editor: Editor | null; shows: EditorSubject }): ReactElement | null {
  const { setStatus } = useTaskEdits();
  const { convert, dialog } = useConvert(editor, shows);
  // `refocus`: the editor had focus when the menu opened, so it gets it back.
  const [target, setTarget] = useState<(CheckboxMenuTarget & { refocus: boolean }) | null>(null);
  const toPlainLock = useLoseLock(target?.kind === "task" ? [target.taskId] : []);

  useEffect(() => {
    if (!editor) return;
    editor.storage.taskStatus.onStatus = setStatus;
    editor.storage.taskStatus.onMenu = (next) => {
      if (editor.isEditable) setTarget({ ...next, refocus: editor.isFocused });
    };
  }, [editor, setStatus]);

  if (!editor || !target) return dialog;
  const turnInto = (kind: BlockKind) => {
    const box = checkboxAt(editor.view, target.anchor);
    if (box) convert([{ pos: box.pos, node: box.item }], kind);
  };
  return (
    <>
      <DropdownMenu
        open
        onOpenChange={(open, { reason, event }) => {
          if (open) return;
          const close = () => {
            setTarget(null);
            if (target.refocus && !editor.isDestroyed) editor.view.focus();
          };
          // Told as the press begins. Were it gone by now, the press would go on to what is under it and move the cursor.
          // A right click is let through, to open the menu of another checkbox.
          const isRightClick = event instanceof MouseEvent && (event.button === 2 || event.ctrlKey);
          if (reason === "outside-press" && !isRightClick) setTimeout(close);
          else close();
        }}
      >
        <DropdownMenuContent anchor={target.anchor} finalFocus={false}>
          {target.kind === "plain" ? (
            <DropdownMenuItem aria-keyshortcuts={ariaShortcut("task")} onClick={() => turnInto("task")}>
              <Icon name="square" className="text-muted" />
              태스크로 바꾸기
              <ShortcutHint id="task" />
            </DropdownMenuItem>
          ) : (
            <>
              <StatusRadioItems
                status={target.status}
                onChange={(status) => setCheckboxStatus(editor, target.taskId, status)}
                shortcut="inProgress"
              />
              <DropdownMenuSeparator />
              <DropdownMenuItem
                aria-keyshortcuts={ariaShortcut("plainCheckbox")}
                onClick={() => turnInto("plainCheckbox")}
                {...toPlainLock}
              >
                <Icon name="circle" className="text-muted" />
                체크박스로 바꾸기
                {toPlainLock["data-locked"] === "offline" ? (
                  <span className="ml-auto text-[12px]">연결되면</span>
                ) : (
                  <ShortcutHint id="plainCheckbox" />
                )}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {dialog}
    </>
  );
}
