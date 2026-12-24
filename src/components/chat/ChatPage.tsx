/** One 대화 (ADR-0027, DESIGN.md 「대화」): what was said, how the latest call stands, and the line to say more. */
import { useLayoutEffect, useRef, type ReactElement, type RefObject } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { api } from "../../../convex/_generated/api";
import type { ChatMessage } from "../../../convex/chats";
import type { CallFailure } from "../../../convex/chatStatus";
import { CHAT_MESSAGE_LIMIT } from "../../../convex/limits";
import { EditLock } from "~/lib/connection";
import { useQueryResult } from "~/lib/query-cache";
import { Icon } from "../layout/icons";
import { LoadingText } from "../layout/LoadingText";
import { FOCUS_RING, ICON_BUTTON } from "../layout/ui";
import { absoluteTime, relativeTime } from "../tasks/timeline";
import { Composer } from "./Composer";
import { DeleteChat } from "./DeleteChat";

export function ChatPage({ chatId }: { chatId: string }): ReactElement {
  const { value: page, isFromDevice } = useQueryResult(api.chats.get, { chatId });
  const navigate = useNavigate();
  const end = useRef<HTMLDivElement>(null);
  useFollowEnd(end, page?.messages);

  return (
    <EditLock on={isFromDevice}>
      <div className="mb-[16px] flex items-center justify-between">
        <Link
          to="/chat"
          className={`-ml-[6px] inline-flex h-[28px] items-center gap-[4px] rounded-md px-[6px] text-[13px] text-muted hover:bg-hover hover:text-foreground ${FOCUS_RING}`}
        >
          <Icon name="chevronLeft" size={14} />
          대화
        </Link>
        {page && (
          <DeleteChat
            chat={page.chat}
            className={ICON_BUTTON}
            onDeleted={() => void navigate({ to: "/chat" })}
          />
        )}
      </div>
      {page === undefined ? (
        <p className="text-muted"><LoadingText /></p>
      ) : page === null ? (
        <p className="text-[14px] text-muted">이 대화를 찾을 수 없습니다.</p>
      ) : (
        <>
          <div className="flex-1">
            {page.hasEarlier && (
              <p className="mb-[20px] text-center text-[12px] text-subtle">최근 말 {CHAT_MESSAGE_LIMIT}개만 보입니다.</p>
            )}
            <ol aria-label="주고받은 말" className="flex flex-col gap-[20px]">
              {page.messages.map((message) => (
                <Message key={message._id} message={message} />
              ))}
            </ol>
            <CallState messages={page.messages} />
          </div>
          <div className="sticky bottom-0 bg-canvas pt-[16px] pb-[24px] mobile:pb-[16px]">
            <Composer chatId={page.chat._id} />
          </div>
          <div ref={end} />
        </>
      )}
    </EditLock>
  );
}

function Message({ message }: { message: ChatMessage }): ReactElement {
  const time = (
    <time
      dateTime={new Date(message._creationTime).toISOString()}
      title={absoluteTime(message._creationTime)}
      className="text-[12px] text-subtle"
    >
      {relativeTime(message._creationTime, Date.now())}
    </time>
  );
  const text = <p className="text-[14px] leading-[1.7] break-words whitespace-pre-wrap">{message.text}</p>;
  if (message.from === "owner") {
    return (
      <li aria-label="나" className="ml-auto flex max-w-[85%] flex-col items-end gap-[4px]">
        <div className="max-w-full rounded-lg border bg-sidebar px-[14px] py-[8px]">{text}</div>
        {time}
      </li>
    );
  }
  return (
    <li aria-label={message.author}>
      <div className="mb-[4px] flex items-center gap-[8px] text-[13px]">
        <span className="font-semibold">{message.author}</span>
        {time}
      </div>
      {text}
    </li>
  );
}

const FAILURE_TEXT: Record<CallFailure, string> = {
  not_connected: "봇이 연결되지 않았습니다.",
};

/** How it stands with the 소유자's latest 말, unless it is answered. */
function CallState({ messages }: { messages: ChatMessage[] }): ReactElement | null {
  const asked = messages.filter((message) => message.from === "owner").at(-1);
  if (asked === undefined || asked.status === "done") return null;
  const isWriting = messages.some((message) => message.from === "bot" && message.status === "waiting");
  return (
    <div role="status" className="mt-[20px] text-[13px]">
      {asked.status === "failed" ? (
        <span className="text-danger">{FAILURE_TEXT[asked.failure ?? "not_connected"]}</span>
      ) : (
        <span className="text-muted">{isWriting ? "쓰는 중…" : "답을 기다리는 중…"}</span>
      )}
    </div>
  );
}

const NEAR_END = 80;

/** Opens on the latest 말 and stays with it as more come, unless the reader has scrolled back. Sending goes back to it. */
function useFollowEnd(end: RefObject<HTMLElement | null>, messages: ChatMessage[] | undefined): void {
  const isAtEnd = useRef(true);
  const lastShown = useRef<string>(undefined);
  const isShown = messages !== undefined;
  useLayoutEffect(() => {
    const scroller = isShown ? scrollerOf(end.current) : null;
    if (scroller === null) return;
    const onScroll = () => {
      isAtEnd.current = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < NEAR_END;
    };
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => scroller.removeEventListener("scroll", onScroll);
  }, [end, isShown]);
  useLayoutEffect(() => {
    const last = messages?.at(-1);
    const isJustSent = last?.from === "owner" && last._id !== lastShown.current;
    lastShown.current = last?._id;
    if (isAtEnd.current || isJustSent) end.current?.scrollIntoView({ block: "end" });
  }, [end, messages]);
}

function scrollerOf(element: HTMLElement | null): HTMLElement | null {
  for (let at = element?.parentElement ?? null; at !== null; at = at.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(at).overflowY)) return at;
  }
  return null;
}
