/**
 * The signed-in app's frame (issue #43, DESIGN.md 「Layout」):
 * 사이드바 248px | 에디터 | 우측 패널 272px, with no full-width top bar.
 * Sidebar and right panel each collapse, remembered per device. Mounted inside
 * `<AuthGate>`, so the sidebar's subscriptions never open for a signed-out
 * 사용자 (ADR-0002).
 */
import { useEffect, useState, type ReactElement, type ReactNode } from "react";
import { useRouterState } from "@tanstack/react-router";
import { NotePanel } from "~/components/panel/NotePanel";
import { AccountRow } from "~/components/sidebar/AccountRow";
import { DailyNotes } from "~/components/sidebar/DailyNotes";
import { PrimaryNav } from "~/components/sidebar/PrimaryNav";
import { Sidebar } from "~/components/sidebar/Sidebar";
import { BreadcrumbBar } from "./BreadcrumbBar";
import { Icon } from "./icons";
import { hasRightPanel, screenOf } from "./screen";
import { SearchPalette } from "./SearchPalette";
import { ICON_BUTTON } from "./ui";
import { useRevealTask } from "./use-reveal-task";
import { useStoredOpen } from "./use-stored-open";

export const SIDEBAR_KEY = "zk-note.shell.sidebar";
export const PANEL_KEY = "zk-note.shell.panel";
/** Below this width the right panel starts collapsed (DESIGN.md 「반응형」). */
export const PANEL_AUTO_OPEN_MIN_WIDTH = 1280;

export function AppShell({ children }: { children: ReactNode }): ReactElement {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const screen = screenOf(pathname);
  const [sidebarOpen, toggleSidebar] = useStoredOpen(SIDEBAR_KEY, () => true);
  const [panelOpen, togglePanel] = useStoredOpen(
    PANEL_KEY,
    () => window.innerWidth >= PANEL_AUTO_OPEN_MIN_WIDTH,
  );
  const [searching, setSearching] = useState(false);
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

  const withPanel = hasRightPanel(screen);

  return (
    <div className="flex h-full overflow-hidden">
      {sidebarOpen && (
        <aside
          aria-label="사이드바"
          className="flex shrink-0 flex-col overflow-hidden border-r bg-sidebar text-[14px] leading-normal"
          style={{ width: "var(--sidebar-width)" }}
        >
          <div className="flex h-[48px] shrink-0 items-center gap-[8px] pr-[10px] pl-[16px]">
            <span
              aria-hidden="true"
              className="grid size-[22px] place-items-center rounded-md bg-foreground text-[12px] font-extrabold text-canvas"
            >
              Z
            </span>
            <span className="flex-1 font-bold">ZK-Note</span>
            <button
              type="button"
              aria-label="사이드바 접기"
              title="사이드바 접기"
              onClick={toggleSidebar}
              className={ICON_BUTTON}
            >
              <Icon name="panelLeft" />
            </button>
          </div>
          <PrimaryNav />
          <DailyNotes />
          <div className="min-h-0 flex-1">
            <Sidebar />
          </div>
          <AccountRow />
        </aside>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <BreadcrumbBar
          screen={screen}
          sidebarOpen={sidebarOpen}
          onOpenSidebar={toggleSidebar}
          panel={withPanel ? { open: panelOpen, toggle: togglePanel } : undefined}
          onSearch={() => setSearching(true)}
        />
        <div className="flex min-h-0 flex-1">
          <div className="min-w-0 flex-1 overflow-auto">{children}</div>
          {withPanel && panelOpen && (
            <aside
              aria-label="우측 패널"
              className="shrink-0 overflow-y-auto border-l bg-canvas p-[20px]"
              style={{ width: "var(--panel-width)" }}
            >
              {screen.kind === "note" && <NotePanel key={screen.noteId} noteId={screen.noteId} />}
            </aside>
          )}
        </div>
      </div>
      <SearchPalette open={searching} onOpenChange={setSearching} />
    </div>
  );
}
