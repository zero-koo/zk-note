/**
 * The signed-in app's frame: the 태스크 link, 데일리 노트 and the 폴더 트리 on
 * the left, the routed page on the right. Mounted inside `<AuthGate>`, so the sidebar's subscription
 * never opens for a signed-out 사용자 (ADR-0002).
 */
import type { ReactElement, ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { DailyNotes } from "~/components/sidebar/DailyNotes";
import { Sidebar } from "~/components/sidebar/Sidebar";
import { SessionBar } from "~/components/auth/SessionBar";

export function AppShell({ children }: { children: ReactNode }): ReactElement {
  return (
    <div className="flex h-full">
      <aside
        className="flex shrink-0 flex-col border-r bg-sidebar"
        style={{ width: "var(--sidebar-width)" }}
      >
        <Link
          to="/tasks"
          className="px-3 py-2 text-sm font-semibold hover:bg-surface-muted"
          activeProps={{ className: "bg-accent-subtle" }}
        >
          태스크
        </Link>
        <div className="border-t">
          <DailyNotes />
        </div>
        <div className="min-h-0 flex-1 border-t">
          <Sidebar />
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col overflow-auto">
        <SessionBar />
        {children}
      </div>
    </div>
  );
}
