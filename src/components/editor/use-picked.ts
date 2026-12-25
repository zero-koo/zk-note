/**
 * Whether the selection menu shows, and what the picked text has. It shows
 * for text the 사용자 has finished picking and can edit: not while the mouse
 * is still dragging or 한글 is being composed, and not once Esc put it away.
 * It needs the keyboard in the editor or in the menu itself, so a menu, a
 * dialog or a field that takes it never has this one beside it. The lists of
 * `/` and `[[` open only at a bare cursor.
 */

import type { Editor } from "@tiptap/core";
import type { Selection } from "@tiptap/pm/state";
import { type RefObject, useEffect, useRef, useState } from "react";
import { type Formats, formatsOf, keepSelectionShown } from "~/lib/editor/format.ts";
import { isPressed } from "~/lib/shortcuts.ts";

/** @param menu  The menu's element while it shows. */
export function usePicked(editor: Editor | null, menu: RefObject<HTMLElement | null>): Formats | null {
  const [picked, setPicked] = useState<Formats | null>(null);
  const isShown = useRef(false);

  useEffect(() => {
    if (!editor) {
      return;
    }
    const { dom } = editor.view;
    let isDragging = false;
    let isComposing = false;
    let putAway: Selection | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const look = () => {
      if (editor.isDestroyed) {
        return;
      }
      const { selection } = editor.state;
      if (putAway && !putAway.eq(selection)) {
        putAway = null;
      }
      const isInMenu = menu.current?.contains(document.activeElement) === true;
      const mayShow =
        editor.isEditable && !selection.empty && !isDragging && !isComposing && !putAway && (editor.isFocused || isInMenu);
      const next = mayShow ? formatsOf(editor.state) : null;
      isShown.current = next !== null;
      setPicked(next);
      keepSelectionShown(editor, next !== null && isInMenu);
    };
    // Focus has yet to arrive where it is going, and ProseMirror to take in the last of a composition or a click.
    const lookSoon = () => {
      clearTimeout(timer);
      timer = setTimeout(look, 30);
    };

    const onMouseDown = (event: MouseEvent) => {
      if (event.button !== 0) {
        return;
      }
      isDragging = true;
      look();
    };
    const onMouseUp = () => {
      if (!isDragging) {
        return;
      }
      isDragging = false;
      lookSoon();
    };
    const onCompositionStart = () => {
      isComposing = true;
      look();
    };
    const onCompositionEnd = () => {
      isComposing = false;
      lookSoon();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isShown.current) {
        return;
      }
      if (event.key === "Escape") {
        putAway = editor.state.selection;
      } else if (isPressed(event, "selectionMenu")) {
        menu.current?.querySelector("button")?.focus();
      } else {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      look();
    };

    // One comes with the editor losing the keyboard, before the menu has it.
    const onTransaction = () => (editor.isFocused || !isShown.current ? look() : lookSoon());

    editor.on("transaction", onTransaction);
    dom.addEventListener("mousedown", onMouseDown);
    dom.addEventListener("compositionstart", onCompositionStart);
    dom.addEventListener("compositionend", onCompositionEnd);
    dom.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("mouseup", onMouseUp);
    // Text picked up and dropped elsewhere ends with this, and no mouseup.
    document.addEventListener("dragend", onMouseUp);
    document.addEventListener("focusin", lookSoon);
    document.addEventListener("focusout", lookSoon);
    look();
    return () => {
      clearTimeout(timer);
      editor.off("transaction", onTransaction);
      dom.removeEventListener("mousedown", onMouseDown);
      dom.removeEventListener("compositionstart", onCompositionStart);
      dom.removeEventListener("compositionend", onCompositionEnd);
      dom.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("mouseup", onMouseUp);
      document.removeEventListener("dragend", onMouseUp);
      document.removeEventListener("focusin", lookSoon);
      document.removeEventListener("focusout", lookSoon);
    };
  }, [editor, menu]);

  return picked;
}
