/** One 대화 (ADR-0027, DESIGN.md 「대화」): what was said, how the latest call stands, and the line to say more. */
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactElement, type RefObject } from "react";
import { useMutation } from "convex/react";
import { Link, useNavigate } from "@tanstack/react-router";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import type { ChatMessage } from "../../../convex/chats";
import type { CallFailure } from "../../../convex/chatStatus";
import { CHAT_MESSAGE_LIMIT } from "../../../convex/limits";
import { EditLock, useConnection } from "~/lib/connection";
import { useQueryResult } from "~/lib/query-cache";
import { Icon } from "../layout/icons";
import { Bar, Loading } from "../layout/loading";
import { BACK_LINK, BUTTON, ICON_BUTTON } from "../layout/ui";
import { absoluteTime, relativeTime } from "../tasks/timeline";
import { Composer } from "./Composer";
import { DeleteChat } from "./DeleteChat";
import { useChatLock } from "./use-chat-lock";

export function ChatPage({ chatId }: { chatId: string }): ReactElement {
  const { value: page, isFromDevice } = useQueryResult(api.chats.get, { chatId });
  const navigate = useNavigate();
  const end = useRef<HTMLDivElement>(null);
  useFollowEnd(end, page?.messages);

  return (
    <EditLock on={isFromDevice}>
      <div className="mb-[16px] flex items-center justify-between">
        <Link to="/chat" className={BACK_LINK}>
          <Icon name="chevronLeft" size={14} />
          대화
        </Link>
        {page && <DeleteChat chat={page.chat} className={ICON_BUTTON} onDeleted={() => void navigate({ to: "/chat" })} />}
      </div>
      {page === undefined ? (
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
            <CallState chatId={page.chat._id} messages={page.messages} isOld={isFromDevice} />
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
  unreachable: "봇을 부르지 못했습니다. 잠시 뒤에 다시 불러 보세요.",
  refused: "봇이 부름을 받지 않았습니다. Orca 의 자동화가 켜져 있는지, 주소와 서명 비밀이 맞는지 확인하세요.",
};

/** The 봇 mostly answers within a minute or two. Longer than this says something is off. */
const SILENT_MS = 3 * 60_000;

/** How it stands with the 소유자's latest 말, unless it is answered. */
function CallState({
  chatId,
  messages,
  isOld,
}: {
  chatId: Id<"chats">;
  messages: ChatMessage[];
  isOld: boolean;
}): ReactElement | null {
  const callAgain = useMutation(api.chats.callAgain);
  const lock = useChatLock();
  const { isOffline } = useConnection();
  const asked = messages.filter((message) => message.from === "owner").at(-1);
  const draft = messages.filter((message) => message.from === "bot").find(({ status }) => status === "waiting");
  const calledAt = asked?.calledAt ?? 0;
  const heardAt = Math.max(calledAt, draft?.updatedAt ?? 0);
  // Progress from before the latest call is what a run that stopped left behind.
  const isWriting = draft !== undefined && draft.updatedAt >= calledAt;
  const isSilent = useHasPassed(heardAt + SILENT_MS) && !isOld;
  if (asked === undefined || asked.status === "done") return null;

  const state = isOffline
    ? "연결되면 답이 왔는지 확인합니다."
    : isSilent
      ? "3분 넘게 소식이 없습니다. 맥이 꺼져 있을 수 있습니다."
      : isWriting
        ? "쓰는 중…"
        : "답을 기다리는 중…";
  return (
    <div role="status" className="mt-[20px] flex flex-wrap items-center gap-x-[12px] gap-y-[8px] text-[13px]">
      {asked.status === "failed" ? (
        <span className="text-danger">{FAILURE_TEXT[asked.failure ?? "unreachable"]}</span>
      ) : (
        <span className="text-muted">{state}</span>
      )}
      {(asked.status === "failed" || (isSilent && !isOffline)) && (
        <button type="button" onClick={() => void callAgain({ chatId }).catch(() => {})} {...lock} className={BUTTON}>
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
