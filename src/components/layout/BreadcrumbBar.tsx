/**
 * The 48px line above the editor (DESIGN.md 「Components › 브레드크럼 줄」):
 * "상위 / 현재", a slot for the save state, the 대화 button, the ⌘K trigger, and the right
 * panel toggle. There is no full-width top bar; this line is the only one.
 */

import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import type { ReactElement, Ref } from "react";
import { ChatButton } from "~/components/chat/chat-places.tsx";
import { noteName } from "~/components/notes/note-name.ts";
import { useDayAndPlace } from "~/components/notes/use-day-of.ts";
import { ProjectIcon } from "~/components/projects/ProjectIcon.tsx";
import { dayTitle } from "~/components/sidebar/day-label.ts";
import { NEW_NOTE_TITLE } from "~/lib/note-title.ts";
import { useQuery } from "~/lib/query-cache.tsx";
import { ariaShortcut, shortcutLabel } from "~/lib/shortcuts.ts";
import { api } from "../../../convex/_generated/api.js";
import { useNewIds } from "../drafts/new-ids.ts";
import { useOpenTag } from "../tags/use-tags.ts";
import { AccountMenu } from "./AccountMenu.tsx";
import { Icon } from "./icons.tsx";
import { type Screen, showsNote } from "./screen.ts";
import { FOCUS_RING, ICON_BUTTON } from "./ui.ts";

/** `to` is the screen this one belongs to: a list, the 휴지통 or the 설정. */
interface Parent {
  name: string;
  to?: "/tasks" | "/projects" | "/notes/trash" | "/settings" | "/templates" | "/habits";
}
/** `icon` is the dot of a 프로젝트. `current` is "" only until it is known. */
interface Crumbs {
  parent?: Parent;
  icon?: ReactElement;
  current: string;
}

const TASKS: Parent = { name: "태스크", to: "/tasks" };
const PROJECTS: Parent = { name: "프로젝트", to: "/projects" };
const TRASH: Parent = { name: "휴지통", to: "/notes/trash" };
const TEMPLATES: Parent = { name: "템플릿", to: "/templates" };
const HABITS: Parent = { name: "습관", to: "/habits" };
const MISSING = "찾을 수 없음";

export function BreadcrumbBar({
  screen,
  sidebarOpen,
  onOpenSidebar,
  panel,
  onSearch,
  saveStateRef,
}: {
  screen: Screen;
  sidebarOpen: boolean;
  onOpenSidebar: () => void;
  /** Absent on screens without a right panel. */
  panel?: { open: boolean; toggle: () => void };
  onSearch: () => void;
  saveStateRef: Ref<HTMLElement>;
}): ReactElement {
  const crumbs = useCrumbs(screen);

  return (
    <header className="flex min-h-[48px] shrink-0 items-center gap-[12px] border-b py-[6px] pr-[16px] pl-[20px]">
      {!sidebarOpen && (
        <button
          type="button"
          aria-label="사이드바 펼치기"
          title="사이드바 펼치기"
          onClick={onOpenSidebar}
          className={`-ml-[8px] pointer-coarse:mr-[8px] ${ICON_BUTTON}`}
        >
          <Icon name="panelLeft" />
        </button>
      )}
      <nav
        aria-label="위치"
        className="mr-auto flex min-w-0 items-baseline gap-[6px] text-[13px] whitespace-nowrap text-muted"
      >
        {crumbs.parent !== undefined && (
          <>
            {crumbs.parent.to === undefined ? (
              <span className="truncate">{crumbs.parent.name}</span>
            ) : (
              <Link
                to={crumbs.parent.to}
                // Only the list itself is the current page, not the screens under it.
                activeOptions={{ exact: true }}
                className={`touch-target rounded-sm hover:text-foreground hover:underline ${FOCUS_RING}`}
              >
                {crumbs.parent.name}
              </Link>
            )}
            <span aria-hidden="true">/</span>
          </>
        )}
        {crumbs.icon ? <span className="-mr-[2px] self-center">{crumbs.icon}</span> : null}
        <b aria-current="page" className="truncate font-semibold text-foreground">
          {crumbs.current}
        </b>
      </nav>
      {/* All that comes, goes and grows is before the buttons, so that they stay where they are on every screen.
          As wide as 「저장 대기」 at least, so a long name is not cut anew as the 사용자 types. */}
      <span
        ref={saveStateRef}
        className={cn(
          "min-w-[48px] text-right text-[12px] leading-[1.4] break-keep text-subtle",
          !showsNote(screen) && "empty:hidden",
        )}
      />
      {/* Kept for who may not chat too: whether one may is known late, and the save state would move. */}
      <span className="flex size-[28px] shrink-0">
        <ChatButton />
      </span>
      <button
        type="button"
        onClick={onSearch}
        aria-label="검색 열기"
        aria-keyshortcuts={ariaShortcut("search")}
        className={`touch-target flex h-[30px] w-[240px] shrink-0 items-center gap-[8px] rounded-lg border border-border-strong bg-sidebar pr-[8px] pl-[10px] text-[14px] text-muted ${FOCUS_RING}`}
      >
        <Icon name="search" />
        <span className="flex-1 text-left">검색</span>
        <kbd className="rounded border border-border-strong bg-canvas px-[5px] font-sans text-[11px] text-subtle">
          {shortcutLabel("search")}
        </kbd>
      </button>
      <span className="flex size-[28px] shrink-0">
        {panel !== undefined && (
          <button
            type="button"
            aria-label="우측 패널"
            title={panel.open ? "우측 패널 접기" : "우측 패널 펼치기"}
            aria-pressed={panel.open}
            onClick={panel.toggle}
            className={`${ICON_BUTTON} ${panel.open ? "bg-selected text-foreground" : ""}`}
          >
            <Icon name="panelRight" />
          </button>
        )}
      </span>
    </header>
  );
}

/**
 * The same line on a narrow screen: the screen's own name with the save state
 * under it, the 대화, the search and the account. The bottom tabs lead to the other
 * screens.
 */
export function MobileBreadcrumbBar({
  screen,
  onSearch,
  saveStateRef,
}: {
  screen: Screen;
  onSearch: () => void;
  saveStateRef: Ref<HTMLElement>;
}): ReactElement {
  const crumbs = useCrumbs(screen);

  return (
    <header className="flex min-h-[48px] shrink-0 items-center gap-[8px] border-b py-[4px] pr-[8px] pl-[20px]">
      <div className="flex min-w-0 flex-1 flex-col leading-[1.4]">
        <div className="flex min-w-0 items-center gap-[4px]">
          {crumbs.icon}
          <b aria-current="page" className="min-h-[1.4em] truncate text-[13px] font-semibold">
            {crumbs.current}
          </b>
        </div>
        <span
          ref={saveStateRef}
          className={cn("min-h-[1.4em] text-[12px] break-keep text-subtle", !showsNote(screen) && "empty:hidden")}
        />
      </div>
      <ChatButton className="size-[36px]" />
      <button type="button" aria-label="검색 열기" onClick={onSearch} className={cn(ICON_BUTTON, "size-[36px]")}>
        <Icon name="search" size={20} />
      </button>
      <AccountMenu />
    </header>
  );
}

function useCrumbs(screen: Screen): Crumbs {
  const isNote = screen.kind === "note";
  const { idOf } = useNewIds();
  const tree = useQuery(api.tree.get, isNote ? {} : "skip");
  const days = useQuery(api.dailyNotes.list, isNote ? {} : "skip");
  const day = useDayAndPlace(isNote ? screen.noteId : undefined);
  const trashed = useQuery(api.notes.trashed, isNote ? {} : "skip");
  // The 태스크 page asks the same, so this shares its subscription.
  const task = useQuery(api.tasks.get, screen.kind === "task" ? { taskId: screen.taskId } : "skip");
  const projects = useQuery(api.projects.list, screen.kind === "project" ? {} : "skip");
  const templates = useQuery(api.noteTemplates.list, screen.kind === "template" ? {} : "skip");
  const habits = useQuery(api.habits.list, screen.kind === "habit" ? {} : "skip");
  const tag = useOpenTag();

  switch (screen.kind) {
    case "note": {
      const noteId = idOf(screen.noteId);
      if (day !== undefined) {
        return { parent: day.isTrashed ? TRASH : { name: "데일리 노트" }, current: dayTitle(day.date) };
      }
      const gone = trashed?.find((n) => n._id === noteId);
      if (gone !== undefined) {
        return { parent: TRASH, current: noteName(gone.title, gone.isDailyNote) };
      }
      const note = tree?.notes.find((n) => n._id === noteId);
      if (note === undefined) {
        const isKnown = tree !== undefined && days !== undefined && trashed !== undefined;
        // Deleted for good, or older than the lists go.
        return { current: isKnown ? "노트" : "" };
      }
      return { parent: { name: "노트" }, current: note.title || NEW_NOTE_TITLE };
    }
    case "daily":
      return { parent: { name: "데일리 노트" }, current: "오늘" };
    case "notes":
      return { current: "노트" };
    case "noteTrash":
      return { parent: { name: "노트" }, current: "휴지통" };
    case "noteGraph":
      return { parent: { name: "노트" }, current: "그래프" };
    case "tag":
      return { parent: { name: "노트" }, current: `#${tag ?? ""}` };
    case "tasks":
      return { parent: { name: "태스크" }, current: "전체 목록" };
    case "trash":
      return { parent: TASKS, current: "휴지통" };
    case "task": {
      if (!task) {
        return { parent: TASKS, current: task === null ? MISSING : "" };
      }
      const { number, title } = task.task;
      return { parent: TASKS, current: number === undefined ? title : `#${number} ${title}` };
    }
    case "projects":
      return { current: "프로젝트" };
    case "project": {
      if (projects === undefined) {
        return { parent: PROJECTS, current: "" };
      }
      const project = projects.find((p) => p._id === screen.projectId);
      return {
        parent: PROJECTS,
        icon: project && <ProjectIcon color={project.color} size={12} />,
        current: project?.name ?? MISSING,
      };
    }
    case "habits":
      return { current: "습관" };
    case "habit": {
      const habit = habits?.find(({ _id }) => _id === idOf(screen.habitId));
      return { parent: HABITS, current: habit?.name ?? (habits === undefined ? "" : MISSING) };
    }
    case "calendar":
      return { current: "캘린더" };
    // On its way elsewhere, the 대화 opening beside it.
    case "chat":
      return { current: "대화" };
    case "settings":
      return { current: "설정" };
    case "templates":
      return { parent: { name: "설정", to: "/settings" }, current: "템플릿" };
    case "template": {
      const template = templates?.find(({ _id }) => _id === screen.templateId);
      return { parent: TEMPLATES, current: template?.name ?? (templates === undefined ? "" : MISSING) };
    }
    case "write":
      return { current: "적기" };
    case "other":
      return { current: "ZK-Note" };
  }
}
