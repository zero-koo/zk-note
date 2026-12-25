/** Where the 소유자 writes to the 봇 (DESIGN.md 「대화」). What was typed stays until the server has it, wherever the 사용자 goes. */

import { type KeyboardEvent, type ReactElement, useEffect, useRef } from "react";
import { useConnection } from "~/lib/connection.tsx";
import { isPressed } from "~/lib/shortcuts.ts";
import type { Id } from "../../../convex/_generated/dataModel.js";
import { CHAT_TEXT_MAX } from "../../../convex/limits.ts";
import { Icon } from "../layout/icons.tsx";
import { FOCUS_RING } from "../layout/ui.ts";
import { useMediaQuery } from "../layout/use-media-query.ts";
import { useChatPanel, useUnsentTexts } from "./chat-panel.tsx";
import { useChatLock } from "./use-chat-lock.ts";

/** @param chatId  Absent to open a new 대화. */
export function Composer({ chatId }: { chatId?: Id<"chats"> }): ReactElement {
  const { takesFocus } = useChatPanel();
  const { unsentTo, write, send } = useUnsentTexts();
  const { text, state } = unsentTo(chatId);
  const lock = useChatLock();
  const isLocked = lock.disabled === true;
  const { isOffline } = useConnection();
  // A touch keyboard has no Shift+Enter, so there Enter breaks the line.
  const enterSends = !useMediaQuery("(pointer: coarse)");
  const isSending = state === "sending";
  const isBlocked = text.trim() === "" || isSending || isLocked;
  const field = useRef<HTMLTextAreaElement>(null);
  // A 대화 from this device is locked until the server answers, and a locked field takes no focus.
  useEffect(() => {
    if (!isLocked && takesFocus()) {
      field.current?.focus();
    }
  }, [takesFocus, isLocked]);

  const submit = () => {
    if (!isBlocked) {
      void send(chatId);
    }
  };
  const onKeyDown = (e: KeyboardEvent) => {
    // Safari ends the composition before the Enter that ended it, which it marks 229.
    if (!isPressed(e, "sendChat") || e.nativeEvent.isComposing || e.keyCode === 229 || !enterSends) {
      return;
    }
    e.preventDefault();
    submit();
  };

  return (
    <form
      aria-label="말 보내기"
      title={lock.title}
      data-locked={lock["data-locked"]}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <div className="flex items-end gap-[8px] rounded-lg border bg-canvas p-[8px] pointer-coarse:py-0 focus-within:border-accent">
        <textarea
          ref={field}
          aria-label="봇에게 할 말"
          placeholder="봇에게 할 말"
          rows={1}
          maxLength={CHAT_TEXT_MAX}
          value={text}
          disabled={lock.disabled}
          readOnly={isSending}
          onChange={(e) => write(chatId, e.target.value)}
          onKeyDown={onKeyDown}
          className="block field-sizing-content max-h-[200px] min-h-[28px] min-w-0 flex-1 resize-none bg-transparent px-[4px] py-[3px] pointer-coarse:min-h-[44px] pointer-coarse:py-[11px] text-[14px] outline-hidden placeholder:text-subtle"
        />
        <button
          type="submit"
          aria-label="보내기"
          title="보내기"
          disabled={isBlocked}
          className={`touch-target inline-flex size-[28px] pointer-coarse:mb-[8px] shrink-0 items-center justify-center rounded-md border border-border-strong hover:bg-hover not-data-locked:disabled:opacity-50 ${FOCUS_RING}`}
        >
          <Icon name="arrowUp" />
        </button>
      </div>
      {isSending && isOffline ? (
        <p role="status" className="mt-[8px] text-[13px] text-muted">
          보내는 중에 연결이 끊겼습니다. 연결되면 나갑니다.
        </p>
      ) : null}
      {state === "failed" && (
        <p role="alert" className="mt-[8px] text-[13px] text-danger">
          보내지 못했습니다. 다시 해 보세요.
        </p>
      )}
    </form>
  );
}
