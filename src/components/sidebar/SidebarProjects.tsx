/**
 * 프로젝트 in the sidebar (zk-note#62): the way to the list of them, and under
 * it those not in 보관, folded or not as this device last had it. By name, so
 * a row stays where it was while its 태스크 change.
 */
import { useEffect, useRef, type ReactElement } from "react";
import { Link, useParams } from "@tanstack/react-router";
import { api } from "../../../convex/_generated/api";
import type { Doc } from "../../../convex/_generated/dataModel";
import { Icon } from "~/components/layout/icons";
import { Loading } from "~/components/layout/loading";
import { ICON_BUTTON_SM, ROW, ROW_SELECTED } from "~/components/layout/ui";
import { useStoredOpen } from "~/components/layout/use-stored-open";
import { ProjectIcon } from "~/components/projects/ProjectIcon";
import { useQuery } from "~/lib/query-cache";
import { cutShort, openByProject } from "../tasks/task-groups";
import { RemainingCount } from "./RemainingCount";
import { SidebarRowsShape } from "./SidebarRowsShape";

export const PROJECTS_KEY = "zk-note.shell.projects";
const LIST_ID = "sidebar-projects";

export function SidebarProjects(): ReactElement {
  const projects = useQuery(api.projects.list, {})
    ?.filter(({ archivedAt }) => archivedAt === undefined)
    .sort((a, b) => a.name.localeCompare(b.name));
  const tasks = useQuery(api.tasks.list, {});
  const { projectId: activeId } = useParams({ strict: false }) as { projectId?: string };
  const [isOpen, toggle] = useStoredOpen(PROJECTS_KEY, true);
  const remaining = openByProject(tasks ?? []);
  const hasMore = tasks !== undefined && cutShort(tasks).open;
  const hasActiveRow = isOpen && projects?.some(({ _id }) => _id === activeId) === true;

  return (
    <div>
      <div className="relative">
        <Link
          to="/projects"
          className={`${ROW} pr-[32px] pointer-coarse:pr-[44px]`}
          // The 프로젝트 on screen is marked at its own row, and here only while it has none.
          activeOptions={{ exact: hasActiveRow }}
          activeProps={{ className: ROW_SELECTED }}
        >
          <Icon name="layers" className="text-subtle" />
          <span className="min-w-0 flex-1 truncate">프로젝트</span>
        </Link>
        {projects?.length !== 0 && (
          <button
            type="button"
            aria-label="프로젝트 목록"
            title={isOpen ? "프로젝트 목록 접기" : "프로젝트 목록 펼치기"}
            aria-expanded={isOpen}
            aria-controls={isOpen ? LIST_ID : undefined}
            onClick={toggle}
            className={`absolute top-[3px] right-[4px] pointer-coarse:top-[11px] pointer-coarse:right-[11px] ${ICON_BUTTON_SM}`}
          >
            <Icon name={isOpen ? "chevronDown" : "chevronRight"} size={14} />
          </button>
        )}
      </div>
      {isOpen && (
        // Five rows and a half, so that a cut one tells there are more. The padding leaves the focus ring room.
        <div
          id={LIST_ID}
          className="-mx-[4px] my-[2px] max-h-[158px] scroll-py-[4px] overflow-y-auto p-[4px] font-normal pointer-coarse:max-h-[246px]"
        >
          {projects === undefined ? (
            <Loading className="py-[4px] pl-[22px] text-subtle">
              <div className="pl-[14px]">
                <SidebarRowsShape count={3} />
              </div>
            </Loading>
          ) : (
            projects.length > 0 && (
              <ul aria-label="프로젝트 바로가기">
                {projects.map((project) => (
                  <ProjectRow
                    key={project._id}
                    project={project}
                    isActive={project._id === activeId}
                    remaining={remaining.get(project._id) ?? 0}
                    hasMore={hasMore}
                  />
                ))}
              </ul>
            )
          )}
        </div>
      )}
    </div>
  );
}

function ProjectRow({
  project,
  isActive,
  remaining,
  hasMore,
}: {
  project: Doc<"projects">;
  isActive: boolean;
  remaining: number;
  hasMore: boolean;
}): ReactElement {
  const row = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (isActive) row.current?.scrollIntoView({ block: "nearest" });
  }, [isActive]);

  return (
    <li ref={row}>
      <Link
        to="/projects/$projectId"
        params={{ projectId: project._id }}
        className={`${ROW} pl-[22px]`}
        activeProps={{ className: ROW_SELECTED }}
      >
        <ProjectIcon color={project.color} />
        <span className="min-w-0 flex-1 truncate">{project.name}</span>
        <RemainingCount count={remaining} hasMore={hasMore} />
      </Link>
    </li>
  );
}
