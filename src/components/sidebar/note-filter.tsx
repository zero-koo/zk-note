/** Which 프로젝트's 노트 the 노트 list shows (DESIGN.md 「사이드바 · 노트 목록」). This device remembers it. */
import { type ReactElement, useState } from "react";
import { useQuery } from "~/lib/query-cache.tsx";
import { api } from "../../../convex/_generated/api.js";
import type { Doc, Id } from "../../../convex/_generated/dataModel.js";
import type { TreeNote } from "../../../convex/tree.ts";
import { Icon } from "../layout/icons.tsx";
import { FOCUS_RING, ICON_BUTTON_SM } from "../layout/ui.ts";
import { readStored, writeStored } from "../layout/use-stored-open.ts";
import { ProjectIcon, WholeName } from "../projects/ProjectIcon.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu.tsx";

type Choice = "all" | "none" | Id<"projects">;

const STORAGE_KEY = "zk-note.sidebar.notes.project";

export interface NoteFilter {
  choice: Choice;
  /** The 프로젝트 chosen, if one is. */
  project: Doc<"projects"> | undefined;
  projects: readonly Doc<"projects">[];
  choose: (choice: Choice) => void;
  shows: (note: TreeNote) => boolean;
}

export function useNoteFilter(): NoteFilter {
  const projects = useQuery(api.projects.list, {});
  const [stored, setStored] = useState(() => (readStored(STORAGE_KEY) ?? "all") as Choice);
  const project = projects?.find(({ _id }) => _id === stored);
  // One deleted since, or another 사용자's, hides nothing.
  const choice = stored === "none" || project !== undefined || projects === undefined ? stored : "all";
  return {
    choice,
    project,
    projects: projects ?? [],
    choose(next) {
      writeStored(STORAGE_KEY, next);
      setStored(next);
    },
    shows: ({ projectId }) => choice === "all" || (projectId ?? "none") === choice,
  };
}

/** Lists every 프로젝트 that takes 노트, and one in 보관 while it has some or is the one chosen. */
export function NoteFilterMenu({
  filter: { choice, projects, choose },
  notes,
}: {
  filter: NoteFilter;
  notes: readonly TreeNote[];
}): ReactElement {
  const held = new Set(notes.map(({ projectId }) => projectId));
  const offered = projects
    .filter(({ _id, archivedAt }) => archivedAt === undefined || held.has(_id) || _id === choice)
    .sort((a, b) => a.name.localeCompare(b.name));
  return (
    <DropdownMenu>
      <DropdownMenuTrigger aria-label="프로젝트로 거르기" title="프로젝트로 거르기" className={ICON_BUTTON_SM}>
        <Icon name="filter" size={14} className={choice === "all" ? "" : "text-accent"} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuRadioGroup value={choice} onValueChange={choose}>
          <DropdownMenuRadioItem value="all">모든 노트</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="none">프로젝트 없음</DropdownMenuRadioItem>
          {offered.length > 0 && <DropdownMenuSeparator />}
          {offered.map(({ _id, name, color }) => (
            <DropdownMenuRadioItem key={_id} value={_id}>
              <ProjectIcon color={color} />
              <span className="truncate">{name}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** What the list is narrowed to, and a button that shows all again. */
export function NoteFilterLine({ filter: { choice, project, choose } }: { filter: NoteFilter }): ReactElement | null {
  if (choice === "all") {
    return null;
  }
  return (
    <div className="flex h-[28px] shrink-0 items-center gap-[8px] rounded-md bg-hover pr-[4px] pl-[8px] text-[13px] text-muted pointer-coarse:h-[44px] pointer-coarse:pr-[11px]">
      <ProjectIcon color={project?.color} size={14} />
      {choice === "none" ? (
        <span className="min-w-0 flex-1 truncate">프로젝트 없음</span>
      ) : (
        <WholeName name={project?.name ?? ""} className="flex-1" />
      )}
      <button
        type="button"
        aria-label="모든 노트 보기"
        title="모든 노트 보기"
        onClick={() => choose("all")}
        className={`${ICON_BUTTON_SM} ${FOCUS_RING}`}
      >
        <Icon name="x" size={14} />
      </button>
    </div>
  );
}
