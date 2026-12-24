import { useEffect } from "react";
import { useConvex } from "convex/react";
import { guardReload } from "~/lib/reload";
import { hasUnsentEdits, untilSent } from "~/lib/session-client";
import { useDrafts } from "./DraftsProvider";

/** Before the app reloads into a new version, puts drafts on disk and waits for edits that only memory holds. */
export function ReloadGuard(): null {
  const { outbox } = useDrafts();
  const convex = useConvex();
  useEffect(
    () =>
      guardReload(async () => {
        outbox.flush();
        await outbox.idle();
        await untilSent(convex);
        await outbox.idle();
        return !hasUnsentEdits(convex) && !outbox.isAtRisk();
      }),
    [outbox, convex],
  );
  return null;
}
