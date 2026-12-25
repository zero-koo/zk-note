/** At the foot of a list, what was just done to several 태스크, to take back in one press (DESIGN.md 「한 일 알림」). */

import { type KeyboardEvent as KeyPress, type ReactElement, useEffect, useEffectEvent, useRef } from "react";
import { useConnection, useEditLock, useOutboxLock } from "~/lib/connection.tsx";
import { isTextField } from "~/lib/keyboard.ts";
import { ariaShortcut, isPressed } from "~/lib/shortcuts.ts";
import { Icon } from "../layout/icons.tsx";
import { BUTTON, ICON_BUTTON } from "../layout/ui.ts";
import { ShortcutHint } from "../ui/shortcut-hint.tsx";

export interface Notice {
  /** Tells two of the same words apart. */
  id: string;
  text: string;
  /** Whether only the server can take it back. */
  needsServer?: boolean;
  /** Not there once it was taken back. */
  undo?: () => void;
}
export const newNotice = (text: string): Notice => ({ id: crypto.randomUUID(), text });

/** The Enter that did it, still held down, must not take it back. */
const ignoreHeld = (event: KeyPress) => {
  if (event.repeat && event.key === "Enter") {
    event.preventDefault();
  }
};
const isInPopup = (target: EventTarget | null) =>
  target instanceof Element && target.closest("[role=dialog], [role=alertdialog], [role=menu]") !== null;

/** Stays until it is closed or something else is done: there is no telling how long one takes to see what is wrong. */
export function UndoNotice({ notice, onDismiss }: { notice: Notice | null; onDismiss: () => void }): ReactElement {
  const { isOffline } = useConnection();
  const outboxLock = useOutboxLock();
  const serverLock = useEditLock(isOffline);
  const lock = notice?.needsServer ? serverLock : outboxLock;
  const undoRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const undo = () => {
    if (lock.disabled || !notice?.undo) {
      return;
    }
    // The button pressed goes away.
    closeRef.current?.focus({ preventScroll: true });
    notice.undo();
  };
  const undoByKey = useEffectEvent((event: KeyboardEvent) => {
    const isTaken = event.defaultPrevented || event.repeat || isTextField(event.target) || isInPopup(event.target);
    if (isPressed(event, "undo") && !isTaken) {
      event.preventDefault();
      undo();
    }
  });
  const undoable = notice?.undo && notice.id;
  useEffect(() => {
    if (undoable === undefined) {
      return;
    }
    // What was pressed to do it is often gone with it.
    undoRef.current?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => undoByKey(event);
    globalThis.addEventListener("keydown", onKey);
    return () => globalThis.removeEventListener("keydown", onKey);
  }, [undoable]);
  return (
    // There before what it says, or a screen reader would not read it out.
    <div role="status" className="flex max-w-full justify-center">
      {notice ? (
        <div className="pointer-events-auto flex max-w-full items-center gap-[12px] rounded-lg border border-border-strong bg-surface py-[6px] pr-[6px] pl-[14px] text-[13px] shadow-popover">
          <span key={notice.id} className="min-w-0">
            {notice.text}
          </span>
          {notice.undo ? (
            <button
              ref={undoRef}
              type="button"
              aria-keyshortcuts={ariaShortcut("undo")}
              onKeyDown={ignoreHeld}
              onClick={undo}
              {...lock}
              className={`flex items-center font-semibold ${BUTTON}`}
            >
              되돌리기
              <ShortcutHint id="undo" />
            </button>
          ) : null}
          <button
            ref={closeRef}
            type="button"
            aria-label="알림 닫기"
            onKeyDown={ignoreHeld}
            onClick={onDismiss}
            className={ICON_BUTTON}
          >
            <Icon name="x" size={14} />
          </button>
        </div>
      ) : null}
    </div>
  );
}
