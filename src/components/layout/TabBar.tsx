/**
 * The mobile shell's bottom tabs (issue #47, DESIGN.md 「Layout › 반응형」):
 * 오늘 · 노트 · 태스크 · 검색. The home indicator's safe area sits under the
 * 60px row, not inside it.
 */
import type { ReactElement } from "react";
import { Link } from "@tanstack/react-router";
import { useOnToday } from "~/components/sidebar/use-on-today";
import { Icon } from "./icons";
import type { Screen } from "./screen";
import { FOCUS_RING } from "./ui";

const TABS = [
  { to: "/daily", icon: "home", label: "오늘" },
  { to: "/notes", icon: "folder", label: "노트" },
  { to: "/tasks", icon: "checks", label: "태스크" },
] as const;

type TabPath = (typeof TABS)[number]["to"];

/** Today's 데일리 노트 is a 노트 too, but it belongs to 오늘. */
const TAB_OF: Partial<Record<Screen["kind"], TabPath>> = {
  daily: "/daily",
  note: "/notes",
  notes: "/notes",
  noteTrash: "/notes",
  tasks: "/tasks",
  trash: "/tasks",
  task: "/tasks",
  projects: "/tasks",
  project: "/tasks",
};

const TAB_CLASS = `flex flex-col items-center justify-center gap-[2px] text-[11px] font-medium ${FOCUS_RING}`;

export function TabBar({ screen, onSearch }: { screen: Screen; onSearch: () => void }): ReactElement {
  const current = useOnToday() ? "/daily" : TAB_OF[screen.kind];

  return (
    <nav
      aria-label="하단 탭"
      className="box-content grid h-(--tabbar-height) shrink-0 grid-cols-4 border-t bg-sidebar pb-[env(safe-area-inset-bottom)]"
    >
      {TABS.map(({ to, icon, label }) => (
        <Link
          key={to}
          to={to}
          aria-current={current === to ? "page" : undefined}
          className={`${TAB_CLASS} ${current === to ? "font-semibold text-accent-fg" : "text-subtle"}`}
        >
          <Icon name={icon} size={20} />
          {label}
        </Link>
      ))}
      <button type="button" onClick={onSearch} className={`${TAB_CLASS} text-subtle`}>
        <Icon name="search" size={20} />
        검색
      </button>
    </nav>
  );
}
