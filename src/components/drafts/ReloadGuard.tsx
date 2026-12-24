import { useEffect } from "react";
import { useConvex } from "convex/react";
import { guardReload } from "~/lib/reload";
import { hasUnsentEdits } from "~/lib/session-client";
import { useDrafts } from "./DraftsProvider";

/** How long a reload waits for edits on their way to the server. */
const SEND_WAIT_MS = 3_000;

/** Before the app reloads into a new version, puts drafts on disk and waits for edits that only memory holds. */
export function ReloadGuard(): null {
  const drafts = useDrafts();
  const convex = useConvex();
  useEffect(
    () =>
      guardReload(async () => {
        drafts.notes.flush();
        await drafts.idle();
        const giveUpAt = Date.now() + SEND_WAIT_MS;
        while (hasUnsentEdits(convex) && convex.connectionState().isWebSocketConnected && Date.now() < giveUpAt) {
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        await drafts.idle();
        return !hasUnsentEdits(convex) && !drafts.notes.isAtRisk();
      }),
    [drafts, convex],
  );
  return null;
}
