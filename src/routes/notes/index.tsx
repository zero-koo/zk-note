/**
 * `/notes`, the 노트 tab's screen: the folder tree on a page of its own, for
 * the narrow layout where the sidebar is a drawer (issue #47).
 */
import type { ReactElement } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { Sidebar } from "~/components/sidebar/Sidebar";

export const Route = createFileRoute("/notes/")({
  component: NotesIndexPage,
});

function NotesIndexPage(): ReactElement {
  return (
    <main className="mx-auto max-w-[720px] p-8 text-[14px] leading-normal mobile:px-[12px] mobile:pt-[12px]">
      <Sidebar />
    </main>
  );
}
