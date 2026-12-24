import type { ReactElement } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { ChatPage } from "~/components/chat/ChatPage";

export const Route = createFileRoute("/chat/$chatId")({
  component: ChatScreen,
});

function ChatScreen(): ReactElement {
  const { chatId } = Route.useParams();
  return (
    <main className="mx-auto flex min-h-full max-w-[calc(var(--editor-measure)+96px)] flex-col px-[48px] pt-[32px] mobile:px-[20px] mobile:pt-[16px]">
      <ChatPage key={chatId} chatId={chatId} />
    </main>
  );
}
