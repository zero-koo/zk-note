/**
 * Every 프로젝트 (DESIGN.md 「프로젝트」), most recently active first, with
 * how much is open in each. One named under another (zk-note#105) stands
 * under it, and both where the latest of them would. 보관 ones are folded away
 * below, by their whole names.
 */

import { Link } from "@tanstack/react-router";
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { type ReactElement, type ReactNode, useState } from "react";
import { EditLock, useEditLock } from "~/lib/connection.tsx";
import { listGroupKey } from "~/lib/group-open.ts";
import { useQuery, useQueryResult } from "~/lib/query-cache.tsx";
import { api } from "../../../convex/_generated/api.js";
import { OPEN_STATUSES } from "../../../convex/taskStatus.ts";
import { useUnsentText } from "../drafts/use-unsent-text.ts";
import { Icon } from "../layout/icons.tsx";
import { Loading, RowsShape } from "../layout/loading.tsx";
import { BUTTON, FOCUS_RING, ROW_MENU_TRIGGER } from "../layout/ui.ts";
import { useStoredOpen } from "../layout/use-stored-open.ts";
import { STATUS_LABEL } from "../tasks/labels.ts";
import { FoldedGroup } from "../tasks/list-controls.tsx";
import { StatusBox } from "../tasks/status-menu.tsx";
import { absoluteTime, relativeTime } from "../tasks/timeline.ts";
import { FoldButton } from "./FoldButton.tsx";
import { nameProblem } from "./names.ts";
import { OwnName, ProjectIcon } from "./ProjectIcon.tsx";
import { ProjectMenu } from "./ProjectMenu.tsx";
import { type ProjectNode, projectTree } from "./project-tree.ts";
import { useProjectOf } from "./use-project-of.ts";

type Overview = FunctionReturnType<typeof api.projects.overview>[number];

export function ProjectList(): ReactElement {
  const { value: projects, isFromDevice } = useQueryResult(api.projects.overview, {});
  const [archivedOpen, setArchivedOpen] = useState(false);
  const live = projects?.filter((project) => !project.archived) ?? [];
  const archived = projects?.filter((project) => project.archived) ?? [];
  const now = Date.now();

  return (
    <EditLock on={isFromDevice}>
      <header className="mb-[24px]">
        <h1 className="text-[32px] leading-[1.25] font-bold tracking-[-0.025em] mobile:text-[26px]">프로젝트</h1>
        <p className="mt-[6px] text-[13px] text-muted">태스크를 묶고 번호를 매깁니다. 최근에 움직인 것부터 보입니다.</p>
      </header>
      <NewProject />
      {projects === undefined && (
        <Loading>
          <RowsShape rowClassName="narrow:h-[63px]" />
        </Loading>
      )}
      {projects !== undefined && live.length === 0 && (
        <p className="mb-[28px] text-[14px] text-muted">
          {archived.length === 0 ? "아직 프로젝트가 없습니다. 위에 이름을 적어 만드세요." : "모두 보관했습니다."}
        </p>
      )}
      {live.length > 0 && (
        <ul aria-label="프로젝트" className="mb-[28px] overflow-hidden rounded-xl border">
          <ProjectRows nodes={projectTree(live)} depth={0} now={now} />
        </ul>
      )}
      {archived.length > 0 && (
        <FoldedGroup
          label="보관한 프로젝트"
          count={archived.length}
          open={archivedOpen}
          onToggle={() => setArchivedOpen((v) => !v)}
        >
          {archived.map((project) => (
            <Row key={project._id} depth={0}>
              <ProjectLink project={project} name={project.name} />
              <Figures projects={[project]} now={now} />
              <RowMenu project={project} />
            </Row>
          ))}
        </FoldedGroup>
      )}
    </EditLock>
  );
}

function NewProject(): ReactElement {
  const projects = useQuery(api.projects.list, {});
  const create = useMutation(api.projects.create);
  const { text: name, write: setName, sent } = useUnsentText("project");
  const [error, setError] = useState<string | null>(null);
  const [making, setMaking] = useState(false);
  const lock = useEditLock();

  return (
    <form
      aria-label="프로젝트 만들기"
      className="mb-[24px]"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim() === "" || making) {
          return;
        }
        const problem = nameProblem(name, projects ?? []);
        if (problem !== null) {
          setError(problem);
          return;
        }
        setMaking(true);
        void create({ name: name.trim() })
          .then(
            () => sent(name),
            () => setError("프로젝트를 만들지 못했습니다. 다시 해 보세요."),
          )
          .finally(() => setMaking(false));
      }}
    >
      <div className="flex gap-[8px]">
        <input
          aria-label="새 프로젝트 이름"
          placeholder="새 프로젝트 이름"
          value={name}
          aria-invalid={error !== null}
          onChange={(e) => {
            setName(e.target.value);
            setError(null);
          }}
          {...lock}
          className={`h-[30px] pointer-coarse:h-[44px] min-w-0 flex-1 rounded-md border border-border-strong bg-transparent px-[10px] text-[14px] placeholder:text-subtle ${FOCUS_RING}`}
        />
        <button type="submit" disabled={name.trim() === "" || making} {...lock} className={BUTTON}>
          만들기
        </button>
      </div>
      {error !== null && (
        <p role="alert" className="mt-[8px] text-[13px] text-danger">
          {error}
        </p>
      )}
    </form>
  );
}

function ProjectRows({ nodes, depth, now }: { nodes: ProjectNode<Overview>[]; depth: number; now: number }): ReactElement {
  return (
    <>
      {nodes.map((node) => (
        // By id, so that a rename leaves the row, and the focus on its menu, where it was.
        <ProjectRow key={node.project?._id ?? node.path} node={node} depth={depth} now={now} />
      ))}
    </>
  );
}

/** A 프로젝트 or a 묶음 of them, and the rows under it. While folded, its figures are of them all. */
function ProjectRow({ node, depth, now }: { node: ProjectNode<Overview>; depth: number; now: number }): ReactElement {
  const { path, name, project, children, below } = node;
  const [isOpen, toggle] = useStoredOpen(listGroupKey(path), true);

  return (
    <>
      <Row depth={depth}>
        {project ? (
          <>
            <span className="flex min-w-0 items-center gap-[6px] pointer-coarse:gap-[18px]">
              <ProjectLink project={project} name={name} />
              {children.length > 0 && <FoldButton label={`${path} 묶음`} isOpen={isOpen} onToggle={toggle} />}
            </span>
            <Figures projects={isOpen ? [project] : [project, ...below]} now={now} />
            <RowMenu project={project} />
          </>
        ) : (
          <>
            <button
              type="button"
              title={isOpen ? `${path} 묶음 접기` : `${path} 묶음 펼치기`}
              aria-expanded={isOpen}
              onClick={toggle}
              className={`touch-target flex min-w-0 items-center gap-[8px] justify-self-start rounded-sm text-[14px] ${FOCUS_RING}`}
            >
              <Icon name="layers" size={14} className="text-subtle" />
              <OwnName className="truncate" name={name} fullName={path} />
              <Icon name={isOpen ? "chevronDown" : "chevronRight"} size={14} className="text-subtle" />
            </button>
            {!isOpen && <Figures projects={below} now={now} />}
          </>
        )}
      </Row>
      {isOpen ? <ProjectRows nodes={children} depth={depth + 1} now={now} /> : null}
    </>
  );
}

function Row({ depth, children }: { depth: number; children: ReactNode }): ReactElement {
  return (
    <li className="@container/row border-t first:border-t-0">
      <div
        className="group grid min-h-[40px] pointer-coarse:min-h-[44px] grid-cols-[minmax(0,1fr)_auto_64px_72px_22px] items-center gap-x-[12px] pr-[12px] hover:bg-hover/40 narrow:grid-cols-[minmax(0,1fr)_auto_22px] narrow:gap-y-[4px] narrow:py-[8px] pointer-coarse:narrow:py-[12px]"
        style={{ paddingLeft: depth * 14 + 12 }}
      >
        {children}
      </div>
    </li>
  );
}

function ProjectLink({ project, name }: { project: Overview; name: string }): ReactElement {
  const color = useProjectOf()(project._id)?.color;
  return (
    <Link
      to="/projects/$projectId"
      params={{ projectId: project._id }}
      className={`touch-target flex min-w-0 items-center gap-[8px] rounded-sm text-[14px] hover:underline ${FOCUS_RING}`}
    >
      <ProjectIcon color={color} />
      <OwnName className="truncate" name={name} fullName={project.name} />
    </Link>
  );
}

/** What is open in these together, and when the latest of them was active. */
function Figures({ projects, now }: { projects: Overview[]; now: number }): ReactElement {
  const counts = OPEN_STATUSES.map((status) => ({
    status,
    count: projects
      .flatMap(({ open }) => open.filter((row) => row.status === status))
      .reduce((sum, row) => sum + row.count, 0),
  }));
  const total = counts.reduce((sum, { count }) => sum + count, 0);
  const activeAt = Math.max(...projects.map((project) => project.activeAt));
  return (
    <>
      <span className="flex items-center gap-[10px] narrow:col-start-1 narrow:row-start-2 narrow:pl-[22px]">
        {counts.map(
          ({ status, count }) =>
            count > 0 && (
              <span
                key={status}
                title={`${STATUS_LABEL[status]} ${count}`}
                aria-label={`${STATUS_LABEL[status]} ${count}개`}
                role="img"
                className="flex items-center gap-[4px] text-[12px] tabular-nums text-muted"
              >
                <StatusBox status={status} size="sm" />
                {count}
              </span>
            ),
        )}
      </span>
      <span className="justify-self-end text-[12px] tabular-nums text-muted">{total}개 열림</span>
      <time
        dateTime={new Date(activeAt).toISOString()}
        title={`최근 활동 ${absoluteTime(activeAt)}`}
        className="justify-self-end text-[12px] tabular-nums text-subtle narrow:col-start-2 narrow:row-start-2"
      >
        {relativeTime(activeAt, now)}
      </time>
    </>
  );
}

function RowMenu({ project }: { project: Overview }): ReactElement {
  return <ProjectMenu project={project} triggerClassName={`${ROW_MENU_TRIGGER} narrow:col-start-3 narrow:row-start-1`} />;
}
