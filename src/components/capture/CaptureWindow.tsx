/** 빠른 캡처: one field over any app (DESIGN.md 「빠른 캡처」). Enter saves and closes, and Esc closes on what is written so far. */

import { type KeyboardEvent, type ReactElement, useCallback, useEffect, useId, useRef, useState } from "react";
import { titleIn } from "~/lib/captured.ts";
import { stillAsTyped } from "~/lib/due-in-title.ts";
import { isComposing, newPresses } from "~/lib/keyboard.ts";
import { known } from "~/lib/known.ts";
import { localDate } from "~/lib/local-date.ts";
import type { CaptureTarget, QuickCapture, UnsavedCapture } from "~/lib/platform/types.ts";
import { isPressed, shortcutLabel } from "~/lib/shortcuts.ts";
import { BUTTON, SEGMENTS, segmentLook } from "../layout/ui.ts";
import { DueChip, useDueInTitle } from "../tasks/use-due-in-title.tsx";

const TARGETS: Record<CaptureTarget, string> = { daily: "오늘 노트", task: "태스크" };

const NOTHING: UnsavedCapture = { text: "", to: "daily", asTyped: [] };

export function CaptureWindow({ capture }: { capture: QuickCapture }): ReactElement {
  const field = useRef<HTMLTextAreaElement>(null);
  /** Null until it is known. Nothing can be typed before that, which would take its place. */
  const [unsaved, setUnsaved] = useState<UnsavedCapture | null>(null);
  const latest = useRef(unsaved);
  const [hasFailed, setHasFailed] = useState(false);
  const { text, to, asTyped } = unsaved ?? NOTHING;
  // The same one until it is saved: tried again, it is not there twice.
  const id = useRef(crypto.randomUUID());
  const isSaving = useRef(false);
  const { title, from } = titleIn(text);
  const [isNewPress] = useState(newPresses);
  const [inOrder] = useState(oneAtATime);

  const show = useCallback((next: UnsavedCapture | null) => {
    latest.current = next;
    setUnsaved(next);
  }, []);
  useEffect(() => {
    const load = () => {
      show(null);
      void capture.unsaved().then(
        (kept) => show(kept ?? NOTHING),
        (error: unknown) => {
          console.error("쓰다 만 빠른 캡처를 읽지 못했습니다:", error);
          show(NOTHING);
        },
      );
    };
    load();
    const open = () => {
      field.current?.focus();
      // The window only hides. By now 「내일」 may be another day.
      setUnsaved((shown) => shown && { ...shown });
    };
    const stops = [capture.onOwnerChanged(load), capture.onOpened(open)];
    return () => {
      for (const stop of stops) {
        stop();
      }
    };
  }, [capture, show]);

  const keep = (next: UnsavedCapture) => {
    show(next);
    inOrder(() => capture.keepUnsaved(next));
  };
  const write = (next: Pick<UnsavedCapture, "text" | "to">) => {
    const words = latest.current?.asTyped ?? [];
    keep({ ...next, asTyped: stillAsTyped(words, titleIn(next.text).title, localDate(new Date())) });
  };
  const {
    due,
    cancel,
    onKeyDown: takesDueBack,
  } = useDueInTitle(to === "task" ? title : null, asTyped, (words) => keep({ text, to, asTyped: words }));
  const close = () => void capture.close().catch((error: unknown) => console.error("빠른 캡처 창을 닫지 못했습니다:", error));
  const save = async () => {
    if (text.trim() === "") {
      return close();
    }
    if (isSaving.current) {
      return;
    }
    isSaving.current = true;
    try {
      const at = new Date();
      const said = due && { text: due.title + text.slice(from + title.length), dueDate: due.dueDate, dueTime: due.dueTime };
      await capture.save({ id: id.current, text, to, date: localDate(at), at: at.getTime(), ...said });
      id.current = crypto.randomUUID();
      setHasFailed(false);
      // Null when another 사용자 logged in meanwhile. Typed meanwhile, it is for the next one.
      const now = latest.current;
      if (now) {
        write({ to: now.to, text: now.text.startsWith(text) ? now.text.slice(text.length) : now.text });
      }
    } catch (error) {
      console.error("빠른 캡처를 저장하지 못했습니다:", error);
      setHasFailed(true);
    } finally {
      isSaving.current = false;
    }
  };

  // The Enter that ends a syllable must not save, and breaks the line by itself in WebKit. Refusing that key would be
  // refusing the syllable with it, so what is refused is the break.
  const isBreakMeant = useRef(false);
  useEffect(() => {
    const element = known(field.current, "the field of the 빠른 캡처");
    const onBeforeInput = (event: InputEvent) => {
      const isBreak = event.inputType === "insertLineBreak" || event.inputType === "insertParagraph";
      if (isBreak && !isBreakMeant.current) {
        event.preventDefault();
      }
    };
    element.addEventListener("beforeinput", onBeforeInput);
    return () => element.removeEventListener("beforeinput", onBeforeInput);
  }, []);

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    const { nativeEvent } = event;
    isBreakMeant.current = isPressed(nativeEvent, "captureLineBreak");
    if (!isNewPress(nativeEvent) || isComposing(nativeEvent)) {
      return;
    }
    if (takesDueBack(event, from)) {
      return;
    }
    if (isPressed(nativeEvent, "saveCapture")) {
      void save();
    } else if (isPressed(nativeEvent, "captureTarget")) {
      write({ text, to: to === "daily" ? "task" : "daily" });
    } else if (isPressed(nativeEvent, "close")) {
      close();
    } else {
      return;
    }
    event.preventDefault();
  };

  const keysId = useId();
  return (
    <main className="flex h-dvh flex-col gap-[8px] rounded-xl border border-border-strong bg-surface p-[12px]">
      <h1 className="sr-only">빠른 캡처</h1>
      <textarea
        ref={field}
        // biome-ignore lint/a11y/noAutofocus: the window is this field, and the 사용자 has opened it to type.
        autoFocus={true}
        aria-label="적을 글"
        aria-describedby={keysId}
        placeholder={to === "daily" ? "오늘 노트에 적을 글" : "할 일"}
        value={text}
        readOnly={unsaved === null}
        onChange={(event) => write({ text: event.target.value, to })}
        onKeyDown={onKeyDown}
        className="min-h-0 flex-1 resize-none bg-transparent px-[4px] text-[16px] leading-[1.5] outline-hidden placeholder:text-subtle"
      />
      <DueChip
        due={due}
        onCancel={() => {
          cancel();
          field.current?.focus();
        }}
        className="self-start"
      />
      {hasFailed ? (
        <p role="alert" className="px-[4px] text-[13px] text-danger">
          이 기기에 저장하지 못했습니다. 글은 그대로 있습니다. 다시 저장해 보세요.
        </p>
      ) : null}
      <footer className="flex shrink-0 items-center gap-[12px]">
        <fieldset aria-label="넣을 곳" className={`min-w-auto ${SEGMENTS}`}>
          {(Object.keys(TARGETS) as CaptureTarget[]).map((target) => (
            <button
              key={target}
              type="button"
              aria-pressed={to === target}
              onClick={() => {
                write({ text, to: target });
                field.current?.focus();
              }}
              className={segmentLook(to === target)}
            >
              {TARGETS[target]}
            </button>
          ))}
        </fieldset>
        <p id={keysId} className="ml-auto text-[12px] text-subtle">
          {shortcutLabel("captureTarget")} 넣을 곳 · {shortcutLabel("captureLineBreak")} 줄 바꿈 · {shortcutLabel("close")}{" "}
          닫기
        </p>
        <button type="button" onClick={() => void save()} className={BUTTON}>
          저장 {shortcutLabel("saveCapture")}
        </button>
      </footer>
    </main>
  );
}

/** Has each thing done after the one before: the last text written is the one to stay. */
function oneAtATime(): (act: () => Promise<void>) => void {
  let last = Promise.resolve();
  return (act) => {
    last = last.then(act).catch((error: unknown) => console.error("쓰던 빠른 캡처를 이 기기에 남기지 못했습니다:", error));
  };
}
