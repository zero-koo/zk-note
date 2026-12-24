/** The 대화 with the 봇 (ADR-0027, DESIGN.md 「대화」): a new one starts above the past ones. */
import type { ReactElement } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { api } from "../../../convex/_generated/api";
import type { Doc } from "../../../convex/_generated/dataModel";
import { EditLock } from "~/lib/connection";
import { useQueryResult } from "~/lib/query-cache";
import { Icon } from "../layout/icons";
import { Loading, RowsShape } from "../layout/loading";
import { FOCUS_RING, ROW_MENU_TRIGGER } from "../layout/ui";
import { absoluteTime, relativeTime } from "../tasks/timeline";
import { Composer } from "./Composer";
import { DeleteChat } from "./DeleteChat";

export function ChatList(): ReactElement {
  const { value: chats, isFromDevice } = useQueryResult(api.chats.list, {});
  const navigate = useNavigate();
  const now = Date.now();

  return (
    <EditLock on={isFromDevice}>
      <header className="mb-[24px]">
        <h1 className="text-[32px] leading-[1.25] font-bold tracking-[-0.025em] mobile:text-[26px]">대화</h1>
        <p className="mt-[6px] text-[13px] text-muted">내 컴퓨터에서 도는 봇에게 말을 걸고 답을 받습니다.</p>
      </header>
      {chats === undefined ? (
        <Loading>
          <div className="mb-[28px] h-[46px] rounded-lg border" />
          <RowsShape />
        </Loading>
      ) : chats === null ? (
        <p className="text-[14px] text-muted">이 계정은 대화를 쓸 수 없습니다.</p>
      ) : (
        <>
          <Composer onSent={(chatId) => void navigate({ to: "/chat/$chatId", params: { chatId } })} />
          {chats.length === 0 ? (
            <p className="mt-[28px] text-[14px] text-muted">아직 대화가 없습니다.</p>
          ) : (
            <ul aria-label="지난 대화" className="mt-[28px] overflow-hidden rounded-xl border">
              {chats.map((chat) => (
                <ChatRow key={chat._id} chat={chat} now={now} />
              ))}
            </ul>
          )}
        </>
      )}
    </EditLock>
  );
}

function ChatRow({ chat, now }: { chat: Doc<"chats">; now: number }): ReactElement {
  return (
    <li className="group flex min-h-[40px] pointer-coarse:min-h-[44px] items-center gap-[12px] border-t px-[12px] first:border-t-0 hover:bg-hover/40">
      <Link
        to="/chat/$chatId"
        params={{ chatId: chat._id }}
        className={`flex min-w-0 flex-1 pointer-coarse:self-stretch items-center gap-[8px] rounded-sm text-[14px] hover:underline ${FOCUS_RING}`}
      >
        <Icon name="messageCircle" size={14} className="text-subtle" />
        <span className="truncate">{chat.title}</span>
      </Link>
      <time
        dateTime={new Date(chat.updatedAt).toISOString()}
        title={absoluteTime(chat.updatedAt)}
        className="shrink-0 text-[12px] tabular-nums text-subtle"
      >
        {relativeTime(chat.updatedAt, now)}
      </time>
      <DeleteChat chat={chat} className={ROW_MENU_TRIGGER} />
    </li>
  );
}
