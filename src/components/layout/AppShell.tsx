/**
 * The signed-in app's frame (issue #43, DESIGN.md 「Layout」):
 * 사이드바 248px | 에디터 | 우측 패널 272px, with no full-width top bar.
 * Sidebar and right panel each collapse, remembered per device. The 대화 takes
 * the right panel's place on any screen (zk-note#63). At 760px and
 * below both give way to the bottom tabs (zk-note#30). Mounted inside
 * `<AuthGate>`, so the sidebar's subscriptions never open for a signed-out
 * 사용자 (ADR-0002).
 */

import { useRouterState } from "@tanstack/react-router";
import { type ReactElement, type ReactNode, useEffect, useState } from "react";
import { ChatPanelProvider, useChatPanel } from "~/components/chat/chat-panel.tsx";
import { ChatAside, ChatSheet } from "~/components/chat/chat-places.tsx";
import { ToCheckNotice, ToCheckRow } from "~/components/drafts/to-check.tsx";
import { FieldEmojis } from "~/components/emoji/FieldEmojis.tsx";
import { Favorites } from "~/components/favorites/Favorites.tsx";
import { InstallButton } from "~/components/install/InstallButton.tsx";
import { NotePanel } from "~/components/panel/NotePanel.tsx";
import { AccountRow } from "~/components/sidebar/AccountRow.tsx";
import { DailyNotes } from "~/components/sidebar/DailyNotes.tsx";
import { PrimaryNav } from "~/components/sidebar/PrimaryNav.tsx";
import { Sidebar } from "~/components/sidebar/Sidebar.tsx";
import { SidebarTags } from "~/components/tags/SidebarTags.tsx";
import { newPresses } from "~/lib/keyboard.ts";
import { isPressed } from "~/lib/shortcuts.ts";
import { useNewIds } from "../drafts/new-ids.ts";
import { closePopups } from "../ui/use-back-closes.ts";
import { BreadcrumbBar, MobileBreadcrumbBar } from "./BreadcrumbBar.tsx";
import { Icon } from "./icons.tsx";
import logo from "./logo.svg?inline";
import { CalendarPanelContext, RightPanelShownContext } from "./right-panel.ts";
import { SearchPalette } from "./SearchPalette.tsx";
import { ShortcutsDialog } from "./ShortcutsDialog.tsx";
import { SaveStateSlotContext } from "./save-state.tsx";
import { hasRightPanel, SCREEN_SCROLL_ID, screenOf } from "./screen.ts";
import { TabBar } from "./TabBar.tsx";
import { ICON_BUTTON, ROW } from "./ui.ts";
import { useMediaQuery } from "./use-media-query.ts";
import { useIsMobile } from "./use-mobile.ts";
import { useRevealTask } from "./use-reveal-task.ts";
import { useStoredOpen } from "./use-stored-open.ts";

export const SIDEBAR_KEY = "zk-note.shell.sidebar";
export const PANEL_KEY = "zk-note.shell.panel";
/** Narrower than this, the right panel is collapsed until the 사용자 opens it (DESIGN.md 「반응형」). */
const PANEL_AUTO_OPEN_QUERY = "(width >= 1280px)";

const isNewPress = newPresses();

export function AppShell({ children }: { children: ReactNode }): ReactElement {
  return (
    <ChatPanelProvider>
      <Shell>{children}</Shell>
    </ChatPanelProvider>
  );
}

function Shell({ children }: { children: ReactNode }): ReactElement {
  const { keyOf } = useNewIds();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const screen = screenOf(pathname);
  const mobile = useIsMobile();
  const [sidebarOpen, toggleSidebar] = useStoredOpen(SIDEBAR_KEY, true);
  const [panelOpen, togglePanel] = useStoredOpen(PANEL_KEY, useMediaQuery(PANEL_AUTO_OPEN_QUERY));
  const [searching, setSearching] = useState(false);
  const [listsShortcuts, setListsShortcuts] = useState(false);
  const [saveStateSlot, setSaveStateSlot] = useState<HTMLElement | null>(null);
  const [calendarPanel, setCalendarPanel] = useState<HTMLElement | null>(null);
  useRevealTask();

  const chat = useChatPanel();
  const { mayChat, toggle: toggleChat } = chat;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      let run: (() => void) | null = null;
      if (isPressed(e, "search")) {
        run = () => setSearching(true);
      } else if (mayChat === true && isPressed(e, "chat")) {
        run = toggleChat;
      }
      if (!run) {
        return;
      }
      e.preventDefault();
      if (!isNewPress(e)) {
        return;
      }
      closePopups();
      run();
    };
    globalThis.addEventListener("keydown", onKey);
    return () => globalThis.removeEventListener("keydown", onKey);
  }, [mayChat, toggleChat]);

  const withPanel = !mobile && hasRightPanel(screen);
  const chatShown = !mobile && chat.isOpen;
  const panelShown = withPanel && panelOpen && !chatShown;
  const showPanel = () => {
    if (chatShown) {
      chat.close();
    }
    if (!(chatShown && panelOpen)) {
      togglePanel();
    }
  };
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
          <SidebarContents onCollapse={toggleSidebar} />
        </aside>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        {mobile ? (
          <MobileBreadcrumbBar screen={screen} onSearch={search} saveStateRef={setSaveStateSlot} />
        ) : (
          <BreadcrumbBar
            screen={screen}
            sidebarOpen={sidebarOpen}
            onOpenSidebar={toggleSidebar}
            panel={withPanel ? { open: panelShown, toggle: showPanel } : undefined}
            onSearch={search}
            saveStateRef={setSaveStateSlot}
          />
        )}
        {!(mobile || sidebarOpen) && <ToCheckNotice />}
        {/* The screen and the right panel are `relative`, or what is `absolute` in them, as `sr-only` is, lengthens the page. */}
        <div className="flex min-h-0 flex-1">
          <div
            data-scroll-restoration-id={SCREEN_SCROLL_ID}
            className={`relative flex-1 overflow-auto ${chatShown ? "min-w-[270px]" : "min-w-0"}`}
          >
            <RightPanelShownContext value={panelShown}>
              <CalendarPanelContext value={calendarPanel}>
                <SaveStateSlotContext value={saveStateSlot}>{children}</SaveStateSlotContext>
              </CalendarPanelContext>
            </RightPanelShownContext>
          </div>
          {panelShown ? (
            <aside
              aria-label="우측 패널"
              className="relative shrink-0 overflow-y-auto border-l bg-canvas p-[20px]"
              style={{ width: "var(--panel-width)" }}
            >
              {screen.kind === "note" && <NotePanel key={keyOf(screen.noteId)} noteId={screen.noteId} />}
              {screen.kind === "calendar" && <div ref={setCalendarPanel} />}
            </aside>
          ) : null}
          {chatShown ? <ChatAside /> : null}
        </div>
        {mobile && <TabBar screen={screen} />}
      </div>
      {mobile && <ChatSheet />}
      <SearchPalette open={searching} onOpenChange={setSearching} onListShortcuts={() => setListsShortcuts(true)} />
      <ShortcutsDialog open={listsShortcuts} onOpenChange={setListsShortcuts} />
      <FieldEmojis />
    </div>
  );
}

function SidebarContents({ onCollapse }: { onCollapse: () => void }): ReactElement {
  return (
    <>
      <div className="flex h-[48px] shrink-0 items-center gap-[8px] pr-[10px] pl-[16px]">
        <img src={logo} alt="" className="size-[22px]" />
        <span className="flex-1 font-bold">ZK-Note</span>
        <button type="button" aria-label="사이드바 접기" title="사이드바 접기" onClick={onCollapse} className={ICON_BUTTON}>
          <Icon name="panelLeft" />
        </button>
      </div>
      {/* The tree scrolls in what room is left. Where that is too little, all of it scrolls, as it always does under a finger, whose rows are taller. */}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto pointer-coarse:block">
        <Favorites className="px-[8px] pb-[8px]" />
        <PrimaryNav />
        <DailyNotes />
        <SidebarTags />
        <div className="min-h-[180px] flex-1">
          <Sidebar />
        </div>
      </div>
      <ToCheckRow className="px-[8px] pb-[8px]" />
      <InstallButton className={`${ROW} mx-[8px] mb-[4px] shrink-0 pointer-coarse:h-[44px]`} />
      <AccountRow />
    </>
  );
}
