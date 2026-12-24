/**
 * The account button of a narrow screen's top line, and the sheet it opens:
 * what the sidebar of a wide screen has and the bottom tabs do not lead to
 * (zk-note#30). The sheet comes up from the bottom, where a thumb reaches it.
 */
import { useState, type ReactElement } from "react";
import { Link, useRouterState } from "@tanstack/react-router";
import { cn } from "cn";
import { useOutbox } from "~/components/drafts/DraftsProvider";
import { ToCheckRow } from "~/components/drafts/ToCheck";
import { InstallButton } from "~/components/install/InstallButton";
import { Avatar, useAccountName } from "~/components/sidebar/AccountRow";
import { ChatLink } from "~/components/sidebar/PrimaryNav";
import { useLogOut } from "~/components/sidebar/use-log-out";
import { Drawer, DrawerContent, DrawerTrigger } from "~/components/ui/drawer";
import { Icon, type IconName } from "./icons";
import { ICON_BUTTON, ROW, ROW_SELECTED } from "./ui";

export function AccountMenu(): ReactElement {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  // The sheet belongs to the screen it was opened on, so going to another closes it.
  const [openOn, setOpenOn] = useState<string | null>(null);
  if (openOn !== null && openOn !== pathname) setOpenOn(null);
  const close = () => setOpenOn(null);
  const toCheck = useOutbox((outbox) => outbox.issues()).length;
  const name = useAccountName();
  const { logOut, dialog } = useLogOut();

  return (
    <>
      <Drawer open={openOn !== null} onOpenChange={(open) => setOpenOn(open ? pathname : null)}>
        <DrawerTrigger
          aria-label={toCheck > 0 ? `계정 메뉴, 확인할 것 ${toCheck}개` : "계정 메뉴"}
          className={cn(ICON_BUTTON, "size-[36px]")}
        >
          <span className="relative">
            <Avatar name={name} />
            {toCheck > 0 && (
              <span
                data-testid="to-check-dot"
                className="absolute -top-[3px] -right-[3px] size-[10px] rounded-full border-2 border-canvas bg-foreground"
              />
            )}
          </span>
        </DrawerTrigger>
        <DrawerContent
          aria-label="계정"
          className="max-h-[calc(100%-env(safe-area-inset-top)-24px)] text-[14px] leading-normal"
          // A link to the screen already open changes no path, and still means "take me there".
          onClick={(e) => (e.target as Element).closest("a") !== null && close()}
        >
          <div className="flex flex-col">
            <div className="flex items-center gap-[8px] px-[8px] pb-[8px] font-semibold">
              <Avatar name={name} />
              <span className="min-w-0 truncate">{name}</span>
            </div>
            <ToCheckRow />
            <ChatLink />
            <Divider />
            <Row to="/notes/trash" icon="trash" label="노트 휴지통" />
            <Row to="/tasks/trash" icon="trash" label="태스크 휴지통" />
            <Divider />
            <Row to="/settings" icon="sliders" label="설정" />
            <InstallButton className={ROW} />
            <button
              type="button"
              onClick={() => {
                close();
                void logOut();
              }}
              className={ROW}
            >
              <Icon name="logout" className="text-subtle" />
              로그아웃
            </button>
          </div>
        </DrawerContent>
      </Drawer>
      {dialog}
    </>
  );
}

function Row({ to, icon, label }: { to: string; icon: IconName; label: string }): ReactElement {
  return (
    <Link to={to} className={ROW} activeProps={{ className: ROW_SELECTED }}>
      <Icon name={icon} className="text-subtle" />
      {label}
    </Link>
  );
}

const Divider = () => <div className="mx-[8px] my-[8px] border-t" />;
