/**
 * Choosing one 태스크 by title or #번호: a 선행 작업, a 상위, or the original
 * of a 중복 (ADR-0018). It opens beside whatever asked for it.
 */
import { type ReactElement, type RefObject, useState } from "react";
import { isLocalId } from "~/lib/drafts/names.ts";
import { useQuery } from "~/lib/query-cache.tsx";
import { api } from "../../../convex/_generated/api.js";
import type { Id } from "../../../convex/_generated/dataModel.js";
import { isClosed, type Status } from "../../../convex/taskStatus.ts";
import { ProjectName } from "../projects/ProjectIcon.tsx";
import { useProjectOf } from "../projects/use-project-of.ts";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "../ui/command.tsx";
import { Popover, PopoverContent } from "../ui/popover.tsx";
import { StatusBox } from "./status-menu.tsx";
import { cutShort } from "./task-groups.ts";

export interface PickableTask {
  _id: Id<"tasks">;
  title: string;
  number?: number;
  status: Status;
  projectId?: Id<"projects">;
  followedProjectId?: Id<"projects">;
}

/** A 번호 as it may be typed. */
const NUMBER = /^#?(?<number>\d+)$/u;

/** Open ones first, the rest as the list has them; those matching `query` by title or 번호. */
export function pickable<T extends PickableTask>(tasks: readonly T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  const number = NUMBER.exec(q)?.groups?.number;
  const matches = (task: T) =>
    q === "" || task.title.toLowerCase().includes(q) || (number !== undefined && String(task.number) === number);
  return [...tasks.filter((t) => !isClosed(t.status)), ...tasks.filter((t) => isClosed(t.status))].filter(matches);
}

export function TaskPicker({
  open,
  onOpenChange,
  anchor,
  label,
  tasks,
  onPick,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  anchor: RefObject<HTMLElement | null>;
  /** What the picker is for, read out to assistive tech: "선행 작업 추가". */
  label: string;
  tasks: readonly PickableTask[];
  onPick: (taskId: Id<"tasks">) => void;
}): ReactElement {
  const projectOf = useProjectOf();
  const [query, setQuery] = useState("");
  // One the server has not made yet cannot be sent to it.
  const shown = pickable(tasks, query).filter(({ _id }) => !isLocalId(_id));
  const lacksClosed = cutShort(useQuery(api.tasks.list, {}) ?? []).closed;

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) {
          setQuery("");
        }
      }}
    >
      <PopoverContent anchor={anchor} align="start" className="w-[380px] max-w-[calc(100vw-32px)]">
        <Command label={label} shouldFilter={false} loop={true}>
          <CommandInput placeholder="제목이나 #번호로 찾기" value={query} onValueChange={setQuery} />
          <CommandList>
            <CommandEmpty>
              맞는 태스크가 없습니다{lacksClosed ? ". 오래전에 닫은 태스크는 나오지 않습니다." : null}
            </CommandEmpty>
            {shown.map((task) => {
              const project = projectOf(task.projectId ?? task.followedProjectId);
              return (
                <CommandItem
                  key={task._id}
                  value={task._id}
                  onSelect={() => {
                    onOpenChange(false);
                    setQuery("");
                    onPick(task._id);
                  }}
                >
                  <StatusBox status={task.status} size="sm" />
                  {task.number !== undefined && (
                    <span className="shrink-0 text-[13px] tabular-nums text-subtle">#{task.number}</span>
                  )}
                  <span className={`min-w-0 flex-1 truncate ${isClosed(task.status) ? "text-subtle" : ""}`}>
                    {task.title}
                  </span>
                  {project && <ProjectName project={project} className="max-w-[120px] shrink-0" />}
                </CommandItem>
              );
            })}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
