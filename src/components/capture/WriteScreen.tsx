/**
 * 적기 (ADR-0056, DESIGN.md 「적기」): one field for what comes to mind or was shared from another app. What is saved
 * goes where a 빠른 캡처 does, and by the same way.
 */

import { useNavigate } from "@tanstack/react-router";
import { type ReactElement, useEffect, useRef, useState } from "react";
import { captureOf, dueSourceIn, isTooLong, titleIn } from "~/lib/captured.ts";
import { stillAsTyped } from "~/lib/due-in-title.ts";
import { keepCapture } from "~/lib/kept-captures.ts";
import { localDate } from "~/lib/local-date.ts";
import type { CaptureTarget } from "~/lib/platform/types.ts";
import { hasShared } from "~/lib/shared.ts";
import { unsentKey } from "~/lib/unsent-text.ts";
import { useDrafts } from "../drafts/drafts-context.ts";
import { useUnsentText } from "../drafts/use-unsent-text.ts";
import { BUTTON } from "../layout/ui.ts";
import { DueChip, useDueInTitle } from "../tasks/use-due-in-title.tsx";
import { TargetPicker } from "./TargetPicker.tsx";

const PROBLEMS = {
  tooLong: "한 번에 저장하기에는 글이 너무 깁니다. 나눠서 저장해 주세요.",
  notKept: "이 기기에 저장하지 못했습니다. 글은 그대로 있습니다. 다시 저장해 보세요.",
};

export function WriteScreen({
  to,
  onChooseTarget,
}: {
  to: CaptureTarget;
  onChooseTarget: (to: CaptureTarget) => void;
}): ReactElement {
  const { userId } = useDrafts();
  const navigate = useNavigate();
  const field = useRef<HTMLTextAreaElement>(null);
  const { text, write: writeText, sent } = useUnsentText("capture");
  const asTyped = useUnsentText("asTyped", "capture");
  const words = asTyped.text === "" ? [] : asTyped.text.split("\n");
  const keepWords = (next: readonly string[]) => asTyped.write(next.join("\n"));
  const [problem, setProblem] = useState<keyof typeof PROBLEMS | null>(null);
  /** What 「비우기」 took away, until something else is written. */
  const [emptied, setEmptied] = useState<{ text: string; words: readonly string[] } | null>(null);
  useFollowTabs(unsentKey(userId, "capture"), text, writeText);
  useEffect(() => {
    // Text that was shared is there to be read, and a keyboard would cover it. It may still be on its way here.
    const typeUnlessShared = (isShared: boolean) => {
      if (!isShared && field.current?.value === "") {
        field.current.focus();
      }
    };
    void hasShared().then(typeUnlessShared, () => typeUnlessShared(false));
  }, []);

  const { from } = titleIn(text);
  const { due, cancel, onKeyDown } = useDueInTitle(dueSourceIn(text, to), words, keepWords);
  const isBlank = text.trim() === "";

  const write = (next: string) => {
    writeText(next);
    keepWords(stillAsTyped(words, titleIn(next).title, localDate(new Date())));
    setProblem(null);
  };
  const isSaving = useRef(false);
  const save = async () => {
    if (isSaving.current) {
      return;
    }
    if (isTooLong(text)) {
      setProblem("tooLong");
      return;
    }
    isSaving.current = true;
    try {
      await keepCapture(userId, captureOf(crypto.randomUUID(), { text, to, due }));
    } catch (error) {
      console.error("적은 글을 이 기기에 저장하지 못했습니다:", error);
      setProblem("notKept");
      return;
    } finally {
      isSaving.current = false;
    }
    sent(text);
    keepWords([]);
    void navigate({ to: to === "daily" ? "/daily" : "/tasks", replace: true });
  };

  return (
    <main className="mx-auto flex h-full max-w-[calc(var(--editor-measure)+96px)] flex-col gap-[12px] px-[48px] py-[24px] mobile:px-[20px] mobile:py-[16px]">
      <h1 className="sr-only">적기</h1>
      <textarea
        ref={field}
        aria-label="적을 글"
        placeholder={to === "daily" ? "오늘 노트에 적을 글" : "할 일"}
        value={text}
        onChange={(event) => {
          write(event.target.value);
          setEmptied(null);
        }}
        onKeyDown={(event) => onKeyDown(event, from)}
        className="min-h-0 flex-1 resize-none bg-transparent text-[16px] leading-[1.5] outline-hidden placeholder:text-subtle"
      />
      <DueChip
        due={due}
        onCancel={() => {
          cancel();
          field.current?.focus();
        }}
        className="self-start"
      />
      {problem === null ? null : (
        <p role="alert" className="shrink-0 text-[13px] text-danger">
          {PROBLEMS[problem]}
        </p>
      )}
      <footer className="flex shrink-0 items-center gap-[8px]">
        <TargetPicker chosen={to} onChoose={onChooseTarget} />
        {isBlank && emptied !== null ? (
          <button
            type="button"
            onClick={() => {
              write(emptied.text);
              keepWords(emptied.words);
              setEmptied(null);
            }}
            className={`ml-auto ${BUTTON}`}
          >
            되돌리기
          </button>
        ) : (
          <button
            type="button"
            disabled={isBlank}
            onClick={() => {
              setEmptied({ text, words });
              write("");
            }}
            className={`ml-auto ${BUTTON}`}
          >
            비우기
          </button>
        )}
        <button type="button" disabled={isBlank} onClick={() => void save()} className={BUTTON}>
          저장
        </button>
      </footer>
    </main>
  );
}

/** Follows what another tab does to the same text, as long as both had the same: one shared there would be written over here. */
function useFollowTabs(key: string, text: string, write: (text: string) => void): void {
  useEffect(() => {
    const follow = (event: StorageEvent) => {
      if (event.key === key && (event.oldValue ?? "") === text) {
        write(event.newValue ?? "");
      }
    };
    globalThis.addEventListener("storage", follow);
    return () => globalThis.removeEventListener("storage", follow);
  }, [key, text, write]);
}
