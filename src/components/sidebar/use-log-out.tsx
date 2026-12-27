import { useConvex } from "convex/react";
import { type ReactElement, useState } from "react";
import { useDrafts } from "~/components/drafts/drafts-context.ts";
import { isAnyTabAttaching } from "~/lib/attaching.ts";
import { keptCaptures } from "~/lib/kept-captures.ts";
import { known } from "~/lib/known.ts";
import { usePlatform } from "~/lib/platform/index.tsx";
import type { Capture, WaitingCaptures } from "~/lib/platform/types.ts";
import { hasUnsentEdits, untilSent } from "~/lib/session-client.ts";
import { useSignOut } from "~/lib/sign-out.ts";
import { LogoutDialog, type Unsent } from "./LogoutDialog.tsx";

interface Asked extends Unsent {
  captures: { capture: Capture; from: WaitingCaptures }[];
}

/** Logging out, which first asks about edits not sent and text not put into its 노트 yet, in `dialog`. */
export function useLogOut(): { logOut: () => Promise<void>; dialog: ReactElement } {
  const drafts = useDrafts();
  const platform = usePlatform();
  const signOut = useSignOut(() => drafts.outbox.idle());
  const convex = useConvex();
  const [asking, setAsking] = useState<Asked | null>(null);

  // Convex holds what does not go through the outbox: a new 태스크, a comment.
  const hasEdits = async () =>
    drafts.outbox.hasUnsent() || hasUnsentEdits(convex) || (await isAnyTabAttaching(drafts.userId));
  const isConnected = () => convex.connectionState().isWebSocketConnected;

  const capturesFrom = async (from: WaitingCaptures): Promise<Asked["captures"]> => {
    try {
      return (await from.all(drafts.userId)).map((capture) => ({ capture, from }));
    } catch (error) {
      // What cannot be shown is not discarded: it stays on this device.
      console.error("넣지 못한 글을 읽지 못했습니다:", error);
      return [];
    }
  };

  const logOut = async () => {
    await untilSent(convex, hasEdits);
    drafts.captureHold.hold();
    // The edits last: a capture put in just before is one.
    const sources = platform.capture ? [platform.capture, keptCaptures] : [keptCaptures];
    const captures = (await Promise.all(sources.map(capturesFrom))).flat();
    const unsent = { captures, hasEdits: await hasEdits() };
    if (unsent.hasEdits || captures.length > 0) {
      setAsking(unsent);
    } else {
      await signOut();
    }
  };

  const close = () => {
    setAsking(null);
    drafts.captureHold.release();
  };

  const discardAndSignOut = async () => {
    const asked = known(asking, "what the 사용자 was asked about");
    // Before the edits, which are no longer saved once they are discarded.
    for (const { capture, from } of asked.captures) {
      await from.remove(drafts.userId, capture.id);
    }
    // Another tab may have edits this one does not know of, which the 사용자 was then not told about.
    if (asked.hasEdits) {
      await drafts.discard();
    }
    await signOut({ tellServer: isConnected() });
  };

  return {
    logOut,
    dialog: <LogoutDialog unsent={asking} onClose={close} onKeep={() => void signOut()} onDiscard={discardAndSignOut} />,
  };
}
