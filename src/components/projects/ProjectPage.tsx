/**
 * One 프로젝트 (DESIGN.md 「프로젝트」): its 태스크 in 번호 order, on a 보드 or
 * as a 그래프, narrowed by status, 종류 and 선행 작업, and a line that makes a new one in it.
 */

import { Link, useNavigate } from "@tanstack/react-router";
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { lazy, type ReactElement, Suspense, useMemo, useState } from "react";
import { EditLock, useEditLock } from "~/lib/connection.tsx";
import type { NewDue } from "~/lib/due-in-title.ts";
import { localDate } from "~/lib/local-date.ts";
import { noop } from "~/lib/noop.ts";
import { useQuery, useQueryResult } from "~/lib/query-cache.tsx";
import { api } from "../../../convex/_generated/api.js";
import type { Id } from "../../../convex/_generated/dataModel.js";
import { isClosed } from "../../../convex/taskStatus.ts";
import { useNewIds } from "../drafts/new-ids.ts";
import { useTaskEdits } from "../drafts/use-task-edits.ts";
import { Icon } from "../layout/icons.tsx";
import { Bar, Loading, TitleBar } from "../layout/loading.tsx";
import { BACK_LINK, FOCUS_RING, ICON_BUTTON, PAGE_OF_ROWS, WHOLE_SCREEN } from "../layout/ui.ts";
import { ListFoot } from "../tasks/ListFoot.tsx";
import { KIND_OPTIONS, STATUS_LABEL } from "../tasks/labels.ts";
import {
  BlockerChip,
  CONTROLS,
  FilterChip,
  FoldedGroup,
  NEW_TASK_PLACE,
  RowGroup,
  Segments,
} from "../tasks/list-controls.tsx";
import { NewTaskInput } from "../tasks/NewTaskInput.tsx";
import { ListControlsShape, TaskListShape } from "../tasks/shapes.tsx";
import { TaskRow, useOpenRows, useTaskSources } from "../tasks/TaskRow.tsx";
import {
  boardColumns,
  type Nested,
  newTask,
  type ProjectFilters,
  projectRows,
  type Segment,
  withBlocked,
  withLatestBlockers,
} from "../tasks/task-groups.ts";
import { usePicks } from "../tasks/use-picks.ts";
import { useTogether } from "../tasks/use-together.ts";
import { ProjectGraphShape } from "./graph/shape.tsx";
import { ProjectBoard, ProjectBoardShape } from "./ProjectBoard.tsx";
import { ProjectIcon } from "./ProjectIcon.tsx";
import { ProjectMenu } from "./ProjectMenu.tsx";
import { NewProjectNote, ProjectNoteRowsShape, ProjectNotes, ProjectNotesShape } from "./ProjectNotes.tsx";
import { type ProjectView, useProjectView, ViewSwitch } from "./project-view.tsx";
import { useOutsiders } from "./use-outsiders.ts";
import { useProjectOf } from "./use-project-of.ts";

type Page = NonNullable<FunctionReturnType<typeof api.projects.get>>;

/** Apart from the app's first load: it brings what lays out and moves a 그래프 (ADR-0039). */
const ProjectGraph = lazy(() => import("./graph/ProjectGraph.tsx").catch(() => ({ default: GraphMissing })));

const MAIN: Record<ProjectView, string> = {
  list: PAGE_OF_ROWS,
  board: WHOLE_SCREEN,
  graph: WHOLE_SCREEN,
  notes: PAGE_OF_ROWS,
};

function shapeOf(view: ProjectView): ReactElement {
  switch (view) {
    case "board":
      return (
        <>
          <ListControlsShape chips={2} />
          <ProjectBoardShape />
        </>
      );
    case "graph":
      return (
        <>
          <ListControlsShape chips={2} makes={false} />
          <ProjectGraphShape />
        </>
      );
    case "notes":
      return <ProjectNotesShape />;
    case "list":
      return <TaskListShape chips={2} />;
  }
}

export function ProjectPage({ projectId }: { projectId: string }): ReactElement {
  const { value: served, isFromDevice } = useQueryResult(api.projects.get, { projectId });
  const list = useQuery(api.tasks.list, {});
  // Asked for in every 보기, so that the 노트 are there at once, and out of the server's reach.
  const notes = useQuery(api.noteProjects.list, { projectId });
  const rows = useMemo(
    () => (isFromDevice ? withLatestBlockers(served?.rows ?? [], list) : (served?.rows ?? [])),
    [served, list, isFromDevice],
  );
  const { find, hasAllOpen } = useOutsiders(rows);
  const page = useMemo(
    () => served && { ...served, rows: withBlocked(rows, { find, hasAllOpen }) },
    [served, rows, find, hasAllOpen],
  );
  const [view, chooseView] = useProjectView(projectId);
  return (
    <main className={`pt-[32px] mobile:px-[20px] mobile:pt-[16px] ${MAIN[page === null ? "list" : view]}`}>
      <Link to="/projects" className={`${BACK_LINK} mb-[16px] shrink-0 self-start`}>
        <Icon name="chevronLeft" size={14} />
        프로젝트
      </Link>
      {page === undefined && (
        <Loading>
          <div className="mb-[24px]">
            <div className="flex h-[40px] items-center mobile:h-[32.5px]">
              <TitleBar className="w-[40%]" />
            </div>
            <div className="mt-[6px] flex h-[34px] items-center justify-between pointer-coarse:h-[50px]">
              <Bar className="w-[92px]" />
              <div className="h-full w-[203px] mobile:w-[188px] rounded-lg bg-sidebar" />
            </div>
          </div>
          {shapeOf(view)}
        </Loading>
      )}
      {page === null && <p className="text-[14px] text-muted">이 프로젝트를 찾을 수 없습니다.</p>}
      {page && (
        <EditLock on={isFromDevice}>
          <ProjectBody page={page} notes={notes ?? undefined} view={view} onChooseView={chooseView} />
        </EditLock>
      )}
    </main>
  );
}

function ProjectBody({
  page: { project, rows, cut },
  notes,
  view,
  onChooseView,
}: {
  page: Page;
  notes: FunctionReturnType<typeof api.noteProjects.list> | undefined;
  view: ProjectView;
  onChooseView: (view: ProjectView) => void;
}): ReactElement {
  const navigate = useNavigate();
  const taskEdits = useTaskEdits();
  const projectOf = useProjectOf();
  const [segment, setSegment] = useState<Segment>("all");
  const [filters, setFilters] = useState<ProjectFilters>({});
  const tasks = rows.map(({ task }) => task);

  const archived = project.archivedAt !== undefined;
  const today = localDate(new Date());
  const remaining = tasks.filter((task) => !isClosed(task.status)).length;
  const noteCount = notes ? `노트 ${notes.notes.length}개` : "노트";
  const create = (title: string, due?: NewDue) => {
    const made = newTask(segment, { ...filters, project: project._id }, today, due);
    const { projectId: _, ...values } = made.task;
    taskEdits.make({ title, ...values, project: { id: project._id, name: project.name } });
    setFilters({ kind: made.filters.kind, blockers: made.filters.blockers });
  };
  let shown: ReactElement | null = null;
  if (view === "list") {
    shown = <ProjectRows rows={rows} segment={segment} filters={filters} today={today} />;
  } else if (tasks.length === 0) {
    shown = <p className="text-[14px] text-muted">아직 태스크가 없습니다.</p>;
  } else if (view === "board") {
    shown = (
      <ProjectBoard projectId={project._id} allRows={rows} columns={boardColumns(rows, segment, filters)} today={today} />
    );
  } else if (view === "graph") {
    shown = (
      <Suspense
        fallback={
          <Loading>
            <ProjectGraphShape />
          </Loading>
        }
      >
        <ProjectGraph projectId={project._id} rows={rows} segment={segment} filters={filters} />
      </Suspense>
    );
  }

  return (
    <>
      <header className="mb-[24px]">
        <div className="flex items-start justify-between gap-[12px]">
          <h1 className="flex min-w-0 gap-[10px] text-[32px] leading-[1.25] font-bold tracking-[-0.025em] mobile:text-[26px]">
            <span className="flex h-[1.25em] shrink-0 items-center">
              <ProjectIcon color={projectOf(project._id)?.color} size={20} />
            </span>
            <span className="min-w-0 break-words">{project.name}</span>
          </h1>
          <ProjectMenu
            project={{ _id: project._id, name: project.name, archived }}
            triggerClassName={`mt-[6px] mobile:mt-[2px] ${ICON_BUTTON}`}
            onRemoved={() => void navigate({ to: "/projects" })}
          />
        </div>
        {/* As tall as the switch, which the placeholder keeps room for: on a phone the text takes two lines of 16px, or beside the wider one for touch three. */}
        <div className="mt-[6px] flex items-center justify-between gap-[12px]">
          <p className="text-[13px] leading-[16px] text-muted">
            {archived && "보관 중 · "}
            {view === "notes" ? noteCount : `열린 태스크 ${remaining}개`}
            {(view === "notes" ? notes?.cut : cut) ? (
              <>
                {" "}
                · <span className="whitespace-nowrap">더 있을 수 있음</span>
              </>
            ) : null}
          </p>
          <ViewSwitch view={view} onChoose={onChooseView} />
        </div>
      </header>

      {view === "notes" ? (
        <>
          {archived ? (
            <ArchivedLine projectId={project._id} what="노트" />
          ) : (
            <NewProjectNote project={{ id: project._id, name: project.name }} />
          )}
          {notes ? (
            <ProjectNotes {...notes} />
          ) : (
            <Loading>
              <ProjectNoteRowsShape />
            </Loading>
          )}
        </>
      ) : (
        <>
          <div className={CONTROLS}>
            <Segments tasks={tasks} total={tasks.length} chosen={segment} onChoose={setSegment} />
            <div className="flex flex-wrap gap-[8px]">
              <FilterChip
                icon="tag"
                name="종류"
                value={filters.kind}
                options={[
                  ...KIND_OPTIONS.map(({ key, label }) => ({ value: key, label })),
                  { value: "none" as const, label: "종류 없음" },
                ]}
                onChange={(kind) => setFilters((f) => ({ ...f, kind }))}
              />
              <BlockerChip value={filters.blockers} onChange={(blockers) => setFilters((f) => ({ ...f, blockers }))} />
            </div>
          </div>
          {/* One made here has no tie, so the 그래프, which is only looked at, leaves the room to them. */}
          {view !== "graph" &&
            (archived ? (
              <ArchivedLine projectId={project._id} what="태스크" />
            ) : (
              <NewTaskInput
                field="projectTask"
                readsDue={true}
                of={project._id}
                onCreate={create}
                className={`gap-[12px] pr-[10px] pl-[42px] text-[14px] mobile:pr-[12px] mobile:pl-[44px] ${NEW_TASK_PLACE}`}
              />
            ))}
          {shown}
        </>
      )}
    </>
  );
}

/** In the place of the line that makes a new one: the placeholder does not know yet which of the two comes. */
function ArchivedLine({ projectId, what }: { projectId: Id<"projects">; what: "태스크" | "노트" }): ReactElement {
  const setArchived = useMutation(api.projects.setArchived);
  const lock = useEditLock();
  return (
    <div className={`flex items-center gap-[12px] bg-sidebar pr-[6px] pl-[14px] text-[13px] text-muted ${NEW_TASK_PLACE}`}>
      <span className="min-w-0 flex-1 truncate">보관 중이라 새 {what}를 받지 않습니다</span>
      <button
        type="button"
        onClick={() => void setArchived({ projectId, archived: false }).catch(noop)}
        {...lock}
        className={`touch-target h-[28px] shrink-0 rounded-md border border-border-strong px-[10px] text-[13px] text-foreground hover:bg-hover ${FOCUS_RING}`}
      >
        보관 해제
      </button>
    </div>
  );
}

/** The file of the 그래프 did not come: there is no network, or a new version took it away. */
const GraphMissing = (): ReactElement => (
  <p className="text-[14px] text-muted">그래프를 불러오지 못했습니다. 앱을 새로 고치면 다시 불러옵니다.</p>
);

function ProjectRows({
  rows,
  segment,
  filters,
  today,
}: {
  rows: Page["rows"];
  segment: Segment;
  filters: ProjectFilters;
  today: string;
}): ReactElement {
  const { keyOf } = useNewIds();
  const [closedOpen, setClosedOpen] = useState(false);
  const openRows = useOpenRows();
  const tasks = rows.map(({ task }) => task);
  const { source } = useTaskSources(tasks);
  const { open, closed } = projectRows(rows, segment, filters);
  const picks = usePicks([...open, ...(segment === "all" && !closedOpen ? [] : closed)].map(({ task }) => task));
  const together = useTogether(tasks);
  const row = ({ task, blocked, progress, depth }: Nested<Page["rows"][number]>) => (
    <TaskRow
      key={keyOf(task._id)}
      task={task}
      source={source(task)}
      depth={depth}
      today={today}
      blocked={blocked}
      progress={progress ?? undefined}
      picks={picks}
      isOpen={openRows.isOpen(keyOf(task._id))}
      onToggleOpen={() => openRows.toggle(keyOf(task._id))}
    />
  );
  const openLabel = segment === "all" || isClosed(segment) ? "열림" : STATUS_LABEL[segment];

  return (
    <>
      {open.length === 0 && closed.length === 0 && (
        <p className="text-[14px] text-muted">
          {rows.length === 0 ? "아직 태스크가 없습니다." : "조건에 맞는 태스크가 없습니다."}
        </p>
      )}
      {open.length > 0 && (
        <RowGroup label={openLabel} count={open.length}>
          {open.map(row)}
        </RowGroup>
      )}
      {closed.length > 0 &&
        (segment === "all" ? (
          <FoldedGroup label="닫힘" count={closed.length} open={closedOpen} onToggle={() => setClosedOpen((v) => !v)}>
            {closed.map(row)}
          </FoldedGroup>
        ) : (
          <RowGroup label={STATUS_LABEL[segment]} count={closed.length}>
            {closed.map(row)}
          </RowGroup>
        ))}
      <ListFoot picks={picks} together={together} tasks={tasks} />
    </>
  );
}
