/**
 * Finding an emoji by `:…` in a plain field, such as a 태스크's title. One
 * list, mounted by the shell, serves every field `FINDS_EMOJI` is spread on.
 * A field does not tell where its cursor is drawn, so the list hangs from the
 * field itself.
 */

import { type ReactElement, useEffect, useState } from "react";
import { emojiBeingTyped } from "~/lib/emoji/emoji.ts";
import { EmojiList, type EmojiSession, type EmojiSource } from "./EmojiList.tsx";

type Field = HTMLInputElement | HTMLTextAreaElement;

/** Spread on a text field to have it find emoji. */
export const FINDS_EMOJI = { "data-finds-emoji": "" };

const fieldOf = (target: EventTarget | null): Field | null =>
  target instanceof HTMLElement && target.matches("[data-finds-emoji]") ? (target as Field) : null;

interface Typed {
  field: Field;
  /** Where the `:` is. */
  from: number;
}

const isSame = (a: Typed | null, b: Typed) => a?.field === b.field && a.from === b.from;

function createFieldSource(): EmojiSource & { listen: () => () => void } {
  let session: EmojiSession | null = null;
  let typed: Typed | null = null;
  /** The one Escape put the list away for. */
  let dismissed: Typed | null = null;
  let onKey: ((event: KeyboardEvent) => boolean) | null = null;
  const listeners = new Set<() => void>();

  const set = (next: EmojiSession | null) => {
    if (next === session) {
      return;
    }
    session = next;
    for (const listener of listeners) {
      listener();
    }
  };

  const look = (field: Field) => {
    const { selectionStart, selectionEnd, value } = field;
    const found = selectionStart === selectionEnd ? emojiBeingTyped(value.slice(0, selectionStart ?? 0)) : null;
    if (found === null) {
      dismissed = null;
      return set(null);
    }
    const here = { field, from: found.from };
    if (isSame(dismissed, here)) {
      return;
    }
    if (session?.query === found.query && isSame(typed, here)) {
      return;
    }
    typed = here;
    set({
      query: found.query,
      rect: () => (field.isConnected ? field.getBoundingClientRect() : null),
      choose: (char) => {
        field.setSelectionRange(here.from, field.selectionEnd);
        // Unlike setting its value, this can be undone, and the field hears of it as of typing.
        document.execCommand("insertText", false, char);
      },
      close: () => {
        dismissed = here;
        set(null);
      },
    });
  };

  const onInput = (event: Event) => {
    const field = fieldOf(event.target);
    // Undoing puts a `:…` back without its being typed.
    const isUndoing = event instanceof InputEvent && event.inputType.startsWith("history");
    if (field && (session || !isUndoing)) {
      look(field);
    }
  };
  const onSelection = () => {
    if (session && typed) {
      look(typed.field);
    }
  };
  const onLeave = ({ target }: Event) => {
    if (target !== typed?.field) {
      return;
    }
    dismissed = null;
    set(null);
  };
  // Before the field's own handler, for which Enter saves and Escape puts back.
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.target !== typed?.field) {
      return;
    }
    if (onKey?.(event)) {
      event.preventDefault();
      event.stopPropagation();
    } else if (event.key === "Enter") {
      // The field may empty itself for the next one, which it does not tell.
      dismissed = null;
    }
  };

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => session,
    handleKeys(handler) {
      onKey = handler;
    },
    listen() {
      document.addEventListener("input", onInput);
      document.addEventListener("selectionchange", onSelection);
      document.addEventListener("focusout", onLeave);
      document.addEventListener("keydown", onKeyDown, true);
      return () => {
        document.removeEventListener("input", onInput);
        document.removeEventListener("selectionchange", onSelection);
        document.removeEventListener("focusout", onLeave);
        document.removeEventListener("keydown", onKeyDown, true);
      };
    },
  };
}

export function FieldEmojis(): ReactElement {
  const [source] = useState(createFieldSource);
  useEffect(() => source.listen(), [source]);
  return <EmojiList source={source} />;
}
