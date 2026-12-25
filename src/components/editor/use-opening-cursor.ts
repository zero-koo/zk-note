/**
 * Puts the cursor where the 사용자 would go on writing when a 노트 opens
 * (zk-note#43): in the title of an empty one, else at the end of the body. It
 * waits for the editor to unlock, does so once, and does not scroll.
 *
 * On a touch device a cursor brings up the keyboard over what is to be read,
 * so only an empty 노트 made just now gets one.
 */

import type { Editor } from "@tiptap/core";
import type { Node } from "@tiptap/pm/model";
import { type RefObject, useEffect, useRef } from "react";
import { focusEnd } from "~/lib/editor/first-line.ts";
import { NEW_NOTE_TITLE } from "~/lib/note-title.ts";
import { useMediaQuery } from "../layout/use-media-query.ts";
import { hasTabbedSinceArrival, type NoteArrival } from "../notes/note-arrival.ts";

/** A checkbox is no empty line, though its text may still be on its way. */
const isBlank = (doc: Node) => doc.children.every((block) => block.isTextblock && block.content.size === 0);

const OPEN_POPUP = ":is([role=dialog], [role=alertdialog], [role=menu], [role=listbox])[data-open]";

/** Whether the 사용자 is writing somewhere already, has tabbed to a control, has text selected, or has a menu or a window open. */
function isBusy(): boolean {
  if (document.querySelector(OPEN_POPUP) !== null) {
    return true;
  }
  if (document.getSelection()?.type === "Range") {
    return true;
  }
  const focused = document.activeElement;
  // The search palette's input keeps the focus while the palette closes.
  if (focused === null || focused.closest("[data-closed]") !== null) {
    return false;
  }
  if (hasTabbedSinceArrival() && focused !== document.body) {
    return true;
  }
  return focused.matches("input, textarea, select, [contenteditable=true]");
}

export function useOpeningCursor({
  editor,
  isLocked,
  isDailyNote,
  title,
  titleRef,
  arrival,
}: {
  editor: Editor | null;
  isLocked: boolean;
  isDailyNote: boolean;
  /** The title as shown, sent or not. */
  title: string;
  titleRef: RefObject<HTMLInputElement | null>;
  arrival: NoteArrival;
}): void {
  const isTouch = useMediaQuery("(pointer: coarse)");
  const isDecided = useRef(false);

  useEffect(() => {
    if (!editor || isLocked || isDecided.current) {
      return;
    }
    isDecided.current = true;
    if (arrival === "looking" || isBusy()) {
      return;
    }
    // A 데일리 노트 is called by its date from the start, and that does not change.
    const isEmpty = isBlank(editor.state.doc) && (isDailyNote || ["", NEW_NOTE_TITLE].includes(title.trim()));
    if (isTouch && !(arrival === "made" && isEmpty)) {
      return;
    }
    if (isEmpty && !isDailyNote) {
      titleRef.current?.focus({ preventScroll: true });
      // 「제목 없음」 stands in for a title, so typing replaces it.
      titleRef.current?.select();
    } else {
      focusEnd(editor.view);
    }
  });
}
