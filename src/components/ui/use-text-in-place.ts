/**
 * A field that is itself the text it changes, such as a title: saved when it loses
 * focus, on Enter, when the page may go (`leaving.ts`) or as it goes from the
 * screen, and put back on Escape or when left empty.
 */
import { type KeyboardEvent, type RefObject, useEffectEvent, useLayoutEffect, useRef } from "react";
import { onWriteTyped } from "~/lib/leaving.ts";

type Field = HTMLInputElement | HTMLTextAreaElement;

function show(field: Field | null, value: string): void {
  if (field && field.value !== value) {
    field.value = value;
  }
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
}: {
  text: string;
  /** Hands it to the outbox, which keeps it as the page goes. `from` is what `to` was typed over, which `text` may no longer be. */
  onSave: (change: { from: string; to: string }) => void;
}): TextInPlace<F> {
  const ref = useRef<F>(null);
  /** From the first key until the field is left. It may be saved meanwhile, and Escape still gives `start` back. */
  const edit = useRef<{ start: string; saved: string } | null>(null);

  useLayoutEffect(() => {
    if (edit.current === null) {
      show(ref.current, text);
    }
  }, [text]);

  const typed = () => ref.current?.value.trim() || (edit.current?.start ?? "");
  const save = (to: string) => {
    if (edit.current === null || to === edit.current.saved) {
      return;
    }
    const from = edit.current.saved;
    edit.current.saved = to;
    onSave({ from, to });
  };
  const finish = (to: string) => {
    if (edit.current === null) {
      return;
    }
    // What is saved comes back as `text`, unless the server has refused it.
    show(ref.current, text);
    save(to);
    edit.current = null;
  };

  const write = useEffectEvent(() => save(typed()));
  // In a layout effect, which is over before the field can be typed in: the app may be quit right after.
  useLayoutEffect(() => onWriteTyped(() => write()), []);
  // React tells of no blur as it removes a field. Its text can still be read in a layout effect.
  useLayoutEffect(() => () => write(), []);

  return {
    ref,
    defaultValue: text,
    onChange: () => {
      edit.current ??= { start: text, saved: text };
    },
    onBlur: () => finish(typed()),
    onKeyDown: (event) => {
      if (event.nativeEvent.isComposing) {
        return;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        event.currentTarget.blur();
      }
      if (event.key === "Escape") {
        if (edit.current) {
          finish(edit.current.start);
        }
        event.currentTarget.blur();
      }
    },
  };
}
