/** One 대화 (ADR-0027, DESIGN.md 「대화」): what was said, how the latest call stands, and the line to say more. */

import { useMutation } from "convex/react";
import { Fragment, type ReactElement, type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { EditLock, useConnection } from "~/lib/connection.tsx";
import { known } from "~/lib/known.ts";
import { noop } from "~/lib/noop.ts";
import { useQueryResult } from "~/lib/query-cache.tsx";
import { api } from "../../../convex/_generated/api.js";
import type { Doc } from "../../../convex/_generated/dataModel.js";
import { BOT_SILENT_MS, type BotActivity, type CallFailure } from "../../../convex/chatStatus.ts";
import type { ChatMessage } from "../../../convex/chats.ts";
import { CHAT_MESSAGE_LIMIT } from "../../../convex/limits.ts";
import { Icon } from "../layout/icons.tsx";
import { Bar, Loading, Spinner } from "../layout/loading.tsx";
import { BUTTON, ICON_BUTTON } from "../layout/ui.ts";
import { absoluteTime, relativeTime } from "../tasks/timeline.ts";
import { AsWritten } from "./AsWritten.tsx";
import { BotWords } from "./BotWords.tsx";
import { ChatHeader } from "./ChatHeader.tsx";
import { Composer } from "./Composer.tsx";
import { isUnread, useChatPanel } from "./chat-panel.tsx";
import { DeleteChat } from "./DeleteChat.tsx";
import { useChatLock } from "./use-chat-lock.ts";

export function ChatPage({ chatId }: { chatId: string }): ReactElement {
  const { value: page, isFromDevice } = useQueryResult(api.chats.get, { chatId });
  const { goTo } = useChatPanel();
  const scroller = useRef<HTMLDivElement>(null);
  useFollowEnd(scroller, page?.messages);
  useMarkRead(isFromDevice ? undefined : page?.chat);

  let said: ReactElement;
  if (page === undefined) {
    said = (
      <Loading>
        <div className="flex flex-col gap-[20px]">
          {["w-[44%]", "w-[60%]"].map((width) => (
            <Fragment key={width}>
              <div className={`ml-auto h-[42px] rounded-lg border bg-sidebar ${width}`} />
              <div className="flex flex-col gap-[14px]">
                <Bar className="w-[96px]" />
                <Bar className="w-[92%]" />
                <Bar className="w-[68%]" />
              </div>
            </Fragment>
          ))}
        </div>
      </Loading>
    );
  } else if (page === null) {
    said = <p className="text-[14px] text-muted">이 대화를 찾을 수 없습니다.</p>;
  } else {
    said = (
      <>
        {page.hasEarlier ? (
          <p className="mb-[20px] text-center text-[12px] text-subtle">최근 말 {CHAT_MESSAGE_LIMIT}개만 보입니다.</p>
        ) : null}
        <ol aria-label="주고받은 말" className="flex flex-col gap-[20px]">
          {page.messages.map((message) => (
            <Message key={message._id} message={message} />
          ))}
        </ol>
        <CallState chat={page.chat} messages={page.messages} isOld={isFromDevice} />
      </>
    );
  }

  return (
    <EditLock on={isFromDevice}>
      <ChatHeader>
        <button
          type="button"
          aria-label="지난 대화"
          title="지난 대화"
          onClick={() => goTo(null)}
          className={`-ml-[8px] ${ICON_BUTTON}`}
        >
          <Icon name="chevronLeft" />
        </button>
        <h2 className="min-w-0 flex-1 truncate font-semibold">{page?.chat.title}</h2>
        {page ? <DeleteChat chat={page.chat} className={ICON_BUTTON} /> : null}
      </ChatHeader>
      <div
        ref={scroller}
        data-scroll-restoration-id={UNRESTORED}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
      >
        <div className="p-[16px]">{said}</div>
      </div>
      {page ? (
        <div className="shrink-0 px-[16px] pb-[16px]">
          <Composer chatId={page.chat._id} />
        </div>
      ) : null}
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
  if (message.from === "owner") {
    return (
      <li aria-label="나" className="ml-auto flex max-w-[85%] flex-col items-end gap-[4px]">
        <div className="max-w-full rounded-lg border bg-sidebar px-[14px] py-[8px]">
          <AsWritten text={message.text} />
        </div>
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
      <BotWords text={message.text} />
    </li>
  );
}

const FAILURE_TEXT: Record<CallFailure, string> = {
  not_connected: "봇이 연결되지 않았습니다.",
  unreachable: "봇을 부르지 못했습니다. 잠시 뒤에 다시 불러 보세요.",
  refused: "봇이 부름을 받지 않았습니다. Orca 의 자동화가 켜져 있는지, 주소와 서명 비밀이 맞는지 확인하세요.",
};

const ACTIVITY_TEXT: Record<BotActivity, string> = {
  thinking: "생각하는 중…",
  finding_notes: "노트를 찾는 중…",
  reading_note: "노트를 읽는 중…",
  writing_note: "노트를 쓰는 중…",
  finding_tasks: "태스크를 찾는 중…",
  reading_task: "태스크를 읽는 중…",
  writing_task: "태스크를 고치는 중…",
};

/** How it stands with the 소유자's latest 말, unless it is answered. */
function CallState({
  chat,
  messages,
  isOld,
}: {
  chat: Doc<"chats">;
  messages: ChatMessage[];
  isOld: boolean;
}): ReactElement | null {
  const callAgain = useMutation(api.chats.callAgain);
  const lock = useChatLock();
  const { isOffline } = useConnection();
  const asked = messages.filter((message) => message.from === "owner").at(-1);
  const draft = messages.filter((message) => message.from === "bot").find(({ status }) => status === "waiting");
  const calledAt = asked?.calledAt ?? 0;
  const wroteAt = draft?.updatedAt ?? 0;
  const { activity } = chat;
  const heardAt = Math.max(calledAt, wroteAt, activity?.at ?? 0);
  const isSilent = useHasPassed(heardAt + BOT_SILENT_MS) && !isOld;
  if (asked === undefined || asked.status === "done") {
    return null;
  }

  const state = () => {
    if (isOffline) {
      return "연결되면 답이 왔는지 확인합니다.";
    }
    if (isSilent) {
      return "3분 넘게 소식이 없습니다. 맥이 꺼져 있을 수 있습니다.";
    }
    // A sign of it from before the latest call is what a run that stopped left behind.
    if (activity !== undefined && activity.at > Math.max(calledAt, wroteAt)) {
      return ACTIVITY_TEXT[activity.kind];
    }
    return draft !== undefined && wroteAt >= calledAt ? "쓰는 중…" : "답을 기다리는 중…";
  };
  return (
    <div role="status" className="mt-[20px] flex flex-wrap items-center gap-x-[12px] gap-y-[8px] text-[13px]">
      {asked.status === "failed" ? (
        <span className="text-danger">{FAILURE_TEXT[asked.failure ?? "unreachable"]}</span>
      ) : (
        <span className="flex items-center gap-[8px] text-muted">
          {!(isOffline || isSilent) && <Spinner size={14} />}
          {state()}
        </span>
      )}
      {(asked.status === "failed" || (isSilent && !isOffline)) && (
        <button type="button" onClick={() => void callAgain({ chatId: chat._id }).catch(noop)} {...lock} className={BUTTON}>
          다시 부르기
        </button>
      )}
    </div>
  );
}

/** Whether `at` is behind us, turning true when it comes. */
function useHasPassed(at: number): boolean {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, at - Date.now()));
    return () => clearTimeout(timer);
  }, [at]);
  return now >= at;
}

const NEAR_END = 80;

/**
 * The router puts back where every scroller stood when a screen was left, and
 * the 대화 is not part of any screen. It finds them by this id, and passes over
 * one that makes no selector.
 */
const UNRESTORED = '"';

/** Opens on the latest 말 and stays with it as more come, unless the reader has scrolled back. Sending goes back to it. */
function useFollowEnd(ref: RefObject<HTMLElement | null>, messages: ChatMessage[] | undefined): void {
  const isAtEnd = useRef(true);
  const lastShown = useRef<string>(undefined);
  useLayoutEffect(() => {
    const scroller = known(ref.current, "what the 대화 scrolls in");
    let last = scroller.scrollTop;
    const onScroll = () => {
      const top = scroller.scrollTop;
      if (scroller.scrollHeight - top - scroller.clientHeight < NEAR_END) {
        isAtEnd.current = true;
      }
      // Far from the end without having gone up, it is the page that grew before this was told.
      else if (top < last) {
        isAtEnd.current = false;
      }
      last = top;
    };
    scroller.addEventListener("scroll", onScroll, { passive: true });
    // It is narrowed, a keyboard takes part of it, a font comes late.
    const sizes = new ResizeObserver(() => isAtEnd.current && toEnd(scroller));
    sizes.observe(scroller);
    sizes.observe(known(scroller.firstElementChild, "what the 대화 is in"));
    return () => {
      scroller.removeEventListener("scroll", onScroll);
      sizes.disconnect();
    };
  }, [ref]);
  useLayoutEffect(() => {
    const last = messages?.at(-1);
    const isJustSent = last?.from === "owner" && last._id !== lastShown.current;
    lastShown.current = last?._id;
    if (isAtEnd.current || isJustSent) {
      toEnd(known(ref.current, "what the 대화 scrolls in"));
    }
  }, [ref, messages]);
}

const toEnd = (scroller: HTMLElement) => scroller.scrollTo({ top: scroller.scrollHeight });

/** An answer on a page the 사용자 is looking at has been seen. */
function useMarkRead(chat: Doc<"chats"> | undefined): void {
  const markRead = useMutation(api.chats.markRead);
  const chatId = chat?._id;
  const answeredAt = chat !== undefined && isUnread(chat) ? chat.answeredAt : undefined;
  useEffect(() => {
    if (chatId === undefined || answeredAt === undefined) {
      return;
    }
    const mark = () => {
      if (document.visibilityState === "visible") {
        void markRead({ chatId, answeredAt }).catch(noop);
      }
    };
    mark();
    document.addEventListener("visibilitychange", mark);
    return () => document.removeEventListener("visibilitychange", mark);
  }, [markRead, chatId, answeredAt]);
}
