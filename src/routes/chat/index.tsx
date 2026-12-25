import { createFileRoute } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { ToChatPanel } from "~/components/chat/ToChatPanel.tsx";

export const Route = createFileRoute("/chat/")({
  component: (): ReactElement => <ToChatPanel chatId={null} />,
});
