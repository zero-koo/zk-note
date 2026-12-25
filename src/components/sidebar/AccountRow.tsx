/**
 * Who is signed in, and the way out: the bottom line of the sidebar
 * (issue #43; it was the SessionBar above the content until then).
 *
 * Mounted inside `<AuthGate>`, so its `currentUser` subscription only ever
 * opens for a signed-in 사용자.
 */

import { useNavigate } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { Icon } from "~/components/layout/icons.tsx";
import { ICON_BUTTON_SM } from "~/components/layout/ui.ts";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "~/components/ui/dropdown-menu.tsx";
import { useQuery } from "~/lib/query-cache.tsx";
import { api } from "../../../convex/_generated/api.js";
import { useLogOut } from "./use-log-out.tsx";

export function AccountRow(): ReactElement {
  const name = useAccountName();
  const navigate = useNavigate();
  const { logOut, dialog } = useLogOut();

  return (
    <div
      data-testid="account-row"
      className="flex items-center gap-[8px] border-t py-[10px] pr-[10px] pl-[16px] text-[13px] text-muted"
    >
      <Avatar name={name} />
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
          <DropdownMenuItem onClick={() => void logOut()}>
            <Icon name="logout" className="text-muted" />
            로그아웃
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {dialog}
    </div>
  );
}

/** What to call the 사용자, empty until it is known. */
export function useAccountName(): string {
  const currentUser = useQuery(api.auth.currentUser);
  return currentUser?.name ?? currentUser?.email ?? "";
}

export function Avatar({ name }: { name: string }): ReactElement {
  return (
    <span
      aria-hidden="true"
      className="grid size-[22px] shrink-0 place-items-center rounded-full bg-accent text-[11px] font-bold text-on-accent"
    >
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}
