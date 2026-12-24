/**
 * Every 프로젝트 (DESIGN.md 「프로젝트」), most recently active first, with
 * how much is open in each. 보관 ones are folded away below.
 */
import { useState, type ReactElement } from "react";
import { useMutation } from "convex/react";
import { Link } from "@tanstack/react-router";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../../convex/_generated/api";
import { EditLock, useEditLock } from "~/lib/connection";
import { useQuery, useQueryResult } from "~/lib/query-cache";
import { LOST_ON_RELOAD } from "~/lib/reload";
import { Loading, RowsShape } from "../layout/loading";
import { BUTTON, FOCUS_RING, ROW_MENU_TRIGGER } from "../layout/ui";
import { STATUS_LABEL } from "../tasks/labels";
import { FoldedGroup } from "../tasks/list-controls";
import { StatusBox } from "../tasks/StatusMenu";
import { absoluteTime, relativeTime } from "../tasks/timeline";
import { nameProblem } from "./names";
import { ProjectIcon } from "./ProjectIcon";
import { ProjectMenu } from "./ProjectMenu";
import { useProjectOf } from "./use-project-of";

type Overview = FunctionReturnType<typeof api.projects.overview>[number];

export function ProjectList(): ReactElement {
  const { value: projects, isFromDevice } = useQueryResult(api.projects.overview, {});
  const [archivedOpen, setArchivedOpen] = useState(false);
  const live = projects?.filter((project) => !project.archived) ?? [];
  const archived = projects?.filter((project) => project.archived) ?? [];
  const now = Date.now();
  const row = (project: Overview) => <ProjectRow key={project._id} project={project} now={now} />;

  return (
    <EditLock on={isFromDevice}>
      <header className="mb-[24px]">
        <h1 className="text-[32px] leading-[1.25] font-bold tracking-[-0.025em] mobile:text-[26px]">프로젝트</h1>
        <p className="mt-[6px] text-[13px] text-muted">태스크를 묶고 번호를 매깁니다. 최근에 움직인 것부터 보입니다.</p>
      </header>
      <NewProject />
      {projects === undefined ? (
        <Loading>
          <RowsShape rowClassName="narrow:h-[63px]" />
        </Loading>
      ) : live.length === 0 ? (
        <p className="mb-[28px] text-[14px] text-muted">
          {archived.length === 0 ? "아직 프로젝트가 없습니다. 위에 이름을 적어 만드세요." : "모두 보관했습니다."}
        </p>
      ) : (
        <ul aria-label="프로젝트" className="mb-[28px] overflow-hidden rounded-xl border">
          {live.map(row)}
        </ul>
      )}
      {archived.length > 0 && (
        <FoldedGroup
          label="보관한 프로젝트"
          count={archived.length}
          open={archivedOpen}
          onToggle={() => setArchivedOpen((v) => !v)}
        >
          {archived.map(row)}
        </FoldedGroup>
      )}
    </EditLock>
  );
}

function NewProject(): ReactElement {
  const projects = useQuery(api.projects.list, {});
  const create = useMutation(api.projects.create);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [making, setMaking] = useState(false);
  const lock = useEditLock();

  return (
    <form
      aria-label="프로젝트 만들기"
      className="mb-[24px]"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim() === "" || making) return;
        const problem = nameProblem(name, projects ?? []);
        if (problem !== null) {
          setError(problem);
          return;
        }
        setMaking(true);
        void create({ name: name.trim() })
          .then(
            () => setName(""),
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
          {...LOST_ON_RELOAD}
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

function ProjectRow({ project, now }: { project: Overview; now: number }): ReactElement {
  const color = useProjectOf()(project._id)?.color;
  const total = project.open.reduce((sum, { count }) => sum + count, 0);
  return (
    <li className="@container/row border-t first:border-t-0">
      <div className="group grid min-h-[40px] pointer-coarse:min-h-[44px] grid-cols-[minmax(0,1fr)_auto_64px_72px_22px] items-center gap-x-[12px] px-[12px] hover:bg-hover/40 narrow:grid-cols-[minmax(0,1fr)_auto_22px] narrow:gap-y-[4px] narrow:py-[8px] pointer-coarse:narrow:py-[12px]">
        <Link
          to="/projects/$projectId"
          params={{ projectId: project._id }}
          className={`touch-target flex min-w-0 items-center gap-[8px] rounded-sm text-[14px] hover:underline ${FOCUS_RING}`}
        >
          <ProjectIcon color={color} />
          <span className="truncate">{project.name}</span>
        </Link>
        <span className="flex items-center gap-[10px] narrow:col-start-1 narrow:row-start-2 narrow:pl-[22px]">
          {project.open.map(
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
          dateTime={new Date(project.activeAt).toISOString()}
          title={`최근 활동 ${absoluteTime(project.activeAt)}`}
          className="justify-self-end text-[12px] tabular-nums text-subtle narrow:col-start-2 narrow:row-start-2"
        >
          {relativeTime(project.activeAt, now)}
        </time>
        <ProjectMenu project={project} triggerClassName={`${ROW_MENU_TRIGGER} narrow:col-start-3 narrow:row-start-1`} />
      </div>
    </li>
  );
}
