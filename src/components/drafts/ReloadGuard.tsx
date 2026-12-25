import { useConvex } from "convex/react";
import { useEffect } from "react";
import { isAttaching } from "~/lib/attaching.ts";
import { guardReload } from "~/lib/reload.ts";
import { hasUnsentEdits, untilSent } from "~/lib/session-client.ts";
import { useDrafts } from "./DraftsProvider.tsx";

/** Before the app reloads into a new version, puts drafts on disk and waits for edits that only memory holds. */
export function ReloadGuard(): null {
  const { outbox } = useDrafts();
  const convex = useConvex();
  useEffect(() => {
    const wouldLose = () => hasUnsentEdits(convex) || outbox.isAtRisk() || isAttaching();
    return guardReload(async () => {
      outbox.flush();
      await outbox.idle();
      await untilSent(convex, wouldLose);
      await outbox.idle();
      return !wouldLose();
    });
  }, [outbox, convex]);
  return null;
}
