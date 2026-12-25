/**
 * What asks for a look at the 노트 a link points at (zk-note#42): the mouse
 * resting on the link, ⌥↵ with the cursor beside it, or a finger held on it.
 * The link's own press goes on opening the 노트.
 */

import type { Editor } from "@tiptap/core";
import { isPressed } from "../shortcuts.ts";

export type AskedBy = "mouse" | "key" | "touch";

/** Long enough that a mouse on its way elsewhere opens nothing. */
const REST_MS = 400;
/** Time to get from the link into what it opened. */
const LEAVE_MS = 200;
const LONG_PRESS_MS = 500;
/** How far a finger may drift before it is a scroll. */
const PRESS_SLOP_PX = 10;

export interface LinkPress {
  /** The mouse came into what was opened, or left it. */
  hold: (isOver: boolean) => void;
  stop: () => void;
}

/** @param show  Called with the link to show, or null once the mouse has left it. */
export function watchLinks(editor: Editor, show: (link: HTMLElement | null, by: AskedBy) => void): LinkPress {
  const { dom } = editor.view;
  const linkAt = (target: EventTarget | null) =>
    target instanceof Element ? target.closest<HTMLElement>(".wiki-link[data-preview]") : null;

  let over: HTMLElement | null = null;
  let resting: ReturnType<typeof setTimeout> | undefined;
  const rest = (link: HTMLElement | null) => {
    if (link === over) {
      return;
    }
    over = link;
    clearTimeout(resting);
    resting = setTimeout(() => show(link, "mouse"), link ? REST_MS : LEAVE_MS);
  };
  /** Back to where nothing is pointed at, and the same link may be asked for again. */
  const forget = () => {
    clearTimeout(resting);
    over = null;
  };

  let held: { timer: ReturnType<typeof setTimeout>; x: number; y: number } | null = null;
  let hasOpened = false;
  const release = () => {
    if (held) {
      clearTimeout(held.timer);
    }
    held = null;
  };
  const openHeld = (link: HTMLElement) => {
    release();
    hasOpened = true;
    show(link, "touch");
  };

  const stopped = new AbortController();
  const on = <K extends keyof HTMLElementEventMap>(type: K, listener: (event: HTMLElementEventMap[K]) => void) =>
    // Before ProseMirror and the link's own press.
    dom.addEventListener(type, listener, { capture: true, signal: stopped.signal });

  on("pointerover", (event) => {
    // With a button down it is selecting.
    if (event.pointerType === "mouse" && event.buttons === 0) {
      rest(linkAt(event.target));
    }
  });
  on("pointerout", (event) => {
    if (event.pointerType === "mouse" && !dom.contains(event.relatedTarget as Node | null)) {
      rest(null);
    }
  });
  on("pointerdown", (event) => {
    release();
    hasOpened = false;
    if (event.pointerType !== "touch") {
      forget();
      show(null, "mouse");
      return;
    }
    const link = linkAt(event.target);
    if (link) {
      held = { x: event.clientX, y: event.clientY, timer: setTimeout(() => openHeld(link), LONG_PRESS_MS) };
    }
  });
  on("pointermove", (event) => {
    if (held && Math.hypot(event.clientX - held.x, event.clientY - held.y) > PRESS_SLOP_PX) {
      release();
    }
  });
  on("pointerup", release);
  on("pointercancel", release);
  on("contextmenu", (event) => {
    // Android's own long press, before or after the timer here.
    const link = linkAt(event.target);
    if (!(link && (held || hasOpened))) {
      return;
    }
    event.preventDefault();
    if (held) {
      openHeld(link);
    }
  });
  on("mousedown", (event) => {
    // Comes as the finger that opened it lets go, and would take the focus out of what it opened.
    if (!hasOpened) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  });
  on("click", (event) => {
    // Of the press that opened it, which may bring none (iOS). One made by the app is another.
    if (!(hasOpened && event.isTrusted)) {
      return;
    }
    hasOpened = false;
    event.preventDefault();
    event.stopPropagation();
  });
  on("keydown", (event) => {
    forget();
    const link = isPressed(event, "previewLink") && !event.isComposing ? linkAtCursor(editor) : null;
    show(link, link ? "key" : "mouse");
    if (!link) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  });

  return {
    hold: (isOver) => {
      clearTimeout(resting);
      over = null;
      if (!isOver) {
        resting = setTimeout(() => show(null, "mouse"), LEAVE_MS);
      }
    },
    stop: () => {
      stopped.abort();
      forget();
      release();
    },
  };
}

/** The link the cursor is beside, or that is selected. */
function linkAtCursor({ state, view }: Editor): HTMLElement | null {
  const { from, to, $from } = state.selection;
  const isLink = (pos: number) => state.doc.nodeAt(pos)?.type.name === "wikiLink";
  const before = from === to && $from.nodeBefore ? from - $from.nodeBefore.nodeSize : from;
  const pos = [before, from].find(isLink);
  const dom = pos === undefined ? null : view.nodeDOM(pos);
  if (!(dom instanceof HTMLElement)) {
    return null;
  }
  return dom.matches("[data-preview]") ? dom : dom.querySelector<HTMLElement>("[data-preview]");
}
