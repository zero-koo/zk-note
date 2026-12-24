/**
 * A field that is itself the text it changes, such as a title: saved when it loses
 * focus, on Enter, or when the page may go (`leaving.ts`), and put back on Escape
 * or when left empty.
 */
import { useEffect, useEffectEvent, useLayoutEffect, useRef, type KeyboardEvent, type RefObject } from "react";
import { onWriteTyped } from "~/lib/leaving";

type Field = HTMLInputElement | HTMLTextAreaElement;

function show(field: Field | null, value: string): void {
  if (field && field.value !== value) field.value = value;
}

export interface TextInPlace<F extends Field> {
  ref: RefObject<F | null>;
  defaultValue: string;
  onChange: () => void;
  onBlur: () => void;
  onKeyDown: (event: KeyboardEvent<F>) => void;
}

export function useTextInPlace<F extends Field>({
  text,
  onSave,
  isKept = true,
}: {
  text: string;
  /** `from` is what `to` was typed over, which `text` may no longer be. */
  onSave: (to: string, from: string) => void;
  /** Whether `onSave` hands it to the outbox. What it does not cannot be saved as the page goes. */
  isKept?: boolean;
}): TextInPlace<F> {
  const ref = useRef<F>(null);
  /** From the first key until the field is left. It may be saved meanwhile, and Escape still gives `start` back. */
  const edit = useRef<{ start: string; saved: string } | null>(null);

  useLayoutEffect(() => {
    if (edit.current === null) show(ref.current, text);
  }, [text]);

  const typed = () => ref.current?.value.trim() ?? "";
  const save = (to: string) => {
    if (edit.current === null || to === "" || to === edit.current.saved) return;
    const from = edit.current.saved;
    edit.current.saved = to;
    onSave(to, from);
  };
  const finish = (to: string) => {
    if (edit.current === null) return;
    const isSaved = to === edit.current.saved;
    save(to);
    edit.current = null;
    show(ref.current, isSaved ? text : to);
  };

  const write = useEffectEvent(() => save(typed()));
  useEffect(() => (isKept ? onWriteTyped(() => write()) : undefined), [isKept]);

  return {
    ref,
    defaultValue: text,
    onChange: () => {
      edit.current ??= { start: text, saved: text };
    },
    onBlur: () => finish(typed() || (edit.current?.start ?? "")),
    onKeyDown: (event) => {
      if (event.nativeEvent.isComposing) return;
      if (event.key === "Enter") {
        event.preventDefault();
        event.currentTarget.blur();
      }
      if (event.key === "Escape") {
        if (edit.current) finish(edit.current.start);
        event.currentTarget.blur();
      }
    },
  };
}
