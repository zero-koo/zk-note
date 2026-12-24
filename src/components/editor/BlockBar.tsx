/**
 * The block menu and moving, for a finger, which has no handle to point at
 * (DESIGN.md 「블록 막대」): at the foot of the screen while the cursor is in
 * the editor, and under the selection menu while text is picked.
 */

import type { ReactElement } from "react";
import type { Editor } from "@tiptap/core";
import { useEditorState } from "@tiptap/react";
import { canMoveTo, moveBlocks, pickedRows } from "~/lib/editor/block-menu";
import { gapNext } from "~/lib/editor/blocks";
import { formatsOf } from "~/lib/editor/format";
import { Icon, type IconName } from "../layout/icons";
import { FOCUS_RING } from "../layout/ui";
import { TouchBar } from "./TouchBar";

/** The browser has the last letters of a composition for ProseMirror only after it ends. */
const COMPOSED_MS = 50;

export function BlockBar({ editor }: { editor: Editor }): ReactElement | null {
  // Not while the selection menu shows, which has these buttons too.
  const isWriting = useEditorState({
    editor,
    selector: ({ editor: { state, isEditable, isFocused } }) =>
      isEditable && isFocused && (state.selection.empty || formatsOf(state) === null),
  });
  if (!isWriting) return null;
  return (
    <TouchBar editor={editor} leastWidth={160} className="ml-auto w-fit">
      <BlockButtons editor={editor} />
    </TouchBar>
  );
}

export function BlockButtons({ editor }: { editor: Editor }): ReactElement {
  const can = useEditorState({
    editor,
    selector: ({ editor: { state } }) => {
      const rows = pickedRows(state);
      const canMove = (direction: "up" | "down") =>
        rows.length > 0 && canMoveTo(state, rows, gapNext(state.doc, rows, direction));
      return { up: canMove("up"), down: canMove("down") };
    },
  });
  const act = (edit: () => void) => {
    if (!editor.view.composing) return edit();
    // Ends the composition. Focus comes back in the same press, or a phone would put its keyboard away.
    editor.view.dom.blur();
    editor.view.focus();
    setTimeout(() => editor.isDestroyed || edit(), COMPOSED_MS);
  };
  const move = (direction: "up" | "down") => () =>
    act(() => {
      moveBlocks(editor, pickedRows(editor.state), direction);
    });
  return (
    <div role="toolbar" aria-label="블록" className="flex">
      <BarButton name="블록 메뉴" icon="grip" onClick={() => act(() => editor.storage.blockMenu.onOpen())} />
      <BarButton name="위로 옮기기" icon="arrowUp" disabled={!can.up} onClick={move("up")} />
      <BarButton name="아래로 옮기기" icon="arrowDown" disabled={!can.down} onClick={move("down")} />
    </div>
  );
}

function BarButton({
  name,
  icon,
  disabled = false,
  onClick,
}: {
  name: string;
  icon: IconName;
  disabled?: boolean;
  onClick: () => void;
}): ReactElement {
  return (
    <button
      type="button"
      aria-label={name}
      // Not `disabled`: pressing one that is would take the keyboard out of the editor.
      aria-disabled={disabled}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => disabled || onClick()}
      className={`flex h-[44px] min-w-[52px] flex-1 items-center justify-center rounded-md hover:bg-hover aria-disabled:opacity-50 aria-disabled:hover:bg-transparent ${FOCUS_RING} focus-visible:-outline-offset-2`}
    >
      <Icon name={icon} />
    </button>
  );
}
