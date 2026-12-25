/** 빠른 캡처: one field over any app (DESIGN.md 「빠른 캡처」). Enter saves and closes, and Esc closes on what is written so far. */

import { useEffect, useRef, useState, type KeyboardEvent, type ReactElement } from "react";
import { isComposing, newPresses } from "~/lib/keyboard";
import { localDate } from "~/lib/local-date";
import type { CaptureTarget, QuickCapture, UnsavedCapture } from "~/lib/platform/types";
import { isPressed, shortcutLabel } from "~/lib/shortcuts";
import { BUTTON, SEGMENTS, segmentLook } from "../layout/ui";

const TARGETS: Record<CaptureTarget, string> = { daily: "오늘 노트", task: "태스크" };

export function CaptureWindow({ capture }: { capture: QuickCapture }): ReactElement {
  const field = useRef<HTMLTextAreaElement>(null);
  const [unsaved, setUnsaved] = useState<UnsavedCapture>({ text: "", to: "daily" });
  const [hasFailed, setHasFailed] = useState(false);
  const { text, to } = unsaved;
  // The same one until it is saved: tried again, it is not there twice.
  const id = useRef(crypto.randomUUID());
  const isSaving = useRef(false);
  const [isNewPress] = useState(newPresses);
  const [inOrder] = useState(oneAtATime);

  useEffect(() => {
    void capture.unsaved().then(
      // Typed in already, it is newer.
      (kept) => kept && setUnsaved((now) => (now.text === "" ? kept : now)),
      (error: unknown) => console.error("쓰다 만 빠른 캡처를 읽지 못했습니다:", error),
    );
    return capture.onOpened(() => field.current?.focus());
  }, [capture]);

  const write = (next: UnsavedCapture) => {
    setUnsaved(next);
    inOrder(() => capture.keepUnsaved(next));
  };
  const close = () => void capture.close().catch((error: unknown) => console.error("빠른 캡처 창을 닫지 못했습니다:", error));
  const save = async () => {
    if (text.trim() === "") return close();
    if (isSaving.current) return;
    isSaving.current = true;
    try {
      const now = new Date();
      await capture.save({ id: id.current, text, to, date: localDate(now), at: now.getTime() });
      id.current = crypto.randomUUID();
      setHasFailed(false);
      write({ text: "", to });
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
    const element = field.current!;
    const onBeforeInput = (event: InputEvent) => {
      const isBreak = event.inputType === "insertLineBreak" || event.inputType === "insertParagraph";
      if (isBreak && !isBreakMeant.current) event.preventDefault();
    };
    element.addEventListener("beforeinput", onBeforeInput);
    return () => element.removeEventListener("beforeinput", onBeforeInput);
  }, []);

  const onKeyDown = (event: KeyboardEvent) => {
    const { nativeEvent } = event;
    isBreakMeant.current = isPressed(nativeEvent, "captureLineBreak");
    if (!isNewPress(nativeEvent) || isComposing(nativeEvent)) return;
    if (isPressed(nativeEvent, "saveCapture")) void save();
    else if (isPressed(nativeEvent, "captureTarget")) write({ text, to: to === "daily" ? "task" : "daily" });
    else if (isPressed(nativeEvent, "close")) close();
    else return;
    event.preventDefault();
  };

  return (
    <main className="flex h-dvh flex-col gap-[8px] rounded-xl border border-border-strong bg-surface p-[12px]">
      <h1 className="sr-only">빠른 캡처</h1>
      <textarea
        ref={field}
        autoFocus
        aria-label="적을 글"
        aria-describedby="capture-keys"
        placeholder={to === "daily" ? "오늘 노트에 적을 글" : "할 일"}
        value={text}
        onChange={(event) => write({ text: event.target.value, to })}
        onKeyDown={onKeyDown}
        className="min-h-0 flex-1 resize-none bg-transparent px-[4px] text-[16px] leading-[1.5] outline-hidden placeholder:text-subtle"
      />
      {hasFailed && (
        <p role="alert" className="px-[4px] text-[13px] text-danger">
          이 기기에 저장하지 못했습니다. 글은 그대로 있습니다. 다시 저장해 보세요.
        </p>
      )}
      <footer className="flex shrink-0 items-center gap-[12px]">
        <div role="group" aria-label="넣을 곳" className={SEGMENTS}>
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
        </div>
        <p id="capture-keys" className="ml-auto text-[12px] text-subtle">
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
