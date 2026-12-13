/**
 * The signed-in app's frame: 폴더 트리 사이드바 on the left, the routed page
 * on the right. Mounted inside `<AuthGate>`, so the sidebar's subscription
 * never opens for a signed-out 사용자 (ADR-0002).
 */
import type { ReactElement, ReactNode } from "react";
import { Sidebar } from "~/components/sidebar/Sidebar";
import { SessionBar } from "~/components/auth/SessionBar";

export function AppShell({ children }: { children: ReactNode }): ReactElement {
  return (
    <div className="flex h-full">
      <aside
        className="shrink-0 border-r bg-sidebar"
        style={{ width: "var(--sidebar-width)" }}
      >
        <Sidebar />
      </aside>
      <div className="flex min-w-0 flex-1 flex-col overflow-auto">
        <SessionBar />
        {children}
      </div>
    </div>
  );
}
