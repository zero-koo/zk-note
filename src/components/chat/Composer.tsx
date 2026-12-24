/** Where the 소유자 writes to the 봇 (DESIGN.md 「대화」). What was typed stays until the server has it. */
import { useState, type KeyboardEvent, type ReactElement } from "react";
import { useMutation } from "convex/react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { CHAT_TEXT_MAX } from "../../../convex/limits";
import { useConnection } from "~/lib/connection";
import { LOST_ON_RELOAD } from "~/lib/reload";
import { Icon } from "../layout/icons";
import { FOCUS_RING } from "../layout/ui";
import { useMediaQuery } from "../layout/use-media-query";
import { useChatLock } from "./use-chat-lock";

export function Composer({
  chatId,
  onSent,
}: {
  /** Absent to open a new 대화. */
  chatId?: Id<"chats">;
  onSent?: (chatId: Id<"chats">) => void;
}): ReactElement {
  const send = useMutation(api.chats.send);
  const lock = useChatLock();
  const { isOffline } = useConnection();
  // A touch keyboard has no Shift+Enter, so there Enter breaks the line.
  const enterSends = !useMediaQuery("(pointer: coarse)");
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const isBlocked = text.trim() === "" || sending || lock.disabled === true;

  const submit = async () => {
    if (isBlocked) return;
    setSending(true);
    setFailed(false);
    try {
      const sentTo = await send({ chatId, text });
      setText("");
      onSent?.(sentTo);
    } catch {
      setFailed(true);
    } finally {
      setSending(false);
    }
  };
  const onKeyDown = (e: KeyboardEvent) => {
    // Safari ends the composition before the Enter that ended it, which it marks 229.
    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229 || !enterSends) return;
    e.preventDefault();
    void submit();
  };

  return (
    <form
      aria-label="말 보내기"
      title={lock.title}
      data-locked={lock["data-locked"]}
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="flex items-end gap-[8px] rounded-lg border bg-canvas p-[8px] pointer-coarse:py-0 focus-within:border-accent">
        <textarea
          aria-label="봇에게 할 말"
          placeholder="봇에게 할 말"
          rows={1}
          maxLength={CHAT_TEXT_MAX}
          value={text}
          disabled={lock.disabled}
          readOnly={sending}
          {...LOST_ON_RELOAD}
          onChange={(e) => setText(e.target.value)}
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
      {sending && isOffline && (
        <p role="status" className="mt-[8px] text-[13px] text-muted">
          보내는 중에 연결이 끊겼습니다. 연결되면 나갑니다.
        </p>
      )}
      {failed && (
        <p role="alert" className="mt-[8px] text-[13px] text-danger">
          보내지 못했습니다. 다시 해 보세요.
        </p>
      )}
    </form>
  );
}
