/** The 프로젝트 to choose from, in the list a 태스크's and a 노트's button opens. */
import type { ReactElement } from "react";
import type { Doc, Id } from "../../../convex/_generated/dataModel.js";
import { Icon } from "../layout/icons.tsx";
import { CommandItem } from "../ui/command.tsx";
import { ProjectIcon, WholeName } from "./ProjectIcon.tsx";

/** Those with `sought` in their name, by name. One in 보관 takes nothing new. */
export function openProjects(projects: readonly Doc<"projects">[], sought: string): Doc<"projects">[] {
  return projects
    .filter(({ name, archivedAt }) => archivedAt === undefined && name.toLowerCase().includes(sought.toLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function ProjectOptions({
  projects,
  chosen,
  onChoose,
}: {
  projects: readonly Doc<"projects">[];
  chosen: Id<"projects"> | undefined;
  onChoose: (projectId: Id<"projects">) => void;
}): ReactElement[] {
  return projects.map(({ _id, name, color }) => (
    <CommandItem key={_id} value={_id} onSelect={() => onChoose(_id)}>
      <ProjectIcon color={color} />
      <WholeName name={name} className="flex-1" />
      {_id === chosen && <Icon name="check" size={14} className="text-accent" />}
    </CommandItem>
  ));
}
