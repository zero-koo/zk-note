/**
 * Who is signed in, and the way out: the bottom line of the sidebar
 * (issue #43; it was the SessionBar above the content until then).
 *
 * Mounted inside `<AuthGate>`, so its `currentUser` subscription only ever
 * opens for a signed-in 사용자.
 */
import { useEffect, useRef, useState, type ReactElement } from "react";
import { useQuery } from "convex/react";
import { useAuthActions } from "@convex-dev/auth/react";
import { api } from "../../../convex/_generated/api";
import { Icon } from "~/components/layout/icons";
import { FOCUS_RING, ICON_BUTTON_SM } from "~/components/layout/ui";

export function AccountRow(): ReactElement {
  const currentUser = useQuery(api.auth.currentUser);
  const { signOut } = useAuthActions();
  const [menuOpen, setMenuOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const firstItem = useRef<HTMLButtonElement>(null);

  const name = currentUser?.name ?? currentUser?.email ?? "";

  useEffect(() => {
    if (!menuOpen) return;
    firstItem.current?.focus();
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent) {
        if (e.key !== "Escape") return;
        trigger.current?.focus();
      } else if (root.current?.contains(e.target as Node)) {
        return;
      }
      setMenuOpen(false);
    };
    window.addEventListener("keydown", close);
    window.addEventListener("mousedown", close);
    return () => {
      window.removeEventListener("keydown", close);
      window.removeEventListener("mousedown", close);
    };
  }, [menuOpen]);

  return (
    <div
      ref={root}
      data-testid="account-row"
      className="relative flex items-center gap-[8px] border-t py-[10px] pr-[10px] pl-[16px] text-[13px] text-muted"
    >
      <span
        aria-hidden="true"
        className="grid size-[22px] shrink-0 place-items-center rounded-full bg-accent text-[11px] font-bold text-on-accent"
      >
        {name.slice(0, 1).toUpperCase()}
      </span>
      <span className="min-w-0 flex-1 truncate">{name}</span>
      <button
        ref={trigger}
        type="button"
        aria-label="계정 메뉴"
        title="계정 메뉴"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        onClick={() => setMenuOpen((v) => !v)}
        className={ICON_BUTTON_SM}
      >
        <Icon name="more" size={14} />
      </button>
      {menuOpen && (
        <div
          role="menu"
          aria-label="계정"
          className="absolute right-[8px] bottom-full mb-[4px] w-[176px] rounded-lg border border-border-strong bg-surface p-[6px] shadow-popover"
        >
          <button
            ref={firstItem}
            type="button"
            role="menuitem"
            onClick={() => {
              setMenuOpen(false);
              void signOut();
            }}
            className={`flex h-[32px] w-full items-center gap-[10px] rounded-md px-[8px] text-[14px] text-foreground hover:bg-hover ${FOCUS_RING}`}
          >
            <Icon name="logout" className="text-muted" />
            로그아웃
          </button>
        </div>
      )}
    </div>
  );
}
