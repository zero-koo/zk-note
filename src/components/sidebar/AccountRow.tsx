/**
 * Who is signed in, and the way out: the bottom line of the sidebar
 * (issue #43; it was the SessionBar above the content until then).
 *
 * Mounted inside `<AuthGate>`, so its `currentUser` subscription only ever
 * opens for a signed-in 사용자.
 */
import type { ReactElement } from "react";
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
import { useSignOut } from "~/lib/sign-out";

export function AccountRow(): ReactElement {
  const currentUser = useQuery(api.auth.currentUser);
  const drafts = useDrafts();
  const signOut = useSignOut(() => drafts.idle());
  const navigate = useNavigate();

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
          <DropdownMenuItem onClick={() => void signOut()}>
            <Icon name="logout" className="text-muted" />
            로그아웃
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
