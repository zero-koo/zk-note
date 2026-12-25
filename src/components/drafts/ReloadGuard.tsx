import { useConvex } from "convex/react";
import { useEffect } from "react";
import { guardReload } from "~/lib/reload.ts";
import { untilSent } from "~/lib/session-client.ts";
import { useDrafts } from "./drafts-context.ts";
import { wouldLose } from "./would-lose.ts";

/** Before the app reloads into a new version, puts drafts on disk and waits for edits that only memory holds. */
export function ReloadGuard(): null {
  const { outbox } = useDrafts();
  const convex = useConvex();
  useEffect(() => {
    const isUnsafe = () => wouldLose(convex, outbox);
    return guardReload(async () => {
      outbox.flush();
      await outbox.idle();
      await untilSent(convex, isUnsafe);
      await outbox.idle();
      return !isUnsafe();
    });
  }, [outbox, convex]);
  return null;
}
