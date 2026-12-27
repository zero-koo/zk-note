/**
 * 적기. The addresses here and in docs/quick-writing.md are opened from outside the app, by the shortcuts of the
 * installed app and by the Android app, and must stay (ADR-0056). Text never comes in the address.
 */

import { createFileRoute } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { WriteScreen } from "~/components/capture/WriteScreen.tsx";
import { readStored, writeStored } from "~/components/layout/use-stored-open.ts";
import type { CaptureTarget } from "~/lib/platform/types.ts";

const TARGET_KEY = "zk-note.write.to";
const targetIn = (value: unknown): CaptureTarget | undefined => (value === "daily" || value === "task" ? value : undefined);

export const Route = createFileRoute("/write")({
  validateSearch: ({ to }: Record<string, unknown>): { to?: CaptureTarget } => ({ to: targetIn(to) }),
  component: WritePage,
});

function WritePage(): ReactElement {
  const { to } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <WriteScreen
      to={to ?? targetIn(readStored(TARGET_KEY)) ?? "daily"}
      onChooseTarget={(chosen) => {
        writeStored(TARGET_KEY, chosen);
        void navigate({ search: { to: chosen }, replace: true });
      }}
    />
  );
}
