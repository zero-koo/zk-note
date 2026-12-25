/** 빠른 캡처: the shortcut that opens its window from any app (ADR-0045). Only where the app can have one. */

import { type KeyboardEvent, type ReactElement, useEffect, useId, useRef, useState } from "react";
import { doneInApp, globalKeysLabel, isPlainCommand, pressedKeys } from "~/lib/global-shortcut.ts";
import { known } from "~/lib/known.ts";
import { usePlatform } from "~/lib/platform/index.tsx";
import type { QuickCapture, ShortcutProblem } from "~/lib/platform/types.ts";
import { isPressed, keysLabel } from "~/lib/shortcuts.ts";
import { BUTTON, KEYS } from "../layout/ui.ts";

export function CaptureSettings(): ReactElement | null {
  const { capture } = usePlatform();
  return capture ? <Settings capture={capture} /> : null;
}

const [CTRL, ALT, CMD] = ["Ctrl", "Alt", "Mod"].map((key) => keysLabel(key, true));

const PROBLEMS: Record<ShortcutProblem, string> = {
  system: "macOS 가 쓰는 단축키입니다.",
  otherApp: "다른 앱이 쓰는 단축키입니다.",
  unsupported: `단축키로 쓸 수 없는 키입니다. ${CTRL} 나 ${ALT} 와 글자를 함께 누르세요.`,
};

function problemOf(keys: string): string | null {
  const inApp = doneInApp(keys);
  if (inApp !== null) {
    return `ZK-Note 안에서 「${inApp}」 에 쓰는 단축키입니다.`;
  }
  return isPlainCommand(keys)
    ? `${CMD} 와 글자만으로는 다른 앱의 단축키를 막습니다. ${CTRL} 나 ${ALT} 를 함께 누르세요.`
    : null;
}

function Settings({ capture }: { capture: QuickCapture }): ReactElement {
  /** Undefined until it is known. */
  const [keys, setKeys] = useState<string | null>();
  const [problem, setProblem] = useState<string | null>(null);
  const [isAsking, setIsAsking] = useState(false);

  useEffect(() => {
    void capture.shortcut().then(
      (now) => {
        setKeys(now.keys);
        setProblem(now.problem && PROBLEMS[now.problem]);
      },
      (error: unknown) => console.error("빠른 캡처의 단축키를 읽지 못했습니다:", error),
    );
  }, [capture]);

  const choose = async (next: string | null) => {
    setIsAsking(false);
    const own = next && problemOf(next);
    if (own) {
      return setProblem(`${globalKeysLabel(next)}: ${own}`);
    }
    try {
      const refused = await capture.setShortcut(next);
      setProblem(refused && `${globalKeysLabel(known(next, "the shortcut that was refused"))}: ${PROBLEMS[refused]}`);
      if (refused === null) {
        setKeys(next);
      }
    } catch (error) {
      console.error("빠른 캡처의 단축키를 바꾸지 못했습니다:", error);
      setProblem("단축키를 바꾸지 못했습니다. 다시 해 보세요.");
    }
  };

  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="mb-[48px]">
      <h2 id={titleId} className="text-[18px] font-semibold">
        빠른 캡처
      </h2>
      <p className="mt-[6px] text-[13px] text-muted">
        다른 앱을 쓰다가 단축키로 작은 창을 열어 오늘 노트나 태스크에 적습니다. ZK-Note 의 창을 닫아도 열립니다.
      </p>
      <div className="mt-[12px] flex min-h-[48px] items-center gap-[8px] rounded-xl border px-[12px] py-[6px]">
        <span className="mr-auto text-[14px]">단축키</span>
        {isAsking ? (
          <KeysField capture={capture} onPress={(next) => void choose(next)} onCancel={() => setIsAsking(false)} />
        ) : (
          keys !== undefined && (
            <>
              {keys === null ? (
                <span className="text-[13px] text-muted">꺼짐</span>
              ) : (
                <kbd className={KEYS}>{globalKeysLabel(keys)}</kbd>
              )}
              <button
                type="button"
                onClick={() => {
                  setProblem(null);
                  setIsAsking(true);
                }}
                className={BUTTON}
              >
                {keys === null ? "정하기" : "바꾸기"}
              </button>
              {keys !== null && (
                <button type="button" onClick={() => void choose(null)} className={BUTTON}>
                  끄기
                </button>
              )}
            </>
          )
        )}
      </div>
      {problem ? (
        <p role="alert" className="mt-[8px] text-[13px] text-danger">
          {problem}
        </p>
      ) : null}
      <p className="mt-[8px] text-[13px] text-muted">
        다른 앱의 단축키와 겹치는 것은 macOS 가 다 알려 주지 않습니다. 바꾼 뒤 다른 앱에서 한 번 눌러 보세요.
      </p>
    </section>
  );
}

function KeysField({
  capture,
  onPress,
  onCancel,
}: {
  capture: QuickCapture;
  onPress: (keys: string) => void;
  onCancel: () => void;
}): ReactElement {
  const field = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    field.current?.focus();
    const failed = (error: unknown) => console.error("단축키를 멈추거나 다시 듣지 못했습니다:", error);
    void capture.pauseShortcut().catch(failed);
    return () => void capture.resumeShortcut().catch(failed);
  }, [capture]);
  const onKeyDown = (event: KeyboardEvent) => {
    const keys = pressedKeys(event.nativeEvent);
    if (keys === null || keys === "Tab" || keys === "Shift-Tab") {
      return;
    }
    event.preventDefault();
    if (isPressed(event.nativeEvent, "close")) {
      onCancel();
    } else {
      onPress(keys);
    }
  };
  return (
    <button
      ref={field}
      type="button"
      onKeyDown={onKeyDown}
      onBlur={onCancel}
      onClick={onCancel}
      className={`${BUTTON} border-accent`}
    >
      새 단축키를 누르세요
    </button>
  );
}
