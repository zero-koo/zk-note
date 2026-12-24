/**
 * The signed-in app's frame (issue #43, DESIGN.md 「Layout」):
 * 사이드바 248px | 에디터 | 우측 패널 272px, with no full-width top bar.
 * Sidebar and right panel each collapse, remembered per device. At 760px and
 * below both give way to a sidebar drawer and bottom tabs (issue #47). Mounted inside
 * `<AuthGate>`, so the sidebar's subscriptions never open for a signed-out
 * 사용자 (ADR-0002).
 */
import { useNewIds } from "../drafts/new-ids";
import { useEffect, useState, type ReactElement, type ReactNode } from "react";
import { useRouterState } from "@tanstack/react-router";
import { DayDetail } from "~/components/calendar/DayDetail";
import { ToCheckNotice, ToCheckRow } from "~/components/drafts/ToCheck";
import { InstallButton } from "~/components/install/InstallButton";
import { NotePanel } from "~/components/panel/NotePanel";
import { AccountRow } from "~/components/sidebar/AccountRow";
import { DailyNotes } from "~/components/sidebar/DailyNotes";
import { PrimaryNav } from "~/components/sidebar/PrimaryNav";
import { Sidebar } from "~/components/sidebar/Sidebar";
import { Sheet, SheetContent } from "~/components/ui/sheet";
import { BreadcrumbBar, MobileBreadcrumbBar } from "./BreadcrumbBar";
import { Icon } from "./icons";
import { hasRightPanel, SCREEN_SCROLL_ID, screenOf } from "./screen";
import { SearchPalette } from "./SearchPalette";
import { TabBar } from "./TabBar";
import { SaveStateSlotContext } from "./save-state";
import { ICON_BUTTON, ROW } from "./ui";
import { RightPanelShownContext } from "./right-panel";
import { useMediaQuery } from "./use-media-query";
import { useIsMobile } from "./use-mobile";
import { useRevealTask } from "./use-reveal-task";
import { useStoredOpen } from "./use-stored-open";

export const SIDEBAR_KEY = "zk-note.shell.sidebar";
export const PANEL_KEY = "zk-note.shell.panel";
/** Narrower than this, the right panel is collapsed until the 사용자 opens it (DESIGN.md 「반응형」). */
const PANEL_AUTO_OPEN_QUERY = "(width >= 1280px)";

export function AppShell({ children }: { children: ReactNode }): ReactElement {
  const { keyOf } = useNewIds();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const screen = screenOf(pathname);
  const mobile = useIsMobile();
  const [sidebarOpen, toggleSidebar] = useStoredOpen(SIDEBAR_KEY, true);
  const [panelOpen, togglePanel] = useStoredOpen(PANEL_KEY, useMediaQuery(PANEL_AUTO_OPEN_QUERY));
  // The drawer belongs to the screen it was opened on, so following a link in it closes it.
  const [drawerOn, setDrawerOn] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [saveStateSlot, setSaveStateSlot] = useState<HTMLElement | null>(null);
  useRevealTask();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearching(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const withPanel = !mobile && hasRightPanel(screen);
  const panelShown = withPanel && panelOpen;
  const search = () => setSearching(true);

  // `children` keeps its place in the tree across the breakpoint, so resizing never remounts the editor.
  return (
    <div className="flex h-full overflow-hidden">
      {!mobile && sidebarOpen && (
        <aside
          aria-label="사이드바"
          className="flex shrink-0 flex-col overflow-clip border-r bg-sidebar pb-[env(safe-area-inset-bottom)] text-[14px] leading-normal"
          style={{ width: "var(--sidebar-width)" }}
        >
          <SidebarContents
            action={
              <button
                type="button"
                aria-label="사이드바 접기"
                title="사이드바 접기"
                onClick={toggleSidebar}
                className={ICON_BUTTON}
              >
                <Icon name="panelLeft" />
              </button>
            }
          />
        </aside>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        {mobile ? (
          <MobileBreadcrumbBar
            screen={screen}
            onOpenMenu={() => setDrawerOn(pathname)}
            onSearch={search}
            saveStateRef={setSaveStateSlot}
          />
        ) : (
          <BreadcrumbBar
            screen={screen}
            sidebarOpen={sidebarOpen}
            onOpenSidebar={toggleSidebar}
            panel={withPanel ? { open: panelOpen, toggle: togglePanel } : undefined}
            onSearch={search}
            saveStateRef={setSaveStateSlot}
          />
        )}
        {(mobile || !sidebarOpen) && <ToCheckNotice />}
        <div className="flex min-h-0 flex-1">
          <div data-scroll-restoration-id={SCREEN_SCROLL_ID} className="min-w-0 flex-1 overflow-auto">
            <RightPanelShownContext value={panelShown}>
              <SaveStateSlotContext value={saveStateSlot}>{children}</SaveStateSlotContext>
            </RightPanelShownContext>
          </div>
          {panelShown && (
            <aside
              aria-label="우측 패널"
              className="shrink-0 overflow-y-auto border-l bg-canvas p-[20px]"
              style={{ width: "var(--panel-width)" }}
            >
              {screen.kind === "note" && <NotePanel key={keyOf(screen.noteId)} noteId={screen.noteId} />}
              {screen.kind === "calendar" && <DayDetail />}
            </aside>
          )}
        </div>
        {mobile && <TabBar screen={screen} onSearch={search} />}
      </div>
      {mobile && (
        <Sheet open={drawerOn === pathname} onOpenChange={(open) => setDrawerOn(open ? pathname : null)}>
          <SheetContent
            aria-label="사이드바"
            className="text-[14px] leading-normal"
            style={{ width: "calc(var(--sidebar-width) + env(safe-area-inset-left))" }}
            // A link to the screen already open changes no path, and still means "take me there".
            onClick={(e) => (e.target as Element).closest("a") !== null && setDrawerOn(null)}
          >
            <SidebarContents />
          </SheetContent>
        </Sheet>
      )}
      <SearchPalette open={searching} onOpenChange={setSearching} />
    </div>
  );
}

/** What the sidebar holds, docked on a wide screen or in the drawer on a narrow one. */
function SidebarContents({ action }: { action?: ReactNode }): ReactElement {
  return (
    <>
      <div className="flex h-[48px] shrink-0 items-center gap-[8px] pr-[10px] pl-[16px]">
        <span
          aria-hidden="true"
          className="grid size-[22px] place-items-center rounded-md bg-foreground text-[12px] font-extrabold text-canvas"
        >
          Z
        </span>
        <span className="flex-1 font-bold">ZK-Note</span>
        {action}
      </div>
      {/* The tree scrolls in what room is left. Where that is too little, all of it scrolls, as it always does under a finger, whose rows are taller. */}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto pointer-coarse:block">
        <PrimaryNav />
        <DailyNotes />
        <div className="min-h-[180px] flex-1">
          <Sidebar />
        </div>
      </div>
      <ToCheckRow />
      <InstallButton className={`${ROW} mx-[8px] mb-[4px] shrink-0 pointer-coarse:h-[44px]`} />
      <AccountRow />
    </>
  );
}
