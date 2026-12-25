/** The 대화 with the 봇 (ADR-0027, DESIGN.md 「대화」): a new one starts above the past ones. */
import type { ReactElement } from "react";
import { EditLock } from "~/lib/connection.tsx";
import { useQueryResult } from "~/lib/query-cache.tsx";
import { api } from "../../../convex/_generated/api.js";
import type { Doc } from "../../../convex/_generated/dataModel.js";
import { Icon } from "../layout/icons.tsx";
import { Loading, RowsShape } from "../layout/loading.tsx";
import { FOCUS_RING, ROW_MENU_TRIGGER } from "../layout/ui.ts";
import { absoluteTime, relativeTime } from "../tasks/timeline.ts";
import { ChatHeader } from "./ChatHeader.tsx";
import { Composer } from "./Composer.tsx";
import { isUnread, useChatPanel } from "./chat-panel.tsx";
import { DeleteChat } from "./DeleteChat.tsx";

export function ChatList(): ReactElement {
  const { value: chats, isFromDevice } = useQueryResult(api.chats.list, {});
  const now = Date.now();

  return (
    <EditLock on={isFromDevice}>
      <ChatHeader>
        <h2 className="flex-1 font-semibold">대화</h2>
      </ChatHeader>
      <div className="min-h-0 flex-1 overflow-y-auto p-[16px]">
        {chats === undefined || chats === null ? (
          <Loading>
            <div className="mb-[20px] h-[46px] rounded-lg border" />
            <RowsShape />
          </Loading>
        ) : (
          <>
            <Composer />
            {chats.length === 0 ? (
              <p className="mt-[20px] text-[14px] text-muted">
                아직 대화가 없습니다. 내 컴퓨터에서 도는 봇에게 말을 걸어 보세요.
              </p>
            ) : (
              <ul aria-label="지난 대화" className="mt-[20px] overflow-hidden rounded-xl border">
                {chats.map((chat) => (
                  <ChatRow key={chat._id} chat={chat} now={now} />
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </EditLock>
  );
}

function ChatRow({ chat, now }: { chat: Doc<"chats">; now: number }): ReactElement {
  const { goTo } = useChatPanel();
  const isNew = isUnread(chat);
  return (
    <li className="group flex min-h-[40px] pointer-coarse:min-h-[44px] items-center gap-[12px] border-t px-[12px] first:border-t-0 hover:bg-hover/40">
      <button
        type="button"
        onClick={() => goTo(chat._id)}
        className={`flex min-w-0 flex-1 pointer-coarse:self-stretch items-center gap-[8px] rounded-sm text-left text-[14px] hover:underline ${isNew ? "font-semibold" : ""} ${FOCUS_RING}`}
      >
        <Icon name="messageCircle" size={14} className="shrink-0 text-subtle" />
        <span className="truncate">{chat.title}</span>
        {isNew && (
          <span className="size-[6px] shrink-0 rounded-full bg-accent">
            <span className="sr-only">새 답</span>
          </span>
        )}
      </button>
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
