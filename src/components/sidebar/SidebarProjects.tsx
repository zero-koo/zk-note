/**
 * 프로젝트 in the sidebar (zk-note#62): the way to the list of them, and under
 * it those not in 보관, folded or not as this device last had it. By name, so
 * a row stays where it was while its 태스크 change, and under one another as
 * the names say (zk-note#105).
 */

import { Link, useParams } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { Icon } from "~/components/layout/icons.tsx";
import { Loading } from "~/components/layout/loading.tsx";
import { indent, ROW, ROW_SELECTED } from "~/components/layout/ui.ts";
import { useStoredOpen } from "~/components/layout/use-stored-open.ts";
import { FoldButton } from "~/components/projects/FoldButton.tsx";
import { OwnName, ProjectIcon } from "~/components/projects/ProjectIcon.tsx";
import { type ProjectNode, projectTree } from "~/components/projects/project-tree.ts";
import { sidebarGroupKey } from "~/lib/group-open.ts";
import { useQuery } from "~/lib/query-cache.tsx";
import { api } from "../../../convex/_generated/api.js";
import type { Doc } from "../../../convex/_generated/dataModel.js";
import { cutShort, openByProject } from "../tasks/task-groups.ts";
import { RemainingCount } from "./RemainingCount.tsx";
import { ShortList, useShownRow } from "./ShortList.tsx";
import { SidebarRowsShape } from "./SidebarRowsShape.tsx";

const PROJECTS_KEY = "zk-note.shell.projects";
const LIST_ID = "sidebar-projects";
/** The chevron stands over the row's link, a button of its own. */
const FOLD_PLACE = "absolute top-[3px] right-[4px] pointer-coarse:top-[11px] pointer-coarse:right-[11px]";
const FOLD_ROOM = "pr-[32px] pointer-coarse:pr-[44px]";

export function SidebarProjects(): ReactElement {
  const projects = useQuery(api.projects.list, {})?.filter(({ archivedAt }) => archivedAt === undefined);
  const tasks = useQuery(api.tasks.list, {});
  const { projectId: activeId } = useParams({ strict: false }) as { projectId?: string };
  const [isOpen, toggle] = useStoredOpen(PROJECTS_KEY, true);
  const ctx: RowContext = {
    activeId,
    remaining: openByProject(tasks ?? []),
    hasMore: tasks !== undefined && cutShort(tasks).open,
  };
  const hasList = projects?.length !== 0;
  const hasActiveRow = isOpen && projects?.some(({ _id }) => _id === activeId) === true;

  return (
    <div>
      <div className="relative">
        <Link
          to="/projects"
          className={`${ROW} ${FOLD_ROOM}`}
          // The 프로젝트 on screen is marked at its own row or that of a folded 묶음, and here only while it has none.
          activeOptions={{ exact: hasActiveRow }}
          activeProps={{ className: ROW_SELECTED }}
        >
          <Icon name="layers" className="text-subtle" />
          <span className="min-w-0 flex-1 truncate">프로젝트</span>
        </Link>
        {hasList && (
          <FoldButton label="프로젝트 목록" isOpen={isOpen} onToggle={toggle} controls={LIST_ID} className={FOLD_PLACE} />
        )}
      </div>
      {isOpen && hasList ? (
        <ShortList id={LIST_ID}>
          {projects === undefined ? (
            <Loading className="py-[4px] pl-[22px] text-subtle">
              <div className="pl-[14px]">
                <SidebarRowsShape count={3} />
              </div>
            </Loading>
          ) : (
            <ul aria-label="프로젝트 바로가기">
              <ProjectRows ctx={ctx} nodes={projectTree(projects)} depth={1} />
            </ul>
          )}
        </ShortList>
      ) : null}
    </div>
  );
}

interface RowContext {
  activeId: string | undefined;
  /** How many 태스크 are left in a 프로젝트, by its id. */
  remaining: ReadonlyMap<string, number>;
  hasMore: boolean;
}

type Node = ProjectNode<Doc<"projects">>;

function ProjectRows({ ctx, nodes, depth }: { ctx: RowContext; nodes: Node[]; depth: number }): ReactElement {
  return (
    <>
      {[...nodes]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((node) => (
          <ProjectRow key={node.path} ctx={ctx} node={node} depth={depth} />
        ))}
    </>
  );
}

/**
 * A 프로젝트 or a 묶음 of them, and the rows under it. While folded it is
 * marked for the 프로젝트 on screen that it holds, and counts them all.
 */
function ProjectRow({ ctx, node, depth }: { ctx: RowContext; node: Node; depth: number }): ReactElement {
  const { path, name, project, children, below } = node;
  const [isOpen, toggle] = useStoredOpen(sidebarGroupKey(path), true);
  const isActive = project !== undefined && project._id === ctx.activeId;
  const isMarked = !isOpen && below.some(({ _id }) => _id === ctx.activeId);
  const marked = isMarked ? "true" : undefined;
  const row = useShownRow(isActive || isMarked);
  const look = `${ROW} ${isActive || isMarked ? ROW_SELECTED : ""}`;
  const style = { paddingLeft: indent(depth) };
  const isGroup = children.length > 0;
  const counted = [...(project ? [project] : []), ...(isOpen ? [] : below)];
  const remaining = counted.reduce((sum, { _id }) => sum + (ctx.remaining.get(_id) ?? 0), 0);
  const label = <OwnName className="min-w-0 flex-1 truncate text-left" name={name} fullName={project?.name ?? path} />;

  return (
    <>
      <li ref={row} className="relative">
        {project ? (
          <>
            <Link
              to="/projects/$projectId"
              params={{ projectId: project._id }}
              aria-current={isActive ? "page" : marked}
              className={`${look} ${isGroup ? FOLD_ROOM : ""}`}
              style={style}
            >
              <ProjectIcon color={project.color} />
              {label}
              <RemainingCount count={remaining} hasMore={ctx.hasMore} />
            </Link>
            {isGroup && <FoldButton label={`${path} 묶음`} isOpen={isOpen} onToggle={toggle} className={FOLD_PLACE} />}
          </>
        ) : (
          <button
            type="button"
            title={isOpen ? `${path} 묶음 접기` : `${path} 묶음 펼치기`}
            aria-expanded={isOpen}
            aria-current={isMarked ? "true" : undefined}
            onClick={toggle}
            className={`${look} w-full pointer-coarse:pr-[15px]`}
            style={style}
          >
            <Icon name="layers" size={14} className="text-subtle" />
            {label}
            <RemainingCount count={remaining} hasMore={ctx.hasMore} />
            <Icon name={isOpen ? "chevronDown" : "chevronRight"} size={14} className="text-subtle" />
          </button>
        )}
      </li>
      {isOpen ? <ProjectRows ctx={ctx} nodes={children} depth={depth + 1} /> : null}
    </>
  );
}
