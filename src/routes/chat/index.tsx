import type { ReactElement } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { ToChatPanel } from "~/components/chat/ToChatPanel";

export const Route = createFileRoute("/chat/")({
  component: (): ReactElement => <ToChatPanel chatId={null} />,
});
