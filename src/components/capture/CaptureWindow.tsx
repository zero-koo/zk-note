/** 빠른 캡처: one field over any app (DESIGN.md 「빠른 캡처」). Enter saves and closes, and Esc closes on what is written so far. */

import { type KeyboardEvent, type ReactElement, useCallback, useEffect, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { captureOf, dueSourceIn, titleIn } from "~/lib/captured.ts";
import { stillAsTyped } from "~/lib/due-in-title.ts";
import { isComposing, newPresses } from "~/lib/keyboard.ts";
import { known } from "~/lib/known.ts";
import { localDate } from "~/lib/local-date.ts";
import type { CaptureTarget, KeptUnsaved, QuickCapture, UnsavedCapture } from "~/lib/platform/types.ts";
import { addedTo } from "~/lib/shared.ts";
import { isPressed, shortcutLabel } from "~/lib/shortcuts.ts";
import { BUTTON } from "../layout/ui.ts";
import { DueChip, useDueInTitle } from "../tasks/use-due-in-title.tsx";
import { TargetPicker } from "./TargetPicker.tsx";

/** Until what was left unsaved is read into it, it is not kept, which would take the place of that. */
type Written =
  | (UnsavedCapture & { isRead: true; writer: KeptUnsaved["writer"] })
  | (Omit<UnsavedCapture, "to"> & { isRead: false; to: CaptureTarget | null });

const NOTHING: Written = { text: "", to: null, asTyped: [], isRead: false };

/** What was typed before `kept` was read goes after it. */
function readInto(written: Written, { writer, unsaved: kept }: KeptUnsaved): Written {
  const to = written.to ?? kept?.to ?? "daily";
  if (kept === null || kept.text.trim() === "") {
    return { ...written, to, isRead: true, writer };
  }
  const text = written.text === "" ? kept.text : addedTo(kept.text, written.text);
  return { text, to, asTyped: kept.asTyped, isRead: true, writer };
}

export function CaptureWindow({ capture }: { capture: QuickCapture }): ReactElement {
  const field = useRef<HTMLTextAreaElement>(null);
  const [written, setWritten] = useState<Written>(NOTHING);
  const latest = useRef(written);
  const [hasFailed, setHasFailed] = useState(false);
  const { text, asTyped, isRead } = written;
  const to = written.to ?? "daily";
  // The same one until it is saved: tried again, it is not there twice.
  const id = useRef(crypto.randomUUID());
  const isSaving = useRef(false);
  /** What was in the field when it was to be saved before all was read. */
  const askedToSave = useRef<string | null>(null);
  const isInSyllable = useRef(false);
  const { from } = titleIn(text);
  const [isNewPress] = useState(newPresses);
  const [inOrder] = useState(oneAtATime);

  const show = useCallback((next: Written) => {
    latest.current = next;
    setWritten(next);
  }, []);
  const keep = useCallback(
    (next: Written) => {
      show(next);
      if (next.isRead) {
        const { isRead: _, writer, ...unsaved } = next;
        inOrder(() => capture.keepUnsaved(writer, unsaved)).catch((error: unknown) =>
          console.error("쓰던 빠른 캡처를 이 기기에 남기지 못했습니다:", error),
        );
      }
    },
    [capture, show, inOrder],
  );
  useEffect(() => {
    let latestRead = 0;
    const load = async () => {
      latestRead += 1;
      const thisRead = latestRead;
      askedToSave.current = null;
      if (latest.current.isRead) {
        // At once: a key pressed before it is off the page would have it written as the next 사용자's.
        flushSync(() => {
          show(NOTHING);
          setHasFailed(false);
        });
      }
      const kept = await inOrder(capture.unsaved).catch((error: unknown) => {
        console.error("쓰다 만 빠른 캡처를 읽지 못했습니다:", error);
        return { writer: null, unsaved: null };
      });
      // Text put before a syllable being composed would break it. Once it is done, the next may have begun.
      while (kept.unsaved?.text && isInSyllable.current) {
        await new Promise((done) =>
          field.current?.addEventListener("compositionend", () => setTimeout(done), { once: true }),
        );
      }
      if (thisRead !== latestRead) {
        return;
      }
      const before = latest.current;
      const isTouched = before.text !== "" || before.to !== null;
      (isTouched ? keep : show)(readInto(before, kept));
    };
    void load();
    const open = () => {
      field.current?.focus();
      // The window only hides. By now 「내일」 may be another day.
      setWritten((shown) => ({ ...shown }));
    };
    const stops = [capture.onOwnerChanged(() => void load()), capture.onOpened(open)];
    return () => {
      latestRead += 1;
      for (const stop of stops) {
        stop();
      }
    };
  }, [capture, show, keep, inOrder]);

  const write = (change: Partial<Pick<UnsavedCapture, "text" | "to">>) => {
    const next = { ...latest.current, ...change };
    keep({ ...next, asTyped: stillAsTyped(next.asTyped, titleIn(next.text).title, localDate(new Date())) });
  };
  const {
    due,
    cancel,
    onKeyDown: takesDueBack,
  } = useDueInTitle(dueSourceIn(text, to), asTyped, (words) => keep({ ...latest.current, asTyped: words }));
  const close = () => void capture.close().catch((error: unknown) => console.error("빠른 캡처 창을 닫지 못했습니다:", error));
  /** Not when another 사용자 logged in meanwhile. */
  const isStillOf = (writer: KeptUnsaved["writer"]) => latest.current.isRead && latest.current.writer === writer;
  const save = async () => {
    if (text.trim() === "") {
      return close();
    }
    if (!written.isRead) {
      askedToSave.current = text;
      return;
    }
    if (isSaving.current) {
      return;
    }
    isSaving.current = true;
    const { writer } = written;
    try {
      const captured = captureOf(id.current, { text, to, due });
      await inOrder(() => capture.save(writer, captured));
      id.current = crypto.randomUUID();
      if (isStillOf(writer)) {
        setHasFailed(false);
        // Typed meanwhile, it is for the next one.
        const now = latest.current;
        write({ text: now.text.startsWith(text) ? now.text.slice(text.length) : now.text });
      }
    } catch (error) {
      console.error("빠른 캡처를 저장하지 못했습니다:", error);
      setHasFailed(isStillOf(writer));
    } finally {
      isSaving.current = false;
    }
  };

  // Where to save is known only once it is read. With more in the field than the 사용자 saw, they are to press again.
  useEffect(() => {
    if (!isRead || askedToSave.current === null) {
      return;
    }
    const isAsSeen = text === askedToSave.current;
    askedToSave.current = null;
    if (isAsSeen) {
      void save();
    }
  });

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
      write({ to: to === "daily" ? "task" : "daily" });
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
        onChange={(event) => write({ text: event.target.value })}
        onCompositionStart={() => {
          isInSyllable.current = true;
        }}
        onCompositionEnd={() => {
          isInSyllable.current = false;
        }}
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
        <TargetPicker
          chosen={to}
          onChoose={(target) => {
            write({ to: target });
            field.current?.focus();
          }}
        />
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

/** Has each thing done after the one before, failed or not: the last text written is the one to stay. */
function oneAtATime(): <T>(act: () => Promise<T>) => Promise<T> {
  let last: Promise<unknown> = Promise.resolve();
  return (act) => {
    const done = last.then(act, act);
    last = done;
    return done;
  };
}
