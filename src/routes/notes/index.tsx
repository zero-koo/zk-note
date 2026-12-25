/**
 * `/notes`, the 노트 tab's screen: what the sidebar has of 노트, for the narrow
 * layout, which has no sidebar (zk-note#30).
 */

import { createFileRoute } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { Favorites } from "~/components/favorites/Favorites.tsx";
import { useIsMobile } from "~/components/layout/use-mobile.ts";
import { DailyNotes } from "~/components/sidebar/DailyNotes.tsx";
import { Sidebar } from "~/components/sidebar/Sidebar.tsx";
import { SidebarTags } from "~/components/tags/SidebarTags.tsx";

export const Route = createFileRoute("/notes/")({
  component: NotesIndexPage,
});

function NotesIndexPage(): ReactElement {
  const isMobile = useIsMobile();
  return (
    <main className="mx-auto max-w-[720px] p-8 text-[14px] leading-normal mobile:px-[4px] mobile:pt-[4px] mobile:pb-[24px]">
      {isMobile && (
        <>
          <Favorites className="px-[8px]" />
          <DailyNotes />
          <SidebarTags />
        </>
      )}
      <Sidebar />
    </main>
  );
}
