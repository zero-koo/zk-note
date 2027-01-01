/**
 * The bottom tabs of a narrow screen, for the screens opened every day
 * (zk-note#30, DESIGN.md 「모바일 하단 탭」): 오늘 · 노트 · 태스크 · 캘린더 · 프로젝트.
 * The home indicator's safe area sits under the 60px row, not inside it.
 */

import { Link } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { useOnToday } from "~/components/sidebar/use-on-today.ts";
import { Icon } from "./icons.tsx";
import type { Screen } from "./screen.ts";
import { FOCUS_RING } from "./ui.ts";

const TABS = [
  { to: "/daily", icon: "home", label: "오늘" },
  { to: "/notes", icon: "file", label: "노트" },
  { to: "/tasks", icon: "checks", label: "태스크" },
  { to: "/calendar", icon: "calendar", label: "캘린더" },
  { to: "/projects", icon: "layers", label: "프로젝트" },
] as const;

type TabPath = (typeof TABS)[number]["to"];

/** Today's 데일리 노트 is a 노트 too, but it belongs to 오늘. */
const TAB_OF: Partial<Record<Screen["kind"], TabPath>> = {
  daily: "/daily",
  habits: "/daily",
  habit: "/daily",
  note: "/notes",
  notes: "/notes",
  noteTrash: "/notes",
  noteGraph: "/notes",
  tag: "/notes",
  tasks: "/tasks",
  trash: "/tasks",
  task: "/tasks",
  calendar: "/calendar",
  projects: "/projects",
  project: "/projects",
};

const TAB_CLASS = `flex flex-col items-center justify-center gap-[2px] text-[11px] font-medium ${FOCUS_RING}`;

export function TabBar({ screen }: { screen: Screen }): ReactElement {
  const current = useOnToday() ? "/daily" : TAB_OF[screen.kind];

  return (
    <nav
      aria-label="하단 탭"
      className="box-content grid h-(--tabbar-height) shrink-0 grid-cols-5 border-t bg-sidebar pb-[env(safe-area-inset-bottom)]"
    >
      {TABS.map(({ to, icon, label }) => (
        <Link
          key={to}
          to={to}
          // Or the router marks 노트 for every screen under /notes, today's 데일리 노트 too.
          activeOptions={{ exact: true }}
          aria-current={current === to ? "page" : undefined}
          className={`${TAB_CLASS} ${current === to ? "font-semibold text-accent-fg" : "text-subtle"}`}
        >
          <Icon name={icon} size={20} />
          {label}
        </Link>
      ))}
    </nav>
  );
}
