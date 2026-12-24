import { useState, type ReactElement } from "react";
import { useConvex } from "convex/react";
import { useDrafts } from "~/components/drafts/DraftsProvider";
import { isReloadHeld } from "~/lib/reload";
import { hasUnsentEdits, untilSent } from "~/lib/session-client";
import { useSignOut } from "~/lib/sign-out";
import { LogoutDialog } from "./LogoutDialog";

/** Logging out, which first asks about edits not sent yet, in `dialog`. */
export function useLogOut(): { logOut: () => Promise<void>; dialog: ReactElement } {
  const drafts = useDrafts();
  const signOut = useSignOut(() => drafts.outbox.idle());
  const convex = useConvex();
  const [asking, setAsking] = useState(false);

  // Convex holds what does not go through the outbox: a new 태스크, a comment.
  // An 첨부 this device could not keep is in neither until it is up.
  const hasUnsent = () => drafts.outbox.hasUnsent() || hasUnsentEdits(convex) || isReloadHeld();
  const isConnected = () => convex.connectionState().isWebSocketConnected;

  const logOut = async () => {
    await untilSent(convex, hasUnsent);
    if (hasUnsent()) setAsking(true);
    else await signOut();
  };

  const discardAndSignOut = async () => {
    await drafts.discard();
    await signOut({ tellServer: isConnected() });
  };

  return {
    logOut,
    dialog: (
      <LogoutDialog
        open={asking}
        onClose={() => setAsking(false)}
        onKeep={() => void signOut()}
        onDiscard={discardAndSignOut}
      />
    ),
  };
}
