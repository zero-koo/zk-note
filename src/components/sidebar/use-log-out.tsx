import { useConvex } from "convex/react";
import { type ReactElement, useState } from "react";
import { useDrafts } from "~/components/drafts/drafts-context.ts";
import { isAnyTabAttaching } from "~/lib/attaching.ts";
import { keptCaptures } from "~/lib/kept-captures.ts";
import { usePlatform } from "~/lib/platform/index.tsx";
import type { Capture, WaitingCaptures } from "~/lib/platform/types.ts";
import { hasUnsentEdits, untilSent } from "~/lib/session-client.ts";
import { useSignOut } from "~/lib/sign-out.ts";
import { LogoutDialog } from "./LogoutDialog.tsx";

/** What logging out would leave behind on this device, as the 사용자 is asked about it. */
interface Unsent {
  hasEdits: boolean;
  captures: { capture: Capture; from: WaitingCaptures }[];
}

/** Logging out, which first asks about edits not sent and text not put into its 노트 yet, in `dialog`. */
export function useLogOut(): { logOut: () => Promise<void>; dialog: ReactElement } {
  const drafts = useDrafts();
  const platform = usePlatform();
  const signOut = useSignOut(() => drafts.outbox.idle());
  const convex = useConvex();
  const [asking, setAsking] = useState<Unsent | null>(null);

  // Convex holds what does not go through the outbox: a new 태스크, a comment.
  const hasEdits = async () =>
    drafts.outbox.hasUnsent() || hasUnsentEdits(convex) || (await isAnyTabAttaching(drafts.userId));
  const isConnected = () => convex.connectionState().isWebSocketConnected;

  const capturesFrom = async (from: WaitingCaptures): Promise<Unsent["captures"]> => {
    try {
      return (await from.all(drafts.userId)).map((capture) => ({ capture, from }));
    } catch (error) {
      // They stay on this device, as when they are kept.
      console.error("넣지 못한 글을 읽지 못했습니다:", error);
      return [];
    }
  };

  const logOut = async () => {
    await untilSent(convex, hasEdits);
    // The edits last: a capture put in meanwhile is one.
    const sources = platform.capture ? [platform.capture, keptCaptures] : [keptCaptures];
    const captures = (await Promise.all(sources.map(capturesFrom))).flat();
    const unsent = { captures, hasEdits: await hasEdits() };
    if (unsent.hasEdits || captures.length > 0) {
      setAsking(unsent);
    } else {
      await signOut();
    }
  };

  const discardAndSignOut = async ({ captures }: Unsent) => {
    // Only those shown: one written since stays. Before the edits, which stop being saved once they are discarded.
    for (const { capture, from } of captures) {
      await from.remove(drafts.userId, capture.id);
    }
    await drafts.discard();
    await signOut({ tellServer: isConnected() });
  };

  return {
    logOut,
    dialog: (
      <LogoutDialog
        unsent={asking && { hasEdits: asking.hasEdits, captures: asking.captures.map(({ capture }) => capture) }}
        onClose={() => setAsking(null)}
        onKeep={() => void signOut()}
        onDiscard={async () => {
          if (asking) {
            await discardAndSignOut(asking);
          }
        }}
      />
    ),
  };
}
