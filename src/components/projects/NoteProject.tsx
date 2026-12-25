/** Which 프로젝트 a 노트 is in, on the line under its title, and the list to choose another from (DESIGN.md 「에디터 본문」). */

import { useNavigate } from "@tanstack/react-router";
import { type ReactElement, useRef, useState } from "react";
import { useOutboxLock } from "~/lib/connection.tsx";
import type { Doc, Id } from "../../../convex/_generated/dataModel.js";
import { useDrafts } from "../drafts/DraftsProvider.tsx";
import { Icon } from "../layout/icons.tsx";
import { FOCUS_RING } from "../layout/ui.ts";
import { Command, CommandInput, CommandItem, CommandList } from "../ui/command.tsx";
import { Popover, PopoverContent } from "../ui/popover.tsx";
import { ProjectIcon, WholeName } from "./ProjectIcon.tsx";
import { openProjects, ProjectOptions } from "./ProjectOptions.tsx";
import { inProject } from "./use-project-of.ts";

export function NoteProject({ note, projects }: { note: Doc<"notes">; projects: readonly Doc<"projects">[] }): ReactElement {
  const { outbox } = useDrafts();
  const lock = useOutboxLock();
  const navigate = useNavigate();
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const current = projects.find(({ _id }) => _id === note.projectId);
  const sought = query.trim();
  const shown = openProjects(projects, sought);
  const close = () => {
    setOpen(false);
    setQuery("");
  };
  const choose = (projectId: Id<"projects"> | null) => {
    close();
    outbox.putInProject(note, inProject(current), inProject(projects.find(({ _id }) => _id === projectId)));
  };

  return (
    <>
      <button
        ref={anchor}
        type="button"
        aria-label={current ? `프로젝트 바꾸기: ${current.name}` : "프로젝트 고르기"}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        {...lock}
        className={`touch-target -mx-[6px] -my-[2px] flex h-[24px] max-w-[min(320px,100%)] items-center gap-[4px] rounded-md px-[6px] hover:bg-hover hover:text-foreground ${FOCUS_RING}`}
      >
        <ProjectIcon color={current?.color} size={12} />
        {current ? <WholeName name={current.name} /> : "프로젝트 없음"}
      </button>
      <Popover open={open} onOpenChange={(next) => (next ? setOpen(true) : close())}>
        <PopoverContent anchor={anchor} align="start" className="w-[300px] max-w-[calc(100vw-32px)]">
          <Command label="프로젝트 고르기" shouldFilter={false} loop={true}>
            <CommandInput placeholder="프로젝트 찾기" value={query} onValueChange={setQuery} />
            <CommandList>
              <ProjectOptions projects={shown} chosen={current?._id} onChoose={choose} />
              {shown.length === 0 && (
                <p className="px-[8px] py-[6px] text-[13px] text-subtle">
                  {sought === "" ? "아직 프로젝트가 없습니다." : "맞는 프로젝트가 없습니다."}
                </p>
              )}
              {current && sought === "" && (
                <>
                  <CommandItem value="clear" onSelect={() => choose(null)}>
                    <Icon name="x" size={14} className="text-subtle" />
                    프로젝트에서 빼기
                  </CommandItem>
                  <CommandItem
                    value="open"
                    onSelect={() => {
                      close();
                      void navigate({ to: "/projects/$projectId", params: { projectId: current._id } });
                    }}
                  >
                    <Icon name="arrowUpRight" size={14} className="text-subtle" />
                    프로젝트 열기
                  </CommandItem>
                </>
              )}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </>
  );
}
