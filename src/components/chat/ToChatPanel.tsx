import { useEffect, type ReactElement } from "react";
import { Navigate } from "@tanstack/react-router";
import { useChatPanel } from "./chat-panel";

/** An address the 대화 had when it was a screen: opens it beside today's 데일리 노트. */
export function ToChatPanel({ chatId }: { chatId: string | null }): ReactElement {
  const { open, goTo } = useChatPanel();
  // biome-ignore lint/correctness/useExhaustiveDependencies(open): Only as the address opens, not as the 대화 change.
  useEffect(() => {
    open(chatId ?? undefined);
    if (chatId === null) goTo(null);
  }, [chatId, goTo]);
  return <Navigate to="/daily" replace />;
}
