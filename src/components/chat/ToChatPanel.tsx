import { Navigate } from "@tanstack/react-router";
import { type ReactElement, useEffect } from "react";
import { useChatPanel } from "./chat-panel.tsx";

/** An address the 대화 had when it was a screen: opens it beside today's 데일리 노트, for who may have one. */
export function ToChatPanel({ chatId }: { chatId: string | null }): ReactElement | null {
  const { mayChat, open, goTo } = useChatPanel();
  // biome-ignore lint/correctness/useExhaustiveDependencies(open): Only as the address opens, not as the 대화 change.
  useEffect(() => {
    if (mayChat !== true) {
      return;
    }
    open(chatId ?? undefined);
    if (chatId === null) {
      goTo(null);
    }
  }, [mayChat, chatId, goTo]);
  return mayChat === undefined ? null : <Navigate to="/daily" replace={true} />;
}
