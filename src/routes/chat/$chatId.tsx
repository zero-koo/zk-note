import type { ReactElement } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { ToChatPanel } from "~/components/chat/ToChatPanel";

export const Route = createFileRoute("/chat/$chatId")({
  component: ChatAddress,
});

function ChatAddress(): ReactElement {
  return <ToChatPanel chatId={Route.useParams().chatId} />;
}
