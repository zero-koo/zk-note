/**
 * Who is signed in, and the way out: the bottom line of the sidebar
 * (issue #43; it was the SessionBar above the content until then).
 *
 * Mounted inside `<AuthGate>`, so its `currentUser` subscription only ever
 * opens for a signed-in 사용자.
 */
import { useState, type ReactElement } from "react";
import { useConvex } from "convex/react";
import { useNavigate } from "@tanstack/react-router";
import { api } from "../../../convex/_generated/api";
import { Icon } from "~/components/layout/icons";
import { ICON_BUTTON_SM } from "~/components/layout/ui";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { useDrafts } from "~/components/drafts/DraftsProvider";
import { useQuery } from "~/lib/query-cache";
import { hasUnsentEdits } from "~/lib/session-client";
import { useSignOut } from "~/lib/sign-out";
import { LogoutDialog } from "./LogoutDialog";

/** How long a logout waits for edits still on their way before asking about them. */
const SEND_WAIT_MS = 3_000;

export function AccountRow(): ReactElement {
  const currentUser = useQuery(api.auth.currentUser);
  const drafts = useDrafts();
  const signOut = useSignOut(() => drafts.outbox.idle());
  const navigate = useNavigate();
  const convex = useConvex();
  const [asking, setAsking] = useState(false);

  // Convex holds what does not go through the outbox: a new 태스크, a comment.
  const hasUnsent = () => drafts.outbox.hasUnsent() || hasUnsentEdits(convex);
  const isConnected = () => convex.connectionState().isWebSocketConnected;

  const askOrSignOut = async () => {
    const giveUpAt = Date.now() + SEND_WAIT_MS;
    while (hasUnsent() && isConnected() && Date.now() < giveUpAt) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    if (hasUnsent()) setAsking(true);
    else await signOut();
  };

  const discardAndSignOut = async () => {
    await drafts.discard();
    await signOut({ tellServer: isConnected() });
  };

  const name = currentUser?.name ?? currentUser?.email ?? "";

  return (
    <div
      data-testid="account-row"
      className="flex items-center gap-[8px] border-t py-[10px] pr-[10px] pl-[16px] text-[13px] text-muted"
    >
      <span
        aria-hidden="true"
        className="grid size-[22px] shrink-0 place-items-center rounded-full bg-accent text-[11px] font-bold text-on-accent"
      >
        {name.slice(0, 1).toUpperCase()}
      </span>
      <span className="min-w-0 flex-1 truncate">{name}</span>
      <DropdownMenu>
        <DropdownMenuTrigger aria-label="계정 메뉴" title="계정 메뉴" className={ICON_BUTTON_SM}>
          <Icon name="more" size={14} />
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="end" aria-label="계정">
          <DropdownMenuItem onClick={() => void navigate({ to: "/settings" })}>
            <Icon name="sliders" className="text-muted" />
            설정
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => void askOrSignOut()}>
            <Icon name="logout" className="text-muted" />
            로그아웃
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <LogoutDialog
        open={asking}
        onClose={() => setAsking(false)}
        onKeep={() => void signOut()}
        onDiscard={discardAndSignOut}
      />
    </div>
  );
}
